const test = require('node:test'), assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { buildMarketBreadthSnapshot } = require('../src/features/market-breadth');
const fromSource = (symbol,changes={})=>({symbol,name:'Example '+symbol,lastsale:'$100.00',pctchange:'1%',volume:'0',marketCap:'1000000000',sector:'Technology',...changes});
const fixture = () => Array.from({length:500},(_,i)=>fromSource('AA'+i));
test('breadth distinguishes a positive-price flat stock from rows missing a price or change',()=>{
 const rows=fixture(); rows[0]=fromSource('AA0',{pctchange:'0%'});
 rows.push(fromSource('NOPRICE',{lastsale:''}),fromSource('NOCHANGE',{pctchange:null}),fromSource('IMPOSSIBLE',{pctchange:'-101%'}),null);
 const result=buildMarketBreadthSnapshot(rows);
 assert.equal(result.totalCount,500);
 assert.equal(result.unchanged,1);
 assert.equal(result.advancers,499);
 assert.equal(result.coverage.received,504);
 assert.equal(result.coverage.invalid,4);
 assert.equal(result.coverage.missingVolume,0);
 assert.equal(result.totalVolume,0);
 assert.equal(result.advanceDeclineRatioAvailable,false);
});
test('duplicate symbols never count as extra stocks; missing volume does not look like traded zero',()=>{
 const rows=fixture(); rows[0]=fromSource('AA0',{volume:''});
 rows.push(fromSource('AA1',{pctchange:'-15%'}),fromSource('NEW',{volume:'15000'}),fromSource('LAST',{volume:'0'}));
 const result=buildMarketBreadthSnapshot(rows);
 assert.equal(result.coverage.duplicateRows,2);
 assert.equal(result.totalCount,501);
 assert.equal(result.decliners,0);
 assert.equal(result.totalVolume,15000);
 assert.equal(result.coverage.missingVolume,1);
 assert.match(result.capGroups.find(group=>group.count===0).adviceZh,/无.*样本/);
});
test('a large raw response with too few verified rows cannot be treated as reliable breadth',()=>{
 assert.throws(()=>buildMarketBreadthSnapshot(fixture().map(row=>({...row,pctchange:' '}))),/有效.*不足/);
});
