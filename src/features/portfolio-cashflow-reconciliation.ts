import {createHash} from 'node:crypto';
import type {PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {CashflowLedger} from './portfolio-cashflow-ledger';
import type {CashflowCorrections} from './portfolio-cashflow-corrections';

type Term={value:number;sign:1|-1};
const exactUtcTimestamp=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

/** Use the saved decimal representation, avoiding binary floating-point cancellation. */
function decimalSum(terms:Term[]):string {
 const parts=terms.map(({value,sign})=>{
  if(!Number.isFinite(value))throw Error('账单数量或金额不可计算');
  const match=/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if(!match)throw Error('账单数量或金额不可计算');
  const [,negative,whole,fraction='',exponentText='0']=match,exponent=Number(exponentText);let scale=fraction.length-exponent;
  let units=BigInt(whole+fraction)*(negative?-1n:1n)*BigInt(sign);
  if(scale<0){units*=10n**BigInt(-scale);scale=0;}
  return {units,scale};
 });
 const scale=Math.max(0,...parts.map(part=>part.scale)),total=parts.reduce((sum,part)=>sum+part.units*10n**BigInt(scale-part.scale),0n);
 const negative=total<0n,digits=(negative?-total:total).toString().padStart(scale+1,'0');
 if(!scale)return (negative?'-':'')+digits;
 const integer=digits.slice(0,-scale),fraction=digits.slice(-scale).replace(/0+$/,'');
 return (negative?'-':'')+integer+(fraction?'.'+fraction:'');
}

/** Retrospective comparison of explicitly saved observations and user-supplied evidence. */
export function reconcileCashflowEvidence(imports:PortfolioImportLedgerStore,cash:CashflowLedger,accountSource:string,accountId:string,beforeId:string,afterId:string,corrections?:CashflowCorrections){
 const source=String(accountSource||'').trim(),id=String(accountId||'').trim();
 const comparison=imports.reconcile(source,id,beforeId,afterId),ledger=cash.list(source,id),versions=imports.versions(source,id);
 const versionsById=new Map(versions.map(version=>[version.id,version]));
 if(versionsById.size!==versions.length||versions.some(version=>version.accountSource!==source||version.accountId!==id))throw Error('导入账户版本目录无法核验');
 type Item={sourceId:string;kind:string;amount:number;currency:string;at:string;market?:string;instrument?:string;quantity?:number;amountBasis?:string;recordId:string;recordHash:string;sourceName:string;confirmedAt:string;accountVersionId:string};
 const items:Item[]=[];
 for(const record of ledger.records){
  const version=versionsById.get(record.account.id);
  if(!version||version.number!==record.account.number||version.contentHash!==record.account.contentHash)throw Error('账单证据绑定的导入账户版本不可核验');
  if(!exactUtcTimestamp(record.confirmedAt)||typeof record.sourceName!=='string'||!record.sourceName.trim())throw Error('账单证据确认时间或来源无法核验');
  for(const event of record.events){
   if(!['deposit','withdrawal','fee','dividend','buy','sell'].includes(event.kind)||!Number.isFinite(event.amount)||event.amount<=0||!exactUtcTimestamp(event.at)||!/^[A-Z]{3,8}$/.test(event.currency))throw Error('账单证据字段无法核验');
   if(['buy','sell'].includes(event.kind)&&(!(typeof event.quantity==='number'&&Number.isFinite(event.quantity)&&event.quantity>0)||!event.market||!event.instrument||!['gross','net','unknown'].includes(event.amountBasis||'')))throw Error('交易数量、标的或金额口径证据无法核验');
   items.push({...event,recordId:record.id,recordHash:record.contentHash,sourceName:record.sourceName,confirmedAt:record.confirmedAt,accountVersionId:record.account.id});
  }
 }
 const correctionHistory=corrections?.list(source,id),states=new Map<string,NonNullable<typeof correctionHistory>['entries'][number]>();
 for(const entry of correctionHistory?.entries||[])states.set(JSON.stringify([entry.recordId,entry.sourceId]),entry);
 const excludedEvidence=items.flatMap(item=>{const correction=states.get(JSON.stringify([item.recordId,item.sourceId]));return correction?.action==='exclude'?[{...item,correction}]:[];});
 const included=items.filter(item=>states.get(JSON.stringify([item.recordId,item.sourceId]))?.action!=='exclude');
 const groups:Record<string,Record<string,Term[]>>={};
 for(const item of included){const category=['buy','sell'].includes(item.kind)?item.kind+':'+item.amountBasis:item.kind;groups[item.currency]||={};groups[item.currency][category]||=[];groups[item.currency][category].push({value:item.amount,sign:1});}
 const byCurrency=Object.fromEntries(Object.entries(groups).map(([currency,kinds])=>[currency,Object.fromEntries(Object.entries(kinds).map(([kind,terms])=>[kind,decimalSum(terms)]))]));
 const used=new Set<string>(),positions=comparison.positions.map(row=>{
  if(row.status!=='comparable'||!row.before||!row.after)return {...row,observedQuantityChange:null,recordedTradeQuantityChange:null,unexplainedQuantityChange:null,tradeEvidence:[] as Item[],currencyConflicts:[] as Item[],status:'unknown' as const,reason:row.reason};
  const from=Date.parse(row.before.asOf),to=Date.parse(row.after.asOf),candidates=included.filter(item=>['buy','sell'].includes(item.kind)&&item.market===row.market&&item.instrument===row.instrument&&Date.parse(item.at)>from&&Date.parse(item.at)<=to);
  const tradeEvidence=candidates.filter(item=>item.currency===row.currency).sort((a,b)=>a.at.localeCompare(b.at)||a.sourceId.localeCompare(b.sourceId));
  const currencyConflicts=candidates.filter(item=>item.currency!==row.currency).sort((a,b)=>a.at.localeCompare(b.at)||a.sourceId.localeCompare(b.sourceId));
  for(const item of [...tradeEvidence,...currencyConflicts])used.add(item.recordId+':'+item.sourceId);
  const observedTerms:Term[]=[{value:row.after.quantity,sign:1},{value:row.before.quantity,sign:-1}],tradeTerms:Term[]=tradeEvidence.map(item=>({value:item.quantity!,sign:item.kind==='buy'?1:-1}));
  const retrospective=tradeEvidence.some(item=>Date.parse(item.confirmedAt)>to);
  return {...row,observedQuantityChange:decimalSum(observedTerms),recordedTradeQuantityChange:tradeTerms.length?decimalSum(tradeTerms):null,
   unexplainedQuantityChange:tradeTerms.length?decimalSum([...observedTerms,...tradeTerms.map(term=>({value:term.value,sign:(-term.sign) as 1|-1}))]):null,
   tradeEvidence,currencyConflicts,status:tradeTerms.length?'partial' as const:'unknown' as const,
   reason:tradeTerms.length?`${retrospective?'部分账单在观察之后确认，属于事后证据，不能证明当时已知；':''}只比较用户已保存的交易数量，不代表实际成交或完整对账；公司行动和遗漏账单未推断。${currencyConflicts.length?'不同币种的记录单独列出，未合并。':''}`:'期间没有同币种已保存交易证据，不能按零交易推断；公司行动与遗漏账单仍未知。'};
 });
 const unassignedTrades=included.filter(item=>['buy','sell'].includes(item.kind)&&!used.has(item.recordId+':'+item.sourceId));
 const otherEvidence=included.filter(item=>!['buy','sell'].includes(item.kind));
 const body={accountSource:source,accountId:id,versions:comparison.versions,ledgerRevision:ledger.revision,correctionRevision:correctionHistory?.revision||0,positions,byCurrency,summaryScope:'included-saved-evidence',unassignedTrades,otherEvidence,excludedEvidence,
  fullCashBalance:null,executionEnabled:false,dataStatus:'partial' as const,
  reason:'按每个标的的两次观察时间对照用户提供的已保存账单；金额按币种和类别列示全部已保存证据，不代表完整余额、真实成交或完整对账。未推断缺失汇率、持仓批次及公司行动。'};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
