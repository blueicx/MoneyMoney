const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {normalizeSettlementEvidence}=require('../src/features/prediction-settlement');
const {resolveBasketRelationship}=require('../src/features/prediction-basket-sources');

test('requires the pinned rule evidence before attestation and an unchanged verified current rule',()=>{
 const asOf=Date.parse('2026-10-03T00:01:00Z'),attestedAt='2026-10-03T00:00:30Z';
 const a=normalizeSettlementEvidence({platform:'Kalshi',marketId:'ONE',capturedAt:'2026-10-03T00:00:00Z',payload:{status:'open',rules_primary:'A'}}),b=normalizeSettlementEvidence({platform:'Kalshi',marketId:'TWO',capturedAt:'2026-10-03T00:00:00Z',payload:{status:'open',rules_primary:'B'}});
 const row={record:{id:'relation-1',attestedAt,left:{instrument:a.instrument,ruleHash:a.rulesHash,evidenceRef:a.evidenceHash},right:{instrument:b.instrument,ruleHash:b.rulesHash,evidenceRef:b.evidenceHash}},ruleStatus:'unchanged'};
 const histories=new Map([[a.instrument,[a]],[b.instrument,[b]]]),deps={list:()=>[row],history:id=>histories.get(id)||[],now:()=>asOf};
 assert.equal(resolveBasketRelationship('relation-1',deps),row);
 histories.set(a.instrument,[{...a,capturedAt:'2026-10-03T00:00:31Z'}]);assert.equal(resolveBasketRelationship('relation-1',deps),null);
 histories.set(a.instrument,[a,{...a,rulesText:'tampered'}]);assert.equal(resolveBasketRelationship('relation-1',deps),null);
});
