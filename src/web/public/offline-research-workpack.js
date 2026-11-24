(() => {
  'use strict';
  const codec=window.MoneyOfflineWorkpackCrypto, root='/api/research/offline-workpack', get=id=>document.getElementById(id);
  const ui=get('workpack-ui'), status=get('status'), market=get('pack-market'), project=get('pack-project'), choice=get('choices');
  const exp=get('pack-export'), inbox=get('inbox'), imported=get('import-list'), proofPanel=get('preview'), importForm=get('notes-import');
  let csrf='', current=null, busy=false, pending=null;
  const node=(tag,text,css)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(css)n.className=css;return n;};
  const mark=(text='',error=false)=>{status.textContent=text;status.dataset.error=String(error);};
  const theme=get('pack-theme');
  try{const saved=localStorage.getItem('mm-private-research-theme');if(['light','dark','money'].includes(saved))theme.value=saved;}catch{}
  function color(){document.documentElement.dataset.theme=theme.value;try{localStorage.setItem('mm-private-research-theme',theme.value);}catch{}}
  color();theme.addEventListener('change',color);
  function currentCsrf(){
    const cookie=/(?:^|;\s*)mm_csrf=([A-Za-z0-9_-]+)(?=;|$)/.exec(document.cookie);
    return cookie?.[1]||csrf;
  }
  async function api(url,body,headers={}){
    const write=body!==undefined;
    const res=await fetch(url.startsWith('/api/')?url:root+url,{cache:'no-store',credentials:'same-origin',
      ...(write?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':currentCsrf(),...headers},body:JSON.stringify(body)}:{})});
    if(res.status===401){location.href='/login?next=%2Fresearch-offline-workpack';throw Error('请重新登录');}
    let v;try{v=await res.json();}catch{throw Error('请求未成功，请检查文件大小或稍后尝试');}
    if(!res.ok||v.success!==true){const error=Error(v.reason||v.error||'请求未成功');error.status=res.status;throw error;}
    return v.data;
  }
  function handle(work){
    return async event=>{
      event?.preventDefault();if(busy)return;busy=true;
      const controls=[...ui.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled);
      controls.forEach(n=>n.disabled=true);ui.setAttribute('aria-busy','true');mark('处理中…');
      try{mark(await work()||'');}catch(error){mark(error.message||'离线工作包暂时不可用',true);}
      finally{controls.forEach(n=>n.disabled=false);ui.removeAttribute('aria-busy');busy=false;}
    };
  }
  function file(blob,name){
    const url=URL.createObjectURL(blob), a=node('a');a.href=url;a.download=name;a.hidden=true;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function option(value,label){const n=node('option',label);n.value=value;return n;}
  const context=()=>new URLSearchParams({projectId:project.value,market:market.value});
  function group(name,title,rows,empty,limit){
    const section=node('fieldset',undefined,'stack');section.append(node('legend',title));
    if(!rows.length)section.append(node('p',empty,'muted'));
    const list=node('div',undefined,'stack pack-options');
    for(const item of rows){
      const label=node('label',undefined,'row ref'), check=node('input');check.type='checkbox';check.name=name;check.value=item.id;
      const text=node('span',item.label);text.append(node('small',' · '+item.hash.slice(0,12)));label.append(check,text);list.append(label);
    }
    section.append(list,node('small','最多 '+limit+' 项'));choice.append(section);
  }
  function clearPreview(){pending=null;proofPanel.replaceChildren();proofPanel.hidden=true;}
  async function showInbox(){
    if(!project.value){inbox.hidden=true;return;}
    const rows=await api('/inbox?'+context());
    imported.replaceChildren();inbox.hidden=false;
    if(!rows.length)imported.append(node('p','暂未导入批注。','muted'));
    for(const item of rows){
      const card=node('details',undefined,'card');
      card.append(node('summary',item.receivedAt+' · 原项目版本 '+item.projectVersion+' · '+item.annotations.length+' 条'));
      if(item.conflicts.length)card.append(node('p','保存时的冲突：'+item.conflicts.map(conflictLabel).join('、')));
      const list=node('ol');
      for(const note of item.annotations)list.append(node('li',note.entryId+'：'+note.text));
      card.append(list);imported.append(card);
    }
  }
  async function showChoices(){
    current=null;choice.replaceChildren();exp.hidden=true;get('pack-password').value='';inbox.hidden=true;
    if(!project.value)return;
    const data=await api('/choices?'+context());current=data.project;
    choice.append(node('p','固定项目版本：'+current.version,'muted'));
    group('evidence','项目关联的证据快照',data.evidence,'此项目没有证据快照。',3);
    group('snapshots','保存的 K 线快照',data.snapshots,'此市场没有保存 K 线快照。',4);
    group('charts','静态图表（来自对应保存快照）',data.snapshots,'此市场没有可选的保存快照。',4);
    group('reportLinks','复盘报告的固定引用（选 0 或 2–6 项）',data.reportLinks,'此项目没有报告可用引用。',6);
    exp.hidden=false;
    await showInbox();
  }
  async function loadProjects(){
    project.replaceChildren(option('','请选择项目'));
    choice.replaceChildren();current=null;exp.hidden=true;inbox.hidden=true;
    const rows=await api('/api/research/projects?market='+encodeURIComponent(market.value));
    for(const p of rows)project.append(option(p.id,p.title));
    if(!rows.length)return '该市场还没有研究项目。';
  }
  function conflictLabel(value){
    if(value==='project-version-changed')return '在线项目已修订，批注将保留原项目版本';
    const [entry,kind]=String(value).split(':');return entry+(kind==='changed'?' 的固定来源已变化':' 的固定来源当前不可核验');
  }
  function renderPreview(){
    const {preview,value}=pending;
    const title=node('h3','导入预览'), label=node('p','新批注 '+preview.fresh+' 条 · 重复 '+preview.duplicates+' 条 · 原项目版本 '+value.manifest.project.version+' · 当前版本 '+preview.projectVersion);
    const list=node('ol');
    for(const note of value.annotations)list.append(node('li',note.entryId+'：'+note.text));
    const finish=node('button',preview.conflicts.length?'确认冲突并追加':'确认追加批注','primary');
    finish.type='button';finish.disabled=!preview.fresh;
    const reset=node('button','取消预览');reset.type='button';reset.addEventListener('click',()=>{clearPreview();mark('已取消，未导入。');});
    finish.addEventListener('click',handle(async()=>{
      if(!confirm(preview.conflicts.length?'确认按原版本保存批注，保留当前项目内容？':'确认追加已预览的批注？'))return '已取消，尚未导入。';
      const requestId=pending.requestId||crypto.randomUUID();pending.requestId=requestId;
      let result;
      try{result=await api('/import/confirm',{file:value,expiresAt:preview.expiresAt,previewToken:preview.previewToken,
        acknowledge:true,acceptConflicts:preview.conflicts.length>0},{'If-Match':String(preview.expectedRevision),'Idempotency-Key':requestId});}
      catch(error){if(error.status===409){clearPreview();throw Error('在线记录已变化，请重新预览。');}throw error;}
      clearPreview();importForm.reset();if(project.value===value.manifest.project.id)await showInbox();
      return '已追加 '+result.added+' 条批注，原项目保持不变。';
    }));
    proofPanel.replaceChildren(title,label,list);
    if(preview.conflicts.length){
      const items=node('ul');for(const item of preview.conflicts)items.append(node('li',conflictLabel(item)));proofPanel.append(node('h3','需要确认的冲突'),items);
    }
    const actions=node('div',undefined,'row');actions.append(finish,reset);proofPanel.append(actions);proofPanel.hidden=false;
  }
  market.addEventListener('change',handle(loadProjects));
  project.addEventListener('change',handle(showChoices));
  get('notes-file').addEventListener('change',clearPreview);
  get('save-reader').addEventListener('click',handle(async()=>{
    const result=await fetch(root+'/reader',{cache:'no-store'});
    if(!result.ok)throw Error('阅读器下载失败');
    file(await result.blob(),'MoneyMoney-离线研究阅读器.html');return '已下载离线阅读器。';
  }));
  exp.addEventListener('submit',handle(async()=>{
    if(!current||current.id!==project.value||current.market!==market.value)throw Error('请选择当前项目');
    const getIds=name=>[...choice.querySelectorAll('input[name="'+name+'"]:checked')].map(n=>n.value);
    const selection={evidence:getIds('evidence'),snapshots:getIds('snapshots'),charts:getIds('charts'),reportLinks:getIds('reportLinks')};
    const pass=get('pack-password').value;get('pack-password').value='';
    const size=new TextEncoder().encode(pass).length;if(size<12||size>256)throw Error('口令须为 12–256 个 UTF-8 字节');
    const input=await api('/prepare',{market:current.market,projectId:current.id,projectVersion:current.version,selection});
    const sealed=await codec.encrypt('research',input,pass);
    file(new Blob([sealed],{type:'application/octet-stream'}),'research-workpack-'+input.manifest.id+'.mmworkpack');
    return '已下载加密工作包。';
  }));
  importForm.addEventListener('submit',handle(async()=>{
    clearPreview();const selected=get('notes-file').files[0], secret=get('notes-password').value;get('notes-password').value='';
    if(!selected||selected.size>Math.ceil((codec.maxAnnotationBytes+16)/3)*4+512)throw Error('批注文件大小超过上限');
    const value=await codec.decrypt('annotations',await selected.text(),secret);
    const preview=await api('/import/preview',{file:value});
    pending={value,preview};
    renderPreview();return '已预览，尚未保存。';
  }));
  async function start(){
    const session=await api('/api/auth/status');
    if(!session.loggedIn||session.role!=='admin'){location.href='/login?next=%2Fresearch-offline-workpack';return;}
    if(!crypto.subtle)throw Error('此环境不支持安全加密，请使用 HTTPS 或本机地址');
    csrf=session.csrfToken;ui.hidden=false;mark(await loadProjects());
  }
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  start().catch(error=>mark(error.message,true));
})();
