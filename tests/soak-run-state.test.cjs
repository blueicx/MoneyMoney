'use strict';
const test=require('node:test');
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const state=require('../scripts/lib/soak-run-state.cjs');

test('worker CLI returns failure when the signed run fails or lacks evidence',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'soak-worker-exit-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const scripts=path.join(root,'scripts'),dist=path.join(root,'dist');
 fs.mkdirSync(scripts);fs.mkdirSync(dist);
 const cli=path.join(scripts,'soak-supervisor.cjs');
 fs.copyFileSync(require.resolve('../scripts/soak-supervisor.cjs'),cli);
 fs.cpSync(path.join(__dirname,'../scripts/lib'),path.join(scripts,'lib'),{recursive:true});
 fs.writeFileSync(path.join(dist,'build-info.json'),JSON.stringify({commit:'a'.repeat(40)}));
 const build=require('../scripts/lib/soak-build-identity.cjs').readBuildIdentity(root);
 const heartbeat=stage=>`process.send({type:'soak-heartbeat',runId:process.env.MONEYMONEY_SOAK_RUN_ID,stage:'${stage}'});setTimeout(()=>process.exit(42),3000);`;
 const sealed=`require('./lib/soak-run-state.cjs').finishRun(process.cwd(),process.env.MONEYMONEY_SOAK_RUN_ID,'interrupted','prior interruption');`;
 for(const [source,status,reason,age=0] of [
  ['process.exit(37)','failed',/soak child exited 37/],
  ['process.exit(0)','failed',/acceptance evidence missing or invalid/],
  [heartbeat('warming'),'interrupted',/heartbeat gap exceeds five minutes/,state.MAX_GAP_MS+1000],
  [heartbeat('measurement'),'interrupted',/measurement start time is required/],
  [sealed+heartbeat('warming'),'interrupted',/^prior interruption$/],
 ]){
  const runId=require('node:crypto').randomUUID(),dir=path.join(root,'runs',runId);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(scripts,'long-session-smoke.cjs'),source);
  const child=spawn(process.execPath,[cli,'worker','--dir',root,'--runId',runId],{stdio:'ignore',timeout:15000});
  const exit=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
  const identity=state.processIdentity(child.pid);
  state.writeRun(root,state.createRun({runId,pid:child.pid,processIdentity:identity,buildRoot:root,startedAt:Date.now()-age,
   expectedBuildCommit:build.commit,expectedBuildFingerprint:build.fingerprint,requestedMinutes:1,
   logPath:path.join(dir,'supervisor.log')}));
  const result=await exit,record=state.readRun(root,runId);
  assert.ok(state.validRunProof(record));
  assert.equal(record.status,status);
  assert.ok(record.finishedAt>=record.startedAt);
  assert.match(record.reason,reason);
  assert.equal(result,1);
 }
});

test('a live child with matching OS start identity and fresh signed heartbeat is running',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-state-'));
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
 try {
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)});
  const identity=state.processIdentity(child.pid);
  assert.ok(identity);
  const run=state.createRun({runId:'30000000-0000-4000-8000-000000000010',pid:child.pid,processIdentity:identity,startedAt:Date.now()-1000,heartbeatAt:Date.now()-1000,logPath:path.join(dir,'run-a.ndjson')});
  state.writeRun(dir,run);
  assert.equal(state.inspectRun(dir,'30000000-0000-4000-8000-000000000010').status,'running');
  assert.equal(state.inspectRun(dir,'30000000-0000-4000-8000-000000000010').runId,'30000000-0000-4000-8000-000000000010');
 } finally {child.kill();fs.rmSync(dir,{recursive:true,force:true});}
});

test('dead child and stale heartbeat are interrupted; elapsed wall time cannot be resumed',()=>{
 const now=Date.now();
 const dead=state.createRun({runId:'30000000-0000-4000-8000-000000000011',pid:2147483647,processIdentity:'missing',startedAt:now-1200000,heartbeatAt:now-1200000,logPath:'x'});
 assert.equal(state.classifyRun(dead,{now,identity:null}).status,'interrupted');
 assert.match(state.classifyRun(dead,{now,identity:null}).reason,/process|heartbeat|sleep/i);
 const fresh=state.createRun({runId:'30000000-0000-4000-8000-000000000012',pid:process.pid,processIdentity:'wrong-start-token',startedAt:now-1000,heartbeatAt:now,logPath:'fresh'});
 assert.equal(state.classifyRun(fresh,{now,identity:'different-start-token'}).status,'interrupted');
});

test('gaps over five minutes are interrupted and each new run starts an independent clock and log',()=>{
 const now=Date.now();
 const interrupted=state.createRun({runId:'30000000-0000-4000-8000-000000000013',pid:process.pid,processIdentity:'id',startedAt:now-600001,heartbeatAt:now-300001,logPath:'gap.ndjson'});
 assert.equal(state.classifyRun(interrupted,{now,identity:'id'}).status,'interrupted');
 const next=state.createRun({runId:'30000000-0000-4000-8000-000000000014',pid:process.pid,processIdentity:'id',startedAt:now,heartbeatAt:now,logPath:'next.ndjson'});
 assert.equal(next.runId,'30000000-0000-4000-8000-000000000014');assert.equal(next.elapsedMs,0);assert.notEqual(next.runId,interrupted.runId);assert.notEqual(next.logPath,interrupted.logPath);
});

test('inspect rejects unknown run ids and persists process exit classification',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-inspect-'));
 try {
  assert.throws(()=>state.inspectRun(dir,'30000000-0000-4000-8000-000000000099'),/not found/i);
  const now=Date.now(),run=state.createRun({runId:'30000000-0000-4000-8000-000000000015',pid:2147483647,processIdentity:'gone',startedAt:now-1000,heartbeatAt:now-1000,logPath:path.join(dir,'exit.ndjson')});state.writeRun(dir,run);
  const result=state.inspectRun(dir,'30000000-0000-4000-8000-000000000015',{now});assert.equal(result.status,'interrupted');assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'runs','30000000-0000-4000-8000-000000000015.json'),'utf8')).status,'interrupted');assert.match(state.inspectRun(dir,'30000000-0000-4000-8000-000000000015',{now}).reason,/process|heartbeat/i);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

const {inspectDescriptor}=require('../scripts/soak-supervisor.cjs');
test('a legacy descriptor without signed heartbeat proof is explicitly interrupted',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-legacy-'));
 try {const file=path.join(dir,'legacy.json');fs.writeFileSync(file,JSON.stringify({pid:2147483647,launchedAt:new Date().toISOString(),artifacts:'private-path'}));const result=inspectDescriptor(file);assert.equal(result.status,'interrupted');assert.match(result.reason,/legacy run descriptor/i);assert.equal(JSON.stringify(result).includes('private-path'),false);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('wall time advancing while monotonic time is suspended records sleep as interrupted',()=>{
 const now=Date.now(),run=state.createRun({runId:'30000000-0000-4000-8000-000000000016',pid:process.pid,processIdentity:'id',startedAt:now,heartbeatAt:now,monotonicAt:1000,logPath:'sleep.ndjson'});
 assert.equal(state.classifyRun(run,{now:now+60000,monotonicNow:2000,identity:'id'}).status,'interrupted');
 assert.match(state.classifyRun(run,{now:now+60000,monotonicNow:2000,identity:'id'}).reason,/sleep/i);
});



test('a completed child cannot remain running when its PID no longer resolves to the saved start identity',async()=>{
 const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
 await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject)});
 const identity=state.processIdentity(child.pid);assert.ok(identity);
 const exited=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGKILL');await exited;
 const run=state.createRun({runId:'30000000-0000-4000-8000-000000000017',pid:child.pid,processIdentity:identity,startedAt:Date.now()-100,heartbeatAt:Date.now(),logPath:'exit.ndjson'});
 assert.equal(state.classifyRun(run,{identity:state.processIdentity(child.pid)}).status,'interrupted');
});





test('heartbeat cannot bridge a gap over five minutes even when both clocks advance together',()=>{
 const identity=state.processIdentity(process.pid),now=Date.now(),mono=performance.timeOrigin+performance.now();
 const run=state.createRun({runId:'30000000-0000-4000-8000-000000000001',pid:process.pid,processIdentity:identity,startedAt:now-360001,heartbeatAt:now-360001,monotonicAt:mono-360001,logPath:'gap-heartbeat.ndjson'}),dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-gap-heartbeat-'));state.writeRun(dir,run);
 try{assert.throws(()=>state.heartbeat(dir,run.runId,{now,monotonicNow:mono,identity}),/five minutes/i);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'runs',`${run.runId}.json`),'utf8')).heartbeatAt,run.heartbeatAt);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('terminal interrupted state cannot be changed to passed',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-terminal-')),run=state.createRun({runId:'30000000-0000-4000-8000-000000000002',pid:process.pid,processIdentity:state.processIdentity(process.pid),logPath:'terminal.ndjson'});state.writeRun(dir,run);state.finishRun(dir,run.runId,'interrupted','worker exited');
 try{assert.throws(()=>state.finishRun(dir,run.runId,'passed'),/terminal|transition/i);assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'runs',`${run.runId}.json`),'utf8')).status,'interrupted');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('run IDs must be UUIDs and measured time excludes warmup',()=>{
 assert.throws(()=>state.createRun({runId:'../../escape',pid:process.pid,processIdentity:'id',logPath:'x'}),/UUID/i);
 const now=Date.now(),run=state.createRun({runId:'30000000-0000-4000-8000-000000000003',pid:process.pid,processIdentity:'id',startedAt:now-600000,heartbeatAt:now,measurementStartedAt:null,measuredElapsedMs:0,logPath:'warmup.ndjson'});
 assert.equal(state.classifyRun(run,{now:now+1000,identity:'id'}).status,'running');assert.equal(run.measuredElapsedMs,0);assert.equal(run.stage,'warming');
});

test('passed requires matching measurement start, both acceptance gates, and the full measured duration',()=>{
 const run={runId:'30000000-0000-4000-8000-000000000020',requestedMinutes:60,requestedCycles:3,measurementStartedAt:'2026-10-26T08:00:00.000Z',measuredElapsedMs:3600000,expectedBuildFingerprint:'a'.repeat(64),expectedBuildCommit:'b'.repeat(40)};
 const sample=(measuredMs,nodes)=>({measuredMs,nodes,listeners:10,documents:1,heapBytes:1024,pendingRequests:0});
 const good={status:'passed',runId:run.runId,requestedMinutes:60,requestedCycles:3,completedCycles:3,measurementStartedAt:run.measurementStartedAt,measuredElapsedMs:3600000,measurements:Array.from({length:13},(_,i)=>sample(i*300000,100+i)),buildFingerprint:run.expectedBuildFingerprint,buildInfo:{commit:run.expectedBuildCommit},continuousAcceptance:{status:'passed',requiredMs:3600000},publicSourceAcceptance:{status:'passed'}};
 assert.equal(state.validateAcceptance(run,good).status,'passed');
 assert.equal(state.validateAcceptance(run,{...good,publicSourceAcceptance:{status:'not_run'}}).status,'failed');
 assert.equal(state.validateAcceptance(run,{...good,measuredElapsedMs:3599999}).status,'failed');
 assert.equal(state.validateAcceptance(run,{...good,measurementStartedAt:'2026-10-26T07:00:00.000Z'}).status,'failed');
 assert.match(state.validateAcceptance(run,{...good,runId:'30000000-0000-4000-8000-000000000021'}).reasons.join(' '),/run id/i);
 assert.equal(state.validateAcceptance(run,{...good,buildFingerprint:'fixed',buildInfo:{commit:'abc'}}).status,'failed','truthy fake build identifiers are rejected');
 assert.equal(state.validateAcceptance(run,{...good,buildFingerprint:'c'.repeat(64)}).status,'failed','report must match the run-frozen fingerprint');
 assert.equal(state.validateAcceptance(run,{...good,buildInfo:{commit:'d'.repeat(40)}}).status,'failed','report must match the run-frozen commit');
 const forged={...good,measurements:[sample(0,100),sample(0,101),sample(3600000,102)],continuousAcceptance:{status:'passed',requiredMs:3600000}};
 assert.equal(state.validateAcceptance(run,forged).status,'failed','supervisor independently rejects duplicate timestamps even if child claims continuous acceptance passed');
 assert.equal(state.validateAcceptance(run,{...good,requestedMinutes:59}).status,'failed','reported duration request must match supervised request');
 assert.equal(state.validateAcceptance(run,{...good,requestedCycles:10000,completedCycles:0}).status,'failed','report must complete the supervised requested cycles');
 const missingMetric={...good,measurements:[...good.measurements]};missingMetric.measurements[5]={...missingMetric.measurements[5],heapBytes:NaN};
 assert.equal(state.validateAcceptance(run,missingMetric).status,'failed','every observation must contain finite resource evidence');
});

test('warming heartbeat can advance without measurement start; measurement heartbeat starts measured clock',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-warm-heartbeat-')),id='30000000-0000-4000-8000-000000000022',identity=state.processIdentity(process.pid),now=Date.now(),mono=performance.timeOrigin+performance.now();
 const run=state.createRun({runId:id,pid:process.pid,processIdentity:identity,startedAt:now,heartbeatAt:now,monotonicAt:mono,logPath:'warming.ndjson'});state.writeRun(dir,run);
 try{const warming=state.heartbeat(dir,id,{now:now+1000,monotonicNow:mono+1000,identity,stage:'warming',phase:'initialization'});assert.equal(warming.stage,'warming');assert.equal(warming.measurementStartedAt,null);const started=state.heartbeat(dir,id,{now:now+2000,monotonicNow:mono+2000,identity,stage:'measurement',phase:'sample',measurementStartedAt:new Date(now+2000).toISOString(),measuredElapsedMs:0});assert.equal(started.status,'running');assert.equal(started.stage,'measurement');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('finishRun rejects a passed report after the last heartbeat ages beyond five minutes',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-finish-gap-')),id='30000000-0000-4000-8000-000000000023',identity=state.processIdentity(process.pid),now=Date.now(),base=now-360001,mono=performance.timeOrigin+performance.now();
 const run=state.createRun({runId:id,pid:process.pid,processIdentity:identity,startedAt:base,heartbeatAt:base,monotonicAt:mono,logPath:'stale-finish.ndjson',requestedMinutes:1,requestedCycles:3});state.writeRun(dir,run);state.heartbeat(dir,id,{now:base,monotonicNow:mono,identity,stage:'measurement',phase:'sample',measurementStartedAt:new Date(base).toISOString(),measuredElapsedMs:0});state.heartbeat(dir,id,{now:base+60000,monotonicNow:mono+60000,identity,measuredElapsedMs:60000});
 const sample=measuredMs=>({measuredMs,nodes:100,listeners:10,documents:1,heapBytes:1024,pendingRequests:0}),report={status:'passed',runId:id,requestedMinutes:1,requestedCycles:3,completedCycles:3,measurementStartedAt:new Date(base).toISOString(),measuredElapsedMs:60000,measurements:[sample(0),sample(30000),sample(60000)],buildFingerprint:'a'.repeat(64),buildInfo:{commit:'b'.repeat(40)},continuousAcceptance:{status:'passed',requiredMs:60000},publicSourceAcceptance:{status:'passed'}};
 try{assert.throws(()=>state.finishRun(dir,id,'passed',null,report),/five minutes/i);assert.equal(state.inspectRun(dir,id,{now}).status,'interrupted');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the run identity binds the duration and filename instead of trusting unrelated signed metadata',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-identity-closure-')),id='30000000-0000-4000-8000-000000000030',foreign='30000000-0000-4000-8000-000000000031';
 const now=Date.now(),identity='isolated-process-start';
 try{
  const row=state.createRun({runId:id,pid:process.pid,processIdentity:identity,startedAt:now,heartbeatAt:now,logPath:'isolated.log',requestedMinutes:1440,requestedCycles:3});
  assert.equal(state.classifyRun({...row,requestedMinutes:1},{now,identity}).status,'interrupted');
  const target=state.writeRun(dir,row);
  fs.copyFileSync(target,path.join(dir,'runs',foreign+'.json'));
  const result=state.inspectRun(dir,foreign,{now,identity});
  assert.equal(result.status,'interrupted');
  assert.match(result.reason,/run id/i);
  assert.equal(JSON.parse(fs.readFileSync(target)).runId,id);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a current descriptor proves its fixed build, launch identity and live heartbeat without reviving a legacy run',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'soak-descriptor-closure-')),id='30000000-0000-4000-8000-000000000032';
 try{
  const {readBuildIdentity}=require('../scripts/soak-supervisor.cjs'),dist=path.join(dir,'dist');fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist,'build-info.json'),JSON.stringify({commit:'b'.repeat(40)}));
  const build=readBuildIdentity(dir),logPath=path.join(dir,'runs',id,'supervisor.log');
  const row=state.createRun({runId:id,pid:process.pid,processIdentity:state.processIdentity(process.pid),logPath,requestedMinutes:1440,requestedCycles:3,
   profile:'isolated-fixed-build',expectedBuildCommit:build.commit,expectedBuildFingerprint:build.fingerprint,buildRoot:dir});
  state.writeRun(dir,row);
  const file=path.join(dir,'launch.json'),descriptor={schema:2,runId:id,pid:row.pid,processIdentity:row.processIdentity,
   launchSignature:row.signature,clean:dir,supervisorDir:dir,commit:build.commit,buildFingerprint:build.fingerprint};
  fs.writeFileSync(file,JSON.stringify(descriptor));
  const inspected=inspectDescriptor(file);assert.equal(inspected.status,'running');assert.equal(inspected.runId,id);
  assert.equal(inspected.buildFingerprint,build.fingerprint);assert.equal(inspected.stage,'warming');
  fs.writeFileSync(file,JSON.stringify({...descriptor,launchSignature:'0'.repeat(64)}));
  assert.match(inspectDescriptor(file).reason,/does not match/i);
  fs.writeFileSync(file,JSON.stringify(descriptor));
  fs.writeFileSync(path.join(dist,'asset.js.br'),'changed');
  assert.match(inspectDescriptor(file).reason,/build fingerprint/i);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'runs',id+'.json'))).status,'warming','a failed descriptor check preserves the supervised record');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('start emits a usable descriptor and a failing isolated worker preserves its measured heartbeat',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mm-soak-launch-')),scripts=path.join(root,'scripts');
 const dir=path.join(root,'evidence'),descriptorFile=path.join(root,'descriptor.json');
 const supervisor=path.join(scripts,'soak-supervisor.cjs');
 let launch;
 try{
  fs.mkdirSync(scripts);fs.mkdirSync(path.join(root,'dist'));
  fs.cpSync(path.resolve(__dirname,'../scripts/lib'),path.join(scripts,'lib'),{recursive:true});
  fs.copyFileSync(require.resolve('../scripts/soak-supervisor.cjs'),supervisor);
  fs.writeFileSync(path.join(root,'dist','build-info.json'),JSON.stringify({commit:'a'.repeat(40)}));
  fs.writeFileSync(path.join(scripts,'long-session-smoke.cjs'),`
   if (process.env.MONEYMONEY_SOAK_WARMUP_SECONDS !== '120') process.exit(18);
   process.send({type:'soak-heartbeat',runId:process.env.MONEYMONEY_SOAK_RUN_ID,stage:'measurement',
    phase:'sample',measurementStartedAt:new Date().toISOString(),measuredElapsedMs:0},()=>process.exit(17));
  `);
  launch=JSON.parse(execFileSync(process.execPath,[supervisor,'start','--dir',dir],{encoding:'utf8',timeout:15000}));
  fs.writeFileSync(descriptorFile,JSON.stringify(launch));
  assert.equal(launch.schema,2);assert.equal(launch.clean,root);assert.equal(launch.supervisorDir,dir);
  let record;
  for(let i=0;i<100;i++){
   record=state.readRun(dir,launch.runId);
   if(record.status==='failed')break;
   await delay(100);
  }
  const observed=inspectDescriptor(descriptorFile);
  assert.equal(observed.status,'failed');assert.match(observed.reason,/exited 17/);
  assert.equal(observed.stage,'measurement');assert.ok(observed.measurementStartedAt);
  assert.equal(observed.elapsedMs,0);assert.equal(record.requestedMinutes,1440);
 }finally{
  // On Windows the detached worker can still hold its cwd after writing its
  // terminal record. Never remove the fixture while that process is live.
  if(launch){
   const deadline=Date.now()+10000;
   let identity=state.processIdentity(launch.pid);
   while(Date.now()<deadline&&identity===launch.processIdentity){await delay(100);identity=state.processIdentity(launch.pid);}
   assert.notEqual(identity,launch.processIdentity,'fixture worker did not exit');
  }
  const target=fs.realpathSync(root),relative=path.relative(fs.realpathSync(os.tmpdir()),target);
  assert.ok(/^mm-soak-launch-[^/\\]+$/.test(relative),'refusing to remove a non-fixture directory');
  await fs.promises.rm(target,{recursive:true,force:true,maxRetries:8,retryDelay:120});
 }
});
