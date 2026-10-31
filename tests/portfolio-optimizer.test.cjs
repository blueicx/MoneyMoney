const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state'),{PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger'),{BalanceObservations}=require('../src/features/portfolio-balance-observations');
let previewPortfolioOptimizer;try{({previewPortfolioOptimizer}=require('../src/features/portfolio-optimizer'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
let createPortfolioOptimizerService;try{({createPortfolioOptimizerService}=require('../src/features/portfolio-optimizer-service'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}

async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-optimizer-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir),now=()=>Date.parse('2026-03-01T00:00:00Z');
 const resolve=(market,symbol)=>market==='stocks'&&['AAPL','MU'].includes(symbol)?{id:'stock:us:'+symbol,symbol}:null,imports=new PortfolioImportLedgerStore(state,{resolve},now),account=(source,id)=>{const version=imports.current(source,id).version;return version?{id:version.id,number:version.number,contentHash:version.contentHash}:null},balances=new BalanceObservations(state,{account},now);
 const rows=[['AAPL',18],['MU',2]].map(([instrument,quantity])=>({market:'stocks',instrument,currency:'USD',quantity,averageCost:80,price:100,fees:0,asOf:'2026-01-01T00:00:00Z',accountSource:'manual',accountId:'main'}));
 const imported=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'main',expectedVersion:0}),version=imports.commit({previewId:imported.id,previewHash:imported.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true});
 const input={accountSource:'manual',accountId:'main',accountVersionId:version.id,sourceName:'fixture',sourceId:'cash',currency:'USD',balanceBasis:'total',amount:'500',observedAt:'2026-01-01T00:00:00Z'},balancePreview=balances.preview(input,0),saved=balances.confirm(input,balancePreview.contentHash,0,crypto.randomUUID(),true,balancePreview.confirmationToken,balancePreview.expiresAt);
 const base={accountSource:'manual',accountId:'main',balanceId:saved.id,market:'stocks',currency:'USD',maxWeightPct:'50',cashReservePct:'20',maxTurnoverPct:'60',feeBps:'10'};
 try{return await work({state,imports,balances,base,version});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}

test('optimizer produces bounded candidates from saved holdings without writing accounts',async()=>fixture(async({state,imports,balances,base,version})=>{
 assert.equal(typeof previewPortfolioOptimizer,'function','optimizer missing');const before=state.listAudits(1000).length,result=previewPortfolioOptimizer(imports,balances,base);
 assert.equal(result.executionEnabled,false);assert.equal(result.orderChanges,0);assert.equal(result.account.contentHash,version.contentHash);assert.ok(result.candidates.length>0);assert.ok(result.candidates.some(row=>row.feasible));assert.ok(result.candidates.every(row=>row.globalOptimal===false));assert.ok(result.candidates.filter(row=>row.feasible).flatMap(row=>row.weights).every(row=>row.targetPct<=50));assert.ok(result.candidates.some(row=>!row.feasible&&row.constraints.some(item=>item.id==='concentration'&&item.status==='failed')));assert.equal(result.riskStatus,'unknown');assert.match(result.reason,/历史|协方差/);assert.ok(result.sensitivity.length>0);assert.equal(state.listAudits(1000).length,before);assert.equal(state.get('paper-ledger'),null);
}));

test('optimizer reports infeasible turnover and unknown covariance rather than claiming a solution',async()=>fixture(async({imports,balances,base})=>{
 const result=previewPortfolioOptimizer(imports,balances,{...base,maxTurnoverPct:'0'});assert.equal(result.candidates.some(row=>row.feasible),false);assert.ok(result.candidates.some(row=>row.constraints.some(item=>item.id==='turnover'&&item.status==='failed')));assert.equal(result.globalOptimal,false);assert.equal(result.riskStatus,'unknown');assert.match(result.reason,/不能.*无解/);
}));

test('optimizer rejects forged covariance, wrong account, invalid constraints and mixed currency',async()=>fixture(async({imports,balances,base})=>{
 assert.throws(()=>previewPortfolioOptimizer(imports,balances,{...base,covariance:[[0]]}),/字段/);assert.throws(()=>previewPortfolioOptimizer(imports,balances,{...base,balanceId:'missing'}),/余额/);assert.throws(()=>previewPortfolioOptimizer(imports,balances,{...base,currency:'USDT'}),/币种/);assert.throws(()=>previewPortfolioOptimizer(imports,balances,{...base,maxWeightPct:'101'}),/0.*100/);assert.throws(()=>previewPortfolioOptimizer(imports,balances,{...base,maxTurnoverPct:'-1'}),/0.*200/);
}));

test('optimizer uses only identity-aligned saved covariance with sufficient samples and hashes',async()=>fixture(async({imports,balances,base})=>{
 const covariance={dataStatus:'historical',currency:'USD',samples:60,instruments:['stock:us:AAPL','stock:us:MU'],covariance:[[0.0004,0],[0,0.0009]],windowStart:'2025-01-01',windowEnd:'2025-12-31',refs:[{instrument:'stock:us:AAPL',id:'snapshot-a',contentHash:'a'.repeat(64)},{instrument:'stock:us:MU',id:'snapshot-b',contentHash:'b'.repeat(64)}]};
 const result=previewPortfolioOptimizer(imports,balances,base,{covariance});assert.equal(result.riskStatus,'historical');assert.ok(result.candidates.every(row=>Number.isFinite(row.dailyVolatilityPct)));assert.equal(result.riskEvidence.samples,60);assert.equal(result.riskEvidence.refs[0].id,'snapshot-a');
 for(const bad of [{...covariance,samples:59},{...covariance,currency:'USDT'},{...covariance,refs:[]},{...covariance,instruments:[...covariance.instruments].reverse()}]){const partial=previewPortfolioOptimizer(imports,balances,base,{covariance:bad});assert.equal(partial.riskStatus,'unknown');assert.ok(partial.candidates.every(row=>row.dailyVolatilityPct===null));}
}));

test('optimizer endpoint is admin-only, rejects client-supplied results and never writes',async()=>fixture(async({state,imports,balances,base})=>{
 const express=require('express'),{createPortfolioOptimizerRouter}=require('../src/web/portfolio-optimizer-routes'),app=express();let calls=0;
 app.use('/optimizer',createPortfolioOptimizerRouter({adminOnly:(req,res)=>{if(req.get('x-role')!=='admin'){res.status(403).json({success:false});return false;}return true;},preview:async input=>{calls++;return previewPortfolioOptimizer(imports,balances,input);}}));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const url='http://127.0.0.1:'+server.address().port+'/optimizer/preview?'+new URLSearchParams(base),audits=state.listAudits(1000).length;assert.equal((await fetch(url,{headers:{'x-role':'guest'}})).status,403);assert.equal((await fetch(url+'&covariance=forged',{headers:{'x-role':'admin'}})).status,400);assert.equal(calls,0);const response=await fetch(url,{headers:{'x-role':'admin'}});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal((await response.json()).data.executionEnabled,false);assert.equal(state.listAudits(1000).length,audits);}
 finally{await new Promise(resolve=>server.close(resolve));}
}));

test('optimizer keeps a feasible unchanged portfolio among its finite candidates and compares multiple constraint sensitivities',async()=>fixture(async({imports,balances,base})=>{
 const result=previewPortfolioOptimizer(imports,balances,{...base,maxWeightPct:'80',cashReservePct:'10',maxTurnoverPct:'0'});
 assert.ok(result.candidates.some(item=>item.feasible&&item.turnoverPct===0));
 assert.equal(new Set(result.candidates.find(item=>item.id==='unchanged').constraints.map(item=>item.reason)).size,4);
 assert.deepEqual(new Set(result.sensitivity.map(item=>item.constraint)),new Set(['maxWeightPct','cashReservePct','maxTurnoverPct','feeBps']));
 assert.match(result.reason,/有限候选/);
}));

test('a zero-turnover limit never accepts even a one-millionth-percent trade',async()=>fixture(async({imports,balances,base})=>{
 const result=previewPortfolioOptimizer(imports,balances,{...base,maxWeightPct:'71.9999995',maxTurnoverPct:'0',feeBps:'0'});
 assert.equal(result.candidates.some(candidate=>candidate.feasible),false);
 assert.ok(result.candidates.some(candidate=>candidate.turnoverPct>0&&candidate.turnoverPct<=0.000001&&candidate.constraints.some(item=>item.id==='turnover'&&item.status==='failed')));
}));

test('optimizer refuses a non-positive-semidefinite covariance even if its diagonal is positive',async()=>fixture(async({imports,balances,base})=>{
 const covariance={dataStatus:'historical',currency:'USD',samples:60,instruments:['stock:us:AAPL','stock:us:MU'],covariance:[[0.0004,0.001],[0.001,0.0004]],refs:[{instrument:'stock:us:AAPL',id:'a',contentHash:'a'.repeat(64)},{instrument:'stock:us:MU',id:'b',contentHash:'b'.repeat(64)}]};
 assert.equal(previewPortfolioOptimizer(imports,balances,base,{covariance}).riskStatus,'unknown');
}));

test('optimizer refuses an asymmetric covariance even when values are small',async()=>fixture(async({imports,balances,base})=>{
 const covariance={dataStatus:'historical',currency:'USD',samples:60,instruments:['stock:us:AAPL','stock:us:MU'],covariance:[[1e-12,9e-11],[0,1e-12]],refs:[{instrument:'stock:us:AAPL',id:'a',contentHash:'a'.repeat(64)},{instrument:'stock:us:MU',id:'b',contentHash:'b'.repeat(64)}]};
 assert.equal(previewPortfolioOptimizer(imports,balances,base,{covariance}).riskStatus,'unknown');
}));

test('optimizer service uses a saved-evidence cutoff and preserves account state',async()=>fixture(async({state,imports,balances,base,version})=>{
 assert.equal(typeof createPortfolioOptimizerService,'function','optimizer service missing');let captured;
 const service=createPortfolioOptimizerService(imports,balances,{},async(_catalog,input)=>{captured=input;return {dataStatus:'unavailable',reason:'没有已保存历史。'};});
 const before=state.listAudits(1000).length,result=await service(base);
 assert.equal(captured.cutoff,'2026-01-01T00:00:00.000Z');assert.deepEqual(captured.instruments,['stock:us:AAPL','stock:us:MU']);
 assert.equal(result.account.contentHash,version.contentHash);assert.equal(result.riskStatus,'unknown');assert.match(result.reason,/没有已保存历史/);assert.doesNotMatch(result.reason,/。，/);assert.equal(state.listAudits(1000).length,before);
}));

test('optimizer service rejects an account version changed while historical evidence is loading',async()=>fixture(async({imports,balances,base})=>{
 const service=createPortfolioOptimizerService(imports,balances,{},async()=>{
  const rows=[{market:'stocks',instrument:'AAPL',currency:'USD',quantity:19,averageCost:80,price:100,fees:0,asOf:'2026-01-02T00:00:00Z',accountSource:'manual',accountId:'main'}];
  const next=await imports.preview({fileName:'new.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'main',expectedVersion:1});
  imports.commit({previewId:next.id,previewHash:next.previewHash,expectedVersion:1,requestId:crypto.randomUUID(),acknowledge:true});
  return {dataStatus:'unavailable',reason:'no history'};
 });
 await assert.rejects(service(base),/版本|变化|重新/);
}));

test('optimizer handles repeating current-weight decimals without rejecting a no-change candidate',async()=>fixture(async({imports,balances,base,version})=>{
 const input={accountSource:'manual',accountId:'main',accountVersionId:version.id,sourceName:'fixture',sourceId:'repeating',currency:'USD',balanceBasis:'total',amount:'550',observedAt:'2026-01-01T00:00:00Z'};
 const preview=balances.preview(input,1),saved=balances.confirm(input,preview.contentHash,1,crypto.randomUUID(),true,preview.confirmationToken,preview.expiresAt);
 const result=previewPortfolioOptimizer(imports,balances,{...base,balanceId:saved.id,maxWeightPct:'80',maxTurnoverPct:'0'});
 const unchanged=result.candidates.find(item=>item.id==='unchanged');assert.ok(unchanged.feasible);assert.equal(unchanged.turnoverPct,0);assert.equal(unchanged.estimatedFees,'0');
}));

test('date-only imported holdings keep timing and historical risk unknown',async()=>fixture(async({imports,balances,base})=>{
 const rows=[{market:'stocks',instrument:'AAPL',currency:'USD',quantity:19,averageCost:80,price:100,fees:0,asOf:'2026-01-02',accountSource:'manual',accountId:'main'}];
 const incoming=await imports.preview({fileName:'date.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'main',expectedVersion:1}),version=imports.commit({previewId:incoming.id,previewHash:incoming.previewHash,expectedVersion:1,requestId:crypto.randomUUID(),acknowledge:true});
 const cashInput={accountSource:'manual',accountId:'main',accountVersionId:version.id,sourceName:'fixture',sourceId:'new-cash',currency:'USD',balanceBasis:'total',amount:'500',observedAt:'2026-01-02T00:00:00Z'},cash=balances.preview(cashInput,1),saved=balances.confirm(cashInput,cash.contentHash,1,crypto.randomUUID(),true,cash.confirmationToken,cash.expiresAt);
 let historyCalls=0;const service=createPortfolioOptimizerService(imports,balances,{},async()=>{historyCalls++;throw Error('date-only holding cannot establish a historical cutoff');});
 const result=await service({...base,balanceId:saved.id});assert.equal(historyCalls,0);assert.equal(result.timingStatus,'unknown');assert.equal(result.riskStatus,'unknown');assert.match(result.reason,/时间|日期|时区/);assert.equal(result.holdingEvidence.find(row=>row.instrument==='stock:us:AAPL').timeEvidence.status,'unknown');
}));

test('an earlier date-only observation prevents claiming the selected holding is time-ordered',async()=>fixture(async({imports,balances,base})=>{
 const add=async(asOf,quantity,expectedVersion)=>{const rows=[{market:'stocks',instrument:'AAPL',currency:'USD',quantity,averageCost:80,price:100,fees:0,asOf,accountSource:'manual',accountId:'main'}],preview=await imports.preview({fileName:'observation.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'main',expectedVersion});return imports.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});};
 await add('2026-01-02',19,1);const version=await add('2026-01-02T12:00:00Z',20,2);
 const cashInput={accountSource:'manual',accountId:'main',accountVersionId:version.id,sourceName:'fixture',sourceId:'ordered-cash',currency:'USD',balanceBasis:'total',amount:'500',observedAt:'2026-01-02T12:00:00Z'},cash=balances.preview(cashInput,1),saved=balances.confirm(cashInput,cash.contentHash,1,crypto.randomUUID(),true,cash.confirmationToken,cash.expiresAt);
 let calls=0;const service=createPortfolioOptimizerService(imports,balances,{},async()=>{calls++;throw Error('unverified observation order must not load history');});
 const result=await service({...base,balanceId:saved.id});assert.equal(calls,0);assert.equal(result.timingStatus,'unknown');assert.equal(result.riskStatus,'unknown');assert.match(result.coverageReason,/顺序|时间/);assert.ok(result.unverifiedTimeEvidence.some(row=>row.timeEvidence.original==='2026-01-02'));
}));

test('optimizer preserves an exact positive total smaller than eight decimal places',async()=>fixture(async({imports,balances})=>{
 const rows=[{market:'stocks',instrument:'AAPL',currency:'USD',quantity:0.000001,averageCost:0.00000001,price:0.00000001,fees:0,asOf:'2026-01-01T00:00:00Z',accountSource:'manual',accountId:'tiny'}];
 const imported=await imports.preview({fileName:'tiny.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'tiny',expectedVersion:0}),version=imports.commit({previewId:imported.id,previewHash:imported.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true});
 const input={accountSource:'manual',accountId:'tiny',accountVersionId:version.id,sourceName:'fixture',sourceId:'tiny-cash',currency:'USD',balanceBasis:'total',amount:'0.00000000000001',observedAt:'2026-01-01T00:00:00Z'},cash=balances.preview(input,0),saved=balances.confirm(input,cash.contentHash,0,crypto.randomUUID(),true,cash.confirmationToken,cash.expiresAt);
 const result=previewPortfolioOptimizer(imports,balances,{accountSource:'manual',accountId:'tiny',balanceId:saved.id,market:'stocks',currency:'USD',maxWeightPct:'100',cashReservePct:'50',maxTurnoverPct:'0',feeBps:'0'});
 assert.equal(result.totalValue,'0.00000000000002');assert.equal(result.candidates[0].turnoverPct,0);
}));
