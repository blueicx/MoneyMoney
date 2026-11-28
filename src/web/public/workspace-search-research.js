(()=>{
 'use strict';
 const markets={stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场'};
 const types={project:'研究项目',workspace:'保存工作区',decision:'决策记录',evidence:'保存证据',report:'报告记录',journal:'研究日志'};
 const shell=()=>document.getElementById('market-workspace-shell');
 const market=()=>{
  const view=shell()?.dataset;
  return window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&view?.workspace==='research-lab'&&Object.hasOwn(markets,view.marketScope)?view.marketScope:null;
 };
 const make=(tag,content)=>Object.assign(document.createElement(tag),content===undefined?{}:{textContent:content});
 let panel,form,status,results,more,current,filterContext,previousMarket;
 function clear(){
  current?.abort();current=undefined;filterContext=undefined;
  if(panel){results.replaceChildren();more.hidden=true;status.textContent='';}
 }
 function sync(){
  if(!panel)return;
  const scope=market();panel.hidden=!scope;
  if(scope!==previousMarket){clear();panel.open=false;previousMarket=scope;}
 }
 function link(row,container){
  if(!Object.hasOwn(markets,row.market)||typeof row.id!=='string'||row.id.length>240)return;
  if(row.type==='project'){
   const button=make('button','打开项目');button.type='button';
   button.onclick=async()=>{
    if(!market())return;
    try{
     if(market()!==row.market){window.setMarketScope?.(row.market,{openTab:false});window.openWorkspace?.('research-lab');}
     await window.MoneyWorkspaceModules?.ensure('research');
     if(market()===row.market&&!await window.MoneyResearchProjects?.open({id:row.id,market:row.market}))throw Error('项目详情不可用');
    }catch{window.showToast?.('项目详情不可用，请刷新搜索结果。','error');}
   };
   container.append(button);return;
  }
  const query=new URLSearchParams({market:row.market});
  let path=null,label='打开保存记录（只读）';
  if(row.type==='evidence')path='/api/evidence/'+encodeURIComponent(row.id);
  if(row.type==='workspace'){path='/api/workspaces?'+query;label='打开该市场保存工作区列表（只读）';}
  if(row.type==='decision'){path='/api/decisions?'+query;label='打开该市场决策记录（只读）';}
  if((row.type==='report'||row.type==='journal')&&typeof row.projectId==='string'){
   path='/api/audit/timeline?'+new URLSearchParams({projectId:row.projectId,...(row.type==='report'?{category:'report'}:{})});
   label='打开项目审计记录（只读）';
  }
  if(path){const a=make('a',label);a.href=path;a.target='_blank';a.rel='noopener';container.append(a);}
 }
 function render(row){
  const detail=make('details'),summary=make('summary',`${markets[row.market]||'未知市场'} · ${types[row.type]||'保存记录'} · ${row.title}`),body=make('div');
  body.append(make('p',row.snippet),make('p',`保存时间 ${row.updatedAt||'未知'}`),make('code',row.id),make('br'));
  link(row,body);detail.append(summary,body);results.append(detail);
 }
 async function read(query,append){
  const scope=market();if(!scope)return;
  current?.abort();const controller=new AbortController();current=controller;more.hidden=true;status.textContent='正在检索保存记录…';
  let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort();},12000);
  try{
   const response=await fetch('/api/workspace/search?'+query,{signal:controller.signal,credentials:'same-origin',cache:'no-store'}),data=await response.json();
   if(controller!==current||scope!==market())return;
   if(!response.ok||data.success!==true)throw Error(data.reason||data.error||'检索暂不可用');
   if(!Array.isArray(data.hits)||!Number.isInteger(data.total)||!/^[a-f0-9]{64}$/.test(data.indexDigest)||
    !(data.nextOffset===null||Number.isSafeInteger(data.nextOffset)&&data.nextOffset>Number(query.get('offset')||0)))throw Error('检索结果格式无效');
   if(!append)results.replaceChildren();
   data.hits.forEach(render);
   status.textContent=data.total?`已显示 ${results.children.length} 条，共 ${data.total} 条匹配。`:'当前索引范围未找到匹配记录。';
   filterContext={query:new URLSearchParams(query),next:data.nextOffset,digest:data.indexDigest};
   more.hidden=data.nextOffset===null;
  }catch(error){
   if(controller===current&&(timedOut||error.name!=='AbortError')){
    if(append)results.replaceChildren();
    filterContext=undefined;
    status.textContent=timedOut?'读取超时，请重试。':error.message;
   }
  }finally{clearTimeout(timer);if(current===controller)current=undefined;}
 }
 function install(){
  const host=document.getElementById('mm-research-lab');if(!host||panel)return;
  panel=make('details');panel.className='mm-data-assets';panel.dataset.savedWorkspaceSearch='';
  panel.innerHTML='<summary>跨项目检索</summary><p>搜索本机研究项目和保存工作区。每市场最多包含最近 50 条证据和 50 条决策；日志来自最近 1000 条审计，至多读取其中最近 12 份通过核对的本地报告正文。</p><form><label>检索词<input name="q" type="search" maxlength="200" required></label><label>市场<select name="scope"><option value="all">四市场</option><option value="current">当前市场</option></select></label><label>记录类型<select name="type"><option value="">全部</option></select></label><button type="submit">检索保存记录</button></form><p role="status"></p><div data-diagnostic-result></div><button type="button" data-search-more hidden>下一页</button>';
  host.append(panel);form=panel.querySelector('form');status=panel.querySelector('[role=status]');results=panel.querySelector('[data-diagnostic-result]');more=panel.querySelector('[data-search-more]');
  for(const [id,label] of Object.entries(types)){const option=make('option',label);option.value=id;form.elements.type.append(option);}
  form.onsubmit=event=>{
   event.preventDefault();const scope=market(),q=form.elements.q.value.trim();clear();
   if(!scope||!q)return;
   const query=new URLSearchParams({q,limit:'25'}),type=form.elements.type.value;
   if(form.elements.scope.value==='current')query.set('market',scope);
   if(type)query.set('types',type);
   return read(query,false);
  };
  form.oninput=clear;form.onchange=clear;
  more.onclick=()=>{
   if(!market()||!filterContext||filterContext.next===null)return;
   const query=new URLSearchParams(filterContext.query);query.set('offset',String(filterContext.next));query.set('indexDigest',filterContext.digest);
   return read(query,true);
  };
  panel.ontoggle=()=>{if(!panel.open)clear();};sync();
 }
 function init(){
  install();const root=shell();
  if(root)new MutationObserver(()=>{install();sync();}).observe(root,{attributes:true,attributeFilter:['data-market-scope','data-workspace']});
  window.addEventListener('mm-workspace-context',()=>{install();sync();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
