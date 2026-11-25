import {createHash} from 'node:crypto';
import type {UpcomingEvent,UpcomingEventCalendar} from './event-calendar';

type CalendarSlice=Pick<UpcomingEventCalendar,'fetchedAt'|'startDate'|'endDate'|'events'>;
type Position={market:string;instrument:string;quantity:string};
type SimulatedPositions={accountId:string;revision:number;positions:Position[]};
type Sources={watchlist:()=>string[];simulation?:()=>SimulatedPositions|null};
type SourceStatus='available'|'unavailable'|'not_selected';
const MAX_EVENTS=2000;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const symbol=(value:unknown)=>typeof value==='string'&&/^[A-Z][A-Z0-9.-]{0,14}$/i.test(value)?value.toUpperCase():null;
const stock=(value:unknown)=>typeof value==='string'?symbol(/^stock:(?:us|nasdaq|nyse):([^:]+)$/i.exec(value)?.[1]):null;
const instant=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)?Date.parse(value):NaN;
const scheduled=(event:Pick<UpcomingEvent,'scheduledAt'|'date'>)=>instant(event.scheduledAt??event.date);

export function calendarEventPhase(event:Pick<UpcomingEvent,'scheduledAt'|'date'|'source'|'retrievedAt'|'actual'>,now:number){
 const at=scheduled(event);
 if(!Number.isFinite(at)||!Number.isFinite(now))return 'schedule_unknown' as const;
 if(at>now)return 'planned' as const;
 const retrieved=instant(event.retrievedAt);
 const source=typeof event.source==='string'?event.source.trim():'';
 const actual=typeof event.actual==='string'?event.actual.trim():'';
 const placeholder=/^(?:[-–—]+|n\/?a|unknown|pending|tbd|未公布|未知)$/i;
 return source&&actual&&!placeholder.test(actual)&&retrieved>=at&&retrieved<=now?'source_reported' as const:'past_unconfirmed' as const;
}

export function buildCalendarReview(calendar:CalendarSlice|null,now:number,deps:Sources){
 let watchlistStatus:SourceStatus='unavailable',simulationStatus:SourceStatus=deps.simulation?'unavailable':'not_selected';
 let accountId:string|null=null,revision:number|null=null;
 const watched=new Set<string>(),held=new Set<string>();
 try{
  const ids=deps.watchlist();if(!Array.isArray(ids)||ids.length>MAX_EVENTS)throw Error();
  for(const id of ids){const value=stock(id);if(value)watched.add(value);}
  watchlistStatus='available';
 }catch{}
 if(deps.simulation)try{
  const sim=deps.simulation();
  if(!sim||!sim.accountId||!Number.isSafeInteger(sim.revision)||sim.revision<0||
    !Array.isArray(sim.positions)||sim.positions.length>MAX_EVENTS)throw Error();
  for(const pos of sim.positions){
   if(pos.market!=='stocks')continue;
   const value=stock(pos.instrument);
   if(!value||typeof pos.quantity!=='string'||!/^\d{1,12}(?:\.\d{1,8})?$/.test(pos.quantity))throw Error();
   if(/[1-9]/.test(pos.quantity))held.add(value);
  }
  accountId=sim.accountId;revision=sim.revision;simulationStatus='available';
 }catch{}
 const fetchedAt=instant(calendar?.fetchedAt);
 const usable=!!calendar&&fetchedAt<=now&&fetchedAt>=now-3*86400000&&
  /^\d{4}-\d\d-\d\d$/.test(calendar.startDate)&&/^\d{4}-\d\d-\d\d$/.test(calendar.endDate)&&
  calendar.endDate>calendar.startDate&&Array.isArray(calendar.events)&&calendar.events.length<=MAX_EVENTS;
 const matches=(usable?calendar.events:[]).flatMap(row=>{
  if(!row||row.category!=='earnings'||row.country!=='US'||typeof row.id!=='string'||typeof row.title!=='string')return [];
  const ticker=symbol(row.symbol);
  if(!ticker)return [];
  const watchlist=watchlistStatus==='available'?watched.has(ticker):null;
  const simulation=simulationStatus==='available'?held.has(ticker):null;
  if(watchlist!==true&&simulation!==true)return [];
  const phase=calendarEventPhase(row,now);
  const event={id:row.id,symbol:ticker,title:typeof row.titleZh==='string'&&row.titleZh?row.titleZh:row.title,
   scheduledAt:Number.isFinite(scheduled(row))?new Date(scheduled(row)).toISOString():null,
   retrievedAt:Number.isFinite(instant(row.retrievedAt))&&instant(row.retrievedAt)<=now?row.retrievedAt!:null,
   source:typeof row.source==='string'?row.source:null,
   actual:phase==='source_reported'?row.actual:null,timingPrecision:'approximate' as const};
  const reviewSteps=phase==='planned'?['verify_schedule','freeze_hypothesis','review_simulated_exposure']:
   phase==='schedule_unknown'?['verify_schedule']:['confirm_occurrence','compare_frozen_hypothesis','record_follow_up'];
  return [{...event,phase,watchlist,simulation,reviewSteps,evidenceHash:hash(event)}];
 });
 const status=!usable?'unavailable':watchlistStatus==='unavailable'||simulationStatus==='unavailable'?'partial':'available';
 const body={schemaVersion:1,market:'stocks',status,coverage:'saved_slice',asOf:new Date(now).toISOString(),
  calendar:usable?{fetchedAt:calendar.fetchedAt,startDate:calendar.startDate,endDate:calendar.endDate}:null,
  watchlist:{status:watchlistStatus},simulation:{status:simulationStatus,accountId,revision},count:matches.length,rows:matches.slice(0,24)};
 return {...body,contentHash:hash(body)};
}
