const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {defineResearchWorkflow}=require('../src/features/research-workflow-definition');
const pin=id=>({id,contentHash:'a'.repeat(64)});
function input(){
 return {title:'隔离研究流程',market:'stocks',projectId:'project_00000000-0000-0000-0000-000000000001',attemptBudget:10,steps:[
  {id:'report',label:'报告',kind:'report',dependsOn:['review'],linkIds:['link-1','link-2']},
  {id:'stress',label:'压力',kind:'stress',dependsOn:['snapshot'],reference:pin('stress-evidence')},
  {id:'snapshot',label:'数据',kind:'snapshot',dependsOn:['screen'],reference:pin('snapshot-evidence')},
  {id:'review',label:'复查',kind:'manual-review',dependsOn:['stress','backtest']},
  {id:'backtest',label:'回测',kind:'backtest',dependsOn:['snapshot'],reference:pin('saved-backtest')},
  {id:'screen',label:'筛选',kind:'screen',dependsOn:[],reference:pin('saved-screen')},
 ]};
}
test('workflow definitions normalize a stable dependency graph and bind all selected evidence',()=>{
 const first=defineResearchWorkflow(input());
 assert.deepEqual(first.order,['screen','snapshot','backtest','stress','review','report']);
 const reordered=input();reordered.steps.reverse();reordered.steps.find(step=>step.id==='review').dependsOn.reverse();
 assert.equal(defineResearchWorkflow(reordered).contentHash,first.contentHash);
 reordered.steps.find(step=>step.id==='snapshot').reference.contentHash='b'.repeat(64);
 assert.notEqual(defineResearchWorkflow(reordered).contentHash,first.contentHash);
});
test('workflow definitions reject cycles, missing dependencies and bypassed stage gates',()=>{
 const cycles=input();cycles.steps.find(step=>step.id==='screen').dependsOn=['report'];
 assert.throws(()=>defineResearchWorkflow(cycles),/环路/);
 const missing=input();missing.steps.find(step=>step.id==='review').dependsOn=['absent'];
 assert.throws(()=>defineResearchWorkflow(missing),/依赖.*不存在/);
 const bypass=input();bypass.steps.find(step=>step.id==='report').dependsOn=['snapshot'];
 assert.throws(()=>defineResearchWorkflow(bypass),/人工复查/);
 const noSnapshot=input();noSnapshot.steps.find(step=>step.id==='backtest').dependsOn=['screen'];
 assert.throws(()=>defineResearchWorkflow(noSnapshot),/快照/);
});
test('definitions reject oversized budgets, duplicate links and client results or execution options',()=>{
 assert.throws(()=>defineResearchWorkflow({...input(),attemptBudget:5}),/预算/);
 assert.throws(()=>defineResearchWorkflow({...input(),market:'overview'}),/市场/);
 const repeat=input();repeat.steps.find(step=>step.id==='report').linkIds=['a','a'];
 assert.throws(()=>defineResearchWorkflow(repeat),/报告引用/);
 const output=input();output.steps.find(step=>step.id==='stress').result={profit:99};
 assert.throws(()=>defineResearchWorkflow(output),/字段/);
 assert.throws(()=>defineResearchWorkflow({...input(),automatic:true}),/字段/);
});
