import {createHash} from 'node:crypto';
import {compareFrozenForecastBaselines} from './ai-forecast-quality';
import {createEvidenceRef} from './evidence-contract';
import {previewPositionSizing,type SizingStats} from './position-sizing';
import {describeSavedStrategyResearch} from './strategy-research-drift';

type Market='stocks'|'crypto';
type SourceRef={kind:'backtest'|'brier';id:string;hash:string};
type SnapshotProof={id:string;hash:string;instrument:string;market:string;timeframe:string;currency:string|null;source:string|null;asOf:string};
type ForecastSample={
 manifest:{source:string;timeframe:string;horizonBars:number;promptVersion:string;promptHash:string;referenceTime:number;targetCloseAt:number};
 output:{probability:number};
 evaluation:{outcome:0|1};
 actualModel:string;
};
type Dependencies={
 experiment(id:string):unknown;
 cohort(id:string,market:Market):any;
 forecast(id:string):any;
 snapshot(id:string,market:Market,instrument:string):Promise<SnapshotProof|null>;
};
const day=86_400_000, maxAgeDays=90;
const intervals:Record<string,number>={'5m':300_000,'15m':900_000,'1h':3_600_000,'1d':day};
const hex=/^[a-f0-9]{64}$/;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const iso=(n:number)=>new Date(n).toISOString();
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const positive=(n:unknown):n is number=>finite(n)&&n>0;
function at(s:unknown){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s))return NaN;
 const wall=Date.parse(s.slice(0,19)+'Z');
 return finite(wall)&&iso(wall).slice(0,19)===s.slice(0,19)?Date.parse(s):NaN;
}
function shape(v:unknown,allowed:string[]):v is Record<string,unknown>{
 return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
}
function check(ok:unknown,message:string): asserts ok {if(!ok)throw Error(message);}
function frozenTime(then:number,asOf:number){check(positive(then)&&then<=asOf,'所选证据在截止时点尚未保存');}
function checkAge(then:number,asOf:number){frozenTime(then,asOf);check(asOf-then<=maxAgeDays*day,'保存样本已超过 '+maxAgeDays+' 天有效期');}

const agrees=(a:number,b:number,scale:number=1,terms:number=1)=>Math.abs(a-b)<=Number.EPSILON*Math.max(1,scale,Math.abs(a),Math.abs(b))*Math.max(16,terms*4);

function closedRounds(backtest:any,maxIndex:number){
 const trades=backtest?.trades;
 check(Array.isArray(trades)&&trades.length<=10000,'缺少有界的完整成交记录');
 let held=0,round=0,basis=0,proceeds=0,roundFills=0,net=0,absNet=0,last=-1,wins=0,losses=0,neutral=0,gains=0,loss=0;
 for(const fill of trades){
  const {volume,timeIndex,pnl,direction,fee,slippage,executionPrice}=fill||{};
  check(Number.isSafeInteger(volume)&&volume>0&&Number.isSafeInteger(timeIndex)&&timeIndex>=last&&timeIndex>=0&&timeIndex<maxIndex&&
   positive(executionPrice)&&finite(fee)&&fee>=0&&finite(slippage)&&slippage>=0&&finite(pnl),'保存成交缺少数量、顺序、费用或滑点');
  last=timeIndex;roundFills++;
  if(direction==='buy'){
   check(pnl===0&&Number.isSafeInteger(held+volume),'买入成交口径不一致');held+=volume;basis+=executionPrice*volume+fee;
  }else{
   check(direction==='sell'&&held>=volume,'卖出数量超过已保存持仓');
   held-=volume;round+=pnl;net+=pnl;absNet+=Math.abs(pnl);proceeds+=executionPrice*volume-fee;
   if(held===0){
    check(positive(basis)&&finite(proceeds)&&agrees(round,proceeds-basis,basis,roundFills),'平仓损益与执行价、数量或费用不符');
    const ratio=round/basis;
    if(agrees(round,0,basis,roundFills))neutral++;else if(ratio>0){wins++;gains+=ratio;}else{losses++;loss-=ratio;}
    round=basis=proceeds=roundFills=0;
   }
  }
  check([round,basis,proceeds,net,absNet,gains,loss].every(Number.isFinite),'成交统计超出数值范围');
 }
 check(backtest.remainingPositions===held&&finite(backtest.pnl)&&agrees(net,backtest.pnl,absNet,trades.length),
  '保存成交与持仓或总损益无法对账');
 const payoff=wins&&losses?(gains/wins)/(loss/losses):undefined;
 return {samples:wins+losses,winRate:wins+losses?wins/(wins+losses):undefined,payoffRatio:finite(payoff)?payoff:undefined,wins,losses,neutral,openRoundExcluded:held>0};
}

async function savedBacktest(ref:SourceRef,market:Market,instrument:string,currency:string,asOf:number,dep:Dependencies){
 const run=describeSavedStrategyResearch(dep.experiment(ref.id),market);
 check(run.id===ref.id&&run.hash===ref.hash&&run.instrument===instrument,'固定回测引用的标的或 Hash 不一致');
 check(run.engine==='restricted-next-open-v1'&&market==='stocks','当前回测仓位仅支持具备服务端快照证明的限制式股票研究');
 const p=run.package.payload,input=p.input;
 const duration=intervals[run.timeframe],from=at(run.from),to=at(run.to);
 check(duration&&finite(from)&&finite(to)&&from<=to&&finite(input.asOf)&&to+duration<=input.asOf,'回测样本范围或归档时点未知');
 frozenTime(at(run.frozenAt),asOf);frozenTime(input.asOf,at(run.frozenAt));checkAge(to+duration,asOf);
 const proof=await dep.snapshot(input.snapshotId,market,instrument);
 check(proof&&proof.id===input.snapshotId&&proof.hash===run.snapshotHash&&proof.market===market&&proof.instrument===instrument&&
  proof.timeframe===run.timeframe&&run.source&&proof.source===run.source&&finite(at(proof.asOf))&&at(proof.asOf)<=input.asOf,'快照文件、来源或时间证据已变化');
 check(proof.currency&&proof.currency===currency,'回测原始报价币种未知或与资金币种不同');
 const bars=input.bars.filter((b:any)=>b.closed!==false&&b.time+duration<=input.asOf&&b.time>=from);
 check(bars.length&&bars[0].time===from&&bars.at(-1).time===to,'回测样本边界不一致');
 const stats=closedRounds(p.result.backtest,bars.length);
 const evidence=createEvidenceRef({market,instrument,kind:'saved-backtest-sizing',source:run.source!,contentHash:run.hash,coverage:'partial',
  unknownReason:'仅保存的理论成交；不证明盘口流动性、独立性或未来收益。'});
 return {stats:{kind:'backtest',evidence,samples:stats.samples,winRate:stats.winRate,payoffRatio:stats.payoffRatio} satisfies SizingStats,
  coverage:{from:run.from,to:run.to,...stats},scope:{timeframe:run.timeframe,source:run.source}};
}

function savedBrier(ref:SourceRef,market:Market,instrument:string,asOf:number,dep:Dependencies){
 const cohort=dep.cohort(ref.id,market),manifest=cohort?.manifest;
 check(cohort?.id===ref.id&&cohort.market===market&&cohort.hash===ref.hash&&manifest?.market===market&&hash(manifest)===ref.hash,
  '固定测试集引用或 Hash 不一致');
 frozenTime(manifest.frozenAt,asOf);
 const slots=manifest.slots;
 check(manifest.version===2&&Array.isArray(slots)&&slots.length>0&&slots.length<=200,'冻结测试集结构无效或超出预算');
 const seen=new Set<string>(),rows:ForecastSample[]=[];
 for(const slot of slots){
  const id=typeof slot?.reference==='string'&&/^forecast\/aif_[a-f0-9]{64}$/.test(slot.reference)?slot.reference.slice(9):'';
  const prior=slot?.cases?.[0];
  check(id&&!seen.has(id)&&Array.isArray(slot.cases)&&slot.cases.length===1&&[prior?.inputHash,prior?.manifestHash,prior?.outputHash,prior?.evaluationHash].every(v=>typeof v==='string'&&hex.test(v)),
   '测试集每一槽均须在冻结时已有唯一成熟预测；不剔除缺失、失败或事后成熟样本');
  seen.add(id);
  const result=dep.forecast(id),m=result?.manifest,e=result?.evaluation,o=result?.output;
  check(result?.id===id&&result.status==='completed'&&o&&e&&m?.market===market&&m.instrument===instrument&&
   result.manifestHash===prior.inputHash&&result.manifestHash===prior.manifestHash&&hash(m)===result.manifestHash&&
   result.outputHash===prior.outputHash&&hash(o)===result.outputHash&&result.evaluationHash===prior.evaluationHash&&hash(e)===result.evaluationHash&&
   result.actualModel&&result.actualModel===prior.actualModel&&result.actualModel===o.model&&m.model===prior.requestedModel&&
   m.promptVersion===prior.promptVersion&&m.promptHash===prior.promptHash&&m.target==='close-above-reference'&&
   m.target===prior.target&&m.horizonBars===prior.horizon&&prior.metric===m.target&&
   m.baselines?.version==='fixed-baselines-v1'&&m.baselines.capturedAt===m.capturedAt&&m.baselines.neutral===.5&&
   [0,.5,1].includes(m.baselines.lastCandleDirection)&&hash(m.baselines)===hash(prior.baseline),
   '测试集的标的、模型、提示词、结果或冻结基线不可核验');
  check(typeof m.source==='string'&&m.source&&typeof m.timeframe==='string'&&intervals[m.timeframe]===m.interval&&[1,3,5,20].includes(m.horizonBars)&&
   m.referenceTime+m.interval*m.horizonBars===m.targetCloseAt&&
   positive(m.referenceTime)&&positive(m.capturedAt)&&positive(result.completedAt)&&positive(m.targetCloseAt)&&positive(e.observedAt)&&
   m.referenceTime<=m.capturedAt&&m.capturedAt<=result.completedAt&&result.completedAt<m.targetCloseAt&&m.targetCloseAt<=e.observedAt&&
   e.observedAt<=manifest.frozenAt&&e.targetCloseAt===m.targetCloseAt&&e.source===m.source&&
   finite(o.probability)&&o.probability>=0&&o.probability<=1&&[0,1].includes(e.outcome),'成熟预测的目标、观察时点或结果口径无效');
  rows.push({manifest:m,output:o,evaluation:e,actualModel:result.actualModel});
 }
 rows.sort((a,b)=>a.manifest.referenceTime-b.manifest.referenceTime);
 const first=rows[0],last=rows.at(-1)!,m=first.manifest;
 const scope=(r:typeof first)=>JSON.stringify([r.manifest.source,r.manifest.timeframe,r.manifest.horizonBars,r.manifest.promptVersion,r.manifest.promptHash,r.actualModel]);
 check(rows.every((r,i)=>scope(r)===scope(first)&&(!i||rows[i-1].manifest.targetCloseAt<=r.manifest.referenceTime)),
  '预测目标窗口重叠，或来源、模型、提示词、周期及期限不一致');
 checkAge(last.manifest.targetCloseAt,asOf);
 const quality=compareFrozenForecastBaselines(rows);
 const evidence=createEvidenceRef({market,instrument,kind:'saved-mature-brier-cohort',source:m.source,contentHash:ref.hash,coverage:'partial',
  unknownReason:'只与冻结的 0.5 概率基线比较；未验证收益、概率优势可交易性或独立性。'});
 return {stats:{kind:'brier',evidence,samples:quality.pairedSamples,brierScore:quality.modelBrier??undefined,baselineBrier:quality.neutralBrier??undefined} satisfies SizingStats,
  coverage:{from:iso(m.referenceTime),to:iso(last.manifest.targetCloseAt),frozenAt:iso(manifest.frozenAt),...quality},
  scope:{timeframe:m.timeframe,source:m.source,horizon:m.horizonBars,model:first.actualModel,promptVersion:m.promptVersion}};
}

export async function previewSavedPositionSizing(input:unknown,dep:Dependencies,now=Date.now()){
 check(shape(input,['ref','market','instrument','asOf','bankroll','currency','maxFraction','minimumSamples']),'仅接受固定引用和账户外的资金假设');
 const {ref,market,instrument,bankroll,currency,maxFraction,minimumSamples}=input,asOf=at(input.asOf);
 check(shape(ref,['kind','id','hash'])&&(ref.kind==='backtest'||ref.kind==='brier')&&typeof ref.id==='string'&&
  (ref.kind==='backtest'?/^exp_restricted_[a-f0-9]{64}$/:/^aic_[a-f0-9-]{36}$/).test(ref.id)&&typeof ref.hash==='string'&&hex.test(ref.hash),'固定引用无效');
 check((market==='stocks'||market==='crypto')&&typeof instrument==='string'&&
  (market==='stocks'?/^stock:(?:us|cn):[A-Z0-9.-]{1,20}$/:/^crypto:binance:[A-Z0-9]{1,30}$/).test(instrument),'市场或规范标的无效');
 check(positive(asOf)&&asOf<=now,'截止时点无效或在未来');
 check(positive(bankroll)&&bankroll<=1e15&&typeof currency==='string'&&/^[A-Z]{3,8}$/.test(currency)&&
  (maxFraction===undefined||positive(maxFraction)&&maxFraction<=1)&&
  (minimumSamples===undefined||finite(minimumSamples)&&Number.isSafeInteger(minimumSamples)&&minimumSamples>=20&&minimumSamples<=10000),'资金、币种或风险上限无效');
 const source:SourceRef={kind:ref.kind,id:ref.id,hash:ref.hash};
 const saved=source.kind==='backtest'?await savedBacktest(source,market,instrument,currency,asOf,dep):savedBrier(source,market,instrument,asOf,dep);
 const {contentHash:calculationHash,...result}=previewPositionSizing({stats:saved.stats,bankroll,currency,maxFraction,minimumSamples});
 const body={version:1,reference:source,asOf:iso(asOf),maxAgeDays,...saved,calculationHash,...result,
  interpretation:source.kind==='backtest'?'基于扣费及滑点后的完整平仓轮次，以各轮投入成本标准化盈亏。零损益及未平仓轮次不参与胜负。':'Brier 是无量纲评分。资金币种由用户声明，不提供汇率、赔率、收益或交易指令。',
  stateWrites:0,modelCalls:0,executionEnabled:false};
 return {...body,contentHash:hash(body)};
}
