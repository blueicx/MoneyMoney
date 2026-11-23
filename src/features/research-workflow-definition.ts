import { createHash } from 'node:crypto';
import { MARKET_IDS, type MarketId } from './research-contracts';

export const RESEARCH_WORKFLOW_STEP_KINDS = ['screen', 'snapshot', 'backtest', 'stress', 'manual-review', 'report'] as const;
type StepKind = typeof RESEARCH_WORKFLOW_STEP_KINDS[number];
type EvidenceStepKind = Exclude<StepKind, 'manual-review' | 'report'>;
export interface WorkflowEvidencePin { id: string; contentHash: string }
type CommonStep = { id: string; label: string; dependsOn: string[] };
export type ResearchWorkflowStep = CommonStep & (
  { kind: EvidenceStepKind; reference: WorkflowEvidencePin } |
  { kind: 'manual-review' } |
  { kind: 'report'; linkIds: string[] }
);

export interface ResearchWorkflowDefinition {
  schemaVersion: 1;
  title: string;
  market: MarketId;
  projectId: string;
  attemptBudget: number;
  steps: ResearchWorkflowStep[];
  order: string[];
  contentHash: string;
}

const projectIdPattern = /^project_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const stepIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const evidenceIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const maxSteps = 16;
const maxAttempts = 64;
const stage: Record<StepKind, number> = { screen: 0, snapshot: 1, backtest: 2, stress: 2, 'manual-review': 3, report: 4 };

function checkedObject(raw: unknown, fields: readonly string[], label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !fields.includes(key))) {
    throw new Error(`${label}字段无效`);
  }
  return raw as Record<string, unknown>;
}

function knownText(raw: unknown, max: number, label: string): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > max) throw new Error(`${label}为空或超过长度限制`);
  return raw.trim();
}

function checkedIds(raw: unknown, min: number, max: number, pattern: RegExp, label: string): string[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max ||
      raw.some(id => typeof id !== 'string' || !pattern.test(id)) || new Set(raw).size !== raw.length) {
    throw new Error(`${label}无效、重复或超过容量`);
  }
  return [...raw].sort();
}

function parseStep(raw: unknown): ResearchWorkflowStep {
  const row = checkedObject(raw, ['id', 'label', 'dependsOn', 'kind', 'reference', 'linkIds'], '流程步骤');
  const kind = row.kind as StepKind;
  if (!RESEARCH_WORKFLOW_STEP_KINDS.includes(kind)) throw new Error('流程步骤类型无效');
  const { id } = row;
  if (typeof id !== 'string' || !stepIdPattern.test(id)) throw new Error('流程步骤身份无效');
  const common = { id, label: knownText(row.label, 120, '步骤名称'), dependsOn: checkedIds(row.dependsOn, 0, maxSteps - 1, stepIdPattern, '步骤依赖') };
  if (kind === 'manual-review') {
    checkedObject(raw, ['id', 'label', 'dependsOn', 'kind'], '人工复查步骤');
    return { ...common, kind };
  }
  if (kind === 'report') {
    checkedObject(raw, ['id', 'label', 'dependsOn', 'kind', 'linkIds'], '报告步骤');
    return { ...common, kind, linkIds: checkedIds(row.linkIds, 2, 6, evidenceIdPattern, '报告引用') };
  }
  checkedObject(raw, ['id', 'label', 'dependsOn', 'kind', 'reference'], '证据步骤');
  const ref = checkedObject(row.reference, ['id', 'contentHash'], '固定来源');
  if (typeof ref.id !== 'string' || !evidenceIdPattern.test(ref.id) || typeof ref.contentHash !== 'string' || !hashPattern.test(ref.contentHash)) {
    throw new Error('步骤必须选择有明确身份和内容 Hash 的已保存来源');
  }
  return { ...common, kind, reference: { id: ref.id, contentHash: ref.contentHash } };
}

/** Pure validation. Topology orders steps; it does not prove cross-record data lineage. */
export function defineResearchWorkflow(raw: unknown): ResearchWorkflowDefinition {
  const input = checkedObject(raw, ['title', 'market', 'projectId', 'attemptBudget', 'steps'], '研究流程');
  const title = knownText(input.title, 160, '流程名称'), market = input.market as MarketId;
  if (!MARKET_IDS.includes(market)) throw new Error('流程须选择一个具体市场');
  const { projectId, attemptBudget } = input;
  if (typeof projectId !== 'string' || !projectIdPattern.test(projectId)) throw new Error('流程项目身份无效');
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > maxSteps) throw new Error('流程步骤数量必须为 1–16');
  if (typeof attemptBudget !== 'number' || !Number.isSafeInteger(attemptBudget) || attemptBudget < input.steps.length || attemptBudget > maxAttempts) {
    throw new Error('尝试预算不得少于步骤数，且最多 64 次');
  }
  const steps = input.steps.map(parseStep).sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const byId = new Map(steps.map(step => [step.id, step]));
  if (byId.size !== steps.length) throw new Error('流程步骤身份重复');
  if (steps.some(step => step.dependsOn.some(id => !byId.has(id)))) throw new Error('流程的依赖步骤不存在');

  const order: string[] = [], ancestors = new Map<string, Set<string>>();
  while (order.length < steps.length) {
    const ready = steps.find(step => !ancestors.has(step.id) && step.dependsOn.every(id => ancestors.has(id)));
    if (!ready) throw new Error('流程依赖存在环路');
    order.push(ready.id);
    ancestors.set(ready.id, new Set(ready.dependsOn.flatMap(id => [id, ...ancestors.get(id)!])));
  }
  for (const step of steps) {
    const available = (kind: StepKind) => [...ancestors.get(step.id)!].some(id => byId.get(id)!.kind === kind);
    if (step.dependsOn.some(id => stage[byId.get(id)!.kind] >= stage[step.kind])) throw new Error('依赖必须指向更早的研究阶段');
    if ((step.kind === 'backtest' || step.kind === 'stress') && !available('snapshot')) throw new Error('回测和压力步骤须依赖固定快照');
    if (step.kind === 'manual-review' && !step.dependsOn.length) throw new Error('人工复查须选择至少一个证据依赖');
    if (step.kind === 'report' && !available('manual-review')) throw new Error('报告须依赖人工复查');
  }
  const data = { schemaVersion: 1 as const, title, market, projectId, attemptBudget, steps, order };
  return { ...data, contentHash: createHash('sha256').update(JSON.stringify(data)).digest('hex') };
}
