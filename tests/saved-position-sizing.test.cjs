const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
require('ts-node/register/transpile-only');
const {previewSavedPositionSizing}=require('../src/features/saved-position-sizing');
const {describeSavedStrategyResearch}=require('../src/features/strategy-research-drift');
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const ts=Date.parse('2026-11-01T00:00:00Z'),day=86400000,at=i=>ts+i*day,iso=i=>new Date(at(i)).toISOString(),instrument='stock:us:AAPL';
function brier(){
 const forecasts=Array.from({length:20},(_,i)=>{
  const manifest={market:'stocks',instrument,timeframe:'1d',interval:day,source:'saved source',horizonBars:1,model:'fixture/model',promptVersion:'v1',promptHash:'f'.repeat(64),
   target:'close-above-reference',referenceTime:at(i-25),capturedAt:at(i-25)+1000,targetCloseAt:at(i-24),baselines:{version:'fixed-baselines-v1',capturedAt:at(i-25)+1000,neutral:.5,lastCandleDirection:.5}};
  const outcome=i%2,output={model:'fixture/model',probability:outcome?.8:.2},evaluation={source:manifest.source,targetCloseAt:at(i-24),observedAt:at(i-24)+1000,outcome};
  return {id:'aif_'+String(i).padStart(64,'0'),status:'completed',actualModel:manifest.model,manifest,manifestHash:hash(manifest),output,outputHash:hash(output),
   evaluation,evaluationHash:hash(evaluation),completedAt:manifest.capturedAt+1000};
 });
 const id='aic_abcdefab-abcd-abcd-abcd-abcdefabcdef';
 const manifest={version:2,market:'stocks',frozenAt:at(-2),slots:forecasts.map((p,i)=>({reference:'forecast/'+p.id,slot:i,cases:[{
  manifestHash:p.manifestHash,inputHash:p.manifestHash,outputHash:p.outputHash,evaluationHash:p.evaluationHash,promptVersion:p.manifest.promptVersion,
  promptHash:p.manifest.promptHash,target:p.manifest.target,metric:p.manifest.target,horizon:p.manifest.horizonBars,actualModel:p.actualModel,requestedModel:p.manifest.model,baseline:p.manifest.baselines}]}))};
 const input={ref:{kind:'brier',id,hash:hash(manifest)},market:'stocks',instrument,asOf:iso(0),bankroll:1000,currency:'USD',minimumSamples:20};
 const deps={cohort:()=>({id,market:'stocks',manifest,hash:hash(manifest)}),forecast:id=>forecasts.find(p=>p.id===id),experiment:()=>assert.fail(),snapshot:()=>assert.fail()};
 const refreeze=()=>input.ref.hash=hash(manifest);
 return {input,deps,forecasts,manifest,refreeze};
}
function backtest(){
 const id='exp_restricted_'+'a'.repeat(64),snapshotHash='b'.repeat(64),strategyHash='c'.repeat(64),source='saved source';
 const bars=Array.from({length:85},(_,i)=>({time:at(i-90),open:1,close:1,high:1,low:1,volume:100,closed:true,publishedAt:at(i-89)}));
 const trades=Array.from({length:30},(_,i)=>[
  {timeIndex:2*i,direction:'buy',volume:1,executionPrice:100,fee:1,slippage:1,pnl:0},
  {timeIndex:2*i+1,direction:'sell',volume:1,executionPrice:i<20?110:100,fee:1,slippage:1,pnl:i<20?8:-2},
 ]).flat();
 const experiment={id,market:'stocks',instrument,timeframe:'1d',strategyId:'strategy',strategyVersion:strategyHash,dataSnapshotHash:snapshotHash,dataSource:source,createdAt:iso(-3),dataFrom:iso(-90),dataTo:iso(-6),feeRate:.01,slippage:.01};
 const saved={experiment,reproducibility:{engine:'restricted-next-open-v1',input:{market:'stocks',instrument,asOf:at(-4),source,snapshotId:'snapshot_observed_stock',dataHash:snapshotHash,
  version:{id:'strategy',hash:strategyHash,version:1,market:'stocks',interpreterVersion:'v1',createdAt:iso(-91),definition:{timeframe:'1d'}},bars}},backtest:{pnl:140,remainingPositions:0,trades}};
 const proof={id:'snapshot_observed_stock',hash:snapshotHash,instrument,market:'stocks',timeframe:'1d',currency:'USD',source,asOf:iso(-4)};
 const deps={experiment:()=>saved,snapshot:async()=>proof,cohort:()=>assert.fail(),forecast:()=>assert.fail()};
 const input={ref:{kind:'backtest',id,hash:describeSavedStrategyResearch(saved,'stocks').hash},market:'stocks',instrument,asOf:iso(0),currency:'USD',bankroll:2000,maxFraction:.1};
 return {input,deps,proof,saved};
}
test('fixed mature Brier evidence produces a heuristic with stable lineage, independent of the declared bankroll unit',async()=>{
 const f=brier(),r=await previewSavedPositionSizing(f.input,f.deps,at(1));
 assert.equal(r.model,'capped-edge-heuristic');assert.equal(r.dataStatus,'ready');assert.equal(r.stats.samples,20);
 assert.ok(Math.abs(r.stats.brierScore-.04)<1e-12);assert.equal(r.stats.baselineBrier,.25);assert.equal(r.amounts.full,250);
 assert.equal(r.reference.hash,f.input.ref.hash);assert.equal(r.stateWrites,0);assert.equal(r.modelCalls,0);assert.equal(r.executionEnabled,false);
 assert.equal((await previewSavedPositionSizing(f.input,f.deps,at(1))).contentHash,r.contentHash);
});
test('Brier refuses stale, changed or not-yet-mature-at-freeze records instead of pruning them',async()=>{
 const f=brier();
 await assert.rejects(previewSavedPositionSizing({...f.input,asOf:iso(95)},f.deps,at(95)),/有效期/);
 await assert.rejects(previewSavedPositionSizing({...f.input,asOf:iso(-3)},f.deps,at(1)),/尚未保存/);
 f.forecasts[0].output.probability=.99;
 await assert.rejects(previewSavedPositionSizing(f.input,f.deps,at(1)),/不可核验/);
});
test('missing frozen scores stay out of the sizing path even if the source later matures',async()=>{
 const f=brier();f.manifest.slots[0].cases[0].evaluationHash=null;f.refreeze();
 await assert.rejects(previewSavedPositionSizing(f.input,f.deps,at(1)),/冻结时已有唯一成熟/);
});
test('restricted backtest uses saved net closed cycles and the proven quote currency',async()=>{
 const f=backtest(),r=await previewSavedPositionSizing(f.input,f.deps,at(1));
 assert.equal(r.model,'fractional-kelly');assert.equal(r.stats.samples,30);assert.ok(Math.abs(r.stats.payoffRatio-4)<1e-12);assert.equal(r.coverage.openRoundExcluded,false);
 assert.deepEqual(r.amounts,{full:200,half:100,quarter:50});
 await assert.rejects(previewSavedPositionSizing({...f.input,currency:'USDT'},f.deps,at(1)),/资金币种不同/);
 f.proof.hash='d'.repeat(64);
 await assert.rejects(previewSavedPositionSizing(f.input,f.deps,at(1)),/证据已变化/);
});
test('submitting statistics, forged evidence, a different instrument, or an underspecified cutoff does not select server data',async()=>{
 const f=backtest();
 await assert.rejects(previewSavedPositionSizing({...f.input,stats:{samples:90}},f.deps,at(1)),/仅接受/);
 await assert.rejects(previewSavedPositionSizing({...f.input,asOf:'2026-02-31T00:00:00Z'},f.deps,at(1)),/截止时点/);
 await assert.rejects(previewSavedPositionSizing({...f.input,ref:{...f.input.ref,hash:'d'.repeat(64)}},f.deps,at(1)),/Hash/);
 await assert.rejects(previewSavedPositionSizing({...f.input,instrument:'stock:us:MSFT'},f.deps,at(1)),/标的/);
});
