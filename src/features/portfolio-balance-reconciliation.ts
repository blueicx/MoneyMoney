import {createHash} from 'node:crypto';
import type {PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {CashflowLedger} from './portfolio-cashflow-ledger';
import type {CashflowCorrections} from './portfolio-cashflow-corrections';
import type {BalanceObservations} from './portfolio-balance-observations';
import {decimalSum} from '../utils/decimal-sum';

const utc=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

/** Subtract saved decimal strings without passing through a binary float. */
function difference(after:string,before:string):string {
 const parse=(value:string)=>{const match=/^(-?)(\d{1,18})(?:\.(\d{1,18}))?$/.exec(value);if(!match)throw Error('余额金额证据不可核验');const scale=(match[3]||'').length;return {units:BigInt(match[2]+(match[3]||''))*(match[1]?-1n:1n),scale};};
 const a=parse(after),b=parse(before),scale=Math.max(a.scale,b.scale),sum=a.units*10n**BigInt(scale-a.scale)-b.units*10n**BigInt(scale-b.scale),negative=sum<0n,digits=(negative?-sum:sum).toString().padStart(scale+1,'0');
 if(!scale)return (negative?'-':'')+digits;const fraction=digits.slice(-scale).replace(/0+$/,'');return (negative?'-':'')+digits.slice(0,-scale)+(fraction?'.'+fraction:'');
}

/** Read-only comparison of two explicit user observations and saved activity evidence. */
export function reconcileBalanceEvidence(imports:PortfolioImportLedgerStore,cash:CashflowLedger,corrections:CashflowCorrections,balances:BalanceObservations,accountSource:string,accountId:string,beforeId:string,afterId:string){
 if(typeof accountSource!=='string'||typeof accountId!=='string'||!accountSource.trim()||!accountId.trim()||typeof beforeId!=='string'||typeof afterId!=='string'||!beforeId||!afterId||beforeId===afterId)throw Error('需要同一账户的两个不同余额观察');
 const source=accountSource.trim(),id=accountId.trim(),history=balances.list(source,id),before=history.records.find(row=>row.id===beforeId),after=history.records.find(row=>row.id===afterId);if(!before||!after)throw Error('余额观察不存在或不属于该账户');
 const versions=imports.versions(source,id),versionsById=new Map(versions.map(version=>[version.id,version]));if(versionsById.size!==versions.length||versions.some(version=>version.accountSource!==source||version.accountId!==id))throw Error('导入账户版本目录不可核验');
 const verifyAccount=(account:{id:string;number:number;contentHash:string})=>{const version=versionsById.get(account.id);if(!version||version.number!==account.number||version.contentHash!==account.contentHash)throw Error('余额或账单绑定的导入账户版本不可核验');};
 for(const row of [before,after]){verifyAccount(row.preview.account);if(!utc(row.preview.observedAt)||!utc(row.confirmedAt)||row.preview.accountSource!==source||row.preview.accountId!==id||!['unknown','total','available','settled'].includes(row.preview.balanceBasis)||!/^[A-Z]{3,8}$/.test(row.preview.currency))throw Error('余额观察身份、时间或口径不可核验');}
 const ledger=cash.list(source,id),correctionHistory=corrections.list(source,id),latest=new Map(correctionHistory.entries.map(entry=>[JSON.stringify([entry.recordId,entry.sourceId]),entry]));
 type Item={sourceId:string;kind:string;amount:number;currency:string;at:string;market?:string;instrument?:string;quantity?:number;amountBasis?:string;recordId:string;recordHash:string;sourceName:string;confirmedAt:string;accountVersionId:string;retrospective:boolean};
 const all:Item[]=[];const to=Date.parse(after.preview.observedAt);
 for(const record of ledger.records){verifyAccount(record.account);if(!utc(record.confirmedAt)||typeof record.sourceName!=='string'||!record.sourceName.trim())throw Error('账单确认时间或来源不可核验');
  for(const event of record.events){if(!event||!['deposit','withdrawal','fee','dividend','buy','sell'].includes(event.kind)||typeof event.sourceId!=='string'||!event.sourceId||!utc(event.at)||!/^[A-Z]{3,8}$/.test(event.currency)||typeof event.amount!=='number'||!Number.isFinite(event.amount)||event.amount<=0)throw Error('账单金额、币种或时间证据不可核验');
   if(['buy','sell'].includes(event.kind)&&(!(typeof event.quantity==='number'&&Number.isFinite(event.quantity)&&event.quantity>0)||!event.market||!event.instrument||!['gross','net','unknown'].includes(event.amountBasis||'')))throw Error('账单交易口径或标的证据不可核验');
   all.push({...event,recordId:record.id,recordHash:record.contentHash,sourceName:record.sourceName,confirmedAt:record.confirmedAt,accountVersionId:record.account.id,retrospective:Date.parse(record.confirmedAt)>to});
  }
 }
 const from=Date.parse(before.preview.observedAt),sameCurrency=before.preview.currency===after.preview.currency,sameBasis=before.preview.balanceBasis===after.preview.balanceBasis&&before.preview.balanceBasis!=='unknown',ordered=from<to,comparable=sameCurrency&&sameBasis&&ordered;
 const includedEvidence:Item[]=[],boundaryEvidence:Item[]=[],otherCurrencyEvidence:Item[]=[],excludedEvidence:Array<Item&{correction:NonNullable<ReturnType<CashflowCorrections['list']>['entries'][number]>}>=[];
 if(comparable)for(const item of all.sort((a,b)=>a.at.localeCompare(b.at)||a.sourceId.localeCompare(b.sourceId)||a.recordId.localeCompare(b.recordId))){
  const at=Date.parse(item.at);if(at<from||at>to)continue;const correction=latest.get(JSON.stringify([item.recordId,item.sourceId]));if(correction?.action==='exclude'){excludedEvidence.push({...item,correction});continue;}
  if(at===from||at===to){boundaryEvidence.push(item);continue;}if(item.currency!==before.preview.currency){otherCurrencyEvidence.push(item);continue;}includedEvidence.push(item);
 }
 const grouped:Record<string,number[]>={};for(const item of includedEvidence){const category=['buy','sell'].includes(item.kind)?item.kind+':'+item.amountBasis:item.kind;(grouped[category]||=[]).push(item.amount);}
 const byCurrency:Record<string,Record<string,string>>={};if(includedEvidence.length)byCurrency[before.preview.currency]=Object.fromEntries(Object.entries(grouped).map(([category,amounts])=>[category,decimalSum(amounts.map(value=>({value,sign:1})))]));
 const observation=(row:typeof before)=>({id:row.id,revision:row.revision,contentHash:row.contentHash,confirmedAt:row.confirmedAt,accountStatus:row.accountStatus,retrospective:Date.parse(row.confirmedAt)>Date.parse(row.preview.observedAt),preview:row.preview});
 const mismatch=[!sameCurrency?'币种不一致':null,!sameBasis?'余额口径不一致或未知':null,!ordered?'观察时间顺序未知或相同':null].filter(Boolean).join('；');
 const reason=comparable?'仅列出两次观察之间已保存的账单证据；边界时点、不同币种和已排除记录单独展示。账单可能缺失，交易净额与单列费用可能重复，结算与费用关系未知，不计算完整净变化或未解释差额。':'余额观察不可比较：'+mismatch+'；不计算余额变化或匹配账单。';
 const body={version:1,accountSource:source,accountId:id,balanceRevision:history.revision,ledgerRevision:ledger.revision,correctionRevision:correctionHistory.revision,before:observation(before),after:observation(after),status:comparable?'partial' as const:'unknown' as const,observedBalanceChange:comparable?difference(after.preview.amount,before.preview.amount):null,byCurrency,includedEvidence,boundaryEvidence,otherCurrencyEvidence,excludedEvidence,recordedNetChange:null,unexplainedChange:null,fullReconciliation:false,executionEnabled:false,reason};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
