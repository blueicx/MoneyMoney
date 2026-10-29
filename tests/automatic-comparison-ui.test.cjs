const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{JSDOM}=require('jsdom');
test('runner comparison loads its lazy chart dependency and keeps the comparison table on chart failure',()=>{
 const runtime=fs.readFileSync(path.join(__dirname,'../src/web/public/modules/dashboard-runtime.js'),'utf8');
 const start=runtime.indexOf('async function compareAiRunners()'),end=runtime.indexOf('\nasync function tickAiRunnerComparison',start),body=runtime.slice(start,end);
 assert.notEqual(start,-1);assert.match(body,/MoneyWorkspaceModules\.ensure\('research'\)/);assert.match(body,/权益曲线暂不可用/);
});
test('automatic comparison panel loads only visible private workspace and filters current market',async()=>{
 const file=path.join(__dirname,'../src/web/public/automatic-comparison.js');assert.ok(fs.existsSync(file),'缺少自动对照工作区');
 const dom=new JSDOM('<div id="paper-tab" class="tab-content"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 let requests=0;w.mm_isGuest=false;w.fetch=async()=>{requests++;return {ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,notBefore:0,groups:[{market:'stocks',groupId:'g',model:'fixed/model',instruments:['AAPL'],excluded:[],paused:false},{market:'crypto',groupId:'g2',model:'fixed/model',instruments:['BTCUSDT'],excluded:[],paused:false}],history:[]}})};};
 w.eval(fs.readFileSync(file,'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');assert.equal(requests,0);
 w.document.getElementById('paper-tab').classList.add('active');await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 assert.equal(requests,1);assert.ok(w.document.getElementById('mm-automatic-comparison').textContent.includes('AAPL'));assert.ok(!w.document.getElementById('mm-automatic-comparison').textContent.includes('BTCUSDT'));
 w.mm_isGuest=true;await w.MoneyMoneyAutomaticComparison.refresh('stocks');assert.equal(requests,1);assert.equal(w.document.getElementById('mm-automatic-comparison'),null);dom.window.close();
});
test('switching market clears old group immediately while the new request is still pending',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 w.mm_isGuest=false;w.fetch=async()=>({ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,groups:[{market:'stocks',groupId:'g',model:'m',instruments:['AAPL'],excluded:[],paused:false}],history:[]}})});
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));
 await w.MoneyMoneyAutomaticComparison.refresh('stocks');let resolve;
 w.fetch=()=>new Promise(r=>resolve=r);const pending=w.MoneyMoneyAutomaticComparison.refresh('crypto');
 assert.ok(!w.document.getElementById('mm-automatic-comparison').textContent.includes('AAPL'),'old stock content must disappear before crypto reply');
 resolve({ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,groups:[],history:[]}})});await pending;dom.window.close();
});
test('rebuild accepts an explicit fixed model without inheriting the standalone automatic router',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,groups:[],history:[]}};let sent;
 w.mm_isGuest=false;w.confirm=()=>true;w.fetch=async(url,options)=>{if(options?.method==='POST')sent=JSON.parse(options.body);return {ok:true,json:async()=>payload};};
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));
 await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const selection=w.document.querySelector('[data-model-selection]');assert.ok(selection,'model selection control missing');selection.value='fixed';selection.dispatchEvent(new w.Event('change'));
 const input=w.document.querySelector('[data-fixed-model]');assert.ok(input,'fixed model entry missing');input.value='provider/fixed-version';
 w.document.querySelector('[data-rebuild]').click();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sent.model,'provider/fixed-version');assert.equal(sent.market,'stocks');dom.window.close();
});
test('rebuild can randomly select one listed free model and freeze it for the group',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,groups:[],history:[]}};let sent;
 w.mm_isGuest=false;w.confirm=()=>true;w.fetch=async(url,options)=>{if(options?.method==='POST')sent=JSON.parse(options.body);return {ok:true,json:async()=>payload};};
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));
 await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const selection=w.document.querySelector('[data-model-selection]');assert.ok(selection,'model selection control missing');selection.value='random-free';
 w.document.querySelector('[data-rebuild]').click();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(sent.modelSelection,'random-free');assert.equal(sent.market,'stocks');assert.equal(sent.model,undefined);dom.window.close();
});
test('recent rounds are readable and older saved rounds are available on demand',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const history=Array.from({length:15},(_,i)=>({market:'stocks',at:`2026-10-28T${String(i).padStart(2,'0')}:00:00Z`,instrument:`SYM${i}`,status:'waiting',reason:`原因 ${i}`}));
 w.mm_isGuest=false;w.fetch=async()=>({ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:0},data:{enabled:true,groups:[],history}})});
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const panel=w.document.getElementById('mm-automatic-comparison'),details=panel.querySelector('[data-history-details]');
 assert.ok(details,'older records should be in an expandable section');assert.equal(details.open,false);assert.match(details.textContent,/SYM14/);
 assert.match(panel.textContent,/原因 0/);assert.ok(panel.querySelector('[data-auto-status][role="status"]'));dom.window.close();
});
test('runner creation controls have accessible names even when values replace placeholders',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/web/public/index.html'),'utf8');
 const dom=new JSDOM(html);const doc=dom.window.document;
 for(const id of ['ai-runner-venue','ai-runner-universe-kind','ai-runner-budget','ai-runner-max-trade','ai-runner-max-positions','ai-runner-daily-loss','ai-runner-max-dd','ai-runner-cooldown']){
  const control=doc.getElementById(id);assert.ok(control?.getAttribute('aria-label') || doc.querySelector(`label[for="${id}"]`),`${id} requires a persistent accessible name`);
 }
 dom.window.close();
});
test('a failed comparison read exposes the reason and a manual retry',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 let calls=0;w.mm_isGuest=false;w.fetch=async()=>{calls++;if(calls===1)throw new Error('连接失败');return {ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:false,groups:[],history:[]}})};};
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const panel=w.document.getElementById('mm-automatic-comparison');assert.match(panel.textContent,/连接失败/);const retry=panel.querySelector('button');assert.ok(retry,'failure should offer a retry');retry.click();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);assert.match(panel.textContent,/最近轮次/);dom.window.close();
});
test('diagnostics distinguish current controls from last round and never infer unrecorded stages',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const data={enabled:true,groups:[{market:'stocks',groupId:'new',model:'provider/m',instruments:['MU'],excluded:[],paused:true}],history:[{market:'stocks',groupId:'old',at:'2026-10-28T16:00:00Z',instrument:'SNDK',status:'waiting',reason:'观察快照 Hash 不一致'}]};
 let calls=0;w.mm_isGuest=false;w.fetch=async()=>{calls++;return {ok:true,json:async()=>({success:true,featureEnabled:true,budget:{remaining:0},data})};};
 w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const diag=w.document.querySelector('[data-auto-diagnostics]');assert.ok(diag);assert.match(diag.textContent,/此市场已暂停/);assert.match(diag.textContent,/0\/24/);assert.match(diag.textContent,/旧对照组/);assert.match(diag.textContent,/观察快照 Hash 不一致/);assert.match(diag.textContent,/阶段证据未记录/);assert.equal(calls,1);dom.window.close();
});
test('verified stage evidence is displayed only for the matching latest round',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:true,groups:[],history:[{id:'r1',groupId:'g1',market:'stocks',instrument:'MU',at:'2026-10-28T16:00:00Z',status:'completed'}]},diagnostics:{stocks:{roundId:'r1',snapshot:{status:'recorded',reason:'快照已核验'},quote:{status:'unknown',reason:'阶段证据未记录'},model:{status:'unknown',reason:'阶段证据未记录'},risk:{status:'unknown',reason:'阶段证据未记录'},orders:{status:'recorded',count:0,reason:'不代表成交'}}}};
 w.mm_isGuest=false;w.fetch=async()=>({ok:true,json:async()=>payload});w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 assert.match(w.document.querySelector('[data-auto-diagnostics]').textContent,/快照已核验/);assert.match(w.document.querySelector('[data-auto-diagnostics]').textContent,/不代表成交/);
 payload.diagnostics.stocks.roundId='other';await w.MoneyMoneyAutomaticComparison.refresh('stocks');assert.doesNotMatch(w.document.querySelector('[data-auto-diagnostics]').textContent,/快照已核验/);dom.window.close();
});
test('current quota and schedule explain the next read-only step without treating old history as current',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:1,day:'2026-10-29'},data:{enabled:true,groups:[{market:'stocks',groupId:'new',model:'provider/m',instruments:['MU'],excluded:[],paused:false}],history:[{id:'old-round',market:'stocks',groupId:'old',at:'2026-10-28T16:00:00Z',instrument:'SNDK',status:'waiting',reason:'观察快照 Hash 不一致'}]}};
 let calls=0;w.mm_isGuest=false;w.fetch=async()=>{calls++;return {ok:true,json:async()=>payload};};w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));
 await w.MoneyMoneyAutomaticComparison.refresh('stocks');const diag=w.document.querySelector('[data-auto-diagnostics]');
 assert.match(diag.textContent,/本轮需要 2 次/);assert.match(diag.textContent,/2026-10-30 00:00 UTC/);assert.match(diag.textContent,/旧对照组/);assert.doesNotMatch(diag.textContent,/当前原因：观察快照/);assert.equal(calls,1);
 payload.data.groups[0].paused=true;await w.MoneyMoneyAutomaticComparison.refresh('stocks');const updated=w.document.querySelector('[data-auto-diagnostics]');assert.match(updated.textContent,/恢复此市场/);assert.match(updated.textContent,/需要确认/);dom.window.close();
});
test('a matching failed quote gate suggests inspecting evidence without promising an execution',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:24,day:'2026-10-29'},data:{enabled:true,groups:[{market:'stocks',groupId:'g',model:'m',instruments:['MU'],excluded:[],paused:false}],history:[{id:'r',market:'stocks',groupId:'g',at:'2026-10-29T10:00:00Z',instrument:'MU',status:'waiting'}]},diagnostics:{stocks:{roundId:'r',quote:{status:'failed',reason:'报价已过期'}}}};
 w.mm_isGuest=false;w.fetch=async()=>({ok:true,json:async()=>payload});w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 const diag=w.document.querySelector('[data-auto-diagnostics]');assert.match(diag.textContent,/检查报价来源和时间/);assert.match(diag.textContent,/不代表产生模拟成交/);assert.doesNotMatch(diag.textContent,/必定|自动重试/);dom.window.close();
});
test('resuming a paused comparison requires confirmation and cancellation leaves the scheduler untouched',async()=>{
 const dom=new JSDOM('<div id="paper-tab" class="active"><div id="ai-runners-list"></div></div>',{url:'https://example.com',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 const payload={success:true,featureEnabled:true,budget:{remaining:24},data:{enabled:true,groups:[{market:'stocks',groupId:'g',model:'m',instruments:['MU'],excluded:[],paused:true}],history:[]}};let posts=0,allow=false;
 w.mm_isGuest=false;w.confirm=()=>allow;w.fetch=async(url,options)=>{if(options?.method==='POST')posts++;return {ok:true,json:async()=>payload};};w.eval(fs.readFileSync(path.join(__dirname,'../src/web/public/automatic-comparison.js'),'utf8'));await w.MoneyMoneyAutomaticComparison.refresh('stocks');
 w.document.querySelector('[data-pause]').click();await new Promise(resolve=>setImmediate(resolve));assert.equal(posts,0);
 allow=true;w.document.querySelector('[data-pause]').click();await new Promise(resolve=>setImmediate(resolve));assert.equal(posts,1);dom.window.close();
});
