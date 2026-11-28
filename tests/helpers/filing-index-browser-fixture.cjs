'use strict';
const fs=require('node:fs'),path=require('node:path');
if(process.env.MONEYMONEY_INDEX_BROWSER_FIXTURE!=='true'||!process.env.MONEYMONEY_DATA_DIR)throw Error('Explicit isolated fixture configuration required');
const fallback=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
 const url=String(input instanceof Request?input.url:input);let body,type='application/json',kind='';
 if(url==='https://www.sec.gov/files/company_tickers.json'){body=JSON.stringify({'0':{cik_str:320193,ticker:'AAPL',title:'Isolated fixture issuer'}});kind='directory';}
 else if(url==='https://data.sec.gov/submissions/CIK0000320193.json'){body=JSON.stringify({name:'Isolated fixture issuer',filings:{recent:{form:['10-K'],accessionNumber:['0000320193-25-000002'],filingDate:['2025-02-01'],acceptanceDateTime:['2025-02-01T12:00:00Z'],primaryDocument:['index-fixture.htm']}}});kind='submissions';}
 else if(url==='https://www.sec.gov/Archives/edgar/data/320193/000032019325000002/index-fixture.htm'){body='<h1>Item 1. Business</h1><p>Isolated downloaded index fixture; not an actual SEC filing.</p><p>Escaped text &lt;img src=x onerror=alert(1)&gt; stays plain text.</p>';type='text/html';kind='html';}
 else return fallback(input,options);
 fs.appendFileSync(path.join(process.env.MONEYMONEY_DATA_DIR,'index-source-fixture.ndjson'),JSON.stringify({kind})+'\n');
 return new Response(body,{status:200,headers:{'content-type':type}});
};
