import {createHash} from 'node:crypto';
import {previewOptionRoll} from './option-roll-preview';
import {verifyEvidenceSnapshotHash, type EvidenceSnapshot} from './decision-intelligence';
import type {CorporateAction} from '../storage/data-lake';
import {createEvidenceRef} from './evidence-contract';

export type OptionSpecificationRef={id:string;hash:string};
export type OptionLifecycleInput={roll:Parameters<typeof previewOptionRoll>[0];specifications:OptionSpecificationRef[]};
type ArchivedAction={action:CorporateAction;recordedAt:string;contentHash:string};
export type OptionLifecycleDependencies=Parameters<typeof previewOptionRoll>[1]&{
 evidence:(id:string)=>EvidenceSnapshot|null;
 corporateActions:(input:{market:'stocks';instrument:string;asOf:string})=>{records:ArchivedAction[];coverage:'partial';reason:string};
};
const fields=['exerciseStyle','settlementStyle','currency','multiplier','deliverables','cutoffAt'] as const;
type SpecField=typeof fields[number];
type Value=string|number|null;
const stable=(v:any):string=>Array.isArray(v)?`[${v.map(stable).join(',')}]`:v&&typeof v==='object'?`{${Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>`${JSON.stringify(k)}:${stable(x)}`).join(',')}}`:JSON.stringify(v);
const hash=(v:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(v)))).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const utc=(v:unknown)=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))return NaN;const t=Date.parse(v);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===v.slice(0,19)?t:NaN;};
function fieldValue(field:SpecField,value:unknown):Value {
 if(field==='exerciseStyle')return ['american','european','bermudan'].includes(String(value))?String(value):null;
 if(field==='settlementStyle')return ['physical','cash'].includes(String(value))?String(value):null;
 if(field==='currency')return typeof value==='string'&&/^[A-Z]{3,8}$/.test(value)?value:null;
 if(field==='multiplier')return typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value<=100000?value:null;
 if(field==='deliverables')return typeof value==='string'&&value.trim()&&value.length<=2000?value.trim():null;
 return Number.isFinite(utc(value))?String(value):null;
}

function readActionVersions(deps:OptionLifecycleDependencies,asset:string,asOf:string,startDay:string,endDay:string){
 const archive=deps.corporateActions({market:'stocks',instrument:asset,asOf}),cutoff=utc(asOf);
 if(!Number.isFinite(cutoff)||!archive||archive.coverage!=='partial'||!Array.isArray(archive.records)||archive.records.length>1000)throw Error('公司行动版本覆盖或读取预算不可核验');
 const seen=new Set<string>();
 return archive.records.flatMap(record=>{
  const action=record?.action,recorded=utc(record?.recordedAt),effective=utc(action?.effectiveAt);
  if(!action||!validHash(record.contentHash)||hash({version:1,recordedAt:record.recordedAt,action})!==record.contentHash||action.market!=='stocks'||action.instrument!==asset||!Number.isFinite(recorded)||recorded>cutoff||!Number.isFinite(effective)||seen.has(action.id))throw Error('公司行动版本 Hash、身份或时点不可核验');
  seen.add(action.id);
  for(const value of [action.publishedAt,action.observedAt])if(value!==undefined&&(!Number.isFinite(utc(value))||utc(value)>cutoff))throw Error('公司行动来源时间晚于选择时点或无效');
  if(action.effectiveAt.slice(0,10)<startDay||action.effectiveAt.slice(0,10)>endDay)return [];
  const evidenceRef=createEvidenceRef({market:'stocks',instrument:`stock:us:${asset}`,kind:'corporate-action-version',source:action.source,publishedAt:action.publishedAt??null,observedAt:action.observedAt??null,fetchedAt:null,contentHash:record.contentHash,coverage:'partial',unknownReason:'来源抓取时间未保存；本地归档时间不能代替来源抓取时间，来源真实性及完整覆盖未核验。'});
  return [{action:structuredClone(action),recordedAt:record.recordedAt,contentHash:record.contentHash,evidenceRef,sourceAuthenticity:'unverified' as const,sourceTimeAvailability:action.publishedAt?'declared_before_asof':'unknown'}];
 });
}

/** Inspects saved declarations and archive versions. Hashes never authenticate a document's publisher. */
export function previewOptionLifecycleReview(input:OptionLifecycleInput,deps:OptionLifecycleDependencies){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['roll','specifications'].includes(k))||!Array.isArray(input.specifications)||input.specifications.length>8)throw Error('生命周期请求字段或引用数量无效');
 const now=(deps.now||Date.now)(),roll=previewOptionRoll(input.roll,{...deps,now:()=>now}),asOf=utc(roll.asOf);
 const asset=/^([A-Z0-9]{1,6})\d{6}[CP]\d{8}$/.exec(roll.from)![1],instrument=`option:cboe:${asset}`,selected=[roll.from,roll.to],seen=new Set<string>();
 const declarations=input.specifications.map(ref=>{
  if(!ref||typeof ref!=='object'||Array.isArray(ref)||Object.keys(ref).some(k=>!['id','hash'].includes(k))||typeof ref.id!=='string'||!ref.id||ref.id.length>200||!validHash(ref.hash)||seen.has(ref.id))throw Error('规格引用无效或重复');
  seen.add(ref.id);const e=deps.evidence(ref.id);
  if(!e||e.id!==ref.id||e.hash!==ref.hash||!verifyEvidenceSnapshotHash(e)||e.market!=='options'||e.instrument!==instrument||e.workspace!=='option-contract-specification'||e.fields.kind!=='option-contract-specification'||!selected.includes(String(e.fields.contract))||!['live','delayed','cached','historical'].includes(e.dataStatus))throw Error('规格证据 Hash、市场、合约或标的不可核验');
  const fetched=utc(e.fetchedAt),observed=utc(e.observedAt),published=e.fields.publishedAt==null?null:utc(e.fields.publishedAt);
  if(!Number.isFinite(fetched)||!Number.isFinite(observed)||observed>fetched||fetched>asOf||published!==null&&(!Number.isFinite(published)||published>fetched))throw Error('规格证据在选择时点尚不可用或时间无效');
  const start=e.fields.effectiveFrom==null?null:utc(e.fields.effectiveFrom),end=e.fields.effectiveTo==null?null:utc(e.fields.effectiveTo);
  if(start!==null&&!Number.isFinite(start)||end!==null&&(!Number.isFinite(end)||start!==null&&end<=start))throw Error('规格有效区间无效');
  const applicability=start===null?'unknown':asOf<start||end!==null&&asOf>=end?'outside_effective_range':'declared_effective';
  const values=Object.fromEntries(fields.map(field=>[field,fieldValue(field,e.fields[field])]));
  const evidenceRef=createEvidenceRef({market:'options',instrument,kind:'option-contract-specification',source:e.source.name,publishedAt:published===null?null:String(e.fields.publishedAt),observedAt:e.observedAt,fetchedAt:e.fetchedAt,contentHash:e.hash,coverage:'partial',unknownReason:'人工保存的规格声明；来源真实性与完整覆盖未核验。'});
  return {id:e.id,hash:e.hash,contract:String(e.fields.contract),source:structuredClone(e.source),fetchedAt:e.fetchedAt,observedAt:e.observedAt,publishedAt:e.fields.publishedAt??null,evidenceRef,sourceTimeAvailability:published===null?'unknown':'declared_before_asof',sourceAuthenticity:'unverified' as const,applicability,values};
 });
 const contracts=selected.map(contract=>{
  const applicable=declarations.filter(d=>d.contract===contract&&d.applicability==='declared_effective');
  const inspected=Object.fromEntries(fields.map(field=>{const candidates=applicable.filter(d=>d.values[field]!==null),values=[...new Set(candidates.map(d=>d.values[field]))],status=values.length>1?'conflict':values.length===1?'declared':'unknown';return [field,{status,value:values.length===1?values[0]:null,evidenceRefs:candidates.map(d=>({id:d.id,hash:d.hash}))}];}));
  return {contract,fields:inspected,declarations:declarations.filter(d=>d.contract===contract)};
 });
 const actions=readActionVersions(deps,asset,roll.asOf,roll.asOf.slice(0,10),roll.toExpiryDate);
 const evidenceRefs=[createEvidenceRef({market:'options',instrument,kind:'saved-option-chain',source:roll.snapshot.source,fetchedAt:roll.snapshot.fetchedAt,contentHash:roll.snapshot.contentHash,coverage:'partial',unknownReason:'来源报价时间可能缺失；抓取时间不代替报价时间，来源真实性与完整覆盖未核验。'}),...declarations.map(d=>d.evidenceRef),...actions.map(a=>a.evidenceRef)];
 const body={version:1,kind:'option-lifecycle-review',roll,instrument,asOf:roll.asOf,evidenceRefs,contracts,dividends:{coverage:'partial' as const,records:actions.filter(r=>r.action.kind==='dividend'),otherActions:actions.filter(r=>r.action.kind!=='dividend'),reason:'仅展示在选择时点已保存的公司行动版本；覆盖不完整，未找到记录不能证明没有除息或其他公司行动。来源真实性仍未核验。'},assignmentCalculationEnabled:false,assignmentProbability:null,executionEnabled:false,orderChanges:0,reason:'规格逐字段展示人工保存的声明与引用；来源名称、网址和内容 Hash 不证明官方真实性。冲突不自动选择，缺失与有效区间未知时保持未知；尚无已验证指派概率模型，不执行交易。'};
 return {...body,contentHash:hash(body)};
}

/** Current changes are a review flag only. The historical result is never recalculated with later information. */
export function optionLifecycleCurrentVersionsMatch(preview:ReturnType<typeof previewOptionLifecycleReview>,deps:OptionLifecycleDependencies){
 const {contentHash,...body}=preview;if(!validHash(contentHash)||hash(body)!==contentHash)throw Error('生命周期结果 Hash 不可核验');
 const asset=/^option:cboe:([A-Z0-9]{1,6})$/.exec(preview.instrument)?.[1];if(!asset||!deps.isRegisteredOptionIdentity(preview.instrument))throw Error('期权身份不可核验');
 const snapshot=deps.loadOptionSnapshot(preview.roll.snapshot.id);if(!snapshot||snapshot.contentHash!==preview.roll.snapshot.contentHash||hash(snapshot.snapshot)!==snapshot.contentHash)return false;
 for(const contract of preview.contracts)for(const ref of contract.declarations){const e=deps.evidence(ref.id);if(!e||e.id!==ref.id||e.hash!==ref.hash||!verifyEvidenceSnapshotHash(e))return false;}
 const now=(deps.now||Date.now)(),current=readActionVersions(deps,asset,new Date(now).toISOString(),preview.asOf.slice(0,10),preview.roll.toExpiryDate),expected=[...preview.dividends.records,...preview.dividends.otherActions];
 const fingerprint=(rows:Array<{action:CorporateAction;contentHash:string}>)=>rows.map(row=>[row.action.id,row.contentHash]).sort(([a],[b])=>a.localeCompare(b));
 return hash(fingerprint(current))===hash(fingerprint(expected));
}
