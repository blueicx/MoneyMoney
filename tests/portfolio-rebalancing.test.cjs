const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger');
const {BalanceObservations}=require('../src/features/portfolio-balance-observations');
const {latestRebalanceRows,previewPortfolioRebalancing}=require('../src/features/portfolio-rebalancing');

async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-rebalance-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir),now=()=>Date.parse('2026-03-01T00:00:00Z');
 const resolve=(market,symbol)=>market==='stocks'&&['AAPL','MU'].includes(symbol)?{id:'stock:us:'+symbol,symbol}:null;
 const imports=new PortfolioImportLedgerStore(state,{resolve},now),account=(source,id)=>{const row=imports.current(source,id).version;return row?{id:row.id,number:row.number,contentHash:row.contentHash}:null;},balances=new BalanceObservations(state,{account},now);
 async function importRows(rows,expectedVersion=0,accountId='main'){
  const p=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId,expectedVersion});return imports.commit({previewId:p.id,previewHash:p.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});
 }
 const row=(symbol,at,quantity,price,accountId='main')=>({market:'stocks',instrument:symbol,currency:'USD',quantity,averageCost:80,price,fees:0,asOf:at,accountSource:'manual',accountId});
 const version=await importRows([row('AAPL','2026-01-01T00:00:00Z',10,100),row('MU','2026-01-01T00:00:00Z',10,100)]);
 function balance(amount='500',overrides={}){
  const revision=balances.list('manual','main').revision,input={accountSource:'manual',accountId:'main',accountVersionId:version.id,sourceName:'用户余额',sourceId:'balance-'+revision,currency:'USD',balanceBasis:'total',amount,observedAt:'2026-01-01T00:00:00Z',...overrides},p=balances.preview(input,revision);
  return balances.confirm(input,p.contentHash,revision,crypto.randomUUID(),true,p.confirmationToken,p.expiresAt);
 }
 const run=(balanceId,targets,options={})=>previewPortfolioRebalancing(imports,balances,{accountSource:'manual',accountId:'main',balanceId,market:'stocks',currency:'USD',targets,...options});
 try{return await work({state,imports,balances,version,row,importRows,balance,run});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}

test('target weights produce a precise read-only trade list, cash reserve and aligned risk comparison',async()=>fixture(async({balance,run})=>{
 const saved=balance(),result=run(saved.id,{'stock:us:AAPL':'30','stock:us:MU':'20'},{cashReservePct:'20',driftThresholdPct:'1',minAdjustmentAmount:'1',feeBps:'100',covariance:{dataStatus:'historical',instruments:['stock:us:AAPL','stock:us:MU'],covariance:[[0.0004,0],[0,0.0004]]}});
 assert.equal(result.feasible,true);assert.equal(result.totalValue,'2500');assert.equal(result.holdingsValue,'2000');assert.equal(result.cashBefore,'500');assert.equal(result.cashReserveAmount,'500');assert.equal(result.cashProjectedAfterFees,'1242.5');assert.equal(result.estimatedFees,'7.5');assert.equal(result.timingStatus,'aligned');assert.equal(result.orderChanges,0);assert.equal(result.executionEnabled,false);assert.equal(result.fullModel,false);
 assert.deepEqual(result.positions.map(row=>[row.instrument,row.side,row.deltaValue]),[['stock:us:AAPL','sell','-250'],['stock:us:MU','sell','-500']]);assert.equal(result.before.largestWeightPct,40);assert.equal(result.after.largestWeightPct,30);assert.ok(Math.abs(result.before.dailyVolatilityPct-1.131371)<0.00001);assert.ok(Math.abs(result.after.dailyVolatilityPct-.72111)<0.00001);assert.match(result.contentHash,/^[a-f0-9]{64}$/);
}));

test('drift and minimum amount suppress small trades; missing covariance stays unknown',async()=>fixture(async({balance,run})=>{
 const saved=balance(),result=run(saved.id,{'stock:us:AAPL':'39.5','stock:us:MU':'40'},{cashReservePct:'20',driftThresholdPct:'1',minAdjustmentAmount:'20'});
 assert.equal(result.positions.length,0);assert.equal(result.skipped.find(row=>row.instrument==='stock:us:AAPL').skipReason,'权重漂移低于阈值');assert.equal(result.before.dailyVolatilityPct,null);assert.equal(result.after.dailyVolatilityPct,null);assert.match(result.riskReason,/协方差/);assert.equal(result.after.largestWeightPct,40);
}));

test('cash reserve and fee constraints are shown as unmet instead of producing an executable plan',async()=>fixture(async({balance,run})=>{
 const saved=balance(),reserve=run(saved.id,{'stock:us:AAPL':'50','stock:us:MU':'10'},{cashReservePct:'40',feeBps:'100'});assert.equal(reserve.feasible,false);assert.equal(reserve.constraints.find(item=>item.id==='cash-after-fees').status,'failed');assert.match(reserve.reason,/未满足约束/);
 const over=run(saved.id,{'stock:us:AAPL':'60','stock:us:MU':'50'});assert.equal(over.feasible,false);assert.equal(over.constraints.find(item=>item.id==='cash-target').status,'failed');assert.equal(over.positions.length,0);
}));

test('requires a current total-cash observation and exact target set for the same account and currency',async()=>fixture(async({balance,run})=>{
 const available=balance('500',{balanceBasis:'available'});assert.throws(()=>run(available.id,{'stock:us:AAPL':'30','stock:us:MU':'20'}),/总现金/);const saved=balance();
 assert.throws(()=>run(saved.id,{'stock:us:AAPL':'30'}),/逐一对应/);assert.throws(()=>run(saved.id,{'stock:us:AAPL':'30','stock:us:MU':'20','stock:us:X':'1'}),/逐一对应/);assert.throws(()=>run('missing',{'stock:us:AAPL':'30','stock:us:MU':'20'}),/余额观察/);
}));

test('latest imported observations win, while equal-time conflicts are rejected',async()=>{
 const row=(at,hash,quantity=1)=>({market:'stocks',instrument:'stock:us:AAPL',currency:'USD',quantity,averageCost:80,price:100,fees:0,asOf:at,accountSource:'manual',accountId:'main',rawHash:hash});
 assert.deepEqual(latestRebalanceRows([row('2026-01-01T00:00:00.000Z','a'.repeat(64)),row('2026-01-02T00:00:00.000Z','b'.repeat(64),2)],'manual','main','stocks','USD').map(value=>value.quantity),[2]);
 assert.throws(()=>latestRebalanceRows([row('2026-01-01T00:00:00.000Z','a'.repeat(64)),row('2026-01-01T00:00:00.000Z','b'.repeat(64),2)],'manual','main','stocks','USD'),/冲突/);
});

test('zero-impact targets stay out of the hypothetical order list and partial timing remains explicit',async()=>fixture(async({balance,run})=>{
 const aligned=balance(),unchanged=run(aligned.id,{'stock:us:AAPL':'40','stock:us:MU':'40'},{cashReservePct:'20'});
 assert.equal(unchanged.positions.length,0);assert.equal(unchanged.skipped.length,2);assert.ok(unchanged.skipped.every(row=>row.side==='hold'&&row.skipReason==='目标权重已满足'));assert.equal(unchanged.estimatedFees,'0');assert.equal(unchanged.cashProjectedAfterFees,'500');assert.equal(unchanged.orderChanges,0);assert.equal(unchanged.executionEnabled,false);
 const earlier=balance('500',{observedAt:'2025-12-31T00:00:00Z'}),partial=run(earlier.id,{'stock:us:AAPL':'35','stock:us:MU':'35'},{cashReservePct:'30',covariance:{dataStatus:'historical',instruments:['stock:us:MU','stock:us:AAPL'],covariance:[[0.0004,0],[0,0.0004]]}});
 assert.equal(partial.timingStatus,'partial');assert.equal(partial.evidenceStatus,'partial');assert.match(partial.timingReason,/不完全一致/);assert.equal(partial.before.dailyVolatilityPct,null);assert.match(partial.riskReason,/缺少.*逐一对应/);
}));

test('rejects malformed requests, invalid decimals and accounts without a confirmed import',async()=>fixture(async({balance,run})=>{
 const saved=balance(),targets={'stock:us:AAPL':'30','stock:us:MU':'20'};
 assert.throws(()=>run(saved.id,targets,{unexpected:true}),/字段无效/);
 assert.throws(()=>run(saved.id,targets,{cashReservePct:'-1'}),/0–100/);assert.throws(()=>run(saved.id,targets,{driftThresholdPct:'100.0001'}),/0–100/);assert.throws(()=>run(saved.id,targets,{minAdjustmentAmount:'-0.01'}),/不能为负/);assert.throws(()=>run(saved.id,targets,{feeBps:'10001'}),/0–10000/);
 assert.throws(()=>run(saved.id,{'stock:us:AAPL':'-1','stock:us:MU':'101'}),/0–100/);assert.throws(()=>run(saved.id,{'stock:us:AAPL':'30','stock:us:MU':'20'},{cashReservePct:'1e37'}),/指数超出范围/);
 assert.throws(()=>previewPortfolioRebalancing({current(){return {accountSource:'manual',accountId:'other',version:null}}},{list(){return {records:[]}}},{accountSource:'manual',accountId:'other',balanceId:'missing',market:'stocks',currency:'USD',targets}),/没有已确认/);
}));

test('a balance observation from another account cannot be reused for rebalancing',async()=>fixture(async({row,importRows,balance,imports,balances})=>{
 await importRows([row('AAPL','2026-01-01T00:00:00Z',10,100,'other')],0,'other');const mainBalance=balance();
 assert.throws(()=>previewPortfolioRebalancing(imports,balances,{accountSource:'manual',accountId:'other',balanceId:mainBalance.id,market:'stocks',currency:'USD',targets:{'stock:us:AAPL':'50'}}),/不属于该账户/);
}));
