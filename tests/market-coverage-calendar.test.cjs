const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCoverageCalendar } = require('../dist/features/market-coverage-calendar');

const input = { market:'stocks', instrument:'stock:us:AAPL', timeframe:'1d', from:'2026-11-25', to:'2026-12-02' };
const stamp = day => '2026-11-' + day + 'T20:00:00.000Z';
const proof = (day, state, id) => ({ day: '2026-11-' + day, state, id, source: 'fixture' });

test('calendar distinguishes saved coverage, unknown weekends, calendar closures and confirmed empty jobs', () => {
  const rows = buildCoverageCalendar(input, {
    records: [proof(25, 'available', 'bars-25'), proof(30, 'stale', 'older-30')],
    emptyIntervals: [{ id:'job-27', start:'2026-11-27T00:00:00Z', end:'2026-11-28T00:00:00Z' }],
    unexpectedIntervals: [],
  }).days;
  assert.deepEqual(rows.map(row => row.status), ['available', 'closed', 'source_empty', 'unknown', 'unknown', 'stale', 'unknown']);
  assert.ok(rows[1].sessionEvidence?.sourceUrl.startsWith('https://'));
  assert.equal(rows[3].sessionEvidence, null);
  assert.deepEqual(rows[2].evidence.map(item=>item.id), ['job-27']);
});

test('an explicit open-day schedule can support missing, and conflicts or invalid files remain visible', () => {
  const rows = buildCoverageCalendar(input, {
    records: [proof(25, 'available', 'bars-25'), proof(25, 'conflict', 'delta-25'), proof(30, 'unverifiable', 'broken-30')],
    emptyIntervals: [], unexpectedIntervals: [],
  }).days;
  assert.equal(rows[0].status, 'conflict');
  assert.deepEqual(rows[0].evidence.map(item => item.id), ['bars-25', 'delta-25']);
  assert.equal(rows[2].status, 'missing'); // specifically supported by NYSE early-close calendar evidence
  assert.equal(rows[5].status, 'unverifiable');
  assert.throws(() => buildCoverageCalendar({ ...input, from:'2026-11-31' }, { records:[], emptyIntervals:[], unexpectedIntervals:[] }), /日期/);
  assert.throws(() => buildCoverageCalendar({ ...input, from:'2026-09-01' }, { records:[], emptyIntervals:[], unexpectedIntervals:[] }), /31/);
});
