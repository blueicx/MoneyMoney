const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const mount=fetch=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"></div><section id="mm-research-lab"></section>',
  {url:'http://localhost',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;w.mm_isLoggedIn=true;w.mm_isGuest=false;w.fetch=fetch;
 w.eval(fs.readFileSync('src/web/public/research-diagnostics-workspace.js','utf8'));
 w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
 const panel=w.document.querySelector('[data-research-diagnostics]');
 return {dom,w,panel,form:panel?.querySelector('form')};
};
const response=(body)=>({ok:true,json:async()=>({success:true,...body})});
const gap=market=>({market,total:1,rejected:[],rows:[{id:'fixed:1',market,source:'保存目录',instrument:'<fixture>',coverage:'partial',observedAt:null,reason:'人工描述'}]});
test('the private diagnostics panel loads only on request and exports the same evidence scope',async()=>{
 const calls=[],{dom,w,panel,form}=mount(async(url,init)=>{calls.push({url,init});return response(gap('stocks'));});
 try{
  assert.equal(calls.length,0);panel.open=true;
  await form.onsubmit(new w.Event('submit'));
  assert.equal(calls[0].url,'/api/evidence-gaps?market=stocks');assert.equal(calls[0].init.method,undefined);
  assert.match(panel.textContent,/<fixture>/);assert.equal(panel.querySelector('fixture'),null);
  assert.equal(panel.querySelector('[data-diagnostic-csv]').getAttribute('href'),'/api/evidence-gaps?market=stocks&format=csv');
  assert.match(panel.textContent,/观察时间 未知/);
  w.mm_isGuest=true;w.dispatchEvent(new w.Event('mm-workspace-context'));
  assert.equal(panel.hidden,true);assert.doesNotMatch(panel.textContent,/人工描述/);
  await form.onsubmit(new w.Event('submit'));assert.equal(calls.length,1);
 }finally{dom.window.close();}
});
test('health separates empty responses from data and discards a previous-market response',async()=>{
 let complete;const {dom,w,panel,form}=mount(()=>new Promise(resolve=>complete=resolve));
 try{
  panel.open=true;form.elements.kind.value='health';form.onchange();
  const pending=form.onsubmit(new w.Event('submit'));
  w.document.getElementById('market-workspace-shell').dataset.marketScope='crypto';
  w.dispatchEvent(new w.Event('mm-workspace-context'));
  complete(response({market:'stocks',sources:[{sourceName:'OLD'}]}));
  await pending;assert.doesNotMatch(panel.textContent,/OLD/);
  panel.open=true;
  const next=form.onsubmit(new w.Event('submit'));
  complete(response({market:'crypto',minSamples:3,windowFrom:'window-start',windowTo:'window-end',
   sources:[{market:'crypto',sourceName:'保存样本',status:'unknown',samples:1,successRate:1,dataCoverageRate:0,successfulEmptyResponses:1}]}));
  await next;assert.match(panel.textContent,/响应成功率 100.0% · 响应中有数据 0.0%/);
  assert.match(panel.textContent,/空响应 1/);
 }finally{dom.window.close();}
});
