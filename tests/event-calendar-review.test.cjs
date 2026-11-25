const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {calendarEventPhase,buildCalendarReview}=require('../src/features/event-calendar-review');

const now=Date.parse('2026-11-25T13:00:00Z');
const event=(overrides={})=>({id:'nasdaq-aapl',category:'earnings',country:'US',symbol:'AAPL',title:'AAPL earnings',
 date:'2026-11-25T12:00:00Z',scheduledAt:'2026-11-25T12:00:00Z',retrievedAt:'2026-11-25T12:30:00Z',source:'Nasdaq',actual:null,...overrides});
const calendar=(events)=>({fetchedAt:'2026-11-25T12:30:00Z',startDate:'2026-11-25',endDate:'2026-12-02',events});

test('elapsed schedule is not publication; only a dated source value qualifies as source reported',()=>{
 assert.equal(calendarEventPhase(event(),now),'past_unconfirmed');
 assert.equal(calendarEventPhase(event({actual:'0.00'}),now),'source_reported');
 for(const patch of [{actual:'—'},{actual:'N/A'},{actual:'0',retrievedAt:undefined},{actual:'0',source:''},{actual:'0',retrievedAt:'2026-11-25T12:00:01-02:00'}]){
  assert.equal(calendarEventPhase(event(patch),now),'past_unconfirmed');
 }
 assert.equal(calendarEventPhase(event({scheduledAt:'2026-11-25T15:00:00Z',actual:'0.00'}),now),'planned');
 assert.equal(calendarEventPhase(event({date:'?',scheduledAt:'?'}),now),'schedule_unknown');
});

test('saved review matches only canonical US stock identities and includes the selected simulation revision',()=>{
 const aapl=event(),msft=event({id:'nasdaq-msft',symbol:'MSFT',scheduledAt:'2026-11-26T12:00:00Z'});
 const result=buildCalendarReview(calendar([aapl,msft,event({id:'non-us',country:'CA'}),event({id:'macro',category:'macro'}),
  event({id:'not-selected',symbol:'NVDA'}),event({id:'name-match',symbol:'FB',title:'AAPL report'})]),now,{
  watchlist:()=>['stock:nasdaq:AAPL','crypto:binance:NVDA','option:cboe:NVDA','FB'],
  simulation:()=>({accountId:'experiment-a',revision:4,positions:[{market:'stocks',instrument:'stock:us:MSFT',quantity:'0.1'},
   {market:'crypto',instrument:'stock:us:NVDA',quantity:'1'},{market:'stocks',instrument:'stock:us:NVDA',quantity:'0'}]})
 });
 assert.deepEqual(result.rows.map(row=>[row.id,row.watchlist,row.simulation,row.phase]),[
  ['nasdaq-aapl',true,false,'past_unconfirmed'],['nasdaq-msft',false,true,'planned']]);
 assert.equal(result.simulation.revision,4);
 assert.equal(result.rows[0].timingPrecision,'approximate');
 assert.deepEqual(result.rows[0].reviewSteps,['confirm_occurrence','compare_frozen_hypothesis','record_follow_up']);
 assert.deepEqual(result.rows[1].reviewSteps,['verify_schedule','freeze_hypothesis','review_simulated_exposure']);
 assert.equal(result.coverage,'saved_slice');
});

test('unreadable private sources and missing or future calendar evidence do not become clean empty results',()=>{
 const read=()=>{throw Error('private absolute path');};
 const result=buildCalendarReview(calendar([event()]),now,{watchlist:read,simulation:()=>null});
 assert.equal(result.watchlist.status,'unavailable');
 assert.equal(result.simulation.status,'unavailable');
 assert.equal(result.status,'partial');
 assert.doesNotMatch(JSON.stringify(result),/absolute path/);
 const future={...calendar([event()]),fetchedAt:'2026-11-25T13:00:01Z'};
 assert.equal(buildCalendarReview(future,now,{watchlist:()=>[]}).status,'unavailable');
 assert.equal(buildCalendarReview(null,now,{watchlist:()=>[]}).status,'unavailable');
});
