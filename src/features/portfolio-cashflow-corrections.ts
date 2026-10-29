import {createHash,randomUUID} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {CashflowLedger} from './portfolio-cashflow-ledger';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Ledger=ReturnType<CashflowLedger['list']>;
type Account={id:string;number:number;contentHash:string};
type Deps={cash:(source:string,id:string)=>Ledger;account:(source:string,id:string)=>Account|null};
type Action='exclude'|'restore';
type Input={accountSource:string;accountId:string;recordId:string;recordHash:string;sourceId:string;action:Action;reason:string};
type Preview=Input&{id:string;status:'preview';accountKey:string;account:Account;cashRevision:number;expectedRevision:number;sourceEvent:Ledger['records'][number]['events'][number];createdAt:number;expiresAt:number;contentHash:string};
type Entry=Input&{id:string;accountKey:string;account:Account;cashRevision:number;sourceEvent:Preview['sourceEvent'];revision:number;previousHash:string|null;previewId:string;previewHash:string;confirmedAt:string;requestId:string;requestHash:string;contentHash:string};
type Doc={version:1;accountKey:string;revision:number;entries:Entry[];previews:Record<string,{id:string;requestHash:string}>};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const keyFor=(source:string,id:string)=>hash({source,id});
const docKey=(key:string)=>'portfolio-cashflow-corrections:v1:'+key;
const previewKey=(id:string)=>'portfolio-cashflow-correction-preview:v1:'+id;
const validKey=(s:string)=>typeof s==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(s)&&!['__proto__','constructor','prototype'].includes(s);
const validHash=(s:string)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

/** Append-only annotations; original user-provided records and execution accounts are never edited. */
export class CashflowCorrections {
 constructor(private state:State,private deps:Deps,private now=Date.now){}
 private doc(key:string):Doc {
  if(!this.state.health.ok)throw Error('账单修正存储不可用');const row=this.state.get<Doc>(docKey(key));if(!this.state.health.ok)throw Error('账单修正存储不可用');
  if(!row)return {version:1,accountKey:key,revision:0,entries:[],previews:{}};
  if(row.version!==1||row.accountKey!==key||!Number.isSafeInteger(row.revision)||!Array.isArray(row.entries)||row.entries.length!==row.revision||row.entries.length>10000||!row.previews||typeof row.previews!=='object'||Array.isArray(row.previews)||Object.keys(row.previews).length>20000)throw Error('账单修正目录不可核验');
  const states=new Map<string,boolean>(),requests=new Set<string>();let previousHash:string|null=null;
  for(const [index,entry] of row.entries.entries()){
   if(!entry||entry.accountKey!==key||keyFor(entry.accountSource,entry.accountId)!==key||entry.revision!==index+1||entry.previousHash!==previousHash||!['exclude','restore'].includes(entry.action)||!validKey(entry.requestId)||requests.has(entry.requestId)||!validHash(entry.recordHash)||typeof entry.sourceId!=='string'||!entry.sourceEvent||entry.sourceEvent.sourceId!==entry.sourceId||typeof entry.reason!=='string'||!entry.reason.trim()||entry.reason.length>2000)throw Error('账单修正记录或版本不可核验');
   const {contentHash,id,...payload}=entry;if(!validHash(contentHash)||id!=='cashflow_correction_'+hash(payload)||contentHash!==hash({...payload,id}))throw Error('账单修正记录Hash不可核验');
   const stateKey=JSON.stringify([entry.recordId,entry.sourceId]),excluded=states.get(stateKey)||false;if(entry.action==='exclude'?excluded:!excluded)throw Error('账单修正状态顺序不可核验');
   if(entry.requestHash!==hash({previewId:entry.previewId,hash:entry.previewHash,expectedRevision:index}))throw Error('账单修正幂等记录不可核验');
   states.set(stateKey,entry.action==='exclude');requests.add(entry.requestId);previousHash=contentHash;
  }
  return structuredClone(row);
 }
 private account(source:string,id:string):Account {const value=this.deps.account(source,id);if(!value||!/^portfolio_import_[a-f0-9]{64}$/.test(value.id)||!Number.isSafeInteger(value.number)||value.number<1||!validHash(value.contentHash))throw Error('导入账户版本不可核验');return {id:value.id,number:value.number,contentHash:value.contentHash};}
 private target(input:Input,ledger:Ledger){const record=ledger.records.find(row=>row.id===input.recordId);if(!record||record.contentHash!==input.recordHash)throw Error('账单记录或证据Hash不可核验');const event=record.events.find(row=>row.sourceId===input.sourceId);if(!event)throw Error('账单来源记录不存在');return structuredClone(event);}
 private readPreview(id:string):Preview {if(!/^cashflow_correction_preview_[a-f0-9-]{36}$/.test(id))throw Error('账单修正预览不存在');const row=this.state.get<Preview>(previewKey(id));if(!row||row.id!==id||row.status!=='preview')throw Error('账单修正预览不存在');const {contentHash,...body}=row;if(contentHash!==hash(body))throw Error('账单修正预览Hash不可核验');return structuredClone(row);}
 private excluded(doc:Doc,recordId:string,sourceId:string){const latest=doc.entries.filter(row=>row.recordId===recordId&&row.sourceId===sourceId).at(-1);return latest?.action==='exclude';}
 list(source:string,id:string){
  source=String(source||'').trim();id=String(id||'').trim();if(!source||!id||source.length>120||id.length>120)throw Error('需要明确账户身份');
  const doc=this.doc(keyFor(source,id)),ledger=this.deps.cash(source,id),records=new Map(ledger.records.map(row=>[row.id,row]));
  for(const entry of doc.entries){const record=records.get(entry.recordId),event=record?.events.find(row=>row.sourceId===entry.sourceId);if(!record||record.contentHash!==entry.recordHash||!event||hash(event)!==hash(entry.sourceEvent))throw Error('账单修正引用的原始证据不可核验');}
  return {revision:doc.revision,entries:doc.entries,executionEnabled:false,reason:'只追加账单证据的排除或恢复说明，原始记录和执行账户保持原样。'};
 }
 preview(input:Input,expectedRevision:number,cashRevision:number,requestId:string):Preview {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['accountSource','accountId','recordId','recordHash','sourceId','action','reason'].includes(key))||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!Number.isSafeInteger(cashRevision)||cashRevision<0||!validKey(requestId))throw Error('修正字段、版本或幂等键无效');
  const source=String(input.accountSource||'').trim(),id=String(input.accountId||'').trim(),reason=String(input.reason||'').trim();
  if(!source||source.length>120||!id||id.length>120||typeof input.recordId!=='string'||typeof input.sourceId!=='string'||!input.sourceId||!validHash(input.recordHash)||!['exclude','restore'].includes(input.action)||!reason||reason.length>2000)throw Error('账单修正身份、动作或理由无效');
  const normalized={accountSource:source,accountId:id,recordId:input.recordId,recordHash:input.recordHash,sourceId:input.sourceId,action:input.action,reason},key=keyFor(source,id),requestHash=hash({input:normalized,expectedRevision,cashRevision});
  return this.state.transaction(()=>{
   const doc=this.doc(key),ledger=this.deps.cash(source,id),account=this.account(source,id),event=this.target(normalized,ledger),prior=Object.prototype.hasOwnProperty.call(doc.previews,requestId)?doc.previews[requestId]:null;
   if(prior){if(prior.requestHash!==requestHash)throw Error('修正预览幂等键已用于其他内容');const previous=this.readPreview(prior.id);if(previous.accountKey!==key||hash(previous.sourceEvent)!==hash(event)||previous.recordHash!==normalized.recordHash||previous.expectedRevision!==expectedRevision||previous.cashRevision!==cashRevision||previous.action!==normalized.action||previous.reason!==reason||hash(previous.account)!==hash(account))throw Error('修正预览目录与证据不一致');if(this.now()>previous.expiresAt)throw Error('修正预览已过期');return previous;}
   if(doc.revision!==expectedRevision||ledger.revision!==cashRevision)throw Error('修正或账单版本冲突');
   if(this.excluded(doc,input.recordId,input.sourceId)===(input.action==='exclude'))throw Error(input.action==='exclude'?'该证据已排除，请勿重复排除':'该证据尚未排除，不能恢复');
   if(Object.keys(doc.previews).length>=20000||doc.entries.length>=10000)throw Error('账单修正容量已满');
   const createdAt=this.now(),body={...normalized,id:'cashflow_correction_preview_'+randomUUID(),status:'preview' as const,accountKey:key,account,cashRevision,expectedRevision,sourceEvent:event,createdAt,expiresAt:createdAt+15*60*1000},result={...body,contentHash:hash(body)};
   this.state.set(previewKey(result.id),result);doc.previews[requestId]={id:result.id,requestHash};this.state.set(docKey(key),doc);return structuredClone(result);
  });
 }
 confirm(id:string,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean):Entry {
  if(acknowledge!==true||!validHash(previewHash)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!validKey(requestId))throw Error('修正确认需要明确同意、版本、Hash及幂等键');
  return this.state.transaction(()=>{
   const preview=this.readPreview(id),doc=this.doc(preview.accountKey),requestHash=hash({previewId:id,hash:previewHash,expectedRevision}),old=doc.entries.find(row=>row.requestId===requestId);
   if(old){if(old.requestHash!==requestHash)throw Error('修正确认幂等键已用于其他内容');return structuredClone(old);}
   const {accountSource,accountId,recordId,recordHash,sourceId,action,reason}=preview,previewRequestHash=hash({input:{accountSource,accountId,recordId,recordHash,sourceId,action,reason},expectedRevision:preview.expectedRevision,cashRevision:preview.cashRevision});
   if(!Object.values(doc.previews).some(entry=>entry?.id===id&&entry.requestHash===previewRequestHash))throw Error('账单修正预览目录或内容不一致');
   if(preview.contentHash!==previewHash||preview.expectedRevision!==expectedRevision)throw Error('修正预览Hash或版本不一致');if(this.now()>preview.expiresAt)throw Error('修正预览已过期');
   const ledger=this.deps.cash(preview.accountSource,preview.accountId),account=this.account(preview.accountSource,preview.accountId),event=this.target(preview,ledger);
   if(doc.revision!==expectedRevision||ledger.revision!==preview.cashRevision)throw Error('修正或账单版本冲突');if(hash(account)!==hash(preview.account))throw Error('导入账户版本已变化');if(hash(event)!==hash(preview.sourceEvent))throw Error('账单证据已变化');
   if(this.excluded(doc,preview.recordId,preview.sourceId)===(preview.action==='exclude'))throw Error('账单修正状态已变化');
   const {id:_id,status:_status,expectedRevision:_revision,createdAt:_created,expiresAt:_expires,contentHash:_hash,...saved}=preview;
   const payload={...saved,revision:doc.revision+1,previousHash:doc.entries.at(-1)?.contentHash||null,previewId:id,previewHash,confirmedAt:new Date(this.now()).toISOString(),requestId,requestHash};
   const entryId='cashflow_correction_'+hash(payload),entry={...payload,id:entryId,contentHash:hash({...payload,id:entryId})};doc.entries.push(entry);doc.revision=entry.revision;
   this.state.set(docKey(preview.accountKey),doc);this.state.appendAudit({id:randomUUID(),action:'portfolio-cashflow-correction',detail:JSON.stringify({accountKey:preview.accountKey,correctionId:entry.id,recordId:entry.recordId,sourceId:entry.sourceId,action:entry.action,contentHash:entry.contentHash}),at:entry.confirmedAt});return structuredClone(entry);
  });
 }
}
