const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');

test('advanced research workspace exposes compact read/preview flows and defaults the assistant to evidence mode',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks" data-instrument="stock:us:AAPL"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=async(url,options={})=>{calls.push({url:String(url),options});return {ok:true,json:async()=>({success:true,market:'stocks',instrument:'stock:us:AAPL',dataStatus:'historical',source:'fixture',data:{mode:'evidence',modelCalls:0,estimatedCostUsd:0,answer:'Supported fact',contentHash:'a'.repeat(64)}})};};
 try{
  w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]');assert.ok(panel);
  assert.equal(panel.querySelectorAll(':scope > details').length,7);
  assert.ok(panel.textContent.includes('跨币种需独立汇率证据'));
  assert.ok(panel.querySelector('input[type=file]'));
  const assistant=[...panel.querySelectorAll('details')].find(item=>item.querySelector('summary').textContent.includes('研究助手'));
  assistant.querySelector('textarea[name=question]').value='What is supported?';
  assistant.querySelector('textarea[name=evidenceRefs]').value='evidence-one';
  [...assistant.querySelectorAll('button')].find(item=>item.textContent.includes('纯证据摘要')).click();
  await new Promise(resolve=>setTimeout(resolve,20));
  const call=calls.find(item=>item.url==='/api/research/advanced/assistant');assert.ok(call);
  const body=JSON.parse(call.options.body);assert.equal(body.mode,'evidence');assert.deepEqual(body.evidenceRefs,['evidence-one']);assert.match(body.requestId,/^[a-f0-9-]{36}$/);
  assert.match(assistant.querySelector('[data-advanced-output]').textContent,/Supported fact/);
 }finally{dom.window.close();}
});

test('cashflow evidence requires a loaded account, preview and explicit confirmation and invalidates stale previews',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 const accountVersion={id:'portfolio_import_'+'a'.repeat(64),number:2,contentHash:'b'.repeat(64)};
 w.fetch=async(url,options={})=>{const path=String(url),body=options.body?JSON.parse(options.body):null;calls.push({url:path,method:options.method||'GET',headers:options.headers,body});
  const data=path.includes('/current?')?{version:accountVersion}:path.includes('/corrections?')?{revision:0,entries:[]}:path.includes('/portfolio-cashflow-ledger?')?{revision:0,records:[],reason:'完整余额未知'}:path.endsWith('/preview')?{id:'cashflow_preview_fixture',account:accountVersion,accountSource:'manual',accountId:'main',sourceName:body.sourceName,events:body.events,subtotalsByBasis:{USD:{'buy:gross':'10','buy:net':'9','buy:unknown':'8'}},expectedRevision:0,contentHash:'c'.repeat(64),reason:'不代表完整余额'}:{revision:1,events:[],reason:'仅为证据'};
  return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]'),cash=panel.querySelector('[data-cashflow-ledger]');assert.ok(cash);
  const find=label=>[...cash.querySelectorAll('button')].find(button=>button.textContent===label),confirm=find('确认保存现金流证据');assert.equal(confirm.disabled,true);assert.equal(calls.length,0);
  panel.querySelector('[name=accountSource]').value='manual';panel.querySelector('[name=accountId]').value='main';find('读取账户与现金流').click();await new Promise(resolve=>setTimeout(resolve,20));
  for(const [name,value] of Object.entries({cashflowSourceName:'账单',cashflowSourceId:'item-1',cashflowAmount:'12',cashflowCurrency:'USD',cashflowAt:'2026-01-01T00:00:00Z'}))cash.querySelector('[name='+name+']').value=value;
  find('预览现金流证据').click();await new Promise(resolve=>setTimeout(resolve,20));assert.equal(confirm.disabled,false);
  const subtotals=cash.querySelector('[data-cashflow-subtotals]');assert.ok(subtotals);assert.match(subtotals.textContent,/交易总额.*10/);assert.match(subtotals.textContent,/净额.*9/);assert.match(subtotals.textContent,/口径未知.*8/);assert.match(subtotals.textContent,/录入金额/);
  const preview=calls.find(call=>call.url.endsWith('/portfolio-cashflow-ledger/preview'));assert.ok(preview);assert.equal(preview.headers['if-match'],'0');assert.match(preview.headers['idempotency-key'],/^[a-f0-9-]{36}$/);assert.equal(preview.body.accountVersionId,accountVersion.id);
  w.confirm=()=>false;confirm.click();await new Promise(resolve=>setTimeout(resolve,10));assert.equal(calls.filter(call=>call.url.endsWith('/confirm')).length,0);
  cash.querySelector('[name=cashflowAmount]').value='13';cash.querySelector('[name=cashflowAmount]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(confirm.disabled,true);
  find('预览现金流证据').click();await new Promise(resolve=>setTimeout(resolve,20));w.confirm=()=>true;confirm.click();await new Promise(resolve=>setTimeout(resolve,20));
  const saved=calls.find(call=>call.url.endsWith('/confirm'));assert.equal(saved.body.acknowledge,true);assert.equal(saved.headers['if-match'],'0');assert.match(saved.headers['idempotency-key'],/^[a-f0-9-]{36}$/);assert.match(cash.textContent,/完整现金余额|完整余额/);
  panel.querySelector('[name=accountId]').value='other';panel.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(confirm.disabled,true);
 }finally{dom.window.close();}
});

test('cashflow corrections require explicit preview and confirmation and retain original evidence',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 const record={id:'cashflow_record_fixture',contentHash:'b'.repeat(64),revision:1,sourceName:'账单',confirmedAt:'2026-03-01',account:{number:2},events:[{sourceId:'trade-1',kind:'buy',amount:90,currency:'USD',at:'2026-01-05T00:00:00Z',market:'stocks',instrument:'stock:us:AAPL',quantity:1}]};
 w.fetch=async(url,options={})=>{const path=String(url),body=options.body?JSON.parse(options.body):null;calls.push({url:path,method:options.method||'GET',headers:options.headers,body});const data=path.includes('/current?')?{version:{id:'portfolio_import_'+'a'.repeat(64),number:2}}:path.includes('/corrections?')?{revision:0,entries:[]}:path.includes('/portfolio-cashflow-ledger?')?{revision:1,records:[record]}:path.endsWith('/corrections/preview')?{id:'correction-preview',contentHash:'c'.repeat(64),expectedRevision:0,sourceEvent:record.events[0],...body}:path.endsWith('/confirm')?{revision:1,action:'exclude',recordId:record.id,sourceId:'trade-1',reason:'账单重复'}:{};return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.querySelector('[data-advanced-research]'),cash=panel.querySelector('[data-cashflow-ledger]');panel.querySelector('[name=accountSource]').value='manual';panel.querySelector('[name=accountId]').value='main';
  const find=label=>[...cash.querySelectorAll('button')].find(button=>button.textContent===label);find('读取账户与现金流').click();await new Promise(resolve=>setTimeout(resolve,20));
  assert.match(cash.querySelector('[data-legacy-subtotal-warning]').textContent,/口径.*未知/);assert.match(cash.querySelector('[data-cashflow-output] details summary').textContent,/口径.*未知/);
  const correction=cash.querySelector('[data-cashflow-corrections]');assert.ok(correction);const target=correction.querySelector('[name=correctionTarget]');target.selectedIndex=1;target.dispatchEvent(new w.Event('change',{bubbles:true}));correction.querySelector('[name=correctionReason]').value='账单重复';
  find('预览账单修正').click();await new Promise(resolve=>setTimeout(resolve,20));const preview=calls.find(call=>call.url.endsWith('/corrections/preview'));assert.equal(preview.body.recordHash,record.contentHash);assert.equal(preview.body.cashRevision,1);assert.equal(preview.headers['if-match'],'0');
  const previewText=correction.querySelector('[data-correction-output]').textContent;assert.match(previewText,/90 USD/);assert.match(previewText,/stock:us:AAPL/);assert.match(previewText,/2026-01-05/);assert.match(previewText,/账单重复/);assert.match(previewText,/b{64}/);
  w.confirm=()=>false;find('确认账单修正').click();await new Promise(resolve=>setTimeout(resolve,10));assert.equal(calls.filter(call=>call.url.includes('/corrections/previews/')).length,0);
  w.confirm=()=>true;find('确认账单修正').click();await new Promise(resolve=>setTimeout(resolve,20));const saved=calls.find(call=>call.url.includes('/corrections/previews/'));assert.equal(saved.body.acknowledge,true);assert.match(correction.textContent,/原始记录/);
 }finally{dom.window.close();}
});

test('balance observations require a fresh preview and explicit confirmation, retaining exact text on retry',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];let lost=true;
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=async(url,options={})=>{const path=String(url),body=options.body?JSON.parse(options.body):null;calls.push({url:path,body,headers:options.headers});let data;
  if(path.includes('/current?'))data={version:{id:'portfolio_import_'+'a'.repeat(64),number:2}};
  else if(path.includes('/balances?'))data={revision:0,records:[]};
  else if(path.endsWith('/balances/preview'))data={amount:body.amount,originalAmount:body.amount,currency:body.currency,balanceBasis:body.balanceBasis,sourceName:body.sourceName,sourceId:body.sourceId,sourceObservedAt:body.observedAt,account:{number:2},contentHash:'b'.repeat(64),confirmationToken:'c'.repeat(64),expiresAt:1800000000000,reason:'用户提供，完整余额未知'};
  else if(path.endsWith('/balances/confirm')){if(lost){lost=false;throw Error('模拟响应丢失');}data={revision:1,preview:{...body.input,sourceObservedAt:body.input.observedAt,account:{number:2}},contentHash:'d'.repeat(64)};}
  else data={};return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.querySelector('[data-advanced-research]'),balance=panel.querySelector('[data-balance-observations]');assert.ok(balance);
  panel.querySelector('[name=accountSource]').value='manual';panel.querySelector('[name=accountId]').value='main';const find=label=>[...balance.querySelectorAll('button')].find(button=>button.textContent===label),confirm=find('确认保存余额观察');assert.equal(confirm.disabled,true);
  find('读取余额观察').click();await new Promise(resolve=>setTimeout(resolve,20));for(const [name,value] of Object.entries({balanceSourceName:'<img src=x>',balanceSourceId:'statement-1',balanceAmount:'0.000000000000000001',balanceCurrency:'USD',balanceObservedAt:'2026-01-15T08:00:00+08:00',balanceBasis:'available'}))balance.querySelector('[name='+name+']').value=value;
  find('预览余额观察').click();await new Promise(resolve=>setTimeout(resolve,20));assert.equal(confirm.disabled,false);assert.match(balance.textContent,/0\.000000000000000001/);assert.match(balance.textContent,/可用现金/);assert.equal(balance.querySelector('img'),null);assert.doesNotMatch(balance.textContent,/c{64}/);
  const amount=balance.querySelector('[name=balanceAmount]');amount.value='2';amount.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(confirm.disabled,true);assert.doesNotMatch(balance.querySelector('[data-balance-output]').textContent,/0\.000000000000000001/);
  find('预览余额观察').click();await new Promise(resolve=>setTimeout(resolve,20));w.confirm=()=>false;confirm.click();await new Promise(resolve=>setTimeout(resolve,10));assert.equal(calls.filter(call=>call.url.endsWith('/balances/confirm')).length,0);
  w.confirm=()=>true;confirm.click();await new Promise(resolve=>setTimeout(resolve,20));assert.match(panel.querySelector('[data-advanced-status]').textContent,/响应丢失/);confirm.click();await new Promise(resolve=>setTimeout(resolve,20));
  const attempts=calls.filter(call=>call.url.endsWith('/balances/confirm'));assert.equal(attempts.length,2);assert.deepEqual(attempts[0].headers,attempts[1].headers);assert.equal(attempts[0].body.confirmationToken,'c'.repeat(64));assert.equal(attempts[0].body.input.amount,'2');assert.equal(attempts[0].body.input.balanceBasis,'available');assert.match(balance.textContent,/版本 1/);assert.equal(panel.querySelector('[data-advanced-status]').textContent,'','successful retry clears the prior error');
  panel.querySelector('[name=accountId]').value='other';panel.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(confirm.disabled,true);assert.equal(balance.querySelector('[data-balance-output]').textContent,'');
 }finally{dom.window.close();}
});

test('balance comparison uses two explicit saved observations and clears stale results on selection changes',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];let release;
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 const row=(id,amount,at)=>({id,revision:id==='b1'?1:2,contentHash:'a'.repeat(64),confirmedAt:'2026-03-01T00:00:00.000Z',accountStatus:'current',preview:{amount,originalAmount:amount,currency:'USD',balanceBasis:'total',sourceObservedAt:at,sourceName:'来源',sourceId:id}}),records=[row('b1','1','2026-01-01T00:00:00Z'),row('b2','2','2026-01-10T00:00:00Z')];
 w.fetch=async(url,options={})=>{const path=String(url),body=options.body?JSON.parse(options.body):null;calls.push({url:path,method:options.method||'GET'});let data;if(path.includes('/current?'))data={version:{id:'portfolio_import_'+'a'.repeat(64),number:1}};else if(path.includes('/balances/reconcile?')){await new Promise(resolve=>{release=resolve;});data={status:'partial',balanceRevision:2,ledgerRevision:0,correctionRevision:0,observedBalanceChange:'1',recordedNetChange:null,unexplainedChange:null,reason:'账单不完整',byCurrency:{USD:{'buy:net':'0.2'}},includedEvidence:[{sourceId:'<img src=x>',kind:'buy',amount:0.2,currency:'USD',at:'2026-01-05',retrospective:true,recordHash:'b'.repeat(64)}],boundaryEvidence:[],otherCurrencyEvidence:[],excludedEvidence:[],contentHash:'c'.repeat(64)};}else if(path.includes('/balances?'))data={revision:2,records};else if(path.includes('/corrections?'))data={revision:0,entries:[]};else if(path.endsWith('/portfolio-cashflow-ledger/preview'))data={id:'preview',contentHash:'d'.repeat(64),expectedRevision:0,events:body.events,reason:'用户账单'};else if(path.includes('/previews/')&&path.endsWith('/confirm'))data={revision:1,events:[],reason:'用户账单'};else if(path.includes('/portfolio-cashflow-ledger?'))data={revision:0,records:[]};else data={};return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.querySelector('[data-advanced-research]'),balance=panel.querySelector('[data-balance-observations]');panel.querySelector('[name=accountSource]').value='manual';panel.querySelector('[name=accountId]').value='main';const find=label=>[...balance.querySelectorAll('button')].find(button=>button.textContent===label);
  find('读取余额观察').click();await new Promise(resolve=>setTimeout(resolve,20));const before=balance.querySelector('[name=balanceBefore]'),after=balance.querySelector('[name=balanceAfter]');assert.ok(before&&after);assert.equal(before.value,'b1');assert.equal(after.value,'b2');
  find('对照余额与账单').click();await new Promise(resolve=>setTimeout(resolve,10));after.value='b1';after.dispatchEvent(new w.Event('change',{bubbles:true}));release();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(balance.querySelector('[data-balance-reconcile-output]').textContent,'');
  after.value='b2';after.dispatchEvent(new w.Event('change',{bubbles:true}));find('对照余额与账单').click();await new Promise(resolve=>setTimeout(resolve,10));release();await new Promise(resolve=>setTimeout(resolve,15));const output=balance.querySelector('[data-balance-reconcile-output]');assert.match(output.textContent,/余额观察差异.*1/);assert.match(output.textContent,/未解释.*未知/);assert.match(output.textContent,/事后/);assert.match(output.textContent,/buy:net/);assert.equal(output.querySelector('img'),null);
  assert.ok(calls.some(call=>call.url.includes('/balances/reconcile?')&&call.url.includes('before=b1')&&call.url.includes('after=b2')));assert.ok(calls.every(call=>call.method==='GET'));assert.match(output.textContent,/账单版本 0/);
  const cash=panel.querySelector('[data-cashflow-ledger]'),cashFind=label=>[...cash.querySelectorAll('button')].find(button=>button.textContent===label);cashFind('读取账户与现金流').click();await new Promise(resolve=>setTimeout(resolve,20));for(const [name,value] of Object.entries({cashflowSourceName:'新账单',cashflowSourceId:'deposit-1',cashflowAmount:'1',cashflowCurrency:'USD',cashflowAt:'2026-01-02T00:00:00Z'}))cash.querySelector('[name='+name+']').value=value;
  cashFind('预览现金流证据').click();await new Promise(resolve=>setTimeout(resolve,15));w.confirm=()=>true;cashFind('确认保存现金流证据').click();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(output.textContent,'','saving new cashflow evidence invalidates the earlier balance comparison');
 }finally{dom.window.close();}
});

test('advanced research replay confirmation and advancement use frozen server versions',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks" data-instrument="stock:us:AAPL"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=async(url,options={})=>{const body=options.body?JSON.parse(options.body):null;calls.push({url:String(url),body});const revision=String(url).endsWith('/confirm')?2:String(url).endsWith('/advance')?3:1;return {ok:true,json:async()=>({success:true,data:{id:'replay_fixture',market:'stocks',revision,manifestHash:'a'.repeat(64),status:String(url).endsWith('/confirm')?'active':'completed',frames:[],decisions:[],reason:'fixture'}})};};
 try{
  w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]'),replay=[...panel.querySelectorAll('details')].find(item=>item.querySelector('summary').textContent.includes('全市场回放')),previewBody=JSON.stringify({market:'stocks',instrument:'stock:us:AAPL',asOf:'2026-01-02T00:00:00Z',requestId:'11111111-1111-4111-8111-111111111111',evidenceRefs:[]});
  replay.querySelector('textarea[name=replayBody]').value=previewBody;
  [...replay.querySelectorAll('button')].find(item=>item.textContent==='预览回放').click();await new Promise(resolve=>setTimeout(resolve,10));
  w.confirm=()=>true;[...replay.querySelectorAll('button')].find(item=>item.textContent==='确认回放预览').click();await new Promise(resolve=>setTimeout(resolve,10));
  [...replay.querySelectorAll('button')].find(item=>item.textContent==='推进一帧').click();await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls[1].body.acknowledge,true);assert.equal(calls[1].body.revision,1);assert.equal(calls[2].body.revision,2);
  assert.match(replay.querySelector('[data-advanced-output]').textContent,/completed/);
 }finally{dom.window.close();}
});

test('advanced research aborts an in-flight request when market context changes',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks" data-instrument="stock:us:AAPL"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window;let aborted=false;
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;w.fetch=(url,options={})=>new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>{aborted=true;reject(new w.DOMException('Aborted','AbortError'));},{once:true});});
 try{
  w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]'),assistant=[...panel.querySelectorAll('details')].find(item=>item.querySelector('summary').textContent.includes('研究助手'));
  assistant.querySelector('textarea[name=question]').value='Question';assistant.querySelector('textarea[name=evidenceRefs]').value='evidence-one';[...assistant.querySelectorAll('button')].find(item=>item.textContent.includes('纯证据摘要')).click();
  w.document.getElementById('market-workspace-shell').dataset.marketScope='crypto';w.dispatchEvent(new w.Event('mm-workspace-context'));await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(aborted,true);assert.equal(panel.hidden,false);assert.equal(assistant.querySelector('[data-advanced-output]').textContent,'');
 }finally{dom.window.close();}
});

test('import comparison uses two selected server versions and displays missing evidence without writing',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=async(url,options={})=>{calls.push({url:String(url),method:options.method||'GET'});return {ok:true,json:async()=>String(url).includes('/versions?')?{success:true,data:[{id:'v1',number:1,createdAt:'2026-01-01'},{id:'v2',number:2,createdAt:'2026-01-02'}]}:{success:true,data:{reason:'数量变化不能推断成交',cashFlows:{reason:'现金流未知'},versions:{before:{number:1,contentHash:'a'.repeat(64)},after:{number:2,contentHash:'b'.repeat(64)}},positions:[{market:'stocks',instrument:'stock:us:AAPL',currency:'USD',status:'comparable',reason:'已保存观察',before:{asOf:'2026-01-01',quantity:2,price:90,rawHash:'c'.repeat(64),timeEvidence:{status:'verified',original:'2026-01-01T08:00:00+08:00',reason:'来源原始行提供了有效日期和时区'}},after:{asOf:'2026-01-02',quantity:3,price:100,rawHash:'d'.repeat(64),timeEvidence:{status:'unknown',original:'2026-01-02',reason:'原始行缺少时区'}},quantityChange:1,marketValueChange:120,valueReason:'观察市值差'}]}}};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const imports=[...w.document.querySelectorAll('[data-advanced-research] details')].find(item=>item.querySelector('summary').textContent==='持仓文件导入账本');
  imports.querySelector('[name=accountSource]').value='manual';imports.querySelector('[name=accountId]').value='main';
  [...imports.querySelectorAll('button')].find(button=>button.textContent==='载入可对照版本').click();await new Promise(resolve=>setTimeout(resolve,10));
  const before=imports.querySelector('[name=reconcileBefore]'),after=imports.querySelector('[name=reconcileAfter]');assert.ok(before&&after);before.value='v1';after.value='v2';
  [...imports.querySelectorAll('button')].find(button=>button.textContent==='比较已保存持仓').click();await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(imports.querySelector('[data-reconcile-output]').textContent,/现金流未知/);assert.match(imports.querySelector('[data-reconcile-output]').textContent,/stock:us:AAPL/);
  assert.ok(imports.querySelector('[data-reconcile-position]'),'positions should be readable as individual cards');
  assert.match(imports.querySelector('[data-reconcile-position]').textContent,/2026-01-01T08:00:00\+08:00/);assert.match(imports.querySelector('[data-reconcile-position]').textContent,/缺少时区/);
  assert.equal(imports.querySelector('[data-reconcile-evidence]').open,false,'long evidence hashes start collapsed');
  assert.ok(calls.some(call=>call.url.includes('/reconcile?')&&call.url.includes('before=v1')&&call.url.includes('after=v2')));assert.ok(calls.every(call=>call.method==='GET'));
  imports.querySelector('[name=accountId]').value='other';imports.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(imports.querySelector('[data-reconcile-output]').textContent,'');[...imports.querySelectorAll('button')].find(button=>button.textContent==='比较已保存持仓').click();await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls.length,2);assert.match(w.document.querySelector('[data-advanced-status]').textContent,/重新读取/);
 }finally{dom.window.close();}
});

test('saved bill comparison presents exact quantities and retrospective evidence without writing',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=async(url,options={})=>{calls.push({url:String(url),method:options.method||'GET'});const data=String(url).includes('/versions?')?[{id:'v1',number:1},{id:'v2',number:2}]:{reason:'证据不完整',ledgerRevision:1,byCurrency:{USD:{'buy:gross':'10','buy:net':'11',fee:'2'}},unassignedTrades:[],positions:[{market:'stocks',instrument:'stock:us:AAPL',currency:'USD',status:'partial',observedQuantityChange:'0.2',recordedTradeQuantityChange:'0.2',unexplainedQuantityChange:'0',reason:'事后账单不能证明完整',tradeEvidence:[{sourceId:'<img onerror=bad>',kind:'buy',quantity:0.2,currency:'USD',at:'2026-01-02T00:00:00Z',confirmedAt:'2026-03-01T00:00:00Z',recordHash:'a'.repeat(64),sourceName:'账单'}],currencyConflicts:[]} ]};return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-advanced-research]'),imports=[...panel.querySelectorAll('details')].find(item=>item.querySelector('summary').textContent==='持仓文件导入账本');
  imports.querySelector('[name=accountSource]').value='manual';imports.querySelector('[name=accountId]').value='main';
  [...imports.querySelectorAll('button')].find(button=>button.textContent==='载入可对照版本').click();await new Promise(resolve=>setTimeout(resolve,15));
  const button=[...imports.querySelectorAll('button')].find(item=>item.textContent==='对照已保存账单');assert.ok(button);button.click();await new Promise(resolve=>setTimeout(resolve,15));
  const output=imports.querySelector('[data-cashflow-reconcile-output]');assert.match(output.textContent,/0\.2/);assert.match(output.textContent,/事后/);assert.match(output.textContent,/交易总额/);assert.match(output.textContent,/净额/);assert.match(output.textContent,/&lt;|<img/);assert.equal(output.querySelector('img'),null);
  assert.ok(calls.every(call=>call.method==='GET'));assert.ok(calls.some(call=>call.url.includes('/portfolio-cashflow-ledger/reconcile?')&&call.url.includes('before=v1')&&call.url.includes('after=v2')));
  imports.querySelector('[name=accountId]').value='other';imports.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(output.textContent,'');
 }finally{dom.window.close();}
});

test('lot preview uses explicit saved references and user-entered remaining quantity',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window,calls=[];
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;
 const candidate={recordId:'record-1',recordHash:'b'.repeat(64),sourceId:'<img src=x>',sourceName:'账单',at:'2026-01-02T00:00:00Z',confirmedAt:'2026-02-01T00:00:00Z',originalQuantity:2,eligible:true,retrospective:true};let forceError=false,lotRevision=0,loseConfirmResponse=true,holdPreview=false,releasePreview;
 w.fetch=async(url,options={})=>{const path=String(url),body=options.body?JSON.parse(options.body):null;calls.push({url:path,method:options.method||'GET',body,headers:options.headers});if(path.endsWith('/lots/preview')&&forceError)return {ok:false,json:async()=>({success:false,reason:'账单版本已变化，请重新对照'})};if(path.endsWith('/lots/preview')&&holdPreview&&body.lots.length){holdPreview=false;await new Promise(resolve=>{releasePreview=resolve;});}let data;
  if(path.includes('/versions?'))data=[{id:'v1',number:1},{id:'v2',number:2}];
  else if(path.endsWith('/lots/preview'))data={candidates:[candidate],selectedLots:body.lots,accountVersion:{number:2,contentHash:'e'.repeat(64)},assumedQuantity:body.lots.length?'1':null,unexplainedQuantity:body.lots.length?'2':null,status:body.lots.length?'partial':'unknown',reason:'用户输入的假设',contentHash:'c'.repeat(64)};
  else if(path.endsWith('/lots/confirm')){lotRevision=1;if(loseConfirmResponse){loseConfirmResponse=false;throw Error('模拟确认响应丢失');}data={id:'lot-record',revision:1};}
  else if(path.includes('/lots?'))data={revision:lotRevision,records:lotRevision?[{id:'lot-record',revision:1,instrument:'stock:us:AAPL',currency:'USD',confirmedAt:'2026-02-01',selectedCount:1}]:[]};
  else if(path.includes('/lots/lot-record?'))data={evidenceStatus:'needs_review',evidenceReason:'证据变化，请复查',record:{revision:1,previewHash:'c'.repeat(64),contentHash:'d'.repeat(64),preview:{assumedQuantity:'1',unexplainedQuantity:'2',reason:'用户假设',selectedLots:[candidate]}}};
  else data={reason:'证据不完整',contentHash:'a'.repeat(64),ledgerRevision:1,correctionRevision:0,byCurrency:{},unassignedTrades:[],positions:[{market:'stocks',instrument:'stock:us:AAPL',currency:'USD',status:'partial',after:{quantity:3},observedQuantityChange:'1',recordedTradeQuantityChange:'1',unexplainedQuantityChange:'0',reason:'事后证据',tradeEvidence:[],currencyConflicts:[]}]};
  return {ok:true,json:async()=>({success:true,data})};};
 try{w.eval(fs.readFileSync('src/web/public/advanced-research-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.querySelector('[data-advanced-research]'),imports=[...panel.querySelectorAll('details')].find(item=>item.querySelector('summary').textContent==='持仓文件导入账本'),find=(host,label)=>[...host.querySelectorAll('button')].find(item=>item.textContent===label);
  imports.querySelector('[name=accountSource]').value='manual';imports.querySelector('[name=accountId]').value='main';find(imports,'载入可对照版本').click();await new Promise(resolve=>setTimeout(resolve,15));find(imports,'对照已保存账单').click();await new Promise(resolve=>setTimeout(resolve,15));
  const card=imports.querySelector('[data-cashflow-reconcile-position]');find(card,'选择批次证据').click();await new Promise(resolve=>setTimeout(resolve,15));const select=card.querySelector('[name=lotCandidate]');assert.ok(select);select.value='0';card.querySelector('[name=lotQuantity]').value='1';find(card,'加入批次假设').click();await new Promise(resolve=>setTimeout(resolve,10));find(card,'计算批次差异').click();await new Promise(resolve=>setTimeout(resolve,15));
  const request=calls.filter(call=>call.url.endsWith('/lots/preview')).at(-1);assert.deepEqual(request.body.lots,[{recordId:'record-1',recordHash:'b'.repeat(64),sourceId:'<img src=x>',remainingQuantity:1}]);assert.equal(request.body.reconciliationHash,'a'.repeat(64));
  const output=card.querySelector('[data-lot-preview-output]');assert.match(output.textContent,/假设.*1/);assert.match(output.textContent,/差异.*2/);assert.match(output.textContent,/事后/);assert.match(output.textContent,/2026-02-01/);assert.match(output.textContent,/b{64}/);assert.match(output.textContent,/账户版本 2/);assert.match(output.textContent,/e{64}/);assert.equal(output.querySelector('img'),null);
  const draft=card.querySelector('[name=lotQuantity]');draft.value='0.5';draft.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(find(card,'保存批次假设').disabled,true);assert.doesNotMatch(output.textContent,/与持仓观察的差异 2/);find(card,'计算批次差异').click();await new Promise(resolve=>setTimeout(resolve,15));assert.match(panel.querySelector('[data-advanced-status]').textContent,/加入|清空/);draft.value='';draft.dispatchEvent(new w.Event('input',{bubbles:true}));
  holdPreview=true;find(card,'计算批次差异').click();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(typeof releasePreview,'function');draft.value='0.5';draft.dispatchEvent(new w.Event('input',{bubbles:true}));releasePreview();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(find(card,'保存批次假设').disabled,true);assert.doesNotMatch(output.textContent,/与持仓观察的差异 2/);
  draft.value='';draft.dispatchEvent(new w.Event('input',{bubbles:true}));find(card,'计算批次差异').click();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(find(card,'保存批次假设').disabled,false);assert.equal(panel.querySelector('[data-advanced-status]').textContent,'');
  w.confirm=()=>false;find(card,'保存批次假设').click();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(calls.filter(call=>call.url.endsWith('/lots/confirm')).length,0);
  w.confirm=()=>true;find(card,'保存批次假设').click();await new Promise(resolve=>setTimeout(resolve,15));assert.match(panel.querySelector('[data-advanced-status]').textContent,/响应丢失/);find(card,'保存批次假设').click();await new Promise(resolve=>setTimeout(resolve,15));const attempts=calls.filter(call=>call.url.endsWith('/lots/confirm')),saved=attempts[1];assert.equal(attempts.length,2);assert.deepEqual(attempts[0].headers,attempts[1].headers);assert.equal(saved.body.acknowledge,true);assert.equal(saved.headers['if-match'],'0');assert.match(saved.headers['idempotency-key'],/^[a-f0-9-]{36}$/);assert.match(output.textContent,/版本 1/);
  find(imports,'读取批次历史').click();await new Promise(resolve=>setTimeout(resolve,15));const history=imports.querySelector('[data-lot-history]');assert.match(history.textContent,/版本 1/);find(history,'查看该版本').click();await new Promise(resolve=>setTimeout(resolve,15));assert.match(history.textContent,/复查/);assert.equal(history.querySelector('img'),null);
  forceError=true;find(card,'计算批次差异').click();await new Promise(resolve=>setTimeout(resolve,15));assert.doesNotMatch(output.textContent,/与持仓观察的差异 2/);assert.match(panel.querySelector('[data-advanced-status]').textContent,/版本已变化/);
  find(card,'选择批次证据').click();await new Promise(resolve=>setTimeout(resolve,15));assert.equal(output.textContent,'','failed reload must not retain stale candidate controls');
  imports.querySelector('[name=accountId]').value='other';imports.querySelector('[name=accountId]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(imports.querySelector('[data-cashflow-reconcile-output]').textContent,'');
 }finally{dom.window.close();}
});
