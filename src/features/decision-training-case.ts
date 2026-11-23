import { createHash } from 'node:crypto';
import type { BlindSessionStore } from './blind-sessions';
import type { DecisionRecord } from './decision-intelligence';
import type { MarketReplayStore, ReplayFrame } from './market-replay';

interface TrainingDependencies {
  blind: (id: string) => ReturnType<BlindSessionStore['view']> | null;
  journal: (id: string) => DecisionRecord | null;
  replay: (id: string) => ReturnType<MarketReplayStore['view']> | null;
}

const intervals: Record<string, number> = { '5m': 300000, '15m': 900000, '1h': 3600000, '1d': 86400000 };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:.+-]{0,239}$/.test(value);
const validTime = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime());
const parseTime = (value: unknown) => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
const iso = (value: number) => new Date(value).toISOString();
function checkedFields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw Error('训练案例字段无效');
  return value as Record<string, unknown>;
}

/** Frame timestamps alone do not prove archival availability for supplemental evidence. */
export function trainingReplayAvailability(frame: ReplayFrame, mode: string) {
  if (mode !== 'observed') return NaN;
  const observed = parseTime(frame.observedAt), published = parseTime(frame.publishedAt);
  if (!validHash(frame.contentHash) || !Number.isFinite(observed) || !Number.isFinite(published)) return NaN;
  if (frame.kind === 'bar') {
    const availability = parseTime(frame.fields?.availabilityObservedAt);
    return observed === availability ? Math.max(observed, published) : NaN;
  }
  if (frame.kind !== 'evidence' || !validHash(frame.fields?.evidenceHash)) return NaN;
  return Math.max(observed, published, parseTime(frame.fields?.fetchedAt));
}

/** Only projects a sealed judgment and an outcome that has already been revealed by the private session. */
export function previewDecisionTrainingCase(raw: unknown, deps: TrainingDependencies) {
  const input = checkedFields(raw, ['market', 'sessionId', 'judgmentId', 'journalId', 'replay']);
  const { market, sessionId, judgmentId, journalId } = input;
  if ((market !== 'stocks' && market !== 'crypto') || !validId(sessionId) || !validId(judgmentId)) throw Error('请选择股票或虚拟币的固定盲测判断');
  const session = deps.blind(sessionId);
  if (!session || session.id !== sessionId || session.market !== market ||
      !validHash(session.manifestHash) || !validHash(session.snapshotHash) || !validId(session.snapshotId) || !intervals[session.timeframe]) throw Error('盲测案例或市场范围不可核验');
  const judgment = session.decisions.find(row => row.id === judgmentId);
  const assessment = session.assessments.find(row => row.decisionId === judgmentId && row.mature === true && row.horizonBars === 1);
  if (!judgment || !assessment || !validHash(judgment.hash)) throw Error('只可选择下一根走势已揭示的固定判断');
  const before = session.bars[judgment.cursor], after = session.bars[judgment.cursor + 1];
  if (!before || !after || !validTime(judgment.knowledgeAt) || !Number.isFinite(before.close) ||
      !Number.isFinite(after.close) || before.close <= 0 || after.close <= 0 || after.time <= before.time) throw Error('盲测已揭示价格或判断时点不可核验');
  const availability = session.availability;
  if (availability !== 'observed' && availability !== 'published') throw Error('历史可用口径不可核验');
  const expectedCutoff = availability === 'observed' ? before.observedAt : Math.max(before.time + intervals[session.timeframe], before.sourcePublishedAt);
  const outcomeAt = availability === 'observed' ? after.observedAt : Math.max(after.time + intervals[session.timeframe], after.sourcePublishedAt);
  if (expectedCutoff !== judgment.knowledgeAt || !validTime(outcomeAt) || outcomeAt <= judgment.knowledgeAt) throw Error('判断截止或下一根可用时点证据不足');
  const actual = after.close > before.close ? 'up' : after.close < before.close ? 'down' : 'flat';
  const correct = actual === judgment.direction;
  if (!['up', 'down', 'flat'].includes(judgment.direction) || correct !== assessment.directionCorrect) throw Error('盲测的成熟方向结果与固定数据不一致');

  let journal = null;
  if (journalId !== undefined && journalId !== null) {
    if (!validId(journalId)) throw Error('日记引用无效');
    const record = deps.journal(journalId);
    if (!record || record.id !== journalId || record.market !== market || record.instrument !== session.instrument ||
        !Number.isFinite(parseTime(record.createdAt)) || JSON.stringify(record).length > 64000) throw Error('日记身份、范围或记录口径不可核验');
    journal = { id: journalId, contentHash: digest(record), declaredAt: iso(parseTime(record.createdAt)), chronology: 'declared_only' as const };
  }
  let replay = null;
  if (input.replay !== undefined && input.replay !== null) {
    const { id, frameId } = checkedFields(input.replay, ['id', 'frameId']);
    if (!validId(id) || !validId(frameId)) throw Error('回放引用无效');
    const record = deps.replay(id), frame = record?.frames.find(row => row.id === frameId);
    if (!record || record.id !== id || record.market !== market || record.instrument !== session.instrument || !validHash(record.manifestHash) ||
        !frame || !validHash(frame.contentHash)) throw Error('回放范围不符或所选帧尚未揭示');
    const availableAt = trainingReplayAvailability(frame, record.availability);
    if (!Number.isFinite(availableAt) || availableAt > judgment.knowledgeAt) throw Error('该回放帧在判断截止后才可用');
    replay = { id, frameId, manifestHash: record.manifestHash, contentHash: frame.contentHash, availableAt: iso(availableAt), temporality: 'visible_at_cutoff' as const };
  }
  const signal = assessment.invalidation;
  const behavior = {
    directionCorrect: correct, declaredStructuredRule: Boolean(judgment.rule),
    invalidationTriggered: signal.available ? signal.triggered ? true : 'mature' in signal && signal.mature ? false : null : null,
    invalidationAdhered: signal.available && signal.triggered && signal.adherence === 'followed' ? true :
      signal.available && signal.triggered && signal.adherence === 'violated' ? false : null,
  };
  const body = {
    schemaVersion: 1 as const, market, instrument: session.instrument, timeframe: session.timeframe, availability,
    blind: { sessionId, judgmentId, manifestHash: session.manifestHash, judgmentHash: judgment.hash, snapshotId: session.snapshotId,
      snapshotHash: session.snapshotHash, knowledgeAt: iso(judgment.knowledgeAt), outcomeAt: iso(outcomeAt), direction: judgment.direction, actual },
    behavior, journal, replay,
    executionEnabled: false as const, ordersCreated: 0, modelCalls: 0,
    reason: '描述已揭示的一步走势与明确的失效回应；日记时间仅为记录声明，不代表历史已知，不推断实际收益。',
  };
  return { ...body, contentHash: digest(body) };
}

type TrainingCase = ReturnType<typeof previewDecisionTrainingCase>;
const minimumKnown = 20;
const keys = ['directionCorrect', 'declaredStructuredRule', 'invalidationTriggered', 'invalidationAdhered'] as const;

export function summarizeDecisionTrainingCases(cases: TrainingCase[]) {
  if (!Array.isArray(cases) || cases.length > 1000) throw Error('训练统计超过保存案例预算');
  const grouped = new Map<string, TrainingCase[]>();
  for (const row of cases) {
    const group = JSON.stringify([row.market, row.timeframe, row.availability]);
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group)!.push(row);
  }
  return [...grouped.values()].map(group => {
    const { market, timeframe, availability } = group[0], selected: TrainingCase[] = [];
    const sessions = new Set<string>(), ends = new Map<string, number>();
    for (const row of [...group].sort((left, right) => left.blind.knowledgeAt.localeCompare(right.blind.knowledgeAt) || left.contentHash.localeCompare(right.contentHash))) {
      const begin = parseTime(row.blind.knowledgeAt), end = parseTime(row.blind.outcomeAt);
      if (!Number.isFinite(begin) || !Number.isFinite(end) || end <= begin || sessions.has(row.blind.sessionId) ||
          begin <= (ends.get(row.instrument) ?? -Infinity)) continue;
      sessions.add(row.blind.sessionId); ends.set(row.instrument, end); selected.push(row);
    }
    const metrics = Object.fromEntries(keys.map(key => {
      const values = selected.map(row => row.behavior[key]);
      const known = values.filter(value => typeof value === 'boolean').length, yes = values.filter(value => value === true).length;
      return [key, { known, yes, unknown: selected.length - known, proportion: known < minimumKnown ? null : yes / known }];
    }));
    return { market, timeframe, availability, eligible: group.length, selected: selected.length, excluded: group.length - selected.length, minimumKnown, metrics,
      reason: '每个盲测会话最多取一个案例，同标的重叠窗口剔除；不足 20 个已知结果仅显示计数。样本不视为独立，不作排名。' };
  });
}
