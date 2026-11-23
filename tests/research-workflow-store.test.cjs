const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {ResearchWorkflowStore}=require('../src/features/research-workflow-store');
const {createHash}=require('node:crypto');
const projectId='project_00000000-0000-0000-0000-000000000001', hash='a'.repeat(64);
const market='stocks', actor='alice';
function fixture(fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-workflow-store-')),state=new SQLiteStateStore(path.join(dir,'db.sqlite'),dir);
 const now={value:Date.parse('2026-11-19T06:02:00Z')},source={hash,calls:0},dependencies={now:()=>now.value,projectMarket:id=>id===projectId?market:null,dependencyFailure:()=>source.hash===hash?null:'上游快照已变化',buildReport:()=>null,
  resolve:(_definition,step)=>{source.calls++;return source.hash===step.reference.contentHash?{status:'completed',outputHash:source.hash,message:'固定快照已核验'}:{status:'failed',message:'当前证据缺失或变化'};}};
 let seq=0;
 const definition={market,projectId,title:'隔离流程',attemptBudget:3,steps:[{id:'data',label:'快照',kind:'snapshot',dependsOn:[],reference:{id:'fixed-snapshot',contentHash:hash}},{id:'review',label:'复查',kind:'manual-review',dependsOn:['data']}]};
 const store=new ResearchWorkflowStore(state,dependencies);
 const confirm=(store,command,p,key='workflow-request-'+(++seq),by=actor)=>store.confirm(market,command,{expectedRevision:p.expectedRevision,expiresAt:p.expiresAt,previewToken:p.previewToken,acknowledge:true,requestId:key},by);
 const apply=(command,storeOverride=store)=>confirm(storeOverride,command,storeOverride.preview(market,command,actor));
 try{return fn({state,now,source,dependencies,definition,store,confirm,apply});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
test('publishing a new definition preserves the active run and restart never advances it',()=>fixture(({state,definition,source,dependencies,store,apply})=>{
 const published=apply({action:'publish',definition}),started=apply({action:'start',definitionId:published.definitionId,definitionVersion:1});
 apply({action:'publish',definitionId:published.definitionId,definition:{...definition,title:'新定义'}});
 const reopened=new ResearchWorkflowStore(state,dependencies),saved=reopened.getRun(market,started.runId);
 assert.equal(saved.definition.version,1);assert.equal(saved.definition.definition.title,'隔离流程');assert.equal(saved.view.revision,0);
 assert.equal(source.calls,0);assert.equal(reopened.list(market).definitions.at(-1).version,2);
 assert.throws(()=>reopened.getRun('crypto',started.runId),/不存在/);
 assert.throws(()=>reopened.preview('crypto',{action:'start',definitionId:published.definitionId,definitionVersion:1},actor),/不存在/);
}));
test('changed evidence or expired and foreign confirmation tokens never alter the run',()=>fixture(({state,definition,source,now,store,apply,confirm})=>{
 const published=apply({action:'publish',definition}),{runId}=apply({action:'start',definitionId:published.definitionId,definitionVersion:1});
 const command={action:'step',runId,stepId:'data'},p=store.preview(market,command,actor),audits=state.listAudits();
 assert.equal(store.getRun(market,runId).view.revision,0);
 assert.throws(()=>confirm(store,command,p,undefined,'eve'),/凭据/);
 source.hash='b'.repeat(64);assert.throws(()=>confirm(store,command,p),/证据|变化/);
 assert.deepEqual(state.listAudits(),audits);
 const failed=store.preview(market,command,actor);assert.equal(failed.outcome.status,'failed');confirm(store,command,failed);
 assert.equal(store.getRun(market,runId).view.state,'blocked');
 source.hash=hash;const fresh=store.preview(market,command,actor);now.value+=300001;
 assert.throws(()=>confirm(store,command,fresh),/过期/);
 assert.equal(store.getRun(market,runId).view.revision,1);
}));
test('confirmed operations retry across restart and a restricted review requires an explicit decision',()=>fixture(({state,definition,dependencies,store,apply,confirm})=>{
 const command={action:'publish',definition},p=store.preview(market,command,actor),key='workflow-publish-retry';
 const first=confirm(store,command,p,key),reopened=new ResearchWorkflowStore(state,dependencies);
 assert.deepEqual(confirm(reopened,command,p,key),first);
 assert.throws(()=>confirm(reopened,{...command,definition:{...definition,title:'另一个流程'}},p,key),/幂等/);
 const {runId}=apply({action:'start',definitionId:first.definitionId,definitionVersion:1});
 apply({action:'step',runId,stepId:'data'});
 assert.throws(()=>store.preview(market,{action:'step',runId,stepId:'review'},actor),/明确.*结论/);
 assert.throws(()=>store.preview(market,{action:'step',runId,stepId:'review',result:{status:'completed'}},actor),/字段/);
 apply({action:'step',runId,stepId:'review',review:{decision:'approve',note:'已核验复查证据'}});
 assert.equal(store.getRun(market,runId).view.state,'completed');
}));
test('the report archive and run event commit atomically and download keeps the original after source loss',()=>fixture(({state,definition,dependencies,store,apply,confirm})=>{
 const reportBody={project:{id:projectId,market},retrospective:{columns:[]}},report={...reportBody,contentHash:createHash('sha256').update(JSON.stringify(reportBody)).digest('hex')};
 const resolve=dependencies.resolve;
 dependencies.resolve=(...args)=>args[1].kind==='report'?{status:'completed',outputHash:report.contentHash,message:'归档报告'}:resolve(...args);
 dependencies.buildReport=()=>report;
 definition.steps.push({id:'report',label:'报告',kind:'report',dependsOn:['review'],linkIds:['first','second']});
 const published=apply({action:'publish',definition}),{runId}=apply({action:'start',definitionId:published.definitionId,definitionVersion:1});
 apply({action:'step',runId,stepId:'data'});
 apply({action:'step',runId,stepId:'review',review:{decision:'approve',note:'已检查'}});
 const command={action:'step',runId,stepId:'report'},preview=store.preview(market,command,actor);
 const old=state.appendAudit; state.appendAudit=()=>{throw Error('audit unavailable');};
 try{assert.throws(()=>confirm(store,command,preview),/audit unavailable/);}finally{state.appendAudit=old;}
 assert.equal(store.getRun(market,runId).view.revision,2);
 assert.equal(state.get('research-workflow-report:v1:'+runId+':report'),null);
 confirm(store,command,preview);
 dependencies.buildReport=()=>null;
 assert.deepEqual(store.getReport(market,runId,'report').report,report);
 assert.throws(()=>store.getReport('crypto',runId,'report'),/不存在/);
 state.set('research-workflow-report:v1:'+runId+':report',{...report,project:{...report.project,title:'篡改'}});
 assert.throws(()=>store.getReport(market,runId,'report'),/Hash/);
}));
