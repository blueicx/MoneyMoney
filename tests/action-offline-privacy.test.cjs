const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
test('private signal, scenario and evidence responses never enter offline cache', async () => {
  const events = {}, stored=[];
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../src/web/public/sw.js'),'utf8'),{
    self:{ addEventListener:(event,fn)=>{ events[event]=fn; },registration:{ active:true }, location:{ origin:'https://example.test' } },URL,Response,
    fetch:async()=>new Response(JSON.stringify({ private:true }),{ status:200 }),
    caches:{ open:async()=>({ put:async request=>stored.push(request.url) }),match:async()=>null },
  });
  for (const endpoint of ['/api/signals/quality','/api/evidence','/api/evidence/changes','/api/scenarios','/api/watchlist/action-center','/api/research/experiments','/api/portfolio/analytics']) {
    let response;
    events.fetch({ request:{ method:'GET',url:'https://example.test'+endpoint,mode:'cors' },respondWith:promise=>{ response=promise; } });
    await response; await new Promise(resolve=>setImmediate(resolve));
  }
  assert.deepEqual(stored,[]);
});
test('collaboration pages and private report downloads bypass service worker navigation caching', async () => {
  const events={}, stored=[];
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../src/web/public/sw.js'),'utf8'),{
    self:{addEventListener:(name,callback)=>events[name]=callback,location:{origin:'https://example.test'}},URL,Response,
    fetch:async()=>new Response('private research report'),
    caches:{open:async()=>({put:async(key)=>stored.push(key)}),match:async()=>null},
  });
  for(const endpoint of ['/private-research','/private-research.html','/research-collaboration-admin',
    '/api/private-research/projects/project_fixture/export?format=html','/api/research/collaboration/accounts',
    '/research-offline-workpack','/offline-research-workpack.html','/api/research/offline-workpack/inbox',
    '/research-custom-indicators','/custom-indicators.html','/api/research/custom-indicators/versions',
    '/research-daily','/daily-research.html','/api/research/desk/daily','/api/research/desk/calendar-review','/api/research/replay-bookmarks/fixture?market=stocks']){
    let intercepted=false;
    events.fetch({request:{method:'GET',mode:'navigate',url:'https://example.test'+endpoint},respondWith:()=>{intercepted=true;}});
    assert.equal(intercepted,false,endpoint);
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(stored,[]);
});
