import {createHash} from 'node:crypto';
import {MARKET_IDS,type MarketId} from './research-contracts';
type Project={id:string;market:MarketId;title:string;version:number;updatedAt:string;openReviews:number};
type Event={id:string;market:MarketId;title?:string;instrument:string;eventAt:string;createdAt:string;postEventSampleSize?:number};
type Review={id:string;market:MarketId;title:string;kind:string;version:string;observedAt?:string;completed:boolean;archived:boolean;invalidReason?:string|null};
type Thesis={version:number;affected:number;summary:string};
type Section<T>={status:'available'|'empty'|'unavailable'|'partial';count:number|null;rows:T[];reason:string|null};
interface Sources {
 projects(market:MarketId):Project[];
 theses(market:MarketId,projectId:string):Thesis|null;
 events(market:MarketId):Event[];
 reviews(market:MarketId):{items:Review[];more:boolean};
}
const timezone='Asia/Shanghai';
const local=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
function ymd(stamp:number){
 const parts=Object.fromEntries(local.formatToParts(stamp).map(p=>[p.type,p.value]));
 return [parts.year,parts.month,parts.day].join('-');
}
function section<T>(rows:T[],partial=false,reason:string|null=null):Section<T>{
 return {rows:rows.slice(0,12),status:partial?'partial':rows.length?'available':'empty',count:partial?null:rows.length,reason};
}
function ifUnavailable<T>(read:()=>Section<T>,reason:string):Section<T>{
 try{return read();}catch{return {rows:[],count:null,status:'unavailable',reason};}
}
export function dailyResearchDesk(market:MarketId,now:number,deps:Sources,options:{includeThesisReviews?:boolean}={}){
 if(!MARKET_IDS.includes(market)||!Number.isFinite(now))throw Error('研究市场或时间无效');
 const day=ymd(now), daytime=(value:string)=>{
  const observed=Date.parse(value);
  return Number.isFinite(observed)&&observed<=now&&ymd(observed)===day;
 };
 let savedProjects:Project[]|undefined;
 const readProjects=()=>savedProjects??=deps.projects(market).filter(p=>p.market===market&&Date.parse(p.updatedAt)<=now)
  .sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
 const inspected=new Map<string,{thesis:Thesis|null;thesisState:string}>();
 const inspect=(item:Project)=>{
  const prior=inspected.get(item.id);if(prior)return prior;
  let thesis:Thesis|null=null,thesisState='saved';
  try{thesis=deps.theses(market,item.id);if(!thesis)thesisState='not_saved';}
  catch{thesisState='unavailable';}
  const result={thesis,thesisState};inspected.set(item.id,result);return result;
 };
 const projects=ifUnavailable(()=>{
  const current=readProjects().filter(p=>daytime(p.updatedAt)||p.openReviews>0);
  let partial=false;
  const rows=current.slice(0,12).map(item=>{
   const {thesis,thesisState}=inspect(item);if(thesisState==='unavailable')partial=true;
   const {id,title,version,updatedAt,openReviews}=item;
   return {id,title,version,updatedAt,openReviews,thesis,thesisState};
  });
  return {...section(rows,partial,partial?'部分论点当前不可读取。':null),count:partial?null:current.length};
 },'本地研究项目当前不可读取。');
 const readTheses=()=>{
  const all=readProjects(),rows:{id:string;title:string;thesis:Thesis}[]=[];
  let partial=all.length>100;
  for(const item of all.slice(0,100)){
   const {thesis,thesisState}=inspect(item);
   if(thesisState==='unavailable')partial=true;
   if(thesis)rows.push({id:item.id,title:item.title,thesis});
  }
  const priority=(row:typeof rows[number])=>row.thesis.summary==='invalidation_observed'?0:row.thesis.affected>0?1:2;
  return {rows:rows.sort((a,b)=>priority(a)-priority(b)),partial};
 };
 let thesisScan:ReturnType<typeof readTheses>|undefined;
 const theses=()=>thesisScan??=readTheses();
 const tracking=options.includeThesisReviews?ifUnavailable(()=>{
  const {rows,partial}=theses();
  return section(rows,partial,partial?'部分项目或论点无法核验。':null);
 },'本地研究项目当前不可读取。'):undefined;
 const thesisReviews=options.includeThesisReviews?ifUnavailable(()=>{
  const {rows,partial}=theses();
  return section(rows.filter(row=>row.thesis.affected>0),partial,partial?'部分项目或论点无法核验，未统计全部待复查论点。':null);
 },'本地研究项目当前不可读取。'):undefined;
 const events=ifUnavailable(()=>{
  const saved=deps.events(market).filter(e=>e.market===market&&daytime(e.createdAt)).sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
  return section(saved.map(({id,title,instrument,eventAt,createdAt,postEventSampleSize})=>
   ({id,title:title||instrument,market,instrument,eventAt,createdAt,postEventSampleSize:Number.isSafeInteger(postEventSampleSize)?postEventSampleSize:null})),
   false,'仅展示今天保存的事件研究，不代表完整市场事件日历。');
 },'本地事件研究当前不可读取。');
 const reviews=ifUnavailable(()=>{
  const data=deps.reviews(market), live=data.items.filter(r=>r.market===market&&!r.completed&&!r.archived);
  return section(live.sort((a,b)=>(Date.parse(b.observedAt||'')||0)-(Date.parse(a.observedAt||'')||0)).map(({id,title,kind,version,observedAt,invalidReason})=>
   ({id,title,kind,version,observedAt:observedAt??null,invalidReason:invalidReason??null})),data.more,
   data.more?'队列超过读取预算，未统计全部未完成项。':null);
 },'本地复查队列当前不可读取。');
 const snapshot={schemaVersion:1,market,day,timezone,asOf:new Date(now).toISOString(),projects,events,reviews,
  ...(tracking?{thesisReviews,tracking}:{}),
  coverage:'只读取已保存的项目、研究和复查记录，不代表市场当天的全部事件。'};
 return {...snapshot,contentHash:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
}
