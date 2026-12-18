const {test}=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {marketWindow,portfolioRadar,buildDeskBrief,renderDeskBrief}=require('../src/features/desk-brief');
const day=86400000,now=Date.parse('2026-12-16T12:00:00Z'),iso=t=>new Date(t).toISOString();
const instrument='stock:us:AAPL',currency='USD',market='stocks';
const rows=Array.from({length:22},(_,i)=>({timestamp:iso(now-(23-i)*day),availabilityObservedAt:iso(now-day),close:100+i,volume:i>=17?200:100}));
const reference={id:'snapshot_observed_123',asOf:iso(now-1),contentHash:'a'.repeat(64),source:'saved',currency,adjustment:'unadjusted'};
const windowFor=(data=rows,ref=reference)=>marketWindow(market,instrument,data,ref,now);
test('aligned daily windows measure direction, drawdown and activity without inferring net flows',()=>{
 const w=windowFor();
 assert.equal(w.points.length,22);assert.equal(w.regime,'up');assert.equal(w.drawdownPct,0);
 assert.ok(w.activityChangePct>100);assert.equal(w.netFlow,null);
 assert.equal(windowFor(rows.slice(-5)).regime,null);
 assert.equal(windowFor(rows.map(r=>({...r,volume:null}))).activityChangePct,null);
 assert.equal(windowFor(rows,{...reference,adjustment:'split-adjusted'}).activityChangePct,null);
});
test('never bridge unavailable or repeated observations, unseen snapshots, invalid prices or stale windows',()=>{
 for(const change of [{availabilityObservedAt:iso(now+1)},{timestamp:rows[18].timestamp},{close:null},{close:Infinity}]){
  const altered=structuredClone(rows);Object.assign(altered[19],change);
  assert.ok(windowFor(altered).points.length<=2);
 }
 assert.equal(windowFor(rows,{...reference,asOf:iso(now+1)}).points.length,0);
 assert.equal(windowFor(rows.slice(0,-4)).points.length,0);
});
const ledger={accountId:'demo',revision:1,currency,cash:'79',availableCash:'59',maxPositionAmount:'100',verified:true,
 lastEvaluateUntil:now-5*day,positions:[{instrument,market,quantity:'1'}]};
test('radar uses marked values, frozen cash and real limits, refuses partial totals and mixed dates',()=>{
 const w=windowFor(),risk=portfolioRadar(ledger,[w],market);
 assert.equal(risk.largestPct,60.5);assert.equal(risk.frozenCash,'20');assert.equal(risk.positions[0].overLimit,true);
 for(const other of [{currency:'USDT'},{verified:false},{lastEvaluateUntil:now},{positions:[...ledger.positions,{market:'crypto',instrument:'crypto:binance:BTCUSDT',quantity:'1'}]}]){
  assert.equal(portfolioRadar({...ledger,...other},[w],market).largestPct,null);
 }
 assert.equal(portfolioRadar(ledger,[windowFor(rows,{...reference,adjustment:'forward-adjusted'})],market).largestPct,null);
 assert.equal(portfolioRadar({...ledger,positions:[...ledger.positions,{instrument:'stock:us:MSFT',market,quantity:'1'}]},[w,{...windowFor(rows.slice(0,-1)),instrument:'stock:us:MSFT'}],market).largestPct,null);
});
test('brief groups comparable windows, keeps drift review distinct and escapes the same frozen report',()=>{
 const w=windowFor(),desk={market,day:'2026-12-16',asOf:iso(now),thesisReviews:{status:'available',rows:[{id:'p',title:'<script>bad()</script>',thesis:{affected:1,version:2}}]},events:{rows:[],status:'empty'}};
 const record={id:'d',confirmedAt:iso(now-1),preview:{market,instrument,status:'potential_deterioration'}};
 const report=buildDeskBrief(desk,{count:2,rows:[{window:w},{window:{...w,instrument:'stock:us:MSFT',reference:{...reference,currency:'USDT'}}}]},
 [{record,evidenceStatus:'needs_review',evidenceVersion:'v1'},{record:{...record,id:'d2',preview:{...record.preview,market:'crypto'}},evidenceStatus:'current'}],null);
 assert.equal(report.groups.length,2);assert.equal(report.alerts.length,1);assert.equal(report.alerts[0].status,'needs_review');
 const html=renderDeskBrief(report);assert.ok(html.includes(report.contentHash));assert.ok(!html.includes('<script>'));assert.match(html,/&lt;script&gt;/);
 const {contentHash,...body}=JSON.parse(JSON.stringify(report));assert.equal(contentHash,require('node:crypto').createHash('sha256').update(JSON.stringify(body)).digest('hex'));
});
