import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';
import { summarizeDecisionTrainingCases, type previewDecisionTrainingCase } from './decision-training-case';

type State = Pick<SQLiteStateStore, 'get' | 'set' | 'transaction' | 'appendAudit' | 'health'>;
type TrainingCase = ReturnType<typeof previewDecisionTrainingCase>;
type Command = { input: Record<string, unknown>; previousId: string | null };
type Saved = { id: string; priorHash: string | null; previousId: string | null; input: Record<string, unknown>; snapshot: TrainingCase;
  requestId: string; requestHash: string; confirmedAt: string; contentHash: string };
type Doc = { schemaVersion: 1; revision: number; cases: Saved[] };
type Confirmation = { expectedRevision: number; expiresAt: number; token: string; requestId: string; acknowledge: boolean };
const capacity = 1000, byteCapacity = 8 * 1024 * 1024, ttl = 5 * 60 * 1000;
const key = (actor: string) => 'decision-training-cases:v1:' + digest(actor);
const casePattern = /^training_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tokenPattern = /^[a-f0-9]{64}\.[a-f0-9]{64}$/;
const requestPattern = /^[A-Za-z0-9._:-]{8,128}$/;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const verifiedHash = (record: { contentHash: string }) => { const { contentHash, ...body } = record; return digest(body) === contentHash; };
const actorId = (value: string) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw Error('训练记录所有者无效');
  return value.trim();
};
const checkedMarket = (market: string) => {
  if (market !== 'stocks' && market !== 'crypto') throw Error('训练只支持股票和虚拟币');
  return market;
};
function command(raw: unknown): Command {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(name => !['input', 'previousId'].includes(name))) throw Error('保存案例请求字段无效');
  const { input, previousId } = raw as Command;
  if (!input || typeof input !== 'object' || Array.isArray(input) || Buffer.byteLength(JSON.stringify(input), 'utf8') > 8000 ||
      (previousId != null && (typeof previousId !== 'string' || !casePattern.test(previousId)))) throw Error('待保存的训练案例或原记录身份无效');
  return { input: structuredClone(input), previousId: previousId ?? null };
}
function caseIdentity(row: TrainingCase) { return JSON.stringify([row.market, row.instrument, row.blind.sessionId, row.blind.judgmentId]); }

/** Keeps decisions and later revisions frozen per owner; no calling code can write into blind sessions or the journal. */
export class DecisionTrainingStore {
  private secret = randomBytes(32);
  constructor(private state: State, private evaluate: (input: unknown) => TrainingCase, private now = Date.now) {}
  private read(actor: string): Doc {
    const row = this.state.get<Doc & { contentHash: string }>(key(actor));
    if (!this.state.health.ok) throw Error('训练历史不可用');
    if (!row) return { schemaVersion: 1, revision: 0, cases: [] };
    const { contentHash, ...doc } = row;
    if (doc.schemaVersion !== 1 || !Array.isArray(doc.cases) || doc.cases.length > capacity || doc.revision !== doc.cases.length ||
        Buffer.byteLength(JSON.stringify(row), 'utf8') > byteCapacity || digest(doc) !== contentHash) throw Error('训练历史 Hash 或结构损坏');
    return doc;
  }
  private evaluateScoped(input: unknown, market: ReturnType<typeof checkedMarket>) {
    const result = this.evaluate(input);
    if (result.market !== market || result.executionEnabled !== false || !verifiedHash(result)) throw Error('案例市场范围或保存证据不可核验');
    return result;
  }
  private prepare(market: ReturnType<typeof checkedMarket>, record: Command, doc: Doc) {
    if (doc.revision >= capacity) throw Error('训练案例历史容量已满');
    if (record.input.market !== market) throw Error('案例市场与当前工作区不一致');
    const snapshot = this.evaluateScoped(record.input, market), id = caseIdentity(snapshot);
    const last = [...doc.cases].reverse().find(row => caseIdentity(row.snapshot) === id);
    if (last && record.previousId === null) throw Error('已存在训练案例，请选择原记录创建修订');
    if (record.previousId !== null && last?.id !== record.previousId) throw Error('只能修订同一判断的最新版本');
    if (last?.snapshot.contentHash === snapshot.contentHash) throw Error('所选训练证据未变化');
    return { snapshot, previousId: last?.id ?? null, priorHash: last?.contentHash ?? null };
  }
  private signed(inputHash: string, resultHash: string, actor: string, revision: number, expiresAt: number) {
    return createHmac('sha256', this.secret).update(JSON.stringify([inputHash, resultHash, actor, revision, expiresAt])).digest('hex');
  }
  preview(scope: string, raw: unknown, owner: string) {
    const market = checkedMarket(scope), actor = actorId(owner), cmd = command(raw);
    return this.state.transaction(() => {
      const doc = this.read(actor), prepared = this.prepare(market, cmd, doc), expiresAt = this.now() + ttl;
      const signature = this.signed(digest(cmd), prepared.snapshot.contentHash, actor, doc.revision, expiresAt);
      return { ...prepared, expectedRevision: doc.revision, expiresAt, token: prepared.snapshot.contentHash + '.' + signature };
    });
  }
  confirm(scope: string, raw: unknown, confirmation: Confirmation, owner: string) {
    const market = checkedMarket(scope), actor = actorId(owner), cmd = command(raw);
    const { expectedRevision, expiresAt, token, requestId, acknowledge } = confirmation;
    if (cmd.input.market !== market || acknowledge !== true || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !Number.isSafeInteger(expiresAt) ||
        typeof token !== 'string' || !tokenPattern.test(token) || typeof requestId !== 'string' || !requestPattern.test(requestId)) throw Error('训练案例需要预览版本、凭据和明确确认');
    const inputHash = digest(cmd), requestHash = digest({ market, cmd, expectedRevision, expiresAt, token });
    return this.state.transaction(() => {
      const doc = this.read(actor), previous = doc.cases.find(row => row.requestId === requestId);
      if (previous) {
        if (previous.requestHash !== requestHash || previous.snapshot.market !== market) throw Error('幂等键已绑定其他案例');
        return previous;
      }
      if (expectedRevision !== doc.revision) throw Error('训练历史版本已变化');
      const now = this.now();
      if (!Number.isSafeInteger(now) || expiresAt < now || expiresAt > now + ttl) throw Error('案例预览已过期或服务器时间变化');
      const [fixedHash, signature] = token.split('.');
      if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(this.signed(inputHash, fixedHash, actor, expectedRevision, expiresAt), 'hex'))) throw Error('预览凭据无效');
      const prepared = this.prepare(market, cmd, doc);
      if (prepared.snapshot.contentHash !== fixedHash) throw Error('训练证据已变化，请重新预览');
      const body = { ...prepared, id: 'training_' + randomUUID(), input: cmd.input, requestId, requestHash, confirmedAt: new Date(now).toISOString() };
      const record = { ...body, contentHash: digest(body) };
      const next = { schemaVersion: 1, revision: doc.revision + 1, cases: [...doc.cases, record] };
      const sealed = { ...next, contentHash: digest(next) };
      if (Buffer.byteLength(JSON.stringify(sealed), 'utf8') > byteCapacity) throw Error('训练历史容量已满');
      this.state.set(key(actor), sealed, 1);
      this.state.appendAudit({ id: 'decision-training:' + record.id, action: 'decision-training-case-confirm',
        detail: JSON.stringify({ actor, market, id: record.id, confirmedAt: record.confirmedAt, contentHash: record.contentHash, previousId: record.previousId }), at: record.confirmedAt });
      return record;
    });
  }
  list(scope: string, owner: string) {
    const market = checkedMarket(scope), doc = this.read(actorId(owner)), latest = new Map<string, TrainingCase>();
    const cases = doc.cases.filter(row => row.snapshot.market === market).map(row => {
      latest.set(caseIdentity(row.snapshot), row.snapshot);
      return { id: row.id, previousId: row.previousId, contentHash: row.contentHash, instrument: row.snapshot.instrument,
        sessionId: row.snapshot.blind.sessionId, judgmentId: row.snapshot.blind.judgmentId, confirmedAt: row.confirmedAt };
    });
    return { revision: doc.revision, cases, summary: summarizeDecisionTrainingCases([...latest.values()]) };
  }
  get(scope: string, id: string, owner: string) {
    const market = checkedMarket(scope), doc = this.read(actorId(owner));
    const record = doc.cases.find(row => row.id === id && row.snapshot.market === market);
    if (!record) throw Error('训练案例不存在');
    let currentHash: string | null = null;
    try { currentHash = this.evaluateScoped(record.input, market).contentHash; } catch { /* Keep the original observation available. */ }
    return { record, evidenceStatus: currentHash === record.snapshot.contentHash ? 'matches' as const : 'needs_review' as const, currentHash };
  }
}
