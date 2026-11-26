const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {createHash}=require('node:crypto'),{spawn}=require('node:child_process'),{chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-saved-sizing-')),repo=path.resolve(__dirname,'..');
process.env.MONEYMONEY_DATA_DIR=dir;
require('../tests/helpers/offline-drill-guard.cjs');
const day=86400000,endpoint='/api/analysis/position-sizing/saved',instrument='stock:us:AAPL';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex'),iso=ms=>new Date(ms).toISOString();
async function fixtures(){
 const {dataLakeCatalog:catalog}=require('../dist/storage/data-lake');
 const {researchRepository}=require('../dist/features/research-repository');
 const {describeSavedStrategyResearch}=require('../dist/features/strategy-research-drift');
 const {stateStore}=require('../dist/storage/sqlite-state');
 const {AiEvaluationCohorts}=require('../dist/features/ai-evaluation-cohorts');
 const {createSavedCohortCaseLoader}=require('../dist/features/saved-review-adapters');
 const {AiForecastLab}=require('../dist/features/ai-forecast-lab');
 const source='Isolated sizing fixture',midnight=Math.floor(Date.now()/day)*day,begin=midnight-87*day;
 const bars=Array.from({length:85},(_,i)=>{
  const time=begin+i*day,price=i%2===0?100:Math.floor(i/2)<20?110:100;
  return {time,open:price,high:price,low:price,close:price,volume:1000,closed:true,publishedAt:time+day};
 });
 catalog.registerInstrument({type:'stock',venue:'us',symbol:'AAPL'});
 await catalog.stageBars({market:'stocks',dataset:'bars',instrument:'AAPL',timeframe:'1d',source,publishedAt:iso(midnight-day),
  adjustment:'adjusted',units:{price:'USD'},rows:bars.map(({time,publishedAt,...bar})=>({...bar,timestamp:iso(time),published_at:iso(publishedAt)}))});
 const cutoff=Date.now()+100,history=await catalog.queryBarsAsOf({market:'stocks',instrument,timeframe:'1d',asOf:iso(cutoff),availability:'observed'});
 assert.equal(history.dataStatus,'historical',JSON.stringify(history));
 const backtestId='exp_restricted_'+'1'.repeat(64),strategyHash='a'.repeat(64),snapshot=history.snapshot;
 const experiment={id:backtestId,market:'stocks',instrument,timeframe:'1d',strategyId:'fixture-strategy',strategyVersion:strategyHash,
  dataSnapshotHash:snapshot.contentHash,dataSource:source,createdAt:iso(cutoff),dataFrom:iso(bars[0].time),dataTo:iso(bars.at(-1).time),feeRate:.01,slippage:.01};
 const trades=bars.slice(0,60).map(({open},i)=>({timeIndex:i,direction:i%2?'sell':'buy',volume:1,executionPrice:open,fee:1,slippage:1,pnl:i%2?open-102:0}));
 const saved={experiment,reproducibility:{engine:'restricted-next-open-v1',input:{
  version:{id:'fixture-strategy',hash:strategyHash,version:1,market:'stocks',interpreterVersion:'fixture-v1',definition:{timeframe:'1d'},createdAt:iso(begin-day)},
  market:'stocks',instrument,asOf:cutoff,source,snapshotId:snapshot.id,dataHash:snapshot.contentHash,bars}},
  backtest:{pnl:140,remainingPositions:0,trades}};
 researchRepository.saveExperimentOnce(backtestId,saved);
 const backtestHash=describeSavedStrategyResearch(saved,'stocks').hash;
 const forecast=new AiForecastLab(stateStore,{resolve:()=>assert.fail('resolve forbidden'),load:()=>assert.fail('capture forbidden'),configured:()=>false,request:()=>assert.fail('model forbidden')});
 const refs=Array.from({length:30},(_,i)=>{
  const referenceTime=midnight-(35-i)*day,capturedAt=referenceTime+1000,targetCloseAt=referenceTime+day;
  const manifest={market:'stocks',instrument,source,target:'close-above-reference',timeframe:'1d',interval:day,horizonBars:1,
   model:'fixture/model',promptVersion:'fixture-v1',promptHash:'e'.repeat(64),referenceTime,capturedAt,targetCloseAt,
   baselines:{version:'fixed-baselines-v1',capturedAt,neutral:.5,lastCandleDirection:.5}};
  const id='aif_'+hash([i,referenceTime]),outcome=i%2,output={model:manifest.model,probability:outcome?.8:.2},evaluation={outcome,targetCloseAt,source,observedAt:targetCloseAt+1000};
  const row={id,manifest,manifestHash:hash(manifest),status:'completed',actualModel:manifest.model,output,outputHash:hash(output),
   evaluation,evaluationHash:hash(evaluation),completedAt:capturedAt+500,updatedAt:evaluation.observedAt};
  stateStore.set('ai-forecast:'+id,{...row,stateHash:hash(row)});
  return {slot:i,reference:'forecast/'+id};
 });
 stateStore.set('ai-forecast:index',refs.map(ref=>ref.reference.slice(9)));
 const cohort=new AiEvaluationCohorts(stateStore,{load:createSavedCohortCaseLoader({forecast,intent:{read:()=>assert.fail('intent forbidden')}})}).freeze('stocks',refs,{idempotencyKey:'fixture-sizing-cohort'});
 return {stateStore,researchRepository,catalog,backtestId,backtestHash,cohort,refs};
}
async function freePort(){
 const server=net.createServer();
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
async function main(){
 let browser,child,page,data;
 const log=fs.openSync(path.join(dir,'server.log'),'a');
 try{
  data=await fixtures();
  const port=await freePort(),base='http://127.0.0.1:'+port;
  const env={...process.env,APP_HOST:'127.0.0.1',APP_PORT:String(port),
   MONEYMONEY_LOGIN_USER:'sizing-fixture',MONEYMONEY_LOGIN_PASS:'sizing-test-only',MONEYMONEY_JWT_SECRET:'isolated-sizing-fixture-2026',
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
  const context=await browser.newContext({viewport:{width:1440,height:900},hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  page=await context.newPage();const exceptions=[];page.on('pageerror',e=>exceptions.push(e.message));
  await page.goto(base+'/login');await page.locator('#username').fill(env.MONEYMONEY_LOGIN_USER);await page.locator('#password').fill(env.MONEYMONEY_LOGIN_PASS);
  await Promise.all([page.waitForURL(u=>u.pathname==='/'),page.locator('#submitBtn').click()]);
  await page.waitForFunction(()=>window.mm_dashboardCoreReady&&typeof openWorkspace==='function');
  await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('research-lab');});
  const panel=page.locator('#saved-position-sizing'),read=panel.getByRole('button',{name:'读取统计引用'}),submit=panel.getByRole('button',{name:'预览仓位档位'});
  await panel.locator(':scope > summary').click();
  await read.click();await panel.getByLabel('固定统计引用').selectOption(data.backtestId);
  for(const [field,value] of [['假设资金','1000'],['资金币种','USD']])await panel.getByLabel(field,{exact:true}).fill(value);
  const tapResult=async()=>{
   await submit.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   assert.ok(await submit.evaluate(el=>{const box=el.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return hit===el||el.contains(hit);}));
   const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith(endpoint)),submit.tap()]);
   assert.match(response.headers()['cache-control'],/private, no-store/);
   return {status:response.status(),body:await response.json()};
  };
  await page.setViewportSize({width:390,height:850});
  const backtest=await tapResult();assert.equal(backtest.status,200,JSON.stringify(backtest.body));
  assert.equal(backtest.body.data.model,'fractional-kelly');assert.equal(backtest.body.data.stats.samples,30);
  assert.equal(backtest.body.data.reference.hash,data.backtestHash);assert.equal(backtest.body.data.dataStatus,'ready');
  assert.deepEqual(backtest.body.data.amounts,{full:250,half:125,quarter:62.5});
  const methodPanel=page.locator('#research-methodology');
  assert.equal(await methodPanel.getAttribute('open'),null,'methodology stays lazy until explicitly opened');
  await panel.getByRole('button',{name:'查看计算口径'}).click();
  await methodPanel.getByRole('heading',{name:'分数 Kelly 与风险上限'}).waitFor();
  assert.equal(await methodPanel.getByLabel('方法与固定版本').inputValue(),'kelly-sizing@1');
  await methodPanel.locator(':scope > summary').click();
  await panel.getByLabel('资金币种').fill('USDT');assert.equal(await panel.locator('[data-ps-result] dd').count(),0);
  const mixed=await tapResult();assert.equal(mixed.status,400);assert.match(mixed.body.reason,/币种不同/);
  await panel.getByLabel('统计来源').selectOption('brier');await read.click();await panel.getByLabel('固定统计引用').selectOption(data.cohort.id);
  const brier=await tapResult();assert.equal(brier.status,200,JSON.stringify(brier.body));
  assert.equal(brier.body.data.model,'capped-edge-heuristic');assert.equal(brier.body.data.currency,'USDT');assert.equal(brier.body.data.stats.samples,30);
  assert.equal(brier.body.data.reference.hash,data.cohort.hash);assert.equal(brier.body.data.modelCalls,0);
  assert.equal(brier.body.data.methodologyRef,'brier-sizing-heuristic@1');
  await panel.getByRole('button',{name:'查看计算口径'}).click();
  await methodPanel.getByRole('heading',{name:'Brier 评分差的风险档位'}).waitFor();
  assert.equal(await methodPanel.getByLabel('方法与固定版本').inputValue(),'brier-sizing-heuristic@1');
  await methodPanel.getByText(/不能换算为赔率、盈利概率或期望收益/).waitFor();
  await methodPanel.getByLabel('方法与固定版本').selectOption('brier-score@1');
  await methodPanel.getByRole('heading',{name:'Brier 评分',exact:true}).waitFor();
  await panel.getByText('保存证据通过核验，可预览风险档位。',{exact:true}).waitFor();
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:850});
   await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
   assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),theme+' '+width);
   assert.ok(await methodPanel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),theme+' '+width+' methodology');
   if(theme==='money'&&width===390){
    await methodPanel.getByRole('heading',{name:'Brier 评分',exact:true}).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.screenshot({path:path.join(dir,'methodology-money-390.png')});
   }
   if(theme==='money'&&width===390){
    await panel.getByText('四分之一档',{exact:true}).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.screenshot({path:path.join(dir,'sizing-money-390.png')});
   }
  }
  const guest=await browser.newContext();
  assert.equal((await guest.request.post(base+'/api/auth/guest')).status(),200);
  assert.equal((await guest.request.get(base+endpoint+'/references?market=stocks&kind=brier')).status(),403);
  assert.equal((await guest.request.post(base+endpoint,{data:{}})).status(),403);await guest.close();
  assert.equal((await page.request.post(base+endpoint,{data:{}})).status(),403);
  assert.deepEqual(data.stateStore.get('ai-forecast:index'),data.refs.map(ref=>ref.reference.slice(9)));
  assert.equal(data.researchRepository.listExperiments().length,1);
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({ok:true,savedBacktest:true,frozenBrier:true,currencyGuard:true,guestCsrf:true,touch:true,threeThemes:true,widths:[375,390,1003,1440],artifacts:dir}));
 }catch(error){await page?.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});console.error('Isolated artifacts: '+dir);throw error;}
 finally{
  await browser?.close();
  if(child&&child.exitCode===null&&child.signalCode===null){const closed=new Promise(resolve=>child.once('exit',resolve));child.kill();await closed;}
  data?.catalog.close();data?.researchRepository.close();data?.stateStore.close();fs.closeSync(log);
 }
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
