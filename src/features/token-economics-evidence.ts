import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import {createEvidenceSnapshot,verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {previewTokenEconomics} from './token-economics';

export type TokenDeclarationInput={instrument:string;source:{name:string;url?:string};observedAt:string;publishedAt?:string;fields:Record<string,unknown>};
type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Row={version:1;revision:number;previousHash:string|null;id:string;input:TokenDeclarationInput;snapshot:EvidenceSnapshot;preparedAt:string;savedAt:string;expiresAt:number;tokenHash:string;proposalHash:string;requestId:string;requestHash:string;actor:string;contentHash:string};
type Doc={version:1;revision:number;records:Row[]};
const key='token-economics-declarations:v1',ttl=300000;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const shape=(v:any,keys:string[])=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw Error('声明字段无效');};
function time(v:unknown):number{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))throw Error('声明时间必须为 UTC');const n=Date.parse(v);if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==v.slice(0,19))throw Error('声明时间无效');return n;}

/** Immutable manual declarations. Server save time is never supplied or backdated by the client. */
export class TokenEconomicsEvidenceStore {
 private secret=randomBytes(32);
 constructor(private state:State,private deps:{isRegisteredIdentity:(id:string)=>boolean;now?:()=>number}){}
 private now(){const n=(this.deps.now||Date.now)();if(!Number.isSafeInteger(n))throw Error('服务器时间无效');return n;}
 private materialize(raw:TokenDeclarationInput,at:string,id:string){
  shape(raw,['instrument','source','observedAt','publishedAt','fields']);shape(raw.source,['name','url']);shape(raw.fields,['category','supplyBasis','amount','unit','effectiveAt','periodStart','periodEnd']);
  if(Buffer.byteLength(JSON.stringify(raw),'utf8')>16000||typeof raw.source.name!=='string'||!raw.source.name.trim()||raw.source.name.length>200)throw Error('来源声明无效或超出预算');
  if(raw.source.url!==undefined){if(typeof raw.source.url!=='string'||raw.source.url.length>2000)throw Error('来源网址无效');const u=new URL(raw.source.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||[...u.searchParams.keys()].some(k=>/^(?:api[-_]?key|token|access[-_]?token|secret|password|key)$/i.test(k)))throw Error('来源网址必须为不含凭据的 HTTP 地址');}
  const observedAt=new Date(time(raw.observedAt)).toISOString(),publishedAt=raw.publishedAt===undefined?undefined:new Date(time(raw.publishedAt)).toISOString();time(at);
  const input:TokenDeclarationInput={instrument:raw.instrument,source:structuredClone(raw.source),observedAt,...(publishedAt?{publishedAt}:{}),fields:structuredClone(raw.fields)};
  const snapshot=createEvidenceSnapshot({id,market:'crypto',instrument:input.instrument,workspace:'token-economics',source:{id:'manual-token-economics',name:input.source.name,...(input.source.url?{url:input.source.url}:{})},dataStatus:'historical',observedAt,fetchedAt:at,fields:{kind:'token-economics',captureBasis:'manual-save-time',...input.fields,...(publishedAt?{publishedAt}:{})}});
  previewTokenEconomics({instrument:input.instrument,asOf:at,refs:[{id,hash:snapshot.hash}],baseline:{},scenarios:[]},{evidence:()=>snapshot,isRegisteredIdentity:()=>true,now:()=>time(at)});
  return {input,snapshot};
 }
 private read():Doc{
  if(!this.state.health.ok)throw Error('代币声明存储不可用');const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||doc.revision>1000||!Array.isArray(doc.records)||doc.records.length!==doc.revision||Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('代币声明历史不可核验');
  let previous:string|null=null;const requests=new Set<string>();
  for(const [index,row]of doc.records.entries()){
   if(!row||row.version!==1||row.revision!==index+1||row.previousHash!==previous||!validKey(row.requestId)||requests.has(row.requestId)||!validHash(row.tokenHash)||!validHash(row.proposalHash)||!Number.isSafeInteger(row.expiresAt)||typeof row.actor!=='string'||!row.actor.trim()||row.actor.length>200||row.expiresAt!==time(row.preparedAt)+ttl||time(row.savedAt)<time(row.preparedAt)||time(row.savedAt)>row.expiresAt)throw Error('代币声明版本链不可核验');
   const {contentHash,...body}=row,expectedId='token_evidence_'+hash({input:row.input,savedAt:row.savedAt,revision:row.revision}),rebuilt=this.materialize(row.input,row.savedAt,row.id);
   if(row.id!==expectedId||row.snapshot.id!==row.id||!verifyEvidenceSnapshotHash(row.snapshot)||rebuilt.snapshot.hash!==row.snapshot.hash||hash(row.input)!==row.proposalHash||hash(body)!==contentHash||row.requestHash!==hash({input:row.input,proposalHash:row.proposalHash,expectedRevision:index,tokenHash:row.tokenHash,preparedAt:row.preparedAt,expiresAt:row.expiresAt,actor:row.actor}))throw Error('代币声明 Hash 不可核验');
   previous=contentHash;requests.add(row.requestId);
  }
  return structuredClone(doc);
 }
 private sign(input:TokenDeclarationInput,proposalHash:string,expectedRevision:number,preparedAt:string,expiresAt:number){return createHmac('sha256',this.secret).update(hash({input,proposalHash,expectedRevision,preparedAt,expiresAt})).digest('hex');}
 preview(raw:TokenDeclarationInput){return this.state.transaction(()=>{const doc=this.read(),now=this.now(),preparedAt=new Date(now).toISOString(),{input}=this.materialize(raw,preparedAt,'token_evidence_preview');if(!this.deps.isRegisteredIdentity(input.instrument))throw Error('虚拟币身份尚未登记');const proposalHash=hash(input),expiresAt=now+ttl;return {input,proposalHash,expectedRevision:doc.revision,preparedAt,expiresAt,confirmationToken:this.sign(input,proposalHash,doc.revision,preparedAt,expiresAt),coverage:'partial',executionEnabled:false,reason:'来源与观察时间为人工声明；预览未保存。确认时由服务器记录实际保存时间，不倒填历史可用性。'};});}
 confirm(raw:TokenDeclarationInput,proposalHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,token:string,preparedAt:string,expiresAt:number,actor:string){
  if(acknowledge!==true||!validHash(proposalHash)||!validHash(token)||!validKey(requestId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(expiresAt)||typeof actor!=='string'||!actor.trim()||actor.length>200||expiresAt!==time(preparedAt)+ttl)throw Error('保存需要明确确认、版本、凭据和幂等键');
  const {input}=this.materialize(raw,preparedAt,'token_evidence_preview'),tokenHash=hash(token),requestHash=hash({input,proposalHash,expectedRevision,tokenHash,preparedAt,expiresAt,actor});
  return this.state.transaction(()=>{const doc=this.read(),prior=doc.records.find(r=>r.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他声明');return prior;}
   if(doc.revision!==expectedRevision)throw Error('代币声明版本冲突');if(doc.revision>=1000)throw Error('代币声明容量已满');
   if(!timingSafeEqual(Buffer.from(token,'hex'),Buffer.from(this.sign(input,proposalHash,expectedRevision,preparedAt,expiresAt),'hex'))||hash(input)!==proposalHash)throw Error('声明预览凭据无效');
   const now=this.now();if(now<time(preparedAt)||now>expiresAt)throw Error('声明预览已过期或服务器时钟变化');if(!this.deps.isRegisteredIdentity(input.instrument))throw Error('虚拟币身份已变化');
   const savedAt=new Date(now).toISOString(),revision=doc.revision+1,id='token_evidence_'+hash({input,savedAt,revision}),{snapshot}=this.materialize(input,savedAt,id),body={version:1 as const,revision,previousHash:doc.records.at(-1)?.contentHash??null,id,input,snapshot,preparedAt,savedAt,expiresAt,tokenHash,proposalHash,requestId,requestHash,actor},row={...body,contentHash:hash(body)};
   doc.records.push(row);doc.revision=revision;if(Buffer.byteLength(JSON.stringify(doc),'utf8')>8*1024*1024)throw Error('代币声明容量已满');this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'token-economics-evidence-confirm',at:savedAt,detail:JSON.stringify({id,revision,contentHash:row.contentHash,evidenceHash:snapshot.hash,actor})});return structuredClone(row);
  });
 }
 list(instrument?:string){return this.state.transaction(()=>{const doc=this.read();return {revision:doc.revision,records:doc.records.filter(r=>!instrument||r.input.instrument===instrument).map(r=>({id:r.id,revision:r.revision,savedAt:r.savedAt,snapshot:r.snapshot})),executionEnabled:false};});}
 getEvidence(id:string){return this.state.transaction(()=>this.read().records.find(r=>r.id===id)?.snapshot??null);}
}
