import {createHash} from 'node:crypto';
import type {ImportedPortfolioRow,PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {BalanceObservations} from './portfolio-balance-observations';
import type {MarketId} from './research-contracts';

type Decimal={units:bigint;scale:number};
type RebalanceMarket='stocks'|'crypto';
type RebalanceInput={
 accountSource:string;
 accountId:string;
 balanceId:string;
 market:RebalanceMarket;
 currency:string;
 targets:Record<string,string|number>;
 cashReservePct?:string|number;
 driftThresholdPct?:string|number;
 minAdjustmentAmount?:string|number;
 feeBps?:string|number;
 covariance?:{dataStatus:string;instruments:string[];covariance:number[][]};
};

const marketPattern=/^(stocks|crypto)$/;
const currencyPattern=/^[A-Z]{3,8}$/;
const validUtc=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

function decimal(value:unknown):Decimal {
 if(typeof value==='number'&&(!Number.isFinite(value)||Math.abs(value)>1e18))throw Error('十进制数值无效或超出范围');
 let text=String(value??'').trim();
 const exponent=/^([+-]?)(\d+)(?:\.(\d*))?[eE]([+-]?\d+)$/.exec(text);
 if(exponent){const sign=exponent[1],whole=exponent[2],fraction=exponent[3]||'',power=Number(exponent[4]);if(!Number.isSafeInteger(power)||Math.abs(power)>36)throw Error('十进制指数超出范围');const digits=whole+fraction,point=whole.length+power;if(point<=0)text=sign+'0.'+'0'.repeat(-point)+digits;else if(point>=digits.length)text=sign+digits+'0'.repeat(point-digits.length);else text=sign+digits.slice(0,point)+'.'+digits.slice(point);}
 const match=/^([+-]?)(\d{1,18})(?:\.(\d{1,18}))?$/.exec(text);if(!match)throw Error('需要最多18位整数和18位小数的十进制数值');
 const fraction=(match[3]||'').replace(/0+$/,''),units=BigInt(match[2]+fraction)*(match[1]==='-'?-1n:1n);return {units,scale:fraction.length};
}

function align(left:Decimal,right:Decimal):[Decimal,Decimal]{
 const scale=Math.max(left.scale,right.scale);return [{units:left.units*10n**BigInt(scale-left.scale),scale},{units:right.units*10n**BigInt(scale-right.scale),scale}];
}
function add(left:Decimal,right:Decimal):Decimal{const [a,b]=align(left,right);return {units:a.units+b.units,scale:a.scale};}
function subtract(left:Decimal,right:Decimal):Decimal{const [a,b]=align(left,right);return {units:a.units-b.units,scale:a.scale};}
function multiply(left:Decimal,right:Decimal):Decimal{return {units:left.units*right.units,scale:left.scale+right.scale};}
function percentOf(amount:Decimal,percent:Decimal):Decimal{return {units:multiply(amount,percent).units,scale:multiply(amount,percent).scale+2};}
function feeOf(amount:Decimal,bps:Decimal):Decimal{return {units:multiply(amount,bps).units,scale:multiply(amount,bps).scale+4};}
function format(value:Decimal):string{const negative=value.units<0n,digits=(negative?-value.units:value.units).toString().padStart(value.scale+1,'0');if(!value.scale)return (negative?'-':'')+digits;const fraction=digits.slice(-value.scale).replace(/0+$/,'');return (negative?'-':'')+digits.slice(0,-value.scale)+(fraction?'.'+fraction:'');}
function compare(left:Decimal,right:Decimal){const [a,b]=align(left,right);return a.units<b.units?-1:a.units>b.units?1:0;}
function absolute(value:Decimal):Decimal{return {units:value.units<0n?-value.units:value.units,scale:value.scale};}
function numberValue(value:Decimal){const result=Number(format(value));if(!Number.isFinite(result))throw Error('十进制结果超出显示范围');return result;}
function percentage(amount:Decimal,total:Decimal){return total.units?Number((numberValue(amount)/numberValue(total))*100):null;}
function round(value:number|null,digits=6){return value==null||!Number.isFinite(value)?null:Number(value.toFixed(digits));}

export function latestRebalanceRows(rows:ImportedPortfolioRow[],accountSource:string,accountId:string,market:RebalanceMarket,currency:string){
 const selected=new Map<string,{row:ImportedPortfolioRow;ambiguous:boolean}>();
 for(const row of rows){
  if(!row||row.market!==market||row.currency!==currency||row.accountSource!==accountSource||row.accountId!==accountId)continue;
  if(typeof row.instrument!=='string'||!row.instrument||!Number.isFinite(row.quantity)||row.quantity<=0||!Number.isFinite(row.price)||row.price<=0||!validUtc(row.asOf)||!/^[a-f0-9]{64}$/.test(row.rawHash))throw Error('再平衡持仓证据不可核验');
  const previous=selected.get(row.instrument),time=Date.parse(row.asOf);
  if(!previous||time>Date.parse(previous.row.asOf))selected.set(row.instrument,{row,ambiguous:false});
  else if(time===Date.parse(previous.row.asOf)&&previous.row.rawHash!==row.rawHash)previous.ambiguous=true;
 }
 const ambiguous=[...selected].filter(([,value])=>value.ambiguous).map(([instrument])=>instrument);if(ambiguous.length)throw Error(`同一标的在相同观察时点存在冲突记录：${ambiguous.join('、')}`);
 return [...selected.values()].map(value=>structuredClone(value.row)).sort((left,right)=>left.instrument.localeCompare(right.instrument));
}

function closeEnough(left:string,right:string){return compare(decimal(left),decimal(right))===0;}

/** Explicit target-weight study. It never changes the import or execution ledgers. */
export function previewPortfolioRebalancing(imports:PortfolioImportLedgerStore,balances:BalanceObservations,input:RebalanceInput){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['accountSource','accountId','balanceId','market','currency','targets','cashReservePct','driftThresholdPct','minAdjustmentAmount','feeBps','covariance'].includes(key)))throw Error('再平衡请求字段无效');
 const accountSource=String(input.accountSource||'').trim(),accountId=String(input.accountId||'').trim(),balanceId=String(input.balanceId||'').trim(),market=String(input.market||'') as RebalanceMarket,currency=String(input.currency||'').trim().toUpperCase();
 if(!accountSource||!accountId||accountSource.length>120||accountId.length>120||!marketPattern.test(market)||!currencyPattern.test(currency))throw Error('再平衡账户、市场或币种无效');
 const current=imports.current(accountSource,accountId),version=current.version;if(!version)throw Error('该账户没有已确认的导入版本');
 const history=balances.list(accountSource,accountId),balance=history.records.find(row=>row.id===balanceId);if(!balance)throw Error('余额观察不存在或不属于该账户');
 if(balance.accountStatus!=='current'||balance.preview.account.id!==version.id||balance.preview.account.number!==version.number||balance.preview.account.contentHash!==version.contentHash)throw Error('余额观察未绑定当前导入账户版本，请重新记录余额');
 if(balance.preview.currency!==currency||balance.preview.balanceBasis!=='total')throw Error('再平衡需要同币种、总现金口径的余额观察');
 const rows=latestRebalanceRows(version.rows,accountSource,accountId,market,currency);if(!rows.length)throw Error('当前导入版本没有该市场与币种的可用持仓');
 if(rows.length>50||new Set(rows.map(row=>row.instrument)).size!==rows.length)throw Error('再平衡持仓数量超过限制或身份重复');
 const expected=new Set(rows.map(row=>row.instrument));if(!input.targets||typeof input.targets!=='object'||Array.isArray(input.targets))throw Error('需要为每个持仓填写目标权重');
 const targetKeys=Object.keys(input.targets);if(targetKeys.length!==expected.size||targetKeys.some(key=>!expected.has(key)))throw Error('目标权重必须与当前持仓逐一对应，不能遗漏或加入未知标的');
 const cashReservePct=decimal(input.cashReservePct??'0'),driftThresholdPct=decimal(input.driftThresholdPct??'0'),minAdjustment=decimal(input.minAdjustmentAmount??'0'),feeBps=decimal(input.feeBps??'0');
 if(compare(cashReservePct,decimal(0))<0||compare(cashReservePct,decimal(100))>0)throw Error('现金储备比例必须为0–100%');
 if(compare(driftThresholdPct,decimal(0))<0||compare(driftThresholdPct,decimal(100))>0)throw Error('漂移阈值必须为0–100个百分点');
 if(compare(minAdjustment,decimal(0))<0)throw Error('最小调整额不能为负');
 if(compare(feeBps,decimal(0))<0||compare(feeBps,decimal(10000))>0)throw Error('费用必须为0–10000基点');
 const values=rows.map(row=>({row,value:multiply(decimal(row.quantity),decimal(row.price)),targetPct:decimal(input.targets[row.instrument])}));
 if(values.some(item=>compare(item.targetPct,decimal(0))<0||compare(item.targetPct,decimal(100))>0))throw Error('目标权重必须为0–100%');
 const targetSum=values.map(item=>item.targetPct).reduce(add,decimal(0)),unallocatedPct=subtract(decimal(100),targetSum);
 const holdings=values.map(item=>item.value).reduce(add,decimal(0)),cash=decimal(balance.preview.amount),total=add(holdings,cash);
 if(compare(total,decimal(0))<=0)throw Error('组合总值必须大于0');if(compare(cash,decimal(0))<0)throw Error('当前现金余额为负，不能在不输入负债口径的情况下进行再平衡');
 const reserveAmount=percentOf(total,cashReservePct),constraints=[];
 const targetCashAllowed=compare(unallocatedPct,cashReservePct)>=0;
 constraints.push({id:'cash-target',status:targetCashAllowed?'passed':'failed',reason:targetCashAllowed?'未分配目标现金不低于储备比例':'目标持仓权重占用超过允许上限，现金储备无法满足'});
 const timingDates=new Set([...rows.map(row=>row.asOf),balance.preview.observedAt]);
 const timingStatus=timingDates.size===1?'aligned':'partial';
 const covariance=input.covariance,instrumentOrder=rows.map(row=>row.instrument);
 const validCovariance=covariance?.dataStatus==='historical'&&JSON.stringify(covariance.instruments)===JSON.stringify(instrumentOrder)&&Array.isArray(covariance.covariance)&&covariance.covariance.length===rows.length&&covariance.covariance.every((line,index)=>Array.isArray(line)&&line.length===rows.length&&line.every((value,column)=>Number.isFinite(value)&&Math.abs(value-(covariance.covariance[column]?.[index]??Infinity))<1e-10&&(line[index]??-1)>=0));
 const volatility=(weights:number[])=>{if(!validCovariance||!covariance)return null;const variance=weights.reduce((sum,weight,index)=>sum+weights.reduce((inner,other,column)=>inner+weight*other*covariance.covariance[index][column],0),0);return variance>=-1e-12?round(Math.sqrt(Math.max(0,variance))*100):null;};
 const currentWeights=values.map(item=>numberValue(item.value)/numberValue(total));
 const beforeLargest=values.length?Math.max(...values.map(item=>percentage(item.value,total)||0)):null,beforeVolatility=volatility(currentWeights);
 const proposed=values.map(item=>{
  const targetValue=percentOf(total,item.targetPct),delta=subtract(targetValue,item.value),deltaDirection=compare(delta,decimal(0)),currentPct=percentage(item.value,total)||0,targetPct=numberValue(item.targetPct),drift=Math.abs(currentPct-targetPct),absoluteDelta=absolute(delta),alreadyAtTarget=deltaDirection===0,aboveDrift=alreadyAtTarget||compare(decimal(drift),driftThresholdPct)>=0,aboveMinimum=alreadyAtTarget||compare(absoluteDelta,minAdjustment)>=0,applied=targetCashAllowed&&!alreadyAtTarget&&aboveDrift&&aboveMinimum;
  return {instrument:item.row.instrument,market,currency,currentValue:format(item.value),targetValue:format(targetValue),deltaValue:format(delta),currentWeightPct:round(currentPct),targetWeightPct:round(targetPct),driftPct:round(drift),side:deltaDirection>0?'buy':deltaDirection<0?'sell':'hold',applied,skipReason:targetCashAllowed?(alreadyAtTarget?'目标权重已满足':aboveDrift?(aboveMinimum?null:'调整额低于最小调整额'):'权重漂移低于阈值'):'目标权重未通过现金储备约束',estimatedFee:format(feeOf(absoluteDelta,feeBps)),evidence:{asOf:item.row.asOf,price:String(item.row.price),quantity:String(item.row.quantity),rawHash:item.row.rawHash}};
 });
 const applied=proposed.filter(item=>item.applied),buyValue=applied.filter(item=>item.side==='buy').map(item=>decimal(item.deltaValue)).reduce(add,decimal(0)),sellValue=applied.filter(item=>item.side==='sell').map(item=>decimal(item.deltaValue)).map(absolute).reduce(add,decimal(0)),fees=applied.map(item=>decimal(item.estimatedFee)).reduce(add,decimal(0)),projectedCash=add(subtract(cash,buyValue),subtract(sellValue,fees)),cashSufficient=targetCashAllowed&&compare(projectedCash,reserveAmount)>=0;
 constraints.push({id:'cash-after-fees',status:cashSufficient?'passed':'failed',reason:cashSufficient?'费用后现金不低于储备':'费用后现金低于储备，需降低买入或补充现金'});
 const feasible=constraints.every(item=>item.status==='passed');
 const afterValues=values.map((item,index)=>proposed[index].applied?decimal(proposed[index].targetValue):item.value);
 const afterWeights=afterValues.map(value=>numberValue(value)/numberValue(total)),afterLargest=afterValues.length?Math.max(...afterValues.map(value=>percentage(value,total)||0)):null;
 const riskReason=validCovariance?'使用与当前持仓顺序一致的已保存日期对齐协方差；现金按零名义收益处理':'缺少与当前持仓逐一对应的已核验日期对齐协方差，风险变化未知';
 const body={version:1 as const,accountSource,accountId,account:{id:version.id,number:version.number,contentHash:version.contentHash},balance:{id:balance.id,revision:balance.revision,contentHash:balance.contentHash,observedAt:balance.preview.observedAt,basis:balance.preview.balanceBasis},market,currency,totalValue:format(total),holdingsValue:format(holdings),cashBefore:format(cash),cashReservePct:format(cashReservePct),cashReserveAmount:format(reserveAmount),cashProjectedAfterFees:format(projectedCash),driftThresholdPct:format(driftThresholdPct),minAdjustmentAmount:format(minAdjustment),feeBps:format(feeBps),timingStatus,timingReason:timingStatus==='aligned'?'余额与全部持仓观察使用同一时点':'余额与持仓观察时点不完全一致，当前权重仅为部分覆盖',positions:proposed.filter(item=>item.applied),skipped:proposed.filter(item=>!item.applied),constraints,feasible,before:{largestWeightPct:round(beforeLargest),dailyVolatilityPct:beforeVolatility},after:{largestWeightPct:round(afterLargest),dailyVolatilityPct:volatility(afterWeights)},estimatedFees:format(fees),orderChanges:0,executionEnabled:false as const,fullModel:false as const,evidenceStatus:timingStatus==='aligned'?'saved-snapshot':'partial',riskReason,
  reason:feasible?'只读模拟调仓清单；使用已保存导入价格与用户余额观察，未验证实时可成交性，未修改账户或创建订单。':'存在未满足约束，不能把该目标权重称为可执行方案。'};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
