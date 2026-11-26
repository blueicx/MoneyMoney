const {test}=require('node:test'),assert=require('node:assert/strict');
require('ts-node/register/transpile-only');
const {pinReplayFrame,resolvePinnedReplayFrame}=require('../src/features/replay-bookmark-proof');
const manifestHash='a'.repeat(64), frameHash='b'.repeat(64);
const frame={id:'frame:first',kind:'bar',observedAt:'2026-01-01T00:00:00.000Z',publishedAt:'2026-01-01T00:05:00.000Z',
 source:'saved fixture',fields:{close:100},contentHash:frameHash};
const view={id:'replay_fixture',market:'stocks',instrument:'stock:us:AAPL',status:'active',availability:'observed',
 asOf:'2026-01-01T01:00:00.000Z',manifestHash,revision:2,cursor:0,totalFrames:2,frames:[frame],current:frame};
const input={market:'stocks',instrument:'stock:us:AAPL',replayId:'replay_fixture',frameId:'frame:first'};
test('a replay bookmark binds one revealed frame and stays on it as later frames are revealed',()=>{
 const binding=pinReplayFrame(view,input);
 assert.equal(binding.frameId,frame.id);assert.equal(binding.frameHash,frameHash);
 assert.equal(binding.manifestHash,manifestHash);assert.equal(binding.availability,'observed');
 const later={...frame,id:'frame:later',contentHash:'c'.repeat(64),fields:{close:120}};
 const resolved=resolvePinnedReplayFrame({...view,revision:3,cursor:1,frames:[frame,later],current:later},binding);
 assert.equal(resolved.status,'available');assert.equal(resolved.frame.fields.close,100);
 assert.equal(resolved.frame.id,'frame:first');
});
test('a preview, unknown frame, cross-market context or future-published row cannot be pinned',()=>{
 const attempts=[
  [view,{...input,frameId:'frame:later'}],[view,{...input,market:'crypto'}],
  [{...view,status:'preview'},input],
  [{...view,frames:[{...frame,publishedAt:'2026-01-02T00:00:00.000Z'}]},input],
 ];
 for(const [replay,request] of attempts)assert.throws(()=>pinReplayFrame(replay,request));
});
test('changed frozen manifest, frame content identity or absence stays unavailable instead of finding a replacement',()=>{
 const binding=pinReplayFrame(view,input);
 for(const replay of [null,{...view,manifestHash:'d'.repeat(64)},{...view,frames:[]},
  {...view,frames:[{...frame,contentHash:'d'.repeat(64)}]}]){
   const result=resolvePinnedReplayFrame(replay,binding);assert.equal(result.status,'needs_review');assert.equal(result.frame,null);
 }
});

test('private saved workspace is appended only with a current frame, explicit confirmation and an idempotent request',()=>{
 const {ReplayBookmarkStore}=require('../src/features/replay-bookmark-store');
 const rows=new Map(),requests=new Map(),audit=[];
 const state={health:{ok:true},get:key=>rows.get(key)??null,set:(key,value)=>rows.set(key,value),
  getIdempotent:key=>requests.get(key)??null,setIdempotent:(key,value)=>requests.set(key,value),
  transaction:work=>work(),appendAudit:entry=>audit.push(entry)};
 let replay=view, now=Date.parse('2026-01-02T00:00:00Z');
 const service=new ReplayBookmarkStore(state,()=>replay,()=>now);
 const command={...input,name:'第一帧',note:'保留原证据'};
 const scope=service.preview(command,'owner');
 assert.equal(rows.size,0);
 const request={revision:scope.revision,expiresAt:scope.expiresAt,token:scope.token,idempotencyKey:'bookmark-fixture-request',acknowledge:true};
 assert.throws(()=>service.confirm(command,'other-admin',request));
 assert.throws(()=>service.confirm(command,'owner',{...request,acknowledge:false}));
 assert.equal(rows.size,0);
 const saved=service.confirm(command,'owner',request);
 assert.equal(saved.visibility,'private');assert.equal(saved.workspace,'research-lab');
 assert.equal(saved.filters.replayBookmark.pin.frameHash,frameHash);
 assert.equal(audit.length,1);
 assert.equal(service.confirm(command,'owner',request).id,saved.id);
 assert.equal(audit.length,1);
 assert.equal(service.read('stocks',saved.id).frame.fields.close,100);
 assert.throws(()=>service.read('crypto',saved.id));
 const beforeSecond=service.preview({...command,name:'复查'},'owner');
 replay={...view,frames:[{...frame,contentHash:'d'.repeat(64)}]};
 assert.equal(service.read('stocks',saved.id).status,'needs_review');
 assert.throws(()=>service.confirm({...command,name:'复查'},'owner',{...request,idempotencyKey:'bookmark-fixture-another',
  revision:beforeSecond.revision,token:beforeSecond.token,expiresAt:beforeSecond.expiresAt}));
 assert.equal(service.list('stocks').length,1);
});
