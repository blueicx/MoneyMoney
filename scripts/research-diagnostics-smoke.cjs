const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {createHash}=require('node:crypto'),{pathToFileURL}=require('node:url');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const repo=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'mm-research-diagnostics-'));
process.env.MONEYMONEY_DATA_DIR=data;
require('../tests/helpers/offline-drill-guard.cjs');
const username='research-diagnostics-fixture',password='isolated-diagnostics-fixture-95!';
async function seed(){
 const {dataLakeCatalog}=require('../dist/storage/data-lake'),{researchRepository}=require('../dist/features/research-repository');
 const {stateStore}=require('../dist/storage/sqlite-state');
 const {ResearchProjectStore}=require('../dist/features/research-projects');
 const {createEvidenceSnapshot}=require('../dist/features/decision-intelligence');
 const {decisionIntelligenceStore}=require('../dist/features/decision-intelligence-store');
 const {ReportScheduleStore}=require('../dist/features/report-schedules');
 const now=Date.now(),iso=ms=>new Date(ms).toISOString(),checkedAt=iso(now-60000);
 const samples=[
  ...Array.from({length:3},(_,i)=>({market:'stocks',sourceId:'shared-fixture',sourceName:'股票保存响应',checkedAt:iso(now-(i+1)*60000),outcome:'empty',latencyMs:40,capabilities:[],detail:'隔离空响应'})),
  {market:'crypto',sourceId:'shared-fixture',sourceName:'现货保存响应',checkedAt,outcome:'failed',latencyMs:null,capabilities:[],detail:'隔离超时'}];
 assert.equal(researchRepository.appendSourceHealthSamples(samples),4);
 dataLakeCatalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'});
 const partition=await dataLakeCatalog.stageBars({market:'stocks',dataset:'bars',instrument:'AAPL',timeframe:'1d',source:'isolated-columns',
  publishedAt:checkedAt,adjustment:'unadjusted',units:{price:'USD'},rows:[{timestamp:iso(now-120000),open:100,high:101,low:99,close:100,volume:100}]});
 const partitionPath=fs.realpathSync(partition.path);
 const rel=path.relative(fs.realpathSync(data),partitionPath);
 assert.ok(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel),'fixture must belong to isolated data');
 const source='CBOE Delayed Quotes',year=new Date(now).getUTCFullYear()+1;
 const option=dataLakeCatalog.saveOptionsChainSnapshot({market:'options',instrument:'option:cboe:AAPL',underlyingMarket:'stocks',source,
  fetchedAt:checkedAt,mode:'manual',snapshot:{market:'us_equity',source,asset:'AAPL',fetchedAt:checkedAt,spot:100,
   expiries:[{expiryMs:Date.UTC(year,11,18,21),rows:[{instrumentName:`AAPL${String(year).slice(-2)}1218P00100000`,strike:100,optionType:'put',bidPrice:3,askPrice:3.2}]}]}});
 const optionPath=fs.realpathSync(dataLakeCatalog.optionSnapshotRecord(option.id).path),optionRel=path.relative(fs.realpathSync(data),optionPath);
 assert.ok(optionRel&&!optionRel.startsWith('..')&&!path.isAbsolute(optionRel),'options fixture must belong to isolated data');
 fs.renameSync(optionPath,optionPath+'.isolated-unavailable');
 stateStore.appendAudit({id:'isolated-audit-entry',at:'2026-01-03T08:00:00.000Z',action:'research-collaboration-grant',
  detail:JSON.stringify({actor:'isolated-editor',projectId:'isolated-project-one',market:'stocks'})});
 const projects=new ResearchProjectStore(stateStore,()=>null);
 for(let i=0;i<26;i++)projects.create({market:i===0?'crypto':'stocks',title:'隔离分页项目 '+i,question:'保存的干预研究',
  hypothesis:i===0?'只有加密项目具有隔离假设证据':'隔离流程',counterEvidence:'未确认',acceptance:'分页无重复'});
 const reportEvidence=[1,2].map(i=>decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({
  id:'local-report-isolated-'+i,market:'stocks',instrument:'stock:us:AAPL',workspace:'stock-chart',source:{id:'local-report-fixture',name:'已保存隔离证据'},
  dataStatus:'historical',observedAt:checkedAt,fetchedAt:checkedAt,fields:{close:100+i}
 })));
 const reportProjects=new ResearchProjectStore(stateStore,ref=>{
  const entry=reportEvidence.find(e=>e.id===ref.id);
  return entry?{market:entry.market,instrument:entry.instrument,hash:entry.hash,updatedAt:entry.fetchedAt}:null;
 });
 let reportProject=reportProjects.create({market:'stocks',title:'本地报告隔离项目',question:'验证固定引用报告',hypothesis:'只读取保存内容',counterEvidence:'不接外部来源',acceptance:'HTML 与 JSON Hash 一致'});
 for(const evidence of reportEvidence)reportProject=reportProjects.link(reportProject.id,reportProject.version,{id:evidence.id,kind:'evidence'});
 const scheduler=new ReportScheduleStore(stateStore,path.join(data,'reports','schedules'),()=>{throw Error('seed must not render');});
 const scheduled=scheduler.create({projectId:reportProject.id,linkIds:reportProject.links.map(r=>r.linkId),cadence:'daily',timeOfDay:'00:00',requestId:'isolated-local-report-0001'});
 dataLakeCatalog.close();
 stateStore.close();
 return {scheduleId:scheduled.id,reportProjectId:reportProject.id};
}
async function main(){
 const {scheduleId,reportProjectId}=await seed();
 const probe=net.createServer();await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
 const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const base='http://127.0.0.1:'+port,env={...process.env};
 for(const name of Object.keys(env))if(/TOKEN|API_KEY|SECRET|TELEGRAM|WEBHOOK|PRIVATE_KEY/i.test(name))delete env[name];
 delete env.NODE_OPTIONS;
 Object.assign(env,{APP_HOST:'127.0.0.1',APP_PORT:String(port),MONEYMONEY_DATA_DIR:data,MONEYMONEY_LOGIN_USER:username,
  MONEYMONEY_LOGIN_PASS:password,MONEYMONEY_JWT_SECRET:'isolated-diagnostics-auth-0123456789abcdef',MONEYMONEY_DISABLE_GURU_REFRESH:'true',
  MONEYMONEY_DISABLE_HISTORY_CAPTURE:'true',MONEYMONEY_KLINE_STREAM_ENABLED:'false',AI_PAPER_TRADING_ENABLED:'false',
  TELEGRAM_POLLING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false'});
 const serverLog=fs.openSync(path.join(data,'server.log'),'a');
 const child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),path.join(repo,'dist/web/server.js')],
  {cwd:data,env,stdio:['ignore',serverLog,serverLog],windowsHide:true});let browser;
 try{
  let ready=false;
  for(let i=0;i<100;i++){
   if(child.exitCode!==null)throw Error('isolated service exited');
   try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.ok(ready);
  browser=await chromium.launch({channel:process.env.MONEYMONEY_SMOKE_BROWSER||'chrome'});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
  const login=await context.request.post(base+'/api/auth/login',{data:{username,password}});assert.equal(login.status(),200);
  const csrf=(await login.json()).csrfToken;
  assert.equal((await context.request.post(base+'/api/report-schedules/run-due')).status(),403);
  const run=await context.request.post(base+'/api/report-schedules/run-due',{headers:{'X-CSRF-Token':csrf}});
  assert.equal(run.status(),200,await run.text());
  assert.deepEqual((await run.json()).data.generated,[scheduleId]);
  const after=await context.request.post(base+'/api/report-schedules/run-due',{headers:{'X-CSRF-Token':csrf}});
  assert.equal(after.status(),200);assert.deepEqual((await after.json()).data.generated,[]);
  const folder=path.join(data,'reports','schedules',scheduleId),entries=fs.readdirSync(folder);assert.equal(entries.length,1);
  const published=path.join(folder,entries[0]),htmlFile=path.join(published,'report.html'),jsonFile=path.join(published,'report.json');
  const manifest=JSON.parse(fs.readFileSync(path.join(published,'manifest.json'),'utf8')),json=JSON.parse(fs.readFileSync(jsonFile,'utf8')),
   sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(manifest.schema,2);assert.equal(sha(htmlFile),manifest.htmlHash);assert.equal(sha(jsonFile),manifest.jsonHash);
  assert.match(fs.readFileSync(htmlFile,'utf8'),new RegExp(json.contentHash));
  const offline=await browser.newContext({offline:true});
  try{
   const reportPage=await offline.newPage();await reportPage.goto(pathToFileURL(htmlFile).href);
   await reportPage.getByRole('heading',{name:'本地报告隔离项目',exact:true}).waitFor();
   assert.equal(await reportPage.locator('script,link,[src],[href]').count(),0);
   await reportPage.pdf({path:path.join(data,'scheduled-local-report-print.pdf'),format:'A4',printBackground:true});
  }finally{await offline.close();}
  const page=await context.newPage(),requests=[],pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('request',r=>{if(/\/api\/(evidence-gaps|source-health\/dashboard|audit\/timeline)/.test(r.url()))requests.push(r.method());});
  await page.goto(base+'/?market=stocks&workspace=research-lab',{waitUntil:'domcontentloaded'});
  const panel=page.locator('[data-research-diagnostics]');await panel.locator(':scope > summary').click();
  assert.equal(requests.length,0,'opening diagnostics does not load anything automatically');
  const load=panel.locator('button[type=submit]');await load.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await load.tap();
  const gapResponse=await context.request.get(base+'/api/evidence-gaps');
  assert.equal(gapResponse.status(),200,await gapResponse.text());
  const gaps=(await gapResponse.json()).rows;
  const stockGap=gaps.find(row=>row.market==='stocks'&&row.instrument==='AAPL');
  assert.equal(stockGap?.coverage,'unknown');
  assert.match(stockGap.reason,/未核验文件当前是否可读/);
  assert.equal(gaps.find(row=>row.market==='options'&&row.instrument==='option:cboe:AAPL')?.coverage,'unavailable');
  await panel.getByText('股票 · AAPL · 未知',{exact:true}).waitFor();
  const csv=panel.locator('[data-diagnostic-csv]'),href=await csv.getAttribute('href');
  assert.equal(href,'/api/evidence-gaps?market=stocks&format=csv');
  const file=await context.request.get(base+href);assert.equal(file.status(),200);assert.match(await file.text(),/AAPL/);
  await panel.locator('[name=scope]').selectOption('all');await load.click();
  await panel.getByText('期权 · option:cboe:AAPL · 不可用',{exact:true}).waitFor();
  await panel.locator('[name=kind]').selectOption('health');await panel.locator('[name=scope]').selectOption('all');await load.click();
  const detail=panel.locator('details').filter({hasText:'股票保存响应'});
  await detail.locator('summary').click();await panel.getByText(/响应成功率 100.0% · 响应中有数据 0.0%/).waitFor();
  await panel.locator('summary').filter({hasText:'现货保存响应'}).waitFor();
  assert.deepEqual(requests,['GET','GET','GET']);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),theme+' '+width+' diagnostics fit');
  }
  await page.setViewportSize({width:390,height:844});await detail.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.screenshot({path:path.join(data,'source-health-money-390.png')});
  await panel.locator('[name=kind]').selectOption('audit');
  await panel.locator('[name=category]').selectOption('research');
  for(const [name,value] of Object.entries({actor:'isolated-editor',projectId:'isolated-project-one',from:'2026-01-03',to:'2026-01-03'}))
   await panel.locator(`[name=${name}]`).fill(value);
  await load.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await load.tap();
  const audit=panel.locator('details > summary').filter({hasText:'research-collaboration-grant'});
  await audit.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await audit.tap();
  await panel.getByText(/操作身份 isolated-editor · 项目 isolated-project-one/).waitFor();
  const auditCsv=await csv.getAttribute('href');
  assert.match(auditCsv,/actor=isolated-editor/);
  assert.match(await context.request.get(base+auditCsv).then(r=>r.text()),/isolated-audit-entry/);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),theme+' '+width+' audit fits');
  }
  await page.setViewportSize({width:390,height:844});await audit.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.screenshot({path:path.join(data,'audit-money-390.png')});
  assert.deepEqual(requests,['GET','GET','GET','GET']);
  await panel.locator(':scope > summary').click();
  const search=page.locator('[data-saved-workspace-search]');await search.locator(':scope > summary').click();
  await search.locator('[name=q]').fill('隔离分页项目');
  await search.locator('[name=type]').selectOption('project');
  const searchLoad=search.locator('button[type=submit]');
  await searchLoad.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await searchLoad.tap();
  await search.getByRole('status').filter({hasText:'已显示 25 条，共 26 条匹配'}).waitFor();
  const next=search.locator('[data-search-more]');
  await next.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await next.tap();
  await search.getByRole('status').filter({hasText:'已显示 26 条，共 26 条匹配'}).waitFor();
  const ids=await search.locator('[data-diagnostic-result] code').allTextContents();
  assert.equal(new Set(ids).size,26);
  const stale=await context.request.get(base+'/api/workspace/search?'+new URLSearchParams({q:'隔离分页项目',offset:'25',indexDigest:'0'.repeat(64)}));
  assert.equal(stale.status(),409);assert.match((await stale.json()).reason,/保存记录已变化/);
  await search.locator('[name=q]').fill('隔离假设证据');await searchLoad.click();
  const cryptoProject=search.locator('details').filter({hasText:'虚拟币 · 研究项目 · 隔离分页项目 0'});
  await cryptoProject.locator('summary').click();
  assert.match(await cryptoProject.innerText(),/隔离假设证据/);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await search.evaluate(el=>el.scrollWidth<=el.clientWidth+1),theme+' '+width+' search fits');
  }
  await page.setViewportSize({width:390,height:844});await cryptoProject.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.screenshot({path:path.join(data,'workspace-search-money-390.png')});
  await cryptoProject.getByRole('button',{name:'打开项目'}).click();
  await page.locator('#market-workspace-shell[data-market-scope="crypto"]').waitFor();
  await page.locator('[data-project-detail]').getByRole('heading',{name:'隔离分页项目 0 · v1'}).waitFor();
  await page.evaluate(async projectId=>{
   window.setMarketScope('stocks',{openTab:false});window.openWorkspace('research-lab');
   await window.MoneyWorkspaceModules.ensure('research');
   await window.MoneyResearchProjects.open({id:projectId,market:'stocks'});
  },reportProjectId);
  const plans=page.locator('[data-local-report-plans]');await plans.locator(':scope > summary').click();
  const listPlans=()=>context.request.get(base+'/api/report-schedules?'+new URLSearchParams({projectId:reportProjectId,market:'stocks'})).then(r=>r.json()).then(x=>x.data);
  const seedRecords=await listPlans();assert.equal(seedRecords.length,1);
  await plans.locator('[data-report-list]').click();
  const htmlDownload=plans.getByRole('link',{name:'下载已核对报告 HTML'}),jsonDownload=plans.getByRole('link',{name:'下载已核对报告 JSON'});
  await htmlDownload.waitFor();await jsonDownload.waitFor();
  const archiveHref=await htmlDownload.getAttribute('href'),archiveJsonHref=await jsonDownload.getAttribute('href');
  const archive=await context.request.get(base+archiveHref);
  assert.equal(archive.status(),200);assert.equal(archive.headers()['cache-control'],'private, no-store');
  assert.equal(archive.headers()['x-artifact-hash'],manifest.htmlHash);
  assert.deepEqual(await archive.body(),fs.readFileSync(htmlFile));
  const archiveJson=await context.request.get(base+archiveJsonHref);
  assert.equal(archiveJson.status(),200);assert.equal(archiveJson.headers()['x-artifact-hash'],manifest.jsonHash);
  assert.deepEqual(await archiveJson.body(),fs.readFileSync(jsonFile));
  const otherMarket=new URL(archiveHref,base);otherMarket.searchParams.set('market','crypto');
  assert.equal((await context.request.get(otherMarket.href)).status(),404);
  await htmlDownload.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const [reportDownload]=await Promise.all([page.waitForEvent('download'),htmlDownload.tap()]);
  await reportDownload.saveAs(path.join(data,'scheduled-report-download.html'));
  assert.deepEqual(fs.readFileSync(path.join(data,'scheduled-report-download.html')),fs.readFileSync(htmlFile));
  const currentCsrf=(await context.cookies(base)).find(cookie=>cookie.name==='mm_csrf')?.value;
  assert.ok(currentCsrf,'the browser holds the current CSRF cookie after session refresh');
  assert.equal((await context.request.post(base+'/api/report-schedules',{headers:{'X-CSRF-Token':decodeURIComponent(currentCsrf)},data:{}})).status(),428);
  assert.equal((await context.request.post(base+'/api/report-schedules/preview',{data:{}})).status(),403);
  const editor=plans.locator('[data-report-editor]');await editor.locator('summary').click();
  await editor.locator('[name=cadence]').selectOption('weekly');await editor.locator('[name=timeOfDay]').fill('23:59');
  const reportInputs=await editor.locator('[name=linkIds]').all();
  assert.equal(reportInputs.length,2,'the open project shares both fixed references with its report planner');
  for(const input of reportInputs)await input.check();
  await editor.locator('button[type=submit]').click();
  let confirm=plans.locator('[data-report-confirm]');
  try{await confirm.waitFor({timeout:10000});}
  catch(error){
   await page.screenshot({path:path.join(data,'report-plan-failed-preview.png')});
   throw Error('report preview: '+await plans.locator('[role=status]').innerText()+'; '+pageErrors.join('; ')+'; '+error.message);
  }
  assert.equal((await listPlans()).length,1);
  page.once('dialog',dialog=>dialog.dismiss());await confirm.click();assert.equal((await listPlans()).length,1);
  page.once('dialog',dialog=>dialog.accept());await confirm.click();
  await plans.getByText('找到 2 个保存的计划。',{exact:true}).waitFor();
  const created=(await listPlans()).find(record=>record.id!==scheduleId);assert.equal(created.version,1);
  const recordRow=plans.locator('article').filter({hasText:'每周一 23:59'});
  await recordRow.getByRole('button',{name:'预览暂停'}).click();
  confirm=plans.getByRole('button',{name:'确认暂停'});page.once('dialog',dialog=>dialog.accept());await confirm.click();
  await recordRow.getByText('每周一 23:59 · 已暂停',{exact:true}).waitFor();
  assert.equal((await listPlans()).find(row=>row.id===created.id).version,2);
  await recordRow.getByRole('button',{name:'修改',exact:true}).click();
  await editor.locator('[name=timeOfDay]').fill('23:58');await editor.locator('button[type=submit]').click();
  page.once('dialog',dialog=>dialog.accept());await plans.getByRole('button',{name:'确认修改'}).click();
  const modified=plans.locator('article').filter({hasText:'每周一 23:58'});
  await modified.getByText('每周一 23:58 · 已暂停',{exact:true}).waitFor();
  await modified.getByRole('button',{name:'预览恢复'}).click();
  page.once('dialog',dialog=>dialog.accept());await plans.getByRole('button',{name:'确认恢复'}).click();
  await modified.getByText('每周一 23:58 · 已启用',{exact:true}).waitFor();
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await plans.evaluate(el=>el.scrollWidth<=el.clientWidth+1),theme+' '+width+' report plans fit');
  }
  await page.setViewportSize({width:390,height:844});
  const removal=modified.getByRole('button',{name:'预览移除'});await removal.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await removal.tap();
  confirm=plans.getByRole('button',{name:'确认移除'});await confirm.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.screenshot({path:path.join(data,'report-plan-money-390.png')});
  page.once('dialog',dialog=>dialog.accept());await confirm.tap();
  await plans.getByText('找到 1 个保存的计划。',{exact:true}).waitFor();
  assert.deepEqual((await listPlans()).map(row=>row.id),[scheduleId]);
  assert.equal(fs.existsSync(htmlFile),true,'removing a schedule preserves published artifacts');
  const findReport=()=>context.request.get(base+'/api/workspace/search?'+new URLSearchParams({q:'只读取保存内容',types:'report'})).then(r=>r.json());
  const indexed=await findReport();
  assert.equal(indexed.success,true);assert.equal(indexed.total,1);
  assert.equal(indexed.hits[0].projectId,reportProjectId);
  assert.match(indexed.hits[0].snippet,/只读取保存内容/);
  fs.appendFileSync(jsonFile,'\n');
  const altered=await findReport();
  assert.equal(altered.total,0,'an audit entry alone cannot preserve stale report body search results');
  assert.notEqual(altered.indexDigest,indexed.indexDigest);
  const guest=await browser.newContext();try{
   assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
   assert.equal((await guest.request.get(base+href)).status(),403);
   assert.equal((await guest.request.get(base+'/api/source-health/dashboard?windowDays=7')).status(),403);
   assert.equal((await guest.request.get(base+auditCsv)).status(),403);
   assert.equal((await guest.request.get(base+'/api/workspace/search?q=fixture')).status(),403);
   assert.equal((await guest.request.get(base+'/api/report-schedules/'+scheduleId)).status(),403);
   assert.equal((await guest.request.post(base+'/api/report-schedules/preview',{data:{}})).status(),403);
   assert.equal((await guest.request.get(base+archiveHref)).status(),403);
  }finally{await guest.close();}
  console.log(JSON.stringify({status:'passed',artifacts:data}));
 }finally{if(browser)await browser.close();child.kill('SIGTERM');fs.closeSync(serverLog);}
}
main().catch(error=>{console.error(error.message,'artifacts: '+data);process.exitCode=1;});
