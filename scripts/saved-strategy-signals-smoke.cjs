const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {randomUUID}=require('node:crypto'),{spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-saved-signals-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
const step=300000, market='stocks', instrument='stock:us:AAPL', timeframe='5m', source='Isolated signal bars';
const scope={market,instrument,timeframe},iso=ms=>new Date(ms).toISOString();
const endpoint='/api/analysis/signals/saved';

async function fixtures(){
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake');
 const {stateStore}=require('../dist/storage/sqlite-state');
 const {decisionIntelligenceStore:signals}=require('../dist/features/decision-intelligence-store');
 const {StrategyDefinitionStore}=require('../dist/features/strategy-definitions');
 const {StrategyPipelineStore}=require('../dist/features/strategy-pipeline');
 const {RestrictedForwardStore}=require('../dist/features/restricted-forward');
 const close=Math.floor(Date.now()/step)*step;
 let time=close-5000;
 const definitions=new StrategyDefinitionStore(stateStore,()=>time);
 const definition=(id,hash)=>definitions.read(id,hash),resolve=(m,i)=>catalog.resolveInstrument(m,i);
 catalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'});
 await catalog.stageBars({market,dataset:'bars',instrument:'AAPL',timeframe,source,publishedAt:iso(Date.now()-1),
  adjustment:'unadjusted',units:{price:'USD'},rows:Array.from({length:36},(_,index)=>{
   const opened=close-(36-index)*step;
   return {timestamp:iso(opened),published_at:iso(opened+step),open:100,high:101,low:99,close:100,volume:1000};
  })});
 const strategy=definitions.save({name:'Isolated exit signal',market,timeframe,
  entry:{op:'gt',left:{field:'close',lag:0},right:{value:150}},exit:{op:'lt',left:{field:'close',lag:0},right:{value:150}},
  position:{maxAllocationPct:20},costs:{feeBps:10,slippageBps:10}});
 const forward=new RestrictedForwardStore(stateStore,{resolve,definition,
  experiment:()=>({executionModel:'restricted-next-open-v1',experiment:{...scope,strategyId:strategy.id,strategyVersion:strategy.hash,dataSource:source,dataSnapshotHash:'a'.repeat(64)}}),
  signals:{get:id=>signals.getSignalOutcome(id),list:()=>signals.listSignalOutcomes(),save:s=>signals.saveSignalOutcome(s)}},()=>time);
 const observation=forward.start(strategy.id,{market,instrument,hash:strategy.hash,experimentId:'isolated-experiment',requestId:randomUUID()});
 const pipeline=new StrategyPipelineStore(stateStore,{resolve,definition,load:input=>catalog.queryBarsAsOf(input),
  forwardObservation:id=>forward.read(id),evaluate:()=>1},()=>time);
 time=Date.now();
 const draft=await pipeline.preview({...scope,asOf:iso(time),requestId:randomUUID(),
  candidateVersions:[{id:strategy.id,hash:strategy.hash}],parameterBudget:1,trainBars:6,validationBars:3,sealedBars:5,forwardObservationId:observation.id});
 time=Date.now();const confirmed=pipeline.confirm(draft.id,draft.revision,draft.manifestHash,true,'stocks'),beforeSignal=iso(time);
 await new Promise(resolve=>setTimeout(resolve,15));
 time=Date.now();
 const captured=await forward.capture(observation.id,observation.revision,async req=>{
  const result=await catalog.queryBarsAsOf(req);time=Date.now();return result;
 });
 assert.equal(captured.signalIds.length,1,captured.reason);
 const saved=forward.savedSignalProofs(observation.id).proofs[0];
 assert.equal(saved.action,'SELL');
 signals.saveSignalOutcome({...signals.getSignalOutcome(saved.signalId),action:'BUY'});
 const before=JSON.stringify({observation:forward.read(observation.id),pipeline:pipeline.view(draft.id),ledger:stateStore.get('unified-paper-ledger'),
  snapshots:catalog.listSnapshots({market,instrument:'AAPL',timeframe})});
 return {catalog,stateStore,forward,pipeline,confirmed,before,saved,beforeSignal,observation};
}
async function freePort(){
 const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
async function main(){
 let data,child,browser,page;
 const log=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  data=await fixtures();
  const port=await freePort(),base='http://127.0.0.1:'+port;
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(port),MONEYMONEY_LOGIN_USER:'signals-fixture',
   MONEYMONEY_LOGIN_PASS:'signals-test-only',MONEYMONEY_JWT_SECRET:'isolated-signals-fixture-2026',
   AI_PAPER_TRADING_ENABLED:'false',TELEGRAM_NETWORK_ENABLED:'false',TELEGRAM_POLLING_ENABLED:'false',
   MONEYMONEY_KLINE_STREAM_ENABLED:'false',MONEYMONEY_DISABLE_GURU_REFRESH:'true',MONEYMONEY_DISABLE_HISTORY_CAPTURE:'true'};
  for(const key of Object.keys(env))if(/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key))env[key]='';
  child=spawn(process.execPath,['--require',path.join(repo,'tests/helpers/offline-drill-guard.cjs'),path.join(repo,'dist/web/server.js')],{cwd:dir,env,stdio:['ignore',log,log]});
  let ready=false;
  for(let i=0;i<100;i++){
   try{if((await fetch(base+'/api/health/live')).ok){ready=true;break;}}catch{}
   if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,150));
  }
  assert.ok(ready,'isolated service starts');
  browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext({viewport:{width:390,height:850},hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
  page=await context.newPage();
  const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.goto(base+'/login');
  await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);
  await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/'),page.locator('#submitBtn').click()]);
  await page.waitForFunction(()=>window.mm_dashboardCoreReady&&typeof openWorkspace==='function');
  await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('research-lab');});
  const panel=page.locator('#saved-strategy-signals'),button=panel.getByRole('button',{name:'查看封存信号'});
  await panel.locator(':scope > summary').click();
  await panel.getByLabel('规范美股标的').fill(instrument);
  await panel.getByLabel('策略周期').selectOption(timeframe);
  const query=(asOf,overrides={})=>endpoint+'?'+new URLSearchParams({...scope,asOf,...overrides});
  const early=await page.request.get(base+query(data.beforeSignal));
  assert.equal(early.status(),200);assert.equal((await early.json()).data.coverage.pending,1);
  assert.equal((await page.request.get(base+query(iso(Date.now()),{market:'crypto'}))).status(),400);
  assert.equal((await page.request.get(base+query(iso(Date.now()),{action:'BUY'}))).status(),400);
  await button.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  assert.ok(await button.evaluate(el=>{const b=el.getBoundingClientRect(),h=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return el.contains(h);}));
  const [response]=await Promise.all([page.waitForResponse(r=>r.url().includes(endpoint)),button.tap()]);
  assert.match(response.headers()['cache-control'],/private, no-store/);
  const body=await response.json();
  assert.equal(response.status(),200,JSON.stringify(body));
  assert.equal(body.data.status,'ready',JSON.stringify(body));
  assert.equal(body.data.summary.exits,1);assert.equal(body.data.summary.entries,0);
  assert.equal(body.data.strategies[0].signalHash,data.saved.contentHash);
  const mutable=await page.request.get(base+'/api/analysis/signals?market=stocks&instrument='+encodeURIComponent(instrument));
  assert.equal((await mutable.json()).rows[0].longs,1,'legacy mutable signal is distinct from sealed exit');
  const fixed=panel.getByText('查看固定版本与来源',{exact:true});await fixed.tap();
  await panel.getByText('行情来源 '+source,{exact:false}).waitFor();
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),theme+' '+width);
   if(theme==='money'&&width===390){
    await panel.getByText('退出信号',{exact:true}).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.screenshot({path:path.join(dir,'saved-signals-money-390.png')});
   }
  }
  const guest=await browser.newContext();
  assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
  assert.equal((await guest.request.get(base+query(iso(Date.now())))).status(),403);await guest.close();
  assert.equal(JSON.stringify({observation:data.forward.read(data.observation.id),pipeline:data.pipeline.view(data.confirmed.id),
   ledger:data.stateStore.get('unified-paper-ledger'),snapshots:data.catalog.listSnapshots({market,instrument:'AAPL',timeframe})}),data.before);
  const capturedAsOf=iso(Date.now());
  await new Promise(resolve=>setTimeout(resolve,15));
  const stopped=new (require('../dist/features/strategy-pipeline').StrategyPipelineStore)(data.stateStore,{});
  stopped.stop(data.confirmed.id,data.confirmed.revision,'stocks');
  const afterStop=await page.request.get(base+query(iso(Date.now())));
  assert.equal((await afterStop.json()).data.strategies.length,0);
  const historical=await page.request.get(base+query(capturedAsOf));
  assert.equal((await historical.json()).data.summary.exits,1);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,realSavedParquet:true,beforeCapture:true,guestDenied:true,readOnly:true,touch:true,threeThemes:true,widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{
  await browser?.close();
  if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}
  data?.catalog.close();data?.stateStore.close();fs.closeSync(log);
 }
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
