const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
require('ts-node/register/transpile-only');
process.env.MONEYMONEY_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'mm-report-schedule-'));
const { SQLiteStateStore } = require('../src/storage/sqlite-state');
const { ReportScheduleStore } = require('../src/features/report-schedules');
const { createHash } = require('node:crypto');

const projectId = 'project_00000000-0000-0000-0000-000000000001';
const linkIds = ['link-1', 'link-2'];
const now = Date.parse('2026-10-28T01:30:00Z'); // 09:30 Asia/Shanghai

function fixture(generate = () => ({ html: '<html>report</html>', json: '{"report":true}' })) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-report-store-'));
  const state = new SQLiteStateStore(path.join(dir, 'state.sqlite'), dir);
  const root = path.join(dir, 'reports');
  const store = new ReportScheduleStore(state, root, generate, () => now);
  return { state, root, store, close() { state.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('scheduled report generates local html and json once per window', () => {
  const f = fixture();
  try {
    const schedule = f.store.create({ projectId, linkIds, cadence: 'daily', timeOfDay: '09:00', requestId: 'request-id-0000001' });
    assert.equal(schedule.enabled, true);
    assert.equal(schedule.timezone, 'Asia/Shanghai');
    const first = f.store.runDue();
    assert.deepEqual(first.generated, [schedule.id]);
    const folder = path.join(f.root, schedule.id);
    const published = path.join(folder, '2026-10-28_daily.report');
    const manifestPath = path.join(published, 'manifest.json');
    assert.equal(fs.existsSync(manifestPath), true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.projectId, projectId);
    assert.deepEqual(manifest.linkIds, linkIds);
    assert.match(manifest.htmlHash, /^[a-f0-9]{64}$/);
    assert.equal(manifest.schema,2);assert.equal(manifest.scheduleVersion,schedule.version);
    assert.match(manifest.runId,/^[a-f0-9]{64}$/);
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(published,'report.html'))).digest('hex'),manifest.htmlHash);
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(published,'report.json'))).digest('hex'),manifest.jsonHash);
    assert.deepEqual(fs.readdirSync(folder),['2026-10-28_daily.report']);
    const second = f.store.runDue();
    assert.deepEqual(second.generated, []);
    assert.equal(f.store.get(schedule.id).lastRunWindow, '2026-10-28:daily');
  } finally {
    f.close();
  }
});

test('schedule updates require version and delete keeps audit history', () => {
  const f = fixture();
  try {
    const schedule = f.store.create({ projectId, linkIds, cadence: 'daily', timeOfDay: '09:00', requestId: 'request-id-0000002' });
    assert.throws(() => f.store.update(schedule.id, 99, { enabled: false }), /版本/);
    const updated = f.store.update(schedule.id, schedule.version, { enabled: false });
    assert.equal(updated.enabled, false);
    assert.equal(updated.version, 2);
    assert.equal(f.store.preview(schedule.id).due, false);
    const removed = f.store.remove(schedule.id, updated.version);
    assert.equal(removed.deleted, true);
    assert.equal(f.store.list().length, 0);
    assert.equal(f.store.get(schedule.id).deleted, true);
    assert.throws(() => f.store.create({ projectId, linkIds: ['only-one'], cadence: 'daily', timeOfDay: '09:00', requestId: 'request-id-0000003' }), /2–6/);
    assert.throws(() => f.store.create({ projectId, linkIds, cadence: 'hourly', timeOfDay: '09:00', requestId: 'request-id-0000004' }), /频率/);
  } finally {
    f.close();
  }
});

test('failed generation is recorded and retries stop after three attempts in the same window', () => {
  const f = fixture(() => { throw Error('report builder unavailable'); });
  try {
    const schedule = f.store.create({ projectId, linkIds, cadence: 'daily', timeOfDay: '09:00', requestId: 'request-id-0000005' });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = f.store.runDue();
      assert.equal(result.failed.length, 1);
    }
    const blocked = f.store.runDue();
    assert.equal(blocked.failed.length, 0);
    assert.deepEqual(blocked.skipped, [schedule.id]);
    const record = f.store.get(schedule.id);
    assert.equal(record.failureCount, 3);
    assert.equal(record.lastRunWindow, null);
  } finally {
    f.close();
  }
});

test('weekly schedules only run on Monday after the chosen time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-report-weekly-'));
  const state = new SQLiteStateStore(path.join(dir, 'state.sqlite'), dir);
  try {
    const wednesday = new ReportScheduleStore(state, path.join(dir, 'reports'), () => ({ html: 'h', json: '{}' }), () => now);
    const schedule = wednesday.create({ projectId, linkIds, cadence: 'weekly', timeOfDay: '09:00', requestId: 'request-id-0000006' });
    assert.equal(wednesday.preview(schedule.id).due, false);
    const mondayNow = Date.parse('2026-11-02T01:30:00Z');
    const monday = new ReportScheduleStore(state, path.join(dir, 'reports'), () => ({ html: 'h', json: '{}' }), () => mondayNow);
    assert.equal(monday.preview(schedule.id).due, true);
  } finally {
    state.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second SQLite connection does not generate a window while its lease is held',()=>{
 const f=fixture();
 const secondState=new SQLiteStateStore(path.join(path.dirname(f.root),'state.sqlite'),path.dirname(f.root));
 try{
  let generated=0,other;
  const second=new ReportScheduleStore(secondState,f.root,()=>{generated++;return {html:'second report',json:'{}'};},()=>now);
  const first=new ReportScheduleStore(f.state,f.root,()=>{
   generated++;other=second.runDue();return {html:'first report',json:'{}'};
  },()=>now);
  const row=first.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'report-concurrency-0001'});
  assert.deepEqual(first.runDue().generated,[row.id]);assert.deepEqual(other.generated,[]);
  assert.equal(generated,1);
 }finally{secondState.close();f.close();}
});

test('a previously published manifest is never accepted without matching files and saved identity',()=>{
 let calls=0;
 const f=fixture(()=>{calls++;return {html:'unreachable',json:'{}'};});
 try{
  const row=f.store.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'report-manifest-0001'});
  const folder=path.join(f.root,row.id);
  fs.mkdirSync(folder,{recursive:true});
  const file=path.join(folder,'2026-10-28_daily.manifest.json');
  fs.writeFileSync(file,'{"unverified":true}');
  const result=f.store.runDue();
  assert.equal(result.failed.length,1);assert.match(result.failed[0].reason,/核验/);
  assert.equal(f.store.get(row.id).lastRunWindow,null);
  assert.equal(fs.readFileSync(file,'utf8'),'{"unverified":true}');assert.equal(calls,0);
 }finally{f.close();}
});

test('changing the schedule version during generation prevents publication of the superseded preview',()=>{
 const f=fixture();const secondState=new SQLiteStateStore(path.join(path.dirname(f.root),'state.sqlite'),path.dirname(f.root));
 try{
  let row;
  const second=new ReportScheduleStore(secondState,f.root,()=>({html:'unused',json:'{}'}),()=>now);
  const first=new ReportScheduleStore(f.state,f.root,()=>{
   second.update(row.id,row.version,{enabled:false});return {html:'do not publish',json:'{}'};
  },()=>now);
  row=first.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'report-current-version-1'});
  assert.deepEqual(first.runDue().generated,[]);
  assert.equal(first.get(row.id).lastGeneratedAt,null);
  const folder=path.join(f.root,row.id);
  assert.equal(fs.existsSync(folder)&&fs.readdirSync(folder).some(name=>name.includes('manifest')),false);
 }finally{secondState.close();f.close();}
});

test('restart reconciles a valid legacy publication using its original generation time',()=>{
 const f=fixture(()=>{throw Error('existing publication must not be rendered twice');});
 try{
  const row=f.store.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'legacy-valid-report-0001'});
  const folder=path.join(f.root,row.id),base=path.join(folder,'2026-10-28_daily'),generatedAt=new Date(now).toISOString();
  fs.mkdirSync(folder,{recursive:true});
  const html='<html>historical</html>',json='{"historic":true}',sha=value=>createHash('sha256').update(value).digest('hex');
  fs.writeFileSync(base+'.html',html);fs.writeFileSync(base+'.json',json);
  fs.writeFileSync(base+'.manifest.json',JSON.stringify({scheduleId:row.id,projectId,linkIds,window:'2026-10-28:daily',
   generatedAt,htmlHash:sha(html),jsonHash:sha(json)}));
  const result=f.store.runDue(now+60000);
  assert.deepEqual(result,{generated:[],skipped:[row.id],failed:[]});
  assert.equal(f.store.get(row.id).lastGeneratedAt,generatedAt);
  assert.equal(f.state.listAudits().filter(a=>a.action==='report-schedule-reconciled').length,1);
  assert.equal(fs.readFileSync(base+'.html','utf8'),html);
 }finally{f.close();}
});

test('failure committing the audit leaves complete files and restart reconciles one original run',()=>{
 const f=fixture();
 try{
  let builds=0,failOnce=true;
  const interrupted={
   health:f.state.health,
   ...Object.fromEntries(['get','set','transaction','acquireLease','refreshLease','releaseLease'].map(key=>[key,f.state[key].bind(f.state)])),
   appendAudit:event=>{
    if(failOnce&&event.action==='report-schedule-generated'){failOnce=false;throw Error('isolated audit failure');}
    f.state.appendAudit(event);
   },
  };
  const first=new ReportScheduleStore(interrupted,f.root,()=>{builds++;return {html:'saved original',json:'{}'};},()=>now);
  const row=first.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'report-resume-audit-0001'});
  assert.match(first.runDue().failed[0].reason,/isolated audit failure/);
  assert.equal(first.get(row.id).lastRunWindow,null);
  const publication=path.join(f.root,row.id,'2026-10-28_daily.report'),manifest=JSON.parse(fs.readFileSync(path.join(publication,'manifest.json'),'utf8'));
  assert.equal(fs.readFileSync(path.join(publication,'report.html'),'utf8'),'saved original');
  const restarted=new ReportScheduleStore(f.state,f.root,()=>{throw Error('must not regenerate');},()=>now+60000);
  assert.deepEqual(restarted.runDue(),{generated:[],skipped:[row.id],failed:[]});
  assert.equal(restarted.get(row.id).lastGeneratedAt,manifest.generatedAt);assert.equal(builds,1);
  assert.equal(f.state.listAudits().filter(x=>x.id==='report-run:'+manifest.runId).length,1);
 }finally{f.close();}
});

test('a matching manifest cannot credit changed report bytes after interruption',()=>{
 const f=fixture(()=>{throw Error('damaged publication must not be replaced');});
 try{
  const row=f.store.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'legacy-damaged-report-0001'});
  const folder=path.join(f.root,row.id),base=path.join(folder,'2026-10-28_daily'),generatedAt=new Date(now).toISOString();
  fs.mkdirSync(folder,{recursive:true});
  const original='original report bytes',damaged='modified report bytes',json='{}',sha=value=>createHash('sha256').update(value).digest('hex');
  fs.writeFileSync(base+'.html',damaged);fs.writeFileSync(base+'.json',json);
  fs.writeFileSync(base+'.manifest.json',JSON.stringify({scheduleId:row.id,projectId,linkIds,window:'2026-10-28:daily',
   generatedAt,htmlHash:sha(original),jsonHash:sha(json)}));
  assert.match(f.store.runDue().failed[0].reason,/无法核验/);
  assert.equal(f.store.get(row.id).lastRunWindow,null);
  assert.equal(fs.readFileSync(base+'.html','utf8'),damaged);
 }finally{f.close();}
});

test('archived bytes keep their original report identity after schedule edits and removal',()=>{
 const f=fixture();
 try{
  const row=f.store.create({projectId,linkIds,cadence:'daily',timeOfDay:'09:00',requestId:'archive-read-report-0001'});
  f.store.runDue();
  const proof=f.store.latestArchivedProof(row.id);
  assert.equal(proof.window,'2026-10-28:daily');
  const updated=f.store.update(row.id,1,{linkIds:['link-3','link-4'],cadence:'weekly'});
  f.store.remove(row.id,updated.version);
  const artifact=f.store.archivedReport(row.id,proof.window,proof.runId,'html');
  assert.equal(artifact.bytes.toString('utf8'),'<html>report</html>');
  assert.equal(artifact.hash,proof.htmlHash);
  assert.throws(()=>f.store.archivedReport(row.id,proof.window,'0'.repeat(64),'html'),/不存在/);
  const directory=path.join(f.root,row.id,'2026-10-28_daily.report');
  const file=path.join(directory,'manifest.json'),manifest=JSON.parse(fs.readFileSync(file,'utf8')),altered='updated report bytes';
  fs.writeFileSync(path.join(directory,'report.html'),altered);
  fs.writeFileSync(file,JSON.stringify({...manifest,htmlHash:createHash('sha256').update(altered).digest('hex')}));
  assert.throws(()=>f.store.archivedReport(row.id,proof.window,proof.runId,'json'),/原始审计不一致/);
  assert.equal(fs.readFileSync(path.join(directory,'report.html'),'utf8'),altered);
 }finally{f.close();}
});
