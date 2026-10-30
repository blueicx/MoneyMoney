import {createHash} from 'node:crypto';
import {assessOptionQuoteQuality,calculateProtectivePutScenario,type OptionScenarioParameters,type OptionRow} from './options-market';
import {latestRebalanceRows} from './portfolio-rebalancing';
import type {BalanceObservations} from './portfolio-balance-observations';
import type {PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {SavedOptionChain} from './saved-stress-scenarios';

export type HedgeInput={
 accountSource:string;
 accountId:string;
 balanceId:string;
 market:'stocks'|'crypto';
 instrument:string;
 shockPct:string|number;
 reducePct:string|number;
 feeBps?:string|number;
 option?:{
  snapshotId:string;
  contract:string;
  contracts:string|number;
  multiplier:string|number;
  elapsedDays:string|number;
  ivShiftPctPoints:string|number;
  ratePct:string|number;
  dividendYieldPct:string|number;
  feePerContractUsd:string|number;
 };
};

const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const decimalValue=(value:unknown,label:string,min:number,max:number)=>{
 const text=typeof value==='number'?String(value):String(value??'').trim();
 if(!/^-?(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(text))throw Error(`${label}必须是有效十进制数`);
 const parsed=Number(text);if(!Number.isFinite(parsed)||parsed<min||parsed>max)throw Error(`${label}必须在 ${min}–${max} 范围内`);return parsed;
};
const integerValue=(value:unknown,label:string,min:number,max:number)=>{
 const parsed=decimalValue(value,label,min,max);if(!Number.isSafeInteger(parsed))throw Error(`${label}必须是整数`);return parsed;
};
const format=(value:number,digits=8)=>{if(!Number.isFinite(value))throw Error('对冲结果超出数值范围');const result=Number(value.toFixed(digits));return Object.is(result,-0)?0:result;};
const stable=(value:unknown):string=>{
 const serialized=JSON.stringify(value);if(serialized===undefined)throw Error('内容不能序列化');
 const encode=(item:any):string=>Array.isArray(item)?`[${item.map(encode).join(',')}]`:item&&typeof item==='object'?`{${Object.entries(item).sort(([left],[right])=>left.localeCompare(right)).map(([key,field])=>`${JSON.stringify(key)}:${encode(field)}`).join(',')}}`:JSON.stringify(item);
 return encode(JSON.parse(serialized));
};
const hash=(value:unknown)=>createHash('sha256').update(stable(value)).digest('hex');
const safe=(value:number,label:string)=>{if(!Number.isFinite(value))throw Error(`${label}超出数值范围`);return value;};

function validateInput(input:HedgeInput){
 const keys=['accountSource','accountId','balanceId','market','instrument','shockPct','reducePct','feeBps','option'];
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key)))throw Error('对冲请求字段无效');
 for(const key of ['accountSource','accountId','balanceId','instrument'] as const)if(typeof input[key]!=='string'||!input[key].trim()||input[key].length>240)throw Error('账户、余额观察或标的引用无效');
 if(!['stocks','crypto'].includes(input.market))throw Error('对冲市场无效');
 if(input.option!==undefined){
  if(!input.option||typeof input.option!=='object'||Array.isArray(input.option)||Object.keys(input.option).some(key=>!['snapshotId','contract','contracts','multiplier','elapsedDays','ivShiftPctPoints','ratePct','dividendYieldPct','feePerContractUsd'].includes(key)))throw Error('期权对冲字段无效');
  if(typeof input.option.snapshotId!=='string'||!input.option.snapshotId||input.option.snapshotId.length>240||typeof input.option.contract!=='string'||!input.option.contract||input.option.contract.length>120)throw Error('需要明确的已保存期权快照与合约身份');
 }
}

export function previewPortfolioHedging(
 imports:PortfolioImportLedgerStore,
 balances:BalanceObservations,
 input:HedgeInput,
 deps:{loadOptionSnapshot?:(id:string)=>SavedOptionChain|null;isRegisteredOptionIdentity?:(identity:string)=>boolean;now?:()=>number}={},
){
 validateInput(input);
 const accountSource=input.accountSource.trim(),accountId=input.accountId.trim(),balanceId=input.balanceId.trim(),market=input.market,instrument=input.instrument.trim();
 if((market==='stocks'&&!instrument.startsWith('stock:'))||(market==='crypto'&&!instrument.startsWith('crypto:')))throw Error('持仓标的身份与所选市场不一致');
 const shockPct=decimalValue(input.shockPct,'价格冲击',-20,0),reducePct=decimalValue(input.reducePct,'减仓比例',0,100),feeBps=decimalValue(input.feeBps??0,'减仓费用',0,10000);
 const current=imports.current(accountSource,accountId),version=current.version;if(!version)throw Error('该账户没有已确认的导入版本');
 const balance=balances.list(accountSource,accountId).records.find(row=>row.id===balanceId);if(!balance)throw Error('余额观察不存在或不属于该账户');
 if(balance.accountStatus!=='current'||balance.preview.account.id!==version.id||balance.preview.account.number!==version.number||balance.preview.account.contentHash!==version.contentHash)throw Error('余额观察未绑定当前导入账户版本，请重新记录余额');
 const currency=balance.preview.currency;if(!/^[A-Z]{3,8}$/.test(currency)||balance.preview.balanceBasis!=='total')throw Error('对冲比较需要同币种、总现金口径的余额观察');
 const position=latestRebalanceRows(version.rows,accountSource,accountId,market,currency).find(row=>row.instrument===instrument);if(!position)throw Error('当前导入版本没有所选持仓');
 const cash=decimalValue(balance.preview.amount,'现金余额',0,1e18),quantity=decimalValue(position.quantity,'持仓数量',Number.MIN_VALUE,1e18),price=decimalValue(position.price,'持仓价格',Number.MIN_VALUE,1e18),positionValue=quantity*price,frozenPrice=price*(1+shockPct/100),positionShockPnl=(frozenPrice-price)*quantity;
 safe(positionValue,'持仓敞口');safe(frozenPrice,'冲击后价格');safe(positionShockPnl,'持仓冲击结果');
 const reductionSoldQuantity=safe(quantity*reducePct/100,'假设卖出数量'),reductionCash=safe(reductionSoldQuantity*price,'假设卖出金额'),reductionFee=safe(reductionCash*feeBps/10000,'减仓费用'),reductionPnl=safe((frozenPrice-price)*(quantity-reductionSoldQuantity)-reductionFee,'减仓后损益');
 const lossMagnitude=Math.max(0,-positionShockPnl),cashCoveragePct=lossMagnitude?Math.min(100,cash/lossMagnitude*100):0;
 const scenarios:any[]=[{
  id:'reduce',label:'减仓',status:'modeled',quantityAfter:format(quantity-reductionSoldQuantity),cashRaised:format(Math.max(0,reductionCash-reductionFee)),cost:format(reductionFee),modeledPnl:format(reductionPnl),lossReductionVsBaseline:format(safe(reductionPnl-positionShockPnl,'减仓风险变化')),coveragePct:format(reducePct),remainingExposure:format(Math.abs(frozenPrice*(quantity-reductionSoldQuantity))),reason:'按冻结持仓价格先卖出选定比例，扣除用户输入费用；不表示能够按该价格成交。'
 },{
  id:'cash',label:'保留现金',status:'modeled',quantityAfter:format(quantity),cashRaised:0,cost:0,modeledPnl:format(positionShockPnl),lossReductionVsBaseline:0,coveragePct:format(cashCoveragePct),remainingExposure:format(Math.abs(frozenPrice*quantity)),cashBuffer:format(cash),reason:'现金是损失缓冲，不抵消持仓市值损失；覆盖率为现金相对本次未实现损失的假设比例。'
 }];
 const unavailable:string[]=[];
 if(!input.option){unavailable.push('未选择已保存保护性看跌期权，期权方案不可比较');scenarios.push({id:'protective-option',label:'保护性看跌期权',status:'unavailable',reason:unavailable[0]});}
 else if(market!=='stocks')throw Error('保护性期权模型只支持现金股票，不能用于虚拟币现货');
 else if(currency!=='USD'){unavailable.push('保护性期权模型只支持美元现金股票');scenarios.push({id:'protective-option',label:'保护性看跌期权',status:'unavailable',reason:unavailable[0]});}
 else{
  const selection=input.option,contracts=integerValue(selection.contracts,'期权合约数',1,10000),multiplier=integerValue(selection.multiplier,'合约乘数',1,10000);
  const scenario:OptionScenarioParameters={
   spotShockPct:shockPct,
   elapsedDays:decimalValue(selection.elapsedDays,'经过天数',0,36500),
   ivShiftPctPoints:decimalValue(selection.ivShiftPctPoints,'IV冲击',-25,25),
   ratePct:decimalValue(selection.ratePct,'利率',-10,30),
   dividendYieldPct:decimalValue(selection.dividendYieldPct,'股息率',0,30),
   feePerContractUsd:decimalValue(selection.feePerContractUsd,'每张合约费用',0,1000),
  };
  const chain=deps.loadOptionSnapshot?.(selection.snapshotId);
  try{
   if(!chain||chain.id!==selection.snapshotId||chain.underlyingMarket!=='stocks'||hash(chain.snapshot)!==chain.contentHash)throw Error('已保存期权链快照不可用或Hash校验失败');
   const chainFetchedAt=Date.parse(chain.fetchedAt),snapshotFetchedAt=Date.parse(chain.snapshot.fetchedAt),nowMs=(deps.now||Date.now)();
   if(!Number.isFinite(chainFetchedAt)||!Number.isFinite(snapshotFetchedAt)||chainFetchedAt!==snapshotFetchedAt)throw Error('已保存期权链快照时间不一致');
   if(!Number.isFinite(nowMs)||chainFetchedAt>nowMs)throw Error('期权快照时间来自未来或当前时间无效');
   if(nowMs-chainFetchedAt>300000)throw Error('期权快照已过期，请选择五分钟内保存的快照');
   const asset=instrument.split(':').at(-1)?.toUpperCase();if(!asset||chain.snapshot.asset.toUpperCase()!==asset)throw Error('期权链标的与当前持仓不一致');
   if(deps.isRegisteredOptionIdentity&&!deps.isRegisteredOptionIdentity(chain.instrument))throw Error('期权链身份未登记');
   const found:Array<OptionRow&{expiryMs:number}>=(chain.snapshot.expiries||[]).flatMap(expiry=>(expiry.rows||[]).map(row=>({...row,expiryMs:expiry.expiryMs}))).filter(row=>row.instrumentName===selection.contract);
   if(found.length!==1)throw Error('保护性合约必须唯一存在于所选快照');
   const sourceRow=found[0],spreadPct=finite(sourceRow.bidPrice)&&finite(sourceRow.askPrice)&&sourceRow.bidPrice>0&&sourceRow.askPrice>=sourceRow.bidPrice?(sourceRow.askPrice-sourceRow.bidPrice)/((sourceRow.askPrice+sourceRow.bidPrice)/2)*100:null,quality=assessOptionQuoteQuality({...sourceRow,spreadPct}),savedQuoteTime=sourceRow.quoteTime||null,referenceQuoteTime=savedQuoteTime||chain.fetchedAt,quoteTime=Date.parse(referenceQuoteTime),row={...sourceRow,spreadPct,quoteTime:referenceQuoteTime,quoteQuality:quality},fetchedAt=chainFetchedAt;
   if(!Number.isFinite(fetchedAt)||!Number.isFinite(chain.snapshot.spot)||chain.snapshot.spot<=0)throw Error('已保存期权快照时间或标的价格无效');
   if(chain.snapshot.spot!==price)throw Error('持仓观察与期权快照的标的价格不一致，不能混合计算损益');
   if(row.optionType!=='put'||!finite(row.strike)||row.strike<=0)throw Error('保护性合约必须是具有有效行权价的看跌期权');
   if(!row.instrumentName||!Number.isFinite(quoteTime)||quoteTime>fetchedAt||nowMs-quoteTime>300000||quality.status!=='quoted'||!finite(row.bidPrice)||!finite(row.askPrice)||row.askPrice<=0)throw Error('保护性合约报价缺失、过期或质量不足');
   if(!Number.isFinite(row.expiryMs)||row.expiryMs<=nowMs)throw Error('保护性合约已到期或期限无效');
   const option=calculateProtectivePutScenario({spot:chain.snapshot.spot,multiplier,legs:[{row,action:'buy',contracts}],nowMs:fetchedAt,underlyingSymbol:chain.snapshot.asset,scenario});
   const coveredUnderlying=safe(contracts*multiplier,'期权覆盖数量'),coveragePct=quantity?safe(Math.min(100,coveredUnderlying/quantity*100),'期权覆盖率'):0,modeledPnl=safe(positionShockPnl+option.pnlUsd,'期权组合冲击结果'),optionCost=safe(option.entryPremiumUsd+option.entryFeesUsd,'期权成本'),positionSpotDifferencePct=safe((chain.snapshot.spot-price)/price*100,'期权快照价格差'),fundingShortfall=Math.max(0,optionCost-cash),excessCoverage=Math.max(0,coveredUnderlying-quantity);
   scenarios.push({
    id:'protective-option',label:'保护性看跌期权',status:'modeled',quantityAfter:format(quantity),cashRaised:0,cost:format(optionCost),modeledPnl:format(modeledPnl),lossReductionVsBaseline:format(safe(modeledPnl-positionShockPnl,'期权风险变化')),coveragePct:format(coveragePct),remainingExposure:null,reason:`欧式BSM近似，以快照抓取时点为估值基准；名义覆盖不等于风险消除，剩余敞口未估算。${excessCoverage>0?'合约名义数量超过持仓，超额部分具有独立期权风险。':''}${fundingShortfall>0?'所选现金余额不足以支付期权成本。':''}${savedQuoteTime?'':'来源报价时间未知，仅以抓取时间作为估值参考。'}不代表可成交、可提前行权或能完成指派保护。`,
    option:{contract:row.instrumentName,snapshotId:chain.id,snapshotHash:chain.contentHash,fetchedAt:chain.fetchedAt,valuationAt:chain.fetchedAt,quoteTime:savedQuoteTime,quoteReferenceTime:referenceQuoteTime,quoteTimeBasis:savedQuoteTime?'saved-row':'capture',bid:row.bidPrice,ask:row.askPrice,impliedVolPct:row.impliedVolPct,contracts,multiplier,coveredUnderlying:format(coveredUnderlying),excessCoverage:format(excessCoverage),fundingStatus:fundingShortfall>0?'insufficient':'unknown',fundingShortfall:format(fundingShortfall),snapshotSpot:chain.snapshot.spot,positionPrice:format(price),spotDifferencePct:format(positionSpotDifferencePct),modelValueUsd:option.modelValueUsd,pnlUsd:option.pnlUsd,entryPremiumUsd:option.entryPremiumUsd,entryFeesUsd:option.entryFeesUsd,greeks:option.greeks,assumptions:option.assumptions},
   });
  }catch(error){
   const reason=error instanceof Error?error.message:'保护性期权模型不可用';unavailable.push(reason);scenarios.push({id:'protective-option',label:'保护性看跌期权',status:'unavailable',reason});
  }
 }
 const baseline={id:'baseline',label:'不操作',status:'modeled',quantityAfter:format(quantity),cashRaised:0,cost:0,modeledPnl:format(positionShockPnl),lossReductionVsBaseline:0,coveragePct:0,remainingExposure:format(Math.abs(frozenPrice*quantity)),reason:'仅按用户输入价格冲击重估当前冻结持仓，不包含实际成交或对冲。'};
 const positionAt=Date.parse(position.asOf),balanceAt=Date.parse(balance.preview.observedAt),modeledOption=scenarios.find(row=>row.id==='protective-option'&&row.status==='modeled'),optionAt=modeledOption?Date.parse(modeledOption.option.fetchedAt):null;
 const positionBalanceAligned=positionAt===balanceAt,optionAligned=optionAt===null||optionAt===positionAt,timingStatus=positionBalanceAligned&&optionAligned?'aligned':'partial';
 const timingReason=timingStatus==='aligned'?'所用持仓、余额及期权快照观察时点一致。':[!positionBalanceAligned?'余额与持仓观察时点不同':'',!optionAligned?'期权快照与持仓观察时点不同':''].filter(Boolean).join('；')+'；结果保留各项证据，不视为同步账户快照。';
 const body={
  version:1 as const,accountSource,accountId,account:{id:version.id,number:version.number,contentHash:version.contentHash},balance:{id:balance.id,revision:balance.revision,contentHash:balance.contentHash,currency,basis:balance.preview.balanceBasis,observedAt:balance.preview.observedAt,amount:format(cash)},market,instrument,currency,position:{quantity:format(quantity),price:format(price),asOf:position.asOf,rawHash:position.rawHash,value:format(positionValue)},shockPct:format(shockPct),frozenPrice:format(frozenPrice),reducePct:format(reducePct),feeBps:format(feeBps),baseline,scenarios,partial:unavailable.length>0||timingStatus==='partial',unavailable,
  timingStatus,timingReason,
  executionEnabled:false as const,orderChanges:0 as const,fullModel:false as const,
  reason:unavailable.length?'部分方案基于已保存证据完成；缺失或不可用的方案未被估算。':timingStatus==='partial'?'各方案使用已保存证据和明确假设比较；观察时点不同，不代表同步账户快照或可成交方案。':'各方案使用已保存证据和明确假设比较；不代表可成交方案。',
 };
 return {...body,contentHash:hash(body)};
}
