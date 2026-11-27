import {createHash} from 'node:crypto';
import {parseEvidenceTimestamp} from '../utils/evidence-time';

const SCALE=100000000n;
const units=(value:unknown)=>{const s=typeof value==='number'?(Number.isFinite(value)&&Number(value.toFixed(8))===value?value.toFixed(8):''):value;if(typeof s!=='string'||!/^\d{1,15}(?:\.\d{1,8})?$/.test(s))throw Error('账本金额或费用精度不可核验');const [whole,fraction='']=s.split('.');return BigInt(whole)*SCALE+BigInt(fraction.padEnd(8,'0'));};
const decimal=(value:bigint)=>{const sign=value<0n?'-':'',n=value<0n?-value:value,fraction=(n%SCALE).toString().padStart(8,'0').replace(/0+$/,'');return sign+(n/SCALE).toString()+(fraction?'.'+fraction:'');};
const canonical=(x:any):string=>Array.isArray(x)?`[${x.map(canonical).join(',')}]`:x&&typeof x==='object'?`{${Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`:JSON.stringify(x);
const hash=(x:unknown)=>createHash('sha256').update(canonical(JSON.parse(JSON.stringify(x)))).digest('hex');
const validHash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

/** Read-only review of already verified account and journal records. No valuation or trade inference. */
export function reviewSimulationJournal({account,history,reservations,currency,evidenceStatuses}:{account:any;history:any;reservations:any;currency?:string;evidenceStatuses?:Record<string,'verified'|'needs_review'>}){
 if(!account||!history||!reservations||account.accountId!==history.accountId||account.accountId!==reservations.accountId||!validHash(account.accountHash)||account.accountHash!==history.accountHash||account.accountHash!==reservations.accountHash||!Number.isSafeInteger(account.revision)||account.revision!==history.revision||account.revision!==reservations.journalRevision||!Array.isArray(history.entries)||history.entries.length!==history.revision||!Array.isArray(reservations.events)||history.entries.length>1000)throw Error('模拟账户或账本版本不一致');
 const accountCurrency=currency||history.entries[0]?.result?.currency||null;if(accountCurrency!==null&&(typeof accountCurrency!=='string'||!/^[A-Z]{3,8}$/.test(accountCurrency)))throw Error('模拟账户币种不可核验');
 const active:any[]=[],rows:any[]=[];let previousCash:bigint|null=null;const byHash=new Map<string,any>();
 for(const [index,entry] of history.entries.entries()){
  if(!entry||entry.revision!==index+1||!validHash(entry.contentHash)||byHash.has(entry.contentHash)||entry.input?.accountId!==account.accountId||!entry.before||!entry.after||!entry.result||entry.result.currency!==accountCurrency||!entry.result.snapshot||typeof entry.result.snapshot.id!=='string'||!validHash(entry.result.snapshot.contentHash))throw Error('账本记录或证据不可核验');
  const before=units(entry.before.cash),after=units(entry.after.cash);if(previousCash!==null&&before!==previousCash)throw Error('账本现金余额不连续');previousCash=after;let side:string|null=null,fees:bigint|null=null,quantity:string|null=null;let fills:Array<{price:string|null;quantity:string|null;fee:string|null;time:number|null}>=[];
  if(entry.kind==='reversal'){const original=active.pop();if(!original||original.contentHash!==entry.targetHash||typeof entry.reversalReason!=='string'||!entry.reversalReason.trim())throw Error('账本撤销顺序不可核验');original.active=false;}
  else if(entry.kind==='fill'||entry.kind===undefined){
   const linked=entry.kind==='fill'?reservations.events.find((event:any)=>event.kind==='fill'&&event.contentHash===entry.targetHash):null;if(entry.kind==='fill'&&(!linked||linked.input?.evidenceId!==entry.result.snapshot.id||linked.hold?.accountId!==undefined&&linked.hold.accountId!==account.accountId))throw Error('冻结成交证据关联不可核验');
   const eventTime=linked?.eventAt===linked?.input?.asOf?parseEvidenceTimestamp(linked?.eventAt):NaN;
   const linkedTime=Number.isSafeInteger(eventTime)&&eventTime>=0&&eventTime===entry.after.lastEvaluateUntil?eventTime:null;
   side=entry.kind==='fill'?linked.hold?.side:entry.input.side;if(!['buy','sell'].includes(side||''))throw Error('账本方向不可核验');const result=entry.result.result;if(result?.filledQuantity!==undefined&&result?.filledQuantity!==null)quantity=decimal(units(result.filledQuantity));if(Array.isArray(result?.fills)){if(result.fills.length>200)throw Error('模拟成交档位超出上限');fills=result.fills.map((fill:any)=>({price:fill.price===undefined||fill.price===null?null:decimal(units(fill.price)),quantity:fill.quantity===undefined||fill.quantity===null?null:decimal(units(fill.quantity)),fee:fill.fee===undefined||fill.fee===null?null:decimal(units(fill.fee)),time:Number.isSafeInteger(fill.time)&&fill.time>=0?fill.time:linkedTime}));}
   if(entry.kind==='fill'){if(result?.fees!==undefined&&result?.fees!==null)fees=units(result.fees);}else if(Array.isArray(result?.fills)&&result.fills.length&&result.fills.every((fill:any)=>fill.fee!==undefined&&fill.fee!==null))fees=result.fills.reduce((sum:bigint,fill:any)=>sum+units(fill.fee),0n);
   if(side==='buy'&&after>before||side==='sell'&&after<before)throw Error('模拟现金方向不可核验');
  }else throw Error('账本记录类型不可核验');
  const verification=entry.kind==='reversal'?'not_applicable':evidenceStatuses&&Object.prototype.hasOwnProperty.call(evidenceStatuses,entry.contentHash)&&['verified','needs_review'].includes(evidenceStatuses[entry.contentHash])?evidenceStatuses[entry.contentHash]:'unknown';
  const row={revision:entry.revision,contentHash:entry.contentHash,kind:entry.kind||'replay',targetHash:entry.kind==='reversal'?entry.targetHash:null,reason:entry.kind==='reversal'?entry.reversalReason:'未保存独立决策理由',market:entry.input.market,instrument:entry.input.instrument,side,quantity,fills,currency:accountCurrency,cashChange:decimal(after-before),fees:fees===null?null:decimal(fees),evidence:{id:entry.result.snapshot.id,hash:entry.result.snapshot.contentHash,verification},confirmedAt:entry.confirmedAt,active:entry.kind!=='reversal'};
  rows.push(row);byHash.set(entry.contentHash,row);if(entry.kind!=='reversal')active.push(row);
 }
 const currentCash=units(account.cash);if(previousCash!==null&&previousCash!==currentCash||history.activeTargetHash!==(active.at(-1)?.contentHash||null))throw Error('模拟账本余额或有效记录不一致');
 const activeFees=active.every(row=>row.fees!==null)?decimal(active.reduce((sum,row)=>sum+units(row.fees),0n)):null,body={version:1,accountId:account.accountId,accountHash:account.accountHash,journalRevision:account.revision,currency:accountCurrency,cash:account.cash,dataStatus:rows.length?'partial':'empty',rows,recordedFees:activeFees,realizedPnl:null,equity:null,dividends:null,corporateActions:null,executionEnabled:false,orderChanges:0,reason:'仅复盘已保存的模拟记录和明确费用；引用核验只检查保存证据是否一致，不证明来源真实性或当前新鲜度。独立决策理由、收益、当前估值、股息与公司行动缺失时保持未知，不推算成交或汇率。'};
 return {...body,contentHash:hash(body)};
}
