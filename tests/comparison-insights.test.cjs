const test=require('node:test'), assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {comparisonInsights}=require('../src/features/comparison-insights');
const {runnerSnapshotHash}=require('../src/features/runner-execution-evidence');
const group={market:'stocks',generation:2,groupId:'g',model:'m',instruments:['ABC']};
const at='2026-12-10T10:00:00Z', asOf='2026-12-10T10:10:00Z';
const runnerIds=['rules','review','ai'];
const round={market:'stocks',generation:2,groupId:'g',model:'m',instrument:'ABC',id:'one',at,status:'completed'};
const snap={market:'stocks',instrument:'ABC',price:10,dataAt:at};snap.snapshotHash=runnerSnapshotHash(snap);
const decision=(runnerId)=>({runnerId,id:'d-'+runnerId,market:'stocks',instrument:'ABC',at,action:'NONE',riskChecks:[],snapshotHash:snap.snapshotHash});
const input=()=>({group,runnerIds,asOf,rounds:[round],events:()=>[],observations:()=>[],verifiedOrder:()=>null,
 sample:r=>({id:r.id,groupId:'g',at,snapshots:[snap],results:runnerIds.map(decision)})});
test('uses current generation only, distinguishes partial history and never converts references to fills',()=>{
 const v=input();v.rounds.push({...round,generation:1,id:'older'},{...round,market:'crypto',id:'other'},{...round,id:'blocked',status:'waiting'});
 const read=v.sample;v.sample=r=>{if(r.id==='blocked')return null;const s=read(r);s.results[0].orderId='unknown';return s;};
 v.events=r=>r.id==='blocked'?[{stage:'budget',status:'blocked',reason:'额度不足'}]:[];
 const result=comparisonInsights(v);
 assert.equal(result.total,2);assert.equal(result.funnel.orders,1);assert.equal(result.funnel.filled,0);
 assert.deepEqual(result.causes.map(x=>x.code).sort(),['budget','unverifiedOrder']);
 assert.equal(result.challenge.winner,null);assert.equal(result.challenge.paired,1);
 assert.equal(result.modelCalls,0);assert.equal(result.orderChanges,0);
});
test('rejects snapshot mismatch, cross-account decisions, duplicates and future records',()=>{
 for(const mutate of [s=>s.snapshots=[{...snap,price:11}],s=>s.results[0].runnerId='outsider',s=>s.results.push(s.results[0]),s=>s.results[0].at='2027-01-01',s=>s.results[0].snapshotHash='incorrect']){
  const v=input(),s=v.sample(round);mutate(s);v.sample=()=>s;
  const result=comparisonInsights(v);assert.equal(result.challenge.paired,0);assert.equal(result.funnel.filled,0);
 }
});
test('model profile preserves failures and unknown identities; no made-up opportunity returns',()=>{
 const v=input(),s=v.sample(round);
 Object.assign(s.results[2],{action:'REJECTED',requestedIntent:{action:'BUY',side:'LONG'},modelCallStatus:'success',modelVersion:'requested-only',modelLatencyMs:47});
 s.results[1].modelCallStatus='failed';v.sample=()=>s;
 const report=comparisonInsights(v);
 assert.equal(report.models[0].failed,1);assert.equal(report.models[1].success,1);
 assert.equal(report.models[1].unverifiedIdentity,1);assert.deepEqual(report.models[1].identities,[]);
 assert.equal(report.opportunities[0].horizons.length,0);assert.equal(report.models[1].p95Ms,47);
 assert.equal(report.challenge.winner,null);
});
test('paired challenge needs both ends, exact quantity and costs; never ranks read-only review',()=>{
 const v=input();
 v.rounds=[round,{...round,id:'two',at:'2026-12-10T10:05:00Z'}];
 const sample=v.sample;v.sample=r=>{const s=sample(r);s.at=r.at;
 for(const d of s.results){d.at=r.at;d.id+=r.id;if(d.runnerId!=='review'){d.action=r.id==='one'?'BUY':'SELL';d.orderId=d.id;}}return s};
 v.verifiedOrder=d=>({id:d.id,price:d.action==='BUY'?10:12,quantity:2,side:d.action,feeUsd:0.5,slippageUsd:0,timestamp:d.at,instrumentId:'stock:us:ABC'});
 const report=comparisonInsights(v);assert.equal(report.funnel.filled,2);assert.equal(report.challenge.arms.length,2);
 assert.equal(report.challenge.arms[0].netUsd,3);assert.equal(report.challenge.winner,null);
 const order=v.verifiedOrder;v.verifiedOrder=d=>({...order(d),feeUsd:undefined});
 assert.equal(comparisonInsights(v).challenge.arms[0].netUsd,null);
 v.verifiedOrder=d=>({...order(d),quantity:d.action==='SELL'?1:2});
 assert.equal(comparisonInsights(v).challenge.arms[0].closed,0);
});


test('only complete paired histories with verified model identity and known costs can lead the challenge',()=>{
 const {createHash}=require('node:crypto'),hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
 const v=input(),sample=v.sample,modelInput={market:'stocks'},output={instrument:'ABC'};
 v.rounds=Array.from({length:40},(_,i)=>({...round,id:String(i),at:new Date(Date.parse(at)+1000*i).toISOString()}));
 v.sample=r=>{
  const s=sample(r);s.at=r.at;
  for(const d of s.results){
   d.at=r.at;d.id+=':'+r.id;
   if(d.runnerId==='review')continue;
   d.action=Number(r.id)%2?'SELL':'BUY';d.orderId=d.id;
   if(d.runnerId==='ai')Object.assign(d,{modelVersion:'actual',modelCallStatus:'success',modelRequestRef:'request-'+r.id,
     modelEvidence:{returnedModel:'actual',input:modelInput,output,inputHash:hash(modelInput),outputHash:hash(output)}});
  }
  return s;
 };
 v.verifiedOrder=d=>({id:d.id,price:d.action==='BUY'?10:d.runnerId==='ai'?12:11,quantity:2,side:d.action,feeUsd:0.1,slippageUsd:0,timestamp:d.at,instrumentId:'stock:us:ABC'});
 assert.equal(comparisonInsights(v).challenge.winner,'AI 自主');
 v.rounds[9].status='waiting';assert.equal(comparisonInsights(v).challenge.winner,null);
 v.rounds[9].status='completed';v.rounds.pop();assert.equal(comparisonInsights(v).challenge.winner,null);
});
