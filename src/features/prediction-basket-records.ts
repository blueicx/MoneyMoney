import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {previewPredictionBasket} from './prediction-basket-scenarios';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Input=Parameters<typeof previewPredictionBasket>[0];
type Preview=ReturnType<typeof previewPredictionBasket>;
type Entry={version:1;revision:number;previousHash:string|null;input:Input;preview:Preview;previewHash:string;tokenHash:string;expiresAt:number;actor:string;requestId:string;requestHash:string;confirmedAt:string;id:string;contentHash:string};
type Doc={version:1;revision:number;records:Entry[]};
const key='prediction-basket-records:v1';
const stable=(v:unknown)=>JSON.stringify(v,(_k,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item);
const digest=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex');
const rawDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);

/** Append-only saved calculations; reading and saving never execute market orders. */
export class PredictionBasketRecordStore {
 private secret=randomBytes(32);
 constructor(private state:State,private calculate:(input:Input)=>Preview,private now=Date.now){}
 private read():Doc{
  if(!this.state.health.ok)throw Error('篮子研究存储不可用');const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.revision>500||Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('篮子研究历史不可核验');
  let previous:string|null=null;const seen=new Set<string>();for(const [i,row] of doc.records.entries()){
   if(!row||row.version!==1||row.revision!==i+1||row.previousHash!==previous||!validKey(row.requestId)||seen.has(row.requestId)||!validHash(row.previewHash)||!validHash(row.tokenHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor||!row.preview||row.preview.contentHash!==row.previewHash||row.preview.executionEnabled!==false)throw Error('篮子研究记录不可核验');
   const {contentHash:previewHash,...previewBody}=row.preview,{contentHash,id,...payload}=row;if(rawDigest(previewBody)!==previewHash||id!=='prediction_basket_'+digest(payload)||contentHash!==digest({...payload,id})||row.requestHash!==digest({input:row.input,previewHash:row.previewHash,expectedRevision:i,tokenHash:row.tokenHash,expiresAt:row.expiresAt,actor:row.actor}))throw Error('篮子研究记录 Hash 不可核验');previous=contentHash;seen.add(row.requestId);
  }return structuredClone(doc);
 }
 private sign(input:Input,previewHash:string,expectedRevision:number,expiresAt:number){return createHmac('sha256',this.secret).update(stable({input,previewHash,expectedRevision,expiresAt})).digest('hex');}
 preview(input:Input){if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32000)throw Error('篮子输入无效或超过容量');return this.state.transaction(()=>{const doc=this.read(),result=this.calculate(input),expiresAt=this.now()+300000;if(!validHash(result.contentHash)||result.executionEnabled!==false||!Number.isSafeInteger(expiresAt))throw Error('篮子预览不可核验');return {...result,expectedRevision:doc.revision,expiresAt,confirmationToken:this.sign(input,result.contentHash,doc.revision,expiresAt)};});}
 confirm(input:Input,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,token:string,expiresAt:number,actor:string){
  if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32000||acknowledge!==true||!validHash(previewHash)||!validHash(token)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||!validKey(requestId)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('篮子确认需要明确同意、版本、预览凭据和幂等键');
  const tokenHash=digest(token),requestHash=digest({input,previewHash,expectedRevision,tokenHash,expiresAt,actor});return this.state.transaction(()=>{const doc=this.read(),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他篮子');return structuredClone(prior);}if(doc.revision!==expectedRevision)throw Error('篮子研究版本冲突');if(doc.revision>=500)throw Error('篮子研究历史容量已满');const signature=this.sign(input,previewHash,expectedRevision,expiresAt);if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(token,'hex')))throw Error('预览凭据无效');const at=this.now();if(!Number.isSafeInteger(at)||at>expiresAt||at<expiresAt-300000)throw Error('篮子预览已过期或服务器时间变化');const preview=this.calculate(input);if(preview.contentHash!==previewHash||preview.executionEnabled!==false)throw Error('篮子预览或关联证据已变化');const confirmedAt=new Date(at).toISOString(),payload={version:1 as const,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,tokenHash,expiresAt,actor,requestId,requestHash,confirmedAt},id='prediction_basket_'+digest(payload),row={...payload,id,contentHash:digest({...payload,id})};doc.records.push(row);doc.revision=row.revision;if(Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('篮子研究历史容量已满');this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'prediction-basket-confirm',detail:JSON.stringify({id,revision:row.revision,previewHash,contentHash:row.contentHash,actor}),at:confirmedAt});return structuredClone(row);});
 }
 list(){return this.state.transaction(()=>{const doc=this.read();return {revision:doc.revision,records:doc.records.map(row=>({id:row.id,revision:row.revision,confirmedAt:row.confirmedAt,asOf:row.preview.asOf,contentHash:row.contentHash})),executionEnabled:false};});}
 get(id:string){return this.state.transaction(()=>{const row=this.read().records.find(item=>item.id===id);if(!row)throw Error('篮子研究记录不存在');let evidenceStatus:'current'|'needs_review'='needs_review';try{if(this.calculate(row.input).contentHash===row.previewHash)evidenceStatus='current';}catch{}return {record:structuredClone(row),evidenceStatus,evidenceReason:evidenceStatus==='current'?'已保存引用与当前证据一致；来源真实性和历史时点仍为声明。':'报价、关系或规则已变化或不可核验，请复查；历史结果保留。',executionEnabled:false};});}
}
