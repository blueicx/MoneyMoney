const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
require('ts-node/register/transpile-only');
const {SQLiteStateStore}=require('../src/storage/sqlite-state');
const {ResearchCollaboratorAccounts}=require('../src/features/research-collaboration-accounts');
const password='local research account passphrase', owner='admin';
async function fixture(fn){
 const dir=process.env.MONEYMONEY_DATA_DIR,state=new SQLiteStateStore(path.join(dir,'collab-'+crypto.randomUUID()+'.sqlite'),dir),clock={now:Date.UTC(2026,0,1)};
 const create=()=>new ResearchCollaboratorAccounts(state,()=>clock.now);
 try{await fn({state,clock,create,store:create()});}finally{state.close();}
}
test('the account directory projects no password digest and research-only sessions survive restart until revoked',async()=>fixture(async({state,clock,create,store})=>{
 const account=await store.create('Analysis.Local',password,0,owner);
 assert.equal(account.username,'analysis.local');
 assert.doesNotMatch(JSON.stringify(store.list()),/password|salt|scrypt/i);
 const raw=JSON.stringify(state.get('research-collaboration-accounts:v1'));
 assert.doesNotMatch(raw,new RegExp(password));assert.match(raw,/scrypt/);
 const issued=await store.login('analysis.local',password,'loopback-fixture');
 assert.equal(issued.account.id,account.id);
 assert.match(issued.token,/^[a-f0-9]{64}$/);
 assert.equal(create().authenticate(issued.token).accountId,account.id);
 assert.equal(create().authenticate(issued.token.replace(/./,'X')),null);
 const csrf=store.csrfFor(issued.token);
 assert.equal(store.checkCsrf(issued.token,csrf),true);
 assert.equal(store.checkCsrf(issued.token,csrf.replace(/./,'X')),false);
 assert.ok(!JSON.stringify(state.get('research-collaboration-sessions:v1')).includes(issued.token));
 store.revoke(issued.token);
 assert.equal(create().authenticate(issued.token),null);
 const second=await store.login('analysis.local',password,'loopback-fixture');
 store.setEnabled(account.id,false,1,owner);
 assert.equal(create().authenticate(second.token),null);
 await assert.rejects(store.login('analysis.local',password,'loopback-fixture'),/账号或口令/);
}));
test('failed logins are limited per client without changing the account store; expired sessions fail closed',async()=>fixture(async({state,clock,store})=>{
 const account=await store.create('reviewer-one',password,0,owner);
 const before=state.get('research-collaboration-accounts:v1');
 for(let i=0;i<5;i++)await assert.rejects(store.login('reviewer-one','a bad password','fixture-ip'),/账号或口令/);
 await assert.rejects(store.login('reviewer-one',password,'fixture-ip'),/过于频繁/);
 assert.deepEqual(state.get('research-collaboration-accounts:v1'),before);
 clock.now+=60001;
 const issued=await store.login('reviewer-one',password,'fixture-ip');
 assert.equal(store.authenticate(issued.token).accountId,account.id);
 clock.now=issued.expiresAt;
 assert.equal(store.authenticate(issued.token),null);
}));
test('account preview cannot be confirmed by another administrator, and retries preserve the first credential',async()=>fixture(async({create,clock,store,state})=>{
 const command={kind:'create',username:'research-reviewer'}, preview=store.previewChange(command,owner);
 const proof={...preview,acknowledge:true,requestId:crypto.randomUUID()};
 await assert.rejects(store.confirmChange(command,password,'another-admin',proof),/预览已失效/);
 await assert.rejects(store.confirmChange(command,password,owner,{...proof,acknowledge:false}),/缺少有效/);
 assert.equal(store.list().revision,0);
 const settled=await store.confirmChange(command,password,owner,proof);
 assert.equal(store.list().revision,1);
 const repeated=await create().confirmChange(command,'replacement must not be applied',owner,proof);
 assert.deepEqual(repeated,settled);
 assert.equal((await store.login(command.username,password,'test-peer')).account.id,settled.id);
 assert.equal(state.listAudits().filter(row=>row.action==='research-collaboration-account-create').length,1);
 const edit={kind:'state',id:settled.id,enabled:false}, expired=store.previewChange(edit,owner);
 clock.now=expired.expiresAt;
 await assert.rejects(store.confirmChange(edit,undefined,owner,{...expired,acknowledge:true,requestId:crypto.randomUUID()}),/预览已失效/);
 assert.equal(store.list().accounts[0].enabled,true);
}));
