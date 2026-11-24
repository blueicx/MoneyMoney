const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-offline-workpack-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
const routes='/api/research/offline-workpack', market='stocks', pass='fixture-only-workpack-password', notePass='fixture-only-annotation-password';
const iso=value=>new Date(value).toISOString();
async function fixtures(){
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake'),{stateStore}=require('../dist/storage/sqlite-state');
 const {ResearchProjectStore}=require('../dist/features/research-projects');
 const {createEvidenceSnapshot,verifyEvidenceSnapshotHash}=require('../dist/features/decision-intelligence');
 const {decisionIntelligenceStore}=require('../dist/features/decision-intelligence-store');
 const {createProjectReferenceResolver}=require('../dist/features/research-project-references');
 const instrument=catalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'}).id;
 const day=86400000,start=Date.UTC(2026,0,1),publishedAt=iso(start+8*day),source='archive fixture';
 const bars=Array.from({length:7},(_,i)=>({timestamp:iso(start+i*day),open:104+i,high:105+i,low:103+i,close:104+i,volume:1000+i,publishedAt}));
 await catalog.stageBars({market,dataset:'bars',instrument:'AAPL',timeframe:'1d',source,publishedAt,rows:bars,units:{price:'USD'}});
 const {snapshot}=await catalog.queryBarsAsOf({market,instrument:'AAPL',timeframe:'1d',asOf:iso(start+9*day)});
 assert.ok(catalog.readWorkflowSnapshot(market,snapshot.id));
 const events=[0,1,2].map(i=>decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({market,instrument,workspace:'event-intelligence',
  dataStatus:'historical',source:{id:'fixture-'+i,name:source},observedAt:iso(start+i),fetchedAt:iso(start+i),fields:{stage:i,tag:i===2?'must not leak':'explicit snapshot'}})));
 const resolve=createProjectReferenceResolver({evidence:id=>decisionIntelligenceStore.getEvidence(id),verifyEvidence:verifyEvidenceSnapshotHash,
  partition:()=>null,experiment:()=>null,decision:()=>null,signal:()=>null});
 const store=new ResearchProjectStore(stateStore,resolve);
 let project=store.create({market,title:'离线核对示例',question:'离线可读？',hypothesis:'固定假设内容',counterEvidence:'来源修订',acceptance:'导回审阅批注'});
 for(const row of events)project=store.link(project.id,project.version,{kind:'evidence',id:row.id});
 stateStore.close();catalog.close();
 return {project,snapshot,events};
}
async function port(){
 const server=net.createServer();
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const selected=server.address().port;await new Promise(resolve=>server.close(resolve));return selected;
}
async function main(){
 let browser, child, page, offlinePage;
 const output=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  const {project,snapshot,events}=await fixtures(), appPort=await port(), base='http://127.0.0.1:'+appPort;
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(appPort),MONEYMONEY_LOGIN_USER:'workpack-fixture',
   MONEYMONEY_LOGIN_PASS:'workpack-isolated-only',MONEYMONEY_JWT_SECRET:'workpack-test-jwt-key-fixture-2026',
   AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',MONEYMONEY_KLINE_STREAM_ENABLED:'false'};
  for(const name of Object.keys(env))if(/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(name))env[name]='';
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),'dist/web/server.js'],{cwd:repo,env,stdio:['ignore',output,output]});
  let ready=false;
  for(let attempt=0;attempt<100;attempt++){
   if(child.exitCode!==null)throw Error('Isolated service exited '+child.exitCode);
   try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,180));
  }
  assert.ok(ready,'isolated server readiness');
  browser=await chromium.launch({channel:'chrome',headless:true});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  page=await ctx.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/research-offline-workpack');await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);
  await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/research-offline-workpack'),page.locator('#submitBtn').click()]);
  const data=async response=>{const r=await response,raw=await r.text();assert.ok(r.ok(),r.status()+' '+raw);return JSON.parse(raw).data;};
  const account=await data(page.request.get(base+'/api/auth/status')), headers={'X-CSRF-Token':account.csrfToken};
  const projectApi='/api/research/projects/'+project.id;
  const before=await data(page.request.get(base+'/api/paper/ledger'));
  await page.getByLabel('研究项目').selectOption(project.id);
  const choice=await data(page.request.get(base+routes+'/choices?market=stocks&projectId='+project.id));
  assert.equal(choice.reportLinks.length,3);
  assert.equal((await page.request.get(base+routes+'/choices?market=crypto&projectId='+project.id)).status(),404);
  assert.equal((await page.request.post(base+routes+'/prepare',{data:{}})).status(),403);
  await page.locator('input[name="evidence"][value="'+project.links[0].linkId+'"]').check();
  await page.locator('input[name="snapshots"][value="'+snapshot.id+'"]').check();
  await page.locator('input[name="charts"][value="'+snapshot.id+'"]').check();
  for(const ref of project.links.slice(0,2))await page.locator('input[name="reportLinks"][value="'+ref.linkId+'"]').check();
  const names={pack:path.join(dir,'example.mmworkpack'),reader:path.join(dir,'reader.html'),notes:path.join(dir,'notes.mmnotes')};
  const download=async(p,button,file)=>{const [d]=await Promise.all([p.waitForEvent('download'),button.click()]);await d.saveAs(file);};
  await page.getByLabel('工作包口令（至少 12 个字节）').fill(pass);
  const request=page.waitForRequest(r=>r.url().endsWith(routes+'/prepare'));
  await download(page,page.getByRole('button',{name:'加密并下载工作包'}),names.pack);
  assert.doesNotMatch((await request).postData(),new RegExp(pass));
  assert.doesNotMatch(fs.readFileSync(names.pack,'utf8'),/固定假设内容|explicit snapshot|must not leak/);
  await download(page,page.getByRole('button',{name:'下载离线阅读器'}),names.reader);
  const offline=await browser.newContext({offline:true,hasTouch:true,viewport:{width:390,height:850},acceptDownloads:true,serviceWorkers:'block'});
  offlinePage=await offline.newPage();offlinePage.on('pageerror',error=>errors.push(error.message));
  await offlinePage.goto(pathToFileURL(names.reader).href);
  await offlinePage.getByLabel('研究工作包',{exact:true}).setInputFiles(names.pack);
  await offlinePage.getByLabel('工作包口令',{exact:true}).fill('a different test password');
  await offlinePage.getByRole('button',{name:'解锁阅读'}).click();
  await offlinePage.getByRole('status').getByText(/口令错误或内容被篡改/).waitFor();
  await offlinePage.getByLabel('工作包口令',{exact:true}).fill(pass);
  await offlinePage.getByRole('button',{name:'解锁阅读'}).tap();
  await offlinePage.getByRole('heading',{name:'工作包清单'}).waitFor();
  assert.equal(await offlinePage.getByRole('img',{name:'已保存收盘价静态折线'}).count(),1);
  const contents=await offlinePage.locator('#documents').innerText();
  assert.match(contents,/固定假设内容|冻结复盘/);assert.doesNotMatch(contents,new RegExp(events[2].id));
  assert.ok(await offlinePage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'offline narrow layout');
  await offlinePage.getByLabel('批注对象').selectOption('chart-1');
  await offlinePage.getByLabel('新增批注').fill('请复核这组闭市数据 <标记>');
  await offlinePage.getByRole('button',{name:'加入返还清单'}).tap();
  await offlinePage.getByLabel('返还文件口令（至少 12 个字节）').fill(notePass);
  await download(offlinePage,offlinePage.getByRole('button',{name:'下载加密批注'}),names.notes);
  assert.doesNotMatch(fs.readFileSync(names.notes,'utf8'),/请复核/);
  await offlinePage.screenshot({path:path.join(dir,'offline-reader-mobile.png'),fullPage:true});
  await offlinePage.pdf({path:path.join(dir,'offline-reader-a4.pdf'),format:'A4',printBackground:true});

  // Revise the project after export by appending an existing pinned conclusion.
  await data(page.request.post(base+projectApi+'/conclusions',{headers,data:{market,version:project.version,text:'在线新增结论',linkIds:project.links.slice(0,2).map(r=>r.linkId)}}));
  await page.getByLabel('加密批注文件').setInputFiles(names.notes);
  await page.getByLabel('批注文件口令').fill(notePass);
  const noteRequest=page.waitForRequest(r=>r.url().endsWith(routes+'/import/preview'));
  await page.getByRole('button',{name:'解密并预览导入'}).click();
  assert.doesNotMatch((await noteRequest).postData(),new RegExp(notePass));
  await page.getByText(/在线项目已修订/).waitFor();
  const inbox=base+routes+'/inbox?market=stocks&projectId='+project.id;
  assert.deepEqual(await data(page.request.get(inbox)),[]);
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'确认冲突并追加'}).click();
  await page.getByRole('status').getByText('已取消，尚未导入。',{exact:true}).waitFor();
  assert.deepEqual(await data(page.request.get(inbox)),[]);
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'确认冲突并追加'}).click();
  await page.getByRole('status').getByText(/已追加 1 条批注/).waitFor();
  const [reviewed]=await data(page.request.get(inbox));
  assert.equal(reviewed.projectVersion,project.version);
  assert.equal(reviewed.annotations[0].entryId,'chart-1');
  assert.deepEqual((await data(page.request.get(base+projectApi+'?market=stocks'))).conclusions.map(row=>row.text),['在线新增结论']);
  assert.deepEqual(await data(page.request.get(base+'/api/paper/ledger')),before);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});
   await page.getByLabel('主题').selectOption(theme);
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+width);
   if(theme==='money'&&width===390)await page.screenshot({path:path.join(dir,'online-money-390.png'),fullPage:true});
  }
  const guest=await browser.newContext();await guest.request.post(base+'/api/auth/guest');
  assert.equal((await guest.request.get(inbox)).status(),403);
  assert.equal((await guest.request.get(base+routes+'/reader')).status(),403);
  assert.equal((await guest.request.post(base+routes+'/import/preview',{data:{}})).status(),403);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,isolated:true,offline:true,charts:true,print:true,wrongPassword:true,conflict:true,appendOnly:true,
   themes:['light','dark','money'],widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'online-failure.png')}).catch(()=>{});await offlinePage?.screenshot({path:path.join(dir,'offline-failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{await browser?.close();if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}fs.closeSync(output);}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
