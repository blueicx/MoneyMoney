const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {installProbeClock,probeClock}=require('../scripts/lib/soak-clock.cjs');
const {sourceObservation}=require('../scripts/lib/soak-source-evidence.cjs');

test('isolated clock captures only market probe GETs and preserves the response',async t=>{
 const stop=installProbeClock();
 t.after(stop);
 const server=http.createServer((req,res)=>res.writeHead(201,{'x-original':'kept'}).end('same'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const base='http://127.0.0.1:'+server.address().port;
 for(const path of ['/api/stock/kline?symbol=usAAPL','/api/options/BTC','/api/binance/klines','/api/prediction-radar']){
  const response=await fetch(base+path);
  assert.equal(response.status,201);
  assert.equal(response.headers.get('x-original'),'kept');
  assert.equal(await response.text(),'same');
  const evidence=probeClock(Object.fromEntries(response.headers));
  assert.ok(evidence.serverWallMs>0&&evidence.serverEpochMs>0&&evidence.observerEpochMs>0);
 }
 for(const [path,method] of [['/api/auth/status','GET'],['/api/stock/kline','POST'],['/api/stock/kline/other','GET']]){
  const response=await fetch(base+path,{method});
  await response.text();
  assert.equal(probeClock(Object.fromEntries(response.headers)),null);
 }
});

test('diagnostic clocks cannot validate a future source timestamp',()=>{
 const at=Date.now();
 for(const bad of [undefined,'', 'NaN,0','1,2,3','-3,1','Infinity,1'])assert.equal(probeClock({'x-mm-probe-clock':bad}),null);
 const sample=sourceObservation('stocks',{success:true,source:'Yahoo',dataStatus:'delayed',updatedAt:at+7,data:[{close:10,time:at-60000}]},200,2,at);
 sample.clock=probeClock({'x-mm-probe-clock':(at+7)+','+at});
 assert.equal(sample.fetchAgeMs,-7);
 assert.equal(sample.ok,false);
 assert.equal(sample.clock.serverWallMs,at+7);
});
