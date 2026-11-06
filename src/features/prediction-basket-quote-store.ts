import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import {createEvidenceSnapshot,verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {verifyPredictionBasketRuleEvidence} from './prediction-basket-scenarios';
import type {SettlementEvidence} from './prediction-settlement';
import {parseEvidenceTimestamp} from '../utils/evidence-time';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'appendAudit'|'health'>;
type Input={instrument:string;ruleHash:string;sourceName:string;observedAt:string;currency:string;yesBid:number;yesAsk:number;noBid:number;noAsk:number;binaryPayoutConfirmed:boolean};
type Row={id:string;revision:number;previousHash:string|null;requestId:string;requestHash:string;contentHash:string;snapshot:EvidenceSnapshot;[key:string]:unknown};
type Doc={version:1;revision:number;records:Row[]};
const key='prediction-basket-quotes:v1';
const stable=(v:unknown)=>JSON.stringify(v,(_k,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item);
const hash=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const reason='人工声明的报价、观察时间及二元结算假设；不证明来源真实性、盘口深度或实际成交。';
function checkedPrice(value:unknown){if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1||Number(value.toFixed(8))!==value)throw Error('报价必须是0至1之间最多八位小数');return value;}

/** Independent append-only user-declared quotes; no market collection or order execution. */
export class PredictionBasketQuoteStore {
 private secret=randomBytes(32);
 constructor(private state:State,private deps:{rule:(instrument:string)=>SettlementEvidence|null},private now=Date.now){}
 private read():Doc{
  if(!this.state.health.ok)throw Error('报价证据存储不可用');const doc=this.state.get<Doc>(key)||{version:1 as const,revision:0,records:[]};
  if(!this.state.health.ok||doc.version!==1||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.records)||doc.records.length!==doc.revision||doc.revision>1000)throw Error('报价证据历史不可核验');
  let previous:string|null=null;const seen=new Set<string>();for(const [i,row] of doc.records.entries()){if(!row||row.revision!==i+1||row.previousHash!==previous||!validKey(row.requestId)||seen.has(row.requestId)||!validHash(row.contentHash)||!row.snapshot||!verifyEvidenceSnapshotHash(row.snapshot)||row.snapshot.workspace!=='prediction-basket-quote'||row.snapshot.market!=='prediction')throw Error('报价证据历史不可核验');const {contentHash,...body}=row;if(hash(body)!==contentHash)throw Error('报价证据历史 Hash 不可核验');previous=contentHash;seen.add(row.requestId);}
  return structuredClone(doc);
 }
 private calculate(input:Input,doc:Doc){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['instrument','ruleHash','sourceName','observedAt','currency','yesBid','yesAsk','noBid','noAsk','binaryPayoutConfirmed'].includes(k))||typeof input.instrument!=='string'||!/^prediction:(kalshi|polymarket):[^\s:]{1,80}$/.test(input.instrument)||!validHash(input.ruleHash)||typeof input.sourceName!=='string'||input.sourceName!==input.sourceName.trim()||!input.sourceName||input.sourceName.length>160||typeof input.currency!=='string'||!/^[A-Z]{3,8}$/.test(input.currency)||input.binaryPayoutConfirmed!==true)throw Error('报价字段、合约单位或二元结算确认无效');
  const at=this.now(),observed=parseEvidenceTimestamp(input.observedAt);if(!Number.isSafeInteger(at)||!Number.isFinite(observed)||observed>at||at-observed>60000)throw Error('报价观察时间无效或超过60秒');
  const yesBid=checkedPrice(input.yesBid),yesAsk=checkedPrice(input.yesAsk),noBid=checkedPrice(input.noBid),noAsk=checkedPrice(input.noAsk);if(yesBid>yesAsk||noBid>noAsk)throw Error('双边报价交叉');
  const rule=this.deps.rule(input.instrument);if(!verifyPredictionBasketRuleEvidence(rule,input.instrument,input.ruleHash,observed))throw Error('已保存规则证据缺失、变更或时间不可核验');
  const body={version:1 as const,revision:doc.revision,instrument:input.instrument,ruleHash:input.ruleHash,ruleEvidenceHash:rule!.evidenceHash,ruleCapturedAt:rule!.capturedAt,sourceName:input.sourceName,observedAt:new Date(observed).toISOString(),currency:input.currency,yesBid,yesAsk,noBid,noAsk,quantityUnit:'contract' as const,settlementBasis:'binary-0-1' as const,payoutPerWinningContract:1 as const,executionEnabled:false as const,reason};return {...body,contentHash:hash(body)};
 }
 private sign(contentHash:string,revision:number,expiresAt:number){return createHmac('sha256',this.secret).update(JSON.stringify({contentHash,revision,expiresAt})).digest('hex');}
 preview(input:Input){return this.state.transaction(()=>{const doc=this.read(),p=this.calculate(input,doc),expiresAt=this.now()+60000;if(!Number.isSafeInteger(expiresAt))throw Error('预览时间无效');return {...p,expiresAt,confirmationToken:this.sign(p.contentHash,doc.revision,expiresAt)};});}
 confirm(input:Input,previewHash:string,revision:number,requestId:string,acknowledge:boolean,token:string,expiresAt:number,actor:string){
  if(!input||acknowledge!==true||!validHash(previewHash)||!validHash(token)||!validKey(requestId)||!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(expiresAt)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('需要明确确认、版本、幂等键和预览凭据');
  const requestHash=hash({input,previewHash,revision,tokenHash:hash(token),expiresAt,actor});return this.state.transaction(()=>{const doc=this.read(),prior=doc.records.find(row=>row.requestId===requestId);if(prior){if(prior.requestHash!==requestHash)throw Error('幂等键已绑定其他报价');return structuredClone(prior);}if(doc.revision!==revision)throw Error('报价证据版本冲突');if(doc.revision>=1000)throw Error('报价证据容量已满');const signature=this.sign(previewHash,revision,expiresAt);if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(token,'hex')))throw Error('预览凭据无效');const at=this.now();if(!Number.isSafeInteger(at)||at>expiresAt||at<expiresAt-60000)throw Error('预览已过期或服务器时间变化');const p=this.calculate(input,doc);if(p.contentHash!==previewHash)throw Error('报价或规则证据已变化');const confirmedAt=new Date(at).toISOString(),snapshot=createEvidenceSnapshot({id:'basket_quote_'+randomUUID(),market:'prediction',instrument:p.instrument,workspace:'prediction-basket-quote',dataStatus:'historical',source:{id:'user-declared',name:p.sourceName},observedAt:p.observedAt,fetchedAt:confirmedAt,fields:{currency:p.currency,yesBid:p.yesBid,yesAsk:p.yesAsk,noBid:p.noBid,noAsk:p.noAsk,quantityUnit:p.quantityUnit,settlementBasis:p.settlementBasis,payoutPerWinningContract:p.payoutPerWinningContract,ruleHash:p.ruleHash,ruleEvidenceHash:p.ruleEvidenceHash},reason}),body={id:'basket_quote_record_'+randomUUID(),revision:revision+1,previousHash:doc.records.at(-1)?.contentHash||null,requestId,requestHash,previewHash,confirmedAt,actor,snapshot,executionEnabled:false,reason},row={...body,contentHash:hash(body)};doc.records.push(row);doc.revision=row.revision;this.state.set(key,doc);this.state.appendAudit({id:randomUUID(),action:'prediction-basket-quote-confirm',detail:JSON.stringify({id:row.id,snapshotId:snapshot.id,revision:row.revision,contentHash:row.contentHash,actor}),at:confirmedAt});return structuredClone(row);});
 }
 list(){return this.state.transaction(()=>this.read());}
 get(id:string){if(typeof id!=='string'||!/^basket_quote_[a-f0-9-]{36}$/.test(id))return null;return this.state.transaction(()=>this.read().records.find(row=>row.snapshot.id===id)?.snapshot||null);}
}
