'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
const state=require('./lib/soak-run-state.cjs');
const {readBuildIdentity:readIdentity}=require('./lib/soak-build-identity.cjs');
const {verifySoakRawEvidence}=require('./lib/soak-raw-evidence.cjs');
const ROOT=path.resolve(__dirname,'..');
const readBuildIdentity=(root=ROOT)=>readIdentity(root);
function argsOf(argv){const [command,...rest]=argv,out={command};for(let i=0;i<rest.length;i++){if(rest[i].startsWith('--'))out[rest[i].slice(2)]=rest[++i];else throw Error(`unexpected argument: ${rest[i]}`);}return out;}
function summary(run){return {runId:run.runId,status:run.status,stage:run.stage,phase:run.phase,elapsedMs:run.elapsedMs,wallElapsedMs:run.wallElapsedMs,heartbeatGapMs:run.heartbeatGapMs,reason:run.reason||undefined,logPath:run.logPath,startedAt:new Date(run.startedAt).toISOString(),measurementStartedAt:run.measurementStartedAt||undefined};}
function launchDescriptor(dir,run){
 return {schema:run.schema,runId:run.runId,pid:run.pid,processIdentity:run.processIdentity,
  launchSignature:run.signature,clean:run.buildRoot,supervisorDir:dir,commit:run.expectedBuildCommit,buildFingerprint:run.expectedBuildFingerprint};
}
function inspectLaunch(descriptor){
 const invalid=reason=>({status:'interrupted',runId:state.validRunId(descriptor?.runId)?descriptor.runId:undefined,reason});
 if(descriptor?.schema!==2)return invalid('legacy run descriptor has no current signed run id, OS process start identity, or supervisor heartbeat');
 if(!state.validRunId(descriptor.runId)||!Number.isInteger(descriptor.pid)||descriptor.pid<=0||!descriptor.processIdentity||
  !/^[a-f0-9]{64}$/.test(descriptor.launchSignature||'')||!/^[a-f0-9]{64}$/.test(descriptor.buildFingerprint||'')||
  !/^[a-f0-9]{40}$/.test(descriptor.commit||'')||![descriptor.clean,descriptor.supervisorDir].every(value=>typeof value==='string'&&path.isAbsolute(value)))
  return invalid('invalid supervised run descriptor');
 const dir=path.resolve(descriptor.supervisorDir);
 let record;
 try{record=state.readRun(dir,descriptor.runId);}catch{return invalid('supervised run record is missing or unreadable');}
 if(!state.validRunProof(record)||record.schema!==2)return invalid('run identity or heartbeat signature mismatch');
 if(record.runId!==descriptor.runId||record.pid!==descriptor.pid||record.processIdentity!==descriptor.processIdentity||
  record.signature!==descriptor.launchSignature||record.buildRoot!==path.resolve(descriptor.clean)||
  record.logPath!==path.join(dir,'runs',descriptor.runId,'supervisor.log')||
  record.expectedBuildCommit!==descriptor.commit||record.expectedBuildFingerprint!==descriptor.buildFingerprint)
  return invalid('descriptor does not match the supervised launch record');
 let build;
 try{build=readBuildIdentity(record.buildRoot);}catch{return invalid('fixed build fingerprint cannot be verified');}
 if(build.commit!==descriptor.commit||build.fingerprint!==descriptor.buildFingerprint)return invalid('fixed build fingerprint or commit changed');
 const observed=state.observeRun(record);
 if(observed.status==='passed'){
  try{
   const artifactDir=path.dirname(record.logPath),report=JSON.parse(fs.readFileSync(path.join(artifactDir,'soak-report.json'),'utf8'));
   const hashes=verifySoakRawEvidence(artifactDir,report),reportHash=createHash('sha256').update(JSON.stringify(report)).digest('hex');
   if(record.acceptance?.status!=='passed'||reportHash!==record.acceptance.reportHash||
    hashes.sourceProbesHash!==record.acceptance.sourceProbesHash||hashes.networkHash!==record.acceptance.networkHash)
    return invalid('final report or raw evidence hash changed');
  }catch{return invalid('final report or raw evidence is missing or invalid');}
 }
 return {...summary(observed),pid:record.pid,commit:build.commit,buildFingerprint:build.fingerprint,acceptance:observed.acceptance};
}
function inspectDescriptor(file){
 let descriptor;
 try{descriptor=JSON.parse(fs.readFileSync(path.resolve(file),'utf8'));}catch{return {status:'interrupted',reason:'run descriptor is missing or unreadable'};}
 return inspectLaunch(descriptor);
}
async function worker({dir,runId}){
 if(!state.validRunId(runId))throw Error('runId must be a UUID');
 const runFile=path.join(dir,'runs',`${runId}.json`);
 for(let i=0;i<50&&!fs.existsSync(runFile);i++)await new Promise(resolve=>setTimeout(resolve,100));
 if(!fs.existsSync(runFile))throw Error('run record not created');
 const record=state.readRun(dir,runId),ownIdentity=state.processIdentity(process.pid);
 if(!state.validRunProof(record)||record.schema!==2||record.runId!==runId||record.pid!==process.pid||
  !ownIdentity||record.processIdentity!==ownIdentity||record.buildRoot!==ROOT||record.logPath!==path.join(dir,'runs',runId,'supervisor.log'))
  throw Error('worker process identity does not match run record');
 const build=readBuildIdentity(record.buildRoot);
 if(build.commit!==record.expectedBuildCommit||build.fingerprint!==record.expectedBuildFingerprint)throw Error('fixed build fingerprint or commit changed before worker startup');
 const logFd=fs.openSync(record.logPath,'a');
 const child=spawn(process.execPath,[path.join(__dirname,'long-session-smoke.cjs')],{cwd:ROOT,windowsHide:true,stdio:['ignore',logFd,logFd,'ipc'],env:{...process.env,
  MONEYMONEY_SOAK_RUN_ID:runId,MONEYMONEY_SOAK_DATA_DIR:path.dirname(record.logPath),MONEYMONEY_SOAK_MINUTES:String(record.requestedMinutes),
  MONEYMONEY_SOAK_CYCLES:String(record.requestedCycles),MONEYMONEY_SOAK_SAMPLE_MS:'60000',MONEYMONEY_SOAK_OFFLINE:'0',
  MONEYMONEY_SOAK_WARMUP_SECONDS:record.requestedMinutes===1440?'120':'0'}});
 let requestedStop=null,forceKill;
 const stopOwnedChild=()=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');clearTimeout(forceKill);forceKill=setTimeout(()=>child.kill('SIGKILL'),2000);}};
 child.on('message',message=>{
  if(requestedStop||message?.type!=='soak-heartbeat'||message.runId!==runId)return;
  try{
   state.heartbeat(dir,runId,{identity:ownIdentity,stage:message.stage,phase:message.phase,measurementStartedAt:message.measurementStartedAt,measuredElapsedMs:message.measuredElapsedMs});
  }catch(error){
   process.stderr.write(`heartbeat failed: ${error.message}\n`);
   requestedStop='HEARTBEAT_REJECTED';
   // Unlike the watchdog's inspectRun, heartbeat throws before writing a terminal record.
   try{
    const current=state.readRun(dir,runId);
    if(current.signature===record.signature&&state.validRunProof(current)&&['warming','running'].includes(current.status)){
     const reason=error.code||error instanceof SyntaxError?'heartbeat record unavailable':error.message;
     state.finishRun(dir,runId,'interrupted',reason);
    }
   }catch(writeError){process.stderr.write(`heartbeat interruption could not be recorded: ${writeError.message}\n`);}
   stopOwnedChild();
  }
 });
 const onWorkerSignal=()=>{requestedStop='WORKER_STOPPED';stopOwnedChild();};process.once('SIGTERM',onWorkerSignal);process.once('SIGINT',onWorkerSignal);
 const budgetMs=(record.requestedMinutes+Math.max(12,Math.ceil(record.requestedMinutes*.1)))*60000;let watchdog,poll;const result=await new Promise(resolve=>{let settled=false;const done=value=>{if(settled)return;settled=true;clearTimeout(watchdog);clearInterval(poll);clearTimeout(forceKill);process.removeListener('SIGTERM',onWorkerSignal);process.removeListener('SIGINT',onWorkerSignal);resolve(value);};poll=setInterval(()=>{try{const observed=state.inspectRun(dir,runId,{identity:ownIdentity});if(observed.status==='interrupted'){requestedStop='HEARTBEAT_GAP';stopOwnedChild();}}catch(error){process.stderr.write(`watchdog inspect failed: ${error.message}\n`);}},30000);poll.unref();watchdog=setTimeout(()=>{requestedStop='SUPERVISOR_BUDGET_EXCEEDED';stopOwnedChild();},budgetMs);watchdog.unref();child.once('error',()=>done({code:127,signal:requestedStop}));child.once('exit',(code,signal)=>done({code,signal:requestedStop||signal}));});fs.closeSync(logFd);
 let status=result.signal==='SUPERVISOR_BUDGET_EXCEEDED'?'failed':result.signal?'interrupted':result.code===0?'passed':'failed',reason=result.signal==='SUPERVISOR_BUDGET_EXCEEDED'?'finite supervisor runtime budget exceeded':result.signal?('soak child received '+result.signal):result.code===0?null:('soak child exited '+result.code);
 if(status==='passed'){
  try{const report=JSON.parse(fs.readFileSync(path.join(path.dirname(record.logPath),'soak-report.json'),'utf8'));state.finishRun(dir,runId,'passed',null,report);}
  catch(error){status='failed';reason=`acceptance evidence missing or invalid: ${error.message}`;state.finishRun(dir,runId,status,reason);}
 }else if(!['HEARTBEAT_GAP','HEARTBEAT_REJECTED'].includes(result.signal))state.finishRun(dir,runId,status,reason);
 return status==='passed'?0:1;
}
function startRun(options){
 const dir=path.resolve(options.dir||path.join(ROOT,'.soak-runs'));
 const minutes=Number(options.minutes||1440),cycles=Number(options.cycles||3),profile=options.profile||'isolated-fixed-build',browser=options.browser||'chrome';
 if(!Number.isInteger(minutes)||minutes<1||minutes>1440||!Number.isInteger(cycles)||cycles<3||cycles>10000)throw Error('minutes must be 1..1440 and cycles 3..10000');
 if(!['loopback','isolated-fixed-build'].includes(profile))throw Error('profile must be loopback or isolated-fixed-build');
 const expectedBuild=readBuildIdentity();
 const runId=randomUUID(),runDir=path.join(dir,'runs',runId);fs.mkdirSync(runDir,{recursive:true});const logPath=path.join(runDir,'supervisor.log'),log=fs.openSync(logPath,'a');
 const child=spawn(process.execPath,[__filename,'worker','--dir',dir,'--runId',runId],{cwd:ROOT,detached:true,windowsHide:true,stdio:['ignore',log,log],env:{...process.env,MONEYMONEY_SMOKE_BROWSER:browser}});
 child.on('error',error=>process.stderr.write(`worker launch failed: ${error.message}\n`));
 const identity=state.processIdentity(child.pid);if(!identity){try{process.kill(child.pid,'SIGTERM');}catch{}fs.closeSync(log);throw Error('cannot establish supervisor process start identity');}
 const record=state.createRun({runId,pid:child.pid,processIdentity:identity,expectedBuildFingerprint:expectedBuild.fingerprint,expectedBuildCommit:expectedBuild.commit,buildRoot:ROOT,logPath,startedAt:Date.now(),requestedMinutes:minutes,requestedCycles:cycles,profile});state.writeRun(dir,record);child.unref();fs.closeSync(log);
 return {...launchDescriptor(dir,record),status:'warming',elapsedMs:0,logPath};
}
async function main(argv=process.argv.slice(2)){
 const options=argsOf(argv);
 if(options.command==='worker')return worker(options);
 if(options.command==='inspect'){
  if(options.descriptor){console.log(JSON.stringify(inspectDescriptor(options.descriptor)));return;}
  if(!options.runId)throw Error('inspect requires --runId or --descriptor');
  const dir=path.resolve(options.dir||path.join(ROOT,'.soak-runs')),record=state.readRun(dir,options.runId);
  if(record?.runId!==options.runId)throw Error('run id does not match record filename');
  console.log(JSON.stringify(inspectLaunch(launchDescriptor(dir,record))));return;
 }
 if(options.command==='start'){console.log(JSON.stringify(startRun(options)));return;}
 console.log('Usage: node scripts/soak-supervisor.cjs start --profile loopback|isolated-fixed-build [--minutes 1440] [--cycles 3] [--browser chrome] [--dir PATH]\n       node scripts/soak-supervisor.cjs inspect --dir PATH --runId ID\n       node scripts/soak-supervisor.cjs inspect --descriptor PATH');
}
if(require.main===module)main().then(code=>{
 if(Number.isInteger(code))process.exitCode=code;
}).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={argsOf,inspectDescriptor,readBuildIdentity,startRun,summary,worker};
