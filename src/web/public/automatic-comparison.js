(() => {
  'use strict';
  const names = { stocks:'股票',options:'期权',crypto:'虚拟币',prediction:'预测市场' };
  const modelSources = { 'random-free':'目录随机抽选后冻结', fixed:'手动指定后冻结', unknown:'历史来源未记录（不推断）' };
  const timelineStages = { schedule:'调度', budget:'额度', quote:'报价', snapshot:'快照', model:'模型', risk:'风控', orders:'模拟订单' };
  const timelineStatuses = { started:'处理中', passed:'已完成', blocked:'受阻', failed:'失败', skipped:'跳过' };
  let controller, version = 0;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  function headers() {
    const token = document.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('mm_csrf='));
    return {'Content-Type':'application/json',...(token ? {'x-csrf-token':decodeURIComponent(token.slice(8))} : {})};
  }
  function visible() { return !window.mm_isGuest && document.getElementById('paper-tab')?.classList.contains('active') && !document.hidden; }
  function installInsights(panel, group, seq) {
    if (!group) return;
    const details=document.createElement('details');
    details.className='mm-auto-notes';details.dataset.comparisonInsights='';
    const title=document.createElement('summary'), output=document.createElement('div');
    title.textContent='转化漏斗、错失机会与策略挑战';
    output.setAttribute('role','status');
    details.append(title,output);
    panel.querySelector('[data-auto-diagnostics]').after(details);
    let loaded=false;
    details.addEventListener('toggle',async()=>{
      if(!details.open || loaded || seq!==version || !visible())return;
      loaded=true;output.textContent='正在核验本代次的保存记录…';
      try {
        const params=new URLSearchParams({market:group.market,groupId:group.groupId,generation:String(group.generation)});
        const response=await fetch('/api/ai-runners/comparisons/automatic/insights?'+params,{cache:'no-store',signal:controller.signal});
        const {success,data,reason}=await response.json();
        if(seq!==version || !visible() || !details.isConnected)return;
        if(!response.ok || !success)throw Error(reason||'对照历史暂不可用');
        if(data.market!==group.market || data.groupId!==group.groupId || data.generation!==group.generation)throw Error('对照版本已变更，请刷新');
        output.replaceChildren();
        const line=(value,tag='p')=>{const node=document.createElement(tag);node.textContent=value;output.append(node);return node;};
        const {funnel:f,challenge:c}=data;
        line('第 '+group.generation+' 代 · '+(data.truncated?'最近 ':'')+data.total+' 轮 · 仅读取保存证据');
        if(!data.total){line('此代次暂无调度记录。其他代次请查阅下方历史。');return;}
        line('调度 '+f.scheduled+' → 核验快照 '+f.snapshots+' → 有决策 '+f.decisions+' → 订单引用 '+f.orders+' → 账本核验成交 '+f.filled,'strong');
        line('每轮至多计一次。未核验不代表未成交。');
        for(const row of data.causes){
          const p=line(row.label+' · '+row.count+' 轮（'+(100*row.count/data.total).toFixed(1)+'%）');
          const detail=[...panel.querySelectorAll('[data-round]')].find(d=>row.examples.includes(d.dataset.round));
          if(detail){
            const a=document.createElement('button');a.type='button';a.textContent='查看示例';
            a.onclick=()=>{const outer=detail.parentElement.closest('details');if(outer)outer.open=true;detail.open=true;detail.querySelector('summary').focus();};
            p.append(' ',a);
          }
        }
        line('阶段凭据 · 通过 / 受阻或失败 / 跳过 / 未知','strong');
        line(data.stages.map(r=>timelineStages[r.stage]+' '+[r.passed,r.blocked,r.skipped,r.unknown].join('/')).join(' · '));
        line('模型调用画像 · 费用未知','strong');
        for(const m of data.models){
          line(m.role+' · 成功 '+m.success+' · 失败 '+m.failed+' · 跳过 '+m.skipped+' · 未记录 '+m.unknown+
            ' · 延迟 P95 '+(m.p95Ms===null?'未知':m.p95Ms+' ms')+'（'+m.latencySamples+' 个样本）');
          line('已核验返回身份 '+(m.identities.map(x=>x.model+' × '+x.count).join('、')||'无')+' · 成功但身份未知 '+m.unverifiedIdentity);
        }
        line('拒单后续行情 · '+data.rejectedBuys+' 次明确买入意图，最多列出最近 12 次','strong');
        for(const row of data.opportunities){
          const p=line(row.at+' · '+row.instrument+' · '+row.role);
          if(/^\/api\/ai-runners\/[\w-]+\/history\/[\w-]+\/replay$/.test(row.url)){
            const a=document.createElement('a');a.href=row.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='查看固定证据';p.append(' ',a);
          }
          line(row.horizons.map(h=>h.minutes+' 分钟 '+(Number.isFinite(h.netReturnPct)?h.netReturnPct.toFixed(2)+'%':h.dataStatus==='pending'?'待成熟':'缺报价')).join(' · ')||row.reason);
        }
        if(data.rejectedBuys)line('仅为同来源采样、按原费率和滑点计算的假设回报，不证明可以成交。');
        line('策略挑战 · 规则与 AI 自主共同决策 '+c.paired+' 轮','strong');
        for(const arm of c.arms)line(arm.role+' · 完整平仓 '+arm.closed+' · 未配对 '+arm.unmatched+' · 成本可核对 '+arm.known+' · 平仓净价差 '+(arm.netUsd===null?'未知':arm.netUsd.toFixed(2)+' USD'));
        line(c.winner?'本窗口按平仓净价差领先：'+c.winner+'。仅为历史观察，不自动更换策略。':'暂无排名。仅统计美股同组完整配对的净价差；要求双方各至少 20 次完整平仓、模型身份和费用齐全。AI 评审不参赛。');
      }catch(error){
        loaded=false;
        if(seq===version && visible() && error.name!=='AbortError')output.textContent=error.message+'，可收起后重试。';
      }
    });
  }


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
      const currentTimeline = payload.timeline?.[market];
      const timelineEvents = currentTimeline?.latest?.events || [];
      const latestPassed = timelineEvents.filter(row => row.status === 'passed').at(-1);
      const activeStage = timelineEvents.at(-1);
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
      const renderRounds = rows => rows.map(row => `<li><time>${escape(row.at)}</time><strong>${escape(row.instrument)}</strong><span class="mm-auto-round-state">${escape({running:'执行中',completed:'已记录',waiting:'等待',failed:'失败',cancelled:'已取消'}[row.status] || row.status)}</span><span class="mm-auto-round-reason">${escape(row.reason || '—')}</span><details data-round="${escape(row.id)}"><summary>轮次时间线</summary><div role="status" aria-live="polite"></div></details></li>`).join('');
      panel.innerHTML = `<header class="mm-auto-head"><div><h3>${escape(names[market])} · 自动前向对照</h3><p>三个独立账户各 1000 虚拟 USD；AI 评审不交易、不参与收益排名。</p></div><span class="mm-auto-badge">${state.enabled ? '调度已启用' : '调度已关闭'}</span></header>
        <div class="mm-auto-settings"><label>模型选择 <select data-model-selection><option value="random-free">随机选择免费模型并冻结本组</option><option value="fixed">手动指定具体模型 ID</option></select></label>
        <label data-fixed-model-row hidden>固定模型 ID <input type="text" data-fixed-model maxlength="160" value="${escape(group?.model || '')}" placeholder="例如 provider/model:free" autocomplete="off"></label></div>
        <div class="mm-auto-summary"><span>全局调度：${state.enabled ? '已启用' : '关闭'}</span><span>每小时最多一轮</span><span>UTC 共享剩余额度 ${escape(payload.budget.remaining)}/24</span></div>
        ${currentTimeline ? `<p class="mm-auto-round-reason">最近完成阶段 ${escape(timelineStages[latestPassed?.stage] || '未知')} · 最近阶段 ${escape(timelineStages[activeStage?.stage] || '未知')}${activeStage ? ` ${escape(timelineStatuses[activeStage.status] || '未知')} · ${escape(activeStage.reason)}` : ''} · 最早可检查 ${escape(currentTimeline.earliestAt || '未知')} · ${escape(currentTimeline.reason)}</p>` : ''}
        <div class="mm-auto-actions">
        <button type="button" class="tab" data-global>${state.enabled ? '暂停全部对照' : '启用整点调度'}</button><button type="button" class="tab" data-rebuild>${group ? '按当前自选重建' : '冻结当前自选建立对照'}</button>
        ${group ? `<button type="button" class="tab" data-pause>${group.paused ? '恢复此市场' : '暂停此市场'}</button><button type="button" class="tab" data-report>比较三个账户</button>` : ''}<button type="button" class="tab" data-refresh>刷新状态</button></div>
        <div class="mm-auto-group">${group ? `<div><span>冻结标的</span><strong>${group.instruments.map(escape).join(' / ')}</strong></div><div><span>本组冻结模型</span><strong>${escape(group.model)}</strong></div><div><span>模型来源：${escape(modelSources[group.modelSelection] || modelSources.unknown)}</span><span>${group.paused ? '此市场已暂停' : '等待轮转'}</span></div>` : '尚未创建对照；只选管理员已核验自选，最多5个，不跨市场补位。'}</div>
        <section class="mm-auto-diagnostics" data-auto-diagnostics aria-label="对照运行诊断"><h4>运行诊断</h4><p>当前：${!payload.featureEnabled ? '服务端功能已关闭' : !group ? '尚未创建当前市场对照' : !state.enabled ? '全局调度已关闭' : group.paused ? '此市场已暂停' : '调度已启用，等待轮转'} · UTC 剩余额度 ${escape(payload.budget.remaining)}/24</p><p>${latest ? `最近记录${group && latest.groupId !== group.groupId ? '（旧对照组）' : !group ? '（当前无对照组）' : ''}：${escape(latest.at)} · ${escape(latest.instrument)} · ${escape({running:'执行中',completed:'已记录',waiting:'等待',failed:'失败',cancelled:'已取消'}[latest.status] || latest.status)} · ${escape(latest.reason || '原因未记录')}` : '当前市场暂无已保存轮次。'}</p><p><strong>可采取的下一步：</strong>${nextSteps.map(escape).join(' ')}</p>${stageSummary ? `<ul>${stageSummary}</ul>` : '<p>报价、快照、模型、风控和订单的阶段证据未记录；状态未知。</p>'}<p>轮次完成不代表产生模拟成交。请查看下方历史或比较账户详情。</p></section>
        ${group?.excluded?.length ? `<details><summary>未纳入的自选及原因</summary>${group.excluded.map(row => `<p>${escape(row)}</p>`).join('')}</details>` : ''}
        <details class="mm-auto-notes"><summary>查看对照规则与额度说明</summary><p>持有基准只计算。现有自主跑单不受本开关影响。随机只在建组时发生：从 OpenRouter 当前免费文本模型目录选一个具体模型并冻结，三账户共用；目录不可用时不建组。恢复后最早下个整点；来源过期或能力不足整轮等待，不调用模型。低于20笔平仓不提供可靠胜率或排名。失败请求不退还额度。</p></details>
        <div data-auto-status role="status" aria-live="polite"></div><section class="mm-auto-history" aria-label="轮次记录"><h4>最近轮次</h4><ol>${renderRounds(history.slice(0,5)) || '<li>暂无轮次记录</li>'}</ol>${history.length > 5 ? `<details data-history-details><summary>查看其余 ${history.length - 5} 条已保存记录</summary><ol>${renderRounds(history.slice(5))}</ol></details>` : ''}</section>`;
      installInsights(panel, group, seq);
      const status = panel.querySelector('[data-auto-status]');
      const appendEvidenceLink = (result, url, label) => {
        if (typeof url !== 'string' || !/^\/api\/(?:ai-runners\/comparisons\/|paper\/execution-evidence\?)/.test(url)) return;
        const a = document.createElement('a'); a.href = url; a.textContent = label; a.target = '_blank'; a.rel = 'noopener noreferrer';
        const line = document.createElement('p'); line.append(a); result.append(line);
      };
      panel.querySelectorAll('details[data-round]').forEach(detail => detail.addEventListener('toggle', async () => {
        if (!detail.open || detail.dataset.loaded || seq !== version || !visible()) return;
        const result = detail.querySelector('[role="status"]');
        result.textContent = '正在读取本轮证据…';
        detail.dataset.loaded = 'loading';
        try {
          const params = new URLSearchParams({ market, id: detail.dataset.round });
          const response = await fetch('/api/ai-runners/comparisons/automatic/timeline?' + params, { cache:'no-store', signal:controller.signal });
          const body = await response.json();
          if (seq !== version || !visible()) return;
          if (!response.ok || !body.success) throw Error(body.reason || '轮次证据不可用');
          const list = document.createElement('ul');
          const events = body.data.events || [];
          const recorded = new Set(events.map(row => row.stage));
          for (const row of events) {
            const li = document.createElement('li');
            li.textContent = `${row.at} · ${timelineStages[row.stage]} · ${timelineStatuses[row.status]} · ${row.reason}`;
            list.append(li);
          }
          result.replaceChildren(list);
          const missing = Object.entries(timelineStages).filter(([stage]) => !recorded.has(stage)).map(([, label]) => label);
          if (missing.length) { const note = document.createElement('p'); note.textContent = '证据未知 · ' + missing.join('、'); result.append(note); }
          appendEvidenceLink(result, body.data.replayUrl, '查看共同快照与决策');
          for (const fill of body.data.fills || []) appendEvidenceLink(result, fill.url, '已核验模拟成交 · ' + fill.orderId);
          detail.dataset.loaded = 'true';
        } catch (error) {
          delete detail.dataset.loaded;
          if (seq === version && visible() && error.name !== 'AbortError') result.textContent = `${error.message}，可收起后重新打开。`;
        }
      }));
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
