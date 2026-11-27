(()=>{
 'use strict';
 const markets={stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场',all:'四市场'};
 const statuses={partial:'部分覆盖',unknown:'未知',unavailable:'不可用',stale:'已过期',uncomparable:'不可比较',live:'响应正常',degraded:'响应降级'};
 const shell=()=>document.getElementById('market-workspace-shell');
 const activeMarket=()=>{
  const dataset=shell()?.dataset;
  return window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&dataset?.workspace==='research-lab'&&dataset.marketScope!=='all'&&Object.hasOwn(markets,dataset.marketScope)?dataset.marketScope:null;
 };
 const node=(tag,value)=>{const element=document.createElement(tag);if(value!=null)element.textContent=value;return element;};
 const fmt=(value,unit='')=>typeof value==='number'&&Number.isFinite(value)?String(value)+unit:'未知';
 const pct=value=>typeof value==='number'&&Number.isFinite(value)?(value*100).toFixed(1)+'%':'未知';
 let panel,controls,result,status,csv,lastMarket,controller;
 function clear(){
  controller?.abort();controller=undefined;
  result.replaceChildren();status.textContent='';csv.hidden=true;csv.removeAttribute('href');
 }
 function sync(){
  if(!panel)return;
  const market=activeMarket();panel.hidden=!market;
  if(market!==lastMarket){clear();panel.open=false;lastMarket=market;}
 }
 function rowSummary(entry,content){
  const details=node('details');details.append(node('summary',entry),content);return details;
 }
 function list(rows,render){
  const container=node('section'),items=node('div'),more=node('button','显示更多');
  more.type='button';container.append(items,more);let count=0;
  more.onclick=()=>{
   for(const row of rows.slice(count,count+25))items.append(render(row));
   count+=25;if(count>=rows.length)more.remove();
  };
  more.onclick();return container;
 }
 function renderGaps(data){
  if(!Array.isArray(data.rows)||!Array.isArray(data.rejected))throw Error('已保存缺口格式无效');
  status.textContent=data.rows.length?`已保存缺口 ${data.total} 条；被拒绝 ${data.rejected.length} 条。`:
   data.rejected.length?'当前范围内的保存记录无法核验。':'没有保存的缺口记录；完整覆盖仍未知。';
  result.append(node('p','本地数据湖与成员存档的已知缺口。未检查的模块及来源保持未知。'));
  result.append(list(data.rows,row=>{
   const details=node('div');
   details.append(node('p',row.reason),node('p',`来源 ${row.source} · 观察时间 ${row.observedAt||'未知'}`),node('code',row.id));
   let evidenceLink;
   if(row.kind==='data-lake-coverage'&&row.instrument&&Object.hasOwn(markets,row.market)&&row.market!=='all')
    evidenceLink='/api/data/coverage?'+new URLSearchParams({market:row.market,instrument:row.instrument});
   if(row.kind==='universe-industry'&&row.market==='stocks'){
    const match=/^universe:([A-Za-z0-9_-]{1,150}):industry$/.exec(row.id);
    if(match)evidenceLink='/api/research/historical-universes/'+encodeURIComponent(match[1]);
   }
   if(evidenceLink){
    const link=node('a','打开来源记录（只读）');link.href=evidenceLink;link.target='_blank';link.rel='noopener';
    details.append(node('br'),link);
   }
   if(row.detail)details.append(node('p',row.detail));
   return rowSummary(`${markets[row.market]||row.market} · ${row.instrument||'范围级'} · ${statuses[row.coverage]||row.coverage}`,details);
  }));
 }
 function renderHealth(data){
  if(!Array.isArray(data.sources))throw Error('已保存来源样本格式无效');
  status.textContent=data.sources.length?`已有 ${data.sources.length} 组来源记录；每组至少 ${data.minSamples} 个样本用于判断响应状态。`:'该窗口没有保存观测，来源健康未知。';
  result.append(node('p',`窗口 ${data.windowFrom} 至 ${data.windowTo}。成功空响应计入响应成功；数据覆盖单列。只统计本地保存样本，单市场最多读取 20000 条，四市场模式每个市场最多 5000 条。`));
  result.append(list(data.sources,row=>{
   const body=node('div');
   body.append(node('p',`样本 ${fmt(row.samples)} · 响应成功率 ${pct(row.successRate)} · 响应中有数据 ${pct(row.dataCoverageRate)}`),
    node('p',`有数据 ${fmt(row.successfulDataResponses)} · 空响应 ${fmt(row.successfulEmptyResponses)} · 数据状态未知 ${fmt(row.successfulResponseDataUnknown)}`),
    node('p',`延迟 p50 ${fmt(row.latencyP50Ms,' ms')} · p95 ${fmt(row.latencyP95Ms,' ms')}`),
    node('p',`最近成功 ${row.lastOkAt||'未知'} · 最近失败 ${row.lastFailureAt||'未知'}`));
   if(Array.isArray(row.failureReasons)&&row.failureReasons.length){
    const reasons=node('ul');for(const item of row.failureReasons.slice(0,12))reasons.append(node('li',item.reason+' · '+item.count+' 次'));
    body.append(reasons);
   }
   return rowSummary(`${markets[row.market]||row.market} · ${row.sourceName} · ${statuses[row.status]||row.status}`,body);
  }));
 }
 async function read(event){
  event.preventDefault();const initial=activeMarket();if(!initial)return;clear();
  const form=new FormData(controls),view=form.get('kind'),market=form.get('scope')==='all'?'all':initial,
   query=new URLSearchParams(market==='all'?{}:{market});
  const health=view==='health',path=health?'/api/source-health/dashboard':'/api/evidence-gaps';
  if(health)query.set('windowDays',String(form.get('days')));
  const current=new AbortController();controller=current;status.textContent='正在读取本地保存记录…';
  let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;current.abort();},12000);
  try{
   const response=await fetch(path+'?'+query,{signal:current.signal,credentials:'same-origin',cache:'no-store'}),data=await response.json();
   if(controller!==current||activeMarket()!==initial)return;
   if(!response.ok||data.success!==true)throw Error(data.reason||'保存记录暂不可用');
   if(data.market!==market)throw Error('返回范围与当前筛选不一致');
   if(health)renderHealth(data);
   else{renderGaps(data);query.set('format','csv');csv.href=path+'?'+query;csv.hidden=false;}
  }catch(error){
   if(controller===current&&(timedOut||error.name!=='AbortError'))status.textContent=timedOut?'读取超时，可重试。':error.message;
  }finally{clearTimeout(timeout);if(controller===current)controller=undefined;}
 }
 function install(){
  const host=document.getElementById('mm-research-lab');if(!host||panel)return;
  panel=node('details');panel.dataset.researchDiagnostics='';panel.className='mm-data-assets';
  panel.innerHTML='<summary>证据缺口与来源健康</summary><p>读取已保存记录。切换筛选后手动读取；不会抓取行情。</p><form><label>视图<select name="kind"><option value="gaps">证据缺口</option><option value="health">来源健康</option></select></label><label>市场<select name="scope"><option value="current">当前市场</option><option value="all">四市场</option></select></label><label data-diagnostic-days hidden>观察窗口<select name="days"><option value="1">1 天</option><option value="7" selected>7 天</option><option value="14">14 天</option><option value="30">30 天</option></select></label><button type="submit">读取保存记录</button></form><p data-diagnostic-status role="status"></p><div data-diagnostic-result></div><a data-diagnostic-csv hidden>导出同范围缺口 CSV（重新读取）</a>';
  host.append(panel);controls=panel.querySelector('form');result=panel.querySelector('[data-diagnostic-result]');
  status=panel.querySelector('[data-diagnostic-status]');csv=panel.querySelector('[data-diagnostic-csv]');
  controls.onsubmit=read;controls.onchange=()=>{clear();panel.querySelector('[data-diagnostic-days]').hidden=controls.elements.kind.value!=='health';};
  panel.ontoggle=()=>{if(!panel.open)clear();};sync();
 }
 function init(){
  install();const host=shell();if(host)new MutationObserver(()=>{install();sync();}).observe(host,{attributes:true,attributeFilter:['data-market-scope','data-workspace']});
  window.addEventListener('mm-workspace-context',()=>{install();sync();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&panel)clear();});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
