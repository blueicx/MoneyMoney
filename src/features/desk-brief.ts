import {createHash} from 'node:crypto';
import type {MarketId} from './research-contracts';
import type {dailyResearchDesk} from './daily-research-desk';
import type {StrategyResearchDriftStore} from './strategy-research-drift-records';
import {parseEvidenceTimestamp} from '../utils/evidence-time';

const day=86400000;
type Reference={id:string;contentHash:string;asOf:string;currency:string;adjustment:string;source:string};
type Point={at:number;close:number;activity:number|null};
const timestamp=(v:unknown)=>v instanceof Date?v.getTime():parseEvidenceTimestamp(
 /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(String(v))?String(v).replace(' ','T')+'Z':String(v??''));
const pct=(a:number,b:number)=>a>0&&Number.isFinite((b/a-1)*100)?(b/a-1)*100:null;

// The caller reads an exact observed snapshot. Never skip an invalid intervening bar.
export function marketWindow(market:MarketId,instrument:string,rows:Record<string,unknown>[],reference:Reference,now:number){
 const asOf=timestamp(reference.asOf),points:Point[]=[];
 const empty={instrument,reference,points,regime:null,returnPct:null,drawdownPct:null,activityChangePct:null,netFlow:null};
 if(!(asOf<=now&&asOf>=now-7*day)||!reference.source||!reference.currency||!['stocks','crypto'].includes(market))return empty;
 for(let i=rows.length-1;i>=0&&points.length<30;i--){
  const row=rows[i],at=timestamp(row.timestamp),known=timestamp(row.availabilityObservedAt);
  if(at+day>asOf&&!points.length)continue;
  const gap=points.length?points[0].at-at:day;
  if(i>0&&timestamp(rows[i-1].timestamp)>=at)break;
  if(!(at<=known&&known<=asOf)||(!points.length&&now-at>4*day)||gap<day||gap>(market==='stocks'?4:1)*day||
   typeof row.close!=='number'||!Number.isFinite(row.close)||row.close<=0||row.close>=1e15)break;
  const value=reference.adjustment==='unadjusted'&&typeof row.volume==='number'&&row.volume>=0?row.close*row.volume:NaN;
  points.unshift({at,close:row.close,activity:Number.isFinite(value)?value:null});
 }
 const recent=points.slice(-10);
 let activityChangePct:number|null=null;
 if(recent.length===10&&recent.every(p=>p.activity!==null)){
  const sum=(start:number)=>recent.slice(start,start+5).reduce((n,p)=>n+p.activity!,0);
  if(Number.isFinite(sum(0)))activityChangePct=pct(sum(0),sum(5));
 }
 if(points.length<21)return {...empty,activityChangePct};
 const prices=points.slice(-21).map(p=>p.close);
 let peak=prices[0],drawdownPct=0;
 for(const price of prices){peak=Math.max(peak,price);drawdownPct=Math.min(drawdownPct,pct(peak,price)!);}
 const returnPct=pct(prices[0],prices[20]);
 const regime=returnPct===null?null:returnPct>=3?'up':returnPct<=-3?'down':'range';
 return {...empty,regime,returnPct,drawdownPct,activityChangePct};
}
type Window=ReturnType<typeof marketWindow>;
type Ledger={accountId:string;revision:number;currency:string;cash:string;availableCash:string;maxPositionAmount:string;
 verified:boolean;lastEvaluateUntil:number|null;positions:{market:string;instrument:string;quantity:string}[]};
const scale=100000000n;
function units(value:string){
 if(!/^\d{1,15}(?:\.\d{1,8})?$/.test(value))throw Error('账本精度不可核验');
 const [whole,tail='']=value.split('.');
 return BigInt(whole)*scale+BigInt(tail.padEnd(8,'0'));
}
function decimal(value:bigint){
 const tail=(value%scale).toString().padStart(8,'0').replace(/0+$/,'');
 return String(value/scale)+(tail?'.'+tail:'');
}
export function portfolioRadar(ledger:Ledger,windows:Window[],market:MarketId){
 const cash=units(ledger.cash),available=units(ledger.availableCash),limit=units(ledger.maxPositionAmount);
 if(available>cash)throw Error('冻结余额不可核验');
 let total=cash,largest=0n;
 const times=new Set<number>();
 const positions=ledger.positions.filter(p=>p.market===market).slice(0,20).map(p=>{
  const w=windows.find(w=>w.instrument===p.instrument),point=w?.points.at(-1);
  const missing={instrument:p.instrument,value:null,overLimit:null};
  if(!ledger.verified||!w||!point||w.reference.currency!==ledger.currency||w.reference.adjustment!=='unadjusted'||
   ledger.lastEvaluateUntil!==null&&point.at<ledger.lastEvaluateUntil||Number(point.close.toFixed(8))!==point.close)return missing;
  const value=units(p.quantity)*units(point.close.toFixed(8))/scale;
  if(value===0n)return missing;
  times.add(point.at);total+=value;if(value>largest)largest=value;
  return {instrument:p.instrument,value:decimal(value),overLimit:value>limit};
 });
 const complete=ledger.verified&&positions.length===ledger.positions.length&&positions.every(p=>p.value!==null)&&times.size<=1;
 return {accountId:ledger.accountId,revision:ledger.revision,positions,currency:ledger.currency,availableCash:ledger.availableCash,
  frozenCash:decimal(cash-available),maxPositionAmount:ledger.maxPositionAmount,complete,
  largestPct:complete&&total>0n?Number(largest*10000n/total)/100:null,
  reason:'仅按本市场自选未复权同日收盘估算。账本引用、币种或时点不齐时不计算完整集中度。'};
}

type Desk=ReturnType<typeof dailyResearchDesk>;
type Scan={count:number|null;rows:{window?:Window;instrument?:string;reason?:string}[]};
type Reviews=ReturnType<StrategyResearchDriftStore['reviews']>;
export function buildDeskBrief(desk:Desk,scan:Scan,drift:Reviews|null,ledger:Ledger|null){
 const windows=scan.rows.flatMap(r=>r.window?.points.length?[r.window]:[]);
 const byWindow=new Map<string,Window[]>();
 for(const w of windows){
  const k=JSON.stringify([w.reference.currency,w.reference.adjustment,w.reference.source,w.points.slice(-10).map(p=>p.at)]);
  const cohort=byWindow.get(k)??[];cohort.push(w);byWindow.set(k,cohort);
 }
 const groups=[...byWindow.values()].map(ws=>({
  currency:ws[0].reference.currency,adjustment:ws[0].reference.adjustment,source:ws[0].reference.source,
  instruments:ws.sort((a,b)=>(b.activityChangePct??-Infinity)-(a.activityChangePct??-Infinity)).map(w=>w.instrument)
 }));
 const alerts=(drift??[]).filter(d=>d.record.preview.market===desk.market&&Date.parse(d.record.confirmedAt)<=Date.parse(desk.asOf))
  .map(d=>({id:d.record.id,at:d.record.confirmedAt,version:d.evidenceVersion,instrument:d.record.preview.instrument,
   status:d.evidenceStatus==='current'?d.record.preview.status:'needs_review'})).reverse();
 const body={schema:1,market:desk.market,day:desk.day,asOf:desk.asOf,deskHash:desk.contentHash,
  watched:scan.count,windows,groups,missing:scan.rows.filter(r=>!r.window?.points.length).map(r=>({instrument:r.instrument,reason:r.reason})),
  alerts:alerts.slice(0,20),diagnoses:drift?alerts.length:null,
  theses:desk.tracking??desk.thesisReviews,events:desk.events,reviews:desk.reviews,
  risk:ledger?portfolioRadar(ledger,windows,desk.market):null,
  methodology:'最多 8 个自选。最近 20 段收盘变动达到 ±3% 标记上涨或下跌，其余为区间。活跃度比较最近 5 笔与此前 5 笔收盘价 × 成交量之和，仅作轮动代理，不代表净资金流。诊断来自已保存记录，不触发模型、调度或交易。'};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
export const thesisLabels:Record<string,string>={invalidation_observed:'已记录失效条件',conditions_observed:'已选条件已人工核对',unknown:'尚不能判断'};
const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function renderDeskBrief(report:ReturnType<typeof buildDeskBrief>){
 const {day,asOf,windows,market,risk,alerts,theses,events,methodology,contentHash}=report;
 const fmt=(n:number|null)=>n===null?'未知':n.toFixed(2)+'%';
 const list=(xs:string[])=>xs.length?'<ul>'+xs.map(s=>'<li>'+escape(s)+'</li>').join('')+'</ul>':'<p>暂无可列出的记录，覆盖可能不完整。</p>';
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>每日投资简报</title>'+
 '<style>body{font:16px/1.6 system-ui;max-width:55rem;margin:2em auto;padding:0 1em;overflow-wrap:anywhere;color:#192635}h2{font-size:1.2em;border-bottom:1px solid #aaa;break-after:avoid}li{break-inside:avoid}small{color:#475569}</style>'+
 '<h1>每日投资简报 · '+escape(day)+'</h1><small>'+escape(market+' · '+asOf+' · SHA-256 '+contentHash)+'</small><p>'+escape(methodology)+'</p>'+
 '<h2>自选行情与轮动 · '+windows.length+' / '+(report.watched??'未知')+'</h2>'+list(windows.map(w=>w.instrument+' · '+w.reference.currency+' · 20 段 '+fmt(w.returnPct)+' · 最大回撤 '+fmt(w.drawdownPct)+' · 活跃度变化 '+fmt(w.activityChangePct)+' · '+w.reference.source+' · '+w.reference.id+' · '+w.reference.contentHash))+
 '<h2>模拟组合</h2>'+(risk?escape(risk.accountId+' · '+risk.currency+' · 可用现金 '+risk.availableCash+' · 冻结 '+risk.frozenCash+' · 最大持仓占比 '+fmt(risk.largestPct)+' · '+risk.reason)+list(risk.positions.map(p=>p.instrument+' · '+(p.value??'未知')+(p.overLimit?' · 超过单仓上限':''))):'未选择账户')+
 '<h2>投资逻辑追踪</h2>'+list((theses?.rows??[]).map(t=>t.title+' · v'+t.thesis.version+' · '+(thesisLabels[t.thesis.summary]||'未知')+' · '+t.thesis.affected+' 项条件需复查'))+
 '<h2>今日保存的事件</h2>'+list(events.rows.map(e=>e.title))+
 '<h2>策略复核</h2>'+list(alerts.map(a=>a.instrument+' · '+a.status+' · '+a.at+' · '+a.version))+'</html>';
}
