(() => {
 'use strict';
 let root,controller,context='',project=null,templateWizard;
 const templateReads=new Set();
 const returns=new Map();
 const authorized=()=>window.mm_isLoggedIn===true&&window.mm_isGuest!==true;
 const scope=()=>{const shell=document.getElementById('market-workspace-shell');return {market:shell?.dataset.marketScope||'',workspace:shell?.dataset.workspace||''};};
 const active=()=>authorized()&&scope().workspace==='research-lab';
 const esc=v=>String(v??'未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const field=(name,label,max=4000)=>`<label>${label}<textarea name="${name}" required maxlength="${max}" rows="2"></textarea></label>`;
 function sync(){
  const next=scope(),key=JSON.stringify(next),changed=key!==context;
  if(changed||!active()){
   if(authorized()&&context&&root){const previous=JSON.parse(context);if(previous.workspace==='research-lab')returns.set(previous.market,{id:project?.id||null,query:root.querySelector('[name=projectSearch]').value,open:root.open,scrollY:window.scrollY});}
   if(!authorized())returns.clear();
   controller?.abort();for(const read of templateReads)read.abort();templateReads.clear();
   templateWizard?.reset();context=key;project=null;
   if(root){root.querySelector('[data-project-detail]').replaceChildren();root.querySelector('[data-project-results]').replaceChildren();root.querySelector('[data-project-monitor-status]')?.replaceChildren();root.querySelector('[data-project-status]').textContent='';root.querySelector('[data-project-create]').reset();root.querySelector('[name=projectSearch]').value='';root.open=false;}
   const saved=active()&&returns.get(next.market);
   if(saved&&root){root.open=saved.open;root.querySelector('[name=projectSearch]').value=saved.query;if(saved.id)run(async()=>{if(await openProject({market:next.market,id:saved.id},false)){requestAnimationFrame(()=>{if(context===key&&active()&&project?.id===saved.id)window.scrollTo({top:saved.scrollY,behavior:'instant'});});}});}
  }
  if(root)root.hidden=!active();
 }
 async function request(url,body){
  if(!active()||document.hidden)return null;controller?.abort();controller=new AbortController();const signal=controller.signal,key=JSON.stringify(scope());
  const token=document.cookie.split(';').map(v=>v.trim()).find(v=>v.startsWith('mm_csrf='));
  const response=await fetch(url,{signal,credentials:'same-origin',cache:'no-store',headers:{'content-type':'application/json',...(token?{'x-csrf-token':decodeURIComponent(token.slice(8))}:{})},...(body?{method:'POST',body:JSON.stringify(body)}:{})});const value=await response.json();
  if(signal.aborted||key!==JSON.stringify(scope())||!active())return null;if(!response.ok||value.success===false)throw Error(value.reason||'研究项目请求失败');return value;
 }
 async function run(work){try{await work();}catch(error){if(error.name!=='AbortError'&&active())root.querySelector('[data-project-status]').textContent=error.message;}}
 async function readTemplates(suffix){
  if(!active()||document.hidden)return null;
  const read=new AbortController(),key=context;templateReads.add(read);
  try{
   const response=await fetch('/api/research/templates'+suffix,{signal:read.signal,credentials:'same-origin',cache:'no-store'});
   const value=await response.json();
   if(read.signal.aborted||key!==context||!active())return null;
   if(!response.ok||value.success!==true)throw Error(value.reason||'研究模板暂不可读');
   return value.data;
  }finally{templateReads.delete(read);}
 }
 const templateRef=template=>template.id+'@'+template.version;
 const validTemplate=(data,market)=>data?.market===market&&/^[a-z0-9-]{1,80}$/.test(data.id)&&Number.isSafeInteger(data.version)&&data.version>0&&Array.isArray(data.checklist);
 const text=(parent,tag,value)=>{const item=document.createElement(tag);item.textContent=value;parent.append(item);return item;};
 function renderTemplateChecklist(host,template,creating){
  host.replaceChildren();
  text(host,'p',template.purpose);
  const list=text(host,'ul','');
  for(const row of template.checklist){
   text(list,'li',row.label+' · '+(row.required?(creating?'必需 · 待补':'必需 · 需核对固定引用'):'可补充'));
  }
 }
 function mountTemplateWizard(form){
  const panel=document.createElement('details');panel.dataset.projectTemplateWizard='';
  panel.innerHTML='<summary>使用研究模板（可选）</summary><button type="button" data-project-template-load>读取本市场模板</button><label>模板版本<select data-project-template-select disabled><option value="">不使用模板</option></select></label><p data-project-template-status role="status"></p><div data-project-template-checklist></div><label data-project-template-ack-label hidden><input type="checkbox" data-project-template-ack disabled>我会补齐待补证据，先创建项目草稿</label>';
  form.prepend(panel);
  const load=panel.querySelector('[data-project-template-load]'),select=panel.querySelector('[data-project-template-select]'),
   status=panel.querySelector('[data-project-template-status]'),checklist=panel.querySelector('[data-project-template-checklist]'),
   ack=panel.querySelector('[data-project-template-ack]'),ackLabel=panel.querySelector('[data-project-template-ack-label]');
  let templates=new Map(),generation=0;
  function update(){
   const selected=templates.get(select.value);
   checklist.replaceChildren();ack.checked=false;
   const hasMissing=!!selected?.checklist.some(row=>row.required);
   ackLabel.hidden=!hasMissing;ack.disabled=!hasMissing;ack.required=hasMissing;
   if(selected)renderTemplateChecklist(checklist,selected,true);
  }
  function clearSelection(){select.value='';update();}
  function reset(){
   generation++;templates=new Map();select.replaceChildren(new Option('不使用模板',''));select.disabled=true;
   clearSelection();load.disabled=false;status.textContent='';panel.open=false;
  }
  select.addEventListener('change',update);
  load.onclick=async()=>{
   if(!active())return;
   const market=scope().market,mine=++generation;load.disabled=true;status.textContent='正在读取模板…';
   try{
    const saved=await readTemplates('?'+new URLSearchParams({market}));
    if(saved===null||generation!==mine)return;
    if(!Array.isArray(saved)||saved.some(template=>!validTemplate(template,market)))throw Error('模板不属于当前市场或版本无效');
    templates=new Map(saved.map(item=>[templateRef(item),item]));
    select.replaceChildren(new Option('不使用模板',''),...saved.map(item=>new Option(item.name+' · v'+item.version,templateRef(item))));
    select.disabled=!templates.size;clearSelection();
    status.textContent=templates.size?'可选择固定版本；创建项目不会自动补齐证据。':'本市场暂无模板，可继续手动创建。';
   }catch(error){if(generation===mine&&error.name!=='AbortError')status.textContent=error.message;}
   finally{if(generation===mine)load.disabled=false;}
  };
  function confirmDraft(){
   if(ack.disabled||ack.checked)return true;
   panel.open=true;status.textContent='模板的必需证据待补。请确认先创建草稿，或选择不使用模板。';ack.focus();
   return false;
  }
  return {getSelection:()=>templates.has(select.value)?select.value:null,reset,clearSelection,confirmDraft};
 }
 function mountPinnedTemplate(host,savedProject){
  if(typeof savedProject.templateRef!=='string'||!savedProject.templateRef)return;
  const panel=document.createElement('section');panel.dataset.projectTemplatePinned='';
  text(panel,'p','固定模板 '+savedProject.templateRef+'。检查清单需核对现有证据。');
  const button=text(panel,'button','读取固定版本的检查清单');button.type='button';button.dataset.projectTemplateRead='';
  const body=text(panel,'div','');body.setAttribute('role','status');host.querySelector('h4').after(panel);
  button.onclick=async()=>{
   if(!active()||!panel.isConnected||project?.id!==savedProject.id)return;
   button.disabled=true;body.textContent='正在读取…';
   try{
    const template=await readTemplates('/'+encodeURIComponent(savedProject.templateRef));
    if(!template||!panel.isConnected)return;
    if(!validTemplate(template,savedProject.market)||templateRef(template)!==savedProject.templateRef)throw Error('固定模板版本不可核验');
    renderTemplateChecklist(body,template,false);
   }catch(error){if(panel.isConnected&&error.name!=='AbortError')body.textContent='无法读取固定版本。'+error.message;}
   finally{if(panel.isConnected)button.disabled=false;}
  };
 }
 async function mutate(path,body){if(!project)return;const value=await request(`/api/research/projects/${encodeURIComponent(project.id)}/${path}`,{market:scope().market,version:project.version,...body});if(value){project=value.data;render();}}
 async function openProject(target,scroll=true){
  if(!target||!active()||target.market!==scope().market||typeof target.id!=='string'||!target.id||target.id.length>200)return false;
  const value=await request(`/api/research/projects/${encodeURIComponent(target.id)}?`+new URLSearchParams({market:target.market}));
  if(!value)return false;if(value.data?.market!==target.market||value.data?.id!==target.id)throw Error('研究项目身份与当前市场不一致');project=value.data;if(scroll)root.open=true;render();if(scroll)root.querySelector('[data-project-detail]').scrollIntoView?.({block:'nearest'});return true;
 }
 window.MoneyResearchProjects={open:openProject};
 function installStudyPicker(host){
  const picker=document.createElement('details');picker.dataset.projectStudyPicker='';picker.innerHTML='<summary>选择已有研究记录</summary><p>仅读取当前市场目录；选中后仍须点击“关联引用”。不确认、不运行实验或调用模型。</p><label>记录类型<select data-project-study-type><option value="blind">历史盲测</option><option value="psim">共享资金实验</option><option value="aif">AI事前目标</option></select></label><button type="button" data-project-study-read>读取已有记录</button><div data-project-study-results role="status"></div>';
  host.querySelector('[data-project-reference]').append(picker);
  const kind=picker.querySelector('[data-project-study-type]'),results=picker.querySelector('[data-project-study-results]'),sources={blind:'/api/research/blind-sessions',psim:'/api/research/portfolio-simulations',aif:'/api/research/ai-evaluations/forecasts'};
  kind.onchange=()=>{controller?.abort();results.replaceChildren();};
  picker.querySelector('[data-project-study-read]').onclick=()=>run(async()=>{
   if(!active()||!project||!picker.isConnected)return;const projectId=project.id,market=scope().market,type=kind.value,url=sources[type];if(!url)throw Error('研究记录类型不可核验');results.textContent='正在读取已保存目录…';
   let value;try{value=await request(url+'?'+new URLSearchParams({market,...(type==='aif'?{summary:'1'}:{})}));if(!value||project?.id!==projectId||!picker.isConnected||kind.value!==type)return;if(value.market!==market||!Array.isArray(value.data)||value.data.length>200)throw Error('研究目录市场、格式或范围不可核验');}catch(error){if(error.name!=='AbortError'&&picker.isConnected&&active()&&project?.id===projectId&&kind.value===type)results.textContent='目录读取失败：'+error.message;throw error;}results.replaceChildren();
   const seen=new Set(),rows=value.data.filter(row=>{if(!row||!new RegExp('^'+type+'_[a-f0-9]{64}$').test(row.id||'')||(row.market||row.manifest?.market)!==market||!/^[a-f0-9]{64}$/.test(row.manifestHash||'')||seen.has(row.id))return false;seen.add(row.id);return true;});
   const note=document.createElement('p');note.textContent=(rows.length?'可选择 '+rows.length+' 条':'来源成功，当前市场暂无可选择记录')+(rows.length<value.data.length?'；'+(value.data.length-rows.length)+' 条身份不可核验，已隔离':'');results.append(note);
   for(const row of rows){const button=document.createElement('button');button.type='button';button.dataset.projectStudySelect='';button.style.cssText='display:block;min-height:44px;width:100%;margin:6px 0;text-align:left;overflow-wrap:anywhere';button.textContent=(row.instrument||row.manifest?.instrument||'同市场组合')+' · '+(row.status||'状态未记录')+' · '+row.id.slice(-10);button.title='ID '+row.id+' · 清单Hash '+row.manifestHash;button.onclick=()=>{if(!active()||project?.id!==projectId||!picker.isConnected||scope().market!==market)return;host.querySelector('[name=referenceKind]').value='study';host.querySelector('[name=referenceId]').value=row.id;root.querySelector('[data-project-status]').textContent='已选择明确研究ID；尚未关联或执行，请核对后点击“关联引用”。';};results.append(button);}
  });
 }
 function render(){
  const host=root.querySelector('[data-project-detail]');if(!project){host.replaceChildren();return;}
  host.innerHTML=`<h4>${esc(project.title)} · v${esc(project.version)}</h4><dl><dt>研究问题</dt><dd>${esc(project.question)}</dd><dt>假设</dt><dd>${esc(project.hypothesis)}</dd><dt>反证</dt><dd>${esc(project.counterEvidence)}</dd><dt>验收条件</dt><dd>${esc(project.acceptance)}</dd></dl><p>仅保存明确引用；旧记录未关联时不按时间猜配对。</p><form data-project-reference><label>引用类型<select name="referenceKind"><option value="evidence">证据快照</option><option value="partition">数据分区</option><option value="experiment">已保存实验</option><option value="decision">决策日记</option><option value="signal">信号结果</option><option value="project-conclusion">其他项目只读结论</option></select></label><label>明确 ID<input name="referenceId" maxlength="200" required></label><label>结论 ID（仅跨项目）<input name="conclusionId" maxlength="200"></label><button type="button" data-project-link>关联引用</button></form><form data-project-conclusion>${field('conclusion','新阶段结论（只追加）')}<fieldset><legend>选择此结论使用的引用</legend>${project.links.map(r=>`<label><input type="checkbox" name="linkId" value="${esc(r.linkId)}">${esc(r.kind)} ${esc(r.id)} · ${esc(r.market)}${r.inputEligible===false?' · 只读结论，不作为行情输入':''}<small>Hash ${esc(r.hash)} · 来源时间 ${esc(r.updatedAt)}</small></label>`).join('')||'<p>尚无引用，不能发布有依据的结论。</p>'}</fieldset><button type="button" data-project-conclude>保存新结论</button></form><h4>结论历史</h4>${project.conclusions.map(c=>`<article><p>${esc(c.text)}</p><small>${esc(c.at)} · ${esc(c.id)}</small></article>`).join('')||'<p>尚无阶段结论</p>'}<h4>引用复查</h4><button type="button" data-project-refresh>检查引用修订/过期</button>${project.reviews.map(r=>`<article><p>${esc(r.status)} · ${esc(r.reason)}</p><small>${esc(r.previousHash)} → ${esc(r.currentHash||'不可核验')}</small>${r.status==='open'?`<label>人工复查说明<textarea data-review-note="${esc(r.id)}" maxlength="2000"></textarea></label><button type="button" data-review-resolve="${esc(r.id)}">确认已复查（不改写原结论）</button>`:`<p>${esc(r.resolution)}</p>`}</article>`).join('')||'<p>尚无复查记录；需手动检查引用，不代表来源持续有效。</p>'}<details><summary>项目操作时间线</summary>${project.timeline.map(r=>`<p>${esc(r.at)} · ${esc(r.action)}</p>`).join('')}</details><button type="button" data-project-export="markdown">导出 Markdown</button><button type="button" data-project-export="json">导出 JSON</button><pre data-project-report></pre>`;
  mountPinnedTemplate(host,project);
  host.querySelector('[name=referenceKind]').add(new Option('已归档事件（明确事件 ID）','event'));
    host.querySelector('[name=referenceKind]').add(new Option('共享资金 / 盲测 / AI目标研究（明确ID）','study'));
  for(const link of project.links.filter(r=>r.kind==='study')){const label=host.querySelector('[name=linkId][value="'+link.linkId+'"]')?.closest('label');if(!label)continue;const button=document.createElement('button');button.type='button';button.dataset.projectOpenStudy='';button.textContent='打开此研究记录（只读）';button.onclick=event=>{event.preventDefault();event.stopPropagation();if(active())window.dispatchEvent(new CustomEvent('mm-research-study-open',{detail:{market:project.market,id:link.id}}));};label.append(button);}
  for(const [kind,label] of [['strategy','策略候选及明确版本'],['task','已有研究任务'],['account','明确关联的独立模拟账户']])host.querySelector('[name=referenceKind]').add(new Option(label,kind));
  installStudyPicker(host);
  const progress=document.createElement('section');progress.innerHTML='<h4>关联状态与任务进度</h4><p>手动读取已有记录，不启动任务；变化不会覆盖原引用或结论。</p><button type="button" data-project-progress>读取关联状态</button><div data-project-progress-results role="status"></div>';host.querySelector('[data-project-reference]').after(progress);
  progress.querySelector('[data-project-progress]').onclick=()=>run(async()=>{const id=project?.id;if(!id)return;const value=await request(`/api/research/projects/${encodeURIComponent(id)}/references?`+new URLSearchParams({market:scope().market}));if(!value||project?.id!==id)return;const results=progress.querySelector('[data-project-progress-results]');results.replaceChildren();if(!value.data.length)results.textContent='尚无关联记录';for(const r of value.data){const item=document.createElement('article');item.innerHTML=`<p>${esc(r.kind)} · ${esc(r.id)} · ${esc(r.dataStatus)}</p><p>${esc(r.current?.status||'状态未提供')}${Number.isFinite(r.current?.progress)?` · ${esc(r.current.progress)}%`:''}</p><small>${esc(r.current?.updatedAt||'来源时间不可核验')} · ${esc(r.reason)}${r.changed===true?' · 当前记录已变化，固定引用未改写':''}</small>`;results.append(item);}});
  host.querySelector('[data-project-link]').onclick=()=>run(async()=>{const f=host.querySelector('[data-project-reference]');if(!f.reportValidity())return;const kind=f.elements.referenceKind.value,reference={kind,id:f.elements.referenceId.value.trim(),...(kind==='project-conclusion'?{conclusionId:f.elements.conclusionId.value.trim()}:{})};await mutate('links',{reference});});
  host.querySelector('[data-project-conclude]').onclick=()=>run(async()=>{const f=host.querySelector('[data-project-conclusion]');if(!f.reportValidity())return;await mutate('conclusions',{text:f.elements.conclusion.value,linkIds:[...f.querySelectorAll('[name=linkId]:checked')].map(v=>v.value)});});
  host.querySelector('[data-project-refresh]').onclick=()=>run(()=>mutate('reviews/refresh',{}));
  host.querySelectorAll('[data-review-resolve]').forEach(b=>b.onclick=()=>run(()=>mutate(`reviews/${encodeURIComponent(b.dataset.reviewResolve)}/resolve`,{note:[...host.querySelectorAll('[data-review-note]')].find(t=>t.dataset.reviewNote===b.dataset.reviewResolve).value})));
  window.MoneyResearchAssistance?.installRetrospective(host,()=>project,request,run);
  window.MoneyResearchAssistance?.installProjectVersions(host,()=>project,request,run);
  host.querySelectorAll('form').forEach(f=>f.onsubmit=e=>e.preventDefault());
  host.querySelectorAll('[data-project-export]').forEach(b=>b.onclick=()=>run(async()=>{if(!project||!active())return;controller?.abort();controller=new AbortController();const signal=controller.signal,key=context,format=b.dataset.projectExport;const response=await fetch(`/api/research/projects/${encodeURIComponent(project.id)}/export?`+new URLSearchParams({market:scope().market,format}),{signal,credentials:'same-origin',cache:'no-store'});const report=await response.text();if(signal.aborted||key!==context||!active())return;if(!response.ok)throw Error('导出失败，请刷新项目后重试');host.querySelector('[data-project-report]').textContent=report;const url=URL.createObjectURL(new Blob([report],{type:format==='json'?'application/json':'text/markdown'})),a=document.createElement('a');a.href=url;a.download=`${project.id}.${format==='json'?'json':'md'}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
  window.MoneyLocalReportPlans?.install(host,()=>project,active);
 }
 function install(){
  const lab=document.getElementById('mm-research-lab');if(!lab||root)return;root=document.createElement('details');root.className='mm-data-assets mm-research-projects';root.dataset.researchProjects='';
  root.innerHTML=`<summary>私人研究项目</summary><p>手动建立单市场研究；不自动运行实验、模型或采集，不改变现有跑单。</p><label>搜索标题、问题或明确 ID<input name="projectSearch" type="search" maxlength="200"></label><button type="button" data-project-list>读取当前市场项目</button><div data-project-results></div><details><summary>创建研究项目</summary><form data-project-create>${field('title','标题',160)}${field('question','研究问题')}${field('hypothesis','假设')}${field('counterEvidence','反证')}${field('acceptance','验收条件')}<button type="button" data-project-save>保存私人项目</button></form></details><p data-project-status role="status"></p><div data-project-detail></div>`;lab.append(root);
  const monitor=document.createElement('div');monitor.innerHTML='<button type="button" data-project-monitor>读取本地复查状态</button><p data-project-monitor-status role="status"></p>';root.querySelector('[data-project-results]').before(monitor);
  monitor.querySelector('[data-project-monitor]').onclick=()=>run(async()=>{const value=await request('/api/research/projects/review-status?'+new URLSearchParams({market:scope().market}));if(!value)return;const d=value.data,r=d?.lastResult;monitor.querySelector('[data-project-monitor-status]').textContent=`${value.reason} · 最近检查 ${value.updatedAt||'尚未执行'}${r?` · 检查 ${r.checked} · 新增复查 ${r.added} · 不可核验 ${r.failed}`:''}${d?.nextAt?` · 下次检查 ${new Date(d.nextAt).toLocaleString()}`:''}`;});
  root.querySelector('[data-project-list]').onclick=()=>run(async()=>{const value=await request('/api/research/projects?'+new URLSearchParams({market:scope().market,q:root.querySelector('[name=projectSearch]').value}));if(!value)return;const host=root.querySelector('[data-project-results]');host.replaceChildren();if(!value.data.length)host.textContent='当前市场没有符合条件的私人研究项目';value.data.forEach(p=>{const b=document.createElement('button');b.type='button';b.dataset.projectOpen='';b.textContent=`${p.title} · 结论 ${p.conclusions?.length??p.conclusions??0} · 待复查 ${p.openReviews||0}`;b.onclick=()=>run(async()=>{const value=await request(`/api/research/projects/${encodeURIComponent(p.id)}?`+new URLSearchParams({market:scope().market}));if(value){project=value.data;render();}});host.append(b);});});
  const form=root.querySelector('[data-project-create]');templateWizard=mountTemplateWizard(form);
  form.onsubmit=e=>e.preventDefault();root.querySelector('[data-project-save]').onclick=()=>run(async()=>{
   if(!templateWizard.confirmDraft()||!form.reportValidity())return;
   const selected=templateWizard.getSelection();
   const value=await request('/api/research/projects',{market:scope().market,...Object.fromEntries(new FormData(form)),...(selected?{templateRef:selected}:{})});
   if(value){project=value.data;render();form.reset();templateWizard.clearSelection();root.querySelector('[data-project-status]').textContent=selected?'私人项目已保存；按固定清单补齐证据，未启动任务。':'私人项目已保存；未启动任务。';}
  });sync();
 }
 function initialize(){install();const shell=document.getElementById('market-workspace-shell');if(shell)new MutationObserver(()=>{install();sync();}).observe(shell,{attributes:true,attributeFilter:['data-market-scope','data-workspace']});window.addEventListener('mm-workspace-context',()=>{install();sync();});document.addEventListener('visibilitychange',()=>{if(document.hidden){controller?.abort();for(const read of templateReads)read.abort();}});}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})();
