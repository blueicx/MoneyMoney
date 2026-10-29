import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import {parseEvidenceTimestamp} from '../utils/evidence-time';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Account={id:string;number:number;contentHash:string};
type Basis='unknown'|'total'|'available'|'settled';
type Input={accountSource:string;accountId:string;accountVersionId:string;sourceName:string;sourceId:string;currency:string;balanceBasis?:Basis;amount:string;observedAt:string};
type Preview={version:1;accountKey:string;accountSource:string;accountId:string;account:Account;sourceName:string;sourceId:string;currency:string;balanceBasis:Basis;amount:string;originalAmount:string;observedAt:string;sourceObservedAt:string;expectedRevision:number;evidenceStatus:'user_provided';executionEnabled:false;reason:string;contentHash:string};
type RecordRow={version:1;accountKey:string;revision:number;previousHash:string|null;input:Input;preview:Preview;previewHash:string;previewTokenHash:string;previewExpiresAt:number;requestId:string;requestHash:string;confirmedAt:string;id:string;contentHash:string};
type Document={version:1;accountKey:string;revision:number;records:RecordRow[]};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stableHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item)).digest('hex');
const validHash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validKey=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
const identity=(source:unknown,id:unknown)=>{if(typeof source!=='string'||typeof id!=='string'||!source.trim()||!id.trim()||source.length>120||id.length>120)throw Error('需要明确账户身份');const normalizedSource=source.trim(),normalizedId=id.trim();return {source:normalizedSource,id:normalizedId,key:hash({source:normalizedSource,id:normalizedId})};};
const docKey=(key:string)=>'portfolio-balance-observations:v1:'+key;
const reason='仅保存用户提供的余额观察，不证明账户余额、账单完整性或真实交易；不修改执行账户。';

/** Keep the user's exact decimal text without converting it to a floating-point number. */
function normalizeAmount(value:unknown):string {
 if(typeof value!=='string'||value.length>80)throw Error('余额金额必须是十进制文本');
 const parts=/^(-?)(\d{1,18})(?:\.(\d{1,18}))?$/.exec(value.trim());if(!parts)throw Error('余额金额必须是最多18位整数和18位小数的十进制文本');
 const whole=parts[2].replace(/^0+(?=\d)/,''),fraction=(parts[3]||'').replace(/0+$/,''),zero=whole==='0'&&!fraction;
 return (parts[1]&&!zero?'-':'')+whole+(fraction?'.'+fraction:'');
}

/** User-supplied balance observations are independent evidence, never ledger executions. */
export class BalanceObservations {
 private previewSecret=randomBytes(32);
 constructor(private state:State,private deps:{account:(source:string,id:string)=>Account|null},private now=Date.now){}
 private doc(key:string):Document {
  if(!this.state.health.ok)throw Error('余额证据存储不可用');const row=this.state.get<Document>(docKey(key));if(!this.state.health.ok)throw Error('余额证据存储不可用');
  if(!row)return {version:1,accountKey:key,revision:0,records:[]};
  if(row.version!==1||row.accountKey!==key||!Number.isSafeInteger(row.revision)||row.revision<0||!Array.isArray(row.records)||row.records.length!==row.revision||row.records.length>1000)throw Error('余额证据目录不可核验');
  const requests=new Set<string>();let previousHash:string|null=null;
  for(const [index,record] of row.records.entries()){
   if(!record||record.version!==1||record.accountKey!==key||record.revision!==index+1||record.previousHash!==previousHash||!record.input||identity(record.input.accountSource,record.input.accountId).key!==key||!record.preview||record.preview.accountKey!==key||record.preview.expectedRevision!==index||record.preview.contentHash!==record.previewHash||!validHash(record.previewHash)||!validHash(record.previewTokenHash)||!Number.isSafeInteger(record.previewExpiresAt)||!validKey(record.requestId)||requests.has(record.requestId))throw Error('余额证据记录或版本不可核验');
   const {contentHash:previewHash,...previewBody}=record.preview,{contentHash,id,...payload}=record;
   if(hash(previewBody)!==previewHash||id!=='balance_observation_'+hash(payload)||contentHash!==hash({...payload,id})||record.requestHash!==stableHash({input:record.input,previewHash:record.previewHash,expectedRevision:index,tokenHash:record.previewTokenHash,expiresAt:record.previewExpiresAt}))throw Error('余额证据记录或预览Hash不可核验');
   requests.add(record.requestId);previousHash=contentHash;
  }
  return structuredClone(row);
 }
 private previewInTransaction(input:Input,expectedRevision:number):Preview {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['accountSource','accountId','accountVersionId','sourceName','sourceId','currency','balanceBasis','amount','observedAt'].includes(key))||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw Error('余额预览字段或版本无效');
  const {source,id,key}=identity(input.accountSource,input.accountId),doc=this.doc(key);if(doc.revision!==expectedRevision)throw Error('余额证据版本冲突');
  const account=this.deps.account(source,id);if(!account||!/^portfolio_import_[a-f0-9]{64}$/.test(account.id)||!Number.isSafeInteger(account.number)||account.number<1||!validHash(account.contentHash))throw Error('导入账户版本不可核验');if(input.accountVersionId!==account.id)throw Error('导入账户版本已变化');
  const sourceName=typeof input.sourceName==='string'?input.sourceName.trim():'',sourceId=typeof input.sourceId==='string'?input.sourceId.trim():'',currency=typeof input.currency==='string'?input.currency.trim().toUpperCase():'';
  if(!sourceName||sourceName.length>200||!sourceId||sourceId.length>120)throw Error('余额证据来源或来源记录无效');if(!/^[A-Z]{3,8}$/.test(currency))throw Error('余额币种无效');const balanceBasis=input.balanceBasis===undefined?'unknown':input.balanceBasis;if(!['unknown','total','available','settled'].includes(balanceBasis))throw Error('余额口径无效');
  const amount=normalizeAmount(input.amount),observedAt=parseEvidenceTimestamp(input.observedAt);if(!Number.isFinite(observedAt)||observedAt>this.now())throw Error('余额观察时间无效、缺少时区或位于未来');
  const body={version:1 as const,accountKey:key,accountSource:source,accountId:id,account:{id:account.id,number:account.number,contentHash:account.contentHash},sourceName,sourceId,currency,balanceBasis,amount,originalAmount:input.amount,observedAt:new Date(observedAt).toISOString(),sourceObservedAt:input.observedAt,expectedRevision,evidenceStatus:'user_provided' as const,executionEnabled:false as const,reason};
  return {...body,contentHash:hash(body)};
 }
 private sign(key:string,previewHash:string,expectedRevision:number,expiresAt:number){return createHmac('sha256',this.previewSecret).update(JSON.stringify({key,previewHash,expectedRevision,expiresAt})).digest('hex');}
 preview(input:Input,expectedRevision:number){return this.state.transaction(()=>{const result=this.previewInTransaction(input,expectedRevision),expiresAt=this.now()+15*60*1000;return {...result,expiresAt,confirmationToken:this.sign(result.accountKey,result.contentHash,expectedRevision,expiresAt)};});}
 list(source:string,id:string){const accountIdentity=identity(source,id);return this.state.transaction(()=>{const doc=this.doc(accountIdentity.key);let current:Account|null=null;try{current=this.deps.account(accountIdentity.source,accountIdentity.id);}catch{}
  const verified=current&&/^portfolio_import_[a-f0-9]{64}$/.test(current.id)&&Number.isSafeInteger(current.number)&&current.number>0&&validHash(current.contentHash)?current:null;
  const records=doc.records.map(record=>({...record,accountStatus:!verified?'unknown':verified.id===record.preview.account.id&&verified.number===record.preview.account.number&&verified.contentHash===record.preview.account.contentHash?'current':'needs_review'}));
  return {revision:doc.revision,records,executionEnabled:false,reason};});}
 confirm(input:Input,previewHash:string,expectedRevision:number,requestId:string,acknowledge:boolean,confirmationToken:string,expiresAt:number):RecordRow {
  if(!input||typeof input!=='object'||Array.isArray(input)||acknowledge!==true||!validHash(previewHash)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!validKey(requestId))throw Error('余额确认需要明确同意、版本、预览Hash和幂等键');
  if(!validHash(confirmationToken)||!Number.isSafeInteger(expiresAt))throw Error('余额预览凭据无效，请重新预览');
  const {key}=identity(input.accountSource,input.accountId);if(Buffer.byteLength(JSON.stringify(input),'utf8')>16*1024)throw Error('余额输入超过容量');const tokenHash=hash(confirmationToken),requestHash=stableHash({input,previewHash,expectedRevision,tokenHash,expiresAt});
  return this.state.transaction(()=>{
   const doc=this.doc(key),prior=doc.records.find(record=>record.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('余额确认幂等键已用于其他内容');return structuredClone(prior);}
   if(doc.revision!==expectedRevision)throw Error('余额证据版本冲突');if(doc.records.length>=1000)throw Error('余额证据容量已满');
   const expectedToken=this.sign(key,previewHash,expectedRevision,expiresAt);if(!timingSafeEqual(Buffer.from(confirmationToken,'hex'),Buffer.from(expectedToken,'hex')))throw Error('余额预览凭据无效，请重新预览');if(this.now()>expiresAt)throw Error('余额预览已过期，请重新预览');
   const preview=this.previewInTransaction(input,expectedRevision);if(preview.contentHash!==previewHash)throw Error('余额预览Hash已变化，请重新预览');
   const confirmedAt=new Date(this.now()).toISOString(),payload={version:1 as const,accountKey:key,revision:doc.revision+1,previousHash:doc.records.at(-1)?.contentHash||null,input:structuredClone(input),preview,previewHash,previewTokenHash:tokenHash,previewExpiresAt:expiresAt,requestId,requestHash,confirmedAt};
   const id='balance_observation_'+hash(payload),record={...payload,id,contentHash:hash({...payload,id})};doc.records.push(record);doc.revision=record.revision;this.state.set(docKey(key),doc);
   this.state.appendAudit({id:randomUUID(),action:'portfolio-balance-observation',detail:JSON.stringify({accountKey:key,recordId:id,revision:record.revision,previewHash,contentHash:record.contentHash}),at:confirmedAt});return structuredClone(record);
  });
 }
}
