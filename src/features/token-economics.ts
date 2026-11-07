import {createHash} from 'node:crypto';
import {verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {createEvidenceRef} from './evidence-contract';

type Ref={id:string;hash:string};
type Step={at:string;kind:'unlock'|'issuance'|'burn';amount:string;allocation:'total'|'circulating'|'both';assumption:string;evidenceId?:string};
export type TokenEconomicsInput={instrument:string;asOf:string;refs:Ref[];baseline:{totalRef?:string;circulatingRef?:string};scenarios:Array<{name:string;steps:Step[]}>};
type Dependencies={evidence:(id:string)=>EvidenceSnapshot|null;isRegisteredIdentity:(id:string)=>boolean;now?:()=>number};
const categories=['supply','unlock','issuance','burn','staking','treasury','protocol-revenue','holder-return'];
const scale=10n**18n,maximum=10n**48n;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const utc=(v:unknown):number=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))throw Error('需要有效 UTC 时点');const n=Date.parse(v);if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==v.slice(0,19))throw Error('时点无效');return n;};
function shape(v:any,keys:string[]){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw Error('请求字段无效');}
function text(v:unknown,label:string,max=200):string{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error(label+'无效');return v.trim();}
function units(v:unknown):bigint{if(typeof v!=='string'||! /^(?:0|[1-9]\d{0,30})(?:\.\d{1,18})?$/.test(v))throw Error('数量必须为最多 18 位小数的非负十进制字符串');const [w,f='']=v.split('.'),n=BigInt(w)*scale+BigInt(f.padEnd(18,'0'));if(n>maximum)throw Error('数量超出范围');return n;}
function format(n:bigint):string{const fraction=String(n%scale).padStart(18,'0').replace(/0+$/,'');return String(n/scale)+(fraction?'.'+fraction:'');}

/** Saved declarations and explicit supply hypotheses only. No collection, model or execution dependency. */
export function previewTokenEconomics(input:TokenEconomicsInput,deps:Dependencies){
 shape(input,['instrument','asOf','refs','baseline','scenarios']);
 if(Buffer.byteLength(JSON.stringify(input),'utf8')>64000||typeof input.instrument!=='string'||!/^crypto:[a-z0-9-]+:[A-Z0-9._-]{1,80}$/.test(input.instrument)||!deps.isRegisteredIdentity(input.instrument))throw Error('需要明确的已登记虚拟币标的');
 const asOf=utc(input.asOf),now=(deps.now||Date.now)();if(!Number.isFinite(now)||asOf>now)throw Error('研究时点来自未来或无效');
 if(!Array.isArray(input.refs)||input.refs.length<1||input.refs.length>40||!Array.isArray(input.scenarios)||input.scenarios.length>6)throw Error('引用或路径数量超出预算');
 shape(input.baseline,['totalRef','circulatingRef']);
 const seen=new Set<string>();
 const observations=input.refs.map(ref=>{
  shape(ref,['id','hash']);text(ref.id,'引用 ID');if(!/^[a-f0-9]{64}$/.test(ref.hash)||seen.has(ref.id))throw Error('引用 Hash 无效或重复');seen.add(ref.id);
  const e=deps.evidence(ref.id);if(!e||Buffer.byteLength(JSON.stringify(e),'utf8')>64000||e.id!==ref.id||e.hash!==ref.hash||!verifyEvidenceSnapshotHash(e)||e.market!=='crypto'||e.instrument!==input.instrument||e.workspace!=='token-economics'||e.fields.kind!=='token-economics'||!['live','delayed','cached','historical'].includes(e.dataStatus))throw Error('代币证据内容、身份或 Hash 不可核验');
  if(utc(e.observedAt)>asOf||utc(e.fetchedAt)>asOf)throw Error('引用在研究时点尚未保存');
  const f=e.fields,category=String(f.category);if(!categories.includes(category))throw Error('代币证据类别无效');
  const amount=f.amount==null?null:format(units(f.amount)),unit=f.unit==null?null:text(f.unit,'数量单位',80),effectiveAt=f.effectiveAt==null?null:new Date(utc(f.effectiveAt)).toISOString();
  if(category==='supply'&&!['total','circulating'].includes(String(f.supplyBasis)))throw Error('供给口径必须明确为总量或流通量');
  const periodStart=f.periodStart==null?null:new Date(utc(f.periodStart)).toISOString(),periodEnd=f.periodEnd==null?null:new Date(utc(f.periodEnd)).toISOString();if(periodStart&&periodEnd&&utc(periodStart)>utc(periodEnd))throw Error('期间顺序无效');
  const evidenceRef=createEvidenceRef({market:'crypto',instrument:input.instrument,kind:'token-economics-'+category,source:e.source.name,publishedAt:f.publishedAt==null?null:String(f.publishedAt),observedAt:e.observedAt,fetchedAt:f.captureBasis==='manual-save-time'?null:e.fetchedAt,contentHash:e.hash,coverage:'partial',unknownReason:f.captureBasis==='manual-save-time'?'来源抓取时间未知；服务端保存时间只证明本机可用性，不证明来源抓取、真实性或完整覆盖。':'人工保存的来源及时间声明，尚未认证真实性或完整覆盖。'});
  return {id:e.id,hash:e.hash,category,amount,unit,effectiveAt,supplyBasis:category==='supply'?String(f.supplyBasis):null,source:structuredClone(e.source),localSavedAt:f.captureBasis==='manual-save-time'?e.fetchedAt:null,evidenceRef,sourceAuthenticity:'unverified' as const,occurrence:effectiveAt&&utc(effectiveAt)<=asOf?'declared_effective':'planned_or_unknown',periodStart,periodEnd,periodCoverage:periodStart&&periodEnd?'declared':'unknown'};
 });
 const baseline=(id:unknown,basis:string)=>{if(id===undefined)return null;const row=observations.find(r=>r.id===id);if(!row||row.category!=='supply'||row.supplyBasis!==basis||!row.effectiveAt||utc(row.effectiveAt)>asOf)throw Error('供给起点引用或时点不可核验');return row;};
 const total=baseline(input.baseline.totalRef,'total'),circulating=baseline(input.baseline.circulatingRef,'circulating');
 if(total&&circulating&&(total.unit!==circulating.unit||total.effectiveAt!==circulating.effectiveAt))throw Error('不同单位或观察时点不能拼接供给起点');
 const unit=total?.unit??circulating?.unit??null;
 const initialTotal=total?.amount==null?null:units(total.amount),initialCirculating=circulating?.amount==null?null:units(circulating.amount);
 if(initialTotal!==null&&initialCirculating!==null&&initialCirculating>initialTotal)throw Error('声明流通供给大于总供给，起点冲突');
 const names=new Set<string>();let work=0;
 const scenarios=input.scenarios.map(path=>{
  shape(path,['name','steps']);const name=text(path.name,'路径名称',100);if(names.has(name))throw Error('路径名称重复');names.add(name);
  if(!unit||!total&&!circulating||!Array.isArray(path.steps)||path.steps.length>100||(work+=path.steps.length)>400)throw Error('路径起点、单位或计算预算不可用');
  let t=initialTotal,c=initialCirculating,previous=asOf,feasible=true;const used=new Set<string>();
  const steps=path.steps.map(step=>{
   shape(step,['at','kind','amount','allocation','assumption','evidenceId']);const at=utc(step.at),amount=units(step.amount),assumption=text(step.assumption,'明确分配假设',1000);
   if(at<previous||!['unlock','issuance','burn'].includes(step.kind)||!['total','circulating','both'].includes(step.allocation)||step.kind==='unlock'&&step.allocation!=='circulating')throw Error('路径顺序、类型或供给分配无效');previous=at;
   let evidenceHash:string|null=null;if(step.evidenceId!==undefined){const ref=observations.find(r=>r.id===step.evidenceId);if(!ref||used.has(step.evidenceId)||ref.category!==step.kind||ref.unit!==unit||ref.amount!==format(amount)||!ref.effectiveAt||utc(ref.effectiveAt)!==at)throw Error('路径事件引用与类型、单位、数量或时点不一致，或被重复使用');used.add(step.evidenceId);evidenceHash=ref.hash;}
   if(feasible){const sign=step.kind==='burn'?-1n:1n;if(step.allocation!=='circulating'&&t!==null)t+=sign*amount;if(step.allocation!=='total'&&c!==null)c+=sign*amount;if(t!==null&&(t<0n||t>maximum)||c!==null&&(c<0n||c>maximum)||t!==null&&c!==null&&c>t){feasible=false;t=null;c=null;}}
   return {at:new Date(at).toISOString(),kind:step.kind,amount:format(amount),allocation:step.allocation,assumption,evidenceId:step.evidenceId??null,evidenceHash,total:t===null?null:format(t),circulating:c===null?null:format(c),status:feasible?'hypothetical':'infeasible'};
  });
  return {name,basis:'user_assumption' as const,status:feasible?'hypothetical':'infeasible',steps,reason:feasible?'显式分配假设；不证明实际发生，未选事件和未知起点不补造。':'路径产生负供给、超出数量范围或流通量大于总量；该阶段及后续不可计算。'};
 });
 const body={version:1,kind:'token-economics-review',instrument:input.instrument,asOf:input.asOf,coverage:'partial' as const,baseline:{unit,total:total?.amount??null,circulating:circulating?.amount??null,totalRef:total?.id??null,circulatingRef:circulating?.id??null,effectiveAt:total?.effectiveAt??circulating?.effectiveAt??null},observations,scenarios,evidenceRefs:observations.map(o=>o.evidenceRef),investmentReturn:null,executionEnabled:false,orderChanges:0,reason:'来源与供给口径为已保存声明，Hash 不证明真实性。解锁不自动增加总供给；质押、金库、协议收入和持币者收益独立展示，不混算供给或币种。路径为用户假设，缺失事件不表示没有稀释，不计算投资收益。'};
 return {...body,contentHash:digest(body)};
}
