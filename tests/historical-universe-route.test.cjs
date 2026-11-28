const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
require('ts-node/register/transpile-only');
test('historical universe routes require preview, admin, CSRF, actor, version and matching request key',async()=>{
 const {createHistoricalUniverseRouter}=require('../src/web/historical-universe-routes');let previews=0,confirms=0;
 const store={preview(input,actor){previews++;assert.equal(actor,'owner');return {preview:{observation:input}};},confirm(input,proof,actor){confirms++;assert.equal(proof.expectedRevision,0);assert.equal(actor,'owner');return {...input,id:'fixture'};},list(){return [];},read(){return {id:'fixture',members:[]};}};
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={role:req.headers['x-test-role']||'guest',user:'owner'};next();});
 app.use('/universes',createHistoricalUniverseRouter(store,req=>req.headers['x-test-csrf']==='valid'));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
 try{
  const input={market:'stocks',evidenceId:'evidence',asOf:'2025-01-01T00:00:00Z',requestId:'request-id-00001'},admin={'x-test-role':'admin','x-test-csrf':'valid'};
  const call=(suffix,body,headers={})=>fetch(base+'/universes'+suffix,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
  assert.equal((await fetch(base+'/universes?asOf=2025-01-01T00:00:00Z')).status,403);
  assert.equal((await call('/preview',input,{'x-test-role':'admin'})).status,403);
  assert.equal((await call('/preview',input)).status,403);
  assert.equal((await call('',input,admin)).status,428);
  assert.equal((await call('/preview',input,admin)).status,200);assert.equal(previews,1);assert.equal(confirms,0);
  const body={input,expiresAt:123,previewHash:'a'.repeat(64),previewToken:'b'.repeat(64),acknowledge:true};
  assert.equal((await call('/confirm',body,admin)).status,400);
  assert.equal((await call('/confirm',body,{...admin,'if-match':'0','idempotency-key':'other-request'})).status,400);
  assert.equal(confirms,0);
  assert.equal((await call('/confirm',body,{...admin,'if-match':'"0"','idempotency-key':input.requestId})).status,201);assert.equal(confirms,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('saved-factor endpoints enforce auth, CSRF, reference-only bodies and no-store',async()=>{
 const {createHistoricalUniverseRouter}=require('../src/web/historical-universe-routes');let calculations=0;
 const store={preview(){},confirm(){},list(){return [];},read(id){return {id,members:[]};}},saved={references:()=>[{id:'saved',hash:'a'.repeat(64)}],preview:input=>{calculations++;assert.equal(input.universeId,'selected-universe');return {stateWrites:0};},rolling:()=>{calculations++;return {stateWrites:0};}};
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={role:req.headers['x-role']||'guest'};next();});app.use('/u',createHistoricalUniverseRouter(store,req=>req.get('x-csrf')==='valid',saved));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{
  assert.equal((await fetch(base+'/u/factor-references')).status,403);
  const refs=await fetch(base+'/u/factor-references',{headers:{'x-role':'admin'}});assert.equal(refs.status,200);assert.match(refs.headers.get('cache-control'),/no-store/);assert.equal((await refs.json()).data[0].id,'saved');
  const call=(body,headers={})=>fetch(base+'/u/selected-universe/factors/saved/preview',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}),valid={'x-role':'admin','x-csrf':'valid'};
  assert.equal((await call({factorRef:{}})).status,403);assert.equal((await call({factorRef:{},observations:[]},valid)).status,400);assert.equal(calculations,0);
  assert.equal((await call({factorRef:{},evaluationAsOf:'2026-01-01T00:00:00Z'},valid)).status,200);assert.equal(calculations,1);
 }finally{await new Promise(r=>server.close(r));}
});
