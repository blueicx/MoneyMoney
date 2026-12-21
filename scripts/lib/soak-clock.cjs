'use strict';
const {channel}=require('node:diagnostics_channel');
const {performance}=require('node:perf_hooks');
const paths=new Set(['/api/stock/kline','/api/options/BTC','/api/binance/klines','/api/prediction-radar']);
const epoch=()=>performance.timeOrigin+performance.now();

// Only the isolated service installs this observer. Never adjust source ages,
// observedAt or the monotonic duration used by the acceptance checks.
function installProbeClock(){
 const requests=channel('http.server.request.start');
 function observe({request,response}){
  if(request.method!=='GET'||!paths.has(request.url.split('?',1)[0]))return;
  const writeHead=response.writeHead;
  response.writeHead=function(...args){
   if(!this.headersSent)this.setHeader('x-mm-probe-clock',Date.now()+','+epoch());
   return writeHead.apply(this,args);
  };
 }
 requests.subscribe(observe);
 return ()=>requests.unsubscribe(observe);
}

function probeClock(headers){
 const raw=headers['x-mm-probe-clock'];
 if(typeof raw!=='string'||!/^\d{1,16},\d{1,16}(?:\.\d+)?$/.test(raw))return null;
 const [serverWallMs,serverEpochMs]=raw.split(',').map(Number);
 if(!Number.isSafeInteger(serverWallMs)||serverWallMs<=0||serverEpochMs<=0||serverEpochMs>Number.MAX_SAFE_INTEGER)return null;
 return {serverWallMs,serverEpochMs,observerWallMs:Date.now(),observerEpochMs:epoch()};
}
module.exports={installProbeClock,probeClock};
