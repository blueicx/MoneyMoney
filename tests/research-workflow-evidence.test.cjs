const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {defineResearchWorkflow}=require('../src/features/research-workflow-definition');
const {createWorkflowEvidenceResolver}=require('../src/features/research-workflow-evidence');
const hash=n=>n.repeat(64);
function fixture(){
 const pin=(id,digit)=>({id,contentHash:hash(digit)}),projectId='project_00000000-0000-0000-0000-000000000001';
 const definition=defineResearchWorkflow({market:'stocks',title:'数据血缘',projectId,attemptBudget:6,steps:[
  {id:'screen',kind:'screen',label:'筛选',dependsOn:[],reference:pin('screen-record','a')},
  {id:'snapshot',kind:'snapshot',label:'快照',dependsOn:['screen'],reference:pin('snapshot-record','b')},
  {id:'backtest',kind:'backtest',label:'回测',dependsOn:['snapshot'],reference:pin('backtest-record','c')},
  {id:'review',kind:'manual-review',label:'复查',dependsOn:['backtest']},
  {id:'report',kind:'report',label:'报告',dependsOn:['review'],linkIds:['first','second']},
 ]});
 const rows=new Map([
  ['screen-record',{id:'screen-record',market:'stocks',kind:'screen',contentHash:hash('a'),instruments:['stock:us:AAPL']}],
  ['snapshot-record',{id:'snapshot-record',market:'stocks',kind:'snapshot',contentHash:hash('b'),instruments:['stock:us:AAPL'],verificationHash:hash('e')}],
  ['backtest-record',{id:'backtest-record',market:'stocks',kind:'backtest',contentHash:hash('c'),instruments:['stock:us:AAPL'],snapshotHashes:[hash('b')]}],
 ]);
 const provider={read:(_market,_kind,id)=>rows.get(id),report:()=>({projectId,market:'stocks',contentHash:hash('d')})},adapters=createWorkflowEvidenceResolver(provider),completed=[];
 const run=id=>adapters.resolve(definition,definition.steps.find(step=>step.id===id),completed);
 const save=id=>{const result=run(id);assert.equal(result.status,'completed',result.message);completed.push({step:definition.steps.find(step=>step.id===id),outputHash:result.outputHash});};
 return {rows,provider,adapters,definition,completed,run,save};
}
test('a workflow edge does not substitute for screen membership or the saved backtest snapshot hash',()=>{
 const {rows,run,save}=fixture();save('screen');
 rows.get('snapshot-record').instruments=['stock:us:MSFT'];assert.match(run('snapshot').message,/筛选/);
 rows.get('snapshot-record').instruments=['stock:us:AAPL'];save('snapshot');
 rows.get('backtest-record').snapshotHashes=[hash('f')];assert.match(run('backtest').message,/快照/);
 rows.get('backtest-record').snapshotHashes=[hash('b')];save('backtest');
});
test('changed file fingerprints invalidate completed inputs; another market or project is never accepted',()=>{
 const {rows,provider,adapters,definition,completed,run,save}=fixture();save('screen');save('snapshot');save('backtest');
 assert.equal(adapters.dependencyFailure(definition,completed),null);
 rows.get('snapshot-record').verificationHash=hash('f');assert.match(adapters.dependencyFailure(definition,completed),/上游.*/);
 assert.equal(run('report').status,'failed');
 rows.get('snapshot-record').verificationHash=hash('e');
 rows.get('backtest-record').market='crypto';assert.equal(run('report').status,'failed');
 rows.get('backtest-record').market='stocks';
 completed.push({step:definition.steps.find(step=>step.id==='review'),outputHash:hash('a')});
 assert.equal(run('report').status,'completed');
 provider.report=()=>({projectId:'different',market:'stocks',contentHash:hash('d')});assert.equal(run('report').status,'failed');
});
