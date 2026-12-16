import { createHash } from 'node:crypto';
import type { AutomaticComparisonGroup, AutomaticComparisonRound } from './ai-comparison-scheduler';
import type { AiRunnerComparisonSample } from './ai-runner-comparison-group';
import type { AiRunnerDecisionRecord as Decision } from './ai-paper-runner';
import type { UnifiedPaperOrder as Order } from './unified-paper-trading';
import { runnerSnapshotHash, type RunnerDecisionObservation } from './runner-execution-evidence';
import { reviewRejectedIntentPath } from './ai-runner-rejected-path';

type Event = {stage:string;status:string;reason:string};
type Reader = {
  group: AutomaticComparisonGroup; runnerIds:string[]; rounds:AutomaticComparisonRound[]; asOf:string;
  events:(round:AutomaticComparisonRound)=>Event[];
  sample:(round:AutomaticComparisonRound)=>AiRunnerComparisonSample|null;
  observations:(runnerId:string)=>RunnerDecisionObservation[];
  verifiedOrder:(decision:Decision)=>Order|null;
};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const causes: Record<string,string> = {
  schedule:'调度中止',budget:'额度不足',quote:'报价受阻',snapshot:'快照不可核验',
  model:'模型受阻',risk:'风控未通过',orders:'订单门控',unverifiedOrder:'订单引用待核验',
  noIntent:'两账户均未提出交易',rejected:'已拒绝',running:'仍在执行',cancelled:'已取消',unknown:'缺少终态证据'
};

function modelProfile(role:string, rows: Decision[], total:number) {
  const identities=new Map<string,number>();
  const latencies:number[]=[];
  let success=0, failed=0, skipped=0, unverifiedIdentity=0;
  for(const row of rows){
    const status=row.modelCallStatus;
    if(status==='skipped'){skipped++;continue;}
    if(status!=='success' && status!=='failed')continue;
    if(typeof row.modelLatencyMs==='number' && Number.isFinite(row.modelLatencyMs) && row.modelLatencyMs>=0)latencies.push(row.modelLatencyMs);
    if(status==='failed'){failed++;continue;}
    success++;
    const e=row.modelEvidence;
    if(typeof e?.returnedModel!=='string' || !e.returnedModel.trim() || e.returnedModel!==row.modelVersion || !row.modelRequestRef ||
      e.input?.market!==row.market || e.output?.instrument!==row.instrument ||
      digest(e.input)!==e.inputHash || digest(e.output)!==e.outputHash){unverifiedIdentity++;continue;}
    identities.set(e.returnedModel,(identities.get(e.returnedModel)||0)+1);
  }
  latencies.sort((a,b)=>a-b);
  return {role,success,failed,skipped,unknown:total-success-failed-skipped,unverifiedIdentity,
    identities:[...identities].map(([model,count])=>({model,count})),cost:null,
    latencySamples:latencies.length,p95Ms:latencies[Math.ceil(latencies.length*.95)-1]??null};
}

// A closed pair requires one full entry and exit. Never infer a missing leg, split or exchange rate.
function armResult(role:string, orders:Order[], market:string) {
  const open=new Map<string,Order>();
  let closed=0,unmatched=0,net=0,known=0;
  for(const order of orders){
    const key=order.instrumentId;
    if(order.side==='BUY'){
      if(open.has(key))unmatched++;
      open.set(key,order);
      continue;
    }
    const entry=open.get(key);
    open.delete(key);
    if(!entry || order.side!=='SELL' || order.quantity!==entry.quantity || Date.parse(order.timestamp)<Date.parse(entry.timestamp)){
      unmatched++;continue;
    }
    closed++;
    const costs=[entry.feeUsd,entry.slippageUsd,order.feeUsd,order.slippageUsd];
    if(market!=='stocks' || costs.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0))continue;
    const value=(order.price-entry.price)*entry.quantity-(costs as number[]).reduce((a,b)=>a+b,0);
    if(Number.isFinite(net+value)){known++;net+=value;}
  }
  return {role,closed,unmatched:unmatched+open.size,known,netUsd:known && known===closed && !unmatched && !open.size ? net:null};
}

export function comparisonInsights(reader:Reader){
  const {group,runnerIds,asOf}=reader, cutoff=Date.parse(asOf);
  if(runnerIds.length!==3 || new Set(runnerIds).size!==3 || !Number.isFinite(cutoff))throw Error('对照身份不完整');
  const all=reader.rounds.filter(r=>r.groupId===group.groupId && r.market===group.market && r.generation===group.generation);
  const rounds=all.slice(0,120);
  const roles=['规则','AI 评审','AI 自主'];
  const records:Decision[][]=[[],[],[]], fills:Order[][]=[[],[],[]];
  const funnel={scheduled:rounds.length,snapshots:0,decisions:0,orders:0,filled:0};
  const stages=['schedule','budget','quote','snapshot','model','risk','orders'].map(stage=>({stage,passed:0,blocked:0,unknown:0,skipped:0}));
  const reasons=new Map<string,string[]>(), seen=new Set<string>(), seenOrders=new Set<string>();
  const opportunities:Array<{id:string;instrument:string;role:string;at:string;reason:string;horizons:any[];url:string}>=[];
  const observations=new Map<string,RunnerDecisionObservation[]>();
  let rejectedBuys=0,paired=0,invalid=0;
  function reason(code:string,id:string){
    const list=reasons.get(code)||[];list.push(id);reasons.set(code,list);
  }
  for(const round of rounds){
    const at=Date.parse(round.at);
    if(!Number.isFinite(at)||at>cutoff||!group.instruments.includes(round.instrument)||round.model!==group.model||seen.has(round.id)){
      invalid++;reason('unknown',round.id);for(const s of stages)s.unknown++;continue;
    }
    seen.add(round.id);
    const events=reader.events(round);
    for(const s of stages){
      const event=events.filter(e=>e.stage===s.stage).at(-1);
      if(event?.status==='passed')s.passed++;
      else if(event?.status==='skipped')s.skipped++;
      else if(event?.status==='failed'||event?.status==='blocked')s.blocked++;
      else s.unknown++;
    }
    const sample=reader.sample(round),snap=sample?.snapshots?.[0];
    const valid=sample && (!snap?.dataAt || (typeof snap.dataAt==='string' && Date.parse(snap.dataAt)<=Date.parse(sample.at))) && sample.id===round.id && sample.groupId===group.groupId &&
      Date.parse(sample.at)>=at && Date.parse(sample.at)<=cutoff && sample.snapshots?.length===1 &&
      snap?.market===group.market && snap.instrument===round.instrument && runnerSnapshotHash(snap)===snap.snapshotHash;
    if(valid)funnel.snapshots++;
    const results=valid && Array.isArray(sample.results)?sample.results as Decision[]:[];
    const selected=runnerIds.map(id=>{
      const matched=results.filter(d=>d?.runnerId===id);
      const d=matched[0];
      return matched.length===1 && d.id && d.market===round.market && d.instrument===round.instrument &&
        d.snapshotHash===snap?.snapshotHash && Date.parse(d.at)>=Date.parse(sample!.at) && Date.parse(d.at)<=cutoff &&
        ['BUY','SELL','REVIEW','NONE','REJECTED'].includes(d.action) ? d:null;
    });
    const pair=!!(selected[0] && selected[2] && selected[0].id!==selected[2].id);
    if(pair)paired++;
    if(selected.some(Boolean))funnel.decisions++;
    let order=false,filled=false;
    for(const [i,d] of selected.entries()){
      if(!d)continue;
      records[i].push(d);
      if(i===1)continue;
      if(d.orderId){
        order=true;
        const verified=reader.verifiedOrder(d);
        if(verified && verified.id===d.orderId && verified.side===d.action &&
          Date.parse(verified.timestamp)>=Date.parse(d.at) && Date.parse(verified.timestamp)<=cutoff &&
          Number.isFinite(verified.price) && verified.price>0 && Number.isFinite(verified.quantity) && verified.quantity>0 &&
          !seenOrders.has(d.orderId)){
          seenOrders.add(d.orderId);filled=true;
          if(pair)fills[i].push(verified);
        }
      }
      if(d.action==='REJECTED' && d.requestedIntent?.action==='BUY' && !d.orderId){
        rejectedBuys++;
        if(opportunities.length>=12)continue;
        if(!observations.has(d.runnerId))observations.set(d.runnerId,reader.observations(d.runnerId));
        const rows=observations.get(d.runnerId)!;
        const starts=rows.filter(r=>r.decision.id===d.id && r.snapshot.hash===d.snapshotHash && digest(r.decision)===digest(d));
        const review=starts.length===1?reviewRejectedIntentPath(starts[0],rows,asOf):null;
        opportunities.push({id:d.id,at:d.at,instrument:d.instrument,role:roles[i],
          reason:review?.reason||'原始拒单观察无法匹配',horizons:review?.horizons||[],
          url:'/api/ai-runners/'+encodeURIComponent(d.runnerId)+'/history/'+encodeURIComponent(d.id)+'/replay'});
      }
    }
    if(order)funnel.orders++;
    if(filled){funnel.filled++;continue;}
    const blockers=[...events].reverse().filter(e=>['blocked','failed'].includes(e.status));
    const blocked=blockers.find(e=>e.stage!=='orders')||blockers[0];
    reason(order?'unverifiedOrder':round.status==='running'?'running':round.status==='cancelled'?'cancelled':
      blocked?.stage || (selected.some(d=>d?.action==='REJECTED')?'rejected':
      pair && selected[0]?.action==='NONE' && selected[2]?.action==='NONE'?'noIntent':'unknown'),round.id);
  }
  const arms=[0,2].map(i=>armResult(roles[i],fills[i].sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp)),group.market));
  const models=[1,2].map(i=>modelProfile(roles[i],records[i],rounds.length));
  const participating=records[0].concat(records[2]);
  const eligible=new Set(participating.map(d=>d.id)).size===participating.length && group.market==='stocks' && rounds.every(r=>r.status==='completed') && all.length===rounds.length && paired===rounds.length && funnel.filled===funnel.orders &&
    seenOrders.size===participating.filter(r=>r.orderId).length &&
    participating.every(d=>!['BUY','SELL'].includes(d.action)||!!d.orderId) &&
    models[1].success===paired && models[1].identities.length===1 && !models[1].unverifiedIdentity &&
    arms.every(arm=>arm.closed>=20 && arm.netUsd!==null);
  return {asOf,groupId:group.groupId,generation:group.generation,market:group.market,total:rounds.length,
    truncated:all.length>rounds.length,invalid,funnel,stages,models,opportunities,rejectedBuys,
    causes:[...reasons].map(([code,ids])=>({code,label:causes[code]||causes.unknown,count:ids.length,examples:ids.slice(0,3)})),
    challenge:{arms,paired,winner:eligible ? arms[0].netUsd===arms[1].netUsd?'持平':
      Number(arms[0].netUsd)>Number(arms[1].netUsd) ? arms[0].role : arms[1].role : null},
    modelCalls:0,orderChanges:0,executionEnabled:false};
}
