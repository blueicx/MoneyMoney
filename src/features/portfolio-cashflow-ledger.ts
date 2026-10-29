import {createHash,randomUUID} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import {decimalSum} from '../utils/decimal-sum';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Kind='deposit'|'withdrawal'|'fee'|'dividend'|'buy'|'sell';
type Event={sourceId:string;kind:Kind;amount:number;currency:string;at:string;market?:string;instrument?:string;quantity?:number;amountBasis?:'gross'|'net'|'unknown'};
type Account={id:string;number:number;contentHash:string};
type Dependencies={account:(source:string,id:string)=>Account|null;resolve:(market:string,instrument:string)=>{id:string}|null};
type Preview={id:string;status:'preview';accountKey:string;accountSource:string;accountId:string;account:Account;sourceName:string;events:Event[];subtotals:Record<string,Partial<Record<Kind,number>>>;subtotalsByBasis?:Record<string,Record<string,string>>;subtotalsOmitted?:Record<string,Partial<Record<Kind,'mixed_basis'|'unknown_basis'|'precision'>>>;expectedRevision:number;createdAt:number;expiresAt:number;contentHash:string;fullCashBalance:null;executionEnabled:false;reason:string};
type RecordRow=Omit<Preview,'status'|'createdAt'|'expiresAt'|'expectedRevision'|'contentHash'>&{status:'confirmed';revision:number;previewId:string;previewHash:string;confirmedAt:string;contentHash:string};
type Document={version:1;accountKey:string;revision:number;records:string[];eventIds:string[];previews:Record<string,{requestHash:string;id:string;previewHash?:string;expiresAt?:number;expired?:boolean}>;confirmations:Record<string,{requestHash:string;id:string}>};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const accountKey=(source:string,id:string)=>digest({source,id});
const docKey=(key:string)=>'portfolio-cashflow-ledger:v1:'+key;
const previewKey=(id:string)=>'portfolio-cashflow-preview:v1:'+id;
const recordKey=(id:string)=>'portfolio-cashflow-record:v1:'+id;
const validKey=(key:string)=>typeof key==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(key)&&!['__proto__','constructor','prototype'].includes(key);
const allowedKinds:Kind[]=['deposit','withdrawal','fee','dividend','buy','sell'];
const reason='仅记录用户提供的账单证据及各币种分类小计，不代表完整现金余额、实际成交、收益或已完成对账；没有修改执行账户。';
export const legacySubtotalReason='历史记录未保存按金额口径分类的小计，小计口径未知；请以原始逐条记录为准。';

/** Versioned user-supplied evidence only. Never applies a cash flow or an order to a paper account. */
export class CashflowLedger {
 constructor(private state:State,private deps:Dependencies,private now=Date.now){}
 private doc(key:string):Document {
  if(!this.state.health.ok)throw Error('现金流证据存储不可用');
  const row=this.state.get<Document>(docKey(key));
  if(!this.state.health.ok)throw Error('现金流证据存储不可用');
  if(!row)return {version:1,accountKey:key,revision:0,records:[],eventIds:[],previews:{},confirmations:{}};
  if(row.version!==1||row.accountKey!==key||!Number.isSafeInteger(row.revision)||row.revision<0||!Array.isArray(row.records)||row.records.length!==row.revision||row.records.length>10000||!Array.isArray(row.eventIds)||row.eventIds.length>10000||!row.previews||typeof row.previews!=='object'||Array.isArray(row.previews)||Object.keys(row.previews).length>20000||!row.confirmations||typeof row.confirmations!=='object'||Array.isArray(row.confirmations))throw Error('现金流证据目录无法核验');
  const recordMap=new Map<string,RecordRow>(),eventIds:string[]=[];
  for(const [index,id] of row.records.entries()){
   if(typeof id!=='string'||recordMap.has(id))throw Error('现金流记录目录无法核验');
   const record=this.readRecord(id);
   if(record.accountKey!==key||typeof record.accountSource!=='string'||typeof record.accountId!=='string'||accountKey(record.accountSource,record.accountId)!==key||record.revision!==index+1||!Array.isArray(record.events)||record.events.length<1||record.events.length>500)throw Error('现金流记录账户或版本不一致');
   for(const event of record.events){if(!event||typeof event.sourceId!=='string'||!event.sourceId||event.sourceId.length>120||event.sourceId!==event.sourceId.trim())throw Error('现金流记录索引无法核验');eventIds.push(event.sourceId);}
   recordMap.set(id,record);
  }
  if(new Set(eventIds).size!==eventIds.length||JSON.stringify(eventIds)!==JSON.stringify(row.eventIds))throw Error('现金流记录索引不一致');
  const confirmations=Object.entries(row.confirmations),confirmedIds=new Set<string>();
  if(confirmations.length!==recordMap.size)throw Error('现金流确认索引不一致');
  for(const [requestId,entry] of confirmations){
   const record=entry&&recordMap.get(entry.id);
   if(!validKey(requestId)||!record||confirmedIds.has(entry.id)||entry.requestHash!==digest({previewId:record.previewId,hash:record.previewHash,expectedRevision:record.revision-1}))throw Error('现金流确认索引不一致');
   confirmedIds.add(entry.id);
  }
  return structuredClone(row);
 }
 private account(source:string,id:string):Account {
  const account=this.deps.account(source,id);
  if(!account||!/^portfolio_import_[a-f0-9]{64}$/.test(account.id)||!Number.isSafeInteger(account.number)||account.number<1||!/^[a-f0-9]{64}$/.test(account.contentHash))throw Error('已确认的导入账户版本不可核验');
  return {id:account.id,number:account.number,contentHash:account.contentHash};
 }
 private readPreview(id:string):Preview {
  if(!/^cashflow_preview_[a-f0-9-]{36}$/.test(id))throw Error('预览不存在');
  const row=this.state.get<Preview|{id:string;status:'expired'}>(previewKey(id));if(row?.id===id&&row.status==='expired')throw Error('预览已过期，请使用新的请求重新预览');
  if(!row||row.id!==id||row.status!=='preview')throw Error('预览不存在');
  const {contentHash,...payload}=row;if(contentHash!==digest(payload))throw Error('现金流预览内容Hash不一致');return structuredClone(row);
 }
 private readRecord(id:string):RecordRow {
  if(!/^cashflow_record_[a-f0-9-]{36}$/.test(id))throw Error('现金流记录不存在');
  const row=this.state.get<RecordRow>(recordKey(id));if(!row||row.id!==id||row.status!=='confirmed')throw Error('现金流记录不存在');
  const {contentHash,...payload}=row;if(contentHash!==digest(payload))throw Error('现金流记录Hash不一致');return structuredClone(row);
 }
 private reclaimPreviews(doc:Document):number {
  const confirmed=new Set(doc.records.map(id=>this.readRecord(id).previewId));let active=0;
  for(const [requestId,entry] of Object.entries(doc.previews)){
   if(!validKey(requestId)||!entry||!/^[a-f0-9]{64}$/.test(entry.requestHash)||typeof entry.id!=='string'||!/^cashflow_preview_[a-f0-9-]{36}$/.test(entry.id)||entry.previewHash!==undefined&&!/^[a-f0-9]{64}$/.test(entry.previewHash)||entry.expired!==undefined&&typeof entry.expired!=='boolean')throw Error('现金流预览目录无法核验');
   if(confirmed.has(entry.id)||entry.expired)continue;
   const preview=this.readPreview(entry.id);if(preview.accountKey!==doc.accountKey||entry.expiresAt!==undefined&&entry.expiresAt!==preview.expiresAt||entry.previewHash!==undefined&&entry.previewHash!==preview.contentHash)throw Error('现金流预览索引与内容或账户不一致');
   if(this.now()>preview.expiresAt){this.state.set(previewKey(entry.id),{id:entry.id,status:'expired'});entry.expired=true;entry.expiresAt=preview.expiresAt;}
   else if(entry.previewHash)active++;
  }
  return active;
 }
 list(source:string,id:string){
  const normalizedSource=String(source||'').trim(),normalizedId=String(id||'').trim();if(!normalizedSource||!normalizedId)throw Error('需要明确账户身份');
  const key=accountKey(normalizedSource,normalizedId),doc=this.doc(key),records=doc.records.map(recordId=>this.readRecord(recordId));
  if(records.some((row,index)=>row.accountKey!==key||row.accountSource!==normalizedSource||row.accountId!==normalizedId||row.revision!==index+1))throw Error('现金流记录账户或版本不一致');
  const subtotalWarnings=records.filter(row=>!row.subtotalsByBasis).map(row=>({recordId:row.id,status:'unknown' as const,reason:legacySubtotalReason}));
  return {revision:doc.revision,records,subtotalWarnings,fullCashBalance:null,executionEnabled:false,reason};
 }
 preview(input:any,expectedRevision:number,requestId:string):Preview {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['accountSource','accountId','accountVersionId','sourceName','events'].includes(key)))throw Error('现金流预览字段无效');
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!validKey(requestId))throw Error('预览版本或幂等键无效');
  const source=String(input.accountSource||'').trim(),id=String(input.accountId||'').trim(),sourceName=String(input.sourceName||'').trim();
  if(!source||source.length>120||!id||id.length>120||!sourceName||sourceName.length>200||!Array.isArray(input.events)||input.events.length<1||input.events.length>500)throw Error('账户、来源或记录数量无效');
  const key=accountKey(source,id),requestHash=digest({input,expectedRevision}),account=this.account(source,id);
  if(input.accountVersionId!==account.id)throw Error('导入账户版本已变化');
  const seen=new Set<string>();
  const events:Event[]=input.events.map((item:any)=>{
   if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(field=>!['sourceId','kind','amount','currency','at','market','instrument','quantity','amountBasis'].includes(field)))throw Error('现金流记录字段无效');
   const sourceId=typeof item.sourceId==='string'?item.sourceId.trim():'',kind=item.kind as Kind,currency=typeof item.currency==='string'?item.currency.trim().toUpperCase():'';
   if(!sourceId||sourceId.length>120||seen.has(sourceId))throw Error('来源记录 ID 无效或重复');seen.add(sourceId);
   const at=parseEvidenceTimestamp(item.at);if(!Number.isFinite(at)||at>this.now())throw Error('现金流时间无效、缺少时区或位于未来');
   if(!allowedKinds.includes(kind)||!/^[A-Z]{3,8}$/.test(currency)||typeof item.amount!=='number'||!Number.isFinite(item.amount)||item.amount<=0||item.amount>1e15)throw Error('类型、币种或金额无效');
   const needsInstrument=['buy','sell','dividend'].includes(kind),isTrade=kind==='buy'||kind==='sell';let instrument:string|undefined,market:string|undefined;
   if(needsInstrument){market=String(item.market||'');if(!['stocks','options','crypto','prediction'].includes(market)||typeof item.instrument!=='string'||!item.instrument.trim())throw Error('市场或标的身份无效');instrument=this.deps.resolve(market,item.instrument)?.id;if(!instrument)throw Error('标的身份未登记');}
   else if(item.market!==undefined||item.instrument!==undefined)throw Error('该记录不接受标的身份');
   if(isTrade&&(!(typeof item.quantity==='number'&&Number.isFinite(item.quantity)&&item.quantity>0&&item.quantity<=1e12)||!['gross','net','unknown'].includes(item.amountBasis)))throw Error('交易数量或金额口径无效');
   if(!isTrade&&(item.quantity!==undefined||item.amountBasis!==undefined))throw Error('非交易记录不接受数量或金额口径');
   return {sourceId,kind,amount:item.amount,currency,at:new Date(at).toISOString(),...(needsInstrument?{market,instrument}:{}),...(isTrade?{quantity:item.quantity,amountBasis:item.amountBasis}:{})};
  });
  const grouped:Record<string,Record<string,number[]>>={};
  for(const event of events){const category=event.kind==='buy'||event.kind==='sell'?`${event.kind}:${event.amountBasis}`:event.kind;(grouped[event.currency]||={})[category]||=[];grouped[event.currency][category].push(event.amount);}
  const subtotals:Preview['subtotals']={},subtotalsByBasis:NonNullable<Preview['subtotalsByBasis']>={},subtotalsOmitted:NonNullable<Preview['subtotalsOmitted']>={};
  for(const [currency,categories] of Object.entries(grouped)){
   subtotals[currency]={};subtotalsByBasis[currency]={};
   for(const [category,amounts] of Object.entries(categories))subtotalsByBasis[currency][category]=decimalSum(amounts.map(value=>({value,sign:1})));
   for(const kind of allowedKinds){
    const keys=Object.keys(categories).filter(category=>category===kind||category.startsWith(kind+':'));if(!keys.length)continue;
    const omitted=keys.length>1?'mixed_basis':keys[0].endsWith(':unknown')?'unknown_basis':null;
    if(omitted){(subtotalsOmitted[currency]||={})[kind]=omitted;continue;}
    const exact=subtotalsByBasis[currency][keys[0]],numeric=Number(exact);
    if(!Number.isFinite(numeric)||decimalSum([{value:numeric,sign:1}])!==exact){(subtotalsOmitted[currency]||={})[kind]='precision';continue;}
    subtotals[currency][kind]=numeric;
   }
  }
  return this.state.transaction(()=>{
   const doc=this.doc(key),existing=Object.prototype.hasOwnProperty.call(doc.previews,requestId)?doc.previews[requestId]:null;
   if(existing){if(existing.requestHash!==requestHash)throw Error('预览幂等键已用于其他内容');if(existing.expired)throw Error('预览已过期，请使用新的请求重新预览');const prior=this.readPreview(existing.id);
    if(existing.previewHash!==undefined&&existing.previewHash!==prior.contentHash)throw Error('现金流预览索引与内容Hash不一致');
    if(!existing.previewHash){const confirmed=doc.records.map(id=>this.readRecord(id)).find(record=>record.previewId===existing.id);if(!confirmed)throw Error('旧预览缺少独立索引Hash，请使用新的请求重新预览');if(confirmed.previewHash!==prior.contentHash)throw Error('现金流预览与已确认记录的Hash不一致');}
    if(prior.accountKey!==key||prior.accountSource!==source||prior.accountId!==id||prior.expectedRevision!==expectedRevision||prior.sourceName!==sourceName||JSON.stringify(prior.account)!==JSON.stringify(account)||JSON.stringify(prior.events)!==JSON.stringify(events))throw Error('预览目录与账户或内容不一致');
    if(this.now()>prior.expiresAt)throw Error('预览已过期，请使用新的请求重新预览');return prior;}
   if(doc.revision!==expectedRevision)throw Error('现金流证据版本冲突');if(doc.eventIds.some(value=>seen.has(value)))throw Error('来源记录 ID 已存在，不能重复导入');
   const activePreviews=this.reclaimPreviews(doc);
   if(activePreviews>=100||Object.keys(doc.previews).length>=20000||doc.records.length>=10000||doc.eventIds.length+events.length>10000)throw Error('现金流证据容量已满');
   const createdAt=this.now(),base={id:'cashflow_preview_'+randomUUID(),status:'preview' as const,accountKey:key,accountSource:source,accountId:id,account,sourceName,events,subtotals,subtotalsByBasis,subtotalsOmitted,expectedRevision,createdAt,expiresAt:createdAt+15*60*1000,fullCashBalance:null,executionEnabled:false as const,reason};
   const result={...base,contentHash:digest(base)};this.state.set(previewKey(result.id),result);doc.previews[requestId]={requestHash,id:result.id,previewHash:result.contentHash,expiresAt:result.expiresAt};this.state.set(docKey(key),doc);return structuredClone(result);
  });
 }
 confirm(previewId:string,hash:string,expectedRevision:number,requestId:string,acknowledge:boolean):RecordRow {
  if(acknowledge!==true||!validKey(requestId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!/^[a-f0-9]{64}$/.test(hash))throw Error('确认需要明确同意、版本、Hash及幂等键');
  return this.state.transaction(()=>{
   const preview=this.readPreview(previewId),doc=this.doc(preview.accountKey),requestHash=digest({previewId,hash,expectedRevision}),prior=Object.prototype.hasOwnProperty.call(doc.confirmations,requestId)?doc.confirmations[requestId]:null;
   if(prior){if(prior.requestHash!==requestHash)throw Error('确认幂等键已用于其他内容');return this.readRecord(prior.id);}
   const indexed=Object.values(doc.previews).filter(entry=>entry?.id===previewId);
   if(indexed.length!==1||!indexed[0].previewHash)throw Error('预览缺少独立索引Hash，请使用新的请求重新预览');
   if(indexed[0].previewHash!==preview.contentHash)throw Error('现金流预览索引与内容Hash不一致');
   if(preview.contentHash!==hash||preview.expectedRevision!==expectedRevision)throw Error('预览Hash或版本不一致');
   if(this.now()>preview.expiresAt)throw Error('预览已过期，请重新预览');if(doc.revision!==expectedRevision)throw Error('现金流证据版本冲突');
   const account=this.account(preview.accountSource,preview.accountId);if(account.id!==preview.account.id||account.contentHash!==preview.account.contentHash||account.number!==preview.account.number)throw Error('导入账户版本已变化');
   if(doc.eventIds.some(value=>preview.events.some(event=>event.sourceId===value)))throw Error('来源记录 ID 已存在，不能重复导入');
   if(doc.records.length>=10000||doc.eventIds.length+preview.events.length>10000)throw Error('现金流证据容量已满');
   const {id:_id,status:_status,expectedRevision:_revision,createdAt:_created,expiresAt:_expires,contentHash:_hash,...saved}=preview;
   const payload={...saved,id:'cashflow_record_'+randomUUID(),status:'confirmed' as const,revision:doc.revision+1,previewId:preview.id,previewHash:preview.contentHash,confirmedAt:new Date(this.now()).toISOString()};
   const result={...payload,contentHash:digest(payload)};this.state.set(recordKey(result.id),result);doc.revision=result.revision;doc.records.push(result.id);doc.eventIds.push(...preview.events.map(row=>row.sourceId));doc.confirmations[requestId]={requestHash,id:result.id};this.state.set(docKey(preview.accountKey),doc);
   this.state.appendAudit({id:randomUUID(),action:'portfolio-cashflow-confirm',detail:JSON.stringify({accountKey:preview.accountKey,recordId:result.id,revision:result.revision,contentHash:result.contentHash}),at:result.confirmedAt});return structuredClone(result);
  });
 }
}
