(() => {
  'use strict';
  const names = { stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场' };
  const modelSources = { 'random-free':'目录随机抽选后冻结', fixed:'手动指定后冻结', unknown:'历史来源未记录（不推断）' };
  let controller, version = 0;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  function headers() {
    const token = document.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('mm_csrf='));
    return {'Content-Type':'application/json',...(token ? {'x-csrf-token':decodeURIComponent(token.slice(8))} : {})};
  }
  function visible() { return !window.mm_isGuest && document.getElementById('paper-tab')?.classList.contains('active') && !document.hidden; }
  async function refresh(market) {
    controller?.abort(); const seq = ++version;
    if (window.mm_isGuest) { document.getElementById('mm-automatic-comparison')?.remove(); return; }
    if (!visible() || !names[market]) return;
    let panel = document.getElementById('mm-automatic-comparison');
    if (!panel) {
      panel = document.createElement('section'); panel.id = 'mm-automatic-comparison'; panel.className = 'glass-card';
      panel.classList.add('mm-auto-comparison');
      document.getElementById('ai-runners-list')?.before(panel);
    }
    if(panel.dataset.market!==market){panel.dataset.market=market;panel.textContent=names[market]+' · 正在读取当前市场的对照状态…';}
    controller = new AbortController();
    try {
      const res = await fetch('/api/ai-runners/comparisons/automatic', {cache:'no-store',signal:controller.signal}), payload = await res.json();
      if (seq !== version || !visible()) return;
      if (!res.ok || !payload.success) throw new Error(payload.reason || '自动对照状态不可用');
      const state = payload.data, group = state.groups.find(row => row.market === market), history = state.history.filter(row => row.market === market);
      const latest = history[0];
      const evidence = latest?.id && payload.diagnostics?.[market]?.roundId === latest.id ? payload.diagnostics[market] : null;
      const resetDay = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.budget?.day || '')) ? new Date(`${payload.budget.day}T00:00:00.000Z`) : null;
      const reset = resetDay && Number.isFinite(resetDay.getTime()) && resetDay.toISOString().slice(0,10) === payload.budget.day ? new Date(resetDay.getTime()+86400000).toISOString().slice(0,10)+' 00:00 UTC' : null;
      const remaining = Number.isSafeInteger(payload.budget?.remaining) && payload.budget.remaining >= 0 && payload.budget.remaining <= 24 ? payload.budget.remaining : null;
      const nextSteps=[];
      if (!payload.featureEnabled) nextSteps.push('服务端功能已关闭；检查配置后刷新状态。');
      else if (!group) nextSteps.push('可先核对自选，再确认建立当前市场对照。');
      else {
        if (!state.enabled) nextSteps.push('全局调度已关闭；启用整点调度需要确认。');
        if (group.paused) nextSteps.push('此市场已暂停；可使用“恢复此市场”，恢复操作需要确认。');
        if (remaining !== null && remaining < 2) nextSteps.push(`共享额度不足：本轮需要 2 次；${reset ? `下一 UTC 日从 ${reset} 开始重新统计` : '重置时间未知，请刷新状态'}。`);
        if (latest?.groupId === group.groupId && evidence?.quote?.status === 'failed') nextSteps.push('最近轮次的报价检查未通过；检查报价来源和时间，等待可用证据后再观察。');
        if (latest?.groupId === group.groupId && evidence?.model?.status === 'failed') nextSteps.push('最近轮次记录了模型失败；检查已记录原因和模型配置。');
        if (latest?.groupId === group.groupId && evidence?.risk?.status === 'failed') nextSteps.push('最近轮次有未通过的门控；查看已保存的风控原因。');
        if (!nextSteps.length) nextSteps.push('查看最近轮次和账户详情；下一轮受整点、轮转、额度及数据门控约束。');
      }
      const stageLabels = {snapshot:'快照',quote:'报价检查',model:'模型',risk:'风控',orders:'模拟订单'};
      const stageSummary = evidence ? Object.entries(stageLabels).map(([key,label]) => {
        const stage=evidence[key] || {}, stateLabel=({recorded:'有记录',failed:'未通过',unknown:'未知'})[stage.status] || '未知';
        return `<li><strong>${label} · ${stateLabel}</strong><span>${escape(stage.reason || '阶段证据未记录')}${Number.isSafeInteger(stage.count) ? ` · ${stage.count} 项` : ''}</span></li>`;
      }).join('') : '';
      const renderRounds = rows => rows.map(row => `<li><time>${escape(row.at)}</time><strong>${escape(row.instrument)}</strong><span class="mm-auto-round-state">${escape({running:'执行中',completed:'已记录',waiting:'等待',failed:'失败',cancelled:'已取消'}[row.status] || row.status)}</span><span class="mm-auto-round-reason">${escape(row.reason || '—')}</span></li>`).join('');
      panel.innerHTML = `<header class="mm-auto-head"><div><h3>${escape(names[market])} · 自动前向对照</h3><p>三个独立账户各 1000 虚拟 USD；AI 评审不交易、不参与收益排名。</p></div><span class="mm-auto-badge">${state.enabled ? '调度已启用' : '调度已关闭'}</span></header>
        <div class="mm-auto-settings"><label>模型选择 <select data-model-selection><option value="random-free">随机选择免费模型并冻结本组</option><option value="fixed">手动指定具体模型 ID</option></select></label>
        <label data-fixed-model-row hidden>固定模型 ID <input type="text" data-fixed-model maxlength="160" value="${escape(group?.model || '')}" placeholder="例如 provider/model:free" autocomplete="off"></label></div>
        <div class="mm-auto-summary"><span>全局调度：${state.enabled ? '已启用' : '关闭'}</span><span>每小时最多一轮</span><span>UTC 共享剩余额度 ${escape(payload.budget.remaining)}/24</span></div>
        <div class="mm-auto-actions">
        <button type="button" class="tab" data-global>${state.enabled ? '暂停全部对照' : '启用整点调度'}</button><button type="button" class="tab" data-rebuild>${group ? '按当前自选重建' : '冻结当前自选建立对照'}</button>
        ${group ? `<button type="button" class="tab" data-pause>${group.paused ? '恢复此市场' : '暂停此市场'}</button><button type="button" class="tab" data-report>比较三个账户</button>` : ''}<button type="button" class="tab" data-refresh>刷新状态</button></div>
        <div class="mm-auto-group">${group ? `<div><span>冻结标的</span><strong>${group.instruments.map(escape).join(' / ')}</strong></div><div><span>本组冻结模型</span><strong>${escape(group.model)}</strong></div><div><span>模型来源：${escape(modelSources[group.modelSelection] || modelSources.unknown)}</span><span>${group.paused ? '此市场已暂停' : '等待轮转'}</span></div>` : '尚未创建对照；只选管理员已核验自选，最多5个，不跨市场补位。'}</div>
        <section class="mm-auto-diagnostics" data-auto-diagnostics aria-label="对照运行诊断"><h4>运行诊断</h4><p>当前：${!payload.featureEnabled ? '服务端功能已关闭' : !group ? '尚未创建当前市场对照' : !state.enabled ? '全局调度已关闭' : group.paused ? '此市场已暂停' : '调度已启用，等待轮转'} · UTC 剩余额度 ${escape(payload.budget.remaining)}/24</p><p>${latest ? `最近记录${group && latest.groupId !== group.groupId ? '（旧对照组）' : !group ? '（当前无对照组）' : ''}：${escape(latest.at)} · ${escape(latest.instrument)} · ${escape({running:'执行中',completed:'已记录',waiting:'等待',failed:'失败',cancelled:'已取消'}[latest.status] || latest.status)} · ${escape(latest.reason || '原因未记录')}` : '当前市场暂无已保存轮次。'}</p><p><strong>可采取的下一步：</strong>${nextSteps.map(escape).join(' ')}</p>${stageSummary ? `<ul>${stageSummary}</ul>` : '<p>报价、快照、模型、风控和订单的阶段证据未记录；状态未知。</p>'}<p>轮次完成不代表产生模拟成交。请查看下方历史或比较账户详情。</p></section>
        ${group?.excluded?.length ? `<details><summary>未纳入的自选及原因</summary>${group.excluded.map(row => `<p>${escape(row)}</p>`).join('')}</details>` : ''}
        <details class="mm-auto-notes"><summary>查看对照规则与额度说明</summary><p>持有基准只计算。现有自主跑单不受本开关影响。随机只在建组时发生：从 OpenRouter 当前免费文本模型目录选一个具体模型并冻结，三账户共用；目录不可用时不建组。恢复后最早下个整点；来源过期或能力不足整轮等待，不调用模型。低于20笔平仓不提供可靠胜率或排名。失败请求不退还额度。</p></details>
        <div data-auto-status role="status" aria-live="polite"></div><section class="mm-auto-history" aria-label="轮次记录"><h4>最近轮次</h4><ol>${renderRounds(history.slice(0,5)) || '<li>暂无轮次记录</li>'}</ol>${history.length > 5 ? `<details data-history-details><summary>查看其余 ${history.length - 5} 条已保存记录</summary><ol>${renderRounds(history.slice(5))}</ol></details>` : ''}</section>`;
      const status = panel.querySelector('[data-auto-status]');
      const modelSelection=panel.querySelector('[data-model-selection]'),fixedModelRow=panel.querySelector('[data-fixed-model-row]');
      modelSelection.value='random-free';fixedModelRow.hidden=true;
      modelSelection.onchange=()=>{fixedModelRow.hidden=modelSelection.value!=='fixed';};
      const post = async (path, body) => {
        panel.querySelectorAll('button').forEach(b => b.disabled = true);
        try {
          const result = await fetch('/api/ai-runners/comparisons/automatic/' + path, {method:'POST',headers:headers(),body:JSON.stringify(body),signal:controller.signal});
          const response = await result.json(); if (!result.ok || !response.success) throw new Error((response.reason || '操作失败') + (response.excluded?.map(row => '；' + row.instrument + '：' + row.reason).join('') || ''));
          if(seq !== version || !visible())return;
          await refresh(market);
        } catch (error) { if(error.name !== 'AbortError') status.textContent = error.message; }
        finally { if(seq===version)panel.querySelectorAll('button').forEach(b => b.disabled = false); }
      };
      panel.querySelector('[data-global]').onclick = () => { if (state.enabled || window.confirm('启用新增对照整点调度？共用UTC每日24次模型请求额度，可能产生模型费用，只允许模拟订单。')) post('control',{enabled:!state.enabled}); };
      panel.querySelector('[data-rebuild]').onclick = () => {
        const selection=modelSelection.value,model=panel.querySelector('[data-fixed-model]').value.trim();
        if(selection==='fixed'&&(!model || model==='openrouter/free' || model==='openrouter/auto')){status.textContent='请填写具体模型 ID；不能使用自动路由。';return;}
        if (!window.confirm('按当前管理员自选冻结最多5个标的？旧对照账户、持仓和历史保留，不再调度旧组。')) return;
        let pinned=[];try{pinned=JSON.parse(localStorage.getItem('mm-watchlist-pins-v1') || '[]');}catch{}
        post('rebuild',{market,pinned,modelSelection:selection,...(selection==='fixed'?{model}:{})});
      };
      if(group){panel.querySelector('[data-pause]').onclick=()=>{if(group.paused&&!window.confirm('恢复此市场的整点对照调度？恢复后最早下个整点执行，并受额度和数据门控约束。'))return;post('control',{market,paused:!group.paused});};
        panel.querySelector('[data-report]').onclick=()=>fetch('/api/ai-runners/comparisons/'+encodeURIComponent(group.groupId),{signal:controller.signal}).then(r=>r.json()).then(data=>{
          if(seq===version && visible() && data.success && window.compareAiRunners){
            const ids=new Set(data.data.runnerIds);
            document.querySelectorAll('[data-ai-compare-id]').forEach(input=>input.checked=ids.has(input.value));
            window.compareAiRunners();
          }
        }).catch(error=>{status.textContent=error.message;});}
      panel.querySelector('[data-refresh]').onclick = () => refresh(market);
      if (!payload.featureEnabled) panel.querySelectorAll('button:not([data-refresh])').forEach(b => b.disabled = true);
    } catch (error) {
      if(error.name !== 'AbortError' && seq === version) {
        panel.innerHTML = `<div class="mm-auto-error" role="status"><span>自动对照：${escape(error.message || '读取失败')}</span><button type="button" data-retry>重试</button></div>`;
        panel.querySelector('[data-retry]').onclick = () => refresh(market);
      }
    }
  }
  window.addEventListener('mm-workspace-context',()=>{if(!visible()){controller?.abort();version++;}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){controller?.abort();version++;}});
  window.MoneyMoneyAutomaticComparison = { refresh };
})();
