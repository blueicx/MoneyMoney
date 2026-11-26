(()=>{
 'use strict';
 const api='/api/analysis/correlation-matrix/saved';
 let host, context='', controller=null, saved=null, refs=[];
 const shell=()=>document.getElementById('market-workspace-shell');
 const active=()=>window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&shell()?.dataset.workspace==='research-lab'?shell().dataset.marketScope:'';
 const q=key=>host.querySelector('[data-cm-'+key+']');
 const node=(tag,text)=>{const el=document.createElement(tag);el.textContent=String(text??'');return el;};
 const say=text=>{q('status').textContent=text;};
 function cancel(){controller?.abort();controller=null;}
 function invalidate(){saved=null;q('result').replaceChildren();q('export').disabled=true;}
 function action(work){
  return async event=>{
   event?.preventDefault();
   if(!active()||!host.isConnected)return;
   cancel();const request=new AbortController(), scope=context;controller=request;
   const send=async(url,body,csvHash)=>{
    const csrf=/(?:^|;\s*)mm_csrf=([^;]+)/.exec(document.cookie)?.[1];
    const response=await fetch(url,{signal:request.signal,cache:'no-store',credentials:'same-origin',...(body?{
     method:'POST',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':decodeURIComponent(csrf)}:{})},body:JSON.stringify(body)}:{})});
    const data=response.ok&&csvHash?await response.blob():await response.json();
    if(request.signal.aborted||active()!==scope||controller!==request)throw new DOMException('已切换','AbortError');
    if(!response.ok||(!csvHash&&!data.success))throw Error(data.reason||'保存行情分析不可用');
    if(csvHash&&response.headers.get('X-Report-Hash')!==csvHash)throw Error('快照证据已变化，请重新计算后再导出。');
    return csvHash?data:data.data;
   };
   say('正在读取保存记录…');
   try{const message=await work(send);if(controller===request)say(message||'');}
   catch(error){if(controller===request&&error.name!=='AbortError')say(error.message||'无法读取');}
   finally{if(controller===request)controller=null;}
  };
 }
 function renderRefs(){
  const list=q('refs');list.replaceChildren();
  refs.forEach((ref,index)=>{
   const row=node('li',ref.instrument+' · '+ref.asOf+' · '+ref.id+' '), remove=node('button','移除');remove.type='button';
   remove.setAttribute('aria-label','移除 '+ref.instrument);remove.onclick=()=>{cancel();refs.splice(index,1);invalidate();renderRefs();say('');};
   row.append(remove);list.append(row);
  });
 }
 function render(result){
  const out=q('result');
  out.replaceChildren(node('p',result.reason),node('p','窗口状态：'+({ready:'可计算',partial:'部分可计算',unavailable:'不可计算'}[result.dataStatus]||'未知')));
  for(const source of result.sources)out.append(node('p',source.ref.instrument+' · '+(source.reason||[source.currency,source.adjustment,source.session||'交易时段未知'].join(' · '))));
  for(const [i,win] of result.windows.entries()){
   const group=node('details'),table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody();
   group.open=i===0;group.append(node('summary',win.start.slice(0,10)+' 至 '+win.end.slice(0,10)+'（UTC）'));
   for(const title of ['标的对','相关性与样本']){const th=node('th',title);th.scope='col';head.append(th);}
   for(const pair of win.pairs){
    const row=body.insertRow(),instruments=node('th'),metrics=node('td');instruments.scope='row';
    instruments.append(node('span',pair.left),node('span',pair.right));
    metrics.append(node('strong','相关性 '+(pair.value??'未知')),node('span','重叠样本 '+pair.overlap));
    if(pair.reason)metrics.append(node('small',pair.reason));
    row.append(instruments,metrics);
   }
   const scroller=node('div');scroller.className='mm-table-scroll';scroller.tabIndex=0;scroller.setAttribute('aria-label','滚动窗口两两相关性');scroller.append(table);group.append(scroller);out.append(group);
  }
  out.append(node('p','结果 Hash：'+result.contentHash));
  const method=window.mmMethodologyReference?.(result.methodologyRef); if(method)out.append(method);
 }
 function install(){
  const parent=document.getElementById('mm-research-lab');if(host||!parent)return;
  host=node('details');host.id='saved-correlation';host.className='mm-data-assets';
  host.innerHTML='<summary>保存快照滚动相关性</summary><p>选择 2–8 份已保存的日线观察快照。只比较美股及 Binance 现货的同币种、同复权数据。</p>'+
   '<label>规范标的<input data-cm-instrument maxlength="80" placeholder="stock:us:AAPL 或 crypto:binance:BTCUSDT"></label>'+
   '<button type="button" data-cm-load>读取标的快照</button><label>已保存观察快照<select data-cm-options></select></label>'+
   '<button type="button" data-cm-add>加入快照</button><ul data-cm-refs></ul>'+
   '<form data-cm-form><label>截止时间（含时区）<input data-cm-asof required maxlength="40" placeholder="2026-11-25T00:00:00Z"></label>'+
   '<label>每窗天数<input data-cm-days type="number" min="3" max="730" value="90" required></label>'+
   '<label>窗口间隔（天）<input data-cm-step type="number" min="1" max="365" value="30" required></label>'+
   '<label>窗口数<input data-cm-windows type="number" min="1" max="12" value="3" required></label>'+
   '<label>最少共同样本<input data-cm-min type="number" min="3" value="20" required></label>'+
   '<button type="submit">计算滚动相关性</button></form><button type="button" data-cm-export disabled>下载 CSV</button>'+
   '<p role="status" data-cm-status></p><div data-cm-result></div>';
  parent.append(host);let choices=[];
  const clearChoices=()=>{choices=[];q('options').replaceChildren(new Option('先读取已保存快照',''));};
  q('instrument').oninput=()=>{cancel();clearChoices();say('');};
  q('form').oninput=()=>{cancel();invalidate();say('');};
  q('load').onclick=action(async send=>{
   clearChoices();const instrument=q('instrument').value.trim();
   const market=instrument.startsWith('stock:')?'stocks':instrument.startsWith('crypto:binance:')?'crypto':'';
   if(!market)return '请输入规范美股或 Binance 虚拟币标的。';
   const rows=await send('/api/research/evidence-governance/snapshots?'+new URLSearchParams({market,instrument,timeframe:'1d'}));
   choices=rows.filter(row=>row.id.startsWith('snapshot_observed_')).map(row=>({...row,instrument}));
   for(const row of choices)q('options').add(new Option(row.asOf+' · '+row.contentHash.slice(0,12),row.id));
   return choices.length?'读取到 '+choices.length+' 份保存的观察快照。':'没有可选的已保存观察快照。';
  });
  q('add').onclick=()=>{
   const chosen=choices.find(row=>row.id===q('options').value);
   if(!chosen){say('请选择一份保存快照。');return;}
   if(refs.length>=8||refs.some(row=>row.instrument===chosen.instrument)){say('最多 8 份快照，每个标的请选择一次。');return;}
   cancel();refs.push(chosen);renderRefs();invalidate();say('已加入 '+chosen.instrument+'。');
  };
  q('form').onsubmit=action(async send=>{
   invalidate();
   if(refs.length<2)return '请先加入至少两份保存快照。';
   const input={refs:refs.map(({id,contentHash,instrument})=>({id,contentHash,instrument})),
    asOf:q('asof').value.trim(),windowDays:q('days').valueAsNumber,stepDays:q('step').valueAsNumber,
    windows:q('windows').valueAsNumber,minSamples:q('min').valueAsNumber};
   const result=await send(api,input);saved={input,hash:result.contentHash};render(result);q('export').disabled=false;
   return '已读取 '+result.windows.length+' 个滚动窗口。';
  });
  q('export').onclick=action(async send=>{
   if(!saved)return;
   const file=await send(api,{...saved.input,format:'csv'},saved.hash),url=URL.createObjectURL(file),link=node('a');
   link.href=url;link.download='saved-correlation-matrix.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   return '已下载当前结果的 CSV。';
  });
  host.resetCorrelation=()=>{clearChoices();q('instrument').value='';q('form').reset();};
 }
 function sync(){
  install();if(!host)return;const next=active();host.hidden=!next;
  if(next!==context){cancel();context=next;refs=[];host.resetCorrelation();renderRefs();invalidate();say('');}
 }
 window.addEventListener('mm-workspace-context',sync);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
