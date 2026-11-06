const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { createEvidenceSnapshot } = require('../src/features/decision-intelligence');
const { previewPredictionBasket, verifyPredictionBasketRuleEvidence } = require('../src/features/prediction-basket-scenarios');
const { normalizeSettlementEvidence } = require('../src/features/prediction-settlement');

function fixture() {
  const time = '2026-10-03T00:00:00Z', asOf = '2026-10-03T00:00:30Z', ruleHash = 'a'.repeat(64);
  const create = (id, instrument, fields) => createEvidenceSnapshot({ id, market: 'prediction', instrument, workspace: 'prediction-basket-quote', dataStatus: 'historical', source: { id: 'manual', name: '声明报价' }, observedAt: time, fetchedAt: time, fields: { currency: 'USD', quantityUnit: 'contract', settlementBasis: 'binary-0-1', payoutPerWinningContract: 1, yesBid: 0.3, yesAsk: 0.4, noBid: 0.6, noAsk: 0.7, ruleHash, ...fields } });
  const left = create('quote-left', 'prediction:kalshi:ONE', {}), right = create('quote-right', 'prediction:kalshi:TWO', {});
  const record = { id: 'rel-1', market: 'prediction', attestedAt: time, relationship: 'left-implies-right', semanticStatus: 'human-attested', executionEnabled: false, left: { instrument: left.instrument, ruleHash }, right: { instrument: right.instrument, ruleHash } };
  const relation = { record: { ...record, hash: require('node:crypto').createHash('sha256').update(JSON.stringify(record)).digest('hex') }, ruleStatus: 'unchanged' };
  const input = { asOf, legs: [{ evidenceId: left.id, outcome: 'YES', quantity: 10 }, { evidenceId: right.id, outcome: 'NO', quantity: 5 }], relationshipIds: ['rel-1'] };
  const deps = { evidence: id => [left, right].find(row => row.id === id) || null, relationship: id => id === 'rel-1' ? relation : null, now: () => Date.parse('2026-10-03T00:01:00Z') };
  return { input, deps, left, right, relation };
}

test('enumerates explicitly related binary outcomes and keeps hypothetical cost and fee limits visible', () => {
  const { input, deps } = fixture();
  const out = previewPredictionBasket(input, deps);
  assert.equal(out.scenarios.length, 3);
  assert.deepEqual(out.groups.map(row => [row.currency, row.entryCost, row.minGrossProfit, row.maxGrossProfit]), [['USD', '7.5', '-7.5', '2.5']]);
  assert.equal(out.executionEnabled, false);
  assert.equal(out.fees, null);
  assert.match(out.reason, /声明|假设/);
});

test('rejects tampered, stale or unsynchronised quotes and changed relationship rules', () => {
  let f = fixture(); f.left.fields.yesAsk = 0.1; assert.throws(() => previewPredictionBasket(f.input, f.deps), /Hash|证据/);
  f = fixture(); f.input.asOf = '2026-10-03T00:02:00Z'; f.deps.now = () => Date.parse('2026-10-03T00:03:00Z'); assert.throws(() => previewPredictionBasket(f.input, f.deps), /时间|60/);
  f = fixture(); f.relation.ruleStatus = 'changed'; assert.throws(() => previewPredictionBasket(f.input, f.deps), /关系|规则/);
  f = fixture(); f.input.legs[0].result = 999; assert.throws(() => previewPredictionBasket(f.input, f.deps), /字段/);
});

test('future or cross-market relationship attestations cannot be used as-of evidence', () => {
  const resign = record => { const { hash, ...body } = record; record.hash = require('node:crypto').createHash('sha256').update(JSON.stringify(body)).digest('hex'); };
  let f = fixture(); f.relation.record.attestedAt = '2026-10-03T00:00:31Z'; resign(f.relation.record); assert.throws(() => previewPredictionBasket(f.input, f.deps), /关系|时间/);
  f = fixture(); f.relation.record.market = 'stocks'; resign(f.relation.record); assert.throws(() => previewPredictionBasket(f.input, f.deps), /关系|市场/);
});

test('rule evidence binds saved source, content, identity and declared capture time', () => {
  const row = normalizeSettlementEvidence({ platform: 'Kalshi', marketId: 'ONE', capturedAt: '2026-10-03T00:00:00Z', payload: { status: 'open', rules_primary: 'Explicit rule' } });
  const at = Date.parse('2026-10-03T00:00:30Z');
  assert.equal(verifyPredictionBasketRuleEvidence(row, row.instrument, row.rulesHash, at, row.evidenceHash), true);
  assert.equal(verifyPredictionBasketRuleEvidence({ ...row, rulesText: 'changed' }, row.instrument, row.rulesHash, at, row.evidenceHash), false);
  assert.equal(verifyPredictionBasketRuleEvidence(row, 'prediction:kalshi:OTHER', row.rulesHash, at, row.evidenceHash), false);
  assert.equal(verifyPredictionBasketRuleEvidence({ ...row, capturedAt: '2026-10-04T00:00:00Z' }, row.instrument, row.rulesHash, at, row.evidenceHash), false);
});

test('does not infer the contract unit or binary payout', () => {
  const f = fixture();
  const missing = createEvidenceSnapshot({ ...f.left, fields: { ...f.left.fields, payoutPerWinningContract: null } });
  const old = f.deps.evidence; f.deps.evidence = id => id === f.left.id ? missing : old(id);
  assert.throws(() => previewPredictionBasket(f.input, f.deps), /单位|结算/);
});

test('separates USD and USDT without assuming an exchange rate', () => {
  const f=fixture(),other=createEvidenceSnapshot({...f.right,fields:{...f.right.fields,currency:'USDT'}}),old=f.deps.evidence;f.deps.evidence=id=>id===f.right.id?other:old(id);
  const out=previewPredictionBasket(f.input,f.deps);assert.deepEqual(out.groups.map(row=>[row.currency,row.entryCost,row.minGrossProfit,row.maxGrossProfit]),[['USD','4','-4','6'],['USDT','3.5','-3.5','1.5']]);
});

test('rejects crossed or invalid prices, future as-of and duplicate instruments', () => {
  let f=fixture();const crossed=createEvidenceSnapshot({...f.left,fields:{...f.left.fields,yesBid:.9,yesAsk:.4}}),old=f.deps.evidence;f.deps.evidence=id=>id===f.left.id?crossed:old(id);assert.throws(()=>previewPredictionBasket(f.input,f.deps),/交叉/);
  f=fixture();f.input.asOf='2026-10-03T00:02:00Z';assert.throws(()=>previewPredictionBasket(f.input,f.deps),/时点/);
  f=fixture();f.input.legs[1].evidenceId=f.input.legs[0].evidenceId;assert.throws(()=>previewPredictionBasket(f.input,f.deps),/重复/);
});
