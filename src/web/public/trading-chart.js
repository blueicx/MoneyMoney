/* Shared, source-neutral viewport and trading chart interaction. No orders or generated prices. */
(function () {
  'use strict';
  const views=new WeakMap(),mounts=new WeakMap(),activeMounts=new Set();
  function mergeHistory(current,incoming,before){
    const valid=row=>Number.isFinite(row.time)&&[row.open,row.high,row.low,row.close,row.volume].every(Number.isFinite)&&Math.min(row.open,row.high,row.low,row.close)>0&&row.volume>=0&&row.high>=Math.max(row.open,row.close,row.low)&&row.low<=Math.min(row.open,row.close,row.high);
    const page=(incoming||[]).filter(row=>valid(row)&&(before==null||row.time<before)),all=before==null?[...current,...page]:[...page,...current],byTime=new Map();
    for(const row of all)if(valid(row))byTime.set(row.time,row);
    return [...byTime.values()].sort((a,b)=>a.time-b.time).slice(-2000);
  }
  function createView(){return {count:60,follow:true,anchor:null};}
  function scalePrice(s,delta){s.priceScale=Math.max(.25,Math.min(8,(s.priceScale||1)*Math.exp(Math.max(-200,Math.min(200,delta))/150)));}
  function resetPrice(s){if(s)delete s.priceScale;}
  function priceRange(s,minP,maxP){const mid=(minP+maxP)/2,half=(maxP-minP||Math.abs(mid)*.01||1)*(s?.priceScale||1)/2;return {minP:mid-half,maxP:mid+half};}
  function supportResistanceLineLayout(data,geometry){
    const min=Number(geometry?.minP),max=Number(geometry?.maxP),height=Number(geometry?.priceH),top=Number(geometry?.padT||0);
    if(!Number.isFinite(min)||!Number.isFinite(max)||max<=min||!Number.isFinite(height)||height<=0)return [];
    const rows=[...(Array.isArray(data?.supports)?data.supports:[]),...(Array.isArray(data?.resistances)?data.resistances:[])],seen=new Set();
    return rows.filter(row=>row&&(row.type==='support'||row.type==='resistance')&&row.price!=null&&Number.isFinite(Number(row.price))&&Number(row.price)>0&&Number(row.price)>=min&&Number(row.price)<=max)
      .map(row=>{const price=Number(row.price),key=row.type+':'+price;if(seen.has(key))return null;seen.add(key);return {type:row.type,price,y:top+(max-price)/(max-min)*height,touches:Number.isFinite(Number(row.touches))?Math.max(0,Math.floor(Number(row.touches))):0,strength:Number.isFinite(Number(row.strength))?Math.max(0,Math.min(100,Number(row.strength))):null};})
      .filter(Boolean).sort((a,b)=>Math.abs(a.price-(min+max)/2)-Math.abs(b.price-(min+max)/2)).slice(0,8);
  }
  function pivotLevels(input,options={}){
    const lookback=Math.max(2,Math.min(10,Math.floor(Number(options.lookback)||3))),tolerancePct=Math.max(.01,Math.min(3,Number(options.tolerancePct)||.35));
    const rawAsOf=options.asOf,asOf=rawAsOf==null?Infinity:(typeof rawAsOf==='number'?rawAsOf:Date.parse(String(rawAsOf)));
    const empty={supports:[],resistances:[],pivots:[],currentPrice:null,asOf:null,lookback,reason:'confirmed Pivot data is insufficient'};
    if(!Array.isArray(input)||!Number.isFinite(asOf)&&asOf!==Infinity)return {...empty,reason:'invalid asOf'};
    const source=asOf===Infinity?input:input.filter(row=>Number(row?.time)<=asOf);
    const bars=source.slice(-500).map(row=>({time:Number(row?.time),open:Number(row?.open),high:Number(row?.high),low:Number(row?.low),close:Number(row?.close),volume:Number(row?.volume??0)}));
    if(bars.some((row,index)=>![row.time,row.open,row.high,row.low,row.close,row.volume].every(Number.isFinite)||row.time<=0||row.low<=0||row.volume<0||row.high<Math.max(row.open,row.close,row.low)||row.low>Math.min(row.open,row.close,row.high)||(index>0&&row.time<=bars[index-1].time)))return {...empty,reason:'invalid or unordered OHLCV'};
    const pivots=[];
    // The right-hand window is not sufficient by itself: one later bar must
    // exist, proving that its final candle has closed before confirmation.
    const confirmedThrough=bars.length-2;
    for(let index=lookback;index+lookback<=confirmedThrough;index++){
      let high=true,low=true;
      for(let offset=index-lookback;offset<=index+lookback;offset++){
        if(offset===index)continue;
        if(bars[offset].high>=bars[index].high)high=false;
        if(bars[offset].low<=bars[index].low)low=false;
      }
      if(high)pivots.push({type:'resistance',price:bars[index].high,pivotTime:bars[index].time,confirmedAt:bars[index+lookback+1].time,index,confirmedIndex:index+lookback,volume:bars[index].volume});
      if(low)pivots.push({type:'support',price:bars[index].low,pivotTime:bars[index].time,confirmedAt:bars[index+lookback+1].time,index,confirmedIndex:index+lookback,volume:bars[index].volume});
    }
    const currentPrice=bars.at(-1)?.close??null;if(currentPrice==null)return {...empty,reason:'confirmed Pivot data is insufficient'};
    const span=Math.max(bars.at(-1).time-bars[0].time,1),maxVolume=Math.max(1,...bars.map(row=>row.volume));
    const levelsFor=type=>{
      const groups=[];
      pivots.filter(point=>point.type===type).sort((a,b)=>a.price-b.price).forEach(point=>{
        const group=groups.at(-1),average=group?group.points.reduce((sum,item)=>sum+item.price,0)/group.points.length:0;
        if(group&&Math.abs(point.price-average)/average*100<=tolerancePct)group.points.push(point);else groups.push({points:[point]});
      });
      return groups.map(group=>{
        const points=group.points,price=points.reduce((sum,item)=>sum+item.price,0)/points.length,last=points.reduce((best,item)=>item.pivotTime>best.pivotTime?item:best,points[0]);
        const freshness=Math.max(0,1-(bars.at(-1).time-last.pivotTime)/span),volume=Math.min(1,points.reduce((sum,item)=>sum+item.volume,0)/maxVolume);
        return {type,price:Number(price.toFixed(8)),touches:points.length,lastTouchTime:last.pivotTime,lastConfirmedAt:last.confirmedAt,strength:Math.min(100,Math.round(points.length*12+freshness*28+volume*20)),distancePct:Number(((price-currentPrice)/currentPrice*100).toFixed(2)),pivots:points.map(({pivotTime,confirmedAt,price:pivotPrice,index,confirmedIndex})=>({pivotTime,confirmedAt,price:pivotPrice,index,confirmedIndex}))};
      }).filter(level=>type==='support'?level.price<=currentPrice:level.price>=currentPrice).sort((a,b)=>b.strength-a.strength).slice(0,5);
    };
    return {supports:levelsFor('support'),resistances:levelsFor('resistance'),pivots,currentPrice,asOf:bars.at(-1).time,lookback,reason:pivots.length?'': '当前图表历史内未找到已确认 Pivot'};
  }
  function drawSupportResistance(ctx,lines,geometry){
    if(!ctx||!Array.isArray(lines)||!geometry)return 0;let drawn=0;
    const theme=ctx.canvas&&typeof getComputedStyle==='function'?getComputedStyle(ctx.canvas):null;
    const supportColor=theme?.getPropertyValue('--green').trim()||'#22c55e',resistanceColor=theme?.getPropertyValue('--red').trim()||'#ef4444';
    for(const line of lines){if(!Number.isFinite(line.y)||line.y<geometry.padT||line.y>geometry.padT+geometry.priceH)continue;
      ctx.save?.();ctx.globalAlpha=.58;ctx.strokeStyle=line.type==='support'?supportColor:resistanceColor;ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=1;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(geometry.padL,line.y);ctx.lineTo(geometry.W-geometry.padR,line.y);ctx.stroke();ctx.setLineDash([]);ctx.font='10px system-ui';ctx.textAlign='left';ctx.textBaseline='bottom';ctx.fillText((line.type==='support'?'S':'R')+' '+fmt(line.price),geometry.padL+4,line.y-2);ctx.restore?.();drawn++;
    }
    return drawn;
  }
  const intervals={'1m':60000,'3m':180000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000,'1d':86400000,'1w':604800000};
  function cursorIndexAtTime(rows,time,interval){
    if(!Array.isArray(rows)||!Number.isFinite(time))return null;
    const exact=rows.findIndex(row=>row.time===time);if(exact>=0)return exact;
    const duration=intervals[interval];if(!duration)return null;
    const index=rows.findIndex((row,i)=>Number.isFinite(row.time)&&time>=row.time&&time<Math.min(row.time+duration,rows[i+1]?.time??Infinity));return index>=0?index:null;
  }
  function validCursorContext(context){return context&&({stocks:/^stock:(?:us|cn):[A-Z0-9.-]+$/,crypto:/^crypto:[a-z0-9-]+:[A-Z0-9_-]+$/}[context.market]?.test(context.group));}
  function getCursor(canvas){const m=mounts.get(canvas);return {time:m?.hover!=null?m.info?.rows[m.hover]?.time??null:null,sharedTime:m?.sharedTime??null};}
  function temporalEvidenceRows(rows){return (rows||[]).map((row,index)=>{
    const explicit=typeof row.closedAt==='number'&&Number.isFinite(row.closedAt)&&row.closedAt>=row.time?row.closedAt:null;
    const next=typeof rows[index+1]?.time==='number'&&rows[index+1].time>row.time?rows[index+1].time:null;
    const closeTime=explicit??next;
    return {time:row.time,value:row.close,closeTime,closed:closeTime!==null&&row.closed!==false};
  });}
  function getTemporalSeries(canvas){const i=mounts.get(canvas)?.info,context=i?.syncContext;if(!i||!validCursorContext(context))return null;return {market:context.market,instrument:context.group,timeframe:i.interval,source:i.source||'图表来源未声明',points:temporalEvidenceRows(i.full)};}
  function navigateClosedEvidence(canvas,request){
    const m=mounts.get(canvas),series=getTemporalSeries(canvas),view=views.get(canvas);
    if(!m||!series||!view||series.market!==request?.market||series.instrument!==request.instrument||series.timeframe!==request.timeframe||!Number.isFinite(request.asOf))return false;
    const point=series.points.find(row=>row.time===request.time&&row.closed&&row.closeTime<=request.asOf);if(!point)return false;
    if(!applySavedView(canvas,{...view,follow:false,anchor:point.time},view.key))return false;
    const refreshed=mounts.get(canvas);refreshed.hover=cursorIndexAtTime(refreshed.info.rows,point.time,series.timeframe);refreshed.sharedTime=point.time;refreshed.crossY=null;queuePaint(refreshed);return true;
  }
  function pickCandle(canvas,clientX){const m=mounts.get(canvas),g=m?.info?.geometry,r=canvas.getBoundingClientRect();if(!g||!r.width)return null;const x=(clientX-r.left)*g.W/r.width;if(x<g.padL||x>=g.W-g.padR)return null;return m.info.rows[Math.floor((x-g.padL)/(g.W-g.padL-g.padR)*m.info.rows.length)]||null;}
  function publishCursor(m){
    if(!m.localCursor)return;m.localCursor=false;const context=m.info?.syncContext;if(!validCursorContext(context))return;
    window.dispatchEvent(new CustomEvent('mm-chart-shared-cursor',{detail:{...context,time:getCursor(m.info.canvas).time,canvas:m.info.canvas}}));
  }
  window.addEventListener?.('mm-chart-shared-cursor',event=>{
    const from=event.detail;if(!validCursorContext(from)||from.time!==null&&!Number.isFinite(from.time)||document.hidden)return;
    for(const canvas of document.querySelectorAll('canvas[data-chart-sync-group]')){const m=mounts.get(canvas),context=m?.info?.syncContext;if(!m||canvas===from.canvas||!m.host.getClientRects().length||context?.market!==from.market||context?.group!==from.group)continue;
      m.hover=from.time===null?null:cursorIndexAtTime(m.info.rows,from.time,m.info.interval);m.sharedTime=from.time;m.crossY=null;m.localCursor=false;queuePaint(m);
    }
  });
  function paperMarkersFor(markers,rows,market,instrument,interval,asOf=Infinity){
    const width=intervals[interval];if(!width)return [];
    return (markers||[]).flatMap(marker=>{
      if(!marker.orderId||!marker.signalId||!marker.snapshotId||!marker.accountId||marker.market!==market||marker.instrument!==instrument||!Number.isFinite(marker.time)||marker.time>asOf||!Number.isFinite(marker.price)||marker.price<=0)return [];
      if(market==='prediction'&&(marker.side==='SELL'? !['YES','NO'].includes(marker.outcome):!['YES','NO'].includes(marker.side)||marker.outcome!==marker.side))return [];
      const index=rows.findIndex(row=>marker.time>=row.time&&marker.time<row.time+width);
      return index<0?[]:[{...marker,index}];
    });
  }
  function verifyPaperEvidenceEnvelope(marker,body){
    const row=body?.data,fields=row?.fields;if(body?.success===false||body?.market!==marker.market||body?.instrument!==marker.instrument||row?.id!==marker.snapshotId||!/^rs_[a-f0-9]{64}$/.test(row?.id||'')||row.id!=='rs_'+row.hash||!fields||typeof fields!=='object')return false;
    const captured=Date.parse(row.at),dataAt=Date.parse(fields.dataAt);
    return Number.isFinite(captured)&&captured<=marker.time&&Number.isFinite(dataAt)&&dataAt<=marker.time+5000;
  }
  function verifyPaperExecutionEvidenceEnvelope(marker,body){
    const row=body?.data,decision=row?.decision,snapshot=row?.snapshot,fields=snapshot?.fields;
    if(body?.success===false||body?.market!==marker.market||body?.instrument!==marker.instrument||row?.market!==marker.market||row?.instrument!==marker.instrument||row?.orderId!==marker.orderId||row?.accountId!==marker.accountId||row?.signalId!==marker.signalId||row?.snapshotId!==marker.snapshotId)return false;
    const sideMatches=marker.market==='prediction'?(decision?.action==='BUY'?['YES','NO'].includes(marker.side)&&decision.side===marker.side&&marker.outcome===marker.side:marker.side==='SELL'&&['YES','NO'].includes(marker.outcome)&&decision.side===marker.outcome):decision?.action===marker.side;
    if(!marker.runnerId||decision?.id!==marker.signalId||decision.runnerId!==marker.runnerId||decision.orderId!==marker.orderId||decision.market!==marker.market||decision.instrument!==fields?.instrument||!['BUY','SELL'].includes(decision.action)||!sideMatches)return false;
    if(snapshot?.id!==marker.snapshotId||!/^rs_[a-f0-9]{64}$/.test(snapshot.id||'')||snapshot.id!=='rs_'+snapshot.hash||decision.snapshotHash!==snapshot.hash||fields?.market!==marker.market||!fields.instrument||typeof fields!=='object')return false;
    const type=({stocks:'stock',options:'option',crypto:'crypto',prediction:'prediction'})[marker.market];
    const venue=({stocks:'us',options:'us',crypto:'binance',prediction:'predictfun'})[marker.market];
    const symbol=String(fields.instrument).toUpperCase();
    if(!type||marker.instrument!==`${type}:${venue}:${symbol}`)return false;
    const fillAt=Number(marker.time),decisionAt=Date.parse(decision.at),snapshotAt=Date.parse(snapshot.at),dataAt=Date.parse(fields.dataAt);
    if(!Number.isFinite(fillAt)||!Number.isFinite(decisionAt)||!Number.isFinite(snapshotAt)||!Number.isFinite(dataAt)||decisionAt>fillAt||snapshotAt>fillAt||dataAt>fillAt+5000)return false;
    const notAfterFill=value=>value==null||value===''||(Number.isFinite(Date.parse(String(value)))&&Date.parse(String(value))<=fillAt+5000);
    if(!notAfterFill(fields.quote?.fetchedAt))return false;
    for(const list of [fields.evidence,decision.evidence])if(Array.isArray(list)&&list.some(item=>!notAfterFill(item?.dataAt)||!notAfterFill(item?.retrievedAt)))return false;
    return Array.isArray(decision.riskChecks)&&Array.isArray(decision.signals);
  }
  function formatPaperExecutionEvidence(marker,body){
    const row=body.data,decision=row.decision,fields=row.snapshot.fields,quote=fields.quote||{};
    const lines=['成交决策：'+decision.action+' · '+String(decision.reason||'未记录原因').slice(0,500),'策略版本：'+String(decision.strategyVersion||'未关联'),'信号：'+(decision.signals.length?decision.signals.slice(0,10).map(item=>String(item).slice(0,240)).join('；'):'无独立信号说明'),
      '风控检查：'+(decision.riskChecks.length?decision.riskChecks.slice(0,12).map(item=>`${String(item.name)} ${item.passed===true?'通过':'未通过'}${item.reason?'：'+String(item.reason).slice(0,240):''}`).join('；'):'未记录'),
      '来源：'+String(fields.source||decision.source||'未知'),'状态：'+String(fields.status||decision.dataStatus||'未知'),'数据时间：'+String(fields.dataAt),'决策/快照时间：'+String(decision.at)+' / '+String(row.snapshot.at),'成交时参考价：'+fmt(Number(fields.price))];
    const bid=Number(quote.bestBid),ask=Number(quote.bestAsk);if(Number.isFinite(bid)||Number.isFinite(ask))lines.push('盘口：买一 '+fmt(bid)+' · 卖一 '+fmt(ask));
    if(Number.isFinite(Number(fields.rsi14)))lines.push('RSI14：'+fmt(Number(fields.rsi14)));
    if(Number.isFinite(Number(fields.sma10)))lines.push('SMA10：'+fmt(Number(fields.sma10)));
    if(Array.isArray(decision.evidence)&&decision.evidence.length)lines.push('决策来源明细：'+decision.evidence.slice(0,10).map(item=>`${String(item.dataset)} · ${String(item.source)} · ${String(item.status)} · 数据 ${String(item.dataAt||'未知')} · 抓取 ${String(item.retrievedAt||'未知')}${item.reason?' · '+String(item.reason).slice(0,180):''}`).join('\n'));
    if(row.quality){const q=row.quality,known=value=>typeof value==='number'&&Number.isFinite(value)?fmt(value):'未关联';
      lines.push('模拟成交质量：决策至成交 '+known(q.decisionToFillMs)+' ms · 源报价年龄 '+known(q.quoteAgeAtFillMs)+' ms',
        '相对决策参考价不利偏移 '+known(q.adverseMoveBps)+' bps · 已知报价价差 '+known(q.quoteSpreadBps)+' bps',
        '记录费用 USD '+known(q.feeUsd)+' · 记录滑点 USD '+known(q.slippageUsd)+' · 成本合计 USD '+known(q.recordedCostsUsd),
        '提交时报价：未关联 · 后续表现：未关联',String(q.reason||''));
    }
    lines.push('快照 SHA-256：'+String(row.snapshot.hash));return lines.join('\n');
  }
  function abortPaperEvidence(p){for(const controller of p?.evidenceControllers||[])controller.abort();if(p)p.evidenceControllers=new Set();}
  function statusFor(info,bar,now){
    const source=Number(info.sourceTime),age=now-source,ttl=info.staleAfterMs??60000;
    const freshness=Number.isFinite(source)&&source>0&&age>=-5000?(age>ttl?'stale':'fresh'):'unknown';
    const evidence=info.sessionEvidence;
    const closed=evidence?.state==='closed'&&typeof evidence.source==='string'&&evidence.source.length>0&&Number.isFinite(evidence.at)&&Math.abs(now-evidence.at)<=ttl;
    return {connection:info.connection||'snapshot',freshness,candle:!info.interactive?'historical':bar?.closed===true?'completed':!intervals[info.interval]?'unknown':bar?.time+intervals[info.interval]<=now?'completed':'forming',session:closed?'closed':'waiting'};
  }
  function restoreView(input){
    const s=createView();if(!input||typeof input!=='object')return s;
    if(Number.isFinite(input.count))s.count=Math.max(15,Math.min(300,Math.round(input.count)));
    if(input.follow===false&&Number.isFinite(input.anchor)){s.follow=false;s.anchor=input.anchor;}
    s.timeZone='local';if(input.timeZone==='exchange')s.timeZone='exchange';else if(typeof input.timeZone==='string'&&input.timeZone!=='local'){try{new Intl.DateTimeFormat('zh-CN',{timeZone:input.timeZone});s.timeZone=input.timeZone;}catch{}}
    if(Number.isFinite(input.priceScale)&&input.priceScale>=.25&&input.priceScale<=8)s.priceScale=input.priceScale;
    return s;
  }
  function snapshotView(canvas){const s=views.get(canvas);return s?{...restoreView(s)}:null;}
  function applySavedView(canvas,input,identity){const old=views.get(canvas);if(!old||old.key!==identity)return false;const restored={...restoreView(input),key:old.key};views.set(canvas,restored);persist(restored);mounts.get(canvas)?.info?.redraw();return true;}
  function persist(s){try{if(s?.key)window.sessionStorage?.setItem('mm-chart-view:'+s.key,JSON.stringify(restoreView(s)));}catch{}}
  function scheduleFrame(m,fn,hidden,request){if(hidden()||m.framePending)return;m.framePending=true;request(()=>{m.framePending=false;if(!hidden())fn();});}
  function queuePaint(m,redraw){m.needsRedraw=m.needsRedraw||redraw;scheduleFrame(m,()=>{const full=m.needsRedraw;m.needsRedraw=false;if(full)m.info?.redraw();else paint(m);},()=>document.hidden||!m.host.getClientRects().length,requestAnimationFrame);}
  function timeLabel(time,i,s){const zone=s?.timeZone==='exchange'?i.exchangeTimeZone:s?.timeZone;try{return new Date(time).toLocaleString('zh-CN',zone&&zone!=='local'?{timeZone:zone}:undefined);}catch{return new Date(time).toLocaleString();}}
  const axisFormats=new Map();
  function axisLabel(time,info={},state={},firstTime=time){
    const zone=state.timeZone==='exchange'?info.exchangeTimeZone:state.timeZone;
    const timezone=zone&&zone!=='local'?zone:undefined;
    const key=timezone||'local';let formats=axisFormats.get(key);
    if(!formats){try{formats={parts:new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}),clock:new Intl.DateTimeFormat('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})};}catch{return '—';}if(axisFormats.size>=32)axisFormats.delete(axisFormats.keys().next().value);axisFormats.set(key,formats);}
    const parts=value=>Object.fromEntries(formats.parts.formatToParts(new Date(value)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
    if(!Number.isFinite(time)||!Number.isFinite(firstTime))return '—';
    const at=parts(time),first=parts(firstTime),date=at.month+'-'+at.day;
    if(info.interval==='1y')return at.year;
    const intraday=['1m','5m','15m','30m','1h','4h'].includes(info.interval);
    if(intraday)return (at.year!==first.year?at.year+'-'+date+' ':date!==first.month+'-'+first.day?date+' ':'')+formats.clock.format(new Date(time));
    return (at.year!==first.year?at.year+'-':'')+date;
  }
  function drawTimeAxis(ctx,rows,geometry,info,state,y){
    if(!rows.length)return;const left=geometry.padL,right=geometry.W-geometry.padR,span=right-left;if(span<=0)return;
    ctx.save?.();ctx.textAlign='left';let edge=left-8,previous=-1;
    for(let tick=0;tick<Math.min(6,rows.length);tick++){
      const index=Math.round(tick*(rows.length-1)/Math.max(1,Math.min(6,rows.length)-1));if(index===previous)continue;previous=index;
      const label=axisLabel(rows[index].time,info,state,rows[0].time),measured=ctx.measureText(label)?.width,width=Number.isFinite(measured)?measured:label.length*7;
      if(width>span)continue;const center=left+(index+.5)*span/rows.length,x=Math.max(left,Math.min(right-width,center-width/2));
      if(x<edge+8)continue;ctx.fillText(label,x,y);edge=x+width;
    }
    ctx.restore?.();
  }
  function explainSource(info={},bar,now=Date.now()){
    const stamp=value=>value==null?null:typeof value==='number'&&Number.isFinite(value)?value:typeof value==='string'&&Number.isFinite(Date.parse(value))?Date.parse(value):null;
    const status=statusFor({...info,sourceTime:stamp(info.sourceTime)},bar,now);
    return {source:typeof info.source==='string'?info.source:'来源未知',sourceTime:stamp(info.sourceTime),fetchedAt:stamp(info.fetchedAt),receivedAt:stamp(info.retrievedAt),cacheMode:info.providerTelemetry?.cacheMode||'unknown',dataState:['live','delayed','cached','historical','partial','empty','failed','unavailable','stale'].includes(info.dataStatus)?info.dataStatus:'unknown',freshness:status.freshness,candle:status.candle,session:status.session==='closed'?'closed':'unknown',reason:typeof info.reason==='string'?info.reason:'',requestId:info.requestTiming?.requestId||null};
  }
  function sourceExplanationText(info,bar,now){
    const d=explainSource(info,bar,now),time=v=>v==null?'未提供':timeLabel(v,info,{});
    return ['来源：'+d.source,'源数据时间：'+time(d.sourceTime),'服务器抓取时间：'+time(d.fetchedAt),'本地接收时间：'+time(d.receivedAt),'数据状态：'+({empty:'成功空数据',failed:'请求失败',unavailable:'不可用',stale:'来源过期'}[d.dataState]||d.dataState)+' · 缓存：'+d.cacheMode,'蜡烛：'+({forming:'形成中',completed:'已完成',historical:'历史模式',unknown:'未知'}[d.candle]||'未知')+' · 交易时段：'+(d.session==='closed'?'休市（来源证明）':'未知（未提供有效时段证据）'),d.reason,d.requestId?'请求编号：'+d.requestId:''].filter(Boolean).join('\n');
  }
  function alignOverlay(m){if(!m.info)return;m.layer.style.top=m.info.canvas.offsetTop+'px';m.layer.style.left=m.info.canvas.offsetLeft+'px';}
  const sourcePanels=new WeakMap(),activeSourcePanels=new Set();
  function resetSourcePanel(panel){panel.controller?.abort();panel.controller=null;panel.retry.disabled=false;panel.result.textContent='';}
  function dispose(canvas){const m=mounts.get(canvas);if(!m)return;persist(views.get(canvas));clear(canvas);m.resizeObserver?.disconnect();const panel=sourcePanels.get(m.status);if(panel){resetSourcePanel(panel);activeSourcePanels.delete(panel);sourcePanels.delete(m.status);}activeMounts.delete(m);mounts.delete(canvas);views.delete(canvas);}
  function releaseDetachedCharts(){for(const m of activeMounts)if(!m.host.isConnected||!m.canvas.isConnected)dispose(m.canvas);for(const panel of activeSourcePanels)if(!panel.details.isConnected){resetSourcePanel(panel);activeSourcePanels.delete(panel);}}
  window.addEventListener?.('mm-workspace-context',()=>{releaseDetachedCharts();for(const panel of activeSourcePanels)resetSourcePanel(panel);for(const m of activeMounts)resetPriceAlert(m);});
  function renderSourceDetails(host,info){
    let panel=sourcePanels.get(host);
    if(!panel||panel.details.parentElement!==host){
      const details=document.createElement('div'),summary=document.createElement('button'),body=document.createElement('div'),text=document.createElement('pre'),retry=document.createElement('button'),result=document.createElement('span');
      details.dataset.chartSourceDetails='';summary.type='button';summary.className='btn mm-trading-zone';summary.textContent='行情来源说明';summary.setAttribute('aria-expanded','false');body.hidden=true;summary.addEventListener('click',()=>{body.hidden=!body.hidden;summary.setAttribute('aria-expanded',String(!body.hidden));});text.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:inherit';retry.type='button';retry.className='btn mm-trading-zone';retry.dataset.chartSourceRetry='';retry.textContent='重试当前行情';result.setAttribute('role','status');body.append(text,retry,result);details.append(summary,body);host.append(details);
      panel={details,text,retry,result,info:null,controller:null};sourcePanels.set(host,panel);activeSourcePanels.add(panel);
      retry.addEventListener('click',async()=>{if(panel.controller||typeof panel.info?.retry!=='function')return;const current=panel.info,controller=new AbortController();panel.controller=controller;retry.disabled=true;result.textContent='正在重试…';try{await current.retry(controller.signal);if(!controller.signal.aborted&&panel.info?.identity===current.identity)result.textContent='重试已结束，请核对来源状态';}catch(error){if(!controller.signal.aborted&&panel.info?.identity===current.identity)result.textContent='请求失败：'+error.message;}finally{if(panel.controller===controller){panel.controller=null;retry.disabled=false;}}});

    }
    if(panel.info?.identity!==info.identity){panel.controller?.abort();panel.controller=null;panel.result.textContent='';panel.retry.disabled=false;}
    panel.info=info;panel.text.textContent=sourceExplanationText(info,info.full?.at(-1));panel.retry.hidden=typeof info.retry!=='function';
    return panel.details;
  }
  function showSourceState(canvas,info){
    if(!canvas)return;
    const m=mounts.get(canvas);let host=m?.status||canvas.previousElementSibling;
    if(!m&&!host?.matches('[data-chart-source-state]')){host=document.createElement('div');host.dataset.chartSourceState='';canvas.before(host);}
    renderSourceDetails(host,info);
  }
  function windowFor(rows,s){let end=rows.length;if(!s.follow && s.anchor!=null){const i=rows.findIndex(r=>r.time>s.anchor);end=i<0?rows.length:i;}const start=Math.max(0,end-s.count);return {start,rows:rows.slice(start,end)};}
  function pan(rows,s,n){const w=windowFor(rows,s),end=Math.max(Math.min(rows.length,s.count),Math.min(rows.length,w.start+w.rows.length-Math.round(n)));s.follow=false;s.anchor=rows[end-1]?.time??null;}
  function latest(s){s.follow=true;s.anchor=null;}
  function zoom(s,d){s.count=Math.max(15,Math.min(300,s.count+Math.sign(d)*10));}
  function countdown(bar,interval,now){const ms={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000}[interval];if(!ms)return '周期非短线';const left=Math.ceil((bar.time+ms-now)/1000);if(left<=0)return '等待新数据';return String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0');}
  function select(canvas,rows,key){let s=views.get(canvas);if(!s || s.key!==key){persist(s);let saved;try{saved=JSON.parse(window.sessionStorage?.getItem('mm-chart-view:'+key)||'null');}catch{}s=Object.assign(restoreView(saved),{key});views.set(canvas,s);}return {...windowFor(rows,s),state:s};}
  const fmt=n=>Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:6}):'—';
  const priceFmt=(n,info)=>Number.isFinite(n)?n.toLocaleString(undefined,info?.volumeUnit==='股'&&Math.abs(n)>=1?{minimumFractionDigits:2,maximumFractionDigits:2}:{maximumFractionDigits:Math.abs(n)<1?8:6}):'—';
  function priceAlertDraft(context,price,direction){
    const supported=context?.market==='stocks'?/^stock:us:[A-Z0-9.-]+$/.test(context.instrument||''):context?.market==='crypto'?/^crypto:(binance:[A-Z0-9]+|gateio:[A-Z0-9_]+)$/.test(context.instrument||''):false;
    if(!supported||!Number.isFinite(price)||price<=0||!['above','below'].includes(direction))return null;
    return {scope:context.market,instrumentId:context.instrument,kind:'price',condition:{direction,value:price},channels:{web:true,telegram:false},cooldownMinutes:30,enabled:true};
  }
  function resetPriceAlert(m){const a=m.alert;if(!a)return;a.controller?.abort();a.controller=null;a.active=false;a.draft=null;a.form.hidden=true;a.confirm.disabled=true;a.preview.disabled=a.price.disabled=a.direction.disabled=a.telegram.disabled=false;a.button.setAttribute('aria-pressed','false');a.button.textContent='价格提醒';a.message.textContent='';}
  function setupPriceAlert(m){
    const button=document.createElement('button'),form=document.createElement('div');button.type='button';button.className='btn mm-trading-zone';button.dataset.chartPriceAlert='';button.textContent='价格提醒';button.setAttribute('aria-pressed','false');form.dataset.chartAlertForm='';form.className='mm-paper-marker-detail';form.hidden=true;
    form.innerHTML='<label>方向 <select class="mm-trading-zone" data-chart-alert-direction><option value="above">达到或高于</option><option value="below">达到或低于</option></select></label> <label>选定价格 <input class="mm-trading-zone" data-chart-alert-price type="number" min="0" step="any" aria-label="提醒价格"></label> <label><input type="checkbox" data-chart-alert-telegram> Telegram（使用已有配置）</label> <button type="button" class="btn mm-trading-zone" data-chart-alert-preview>预览条件</button> <button type="button" class="btn mm-trading-zone" data-chart-alert-confirm disabled>确认保存</button> <button type="button" class="btn mm-trading-zone" data-chart-alert-cancel>取消</button><p role="status" aria-live="polite" data-chart-alert-message></p>';
    m.status.append(button);m.host.append(form);const query=selector=>form.querySelector(selector);
    const a=m.alert={button,form,price:query('[data-chart-alert-price]'),direction:query('[data-chart-alert-direction]'),telegram:query('[data-chart-alert-telegram]'),preview:query('[data-chart-alert-preview]'),confirm:query('[data-chart-alert-confirm]'),message:query('[data-chart-alert-message]'),active:false,draft:null,controller:null};
    button.addEventListener('click',()=>{resetPriceAlert(m);if(m.measure.active)m.measure.button.click();a.active=true;button.setAttribute('aria-pressed','true');button.textContent='点击图中价格';a.form.hidden=false;a.price.value=String(m.info.full.at(-1).close);a.message.textContent='点击绘图区选定价格，或手动输入；预览后才可确认保存';a.price.focus();});
    query('[data-chart-alert-cancel]').addEventListener('click',()=>resetPriceAlert(m));
    for(const input of [a.price,a.direction,a.telegram])input.addEventListener('input',()=>{a.draft=null;a.confirm.disabled=true;a.message.textContent='条件已修改，请重新预览';});
    a.preview.addEventListener('click',()=>{
      a.draft=priceAlertDraft(m.info.alertContext,Number(a.price.value),a.direction.value);a.confirm.disabled=!a.draft;
      if(!a.draft){a.message.textContent='当前市场/标的不支持价格提醒，或价格无效';return;}
      a.draft.channels.telegram=a.telegram.checked;a.key=m.info.identity;a.expiresAt=Date.now()+120000;
      a.message.textContent=a.draft.scope+' · '+a.draft.instrumentId+' · '+(a.direction.value==='above'?'达到或高于 ':'达到或低于 ')+a.price.value+' · 冷却30分钟 · 网页'+(a.telegram.checked?' + Telegram':'')+'。这是未来提醒条件，不表示当前已触发；确认前不保存。';
    });
    a.confirm.addEventListener('click',async()=>{
      if(a.confirm.disabled)return;
      if(!a.draft||a.key!==m.info.identity||Date.now()>a.expiresAt){a.confirm.disabled=true;a.message.textContent='预览已失效，请重新预览';return;}
      const controller=new AbortController(),key=a.key,draft=a.draft;a.controller=controller;a.confirm.disabled=true;a.preview.disabled=true;a.price.disabled=a.direction.disabled=a.telegram.disabled=true;a.message.textContent='正在保存提醒…';
      const token=document.cookie.split(';').map(value=>value.trim()).find(value=>value.startsWith('mm_csrf='));
      try{const response=await fetch('/api/alert-rules',{method:'POST',signal:controller.signal,headers:{'content-type':'application/json',...(token?{'x-csrf-token':decodeURIComponent(token.slice(8))}:{})},body:JSON.stringify(draft)}),body=await response.json();if(controller.signal.aborted||m.info.identity!==key||a.controller!==controller)return;if(!response.ok||!body.success)throw Error(body.error||body.reason||'保存失败');a.draft=null;a.message.textContent='已保存提醒 '+body.data.id+'；不会创建任何订单';}
      catch(error){if(error.name!=='AbortError'&&a.controller===controller)a.message.textContent='保存结果需核对：'+error.message+'；请先在提醒列表检查，避免重复保存';}
      finally{if(a.controller===controller){a.preview.disabled=false;a.price.disabled=a.direction.disabled=a.telegram.disabled=false;a.controller=null;}}
    });
    m.layer.addEventListener('click',e=>{if(!a.active)return;e.stopImmediatePropagation();if(m.moved)return;const g=m.info.geometry,r=m.layer.getBoundingClientRect(),x=(e.clientX-r.left)*g.W/r.width,y=(e.clientY-r.top)*g.H/r.height;if(x<g.padL||x>=g.W-g.padR||y<g.padT||y>g.padT+g.priceH)return;const price=g.maxP-(y-g.padT)/g.priceH*(g.maxP-g.minP);if(!priceAlertDraft(m.info.alertContext,price,'above'))return;a.active=false;a.button.textContent='价格提醒';a.button.setAttribute('aria-pressed','false');a.price.value=String(Number(price.toPrecision(12)));a.form.hidden=false;a.draft=null;a.confirm.disabled=true;a.message.textContent='已选择价格；请预览条件后确认保存';},{capture:true});

  }
  function measureRange(full,firstTime,lastTime){
    const empty={dataStatus:'unavailable',reason:'测量端点不在已加载数据中；不会取最近日期或插值替代'};
    if(!Array.isArray(full)||!Number.isFinite(firstTime)||!Number.isFinite(lastTime))return empty;
    const lo=Math.min(firstTime,lastTime),hi=Math.max(firstTime,lastTime),start=full.findIndex(row=>row.time===lo),end=full.findIndex(row=>row.time===hi);
    if(start<0||end<start)return empty;
    const rows=full.slice(start,end+1);
    if(rows.some((row,i)=>![row.time,row.open,row.high,row.low,row.close].every(v=>typeof v==='number'&&Number.isFinite(v))||row.low<=0||row.high<Math.max(row.open,row.close,row.low)||row.low>Math.min(row.open,row.close)||(i>0&&row.time<=rows[i-1].time)))return {...empty,reason:'区间内 OHLC 或时间顺序无效，不能测量'};
    const volumesKnown=rows.every(row=>typeof row.volume==='number'&&Number.isFinite(row.volume)&&row.volume>=0);
    let peak=rows[0].close,dd=0;for(const row of rows){peak=Math.max(peak,row.close);dd=Math.max(dd,(peak-row.close)/peak*100);}
    const volume=volumesKnown?rows.reduce((sum,row)=>sum+row.volume,0):null;
    return {dataStatus:'historical',from:lo,to:hi,barCount:rows.length,durationMs:hi-lo,startClose:rows[0].close,endClose:rows.at(-1).close,returnPct:(rows.at(-1).close/rows[0].close-1)*100,maxCloseDrawdownPct:dd,volume:Number.isFinite(volume)?volume:null,
      reason:'按已加载区间的收盘价测量；持续时间为自然时间，回撤不是盘中极值；缺口不插值'+(volumesKnown?'':'；部分成交量缺失，合计不可用')};
  }
  function decorate(canvas,info){
    if(!info.rows.length){clear(canvas);return;}
    if(info.identity)select(canvas,info.full,info.identity);
    let m=mounts.get(canvas);
    if(!m){
      const host=document.createElement('div'),head=document.createElement('div'),layer=document.createElement('canvas'),button=document.createElement('button');
      host.className='mm-trading-chart';head.className='mm-trading-readout';layer.className='mm-trading-crosshair';button.type='button';button.className='btn mm-trading-latest';button.textContent='回到最新';
      const status=document.createElement('div'),clock=document.createElement('span'),zone=document.createElement('button');status.className='mm-trading-status';clock.className='mm-trading-countdown';zone.type='button';zone.className='btn mm-trading-zone';zone.textContent='本地时区';zone.title='切换本地/来源交易所时区';
      const auto=document.createElement('button');auto.type='button';auto.className='btn mm-trading-zone';auto.textContent='自动价格轴';auto.title='恢复价格轴自动缩放';
      canvas.before(host);host.append(status,head,canvas,layer,button);status.append(clock,zone,auto);m={host,head,layer,button,status,clock,zone,auto,info:null,hover:null,drag:null,readoutKey:null,pointers:new Map()};mounts.set(canvas,m);m.canvas=canvas;activeMounts.add(m);
      const earlier=document.createElement('button'),historyNote=document.createElement('span');earlier.type='button';earlier.className='btn mm-trading-zone';earlier.dataset.chartHistory='';earlier.textContent='加载更早K线';earlier.hidden=true;historyNote.setAttribute('aria-live','polite');status.append(earlier,historyNote);m.history={earlier,note:historyNote,key:null,controller:null,pending:false};
      earlier.addEventListener('click',async()=>{
        if(!m.info?.loadEarlier||m.history.pending||document.hidden)return;const key=m.info.identity,load=m.info.loadEarlier,h=m.history,controller=new AbortController();h.pending=true;h.controller=controller;earlier.disabled=true;historyNote.textContent='正在读取更早的真实记录…';const s=views.get(canvas);if(s.follow){s.follow=false;s.anchor=m.info.full.at(-1).time;persist(s);}
        const current=()=>!controller.signal.aborted&&h.controller===controller&&m.info?.identity===key;
        try{const reason=await load(controller.signal);if(current())historyNote.textContent=reason||'请求已取消或上下文已变化；未载入历史';}catch(error){if(error.name!=='AbortError'&&current())historyNote.textContent='更早记录不可用：'+error.message;}finally{if(current()){h.pending=false;earlier.disabled=false;}}
      });
      auto.addEventListener('click',()=>{resetPrice(views.get(canvas));queuePaint(m,true);});
      const measure=document.createElement('button'),measurement=document.createElement('span');measure.type='button';measure.className='btn mm-trading-zone';measure.dataset.chartMeasure='';measure.textContent='区间测量';measure.setAttribute('aria-pressed','false');measurement.dataset.chartMeasurement='';measurement.setAttribute('aria-live','polite');status.append(measure,measurement);m.measure={active:false,start:null,key:null,button:measure,output:measurement};
      measure.addEventListener('click',()=>{m.measure.active=!m.measure.active;m.measure.start=null;m.measure.key=m.info?.identity;m.host.classList.toggle('mm-trading-measuring',m.measure.active);measure.setAttribute('aria-pressed',String(m.measure.active));measure.textContent=m.measure.active?'退出测量':'区间测量';measurement.textContent=m.measure.active?'依次点击起点和终点 K 线；测量模式不打开策略解释':'';});
      if(window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&info.paperLayer!==false){
        setupPriceAlert(m);
        const label=document.createElement('label'),toggle=document.createElement('input'),details=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('div');
        toggle.type='checkbox';toggle.dataset.paperChartLayer='';label.append(toggle,' 模拟成交');status.append(label);summary.textContent='模拟成交与关联证据';details.append(summary,list);details.hidden=true;host.append(details);m.paper={toggle,details,list,markers:[],controller:null,key:null,evidenceControllers:new Set()};
        toggle.addEventListener('change',()=>{if(toggle.checked)loadPaper(m);else{m.paper.controller?.abort();abortPaperEvidence(m.paper);m.paper.key=null;m.paper.markers=[];details.hidden=true;queuePaint(m);}});
      }
      zone.addEventListener('click',()=>{const s=views.get(canvas);if(!m.info.exchangeTimeZone)return;s.timeZone=s.timeZone==='exchange'?'local':'exchange';persist(s);m.readoutKey=null;m.info.redraw();});
      if(typeof ResizeObserver==='function'){let width=host.clientWidth;const observer=new ResizeObserver(()=>{if(host.clientWidth!==width){width=host.clientWidth;if(m.info&&width>0)queuePaint(m,true);}else alignOverlay(m);});m.resizeObserver=observer;observer.observe(host);observer.observe(status);observer.observe(head);}
      button.addEventListener('click',()=>{latest(views.get(canvas));persist(views.get(canvas));m.hover=null;m.info.redraw();});
      layer.addEventListener('wheel',e=>{if(!m.info.interactive)return;e.preventDefault();zoom(views.get(canvas),e.deltaY>0?1:-1);persist(views.get(canvas));queuePaint(m,true);},{passive:false});
      layer.addEventListener('click',e=>{if(m.moved)return;if(m.measure.active){const g=m.info.geometry,r=layer.getBoundingClientRect(),x=(e.clientX-r.left)*g.W/r.width;if(x<g.padL||x>=g.W-g.padR)return;const row=m.info.rows[Math.floor((x-g.padL)/(g.W-g.padL-g.padR)*m.info.rows.length)];if(!row)return;if(m.measure.start===null){m.measure.start=row.time;m.measure.output.textContent='已选起点 '+timeLabel(row.time,m.info,views.get(canvas))+'；请选择终点';return;}const result=measureRange(m.info.full,m.measure.start,row.time);m.measure.start=null;m.measure.output.textContent=result.dataStatus==='unavailable'?result.reason:'测量 '+result.barCount+' 根 · 收盘涨跌 '+fmt(result.returnPct)+'% · 收盘最大回撤 '+fmt(result.maxCloseDrawdownPct)+'% · 成交量 '+fmt(result.volume)+' '+(m.info.volumeUnit||'来源单位')+' · 自然时间 '+fmt(result.durationMs/3600000)+' 小时 · '+result.reason;return;}canvas.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:e.clientX,clientY:e.clientY}));});
      layer.addEventListener('pointerdown',e=>{if(!m.info.interactive)return;m.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(m.pointers.size>2)return;layer.setPointerCapture(e.pointerId);if(m.pointers.size===2){const [a,b]=[...m.pointers.values()];m.pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),count:views.get(canvas).count};m.drag=null;m.moved=true;return;}m.moved=false;const r=layer.getBoundingClientRect();m.drag={id:e.pointerId,x:e.clientX,y:e.clientY,axis:e.clientX-r.left>=m.info.geometry.W-m.info.geometry.padR,state:{...views.get(canvas)}};});
      const release=e=>{m.pointers.delete(e.pointerId);m.drag=null;m.pinch=null;};layer.addEventListener('pointerup',release);layer.addEventListener('pointercancel',release);layer.addEventListener('lostpointercapture',release);
      layer.addEventListener('pointermove',e=>{
        const r=layer.getBoundingClientRect(),g=m.info.geometry,x=e.clientX-r.left;
        if(m.pointers.has(e.pointerId))m.pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(m.pinch&&m.pointers.size===2){const [a,b]=[...m.pointers.values()],distance=Math.hypot(a.x-b.x,a.y-b.y);if(distance>=8&&m.pinch.distance>=8){views.get(canvas).count=Math.max(15,Math.min(300,Math.round(m.pinch.count*m.pinch.distance/distance)));persist(views.get(canvas));queuePaint(m,true);}return;}
        if(m.drag){if(m.drag.id!==e.pointerId)return;if(Math.abs((m.drag.axis?e.clientY-m.drag.y:e.clientX-m.drag.x))<4 && !m.moved)return;m.moved=true;Object.assign(views.get(canvas),m.drag.state);if(m.drag.axis)scalePrice(views.get(canvas),e.clientY-m.drag.y);else pan(m.info.full,views.get(canvas),(e.clientX-m.drag.x)/( (g.W-g.padL-g.padR)/m.info.rows.length));persist(views.get(canvas));queuePaint(m,true);return;}
        m.hover=Math.max(0,Math.min(m.info.rows.length-1,Math.floor((x-g.padL)/(g.W-g.padL-g.padR)*m.info.rows.length)));m.crossY=Math.max(g.padT,Math.min(g.padT+g.priceH,e.clientY-r.top));m.localCursor=true;queuePaint(m);
      });
      layer.addEventListener('pointerleave',()=>{if(!m.drag){m.hover=null;m.localCursor=true;queuePaint(m);}});
    }
    if(m.info?.identity!==info.identity){m.history.controller?.abort();m.history.pending=false;m.history.note.textContent='';m.history.earlier.disabled=false;if(m.measure){m.measure.active=false;m.measure.start=null;m.measure.output.textContent='';m.measure.button.textContent='区间测量';m.measure.button.setAttribute('aria-pressed','false');m.host.classList.remove('mm-trading-measuring');}}
    if(m.alert&&(m.info?.identity!==info.identity||JSON.stringify(m.info?.alertContext)!==JSON.stringify(info.alertContext)))resetPriceAlert(m);
    m.info=info;renderSourceDetails(m.status,info);if(validCursorContext(info.syncContext))canvas.dataset.chartSyncGroup=info.syncContext.group;else delete canvas.dataset.chartSyncGroup;if(m.alert)m.alert.button.hidden=!priceAlertDraft(info.alertContext,1,'above');m.history.earlier.hidden=!info.interactive||typeof info.loadEarlier!=='function';
    if(info.adjustment){if(!m.adjustment){const label=document.createElement('label'),control=document.createElement('select');control.dataset.chartAdjustment='';control.className='mm-trading-zone';for(const [value,text] of [['source','来源口径'],['forward','前复权（不可用）'],['backward','后复权（不可用）']]){const option=document.createElement('option');option.value=value;option.textContent=text;control.append(option);}control.addEventListener('change',()=>{const current=m.info?.adjustment,available=current?.available||['source'];if(available.includes(control.value)){m.info?.onAdjustmentChange?.(control.value);}else control.value=current?.requested||'source';});label.append('价格口径 ',control);m.status.append(label);m.adjustment=control;}
      const available=new Set(Array.isArray(info.adjustment.available)?info.adjustment.available:['source']),sourceActual=info.adjustment.sourceActual||info.adjustment.actual;
      m.adjustment.hidden=false;m.adjustment.title=info.adjustment.reason||'未进行复权转换';m.adjustment.options[0].textContent='来源口径 · '+({unknown:'未声明',unadjusted:'未复权',mixed:'混合'}[sourceActual]||sourceActual);m.adjustment.options[1].textContent=available.has('forward')?'前复权（Yahoo Adj Close 系数推导）':'前复权（不可用）';m.adjustment.options[1].disabled=!available.has('forward');m.adjustment.options[2].disabled=!available.has('backward');m.adjustment.value=available.has(info.adjustment.requested)?info.adjustment.requested:'source';
    }else if(m.adjustment)m.adjustment.hidden=true;
    if(m.paper?.toggle.checked&&m.paper.key!==[document.getElementById('market-workspace-shell')?.dataset.marketScope,document.getElementById('market-workspace-shell')?.dataset.instrument,info.identity].join('|'))loadPaper(m);canvas.dataset.tradingMode=info.interactive?'latest':'historical';m.layer.hidden=false;m.host.style.setProperty('--chart-height',info.geometry.H+'px');paint(m);alignOverlay(m);
  }
  async function loadPaper(m){
    const shell=document.getElementById('market-workspace-shell'),market=shell?.dataset.marketScope,instrument=shell?.dataset.instrument,p=m.paper,key=[market,instrument,m.info.identity].join('|');
    if(!instrument||!['stocks','crypto','options','prediction'].includes(market)||p.key===key)return;
    p.controller?.abort();abortPaperEvidence(p);p.evidenceControllers=new Set();p.controller=new AbortController();p.key=key;p.markers=[];p.unlinked=null;p.detailsKey=null;p.reason=null;p.details.hidden=false;p.list.textContent='正在读取当前标的模拟账本…';
    try{const response=await fetch('/api/paper/chart-markers?'+new URLSearchParams({market,instrument}),{signal:p.controller.signal}),body=await response.json();
      if(p.key!==key)return;
      if(!p.toggle.checked||!m.host.isConnected||shell.dataset.marketScope!==market||shell.dataset.instrument!==instrument){p.key=null;p.markers=[];p.details.hidden=true;return;}if(!response.ok||!body.success)throw Error(body.reason||'模拟账本请求失败');
      p.market=body.market;p.instrument=body.instrument;p.markers=body.data.markers;p.unlinked=body.data.unlinked;p.reason=body.reason;p.detailsKey=null;paperDetails(m);queuePaint(m);
    }catch(error){if(error.name!=='AbortError'&&p.key===key){p.key=null;p.list.textContent=error.message;}}
  }
  function paperDetails(m){const p=m.paper;if(!p?.toggle.checked||!p.unlinked)return;
    const cutoff=m.info.interactive?Infinity:m.info.full.at(-1).time,key=p.key+'|'+cutoff;if(p.detailsKey===key)return;abortPaperEvidence(p);p.detailsKey=key;p.list.replaceChildren();
    for(const row of p.markers.filter(row=>row.time<=cutoff)){const item=document.createElement('div'),text=document.createElement('p'),button=document.createElement('button'),evidence=document.createElement('pre');item.className='mm-paper-marker-detail';text.textContent=row.side+' '+fmt(row.price)+' · 账户 '+row.accountId+' · 订单 '+row.orderId+' · 信号 '+row.signalId+' · 快照 '+row.snapshotId+' · 费用 '+fmt(row.feeUsd)+' · 滑点 '+fmt(row.slippageUsd)+' · 实现盈亏 '+fmt(row.pnlUsd);button.type='button';button.className='btn mm-trading-zone';button.dataset.paperEvidence='';button.textContent='查看成交证据';evidence.dataset.paperEvidenceDetails='';evidence.hidden=true;button.addEventListener('click',()=>loadPaperEvidence(m,row,button,evidence));item.append(text,button,evidence);p.list.append(item);}
    if(m.info.interactive)for(const row of p.unlinked){const text=document.createElement('p');text.textContent=(row.orderId||'旧订单')+' · '+row.reason;p.list.append(text);}
    if(!p.list.childNodes.length)p.list.textContent=m.info.interactive?(p.reason||'暂无已关联模拟成交'):'当前回放时点暂无已关联模拟成交；旧记录时间未核验，不显示';
  }
  async function loadPaperEvidence(m,marker,button,view){
    const p=m.paper,key=p.key,controller=new AbortController();p.evidenceControllers||=new Set();p.evidenceControllers.add(controller);button.disabled=true;view.hidden=false;view.textContent='正在读取成交时证据…';
    try{const query=new URLSearchParams({market:marker.market,instrument:marker.instrument,accountId:marker.accountId,orderId:marker.orderId,signalId:marker.signalId,snapshotId:marker.snapshotId}),response=await fetch('/api/paper/execution-evidence?'+query,{signal:controller.signal}),body=await response.json();if(!response.ok||!verifyPaperExecutionEvidenceEnvelope(marker,body))throw Error(body?.reason||'成交、决策、账户或时点快照未通过核验');if(p.key!==key||controller.signal.aborted||!view.isConnected)return;view.textContent=formatPaperExecutionEvidence(marker,body);
    }catch(error){if(error.name!=='AbortError'&&p.key===key&&view.isConnected)view.textContent='证据不可用：'+error.message;}
    finally{p.evidenceControllers.delete(controller);if(p.key===key&&button.isConnected)button.disabled=false;}
  }
  function paint(m){
    const i=m.info;if(!i||document.hidden||!m.host.getClientRects().length)return;const g=i.geometry,dpr=window.devicePixelRatio||1,c=m.layer;alignOverlay(m);c.width=g.W*dpr;c.height=g.H*dpr;c.style.width=g.W+'px';c.style.height=g.H+'px';const ctx=c.getContext('2d');ctx.scale(dpr,dpr);
    paperDetails(m);
    if(m.hover!=null)m.hover=Math.min(m.hover,i.rows.length-1);
    publishCursor(m);
    const text=getComputedStyle(m.host).getPropertyValue('--text-secondary').trim()||'#a6adbf',bar=i.rows[m.hover??i.rows.length-1],last=i.full.at(-1);
    const pct=(bar.close/bar.open-1)*100;
    const readoutKey=JSON.stringify([bar.time,bar.open,bar.high,bar.low,bar.close,bar.volume,i.volumeUnit,i.ma,i.maColors,views.get(i.canvas)?.timeZone,i.exchangeTimeZone,i.full.slice(Math.max(0,i.full.findIndex(r=>r.time===bar.time)-60),i.full.findIndex(r=>r.time===bar.time)+1).map(r=>r.close)]);
    if(m.readoutKey!==readoutKey){m.readoutKey=readoutKey;m.head.textContent=timeLabel(bar.time,i,views.get(i.canvas))+'  开 '+priceFmt(bar.open,i)+'  高 '+priceFmt(bar.high,i)+'  低 '+priceFmt(bar.low,i)+'  收 '+priceFmt(bar.close,i)+'  '+pct.toFixed(2)+'%  成交量 '+fmt(bar.volume)+(i.volumeUnit?' '+i.volumeUnit:'');
    const original=i.full.findIndex(r=>r.time===bar.time);
    (i.ma||[5,10,20]).forEach((n,j)=>{if(original>=n-1){const value=i.full.slice(original-n+1,original+1).reduce((sum,r)=>sum+r.close,0)/n;const span=document.createElement('span');span.style.color=(i.maColors || ['#ffad00','#a778ff','#29b6f6'])[j];span.textContent=' MA'+n+': '+priceFmt(value,i);m.head.append(span);}});}
    const y=v=>g.padT+(g.maxP-v)/(g.maxP-g.minP||1)*g.priceH;
    const py=Math.max(g.padT,Math.min(g.padT+g.priceH,y(last.close)));
    if(m.paper?.toggle.checked){for(const marker of paperMarkersFor(m.paper.markers,i.rows,m.paper.market,m.paper.instrument,i.interval,i.interactive?Infinity:last.time)){
      const x=g.padL+(marker.index+.5)*(g.W-g.padL-g.padR)/i.rows.length,pointY=y(marker.price);if(pointY<g.padT||pointY>g.padT+g.priceH)continue;
      ctx.fillStyle=getComputedStyle(m.host).getPropertyValue('--purple').trim()||'#a778ff';ctx.font='11px system-ui';const label=marker.market==='prediction'?(marker.side==='SELL'?`▼ 模拟退出 ${marker.outcome||''}`:`▲ 模拟入场 ${marker.side}`):marker.side==='SELL'?'▼ 模拟退出':'▲ 模拟入场';ctx.fillText(label,x,pointY-6);
    }}
    ctx.strokeStyle=last.close>=last.open?'#18bf78':'#ef5350';if(last.close>=g.minP && last.close<=g.maxP){ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(g.padL,py);ctx.lineTo(g.W-g.padR,py);ctx.stroke();ctx.setLineDash([]);}ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(g.W-g.padR,py-12,g.padR,24);ctx.fillStyle='#fff';ctx.font='11px system-ui';ctx.fillText((last.close>g.maxP?'↑':last.close<g.minP?'↓':'')+priceFmt(last.close,i),g.W-g.padR+3,py+1);
    if(m.hover!=null){const x=g.padL+(m.hover+.5)*(g.W-g.padL-g.padR)/i.rows.length,crossY=m.crossY??y(bar.close);ctx.strokeStyle=text;ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(x,g.padT);ctx.lineTo(x,g.H-25);ctx.moveTo(g.padL,crossY);ctx.lineTo(g.W-g.padR,crossY);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=getComputedStyle(m.host).getPropertyValue('--bg-secondary').trim()||'#162034';ctx.fillRect(g.W-g.padR,crossY-11,g.padR,22);const label=timeLabel(bar.time,i,views.get(i.canvas)),width=Math.min(g.W,ctx.measureText(label).width+10),left=Math.max(0,Math.min(g.W-width,x-width/2));ctx.fillRect(left,g.H-25,width,23);ctx.fillStyle=text;ctx.fillText(priceFmt(g.maxP-(crossY-g.padT)/g.priceH*(g.maxP-g.minP),i),g.W-g.padR+3,crossY+4);ctx.fillText(label,left+5,g.H-9);}
    updateClock(m);
    m.button.hidden=!i.interactive || views.get(i.canvas)?.follow!==false;
  }
  function updateClock(m){const i=m.info;if(!i||document.hidden||!m.host.getClientRects().length)return;const now=Date.now(),s=statusFor(i,i.full.at(-1),now),value=(i.interactive?countdown(i.full.at(-1),i.interval,now):'历史数据')+' · 连接：'+({snapshot:'来源快照',live:'已连接',disconnected:'断线',connecting:'连接中'}[s.connection]||s.connection)+' · 时效：'+({fresh:'新鲜',stale:'来源过期',unknown:'源时间未知'}[s.freshness])+' · 蜡烛：'+({forming:'形成中',completed:'已完成',historical:'历史模式',unknown:'未知'}[s.candle])+(s.session==='closed'?' · 休市（来源证明）':'');if(m.clock.textContent!==value)m.clock.textContent=value;m.zone.disabled=!i.exchangeTimeZone;m.zone.textContent=views.get(i.canvas)?.timeZone==='exchange'?'交易所时区':'本地时区';}
  function clear(canvas){const m=mounts.get(canvas);if(m){resetPriceAlert(m);m.history.controller?.abort();m.history.pending=false;m.history.earlier.hidden=true;m.history.note.textContent='';m.paper?.controller?.abort();abortPaperEvidence(m.paper);if(m.paper){m.paper.key=null;m.paper.markers=[];m.paper.details.hidden=true;}m.info=null;m.readoutKey=null;m.head.textContent='';m.clock.textContent='';m.zone.disabled=true;m.host.classList.remove('mm-trading-measuring');m.layer.hidden=true;m.layer.getContext('2d').clearRect(0,0,m.layer.width,m.layer.height);m.button.hidden=true;}}
  function render(canvas,full,options){
    if(document.hidden)return;
    if(!full.length){clear(canvas);return;}
    if(canvas.previousElementSibling?.matches('[data-chart-source-state]'))canvas.previousElementSibling.remove();
    const selected=select(canvas,full,options.identity),rows=selected.rows,measuredWidth=Number(canvas.parentElement?.clientWidth)||0,W=measuredWidth>0?Math.max(1,Math.floor(measuredWidth)):280,H=canvas.closest('.mm-contract-chart')?.matches(':fullscreen,.mm-trading-fullscreen')?Math.max(440,window.innerHeight-200):Number.isFinite(options.height)?Math.max(180,Math.min(800,options.height)):440,padL=52,padR=88,padT=20,priceH=(H-60)*.74,dpr=window.devicePixelRatio||1;
    canvas.width=W*dpr;canvas.height=H*dpr;canvas.style.width='100%';canvas.style.height=H+'px';const c=canvas.getContext('2d');c.scale(dpr,dpr);
    let minP=Math.min(...rows.map(r=>r.low)),maxP=Math.max(...rows.map(r=>r.high));const gap=(maxP-minP||maxP*.01)*.08;minP-=gap;maxP+=gap;
    ({minP,maxP}=priceRange(selected.state,minP,maxP));
    const y=p=>padT+(maxP-p)/(maxP-minP)*priceH,cw=(W-padL-padR)/rows.length,maxV=Math.max(1,...rows.map(r=>r.volume||0));
    c.font='11px system-ui';c.fillStyle=getComputedStyle(canvas).getPropertyValue('--text-secondary').trim()||'#a6adbf';c.strokeStyle=getComputedStyle(canvas).getPropertyValue('--border').trim()||'#30394a';
    for(let j=0;j<5;j++){const p=minP+(maxP-minP)*j/4;c.beginPath();c.moveTo(padL,y(p));c.lineTo(W-padR,y(p));c.stroke();c.fillText(priceFmt(p,options),2,y(p));}
    rows.forEach((r,j)=>{const x=padL+(j+.5)*cw;c.strokeStyle=c.fillStyle=r.close>=r.open?'#18bf78':'#ef5350';c.beginPath();c.moveTo(x,y(r.high));c.lineTo(x,y(r.low));c.stroke();c.fillRect(x-cw*.3,Math.min(y(r.open),y(r.close)),Math.max(1,cw*.6),Math.max(1,Math.abs(y(r.open)-y(r.close))));if(options.showVolume!==false){c.globalAlpha=.65;const volumeHeight=(H-priceH-70)*(r.volume||0)/maxV;c.fillRect(x-cw*.3,H-40-volumeHeight,Math.max(1,cw*.6),volumeHeight);c.globalAlpha=1;}});
    c.fillStyle=getComputedStyle(canvas).getPropertyValue('--text-secondary').trim()||'#9da9bc';drawTimeAxis(c,rows,{W,padL,padR},options,selected.state,H-15);
    (options.showMovingAverages===false?[]:[5,10,30,60]).forEach((n,j)=>{c.strokeStyle=['#ffad00','#18bf78','#29b6f6','#a778ff'][j];c.beginPath();let started=false;rows.forEach((r,k)=>{const index=selected.start+k;if(index<n-1)return;const avg=full.slice(index-n+1,index+1).reduce((s,b)=>s+b.close,0)/n,x=padL+(k+.5)*cw;if(!started){c.moveTo(x,y(avg));started=true;}else c.lineTo(x,y(avg));});c.stroke();});
    decorate(canvas,{...options,canvas,full,rows,interval:options.interval,volumeUnit:options.volumeUnit,ma:options.showMovingAverages===false?[]:[5,10,30,60],maColors:['#ffad00','#18bf78','#29b6f6','#a778ff'],interactive:options.interactive!==false,geometry:{W,H,padL,padR,padT,priceH,minP,maxP},redraw:()=>render(canvas,full,options)});
    options.onViewport?.({rows,geometry:{W,H,padL,padR,padT,priceH,minP,maxP}});
  }
  window.MoneyTradingChart={createView,windowFor,pan,latest,zoom,countdown,select,decorate,clear,render,statusFor,restoreView,scheduleFrame,scalePrice,resetPrice,priceRange,pivotLevels,supportResistanceLineLayout,drawSupportResistance,paperMarkersFor,mergeHistory,measureRange,verifyPaperEvidenceEnvelope,verifyPaperExecutionEvidenceEnvelope,formatPaperExecutionEvidence};
  window.MoneyTradingChart.priceAlertDraft=priceAlertDraft;
  Object.assign(window.MoneyTradingChart,{dispose,axisLabel,drawTimeAxis,explainSource,sourceExplanationText,renderSourceDetails,showSourceState,cursorIndexAtTime,getCursor,pickCandle,temporalEvidenceRows,getTemporalSeries,snapshotView,applySavedView,navigateClosedEvidence});
  window.MoneyTradingChart.visibleRows=canvas=>mounts.get(canvas)?.info?.rows;
  window.MoneyTradingChart.redraw=canvas=>mounts.get(canvas)?.info?.redraw();
  function whenDomReady(callback) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', callback, { once: true });
    else callback();
  }
  whenDomReady(()=>{const css=document.createElement('style');css.textContent='.mm-contract-chart:fullscreen,.mm-trading-fullscreen{background:var(--bg-secondary);padding:16px;overflow:auto}.mm-trading-fullscreen{position:fixed;inset:0;z-index:10000}';document.head.append(css);document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelectorAll('.mm-trading-fullscreen').forEach(host=>{host.classList.remove('mm-trading-fullscreen');host.querySelector('[data-contract-fullscreen]').textContent='全屏';window.MoneyTradingChart.redraw(host.querySelector('canvas'));});});});
  whenDomReady(()=>{const style=document.createElement('style');style.textContent='.mm-trading-chart{position:relative;min-width:0}.mm-trading-chart.mm-trading-measuring{z-index:7}.mm-trading-status{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:11px;color:var(--text-secondary);font-variant-numeric:tabular-nums}.mm-trading-zone{font-size:11px;padding:4px 8px;border:1px solid var(--border);border-radius:8px;background:var(--bg-secondary);color:var(--text-primary)}.mm-trading-readout{min-height:44px;font-size:12px;line-height:1.8;color:var(--text-secondary);font-variant-numeric:tabular-nums;padding:8px 4px}.mm-trading-readout span{color:var(--purple)}.mm-trading-crosshair{position:absolute;left:0;touch-action:pan-y;cursor:crosshair}.mm-trading-latest{position:absolute;right:94px;bottom:24px;background:var(--bg-secondary);color:var(--text-primary);border:1px solid var(--border);border-radius:8px;padding:8px}.mm-trading-latest[hidden]{display:none}.mm-paper-marker-detail{padding:8px;margin:6px 0;border:1px solid var(--border);border-radius:9px;background:var(--bg-secondary);color:var(--text-primary)}.mm-paper-marker-detail p{margin:0 0 6px;line-height:1.55;overflow-wrap:anywhere}.mm-paper-marker-detail [data-paper-evidence-details]{margin:6px 0 0;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--bg-primary);color:var(--text-primary);font:11px/1.6 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}.mm-paper-marker-detail [data-paper-evidence-details][hidden]{display:none}';document.head.append(style);const each=fn=>document.querySelectorAll('.mm-trading-chart canvas:not(.mm-trading-crosshair)').forEach(canvas=>{const m=mounts.get(canvas);if(m?.info && canvas.getClientRects().length && !document.hidden)fn(m);});new MutationObserver(records=>{if(records.some(r=>r.type==='childList'&&r.removedNodes.length))releaseDetachedCharts();if(records.some(r=>r.type==='attributes'))each(m=>queuePaint(m,true));}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme'],childList:true,subtree:true});document.addEventListener('visibilitychange',()=>{if(!document.hidden)each(m=>queuePaint(m));});setInterval(()=>each(updateClock),1000);});
})();
