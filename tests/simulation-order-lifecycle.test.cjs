const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
let simulateOrder;try{({simulateOrder}=require('../src/features/simulation-order-lifecycle'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
const base=()=>({side:'buy',orderType:'limit',quantity:10,limitPrice:105,submittedAt:1000,latencyMs:100,expiresAt:2000,evaluateUntil:1700,cancelRequestedAt:null,cancelLatencyMs:0,feeBps:10,participationPct:50,initialCash:2000,initialPosition:0,frames:[{time:1050,price:100,volume:6},{time:1100,price:100,volume:6},{time:1300,price:102,volume:8},{time:1600,price:110,volume:100}]});

test('latency and assumed volume caps produce partial theoretical fills',()=>{
 assert.equal(typeof simulateOrder,'function');const result=simulateOrder(base());assert.equal(result.status,'partial');assert.equal(result.filledQuantity,7);assert.equal(result.remainingQuantity,3);assert.equal(result.fills.length,2);assert.equal(result.fills[0].time,1100);assert.equal(result.finalPosition,7);assert.equal(result.finalCash,'1291.292');assert.equal(result.executionEnabled,false);assert.match(result.reason,/假设|理论/);assert.match(result.reason,/排队|盘口/);
});

test('cancel or expiry takes precedence at the same time as a quote',()=>{
 const input=base();input.cancelRequestedAt=1200;input.cancelLatencyMs=100;const cancelled=simulateOrder(input);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.filledQuantity,3);assert.equal(cancelled.cancelEffectiveAt,1300);
 const expired=simulateOrder({...base(),expiresAt:1300});assert.equal(expired.status,'expired');assert.equal(expired.filledQuantity,3);
});

test('cancellation or expiry is recognized without a later quote, only within the selected observation horizon',()=>{
 const input={...base(),frames:[{time:1100,price:100,volume:6}],cancelRequestedAt:1200,cancelLatencyMs:100};assert.equal(simulateOrder({...input,evaluateUntil:1299}).status,'partial');assert.equal(simulateOrder({...input,evaluateUntil:1300}).status,'cancelled');assert.equal(simulateOrder({...base(),frames:[],evaluateUntil:2000}).status,'expired');assert.throws(()=>simulateOrder({...base(),evaluateUntil:1200}),/时间|范围|序列/);
});

test('sell and insufficient funds never create negative cash or positions',()=>{
 const input={...base(),side:'sell',orderType:'market',limitPrice:null,initialPosition:4,initialCash:0};const result=simulateOrder(input);assert.equal(result.filledQuantity,4);assert.equal(result.finalPosition,0);assert.equal(result.status,'rejected');assert.match(result.terminalReason,/持仓/);
 const cash=simulateOrder({...base(),orderType:'market',limitPrice:null,initialCash:150});assert.equal(cash.filledQuantity,1.49850149);assert.equal(cash.status,'rejected');assert.ok(cash.finalCash>=0);assert.match(cash.terminalReason,/资金/);
});

test('exact decimal cash is sufficient at the boundary and fees round conservatively',()=>{
 const input={...base(),quantity:3,orderType:'market',limitPrice:null,initialCash:0.3,feeBps:0,participationPct:100,frames:[{time:1100,price:0.1,volume:3}]};const exact=simulateOrder(input);assert.equal(exact.status,'filled');assert.equal(exact.filledQuantity,3);assert.equal(exact.finalCash,'0');
 const fee=simulateOrder({...input,quantity:1,initialCash:0.10000001,feeBps:0.00000001});assert.equal(fee.status,'filled');assert.equal(fee.fills[0].fee,'0.00000001');assert.equal(fee.finalCash,'0');
 assert.throws(()=>simulateOrder({...input,initialCash:0.300000001}),/精度/);
});

test('fractional quantities respect volume caps and fixed precision',()=>{
 const input={...base(),quantity:0.3,orderType:'market',limitPrice:null,initialCash:30.03,feeBps:0,participationPct:50,frames:[{time:1100,price:100.1,volume:0.2},{time:1300,price:100.1,volume:0.4}]};const result=simulateOrder(input);assert.equal(result.status,'filled');assert.equal(result.filledQuantity,0.3);assert.equal(result.finalPosition,0.3);assert.equal(result.finalCash,'0');assert.deepEqual(result.fills.map(row=>row.quantity),[0.1,0.2]);
 const tiny=simulateOrder({...input,quantity:0.00000001,initialCash:1,participationPct:10,frames:[{time:1100,price:1,volume:0.00000001}]});assert.equal(tiny.filledQuantity,0);assert.equal(tiny.finalCash,'1');assert.throws(()=>simulateOrder({...input,quantity:0.000000001}),/精度|数量/);
 const rounding={...input,quantity:0.00000001,participationPct:100,frames:[{time:1100,price:0.1,volume:0.00000001}]};assert.equal(simulateOrder({...rounding,initialCash:0.00000001}).finalCash,'0');assert.equal(simulateOrder({...rounding,side:'sell',initialPosition:0.00000001,initialCash:0}).finalCash,'0');assert.throws(()=>simulateOrder({...input,initialPosition:0.123456789}),/精度/);
});

test('rejects forged fields, unsorted frames, invalid amounts and numeric overflow',()=>{
 for(const bad of [{...base(),fills:[]},{...base(),quantity:0},{...base(),feeBps:-1},{...base(),participationPct:101},{...base(),frames:[{time:1100,price:100,volume:1},{time:1100,price:100,volume:1}]},{...base(),frames:[{time:1100,price:Infinity,volume:1}]},{...base(),initialCash:Number.MAX_VALUE}])assert.throws(()=>simulateOrder(bad));
});
