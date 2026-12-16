(function(root){'use strict';
 const text=(tag,value)=>{const node=document.createElement(tag);node.textContent=String(value??'未知');return node;};
 const button=(label,action)=>{const b=text('button',label);b.type='button';b.className='tab';b.onclick=action;return b;};
 async function navigate(target){
  if(root.mm_isLoggedIn!==true||root.mm_isGuest||!['paper','research-lab'].includes(target.workspace))return;
  root.setMarketScope?.(target.market);if(target.instrument)root.setWorkspaceInstrument?.(target.instrument);root.openWorkspace?.(target.workspace);
  await root.MoneyWorkspaceModules?.ensure(target.workspace==='paper'?'ai':'research');
  const selectors={'lifecycle':'[data-paper-lifecycle]','data-assets':'[data-data-assets]','forward-paper':'[data-restricted-forward]','validation':'[data-restricted-validation]','candidate-proof':'[data-candidate-proof]','strategies':'[data-strategy-builder]','experiments':'[data-restricted-forward]'};
  const panel=document.querySelector(selectors[target.section]||'[data-restricted-forward]');if(!panel)return;
  for(let p=panel;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
  if(target.section==='lifecycle'&&target.observationId){const input=panel.querySelector('[data-lifecycle-account]');if(input){input.value='research-forward:'+target.observationId;input.dispatchEvent(new Event('input',{bubbles:true}));}}
  panel.scrollIntoView?.({block:'nearest'});panel.querySelector('summary,button,input')?.focus();
 }
 function renderGaps(out,data){
  out.replaceChildren();const p=data.progress;
  out.append(text('p',`已核验完整平仓 ${p.verifiedClosedTrades} / ${p.required} · 还差 ${p.remaining} 笔`),text('p',`走势成熟 ${p.matureObservations} 个（不计作成交） · ${p.reason}`));
  const progress=document.createElement('progress');progress.max=p.required;progress.value=Math.min(p.required,p.verifiedClosedTrades);progress.setAttribute('aria-label','已核验完整平仓样本');out.append(progress);
  for(const row of data.gaps){const item=document.createElement('section');item.style.cssText='padding:10px 0;border-bottom:1px solid var(--border);overflow-wrap:anywhere';item.append(text('p',`${row.status==='unknown'?'待核验':'待补'} · ${row.reason}`));if(row.target)item.append(button(row.target.label,()=>navigate(row.target).catch(e=>root.showToast?.(e.message,'error'))));out.append(item);}
  out.append(text('small','数量门槛满足也不自动晋级；本次读取没有采集、模型调用、通知或订单。'));
 }
 function installRetrospective(host,getProject,request,run){
  const project=getProject(),panel=document.createElement('details');panel.dataset.projectRetrospective='';panel.append(text('summary','同一假设 · 研究结果对照与复盘'),text('p','选择2–6个本项目引用；固定版本、判断和当前结果并排，缺失不推断。'));
  for(const row of project.links){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=row.linkId;input.dataset.retrospectiveLink='';label.append(input,document.createTextNode(`${row.kind} · ${row.id}`));panel.append(label);}
  const out=document.createElement('div');out.dataset.retrospectiveOutput='';let report=null,documentReport=null,reportHtml=null,revision=0;
  const download=button('导出本次复盘 JSON',()=>{if(!report||getProject()?.id!==report.projectId)return;const url=URL.createObjectURL(new Blob([JSON.stringify(documentReport||report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='research-retrospective-'+report.projectId+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});download.disabled=true;
  const htmlDownload=button('导出可打印复盘 HTML',()=>{if(!reportHtml||getProject()?.id!==report.projectId)return;const url=URL.createObjectURL(new Blob([reportHtml],{type:'text/html;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='research-retrospective-'+report.projectId+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});htmlDownload.disabled=true;
  panel.addEventListener('change',()=>{revision++;report=null;documentReport=null;reportHtml=null;download.disabled=true;htmlDownload.disabled=true;out.replaceChildren();});
  const compare=button('比较所选引用（只读）',()=>run(async()=>{const current=getProject();if(!current||current.id!==project.id)return;const ids=[...panel.querySelectorAll('[data-retrospective-link]:checked')].map(n=>n.value);if(ids.length<2||ids.length>6)throw Error('请选择2–6个不同引用');const captured=++revision;download.disabled=true;htmlDownload.disabled=true;report=null;documentReport=null;reportHtml=null;
   const response=await request('/api/research/projects/'+encodeURIComponent(current.id)+'/retrospective?'+new URLSearchParams({market:current.market,linkIds:ids.join(','),includeReport:'1'}));if(!response||captured!==revision||getProject()?.id!==current.id||!panel.isConnected)return;report=response.data;documentReport=response.report||null;reportHtml=response.reportHtml||null;out.replaceChildren();
   out.append(text('p','项目假设：'+report.hypothesis));const columns=document.createElement('div');columns.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:10px';
   for(const col of report.columns){const item=document.createElement('section');item.style.cssText='min-width:0;overflow-wrap:anywhere;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-secondary)';item.append(text('strong',`${col.kind} · ${col.id}`),text('p','固定 Hash '+col.pinnedHash),text('p','当前 Hash '+(col.currentHash||'不可核验')),text('p',col.changed?'引用已变化，固定结论不覆盖':'当前状态：'+col.dataStatus));
    if(col.pinnedSummary)item.append(text('p','关联时摘要：'+JSON.stringify(col.pinnedSummary)));
    if(col.fieldChanges?.length)item.append(text('p','字段变化：'+col.fieldChanges.map(row=>row.field+'：'+(row.beforePresent?JSON.stringify(row.before):'缺失')+' → '+(row.afterPresent?JSON.stringify(row.after):'缺失')).join('；')));else item.append(text('p',col.comparisonStatus==='unavailable'?'缺少历史或当前摘要，不可比较':'已保存字段无变化'));
    if(col.summary){const summary=text('pre',JSON.stringify(col.summary,null,2));summary.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px';item.append(summary);}else item.append(text('p','此引用没有可读结果摘要，不猜测判断或收益。'));
    for(const c of col.conclusions)item.append(text('p','固定人工结论：'+c.text+' · '+c.at));for(const r of col.openReviews)item.append(text('p','待复查：'+r.reason));columns.append(item);}
   out.append(columns,text('p',report.reason));download.disabled=false;htmlDownload.disabled=!reportHtml;
  }));compare.dataset.retrospectiveCompare='';panel.append(compare,download,htmlDownload,out);host.append(panel);
 }
 function installProjectVersions(host,getProject,request,run){
  const project=getProject(),panel=document.createElement('details');
  panel.dataset.projectVersions='';panel.append(text('summary','项目版本对照'),text('p','对照两个保存版本的参数、样本、引用与结论。旧版没有冻结正文时，相关字段保持不可比较。'));
  const from=document.createElement('select'),to=document.createElement('select');
  const a=text('label','原版本 '),b=text('label','对照版本 ');a.append(from);b.append(to);
  const out=text('div','');out.setAttribute('role','status');const toolbar=document.createElement('div');toolbar.dataset.versionToolbar='';
  let generation=0,result=null,loaded=false;
  const current=()=>panel.isConnected&&getProject()?.id===project.id&&getProject()?.version===project.version;
  const base='/api/research/projects/'+encodeURIComponent(project.id);
  function clear(){generation++;result=null;out.replaceChildren();json.disabled=true;html.disabled=true;}
  function save(format){
   if(!result||!current())return;
   const file=new Blob([format==='html'?result.reportHtml:JSON.stringify(result.data,null,2)],{type:format==='html'?'text/html;charset=utf-8':'application/json'});
   const link=document.createElement('a');link.href=URL.createObjectURL(file);link.download='moneymoney-project-version-comparison.'+format;link.click();
   const url=link.href;setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const json=button('导出 JSON',()=>save('json')),html=button('导出离线 HTML',()=>save('html'));json.disabled=true;html.disabled=true;
  const compare=button('比较版本',()=>run(async()=>{
   clear();const requestId=generation;
   if(Number(from.value)>=Number(to.value)){out.textContent='原版本应早于对照版本。';return;}
   const response=await request(base+'/version-comparison?'+new URLSearchParams({market:project.market,from:from.value,to:to.value}));
   if(!response||!current()||requestId!==generation)return;
   if(response.data.projectId!==project.id||!response.reportHtml?.includes(response.data.contentHash))throw Error('版本报告身份不可核验');
   result=response;const data=response.data,labels={title:'标题',question:'研究问题',hypothesis:'假设',counterEvidence:'反证',acceptance:'验收条件',templateRef:'模板'};
   out.append(text('p','v'+data.before.version+' → v'+data.after.version+(data.comparisonStatus==='version_only'?' · 仅能比较版本编号':'')),text('p',data.reason));
   const list=document.createElement('dl');
   for(const r of data.metadata)if(r.status!=='unchanged')list.append(text('dt',labels[r.field]||r.field),text('dd',r.status==='not_comparable'?'不可比较':(r.before??'未保存')+' → '+(r.after??'未保存')));
   out.append(list);
   for(const line of data.referenceRows)if(line.status!=='unchanged'){
    const entry=document.createElement('details');entry.append(text('summary',(line.after?.id||line.before?.id)+' · '+({added:'新增',removed:'移除',changed:'变化',not_comparable:'不可比较'}[line.status]||'未知')));
    for(const field of [...line.fields,...line.alternateVersions.flatMap(row=>row.fields)])
     entry.append(text('p',field.field+'：'+(field.beforePresent?JSON.stringify(field.before):'未保存')+' → '+(field.afterPresent?JSON.stringify(field.after):'未保存')));
    if(line.summaryStatus==='not_comparable'&&!line.alternateVersions.some(row=>row.summaryStatus==='comparable'))entry.append(text('p','旧参数、样本、进度或结果不可比较。'));
    const refs=[line.before,line.after].filter(Boolean);for(const ref of refs)entry.append(text('small',ref.linkId+' · '+ref.hash));out.append(entry);
   }
   const impact=data.impact;
   out.append(text('p','明确关联的原结论 '+(impact.conclusions?.length??'未知')+' · 论点 '+(impact.theses?.length??'未知')+' · 回测引用 '+(impact.savedBacktestRefs?.length??'未知')+' · 已核验报告 '+(impact.reports?.length??'未知')+(impact.reportsPartial?'（部分覆盖）':'')));
   for(const item of impact.conclusions??[])out.append(text('p',item.text));
   for(const item of impact.theses??[]){
    const link=text('a','论点 v'+item.version+' · '+item.statement);
    link.href='/research-daily?'+new URLSearchParams({market:project.market,project:project.id,thesis:String(item.version)});
    out.append(link);
   }
   for(const id of impact.savedBacktestRefs??[])out.append(text('p','回测固定引用 · '+id));
   for(const item of impact.reports??[])out.append(text('p','定时报告 '+item.id+' · 项目 v'+item.projectVersion));
   const review=text('a','打开当前市场复查队列');review.href='/?'+new URLSearchParams({market:project.market,workspace:'action-center'});out.append(review);
   json.disabled=false;html.disabled=false;
  }));compare.disabled=true;
  from.addEventListener('change',clear);to.addEventListener('change',clear);
  panel.addEventListener('toggle',()=>{if(!panel.open||!current()||loaded)return;loaded=true;void run(async()=>{
   const response=await request(base+'/versions?'+new URLSearchParams({market:project.market}));
   if(!response||!current()){loaded=false;return;}
   for(const row of response.data)for(const menu of [from,to]){
    const label='v'+row.version+(row.status==='version_only'?' · 仅版本':row.status==='current'?' · 当前':'');
    menu.append(new Option(label,String(row.version)));
   }
   from.selectedIndex=Math.min(1,from.options.length-1);compare.disabled=from.options.length<2;
   if(compare.disabled)out.textContent='至少两个项目版本才能对照。';
  });});
  toolbar.append(a,b,compare,json,html);panel.append(toolbar,out);host.append(panel);
 }
 function installRecovery(host,request,run,scope){
  const panel=document.createElement('details');panel.dataset.snapshotRecovery='';panel.append(text('summary','数据健康与单文件恢复'),text('p','仅检查当前期权标的；有身份和Hash完整匹配的备份才可预览恢复，损坏原件保留。其他市场使用上方覆盖与来源检查。'));
  const out=document.createElement('div');out.dataset.recoveryOutput='';let preview=null,revision=0;
  const read=button('检查损坏快照与有效备份',()=>run(async()=>{preview=null;const captured=++revision,s=scope();const value=await request('/api/data/recovery?'+new URLSearchParams({market:s.market,instrument:s.instrument}));if(!value||captured!==revision)return;out.replaceChildren();out.append(text('p',value.data.reason));if(!value.data.failures.length)out.append(text('p','当前没有已登记的损坏快照；不代表来源覆盖完整。'));
   if(value.data.unverifiableOperations)out.append(text('p',`${value.data.unverifiableOperations} 份操作日志不可核验，保持人工检查；不自动修复或覆盖。`));
   for(const operation of value.data.pendingOperations||[]){const item=document.createElement('section');item.dataset.recoveryOperation=operation.id;item.append(text('strong','中断恢复操作 · '+operation.id),text('p',operation.observedState+' · '+operation.reason));
    for(const action of operation.actions.filter(action=>['finalize','rollback'].includes(action))){const input={market:s.market,instrument:s.instrument,operationId:operation.id,action};const inspect=button(action==='finalize'?'预览补齐审计并完成':'预览回滚此操作',()=>run(async()=>{const response=await request('/api/data/recovery/operations/preview',input);if(!response||captured!==revision||!panel.isConnected)return;preview={...input,...response.data};const saved=preview;panel.querySelectorAll('[data-recovery-confirm]').forEach(button=>button.disabled=true);const detail=document.createElement('div');detail.append(text('p',saved.reason+' · 有效至 '+new Date(saved.expiresAt).toLocaleString()));const confirm=button('确认此中断操作预览',()=>run(async()=>{if(preview!==saved||captured!==revision||!root.confirm(saved.reason))return;preview=null;confirm.disabled=true;const result=await request('/api/data/recovery/operations/confirm',{...input,hash:saved.hash,previewedAt:saved.previewedAt});if(result&&captured===revision)item.replaceChildren(text('strong','中断操作已完成 · '+result.data.state),text('p',result.data.reason));}));confirm.dataset.recoveryConfirm='';detail.append(confirm);item.append(detail);}));item.append(inspect);}out.append(item);}
   for(const row of value.data.failures){const item=document.createElement('section');item.style.cssText='overflow-wrap:anywhere;border-bottom:1px solid var(--border);padding:8px 0';item.append(text('p',row.id+' · '+row.reason));if(!row.candidates.length)item.append(text('p','没有通过核验的副本，保持待恢复；不猜测重建历史。'));
    for(const candidate of row.candidates){const input={market:s.market,instrument:s.instrument,snapshotId:row.id,backupId:candidate.backupId};const b=button('预览副本 '+candidate.backupId,()=>run(async()=>{const r=await request('/api/data/recovery/preview',input);if(!r||captured!==revision||!panel.isConnected)return;preview={...input,...r.data};const saved=preview;panel.querySelectorAll('[data-recovery-confirm]').forEach(old=>old.disabled=true);const detail=document.createElement('div');detail.append(text('p',`仅此快照 · ${preview.bytes} B · 原字节Hash ${preview.beforeHash||'文件缺失'} → 副本Hash ${preview.candidateHash} · 有效至 ${new Date(preview.expiresAt).toLocaleString()}`));if(saved.targetFile&&saved.impact)detail.append(text('p',`目标 ${saved.targetFile} · 归档交易日 ${saved.impact.tradeDate} · 来源抓取 ${saved.impact.fetchedAt}`));if(Array.isArray(saved.research)&&saved.research.length){const refs=document.createElement('ul');for(const p of saved.research)refs.append(text('li',`${p.title} · v${p.version} · ${p.linkIds.length} 个固定引用 / ${p.conclusionIds.length} 条结论`));detail.append(text('p','明确引用该快照的研究'),refs);}else detail.append(text('p',saved.research===null?'研究引用暂不可核验':'未找到明确固定到此快照与内容 Hash 的项目引用'));const confirm=button('确认恢复此预览',()=>run(async()=>{if(preview!==saved||captured!==revision||!root.confirm('确认仅恢复预览中的单份历史快照？保留损坏原件，不还原数据库或其他文件。'))return;preview=null;confirm.disabled=true;const result=await request('/api/data/recovery/confirm',{...input,hash:saved.hash,previewedAt:saved.previewedAt});if(result&&captured===revision)detail.replaceChildren(text('p',result.data.reason));}));confirm.dataset.recoveryConfirm='';detail.append(confirm);item.append(detail);}));b.dataset.recoveryPreview='';item.append(b);}out.append(item);}
  }));read.dataset.recoveryRead='';panel.append(read,out);host.append(panel);
  root.addEventListener('mm-workspace-context',()=>{revision++;preview=null;out.replaceChildren();});
 }
 function connectionTimings(entry){const elapsed=(start,end)=>Number.isFinite(start)&&Number.isFinite(end)&&start>0&&end>=start?end-start:null;return {dnsMs:entry?elapsed(entry.domainLookupStart,entry.domainLookupEnd):null,tcpMs:entry?elapsed(entry.connectStart,entry.secureConnectionStart||entry.connectEnd):null,tlsMs:entry?elapsed(entry.secureConnectionStart,entry.connectEnd):null,responseMs:entry?elapsed(entry.requestStart,entry.responseStart):null,reason:'复用连接、缓存或未暴露的阶段保持未知；阶段时长不证明失败根因'};}
 let diagnosticsPanel=null,diagnosticsController=null;
 function installDiagnostics(){
  const host=document.getElementById('mm-research-lab');if(!host||diagnosticsPanel?.isConnected||!root.mm_isLoggedIn||root.mm_isGuest)return;
  const panel=diagnosticsPanel=document.createElement('details');panel.className='mm-data-assets';panel.dataset.runtimeDiagnostics='';panel.append(text('summary','系统健康中心 · 运行与连接诊断（只读）'));const out=text('pre','点击才读取当前进程记录并探测健康接口；不修改网络。');out.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';let report=null;
  const overview=document.createElement('div');overview.dataset.healthSummary='';overview.setAttribute('role','status');
  function renderHealth({server,probe,reads}){
   const cert=server.originCertificate, http=server.summary?.http;
   const name={stocks:'股票',crypto:'虚拟币',options:'期权',prediction:'预测市场'};
   const status={paused:'等待联网或返回页面',cancelled:'已切换页面',waiting:'等待重试',retrying:'重试中',exhausted:'重试已用尽，请手动刷新',blocked:'请求被拒，请检查权限或输入',success:'请求成功',empty:'成功但无数据'};
   const tls={expired:'已过期，请检查证书链和续签',expiring:'即将到期，请检查续签',valid:'有效'};
   overview.replaceChildren(text('strong','应用探测 · '+(probe.status??'未收到响应')+' · 构建 '+(server.build?.commit||'未知').slice(0,8)),
    text('p','源站本机 TLS · '+(tls[cert?.status]||'未知')+(cert?.expiresAt?' · 到期 '+new Date(cert.expiresAt).toLocaleString():'')+' · 公网证书需单独核实'),
    text('p',http?.requests?'进程近期 '+http.requests+' 次请求 · 5xx '+http.errors+' 次 · P95 '+Math.round(http.p95LatencyMs)+' ms':'暂无进程请求统计'),
    text('strong','本页行情读取 · 仅统计已观察的请求'));
   if(!reads.length)overview.append(text('p','暂无读取记录'));
   for(const row of reads)overview.append(text('p',name[row.market]+' · '+(status[row.state]||'未知')+' · 重试 '+row.attempts+'/3 · 累计失败 '+row.failures+' 次 · 恢复 '+row.recoveries+' 次'));
  }
  const download=button('导出本次诊断 JSON',()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='moneymoney-runtime-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});download.disabled=true;
  const read=button('读取并探测一次',async()=>{if(diagnosticsController||root.mm_isGuest||!root.mm_isLoggedIn)return;const controller=diagnosticsController=new AbortController();let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},15000);read.disabled=true;download.disabled=true;report=null;overview.replaceChildren();out.textContent='正在读取…';const scope=document.getElementById('market-workspace-shell')?.dataset.marketScope;
   try{const response=await fetch('/api/operations/diagnostics',{cache:'no-store',signal:controller.signal}),body=await response.json();if(!response.ok||!body.success)throw Error(body.reason||'诊断读取失败');const started=performance.now();let probe;
    try{const health=await fetch('/api/health/live',{cache:'no-store',signal:controller.signal});await health.arrayBuffer();const entries=performance.getEntriesByType('resource').filter(e=>e.name===new URL('/api/health/live',location.origin).href&&e.startTime>=started),id=health.headers.get('x-request-id');probe={status:health.status,requestId:/^[a-f0-9-]{36}$/i.test(id||'')?id:null,elapsedMs:performance.now()-started,...connectionTimings(entries.at(-1))};}catch(error){if(controller.signal.aborted)throw error;probe={status:null,elapsedMs:performance.now()-started,dnsMs:null,tcpMs:null,tlsMs:null,reason:'浏览器请求失败；fetch未提供失败阶段，不能断言TLS或服务器故障'};}
    if(controller.signal.aborted||!panel.isConnected||document.getElementById('market-workspace-shell')?.dataset.marketScope!==scope)return;
    report={schemaVersion:1,checkedAt:new Date().toISOString(),server:body.data,probe,reads:root.MoneyReadRecovery?.snapshot()||[]};renderHealth(report);out.textContent=JSON.stringify(report,null,2);download.disabled=false;
   }catch(error){if(!controller.signal.aborted||timedOut)out.textContent=timedOut?'诊断读取或探测超时；失败阶段未知':error.message;}finally{clearTimeout(timer);if(diagnosticsController===controller){diagnosticsController=null;read.disabled=false;}}
  });const raw=document.createElement('details');raw.append(text('summary','原始诊断记录'),out);panel.append(read,download,overview,raw);host.append(panel);
 }
 root.addEventListener('mm-workspace-context',()=>{diagnosticsController?.abort();diagnosticsController=null;if(diagnosticsPanel){diagnosticsPanel.remove();diagnosticsPanel=null;}installDiagnostics();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)diagnosticsController?.abort();});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',installDiagnostics,{once:true});else installDiagnostics();
 root.MoneyRuntimeDiagnostics={connectionTimings,install:installDiagnostics};
 root.MoneyResearchAssistance={renderGaps,installRetrospective,installProjectVersions,installRecovery};
})(window);
