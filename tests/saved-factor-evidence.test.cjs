const test=require('node:test'),assert=require('node:assert/strict');require('ts-node/register/transpile-only');
const {createEvidenceSnapshot}=require('../src/features/decision-intelligence');
function fixture(){
 const members=['AAPL','MU','SNDK'].map(symbol=>({instrument:'stock:us:'+symbol,industry:'Technology',status:'active'}));
 const universe={id:'historical_universe_00000000-0000-4000-8000-000000000001',market:'stocks',asOf:'2025-01-03T00:00:00Z',observedAt:'2025-01-01T00:00:00Z',fetchedAt:'2025-01-02T00:00:00Z',createdAt:'2026-01-01T00:00:00Z',members,contentHash:'a'.repeat(64)};
 const values=nums=>members.map((m,i)=>({instrument:m.instrument,value:nums[i]}));
 const snapshot=(fields,extra={})=>createEvidenceSnapshot({market:'stocks',workspace:'research-lab',dataStatus:'historical',source:{id:'manual-fixture',name:'Isolated saved declarations'},observedAt:'2025-01-01T00:00:00Z',fetchedAt:'2025-01-02T00:00:00Z',fields,...extra});
 const factor=snapshot({kind:'factor-observations',factorKey:'ratio',factorUnit:'ratio',asOf:'2025-01-03T00:00:00Z',values:values([3,1,2])});
 const outcome=snapshot({kind:'factor-forward-returns',periodFrom:'2025-01-03T00:00:00Z',periodTo:'2025-02-01T00:00:00Z',currency:'USD',returnUnit:'fraction',returnKind:'simple-gross',values:values([.1,.3,.2])},{observedAt:'2025-02-01T00:00:00Z',fetchedAt:'2025-02-02T00:00:00Z'});
 const evidence=new Map([[factor.id,factor],[outcome.id,outcome]]),deps={universe:id=>id===universe.id?universe:null,evidence:id=>evidence.get(id)||null,now:()=>Date.parse('2026-01-02T00:00:00Z')};
 const input={universeId:universe.id,factorRef:{id:factor.id,hash:factor.hash},outcomeRef:{id:outcome.id,hash:outcome.hash},evaluationAsOf:'2026-01-02T00:00:00Z',quantiles:3};
 return {universe,factor,outcome,evidence,deps,input,snapshot,values};
}
test('saved factors use only verified saved values and frozen industries, with retrospective availability explicit',()=>{
 const {previewSavedFactorCrossSection}=require('../src/features/saved-factor-evidence'),f=fixture();
 const result=previewSavedFactorCrossSection(f.input,f.deps);
 assert.equal(result.analysis.rankIc,-1);assert.equal(result.analysis.industryRankIc[0].rankIc,-1);assert.equal(result.pointInTimeAvailability,'unknown');assert.equal(result.futureInformationIsolationProven,false);assert.equal(result.dataStatus,'partial');assert.equal(result.stateWrites,0);assert.equal(result.coverage.returns,3);
 assert.equal(result.evidenceRefs.length,2);assert.match(result.reason,/归档|当时/);assert.equal(result.localArchivedAt,null);assert.match(result.contentHash,/^[a-f0-9]{64}$/);
 const partial=previewSavedFactorCrossSection({...f.input,outcomeRef:null},f.deps);assert.equal(partial.analysis.rankIc,null);assert.ok(partial.analysis.groups.every(g=>g.averageForwardReturn===null));
 assert.throws(()=>previewSavedFactorCrossSection({...f.input,observations:[]},f.deps),/字段|引用/);
});
test('saved factor references reject tampering, cross-market evidence, future publication and incompatible return periods',()=>{
 const {previewSavedFactorCrossSection}=require('../src/features/saved-factor-evidence'),f=fixture();
 assert.throws(()=>previewSavedFactorCrossSection({...f.input,factorRef:{...f.input.factorRef,hash:'b'.repeat(64)}},f.deps),/Hash|引用/);
 const replaceFactor=(fields,extra={})=>{const e=f.snapshot({...f.factor.fields,...fields},{id:f.factor.id,...extra});f.evidence.set(e.id,e);return {...f.input,factorRef:{id:e.id,hash:e.hash}};};
 assert.throws(()=>previewSavedFactorCrossSection(replaceFactor({values:[{instrument:'stock:us:AAPL',value:1,industry:'injected'}]}),f.deps),/字段|行业/);
 assert.throws(()=>previewSavedFactorCrossSection(replaceFactor({publishedAt:'2025-01-04T00:00:00Z'}),f.deps),/发布时间|未来|时点/);
 assert.throws(()=>previewSavedFactorCrossSection(replaceFactor({values:[...f.factor.fields.values,f.factor.fields.values[0]]}),f.deps),/重复/);
 replaceFactor({});
 const other=f.snapshot({...f.outcome.fields,currency:'USDT'},{id:f.outcome.id,observedAt:f.outcome.observedAt,fetchedAt:f.outcome.fetchedAt});f.evidence.set(other.id,other);
 assert.throws(()=>previewSavedFactorCrossSection({...f.input,factorRef:{id:f.factor.id,hash:f.evidence.get(f.factor.id).hash},outcomeRef:{id:other.id,hash:other.hash}},f.deps),/币种|口径/);
});

test('saved rolling windows bind each frozen cohort and reject training labels that cross into test time',()=>{
 const {previewSavedFactorRolling}=require('../src/features/saved-factor-evidence'),f=fixture(),periods=[];
 for(let month=1;month<=4;month++){
  const asOf=`2025-0${month}-03T00:00:00Z`,to=`2025-0${month+1}-01T00:00:00Z`;
  const factor=f.snapshot({...f.factor.fields,asOf},{observedAt:`2025-0${month}-01T00:00:00Z`,fetchedAt:`2025-0${month}-02T00:00:00Z`});
  const outcome=f.snapshot({...f.outcome.fields,periodFrom:asOf,periodTo:to},{observedAt:to,fetchedAt:`2025-0${month+1}-02T00:00:00Z`});
  f.evidence.set(factor.id,factor);f.evidence.set(outcome.id,outcome);periods.push({universeId:f.universe.id,factorRef:{id:factor.id,hash:factor.hash},outcomeRef:{id:outcome.id,hash:outcome.hash}});
 }
 const input={periods,evaluationAsOf:f.input.evaluationAsOf,trainPeriods:1,testPeriods:1,minSamples:3};
 const result=previewSavedFactorRolling(input,f.deps);assert.equal(result.analysis.meanTestIc,-1);assert.equal(result.analysis.testHitRate,0);assert.equal(result.futureInformationIsolationProven,false);assert.equal(result.pointInTimeAvailability,'unknown');assert.equal(result.periods.length,4);
 assert.throws(()=>previewSavedFactorRolling({...input,periods:[periods[0],periods[0],periods[1]]},f.deps),/重复|时点/);
 const first=f.evidence.get(periods[0].outcomeRef.id),late=f.snapshot({...first.fields,periodTo:'2025-02-10T00:00:00Z'},{observedAt:'2025-02-10T00:00:00Z',fetchedAt:'2025-02-11T00:00:00Z'});f.evidence.set(late.id,late);
 assert.throws(()=>previewSavedFactorRolling({...input,periods:[{...periods[0],outcomeRef:{id:late.id,hash:late.hash}},...periods.slice(1)]},f.deps),/训练|测试|区间/);
});
test('factor analysis rejects real cross-market snapshots and preserves the saved membership time',()=>{
 const {previewSavedFactorCrossSection}=require('../src/features/saved-factor-evidence'),f=fixture();
 assert.equal(previewSavedFactorCrossSection(f.input,f.deps).universeRef.asOf,f.universe.asOf);
 const other=f.snapshot(f.factor.fields,{market:'crypto'});f.evidence.set(other.id,other);assert.throws(()=>previewSavedFactorCrossSection({...f.input,factorRef:{id:other.id,hash:other.hash}},f.deps),/市场/);
});
test('saved-factor hashes are independent of client reference key order and late archive evidence is rejected',()=>{
 const {previewSavedFactorCrossSection}=require('../src/features/saved-factor-evidence'),f=fixture();
 const a=previewSavedFactorCrossSection(f.input,f.deps),b=previewSavedFactorCrossSection({...f.input,factorRef:{hash:f.factor.hash,id:f.factor.id},outcomeRef:{hash:f.outcome.hash,id:f.outcome.id}},f.deps);assert.equal(a.contentHash,b.contentHash);
 assert.throws(()=>previewSavedFactorCrossSection({...f.input,evaluationAsOf:'2025-03-01T00:00:00Z'},f.deps),/归档|保存/);
 assert.throws(()=>previewSavedFactorCrossSection({...f.input,factorRef:{...f.input.factorRef,value:999}},f.deps),/引用/);
});

test('saved rolling uses only each frozen cohort and reports excluded non-members',()=>{
 const {previewSavedFactorRolling,previewSavedFactorCrossSection}=require('../src/features/saved-factor-evidence'),f=fixture(),periods=[];
 for(let month=1;month<=3;month++){
  const asOf=`2025-0${month}-03T00:00:00Z`,to=`2025-0${month+1}-01T00:00:00Z`;
  const factor=f.snapshot({...f.factor.fields,asOf,values:[...f.factor.fields.values,{instrument:'stock:us:MSFT',value:999}]},{observedAt:`2025-0${month}-01T00:00:00Z`,fetchedAt:`2025-0${month}-02T00:00:00Z`});
  const outcome=f.snapshot({...f.outcome.fields,periodFrom:asOf,periodTo:to,values:[...f.outcome.fields.values,{instrument:'stock:us:MSFT',value:1}]},{observedAt:to,fetchedAt:`2025-0${month+1}-02T00:00:00Z`});
  f.evidence.set(factor.id,factor);f.evidence.set(outcome.id,outcome);periods.push({universeId:f.universe.id,factorRef:{id:factor.id,hash:factor.hash},outcomeRef:{id:outcome.id,hash:outcome.hash}});
 }
 const cross=previewSavedFactorCrossSection({...periods[0],evaluationAsOf:f.input.evaluationAsOf},f.deps);
 assert.ok(cross.analysis.excluded.some(row=>row.instrument==='stock:us:MSFT'));
 const result=previewSavedFactorRolling({periods,evaluationAsOf:f.input.evaluationAsOf,trainPeriods:1,testPeriods:1,minSamples:3},f.deps);
 assert.ok(result.analysis.folds.every(fold=>fold.trainSamples===3&&fold.testSamples===3));
 assert.equal(result.analysis.meanTestIc,-1);
});
