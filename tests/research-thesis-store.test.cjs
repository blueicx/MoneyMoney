const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{randomUUID}=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {ResearchProjectStore}=require('../src/features/research-projects');
const {ResearchThesisStore}=require('../src/features/research-thesis-store');
function fixture(t){
 const dir=process.env.MONEYMONEY_DATA_DIR,db=new SQLiteStateStore(path.join(dir,randomUUID()+'.sqlite'),dir);t.after(()=>db.close());
 const clock={now:Date.UTC(2026,10,24),hash:'a'.repeat(64)}, market='stocks';
 const projects=new ResearchProjectStore(db,()=>({market,hash:clock.hash,updatedAt:'2026-01-01T00:00:00Z'}),()=>clock.now);
 const created=projects.create({market,title:'AAPL',question:'How durable?',hypothesis:'Current case',counterEvidence:'Risk',acceptance:'Evidence'});
 const project=projects.link(created.id,created.version,{id:'evidence-test',kind:'evidence'});
 const store=new ResearchThesisStore(db,projects,()=>clock.now), ref=project.links[0].linkId;
 const draft={kind:'revise',market,projectId:project.id,projectVersion:project.version,baseVersion:0,thesis:'Case under review',conditions:[
  {kind:'support',description:'Persistently positive observation',linkIds:[ref]},
  {kind:'invalidate',description:'Unmatched condition',linkIds:[]},
 ]};
 return {clock,store,projects,project,draft,ref};
}
const owner='fixture-admin';
function save(store,input,overrides={}){
 const p=store.preview(input,owner);
 return store.confirm(input,owner,{expectedRevision:p.expectedRevision,expiresAt:p.expiresAt,previewToken:p.previewToken,requestId:randomUUID(),acknowledge:true,...overrides});
}
test('separates support and invalidation observations, retaining old judgment after a source or thesis revision',t=>{
 const {store,project,draft,clock,ref}=fixture(t), first=save(store,draft).thesis;
 assert.equal(first.version,1);
 assert.equal(store.read('stocks',project.id).summary,'unknown');
 const condition=first.conditions[0].id;
 const review={kind:'review',market:'stocks',projectId:project.id,thesisVersion:1,conditionId:condition,verdict:'observed',note:'Observed in fixed evidence',linkIds:[ref]};
 save(store,review);
 const active=store.read('stocks',project.id);
 assert.equal(active.conditions[0].status,'observed');
 assert.equal(active.conditions[1].status,'unknown');
 assert.equal(active.summary,'unknown');
 clock.hash='b'.repeat(64);
 const changed=store.read('stocks',project.id);
 assert.equal(changed.conditions[0].status,'needs_review');
 assert.equal(changed.conditions[0].assessment.verdict,'observed');
 const latest=save(store,{...draft,baseVersion:1,thesis:'Revised thesis'}).thesis;
 assert.equal(latest.version,2);
 assert.equal(store.read('stocks',project.id).conditions[0].assessment,null);
 assert.equal(store.read('stocks',project.id,1).conditions[0].assessment.verdict,'observed');
});
test('assertions require fixed non-stale evidence and stale project previews cannot write',t=>{
 const {store,project,projects,draft}=fixture(t),first=save(store,draft).thesis;
 const invalidation=first.conditions[1].id;
 assert.throws(()=>store.preview({kind:'review',market:'stocks',projectId:project.id,thesisVersion:1,conditionId:invalidation,
  verdict:'observed',note:'Unverified invalidation',linkIds:[]},owner),/证据/);
 const next={...draft,baseVersion:1},preview=store.preview(next,owner);
 projects.reviseHypothesis(project.id,project.version,'Other hypothesis');
 assert.throws(()=>store.confirm(next,owner,{...preview,requestId:randomUUID(),acknowledge:true}),/项目版本已变化/);
});
