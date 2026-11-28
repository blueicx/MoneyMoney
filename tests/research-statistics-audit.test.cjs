const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),{JSDOM}=require('jsdom');
require('ts-node/register/transpile-only');

const asOf='2026-10-28T12:00:00.000Z';
function fixture(attempts=3){
  const saved={experiment:{id:'run_fixture',market:'stocks',instrument:'stock:us:AAPL',strategyVersion:'v2',dataSnapshotHash:'a'.repeat(64)},backtest:{startingBalance:10000,remainingPositions:0,trades:Array.from({length:8},(_,index)=>[{direction:'buy',timeIndex:index*5,pnl:0,price:100,executionPrice:100,volume:10},{direction:'sell',timeIndex:index*5+2,pnl:index%3===0?-100:140,holdingTime:2,price:100,executionPrice:101,volume:10}]).flat()},folds:[{trainStart:0,trainEnd:9,testStart:10,testEnd:14}],evidence:{outOfSample:{tradesCount:8}}};
  const trials=[
    {id:'trial_a',experimentId:null,market:'stocks',status:'failed',parameters:{threshold:1},configurationHash:'c1',strategyVersion:'v2',dataHash:'a'.repeat(64)},
    {id:'trial_b',experimentId:'run_fixture',market:'stocks',status:'succeeded',parameters:{threshold:2},configurationHash:'c2',strategyVersion:'v2',dataHash:'a'.repeat(64)},
    {id:'trial_c',experimentId:null,market:'stocks',status:'failed',parameters:{threshold:2},configurationHash:'c2',strategyVersion:'v2',dataHash:'a'.repeat(64)},
  ].map((row,index)=>({...row,completedAt:Date.parse(asOf)-1000-index}));
  return {saved,ledger:{market:'stocks',asOf:Date.parse(asOf),trials:trials.slice(0,attempts),attempts:attempts||0,uniqueConfigurations:attempts?2:0,reason:'only recorded attempts are known'}};
}

test('statistics audit preserves failed trials and uses a deterministic block interval plus multiplicity correction',()=>{
  const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture(),first=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data}),second=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});
  assert.equal(first.contentHash,second.contentHash);
  assert.equal(first.ledger.attempts,3);assert.equal(first.ledger.failedTrials,2);assert.equal(first.ledger.currentTrialMatched,true);
  assert.equal(first.inference.multipleTesting.factor,3);assert.ok(first.inference.multipleTesting.adjustedPValue>=first.inference.naivePValue);
  assert.equal(first.inference.blockBootstrap.repetitions,2000);assert.equal(first.inference.blockBootstrap.confidence95.length,2);
  assert.equal(first.dependence.status,'not-detected');assert.equal(first.selectionBias.status,'observed');
  assert.equal(first.executionEnabled,false);assert.equal(first.ordersCreated,0);
});

test('statistics audit marks missing historical attempt counts unknown and never adjusts with an invented denominator',()=>{
  const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture(0),result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});
  assert.equal(result.ledger.attempts,null);assert.equal(result.ledger.currentTrialMatched,false);
  assert.equal(result.inference.multipleTesting.available,false);assert.equal(result.inference.multipleTesting.adjustedPValue,null);
  assert.equal(result.selectionBias.status,'unknown');assert.ok(result.warnings.some(warning=>/历史尝试次数未知/.test(warning)));
});

test('missing capital never becomes a one-unit account and entry fills are not independent realized samples',()=>{
  const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();delete data.saved.backtest.startingBalance;
  const result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});
  assert.equal(result.sample.trades,8);assert.equal(result.sample.tradeRows,16);assert.equal(result.inference.blockBootstrap.confidence95,null);assert.equal(result.inference.blockBootstrap.repetitions,0);assert.match(result.inference.blockBootstrap.reason,/起始资金/);
});

test('partial exits count only when holdings return to zero and unfinished rounds stay excluded',()=>{
 const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();
 data.saved.backtest.trades=[{direction:'buy',timeIndex:0,volume:10,pnl:0},{direction:'sell',timeIndex:1,volume:4,pnl:10},{direction:'sell',timeIndex:2,volume:6,pnl:-4},{direction:'buy',timeIndex:3,volume:10,pnl:0},{direction:'sell',timeIndex:4,volume:5,pnl:99}];data.saved.backtest.remainingPositions=5;
 const result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.sample.trades,1);assert.equal(result.sample.openRoundExcluded,true);assert.equal(result.inference.naivePValue,null);assert.equal(result.inference.blockBootstrap.confidence95,null);
});

test('fractional saved quantities close exactly without an epsilon hiding a remaining-position mismatch',()=>{
 const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();data.saved.backtest.trades=[{direction:'buy',timeIndex:0,volume:.1,pnl:0},{direction:'buy',timeIndex:1,volume:.2,pnl:0},{direction:'sell',timeIndex:2,volume:.3,pnl:10}];data.saved.backtest.remainingPositions=0;
 let result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.sample.trades,1);
 data.saved.backtest.remainingPositions=1e-18;result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.sample.trades,null);
});

test('legacy missing direction and inconsistent remaining holdings keep sample inference unknown',()=>{
 const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();
 data.saved.backtest.trades.forEach(row=>delete row.direction);
 let result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.sample.trades,null);assert.equal(result.inference.naivePValue,null);assert.equal(result.inference.blockBootstrap.confidence95,null);assert.match(result.sample.reason,/方向|完整/);
 const broken=fixture();broken.saved.backtest.remainingPositions=1;result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...broken});assert.equal(result.sample.trades,null);
});

test('large finite saved PnL cannot leak nonfinite statistics and missing PnL is never coerced to zero',()=>{
 const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();
 data.saved.backtest.trades.filter(t=>t.direction==='sell').forEach((t,i)=>t.pnl=i%2?1e308:-1e308);
 const result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});
 const check=value=>{if(typeof value==='number')assert.ok(Number.isFinite(value));else if(value&&typeof value==='object')Object.values(value).forEach(check);};check(result);assert.equal(result.inference.blockBootstrap.confidence95,null);
 data.saved.backtest.trades[0].pnl=null;assert.throws(()=>auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data}),/损益/);
});

test('known overlapping test folds are dependent and missing fold evidence remains unknown',()=>{
 const {auditResearchStatistics}=require('../src/features/research-statistics-audit'),data=fixture();
 data.saved.folds=[{testStart:1,testEnd:5},{testStart:5,testEnd:10}];let result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.dependence.foldWindowsOverlap,true);assert.equal(result.dependence.status,'dependent');
 delete data.saved.folds;result=auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...data});assert.equal(result.dependence.foldWindowsOverlap,null);assert.equal(result.dependence.status,'unknown');
 const future=fixture();future.ledger.asOf+=1;assert.throws(()=>auditResearchStatistics({market:'stocks',experimentId:'run_fixture',asOf,...future}),/时点/);
});

test('statistics route requires admin and CSRF and never accepts client observations',async()=>{
  const express=require('express'),{createResearchStatisticsRouter}=require('../src/web/research-statistics-routes'),data=fixture(),app=express();
  app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')==='admin'?'admin':'guest'};next();});
  app.use('/api/research/statistics',createResearchStatisticsRouter({adminOnly:(req,res)=>{if(req.user.role==='admin')return true;res.status(403).json({success:false});return false;},csrfValid:req=>req.get('x-csrf-token')==='fixture-csrf',load:()=>data}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/research/statistics/audit-preview',admin={'content-type':'application/json','x-role':'admin'},body={market:'stocks',experimentId:'run_fixture',asOf};
  try{
    assert.equal((await fetch(url,{method:'POST',headers:admin,body:JSON.stringify(body)})).status,403);
    assert.equal((await fetch(url,{method:'POST',headers:{...admin,'x-csrf-token':'fixture-csrf'},body:JSON.stringify({...body,trades:[{pnl:9999}]})})).status,400);
    assert.equal((await fetch(url,{method:'POST',headers:{...admin,'x-csrf-token':'fixture-csrf'},body:JSON.stringify(body)})).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('statistics UI is embedded in research lab, escapes ledger text and aborts stale market contexts',async()=>{
  const source=fs.readFileSync('src/web/public/statistical-audit-workspace.js','utf8'),dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"><div id="mm-research-lab"></div></div>',{url:'https://test.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;w.mm_isLoggedIn=true;w.mm_isGuest=false;let signal;
  w.fetch=async(_url,options)=>{signal=options.signal;return {ok:true,json:async()=>({success:true,reason:'audited',data:{dataStatus:'historical',sample:{trades:3},ledger:{attempts:1,uniqueConfigurations:1,failedTrials:0,currentTrialMatched:true,trials:[{id:'<img src=x onerror=alert(1)>',status:'succeeded',strategyVersion:'v',configurationHash:'a'.repeat(64)}]},inference:{naivePValue:0.1,multipleTesting:{adjustedPValue:0.1},blockBootstrap:{confidence95:[1,2]}},dependence:{status:'unknown',reason:'unknown <script>x</script>'},selectionBias:{status:'unknown',reason:'unknown'},warnings:[],contentHash:'b'.repeat(64)}})};};
  try{
    w.eval(source);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    const panel=w.document.getElementById('research-statistics-audit');assert.ok(panel);panel.querySelector('[data-statistics-id]').value='run_fixture';
    await panel.querySelector('[data-statistics-form]').onsubmit({preventDefault(){},currentTarget:panel.querySelector('[data-statistics-form]')});
    assert.equal(panel.querySelector('img,script'),null);assert.match(panel.textContent,/img src=x/);
    panel.querySelector('[data-statistics-output]').textContent='private';
    w.document.getElementById('market-workspace-shell').dataset.marketScope='crypto';w.dispatchEvent(new w.Event('mm-workspace-context'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(panel.querySelector('[data-statistics-output]').textContent,'');assert.match(panel.textContent,/crypto/);
  }finally{dom.window.close();}
});

test('statistical audit edits cancel the previous calculation and guest context removes private references',async()=>{
 const source=fs.readFileSync('src/web/public/statistical-audit-workspace.js','utf8'),dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"><div id="mm-research-lab"></div></div>',{url:'https://test.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;w.mm_isLoggedIn=true;w.mm_isGuest=false;let release,signal;
 w.fetch=async(_url,options)=>{signal=options.signal;return new Promise(resolve=>release=resolve);};
 try{w.eval(source);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.getElementById('research-statistics-audit'),form=panel.querySelector('form');panel.querySelector('[data-statistics-id]').value='run_fixture';panel.querySelector('[data-statistics-output]').textContent='private';const pending=form.onsubmit({preventDefault(){},currentTarget:form});panel.querySelector('[data-statistics-id]').dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(signal.aborted,true);assert.equal(panel.querySelector('[data-statistics-output]').textContent,'');release({ok:true,json:async()=>({success:true,data:{}})});await pending;assert.equal(panel.querySelector('[data-statistics-output]').textContent,'');w.mm_isGuest=true;w.dispatchEvent(new w.Event('mm-workspace-context'));assert.equal(panel.textContent,'');}finally{w.close();}
});
