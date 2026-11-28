const test = require('node:test'), assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { analyzeCrossSection, runRollingFactorValidation } = require('../src/features/factor-cross-section');

const universe = {
  id: 'historical_universe_00000000-0000-0000-0000-000000000001',
  contentHash: 'a'.repeat(64),
  members: [
    { instrument: 'stock:us:AAA', industry: 'tech', status: 'active' },
    { instrument: 'stock:us:BBB', industry: 'tech', status: 'active' },
    { instrument: 'stock:us:CCC', industry: 'tech', status: 'active' },
    { instrument: 'stock:us:DDD', industry: 'energy', status: 'active' },
    { instrument: 'stock:us:EEE', industry: 'energy', status: 'delisted' },
    { instrument: 'stock:us:FFF', industry: 'energy', status: 'active' },
    { instrument: 'stock:us:GGG', industry: null, status: 'unknown' },
  ],
};
const observation = (instrument, value, forwardReturn = null, industry = null) => ({ instrument, evidenceId: 'evidence-' + instrument, value, forwardReturn, industry });

test('cross-section matches only universe members and preserves exclusions', () => {
  const result = analyzeCrossSection({ universe, observations: [
    observation('stock:us:AAA', 10, 1), observation('stock:us:BBB', 20, 2), observation('stock:us:CCC', 30, 3),
    observation('stock:us:DDD', 5, 1), observation('stock:us:EEE', 15, 2), observation('stock:us:FFF', 25, 3),
    observation('stock:us:GGG', 12, 0),
    observation('stock:us:ZZZ', 99, 9),
  ] });
  assert.equal(result.universeId, universe.id);
  assert.equal(result.universeHash, universe.contentHash);
  assert.equal(result.matched, 7);
  assert.equal(result.universeSize, 7);
  assert.ok(result.excluded.some(row => row.instrument === 'stock:us:ZZZ'));
  assert.equal(result.industryNeutral.industriesUsed, 2);
  assert.equal(result.industryNeutral.industriesInsufficient.length, 0);
  assert.equal(result.groups.length, 5);
  assert.ok(result.groups.some(group => group.averageForwardReturn !== null));
  assert.equal(typeof result.rankIc, 'number');
  assert.match(result.methodologyRef, /^factor-cross-section@1$/);
  assert.match(result.contentHash, /^[a-f0-9]{64}$/);
});

test('cross-section refuses duplicate instruments and non-members are excluded', () => {
  assert.throws(() => analyzeCrossSection({ universe, observations: [
    observation('stock:us:AAA', 10), observation('stock:us:AAA', 11),
  ] }), /重复/);
  const result = analyzeCrossSection({ universe, observations: [observation('stock:us:ZZZ', 10)] });
  assert.equal(result.dataStatus, 'unavailable');
  assert.equal(result.matched, 0);
  assert.equal(result.rankIc, null);
});

test('missing industry falls back to global standardization with a warning', () => {
  const result = analyzeCrossSection({ universe, observations: universe.members.map((member, index) => observation(member.instrument, index + 1, index)) });
  assert.equal(result.industryNeutral.available, true);
  assert.match(result.survivorshipWarning, /缺失行业/);
});

test('rolling validation reports folds and insufficient windows', () => {
  const periods = Array.from({ length: 6 }, (_, period) => ({
    asOf: `2026-0${period + 1}-01T00:00:00Z`,
    observations: ['stock:us:AAA', 'stock:us:BBB', 'stock:us:CCC'].map((instrument, index) => observation(instrument, period * 3 + index + 1, period * 3 + index + 1)),
  }));
  const result = runRollingFactorValidation({ periods, trainPeriods: 2, testPeriods: 1, minSamples: 3 });
  assert.equal(result.folds.length, 4);
  assert.ok(result.folds.every(fold => fold.status === 'ready'));
  assert.equal(result.dataStatus, 'ready');
  assert.equal(result.testHitRate, 1);
  assert.match(result.methodologyRef, /^rolling-oos@1$/);
});

test('rolling validation refuses too few periods', () => {
  assert.throws(() => runRollingFactorValidation({ periods: [{ asOf: '2026-01-01T00:00:00Z', observations: [] }], trainPeriods: 1, testPeriods: 1 }), /至少/);
});

test('rank IC preserves instrument pairs, ties and constant-sample uncertainty',()=>{
 const sample=universe.members.slice(0,3),u={...universe,members:sample};
 const rows=sample.map((m,i)=>observation(m.instrument,[3,1,2][i],[1,3,2][i]));
 const result=analyzeCrossSection({universe:u,observations:rows});
 assert.equal(result.rankIc,-1);assert.equal(result.industryRankIc[0].rankIc,-1);
 assert.equal(analyzeCrossSection({universe:u,observations:[rows[2],rows[0],rows[1]]}).rankIc,-1,'row order does not change paired ranks');
 const tied=sample.map((m,i)=>observation(m.instrument,[1,1,2][i],[3,2,1][i]));
 assert.equal(analyzeCrossSection({universe:u,observations:tied}).rankIc,-.866);
 const constant=sample.map((m,i)=>observation(m.instrument,5,i));
 assert.equal(analyzeCrossSection({universe:u,observations:constant}).rankIc,null);
 assert.equal(analyzeCrossSection({universe:u,observations:constant}).industryRankIc[0].rankIc,null);
});
test('rolling IC uses paired ranks and does not count decreasing signals as hits',()=>{
 const periods=Array.from({length:4},(_,i)=>({asOf:`2026-0${i+1}-01T00:00:00Z`,observations:universe.members.slice(0,3).map((m,j)=>observation(m.instrument,j+1,3-j))}));
 const result=runRollingFactorValidation({periods,trainPeriods:1,testPeriods:1,minSamples:3});
 assert.equal(result.meanTrainIc,-1);assert.equal(result.meanTestIc,-1);assert.equal(result.testHitRate,0);
});
test('paired ranks report partial correlation and stay finite for large valid factors',()=>{
 const u={...universe,members:universe.members.slice(0,5).map(m=>({...m,industry:'all'}))};
 const returns=[1,3,5,2,4];
 const r=analyzeCrossSection({universe:u,observations:u.members.map((m,i)=>observation(m.instrument,i+1,returns[i]))});assert.equal(r.rankIc,.5);assert.equal(r.calculationVersion,'factor-paired-ranks:v2');
 const hugeRows=u.members.map((m,i)=>observation(m.instrument,(i+1)*2e307,5-i));
 const huge=analyzeCrossSection({universe:u,observations:[3,1,4,0,2].map(i=>hugeRows[i])});assert.equal(huge.rankIc,-1);assert.equal(huge.industryRankIc[0].rankIc,-1);
 assert.equal(analyzeCrossSection({universe:u,observations:u.members.map((m,i)=>observation(m.instrument,1e308,i))}).rankIc,null);
});
test('rolling rejects nonfinite or missing numeric fields instead of inventing ranks',()=>{
 for(const value of [NaN,Infinity,undefined]){
  const periods=Array.from({length:3},(_,i)=>({asOf:`2026-0${i+1}-01T00:00:00Z`,observations:universe.members.slice(0,3).map((m,j)=>observation(m.instrument,j===1?value:j,3-j))}));
  assert.throws(()=>runRollingFactorValidation({periods,trainPeriods:1,testPeriods:1,minSamples:3}),/因子|有限|数值|观测/);
 }
});
test('factor groups expose the actual forward-return sample count separately from factor coverage',()=>{
 const u={...universe,members:universe.members.slice(0,3)};
 const result=analyzeCrossSection({universe:u,quantiles:2,observations:u.members.map((m,i)=>observation(m.instrument,i+1,i===0?null:.2))});
 assert.equal(result.groups.reduce((sum,g)=>sum+g.count,0),3);assert.equal(result.groups.reduce((sum,g)=>sum+g.forwardReturnCount,0),2);assert.equal(result.groups[0].forwardReturnCount,0);assert.equal(result.groups[0].averageForwardReturn,null);
});
test('valid large forward returns have finite group averages rather than overflowed output',()=>{
 const u={...universe,members:universe.members.slice(0,3)};
 const result=analyzeCrossSection({universe:u,quantiles:2,observations:u.members.map((m,i)=>observation(m.instrument,i+1,1e308))});assert.ok(result.groups.every(g=>g.averageForwardReturn===1e308));
});
