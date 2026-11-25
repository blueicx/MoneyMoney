const test=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {dailyResearchDesk}=require('../src/features/daily-research-desk');
const now=Date.parse('2026-11-23T17:00:00Z');
test('Shanghai research day distinguishes archived observations from next-day or late stored records',()=>{
 const result=dailyResearchDesk('stocks',now,{
  projects:()=>[{id:'p1',market:'stocks',title:'Today',version:2,updatedAt:'2026-11-23T16:01Z',openReviews:2},
    {id:'p2',market:'stocks',title:'Yesterday',version:1,updatedAt:'2026-11-23T15:00Z',openReviews:0}],
  theses:()=>({version:1,affected:0,summary:'unknown'}),
  events:()=>[{market:'stocks',id:'e1',title:'Saved today',instrument:'stock:us:AAPL',eventAt:'2026-11-22T00:00Z',createdAt:'2026-11-23T16:10Z',postEventSampleSize:0},
   {market:'stocks',id:'e2',title:'Captured later',instrument:'stock:us:AAPL',eventAt:'2026-11-23T17:10Z',createdAt:'2026-11-23T17:20Z',postEventSampleSize:4}],
  reviews:()=>({more:false,items:[{market:'stocks',id:'r1',version:'fixed',title:'Pending',kind:'reference',completed:false,archived:false},
    {market:'stocks',id:'r2',version:'done',title:'Done',kind:'reference',completed:true,archived:false}]}),
 });
 assert.equal(result.day,'2026-11-24');assert.equal(result.timezone,'Asia/Shanghai');
 assert.deepEqual(result.projects.rows.map(i=>i.id),['p1']);
 assert.deepEqual(result.events.rows.map(i=>i.id),['e1']);
 assert.equal(result.events.rows[0].postEventSampleSize,0);
 assert.deepEqual(result.reviews.rows.map(i=>i.id),['r1']);
});
test('failed sources remain unavailable independently of empty successful sections',()=>{
 const result=dailyResearchDesk('crypto',now,{projects:()=>{throw Error('private path');},theses:()=>null,
  events:()=>[],reviews:()=>({more:true,items:[]})});
 assert.equal(result.projects.status,'unavailable');assert.equal(result.projects.count,null);
 assert.equal(result.events.status,'empty');assert.equal(result.events.count,0);
 assert.equal(result.reviews.status,'partial');assert.equal(result.reviews.count,null);
 assert.doesNotMatch(JSON.stringify(result),/private path/);
});
