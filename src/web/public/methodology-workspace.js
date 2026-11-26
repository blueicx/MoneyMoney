(()=>{
 'use strict';
 const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
 const refPattern=/^[a-z][a-z0-9-]{1,63}@[1-9][0-9]{0,5}$/;
 let panel,contents,status,selector,controller,selected='',loaded=[];
 const scope=()=>window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&
  document.getElementById('market-workspace-shell')?.dataset.workspace==='research-lab';
 function render(entry){
  contents.replaceChildren();
  if(!entry)return;
  const title=el('h4',entry.name),sections=[['输入',entry.inputs],['假设',entry.assumptions],['局限',entry.limitations],['证据要求',entry.evidenceRequirements]];
  contents.append(title,el('p',entry.summary));
  for(const [label,values] of sections){
   const list=el('ul');
   for(const value of values)list.append(el('li',value));
   contents.append(el('h5',label),list);
  }
  contents.append(el('small',entry.id+'@'+entry.version+' · 复核日期 '+entry.reviewedAt));
 }
 function choose(ref){
  selected=ref;selector.value=ref;
  const entry=loaded.find(row=>row.id+'@'+row.version===ref);
  render(entry);
  status.textContent=entry?'':ref?'此固定版本不可用。':'请选择方法。';
 }
 async function load(){
  if(loaded.length){choose(selected||selector.value||loaded[0].id+'@'+loaded[0].version);return;}
  controller?.abort();const request=new AbortController();controller=request;status.textContent='正在读取版本目录…';
  try{
   const response=await fetch('/api/methodology',{signal:request.signal,credentials:'same-origin',cache:'no-store'});
   const body=await response.json();
   if(controller!==request||!scope()||!panel.open)return;
   if(!response.ok||!body?.success||!Array.isArray(body.data)||!body.data.length||body.data.length>100)throw Error('方法论目录暂不可用');
   loaded=body.data;
   selector.replaceChildren(...loaded.map(row=>new Option(row.name+' v'+row.version,row.id+'@'+row.version)));
   choose(selected||selector.value);
  }catch(error){if(controller===request&&panel.open&&scope())status.textContent='暂时无法读取方法论，关闭后重新展开可重试。';}
  finally{if(controller===request)controller=null;}
 }
 function install(){
  const host=document.getElementById('mm-research-lab');
  if(!host||panel)return;
  panel=el('details');panel.id='research-methodology';panel.className='mm-data-assets';
  const label=el('label','方法与固定版本');
  selector=el('select');selector.onchange=()=>choose(selector.value);label.append(selector);
  status=el('p');status.setAttribute('role','status');contents=el('section');
  panel.append(el('summary','研究方法论'),label,status,contents);
  panel.ontoggle=()=>{if(panel.open&&scope())void load();else{controller?.abort();controller=null;}};
  host.append(panel);
 }
 window.mmMethodologyReference=(ref)=>{
  if(typeof ref!=='string'||!refPattern.test(ref))return null;
  const button=el('button','查看计算口径');button.type='button';button.className='tab';
  button.onclick=()=>{install();if(!panel||!scope())return;selected=ref;const wasOpen=panel.open;panel.open=true;if(wasOpen){if(loaded.length)choose(ref);else if(!controller)void load();}
   panel.scrollIntoView({block:'start',behavior:'instant'});panel.querySelector('summary')?.focus({preventScroll:true});};
  return button;
 };
 function sync(){install();if(!panel)return;panel.hidden=!scope();if(panel.hidden){panel.open=false;controller?.abort();controller=null;}}
 window.addEventListener('mm-workspace-context',sync);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
