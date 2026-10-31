const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
require('ts-node/register/transpile-only');
const {DataLakeCatalog}=require('../src/storage/data-lake');
let loadOptimizerHistory;
try { ({loadOptimizerHistory}=require('../src/features/portfolio-optimizer-history')); } catch(error) { if(error.code!=='MODULE_NOT_FOUND')throw error; }

async function fixture(work,options={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mm-optimizer-history-'));
 const catalog=new DataLakeCatalog({lakeRoot:path.join(root,'lake'),databasePath:path.join(root,'catalog.sqlite')});
 const parts=[];
 try{
  for(const [index,symbol] of ['AAPL','MU'].entries()){
   catalog.registerInstrument({type:'stock',venue:'us',symbol,title:symbol,aliases:[]});
   const now=Date.now(),rows=Array.from({length:82},(_,i)=>{const close=100+i*(index+1)*0.3+Math.sin(i/3+index);return {timestamp:new Date(now-(82-i)*86400000).toISOString(),open:close,high:close+1,low:close-1,close,volume:1};});
   parts.push(await catalog.stageBars({market:'stocks',dataset:'bars',instrument:symbol,timeframe:'1d',source:'optimizer-fixture',publishedAt:new Date(now-3600000).toISOString(),adjustment:options.adjustment||'adjusted',units:{price:index===1&&options.secondCurrency?'EUR':'USD'},rows}));
  }
  for(const symbol of ['AAPL','MU'])await catalog.queryBarsAsOf({market:'stocks',instrument:symbol,timeframe:'1d',asOf:new Date().toISOString()});
  const input={market:'stocks',instruments:['stock:us:AAPL','stock:us:MU'],currency:'USD',cutoff:new Date().toISOString()};
  await work({root,catalog,parts,input});
 }finally{catalog.close();fs.rmSync(root,{recursive:true,force:true});}
}

test('optimizer derives aligned risk from verified saved snapshots without creating snapshots',async()=>fixture(async({catalog,input})=>{
 assert.equal(typeof loadOptimizerHistory,'function','saved-history loader missing');
 const before=catalog.listSnapshots().map(row=>row.id),result=await loadOptimizerHistory(catalog,input);
 assert.equal(result.dataStatus,'historical',result.reason);assert.ok(result.samples>=60);assert.equal(result.covariance.length,2);
 assert.deepEqual(result.refs.map(ref=>ref.instrument),input.instruments);assert.ok(result.refs.every(ref=>/^[a-f0-9]{64}$/.test(ref.contentHash)));
 assert.deepEqual(catalog.listSnapshots().map(row=>row.id),before);
}));

test('real saved portfolio and verified snapshot history produce a read-only risk preview',async()=>fixture(async({root,catalog})=>{
 const crypto=require('node:crypto'),{SQLiteStateStore}=require('../src/storage/sqlite-state'),{PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger'),{BalanceObservations}=require('../src/features/portfolio-balance-observations'),{createPortfolioOptimizerService}=require('../src/features/portfolio-optimizer-service');
 const state=new SQLiteStateStore(path.join(root,'portfolio.sqlite'),root),imports=new PortfolioImportLedgerStore(state,{resolve:(market,symbol)=>catalog.resolveInstrument(market,symbol)}),account=(source,id)=>{const value=imports.current(source,id).version;return value?{id:value.id,number:value.number,contentHash:value.contentHash}:null;},balances=new BalanceObservations(state,{account});
 try{
  const observedAt=new Date().toISOString(),rows=['AAPL','MU'].map(instrument=>({market:'stocks',instrument,currency:'USD',quantity:1,averageCost:90,price:100,fees:0,asOf:observedAt,accountSource:'manual',accountId:'current'}));
  const imported=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId:'current',expectedVersion:0}),version=imports.commit({previewId:imported.id,previewHash:imported.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true});
  const balanceInput={accountSource:'manual',accountId:'current',accountVersionId:version.id,sourceName:'fixture',sourceId:'cash',currency:'USD',balanceBasis:'total',amount:'100',observedAt};
  const cash=balances.preview(balanceInput,0),saved=balances.confirm(balanceInput,cash.contentHash,0,crypto.randomUUID(),true,cash.confirmationToken,cash.expiresAt),before=catalog.listSnapshots().map(row=>row.id),audits=state.listAudits(1000).length;
  const result=await createPortfolioOptimizerService(imports,balances,catalog)({accountSource:'manual',accountId:'current',balanceId:saved.id,market:'stocks',currency:'USD',maxWeightPct:'50',cashReservePct:'10',maxTurnoverPct:'100',feeBps:'5'});
  assert.equal(result.riskStatus,'historical',result.reason);assert.equal(result.riskEvidence.refs.length,2);assert.ok(result.candidates.every(candidate=>Number.isFinite(candidate.dailyVolatilityPct)));assert.equal(result.executionEnabled,false);assert.deepEqual(catalog.listSnapshots().map(row=>row.id),before);assert.equal(state.listAudits(1000).length,audits);
 }finally{state.close();}
}));

test('optimizer keeps risk unknown for missing currency, unavailable point-in-time evidence and tampered files',async()=>fixture(async({catalog,parts,input})=>{
 assert.equal((await loadOptimizerHistory(catalog,{...input,currency:'EUR'})).dataStatus,'unavailable');
 assert.equal((await loadOptimizerHistory(catalog,{...input,cutoff:new Date(Date.now()-3600000).toISOString()})).dataStatus,'unavailable');
 fs.appendFileSync(parts[0].path,'tampered');
 const result=await loadOptimizerHistory(catalog,input);assert.equal(result.dataStatus,'unavailable');assert.match(result.reason,/快照|Hash|校验/);
}));

test('optimizer does not invent comparable risk when adjustment or currency evidence differs',async()=>{
 await fixture(async({catalog,input})=>{const result=await loadOptimizerHistory(catalog,input);assert.equal(result.dataStatus,'unavailable');assert.match(result.reason,/复权|口径/);},{adjustment:'unknown'});
 await fixture(async({catalog,input})=>{const result=await loadOptimizerHistory(catalog,input);assert.equal(result.dataStatus,'unavailable');assert.match(result.reason,/币种/);},{secondCurrency:true});
});

test('crypto risk remains unknown when the saved source does not establish its exchange',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mm-optimizer-venue-')),catalog=new DataLakeCatalog({lakeRoot:path.join(root,'lake'),databasePath:path.join(root,'catalog.sqlite')});
 try{
  catalog.registerInstrument({type:'crypto',venue:'binance',symbol:'BTCUSDT',title:'BTCUSDT',aliases:[]});
  const now=Date.now(),rows=Array.from({length:70},(_,i)=>({timestamp:new Date(now-(70-i)*86400000).toISOString(),open:100+i,high:101+i,low:99+i,close:100+i,volume:1}));
  await catalog.stageBars({market:'crypto',dataset:'bars',instrument:'BTCUSDT',timeframe:'1d',source:'unidentified-exchange',publishedAt:new Date(now-3600000).toISOString(),adjustment:'unadjusted',units:{price:'USDT'},rows});
  await catalog.queryBarsAsOf({market:'crypto',instrument:'BTCUSDT',timeframe:'1d',asOf:new Date().toISOString()});
  const result=await loadOptimizerHistory(catalog,{market:'crypto',instruments:['crypto:binance:BTCUSDT'],currency:'USDT',cutoff:new Date().toISOString()});
  assert.equal(result.dataStatus,'unavailable');assert.match(result.reason,/交易所|来源/);
 }finally{catalog.close();fs.rmSync(root,{recursive:true,force:true});}
});
