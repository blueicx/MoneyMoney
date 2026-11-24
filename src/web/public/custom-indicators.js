(()=>{
 'use strict';
 const get=id=>document.getElementById(id), host=get('indicator-workspace'), status=get('status'), root='/api/research/custom-indicators';
 const market=get('indicator-market'), adapter=get('adapter-version'), version=get('chosen-version'), snapshot=get('indicator-snapshot');
 const formula=get('indicator-formula'), results=get('indicator-result'), count=get('indicator-count');
 const unit={price:'价格',volume:'成交量',scalar:'无量纲'}, missing={input_missing:'输入缺失',window_incomplete:'窗口未齐',zero_denominator:'分母为零',numeric_limit:'数值超出范围'};
 let versions=[],busy=false,csrf='',pending=null;
 const el=(tag,label,css)=>{const n=document.createElement(tag);if(label!==undefined)n.textContent=String(label);if(css)n.className=css;return n;};
 function notice(value='',error=false){status.textContent=value;status.dataset.error=String(error);}
 const theme=get('indicator-theme');
 try{const value=localStorage.getItem('mm-private-research-theme');if(['light','dark','money'].includes(value))theme.value=value;}catch{}
 function themeChange(){document.documentElement.dataset.theme=theme.value;try{localStorage.setItem('mm-private-research-theme',theme.value);}catch{}}
 themeChange();theme.addEventListener('change',themeChange);
 async function api(path,body,headers={}){
  const write=body!==undefined, liveCsrf=/(?:^|;\s*)mm_csrf=([A-Za-z0-9_-]+)(?=;|$)/.exec(document.cookie)?.[1]||csrf;
  const r=await fetch(path.startsWith('/api/')?path:root+path,{cache:'no-store',credentials:'same-origin',...(write?{
   method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':liveCsrf,...headers},body:JSON.stringify(body),
  }:{})});
  if(r.status===401){location.href='/login?next=%2Fresearch-custom-indicators';throw Error('请重新登录');}
  const payload=await r.json();
  if(!r.ok||payload.success!==true){const error=Error(payload.reason||payload.error||'请求未成功');error.status=r.status;throw error;}
  return payload.data;
 }
 function doWork(job){
  return async event=>{
   event?.preventDefault();if(busy)return;busy=true;notice('处理中…');host.setAttribute('aria-busy','true');
   const enabled=[...host.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled);enabled.forEach(n=>n.disabled=true);
   try{notice(await job()||'');}catch(error){notice(error.message||'指标工作区暂时不可用',true);}
   finally{enabled.forEach(n=>n.disabled=false);host.removeAttribute('aria-busy');busy=false;}
  };
 }
 function option(value,name){const o=el('option',name);o.value=value;return o;}
 const ref=row=>row?{id:row.id,version:row.version}:null;
 const item=(control,kind)=>versions.find(v=>v.kind===kind&&v.id+'@'+v.version===control.value);
 function clear(){results.hidden=true;results.replaceChildren();}
 async function readSnapshots(){
  clear();const selected=item(adapter,'adapter');
  const query=new URLSearchParams({market:market.value,...(selected?{adapter:selected.id,version:String(selected.version)}:{})});
  snapshot.replaceChildren(option('','请选择保存快照'));
  for(const row of await api('/snapshots?'+query))snapshot.append(option(row.id,row.label));
  if(snapshot.options.length===1)return '当前范围没有可选的保存快照。';
 }
 function applyDefinition(){
  clear();
  const selected=item(version,'indicator');
  formula.readOnly=!!selected;
  if(selected)formula.value=selected.data.formula;
  const info=get('history-summary');
  info.textContent=selected?'计算版本 '+selected.data.engine+' · '+unit[selected.data.unit]+' · Hash '+selected.contentHash:'草稿不会自动保存。';
 }
 async function load(){
  const oldAdapter=adapter.value, oldVersion=version.value;
  versions=await api('/versions?market='+encodeURIComponent(market.value));
  for(const [ctrl,kind,label,past] of [[adapter,'adapter','全部已保存 K 线',oldAdapter],[version,'indicator','当前草稿',oldVersion]]){
   ctrl.replaceChildren(option('',label),...versions.filter(row=>row.kind===kind).map(row=>option(row.id+'@'+row.version,row.title+' · v'+row.version)));
   if([...ctrl.options].some(row=>row.value===past))ctrl.value=past;
  }
  applyDefinition();return readSnapshots();
 }
 function show(data){
  const title=el('h2','预览结果'),unitLabel=unit[data.unit]+(data.unit==='price'?' · '+(data.data.currency||'币种未知'):'');
  const desc=el('p',data.data.instrument+' · '+data.data.timeframe+' · '+data.data.asOf+' · '+unitLabel);
  const cover=el('p','已计算 '+data.coverage.computed+' / '+data.coverage.savedRows+' 行 · 未知 '+data.coverage.unknown+' · 未纳入 '+data.data.omittedRows+' 行');
  const proof=el('details'),stamp=el('small',data.engine+' · '+data.data.adjustment+' · 内容 Hash '+data.contentHash+' · 快照 Hash '+data.data.snapshotHash);
  proof.append(el('summary','查看计算版本和来源'),stamp,el('p',data.reason));
  const stack=el('ol',undefined,'stack');
  function more(index){
   const rows=data.values.slice(index,index+50);
   for(const row of rows)stack.append(el('li',row.time+' · '+(row.value===null?(missing[row.reason]||'未知'):row.value)));
   next.hidden=index+rows.length>=data.values.length;
  }
  const next=el('button','再显示 50 行');next.type='button';next.addEventListener('click',()=>more(stack.children.length));
  results.replaceChildren(title,desc,cover,proof,stack,next);results.hidden=false;more(0);
 }
 function save(kind,read){
  return doWork(async()=>{
   const base=read();
   const baseVersion=Math.max(0,...versions.filter(v=>v.kind===kind&&v.id===base.id).map(v=>v.version));
   const command={...base,kind,market:market.value,baseVersion};
   const key=JSON.stringify(command);
   if(!pending||pending.key!==key){
    const preview=await api('/versions/preview',{command});
    if(!confirm('保存「'+preview.title+'」v'+preview.version+(preview.unit?'（'+unit[preview.unit]+'）':'')+'？历史版本将保留。'))return '已取消，未保存。';
    pending={key,preview,requestId:crypto.randomUUID()};
   }
   const {preview,requestId}=pending;
   let saved;
   try{saved=await api('/versions/confirm',{command,acknowledge:true,expiresAt:preview.expiresAt,previewToken:preview.previewToken},
    {'If-Match':String(preview.expectedRevision),'Idempotency-Key':requestId});}
   catch(error){if(error.status&&error.status<500)pending=null;throw error;}
   pending=null;await load();
   if(kind==='adapter'){adapter.value=saved.id+'@'+saved.version;await readSnapshots();}
   else{version.value=saved.id+'@'+saved.version;applyDefinition();}
   return '已保存版本 '+saved.version+'。';
  });
 }
 market.addEventListener('change',doWork(async()=>{adapter.value='';version.value='';return load();}));
 adapter.addEventListener('change',doWork(readSnapshots));
 version.addEventListener('change',applyDefinition);
 for(const field of [snapshot,formula,count])field.addEventListener('input',clear);
 get('check-formula').addEventListener('click',doWork(async()=>{const report=await api('/compile',{formula:formula.value});return '算式有效 · 输出：'+unit[report.unit];}));
 get('indicator-preview').addEventListener('submit',doWork(async()=>{
  clear();
  if(!snapshot.value)throw Error('请选择已保存快照');
  const selected=item(version,'indicator');
  const result=await api('/preview',{market:market.value,selection:{snapshotId:snapshot.value,maxRows:Number(count.value),adapter:ref(item(adapter,'adapter')),
   ...(selected?{definition:ref(selected)}:{formula:formula.value})}});
  show(result);return '已计算 · 未写入任何研究或交易记录。';
 }));
 get('version-form').addEventListener('submit',save('indicator',()=>({id:get('indicator-id').value,title:get('indicator-name').value,formula:formula.value})));
 get('adapter-form').addEventListener('submit',save('adapter',()=>({id:get('adapter-id').value,title:get('adapter-name').value,source:'saved-bars@1',
  instrument:get('adapter-instrument').value.trim()||null,timeframes:get('adapter-frames').value.split(/[，,]/).map(word=>word.trim()).filter(Boolean)})));
 async function start(){
  const session=await api('/api/auth/status');
  if(!session.loggedIn||session.role!=='admin'){location.href='/login?next=%2Fresearch-custom-indicators';return;}
  csrf=session.csrfToken;host.hidden=false;notice(await load());
 }
 start().catch(error=>notice(error.message,true));
})();
