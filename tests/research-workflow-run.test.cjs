const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {defineResearchWorkflow}=require('../src/features/research-workflow-definition');
const {appendWorkflowEvent,createWorkflowRun,projectWorkflowRun}=require('../src/features/research-workflow-run');
const at=i=>new Date(Date.UTC(2026,10,19,6,i)).toISOString();
const h='a'.repeat(64);
function fixture(attemptBudget=3){
 const definition=defineResearchWorkflow({title:'隔离流程',market:'stocks',projectId:'project_00000000-0000-0000-0000-000000000001',attemptBudget,steps:[
  {id:'snapshot',label:'快照',kind:'snapshot',dependsOn:[],reference:{id:'fixed',contentHash:h}},
  {id:'review',label:'复查',kind:'manual-review',dependsOn:['snapshot']},
 ]});
 return {definition,run:createWorkflowRun(definition,'admin',at(0))};
}
const passed=(stepId)=>({action:'step',stepId,outcome:{status:'completed',outputHash:h,message:'固定证据已核验'}});
test('explicit retry, pause and resume are replayed without rerunning any steps',()=>{
 const {definition:d,run}=fixture();
 assert.throws(()=>appendWorkflowEvent(d,run,passed('review'),'admin',at(1)),/依赖/);
 const failed=appendWorkflowEvent(d,run,{action:'step',stepId:'snapshot',outcome:{status:'failed',message:'暂时缺少快照'}},'admin',at(1));
 assert.equal(projectWorkflowRun(d,failed).state,'blocked');
 assert.equal(projectWorkflowRun(d,failed).remainingAttempts,2);
 const paused=appendWorkflowEvent(d,failed,{action:'pause',reason:'等待证据'},'admin',at(2));
 assert.throws(()=>appendWorkflowEvent(d,paused,passed('snapshot'),'admin',at(3)),/暂停/);
 const resumed=appendWorkflowEvent(d,paused,{action:'resume',reason:'已核对存档'},'admin',at(3));
 assert.equal(projectWorkflowRun(d,JSON.parse(JSON.stringify(resumed))).state,'blocked');
 const snapshot=appendWorkflowEvent(d,resumed,passed('snapshot'),'admin',at(4));
 assert.deepEqual(projectWorkflowRun(d,snapshot).readyStepIds,['review']);
 const completed=appendWorkflowEvent(d,snapshot,passed('review'),'admin',at(5));
 const projected=projectWorkflowRun(d,completed);
 assert.equal(projected.state,'completed');assert.equal(projected.remainingAttempts,0);
 assert.equal(projected.steps.find(step=>step.id==='snapshot').attempts,2);
 assert.equal(completed.events[0].command.outcome.message,'暂时缺少快照');
 assert.throws(()=>appendWorkflowEvent(d,completed,passed('review'),'admin',at(6)),/完成/);
});
test('failed attempts use budget; modified history or a new definition cannot replace a running version',()=>{
 const {definition:d,run}=fixture(2);
 const failed=appendWorkflowEvent(d,run,{action:'step',stepId:'snapshot',outcome:{status:'failed',message:'引用变更'}},'admin',at(1));
 assert.equal(projectWorkflowRun(d,failed).state,'budget-exhausted');
 assert.throws(()=>appendWorkflowEvent(d,failed,passed('snapshot'),'admin',at(2)),/预算/);
 const changed=structuredClone(failed);changed.events[0].command.outcome.message='篡改';
 assert.throws(()=>projectWorkflowRun(d,changed),/Hash/);
 assert.throws(()=>projectWorkflowRun({...d,contentHash:'b'.repeat(64)},failed),/定义/);
 assert.throws(()=>appendWorkflowEvent(d,run,passed('snapshot'),'admin',new Date(Date.parse(at(0))-1).toISOString()),/时间/);
});
