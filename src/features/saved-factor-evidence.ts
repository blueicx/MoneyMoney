import { createHash } from 'node:crypto';
import { analyzeCrossSection, runRollingFactorValidation, type FactorObservation } from './factor-cross-section';
import { verifyEvidenceSnapshotHash, type EvidenceSnapshot } from './decision-intelligence';
import { createEvidenceRef } from './evidence-contract';
import type { HistoricalUniverseStore } from './historical-universe';

type Ref = { id: string; hash: string };
export type SavedFactorInput = { universeId: string; factorRef: Ref; outcomeRef?: Ref | null; evaluationAsOf: string; quantiles?: number };
export type SavedFactorDependencies = {
  universe: (id: string) => ReturnType<HistoricalUniverseStore['read']> | null;
  evidence: (id: string) => EvidenceSnapshot | null;
  now?: () => number;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function time(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw Error(label + '需要有效时区');
  return Date.parse(value);
}
function resolve(ref: Ref, kind: string, evaluation: number, deps: SavedFactorDependencies) {
  if (!ref || Object.keys(ref).some(key => !['id','hash'].includes(key)) || typeof ref.id !== 'string' || !ref.id || ref.id.length > 200 || typeof ref.hash !== 'string' || !/^[a-f0-9]{64}$/.test(ref.hash)) throw Error('因子证据引用无效');
  const evidence = deps.evidence(ref.id);
  if (!evidence || evidence.id !== ref.id || evidence.hash !== ref.hash || Buffer.byteLength(JSON.stringify(evidence)) > 256 * 1024 || !verifyEvidenceSnapshotHash(evidence)) throw Error('保存因子证据不存在或 Hash 不可核验');
  if (evidence.market !== 'stocks' || evidence.workspace !== 'research-lab' || evidence.instrument || evidence.fields.kind !== kind) throw Error('因子证据市场、类型或聚合口径不符');
  if (!['historical','live','delayed','cached','partial','stale'].includes(evidence.dataStatus)) throw Error('保存因子证据状态不可用');
  const observed = time(evidence.observedAt, '来源观察时间'), fetched = time(evidence.fetchedAt, '来源抓取时间');
  if (observed > fetched || fetched > evaluation) throw Error('因子证据时间倒置或晚于评估时点');
  const publishedAt = evidence.fields.publishedAt == null ? null : new Date(time(evidence.fields.publishedAt, '来源发布时间')).toISOString();
  const evidenceRef = createEvidenceRef({ market: 'stocks', kind, source: evidence.source.id, contentHash: evidence.hash,
    publishedAt, observedAt: evidence.observedAt, fetchedAt: evidence.fetchedAt, coverage: 'partial',
    unknownReason: '时间为保存的来源声明，缺少因子本地归档凭据；Hash 不认证来源真实性。' });
  return { evidence, observed, fetched, publishedAt, evidenceRef };
}
function rows(value: unknown, returns = false) {
  if (!Array.isArray(value) || !value.length || value.length > 500) throw Error('因子数值列表需要 1–500 个标的');
  const found = new Map<string, number | null>();
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['instrument','value'].includes(key))) throw Error('因子行仅允许标的与数值字段，不能注入行业');
    if (typeof row.instrument !== 'string' || !/^stock:us:[A-Z][A-Z0-9.-]{0,14}$/.test(row.instrument) || found.has(row.instrument)) throw Error('因子标的身份无效或重复');
    if (row.value !== null && (typeof row.value !== 'number' || !Number.isFinite(row.value) || (returns && (row.value < -1 || row.value > 1e6)))) throw Error('因子或简单收益数值无效或超出范围');
    found.set(row.instrument, row.value);
  }
  return found;
}

/** Computes from saved declarations, without inventing an original local availability timestamp. */
export function previewSavedFactorCrossSection(input: SavedFactorInput, deps: SavedFactorDependencies) {
  if (!input || Object.keys(input).some(key => !['universeId','factorRef','outcomeRef','evaluationAsOf','quantiles'].includes(key))) throw Error('保存因子计算仅接受引用与参数字段');
  const evaluation = time(input.evaluationAsOf, '评估截止');
  if (evaluation > (deps.now || Date.now)()) throw Error('评估截止不能晚于当前时点');
  const universe = deps.universe(input.universeId);
  if (!universe || universe.market !== 'stocks' || universe.id !== input.universeId) throw Error('固定成员池不存在或市场不符');
  if (time(universe.createdAt, '成员池实际保存时间') > evaluation) throw Error('成员池晚于评估截止才归档，不能使用');
  const factor = resolve(input.factorRef, 'factor-observations', evaluation, deps), fields = factor.evidence.fields;
  const asOf = time(fields.asOf, '因子时点');
  if (typeof fields.factorKey !== 'string' || !fields.factorKey.trim() || fields.factorKey.length > 120 || typeof fields.factorUnit !== 'string' || !fields.factorUnit.trim() || fields.factorUnit.length > 80) throw Error('因子名称与单位必须明确');
  if (asOf > evaluation || factor.observed > asOf || (factor.publishedAt !== null && Date.parse(factor.publishedAt) > asOf)) throw Error('因子观察或发布时间晚于所选因子时点');
  if (time(universe.asOf, '成员池截止') > asOf || time(universe.fetchedAt, '成员池来源抓取时间') > asOf || time(universe.observedAt, '成员池来源观察时间') > asOf) throw Error('成员观察晚于因子时点');
  const factors = rows(fields.values), evidenceRefs = [factor.evidenceRef];
  let outcomes = new Map<string, number | null>(), periodTo: string | null = null;
  if (input.outcomeRef) {
    const outcome = resolve(input.outcomeRef, 'factor-forward-returns', evaluation, deps), result = outcome.evidence.fields;
    const from = time(result.periodFrom, '结果区间起点'), to = time(result.periodTo, '结果区间终点');
    if (from !== asOf || to <= from || to > evaluation || outcome.observed < to) throw Error('结果区间未与因子时点对齐或含未来数据');
    if (result.currency !== 'USD' || result.returnUnit !== 'fraction' || result.returnKind !== 'simple-gross') throw Error('结果币种或简单毛收益口径不可比较');
    outcomes = rows(result.values, true); periodTo = new Date(to).toISOString(); evidenceRefs.push(outcome.evidenceRef);
  }
  const observations: FactorObservation[] = [...factors].map(([instrument, value]) => ({ instrument, value, evidenceId: factor.evidence.id, industry: null, forwardReturn: outcomes.get(instrument) ?? null }));
  const analysis = analyzeCrossSection({ universe, observations, quantiles: input.quantiles });
  const members = new Map(universe.members.map(member => [member.instrument, member]));
  const matched = observations.filter(row => members.has(row.instrument) && row.value !== null);
  const payload = { schemaVersion: 1, calculationVersion: analysis.calculationVersion, mode: 'retrospective-saved-declarations',
    dataStatus: analysis.matched ? 'partial' : 'unavailable', factorKey: fields.factorKey, factorUnit: fields.factorUnit,
    asOf: new Date(asOf).toISOString(), periodTo, evaluationAsOf: new Date(evaluation).toISOString(),
    universeRef: { id: universe.id, contentHash: universe.contentHash, savedAt: universe.createdAt, asOf: universe.asOf, observedAt: universe.observedAt, fetchedAt: universe.fetchedAt },
    factorRef: { id: factor.evidence.id, hash: factor.evidence.hash }, outcomeRef: input.outcomeRef ? { id: input.outcomeRef.id, hash: input.outcomeRef.hash } : null, evidenceRefs, localArchivedAt: null,
    pointInTimeAvailability: 'unknown', futureInformationIsolationProven: false, sourceAuthenticity: 'unverified',
    coverage: { members: universe.members.length, factors: matched.length, returns: matched.filter(row => row.forwardReturn !== null).length, knownIndustries: matched.filter(row => members.get(row.instrument)?.industry != null).length },
    costCoverage: 'unknown', reason: '仅回顾性比较保存的来源声明；缺少因子和后验结果在当时已归档的凭据，不能宣称排除未来信息或真实样本外通过。简单毛收益不包括未知费用。',
    analysis, observations: observations.filter(row => members.has(row.instrument)), stateWrites: 0, modelCalls: 0, executionEnabled: false };
  return { ...payload, contentHash: digest(payload) };
}

type SavedRollingInput = {
  periods: Omit<SavedFactorInput, 'evaluationAsOf' | 'quantiles'>[];
  evaluationAsOf: string; trainPeriods: number; testPeriods: number; minSamples?: number;
};
export function previewSavedFactorRolling(input: SavedRollingInput, deps: SavedFactorDependencies) {
  if (!input || Object.keys(input).some(key => !['periods','evaluationAsOf','trainPeriods','testPeriods','minSamples'].includes(key)) || !Array.isArray(input.periods) || input.periods.length < 3 || input.periods.length > 24) throw Error('保存因子滚动检验需要 3–24 期明确引用');
  const evidenceCache = new Map<string, EvidenceSnapshot | null>(), universeCache = new Map<string, ReturnType<SavedFactorDependencies['universe']>>();
  const frozen: SavedFactorDependencies = { ...deps,
    evidence: id => { if (!evidenceCache.has(id)) evidenceCache.set(id, structuredClone(deps.evidence(id))); return evidenceCache.get(id)!; },
    universe: id => { if (!universeCache.has(id)) universeCache.set(id, structuredClone(deps.universe(id))); return universeCache.get(id)!; } };
  const periods = input.periods.map(period => {
    if (!period || Object.keys(period).some(key => !['universeId','factorRef','outcomeRef'].includes(key))) throw Error('滚动时期只能包含固定成员和因子／结果引用');
    return previewSavedFactorCrossSection({ ...period, evaluationAsOf: input.evaluationAsOf }, frozen);
  }).sort((a, b) => Date.parse(a.asOf) - Date.parse(b.asOf));
  for (let i = 0; i < periods.length; i++) {
    if (i && periods[i].asOf === periods[i - 1].asOf) throw Error('滚动因子时点重复');
    if (periods[i].factorKey !== periods[0].factorKey || periods[i].factorUnit !== periods[0].factorUnit) throw Error('不同因子或单位不能混入同一滚动检验');
  }
  const analysis = runRollingFactorValidation({ periods: periods.map(period => ({ asOf: period.asOf, observations: period.observations })),
    trainPeriods: input.trainPeriods, testPeriods: input.testPeriods, minSamples: input.minSamples });
  for (const fold of analysis.folds) {
    const start = (fold.index - 1) * input.testPeriods, testStart = Date.parse(periods[start + input.trainPeriods].asOf);
    for (const period of periods.slice(start, start + input.trainPeriods)) {
      const outcome = period.evidenceRefs[1];
      const times = [period.periodTo, outcome?.publishedAt, outcome?.observedAt].filter((value): value is string => Boolean(value));
      if (times.some(value => Date.parse(value) > testStart)) throw Error('训练结果区间、观察或发布时间越过测试时点');
    }
  }
  const payload = { schemaVersion: 1, calculationVersion: analysis.calculationVersion, mode: 'retrospective-saved-declarations',
    dataStatus: analysis.dataStatus === 'insufficient' ? 'unavailable' : 'partial',
    evaluationAsOf: new Date(time(input.evaluationAsOf, '评估截止')).toISOString(), factorKey: periods[0].factorKey, factorUnit: periods[0].factorUnit,
    parameters: { trainPeriods: input.trainPeriods, testPeriods: input.testPeriods, minSamples: input.minSamples ?? 10 },
    periods: periods.map(({ asOf, periodTo, universeRef, factorRef, outcomeRef, evidenceRefs, contentHash, coverage, analysis }) => ({ asOf, periodTo, universeRef, factorRef, outcomeRef, evidenceRefs, contentHash, coverage, excluded: analysis.excluded })),
    analysis, rollingBasis: 'pooled-raw-factor-pairs', pointInTimeAvailability: 'unknown', futureInformationIsolationProven: false,
    reason: '保存引用只支持回顾性窗口对照；已拒绝已知训练结果越过测试时点，缺少当时本地归档证明，不能宣称已验证样本外。窗口使用原始因子排名，未应用行业中性或推算费用。',
    stateWrites: 0, modelCalls: 0, executionEnabled: false };
  return { ...payload, contentHash: digest(payload) };
}
