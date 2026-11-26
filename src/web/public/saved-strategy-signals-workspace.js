(()=>{
 'use strict';
 const el=(tag,text)=>{const node=document.createElement(tag);node.textContent=String(text??'');return node;};
 let panel,request,active=false;
 const shell=()=>document.getElementById('market-workspace-shell');
 const visible=()=>window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&
  shell()?.dataset.workspace==='research-lab'&&shell()?.dataset.marketScope==='stocks';
 const field=name=>panel.querySelector('[data-sealed-'+name+']');
 function reset(){
  request?.abort();request=null;
  field('result').replaceChildren();field('status').textContent='';
 }
 function render(board){
  const labels={mixed:'买入与退出信号并存',entry:'现有信号一致为买入',exit:'现有信号一致为退出',none:'无可纳入汇总的新鲜信号'};
  const {coverage,summary}=board,out=field('result');
  out.append(el('p',labels[summary.agreement]+' · 买入 '+summary.entries+' · 退出 '+summary.exits),
   el('p','符合时点的策略关联 '+coverage.confirmed+' · 尚无信号 '+coverage.pending+' · 未知或无法核验 '+coverage.unknown+' · 超过 7 天 '+coverage.stale));
  if(board.status==='unknown'||board.status==='partial')out.append(el('p','旧记录缺少当时保存的凭证，或引用已不可核验。缺失证据不计入汇总。'));
  if(coverage.snapshotBudgetExceeded)out.append(el('p','本次达到快照核验上限，未核验的信号不计入汇总。'));
  if(!board.strategies.length&&board.status==='empty')out.append(el('p','所选标的和周期在该时点没有可汇总的封存信号。'));
  if(board.strategies.length){
   const list=el('ul');
   for(const row of board.strategies){
    const item=el('li'),detail=el('details');
    item.append(el('strong',(row.action==='entry'?'买入信号':'退出信号')+(row.stale?' · 已过期，不计入汇总':'')),el('p','保存时间：'+row.savedAt));
    detail.className='mm-sealed-signal-evidence';
    detail.append(el('summary','查看固定版本与来源'),
     el('p','策略 '+row.strategyId+' · '+row.strategyVersion),
     el('p','流水线 '+row.qualification.id+' · '+row.qualification.hash),
     el('p','验证折 '+row.qualification.folds.map(n=>n+1).join('、')+' · 确认时间 '+row.confirmedAt),
     el('p','行情来源 '+row.source+' · '+row.snapshot.id+' · '+row.snapshot.hash),
     el('p','信号凭证 '+row.signalId+' · '+row.signalHash));
    item.append(detail);list.append(item);
   }
   out.append(list);
  }
  const meta=el('details');meta.append(el('summary','汇总口径'),el('p','每个策略取同一周期最近一条可核验记录。策略确认前的观察不会补记，退出信号不表示开空。验证折完成不表示盈利，封存窗口没有评分。'),el('p','截止 '+board.asOf+' · 结果 Hash：'+board.contentHash));out.append(meta);
 }
 function install(){
  const parent=document.getElementById('mm-research-lab');if(panel||!parent)return;
  panel=el('details');panel.id='saved-strategy-signals';panel.className='mm-data-assets';
  panel.innerHTML='<summary>封存策略信号汇总</summary><p>按截止时点查看已确认策略实际保存的前向信号。旧记录缺凭证时显示未知。</p>'+
   '<form><label>规范美股标的<input data-sealed-instrument required maxlength="29" placeholder="stock:us:AAPL"></label>'+
   '<label>策略周期<select data-sealed-timeframe><option>5m</option><option>15m</option><option>1h</option><option selected>1d</option></select></label>'+
   '<label>截止时间（含时区，可留空）<input data-sealed-time maxlength="40" placeholder="当前时间"></label>'+
   '<button type="submit">查看封存信号</button></form><p role="status" data-sealed-status></p><div data-sealed-result></div>';
  parent.append(panel);
  const form=panel.querySelector('form');form.oninput=reset;
  form.onsubmit=async event=>{
   event.preventDefault();
   if(!visible())return;
   reset();const controller=new AbortController();request=controller;
   const params=new URLSearchParams({market:'stocks',instrument:field('instrument').value.trim(),timeframe:field('timeframe').value});
   if(field('time').value.trim())params.set('asOf',field('time').value.trim());
   field('status').textContent='正在核验保存证据…';
   try{
    const result=await fetch('/api/analysis/signals/saved?'+params,{signal:controller.signal,credentials:'same-origin',cache:'no-store'});
    const body=await result.json();
    if(request!==controller||!visible())return;
    if(!result.ok||!body.success)throw Error(body.reason||'封存信号不可用');
    render(body.data);field('status').textContent='已读取保存信号。';
   }catch(error){
    if(request===controller&&visible())field('status').textContent=error.message||'读取失败，可重试。';
   }finally{if(request===controller)request=null;}
  };
 }
 function sync(){
  install();if(!panel)return;
  const next=visible();panel.hidden=!next;
  if(next!==active){active=next;reset();}
 }
 window.addEventListener('mm-workspace-context',sync);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
