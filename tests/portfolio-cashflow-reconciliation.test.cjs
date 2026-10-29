const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger');
const {CashflowLedger}=require('../src/features/portfolio-cashflow-ledger');
let reconcile;try{({reconcileCashflowEvidence:reconcile}=require('../src/features/portfolio-cashflow-reconciliation'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}

async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-cashflow-reconcile-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir),now=()=>Date.parse('2026-03-01T00:00:00Z');
 const resolve=(market,symbol)=>market==='stocks'&&['AAPL','MSFT'].includes(symbol)?{id:'stock:us:'+symbol,symbol}:null;
 const imports=new PortfolioImportLedgerStore(state,{resolve},now),cash=new CashflowLedger(state,{resolve,account:(source,id)=>{const row=imports.current(source,id).version;return row?{id:row.id,number:row.number,contentHash:row.contentHash}:null;}},now);
 const position=(quantity,at,instrument='AAPL')=>({market:'stocks',instrument,currency:'USD',quantity,averageCost:80,price:90,fees:0,asOf:at});
 async function addVersion(quantity,at,expectedVersion,accountId='main'){const p=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify([position(quantity,at)]),accountSource:'manual',accountId,expectedVersion});return imports.commit({previewId:p.id,previewHash:p.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});}
 function addEvidence(events,accountVersion,revision=0,accountId='main'){const p=cash.preview({accountSource:'manual',accountId,accountVersionId:accountVersion.id,sourceName:'用户提供的账单',events},revision,crypto.randomUUID());return cash.confirm(p.id,p.contentHash,revision,crypto.randomUUID(),true);}
 try{return await work({state,imports,cash,addVersion,addEvidence});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
const activity=(sourceId,kind,at,quantity,currency='USD',instrument='AAPL')=>({sourceId,kind,amount:10,currency,at,market:'stocks',instrument,...(kind==='buy'||kind==='sell'?{quantity,amountBasis:'gross'}:{})});

test('compares only saved same-account, same-currency activity in each observation window',async()=>fixture(async({state,imports,cash,addVersion,addEvidence})=>{
 assert.equal(typeof reconcile,'function','cashflow reconciliation service missing');
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(2.75,'2026-01-10T00:00:00Z',1);
 const evidence=addEvidence([activity('buy','buy','2026-01-05T00:00:00Z',1),activity('sell','sell','2026-01-10T00:00:00Z',0.25),activity('outside','buy','2026-01-01T00:00:00Z',3),activity('wrong-currency','buy','2026-01-06T00:00:00Z',4,'USDT'),{sourceId:'fee',kind:'fee',amount:2,currency:'USD',at:'2026-01-07T00:00:00Z'}],after);
 const auditCount=state.listAudits(1000).length,result=reconcile(imports,cash,'manual','main',before.id,after.id),row=result.positions[0];
 assert.equal(row.observedQuantityChange,'0.75');assert.equal(row.recordedTradeQuantityChange,'0.75');assert.equal(row.unexplainedQuantityChange,'0');
 assert.deepEqual(row.tradeEvidence.map(item=>item.sourceId),['buy','sell']);assert.deepEqual(row.currencyConflicts.map(item=>item.sourceId),['wrong-currency']);
 assert.equal(row.status,'partial');assert.match(row.reason,/不代表|不能证明/);assert.equal(row.tradeEvidence[0].recordHash,evidence.contentHash);
 assert.equal(result.byCurrency.USD.fee,'2');assert.equal(result.byCurrency.USDT['buy:gross'],'10');assert.equal(result.fullCashBalance,null);assert.equal(result.executionEnabled,false);assert.match(result.reason,/完整|不代表/);
 assert.deepEqual(result.unassignedTrades.map(item=>item.sourceId),['outside']);assert.equal(result.otherEvidence[0].sourceId,'fee');assert.equal(result.otherEvidence[0].recordHash,evidence.contentHash);assert.equal(reconcile(imports,cash,'manual','main',before.id,after.id).contentHash,result.contentHash);
 assert.equal(state.listAudits(1000).length,auditCount);assert.equal(cash.list('manual','main').revision,1);
}));

test('missing and cross-currency activity stay unknown rather than becoming zero',async()=>fixture(async({imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10T00:00:00Z',1);
 addEvidence([activity('other','buy','2026-01-05T00:00:00Z',1,'USDT')],after);
 const row=reconcile(imports,cash,'manual','main',before.id,after.id).positions[0];assert.equal(row.recordedTradeQuantityChange,null);assert.equal(row.unexplainedQuantityChange,null);assert.equal(row.status,'unknown');assert.equal(row.currencyConflicts.length,1);
}));

test('date-only position observations cannot be matched to exact-time trade activity',async()=>fixture(async({imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10',1);addEvidence([activity('buy','buy','2026-01-05T00:00:00Z',1)],after);
 const row=reconcile(imports,cash,'manual','main',before.id,after.id).positions[0];assert.equal(row.status,'unknown');assert.equal(row.recordedTradeQuantityChange,null);assert.match(row.reason,/时间|时区/);
}));

test('uses decimal quantity arithmetic and retains confirmation time for retrospective evidence',async()=>fixture(async({imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(0.1,'2026-01-01T00:00:00Z',0),after=await addVersion(0.3,'2026-01-10T00:00:00Z',1);
 addEvidence([activity('small','buy','2026-01-02T00:00:00Z',0.2)],after);
 const row=reconcile(imports,cash,'manual','main',before.id,after.id).positions[0];assert.equal(row.observedQuantityChange,'0.2');assert.equal(row.recordedTradeQuantityChange,'0.2');assert.equal(row.unexplainedQuantityChange,'0');
 assert.equal(row.tradeEvidence[0].confirmedAt,'2026-03-01T00:00:00.000Z');assert.match(row.reason,/当时|事后/);
}));

test('keeps gross, net and unknown trade amounts separate and sums decimal fees exactly',async()=>fixture(async({imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(1,'2026-01-01T00:00:00Z',0),after=await addVersion(2,'2026-01-10T00:00:00Z',1);
 addEvidence([{...activity('gross','buy','2026-01-02T00:00:00Z',0.4),amount:10},{...activity('net','buy','2026-01-03T00:00:00Z',0.3),amount:11,amountBasis:'net'},{...activity('unknown','buy','2026-01-04T00:00:00Z',0.3),amount:12,amountBasis:'unknown'},{sourceId:'fee1',kind:'fee',amount:0.1,currency:'USD',at:'2026-01-05T00:00:00Z'},{sourceId:'fee2',kind:'fee',amount:0.2,currency:'USD',at:'2026-01-06T00:00:00Z'}],after);
 const result=reconcile(imports,cash,'manual','main',before.id,after.id);assert.deepEqual(result.byCurrency.USD,{'buy:gross':'10','buy:net':'11','buy:unknown':'12',fee:'0.3'});assert.equal(result.positions[0].unexplainedQuantityChange,'0');
}));

test('rejects cross-account versions and corrupted or missing bound evidence versions',async()=>fixture(async({state,imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10T00:00:00Z',1),other=await addVersion(4,'2026-01-10T00:00:00Z',0,'other');
 assert.throws(()=>reconcile(imports,cash,'manual','main',before.id,other.id),/账户|版本/);
 const saved=addEvidence([activity('buy','buy','2026-01-05T00:00:00Z',1)],after),key='portfolio-cashflow-record:v1:'+saved.id,row=state.get(key);row.account.contentHash='0'.repeat(64);const {contentHash,...body}=row;row.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(key,row);
 assert.throws(()=>reconcile(imports,cash,'manual','main',before.id,after.id),/账户|版本|证据/);
}));

test('refuses evidence when its recorded confirmation time cannot be verified',async()=>fixture(async({state,imports,cash,addVersion,addEvidence})=>{
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10T00:00:00Z',1),saved=addEvidence([activity('buy','buy','2026-01-05T00:00:00Z',1)],after);
 const key='portfolio-cashflow-record:v1:'+saved.id,row=state.get(key);row.confirmedAt='not-a-time';const {contentHash,...body}=row;row.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(key,row);
 assert.throws(()=>reconcile(imports,cash,'manual','main',before.id,after.id),/时间|证据/);
}));

test('cashflow reconciliation endpoint is private, read-only and rejects unexpected fields',async()=>fixture(async({state,imports,cash,addVersion})=>{
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10T00:00:00Z',1);
 const express=require('express'),{createPortfolioCashflowRouter}=require('../src/web/portfolio-cashflow-routes'),app=express();
 app.use((req,res,next)=>{req.user={role:req.get('x-role')};next();});
 app.use('/p',createPortfolioCashflowRouter(cash,()=>true,(...args)=>state.transaction(()=>reconcile(imports,cash,...args))));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const base='http://127.0.0.1:'+server.address().port+'/p/reconcile?'+new URLSearchParams({accountSource:'manual',accountId:'main',before:before.id,after:after.id});
  assert.equal((await fetch(base,{headers:{'x-role':'guest'}})).status,403);assert.equal((await fetch(base+'&extra=1',{headers:{'x-role':'admin'}})).status,400);
  const response=await fetch(base,{headers:{'x-role':'admin'}});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
  const data=(await response.json()).data;assert.equal(data.positions[0].status,'unknown');assert.equal(data.positions[0].recordedTradeQuantityChange,null);assert.match(data.contentHash,/^[a-f0-9]{64}$/);
 }finally{await new Promise(resolve=>server.close(resolve));}
}));
