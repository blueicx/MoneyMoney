import {createHash,randomUUID} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {LotPreviewInput,previewPortfolioLots} from './portfolio-lot-preview';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Preview=ReturnType<typeof previewPortfolioLots>;
type Snapshot=Omit<Preview,'candidates'>;
type RecordRow={version:1;accountKey:string;revision:number;previousHash:string|null;input:LotPreviewInput;previewHash:string;preview:Snapshot;candidateListSaved:false;requestId:string;requestHash:string;confirmedAt:string;id:string;contentHash:string};
type Document={version:1;accountKey:string;revision:number;records:string[];requests:Record<string,{id:string;requestHash:string}>};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stableHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)).digest('hex');
const validHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
const accountKey=(source:string,id:string)=>hash({source,id});
const docKey=(key:string)=>'portfolio-lot-store:v1:'+key;
const recordKey=(id:string)=>'portfolio-lot-record:v1:'+id;
const identity=(source:unknown,id:unknown)=>{if(typeof source!=='string'||typeof id!=='string'||!source.trim()||!id.trim()||source!==source.trim()||id!==id.trim()||source.length>120||id.length>120)throw Error('需要明确账户身份');return {source,id,key:accountKey(source,id)};};

/** Confirmed user assumptions are append-only research evidence, never simulated executions. */
export class PortfolioLotStore {
 constructor(private state:State,private preview:(input:LotPreviewInput)=>Preview,private now=Date.now){}
 private readRecord(id:string):RecordRow {
  if(!/^portfolio_lot_[a-f0-9]{64}$/.test(id))throw Error('批次记录不存在');const row=this.state.get<RecordRow>(recordKey(id));
  if(!row||row.id!==id||row.version!==1||row.candidateListSaved!==false||!row.input||!row.preview||!validHash(row.previewHash)||row.preview.contentHash!==row.previewHash||!validHash(row.preview.candidateHash))throw Error('批次记录无法核验');
  const {contentHash,id:recordId,...payload}=row,{contentHash:previewHash,...previewPayload}=row.preview;
  if(recordId!=='portfolio_lot_'+hash(payload)||contentHash!==hash({...payload,id:recordId})||hash(previewPayload)!==previewHash)throw Error('批次记录或预览Hash不可核验');
  return structuredClone(row);
 }
 private doc(key:string):{doc:Document;records:RecordRow[]} {
  if(!this.state.health.ok)throw Error('批次记录存储不可用');const row=this.state.get<Document>(docKey(key));if(!this.state.health.ok)throw Error('批次记录存储不可用');
  if(!row)return {doc:{version:1,accountKey:key,revision:0,records:[],requests:{}},records:[]};
  if(row.version!==1||row.accountKey!==key||!Number.isSafeInteger(row.revision)||row.revision<0||!Array.isArray(row.records)||row.records.length!==row.revision||row.records.length>1000||!row.requests||typeof row.requests!=='object'||Array.isArray(row.requests)||Object.keys(row.requests).length!==row.records.length)throw Error('批次记录目录不可核验');
  const ids=new Set<string>(),requests=new Set<string>(),records:RecordRow[]=[];let previousHash:string|null=null;
  for(const [index,id] of row.records.entries()){
   if(typeof id!=='string'||ids.has(id))throw Error('批次记录目录重复');const record=this.readRecord(id),entry=Object.prototype.hasOwnProperty.call(row.requests,record.requestId)?row.requests[record.requestId]:null;
   if(record.accountKey!==key||identity(record.input.accountSource,record.input.accountId).key!==key||record.revision!==index+1||record.previousHash!==previousHash||!validKey(record.requestId)||requests.has(record.requestId)||record.requestHash!==stableHash({input:record.input,previewHash:record.previewHash,expectedRevision:index})||!entry||entry.id!==id||entry.requestHash!==record.requestHash)throw Error('批次记录、版本或幂等索引不可核验');
   ids.add(id);requests.add(record.requestId);records.push(record);previousHash=record.contentHash;
  }
  return {doc:structuredClone(row),records};
 }
 list(source:string,id:string){
  const {key}=identity(source,id);return this.state.transaction(()=>{const {doc,records}=this.doc(key);
   return {revision:doc.revision,records:records.map(row=>({id:row.id,revision:row.revision,confirmedAt:row.confirmedAt,market:row.preview.market,instrument:row.preview.instrument,currency:row.preview.currency,observedAt:row.preview.observation.asOf,status:row.preview.status,selectedCount:row.preview.selectedLots.length,previewHash:row.previewHash,contentHash:row.contentHash})),executionEnabled:false,reason:'仅保存用户确认的批次假设与证据，不修改模拟执行账户。'};});
 }
 get(source:string,id:string,recordId:string){
  const {key}=identity(source,id);return this.state.transaction(()=>{const {records}=this.doc(key),record=records.find(row=>row.id===recordId);if(!record)throw Error('批次记录不存在');
   let evidenceStatus:'current'|'needs_review'='needs_review';try{if(this.preview(record.input).contentHash===record.previewHash)evidenceStatus='current';}catch{}
   return {record,evidenceStatus,evidenceReason:evidenceStatus==='current'?'已保存证据与当前对照一致。':'关联证据已变化或无法核验，请重新对照并复查；历史记录保留。',executionEnabled:false};});
 }
 confirm(input:LotPreviewInput,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean):RecordRow {
  if(!input||typeof input!=='object'||Array.isArray(input)||acknowledge!==true||!validHash(previewHash)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!validKey(requestId))throw Error('批次确认需要明确同意、版本、预览Hash和幂等键');
  const {key}=identity(input.accountSource,input.accountId);if(Buffer.byteLength(JSON.stringify(input),'utf8')>128*1024)throw Error('批次输入超过容量');
  const requestHash=stableHash({input,previewHash,expectedRevision});
  return this.state.transaction(()=>{
   const {doc,records}=this.doc(key),prior=Object.prototype.hasOwnProperty.call(doc.requests,requestId)?doc.requests[requestId]:null;
   if(prior){if(prior.requestHash!==requestHash)throw Error('批次确认幂等键已用于其他内容');return structuredClone(records.find(row=>row.id===prior.id)!);}
   if(doc.revision!==expectedRevision)throw Error('批次记录版本冲突');if(doc.records.length>=1000)throw Error('批次记录容量已满');
   const result=this.preview(input);if(result.contentHash!==previewHash)throw Error('批次预览Hash已变化，请重新预览');if(!result.selectedLots.length)throw Error('请先选择批次证据');
   const {candidates:_candidates,...snapshot}=result,confirmedAt=new Date(this.now()).toISOString();
   const payload={version:1 as const,accountKey:key,revision:doc.revision+1,previousHash:records.at(-1)?.contentHash||null,input:structuredClone(input),previewHash,preview:snapshot,candidateListSaved:false as const,requestId,requestHash,confirmedAt};
   const recordId='portfolio_lot_'+hash(payload),record={...payload,id:recordId,contentHash:hash({...payload,id:recordId})};this.state.set(recordKey(recordId),record);doc.revision=record.revision;doc.records.push(recordId);doc.requests[requestId]={id:recordId,requestHash};this.state.set(docKey(key),doc);
   this.state.appendAudit({id:randomUUID(),action:'portfolio-lot-confirm',detail:JSON.stringify({accountKey:key,recordId,revision:record.revision,previewHash,contentHash:record.contentHash}),at:confirmedAt});return structuredClone(record);
  });
 }
}
