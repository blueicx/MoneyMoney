import {createHash} from 'node:crypto';
import type {DataLakeCatalog} from '../storage/data-lake';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import {calculateSimulationLotAttribution} from './simulation-lot-attribution';
import type {reviewSimulationJournal} from './simulation-journal-review';

const SCALE=100000000n, maxAmount=10n**23n-1n;
const hex=/^[a-f0-9]{64}$/;
const idPattern=/^[a-zA-Z0-9_-]{1,64}$/;
const refPattern=/^snapshot_observed_[a-zA-Z0-9_-]{1,128}$/;
const symbolPattern=/^(?:stock:(?:us|nasdaq|nyse):[A-Z0-9.-]{1,20}|crypto:binance:[A-Z0-9]{1,30})$/;
type Market='stocks'|'crypto';
type Ref={instrument:string;id:string;contentHash:string};
type Mark={ref:Ref;market:Market;currency:string;adjustment:string;price:string;priceAt:string;snapshotAsOf:string;availableAt:string;source:string};
type Account={accountId:string;accountHash:string;revision:number;cash:string;lastEvaluateUntil:number|null;positions:{instrument:string;market:string;quantity:string}[]};
type Profile={contentHash:string;createdAt:string;account:{accountId:string;currency:string;cash:string}};
type Context={account:Account;profile:Profile;review:ReturnType<typeof reviewSimulationJournal>};
type ActionEvidence={action:{kind:string;effectiveAt:string};contentHash:string};
type PositionAttribution={instrument:string;market:Market;currency:string;quantity:string;mark:Mark|null;markValue:string|null;
 realizedNet:string|null;unrealizedNet:string|null;priceContribution:string|null;feeContribution:string|null;netContribution:string|null;
 corporateActions:ActionEvidence[];dividends:null;reason:string|null};
type Dependencies={getContext:(id:string)=>Context;loadMark:(ref:Ref)=>Promise<Mark|null>;
 corporateActions:(input:{market:'stocks';instrument:string;asOf:string})=>{coverage:'partial';records:ActionEvidence[]};
 getVersion?:(id:string)=>Pick<Account,'accountHash'|'revision'>};
function parse(value:unknown,signed=false){
 if(typeof value!=='string'||!(signed?/^-?\d{1,15}(?:\.\d{1,8})?$/:/^\d{1,15}(?:\.\d{1,8})?$/).test(value))throw Error('模拟账本金额或数量不可核验');
 const negative=value.startsWith('-'),[whole,fraction='']=(negative?value.slice(1):value).split('.');
 const n=BigInt(whole)*SCALE+BigInt(fraction.padEnd(8,'0'));return negative?-n:n;
}
function decimal(n:bigint){
 const value=n<0n?-n:n;
 if(value>maxAmount)throw Error('模拟归因金额超出精度范围');
 const fraction=(value%SCALE).toString().padStart(8,'0').replace(/0+$/,'');
 return `${n<0n?'-':''}${value/SCALE}${fraction?'.'+fraction:''}`;
}
const matchKeys=(value:unknown,keys:string[]):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
const marketFor=(instrument:string):Market=>instrument.startsWith('stock:')?'stocks':'crypto';
const storedTime=(value:unknown)=>value instanceof Date?value.getTime():parseEvidenceTimestamp(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(String(value??''))?String(value).replace(' ','T')+'Z':String(value??''));
const iso=(time:number)=>new Date(time).toISOString();

export function listSimulationMarkReferences(account:Account,catalog:Pick<DataLakeCatalog,'resolveInstrument'|'listSnapshots'>,asOfTo?:string){
 const positions=account.positions.slice(0,20).map(position=>{
  const {instrument,quantity}=position,market=marketFor(instrument);
  const identity=market===position.market&&symbolPattern.test(instrument)?catalog.resolveInstrument(market,instrument):null;
  const refs=identity?.id===instrument?catalog.listSnapshots({market,instrument:identity.symbol,limit:50,asOfTo}).filter(
   row=>row.dataset==='bars'&&refPattern.test(row.id)&&hex.test(row.contentHash)
  ).slice(0,12).map(row=>({id:row.id,contentHash:row.contentHash,asOf:row.asOf,timeframe:row.timeframe,source:row.source})):[];
  return {instrument,market,quantity,refs};
 });
 return {accountId:account.accountId,revision:account.revision,positions,omitted:account.positions.length-positions.length};
}

/** Read an explicit observed snapshot without acquiring data or minting a new snapshot. */
export async function readSimulationMark(ref:Ref,catalog:Pick<DataLakeCatalog,'getSnapshot'|'resolveInstrument'|'readSnapshotBarsExact'>):Promise<Mark|null>{
 try{
  const market=marketFor(ref.instrument),snapshot=catalog.getSnapshot(ref.id),instrument=catalog.resolveInstrument(market,ref.instrument);
  if(!snapshot||snapshot.dataset!=='bars'||snapshot.contentHash!==ref.contentHash||snapshot.market!==market||
   instrument?.id!==ref.instrument||snapshot.instrument!==instrument.symbol)return null;
  const saved=await catalog.readSnapshotBarsExact(snapshot,{maxRows:6000,maxFileBytes:16*1024*1024});
  if(saved.dataStatus!=='historical'||saved.snapshot.id!==ref.id||saved.snapshot.contentHash!==ref.contentHash||
   saved.adjustment!=='unadjusted'||!saved.currency||!saved.source)return null;
  const row=saved.rows.at(-1),priceAt=storedTime(row?.timestamp),published=storedTime(row?.published_at);
  const available=parseEvidenceTimestamp(row?.availabilityObservedAt),asOf=parseEvidenceTimestamp(snapshot.asOf),price=Number(row?.close);
  if(!(Number.isFinite(price)&&price>0&&price<1e15)||![priceAt,published,available,asOf].every(Number.isFinite)||
   priceAt>published||published>available||available>asOf)return null;
  const fixed=price.toFixed(8);if(parse(fixed)===0n)return null;
  return {ref,market,currency:saved.currency,adjustment:saved.adjustment,price:decimal(parse(fixed)),priceAt:iso(priceAt),
   snapshotAsOf:iso(asOf),availableAt:iso(available),source:saved.source};
 }catch{return null;}
}

/** Decompose this revision's marked simulated cash and positions without updating a ledger. */
export async function previewSimulationMarkAttribution(input:unknown,deps:Dependencies,now=Date.now()){
 if(!matchKeys(input,['accountId','asOf','refs','journalRevision'])||typeof input.accountId!=='string'||!idPattern.test(input.accountId)||
  typeof input.journalRevision!=='number'||!Number.isSafeInteger(input.journalRevision)||input.journalRevision<0||
  !Array.isArray(input.refs)||input.refs.length>20)throw Error('模拟归因请求或字段无效');
 const asOf=input.asOf===undefined?now:parseEvidenceTimestamp(input.asOf);
 if(!Number.isFinite(asOf)||asOf>now)throw Error('模拟归因截止时间无效');
 const refs=new Map<string,Ref>(),ids=new Set<string>();
 for(const row of input.refs){
  if(!matchKeys(row,['instrument','id','contentHash'])||typeof row.instrument!=='string'||!symbolPattern.test(row.instrument)||
   typeof row.id!=='string'||!refPattern.test(row.id)||typeof row.contentHash!=='string'||!hex.test(row.contentHash)||
   refs.has(row.instrument)||ids.has(row.id))throw Error('保存快照须明确绑定唯一的标的、ID 和 Hash');
  refs.set(row.instrument,{instrument:row.instrument,id:row.id,contentHash:row.contentHash});ids.add(row.id);
 }
 const {account,profile,review}=deps.getContext(input.accountId),currency=profile.account.currency;
 if(account.revision!==input.journalRevision)throw Error('模拟账本版本已变化，请重新读取估值引用');
 if(account.accountId!==input.accountId||profile.account.accountId!==account.accountId||review.accountId!==account.accountId||
  review.journalRevision!==account.revision||profile.contentHash!==account.accountHash||review.accountHash!==account.accountHash||
  review.currency!==currency||parse(review.cash)!==parse(account.cash)||!Array.isArray(account.positions)||account.positions.length>1000)
  throw Error('模拟账户、现金或账本版本不一致');
 const confirmations=[profile.createdAt,...review.rows.map(row=>row.confirmedAt)].map(parseEvidenceTimestamp);
 if(confirmations.some(time=>!Number.isFinite(time)||time>asOf)||
  account.lastEvaluateUntil!==null&&(!Number.isFinite(account.lastEvaluateUntil)||account.lastEvaluateUntil>asOf))
  throw Error('当前账户包含截止时间以后的确认或模拟记录，不能回填历史账户');
 const holdings=new Map<string,bigint>();
 for(const row of account.positions){
  if(!symbolPattern.test(row.instrument)||marketFor(row.instrument)!==row.market||holdings.has(row.instrument))throw Error('模拟账户持仓身份不可核验');
  const quantity=parse(row.quantity);if(!quantity)throw Error('模拟账户持仓数量必须为正');holdings.set(row.instrument,quantity);
 }
 if([...refs].some(([key])=>!holdings.has(key)))throw Error('所选快照不属于当前有效持仓');
 const fifo=calculateSimulationLotAttribution(review,{method:'fifo'}),cashChanges=new Map<string,bigint>(),fees=new Map<string,bigint|null>();
 const firstFill=new Map<string,number>(),missingFillTimes=new Set<string>();
 for(const row of review.rows.filter(row=>row.active&&row.kind!=='reversal')){
  cashChanges.set(row.instrument,(cashChanges.get(row.instrument)||0n)+parse(row.cashChange,true));
  const old=fees.get(row.instrument);fees.set(row.instrument,row.fees===null||old===null?null:(old||0n)+parse(row.fees));
  for(const fill of row.fills){
   if(fill.time===null)missingFillTimes.add(row.instrument);
   else firstFill.set(row.instrument,Math.min(firstFill.get(row.instrument)??Infinity,fill.time));
  }
 }
 if([...cashChanges.values()].reduce((sum,value)=>sum+value,0n)!==parse(account.cash)-parse(profile.account.cash))
  throw Error('现金变化与有效模拟成交不一致');
 let markedValue=0n,netSum=0n,grossSum=0n,valued=0,usableGroups=0;
 const positions:PositionAttribution[]=[];
 for(const group of fifo.groups){
  const {instrument,market}=group,quantity=holdings.get(instrument)||0n;
  const candidate=refs.get(instrument),feesPaid=fees.get(instrument)??null;
  const corporateActions:ActionEvidence[]=[];let reason:string|null=null,mark:Mark|null=null,markValue:bigint|null=quantity?null:0n;
  let net:bigint|null=null,unrealized:bigint|null=null;
  if(group.modelStatus!=='available'||group.remainingQuantity===null||group.remainingBasis===null||
   parse(group.remainingQuantity)!==quantity||feesPaid===null){
   reason='保存成交、费用或持仓批次不可核验';
  }else if(quantity>0n){
   if(!candidate)reason='未选择固定价格快照';
   else{
    const loaded=await deps.loadMark(candidate),priceTime=parseEvidenceTimestamp(loaded?.priceAt),
     available=parseEvidenceTimestamp(loaded?.availableAt),snapshotAsOf=parseEvidenceTimestamp(loaded?.snapshotAsOf);
    if(!loaded||loaded.ref.instrument!==instrument||loaded.ref.id!==candidate.id||loaded.ref.contentHash!==candidate.contentHash||
     loaded.market!==market||loaded.currency!==currency||loaded.adjustment!=='unadjusted'||!loaded.source||
     ![priceTime,available,snapshotAsOf].every(Number.isFinite)||priceTime<(account.lastEvaluateUntil??0)||
     priceTime>available||available>snapshotAsOf||snapshotAsOf>asOf){
     reason='快照身份、币种、未复权价格或账本时点无法对齐';
    }else{
     if(market==='stocks'){
      try{
       const earliest=firstFill.get(instrument),actions=deps.corporateActions({market:'stocks',instrument,asOf:iso(asOf)});
       if(earliest===undefined||missingFillTimes.has(instrument))reason='保存成交缺少公司行动对照所需时点';
       else for(const record of actions.records){
        const actionAt=parseEvidenceTimestamp(record.action.effectiveAt);
        if(!Number.isFinite(actionAt)||!hex.test(record.contentHash)){reason='公司行动时点或版本不可核验';break;}
        if(actionAt<earliest||actionAt>asOf)continue;
        corporateActions.push(record);
        if(['split','symbol-change','delisting'].includes(record.action.kind))reason='公司行动可能改变股数、标的或可估值性，需先对账';
       }
      }catch{reason='公司行动证据暂不可核验';}
     }
     if(reason===null){
      const price=parse(loaded.price);if(price<=0n)reason='保存价格无效';
      else{
       const value=quantity*price/SCALE;
       if(value>maxAmount)reason='标的估值超出金额范围';
       else {mark=loaded;markValue=value;valued++;}
      }
     }
    }
   }
  }
  if(reason===null&&markValue!==null&&feesPaid!==null){
   net=(cashChanges.get(instrument)||0n)+markValue;
   unrealized=markValue-parse(group.remainingBasis!);
   if(net!==unrealized+(group.realizedTradePnl===null?0n:parse(group.realizedTradePnl,true)))throw Error('批次价差与模拟现金归因不一致');
   markedValue+=markValue;netSum+=net;grossSum+=net+feesPaid;usableGroups++;
  }
  positions.push({instrument,market,currency,quantity:decimal(quantity),mark,markValue:markValue===null?null:decimal(markValue),
   realizedNet:group.realizedTradePnl,unrealizedNet:unrealized===null?null:decimal(unrealized),
   priceContribution:net===null?null:decimal(net+feesPaid!),feeContribution:feesPaid===null?null:decimal(-feesPaid),
   netContribution:net===null?null:decimal(net),corporateActions,dividends:null,reason});
 }
 if([...holdings.keys()].some(key=>!positions.some(row=>row.instrument===key)))throw Error('模拟持仓缺少匹配的有效保存成交');
 const current=deps.getVersion?.(account.accountId);
 if(current&&(current.accountHash!==account.accountHash||current.revision!==account.revision))throw Error('模拟账户版本已变化，请重新预览');
 const complete=valued===holdings.size&&usableGroups===positions.length;
 const body={schemaVersion:1,accountId:account.accountId,accountHash:account.accountHash,reviewHash:review.contentHash,revision:account.revision,
  asOf:iso(asOf),currency,positions,coverage:{openPositions:holdings.size,valued,partial:!complete,corporateActions:'partial'},
  totals:{cash:account.cash,pricedSubtotal:decimal(markedValue),equity:complete?decimal(parse(account.cash)+markedValue):null,
   priceContribution:complete?decimal(grossSum):null,feeContribution:review.recordedFees===null?null:decimal(-parse(review.recordedFees)),
   netContribution:complete?decimal(netSum):null,dividends:null,totalReturn:null},
  executionEnabled:false,orderChanges:0,
  reason:'仅对当前模拟账本版本使用明确选择的历史未复权价格；估值金额按八位小数向下舍入。价格贡献与已记费用分开，FIFO 已实现价差含分摊费用。未补记股息、公司行动、税金、汇率或真实滑点，不代表完整收益。'};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
