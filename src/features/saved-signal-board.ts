import {createHash} from 'node:crypto';

type Scope={market:'stocks';instrument:string;timeframe:string};
type Ref={id:string;hash:string};
export type SavedSignalProof=Scope&{
 observationId:string;signalId:string;strategyId:string;strategyHash:string;
 savedAt:number;barTime:number;source:string;snapshot:Ref;action:'BUY'|'SELL';contentHash:string;
};
export type SignalEnrollment=Scope&{
 pipelineId:string;manifestHash:string;observationId:string;strategyId:string;strategyHash:string;
 confirmedAt:number;stoppedAt:number|null;training:Ref;folds:number[];
};
type SnapshotCheck=Scope&{id:string;contentHash:string;asOf:string;createdAt:string;source:string|null};
type Dependencies={
 enrollments(scope:Scope,asOf:number):{items:SignalEnrollment[];unknown:number};
 captures(id:string):{proofs:SavedSignalProof[];legacyCount:number}|undefined;
 snapshot(id:string):SnapshotCheck|null;
};
const intervals:Record<string,number>={'5m':300000,'15m':900000,'1h':3600000,'1d':86400000};
const freshnessMs=7*86400000;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hexadecimal=/^[a-f0-9]{64}$/;
const iso=(n:number)=>new Date(n).toISOString();
function timestamp(value:unknown){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return NaN;
 const wall=Date.parse(value.slice(0,19)+'Z');
 return Number.isFinite(wall)&&iso(wall).slice(0,19)===value.slice(0,19)?Date.parse(value):NaN;
}
const sameScope=(scope:Scope,other:Scope)=>other.market===scope.market&&other.instrument===scope.instrument&&other.timeframe===scope.timeframe;

export function sealSavedSignal(input:Omit<SavedSignalProof,'contentHash'>):SavedSignalProof{
 return {...input,contentHash:digest(input)};
}

export function buildSavedSignalBoard(input:unknown,dep:Dependencies,now=Date.now()){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['market','instrument','timeframe','asOf'].includes(key)))throw Error('封存信号只接受范围和截止时点');
 const r=input as Record<string,unknown>;
 if(r.market!=='stocks')throw Error('目前仅支持已保存的股票前向观察');
 if(typeof r.instrument!=='string'||!/^stock:us:[A-Z0-9][A-Z0-9.\-]{0,19}$/.test(r.instrument)||
    typeof r.timeframe!=='string'||!Object.hasOwn(intervals,r.timeframe))throw Error('请指定规范美股标的和策略周期');
 const asOf=r.asOf===undefined?now:timestamp(r.asOf);
 if(!Number.isFinite(asOf)||asOf<=0||asOf>now)throw Error('截止时点无效或位于未来');
 const scope:Scope={market:'stocks',instrument:r.instrument,timeframe:r.timeframe};
 const enrollments=dep.enrollments(scope,asOf), coverage={confirmed:0,unknown:enrollments.unknown,pending:0,stale:0,snapshotBudgetExceeded:false};
 const strategyProofs=new Map<string,{enrollment:SignalEnrollment;proof:SavedSignalProof}>();
 const uncertain=new Set<string>(), inspected=new Map<string,ReturnType<Dependencies['captures']>>();
 for(const enrollment of enrollments.items){
  if(!sameScope(scope,enrollment)||enrollment.confirmedAt>asOf||enrollment.stoppedAt!==null&&enrollment.stoppedAt<=asOf)continue;
  coverage.confirmed++;
  if(!inspected.has(enrollment.observationId))inspected.set(enrollment.observationId,dep.captures(enrollment.observationId));
  const evidence=inspected.get(enrollment.observationId);
  if(!evidence){coverage.unknown++;uncertain.add(enrollment.strategyId);continue;}
  if(evidence.legacyCount)coverage.unknown++;
  // Future receipts do not enter the candidate set or alter the as-of summary.
  const latest=evidence.proofs.filter(p=>!Number.isSafeInteger(p?.savedAt)||p.savedAt<=asOf)
   .sort((a,b)=>(b?.savedAt??Infinity)-(a?.savedAt??Infinity));
  if(!latest.length){if(!evidence.legacyCount)coverage.pending++;continue;}
  const p=latest[0];
  if(!p||!Number.isSafeInteger(p.savedAt)){
   coverage.unknown++;uncertain.add(enrollment.strategyId);continue;
  }
  // An earlier observation cannot acquire a qualification from a later confirmation.
  if(p.savedAt<=enrollment.confirmedAt){coverage.unknown++;continue;}
  const {contentHash,...base}=p;
  if(!sameScope(scope,p)||p.observationId!==enrollment.observationId||p.strategyId!==enrollment.strategyId||p.strategyHash!==enrollment.strategyHash||
     !/^rf_signal_[a-f0-9]{64}$/.test(p.signalId)||!hexadecimal.test(contentHash)||digest(base)!==contentHash||
     !p.snapshot?.id||!hexadecimal.test(p.snapshot.hash)||typeof p.source!=='string'||!p.source||
     !Number.isSafeInteger(p.barTime)||p.barTime<=0||p.barTime+intervals[scope.timeframe]>p.savedAt||
     (p.action!=='BUY'&&p.action!=='SELL')||latest.some(q=>!Number.isSafeInteger(q?.savedAt)||q.savedAt===p.savedAt&&q.contentHash!==p.contentHash)){
   coverage.unknown++;uncertain.add(enrollment.strategyId);continue;
  }
  const previous=strategyProofs.get(p.strategyId);
  if(previous?.proof.savedAt===p.savedAt&&previous.proof.contentHash!==p.contentHash){coverage.unknown++;uncertain.add(p.strategyId);}
  if(!previous||previous.proof.savedAt<p.savedAt)strategyProofs.set(p.strategyId,{enrollment,proof:p});
 }
 const snapshots=new Map<string,SnapshotCheck|null>();
 function verify(ref:Ref,ceiling:number,source:string,barClosedAt=0){
  if(!snapshots.has(ref.id)){
   // At most eight bounded, cached file checks per view.
   if(snapshots.size>=8){coverage.snapshotBudgetExceeded=true;return false;}
   snapshots.set(ref.id,dep.snapshot(ref.id));
  }
  const s=snapshots.get(ref.id);
  if(!s||s.id!==ref.id||s.contentHash!==ref.hash||!sameScope(scope,s)||s.source!==source)return false;
  const created=timestamp(s.createdAt),cutoff=timestamp(s.asOf);
  return Number.isFinite(created)&&Number.isFinite(cutoff)&&cutoff>=barClosedAt&&cutoff<=ceiling&&created<=ceiling;
 }
 const strategies=[];
 for(const {enrollment:e,proof:p} of [...strategyProofs.values()].sort((a,b)=>b.proof.savedAt-a.proof.savedAt||a.proof.strategyId.localeCompare(b.proof.strategyId))){
  if(uncertain.has(p.strategyId))continue;
  if(!verify(e.training,e.confirmedAt,p.source)||!verify(p.snapshot,p.savedAt,p.source,p.barTime+intervals[scope.timeframe])){
   coverage.unknown++;continue;
  }
  const stale=asOf-p.savedAt>freshnessMs;
  if(stale)coverage.stale++;
  strategies.push({strategyId:p.strategyId,strategyVersion:p.strategyHash,signalId:p.signalId,action:p.action==='BUY'?'entry':'exit',
   barTime:iso(p.barTime),savedAt:iso(p.savedAt),confirmedAt:iso(e.confirmedAt),stale,source:p.source,snapshot:p.snapshot,
   signalHash:p.contentHash,qualification:{id:e.pipelineId,hash:e.manifestHash,folds:e.folds,training:e.training}});
 }
 const entries=strategies.filter(row=>!row.stale&&row.action==='entry').length,exits=strategies.filter(row=>!row.stale&&row.action==='exit').length;
 const agreement=entries&&exits?'mixed':entries?'entry':exits?'exit':'none';
 const payload={...scope,asOf:iso(asOf),freshnessDays:7,status:coverage.unknown?(strategies.length?'partial':'unknown'):strategies.length?'ready':'empty',
  summary:{entries,exits,agreement},coverage,strategies,executionEnabled:false,ordersCreated:0,modelCalls:0};
 return {...payload,contentHash:digest(payload)};
}
