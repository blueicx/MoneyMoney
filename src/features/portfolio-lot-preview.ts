import {createHash} from 'node:crypto';
import type {PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {CashflowLedger} from './portfolio-cashflow-ledger';
import type {CashflowCorrections} from './portfolio-cashflow-corrections';
import {reconcileCashflowEvidence} from './portfolio-cashflow-reconciliation';
import {decimalSum} from '../utils/decimal-sum';

type Selection={recordId:string;recordHash:string;sourceId:string;remainingQuantity:number};
export type LotPreviewInput={accountSource:string;accountId:string;beforeId:string;afterId:string;market:string;instrument:string;currency:string;ledgerRevision:number;correctionRevision:number;reconciliationHash:string;lots:Selection[]};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key=(recordId:string,sourceId:string)=>JSON.stringify([recordId,sourceId]);

/** A read-only user assumption tied to saved buy evidence, not a cost-basis or fill calculation. */
export function previewPortfolioLots(imports:PortfolioImportLedgerStore,cash:CashflowLedger,corrections:CashflowCorrections,input:LotPreviewInput){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(field=>!['accountSource','accountId','beforeId','afterId','market','instrument','currency','ledgerRevision','correctionRevision','reconciliationHash','lots'].includes(field)))throw Error('批次预览字段无效');
 if(typeof input.accountSource!=='string'||!input.accountSource.trim()||typeof input.accountId!=='string'||!input.accountId.trim()||typeof input.market!=='string'||typeof input.instrument!=='string'||typeof input.currency!=='string'||!Number.isSafeInteger(input.ledgerRevision)||input.ledgerRevision<0||!Number.isSafeInteger(input.correctionRevision)||input.correctionRevision<0||!/^[a-f0-9]{64}$/.test(input.reconciliationHash)||!Array.isArray(input.lots)||input.lots.length>100)throw Error('批次预览账户、版本、证据Hash或数量无效');
 const comparison=reconcileCashflowEvidence(imports,cash,input.accountSource,input.accountId,input.beforeId,input.afterId,corrections);
 if(comparison.ledgerRevision!==input.ledgerRevision||comparison.correctionRevision!==input.correctionRevision)throw Error('账单或修正版本已变化，请重新对照');
 if(comparison.contentHash!==input.reconciliationHash)throw Error('持仓对照证据Hash已变化，请重新对照');
 const current=imports.current(input.accountSource,input.accountId).version;if(!current)throw Error('导入账户版本不可核验');const accountVersion={id:current.id,number:current.number,contentHash:current.contentHash};
 const observations=imports.reconcile(input.accountSource,input.accountId,input.beforeId,input.afterId);
 const rows=observations.positions.filter(row=>row.market===input.market&&row.instrument===input.instrument&&row.currency===input.currency);
 if(rows.length!==1||!rows[0].after)throw Error('所选标的和币种缺少明确的较晚持仓观察');
 const observation=rows[0].after,timeVerified=rows[0].status==='comparable'&&observation.timeEvidence.status==='verified';
 const evidence=[...comparison.positions.flatMap(row=>[...row.tradeEvidence,...row.currencyConflicts]),...comparison.unassignedTrades];
 const candidates=evidence.filter(item=>item.kind==='buy'&&item.market===input.market&&item.instrument===input.instrument&&item.currency===input.currency)
  .map(item=>{const at=Date.parse(item.at),observedAt=Date.parse(observation.asOf);return {recordId:item.recordId,recordHash:item.recordHash,sourceId:item.sourceId,sourceName:item.sourceName,at:item.at,confirmedAt:item.confirmedAt,originalQuantity:item.quantity!,amount:item.amount,amountBasis:item.amountBasis,eligible:timeVerified?(at<observedAt?true:at>observedAt?false:null):null,retrospective:timeVerified?Date.parse(item.confirmedAt)>observedAt:null};})
  .sort((a,b)=>a.at.localeCompare(b.at)||a.sourceId.localeCompare(b.sourceId)||a.recordId.localeCompare(b.recordId));
 const available=new Map<string,(typeof candidates)[number]>();for(const item of candidates){const id=key(item.recordId,item.sourceId);if(available.has(id))throw Error('批次证据引用重复');available.set(id,item);}
 const used=new Set<string>();
 const selectedLots=input.lots.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(field=>!['recordId','recordHash','sourceId','remainingQuantity'].includes(field))||typeof item.recordId!=='string'||typeof item.recordHash!=='string'||typeof item.sourceId!=='string'||typeof item.remainingQuantity!=='number'||!Number.isFinite(item.remainingQuantity)||item.remainingQuantity<=0||item.remainingQuantity>1e12)throw Error('批次引用或剩余数量无效');
  const id=key(item.recordId,item.sourceId);if(used.has(id))throw Error('批次证据重复');used.add(id);
  const evidence=available.get(id);if(!evidence||evidence.recordHash!==item.recordHash)throw Error('批次证据不存在、已排除、标的或币种不一致，或Hash已变化');
  if(evidence.eligible===false)throw Error('批次买入时间晚于持仓观察');
  if(decimalSum([{value:evidence.originalQuantity,sign:1},{value:item.remainingQuantity,sign:-1}]).startsWith('-'))throw Error('批次剩余数量超过已记录买入数量');
  return {...evidence,remainingQuantity:item.remainingQuantity};
 }).sort((a,b)=>a.at.localeCompare(b.at)||a.sourceId.localeCompare(b.sourceId)||a.recordId.localeCompare(b.recordId));
 const assumedQuantity=selectedLots.length?decimalSum(selectedLots.map(item=>({value:item.remainingQuantity,sign:1}))):null;
 const comparable=selectedLots.length>0&&timeVerified&&selectedLots.every(item=>item.eligible===true);
 const unexplainedQuantity=comparable?decimalSum([{value:observation.quantity,sign:1},...selectedLots.map(item=>({value:item.remainingQuantity,sign:-1 as const}))]):null;
 const status=comparable?'partial' as const:'unknown' as const;
 const reason=(!timeVerified?`持仓观察不能可靠比较：${rows[0].reason}；数量差异未知。`:selectedLots.some(item=>item.eligible===null)?'买入记录与持仓观察在同一时间，先后顺序未知，数量差异未知。':'以已核验时点的持仓观察对照用户输入的剩余数量假设。')+' 账单是用户提供的证据；未自动分配卖出、推断完整批次、公司行动、成本或真实成交。';
 const body={version:1,accountSource:input.accountSource,accountId:input.accountId,accountVersion,versions:comparison.versions,market:input.market,instrument:input.instrument,currency:input.currency,ledgerRevision:comparison.ledgerRevision,correctionRevision:comparison.correctionRevision,reconciliationHash:comparison.contentHash,observation,candidateHash:digest(candidates),selectedLots,assumedQuantity,unexplainedQuantity,status,realizedPnl:null,executionEnabled:false as const,reason};
 return {...body,candidates,contentHash:digest(body)};
}
