const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
let BalanceObservations;try{({BalanceObservations}=require('../src/features/portfolio-balance-observations'));}catch(error){if(error.code!=='MODULE_NOT_FOUND')throw error;}

async function fixture(work){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-balance-observation-')),state=new SQLiteStateStore(path.join(dir,'state.sqlite'),dir);let now=Date.parse('2026-03-01T00:00:00Z'),account={id:'portfolio_import_'+'a'.repeat(64),number:1,contentHash:'b'.repeat(64)};
 const deps={account:(source,id)=>source==='manual'&&id==='main'?account:null};
 try{return await work({state,deps,now:()=>now,advance:ms=>{now+=ms;},setAccount:value=>{account=value;}});}finally{state.close();fs.rmSync(dir,{recursive:true,force:true});}
}
const input=()=>({accountSource:'manual',accountId:'main',accountVersionId:'portfolio_import_'+'a'.repeat(64),sourceName:'用户提供的账户截图',sourceId:'balance-1',currency:'USD',amount:'000123.4500',observedAt:'2026-01-15T08:30:00+08:00'});
const make=({state,deps,now})=>{assert.equal(typeof BalanceObservations,'function','balance observation evidence store missing');return new BalanceObservations(state,deps,now);};

test('read-only balance preview preserves exact decimal text, original offset and account evidence',async()=>fixture(async context=>{
 const store=make(context),before=context.state.listAudits(1000).length,p=store.preview(input(),0);
 assert.equal(p.amount,'123.45');assert.equal(p.originalAmount,'000123.4500');assert.equal(p.observedAt,'2026-01-15T00:30:00.000Z');assert.equal(p.sourceObservedAt,'2026-01-15T08:30:00+08:00');assert.equal(p.account.contentHash,'b'.repeat(64));
 assert.equal(p.balanceBasis,'unknown');assert.equal(store.preview({...input(),balanceBasis:'available'},0).balanceBasis,'available');assert.equal(store.preview({...input(),balanceBasis:'settled'},0).balanceBasis,'settled');assert.equal(store.preview({...input(),balanceBasis:'total'},0).balanceBasis,'total');
 assert.equal(p.evidenceStatus,'user_provided');assert.equal(p.executionEnabled,false);assert.match(p.reason,/用户提供|完整/);assert.match(p.contentHash,/^[a-f0-9]{64}$/);assert.match(p.confirmationToken,/^[a-f0-9]{64}$/);assert.ok(p.expiresAt>context.now());assert.equal(store.list('manual','main').revision,0);assert.equal(context.state.listAudits(1000).length,before);
 assert.equal(store.preview({...input(),amount:'0.000000000000000001'},0).amount,'0.000000000000000001');assert.equal(store.preview({...input(),amount:'-0.0000'},0).amount,'0');assert.equal(store.preview({...input(),amount:'-12.50'},0).amount,'-12.5');
}));

test('preview rejects invalid amount, identity, currency and unverified or future time',async()=>fixture(async context=>{
 const store=make(context);for(const patch of [{amount:1},{amount:''},{amount:'1e3'},{amount:'NaN'},{amount:'1.1234567890123456789'},{amount:'1234567890123456789'},{currency:'USDT/US D'},{balanceBasis:'fake'},{sourceName:''},{sourceId:''},{accountId:'other'},{accountVersionId:'portfolio_import_'+'f'.repeat(64)},{observedAt:'2026-01-01'},{observedAt:'2026-02-30T00:00:00Z'},{observedAt:'2026-03-02T00:00:00Z'},{result:'forged'}])assert.throws(()=>store.preview({...input(),...patch},0),/金额|字段|口径|币种|账户|来源|时间|时区|未来/);
 assert.throws(()=>store.preview(input(),1),/版本/);assert.equal(store.list('manual','main').records.length,0);
}));

test('explicit confirmation appends evidence once and retries survive account changes',async()=>fixture(async context=>{
 const store=make(context),draft=input(),p=store.preview(draft,0),audits=context.state.listAudits(1000).length;
 assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',false),/确认|同意/);assert.equal(store.list('manual','main').revision,0);
 const saved=store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt);assert.equal(saved.revision,1);assert.equal(saved.preview.amount,'123.45');assert.equal(saved.preview.account.number,1);assert.equal(context.state.listAudits(1000).length,audits+1);assert.equal(store.list('manual','main').records[0].accountStatus,'current');
 context.setAccount({id:'portfolio_import_'+'c'.repeat(64),number:2,contentHash:'d'.repeat(64)});assert.deepEqual(store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt),saved);assert.throws(()=>store.confirm({...draft,amount:'1'},p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt),/幂等/);
 assert.equal(store.list('manual','main').records[0].id,saved.id);assert.equal(store.list('manual','main').records[0].accountStatus,'needs_review');context.setAccount(null);assert.equal(store.list('manual','main').records[0].accountStatus,'unknown');assert.equal(context.state.get('paper-portfolio'),null);
}));

test('confirmation refuses stale or changed previews and optimistic revision conflicts',async()=>fixture(async context=>{
 const store=make(context),draft=input(),p=store.preview(draft,0);assert.throws(()=>store.confirm({...draft,amount:'8'},p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt),/Hash|预览/);
 context.setAccount({id:'portfolio_import_'+'c'.repeat(64),number:2,contentHash:'d'.repeat(64)});assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt),/账户|版本|变化/);
 context.setAccount({id:'portfolio_import_'+'a'.repeat(64),number:1,contentHash:'b'.repeat(64)});store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt);assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-2',true,p.confirmationToken,p.expiresAt),/版本/);
}));

test('confirmation requires a genuine unexpired server preview token, while an already confirmed retry remains idempotent',async()=>fixture(async context=>{
 const store=make(context),draft=input(),p=store.preview(draft,0);
 assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',true),/凭据|预览/);
 assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,'0'.repeat(64),p.expiresAt),/凭据|预览/);
 assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt+1),/凭据|预览/);
 context.advance(15*60*1000+1);assert.throws(()=>store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt),/过期|预览/);
 const next=store.preview(draft,0),saved=store.confirm(draft,next.contentHash,0,'balance-confirm-2',true,next.confirmationToken,next.expiresAt);
 assert.equal(JSON.stringify(saved).includes(next.confirmationToken),false,'raw preview tokens are not stored');context.advance(15*60*1000+1);assert.deepEqual(store.confirm(draft,next.contentHash,0,'balance-confirm-2',true,next.confirmationToken,next.expiresAt),saved);assert.equal(store.list('manual','main').revision,1);
}));

test('restart invalidates pending previews but preserves confirmed retries and concurrent version conflicts',async()=>fixture(async context=>{
 const first=make(context),draft=input(),pending=first.preview(draft,0),otherState=new SQLiteStateStore(context.state.health.databasePath,path.dirname(context.state.health.databasePath));
 try{const restarted=new BalanceObservations(otherState,context.deps,context.now);assert.throws(()=>restarted.confirm(draft,pending.contentHash,0,'balance-confirm-1',true,pending.confirmationToken,pending.expiresAt),/凭据|预览/);
  const second=restarted.preview(draft,0),saved=restarted.confirm(draft,second.contentHash,0,'balance-confirm-2',true,second.confirmationToken,second.expiresAt);assert.throws(()=>first.confirm(draft,pending.contentHash,0,'balance-confirm-1',true,pending.confirmationToken,pending.expiresAt),/版本/);
  const afterRestart=make(context);assert.deepEqual(afterRestart.confirm(draft,second.contentHash,0,'balance-confirm-2',true,second.confirmationToken,second.expiresAt),saved);assert.equal(afterRestart.list('manual','main').records.length,1);
 }finally{otherState.close();}
}));

test('history detects tampering and isolates account identities',async()=>fixture(async context=>{
 const store=make(context),draft=input(),p=store.preview(draft,0),saved=store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt);
 assert.equal(store.list('manual','other').records.length,0);const key='portfolio-balance-observations:v1:'+crypto.createHash('sha256').update(JSON.stringify({source:'manual',id:'main'})).digest('hex'),doc=context.state.get(key);doc.records[0].preview.amount='999';context.state.set(key,doc);
 assert.throws(()=>store.list('manual','main'),/Hash|记录|核验/);assert.match(saved.id,/^balance_observation_/);
}));

test('audit failure rolls back both balance evidence and idempotency record',async()=>fixture(async context=>{
 const store=make(context),draft=input(),p=store.preview(draft,0),state=context.state,failing={get:state.get.bind(state),set:state.set.bind(state),transaction:state.transaction.bind(state),get health(){return state.health;},appendAudit:()=>{throw Error('injected audit failure');}};
 const failingStore=new BalanceObservations(failing,context.deps,context.now),failingPreview=failingStore.preview(draft,0);assert.throws(()=>failingStore.confirm(draft,failingPreview.contentHash,0,'balance-confirm-1',true,failingPreview.confirmationToken,failingPreview.expiresAt),/injected audit failure/);assert.equal(store.list('manual','main').revision,0);assert.equal(store.confirm(draft,p.contentHash,0,'balance-confirm-1',true,p.confirmationToken,p.expiresAt).revision,1);
}));

test('balance API requires administrator, CSRF, explicit consent, revision and idempotency',async()=>fixture(async context=>{
 const express=require('express'),{createPortfolioCashflowRouter}=require('../src/web/portfolio-cashflow-routes'),store=make(context),app=express();app.use(express.json());app.use((req,res,next)=>{req.user={role:req.get('x-role')};next();});app.use('/p',createPortfolioCashflowRouter({},req=>req.get('x-csrf')==='yes',undefined,undefined,undefined,undefined,store));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 try{const base='http://127.0.0.1:'+server.address().port+'/p/balances',draft=input(),p=store.preview(draft,0),headers={'content-type':'application/json','x-role':'admin','x-csrf':'yes','if-match':'0','idempotency-key':'balance-confirm-1'},post=(suffix,body,h=headers)=>fetch(base+suffix,{method:'POST',headers:h,body:JSON.stringify(body)}),payload={input:draft,previewHash:p.contentHash,confirmationToken:p.confirmationToken,expiresAt:p.expiresAt,acknowledge:true};
  assert.equal((await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'guest'}})).status,403);assert.equal((await post('/preview',draft,{...headers,'x-role':'guest'})).status,403);assert.equal((await post('/preview',draft,{...headers,'x-csrf':'no'})).status,403);
  assert.equal((await post('/confirm',payload,{...headers,'if-match':'bad'})).status,400);assert.equal((await post('/confirm',{...payload,acknowledge:'true'})).status,400);assert.equal((await post('/confirm',{...payload,amount:'forged'})).status,400);
  const first=await post('/confirm',payload);assert.equal(first.status,200);const record=(await first.json()).data;assert.deepEqual((await (await post('/confirm',payload)).json()).data,record);assert.equal((await post('/confirm',payload,{...headers,'idempotency-key':'balance-confirm-2'})).status,409);
  const response=await fetch(base+'?accountSource=manual&accountId=main',{headers:{'x-role':'admin'}});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal((await response.json()).data.records.length,1);
 }finally{await new Promise(resolve=>server.close(resolve));}
}));
