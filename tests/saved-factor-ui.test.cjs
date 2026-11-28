const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
function mount(fetch){const dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;w.structuredClone=structuredClone;w.fetch=fetch;w.eval(fs.readFileSync('src/web/public/saved-factor-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));return {dom,w,panel:w.document.querySelector('[data-saved-factors]')};}
const refs=[{id:'factor',hash:'a'.repeat(64),kind:'factor-observations',factorKey:'ratio',factorUnit:'ratio',asOf:'2025-01-01T00:00:00Z',source:'<img src=x>'},{id:'outcome',hash:'b'.repeat(64),kind:'factor-forward-returns',periodTo:'2025-02-01T00:00:00Z',source:'saved'}];
const reply=data=>({ok:true,json:async()=>({success:true,data})});
const result={reason:'当时归档未知；仅回顾性',analysis:{rankIc:-1,groups:[{quantile:1,count:1,averageForwardReturn:.2}]},coverage:{factors:3,members:3,returns:3},contentHash:'c'.repeat(64),pointInTimeAvailability:'unknown'};
test('saved factor UI submits only chosen references, keeps rolling drafts local and clears context',async()=>{
 const calls=[],f=mount(async(url,options)=>{calls.push({url,options});if(String(url).includes('factor-references'))return reply(refs);if(!options.method)return reply([{id:'universe',asOf:'2025-01-01T00:00:00Z',contentHash:'d'.repeat(64)}]);return reply(result);});
 try{
  const p=f.panel;assert.equal(calls.length,0);await p.querySelector('[data-sf-load]').onclick();p.querySelector('[data-sf-universe]').value='universe';p.querySelector('[data-sf-factor]').value='factor';p.querySelector('[data-sf-outcome]').value='outcome';
  await p.querySelector('[data-sf-preview]').onclick();const sent=JSON.parse(calls[2].options.body);assert.equal(sent.factorRef.id,'factor');assert.equal(sent.factorRef.hash,refs[0].hash);assert.equal(sent.outcomeRef.id,'outcome');assert.equal('observations' in sent,false);assert.match(p.querySelector('[data-sf-output]').textContent,/-1/);assert.match(p.querySelector('[data-sf-output]').textContent,/归档未知/);assert.equal(p.querySelectorAll('img').length,0);
  p.querySelector('[data-sf-add]').click();assert.equal(calls.length,3);assert.match(p.querySelector('[data-sf-periods]').textContent,/universe/);
  f.w.document.querySelector('#market-workspace-shell').dataset.marketScope='crypto';f.w.dispatchEvent(new f.w.Event('mm-workspace-context'));assert.ok(p.hidden);assert.equal(p.querySelector('[data-sf-output]').textContent,'');assert.equal(p.querySelector('[data-sf-periods]').textContent,'');
 }finally{await new Promise(r=>setImmediate(r));f.dom.window.close();}
});
test('editing saved-factor parameters discards a late calculation result',async()=>{
 let release;const f=mount(async(url,options)=>{if(String(url).includes('factor-references'))return reply(refs);if(!options.method)return reply([{id:'universe',asOf:'2025-01-01T00:00:00Z'}]);return new Promise(r=>release=r);});
 try{const p=f.panel;await p.querySelector('[data-sf-load]').onclick();p.querySelector('[data-sf-universe]').value='universe';p.querySelector('[data-sf-factor]').value='factor';const pending=p.querySelector('[data-sf-preview]').onclick();await new Promise(r=>setTimeout(r,0));const cutoff=p.querySelector('[data-sf-cutoff]');cutoff.value='2026-02-01T00:00:00Z';cutoff.dispatchEvent(new f.w.Event('input',{bubbles:true}));release(reply(result));await pending;assert.equal(p.querySelector('[data-sf-output]').textContent,'');}finally{await new Promise(r=>setImmediate(r));f.dom.window.close();}
});
test('loading references refreshes the untouched default cutoff but preserves an explicitly chosen historical cutoff',async()=>{
 const f=mount(async url=>String(url).includes('factor-references')?reply(refs):reply([]));try{
  const p=f.panel,cutoff=p.querySelector('[data-sf-cutoff]'),before=Date.parse(cutoff.value);await new Promise(r=>setTimeout(r,20));await p.querySelector('[data-sf-load]').onclick();assert.ok(Date.parse(cutoff.value)>before);
  cutoff.value='2025-03-01T00:00:00Z';cutoff.dispatchEvent(new f.w.Event('input',{bubbles:true}));await p.querySelector('[data-sf-load]').onclick();assert.equal(cutoff.value,'2025-03-01T00:00:00Z');
 }finally{await new Promise(r=>setImmediate(r));f.dom.window.close();}
});
