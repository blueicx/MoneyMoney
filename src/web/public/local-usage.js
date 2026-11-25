(()=>{
 'use strict';
 const storageKey='mm-local-usage-v1', metrics={
  opens:new Set(['overview','radar','analysis','screener','backtest','risk','trusted-decisions','decision-intelligence','research-lab','action-center','paper','orders','events','stock-quotes','breadth','insider','guru-holdings','crypto-quotes','option-chain','strategies','settings']),
  loads:new Set(['guru','research','ai','charts','chartResearch','comparison','overview','stocks','options','crypto','prediction','portfolio','trading','events','ops','tables']),
  errors:new Set(['client','unhandled','workspace_load']),
 };
 const sum=(x,max)=>Number.isSafeInteger(x)&&x>=0&&x<=max?x:0;
 const empty=()=>({enabled:false,available:true,generation:0,opens:{},loads:{},errors:{}});
 const countLimit=1e6, timeLimit=1e11;
 function createLocalUsage(storage,allowed,defer=job=>setTimeout(job,250),onChange=()=>{}){
  function read(){
   if(!allowed())return null;
   try{
    const saved=JSON.parse(storage.getItem(storageKey)||'null'), doc=empty();
    if(!saved||saved.schemaVersion!==1)return doc;
    doc.generation=sum(saved.generation,Number.MAX_SAFE_INTEGER-1);
    doc.enabled=saved.enabled===true&&doc.generation>0;
    for(const [kind,names] of Object.entries(metrics))for(const name of names){
     const row=saved[kind]?.[name], count=sum(row?.count,countLimit);
     if(count)doc[kind][name]={count,...(kind==='loads'?{totalMs:sum(row?.totalMs,timeLimit)}:{})};
    }
    return doc;
   }catch{return {...empty(),available:false};}
  }
  function write(doc){
   if(!allowed()||!doc?.available)return false;
   try{const {available,...persist}=doc;storage.setItem(storageKey,JSON.stringify({schemaVersion:1,...persist}));return true;}catch{return false;}
  }
  let active=read(), pending=null, scheduled=false;
  function flush(){
   scheduled=false;
   const batch=pending;pending=null;active=read();
   if(!batch||!active?.enabled||active.generation!==batch.generation)return;
   for(const kind of Object.keys(metrics))for(const [name,increment] of Object.entries(batch[kind])){
    const prior=active[kind][name]||{count:0,totalMs:0}, count=Math.min(countLimit,prior.count+increment.count);
    active[kind][name]={count,...(kind==='loads'?{totalMs:Math.min(timeLimit,prior.totalMs+increment.totalMs)}:{})};
   }
   if(!write(active))active={...empty(),available:false};
   onChange();
  }
  function reset(enabled,clear){
   const doc=read();if(!doc?.available)return false;
   const next={...(clear?empty():doc),enabled,generation:doc.generation>=Number.MAX_SAFE_INTEGER-2?1:doc.generation+1};
   if(!write(next))return false;
   active=next;pending=null;onChange();return true;
  }
  return {
   enabled:()=>Boolean(allowed()&&active?.enabled),
   token:()=>allowed()&&active?.enabled?active.generation:null,
   snapshot:read,
   sync(){active=read();if(pending?.generation!==active?.generation)pending=null;onChange();},
   setEnabled(value){return typeof value==='boolean'&&reset(value,false);},
   clear(){const doc=read();return !!doc&&reset(doc.enabled,true);},
   flush,
   record(kind,name,duration,capturedGeneration=active?.generation){
    if(!allowed()||!active?.enabled||capturedGeneration!==active.generation||!Object.hasOwn(metrics,kind)||!metrics[kind].has(name))return;
    if(kind==='loads'&&(!Number.isFinite(duration)||duration<0||duration>120000))return;
    if(!pending)pending={generation:active.generation,opens:{},loads:{},errors:{}};
    const row=pending[kind][name]??={count:0,totalMs:0};
    row.count=Math.min(countLimit,row.count+1);
    if(kind==='loads')row.totalMs=Math.min(timeLimit,row.totalMs+Math.round(duration));
    if(!scheduled){scheduled=true;defer(flush);}
   }
  };
 }
 function install(browser){
  const host=browser.document.getElementById('local-usage'), allowed=()=>browser.mm_isLoggedIn===true&&browser.mm_isGuest!==true;
  if(!host||!allowed())return null;
  const checkbox=host.querySelector('[data-usage-enabled]'), summary=host.querySelector('[data-usage-summary]'), clear=host.querySelector('[data-usage-clear]');
  const list=host.querySelector('[data-usage-rows]'), status=host.querySelector('[data-usage-status]');
  const names={client:'页面脚本',unhandled:'未处理异步错误',workspace_load:'工作区资源',research:'研究',charts:'图表',events:'市场事件',
   ai:'AI 分析',trading:'交易与研究工具',ops:'设置与运维',portfolio:'组合',tables:'表格',chartResearch:'图表研究',comparison:'对照分析',
   stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场',guru:'机构持仓',radar:'市场雷达',analysis:'标的分析',
   screener:'筛选与比较',backtest:'策略回测',risk:'风险监控','trusted-decisions':'可信决策','decision-intelligence':'决策资料',
   'research-lab':'研究实验室','stock-quotes':'行情与选股',overview:'市场总览','action-center':'行动中心',paper:'模拟账户',
   orders:'模拟订单',breadth:'市场宽度',insider:'内部交易','guru-holdings':'机构持仓','crypto-quotes':'行情与 K 线',
   'option-chain':'期权链',strategies:'策略',settings:'设置'};
  function render(){
   if(!host.open)return;
   const value=tracker.snapshot();if(!value){host.hidden=true;return;}
   checkbox.checked=value.enabled;checkbox.disabled=!value.available;
   const entries=[];
   for(const [id,row] of Object.entries(value.opens))entries.push((names[id]||id)+'：打开 '+row.count+' 次');
   for(const [id,row] of Object.entries(value.loads))entries.push((names[id]||id)+'：资源就绪 '+row.count+' 次 · 平均 '+Math.round(row.totalMs/row.count)+' ms');
   for(const [id,row] of Object.entries(value.errors))entries.push((names[id]||id)+'：错误 '+row.count+' 次');
   summary.textContent=value.available?(entries.length?'共 '+entries.length+' 项本机汇总。':'还没有本机统计。'):'浏览器存储不可用。';
   clear.disabled=!entries.length;
   list.replaceChildren(...entries.map(line=>{const row=browser.document.createElement('li');row.textContent=line;return row;}));
  }
  let storage;
  try{storage=browser.localStorage;}catch{}
  const tracker=createLocalUsage(storage,allowed,job=>browser.setTimeout(job,250),render);
  host.hidden=false;
  host.addEventListener('toggle',render);
  checkbox.addEventListener('change',()=>{
   const enabled=checkbox.checked;
   status.textContent=tracker.setEnabled(enabled)?(enabled?'已开启，仅在当前浏览器保存。':'已停止记录。'):'无法更改本机设置。';
   render();
  });
  clear.addEventListener('click',()=>{
   if(!browser.confirm('清空这个浏览器中的使用汇总？'))return;
   status.textContent=tracker.clear()?'已清空本机汇总。':'无法清空本机汇总。';render();
  });
  let lastWorkspace='';
  browser.addEventListener('mm-workspace-context',event=>{
   const detail=event.detail;
   if(!tracker.enabled()||!detail||!metrics.opens.has(detail.workspace))return;
   const identity=detail.workspace;
   if(identity===lastWorkspace)return;
   lastWorkspace=identity;tracker.record('opens',detail.workspace);
  });
  browser.addEventListener('storage',event=>{if(event.key===null||event.key===storageKey){lastWorkspace='';tracker.sync();}});
  browser.addEventListener('error',event=>{if(event instanceof browser.ErrorEvent)tracker.record('errors','client');});
  browser.addEventListener('unhandledrejection',()=>tracker.record('errors','unhandled'));
  browser.addEventListener('pagehide',tracker.flush);
  checkbox.addEventListener('change',()=>{lastWorkspace='';});
  return tracker;
 }
 window.MoneyLocalUsage={storageKey,createLocalUsage,install};
})();
