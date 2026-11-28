const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
function fixture(fetch){
 const dom=new JSDOM('<div id="market-workspace-shell" data-workspace="research-lab" data-market-scope="stocks"><div id="mm-research-lab"></div></div>',{url:'http://localhost/',runScripts:'outside-only'}),w=dom.window;
 Object.defineProperty(w.document,'hidden',{value:false});w.mm_isLoggedIn=true;w.mm_isGuest=false;w.crypto.randomUUID=()=> '11111111-1111-4111-8111-111111111111';w.fetch=fetch;w.confirm=()=>true;
 w.eval(fs.readFileSync('src/web/public/historical-universe-workspace.js','utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
 const panel=w.document.querySelector('[data-historical-universe]');panel.querySelector('[data-evidence-id]').value='ev_saved';panel.querySelector('[data-asof]').value='2025-02-01T00:00:00Z';return {dom,w,panel};
}
const wait=()=>new Promise(r=>setTimeout(r,10));
const draft={revision:0,expiresAt:123,previewToken:'b'.repeat(64),preview:{contentHash:'a'.repeat(64),observation:{members:[{instrument:'stock:us:OLD',industry:null,status:'delisted'}]}}};
const reply=data=>({ok:true,json:async()=>({success:true,data})});
test('universe panel previews then explicitly confirms, preserving the signed request across a lost response',async()=>{
 const calls=[];let fail=true;
 const {dom,w,panel}=fixture(async(url,options)=>{calls.push({url,options});if(url.endsWith('/preview'))return reply(draft);if(fail){fail=false;throw Error('response lost');}return reply({id:'saved'});});
 try{
  panel.querySelector('[data-capture]').click();await wait();assert.equal(calls.length,1);assert.match(calls[0].url,/\/preview$/);assert.match(panel.querySelector('[data-output]').textContent,/stock:us:OLD/);
  const confirm=panel.querySelector('[data-confirm]');assert.ok(confirm&&!confirm.disabled&&!confirm.hidden);
  w.confirm=()=>false;confirm.click();await wait();assert.equal(calls.length,1);
  w.confirm=()=>true;confirm.click();await wait();assert.match(panel.querySelector('[data-output]').textContent,/response lost/);assert.equal(confirm.disabled,false);
  confirm.click();await wait();assert.equal(calls.length,3);assert.equal(calls[1].options.body,calls[2].options.body);assert.deepEqual(calls[1].options.headers,calls[2].options.headers);
  const sent=JSON.parse(calls[2].options.body);assert.equal(sent.input.evidenceId,'ev_saved');assert.equal(sent.acknowledge,true);assert.equal(calls[2].options.headers['If-Match'],'0');assert.equal(calls[2].options.headers['Idempotency-Key'],sent.input.requestId);
  assert.ok(confirm.hidden);assert.match(panel.querySelector('[data-output]').textContent,/saved/);
 }finally{dom.window.close();}
});
test('editing a universe draft or leaving its market discards late responses and confirmation',async()=>{
 let resolve;const {dom,w,panel}=fixture(()=>new Promise(r=>resolve=r));
 try{
  panel.querySelector('[data-capture]').click();await wait();const input=panel.querySelector('[data-evidence-id]');input.value='other';input.dispatchEvent(new w.Event('input',{bubbles:true}));resolve(reply(draft));await wait();
  assert.equal(panel.querySelector('[data-output]').textContent,'');assert.ok(panel.querySelector('[data-confirm]').hidden);
  panel.querySelector('[data-capture]').click();await wait();w.document.querySelector('#market-workspace-shell').dataset.marketScope='crypto';w.dispatchEvent(new w.Event('mm-workspace-context'));resolve(reply(draft));await wait();
  assert.ok(panel.hidden);assert.equal(panel.querySelector('[data-output]').textContent,'');assert.ok(panel.querySelector('[data-confirm]').hidden);
 }finally{dom.window.close();}
});
