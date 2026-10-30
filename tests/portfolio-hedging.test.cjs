const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
require('ts-node/register/transpile-only');
const express=require('express');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger');
const {BalanceObservations}=require('../src/features/portfolio-balance-observations');
const {previewPortfolioHedging}=require('../src/features/portfolio-hedging');
const {calculateOptionPayoff,calculateOptionScenario,calculateProtectivePutScenario}=require('../src/features/options-market');
const {createPortfolioHedgingRouter}=require('../src/web/portfolio-hedging-routes');
let PortfolioHedgeStore;try{({PortfolioHedgeStore}=require('../src/features/portfolio-hedge-store'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}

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

test('confirmed hedge assumptions retain evidence and support idempotent retry after restart',async()=>fixture(async({state,run,goodChain,imports,balances})=>{
 assert.equal(typeof PortfolioHedgeStore,'function','hedge assumption history missing');let clock=Date.parse(fetchedAt)+60000;
 const input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100',option:{snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'1'}};
 const preview=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,preview,()=>clock),p=store.preview(input),audits=state.listAudits(1000).length,version=imports.current('manual','main').version.contentHash;
 assert.equal(p.expectedRevision,0);assert.equal(p.scenarios.find(row=>row.id==='protective-option').status,'modeled');assert.equal(store.list('manual','main').revision,0);
 assert.throws(()=>store.confirm(input,p.contentHash,0,'hedge-save-1',false,p.confirmationToken,p.expiresAt,'admin'),/同意|确认/);
 clock+=1000;const saved=store.confirm(input,p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin');assert.equal(saved.revision,1);assert.equal(saved.preview.contentHash,p.contentHash);assert.equal(saved.preview.optionSnapshotHash,undefined);assert.equal(saved.preview.scenarios.find(row=>row.id==='protective-option').option.snapshotHash,goodChain.contentHash);assert.equal(state.listAudits(1000).length,audits+1);
 clock+=360000;const reopened=new PortfolioHedgeStore(state,preview,()=>clock);assert.deepEqual(reopened.confirm(input,p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin'),saved);assert.equal(reopened.get('manual','main',saved.id).evidenceStatus,'needs_review');assert.equal(imports.current('manual','main').version.contentHash,version);assert.equal(state.get('paper-ledger'),null);
}));

test('hedge confirmation rejects tampering, stale evidence and competing revisions',async()=>fixture(async({state,run,balances})=>{
 assert.equal(typeof PortfolioHedgeStore,'function','hedge assumption history missing');let clock=Date.parse(fetchedAt)+60000;const preview=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,preview,()=>clock),input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100'},p=store.preview(input);
 assert.throws(()=>store.confirm({...input,reducePct:'49'},p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin'),/凭据|Hash|预览/);assert.throws(()=>store.confirm(input,p.contentHash,0,'hedge-save-1',true,'0'.repeat(64),p.expiresAt,'admin'),/凭据/);
 const saved=store.confirm(input,p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin');assert.throws(()=>store.confirm(input,p.contentHash,0,'hedge-save-2',true,p.confirmationToken,p.expiresAt,'admin'),/版本/);assert.throws(()=>store.confirm({...input,reducePct:'49'},p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin'),/幂等/);assert.equal(store.list('manual','main').revision,1);assert.throws(()=>store.get('manual','other',saved.id),/不存在/);
 const another=store.preview(input);clock=another.expiresAt+1;assert.throws(()=>store.confirm(input,another.contentHash,1,'hedge-save-3',true,another.confirmationToken,another.expiresAt,'admin'),/过期/);
}));

test('hedge confirmation rolls back on audit failure',async()=>fixture(async({state,run,balances})=>{
 assert.equal(typeof PortfolioHedgeStore,'function','hedge assumption history missing');const clock=Date.parse(fetchedAt)+60000,preview=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,preview,()=>clock),input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100'},p=store.preview(input),failing={get:state.get.bind(state),set:state.set.bind(state),transaction:state.transaction.bind(state),get health(){return state.health;},appendAudit:()=>{throw Error('injected audit failure');}};
 const bad=new PortfolioHedgeStore(failing,preview,()=>clock),bp=bad.preview(input);assert.throws(()=>bad.confirm(input,bp.contentHash,0,'hedge-fail-1',true,bp.confirmationToken,bp.expiresAt,'admin'),/injected audit failure/);assert.equal(store.list('manual','main').revision,0);assert.equal(store.confirm(input,p.contentHash,0,'hedge-save-1',true,p.confirmationToken,p.expiresAt,'admin').revision,1);
}));

test('hedge history detects record tampering and refuses a changed account before confirmation',async()=>fixture(async({state,run,balances,importRows})=>{
 const clock=Date.parse(fetchedAt)+60000,calculate=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,calculate,()=>clock),input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100'},p=store.preview(input),saved=store.confirm(input,p.contentHash,0,'hedge-tamper-1',true,p.confirmationToken,p.expiresAt,'admin'),pending=store.preview(input);
 const key='portfolio-hedge-assumptions:v1:'+saved.accountKey,original=state.get(key),altered=structuredClone(original);altered.records[0].preview.position.quantity=999;state.set(key,altered);assert.throws(()=>store.list('manual','main'),/Hash|记录/);state.set(key,original);
 await importRows([{market:'stocks',instrument:'AAPL',currency:'USD',quantity:11,averageCost:80,price:100,fees:0,asOf:'2026-01-02T00:00:00.000Z',accountSource:'manual',accountId:'main'}],1);
 assert.throws(()=>store.confirm(input,pending.contentHash,1,'hedge-stale-1',true,pending.confirmationToken,pending.expiresAt,'admin'),/账户|版本|余额/);assert.equal(store.get('manual','main',saved.id).evidenceStatus,'needs_review');
}));

test('hedge confirmation rechecks the option snapshot and rejects expiry before the preview token expires',async()=>fixture(async({state,run,balances,goodChain})=>{
 let clock=Date.parse(fetchedAt)+60000;const calculate=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,calculate,()=>clock),input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100',option:{snapshotId:goodChain.id,contract:'AAPL261218P00100000',contracts:'1',multiplier:'100',elapsedDays:'1',ivShiftPctPoints:'0',ratePct:'0',dividendYieldPct:'0',feePerContractUsd:'1'}},p=store.preview(input);
 goodChain.snapshot.spot=101;assert.throws(()=>store.confirm(input,p.contentHash,0,'hedge-stale-1',true,p.confirmationToken,p.expiresAt,'admin'),/Hash|证据/);goodChain.snapshot.spot=100;
 clock=Date.parse(fetchedAt)+300001;assert.ok(clock<p.expiresAt);assert.throws(()=>store.confirm(input,p.contentHash,0,'hedge-stale-1',true,p.confirmationToken,p.expiresAt,'admin'),/Hash|证据/);assert.equal(store.list('manual','main').revision,0);
}));

test('two independent connections cannot confirm different hedges at the same revision',async()=>fixture(async({state,run,balances})=>{
 const clock=Date.parse(fetchedAt)+60000,calculate=body=>run(body,{}, {now:()=>clock}),other=new SQLiteStateStore(state.health.databasePath,path.dirname(state.health.databasePath));
 try{const one=new PortfolioHedgeStore(state,calculate,()=>clock),two=new PortfolioHedgeStore(other,calculate,()=>clock),input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100'},first=one.preview(input),second=two.preview({...input,reducePct:'25'});
  one.confirm(input,first.contentHash,0,'hedge-race-1',true,first.confirmationToken,first.expiresAt,'admin');assert.throws(()=>two.confirm({...input,reducePct:'25'},second.contentHash,0,'hedge-race-2',true,second.confirmationToken,second.expiresAt,'admin'),/版本/);assert.equal(two.list('manual','main').revision,1);
 }finally{other.close();}
}));

test('hedge history routes require admin, CSRF, explicit confirmation, version and idempotency',async()=>fixture(async({state,run,balances})=>{
 const clock=Date.parse(fetchedAt)+60000,calculate=body=>run(body,{}, {now:()=>clock}),store=new PortfolioHedgeStore(state,calculate,()=>clock),app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={role:req.get('x-role'),user:'fixture-admin'};next();});
 app.use('/hedge',createPortfolioHedgingRouter({adminOnly:(req,res)=>{if(req.user.role!=='admin'){res.status(403).json({success:false});return false;}return true;},csrfValid:req=>req.get('x-csrf')==='yes',preview:calculate,store}));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{
  const base='http://127.0.0.1:'+server.address().port+'/hedge',input={accountSource:'manual',accountId:'main',balanceId:balances.list('manual','main').records[0].id,market:'stocks',instrument:'stock:us:AAPL',shockPct:'-10',reducePct:'50',feeBps:'100'},headers={'content-type':'application/json','x-role':'admin','x-csrf':'yes'},post=(path,body,h=headers)=>fetch(base+path,{method:'POST',headers:h,body:JSON.stringify(body)});
  assert.equal((await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'guest'}})).status,403);assert.equal((await post('/preview',input,{...headers,'x-csrf':'no'})).status,403);
  const previewResponse=await post('/preview',input);assert.equal(previewResponse.status,200);const preview=(await previewResponse.json()).data,body={input,previewHash:preview.contentHash,confirmationToken:preview.confirmationToken,expiresAt:preview.expiresAt,acknowledge:true},confirmHeaders={...headers,'if-match':String(preview.expectedRevision),'idempotency-key':'hedge-route-1'};
  assert.equal((await post('/confirm',{...body,acknowledge:'true'},confirmHeaders)).status,400);assert.equal((await post('/confirm',body,{...confirmHeaders,'if-match':'bad'})).status,400);assert.equal((await post('/confirm',body,{...confirmHeaders,'x-role':'guest'})).status,403);
  const confirmed=await post('/confirm',body,confirmHeaders);assert.equal(confirmed.status,200);const record=(await confirmed.json()).data;assert.equal(record.revision,1);assert.deepEqual((await (await post('/confirm',body,confirmHeaders)).json()).data,record);assert.equal((await post('/confirm',body,{...confirmHeaders,'idempotency-key':'hedge-route-2'})).status,409);
  const list=await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(list.status,200);assert.match(list.headers.get('cache-control'),/no-store/);assert.equal((await list.json()).data.revision,1);const detail=await fetch(base+'/'+record.id+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(detail.status,200);assert.equal((await detail.json()).data.evidenceStatus,'current');
 }finally{await new Promise(resolve=>server.close(resolve));}
}));
