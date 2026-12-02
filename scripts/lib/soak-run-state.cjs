'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash,randomUUID}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {evaluateContinuousSoak}=require('./continuous-soak.cjs');
const {verifySoakRawEvidence}=require('./soak-raw-evidence.cjs');
const {readBuildIdentity}=require('./soak-build-identity.cjs');
const MAX_GAP_MS=300000;
const readMonotonic=()=>performance.timeOrigin+performance.now();
const validRunId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
function processIdentity(pid){
 if(!Number.isInteger(pid)||pid<=0)return null;
 try{
  if(process.platform==='linux'){
   const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8'),fields=stat.slice(stat.lastIndexOf(')')+2).trim().split(/\s+/);
   return `linux:${fields[19]}`;
  }
  if(process.platform==='win32'){
   // Get-Process reads the OS start time directly; WMI can be unavailable
   // while the process is healthy. Keep the prior CIM microsecond precision.
   const script=`$p=Get-Process -Id ${pid} -ErrorAction Stop; $p.StartTime.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.ffffff0Z',[Globalization.CultureInfo]::InvariantCulture)`;
   const value=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true,timeout:5000}).trim();
   return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}0Z$/.test(value)?`windows:${value}`:null;
  }
  const value=execFileSync('ps',['-p',String(pid),'-o','lstart='],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:3000}).trim();
  return value?`unix:${value}`:null;
 }catch{return null;}
}
function signature(run){
 const identity=[run.runId,run.pid,run.processIdentity,run.expectedBuildFingerprint||'',run.expectedBuildCommit||''];
 const payload=run.schema===2?JSON.stringify([...identity,run.schema,run.startedAt,run.requestedMinutes,run.requestedCycles,run.profile,run.logPath,run.buildRoot]):identity.join('|');
 return createHash('sha256').update(payload).digest('hex');
}
function heartbeatSignature(run){return createHash('sha256').update([signature(run),run.status,run.reason,run.finishedAt,JSON.stringify(run.acceptance||null),run.heartbeatAt,run.monotonicAt,run.elapsedMs,run.stage,run.phase,run.measurementStartedAt,run.measuredElapsedMs].join('|')).digest('hex');}
function createRun({runId=randomUUID(),pid,processIdentity:identity,startedAt=Date.now(),heartbeatAt=startedAt,monotonicAt=readMonotonic(),logPath,requestedMinutes=0,requestedCycles=0,profile='loopback',expectedBuildFingerprint=null,expectedBuildCommit=null,buildRoot=null}){
 if(!validRunId(runId))throw Error('runId must be a UUID');
 if(!Number.isInteger(pid)||!identity||!logPath)throw Error('process identity, pid and log path are required');
 const run={schema:2,runId,status:'warming',stage:'warming',phase:'starting',pid,processIdentity:identity,expectedBuildFingerprint,expectedBuildCommit,buildRoot,startedAt,heartbeatAt,monotonicAt,elapsedMs:0,measuredElapsedMs:0,measurementStartedAt:null,requestedMinutes,requestedCycles,profile,logPath,reason:null};
 run.signature=signature(run);run.heartbeatSignature=heartbeatSignature(run);return run;
}
function writeRun(directory,run){
 if(!validRunId(run?.runId))throw Error('runId must be a UUID');
 const target=path.join(directory,'runs',`${run.runId}.json`);fs.mkdirSync(path.dirname(target),{recursive:true});
 const tmp=target+'.tmp';fs.writeFileSync(tmp,JSON.stringify(run,null,2));fs.renameSync(tmp,target);return target;
}
function validRunProof(run){
 return !!run&&[1,2].includes(run.schema)&&validRunId(run.runId)&&run.signature===signature(run)&&run.heartbeatSignature===heartbeatSignature(run);
}
function classifyRun(run,{now=Date.now(),monotonicNow=readMonotonic(),identity}={}){
 if(!run||![1,2].includes(run.schema)||!validRunId(run.runId))return {status:'interrupted',reason:'invalid run record'};
 if(!validRunProof(run))return {status:'interrupted',reason:'run identity or heartbeat signature mismatch'};
 if(['failed','passed','interrupted'].includes(run.status))return {status:run.status,reason:run.reason||null};
 if(!['warming','running'].includes(run.status))return {status:'interrupted',reason:'invalid run status'};
 const gap=now-run.heartbeatAt;
 if(!Number.isFinite(gap)||gap<0||gap>MAX_GAP_MS)return {status:'interrupted',reason:'heartbeat gap exceeds five minutes'};
 if(Number.isFinite(run.monotonicAt)&&Number.isFinite(monotonicNow)&&gap-(monotonicNow-run.monotonicAt)>30000)return {status:'interrupted',reason:'system sleep or wall clock gap detected'};
 const liveIdentity=identity===undefined?processIdentity(run.pid):identity;
 if(!liveIdentity||liveIdentity!==run.processIdentity)return {status:'interrupted',reason:'process missing or identity changed'};
 if(run.stage==='measurement'&&(!Number.isFinite(Date.parse(run.measurementStartedAt))||!Number.isFinite(run.measuredElapsedMs)||run.measuredElapsedMs<0))return {status:'interrupted',reason:'measurement clock evidence invalid'};
 return {status:'running',reason:null};
}
function readRun(directory,runId){
 if(!validRunId(runId))throw Error('runId must be a UUID');
 const file=path.join(directory,'runs',`${runId}.json`);if(!fs.existsSync(file))throw Error(`run not found: ${runId}`);
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function observeRun(run,{now=Date.now(),identity}={}){
 const result=classifyRun(run,{now,identity});
 return {...run,...result,elapsedMs:run.measuredElapsedMs,wallElapsedMs:Math.max(0,now-run.startedAt),heartbeatGapMs:Math.max(0,now-run.heartbeatAt)};
}
function inspectRun(directory,runId,{now=Date.now(),identity}={}){
 const run=readRun(directory,runId);
 if(run?.runId!==runId)return {runId,status:'interrupted',reason:'run id does not match record filename',elapsedMs:0};
 const observed=observeRun(run,{now,identity});
 if(['warming','running'].includes(run.status)&&observed.status==='interrupted'&&validRunProof(run)){
  run.status='interrupted';run.reason=observed.reason;run.finishedAt=now;run.elapsedMs=run.measuredElapsedMs;run.heartbeatSignature=heartbeatSignature(run);writeRun(directory,run);
 }
 return observed;
}
function heartbeat(directory,runId,{now=Date.now(),monotonicNow=readMonotonic(),identity=processIdentity(process.pid),stage,phase,measurementStartedAt,measuredElapsedMs}={}){
 if(!validRunId(runId))throw Error('runId must be a UUID');
 const file=path.join(directory,'runs',`${runId}.json`),run=JSON.parse(fs.readFileSync(file,'utf8'));
 if(run?.runId!==runId||!['warming','running'].includes(run.status)||run.pid!==process.pid||identity!==run.processIdentity||run.signature!==signature(run)||run.heartbeatSignature!==heartbeatSignature(run))throw Error('heartbeat process identity mismatch, invalid signature, or run is terminal');
 const gap=now-run.heartbeatAt;if(!Number.isFinite(gap)||gap<0||gap>MAX_GAP_MS)throw Error('heartbeat gap exceeds five minutes');
 const elapsedGap=gap-(monotonicNow-run.monotonicAt);if(elapsedGap>30000)throw Error('system sleep or wall clock gap detected');
 if(run.measurementStartedAt&&(stage==='warming'||(measurementStartedAt!=null&&measurementStartedAt!==run.measurementStartedAt)))throw Error('measurement clock cannot restart');
 if(stage==='measurement'&&!run.measurementStartedAt&&measurementStartedAt==null)throw Error('measurement start time is required');
 if(stage!==undefined){if(!['warming','measurement'].includes(stage))throw Error('invalid run stage');run.stage=stage;run.phase=String(phase||stage).slice(0,80);}
 if(measurementStartedAt!=null){const start=Date.parse(measurementStartedAt);if(!Number.isFinite(start)||start<run.startedAt||start>now)throw Error('invalid measurement start time');run.measurementStartedAt=measurementStartedAt;run.stage='measurement';run.status='running';}
 if(measuredElapsedMs!==undefined){if(!run.measurementStartedAt||!Number.isFinite(measuredElapsedMs)||measuredElapsedMs<run.measuredElapsedMs||measuredElapsedMs>now-Date.parse(run.measurementStartedAt)+1000)throw Error('invalid measured elapsed time');run.measuredElapsedMs=measuredElapsedMs;}
 run.heartbeatAt=now;run.monotonicAt=monotonicNow;run.elapsedMs=run.measuredElapsedMs;run.heartbeatSignature=heartbeatSignature(run);writeRun(directory,run);return run;
}
function validateAcceptance(run,report){
 const reasons=[];
 if(!report||report.status!=='passed')reasons.push('smoke report did not pass');
 if(report?.runId!==run?.runId)reasons.push('smoke report run id does not match supervised run');
 if(!Array.isArray(report?.measurements)||report.measurements.length<3)reasons.push('at least three measured observations are required');
 if(!/^[a-f0-9]{64}$/.test(report?.buildFingerprint||'')||!/^[a-f0-9]{40}$/.test(report?.buildInfo?.commit||''))reasons.push('fixed build fingerprint or 40-hex commit is invalid');
 if(!/^[a-f0-9]{64}$/.test(run?.expectedBuildFingerprint||'')||!/^[a-f0-9]{40}$/.test(run?.expectedBuildCommit||''))reasons.push('run has no valid frozen build identity');
 if(report?.buildFingerprint!==run?.expectedBuildFingerprint||report?.buildInfo?.commit!==run?.expectedBuildCommit)reasons.push('smoke report build identity differs from run-frozen build');
 if(Number.isFinite(run?.measuredElapsedMs)&&Number.isFinite(report?.measuredElapsedMs)&&(report.measuredElapsedMs<run.measuredElapsedMs||report.measuredElapsedMs-run.measuredElapsedMs>MAX_GAP_MS))reasons.push('smoke report measured duration differs from supervised heartbeat');
 if(report?.continuousAcceptance?.status!=='passed')reasons.push('continuous soak acceptance did not pass');
 if(report?.publicSourceAcceptance?.status!=='passed')reasons.push('public source acceptance did not pass');
 if(run?.requestedMinutes===1440){
  const loads=report?.initialLoads,markets=['stocks','options','crypto','prediction'];
  if(!Array.isArray(loads)||loads.length!==markets.length||markets.some(market=>
    !loads.some(row=>row?.market===market&&Number.isFinite(row.elapsedMs)&&row.elapsedMs>=0&&row.elapsedMs<=120000&&Array.isArray(row.pendingPaths)&&!row.pendingPaths.length)))
   reasons.push('initial load completion is missing for one or more markets');
 }
 if(!Number.isFinite(Date.parse(report?.measurementStartedAt))||!Number.isFinite(Date.parse(run?.measurementStartedAt))||report.measurementStartedAt!==run.measurementStartedAt)reasons.push('measurement start does not match supervised run');
 const requiredMs=Number(run?.requestedMinutes)*60000;
 if(!Number.isFinite(requiredMs)||requiredMs<=0||report?.continuousAcceptance?.requiredMs!==requiredMs||report?.measuredElapsedMs<requiredMs)reasons.push('required measured duration not proven');
 if(report?.requestedMinutes!==run?.requestedMinutes||report?.requestedCycles!==run?.requestedCycles||!Number.isSafeInteger(run?.requestedCycles)||run.requestedCycles<3||!Number.isSafeInteger(report?.completedCycles)||report.completedCycles<run.requestedCycles)reasons.push('reported request or completed cycle count differs from supervised run');
 const measurements=report?.measurements;
 if(!Array.isArray(measurements)||measurements.length<3||!Number.isFinite(measurements[0]?.measuredMs)||measurements[0].measuredMs<0||!Number.isFinite(measurements.at(-1)?.measuredMs)||measurements.at(-1).measuredMs<requiredMs)reasons.push('report observations do not span required measured duration');
 if(Array.isArray(measurements)){
  let previous=-1;
  for(const row of measurements){
   if(!Number.isFinite(row?.measuredMs)||row.measuredMs<=previous){reasons.push('report observation times must be finite and strictly increasing');break;}
   previous=row.measuredMs;
   if(!['nodes','listeners','documents','heapBytes','pendingRequests'].every(key=>Number.isFinite(row[key])&&row[key]>=0)){reasons.push('report observation resource evidence is missing or invalid');break;}
  }
  try{const continuous=evaluateContinuousSoak(report,requiredMs);if(continuous.status!=='passed')reasons.push('independent continuous soak validation failed: '+continuous.reasons.join(', '));}
  catch(error){reasons.push('independent continuous soak validation failed: '+error.message);}
 }
 return {status:reasons.length?'failed':'passed',requiredMs,reasons,reportHash:createHash('sha256').update(JSON.stringify(report??null)).digest('hex')};
}
function finishRun(directory,runId,status,reason=null,report=null){
 if(!validRunId(runId))throw Error('runId must be a UUID');
 if(!['passed','failed','interrupted'].includes(status))throw Error('invalid terminal status');
 const file=path.join(directory,'runs',`${runId}.json`),run=JSON.parse(fs.readFileSync(file,'utf8'));
 if(run?.runId!==runId||run.signature!==signature(run)||run.heartbeatSignature!==heartbeatSignature(run))throw Error('run identity or heartbeat signature invalid');
 if(!['warming','running'].includes(run.status))throw Error('terminal run status cannot be changed');
 if(status==='passed'){
  const observed=classifyRun(run);if(observed.status!=='running'||run.pid!==process.pid)throw Error(observed.reason||'only the supervised worker can finalize acceptance');
  const acceptance=validateAcceptance(run,report);if(acceptance.status!=='passed')throw Error(acceptance.reasons.join('; '));
  if(run.schema!==2||!run.buildRoot)throw Error('legacy run cannot establish the required fixed run identity');
  if(report.measuredElapsedMs>Date.now()-Date.parse(run.measurementStartedAt)+1000)throw Error('report duration exceeds the observed measurement clock');
  const rawEvidence=verifySoakRawEvidence(path.join(directory,'runs',runId),report);
  const build=readBuildIdentity(run.buildRoot);
  if(build.commit!==run.expectedBuildCommit||build.fingerprint!==run.expectedBuildFingerprint)throw Error('fixed build fingerprint changed before completion');
  const finalObservation=classifyRun(run);if(finalObservation.status!=='running')throw Error(finalObservation.reason);
  run.acceptance={...acceptance,...rawEvidence};run.measuredElapsedMs=report.measuredElapsedMs;
 }
 run.status=status;run.reason=reason;run.finishedAt=Date.now();run.elapsedMs=run.measuredElapsedMs;run.heartbeatSignature=heartbeatSignature(run);writeRun(directory,run);return run;
}
module.exports={MAX_GAP_MS,validRunId,processIdentity,createRun,writeRun,validRunProof,classifyRun,readRun,observeRun,inspectRun,heartbeat,validateAcceptance,finishRun};
