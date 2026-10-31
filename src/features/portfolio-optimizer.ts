import {createHash} from 'node:crypto';
import {latestRebalanceRows,previewPortfolioRebalancing} from './portfolio-rebalancing';
import type {PortfolioImportLedgerStore} from './portfolio-import-ledger';
import type {BalanceObservations} from './portfolio-balance-observations';

type Input={accountSource:string;accountId:string;balanceId:string;market:'stocks'|'crypto';currency:string;maxWeightPct:string|number;cashReservePct:string|number;maxTurnoverPct:string|number;feeBps:string|number};
type Covariance={dataStatus:string;instruments:string[];currency:string|null;samples:number;covariance:number[][];windowStart?:string|null;windowEnd?:string|null;refs?:Array<{instrument:string;id:string;contentHash:string}>;reason?:string};
const number=(value:unknown,label:string,min:number,max:number)=>{const text=String(value??'').trim();if(!/^-?(?:0|[1-9]\d*)(?:\.\d{1,8})?$/.test(text))throw Error(`${label}必须是有效十进制数`);const n=Number(text);if(!Number.isFinite(n)||n<min||n>max)throw Error(`${label}必须在 ${min}–${max} 范围内`);return n;};
const round=(value:number,digits=6)=>{if(!Number.isFinite(value))throw Error('组合结果超出数值范围');return Number(value.toFixed(digits));};
function positiveSemidefinite(matrix:number[][]):boolean {
 const size=matrix.length,scale=Math.max(...matrix.flat().map(value=>Math.abs(value)),0),tolerance=scale*1e-12,lower=matrix.map(()=>Array(size).fill(0));
 if(matrix.some((row,i)=>row.some((value,j)=>Math.abs(value-matrix[j][i])>tolerance)))return false;
 for(let i=0;i<size;i++)for(let j=0;j<=i;j++){
  let value=matrix[i][j];for(let k=0;k<j;k++)value-=lower[i][k]*lower[j][k];
  if(i===j){if(value < -tolerance)return false;lower[i][j]=value<=tolerance?0:Math.sqrt(value);}
  else if(lower[j][j]===0){if(Math.abs(value)>tolerance)return false;}
  else lower[i][j]=value/lower[j][j];
 }
 return true;
}

/** A bounded comparison of candidate weights, not a global optimum or an order. */
export function previewPortfolioOptimizer(imports:PortfolioImportLedgerStore,balances:BalanceObservations,input:Input,deps:{covariance?:Covariance}={}){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['accountSource','accountId','balanceId','market','currency','maxWeightPct','cashReservePct','maxTurnoverPct','feeBps'].includes(key)))throw Error('优化请求字段无效');
 const maxWeight=number(input.maxWeightPct,'单标的权重上限',0,100),reserve=number(input.cashReservePct,'现金储备',0,100),turnoverLimit=number(input.maxTurnoverPct,'换手上限',0,200),feeBps=number(input.feeBps,'费用',0,10000);
 if(maxWeight===0)throw Error('单标的权重上限必须大于0');if(!['stocks','crypto'].includes(input.market)||typeof input.currency!=='string'||!/^[A-Z]{3,8}$/.test(input.currency))throw Error('市场或币种无效');
 const current=imports.current(input.accountSource,input.accountId),version=current.version;if(!version)throw Error('该账户没有已确认的导入版本');
 const balance=balances.list(input.accountSource,input.accountId).records.find(row=>row.id===input.balanceId);if(!balance)throw Error('余额观察不存在或不属于该账户');
 if(balance.accountStatus!=='current'||balance.preview.account.id!==version.id||balance.preview.account.number!==version.number||balance.preview.account.contentHash!==version.contentHash)throw Error('余额观察未绑定当前账户版本');
 if(balance.preview.currency!==input.currency||balance.preview.balanceBasis!=='total')throw Error('优化需要同币种、总现金口径的余额观察');
 const rows=latestRebalanceRows(version.rows,input.accountSource,input.accountId,input.market,input.currency);if(!rows.length||rows.length>20)throw Error('需要1–20项同市场同币种的已保存持仓');
 const identities=new Set(rows.map(row=>row.instrument)),relatedRows=version.rows.filter(row=>row.accountSource===input.accountSource&&row.accountId===input.accountId&&row.market===input.market&&row.currency===input.currency&&identities.has(row.instrument)),relatedHashes=[...new Set(relatedRows.map(row=>row.rawHash))],timeEvidenceOverflow=relatedHashes.length>5000;
 const timeEvidence=imports.observationTimeEvidence(input.accountSource,input.accountId,version.id,timeEvidenceOverflow?rows.map(row=>row.rawHash):relatedHashes),unverifiedRows=timeEvidenceOverflow?[]:relatedRows.filter(row=>timeEvidence[row.rawHash]?.status!=='verified'),timeVerified=!timeEvidenceOverflow&&unverifiedRows.length===0;
 const cash=Number(balance.preview.amount),values=rows.map(row=>row.quantity*row.price),total=values.reduce((a,b)=>a+b,0)+cash;
 if(!Number.isFinite(cash)||cash<0||!Number.isFinite(total)||total<=0||values.some(value=>!Number.isFinite(value)))throw Error('现金或持仓估值无效');
 const currentWeights=values.map(value=>value/total*100),feeBufferPct=turnoverLimit*feeBps/10000,budget=Math.min(Math.max(0,100-reserve-feeBufferPct),maxWeight*rows.length),equal=rows.map(()=>budget/rows.length),proportional=rows.map(()=>0);let remaining=budget,active=rows.map((_,index)=>index);
 while(active.length&&remaining>1e-10){const denominator=active.reduce((sum,index)=>sum+values[index],0),capped=active.filter(index=>remaining*values[index]/denominator>=maxWeight-1e-10);if(!capped.length){for(const index of active)proportional[index]=remaining*values[index]/denominator;break;}for(const index of capped)proportional[index]=maxWeight;remaining-=maxWeight*capped.length;active=active.filter(index=>!capped.includes(index));}
 const proposals=[{unchanged:true,weights:currentWeights.map(value=>Number(value.toFixed(8)))},...[0,.25,.5,.75,1].map(mix=>({unchanged:false,weights:proportional.map((weight,index)=>Math.floor(Math.max(0,weight*(1-mix)+equal[index]*mix)*1e6)/1e6)}))],unique=new Set<string>();
 const evidence=deps.covariance,validRisk=timeVerified&&evidence?.dataStatus==='historical'&&evidence.currency===input.currency&&Number.isSafeInteger(evidence.samples)&&evidence.samples>=60&&JSON.stringify(evidence.instruments)===JSON.stringify(rows.map(row=>row.instrument))&&Array.isArray(evidence.refs)&&evidence.refs.length===rows.length&&evidence.refs.every((ref,index)=>ref.instrument===rows[index].instrument&&typeof ref.id==='string'&&ref.id.length>0&&/^[a-f0-9]{64}$/.test(ref.contentHash))&&new Set(evidence.refs.map(ref=>ref.id)).size===rows.length&&Array.isArray(evidence.covariance)&&evidence.covariance.length===rows.length&&evidence.covariance.every((line,index)=>Array.isArray(line)&&line.length===rows.length&&line.every((v,column)=>Number.isFinite(v)&&Math.abs(v-(evidence.covariance[column]?.[index]??Infinity))<1e-10)&&(line[index]??-1)>=0)&&positiveSemidefinite(evidence.covariance);
 const evaluate=(proposal:{unchanged:boolean;weights:number[]},limits:{maxWeight:number;reserve:number;turnoverLimit:number;feeBps:number})=>{
  const targets=Object.fromEntries(rows.map((row,i)=>[row.instrument,String(proposal.weights[i])])),result=previewPortfolioRebalancing(imports,balances,{accountSource:input.accountSource,accountId:input.accountId,balanceId:input.balanceId,market:input.market,currency:input.currency,targets,cashReservePct:String(limits.reserve),feeBps:String(limits.feeBps),...(proposal.unchanged?{driftThresholdPct:'0.0000001'}:{}),...(validRisk?{covariance:evidence}: {})});
  const rawTurnover=proposal.unchanged?0:proposal.weights.reduce((sum,value,i)=>sum+Math.abs(value-currentWeights[i]),0),turnover=round(rawTurnover,8),turnoverLabel=rawTurnover>0&&turnover===0?'<0.00000001':String(turnover),cashPass=cash/total*100>=limits.reserve;
  const cashConstraints=proposal.unchanged?result.constraints.map(item=>({...item,status:cashPass?'passed':'failed',reason:item.id==='cash-target'?(cashPass?'当前现金不低于储备':'当前现金低于储备'):(cashPass?'保持组合无调整费用，现金储备满足':'保持组合后现金储备不足')})):result.constraints;
  const constraints=[...cashConstraints,{id:'concentration',status:(proposal.unchanged?currentWeights:proposal.weights).every(weight=>weight<=limits.maxWeight)?'passed':'failed',reason:`单标的权重上限 ${limits.maxWeight}%`},{id:'turnover',status:rawTurnover<=limits.turnoverLimit+(limits.turnoverLimit===0?0:1e-10)?'passed':'failed',reason:`假设买卖额绝对值之和 ${turnoverLabel}% / 上限 ${limits.turnoverLimit}%`}];
  return {turnover,result,constraints,feasible:constraints.every(item=>item.status==='passed')};
 };
 const considered=proposals.filter(proposal=>{const key=proposal.weights.map(value=>value.toFixed(6)).join(',');if(unique.has(key))return false;unique.add(key);return true;});
 let totalValueExact:string|null=null;
 const candidates=considered.map((proposal,index)=>{
  const {turnover,result,constraints,feasible}=evaluate(proposal,{maxWeight,reserve,turnoverLimit,feeBps});
  totalValueExact=result.totalValue;
  return {id:proposal.unchanged?'unchanged':`candidate-${index}`,weights:rows.map((row,i)=>({instrument:row.instrument,currentPct:round(currentWeights[i]),targetPct:round(proposal.weights[i])})),turnoverPct:turnover,estimatedFees:result.estimatedFees,cashProjectedAfterFees:result.cashProjectedAfterFees,dailyVolatilityPct:result.after.dailyVolatilityPct,constraints,feasible,globalOptimal:false as const,rebalanceHash:result.contentHash};
 });
 const scenarios=[{constraint:'maxWeightPct',values:[Math.max(0.000001,maxWeight-5),maxWeight,Math.min(100,maxWeight+5)]},{constraint:'cashReservePct',values:[Math.max(0,reserve-5),reserve,Math.min(100,reserve+5)]},{constraint:'maxTurnoverPct',values:[Math.max(0,turnoverLimit-5),turnoverLimit,Math.min(200,turnoverLimit+5)]},{constraint:'feeBps',values:[Math.max(0,feeBps-5),feeBps,Math.min(10000,feeBps+5)]}];
 const sensitivity=scenarios.flatMap(scenario=>[...new Set(scenario.values)].map(value=>{const limits={maxWeight,reserve,turnoverLimit,feeBps};if(scenario.constraint==='maxWeightPct')limits.maxWeight=value;else if(scenario.constraint==='cashReservePct')limits.reserve=value;else if(scenario.constraint==='maxTurnoverPct')limits.turnoverLimit=value;else limits.feeBps=value;return {constraint:scenario.constraint,value,feasibleCandidates:considered.filter(proposal=>evaluate(proposal,limits).feasible).length};}));
 const omittedRows=version.rows.filter(row=>row.accountSource===input.accountSource&&row.accountId===input.accountId&&(row.market!==input.market||row.currency!==input.currency)).length,timingStatus=!timeVerified?'unknown':new Set([...rows.map(row=>row.asOf),balance.preview.observedAt]).size===1?'aligned':'partial';
 const riskMissingReason=(evidence?.reason||'缺少足够且可核验的同币种日期对齐历史协方差').replace(/[。.!；;，,\s]+$/u,'');
 const resultReason=validRisk?'仅比较有限候选及历史波动，敏感性固定候选权重；未证明全局最优或成交可行。':`${riskMissingReason}，风险未知；仅比较有限候选与约束，未证明全局最优。`;
 const body={version:1 as const,accountSource:input.accountSource,accountId:input.accountId,account:{id:version.id,number:version.number,contentHash:version.contentHash},balance:{id:balance.id,revision:balance.revision,contentHash:balance.contentHash},market:input.market,currency:input.currency,totalValue:totalValueExact,holdingEvidence:rows.map(row=>({instrument:row.instrument,asOf:row.asOf,rawHash:row.rawHash,timeEvidence:timeEvidence[row.rawHash]})),unverifiedTimeEvidence:unverifiedRows.slice(0,20).map(row=>({instrument:row.instrument,asOf:row.asOf,rawHash:row.rawHash,timeEvidence:timeEvidence[row.rawHash]})),timeEvidenceCoverage:{checked:timeEvidenceOverflow?rows.length:relatedRows.length,unknown:timeEvidenceOverflow?null:unverifiedRows.length,overflow:timeEvidenceOverflow},omittedRows,timingStatus,fullModel:false as const,coverageReason:`仅覆盖所选市场和币种的已保存持仓及总现金观察；其他市场或币种的导入行 ${omittedRows} 条未纳入，不能证明账户完整或报价可成交。${timeVerified?'':'同标的历史观察时间未全部核验，所选持仓的先后顺序未知。'}`,maxWeightPct:maxWeight,cashReservePct:reserve,maxTurnoverPct:turnoverLimit,feeBps,candidates,sensitivity,riskStatus:validRisk?'historical':'unknown',riskEvidence:validRisk?{samples:evidence.samples,windowStart:evidence.windowStart||null,windowEnd:evidence.windowEnd||null,refs:evidence.refs}:null,globalOptimal:false as const,executionEnabled:false as const,orderChanges:0 as const,reason:resultReason+(candidates.some(candidate=>candidate.feasible)?'':'有限候选均未通过，不能据此断言整个问题无解。')};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
