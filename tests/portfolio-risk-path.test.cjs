const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {createStressScenarioStore}=require('../src/features/saved-stress-scenarios');
let previewPortfolioRiskPath;try{({previewPortfolioRiskPath}=require('../src/features/portfolio-risk-path'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const asOf='2026-01-02T00:00:00.000Z',now=Date.parse('2026-01-03T00:00:00Z');
function memoryState(){const values=new Map();let writes=0;return {health:{ok:true},get:key=>values.get(key)||null,set:(key,value)=>{writes++;values.set(key,structuredClone(value));},transaction:fn=>fn(),appendAudit:()=>{writes++;},writes:()=>writes};}
async function fixture(work){
 const snapshots={stock:{id:'stock',contentHash:'a'.repeat(64),asOf:'2026-01-01T00:00:00Z',identity:'stock:us:ABC',market:'stocks',currency:'USD',price:100},crypto:{id:'crypto',contentHash:'b'.repeat(64),asOf:'2026-01-01T00:00:00Z',identity:'crypto:binance:BTCUSDT',market:'crypto',currency:'USDT',price:50}},state=memoryState(),deps={now:()=>now,state,loadSnapshot:async id=>snapshots[id]||null,isRegisteredIdentity:()=>true},store=createStressScenarioStore(deps);
 const record=await store.savePortfolio({revision:0,asOf,holdingSource:'manual',positions:[{identity:'stock:us:ABC',kind:'cash-stock',quantity:10,direction:'long',snapshotRefs:['stock']},{identity:'crypto:binance:BTCUSDT',kind:'crypto-spot',quantity:2,direction:'long',snapshotRefs:['crypto']},{identity:'stock:us:MISSING',kind:'cash-stock',quantity:1,direction:'long',snapshotRefs:[]}],shocks:[{name:'base',pct:0}]},'admin','risk-path-fixture');
 const input={recordId:record.id,ratePct:3,dividendYieldPct:1,feePerContractUsd:0,stages:[{name:'上涨',spotShockPct:10,ivShiftPctPoints:0,elapsedDays:1,liquidityHaircutPct:0},{name:'回撤',spotShockPct:-10,ivShiftPctPoints:0,elapsedDays:1,liquidityHaircutPct:5}]};
 return work({snapshots,state,store,deps,record,input});
}

test('multi-stage path compounds price shocks and keeps currencies, omissions and assumed liquidity separate',async()=>fixture(async({state,store,deps,input,record})=>{
 assert.equal(typeof previewPortfolioRiskPath,'function','risk-path preview missing');const before=state.writes(),result=await previewPortfolioRiskPath(input,{...deps,readRecord:id=>store.read(id)});
 assert.equal(state.writes(),before);assert.equal(result.executionEnabled,false);assert.equal(result.orderChanges,0);assert.equal(result.partial,true);assert.equal(result.stages.length,2);
 const [up,down]=result.stages,stock=stage=>stage.positions.find(row=>row.identity==='stock:us:ABC');
 assert.equal(stock(up).cumulativePnl,100);assert.equal(stock(down).cumulativePnl,-10);assert.equal(stock(down).incrementalPnl,-110);assert.equal(stock(down).assumedExitCost,49.5);
 assert.deepEqual(result.evidence.sourceSnapshotRefs,record.sourceSnapshotRefs);assert.deepEqual(result.evidence.coverage,record.coverage);assert.equal(result.evidence.dataStatus,'saved-snapshot-only');
 assert.equal(down.currencyTotals.USD.cumulativePnl,-10);assert.equal(down.currencyTotals.USDT.cumulativePnl,-1);assert.equal(down.currencyTotals.USD.cashDemand,null);assert.ok(down.omissions.some(row=>row.identity==='stock:us:MISSING'));assert.match(result.reason,/假设|盘口/);
}));

test('path rejects forged results and rechecks each frozen snapshot hash',async()=>fixture(async({snapshots,store,deps,input})=>{
 await assert.rejects(()=>previewPortfolioRiskPath({...input,results:[{pnl:999}]},{...deps,readRecord:id=>store.read(id)}),/字段/);
 snapshots.stock={...snapshots.stock,contentHash:'c'.repeat(64),price:500};
 const result=await previewPortfolioRiskPath(input,{...deps,readRecord:id=>store.read(id)});assert.equal(result.partial,true);assert.ok(result.stages[0].omissions.some(row=>row.identity==='stock:us:ABC'));assert.equal(result.stages[0].positions.find(row=>row.identity==='stock:us:ABC').cumulativePnl,null);
}));

test('path validates stage order, bounded assumptions and duplicate names',async()=>fixture(async({store,deps,input})=>{
 const service={...deps,readRecord:id=>store.read(id)};
 await assert.rejects(()=>previewPortfolioRiskPath({...input,stages:[]},service),/阶段/);
 await assert.rejects(()=>previewPortfolioRiskPath({...input,stages:[input.stages[0],{...input.stages[1],name:input.stages[0].name}]},service),/名称/);
 await assert.rejects(()=>previewPortfolioRiskPath({...input,stages:[{...input.stages[0],elapsedDays:-1}]},service),/阶段|时间/);
}));

test('option expiry makes that stage partial without discarding a supported stock position',async()=>{
 const stable=v=>Array.isArray(v)?`[${v.map(stable).join(',')}]`:v&&typeof v==='object'?`{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>`${JSON.stringify(k)}:${stable(x)}`).join(',')}}`:JSON.stringify(v),hash=v=>crypto.createHash('sha256').update(stable(v)).digest('hex');
 const fetchedAt='2026-01-01T23:59:00.000Z',expiryMs=Date.parse('2026-01-03T00:00:00Z'),optionRow=(instrumentName,strike)=>({instrumentName,strike,optionType:'call',bidPrice:4,askPrice:5,spreadPct:5,volume:3,openInterest:4,impliedVolPct:40}),snapshot={source:'fixture',asset:'ABC',market:'us_equity',fetchedAt,spot:100,expiries:[{expiryMs,rows:[optionRow('ABC260103C00100000',100),optionRow('ABC260103C00110000',110)]}]},chain={id:'chain',instrument:'option:cboe:ABC',underlyingMarket:'stocks',source:'fixture',fetchedAt,contentHash:hash(snapshot),snapshot};
 const stock={id:'stock',contentHash:'a'.repeat(64),asOf:'2026-01-01T00:00:00Z',identity:'stock:us:ABC',market:'stocks',currency:'USD',price:100},state=memoryState(),deps={state,now:()=>now,loadSnapshot:async id=>id==='stock'?stock:null,loadOptionSnapshot:id=>id==='chain'?chain:null,isRegisteredIdentity:()=>true},store=createStressScenarioStore(deps);
 const positions=[{identity:'stock:us:ABC',kind:'cash-stock',quantity:1,direction:'long',snapshotRefs:['stock']},{identity:'option:cboe:ABC',kind:'option-group',optionSnapshotId:'chain',legs:[{instrument:'ABC260103C00100000',action:'buy',contracts:1},{instrument:'ABC260103C00110000',action:'sell',contracts:1}],multiplier:100}],optionScenario={spotShockPct:0,elapsedDays:0,ivShiftPctPoints:0,ratePct:3,dividendYieldPct:1,feePerContractUsd:0};
 const record=await store.savePortfolio({revision:0,asOf,positions,shocks:[{name:'base',pct:0,optionScenario}]},'admin','risk-option-fixture');assert.equal(record.coverage.supported,2);
 const input={recordId:record.id,ratePct:3,dividendYieldPct:1,feePerContractUsd:2,stages:[{name:'前',spotShockPct:0,ivShiftPctPoints:0,elapsedDays:.5,liquidityHaircutPct:1},{name:'后',spotShockPct:0,ivShiftPctPoints:0,elapsedDays:.6,liquidityHaircutPct:1}]},service={...deps,readRecord:id=>store.read(id)};
 const result=await previewPortfolioRiskPath(input,service),option=result.stages[0].positions.find(row=>row.identity==='option:cboe:ABC');assert.equal(option.status,'modeled');assert.equal(option.assumedOptionClosingFeeUsd,4);assert.equal(result.stages[0].currencyTotals.USD.assumedOptionClosingFeeSubtotal,4);assert.match(result.reason,/手续费.*损益/);assert.equal(result.stages[1].positions.find(row=>row.identity==='stock:us:ABC').cumulativePnl,0);assert.ok(result.stages[1].omissions.some(row=>row.identity==='option:cboe:ABC'&&/到期/.test(row.reason)));assert.equal(result.stages[1].currencyTotals.USD.partial,true);assert.equal((await previewPortfolioRiskPath(input,service)).contentHash,result.contentHash);
 const noFee=await previewPortfolioRiskPath({...input,feePerContractUsd:0},service);assert.equal(noFee.stages[0].positions.find(row=>row.identity==='option:cboe:ABC').cumulativePnl,option.cumulativePnl,'unrealized model P&L excludes the separate hypothetical closing fee');
});

test('cumulative price shocks outside the supported range remain omissions',async()=>fixture(async({store,deps,input})=>{
 const stages=[{...input.stages[0],spotShockPct:100},{...input.stages[1],spotShockPct:100}],result=await previewPortfolioRiskPath({...input,stages},{...deps,readRecord:id=>store.read(id)});
 assert.equal(result.stages[1].cumulativeSpotShockPct,300);assert.ok(result.stages[1].omissions.some(row=>row.identity==='stock:us:ABC'&&/范围/.test(row.reason)));assert.deepEqual(result.stages[1].currencyTotals,{});
}));

test('each referenced snapshot is loaded once for a consistent path even if the source changes',async()=>fixture(async({snapshots,store,deps,input})=>{
 const reads=new Map(),loadSnapshot=async id=>{reads.set(id,(reads.get(id)||0)+1);if(id==='stock'&&reads.get(id)>1)return {...snapshots.stock,contentHash:'c'.repeat(64),price:500};return snapshots[id]||null;};
 const result=await previewPortfolioRiskPath(input,{...deps,loadSnapshot,readRecord:id=>store.read(id)});
 assert.equal(reads.get('stock'),1);assert.equal(reads.get('crypto'),1);assert.equal(result.stages[1].positions.find(row=>row.identity==='stock:us:ABC').cumulativePnl,-10);
}));
