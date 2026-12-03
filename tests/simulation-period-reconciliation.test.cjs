const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {previewSimulationPeriodReconciliation,renderSimulationPeriodReconciliation}=require('../src/features/simulation-period-reconciliation');
const close=Date.parse('2026-12-02T20:00:00Z'),iso=t=>new Date(t).toISOString(),h=n=>n.toString(16).padStart(64,'0');
const instrument='stock:us:MSFT',accountId='sim-example',currency='USD',accountHash=h(7);
const balance=(cash,qty,lastEvaluateUntil)=>({cash,positions:qty?[{market:'stocks',instrument,quantity:qty}]:[],lastEvaluateUntil});
const initial=balance('1000',null,null),afterBuy=balance('798','2',close-190000),afterSell=balance('906.9','1',close-90000);
const entry=(revision,side,quantity,price,fee,before,after,confirmedAt)=>({revision,contentHash:h(revision),input:{accountId,market:'stocks',instrument,side},before,after,
  result:{currency,snapshot:{id:revision+'-saved',contentHash:h(revision+10)},result:{filledQuantity:quantity,fills:[{quantity,price,fee,time:after.lastEvaluateUntil}]}},
  confirmedAt:iso(confirmedAt)});
const buy=entry(1,'buy','2','100','2',initial,afterBuy,close-180000);
const sell=entry(2,'sell','1','110','1.1',afterBuy,afterSell,close-80000);
const ref=(n)=>({instrument,id:'snapshot_observed_'+n,contentHash:h(n)});
function fixture(options={}){
 const entries=options.entries||[buy,sell],terminal=entries.at(-1)?.after||initial,revision=entries.length;
 const profile={contentHash:accountHash,createdAt:iso(close-500000),account:{currency,accountId,cash:initial.cash}};
 const account={accountId,accountHash,revision,...terminal,executionEnabled:false,orderChanges:0};
 const history={accountId,accountHash,revision,entries,activeTargetHash:h(revision===3?1:revision)};
 const reservations={accountId,accountHash,journalRevision:revision,events:[]};
 const mark=(selection,price,at)=>({ref:selection,market:'stocks',currency,adjustment:'unadjusted',price,priceAt:iso(at),
   snapshotAsOf:iso(at+1000),availableAt:iso(at+500),source:'<saved>'});
 const input={accountId,journalRevision:revision,opening:{asOf:iso(close-120000),refs:[ref(21)]},closing:{asOf:iso(close),refs:[ref(22)]}};
 const deps={getContext:()=>({account,history,reservations,profile,evidenceStatuses:{[h(1)]:'verified',[h(2)]:'verified'}}),
   getVersion:()=>account,loadMark:async r=>r.id===ref(21).id?mark(r,'105',close-130000):mark(r,'120',close-10000),
   corporateActions:()=>({coverage:'partial',records:[]})};
 return {input,deps};
}
test('period uses visible confirmation prefixes, not current holdings, and fees are counted once',async()=>{
 const {input,deps}=fixture();
 const report=await previewSimulationPeriodReconciliation(input,deps,close);
 assert.equal(report.opening.revision,1);assert.equal(report.closing.revision,2);
 assert.equal(report.opening.attribution.positions[0].quantity,'2');
 assert.equal(report.closing.attribution.positions[0].quantity,'1');
 assert.deepEqual(report.totals,{openingEquity:'1008',closingEquity:'1026.9',netExternalFlow:'0',netCashAndMarkChange:'18.9',
   priceContribution:'20',feeContribution:'-1.1',dividends:null,corporateActionAdjustment:null,unexplained:'0'});
 const html=renderSimulationPeriodReconciliation(report);
 assert.ok(html.includes(report.contentHash));assert.ok(!html.includes('<script'));assert.ok(html.includes(ref(21).contentHash));
});
test('later reversal affects closing only and reverses its fee alongside the trade',async()=>{
 const reversal={...sell,revision:3,kind:'reversal',targetHash:sell.contentHash,reversalReason:'wrong fixture',
   before:afterSell,after:afterBuy,confirmedAt:iso(close-40000),contentHash:h(3)};
 const {input,deps}=fixture({entries:[buy,sell,reversal]});
 input.opening={asOf:iso(close-65000),refs:[ref(22)]};
 deps.loadMark=async r=>({ref:r,market:'stocks',currency,adjustment:'unadjusted',price:'120',priceAt:iso(close-70000),
   availableAt:iso(close-69000),snapshotAsOf:iso(close-68000),source:'saved'});
 const report=await previewSimulationPeriodReconciliation(input,deps,close);
 assert.equal(report.opening.revision,2);assert.equal(report.closing.revision,3);
 assert.equal(report.totals.feeContribution,'1.1');
 assert.equal(report.totals.netCashAndMarkChange,'11.1');
 assert.equal(report.totals.unexplained,'0');
});
test('missing initial account, different quote currency and expired journal revision cannot produce a delta',async()=>{
 const {input,deps}=fixture();
 const missing=await previewSimulationPeriodReconciliation({...input,opening:{asOf:iso(close-600000),refs:[]}},deps,close);
 assert.equal(missing.totals.openingEquity,null);assert.equal(missing.totals.unexplained,null);
 const changed=await previewSimulationPeriodReconciliation(input,{...deps,loadMark:async r=>({...await deps.loadMark(r),currency:'USDT'})},close);
 assert.equal(changed.totals.feeContribution,'-1.1');assert.equal(changed.totals.netCashAndMarkChange,null);
 await assert.rejects(previewSimulationPeriodReconciliation({...input,journalRevision:1},deps,close),/版本/);
});
test('saved corporate actions identify an unresolved split without inventing quantity changes or dividend cash',async()=>{
 const {input,deps}=fixture(),effectiveAt=iso(close-105000);
 deps.corporateActions=({asOf})=>({coverage:'partial',records:Date.parse(asOf)<Date.parse(effectiveAt)?[]:[
  {action:{kind:'split',effectiveAt,ratio:2},recordedAt:iso(close-100000),contentHash:h(30)},
  {action:{kind:'dividend',effectiveAt,amount:2},recordedAt:iso(close-100000),contentHash:h(31)},
 ]});
 const report=await previewSimulationPeriodReconciliation(input,deps,close);
 assert.equal(report.totals.openingEquity,'1008');
 assert.equal(report.totals.closingEquity,null);
 assert.equal(report.totals.corporateActionAdjustment,null);
 assert.equal(report.totals.dividends,null);
 assert.equal(report.closing.attribution.positions[0].quantity,'1');
 assert.deepEqual(report.closing.attribution.positions[0].corporateActions.map(row=>row.contentHash),[h(30),h(31)]);
 assert.deepEqual(report.closing.references,input.closing.refs);
 assert.match(renderSimulationPeriodReconciliation(report),new RegExp(ref(22).contentHash));
});
