const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-saved-correlation-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
const endpoint='/api/analysis/correlation-matrix/saved', day=86400000;
const instruments=[{type:'stock',market:'stocks',venue:'us',symbol:'AAPL'},{type:'stock',market:'stocks',venue:'us',symbol:'MSFT'},
 {type:'crypto',market:'crypto',venue:'binance',symbol:'BTCUSDT'}];
async function fixture(){
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake'),start=Math.floor(Date.now()/day)*day-9*day,iso=ms=>new Date(ms).toISOString(),refs=[];
 for(const [i,{type,market,venue,symbol}] of instruments.entries()){
  catalog.registerInstrument({type,venue,symbol});
  await catalog.stageBars({market,dataset:'bars',instrument:symbol,timeframe:'1d',source:market==='crypto'?'Binance isolated fixture':'Isolated correlation fixture',
   publishedAt:iso(start+7*day),adjustment:market==='crypto'?'unadjusted':'adjusted',units:{price:market==='crypto'?'USDT':'USD'},rows:[100,102,99,103,105,104,106].map((price,j)=>{
    const close=price*(i+1);return {timestamp:iso(start+j*day),open:close,high:close+1,low:close-1,close,volume:1000};
   })});
 }
 const cutoff=iso(Math.floor(Date.now()/1000)*1000+1000);
 for(const {type,market,venue,symbol} of instruments){
  const instrument=[type,venue,symbol].join(':');
  const result=await catalog.queryBarsAsOf({market,instrument,timeframe:'1d',asOf:cutoff,availability:'observed'});
  assert.equal(result.dataStatus,'historical',JSON.stringify(result));
  if(!refs.length){
   await assert.rejects(catalog.readSnapshotBarsExact(result.snapshot,{maxRows:6,maxFileBytes:1024*1024}),/6-row read limit/);
   await assert.rejects(catalog.readSnapshotBarsExact(result.snapshot,{maxRows:100,maxFileBytes:1}),/oversized/);
  }
  refs.push({id:result.snapshot.id,contentHash:result.snapshot.contentHash,instrument});
 }
 catalog.close();
 return {refs,asOf:cutoff,windowDays:30,stepDays:2,windows:2,minSamples:3};
}
async function freePort(){
 const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
async function main(){
 let browser,child,page;const log=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  const frozen=await fixture(),input={...frozen,refs:frozen.refs.slice(0,2)},port=await freePort(),base='http://127.0.0.1:'+port;
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(port),MONEYMONEY_LOGIN_USER:'correlation-fixture',
   MONEYMONEY_LOGIN_PASS:'correlation-test-only',MONEYMONEY_JWT_SECRET:'isolated-correlation-fixture-2026',
   AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',
   MONEYMONEY_KLINE_STREAM_ENABLED:'false',MONEYMONEY_DISABLE_GURU_REFRESH:'true',MONEYMONEY_DISABLE_HISTORY_CAPTURE:'true'};
  for(const key of Object.keys(env))if(/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key))env[key]='';
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),path.join(repo,'dist/web/server.js')],{cwd:dir,env,stdio:['ignore',log,log]});
  let ready=false;
  for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,150));}
  assert.ok(ready,'isolated service starts');
  browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900},hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/login');await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/'),page.locator('#submitBtn').click()]);
  await page.waitForFunction(()=>window.mm_dashboardCoreReady&&typeof openWorkspace==='function');
  await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('research-lab');});
  const panel=page.locator('#saved-correlation');
  await panel.locator(':scope > summary').click();
  const readManifests=()=>page.evaluate(async refs=>Promise.all(refs.map(async ref=>{
   const response=await fetch('/api/research/evidence-governance/snapshots?'+new URLSearchParams({market:ref.instrument.startsWith('stock:')?'stocks':'crypto',instrument:ref.instrument,timeframe:'1d'}),{cache:'no-store'});
   if(!response.ok)throw Error('无法核对快照清单');
   return (await response.json()).data;
  })),frozen.refs);
  const manifests=await readManifests();
  for(const ref of input.refs){
   await panel.getByLabel('规范标的').fill(ref.instrument);
   await panel.getByRole('button',{name:'读取标的快照'}).click();
   await panel.getByLabel('已保存观察快照').selectOption(ref.id);
   await panel.getByRole('button',{name:'加入快照'}).click();
  }
  for(const [label,value] of [['截止时间（含时区）',input.asOf],['每窗天数',30],['窗口间隔（天）',2],['窗口数',2],['最少共同样本',3]])await panel.getByLabel(label,{exact:true}).fill(String(value));
  const submit=panel.getByRole('button',{name:'计算滚动相关性'});
  await page.setViewportSize({width:390,height:850});await submit.evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}));
  assert.ok(await submit.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return hit===el||el.contains(hit);}));
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(endpoint)),submit.tap()]);
  const body=await response.json();assert.equal(response.status(),200,JSON.stringify(body));
  assert.equal(body.data.dataStatus,'ready',JSON.stringify(body.data.sources));
  assert.deepEqual(body.data.windows.map(w=>[w.pairs[0].value,w.pairs[0].overlap]),[[1,6],[1,6]]);
  assert.match(response.headers()['cache-control'],/no-store/);
  await panel.getByText('窗口状态：可计算',{exact:true}).waitFor();
  const [download]=await Promise.all([page.waitForEvent('download'),panel.getByRole('button',{name:'下载 CSV'}).click()]);
  const csv=fs.readFileSync(await download.path(),'utf8');assert.match(csv,/window_start/);assert.ok(csv.includes(body.data.contentHash));
  const mixed=await page.evaluate(async({endpoint,frozen})=>{
   const csrf=decodeURIComponent(/(?:^|;\s*)mm_csrf=([^;]+)/.exec(document.cookie)?.[1]||'');
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(frozen)});
   return {status:response.status,body:await response.json()};
  },{endpoint,frozen});
  assert.equal(mixed.status,200,JSON.stringify(mixed.body));assert.equal(mixed.body.data.dataStatus,'partial');
  assert.deepEqual(mixed.body.data.sources.map(source=>source.currency),['USD','USD','USDT']);
  assert.deepEqual(mixed.body.data.windows[0].pairs.map(({value,reason})=>[value,reason]),[[1,null],[null,'币种不同，不做换算。'],[null,'币种不同，不做换算。']]);
  assert.deepEqual(await readManifests(),manifests);
  assert.equal((await page.request.post(base+endpoint,{data:input})).status(),403);
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),theme+' '+width);
   if(theme==='money'&&width===390){
    const downloadButton=panel.getByRole('button',{name:'下载 CSV'});
    await downloadButton.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.ok(await downloadButton.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return hit===el||el.contains(hit);}),
     '手机底栏不遮挡 CSV 下载按钮');
    const row=panel.locator('details[open] tbody tr').first();
    await row.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.match(await row.innerText(),/重叠样本\s*6/,'手机首屏的结果行保留样本数及其标签');
    const sample=row.getByText(/重叠样本\s*6/);
    assert.ok(await sample.evaluate(el=>{
     const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
     return r.left>=0&&r.right<=innerWidth&&(hit===el||el.contains(hit));
    }),'重叠样本在可点击视区内');
    await page.screenshot({path:path.join(dir,'correlation-money-390.png')});
   }
  }
  const guest=await browser.newContext();assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
  assert.equal((await guest.request.post(base+endpoint,{data:input})).status(),403);
  await guest.close();assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,savedParquet:true,rolling:true,private:true,csvHash:true,manifestsUnchanged:true,currenciesSeparated:true,mobileEvidenceVisible:true,touch:true,threeThemes:true,widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{await browser?.close();if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}fs.closeSync(log);}
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
