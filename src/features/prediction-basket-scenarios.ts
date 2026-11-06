import {createHash} from 'node:crypto';
import {verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import {buildSettlementEndpoint,type SettlementEvidence} from './prediction-settlement';

type Leg={evidenceId:string;outcome:'YES'|'NO';quantity:number};
type Input={asOf:string;legs:Leg[];relationshipIds:string[]};
type Relation={record:{id:string;hash:string;relationship:string;semanticStatus:string;executionEnabled:boolean;left:{instrument:string;ruleHash:string|null};right:{instrument:string;ruleHash:string|null};[key:string]:unknown};ruleStatus:string};
type Dependencies={evidence:(id:string)=>EvidenceSnapshot|null;relationship:(id:string)=>Relation|null;now:()=>number};
const scale=100000000n;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const decimal=(n:bigint)=>{const sign=n<0n?'-':'';if(n<0n)n=-n;const fraction=(n%scale).toString().padStart(8,'0').replace(/0+$/,'');return sign+(n/scale).toString()+(fraction?'.'+fraction:'');};
const price=(value:unknown)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1||Number(value.toFixed(8))!==value)throw Error('双边报价范围或精度无效');return BigInt(Math.round(value*1e8));};
const ident=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=200;
const digest=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

/** Verifies saved content and declared capture time; it does not authenticate the source or prove when it was captured. */
export function verifyPredictionBasketRuleEvidence(e:SettlementEvidence|null,instrument:string,ruleHash:unknown,asOf:number,ref?:string|null):boolean {
 try{
  if(!e||e.market!=='prediction'||e.instrument!==instrument||!digest(ruleHash)||e.rulesHash!==ruleHash||typeof e.rulesText!=='string'||createHash('sha256').update(e.rulesText).digest('hex')!==ruleHash||e.sourceUrl!==buildSettlementEndpoint(e.platform,e.marketId)||instrument!==`prediction:${e.platform.toLowerCase()}:${e.marketId}`||!Number.isFinite(asOf)||!Number.isFinite(parseEvidenceTimestamp(e.capturedAt))||parseEvidenceTimestamp(e.capturedAt)>asOf||ref&&e.evidenceHash!==ref)return false;
  const core={platform:e.platform,marketId:e.marketId,status:e.status,platformStatus:e.platformStatus,announcedResult:e.announcedResult,disputeStatus:e.disputeStatus,result:e.result,rulesText:e.rulesText,resolutionSourceUrl:e.resolutionSourceUrl,determinationSourceUrl:e.determinationSourceUrl,resolutionEvidence:e.resolutionEvidence,closeAt:e.closeAt,determinationAt:e.determinationAt,settlementAt:e.settlementAt,reason:e.reason};
  return digest(e.evidenceHash)&&hash(core)===e.evidenceHash;
 }catch{return false;}
}

/** Pure enumeration of declared relationships and saved quote evidence; no execution or persistence. */
export function previewPredictionBasket(input:Input,deps:Dependencies){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['asOf','legs','relationshipIds'].includes(k))||!Array.isArray(input.legs)||input.legs.length<2||input.legs.length>6||!Array.isArray(input.relationshipIds)||input.relationshipIds.length<1||input.relationshipIds.length>15||input.relationshipIds.some(id=>!ident(id))||new Set(input.relationshipIds).size!==input.relationshipIds.length)throw Error('篮子字段或引用数量无效');
 const asOf=parseEvidenceTimestamp(input.asOf),now=deps.now();if(!Number.isFinite(asOf)||!Number.isFinite(now)||asOf>now)throw Error('情景时点无效');
 const legs=input.legs.map(leg=>{
  if(!leg||typeof leg!=='object'||Array.isArray(leg)||Object.keys(leg).some(k=>!['evidenceId','outcome','quantity'].includes(k))||!ident(leg.evidenceId)||!['YES','NO'].includes(leg.outcome)||!Number.isSafeInteger(leg.quantity)||leg.quantity<1||leg.quantity>1000000)throw Error('篮子头寸字段无效');
  const e=deps.evidence(leg.evidenceId);if(!e||e.id!==leg.evidenceId||!verifyEvidenceSnapshotHash(e)||e.market!=='prediction'||e.workspace!=='prediction-basket-quote'||!/^prediction:(kalshi|polymarket):[^\s:]+$/i.test(e.instrument||'')||!['live','delayed','cached','historical'].includes(e.dataStatus))throw Error('报价证据身份或 Hash 不可核验');
  const observed=parseEvidenceTimestamp(e.observedAt),fetched=parseEvidenceTimestamp(e.fetchedAt);if(!Number.isFinite(observed)||!Number.isFinite(fetched)||observed>fetched||fetched>asOf||asOf-observed>60000||asOf-fetched>60000)throw Error('报价时间超出所选时点或60秒范围');
  const f=e.fields;if(typeof f.currency!=='string'||!/^[A-Z]{3,8}$/.test(f.currency)||!digest(f.ruleHash))throw Error('报价币种或规则 Hash 缺失');if(f.quantityUnit!=='contract'||f.settlementBasis!=='binary-0-1'||f.payoutPerWinningContract!==1)throw Error('合约单位或二元结算假设缺失');const yesBid=price(f.yesBid),yesAsk=price(f.yesAsk),noBid=price(f.noBid),noAsk=price(f.noAsk);if(yesBid>yesAsk||noBid>noAsk)throw Error('双边报价交叉');
  return {e,observed,fetched,currency:f.currency,ruleHash:f.ruleHash as string,outcome:leg.outcome,quantity:leg.quantity,entry:leg.outcome==='YES'?yesAsk:noAsk};
 });
 if(new Set(legs.map(row=>row.e.instrument)).size!==legs.length||Math.max(...legs.map(row=>row.observed))-Math.min(...legs.map(row=>row.observed))>60000||Math.max(...legs.map(row=>row.fetched))-Math.min(...legs.map(row=>row.fetched))>60000)throw Error('标的重复或报价时间不同步');
 const byInstrument=new Map(legs.map((row,index)=>[row.e.instrument!,index]));const linked=new Set<number>([0]);
 const relations=input.relationshipIds.map(id=>{const item=deps.relationship(id),r=item?.record,attested=parseEvidenceTimestamp(r?.attestedAt);if(!r||r.id!==id||r.market!=='prediction'||!Number.isFinite(attested)||attested>asOf||item?.ruleStatus!=='unchanged'||r.semanticStatus!=='human-attested'||r.executionEnabled!==false||!['mutually-exclusive','left-implies-right','equivalent'].includes(r.relationship))throw Error('人工关系、确认时间或规则需复查');const {hash:stored,...body}=r;if(!digest(stored)||hash(body)!==stored)throw Error('人工关系 Hash 不可核验');const left=byInstrument.get(r.left?.instrument),right=byInstrument.get(r.right?.instrument);if(left===undefined||right===undefined||left===right||r.left.ruleHash!==legs[left].ruleHash||r.right.ruleHash!==legs[right].ruleHash)throw Error('人工关系标的或规则不匹配');return {id,hash:stored,left,right,relationship:r.relationship};});
 for(let i=0;i<legs.length;i++)for(const r of relations)if(linked.has(r.left)||linked.has(r.right)){linked.add(r.left);linked.add(r.right);}if(linked.size!==legs.length)throw Error('事件关系未覆盖全部篮子标的');
 const groups=[...new Set(legs.map(row=>row.currency))].sort().map(currency=>({currency,entry:legs.filter(row=>row.currency===currency).reduce((n,row)=>n+row.entry*BigInt(row.quantity),0n),profits:[] as bigint[]}));
 const scenarios=[] as Array<{outcomes:Array<{instrument:string;result:'YES'|'NO'}>;groups:Array<{currency:string;grossProfit:string}>}>;
 for(let mask=0;mask<2**legs.length;mask++){const yes=legs.map((_,i)=>!!(mask&(1<<i)));if(relations.some(r=>r.relationship==='mutually-exclusive'?yes[r.left]&&yes[r.right]:r.relationship==='left-implies-right'?yes[r.left]&&!yes[r.right]:yes[r.left]!==yes[r.right]))continue;const values=groups.map(group=>{const payout=legs.reduce((n,row,index)=>n+(row.currency===group.currency&&((row.outcome==='YES')===yes[index])?BigInt(row.quantity)*scale:0n),0n),profit=payout-group.entry;group.profits.push(profit);return {currency:group.currency,grossProfit:decimal(profit)};});scenarios.push({outcomes:legs.map((row,i)=>({instrument:row.e.instrument!,result:yes[i]?'YES':'NO'})),groups:values});}
 if(!scenarios.length)throw Error('人工关系互相矛盾，没有可枚举情景');
 const body={version:1,asOf:new Date(asOf).toISOString(),legs:legs.map(row=>({instrument:row.e.instrument!,evidenceId:row.e.id,evidenceHash:row.e.hash,source:row.e.source,observedAt:row.e.observedAt,fetchedAt:row.e.fetchedAt,ruleHash:row.ruleHash,currency:row.currency,outcome:row.outcome,quantity:row.quantity,assumedAsk:decimal(row.entry)})),relations,scenarios,groups:groups.map(group=>({currency:group.currency,entryCost:decimal(group.entry),minGrossProfit:decimal(group.profits.reduce((a,b)=>a<b?a:b)),maxGrossProfit:decimal(group.profits.reduce((a,b)=>a>b?a:b))})),fees:null,executionEnabled:false,reason:'仅依据人工声明关系、已保存报价及二元结算假设枚举，不证明来源真实性或实际成交；盘口深度、费用、结算细则和汇率未知，结果不是完整收益或交易建议。'};
 return {...body,contentHash:hash(body)};
}
