const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {summarizeComparisonEvidence}=require('../src/features/automatic-comparison-diagnostics');
const {runnerSnapshotHash}=require('../src/features/runner-execution-evidence');
const round={id:'r1',groupId:'g1',market:'stocks',instrument:'MU'};
const snapshot={market:'stocks',instrument:'MU',price:100};snapshot.snapshotHash=runnerSnapshotHash(snapshot);
test('reports only evidence tied to the same round and preserves unknown stages',()=>{
 const x=summarizeComparisonEvidence(round,{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[snapshot]});
 assert.equal(x.snapshot.status,'recorded');assert.equal(x.quote.status,'unknown');assert.equal(x.model.status,'unknown');assert.equal(x.risk.status,'unknown');assert.equal(x.orders.status,'unknown');
});
test('summarizes recorded decision evidence without equating order references to fills',()=>{
 const x=summarizeComparisonEvidence(round,{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[snapshot],results:[{market:'stocks',instrument:'MU',snapshotHash:snapshot.snapshotHash,modelCallStatus:'failed',riskChecks:[{name:'quote-freshness',passed:false}],orderId:'p1'}]});
 assert.equal(x.quote.status,'failed');assert.equal(x.model.status,'failed');assert.equal(x.risk.status,'failed');assert.equal(x.orders.count,1);assert.match(x.orders.reason,/不代表成交/);
});
test('reports skipped and missing model outcomes without implying a successful call',()=>{
 const x=summarizeComparisonEvidence(round,{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[snapshot],results:[
  {market:'stocks',instrument:'MU',snapshotHash:snapshot.snapshotHash,modelCallStatus:'skipped'},
  {market:'stocks',instrument:'MU',snapshotHash:snapshot.snapshotHash}
 ]});
 assert.match(x.model.reason,/跳过 1/);assert.match(x.model.reason,/未记录 1/);assert.doesNotMatch(x.model.reason,/成功 1/);
});
test('does not attribute decisions to a snapshot when the snapshot or decision hash is inconsistent',()=>{
 const corrupted=summarizeComparisonEvidence(round,{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[{...snapshot,price:101}]});
 assert.equal(corrupted.snapshot.status,'unknown');
 const mismatched=summarizeComparisonEvidence(round,{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[snapshot],results:[{market:'stocks',instrument:'MU',snapshotHash:'b'.repeat(64),modelCallStatus:'success',orderId:'p1'}]});
 assert.equal(mismatched.snapshot.status,'recorded');assert.equal(mismatched.model.status,'unknown');assert.equal(mismatched.orders.status,'unknown');
});
test('distinguishes a missing sample from an unverifiable saved sample',()=>{
 const missing=summarizeComparisonEvidence(round,null,'missing');
 const invalid=summarizeComparisonEvidence(round,null,'unverified');
 assert.match(missing.snapshot.reason,/尚未找到/);assert.match(invalid.snapshot.reason,/不可核验/);
});
test('rejects mismatched or malformed evidence instead of attributing it to a round',()=>{
 for(const sample of [{id:'r2',groupId:'g1',hash:'a'.repeat(64),snapshots:[{market:'stocks',instrument:'MU'}]},{id:'r1',groupId:'g1',hash:'bad',snapshots:[{market:'stocks',instrument:'MU'}]},{id:'r1',groupId:'g1',hash:'a'.repeat(64),snapshots:[{market:'crypto',instrument:'MU'}]}]){
  const x=summarizeComparisonEvidence(round,sample);assert.equal(x.snapshot.status,'unknown');assert.match(x.snapshot.reason,/不可核验/);
 }
});
