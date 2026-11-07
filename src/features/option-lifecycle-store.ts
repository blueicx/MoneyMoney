import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {OptionLifecycleInput,previewOptionLifecycleReview} from './option-lifecycle-review';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Preview=ReturnType<typeof previewOptionLifecycleReview>;
type Row={version:1;id:string;revision:number;previousHash:string|null;input:OptionLifecycleInput;preview:Preview;previewHash:string;tokenHash:string;expiresAt:number;requestId:string;requestHash:string;actor:string;confirmedAt:string;contentHash:string};
type Doc={version:1;revision:number;records:Row[]};
const key='option-lifecycle-research:v1';
const stable=(v:any):string=>Array.isArray(v)?`[${v.map(stable).join(',')}]`:v&&typeof v==='object'?`{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>`${JSON.stringify(k)}:${stable(x)}`).join(',')}}`:JSON.stringify(v);
const hash=(v:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(v)))).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
function validateResult(result:Preview){
 if(!result||result.kind!=='option-lifecycle-review'||result.executionEnabled!==false||result.assignmentCalculationEnabled!==false||result.assignmentProbability!==null||!validHash(result.contentHash))throw Error('生命周期结果不可核验');
 const {contentHash,...body}=result;if(hash(body)!==contentHash)throw Error('生命周期结果 Hash 不可核验');
}
function validateInput(input:OptionLifecycleInput){if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32000)throw Error('生命周期输入无效或超过容量');}

/** Saving adds research and audit records only; no simulator or execution dependency is available. */
export class OptionLifecycleStore {
 private secret=randomBytes(32);
 constructor(private state:State,private calculate:(input:OptionLifecycleInput)=>Preview,private now=Date.now,private currentVersionsMatch?:(preview:Preview)=>boolean){}
 private read():Doc {
  if(!this.state.health.ok)throw Error('生命周期存储不可用');
  const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.revision>500||Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('生命周期研究历史不可核验');
  let previous:string|null=null;const seen=new Set<string>();
  for(const [i,row]of doc.records.entries()){
   if(!row||row.version!==1||row.revision!==i+1||row.previousHash!==previous||!validKey(row.requestId)||seen.has(row.requestId)||!validHash(row.previewHash)||!validHash(row.tokenHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor.trim()||!Number.isFinite(Date.parse(row.confirmedAt)))throw Error('生命周期记录不可核验');
   validateInput(row.input);validateResult(row.preview);
   const {contentHash,id,...body}=row;
   if(row.previewHash!==row.preview.contentHash||id!=='option_lifecycle_'+hash(body)||contentHash!==hash({...body,id})||row.requestHash!==hash({input:row.input,previewHash:row.previewHash,expectedRevision:i,tokenHash:row.tokenHash,expiresAt:row.expiresAt,actor:row.actor}))throw Error('生命周期记录 Hash 不可核验');
   previous=contentHash;seen.add(row.requestId);
  }
  return structuredClone(doc);
 }
 private sign(input:OptionLifecycleInput,previewHash:string,expectedRevision:number,expiresAt:number){return createHmac('sha256',this.secret).update(stable({input,previewHash,expectedRevision,expiresAt})).digest('hex');}
 preview(input:OptionLifecycleInput){
  validateInput(input);return this.state.transaction(()=>{const doc=this.read(),result=this.calculate(structuredClone(input)),expiresAt=this.now()+300000;validateResult(result);if(!Number.isSafeInteger(expiresAt))throw Error('预览时间不可核验');return {...result,expectedRevision:doc.revision,expiresAt,confirmationToken:this.sign(input,result.contentHash,doc.revision,expiresAt)};});
 }
 confirm(input:OptionLifecycleInput,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,token:string,expiresAt:number,actor:string){
  validateInput(input);if(acknowledge!==true||!validHash(previewHash)||!validHash(token)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||!validKey(requestId)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('生命周期保存需要明确确认、版本、预览凭据和幂等键');
  const tokenHash=hash(token),requestHash=hash({input,previewHash,expectedRevision,tokenHash,expiresAt,actor});
  return this.state.transaction(()=>{
   const doc=this.read(),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他记录');return structuredClone(prior);}
   if(doc.revision!==expectedRevision)throw Error('生命周期研究版本冲突');if(doc.revision>=500)throw Error('生命周期研究历史容量已满');
   if(!timingSafeEqual(Buffer.from(this.sign(input,previewHash,expectedRevision,expiresAt),'hex'),Buffer.from(token,'hex')))throw Error('预览凭据无效');
   const validTime=()=>{const at=this.now();if(!Number.isSafeInteger(at)||at>expiresAt||at<expiresAt-300000)throw Error('生命周期预览已过期或服务器时间变化');return at;};
   validTime();const preview=this.calculate(structuredClone(input));validateResult(preview);if(preview.contentHash!==previewHash)throw Error('生命周期预览或引用证据已变化');
   const confirmedAt=new Date(validTime()).toISOString(),body={version:1 as const,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,tokenHash,expiresAt,requestId,requestHash,actor,confirmedAt},id='option_lifecycle_'+hash(body),row={...body,id,contentHash:hash({...body,id})};
   doc.records.push(row);doc.revision=row.revision;if(Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('生命周期研究历史容量已满');
   this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'option-lifecycle-confirm',detail:JSON.stringify({id,revision:row.revision,previewHash,contentHash:row.contentHash,actor}),at:confirmedAt});return structuredClone(row);
  });
 }
 list(){return this.state.transaction(()=>{const doc=this.read();return {revision:doc.revision,executionEnabled:false,records:doc.records.map(row=>({id:row.id,revision:row.revision,asOf:row.preview.asOf,confirmedAt:row.confirmedAt,contentHash:row.contentHash}))};});}
 get(id:string){return this.state.transaction(()=>{const row=this.read().records.find(r=>r.id===id);if(!row)throw Error('生命周期研究记录不存在');let evidenceStatus:'current'|'needs_review'='needs_review';try{const frozen=this.calculate(structuredClone(row.input));validateResult(frozen);if(frozen.contentHash===row.previewHash&&this.currentVersionsMatch?.(structuredClone(row.preview))===true)evidenceStatus='current';}catch{}return {record:structuredClone(row),evidenceStatus,evidenceReason:evidenceStatus==='current'?'固定引用一致，当前未发现版本变化；来源真实性和规格仍为声明。':'原引用不可核验、当前版本新增或修订，或当前版本检查不可用；历史结果保留，请复查。',executionEnabled:false};});}
}
