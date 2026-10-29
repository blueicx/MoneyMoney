const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
let CashflowLedger;try{({CashflowLedger}=require('../src/features/portfolio-cashflow-ledger'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-cashflow-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir);
 let now=Date.parse('2026-02-01T00:00:00Z'),account={id:'portfolio_import_'+ 'a'.repeat(64),number:1,contentHash:'b'.repeat(64)};
 const deps={account:(source,id)=>source==='manual'&&id==='main'?account:null,resolve:(market,instrument)=>market==='stocks'&&instrument==='AAPL'?{id:'stock:us:AAPL'}:null};
 try{return await work({state,deps,now:()=>now,advance:ms=>{now+=ms;},setAccount:value=>{account=value;}});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
const event=(sourceId,kind,amount,currency='USD')=>({sourceId,kind,amount,currency,at:'2026-01-15T00:00:00.000Z',...(kind==='buy'||kind==='sell'||kind==='dividend'?{market:'stocks',instrument:'AAPL'}:{}),...(kind==='buy'||kind==='sell'?{quantity:2,amountBasis:'gross'}:{})});
const input=()=>({accountSource:'manual',accountId:'main',accountVersionId:'portfolio_import_'+'a'.repeat(64),sourceName:'手工账单',events:[event('d1','deposit',1000),event('b1','buy',200),event('f1','fee',3),event('c1','dividend',5),event('u1','deposit',7,'USDT')]});

test('confirmed activity keeps explicit records and currency/kind subtotals without changing execution accounts',async()=>fixture(async({state,deps,now})=>{
 assert.equal(typeof CashflowLedger,'function','independent activity ledger missing');const store=new CashflowLedger(state,deps,now),payload=input(),preview=store.preview(payload,0,'preview-request-1');
 assert.equal(preview.status,'preview');assert.equal(preview.account.contentHash,'b'.repeat(64));assert.equal(preview.subtotals.USD.buy,200);assert.equal(preview.subtotals.USDT.deposit,7);assert.equal(preview.fullCashBalance,null);assert.equal(preview.executionEnabled,false);
 assert.equal(store.list('manual','main').revision,0);const result=store.confirm(preview.id,preview.contentHash,0,'confirm-request-1',true);
 assert.equal(result.revision,1);assert.equal(result.events.length,5);assert.equal(result.fullCashBalance,null);assert.match(result.reason,/不代表/);
 assert.deepEqual(store.confirm(preview.id,preview.contentHash,0,'confirm-request-1',true),result);
 assert.equal(store.list('manual','main').records.length,1);assert.equal(state.get('paper-portfolio'),null);
}));

test('preview separates trade amount bases and omits ambiguous legacy totals',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),events=[
  event('gross-1','buy',0.1),event('gross-2','buy',0.2),
  {...event('net-1','buy',0.4),amountBasis:'net'},
  {...event('unknown-1','buy',0.5),amountBasis:'unknown'},
  event('sell-1','sell',10),
  event('fee-1','fee',0.1),event('fee-2','fee',0.2),event('deposit-1','deposit',7,'USDT'),
 ];
 const preview=store.preview({...input(),events},0,'basis-preview-1');
 assert.deepEqual(preview.subtotalsByBasis.USD,{'buy:gross':'0.3','buy:net':'0.4','buy:unknown':'0.5','sell:gross':'10',fee:'0.3'});
 assert.deepEqual(preview.subtotalsByBasis.USDT,{deposit:'7'});
 assert.equal(preview.subtotals.USD.buy,undefined,'mixed or unknown basis has no unqualified subtotal');
 assert.equal(preview.subtotals.USD.sell,10);assert.equal(preview.subtotals.USD.fee,0.3);assert.equal(preview.subtotals.USDT.deposit,7);
 assert.equal(preview.subtotalsOmitted.USD.buy,'mixed_basis');
 const saved=store.confirm(preview.id,preview.contentHash,0,'basis-confirm-1',true);
 assert.deepEqual(saved.subtotalsByBasis,preview.subtotalsByBasis);assert.equal(saved.subtotals.USD.buy,undefined);
}));

test('unknown basis is not presented as an unqualified trade subtotal',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),preview=store.preview({...input(),events:[{...event('unknown-1','sell',5),amountBasis:'unknown'}]},0,'unknown-preview-1');
 assert.equal(preview.subtotals.USD.sell,undefined);assert.equal(preview.subtotalsOmitted.USD.sell,'unknown_basis');
 assert.equal(preview.subtotalsByBasis.USD['sell:unknown'],'5');
}));

test('exact decimal subtotals remain available when a legacy numeric total would lose precision',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),preview=store.preview({...input(),events:[event('large','fee',1e15),event('small','fee',0.01),event('exp','deposit',1e-7)]},0,'precision-preview-1');
 assert.equal(preview.subtotalsByBasis.USD.fee,'1000000000000000.01');assert.equal(preview.subtotals.USD.fee,undefined);assert.equal(preview.subtotalsOmitted.USD.fee,'precision');
 assert.equal(preview.subtotalsByBasis.USD.deposit,'0.0000001');assert.equal(preview.subtotals.USD.deposit,1e-7);
}));

test('a saved legacy record without basis breakdown remains readable and is marked unknown',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),events=[event('old-gross','buy',200),{...event('old-net','buy',50),amountBasis:'net'}],preview=store.preview({...input(),events},0,'legacy-preview-1'),saved=store.confirm(preview.id,preview.contentHash,0,'legacy-confirm-1',true),key='portfolio-cashflow-record:v1:'+saved.id,legacy=state.get(key);
 delete legacy.subtotalsByBasis;delete legacy.subtotalsOmitted;legacy.subtotals.USD.buy=250;const {contentHash,...body}=legacy;legacy.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(key,legacy);
 const listed=store.list('manual','main');assert.deepEqual(listed.records[0],legacy);assert.equal(listed.subtotalWarnings[0].recordId,legacy.id);assert.equal(listed.subtotalWarnings[0].status,'unknown');assert.match(listed.subtotalWarnings[0].reason,/口径/);
}));

test('requires distinct source IDs and rejects invalid, unsupported, future or unregistered records',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now);
 for(const events of [[event('x','deposit',0)],[event('x','deposit',Infinity)],[event('x','deposit',3,'???')],[event('x','buy',5),event('x','fee',1)],[{...event('x','buy',5),instrument:'OTHER'}],[{...event('x','fee',1),at:'2027-01-01T00:00:00Z'}],[{...event('x','buy',5),amountBasis:'assumed'}]])assert.throws(()=>store.preview({...input(),events},0,crypto.randomUUID()),/无效|重复|身份|未来/);
 assert.equal(store.list('manual','main').revision,0);
}));

test('preview is bound to account version, expiration, confirmation and concurrent ledger revision',async()=>fixture(async({state,deps,now,advance,setAccount})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1');
 assert.throws(()=>store.confirm(p.id,p.contentHash,0,'confirm-request-1','false'),/确认/);
 setAccount({id:'portfolio_import_'+'c'.repeat(64),number:2,contentHash:'d'.repeat(64)});assert.throws(()=>store.confirm(p.id,p.contentHash,0,'confirm-request-1',true),/账户版本/);
 setAccount({id:'portfolio_import_'+'a'.repeat(64),number:1,contentHash:'b'.repeat(64)});advance(15*60*1000+1);assert.throws(()=>store.confirm(p.id,p.contentHash,0,'confirm-request-1',true),/过期/);
 const p2=store.preview(input(),0,'preview-request-2'),p3=store.preview({...input(),events:[event('other','fee',1)]},0,'preview-request-3');store.confirm(p2.id,p2.contentHash,0,'confirm-request-2',true);
 assert.throws(()=>store.confirm(p3.id,p3.contentHash,0,'confirm-request-3',true),/版本/);
}));

test('idempotency keys cannot be rebound and previously confirmed source IDs cannot be imported twice',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1');assert.deepEqual(store.preview(input(),0,'preview-request-1'),p);
 assert.throws(()=>store.preview({...input(),sourceName:'other'},0,'preview-request-1'),/幂等/);
 const r=store.confirm(p.id,p.contentHash,0,'confirm-request-1',true);assert.throws(()=>store.confirm(p.id,p.contentHash,1,'confirm-request-1',true),/幂等/);
 assert.throws(()=>store.preview(input(),r.revision,'preview-request-4'),/重复/);
}));

test('ordinary idempotency keys matching object prototype names work without false conflicts',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'toString');
 const result=store.confirm(p.id,p.contentHash,0,'hasOwnProperty',true);assert.equal(result.revision,1);
 assert.deepEqual(store.confirm(p.id,p.contentHash,0,'hasOwnProperty',true),result);
}));

test('a preview index cannot redirect an idempotent request to another account',async()=>fixture(async({state,deps,now})=>{
 const originalAccount=deps.account;deps.account=(source,id)=>originalAccount(source,id==='other'?'main':id);
 const store=new CashflowLedger(state,deps,now),first=store.preview(input(),0,'preview-request-1'),other=store.preview({...input(),accountId:'other'},0,'preview-request-2');
 const key='portfolio-cashflow-ledger:v1:'+first.accountKey,doc=state.get(key);doc.previews['preview-request-1'].id=other.id;state.set(key,doc);
 assert.throws(()=>store.preview(input(),0,'preview-request-1'),/账户|预览|目录/);
}));

test('expired unconfirmed previews release capacity while confirmed retries remain idempotent',async()=>fixture(async({state,deps,now,advance})=>{
 const store=new CashflowLedger(state,deps,now),first=store.preview(input(),0,'preview-confirmed');const saved=store.confirm(first.id,first.contentHash,0,'confirm-confirmed',true);
 let old,oldInput;for(let index=0;index<100;index++){const value={...input(),events:[event('pending-'+index,'fee',1)]},preview=store.preview(value,1,'preview-'+String(index).padStart(4,'0'));if(index===0){old=preview;oldInput=value;}}
 assert.throws(()=>store.preview({...input(),events:[event('overflow','fee',1)]},1,'preview-overflow'),/容量/);
 advance(15*60*1000+1);const fresh=store.preview({...input(),events:[event('fresh','fee',1)]},1,'preview-fresh');assert.equal(fresh.status,'preview');
 assert.throws(()=>store.preview(oldInput,1,'preview-0000'),/过期/);assert.throws(()=>store.confirm(old.id,old.contentHash,1,'confirm-expired',true),/过期/);
 assert.deepEqual(store.confirm(first.id,first.contentHash,0,'confirm-confirmed',true),saved);
 assert.equal(state.get('portfolio-cashflow-preview:v1:'+old.id).events,undefined,'expired unconfirmed payload is discarded');
}));

test('more than 100 confirmed entries survive reopening with their original idempotent result',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now);let preview,saved;
 for(let index=0;index<101;index++){
  preview=store.preview({...input(),events:[event('item-'+index,'fee',1)]},index,'preview-'+String(index).padStart(4,'0'));
  saved=store.confirm(preview.id,preview.contentHash,index,'confirm-'+String(index).padStart(4,'0'),true);
 }
 const reopened=new SQLiteStateStore(state.health.databasePath,path.dirname(state.health.databasePath));
 try{const again=new CashflowLedger(reopened,deps,now);assert.equal(again.list('manual','main').revision,101);assert.deepEqual(again.confirm(preview.id,preview.contentHash,100,'confirm-0100',true),saved);}finally{reopened.close();}
}));

test('a failed audit rolls back confirmation and its indexes atomically',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),preview=store.preview(input(),0,'preview-request-1');
 const failedState={get:state.get.bind(state),set:state.set.bind(state),transaction:state.transaction.bind(state),get health(){return state.health;},appendAudit:()=>{throw Error('injected audit failure');}};
 assert.throws(()=>new CashflowLedger(failedState,deps,now).confirm(preview.id,preview.contentHash,0,'confirm-request-1',true),/injected audit failure/);
 assert.equal(store.list('manual','main').revision,0);assert.equal(store.confirm(preview.id,preview.contentHash,0,'confirm-request-1',true).revision,1);
}));

test('stored preview tampering is detected before confirmation',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1'),raw=state.get('portfolio-cashflow-preview:v1:'+p.id);raw.events[0].amount=999999;state.set('portfolio-cashflow-preview:v1:'+p.id,raw);
 assert.throws(()=>store.confirm(p.id,p.contentHash,0,'confirm-request-1',true),/Hash|预览/);assert.equal(store.list('manual','main').revision,0);
}));

test('rejects a rewritten preview even if its own hash is recomputed',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1'),key='portfolio-cashflow-preview:v1:'+p.id,raw=state.get(key);
 raw.events[0].amount=999999;const {contentHash,...body}=raw;raw.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(key,raw);
 assert.throws(()=>store.confirm(p.id,raw.contentHash,0,'confirm-request-1',true),/预览|索引|Hash/);assert.equal(store.list('manual','main').revision,0);
 assert.throws(()=>store.preview(input(),0,'preview-request-1'),/预览|索引|Hash/);
}));

test('requires the independent preview index before an unconfirmed write',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1'),key='portfolio-cashflow-ledger:v1:'+p.accountKey,doc=state.get(key);delete doc.previews['preview-request-1'];state.set(key,doc);
 assert.throws(()=>store.confirm(p.id,p.contentHash,0,'confirm-request-1',true),/预览|索引/);assert.equal(store.list('manual','main').revision,0);
}));

test('legacy unbound pending previews require a fresh preview while confirmed retries remain idempotent',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),pending=store.preview(input(),0,'legacy-pending-1'),key='portfolio-cashflow-ledger:v1:'+pending.accountKey,doc=state.get(key);delete doc.previews['legacy-pending-1'].previewHash;state.set(key,doc);
 assert.throws(()=>store.confirm(pending.id,pending.contentHash,0,'confirm-request-1',true),/重新预览|索引/);assert.throws(()=>store.preview(input(),0,'legacy-pending-1'),/重新预览|索引/);
 const fresh=store.preview(input(),0,'fresh-preview-1'),saved=store.confirm(fresh.id,fresh.contentHash,0,'fresh-confirm-1',true),updated=state.get(key);delete updated.previews['fresh-preview-1'].previewHash;state.set(key,updated);
 assert.deepEqual(store.confirm(fresh.id,fresh.contentHash,0,'fresh-confirm-1',true),saved);
}));

test('legacy confirmed preview retries are checked against the saved confirmation hash',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'legacy-preview-1'),saved=store.confirm(p.id,p.contentHash,0,'legacy-confirm-1',true),docKey='portfolio-cashflow-ledger:v1:'+p.accountKey,doc=state.get(docKey);
 delete doc.previews['legacy-preview-1'].previewHash;state.set(docKey,doc);assert.deepEqual(store.preview(input(),0,'legacy-preview-1'),p);
 const previewKey='portfolio-cashflow-preview:v1:'+p.id,changed=state.get(previewKey);changed.reason='篡改后的说明';const {contentHash,...body}=changed;changed.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(previewKey,changed);
 assert.throws(()=>store.preview(input(),0,'legacy-preview-1'),/预览|索引|Hash/);assert.deepEqual(store.list('manual','main').records[0],saved);
}));

test('requires explicit timezone for event evidence and rejects reserved idempotency keys',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now);
 assert.throws(()=>store.preview({...input(),events:[{...event('x','fee',1),at:'2026-01-15 00:00'}]},0,'preview-request-1'),/时间/);
 for(const at of ['2025-02-30T00:00:00Z','2025-02-29T00:00:00Z','2024-04-31T00:00:00Z','2025-01-01T24:00:00Z','2025-01-01T00:00:00+24:00','2025-01-01T00:00:00-05:60']){
  assert.throws(()=>store.preview({...input(),events:[{...event('x','fee',1),at}]},0,crypto.randomUUID()),/时间/,at);
 }
 const valid=store.preview({...input(),events:[{...event('leap','fee',1),at:'2024-02-29T23:30:00+05:30'},{...event('offset','fee',1),at:'2025-01-01T00:00:00-04:00'}]},0,'preview-request-2');
 assert.equal(valid.events[0].at,'2024-02-29T18:00:00.000Z');assert.equal(valid.events[1].at,'2025-01-01T04:00:00.000Z');
 assert.throws(()=>store.preview(input(),0,'__proto__'),/幂等/);
}));

test('activity API enforces admin, CSRF, If-Match and idempotency headers',async()=>{
 let create;try{({createPortfolioCashflowRouter:create}=require('../src/web/portfolio-cashflow-routes'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
 assert.equal(typeof create,'function','private cashflow router missing');
 const express=require('express'),app=express(),calls=[];app.use(express.json());app.use((req,res,next)=>{req.user={role:req.headers['x-role']};next();});
 const store={list:()=>({revision:0,records:[]}),preview:(body,version,key)=>{calls.push({body,version,key});return {id:'preview',contentHash:'a'.repeat(64),status:'preview'};},confirm:()=>{calls.push('confirm');return {revision:1};}};
 app.use('/p',create(store,req=>req.headers['x-csrf']==='yes'));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const base='http://127.0.0.1:'+server.address().port+'/p',post=(headers,body={})=>fetch(base+'/preview',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
  assert.equal((await post({'x-role':'guest'})).status,403);assert.equal((await post({'x-role':'admin'})).status,403);
  assert.equal((await post({'x-role':'admin','x-csrf':'yes'})).status,400);assert.equal((await post({'x-role':'admin','x-csrf':'yes','idempotency-key':'valid-key-1','if-match':'bad'})).status,400);
  assert.equal((await post({'x-role':'admin','x-csrf':'yes','idempotency-key':'valid-key-1','if-match':'0'},{unexpected:true})).status,400);
  const response=await post({'x-role':'admin','x-csrf':'yes','idempotency-key':'valid-key-1','if-match':'0'},input());assert.equal(response.status,201);assert.equal((await response.json()).subtotalStatus,'unknown');assert.equal(calls.length,1);assert.equal(calls[0].version,0);
  const forbidden=await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'guest'}});assert.equal(forbidden.status,403);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('detects a changed event index before it can accept duplicate source records',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),p=store.preview(input(),0,'preview-request-1');store.confirm(p.id,p.contentHash,0,'confirm-request-1',true);
 const key='portfolio-cashflow-ledger:v1:'+p.accountKey,doc=state.get(key);doc.eventIds=[];state.set(key,doc);
 assert.throws(()=>store.preview(input(),1,'preview-request-2'),/目录|索引|记录/);
 assert.throws(()=>store.list('manual','main'),/目录|索引|记录/);
}));

test('rejects reordered records, changed account bindings and corrupted confirmation indexes',async()=>fixture(async({state,deps,now})=>{
 const store=new CashflowLedger(state,deps,now),first=store.preview(input(),0,'preview-request-1');store.confirm(first.id,first.contentHash,0,'confirm-request-1',true);
 const next=store.preview({...input(),events:[event('unique','fee',1)]},1,'preview-request-2');store.confirm(next.id,next.contentHash,1,'confirm-request-2',true);
 const key='portfolio-cashflow-ledger:v1:'+first.accountKey,original=state.get(key);
 let altered=structuredClone(original);altered.records.reverse();state.set(key,altered);assert.throws(()=>store.list('manual','main'),/目录|索引|记录/);
 altered=structuredClone(original);altered.confirmations['confirm-request-1'].id=altered.records[1];state.set(key,altered);assert.throws(()=>store.list('manual','main'),/目录|索引|记录/);
 state.set(key,original);const recordKey='portfolio-cashflow-record:v1:'+original.records[0],record=state.get(recordKey);record.accountSource='other';const {contentHash,...payload}=record;record.contentHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');state.set(recordKey,record);
 assert.throws(()=>store.list('manual','main'),/目录|索引|记录/);
}));
