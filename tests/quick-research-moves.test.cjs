const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {quickResearchMoves}=require('../src/features/quick-research-moves');
const now=Date.parse('2026-12-02T20:00:00Z');
const instrument='stock:us:MSFT',h='e'.repeat(64),asOf='2026-12-02T19:00:00Z';
const snapshot={instrument:'MSFT',id:'snapshot_observed_same',asOf,contentHash:h,market:'stocks'};
const row=(time,available,close)=>({timestamp:time,availabilityObservedAt:available,close});
const rows=[row('2026-11-30T00:00:00Z','2026-11-30T22:00:00Z',100),
 row('2026-12-01T00:00:00Z','2026-12-01T22:00:00Z',104),row('2026-12-02T00:00:00Z','2026-12-02T12:00:00Z',999)];
function setup(custom={}){
 const read=[];
 return {read,resolveInstrument:(_market,key)=>key===instrument||key==='MSFT'?{id:instrument,symbol:'MSFT'}:null,
  listSnapshots:()=>[snapshot],readSnapshotBarsExact:async value=>{read.push(value);return {rows,dataStatus:'historical',source:'saved',currency:'USD',adjustment:'unadjusted',...custom};}};
}
test('quick research uses only completed frozen samples, excludes other markets and retains snapshot proof',async()=>{
 const store=setup(),result=await quickResearchMoves('stocks',now,()=>[instrument,instrument,'crypto:binance:ETHUSDT'],store);
 assert.equal(result.count,1);assert.equal(store.read[0].id,snapshot.id);assert.equal(result.rows[0].status,'move');
 assert.equal(result.rows[0].reference.contentHash,h);
 assert.ok(Math.abs(result.rows[0].movePct-4)<1e-10);
});
test('missing quote currency, future evidence and unknown watchlist status never count as no movement',async()=>{
 for(const custom of [{currency:null},{rows:[rows[0],{...rows[1],availabilityObservedAt:'2026-12-03T00:00:00Z'}]}]){
  const result=await quickResearchMoves('stocks',now,()=>[instrument],setup(custom));
  assert.equal(result.status,'partial');assert.equal(result.rows[0].movePct,null);
 }
 const result=await quickResearchMoves('stocks',now,()=>{throw Error('storage');},setup());
 assert.equal(result.status,'unavailable');assert.equal(result.count,null);
});
