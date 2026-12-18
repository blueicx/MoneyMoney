'use strict';
window.installDeskBrief=function({api,el,button,option,rootUrl,market,get}){
 const panel=get('desk-brief'),cards=get('brief-cards'),tools=get('brief-tools'),notice=get('brief-notice'),account=get('brief-account');
 const titles={market:'市场环境与轮动',charts:'联动看盘',risk:'组合风险雷达',thesis:'投资逻辑追踪',alerts:'策略失效预警',events:'事件与复查'};
 const prefs='mm-brief-order-v1',ids=Object.keys(titles);
 const fmt=n=>Number.isFinite(n)?(n>0?'+':'')+n.toFixed(2)+'%':'未知';
 const date=t=>new Date(t).toISOString().slice(0,10);
 const link=(text,url)=>{const a=el('a',text);a.href=url;return a;};
 const action=(label,fn)=>{const b=button(label);b.onclick=fn;return b;};
 let revision=0,order=ids.slice(),focused=null,redrawCharts=null;
 get('desk-theme').addEventListener('change',()=>redrawCharts?.());
 try{
  const stored=JSON.parse(localStorage.getItem(prefs));
  if(Array.isArray(stored)&&stored.length===ids.length&&ids.every(k=>stored.includes(k)))order=stored;
 }catch{}
 function focus(key){
  focused=key;
  document.body.classList.toggle('brief-focused',!!key);
  for(const section of cards.children){
   section.hidden=!!key&&section.dataset.key!==key;
   section.querySelector('[data-focus]').textContent=key?'退出专注':'专注';
   section.querySelectorAll('[data-shift]').forEach(n=>n.hidden=!!key);
  }
 }
 function clear(){
  revision++;redrawCharts=null;focus(null);cards.replaceChildren();tools.replaceChildren();notice.textContent='';
 }
 function arrange(){
  for(const [i,key] of order.entries()){
   const section=get('brief-'+key);
   section.querySelector('[data-shift="-1"]').disabled=i===0;
   section.querySelector('[data-shift="1"]').disabled=i===order.length-1;
   cards.append(section);
  }
 }
 function card(key){
  const section=el('section',undefined,'card stack'),bar=el('div',undefined,'row');
  section.id='brief-'+key;section.dataset.key=key;bar.append(el('h3',titles[key]));
  const toggle=action('专注',()=>{focus(focused?null:key);toggle.focus();});
  toggle.dataset.focus='';bar.append(toggle);
  for(const step of [-1,1]){
   const shift=action(step<0?'↑':'↓',()=>{
    const i=order.indexOf(key),j=i+step;
    if(j<0||j>=order.length)return;
    [order[i],order[j]]=[order[j],order[i]];arrange();
    try{localStorage.setItem(prefs,JSON.stringify(order));}catch{}
    (shift.disabled?toggle:shift).focus();
   });
   shift.dataset.shift=step;shift.setAttribute('aria-label',(step<0?'上移':'下移')+titles[key]);bar.append(shift);
  }
  section.append(bar);cards.append(section);return section;
 }
 function linkedCharts(section,windows){
  if(windows.length<2){section.append(el('p','至少需要两个有保存日线的不同自选。','muted'));return;}
  const controls=el('div',undefined,'row'),count=el('select'),selection=el('div',undefined,'row');
  count.setAttribute('aria-label','联动图数');
  for(const n of [2,4,6]){const o=option(n,n+' 图');o.disabled=n>windows.length;count.append(o);}
  const plots=el('div',undefined,'brief-plots'),cursor=el('input'),at=el('strong');
  cursor.type='range';cursor.min=0;cursor.step=1;cursor.setAttribute('aria-label','联动日期');
  controls.append(count,at);section.append(controls,selection,cursor,plots,el('small','收盘价按 UTC 日期联动，各图独立纵轴。拖动日期或用方向键，空缺不插值。'));
  function draw(){
   const selected=[...selection.children].map(s=>windows[Number(s.value)]);
   const dates=[...new Set(selected.flatMap(w=>w.points.map(p=>date(p.at))))].sort();
   cursor.max=dates.length-1;cursor.value=dates.length-1;
   plots.replaceChildren();
   const lines=selected.map(w=>{
    const block=el('div',undefined,'stack'),label=el('strong'),canvas=el('canvas');
    canvas.width=640;canvas.height=190;canvas.setAttribute('aria-hidden','true');
    const prices=w.points.map(p=>p.close),min=Math.min(...prices),max=Math.max(...prices);
    const adjustment={'unadjusted':'未复权','split-adjusted':'拆股调整','forward-adjusted':'前复权'}[w.reference.adjustment]||'口径未知';
    block.append(el('small',w.instrument+' · '+w.reference.currency+' · '+adjustment),label,canvas,
     el('small','窗口价格范围 '+min.toLocaleString()+'–'+max.toLocaleString()));plots.append(block);
    const byDay=new Map(w.points.map(p=>[date(p.at),p.close]));
    const x=i=>12+616*i/Math.max(1,dates.length-1);
    const y=p=>max===min?95:174-158*(p-min)/(max-min);
    const c=canvas.getContext('2d');
    canvas.onpointerdown=e=>{const rect=canvas.getBoundingClientRect();
     cursor.value=Math.round(((e.clientX-rect.left)*640/rect.width-12)/616*(dates.length-1));sync();};
    return i=>{
     const price=byDay.get(dates[i]);
     label.textContent=price===undefined?'当日无样本':String(price);
     c.clearRect(0,0,640,190);c.strokeStyle=getComputedStyle(canvas).color;c.lineWidth=3;
     c.beginPath();let previous=false;
     dates.forEach((d,j)=>{const v=byDay.get(d);
      if(v===undefined){previous=false;return;}
      if(previous)c.lineTo(x(j),y(v));else c.moveTo(x(j),y(v));
      c.fillStyle=c.strokeStyle;c.fillRect(x(j)-2,y(v)-2,4,4);previous=true;});
     c.stroke();c.lineWidth=2;c.beginPath();c.moveTo(x(i),0);c.lineTo(x(i),190);c.stroke();
     if(price!==undefined){c.beginPath();c.arc(x(i),y(price),7,0,Math.PI*2);c.fill();}
    };
   });
   function sync(){const i=Number(cursor.value);at.textContent=dates[i];cursor.setAttribute('aria-valuetext',dates[i]);lines.forEach(drawLine=>drawLine(i));}
   cursor.oninput=sync;redrawCharts=sync;sync();
  }
  function select(){
   selection.replaceChildren();
   for(let i=0;i<Number(count.value);i++){
    const s=el('select');s.setAttribute('aria-label','图 '+(i+1)+' 标的');
    windows.forEach((w,k)=>s.append(option(k,w.instrument)));s.value=i;selection.append(s);
    s.onchange=()=>{const same=[...selection.children].find(other=>other!==s&&other.value===s.value);
     if(same)same.value=s.dataset.previous;
     for(const other of selection.children)other.dataset.previous=other.value;draw();};
    s.dataset.previous=s.value;
   }
   draw();
  }
  count.onchange=select;select();
 }
 function render({report:r,html}){
  const download=(ext,body)=>{
   const url=URL.createObjectURL(new Blob([body],{type:ext==='html'?'text/html;charset=utf-8':'application/json'}));
   const a=link('下载',url);a.download='MoneyMoney-'+r.market+'-'+r.day+'.'+ext;a.click();
   setTimeout(()=>URL.revokeObjectURL(url),10000);
  };
  tools.append(action('下载 HTML',()=>download('html',html)),action('下载 JSON',()=>download('json',JSON.stringify(r,null,2))),
   action('恢复排列',()=>{order=ids.slice();arrange();try{localStorage.removeItem(prefs);}catch{}}));
  const moves=card('market');
  moves.append(el('small',r.methodology));
  for(const group of r.groups){
   moves.append(el('strong',group.currency+' · '+group.source+' · '+group.adjustment));
   for(const id of group.instruments){
    const w=r.windows.find(row=>row.instrument===id),ref=w.reference;
    const bar=el('div',undefined,'stack divider');
    const proof='/api/research/evidence-governance/proof?'+new URLSearchParams({market:r.market,instrument:id,timeframe:'1d',snapshotId:ref.id});
    bar.append(link(id+' · '+({up:'上涨',down:'下跌',range:'区间'}[w.regime]||'趋势未知'),proof),
     el('span','20 段 '+fmt(w.returnPct)+' · 回撤 '+fmt(w.drawdownPct)+' · 活跃度 '+fmt(w.activityChangePct)),
     el('small',date(w.points[0].at)+' 至 '+date(w.points.at(-1).at)+' · '+w.points.length+' 个样本'));
    if(w.activityChangePct!==null){
     const meter=el('meter');meter.min=-100;meter.max=100;meter.value=Math.min(100,w.activityChangePct);
     meter.setAttribute('aria-label',id+' 活跃度变化（±100% 截断）');bar.append(meter);
    }
    moves.append(bar);
   }
  }
  if(!r.windows.length)moves.append(el('p','无可核验的自选日线。'));
  for(const m of r.missing)moves.append(el('small',m.instrument+' · '+m.reason));
  linkedCharts(card('charts'),r.windows);
  const risk=card('risk'),p=r.risk;
  if(!p)risk.append(el('p','填写独立模拟账本编号后重新生成，查看可用现金与持仓集中度。','muted'));
  else{
   risk.append(el('strong',p.accountId+' · v'+p.revision+' · '+p.currency),el('p','可用现金 '+p.availableCash+' · 冻结 '+p.frozenCash),
    el('p','最大持仓占比 '+(p.largestPct===null?'未知':p.largestPct.toFixed(2)+'%')+' · 单仓上限 '+p.maxPositionAmount));
   for(const row of p.positions)risk.append(el('p',row.instrument+' · '+(row.value??'估值未知')+(row.overLimit?' · 超过上限':'')));
   risk.append(el('small',p.reason));
  }
  const thesis=card('thesis');
  const thesisLabels={invalidation_observed:'已记录失效条件',conditions_observed:'已选条件已人工核对',unknown:'尚不能判断'};
  for(const row of r.theses?.rows??[])thesis.append(link(row.title+' · '+(thesisLabels[row.thesis.summary]||'未知')+
   (row.thesis.affected?' · '+row.thesis.affected+' 项条件需复查':''),
   '/research-daily?'+new URLSearchParams({market:r.market,project:row.id,thesis:row.thesis.version})));
  if(!r.theses?.rows.length)thesis.append(el('p','当前可读范围内暂无已保存论点。'));
  if(r.theses?.reason)thesis.append(el('small',r.theses.reason));
  const alerts=card('alerts'),labels={evidence_changed:'口径变化',needs_review:'引用变化，原判断待复查',potential_deterioration:'可能退化',distribution_shift:'分布变化',
   insufficient:'样本不足',retrospective_only:'仅可事后对照',no_threshold_crossed:'未越过阈值'};
  alerts.append(el('small',r.diagnoses===null?'诊断记录不可读取':'已保存 '+r.diagnoses+' 条，显示最近 20 条。仅供人工复查。'));
  for(const a of r.alerts)alerts.append(el('p',a.instrument+' · '+labels[a.status]+' · '+date(a.at)));
  alerts.append(link('打开行动中心',rootUrl('action-center')));
  const events=card('events');
  for(const s of [r.events,r.reviews]){
   if(s.reason)events.append(el('small',s.reason));
   for(const row of s.rows)events.append(el('p',row.title));
  }
  if(!r.events.rows.length&&!r.reviews.rows.length)events.append(el('p','已读范围暂无记录。'));
  arrange();notice.textContent=r.day+' · 自选覆盖 '+r.windows.length+' / '+(r.watched??'未知')+' · '+r.contentHash.slice(0,12);
 }
 account.oninput=clear;
 panel.addEventListener('toggle',()=>{if(!panel.open)focus(null);});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&focused){const id=focused;focus(null);get('brief-'+id).querySelector('[data-focus]').focus();}});
 get('brief-form').onsubmit=async e=>{
  e.preventDefault();clear();
  const current=revision,query=new URLSearchParams({market:market.value});
  if(account.value.trim())query.set('account',account.value.trim());
  notice.textContent='正在核对保存证据…';
  try{
   const data=await api('/brief?'+query);
   if(current!==revision||data.report.market!==market.value)return;
   render(data);
  }catch(error){if(current===revision){clear();notice.textContent=error.message;}}
 };
 return {clear};
};
