import { exchangeSessionContext } from './exchange-session-context';

const dayMs = 86_400_000;
type Scope = { market: string; instrument: string; timeframe: string; from: string; to: string };
export type CoverageRecord = { day: string; state: 'available' | 'stale' | 'conflict' | 'unverifiable'; id: string; source: string };
export type EmptyInterval = { id: string; start: string; end: string; source?: string };

export function coverageDay(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('覆盖日历需要有效的日期');
  const at = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== value) throw Error('覆盖日历日期无效');
  return at;
}

export function coverageWindow(from: string, to: string) {
  const start = coverageDay(from), end = coverageDay(to);
  if (end <= start || end - start > 31 * dayMs) throw Error('覆盖日历每次需要选择 1–31 天');
  return { start, end };
}

export function buildCoverageCalendar(input: Scope, evidence: {
  records: CoverageRecord[]; emptyIntervals: EmptyInterval[]; scanLimited?: boolean; completeThrough?: number;
}) {
  const { start, end } = coverageWindow(input.from, input.to);
  const days = [];
  for (let at = start; at < end; at += dayMs) {
    const day = new Date(at).toISOString().slice(0, 10);
    const records: Array<{ id: string; source: string; state: string }> = evidence.records.filter(row => row.day === day)
      .map(({ id, source, state }) => ({ id, source, state }));
    const empty = evidence.emptyIntervals.filter(row => Date.parse(row.start) <= at && Date.parse(row.end) >= at + dayMs);
    for (const { id, source } of empty) records.push({ id, source: source||'已保存的来源响应', state: 'source_empty' });
    const session = input.market === 'stocks' && input.instrument.startsWith('stock:us:')
      ? exchangeSessionContext('us', at + 18 * 3_600_000) : null;
    const sessionEvidence = session?.sourceUrl ? { date: day, source: session.source, sourceUrl: session.sourceUrl,
      publishedAt: session.publishedAt, closed: session.verifiedClosed } : null;
    const states = new Set(records.map(row => row.state));
    const positive = states.has('available') || states.has('stale');
    const conflict = states.has('conflict') || (positive && (states.has('source_empty') || sessionEvidence?.closed));
    const status = conflict ? 'conflict' : states.has('available') ? 'available' : states.has('stale') ? 'stale'
      : states.has('unverifiable') ? 'unverifiable' : sessionEvidence?.closed ? 'closed' : empty.length ? 'source_empty'
      : sessionEvidence && !evidence.scanLimited && at + dayMs <= (evidence.completeThrough ?? Infinity) ? 'missing' : 'unknown';
    days.push({ day, status, sessionEvidence, evidence: records.slice(0, 12), evidenceCount: records.length });
  }
  return { ...input, dateBasis: input.market === 'options' ? 'archived-trade-date' : 'UTC', scanLimited: !!evidence.scanLimited, days };
}
