const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-custom-indicators-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
async function fixture(){
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake'), day=86400000,first=Date.UTC(2026,0,1),iso=x=>new Date(x).toISOString();
 catalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'});
 const market='stocks',instrument='AAPL',timeframe='1d',publishedAt=iso(first+12*day),source='saved indicator fixture';
 const rows=Array.from({length:8},(_,i)=>({timestamp:iso(first+i*day),open:2+i,high:3+i,low:1+i,close:2+i,volume:200+i,publishedAt}));
 await catalog.stageBars({market,dataset:'bars',instrument,timeframe,source,publishedAt,rows,units:{price:'USD'}});
 const result=await catalog.queryBarsAsOf({market,instrument,timeframe,asOf:iso(first+13*day)});
 assert.ok(catalog.readWorkflowSnapshot(market,result.snapshot.id));
 catalog.close();return result.snapshot;
}
async function port(){
 const server=net.createServer();
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const value=server.address().port;await new Promise(resolve=>server.close(resolve));return value;
}
async function main(){
 let child,browser,page;const output=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  const snapshot=await fixture(), appPort=await port(),base='http://127.0.0.1:'+appPort,root='/api/research/custom-indicators';
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(appPort),MONEYMONEY_LOGIN_USER:'indicator-fixture',
    MONEYMONEY_LOGIN_PASS:'indicator-test-only-pass',MONEYMONEY_JWT_SECRET:'indicator-isolated-fixture-secret-2026',
    AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',MONEYMONEY_KLINE_STREAM_ENABLED:'false'};
  for(const name of Object.keys(env))if(/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(name))env[name]='';
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),'dist/web/server.js'],{cwd:repo,env,stdio:['ignore',output,output]});
  let ready=false;for(let attempt=0;attempt<100;attempt++){
   if(child.exitCode!==null)throw Error('Isolated service exited '+child.exitCode);
   try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,180));
  }
  assert.ok(ready);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const ctx=await browser.newContext({viewport:{width:1440,height:900},hasTouch:true,serviceWorkers:'block'});
  await ctx.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  page=await ctx.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/research-custom-indicators');await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);
  await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/research-custom-indicators'),page.locator('#submitBtn').click()]);
  const data=async response=>{const r=await response,raw=await r.text();assert.ok(r.ok(),r.status()+' '+raw);return JSON.parse(raw).data;};
  const auth=await data(page.request.get(base+'/api/auth/status')),headers={'X-CSRF-Token':auth.csrfToken};
  const before=await data(page.request.get(base+'/api/paper/ledger'));
  const status=text=>page.getByRole('status').getByText(text,{exact:true}).waitFor();
  const formula=page.getByLabel('受限算式');
  await formula.fill('close + volume');
  await page.getByRole('button',{name:'检查算式与单位'}).click();
  await status('加减两侧的单位不一致');
  await formula.fill('close - sma(close, 2)');
  await page.getByRole('button',{name:'检查算式与单位'}).click();
  await status('算式有效 · 输出：价格');
  await page.getByText('配置保存快照适配器',{exact:true}).click();
  await page.getByLabel('适配器标识').fill('stocks-daily');
  await page.getByLabel('适配器名称').fill('保存股票日线');
  await page.getByLabel('规范标的 ID（可留空）').fill('stock:us:AAPL');
  page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'预览保存适配器'}).click();await status('已保存版本 1。');
  assert.equal(await page.getByLabel('历史数据适配器').inputValue(),'stocks-daily@1');
  await page.getByLabel('已保存快照').selectOption(snapshot.id);
  const request=page.waitForResponse(r=>r.url().endsWith(root+'/preview'));
  await page.getByRole('button',{name:'计算历史预览'}).click();
  const calc=await data(request);
  assert.equal(calc.adapter.id,'stocks-daily');assert.equal(calc.data.currency,'USD');
  assert.deepEqual(calc.values.map(v=>v.value),[null,.5,.5,.5,.5,.5,.5,.5]);
  await page.getByText(/已计算 7 \/ 8 行/).waitFor();
  await page.getByText('保存新的指标版本',{exact:true}).click();
  await page.getByLabel('指标标识').fill('moving-gap');
  await page.getByLabel('指标名称').fill('移动均值差');
  page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'预览保存当前算式'}).click();
  await status('已取消，未保存。');
  let listed=await data(page.request.get(base+root+'/versions?market=stocks'));
  assert.equal(listed.filter(row=>row.kind==='indicator').length,0);
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'预览保存当前算式'}).click();
  await status('已保存版本 1。');
  await page.getByLabel('指标来源').selectOption('');
  await formula.fill('returns(close, 1)');
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'预览保存当前算式'}).click();
  await status('已保存版本 2。');
  listed=await data(page.request.get(base+root+'/versions?market=stocks'));
  assert.equal(listed.filter(row=>row.kind==='indicator').length,2);
  await page.getByLabel('指标来源').selectOption('moving-gap@1');
  assert.equal(await formula.inputValue(),'close - sma(close, 2)');
  await page.getByLabel('已保存快照').selectOption(snapshot.id);
  const saved=page.waitForResponse(r=>r.url().endsWith(root+'/preview'));
  await page.getByRole('button',{name:'计算历史预览'}).tap();
  assert.equal((await data(saved)).definition.version,1);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:860});
   await page.getByLabel('主题').selectOption(theme);
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),theme+' '+width);
   if(theme==='money'&&width===390)await page.screenshot({path:path.join(dir,'money-390.png'),fullPage:true});
  }
  assert.equal((await page.request.post(base+root+'/compile',{data:{formula:'close'}})).status(),403);
  assert.equal((await page.request.post(base+root+'/preview',{headers,data:{market:'crypto',selection:{snapshotId:snapshot.id,formula:'close'}}})).status(),404);
  const guest=await browser.newContext();await guest.request.post(base+'/api/auth/guest');
  assert.equal((await guest.request.get(base+root+'/versions?market=stocks')).status(),403);
  await page.getByLabel('研究市场').selectOption('crypto');
  await status('当前范围没有可选的保存快照。');
  assert.equal(await page.locator('#indicator-result').isVisible(),false);
  assert.deepEqual(await data(page.request.get(base+'/api/paper/ledger')),before);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,localSavedBars:true,compile:true,confirmedVersions:true,unknown:true,versions:2,csrf:true,
    noSimulationChanges:true,threeThemes:true,widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{await browser?.close();if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}fs.closeSync(output);}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
