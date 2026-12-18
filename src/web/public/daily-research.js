(()=>{
 'use strict';
 const get=id=>document.getElementById(id), host=get('desk'), status=get('status'), market=get('desk-market'), project=get('desk-project'), target=get('thesis');
 const apiRoot='/api/research/desk', kindTitle={support:'成立条件',invalidate:'失效条件'};
 const statusTitle={observed:'已观察到',not_observed:'已有明确对照，未观察到',unknown:'未知',needs_review:'证据变化，需复查'};
 const summaryTitle={unknown:'尚不能判断',invalidation_observed:'已记录失效条件',conditions_observed:'当前已选条件均已人工检查'};
 const phaseTitle={planned:'计划中',past_unconfirmed:'计划时间已过，结果未确认',source_reported:'来源已提供结果',schedule_unknown:'计划时间未知'};
 const calendarStep={verify_schedule:'核实计划时间和来源',freeze_hypothesis:'固定事件前假设及证据',
  review_simulated_exposure:'检查模拟敞口与费用口径',confirm_occurrence:'先核实是否发生及是否修订',
  compare_frozen_hypothesis:'有结果证据后对照已冻结假设',record_follow_up:'记录样本覆盖与后续待办'};
 let busy=false, csrf='', selected=null, latest=null, view=null, pending=null;
 const el=(tag,text,css)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(css)n.className=css;return n;};
 const option=(value,title)=>{const n=el('option',title);n.value=value;return n;};
 const button=(title,type='button')=>{const n=el('button',title);n.type=type;return n;};
 const notice=(text='',error=false)=>{status.textContent=text;status.dataset.error=String(error);};
 let labelId=0;
 const labeled=(title,child)=>{const label=el('label'), name=el('span',title);name.id='desk-control-'+(++labelId);child.setAttribute('aria-labelledby',name.id);label.append(name,child);return label;};
 const cleanList=(host,rows,items)=>{const list=el('ul',undefined,'stack');for(const r of rows)list.append(items(r));host.append(list);};
 const theme=get('desk-theme');
 try{const value=localStorage.getItem('mm-private-research-theme');if(['light','dark','money'].includes(value))theme.value=value;}catch{}
 function tint(){document.documentElement.dataset.theme=theme.value;try{localStorage.setItem('mm-private-research-theme',theme.value);}catch{}}
 tint();theme.addEventListener('change',tint);
 async function api(url,body,headers={}){
  const write=body!==undefined, token=/(?:^|;\s*)mm_csrf=([A-Za-z0-9_-]+)(?=;|$)/.exec(document.cookie)?.[1]||csrf;
  const r=await fetch(url.startsWith('/api/')?url:apiRoot+url,{cache:'no-store',credentials:'same-origin',...(write?
   {method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token,...headers},body:JSON.stringify(body)}:{})});
  if(r.status===401){location.href='/login?next=%2Fresearch-daily';throw Error('请重新登录');}
  const result=await r.json();if(!r.ok||result.success!==true){const error=Error(result.reason||result.error||'请求未成功');error.status=r.status;throw error;}
  return result.data;
 }
 function work(job){
  return async event=>{
   event?.preventDefault();if(busy)return;
   busy=true;notice('处理中…');host.setAttribute('aria-busy','true');
   const enabled=[...host.querySelectorAll('button,input,select,textarea')].filter(node=>!node.disabled);enabled.forEach(node=>node.disabled=true);
   try{notice(await job()||'');}catch(error){notice(error.message||'研究工作台暂时不可用',true);}
   finally{enabled.forEach(node=>node.disabled=false);host.removeAttribute('aria-busy');busy=false;}
  };
 }
 const scopeQuery=()=>new URLSearchParams({market:market.value});
 const rootUrl=(kind,instrument)=>'/?'+new URLSearchParams({market:market.value,workspace:kind,...(instrument?{instrument}:{})});
 const quick=get('desk-quick'),full=get('desk-full'),quickToggle=get('desk-quick-toggle'),quickFilter=get('desk-quick-filter');
 const quickResults=get('desk-quick-results'),quickKey='mm-daily-quick-return-v1';
 const brief=window.installDeskBrief({api,el,button,option,rootUrl,market,get});
 let quickMode=false,quickData=null;
 const filters=['all','moves','events','reviews'];
 function restoreQuickTarget(){
  try{
   const saved=JSON.parse(sessionStorage.getItem(quickKey)||'null');
   if(!saved||!quickMode||saved.market!==market.value||saved.filter!==quickFilter.value)return;
   sessionStorage.removeItem(quickKey);
   requestAnimationFrame(()=>{const anchor=[...quickResults.querySelectorAll('[data-quick-focus]')].find(node=>node.dataset.quickFocus===saved.focus);
    (anchor||quickFilter).focus({preventScroll:true});if(Number.isFinite(saved.scroll))window.scrollTo({top:Math.max(0,saved.scroll),behavior:'instant'});});
  }catch{}
 }
 function quickLink(title,url,id){
  const link=el('a',title);link.href=url;link.dataset.quickFocus=id;
  link.addEventListener('click',event=>{
   if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   try{sessionStorage.setItem(quickKey,JSON.stringify({market:market.value,filter:quickFilter.value,focus:id,scroll:Math.max(0,scrollY||0)}));}catch{}
  });
  return link;
 }
 function updateQuickUrl(){
  const url=new URL(location.href);url.searchParams.set('market',market.value);
  if(quickMode){url.searchParams.set('mode','quick');url.searchParams.set('filter',quickFilter.value);}
  else{url.searchParams.delete('mode');url.searchParams.delete('filter');}
  history.replaceState(history.state,'',url);
 }
 function renderQuick(){
  if(!quickMode||!quickData)return;
  const {moves,events,desk}=quickData,filter=quickFilter.value,blocks=[];
  if(filter==='all'||filter==='moves'){
   const block=el('section',undefined,'card stack');block.append(el('h2','自选异动'),el('p',moves.reason,'muted'));
   if(moves.count!==null)block.append(el('small','可核对 '+moves.covered+' / '+moves.count+' · 阈值 '+moves.thresholdPct+'%'));
   const active=moves.rows.filter(row=>row.status==='move'),unknown=moves.rows.filter(row=>row.status==='unknown'||row.status==='stale');
   if(!active.length)block.append(el('p',moves.status==='available'?'核验样本内没有达到阈值的异动。':'目前没有足够证据判断全部自选异动。','muted'));
   cleanList(block,active.concat(unknown),row=>{
    const li=el('li',undefined,'stack'),ref=row.reference;
    li.append(el('strong',row.instrument+' · '+(row.status==='move'?(row.movePct>=0?'+':'')+row.movePct.toFixed(2)+'%':row.status==='stale'?'快照较旧':'未知')),el('small',row.reason));
    if(ref)li.append(el('small',ref.source+' · '+ref.from.slice(0,10)+' → '+ref.to.slice(0,10)+' · '+ref.currency+' · '+ref.adjustment));
    const links=el('div',undefined,'row');
    if(['stocks','crypto'].includes(market.value))links.append(quickLink('打开标的图表',rootUrl(market.value==='stocks'?'stock-quotes':'crypto-quotes',row.instrument),'chart:'+row.instrument));
    if(ref)links.append(quickLink('查看固定证据','/api/research/evidence-governance/proof?'+new URLSearchParams({market:market.value,instrument:row.instrument,timeframe:'1d',snapshotId:ref.id}),'evidence:'+row.instrument));
    li.append(links);return li;
   });
   blocks.push(block);
  }
  if(filter==='all'||filter==='events'){
   const block=el('section',undefined,'card stack');block.append(el('h2','临近自选事件'));
   const now=Date.parse(desk.asOf),soon=(events?.rows||[]).filter(row=>row.phase==='planned'&&row.watchlist&&Date.parse(row.scheduledAt)<=now+7*86400000)
    .sort((a,b)=>Date.parse(a.scheduledAt)-Date.parse(b.scheduledAt)).slice(0,8);
   if(!events?.calendar)block.append(el('p','当前市场没有可核验的近期保存日历；事件保持未知。','muted'));
   else if(!soon.length)block.append(el('p','已保存日历的可读范围内没有符合条件的自选事件。','muted'));
   cleanList(block,soon,row=>{
    const li=el('li',undefined,'stack');li.append(el('strong',row.title),el('small',responseDate(row.scheduledAt)+' · '+(row.source||'来源未知')),
     quickLink('打开标的图表',rootUrl('stock-quotes','stock:us:'+row.symbol),'event:'+row.id));return li;
   });
   blocks.push(block);
  }
  if(filter==='all'||filter==='reviews'){
   const block=el('section',undefined,'card stack');block.append(el('h2','待复查论点'));
   const source=desk.thesisReviews,rows=source?.rows??[];
   if(!source||source.status==='partial'||source.status==='unavailable')block.append(el('p',source?.reason||'论点复查证据暂不可读取。','muted'));
   else if(!rows.length)block.append(el('p','已读取的项目中没有发现证据变化的论点。','muted'));
   if(source?.count>rows.length)block.append(el('small','显示 '+rows.length+' / '+source.count+' 项'));
   cleanList(block,rows,row=>{
    const li=el('li',undefined,'stack'),open=quickLink('查看固定论点','/research-daily?'+new URLSearchParams({
     market:market.value,project:row.id,thesis:String(row.thesis.version)}),'thesis:'+row.id);
    li.append(el('strong',row.title),el('small','论点 v'+row.thesis.version+' · '+row.thesis.affected+' 项条件需复查'),open);return li;
   });
   block.append(quickLink('打开复查队列',rootUrl('action-center'),'reviews'),quickLink('打开决策日记',rootUrl('decision-intelligence')+'#decision-journal-list','journal'));
   blocks.push(block);
  }
  quickResults.replaceChildren(...blocks);
 }
 function setQuick(on){
  brief.clear();get('desk-brief').hidden=on;
  quickMode=on;quick.hidden=!on;full.hidden=on;quickToggle.setAttribute('aria-pressed',String(on));quickToggle.textContent=on?'返回完整研究':'快速研究';
  updateQuickUrl();
 }
 async function loadQuick(){
  const scope=market.value,params=scopeQuery();
  quickData=null;quickResults.replaceChildren();get('desk-day').textContent='';
  const [desk,moves,events]=await Promise.all([api('/daily?'+params+'&quick=1'),api('/quick?'+params)
   .catch(()=>({count:null,covered:0,rows:[],status:'unavailable',reason:'保存的自选异动暂不可读取。'})),
   scope==='stocks'?api('/calendar-review').catch(()=>null):null]);
  if(!quickMode||market.value!==scope||desk.market!==scope||moves.market&&moves.market!==scope)return;
  get('desk-day').textContent=desk.day+' · 上海时间';
  quickData={desk,moves,events};renderQuick();
 }
 function section(title,source,empty){
  const block=el('section',undefined,'card stack');block.append(el('h2',title));
  if(source.status==='unavailable'||source.status==='partial')block.append(el('p',source.reason||'当前覆盖不可核验。','muted'));
  if(source.status==='empty')block.append(el('p',empty,'muted'));
  if(typeof source.count==='number'&&source.count>source.rows.length)block.append(el('small','显示 '+source.rows.length+' / '+source.count+' 项'));
  return block;
 }
 function renderDesk(data){
  get('desk-day').textContent=data.day+' · 上海时间';
  const notes=el('p',data.coverage,'muted');
  const projects=section('今日项目与待复查',data.projects,'没有今日更新或待复查项目。');
  cleanList(projects,data.projects.rows,p=>{
   const li=el('li',undefined,'stack'), open=button(p.title);
   open.addEventListener('click',work(async()=>{project.value=p.id;await loadThesis();target.querySelector('h3')?.focus();}));
   li.append(open,el('small','项目 v'+p.version+' · 待复查 '+p.openReviews+(p.thesis?' · 论点 v'+p.thesis.version+' · '+(summaryTitle[p.thesis.summary]||'未知'):' · '+(p.thesisState==='unavailable'?'论点不可读取':'未保存论点'))));
   return li;
  });
  const events=section('今日保存的事件研究',data.events,'今天没有保存的事件研究。');
  cleanList(events,data.events.rows,e=>{const li=el('li',e.title);li.append(el('small',' · '+e.instrument+' · 事件后样本 '+(e.postEventSampleSize??'未知')));return li;});
  const reviews=section('未完成复查',data.reviews,'当前范围没有待复查记录。');
  cleanList(reviews,data.reviews.rows,r=>{const li=el('li',r.title);if(r.invalidReason)li.append(el('small',' · '+r.invalidReason));return li;});
  const all=el('a','打开行动中心');all.href=rootUrl('action-center');reviews.append(all);
  get('desk-summary').replaceChildren(notes,projects,events,reviews);
 }
 function picks(refs,checked=[]){
  const block=el('fieldset',undefined,'stack'), choices=el('div',undefined,'stack pack-options');
  block.append(el('legend','固定证据'),choices);
  for(const ref of refs){
   const label=el('label',undefined,'row ref'), input=el('input');input.type='checkbox';input.value=ref.linkId;
   input.checked=checked.includes(ref.linkId);
   label.append(input,el('span',ref.kind+' · '+ref.id+' · '+ref.hash.slice(0,12)));choices.append(label);
  }
  if(!refs.length)choices.append(el('p','没有可选的固定证据；复核状态保持未知。','muted'));
  return {block,ids:()=>[...choices.querySelectorAll('input:checked')].map(node=>node.value)};
 }
 const available=()=>selected.links.filter(link=>link.market===selected.market&&link.kind!=='project-conclusion');
 function commit(read){
  return work(async()=>{
   const command=read(), key=JSON.stringify(command);
   if(!pending||pending.key!==key){
    const proof=await api('/theses/preview',{command});
    if(!confirm('向「'+proof.projectTitle+'」'+(command.kind==='revise'?'追加论点版本':'追加条件复核')+'？旧记录将保留。'))return '已取消，未保存。';
    pending={proof,key,requestId:crypto.randomUUID()};
   }
   const {proof,requestId}=pending;
   try{await api('/theses/confirm',{command,acknowledge:true,expiresAt:proof.expiresAt,previewToken:proof.previewToken},
    {'If-Match':String(proof.expectedRevision),'Idempotency-Key':requestId});}
   catch(error){if(error.status&&error.status<500)pending=null;throw error;}
   pending=null;await loadThesis(command.kind==='review'?command.thesisVersion:undefined);
   await refreshDaily();return '已追加保存。';
  });
 }
 function reviewer(condition){
  const details=el('details');details.append(el('summary','追加人工复核'));
  const form=el('form',undefined,'stack'), verdict=el('select'), note=el('textarea');note.required=true;note.maxLength=1600;note.rows=3;
  verdict.append(...['unknown','observed','not_observed'].map(kind=>option(kind,statusTitle[kind])));
  const chosen=picks(available().filter(ref=>condition.links.some(link=>link.linkId===ref.linkId&&link.contentHash===ref.hash)),condition.assessment?.linkIds||[]);
  form.append(labeled('人工判断',verdict),labeled('检查说明',note),chosen.block,button('预览复核','submit'));
  form.addEventListener('submit',commit(()=>({kind:'review',market:market.value,projectId:selected.id,thesisVersion:view.thesis.version,conditionId:condition.id,
   verdict:verdict.value,note:note.value,linkIds:chosen.ids()})));
  details.append(form);return details;
 }
 function editor(){
  const details=el('details');details.append(el('summary','新增或修订论点'));
  const form=el('form',undefined,'stack'), body=el('textarea');body.required=true;body.maxLength=2500;body.rows=3;
  body.value=latest.thesis?.statement||'';
  const fields=el('div',undefined,'stack'), rows=[];
  function add(kind,description='',ids=[]){
   if(rows.length>=20)return;
   const group=el('section',undefined,'stack card'), kindSelect=el('select'), idea=el('textarea'), chosen=picks(available(),ids);
   kindSelect.append(option('support','成立条件'),option('invalidate','失效条件'));kindSelect.value=kind;
   idea.required=true;idea.maxLength=1000;idea.rows=2;idea.value=description;
   const remove=button('移除此条件');remove.addEventListener('click',()=>{if(rows.length<=2){notice('至少保留一项成立和一项失效条件。',true);return;}rows.splice(rows.findIndex(row=>row.group===group),1);group.remove();});
   group.append(labeled('条件类型',kindSelect),labeled('条件说明',idea),chosen.block,remove);
   fields.append(group);rows.push({group,kind:kindSelect,idea,chosen});
  }
  if(latest.thesis?.conditions.length)for(const condition of latest.thesis.conditions)add(condition.kind,condition.description,condition.links.map(ref=>ref.linkId));
  else{add('support');add('invalidate');}
  const more=button('增加条件');more.addEventListener('click',()=>add('support'));
  form.append(labeled('论点正文',body),fields,more,button('预览论点版本','submit'));
  form.addEventListener('submit',commit(()=>({kind:'revise',market:market.value,projectId:selected.id,projectVersion:selected.version,baseVersion:latest.thesis?.version||0,
   thesis:body.value,conditions:rows.map(row=>({kind:row.kind.value,description:row.idea.value,linkIds:row.chosen.ids()}))})));
  details.append(form);return details;
 }
 function renderThesis(){
  if(!selected||!view){target.replaceChildren(el('p','请选择研究项目。','muted'));return;}
  const title=el('h3',selected.title);title.tabIndex=-1;
  target.replaceChildren(title);
  if(!view.thesis)target.append(el('p','尚未保存论点。','muted'));
  else{
   const version=el('select');
   version.append(...view.versions.slice().reverse().map(item=>option(String(item.version),'论点 v'+item.version+' · '+item.at)));
   version.value=String(view.thesis.version);version.addEventListener('change',work(()=>loadThesis(Number(version.value))));
   target.append(labeled('论点历史',version),el('p',view.thesis.statement),el('small',summaryTitle[view.summary]||'未知'));
   if(view.projectVersionChanged)target.append(el('p','项目版本后续已变化，此处仍显示原论点。','muted'));
   for(const condition of view.conditions){
    const block=el('article',undefined,'card stack');
    block.append(el('h3',kindTitle[condition.kind]+' · '+(statusTitle[condition.status]||'未知')),el('p',condition.description),el('small','固定引用 '+condition.links.length+' 项'));
    if(condition.assessment)block.append(el('small','上次人工复核 · '+condition.assessment.at+' · '+statusTitle[condition.assessment.verdict]),el('p',condition.assessment.note));
    for(const linkId of condition.affectedLinkIds){
     const linked=selected.links.find(row=>row.linkId===linkId);
     block.append(el('p','固定引用需要复查：'+(linked?.id||linkId),'muted'));
    }
    block.append(reviewer(condition));target.append(block);
   }
  }
  target.append(editor());
 }
 async function loadThesis(version){
  selected=null;latest=null;view=null;target.replaceChildren();if(!project.value){renderThesis();return;}
  const id=project.value, query=scopeQuery();
  [selected,latest]=await Promise.all([api('/api/research/projects/'+encodeURIComponent(id)+'?'+query),api('/theses/'+encodeURIComponent(id)+'?'+query)]);
  view=!version||version===latest.thesis?.version?latest:await api('/theses/'+encodeURIComponent(id)+'?'+new URLSearchParams({market:market.value,version:String(version)}));renderThesis();
 }
 async function refreshDaily(){
  brief.clear();
  const data=await api('/daily?'+scopeQuery());renderDesk(data);
 }
 const calendar=get('calendar'), calendarAccount=get('desk-calendar-account'), calendarRows=get('desk-calendar-rows');
 function responseDate(value){
  return value?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(value))+' 上海时间':'未知';
 }
 function renderCalendar(data){
  calendarRows.replaceChildren();
  if(!data.calendar){
   calendarRows.append(el('p','没有可用的已保存日历。这里的空白不能说明没有事件。','muted'));return;
  }
  calendarRows.append(el('p','保存窗口 '+data.calendar.startDate+' 至 '+data.calendar.endDate+'（不含末日） · 保存于 '+responseDate(data.calendar.fetchedAt),'muted'));
  if(data.watchlist.status!=='available')calendarRows.append(el('p','自选暂不可核验，相关匹配未知。','muted'));
  if(data.simulation.status==='available')calendarRows.append(el('p','模拟账本 '+data.simulation.accountId+' · v'+data.simulation.revision,'muted'));
  if(data.simulation.status==='unavailable')calendarRows.append(el('p','指定模拟账本不可核验，持仓匹配未知。','muted'));
  if(data.simulation.status==='not_selected')calendarRows.append(el('p','未指定模拟账户，仅显示自选匹配。','muted'));
  if(!data.rows.length){
   calendarRows.append(el('p',data.status==='partial'?'已读取的资料中没有匹配；缺失部分未知。':'已保存窗口内没有匹配。','muted'));return;
  }
  if(data.rows.length<data.count)calendarRows.append(el('small','显示 '+data.rows.length+' / '+data.count+' 条匹配'));
  cleanList(calendarRows,data.rows,row=>{
   const li=el('li',undefined,'stack'), checks=el('details');
   const matches=[row.watchlist?'自选':null,row.simulation?'模拟持仓':null].filter(Boolean).join('、');
   li.append(el('b',row.title+' · '+matches),el('small',(phaseTitle[row.phase]||'未知')+' · 预计 '+responseDate(row.scheduledAt)));
   li.append(el('small','来源 '+(row.source||'未知')+' · 抓取 '+responseDate(row.retrievedAt)+(row.actual===null?'':' · 来源结果 '+row.actual)));
   checks.append(el('summary','查看人工检查事项'));
   cleanList(checks,row.reviewSteps,step=>el('li',calendarStep[step]||'查看原始来源'));
   const research=el('a','打开标的研究实验室');research.href='/?'+new URLSearchParams({market:'stocks',workspace:'research-lab',instrument:'stock:us:'+row.symbol});checks.append(research);
   li.append(checks);return li;
  });
 }
 calendarAccount.addEventListener('input',()=>calendarRows.replaceChildren());
 get('desk-calendar-form').addEventListener('submit',work(async()=>{
  if(market.value!=='stocks')return;
  calendarRows.replaceChildren();
  const params=new URLSearchParams(), account=calendarAccount.value.trim();
  if(account)params.set('account',account);
  renderCalendar(await api('/calendar-review?'+params));
 }));
 async function load(){
  brief.clear();
  if(quickMode){await loadQuick();return;}
  calendar.hidden=market.value!=='stocks';
  if(calendar.hidden){calendarRows.replaceChildren();calendarAccount.value='';}
  const prior=project.value, list=await api('/api/research/projects?'+scopeQuery());
  project.replaceChildren(option('','请选择项目'),...list.map(row=>option(row.id,row.title)));
  if(list.some(row=>row.id===prior))project.value=prior;
  await Promise.all([refreshDaily(),loadThesis()]);
 }
 market.addEventListener('change',work(load));
 market.addEventListener('change',updateQuickUrl);
 quickToggle.addEventListener('click',work(async()=>{setQuick(!quickMode);await load();}));
 quickFilter.addEventListener('change',()=>{updateQuickUrl();renderQuick();});
 project.addEventListener('change',work(()=>loadThesis()));
 get('desk-refresh').addEventListener('click',work(load));
 if(location.hash==='#calendar')calendar.open=true;
 async function start(){
  const session=await api('/api/auth/status');
  if(!session.loggedIn||session.role!=='admin'){location.href='/login?next=%2Fresearch-daily';return;}
  csrf=session.csrfToken;const params=new URLSearchParams(location.search);
  if([...market.options].some(row=>row.value===params.get('market')))market.value=params.get('market');
  if(filters.includes(params.get('filter')))quickFilter.value=params.get('filter');
  if(params.get('mode')==='quick')setQuick(true);
  host.hidden=false;await load();notice();restoreQuickTarget();
  if(!quickMode&&params.get('project')&&[...project.options].some(row=>row.value===params.get('project'))){
   project.value=params.get('project');
   await loadThesis(/^\d{1,2}$/.test(params.get('thesis')||'')?Number(params.get('thesis')):undefined);
   target.querySelector('h3')?.focus();
  }
 }
 window.addEventListener('pageshow',event=>{if(event.persisted)restoreQuickTarget();});
 start().catch(error=>notice(error.message||'研究工作台暂时不可用',true));
})();
