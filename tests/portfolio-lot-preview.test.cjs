const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state'),{PortfolioImportLedgerStore}=require('../src/features/portfolio-import-ledger'),{CashflowLedger}=require('../src/features/portfolio-cashflow-ledger'),{CashflowCorrections}=require('../src/features/portfolio-cashflow-corrections'),{reconcileCashflowEvidence}=require('../src/features/portfolio-cashflow-reconciliation');
let previewLots;try{({previewPortfolioLots:previewLots}=require('../src/features/portfolio-lot-preview'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
let PortfolioLotStore;try{({PortfolioLotStore}=require('../src/features/portfolio-lot-store'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}
async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-lot-preview-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir),now=()=>Date.parse('2026-03-01T00:00:00Z');
 const resolve=(market,symbol)=>market==='stocks'&&['AAPL','MSFT'].includes(symbol)?{id:'stock:us:'+symbol,symbol}:null,imports=new PortfolioImportLedgerStore(state,{resolve},now);
 const account=(source,id)=>{const row=imports.current(source,id).version;return row?{id:row.id,number:row.number,contentHash:row.contentHash}:null;},cash=new CashflowLedger(state,{resolve,account},now),corrections=new CashflowCorrections(state,{account,cash:(source,id)=>cash.list(source,id)},now);
 const position=(quantity,asOf)=>({market:'stocks',instrument:'AAPL',currency:'USD',quantity,averageCost:80,price:90,fees:0,asOf});
 async function version(quantity,asOf,expectedVersion,accountId='main'){const p=await imports.preview({fileName:'positions.json',format:'json',content:JSON.stringify([position(quantity,asOf)]),accountSource:'manual',accountId,expectedVersion});return imports.commit({previewId:p.id,previewHash:p.previewHash,expectedVersion,requestId:crypto.randomUUID(),acknowledge:true});}
 const before=await version(0.1,'2026-01-01T00:00:00Z',0),after=await version(0.3,'2026-01-10T00:00:00Z',1);
 const activity=(sourceId,quantity,currency='USD',instrument='AAPL',at='2026-01-05T00:00:00Z',kind='buy')=>({sourceId,kind,amount:10,currency,at,market:'stocks',instrument,quantity,amountBasis:'gross'});
 function save(events,revision=0){const p=cash.preview({accountSource:'manual',accountId:'main',accountVersionId:after.id,sourceName:'用户提供的账单',events},revision,crypto.randomUUID());return cash.confirm(p.id,p.contentHash,revision,crypto.randomUUID(),true);}
 const first=save([activity('buy-a',0.1),activity('buy-b',0.2),activity('other-currency',1,'USDT'),activity('other-instrument',1,'USD','MSFT'),activity('later',1,'USD','AAPL','2026-01-11T00:00:00Z'),activity('sell',1,'USD','AAPL','2026-01-06T00:00:00Z','sell')]);
 const comparison=()=>reconcileCashflowEvidence(imports,cash,'manual','main',before.id,after.id,corrections);
 const body=()=>({accountSource:'manual',accountId:'main',beforeId:before.id,afterId:after.id,market:'stocks',instrument:'stock:us:AAPL',currency:'USD',ledgerRevision:cash.list('manual','main').revision,correctionRevision:corrections.list('manual','main').revision,reconciliationHash:comparison().contentHash,lots:[]});
 const ref=(sourceId,remainingQuantity)=>({recordId:first.id,recordHash:first.contentHash,sourceId,remainingQuantity});
 try{return await work({state,imports,cash,corrections,before,after,first,comparison,body,ref,version,save,now});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}

test('previews only explicitly selected same-currency buy evidence using exact decimal quantities',async()=>fixture(async({state,imports,cash,corrections,first,body,ref})=>{
 assert.equal(typeof previewLots,'function','read-only lot preview missing');const input={...body(),lots:[ref('buy-a',0.1),ref('buy-b',0.2)]},audits=state.listAudits(1000).length,result=previewLots(imports,cash,corrections,input);
 assert.equal(result.status,'partial');assert.equal(result.observation.quantity,0.3);assert.equal(result.assumedQuantity,'0.3');assert.equal(result.unexplainedQuantity,'0');assert.equal(result.selectedLots.length,2);assert.equal(result.selectedLots[0].recordHash,first.contentHash);assert.equal(result.selectedLots[0].retrospective,true);
 assert.equal(result.executionEnabled,false);assert.equal(result.realizedPnl,null);assert.match(result.reason,/假设|不代表/);assert.match(result.contentHash,/^[a-f0-9]{64}$/);assert.equal(state.listAudits(1000).length,audits);assert.equal(cash.list('manual','main').revision,1);
 const {candidates,contentHash,...manifest}=result;assert.equal(result.candidateHash,crypto.createHash('sha256').update(JSON.stringify(candidates)).digest('hex'));assert.equal(contentHash,crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex'));
 assert.deepEqual(result.candidates.map(row=>row.sourceId),['buy-a','buy-b','later']);assert.equal(result.candidates.find(row=>row.sourceId==='later').eligible,false);
}));

test('does not present empty assumptions as zero lots or a complete comparison',async()=>fixture(async({imports,cash,corrections,body})=>{
 const result=previewLots(imports,cash,corrections,body());assert.equal(result.assumedQuantity,null);assert.equal(result.unexplainedQuantity,null);assert.equal(result.selectedLots.length,0);assert.equal(result.status,'unknown');
}));

test('rejects duplicate, over-allocated, wrong identity, late, excluded or forged evidence',async()=>fixture(async({imports,cash,corrections,body,ref,first})=>{
 const run=lots=>previewLots(imports,cash,corrections,{...body(),lots});
 for(const rows of [[ref('buy-a',0.1),ref('buy-a',0.1)],[ref('buy-a',0.2)],[ref('other-currency',1)],[ref('other-instrument',1)],[ref('later',1)],[ref('sell',1)],[{...ref('buy-a',0.1),recordHash:'0'.repeat(64)}],[ref('buy-a',0)],[ref('buy-a',Infinity)]])assert.throws(()=>run(rows),/批次|证据|数量|币种|标的|时间|重复|Hash/);
 const p=corrections.preview({accountSource:'manual',accountId:'main',recordId:first.id,recordHash:first.contentHash,sourceId:'buy-a',action:'exclude',reason:'重复'},0,1,'exclude-preview-1');corrections.confirm(p.id,p.contentHash,0,'exclude-confirm-1',true);
 assert.throws(()=>run([ref('buy-a',0.1)]),/排除|证据|批次/);
}));

test('rejects stale reconciliation and ledger versions or cross-account observations',async()=>fixture(async({imports,cash,corrections,body,ref,version})=>{
 const value={...body(),lots:[ref('buy-a',0.1)]};assert.throws(()=>previewLots(imports,cash,corrections,{...value,ledgerRevision:0}),/版本|变化/);assert.throws(()=>previewLots(imports,cash,corrections,{...value,reconciliationHash:'0'.repeat(64)}),/Hash|变化/);
 const other=await version(1,'2026-01-09T00:00:00Z',0,'other');assert.throws(()=>previewLots(imports,cash,corrections,{...value,afterId:other.id}),/账户|版本/);
}));

test('keeps the quantity difference unknown when the observation lacks exact time evidence',async()=>fixture(async({imports,cash,corrections,body,ref,version})=>{
 const dateOnly=await version(0.3,'2026-01-12',2),value=body(),comparison=reconcileCashflowEvidence(imports,cash,'manual','main',value.beforeId,dateOnly.id,corrections);
 const result=previewLots(imports,cash,corrections,{...value,afterId:dateOnly.id,reconciliationHash:comparison.contentHash,lots:[ref('buy-a',0.1)]});assert.equal(result.observation.timeEvidence.status,'unknown');assert.equal(result.assumedQuantity,'0.1');assert.equal(result.unexplainedQuantity,null);assert.equal(result.status,'unknown');assert.match(result.reason,/时间|时区/);
}));

test('equal-time buy and holding observations do not imply an ordering',async()=>fixture(async({imports,cash,corrections,body,save})=>{
 const record=save([{sourceId:'same-time',kind:'buy',amount:10,currency:'USD',at:'2026-01-10T00:00:00Z',market:'stocks',instrument:'AAPL',quantity:0.2,amountBasis:'gross'}],1),value=body(),reference={recordId:record.id,recordHash:record.contentHash,sourceId:'same-time',remainingQuantity:0.2};
 const result=previewLots(imports,cash,corrections,{...value,lots:[reference]});assert.equal(result.candidates.find(item=>item.sourceId==='same-time').eligible,null);assert.equal(result.assumedQuantity,'0.2');assert.equal(result.unexplainedQuantity,null);assert.equal(result.status,'unknown');assert.match(result.reason,/顺序|同一时间/);
}));

test('lot preview API is admin-only, CSRF-protected, rejects forged outputs and does not write',async()=>fixture(async({state,imports,cash,corrections,body,ref})=>{
 const express=require('express'),{createPortfolioCashflowRouter}=require('../src/web/portfolio-cashflow-routes'),app=express();app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')};next();});
 app.use('/p',createPortfolioCashflowRouter(cash,req=>req.get('x-csrf')==='yes',undefined,corrections,input=>state.transaction(()=>previewLots(imports,cash,corrections,input))));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const url='http://127.0.0.1:'+server.address().port+'/p/lots/preview',input={...body(),lots:[ref('buy-a',0.1)]},post=(role,csrf,data)=>fetch(url,{method:'POST',headers:{'content-type':'application/json','x-role':role,'x-csrf':csrf},body:JSON.stringify(data)}),audits=state.listAudits(1000).length;
  assert.equal((await post('guest','yes',input)).status,403);assert.equal((await post('admin','no',input)).status,403);assert.equal((await post('admin','yes',{...input,unexplainedQuantity:0})).status,400);
  assert.equal((await post('admin','yes',{...input,ledgerRevision:0})).status,409);assert.equal((await post('admin','yes',{...input,reconciliationHash:'0'.repeat(64)})).status,409);
  const response=await post('admin','yes',input);assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);const data=(await response.json()).data;assert.equal(data.assumedQuantity,'0.1');assert.equal(data.unexplainedQuantity,'0.2');assert.equal(data.executionEnabled,false);assert.equal(state.listAudits(1000).length,audits);
 }finally{await new Promise(resolve=>server.close(resolve));}
}));

test('explicit confirmation appends an immutable lot assumption with idempotent retries',async()=>fixture(async({state,imports,cash,corrections,body,ref,now})=>{
 assert.equal(typeof PortfolioLotStore,'function','lot assumption history missing');const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),audits=state.listAudits(1000).length;
 assert.equal(store.list('manual','main').revision,0);assert.throws(()=>store.confirm(input,p.contentHash,0,'lot-confirm-1',false),/确认|同意/);assert.equal(store.list('manual','main').revision,0);
 const record=store.confirm(input,p.contentHash,0,'lot-confirm-1',true);assert.equal(record.revision,1);assert.equal(record.preview.assumedQuantity,'0.1');assert.equal(record.preview.candidates,undefined);assert.equal(record.candidateListSaved,false);assert.equal(record.preview.candidateHash,p.candidateHash);assert.equal(record.previewHash,p.contentHash);assert.deepEqual(store.confirm(input,p.contentHash,0,'lot-confirm-1',true),record);assert.equal(state.listAudits(1000).length,audits+1);
 const reordered=Object.fromEntries(Object.entries(input).reverse());assert.deepEqual(store.confirm(reordered,p.contentHash,0,'lot-confirm-1',true),record);
 assert.equal(store.list('manual','main').records.length,1);const detail=store.get('manual','main',record.id);assert.deepEqual(detail.record,record);assert.equal(detail.evidenceStatus,'current');assert.equal(cash.list('manual','main').revision,1);assert.equal(state.get('paper-portfolio'),null);
}));

test('confirmation rejects changed inputs, stale evidence, empty selections and version conflicts',async()=>fixture(async({state,imports,cash,corrections,body,ref,save,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input);
 assert.throws(()=>store.confirm({...input,lots:[ref('buy-a',0.05)]},p.contentHash,0,'lot-confirm-1',true),/Hash|预览/);assert.throws(()=>store.confirm(input,'0'.repeat(64),0,'lot-confirm-1',true),/Hash|预览/);
 const empty=body(),ep=preview(empty);assert.throws(()=>store.confirm(empty,ep.contentHash,0,'lot-empty-1',true),/选择|批次/);
 const record=store.confirm(input,p.contentHash,0,'lot-confirm-1',true);assert.throws(()=>store.confirm(input,p.contentHash,0,'lot-confirm-2',true),/版本/);assert.throws(()=>store.confirm({...input,lots:[ref('buy-a',0.05)]},p.contentHash,0,'lot-confirm-1',true),/幂等/);
 save([{sourceId:'fee-new',kind:'fee',amount:1,currency:'USD',at:'2026-01-08T00:00:00Z'}],1);assert.throws(()=>store.confirm(input,p.contentHash,1,'lot-confirm-3',true),/版本|变化/);assert.deepEqual(store.confirm(input,p.contentHash,0,'lot-confirm-1',true),record);
}));

test('confirmation rejects an import account changed after the lot preview',async()=>fixture(async({state,imports,cash,corrections,body,ref,version,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input);
 await version(0.4,'2026-01-15T00:00:00Z',2);assert.throws(()=>store.confirm(input,p.contentHash,0,'lot-confirm-1',true),/账户|版本|Hash|变化/);assert.equal(store.list('manual','main').revision,0);
}));

test('history retains the original assumption and flags evidence changes for review',async()=>fixture(async({state,imports,cash,corrections,body,ref,first,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),record=store.confirm(input,p.contentHash,0,'lot-confirm-1',true);
 const correction=corrections.preview({accountSource:'manual',accountId:'main',recordId:first.id,recordHash:first.contentHash,sourceId:'buy-a',action:'exclude',reason:'账单重复'},0,1,'exclude-preview-1');corrections.confirm(correction.id,correction.contentHash,0,'exclude-confirm-1',true);
 const detail=store.get('manual','main',record.id);assert.equal(detail.evidenceStatus,'needs_review');assert.match(detail.evidenceReason,/证据|变化|复查/);assert.deepEqual(detail.record,record);assert.equal(detail.record.preview.selectedLots[0].sourceId,'buy-a');
}));

test('lot history refuses tampered records and confirmation indexes',async()=>fixture(async({state,imports,cash,corrections,body,ref,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),record=store.confirm(input,p.contentHash,0,'lot-confirm-1',true),recordKey='portfolio-lot-record:v1:'+record.id,original=state.get(recordKey);
 const altered=structuredClone(original);altered.preview.selectedLots[0].remainingQuantity=0.05;const {contentHash,...payload}=altered;altered.contentHash=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');state.set(recordKey,altered);assert.throws(()=>store.list('manual','main'),/Hash|记录|目录/);state.set(recordKey,original);
 const key='portfolio-lot-store:v1:'+record.accountKey,doc=state.get(key);doc.requests['lot-confirm-1'].requestHash='0'.repeat(64);state.set(key,doc);assert.throws(()=>store.list('manual','main'),/幂等|索引|目录/);
}));

test('audit failure rolls back the assumption and confirmation indexes',async()=>fixture(async({state,imports,cash,corrections,body,ref,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),store=new PortfolioLotStore(state,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),failing={get:state.get.bind(state),set:state.set.bind(state),transaction:state.transaction.bind(state),get health(){return state.health;},appendAudit:()=>{throw Error('injected audit failure');}};
 assert.throws(()=>new PortfolioLotStore(failing,preview,now).confirm(input,p.contentHash,0,'lot-confirm-1',true),/injected audit failure/);assert.equal(store.list('manual','main').revision,0);assert.equal(store.confirm(input,p.contentHash,0,'lot-confirm-1',true).revision,1);
}));

test('separate connections reject concurrent revisions and do not expose another account history',async()=>fixture(async({state,imports,cash,corrections,body,ref,now})=>{
 const preview=input=>previewLots(imports,cash,corrections,input),other=new SQLiteStateStore(state.health.databasePath,path.dirname(state.health.databasePath));
 try{const one=new PortfolioLotStore(state,preview,now),two=new PortfolioLotStore(other,preview,now),input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),saved=one.confirm(input,p.contentHash,0,'lot-confirm-1',true);
  assert.throws(()=>two.confirm(input,p.contentHash,0,'lot-confirm-2',true),/版本/);assert.deepEqual(two.confirm(input,p.contentHash,0,'lot-confirm-1',true),saved);assert.equal(two.list('manual','other').records.length,0);assert.throws(()=>two.get('manual','other',saved.id),/不存在/);
 }finally{other.close();}
}));

test('lot history endpoints require admin, CSRF, explicit confirmation, version and idempotency',async()=>fixture(async({state,imports,cash,corrections,body,ref,now})=>{
 const express=require('express'),{createPortfolioCashflowRouter}=require('../src/web/portfolio-cashflow-routes'),preview=input=>previewLots(imports,cash,corrections,input),lotStore=new PortfolioLotStore(state,preview,now),app=express();app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')};next();});
 app.use('/p',createPortfolioCashflowRouter(cash,req=>req.get('x-csrf')==='yes',undefined,corrections,input=>state.transaction(()=>preview(input)),lotStore));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const base='http://127.0.0.1:'+server.address().port+'/p/lots',input={...body(),lots:[ref('buy-a',0.1)]},p=preview(input),payload={input,previewHash:p.contentHash,acknowledge:true},headers={'content-type':'application/json','x-role':'admin','x-csrf':'yes','if-match':'0','idempotency-key':'lot-confirm-1'},post=(value,h=headers)=>fetch(base+'/confirm',{method:'POST',headers:h,body:JSON.stringify(value)});
  assert.equal((await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'guest'}})).status,403);assert.equal((await post(payload,{...headers,'x-role':'guest'})).status,403);assert.equal((await post(payload,{...headers,'x-csrf':'no'})).status,403);
  assert.equal((await post(payload,{...headers,'if-match':'bad'})).status,400);assert.equal((await post({...payload,acknowledge:'true'})).status,400);assert.equal((await post({...payload,extra:true})).status,400);assert.equal(lotStore.list('manual','main').revision,0);
  const first=await post(payload);assert.equal(first.status,200);const record=(await first.json()).data;assert.equal(record.revision,1);assert.deepEqual((await (await post(payload)).json()).data,record);
  assert.equal((await post(payload,{...headers,'idempotency-key':'lot-confirm-2'})).status,409);const list=await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(list.status,200);assert.match(list.headers.get('cache-control'),/no-store/);assert.equal((await list.json()).data.revision,1);
  const detail=await fetch(base+'/'+encodeURIComponent(record.id)+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(detail.status,200);assert.equal((await detail.json()).data.evidenceStatus,'current');
 }finally{await new Promise(resolve=>server.close(resolve));}
}));
