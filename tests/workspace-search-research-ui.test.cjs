const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const script='src/web/public/workspace-search-research.js',digest='a'.repeat(64);
const result=(id,next)=>({ok:true,json:async()=>({success:true,hits:[{id,type:'project',market:'stocks',title:id,snippet:'<persistence-test>saved content</persistence-test>'}],total:2,indexDigest:digest,nextOffset:next})});
test('private workspace search is manual, pages the same filters and drops stale results on logout',async()=>{
 const dom=new JSDOM('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"></div><div id="mm-research-lab"></div>',{
  url:'http://localhost',runScripts:'outside-only',pretendToBeVisual:true
 });
 const w=dom.window,calls=[];let complete;
 w.mm_isLoggedIn=true;w.mm_isGuest=false;
 w.fetch=(url,opts)=>{
  calls.push({url,opts});
  if(calls.length===3)return new Promise(resolve=>complete=resolve);
  return Promise.resolve(calls.length===1?result('First project',25):result('Second project',null));
 };
 try{
  w.eval(fs.readFileSync(script,'utf8'));w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  const panel=w.document.querySelector('[data-saved-workspace-search]'),form=panel.querySelector('form'),more=panel.querySelector('[data-search-more]');
  panel.open=true;assert.equal(calls.length,0);
  form.elements.q.value='research';form.elements.type.value='project';
  await form.onsubmit(new w.Event('submit'));assert.equal(more.hidden,false);
  assert.match(panel.textContent,/First project/);assert.equal(panel.querySelector('persistence-test'),null);
  await more.onclick();assert.equal(more.hidden,true);
  const params=new URL(calls[1].url,w.location.href).searchParams;
  assert.deepEqual(Object.fromEntries(params),{q:'research',limit:'25',types:'project',offset:'25',indexDigest:digest});
  assert.match(panel.textContent,/Second project/);
  const pending=form.onsubmit(new w.Event('submit'));
  w.mm_isGuest=true;w.dispatchEvent(new w.Event('mm-workspace-context'));
  assert.equal(calls[2].opts.signal.aborted,true);assert.equal(panel.hidden,true);
  complete(result('Stale result',null));await pending;
  assert.doesNotMatch(panel.textContent,/Stale result|Second project/);
 }finally{w.close();}
});
