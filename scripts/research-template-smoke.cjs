const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const repo=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'mm-research-template-'));
const username='isolated-template-owner',password='local-template-fixture-only-93!';
async function main(){
 const probe=net.createServer();
 await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
 const port=probe.address().port;
 await new Promise(resolve=>probe.close(resolve));
 const base='http://127.0.0.1:'+port,runEnv={...process.env};
 for(const name of Object.keys(runEnv))if(/KEY|TOKEN|SECRET|TELEGRAM|WEBHOOK/i.test(name))delete runEnv[name];
 delete runEnv.NODE_OPTIONS;
 Object.assign(runEnv,{APP_HOST:'127.0.0.1',APP_PORT:String(port),MONEYMONEY_DATA_DIR:data,MONEYMONEY_LOGIN_USER:username,
  MONEYMONEY_LOGIN_PASS:password,MONEYMONEY_JWT_SECRET:'fixture-template-jwt-only-0123456789abcdef',
  MONEYMONEY_DISABLE_GURU_REFRESH:'true',MONEYMONEY_DISABLE_HISTORY_CAPTURE:'true',MONEYMONEY_KLINE_STREAM_ENABLED:'false',
  AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false'});
 const log=fs.openSync(path.join(data,'server.log'),'a');let child,browser;
 try{
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),path.join(repo,'dist/web/server.js')],
   {cwd:data,env:runEnv,stdio:['ignore',log,log],windowsHide:true});
  let healthy=false;
  for(let i=0;i<100;i++){
   if(child.exitCode!==null)throw Error('isolated app exited');
   try{if((await fetch(base+'/api/health/live')).ok){healthy=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,150));
  }
  assert.ok(healthy);
  browser=await chromium.launch({channel:process.env.MONEYMONEY_SMOKE_BROWSER||'chrome'});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
  assert.equal((await context.request.post(base+'/api/auth/login',{data:{username,password}})).status(),200);
  const page=await context.newPage(),seen=[];page.on('request',row=>{if(row.url().includes('/api/research/templates')||row.method()==='POST'&&row.url().endsWith('/api/research/projects'))seen.push({url:row.url(),method:row.method()});});
  await page.goto(base+'/?market=stocks&workspace=research-lab',{waitUntil:'domcontentloaded'});
  const root=page.locator('[data-research-projects]');
  await root.locator(':scope > summary').click();
  const form=root.locator('[data-project-create]');await form.locator('..').locator(':scope > summary').click();
  const wiz=form.locator('[data-project-template-wizard]');await wiz.locator(':scope > summary').click();
  assert.equal(seen.length,0,'opening the project form does not fetch optional data');
  await wiz.locator('[data-project-template-load]').tap();
  const menu=wiz.locator('[data-project-template-select]');
  await menu.locator('option[value="event-study@1"]').waitFor({state:'attached'});await menu.selectOption('event-study@1');
  assert.match(await wiz.locator('[data-project-template-checklist]').innerText(),/事件定义.*待补/);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await wiz.evaluate(el=>{
    const box=el.getBoundingClientRect();
    return el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll('select,[data-project-template-ack-label]')].every(node=>{
     const r=node.getBoundingClientRect();return r.left>=box.left-1&&r.right<=Math.min(innerWidth,box.right)+1&&r.height>0;
    });
   }),theme+' '+width+' template layout');
  }
  await page.setViewportSize({width:390,height:844});
  for(const name of ['title','question','hypothesis','counterEvidence','acceptance'])await form.locator('[name='+name+']').fill('模板烟雾检查 '+name);
  await form.locator('[data-project-save]').click();
  assert.match(await wiz.locator('[data-project-template-status]').innerText(),/待补/);
  assert.equal(seen.filter(row=>row.method==='POST').length,0);
  const ack=wiz.locator('[data-project-template-ack]');await ack.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await ack.tap();
  const [created]=await Promise.all([page.waitForResponse(res=>res.request().method()==='POST'&&res.url().endsWith('/api/research/projects')),form.locator('[data-project-save]').tap()]);
  assert.equal(created.status(),200,await created.text());
  const saved=(await created.json()).data;
  assert.equal(saved.templateRef,'event-study@1');
  assert.equal(saved.links.length,0,'the checklist does not fabricate any references');
  const pinned=root.locator('[data-project-template-pinned]');await pinned.locator('[data-project-template-read]').click();
  await pinned.getByText(/公告时间.*需核对/).waitFor();
  assert.ok(seen.some(row=>row.url.endsWith('/event-study%401')));
  await pinned.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await page.screenshot({path:path.join(data,'template-pinned-390.png')});
  const guest=await browser.newContext();try{
   assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
   assert.equal((await guest.request.get(base+'/api/research/templates?market=stocks')).status(),403);
   assert.equal((await guest.request.get(base+'/api/research/projects/'+saved.id+'?market=stocks')).status(),403);
  }finally{await guest.close();}
  console.log(JSON.stringify({status:'passed',artifacts:data,projectId:saved.id,templateRef:saved.templateRef}));
 }finally{
  if(browser)await browser.close();
  if(child)child.kill('SIGTERM');
  fs.closeSync(log);
 }
}
main().catch(error=>{console.error(error.message,'artifacts: '+data);process.exitCode=1;});
