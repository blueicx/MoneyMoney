(() => {
  'use strict';
  const codec=window.MoneyOfflineWorkpackCrypto, get=id=>document.getElementById(id);
  const documents=get('documents'), noteShell=get('notes'), status=get('reader-status'), print=get('print'), lock=get('lock'), target=get('entry');
  let loaded=null, annotations=[], busy=false, unsaved=false;
  const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
  const mark=(message,error=false)=>{status.textContent=message;status.dataset.error=String(error);};
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,sha=/^[a-f0-9]{64}$/,encoded=new TextEncoder();
  const digest=async(input)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoded.encode(JSON.stringify(input)))),
    byte=>byte.toString(16).padStart(2,'0')).join('');
  const names={project:'项目',snapshot:'快照',chart:'静态图表',report:'冻结复盘'};
  function handle(work){
    return async event=>{
      event?.preventDefault();if(busy)return;busy=true;
      const controls=[...document.querySelectorAll('button,input,select,textarea')].filter(n=>!n.disabled);
      controls.forEach(n=>n.disabled=true);
      try{mark(await work()||'');}catch(error){mark(error.message||'文件不可读取',true);}
      finally{controls.forEach(n=>n.disabled=false);busy=false;}
    };
  }
  async function validate(pack){
    const m=pack.manifest, docs=pack.documents;
    if(!m||m.schemaVersion!==1||m.kind!=='research-workpack-manifest'||!uuid.test(m.id)||!Array.isArray(m.entries)||
      !m.entries.length||m.entries.length>13||!Array.isArray(docs)||docs.length!==m.entries.length||!sha.test(pack.signature)||
      !m.project||!Array.isArray(m.omitted)||!m.build)throw Error('工作包清单无效');
    const slots=new Set();
    for(const [index,e] of m.entries.entries()){
      const doc=docs[index];
      if(!e||!Object.prototype.hasOwnProperty.call(names,e.kind)||typeof e.entryId!=='string'||!/^(?:project|(?:snapshot|chart|report)-[1-9][0-9]?)$/.test(e.entryId)||
        slots.has(e.entryId)||!doc||doc.entryId!==e.entryId||!doc.body||await digest(doc.body)!==e.bodyHash)throw Error('工作包条目 Hash 或身份不一致');
      slots.add(e.entryId);
    }
    return pack;
  }
  function pair(card,title,value){
    card.append(node('h3',title),node('p',value??'未知'));
  }
  function jsonDetails(card,title,body){
    const details=node('details'), pre=node('pre',JSON.stringify(body,null,2));details.append(node('summary',title),pre);card.append(details);
  }
  function plot(card,body){
    const points=Array.isArray(body.points)?body.points:[];
    if(points.length<2||points.length>360||!points.every(p=>p&&Number.isFinite(p.close)))return pair(card,'静态图表','可用收盘记录不足。');
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'), line=document.createElementNS(ns,'polyline');
    const values=points.map(p=>p.close), min=Math.min(...values), max=Math.max(...values), range=max-min||1;
    svg.setAttribute('viewBox','0 0 640 180');svg.setAttribute('role','img');svg.setAttribute('aria-label','已保存收盘价静态折线');
    line.setAttribute('points',values.map((value,index)=>[10+620*index/(values.length-1),165-150*(value-min)/range].join(',')).join(' '));
    line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');line.setAttribute('stroke-width','2');svg.append(line);card.append(svg);
    card.append(node('p',(points[0].time??'未知')+' → '+(points.at(-1).time??'未知')+' · '+(body.currency??'币种未知')+' · '+min+'–'+max));
  }
  function render(){
    const {manifest,documents:docs}=loaded, list=node('section');list.className='card stack';
    list.append(node('h2','工作包清单'),node('p','项目版本 '+manifest.project.version+' · '+manifest.project.market),
      node('p','构建 '+manifest.build.version+' · '+manifest.build.commit),node('p','未包含：'+manifest.omitted.join('、')));
    const details=docs.map((doc,index)=>{
      const entry=manifest.entries[index],body=doc.body,card=node('article');card.className='card stack';
      card.append(node('h2',names[entry.kind]+' · '+entry.label),node('small','来源 Hash '+entry.sourceHash+' · 条目 Hash '+entry.bodyHash));
      if(entry.kind==='project'){
        for(const [key,title] of [['question','研究问题'],['hypothesis','假设'],['counterEvidence','反证'],['acceptance','验收条件']])pair(card,title,body[key]);
      }else if(entry.kind==='chart'){
        card.classList.add('chart-sheet');
        plot(card,body);pair(card,'已导出 / 已保存',body.exportedCount+' / '+body.savedCount);
      }else if(entry.kind==='report'){
        const cols=body.retrospective?.columns??[];
        card.append(node('p',body.retrospective?.reason??'已保存复盘'));
        for(const column of cols){
          pair(card,column.kind+' · '+column.id,column.pinnedHash);
          if(column.pinnedSummary)jsonDetails(card,'关联时摘要',column.pinnedSummary);
          else card.append(node('p','关联时未保存摘要。'));
        }
        for(const item of body.conclusions??[])pair(card,'已保存阶段结论',item.text);
      }else if(body.rows){
        pair(card,'已导出 / 已保存',body.exportedCount+' / '+body.savedCount);
        pair(card,'来源及口径',(body.source??'未知')+' · '+(body.currency??'币种未知')+' · '+(body.adjustment??'复权未知'));
        jsonDetails(card,'查看 K 线记录',body.rows);
      }else{
        pair(card,'观察与抓取',body.observedAt+' / '+body.fetchedAt);
        jsonDetails(card,'查看保存字段',body.fields);
      }
      return card;
    });
    documents.replaceChildren(list,...details);documents.hidden=false;noteShell.hidden=false;
    target.replaceChildren(...manifest.entries.map(e=>{const option=node('option',names[e.kind]+' · '+e.label);option.value=e.entryId;return option;}));
    get('note-list').replaceChildren();
  }
  function clear(){
    loaded=null;annotations=[];unsaved=false;
    documents.replaceChildren();documents.hidden=true;noteShell.hidden=true;
    get('note-list').replaceChildren();target.replaceChildren();
    get('note-text').value='';get('return-password').value='';
  }
  function abandon(){return !unsaved||confirm('当前批注尚未导出。放弃这些批注吗？');}
  get('unlock').addEventListener('submit',handle(async()=>{
    if(!abandon())return '已保留当前工作包。';
    clear();
    const file=get('workpack').files[0],secret=get('workpack-password').value;
    get('workpack-password').value='';
    if(!file||file.size>codec.maxTextBytes)throw Error('工作包大小超过上限');
    loaded=await validate(await codec.decrypt('research',await file.text(),secret));
    render();return '已解锁。可离线阅读、打印或制作返还批注。';
  }));
  get('add-note').addEventListener('submit',handle(async()=>{
    if(!loaded||annotations.length>=30)throw Error('最多 30 条批注');
    const text=get('note-text').value.trim();
    if(!text||text.length>1500)throw Error('批注正文无效');
    annotations.push({id:crypto.randomUUID(),entryId:target.value,text});
    get('note-list').append(node('li',target.selectedOptions[0].textContent+'：'+text));get('note-text').value='';unsaved=true;
    return '已加入清单；仍须下载加密文件保存。';
  }));
  get('return-notes').addEventListener('submit',handle(async()=>{
    if(!loaded||!annotations.length)throw Error('请先加入批注');
    const pass=get('return-password').value;get('return-password').value='';
    const {manifest,signature}=loaded, packed=await codec.encrypt('annotations',{manifest,signature,annotations},pass);
    const url=URL.createObjectURL(new Blob([packed],{type:'application/octet-stream'})),a=node('a');
    a.href=url;a.download='research-notes-'+manifest.id+'.mmnotes';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    unsaved=false;return '已下载加密批注。在线工作台需要手动预览并确认导入。';
  }));
  lock.addEventListener('click',()=>{if(abandon()){clear();get('unlock').reset();mark('已清除解密内容。');}});
  print.addEventListener('click',()=>{if(loaded&&confirm('打印或另存 PDF 会生成明文资料，继续吗？'))window.print();});
  addEventListener('beforeunload',event=>{if(unsaved){event.preventDefault();event.returnValue='';}});
})();
