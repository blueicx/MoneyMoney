import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';
import type { buildProjectReport } from './project-retrospective-report';
import { MARKET_IDS, type MarketId } from './research-contracts';
import { defineResearchWorkflow, type ResearchWorkflowDefinition, type ResearchWorkflowStep } from './research-workflow-definition';
import { appendWorkflowEvent, createWorkflowRun, projectWorkflowRun, type ResearchWorkflowRun, type WorkflowCommand, type WorkflowStepOutcome } from './research-workflow-run';

type State = Pick<SQLiteStateStore, 'get' | 'set' | 'health' | 'transaction' | 'appendAudit'>;
type Published = { id: string; version: number; definition: ResearchWorkflowDefinition; actor: string; publishedAt: string };
type SavedRun = { definitionId: string; definitionVersion: number; run: ResearchWorkflowRun };
type ProjectReport = ReturnType<typeof buildProjectReport>;
type Receipt = { revision: number; definitionId: string; definitionVersion: number; runId: string | null; runRevision: number | null; contentHash: string };
type Doc = {
  schemaVersion: 1;
  revision: number;
  archivedReportBytes: number;
  definitions: Published[];
  runs: SavedRun[];
  requests: Array<{ key: string; requestHash: string; receipt: Receipt }>;
};
type Prepared =
  | { action: 'publish'; previous: Pick<Published, 'id' | 'version'> | null; definition: ResearchWorkflowDefinition }
  | { action: 'start'; published: Published }
  | { action: 'advance'; saved: SavedRun; published: Published; command: WorkflowCommand; report: ProjectReport | null };
type Confirmation = { expectedRevision: number; expiresAt: number; previewToken: string; requestId: string; acknowledge: boolean };
type CompletedStep = { step: ResearchWorkflowStep; outputHash: string };

const storageKey = 'research-workflows:v1';
const maxBytes = 8 * 1024 * 1024;
const maxMutations = 2000;
const maxDefinitions = 200;
const maxRuns = 200;
const maxReportBytes = 1024 * 1024;
const totalReportBytes = 32 * maxReportBytes;
const archiveKey = (run: string, step: string) => 'research-workflow-report:v1:' + run + ':' + step;
const suffix = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const workflowId = new RegExp('^workflow_' + suffix + '$');
const runId = new RegExp('^workflow_run_' + suffix + '$');
const idempotency = /^[A-Za-z0-9._:-]{8,128}$/;
const sealPattern = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

function fields(raw: unknown, allowed: string[], label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !allowed.includes(key))) throw Error(label + '字段无效');
  return raw as Record<string, unknown>;
}
function boundedText(value: unknown, max: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error(label + '无效或超过限制');
  return value.trim();
}
function currentMarket(market: string): MarketId {
  if (!MARKET_IDS.includes(market as MarketId)) throw Error('研究流程市场无效');
  return market as MarketId;
}

/** Explicitly confirmed, local research state. Does not hold a scheduler or an execution dependency. */
export class ResearchWorkflowStore {
  private secret = randomBytes(32);
  constructor(private state: State, private deps: {
    projectMarket: (projectId: string) => MarketId | null;
    resolve: (definition: ResearchWorkflowDefinition, step: Exclude<ResearchWorkflowStep, { kind: 'manual-review' }>, dependencies: CompletedStep[]) => WorkflowStepOutcome;
    dependencyFailure: (definition: ResearchWorkflowDefinition, dependencies: CompletedStep[]) => string | null;
    buildReport: (market: MarketId, projectId: string, linkIds: string[]) => ProjectReport | null;
    now?: () => number;
  }) {}

  private now() {
    const time = (this.deps.now || Date.now)();
    if (!Number.isSafeInteger(time) || !Number.isFinite(new Date(time).getTime())) throw Error('流程时间不可核验');
    return time;
  }
  private read(): Doc {
    const raw = this.state.get<Doc & { contentHash: string }>(storageKey);
    if (!this.state.health.ok) throw Error('研究流程存储不可用');
    if (!raw) return { schemaVersion: 1, revision: 0, archivedReportBytes: 0, definitions: [], runs: [], requests: [] };
    const { contentHash, ...doc } = raw;
    if (doc.schemaVersion !== 1 || !Number.isSafeInteger(doc.revision) || doc.revision < 0 || doc.revision > maxMutations ||
        !Array.isArray(doc.definitions) || doc.definitions.length > maxDefinitions || !Array.isArray(doc.runs) || doc.runs.length > maxRuns ||
        !Array.isArray(doc.requests) || doc.requests.length !== doc.revision ||
        !Number.isSafeInteger(doc.archivedReportBytes) || doc.archivedReportBytes < 0 || doc.archivedReportBytes > totalReportBytes ||
        Buffer.byteLength(JSON.stringify(raw), 'utf8') > maxBytes || contentHash !== digest(doc)) throw Error('研究流程存储 Hash 或结构不可核验');
    return doc;
  }
  private requireProject(definition: ResearchWorkflowDefinition) {
    if (this.deps.projectMarket(definition.projectId) !== definition.market) throw Error('流程项目不存在或不属于当前市场');
  }
  private published(doc: Doc, market: MarketId, id: unknown, version: unknown) {
    if (typeof id !== 'string' || !workflowId.test(id) || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) throw Error('固定流程身份或版本无效');
    const record = doc.definitions.find(row => row.id === id && row.version === version && row.definition.market === market);
    if (!record) throw Error('流程定义不存在');
    this.requireProject(record.definition);
    return record;
  }
  private findRun(doc: Doc, market: MarketId, id: unknown) {
    if (typeof id !== 'string' || !runId.test(id)) throw Error('流程运行身份无效');
    const saved = doc.runs.find(row => row.run.id === id);
    const published = saved && doc.definitions.find(row => row.id === saved.definitionId && row.version === saved.definitionVersion && row.definition.market === market);
    if (!saved || !published) throw Error('流程运行不存在');
    this.requireProject(published.definition);
    return { saved, published, view: projectWorkflowRun(published.definition, saved.run) };
  }
  list(scope: string) {
    const market = currentMarket(scope), doc = this.read();
    const definitions = doc.definitions.filter(row => row.definition.market === market && this.deps.projectMarket(row.definition.projectId) === market);
    const visible = new Set(definitions.map(row => row.id + ':' + row.version));
    return { revision: doc.revision, definitions, runs: doc.runs.filter(row => visible.has(row.definitionId + ':' + row.definitionVersion))
      .map(row => ({ id: row.run.id, definitionId: row.definitionId, definitionVersion: row.definitionVersion, createdAt: row.run.createdAt, revision: row.run.events.length })) };
  }
  getRun(scope: string, id: string) {
    const { saved, published, view } = this.findRun(this.read(), currentMarket(scope), id);
    return { definition: published, run: saved.run, view };
  }
  getReport(scope: string, id: string, stepId: string) {
    return this.state.transaction(() => {
      const { saved, published } = this.findRun(this.read(), currentMarket(scope), id);
      const step = published.definition.steps.find(row => row.id === stepId && row.kind === 'report');
      const index = saved.run.events.findIndex(event => event.command.action === 'step' && event.command.stepId === stepId && event.command.outcome.status === 'completed');
      const event = saved.run.events[index];
      if (!step || !event || event.command.action !== 'step' || event.command.outcome.status !== 'completed') throw Error('已归档流程报告不存在');
      const report = this.state.get<ProjectReport>(archiveKey(id, stepId));
      if (!report) throw Error('已归档流程报告不存在');
      this.checkReport(report, published.definition, event.command.outcome.outputHash);
      return { published, report, run: { ...saved.run, events: saved.run.events.slice(0, index + 1) }, stepId };
    });
  }
  private checkReport(report: ProjectReport, definition: ResearchWorkflowDefinition, fixedHash: string) {
    const { contentHash, ...body } = report;
    if (report.project?.id !== definition.projectId || report.project.market !== definition.market ||
        contentHash !== fixedHash || digest(body) !== fixedHash) throw Error('固定项目报告 Hash 或范围不符');
    const bytes = Buffer.byteLength(JSON.stringify(report), 'utf8');
    if (bytes > maxReportBytes) throw Error('项目报告超过流程归档容量');
    return bytes;
  }

  private prepare(doc: Doc, market: MarketId, raw: unknown, actor: string, at: string): Prepared {
    const input = fields(raw, ['action', 'definitionId', 'definitionVersion', 'definition', 'runId', 'stepId', 'review', 'reason'], '流程请求');
    if (input.action === 'publish') {
      fields(input, ['action', 'definitionId', 'definition'], '发布流程');
      const definition = defineResearchWorkflow(input.definition);
      if (definition.market !== market) throw Error('流程定义与当前市场不匹配');
      this.requireProject(definition);
      const prior = input.definitionId === undefined ? null : [...doc.definitions].reverse().find(row => row.id === input.definitionId && row.definition.market === market);
      if (input.definitionId !== undefined && !prior) throw Error('流程定义不存在');
      if (prior && prior.definition.projectId !== definition.projectId) throw Error('已发布流程不可换绑项目');
      if (prior?.definition.contentHash === definition.contentHash) throw Error('流程定义未变化');
      if (doc.definitions.length >= maxDefinitions) throw Error('流程定义历史容量已满');
      return { action: 'publish', previous: prior ? { id: prior.id, version: prior.version } : null, definition };
    }
    if (input.action === 'start') {
      fields(input, ['action', 'definitionId', 'definitionVersion'], '开始流程');
      const published = this.published(doc, market, input.definitionId, input.definitionVersion);
      if (doc.runs.length >= maxRuns) throw Error('流程运行历史容量已满');
      return { action: 'start', published };
    }
    if (input.action !== 'pause' && input.action !== 'resume' && input.action !== 'step') throw Error('流程操作无效');
    const { saved, published, view } = this.findRun(doc, market, input.runId), definition = published.definition;
    let command: WorkflowCommand, report: ProjectReport | null = null;
    if (input.action === 'pause' || input.action === 'resume') {
      fields(input, ['action', 'runId', 'reason'], '切换流程状态');
      command = { action: input.action, reason: boundedText(input.reason, 1000, '处理理由') };
    } else {
      fields(input, ['action', 'runId', 'stepId', 'review'], '推进步骤');
      const step = definition.steps.find(row => row.id === input.stepId);
      if (!step || !view.readyStepIds.includes(step.id)) throw Error('步骤尚不可推进，请核对依赖、暂停状态及尝试预算');
      const upstream = new Set(step.dependsOn), stepsById = new Map(definition.steps.map(row => [row.id, row]));
      for (const id of upstream) for (const parent of stepsById.get(id)!.dependsOn) upstream.add(parent);
      const dependencies = view.steps.filter(row => upstream.has(row.id)).map(row => {
        if (row.status !== 'completed' || !row.outputHash) throw Error('上游结果未固定');
        return { step: stepsById.get(row.id)!, outputHash: row.outputHash };
      });
      let outcome: WorkflowStepOutcome;
      if (step.kind === 'manual-review') {
        if (!input.review) throw Error('请明确填写人工复查结论及理由');
        const review = fields(input.review, ['decision', 'note'], '人工复查结论');
        const note = boundedText(review.note, 1000, '复查理由');
        if (review.decision !== 'approve' && review.decision !== 'reject') throw Error('请明确选择人工复查结论');
        const evidenceFailure = review.decision === 'approve' ? this.deps.dependencyFailure(definition, dependencies) : null;
        outcome = evidenceFailure ? { status: 'failed', message: evidenceFailure } : review.decision === 'reject' ? { status: 'failed', message: note } :
          { status: 'completed', message: note, outputHash: digest({ decision: review.decision, actor, note, upstream: dependencies.map(row => [row.step.id, row.outputHash]) }) };
      } else {
        if (input.review !== undefined) throw Error('此步骤不接受人工结果字段');
        outcome = this.deps.resolve(definition, step, dependencies);
        if (step.kind === 'report' && outcome.status === 'completed') {
          report = this.deps.buildReport(definition.market, definition.projectId, step.linkIds);
          if (!report) throw Error('项目报告引用已变化');
          const bytes = this.checkReport(report, definition, outcome.outputHash);
          if (doc.archivedReportBytes + bytes > totalReportBytes) throw Error('流程报告归档容量已满');
        }
      }
      command = { action: 'step', stepId: step.id, outcome };
    }
    appendWorkflowEvent(definition, saved.run, command, actor, at); // Validate the proposed transition without writing.
    return { action: 'advance', saved, published, command, report };
  }

  private requestHash(market: MarketId, raw: unknown) {
    const encoded = JSON.stringify({ market, input: raw });
    if (Buffer.byteLength(encoded, 'utf8') > 25000) throw Error('流程请求超过容量');
    return digest(encoded);
  }
  private seal(requestHash: string, prepared: Prepared, revision: number, expiresAt: number, actor: string) {
    const intentHash = digest(prepared);
    const signature = createHmac('sha256', this.secret).update(JSON.stringify({ requestHash, intentHash, revision, expiresAt, actor })).digest('hex');
    return intentHash + '.' + signature;
  }
  preview(scope: string, raw: unknown, actorId: string) {
    const actor = boundedText(actorId, 200, '管理员身份'), market = currentMarket(scope), requestHash = this.requestHash(market, raw);
    return this.state.transaction(() => {
      const doc = this.read(), now = this.now(), expiresAt = now + 300000;
      if (doc.revision >= maxMutations) throw Error('流程操作历史容量已满');
      const prepared = this.prepare(doc, market, raw, actor, new Date(now).toISOString());
      return { expectedRevision: doc.revision, expiresAt, previewToken: this.seal(requestHash, prepared, doc.revision, expiresAt, actor),
        definition: prepared.action === 'publish' ? prepared.definition : prepared.published.definition,
        outcome: prepared.action === 'advance' && prepared.command.action === 'step' ? prepared.command.outcome : null, executionEnabled: false };
    });
  }
  confirm(scope: string, raw: unknown, confirmation: Confirmation, actorId: string): Receipt {
    const actor = boundedText(actorId, 200, '管理员身份'), market = currentMarket(scope), requestHash = this.requestHash(market, raw);
    const { expectedRevision, expiresAt, previewToken, requestId, acknowledge } = confirmation;
    if (acknowledge !== true || typeof requestId !== 'string' || !idempotency.test(requestId) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        !Number.isSafeInteger(expiresAt) || typeof previewToken !== 'string' || !sealPattern.test(previewToken)) throw Error('流程写入需要明确确认、版本及有效预览凭据');
    const key = digest({ actor, requestId }), retryHash = digest({ requestHash, expectedRevision, expiresAt, previewToken });
    return this.state.transaction(() => {
      const doc = this.read(), previous = doc.requests.find(row => row.key === key);
      if (previous) {
        if (previous.requestHash !== retryHash) throw Error('幂等键已绑定其他流程操作');
        return previous.receipt;
      }
      if (doc.revision !== expectedRevision) throw Error('流程版本已变化');
      if (doc.revision >= maxMutations) throw Error('流程操作历史容量已满');
      const now = this.now();
      if (now > expiresAt || now < expiresAt - 300000) throw Error('流程预览已过期或服务器时间变化');
      const at = new Date(now).toISOString(), prepared = this.prepare(doc, market, raw, actor, at);
      if (!same(previewToken, this.seal(requestHash, prepared, expectedRevision, expiresAt, actor))) throw Error('流程预览凭据无效或步骤证据已变化');
      let published: Published, saved: SavedRun | null = null;
      if (prepared.action === 'publish') {
        published = { id: prepared.previous?.id || 'workflow_' + randomUUID(), version: (prepared.previous?.version || 0) + 1, definition: prepared.definition, actor, publishedAt: at };
        doc.definitions.push(published);
      } else {
        published = prepared.published;
        if (prepared.action === 'start') {
          saved = { definitionId: published.id, definitionVersion: published.version, run: createWorkflowRun(published.definition, actor, at) };
          doc.runs.push(saved);
        } else {
          saved = prepared.saved;
          saved.run = appendWorkflowEvent(published.definition, saved.run, prepared.command, actor, at);
          if (prepared.report && prepared.command.action === 'step' && prepared.command.outcome.status === 'completed') {
            doc.archivedReportBytes += this.checkReport(prepared.report, published.definition, prepared.command.outcome.outputHash);
            this.state.set(archiveKey(saved.run.id, prepared.command.stepId), prepared.report, 1);
          }
        }
      }
      const revision = ++doc.revision;
      const receipt = { revision, definitionId: published.id, definitionVersion: published.version, runId: saved?.run.id ?? null, runRevision: saved?.run.events.length ?? null,
        contentHash: saved ? saved.run.events.at(-1)?.contentHash || saved.run.identityHash : published.definition.contentHash };
      doc.requests.push({ key, requestHash: retryHash, receipt });
      const next = { ...doc, contentHash: digest(doc) };
      if (Buffer.byteLength(JSON.stringify(next), 'utf8') > maxBytes) throw Error('流程历史容量已满');
      this.state.set(storageKey, next, 1);
      this.state.appendAudit({ id: 'research-workflow:' + randomUUID(), action: 'research-workflow-' + fields(raw, ['action', 'definitionId', 'definitionVersion', 'definition', 'runId', 'stepId', 'review', 'reason'], '流程请求').action,
        at, detail: JSON.stringify({ actor, market, ...receipt }) });
      return receipt;
    });
  }
}
