const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {createEvidenceSnapshot}=require('../src/features/decision-intelligence');
const {previewSavedBookDepth}=require('../src/features/simulation-book-depth');
let calculate;try{({calculateReservationFill:calculate}=require('../src/features/simulation-reservation-fill'));}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}
function fixture(side='buy'){
 const evidence=createEvidenceSnapshot({market:'crypto',instrument:'crypto:binance:BTCUSDT',workspace:'orderbook',dataStatus:'historical',source:{id:'manual',name:'保存盘口'},observedAt:'2026-01-01T00:02:00Z',fetchedAt:'2026-01-01T00:02:01Z',fields:{currency:'USDT',quantityUnit:'base',bids:[[100,0.4],[99,0.7]],asks:[[101,0.4],[102,0.7]]}});
 const book=previewSavedBookDepth({evidenceId:evidence.id,market:'crypto',instrument:'crypto:binance:BTCUSDT',currency:'USDT',side,quantity:1,asOf:'2026-01-01T00:02:02Z'},{load:()=>evidence,resolve:()=>({id:'crypto:binance:BTCUSDT',symbol:'BTCUSDT'}),now:()=>Date.parse('2026-01-01T00:03:00Z')});
 const hold={market:'crypto',instrument:'crypto:binance:BTCUSDT',currency:'USDT',side,quantity:'1',limitPrice:side==='buy'?'101':'100',asOf:'2026-01-01T00:01:00Z',expiresAt:'2026-01-01T00:04:00Z'};
 return {hold,book,feeBps:10};
}
test('partial fills respect the limit and charge each level conservatively',()=>{
 const result=calculate(fixture());assert.equal(result.filledQuantity,'0.4');assert.equal(result.remainingQuantity,'0.6');assert.equal(result.grossAmount,'40.4');assert.equal(result.fees,'0.0404');assert.equal(result.cashDelta,'-40.4404');assert.equal(result.remainingCashRequired,'60.6606');assert.equal(result.remainingQuantityReserved,'0');assert.equal(result.fills.length,1);assert.equal(result.executionEnabled,false);assert.equal(result.orderChanges,0);
 const sell=calculate(fixture('sell'));assert.equal(sell.filledQuantity,'0.4');assert.equal(sell.grossAmount,'40');assert.equal(sell.fees,'0.04');assert.equal(sell.cashDelta,'39.96');assert.equal(sell.remainingCashRequired,'0');assert.equal(sell.remainingQuantityReserved,'0.6');
});
test('rejects changed evidence, mismatched identity, and time outside the hold',()=>{
 const x=fixture();const altered=structuredClone(x);altered.book.fills[0].price='1';assert.throws(()=>calculate(altered),/Hash|证据/);
 assert.throws(()=>calculate({...x,hold:{...x.hold,currency:'USD'}}),/币种|身份/);
 assert.throws(()=>calculate({...x,hold:{...x.hold,expiresAt:'2026-01-01T00:02:02Z'}}),/时间|到期/);
 assert.throws(()=>calculate({...x,feeBps:0.000000001}),/精度|费用/);
});
test('no eligible level yields no fill and minimum-unit fees never create cash',()=>{
 const x=fixture();const none=calculate({...x,hold:{...x.hold,limitPrice:'100'}});assert.equal(none.filledQuantity,'0');assert.equal(none.remainingQuantity,'1');assert.equal(none.cashDelta,'0');
});
test('each fill rounds its own fee upward and uses all eligible levels',()=>{
 const x=fixture();const result=calculate({...x,hold:{...x.hold,limitPrice:'102'}});assert.equal(result.filledQuantity,'1');assert.equal(result.grossAmount,'101.6');assert.equal(result.fees,'0.1016');assert.equal(result.cashDelta,'-101.7016');assert.equal(result.fills.length,2);
 const evidence=createEvidenceSnapshot({market:'crypto',instrument:'crypto:binance:BTCUSDT',workspace:'orderbook',dataStatus:'historical',source:{id:'manual',name:'保存盘口'},observedAt:'2026-01-01T00:02:00Z',fetchedAt:'2026-01-01T00:02:01Z',fields:{currency:'USDT',quantityUnit:'base',bids:[[0.1,0.00000001]],asks:[[0.2,0.00000001]]}});
 const book=previewSavedBookDepth({evidenceId:evidence.id,market:'crypto',instrument:'crypto:binance:BTCUSDT',currency:'USDT',side:'sell',quantity:0.00000001,asOf:'2026-01-01T00:02:02Z'},{load:()=>evidence,resolve:()=>({id:'crypto:binance:BTCUSDT',symbol:'BTCUSDT'}),now:()=>Date.parse('2026-01-01T00:03:00Z')});
 const tiny=calculate({hold:{...x.hold,side:'sell',quantity:'0.00000001',limitPrice:'0.1'},book,feeBps:10});assert.equal(tiny.grossAmount,'0');assert.equal(tiny.fees,'0');assert.equal(tiny.cashDelta,'0');
});
