import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {OnchainObservationInput,previewOnchainObservations} from './onchain-observations';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Preview=ReturnType<typeof previewOnchainObservations>;
type Row={version:1;id:string;revision:number;previousHash:string|null;input:OnchainObservationInput;preview:Preview;previewHash:string;tokenHash:string;expiresAt:number;requestId:string;requestHash:string;actor:string;confirmedAt:string;contentHash:string};
type Doc={version:1;revision:number;records:Row[]};
const key='onchain-observation-research:v1';
const stable=(v:any):string=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const hash=(v:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(v)))).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
function validateResult(result:Preview){
 if(!result||result.kind!=='onchain-observation-review'||result.executionEnabled!==false||result.balance!==null||result.fees!==null||result.identityInferenceEnabled!==false||result.orderChanges!==0||!validHash(result.contentHash))throw Error('链上观察研究结果不可核验');
 const {contentHash,...body}=result;if(hash(body)!==contentHash)throw Error('链上观察研究结果 Hash 不可核验');
}
function validateInput(input:OnchainObservationInput){if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>20000)throw Error('链上观察研究输入无效或超过容量');}

/** Saving adds research and audit records only; no simulator or execution dependency is available. */
export class OnchainObservationResearchStore {
 private secret=randomBytes(32);
 constructor(private state:State,private calculate:(input:OnchainObservationInput)=>Preview,private now=Date.now){}
 private read():Doc {
  if(!this.state.health.ok)throw Error('链上观察研究存储不可用');
  const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.revision>500||Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('链上观察研究历史不可核验');
  let previous:string|null=null;const seen=new Set<string>();
  for(const [i,row]of doc.records.entries()){
   if(!row||row.version!==1||row.revision!==i+1||row.previousHash!==previous||!validKey(row.requestId)||seen.has(row.requestId)||!validHash(row.previewHash)||!validHash(row.tokenHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor.trim()||row.actor.length>200||!Number.isFinite(Date.parse(row.confirmedAt))||Date.parse(row.confirmedAt)>row.expiresAt||Date.parse(row.confirmedAt)<row.expiresAt-300000)throw Error('链上观察研究记录不可核验');
   validateInput(row.input);validateResult(row.preview);
   const {contentHash,id,...body}=row;
   if(row.previewHash!==row.preview.contentHash||id!=='onchain_research_'+hash(body)||contentHash!==hash({...body,id})||row.requestHash!==hash({input:row.input,previewHash:row.previewHash,expectedRevision:i,tokenHash:row.tokenHash,expiresAt:row.expiresAt,actor:row.actor}))throw Error('链上观察研究记录 Hash 不可核验');
   previous=contentHash;seen.add(row.requestId);
  }
  return structuredClone(doc);
 }
 private sign(input:OnchainObservationInput,previewHash:string,expectedRevision:number,expiresAt:number,actor:string){return createHmac('sha256',this.secret).update(stable({input,previewHash,expectedRevision,expiresAt,actor})).digest('hex');}
 preview(input:OnchainObservationInput,actor:string){
  if(typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('需要有效研究身份');
  validateInput(input);return this.state.transaction(()=>{const doc=this.read(),result=this.calculate(structuredClone(input)),expiresAt=this.now()+300000;validateResult(result);if(!Number.isSafeInteger(expiresAt))throw Error('预览时间不可核验');return {...result,expectedRevision:doc.revision,expiresAt,confirmationToken:this.sign(input,result.contentHash,doc.revision,expiresAt,actor)};});
 }
 confirm(input:OnchainObservationInput,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,token:string,expiresAt:number,actor:string){
  validateInput(input);if(acknowledge!==true||!validHash(previewHash)||!validHash(token)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||!validKey(requestId)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('链上观察研究保存需要明确确认、版本、预览凭据和幂等键');
  const tokenHash=hash(token),requestHash=hash({input,previewHash,expectedRevision,tokenHash,expiresAt,actor});
  return this.state.transaction(()=>{
   const doc=this.read(),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他记录');return structuredClone(prior);}
   if(doc.revision!==expectedRevision)throw Error('链上观察研究版本冲突');if(doc.revision>=500)throw Error('链上观察研究历史容量已满');
   if(!timingSafeEqual(Buffer.from(this.sign(input,previewHash,expectedRevision,expiresAt,actor),'hex'),Buffer.from(token,'hex')))throw Error('预览凭据无效');
   const validTime=()=>{const at=this.now();if(!Number.isSafeInteger(at)||at>expiresAt||at<expiresAt-300000)throw Error('链上观察研究预览已过期或服务器时间变化');return at;};
   validTime();const preview=this.calculate(structuredClone(input));validateResult(preview);if(preview.contentHash!==previewHash)throw Error('链上观察研究预览或引用证据已变化');
   const confirmedAt=new Date(validTime()).toISOString(),body={version:1 as const,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,tokenHash,expiresAt,requestId,requestHash,actor,confirmedAt},id='onchain_research_'+hash(body),row={...body,id,contentHash:hash({...body,id})};
   doc.records.push(row);doc.revision=row.revision;if(Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('链上观察研究历史容量已满');
   this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'onchain-observation-research-confirm',detail:JSON.stringify({id,revision:row.revision,previewHash,contentHash:row.contentHash,actor}),at:confirmedAt});return structuredClone(row);
  });
 }
 list(){return this.state.transaction(()=>{const doc=this.read();return {revision:doc.revision,executionEnabled:false,records:doc.records.map(row=>({id:row.id,revision:row.revision,chain:row.preview.chain,address:row.preview.address,contract:row.preview.contract,asOf:row.preview.asOf,confirmedAt:row.confirmedAt,contentHash:row.contentHash}))};});}
 get(id:string){return this.state.transaction(()=>{const row=this.read().records.find(r=>r.id===id);if(!row)throw Error('链上观察研究记录不存在');let evidenceStatus:'current'|'needs_review'='needs_review';try{const frozen=this.calculate(structuredClone(row.input));validateResult(frozen);if(frozen.contentHash===row.previewHash)evidenceStatus='current';}catch{}return {record:structuredClone(row),evidenceStatus,evidenceReason:evidenceStatus==='current'?'固定引用一致，未发现所选引用变化；来源真实性、时间和完整覆盖仍未核验。':'原引用不可核验、所选引用发生变化或检查不可用；历史结果保留，请复查。',executionEnabled:false};});}
}
