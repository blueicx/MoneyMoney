const test = require('node:test');
const assert = require('node:assert/strict');
const { ComparisonStageJournal, nextComparisonCheck } = require('../dist/features/comparison-stage-journal');

const now = Date.UTC(2026, 11, 2, 8, 5);
const hour = Math.floor(now / 3600000);
const round = { id: 'auto:' + hour + ':group-a', hour, groupId: 'group-a', generation: 1, market: 'stocks', instrument: 'AAPL', at: new Date(now).toISOString() };
const stage = (name, status, reason = 'fixture') => ({ stage: name, status, reason });

test('diagnostic stages survive reopen, preserve chronology and reject wrong group generation and stale slot writes', () => {
  const documents = new Map();
  const store = { get: key => structuredClone(documents.get(key)), set: (key, value) => documents.set(key, structuredClone(value)), transaction: work => work() };
  let clock = now;
  const journal = new ComparisonStageJournal(store, () => clock);
  assert.equal(journal.read(round).coverage, 'unknown');
  assert.equal(journal.record(round, stage('schedule', 'passed')), true);
  clock += 500;
  assert.equal(journal.record(round, stage('quote', 'blocked', '行情时间不明')), true);
  assert.equal(journal.record(round, stage('quote', 'blocked', '行情时间不明')), true);
  const reopened = new ComparisonStageJournal(store, () => clock);
  assert.deepEqual(reopened.read(round).events.map(event => [event.stage, event.status]), [['schedule', 'passed'], ['quote', 'blocked']]);
  assert.equal(reopened.read(round).coverage, 'partial');
  assert.equal(reopened.read({ ...round, generation: 2 }).coverage, 'unknown');
  assert.equal(reopened.record({ ...round, generation: 2 }, stage('quote', 'passed')), false);
  clock += 720 * 3600000;
  const later = { ...round, id: 'auto:' + (hour + 720) + ':group-z', groupId: 'group-z', hour: hour + 720, at: new Date(clock).toISOString() };
  assert.equal(reopened.record(later, stage('schedule', 'passed')), true);
  assert.equal(documents.size, 1);
  assert.equal(reopened.record(round, stage('model', 'failed')), false);
  assert.equal(reopened.read(round).coverage, 'unknown');
});

test('diagnostic write and read errors do not propagate to execution', () => {
  const journal = new ComparisonStageJournal({ transaction: () => { throw Error('unavailable'); }, get: () => { throw Error('unavailable'); } }, () => now);
  assert.equal(journal.record(round, stage('budget', 'blocked')), false);
  assert.equal(journal.read(round).coverage, 'unknown');
});

test('next check respects the last claimed hour, cooldown, quota reset and paused state', () => {
  const state = { enabled: true, notBefore: now, lastHour: hour };
  assert.equal(nextComparisonCheck({ state, group: { paused: false }, featureEnabled: true, budget: { remaining: 3, day: '2026-12-02' }, now }).earliestAt, '2026-12-02T09:00:00.000Z');
  assert.equal(nextComparisonCheck({ state, group: { paused: false }, featureEnabled: true, budget: { remaining: 1, day: '2026-12-02' }, now }).earliestAt, '2026-12-03T00:00:00.000Z');
  assert.equal(nextComparisonCheck({ state, group: { paused: true }, featureEnabled: true, budget: { remaining: 3, day: '2026-12-02' }, now }).earliestAt, null);
  assert.equal(nextComparisonCheck({ state, group: { paused: false }, featureEnabled: true, budget: { remaining: 1, day: 'wrong' }, now }).earliestAt, null);
});
