import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {HedgeInput,previewPortfolioHedging} from './portfolio-hedging';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Preview=ReturnType<typeof previewPortfolioHedging>;
type Entry={version:1;accountKey:string;revision:number;previousHash:string|null;input:HedgeInput;preview:Preview;previewHash:string;tokenHash:string;expiresAt:number;actor:string;requestId:string;requestHash:string;confirmedAt:string;id:string;contentHash:string};
type Document={version:1;accountKey:string;revision:number;records:Entry[]};
const canonical=(value:unknown):string=>{
 const raw=JSON.stringify(value);if(raw===undefined)throw Error('内容不能序列化');
 const encode=(item:any):string=>Array.isArray(item)?`[${item.map(encode).join(',')}]`:item&&typeof item==='object'?`{${Object.entries(item).sort(([a],[b])=>a.localeCompare(b)).map(([key,field])=>`${JSON.stringify(key)}:${encode(field)}`).join(',')}}`:JSON.stringify(item);
 return encode(JSON.parse(raw));
};
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const validHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(value)&&!['__proto__','prototype','constructor'].includes(value);
const identity=(source:unknown,id:unknown)=>{if(typeof source!=='string'||typeof id!=='string'||!source.trim()||!id.trim()||source!==source.trim()||id!==id.trim()||source.length>120||id.length>120)throw Error('需要明确账户身份');return {key:digest({source,id}),source,id};};
const docKey=(key:string)=>'portfolio-hedge-assumptions:v1:'+key;

/** Append-only, explicitly confirmed research assumptions. This store never executes orders. */
export class PortfolioHedgeStore {
 private secret=randomBytes(32);
 constructor(private state:State,private calculate:(input:HedgeInput)=>Preview,private now=Date.now){}
 private doc(key:string):Document {
  if(!this.state.health.ok)throw Error('对冲研究存储不可用');const doc=this.state.get<Document>(docKey(key));if(!this.state.health.ok)throw Error('对冲研究存储不可用');
  if(!doc)return {version:1,accountKey:key,revision:0,records:[]};
  if(doc.version!==1||doc.accountKey!==key||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.records.length>1000)throw Error('对冲研究目录不可核验');
  const requests=new Set<string>();let previousHash:string|null=null;
  for(const [index,row] of doc.records.entries()){
   if(!row||row.version!==1||row.accountKey!==key||identity(row.input?.accountSource,row.input?.accountId).key!==key||row.revision!==index+1||row.previousHash!==previousHash||!validKey(row.requestId)||requests.has(row.requestId)||!validHash(row.tokenHash)||!validHash(row.previewHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor||!row.preview||row.preview.contentHash!==row.previewHash)throw Error('对冲研究记录或版本不可核验');
   const {contentHash:previewHash,...previewBody}=row.preview,{contentHash,id,...payload}=row;
   if(digest(previewBody)!==previewHash||id!=='portfolio_hedge_'+digest(payload)||contentHash!==digest({...payload,id})||row.requestHash!==digest({input:row.input,previewHash:row.previewHash,expectedRevision:index,tokenHash:row.tokenHash,expiresAt:row.expiresAt,actor:row.actor}))throw Error('对冲研究记录或Hash不可核验');
   requests.add(row.requestId);previousHash=contentHash;
  }
  return structuredClone(doc);
 }
 private sign(key:string,input:HedgeInput,previewHash:string,expectedRevision:number,expiresAt:number){return createHmac('sha256',this.secret).update(canonical({key,input,previewHash,expectedRevision,expiresAt})).digest('hex');}
 preview(input:HedgeInput){
  if(!input||typeof input!=='object'||Array.isArray(input)||Buffer.byteLength(JSON.stringify(input),'utf8')>32*1024)throw Error('对冲预览输入无效或超过容量');const {key}=identity(input.accountSource,input.accountId);
  return this.state.transaction(()=>{const doc=this.doc(key),result=this.calculate(input),expiresAt=this.now()+5*60*1000;if(!Number.isSafeInteger(expiresAt))throw Error('对冲预览时间无效');return {...result,expectedRevision:doc.revision,expiresAt,confirmationToken:this.sign(key,input,result.contentHash,doc.revision,expiresAt)};});
 }
 list(source:string,id:string){const {key}=identity(source,id);return this.state.transaction(()=>{const doc=this.doc(key);return {revision:doc.revision,records:doc.records.map(row=>({id:row.id,revision:row.revision,confirmedAt:row.confirmedAt,market:row.preview.market,instrument:row.preview.instrument,currency:row.preview.currency,partial:row.preview.partial,contentHash:row.contentHash})),executionEnabled:false,reason:'只保存用户确认的研究假设和证据，不创建订单。'};});}
 get(source:string,id:string,recordId:string){const {key}=identity(source,id);return this.state.transaction(()=>{const row=this.doc(key).records.find(record=>record.id===recordId);if(!row)throw Error('对冲研究记录不存在');let evidenceStatus:'current'|'needs_review'='needs_review';try{if(this.calculate(row.input).contentHash===row.previewHash)evidenceStatus='current';}catch{}return {record:structuredClone(row),evidenceStatus,evidenceReason:evidenceStatus==='current'?'已保存证据与当前预览一致。':'关联账户、余额或快照已变化、过期或不可核验，请重新预览；历史记录保留。',executionEnabled:false};});}
 confirm(input:HedgeInput,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,confirmationToken:string,expiresAt:number,actor:string):Entry {
  if(!input||typeof input!=='object'||Array.isArray(input)||acknowledge!==true||!validHash(previewHash)||!validHash(confirmationToken)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||!validKey(requestId)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('对冲确认需要明确同意、版本、预览凭据和幂等键');
  if(Buffer.byteLength(JSON.stringify(input),'utf8')>32*1024)throw Error('对冲输入超过容量');const {key}=identity(input.accountSource,input.accountId),tokenHash=digest(confirmationToken),requestHash=digest({input,previewHash,expectedRevision,tokenHash,expiresAt,actor});
  return this.state.transaction(()=>{
   const doc=this.doc(key),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('对冲确认幂等键已用于其他内容');return structuredClone(prior);}
   if(doc.revision!==expectedRevision)throw Error('对冲研究版本冲突');if(doc.records.length>=1000)throw Error('对冲研究记录容量已满');
   const signature=this.sign(key,input,previewHash,expectedRevision,expiresAt);if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(confirmationToken,'hex')))throw Error('对冲预览凭据无效，请重新预览');if(this.now()>expiresAt)throw Error('对冲预览已过期，请重新预览');
   const preview=this.calculate(input);if(preview.contentHash!==previewHash)throw Error('对冲预览Hash或关联证据已变化，请重新预览');
   const confirmedAt=new Date(this.now()).toISOString(),payload={version:1 as const,accountKey:key,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,tokenHash,expiresAt,actor,requestId,requestHash,confirmedAt},id='portfolio_hedge_'+digest(payload),record={...payload,id,contentHash:digest({...payload,id})};
   doc.records.push(record);doc.revision=record.revision;this.state.set(docKey(key),doc);this.state.appendAudit({id:randomUUID(),action:'portfolio-hedge-confirm',detail:JSON.stringify({accountKey:key,recordId:id,revision:record.revision,previewHash,contentHash:record.contentHash,actor}),at:confirmedAt});return structuredClone(record);
  });
 }
}
