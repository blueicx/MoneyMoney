(()=>{
 'use strict';
 const make=(tag,text)=>Object.assign(document.createElement(tag),text===undefined?{}:{textContent:text});
 const csrf=()=>document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('mm_csrf='))?.slice(8)||'';
 let dispose;
 window.MoneyLocalReportPlans={install(host,getProject,isActive){
  dispose?.();
  const project=getProject();if(!project)return;
  const panel=make('details');panel.dataset.localReportPlans='';panel.className='mm-data-assets';
  panel.innerHTML='<summary>本地定时报告</summary><p>到期用固定引用在本机保存 HTML 和 JSON。时间为上海时间；每周只在周一运行。不会发送通知。</p><button type="button" data-report-list>读取保存的计划</button><div data-report-rows></div><details data-report-editor><summary>创建或修改计划</summary><form><label>频率<select name="cadence"><option value="daily">每日</option><option value="weekly">每周一</option></select></label><label>上海时间<input name="timeOfDay" type="time" value="09:00" required></label><fieldset><legend>明确选择 2–6 项固定引用</legend><div data-report-refs></div></fieldset><button type="submit">预览计划</button><button type="button" data-report-new hidden>改为新建</button></form></details><div data-report-preview hidden></div><p role="status"></p>';
  host.append(panel);
  const form=panel.querySelector('form'),rows=panel.querySelector('[data-report-rows]'),status=panel.querySelector('[role=status]'),
   review=panel.querySelector('[data-report-preview]'),editor=panel.querySelector('[data-report-editor]'),newButton=panel.querySelector('[data-report-new]');
  const scope=()=>panel.isConnected&&window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&isActive()&&
   getProject()?.id===project.id&&getProject().version===project.version;
  let pending,controller,editing;
  const reset=()=>{
   controller?.abort();controller=undefined;pending=undefined;review.hidden=true;review.replaceChildren();status.textContent='';
  };
  dispose=()=>{reset();panel.remove();};
  const checkbox=panel.querySelector('[data-report-refs]');
  for(const ref of (project.links||[]).filter(ref=>ref.market===project.market)){
   const label=make('label'),input=make('input');input.type='checkbox';input.name='linkIds';input.value=ref.linkId;
   label.append(input,make('span',`${ref.kind} · ${ref.id} · ${ref.hash}`));checkbox.append(label);
  }
  if(!checkbox.children.length)checkbox.textContent='项目还没有同一市场的固定引用。';
  async function request(path,body,headers={}){
   if(!scope())return null;
   controller?.abort();const request=new AbortController();controller=request;
   const timeout=setTimeout(()=>request.abort('timeout'),12000);
   try{
    const response=await fetch('/api/report-schedules'+path,{signal:request.signal,cache:'no-store',credentials:'same-origin',
     ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':decodeURIComponent(csrf()),...headers},body:JSON.stringify(body)}:{})});
    const data=await response.json();
    if(!scope()||controller!==request)return null;
    if(!response.ok||data.success!==true){
     const error=Error(data.reason||data.error||'本地报告计划暂不可用');error.status=response.status;throw error;
    }
    return data.data;
   }catch(error){
    if(!scope()||controller!==request)return null;
    if(request.signal.reason==='timeout')throw Error('读取超时，可重试');
    throw error;
   }finally{clearTimeout(timeout);if(request===controller)controller=undefined;}
  }
  const reportRows=async()=>{
   reset();status.textContent='正在读取保存的计划…';
   try{
    const saved=await request('?'+new URLSearchParams({market:project.market,projectId:project.id}));if(!saved)return;
    rows.replaceChildren();
    for(const row of saved){
     const item=make('article'),title=make('strong',`${row.cadence==='weekly'?'每周一':'每日'} ${row.timeOfDay} · ${row.enabled?'已启用':'已暂停'}`);
     item.append(title,make('p',`固定引用 ${row.linkIds.length} 项 · 版本 ${row.version} · 最近生成 ${row.lastGeneratedAt||'尚未生成'}${row.failureCount?` · 当前窗口失败 ${row.failureCount} 次`:''}`));
     const edit=make('button','修改');edit.type='button';edit.onclick=()=>{
      reset();editing=row.id;newButton.hidden=false;editor.open=true;form.elements.cadence.value=row.cadence;form.elements.timeOfDay.value=row.timeOfDay;
      for(const input of checkbox.querySelectorAll('input'))input.checked=row.linkIds.includes(input.value);
      form.elements.cadence.focus();
     };
     const toggle=make('button',row.enabled?'预览暂停':'预览恢复');toggle.type='button';toggle.onclick=()=>preview({kind:'set-enabled',id:row.id,enabled:!row.enabled});
     const remove=make('button','预览移除');remove.type='button';remove.onclick=()=>preview({kind:'remove',id:row.id});
     const actions=make('div');actions.dataset.reportActions='';actions.append(edit,toggle,remove);item.append(actions);rows.append(item);
     if(row.latestArchive){
      const links=make('div');links.dataset.reportActions='';
      for(const format of ['html','json']){
       const a=make('a',`下载已核对报告 ${format.toUpperCase()}`);
       a.href='/api/report-schedules/'+encodeURIComponent(row.id)+'/archive?'+new URLSearchParams({
        market:project.market,window:row.latestArchive.window,runId:row.latestArchive.runId,format,
       });
       links.append(a);
      }
      item.append(links);
     }else if(row.lastGeneratedAt)item.append(make('small','保存输出缺少原始审计凭据，当前不能从页面下载。'));
    }
    status.textContent=saved.length?`找到 ${saved.length} 个保存的计划。`:'此项目暂无本地报告计划。';
   }catch(error){if(scope())status.textContent=error.message;}
  };
  async function preview(command){
   if(!scope())return;reset();status.textContent='正在核对固定引用和计划版本…';
   try{
    const value=await request('/preview',{market:project.market,command});if(!value)return;
    if(value.market!==project.market||value.projectId!==project.id||value.projectVersion!==project.version){
     throw Error('项目版本已变化，请刷新后重新预览');
    }
    const actions={create:'创建',update:'修改','set-enabled':value.enabled?'恢复':'暂停',remove:'移除'};
    pending={command,value,key:crypto.randomUUID()};
    const text=make('p',`${actions[command.kind]} · ${value.cadence==='weekly'?'每周一':'每日'} ${value.timeOfDay}（上海）· ${value.references.length} 项需核对的固定引用`);
    const refs=make('ul');
    for(const ref of value.references)refs.append(make('li',`${ref.kind} · ${ref.id} · ${ref.hash}`));
    const button=make('button',`确认${actions[command.kind]}`);button.type='button';button.dataset.reportConfirm='';
    review.replaceChildren(text,refs,button);review.hidden=false;status.textContent='预览已就绪。';
    button.onclick=async()=>{
     if(!pending||!scope()||button.disabled)return;
     const snapshot=pending;
     if(!window.confirm(`确认${actions[command.kind]}本地报告计划？已生成的报告会保留。`))return;
     button.disabled=true;
     try{
      const row=await request('/confirm',{market:project.market,command:snapshot.command,expiresAt:snapshot.value.expiresAt,token:snapshot.value.token,acknowledge:true},
       {'If-Match':String(snapshot.value.expectedVersion),'Idempotency-Key':snapshot.key});
      if(!row||pending!==snapshot)return;
      editing=undefined;newButton.hidden=true;form.reset();await reportRows();
     }catch(error){
      if(!scope()||pending!==snapshot)return;
      if(error.status===409||error.status===400){reset();}
      status.textContent=error.message;
     }finally{if(button.isConnected)button.disabled=false;}
    };
   }catch(error){if(scope())status.textContent=error.message;}
  }
  panel.querySelector('[data-report-list]').onclick=reportRows;
  panel.ontoggle=()=>{if(!panel.open){reset();rows.replaceChildren();}};
  newButton.onclick=()=>{reset();editing=undefined;form.reset();newButton.hidden=true;};
  form.oninput=reset;form.onchange=reset;
  form.onsubmit=event=>{
   event.preventDefault();const payload=new FormData(form),linkIds=payload.getAll('linkIds');
   if(linkIds.length<2||linkIds.length>6){reset();status.textContent='请明确选择 2–6 项固定引用。';return;}
   return preview({...(editing?{kind:'update',id:editing}:{kind:'create',projectId:project.id}),linkIds,cadence:payload.get('cadence'),timeOfDay:payload.get('timeOfDay')});
  };
 }};
})();
