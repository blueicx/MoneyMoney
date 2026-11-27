const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const markup='<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"></div><section id="mm-research-lab"></section>';
const version={id:'event-study',version:1,market:'stocks',name:'事件研究',purpose:'固定研究的时间证据',
 checklist:[{id:'event-date',label:'公告日期',required:true,evidenceKind:'event'},{id:'comparable',label:'相似事件',required:false,evidenceKind:'event'}]};
const response=data=>({ok:true,json:async()=>({success:true,data})});
function mount(fetch){
 const dom=new JSDOM(markup,{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window;
 w.mm_isLoggedIn=true;w.mm_isGuest=false;w.fetch=fetch;
 w.eval(fs.readFileSync('src/web/public/research-projects-workspace.js','utf8'));
 w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
 return {dom,w,root:w.document.querySelector('[data-research-projects]')};
}

test('a selected template pins its exact version, shows missing requirements, and requires explicit draft acknowledgement',async()=>{
 const calls=[];
 const {dom,root,w}=mount(async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('?market=stocks'))return response([version]);
  if(url.endsWith('/event-study%401'))return response(version);
  const body=JSON.parse(options.body);
  return response({...body,id:'project_saved',version:1,links:[],conclusions:[],reviews:[],timeline:[]});
 });
 try{
  assert.equal(calls.length,0);
  await root.querySelector('[data-project-template-load]').onclick();
  assert.equal(calls[0].url,'/api/research/templates?market=stocks');
  const select=root.querySelector('[data-project-template-select]');select.value='event-study@1';select.dispatchEvent(new w.Event('change'));
  assert.match(root.querySelector('[data-project-template-checklist]').textContent,/公告日期.*待补/);
  const form=root.querySelector('[data-project-create]');
  for(const field of form.querySelectorAll('textarea'))field.value='研究内容';
  await root.querySelector('[data-project-save]').onclick();
  assert.equal(calls.length,1);
  root.querySelector('[data-project-template-ack]').checked=true;
  await root.querySelector('[data-project-save]').onclick();
  const posted=JSON.parse(calls[1].options.body);
  assert.equal(posted.templateRef,'event-study@1');assert.equal(posted.market,'stocks');
  assert.equal(posted.completed,undefined);
  assert.match(root.querySelector('[data-project-template-pinned]').textContent,/event-study@1/);
  await root.querySelector('[data-project-template-read]').onclick();
  assert.equal(calls[2].url,'/api/research/templates/event-study%401');
  assert.match(root.querySelector('[data-project-template-pinned]').textContent,/需核对/);
 }finally{dom.window.close();}
});

test('a late template list cannot populate another market or trigger a project write',async()=>{
 const calls=[];let respond;
 const {dom,root,w}=mount((url,options)=>{calls.push({url,options});return new Promise(resolve=>respond=resolve);});
 try{
  const pending=root.querySelector('[data-project-template-load]').onclick();
  w.document.getElementById('market-workspace-shell').dataset.marketScope='crypto';
  w.dispatchEvent(new w.Event('mm-workspace-context'));
  respond(response([version]));await pending;
  assert.equal(root.querySelector('[data-project-template-select]').options.length,1);
  assert.equal(calls.length,1);assert.notEqual(calls[0].options.method,'POST');
 }finally{dom.window.close();}
});
