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
