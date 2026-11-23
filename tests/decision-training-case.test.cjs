const {strict:assert}=require('node:assert');
const test=require('node:test');
require('ts-node/register/transpile-only');
const {previewDecisionTrainingCase,summarizeDecisionTrainingCases}=require('../src/features/decision-training-case');
const hash='a'.repeat(64), a=Date.UTC(2026,0,1,10), step=3600000;
const bar=(time,price)=>({time,close:price,observedAt:time+step,sourcePublishedAt:time+step});
const iso=at=>new Date(at).toISOString();
const fixture=()=>{
 const session={id:'blind_'+hash,market:'stocks',instrument:'stock:us:AAPL',timeframe:'1h',availability:'observed',snapshotId:'snapshot_observed_fixture',snapshotHash:hash,manifestHash:hash,
  bars:[bar(a,100),bar(a+step,110)],decisions:[{id:'guess',cursor:0,knowledgeAt:a+step,direction:'up',hash,rule:{kind:'close-below'}}],
  assessments:[{decisionId:'guess',horizonBars:1,mature:true,directionCorrect:true,invalidation:{available:true,triggered:false,mature:false,adherence:'unknown'}}]};
 const journal={id:'decision_saved',market:'stocks',instrument:session.instrument,createdAt:iso(a),direction:'long',status:'open'};
 const replay={id:'replay_saved',market:'stocks',instrument:session.instrument,availability:'observed',manifestHash:hash,
  frames:[{id:'visible',kind:'evidence',observedAt:iso(a),publishedAt:iso(a+step),fields:{fetchedAt:iso(a+step),evidenceHash:hash},contentHash:hash},
   {id:'future',kind:'evidence',observedAt:iso(a+step),publishedAt:iso(a+2*step),fields:{fetchedAt:iso(a+2*step),evidenceHash:hash},contentHash:hash},
   {id:'late-fetch',kind:'evidence',observedAt:iso(a),publishedAt:iso(a),fields:{fetchedAt:iso(a+2*step),evidenceHash:hash},contentHash:hash}]};
 const deps={blind:()=>session,journal:()=>journal,replay:()=>replay};
 const input={market:'stocks',sessionId:session.id,judgmentId:'guess',journalId:journal.id,replay:{id:replay.id,frameId:'visible'}};
 return {deps,input,session,journal,replay};
};
test('a training case pins the old decision and horizon, and journal times stay self reported',()=>{
 const {deps,input,session}=fixture();const first=previewDecisionTrainingCase(input,deps);
 assert.equal(first.blind.knowledgeAt,iso(a+step));assert.equal(first.blind.outcomeAt,iso(a+2*step));assert.equal(first.behavior.directionCorrect,true);
 assert.equal(first.behavior.invalidationTriggered,null);assert.equal(first.behavior.invalidationAdhered,null);
 assert.equal(first.journal.chronology,'declared_only');assert.equal(first.replay.temporality,'visible_at_cutoff');assert.equal(first.executionEnabled,false);
 session.assessments[0].invalidation={available:true,mature:true,triggered:true,adherence:'followed'};
 const revised=previewDecisionTrainingCase(input,deps);assert.equal(revised.behavior.invalidationAdhered,true);assert.notEqual(revised.contentHash,first.contentHash);
});
test('half-revealed, wrong-scope and later replay evidence never enters the case',()=>{
 const {deps,input,session,journal}=fixture();
 assert.throws(()=>previewDecisionTrainingCase({...input,replay:{...input.replay,frameId:'future'}},deps),/截止|未来/);
 assert.throws(()=>previewDecisionTrainingCase({...input,replay:{...input.replay,frameId:'late-fetch'}},deps),/截止|未来/);
 journal.instrument='stock:us:MSFT';assert.throws(()=>previewDecisionTrainingCase(input,deps),/日记/);
 session.assessments=[];assert.throws(()=>previewDecisionTrainingCase({...input,journalId:null},deps),/揭示/);
 assert.throws(()=>previewDecisionTrainingCase({...input,returnPct:17},deps),/字段/);
});
test('behavior counts omit repeated sessions and overlapping judgments; unknown is never imputed',()=>{
 const {deps,input}=fixture();const first=previewDecisionTrainingCase(input,deps),duplicate={...first,blind:{...first.blind,judgmentId:'another'}};
 const secondSession={...first,blind:{...first.blind,sessionId:'other'}};
 const [group]=summarizeDecisionTrainingCases([first,duplicate,secondSession]);
 assert.equal(group.selected,1);assert.equal(group.excluded,2);assert.equal(group.metrics.directionCorrect.known,1);
 assert.equal(group.metrics.directionCorrect.proportion,null);assert.equal(group.metrics.invalidationAdhered.known,0);
});
