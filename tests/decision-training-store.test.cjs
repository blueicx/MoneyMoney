const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {DecisionTrainingStore}=require('../src/features/decision-training-store');
const {createHash}=require('node:crypto');
const scope='stocks',actor='owner',input={market:scope,sessionId:'blind_a',judgmentId:'guess'};
const zero=Date.UTC(2026,0,3);
const iso=time=>new Date(time).toISOString();
function fixture(fn){
 const dir=process.env.MONEYMONEY_DATA_DIR,state=new SQLiteStateStore(path.join(dir,'isolated-training-'+crypto.randomUUID()+'.sqlite'),dir);
 const flags={changed:false,now:zero},evaluate=raw=>{
  const body={market:raw.market,instrument:'stock:us:AAPL',timeframe:'1h',availability:'observed',
   blind:{sessionId:raw.sessionId,judgmentId:raw.judgmentId,knowledgeAt:iso(zero-7200000),outcomeAt:iso(zero-3600000)},
   behavior:{directionCorrect:true,declaredStructuredRule:true,invalidationTriggered:true,invalidationAdhered:flags.changed?true:null},executionEnabled:false};
  return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
 };
 const store=new DecisionTrainingStore(state,evaluate,()=>flags.now);
 const save=(s,command,p,key,by=actor)=>s.confirm(scope,command,{expectedRevision:p.expectedRevision,expiresAt:p.expiresAt,token:p.token,requestId:key,acknowledge:true},by);
 try{return fn({state,flags,evaluate,store,save});}finally{state.close();}
}
test('cases pin the prepared observation, isolate owners, and keep explicit revisions',()=>fixture(({state,flags,evaluate,store,save})=>{
 const command={input},first=store.preview(scope,command,actor);
 assert.equal(store.list(scope,actor).cases.length,0);
 assert.throws(()=>save(store,command,first,'training-case-001','other'),/凭据/);
 const saved=save(store,command,first,'training-case-001');
 assert.deepEqual(save(new DecisionTrainingStore(state,evaluate,()=>flags.now),command,first,'training-case-001'),saved);
 assert.throws(()=>store.get(scope,saved.id,'other'),/不存在/);
 assert.throws(()=>store.get('crypto',saved.id,actor),/不存在/);
 assert.throws(()=>store.preview(scope,command,actor),/修订/);
 flags.changed=true;
 assert.equal(store.get(scope,saved.id,actor).evidenceStatus,'needs_review');
 const revise={input,previousId:saved.id},preview=store.preview(scope,revise,actor);
 const revised=save(store,revise,preview,'training-case-002');
 assert.equal(revised.previousId,saved.id);
 assert.equal(store.get(scope,saved.id,actor).record.contentHash,saved.contentHash);
 assert.equal(store.list(scope,actor).summary[0].selected,1);
 assert.throws(()=>store.preview(scope,revise,actor),/最新版/);
}));
test('late evidence change, expiry and failed audit do not save a case',()=>fixture(({state,flags,store,save})=>{
 const command={input},first=store.preview(scope,command,actor);
 flags.changed=true;assert.throws(()=>save(store,command,first,'training-case-001'),/变化/);
 const second=store.preview(scope,command,actor);
 flags.now+=300001;assert.throws(()=>save(store,command,second,'training-case-002'),/过期/);
 const final=store.preview(scope,command,actor),audit=state.appendAudit;
 state.appendAudit=()=>{throw Error('audit unavailable');};
 try{assert.throws(()=>save(store,command,final,'training-case-003'),/audit unavailable/);}finally{state.appendAudit=audit;}
 assert.equal(store.list(scope,actor).cases.length,0);
}));
