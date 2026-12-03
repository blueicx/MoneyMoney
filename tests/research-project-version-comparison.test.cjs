const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {ResearchProjectStore}=require('../src/features/research-projects');
const {renderResearchProjectVersionComparison}=require('../src/features/research-project-version-comparison');
const asOf='2026-12-02T19:00:00Z',h='e'.repeat(64),h2='f'.repeat(64);
function fixture(){
 const rows=new Map(),state={health:{ok:true},get:key=>structuredClone(rows.get(key)),
  set:(key,value)=>rows.set(key,structuredClone(value)),transaction:fn=>fn(),appendAudit:()=>{}};
 let change=false;
 const resolve=ref=>ref.id==='backtest'?{market:'stocks',hash:change?h2:h,updatedAt:asOf,
  summary:{parameters:{length:change?20:10},sampleCount:change?500:100,modelResult:{tradesCount:change?20:4}}}:null;
 const projects=new ResearchProjectStore(state,resolve,()=>Date.parse(asOf)+500);
 const p=projects.create({title:'<script>Untrusted</script>',market:'stocks',question:'q',hypothesis:'a',counterEvidence:'c',acceptance:'accept'});
 return {projects,p,rows,change(){change=true;}};
}
test('new versions preserve the original experiment, comparison fields and exact lineage',()=>{
 const {projects,p,change}=fixture();
 let updated=projects.link(p.id,1,{kind:'experiment',id:'backtest'});const original=updated.links[0];
 updated=projects.conclude(p.id,2,{text:'old conclusion',linkIds:[original.linkId]});
 change();
 updated=projects.link(p.id,3,{kind:'experiment',id:'backtest'});
 const result=projects.compareVersions(p.id,3,4,{theses:[{id:'t',version:1,statement:'thesis',linkIds:[original.linkId]}],
  reports:[{id:'r',projectVersion:3,linkIds:[original.linkId]},{id:'unrelated',projectVersion:4,linkIds:['other']}]});
 assert.equal(result.before.evidence.links[0].hash,h);
 assert.equal(result.after.evidence.links[1].hash,h2);
 assert.deepEqual(result.referenceRows[1].alternateVersions[0].fields.find(row=>row.field==='parameters.length'),
  {field:'parameters.length',before:10,after:20,beforePresent:true,afterPresent:true});
 assert.equal(result.impact.conclusions[0].text,'old conclusion');
 assert.deepEqual(result.impact.reports.map(row=>row.id),['r']);
 assert.equal(result.impact.theses[0].id,'t');
 const html=renderResearchProjectVersionComparison(result);
 assert.ok(html.includes(result.contentHash));
 assert.doesNotMatch(html,/<script>/i);
 assert.ok(html.includes('old conclusion'));
});
test('legacy and corrupted versions retain zero authority over missing past fields',()=>{
 const {projects,p,rows}=fixture();
 projects.reviseHypothesis(p.id,p.version,'new question');
 const stored=rows.get('research-project-version:v1:'+p.id+':1');
 stored.metadata.hypothesis='modified without hash';rows.set('research-project-version:v1:'+p.id+':1',stored);
 const report=projects.compareVersions(p.id,1,2);
 assert.equal(report.comparisonStatus,'version_only');assert.equal(report.before.evidence,null);
 assert.ok(report.metadata.every(row=>row.status==='not_comparable'));assert.equal(report.impact.conclusions,null);
 assert.equal(projects.read(p.id).hypothesis,'new question');
});
