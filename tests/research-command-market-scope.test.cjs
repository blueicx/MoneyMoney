const {test}=require('node:test'),assert=require('node:assert/strict'),express=require('express');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {MarketReplayStore}=require('../src/features/market-replay');
const {StrategyPipelineStore}=require('../src/features/strategy-pipeline');
const {createEvidenceSnapshot}=require('../src/features/decision-intelligence');
const {createMarketReplayRouter}=require('../src/web/market-replay-routes');
const {createStrategyPipelineRouter}=require('../src/web/strategy-pipeline-routes');
const ms=Date.parse('2026-01-01T00:00:00Z'),day=86400000,iso=i=>new Date(ms+i*day).toISOString(),now=()=>ms+31*day;
const csrf=req=>req.get('x-test-csrf')==='same-origin';
async function service(router,work){
 const app=express();
 app.use(express.json(),(req,_res,next)=>{req.user={role:req.get('x-test-role')||'admin'};next();},router);
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{return await work(async(path,body,headers={})=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{
   ...(body?{method:'POST',body:JSON.stringify(body)}:{}),
   headers:{'content-type':'application/json','x-test-csrf':'same-origin',...headers}});
  return {status:r.status,data:await r.json()};
 });}finally{await new Promise(resolve=>server.close(resolve));}
}
async function denied(send,state,store,id,action,fields){
 const before=store.view(id),audit=state.listAudits();
 const r=await send('/'+id+'/'+action,{market:'crypto',revision:before.revision,...fields});
 assert.equal(r.status,400);assert.match(r.data.reason,/市场/);
 const after=store.view(id);
 assert.equal(after.revision,before.revision,action+' must leave the revision unchanged');
 assert.deepEqual(after,before,action+' must leave the stored state unchanged');
 assert.deepEqual(state.listAudits(),audit,action+' must not append to the audit');
}
test('replay rejects the wrong market before changing version, cursor, controls or local checks',async()=>{
 const state=new SQLiteStateStore(':memory:',process.env.MONEYMONEY_DATA_DIR);
 try{
  const instrument='option:cboe:AAPL',records=[0,1].map(i=>createEvidenceSnapshot({id:'replay-fixture-'+i,market:'options',instrument,
   workspace:'options-research',dataStatus:'historical',source:{id:'cboe',name:'Isolated fixture'},observedAt:iso(i),fetchedAt:iso(i),fields:{mark:1+i}}));
  const store=new MarketReplayStore(state,{resolve:(market,id)=>market==='options'?{id,symbol:'AAPL'}:null,evidence:id=>records.find(row=>row.id===id)||null},now);
  const {id,revision,manifestHash}=await store.preview({market:'options',instrument,asOf:iso(3),requestId:'11111111-1111-4111-8111-111111111111',evidenceRefs:records.map(row=>row.id)});
  await service(createMarketReplayRouter(store,csrf),async send=>{
   const fields={hash:manifestHash,acknowledge:true};
   await denied(send,state,store,id,'confirm',fields);
   const confirmed=await send('/'+id+'/confirm',{market:'options',revision,...fields});
   assert.equal(confirmed.status,200);assert.equal(confirmed.data.data.status,'active');
   await denied(send,state,store,id,'advance',{});
   await denied(send,state,store,id,'control',{action:'pause'});
   await denied(send,state,store,id,'execution-check',{frameId:records[0].id,side:'buy',quantity:1});
   assert.equal((await send('/'+id+'?market=crypto')).status,400);
   assert.equal((await send('/'+id+'?market=options',undefined,{'x-test-role':'guest'})).status,403);
   const next={market:'options',revision:confirmed.data.data.revision};
   assert.equal((await send('/'+id+'/advance',next,{'x-test-csrf':'missing'})).status,403);
   const advance=await send('/'+id+'/advance',next);
   assert.equal(advance.status,200);assert.equal(advance.data.data.cursor,1);assert.equal(advance.data.data.ordersCreated,0);
  });
 }finally{state.close();}
});
test('strategy pipeline rejects the wrong market before changing state or recording an audit',async()=>{
 const state=new SQLiteStateStore(':memory:',process.env.MONEYMONEY_DATA_DIR);
 try{
  const hash='a'.repeat(64),instrument='stock:us:AAPL',version={id:'strategy',market:'stocks',hash,definition:{timeframe:'1d'}};
  const history={dataStatus:'historical',source:'fixture',snapshot:{id:'snapshot_observed_fixture',contentHash:'b'.repeat(64)},
   rows:Array.from({length:30},(_,i)=>({instrument:'AAPL',market:'stocks',timeframe:'1d',source:'fixture',
    timestamp:iso(i),availabilityObservedAt:iso(i+1),open:100+i,high:102+i,low:99+i,close:101+i,volume:1000}))};
  const store=new StrategyPipelineStore(state,{resolve:(market,id)=>market==='stocks'?{id,symbol:'AAPL'}:null,definition:()=>version,load:async()=>history,evaluate:()=>1},now);
  const {id,revision,manifestHash}=await store.preview({market:'stocks',instrument,timeframe:'1d',asOf:iso(31),requestId:'22222222-2222-4222-8222-222222222222',
   candidateVersions:[{id:version.id,hash}],parameterBudget:1,trainBars:6,validationBars:3,sealedBars:5});
  await service(createStrategyPipelineRouter(store,csrf),async send=>{
   await denied(send,state,store,id,'confirm',{hash:manifestHash,acknowledge:true});
   await denied(send,state,store,id,'stop',{});
   assert.equal((await send('/'+id+'?market=crypto')).status,400);
   const confirm=await send('/'+id+'/confirm',{market:'stocks',revision,hash:manifestHash,acknowledge:true});
   assert.equal(confirm.status,200,JSON.stringify(confirm.data));assert.equal(confirm.data.data.status,'confirmed');
   const stop=await send('/'+id+'/stop',{market:'stocks',revision:confirm.data.data.revision});
   assert.equal(stop.status,200);assert.equal(stop.data.data.status,'stopped');assert.equal(stop.data.data.ordersCreated,0);
  });
 }finally{state.close();}
});
