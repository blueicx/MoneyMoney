const {test}=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {compileCustomIndicator, evaluateCustomIndicator}=require('../src/features/custom-indicator-formula');
const bar=(time,close,volume=10)=>({time:'2026-01-0'+time+'T00:00:00Z',open:close,high:close,low:close,close,volume});
test('calculates bounded windows with warmup and no dependence on later rows',()=>{
 const input=[bar(1,2),bar(2,4),bar(3,8)];
 const formula=compileCustomIndicator('close - sma(close, 2)');
 assert.equal(formula.unit,'price');
 const full=evaluateCustomIndicator(formula.source,input);
 assert.deepEqual(full.values.map(x=>x.value),[null,1,2]);
 assert.equal(full.values[0].reason,'window_incomplete');
 assert.deepEqual(evaluateCustomIndicator(formula.source,input.slice(0,2)).values,full.values.slice(0,2));
 assert.deepEqual(evaluateCustomIndicator('returns(close, 1)',input).values.map(x=>x.value),[null,1,1]);
});
test('rejects unapproved syntax, invalid periods, and units that cannot be combined',()=>{
 for(const f of ['close + volume','close + 1','close*close','close / volume'])assert.throws(()=>compileCustomIndicator(f),/单位/);
 for(const f of ['lag(close,-1)','lag(close,0)','sma(close,241)','returns(close, 1.5)'])assert.throws(()=>compileCustomIndicator(f),/窗口/);
 for(const f of ['future(close,1)','close.constructor','function(close)','(open, close)','open; close','process.env'])assert.throws(()=>compileCustomIndicator(f),/语法|运算/);
 assert.equal(compileCustomIndicator('close / open + 0.3').unit,'scalar');
 assert.equal(compileCustomIndicator('2 * close').unit,'price');
});
test('separates missing input and invalid arithmetic from a real zero, with strict time alignment',()=>{
 const input=[bar(1,4,0),bar(2,4,null),bar(3,4,40)];
 const output=evaluateCustomIndicator('volume / lag(volume,1)',input);
 assert.deepEqual(output.values.map(x=>x.value),[null,null,null]);
 assert.ok(output.values.every(x=>x.reason));
 assert.deepEqual(evaluateCustomIndicator('volume - volume',input).values.map(x=>[x.value,x.reason]),[[0,null],[null,'input_missing'],[0,null]]);
 assert.equal(evaluateCustomIndicator('1 / 0',input).values[0].reason,'zero_denominator');
 assert.throws(()=>evaluateCustomIndicator('close',[bar(2,4),bar(1,5)]),/时间/);
 assert.throws(()=>evaluateCustomIndicator('close',new Array(5001).fill(bar(1,4))),/预算/);
});
