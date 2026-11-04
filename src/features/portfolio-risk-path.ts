import {createHash} from 'node:crypto';
import {createStressScenarioStore,type StressScenarioDependencies} from './saved-stress-scenarios';

type Stage={name:string;spotShockPct:number;ivShiftPctPoints:number;elapsedDays:number;liquidityHaircutPct:number};
type Input={recordId:string;ratePct:number;dividendYieldPct:number;feePerContractUsd:number;stages:Stage[]};
type Dependencies=Pick<StressScenarioDependencies,'now'|'loadSnapshot'|'loadOptionSnapshot'|'isRegisteredIdentity'> & {readRecord:(id:string)=>unknown|Promise<unknown>};
const stable=(value:any):string=>Array.isArray(value)?`[${value.map(stable).join(',')}]`:value&&typeof value==='object'?`{${Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>`${JSON.stringify(key)}:${stable(item)}`).join(',')}}`:JSON.stringify(value);
const digest=(value:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(value)))).digest('hex');
const finite=(value:unknown,min:number,max:number):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const rounded=(value:number)=>{if(!Number.isFinite(value))throw Error('路径结果超出数值范围');return Number(value.toFixed(8));};

/** Revalues a frozen saved portfolio in isolated memory; it never writes a research or execution ledger. */
export async function previewPortfolioRiskPath(input:Input,deps:Dependencies){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['recordId','ratePct','dividendYieldPct','feePerContractUsd','stages'].includes(key))||typeof input.recordId!=='string'||!input.recordId||input.recordId.length>200)throw Error('路径请求字段无效');
 if(!finite(input.ratePct,-10,30)||!finite(input.dividendYieldPct,0,30)||!finite(input.feePerContractUsd,0,1000))throw Error('利率、股息率及费用假设无效');
 if(!Array.isArray(input.stages)||input.stages.length<1||input.stages.length>12)throw Error('需要1–12个有序阶段');
 const names=input.stages.map(stage=>typeof stage?.name==='string'?stage.name.trim():'');
 if(names.some(name=>!name||name.length>80)||new Set(names).size!==names.length)throw Error('阶段名称为空、重复或过长');
 for(const stage of input.stages)if(!stage||Object.keys(stage).some(key=>!['name','spotShockPct','ivShiftPctPoints','elapsedDays','liquidityHaircutPct'].includes(key))||!finite(stage.spotShockPct,-100,100)||!finite(stage.ivShiftPctPoints,-25,25)||!finite(stage.elapsedDays,0,36500)||!finite(stage.liquidityHaircutPct,0,100))throw Error('阶段价格、波动率、时间或流动性假设无效');
 const record=await deps.readRecord(input.recordId) as any;
 if(!record||record.id!==input.recordId||record.kind!=='portfolio'||!Array.isArray(record.resolvedPositions)||!Array.isArray(record.sourceSnapshotRefs)||!record.contentHash)throw Error('已保存组合压力记录不可用');
 const {contentHash,...recordBody}=record;if(!/^[a-f0-9]{64}$/.test(contentHash)||digest(recordBody)!==contentHash)throw Error('已保存组合记录 Hash 不一致');
 if(record.resolvedPositions.length<1||record.resolvedPositions.length>20)throw Error('已保存组合头寸数量无效');
 const expected=new Map<string,string>();for(const ref of record.sourceSnapshotRefs){if(!ref||typeof ref.id!=='string'||!/^[a-f0-9]{64}$/.test(ref.contentHash)||expected.has(ref.id)&&expected.get(ref.id)!==ref.contentHash)throw Error('组合快照引用不一致');expected.set(ref.id,ref.contentHash);}
 const supported:Array<{index:number;selection:any}>=[],originalOmissions:Array<{index:number;identity:string;reason:string}>=[];
 for(const [index,item] of record.resolvedPositions.entries()){
  const selection=item?.selection,evaluated=item?.evaluated,identity=String(selection?.identity||evaluated?.identity||'未知');
  if(!selection||!evaluated||evaluated.status==='unsupported'){const missing=record.unsupported?.find((entry:any)=>entry.identity===identity);originalOmissions.push({index,identity,reason:missing?.reason||'原组合缺少可估值证据'});continue;}
  if(selection.kind==='option-group')supported.push({index,selection:{identity,kind:'option-group',optionSnapshotId:selection.optionSnapshotId,legs:selection.legs,multiplier:selection.multiplier}});
  else supported.push({index,selection:{identity,kind:selection.kind,quantity:selection.quantity,direction:selection.direction,snapshotRefs:selection.snapshotRefs}});
 }
 const data=new Map<string,unknown>(),memory:NonNullable<StressScenarioDependencies['state']>={health:{ok:true},get:<T>(key:string)=>(data.has(key)?structuredClone(data.get(key)) as T:null),set:<T>(key:string,value:T)=>{data.set(key,structuredClone(value));},transaction:<T>(fn:()=>T)=>fn(),appendAudit:()=>{}};
 // Freeze each validated source once per preview so stages cannot mix different reads.
 const priceSnapshots=new Map<string,Promise<Awaited<ReturnType<NonNullable<Dependencies['loadSnapshot']>>>>>,optionSnapshots=new Map<string,ReturnType<NonNullable<Dependencies['loadOptionSnapshot']>>>();
 const engine=createStressScenarioStore({state:memory,now:deps.now,loadSnapshot:id=>{if(!priceSnapshots.has(id))priceSnapshots.set(id,Promise.resolve(deps.loadSnapshot?.(id)??null).then(snapshot=>snapshot&&expected.get(id)===snapshot.contentHash?structuredClone(snapshot):null));return priceSnapshots.get(id)!;},loadOptionSnapshot:id=>{if(!optionSnapshots.has(id)){const snapshot=deps.loadOptionSnapshot?.(id);optionSnapshots.set(id,snapshot&&expected.get(id)===snapshot.contentHash?structuredClone(snapshot):null);}return optionSnapshots.get(id)!;},isRegisteredIdentity:deps.isRegisteredIdentity});
 let priceFactor=1,ivShift=0,elapsed=0;const previous=new Map<number,number|null>(),stages:any[]=[];
 for(const [stageIndex,stage] of input.stages.entries()){
  priceFactor*=1+stage.spotShockPct/100;ivShift+=stage.ivShiftPctPoints;elapsed+=stage.elapsedDays;
  if(!Number.isFinite(priceFactor)||!Number.isFinite(ivShift)||!Number.isFinite(elapsed))throw Error('累计阶段假设超出数值范围');
  const cumulativePct=(priceFactor-1)*100,omissions=originalOmissions.map(row=>({...row})),byIndex=new Map<number,any>();
  if(supported.length&&Math.abs(cumulativePct)<=100+1e-10){
   const shock={name:names[stageIndex],pct:Math.max(-100,Math.min(100,cumulativePct)),optionScenario:{spotShockPct:cumulativePct,ivShiftPctPoints:ivShift,elapsedDays:elapsed,ratePct:input.ratePct,dividendYieldPct:input.dividendYieldPct,feePerContractUsd:input.feePerContractUsd}};
   const result=await engine.savePortfolio({revision:0,asOf:record.asOf,holdingSource:'manual',positions:supported.map(item=>item.selection),shocks:[shock]},'risk-path',`risk-path-stage-${stageIndex}`);
   for(const [index,item] of supported.entries()){
    const position=result.positions[index],identity=item.selection.identity,prior=stageIndex===0?0:previous.get(item.index)??null;
    if(position?.status==='unsupported'||!position?.shocked?.length){const missing=result.unsupported.find((row:any)=>row.identity===identity),reason=missing?.reason||'该阶段缺少可估值证据';omissions.push({index:item.index,identity,reason});byIndex.set(item.index,{identity,status:'unavailable',currency:position?.currency||null,cumulativePnl:null,incrementalPnl:null,assumedExitCost:null,reason});previous.set(item.index,null);continue;}
    const valued=position.shocked[0],pnl=valued.pnl,exitCost=position.kind!=='option-group'&&position.direction==='long'&&finite(valued.shockedMark,0,Number.MAX_VALUE)?rounded(valued.shockedMark*position.quantity*stage.liquidityHaircutPct/100):null;
    const assumedOptionClosingFeeUsd=position.kind==='option-group'?rounded(valued.result.entryFeesUsd):null;
    byIndex.set(item.index,{identity,status:'modeled',currency:position.currency,cumulativePnl:pnl,incrementalPnl:prior===null?null:rounded(pnl-prior),assumedExitCost:exitCost,assumedOptionClosingFeeUsd,reason:exitCost===null?'缺少可核验的退出模型':'按该阶段假设折价估算全部多头名义退出成本；不是盘口或成交价'});previous.set(item.index,pnl);
   }
  }else for(const item of supported){const reason='累计价格冲击超出当前情景引擎支持范围';omissions.push({index:item.index,identity:item.selection.identity,reason});byIndex.set(item.index,{identity:item.selection.identity,status:'unavailable',currency:null,cumulativePnl:null,incrementalPnl:null,assumedExitCost:null,reason});previous.set(item.index,null);}
  for(const missing of originalOmissions){byIndex.set(missing.index,{identity:missing.identity,status:'unavailable',currency:null,cumulativePnl:null,incrementalPnl:null,assumedExitCost:null,reason:missing.reason});previous.set(missing.index,null);}
  const positions=[...byIndex.entries()].sort(([a],[b])=>a-b).map(([,value])=>value),totals:Record<string,{cumulativePnl:number;incrementalPnl:number|null;assumedExitCostSubtotal:number;assumedOptionClosingFeeSubtotal:number;cashDemand:null;partial:boolean}>={};
  for(const position of positions){if(position.status!=='modeled'||!position.currency)continue;const total=totals[position.currency]||{cumulativePnl:0,incrementalPnl:0,assumedExitCostSubtotal:0,assumedOptionClosingFeeSubtotal:0,cashDemand:null,partial:false};total.cumulativePnl=rounded(total.cumulativePnl+position.cumulativePnl);total.incrementalPnl=total.incrementalPnl===null||position.incrementalPnl===null?null:rounded(total.incrementalPnl+position.incrementalPnl);if(position.assumedExitCost===null)total.partial=true;else total.assumedExitCostSubtotal=rounded(total.assumedExitCostSubtotal+position.assumedExitCost);if(position.assumedOptionClosingFeeUsd!==null)total.assumedOptionClosingFeeSubtotal=rounded(total.assumedOptionClosingFeeSubtotal+position.assumedOptionClosingFeeUsd);totals[position.currency]=total;}
  if(omissions.length)for(const total of Object.values(totals))total.partial=true;
  stages.push({name:names[stageIndex],spotShockPct:stage.spotShockPct,cumulativeSpotShockPct:rounded(cumulativePct),ivShiftPctPoints:stage.ivShiftPctPoints,cumulativeIvShiftPctPoints:rounded(ivShift),elapsedDays:stage.elapsedDays,cumulativeElapsedDays:rounded(elapsed),liquidityHaircutPct:stage.liquidityHaircutPct,positions,currencyTotals:totals,omissions,partial:omissions.length>0||positions.some(position=>position.assumedExitCost===null)});
 }
 const body={version:2,modelVersion:'risk-path-v2',record:{id:record.id,contentHash:record.contentHash,asOf:record.asOf},evidence:{recordId:record.id,recordContentHash:record.contentHash,sourceSnapshotRefs:JSON.parse(JSON.stringify(record.sourceSnapshotRefs)),coverage:JSON.parse(JSON.stringify(record.coverage)),dataStatus:'saved-snapshot-only' as const},input:JSON.parse(JSON.stringify(input)),stages,partial:stages.some(stage=>stage.partial),executionEnabled:false as const,orderChanges:0 as const,cashDemand:null,reason:'价格冲击按阶段复合，IV和时间按阶段累加；退出折价和期权单边平仓手续费仅为用户假设，手续费不计入模型损益。缺少盘口、保证金及结算证据时现金需求未知。各币种独立，不创建订单。'};
 return {...body,contentHash:digest(body)};
}
