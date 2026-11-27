const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {ReportScheduleStore}=require('../src/features/report-schedules');
const {ReportScheduleManagement}=require('../src/features/report-schedule-management');
const projectId='project_00000000-0000-0000-0000-000000000001';
const fixture=()=>{
 const data=process.env.MONEYMONEY_DATA_DIR,state=new SQLiteStateStore(path.join(data,'management-'+require('node:crypto').randomUUID()+'.sqlite'),data);
 let now=Date.parse('2026-11-27T01:00:00Z');
 const project={market:'stocks',title:'保存项目',version:4,references:[1,2,3].map(x=>({linkId:'link-'+x,kind:'evidence',id:'ref-'+x,market:x===3?'crypto':'stocks',hash:String(x).repeat(64)}))};
 const inspect=id=>{assert.equal(id,projectId);return project;};
 const schedule=new ReportScheduleStore(state,path.join(data,'report-management'),()=>{throw Error('planning must not render');},()=>now);
 return {state,schedule,project,make:()=>new ReportScheduleManagement(state,schedule,inspect,()=>now),advance:ms=>{now+=ms;}};
};
const command={kind:'create',projectId,linkIds:['link-1','link-2'],cadence:'daily',timeOfDay:'11:00'};
const confirmation=(preview,id='schedule-request-0001')=>({expectedVersion:preview.expectedVersion,expiresAt:preview.expiresAt,token:preview.token,requestId:id,acknowledge:true});
test('report commands require exact project references, owner, preview, explicit confirmation, and safe retry',()=>{
 const f=fixture();
 try{
  const management=f.make();
  assert.throws(()=>management.preview('crypto',command,'owner'),/不存在/);
  assert.throws(()=>management.preview('stocks',{...command,linkIds:['link-1','unknown']},'owner'),/固定引用/);
  assert.throws(()=>management.preview('stocks',{...command,linkIds:['link-1','link-3']},'owner'),/同一市场/);
  const p=management.preview('stocks',command,'owner'),c=confirmation(p);
  assert.equal(p.writes,false);assert.equal(p.externalNotifications,false);assert.equal(f.schedule.list().length,0);
  f.project.references[0].hash='a'.repeat(64);
  assert.throws(()=>management.confirm('stocks',command,c,'owner'),/证据或预览已变化/);
  f.project.references[0].hash='1'.repeat(64);
  assert.throws(()=>management.confirm('stocks',command,{...c,acknowledge:false},'owner'),/明确确认/);
  assert.throws(()=>management.confirm('stocks',command,c,'different'),/预览已变化/);
  const record=management.confirm('stocks',command,c,'owner');
  assert.equal(record.enabled,true);assert.equal(record.version,1);
  f.advance(10*60_000);
  assert.deepEqual(f.make().confirm('stocks',command,c,'owner'),record);
  assert.throws(()=>f.make().confirm('stocks',{...command,timeOfDay:'12:00'},c,'owner'),/幂等键/);
  assert.equal(f.schedule.list().length,1);
 }finally{f.state.close();}
});
test('project changes and stale schedule versions reject writes; pause and delete preserve history',()=>{
 const f=fixture();
 try{
  const m=f.make(),old=m.preview('stocks',command,'owner');f.project.version++;
  assert.throws(()=>m.confirm('stocks',command,confirmation(old),'owner'),/证据或预览已变化/);
  const created=m.confirm('stocks',command,confirmation(m.preview('stocks',command,'owner')),'owner');
  const pause={kind:'set-enabled',id:created.id,enabled:false},del={kind:'remove',id:created.id};
  const pd=m.preview('stocks',del,'owner'),pp=m.preview('stocks',pause,'owner');
  const paused=m.confirm('stocks',pause,confirmation(pp,'schedule-request-0002'),'owner');assert.equal(paused.enabled,false);
  assert.throws(()=>m.confirm('stocks',del,confirmation(pd,'schedule-request-0003'),'owner'),/版本已变化/);
  const removed=m.confirm('stocks',del,confirmation(m.preview('stocks',del,'owner'),'schedule-request-0003'),'owner');
  assert.equal(removed.deleted,true);assert.equal(m.list('stocks',projectId).length,0);assert.equal(f.schedule.get(created.id).version,3);
 }finally{f.state.close();}
});
