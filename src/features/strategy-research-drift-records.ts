import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {StrategyResearchDriftInput,previewStrategyResearchDrift} from './strategy-research-drift';
import type {ReviewCandidate} from './review-queue';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Preview=ReturnType<typeof previewStrategyResearchDrift>;
type Row={version:1;id:string;revision:number;previousHash:string|null;input:StrategyResearchDriftInput;preview:Preview;previewHash:string;tokenHash:string;expiresAt:number;requestId:string;requestHash:string;actor:string;confirmedAt:string;contentHash:string};
type Doc={version:1;revision:number;records:Row[]};
const key='strategy-research-drift-records:v1';
const stable=(v:any):string=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const hash=(v:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(v)))).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
function validateResult(result:Preview){
 if(!result||result.kind!=='strategy-research-drift'||result.executionEnabled!==false||result.runnerChanges!==0||result.stateWrites!==0||result.modelCalls!==0||result.networkCalls!==0||!validHash(result.contentHash))throw Error('策略漂移研究结果不可核验');
 const {contentHash,...body}=result;if(hash(body)!==contentHash)throw Error('策略漂移研究结果 Hash 不可核验');
}
/** Pure projection of a confirmed record. Read, pin and completion state belong to the queue. */
export function strategyDriftReviewCandidate(saved:ReturnType<StrategyResearchDriftStore['get']>):ReviewCandidate|null{
 const row=saved.record,r=row.preview;if(!/^strategy_drift_[a-f0-9]{64}$/.test(row.id)||!validHash(saved.evidenceVersion)||r.executionEnabled!==false||r.runnerChanges!==0)throw Error('保存诊断复查引用不可核验');
 if(saved.evidenceStatus==='current'&&r.status==='no_threshold_crossed'&&!r.reasons.length)return null;
 return {kind:'strategy-drift-review',market:r.market,instrument:r.instrument,referenceId:'strategy-drift/'+row.id,version:saved.evidenceVersion,title:'策略研究诊断待复查 · '+r.instrument,observedAt:row.confirmedAt,summary:`${r.status} · ${saved.evidenceReason} 本机诊断保存时间 ${row.confirmedAt}；引用变化发生时间未知。`,evidenceRefs:[...new Set([row.id,row.previewHash,row.input.baseline.id,row.input.baseline.hash,row.input.comparison.id,row.input.comparison.hash,saved.currentReferences?.baseline.hash,saved.currentReferences?.comparison.hash].filter((v):v is string=>typeof v==='string'))]};
}
function validateInput(input:StrategyResearchDriftInput){if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>20000)throw Error('策略漂移研究输入无效或超过容量');}

/** Saving adds research and audit records only; no simulator or execution dependency is available. */
export class StrategyResearchDriftStore {
 private secret=randomBytes(32);
 constructor(private state:State,private deps:{calculate:(input:StrategyResearchDriftInput)=>Preview;references:(input:StrategyResearchDriftInput)=>unknown;now?:()=>number}){}
 private calculate(input:StrategyResearchDriftInput){return this.deps.calculate(input);}
 private now(){return (this.deps.now||Date.now)();}
 private references(input:StrategyResearchDriftInput){const value:any=this.deps.references(structuredClone(input));if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['baseline','comparison'].includes(k)))throw Error('当前研究引用不可核验');for(const side of ['baseline','comparison'] as const){const ref=value[side];if(!ref||typeof ref!=='object'||Array.isArray(ref)||Object.keys(ref).some(k=>!['id','hash'].includes(k))||ref.id!==input[side].id||ref.hash!==null&&!validHash(ref.hash))throw Error('当前研究引用不可核验');}return structuredClone(value) as {baseline:{id:string;hash:string|null};comparison:{id:string;hash:string|null}};}
 private requireReferences(input:StrategyResearchDriftInput){const current=this.references(input);if(current.baseline.hash!==input.baseline.hash||current.comparison.hash!==input.comparison.hash)throw Error('当前研究引用已变化');}
 private read():Doc {
  if(!this.state.health.ok)throw Error('策略漂移研究存储不可用');
  const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.revision>500||Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('策略漂移研究历史不可核验');
  let previous:string|null=null;const seen=new Set<string>();
  for(const [i,row]of doc.records.entries()){
   if(!row||row.version!==1||row.revision!==i+1||row.previousHash!==previous||!validKey(row.requestId)||seen.has(row.requestId)||!validHash(row.previewHash)||!validHash(row.tokenHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor.trim()||row.actor.length>200||!Number.isFinite(Date.parse(row.confirmedAt))||Date.parse(row.confirmedAt)>row.expiresAt||Date.parse(row.confirmedAt)<row.expiresAt-300000)throw Error('策略漂移研究记录不可核验');
   validateInput(row.input);validateResult(row.preview);
   const {contentHash,id,...body}=row;
   if(row.previewHash!==row.preview.contentHash||id!=='strategy_drift_'+hash(body)||contentHash!==hash({...body,id})||row.requestHash!==hash({input:row.input,previewHash:row.previewHash,expectedRevision:i,tokenHash:row.tokenHash,expiresAt:row.expiresAt,actor:row.actor}))throw Error('策略漂移研究记录 Hash 不可核验');
   previous=contentHash;seen.add(row.requestId);
  }
  return structuredClone(doc);
 }
 private sign(input:StrategyResearchDriftInput,previewHash:string,expectedRevision:number,expiresAt:number,actor:string){return createHmac('sha256',this.secret).update(stable({input,previewHash,expectedRevision,expiresAt,actor})).digest('hex');}
 preview(input:StrategyResearchDriftInput,actor:string){
  if(typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('需要有效研究身份');
  validateInput(input);return this.state.transaction(()=>{const doc=this.read(),result=this.calculate(structuredClone(input)),expiresAt=this.now()+300000;validateResult(result);this.requireReferences(input);if(!Number.isSafeInteger(expiresAt))throw Error('预览时间不可核验');return {...result,expectedRevision:doc.revision,expiresAt,confirmationToken:this.sign(input,result.contentHash,doc.revision,expiresAt,actor)};});
 }
 confirm(input:StrategyResearchDriftInput,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,token:string,expiresAt:number,actor:string){
  validateInput(input);if(acknowledge!==true||!validHash(previewHash)||!validHash(token)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||!validKey(requestId)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('策略漂移研究保存需要明确确认、版本、预览凭据和幂等键');
  const tokenHash=hash(token),requestHash=hash({input,previewHash,expectedRevision,tokenHash,expiresAt,actor});
  return this.state.transaction(()=>{
   const doc=this.read(),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他记录');return structuredClone(prior);}
   if(doc.revision!==expectedRevision)throw Error('策略漂移研究版本冲突');if(doc.revision>=500)throw Error('策略漂移研究历史容量已满');
   if(!timingSafeEqual(Buffer.from(this.sign(input,previewHash,expectedRevision,expiresAt,actor),'hex'),Buffer.from(token,'hex')))throw Error('预览凭据无效');
   const validTime=()=>{const at=this.now();if(!Number.isSafeInteger(at)||at>expiresAt||at<expiresAt-300000)throw Error('策略漂移研究预览已过期或服务器时间变化');return at;};
   validTime();const preview=this.calculate(structuredClone(input));validateResult(preview);if(preview.contentHash!==previewHash)throw Error('策略漂移研究预览或引用证据已变化');this.requireReferences(input);
   const confirmedAt=new Date(validTime()).toISOString(),body={version:1 as const,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,tokenHash,expiresAt,requestId,requestHash,actor,confirmedAt},id='strategy_drift_'+hash(body),row={...body,id,contentHash:hash({...body,id})};
   doc.records.push(row);doc.revision=row.revision;if(Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('策略漂移研究历史容量已满');
   this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'strategy-research-drift-confirm',detail:JSON.stringify({id,revision:row.revision,previewHash,contentHash:row.contentHash,actor}),at:confirmedAt});return structuredClone(row);
  });
 }
 list(){return this.state.transaction(()=>{const doc=this.read();return {revision:doc.revision,executionEnabled:false,records:doc.records.map(row=>({id:row.id,revision:row.revision,market:row.preview.market,instrument:row.preview.instrument,status:row.preview.status,asOf:row.preview.asOf,confirmedAt:row.confirmedAt,contentHash:row.contentHash}))};});}
 private review(row:Row,recalculate=false){
  let currentReferences:ReturnType<StrategyResearchDriftStore['references']>|null=null;
  try{currentReferences=this.references(row.input);}catch{/* Missing reference evidence remains unknown. */}
  const evidenceStatus=currentReferences?.baseline.hash===row.input.baseline.hash&&currentReferences.comparison.hash===row.input.comparison.hash?'current' as const:'needs_review' as const;
  const evidenceVersion=hash({recordHash:row.contentHash,currentReferences,evidenceStatus});
  let calculationCheck:'not_run'|'matches'|'differs'|'unavailable'='not_run';
  if(recalculate&&evidenceStatus==='current'){
   try{const result=this.calculate(structuredClone(row.input));validateResult(result);calculationCheck=result.contentHash===row.previewHash?'matches':'differs';}catch{calculationCheck='unavailable';}
  }
  return {record:row,evidenceStatus,evidenceVersion,currentReferences,calculationCheck,
   evidenceReason:evidenceStatus==='current'?'当前保存引用与固定 Hash 一致；来源真实性和历史可用性仍未认证。':'保存研究引用变化或不可读取；保留原诊断，请复查。',executionEnabled:false};
 }
 get(id:string,market?:string){return this.state.transaction(()=>{const row=this.read().records.find(r=>r.id===id&&(!market||r.preview.market===market));if(!row)throw Error('策略漂移研究记录不存在');return this.review(row,true);});}
 reviews(market:string){if(!['stocks','options','crypto','prediction'].includes(market))throw Error('复查市场无效');return this.state.transaction(()=>this.read().records.filter(r=>r.preview.market===market).map(row=>this.review(row)));}
}
