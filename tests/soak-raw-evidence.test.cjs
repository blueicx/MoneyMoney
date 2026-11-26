const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {verifySoakRawEvidence}=require('../scripts/lib/soak-raw-evidence.cjs');
const {sourceObservation}=require('../scripts/lib/soak-source-evidence.cjs');
const elapsed=360000;
const sources={stocks:['Yahoo Finance','query1.finance.yahoo.com'],crypto:['Binance','api.binance.com'],options:['Deribit','www.deribit.com'],prediction:['polymarket','gamma-api.polymarket.com']};
function withEvidence(fn,{at=Date.parse('2026-11-27T00:00:00Z')}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mm-soak-raw-')),runId='30000000-0000-4000-8000-000000000033';
 const dir=path.join(root,'runs',runId),probes=[],network=[];
 fs.mkdirSync(dir,{recursive:true});
 function write(name,rows){fs.writeFileSync(path.join(dir,name),rows.map(row=>JSON.stringify(row)+'\n').join(''));}
 try{
  for(const measured of [300,120_000,240_000,359_000])for(const [market,[source,host]] of Object.entries(sources)){
   const observed=at+measured,updatedAt=new Date(observed-50).toISOString();
   const data=market==='options'?{spot:100,expiries:[{rows:[{instrumentName:'isolated-input',bidPrice:2}]}]}:
    market==='prediction'?{updatedAt,markets:[{platform:source,yesPrice:.5}],sources:{[source]:{ok:true,count:1,checkedAt:updatedAt}}}:
    [{time:observed-1000,close:100}];
   probes.push(sourceObservation(market,{success:true,source,data,dataStatus:'live',updatedAt},200,measured,observed));
   network.push({phase:'response',allowed:true,status:200,host,at:observed-50,method:'GET'});
  }
  write('source-probes.ndjson',probes);write('network.ndjson',network);
  const report={restarts:0,rollingAcceptance:{status:'passed'},sourceProgressAcceptance:{status:'passed'},
   publicSourceAcceptance:{status:'passed'},sourceProbes:probes,measurementStartedAt:new Date(at).toISOString(),measuredElapsedMs:elapsed};
  return fn({root,runId,dir,probes,network,report,write});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
test('independent public acceptance recomputes from raw probes and network records and returns both byte hashes',()=>withEvidence(({dir,report})=>{
 const result=verifySoakRawEvidence(dir,report);
 assert.match(result.sourceProbesHash,/^[a-f0-9]{64}$/);assert.match(result.networkHash,/^[a-f0-9]{64}$/);
 assert.equal(result.sourceCoverage.prediction.successful,4);
}));
test('report flags cannot replace missing, mismatched or interrupted source logs',()=>withEvidence(({dir,network,probes,write,report})=>{
 write('network.ndjson',network.filter(row=>row.host!==sources.options[1]));
 assert.throws(()=>verifySoakRawEvidence(dir,report),/options.*validated/i);
 write('network.ndjson',network);write('source-probes.ndjson',probes.slice(1));
 assert.throws(()=>verifySoakRawEvidence(dir,report),/do not match/i);
 write('source-probes.ndjson',probes);fs.rmSync(path.join(dir,'network.ndjson'));
 assert.throws(()=>verifySoakRawEvidence(dir,report),/network.ndjson/i);
}));
test('partial final lines and missing explicit restart evidence cannot pass',()=>withEvidence(({dir,report})=>{
 assert.throws(()=>verifySoakRawEvidence(dir,{...report,restarts:undefined}),/restart/i);
 fs.appendFileSync(path.join(dir,'network.ndjson'),'{');
 assert.throws(()=>verifySoakRawEvidence(dir,report),/incomplete/i);
}));

test('terminal evidence tolerates the network log volume observed in a full-day projection',()=>withEvidence(({dir,report})=>{
 const file=path.join(dir,'network.ndjson');
 fs.appendFileSync(file,'{"at":0,"host":"127.0.0.1","allowed":false,"method":"GET"}\n'.repeat(550000));
 const result=verifySoakRawEvidence(dir,report);
 assert.equal(result.sourceCoverage.stocks.confirmedUpstreamResponses,4);
 assert.match(result.networkHash,/^[a-f0-9]{64}$/);
}));

test('the progress reader consumes completed appended lines and refuses a truncated log',()=>{
 const {createSoakNetworkProgressReader}=require('../scripts/lib/soak-raw-evidence.cjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-soak-progress-log-')),file=path.join(dir,'network.ndjson');
 const read=createSoakNetworkProgressReader(file);
 try{
  assert.deepEqual(read(),[]);
  const response={phase:'response',allowed:true,status:200,at:1000,host:'query1.finance.yahoo.com'};
  const line=JSON.stringify(response);
  fs.writeFileSync(file,line.slice(0,20));
  assert.deepEqual(read(),[]);
  fs.appendFileSync(file,line.slice(20)+'\n{"phase":"failure","allowed":true,"status":0}\n');
  assert.deepEqual(read(),[response]);
  assert.deepEqual(read(),[response]);
  fs.truncateSync(file,20);
  assert.throws(read,/truncated/i);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the worker seals both raw byte hashes, and a later inspection rejects changed evidence without rewriting the run',()=>withEvidence(({root,runId,dir,report})=>{
 const state=require('../scripts/lib/soak-run-state.cjs'),{readBuildIdentity,inspectDescriptor}=require('../scripts/soak-supervisor.cjs');
 const measurementStart=Date.parse(report.measurementStartedAt),{performance}=require('node:perf_hooks');
 const mono=performance.timeOrigin+performance.now()-(Date.now()-measurementStart);
 fs.mkdirSync(path.join(root,'dist'));
 fs.writeFileSync(path.join(root,'dist','build-info.json'),JSON.stringify({commit:'b'.repeat(40)}));
 const build=readBuildIdentity(root),identity=state.processIdentity(process.pid);
 const row=state.createRun({runId,pid:process.pid,processIdentity:identity,buildRoot:root,logPath:path.join(dir,'supervisor.log'),
  requestedMinutes:6,requestedCycles:3,expectedBuildCommit:build.commit,expectedBuildFingerprint:build.fingerprint,
  startedAt:measurementStart,monotonicAt:mono});
 const recordPath=state.writeRun(root,row),file=path.join(root,'descriptor.json');
 fs.writeFileSync(file,JSON.stringify({schema:2,runId,pid:row.pid,processIdentity:identity,launchSignature:row.signature,
  clean:root,supervisorDir:root,commit:build.commit,buildFingerprint:build.fingerprint}));
 for(const offset of [0,120000,240000,elapsed]){
  state.heartbeat(root,runId,{now:measurementStart+offset,monotonicNow:mono+offset,identity,
   stage:'measurement',measurementStartedAt:report.measurementStartedAt,measuredElapsedMs:offset});
 }
 Object.assign(report,{status:'passed',runId,requestedMinutes:6,requestedCycles:3,completedCycles:4,
  buildFingerprint:build.fingerprint,buildInfo:{commit:build.commit},continuousAcceptance:{status:'passed',requiredMs:elapsed},
  measurements:[0,120000,240000,elapsed].map(measuredMs=>({measuredMs,nodes:100,listeners:10,documents:1,heapBytes:1024,pendingRequests:0}))});
 fs.writeFileSync(path.join(dir,'soak-report.json'),JSON.stringify(report));
 const final=state.finishRun(root,runId,'passed',null,report);
 assert.equal(final.acceptance.sourceProbesHash,verifySoakRawEvidence(dir,report).sourceProbesHash);
 assert.equal(final.acceptance.networkHash,verifySoakRawEvidence(dir,report).networkHash);
 assert.equal(inspectDescriptor(file).status,'passed');
 const saved=fs.readFileSync(recordPath,'utf8');
 fs.appendFileSync(path.join(dir,'network.ndjson'),JSON.stringify({phase:'failure',status:0})+'\n');
 assert.match(inspectDescriptor(file).reason,/raw evidence hash changed/i);
 assert.equal(fs.readFileSync(recordPath,'utf8'),saved);
},{at:Date.now()-elapsed-2000}));
