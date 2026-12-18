const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,spawnSync}=require('node:child_process'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-daily-research-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
const market='stocks',instrument='stock:us:AAPL',studyId='isolated-daily-study',evId='ev_daily_desk_fixture';
const calendarCache=path.join(dir,'upcoming-events.cache.json');
async function fixture(){
 const {stateStore}=require('../dist/storage/sqlite-state'),{ResearchProjectStore}=require('../dist/features/research-projects');
 const {createEvidenceSnapshot,verifyEvidenceSnapshotHash}=require('../dist/features/decision-intelligence');
 const {decisionIntelligenceStore}=require('../dist/features/decision-intelligence-store');
 const {createProjectReferenceResolver}=require('../dist/features/research-project-references');
 const {EventStudyRepository}=require('../dist/features/event-study');
 const {SimulationAccountStore}=require('../dist/features/simulation-account-store');
 const {UnifiedAlertStore}=require('../dist/features/unified-alerts');
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake');
 catalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'});
 const day=86400000,today=Math.floor(Date.now()/day)*day,iso=ms=>new Date(ms).toISOString();
 await catalog.stageBars({market,dataset:'bars',instrument:'AAPL',timeframe:'1d',source:'Isolated desk daily bars',
  publishedAt:iso(today-day/2),adjustment:'unadjusted',units:{price:'USD'},rows:[100,104].map((close,index)=>({
   timestamp:iso(today-(3-index)*day),open:close,high:close+1,low:close-1,close,volume:1000
  }))});
 const observed=await catalog.queryBarsAsOf({market,instrument,timeframe:'1d',asOf:iso(Date.now()+1000),availability:'observed'});
 assert.equal(observed.dataStatus,'historical',JSON.stringify(observed));
 const at='2026-01-01T00:00:00.000Z';
 const snapshot=decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({id:evId,market,instrument,workspace:'event-intelligence',
   dataStatus:'historical',source:{id:'isolated-research-evidence',name:'local fixture'},observedAt:at,fetchedAt:at,fields:{value:1}}));
 const resolve=createProjectReferenceResolver({evidence:id=>decisionIntelligenceStore.getEvidence(id),verifyEvidence:verifyEvidenceSnapshotHash,
  partition:()=>null,experiment:()=>null,decision:()=>null,signal:()=>null});
 const store=new ResearchProjectStore(stateStore,resolve);
 let project=store.create({market,title:'论点复核示例',question:'已有证据支持？',hypothesis:'原项目假设',counterEvidence:'变化迹象',acceptance:'人工复查'});
 project=store.link(project.id,project.version,{kind:'evidence',id:snapshot.id});
 new EventStudyRepository(stateStore).save({id:studyId,market,instrument,eventAt:at,title:'今天保存的事件研究',postEventSampleSize:0});
 new UnifiedAlertStore().addWatchlist(instrument);
 for(const symbol of ['MSFT','NVDA','AMD','INTC','TSLA']){
  const id='stock:us:'+symbol;
  catalog.registerInstrument({type:'stock',venue:'us',symbol});
  await catalog.stageBars({market,dataset:'bars',instrument:symbol,timeframe:'1d',source:'Isolated desk daily bars',
   publishedAt:iso(today-day/2),adjustment:'unadjusted',units:{price:'USD'},rows:Array.from({length:22},(_,j)=>({
    timestamp:iso(today-(23-j)*day),open:100+j,high:101+j,low:99+j,close:100+j,volume:j<17?500:1000
   }))});
  const fixed=await catalog.queryBarsAsOf({market,instrument:id,timeframe:'1d',asOf:iso(Date.now()+1000),availability:'observed'});
  assert.equal(fixed.dataStatus,'historical');
  new UnifiedAlertStore().addWatchlist(id);
 }
 const accounts=new SimulationAccountStore(stateStore),account={accountId:'desk-sim',currency:'USD',initialCash:'1000',maxOrderAmount:'200',maxPositionAmount:'500'};
 const proof=accounts.preview(account);
 accounts.confirm(account,proof.contentHash,proof.revision,'desk-calendar-account',true,proof.confirmationToken,proof.expiresAt,'desk-fixture');
 const fetchedAt=new Date().toISOString(),scheduledAt=new Date(Date.now()-60000).toISOString();
 fs.writeFileSync(calendarCache,JSON.stringify({fetchedAt,startDate:scheduledAt.slice(0,10),endDate:new Date(Date.now()+7*86400000).toISOString().slice(0,10),
  events:[{id:'desk-calendar-aapl',title:'AAPL 测试财报',symbol:'AAPL',country:'US',category:'earnings',source:'隔离日历',
   scheduledAt,date:scheduledAt,retrievedAt:fetchedAt,actual:null},{id:'desk-planned-aapl',title:'AAPL 下次财报',symbol:'AAPL',country:'US',category:'earnings',
   source:'隔离日历',scheduledAt:iso(Date.now()+day),date:iso(Date.now()+day),retrievedAt:fetchedAt,actual:null}]}));
 stateStore.close();catalog.close();return {project,snapshotId:observed.snapshot.id};
}
async function port(){
 const s=net.createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});
 const value=s.address().port;await new Promise(resolve=>s.close(resolve));return value;
}
async function main(){
 let child,browser,page;const output=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  const {project,snapshotId}=await fixture(),appPort=await port(),base='http://127.0.0.1:'+appPort,root='/api/research/desk';
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(appPort),MONEYMONEY_LOGIN_USER:'daily-fixture',
   MONEYMONEY_LOGIN_PASS:'daily-research-test-only',MONEYMONEY_JWT_SECRET:'isolated-daily-desk-fixture-key-2026',
   AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',MONEYMONEY_KLINE_STREAM_ENABLED:'false'};
  for(const name of Object.keys(env))if(/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(name))env[name]='';
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),'dist/web/server.js'],{cwd:repo,env,stdio:['ignore',output,output]});
  let ready=false;for(let n=0;n<100;n++){
   if(child.exitCode!==null)throw Error('Isolated service exited '+child.exitCode);
   try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,180));
  }
  assert.ok(ready);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},hasTouch:true,serviceWorkers:'block'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  page=await ctx.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/research-daily');await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);
  await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/research-daily'),page.locator('#submitBtn').click()]);
  const data=async response=>{const r=await response,raw=await r.text();assert.ok(r.ok(),r.status()+' '+raw);return JSON.parse(raw).data;};
  const before=await data(page.request.get(base+'/api/paper/ledger'));
  await page.getByText('今天保存的事件研究',{exact:false}).last().waitFor();
  await page.getByLabel('研究项目').selectOption(project.id);
  const summary=text=>page.getByRole('status').getByText(text,{exact:true}).waitFor();
  function dialog(confirm){page.once('dialog',d=>confirm?d.accept():d.dismiss());}
  await page.getByText('新增或修订论点',{exact:true}).click();
  await page.getByLabel('论点正文').fill('把观察条件与反证分开记录');
  const conditions=page.getByLabel('条件说明');
  await conditions.nth(0).fill('保存证据出现预期变化');
  await conditions.nth(1).fill('数据口径发生冲突');
  await page.locator('input[type="checkbox"]').first().check();
  dialog(false);await page.getByRole('button',{name:'预览论点版本'}).click();await summary('已取消，未保存。');
  const endpoint=base+root+'/theses/'+project.id;
  assert.equal((await data(page.request.get(endpoint+'?market=stocks'))).thesis,null);
  dialog(true);await page.getByRole('button',{name:'预览论点版本'}).click();await summary('已追加保存。');
  const support=page.locator('#thesis article').first();
  await support.getByText('追加人工复核',{exact:true}).click();
  await support.getByLabel('人工判断').selectOption('observed');
  await support.getByLabel('检查说明').fill('从固定例子观察到变化');
  await support.locator('input[type="checkbox"]').check();
  dialog(true);await support.getByRole('button',{name:'预览复核'}).click();await summary('已追加保存。');
  const first=await data(page.request.get(endpoint+'?market=stocks'));
  assert.equal(first.conditions[0].status,'observed');assert.equal(first.conditions[1].status,'unknown');
  assert.equal((await page.request.get(endpoint+'?market=crypto')).status(),404);
  assert.equal((await page.request.post(base+root+'/theses/preview',{data:{}})).status(),403);
  const change=`
   const path=require('node:path');
   if(!path.basename(process.env.MONEYMONEY_DATA_DIR).startsWith('mm-daily-research-'))throw Error('not isolated');
   const {createEvidenceSnapshot}=require('./dist/features/decision-intelligence');
   const {decisionIntelligenceStore}=require('./dist/features/decision-intelligence-store');
   const {stateStore}=require('./dist/storage/sqlite-state');
   const snapshot=decisionIntelligenceStore.getEvidence(process.argv[1]);
   decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({...snapshot,fields:{value:2}}));stateStore.close();
  `;
  const revised=spawnSync(process.execPath,['-e',change,evId],{cwd:repo,env,encoding:'utf8'});
  assert.equal(revised.status,0,revised.stderr);
  await page.getByRole('button',{name:'刷新保存记录'}).click();
  await support.getByText('成立条件 · 证据变化，需复查',{exact:true}).waitFor();
  const graph=await data(page.request.get(base+'/api/research/projects/'+project.id+'/graph?market=stocks'));
  assert.deepEqual(graph.thesisImpact.conditions[0].affectedLinkIds,[project.links[0].linkId]);
  assert.equal((await data(page.request.get(endpoint+'?market=stocks'))).conditions[0].assessment.verdict,'observed');
  await page.getByText('新增或修订论点',{exact:true}).click();
  await page.getByLabel('论点正文').fill('新版本仍待核验');
  dialog(true);await page.getByRole('button',{name:'预览论点版本'}).click();await summary('已追加保存。');
  assert.equal((await data(page.request.get(endpoint+'?market=stocks'))).conditions[0].assessment,null);
  await page.getByLabel('论点历史').selectOption('1');
  await page.getByText('从固定例子观察到变化',{exact:true}).waitFor();
  const calendarBytes=fs.readFileSync(calendarCache);
  const contextUrl=base+root+'/calendar-review';
  const publicScope=await page.request.get(contextUrl+'?market=crypto');assert.equal(publicScope.status(),400);
  const context=await page.request.get(contextUrl+'?account=desk-sim');
  assert.match(context.headers()['cache-control'],/private, no-store/);
  const contextData=await data(context);
  assert.equal(contextData.simulation.revision,0);assert.deepEqual(contextData.rows.map(row=>row.id).sort(),['desk-calendar-aapl','desk-planned-aapl']);
  assert.equal(contextData.rows.find(row=>row.id==='desk-calendar-aapl').phase,'past_unconfirmed');
  await page.getByText('自选与模拟持仓事件日历',{exact:true}).click();
  const accountField=page.getByLabel('模拟账户编号（可选）');
  await accountField.fill('not-found');
  await page.getByRole('button',{name:'读取日历关联'}).click();
  await page.getByText('指定模拟账本不可核验，持仓匹配未知。',{exact:true}).waitFor();
  await accountField.fill('desk-sim');
  await page.getByRole('button',{name:'读取日历关联'}).click();
  await page.getByText('模拟账本 desk-sim · v0',{exact:true}).waitFor();
  await page.getByText('AAPL 测试财报 · 自选',{exact:true}).waitFor();
  await page.getByText('计划时间已过，结果未确认',{exact:false}).waitFor();
  await page.setViewportSize({width:390,height:850});
  await page.getByRole('listitem').filter({hasText:'AAPL 测试财报'}).getByText('查看人工检查事项',{exact:true}).tap();
  await page.getByText('先核实是否发生及是否修订',{exact:true}).waitFor();
  await page.locator('#desk-brief summary').tap();
  const briefUrl=base+root+'/brief?market=stocks';
  assert.equal((await page.request.get(briefUrl+'&rows=x')).status(),400);
  assert.equal((await page.request.get(briefUrl+'&account=unknown')).status(),404);
  await page.locator('#brief-account').fill('desk-sim');
  const response=page.waitForResponse(r=>r.url().includes('/desk/brief?'));
  await page.locator('#brief-form button').tap();
  assert.match((await response).headers()['cache-control'],/private, no-store/);
  await page.locator('#brief-risk').getByText(/可用现金 1000/).waitFor();
  await page.locator('#brief-thesis').getByRole('link',{name:/论点复核示例/}).waitFor();
  const plots=page.locator('.brief-plots canvas');
  assert.equal(await plots.count(),2);
  for(const n of [4,6]){
   await page.getByLabel('联动图数').selectOption(String(n));assert.equal(await plots.count(),n);
  }
  await page.getByLabel('图 1 标的').selectOption('1');
  assert.equal(await page.getByLabel('图 2 标的').inputValue(),'0');
  await plots.first().tap({position:{x:12,y:25}});
  await page.getByLabel('联动日期').press('Home');
  assert.equal(await page.locator('.brief-plots strong').nth(1).textContent(),'当日无样本');
  await page.getByLabel('联动日期').press('End');
  assert.equal(await page.locator('.brief-plots strong').nth(1).textContent(),'104');
  await page.getByLabel('上移联动看盘').tap();
  assert.equal(await page.locator('#brief-cards>section').first().getAttribute('id'),'brief-charts');
  await page.locator('#brief-charts [data-focus]').tap();
  assert.equal(await page.locator('#brief-risk').isVisible(),false);
  await page.keyboard.press('Escape');assert.ok(await page.locator('#brief-risk').isVisible());
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});await page.getByLabel('主题').selectOption(theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' brief '+width);
   assert.ok(await plots.first().evaluate(canvas=>{
    const actual=canvas.getContext('2d').strokeStyle;
    const sample=document.createElement('canvas').getContext('2d');
    sample.strokeStyle=getComputedStyle(canvas).color;
    return actual===sample.strokeStyle;
   }),theme+' chart redraw');
   if(theme==='money'&&width===390)await page.locator('#brief-charts').screenshot({path:path.join(dir,'charts-390.png')});
  }
  for(const ext of ['HTML','JSON']){
   const receipt=page.waitForEvent('download');
   await page.getByRole('button',{name:'下载 '+ext,exact:true}).click();
   await (await receipt).saveAs(path.join(dir,'brief.'+ext.toLowerCase()));
  }
  const {contentHash,...body}=JSON.parse(fs.readFileSync(path.join(dir,'brief.json'),'utf8'));
  assert.equal(require('node:crypto').createHash('sha256').update(JSON.stringify(body)).digest('hex'),contentHash);
  const offline=await browser.newContext({offline:true}),reader=await offline.newPage();
  await reader.goto(require('node:url').pathToFileURL(path.join(dir,'brief.html')).href);
  assert.ok((await reader.locator('body').innerText()).includes(contentHash));await reader.pdf({path:path.join(dir,'brief.pdf'),format:'A4'});
  await offline.close();
  await page.locator('#brief-account').fill('');assert.equal(await plots.count(),0);
  await page.reload();
  await page.locator('#desk-brief summary').click();
  await page.locator('#brief-form button').click();
  await plots.first().waitFor();
  assert.equal(await page.locator('#brief-cards>section').first().getAttribute('id'),'brief-charts');
  await page.setViewportSize({width:390,height:850});
  await page.getByRole('button',{name:'快速研究',exact:true}).tap();
  await page.getByText('AAPL 下次财报',{exact:true}).waitFor();
  await page.locator('#desk-quick-filter').selectOption('moves');
  await page.locator('#desk-quick-results').getByText(instrument+' · +4.00%',{exact:true}).waitFor();
  const evidenceLink=page.locator('[data-quick-focus="evidence:'+instrument+'"]');
  assert.equal(new URL(await evidenceLink.getAttribute('href'),base).searchParams.get('snapshotId'),snapshotId);
  const chartLink=page.locator('[data-quick-focus="chart:'+instrument+'"]');
  await page.setViewportSize({width:390,height:520});
  await chartLink.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await chartLink.focus();
  const scroll=await page.evaluate(()=>scrollY);
  assert.ok(scroll>0,'back navigation must restore a non-zero saved position');
  // The destination workspace may independently refresh the live calendar.
  assert.deepEqual(fs.readFileSync(calendarCache),calendarBytes);
  await Promise.all([page.waitForURL(u=>u.pathname==='/'&&u.searchParams.get('instrument')===instrument),chartLink.press('Enter')]);
  await page.goBack();
  await page.waitForFunction(args=>document.activeElement?.dataset.quickFocus===args.focus&&Math.abs(scrollY-args.scroll)<=2,
   {focus:'chart:'+instrument,scroll});
  assert.equal(await page.locator('#desk-market').inputValue(),'stocks');
  assert.equal(await page.locator('#desk-quick-filter').inputValue(),'moves');
  await page.locator('#desk-market').selectOption('options');
  await page.getByText('目前没有足够证据判断全部自选异动。',{exact:true}).waitFor();
  assert.equal(await chartLink.count(),0);
  await page.locator('#desk-market').selectOption('stocks');await chartLink.waitFor();
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});await page.getByLabel('主题').selectOption(theme);
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+width);
   if(theme==='money'&&width===390)await page.screenshot({path:path.join(dir,'money-390.png'),fullPage:true});
  }
  const guest=await browser.newContext();await guest.request.post(base+'/api/auth/guest');
  assert.equal((await guest.request.get(base+root+'/daily?market=stocks')).status(),403);
  assert.equal((await guest.request.get(base+root+'/quick?market=stocks')).status(),403);
  assert.equal((await guest.request.get(briefUrl)).status(),403);
  assert.equal((await guest.request.get(contextUrl+'?account=desk-sim')).status(),403);
  assert.deepEqual(await data(page.request.get(base+'/api/paper/ledger')),before);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,isolated:true,appendOnly:true,preservedOldAssessments:true,revisionGraph:true,shanghaiDay:true,guestDenied:true,csrf:true,
    calendarContext:true,calendarUnchanged:true,quickChartBackFocus:true,quickSavedMove:true,threeThemes:true,widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{await browser?.close();if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}fs.closeSync(output);}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
