import {createHash} from 'node:crypto';

type Market='stocks'|'options'|'crypto'|'prediction';
interface TrialRow {
  id:string;
  experimentId:string|null;
  status:'running'|'succeeded'|'failed';
  parameters:Record<string,number|string|boolean>;
  configurationHash:string;
  strategyVersion:string|null;
  dataHash:string|null;
  completedAt?:number;
}
interface LedgerView {
  market:Market;
  asOf:number;
  trials:TrialRow[];
  attempts:number;
  uniqueConfigurations:number;
  reason:string;
}
interface SavedExperiment {
  experiment:any;
  backtest:any;
  folds?:unknown[];
  evidence?:any;
}

export interface ResearchStatisticsAuditInput {
  market:Market;
  experimentId:string;
  asOf:string;
  saved:SavedExperiment;
  ledger:LedgerView;
}

interface TrialAudit {
  id:string;
  experimentId:string|null;
  status:TrialRow['status'];
  configurationHash:string;
  strategyVersion:string|null;
  dataHash:string|null;
  parameters:Record<string,number|string|boolean>;
}

const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));
const mean=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
const quantile=(values:number[],fraction:number)=>{
  const sorted=[...values].sort((left,right)=>left-right),position=(sorted.length-1)*fraction;
  const lower=Math.floor(position),upper=Math.ceil(position);
  const weight=position-lower;
  return lower===upper?sorted[lower]:sorted[lower]*(1-weight)+sorted[upper]*weight;
};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

function erf(value:number){
  const sign=value<0?-1:1,x=Math.abs(value),t=1/(1+0.3275911*x);
  const polynomial=(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t;
  return sign*(1-polynomial*Math.exp(-x*x));
}
function normalTwoSidedP(t:number){
  return clamp(1-erf(Math.abs(t)/Math.SQRT2),0,1);
}

function seedFrom(value:string){
  const bytes=createHash('sha256').update(value).digest();
  return bytes.readUInt32LE(0)>>>0;
}

/** A sample is one completed position episode, never an entry or partial exit. */
function savedRounds(trades:any[],remaining:unknown){
  const quantity=(value:unknown):bigint|null=>{
    if(typeof value!=='number'||!Number.isFinite(value)||value<0)return null;
    const [mantissa,exponent='0']=String(value).toLowerCase().split('e'),[whole,fraction='']=mantissa.split('.');
    const digits=BigInt(whole+fraction),shift=18+Number(exponent)-fraction.length;
    if(shift>=0)return digits*10n**BigInt(shift);
    const divisor=10n**BigInt(-shift);return digits%divisor===0n?digits/divisor:null;
  };
  const rows:Array<{timeIndex:number;holdingTime:number;pnl:number}>=[];
  const unknown=(reason:string)=>({rows:[],known:false,openRoundExcluded:null,reason});
  const remainingUnits=quantity(remaining);
  if(remainingUnits===null)return unknown('缺少完整期末持仓，无法核验平仓样本');
  let held=0n,start=0,pnl=0,previous=-1;
  for(const trade of trades){
    const volume=quantity(trade.volume);
    if(!['buy','sell'].includes(trade.direction)||volume===null||volume<=0n)return unknown('缺少完整成交方向或18位以内的明确数量，平仓样本未知');
    if(trade.timeIndex<previous)return unknown('原始成交时间倒序，不能排序后冒充完整平仓路径');
    previous=trade.timeIndex;
    if(trade.direction==='buy'){
      if(trade.pnl!==0)return unknown('买入损益口径不一致');
      if(held===0n)start=trade.timeIndex;
      held+=volume;
    }else{
      if(volume>held)return unknown('卖出超过已保存持仓，完整平仓样本不可核验');
      held-=volume;pnl+=trade.pnl;
      if(!Number.isFinite(pnl))return unknown('平仓累计损益溢出，不能用于统计');
      if(held===0n){rows.push({timeIndex:trade.timeIndex,holdingTime:trade.timeIndex-start,pnl});pnl=0;}
    }
  }
  if(held!==remainingUnits)return unknown('完整成交路径与期末持仓不一致');
  return {rows,known:true,openRoundExcluded:held>0n,reason:'仅按已保存方向和数量归零聚合完整平仓轮次；未平仓轮次排除，不证明真实成交、费用完整或独立样本。'};
}

/** Audits only saved experiment outputs plus the append-only attempt ledger. */
export function auditResearchStatistics(input:ResearchStatisticsAuditInput){
  if(!input||!['stocks','options','crypto','prediction'].includes(input.market)||typeof input.experimentId!=='string'||!input.experimentId.trim())throw Error('统计审计市场或实验引用无效');
  const asOf=Date.parse(input.asOf);
  if(!Number.isFinite(asOf)||!/(?:Z|[+-]\d\d:\d\d)$/i.test(input.asOf))throw Error('统计审计截止时间无效');
  const experiment=input.saved?.experiment;
  if(!experiment||experiment.id!==input.experimentId||experiment.market!==input.market)throw Error('已保存实验不存在、ID或市场不一致');
  if(!input.ledger||input.ledger.market!==input.market||!Number.isFinite(input.ledger.asOf)||input.ledger.asOf>asOf)throw Error('研究尝试台账与审计市场或时点不一致');
  const trades:any[]=Array.isArray(input.saved.backtest?.trades)?input.saved.backtest.trades as any[]:[];
  if(trades.length>10000)throw Error('统计成交记录超出10000行预算');
  if(trades.some(trade=>!trade||typeof trade.pnl!=='number'||!Number.isFinite(trade.pnl)||!Number.isSafeInteger(trade.timeIndex)||trade.timeIndex<0))throw Error('已保存实验包含无效时间或损益行');
  const rounds=savedRounds(trades,input.saved.backtest?.remainingPositions),valid=rounds.rows;
  const trials=input.ledger.trials.map(row=>({
    id:row.id,
    experimentId:row.experimentId,
    status:row.status,
    configurationHash:row.configurationHash,
    strategyVersion:row.strategyVersion,
    dataHash:row.dataHash,
    parameters:structuredClone(row.parameters),
  })).sort((left,right)=>left.id.localeCompare(right.id));
  const attempts=input.ledger.attempts>0?input.ledger.attempts:null;
  const uniqueConfigurations=input.ledger.uniqueConfigurations>0?input.ledger.uniqueConfigurations:null;
  const currentTrialMatched=trials.some(trial=>trial.status==='succeeded'&&trial.experimentId===experiment.id);
  const sample=valid.length;
  const pnls=valid.map((row:{pnl:number})=>row.pnl);
  const startingBalance=input.saved.backtest?.startingBalance;
  const capitalKnown=typeof startingBalance==='number'&&Number.isFinite(startingBalance)&&startingBalance>0;
  const bootstrap=[] as number[];
  let pValue:number|null=null,adjustedPValue:number|null=null,tStatistic:number|null=null;
  if(sample>=3){
    const scale=pnls.reduce((maximum,value)=>Math.max(maximum,Math.abs(value)),0)||1,scaled=pnls.map(value=>value/scale);
    const average=mean(scaled),variance=scaled.reduce((sum:number,value:number)=>sum+(value-average)**2,0)/(sample-1),standardError=Math.sqrt(variance/sample);
    if(standardError>0){tStatistic=average/standardError;pValue=normalTwoSidedP(tStatistic);}
    const block=Math.max(1,Math.ceil(Math.sqrt(sample))),seed=seedFrom(digest({experimentId:experiment.id,trades:valid,attempts})),randomState=new Uint32Array([seed]);
    const random=()=>{randomState[0]=(Math.imul(randomState[0],1664525)+1013904223)>>>0;return randomState[0]/4294967296;};
    for(let repetition=0;capitalKnown&&repetition<2000;repetition++){
      let total=0;
      for(let count=0;count<sample;count+=block){
        const start=Math.floor(random()*sample);
        for(let offset=0;offset<block&&count+offset<sample;offset++)total+=pnls[(start+offset)%sample];
      }
      const value=total/startingBalance*100;
      if(!Number.isFinite(value)){bootstrap.length=0;break;}
      bootstrap.push(value);
    }
    if(pValue!==null&&attempts!==null)adjustedPValue=clamp(pValue*attempts,0,1);
  }
  const overlapProblems=valid.filter((row:{holdingTime:number|null})=>row.holdingTime===null);
  let overlappingPairs=0;
  for(let index=0;index<valid.length-1;index++){
    const current=valid[index],next=valid[index+1];
    if(current.timeIndex>next.timeIndex-next.holdingTime)overlappingPairs++;
  }
  const folds=input.saved.folds;
  const foldEvidenceKnown=Array.isArray(folds)&&folds.length>0&&folds.length<=1000&&folds.every((fold:any)=>fold&&Number.isSafeInteger(fold.testStart)&&Number.isSafeInteger(fold.testEnd)&&fold.testStart>=0&&fold.testEnd>=fold.testStart);
  const sortedFolds=foldEvidenceKnown?[...folds].sort((left:any,right:any)=>left.testStart-right.testStart):[];
  const foldDependence=foldEvidenceKnown?sortedFolds.slice(1).some((fold:any,index:number)=>fold.testStart<=(sortedFolds[index] as any).testEnd):null;
  const repeatedConfigurations=uniqueConfigurations!==null&&attempts!==null?attempts-uniqueConfigurations:null;
  const warnings:string[]=[];
  if(!rounds.known)warnings.push(rounds.reason);
  if(rounds.openRoundExcluded)warnings.push('未完成平仓轮次及其部分卖出不计作独立统计样本');
  if(!capitalKnown)warnings.push('起始资金缺失或无效，百分比重采样区间保持未知，不使用假设分母');
  if(attempts===null)warnings.push('历史尝试次数未知；多重检验校正不成立，不能把单次显著性当作确认');
  else if(adjustedPValue===null)warnings.push('样本或标准误不足，未计算多重检验校正后的区间');
  if(sample<20)warnings.push('少于20个完整平仓轮次，重采样区间不稳定');
  if(overlapProblems.length)warnings.push('部分交易缺少明确持仓时长，样本依赖状态未知');
  if(overlappingPairs)warnings.push(`${overlappingPairs}对相邻交易持有区间重叠；普通独立重采样可能高估有效样本量`);
  if(foldDependence)warnings.push('样本外折测试窗口存在重叠，未把折数当作独立重复实验');
  if(foldDependence===null)warnings.push('样本外测试窗口缺失、无效或超出预算，折窗依赖保持未知');
  const base={
    market:input.market,
    experimentId:experiment.id,
    asOf:new Date(asOf).toISOString(),
    calculationVersion:'saved-closed-rounds-statistics:v2',
    dataStatus:sample>=3&&capitalKnown&&foldEvidenceKnown?'historical':'partial',
    sample:{trades:rounds.known?sample:null,tradeRows:trades.length,usable:valid.length,minimumForInference:20,basis:rounds.known?'closed-position-episodes':'unknown',openRoundExcluded:rounds.openRoundExcluded,reason:rounds.reason},
    ledger:{
      attempts,
      uniqueConfigurations,
      repeatedConfigurations,
      trials,
      failedTrials:trials.filter(trial=>trial.status==='failed').length,
      runningTrials:trials.filter(trial=>trial.status==='running').length,
      currentTrialMatched,
      attemptsKnown:attempts!==null,
      reason:input.ledger.reason,
    },
    inference:{
      naivePValue:pValue,
      naivePValueMethod:'normal-approximation-over-closed-pnl',
      multipleTesting:{method:'bonferroni',factor:attempts,adjustedPValue,available:adjustedPValue!==null,reason:adjustedPValue!==null?'按台账实际记录尝试数做保守校正':attempts===null?'历史尝试数未知，不使用伪造分母校正':'样本或方差不足'},
      tStatistic,
      blockBootstrap:{repetitions:bootstrap.length,blockSize:bootstrap.length?Math.ceil(Math.sqrt(sample)):0,confidence95:bootstrap.length?[quantile(bootstrap,0.025),quantile(bootstrap,0.975)]:null,unit:'累计损益/起始资金 %',reason:!capitalKnown?'起始资金缺失或无效，百分比区间不可计算':sample<3?'完整平仓样本不足3个':bootstrap.length?'对已保存完整平仓轮次作描述性块重采样，不证明独立性':'重采样累计金额超出有限数值范围'},
    },
    dependence:{
      status:foldDependence||overlappingPairs?'dependent':!rounds.known||overlapProblems.length||foldDependence===null?'unknown':'not-detected',
      overlappingPairs:rounds.known?overlappingPairs:null,
      missingHoldingTime:rounds.known?overlapProblems.length:null,
      foldWindowsOverlap:foldDependence,
      reason:[!rounds.known?rounds.reason:overlapProblems.length?'缺少明确持仓时长，不能判断交易样本是否重叠':overlappingPairs?'已保存交易显示持有区间重叠；重采样区间不能视为独立样本':'',foldDependence?'测试折窗口重叠；不把每折视为独立试验':foldDependence===null?'缺少可核验测试窗口，折窗依赖未知':''].filter(Boolean).join('；')||'未从已保存交易和折窗发现重叠，但不证明其他依赖不存在',
    },
    selectionBias:{
      status:attempts===null?'unknown':repeatedConfigurations&&repeatedConfigurations>0?'observed':'not-detected',
      repeatedConfigurations,
      reason:attempts===null?'旧尝试未记录，无法判断选择偏差':repeatedConfigurations&&repeatedConfigurations>0?'同一配置存在重复尝试；展示全部失败和运行记录，不剔除':'台账未发现重复配置；未记录历史仍可能造成选择偏差',
    },
    warnings,
    executionEnabled:false as const,
    ordersCreated:0 as const,
    modelCalls:0 as const,
    reason:'只审计已保存交易、样本外折和追加式尝试台账；不重新优化、不静默剔除失败参数，也不把显著性修正当作策略有效性证明',
  };
  return {...base,contentHash:digest(base)};
}
