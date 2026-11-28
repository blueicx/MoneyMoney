const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),{JSDOM}=require('jsdom');
require('ts-node/register/transpile-only');

const at='2026-01-02T00:00:00.000Z',asOf='2026-10-28T00:00:00.000Z';
function fixtures(overrides={}){
  const {createEvidenceSnapshot}=require('../src/features/decision-intelligence');
  const income=createEvidenceSnapshot({id:'income-fixture',market:'stocks',instrument:'stock:us:AAPL',workspace:'three-statement',dataStatus:'historical',source:{id:'sec',name:'SEC fixture'},observedAt:at,fetchedAt:at,fields:{revenue:1000}});
  const balance=createEvidenceSnapshot({id:'balance-fixture',market:'stocks',instrument:'stock:us:AAPL',workspace:'three-statement',dataStatus:'historical',source:{id:'sec',name:'SEC fixture'},observedAt:at,fetchedAt:at,fields:{cash:1000,receivables:200,inventory:300,payables:300,ppe:500,debt:700,equity:1000,...overrides}});
  return {income,balance};
}
function input(evidence){
  return {
    market:'stocks',instrument:'stock:us:AAPL',asOf,evidence:{income:evidence.income.id,balance:evidence.balance.id},
    assumptions:{
      forecastYears:2,
      segments:[{id:'devices',label:'Devices',initialRevenuePct:60,growthPct:[10,8]},{id:'services',label:'Services',initialRevenuePct:40,growthPct:[12,15]}],
      cogsPctRevenue:[55,54],operatingExpensePctRevenue:[30,30],depreciationPctRevenue:[5,5],capexPctRevenue:[6,6],
      workingCapitalPctRevenue:25,receivablePctRevenue:20,inventoryPctRevenue:30,payablePctRevenue:30,interestRatePct:5,taxRatePct:20,
      debtRepaymentByYear:[50,50],
      financingScenarios:[{id:'base',label:'Base',equityIssuanceByYear:[0,0],debtIssuanceByYear:[0,0],dividendPayoutPct:[0,20]}],
    },
  };
}

test('three-statement model only publishes linked scenarios after cash and balance checks pass',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures(),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:id===evidence.balance.id?evidence.balance:null},()=>Date.parse(asOf));
  const result=store.preview(input(evidence));
  assert.equal(result.status,'balanced');
  assert.equal(result.scenarios.length,1);
  assert.equal(result.scenarios[0].incomeStatements.length,2);
  assert.equal(result.scenarios[0].balanceSheets.length,2);
  assert.equal(result.scenarios[0].cashFlows.length,2);
  assert.ok(result.scenarios[0].checks.every(check=>check.passed));
  assert.ok(result.scenarios[0].incomeStatements[0].segmentRevenue.devices>600);
  assert.ok(Math.abs(result.scenarios[0].balanceSheets[1].balanceDifference)<0.001);
  assert.equal(result.ordersCreated,0);assert.equal(result.modelCalls,0);assert.equal(result.contentHash.length,64);
});

test('failed opening or period balance exposes checks but no complete statement set',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures({equity:900}),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:id===evidence.balance.id?evidence.balance:null},()=>Date.parse(asOf));
  const result=store.preview(input(evidence));
  assert.equal(result.status,'rejected');
  assert.equal(result.checks.openingBalanced,false);
  assert.equal(result.scenarios[0].incomeStatements.length,0);
  assert.equal(result.scenarios[0].balanceSheets.length,0);
  assert.equal(result.scenarios[0].cashFlows.length,0);
  assert.match(result.reason,/勾稽失败/);
});

test('segment revenue compounds each saved annual growth in order and never revives a zero base',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures(),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:evidence.balance},()=>Date.parse(asOf));
  const draft=input(evidence),result=store.preview(draft),second=result.scenarios[0].incomeStatements[1];
  assert.ok(Math.abs(second.segmentRevenue.devices-600*1.1*1.08)<1e-8);
  assert.ok(Math.abs(second.segmentRevenue.services-400*1.12*1.15)<1e-8);
  assert.equal(result.calculationVersion,'three-statement-sequential-growth:v2');
  draft.assumptions.segments=[{id:'core',label:'Zero then growth',initialRevenuePct:100,growthPct:[-100,50]}];
  draft.assumptions.debtRepaymentByYear=[0,0];draft.assumptions.interestRatePct=0;
  const zero=store.preview(draft);assert.equal(zero.status,'balanced');
  assert.deepEqual(zero.scenarios[0].incomeStatements.map(row=>row.revenue),[0,0]);
});

test('negative model PPE rejects the entire scenario even when all three statements algebraically balance',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures({cash:10000,equity:10000}),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:evidence.balance},()=>Date.parse(asOf));
  const draft=input(evidence);Object.assign(draft.assumptions,{forecastYears:1,segments:[{id:'core',label:'Core',initialRevenuePct:100,growthPct:[0]}],cogsPctRevenue:[0],operatingExpensePctRevenue:[0],depreciationPctRevenue:[100],capexPctRevenue:[0],debtRepaymentByYear:[0],interestRatePct:0,taxRatePct:0,financingScenarios:[{id:'base',label:'Base',equityIssuanceByYear:[0],debtIssuanceByYear:[0],dividendPayoutPct:[0]}]});
  const result=store.preview(draft);assert.equal(result.status,'rejected');assert.deepEqual(result.scenarios[0].incomeStatements,[]);assert.match(result.scenarios[0].checks[0].reason,/固定资产|PPE/);
});

test('a rejected opening does not advertise cash or balance tie checks as passed without any period checks',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures({equity:900}),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:evidence.balance},()=>Date.parse(asOf));
  const result=store.preview(input(evidence));assert.equal(result.checks.cashTies,false);assert.equal(result.checks.balanceTies,false);
});

test('opening amount overflow is rejected instead of serializing nonfinite totals as null',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures({cash:1e308,receivables:1e308}),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:evidence.balance},()=>Date.parse(asOf));
  assert.throws(()=>store.preview(input(evidence)),/溢出|有限/);
});

test('working capital uses detailed balance ratios and exposes the unused legacy aggregate assumption',()=>{
  const {ThreeStatementModelService}=require('../src/features/three-statement-model'),evidence=fixtures(),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:evidence.balance},()=>Date.parse(asOf));
  const result=store.preview(input(evidence));assert.equal(result.workingCapitalBasis.declaredPctRevenue,25);assert.equal(result.workingCapitalBasis.appliedPctRevenue,20);assert.equal(result.workingCapitalBasis.aggregateUsed,false);
  assert.match(result.workingCapitalBasis.reason,/明细|应收/);
});

test('three-statement API is admin-only, CSRF protected and rejects client-supplied report fields',async()=>{
  const express=require('express'),{ThreeStatementModelService}=require('../src/features/three-statement-model'),{createThreeStatementRouter}=require('../src/web/three-statement-routes'),evidence=fixtures(),store=new ThreeStatementModelService({evidence:id=>id===evidence.income.id?evidence.income:id===evidence.balance.id?evidence.balance:null},()=>Date.parse(asOf)),app=express();
  app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')==='admin'?'admin':'guest'};next();});
  app.use('/api/research/three-statement',createThreeStatementRouter(store,{adminOnly:(req,res)=>{if(req.user.role==='admin')return true;res.status(403).json({success:false});return false;},csrfValid:req=>req.get('x-csrf-token')==='fixture-csrf'}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/research/three-statement/preview',admin={'content-type':'application/json','x-role':'admin'};
  try{
    assert.equal((await fetch(url,{method:'POST',headers:admin,body:JSON.stringify(input(evidence))})).status,403);
    assert.equal((await fetch(url,{method:'POST',headers:{...admin,'x-csrf-token':'fixture-csrf'},body:JSON.stringify({...input(evidence),clientMetrics:{netIncome:999}})})).status,400);
    assert.equal((await fetch(url,{method:'POST',headers:{...admin,'x-csrf-token':'fixture-csrf'},body:JSON.stringify(input(evidence))})).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('three-statement UI clears private results on context changes and sends no client statement result',async()=>{
  const source=fs.readFileSync('src/web/public/three-statement-workspace.js','utf8'),dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="fundamentals" data-instrument="stock:us:AAPL"><section data-workspace-id="fundamentals"><div class="collapse-body"></div></section></div>',{url:'https://test.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
  w.mm_isLoggedIn=true;w.mm_isGuest=false;let payload;
  w.fetch=async(_url,options)=>{payload=JSON.parse(options.body);return {ok:true,json:async()=>({success:true,reason:'calculated',data:{status:'rejected',contentHash:'a'.repeat(64),opening:{assets:1,liabilities:1,equity:0,balanceDifference:0},scenarios:[]}})};};
  try{
    w.eval(source);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    const panel=w.document.getElementById('three-statement-model');panel.querySelector('[data-three-income]').value='income';panel.querySelector('[data-three-balance]').value='balance';
    await panel.querySelector('[data-three-statement-form]').onsubmit({preventDefault(){},currentTarget:panel.querySelector('[data-three-statement-form]')});
    assert.equal(payload.assumptions.forecastYears,2);assert.equal(Object.hasOwn(payload,'incomeStatement'),false);
    assert.match(panel.querySelector('[data-three-output]').textContent,/rejected/);
    panel.querySelector('[data-three-output]').textContent='private';
    w.document.getElementById('market-workspace-shell').dataset.instrument='stock:us:MSFT';w.dispatchEvent(new w.Event('mm-workspace-context'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(panel.querySelector('[data-three-output]').textContent,'');assert.match(panel.textContent,/stock:us:MSFT/);
  }finally{w.close();}
});

test('editing a three-statement draft clears results and discards a late response for the old assumptions',async()=>{
 const source=fs.readFileSync('src/web/public/three-statement-workspace.js','utf8'),dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="fundamentals" data-instrument="stock:us:AAPL"><section data-workspace-id="fundamentals"><div class="collapse-body"></div></section></div>',{url:'https://test.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 w.mm_isLoggedIn=true;w.mm_isGuest=false;let release,signal;
 w.fetch=async(_url,options)=>{signal=options.signal;return new Promise(resolve=>release=resolve);};
 try{
  w.eval(source);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.getElementById('three-statement-model'),form=panel.querySelector('form'),output=panel.querySelector('[data-three-output]');
  panel.querySelector('[data-three-income]').value='income';panel.querySelector('[data-three-balance]').value='balance';output.textContent='old calculation';
  const pending=form.onsubmit({preventDefault(){},currentTarget:form});
  panel.querySelector('[data-three-assumptions]').dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(output.textContent,'');assert.equal(signal.aborted,true);
  release({ok:true,json:async()=>({success:true,reason:'old result',data:{status:'rejected',contentHash:'a'.repeat(64),opening:{assets:1,liabilities:1,equity:0,balanceDifference:0},scenarios:[]}})});await pending;
  assert.equal(output.textContent,'');assert.equal(form.querySelector('button').disabled,false);
 }finally{w.close();}
});

test('leaving the private three-statement workspace removes results and input references from the DOM',()=>{
 const source=fs.readFileSync('src/web/public/three-statement-workspace.js','utf8'),dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="fundamentals" data-instrument="stock:us:AAPL"><section data-workspace-id="fundamentals"><div class="collapse-body"></div></section></div>',{url:'https://test.invalid/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 w.mm_isLoggedIn=true;w.mm_isGuest=false;try{w.eval(source);w.document.dispatchEvent(new w.Event('DOMContentLoaded'));const panel=w.document.getElementById('three-statement-model');panel.querySelector('[data-three-output]').textContent='private';panel.querySelector('[data-three-income]').value='private-ref';w.mm_isGuest=true;w.dispatchEvent(new w.Event('mm-workspace-context'));assert.equal(panel.textContent,'');assert.equal(panel.querySelector('input'),null);assert.equal(panel.hidden,true);}finally{w.close();}
});
