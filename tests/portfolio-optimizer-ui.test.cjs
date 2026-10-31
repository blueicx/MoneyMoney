const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));

test('optimizer displays saved-evidence constraints and discards changed or late previews',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 const version={id:'portfolio-1',number:1,contentHash:'a'.repeat(64),rows:[{market:'stocks',instrument:'stock:us:AAPL',currency:'USD',quantity:10,price:100,asOf:'2026-01-01T00:00:00Z',rawHash:'b'.repeat(64)}]};
 const records=[{id:'cash',revision:1,contentHash:'c'.repeat(64),accountStatus:'current',preview:{amount:'500',originalAmount:'500',currency:'USD',balanceBasis:'total',sourceObservedAt:'2026-01-01T00:00:00Z'}}];let hold=false,release;
 w.fetch=async(url,options={})=>{const target=String(url);calls.push({url:target,method:options.method||'GET'});let data;
  if(target.includes('/portfolio-import-ledger/current?'))data={version};
  else if(target.includes('/portfolio-cashflow-ledger/balances?'))data={revision:1,records};
  else if(target.endsWith('/options-snapshots'))data=[];
  else if(target.includes('/portfolio-optimizer/preview?')){if(hold){hold=false;await new Promise(resolve=>{release=resolve;});}data={market:'stocks',currency:'USD',totalValue:1500,riskStatus:'unknown',timingStatus:'unknown',holdingEvidence:[{instrument:'stock:us:AAPL',asOf:'2026-01-02T12:00:00Z',rawHash:'b'.repeat(64),timeEvidence:{status:'verified',original:'2026-01-02T12:00:00Z',reason:'来源时间已核验'}}],unverifiedTimeEvidence:[{instrument:'stock:us:AAPL',asOf:'2026-01-02T00:00:00Z',rawHash:'c'.repeat(64),timeEvidence:{status:'unknown',original:'2026-01-02',reason:'原始时间缺少时区'}}],reason:'历史风险未知；仅比较有限候选',contentHash:'d'.repeat(64),account:{id:'portfolio-1',contentHash:version.contentHash},balance:{id:'cash',contentHash:records[0].contentHash},candidates:[{id:'unchanged',feasible:false,turnoverPct:0,estimatedFees:'0',cashProjectedAfterFees:'500',dailyVolatilityPct:null,weights:[{instrument:'stock:us:AAPL',currentPct:66.67,targetPct:66.67}],constraints:[{status:'failed',reason:'权重超限'}]}],sensitivity:[{constraint:'maxWeightPct',value:50,feasibleCandidates:0}]};}
  else data={};return {ok:true,json:async()=>({success:true,data})};};
 try{
  w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]'),balances=panel.querySelector('[data-balance-observations]'),find=(host,label)=>[...host.querySelectorAll('button')].find(item=>item.textContent===label);
  panel.querySelector('[name=accountSource]').value='manual';panel.querySelector('[name=accountId]').value='main';find(balances,'读取余额观察').click();await tick();
  const optimizer=balances.querySelector('[data-portfolio-optimizer]');assert.ok(optimizer,'optimizer panel missing');const preview=find(optimizer,'生成只读组合候选'),output=optimizer.querySelector('[data-optimizer-output]');assert.equal(preview.disabled,false);
  preview.click();await tick();assert.match(output.textContent,/权重超限/);assert.match(output.textContent,/有限候选/);assert.match(output.textContent,/观察时点 未知/);assert.match(output.textContent,/原始时间缺少时区/);assert.equal(calls.find(call=>call.url.includes('/portfolio-optimizer/preview?')).method,'GET');
  const limit=optimizer.querySelector('[name=optimizerMaxWeightPct]');limit.value='55';limit.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(output.textContent,'');
  hold=true;preview.click();await tick();assert.equal(typeof release,'function');limit.value='60';limit.dispatchEvent(new w.Event('input',{bubbles:true}));release();await tick();assert.equal(output.textContent,'','late response must not restore obsolete results');
  panel.querySelector('[name=accountId]').value='other';panel.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(preview.disabled,true);
 }finally{dom.window.close();}
});
