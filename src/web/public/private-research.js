(() => {
  'use strict';
  const admin=location.pathname.replace(/\/$/,'').toLowerCase()==='/research-collaboration-admin';
  const base=admin?'/api/research/collaboration':'/api/private-research';
  const host=document.querySelector('#space'), status=document.querySelector('#status');
  const roleNames={view:'查看',comment:'评论',edit:'编辑'}, markets={stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场'};
  let csrf='', selected='', market='stocks', query='', busy=false, account=null, adminAccounts=[], projectList=[], current=null;
  const theme=document.querySelector('#theme');
  try{const saved=localStorage.getItem('mm-private-research-theme')||localStorage.getItem('mm_theme');if(['light','dark','money'].includes(saved))theme.value=saved;}catch{}
  function applyTheme(){document.documentElement.dataset.theme=theme.value;try{localStorage.setItem('mm-private-research-theme',theme.value);}catch{}}
  applyTheme();theme.addEventListener('change',applyTheme);
  if(admin)document.querySelector('#title').textContent='研究协作管理';
  function el(tag,value='',className=''){
    const node=document.createElement(tag);if(className)node.className=className;if(value)node.textContent=value;return node;
  }
  function notice(message='',error=false){status.textContent=message;status.dataset.error=String(error);}
  function link(label,url){const a=el('a',label);a.href=url;return a;}
  function button(label,primary=false,type='button'){const b=el('button',label,primary?'primary':'');b.type=type;return b;}
  let labelCount=0;
  function control(label,input){const wrap=el('label'), title=el('span',label);title.id='private-label-'+(++labelCount);input.setAttribute('aria-labelledby',title.id);wrap.append(title,input);return wrap;}
  function input(type='text',limit=200){const node=el('input');node.type=type;node.maxLength=limit;return node;}
  function select(choices,initial=''){
    const node=el('select');for(const [value,label] of choices){const o=el('option',label);o.value=value;node.append(o);}
    if(initial)node.value=initial;return node;
  }
  function card(title){const node=el('section','','stack card');node.append(el('h2',title));return node;}
  async function api(path,body,headers={}){
    const writeToken=admin?(/(?:^|;\s*)mm_csrf=([A-Za-z0-9_-]+)(?=;|$)/.exec(document.cookie)?.[1]||csrf):csrf;
    const write=body!==undefined,r=await fetch(path.startsWith('/api/')?path:base+path,{
      method:write?'POST':'GET',credentials:'same-origin',cache:'no-store',
      ...(write?{headers:{'Content-Type':'application/json',...(writeToken?{[admin?'X-CSRF-Token':'X-MM-Research-CSRF']:writeToken}:{}),...headers},body:JSON.stringify(body)}:{})
    });
    const data=await r.json();
    if(!r.ok||data.success!==true){const error=new Error(data.reason||data.error||'请求未成功');error.status=r.status;throw error;}
    return data.data;
  }
  function doWork(work){
    return async event=>{
      event?.preventDefault();if(busy)return;busy=true;
      const disabled=[...host.querySelectorAll('button,input,select,textarea')].filter(node=>!node.disabled);
      for(const node of disabled)node.disabled=true;
      host.setAttribute('aria-busy','true');notice('处理中…');
      try{const message=await work();notice(message||'');}
      catch(error){
        if(!admin&&account&&error.status===401){account=null;csrf='';selected='';current=null;projectList=[];renderLogin();}
        else if(!admin&&current&&error.status===404){current=null;selected='';projectList=[];render();}
        notice(error?.message||'请求未成功',true);
      }finally{for(const node of disabled)node.disabled=false;host.removeAttribute('aria-busy');busy=false;}
    };
  }
  function requestKey(){
    const bytes=crypto.getRandomValues(new Uint8Array(16));return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
  }
  function commandPreview(prefix,makeCommand,after,ask,secret=()=>undefined){
    let pending;
    return doWork(async()=>{
      const command=makeCommand(), key=JSON.stringify(command);
      if(!pending||pending.key!==key){
        const preview=await api(prefix+'/preview',{command});
        if(!window.confirm(ask(preview.summary)))return '已取消，未保存。';
        pending={key,preview,requestId:requestKey()};
      }
      const {preview,requestId}=pending;
      try{
        const password=secret();
        await api(prefix+'/confirm',{command,acknowledge:true,expiresAt:preview.expiresAt,previewToken:preview.previewToken,...(password===undefined?{}:{password})},
          {'If-Match':String(preview.expectedRevision),'Idempotency-Key':requestId});
      }catch(error){if(error.status&&error.status<500)pending=null;throw error;}
      pending=null;
      await after();
      return '已保存。';
    });
  }
  async function reload(refresh=true){
    if(admin)adminAccounts=(await api('/accounts')).accounts;
    const params=new URLSearchParams(admin?{market,q:query}:{q:query});
    projectList=await api('/projects?'+params);
    if(refresh&&selected){
      try{current=await api('/projects/'+encodeURIComponent(selected));}
      catch(error){if(error.status!==404)throw error;selected='';current=null;}
    }
    render();
  }
  function renderLogin(){
    const section=card('协作账号登录'), form=el('form','','stack');
    section.classList.add('login');
    const user=input('text',40), password=input('password',256), submit=button('登录',true,'submit');
    user.required=password.required=true;user.autocomplete='username';password.autocomplete='current-password';
    form.append(control('协作用户名',user),control('口令',password),submit);
    form.addEventListener('submit',doWork(async()=>{
      const secret=password.value;password.value='';
      const session=await api('/login',{username:user.value,password:secret},{'X-MM-Research-Login':'1'});
      account=session.account;csrf=session.csrfToken;await reload();return '已登录。';
    }));
    section.append(el('p','使用管理员开通的协作账号，仅可访问明确授权的项目。','muted'),form,link('返回管理员登录','/login'));
    host.replaceChildren(section);
  }
  function accountPanel(){
    const section=card('协作账号'), list=el('ul');
    if(!adminAccounts.length)section.append(el('p','尚未创建协作账号。','muted'));
    for(const row of adminAccounts){
      const item=el('li','','row'), action=button(row.enabled?'停用':'启用');
      action.addEventListener('click',commandPreview('/accounts',()=>({kind:'state',id:row.id,enabled:!row.enabled}),reload,
        summary=>(summary.enabled?'启用':'停用')+'账号 '+summary.username+'？'+(summary.enabled?'':'现有会话会立即失效。')));
      item.append(el('span',row.username+(row.enabled?' · 已启用':' · 已停用')),action);list.append(item);
    }
    section.append(list);
    const form=el('form','','stack divider'), name=input('text',40), password=input('password',256);
    name.required=password.required=true;name.minLength=3;password.minLength=12;password.autocomplete='new-password';
    form.append(control('新账号名称',name),control('初始口令（至少 12 字节）',password),button('预览创建',true,'submit'));
    form.addEventListener('submit',commandPreview('/accounts',()=>({kind:'create',username:name.value}),reload,
      summary=>'创建协作账号 '+summary.username+'？新账号初始没有项目权限。',()=>password.value));
    section.append(form);return section;
  }
  function readFields(p){
    const fields=el('dl','','stack');
    for(const [key,label] of [['question','研究问题'],['hypothesis','假设'],['counterEvidence','反证'],['acceptance','验收条件']]){
      const group=el('div');group.append(el('dt',label),el('dd',p[key]));fields.append(group);
    }
    return fields;
  }
  function grantForm(p){
    const form=el('form','','stack divider');
    form.append(el('h3','项目授权'));
    if(!adminAccounts.length){form.append(el('p','先创建协作账号，再为项目授权。','muted'));return form;}
    const choose=select([['','请选择账号'],...adminAccounts.map(a=>[a.id,a.username+(a.enabled?'':'（已停用）')])]);
    const level=select([['view','查看'],['comment','评论'],['edit','编辑假设'],['revoke','撤销权限']]);
    const refs=el('fieldset','','stack'), rows=el('div','','stack');
    refs.append(el('legend','可共享的固定引用'),rows);
    const checks=p.references.map(ref=>{
      const box=input('checkbox'), label=el('label','','row ref');
      label.append(box,el('span',ref.kind+' · '+ref.id+' · '+ref.hash));rows.append(label);
      return {box,ref};
    });
    if(!checks.length)rows.append(el('p','项目没有固定引用。','muted'));
    const submit=button('预览授权',true,'submit');submit.disabled=true;
    choose.addEventListener('change',()=>{
      const g=p.grants.find(row=>row.accountId===choose.value);level.value=g?.level||'view';refs.disabled=false;
      for(const {box,ref} of checks)box.checked=!!g?.references.some(r=>r.linkId===ref.linkId&&r.contentHash===ref.hash);
      submit.disabled=!choose.value;
    });
    level.addEventListener('change',()=>{refs.disabled=level.value==='revoke';});
    const summary=el('ul');
    for(const grant of p.grants)summary.append(el('li',(adminAccounts.find(a=>a.id===grant.accountId)?.username||'未知账号')+' · '+roleNames[grant.level]+' · 固定引用 '+grant.references.length+' 项'));
    if(!p.grants.length)summary.append(el('li','尚未向任何协作账号授权'));
    form.append(summary,control('协作账号',choose),control('权限级别',level),refs,submit);
    form.addEventListener('submit',commandPreview('/grants',()=>({kind:'grant',projectId:p.id,accountId:choose.value,
      level:level.value==='revoke'?null:level.value,references:level.value==='revoke'?[]:checks.filter(x=>x.box.checked).map(({ref})=>({linkId:ref.linkId,contentHash:ref.hash}))}),
      reload,summary=>'项目「'+summary.projectTitle+'」：'+(summary.level?'授予'+roleNames[summary.level]+'权限，共享 '+summary.referenceCount+' 份固定引用':'撤销该账号的访问权限')+'。确定继续？'));
    return form;
  }
  function memberForms(p,section){
    if(p.level==='edit'){
      const form=el('form','','stack divider'), area=el('textarea');area.value=p.hypothesis;area.maxLength=4000;area.rows=4;area.required=true;
      form.append(control('编辑假设',area),button('预览修订',true,'submit'));
      form.addEventListener('submit',commandPreview('',()=>({kind:'edit',projectId:p.id,projectVersion:p.version,hypothesis:area.value}),reload,
        summary=>'保存项目「'+summary.projectTitle+'」的新假设？原内容将保留在修订记录中。'));
      section.append(form);
    }
    if(p.level==='edit'||p.level==='comment'){
      const form=el('form','','stack divider'), area=el('textarea');area.maxLength=2000;area.rows=3;area.required=true;
      form.append(control('新增评论',area),button('预览评论',true,'submit'));
      form.addEventListener('submit',commandPreview('',()=>({kind:'comment',projectId:p.id,text:area.value}),reload,
        summary=>'向项目「'+summary.projectTitle+'」追加这条评论？'));
      section.append(form);
    }
  }
  function downloadControl(p,format){
    const trigger=button('下载 '+format.toUpperCase());
    trigger.addEventListener('click',doWork(async()=>{
      const response=await fetch(base+'/projects/'+encodeURIComponent(p.id)+'/export?format='+format,{cache:'no-store',mode:'same-origin'});
      if(!response.ok){
        const problem=await response.json();const error=new Error(problem.reason||'无法下载此报告');error.status=response.status;throw error;
      }
      const href=URL.createObjectURL(await response.blob()), download=el('a');
      download.href=href;download.download='private-research-'+p.id+'.'+format;download.hidden=true;
      document.body.append(download);download.click();download.remove();
      setTimeout(()=>URL.revokeObjectURL(href),1000);
      return '报告已下载。';
    }));
    return trigger;
  }
  function detail(){
    const section=card(current?.title||'项目详情');if(!current){section.append(el('p','选择项目后查看。','muted'));return section;}
    const p=current;
    section.append(el('p',(markets[p.market]||p.market)+' · 版本 '+p.version+(admin?'':' · '+roleNames[p.level]),'muted'),readFields(p));
    if(admin)section.append(grantForm(p));
    else{
      const list=el('ul');
      for(const ref of p.references)list.append(el('li',ref.kind+' · '+ref.id+' · '+ref.hash));
      section.append(el('h3','已共享的固定引用'),p.references.length?list:el('p','该项目没有共享引用。','muted'));
      const exports=el('div','','row');
      for(const format of ['html','json'])exports.append(downloadControl(p,format));
      section.append(exports);
    }
    const notes=el('div','','stack divider');notes.append(el('h3','项目评论'));
    if(!p.comments.length)notes.append(el('p','尚无评论。','muted'));
    for(const comment of p.comments){const n=el('div','','stack card');n.append(el('small',comment.at+' · '+(admin?(adminAccounts.find(a=>a.id===comment.actor)?.username||'管理员'):'协作成员')),el('p',comment.text));notes.append(n);}
    section.append(notes);if(!admin)memberForms(p,section);return section;
  }
  function render(){
    const header=el('div','','card row'), grid=el('div','','grid'), sidebar=el('div','','stack');
    if(admin){header.append(link('返回 MoneyMoney','/'),link('协作登录页','/private-research'));sidebar.append(accountPanel());}
    else{
      const exit=button('退出协作');
      exit.addEventListener('click',doWork(async()=>{await api('/logout',{});account=null;csrf='';current=null;projectList=[];selected='';query='';renderLogin();return '已退出协作。';}));
      header.append(el('span',account?.username||''),exit);
    }
    const picker=card(admin?'项目列表':'已授权项目'), form=el('form','','stack'), criteria=input();criteria.value=query;
    if(admin){
      const marketSelect=select(Object.entries(markets),market);
      marketSelect.addEventListener('change',doWork(async()=>{market=marketSelect.value;selected='';current=null;query='';await reload();}));
      form.append(control('市场',marketSelect));
    }
    form.append(control('搜索项目',criteria),button('搜索',false,'submit'));
    form.addEventListener('submit',doWork(async()=>{query=criteria.value;await reload();}));picker.append(form);
    if(!projectList.length)picker.append(el('p','没有可显示的项目。','muted'));
    const list=el('ul','','stack');
    for(const p of projectList){
      const target=button(p.title,p.id===selected),item=el('li');target.setAttribute('aria-pressed',String(p.id===selected));
      target.addEventListener('click',doWork(async()=>{selected=p.id;current=await api('/projects/'+encodeURIComponent(p.id));render();document.querySelector('#project-heading')?.focus();}));
      item.append(target);list.append(item);
    }
    picker.append(list);sidebar.append(picker);
    const main=detail(), heading=main.querySelector('h2');heading.id='project-heading';heading.tabIndex=-1;
    grid.append(sidebar,main);host.replaceChildren(header,grid);host.classList.add('stack');
  }
  async function start(){
    if(admin){
      const session=await api('/api/auth/status');if(!session.loggedIn||session.role!=='admin'){location.href='/login?next=%2Fresearch-collaboration-admin';return;}
      csrf=session.csrfToken;
    }else{
      try{const session=await api('/session');account=session.account;csrf=session.csrfToken;}
      catch(error){if(error.status!==401)throw error;renderLogin();notice();return;}
    }
    await reload();notice();
  }
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  start().catch(error=>notice(error.message||'私人研究暂时不可用',true));
})();
