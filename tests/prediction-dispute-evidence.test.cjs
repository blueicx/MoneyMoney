const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { normalizeSettlementEvidence, buildSettlementTimeline } = require('../src/features/prediction-settlement');

const conditionId = `0x${'c'.repeat(64)}`;
function evidence(row) {
  return normalizeSettlementEvidence({ platform: 'Polymarket', marketId: '2468', capturedAt: '2026-10-03T00:00:00Z', payload: { id: '2468', conditionId, closed: true }, resolutionPayload: { data: [{ condition_id: conditionId, status: 'proposed', ...row }] } });
}

test('missing dispute fields stay unknown; explicit evidence remains distinguishable', () => {
  assert.equal(evidence({}).disputeStatus, 'unknown');
  assert.equal(evidence({ was_disputed: false }).disputeStatus, 'not-disputed');
  assert.equal(evidence({ was_disputed: true }).disputeStatus, 'disputed');
  assert.equal(evidence({ was_disputed: true, was_arbitrated: true }).disputeStatus, 'arbitrated');
});

test('legacy unsupported not-disputed claims and malformed times stay unknown in timeline', () => {
  const old = { ...evidence({}), disputeStatus: 'not-disputed', determinationAt: 'invalid' };
  const stage = buildSettlementTimeline(old).stages.find(item => item.key === 'dispute');
  assert.equal(stage.status, 'unknown');
  assert.equal(stage.at, null);
  assert.equal(stage.timeKind, 'unknown');
  const future = buildSettlementTimeline({ ...evidence({ was_disputed: true }), determinationAt: '2026-10-04T00:00:00Z' }).stages.find(item => item.key === 'dispute');
  assert.equal(future.at, null);
  assert.equal(future.timeKind, 'unknown');
});

test('dashboard uses the evidence-aware dispute stage for legacy records', async () => {
  const source = require('./helpers/dashboard-source.cjs').readDashboardSource();
  const render = source.match(/async function togglePredictionSettlement\(token\) \{[\s\S]*?\r?\n\}\r?\nfunction attachPredictionRelationshipCheck/)?.[0].replace(/\r?\nfunction attachPredictionRelationshipCheck$/, '');
  assert.ok(render);
  const old = { ...evidence({}), disputeStatus: 'not-disputed' };
  const panel = { dataset: {}, hidden: true, innerHTML: '', insertAdjacentHTML() {} };
  const timeline = buildSettlementTimeline(old); delete timeline.audit;
  const context = { predictionRadarState: { cards: new Map([['x', { platform: 'Polymarket', id: '2468' }]]) }, document: { getElementById: () => panel }, fetch: async () => ({ ok: true, json: async () => ({ success: true, data: old, timeline }) }), safeNewsText: value => String(value ?? ''), renderPredictionRuleAudit: () => '', attachPredictionRelationshipCheck() {}, attachPredictionBasket() {}, URL };
  await require('node:vm').runInNewContext(render + ';togglePredictionSettlement("x")', context);
  assert.match(panel.innerHTML, /争议：未知/);
  assert.doesNotMatch(panel.innerHTML, /争议：not-disputed/);
});
