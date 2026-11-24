const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {CustomIndicatorStore}=require('../src/features/custom-indicator-store');
function fixture(t){
 const base=process.env.MONEYMONEY_DATA_DIR,db=new SQLiteStateStore(path.join(base,randomUUID()+'.sqlite'),base);t.after(()=>db.close());
 const now=Date.UTC(2026,10,24),start=()=>new CustomIndicatorStore(db,id=>id==='stock:us:AAPL',()=>now);return {db,start,store:start()};
}
const actor='owner';
const definition=(baseVersion=0,formula='close - sma(close, 20)')=>({kind:'indicator',id:'moving-average-gap',market:'stocks',title:'Gap',formula,baseVersion});
const adapter=(extra={})=>({kind:'adapter',id:'local-stock-daily',market:'stocks',title:'Daily saved stocks',instrument:'stock:us:AAPL',timeframes:['1d'],source:'saved-bars@1',baseVersion:0,...extra});
const save=(store,input,id=randomUUID())=>{const preview=store.preview(input,actor),proof={...preview,acknowledge:true,requestId:id};return {result:store.confirm(input,actor,proof),proof};};
test('indicator updates keep older formulas and retries are atomic and idempotent',t=>{
 const {store,start,db}=fixture(t),draft=definition();
 const {result,proof}=save(store,draft);
 assert.equal(result.version,1);
 assert.equal(result.data.unit,'price');
 assert.deepEqual(start().confirm(draft,actor,proof),result);
 const stale=store.preview(definition(1,'close'),actor);
 save(store,definition(1,'returns(close, 7)'));
 assert.equal(store.get('indicator','stocks',draft.id,1).data.formula,draft.formula);
 assert.equal(store.get('indicator','stocks',draft.id,2).data.unit,'scalar');
 assert.throws(()=>store.confirm(definition(1,'close'),actor,{...stale,requestId:randomUUID(),acknowledge:true}),/版本已变化/);
 assert.equal(db.listAudits().filter(x=>x.action==='indicator-version-saved').length,2);
});
test('adapter only accepts allowlisted saved-bar profiles and rejects unverified cross-market identity',t=>{
 const {store}=fixture(t);
 assert.throws(()=>store.preview(adapter({url:'https://example.test/feed'}),actor),/适配器|字段/);
 assert.throws(()=>store.preview(adapter({source:'external-http@1'}),actor),/适配器/);
 assert.throws(()=>store.preview(adapter({instrument:'stock:us:UNKNOWN'}),actor),/标的/);
 const {result}=save(store,adapter());
 assert.deepEqual(result.data,{source:'saved-bars@1',instrument:'stock:us:AAPL',timeframes:['1d']});
 assert.throws(()=>store.get('adapter','crypto',result.id,1),/不存在/);
});
