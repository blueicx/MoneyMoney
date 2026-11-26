const {test}=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {buildSavedCorrelation}=require('../src/features/saved-correlation');
const base=Date.parse('2026-11-01T00:00:00Z'), day=86400000, at=n=>new Date(base+n*day).toISOString(), hash=c=>c.repeat(64);
const size=2, kinds=['stocks','crypto'], ids=['snapshot_observed_A','snapshot_observed_B'];
function fixture({currencies=['USD','USD'],dates=[[0,1,2,3,4,5,6],[0,1,2,3,4,5,6]],broken=false}={}){
 const snapshots=ids.map((id,i)=>({id,market:kinds[i],instrument:i?'BTCUSD':'AAPL',dataset:'bars',timeframe:'1d',asOf:at(7),contentHash:hash(i?'b':'a')}));
 const refs=snapshots.map((row,i)=>({id:row.id,contentHash:row.contentHash,instrument:i?'crypto:binance:BTCUSD':'stock:us:AAPL'}));
 const reads=[];
 const catalog={getSnapshot:id=>snapshots.find(row=>row.id===id),resolveInstrument:(market,id)=>({id,symbol:market==='stocks'?'AAPL':'BTCUSD'}),
  readSnapshotBarsExact:async row=>{const i=snapshots.indexOf(row);reads.push(i);if(broken&&i===1)throw Error('protected path');
   return {snapshot:row,dataStatus:'historical',source:i?'Binance':'saved feed',currency:currencies[i],session:'regular',adjustment:'adjusted',
    publishedAt:at(6),serverFetchedAt:at(7),rows:dates[i].map((n,j)=>({timestamp:at(n),published_at:at(n),availabilityObservedAt:at(7),close:[100,104,102,109,102,108,101][j]}))};}};
 return {catalog,reads,request:{refs,asOf:at(7),windowDays:5,stepDays:1,windows:size,minSamples:3}};
}
test('frozen lookups read each snapshot once and report rolling exact overlaps',async()=>{
 const f=fixture(),r=await buildSavedCorrelation(f.request,f.catalog,Date.parse(at(8)));
 assert.deepEqual(f.reads,[0,1]);assert.equal(r.dataStatus,'ready');assert.equal(r.windows.length,2);
 assert.deepEqual(r.windows.map(w=>w.pairs[0].value),[1,1]);
 assert.deepEqual(r.windows.map(w=>w.pairs[0].overlap),[4,5]);assert.equal(r.sources[0].evidence.contentHash,hash('a'));
});
test('does not treat missing intervals, cross-currency prices or a damaged snapshot as observations',async()=>{
 const f=fixture({dates:[[0,1,2,3,4,5,6],[0,1,3,4,5,6]]}), r=await buildSavedCorrelation(f.request,f.catalog,Date.parse(at(8)));
 assert.equal(r.windows[0].pairs[0].overlap,3);
 const mixed=fixture({currencies:['USD','USDT']}),m=await buildSavedCorrelation(mixed.request,mixed.catalog,Date.parse(at(8)));
 assert.equal(m.windows[0].pairs[0].value,null);assert.match(m.windows[0].pairs[0].reason,/币种/);
 const bad=fixture({broken:true}), b=await buildSavedCorrelation(bad.request,bad.catalog,Date.parse(at(8)));
 assert.equal(b.dataStatus,'unavailable');assert.doesNotMatch(JSON.stringify(b),/protected path/);
});
test('rejects caller-supplied results and excludes snapshots after the requested cutoff',async()=>{
 const f=fixture();
 await assert.rejects(buildSavedCorrelation({...f.request,series:[]},f.catalog,Date.parse(at(8))),/字段/);
 const result=await buildSavedCorrelation({...f.request,asOf:at(6)},f.catalog,Date.parse(at(8)));
 assert.equal(result.dataStatus,'unavailable');assert.deepEqual(f.reads,[]);
});
