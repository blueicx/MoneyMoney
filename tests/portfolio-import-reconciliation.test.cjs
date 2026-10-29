const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
require('ts-node/register/transpile-only');

async function fixture(work) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-import-reconciliation-'));
  const {SQLiteStateStore}=require('../src/storage/sqlite-state');
  const state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir);
  const {PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger');
  const store=new PortfolioImportLedgerStore(state,{resolve:(market,instrument)=>market==='stocks'?{id:'stock:us:'+instrument,symbol:instrument}:market==='options'?{id:'option:cboe:'+instrument,symbol:instrument}:null},()=>Date.parse('2026-02-01T00:00:00Z'));
  async function add(rows,version,accountId='main') {
    const preview=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify(rows),accountSource:'manual',accountId,expectedVersion:version});
    return store.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion:version,requestId:crypto.randomUUID(),acknowledge:true});
  }
  try{return await work({store,state,add});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
const row=(instrument,asOf,quantity,price,currency='USD')=>({market:'stocks',instrument,currency,quantity,averageCost:80,price,fees:1,asOf});

test('compares only explicit same-currency observations and retains missing evidence as unknown',async()=>fixture(async({store,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90),row('MSFT','2026-01-01T00:00:00Z',1,40)],0);
  const second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100),row('NVDA','2026-01-02T00:00:00Z',4,20)],1);
  const before=store.versions('manual','main');
  const result=store.reconcile('manual','main',first.id,second.id);
  assert.equal(result.dataStatus,'partial'); assert.equal(result.executionEnabled,false);
  const aapl=result.positions.find(item=>item.instrument==='stock:us:AAPL');
  assert.equal(aapl.status,'comparable'); assert.equal(aapl.quantityChange,1); assert.equal(aapl.marketValueChange,120);
  assert.equal(aapl.before.rawHash,first.rows[0].rawHash); assert.equal(aapl.after.rawHash,second.rows.find(item=>item.instrument==='stock:us:AAPL'&&item.quantity===3).rawHash);
  assert.equal(result.positions.find(item=>item.instrument==='stock:us:MSFT').status,'unknown','old carried-forward row is not a new observation');
  assert.equal(result.positions.find(item=>item.instrument==='stock:us:NVDA').status,'unknown','missing prior observation is not zero');
  assert.equal(result.cashFlows.status,'unknown'); assert.equal(result.cashFlows.amount,null); assert.match(result.reason,/不能推断成交/);
  assert.deepEqual(store.versions('manual','main'),before,'comparison is read-only');
}));

test('does not compare currencies or reverse the selected version order',async()=>fixture(async({store,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90,'USD')],0);
  const second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100,'USDT')],1);
  const result=store.reconcile('manual','main',first.id,second.id);
  assert.equal(result.positions.length,2); assert.ok(result.positions.every(item=>item.status==='unknown'&&item.quantityChange===null));
  assert.throws(()=>store.reconcile('manual','main',second.id,first.id),/顺序/);
  assert.throws(()=>store.reconcile('manual','main',first.id,first.id),/顺序/);
}));

test('new imports reject invalid or unzoned timestamps while retaining valid explicit offsets',async()=>fixture(async({store})=>{
  for(const at of ['2025-02-30T00:00:00Z','2025-02-29T00:00:00Z','2026-01-01T24:00:00Z','2026-01-01T12:00:00']){
    const p=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify([row('AAPL',at,2,90)]),accountSource:'manual',accountId:'main',expectedVersion:0});
    assert.equal(p.accepted.length,0,at);assert.match(p.rejected[0].reason,/时间|时区|日期/,at);
  }
  const valid=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify([row('AAPL','2024-02-29T23:30:00+05:30',2,90)]),accountSource:'manual',accountId:'main',expectedVersion:0});
  assert.equal(valid.accepted[0].asOf,'2024-02-29T18:00:00.000Z');
}));

test('comparison verifies original source timestamps and keeps date-only observations unknown',async()=>fixture(async({store,add})=>{
  const first=await add([row('AAPL','2026-01-01T08:00:00+08:00',2,90)],0),second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const comparable=store.reconcile('manual','main',first.id,second.id).positions[0];assert.equal(comparable.status,'comparable');assert.equal(comparable.before.timeEvidence.status,'verified');assert.equal(comparable.before.timeEvidence.original,'2026-01-01T08:00:00+08:00');
  const third=await add([row('AAPL','2026-01-03',4,110)],2),unknown=store.reconcile('manual','main',second.id,third.id).positions[0];
  assert.equal(unknown.status,'unknown');assert.equal(unknown.quantityChange,null);assert.match(unknown.reason,/时间|日期|时区/);assert.equal(unknown.after.timeEvidence.status,'unknown');
}));

test('an existing legacy preview with an invalid original time cannot be newly confirmed',async()=>fixture(async({store,state})=>{
  const p=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify([row('AAPL','2026-01-01T00:00:00Z',2,90)]),accountSource:'manual',accountId:'main',expectedVersion:0});
  const key='portfolio-import-source:v1:'+p.id,source=state.get(key),raw=JSON.parse(source.content);raw[0].asOf='2025-02-30T00:00:00Z';source.content=JSON.stringify(raw);source.fileHash=crypto.createHash('sha256').update(source.content).digest('hex');state.set(key,source);
  const docKey='portfolio-import-ledger:v1:'+p.accountKey,doc=state.get(docKey),preview=doc.previews[p.id];preview.fileHash=source.fileHash;preview.accepted[0].rawHash=crypto.createHash('sha256').update(JSON.stringify(raw[0])).digest('hex');
  const {id,previewHash,...payload}=preview;preview.previewHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');state.set(docKey,doc);
  assert.throws(()=>store.commit({previewId:p.id,previewHash:preview.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true}),/时间|时区|日期/);
}));

test('comparison cannot use a normalized timestamp when the original source row is missing',async()=>fixture(async({store,state,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0),second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const old=state.get('portfolio-import-version:'+second.id),sourceContent='[]',sourceHash=crypto.createHash('sha256').update(sourceContent).digest('hex');old.source.content=sourceContent;old.source.fileHash=sourceHash;old.fileHash=sourceHash;
  const {contentHash,id,...payload}=old,newId='portfolio_import_'+crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'),replacement={...payload,id:newId};replacement.contentHash=crypto.createHash('sha256').update(JSON.stringify(replacement)).digest('hex');state.set('portfolio-import-version:'+newId,replacement);
  const docKey='portfolio-import-ledger:v1:'+second.accountKey,doc=state.get(docKey);doc.currentHash=newId;doc.versions[1]=newId;state.set(docKey,doc);
  const result=store.reconcile('manual','main',first.id,newId).positions[0];assert.equal(result.status,'unknown');assert.equal(result.after.timeEvidence.status,'unknown');assert.match(result.reason,/时间|来源|证据/);
}));

test('CSV timestamp proof uses the actual source row and detects mismatched saved timestamps',async()=>fixture(async({store,state})=>{
  const csv=(at,quantity)=>`market,instrument,currency,quantity,averageCost,price,fees,asOf\nstocks,AAPL,USD,${quantity},80,90,0,${at}\n`;
  async function addCsv(content,expectedVersion){const p=await store.preview({fileName:'positions.csv',format:'csv',content,accountSource:'manual',accountId:'main',expectedVersion});return store.commit({previewId:p.id,previewHash:p.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});}
  const first=await addCsv(csv('2026-01-01T01:00:00+01:00',2),0),second=await addCsv(csv('2026-01-02T00:00:00Z',3),1);
  assert.equal(store.reconcile('manual','main',first.id,second.id).positions[0].before.timeEvidence.status,'verified');
  const old=state.get('portfolio-import-version:'+second.id);old.rows.at(-1).asOf='2026-01-03T00:00:00.000Z';const {contentHash,id,...payload}=old,newId='portfolio_import_'+crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'),replacement={...payload,id:newId};replacement.contentHash=crypto.createHash('sha256').update(JSON.stringify(replacement)).digest('hex');state.set('portfolio-import-version:'+newId,replacement);
  const docKey='portfolio-import-ledger:v1:'+second.accountKey,doc=state.get(docKey);doc.currentHash=newId;doc.versions[1]=newId;state.set(docKey,doc);
  const result=store.reconcile('manual','main',first.id,newId).positions[0];assert.equal(result.status,'unknown');assert.equal(result.after.timeEvidence.status,'unknown');assert.match(result.after.timeEvidence.reason,/不一致/);
}));

test('a source row with the same hash from a later import cannot prove an earlier missing observation',async()=>fixture(async({store,state,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0),second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  async function replaceVersion(version,mutate){const old=state.get('portfolio-import-version:'+version.id);mutate(old);const {contentHash,id,...payload}=old,newId='portfolio_import_'+crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'),replacement={...payload,id:newId};replacement.contentHash=crypto.createHash('sha256').update(JSON.stringify(replacement)).digest('hex');state.set('portfolio-import-version:'+newId,replacement);return newId;}
  const fakeFirst=await replaceVersion(first,old=>{old.source.content='[]';old.source.fileHash=crypto.createHash('sha256').update('[]').digest('hex');old.fileHash=old.source.fileHash;});
  const fakeSecond=await replaceVersion(second,old=>{old.previousVersionId=fakeFirst;old.previousHash=state.get('portfolio-import-version:'+fakeFirst).contentHash;old.source.content=JSON.stringify([row('AAPL','2026-01-01T00:00:00Z',2,90),row('AAPL','2026-01-02T00:00:00Z',3,100)]);old.source.fileHash=crypto.createHash('sha256').update(old.source.content).digest('hex');old.fileHash=old.source.fileHash;});
  const key='portfolio-import-ledger:v1:'+second.accountKey,doc=state.get(key);doc.versions=[fakeFirst,fakeSecond];doc.currentHash=fakeSecond;state.set(key,doc);
  const result=store.reconcile('manual','main',fakeFirst,fakeSecond).positions[0];assert.equal(result.before.timeEvidence.status,'unknown');assert.equal(result.status,'unknown');
}));

test('rejects cross-account, unknown and tampered versions',async()=>fixture(async({store,state,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0);
  const second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const other=await add([row('AAPL','2026-01-02T00:00:00Z',4,110)],0,'other');
  assert.throws(()=>store.reconcile('manual','main',first.id,other.id),/账户|版本/);
  assert.throws(()=>store.reconcile('manual','main',first.id,'unknown'),/账户|版本/);
  const altered=state.get('portfolio-import-version:'+second.id);altered.rows[0].quantity=999;state.set('portfolio-import-version:'+second.id,altered);
  assert.throws(()=>store.reconcile('manual','main',first.id,second.id),/Hash/);
}));

test('current import account rejects a stale or cross-account version pointer',async()=>fixture(async({store,state,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0);
  const second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const other=await add([row('AAPL','2026-01-02T00:00:00Z',4,110)],0,'other');
  const key='portfolio-import-ledger:v1:'+second.accountKey,original=state.get(key);assert.equal(store.current('manual','main').version.id,second.id);
  const stale={...original,currentHash:first.id};state.set(key,stale);assert.throws(()=>store.current('manual','main'),/账户|版本|目录/);
  state.set(key,{...original,currentHash:other.id});assert.throws(()=>store.current('manual','main'),/账户|版本|目录/);
  state.set(key,{...original,currentHash:null});assert.throws(()=>store.current('manual','main'),/账户|版本|目录/);
}));

test('option observations keep contract market value unknown without a verified multiplier',async()=>fixture(async({store,add})=>{
  const option=(asOf,quantity,price)=>({...row('AAPL-C',asOf,quantity,price),market:'options'});
  const first=await add([option('2026-01-01T00:00:00Z',2,5)],0),second=await add([option('2026-01-02T00:00:00Z',3,6)],1);
  const result=store.reconcile('manual','main',first.id,second.id).positions[0];
  assert.equal(result.status,'comparable');assert.equal(result.quantityChange,1);assert.equal(result.marketValueChange,null);assert.match(result.valueReason,/合约单位/);
}));

test('rejects a self-consistent but wrong-account observation in a saved version',async()=>fixture(async({store,state,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0),second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const altered=state.get('portfolio-import-version:'+second.id);altered.rows[0].accountId='other';
  const {contentHash,...payload}=altered;altered.contentHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');state.set('portfolio-import-version:'+second.id,altered);
  assert.throws(()=>store.reconcile('manual','main',first.id,second.id),/账户|记录/);
}));

test('rejects changed version content even when the stored content hash is recomputed',async()=>fixture(async({store,state,add})=>{
  const version=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0),key='portfolio-import-version:'+version.id,altered=state.get(key);
  altered.rows[0].price=999;const {contentHash,...payload}=altered;altered.contentHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');state.set(key,altered);
  assert.throws(()=>store.current('manual','main'),/Hash|版本/);
}));

test('confirmation rejects changed preview content even when its stored hash field is unchanged',async()=>fixture(async({store,state})=>{
  const preview=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify([row('AAPL','2026-01-01T00:00:00Z',2,90)]),accountSource:'manual',accountId:'main',expectedVersion:0});
  const key='portfolio-import-ledger:v1:'+preview.accountKey,document=state.get(key);document.previews[preview.id].accepted[0].quantity=999;state.set(key,document);
  assert.throws(()=>store.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true}),/Hash|预览/);
  assert.equal(store.versions('manual','main').length,0,'tampered preview must not publish a version');
}));

test('repeating a confirmed rollback returns its original version and rejects request-id reuse',async()=>fixture(async({store,add})=>{
  const first=await add([row('AAPL','2026-01-01T00:00:00Z',2,90)],0),second=await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  const requestId=crypto.randomUUID(),input={accountSource:'manual',accountId:'main',targetVersionId:first.id,expectedVersion:2,requestId,acknowledge:true};
  const rollback=store.rollback(input);assert.deepEqual(store.rollback(input),rollback);assert.equal(store.versions('manual','main').length,3);
  assert.throws(()=>store.rollback({...input,targetVersionId:second.id}),/请求ID/);
  assert.throws(()=>store.rollback({...input,requestId:crypto.randomUUID()}),/版本已变化/);
}));

test('import and rollback require a literal boolean confirmation',async()=>fixture(async({store,add})=>{
  const preview=await store.preview({fileName:'positions.json',format:'json',content:JSON.stringify([row('AAPL','2026-01-01T00:00:00Z',2,90)]),accountSource:'manual',accountId:'main',expectedVersion:0});
  assert.throws(()=>store.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:'false'}),/确认/);
  const first=store.commit({previewId:preview.id,previewHash:preview.previewHash,expectedVersion:0,requestId:crypto.randomUUID(),acknowledge:true});
  await add([row('AAPL','2026-01-02T00:00:00Z',3,100)],1);
  assert.throws(()=>store.rollback({accountSource:'manual',accountId:'main',targetVersionId:first.id,expectedVersion:2,requestId:crypto.randomUUID(),acknowledge:'false'}),/确认/);
  assert.equal(store.versions('manual','main').length,2);
}));

test('reconciliation API is admin only, rejects unexpected query fields and does not expose source file contents',async()=>{
  const express=require('express'),{createPortfolioImportLedgerRouter}=require('../src/web/portfolio-import-ledger-routes');
  const app=express(),calls=[];app.use((req,res,next)=>{req.user={role:req.headers['x-role']};next();});
  const store={reconcile:(...args)=>{calls.push(args);return {dataStatus:'partial',positions:[],cashFlows:{status:'unknown'},executionEnabled:false};}};
  app.use('/p',createPortfolioImportLedgerRouter(store,()=>true));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  try{const base='http://127.0.0.1:'+server.address().port+'/p/reconcile?accountSource=manual&accountId=main&before=a&after=b';
    assert.equal((await fetch(base,{headers:{'x-role':'guest'}})).status,403);
    assert.equal((await fetch(base+'&extra=1',{headers:{'x-role':'admin'}})).status,400); assert.equal(calls.length,0);
    const response=await fetch(base,{headers:{'x-role':'admin'}});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
    assert.deepEqual(calls,[['manual','main','a','b']]);assert.doesNotMatch(JSON.stringify(await response.json()),/sourceContent/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
