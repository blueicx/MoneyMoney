const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {CustomIndicatorHistory}=require('../src/features/custom-indicator-history');
const fixture=()=>{
 const snap={id:'snapshot_fixture',asOf:'2026-01-03T00:00:00Z',market:'stocks',dataset:'bars',instrument:'AAPL',timeframe:'1d',partitionId:'part_one',contentHash:'a'.repeat(64)};
 const rows=[2,4].map((close,i)=>({timestamp:'2026-01-0'+(i+1)+'T00:00:00Z',published_at:'2026-01-0'+(i+1)+'T23:00:00Z',close}));
 const proof={instrument:'stock:us:AAPL',contentHash:snap.contentHash,verificationHash:'b'.repeat(64)};
 const state={available:true,rowCount:2,rows,mutateOnRead:false,reads:0};
 const catalog={getSnapshot:()=>snap,listSnapshots:()=>[snap],resolveInstrument:()=>({id:proof.instrument}),
  listPartitions:()=>[{id:'part_one',rowCount:state.rowCount}],
  readWorkflowSnapshot:()=>state.available?proof:null,readSnapshotBarsExact:async()=>{state.reads++;if(state.mutateOnRead)state.available=false;
   return {dataStatus:'historical',rows:state.rows,source:'fixture',adjustment:'unadjusted',currency:null};}};
 const source={kind:'adapter',data:{source:'saved-bars@1',instrument:'stock:us:AAPL',timeframes:['1d']}};
 const service=new CustomIndicatorHistory(catalog,{get(_kind,market){if(market!=='stocks')throw Error('固定版本不存在');return source;}});
 return {service,state,source,snap};
};
test('historical preview checks publish time, unit evidence and snapshot version without writes',async()=>{
 const {service,snap,state}=fixture(), request={snapshotId:snap.id,formula:'lag(close, 1)'};
 const result=await service.preview('stocks',request);
 assert.deepEqual(result.values.map(row=>row.value),[null,2]);assert.equal(result.data.currency,null);
 assert.equal(result.data.snapshotHash,snap.contentHash);
 state.rows[1].published_at='2026-01-04T00:00:00Z';
 await assert.rejects(service.preview('stocks',request),/截止之后/);
 state.mutateOnRead=true;
 await assert.rejects(service.preview('stocks',request),/已变化/);
});
test('rejects out-of-scope adapters or excess archive size before reading bars',async()=>{
 const {service,snap,state,source}=fixture(), request={snapshotId:snap.id,formula:'close',adapter:{id:'daily',version:1}};
 source.data.timeframes=['1h'];
 await assert.rejects(service.preview('stocks',request),/适配器范围/);
 source.data.timeframes=['1d'];state.rowCount=25001;
 await assert.rejects(service.preview('stocks',request),/读入预算/);
 assert.equal(state.reads,0);
 await assert.rejects(service.preview('crypto',request),/不存在/);
});
