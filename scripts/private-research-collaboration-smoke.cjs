const assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawn}=require('node:child_process'), {createHash}=require('node:crypto'), {pathToFileURL}=require('node:url'), {chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-private-research-')), root=path.resolve(__dirname,'..');
const base='http://127.0.0.1:3228', adminPath='/api/research/collaboration', memberPath='/api/private-research';
const ownerName='fixture-owner', ownerPass='local-only-isolated-owner', memberPass='local-only-isolated-collaborator';
const blocked=/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/;
const pause=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));

async function main(){
 let child,browser,admin,member;
 const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:'3228',MONEYMONEY_DATA_DIR:dir,
  MONEYMONEY_LOGIN_USER:ownerName,MONEYMONEY_LOGIN_PASS:ownerPass,MONEYMONEY_JWT_SECRET:'local-only-isolated-jwt-fixture-2026',
  AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',MONEYMONEY_KLINE_STREAM_ENABLED:'false'};
 for(const key of Object.keys(env))if(blocked.test(key))env[key]='';
 const out=fs.openSync(path.join(dir,'server.log'),'a');
 const start=async()=>{
  child=spawn(process.execPath,['--require',path.join(root,'tests/helpers/offline-drill-guard.cjs'),'dist/web/server.js'],{cwd:root,env,stdio:['ignore',out,out]});
  for(let i=0;i<100;i++){
   if(child.exitCode!==null)throw Error('隔离服务过早结束，退出码 '+child.exitCode);
   try{if((await fetch(base+'/api/health/live')).ok)return;}catch{}
   await pause(200);
  }
  throw Error('隔离服务未就绪');
 };
 const stop=async()=>{if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}};
 const get=(ctx,url)=>ctx.request.get(base+url);
 const data=async(responsePromise)=>{
  const r=await responsePromise,text=await r.text();
  assert.ok(r.ok(),r.status()+' '+text);return JSON.parse(text).data;
 };
 const pageFor=async()=>{
  const ctx=await browser.newContext({viewport:{width:1440,height:950},hasTouch:true,acceptDownloads:true,serviceWorkers:'block'});
  await ctx.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  return ctx.newPage();
 };
 const expectStatus=async(page,text)=>page.getByRole('status').getByText(text,{exact:true}).waitFor();
 const dialog=(page,agree)=>page.once('dialog',d=>agree?d.accept():d.dismiss());
 const loginMember=async(page,name)=>{
  await page.goto(base+'/private-research');
  await page.getByLabel('协作用户名').fill(name);
  await page.getByLabel('口令',{exact:true}).fill(memberPass);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByRole('heading',{name:'已授权项目'}).waitFor();
 };
 try{
  await start();
  browser=await chromium.launch({channel:'chrome',headless:true});
  admin=await pageFor();const errors=[];
  admin.on('pageerror',error=>errors.push(error.message));
  await admin.goto(base+'/login?next=%2Fresearch-collaboration-admin');
  await admin.locator('#username').fill(ownerName);await admin.locator('#password').fill(ownerPass);
  await Promise.all([admin.waitForURL(u=>u.pathname==='/research-collaboration-admin'),admin.locator('#submitBtn').click()]);
  await admin.getByRole('heading',{name:'协作账号',exact:true}).waitFor();
  const session=await data(get(admin,'/api/auth/status')), headers={'X-CSRF-Token':session.csrfToken};
  const beforeLedger=await data(get(admin,'/api/paper/ledger'));
  const saveProject=title=>data(admin.request.post(base+'/api/research/projects',{headers,data:{
   market:'stocks',title,question:'Comparative research?',hypothesis:'Original hypothesis',counterEvidence:'Opposite sample',acceptance:'Frozen sample',
  }}));
  const p=await saveProject('研究协作示例'), hidden=await saveProject('管理员旧私人项目');
  await admin.reload();
  for(const [position,user]of ['reviewer-a','reviewer-b'].entries()){
   await admin.getByLabel('新账号名称').fill(user);
   await admin.getByLabel('初始口令',{exact:false}).fill(memberPass);
   if(position===0){
    dialog(admin,false);await admin.getByRole('button',{name:'预览创建'}).click();await expectStatus(admin,'已取消，未保存。');
    assert.equal((await data(get(admin,adminPath+'/accounts'))).accounts.length,0);
   }
   dialog(admin,true);await admin.getByRole('button',{name:'预览创建'}).click();await expectStatus(admin,'已保存。');
  }
  const accounts=(await data(get(admin,adminPath+'/accounts'))).accounts;
  assert.equal(accounts.length,2);
  const [a,b]=accounts;
  await admin.getByRole('button',{name:p.title,exact:true}).click();
  assert.equal((await admin.request.post(base+adminPath+'/grants/preview',{data:{command:{kind:'grant'}}})).status(),403);
  const grant=async(account,level)=>{
   await admin.getByLabel('协作账号',{exact:true}).selectOption(account.id);
   await admin.getByLabel('权限级别').selectOption(level);
   dialog(admin,true);await admin.getByRole('button',{name:'预览授权'}).click();await expectStatus(admin,'已保存。');
  };
  await grant(a,'edit');
  member=await pageFor();member.on('pageerror',error=>errors.push(error.message));
  await loginMember(member,a.username);
  const aSession=await data(get(member,memberPath+'/session'));
  assert.doesNotMatch(JSON.stringify(aSession),/scrypt|digest|salt/);
  assert.equal((await get(member,adminPath+'/accounts')).status(),401);
  assert.equal((await get(member,'/api/research/projects/'+p.id+'?market=stocks')).status(),401);
  assert.equal((await get(member,memberPath+'/projects/'+hidden.id)).status(),404);
  assert.equal((await member.request.post(base+memberPath+'/preview',{data:{command:{kind:'edit'}}})).status(),403);
  const isolated=await pageFor();await loginMember(isolated,b.username);
  assert.deepEqual(await data(get(isolated,memberPath+'/projects')),[]);
  const unknown=await get(isolated,memberPath+'/projects/project_00000000-0000-0000-0000-000000000000');
  const denied=await get(isolated,memberPath+'/projects/'+p.id);
  assert.equal(denied.status(),404);assert.equal((await denied.json()).reason,(await unknown.json()).reason);
  const routes=memberPath+'/projects/'+p.id;
  const note='<script>fixture-only</script> Reviewer note';
  await member.getByRole('button',{name:p.title,exact:true}).click();
  await member.getByLabel('新增评论').fill(note);
  dialog(member,true);await member.getByRole('button',{name:'预览评论'}).click();await expectStatus(member,'已保存。');
  await member.getByLabel('编辑假设').fill('Hypothesis after review');
  dialog(member,true);await member.getByRole('button',{name:'预览修订'}).click();await expectStatus(member,'已保存。');
  const revision=await data(get(member,routes));assert.equal(revision.hypothesis,'Hypothesis after review');
  assert.equal(revision.comments[0].actor,null);
  assert.equal((await data(get(admin,'/api/research/projects/'+p.id+'?market=stocks'))).hypothesis,'Hypothesis after review');
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await member.setViewportSize({width,height:850});await member.getByLabel('主题').selectOption(theme);
   assert.equal(await member.evaluate(()=>document.documentElement.dataset.theme),theme);
   assert.ok(await member.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   if(theme==='money'&&width===390)await member.screenshot({path:path.join(dir,'member-money-390.png'),fullPage:true});
  }
  await admin.screenshot({path:path.join(dir,'admin-desktop.png'),fullPage:true});
  await member.setViewportSize({width:390,height:850});
  const reportPaths={html:path.join(dir,'private-project.html'),json:path.join(dir,'private-project.json')};
  for(const format of ['html','json']){
   const [download]=await Promise.all([member.waitForEvent('download'),member.getByRole('button',{name:'下载 '+format.toUpperCase()}).tap()]);
   await download.saveAs(reportPaths[format]);
  }
  const exported=JSON.parse(fs.readFileSync(reportPaths.json,'utf8')), html=fs.readFileSync(reportPaths.html,'utf8');
  assert.equal(exported.contentHash,createHash('sha256').update(JSON.stringify(exported.project)).digest('hex'));
  assert.match(html,new RegExp(exported.contentHash));assert.ok(!html.includes('<script>'));
  const offline=await browser.newContext({offline:true});
  const report=await offline.newPage();await report.goto(pathToFileURL(reportPaths.html).href);
  assert.match(await report.locator('main').innerText(),/Hypothesis after review/);
  await report.pdf({path:path.join(dir,'private-project.pdf'),format:'A4',printBackground:true});
  await offline.close();
  await stop();await start();
  assert.equal((await data(get(member,routes))).version,revision.version);
  assert.equal((await get(admin,adminPath+'/accounts')).status(),200);
  await admin.reload();await admin.getByRole('button',{name:p.title,exact:true}).click();await grant(a,'revoke');
  assert.equal((await get(member,routes)).status(),404);
  assert.equal((await get(member,routes+'/export?format=json')).status(),404);
  assert.deepEqual(await data(get(member,memberPath+'/projects')),[]);
  const guest=await pageFor();assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
  assert.equal((await get(guest,adminPath+'/accounts')).status(),403);
  assert.equal((await get(guest,memberPath+'/projects')).status(),401);
  dialog(admin,true);
  await admin.locator('li').filter({hasText:a.username}).getByRole('button',{name:'停用',exact:true}).click();
  await expectStatus(admin,'已保存。');
  assert.equal((await get(member,memberPath+'/session')).status(),401);
  assert.deepEqual(await data(get(admin,'/api/paper/ledger')),beforeLedger);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,twoAccounts:true,explicitAdminConfirmation:true,sessionIsolation:true,restart:true,immediateRevocation:true,
   offlinePrint:true,themes:['light','dark','money'],widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){
  for(const [page,name]of [[admin,'admin'],[member,'member']])await page?.screenshot({path:path.join(dir,name+'-failure.png')}).catch(()=>{});
  console.error('Isolated artifacts: '+dir);throw error;
 }finally{await browser?.close();await stop();fs.closeSync(out);}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
