const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
require('ts-node/register/transpile-only');
const express=require('express');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger');
const {BalanceObservations}=require('../src/features/portfolio-balance-observations');
const {previewPortfolioHedging}=require('../src/features/portfolio-hedging');
const {calculateOptionPayoff,calculateOptionScenario,calculateProtectivePutScenario}=require('../src/features/options-market');
const {createPortfolioHedgingRouter}=require('../src/web/portfolio-hedging-routes');

const stable=value=>Array.isArray(value)?`[${value.map(stable).join(',')}]`:value&&typeof value==='object'?`{${Object.entries(value).sort(([left],[right])=>left.localeCompare(right)).map(([key,item])=>`${JSON.stringify(key)}:${stable(item)}`).join(',')}}`:JSON.stringify(value);
const hash=value=>crypto.createHash('sha256').update(stable(value)).digest('hex');
const fetchedAt='2026-01-01T00:00:00.000Z',expiry=Date.parse('2026-12-18T00:00:00.000Z');
const quote=(overrides={})=>({instrumentName:'AAPL261218P00100000',strike:100,optionType:'put',markPrice:4.9,premiumUsd:null,impliedVolPct:40,bidPrice:4.8,askPrice:5,spreadPct:4.081632653,volume:3,volumeUsd:null,openInterest:4,quoteTime:'2025-12-31T23:59:00.000Z',...overrides});
const chainFor=(rows=[quote()],overrides={})=>{
 const snapshot={source:'CBOE delayed fixture',asset:'AAPL',market:'us_equity',fetchedAt,spot:100,expiries:[{expiryMs:expiry,rows}],...overrides.snapshot};
 return {id:overrides.id||'option_snapshot_hedge',instrument:overrides.instrument||'option:cboe:AAPL',underlyingMarket:overrides.underlyingMarket||'stocks',source:snapshot.source,fetchedAt:overrides.topLevelFetchedAt||snapshot.fetchedAt,contentHash:hash(snapshot),snapshot};
};

async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-hedging-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir),now=()=>Date.parse('2026-03-01T00:00:00.000Z');
 const resolve=(market,symbol)=>market==='stocks'&&['AAPL','MU'].includes(symbol)?{id:'stock:us:'+symbol,symbol}:market==='crypto'&&symbol==='BTCUSDT'?{id:'crypto:binance:BTCUSDT',symbol}:null;
 const imports=new PortfolioImportLedgerStore(state,{resolve},now),account=(source,id)=>{const row=imports.current(source,id).version;return row?{id:row.id,number:row.number,contentHash:row.contentHash}:null},balances=new BalanceObservations(state,{account},now);
 const importRows=async(rows,expectedVersion=0)=>{
  const preview=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'main',expectedVersion});
  return imports.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});
 };
 const imported=await importRows([
  {market:'stocks',instrument:'AAPL',currency:'USD',quantity:10,averageCost:80,price:100,fees:0,asOf:'2026-01-01T00:00:00.000Z',accountSource:'manual',accountId:'main'},
  {market:'crypto',instrument:'BTCUSDT',currency:'USDT',quantity:2,averageCost:90,price:100,fees:0,asOf:'2026-01-01T00:00:00.000Z',accountSource:'manual',accountId:'main'},
 ]);
 const saveBalance=(amount='500',currency='USD',overrides={})=>{
  const revision=balances.list('manual','main').revision,input={accountSource:'manual',accountId:'main',accountVersionId:imported.id,sourceName:'statement',sourceId:'balance-'+revision+'-'+currency,currency,balanceBasis:'total',amount,observedAt:'2026-01-01T00:00:00.000Z',...overrides},preview=balances.preview(input,revision);
  return balances.confirm(input,preview.contentHash,revision,crypto.randomUUID(),true,preview.confirmationToken,preview.expiresAt);
 };
 const savedUsd=saveBalance(),savedUsdt=saveBalance('100','USDT');
 const goodChain=chainFor();
 const run=(input,extraChains={},extraDeps={})=>previewPortfolioHedging(imports,balances,{
  accountSource:'manual',accountId:'main',balanceId:savedUsd.id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100',...input,
 },{
  loadOptionSnapshot:id=>id===goodChain.id?goodChain:extraChains[id]||null,
  isRegisteredOptionIdentity:identity=>identity==='option:cboe:AAPL',
  now:()=>Date.parse(fetchedAt)+60000,
  ...extraDeps,
 });
 try{return await work({state,imports,balances,imported,savedUsd,savedUsdt,goodChain,run,saveBalance,importRows});}
 finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}

test('hedging compares reduction, cash buffer and a saved protective put without creating orders',async()=>fixture(async({run,goodChain,savedUsd,balances,imports,imported})=>{
 const beforeVersion=imports.current('manual','main').version.contentHash,beforeBalances=balances.list('manual','main').revision;
 const result=run({option:{snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'5',ratePct:'3',dividendYieldPct:'1',feePerContractUsd:'1'}});
 assert.equal(result.timingStatus,'aligned');assert.equal(result.partial,false,result.unavailable.join('|'));assert.equal(result.executionEnabled,false);assert.equal(result.orderChanges,0);assert.equal(result.fullModel,false);
 assert.equal(result.baseline.modeledPnl,-100);
 const reduction=result.scenarios.find(row=>row.id==='reduce');assert.equal(reduction.modeledPnl,-55);assert.equal(reduction.cashRaised,495);assert.equal(reduction.lossReductionVsBaseline,45);
 const cash=result.scenarios.find(row=>row.id==='cash');assert.equal(cash.modeledPnl,-100);assert.equal(cash.coveragePct,100);
 const put=result.scenarios.find(row=>row.id==='protective-option');assert.equal(put.status,'modeled');assert.equal(put.option.snapshotHash,goodChain.contentHash);assert.equal(put.option.snapshotSpot,100);assert.equal(put.option.positionPrice,100);assert.match(result.contentHash,/^[a-f0-9]{64}$/);
 assert.equal(imports.current('manual','main').version.contentHash,beforeVersion);assert.equal(balances.list('manual','main').revision,beforeBalances);
 assert.equal(savedUsd.preview.account.id,imported.id);
}));

test('existing multi-leg payoff and scenario interfaces retain their two-leg minimum',()=>{
 const nowMs=Date.parse(fetchedAt),row={...quote(),expiryMs:expiry,quoteQuality:{status:'quoted'}},input={spot:100,multiplier:100,legs:[{row,action:'buy',contracts:1}],nowMs,underlyingSymbol:'AAPL'},scenario={spotShockPct:0,elapsedDays:0,ivShiftPctPoints:0,ratePct:0,dividendYieldPct:0,feePerContractUsd:0};
 assert.throws(()=>calculateOptionPayoff(input),/2–4/);assert.throws(()=>calculateOptionScenario({...input,scenario}),/2–4/);
 assert.equal(typeof calculateProtectivePutScenario,'function');assert.throws(()=>calculateProtectivePutScenario({...input,legs:[{row:{...row,optionType:'call'},action:'buy',contracts:1}],scenario}),/看跌/);assert.throws(()=>calculateProtectivePutScenario({...input,legs:[{row,action:'sell',contracts:1}],scenario}),/买入/);
});

test('missing options are explicitly partial while zero shock and zero fee do not invent a hedge',async()=>fixture(async({run})=>{
 const result=run({shockPct:'0',reducePct:'50',feeBps:'0'});
 assert.equal(result.partial,true);assert.equal(result.baseline.modeledPnl,0);assert.equal(result.scenarios.find(row=>row.id==='reduce').modeledPnl,0);assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'unavailable');assert.match(result.unavailable[0],/未选择/);
}));

test('data-lake ISO normalization is compared by instant rather than string spelling',async()=>fixture(async({run})=>{
 const normalized=chainFor([quote()],{id:'normalized-fetch-time',snapshot:{fetchedAt:'2026-01-01T00:00:00Z'},topLevelFetchedAt:'2026-01-01T00:00:00.000Z'});
 const selection={snapshotId:normalized.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const result=run({option:selection},{[normalized.id]:normalized});
 assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'modeled',result.unavailable.join('|'));
}));

test('saved snapshot hash uses data-lake canonical ordering even for numeric metadata keys',async()=>fixture(async({run})=>{
 const chain=chainFor([quote()],{id:'numeric-metadata',snapshot:{metadata:{'2':'two','10':'ten'}}}),option={snapshotId:chain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const result=run({option},{[chain.id]:chain});assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'modeled',result.unavailable.join('|'));
}));

test('option quality derives spread from bid and ask even when saved spread is inaccurate',async()=>fixture(async({run})=>{
 const chain=chainFor([quote({bidPrice:1,askPrice:5,spreadPct:0})],{id:'wide-spread'}),option={snapshotId:chain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const result=run({option},{[chain.id]:chain});assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'unavailable');assert.match(result.unavailable.join('|'),/质量/);
}));

test('protective option refuses a stale or future snapshot but leaves the other previews available',async()=>fixture(async({run,goodChain})=>{
 const option={snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 for(const now of [Date.parse(fetchedAt)+300001,Date.parse(fetchedAt)-1]){
  const result=run({option},{},{now:()=>now});
  assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'unavailable');
  assert.match(result.unavailable.join('|'),/快照.*过期|快照.*未来/);
  assert.equal(result.scenarios.find(row=>row.id==='reduce').status,'modeled');
 }
}));

test('a saved quote without a source time uses capture time without inventing a source timestamp',async()=>fixture(async({run})=>{
 const withoutTime=quote();delete withoutTime.quoteTime;
 const chain=chainFor([withoutTime],{id:'no-source-quote-time'}),option={snapshotId:chain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const put=run({option},{[chain.id]:chain}).scenarios.find(row=>row.id==='protective-option');
 assert.equal(put.status,'modeled');assert.equal(put.option.quoteTime,null);assert.equal(put.option.quoteTimeBasis,'capture');assert.match(put.reason,/来源报价时间未知/);
}));

test('protective option discloses cash shortfall and excess nominal coverage without claiming zero remaining risk',async()=>fixture(async({run,goodChain})=>{
 const option={snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'1'};
 const put=run({option}).scenarios.find(row=>row.id==='protective-option');
 assert.equal(put.status,'modeled');assert.equal(put.option.fundingStatus,'insufficient');assert.equal(put.option.fundingShortfall,1);
 assert.equal(put.option.excessCoverage,90);assert.equal(put.remainingExposure,null);assert.match(put.reason,/名义覆盖/);
}));

test('protective option does not combine two different underlying prices into one PnL',async()=>fixture(async({run})=>{
 const chain=chainFor([quote()],{id:'different-spot',snapshot:{spot:105}}),option={snapshotId:chain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const result=run({option},{[chain.id]:chain});assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'unavailable');assert.match(result.unavailable.join('|'),/价格.*不一致/);
}));

test('different position and option capture times are reported as partial evidence',async()=>fixture(async({run})=>{
 const later='2026-01-01T00:01:00.000Z',chain=chainFor([quote()],{id:'later-option',topLevelFetchedAt:later,snapshot:{fetchedAt:later}}),option={snapshotId:chain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const result=run({option},{[chain.id]:chain});assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'modeled');assert.equal(result.timingStatus,'partial');assert.equal(result.partial,true);assert.match(result.timingReason,/期权.*持仓.*时点/);
}));

test('account, balance, market and currency evidence must align exactly',async()=>fixture(async({run,savedUsdt,saveBalance})=>{
 const available=saveBalance('500','USD',{balanceBasis:'available'});
 assert.throws(()=>run({balanceId:available.id}),/总现金/);
 assert.throws(()=>run({market:'crypto',instrument:'crypto:binance:BTCUSDT',balanceId:savedUsdt.id,option:{snapshotId:'anything',contract:'anything',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'}}),/只支持现金股票/);
 assert.throws(()=>run({market:'crypto',instrument:'crypto:binance:BTCUSDT'}),/没有所选持仓/);
 assert.throws(()=>run({balanceId:'missing'}),/余额观察/);
 assert.throws(()=>run({market:'stocks',instrument:'crypto:binance:BTCUSDT'}),/身份.*市场/);
}));

test('protective options reject wrong side, stale quotes, incomplete quality, bad IV, expiry and duplicate identities',async()=>fixture(async({run,goodChain})=>{
 const selected={snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'};
 const variants={
  call:chainFor([quote({optionType:'call'})],{id:'call'}),
  stale:chainFor([quote({quoteTime:'2025-12-31T23:50:00.000Z'})],{id:'stale'}),
  unquoted:chainFor([quote({bidPrice:0})],{id:'unquoted'}),
  badiv:chainFor([quote({impliedVolPct:null})],{id:'badiv'}),
  expired:chainFor([quote()],{id:'expired',snapshot:{expiries:[{expiryMs:Date.parse('2025-12-31T00:00:00.000Z'),rows:[quote()]}]}}),
  duplicate:chainFor([quote(),quote()],{id:'duplicate'}),
 };
 for(const [id,result] of Object.entries({call:run({option:{...selected,snapshotId:'call'}},variants),stale:run({option:{...selected,snapshotId:'stale'}},variants),unquoted:run({option:{...selected,snapshotId:'unquoted'}},variants),badiv:run({option:{...selected,snapshotId:'badiv'}},variants),expired:run({option:{...selected,snapshotId:'expired'}},variants),duplicate:run({option:{...selected,snapshotId:'duplicate'}},variants)})){
  assert.equal(result.scenarios.find(row=>row.id==='protective-option').status,'unavailable',id);assert.equal(result.partial,true,id);
 }
 assert.match(run({option:{...selected,snapshotId:'stale'}},variants).unavailable[0],/报价/);
 assert.match(run({option:{...selected,snapshotId:'badiv'}},variants).unavailable[0],/IV/);
}));

test('route requires admin, CSRF and rejects client-supplied result fields',async()=>fixture(async({run,goodChain})=>{
 const app=express();app.use(express.json());
 app.use('/api/research/portfolio-hedging',createPortfolioHedgingRouter({
  adminOnly:(req,res)=>{if(req.headers['x-role']!=='admin'){res.status(403).json({success:false,reason:'仅管理员'});return false;}return true;},
  csrfValid:req=>req.headers['x-csrf-token']==='valid',
  preview:body=>run(body,{[goodChain.id]:goodChain}),
 }));
 const server=http.createServer(app);await new Promise(resolve=>server.listen(0,resolve));
 const base='http://127.0.0.1:'+server.address().port+'/api/research/portfolio-hedging/preview',body={accountSource:'manual',accountId:'main',balanceId:'fixture',market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'25'};
 try{
  let response=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,403);
  response=await fetch(base,{method:'POST',headers:{'content-type':'application/json','x-role':'admin'},body:JSON.stringify(body)});assert.equal(response.status,403);
  response=await fetch(base,{method:'POST',headers:{'content-type':'application/json','x-role':'admin','x-csrf-token':'valid'},body:JSON.stringify({...body,balanceId:'missing',executionEnabled:true})});assert.equal(response.status,400);assert.equal((await response.json()).orderChanges,0);
 }finally{server.close();}
}));

test('malformed and overflowing assumptions are rejected without publishing a partial result',async()=>fixture(async({run})=>{
 assert.throws(()=>run({unexpected:true}),/字段/);assert.throws(()=>run({shockPct:'-20.1'}),/-20/);assert.throws(()=>run({reducePct:'100.1'}),/0–100/);assert.throws(()=>run({feeBps:'10001'}),/10000/);
 assert.throws(()=>run({option:{snapshotId:'x',contract:'y',contracts:'1.5',multiplier:'100',elapsedDays:'0',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'0'}}),/整数/);
 assert.throws(()=>run({shockPct:'1e309'}),/十进制/);
}));
