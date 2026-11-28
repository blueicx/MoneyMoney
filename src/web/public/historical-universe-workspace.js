(function(root){'use strict';
 let panel,controller,key='',generation=0,draft=null,busy=false;
 const api='/api/research/historical-universes';
 const scope=()=>{const shell=document.getElementById('market-workspace-shell');return {market:shell?.dataset.marketScope||'',workspace:shell?.dataset.workspace||''};};
 const active=()=>root.mm_isLoggedIn===true&&root.mm_isGuest!==true&&scope().market==='stocks'&&scope().workspace==='research-lab'&&!document.hidden;
 function controls(){if(!panel)return;panel.querySelector('[data-confirm]').hidden=!draft;for(const selector of ['[data-capture]','[data-list]','[data-confirm]'])panel.querySelector(selector).disabled=busy;}
 function invalidate(){generation++;controller?.abort();controller=null;draft=null;busy=false;if(panel)panel.querySelector('[data-output]').textContent='';controls();}
 function sync(){const next=JSON.stringify(scope());if(next!==key||!active()){invalidate();key=next;}if(panel)panel.hidden=!active();}
 async function request(url,body,headers={}){
  if(!active()||busy)return;const current=controller=new AbortController(),context=key,operation=++generation;busy=true;controls();
  const valid=()=>!current.signal.aborted&&operation===generation&&context===key&&active();
  const token=document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mm_csrf='));
  try{
   const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal:current.signal,headers:{'content-type':'application/json',...(token?{'x-csrf-token':decodeURIComponent(token.slice(8))}:{}),...headers},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
   const result=await response.json();if(!valid())return;if(!response.ok||result.success===false)throw Error(result.reason||'历史标的池请求失败');return result;
  }catch(error){if(valid()&&error.name!=='AbortError')panel.querySelector('[data-output]').textContent=error.message;}
  finally{if(operation===generation){busy=false;controller=null;controls();}}
 }
 function install(){
  const host=document.getElementById('mm-research-lab');if(!host||panel)return;panel=document.createElement('details');panel.className='mm-data-assets';panel.dataset.historicalUniverse='';
  panel.innerHTML='<summary>历史标的池证据</summary><p>使用已保存的股票成员证据；来源声明、观察和抓取时间均保留。未知行业及退市状态不推算，不能证明观察间成员未变。</p><label>已保存证据 ID <input data-evidence-id maxlength="200"></label> <label>截止时点（含时区） <input data-asof placeholder="2025-01-01T00:00:00Z"></label> <button type="button" data-capture>预览固定观察</button> <button type="button" data-confirm hidden>确认保存固定观察</button> <button type="button" data-list>读取截止时点已保存记录</button><pre data-output style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto" aria-live="polite"></pre>';
  const output=panel.querySelector('[data-output]');
  panel.querySelectorAll('input').forEach(input=>input.addEventListener('input',invalidate));
  panel.querySelector('[data-capture]').onclick=async()=>{
   if(busy)return;invalidate();const evidenceId=panel.querySelector('[data-evidence-id]').value.trim(),asOf=panel.querySelector('[data-asof]').value.trim();if(!evidenceId||!asOf){output.textContent='请填写证据 ID 和带时区截止时点';return;}
   const input={market:'stocks',evidenceId,asOf,requestId:root.crypto.randomUUID()},result=await request(api+'/preview',input);if(!result)return;
   draft={input,...result.data};output.textContent='待确认的固定观察（尚未保存）\n'+JSON.stringify(result.data.preview,null,2);controls();
  };
  panel.querySelector('[data-confirm]').onclick=async()=>{
   if(busy||!draft)return;const selected=draft;
   if(!root.confirm('确认追加保存这份成员观察？来源声明及未知覆盖保持原样。')){output.textContent='已取消，尚未保存；可继续查看或重新预览。';return;}
   const result=await request(api+'/confirm',{input:selected.input,expiresAt:selected.expiresAt,previewHash:selected.preview.contentHash,previewToken:selected.previewToken,acknowledge:true},{'If-Match':String(selected.revision),'Idempotency-Key':selected.input.requestId});
   if(!result||draft!==selected)return;draft=null;output.textContent=JSON.stringify(result.data,null,2);controls();
  };
  panel.querySelector('[data-list]').onclick=async()=>{if(busy)return;invalidate();const asOf=panel.querySelector('[data-asof]').value.trim();if(!asOf){output.textContent='请填写截止时点';return;}const result=await request(api+'?'+new URLSearchParams({asOf}));if(result)output.textContent=JSON.stringify(result.data,null,2);};
  host.append(panel);sync();
 }
 function initialize(){install();const shell=document.getElementById('market-workspace-shell');if(shell)new MutationObserver(()=>{install();sync();}).observe(shell,{attributes:true,attributeFilter:['data-market-scope','data-workspace']});root.addEventListener('mm-workspace-context',()=>{install();sync();});document.addEventListener('visibilitychange',sync);}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})(window);
