(()=>{
 'use strict';
 const api='/api/analysis/position-sizing/saved';
 let panel,scope='',pending=null,choices=[];
 const root=()=>document.getElementById('market-workspace-shell');
 const current=()=>window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&root()?.dataset.workspace==='research-lab'&&
  ['stocks','crypto'].includes(root().dataset.marketScope)?root().dataset.marketScope:'';
 const el=(name,text)=>{const node=document.createElement(name);node.textContent=String(text??'');return node;};
 const q=key=>panel.querySelector('[data-ps-'+key+']');
 const status=text=>{q('status').textContent=text;};
 const abort=()=>{pending?.abort();pending=null;};
 const invalidate=()=>{abort();q('result').replaceChildren();status('');};
 function clearChoices(){choices=[];q('ref').replaceChildren(new Option('先读取保存记录',''));}
 function hold(action){
  return async event=>{
   event?.preventDefault();
   if(!current()||!panel.isConnected)return;
   abort();const signal=new AbortController(),market=scope;pending=signal;
   const send=async(url,body)=>{
    const csrf=/(?:^|;\s*)mm_csrf=([^;]+)/.exec(document.cookie)?.[1];
    const response=await fetch(url,{signal:signal.signal,cache:'no-store',credentials:'same-origin',...(body?{
     method:'POST',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':decodeURIComponent(csrf)}:{})},body:JSON.stringify(body)}:{})});
    const result=await response.json();
    if(signal.signal.aborted||pending!==signal||current()!==market)throw new DOMException('工作区已切换','AbortError');
    if(!response.ok||!result.success)throw Error(result.reason||'保存仓位预览不可用');
    return result.data;
   };
   status('正在核验保存证据…');
   try{const message=await action(send,market);if(pending===signal)status(message);}
   catch(error){if(pending===signal&&error.name!=='AbortError')status(error.message||'读取失败');}
   finally{if(pending===signal)pending=null;}
  };
 }
 function render(data){
  const out=q('result'),s=data.stats,review=el('details');
  out.replaceChildren(el('p',data.dataStatus==='ready'?'保存证据通过核验，可预览风险档位。':'保存样本不支持计算仓位。'),el('p',data.interpretation));
  if(data.amounts){
   const levels=el('dl'),fmt=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:8});
   for(const [key,title] of [['full','上限内档位'],['half','半档'],['quarter','四分之一档']]){
    const group=el('div');
    group.append(el('dt',title),el('dd',fmt.format(data.amounts[key])+' '+data.currency+' · '+fmt.format(100*data.fractions[key])+'%'));levels.append(group);
   }
   out.append(levels);
  }
  for(const reason of data.missing)out.append(el('p',reason));
  review.append(el('summary','计算口径与固定引用'),el('p','样本 '+s.samples+' · '+(s.kind==='backtest'
   ?'盈利／亏损／持平轮次 '+[data.coverage.wins,data.coverage.losses,data.coverage.neutral].join('／')
   :'评分 '+(s.brierScore??'未知')+' · 冻结基线 '+(s.baselineBrier??'未知'))),
   el('p',data.coverage.from+' 至 '+data.coverage.to+' · '+data.scope.source),
   ...data.rationale.map(message=>el('p',message)),el('p','引用 '+data.reference.id+' · '+data.reference.hash),el('p','结果 Hash：'+data.contentHash));
  out.append(review);
  const method=window.mmMethodologyReference?.(data.methodologyRef); if(method)out.append(method);
 }
 function install(){
  const parent=document.getElementById('mm-research-lab');if(panel||!parent)return;
  panel=el('details');panel.id='saved-position-sizing';panel.className='mm-data-assets';
  panel.innerHTML='<summary>证据绑定的仓位规模</summary><p>只计算已保存研究的风险档位，不创建订单。样本结束超过 90 天时不计算。</p>'+
   '<label>统计来源<select data-ps-kind><option value="backtest">已保存的限制式股票研究</option><option value="brier">已冻结的成熟概率测试集</option></select></label>'+
   '<button type="button" data-ps-load>读取统计引用</button><label>固定统计引用<select data-ps-ref></select></label>'+
   '<form data-ps-form><label>规范标的<input data-ps-instrument required maxlength="80" placeholder="stock:us:AAPL"></label>'+
   '<label>截止时间（含时区）<input data-ps-asof required maxlength="40"></label>'+
   '<label>假设资金<input data-ps-bankroll required type="number" min="0.00000001" max="1000000000000000" step="any" inputmode="decimal"></label>'+
   '<label>资金币种<input data-ps-currency required pattern="[A-Z]{3,8}" maxlength="8" placeholder="如 USD 或 USDT"></label>'+
   '<label>最大仓位（%）<input data-ps-cap required type="number" min="0.01" max="100" step="any" value="25"></label>'+
   '<label>最少样本<input data-ps-min required type="number" min="20" max="10000" value="30"></label>'+
   '<button type="submit">预览仓位档位</button></form><p role="status" data-ps-status></p><div data-ps-result></div>';
  parent.append(panel);clearChoices();
  const clear=()=>{invalidate();clearChoices();};
  q('kind').onchange=clear;
  q('ref').onchange=()=>{
   invalidate();
   const ref=choices.find(row=>row.id===q('ref').value);
   if(ref?.instrument)q('instrument').value=ref.instrument;
  };
  q('form').oninput=invalidate;
  q('load').onclick=hold(async(send,market)=>{
   q('result').replaceChildren();clearChoices();
   const data=await send(api+'/references?'+new URLSearchParams({market,kind:q('kind').value}));
   choices=data.records;
   for(const ref of choices)q('ref').add(new Option([ref.instrument,ref.frozenAt,ref.id].filter(Boolean).join(' · '),ref.id));
   return choices.length?'已读取 '+choices.length+' 条保存引用。':'当前市场没有可选的保存引用。';
  });
  q('form').onsubmit=hold(async(send,market)=>{
   q('result').replaceChildren();
   const ref=choices.find(row=>row.id===q('ref').value);
   if(!ref)return '请先明确选择一条保存引用。';
   const data=await send(api,{market,ref:{kind:q('kind').value,id:ref.id,hash:ref.hash},instrument:q('instrument').value.trim(),
    asOf:q('asof').value.trim(),bankroll:q('bankroll').valueAsNumber,currency:q('currency').value.trim(),
    maxFraction:q('cap').valueAsNumber/100,minimumSamples:q('min').valueAsNumber});
   render(data);return '已完成只读预览。';
  });
  panel.resetSizing=()=>{
   q('form').reset();q('asof').value=new Date().toISOString();q('kind').value=scope==='crypto'?'brier':'backtest';
   q('kind').options[0].disabled=scope==='crypto';q('instrument').placeholder=scope==='crypto'?'crypto:binance:BTCUSDT':'stock:us:AAPL';
   clear();
  };
 }
 function sync(){
  install();if(!panel)return;const next=current();panel.hidden=!next;
  if(scope!==next){scope=next;panel.resetSizing();}
 }
 window.addEventListener('mm-workspace-context',sync);
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync,{once:true});else sync();
})();
