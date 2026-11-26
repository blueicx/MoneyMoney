(()=>{
 'use strict';
 const api='/api/research/replay-bookmarks', replays='/api/research/market-replays', markets=new Set(['stocks','options','crypto','prediction']);
 let host,market=null,controller=null,contextEpoch=0,selected=null,pending=null,openedLink=null;
 const active=()=>{
  const shell=document.getElementById('market-workspace-shell'), scope=shell?.dataset.marketScope;
  return window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&shell?.dataset.workspace==='research-lab'&&markets.has(scope)?scope:null;
 };
 const el=(tag,text)=>{const item=document.createElement(tag);item.textContent=String(text??'');return item;};
 const q=part=>host.querySelector('[data-rb-'+part+']');
 const query=()=>'?'+new URLSearchParams({market});
 const headers=()=>{const csrf=/(?:^|;\s*)mm_csrf=([^;]+)/.exec(document.cookie)?.[1];return csrf?{'X-CSRF-Token':decodeURIComponent(csrf)}:{};};
 const choices=(part,title,rows,label)=>q(part).replaceChildren(new Option(title,''),...rows.map(row=>new Option(label(row),row.id)));
 function say(text){q('status').textContent=text;}
 function invalidate(){contextEpoch++;controller?.abort();controller=null;pending=null;}
 function action(work){
  return async event=>{
   event?.preventDefault();
   const current=active();if(!current||current!==market||controller)return;
   const epoch=contextEpoch,request=new AbortController();controller=request;
   const valid=()=>!request.signal.aborted&&market===active()&&epoch===contextEpoch;
   const send=async(url,body,extra={})=>{
    const response=await fetch(url,{cache:'no-store',credentials:'same-origin',signal:request.signal,...(body?{
     method:'POST',headers:{'Content-Type':'application/json',...headers(),...extra},body:JSON.stringify(body)}:{})});
    const result=await response.json();
    if(!valid())throw new DOMException('已切换上下文','AbortError');
    if(!response.ok||!result.success){const error=Error(result.reason||'回放书签不可用');error.status=response.status;throw error;}
    return result.data;
   };
   say('正在读取保存记录…');
   try{const message=await work(send);if(valid())say(message||'');}
   catch(error){if(valid()&&error.name!=='AbortError')say(error.message||'回放书签不可用');}
   finally{if(controller===request)controller=null;}
  };
 }
 function render(result){
  const {bookmark,status,frame,reason}=result, fixed=bookmark.filters.replayBookmark, target=q('result');
  const mode=fixed.pin.availability==='observed'?'按已观测的数据':'按已发布的证据';
  target.replaceChildren(el('h4',bookmark.name),el('p',fixed.note),el('p',reason),
   el('p',bookmark.instrument+' · 原帧 '+fixed.pin.observedAt),
   el('p','可用性：'+mode+' · 来源：'+fixed.pin.source));
  const link=el('a','回到这个固定帧');
  link.href='/?'+new URLSearchParams({market:bookmark.market,workspace:'research-lab',replayBookmark:bookmark.id});
  const jump=el('p');jump.append(link);target.append(jump);
  if(status!=='available'||!frame)return;
  const details=el('details');details.append(el('summary','查看保存的帧字段'));
  const content=el('pre',JSON.stringify(frame.fields,null,2));content.className='mm-advanced-research-json';
  content.tabIndex=0;content.setAttribute('aria-label','已保存的固定帧字段');details.append(content);target.append(details);
 }
 async function list(send){
  const [source,bookmarks]=await Promise.all([send(replays+query()),send(api+query())]);
  choices('source','选择已开始的回放',source.filter(row=>row.status!=='preview'),row=>row.instrument+' · '+row.id);
  choices('saved','选择已保存的书签',bookmarks,row=>row.name+' · '+row.observedAt);
 }
 function install(){
  const parent=document.getElementById('mm-research-lab');if(!parent||host)return;
  host=document.createElement('details');host.className='mm-data-assets';host.id='saved-replay-bookmarks';
  host.innerHTML='<summary>固定回放书签</summary><p>只可保存已揭示的帧。打开书签不会推进回放，原始证据缺失时不会跳到其他帧。</p>'+
   '<button type="button" data-rb-list>读取本市场回放与书签</button>'+
   '<label>原回放<select data-rb-source></select></label><button type="button" data-rb-frames>读取已揭示帧</button>'+
   '<form data-rb-form><label>固定帧<select data-rb-frame required></select></label>'+
   '<label>书签名称<input data-rb-name maxlength="100" required></label><label>研究批注<textarea data-rb-note maxlength="2000" rows="2"></textarea></label>'+
   '<button type="submit">预览回放书签</button></form><label>已保存的回放书签<select data-rb-saved></select></label>'+
   '<button type="button" data-rb-read>打开固定帧</button><p role="status" data-rb-status></p><div data-rb-result></div>';
  parent.append(host);
  q('list').onclick=action(async send=>{selected=null;pending=null;choices('frame','先读取已揭示帧',[],String);q('result').replaceChildren();await list(send);});
  q('source').onchange=()=>{invalidate();selected=null;choices('frame','先读取已揭示帧',[],String);say('');};
  q('form').oninput=()=>{invalidate();say('');};
  q('saved').onchange=()=>{invalidate();q('result').replaceChildren();say('');};
  q('frames').onclick=action(async send=>{
   selected=null;pending=null;const id=q('source').value;if(!id)return '请选择原回放。';
   selected=await send(replays+'/'+encodeURIComponent(id)+query());
   choices('frame','选择已揭示的帧',selected.frames,row=>row.observedAt+' · '+row.id);
   if(selected.current)q('frame').value=selected.current.id;
   return selected.frames.length?'已读取 '+selected.frames.length+' 个已揭示的帧。':'尚未揭示可用帧。';
  });
  q('form').onsubmit=action(async send=>{
   const frameId=q('frame').value;if(!selected||selected.id!==q('source').value||!frameId)return '请明确选择原回放及固定帧。';
   const command={market,replayId:selected.id,instrument:selected.instrument,frameId,name:q('name').value,note:q('note').value}, key=JSON.stringify(command);
   if(pending?.key!==key){
    const proof=await send(api+'/preview',{command});
    if(!window.confirm('保存「'+proof.name+'」到固定帧 '+proof.pin.observedAt+'？'))return '已取消，未保存。';
    pending={proof,key,id:crypto.randomUUID()};
   }
   const {proof,id}=pending;
   let saved;
   try{saved=await send(api+'/confirm',{command,token:proof.token,expiresAt:proof.expiresAt,acknowledge:true},
    {'If-Match':String(proof.revision),'Idempotency-Key':id});}
   catch(error){if(error.status&&error.status<500)pending=null;throw error;}
   pending=null;
   const rows=await send(api+query());choices('saved','选择已保存的书签',rows,row=>row.name+' · '+row.observedAt);
   q('saved').value=saved.id;
   render(await send(api+'/'+encodeURIComponent(saved.id)+query()));
   return '已保存固定回放书签。';
  });
  q('read').onclick=action(async send=>{const id=q('saved').value;if(!id)return '请选择已保存的回放书签。';q('result').replaceChildren();render(await send(api+'/'+encodeURIComponent(id)+query()));});
 }
 function sync(){
  install();if(!host)return;
  const current=active();host.hidden=!current;
  if(current!==market){
   invalidate();market=current;selected=null;openedLink=null;q('form').reset();q('result').replaceChildren();say('');
   choices('source','先读取本市场回放',[],String);choices('frame','先读取已揭示帧',[],String);choices('saved','暂无选择',[],String);
  }
  const id=new URLSearchParams(location.search).get('replayBookmark');
  if(current&&id&&id!==openedLink&&/^replay_bookmark_[a-f0-9-]{36}$/.test(id)){
   openedLink=id;host.open=true;
   action(async send=>{render(await send(api+'/'+encodeURIComponent(id)+query()));})();
  }
 }
 window.addEventListener('mm-workspace-context',sync);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
