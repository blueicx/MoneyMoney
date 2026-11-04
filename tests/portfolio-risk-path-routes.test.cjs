const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');require('ts-node/register/transpile-only');
let createPortfolioRiskPathRouter;try{({createPortfolioRiskPathRouter}=require('../src/web/portfolio-risk-path-routes'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}

test('risk-path preview requires admin and CSRF, rejects result fields, and does not write',async()=>{
 assert.equal(typeof createPortfolioRiskPathRouter,'function','risk-path router missing');const app=express();app.use(express.json());let previews=0;
 app.use('/path',createPortfolioRiskPathRouter({adminOnly:(req,res)=>{if(req.get('x-role')!=='admin'){res.status(403).json({success:false});return false;}return true;},csrfValid:req=>req.get('x-csrf-token')==='test',preview:async input=>{previews++;return {record:{id:input.recordId},partial:true,executionEnabled:false,orderChanges:0,reason:'仅为假设'};}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const url='http://127.0.0.1:'+server.address().port+'/path/preview',body={recordId:'saved',ratePct:3,dividendYieldPct:1,feePerContractUsd:0,stages:[]},send=(headers,value=body)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(value)});
 try{
  assert.equal((await send({'x-role':'guest','x-csrf-token':'test'})).status,403);assert.equal((await send({'x-role':'admin'})).status,403);assert.equal((await send({'x-role':'admin','x-csrf-token':'test'},{...body,results:[1]})).status,400);assert.equal(previews,0);
  const response=await send({'x-role':'admin','x-csrf-token':'test'}),value=await response.json();assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/private,.*no-store/);assert.equal(value.data.executionEnabled,false);assert.equal(value.data.orderChanges,0);assert.equal(previews,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
