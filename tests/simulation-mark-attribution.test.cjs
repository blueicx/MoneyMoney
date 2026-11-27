const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {reviewSimulationJournal}=require('../src/features/simulation-journal-review');
const {previewSimulationMarkAttribution}=require('../src/features/simulation-mark-attribution');

const instrument='stock:us:MSFT',currency='USD',accountId='demo';
const hash=n=>n.toString(16).padStart(64,'0');
const at=Date.parse('2026-11-26T20:00:00Z'),iso=ms=>new Date(ms).toISOString();
const position={market:'stocks',instrument,quantity:'1'};
function inputData(){
 const entry=(revision,side,quantity,price,fee,cashBefore,cashAfter)=>({
  revision,contentHash:hash(revision),input:{accountId,market:'stocks',instrument,side},
  before:{cash:cashBefore},after:{cash:cashAfter},
  result:{currency,snapshot:{id:'original-'+revision,contentHash:hash(revision+6)},
   result:{filledQuantity:quantity,fills:[{quantity,price,fee,time:at-(20-revision)*60000}]}},
  confirmedAt:iso(at-(18-revision)*60000)
 });
 const rows=[entry(1,'buy','2','100','2','1000','798'),entry(2,'sell','1','110','1.1','798','906.9')];
 const account={accountId,accountHash:hash(3),revision:2,cash:'906.9',positions:[position],lastEvaluateUntil:at-10*60000};
 const history={accountId,accountHash:hash(3),revision:2,entries:rows,activeTargetHash:hash(2)};
 const reservations={accountId,accountHash:hash(3),journalRevision:2,events:[]};
 const review=reviewSimulationJournal({account,history,reservations,currency,evidenceStatuses:{[hash(1)]:'verified',[hash(2)]:'verified'}});
 const profile={contentHash:hash(3),createdAt:iso(at-86400000),account:{accountId,currency,cash:'1000'}};
 const ref={instrument,id:'snapshot_observed_price',contentHash:hash(4)};
 const mark={ref,market:'stocks',currency,adjustment:'unadjusted',price:'120',priceAt:iso(at-2*60000),snapshotAsOf:iso(at-60000),availableAt:iso(at-60000),source:'saved cash-price fixture'};
 return {account,profile,review,ref,mark};
}
function invoke(change={}){
 const {ref,mark,...context}=inputData();
 const input={accountId,asOf:iso(at),refs:[ref],journalRevision:2,...change.input};
 return previewSimulationMarkAttribution(input,{
  getContext:()=>({...context,...change.context}),
  loadMark:async()=>({...mark,...change.mark}),
  corporateActions:()=>change.actions??{coverage:'partial',records:[]},
  getVersion:change.getVersion
 },at);
}
test('one fixed mark reconciles price contribution and fees without double counting FIFO basis',async()=>{
 const out=await invoke();
 assert.equal(out.coverage.valued,1);
 const [row]=out.positions;
 assert.equal(row.markValue,'120');assert.equal(row.realizedNet,'7.9');assert.equal(row.unrealizedNet,'19');
 assert.equal(row.priceContribution,'30');assert.equal(row.feeContribution,'-3.1');assert.equal(row.netContribution,'26.9');
 assert.equal(out.totals.equity,'1026.9');assert.equal(out.totals.netContribution,'26.9');
 assert.equal(out.totals.dividends,null);assert.equal(out.totals.totalReturn,null);assert.equal(out.orderChanges,0);
});
test('a mark cannot cross currencies, corporate action boundaries, the cutoff or the latest effective ledger time',async()=>{
 for(const change of [{mark:{currency:'USDT'}},{mark:{adjustment:'split-adjusted'}},
  {mark:{availableAt:iso(at+1)}},{mark:{snapshotAsOf:iso(at+1)}},{mark:{priceAt:iso(at-3600000)}},
  {actions:{coverage:'partial',records:[{action:{kind:'split',effectiveAt:iso(at-5*60000)},contentHash:hash(8)}]}}]){
  const out=await invoke(change);
  assert.equal(out.coverage.valued,0);assert.equal(out.totals.equity,null);assert.equal(out.totals.netContribution,null);
  assert.equal(out.totals.feeContribution,'-3.1');
  assert.equal(out.positions[0].realizedNet,'7.9');assert.equal(out.positions[0].unrealizedNet,null);
 }
});
test('current fills or position changes cannot be passed off as the same historical account',async()=>{
 const context=inputData();
 await assert.rejects(invoke({input:{asOf:iso(at-3600000)}}),/截止|历史/);
 await assert.rejects(invoke({input:{refs:[],equity:'999'}}),/字段|请求/);
 await assert.rejects(invoke({context:{account:{...context.account,cash:'906'}}}),/现金|一致/);
 await assert.rejects(invoke({input:{journalRevision:1}}),/版本/);
 await assert.rejects(invoke({getVersion:()=>({accountHash:context.account.accountHash,revision:3})}),/版本/);
});
test('a blank cutoff uses the server clock; an explicit future cutoff still fails',async()=>{
 assert.equal((await invoke({input:{asOf:undefined}})).asOf,iso(at));
 await assert.rejects(invoke({input:{asOf:iso(at+1)}}),/截止/);
});
