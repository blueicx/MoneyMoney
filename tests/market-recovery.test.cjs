const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
function fixture(){
 const dom=new JSDOM('<body><div id="options-tab" class="active"><select id="option-range"><option selected>10</option></select><div id="option-chain"><table></table></div><div id="option-payoff-builder"><select></select></div></div></body>',{runScripts:'outside-only',pretendToBeVisual:true});
 return dom.window;
}
test('unmounts hidden option derived rows, cancels late history and retains range controls',()=>{
 const w=fixture(),s=fs.readFileSync('src/web/public/modules/dashboard-runtime.js','utf8');
 try{
 w.eval(s.slice(s.indexOf('let optionsSnapshot = null;'),s.indexOf('function optionMetricCard'))+'\n optionsSourceController=new AbortController();window.sig=optionsSourceController.signal;window.historyVersion=()=>optionHistoryRequestId;');
 w.dispatchEvent(new w.CustomEvent('mm-workspace-context',{detail:{market:'prediction',workspace:'prediction-radar'}}));
 assert.equal(w.sig.aborted,true);
 assert.equal(w.document.querySelector('#option-chain table'),null);
 assert.equal(w.document.querySelector('#option-payoff-builder select'),null);
 assert.equal(w.document.querySelector('#option-range').value,'10');
 assert.ok(w.historyVersion()>0);
 }finally{w.close();}
});
test('read recovery cancels on navigation, backs off, limits retries and never treats an empty success as a failure',async()=>{
 const w=fixture(),callbacks=new Map(); let n=0,seq=0;
 try{
 w.setTimeout=(cb,delay)=>{callbacks.set(++seq,{cb,delay});return seq};
 w.clearTimeout=id=>callbacks.delete(id);
 w.eval(fs.readFileSync('src/web/public/market-read-recovery.js','utf8'));
 const rec=w.MoneyReadRecovery;
 function fail(){rec.observe('options','BTC',false,()=>{n++;fail()})}
 function fire(){const [id,t]=[...callbacks][0];callbacks.delete(id);t.cb();return t.delay}
 fail();fail();assert.equal(callbacks.size,1);
 const a=fire();await Promise.resolve();const b=fire();await Promise.resolve();assert.ok(b>a);fire();await Promise.resolve();assert.equal(n,3);assert.equal(callbacks.size,0);
 rec.observe('options','ETH',false,()=>n++);
 w.dispatchEvent(new w.Event('mm-workspace-context'));assert.equal(callbacks.size,0);
 rec.observe('options','ETH',false,()=>n++);
 rec.observe('options','ETH',true,()=>n++);assert.equal(callbacks.size,0);
 rec.observe('options','BTC',false,()=>n++,429,'60');assert.ok([...callbacks.values()][0].delay>=60000);
 w.dispatchEvent(new w.Event('online'));assert.equal(n,3);
 rec.observe('options','BTC',false,()=>n++,403);assert.equal(callbacks.size,0);
 }finally{w.close()}
});

test('manual diagnostics preserve only counters, never reopen a spent retry budget on connectivity events',async()=>{
 const w=fixture(), callbacks=new Map();let i=0;
 try{
  w.setTimeout=cb=>{callbacks.set(++i,cb);return i};w.clearTimeout=id=>callbacks.delete(id);
  w.eval(fs.readFileSync('src/web/public/market-read-recovery.js','utf8'));
  const r=w.MoneyReadRecovery,fail=()=>r.observe('stocks','private-symbol',false,fail,503);
  fail();
  for(let j=0;j<3;j++){const [id,cb]=[...callbacks][0];callbacks.delete(id);cb();await Promise.resolve();}
  w.dispatchEvent(new w.Event('online'));assert.equal(callbacks.size,0);
  const a=r.snapshot()[0];assert.equal(a.attempts,3);assert.equal(a.state,'exhausted');
  assert.equal(JSON.stringify(a).includes('private-symbol'),false);
  r.observe('stocks','private-symbol',true,fail,200);
  assert.equal(r.snapshot()[0].recoveries,1);
  r.observe('options','other',false,fail,403);assert.equal(r.snapshot()[1].state,'blocked');
  assert.equal(callbacks.size,0);
 }finally{w.close()}
});
