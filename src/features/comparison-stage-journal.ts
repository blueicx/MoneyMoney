import type { AutomaticComparisonRound } from './ai-comparison-scheduler';
import type { SQLiteStateStore } from '../storage/sqlite-state';

const hourMs = 3_600_000;
const retainedHours = 720;
const maxEvents = 24;
const stages = ['schedule', 'budget', 'quote', 'snapshot', 'model', 'risk', 'orders'] as const;
const statuses = ['started', 'passed', 'blocked', 'failed', 'skipped'] as const;
type Identity = Pick<AutomaticComparisonRound, 'id' | 'hour' | 'groupId' | 'generation' | 'market' | 'instrument'>;
type Store = Pick<SQLiteStateStore, 'transaction' | 'get' | 'set'>;
type StageInput = { stage: typeof stages[number]; status: typeof statuses[number]; reason: string; evidenceId?: string };
type StageEvent = StageInput & { at: string };
type StageDocument = { version: 1; identity: Identity; events: StageEvent[] };

function identityOf({ id, hour, groupId, generation, market, instrument }: Identity): Identity {
  return { id, hour, groupId, generation, market, instrument };
}

function sameRound(left: Identity, right: Identity) {
  return left.id === right.id && left.hour === right.hour && left.groupId === right.groupId
    && left.generation === right.generation && left.market === right.market && left.instrument === right.instrument;
}

function validEvent(event: StageEvent) {
  return event && stages.includes(event.stage) && statuses.includes(event.status)
    && typeof event.reason === 'string' && event.reason.length > 0 && event.reason.length <= 180
    && Number.isFinite(Date.parse(event.at)) && (event.evidenceId === undefined || /^rs_[a-f0-9]{64}$/.test(event.evidenceId));
}

/** One ring slot per claim hour. A failed observation must never change execution. */
export class ComparisonStageJournal {
  constructor(private readonly store: Store, private readonly now = Date.now) {}

  private key(hour: number) { return `automatic-comparison-stages:v1:${hour % retainedHours}`; }

  record(round: Identity, input: StageInput): boolean {
    try {
      const now = this.now(), currentHour = Math.floor(now / hourMs);
      if (!Number.isSafeInteger(round.hour) || round.hour < 0 || round.hour > currentHour || currentHour - round.hour >= retainedHours) return false;
      const event = { ...input, at: new Date(now).toISOString() };
      if (!validEvent(event)) return false;
      const key = this.key(round.hour);
      return this.store.transaction(() => {
        const previous = this.store.get<StageDocument>(key);
        if (previous && (previous.version !== 1 || previous.identity.hour >= round.hour && !sameRound(previous.identity, round))) return false;
        const prior = previous?.identity.hour === round.hour ? previous.events : [];
        if (!Array.isArray(prior) || prior.some(row => !validEvent(row))) return false;
        const duplicate = prior.some(row => row.stage === event.stage && row.status === event.status
          && row.reason === event.reason && row.evidenceId === event.evidenceId);
        if (duplicate) return true;
        if (prior.length >= maxEvents || (prior.length && prior[prior.length - 1].at > event.at)) return false;
        this.store.set(key, { version: 1, identity: identityOf(round), events: [...prior, event] });
        return true;
      });
    } catch { return false; }
  }

  read(round: Identity): { coverage: 'recorded' | 'partial' | 'unknown'; events: StageEvent[] } {
    const unknown = { coverage: 'unknown', events: [] } as const;
    try {
      const document = this.store.get<StageDocument>(this.key(round.hour));
      if (!document || document.version !== 1 || !sameRound(document.identity, round) || !Array.isArray(document.events)
        || !document.events.length || document.events.length > maxEvents || document.events.some(row => !validEvent(row))) return { ...unknown, events: [] };
      const present = new Set(document.events.map(row => row.stage));
      return { coverage: present.size === stages.length ? 'recorded' : 'partial', events: document.events };
    } catch { return { ...unknown, events: [] }; }
  }
}

export function nextComparisonCheck({ state, group, featureEnabled, budget, now }: {
  state: { enabled: boolean; notBefore: number; lastHour: number | null };
  group?: { paused: boolean };
  featureEnabled: boolean;
  budget: { remaining: number; day: string };
  now: number;
}): { earliestAt: string | null; reason: string } {
  if (!featureEnabled) return { earliestAt: null, reason: '服务端模拟能力已关闭' };
  if (!state.enabled || group?.paused) return { earliestAt: null, reason: '调度已暂停' };
  if (!group) return { earliestAt: null, reason: '当前市场未创建对照组' };
  if (!Number.isFinite(now) || !Number.isFinite(state.notBefore)
    || !Number.isSafeInteger(budget.remaining) || budget.remaining < 0 || budget.remaining > 24) return { earliestAt: null, reason: '可检查时间未知' };
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== budget.day) return { earliestAt: null, reason: '共享额度的 UTC 日期不可核验' };
  const nextHour = state.lastHour === null ? now : (state.lastHour + 1) * hourMs;
  const reset = budget.remaining < 2 ? Date.parse(today + 'T00:00:00Z') + 24 * hourMs : now;
  return { earliestAt: new Date(Math.max(now, state.notBefore, nextHour, reset)).toISOString(),
    reason: budget.remaining < 2 ? '共享额度最早在下个 UTC 日可重新检查' : '受全局轮转、租约与行情门控约束' };
}
