const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state'),{CashflowLedger}=require('../src/features/portfolio-cashflow-ledger'),{PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger'),{reconcileCashflowEvidence}=require('../src/features/portfolio-cashflow-reconciliation');
let CashflowCorrections;try{({CashflowCorrections}=require('../src/features/portfolio-cashflow-corrections'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-cashflow-correction-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir);let now=Date.parse('2026-03-01T00:00:00Z');
 const resolve=(market,symbol)=>market==='stocks'&&symbol==='AAPL'?{id:'stock:us:AAPL',symbol}:null,imports=new PortfolioImportLedgerStore(state,{resolve},()=>now);
 async function addVersion(quantity,asOf,expectedVersion){const p=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify([{market:'stocks',instrument:'AAPL',currency:'USD',quantity,averageCost:80,price:90,fees:0,asOf}]),accountSource:'manual',accountId:'main',expectedVersion});return imports.commit({previewId:p.id,previewHash:p.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});}
 const before=await addVersion(2,'2026-01-01T00:00:00Z',0),after=await addVersion(3,'2026-01-10T00:00:00Z',1),account=(source,id)=>{const v=imports.current(source,id).version;return v?{id:v.id,number:v.number,contentHash:v.contentHash}:null;};
 const cash=new CashflowLedger(state,{resolve,account},()=>now),p=cash.preview({accountSource:'manual',accountId:'main',accountVersionId:after.id,sourceName:'手工账单',events:[{sourceId:'trade-1',kind:'buy',amount:90,currency:'USD',at:'2026-01-05T00:00:00Z',market:'stocks',instrument:'AAPL',quantity:1,amountBasis:'gross'}]},0,'initial-preview-1'),record=cash.confirm(p.id,p.contentHash,0,'initial-confirm-1',true);
 const deps={cash:(source,id)=>cash.list(source,id),account};
 try{return await work({state,imports,cash,deps,before,after,record,now:()=>now,advance:ms=>{now+=ms;},addVersion});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
const input=(record,action='exclude')=>({accountSource:'manual',accountId:'main',recordId:record.id,recordHash:record.contentHash,sourceId:'trade-1',action,reason:'账单重复或记录错误'});

test('explicit preview and confirmation append a reversible exclusion without changing the source evidence',async()=>fixture(async({state,deps,cash,record,now})=>{
 assert.equal(typeof CashflowCorrections,'function','cashflow correction store missing');const store=new CashflowCorrections(state,deps,now),p=store.preview(input(record),0,1,'correction-preview-1');
 assert.equal(store.list('manual','main').revision,0);assert.equal(p.status,'preview');assert.equal(p.sourceEvent.sourceId,'trade-1');
 assert.throws(()=>store.confirm(p.id,p.contentHash,0,'correction-confirm-1',false),/确认/);
 const saved=store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true);assert.equal(saved.action,'exclude');assert.equal(saved.revision,1);assert.deepEqual(store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true),saved);
 assert.equal(cash.list('manual','main').records[0].events[0].sourceId,'trade-1');assert.equal(store.list('manual','main').entries.length,1);
 const restore=store.preview(input(record,'restore'),1,1,'correction-preview-2'),restored=store.confirm(restore.id,restore.contentHash,1,'correction-confirm-2',true);assert.equal(restored.revision,2);assert.equal(store.list('manual','main').entries.length,2);
}));

test('corrections enforce account, evidence hash, revision, expiry and idempotency boundaries',async()=>fixture(async({state,deps,record,now,advance,addVersion})=>{
 const store=new CashflowCorrections(state,deps,now);assert.throws(()=>store.preview({...input(record),recordHash:'0'.repeat(64)},0,1,'correction-preview-1'),/Hash|证据/);
 assert.throws(()=>store.preview(input(record,'restore'),0,1,'correction-preview-1'),/状态|恢复/);
 const first=store.preview(input(record),0,1,'correction-preview-1');assert.deepEqual(store.preview(input(record),0,1,'correction-preview-1'),first);
 assert.throws(()=>store.preview({...input(record),reason:'其他理由'},0,1,'correction-preview-1'),/幂等/);
 const simultaneous=store.preview(input(record),0,1,'correction-preview-2');store.confirm(first.id,first.contentHash,0,'correction-confirm-1',true);assert.throws(()=>store.confirm(simultaneous.id,simultaneous.contentHash,0,'correction-confirm-2',true),/版本/);
 const later=store.preview(input(record,'restore'),1,1,'correction-preview-3');advance(15*60*1000+1);assert.throws(()=>store.confirm(later.id,later.contentHash,1,'correction-confirm-3',true),/过期/);
 const another=store.preview(input(record,'restore'),1,1,'correction-preview-4');await addVersion(4,'2026-01-12T00:00:00Z',2);assert.throws(()=>store.confirm(another.id,another.contentHash,1,'correction-confirm-4',true),/账户版本/);
}));

test('tampered correction history is rejected rather than changing a result silently',async()=>fixture(async({state,deps,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),p=store.preview(input(record),0,1,'correction-preview-1');store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true);
 const key='portfolio-cashflow-corrections:v1:'+p.accountKey,doc=state.get(key);doc.entries[0].reason='changed';state.set(key,doc);assert.throws(()=>store.list('manual','main'),/Hash|记录|目录/);
}));

test('a rewritten preview is rejected even if its content hash is recomputed',async()=>fixture(async({state,deps,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),p=store.preview(input(record),0,1,'correction-preview-1'),key='portfolio-cashflow-correction-preview:v1:'+p.id,row=state.get(key);row.reason='被替换的理由';const {contentHash,...body}=row;row.contentHash=crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');state.set(key,row);
 assert.throws(()=>store.confirm(p.id,row.contentHash,0,'correction-confirm-1',true),/预览|Hash|目录/);assert.equal(store.list('manual','main').revision,0);
}));

test('equivalent correction inputs remain valid when JSON field order changes',async()=>fixture(async({state,deps,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),value={reason:'更正理由',action:'exclude',sourceId:'trade-1',recordHash:record.contentHash,recordId:record.id,accountId:'main',accountSource:'manual'};
 const p=store.preview(value,0,1,'correction-preview-1');assert.equal(store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true).action,'exclude');
}));

test('an audit failure rolls back the correction and can be retried safely',async()=>fixture(async({state,deps,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),p=store.preview(input(record),0,1,'correction-preview-1'),failing={get:state.get.bind(state),set:state.set.bind(state),transaction:state.transaction.bind(state),get health(){return state.health;},appendAudit:()=>{throw Error('injected audit failure');}};
 assert.throws(()=>new CashflowCorrections(failing,deps,now).confirm(p.id,p.contentHash,0,'correction-confirm-1',true),/injected audit failure/);assert.equal(store.list('manual','main').revision,0);assert.equal(store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true).revision,1);
}));

test('a changed cashflow ledger invalidates a correction preview',async()=>fixture(async({state,deps,cash,after,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),p=store.preview(input(record),0,1,'correction-preview-1');
 const next=cash.preview({accountSource:'manual',accountId:'main',accountVersionId:after.id,sourceName:'另一条账单',events:[{sourceId:'fee-1',kind:'fee',amount:1,currency:'USD',at:'2026-01-06T00:00:00Z'}]},1,'another-preview-1');cash.confirm(next.id,next.contentHash,1,'another-confirm-1',true);
 assert.throws(()=>store.confirm(p.id,p.contentHash,0,'correction-confirm-1',true),/版本/);assert.equal(store.list('manual','main').revision,0);
}));

test('separate database connections enforce the same optimistic correction revision',async()=>fixture(async({state,deps,record,now})=>{
 const other=new SQLiteStateStore(state.health.databasePath,path.dirname(state.health.databasePath));
 try{const one=new CashflowCorrections(state,deps,now),two=new CashflowCorrections(other,deps,now),p1=one.preview(input(record),0,1,'correction-preview-1'),p2=two.preview(input(record),0,1,'correction-preview-2');
  one.confirm(p1.id,p1.contentHash,0,'correction-confirm-1',true);assert.throws(()=>two.confirm(p2.id,p2.contentHash,0,'correction-confirm-2',true),/版本/);assert.equal(two.list('manual','main').revision,1);
 }finally{other.close();}
}));

test('reconciliation excludes and restores only explicitly corrected evidence, retaining the correction trail',async()=>fixture(async({state,deps,imports,cash,before,after,record,now})=>{
 const corrections=new CashflowCorrections(state,deps,now),preview=corrections.preview(input(record),0,1,'correction-preview-1');corrections.confirm(preview.id,preview.contentHash,0,'correction-confirm-1',true);
 let result=reconcileCashflowEvidence(imports,cash,'manual','main',before.id,after.id,corrections);assert.equal(result.positions[0].recordedTradeQuantityChange,null);assert.equal(result.excludedEvidence[0].sourceId,'trade-1');assert.equal(result.correctionRevision,1);
 const restore=corrections.preview(input(record,'restore'),1,1,'correction-preview-2');corrections.confirm(restore.id,restore.contentHash,1,'correction-confirm-2',true);
 result=reconcileCashflowEvidence(imports,cash,'manual','main',before.id,after.id,corrections);assert.equal(result.positions[0].recordedTradeQuantityChange,'1');assert.equal(result.excludedEvidence.length,0);assert.equal(result.correctionRevision,2);
}));

test('correction endpoints enforce admin, CSRF, versions and explicit acknowledgement',async()=>fixture(async({state,deps,cash,record,now})=>{
 const store=new CashflowCorrections(state,deps,now),express=require('express'),{createPortfolioCashflowRouter}=require('../src/web/portfolio-cashflow-routes'),app=express();app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')};next();});app.use('/p',createPortfolioCashflowRouter(cash,req=>req.get('x-csrf')==='yes',undefined,store));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const base='http://127.0.0.1:'+server.address().port+'/p/corrections',headers={'content-type':'application/json','x-role':'admin','x-csrf':'yes','if-match':'0','idempotency-key':'correction-preview-1'},post=(url,body,h=headers)=>fetch(url,{method:'POST',headers:h,body:JSON.stringify(body)});
  assert.equal((await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'guest'}})).status,403);
  assert.equal((await post(base+'/preview',{...input(record),cashRevision:1},{...headers,'x-csrf':'no'})).status,403);
  assert.equal((await post(base+'/preview',{...input(record),cashRevision:1},{...headers,'if-match':'bad'})).status,400);
  const response=await post(base+'/preview',{...input(record),cashRevision:1});assert.equal(response.status,201);const preview=(await response.json()).data;
  const confirmHeaders={...headers,'idempotency-key':'correction-confirm-1'};assert.equal((await post(base+'/previews/'+preview.id+'/confirm',{contentHash:preview.contentHash,acknowledge:'true'},confirmHeaders)).status,400);
  assert.equal((await post(base+'/previews/'+preview.id+'/confirm',{contentHash:preview.contentHash,acknowledge:true},confirmHeaders)).status,200);
  const list=await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(list.status,200);assert.match(list.headers.get('cache-control'),/no-store/);assert.equal((await list.json()).data.revision,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
}));
