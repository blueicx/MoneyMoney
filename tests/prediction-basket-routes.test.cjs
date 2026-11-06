const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const express = require('express');
const { createPredictionBasketRouter } = require('../src/web/prediction-basket-routes');

test('basket preview requires administrator and CSRF and never accepts computed results', async () => {
  const app = express(); app.use(express.json());
  let calls = 0;
  app.use('/basket', createPredictionBasketRouter({ adminOnly: (req, res) => { if (req.get('x-role') !== 'admin') { res.sendStatus(403); return false; } return true; }, csrfValid: req => req.get('x-csrf') === 'valid', inputs: () => ({quotes:[],relationships:[]}), preview: body => { calls++; if (Object.hasOwn(body, 'result')) throw Error('输入字段无效'); return { executionEnabled: false }; } }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/basket/preview`;
  try {
    const send = (headers, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await send({})).status, 403);
    assert.equal((await send({ 'x-role': 'admin' })).status, 403);
    assert.equal((await send({ 'x-role': 'admin', 'x-csrf': 'valid' }, { result: 99 })).status, 400);
    const ok = await send({ 'x-role': 'admin', 'x-csrf': 'valid' }); assert.equal(ok.status, 200); assert.equal((await ok.json()).data.executionEnabled, false);
    assert.equal((await fetch(url.replace('/preview','/inputs'))).status,403);
    const inputs=await fetch(url.replace('/preview','/inputs'),{headers:{'x-role':'admin'}});assert.equal(inputs.status,200);assert.deepEqual((await inputs.json()).data,{quotes:[],relationships:[]});
    assert.equal(calls, 2);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('quote confirmation requires administrator, CSRF, revision and idempotency key',async()=>{
 const app=express();app.use(express.json());let confirmations=0;
 app.use('/basket',createPredictionBasketRouter({adminOnly:(req,res)=>{if(req.get('x-role')!=='admin'){res.sendStatus(403);return false;}req.user={id:'admin'};return true;},csrfValid:req=>req.get('x-csrf')==='valid',inputs:()=>({}),preview:()=>({}),quoteStore:{preview:()=>({revision:0}),confirm:()=>{confirmations++;return {executionEnabled:false};}}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}/basket/quotes`;
 try{const post=(route,headers,body={})=>fetch(base+route,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}),admin={'x-role':'admin','x-csrf':'valid'},data={input:{},previewHash:'a'.repeat(64),confirmationToken:'b'.repeat(64),expiresAt:123,acknowledge:true};
  assert.equal((await post('/preview',{})).status,403);assert.equal((await post('/preview',{'x-role':'admin'})).status,403);assert.equal((await post('/preview',admin)).status,200);
  assert.equal((await post('/confirm',admin,data)).status,400);assert.equal((await post('/confirm',{...admin,'if-match':'0','idempotency-key':'basket-quote-001'},data)).status,200);assert.equal(confirmations,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('basket records require admin and explicit versioned confirmation',async()=>{
 const app=express();app.use(express.json());let saves=0;app.use('/basket',createPredictionBasketRouter({adminOnly:(req,res)=>{if(req.get('x-role')!=='admin'){res.sendStatus(403);return false;}req.user={id:'admin'};return true;},csrfValid:req=>req.get('x-csrf')==='valid',inputs:()=>({}),preview:()=>({}),quoteStore:{},records:{list:()=>({revision:1}),get:id=>({record:{id},evidenceStatus:'needs_review'}),confirm:()=>{saves++;return {executionEnabled:false};}}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}/basket`;
 try{const post=(headers,body)=>fetch(base+'/confirm',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}),admin={'x-role':'admin','x-csrf':'valid'},body={input:{},previewHash:'a'.repeat(64),confirmationToken:'b'.repeat(64),expiresAt:123,acknowledge:true};assert.equal((await fetch(base+'/records')).status,403);assert.equal((await fetch(base+'/records',{headers:admin})).status,200);assert.equal((await fetch(base+'/records/abc',{headers:admin})).status,200);assert.equal((await post(admin,body)).status,400);assert.equal((await post({...admin,'if-match':'0','idempotency-key':'basket-record-001'},body)).status,200);assert.equal(saves,1);}finally{await new Promise(resolve=>server.close(resolve));}
});
