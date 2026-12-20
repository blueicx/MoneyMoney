function translateStrategyName(name){
  const key=String(name||"").toLowerCase();
  if(key.includes("momentum"))return "动量策略";
  if(key.includes("mean reversion"))return "均值回归策略";
  if(key.includes("order imbalance"))return "订单失衡策略";
  if(key.includes("sentiment"))return "AI 情绪策略";
  return name;
}
function translateAction(action) {if (!action) return "";const value = String(action).toUpperCase();if (value.includes("BUY")) return "买入";if (value.includes("SELL")) return "卖出";if (value === "HOLD") return "观望";return action;}
let categoriesData = [];
let categoryStatsCache = {};
let orderbooksCache = {};
let categoryOddsCache = {};
let selectedCategory = null;
let selectedMarket = null;
let showConditions = false;
let tradeState = { side: 'yes', orderType: 'LIMIT' };
function formatBeijingDateTime(value) {
  const time = new Date(value);
  if (!value || Number.isNaN(time.getTime())) return '';
  const formatted = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(time);
  return `${formatted} 北京时间`;
}
function safeNewsText(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
const mmPerformanceSamples = { chart: [], workspace: [], maxSamples: 60 };
function markMmPerformanceStage(name) {
  if (window.__MM_PERFORMANCE_TRACE__ === true && window.performance?.mark) {
    window.performance.mark(`moneymoney:${name}`);
  }
}
function recordMmPerformance(kind, name, durationMs) {
  if (!mmPerformanceSamples[kind] || !Number.isFinite(durationMs)) return;
  const rows = mmPerformanceSamples[kind];
  rows.push({ name: String(name), durationMs: Math.max(0, Math.round(durationMs * 100) / 100), at: new Date().toISOString() });
  if (rows.length > mmPerformanceSamples.maxSamples) rows.splice(0, rows.length - mmPerformanceSamples.maxSamples);
}
function saveChartLayoutPreference(key,value){
  if(window.mmPreferenceJournal)window.mmPreferenceJournal.record(key,value,{market:activeMarketScope,workspace:activeWorkspaceId});
  else localStorage.setItem(key,JSON.stringify(value));
}
window.MoneyMoneyPerformance = {
  record: recordMmPerformance,
  snapshot() {
    const navigation = performance.getEntriesByType?.('navigation')?.[0];
    const paint = performance.getEntriesByType?.('paint') || [];
    const resources=performance.getEntriesByType?.('resource')||[],scripts=resources.filter(row=>row.initiatorType==='script'),auth=resources.filter(row=>row.name===location.origin+'/api/auth/status').at(-1);
    return {
      navigationTiming: navigation ? { domInteractiveMs: Math.round(navigation.domInteractive), domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd), loadMs: Math.round(navigation.loadEventEnd) } : null,
      paint: Object.fromEntries(paint.map(entry => [entry.name, Math.round(entry.startTime)])),
      chart: mmPerformanceSamples.chart.slice(),
      workspace: mmPerformanceSamples.workspace.slice(),
      maxSamples: mmPerformanceSamples.maxSamples,
      pageTiming:{documentDownloadMs:navigation&&navigation.responseEnd>=navigation.responseStart?navigation.responseEnd-navigation.responseStart:null,authMs:auth?.duration??null,scriptRequests:scripts.length,scriptTransferBytes:scripts.reduce((sum,row)=>sum+(Number.isFinite(row.transferSize)?row.transferSize:0),0)},
    };
  },
};
let advisorLoading = false;
async function loadRiskPatrol(run = false) {
  const el = document.getElementById('risk-patrol-panel');
  if (!el) return;
  if (!['overview', 'prediction', 'watchlist'].includes(activeMarketScope)) {
    el.innerHTML = '<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--bg-secondary);font-size:11px;color:var(--text-secondary);">🛡️ 当前市场不使用旧版预测模拟持仓巡检。</div>';
    return;
  }
  if (run) el.innerHTML = '<div style="padding:8px 10px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);">🛡️ 正在巡检持仓...</div>';
  try {
    const res = await fetch(run ? '/api/advisor/risk-patrol/run' : '/api/advisor/risk-patrol', run ? { method: 'POST' } : { cache: 'no-store' });
    const payload = await res.json();
    if (!payload.success || !payload.data) throw new Error(payload.error || '巡检暂不可用');
    const d = payload.data;
    const icon = { danger: '🛑', profit: '🎯', watch: '👁️' };
    const color = { danger: 'var(--red)', profit: 'var(--green)', watch: 'var(--text-secondary)' };
    const rows = d.alerts.slice(0, 8).map(alert => {
      const pnl = alert.unrealizedPct == null ? '' :
        `<strong style="color:${alert.unrealizedPct >= 0 ? 'var(--green)' : 'var(--red)'};">${alert.unrealizedPct >= 0 ? '+' : ''}${safeNewsText(alert.unrealizedPct)}%</strong>`;
      const expiry = alert.minutesToExpiry == null ? '' : ` · ${safeNewsText(alert.minutesToExpiry)}分钟`;
      return `
        <div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:11px;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(alert.title)}">
              ${icon[alert.severity]} ${safeNewsText(alert.venue)} · ${safeNewsText(alert.symbol)} · ${safeNewsText(alert.direction)}
            </span>
            <span style="display:inline-flex;gap:6px;align-items:center;flex-shrink:0;">
              ${pnl}<span style="color:white;background:${color[alert.severity]};border-radius:99px;padding:2px 7px;font-size:10px;">${safeNewsText(alert.riskStateZh)}</span>
            </span>
          </div>
          <div style="margin-top:4px;color:var(--text-secondary);line-height:1.45;">${safeNewsText(alert.adviceZh)}<span>${expiry}</span></div>
        </div>`;
    }).join('');
    el.innerHTML = `
      <div style="margin-top:10px;background:var(--bg-card);border-radius:12px;padding:12px;">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:7px;">
          <div style="font-size:12px;font-weight:700;">🛡️ 持仓巡检</div>
          <button class="tab active" onclick="loadRiskPatrol(true)">立即巡检</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--text-secondary);margin-bottom:${d.alerts.length ? '8px' : '0'};">
          <span style="padding:4px 8px;border-radius:99px;background:var(--bg-secondary);">跟踪 <strong>${d.openPositions}</strong></span>
          <span style="padding:4px 8px;border-radius:99px;background:var(--bg-secondary);color:var(--red);">危险 <strong>${d.dangerCount}</strong></span>
          <span style="padding:4px 8px;border-radius:99px;background:var(--bg-secondary);color:var(--green);">止盈 <strong>${d.profitCount}</strong></span>
          <span style="padding:4px 8px;border-radius:99px;background:var(--bg-secondary);">观察 <strong>${d.watchCount}</strong></span>
        </div>
        ${rows || '<div style="font-size:11px;color:var(--text-secondary);">当前没有需要处理的模拟持仓。</div>'}
        ${d.lastError ? `<div style="margin-top:7px;font-size:10.5px;color:var(--red);">最近巡检异常：${safeNewsText(d.lastError)}</div>` : ''}
      </div>`;
  } catch (error) {
    el.innerHTML = `<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--bg-secondary);font-size:11px;color:var(--text-secondary);">🛡️ 持仓巡检暂时不可用：${safeNewsText(error.message)}</div>`;
  }
}
async function loadTradeAssistant() {
  if (currentAnalysisController) currentAnalysisController.abort();
  const controller = new AbortController();
  currentAnalysisController = controller;
  const signal = controller.signal;

  const host = document.getElementById('trade-assistant');
  const scopeToken = marketScopeRequestToken();
  advisorLoading = true;
  host.innerHTML = `
    <div style="background:var(--bg-card);border-radius:14px;padding:18px;margin-bottom:16px;border:1px solid var(--border);">
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="width:18px;height:18px;border:2px solid var(--purple);border-top-color:transparent;border-radius:50%;animation:spin 1s linear infinite;"></div>
        <strong>智能交易助手正在汇总信号…</strong>
      </div>
      <div style="font-size:12px;color:var(--text-secondary);margin-top:8px;">正在读取${activeMarketScope === 'overview' ? '全部市场' : ({ stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场', watchlist: '自选标的' }[activeMarketScope] || '当前市场')}范围内的信号。</div>
    </div>`;
  try {
    const res = await fetch(scopedUrl('/api/advisor'), { cache: 'no-store', signal });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '助手暂时不可用');
    if (!isCurrentMarketScopeToken(scopeToken) || signal.aborted) return;
    const d = payload.data;
    const regimeColor = d.regime.score > 18 ? 'var(--green)' : d.regime.score < -18 ? 'var(--red)' : 'var(--yellow)';
    const risk = activeMarketScope === 'overview' ? d.context?.crossAssetRisk : null;
    const riskColor = risk ? (risk.riskScore >= 62 ? 'var(--green)' : risk.riskScore >= 48 ? 'var(--yellow)' : risk.riskScore >= 34 ? 'orange' : 'var(--red)') : 'var(--text-secondary)';
    const riskChips = risk ? [...(['stocks', 'options', 'overview', 'watchlist'].includes(activeMarketScope) ? (risk.quotes || []) : []), ...(['crypto', 'overview', 'watchlist'].includes(activeMarketScope) ? (risk.crypto || []).map(item => ({
      labelZh: item.labelZh,
      price: item.price,
      changePct: item.change24hPct,
      kind: 'crypto'
    })) : [])] : [];
    const riskChipHtml = riskChips.map(item => {
      const change = Number(item.changePct || 0);
      const color = item.kind === 'volatility'
        ? (change > 0 ? 'var(--red)' : 'var(--green)')
        : (change >= 0 ? 'var(--green)' : 'var(--red)');
      return '<span style="padding:5px 8px;border-radius:8px;background:var(--bg-card);font-size:11px;">' +
        safeNewsText(item.labelZh) + ' <strong>' + safeNewsText(item.price) + '</strong> ' +
        '<span style="color:' + color + ';">' + (change >= 0 ? '+' : '') + safeNewsText(change) + '%</span></span>';
    }).join('');
    const volatilityTerm = risk?.volatilityTerm;
    const termChipHtml = volatilityTerm ? volatilityTerm.points.map(item => {
      const color = item.changePct > 0 ? 'var(--red)' : item.changePct < 0 ? 'var(--green)' : 'var(--text-secondary)';
      return '<span style="padding:4px 7px;border-radius:7px;background:var(--bg-card);font-size:10.5px;">' +
        safeNewsText(item.label) + ' <strong>' + safeNewsText(item.price) + '</strong> ' +
        '<span style="color:' + color + ';">' + (item.changePct >= 0 ? '+' : '') + safeNewsText(item.changePct) + '%</span></span>';
    }).join('') : '';
    const volatilityTermBlock = volatilityTerm ? `
      <div style="margin-top:9px;padding:8px 9px;border-radius:9px;background:var(--bg-card);">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <strong style="font-size:11px;">🧩 波动率期限 · ${safeNewsText(volatilityTerm.shapeZh)}</strong>
          <span style="font-size:10.5px;color:var(--text-secondary);">9D − 3M ${volatilityTerm.slope9d3m >= 0 ? '+' : ''}${safeNewsText(volatilityTerm.slope9d3m)}</span>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px;">${termChipHtml}</div>
        <div style="font-size:10.5px;color:var(--text-secondary);margin-top:6px;line-height:1.5;">${safeNewsText(volatilityTerm.signalZh)}</div>
      </div>` : '';
    const marketRegime = d.context?.marketRegime;
    const marketRegimeColor = marketRegime ? (
      marketRegime.label.includes('trend-up') ? 'var(--green)' :
      marketRegime.label.includes('trend-down') ? 'var(--red)' :
      marketRegime.label === 'volatile-expansion' ? 'var(--yellow)' :
      marketRegime.label === 'squeeze' ? 'var(--purple)' : 'var(--text-secondary)'
    ) : 'var(--text-secondary)';
    const regimeBlock = marketRegime ? `
      <div style="margin-top:9px;padding:8px 9px;border-radius:9px;background:var(--bg-card);">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <strong style="font-size:11px;">📊 市场状态 · <span style="color:${marketRegimeColor};">${safeNewsText(marketRegime.labelZh)}</span></strong>
          <span style="font-size:10px;color:var(--text-secondary);">${safeNewsText(marketRegime.symbol)} ${safeNewsText(marketRegime.volumeTrend === 'rising' ? '量增' : marketRegime.volumeTrend === 'falling' ? '量缩' : '量平')}</span>
        </div>
        <div style="font-size:10.5px;color:var(--text-secondary);margin-top:5px;line-height:1.5;">${safeNewsText(marketRegime.summaryZh)}</div>
      </div>` : '';
    let srData = null;
    if (['crypto', 'overview'].includes(activeMarketScope)) try {
      const srRes = await fetch('/api/support-resistance?symbol=BTCUSDT&interval=4h');
      const srPayload = await srRes.json();
      if (srPayload.success) srData = srPayload.data;
    } catch {}
    const srLevelChip = (level, color) =>
      '<span style="padding:4px 8px;border-radius:7px;background:var(--bg-card);font-size:11px;">' +
      '<span style="color:' + color + ';">' + safeNewsText(level.type === 'support' ? '支撑' : '阻力') + '</span> $' +
      safeNewsText(level.price) +
      ' <small style="color:var(--text-secondary);">×' + safeNewsText(level.touches) + ' ' +
      (level.distancePct >= 0 ? '+' : '') + safeNewsText(level.distancePct) + '%</small></span>';
    const srBlock = srData ? `
      <div style="margin-top:9px;padding:8px 9px;border-radius:9px;background:var(--bg-card);">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <strong style="font-size:11px;">🎯 支撑 / 阻力 · BTC/USDT</strong>
          <span style="font-size:10px;color:var(--text-secondary);">现价 ${safeNewsText(srData.currentPrice)}</span>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px;">
          ${(srData.supports || []).slice(0, 3).map(l => srLevelChip(l, 'var(--green)')).join('')}
          ${(srData.resistances || []).slice(0, 3).map(l => srLevelChip(l, 'var(--red)')).join('')}
        </div>
        <div style="font-size:10.5px;color:var(--text-secondary);margin-top:5px;line-height:1.5;">${safeNewsText(srData.trendHintZh)}</div>
      </div>` : '';
    let confluenceData = null;
    if (['crypto', 'overview'].includes(activeMarketScope)) try {
      const cfRes = await fetch('/api/confluence?symbol=BTCUSDT');
      const cfPayload = await cfRes.json();
      if (cfPayload.success) confluenceData = cfPayload.data;
    } catch {}
    const cfColor = confluenceData ? (
      confluenceData.overallDirection === 'bullish' ? 'var(--green)' :
      confluenceData.overallDirection === 'bearish' ? 'var(--red)' : 'var(--text-secondary)'
    ) : 'var(--text-secondary)';
    const tfChip = (tf) => {
      const c = tf.direction === 'bullish' ? 'var(--green)' : tf.direction === 'bearish' ? 'var(--red)' : 'var(--text-secondary)';
      const arrow = tf.direction === 'bullish' ? '↑' : tf.direction === 'bearish' ? '↓' : '→';
      return '<span style="padding:4px 8px;border-radius:7px;background:var(--bg-card);font-size:11px;">' +
        safeNewsText(tf.labelZh) + ' <strong style="color:' + c + ';">' + arrow + '</strong>' +
        ' <small style="color:var(--text-secondary);">' + safeNewsText(tf.score) + '</small></span>';
    };
    const confluenceBlock = confluenceData ? `
      <div style="margin-top:9px;padding:8px 9px;border-radius:9px;background:var(--bg-card);">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <strong style="font-size:11px;">🔄 多周期共振 · BTC</strong>
          <span style="font-size:10.5px;color:${cfColor};">${confluenceData.confluenceScore}%</span>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px;">${(confluenceData.signals || []).map(tfChip).join('')}</div>
        <div style="font-size:10.5px;color:var(--text-secondary);margin-top:5px;line-height:1.5;">${safeNewsText(confluenceData.summaryZh)}</div>
      </div>` : '';
    const eventRisk = activeMarketScope === 'overview' ? d.context?.eventRisk : null;
    const eventColor = eventRisk ? (
      eventRisk.riskLevel === 'High' ? 'var(--red)' :
      eventRisk.riskLevel === 'Elevated' ? 'orange' :
      eventRisk.riskLevel === 'Watch' ? 'var(--yellow)' : 'var(--green)'
    ) : 'var(--text-secondary)';
    const eventHours = (hours) => {
      if (hours < 0) return `${Math.abs(Math.round(hours))} 小时前`;
      if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟后`;
      return `${Math.round(hours)} 小时后`;
    };
    const eventChip = (event) => '<span style="padding:4px 8px;border-radius:7px;background:var(--bg-card);font-size:11px;">' +
      '<strong>' + safeNewsText(event.country) + '</strong> ' + safeNewsText(event.title) +
      ' <small style="color:' + (event.hoursUntil >= 0 ? 'var(--yellow)' : 'var(--text-secondary)') + ';">' +
      safeNewsText(eventHours(event.hoursUntil)) + '</small></span>';
    const eventRiskBlock = eventRisk ? `
      <div style="margin-top:10px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:12px;padding:12px;">
        <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
          <div>
            <div style="font-size:11px;color:var(--text-secondary);">📅 宏观事件风险护栏</div>
            <div style="font-weight:800;color:${eventColor};margin-top:2px;">${safeNewsText(eventRisk.riskLevelZh)}
              ${eventRisk.globalConfidenceAdjustment < 0 ? `<span style="font-size:11px;">信心 ${safeNewsText(eventRisk.globalConfidenceAdjustment)} · 风险 ×${safeNewsText(eventRisk.globalRiskMultiplier)}</span>` : ''}
            </div>
          </div>
          <div style="font-size:10.5px;color:var(--text-secondary);max-width:48%;text-align:right;">72 小时窗口 · 只影响新信号</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;">
          ${(eventRisk.events || []).slice(0, 4).map(eventChip).join('') || '<span style="font-size:11px;color:var(--text-secondary);">窗口内无高影响事件</span>'}
        </div>
        <div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5;">${safeNewsText(eventRisk.summaryZh)}</div>
      </div>` : '';
    const actionMeta = (item) => {
      if (item.action === 'BUY') return { text: item.actionZh || '买入', color: 'var(--green)', bg: 'color-mix(in srgb, var(--green) 12%, transparent)', icon: '🟢' };
      if (item.action === 'SELL') return { text: item.actionZh || '卖出/减仓', color: 'var(--red)', bg: 'color-mix(in srgb, var(--red) 12%, transparent)', icon: '🔴' };
      return { text: '等待', color: 'var(--text-secondary)', bg: 'transparent', icon: '⏸' };
    };
    const confidenceBar = (value) => `
      <div style="height:7px;background:var(--border);border-radius:99px;overflow:hidden;margin-top:6px;">
        <div style="width:${Math.max(2, Math.min(100, value))}%;height:100%;background:${value >= 70 ? 'var(--green)' : value >= 58 ? 'var(--purple)' : 'var(--yellow)'};"></div>
      </div>`;
    const actionCard = (item, kind) => {
      const meta = actionMeta(item);
      const metrics = Object.entries(item.metrics || {}).map(([key, value]) =>
        `<span style="padding:3px 7px;border-radius:6px;background:var(--bg-secondary);font-size:11px;">${safeNewsText(key)} ${safeNewsText(value)}</span>`).join('');
      const priceLine = item.entry ? `
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:11px;color:var(--text-secondary);">
          <span>参考入场 <strong>${safeNewsText(item.entry)}</strong></span>
          ${item.stopLoss ? `<span>止损 <strong>${safeNewsText(item.stopLoss)}</strong></span>` : ''}
          ${item.takeProfit ? `<span>目标 <strong>${safeNewsText(item.takeProfit)}</strong></span>` : ''}
          <span>单笔风险 ≤ <strong>${safeNewsText(item.suggestedRiskPct)}%</strong></span>
        </div>` : '';
      const probability = item.probabilityPct != null
        ? `<span style="margin-left:8px;color:var(--purple);">胜率估计 ${item.probabilityPct}%</span>` : '';
      return `
        <div style="background:var(--bg-secondary);border-radius:12px;padding:12px;margin-bottom:10px;border-left:3px solid ${meta.color};">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
            <div style="min-width:0;">
              <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);">
                <span>${kind === 'prediction' ? '🎯' : kind === 'stock' ? '📈' : kind === 'option' ? '🧠' : kind === 'sector' ? '🏭' : kind === 'macro' ? '🌐' : '₿'} ${safeNewsText(item.symbol)}</span>
                <span>·</span><span>${safeNewsText(item.horizon)}</span>
              </div>
              <div style="font-weight:700;font-size:13px;margin:4px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(item.title)}">${safeNewsText(item.title)}</div>
            </div>
            <div style="flex-shrink:0;padding:5px 9px;border-radius:8px;background:${meta.bg};color:${meta.color};font-weight:800;font-size:12px;">${meta.icon} ${safeNewsText(meta.text)}</div>
          </div>
      <div style="font-size:11px;margin-top:6px;">信心度 <strong>${item.confidencePct}%</strong>${probability}${item.historicalWinRatePct != null ? `<span style="margin-left:8px;color:var(--text-secondary);">模拟保守胜率 ${safeNewsText(item.historicalWinRatePct)}%</span>` : ''}</div>
          ${confidenceBar(item.confidencePct)}
          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:9px;">${metrics}</div>
          <ul style="margin:8px 0 0;padding-left:18px;font-size:11px;color:var(--text-secondary);line-height:1.6;">
            ${(item.reasons || []).map(reason => `<li>${safeNewsText(reason)}</li>`).join('')}
          </ul>
          ${priceLine}
        </div>`;
    };
    const reminders = d.reminders?.length
      ? d.reminders.map(item => actionCard(item, item.venue === 'Predict.fun' ? 'prediction' : item.venue === 'Stocks' ? 'stock' : item.venue === 'Options' ? 'option' : item.venue === 'Macro' && String(item.id || '').startsWith('sector-') ? 'sector' : item.venue === 'Macro' ? 'macro' : 'crypto')).join('')
      : '<div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:12px;">当前没有足够明确的买卖提醒，等待是更稳妥的动作。</div>';
    const predictions = d.predictionPicks?.length
      ? d.predictionPicks.map(item => actionCard(item, 'prediction')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无高胜率预测短窗。</div>';
    const cryptos = d.cryptoActions?.length
      ? d.cryptoActions.map(item => actionCard(item, 'crypto')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无币安技术面数据。</div>';
    const stocks = d.stockActions?.length
      ? d.stockActions.map(item => actionCard(item, 'stock')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无股票技术面数据。</div>';
    const macroMarkets = d.macroActions?.length
      ? d.macroActions.map(item => actionCard(item, 'macro')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无外汇 / 商品 / 债券技术面数据。</div>';
    const sectorMarkets = d.sectorActions?.length
      ? d.sectorActions.map(item => actionCard(item, 'sector')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无行业轮动信号。</div>';
    const sectorRotation = ['overview', 'stocks'].includes(activeMarketScope) ? d.sectorRotation : null;
    const sectorChip = (row, positive) => '<span style="padding:5px 8px;border-radius:8px;background:var(--bg-card);font-size:11px;">' +
      safeNewsText(row.name) + ' <strong>' + safeNewsText(row.symbol) + '</strong> <span style="color:' + (positive ? 'var(--green)' : 'var(--red)') + ';">' +
      (row.excessMomentum >= 0 ? '+' : '') + safeNewsText(row.excessMomentum) + '%</span></span>';
    const sectorRotationBlock = sectorRotation ? `
      <div style="margin-top:10px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:12px;padding:12px;">
        <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
          <div>
            <div style="font-size:11px;color:var(--text-secondary);">🏭 行业轮动雷达</div>
            <div style="font-weight:800;margin-top:2px;">${safeNewsText(sectorRotation.rotationRegimeZh)}</div>
          </div>
          <div style="font-size:11px;color:var(--text-secondary);max-width:58%;text-align:right;">20日线上的行业 ${safeNewsText(sectorRotation.breadthPct)}% · SPY ${safeNewsText(sectorRotation.benchmarkRoc20d)}%</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;">
          ${(sectorRotation.leaders || []).map(row => sectorChip(row, true)).join('')}
          ${(sectorRotation.laggards || []).map(row => sectorChip(row, false)).join('')}
        </div>
        <div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5;">${safeNewsText(sectorRotation.summaryZh)}</div>
      </div>` : '';
    const optionStrategies = d.optionActions?.length
      ? d.optionActions.map(item => actionCard(item, 'option')).join('')
      : '<div style="font-size:12px;color:var(--text-secondary);">暂无符合条件的 SPY / BTC 期权策略。</div>';
    const resultColor = (result) => result === 'WIN' ? 'var(--green)' : result === 'LOSS' ? 'var(--red)' : 'var(--text-secondary)';
    const groupChips = (rows) => (rows || []).map(row => {
      const signedR = row.totalR >= 0 ? '+' + row.totalR : String(row.totalR);
      return '<span style="padding:4px 8px;border-radius:8px;background:var(--bg-secondary);font-size:11px;">' + safeNewsText(row.name) + ' · ' + row.closed + '笔 / ' + row.winRatePct + '% / ' + signedR + 'R</span>';
    }).join('');
    const experienceRows = (rows, icon) => (rows || []).map(row => {
      const signedR = row.avgR >= 0 ? '+' + row.avgR : String(row.avgR);
      return '<div style="padding:8px 0;border-bottom:1px solid var(--border);">' +
        '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;font-size:11px;">' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + safeNewsText(row.name) + '">' + icon + ' ' + safeNewsText(row.dimension) + ' · ' + safeNewsText(row.name) + '</span>' +
        '<strong style="flex-shrink:0;">保守胜率 ' + safeNewsText(row.conservativeWinRatePct) + '% · ' + signedR + 'R/笔 · ' + row.closed + '笔</strong></div>' +
        '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:3px;">' + safeNewsText(row.recommendationZh) + '</div></div>';
    }).join('');
    const recentTrades = (d.journal?.recentClosed || []).map(trade => {
      const signedR = trade.rMultiple >= 0 ? '+' + trade.rMultiple : String(trade.rMultiple);
      return '<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--border);font-size:11px;">' +
        '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + safeNewsText(trade.title) + '">' +
        safeNewsText(trade.venue) + ' · ' + safeNewsText(trade.symbol) + ' · ' + safeNewsText(trade.direction) +
        '</span><strong style="color:' + resultColor(trade.result) + ';flex-shrink:0;">' + safeNewsText(trade.result) + ' ' + signedR + 'R</strong></div>';
    }).join('');
    let journalBlock = '';
    if (d.journal) {
      const groupHtml = (d.journal.byVenue.length || d.journal.byConfidence.length)
        ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px;">' + groupChips(d.journal.byVenue) + groupChips(d.journal.byStrategy) + groupChips(d.journal.byConfidence) + groupChips(d.journal.byRegimeDirection || []) + '</div>'
        : '';
      const ranked = d.journal.experienceRanking || [];
      const strongExperience = ranked.filter(row => row.verdict === 'strong').slice(0, 3);
      const weakExperience = ranked.filter(row => row.verdict === 'weak').slice(0, 2);
      const experienceHtml = (strongExperience.length || weakExperience.length)
        ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:10px;">' +
          (strongExperience.length ? '<div style="background:var(--bg-card);border-radius:10px;padding:10px;"><div style="font-size:11px;font-weight:700;color:var(--green);margin-bottom:5px;">🏅 高置信经验</div>' + experienceRows(strongExperience, '🏅') + '</div>' : '') +
          (weakExperience.length ? '<div style="background:var(--bg-card);border-radius:10px;padding:10px;"><div style="font-size:11px;font-weight:700;color:var(--red);margin-bottom:5px;">⚠️ 谨慎区</div>' + experienceRows(weakExperience, '⚠️') + '</div>' : '') +
          '</div>'
        : '<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);">📊 经验排行还在积累样本（每组至少 5 笔已结算）。</div>';
      const recentHtml = recentTrades
        ? '<div style="margin-top:10px;"><div style="font-size:11px;color:var(--text-secondary);margin-bottom:3px;">最近结算</div>' + recentTrades + '</div>'
        : '';
      const openTrades = d.journal.openTrades || [];
      const exitCoachHtml = openTrades.length ? `
        <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
          <div style="font-size:12px;font-weight:700;margin-bottom:7px;">🚪 持仓退出教练</div>
          ${openTrades.map(trade => {
            const coach = trade.exitCoach;
            const state = coach?.riskStateZh || '数据不足';
            const stateColor = state === '危险' ? 'var(--red)'
              : (state === '止盈区' || state === '保护利润') ? 'var(--green)'
              : 'var(--text-secondary)';
            const pnl = coach?.unrealizedPct == null ? '' :
              `<strong style="color:${coach.unrealizedPct >= 0 ? 'var(--green)' : 'var(--red)'};flex-shrink:0;">${coach.unrealizedPct >= 0 ? '+' : ''}${coach.unrealizedPct}%</strong>`;
            return `
            <div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:11px;">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;min-width:0;">
                <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(trade.title)}">
                  🎯 ${safeNewsText(trade.venue)} · ${safeNewsText(trade.symbol)} · ${safeNewsText(trade.direction)}
                </span>
                <span style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">
                  ${pnl}
                  <span style="color:white;background:${stateColor};border-radius:99px;padding:2px 7px;font-size:10px;">${safeNewsText(state)}</span>
                </span>
              </div>
              <div style="margin-top:4px;color:var(--text-secondary);line-height:1.45;">${safeNewsText(coach?.adviceZh || '暂无可靠现价；继续按原止损和目标执行。')}</div>
            </div>`;
          }).join('')}
        </div>`
        : '<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);">🚪 暂无跟踪中的持仓；新信号开启后会在这里给出退出提醒。</div>';
      journalBlock = `
      <div class="advisor-section"><span>🧪 助手模拟交易与经验</span><small>信号自动跟踪 · 不用真钱</small></div>
      <div style="background:var(--bg-secondary);border-radius:12px;padding:12px;margin-bottom:10px;">
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <span style="padding:5px 9px;border-radius:8px;background:var(--bg-card);font-size:11px;">已结算 <strong>${d.journal.closed}</strong></span>
          <span style="padding:5px 9px;border-radius:8px;background:var(--bg-card);font-size:11px;">跟踪中 <strong>${d.journal.open}</strong></span>
          <span style="padding:5px 9px;border-radius:8px;background:var(--bg-card);font-size:11px;">胜率 <strong>${d.journal.winRatePct}%</strong></span>
          <span style="padding:5px 9px;border-radius:8px;background:var(--bg-card);font-size:11px;">累计 <strong>${d.journal.totalR >= 0 ? '+' : ''}${d.journal.totalR}R</strong></span>
          <span style="padding:5px 9px;border-radius:8px;background:var(--bg-card);font-size:11px;">盈利因子 <strong>${d.journal.profitFactor >= 99 ? '∞' : d.journal.profitFactor}</strong></span>
        </div>
        ${exitCoachHtml}
        ${groupHtml}
        ${experienceHtml}
        <ul style="margin:10px 0 0;padding-left:18px;font-size:11px;color:var(--text-secondary);line-height:1.6;">
          ${(d.journal.lessons || []).map(lesson => `<li>${safeNewsText(lesson)}</li>`).join('')}
        </ul>
        ${d.calibration ? `<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);">🎯 ${safeNewsText(d.calibration.noteZh)}</div>` : ''}
        ${recentHtml}
      </div>`;
    }
    host.innerHTML = `
      <div class="advisor-card">
        <div class="advisor-head">
          <div>
            <div style="font-weight:800;font-size:15px;">🧭 智能交易助手</div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">更新于 ${new Date(d.generatedAt).toLocaleTimeString('zh-CN', { hour12: false })}</div>
          </div>
          <button class="tab active" onclick="loadTradeAssistant()">🔄 刷新提醒</button>
        </div>
        <div class="advisor-grid">
          <div style="background:var(--bg-secondary);border-radius:12px;padding:12px;">
            <div style="font-size:11px;color:var(--text-secondary);">市场环境</div>
            <div style="font-weight:800;color:${regimeColor};">${safeNewsText(d.regime.labelZh)} <span style="font-size:11px;">${d.regime.score > 0 ? '+' : ''}${d.regime.score}</span></div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.5;">${safeNewsText(d.regime.descriptionZh)}</div>
            ${d.strategyTilt ? `
            <div style="margin-top:8px;padding:7px 9px;border-radius:9px;background:var(--bg-card);">
              <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                <strong style="font-size:11px;">⚖️ ${safeNewsText(d.strategyTilt.preferredDirectionZh)}</strong>
                <span style="font-size:10.5px;color:var(--text-secondary);">样本 ${safeNewsText(d.strategyTilt.sampleCount)}</span>
              </div>
              <div style="display:flex;gap:5px;margin-top:5px;flex-wrap:wrap;">
                <span style="padding:3px 6px;border-radius:6px;background:var(--bg-secondary);font-size:10.5px;">看涨排序 ${d.strategyTilt.longPriority > 0 ? '+' : ''}${safeNewsText(d.strategyTilt.longPriority)}</span>
                <span style="padding:3px 6px;border-radius:6px;background:var(--bg-secondary);font-size:10.5px;">防守排序 ${d.strategyTilt.shortPriority > 0 ? '+' : ''}${safeNewsText(d.strategyTilt.shortPriority)}</span>
              </div>
              <div style="font-size:10.5px;color:var(--text-secondary);margin-top:5px;line-height:1.45;">${safeNewsText(d.strategyTilt.noteZh)}</div>
            </div>` : ''}
          </div>
          ${['overview', 'crypto'].includes(activeMarketScope) ? `<div style="background:var(--bg-secondary);border-radius:12px;padding:12px;">
            <div style="font-size:11px;color:var(--text-secondary);">恐贪 / 资金费率 / CFTC</div>
            <div style="font-weight:800;">${d.context.fearGreed ? `${d.context.fearGreed.value} · ${safeNewsText(d.context.fearGreed.labelZh)}` : '暂无恐贪数据'}</div>
            <div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.5;">${safeNewsText(d.context.fundingBias)}</div>
            ${d.context.liquidityBias ? `<div style="margin-top:7px;padding:7px 8px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);line-height:1.45;">💧 ${safeNewsText(d.context.liquidityBias)}</div>` : ''}
            ${d.context.cotBias ? `<div style="margin-top:7px;padding:7px 8px;border-radius:8px;background:var(--bg-card);font-size:11px;color:var(--text-secondary);line-height:1.45;">🏛️ ${safeNewsText(d.context.cotBias)}</div>` : ''}
          </div>` : `<div style="background:var(--bg-secondary);border-radius:12px;padding:12px;"><div style="font-size:11px;color:var(--text-secondary);">当前市场上下文</div><div style="font-weight:800;margin-top:4px;">已隔离 ${safeNewsText(({ stocks: '股票', options: '期权', prediction: '预测市场', watchlist: '自选标的' }[activeMarketScope] || '当前市场'))}</div><div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.5;">全球恐贪、资金费率和 CFTC 数据仅在总体或虚拟币市场显示。</div></div>`}
        </div>
        ${d.context.cautionFlags?.length ? `
        <details class="advisor-details" open style="margin-top:10px;">
          <summary>⚠️ 助手警醒</summary>
          <div style="margin-top:10px;">
            <div style="font-size:11.5px;color:var(--text-secondary);margin-bottom:8px;line-height:1.5;">${safeNewsText(d.context.cautionSummaryZh || '')}</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:8px;">
              ${d.context.cautionFlags.map(flag => {
                const color = flag.severity === 'high' ? 'var(--red)' : flag.severity === 'medium' ? '#b7791f' : 'var(--text-secondary)';
                const bg = flag.severity === 'high' ? 'var(--red-light)' : flag.severity === 'medium' ? 'rgba(234,179,8,.10)' : 'var(--bg-secondary)';
                return `
                <div style="border:1px solid var(--border);background:${bg};border-radius:11px;padding:10px;">
                  <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
                    <strong style="font-size:12px;color:var(--text-primary);">${safeNewsText(flag.titleZh)}</strong>
                    <span style="font-size:10px;color:white;background:${color};border-radius:99px;padding:2px 7px;">${safeNewsText(flag.severityZh)}</span>
                  </div>
                  <div style="font-size:11px;color:var(--text-secondary);margin-top:6px;line-height:1.5;">${safeNewsText(flag.adviceZh)}</div>
                  <div style="font-size:10px;color:var(--text-secondary);opacity:.8;margin-top:6px;line-height:1.4;">${safeNewsText(flag.source)}</div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </details>` : ''}
        ${risk ? `
        <div style="margin-top:10px;background:var(--bg-secondary);border:1px solid var(--border);border-radius:12px;padding:12px;">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
            <div>
              <div style="font-size:11px;color:var(--text-secondary);">🌍 全球风险雷达</div>
              <div style="font-weight:800;color:${riskColor};margin-top:2px;">${safeNewsText(risk.riskLevelZh)} <span style="font-size:11px;">${risk.riskScore}/100</span></div>
            </div>
            <div style="font-size:11px;color:var(--text-secondary);max-width:58%;text-align:right;">VIX ${safeNewsText(risk.vixLevel)} · 广度 ${safeNewsText(risk.breadthPct)}%</div>
          </div>
          <div style="height:7px;background:var(--border);border-radius:99px;overflow:hidden;margin:8px 0;">
            <div style="width:${Math.max(2, Math.min(100, risk.riskScore))}%;height:100%;background:${riskColor};"></div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">${riskChipHtml}</div>
          ${volatilityTermBlock}
          ${regimeBlock}
          ${srBlock}
          ${confluenceBlock}
          <div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5;">${safeNewsText(risk.summaryZh)}</div>
        </div>` : ''}
        ${eventRiskBlock}
        ${sectorRotationBlock}
        ${journalBlock || ''}
        <div id="risk-patrol-panel"></div>
        <div class="advisor-section"><span>🔔 当前优先提醒</span><small>按信心与环境权重排序</small></div>
        ${reminders}
        ${['overview', 'prediction', 'watchlist'].includes(activeMarketScope) ? `<details class="advisor-details" data-analysis-scopes="prediction"><summary>🎯 高胜率预测短窗</summary><div style="margin-top:10px;">${predictions}</div></details>` : ''}
        ${['overview', 'crypto', 'watchlist'].includes(activeMarketScope) ? `<details class="advisor-details" data-analysis-scopes="crypto"><summary>📈 币安技术面信号</summary><div style="margin-top:10px;">${cryptos}</div></details>` : ''}
        ${['overview', 'stocks', 'watchlist'].includes(activeMarketScope) ? `<details class="advisor-details" data-analysis-scopes="stocks"><summary>🌍 股票 / ETF 技术面信号</summary><div style="margin-top:10px;">${stocks}</div></details>` : ''}
        ${activeMarketScope === 'overview' ? `<details class="advisor-details" data-analysis-scopes="common"><summary>💱 外汇 / 商品 / 债券信号</summary><div style="margin-top:10px;">${macroMarkets}</div></details>` : ''}
        ${['overview', 'stocks', 'watchlist'].includes(activeMarketScope) ? `<details class="advisor-details" data-analysis-scopes="stocks"><summary>🏭 行业轮动信号</summary><div style="margin-top:10px;">${sectorMarkets}</div></details>` : ''}
        ${['overview', 'options', 'watchlist'].includes(activeMarketScope) ? `<details class="advisor-details" data-analysis-scopes="options"><summary>🧠 期权策略信号</summary><div style="margin-top:10px;">${optionStrategies}</div></details>` : ''}
        <div class="advisor-foot">数据源：${d.context.sources.map(s => safeNewsText(s)).join(' · ')}
          ${d.context.warnings.length ? `<br>提示：${d.context.warnings.map(s => safeNewsText(s)).join('；')}` : ''}
          <br>助手只提供规则化参考，不构成投资建议，也不会自动下单。
        </div>
      </div>`;
    loadRiskPatrol();
  } catch (error) {
    if (error.name === 'AbortError') return;
    host.innerHTML = `
      <div style="background:var(--red-light);color:var(--red);border-radius:12px;padding:14px;margin-bottom:16px;">
        ⚠️ 智能助手加载失败：${safeNewsText(error.message)}
        <button class="tab" onclick="loadTradeAssistant()" style="margin-left:8px;">重试</button>
      </div>`;
  } finally {
    if (currentAnalysisController === controller) {
      advisorLoading = false;
      currentAnalysisController = null;
    }
  }
}
// --- Analysis Tab ---
let currentMarketAnalysisController = null;
async function loadAnalysis() {
  const loading = document.getElementById('analysis-loading');
  const content = document.getElementById('analysis-content');
  const errDiv = document.getElementById('analysis-error');
  const btn = document.getElementById('analysis-refresh-btn');
  const timeEl = document.getElementById('analysis-time');
  const scopeToken = marketScopeRequestToken();
  if (currentMarketAnalysisController) currentMarketAnalysisController.abort();
  currentMarketAnalysisController = new AbortController();
  const signal = currentMarketAnalysisController.signal;
  loading.style.display = 'block';
  content.innerHTML = '';
  errDiv.style.display = 'none';
  btn.disabled = true;
  btn.textContent = "\u23F3 \u5206\u6790\u4E2D...";
  try {
    const res = await fetch(scopedUrl('/api/analysis'), { signal });
    const data = await res.json();
    if (!isCurrentMarketScopeToken(scopeToken) || signal.aborted) return;
    if (!data.success) throw new Error(data.error || "\u5206\u6790\u5931\u8D25");
    const report = data.data;
    timeEl.textContent = "\u66F4\u65B0\u4E8E\uFF1A" + new Date(report.timestamp).toLocaleTimeString() + " \xB7 \u5DF2\u5206\u6790\u5E02\u573A\uFF1A" + report.analyzedMarkets + '/' + report.totalMarkets;
    if (report.topOpportunities.length === 0) {
      content.innerHTML = "<div style=\"padding:40px;text-align:center;color:var(--text-secondary);\">\u5F53\u524D\u6CA1\u6709\u53D1\u73B0\u4EA4\u6613\u673A\u4F1A\u3002<br><small>\u53EF\u80FD\u56E0\u4E3A\u8BA2\u5355\u7C3F\u4E3A\u7A7A\u6216\u6D41\u52A8\u6027\u8F83\u4F4E\u3002</small></div>";
      return;
    }
    let html = '';
    for (const rec of report.topOpportunities) {
      const actionClass = rec.action === 'HOLD' ? 'color:var(--text-secondary)' :
      rec.action.startsWith('BUY') ? 'color:var(--green);font-weight:700' : 'color:var(--red);font-weight:700';
      const actionIcon = rec.action === 'HOLD' ? '⏸' : rec.action.startsWith('BUY') ? '🟢' : '🔴';
      const confBar = '<div style="background:var(--border);border-radius:10px;height:8px;overflow:hidden;margin-top:6px;"><div style="background:' + (rec.confidence > 0.7 ? 'var(--green)' : rec.confidence > 0.4 ? 'var(--purple)' : 'var(--red)') + ';height:100%;width:' + Math.round(rec.confidence * 100) + '%;border-radius:10px;"></div></div>';
      html += '<div style="background:var(--bg-card);border-radius:14px;padding:16px;margin-bottom:12px;box-shadow:var(--shadow);">';
      html += '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:8px;">';
      html += '<div style="font-weight:600;font-size:14px;">' + (rec.title || "\u5E02\u573A #" + rec.marketId) + '</div>';
      html += '<div style="' + actionClass + ';font-size:14px;white-space:nowrap;">' + actionIcon + ' ' + translateAction(rec.action) + '</div>';
      html += '</div>';
      html += '<div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">';
      html += "\u6700\u4F73\u4E70\u4EF7\uFF1A<strong>" + (rec.bestBid ? rec.bestBid.toFixed(4) : '-') + '</strong> | ';
      html += "\u6700\u4F73\u5356\u4EF7\uFF1A<strong>" + (rec.bestAsk ? rec.bestAsk.toFixed(4) : '-') + '</strong> | ';
      html += "\u4EF7\u5DEE\uFF1A<strong>" + (rec.spread ? rec.spread.toFixed(4) : '-') + '</strong> | ';
      html += "24 \u5C0F\u65F6\u6210\u4EA4\u989D\uFF1A<strong>$" + (rec.volume24hUsd ? rec.volume24hUsd.toFixed(0) : '0') + '</strong>';
      html += '</div>';
      html += '<div style="font-size:12px;margin-bottom:4px;">置信度：' + Math.round(rec.confidence * 100) + '%</div>';
      html += confBar;
      html += '<div style="font-size:12px;color:var(--text-secondary);margin-top:8px;">' + (rec.reasons ? rec.reasons.join(' · ') : '') + '</div>';
      html += '</div>';
    }
    content.innerHTML = html;
  } catch (err) {
    if (err.name === 'AbortError' || !isCurrentMarketScopeToken(scopeToken)) return;
    errDiv.textContent = '⚠️ ' + err.message;
    errDiv.style.display = 'block';
  } finally {
    if (currentMarketAnalysisController?.signal === signal && isCurrentMarketScopeToken(scopeToken)) {
      loading.style.display = 'none';
      btn.disabled = false;
      btn.textContent = "\uD83D\uDD04 \u5237\u65B0\u5206\u6790";
      currentMarketAnalysisController = null;
    }
  }
}
// --- Paper Trading ---
// --- AI Paper Runner ---
let aiRunnerSse = null;
function initAiRunnerStream() {
  if (!document.getElementById('paper-tab')?.classList.contains('active')) return;
  if (aiRunnerSse) return;
  try {
    aiRunnerSse = new EventSource('/api/stream');
    aiRunnerSse.addEventListener('ai-runner-update', () => {
      if(!document.getElementById('paper-tab')?.classList.contains('active')){aiRunnerSse.close();aiRunnerSse=null;return;}
      loadAiRunners();
    });
    const closeHidden=()=>{if(!document.getElementById('paper-tab')?.classList.contains('active')){aiRunnerSse?.close();aiRunnerSse=null;window.removeEventListener('mm-workspace-context',closeHidden);}};
    window.addEventListener('mm-workspace-context',closeHidden);
  } catch { /* stream optional */ }
}
async function loadAiRunners() {
  initAiRunnerStream();
  if (window.MoneyMoneyAutomaticComparison) void window.MoneyMoneyAutomaticComparison.refresh(activeMarketScope);
  else if (window.MoneyWorkspaceModules) void window.MoneyWorkspaceModules.ensure('comparison')
    .then(() => window.MoneyMoneyAutomaticComparison?.refresh(activeMarketScope))
    .catch(error => window.showToast?.(error.message || '自动对照模块加载失败', 'error'));
  try {
    const market = ['stocks','options','crypto','prediction'].includes(activeMarketScope) ? activeMarketScope : '';
    const res = await fetch('/api/ai-runners'+(market ? '?market='+market : ''));
    const payload = await res.json();
    if(market && market!==activeMarketScope)return;
    const data = payload.data || [];
    const el = document.getElementById('ai-runners-list');
    const summaryEl = document.getElementById('ai-runners-summary');
    const enabled = payload.enabled === true;
    const featureState = document.getElementById('ai-runner-feature-state');
    if (featureState) featureState.hidden = enabled;
    for (const id of ['ai-runner-create-btn', 'ai-runner-tick-btn', 'ai-runner-comparison-create']) {
      const button = document.getElementById(id);
      if (button) { button.disabled = !enabled; button.title = enabled ? '' : '服务端 AI 跑单安全开关处于关闭状态'; }
    }
    if (!el) return;
    if (!res.ok || !payload.success) {
      if (summaryEl) summaryEl.innerHTML = '';
      el.innerHTML = `<div style="color:var(--text-secondary);font-size:12.5px;padding:8px;">${safeNewsText(payload.error || '跑单数据不可用；请以管理员身份登录查看。')}</div>`;
      return;
    }
    if (summaryEl) {
      const totalBudget = (data || []).reduce((sum, runner) => sum + Number(runner.budgetUsd || 0), 0);
      const totalEquity = (data || []).reduce((sum, runner) => sum + Number(runner.summary?.equityUsd || 0), 0);
      const totalPnl = (data || []).reduce((sum, runner) => sum + Number(runner.summary?.totalPnlUsd || 0), 0);
      const closed = (data || []).reduce((sum, runner) => sum + Number(runner.summary?.closedCount || 0), 0);
      const wins = (data || []).reduce((sum, runner) => sum + Number(runner.summary?.closedCount || 0) * Number(runner.summary?.winRatePct || 0) / 100, 0);
      const running = (data || []).filter(runner => runner.status === 'RUNNING').length;
      const color = totalPnl >= 0 ? 'var(--green)' : 'var(--red)';
      summaryEl.innerHTML = [
        ['总预算', `$${totalBudget.toFixed(2)}`, 'var(--text)'],
        ['策略权益', `$${totalEquity.toFixed(2)}`, 'var(--text)'],
        ['累计盈亏', `${totalPnl >= 0 ? '+' : ''}$${totalPnl.toFixed(2)}`, color],
        ['运行中', `${running} 个`, 'var(--purple)'],
        ['综合胜率', closed >= 20 ? `${Math.round(wins / closed * 100)}%` : `样本不足（${closed}/20）`, 'var(--text)'],
      ].map(([label, value, valueColor]) => `<div style="background:var(--bg-card);border-radius:10px;padding:9px 10px;box-shadow:var(--shadow);"><div style="font-size:10px;color:var(--text-secondary);">${label}</div><div style="font-size:16px;font-weight:800;color:${valueColor};margin-top:3px;">${value}</div></div>`).join('');
    }
    if (!data || !data.length) {
      el.innerHTML = enabled
        ? '<div style="color:var(--text-secondary);font-size:12.5px;padding:8px;">暂无跑单；填好标的和金额后点「启动」。</div>'
        : '<div style="color:var(--text-secondary);font-size:12.5px;padding:8px;">暂无历史跑单。服务端安全开关处于关闭状态，暂不接受新跑单。</div>';
      return;
    }
    const selected=[...el.querySelectorAll('[data-ai-compare-id]:checked')].map(input=>input.value);
    el.innerHTML = '<div class="mm-action-tools"><button type="button" onclick="compareAiRunners()">比较所选跑单（2–6个）</button><span>只读对照，不启动模型或订单；实验条件不同会警告。</span></div><div id="ai-runner-comparison" aria-live="polite"></div>'+data.map(r => {
      const s = r.summary || {};
      const pnlColor = (s.totalPnlUsd ?? 0) >= 0 ? 'var(--green)' : 'var(--red)';
      const modeName = ({ rules: '规则策略', 'ai-review': 'AI只读评审', 'ai-autonomous-paper': 'AI自主模拟单' })[r.mode] || '旧跑单';
      const triggerName = r.trigger === 'signal' ? '候选信号触发' : '定时扫描';
      const universeName = (r.universe?.instruments || []).map(item => safeNewsText(item.symbolOrMarketId)).join('、') || safeNewsText(r.symbolOrMarketId);
      const equityRows = (r.equityHistory || []).slice(-60);
      const equityValues = equityRows.map(point => Number(point.equityUsd)).filter(Number.isFinite);
      const lowEquity = Math.min(...equityValues, Number(r.budgetUsd || 0));
      const highEquity = Math.max(...equityValues, Number(r.budgetUsd || 0));
      const equityPoints = equityRows.map((point, index) => `${equityRows.length < 2 ? 4 : 4 + index * 292 / (equityRows.length - 1)},${56 - ((Number(point.equityUsd) - lowEquity) / Math.max(0.01, highEquity - lowEquity)) * 48}`).join(' ');
      const equityCurve = equityRows.length ? `<svg viewBox="0 0 300 64" role="img" aria-label="模拟账户权益曲线" style="width:min(100%,300px);height:64px;overflow:visible;"><line x1="0" y1="56" x2="300" y2="56" stroke="var(--border)" stroke-width="1"/><polyline fill="none" stroke="var(--purple)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${equityPoints}"/></svg>` : '<span style="color:var(--text-secondary);font-size:10.5px;">权益曲线将在首次执行后形成</span>';
      const latestModelRequest = (r.aiCalls || []).find(call => typeof call.model === 'string' && call.model.trim());
      const latestModelRequestLabel = latestModelRequest ? `最近模型请求 ${safeNewsText(latestModelRequest.model)}` : '尚无模型请求';
      const modelRoutingLabel = r.modelSelection === 'available-free'
        ? `免费模型故障回退 · ${latestModelRequestLabel}`
        : `固定模型 ${safeNewsText(r.model || '运行时配置')}${latestModelRequest ? ` · ${latestModelRequestLabel}` : ''}`;
      const quoteRoutingLabel = r.quoteSelection === 'best-valid' || r.quoteSelection === 'random-valid'
        ? '合格实时报价确定性优选（最新优先；同时间点差优先）'
        : '固定来源';
      const benchmarkText = s.benchmarkPnlUsd == null ? (s.benchmarkReason || `持有基准积累中 ${s.benchmarkCount || 0}/${s.benchmarkExpectedCount || 1}`) : `首次有效报价以来持有基准 ${s.benchmarkPnlUsd >= 0 ? '+' : ''}$${s.benchmarkPnlUsd.toFixed(2)} (${s.benchmarkReturnPct >= 0 ? '+' : ''}${s.benchmarkReturnPct}%)`;
      return `
      <div class="mm-runner-card" style="background:var(--bg-card);border-radius:12px;padding:14px;margin-bottom:10px;box-shadow:var(--shadow);font-size:12.5px;">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;">
          <span style="font-weight:700;">${!enabled ? '🔒' : r.status === 'RUNNING' ? '🟢' : '⏹'} ${safeNewsText(r.title)} <span style="color:var(--text-secondary);font-size:10.5px;">${modeName} · ${r.universe?.kind === 'watchlist' ? '冻结自选组' : '单标的'}${!enabled ? ' · 服务端已停用' : ''}</span></span>
          <span style="color:${pnlColor};font-weight:700;">${(s.totalPnlUsd ?? 0) >= 0 ? '+' : ''}$${s.totalPnlUsd?.toFixed(2) ?? '0.00'}</span>
        </div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px;color:var(--text-secondary);font-size:11.5px;">
          <span>范围 ${universeName}</span><span>触发 ${triggerName}</span><span>预算 $${r.budgetUsd}</span><span>权益 $${s.equityUsd?.toFixed(2) ?? '—'}</span>
          <span>模型 ${modelRoutingLabel}</span>
          <span>报价 ${quoteRoutingLabel} · ${safeNewsText(r.lastDataSource || '等待首次报价')}</span>
          <span>已平仓 ${s.closedCount ?? 0}</span><span>胜率 ${s.winRateReliable ? `${s.winRatePct}%` : `样本不足（${s.closedCount || 0}/20）`}</span>
          <span>单笔≤$${r.policy?.maxTradeUsd ?? '—'}</span><span>持仓≤${r.policy?.maxPositions ?? '—'}</span><span>日损≤$${r.policy?.maxDailyLossUsd ?? '—'}</span>
          <span>费用/额外滑点 $${Number(s.feeSlippageUsd || 0).toFixed(2)}</span><span>股息收入 $${Number(s.corporateIncomeUsd || 0).toFixed(2)}（不计入平仓胜率）</span><span>点差估算 $${Number(s.spreadCostUsd || 0).toFixed(2)}（成交价已计入）</span><span>估值 ${safeNewsText(s.valuationStatus || r.lastDataStatus || '暂无')}</span>
          <span>最大回撤 ${Number(s.maxDrawdownPct || 0).toFixed(2)}%</span>
          <span>今日模型调用 ${(r.aiCalls || []).filter(call => String(call.at || '').slice(0,10) === new Date().toISOString().slice(0,10)).length}/24（UTC）</span>
          ${s.unrealizedPct != null ? `<span>浮盈 ${s.unrealizedPct >= 0 ? '+' : ''}${s.unrealizedPct}%</span>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:8px;padding:8px 0;border-top:1px solid var(--border);border-bottom:1px solid var(--border);">${equityCurve}<span style="color:var(--text-secondary);font-size:10.5px;">${safeNewsText(benchmarkText)}；基准从首次有效报价开始，不追溯启动前数据。</span></div>
        ${(r.positions || []).filter(position => position.status === 'OPEN').map(position => `<div style="margin-top:6px;color:var(--text-secondary);font-size:11px;">持仓 ${safeNewsText(position.instrument?.symbolOrMarketId || r.symbolOrMarketId)} · ${safeNewsText(position.markStatus || 'unavailable')} · 当前估值 ${Number(position.currentPrice ?? position.entryPrice).toFixed(4)} · MFE +$${Number(position.maxFavorablePnlUsd || 0).toFixed(2)} / MAE $${Number(position.maxAdversePnlUsd || 0).toFixed(2)}${position.markStatus === 'stale' || position.markStatus === 'unavailable' ? ' · 估值可能过期，未用于新订单' : ''}</div>`).join('')}
        ${r.lastDataReason ? `<div style="margin-top:6px;color:var(--yellow);font-size:11px;">${safeNewsText(r.lastDataReason)}</div>` : ''}
        ${r.circuitBreakerReason ? `<div style="margin-top:7px;color:var(--red);font-size:11px;">🛑 ${safeNewsText(r.circuitBreakerReason)}</div>` : ''}
        ${(r.trades || []).slice(0, 3).map(t => `<div style="margin-top:4px;font-size:11px;color:var(--text-secondary);">${t.action === 'BUY' ? '🟢' : '🔴'} ${t.side || ''} @ ${t.price} — ${safeNewsText(t.reasonZh)}</div>`).join('')}
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
          ${r.comparisonControl ? `<button type="button" ${enabled?'':'disabled'} onclick="tickAiRunnerComparison('${r.comparisonControl.groupId}')">执行共同快照一轮</button><button type="button" onclick="loadAiRunnerComparisonSamples('${r.comparisonControl.groupId}', '${r.id}')">共同快照 / 只读重放</button><span>种子 ${r.comparisonControl.seed} · 默认人工执行</span>` : r.status === 'RUNNING' ? `<button onclick="pauseRunner('${r.id}')" style="padding:4px 12px;border-radius:8px;border:none;background:var(--red-light);color:var(--red);font-size:11px;cursor:pointer;">⏸ 暂停</button>` : `<button onclick="resumeRunner('${r.id}')" style="padding:4px 12px;border-radius:8px;border:none;background:var(--green-light);color:var(--green);font-size:11px;cursor:pointer;">▶ 恢复</button>`}
          ${r.circuitBreakerReason ? `<button onclick="resetRunnerCircuit('${r.id}')" style="padding:4px 12px;border-radius:8px;border:none;background:color-mix(in srgb, var(--yellow) 14%, transparent);color:var(--yellow);font-size:11px;cursor:pointer;">♻ 清除熔断</button>` : ''}
          <button onclick="stopRunner('${r.id}')" style="padding:4px 12px;border-radius:8px;border:none;background:var(--bg-secondary);color:var(--text-secondary);font-size:11px;cursor:pointer;">⏹ 停止</button>
          <button onclick="loadAiRunnerHistory('${r.id}', this)" style="padding:4px 12px;border-radius:8px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text);font-size:11px;cursor:pointer;">查看决策时间线</button>
          <button type="button" class="tab" data-ai-diagnostics="${safeNewsText(r.id)}" onclick="loadAiRunnerDiagnosticsUi(this.dataset.aiDiagnostics)">为何未下单 / 只读回放</button>
          <button type="button" class="tab" data-ai-recovery="${safeNewsText(r.id)}" onclick="resumeRunner(this.dataset.aiRecovery)">账户对账 / 恢复前复核</button>
        </div>
        <label class="mm-action-tools"><input type="checkbox" data-ai-compare-id value="${safeNewsText(r.id)}" ${selected.includes(r.id) ? 'checked':''}>加入本市场对照</label>
        <div id="ai-runner-history-${r.id}" style="margin-top:8px;"></div>
      </div>`;
    }).join('');
  } catch (e) {
    const el = document.getElementById('ai-runners-list');
    if (el) el.innerHTML = `<div style="color:var(--text-secondary);font-size:12.5px;padding:8px;">${safeNewsText(e?.message || '跑单数据请求失败；请稍后重试。')}</div>`;
  }
}
async function compareAiRunners() {
  const host=document.getElementById('ai-runner-comparison'),ids=[...document.querySelectorAll('[data-ai-compare-id]:checked')].map(input=>input.value),market=activeMarketScope;
  if(!host)return;
  if(ids.length<2 || ids.length>6){host.textContent='请选择2–6个跑单；只比较当前市场。';return;}
  host.textContent='正在读取已有账户与决策记录…';
  try {
    const response=await fetch('/api/ai-runners/compare?'+new URLSearchParams({ids:ids.join(','),...(['stocks','options','crypto','prediction'].includes(market)?{market}:{})})),data=await response.json();
    if(market!==activeMarketScope)return;if(!response.ok || !data.success)throw Error(data.reason || '对照不可用');
    const metric=value=>typeof value==='number' ? value.toFixed(2):'不可用';
    host.innerHTML='<h4>独立账户对照 · '+safeNewsText(data.market)+'</h4><p>'+safeNewsText(data.reason)+'</p><p>共同真实快照 '+data.pairedSnapshotCount+'；'+(data.fairComparison?'条件一致':'条件不完整，不提供优劣排名')+'</p><div data-ai-comparison-chart></div><div class="mm-table-scroll"><table><thead><tr><th>跑单 / 模式</th><th>权益 USD</th><th>已实现</th><th>费用 / 额外滑点</th><th>回撤 %</th><th>平仓</th></tr></thead><tbody>'+data.rows.map(row=>'<tr><td>'+safeNewsText(row.title)+' · '+safeNewsText(row.mode)+'</td><td>'+metric(row.equity)+'</td><td>'+metric(row.realizedPnl)+'</td><td>'+metric(row.recordedCosts)+'</td><td>'+metric(row.drawdown)+'</td><td>'+row.closedCount+'</td></tr>').join('')+'</tbody></table></div><details><summary>实验条件与限制</summary>'+data.checks.map(row=>'<p>'+safeNewsText(row.name)+' · '+(row.matched?'一致':'不完整/不同')+' · '+safeNewsText(row.reason)+'</p>').join('')+'</details><ul>'+data.warnings.map(reason=>'<li>'+safeNewsText(reason)+'</li>').join('')+'</ul>';
    const chartHost=host.querySelector('[data-ai-comparison-chart]');
    try {
      if(!window.MoneyMoneyHistoryChart && window.MoneyWorkspaceModules?.ensure) await window.MoneyWorkspaceModules.ensure('research');
      if(market!==activeMarketScope)return;
      if(window.MoneyMoneyHistoryChart) window.MoneyMoneyHistoryChart.render(chartHost,data.rows.map(row=>({label:row.title+' · '+row.mode,points:row.points})),{title:'实际纸面账户权益，不是预测',unit:'USD',reason:'缺少真实估值轮次时不补曲线'});
      else chartHost.textContent='权益曲线组件不可用；上方账户比较表仍可查看。';
    } catch(error) { chartHost.textContent='权益曲线暂不可用；账户比较表仍可查看。'+(error.message || '图表资源加载失败'); }
  }catch(error){host.textContent=error.message || '对照请求失败';}
}
async function tickAiRunnerComparison(id) {
  if(document.getElementById('ai-runner-create-btn')?.disabled){showToast('安全开关关闭，未调用模型或下单','warning');return;}
  if(!window.confirm('执行三个模式的共同快照对照？AI模式可能调用已配置的付费模型；仅创建纸面订单，完成后暂停。'))return;
  const requestId=crypto.randomUUID();
  try {
    const response=await fetch('/api/ai-runners/comparisons/'+encodeURIComponent(id)+'/tick',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':requestId},body:'{}'}),payload=await response.json();
    if(!response.ok || !payload.success)throw Error(payload.reason || '对照执行失败');
    showToast('对照轮次已记录；三个账户已暂停','success');await loadAiRunners();
  }catch(error){showToast(error.message || '对照执行失败','error');}
}
async function loadAiRunnerComparisonSamples(group,id) {
  const host=document.getElementById('ai-runner-history-'+id),market=activeMarketScope;if(!host)return;host.textContent='读取共同快照…';
  try {
    const response=await fetch('/api/ai-runners/comparisons/'+encodeURIComponent(group)),payload=await response.json();
    if(market!==activeMarketScope)return;if(!response.ok || !payload.success)throw Error(payload.reason || '对照记录不可用');
    host.innerHTML='<p>共同配置 '+safeNewsText(payload.data.configHash)+'；最近200轮</p>'+(payload.samples.length ? payload.samples.map(row=>'<div class="mm-action-tools"><span>'+safeNewsText(row.at)+' · '+safeNewsText(row.hash.slice(0,16))+' · '+(row.completed?'已记录输出':'准备中/未完成')+'</span><button type="button" data-ai-replay="'+safeNewsText(row.id)+'">只读重放（不调用模型）</button></div>').join(''):'暂无共同快照。');
    for(const button of host.querySelectorAll('[data-ai-replay]'))button.onclick=async()=>{
      try{const response=await fetch('/api/ai-runners/comparisons/'+encodeURIComponent(group)+'/samples/'+encodeURIComponent(button.dataset.aiReplay)+'/replay'),result=await response.json();
        if(market!==activeMarketScope)return;if(!response.ok || !result.success)throw Error(result.reason || '重放不可用');
        let output=host.querySelector('pre');if(!output){output=document.createElement('pre');output.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:400px;overflow:auto;';host.append(output);}output.textContent=result.reason+'\n'+JSON.stringify(result.sample,null,2);
      }catch(error){showToast(error.message,'error');}
    };
  }catch(error){host.textContent=error.message || '读取失败';}
}
function syncAiRunnerModeHint() {
  const mode = document.getElementById('ai-runner-mode')?.value || 'rules';
  const trigger = document.getElementById('ai-runner-trigger');
  if (trigger) trigger.disabled = mode === 'rules';
  const hint = document.getElementById('ai-runner-hint');
  if (!hint) return;
  hint.textContent = mode === 'rules'
    ? '规则模式每分钟检查；不会调用 AI。模拟单必须通过新鲜盘口与服务端风险校验。'
    : mode === 'ai-review'
      ? 'AI 只输出带证据的建议，不会下单；定时最多每小时一次，信号触发至少间隔15分钟。'
      : 'AI 只能提交受限模拟意图；每轮再次校验市场、盘口、预算与风控。模拟能力默认开启，可显式关闭；失败时不会回退成规则模式。';
}
function syncAiRunnerUniverseHint() {
  const watchlist = document.getElementById('ai-runner-universe-kind')?.value === 'watchlist';
  const symbol = document.getElementById('ai-runner-symbol');
  if (symbol) symbol.placeholder = watchlist ? '同市场代码，以逗号分隔，最多5个' : '如 BTCUSDT / 市场ID';
  const positions = document.getElementById('ai-runner-max-positions');
  if (positions) { positions.max = watchlist ? '5' : '1'; positions.value = watchlist ? '5' : '1'; }
  const hint = document.getElementById('ai-runner-hint');
  if (hint && watchlist) hint.textContent = '自选组会在启动时冻结标的和哈希；运行期间自选变更不会扩展本跑单范围。最多5个同市场标的，默认单标的20%、总投入80%。';
  else syncAiRunnerModeHint();
}
function renderAiRunnerSelectionAttribution(data) {
  const frame = '<section style="margin:8px 0 12px;padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary);color:var(--text-secondary);font-size:11px;"><strong style="color:var(--text);">冻结自选归因</strong>';
  if (data.status !== 'available') return `${frame}<div data-runner-attribution-chart role="status" style="margin-top:5px;">${safeNewsText(data.reason || '当前数据不足，暂不能拆分')}</div></section>`;
  const selection = Number(data.selectionPnlUsd);
  const configuration = Number(data.configurationPnlUsd);
  const scale = Math.max(Math.abs(selection), Math.abs(configuration), 0.01);
  const bar = (label, value) => {
    const width = Math.max(0, Math.min(100, Math.abs(value) / scale * 100));
    const color = value > 0 ? 'var(--green)' : value < 0 ? 'var(--red)' : 'var(--text-secondary)';
    const amount = `${value > 0 ? '+' : ''}$${value.toFixed(2)}`;
    return `<div style="display:grid;grid-template-columns:minmax(170px,1.2fr) minmax(60px,2fr) auto;align-items:center;gap:8px;margin-top:7px;"><span>${label}</span><span aria-hidden="true" style="height:8px;border-radius:99px;background:var(--bg-card);overflow:hidden;"><i style="display:block;width:${width.toFixed(2)}%;height:100%;border-radius:inherit;background:${color};"></i></span><strong style="color:${color};white-space:nowrap;">${amount}</strong></div>`;
  };
  const asOf = data.asOf ? safeNewsText(data.asOf) : '未知';
  const baseline = data.baselineAt ? safeNewsText(data.baselineAt) : '未知';
  const sources = Array.isArray(data.sources) && data.sources.length ? data.sources.map(safeNewsText).join('、') : '来源未记录';
  const realized = Number(data.realizedNetPnlUsd ?? data.netPnlUsd);
  const unrealized = Number(data.unrealizedPnlUsd || 0);
  const equity = Number(data.equityPnlUsd ?? data.netPnlUsd);
  const markStatus = ({ live: '实时估值', delayed: '延迟估值', closed: '全部平仓', stale: '估值过期', unavailable: '估值不可用' })[data.markStatus] || '估值状态未知';
  return `${frame}<div data-runner-attribution-chart role="img" aria-label="冻结自选基准与跑单权益盈亏简化归因，非标准 Brinson" style="margin-top:5px;">${bar('选股基准 · 冻结自选等权持有', selection)}${bar('配置/择时/摩擦差额 · 账户权益盈亏减基准', configuration)}<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;color:var(--text);"><span>已实现净盈亏 <strong>${realized >= 0 ? '+' : ''}$${realized.toFixed(2)}</strong></span><span>未平仓净盈亏 <strong>${unrealized >= 0 ? '+' : ''}$${unrealized.toFixed(2)}</strong></span><span>权益盈亏 <strong>${equity >= 0 ? '+' : ''}$${equity.toFixed(2)}</strong></span></div></div><div style="margin-top:6px;">${safeNewsText(data.method || '')}</div><div style="margin-top:4px;">已平仓 ${Number(data.closedPositionCount || 0)} 笔 · 未平仓 ${Number(data.openPositionCount || 0)} 笔 · ${markStatus} · 基准起点 ${baseline} · 行情截至 ${asOf} · 报价时间差 ${Number(data.quoteSkewMs || 0)} ms · 来源 ${sources}</div><div style="margin-top:4px;">冻结范围哈希 ${safeNewsText(String(data.universeHash || '').slice(0,16))}；已实现与未实现分别展示，未平仓只有来源新鲜且账本一致时纳入权益；等权基准不计交易摩擦，不代表标准化绩效归因。</div></section>`;
}
function renderAiDecisionEvidence(host,replay,saveSandbox) {
  host.replaceChildren();
  host.style.whiteSpace='normal';host.style.lineHeight='1.65';host.setAttribute('role','region');host.setAttribute('aria-label','只读决策证据及后续观察');
  const el=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=String(text);return node;};
  host.append(el('p',replay.reason||'只读归档，不调用模型或提交订单'));
  const graph=replay.evidenceGraph;
  if(graph){
    const list=el('ol');list.setAttribute('aria-label','决策证据关联链');list.style.cssText='padding-inline-start:22px;line-height:1.65;overflow-wrap:anywhere';
    const states={recorded:'已保存',verified:'已核验',blocked:'已阻止',unlinked:'未关联'};
    for(const node of (graph.nodes||[]).slice(0,40)){
      const item=el('li');item.style.cssText='padding:8px;margin:6px 0;border:1px solid var(--border);border-radius:8px;background:var(--bg-card);color:var(--text)';
      item.append(el('strong',node.label+' · '+(states[node.status]||'未知')),el('p',node.reason));
      if(node.recordId)item.append(el('small','记录ID：'+node.recordId+(node.at?' · '+node.at:'')));
      list.append(item);
    }
    host.append(list,el('p',graph.reason||'仅沿明确ID关联；缺失不猜测'));
    if(graph.edges?.length){const links=el('details');links.append(el('summary','查看明确关联（'+graph.edges.length+'）'));const labels=new Map(graph.nodes.map(n=>[n.id,n.label]));for(const edge of graph.edges)links.append(el('p',(labels.get(edge.from)||'未知')+' → '+(labels.get(edge.to)||'未知')+' · '+edge.relation));host.append(links);}
  }
  if(replay.rejectedPath){
    const path=replay.rejectedPath,section=el('section');section.dataset.aiRejectedPath='';
    section.append(el('h4','拒单后假设路径 · 非实际成交'),el('p',path.reason),el('p',path.coverageReason||''));
    if(path.horizons?.length){
      const wrap=el('div');wrap.className='mm-table-scroll';const table=el('table'),head=el('thead'),header=el('tr'),body=el('tbody');
      for(const label of ['观察期限','状态','毛回报','成本后假设回报','原因'])header.append(el('th',label));head.append(header);
      for(const point of path.horizons){const row=el('tr');for(const value of [point.minutes+' 分钟',({historical:'已有采样',pending:'未成熟',unavailable:'暂无可靠数据'})[point.dataStatus]||point.dataStatus,Number.isFinite(point.grossReturnPct)?point.grossReturnPct.toFixed(2)+'%':'不可用',Number.isFinite(point.netReturnPct)?point.netReturnPct.toFixed(2)+'%':'不可用',point.reason])row.append(el('td',value));body.append(row);}
      table.style.cssText='width:100%;min-width:640px;border-collapse:collapse;table-layout:fixed';
      wrap.style.cssText='max-width:100%;overflow-x:auto;overscroll-behavior:contain';wrap.tabIndex=0;wrap.setAttribute('aria-label','拒单假设路径表，可横向滚动');
      table.append(head,body);for(const cell of table.querySelectorAll('th,td'))cell.style.cssText='padding:10px 12px;vertical-align:top;text-align:left;white-space:normal;overflow-wrap:break-word;border-bottom:1px solid var(--border)';
      wrap.append(table);section.append(wrap);
    }
    host.append(section);
  }
  const evidence=replay.data?.decision?.modelEvidence;
  if(evidence&&saveSandbox){
    const panel=el('section'),label=el('label','只读实验名称 '),name=el('input');name.type='text';name.maxLength=120;name.value='模型证据只读实验';label.append(name);
    const button=el('button','冻结固定模型输出（不调用模型）');button.type='button';button.className='tab';button.dataset.aiSandboxSave='';
    const result=el('p');result.setAttribute('role','status');
    panel.append(el('h4','保存为独立只读实验'),el('p','请求模型：'+evidence.requestedModel+' · 提示词：'+evidence.promptVersion+'。只保存原输出，不修改正在运行的模型或预算。'),label,button,result);
    button.onclick=async()=>{
      if(!confirm('冻结这轮保存的模型输入/输出用于只读复盘？不会调用模型或改变跑单配置。'))return;
      button.disabled=true;try{const saved=await saveSandbox({name:name.value,model:evidence.requestedModel,promptVersion:evidence.promptVersion,decisionIds:[replay.data.decision.id]});if(saved)result.textContent='已保存只读实验 '+saved.data.id+'，没有新增模型调用或订单。';}catch(error){if(error.name!=='AbortError')result.textContent=error.message;}finally{button.disabled=false;}
    };host.append(panel);
  }
  if(replay.data){const raw=el('details'),pre=el('pre',JSON.stringify(replay.data,null,2));pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto';raw.append(el('summary','原始保存记录（只读）'),pre);host.append(raw);}
}
async function loadAiRunnerDiagnosticsUi(id) {
  const host=document.getElementById('ai-runner-history-'+id),market=activeMarketScope;if(!host)return;
  window.mmAiRunnerDiagnosticAbort?.abort();window.mmAiRunnerDiagnosticUnbind?.();const controller=new AbortController();window.mmAiRunnerDiagnosticAbort=controller;
  const abort=()=>controller.abort();window.addEventListener('mm-workspace-context',abort,{once:true});
  window.mmAiRunnerDiagnosticUnbind=()=>window.removeEventListener('mm-workspace-context',abort);
  host.textContent='正在读取保存的门控和模型记录；不调用模型…';
  const read=async(path,init={})=>{const response=await fetch(path,{...init,cache:'no-store',signal:controller.signal});const payload=await response.json();if(!response.ok||!payload.success)throw Error(payload.reason||'诊断不可用');return payload;};
  try {
    const payload=await read('/api/ai-runners/'+encodeURIComponent(id)+'/diagnostics');
    if(controller.signal.aborted||market!==activeMarketScope)return;
    const data=payload.data,rows=data.rows||[];
    host.innerHTML='<h4>逐轮原因诊断 · 只读</h4><p>'+safeNewsText(payload.reason||'按已有记录解释，不推测旧订单或修改策略')+'</p><div class="mm-table-scroll"><table class="workspace-watchlist-table"><thead><tr><th>标的 / 策略 / 模型</th><th>轮次</th><th>模型失败</th><th>拒绝 / 来源失败</th></tr></thead><tbody>'+(data.groups||[]).map(group=>'<tr><td>'+safeNewsText(group.instrument)+'<small style="display:block">'+safeNewsText(group.strategyVersion)+' · '+safeNewsText(group.modelVersion)+'</small></td><td>'+group.rounds+'</td><td>'+group.failedModelCalls+' / '+group.knownModelCalls+(group.modelFailureRate==null?' · 未关联':' · '+(group.modelFailureRate*100).toFixed(1)+'%')+'</td><td>'+group.rejectedRounds+' / '+group.dataFailures+'</td></tr>').join('')+'</tbody></table></div>'+rows.slice(0,100).map(row=>'<details style="margin:8px 0;padding:8px;border:1px solid var(--border);border-radius:8px;"><summary>'+safeNewsText(row.at)+' · '+safeNewsText(row.instrument)+' · '+safeNewsText(row.action)+'</summary><p>'+safeNewsText(row.reason)+'</p><p>数据：'+safeNewsText(row.dataGate.dataStatus)+' · '+safeNewsText(row.dataGate.reason)+' · '+safeNewsText(row.dataGate.dataAt||'时间未关联')+'</p><p>模型：'+safeNewsText(row.model.status)+' · '+safeNewsText(row.model.reason)+'</p><p>阻止下单：'+safeNewsText(row.blockedChecks.join('；')||'未记录失败门控；不代表应当下单')+'</p><button type="button" class="tab" data-ai-round-replay="'+safeNewsText(row.decisionId)+'">回放归档证据（不调用模型）</button><pre data-ai-round-output style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto"></pre></details>').join('')+(rows.length>100?'<p>仅展开最近100轮；完整保留历史使用时间线分页查询。</p>':'');
    if(data.funnel){
      const funnel=document.createElement('section');funnel.className='mm-action-tools';funnel.dataset.aiDecisionFunnel='';
      const f=data.funnel;
      funnel.innerHTML='<h4>逐轮决策与执行漏斗（只读）</h4><p>'+safeNewsText(f.reason)+'</p><div class="mm-table-scroll"><table><thead><tr><th>已记录标的轮次</th><th>数据通过 / 失败 / 未知</th><th>有信号</th><th>门控通过 / 拒绝 / 未知</th><th>提交订单</th><th>已核验成交 / 未核验</th></tr></thead><tbody><tr><td>'+Number(f.evaluatedRounds)+'</td><td>'+[f.dataPassed,f.dataFailed,f.dataUnknown].map(Number).join(' / ')+'</td><td>'+Number(f.signalRounds)+'</td><td>'+[f.riskPassed,f.riskBlocked,f.riskUnknown].map(Number).join(' / ')+'</td><td>'+Number(f.submittedOrders)+'</td><td>'+[f.verifiedFilledOrders,f.unverifiedSubmittedOrders].map(Number).join(' / ')+'</td></tr></tbody></table></div>';
      host.prepend(funnel);
    }
    const inaction=document.createElement('section');inaction.className='mm-action-tools';
    inaction.innerHTML='<h4>未下单原因汇总</h4><p>'+safeNewsText(data.inaction?.durationReason||'无结构化统计')+' · 未动作 '+Number(data.inaction?.total||0)+' 轮 · 排除 '+Number(data.excludedRecords||0)+' 条无效/重复/其他上下文记录</p><div class="mm-table-scroll"><table class="workspace-watchlist-table"><thead><tr><th>记录原因</th><th>轮次</th><th>首次 / 最近</th><th>下一步</th></tr></thead><tbody>'+(data.inaction?.categories||[]).map(row=>'<tr><td>'+safeNewsText(row.label)+'</td><td>'+Number(row.count)+'</td><td>'+safeNewsText(row.firstAt)+'<br>'+safeNewsText(row.lastAt)+'</td><td>'+safeNewsText(row.nextAction)+'</td></tr>').join('')+'</tbody></table></div>';host.prepend(inaction);
    const maturity=document.createElement('section');maturity.className='mm-action-tools';
    maturity.innerHTML=(data.groups||[]).map(group=>`<p>${safeNewsText(group.instrument)} · ${safeNewsText(group.strategyVersion)} · ${safeNewsText(group.modelVersion)}：${group.maturedResult?`已成熟 ${group.maturedResult.closedCount} 笔 · 净结果 USD ${group.maturedResult.netPnlUsd.toFixed(2)} · 已知费用/滑点 USD ${group.maturedResult.recordedCostsUsd.toFixed(2)} · 胜率 ${(group.maturedResult.winRate*100).toFixed(1)}%`:safeNewsText(group.reason)}</p>`).join('');host.prepend(maturity);
    const sandboxes=document.createElement('section');sandboxes.className='mm-action-tools';sandboxes.innerHTML='<h4>固定模型只读实验</h4><button type="button" class="tab" data-ai-sandbox-list>读取已保存实验（不调用模型）</button><div data-ai-sandbox-results></div>';host.append(sandboxes);
    sandboxes.querySelector('button').onclick=async event=>{
      const target=sandboxes.querySelector('[data-ai-sandbox-results]');event.target.disabled=true;
      try{
        const saved=await read('/api/ai-runners/'+encodeURIComponent(id)+'/sandboxes');if(controller.signal.aborted||market!==activeMarketScope)return;
        target.replaceChildren();const message=document.createElement('p');message.textContent=saved.reason;target.append(message);
        for(const experiment of saved.data||[]){
          const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent=experiment.name+' · '+experiment.model+' · '+experiment.promptVersion+' · '+experiment.createdAt;detail.append(summary);
          for(const round of experiment.rounds){const output=document.createElement('section');renderAiDecisionEvidence(output,{reason:'冻结的原始模型输出，不重新调用模型或重建旧成交。快照及执行引用见原决策；本实验不创建账户。',data:{decision:round}});detail.append(output);}
          target.append(detail);
        }
      }catch(error){if(error.name!=='AbortError')target.textContent=error.message;}finally{event.target.disabled=false;}
    };
    for(const button of host.querySelectorAll('[data-ai-round-replay]'))button.onclick=async()=>{
      const output=button.parentElement.querySelector('[data-ai-round-output]');button.disabled=true;
      try{const replay=await read('/api/ai-runners/'+encodeURIComponent(id)+'/history/'+encodeURIComponent(button.dataset.aiRoundReplay)+'/replay');if(controller.signal.aborted||market!==activeMarketScope)return;renderAiDecisionEvidence(output,replay,async config=>{if(controller.signal.aborted||market!==activeMarketScope)return null;const saved=await read('/api/ai-runners/'+encodeURIComponent(id)+'/sandboxes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)});return controller.signal.aborted||market!==activeMarketScope?null:saved;});}
      catch(error){if(error.name!=='AbortError')output.textContent=error.message;}
      finally{button.disabled=false;}
    };
  } catch(error){if(error.name!=='AbortError')host.textContent=error.message||'诊断失败';}
}
async function loadAiRunnerHistory(id, button) {
  const host = document.getElementById(`ai-runner-history-${id}`);
  if (!host) return;
  host.innerHTML = '<div style="color:var(--text-secondary);font-size:11px;padding:8px;">正在读取私有决策记录…</div>';
  try {
    const res = await fetch(`/api/ai-runners/${encodeURIComponent(id)}/history?limit=30`, { cache: 'no-store' });
    const payload = await res.json();
    if (!res.ok || !payload.success) throw new Error(payload.error || '决策历史不可用');
    const rows = payload.data || [];
    let qualityPanel = '';
    try {
      const qualityResponse = await fetch(`/api/ai-runners/${encodeURIComponent(id)}/quality`, { cache: 'no-store' });
      const qualityPayload = await qualityResponse.json();
      if (!qualityResponse.ok || !qualityPayload.success) throw new Error(qualityPayload.reason || qualityPayload.error || '质量统计暂不可用');
      const quality = qualityPayload.data || {};
      const matured = quality.matured || {};
      const percent = value => value == null || !Number.isFinite(Number(value)) ? '—' : `${(Number(value) * 100).toFixed(1)}%`;
      const versions = Array.isArray(matured.modelVersionGroups) ? matured.modelVersionGroups : [];
      qualityPanel = `<section style="margin:8px 0 12px;padding:10px;border:1px solid var(--border);border-radius:10px;background:linear-gradient(135deg,var(--glass-highlight),var(--bg-secondary));color:var(--text-secondary);font-size:11px;">
        <strong style="color:var(--text);">AI 质量与前向结果</strong>
        <div style="margin-top:5px;">模型调用 ${Number(quality.modelCalls || 0)} · 失败 ${Number(quality.failedModelCalls || 0)} · 跳过 ${Number(quality.skippedModelCalls || 0)} · 平均延迟 ${quality.latency?.averageMs == null ? '—' : `${Math.round(quality.latency.averageMs)} ms`} · P95 ${quality.latency?.p95Ms == null ? '—' : `${Math.round(quality.latency.p95Ms)} ms`} · 未关联建议 ${Number(quality.unlinkedDecisions || 0)}</div>
        <div style="margin-top:4px;">已成熟并明确关联的平仓 ${Number(matured.count || 0)} 笔${matured.calibrationAvailable ? ` · 置信度校准 Brier ${Number(matured.brierScore).toFixed(3)} · 胜率 ${percent(matured.winRate)}` : ` · ${safeNewsText(matured.reason || '至少 20 笔后才显示置信度校准和胜率')}`}</div>
        ${versions.length ? versions.map(group => `<div style="margin-top:5px;padding-top:5px;border-top:1px solid var(--border);"><strong style="color:var(--text);">${safeNewsText(group.strategyVersion)} · ${safeNewsText(group.modelVersion)}</strong> · ${Number(group.count || 0)} 笔${group.brierScore == null ? ' · 分组样本不足，不显示校准值' : ` · Brier ${Number(group.brierScore).toFixed(3)} · 胜率 ${percent(group.winRate)}`}</div>`).join('') : ''}
        ${qualityPayload.reason ? `<div style="margin-top:4px;color:var(--yellow);">${safeNewsText(qualityPayload.reason)}</div>` : ''}
        ${qualityPayload.historyTruncated ? '<div style="margin-top:4px;color:var(--yellow);">历史记录已达到保留上限，统计仅覆盖当前保留记录。</div>' : ''}
        <div style="margin-top:4px;">仅按显式订单血缘评估已成熟平仓样本；不构成策略排名或收益承诺。</div>
      </section>`;
    } catch (qualityError) {
      qualityPanel = `<section style="margin:8px 0 12px;padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary);color:var(--text-secondary);font-size:11px;">AI 质量统计暂不可用：${safeNewsText(qualityError?.message || '读取失败')}</section>`;
    }
    const attribution = payload.attribution || {};
    const attributionRows = Array.isArray(attribution.strategies) ? attribution.strategies : [];
    const selectionAttributionPanel = renderAiRunnerSelectionAttribution(payload.selectionAttribution || {});
    const attributionPanel = `<section style="margin:8px 0 12px;padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary);color:var(--text-secondary);font-size:11px;">
      <strong style="color:var(--text);">跑单成交归因 · 原始报价口径</strong>
      <div style="margin-top:4px;">只统计当前跑单独立账本中明确关联的订单；不折算未知汇率，不把费用缺失按零补齐，也不生成订单。</div>
      ${attributionRows.length ? attributionRows.map(group => `<div style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border);"><strong style="color:var(--text);">${safeNewsText(group.instrument)} · ${safeNewsText(group.strategy)} @ ${safeNewsText(group.strategyVersion)}</strong><div>已实现报价盈亏：${group.realizedQuotePnl == null ? '未知' : safeNewsText(Number(group.realizedQuotePnl).toFixed(4))} · 记录费用字段：${group.recordedFeesUsd == null ? '不完整' : safeNewsText(Number(group.recordedFeesUsd).toFixed(4))} · 记录滑点字段：${group.recordedSlippageUsd == null ? '不完整' : safeNewsText(Number(group.recordedSlippageUsd).toFixed(4))}</div><div>${safeNewsText(group.reason || '')}</div></div>`).join('') : `<div style="margin-top:5px;">${safeNewsText(attribution.reason || '当前没有可归因的模拟成交')}</div>`}
      ${(attribution.warnings || []).map(reason => `<div style="margin-top:4px;color:var(--yellow);">提示：${safeNewsText(reason)}</div>`).join('')}
    </section>`;
    const renderDecisionRows = filter => {
      const filtered = rows.filter(item => filter === 'all' || String(item.action || '').toUpperCase() === filter);
      return filtered.length ? filtered.map(item => `
      <div style="border-top:1px solid var(--border);padding:8px 4px;color:var(--text-secondary);font-size:11px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;"><strong style="color:var(--text);">${safeNewsText(item.action)} · ${safeNewsText(item.instrument)}</strong><span>${safeNewsText(item.dataStatus)}${item.source ? ` · ${safeNewsText(item.source)}` : ''}</span><span>${safeNewsText(item.at)}</span></div>
        <div style="margin-top:4px;color:var(--text);">${safeNewsText(item.reason || '')}</div>
        <div style="margin-top:3px;">${(item.signals || []).map(safeNewsText).join(' · ') || '无触发信号'}${item.snapshotHash ? ` · 快照 ${safeNewsText(item.snapshotHash.slice(0, 16))}` : ''}${item.orderId ? ` · 订单 ${safeNewsText(item.orderId)}` : ''}</div>
        ${(item.evidence || []).map(evidence => `<div style="margin-top:3px;">证据 ${safeNewsText(evidence.dataset)} · ${safeNewsText(evidence.status)} · ${safeNewsText(evidence.source)}${evidence.dataAt ? ` · 数据 ${safeNewsText(evidence.dataAt)}` : ''}${evidence.retrievedAt ? ` · 获取 ${safeNewsText(evidence.retrievedAt)}` : ''}${evidence.reason ? ` · ${safeNewsText(evidence.reason)}` : ''}</div>`).join('')}
        ${(item.riskChecks || []).length ? `<div style="margin-top:3px;">校验：${item.riskChecks.map(check => `${safeNewsText(check.name)} ${check.passed ? '通过' : `拒绝${check.reason ? '（' + safeNewsText(check.reason) + '）' : ''}`}`).join(' · ')}</div>` : ''}
      </div>`).join('') : `<div style="color:var(--text-secondary);font-size:11px;padding:8px;">${rows.length ? '该筛选下暂无记录。' : '暂无跑单决策记录。'}</div>`;
    };
    host.innerHTML = qualityPanel + selectionAttributionPanel + attributionPanel + `<div style="display:flex;justify-content:flex-end;align-items:center;gap:7px;padding:4px 0;"><label for="runner-history-filter-${safeNewsText(id)}" style="font-size:11px;color:var(--text-secondary);">筛选决策</label><select id="runner-history-filter-${safeNewsText(id)}" data-runner-history-filter style="min-height:34px;padding:5px 9px;border:1px solid var(--border);border-radius:8px;background:var(--bg-secondary);color:var(--text);"><option value="all">全部动作</option><option value="BUY">模拟买入</option><option value="SELL">模拟卖出</option><option value="NONE">无动作</option><option value="REVIEW">仅研究建议</option><option value="REJECTED">被风控拒绝</option></select></div><div data-runner-history-rows>${renderDecisionRows('all')}</div>`;
    const historyFilter = host.querySelector('[data-runner-history-filter]');
    historyFilter?.addEventListener('change', () => {
      const rowsHost = host.querySelector('[data-runner-history-rows]');
      if (rowsHost) rowsHost.innerHTML = renderDecisionRows(historyFilter.value);
    });
    if (button) button.setAttribute('aria-expanded', 'true');
  } catch (error) {
    host.innerHTML = `<div style="color:var(--yellow);font-size:11px;padding:8px;">${safeNewsText(error?.message || '读取决策失败')}</div>`;
  }
}
async function createAiRunner(comparison = false) {
  if (document.getElementById('ai-runner-create-btn')?.disabled) { showToast('服务端 AI 跑单安全开关处于关闭状态', 'warning'); return; }
  const venue = document.getElementById('ai-runner-venue').value;
  const symbols = document.getElementById('ai-runner-symbol').value.split(',').map(value => value.trim().toUpperCase()).filter(Boolean);
  const symbolOrMarketId = symbols[0] || '';
  const universeKind = document.getElementById('ai-runner-universe-kind').value;
  const mode = document.getElementById('ai-runner-mode').value;
  const trigger = document.getElementById('ai-runner-trigger').value;
  const budgetUsd = Number(document.getElementById('ai-runner-budget').value);
  const maxTradeUsd = Number(document.getElementById('ai-runner-max-trade').value) || Math.max(1, budgetUsd * (universeKind === 'watchlist' ? 0.2 : 0.25));
  const maxPositions = Number(document.getElementById('ai-runner-max-positions').value) || 1;
  const maxDailyLossUsd = Number(document.getElementById('ai-runner-daily-loss').value) || Math.max(1, budgetUsd * 0.1);
  const maxDrawdownPct = Number(document.getElementById('ai-runner-max-dd').value) || 20;
  const cooldownMinutes = Number(document.getElementById('ai-runner-cooldown').value) || 15;
  if (!symbolOrMarketId) { showToast('请填写标的', 'error'); return; }
  if (universeKind === 'single' && symbols.length !== 1) { showToast('单标的模式只能填写一个标的', 'error'); return; }
  if (universeKind === 'watchlist' && (symbols.length < 1 || symbols.length > 5)) { showToast('冻结自选组需填写1至5个同市场标的', 'error'); return; }
  if (!budgetUsd || budgetUsd < 1) { showToast('预算至少 $1', 'error'); return; }
  try {
    const seed=Number(document.getElementById('ai-runner-comparison-seed')?.value);
    if(comparison && (!Number.isInteger(seed) || seed<0 || seed>2147483647))throw Error('对照随机种子无效');
    const res = await fetch(comparison ? '/api/ai-runners/comparisons' : '/api/ai-runners/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ venue, symbolOrMarketId, title: `${venue} · ${universeKind === 'watchlist' ? '自选组' : symbolOrMarketId}`, budgetUsd, mode, trigger,...(comparison ? {seed}:{}), universe: { kind: universeKind, instruments: symbols.map(symbol => ({ venue, symbolOrMarketId: symbol })) }, policy: { maxTradeUsd, maxPositions, maxDailyLossUsd, maxDrawdownPct, cooldownMinutes } }),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error);
    showToast(comparison ? '三模式独立账户已建立，全部暂停；不会自动调用模型。' : `✅ 已启动 ${universeKind === 'watchlist' ? symbols.join('、') : symbolOrMarketId} 跑单`, 'success');
    loadAiRunners();
  } catch (e) { showToast((e && e.message) || '创建失败', 'error'); }
}
async function tickAiRunners() {
  if (document.getElementById('ai-runner-tick-btn')?.disabled) { showToast('服务端 AI 跑单安全开关处于关闭状态', 'warning'); return; }
  showToast('⚡ 正在执行一轮...', 'info', 1500);
  try {
    const res = await fetch('/api/ai-runners/tick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const body = await res.json();
    if (body.actions?.length) {
      body.actions.forEach((a) => showToast(a.actionZh, 'info', 3500));
    } else showToast('本轮无操作（信号未触发）', 'info', 2000);
    loadAiRunners();
  } catch (e) { showToast('执行失败', 'error'); }
}
async function stopRunner(id) {
  await fetch('/api/ai-runners/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  showToast('⏹ 已停止跑单', 'info', 1500);
  loadAiRunners();
}
async function runMonteCarlo() {
  const resultEl = document.getElementById('monte-carlo-result');
  resultEl.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;padding:8px 0;">🎲 正在跑 2000 次模拟…</div>';
  try {
    const res = await fetch('/api/paper/monte-carlo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulations: 2000, tradesPerSim: 20 }),
    });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '模拟失败');
    const d = payload.data;
    const ddColor = v => v >= 30 ? 'var(--red)' : v >= 15 ? '#b7791f' : 'var(--green)';
    const retColor = v => v >= 0 ? 'var(--green)' : 'var(--red)';
    resultEl.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-top:10px;">
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">最大回撤 P50</div><div style="font-size:17px;font-weight:700;color:${ddColor(d.maxDrawdownP50Pct)};">${d.maxDrawdownP50Pct}%</div></div>
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">最大回撤 P95（悲观）</div><div style="font-size:17px;font-weight:700;color:${ddColor(d.maxDrawdownP95Pct)};">${d.maxDrawdownP95Pct}%</div></div>
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">期末收益 P50</div><div style="font-size:17px;font-weight:700;color:${retColor(d.finalReturnP50Pct)};">${d.finalReturnP50Pct > 0 ? '+' : ''}${d.finalReturnP50Pct}%</div></div>
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">期末收益 P95（乐观）</div><div style="font-size:17px;font-weight:700;color:${retColor(d.finalReturnP95Pct)};">${d.finalReturnP95Pct > 0 ? '+' : ''}${d.finalReturnP95Pct}%</div></div>
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">重创概率(≥30%)</div><div style="font-size:17px;font-weight:700;color:${d.ruinProbabilityPct > 20 ? 'var(--red)' : d.ruinProbabilityPct > 5 ? '#b7791f' : 'var(--green)'};">${d.ruinProbabilityPct}%</div></div>
        <div style="text-align:center;"><div style="font-size:10.5px;color:var(--text-secondary);">当前权益</div><div style="font-size:17px;font-weight:700;">$${d.currentEquityUsd.toFixed(2)}</div></div>
      </div>
      <p style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5;">${safeNewsText(d.noteZh)} 样本：${d.sampleTrades} 笔已平仓交易 × ${d.simulations} 次模拟。</p>`;
  } catch (e) {
    resultEl.innerHTML = `<div style="color:var(--red);font-size:12px;padding:8px 0;">${safeNewsText(e.message)}</div>`;
  }
}
async function waitForDashboardAuthState() {
  const deadline = Date.now() + 2500;
  while (!window.mm_authReady && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (window.mm_authReady) await window.mm_authReady.catch(() => null);
  return { loggedIn: window.mm_isLoggedIn === true, guest: window.mm_isGuest === true };
}
function privateDashboardSessionReady(auth = {}) {
  return auth.loggedIn === true && auth.guest !== true;
}
function renderPrivateWidgetLocked(element, message = '访客模式仅支持公开数据；登录后查看私有数据。') {
  if (element) element.innerHTML = `<div class="empty-tip">${safeNewsText(message)}</div>`;
}
async function loadPaperDriftStatus() {
  const host = document.getElementById('paper-drift-status');
  if (!host || window.mm_isGuest || !window.mm_isLoggedIn) return;
  const market = activeMarketScope;
  if (!['stocks', 'options', 'crypto', 'prediction'].includes(market)) {
    host.textContent = '请选择股票、期权、虚拟币或预测市场查看对应策略偏差。';
    return;
  }
  host.textContent = '正在核对明确关联的模拟成交与回测记录…';
  try {
    const response = await fetch('/api/research/drift?market=' + encodeURIComponent(market));
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error(body.reason || '策略偏差数据不可用');
    if (market !== activeMarketScope) return;
    const gates = Array.isArray(body.data?.gates) ? body.data.gates : [];
    window.mm_driftGates = gates;
    const results = Array.isArray(body.data?.results) ? body.data.results : [];
    const coverage = body.data?.coverage || {};
    const history = Array.isArray(body.data?.history) ? body.data.history : [];
    const historyHtml = history.length ? `<details style="margin-top:7px;"><summary>按策略版本查看最近复核记录（${history.length} 条）</summary>${history.slice(0, 10).map(item => `<div style="padding:5px 0;border-top:1px solid var(--border);">${safeNewsText(item.strategyId)}@${safeNewsText(item.strategyVersion)} · ${safeNewsText(item.result?.status)} · ${safeNewsText(item.result?.evaluatedAt)} · ${Number(item.result?.pairedCount || 0)} 笔 · ${safeNewsText(item.result?.reason || '')}</div>`).join('')}</details>` : '<div style="margin-top:5px;color:var(--text-secondary);">尚无策略版本复核历史。</div>';
    host.innerHTML = `<div>配对覆盖：已平仓 ${Number(coverage.closedOrders || 0)} 笔，明确关联 ${Number(coverage.explicitlyLinked || 0)} 笔，有效新鲜样本 ${Number(coverage.freshPairs || 0)} 笔，过期/不可用 ${Number(coverage.stalePairs || 0)} 笔，未匹配 ${Number(coverage.rejectedPairs || 0)} 笔。</div>` +
      `<div style="margin-top:5px;">${results.length ? results.map(item => `${safeNewsText(item.strategyId)}@${safeNewsText(item.strategyVersion)}：最近30天有效配对 ${Number(item.result?.pairedCount || 0)} 笔，${safeNewsText(item.result?.reason || '暂无有效判断')}`).join('<br>') : safeNewsText(body.reason || '暂无有效配对')}。旧订单未关联实验时不参与判断。</div>` +
      `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:7px;"><button class="tab" type="button" onclick="evaluatePaperDriftNow(this)">立即复核策略版本</button><span style="font-size:10px;color:var(--text-secondary);">每日定时复核 · 不足20笔或快照过期不会暂停</span></div>` +
      historyHtml + gates.filter(item => item.paused).map(item => `<div style="margin-top:8px;">${safeNewsText(item.strategyId)}@${safeNewsText(item.strategyVersion)}：仅策略信号提醒已暂停；价格、风险和来源故障提醒继续运行。<button class="tab" type="button" data-drift-index="${gates.indexOf(item)}" onclick="resumePaperDriftGate(this)">人工确认恢复</button></div>`).join('');
  } catch (error) {
    if (market === activeMarketScope) host.textContent = error.message || '策略偏差读取失败';
  }
}
async function evaluatePaperDriftNow(button) {
  if (window.mm_isLoggedIn !== true || window.mm_isGuest) return showToast('管理员登录后可复核策略偏差', 'error');
  if (button) button.disabled = true;
  try {
    const response = await fetch('/api/research/drift/evaluate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error(body.reason || '策略偏差复核失败');
    showToast(body.reason || `已复核 ${body.data.strategies} 个策略版本`, 'success');
    await loadPaperDriftStatus();
  } catch (error) { showToast(error.message || '策略偏差复核失败', 'error'); }
  finally { if (button) button.disabled = false; }
}
async function resumePaperDriftGate(button) {
  const gate = (window.mm_driftGates || [])[Number(button?.dataset?.driftIndex)];
  if (!gate || gate.market !== activeMarketScope || !gate.paused) return;
  if (!window.confirm(`恢复 ${gate.strategyId}@${gate.strategyVersion} 的策略信号提醒？模拟持仓不会改变。`)) return;
  const response = await fetch('/api/research/drift/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: gate.market, strategyId: gate.strategyId, strategyVersion: gate.strategyVersion }) });
  const body = await response.json();
  showToast(body.reason || (response.ok ? '已恢复' : '恢复失败'), response.ok ? 'success' : 'error');
  await loadPaperDriftStatus();
}
async function loadScopedPaperPortfolio() {
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  const token = marketScopeRequestToken();
  const statsEl = document.getElementById('paper-stats');
  const positionsEl = document.getElementById('paper-positions');
  const tradesEl = document.getElementById('paper-trades');
  const riskEl = document.getElementById('paper-risk-metrics');
  const curveEl = document.getElementById('paper-equity-chart');
  const monteCarloEl = document.getElementById('paper-monte-carlo');
  const adminEl = document.querySelector('#paper-tab .guest-admin-only');
  if (monteCarloEl) monteCarloEl.hidden = true;
  if (adminEl) adminEl.hidden = true;
  if (!canReadPrivate) {
    [statsEl, positionsEl, tradesEl, riskEl, curveEl].forEach(element => renderPrivateWidgetLocked(element));
    return;
  }
  void loadPaperDriftStatus();
  try {
    const [perfRes, posRes, ledgerRes] = await Promise.all([
      fetch(scopedUrl('/api/paper/performance')),
      fetch(scopedUrl('/api/paper/positions')),
      fetch(scopedUrl('/api/paper/ledger')),
    ]);
    const perf = await perfRes.json();
    const positions = await posRes.json();
    const ledger = await ledgerRes.json();
    if (!isCurrentMarketScopeToken(token)) return;
    const p = perf.data || {};
    const rows = Array.isArray(positions.data) ? positions.data : [];
    const orders = Array.isArray(ledger.data?.orders) ? ledger.data.orders : [];
    const pnl = Number(p.totalPnl || 0);
    const scopeLabel = ({ stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场' }[activeMarketScope] || '当前市场');
    statsEl.innerHTML = [['范围', scopeLabel], ['权益', `$${Number(p.equity || 0).toFixed(2)}`], ['总盈亏', `${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`], ['现金', `$${Number(p.cash || 0).toFixed(2)}`], ['胜率', `${(Number(p.winRate || 0) * 100).toFixed(0)}%`], ['交易数', Number(p.totalTrades || orders.length)]]
      .map(([label, value]) => `<div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;"><div style="font-size:11px;color:var(--text-secondary);">${label}</div><div style="font-size:18px;font-weight:700;color:${label === '总盈亏' ? (pnl >= 0 ? 'var(--green)' : 'var(--red)') : 'inherit'};">${value}</div></div>`).join('');
    riskEl.innerHTML = `<div class="empty-tip">当前仅展示${scopeLabel}的统一纸面账本：持仓 ${rows.length} 个 · 已实现盈亏 $${Number(p.realizedPnl || 0).toFixed(2)} · 最大回撤 ${Number(p.maxDrawdownPct || 0).toFixed(2)}%</div>`;
    curveEl.innerHTML = '<div class="empty-tip">当前市场范围已隔离；该范围的权益曲线将在形成更多统一账本快照后展示。</div>';
    positionsEl.innerHTML = rows.length ? rows.map(pos => `<div style="background:var(--bg-card);border-radius:12px;padding:14px;margin-bottom:8px;box-shadow:var(--shadow);display:flex;justify-content:space-between;align-items:center;"><div><div style="font-weight:600;font-size:13px;">${safeNewsText(pos.title || pos.instrumentId)}</div><div style="font-size:12px;color:var(--text-secondary);">${safeNewsText(pos.instrumentId)} · ${Number(pos.quantity || 0)} × ${Number(pos.currentPrice || pos.averageEntryPrice || 0).toFixed(4)}</div></div></div>`).join('') : '<div class="empty-tip">当前市场暂无统一纸面持仓</div>';
    tradesEl.innerHTML = orders.length ? orders.slice(0, 30).map(order => {
      const linked = order.strategyVersion && order.experimentId && order.signalId && order.dataSnapshotId;
      const identity = /^(stock|option|crypto|prediction):[^:]+:.+$/i.test(String(order.instrumentId || '')) ? '' : ' · 标的身份待确认';
      return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;"><span>${safeNewsText(order.side)} · ${safeNewsText(order.title || order.instrumentId)}<small style="display:block;color:var(--text-secondary);">${linked ? '已关联实验与信号' : '未关联实验/信号'}${identity}</small></span><span style="color:var(--text-secondary);">${Number(order.price || 0).toFixed(4)} × ${Number(order.quantity || 0)}</span></div>`;
    }).join('') : '<div class="empty-tip">当前市场暂无统一纸面交易</div>';
  } catch (error) {
    if (isCurrentMarketScopeToken(token)) statsEl.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message || '统一纸面账本加载失败')}</div>`;
  }
}
async function loadPaperPortfolio() {
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  if (!canReadPrivate) {
    ['paper-stats', 'paper-positions', 'paper-trades', 'paper-risk-metrics', 'paper-equity-chart'].forEach(id => renderPrivateWidgetLocked(document.getElementById(id)));
    const monteCarloEl = document.getElementById('paper-monte-carlo');
    const adminEl = document.querySelector('#paper-tab .guest-admin-only');
    if (monteCarloEl) monteCarloEl.hidden = true;
    if (adminEl) adminEl.hidden = true;
    return;
  }
  void loadPaperDriftStatus();
  if (!['overview', 'prediction'].includes(activeMarketScope)) return loadScopedPaperPortfolio();
  const monteCarloEl = document.getElementById('paper-monte-carlo');
  const adminEl = document.querySelector('#paper-tab .guest-admin-only');
  if (monteCarloEl) monteCarloEl.hidden = false;
  if (adminEl) adminEl.hidden = false;
  try {
    const res = await fetch('/api/paper/portfolio');
    const { data: p } = await res.json();
    const statsEl = document.getElementById('paper-stats');
    const pnlColor = p.totalPnl >= 0 ? 'var(--green)' : 'var(--red)';
    const pnlSign = p.totalPnl >= 0 ? '+' : '';
    statsEl.innerHTML = `
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">净值</div>
            <div style="font-size:18px;font-weight:700;">$${p.equity.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">总盈亏</div>
            <div style="font-size:18px;font-weight:700;color:${pnlColor};">${pnlSign}$${p.totalPnl.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">胜率</div>
            <div style="font-size:18px;font-weight:700;">${(p.winRate * 100).toFixed(0)}%</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">现金</div>
            <div style="font-size:18px;font-weight:700;">$${p.cashBalance.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">最大回撤</div>
            <div style="font-size:18px;font-weight:700;color:var(--red);">${p.maxDrawdownPct.toFixed(1)}%</div>
          </div>
        `;
    // Risk metrics
    try {
      const riskRes = await fetch('/api/paper/risk-metrics');
      const { data: rm } = await riskRes.json();
      const riskEl = document.getElementById('paper-risk-metrics');
      if (rm && rm.totalTrades > 0) {
        const pfText = rm.profitFactor >= 99 ? '99+' : rm.profitFactor.toFixed(2);
        const poText = rm.payoffRatio >= 99 ? '99+' : rm.payoffRatio.toFixed(2);
        riskEl.innerHTML = `
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">夏普比率</div>
            <div style="font-size:18px;font-weight:700;color:${rm.sharpeRatio >= 1 ? 'var(--green)' : rm.sharpeRatio >= 0 ? 'var(--yellow)' : 'var(--red)'};">${rm.sharpeRatio.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">盈亏比</div>
            <div style="font-size:18px;font-weight:700;">${pfText}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">期望收益/笔</div>
            <div style="font-size:18px;font-weight:700;color:${rm.expectancyUsd >= 0 ? 'var(--green)' : 'var(--red)'};">${rm.expectancyUsd >= 0 ? '+' : ''}$${rm.expectancyUsd.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">VaR 95%</div>
            <div style="font-size:18px;font-weight:700;color:var(--red);">$${rm.var95Usd.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">平均盈利</div>
            <div style="font-size:18px;font-weight:700;color:var(--green);">+$${rm.avgWinUsd.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">平均亏损</div>
            <div style="font-size:18px;font-weight:700;color:var(--red);">-$${rm.avgLossUsd.toFixed(2)}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">赔率比</div>
            <div style="font-size:18px;font-weight:700;">${poText}</div>
          </div>
          <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
            <div style="font-size:11px;color:var(--text-secondary);">最佳/最差</div>
            <div style="font-size:13px;font-weight:600;"><span style="color:var(--green);">+$${rm.bestTradeUsd.toFixed(2)}</span> / <span style="color:var(--red);">${rm.worstTradeUsd.toFixed(2)}</span></div>
          </div>`;
      } else {
        riskEl.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;padding:10px;">暂无已平仓交易数据</div>';
      }
    } catch (e) { console.error('Risk metrics error:', e); }
    // Equity curve chart
    try {
      const eqEl = document.getElementById('paper-equity-chart');
      const eqRes = await fetch('/api/paper/risk-metrics');
      const eqPayload = await eqRes.json();
      const curve = (eqPayload.data && eqPayload.data.equityCurve) ? eqPayload.data.equityCurve : [];
      if (curve.length >= 2) {
        const W = 720, H = 200, PAD_L = 52, PAD_R = 16, PAD_T = 14, PAD_B = 26;
        const eqs = curve.map((c) => c.equity);
        let lo = Math.min(...eqs), hi = Math.max(...eqs);
        const pad = (hi - lo) * 0.08 || 1;
        lo -= pad; hi += pad;
        const xAt = (i) => PAD_L + (i / (curve.length - 1)) * (W - PAD_L - PAD_R);
        const yAt = (v) => PAD_T + (1 - (v - lo) / (hi - lo)) * (H - PAD_T - PAD_B);
        const pts = curve.map((c, i) => `${xAt(i).toFixed(1)},${yAt(c.equity).toFixed(1)}`).join(' ');
        const up = curve[curve.length - 1].equity >= curve[0].equity;
        const lineColor = up ? 'var(--green)' : 'var(--red)';
        const gradId = 'eqGrad' + Date.now();
        const areaPts = `${PAD_L},${(H - PAD_B)} ${pts} ${(W - PAD_R)},${H - PAD_B}`;
        // Y-axis gridlines: 4 ticks
        let gridLines = '';
        for (let g = 0; g <= 4; g++) {
          const v = lo + ((hi - lo) * g) / 4;
          const y = yAt(v).toFixed(1);
          gridLines += `<line x1="${PAD_L}" y1="${y}" x2="${W - PAD_R}" y2="${y}" stroke="var(--border)" stroke-width="0.6" stroke-dasharray="3,3"/><text x="${PAD_L - 6}" y="${parseFloat(y) + 3.5}" text-anchor="end" font-size="9.5" fill="var(--text-secondary)">$${v.toFixed(v >= 1000 ? 0 : 2)}</text>`;
        }
        // Mark max & min points
        const maxEq = Math.max(...eqs), minEq = Math.min(...eqs);
        const maxI = eqs.indexOf(maxEq), minI = eqs.indexOf(minEq);
        eqEl.innerHTML = `
          <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" preserveAspectRatio="xMidYMid meet">
            <defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${up ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.20)'}"/>
              <stop offset="100%" stop-color="rgba(128,128,128,0.02)"/>
            </linearGradient></defs>
            ${gridLines}
            <polygon points="${areaPts}" fill="url(#${gradId})"/>
            <polyline points="${pts}" fill="none" stroke="${lineColor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
            <circle cx="${xAt(maxI)}" cy="${yAt(maxEq)}" r="3.5" fill="var(--green)" stroke="var(--bg-card)" stroke-width="1.5"/>
            <text x="${Math.min(xAt(maxI) + 7, W - 60)}" y="${yAt(maxEq) - 6}" font-size="9.5" fill="var(--green)" font-weight="600">峰值 $${maxEq.toFixed(2)}</text>
            <circle cx="${xAt(minI)}" cy="${yAt(minEq)}" r="3.5" fill="var(--red)" stroke="var(--bg-card)" stroke-width="1.5"/>
            <text x="${Math.min(xAt(minI) + 7, W - 70)}" y="${yAt(minEq) + 13}" font-size="9.5" fill="var(--red)" font-weight="600">谷值 $${minEq.toFixed(2)}</text>
          </svg>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary);margin-top:6px;">
            <span>起始 $${curve[0].equity.toFixed(2)}</span>
            <span style="color:${up ? 'var(--green)' : 'var(--red)'};font-weight:700;">最新 $${curve[curve.length-1].equity.toFixed(2)}（${up ? '+' : ''}${(((curve[curve.length-1].equity / curve[0].equity) - 1) * 100).toFixed(2)}%）</span>
          </div>`;
      } else if (curve.length === 1) {
        eqEl.innerHTML = `<div style="color:var(--text-secondary);font-size:12px;">仅 1 个数据点：$${curve[0].equity.toFixed(2)}，完成一笔平仓后开始绘制曲线。</div>`;
      } else {
        eqEl.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;padding:10px;">暂无已平仓交易数据</div>';
      }
    } catch (e) { console.error('Equity curve error:', e); }
    // Monte Carlo block (button rendered in HTML, result on demand)
    // Open positions
    const posEl = document.getElementById('paper-positions');
    if (p.positions.filter((x) => x.status === 'OPEN').length === 0) {
      posEl.innerHTML = "<div style=\"color:var(--text-secondary);font-size:13px;padding:10px;\">\u6682\u65E0\u6301\u4ED3</div>";
    } else {
      posEl.innerHTML = p.positions.filter((x) => x.status === 'OPEN').map((pos) => `
            <div style="background:var(--bg-card);border-radius:12px;padding:14px;margin-bottom:8px;box-shadow:var(--shadow);display:flex;justify-content:space-between;align-items:center;">
              <div>
                <div style="font-weight:600;font-size:13px;">${pos.outcomeName} — ${pos.marketTitle.substring(0, 35)}</div>
                <div style="font-size:12px;color:var(--text-secondary);">开仓价： ${pos.entryPrice.toFixed(4)} × ${pos.quantity} 份 | $${(pos.entryPrice * pos.quantity).toFixed(2)}</div>
              </div>
              <button onclick="closePaperPosition('${pos.id}', ${pos.entryPrice})" style="background:var(--red-light);color:var(--red);border:none;padding:6px 14px;border-radius:20px;font-size:12px;cursor:pointer;">平仓</button>
            </div>`).join('');
    }
    // Recent trades
    // Unified Performance (Admin only)
    try {
      if (privateDashboardSessionReady({ loggedIn: window.mm_isLoggedIn === true, guest: window.mm_isGuest === true })) {
        const [perfRes, posRes] = await Promise.all([
          fetch('/api/paper/performance'),
          fetch('/api/paper/positions')
        ]);
        if (perfRes.ok && posRes.ok) {
          const perfData = await perfRes.json();
          const posData = await posRes.json();
          if (perfData.success && posData.success) {
            const p = perfData.data;
            const positions = posData.data || [];
            const statsEl = document.getElementById('admin-paper-unified-stats');
            const pnlColor = p.totalPnl >= 0 ? 'var(--green)' : 'var(--red)';
            const pnlSign = p.totalPnl >= 0 ? '+' : '';
            statsEl.innerHTML = `
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">统一总权益</div>
                <div style="font-size:18px;font-weight:700;">$${p.equity.toFixed(2)}</div>
              </div>
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">可用现金</div>
                <div style="font-size:18px;font-weight:700;">$${Number(p.cash ?? 0).toFixed(2)}</div>
              </div>
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">总盈亏</div>
                <div style="font-size:18px;font-weight:700;color:${pnlColor};">${pnlSign}$${p.totalPnl.toFixed(2)}</div>
              </div>
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">持仓数</div>
                <div style="font-size:18px;font-weight:700;">${positions.length}</div>
              </div>
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">总交易笔数</div>
                <div style="font-size:18px;font-weight:700;">${p.totalTrades || 0}</div>
              </div>
              <div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;">
                <div style="font-size:11px;color:var(--text-secondary);">综合胜率</div>
                <div style="font-size:18px;font-weight:700;">${((p.winRate || 0) * 100).toFixed(0)}%</div>
              </div>
              ${Object.entries(p.marketExposure || {}).map(([market, value]) => `<div style="background:var(--bg-card);padding:14px;border-radius:12px;box-shadow:var(--shadow);text-align:center;"><div style="font-size:11px;color:var(--text-secondary);">${({ stock: '股票', crypto: '加密', prediction: '预测市场' }[market] || market)}敞口</div><div style="font-size:18px;font-weight:700;">$${Number(value || 0).toFixed(2)}</div></div>`).join('')}
            `;
            const catsEl = document.getElementById('admin-paper-unified-categories');
            catsEl.innerHTML = '';
            const typeLabels = { 'stock': '股票', 'crypto': '加密', 'prediction': '预测市场' };
            const typeColors = { 'stock': 'var(--purple)', 'crypto': 'var(--yellow)', 'prediction': 'var(--green)' };
            // Group positions by type
            const byType = {};
            positions.forEach(pos => {
              byType[pos.instrumentType] = (byType[pos.instrumentType] || 0) + 1;
            });
            for (const [t, count] of Object.entries(byType)) {
              catsEl.innerHTML += `<div style="background:var(--bg-card);padding:6px 12px;border-radius:20px;font-size:12px;border:1px solid ${typeColors[t]||'var(--border)'}">
                ${typeLabels[t] || t}: <strong>${count}</strong>
              </div>`;
            }
            if (Object.keys(byType).length === 0) {
              catsEl.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;">无持仓</div>';
            }
          }
        }
      }
    } catch (e) {
      console.error('Unified paper stats error:', e);
    }
    const tradesRes = await fetch('/api/paper/trades');
    const { data: trades } = await tradesRes.json();
    const tradesEl = document.getElementById('paper-trades');
    if (!trades || trades.length === 0) {
      tradesEl.innerHTML = "<div style=\"color:var(--text-secondary);font-size:13px;padding:10px;\">\u6682\u65E0\u4EA4\u6613</div>";
    } else {
      tradesEl.innerHTML = trades.map((t) => {
        const isBuy = t.action === 'BUY';
        return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;">
              <span>${isBuy ? '🟢' : '🔴'} ${translateAction(t.action)} ${t.outcomeName}</span>
              <span style="color:var(--text-secondary);">${t.reason}</span>
              <span style="color:var(--text-secondary);">${new Date(t.timestamp).toLocaleTimeString()}</span>
            </div>`;
      }).join('');
    }
  } catch (e) {console.error("\u6A21\u62DF\u76D8\u9519\u8BEF\uFF1A", e);}
}
async function resetPaperPortfolio() {
  if (!confirm("\u786E\u8BA4\u628A\u6A21\u62DF\u8D26\u6237\u91CD\u7F6E\u4E3A $1000 \u5417\uFF1F")) return;
  await fetch('/api/paper/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ startingBalance: 1000 }) });
  loadPaperPortfolio();
}
async function closePaperPosition(positionId, currentPrice) {
  const exitPriceStr = prompt('平仓价格：', currentPrice.toFixed(4));
  if (!exitPriceStr) return;
  const res = await fetch('/api/paper/close', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ positionId, exitPrice: parseFloat(exitPriceStr) }) });
  const data = await res.json();
  alert(data.message);
  loadPaperPortfolio();
}
// --- Backtest ---
function backtestScopeLabel(scope = activeMarketScope) {
  return ({ overview: '总体市场', stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场', watchlist: '自选' })[scope] || '当前市场';
}
function backtestInstrumentInput() {
  return document.getElementById('bt-market-id')?.value.trim() || '';
}
function renderBacktestError(target, message, reason = '') {
  if (!target) return;
  target.innerHTML = `<div class="backtest-error-state"><strong>${safeNewsText(message)}</strong>${reason ? `<br><small>${safeNewsText(reason)}</small>` : ''}</div>`;
}
function updateBacktestScopeNote() {
  const note = document.getElementById('backtest-scope-note');
  const input = document.getElementById('bt-market-id');
  if (!note) return;
  const label = backtestScopeLabel();
  note.textContent = `${label}回测仅使用${label}真实历史数据；数据源不可用时会明确提示，不会替换为其他市场数据。`;
  if (input) input.placeholder = activeMarketScope === 'stocks' ? '如 AAPL' : activeMarketScope === 'crypto' ? '如 BTCUSDT' : activeMarketScope === 'prediction' ? '市场 ID（可选）' : '先选择当前市场标的';
}
let lastBacktestResult = null;
const BACKTEST_CANDIDATE_KEY = 'mm-backtest-candidates-v1';
let backtestCandidateFreshnessRevision = 0;
function normalizeBacktestCandidate(item) {
  if (item.source !== 'screener') return item;
  const normalized = { ...item, resultStatus: 'not-run', strategyLabel: '筛选观察' };
  for (const key of ['strategy', 'returnPct', 'winRatePct', 'maxDrawdownPct', 'totalTrades', 'dataSnapshotHash', 'strategyVersion']) delete normalized[key];
  return normalized;
}
function readBacktestCandidates() {
  try {
    const value = JSON.parse(localStorage.getItem(BACKTEST_CANDIDATE_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    const candidates = value.filter(item => item && typeof item === 'object');
    const normalized = candidates.map(normalizeBacktestCandidate);
    if (JSON.stringify(normalized) !== JSON.stringify(candidates)) {
      try { localStorage.setItem(BACKTEST_CANDIDATE_KEY, JSON.stringify(normalized.slice(0, 30))); } catch {}
    }
    return normalized;
  } catch { return []; }
}
function writeBacktestCandidates(items) {
  try { localStorage.setItem(BACKTEST_CANDIDATE_KEY, JSON.stringify(items.map(normalizeBacktestCandidate).slice(0, 30))); } catch {}
}
function hasCandidateMetric(value) { return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)); }
function renderBacktestCandidates() {
  const host = document.getElementById('backtest-candidates');
  if (!host) return;
  const rows = readBacktestCandidates().filter(item => item.scope === activeMarketScope);
  host.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;"><strong>📌 ${backtestScopeLabel()}候选库</strong><span style="font-size:11px;color:var(--text-secondary);">仅本浏览器保存，不跨市场混用</span></div>` + (rows.length
    ? rows.map((item, index) => {
      const notRun = item.source === 'screener' || item.resultStatus === 'not-run';
      const hasPerformance = !notRun && hasCandidateMetric(item.returnPct) && hasCandidateMetric(item.winRatePct);
      const performance = notRun ? '尚未回测 · 暂无绩效数据'
        : hasPerformance ? `收益 ${Number(item.returnPct).toFixed(2)}% · 胜率 ${Number(item.winRatePct).toFixed(0)}%`
          : '绩效字段缺失 · 无法验证';
      const freshness = notRun ? '尚未回测；没有数据快照可核验' : '等待时效核验…';
      return `<div class="backtest-meta" style="justify-content:space-between;align-items:center;border-bottom:1px solid var(--border);padding:8px 0;margin:0;flex-wrap:wrap;"><span><strong>${marketResearchEscape(item.instrument || '全市场')}</strong> · ${marketResearchEscape(item.strategyLabel || item.strategy || '候选观察')} · ${performance}<small data-candidate-freshness="${index}" style="display:block;color:var(--text-secondary);margin-top:4px;">${freshness}</small></span><span style="display:flex;gap:5px;flex-wrap:wrap;"><button type="button" class="tab" style="padding:4px 7px;font-size:11px;" onclick="loadBacktestCandidate(${index})">载入</button><button type="button" class="tab" style="padding:4px 7px;font-size:11px;" onclick="rerunBacktestCandidate(${index})">人工复跑</button><button type="button" class="tab" style="padding:4px 7px;font-size:11px;" onclick="openCandidateMonitor(${index})">🔔 提醒</button></span></div>`;
    }).join('')
    : '<div style="font-size:12px;color:var(--text-secondary);">当前市场还没有保存的回测候选。运行一组有交易记录的回测后即可保存。</div>');
  refreshBacktestCandidateFreshness(rows);
}
async function refreshBacktestCandidateFreshness(rows) {
  const revision = ++backtestCandidateFreshnessRevision;
  if (window.mm_isLoggedIn !== true || window.mm_isGuest === true) {
    rows.forEach((item, index) => {
      const el = document.querySelector(`[data-candidate-freshness="${index}"]`);
      if (!el) return;
      el.textContent = item.source === 'screener' || item.resultStatus === 'not-run'
        ? '尚未回测；没有数据快照可核验'
        : '登录主人账号后可检查数据修订与策略版本';
    });
    return;
  }
  await Promise.all(rows.map(async (item, index) => {
    const el = document.querySelector(`[data-candidate-freshness="${index}"]`);
    if (!el) return;
    if (item.source === 'screener' || item.resultStatus === 'not-run') {
      el.textContent = '尚未回测；没有数据快照可核验';
      el.dataset.status = 'not-run';
      return;
    }
    if (!item.savedAt) { el.textContent = '保存时间缺失，无法核验'; return; }
    const query = new URLSearchParams({ market: item.scope, instrument: item.instrument || '', since: item.savedAt, timeframe: item.timeframe || '1d' });
    if (item.dataSnapshotHash) query.set('snapshotHash', item.dataSnapshotHash);
    if (item.strategy) query.set('strategyId', item.strategy);
    if (item.strategyVersion) query.set('strategyVersion', item.strategyVersion);
    try {
      const response = await fetch(scopedUrl(`/api/research/freshness?${query.toString()}`), { cache: 'no-store' });
      const payload = await response.json();
      if (revision !== backtestCandidateFreshnessRevision) return;
      if (!response.ok || !payload.success) throw new Error(payload.error || '时效核验失败');
      el.textContent = payload.data.status === 'stale'
        ? `已过期：${payload.data.findings.map(finding => finding.detail).join('；')}。可人工复跑。`
        : payload.data.status === 'current' ? '固定数据快照未发现后续修订。' : `无法验证：${payload.data.reason}`;
      el.dataset.status = payload.data.status;
    } catch (error) { if (revision === backtestCandidateFreshnessRevision) el.textContent = `时效核验不可用：${error?.message || '请求失败'}`; }
  }));
}
window.toggleBacktestCandidates = function() {
  const host = document.getElementById('backtest-candidates');
  if (!host) return;
  host.style.display = host.style.display === 'none' ? 'block' : 'none';
  if (host.style.display === 'block') renderBacktestCandidates();
};
window.saveBacktestCandidate = function() {
  if (!lastBacktestResult || lastBacktestResult.scope !== activeMarketScope) {
    if (typeof window.showToast === 'function') window.showToast('请先运行当前市场的有效回测', 'error');
    return;
  }
  const item = { ...lastBacktestResult, resultStatus: 'completed', savedAt: new Date().toISOString() };
  const existing = readBacktestCandidates().filter(candidate => !(candidate.scope === item.scope && candidate.instrument === item.instrument && candidate.strategy === item.strategy));
  writeBacktestCandidates([item, ...existing]);
  renderBacktestCandidates();
  const host = document.getElementById('backtest-candidates');
  if (host) host.style.display = 'block';
  if (typeof window.showToast === 'function') window.showToast('已保存为当前市场候选', 'success');
};
window.loadBacktestCandidate = function(index) {
  const rows = readBacktestCandidates().filter(item => item.scope === activeMarketScope);
  const item = rows[Number(index)];
  if (!item) return;
  const input = document.getElementById('bt-market-id');
  const strategy = document.getElementById('bt-strategy');
  const lookback = document.getElementById('bt-lookback');
  const threshold = document.getElementById('bt-threshold');
  const holding = document.getElementById('bt-holding');
  if (input) input.value = item.instrument || '';
  if (strategy && item.strategy) strategy.value = item.strategy;
  if (lookback) lookback.value = item.lookback || 10;
  if (threshold) threshold.value = item.threshold || 0.03;
  if (holding) holding.value = item.holding || 5;
  if (typeof window.showToast === 'function') window.showToast('候选参数已载入，可重新回测', 'info');
};
window.rerunBacktestCandidate = async function(index) {
  window.loadBacktestCandidate(index);
  await runBacktest();
};
window.openCandidateMonitor = function(index) {
  const rows = readBacktestCandidates().filter(item => item.scope === activeMarketScope);
  const item = rows[Number(index)];
  if (!item) return;
  const input = document.getElementById('bt-market-id');
  if (input) input.value = item.instrument || '';
  showTab('alerts');
  if (typeof window.showToast === 'function') window.showToast(`已带入 ${item.instrument || '当前市场'}，请在提醒页设置监控规则`, 'info');
};
async function preflightAssetBacktest(market, instrument, lookback, holding) {
  const host = document.getElementById('backtest-data-preflight');
  const query = new URLSearchParams({ instrumentId: instrument, lookback: String(lookback), holding: String(holding) });
  if (host) host.innerHTML = '<div class="backtest-loading-skeleton" style="padding:8px 10px;">正在核验所选市场的真实K线覆盖…</div>';
  try {
    const response = await fetch(scopedUrl(`/api/backtest/preflight?${query.toString()}`), { cache: 'no-store' });
    const payload = await response.json();
    const range = payload.dataRange ? `${String(payload.dataRange.from).slice(0, 10)} 至 ${String(payload.dataRange.to).slice(0, 10)}` : '无可用日期范围';
    const source = payload.source || '来源不可用';
    const reason = payload.reason || '';
    if (host) {
      const ready = response.ok && payload.success === true && payload.dataStatus === 'ready';
      host.innerHTML = `<div style="padding:9px 11px;border:1px solid ${ready ? 'var(--border)' : 'var(--red)'};border-radius:9px;background:var(--bg-card);font-size:11px;line-height:1.5;"><strong>${ready ? '数据预检通过' : '数据预检未通过'}</strong> · ${marketResearchEscape(market)} / ${marketResearchEscape(instrument)} · ${Number(payload.availableBars || 0)} / ${Number(payload.requiredBars || 0)} 根 · ${marketResearchEscape(range)} · ${marketResearchEscape(source)}<br><span style="color:var(--text-secondary);">${marketResearchEscape(reason || payload.calendarNote || '')} ${marketResearchEscape(payload.calendarNote || '')}</span></div>`;
    }
    return response.ok && payload.success === true && payload.dataStatus === 'ready';
  } catch (error) {
    if (host) host.innerHTML = `<div class="backtest-error-state"><strong>数据预检请求失败</strong><br><small>${marketResearchEscape(error?.message || '网络请求失败')}</small></div>`;
    return false;
  }
}
async function runBacktest() {
  const strategy = document.getElementById('bt-strategy').value;
  const marketId = backtestInstrumentInput();
  const lookback = document.getElementById('bt-lookback').value;
  const threshold = document.getElementById('bt-threshold').value;
  const holding = document.getElementById('bt-holding').value;
  const resultsEl = document.getElementById('backtest-results');
  updateBacktestScopeNote();
  if (activeMarketScope === 'options') {
    renderBacktestError(resultsEl, '期权历史数据暂不可用', '真实历史期权链、隐含波动率和 Greeks 数据源尚未覆盖');
    return;
  }
  if (['stocks', 'crypto'].includes(activeMarketScope) && !marketId) {
    renderBacktestError(resultsEl, `请输入${backtestScopeLabel()}回测标的`, activeMarketScope === 'stocks' ? '例如 AAPL' : '例如 BTCUSDT');
    return;
  }
  resultsEl.innerHTML = "<div class=\"backtest-loading-skeleton\" style=\"text-align:center;padding:20px;\">\u23F3 \u6B63\u5728\u8FD0\u884C\u56DE\u6D4B...</div>";
  if (['stocks', 'crypto'].includes(activeMarketScope)) {
    const preflightReady = await preflightAssetBacktest(activeMarketScope, marketId, lookback, holding);
    if (!preflightReady) { resultsEl.innerHTML = ''; return; }
  }
  try {
    const marketQuery = marketId ? `&marketId=${encodeURIComponent(marketId)}` : '';
    const res = await fetch(scopedUrl(`/api/backtest?strategy=${encodeURIComponent(strategy)}${marketQuery}&lookback=${lookback}&threshold=${threshold}&holding=${holding}`));
    const json = await res.json();
    if (!json.success) {
      renderBacktestError(resultsEl, json.error || '回测失败', json.reason || '数据源暂时不可用');
      return;
    }
    const r = json.data;
    if (!r || r.totalTrades === 0) {
      resultsEl.innerHTML = "<div style=\"padding:20px;text-align:center;color:var(--text-secondary);\">\u5386\u53F2\u6570\u636E\u8FD8\u4E0D\u8DB3\uFF0C\u65E0\u6CD5\u56DE\u6D4B\u3002<br><small>\u673A\u5668\u4EBA\u8FD0\u884C\u5E76\u8BB0\u5F55\u4EF7\u683C\u540E\u4F1A\u9010\u6B65\u79EF\u7D2F\u6570\u636E\u3002</small></div>";
      return;
    }
    lastBacktestResult = {
      scope: activeMarketScope,
      instrument: r.instrumentId || marketId || '',
      strategy,
      strategyLabel: strategy === 'meanReversion' ? '均值回归' : '动量',
      lookback: Number(lookback),
      threshold: Number(threshold),
      holding: Number(holding),
      timeframe: '1d',
      dataSnapshotHash: r.dataSnapshotHash || null,
      strategyVersion: r.strategyVersion || null,
      dataSource: r.dataSource || null,
      dataFrom: r.startTime ? new Date(r.startTime).toISOString() : null,
      dataTo: r.endTime ? new Date(r.endTime).toISOString() : null,
      returnPct: Number(r.totalReturnPct || 0),
      winRatePct: Number(r.winRate || 0) * 100,
      maxDrawdownPct: Number(r.maxDrawdownPct || 0),
      totalTrades: Number(r.totalTrades || 0),
    };
    const retColor = r.totalReturnPct >= 0 ? 'var(--green)' : 'var(--red)';
    const metrics = r.metrics || {};
    const assumptions = r.assumptions || {};
    const metricText = value => Number.isFinite(Number(value)) ? Number(value).toFixed(2) : '—';
    const isAsset = ['stocks', 'crypto'].includes(r.market);
    const tradeRows = r.trades.slice(-15).reverse().map((t) => {
      const direction = t.side === 'long' ? '做多' : translateAction(t.action);
      const id = t.instrumentId || `#${t.marketId}`;
      return `<tr><td>${marketResearchEscape(id)}</td><td>${direction}</td><td>${t.entryPrice}</td><td>${t.exitPrice}</td><td style="color:${t.pnlPct >= 0 ? 'var(--green)' : 'var(--red)'}">${t.pnlPct}%</td></tr>`;
    }).join('');
    resultsEl.innerHTML = `
          <div class="backtest-meta"><span>市场：${backtestScopeLabel(r.market || activeMarketScope)}</span><span>标的：${marketResearchEscape(r.instrumentId || '全部市场')}</span><span>数据源：${marketResearchEscape(r.dataSource || '预测市场历史记录')}</span><span>数据条数：${r.barCount || '—'}</span></div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-bottom:16px;">
            <div class="backtest-result-card">
              <div style="font-size:11px;color:var(--text-secondary);">总收益</div>
              <div style="font-size:20px;font-weight:700;color:${retColor};">${r.totalReturnPct}%</div>
            </div>
            <div class="backtest-result-card">
              <div style="font-size:11px;color:var(--text-secondary);">胜率</div>
              <div style="font-size:20px;font-weight:700;">${(r.winRate * 100).toFixed(0)}%</div>
            </div>
            <div class="backtest-result-card" title="Sharpe：日收益均值 / 日收益标准差 × √252；按本次回测资金曲线计算，不代表未来收益。">
              <div style="font-size:11px;color:var(--text-secondary);">夏普比率 · 252日年化</div>
              <div style="font-size:20px;font-weight:700;">${r.sharpeRatio}</div>
            </div>
            <div class="backtest-result-card">
              <div style="font-size:11px;color:var(--text-secondary);">最大回撤</div>
              <div style="font-size:20px;font-weight:700;color:var(--red);">${r.maxDrawdownPct}%</div>
            </div>
            <div class="backtest-result-card">
              <div style="font-size:11px;color:var(--text-secondary);">交易次数</div>
              <div style="font-size:20px;font-weight:700;">${r.totalTrades}</div>
            </div>
          </div>
          ${r.metrics ? `<div class="backtest-meta"><span>CAGR：${metricText(metrics.cagrPct)}%</span><span>Sortino：${metricText(metrics.sortinoRatio)}</span><span>盈亏比：${metricText(metrics.profitFactor)}</span><span>换手率：${metricText(metrics.turnoverPct)}%</span><span>费用影响：-${metricText(metrics.feesImpactPct)}%</span><span>滑点影响：-${metricText(metrics.slippageImpactPct)}%</span><span>基准差异：${metricText(metrics.benchmarkDiffPct)}%</span></div>` : ''}
          ${r.assumptions ? `<div class="backtest-meta"><span>交易时段：${marketResearchEscape(assumptions.session || '—')}</span><span>结算：${marketResearchEscape(assumptions.settlement || '—')}</span><span>仓位：${metricText(assumptions.positionPct)}%</span><span>费用：${metricText(assumptions.feesBps)} bps</span><span>滑点：${metricText(assumptions.slippageBps)} bps</span></div>` : ''}
          <details style="margin:8px 0 12px;font-size:11px;color:var(--text-secondary);"><summary style="cursor:pointer;">指标定义与本次输入口径</summary><div style="display:grid;gap:4px;padding:8px 4px;line-height:1.5;"><span>总收益 = (期末权益 / 初始资金 - 1) × 100%；净值已扣本次费用与滑点。</span><span>胜率 = 净盈利平仓笔数 / 全部平仓笔数；只是本段历史样本统计，不是未来命中概率。</span><span>Sharpe = 日收益均值 / 日收益标准差 × √252；仅在当前历史回测样本内年化。</span><span>最大回撤 = 权益曲线相对历史峰值的最大跌幅；Profit Factor = 盈利交易总额 / 亏损交易绝对额。</span><span>CAGR按实际数据首末时间折算；Sortino以负收益波动为风险分母；费用、滑点、交易周期与条数见上方实验参数。</span><span>样本：${Number(r.barCount || 0)} 根K线，${Number(r.totalTrades || 0)} 笔平仓，${marketResearchEscape(r.dataSource || '来源未记录')}，${r.startTime ? new Date(r.startTime).toISOString().slice(0, 10) : '起始时间未知'} 至 ${r.endTime ? new Date(r.endTime).toISOString().slice(0, 10) : '结束时间未知'}。</span></div></details>
          <div class="section-title">资金曲线</div>
          <canvas id="equity-chart" width="800" height="200" class="backtest-equity-chart"></canvas>
          <div class="section-title" style="margin-top:16px;">最近交易</div>
          <table class="data-table">
            <thead><tr><th>市场</th><th>方向</th><th>开仓</th><th>平仓</th><th>盈亏 %</th></tr></thead>
            <tbody>${tradeRows}</tbody>
          </table>`;
    // Draw equity curve
    drawEquityChart(r.equityCurve);
  } catch (e) {
    renderBacktestError(resultsEl, '回测失败', e?.message || '数据源暂时不可用');
  }
}
function drawEquityChart(curve) {
  const canvas = document.getElementById('equity-chart');
  if (!canvas || curve.length < 2) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const minE = Math.min(...curve.map((c) => c.equity));
  const maxE = Math.max(...curve.map((c) => c.equity));
  const range = maxE - minE || 1;
  ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--purple').trim() || '#7c3aed';
  ctx.lineWidth = 2;
  ctx.beginPath();
  curve.forEach((point, i) => {
    const x = i / (curve.length - 1) * (canvas.width - 40) + 20;
    const y = canvas.height - 30 - (point.equity - minE) / range * (canvas.height - 60);
    if (i === 0) ctx.moveTo(x, y);else
    ctx.lineTo(x, y);
  });
  ctx.stroke();
  // Labels
  ctx.fillStyle = '#6b6b80';
  ctx.font = '10px sans-serif';
  ctx.fillText('$' + maxE.toFixed(0), 5, 15);
  ctx.fillText('$' + minE.toFixed(0), 5, canvas.height - 20);
}
// --- News ---
const eventCalendarState = { loading: false, cache: null, cacheAt: 0, viewMode: 'list', monthOffset: 0 };
function setEventView(mode) {
  eventCalendarState.viewMode = mode;
  const isMonth = mode === 'month';
  document.getElementById('event-view-list-btn').classList.toggle('active', !isMonth);
  document.getElementById('event-view-month-btn').classList.toggle('active', isMonth);
  document.getElementById('event-month-nav').style.display = isMonth ? 'flex' : 'none';
  if (eventCalendarState.cache) renderEventCalendar(eventCalendarState.cache);
}
function shiftEventMonth(delta) {
  eventCalendarState.monthOffset += delta;
  if (eventCalendarState.cache) renderEventCalendar(eventCalendarState.cache);
}
function eventImpactColor(impact) {
  return { high: 'var(--red)', medium: 'orange', low: 'var(--green)', holiday: 'var(--text-secondary)' }[impact] || 'var(--text-secondary)';
}
function eventCategoryIcon(category) {
  return { earnings: '💼', 'central-bank': '🏦', macro: '📊' }[category] || '📅';
}
function beijingDayKey(value) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(value));
}
function beijingTime(value) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(value));
}
function eventCountdown(event) {
  if (event.phase === 'source_reported') return '来源已提供结果';
  const diff = Date.parse(event.scheduledAt ?? event.date) - Date.now();
  if (!Number.isFinite(diff)) return '计划时间未知';
  if (diff <= 0) return '计划时间已过 · 结果未确认';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return '接近计划时间';
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} 小时后`;
  return `${Math.floor(hours / 24)} 天后`;
}
function renderEventCalendar(data) {
  const listEl = document.getElementById('event-calendar-list');
  const summaryEl = document.getElementById('event-calendar-summary');
  const category = document.getElementById('event-category-filter')?.value || 'all';
  const impact = document.getElementById('event-impact-filter')?.value || 'all';
  const events = (data.events || []).filter(item =>
    (category === 'all' || item.category === category) &&
    (impact === 'all' || item.impact === impact));
  const highCount = events.filter(item => item.impact === 'high').length;
  const earningsCount = events.filter(item => item.category === 'earnings').length;
  const centralBankCount = events.filter(item => item.category === 'central-bank').length;
  if (eventCalendarState.viewMode === 'month') {
    summaryEl.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <span class="briefing-chip">${events.length} 个事件</span>
        <span class="briefing-chip">🔴 ${highCount} 高影响</span>
        <span class="briefing-chip">💼 ${earningsCount} 财报</span>
        <span class="briefing-chip">🏦 ${centralBankCount} 央行</span>
      </div>`;
    listEl.innerHTML = renderEventMonthGrid(events);
    return;
  }
  summaryEl.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      <span class="briefing-chip">${events.length} 个事件</span>
      <span class="briefing-chip">🔴 ${highCount} 高影响</span>
      <span class="briefing-chip">💼 ${earningsCount} 财报</span>
      <span class="briefing-chip">🏦 ${centralBankCount} 央行</span>
      ${(data.warnings || []).map(item => `<span class="briefing-chip">⚠️ ${safeNewsText(item)}</span>`).join('')}
    </div>`;
  if (!events.length) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);padding:14px 0;">当前筛选条件下暂无事件。</div>';
    return;
  }
  let html = '';
  let lastDay = '';
  for (const item of events) {
    const day = beijingDayKey(item.date);
    if (day !== lastDay) {
      if (lastDay) html += '</div></div>';
      html += `<div class="event-day"><div style="display:flex;justify-content:space-between;font-weight:800;margin-bottom:4px;">
        <span>🗓️ ${day}</span><small style="color:var(--text-secondary);">北京时间</small>
      </div><div>`;
      lastDay = day;
    }
    html += `
      <div class="event-item">
        <div style="font-weight:750;">${beijingTime(item.date)}<div><span class="event-impact" style="color:${eventImpactColor(item.impact)};"></span></div></div>
        <div style="min-width:0;">
          <div style="font-weight:650;">
            ${eventCategoryIcon(item.category)} ${safeNewsText(item.titleZh || item.title)}
            ${item.titleZh && item.titleZh.toLowerCase() !== String(item.title || '').toLowerCase() ? `<span class="event-original">原文：${safeNewsText(item.titleNote || item.title)}</span>` : ''}
          </div>
          <div style="font-size:11px;color:var(--text-secondary);margin-top:2px;">
            ${safeNewsText(item.detailZh || item.detail || item.categoryLabel)}
            ${item.detailZh && item.detailNote && item.detailZh !== item.detailNote ? `<span class="event-original">原文：${safeNewsText(item.detailNote)}</span>` : ''}
          </div>
          <div style="font-size:11px;color:var(--text-secondary);">
            ${item.forecast ? `预期 ${safeNewsText(item.forecast)} · ` : ''}${item.previous ? `前值 ${safeNewsText(item.previous)} · ` : ''}${item.phase === 'source_reported' ? `来源结果 ${safeNewsText(item.actual)}` : ''}
          </div>
        </div>
        <span class="briefing-chip">${eventCountdown(item)}</span>
      </div>`;
  }
  html += '</div></div>';
  listEl.innerHTML = html;
}
function renderEventMonthGrid(events) {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() + eventCalendarState.monthOffset, 1);
  const year = target.getFullYear();
  const month = target.getMonth();
  document.getElementById('event-month-label').textContent = `${year} 年 ${month + 1} 月`;
  const byDay = new Map();
  for (const item of events) {
    const d = new Date(item.date);
    if (d.getFullYear() === year && d.getMonth() === month) {
      const day = d.getDate();
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(item);
    }
  }
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Monday=0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];
  const headRow = weekdayNames.map(n => `<th style="padding:6px;font-size:10.5px;color:var(--text-secondary);font-weight:600;">${n}</th>`).join('');
  let cells = '';
  for (let i = 0; i < firstWeekday; i++) cells += '<td style="border:none;"></td>';
  for (let day = 1; day <= daysInMonth; day++) {
    const dayEvents = byDay.get(day) || [];
    const isToday = `${year}-${month}-${day}` === todayKey;
    const chips = dayEvents.slice(0, 3).map(e =>
      `<div title="${safeNewsText(e.titleZh || e.title)}" style="font-size:9px;padding:1.5px 4px;border-radius:4px;margin-top:2px;background:${eventImpactColor(e.impact)};color:white;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${eventCategoryIcon(e.category)} ${beijingTime(e.date)}</div>`
    ).join('');
    const more = dayEvents.length > 3 ? `<div style="font-size:8.5px;color:var(--text-secondary);margin-top:1px;">+${dayEvents.length - 3}</div>` : '';
    cells += `
      <td style="vertical-align:top;padding:4px;border:1px solid var(--border);min-height:64px;height:64px;background:${isToday ? 'var(--bg-secondary)' : 'transparent'};">
        <div style="font-size:11px;font-weight:${isToday ? '800' : '500'};color:${isToday ? 'var(--blue,#3b82f6)' : 'var(--text)'};">${day}${isToday ? ' ·今天' : ''}</div>
        ${chips}${more}
      </td>`;
    const isRowEnd = (firstWeekday + day) % 7 === 0;
    if (isRowEnd && day < daysInMonth) cells += '</tr><tr>';
  }
  const trailing = (7 - ((firstWeekday + daysInMonth) % 7)) % 7;
  for (let i = 0; i < trailing; i++) cells += '<td style="border:none;"></td>';
  return `
    <table style="border-collapse:collapse;width:100%;table-layout:fixed;">
      <thead><tr>${headRow}</tr></thead>
      <tbody><tr>${cells}</tr></tbody>
    </table>`;
}
async function compareBacktests() {
  const compareEl = document.getElementById('backtest-compare');
  if (!compareEl) return;
  updateBacktestScopeNote();
  if (activeMarketScope === 'options') {
    renderBacktestError(compareEl, '期权历史数据暂不可用', '真实历史期权链、隐含波动率和 Greeks 数据源尚未覆盖');
    return;
  }
  const marketId = backtestInstrumentInput();
  const lookback = document.getElementById('bt-lookback').value;
  const threshold = document.getElementById('bt-threshold').value;
  const holding = document.getElementById('bt-holding').value;
  if (['stocks', 'crypto'].includes(activeMarketScope) && !marketId) {
    renderBacktestError(compareEl, `请输入${backtestScopeLabel()}回测标的`, activeMarketScope === 'stocks' ? '例如 AAPL' : '例如 BTCUSDT');
    return;
  }
  compareEl.innerHTML = '<div class="backtest-loading-skeleton" style="padding:12px;color:var(--text-secondary);">⚔️ 正在并行比较两套策略…</div>';
  try {
    const marketQuery = marketId ? `&marketId=${encodeURIComponent(marketId)}` : '';
    const query = `lookback=${lookback}&threshold=${threshold}&holding=${holding}${marketQuery}`;
    const responses = await Promise.all([
      fetch(scopedUrl(`/api/backtest?strategy=momentum&${query}`)),
      fetch(scopedUrl(`/api/backtest?strategy=meanReversion&${query}`)),
    ]);
    const jsons = await Promise.all(responses.map(response => response.json()));
    const firstError = jsons.find(j => !j.success);
    if (firstError) {
      renderBacktestError(compareEl, firstError.error || '回测失败', firstError.reason || '数据源暂时不可用');
      return;
    }
    const results = jsons.map(j => j.data);
    const rows = results.map((result, index) => ({
      name: index === 0 ? '📈 动量' : '↔️ 均值回归',
      result: result || {},
    }));
    compareEl.innerHTML = `<div class="section-title" style="margin-bottom:8px;">⚔️ 策略对比</div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;">${rows.map(({ name, result }) => {
      const returnPct = Number(result.totalReturnPct || 0);
      const color = returnPct >= 0 ? 'var(--green)' : 'var(--red)';
      return `<div class="backtest-result-card" style="text-align:left;"><div style="font-weight:800;">${name}</div><div class="metric-value" style="color:${color};">${returnPct >= 0 ? '+' : ''}${returnPct.toFixed(2)}%</div><div style="font-size:11px;color:var(--text-secondary);margin-top:5px;">交易 ${Number(result.totalTrades || 0)} · 胜率 ${(Number(result.winRate || 0) * 100).toFixed(0)}% · 回撤 ${Number(result.maxDrawdownPct || 0).toFixed(2)}%</div><div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">Sharpe ${Number(result.sharpeRatio || 0).toFixed(2)}</div></div>`;
    }).join('')}</div>`;
  } catch (error) {
    renderBacktestError(compareEl, '对比失败', error?.message || '数据源暂时不可用');
  }
}
async function loadEventCalendar(force = false) {
  if (eventCalendarState.loading) return;
  const host = document.getElementById('event-calendar-list');
  if (!host) return;
  if (!force && eventCalendarState.cache && Date.now() - eventCalendarState.cacheAt < 120_000) {
    renderEventCalendar(eventCalendarState.cache);
    return;
  }
  eventCalendarState.loading = true;
  if (currentEventCalendarController) currentEventCalendarController.abort();
  currentEventCalendarController = new AbortController();
  const signal = currentEventCalendarController.signal;
  const scopeToken = marketScopeRequestToken();
  host.innerHTML = '<div class="event-loading">正在汇总财报、央行与经济数据…</div>';
  try {
    const days = document.getElementById('event-days')?.value || '7';
    const res = await fetch(scopedUrl(`/api/events/calendar?days=${encodeURIComponent(days)}${force ? '&refresh=1' : ''}`), { signal });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '未来事件日历暂时不可用');
    if (!isCurrentMarketScopeToken(scopeToken) || signal.aborted) return;
    eventCalendarState.cache = payload.data;
    eventCalendarState.cacheAt = Date.now();
    renderEventCalendar(payload.data);
  } catch (error) {
    if (error.name === 'AbortError') return;
    host.innerHTML = `<div style="color:var(--red);padding:14px 0;">${safeNewsText(error.message)}</div>`;
  } finally {
    eventCalendarState.loading = false;
  }
}
async function loadNews() {
  if (currentNewsController) currentNewsController.abort();
  currentNewsController = new AbortController();
  const signal = currentNewsController.signal;
  const token = marketScopeRequestToken();

  const loading = document.getElementById('news-loading');
  const listEl = document.getElementById('news-list');
  loading.style.display = 'block';
  listEl.innerHTML = '';
  loadEventCalendar();
  try {
    const res = await fetch(scopedUrl('/api/news'), { signal });
    const { data: items } = await res.json();
  if (!isCurrentMarketScopeToken(token) || signal.aborted) return;

    loading.style.display = 'none';
    if (!items || items.length === 0) {
      listEl.innerHTML = "<div style=\"color:var(--text-secondary);padding:20px;\">\u6682\u65E0\u65B0\u95FB</div>";
      return;
    }
    listEl.innerHTML = items.map((n) => {
      const s = n.sentimentScore || 0;
      const icon = s > 0.3 ? '🟢' : s > 0 ? '🟡' : s < -0.3 ? '🔴' : '⚪';
      return `<a href="${safeNewsText(n.url || '#')}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;color:inherit;">
            <div style="background:var(--bg-card);border-radius:12px;padding:14px;margin-bottom:8px;box-shadow:var(--shadow);">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;">
                <div style="font-size:13px;font-weight:500;">${icon} ${safeNewsText(n.title)}</div>
              </div>
              <div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">
                ${safeNewsText(n.source)} · ${formatBeijingDateTime(n.publishedAt)}
              </div>
            </div></a>`;
    }).join('');
    // Also load correlations
    loadCorrelations();
  } catch (e) {
    if (e.name === 'AbortError') return;
    loading.style.display = 'none';
    listEl.innerHTML = `<div style="color:var(--red);padding:20px;">新闻加载失败</div>`;
  }
}
async function loadCorrelations() {
  try {
    const res = await fetch(scopedUrl('/api/correlations'));
    const { data: corrs } = await res.json();
    const el = document.getElementById('correlations-list');
    if (!corrs || corrs.length === 0) {
      el.innerHTML = "<div style=\"color:var(--text-secondary);font-size:13px;\">\u6682\u65E0\u76F8\u5173\u6027\u6570\u636E\uFF1B\u968F\u7740\u65F6\u95F4\u63A8\u79FB\u4F1A\u81EA\u52A8\u79EF\u7D2F\u3002</div>";
      return;
    }
    el.innerHTML = corrs.slice(0, 10).map((c) => {
      const color = c.corr > 0 ? 'var(--green)' : 'var(--red)';
      return `<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;">
            <span>${c.titleA.substring(0, 25)} ↔ ${c.titleB.substring(0, 25)}</span>
            <span style="color:${color};font-weight:600;">${c.corr > 0 ? '+' : ''}${c.corr}</span>
          </div>`;
    }).join('');
  } catch (e) {}
}
// --- Settings ---
let settingsLoaded = false;
async function loadSettings() {
  if (settingsLoaded) return;
  try {
    const res = await fetch('/api/settings');
    const body = await res.json();
    renderSettingsForm(body.data || {});
    renderAiSettingsForm(body.ai || {});
    renderTelegramSettingsForm(body.telegram || {});
    settingsLoaded = true;
  } catch (e) {}
}
function syncAiRunnerVenueHint() {
  const venue = document.getElementById('ai-runner-venue')?.value;
  const symbolEl = document.getElementById('ai-runner-symbol');
  const descEl = document.getElementById('ai-runner-desc');
  if (!symbolEl) return;
  if (venue === 'Stocks') {
    symbolEl.placeholder = '如 AAPL / NVDA';
    if (descEl) descEl.textContent = '设定金额，选择美股标的（如 AAPL），AI 会自动获取财报及宏观情绪并进行买卖点预测的纸面模拟。';
  } else if (venue === 'Predict.fun') {
    symbolEl.placeholder = '如 12345（市场ID）';
    if (descEl) descEl.textContent = '设定金额，输入 Predict.fun 的市场 ID（纯数字），AI 将读取新闻和该市场盘口计算获胜概率。';
  } else if (venue === 'Options') {
    symbolEl.placeholder = '如 BTC-19OCT26-65000-C';
    if (descEl) descEl.textContent = '仅支持 Deribit BTC/ETH 完整期权合约名；来源必须提供未到期合约身份、有效美元指数、真实双边价及至少一个完整合约的顶层深度。仅模拟买入，不提供无历史依据的规则回测。手续费按公开 taker 费率并应用权利金 12.5% 上限；不计个人账户折扣。';
  } else {
    symbolEl.placeholder = '如 BTCUSDT / ETHUSDT';
    if (descEl) descEl.textContent = '设定金额，选择币安交易对（如 BTCUSDT），AI 会自动读取K线、RSI、MACD指标和多空情绪进行模拟交易。';
  }
}
function renderSettingsForm(s) {
  const fields = [
  { key: 'confidenceThreshold', label: "\u7F6E\u4FE1\u5EA6\u9608\u503C", min: 0, max: 1, step: 0.05, desc: "\u8FBE\u5230\u8BE5\u7F6E\u4FE1\u5EA6\u624D\u4F1A\u89E6\u53D1\u4EA4\u6613" },
  { key: 'stopLossPct', label: "\u6B62\u635F\uFF08%\uFF09", min: 5, max: 50, step: 1, desc: "\u4E8F\u635F\u5230\u8BE5\u767E\u5206\u6BD4\u65F6\u5E73\u4ED3" },
  { key: 'takeProfitPct', label: "\u6B62\u76C8\uFF08%\uFF09", min: 10, max: 200, step: 5, desc: "\u76C8\u5229\u5230\u8BE5\u767E\u5206\u6BD4\u65F6\u5E73\u4ED3" },
  { key: 'maxDailyTrades', label: "\u6BCF\u65E5\u6700\u5927\u4EA4\u6613\u6570", min: 1, max: 100, step: 1, desc: "\u6BCF\u5929\u5141\u8BB8\u7684\u6700\u5927\u4EA4\u6613\u6B21\u6570" },
  { key: 'kellyFraction', label: "\u51EF\u5229\u6BD4\u4F8B", min: 0.05, max: 1, step: 0.05, desc: "\u4F7F\u7528\u5B8C\u6574\u51EF\u5229\u516C\u5F0F\u7684\u4E00\u5B9A\u6BD4\u4F8B\uFF08\u8D8A\u4F4E\u8D8A\u4FDD\u5B88\uFF09" },
  { key: 'sentimentWeight', label: "\u60C5\u7EEA\u6743\u91CD", min: 0, max: 1, step: 0.05, desc: "\u60C5\u7EEA\u4FE1\u53F7\u5728\u7B56\u7565\u4E2D\u7684\u6743\u91CD" }];
  const formHtml = fields.map((f) => `
        <div style="margin-bottom:16px;">
          <label style="display:flex;justify-content:space-between;font-size:13px;font-weight:500;margin-bottom:4px;">
            ${f.label}
            <input type="number" id="setting-${f.key}" value="${s[f.key]}" min="${f.min}" max="${f.max}" step="${f.step}"
              onchange="saveSetting('${f.key}', this.value)"
              style="width:80px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);text-align:right;">
          </label>
          <div style="font-size:11px;color:var(--text-secondary);">${f.desc}</div>
        </div>`).join('');
  const toggles = ['paperTradingEnabled', 'telegramEnabled', 'autoTradeEnabled'].map((k) => {
    const labels = { paperTradingEnabled: "\uD83D\uDCDD \u6A21\u62DF\u4EA4\u6613", telegramEnabled: "\uD83D\uDCF1 Telegram \u901A\u77E5", autoTradeEnabled: "\uD83E\uDD16 \u81EA\u52A8\u4EA4\u6613" };
    return `<label style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:13px;">
          ${labels[k]}
          <input type="checkbox" id="setting-${k}" ${s[k] ? 'checked' : ''} onchange="saveSetting('${k}', this.checked)">
        </label>`;
  }).join('');
  document.getElementById('settings-form').innerHTML =
  renderUiPreferencesForm() + formHtml + '<div style="height:1px;background:var(--border);margin:16px 0;"></div>' + toggles +
  "<button class=\"tab\" style=\"margin-top:12px;\" onclick=\"resetSettings()\">\u21A9 \u6062\u590D\u9ED8\u8BA4\u8BBE\u7F6E</button>";
}
function renderAiSettingsForm(ai) {
  const openrouter = ai.openrouter || {};
  const groq = ai.groq || {};
  const card = (chain, title, icon, item) => `
    <div class="glass-card" style="padding:18px;border-radius:20px;margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
        <div style="font-weight:700;">${icon} ${title}</div>
        <span style="font-size:11px;padding:4px 8px;border-radius:99px;background:${item.configured ? 'var(--green-light)' : 'var(--bg-secondary)'};color:${item.configured ? 'var(--green)' : 'var(--text-secondary)'};">${item.configured ? 'API Key 已配置' : 'API Key 未配置'}</span>
      </div>
      <div style="display:grid;grid-template-columns:minmax(0,1.5fr) minmax(180px,1fr);gap:10px;">
        <label style="font-size:11px;color:var(--text-secondary);">API URL
          <input id="ai-${chain}-url" value="${safeNewsText(item.apiUrl || '')}" placeholder="https://.../v1/chat/completions" style="display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:9px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text-primary);">
        </label>
        <label style="font-size:11px;color:var(--text-secondary);">模型名称
          <input id="ai-${chain}-model" value="${safeNewsText(item.model || '')}" placeholder="例如：gpt-4o-mini" style="display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:9px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text-primary);">
        </label>
      </div>
      <label style="display:block;font-size:11px;color:var(--text-secondary);margin-top:12px;">API Key（输入后保存；页面不会回显）
        <input type="password" id="ai-${chain}-key" value="" placeholder="${item.configured ? '已配置；输入新密钥可替换' : '粘贴 API Key'}" autocomplete="new-password" style="display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:9px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text-primary);">
      </label>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px;">
        <button class="tab active" onclick="saveAiSettings('${chain}')">💾 保存配置</button>
        <button class="tab" onclick="saveAiKey('${chain}')">🔐 保存 API Key</button>
        <button class="tab" onclick="testAiProvider('${chain}')">🔌 测试连接</button>
        <span id="ai-${chain}-result" style="font-size:11px;color:var(--text-secondary);"></span>
      </div>
      <div style="font-size:11px;color:var(--text-secondary);line-height:1.6;margin-top:10px;">密钥保存在服务器独立凭据文件中，页面只显示“已配置”；URL 留空时使用官方默认端点，保存后立即生效。</div>
    </div>`;
  document.getElementById('ai-settings-form').innerHTML =
    '<div class="section-title" style="margin-top:0;">🤖 AI 模型接口</div>' +
    '<div style="font-size:12px;color:var(--text-secondary);margin:-6px 0 12px;">为两条 AI 链路选择自定义 OpenAI-compatible API 和模型。</div>' +
    card('openrouter', '市场点评链路 · OpenRouter / 兼容接口', '🧠', openrouter) +
    card('groq', '市场分析链路 · Groq / 兼容接口', '📊', groq);
}
function renderTelegramSettingsForm(tg) {
  const field = (id, label, placeholder, type) =>
    '<label style="display:block;font-size:11px;color:var(--text-secondary);">' + label +
    '<input id="' + id + '" type="' + (type || 'text') + '" value="" placeholder="' + placeholder +
    '" autocomplete="new-password" style="display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:9px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text-primary);">' +
    '</label>';
  const status = tg.telegramConfigured ? 'Telegram 凭据已配置' : 'Telegram 凭据未配置';
  document.getElementById('telegram-settings-form').innerHTML =
    '<div class="section-title" style="margin-top:0;">📱 Telegram 机器人</div>' +
    '<div class="glass-card" style="padding:18px;border-radius:20px;margin-bottom:14px;">' +
    '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">' +
    '<div style="font-weight:700;">机器人连接与通知</div>' +
    '<span style="font-size:11px;color:' + (tg.telegramConfigured ? 'var(--green)' : 'var(--text-secondary)') + ';">' + status + '</span></div>' +
    '<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;">' +
    field('telegram-bot-token', 'Bot Token（留空表示不修改）', '从 @BotFather 获取', 'password') +
    field('telegram-chat-id', '默认 Chat ID（留空表示不修改）', '例如：123456789', 'text') +
    field('telegram-allowed-chat-ids', '允许交互的 Chat ID（可用逗号分隔）', '留空表示不修改', 'text') +
    field('telegram-admin-chat-ids', '管理员 Chat ID（可选）', '留空表示不修改', 'text') +
    field('telegram-proxy-url', '代理 URL（可选）', '例如：http://127.0.0.1:7890', 'text') +
    '</div>' +
    '<label style="display:flex;align-items:center;gap:8px;font-size:12px;margin-top:12px;">' +
    '<input id="telegram-polling-enabled" type="checkbox" ' + (tg.telegramPollingEnabled ? 'checked' : '') + '> 开启机器人接收指令</label>' +
    '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px;">' +
    '<button class="tab active" onclick="saveTelegramSettings()">💾 保存 Telegram 配置</button>' +
    '<button class="tab" onclick="testTelegramSettings()">🔌 手动发送测试消息</button>' +
    '<span id="telegram-settings-result" style="font-size:11px;color:var(--text-secondary);"></span></div>' +
    '<div id="telegram-test-delivery-history" style="font-size:11px;color:var(--text-secondary);margin-top:8px;">正在读取最近测试投递…</div>' +
    '<div id="telegram-result-coverage" style="font-size:11px;color:var(--text-secondary);margin-top:8px;">正在读取事件结果与来源状态…</div>' +
    '<div style="font-size:11px;color:var(--text-secondary);line-height:1.6;margin-top:10px;">Token 使用密码框输入，服务器只返回配置状态，不会回显密钥。保存后机器人会自动重新加载。</div>' +
    '</div>';
  void loadTelegramTestDeliveryHistory();
  void loadTelegramResultCoverage();
}
async function saveTelegramSettings() {
  const body = { telegramPollingEnabled: document.getElementById('telegram-polling-enabled').checked };
  const fields = ['telegram-bot-token', 'telegram-chat-id', 'telegram-allowed-chat-ids', 'telegram-admin-chat-ids', 'telegram-proxy-url'];
  const names = ['telegramBotToken', 'telegramChatId', 'telegramAllowedChatIds', 'telegramAdminChatIds', 'telegramProxyUrl'];
  fields.forEach((id, index) => {
    const value = document.getElementById(id).value.trim();
    if (value) body[names[index]] = value;
  });
  const resultEl = document.getElementById('telegram-settings-result');
  resultEl.style.color = 'var(--text-secondary)';
  resultEl.textContent = '⏳ 保存中...';
  try {
    const res = await fetch('/api/settings/secrets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || '保存失败');
    renderAiSettingsForm(data.ai || {});
    renderTelegramSettingsForm(data.telegram || {});
    document.getElementById('telegram-settings-result').textContent = '✅ 已保存并立即生效';
  } catch (error) {
    resultEl.textContent = '❌ ' + (error.message || '保存失败');
    resultEl.style.color = 'var(--red)';
  }
}
async function testTelegramSettings() {
  if (!confirm('这会向已配置的管理员 Telegram 聊天发送一条真实测试消息。现在发送吗？')) return;
  const resultEl = document.getElementById('telegram-settings-result');
  resultEl.style.color = 'var(--text-secondary)';
  resultEl.textContent = '⏳ 正在发送...';
  try {
    const idempotencyKey = crypto.randomUUID ? crypto.randomUUID() : `ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const res = await fetch('/api/telegram/test-delivery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idempotencyKey }) });
    const payload = await res.json();
    const data = payload.data || {};
    const deliveryStatus = data.status === 'duplicate' ? data.record?.status : data.status;
    const sent = deliveryStatus === 'sent' || deliveryStatus === 'acknowledged';
    const statusLabel = { sent: '已发送', acknowledged: '已确认收到', failed: '投递失败', sending: '投递状态确认中', suppressed: '已抑制', rejected: '请求被拒绝', unavailable: '发送不可用' }[deliveryStatus] || '发送未确认';
    resultEl.textContent = (sent ? '✅ ' : deliveryStatus === 'sending' ? '⏳ ' : '❌ ') + statusLabel + ' · ' + (data.reason || payload.reason || '暂无说明');
    resultEl.style.color = sent ? 'var(--green)' : 'var(--red)';
    await loadTelegramTestDeliveryHistory();
  } catch (error) {
    resultEl.textContent = '❌ ' + (error.message || '发送失败');
    resultEl.style.color = 'var(--red)';
  }
}
async function loadTelegramTestDeliveryHistory() {
  const host = document.getElementById('telegram-test-delivery-history');
  if (!host) return;
  if (window.mm_isGuest || window.mm_isLoggedIn !== true) {
    host.textContent = '投递记录仅管理员可见。';
    return;
  }
  try {
    const response = await fetch('/api/telegram/status', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.reason || payload.error || '状态读取失败');
    const latest = payload.data?.testDeliveryHistory?.[0];
    if (!latest) { host.textContent = '最近测试投递：尚无记录；页面加载不会自动发送消息。'; return; }
    const labels = { sent: '已发送', acknowledged: '已确认收到', failed: '投递失败', sending: '投递中', suppressed: '已抑制' };
    host.textContent = `最近测试投递：${labels[latest.status] || latest.status} · ${latest.completedAt || latest.attemptedAt} · ${latest.reason || '无补充说明'}`;
  } catch (error) {
    host.textContent = `最近测试投递状态不可用：${error.message || '读取失败'}`;
  }
}
async function loadTelegramResultCoverage() {
  const host = document.getElementById('telegram-result-coverage');
  if (!host) return;
  if (window.mm_isGuest || window.mm_isLoggedIn !== true) { host.textContent = '结果跟踪诊断仅管理员可见。'; return; }
  host.textContent = '正在读取事件结果与来源状态…';
  try {
    const response = await fetch('/api/telegram/results/coverage', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.reason || payload.error || '结果跟踪诊断不可用');
    const data = payload.data || {}, recent = Array.isArray(data.recent) ? data.recent.slice(0, 8) : [];
    const labels = { published: '已发布', revised: '已修订', pending: '等待结果', waiting: '等待结果', unavailable: '来源不可用', unsupported: '不支持', unverifiable: '无法核验', stopped: '已停止', failed: '投递失败', sent: '已发送', acknowledged: '已确认' };
    const fmt = value => value && Number.isFinite(Date.parse(String(value))) ? new Date(value).toLocaleString() : '未提供';
    const sources = Object.entries(data.bySource || {}).map(([source, count]) => `${safeNewsText(source)} ${Number(count)}`).join(' · ') || '暂无来源记录';
    const stuck = (data.stuckCountdowns || []).slice(0, 5).map(row => `<div style="padding:7px 0;border-top:1px solid var(--border);"><b style="color:var(--yellow);">仍在等待核验</b> · ${safeNewsText(row.kind)} · 下次检查 ${safeNewsText(fmt(row.nextCheckAt))}${row.hoursOverdue != null ? ` · 已超时 ${Number(row.hoursOverdue)} 小时` : ''}<div>${safeNewsText(row.reason || '实际结果尚未取得')}</div></div>`).join('');
    const rows = recent.map(row => {
      const state = labels[row.resultStatus] || safeNewsText(row.resultStatus);
      const delivery = labels[row.deliveryStatus] || safeNewsText(row.deliveryStatus);
      const links = (row.evidenceRefs || []).flatMap(value => { try { const url = new URL(String(value)); return ['https:', 'http:'].includes(url.protocol) ? [`<a href="${safeNewsText(url.href)}" target="_blank" rel="noopener noreferrer">来源证据 ↗</a>`] : []; } catch { return []; } }).join(' · ');
      const resultLink = row.resultUrl ? (() => { try { const url = new URL(String(row.resultUrl)); return url.protocol === 'https:' ? `<a href="${safeNewsText(url.href)}" target="_blank" rel="noopener noreferrer">结果原文 ↗</a>` : ''; } catch { return ''; } })() : '';
      const actionRef = safeNewsText(row.actionRef || '');
      const canAck = ['sent', 'failed'].includes(String(row.deliveryStatus));
      const canRetry = ['pending', 'failed'].includes(String(row.deliveryStatus));
      const actions = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:5px;">${row.hasOriginalReminder ? '<span style="font-size:10px;color:var(--text-secondary);">↩ 原提醒已关联</span>' : '<span style="font-size:10px;color:var(--text-secondary);">原提醒未关联</span>'}${canAck ? `<button class="tab" type="button" data-result-action="ack" data-result-action-ref="${actionRef}" onclick="handleTelegramResultAction(this)">确认已读</button>` : ''}${canRetry ? `<button class="tab" type="button" data-result-action="retry" data-result-action-ref="${actionRef}" onclick="handleTelegramResultAction(this)">重试投递</button>` : ''}</div>`;
      return `<article class="glass-card telegram-result-inbox-row" style="padding:9px 10px;margin-top:7px;"><b>${safeNewsText(row.title || row.kind)}</b> · ${safeNewsText(state)} · 投递${safeNewsText(delivery)}<div>事件 ${safeNewsText(row.eventDate || '时间未知')} · 来源 ${safeNewsText(row.source || '未记录')} · 实际值 ${safeNewsText(row.actual || '尚未核验')}</div><div>发布时间 ${safeNewsText(fmt(row.publishedAt))} · 抓取 ${safeNewsText(fmt(row.retrievedAt))} · 下次检查 ${safeNewsText(fmt(row.nextCheckAt))}</div>${row.reason || row.error ? `<div style="color:var(--text-secondary);">${safeNewsText(row.reason || row.error)}</div>` : ''}${resultLink || links ? `<div>${[resultLink, links].filter(Boolean).join(' · ')}</div>` : ''}${actions}</article>`;
    }).join('');
    const audit = payload.audit || {};
    host.innerHTML = `<section class="glass-card" style="padding:12px;margin-top:10px;"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;"><strong style="color:var(--text);">Telegram 结果跟踪诊断与收件箱</strong><button class="tab" type="button" onclick="loadTelegramResultCoverage()">刷新</button></div><div style="margin-top:6px;">跟踪 ${Number(data.total || 0)} · 等待 ${Number(data.waiting || 0)} · 已发布 ${Number(data.published || 0)} · 修订 ${Number(data.revised || 0)} · 来源不可用/不支持 ${Number(data.unavailable || 0)} · 投递失败 ${Number(data.failedDeliveries || 0)}</div><div style="margin-top:4px;">来源覆盖：${sources}</div><div style="margin-top:4px;">自动抽检 ${safeNewsText(fmt(audit.checkedAt))} · 长期等待 ${Number(audit.stuckCount || 0)} 项${audit.fingerprint ? ` · 状态指纹 ${safeNewsText(String(audit.fingerprint).slice(0, 12))}` : ''}</div>${stuck}${rows ? `<details style="margin-top:7px;" open><summary style="cursor:pointer;">结果收件箱 · 最近 ${recent.length} 项</summary>${rows}</details>` : `<div style="margin-top:6px;color:var(--text-secondary);">${safeNewsText(payload.reason || '尚无事件结果跟踪记录')}</div>`}<div style="margin-top:6px;font-size:10px;color:var(--text-secondary);">只显示来源确认的实际值；倒计时、预期值及上期值不会冒充结果。按钮只更新已有投递状态，不创建或重发实盘订单。</div></section>`;
    if(data.slo){const slo=data.slo,seconds=value=>typeof value==='number'&&Number.isFinite(value)?(value/1000).toFixed(1)+' 秒':'未知';
      const detail=document.createElement('details');detail.dataset.resultSlo='';const summary=document.createElement('summary');summary.textContent='结果追踪实测延迟 · '+Number(slo.sampleCount||0)+' 个完整样本';const note=document.createElement('p');note.textContent='发布→抓取 P95 '+seconds(slo.publicationToRetrievalMs?.p95)+'；抓取→发送 P95 '+seconds(slo.retrievalToDeliveryMs?.p95)+'；时间缺失/无效 '+Number(slo.missingOrInvalidTiming||0)+' 条；已有结果覆盖的旧等待记录 '+Number(data.supersededWaiting||0)+' 条。'+String(slo.reason||'旧记录不回填');detail.append(summary,note);host.querySelector('section')?.append(detail);}
  } catch (error) {
    host.textContent = `Telegram 结果跟踪诊断不可用：${error.message || '读取失败'}`;
  }
}
async function handleTelegramResultAction(button) {
  if (!button || !['ack', 'retry'].includes(button.dataset.resultAction)) return;
  const action = button.dataset.resultAction;
  const actionRef = button.dataset.resultActionRef || '';
  const parent = button.closest('.telegram-result-inbox-row');
  button.disabled = true;
  try {
    const response = await fetch(`/api/telegram/results/${encodeURIComponent(actionRef)}/action`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '结果收件箱操作失败');
    if (parent) parent.setAttribute('data-action-result', action === 'ack' ? 'acknowledged' : 'requeued');
    if (typeof window.showToast === 'function') window.showToast(action === 'ack' ? '结果已确认' : '已重新排队投递', 'success');
    await loadTelegramResultCoverage();
  } catch (error) {
    button.disabled = false;
    if (typeof window.showToast === 'function') window.showToast(error.message || '结果收件箱操作失败', 'error');
  }
}
window.handleTelegramResultAction = handleTelegramResultAction;
async function saveAiSettings(chain) {
  const prefix = chain === 'openrouter' ? 'openRouter' : 'groq';
  const resultEl = document.getElementById(`ai-${chain}-result`);
  const body = {
    [`${prefix}ApiUrl`]: document.getElementById(`ai-${chain}-url`).value.trim(),
    [`${prefix}Model`]: document.getElementById(`ai-${chain}-model`).value.trim(),
  };
  resultEl.textContent = '⏳ 保存中...';
  try {
    const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || '保存失败');
    renderAiSettingsForm(data.ai || {});
    document.getElementById(`ai-${chain}-result`).textContent = '✅ 已保存并立即生效';
  } catch (error) {
    resultEl.textContent = `❌ ${error.message || '保存失败'}`;
    resultEl.style.color = 'var(--red)';
  }
}
async function saveAiKey(chain) {
  const input = document.getElementById('ai-' + chain + '-key');
  const resultEl = document.getElementById('ai-' + chain + '-result');
  const key = input.value.trim();
  if (!key) {
    resultEl.textContent = '请输入 API Key';
    resultEl.style.color = 'var(--red)';
    return;
  }
  resultEl.style.color = 'var(--text-secondary)';
  resultEl.textContent = '⏳ 保存中...';
  const field = chain === 'openrouter' ? 'openrouterApiKey' : 'groqApiKey';
  try {
    const res = await fetch('/api/settings/secrets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: key }) });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || '保存失败');
    renderAiSettingsForm(data.ai || {});
    renderTelegramSettingsForm(data.telegram || {});
    document.getElementById('ai-' + chain + '-result').textContent = '✅ API Key 已保存并立即生效';
  } catch (error) {
    resultEl.textContent = '❌ ' + (error.message || '保存失败');
    resultEl.style.color = 'var(--red)';
  }
}
async function testAiProvider(chain) {
  const resultEl = document.getElementById(`ai-${chain}-result`);
  resultEl.style.color = 'var(--text-secondary)';
  resultEl.textContent = '⏳ 正在测试接口...';
  try {
    const res = await fetch('/api/ai/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chain }) });
    const data = await res.json();
    const result = data.data || data;
    resultEl.textContent = result.success ? `✅ ${result.message} · ${result.model} · ${result.latencyMs}ms` : `❌ ${result.message || data.error || '连接失败'}`;
    resultEl.style.color = result.success ? 'var(--green)' : 'var(--red)';
  } catch (error) {
    resultEl.textContent = `❌ ${error.message || '连接失败'}`;
    resultEl.style.color = 'var(--red)';
  }
}
async function saveSetting(key, value) {
  const body = {};
  body[key] = typeof value === 'boolean' ? value : parseFloat(value);
  await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
async function resetSettings() {
  if (!confirm("\u786E\u8BA4\u6062\u590D\u5168\u90E8\u9ED8\u8BA4\u8BBE\u7F6E\u5417\uFF1F")) return;
  await fetch('/api/settings/reset', { method: 'POST' });
  settingsLoaded = false;
  loadSettings();
}
async function testTelegram() {
  const resultEl = document.getElementById('telegram-result');
  resultEl.textContent = "\u23F3 \u53D1\u9001\u4E2D...";
  const res = await fetch('/api/telegram/test', { method: 'POST' });
  const data = await res.json();
  resultEl.textContent = data.message;
  resultEl.style.color = data.success ? 'var(--green)' : 'var(--red)';
}
async function testNotificationChannels() {
  const resultEl = document.getElementById('notification-channels-result');
  resultEl.textContent = '⏳ 正在测试 Telegram 与企业微信...';
  try {
    const res = await fetch('/api/notification-channels/test', { method: 'POST' });
    const body = await res.json();
    const item = body.data;
    const label = (channel) => channel.configured
      ? (channel.sent ? '✅ 已发送' : '❌ 发送失败')
      : '⚪ 未配置';
    resultEl.innerHTML = `Telegram：${label(item.telegram)}<br>企业微信：${label(item.wecom)}<br>Bark：${label(item.bark)}`;
  } catch (error) {
    resultEl.textContent = `❌ 测试失败：${error.message}`;
  }
}
async function sendDailyReport() {
  const outputEl = document.getElementById('daily-report-output');
  outputEl.style.display = 'block';
  outputEl.textContent = "\u23F3 \u6B63\u5728\u751F\u6210\u62A5\u544A...";
  const res = await fetch('/api/report/daily', { method: 'POST' });
  const data = await res.json();
  outputEl.textContent = data.data?.report?.replace(/<[^>]*>/g, '') || "\u62A5\u544A\u5DF2\u751F\u6210";
}
// --- Phone Connection Info ---
async function loadConnectionInfo() {
  try {
    const res = await fetch('/api/connection-info');
    const { data } = await res.json();
    if (!data) return;
    document.getElementById('connection-qr').src = data.qrCode;
    document.getElementById('connection-qr').style.display = 'block';
    document.getElementById('connection-url').textContent = data.url;
  } catch (e) {}
}
// --- Offline Indicator ---
window.addEventListener('offline', () => showOfflineBanner());
window.addEventListener('online', () => hideOfflineBanner());
function showOfflineBanner() {
  let banner = document.getElementById('offline-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'offline-banner';
    banner.style.cssText = 'position:fixed;top:0;left:0;right:0;background:var(--red);color:white;text-align:center;padding:6px;font-size:12px;z-index:999;';
    banner.textContent = "\u26A0\uFE0F \u7F51\u7EDC\u8FDE\u63A5\u4E2D\u65AD \u2014 \u5F53\u524D\u663E\u793A\u7F13\u5B58\u6570\u636E";
    document.body.prepend(banner);
  }
  banner.style.display = 'block';
}
function hideOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  if (banner) banner.style.display = 'none';
  // Refresh data when back online
  if (typeof loadOverview === 'function') loadOverview();
}
// Check initial state
if (!navigator.onLine) showOfflineBanner();
// --- Binance ---
// --- Binance Dashboard ---
let bnCurrentSymbol = 'BTCUSDT';
let bnCurrentInterval = '5m';
let bnKlineData = [];
let cryptoChartOverlayConfig = { patterns: true, supportResistance: true, patternTypes: {} };
function bnSetSymbol(sym) {
    if (activeMarketScope !== "crypto") return;
  if (bnCurrentSymbol !== sym) {
    const aiOutput = document.getElementById('ai-commentary');
    if (aiOutput) aiOutput.textContent = '暂无当前标的大局观和事件解读';
    const tradeAssistant = document.getElementById('trade-assistant');
    if (tradeAssistant) tradeAssistant.innerHTML = '';
  }
  bnCurrentSymbol = sym;
  setWorkspaceInstrument(sym);
  const symbolSelect = document.getElementById('bn-symbol');
  if (symbolSelect) symbolSelect.value = sym;
  loadBinanceDashboard();
}
function bnSetInterval(iv) {
  bnCurrentInterval = iv;
  document.querySelectorAll('.tf-btn').forEach(b => b.classList.remove('active'));
  event.target.classList.add('active');
  loadBinanceKlines();
}
async function loadBinancePrices() {
  const el = document.getElementById('binance-prices');
  if (!el) return;
  // Show skeleton while loading
  el.innerHTML = Array(6).fill('<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div><div class="skl-line w40"></div></div>').join('');
  let symbols = ['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT','DOGEUSDT'];
  // Sort favorites first
  if (bnFavorites.length) {
    const favs = symbols.filter(s => bnFavorites.includes(s));
    const rest = symbols.filter(s => !bnFavorites.includes(s));
    // Also add any favorites not in default list
    bnFavorites.forEach(f => { if (!symbols.includes(f)) favs.unshift(f); });
    symbols = [...new Set([...favs, ...rest])];
  }
  try {
    const res = await fetch('/api/binance/prices?symbols=' + symbols.join(','));
    const data = await res.json();
    if (!data.success || !data.data) { el.innerHTML = '<div style="color:var(--text-secondary);grid-column:1/-1;">加载失败</div>'; return; }
    let h = '';
    for (const [sym, t] of Object.entries(data.data)) {
      if (!t) continue;
      const cls = t.change24hPct >= 0 ? 'bn-up' : 'bn-down';
      const arrow = t.change24hPct >= 0 ? '▲' : '▼';
      h += '<div class="bn-tick-card" onclick="bnSetSymbol(\'' + sym + '\')" style="cursor:pointer;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;"><span class="bn-tick-sym">' + sym.replace('USDT','') + '</span>' +
        '<span style="display:flex;gap:4px;">' +
        '<button onclick="toggleFavorite(\'' + sym + '\')" style="padding:2px 5px;border:none;background:none;font-size:12px;cursor:pointer;">' + (isFavorite(sym) ? '⭐' : '☆') + '</button>' +
        '<button onclick="event.stopPropagation();openQuickTrade(\'' + sym + '\')" style="padding:2px 6px;border-radius:4px;border:none;background:var(--purple);color:white;font-size:9px;cursor:pointer;">⚡</button></span></div>' +
        '<div class="bn-tick-price">$' + (t.price >= 100 ? t.price.toFixed(0) : t.price.toFixed(2)) + '</div>' +
        '<div class="bn-tick-change ' + cls + '">' + arrow + ' ' + Math.abs(t.change24hPct).toFixed(2) + '%</div></div>';
    }
    el.innerHTML = h;
  } catch(e) {
    el.innerHTML = '<div class="empty-tip"><div class="empty-tip-icon">⚠️</div>加载失败<button class="tf-btn" onclick="loadBinancePrices()" style="margin-left:8px;">重试</button></div>';
  }
}
function cryptoChartStorageKey() {
  return `mm-crypto-chart-strategies:${bnCurrentSymbol || 'BTCUSDT'}:${bnCurrentInterval || '15m'}`;
}
function loadCryptoChartStrategyConfig() {
  cryptoChartStrategyConfig = { ...(window.MoneyChartAnalysis?.DEFAULT_CONFIG.strategies || {maCross:true}) };
  try {
    const raw = JSON.parse(localStorage.getItem(cryptoChartStorageKey()) || 'null');
    if (raw && typeof raw === 'object') cryptoChartStrategyConfig = { ...cryptoChartStrategyConfig, ...raw };
  } catch (e) {}
  document.querySelectorAll('[data-crypto-strategy]').forEach(input => {
    input.checked = cryptoChartStrategyConfig[input.dataset.cryptoStrategy] === true;
  });
}
function setCryptoChartStrategy(name, enabled) {
  cryptoChartStrategyConfig[name] = Boolean(enabled);
  try { localStorage.setItem(cryptoChartStorageKey(), JSON.stringify(cryptoChartStrategyConfig)); } catch (e) {}
  if (bnKlineData.length) drawCandles(document.getElementById('bn-candlestick'), bnKlineData);
}
function cryptoChartOverlayStorageKey() {
  return `mm-crypto-chart-overlays:${bnCurrentSymbol || 'BTCUSDT'}:${bnCurrentInterval || '15m'}`;
}
function loadCryptoChartOverlayConfig() {
  cryptoChartOverlayConfig.strategyParameters = {};
  try {
    const raw = JSON.parse(localStorage.getItem(cryptoChartOverlayStorageKey()) || 'null');
    if (raw && typeof raw === 'object') cryptoChartOverlayConfig = { ...cryptoChartOverlayConfig, ...raw, patternTypes: { ...cryptoChartOverlayConfig.patternTypes, ...(raw.patternTypes || {}) } };
  } catch (e) {}
  document.querySelectorAll('[data-crypto-overlay]').forEach(input => {
    input.checked = cryptoChartOverlayConfig[input.dataset.cryptoOverlay] === true;
  });
  syncChartPatternControls({ patternTypes: cryptoChartOverlayConfig.patternTypes }, 'crypto');
  renderAdvancedChartStrategyControls('crypto');
}
function setCryptoChartOverlay(name, enabled) {
  cryptoChartOverlayConfig[name] = Boolean(enabled);
  try { saveChartLayoutPreference(cryptoChartOverlayStorageKey(), cryptoChartOverlayConfig); } catch (e) {}
  if (name === 'supportResistance') {
    if (!enabled) updateCryptoSupportResistanceStatus('');
  }
  if (bnKlineData.length) drawCandles(document.getElementById('bn-candlestick'), bnKlineData);
}
function updateCryptoSupportResistanceStatus(message) {
  const host = document.getElementById('crypto-sr-status');
  if (!host) return;
  host.replaceChildren();
  host.hidden = !message;
  if (!message) return;
  const label = document.createElement('span'); label.textContent = message; host.append(label);
}
function pivotLevelSummary(result) {
  const format = value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 8 });
  const supports = (result?.supports || []).map(level => format(level.price));
  const resistances = (result?.resistances || []).map(level => format(level.price));
  return `支撑 ${supports.join('、') || '暂无'} / 阻力 ${resistances.join('、') || '暂无'}`;
}
function pivotSourceSummary(canvas, fallback) {
  const metadata = canvas?.moneySourceMetadata || {};
  const source = String(metadata.source || fallback);
  const sourceTime = Number(metadata.sourceTime);
  return `${source} · 数据状态 ${String(metadata.dataStatus || 'unknown')}${Number.isFinite(sourceTime) && sourceTime > 0 ? ` · 来源时间 ${formatChartTime(sourceTime)}` : ' · 来源时间未知'}`;
}
function updateCryptoPivotStatus(bars, result) {
  const canvas = document.getElementById('bn-candlestick');
  const source = pivotSourceSummary(canvas, '当前虚拟币K线来源');
  const count = (result?.supports?.length || 0) + (result?.resistances?.length || 0);
  updateCryptoSupportResistanceStatus(count
    ? `${bnCurrentSymbol} · ${bnCurrentInterval} · 已确认 Pivot ${count} 条（${pivotLevelSummary(result)}）· ${source} · 右侧3根完成后由下一根确认 · 不使用未来K线`
    : `${bnCurrentSymbol} · ${bnCurrentInterval} · ${result?.reason || '当前K线不足，暂无已确认 Pivot'} · ${source}`);
  return result;
}
function setCryptoChartPattern(name, enabled) {
  cryptoChartOverlayConfig.patternTypes[name] = Boolean(enabled);
  try { saveChartLayoutPreference(cryptoChartOverlayStorageKey(), cryptoChartOverlayConfig); } catch (e) {}
  if (bnKlineData.length) drawCandles(document.getElementById('bn-candlestick'), bnKlineData);
}
function buildCryptoStrategySignals(bars, live = false) {
  const analysis = window.MoneyChartAnalysis;
  const canvas = document.getElementById('bn-candlestick');
  const metadata = canvas?.moneySourceMetadata || {};
  const sourceTime = Number(metadata.sourceTime);
  const sourceFresh = metadata.connection === 'live' && Number.isFinite(sourceTime) && Date.now() - sourceTime >= -5000 && Date.now() - sourceTime <= 60_000;
  const result = analysis?.evaluateChartStrategies?.(bars, cryptoChartStrategyConfig, {
    market:'crypto',timeframe:bnCurrentInterval,exchangeTimeZone:'UTC',sessionStartMinutes:0,parameters:cryptoChartOverlayConfig.strategyParameters||{},
  }) || {signals:analysis?.detectStrategySignals(bars,cryptoChartStrategyConfig)||[],statuses:{}};
  const signals=result.signals;
  renderAdvancedChartStrategyControls('crypto',result.statuses);
  const points = analysis?.buildStrategyChartPoints?.({
    bars, signals, market: 'crypto', instrument: `crypto:binance:${bnCurrentSymbol}`, timeframe: bnCurrentInterval,
    source: metadata.source || 'Binance Spot Kline WebSocket', sourceTime: metadata.sourceTime, live, sourceFresh,
    currentBarClosed: bars[bars.length - 1]?.closed === true, evidenceRefs: metadata.evidenceRefs || [],
  }) || signals;
  points.push(...(window.MoneyRestrictedChart?.points('crypto',bars,{...restrictedChartContext('crypto'),source:metadata.source,sourceTime:metadata.sourceTime,sourceFresh,historical:bars.length<bnKlineData.length,evidenceRefs:metadata.evidenceRefs||[]}).points||[]));
  renderChartResearchTools('crypto',bars,points,metadata,{market:'crypto',instrument:`crypto:binance:${bnCurrentSymbol}`,timeframe:bnCurrentInterval,live,exchangeTimeZone:'UTC',sessionStartMinutes:0});
  return filterChartSignalLifecycle(recordChartPointEvolution(points,{market:'crypto',instrument:`crypto:binance:${bnCurrentSymbol}`,timeframe:bnCurrentInterval,live,sourceFresh,sourceTime,barTimes:bars.map(row=>row.time),enabledStrategies:[...Object.keys(cryptoChartStrategyConfig).filter(key=>cryptoChartStrategyConfig[key]),...(window.MoneyRestrictedChart?.enabled('crypto')||[])]}),`crypto:binance:${bnCurrentSymbol}`,bnCurrentInterval);
}
function drawCandles(canvas, klines) {
  if (document.hidden) return;
  initCryptoChartHover();
  const tradingFull = klines;
  const tradingWindow = window.MoneyTradingChart?.select(canvas, klines, bnCurrentSymbol+'|'+bnCurrentInterval);
  if (tradingWindow) klines = tradingWindow.rows;
  const ctx = canvas.getContext('2d');
  const fullscreen = document.body?.dataset.chartFullscreen === 'crypto';
  const W = Math.max(320, canvas.clientWidth || 640);
  const H = fullscreen ? Math.max(420, Math.floor((window.innerHeight || 720) - 360)) : 360;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  if (fullscreen) canvas.style.height = `${H}px`;
  else canvas.style.height = 'auto';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const padL = 60, padR = 88, padT = 10, padB = 50;
  const chartH = (H - padT - padB) * .72;
  const volTop = padT + chartH + 20;
  const volH = H - volTop - padB;
  const cs = getComputedStyle(document.documentElement);
  const textColor = cs.getPropertyValue('--text-secondary')?.trim() || '#888';
  const green = '#22c55e', red = '#ef4444';
  ctx.clearRect(0, 0, W, H);
  loadCryptoChartStrategyConfig();
  loadCryptoChartOverlayConfig();
  if (!klines.length) {
    if (cryptoChartOverlayConfig.supportResistance) updateCryptoPivotStatus([], window.MoneyTradingChart?.pivotLevels([], { lookback: 3 }));
    else updateCryptoSupportResistanceStatus('');
    renderChartPatternMarkers('bn-chart-patterns', [], () => null);
    renderChartSignalMarkers('bn-chart-signal-markers', [], () => null);
    renderChartSignalList('bn-chart-signals', [], '当前周期未触发所选策略信号');
    renderChartPatternList('bn-chart-pattern-list', [], '当前周期未识别到所选蜡烛形态');
    renderMovingAverageValues('bn-chart-ma-values', [], [7, 25]);
    return;
  }
  const pivotData = cryptoChartOverlayConfig.supportResistance
    ? updateCryptoPivotStatus(tradingFull, window.MoneyTradingChart?.pivotLevels(tradingFull, { lookback: 3 })) : null;
  const strategySignals = window.MoneyChartAnalysis?.mapIndexedItemsToViewport?.(
    buildCryptoStrategySignals(tradingFull, !window.cryptoMoneyKLine?.timer && canvas.moneySourceMetadata?.connection === 'live'),
    tradingWindow?.start || 0,
    klines.length,
  ) || [];
  const cryptoPatterns = cryptoChartOverlayConfig.patterns
    ? (window.MoneyChartAnalysis?.detectCandlestickPatterns(klines) || []).filter(item => cryptoChartOverlayConfig.patternTypes?.[item.type] !== false)
    : [];
  renderMovingAverageValues('bn-chart-ma-values', klines, [7, 25]);
  const highs = klines.map(k => k.high), lows = klines.map(k => k.low);
  const {maxP,minP} = window.MoneyTradingChart?.priceRange(tradingWindow?.state,Math.min(...lows),Math.max(...highs)) || {maxP:Math.max(...highs),minP:Math.min(...lows)};
  const range = maxP - minP || 1;
  const maxV = Math.max(...klines.map(k => k.volume)) || 1;
  const cw = (W - padL - padR) / klines.length;
  // Price grid lines
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--border-light') || '#333';
  ctx.fillStyle = textColor;
  ctx.font = '10px sans-serif';
  for (let g = 0; g <= 4; g++) {
    const y = padT + (chartH / 4) * g;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillText((maxP - (range / 4) * g).toFixed(maxP > 1000 ? 0 : 2), 4, y + 4);
  }
  // Candles + volume
  klines.forEach((k, idx) => {
    const x = padL + idx * cw + cw / 2;
    const isUp = k.close >= k.open;
    const color = isUp ? green : red;
    // Candle body
    const yO = padT + chartH - ((k.open - minP) / range) * chartH;
    const yC = padT + chartH - ((k.close - minP) / range) * chartH;
    const bodyH = Math.max(1, Math.abs(yC - yO));
    ctx.fillStyle = color;
    ctx.fillRect(x - cw / 2 + 1, Math.min(yO, yC), Math.max(cw - 2, 2), bodyH);
    // Wick
    const yH = padT + chartH - ((k.high - minP) / range) * chartH;
    const yL = padT + chartH - ((k.low - minP) / range) * chartH;
    ctx.strokeStyle = color;
    ctx.beginPath(); ctx.moveTo(x, yH); ctx.lineTo(x, yL); ctx.stroke();
    // Volume bar
    const vh = (k.volume / maxV) * volH;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(x - cw / 2 + 1, volTop + volH - vh, Math.max(cw - 2, 2), vh);
    ctx.globalAlpha = 1;
  });
  // MA lines
  function calcMA(data, period) {
    return data.map((_, i) => {
      if (i < period - 1) return null;
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += data[j].close;
      return sum / period;
    });
  }
  function drawMALine(maValues, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    maValues.forEach((v, i) => {
      if (v === null) return;
      const x = padL + i * cw + cw / 2;
      const y = padT + chartH - ((v - minP) / range) * chartH;
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  drawMALine(calcMA(klines, 7), '#f59e0b');
  drawMALine(calcMA(klines, 25), '#8b5cf6');
  // Bollinger Bands
  const bb = calcBollinger(klines, 20, 2);
  function drawBandLine(values, color, dash) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    if (dash) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    let started = false;
    values.forEach((v, i) => {
      if (v === null) return;
      const x = padL + i * cw + cw / 2;
      const y = padT + chartH - ((v - minP) / range) * chartH;
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }
  drawBandLine(bb.upper, 'rgba(59,130,246,.5)');
  drawBandLine(bb.middle, 'rgba(156,163,175,.4)', true);
  drawBandLine(bb.lower, 'rgba(59,130,246,.5)');
  const cryptoPlotW = W - padL - padR;
  const cryptoMarkerBounds = { left: padL + 3, right: W - padR - 3, top: padT + 7, bottom: padT + chartH - 7 };
  const clampCryptoMarker = (value, low, high) => Math.max(low, Math.min(high, value));
  const cryptoLabels = [];
  const cryptoSignalLanes = new Map();
  const cryptoSignalPositions = new Map();
  ctx.save();
  ctx.beginPath(); ctx.rect(padL, padT, cryptoPlotW, chartH); ctx.clip();
  strategySignals.forEach((signal, signalIndex) => {
    const bar = klines[signal.index]; if (!bar) return;
    const x = clampCryptoMarker(padL + signal.index * cw + cw / 2, cryptoMarkerBounds.left, cryptoMarkerBounds.right);
    const key = `${signal.index}:${signal.side}`;
    const lane = cryptoSignalLanes.get(key) || 0;
    cryptoSignalLanes.set(key, lane + 1);
    const anchor = signal.side === 'buy' ? bar.low : bar.high;
    const rawY = padT + chartH - ((anchor - minP) / range) * chartH + (signal.side === 'buy' ? 14 : -14);
    const y = clampCryptoMarker(rawY + (signal.side === 'buy' ? -lane : lane) * 9, cryptoMarkerBounds.top, cryptoMarkerBounds.bottom);
    cryptoSignalPositions.set(signal, { x, y });
  });
  const cryptoSignalClusters = window.MoneyChartAnalysis?.clusterChartPointsByPixel?.(
    strategySignals.map(signal => ({ signal, ...(cryptoSignalPositions.get(signal) || {}) })), { radius: 14 },
  ) || strategySignals.map(signal => ({ ...(cryptoSignalPositions.get(signal) || {}), items: [{ signal }] }));
  cryptoSignalClusters.forEach((cluster, clusterIndex) => {
    const members = cluster.items.map(item => item.signal);
    const side = members.every(signal => signal.side === members[0]?.side) ? members[0]?.side : 'mixed';
    const color = side === 'buy' ? green : side === 'sell' ? red : '#f59e0b';
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
    if (members.length > 1) {
      ctx.arc(cluster.x, cluster.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b1020'; ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(members.length), cluster.x, cluster.y);
    } else {
      const signal = members[0];
      if (signal.side === 'buy') { ctx.moveTo(cluster.x, cluster.y - 7); ctx.lineTo(cluster.x - 5, cluster.y + 3); ctx.lineTo(cluster.x + 5, cluster.y + 3); }
      else { ctx.moveTo(cluster.x, cluster.y + 7); ctx.lineTo(cluster.x - 5, cluster.y - 3); ctx.lineTo(cluster.x + 5, cluster.y - 3); }
      ctx.closePath();
      if (signal.status === 'forming') { ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-secondary')?.trim() || '#111827'; ctx.fill(); ctx.stroke(); }
      else ctx.fill();
    }
    const label = members.length > 1 ? `${members.length}个点位` : members[0].label;
    ctx.font = 'bold 9px sans-serif';
    cryptoLabels.push({ id: `crypto-signal-${clusterIndex}`, label, x: cluster.x, y: clampCryptoMarker(cluster.y + (side === 'sell' ? -13 : 13), cryptoMarkerBounds.top, cryptoMarkerBounds.bottom), width: Math.min(ctx.measureText(label).width + 6, Math.max(16, cryptoPlotW - 4)), color });
  });
  const placedCryptoLabels = window.MoneyChartAnalysis?.layoutMarkerLabels(cryptoLabels, cryptoMarkerBounds, {
    height: 13, gap: 2, maxLanes: Math.max(1, Math.ceil(chartH / 15)),
  }) || [];
  canvas.moneyResearchLayout={market:'crypto',instrument:'crypto:binance:'+bnCurrentSymbol,timeframe:bnCurrentInterval,bounds:cryptoMarkerBounds,height:13,labels:placedCryptoLabels.map(({id,x,y,width,labelVisible})=>({id,x,y,width,labelVisible})),markers:[...cryptoSignalPositions].map(([signal,position])=>({id:signal.id,...position}))};
  placedCryptoLabels.forEach(item => {
    if (!item.labelVisible) return;
    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(12,16,28,.88)'; ctx.strokeText(item.label, item.x, item.y, Math.max(1, item.width - 4));
    ctx.lineWidth = 1; ctx.fillStyle = item.color; ctx.fillText(item.label, item.x, item.y, Math.max(1, item.width - 4));
  });
  ctx.restore();
  renderChartSignalMarkers('bn-chart-signal-markers', strategySignals, signal => {
    const point = cryptoSignalPositions.get(signal);
    return point ? { ...point, minX: cryptoMarkerBounds.left, maxX: cryptoMarkerBounds.right, minY: cryptoMarkerBounds.top, maxY: cryptoMarkerBounds.bottom } : null;
  });
  renderChartSignalList('bn-chart-signals', strategySignals, '当前周期未触发所选策略信号');
  renderChartPatternList('bn-chart-pattern-list', cryptoPatterns, '当前周期未识别到所选蜡烛形态');
  // Legend
  ctx.font = '10px sans-serif';
  ctx.fillStyle = '#f59e0b';
  ctx.fillText('MA7', padL + 5, padT + 12);
  ctx.fillStyle = '#8b5cf6';
  ctx.fillText('MA25', padL + 40, padT + 12);
function calcBollinger(data, period = 20, multiplier = 2) {
  const result = { upper: [], middle: [], lower: [] };
  if (data.length < period) return result;
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) {
      result.upper.push(null);
      result.middle.push(null);
      result.lower.push(null);
      continue;
    }
    const slice = data.slice(i - period + 1, i + 1).map(k => k.close);
    const sma = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((sum, v) => sum + Math.pow(v - sma, 2), 0) / period;
    const stdDev = Math.sqrt(variance);
    result.middle.push(sma);
    result.upper.push(sma + multiplier * stdDev);
    result.lower.push(sma - multiplier * stdDev);
  }
  return result;
}
  // Current price line (dashed white/gold)
  if (klines.length > 0 && !window.MoneyTradingChart) {
    const lastPrice = klines[klines.length-1].close;
    if (lastPrice >= minP && lastPrice <= maxP) {
      const y = padT + chartH - ((lastPrice - minP) / range) * chartH;
      ctx.strokeStyle = '#f59e0b';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.setLineDash([]);
      // Price tag on right side
      ctx.fillStyle = '#f59e0b';
      ctx.font = 'bold 10px sans-serif';
      const priceLabel = lastPrice.toFixed(maxP > 1000 ? 0 : 2);
      const labelWidth = ctx.measureText(priceLabel).width + 8;
      ctx.fillRect(W - padR - labelWidth, y - 7, labelWidth, 14);
      ctx.fillStyle = '#000';
      ctx.fillText(priceLabel, W - padR - labelWidth + 4, y + 4);
    }
  }
  if (cryptoChartOverlayConfig.supportResistance && pivotData) {
    const geometry = { W, H, padL, padR, padT, priceH: chartH, minP, maxP };
    const lines = window.MoneyTradingChart?.supportResistanceLineLayout(pivotData, geometry) || [];
    window.MoneyTradingChart?.drawSupportResistance(ctx, lines, geometry);
  }
  // Price Alert Lines
  if (typeof bnActiveAlerts !== 'undefined' && bnActiveAlerts.length > 0) {
    bnActiveAlerts.forEach(alert => {
      if (alert.price < minP || alert.price > maxP) return;
      const y = padT + chartH - ((alert.price - minP) / range) * chartH;
      const color = alert.direction === 'ABOVE' ? '#ef4444' : '#22c55e';
      ctx.strokeStyle = color;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.setLineDash([]);
      // Label
      ctx.fillStyle = color;
      ctx.font = 'bold 10px sans-serif';
      const label = (alert.direction === 'ABOVE' ? '↑' : '↓') + ' ' + alert.price.toFixed(maxP > 1000 ? 0 : 2);
      ctx.fillText(label, W - padR - ctx.measureText(label).width - 5, y - 3);
    });
  }
  // Time labels
  ctx.fillStyle = textColor;
  window.MoneyTradingChart?.drawTimeAxis(ctx,klines,{W,padL,padR},{interval:bnCurrentInterval,exchangeTimeZone:'UTC'},window.MoneyTradingChart.snapshotView(canvas)||{},H-25);
  window.MoneyTradingChart?.decorate(canvas, {...canvas.moneySourceMetadata,alertContext:{market:'crypto',instrument:'crypto:binance:'+bnCurrentSymbol},identity:bnCurrentSymbol+'|'+bnCurrentInterval,canvas,full:tradingFull,rows:klines,interval:bnCurrentInterval,exchangeTimeZone:'UTC',ma:[7,25],volumeUnit:'基础币',interactive:!window.cryptoMoneyKLine?.timer,retry:signal=>loadBinanceKlines({signal}),loadEarlier:loadEarlierCryptoKline,geometry:{W,H,padL,padR,padT,priceH:chartH,minP,maxP},redraw:()=>drawCandles(canvas,bnKlineData)});
  renderChartPatternMarkers('bn-chart-patterns', cryptoPatterns, item => {
    const bar = klines[item.index];
    if (!bar) return null;
    const x = padL + item.index * cw + cw / 2;
    const highY = padT + chartH - ((bar.high - minP) / range) * chartH;
    const lowY = padT + chartH - ((bar.low - minP) / range) * chartH;
    return {
      x, y: item.direction === 'bearish' ? highY - 24 : lowY + 8,
      minX: padL + 2, maxX: W - padR - 2, minY: padT + 2, maxY: padT + chartH - 2,
    };
  });
}
let bnKlineController = null;
let bnDepthController = null;
let bnTradesController = null;
let bnKlineRequestRevision = 0;
let bnKlineContextRevision = 0;
async function loadBinanceKlines(options = {}) {
  if (document.hidden || activeMarketScope !== 'crypto' || activeWorkspaceId !== 'crypto-quotes') return;
  const live = options.live === true;
  const initialRows = bnKlineData;
  if (!live) { bnKlineContextRevision++; window.MoneyLiveKline?.stop(); }
  if (bnKlineController) bnKlineController.abort();
  const controller = new AbortController(); bnKlineController = controller;
  const cancel = () => controller.abort();
  if (options.signal) { if (options.signal.aborted) { controller.abort(); return; } options.signal.addEventListener('abort', cancel, { once: true }); }
  const revision = ++bnKlineRequestRevision, symbol = bnCurrentSymbol, interval = bnCurrentInterval;
  const scopeToken = marketScopeRequestToken();
  const titleEl = document.getElementById('bn-chart-title');
  const canvas = document.getElementById('bn-candlestick');
  if (!canvas) { options.signal?.removeEventListener('abort', cancel); return; }
  const current = () => !controller.signal.aborted && revision === bnKlineRequestRevision && symbol === bnCurrentSymbol && interval === bnCurrentInterval && isCurrentMarketScopeToken(scopeToken) && activeWorkspaceId === 'crypto-quotes' && !document.hidden && canvas.isConnected !== false && document.getElementById('bn-candlestick') === canvas;
  if (titleEl) {
      titleEl.textContent = bnCurrentSymbol.replace('USDT','/USDT') + ' · ' + bnCurrentInterval.toUpperCase();
    }
  try {
    const startedAt=performance.now(),res = await fetch('/api/binance/klines?symbol=' + symbol + '&interval=' + interval + '&limit=80', { signal: controller.signal }),headersAt=performance.now();
    const data = await res.json().catch(error => {
      if (current() && !live) window.MoneyReadRecovery?.observe('crypto',symbol+'|'+interval,false,()=>current() && loadBinanceKlines(),res.status,res.headers?.get('retry-after'));
      throw Object.assign(error,{observed:true});
    }),requestTiming={prefetched:false,waitMs:headersAt-startedAt,decodeMs:performance.now()-headersAt,requestId:res.headers.get('x-request-id')};
    if (!current()) return;
    if (live && bnKlineData !== initialRows) return; // A newer push supersedes an in-flight REST snapshot.
    if (!live) window.MoneyReadRecovery?.observe('crypto', symbol + '|' + interval, res.ok && data.success, () => current() && loadBinanceKlines(), res.status, res.headers?.get('retry-after'), !data.data?.length);
    if (!data.success || !data.data?.length) {
      window.MoneyLiveKline?.note('crypto', (data.reason || '来源不可用') + (live ? ' · 保留最后快照（缓存）' : ' · 暂无K线'));
      if (!live) { bnKlineData = []; window.MoneyTradingChart?.clear(canvas);window.MoneyTradingChart?.showSourceState?.(canvas,{identity:symbol+'|'+interval,source:data.source,fetchedAt:data.updatedAt||null,sourceTime:data.sourceTime||null,retrievedAt:Date.now(),dataStatus:data.success?'empty':'failed',reason:data.reason||data.error||'',retry:signal=>loadBinanceKlines({signal})}); const ctx = canvas.getContext('2d'); ctx.clearRect(0,0,canvas.width,canvas.height); }
      return;
    }
    bnKlineData = live && window.MoneyTradingChart?.mergeHistory ? window.MoneyTradingChart.mergeHistory(bnKlineData,data.data) : data.data;
    canvas.moneySourceMetadata={connection:'snapshot',sourceTime:data.sourceTime?Date.parse(data.sourceTime):null,fetchedAt:data.updatedAt||null,reason:data.reason||'',retrievedAt:Date.now(),dataStatus:data.dataStatus||'unknown',source:data.source||'Binance Public K线',requestTiming,providerTelemetry:data.providerTelemetry||null};
    if (live) window.MoneyLiveKline?.note('crypto', 'REST 降级快照 · ' + (data.dataStatus || '状态未知') + ' · 来源时间 ' + (data.updatedAt ? formatChartTime(data.updatedAt) : '未知'));
    drawCandles(canvas, bnKlineData);
    const rsiCanvas = document.getElementById('bn-rsi');
    if (rsiCanvas) {
      drawRSI(rsiCanvas, bnKlineData);
      updateSignalBadge();
      const macdCanvas = document.getElementById('bn-macd');
      if (macdCanvas) drawMACD(macdCanvas, bnKlineData);
    }
    if (!live) loadAlertsForChart().then(() => { if (current()) drawCandles(canvas, bnKlineData); });
  } catch(e) {
    if (current()) {
      window.MoneyLiveKline?.note('crypto', '来源请求失败 · 保留最后可用快照');
      if (!live && !e.observed && (e instanceof TypeError || e instanceof SyntaxError))
        window.MoneyReadRecovery?.observe('crypto', symbol + '|' + interval, false, () => current() && loadBinanceKlines());
    }
  }
  finally { options.signal?.removeEventListener('abort', cancel); if (!live && current()) window.MoneyLiveKline?.sync(); }
}
async function loadEarlierCryptoKline(signal) {
  const symbol=bnCurrentSymbol,interval=bnCurrentInterval,revision=bnKlineContextRevision,before=bnKlineData[0]?.time;
  if(!before||document.hidden||window.cryptoMoneyKLine?.timer)return '当前回放或无数据，不能加载来源历史';
  const response=await fetch('/api/binance/klines?'+new URLSearchParams({symbol,interval,limit:'200',before:String(before)}),{signal}),body=await response.json();
  if(signal.aborted||revision!==bnKlineContextRevision||symbol!==bnCurrentSymbol||interval!==bnCurrentInterval||document.getElementById('market-workspace-shell')?.dataset.marketScope!=='crypto')return;
  if(!response.ok||!body.success||body.market!=='crypto'||body.instrument!=='crypto:binance:'+symbol||body.timeframe!==interval)throw Error(body.reason||body.error||'来源历史身份或周期不一致');
  const count=bnKlineData.length;bnKlineData=window.MoneyTradingChart.mergeHistory(bnKlineData,body.data,before);
  drawCandles(document.getElementById('bn-candlestick'),bnKlineData);drawRSI(document.getElementById('bn-rsi'),bnKlineData);drawMACD(document.getElementById('bn-macd'),bnKlineData);
  return bnKlineData.length>count?'已加载更早记录 · '+body.source+' · 缺口不补值':'来源在请求区间没有更早有效记录；保留当前图表（最多2000根）';
}
async function loadBinanceDepth() {
  if (document.hidden || activeMarketScope !== 'crypto' || activeWorkspaceId !== 'crypto-quotes') return;
  const el = document.getElementById('bn-depth');
  if (!el) return;
  bnDepthController?.abort();
  const controller = new AbortController(), symbol = bnCurrentSymbol, token = marketScopeRequestToken();
  bnDepthController = controller;
  try {
    const res = await fetch('/api/binance/depth?symbol=' + symbol + '&limit=10', { signal: controller.signal });
    const data = await res.json();
    if (controller.signal.aborted || bnDepthController !== controller || symbol !== bnCurrentSymbol || !isCurrentMarketScopeToken(token) || activeWorkspaceId !== 'crypto-quotes' || document.hidden || el.isConnected === false || document.getElementById('bn-depth') !== el) return;
    if (!data.success || !data.data) { el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;">暂无数据</div>'; return; }
    const { bids, asks } = data.data;
    const maxQty = Math.max(...bids.map(b => b[1]), ...asks.map(a => a[1]));
    let h = '';
    // Asks (sell orders, highest first)
    [...asks].reverse().slice(0, 5).forEach(([p, q]) => {
      const w = (q / maxQty * 100).toFixed(0);
      h += '<div class="depth-row"><span style="color:#ef4444;">' + p.toFixed(p>100?1:4) + '</span><span>' + q.toFixed(3) + '</span><div style="position:absolute;right:0;top:0;height:100%;width:'+w+'%;background:rgba(239,68,68,.08);"></div></div>';
    });
    // Spread
    if (asks.length && bids.length) {
      const spread = asks[0][0] - bids[0][0];
      h += '<div style="text-align:center;font-size:11px;font-weight:700;padding:4px 0;color:var(--text-primary);border-top:1px solid var(--border);border-bottom:1px solid var(--border);margin:2px 0;">' + asks[0][0].toFixed(2) + '</div>';
    }
    // Bids
    bids.slice(0, 5).forEach(([p, q]) => {
      h += '<div class="depth-row"><span style="color:#22c55e;">' + p.toFixed(p>100?1:4) + '</span><span>' + q.toFixed(3) + '</span></div>';
    });
    el.innerHTML = h;
    // Draw depth area chart
    drawDepthChart(bids, asks);
  } catch(e) {}
  finally { if (bnDepthController === controller) bnDepthController = null; }
}
function drawDepthChart(bids, asks) {
  const canvas = document.getElementById('bn-depth-chart');
  if (!canvas || !bids?.length || !asks?.length) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  // Calculate cumulative volumes
  let cumBid = 0;
  const bidPoints = bids.map(([p, q]) => ({ p, cum: cumBid += q }));
  let cumAsk = 0;
  const askPoints = asks.map(([p, q]) => ({ p, cum: cumAsk += q })).reverse();
  const maxCum = Math.max(cumBid, cumAsk);
  const minP = asks[asks.length-1][0], maxP = bids[0][0];
  const range = maxP - minP || 1;
  // Draw bid area (green)
  ctx.fillStyle = 'rgba(34,197,94,.25)';
  ctx.beginPath();
  ctx.moveTo(W/2, H);
  bidPoints.forEach(pt => {
    const x = W/2 + ((maxP - pt.p) / range) * (W/2);
    const y = H - (pt.cum / maxCum) * (H - 10);
    ctx.lineTo(x, y);
  });
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  // Draw ask area (red)
  ctx.fillStyle = 'rgba(239,68,68,.25)';
  ctx.beginPath();
  ctx.moveTo(W/2, H);
  askPoints.forEach(pt => {
    const x = W/2 - ((pt.p - minP) / range) * (W/2);
    const y = H - (pt.cum / maxCum) * (H - 10);
    ctx.lineTo(x, y);
  });
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
  // Mid line
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--border')?.trim() || '#555';
  ctx.setLineDash([3,3]);
  ctx.beginPath(); ctx.moveTo(W/2, 0); ctx.lineTo(W/2, H); ctx.stroke();
  ctx.setLineDash([]);
}
async function loadBinanceTrades() {
  if (document.hidden || activeMarketScope !== 'crypto' || activeWorkspaceId !== 'crypto-quotes') return;
  const el = document.getElementById('bn-trades');
  if (!el) return;
  bnTradesController?.abort();
  const controller = new AbortController(), symbol = bnCurrentSymbol, token = marketScopeRequestToken();
  bnTradesController = controller;
  try {
    const res = await fetch('/api/binance/trades?symbol=' + symbol + '&limit=10', { signal: controller.signal });
    const data = await res.json();
    if (controller.signal.aborted || bnTradesController !== controller || symbol !== bnCurrentSymbol || !isCurrentMarketScopeToken(token) || activeWorkspaceId !== 'crypto-quotes' || document.hidden || el.isConnected === false || document.getElementById('bn-trades') !== el) return;
    if (!data.success || !data.data?.length) { el.innerHTML = '<div style="color:var(--text-secondary);font-size:12px;">暂无数据</div>'; return; }
    let h = data.data.reverse().map(t => {
      const cls = t.isBuyerMaker ? 'bn-down' : 'bn-up';
      const side = t.isBuyerMaker ? '卖' : '买';
      const time = new Date(t.time).toLocaleTimeString('zh-CN',{hour12:false});
      return '<div class="trade-row"><span class="' + cls + '" style="font-weight:600;">' + side + '</span><span>' + t.price.toFixed(t.price>100?1:4) + '</span><span>' + t.qty.toFixed(4) + '</span><span style="color:var(--text-secondary);">' + time + '</span></div>';
    }).join('');
    el.innerHTML = h;
  } catch(e) {}
  finally { if (bnTradesController === controller) bnTradesController = null; }
}
async function loadMovers() {
  try {
    const res = await fetch('/api/binance/movers');
    const data = await res.json();
    if (!data.success || !data.data) return;
    const { gainers, losers } = data.data;
    const renderList = (items) => items.map(t =>
      '<div class="mover-row"><span style="font-weight:600;">' + t.symbol.replace('USDT','') + '</span>' +
      '<span>$' + (t.price>=100?t.price.toFixed(0):t.price.toFixed(4)) + '</span>' +
      '<span class="' + (t.changePct>=0?'bn-up':'bn-down') + '" style="font-weight:700;">' + (t.changePct>=0?'+':'') + t.changePct.toFixed(2) + '%</span></div>'
    ).join('');
    const gEl = document.getElementById('bn-gainers');
    const lEl = document.getElementById('bn-losers');
    if (gEl) gEl.innerHTML = renderList(gainers) || '<div style="font-size:12px;color:var(--text-secondary);">暂无数据</div>';
    if (lEl) lEl.innerHTML = renderList(losers) || '<div style="font-size:12px;color:var(--text-secondary);">暂无数据</div>';
  } catch(e) {}
}
// --- Market Sentiment & Heatmap ---
async function loadSentiment() {
  const el = document.getElementById('bn-fng');
  if (!el) return;
  try {
    const res = await fetch('/api/sentiment');
    const data = await res.json();
    if (!data.success || !data.data?.length) { el.innerHTML = ''; return; }
    const latest = data.data[0];
    const val = parseInt(latest.value);
    let color = '#22c55e';
    if (latest.value_classification.includes('Fear')) color = '#ef4444';
    else if (latest.value_classification.includes('Neutral')) color = '#eab308';
    el.innerHTML = '<div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px;">' + '恐惧贪婪指数' + '</div>' +
      '<div style="font-size:28px;font-weight:900;">' + val + '</div>' +
      '<span class="fng-badge" style="background:' + color + ';">' + latest.value_classification + '</span>';
  } catch(e) { if(el) el.innerHTML = ''; }
}
async function loadHeatmap() {
  const el = document.getElementById('bn-heatmap');
  if (!el) return;
  try {
    const res = await fetch('/api/heatmap');
    const data = await res.json();
    if (!data.success || !data.data?.heatmap) { el.innerHTML = ''; return; }
    el.innerHTML = data.data.heatmap.map(t => {
      const pct = t.changePct || 0;
      const intensity = Math.min(Math.abs(pct) / 5, 1);
      const bg = pct >= 0 ? 'rgba(34,197,94,' + (0.15 + intensity * 0.75) + ')' : 'rgba(239,68,68,' + (0.15 + intensity * 0.75) + ')';
      return '<div class="heat-cell" style="background:' + bg + '" onclick="bnSetSymbol(' + "'" + '+t.symbol+' + "'" + ')" title="' + t.symbol + '">' +
        '<div class="heat-sym">' + t.symbol.replace('USDT','') + '</div>' +
        '<div class="heat-pct">' + (pct>=0?'+':'') + pct.toFixed(2) + '%</div></div>';
    }).join('');
  } catch(e) {}
}
function calcRSI(data, period = 14) {
  if (data.length < period + 1) return [];
  const gains = [], losses = [];
  for (let i = 1; i < data.length; i++) {
    const diff = data[i].close - data[i-1].close;
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }
  const rsi = new Array(data.length).fill(null);
  let avgGain = gains.slice(0, period).reduce((a,b) => a+b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a,b) => a+b, 0) / period;
  rsi[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain/avgLoss));
  for (let i = period + 1; i < data.length; i++) {
    avgGain = (avgGain * (period-1) + gains[i-1]) / period;
    avgLoss = (avgLoss * (period-1) + losses[i-1]) / period;
    rsi[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain/avgLoss));
  }
  return rsi;
}
function drawRSI(canvas, klines) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const padL = 60, padR = 10;
  ctx.clearRect(0, 0, W, H);
  const rsiValues = calcRSI(klines, 14);
  if (!rsiValues.length) return;
  const cs = getComputedStyle(document.documentElement);
  const textColor = cs.getPropertyValue('--text-secondary')?.trim() || '#888';
  const gridColor = cs.getPropertyValue('--border-light')?.trim() || '#333';
  // Grid lines at 30, 50, 70
  [30, 50, 70].forEach(level => {
    const y = H - ((level / 100) * (H - 10));
    ctx.strokeStyle = level === 50 ? gridColor : (level >= 70 ? 'rgba(239,68,68,.15)' : level <= 30 ? 'rgba(34,197,94,.15)' : gridColor);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W-padR, y); ctx.stroke();
    ctx.fillStyle = textColor;
    ctx.font = '9px sans-serif';
    ctx.fillText(String(level), 4, y + 3);
  });
  const cw = (W - padL - padR) / klines.length;
  // Draw RSI line
  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  let started = false;
  rsiValues.forEach((v, i) => {
    if (v === null) return;
    const x = padL + i * cw + cw / 2;
    const y = H - ((v / 100) * (H - 10));
    if (!started) { ctx.moveTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.lineWidth = 1;
  // Update RSI value display
  const lastRsi = rsiValues[rsiValues.length - 1];
  if (lastRsi !== null) {
    const el = document.getElementById('bn-rsi-value');
    if (el) {
      let color = '#22c55e'; // oversold
      if (lastRsi > 70) color = '#ef4444';
      else if (lastRsi > 50) color = '#f59e0b';
      el.textContent = lastRsi.toFixed(1);
      el.style.color = color;
    }
  }
}
function updateSignalBadge() {
  const rsiVal = document.getElementById('bn-rsi-value')?.textContent;
  if (!rsiVal || rsiVal === '') return;
  const num = parseFloat(rsiVal);
  if (isNaN(num)) return;
  const titleEl = document.getElementById('bn-chart-title');
  if (!titleEl) return;
  let signalHtml = '';
  if (num <= 30) signalHtml = '<span class="signal-badge signal-buy">买入信号</span>';
  else if (num >= 70) signalHtml = '<span class="signal-badge signal-sell">卖出信号</span>';
  else signalHtml = '<span class="signal-badge signal-neutral">中性</span>';
  titleEl.querySelectorAll('.signal-badge').forEach(b => b.remove());
  titleEl.insertAdjacentHTML('beforeend', signalHtml);
}
let bnMtfTimer = null;
function renderMTF(results) {
  const el = document.getElementById('bn-mtf-grid');
  if (!el) return;
  const tfs = ['1m','5m','15m','1h','4h','1d'];
  el.innerHTML = tfs.map(tf => {
    const r = results[tf];
    if (!r) return '<div style="padding:6px 10px;border-radius:8px;background:var(--border-light);font-size:12px;color:var(--text-secondary);">' + tf.toUpperCase() + '</div>';
    const bg = r.trend === 'bullish' ? 'rgba(34,197,94,.15)' : r.trend === 'bearish' ? 'rgba(239,68,68,.15)' : 'var(--border-light)';
    const color = r.trend === 'bullish' ? '#22c55e' : r.trend === 'bearish' ? '#ef4444' : 'var(--text-secondary)';
    const icon = r.trend === 'bullish' ? '▲' : r.trend === 'bearish' ? '▼' : '—';
    return '<div style="padding:6px 10px;border-radius:8px;background:' + bg + ';font-size:12px;">' +
      '<span style="color:var(--text-secondary);margin-right:4px;">' + tf.toUpperCase() + '</span>' +
      '<span style="color:' + color + ';font-weight:700;">' + icon + '</span></div>';
  }).join('');
}
async function loadMTF() {
  const results = {};
  const tfs = ['1m','5m','15m','1h','4h','1d'];
  await Promise.all(tfs.map(async (tf) => {
    try {
      const res = await fetch('/api/binance/klines?symbol=' + bnCurrentSymbol + '&interval=' + tf + '&limit=30');
      const data = await res.json();
      if (!data.success || !data.data?.length) return;
      const klines = data.data;
      // Simple trend: close vs MA7
      const closes = klines.map(k => k.close);
      const ma7 = closes.slice(-7).reduce((a,b) => a+b, 0) / 7;
      const current = closes[closes.length-1];
      results[tf] = { trend: current > ma7 ? 'bullish' : current < ma7 ? 'bearish' : 'neutral', pct: ((current - ma7)/ma7*100).toFixed(2) };
    } catch(e) {}
  }));
  renderMTF(results);
}
function bnFilterSymbols() {
  const query = document.getElementById('bn-search')?.value?.toUpperCase() || '';
  const select = document.getElementById('bn-symbol');
  if (!select) return;
  Array.from(select.options).forEach(opt => {
    opt.style.display = (opt.value.includes(query) || opt.textContent.toUpperCase().includes(query)) ? '' : 'none';
  });
}
async function loadAlertsForChart() {
  try {
    const res = await fetch('/api/alerts');
    const data = await res.json();
    if (data.success && data.data) {
      bnActiveAlerts = data.data.filter(a => !a.triggered && a.symbol === bnCurrentSymbol)
        .map(a => ({ price: parseFloat(a.price), direction: a.direction }));
    } else { bnActiveAlerts = []; }
  } catch(e) { bnActiveAlerts = []; }
}
// --- Quick Trade ---
let qtSide = 'BUY';
let qtSymbol = '';
function openQuickTrade(symbol) {
  qtSymbol = symbol || bnCurrentSymbol;
  document.getElementById('qt-symbol').textContent = qtSymbol.replace('USDT','/USDT');
  fetch('/api/binance/price/' + qtSymbol).then(r=>r.json()).then(d => {
    if (d.success && d.data) document.getElementById('qt-price').textContent = '$' + d.data.price.toFixed(2);
  }).catch(()=>{});
  qtSetSide('BUY');
  document.getElementById('qt-modal').style.display = 'flex';
}
function closeQuickTrade() { document.getElementById('qt-modal').style.display = 'none'; }
function qtSetSide(s) {
  qtSide = s;
  document.getElementById('qt-buy').classList.toggle('qt-active-buy', s==='BUY');
  document.getElementById('qt-sell').classList.toggle('qt-active-sell', s==='SELL');
}
async function executeQuickTrade() {
  const amount = parseFloat(document.getElementById('qt-amount')?.value) || 0;
  if (amount <= 0) { showToast('请输入有效金额','error'); return; }
  try {
    const res = await fetch('/api/binance/paper-trade', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ symbol: qtSymbol, side: qtSide, amountUsd: amount })
    });
    const d = await res.json();
    if (d.success) {
      showToast('✔ ' + (qtSide==='BUY'?'买入':'卖出') + ' ' + qtSymbol + ' $' + amount, 'success');
      closeQuickTrade();
    } else showToast(d.message || '失败', 'error');
  } catch(e) { showToast('连接失败', 'error'); }
}
async function showCryptoPositions() {
  try {
    const res = await fetch('/api/binance/paper-positions');
    const d = await res.json();
    const listEl = document.getElementById('cp-positions-list');
    if (!listEl) return;
    if (!d.success || !d.data?.length) { listEl.innerHTML = '<div style="color:var(--text-secondary);text-align:center;padding:20px;">暂无持仓</div>'; }
    else {
      listEl.innerHTML = d.data.map(p => {
        const pnlCls = p.pnl >= 0 ? 'bn-up' : 'bn-down';
        return '<div style="padding:10px;border-bottom:1px solid var(--border-light);">' +
          '<div style="display:flex;justify-content:space-between;"><span style="font-weight:700;">' + p.symbol.replace('USDT','') + '</span>' +
          '<span class="' + pnlCls + '" style="font-weight:700;">' + (p.pnl>=0?'+':'') + '$' + p.pnl.toFixed(2) + '</span></div>' +
          '<div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">' + p.side + ' @ $' + p.entryPrice.toFixed(2) + ' → $' + p.currentPrice?.toFixed(2) + ' | $' + p.amountUsd + '</div></div>';
      }).join('');
    }
    document.getElementById('cp-positions-modal').style.display = 'flex';
  } catch(e) {}
}
// --- Watchlist / Favorites ---
let bnFavorites = JSON.parse(localStorage.getItem('bnFavorites') || '[]');
function toggleFavorite(sym) {
  event.stopPropagation();
  if (bnFavorites.includes(sym)) {
    bnFavorites = bnFavorites.filter(s => s !== sym);
    showToast(sym.replace('USDT','') + ' 已从自选中移除', 'info');
  } else {
    bnFavorites.push(sym);
    showToast('⭐ ' + sym.replace('USDT','') + ' 已加入自选', 'success');
  }
  localStorage.setItem('bnFavorites', JSON.stringify(bnFavorites));
  loadBinancePrices(); // Re-render with new sort
}
function isFavorite(sym) { return bnFavorites.includes(sym); }
async function loadPortfolioSummary() {
  const el = document.getElementById('cp-summary');
  if (!el) return;
  try {
    const res = await fetch('/api/binance/paper-positions');
    const d = await res.json();
    if (!d.success || !d.data || !d.data.length) { el.innerHTML = ''; return; }
    const positions = d.data;
    const totalPnl = positions.reduce((sum, p) => sum + (p.pnl || 0), 0);
    const wins = positions.filter(p => p.pnl > 0).length;
    const winRate = Math.round((wins / positions.length) * 100);
    el.innerHTML =
      '<div style="grid-column:1/-1;font-weight:700;font-size:13px;">\u{1F4CA} \u6A21\u62DF\u4EA4\u6613</div>' +
      '<div style="background:var(--bg-card);border-radius:10px;padding:10px;border:1px solid var(--border);">' +
      '<div style="font-size:11px;color:var(--text-secondary);">\u6301\u4ED3</div>' +
      '<div style="font-size:16px;font-weight:800;">' + positions.length + '</div></div>' +
      '<div style="background:var(--bg-card);border-radius:10px;padding:10px;border:1px solid var(--border);">' +
      '<div style="font-size:11px;color:var(--text-secondary);">\u603B\u76C8\u4E8F</div>' +
      '<div style="font-size:16px;font-weight:800;color:' + (totalPnl >= 0 ? '#22c55e' : '#ef4444') + ';">$' + totalPnl.toFixed(2) + '</div></div>' +
      '<div style="background:var(--bg-card);border-radius:10px;padding:10px;border:1px solid var(--border);">' +
      '<div style="font-size:11px;color:var(--text-secondary);">\u80DC\u7387</div>' +
      '<div style="font-size:16px;font-weight:800;">' + winRate + '%</div></div>';
  } catch(e) {}
}
// --- Chart Hover Crosshair + Tooltip ---
function initCryptoChartHover() {
  const canvas = document.getElementById('bn-candlestick');
  if (!canvas || canvas.dataset.chartHoverBound === 'true') return;
  canvas.dataset.chartHoverBound = 'true';
  let overlayCanvas = null;
  function getOverlay() {
    if (overlayCanvas) return overlayCanvas;
    overlayCanvas = document.createElement('canvas');
    overlayCanvas.width = canvas.width;
    overlayCanvas.height = canvas.height;
    overlayCanvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:auto;pointer-events:none;';
    canvas.parentElement.style.position = 'relative';
    canvas.parentElement.appendChild(overlayCanvas);
    return overlayCanvas;
  }
  function clearOverlay() {
    const oc = getOverlay();
    const ctx = oc.getContext('2d');
    ctx.clearRect(0, 0, oc.width, oc.height);
    document.getElementById('bn-hover-tip').style.display = 'none';
  }
  function drawCrosshair(x, y) {
    const oc = getOverlay();
    const ctx = oc.getContext('2d');
    ctx.clearRect(0, 0, oc.width, oc.height);
    // Crosshair lines
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-secondary')?.trim() || '#888';
    ctx.setLineDash([4,4]);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, oc.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(60, y); ctx.lineTo(oc.width-10, y); ctx.stroke();
    ctx.setLineDash([]);
  }
  function showTip(candleIdx, mouseX, mouseY) {
    if (!bnKlineData || !bnKlineData[candleIdx]) return;
    const k = bnKlineData[candleIdx];
    const isUp = k.close >= k.open;
    const color = isUp ? '#22c55e' : '#ef4444';
    const arrow = isUp ? '↑' : '↓';
    const tip = document.getElementById('bn-hover-tip');
    if (!tip) return;
    const time = new Date(k.time);
    const timeStr = time.toLocaleDateString('zh-CN',{month:'short',day:'numeric'}) + ' ' +
                    time.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
    tip.innerHTML =
      '<div style="font-weight:700;margin-bottom:4px;">' + timeStr + '</div>' +
      '<div><span style="color:var(--text-secondary);">\u5F00</span> <span style="font-weight:600;">$' + k.open.toFixed(k.open>100?1:4) + '</span></div>' +
      '<div><span style="color:var(--text-secondary);">\u9AD8</span> <span style="font-weight:600;">$' + k.high.toFixed(k.high>100?1:4) + '</span></div>' +
      '<div><span style="color:var(--text-secondary);">\u4F4E</span> <span style="font-weight:600;">$' + k.low.toFixed(k.low>100?1:4) + '</span></div>' +
      '<div><span style="color:var(--text-secondary);">\u6536</span> <span style="font-weight:600;color:' + color + ';">' + arrow + '$' + k.close.toFixed(k.close>100?1:4) + '</span></div>' +
      '<div><span style="color:var(--text-secondary);">\u91CF</span> <span>' + (k.volume/1000).toFixed(1) + 'K</span></div>';
    tip.style.display = 'block';
    // Position near cursor but keep in bounds
    const container = canvas.parentElement;
    const rect = container.getBoundingClientRect();
    let left = mouseX + 15;
    if (left + 140 > rect.width) left = mouseX - 150;
    tip.style.left = Math.max(0,left) + 'px';
    tip.style.top = Math.max(0,mouseY - 40) + 'px';
  }
  canvas.addEventListener('mousemove', (e) => {
    if (!bnKlineData?.length) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * (canvas.height / rect.height);
    const padL = 60, padR = 10;
    if (x < padL || x > canvas.width - padR) { clearOverlay(); return; }
    const cw = (canvas.width - padL - padR) / bnKlineData.length;
    const idx = Math.floor((x - padL) / cw);
    if (idx < 0 || idx >= bnKlineData.length) { clearOverlay(); return; }
    drawCrosshair(x, y);
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    showTip(idx, relX, relY);
  });
  canvas.addEventListener('mouseleave', () => clearOverlay());
}
// --- Stock Market ---
function stockEscapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}
function stockSearchDebounce() {
  clearTimeout(window._stockSearchTimer);
  window._stockSearchTimer = setTimeout(() => loadStockSearch(), 500);
}

const CRYPTO_QUICK_SYMBOLS = Object.freeze([['BTCUSDT', '比特币'], ['ETHUSDT', '以太坊'], ['SOLUSDT', 'SOL'], ['BNBUSDT', 'BNB']]);

function renderCryptoLibraryQuick() {
  const element = document.getElementById('crypto-library-quick');
  if (!element) return;
  element.innerHTML = CRYPTO_QUICK_SYMBOLS.map(([symbol, name]) => `
    <button type="button" class="stock-library-item" onclick="selectCryptoFromInstrumentLibrary('${stockEscapeHtml(symbol)}','${stockEscapeHtml(name)}')">
      <strong>${stockEscapeHtml(symbol)}</strong><small>${stockEscapeHtml(name)}</small>
    </button>`).join('');
  const selected = String(window._cryptoSelectedSymbol || '').toUpperCase();
  element.querySelectorAll('.stock-library-item').forEach(btn => btn.classList.toggle('active', btn.textContent.includes(selected)));
}

function selectCryptoFromInstrumentLibrary(symbol, name) {
    const normalized = String(symbol || '').trim().toUpperCase();
    if (activeMarketScope !== 'crypto') return;
    const displayName = name || normalized;
    window._cryptoSelectedSymbol = normalized;

    // update quick DOM class active
    renderCryptoLibraryQuick();

    // update current library card
    const currentContainer = document.getElementById('crypto-library-current-symbol');
    if (currentContainer) currentContainer.textContent = normalized;

    // Set central instrument
    setWorkspaceInstrument(normalized);

    if (!loadActiveWorkspaceInstrument()) {
        activeWorkspaceId = 'crypto-quotes';
        syncWorkspaceContextUrl();
        const groups = workspaceNavigationState.get(activeMarketScope)?.groups || workspaceFallbackNavigation(activeMarketScope);
        renderWorkspaceMenu(groups);
        applyWorkspaceView();
        showTab('crypto', null, { scopeAlreadySynced: true });

        // Sync center KLine & Title
        if (typeof bnSetSymbol === 'function') {
            bnSetSymbol(normalized);
        }
    }
}

function renderOptionsLibraryQuick() {
  const element = document.getElementById('options-library-quick');
  if (!element) return;
  element.replaceChildren();
  for (const symbol of ['SPY', 'QQQ', 'AAPL', 'NVDA']) {
    const button = document.createElement('button');
    button.className = 'stock-library-item';
    button.type = 'button';
    const title = document.createElement('strong');
    title.textContent = symbol;
    const hint = document.createElement('small');
    hint.textContent = '查看真实期权链；非合约报价';
    button.append(title, hint);
    button.addEventListener('click', () => selectOptionLibraryAsset(symbol));
    element.append(button);
  }
}

const PREDICTION_LIBRARY_TIMEOUT_MS = 10_000;
let predictionLibraryLoadPromise = null;
function showPredictionLibraryStatus(element, message) {
  const status = document.createElement('div');
  status.className = 'empty-tip';
  status.textContent = message;
  const retry = document.createElement('button');
  retry.id = 'prediction-library-retry';
  retry.className = 'tab';
  retry.type = 'button';
  retry.setAttribute('aria-label', '重试加载预测事件');
  retry.textContent = '重试';
  retry.addEventListener('click', () => { void renderPredictionLibraryQuick(); });
  element.replaceChildren(status, retry);
}
function renderPredictionLibraryQuick() {
  const element = document.getElementById('prediction-library-quick');
  if (!element) return Promise.resolve();
  if (predictionLibraryLoadPromise) return predictionLibraryLoadPromise;
  element.textContent = '正在读取真实预测事件…';
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), PREDICTION_LIBRARY_TIMEOUT_MS);
  let loadPromise;
  loadPromise = (async () => {
    try {
      const response = await fetch('/api/prediction-radar?limit=12', { signal: controller.signal });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.error || '预测事件来源不可用');
      const markets = Array.isArray(payload.data?.markets) ? payload.data.markets.slice(0, 12) : [];
      if (activeMarketScope !== 'prediction') return;
      element.replaceChildren();
      if (!markets.length) { showPredictionLibraryStatus(element, '当前来源暂无可用预测事件。'); return; }
      for (const market of markets) {
        const button = document.createElement('button');
        button.className = 'stock-library-item';
        button.type = 'button';
        const title = document.createElement('strong');
        title.textContent = market.titleZh || market.title || String(market.id);
        const hint = document.createElement('small');
        hint.textContent = `${market.platform || '未知来源'} · ${payload.data.updatedAt || '更新时间未知'}`;
        button.append(title, hint);
        button.addEventListener('click', () => selectPredictionLibraryEvent(market, payload.data.updatedAt));
        element.append(button);
      }
    } catch (error) {
      if (activeMarketScope === 'prediction') {
        const message = controller.signal.aborted
          ? `预测事件来源响应超时（${PREDICTION_LIBRARY_TIMEOUT_MS / 1000} 秒），可重试。`
          : `预测事件来源不可用：${error.message || '请求失败'}`;
        showPredictionLibraryStatus(element, message);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (predictionLibraryLoadPromise === loadPromise) predictionLibraryLoadPromise = null;
    }
  })();
  predictionLibraryLoadPromise = loadPromise;
  return loadPromise;
}
function selectPredictionLibraryEvent(market, updatedAt) {
  if (activeMarketScope !== 'prediction' || !market?.id) return;
  const title = market.titleZh || market.title || String(market.id);
  setWorkspaceInstrument(`prediction:${market.platform || 'unknown'}:${market.id}`);
  window.openWorkspace('radar');
  const current = document.getElementById('prediction-library-current-symbol');
  if (current) current.textContent = title;
  const host = document.getElementById('prediction-selected-event');
  if (!host) return;
  host.hidden = false;
  host.replaceChildren();
  const heading = document.createElement('strong');
  heading.textContent = title;
  const details = document.createElement('p');
  details.textContent = `YES ${Number.isFinite(Number(market.yesPrice)) ? (Number(market.yesPrice) * 100).toFixed(1) + '%' : '暂无概率'} · 来源 ${market.platform || '未知'} · 更新 ${updatedAt || '未知'}`;
  host.append(heading, details);
  if (/^https?:\/\//i.test(String(market.url || ''))) {
    const link = document.createElement('a');
    link.href = market.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = '查看原始事件与结算规则';
    host.append(link);
  }
  host.scrollIntoView({ block: 'center' });
}
async function loadLibrarySearch(scope) {
  const input = document.getElementById(`${scope}-library-search-input`);
  const host = document.getElementById(`${scope}-library-search-results`);
  if (!input || !host || scope !== activeMarketScope) return;
  const query = input.value.trim();
  if (!query) { host.textContent = '请输入当前市场的代码或名称。'; return; }
  if (scope === 'overview') { host.textContent = '请先选择一个具体市场，再搜索标的。'; return; }
  host.textContent = '正在搜索当前市场…';
  try {
    const response = await fetch(`/api/instruments/search?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(query)}`);
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '搜索来源不可用');
    if (scope !== activeMarketScope) return;
    const rows = Array.isArray(payload.data) ? payload.data.filter(item => ({ options: 'option', crypto: 'crypto', prediction: 'prediction' })[scope] === item.type) : [];
    host.replaceChildren();
    if (!rows.length) { host.textContent = '当前市场没有匹配标的，或搜索来源暂无数据。'; return; }
    for (const row of rows.slice(0, 20)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'stock-library-item';
      button.textContent = `${row.title || row.symbol} · ${row.venue || scope}`;
      button.addEventListener('click', () => {
        if (scope === 'options') selectOptionLibraryAsset(row.symbol);
        else if (scope === 'crypto') selectCryptoFromInstrumentLibrary(row.symbol, row.title);
        else selectPredictionLibraryEvent({ id: row.symbol, platform: row.venue, title: row.title, yesPrice: row.price }, payload.fetchedAt);
      });
      host.append(button);
    }
  } catch (error) {
    if (scope === activeMarketScope) host.textContent = `搜索来源不可用：${error.message || '请求失败'}`;
  }
}

const STOCK_QUICK_SYMBOLS = Object.freeze([
  ['AAPL', 'Apple'], ['MSFT', 'Microsoft'], ['NVDA', 'NVIDIA'], ['AMZN', 'Amazon'],
  ['GOOGL', 'Alphabet'], ['META', 'Meta'], ['TSLA', 'Tesla']
]);
function stockInstrumentId(symbol) {
  const normalized = String(symbol || '').replace(/^us/i, '').toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(normalized) ? 'stock:us:' + normalized : '';
}
function stockSymbolFromWatchlistId(value) {
  const id = String(value || '').trim();
  if (id.toLowerCase().startsWith('stock:us:')) return id.slice(9).toUpperCase();
  if (/^us[A-Za-z][A-Za-z0-9.-]{0,9}$/.test(id)) return id.slice(2).toUpperCase();
  return '';
}
function stockNameForSymbol(symbol) {
  const normalized = String(symbol || '').replace(/^us/i, '').toUpperCase();
  return STOCK_QUICK_SYMBOLS.find(item => item[0] === normalized)?.[1] || normalized;
}
let stockLibraryPromise = null;
function stockLibraryData(force = false) {
  if (!force && stockLibraryPromise) return stockLibraryPromise;
  const request = (async () => {
    const auth = await waitForDashboardAuthState();
    const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
    const [watchResult, paperResult] = await Promise.allSettled([
      canReadPrivate ? fetch('/api/watchlist', { credentials: 'include', cache: 'no-store' }).then(response => response.json()) : Promise.resolve({ success: true, data: [] }),
      canReadPrivate ? fetch('/api/paper/positions?scope=stocks', { cache: 'no-store' }).then(response => response.json()) : Promise.resolve(null),
    ]);
    const watchPayload = watchResult.status === 'fulfilled' ? watchResult.value : null;
    const paperPayload = paperResult.status === 'fulfilled' ? paperResult.value : null;
    const watchlist = [...new Set((Array.isArray(watchPayload?.data) ? watchPayload.data : [])
      .map(stockSymbolFromWatchlistId).filter(Boolean))].map(symbol => ({
        symbol, name: stockNameForSymbol(symbol), meta: '股票自选'
      }));
    const paper = (Array.isArray(paperPayload?.data) ? paperPayload.data : []).map(position => {
      const symbol = stockSymbolFromWatchlistId(position.instrumentId);
      if (!symbol) return null;
      const quantity = Number(position.quantity || 0);
      const price = Number(position.currentPrice || position.averageEntryPrice || 0);
      return { symbol, name: position.title || stockNameForSymbol(symbol), meta: `模拟持仓 · ${quantity} × ${price.toFixed(4)}` };
    }).filter(Boolean);
    return { watchlist, paper, watchOk: watchPayload?.success !== false, paperOk: canReadPrivate && paperPayload?.success !== false, paperPrivate: !canReadPrivate };
  })();
  stockLibraryPromise = request;
  request.catch(() => { if (stockLibraryPromise === request) stockLibraryPromise = null; });
  return request;
}
function invalidateStockLibrary() { stockLibraryPromise = null; }
function stockLibraryWorkspaceLabel() {
  const labels = { overview: '市场总览', breadth: '市场宽度', insider: '内部人交易', institutional: '机构持仓', analyst: '分析师共识', fundamentals: '基本面质量', 'short-interest': '空头利息', backtest: '策略回测', analysis: '标的分析', risk: '风险监控', positions: '我的持仓' };
  return labels[activeWorkspaceId] || '当前股票工作区';
}
function updateStockLibraryCurrent(symbol, name) {
  const symbolEl = document.getElementById('stock-library-current-symbol');
  const workspaceEl = document.getElementById('stock-library-current-workspace');
  if (symbolEl) symbolEl.textContent = symbol || window._stockSelectedSymbol || 'AAPL';
  if (workspaceEl) workspaceEl.textContent = `${stockLibraryWorkspaceLabel()} · ${name || stockNameForSymbol(symbol || window._stockSelectedSymbol || 'AAPL')}`;
}
function renderStockLibraryQuick() {
  const element = document.getElementById('stock-library-quick');
  if (!element) return;
  element.innerHTML = STOCK_QUICK_SYMBOLS.map(([symbol, name]) => `
    <button type="button" class="stock-library-item" data-stock-symbol="${stockEscapeHtml(symbol)}" data-stock-name="${stockEscapeHtml(name)}" onclick="selectStockFromInstrumentLibrary('${stockEscapeHtml(symbol)}','${stockEscapeHtml(name)}')">
      <strong>${stockEscapeHtml(symbol)}</strong><small>${stockEscapeHtml(name)}</small>
    </button>`).join('');
  setStockSelectorActive(window._stockSelectedSymbol || currentStockSymbol || 'AAPL');
}
function stockLibrarySearchDebounce() {
  clearTimeout(window._stockLibrarySearchTimer);
  window._stockLibrarySearchController?.abort();
  window._stockLibrarySearchController = null;
  window._stockLibrarySearchResults = [];
  const results = document.getElementById('stock-library-search-results');
  if (results) { results.innerHTML = ''; results.setAttribute('aria-busy','false'); }
  window._stockLibrarySearchTimer = setTimeout(() => loadStockLibrarySearch(), 350);
}
async function loadStockLibrarySearch() {
  clearTimeout(window._stockLibrarySearchTimer);
  window._stockLibrarySearchTimer = null;
  window._stockLibrarySearchController?.abort();
  window._stockLibrarySearchController = null;
  const source = document.getElementById('stock-library-search-input');
  const element = document.getElementById('stock-library-search-results');
  const query = String(source?.value || '').trim();
  if (!element) return;
  window._stockLibrarySearchResults = [];
  if (!query || activeMarketScope !== 'stocks') { element.innerHTML = ''; element.setAttribute('aria-busy','false'); return; }
  const request = new AbortController(), scope = marketScopeRequestToken();
  window._stockLibrarySearchController = request;
  const current = () => window._stockLibrarySearchController === request && !request.signal.aborted &&
    isCurrentMarketScopeToken(scope) && element.isConnected && source.value.trim() === query;
  element.setAttribute('aria-busy','true');
  element.innerHTML = '<div class="empty-tip">搜索中...</div>';
  const deadline = setTimeout(() => {
    if (!current()) return;
    window._stockLibrarySearchController = null;
    request.abort();
    element.innerHTML = '<div class="empty-tip">搜索超时，请重试。</div>';
    element.setAttribute('aria-busy','false');
  }, 12_000);
  try {
    const response = await fetch('/api/stock/search?q=' + encodeURIComponent(query), { credentials: 'include', cache: 'no-store', signal: request.signal });
    const payload = await response.json();
    if (!current()) return;
    if (!response.ok || payload?.success !== true || !Array.isArray(payload.data)) throw Error('stock search unavailable');
    const results = payload.data.slice(0, 8);
    window._stockLibrarySearchResults = results;
    if (!results.length) {
      element.innerHTML = '<div class="empty-tip">没有找到股票结果。</div>';
      return;
    }
    element.innerHTML = results.map((result, index) => `<button type="button" class="stock-library-search-result" data-index="${index}" onclick="selectStockLibrarySearchResult(this)">
      <strong>${stockEscapeHtml(result.code || '')} · ${stockEscapeHtml(result.name || '未命名标的')}</strong>
      <small>${stockEscapeHtml([result.market, result.alias].filter(Boolean).join(' · '))}</small>
    </button>`).join('');
  } catch {
    if (current()) element.innerHTML = '<div class="empty-tip">搜索暂时失败，请稍后重试。</div>';
  } finally {
    clearTimeout(deadline);
    if (window._stockLibrarySearchController === request) {
      window._stockLibrarySearchController = null;
      element.setAttribute('aria-busy','false');
    }
  }
}
function selectStockLibrarySearchResult(item) {
  const result = window._stockLibrarySearchResults?.[Number(item?.dataset?.index)];
  if (!result?.code) return;
  item.parentElement?.querySelectorAll('.stock-library-search-result.active').forEach(active => active.classList.remove('active'));
  item.classList.add('active');
  selectStockFromInstrumentLibrary(result.code, result.name, result.exchangeSymbol);
}
function renderStockLibraryList(element, items, emptyText) {
  if (!element) return;
  element.innerHTML = items.length ? items.map(item => `
    <button type="button" class="stock-library-item" data-stock-library-item="${stockEscapeHtml(item.symbol)}" data-symbol="${stockEscapeHtml(item.symbol)}" data-name="${stockEscapeHtml(item.name)}" onclick="selectStockLibraryItem(this)">
      <strong>${stockEscapeHtml(item.symbol)}</strong><small>${stockEscapeHtml(item.name)} · ${stockEscapeHtml(item.meta || '')}</small>
    </button>`).join('') : `<div class="empty-tip">${stockEscapeHtml(emptyText)}</div>`;
  const selected = String(window._stockSelectedSymbol || '').toUpperCase();
  element.querySelectorAll('[data-symbol]').forEach(item => item.classList.toggle('active', item.dataset.symbol?.toUpperCase() === selected));
}
async function loadStockWatchlistLibrary(force = false) {
  const element = document.getElementById('watchlist-stock-library-items');
  if (!element) return;
  element.innerHTML = '<div class="empty-tip">正在读取股票自选...</div>';
  try {
    const data = await stockLibraryData(force);
    renderStockLibraryList(element, data.watchlist, data.watchOk ? '暂无股票自选，请在股票工作区加入自选。' : '股票自选暂时不可用，请稍后重试。');
  } catch (error) {
    element.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message || '股票自选加载失败')}</div>`;
  }
}
async function loadStockInstrumentLibrary(force = false) {
  const host = document.getElementById('stock-instrument-library');
  if (!host) return;
  renderStockLibraryQuick();
  updateStockLibraryCurrent(window._stockSelectedSymbol || currentStockSymbol || 'AAPL');
  const watchlist = document.getElementById('stock-library-watchlist');
  const paper = document.getElementById('stock-library-paper');
  watchlist.innerHTML = '<div class="empty-tip">正在读取...</div>';
  paper.innerHTML = '<div class="empty-tip">正在读取...</div>';
  try {
    const data = await stockLibraryData(force);
    renderStockLibraryList(watchlist, data.watchlist, data.watchOk ? '暂无股票自选。' : '股票自选暂时不可用。');
    renderStockLibraryList(paper, data.paper, data.paperPrivate ? '访客模式不读取私有模拟持仓。' : data.paperOk ? '暂无股票模拟持仓。' : '模拟持仓暂时不可用。');
  } catch (error) {
    const message = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message || '股票标的库加载失败')}</div>`;
    watchlist.innerHTML = message;
    paper.innerHTML = message;
  }
}
function selectStockLibraryItem(item) {
  const symbol = String(item?.dataset?.symbol || '').trim().toUpperCase();
  if (!stockInstrumentId(symbol)) return;
  const name = item?.dataset?.name || stockNameForSymbol(symbol);
  if (activeMarketScope !== 'stocks') {
    setMarketScope('stocks', { openTab: false });
    showTab('stocks', null, { scopeAlreadySynced: true });
  }
  selectStockFromInstrumentLibrary(symbol, name);
  document.querySelectorAll('[data-stock-library-item][data-symbol]').forEach(node => node.classList.toggle('active', node.dataset.symbol?.toUpperCase() === symbol));
}
function setStockSelectorActive(symbol) {
  const normalized = String(symbol || '').replace(/^us/i, '').toUpperCase();
  document.querySelectorAll('[data-stock-symbol]').forEach(button => {
    button.classList.toggle('active', String(button.dataset.stockSymbol || '').toUpperCase() === normalized);
  });
}
async function loadStockWatchlistShortcuts(signal) {
  const el = document.getElementById('stock-watchlist-quick');
  if (!el) return;
  if (window.mm_isGuest === true) { el.textContent = '访客模式不读取私人自选'; return; }
  try {
    const response = await fetch('/api/watchlist', { signal, cache: 'no-store' });
    const body = await response.json();
    if (signal?.aborted) return;
    const symbols = Array.from(new Set((body.data || []).map(stockSymbolFromWatchlistId).filter(Boolean)));
    el.innerHTML = symbols.length
      ? symbols.map(symbol => `<button class="stock-watchlist-choice" type="button" data-stock-symbol="${stockEscapeHtml(symbol)}" onclick="selectStockSymbol('${stockEscapeHtml(symbol)}','${stockEscapeHtml(stockNameForSymbol(symbol))}')">⭐ ${stockEscapeHtml(symbol)}</button>`).join('')
      : '<span style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">暂无股票自选</span>';
    setStockSelectorActive(window._stockSelectedSymbol || currentStockSymbol);
  } catch (error) {
    if (error.name !== 'AbortError') el.innerHTML = '<span style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">自选暂不可用</span>';
  }
}
async function addStockToWatchlist(symbol) {
  if (window.mm_isGuest) {
    window.showToast?.('访客模式仅支持只读浏览', 'error');
    return;
  }
  const instrumentId = stockInstrumentId(symbol);
  if (!instrumentId) return;
  try {
    const response = await fetch('/api/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instrumentId }) });
    const body = await response.json();
    if (!body.success) throw new Error(body.error || '加入自选失败');
    window.showToast?.('已加入股票自选', 'success');
    invalidateStockLibrary();
    await loadStockWatchlistShortcuts();
    if (activeMarketScope === 'watchlist') loadStockWatchlistLibrary(true);
    if (activeMarketScope === 'stocks') loadStockInstrumentLibrary(true);
  } catch (error) { window.showToast?.(error.message || '加入自选失败', 'error'); }
}
function addCurrentStockToWatchlist() {
  addStockToWatchlist(window._stockSelectedSymbol || currentStockSymbol);
}
function searchStockFromRadar(inputId, radarKey) {
  const source = document.getElementById(inputId);
  const resultEl = document.getElementById('stock-radar-search-results-' + radarKey);
  const loaders = {
    insider: loadInsiderRadar,
    institutional: loadInstitutionalOwnership,
    analyst: loadAnalystConsensus,
    fundamentals: loadFundamentalQuality,
    'short-interest': loadShortInterest
  };
  const query = String(source?.value || '').trim();
  if (!loaders[radarKey] || !resultEl) return;
  if (!query) {
    resultEl.innerHTML = '';
    window.showToast?.('请输入股票代码或名称', 'error');
    source?.focus();
    return;
  }
  resultEl.innerHTML = '<span style="color:var(--text-secondary);font-size:11px;">搜索中…</span>';
  fetch('/api/stock/search?q=' + encodeURIComponent(query), { credentials: 'include', cache: 'no-store' })
    .then(response => response.json())
    .then(payload => {
      const results = Array.isArray(payload?.data) ? payload.data : [];
      window._stockRadarSearchResults = window._stockRadarSearchResults || {};
      window._stockRadarSearchResults[radarKey] = results;
      if (!payload?.success || !results.length) {
        resultEl.innerHTML = '<span style="color:var(--text-secondary);font-size:11px;">没有找到结果</span>';
        return;
      }
      resultEl.innerHTML = results.slice(0, 5).map((result, index) => {
        const label = [result.market, result.alias, result.code].filter(Boolean).join(' · ');
        return '<button type="button" class="stock-radar-search-result" data-index="' + index + '" data-radar-key="' + stockEscapeHtml(radarKey) + '" onclick="selectStockRadarResult(this)">' +
          '<strong>' + stockEscapeHtml(result.name || result.code || '未命名标的') + '</strong>' +
          '<small>' + stockEscapeHtml(label) + '</small>' +
          '</button>';
      }).join('');
    })
    .catch(() => {
      resultEl.innerHTML = '<span style="color:var(--text-secondary);font-size:11px;">搜索暂时失败，请稍后重试</span>';
    });
}
function selectStockRadarResult(item) {
  const radarKey = item?.dataset?.radarKey;
  const index = Number(item?.dataset?.index);
  const result = window._stockRadarSearchResults?.[radarKey]?.[index];
  const loaders = {
    insider: loadInsiderRadar,
    institutional: loadInstitutionalOwnership,
    analyst: loadAnalystConsensus,
    fundamentals: loadFundamentalQuality,
    'short-interest': loadShortInterest
  };
  if (!result || !loaders[radarKey]) return;
  const symbol = String(result.code || '').trim();
  if (!symbol) return;
  const normalized = symbol.replace(/^us/i, '').toUpperCase();
  window._stockSelectedSymbol = normalized;
  item.parentElement?.querySelectorAll('.stock-radar-search-result.active').forEach(active => active.classList.remove('active'));
  item.classList.add('active');
  loaders[radarKey](normalized, result.name || normalized);
}
function selectStockQuoteCard(card) {
  selectStockFromInstrumentLibrary(card?.dataset?.stockSymbol, card?.dataset?.stockName);
}
function selectStockFromInstrumentLibrary(symbol, name, apiSymbol) {
  const normalized = String(symbol || '').replace(/^us/i, '').trim().toUpperCase();
  if (!stockInstrumentId(normalized) || activeMarketScope !== 'stocks') return;
  const displayName = name || stockNameForSymbol(normalized);
  window._stockSelectedSymbol = normalized;
  setWorkspaceInstrument(normalized);
  setStockSelectorActive(normalized);
  if (!loadActiveWorkspaceInstrument()) {
    activeWorkspaceId = 'stock-quotes';
    syncWorkspaceContextUrl();
    const groups = workspaceNavigationState.get(activeMarketScope)?.groups || workspaceFallbackNavigation(activeMarketScope);
    renderWorkspaceMenu(groups);
    applyWorkspaceView();
    showTab('stocks', null, { scopeAlreadySynced: true });
    loadUnifiedStockData(normalized);
    loadStockKline('us' + normalized, displayName, apiSymbol);
  }
  if (activeWorkspaceId === 'guru-holdings') loadGuruHoldings();
  updateStockLibraryCurrent(normalized, displayName);
}
function selectStockSymbol(symbol, name, apiSymbol, options = {}) {
  const raw = String(symbol || '').trim();
  const normalized = raw.replace(/^us/i, '').toUpperCase();
  if (!stockInstrumentId(normalized) || !['stocks', 'overview', 'watchlist'].includes(activeMarketScope)) return;
  const displayName = name || stockNameForSymbol(normalized);
  const legacySymbol = raw.toLowerCase().startsWith('us') ? raw : 'us' + normalized;

  if (window._stockSelectedSymbol !== normalized) {
    const aiOutput = document.getElementById('ai-commentary');
    if (aiOutput) aiOutput.textContent = '暂无当前标的大局观和事件解读';
    const tradeAssistant = document.getElementById('trade-assistant');
    if (tradeAssistant) tradeAssistant.innerHTML = '';
  }

  window._stockSelectedSymbol = normalized;
  setWorkspaceInstrument(normalized);
  setStockSelectorActive(normalized);
  updateStockLibraryCurrent(normalized, displayName);
  if (!loadActiveWorkspaceInstrument()) {
    loadUnifiedStockData(normalized);
    loadStockKline(legacySymbol, displayName, apiSymbol);
  }
  if (options.refreshRelated === false) return;
  if (activeWorkspaceId === 'stock-quotes') document.getElementById('stock-chart-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
async function loadStockIndices(signal) {
  const el = document.getElementById('stock-indices');
  if (!el) return;
  el.innerHTML = Array(6).fill('<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>').join('');
  try {
    const res = await fetch('/api/stock/indices', { signal });
    const d = await res.json();
    if (signal?.aborted) return;
    if (!d.success || !d.data?.length) { el.innerHTML = '<div style="color:var(--text-secondary);">加载失败</div>'; return; }
    el.innerHTML = d.data.map(s => {
      const cls = s.changePct >= 0 ? 'bn-up' : 'bn-down';
      const arrow = s.changePct >= 0 ? '▲' : '▼';
      return '<div class="idx-card"><div class="idx-name">' + stockEscapeHtml(s.name) + '</div>' +
        '<div class="idx-price">' + s.price.toLocaleString() + '</div>' +
        '<div class="idx-change ' + cls + '">' + arrow + ' ' + Math.abs(s.changePct).toFixed(2) + '%</div></div>';
    }).join('');
  } catch(e) { if (e.name !== 'AbortError') console.warn('股票指数加载失败', e); }
}
async function loadStockQuotes({ refreshChart = true } = {}) {
  const allowSelection = refreshChart && !window.mm_workspaceFromHistory;
  if (currentStockDashboardController) currentStockDashboardController.abort();
  const controller = new AbortController();
  currentStockDashboardController = controller;
  const signal = controller.signal;
  const originScope = activeMarketScope, originWorkspace = activeWorkspaceId, originInstrument = currentInstrumentId;
  try {
    await Promise.allSettled([loadStockIndices(signal)]);
    const selectedSymbol = window._stockSelectedSymbol || currentInstrumentId || 'AAPL';
    if (allowSelection && !window.mm_workspaceFromHistory && !signal.aborted && activeMarketScope === originScope && activeWorkspaceId === originWorkspace && currentInstrumentId === originInstrument && ['stocks', 'overview', 'watchlist'].includes(activeMarketScope)) selectStockSymbol(selectedSymbol, stockNameForSymbol(selectedSymbol), undefined, { refreshRelated: false });
  } finally {
    if (currentStockDashboardController === controller) currentStockDashboardController = null;
  }
}
async function loadUnifiedStockData(symbol, payload = null) {
  const el = document.querySelector('#stock-chart-data-status [data-stock-coverage]');
  if (!el || !['stocks', 'overview', 'watchlist'].includes(activeMarketScope)) return null;
  const normalized = String(symbol || '').replace(/^us/i, '').toUpperCase();
  const mode = stockChartAsOf ? '历史时点' : '普通行情';
  if (!payload) { el.textContent = normalized + ' · ' + currentStockKlinePeriod + ' · ' + mode + ' · 等待当前K线覆盖信息'; return null; }
  const bars = Array.isArray(payload.data) ? payload.data : [];
  const labels = { live:'最新可用（实时性未声明）', delayed:'延迟', cached:'缓存', partial:'部分成功', historical:'历史数据', empty:'暂无数据', unavailable:'来源不可用', unsupported:'当前市场不支持', failed:'请求失败' };
  const status = labels[payload.dataStatus] || '状态未知';
  el.textContent = normalized + ' · ' + currentStockKlinePeriod + ' · ' + mode + ' · K线：' + status + ' · ' + bars.length + ' 根' + (payload.reason ? ' · ' + payload.reason : '');
  el.title = [payload.source, payload.updatedAt, payload.coverage?.from, payload.coverage?.to].filter(Boolean).join(' · ');
  return payload;
}
async function loadStockMarket() { loadStockQuotes(); loadGlobalMetrics(); loadMacroCalendar(); }
async function loadStockSearch() {
  const query = document.getElementById('stock-search-input')?.value?.trim();
  const el = document.getElementById('stock-search-results');
  if (!el) return;
  if (!query) { el.innerHTML = ''; return; }
  try {
    const res = await fetch('/api/stock/search?q=' + encodeURIComponent(query));
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = '<div style="color:var(--text-secondary);padding:10px;">没有找到结果</div>'; return; }
    window._stockSearchResults = d.data;
    el.innerHTML = '<div style="font-weight:600;font-size:12px;color:var(--text-secondary);margin-bottom:8px;">搜索结果</div>' +
      d.data.map(r =>
        '<div class="srch-item" role="button" tabindex="0" data-index="' + d.data.indexOf(r) + '" data-symbol="' + stockEscapeHtml(r.code) + '" data-name="' + stockEscapeHtml(r.name) + '" onclick="selectStockResult(this)" onkeydown="if(event.key===\'Enter\')selectStockResult(this)">' +
          '<span><span style="display:block;font-weight:600;">' + stockEscapeHtml(r.name) + '</span>' +
          '<small style="color:var(--text-secondary);">' + stockEscapeHtml([r.market, r.alias].filter(Boolean).join(' · ')) + '</small></span>' +
          '<span style="display:flex;align-items:center;gap:8px;color:var(--text-secondary);font-size:12px;"><span>' + stockEscapeHtml(r.code) + '</span>' +
          (window.mm_isGuest ? '' : '<button class="tab" type="button" data-stock-symbol="' + stockEscapeHtml(r.code) + '" onclick="event.stopPropagation();addStockSearchResultToWatchlist(this)">⭐</button>') + '</span>' +
        '</div>'
      ).join('');
  } catch(e) {
    el.innerHTML = '<div style="color:var(--text-secondary);padding:10px;">搜索暂时失败，请稍后刷新重试</div>';
  }
}
function selectStockResult(item) {
  const symbol = item?.dataset?.symbol;
  const name = item?.dataset?.name;
  if (!symbol) return;
  const result = (window._stockSearchResults || [])?.[Number(item?.dataset?.index)];
  item.parentElement?.querySelectorAll('.srch-item.active').forEach(active => active.classList.remove('active'));
  item.classList.add('active');
  selectStockSymbol(symbol, name, result?.exchangeSymbol);
}
function addStockSearchResultToWatchlist(button) {
  addStockToWatchlist(button?.dataset?.stockSymbol);
}
let currentInsiderSymbol = 'AAPL';
let insiderRequestToken = 0;
async function loadInsiderRadar(symbol, name) {
  const el = document.getElementById('insider-radar');
  if (!el) return;
  if (symbol && String(symbol).trim()) {
    currentInsiderSymbol = String(symbol).trim().toUpperCase();
    if (name) window._insiderName = name;
  }
  const token = ++insiderRequestToken;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/insider/' + encodeURIComponent(currentInsiderSymbol));
    const d = await res.json();
    if (token !== insiderRequestToken) return;
    if (!d.success || !d.data) throw new Error(d.error || 'no data');
    document.querySelectorAll('#insider-quick .tab').forEach(button => {
      button.classList.toggle('active', button.textContent.trim() === currentInsiderSymbol);
    });
    renderInsiderRadar(d.data);
  } catch (e) {
    if (token !== insiderRequestToken) return;
    el.innerHTML = '<div class="empty-tip">' + stockEscapeHtml(currentInsiderSymbol) + ' 暂无可读的 SEC 内部人申报，或数据暂时不可用。</div>';
  }
}
function workspaceInlineRefresh(handler, label = '刷新') {
  return `<button type="button" class="tab workspace-inline-refresh" onclick="${handler}">🔄 ${label}</button>`;
}
function renderInsiderRadar(data) {
  const el = document.getElementById('insider-radar');
  if (!el) return;
  const positive = data.netValueUsd > 0;
  const signalColor = data.signalZh.includes('卖出偏多') ? 'var(--red)' :
    data.signalZh.includes('买入偏积极') ? 'var(--green)' : '#b7791f';
  const planPct = Math.round((data.planSellRatio || 0) * 100);
  const availabilityLabel = ({ partial: '部分申报原文不可用', unavailable: 'SEC Form 4 来源不可用', empty: '暂无可解析记录' })[data.dataStatus] || '';
  const availabilityColor = data.dataStatus === 'unavailable' ? 'var(--red)' : '#b7791f';
  const transactions = Array.isArray(data.transactions) ? data.transactions : [];
  const stockTransactions = transactions.filter(trade => trade.securityType !== 'derivative');
  const hasActivity = transactions.length > 0;
  const hasStockActivity = stockTransactions.some(trade => trade.action === 'BUY' || trade.action === 'SELL');
  const rows = transactions.map(trade => {
    const derivative = trade.securityType === 'derivative';
    const buy = trade.action === 'BUY';
    const color = derivative || trade.action === 'OTHER' ? 'var(--text-secondary)' : buy ? 'var(--green)' : 'var(--red)';
    const label = derivative ? `衍生证券申报（${trade.action === 'BUY' ? '取得' : trade.action === 'SELL' ? '处置' : '其他'}）` : trade.action === 'BUY' ? '买入' : trade.action === 'SELL' ? '卖出' : trade.transactionNatureZh || '其他申报';
    const price = !derivative && trade.priceUsd > 0 ? ' @ $' + trade.priceUsd.toFixed(2) : '';
    const security = derivative ? ` · ${trade.securityTitle || '衍生证券'}${trade.underlyingSecurityTitle ? `（标的：${trade.underlyingSecurityTitle}）` : ''}` : '';
    const transactionNature = trade.action === 'OTHER' && trade.transactionNatureZh ? ` · ${trade.transactionNatureZh}` : '';
    let filingLink = '';
    try {
      const url = new URL(String(trade.sourceUrl || ''));
      if (url.protocol === 'https:' && (url.hostname === 'sec.gov' || url.hostname.endsWith('.sec.gov'))) {
        filingLink = `<a href="${stockEscapeHtml(url.href)}" target="_blank" rel="noopener noreferrer" style="color:var(--purple);">SEC 原文 ↗</a>`;
      }
    } catch (_) {}
    return '<div style="padding:10px 0;border-top:1px solid var(--border);display:flex;gap:10px;align-items:flex-start;justify-content:space-between;">' +
      '<div style="min-width:0;"><div style="font-weight:700;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + stockEscapeHtml(trade.ownerName) + '">' +
      stockEscapeHtml(trade.ownerName) + '</div>' +
      '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:3px;line-height:1.4;">' +
      stockEscapeHtml(trade.ownerTitleZh) + ' · ' + stockEscapeHtml(trade.transactionDate) + stockEscapeHtml(security) +
        stockEscapeHtml(transactionNature) +
        (trade.code ? ' · SEC 代码 ' + stockEscapeHtml(trade.code) : '') +
        (trade.plan10b5 ? ' · <span title="Rule 10b5-1 预设计划">预设计划</span>' : '') +
        (filingLink ? ' · ' + filingLink : '') +
      '</div></div>' +
      '<div style="flex-shrink:0;text-align:right;"><span style="font-weight:800;color:' + color + ';">' + label + '</span>' +
      '<div style="font-size:10.5px;color:var(--text-secondary);margin-top:2px;">' + trade.shares.toLocaleString() + (derivative ? ' 份（申报单位）' : ' 股') + stockEscapeHtml(price) +
      (!derivative && trade.valueUsd > 0 ? '<br>$' + compactUsd(trade.valueUsd) : '') + '</div></div></div>';
  }).join('');
  el.innerHTML = `
    <div style="background:var(--bg-card);border-radius:12px;padding:14px;border:1px solid var(--border);">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;">${safeNewsText(data.companyName)}</div>
          <div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">${safeNewsText(data.symbol)} · 近 ${data.windowDays} 天 · 扫描 ${data.scannedFilings} 份 Form 4</div>
        </div>
        ${workspaceInlineRefresh('loadInsiderRadar()', '刷新')}
        <span class="workspace-signal-badge" style="color:${availabilityLabel || hasStockActivity ? 'white' : 'var(--text-secondary)'};background:${availabilityLabel ? availabilityColor : hasStockActivity ? signalColor : 'var(--bg-secondary)'};border-radius:99px;padding:5px 9px;font-size:10.5px;flex-shrink:0;">${safeNewsText(availabilityLabel || (hasStockActivity ? data.signalZh : '暂无直接普通股买卖'))}</span>
      </div>
      ${data.reason && hasActivity ? `<div style="margin-top:8px;padding:8px 10px;border-radius:9px;background:color-mix(in srgb,${availabilityColor} 9%,transparent);color:${availabilityColor};font-size:11px;line-height:1.45;">${safeNewsText(data.reason)}</div>` : ''}
      ${hasStockActivity ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px;">
        <div style="background:var(--bg-secondary);border-radius:10px;padding:9px;"><div style="font-size:10px;color:var(--text-secondary);">买入</div><strong style="color:var(--green);">$${compactUsd(data.buyValueUsd)}</strong><div style="font-size:10px;color:var(--text-secondary);">${data.buyCount} 笔</div></div>
        <div style="background:var(--bg-secondary);border-radius:10px;padding:9px;"><div style="font-size:10px;color:var(--text-secondary);">卖出</div><strong style="color:var(--red);">$${compactUsd(data.sellValueUsd)}</strong><div style="font-size:10px;color:var(--text-secondary);">${data.sellCount} 笔 · 计划 ${planPct}%</div></div>
        <div style="background:var(--bg-secondary);border-radius:10px;padding:9px;"><div style="font-size:10px;color:var(--text-secondary);">净额</div><strong style="color:${positive ? 'var(--green)' : 'var(--red)'};">$${compactUsd(data.netValueUsd)}</strong><div style="font-size:10px;color:var(--text-secondary);">${data.ownerCount} 位内部人</div></div>
      </div>` : ''}
      ${hasStockActivity ? `<div style="margin-top:10px;padding:10px;border-radius:10px;background:color-mix(in srgb,${signalColor} 8%,transparent);font-size:11px;color:var(--text-primary);line-height:1.5;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}<br><span style="font-size:10px;color:var(--text-secondary);">信号置信度 ${data.confidence}/100；官方申报有延迟。</span>
      </div>` : ''}
      ${hasActivity ? `${hasStockActivity ? '' : '<div style="margin-top:10px;padding:10px;border-radius:9px;background:var(--bg-secondary);color:var(--text-secondary);font-size:12px;line-height:1.5;">本窗口有 Form 4 申报，但没有可计入普通股买卖统计的 P/S 交易。授予、代扣、赠与、衍生证券等记录仍保留展示，不计入普通股买卖净额。</div>'}<div style="margin-top:6px;">${rows}</div>` : `<div style="margin-top:10px;padding:10px;border-radius:9px;background:var(--bg-secondary);color:var(--text-secondary);font-size:12px;line-height:1.5;">${safeNewsText(data.reason || '窗口内没有可解析的直接普通股买卖记录。')}</div>`}
      <div style="margin-top:8px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">来源：SEC EDGAR Form 4。内部人出售常与薪酬、税务和分散化有关，不能单独作为卖出依据；不构成投资建议。</div>
    </div>
  `;
}
// --- Free cross-market extensions ---
let currentFundamentalSymbol = 'AAPL';
let fundamentalsRequestToken = 0;
async function loadFundamentalQuality(symbol, name) {
  const el = document.getElementById('fundamental-radar');
  if (!el) return;
  if (symbol && String(symbol).trim()) {
    currentFundamentalSymbol = String(symbol).trim().toUpperCase();
    if (name) window._fundamentalName = name;
  }
  const token = ++fundamentalsRequestToken;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/fundamentals/' + encodeURIComponent(currentFundamentalSymbol), { credentials: 'include', cache: 'no-store' });
    const payload = await res.json();
    if (token !== fundamentalsRequestToken) return;
    if (!payload.success || !payload.data) throw new Error(payload.error || 'no data');
    document.querySelectorAll('#fundamentals-quick .tab').forEach(button => {
      button.classList.toggle('active', button.textContent.trim() === currentFundamentalSymbol);
    });
    renderFundamentalQuality(payload.data, payload);
  } catch (e) {
    if (token !== fundamentalsRequestToken) return;
    const message = e?.message || '数据源暂时不可用';
    const isAuthFailure = /未登录|unauthorized|401/i.test(message);
    const detail = isAuthFailure ? '登录状态已失效，请重新登录后再加载。' : message === 'no data' ? '暂无可读的 SEC 年报基本面。' : '数据源暂时不可用：' + message;
    el.innerHTML = '<div class="empty-tip"><div class="empty-tip-icon">' + (isAuthFailure ? '🔐' : '⚠️') + '</div><div><strong>' + stockEscapeHtml(currentFundamentalSymbol) + '</strong> ' + stockEscapeHtml(detail) + '</div><button class="tab" type="button" onclick="loadFundamentalQuality()" style="margin-top:10px;">🔄 重试</button></div>';
  }
}
function workspaceTrendSvg(values, color, label) {
  const numbers = (Array.isArray(values) ? values : []).map(value => Number(value)).filter(Number.isFinite);
  if (numbers.length < 2) return '<div style="height:58px;display:flex;align-items:center;color:var(--text-secondary);font-size:10.5px;">暂无足够历史数据</div>';
  const width = 320;
  const height = 58;
  const pad = 5;
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const span = max - min || 1;
  const points = numbers.map((value, index) => {
    const x = pad + (index * (width - pad * 2)) / Math.max(1, numbers.length - 1);
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const first = numbers[0].toFixed(1);
  const last = numbers[numbers.length - 1].toFixed(1);
  const delta = (numbers[numbers.length - 1] - numbers[0]).toFixed(1);
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${safeNewsText(label)}历史趋势" style="width:100%;height:58px;margin-top:6px;overflow:visible;">
    <line x1="5" y1="53" x2="315" y2="53" stroke="var(--border)" stroke-width="1" />
    <polyline points="${points}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
    <text x="5" y="12" fill="var(--text-secondary)" font-size="9">${first}</text>
    <text x="315" y="12" text-anchor="end" fill="${color}" font-size="9">${last} (${delta > 0 ? '+' : ''}${delta})</text>
  </svg>`;
}
function workspaceExternalHref(value) {
  const raw = String(value || '').trim();
  return /^https?:\/\//i.test(raw) ? safeNewsText(raw) : '';
}
function formatStockResearchTimestamp(value) {
  if (!value) return '来源未提供';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未核验';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date) + ' 北京时间';
}
function stockResearchFreshnessMarkup(freshness, fallback = {}) {
  const meta = { ...fallback, ...(freshness || {}) };
  const status = ['delayed', 'historical', 'partial', 'unavailable', 'failed', 'empty'].includes(meta.dataStatus)
    ? meta.dataStatus : 'partial';
  const statusLabel = {
    delayed: '延迟数据', historical: '历史数据', partial: '部分成功',
    unavailable: '来源不可用', failed: '请求失败', empty: '暂无记录',
  }[status];
  const sourceAt = meta.sourceUpdatedAt ?? meta.updatedAt ?? null;
  const extraSources = Array.isArray(meta.supplementalSources) ? meta.supplementalSources : [];
  return `<div data-stock-research-freshness="${status}" style="margin-top:8px;padding:8px 10px;border:1px solid var(--border);border-radius:9px;background:color-mix(in srgb,var(--bg-secondary) 72%,transparent);font-size:10.5px;line-height:1.5;color:var(--text-secondary);">
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:7px;"><span class="data-status-badge" data-status-state="${status}">${statusLabel}</span><span>来源：${safeNewsText(meta.source || '来源未标注')}</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px;"><span>来源时点：${safeNewsText(formatStockResearchTimestamp(sourceAt))}</span><span>MoneyMoney 抓取：${safeNewsText(formatStockResearchTimestamp(meta.retrievedAt))}</span></div>
    ${extraSources.map(item => `<div style="margin-top:3px;">${safeNewsText(item.field)}来源：${safeNewsText(item.source)} · 来源时点：${safeNewsText(formatStockResearchTimestamp(item.updatedAt))}${item.reason ? ` · ${safeNewsText(item.reason)}` : ''}</div>`).join('')}
    ${meta.reason ? `<div style="margin-top:3px;">${safeNewsText(meta.reason)}</div>` : ''}
  </div>`;
}
function renderStockCapitalHistory(host, data) {
  const section=document.createElement('section'),capital=data.capitalHistory;section.className='mm-paper-marker-detail';section.dataset.stockCapital='';
  const fields=[['shares','普通股股数'],['operatingCashFlowUsd','年经营现金流'],['repurchasesUsd','年回购支付'],['dividendsUsd','年普通股股息支付'],['cashUsd','期末现金'],['debtUsd','长期债务（含当期）']];
  const fieldText=field=>typeof field?.value==='number'&&Number.isFinite(field.value)?field.value.toLocaleString()+' '+field.unit:'不可用：'+(field?.reason||'未披露');
  const table=rows=>'<div class="mm-table-scroll"><table><thead><tr><th>标的 / 年报区间</th>'+fields.map(([,title])=>'<th>'+title+'</th>').join('')+'<th>股数变化</th><th>证据</th></tr></thead><tbody>'+rows.map(row=>'<tr><td>'+stockEscapeHtml(row.symbol||data.symbol)+'<br>'+stockEscapeHtml(row.periodStart+' – '+row.periodEnd)+'</td>'+fields.map(([key])=>'<td>'+stockEscapeHtml(fieldText(row[key]))+'</td>').join('')+'<td>'+stockEscapeHtml(row.shareChangePct==null?'未匹配前期':row.shareChangePct.toFixed(2)+'%')+'</td><td><details><summary>字段披露</summary>'+fields.map(([key,title])=>'<p>'+stockEscapeHtml(title+' · '+((row[key]?.evidence||[]).map(item=>item.tag+' / '+item.unit+' / 申报 '+item.filed+' / accession '+(item.accession||'未提供')).join('；')||'缺少证据'))+'</p>').join('')+'</details></td></tr>').join('')+'</tbody></table></div>';
  section.innerHTML='<h4>资本与现金流 · 精确年报披露</h4><p>'+stockEscapeHtml(capital?.reason||'旧快照未记录资本字段；刷新来源后再查看')+'</p>'+(capital?.points?.length?table(capital.points):'<p>来源无精确年度记录；不推算缺失值</p>')+'<label>同口径比较（2–4个美股代码，逗号分隔） <input data-capital-peers aria-label="资本比较标的" placeholder="AAPL,MSFT"></label><button type="button" class="btn btn-secondary" data-capital-compare>比较已披露区间</button><div data-capital-comparison role="status"></div>';
  if(capital?.revisions?.length){const details=document.createElement('details');details.dataset.capitalRevisions='';
    details.innerHTML='<summary>同报告期后续披露变化（'+capital.revisions.length+'）</summary><p>来源为SEC同字段、单位、报告期的已发布记录；不是实时财务，不推断重述原因。受影响研究须沿原快照与修订记录人工复核。</p><div class="mm-table-scroll"><table><thead><tr><th>字段 / 单位 / 报告期</th><th>旧值 → 新值</th><th>旧申报 → 新申报</th><th>证据 / 原因</th></tr></thead><tbody>'+capital.revisions.map(row=>'<tr><td>'+stockEscapeHtml(row.tag+' / '+row.unit+' / '+(row.periodStart||'时点')+'–'+row.periodEnd)+'</td><td>'+stockEscapeHtml((row.before.value??'冲突未知')+' → '+(row.after.value??'冲突未知'))+'</td><td>'+stockEscapeHtml(row.before.filed+' → '+row.after.filed)+'</td><td>'+stockEscapeHtml((row.before.accession||'未关联')+' → '+(row.after.accession||'未关联')+' · '+row.reason)+'</td></tr>').join('')+'</tbody></table></div>';section.append(details);
  }
  const bridges=(capital?.points||[]).filter(row=>row.perShareBridge);
  if(bridges.length){
    const details=document.createElement('details');details.dataset.perShareBridge='';
    details.innerHTML='<summary>每股指标与加权股数核对（'+bridges.length+' 个年度）</summary>'+bridges.map(row=>{
      const bridge=row.perShareBridge,refs=[bridge.netIncomeUsd,bridge.weightedDilutedShares,bridge.reportedDilutedEps].flatMap(field=>field?.evidence||[]);
      return '<section style="padding:12px;margin:8px 0;border:1px solid var(--border);border-radius:8px;line-height:1.65;overflow-wrap:anywhere"><h4>'+stockEscapeHtml(row.periodStart+' – '+row.periodEnd)+' · '+stockEscapeHtml(bridge.dataStatus==='historical'?'同申报可核对':'部分字段不可比或有差异')+'</h4><p>净利润：'+stockEscapeHtml(fieldText(bridge.netIncomeUsd))+'<br>加权稀释股数：'+stockEscapeHtml(fieldText(bridge.weightedDilutedShares))+'<br>披露稀释EPS：'+stockEscapeHtml(fieldText(bridge.reportedDilutedEps))+'<br>净利润 / 加权稀释股数：'+stockEscapeHtml(Number.isFinite(bridge.impliedIncomePerDilutedShare)?bridge.impliedIncomePerDilutedShare.toFixed(4)+' USD/股':'不可用，缺少同申报可比字段')+'<br>与披露EPS差异：'+stockEscapeHtml(Number.isFinite(bridge.epsDifference)?bridge.epsDifference.toFixed(4)+' USD/股':'未关联可比口径')+'</p><p>'+stockEscapeHtml(bridge.reason)+'</p><details><summary>原字段与申报引用</summary>'+refs.map(ref=>'<p>'+stockEscapeHtml(ref.tag+' · '+ref.unit+' · '+ref.start+' – '+ref.end+' · 申报 '+ref.filed+' · accession '+(ref.accession||'未关联'))+'</p>').join('')+'</details></section>';
    }).join('');section.append(details);
  }
  const changeBridges=(capital?.points||[]).filter(row=>row.perShareChangeBridge);
  if(changeBridges.length){const details=document.createElement('details');details.dataset.perShareAttribution='';const summary=document.createElement('summary');summary.textContent='相邻年度每股变化拆解 · 同申报核验';details.append(summary);for(const row of changeBridges){const b=row.perShareChangeBridge,p=document.createElement('p'),value=v=>Number.isFinite(v)?v.toFixed(4)+' USD/股':'不可用';p.textContent=b.fromPeriodEnd+' → '+b.toPeriodEnd+' · 净利润分子影响 '+value(b.numeratorEffect)+' · 加权股数分母影响 '+value(b.denominatorEffect)+' · 合计 '+value(b.totalChange)+' · '+b.reason;details.append(p);}section.append(details);}
  const fitTables=()=>{for(const table of section.querySelectorAll('table')){table.style.cssText='min-width:1050px;width:100%;border-collapse:collapse;font-size:12px';table.parentElement.style.cssText='max-width:100%;overflow:auto';for(const cell of table.querySelectorAll('th,td'))cell.style.cssText='padding:10px 12px;text-align:left;vertical-align:top;white-space:normal;line-height:1.6;border-bottom:1px solid var(--border)';}};
  host.append(section);fitTables();let controller;
  section.querySelector('[data-capital-compare]').onclick=async event=>{const output=section.querySelector('[data-capital-comparison]'),symbols=section.querySelector('[data-capital-peers]').value.trim().toUpperCase(),captured=data.symbol;controller?.abort();controller=new AbortController();const current=controller;event.target.disabled=true;output.textContent='读取对应SEC来源，不使用其他市场补位…';
    const cancel=()=>current.abort();window.addEventListener('mm-workspace-context',cancel,{once:true});
    try{const response=await fetch('/api/stock/capital/compare?'+new URLSearchParams({symbols}),{signal:current.signal}),body=await response.json();if(current.signal.aborted||!section.isConnected||currentFundamentalSymbol!==captured)return;if(!response.ok||!body.success)throw Error(body.reason||'比较失败');output.innerHTML='<p>'+stockEscapeHtml(body.dataStatus+' · '+body.reason)+'</p>'+(body.data.rows.length?table(body.data.rows):'<p>无法比较：没有精确共同区间或来源失败</p>');fitTables();}catch(error){if(error.name!=='AbortError'&&section.isConnected)output.textContent=error.message;}finally{window.removeEventListener('mm-workspace-context',cancel);if(controller===current)event.target.disabled=false;}
  };
}
function renderFundamentalQuality(data, freshness) {
  const el = document.getElementById('fundamental-radar');
  if (!el) return;
  const m = data.metrics || {};
  const score = Number(data.score || 0);
  const scoreColor = score >= 78 ? 'var(--green)' : score >= 62 ? '#38a169' :
    score >= 48 ? '#b7791f' : 'var(--red)';
  const pct = value => value == null ? '--' : (Number(value) > 0 ? '+' : '') + Number(value).toFixed(1) + '%';
  const ratio = value => value == null ? '--' : Number(value).toFixed(2);
  const history = Array.isArray(data.history) ? data.history : [];
  const periodBasis = data.periodBasis === 'TTM' ? 'TTM' : 'Annual';
  const periodName = periodBasis === 'TTM' ? '季度' : '财年';
  const trendValues = history.map(point => point.netMarginPct);
  const cashTrendValues = history.map(point => point.operatingCashFlowMarginPct);
  const cards = [
    ['营收增长', pct(m.revenueGrowthPct), `${periodBasis}营收同比：(本期营收 / 上年同期营收 - 1) × 100%`],
    ['毛利率', pct(m.grossMarginPct), `${periodBasis}毛利率：毛利 / 营收 × 100%`],
    ['经营利润率', pct(m.operatingMarginPct), `${periodBasis}经营利润率：经营利润 / 营收 × 100%`],
    ['净利率', pct(m.netMarginPct), `${periodBasis}净利率：净利润 / 营收 × 100%`],
    ['现金流/净利', ratio(m.cashConversionRatio), `${periodBasis}现金转化：经营现金流 / 净利润`],
    ['应计占比', pct(m.accrualRatioPct), `${periodBasis}应计占资产：(净利润 - 经营现金流) / 总资产 × 100%`],
    ['流动比率', ratio(m.currentRatio), '最近申报时点：流动资产 / 流动负债'],
    ['负债/资产', pct(m.liabilitiesToAssetsPct), '最近申报时点：总负债 / 总资产 × 100%'],
    ['ROE', pct(m.returnOnEquityPct), `${periodBasis}ROE：(净利润 / 最近申报股东权益) × 100%`]
  ].map(([label, value, formula]) =>
    `<div title="${stockEscapeHtml(formula)}" style="background:var(--bg-secondary);border-radius:9px;padding:8px;min-width:0;cursor:help;">` +
      '<div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + label + '</div>' +
      '<strong style="font-size:12px;">' + value + '</strong><div style="font-size:9px;color:var(--text-secondary);margin-top:3px;">公式与口径悬停查看</div></div>'
  ).join('');
  const historyRows = (data.history || []).map(point =>
    '<tr>' +
      '<td style="padding:6px 4px;color:var(--text-secondary);">' + stockEscapeHtml(String(point.periodKey || point.endDate || '').replace(':', ' ')) + '</td>' +
      '<td style="padding:6px 4px;font-weight:600;">' + (point.revenueUsd == null ? '不可用' : '$' + compactUsd(point.revenueUsd)) + '</td>' +
      '<td style="padding:6px 4px;">' + pct(point.netMarginPct) + '</td>' +
      '<td style="padding:6px 4px;">' + pct(point.operatingCashFlowMarginPct) + '</td>' +
      '<td style="padding:6px 4px;">' + ratio(point.currentRatio) + '</td>' +
    '</tr>'
  ).join('');
  const factorCard = (item, tone) => `
    <div style="padding:9px 10px;border-radius:9px;background:var(--bg-secondary);border-left:3px solid ${tone};">
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:800;">
        <span>${safeNewsText(item.label)}</span><span style="color:${tone};">${safeNewsText(item.value)}</span>
      </div>
      <div style="margin-top:4px;color:var(--text-secondary);font-size:10.5px;line-height:1.45;">${safeNewsText(item.reason)}</div>
    </div>`;
  const factorPanel = (id, title, items, tone, emptyText) => `
    <section id="${id}" style="background:var(--bg-secondary);border-radius:10px;padding:10px;min-width:0;">
      <div style="font-weight:800;font-size:12px;color:${tone};">${title}</div>
      <div style="display:grid;gap:7px;margin-top:8px;">${items.length ? items.map(item => factorCard(item, tone)).join('') : `<div style="font-size:10.5px;color:var(--text-secondary);padding:5px 0;">${emptyText}</div>`}</div>
    </section>`;
  const missing = Array.isArray(data.missingFields) ? data.missingFields : [];
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;">${safeNewsText(data.companyName)}</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">${safeNewsText(data.symbol)} · ${periodBasis === 'TTM' ? 'TTM截至' : '财年截止'} ${safeNewsText(data.fiscalPeriodEnd)} · 最近相关申报 ${safeNewsText(data.reportFiledAt)}</small>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">规则汇总评分，不是历史命中率、收益概率或未来表现。</small>
          ${stockResearchFreshnessMarkup(freshness, { dataStatus: 'historical', source: 'SEC EDGAR XBRL companyfacts', sourceUpdatedAt: data.reportFiledAt, retrievedAt: data.retrievedAt || data.updatedAt, reason: '财务指标对应已提交的 SEC 报告期，不代表当前季度的实时经营情况。' })}
        </div>
        ${workspaceInlineRefresh('loadFundamentalQuality()', '刷新')}
        <span class="workspace-signal-badge" title="规则汇总评分，不是命中率、收益概率或未来表现" style="color:white;background:${scoreColor};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${score}/100 · ${safeNewsText(data.signalZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:7px;margin-top:11px;">${cards}</div>
      <div id="fundamental-history-trend" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-top:10px;">
        <div style="background:var(--bg-secondary);border-radius:10px;padding:10px;">
          <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:800;"><span>净利率趋势</span><span style="color:var(--text-secondary);">${history.length ? safeNewsText(String(history[history.length - 1].endDate || '').slice(0, 10)) : '暂无历史'}</span></div>
          ${workspaceTrendSvg(trendValues, 'var(--green)', '净利率')}
        </div>
        <div style="background:var(--bg-secondary);border-radius:10px;padding:10px;">
          <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:800;"><span>经营现金流率趋势</span><span style="color:var(--text-secondary);">${history.length ? `${history.length} ${periodName}` : '暂无历史'}</span></div>
          ${workspaceTrendSvg(cashTrendValues, 'var(--purple)', '经营现金流率')}
        </div>
      </div>
      ${historyRows ? `
        <div style="overflow-x:auto;margin-top:11px;border:1px solid var(--border);border-radius:10px;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;min-width:430px;">
            <thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);">
              <th style="text-align:left;padding:7px 4px;">${periodName}</th><th style="text-align:left;padding:7px 4px;">营收</th>
              <th style="text-align:left;padding:7px 4px;">净利率</th><th style="text-align:left;padding:7px 4px;">现金流</th>
              <th style="text-align:left;padding:7px 4px;">流动比</th></tr></thead>
            <tbody>${historyRows}</tbody>
          </table>
        </div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:10px;">
        ${factorPanel('fundamental-supporting-factors', '支持因素', data.supportingFactors || [], 'var(--green)', '暂无明显支持项，需结合原始指标判断。')}
        ${factorPanel('fundamental-risk-factors', '风险因素', data.riskFactors || [], 'var(--red)', '暂无已触发风险项，不代表没有风险。')}
      </div>
      <div style="margin-top:10px;padding:10px;border-radius:10px;background:color-mix(in srgb,${scoreColor} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}<br>
        <span style="color:var(--text-secondary);">${periodBasis === 'TTM' ? '按最近四个已披露季度计算 TTM' : '季度字段不足，回退至年度申报'} · 最近申报距今 ${data.dataAgeDays} 天 · 置信度 ${data.confidence}/100${missing.length ? ' · 缺失字段 ' + missing.length + ' 个' : ''}。</span>
      </div>
      ${missing.length ? `<div style="margin-top:8px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;"><strong>未覆盖字段：</strong>${missing.map(item => `<span style="display:inline-block;margin:2px 4px 0 0;padding:3px 6px;border-radius:99px;background:var(--bg-secondary);">${safeNewsText(item)}</span>`).join('')}</div>` : ''}
      <div style="margin-top:8px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">
        来源：SEC EDGAR XBRL / 10-Q、10-K。TTM 以可用季度申报合计，资产负债表指标取最近已披露时点；缺少连续季度时回退年度口径。基本面质量是筛选背景，不是买卖指令。
      </div>
    </div>`;
  renderStockCapitalHistory(el, data);
}
let currentShortSymbol = 'AAPL';
let shortInterestRequestToken = 0;
let marketBreadthController = null;
function abortMarketBreadth() {
  marketBreadthController?.abort();
  marketBreadthController = null;
}
async function loadMarketBreadth() {
  const el = document.getElementById('market-breadth-radar');
  const status = document.getElementById('market-breadth-updated');
  if (!el) return;
  abortMarketBreadth();
  const controller = new AbortController();
  marketBreadthController = controller;
  const current = () => marketBreadthController === controller;
  const announce = text => { if (status) status.textContent = text; };
  const failure = reason => {
    announce(reason);
    el.innerHTML = '<button type="button" class="tab active" onclick="loadMarketBreadth()">重试市场宽度</button>';
  };
  const timeout = setTimeout(() => {
    if (!current()) return;
    abortMarketBreadth();
    failure('市场宽度请求超时。可以重新读取 Nasdaq 快照。');
  }, 28_000);
  controller.signal.addEventListener('abort', () => {
    clearTimeout(timeout);
    el.setAttribute('aria-busy', 'false');
  }, { once: true });
  announce('正在读取 Nasdaq 市场宽度快照…');
  el.setAttribute('aria-busy', 'true');
  el.innerHTML = '<div class="skl skl-card" aria-hidden="true"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/market-breadth', { signal: controller.signal });
    const payload = await res.json();
    if (!current()) return;
    if (!res.ok || !payload?.success || !payload.data) return failure(payload?.reason || '暂时无法读取 Nasdaq 市场宽度快照。');
    renderMarketBreadth(payload.data);
    const stamp = Date.parse(payload.data.generatedAt);
    announce(Number.isFinite(stamp) ? '快照生成于 ' + new Date(stamp).toLocaleString('zh-CN') : '快照生成时间未知');
  } catch (error) {
    if (current()) failure('暂时无法读取 Nasdaq 市场宽度快照。');
  } finally {
    clearTimeout(timeout);
    if (current()) {
      marketBreadthController = null;
      el.setAttribute('aria-busy', 'false');
    }
  }
}
function renderMarketBreadth(data) {
  const el = document.getElementById('market-breadth-radar');
  if (!el) return;
  const color = data.signal === 'risk-on' ? 'var(--green)' :
    data.signal === 'constructive' ? '#2f855a' :
      data.signal === 'mixed' ? '#b7791f' : 'var(--red)';
  const compact = value => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(value) || 0);
  const signed = value => (Number(value) > 0 ? '+' : '') + Number(value).toFixed(2) + '%';
  const cards = [
    ['上涨占比', data.advancersPct.toFixed(1) + '%'],
    ['下跌占比', data.declinersPct.toFixed(1) + '%'],
    ['涨跌比', data.advanceDeclineRatioAvailable === false ? '无下跌样本' : data.advanceDeclineRatio.toFixed(2)],
    ['等权收益（筛选横截面）', data.returnComparison?.equalWeightPct == null ? '不可用' : signed(data.returnComparison.equalWeightPct)],
    ['市值加权估算', data.returnComparison?.capWeightedPct == null ? '不可用' : signed(data.returnComparison.capWeightedPct)],
    ['中位涨跌', signed(data.medianChangePct)],
    ['强涨 / 强跌', data.strongAdvancersPct.toFixed(1) + '% / ' + data.strongDeclinersPct.toFixed(1) + '%'],
    [data.coverage?.missingVolume ? '已知成交量' : '总成交', data.coverage?.missingVolume === data.totalCount ? '未知' : compact(data.totalVolume) + ' 股'],
    ['覆盖公司', data.totalCount.toLocaleString()]
  ].map(([label, value]) =>
    '<div style="background:var(--bg-secondary);border-radius:9px;padding:9px;min-width:0;">' +
      '<div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + label + '</div>' +
      '<strong style="font-size:12px;">' + stockEscapeHtml(value) + '</strong></div>'
  ).join('');
  const sectorRow = row =>
    '<tr><td style="padding:6px 4px;">' + safeNewsText(row.nameZh || row.name) + '</td>' +
      '<td style="padding:6px 4px;text-align:right;">' + row.count.toLocaleString() + '</td>' +
      '<td style="padding:6px 4px;text-align:right;">' + Number(row.advancersPct).toFixed(1) + '%</td>' +
      '<td style="padding:6px 4px;text-align:right;color:' + (row.averageChangePct >= 0 ? 'var(--green)' : 'var(--red)') + ';">' + signed(row.averageChangePct) + '</td></tr>';
  const sectorTable = rows => !rows.length ? '<p class="market-breadth-empty">当前快照没有板块样本。</p>' : `
    <div style="overflow-x:auto;border:1px solid var(--border);border-radius:10px;">
      <table style="width:100%;border-collapse:collapse;font-size:11px;min-width:360px;">
        <thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);">
          <th style="text-align:left;padding:7px 5px;">板块</th><th style="text-align:right;padding:7px 5px;">数量</th>
          <th style="text-align:right;padding:7px 5px;">上涨占比</th><th style="text-align:right;padding:7px 5px;">均值</th></tr></thead>
        <tbody>${rows.map(sectorRow).join('')}</tbody>
      </table>
    </div>`;
  const moverRows = [...data.gainers, ...data.losers];
  const moverNames = new Map(moverRows.map(row => [row.symbol, row.name]));
  const capCards = data.capGroups.map(group => `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:11px;padding:11px;min-width:0;">
      <div style="font-weight:700;font-size:12px;">${safeNewsText(group.labelZh)}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;font-size:10px;">
        <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 6px;">${group.count} 家</span>
        <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 6px;">上涨 ${group.count ? Number(group.advancersPct).toFixed(1) + '%' : '未知'}</span>
        <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 6px;">均值 ${group.count ? signed(group.averageChangePct) : '未知'}</span>
      </div>
      <div style="margin-top:8px;font-size:10.5px;line-height:1.45;color:var(--text-secondary);">${safeNewsText(group.adviceZh)}</div>
    </div>`).join('');
  const coverage = data.coverage;
  const coverageNote = coverage
    ? `来源返回 ${coverage.received} 行；已纳入 ${data.totalCount} 家；剔除缺少有效价格或涨跌等字段的 ${coverage.invalid} 行、重复代码 ${coverage.duplicateRows} 行。缺成交量 ${coverage.missingVolume} 家，缺市值 ${coverage.missingMarketCap} 家。`
    : '';
  const weightingNote = data.returnComparison?.capWeightedPct == null
    ? (data.returnComparison?.reason || '来源未提供足够市值字段，市值加权估算不可用。')
    : `等权覆盖 ${data.returnComparison.equalWeightCount} 家；市值加权覆盖 ${data.returnComparison.capWeightedCount} 家。市值权重用当日市值和个股涨跌幅反推前一日市值，仅为 Nasdaq screener 估算，不等同官方指数；当前横截面不含足够历史，跳空、均线覆盖率和创新高/新低统计暂不可用。`;
  const moversTable = !moverRows.length ? '<p class="market-breadth-empty">当前快照没有符合筛选条件的样本。</p>' : `
    <div style="overflow-x:auto;border:1px solid var(--border);border-radius:10px;">
      <table style="width:100%;border-collapse:collapse;font-size:11px;min-width:430px;">
        <thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);">
          <th style="text-align:left;padding:7px 5px;">代码</th><th style="text-align:left;padding:7px 5px;">公司</th>
          <th style="text-align:right;padding:7px 5px;">价格</th><th style="text-align:right;padding:7px 5px;">涨跌</th>
          <th style="text-align:right;padding:7px 5px;">成交</th></tr></thead>
        <tbody>${moverRows.map(row => `
          <tr><td style="padding:6px 5px;font-weight:700;">${safeNewsText(row.symbol)}</td>
            <td style="padding:6px 5px;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(row.name)}">${safeNewsText(row.name)}</td>
            <td style="padding:6px 5px;text-align:right;">$${Number(row.priceUsd).toFixed(2)}</td>
            <td style="padding:6px 5px;text-align:right;font-weight:700;color:${row.changePct >= 0 ? 'var(--green)' : 'var(--red)'};">${signed(row.changePct)}</td>
            <td style="padding:6px 5px;text-align:right;">${compact(row.volume)}</td></tr>`).join('')}</tbody>
      </table>
    </div>`;
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;"><div style="font-weight:800;font-size:14px;">美股整体参与度</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">Nasdaq 公共筛选器快照 · 覆盖 ${data.totalCount.toLocaleString()} 家</small></div>
        ${workspaceInlineRefresh('loadMarketBreadth()', '刷新宽度雷达')}
        <span class="workspace-signal-badge" style="color:white;background:${color};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${safeNewsText(data.signalZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(108px,1fr));gap:7px;margin-top:11px;">${cards}</div>
      <div style="margin-top:7px;font-size:10.5px;line-height:1.5;color:var(--text-secondary);">${safeNewsText(weightingNote)}</div>
      <div style="margin-top:11px;padding:10px;border-radius:10px;background:color-mix(in srgb,${color} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}<br>
        <span style="color:var(--text-secondary);">助手环境加分 ${data.regimeBoost > 0 ? '+' : ''}${data.regimeBoost} · 置信度 ${data.confidence}/100。</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin-top:13px;">
        <div><div style="font-weight:700;font-size:12px;margin-bottom:6px;">领涨板块</div>${sectorTable(data.leadingSectors)}</div>
        <div><div style="font-weight:700;font-size:12px;margin-bottom:6px;">落后板块</div>${sectorTable(data.laggingSectors)}</div>
      </div>
      <div style="margin-top:13px;"><div style="font-weight:700;font-size:12px;margin-bottom:6px;">市值分层广度</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;">${capCards || '<p class="market-breadth-empty">当前快照没有市值分层样本。</p>'}</div></div>
      <details style="margin-top:13px;">
        <summary style="cursor:pointer;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;"><span>高流动性涨跌样本</span><span class="collapse-chevron">▾</span></summary>
        <div style="margin-top:8px;">${moversTable}</div>
      </details>
      <small style="display:block;margin-top:9px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">
        ${coverageNote ? safeNewsText(coverageNote) + '<br>' : ''}
        来源：Nasdaq Public Screener。宽度是整体风险背景，不是单独买卖指令；指数权重、板块消息和单标的结构仍要一起看。
      </small>
    </div>`;
}
let globalSpotRequestId = 0;
async function loadGlobalMacroSpot() {
  const el = document.getElementById('global-spot-radar');
  const updated = document.getElementById('global-spot-updated');
  if (!el) return;
  const requestId = ++globalSpotRequestId;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/macro/global-spot');
    const payload = await res.json();
    if (requestId !== globalSpotRequestId) return;
    if (!payload.success || !payload.data) throw new Error(payload.error || 'no data');
    if (updated) updated.textContent = '更新 ' + new Date().toLocaleTimeString();
    renderGlobalMacroSpot(payload.data);
  } catch (e) {
    if (requestId !== globalSpotRequestId) return;
    if (updated) updated.textContent = '';
    el.innerHTML = '<div class="empty-tip">全球宏观现货暂时不可用，稍后可刷新重试。</div>';
  }
}
function renderGlobalMacroSpot(data) {
  const el = document.getElementById('global-spot-radar');
  if (!el) return;
  const signed = value => (Number(value || 0) > 0 ? '+' : '') + Number(value || 0).toFixed(2) + '%';
  const signalColor = data.signal === 'hard-asset-strong' ? '#b7791f' :
    data.signal === 'dollar-strong' ? '#2b6cb0' :
      data.signal === 'energy-shock' ? '#805ad5' : 'var(--text-secondary)';
  const assetCards = (data.assets || []).map(asset => {
    const up = Number(asset.changePct || 0) >= 0;
    const rangePos = asset.dayRangePositionPct == null ? null : Math.max(4,
      Math.min(96, Number(asset.dayRangePositionPct)));
    const trendRow = (label, value) => `
      <div style="display:flex;justify-content:space-between;gap:8px;font-size:10px;color:var(--text-secondary);">
        <span>${label}</span><strong style="color:${Number(value || 0) >= 0 ? 'var(--green)' : 'var(--red)'};">${signed(value)}</strong>
      </div>`;
    return `
      <article style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <div style="min-width:0;"><div style="font-weight:800;font-size:13px;">${safeNewsText(asset.nameZh)}</div>
            <small style="color:var(--text-secondary);">${safeNewsText(asset.symbol)} · ${safeNewsText(asset.unitZh)}</small></div>
          <strong style="font-size:11px;color:${up ? 'var(--green)' : 'var(--red)'};flex-shrink:0;">${signed(asset.changePct)}</strong>
        </div>
        <div style="display:flex;align-items:baseline;gap:6px;margin-top:9px;">
          <strong style="font-size:20px;line-height:1;">${Number(asset.price).toLocaleString(undefined,{maximumFractionDigits:2})}</strong>
          <span style="font-size:10px;color:var(--text-secondary);">最新</span>
        </div>
        ${rangePos == null ? '' : `
          <div style="margin-top:10px;">
            <div style="height:4px;border-radius:99px;background:var(--bg-secondary);overflow:hidden;">
              <div style="width:${rangePos}%;height:100%;border-radius:99px;background:${up ? 'var(--green)' : 'var(--red)'};"></div>
            </div>
            <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--text-secondary);margin-top:3px;">
              <span>日内低 ${asset.dayLow == null ? '--' : Number(asset.dayLow).toLocaleString()}</span>
              <span>位置 ${asset.dayRangePositionPct}%</span>
              <span>高 ${asset.dayHigh == null ? '--' : Number(asset.dayHigh).toLocaleString()}</span>
            </div>
          </div>`}
        ${asset.trend5dPct == null && asset.trend20dPct == null ? '' : `
          <div style="margin-top:9px;padding-top:8px;border-top:1px solid var(--border);display:grid;gap:3px;">
            ${trendRow('5 日趋势', asset.trend5dPct)}
            ${trendRow('20 日趋势', asset.trend20dPct)}
          </div>`}
        <small style="display:block;margin-top:7px;color:var(--text-secondary);font-size:9.5px;">更新：${safeNewsText(asset.updatedAtZh)}</small>
      </article>`;
  }).join('');
  const ratio = data.goldSilverRatio;
  const ratioLevel = !ratio ? '--' : ratio > 90 ? '白银相对偏弱 / 避险主导' :
    ratio > 75 ? '中性偏高' : ratio > 55 ? '中性偏低' : '白银相对偏强';
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:14px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:15px;">全球宏观现货锚点</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;line-height:1.45;">${safeNewsText(data.summaryZh)}</small>
        </div>
        ${workspaceInlineRefresh('loadGlobalMacroSpot()', '刷新宏观雷达')}
        <span class="workspace-signal-badge" style="color:white;background:${signalColor};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${safeNewsText(data.signalZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;margin-top:12px;">${assetCards}</div>
      ${ratio == null ? '' : `
        <div style="margin-top:12px;background:var(--bg-secondary);border-radius:10px;padding:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div><strong style="font-size:13px;">金银比 ${ratio}</strong>
            <div style="font-size:10.5px;color:var(--text-secondary);margin-top:2px;">${safeNewsText(ratioLevel)}</div></div>
          <span style="font-size:10px;background:var(--bg-card);border:1px solid var(--border);border-radius:99px;padding:4px 8px;">历史参考：55 中性偏低 · 75 中性 · 90 避险偏高</span>
        </div>`}
      <div style="margin-top:11px;padding:10px;border-radius:10px;background:color-mix(in srgb,${signalColor} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}
        <div style="margin-top:5px;color:var(--text-secondary);">助手倾向 ${safeNewsText(data.advisorBiasZh)} · 环境加分 ${data.regimeBoost > 0 ? '+' : ''}${data.regimeBoost} · 置信度 ${data.confidence}/100。</div>
      </div>
      ${(data.errors || []).length ? `<div style="margin-top:9px;padding:8px 10px;border-radius:9px;background:rgba(239,68,68,.08);color:var(--red);font-size:10.5px;">部分数据降级：${data.errors.map(item => safeNewsText(item)).join('；')}</div>` : ''}
      <small style="display:block;margin-top:9px;font-size:10px;color:var(--text-secondary);line-height:1.5;">
        来源：${(data.sources || []).map(item => safeNewsText(item)).join(' · ') || '免费公共行情'}。美元指数由 ECB 美元定盘价按官方篮子权重重建，商品为公共现货/连续报价。
      </small>
    </div>`;
}
async function loadShortInterest(symbol, name) {
  const el = document.getElementById('short-interest-radar');
  if (!el) return;
  if (symbol && String(symbol).trim()) {
    currentShortSymbol = String(symbol).trim().toUpperCase();
    if (name) window._shortName = name;
  }
  const token = ++shortInterestRequestToken;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/short-interest/' + encodeURIComponent(currentShortSymbol));
    const payload = await res.json();
    if (token !== shortInterestRequestToken) return;
    if (!payload.success || !payload.data) throw new Error(payload.error || 'no data');
    document.querySelectorAll('#short-interest-quick .tab').forEach(button => {
      button.classList.toggle('active', button.textContent.trim() === currentShortSymbol);
    });
    renderShortInterest(payload.data, payload);
  } catch (e) {
    if (token !== shortInterestRequestToken) return;
    el.innerHTML = '<div class="empty-tip">' + stockEscapeHtml(currentShortSymbol) + ' 暂无可读的 Nasdaq 空头利息，或数据暂时不可用。</div>';
  }
}
function renderShortInterest(data, freshness) {
  const el = document.getElementById('short-interest-radar');
  if (!el) return;
  const color = data.signal === 'covering' ? 'var(--green)' :
    data.signal === 'crowded' ? 'var(--red)' :
      data.signal === 'squeeze-risk' || data.signal === 'light' ? '#b7791f' : 'var(--text-secondary)';
  const signedPct = value => value == null ? '--' : (value > 0 ? '+' : '') + Number(value).toFixed(1) + '%';
  const cards = [
    ['空头利息', data.latest.interestShares.toLocaleString()],
    ['较上期变化', signedPct(data.interestChangePct)],
    ['日均成交', data.latest.avgDailyShareVolume.toLocaleString() + ' 股'],
    ['回补天数', Number(data.latest.daysToCover).toFixed(2) + ' 天'],
    ['历史分位', data.daysToCoverPercentile.toFixed(0) + '%'],
    ['数据滞后', data.dataAgeDays + ' 天']
  ].map(([label, value]) =>
    '<div style="background:var(--bg-secondary);border-radius:9px;padding:8px;min-width:0;">' +
      '<div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + label + '</div>' +
      '<strong style="font-size:12px;">' + stockEscapeHtml(value) + '</strong></div>'
  ).join('');
  const historyRows = data.history.slice(0, 8).map(row =>
    '<tr>' +
      '<td style="padding:6px 4px;color:var(--text-secondary);">' + stockEscapeHtml(row.settlementDate) + '</td>' +
      '<td style="padding:6px 4px;font-weight:600;">' + row.interestShares.toLocaleString() + '</td>' +
      '<td style="padding:6px 4px;">' + row.avgDailyShareVolume.toLocaleString() + '</td>' +
      '<td style="padding:6px 4px;">' + Number(row.daysToCover).toFixed(2) + '</td>' +
    '</tr>'
  ).join('');
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;">${safeNewsText(window._shortName || data.companyName || data.symbol)}</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">${safeNewsText(data.symbol)} · 结算日 ${safeNewsText(data.latest.settlementDate)}</small>
        </div>
        ${workspaceInlineRefresh('loadShortInterest()', '刷新')}
        <span class="workspace-signal-badge" style="color:white;background:${color};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${safeNewsText(data.signalZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:7px;margin-top:11px;">${cards}</div>
      ${stockResearchFreshnessMarkup(freshness, { dataStatus: 'historical', source: data.source || 'Nasdaq public short interest', sourceUpdatedAt: data.latest?.settlementDate, retrievedAt: data.retrievedAt, reason: '空头利息按结算周期发布，通常约半月更新，不是实时持仓。' })}
      ${historyRows ? `
        <div style="overflow-x:auto;margin-top:11px;border:1px solid var(--border);border-radius:10px;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;min-width:430px;">
            <thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);">
              <th style="text-align:left;padding:7px 4px;">结算日</th><th style="text-align:left;padding:7px 4px;">空头利息</th>
              <th style="text-align:left;padding:7px 4px;">日均量</th><th style="text-align:left;padding:7px 4px;">回补天数</th></tr></thead>
            <tbody>${historyRows}</tbody>
          </table>
        </div>` : ''}
      <div style="margin-top:10px;padding:10px;border-radius:10px;background:color-mix(in srgb,${color} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}
      </div>
      <div style="margin-top:8px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">
        来源：Nasdaq 公共空头利息，约每半月更新；置信度 ${data.confidence}/100。拥挤和逼空是风险背景，不是买卖指令。
      </div>
    </div>`;
}
let currentInstitutionalSymbol = 'AAPL';
let institutionalRequestToken = 0;
async function loadInstitutionalOwnership(symbol, name) {
  const el = document.getElementById('institutional-radar');
  if (!el) return;
  if (symbol && String(symbol).trim()) {
    currentInstitutionalSymbol = String(symbol).trim().toUpperCase();
    if (name) window._institutionalName = name;
  }
  const token = ++institutionalRequestToken;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/institutional/' + encodeURIComponent(currentInstitutionalSymbol));
    const payload = await res.json();
    if (token !== institutionalRequestToken) return;
    if (!payload.success || !payload.data) throw new Error(payload.error || 'no data');
    document.querySelectorAll('#institutional-quick .tab').forEach(button => {
      button.classList.toggle('active', button.textContent.trim() === currentInstitutionalSymbol);
    });
    renderInstitutionalOwnership(payload.data);
  } catch (e) {
    if (token !== institutionalRequestToken) return;
    el.innerHTML = '<div class="empty-tip">' + stockEscapeHtml(currentInstitutionalSymbol) + ' 暂无可读的机构持仓数据，ETF 或部分公司可能不覆盖。</div>';
  }
}
function renderInstitutionalOwnership(data) {
  const el = document.getElementById('institutional-radar');
  if (!el) return;
  const color = data.signal === 'accumulation' ? 'var(--green)' :
    data.signal === 'distribution' ? 'var(--red)' :
      data.signal === 'mixed' ? '#b7791f' : 'var(--text-secondary)';
  const signedShares = value => (Number(value) > 0 ? '+' : '') + Number(value || 0).toLocaleString();
  const signedPct = value => (Number(value) > 0 ? '+' : '') + Number(value || 0).toFixed(2) + '%';
  const compactShares = value => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(value) || 0);
  const groupCard = (label, group, positive) => `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:11px;padding:11px;min-width:0;">
      <div style="font-weight:700;font-size:12px;">${safeNewsText(label)}</div>
      <div style="font-size:16px;font-weight:800;margin-top:4px;color:${positive ? 'var(--green)' : positive === false ? 'var(--red)' : 'inherit'};">${group.holders.toLocaleString()}</div>
      <small style="color:var(--text-secondary);">${compactShares(group.shares)} 股</small>
    </div>`;
  const holderRows = data.topHolders.map(row => `
    <tr>
      <td style="padding:6px 5px;max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(row.name)}">${safeNewsText(row.name)}</td>
      <td style="padding:6px 5px;color:var(--text-secondary);">${safeNewsText(row.reportDate)}</td>
      <td style="padding:6px 5px;text-align:right;">${compactShares(row.shares)}</td>
      <td style="padding:6px 5px;text-align:right;font-weight:700;color:${row.shareChange > 0 ? 'var(--green)' : row.shareChange < 0 ? 'var(--red)' : 'var(--text-secondary)'};">${signedShares(row.shareChange)}</td>
      <td style="padding:6px 5px;text-align:right;">${compactUsd(row.marketValueUsd)}</td>
    </tr>`).join('');
  const cards = [
    ['机构持股比例', Number(data.ownershipPct).toFixed(2) + '%'],
    ['机构家数', data.totalHolders.toLocaleString()],
    ['净增减股数', signedShares(data.netShares)],
    ['净增减占比', signedPct(data.netSharePctOfHoldings)],
    ['增减家数广度', signedPct(data.netHolderBreadth)],
    ['报告最新龄', data.dataAgeDays + ' 天']
  ].map(([label, value]) =>
    '<div style="background:var(--bg-secondary);border-radius:9px;padding:9px;min-width:0;">' +
      '<div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + label + '</div>' +
      '<strong style="font-size:12px;">' + stockEscapeHtml(value) + '</strong></div>'
  ).join('');
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;">${safeNewsText(window._institutionalName || data.symbol)}</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">${safeNewsText(data.symbol)} · 报告日 ${safeNewsText(data.latestReportDate || '--')}</small>
        </div>
        ${workspaceInlineRefresh('loadInstitutionalOwnership()', '刷新')}
        <span class="workspace-signal-badge" style="color:white;background:${color};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${safeNewsText(data.signalZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(108px,1fr));gap:7px;margin-top:11px;">${cards}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:10px;">
        ${groupCard('增持', data.increasedPositions, true)}
        ${groupCard('新建仓', data.newPositions, true)}
        ${groupCard('持有不动', data.heldPositions, null)}
        ${groupCard('减持', data.decreasedPositions, false)}
        ${groupCard('清仓', data.soldOutPositions, false)}
      </div>
      <div style="margin-top:10px;padding:10px;border-radius:10px;background:color-mix(in srgb,${color} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}
      </div>
      ${holderRows ? `
        <div style="overflow-x:auto;margin-top:11px;border:1px solid var(--border);border-radius:10px;">
          <table style="width:100%;border-collapse:collapse;font-size:11px;min-width:520px;">
            <thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);">
              <th style="text-align:left;padding:7px 5px;">大持有人</th><th style="text-align:left;padding:7px 5px;">申报日</th>
              <th style="text-align:right;padding:7px 5px;">持股</th><th style="text-align:right;padding:7px 5px;">变动</th>
              <th style="text-align:right;padding:7px 5px;">市值</th></tr></thead>
            <tbody>${holderRows}</tbody>
          </table>
        </div>` : ''}
      <small style="display:block;margin-top:9px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">
        来源：Nasdaq 公共机构持仓；13F 数据天然滞后，置信度 ${data.confidence}/100。这是筹码背景，不是买卖指令。
      </small>
    </div>`;
}
let guruHoldingsView = 'managers';
let guruHoldingsRequestToken = 0;
let guruHoldingsSearchTimer = 0;
let guruCurrentManagerCik = '';
let guruCurrentStockSymbol = '';
let guruLastManagerPayload = null;
const GURU_STATUS_ZH = { cached: '已缓存的 SEC 披露', delayed: '缓存较旧', partial: '部分来源可用', empty: '来源成功，暂无匹配申报', unavailable: '来源不可用', failed: '请求失败', historical: '历史披露目录' };
function setGuruHoldingsView(view) {
  const nextView = ['stocks', 'consensus'].includes(view) ? view : 'managers';
  const previousView = guruHoldingsView;
  guruHoldingsView = nextView;
  guruCurrentManagerCik = '';
  document.querySelectorAll('[data-guru-view]').forEach(button => button.classList.toggle('active', button.dataset.guruView === guruHoldingsView));
  const search = document.getElementById('guru-holdings-search');
  const picker = document.getElementById('guru-holdings-stock-picker');
  const periodSelect = document.getElementById('guru-holdings-report-period');
  if (search) {
    if (guruHoldingsView === 'consensus' && previousView !== 'consensus') {
      search.value = previousView === 'stocks' ? guruCurrentStockSymbol : '';
    } else if (guruHoldingsView === 'managers' && previousView !== 'managers') {
      search.value = '';
    } else if (guruHoldingsView === 'stocks' && previousView === 'consensus') {
      search.value = guruCurrentStockSymbol || window._stockSelectedSymbol || '';
    }
    search.placeholder = guruHoldingsView === 'managers' ? '搜索机构、人物或 CIK'
      : guruHoldingsView === 'stocks' ? '输入股票代码查看持有人' : '可选：输入已核验股票代码筛选';
    search.setAttribute('aria-label', guruHoldingsView === 'managers' ? '搜索 13F 申报机构'
      : guruHoldingsView === 'stocks' ? '搜索持仓股票代码' : '筛选机构重合股票代码');
  }
  if (picker) picker.hidden = guruHoldingsView !== 'stocks';
  if (periodSelect) periodSelect.hidden = guruHoldingsView !== 'consensus';
  loadGuruHoldings();
}
function guruHoldingsSearchDebounce() {
  clearTimeout(guruHoldingsSearchTimer);
  guruHoldingsSearchTimer = setTimeout(() => {
    if (guruHoldingsView === 'stocks') {
      const symbol = String(document.getElementById('guru-holdings-search')?.value || '').trim().toUpperCase();
      if (/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) loadGuruStockHolders(symbol);
      else if (!symbol) loadGuruHoldings();
    } else if (guruHoldingsView === 'consensus') {
      const symbol = String(document.getElementById('guru-holdings-search')?.value || '').trim().toUpperCase();
      if (!symbol || /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) loadGuruConsensus();
      else {
        const status = document.getElementById('guru-holdings-source-status');
        if (status) status.textContent = '筛选请输入有效股票代码，或清空以查看全部已映射证券。';
      }
    } else {
      guruCurrentManagerCik = '';
      loadGuruHoldings();
    }
  }, 300);
}
function guruStatusText(status) { return GURU_STATUS_ZH[status] || '状态未知'; }
function guruSecureSecUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && url.hostname === 'www.sec.gov' && url.pathname.startsWith('/Archives/edgar/data/') ? url.href : '';
  } catch { return ''; }
}
function guruChangeLabel(change) {
  return ({ 'newly-disclosed': '新披露', increased: '增持股数', reduced: '减持股数', unchanged: '股数不变', 'not-disclosed': '本期未披露（不代表清仓）', unavailable: '变化不可比较' })[change] || '状态未知';
}
function loadGuruHoldings(force = false) {
  if (activeMarketScope !== 'stocks') return;
  if (guruHoldingsView === 'consensus') return loadGuruConsensus();
  if (guruHoldingsView === 'stocks') {
    loadGuruStockPicker();
    const symbol = String(document.getElementById('guru-holdings-search')?.value || guruCurrentStockSymbol || window._stockSelectedSymbol || currentStockSymbol || '').trim().toUpperCase();
    if (symbol && /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return loadGuruStockHolders(symbol, force);
  }
  return loadGuruManagerDirectory(force);
}
async function loadGuruConsensus() {
  const host = document.getElementById('guru-holdings-content');
  const status = document.getElementById('guru-holdings-source-status');
  const periodSelect = document.getElementById('guru-holdings-report-period');
  if (!host || activeMarketScope !== 'stocks' || guruHoldingsView !== 'consensus') return;
  const rawSymbol = String(document.getElementById('guru-holdings-search')?.value || '').trim().toUpperCase();
  if (rawSymbol && !/^[A-Z][A-Z0-9.-]{0,9}$/.test(rawSymbol)) return;
  const reportPeriod = String(periodSelect?.value || '').trim();
  const token = ++guruHoldingsRequestToken;
  if (status) status.textContent = '正在读取已保存的同报告期 SEC 13F 快照…';
  host.innerHTML = '<div class="empty-tip">正在按报告期与已核验证券身份汇总机构披露…</div>';
  const params = new URLSearchParams();
  if (reportPeriod) params.set('reportPeriod', reportPeriod);
  if (rawSymbol) params.set('symbol', rawSymbol);
  try {
    const response = await fetch('/api/stocks/guru-holdings/consensus' + (params.size ? '?' + params.toString() : ''), { credentials: 'include', cache: 'no-store' });
    const payload = await response.json();
    if (token !== guruHoldingsRequestToken || guruHoldingsView !== 'consensus' || activeMarketScope !== 'stocks') return;
    if (!response.ok || payload?.market !== 'stocks' || !Array.isArray(payload?.rows)) {
      throw new Error(payload?.reason || payload?.error || '机构重合请求失败');
    }
    const periods = Array.isArray(payload.availableReportPeriods) ? payload.availableReportPeriods : [];
    if (periodSelect) {
      periodSelect.innerHTML = periods.map(period => `<option value="${marketResearchEscape(period)}">${marketResearchEscape(period)}</option>`).join('')
        || '<option value="">暂无已保存报告期</option>';
      periodSelect.value = periods.includes(payload.reportPeriod) ? payload.reportPeriod : '';
    }
    if (status) status.textContent = `${guruStatusText(payload.dataStatus)} · ${payload.source || 'SEC EDGAR Form 13F'}${payload.reportPeriod ? ` · 报告期 ${payload.reportPeriod}` : ''}${payload.updatedAt ? ` · 快照 ${new Date(payload.updatedAt).toLocaleString('zh-CN')}` : ''}${payload.reason ? ` · ${payload.reason}` : ''}`;
    renderGuruConsensus(payload);
  } catch (error) {
    if (token !== guruHoldingsRequestToken || guruHoldingsView !== 'consensus') return;
    if (status) status.textContent = 'SEC 机构重合来源不可用';
    host.innerHTML = `<div class="empty-tip">${marketResearchEscape(error?.message || '请求失败')}。该视图只读取已保存申报，不会为了页面查询触发 SEC 抓取。</div>`;
  }
}
function renderGuruConsensus(payload) {
  const host = document.getElementById('guru-holdings-content');
  if (!host) return;
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const summary = `<div style="padding:9px 11px;border:1px solid var(--border);border-radius:9px;background:var(--bg-secondary);font-size:11px;line-height:1.6;margin-bottom:10px;"><strong>同一报告期机构重合</strong> · ${marketResearchEscape(payload.reportPeriod || '暂无报告期')} · 已跟踪 ${Number(payload.trackedManagerCount || 0)} 家 · 本期有申报 ${Number(payload.reportManagerCount || 0)} 家 · 缺报 ${Number(payload.missingManagerCount || 0)} 家 · 不可比较修订 ${Number(payload.incomparableManagerCount || 0)} 家<br><span style="color:var(--text-secondary);">只统计完全相同的报告期、CUSIP、证券类别和 Put/Call；股数变化按申报股数比较，不以市值推断。13F 是季度滞后披露，不代表实时持仓。</span>${payload.reason ? `<br><span style="color:var(--yellow);">${marketResearchEscape(payload.reason)}</span>` : ''}</div>`;
  const cards = rows.map(row => {
    const securityName = `${row.issuerName || '未命名证券'} · ${row.classTitle || '类别未知'}${row.putCall ? ` · ${row.putCall}` : ''}`;
    const ticker = row.symbol ? row.symbol : `未核验映射 · CUSIP ${row.cusip}`;
    const managers = (Array.isArray(row.managers) ? row.managers : []).map(manager => {
      const sourceUrl = guruSecureSecUrl(manager.sourceUrl);
      const managerName = manager.personAssociation || manager.filingName || 'SEC 申报主体';
      const safeCik = /^\d{1,10}$/.test(String(manager.cik || '')) ? String(manager.cik) : '';
      const managerControl = safeCik
        ? `<button type="button" class="link-button" data-guru-cik="${marketResearchEscape(safeCik)}" onclick="openGuruManagerFromHolder(this.dataset.guruCik)">${marketResearchEscape(managerName)}</button>`
        : `<strong>${marketResearchEscape(managerName)}</strong>`;
      const change = manager.shareDelta == null ? '—' : `${manager.shareDelta > 0 ? '+' : ''}${Number(manager.shareDelta).toLocaleString()}`;
      return `<tr><td style="padding:8px;border-top:1px solid var(--border);">${managerControl}<small style="display:block;color:var(--text-secondary);">${marketResearchEscape(manager.filingName || '')} · 报告期 ${marketResearchEscape(manager.reportPeriod || payload.reportPeriod || '未知')}</small></td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${manager.shares == null ? '—' : Number(manager.shares).toLocaleString()}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${change}<small style="display:block;color:var(--text-secondary);">${marketResearchEscape(guruChangeLabel(manager.change))}</small></td><td style="padding:8px;border-top:1px solid var(--border);">${sourceUrl ? `<a href="${marketResearchEscape(sourceUrl)}" target="_blank" rel="noopener noreferrer">SEC 原文 ↗</a>` : '原文不可用'}</td></tr>`;
    }).join('');
    return `<section style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:9px;background:var(--bg-secondary);"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;"><strong>${marketResearchEscape(securityName)}</strong><span>${marketResearchEscape(ticker)} · ${Number(row.disclosedManagerCount || 0)} 家申报主体</span></div><div style="overflow:auto;"><table style="width:100%;min-width:520px;border-collapse:collapse;font-size:11px;"><thead><tr style="color:var(--text-secondary);"><th style="text-align:left;padding:6px 8px;">申报主体 / 报告期</th><th style="text-align:right;padding:6px 8px;">报告股数</th><th style="text-align:right;padding:6px 8px;">相邻期股数变化</th><th style="text-align:left;padding:6px 8px;">来源</th></tr></thead><tbody>${managers || '<tr><td colspan="4" style="padding:8px;">该证券没有可比较的机构行。</td></tr>'}</tbody></table></div></section>`;
  }).join('');
  const emptyReason = payload.reason || (payload.dataStatus === 'empty'
    ? '该报告期来源成功，但没有已保存的可展示证券记录。'
    : '该报告期没有可用的机构重合记录。');
  const relationships=Array.isArray(payload.coholdingRelationships)?payload.coholdingRelationships:[];
  const overlap='<details class="mm-paper-marker-detail"><summary>机构两两共同披露 · '+relationships.length+' 对</summary><p>仅同报告期、同CUSIP/类别的正股股数披露；季度滞后、非实时，不是市场总持仓，不汇总机构股数。缺报不代表没有持仓。</p>'+(relationships.length?'<div class="mm-table-scroll"><table><thead><tr><th>机构 CIK</th><th>共同证券数</th><th>证券身份</th></tr></thead><tbody>'+relationships.map(pair=>'<tr><td>'+marketResearchEscape(pair.managerCiks.join(' / '))+'</td><td>'+Number(pair.commonSecurityCount)+'</td><td>'+marketResearchEscape(pair.securities.map(security=>(security.symbol||'未映射')+' · '+security.cusip+' / '+security.classTitle).join('；'))+'</td></tr>').join('')+'</tbody></table></div>':'<p>当前保存的同报告期披露不足以形成共同持有关系。</p>')+'</details>';
  host.innerHTML = `${summary}${overlap}${cards || `<div class="empty-tip">${marketResearchEscape(emptyReason)}</div>`}`;
  for(const table of host.querySelectorAll('.mm-table-scroll table')){table.style.cssText='min-width:560px;width:100%;border-collapse:collapse;font-size:12px';table.parentElement.style.cssText='max-width:100%;overflow:auto';for(const cell of table.querySelectorAll('th,td'))cell.style.cssText='padding:10px 12px;vertical-align:top;text-align:left;line-height:1.6;border-bottom:1px solid var(--border)';}
  const pairs=relationships.filter(pair=>Array.isArray(pair.managerCiks)&&pair.managerCiks.length===2&&pair.managerCiks.every(cik=>/^\d{1,10}$/.test(String(cik)))&&pair.managerCiks[0]!==pair.managerCiks[1]&&Number.isSafeInteger(pair.commonSecurityCount)&&pair.commonSecurityCount>0);
  const ciks=[...new Set(pairs.flatMap(pair=>pair.managerCiks))].sort().slice(0,20);
  if(ciks.length>1){
    const graph=document.createElement('section');graph.dataset.guruRelationshipGraph='';
    const positions=new Map(ciks.map((cik,index)=>{const angle=index/ciks.length*Math.PI*2-Math.PI/2;return [cik,{x:280+Math.cos(angle)*180,y:160+Math.sin(angle)*110}];}));
    const visible=pairs.filter(pair=>pair.managerCiks.every(cik=>positions.has(cik)));
    graph.innerHTML='<p>关系图只覆盖当前已保存、同报告期的正股披露；边表示共同证券数量，不表示资金规模或实时仓位。图内最多20家，完整数据见下表；缺报不等于无持仓。</p><div style="overflow:auto;max-width:100%"><svg viewBox="0 0 560 320" role="img" aria-label="同报告期机构共同披露关系图" style="display:block;width:100%;min-width:340px;max-height:360px">'+visible.map(pair=>{const [a,b]=pair.managerCiks.map(cik=>positions.get(cik));return '<line x1="'+a.x+'" y1="'+a.y+'" x2="'+b.x+'" y2="'+b.y+'" stroke="var(--purple)" stroke-opacity="0.45" stroke-width="'+Math.min(8,1+Math.sqrt(pair.commonSecurityCount))+'"><title>'+marketResearchEscape(pair.managerCiks.join(' / ')+'：共同披露 '+pair.commonSecurityCount+' 个证券身份')+'</title></line>';}).join('')+ciks.map(cik=>{const p=positions.get(cik);return '<circle cx="'+p.x+'" cy="'+p.y+'" r="7" fill="var(--purple)"/><text x="'+p.x+'" y="'+(p.y+23)+'" text-anchor="middle" style="fill:var(--text);font-size:12px">'+marketResearchEscape(cik)+'</text>';}).join('')+'</svg></div><div class="mm-action-tools" data-guru-relationship-controls></div>';
    graph.querySelectorAll('svg text').forEach((node,index)=>{node.textContent=String(index+1);node.style.fontSize='20px';node.setAttribute('aria-label','CIK '+ciks[index]);});
    const controls=graph.querySelector('[data-guru-relationship-controls]');for(const [index,cik] of ciks.entries()){const button=document.createElement('button');button.type='button';button.className='tab';button.dataset.guruRelationshipManager=cik;button.textContent=(index+1)+' · 查看机构 CIK '+cik;button.onclick=()=>{if(typeof openGuruManagerFromHolder==='function')openGuruManagerFromHolder(cik);};controls.append(button);}
    host.querySelector('details.mm-paper-marker-detail > summary')?.insertAdjacentElement('afterend',graph);
  }
}
async function loadGuruManagerDirectory(force = false) {
  const host = document.getElementById('guru-holdings-content');
  const status = document.getElementById('guru-holdings-source-status');
  if (!host || activeMarketScope !== 'stocks') return;
  const token = ++guruHoldingsRequestToken;
  if (status) status.textContent = '正在查询 SEC EDGAR Form 13F 申报目录…';
  if (force) guruCurrentManagerCik = '';
  const query = String(document.getElementById('guru-holdings-search')?.value || '').trim();
  try {
    const response = await fetch('/api/stocks/guru-holdings/managers?query=' + encodeURIComponent(query), { credentials: 'include', cache: 'no-store' });
    const payload = await response.json();
    if (token !== guruHoldingsRequestToken) return;
    if (!response.ok || !Array.isArray(payload?.data)) throw new Error(payload?.reason || payload?.error || '申报目录请求失败');
    guruLastManagerPayload = payload;
    if (status) status.textContent = `${guruStatusText(payload.dataStatus)} · ${payload.source || 'SEC EDGAR'}${payload.updatedAt ? ` · 更新 ${new Date(payload.updatedAt).toLocaleString('zh-CN')}` : ''}${payload.reason ? ` · ${payload.reason}` : ''}`;
    if (guruCurrentManagerCik) return loadGuruManagerReport(guruCurrentManagerCik, token);
    renderGuruHoldingsManagers(payload);
  } catch (error) {
    if (token !== guruHoldingsRequestToken) return;
    if (status) status.textContent = 'SEC 申报来源不可用';
    host.innerHTML = `<div class="empty-tip">${marketResearchEscape(error?.message || '请求失败')}。可以稍后重试，或在搜索框输入机构 CIK。</div>`;
  }
}
function renderGuruHoldingsManagers(payload) {
  const host = document.getElementById('guru-holdings-content');
  if (!host) return;
  const managers = Array.isArray(payload?.data) ? payload.data : [];
  if (!managers.length) { host.innerHTML = '<div class="empty-tip">没有匹配的 13F 申报主体。可尝试机构名称、关联人物或 CIK。</div>'; return; }
  host.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:8px;">${managers.map((manager, index) => `<button type="button" data-guru-manager-index="${index}" onclick="openGuruManagerFromList(this.dataset.guruManagerIndex)" style="text-align:left;color:var(--text);background:var(--bg-secondary);border:1px solid var(--border);border-radius:10px;padding:11px;cursor:pointer;"><strong>${marketResearchEscape(manager.personAssociation || manager.filingName)}</strong><small style="display:block;margin-top:3px;color:var(--text-secondary);">${marketResearchEscape(manager.filingName)} · CIK ${marketResearchEscape(manager.cik)}</small><small style="display:block;margin-top:5px;color:var(--text-secondary);">${manager.reportPeriod ? `报告期 ${marketResearchEscape(manager.reportPeriod)} · 申报 ${marketResearchEscape(manager.filedAt || '日期未知')}` : marketResearchEscape(manager.reason || guruStatusText(manager.dataStatus))}</small><small style="display:block;margin-top:3px;color:var(--text-secondary);">${marketResearchEscape(guruStatusText(manager.dataStatus))}</small></button>`).join('')}</div>`;
}
function openGuruManagerFromList(index) {
  const manager = guruLastManagerPayload?.data?.[Number(index)];
  if (!manager?.cik) return;
  guruCurrentManagerCik = String(manager.cik);
  loadGuruManagerReport(guruCurrentManagerCik);
}
async function loadGuruManagerReport(cik, tokenOverride) {
  const host = document.getElementById('guru-holdings-content');
  const status = document.getElementById('guru-holdings-source-status');
  if (!host || !/^\d{1,10}$/.test(String(cik))) return;
  const token = tokenOverride ?? ++guruHoldingsRequestToken;
  try {
    const [response, historyResponse] = await Promise.all([
      fetch('/api/stocks/guru-holdings/managers/' + encodeURIComponent(cik), { credentials: 'include', cache: 'no-store' }),
      fetch('/api/stocks/guru-holdings/managers/' + encodeURIComponent(cik) + '/history?limit=24', { credentials: 'include', cache: 'no-store' }).catch(() => null),
    ]);
    const payload = await response.json();
    if (token !== guruHoldingsRequestToken) return;
    if (!response.ok || !payload?.manager) throw new Error(payload?.reason || payload?.error || '申报详情不可用');
    if (historyResponse?.ok) {
      const historyPayload = await historyResponse.json();
      if (Array.isArray(historyPayload?.reports) && historyPayload.market === 'stocks') payload.history = historyPayload;
    }
    if (status) status.textContent = `${guruStatusText(payload.dataStatus)} · ${payload.source || 'SEC EDGAR'} · ${payload.updatedAt ? `抓取 ${new Date(payload.updatedAt).toLocaleString('zh-CN')}` : '暂无抓取时间'}${payload.reason ? ` · ${payload.reason}` : ''}`;
    renderGuruHoldingsReport(payload);
    renderGuruManagerHistory(payload.history);
  } catch (error) {
    if (token !== guruHoldingsRequestToken) return;
    if (status) status.textContent = 'SEC 申报来源不可用';
    host.innerHTML = `<div class="empty-tip">${marketResearchEscape(error?.message || '无法读取该申报主体的披露')}</div>`;
  }
}
function renderGuruHoldingsReport(payload) {
  const host = document.getElementById('guru-holdings-content');
  if (!host) return;
  const manager = payload.manager || {};
  const report = payload.latestReport;
  if (!report) {
    host.innerHTML = `<div style="margin-bottom:9px;"><button type="button" class="btn btn-secondary" onclick="backToGuruManagerList()">← 返回申报主体</button></div><div class="empty-tip">${marketResearchEscape(payload.reason || '暂无可用的 13F 报告')}。来源成功但无记录与来源失败会分别标记。</div>`;
    return;
  }
  const changes = Array.isArray(payload.changes) ? payload.changes : [];
  const positions = Array.isArray(report.positions) ? report.positions : [];
  const byIdentity = new Map(positions.map(position => [[position.cusip, position.classTitle, position.putCall || ''].join('|'), position]));
  const rows = changes.map(change => {
    const position = byIdentity.get([change.cusip, change.classTitle, change.putCall || ''].join('|'));
    return { ...change, position };
  }).sort((a, b) => Number(b.position?.reportedValueUsd || 0) - Number(a.position?.reportedValueUsd || 0));
  const filingUrl = guruSecureSecUrl(report.informationTableUrl || report.sourceUrl);
  const refreshButton = window.mm_isGuest ? '' : `<button type="button" class="btn btn-secondary" onclick="refreshGuruManager('${marketResearchEscape(manager.cik)}')">管理员刷新 SEC</button>`;
  host.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;"><button type="button" class="btn btn-secondary" onclick="backToGuruManagerList()">← 返回申报主体</button><button type="button" class="btn btn-secondary" onclick="setGuruHoldingsView('stocks')">查看热门股票持有人 →</button>${refreshButton}</div><div style="border:1px solid var(--border);border-radius:10px;padding:12px;background:var(--bg-secondary);"><strong>${marketResearchEscape(manager.personAssociation || manager.filingName)}</strong><div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">SEC 申报主体：${marketResearchEscape(manager.filerName || manager.filingName)} · CIK ${marketResearchEscape(manager.cik)}</div><div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">报告期截至 ${marketResearchEscape(report.reportPeriod || '未知')} · 申报时间 ${marketResearchEscape(report.filedAt || '未知')}</div><div style="font-size:11px;margin-top:7px;">${filingUrl ? `<a href="${marketResearchEscape(filingUrl)}" target="_blank" rel="noopener noreferrer">查看 SEC 原文申报 ↗</a>` : '原文链接不可用'}</div></div><div style="overflow:auto;margin-top:10px;border:1px solid var(--border);border-radius:10px;"><table style="width:100%;min-width:680px;border-collapse:collapse;font-size:11px;"><thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);"><th style="text-align:left;padding:8px;">申报证券</th><th style="text-align:left;padding:8px;">CUSIP</th><th style="text-align:right;padding:8px;">报告股数</th><th style="text-align:right;padding:8px;">相邻期变化</th><th style="text-align:right;padding:8px;">申报市值（USD）</th><th style="text-align:left;padding:8px;">状态</th></tr></thead><tbody>${rows.map(row => `<tr><td style="padding:8px;border-top:1px solid var(--border);">${marketResearchEscape(row.issuerName)} · ${marketResearchEscape(row.classTitle)}${row.putCall ? ` · ${marketResearchEscape(row.putCall)}` : ''}</td><td style="padding:8px;border-top:1px solid var(--border);">${marketResearchEscape(row.cusip)}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.currentShares == null ? '—' : Number(row.currentShares).toLocaleString()}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.shareDelta == null ? '—' : `${row.shareDelta > 0 ? '+' : ''}${Number(row.shareDelta).toLocaleString()}`}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.position?.reportedValueUsd == null ? '—' : '$' + Number(row.position.reportedValueUsd).toLocaleString(undefined, { maximumFractionDigits: 0 })}</td><td style="padding:8px;border-top:1px solid var(--border);">${marketResearchEscape(guruChangeLabel(row.change))}</td></tr>`).join('') || '<tr><td colspan="6" style="padding:12px;">该报告没有可展示的持仓明细。</td></tr>'}</tbody></table></div><div style="font-size:10.5px;color:var(--text-secondary);line-height:1.5;margin-top:8px;">${(payload.caveats || []).map(note => marketResearchEscape(note)).join(' ')}</div>`;
}
function renderGuruManagerHistory(history) {
  const host = document.getElementById('guru-holdings-content');
  if (!host || !history || !Array.isArray(history.reports)) return;
  window.MoneyMoneyGuruReplay?.render(host,history);
  const reports = history.reports.slice(0, 4);
  const reportCards = reports.map(report => {
    const positions = Array.isArray(report.positions) ? report.positions : [];
    const filingUrl = guruSecureSecUrl(report.informationTableUrl || report.sourceUrl);
    const topPositions = positions.slice().sort((a, b) => Number(b.reportedValueUsd || 0) - Number(a.reportedValueUsd || 0)).slice(0, 10);
    const table = topPositions.length
      ? `<div style="overflow:auto;margin-top:7px;"><table style="width:100%;min-width:460px;border-collapse:collapse;font-size:10.5px;"><thead><tr style="color:var(--text-secondary);"><th style="text-align:left;padding:5px;">证券 / 类别 / CUSIP</th><th style="text-align:right;padding:5px;">报告股数</th><th style="text-align:right;padding:5px;">申报市值 USD</th></tr></thead><tbody>${topPositions.map(position => `<tr><td style="padding:5px;border-top:1px solid var(--border);">${marketResearchEscape(position.issuerName)} · ${marketResearchEscape(position.classTitle)} · ${marketResearchEscape(position.cusip)}${position.putCall ? ` · ${marketResearchEscape(position.putCall)}` : ''}</td><td style="padding:5px;border-top:1px solid var(--border);text-align:right;">${Number(position.shares || 0).toLocaleString()}</td><td style="padding:5px;border-top:1px solid var(--border);text-align:right;">${position.reportedValueUsd == null ? '—' : '$' + Number(position.reportedValueUsd).toLocaleString(undefined, { maximumFractionDigits: 0 })}</td></tr>`).join('')}</tbody></table></div>`
      : '<div style="margin-top:7px;color:var(--text-secondary);">该期申报未提供可展示持仓行。</div>';
    return `<details style="border:1px solid var(--border);border-radius:9px;padding:8px 10px;background:var(--bg-secondary);"><summary style="cursor:pointer;">报告期 ${marketResearchEscape(report.reportPeriod || '未知')} · 申报 ${marketResearchEscape(report.filedAt || '未知')} · ${positions.length} 项 · ${marketResearchEscape(report.form || '13F')}</summary><div style="margin-top:6px;font-size:11px;">${filingUrl ? `<a href="${marketResearchEscape(filingUrl)}" target="_blank" rel="noopener noreferrer">查看该期 SEC 原文 ↗</a>` : '该期原文链接不可用'}</div>${table}</details>`;
  }).join('');
  host.insertAdjacentHTML('beforeend', `<section style="display:grid;gap:7px;margin-top:12px;"><strong>机构历史（最多四期，实际 ${reports.length} 期）</strong>${reportCards || '<div class="empty-tip">尚无已保存的历史报告期；不会用空季度补位。</div>'}</section>`);
}
function backToGuruManagerList() { guruCurrentManagerCik = ''; loadGuruManagerDirectory(); }
async function refreshGuruManager(cik) {
  if (window.mm_isGuest) return;
  const status = document.getElementById('guru-holdings-source-status');
  if (status) status.textContent = '正在向 SEC 请求最新可用申报…';
  try {
    const response = await fetch(`/api/stocks/guru-holdings/managers/${encodeURIComponent(cik)}/refresh`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.reason || payload?.error || '刷新失败');
    if (status) status.textContent = `${guruStatusText(payload.dataStatus)}${payload.reason ? ` · ${payload.reason}` : ''}`;
    guruCurrentManagerCik = String(cik);
    await loadGuruManagerReport(cik);
  } catch (error) { if (status) status.textContent = `SEC 刷新失败：${marketResearchEscape(error?.message || '请求失败')}`; }
}
async function loadGuruStockPicker() {
  const picker = document.getElementById('guru-holdings-stock-picker');
  if (!picker || picker.dataset.loading === '1') return;
  picker.dataset.loading = '1';
  try {
    const [breadthResponse, watchlistResponse] = await Promise.all([
      fetch('/api/stock/market-breadth', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).catch(() => null),
      fetch('/api/workspace/watchlist?scope=stocks&group=watchlist', { credentials: 'include', cache: 'no-store' }).then(response => response.ok ? response.json() : null).catch(() => null),
    ]);
    const selected = new Map();
    const breadth = breadthResponse?.data;
    for (const row of [...(breadth?.gainers || []).slice(0, 8), ...(breadth?.losers || []).slice(0, 8)]) {
      const symbol = String(row.symbol || '').trim().toUpperCase();
      if (/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) selected.set(symbol, { symbol, name: row.name || symbol, changePct: Number(row.changePct) });
    }
    for (const group of watchlistResponse?.groups || []) for (const item of group.items || []) {
      const id = String(item.instrumentId || item.id || '');
      const match = id.match(/^stock:[^:]+:([A-Z][A-Z0-9.-]{0,9})$/i);
      if (match) selected.set(match[1].toUpperCase(), { symbol: match[1].toUpperCase(), name: item.title || match[1].toUpperCase(), watchlist: true });
    }
    const items = [...selected.values()];
    if (!items.length) {
      picker.innerHTML = `<span style="color:var(--text-secondary);font-size:11px;">${breadthResponse ? '市场宽度来源未提供可用代码' : '市场宽度来源不可用'}；当前股票自选也没有标的。可在上方输入代码查询。</span>`;
      return;
    }
    picker.innerHTML = items.map(item => `<button type="button" class="tab${item.symbol === guruCurrentStockSymbol ? ' active' : ''}" data-guru-stock="${marketResearchEscape(item.symbol)}" onclick="loadGuruStockHolders(this.dataset.guruStock)">${marketResearchEscape(item.symbol)}${item.watchlist ? ' · 自选' : Number.isFinite(item.changePct) ? ` · ${item.changePct > 0 ? '+' : ''}${item.changePct.toFixed(2)}%` : ''}</button>`).join('');
  } finally { delete picker.dataset.loading; }
}
async function loadGuruStockHolders(symbol, force = false) {
  const normalized = String(symbol || '').trim().toUpperCase();
  const host = document.getElementById('guru-holdings-content');
  const status = document.getElementById('guru-holdings-source-status');
  if (!host || !/^[A-Z][A-Z0-9.-]{0,9}$/.test(normalized) || activeMarketScope !== 'stocks') return;
  guruCurrentStockSymbol = normalized;
  const input = document.getElementById('guru-holdings-search');
  if (input && input.value !== normalized && force) input.value = normalized;
  const token = ++guruHoldingsRequestToken;
  if (status) status.textContent = `正在查询 ${normalized} 对应的 SEC 披露…`;
  host.innerHTML = '<div class="empty-tip">正在汇总已核验 CUSIP 对应的 13F 披露…</div>';
  try {
    const response = await fetch('/api/stocks/guru-holdings/symbols/' + encodeURIComponent(normalized), { credentials: 'include', cache: 'no-store' });
    const payload = await response.json();
    if (token !== guruHoldingsRequestToken) return;
    if (!response.ok || !payload || payload.market !== 'stocks') throw new Error(payload?.reason || payload?.error || '股票持有人请求失败');
    if (status) status.textContent = `${guruStatusText(payload.dataStatus)} · ${payload.source || 'SEC EDGAR Form 13F'} · ${payload.updatedAt ? `抓取 ${new Date(payload.updatedAt).toLocaleString('zh-CN')}` : '暂无抓取时间'}${payload.reason ? ` · ${payload.reason}` : ''}`;
    renderGuruStockHolders(payload);
    document.querySelectorAll('[data-guru-stock]').forEach(button => button.classList.toggle('active', button.dataset.guruStock === normalized));
  } catch (error) {
    if (token !== guruHoldingsRequestToken) return;
    if (status) status.textContent = 'SEC 持仓数据不可用';
    host.innerHTML = `<div class="empty-tip">${marketResearchEscape(error?.message || '请求失败')}。没有可靠证券映射时不会按名称猜测。</div>`;
  }
}
function renderGuruStockHolders(payload) {
  const host = document.getElementById('guru-holdings-content');
  if (!host) return;
  const holders = Array.isArray(payload.holders) ? payload.holders : [];
  const mapping = payload.mapping;
  const rows = holders.map((row, index) => {
    const href = guruSecureSecUrl(row.sourceUrl);
    const manager = row.manager || {};
    const comparisonReason = row.reason
      ? `<small style="display:block;color:var(--text-secondary);max-width:220px;">${marketResearchEscape(row.reason)}</small>`
      : '';
    return `<tr><td style="padding:8px;border-top:1px solid var(--border);"><button type="button" class="link-button" data-guru-cik="${marketResearchEscape(manager.cik)}" onclick="openGuruManagerFromHolder(this.dataset.guruCik)">${marketResearchEscape(manager.personAssociation || manager.filingName || 'SEC 申报主体')}</button><small style="display:block;color:var(--text-secondary);">${marketResearchEscape(manager.filingName || '')}</small></td><td style="padding:8px;border-top:1px solid var(--border);">${marketResearchEscape(row.reportPeriod || '未知')}<small style="display:block;color:var(--text-secondary);">申报 ${marketResearchEscape(row.filedAt || '未知')}</small></td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.shares == null ? '—' : Number(row.shares).toLocaleString()}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.shareDelta == null ? '—' : `${row.shareDelta > 0 ? '+' : ''}${Number(row.shareDelta).toLocaleString()}`}<small style="display:block;color:var(--text-secondary);">${marketResearchEscape(guruChangeLabel(row.change))}</small>${comparisonReason}</td><td style="padding:8px;border-top:1px solid var(--border);text-align:right;">${row.reportedValueUsd == null ? '—' : '$' + Number(row.reportedValueUsd).toLocaleString(undefined, { maximumFractionDigits: 0 })}${row.portfolioWeightPct == null ? '' : `<small style="display:block;color:var(--text-secondary);">13F披露权重 ${Number(row.portfolioWeightPct).toFixed(2)}%</small>`}</td><td style="padding:8px;border-top:1px solid var(--border);">${href ? `<a href="${marketResearchEscape(href)}" target="_blank" rel="noopener noreferrer">SEC 原文 ↗</a>` : '原文不可用'}</td></tr>`;
  }).join('');
  host.innerHTML = `<div style="margin-bottom:9px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;"><strong>${marketResearchEscape(payload.instrument || guruCurrentStockSymbol)} · SEC 13F 披露持有人</strong><button type="button" class="btn btn-secondary" onclick="setGuruHoldingsView('managers')">← 投资人视角</button></div>${mapping ? `<div style="font-size:11px;color:var(--text-secondary);margin-bottom:8px;">证券映射：${marketResearchEscape(mapping.issuerName)} · CUSIP ${marketResearchEscape(mapping.cusip)} · ${marketResearchEscape(mapping.classTitle)}</div>` : ''}${rows ? `<div style="overflow:auto;border:1px solid var(--border);border-radius:10px;"><table style="width:100%;min-width:690px;border-collapse:collapse;font-size:11px;"><thead><tr style="background:var(--bg-secondary);color:var(--text-secondary);"><th style="text-align:left;padding:8px;">申报主体</th><th style="text-align:left;padding:8px;">报告期 / 申报日</th><th style="text-align:right;padding:8px;">股数</th><th style="text-align:right;padding:8px;">股数变化</th><th style="text-align:right;padding:8px;">申报市值</th><th style="text-align:left;padding:8px;">原文</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty-tip">${marketResearchEscape(payload.reason || (payload.dataStatus === 'empty' ? '来源成功，但所选报告未披露该证券；不代表清仓。' : '当前没有可用的 SEC 持仓快照。'))}</div>`}<div style="font-size:10.5px;color:var(--text-secondary);line-height:1.5;margin-top:8px;">${(payload.caveats || []).map(note => marketResearchEscape(note)).join(' ')}</div>`;
}
function openGuruManagerFromHolder(cik) {
  if (!/^\d{1,10}$/.test(String(cik))) return;
  guruHoldingsView = 'managers';
  guruCurrentManagerCik = String(cik);
  document.querySelectorAll('[data-guru-view]').forEach(button => button.classList.toggle('active', button.dataset.guruView === 'managers'));
  const picker = document.getElementById('guru-holdings-stock-picker');
  if (picker) picker.hidden = true;
  const periodSelect = document.getElementById('guru-holdings-report-period');
  if (periodSelect) periodSelect.hidden = true;
  loadGuruManagerReport(cik);
}
let currentAnalystSymbol = 'AAPL';
let analystRequestToken = 0;
async function loadAnalystConsensus(symbol, name) {
  const el = document.getElementById('analyst-radar');
  if (!el) return;
  if (symbol && String(symbol).trim()) {
    currentAnalystSymbol = String(symbol).trim().toUpperCase();
    if (name) window._analystName = name;
  }
  const token = ++analystRequestToken;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/stock/analyst/' + encodeURIComponent(currentAnalystSymbol));
    const payload = await res.json();
    if (token !== analystRequestToken) return;
    if (!payload.success || !payload.data) throw new Error(payload.error || 'no data');
    document.querySelectorAll('#analyst-quick .tab').forEach(button => {
      button.classList.toggle('active', button.textContent.trim() === currentAnalystSymbol);
    });
    renderAnalystConsensus(payload.data, payload);
  } catch (e) {
    if (token !== analystRequestToken) return;
    el.innerHTML = '<div class="empty-tip">' + stockEscapeHtml(currentAnalystSymbol) + ' 暂无可读的分析师共识；ETF 或新上市公司可能没有足够覆盖。</div>';
  }
}
function renderAnalystConsensus(data, freshness) {
  const el = document.getElementById('analyst-radar');
  if (!el) return;
  const color = data.signal === 'strong-buy' ? 'var(--green)' :
    data.signal === 'buy' ? '#16a34a' :
      data.signal === 'sell' ? '#ea580c' :
        data.signal === 'strong-sell' ? 'var(--red)' : 'var(--text-secondary)';
  const signedPct = value => (Number(value) > 0 ? '+' : '') + Number(value || 0).toFixed(2) + '%';
  const ratingCard = (label, count, tone) => `
    <div style="background:var(--bg-secondary);border-radius:9px;padding:9px;min-width:0;">
      <div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${safeNewsText(label)}</div>
      <strong style="font-size:15px;color:${tone};">${Number(count || 0).toLocaleString()}</strong>
    </div>`;
  const target = data.priceTargets || {};
  const targetLow = Number(target.low);
  const targetHigh = Number(target.high);
  const currentPrice = Number(data.currentPrice);
  const targetMedian = Number(target.median);
  const targetMarker = Number.isFinite(currentPrice) && Number.isFinite(targetLow) && Number.isFinite(targetHigh) && targetHigh > targetLow
    ? Math.max(0, Math.min(100, ((currentPrice - targetLow) / (targetHigh - targetLow)) * 100))
    : 50;
  const targetRange = Number.isFinite(targetLow) && Number.isFinite(targetHigh)
    ? `<div id="analyst-price-target-range" style="margin-top:10px;padding:10px;border-radius:10px;background:var(--bg-secondary);">
        <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:800;"><span>分析师目标价区间</span><span style="color:var(--text-secondary);">${target.count || 0} 位分析师 · ${safeNewsText(target.updated || '--')}</span></div>
        <div style="position:relative;height:12px;margin:13px 6px 7px;border-radius:99px;background:linear-gradient(90deg,var(--red),#b7791f 48%,var(--green));">
          <span style="position:absolute;left:${targetMarker}%;top:-4px;width:3px;height:20px;border-radius:4px;background:var(--text);transform:translateX(-50%);" title="现价"></span>
        </div>
        <div style="display:flex;justify-content:space-between;gap:8px;color:var(--text-secondary);font-size:10.5px;"><span>低 $${Number.isFinite(targetLow) ? targetLow.toFixed(2) : '--'}</span><span>中位 $${Number.isFinite(targetMedian) ? targetMedian.toFixed(2) : '--'} · 现价 $${Number.isFinite(currentPrice) ? currentPrice.toFixed(2) : '--'}</span><span>高 $${Number.isFinite(targetHigh) ? targetHigh.toFixed(2) : '--'}</span></div>
      </div>`
    : '';
  const actionCard = row => {
    const excerpt = row.sourceExcerpt ? `“${safeNewsText(row.sourceExcerpt)}”` : safeNewsText(row.summaryZh || '暂无可验证原文，以下为结构化事实摘要。');
    const href = workspaceExternalHref(row.sourceUrl);
    const rating = row.ratingOld && row.ratingNew && row.ratingOld !== row.ratingNew
      ? `${row.ratingOld} → ${row.ratingNew}` : row.ratingNew || '--';
    const targetText = row.targetOld != null || row.targetNow != null
      ? `$${row.targetOld == null ? '--' : Number(row.targetOld).toFixed(2)} → $${row.targetNow == null ? '--' : Number(row.targetNow).toFixed(2)}` : '--';
    return `<article style="padding:10px;border-radius:10px;background:var(--bg-secondary);border-left:3px solid ${row.actionZh === '上调' ? 'var(--green)' : row.actionZh === '下调' ? 'var(--red)' : '#b7791f'};">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
        <div style="min-width:0;"><strong style="font-size:12px;">${safeNewsText(row.analyst || '未注明分析师')}</strong><div style="margin-top:2px;color:var(--text-secondary);font-size:10.5px;">${safeNewsText(row.firm || '未注明机构')} · ${safeNewsText(row.date || '--')}</div></div>
        <span style="flex:0 0 auto;color:${row.actionZh === '上调' ? 'var(--green)' : row.actionZh === '下调' ? 'var(--red)' : '#b7791f'};font-weight:800;font-size:11px;">${safeNewsText(row.actionZh || '更新')}</span>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:7px;font-size:10.5px;color:var(--text-secondary);"><span style="padding:3px 6px;border-radius:99px;background:var(--bg-card);">评级 ${safeNewsText(rating)}</span><span style="padding:3px 6px;border-radius:99px;background:var(--bg-card);">目标价 ${safeNewsText(targetText)}</span>${row.analystRankPct != null ? `<span style="padding:3px 6px;border-radius:99px;background:var(--bg-card);">历史排名 ${safeNewsText(row.analystRankPct)}%</span>` : ''}</div>
      <div style="margin-top:7px;font-size:10.5px;line-height:1.5;color:var(--text);">${excerpt}</div>
      ${href ? `<a href="${href}" target="_blank" rel="noreferrer" style="display:inline-block;margin-top:6px;color:var(--purple);font-size:10.5px;">查看来源 ↗</a>` : ''}
    </article>`;
  };
  const actionRows = (data.recentActions || []).map(actionCard).join('');
  const history = Array.isArray(data.history) ? data.history : [];
  const historyScores = history.map(point => point.score);
  const firstScore = history.length ? Number(history[0].score) : NaN;
  const lastScore = history.length ? Number(history[history.length - 1].score) : NaN;
  const historyPanel = `<div id="analyst-history-trend" style="margin-top:10px;padding:10px;border-radius:10px;background:var(--bg-secondary);">
    <div style="display:flex;justify-content:space-between;gap:8px;font-size:11px;font-weight:800;"><span>共识评分历史趋势</span><span style="color:var(--text-secondary);">${history.length ? `${history.length} 个周期 · ${Number.isFinite(firstScore) && Number.isFinite(lastScore) ? (lastScore - firstScore >= 0 ? '+' : '') + (lastScore - firstScore).toFixed(2) : '--'}` : '暂无历史数据'}</span></div>
    ${workspaceTrendSvg(historyScores, color, '共识评分')}
  </div>`;
  const cards = [
    ['共识评分', `${Number(data.score).toFixed(2)} / 5`],
    ['覆盖分析师', data.totalAnalysts.toLocaleString()],
    ['买入占比', `${Number(data.buyRatioPct).toFixed(1)}%`],
    ['卖出占比', `${Number(data.sellRatioPct).toFixed(1)}%`],
    ['中位目标价', `$${Number(data.priceTargets.median).toFixed(2)}`],
    ['隐含空间', signedPct(data.impliedUpsidePctFromMedian)],
    ['3个月买入变化', signedPct(data.ratingTrend3mPct)],
    ['数据更新龄', `${data.dataAgeDays} 天`]
  ].map(([label, value]) =>
    '<div style="background:var(--bg-secondary);border-radius:9px;padding:9px;min-width:0;">' +
      '<div style="font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + label + '</div>' +
      '<strong style="font-size:12px;">' + stockEscapeHtml(value) + '</strong></div>'
  ).join('');
  el.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:14px;">
      <div class="workspace-signal-header" style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:14px;">${safeNewsText(window._analystName || data.nameFull || data.symbol)}</div>
          <small style="color:var(--text-secondary);display:block;margin-top:3px;">
            ${safeNewsText(data.symbol)} · 现价 $${Number(data.currentPrice).toFixed(2)} · 更新 ${safeNewsText(data.latestUpdated)}
          </small>
          ${stockResearchFreshnessMarkup(freshness, { dataStatus: 'delayed', source: data.source || 'StockAnalysis public analyst consensus', sourceUpdatedAt: data.latestUpdated, retrievedAt: data.retrievedAt, reason: '评级与目标价按公开来源发布时间更新，不是实时数据；现价来源单独列示。', supplementalSources: [{ field: '现价', source: data.priceSource || '公开报价源', updatedAt: data.priceUpdatedAt, reason: data.priceUpdatedAt ? null : '报价响应未返回可独立核验的来源时点。' }] })}
        </div>
        ${workspaceInlineRefresh('loadAnalystConsensus()', '刷新')}
        <span class="workspace-signal-badge" style="color:white;background:${color};border-radius:99px;padding:5px 10px;font-size:11px;flex-shrink:0;">${safeNewsText(data.consensusZh)}</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:7px;margin-top:11px;">${cards}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:7px;margin-top:10px;">
        ${ratingCard('强买', data.ratings.strongBuy, 'var(--green)')}
        ${ratingCard('买入', data.ratings.buy, '#16a34a')}
        ${ratingCard('持有', data.ratings.hold, 'inherit')}
        ${ratingCard('卖出', data.ratings.sell, '#ea580c')}
        ${ratingCard('强卖', data.ratings.strongSell, 'var(--red)')}
      </div>
      ${targetRange}
      ${historyPanel}
      <div style="margin-top:10px;padding:10px;border-radius:10px;background:color-mix(in srgb,${color} 8%,transparent);font-size:11px;line-height:1.55;">
        <strong>解读：</strong>${safeNewsText(data.adviceZh)}
      </div>
      ${actionRows ? `
        <section id="analyst-actions" style="margin-top:11px;display:grid;gap:8px;">
          <div style="font-size:12px;font-weight:800;">最近分析师动态 <span style="color:var(--text-secondary);font-weight:400;font-size:10.5px;">${(data.recentActions || []).length} 条</span></div>
          ${actionRows}
        </section>` : '<section id="analyst-actions" style="margin-top:11px;font-size:10.5px;color:var(--text-secondary);">暂无可读的分析师动态。</section>'}
      <small style="display:block;margin-top:9px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">
        来源：StockAnalysis 公共分析师共识 + 腾讯公共现价；评级和目标价可能滞后，置信度 ${data.confidence}/100。这是研究背景，不是买卖指令。
      </small>
    </div>`;
}
function compactUsd(value) {
  const amount = Number(value) || 0;
  if (Math.abs(amount) >= 1e12) return '$' + (amount / 1e12).toFixed(2) + 'T';
  if (Math.abs(amount) >= 1e9) return '$' + (amount / 1e9).toFixed(2) + 'B';
  if (Math.abs(amount) >= 1e6) return '$' + (amount / 1e6).toFixed(2) + 'M';
  if (Math.abs(amount) >= 1e3) return '$' + (amount / 1e3).toFixed(2) + 'K';
  return '$' + amount.toFixed(2);
}
async function loadGlobalMetrics() {
  const el = document.getElementById('global-crypto-metrics');
  if (!el) return;
  try {
    const res = await fetch('/api/crypto/global');
    const payload = await res.json();
    if (!payload.success || !payload.data) { el.innerHTML = ''; return; }
    const d = payload.data;
    const changeClass = value => Number(value) >= 0 ? 'bn-up' : 'bn-down';
    const sign = value => Number(value) >= 0 ? '+' : '';
    el.innerHTML = [
      ['总市值', compactUsd(d.totalMarketCapUsd), `${sign(d.marketCapChange24hPct)}${Number(d.marketCapChange24hPct).toFixed(2)}%`, changeClass(d.marketCapChange24hPct)],
      ['24h总量', compactUsd(d.totalVolumeUsd), `${sign(d.volumeChange24hPct)}${Number(d.volumeChange24hPct).toFixed(2)}%`, changeClass(d.volumeChange24hPct)],
      ['BTC占比', Number(d.bitcoinDominancePct).toFixed(2) + '%', '', ''],
      ['ETH占比', Number(d.ethereumDominancePct).toFixed(2) + '%', '', ''],
      ['平均24h', `${sign(d.averageChange24hPct)}${Number(d.averageChange24hPct).toFixed(2)}%`, '', changeClass(d.averageChange24hPct)]
    ].map(([label, value, extra, cls]) =>
      `<div class="metric-chip"><span style="font-size:11px;color:var(--text-secondary);">${label}</span><strong>${value}</strong>${extra ? `<small class="${cls}">${extra}</small>` : ''}</div>`
    ).join('');
  } catch(e) { el.innerHTML = ''; }
}
async function loadMacroCalendar() {
  const el = document.getElementById('macro-calendar');
  if (!el) return;
  const impact = document.getElementById('calendar-impact')?.value || 'all';
  const upcoming = document.getElementById('calendar-upcoming')?.checked ? 'true' : 'false';
  el.innerHTML = Array(3).fill('<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>').join('');
  try {
    const res = await fetch(`/api/macro/calendar?impact=${encodeURIComponent(impact)}&upcoming=${upcoming}`);
    const payload = await res.json();
    if (!payload.success || !payload.data?.events?.length) {
      el.innerHTML = '<div class="empty-tip">本周没有符合条件的事件</div>';
      return;
    }
    el.innerHTML = payload.data.events.map(event => {
      const date = new Date(event.date);
      const time = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
      }).format(date) + ' 北京时间';
      const facts = [
        event.actual ? `实际 ${event.actual}` : '',
        event.forecast ? `预期 ${event.forecast}` : '',
        event.previous ? `前值 ${event.previous}` : ''
      ].filter(Boolean).join(' · ');
      return `<div class="srch-item" style="cursor:default;align-items:flex-start;gap:10px;">
        <span class="impact-badge impact-${event.impact}">${event.impactLabel}</span>
        <span style="flex:1;"><strong>${event.country}</strong> ${event.title}<small style="display:block;color:var(--text-secondary);margin-top:4px;">${time}${facts ? ' · ' + facts : ''}</small></span>
      </div>`;
    }).join('');
  } catch(e) {
    el.innerHTML = '<div class="empty-tip">宏观日历加载失败，请稍后重试</div>';
  }
}
// --- Official U.S. Treasury yield curve ---
function formatYieldChange(bp) {
  if (bp === null || bp === undefined || !Number.isFinite(Number(bp))) return '';
  const value = Number(bp);
  const cls = value > 0 ? 'bn-down' : value < 0 ? 'bn-up' : '';
  const sign = value > 0 ? '+' : '';
  return `<div class="tenor-change ${cls}">${sign}${value} bp</div>`;
}
async function loadTreasuryYields() {
  const el = document.getElementById('treasury-yields');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/macro/treasury-yields');
    const payload = await res.json();
    if (!payload.success || !payload.data?.maturities?.length) {
      throw new Error(payload.error || 'No data');
    }
    const d = payload.data;
    const twoTen = d.spreads.find(item => item.label === '2s10s');
    const spreadText = twoTen ? `${twoTen.valuePct.toFixed(2)}%` : '--';
    const tenors = d.maturities;
    const width = 760, height = 230, left = 42, right = 18, top = 16, bottom = 44;
    const values = tenors.map(item => Number(item.yieldPct));
    let minY = Math.min(...values), maxY = Math.max(...values);
    if (minY === maxY) { minY -= .25; maxY += .25; }
    const padding = Math.max(.15, (maxY - minY) * .12);
    minY -= padding; maxY += padding;
    const minYears = Math.log(Math.min(...tenors.map(item => Number(item.years))));
    const maxYears = Math.log(Math.max(...tenors.map(item => Number(item.years))));
    const scaleX = years => left + ((Math.log(Number(years)) - minYears) / (maxYears - minYears)) * (width - left - right);
    const scaleY = value => top + ((maxY - Number(value)) / (maxY - minY)) * (height - top - bottom);
    const points = tenors.map(item => ({ ...item, x: scaleX(item.years), y: scaleY(item.yieldPct) }));
    const linePath = points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${height - bottom} L${points[0].x.toFixed(1)},${height - bottom} Z`;
    const gridValues = [minY + (maxY - minY) * .2, (minY + maxY) / 2, maxY - (maxY - minY) * .2];
    const labelledTenors = new Set(['3M', '2Y', '10Y', '30Y']);
    const svg = `
      <svg class="curve-svg" viewBox="0 0 ${width} ${height}" role="img" aria-current="page" aria-label="美国国债收益率曲线，最新数据 ${d.asOfLabel}">
        ${gridValues.map(value => `
          <line class="curve-grid-line" x1="${left}" x2="${width - right}" y1="${scaleY(value).toFixed(1)}" y2="${scaleY(value).toFixed(1)}"></line>
          <text class="curve-axis-text" x="8" y="${(scaleY(value) + 3).toFixed(1)}">${Number(value).toFixed(2)}%</text>
        `).join('')}
        <path class="curve-area" d="${areaPath}"></path>
        <path class="curve-line" d="${linePath}"></path>
        ${points.map(point => `
          <circle class="curve-dot" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5">
            <title>${point.label} ${Number(point.yieldPct).toFixed(2)}%</title>
          </circle>
          ${labelledTenors.has(point.label) ? `<text class="curve-axis-text" text-anchor="middle" x="${point.x.toFixed(1)}" y="${height - 22}">${point.label}</text>` : ''}
        `).join('')}
        <text class="curve-axis-text" text-anchor="middle" x="${(left + width - right) / 2}" y="${height - 4}">剩余期限（对数刻度）</text>
      </svg>`;
    el.innerHTML = `
      <div class="yield-card curve-card">
        <div class="yield-summary">
          <span class="yield-chip">日期<strong>${safeNewsText(d.asOfLabel)}</strong></span>
          <span class="yield-chip">10年期<strong>${(tenors.find(item => item.label === '10Y')?.yieldPct ?? 0).toFixed(2)}%</strong></span>
          <span class="yield-chip">2s10s利差<strong>${spreadText}</strong></span>
          ${d.curveInverted2s10s ? '<span class="inversion-badge">曲线倒挂</span>' : '<span class="yield-chip">曲线状态<strong>正常</strong></span>'}
          <span class="curve-hint">↔ 左右滑动查看完整曲线</span>
        </div>
        <div class="curve-scroll">${svg}</div>
      </div>
      <div class="yield-grid">
        ${tenors.map(item => `
          <div class="tenor-tile">
            <div class="tenor-label">${item.label}</div>
            <div class="tenor-value">${Number(item.yieldPct).toFixed(2)}%</div>
            ${formatYieldChange(item.changeBp)}
          </div>
        `).join('')}
      </div>
      <p style="margin:8px 2px 0;font-size:11px;color:var(--text-secondary);">官方每日票息收益率，来自美国财政部；bp 为与上一交易日的基点变化。</p>`;
  } catch(e) {
    el.innerHTML = '<div class="empty-tip">美债收益率加载失败，请稍后重试</div>';
  }
}
// --- Nasdaq earnings calendar ---
async function loadEarningsCalendar() {
  const listEl = document.getElementById('earnings-list');
  const summaryEl = document.getElementById('earnings-summary');
  const updatedEl = document.getElementById('earnings-updated');
  if (!listEl || !summaryEl) return;
  const requestedDate = document.getElementById('earnings-date')?.value?.trim();
  const query = requestedDate ? `?date=${encodeURIComponent(requestedDate)}` : '';
  listEl.innerHTML = Array(4).fill('<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>').join('');
  summaryEl.innerHTML = '';
  try {
    const res = await fetch(`/api/stock/earnings${query}`);
    const payload = await res.json();
    if (!payload.success || !payload.data) throw new Error(payload.error || 'No data');
    const d = payload.data;
    const dateInput = document.getElementById('earnings-date');
    if (dateInput && !dateInput.value) dateInput.value = d.date;
    const preMarket = d.items.filter(item => item.timing === 'pre').length;
    const afterHours = d.items.filter(item => item.timing === 'after').length;
    summaryEl.innerHTML = `
      <span class="earnings-chip">公司数量<strong>${d.count}</strong></span>
      <span class="earnings-chip">盘前<strong>${preMarket}</strong></span>
      <span class="earnings-chip">盘后<strong>${afterHours}</strong></span>
      <span class="earnings-chip">日期<strong>${safeNewsText(d.date)}</strong></span>
    `;
    updatedEl.textContent = `更新于 ${formatBeijingDateTime(d.fetchedAt)} · ${safeNewsText(d.source)}`;
    if (!d.items.length) {
      listEl.innerHTML = '<div class="empty-tip">当天没有收录的财报公司</div>';
      return;
    }
    listEl.innerHTML = d.items.slice(0, 20).map(item => {
      const facts = [
        item.marketCapLabel ? `市值 ${safeNewsText(item.marketCapLabel)}` : '',
        item.fiscalQuarter ? `财季 ${safeNewsText(item.fiscalQuarter)}` : '',
        item.epsForecast ? `预期EPS ${safeNewsText(item.epsForecast)}` : '',
        item.lastYearEps ? `去年同期 ${safeNewsText(item.lastYearEps)}` : ''
      ].filter(Boolean).map(fact => `<span class="earnings-fact">${fact}</span>`).join('');
      const timingClass = item.timing === 'pre' ? 'timing-pre' : item.timing === 'after' ? 'timing-after' : 'timing-unknown';
      return `
        <div class="earnings-item">
          <span class="ticker-badge">${safeNewsText(item.symbol)}</span>
          <span class="earnings-name">
            ${safeNewsText(item.name)}
            <span class="earnings-meta">${facts}</span>
          </span>
          <span class="timing-badge ${timingClass}">${safeNewsText(item.timingLabel)}</span>
        </div>`;
    }).join('');
    if (d.count > 20) {
      listEl.insertAdjacentHTML('beforeend', `<div class="empty-tip">仅显示市值前 20 家，共 ${d.count} 家</div>`);
    }
  } catch(e) {
    listEl.innerHTML = '<div class="empty-tip">财报日历加载失败，请稍后重试</div>';
    if (updatedEl) updatedEl.textContent = '';
  }
}
// --- Fear & Greed + Funding Rates ---
async function loadMarketSentiment() {
  const fgEl = document.getElementById('fear-greed-card');
  const frEl = document.getElementById('funding-rates-card');
  if (!fgEl || !frEl) return;
  fgEl.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div></div>';
  frEl.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div></div>';
  const loadJson = async url => {
    const response = await fetch(url);
    const payload = await response.json();
    if (!response.ok && payload?.success !== false) throw new Error(`HTTP ${response.status}`);
    return payload;
  };
  const [fgResult, fundingResult] = await Promise.allSettled([
    loadJson('/api/sentiment/fear-greed'),
    loadJson('/api/funding-rates?limit=10'),
  ]);

  if (fgResult.status === 'fulfilled' && fgResult.value.success
    && fgResult.value.data?.current && Array.isArray(fgResult.value.data.trend7d)) {
    const d = fgResult.value.data;
    const color = d.current.value <= 24 ? '#e74c3c' : d.current.value <= 44 ? '#f39c12' : d.current.value <= 55 ? '#f1c40f' : d.current.value <= 74 ? '#2ecc71' : '#27ae60';
    fgEl.innerHTML = `
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;">
        <div style="text-align:center;">
          <div style="font-size:36px;font-weight:800;color:${color};">${d.current.value}</div>
          <div style="font-size:11px;color:${color};">${safeNewsText(d.current.classificationZh)}</div>
        </div>
        <div style="flex:1;min-width:180px;display:flex;gap:6px;align-items:flex-end;height:48px;">
          ${d.trend7d.map(t => `<div style="flex:1;background:linear-gradient(to top,${t.value<=44?'#e74c3ccc':'#2ecc71cc'},transparent);border-radius:4px;position:relative;" title="${safeNewsText(t.date)}: ${safeNewsText(t.value)}"><span style="position:absolute;top:-14px;left:50%;transform:translateX(-50%);font-size:9px;color:var(--text-secondary);">${safeNewsText(t.value)}</span></div>`).join('')}
        </div>
        <small style="color:var(--text-secondary);">7日趋势</small>
      </div>`;
  } else {
    const reason = fgResult.status === 'rejected'
      ? fgResult.reason?.message
      : fgResult.value?.error || (fgResult.value?.success ? '响应格式无效' : '来源暂无数据');
    fgEl.innerHTML = `<div style="color:var(--red);">恐贪指数来源不可用${reason ? `：${safeNewsText(reason)}` : ''}</div>`;
  }

  if (fundingResult.status !== 'fulfilled' || !fundingResult.value.success || !fundingResult.value.data) {
    const reason = fundingResult.status === 'rejected' ? fundingResult.reason?.message : fundingResult.value?.error;
    frEl.innerHTML = `<div style="color:var(--red);">资金费率来源不可用${reason ? `：${safeNewsText(reason)}` : ''}</div>`;
    return;
  }

  const d = fundingResult.value.data;
  const coverage = d.coverage || {};
  const valid = Number(coverage.validFundingRateCount);
  const total = Number(coverage.sourceContractCount);
  const average = Number.isFinite(d.avgFundingPct)
    ? `${d.avgFundingPct > 0 ? '+' : ''}${Number(d.avgFundingPct).toFixed(4)}%`
    : '不可计算';
  const retrievedAt = d.fetchedAt ? safeNewsText(d.fetchedAt) : '未知';
  const coverageText = Number.isFinite(valid) && Number.isFinite(total) ? `${valid}/${total}` : '未知';
  const statusText = d.dataStatus === 'empty'
    ? '来源成功但暂无数据'
    : d.dataStatus === 'unavailable'
      ? '来源有响应但数据无效'
      : d.dataStatus === 'partial'
        ? '部分数据 / 源端观测时间未验证'
        : safeNewsText(d.dataStatus || '状态未知');
  if (d.dataStatus === 'empty' || d.dataStatus === 'unavailable' || !d.rows?.length) {
    frEl.innerHTML = `<div style="color:${d.dataStatus === 'empty' ? 'var(--text-secondary)' : 'var(--yellow)'};">${statusText}${d.reason ? `：${safeNewsText(d.reason)}` : ''}<div style="margin-top:5px;font-size:10px;">Gate.io · 获取时间 ${retrievedAt}${d.cacheStatus === 'hit' ? ' · 缓存命中' : ''}</div></div>`;
    return;
  }

  const reason = d.reason ? `<div style="font-size:10px;color:var(--text-secondary);margin:5px 0;">${safeNewsText(d.reason)}</div>` : '';
  frEl.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:8px;font-size:12px;color:var(--text-secondary);flex-wrap:wrap;">
      <span>全量有效 USDT 永续合约当前周期费率等权均值（未按周期归一） <strong>${average}</strong></span>
      <span>有效费率 <strong>${coverageText}</strong></span>
      ${d.extremePositive ? `<span>最高正费率 <strong style="color:var(--green)">+${Number(d.extremePositive.fundingRatePct).toFixed(3)}%</strong> ${safeNewsText(d.extremePositive.symbol)}</span>` : ''}
      ${d.extremeNegative ? `<span>最低负费率 <strong style="color:var(--red)">${Number(d.extremeNegative.fundingRatePct).toFixed(3)}%</strong> ${safeNewsText(d.extremeNegative.symbol)}</span>` : ''}
    </div>
    ${reason}
    <div style="font-size:10px;color:var(--text-secondary);margin-bottom:6px;">${statusText} · Gate.io 接口获取 ${retrievedAt} · 来源观测时间 ${d.sourceUpdatedAt ? safeNewsText(d.sourceUpdatedAt) : '未提供可验证时点'}${d.cacheStatus === 'hit' ? ' · 缓存命中' : ''}</div>
    <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:4px;">
      ${d.rows.slice(0, 10).map(r => `
        <div style="min-width:100px;padding:8px;border-radius:8px;background:var(--bg-card);border:1px solid var(--border);text-align:center;">
          <div style="font-size:10px;color:var(--text-secondary);">${safeNewsText(r.symbol.replace('_USDT',''))}</div>
          <div style="font-size:13px;font-weight:700;color:${r.fundingRatePct >= 0 ? 'var(--green)' : 'var(--red)'}">${r.fundingRatePct > 0 ? '+' : ''}${Number(r.fundingRatePct).toFixed(3)}%</div>
        </div>`).join('')}
    </div>`;
}
async function loadPerpetualCrowding() {
  const el = document.getElementById('perpetual-crowding');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/perpetual-crowding');
    const payload = await res.json();
    if (!payload.success || !payload.data?.rows?.length) throw new Error(payload.error || 'no data');
    const d = payload.data;
    const cards = d.rows.map(row => {
      const longCrowded = row.crowdState === 'long-crowded';
      const shortCrowded = row.crowdState === 'short-crowded';
      const color = longCrowded ? '#b7791f' : shortCrowded ? 'var(--red)' : 'var(--text-secondary)';
      const nextFunding = new Date(row.nextFundingAt).toLocaleString('zh-CN', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
      });
      const facts = [
        `资金费率 ${row.fundingRatePct > 0 ? '+' : ''}${Number(row.fundingRatePct).toFixed(4)}%`,
        `年化 ${Number(row.fundingAnnualizedPct).toFixed(1)}%`,
        `结算间隔 ${row.fundingIntervalHours}h`,
        `下次 ${nextFunding}`,
        `多空比 ${row.longShortRatio}`,
        `未平仓 $${Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(row.openInterestUsd)}`,
        `24h额 $${Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(row.volume24hUsd)}`
      ];
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${safeNewsText(row.symbol)}</strong>
            <span style="font-size:10px;color:white;background:${color};border-radius:99px;padding:3px 7px;">${safeNewsText(row.crowdZh)}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:6px;margin-top:9px;">
            ${facts.map(fact => `<div style="background:var(--bg-secondary);border-radius:8px;padding:7px;font-size:10.5px;line-height:1.35;">${safeNewsText(fact)}</div>`).join('')}
          </div>
          <div style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin-top:8px;">${safeNewsText(row.adviceZh)}</div>
        </div>`;
    }).join('');
    el.innerHTML = `
      <div style="font-size:11px;color:var(--text-secondary);margin-bottom:8px;line-height:1.45;">
        ${safeNewsText(d.summaryZh)} · 建议：${safeNewsText(d.advisorBiasZh)}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:8px;">${cards}</div>
      <small style="display:block;margin-top:8px;color:var(--text-secondary);">来源：Gate.io 公共永续合约 · 更新于 ${new Date(d.generatedAt).toLocaleTimeString('zh-CN')}</small>`;
  } catch (e) {
    el.innerHTML = '<div class="empty-tip">永续持仓拥挤雷达暂时不可用，稍后会自动重试。</div>';
  }
}
async function loadFundingCarry() {
  const el = document.getElementById('funding-carry');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/funding-carry');
    const payload = await res.json();
    if (!payload.success || !payload.data?.rows?.length) throw new Error(payload.error || 'no data');
    const d = payload.data;
    const signalClass = value => value.includes('研究级') ? 'background:var(--green);'
      : value.includes('可观察') ? 'background:#b7791f;' : 'background:var(--text-secondary);';
    const cards = d.rows.slice(0, 12).map(row => {
      const netColor = row.estimatedNetAnnualPct >= 8 ? 'var(--green)'
        : row.estimatedNetAnnualPct >= 2 ? '#b7791f' : 'var(--red)';
      const venues = row.venues.map(venue => `
        <span style="background:var(--bg-secondary);border-radius:8px;padding:4px 6px;">
          ${safeNewsText(venue.exchange)} ${venue.fundingRatePct > 0 ? '+' : ''}${venue.fundingRatePct.toFixed(4)}%
        </span>`).join('');
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong>${safeNewsText(row.baseAsset)}</strong>
            <span style="font-size:10px;color:white;border-radius:99px;padding:3px 7px;${signalClass(row.signalZh)}">${safeNewsText(row.signalZh)}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:6px;margin-top:9px;">
            <div style="background:var(--bg-secondary);border-radius:8px;padding:7px;">
              <small>毛价差年化</small><div style="font-weight:800;">${row.annualizedSpreadPct.toFixed(1)}%</div>
            </div>
            <div style="background:var(--bg-secondary);border-radius:8px;padding:7px;">
              <small>扣费参考</small><div style="font-weight:800;color:${netColor};">${row.estimatedNetAnnualPct.toFixed(1)}%</div>
            </div>
            <div style="background:var(--bg-secondary);border-radius:8px;padding:7px;">
              <small>置信</small><div style="font-weight:800;">${row.confidence}%</div>
            </div>
          </div>
          <div style="margin-top:8px;font-size:11px;line-height:1.45;">
            <span style="color:var(--green);font-weight:700;">做多 ${safeNewsText(row.longExchange)}</span>
            <span class="radar-chip">${row.longFundingPct > 0 ? '+' : ''}${row.longFundingPct.toFixed(4)}%</span>
            <span style="color:var(--red);font-weight:700;margin-left:6px;">做空 ${safeNewsText(row.shortExchange)}</span>
            <span class="radar-chip">${row.shortFundingPct > 0 ? '+' : ''}${row.shortFundingPct.toFixed(4)}%</span>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;font-size:10.5px;">${venues}</div>
        </div>`;
    }).join('');
    const sources = d.sources.map(source => `
      <span class="radar-chip">
        <span style="width:7px;height:7px;border-radius:99px;background:${source.ok ? 'var(--green)' : 'var(--red)'};"></span>
        ${safeNewsText(source.exchange)} ${source.ok ? source.count : '不可用'}
      </span>`).join('');
    el.innerHTML = `
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">${sources}</div>
      <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">${safeNewsText(d.summaryZh)} ${safeNewsText(d.advisorBiasZh)}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:8px;">${cards}</div>
      <small style="display:block;margin-top:8px;color:var(--text-secondary);line-height:1.5;">
        扣费参考只减去一次往返手续费，不包含基差、强平、保证金、借币、滑点和未来费率变化。这是研究筛选，不是自动下单建议。
      </small>`;
  } catch (e) {
    el.innerHTML = '<div class="empty-tip">跨所资金费雷达暂时不可用，稍后可刷新。</div>';
  }
}
async function loadOrderFlowLiquidity() {
  const el = document.getElementById('order-flow-liquidity');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/order-flow-liquidity');
    const payload = await res.json();
    if (!payload.success || !payload.data) {
      const reason = payload.reason || payload.error || '主动资金流来源未返回数据';
      el.innerHTML = `<div class="empty-tip">来源不可用：${safeNewsText(reason)}</div>`;
      return;
    }
    const d = payload.data;
    const statusLabels = { delayed: 'REST 快照', cached: '缓存快照', partial: '部分来源成功', unavailable: '来源不可用' };
    const formatRadarTime = value => Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString('zh-CN')
      : '时间未知';
    if (!Array.isArray(d.rows) || !d.rows.length) {
      const reason = d.reason || payload.reason || '当前没有可用的币种与盘口数据';
      el.innerHTML = `
        <div class="empty-tip" role="status">
          <strong>${safeNewsText(statusLabels[d.dataStatus] || '暂无数据')}</strong>
          <div style="margin-top:5px;">${safeNewsText(reason)}</div>
          <small style="display:block;margin-top:5px;">${safeNewsText(d.source || payload.source || 'Binance 公共现货来源')} · 抓取时间 ${safeNewsText(formatRadarTime(d.updatedAt || payload.updatedAt))}</small>
        </div>`;
      return;
    }
    const compactUsd = value => '$' + Intl.NumberFormat('en', {
      notation: 'compact', maximumFractionDigits: 1,
    }).format(Math.max(0, value));
    const cards = d.rows.map(row => {
      const positive = row.signal === 'inflow-confirmed';
      const negative = row.signal === 'outflow-confirmed'
        || (row.signal === 'book-leads' && row.bookState === 'ask-heavy')
        || (row.signal === 'flow-leads' && row.flowState === 'sell-heavy');
      const color = positive ? 'var(--green)' : negative ? 'var(--red)' : '#b7791f';
      const facts = [
        `价格 $${row.price} · ${row.change24hPct > 0 ? '+' : ''}${row.change24hPct}%`,
        `24h净主动流 ${row.netTakerFlow24hUsd > 0 ? '+' : '-'}${compactUsd(row.netTakerFlow24hUsd)}（${row.netFlowShare24hPct > 0 ? '+' : ''}${row.netFlowShare24hPct}%）`,
        `主动买占比 ${row.takerBuyShare24hPct}%`,
        `近4h动能 ${row.flowAccelerationPct > 0 ? '+' : ''}${row.flowAccelerationPct}pp`,
        `盘口偏离 ${row.bookImbalancePct > 0 ? '+' : ''}${row.bookImbalancePct}%`,
        `买/卖挂单 ${compactUsd(row.bidUsd)} / ${compactUsd(row.askUsd)}`,
        `近价承接 ${compactUsd(row.nearTouchLiquidityUsd)}`,
        `点差 ${row.spreadBps}bp`
      ];
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${safeNewsText(row.nameZh)} · ${safeNewsText(row.symbol)}</strong>
            <span style="font-size:10px;color:white;background:${color};border-radius:99px;padding:3px 7px;">${safeNewsText(row.signalZh)}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:6px;margin-top:9px;">
            ${facts.map(fact => `<div style="background:var(--bg-secondary);border-radius:8px;padding:7px;font-size:10.5px;line-height:1.35;">${safeNewsText(fact)}</div>`).join('')}
          </div>
          <small style="display:block;margin-top:7px;color:var(--text-secondary);line-height:1.45;">
            1小时K线开盘 ${safeNewsText(formatRadarTime(row.klineObservedAt))} · K线抓取 ${safeNewsText(formatRadarTime(row.klineRetrievedAt))}<br>
            盘口抓取 ${safeNewsText(formatRadarTime(row.depthRetrievedAt))} · 来源未提供盘口源端时间
          </small>
          <div style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin-top:8px;">${safeNewsText(row.adviceZh)}</div>
        </div>`;
    }).join('');
    const complete = d.dataStatus === 'delayed' || d.dataStatus === 'cached';
    const aggregate = complete && Number.isFinite(d.regimeBoost)
      ? `<strong style="color:${d.regimeBoost >= 0 ? 'var(--green)' : 'var(--red)'};">环境加分 ${d.regimeBoost > 0 ? '+' : ''}${safeNewsText(d.regimeBoost)}</strong>`
      : '<strong style="color:var(--text-secondary);">全市场综合加分暂不计算</strong>';
    const failures = Array.isArray(d.failures) && d.failures.length
      ? `<div role="status" style="border:1px solid var(--border);background:var(--bg-secondary);border-radius:9px;padding:8px 10px;margin:0 0 8px;color:var(--text-secondary);font-size:11px;line-height:1.5;">
          ${safeNewsText(d.reason || d.failures.map(item => `${item.symbol}: ${item.reason}`).join('；'))}
        </div>`
      : '';
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:7px;color:var(--text-secondary);font-size:11px;">
        <span>${safeNewsText(statusLabels[d.dataStatus] || '状态未知')} · 覆盖 ${safeNewsText(d.availableSymbols)}/${safeNewsText(d.expectedSymbols)} 个币种</span>
        <span>抓取于 ${safeNewsText(formatRadarTime(d.updatedAt || payload.updatedAt))}</span>
      </div>
      ${failures}
      <div style="font-size:11px;color:var(--text-secondary);margin-bottom:8px;line-height:1.45;">
        ${safeNewsText(d.summaryZh)} ${complete ? `· 建议：${safeNewsText(d.advisorBiasZh)}` : ''} ${aggregate}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:8px;">${cards}</div>
      <small style="display:block;margin-top:8px;color:var(--text-secondary);line-height:1.45;">
        来源：Binance 公共现货1小时K线主动买入额 + 盘口快照。K线时间为该小时开盘时间，盘口时间为本地抓取时间（非交易所时间）。
        ${Array.isArray(d.evidenceRefs) ? d.evidenceRefs.map(url => `<a href="${safeNewsText(url)}" target="_blank" rel="noopener noreferrer">来源接口 ↗</a>`).join(' · ') : ''}
      </small>`;
  } catch (e) {
    el.innerHTML = `<div class="empty-tip" role="status">主动资金流与盘口雷达请求失败：${safeNewsText(e?.message || '未知错误')}</div>`;
  }
}
async function loadCotRadar() {
  const el = document.getElementById('cot-radar');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/crypto/cot');
    const payload = await res.json();
    if (!payload.success || !payload.data?.assets?.length) throw new Error(payload.error || 'no data');
    const d = payload.data;
    const cards = d.assets.map(asset => {
      const longCrowded = asset.crowding === 'long-crowded';
      const shortCrowded = asset.crowding === 'short-crowded';
      const color = longCrowded ? '#b7791f' : shortCrowded ? 'var(--red)' : 'var(--text-secondary)';
      const netChange = asset.netNoncommercialChange;
      const facts = [
        `净多 ${Number(asset.netNoncommercial).toLocaleString()}`,
        `净占未平仓 ${asset.netPctOfOpenInterest}%`,
        `周变化 ${netChange > 0 ? '+' : ''}${Number(netChange).toLocaleString()}`,
        `多空比 ${asset.longShortRatio}`,
        `未平仓 ${Number(asset.openInterest).toLocaleString()}`
      ];
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${safeNewsText(asset.nameZh)} · ${safeNewsText(asset.symbol)}</strong>
            <span style="font-size:10px;color:white;background:${color};border-radius:99px;padding:3px 7px;">${safeNewsText(asset.signalZh)}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(105px,1fr));gap:6px;margin-top:9px;">
            ${facts.map(fact => `<div style="background:var(--bg-secondary);border-radius:8px;padding:7px;font-size:10.5px;line-height:1.35;">${safeNewsText(fact)}</div>`).join('')}
          </div>
          <div style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin-top:8px;">${safeNewsText(asset.adviceZh)}</div>
          <small style="display:block;margin-top:6px;color:var(--text-secondary);">报告日 ${safeNewsText(asset.reportDate)} · ${safeNewsText(asset.contractUnit)}</small>
        </div>`;
    }).join('');
    el.innerHTML = `
      <div style="font-size:11px;color:var(--text-secondary);margin-bottom:8px;line-height:1.45;">${safeNewsText(d.summaryZh)} ${safeNewsText(d.reportDelayZh)}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:8px;">${cards}</div>`;
  } catch(e) {
    el.innerHTML = '<div class="empty-tip">CFTC 机构持仓暂时不可用，稍后会自动随页面刷新。</div>';
  }
}
async function loadBitcoinOnchain() {
  const el = document.getElementById('bitcoin-onchain');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  let responseStatus = 'unavailable';
  try {
    const res = await fetch('/api/bitcoin-onchain');
    const payload = await res.json();
    responseStatus = payload.dataStatus || payload.data?.dataStatus || responseStatus;
    if (!payload.data) throw new Error(payload.reason || payload.error || '链上数据源没有返回结果');
    const d = payload.data;
    const dataStatus = d.dataStatus || payload.dataStatus || 'unavailable';
    const statusReason = d.reason || payload.reason || null;
    const signalColor = d.signal === 'healthy' ? 'var(--green)' : d.signal === 'cooling' ? 'var(--red)' : 'var(--text-secondary)';
    const statusLabel = ({ historical: '历史数据', partial: '部分成功', empty: '暂无数据', unavailable: '来源不可用' })[dataStatus] || '状态未知';
    const formatOnchainTime = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-CN') : '未知';
    const cards = (Array.isArray(d.metrics) ? d.metrics : []).map(metric => {
      const chip = (label, value) => value === null || value === undefined
        ? ''
        : `<span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">${safeNewsText(label)} ${value > 0 ? '+' : ''}${Number(value).toFixed(1)}%</span>`;
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${safeNewsText(metric.labelZh)}</strong>
            <span style="font-size:10px;color:white;background:${signalColor};border-radius:99px;padding:3px 7px;">${safeNewsText(d.signalZh)}</span>
          </div>
          <div style="font-size:19px;font-weight:800;margin-top:7px;">${safeNewsText(metric.displayZh)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
            ${chip('7日', metric.change7dPct)}
            ${chip('30日', metric.change30dPct)}
            <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">52周第 ${safeNewsText(metric.percentile52w)}% 分位</span>
          </div>
          <small style="display:block;margin-top:7px;color:var(--text-secondary);">来源样本：${safeNewsText(formatOnchainTime(metric.sourceUpdatedAt))} · ${safeNewsText(metric.sampleCount)} 个有效点</small>
        </div>`;
    }).join('');
    el.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--text-secondary);margin-bottom:8px;">
        <span>NVT ${d.nvtRatio === null ? '暂无' : safeNewsText(d.nvtRatio)}${d.nvtPercentile52w === null ? '（时间可对齐历史样本不足，暂无分位）' : `（52周第 ${safeNewsText(d.nvtPercentile52w)}% 分位）`}</span>
        <span>活跃分 ${d.activityScore === null ? '暂无' : safeNewsText(d.activityScore)}</span>
        <span>安全分 ${d.securityScore === null ? '暂无' : safeNewsText(d.securityScore)}</span>
      </div>
      <div style="font-size:12px;line-height:1.55;margin-bottom:9px;">
        ${safeNewsText(d.summaryZh)}<br>建议：${safeNewsText(d.advisorBiasZh)} <strong style="color:${signalColor};">${d.regimeBoost == null ? '环境加分 暂不计算' : `环境加分 ${d.regimeBoost > 0 ? '+' : ''}${safeNewsText(d.regimeBoost)}`}</strong>
      </div>
      ${cards && statusReason ? `<div class="empty-tip" data-onchain-data-status="${safeNewsText(dataStatus)}">${safeNewsText(statusReason)}</div>` : ''}
      ${cards ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;">${cards}</div>` : `<div class="empty-tip" data-onchain-data-status="${safeNewsText(dataStatus)}">${safeNewsText(statusReason || '暂无达到样本要求的链上指标')}</div>`}
      <small style="display:block;margin-top:8px;color:var(--text-secondary);">状态：${safeNewsText(statusLabel)} · 来源：${safeNewsText(d.source || payload.source || 'Blockchain.com Public Charts')} · 来源数据截至：${safeNewsText(d.sourceUpdatedAt ? formatOnchainTime(d.sourceUpdatedAt) : '各指标日期见卡片')} · MoneyMoney 抓取于：${safeNewsText(formatOnchainTime(d.retrievedAt || d.generatedAt || payload.retrievedAt))}</small>`;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e || '链上数据请求失败');
    const statusLabel = ({ historical: '历史数据', partial: '部分成功', empty: '暂无数据', unavailable: '来源不可用' })[responseStatus] || '状态未知';
    el.innerHTML = `<div class="empty-tip" data-onchain-data-status="${safeNewsText(responseStatus)}">比特币链上雷达${safeNewsText(statusLabel)}：${safeNewsText(reason)}</div>`;
  }
}
async function loadCrossAssetCorrelation() {
  const el = document.getElementById('cross-asset-correlation');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/cross-asset-correlation');
    const payload = await res.json();
    if (!payload.success || !payload.data?.rows?.length) throw new Error(payload.error || 'no data');
    const d = payload.data;
    const signalColor = d.signal === 'diversified' ? 'var(--green)' : d.signal === 'concentrated' ? 'var(--red)' : '#b7791f';
    const cards = d.rows.map(row => {
      const stress = row.state === 'deep-drawdown' || row.state === 'high-volatility' || row.state === 'highly-correlated';
      const color = row.state === 'normal' ? 'var(--text-secondary)' : stress ? 'var(--red)' : '#b7791f';
      return `
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:12px;padding:12px;min-width:0;">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <strong>${safeNewsText(row.nameZh)}</strong>
            <span style="font-size:10px;color:white;background:${color};border-radius:99px;padding:3px 7px;">${safeNewsText(row.stateZh)}</span>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
            <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">20日 ${row.change20dPct > 0 ? '+' : ''}${Number(row.change20dPct).toFixed(1)}%</span>
            <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">回撤 ${Number(row.drawdown90dPct).toFixed(1)}%</span>
            <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">年化波 ${Number(row.volatility30AnnualizedPct).toFixed(0)}%</span>
            <span style="background:var(--bg-secondary);border-radius:99px;padding:3px 7px;font-size:10px;">对SPY相关 ${Number(row.correlation30dToEquity).toFixed(2)}</span>
          </div>
          <div style="font-size:11px;color:var(--text-secondary);line-height:1.45;margin-top:8px;">${safeNewsText(row.adviceZh)}</div>
        </div>`;
    }).join('');
    el.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--text-secondary);margin-bottom:8px;">
        <span>分散分 <strong>${safeNewsText(d.diversificationScore)}</strong></span>
        <span>BTC/ETH-SPY 相关 <strong>${safeNewsText(d.averageCryptoEquityCorrelation)}</strong></span>
        <span>深度回撤 <strong>${safeNewsText(d.deepDrawdownCount)}</strong></span>
        <span>高压力资产 <strong>${safeNewsText(d.highStressCount)}</strong></span>
      </div>
      <div style="font-size:12px;line-height:1.55;margin-bottom:9px;">
        ${safeNewsText(d.summaryZh)}<br>建议：${safeNewsText(d.advisorBiasZh)} <strong style="color:${signalColor};">环境加分 ${d.regimeBoost > 0 ? '+' : ''}${safeNewsText(d.regimeBoost)}</strong>
      </div>
      ${(() => {
        const mx = d.correlationMatrix;
        if (!mx || !mx.labels || mx.labels.length < 2) return '';
        const cell = (v) => {
          const a = Math.min(Math.abs(v), 1);
          const color = v >= 0 ? `rgba(34,197,94,${(a * 0.75).toFixed(2)})` : `rgba(239,68,68,${(a * 0.75).toFixed(2)})`;
          return `<td style="background:${color};color:${a > 0.45 ? 'white' : 'var(--text)'};text-align:center;padding:5px 4px;font-size:10px;font-weight:600;border:1px solid var(--bg-card);min-width:44px;">${v.toFixed(2)}</td>`;
        };
        const headRow = `<tr><th style="padding:4px 6px;font-size:9.5px;color:var(--text-secondary);"></th>${mx.labels.map(l => `<th style="padding:4px 6px;font-size:10px;color:var(--text-secondary);">${safeNewsText(l.nameZh)}</th>`).join('')}</tr>`;
        const bodyRows = mx.values.map((row, i) =>
          `<tr><td style="padding:4px 6px;font-size:10.5px;font-weight:600;white-space:nowrap;">${safeNewsText(mx.labels[i].nameZh)}</td>${row.map(v => cell(v)).join('')}</tr>`
        ).join('');
        return `
          <div class="section-title" style="margin-top:14px;">🔥 相关性热力图（30 日）</div>
          <div style="overflow-x:auto;">
            <table style="border-collapse:collapse;width:100%;max-width:720px;">
              ${headRow}${bodyRows}
            </table>
          </div>
          <div style="display:flex;gap:12px;align-items:center;margin-top:6px;font-size:10.5px;color:var(--text-secondary);">
            <span>红 = 负相关</span>
            <span style="width:80px;height:8px;border-radius:99px;background:linear-gradient(to right,rgba(239,68,68,0.75),rgba(200,200,200,0.15),rgba(34,197,94,0.75));"></span>
            <span>绿 = 正相关</span>
          </div>`;
      })()}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;">${cards}</div>
      <small style="display:block;margin-top:8px;color:var(--text-secondary);">来源：Binance 公共日线 + Nasdaq 公共 ETF 历史 · 30 日收益窗 · 更新于 ${new Date(d.generatedAt).toLocaleTimeString('zh-CN')}</small>`;
  } catch (e) {
    el.innerHTML = '<div class="empty-tip">跨资产联动雷达暂时不可用，稍后会自动重试。</div>';
  }
}
async function loadEconomicIndicators() {
  const el = document.getElementById('economic-indicators');
  if (!el) return;
  el.innerHTML = Array(3).fill('<div class="skl skl-card"><div class="skl-line"></div></div>').join('');
  try {
    const res = await fetch('/api/economic-indicators');
    const payload = await res.json();
    if (!payload.success || !payload.data) { el.innerHTML = '<div style="color:var(--red);font-size:12px;">经济指标加载失败</div>'; return; }
    const d = payload.data;
    const cards = [];
    if (d.treasury.avgRatePct) cards.push({ label: '国债平均利率', value: d.treasury.avgRatePct.toFixed(2) + '%', sub: d.treasury.recordDate });
    if (d.unemployment) cards.push({ label: '失业率', value: d.unemployment.ratePct.toFixed(1) + '%', sub: d.unemployment.period, color: d.unemployment.ratePct > 5 ? 'var(--red)' : 'var(--green)' });
    if (d.cpi) cards.push({ label: 'CPI', value: d.cpi.value.toFixed(1), sub: d.cpi.changePct ? `环比 ${d.cpi.changePct > 0 ? '+' : ''}${d.cpi.changePct.toFixed(2)}%` : d.cpi.period });
    el.innerHTML = cards.length ? cards.map(c => `
      <div style="padding:12px;border-radius:12px;background:var(--bg-card);border:1px solid var(--border);">
        <div style="font-size:11px;color:var(--text-secondary);">${c.label}</div>
        <div style="font-size:20px;font-weight:700;margin-top:4px;color:${c.color || 'var(--text)'};">${c.value}</div>
        ${c.sub ? `<div style="font-size:10px;color:var(--text-secondary);margin-top:2px;">${c.sub}</div>` : ''}
      </div>`).join('') : '<div class="empty-tip">暂无数据</div>';
  } catch(e) {
    el.innerHTML = '<div style="color:var(--red);font-size:12px;">加载失败</div>';
  }
}
// --- Options radar: Deribit crypto + CBOE US equity/ETF ---
function renderMarketSourceExplanation(host,info){
  if(!host)return;
  if(window.MoneyTradingChart?.renderSourceDetails)return window.MoneyTradingChart.renderSourceDetails(host,info);
  host.querySelector('[data-market-source-details]')?.remove();
  const details=document.createElement('details'),summary=document.createElement('summary'),text=document.createElement('pre'),retry=document.createElement('button');
  details.dataset.marketSourceDetails='';summary.textContent='行情来源说明';text.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:inherit';
  const time=value=>value==null?'未提供':String(value);
  text.textContent=['来源：'+(info.source||'来源未知'),'源数据时间：'+time(info.sourceTime),'服务器抓取时间：'+time(info.fetchedAt),'本地接收时间：'+time(info.retrievedAt),'数据状态：'+(info.dataStatus||'unknown'),'蜡烛：不适用 · 交易时段：未知',info.reason||''].join('\n');
  retry.type='button';retry.className='tab';retry.textContent='重试当前行情';retry.hidden=typeof info.retry!=='function';retry.onclick=async()=>{if(retry.disabled)return;retry.disabled=true;try{await info.retry();}finally{retry.disabled=false;}};
  details.append(summary,text,retry);host.append(details);return details;
}
let optionsSnapshot = null;
let optionsSourceController = null;
function cancelOptionView(release) {
  optionsSourceController?.abort();
  optionsSourceController = null;
  optionsRequestId++;
  optionHistoryRequestId++;
  optionsLoading = false;
  if (!release) return;
  optionsSnapshot = null;
  for (const id of ['option-chain','option-iv-history','option-iv-term-structure','options-summary',
    'option-payoff-builder','option-strategies','options-updated','options-source-explanation']) {
    document.getElementById(id)?.replaceChildren();
  }
}
window.addEventListener('mm-workspace-context', ({detail}) => {
  cancelOptionView(detail?.market !== 'options' || !['option-chain','volatility','greeks','radar'].includes(detail.workspace));
});
window.addEventListener('mm-tab-context', ({detail}) => {
  if (detail?.tab !== 'options') cancelOptionView(true);
});
let optionsLoading = false;
let optionsRequestId = 0;
let optionHistoryRequestId = 0;
function optionMetricCard(label, value, hint = '') {
  return `<div class="idx-card"><div class="idx-name">${label}</div><div class="idx-price">${value}</div>${hint ? `<div style="font-size:10px;color:var(--text-secondary);margin-top:3px;">${hint}</div>` : ''}</div>`;
}
function setOptionAsset(asset) {
  optionsSnapshot = null;
  setWorkspaceInstrument(asset);
  document.getElementById('option-expiry').innerHTML = '<option>加载中...</option>';
  loadOptions();
}
function setOptionMarket(market) {
  const isEquity = market === 'us';
  document.getElementById('option-asset').style.display = isEquity ? 'none' : '';
  document.getElementById('equity-symbol-group').style.display = isEquity ? 'flex' : 'none';
  optionsSnapshot = null;
  document.getElementById('option-expiry').innerHTML = '<option>加载中...</option>';
  loadOptions();
}
function setEquitySymbol(symbol) {
  const normalized = symbol.toUpperCase();
  document.getElementById('option-symbol').value = normalized;
  setWorkspaceInstrument(normalized);
  loadOptions();
}
async function loadOptions(isSubmit = false) {
  if (window.mm_active_tab && window.mm_active_tab !== 'options') return;
  const market = document.getElementById('option-market')?.value || 'crypto';
  const asset = document.getElementById('option-asset')?.value || 'BTC';
  const symbol = (document.getElementById('option-symbol')?.value || 'SPY').trim().toUpperCase();
  if (isSubmit) setWorkspaceInstrument(market === "us" ? symbol : asset);
  if (market === 'us' && !symbol) throw new Error('请输入美股/ETF 代码');
  const loading = document.getElementById('options-loading');
  const errorEl = document.getElementById('options-error');
  const chainEl = document.getElementById('option-chain');
  const ivHost = document.getElementById('option-iv-term-structure');
  const historyHost = document.getElementById('option-iv-history');
  if (ivHost) ivHost.innerHTML = '';
  if (historyHost) historyHost.innerHTML = '<section class="option-iv-history"><strong>真实快照对照</strong><p>等待当前标的的期权链来源…</p></section>';
  document.getElementById('options-loading-text').textContent = market === 'us'
    ? `正在读取 CBOE ${symbol} 延迟期权链...`
    : '正在读取 Deribit 公开期权链...';
  const readKey = [market,asset,symbol].join('|');
  const retry = () => {
    if (!sourceController.signal.aborted && requestId === optionsRequestId &&
      document.getElementById('options-tab')?.classList.contains('active')) return loadOptions();
  };
  const requestId = ++optionsRequestId;
  optionHistoryRequestId++;
  optionsSourceController?.abort();const sourceController=new AbortController();optionsSourceController=sourceController;
  optionsLoading = true;
  loading.style.display = 'block';
  errorEl.style.display = 'none';
  chainEl.innerHTML = '';
  optionsSnapshot = null;
  for (const id of ['options-summary','option-strategies','option-payoff-builder','options-updated']) document.getElementById(id)?.replaceChildren();
  let observed = false;
  try {
    const res = await fetch(market === 'us' ? '/api/equity-options/' + encodeURIComponent(symbol) : '/api/options/' + asset,{signal:sourceController.signal});
    const payload = await res.json().catch(error => {
      if (requestId === optionsRequestId && !sourceController.signal.aborted) {
        observed = true;
        window.MoneyReadRecovery?.observe('options',readKey,false,retry,res.status,res.headers?.get('retry-after'));
      }
      throw error;
    });
    if (requestId !== optionsRequestId || sourceController.signal.aborted) return;
    observed = true;
    window.MoneyReadRecovery?.observe('options',readKey,res.ok && payload.success,retry,res.status,res.headers?.get('retry-after'), !payload.data?.expiries?.length);
    if (!res.ok && payload.success) throw new Error('期权来源 HTTP 异常');
    let sourceHost=document.getElementById('options-source-explanation');if(!sourceHost){sourceHost=document.createElement('div');sourceHost.id='options-source-explanation';chainEl.before(sourceHost);}
    if (requestId !== optionsRequestId || sourceController.signal.aborted) return;
    if (!payload.success || !payload.data?.expiries?.length){renderMarketSourceExplanation(sourceHost,{identity:'options:'+market+':'+symbol+':'+asset,source:payload.source,sourceTime:payload.sourceTime||null,fetchedAt:payload.updatedAt||null,retrievedAt:Date.now(),dataStatus:payload.success?'empty':'failed',reason:payload.reason||payload.error||'暂无可用期权',retry:()=>loadOptions()});throw new Error(payload.error || '暂无可用期权');}
    optionsSnapshot = payload.data;
    renderMarketSourceExplanation(sourceHost,{identity:'options:'+market+':'+symbol+':'+asset,source:payload.source||optionsSnapshot.source,sourceTime:payload.sourceTime||null,fetchedAt:payload.updatedAt||optionsSnapshot.fetchedAt||null,retrievedAt:new Date().toISOString(),dataStatus:payload.dataStatus||optionsSnapshot.dataStatus||'unknown',reason:payload.reason||'',retry:()=>loadOptions()});
    const expirySelect = document.getElementById('option-expiry');
    const previous = expirySelect.value;
    expirySelect.innerHTML = optionsSnapshot.expiries.map(expiry =>
      `<option value="${expiry.expiryMs}">${expiry.label} · ${expiry.daysToExpiry === 0 ? '今日到期' : expiry.daysToExpiry + '天'}</option>`
    ).join('');
    if (previous && [...expirySelect.options].some(option => option.value === previous)) expirySelect.value = previous;
    renderOptionChain();
    loadOptionIvSnapshotHistory(optionsSnapshot);
  } catch(error) {
    if (requestId !== optionsRequestId || sourceController.signal.aborted) return;
    if (!observed) window.MoneyReadRecovery?.observe('options',readKey,false,retry);
    if (historyHost) historyHost.replaceChildren();
    errorEl.textContent = '期权数据加载失败：' + error.message;
    errorEl.style.display = 'block';
  } finally {
    if (requestId === optionsRequestId) {
      loading.style.display = 'none';
      optionsLoading = false;
    }
  }
}
function renderOptionChain() {
  if (!optionsSnapshot) return;
  const expiryMs = Number(document.getElementById('option-expiry').value);
  const range = Number(document.getElementById('option-range').value);
  const expiry = optionsSnapshot.expiries.find(item => item.expiryMs === expiryMs) || optionsSnapshot.expiries[0];
  const summaryEl = document.getElementById('options-summary');
  const chainEl = document.getElementById('option-chain');
  const updatedEl = document.getElementById('options-updated');
  const spot = optionsSnapshot.spot;
  let strikes = [...new Set(expiry.rows.map(row => row.strike))].sort((a,b) => a-b);
  if (range > 0) {
    const nearestIndex = strikes.reduce((best, strike, index) => Math.abs(strike-spot) < Math.abs(strikes[best]-spot) ? index : best, 0);
    strikes = strikes.slice(Math.max(0, nearestIndex-range), nearestIndex+range+1);
  }
  const callMap = new Map(expiry.rows.filter(row => row.optionType === 'call').map(row => [row.strike, row]));
  const putMap = new Map(expiry.rows.filter(row => row.optionType === 'put').map(row => [row.strike, row]));
  const atmStrike = [...new Set(expiry.rows.map(row => row.strike))].reduce((best, strike) => Math.abs(strike-spot) < Math.abs(best-spot) ? strike : best, strikes[0] ?? spot);
  const quote = optionsSnapshot.quote;
  const gex = expiry.netGammaExposureUsd;
  const incompleteMetrics = Object.entries(expiry.dataQuality || {}).filter(([, coverage]) => coverage.status !== 'complete')
    .map(([field, coverage]) => `${({openInterest:'OI',volume:'成交量',impliedVolatility:'IV',gammaExposure:'GEX'})[field] || field} ${coverage.available}/${coverage.total}`);
  const gexHint = expiry.callWallStrike && expiry.putWallStrike
    ? `Call Wall ${expiry.callWallStrike.toLocaleString()} / Put Wall ${expiry.putWallStrike.toLocaleString()}`
    : (expiry.dataQuality?.gammaExposure?.status === 'complete' ? 'CBOE Gamma/OI 推导' : '来源未完整提供 Gamma/OI');
  summaryEl.innerHTML =
    optionMetricCard(optionsSnapshot.asset + ' 现价', '$' + spot.toLocaleString(undefined, {maximumFractionDigits: 2})) +
    optionMetricCard('标的日变', quote ? (quote.changePercent >= 0 ? '+' : '') + quote.changePercent.toFixed(2) + '%' : '--',
      quote ? `30D IV ${quote.iv30Pct ? quote.iv30Pct.toFixed(2) + '%' : '--'}` : 'Deribit 加密期权') +
    optionMetricCard(optionsSnapshot.market === 'us_equity' ? '近12期 PCR' : '全周期 PCR', optionsSnapshot.totalPutCallOIRatio == null ? '--' : optionsSnapshot.totalPutCallOIRatio.toFixed(2)) +
    optionMetricCard('本到期 PCR', expiry.putCallOIRatio == null ? '--' : expiry.putCallOIRatio.toFixed(2)) +
    optionMetricCard('最大痛点', expiry.maxPainStrike == null ? '--' : '$' + expiry.maxPainStrike.toLocaleString()) +
    optionMetricCard('Call/Put OI', optionMetric(expiry.callOpenInterest) + ' / ' + optionMetric(expiry.putOpenInterest), `成交 ${optionMetric(expiry.callVolume)} / ${optionMetric(expiry.putVolume)}`) +
    optionMetricCard('净 GEX / 1%', gex == null ? '--' : compactUsd(gex), gexHint) +
    (incompleteMetrics.length ? optionMetricCard('字段覆盖', '存在缺项', incompleteMetrics.join(' · ')) : '');
  renderOptionIvTermStructure(optionsSnapshot);
  renderOptionStrategies(expiry);
  updatedEl.textContent = optionsSnapshot.source + ' · 抓取于 ' + new Date(optionsSnapshot.fetchedAt).toLocaleTimeString('zh-CN') + ' · 抓取时间不等于合约逐笔报价时间';
  const cell = (row, field, prefix='') => row ? `<td>${prefix}${row[field]}</td>` : '<td>--</td>';
  chainEl.innerHTML = `
    <div class="chain-wrap"><table class="chain-table">
      <thead><tr>
        <th>OI</th><th>量</th><th>IV%</th><th>Delta</th><th>Bid/Ask</th><th>价差</th><th>报价质量</th><th>Premium</th><th class="strike-cell">行权价</th><th>Premium</th><th>报价质量</th><th>价差</th><th>Bid/Ask</th><th>Delta</th><th>IV%</th><th>量</th><th>OI</th>
      </tr></thead>
      <tbody>
        ${strikes.map(strike => {
          const call = callMap.get(strike); const put = putMap.get(strike);
          const bidAsk = row => row && (row.bidPrice || row.askPrice) ? `${row.bidPrice || '--'}/${row.askPrice || '--'}` : '--';
          const quoteQuality = row => {
            const quality = row?.quoteQuality;
            if (!quality) return '<td title="来源没有提供有效双边报价">无报价</td>';
            const color = quality.status === 'quoted' ? 'var(--green)' : quality.status === 'wide-spread' ? 'var(--red)' : 'var(--yellow)';
            const unit = optionsSnapshot.market === 'crypto' ? optionsSnapshot.asset : 'USD';
            const refs = quality.referenceAsk == null ? '参考买/卖价不可用' : `参考买 ${quality.referenceAsk} ${unit} · 卖 ${quality.referenceBid} ${unit}`;
            return `<td style="color:${color}" title="${refs}；只是盘口参考，不保证成交">${quality.label}</td>`;
          };
          const spread = row => `<td>${row?.spreadPct == null ? '--' : row.spreadPct.toFixed(1) + '%'}</td>`;
          const premium = row => !row || row.premiumUsd == null ? '--' : '$' + row.premiumUsd.toLocaleString(undefined,{maximumFractionDigits:2});
          const iv = row => !row || row.impliedVolPct == null ? '--' : row.impliedVolPct.toFixed(1);
          const delta = row => row && row.delta != null ? row.delta.toFixed(2) : '--';
          const classes = [strike === atmStrike ? 'atm' : '', strike === expiry.maxPainStrike ? 'max-pain' : ''].join(' ').trim();
          return `<tr class="${classes}">
            <td>${call ? optionMetric(call.openInterest) : '--'}</td><td>${call ? optionMetric(call.volume) : '--'}</td><td>${iv(call)}</td><td>${delta(call)}</td><td>${bidAsk(call)}</td>${spread(call)}${quoteQuality(call)}<td>${premium(call)}</td>
            <td class="strike-cell">${strike.toLocaleString()}${strike === atmStrike ? '<small style="display:block;font-weight:500;">ATM</small>' : ''}</td>
            <td>${premium(put)}</td>${quoteQuality(put)}${spread(put)}<td>${bidAsk(put)}</td><td>${delta(put)}</td><td>${iv(put)}</td><td>${put ? optionMetric(put.volume) : '--'}</td><td>${put ? optionMetric(put.openInterest) : '--'}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table></div>`;
  renderOptionPayoffBuilder(expiry);
}
function renderOptionIvTermStructure(snapshot) {
  const host = document.getElementById('option-iv-term-structure');
  if (!host) return;
  const structure = snapshot?.ivTermStructure;
  if (!structure) {
    host.innerHTML = '<section class="option-iv-term"><h3>当前链 IV 期限结构</h3><p>来源未提供期限结构数据。</p></section>';
    return;
  }
  const statusLabel = structure.status === 'available' ? '覆盖完整'
    : structure.status === 'partial' ? '部分覆盖' : '暂无有效配对';
  const escape = value => stockEscapeHtml(String(value ?? ''));
  const isNumber = value => value != null && value !== '' && Number.isFinite(Number(value));
  const pct = value => isNumber(value) ? `${Number(value).toFixed(2)}%` : '--';
  const pp = value => isNumber(value) ? `${Number(value) > 0 ? '+' : ''}${Number(value).toFixed(2)} 个百分点` : '--';
  const covered = `${Number(structure.coveredExpiries || 0)}/${Number(structure.totalExpiries || 0)} 个到期日`;
  const points = Array.isArray(structure.points) ? structure.points : [];
  const missing = Array.isArray(structure.missingExpiries) ? structure.missingExpiries : [];
  const expiryRows = [...points.map(point => ({ ...point, unavailable: false })), ...missing.map(point => ({ ...point, unavailable: true }))]
    .sort((a, b) => Number(a.expiryMs) - Number(b.expiryMs));
  const plotWidth = 760, plotHeight = 230, left = 52, right = 744, top = 18, bottom = 174;
  const ivValues = points.flatMap(point => [Number(point.callIvPct), Number(point.putIvPct), Number(point.atmIvPct)]).filter(Number.isFinite);
  const ivMin = ivValues.length ? Math.min(...ivValues) : 0;
  const ivMax = ivValues.length ? Math.max(...ivValues) : 100;
  const ivSpan = Math.max(ivMax - ivMin, 1);
  const yForIv = value => bottom - ((Number(value) - (ivMin - ivSpan * 0.12)) / (ivSpan * 1.24)) * (bottom - top);
  const xForIndex = index => expiryRows.length <= 1 ? (left + right) / 2 : left + index * (right - left) / (expiryRows.length - 1);
  const ivSeries = [
    { key: 'call', label: 'Call IV', color: 'var(--green)', value: point => point.callIvPct },
    { key: 'put', label: 'Put IV', color: 'var(--red)', value: point => point.putIvPct },
    { key: 'atm', label: 'ATM 均值', color: 'var(--purple)', value: point => point.atmIvPct },
  ];
  const seriesMarkup = ivSeries.map(series => {
    const segments = [];
    let segment = [];
    expiryRows.forEach((row, index) => {
      const value = row.unavailable ? null : Number(series.value(row));
      if (Number.isFinite(value)) segment.push({ index, value });
      else if (segment.length) { segments.push(segment); segment = []; }
    });
    if (segment.length) segments.push(segment);
    const paths = segments.filter(rows => rows.length > 1).map(rows => `<path class="option-iv-series" data-series="${series.key}" d="${rows.map((row, index) => `${index ? 'L' : 'M'} ${xForIndex(row.index).toFixed(2)} ${yForIv(row.value).toFixed(2)}`).join(' ')}" fill="none" stroke="${series.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
    const circles = segments.flat().map(row => `<circle data-expiry-ms="${Number(expiryRows[row.index].expiryMs)}" data-series-point="${series.key}" cx="${xForIndex(row.index).toFixed(2)}" cy="${yForIv(row.value).toFixed(2)}" r="3.7" fill="${series.color}"><title>${escape(series.label)} · ${escape(expiryRows[row.index].label)} · ${pct(row.value)}</title></circle>`).join('');
    return paths + circles;
  }).join('');
  const xLabels = expiryRows.map((row, index) => `<text x="${xForIndex(index).toFixed(2)}" y="202" text-anchor="middle" class="option-iv-axis-label">${escape(row.label)}${row.unavailable ? ' · 缺失' : ''}</text>`).join('');
  const grid = [0, 0.5, 1].map(ratio => {
    const y = top + ratio * (bottom - top);
    const value = ivMax + ivSpan * 0.12 - ratio * (ivSpan * 1.24);
    return `<line x1="${left}" y1="${y.toFixed(2)}" x2="${right}" y2="${y.toFixed(2)}" class="option-iv-grid"/><text x="${left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" class="option-iv-axis-label">${value.toFixed(1)}%</text>`;
  }).join('');
  const rows = [
    ...points.map(point => `<tr>
      <td>${escape(point.label)}<small>${Number(point.daysToExpiry)} 天</small></td>
      <td>${Number(point.atmStrike).toLocaleString(undefined, { maximumFractionDigits: 4 })}<small>距现价 ${pct(point.moneynessPct)}</small></td>
      <td>${pct(point.callIvPct)}</td><td>${pct(point.putIvPct)}</td>
      <td>${pct(point.atmIvPct)}</td><td>${pp(point.putMinusCallPp)}</td>
      <td>同档配对 ${Number(point.pairedContracts)}/2</td>
    </tr>`),
    ...missing.map(item => `<tr class="is-unavailable">
      <td>${escape(item.label)}<small>${Number(item.daysToExpiry)} 天</small></td>
      <td colspan="5">不可用：${escape(item.reason)}</td><td>未纳入</td>
    </tr>`),
  ].join('');
  const emptyRow = '<tr><td colspan="7">暂无符合条件的同到期、同执行价近 ATM 双边 IV 合约。</td></tr>';
  host.innerHTML = `<section class="option-iv-term" aria-label="当前期权链隐含波动率期限结构">
    <div class="option-iv-term-heading"><div><h3>当前链 IV 期限结构</h3>
      <p>同一来源快照中，按到期日取距现价 ${Number(structure.maxMoneynessPct).toFixed(1)}% 内最近的同执行价 Call/Put。</p></div>
      <span class="option-iv-term-status" data-state="${escape(structure.status)}">${statusLabel} · ${covered} · ${Number(structure.coveragePct || 0).toFixed(1)}%</span></div>
    <div class="option-iv-toolbar" role="group" aria-label="IV 期限结构显示方式"><button type="button" class="tab active" data-iv-view="curve" aria-pressed="true">曲线</button><button type="button" class="tab" data-iv-view="table" aria-pressed="false">表格</button><button type="button" class="tab" data-option-iv-evidence aria-expanded="false">数据证据</button></div>
    <div class="option-iv-chart" role="img" aria-label="当前链各到期日 Call、Put 与 ATM IV 曲线；缺失到期日不插值"><svg viewBox="0 0 ${plotWidth} ${plotHeight}" preserveAspectRatio="none" aria-hidden="true">${grid}${seriesMarkup}${xLabels}</svg>${points.length ? '' : '<p>暂无可绘制的有效 IV 点位。</p>'}</div>
    <div class="option-iv-legend"><span style="--iv-series-color:var(--green)">Call IV</span><span style="--iv-series-color:var(--red)">Put IV</span><span style="--iv-series-color:var(--purple)">ATM 均值</span></div>
    <div class="option-iv-term-table-wrap option-iv-table" hidden><table><thead><tr><th>到期日</th><th>近 ATM 行权价</th><th>Call IV</th><th>Put IV</th><th>ATM 均值</th><th>Put−Call IV差</th><th>覆盖</th></tr></thead>
      <tbody>${rows || emptyRow}</tbody></table></div>
    <div class="option-iv-evidence" data-option-iv-evidence-detail hidden><strong>当前 IV 数据证据</strong><span>来源 ${escape(structure.source)}</span><span>抓取时间 ${escape(new Date(structure.fetchedAt).toLocaleString('zh-CN'))}</span><span>状态 ${escape(statusLabel)} · ${covered}</span><span>现价基准 ${Number(structure.spot).toLocaleString(undefined, { maximumFractionDigits: 4 })}</span><span>${escape(structure.reason || '每个点位来自当前真实期权链的同到期、同执行价双边合约。')}</span></div>
    <small>当前链期限截面，不是历史 IV 曲线，也不构成价格预测；仅连接相邻且都有实际数据的到期点，不跨缺失期限插值。${structure.reason ? ` ${escape(structure.reason)}` : ''}</small>
  </section>`;
  const chart = host.querySelector('.option-iv-chart'), table = host.querySelector('.option-iv-table');
  host.querySelectorAll('[data-iv-view]').forEach(button => button.addEventListener('click', () => {
    const showTable = button.dataset.ivView === 'table';
    chart.hidden = showTable; table.hidden = !showTable;
    host.querySelectorAll('[data-iv-view]').forEach(item => { const active = item === button; item.classList.toggle('active', active); item.setAttribute('aria-pressed', String(active)); });
  }));
  const evidenceButton = host.querySelector('[data-option-iv-evidence]');
  evidenceButton?.addEventListener('click', () => {
    const evidence = host.querySelector('[data-option-iv-evidence-detail]');
    evidence.hidden = !evidence.hidden;
    evidenceButton.setAttribute('aria-expanded', String(!evidence.hidden));
  });
}

function optionSnapshotInstrument(snapshot) {
  const venue = snapshot?.market === 'us_equity' ? 'cboe' : 'deribit';
  const asset = String(snapshot?.asset || '').trim().toUpperCase();
  return asset ? `option:${venue}:${asset}` : '';
}

async function loadOptionIvSnapshotHistory(snapshot) {
  const host = document.getElementById('option-iv-history');
  if (!host) return;
  const requestId = ++optionHistoryRequestId;
  const instrument = optionSnapshotInstrument(snapshot);
  host.innerHTML = '<section class="option-iv-history"><strong>真实快照对照</strong><p>正在读取此标的已保存的期权链快照…</p></section>';
  if (!instrument) { host.innerHTML = '<section class="option-iv-history"><strong>真实快照对照</strong><p>无法确认当前期权标的身份。</p></section>'; return; }
  try {
    const query = new URLSearchParams({ market: 'options', instrument, metadata: '1' });
    const response = await fetch(`/api/options/history?${query}`, { cache: 'no-store', signal: typeof optionsSourceController !== 'undefined' ? optionsSourceController?.signal : undefined });
    const payload = await response.json();
    if (requestId !== optionHistoryRequestId || snapshot !== optionsSnapshot) return;
    if (!response.ok || !payload.success) throw new Error(payload.reason || '历史快照覆盖不可用');
    const quarantineNote = payload.snapshotHealth?.unavailableCount ? `<p role="status">${stockEscapeHtml(payload.reason || '部分历史快照损坏或未通过校验，原始证据已逻辑隔离。')}</p>` : '';
    const snapshots = (Array.isArray(payload.data) ? payload.data : [])
      .filter(row => row.instrument === instrument && row.source === snapshot.source && Number.isFinite(Date.parse(row.fetchedAt)))
      .sort((a, b) => Date.parse(a.fetchedAt) - Date.parse(b.fetchedAt));
    if (snapshots.length < 2) {
      host.innerHTML = `<section class="option-iv-history"><strong>真实快照对照</strong><p>${stockEscapeHtml(snapshots.length ? '当前标的只有 1 个同来源真实快照；至少累积两个不同时间快照后才能比较。' : (payload.reason || '当前标的尚无已保存的同来源期权快照。'))}</p><small>只比较本地真实快照，不回填或推测历史 IV。</small></section>`;
      if (quarantineNote) host.querySelector('section').insertAdjacentHTML('beforeend', quarantineNote);
      return;
    }
    const optionRows = snapshots.map((row, index) => `<option value="${stockEscapeHtml(row.id)}">${stockEscapeHtml(row.tradeDate || row.fetchedAt)} · ${stockEscapeHtml(new Date(row.fetchedAt).toLocaleTimeString('zh-CN'))} · ${stockEscapeHtml(row.contentHash?.slice(0, 8) || row.id.slice(-8))}</option>`).join('');
    host.innerHTML = `<section class="option-iv-history"><div class="option-iv-history-heading"><div><strong>真实快照对照</strong><p>${snapshots.length} 个 ${stockEscapeHtml(snapshot.source)} 快照 · ${stockEscapeHtml(snapshots[0].tradeDate)} 至 ${stockEscapeHtml(snapshots.at(-1).tradeDate)}</p></div><span>同一合约身份</span></div><div class="option-iv-history-controls"><label>之前<select data-option-iv-snapshot-before>${optionRows}</select></label><label>之后<select data-option-iv-snapshot-after>${optionRows}</select></label><button type="button" class="tab" data-option-iv-compare>比较所选快照</button></div><div data-option-iv-compare-output role="status">仅比较相同标的、来源和合约身份；历史不足或合约不匹配时不插值。</div></section>`;
    if (quarantineNote) host.querySelector('section').insertAdjacentHTML('beforeend', quarantineNote);
    const eventLabel=document.createElement('label'),eventInput=document.createElement('input');eventLabel.textContent='可选：明确股票事件证据ID ';eventInput.dataset.optionEventEvidence='';eventInput.maxLength=200;eventInput.placeholder='event-evidence-…；不按日期猜关联';eventLabel.append(eventInput);host.querySelector('.option-iv-history-controls').append(eventLabel);
    const before = host.querySelector('[data-option-iv-snapshot-before]');
    const after = host.querySelector('[data-option-iv-snapshot-after]');
    before.selectedIndex = Math.max(0, snapshots.length - 2);
    after.selectedIndex = snapshots.length - 1;
    const compareButton = host.querySelector('[data-option-iv-compare]');
    compareButton.addEventListener('click', async () => {
      const output = host.querySelector('[data-option-iv-compare-output]');
      host.querySelector('[data-option-event-output]')?.remove();
      const beforeRow = snapshots.find(row => row.id === before.value), afterRow = snapshots.find(row => row.id === after.value);
      if (!beforeRow || !afterRow || Date.parse(afterRow.fetchedAt) <= Date.parse(beforeRow.fetchedAt)) {
        output.textContent = '请选择时间先后明确的两个不同真实快照。'; return;
      }
      compareButton.disabled = true; output.textContent = '正在比较所选真实快照…';
      try {
        const compareQuery = new URLSearchParams({ instrument, fromId: beforeRow.id, toId: afterRow.id });
        if(eventInput.value.trim())compareQuery.set('eventRef',eventInput.value.trim());
        const compareResponse = await fetch(`/api/options/history/compare?${compareQuery}`, { cache: 'no-store' });
        const compared = await compareResponse.json();
        if(requestId!==optionHistoryRequestId||snapshot!==optionsSnapshot||!host.isConnected)return;
        if (!compareResponse.ok || !compared.success) throw new Error(compared.reason || '所选快照无法比较；管理员权限或来源校验失败');
        const change = compared.data?.changes?.[0];
        if (!change?.contracts?.length) { output.textContent = compared.reason || '两个真实快照之间没有相同合约身份；不推算差值。'; return; }
        if(compared.data.event){const e=compared.data.event,p=document.createElement('p');p.dataset.optionEventOutput='';p.textContent=e.title+' · 发生 '+e.occurredAt+' · 发布 '+e.publishedAt+' · 抓取 '+e.retrievedAt+' · 证据 '+e.id+' / '+e.hash+' · '+compared.reason;host.querySelector('section').append(p);}
        const fields = ['impliedVolPct', 'bidPrice', 'askPrice', 'volume', 'openInterest'];
        const rows = change.contracts.map(contract => `<tr><th>${stockEscapeHtml(contract.contract)}</th>${fields.map(field => { const value = contract.fields?.[field]; return `<td>${value?.before == null ? '--' : stockEscapeHtml(value.before)} → ${value?.after == null ? '--' : stockEscapeHtml(value.after)}${value?.delta == null ? `<small>${stockEscapeHtml(value?.reason || '缺少字段')}</small>` : `<small>${value.delta > 0 ? '+' : ''}${stockEscapeHtml(value.delta)}</small>`}</td>`; }).join('')}</tr>`).join('');
        output.innerHTML = `<p>${stockEscapeHtml(change.fromAt)} → ${stockEscapeHtml(change.toAt)} · ${change.contracts.length} 个相同合约</p><div class="option-iv-term-table-wrap"><table><thead><tr><th>合约</th><th>IV</th><th>买价</th><th>卖价</th><th>成交量</th><th>持仓量</th></tr></thead><tbody>${rows}</tbody></table></div><small>来源 ${stockEscapeHtml(compared.source || snapshot.source)} · 仅按相同合约 ID 比较；缺失字段不补齐，不生成历史曲线。</small>`;
      } catch (error) { output.textContent = error?.message || '历史快照比较失败'; }
      finally { compareButton.disabled = false; }
    });
  } catch (error) {
    if (requestId !== optionHistoryRequestId) return;
    host.innerHTML = `<section class="option-iv-history"><strong>真实快照对照</strong><p>读取失败：${stockEscapeHtml(error?.message || '未知错误')}</p></section>`;
  }
}
function optionMetric(value) {
  return value == null || !Number.isFinite(Number(value)) ? '--' : compactUsd(value);
}
function renderOptionPayoffBuilder(expiry) {
  const host = document.getElementById('option-payoff-builder');
  if (!host) return;
  if (optionsSnapshot?.market !== 'us_equity') {
    host.innerHTML = '<section class="option-payoff"><h3>多腿到期损益试算</h3><p>Deribit 合约结算单位与乘数元数据当前未完成核验，因此不显示可能误导的加密期权组合金额。</p></section>';
    return;
  }
  const rows = expiry.rows.filter(row => ['quoted','metrics-incomplete'].includes(row.quoteQuality?.status) && row.bidPrice > 0 && row.askPrice >= row.bidPrice)
    .sort((a,b) => Math.abs(a.strike-optionsSnapshot.spot)-Math.abs(b.strike-optionsSnapshot.spot) || a.strike-b.strike || a.optionType.localeCompare(b.optionType))
    .slice(0,180).sort((a,b) => a.strike-b.strike || a.optionType.localeCompare(b.optionType));
  if (rows.length < 2) {
    host.innerHTML = '<section class="option-payoff"><h3>多腿到期损益试算</h3><p>当前到期链不足两份双边有效报价，暂不能试算。</p></section>';
    return;
  }
  const options = rows.map(row => `<option value="${stockEscapeHtml(row.instrumentName)}">${row.optionType === 'call' ? 'Call' : 'Put'} ${Number(row.strike).toLocaleString()} · 买 ${row.askPrice} / 卖 ${row.bidPrice} · ${stockEscapeHtml(row.instrumentName)}</option>`).join('');
  const legs = [0,1,2,3].map(index => `<div class="option-payoff-leg" data-payoff-leg="${index}"><label><input type="checkbox" data-leg-enabled ${index < 2 ? 'checked' : ''}> 腿 ${index+1}</label><select data-contract ${index >= 2 ? 'disabled' : ''} aria-label="期权合约腿 ${index+1}">${options}</select><select data-action ${index >= 2 ? 'disabled' : ''} aria-label="买卖方向"><option value="buy">买入（按卖价）</option><option value="sell" ${index === 1 ? 'selected' : ''}>卖出（按买价）</option></select><input data-quantity type="number" min="1" max="100" step="1" value="1" ${index >= 2 ? 'disabled' : ''} aria-label="合约数量"></div>`).join('');
  host.innerHTML = `<section class="option-payoff"><div><h3>多腿到期损益试算</h3><p>同一到期日、仅使用当前 CBOE 双边有效报价；这是到期情景分析，不会创建订单。</p></div><div class="option-payoff-legs">${legs}</div><label class="option-payoff-multiplier">每份合约乘数（股） <input data-multiplier type="number" min="1" max="100000" step="1" value="" placeholder="先核实规格"></label><button type="button" data-calculate>计算到期损益</button><div data-result role="status">报价来源 ${stockEscapeHtml(optionsSnapshot.source)} · ${stockEscapeHtml(optionsSnapshot.fetchedAt)} · 买单按卖价、卖单按买价。</div><small>调整/特殊交割合约的乘数可能不同；请以该合约规格核实并填写乘数。未核实前不计算金额；结果不含费用、滑点、提前行权或指派风险。</small></section>`;
  host.querySelector('.option-payoff').insertAdjacentHTML('beforeend','<details><summary>价格 / 时间 / IV 压力情景（欧式近似，不是预测）</summary><label><input type="checkbox" data-option-scenario-enabled> 同时计算模型情景</label><div class="option-payoff-legs">'+[['spotShockPct','标的价格冲击 %',0],['elapsedDays','经过天数',0],['ivShiftPctPoints','IV变化（百分点）',0],['ratePct','年化无风险利率 %（假设）',''],['dividendYieldPct','连续年化股息率 %（假设）',''],['feePerContractUsd','每腿每份入场费用 USD（假设）','']].map(([field,label,value])=>'<label>'+label+'<input type="number" step="any" data-option-scenario="'+field+'" value="'+value+'"></label>').join('')+'</div><p>仅使用本次来源报价和IV，Greeks为模型敏感度；不处理美式提前行权、离散除息或指派，不进行结算/下单。股息、费用、利率缺失时必须明确输入假设。</p></details>');
  host.querySelectorAll('[data-leg-enabled]').forEach(check => check.addEventListener('change', () => {
    const row = check.closest('[data-payoff-leg]');
    row.querySelectorAll('[data-contract],[data-action],[data-quantity]').forEach(control => { control.disabled = !check.checked; });
  }));
  host.querySelector('[data-calculate]').addEventListener('click', async event => {
    const button = event.currentTarget, result = host.querySelector('[data-result]');
    const capturedSnapshot=optionsSnapshot;
    const ownsResult=()=>result.isConnected && optionsSnapshot===capturedSnapshot && host.contains(result);
    const multiplier = Number(host.querySelector('[data-multiplier]').value);
    if (!Number.isInteger(multiplier) || multiplier < 1 || multiplier > 100_000) {
      result.textContent = '请先核实当前合约乘数并填写 1–100000 的整数；未核实前不显示损益。';
      return;
    }
    const selectedLegs = [...host.querySelectorAll('[data-payoff-leg]')].filter(row => row.querySelector('[data-leg-enabled]').checked).map(row => ({
      instrumentName: row.querySelector('[data-contract]').value,
      action: row.querySelector('[data-action]').value,
      contracts: Number(row.querySelector('[data-quantity]').value),
    }));
    let scenario;
    if(host.querySelector('[data-option-scenario-enabled]').checked){scenario={};for(const field of host.querySelectorAll('[data-option-scenario]')){if(!field.value.trim()||!Number.isFinite(Number(field.value))){result.textContent='请明确填写全部情景假设，不能把缺失利率、股息或费用自动当零。';return;}scenario[field.dataset.optionScenario]=Number(field.value);}}
    button.disabled = true; result.textContent = '正在以来源当前报价计算…';
    try {
      const response = await fetch('/api/options/payoff', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ symbol:optionsSnapshot.asset, expiryMs:expiry.expiryMs, multiplier, legs:selectedLegs, ...(scenario?{scenario}:{}) }) });
      const payload = await response.json();
      if (!ownsResult()) return;
      if (!response.ok || !payload.success) throw new Error(payload.reason || '试算失败');
      const data = payload.data;
      let lifecycleCalendarElement;
      if(data.lifecycleCalendar){
        const calendar=document.createElement('details');calendar.dataset.optionLifecycle='';
        calendar.innerHTML='<summary>到期 / 除息 / 指派风险日历</summary><p>'+stockEscapeHtml(data.lifecycleCalendar.reason)+'</p>'+(data.lifecycleCalendar.legs||[]).map(leg=>'<section style="padding:10px;border-bottom:1px solid var(--border);line-height:1.65"><strong>'+stockEscapeHtml(leg.instrument)+'</strong><p>合约日期 '+stockEscapeHtml(leg.expiryDate||'不可核验')+' · 精确截止 '+stockEscapeHtml(leg.cutoffAt||'来源未提供')+' · 除息 '+stockEscapeHtml(leg.exDividendAt||'来源未提供')+' · 行权方式 '+stockEscapeHtml(leg.exerciseStyle||'未核验')+'</p><p>'+stockEscapeHtml(leg.reason)+'</p><span>指派概率 / 行权时点计算：禁用（缺少完整元数据）</span></section>').join('');
        // Append after the payoff summary is rendered below.
        lifecycleCalendarElement=calendar;
      }
      const rowsHtml = data.curve.map(point => `<tr><td>${Number(point.underlyingPrice).toLocaleString()}</td><td style="color:${point.pnlUsd >= 0 ? 'var(--green)' : 'var(--red)'}">${point.pnlUsd >= 0 ? '+' : ''}$${Number(point.pnlUsd).toFixed(2)}</td></tr>`).join('');
      result.innerHTML = `<div class="option-payoff-metrics"><span>净权利金 ${data.netPremiumUsd >= 0 ? '支出' : '收入'} $${Math.abs(data.netPremiumUsd).toFixed(2)}</span><span>最大亏损 ${data.unboundedLoss ? '理论上无上限' : '$'+Number(data.maxLossUsd).toFixed(2)}</span><span>最大收益 ${data.unboundedGain ? '理论上无上限' : '$'+Number(data.maxGainUsd).toFixed(2)}</span><span>现价到期损益 $${Number(data.payoffAtSpotUsd).toFixed(2)}</span><span>盈亏平衡 ${data.breakEvenPrices.length ? data.breakEvenPrices.join(' / ') : '区间内无交点'}</span></div><table><thead><tr><th>到期标的价</th><th>估算损益</th></tr></thead><tbody>${rowsHtml}</tbody></table><p>${stockEscapeHtml(data.assumptions)}</p><small>来源 ${stockEscapeHtml(payload.source)} · 报价时间 ${stockEscapeHtml(payload.sourceTime)} · 状态 ${stockEscapeHtml(payload.dataStatus)}</small>`;
      if(data.quoteAudit){const audit=document.createElement('details');audit.dataset.optionQuoteAudit='';audit.innerHTML='<summary>逐腿报价质量 · 非可执行组合报价</summary><p>报价时间差 '+stockEscapeHtml(data.quoteAudit.quoteSkewMs)+'ms · 最旧报价年龄 '+stockEscapeHtml(data.quoteAudit.maxAgeMs)+'ms · 相对中价跨价估算 $'+Number(data.quoteAudit.spreadCrossingVsMidUsd).toFixed(2)+'</p><p>'+stockEscapeHtml(data.quoteAudit.reason)+'</p><div class="mm-table-scroll"><table><thead><tr><th>合约</th><th>报价抓取时间</th><th>买 / 卖 / 参考价</th><th>数量 / 乘数</th></tr></thead><tbody>'+data.quoteAudit.legs.map(row=>'<tr><td>'+stockEscapeHtml(row.instrument)+'</td><td>'+stockEscapeHtml(row.quoteTime)+'</td><td>'+stockEscapeHtml(row.bid+' / '+row.ask+' / '+row.referencePrice)+'</td><td>'+stockEscapeHtml(row.contracts+' / '+row.multiplier)+'</td></tr>').join('')+'</tbody></table></div>';result.append(audit);}
      if(data.scenario){const s=data.scenario;result.insertAdjacentHTML('beforeend','<h4>三变量模型情景 · '+stockEscapeHtml(s.model)+'</h4><div class="option-payoff-metrics"><span>情景标的价 '+stockEscapeHtml(s.underlyingPrice)+'</span><span>剩余天数 '+stockEscapeHtml(s.remainingDays)+'</span><span>入场费用 $'+stockEscapeHtml(s.entryFeesUsd)+'</span><span>模型组合价值 $'+stockEscapeHtml(s.modelValueUsd)+'</span><span>模型损益（含入场费用） $'+stockEscapeHtml(s.pnlUsd)+'</span></div><p>'+stockEscapeHtml(s.greeks?'模型 Greeks：Delta '+s.greeks.delta+' · Gamma '+s.greeks.gamma+' · Vega/百分点 '+s.greeks.vegaPerPctPoint+' · Theta/日 '+s.greeks.thetaPerDay:'到期点Greeks不可用，未以零补齐')+'</p><div class="mm-table-scroll"><table><thead><tr><th>合约</th><th>来源IV %</th><th>情景IV %</th><th>入场报价</th><th>模型单份价</th></tr></thead><tbody>'+s.legs.map(leg=>'<tr><td>'+stockEscapeHtml(leg.instrumentName)+'</td><td>'+stockEscapeHtml(leg.sourceIvPct)+'</td><td>'+stockEscapeHtml(leg.scenarioIvPct)+'</td><td>'+stockEscapeHtml(leg.entryPrice)+'</td><td>'+stockEscapeHtml(leg.modelPrice)+'</td></tr>').join('')+'</tbody></table></div><p>'+stockEscapeHtml(s.assumptions)+'</p>');}
      if(lifecycleCalendarElement)result.append(lifecycleCalendarElement);
    } catch (error) { if(ownsResult()) result.textContent = error.message || '期权试算失败'; }
    finally { button.disabled = false; }
  });
}
function renderOptionStrategies(expiry) {
  const el = document.getElementById('option-strategies');
  if (!el) return;
  const ideas = expiry.strategyIdeas || [];
  if (!ideas.length) {
    const reason = expiry.strategyIdeasStatus?.reason || '当前期权链数据不足，暂时无法生成策略观察。';
    el.innerHTML = `<div class="empty-tip">${stockEscapeHtml(reason)}</div>`;
    return;
  }
  const cards = ideas.map(function(idea) {
    const score = Number(idea.score) || 0;
    const color = score >= 68 ? 'var(--green)' : score >= 48 ? 'var(--yellow)' : 'var(--text-secondary)';
    const legs = (idea.legsZh || []).map(function(leg) {
      return '<div class="option-leg">• ' + leg + '</div>';
    }).join('');
    const reasons = (idea.reasonsZh || []).map(function(reason) {
      return '<div class="option-reason">' + reason + '</div>';
    }).join('');
    const risks = (idea.riskNotesZh || []).map(function(risk) {
      return '<div>• ' + risk + '</div>';
    }).join('');
    return '<div class="option-strategy">' +
      '<div class="option-strategy-head"><div><div class="option-strategy-title">' + idea.nameZh + '</div>' +
      '<div class="option-strategy-tags"><span class="option-strategy-tag">' + idea.outlookZh + '</span>' +
      '<span class="option-strategy-tag">' + idea.riskZh + '</span></div></div>' +
      '<div class="option-score" style="color:' + color + ';">' + score + '</div></div>' +
      '<div class="option-score-bar"><div class="option-score-fill" style="width:' + score + '%;background:' + color + ';"></div></div>' +
      legs + reasons +
      '<div class="option-risk"><strong>风险提醒</strong>' + risks + '</div>' +
      '</div>';
  }).join('');
  el.innerHTML = '<div class="section-title" style="margin-top:20px;">🧠 期权策略观察 · ' + expiry.label + '</div>' +
    '<div class="option-strategy-grid">' + cards + '</div>' +
    '<div class="option-reason" style="margin:-6px 0 14px;">匹配度由 PCR、最大痛点、GEX、ATM IV 和到期时间推导，仅是结构化观察，不构成投资建议。</div>';
}
// --- Stock K-line Chart ---
let currentStockSymbol = 'sh600519';
let currentStockName = '贵州茅台';
let currentStockApiSymbol = '';
let currentStockKlinePeriod = '5m';
let stockChartAdjustment = 'source';
let currentStockKlineReason = '';
let stockChartReplayIndex = -1;
let stockChartKlines = [];
let stockChartFocusIndex = null;
let stockChartFocusEnabled = false;
let stockChartRenderedStartIndex = 0;
let stockChartAsOf = '';
let stockChartAsOfRevision = 0;
let stockChartIntradayDate = '';
let stockChartIntradayPeriod = '5m';
let stockChartDailyContext = null;
let stockChartIntradaySession = null;
let stockChartExchangeTimezone = 'America/New_York';
let stockKlineRequestRevision = 0;
let stockKlineContextRevision = 0;
let stockKlineController = null;
const stockKlineInFlightRequests = new Map();
let stockChartCompanionOpen = false;
let stockChartCompanionMode = 'same-symbol';
let stockChartCompanionPeriod = '1h';
let stockChartCompanionBars = [];
let stockChartCompanionRequestRevision = 0;
let stockChartCompanionController = null;
window.addEventListener('mm-workspace-context',()=>{stockChartCompanionController?.abort();stockChartCompanionRequestRevision++;stockChartCompanionKey='';stockChartCompanionBars=[];const canvas=document.getElementById('stock-kline-companion');if(canvas)window.MoneyTradingChart?.clear?.(canvas);});
let stockChartCompanionKey = '';
try {
  stockChartCompanionOpen = localStorage.getItem('mm-stock-chart-layout-v1') === 'open';
  const savedCompanion = JSON.parse(localStorage.getItem('mm-stock-chart-companion-v1') || '{}');
  if (['same-symbol', 'benchmark'].includes(savedCompanion.mode)) stockChartCompanionMode = savedCompanion.mode;
  if (['5m', '15m', '1h', '1d', '1y'].includes(savedCompanion.period)) stockChartCompanionPeriod = savedCompanion.period;
} catch (e) {}
let stockChartOverlayConfig = window.MoneyChartAnalysis?.normalizeOverlayConfig({ strategies:{ maCross:true, rsiReversal:false, bollinger:false, volumeBreakout:false } }) || { signals:true, patterns:true, structures:true, supportResistance:true, volume:true, indicators:{ ma:true, boll:true, macd:false }, strategies:{ maCross:true, rsiReversal:false, bollinger:false, volumeBreakout:false }, patternTypes:{}, maxLabels:80 };
let cryptoChartStrategyConfig = { maCross:true, rsiReversal:false, bollinger:false, volumeBreakout:false };
var INLINE_CANDLE_PATTERN_CATALOG = [
  ['doji','十字星'], ['hammer','锤头线'], ['hanging-man','上吊线'], ['shooting-star','流星线'], ['long-shadow','长影线'],
  ['bullish-engulfing','看涨吞没'], ['bearish-engulfing','看跌吞没'], ['piercing','刺透'], ['dark-cloud','乌云盖顶'],
  ['bullish-harami','看涨孕线'], ['bearish-harami','看跌孕线'], ['morning-star','早晨之星'], ['evening-star','黄昏之星'],
  ['three-white-soldiers','三白兵'], ['three-black-crows','三只乌鸦'], ['spinning-top','纺锤线'], ['marubozu','光头光脚线'],
  ['tweezer-top','镊子顶'], ['tweezer-bottom','镊子底'], ['three-inside-up','三内上涨'], ['three-inside-down','三内下跌'],
];
function candlePatternCatalog() {
  return window.MoneyChartAnalysis?.CANDLE_PATTERN_CATALOG || INLINE_CANDLE_PATTERN_CATALOG;
}
function renderChartPatternControls() {
  const catalog = candlePatternCatalog();
  const signature = JSON.stringify(catalog);
  document.querySelectorAll('[id$="-chart-pattern-controls"]').forEach(host => {
    const scope = host.id.startsWith('crypto-') ? 'crypto' : 'stock';
    if (host.dataset.patternCatalogSignature !== signature || !host.firstElementChild) {
      host.innerHTML = '<span class="chart-pattern-controls-title">逐项形态</span>' + catalog.map(([type, label]) =>
        `<label><input type="checkbox" data-chart-pattern="${type}" data-chart-pattern-scope="${scope}" onchange="${scope === 'crypto' ? 'setCryptoChartPattern' : 'setStockChartPattern'}('${type}', this.checked)"> ${label}</label>`
      ).join('');
      host.dataset.patternCatalogSignature = signature;
    }
    syncChartPatternControls(scope === 'crypto' ? cryptoChartOverlayConfig : stockChartOverlayConfig, scope);
  });
}
function syncChartPatternControls(config, scope) {
  document.querySelectorAll(`[data-chart-pattern-scope="${scope}"]`).forEach(input => {
    input.checked = config.patternTypes?.[input.dataset.chartPattern] !== false;
  });
}
function movingAverageValue(bars, period) {
  if (!Array.isArray(bars) || bars.length < period) return null;
  return bars.slice(-period).reduce((sum, item) => sum + Number(item.close || 0), 0) / period;
}
function formatChartPrice(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '--';
  if (Math.abs(number) >= 1000) return number.toFixed(0);
  if (Math.abs(number) >= 1) return number.toFixed(2);
  return number.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}
function formatPatternOHLC(item) {
  const values = [['O', item?.open], ['H', item?.high], ['L', item?.low], ['C', item?.close]];
  return values.map(([label, value]) => `${label} ${formatChartPrice(value)}`).join(' · ');
}
function formatChartTime(value) {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  const values = formatChartTime.values ||= new Map();
  const key = date.getTime();
  if (values.has(key)) return values.get(key);
  const formatter = formatChartTime.formatter ||= new Intl.DateTimeFormat('zh-CN', { year:'numeric', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' });
  const label = formatter.format(date);
  if (values.size >= 512) values.delete(values.keys().next().value);
  values.set(key, label);
  return label;
}
function stockKlineIsIntraday() { return ['1m', '5m', '15m', '1h'].includes(currentStockKlinePeriod); }
function formatStockKlineTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  if (!stockKlineIsIntraday()) return date.toISOString().slice(0, 10);
  const values = formatStockKlineTime.values ||= new Map();
  const key = `${stockChartExchangeTimezone}:${date.getTime()}`;
  if (values.has(key)) return values.get(key);
  const formatters = formatStockKlineTime.formatters ||= new Map();
  if (!formatters.has(stockChartExchangeTimezone)) {
    const formatter = new Intl.DateTimeFormat('zh-CN', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (formatters.size >= 8) formatters.delete(formatters.keys().next().value);
    formatters.set(stockChartExchangeTimezone, formatter);
  }
  const label = `${formatters.get(stockChartExchangeTimezone).format(date)} ${stockChartExchangeTimezone}`;
  if (values.size >= 512) values.delete(values.keys().next().value);
  values.set(key, label);
  return label;
}
function renderMovingAverageValues(targetId, bars, periods) {
  const host = document.getElementById(targetId);
  if (!host) return;
  const colors = { 5:'#f59e0b', 7:'#f59e0b', 10:'#8b5cf6', 20:'#38bdf8', 25:'#8b5cf6' };
  host.innerHTML = periods.map(period => `<span class="chart-ma-value" style="color:${colors[period] || 'var(--text-secondary)'}">MA${period} ${formatChartPrice(movingAverageValue(bars, period))}</span>`).join('');
}
function stockChartStorageKey() {
  return `mm-chart-overlays:${activeMarketScope || 'stocks'}:${window._stockSelectedSymbol || currentStockSymbol || 'AAPL'}`;
}
function loadStockChartOverlayConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(stockChartStorageKey()) || 'null');
    stockChartOverlayConfig = window.MoneyChartAnalysis?.normalizeOverlayConfig(raw || {}) || stockChartOverlayConfig;
  } catch (e) {}
  document.querySelectorAll('[data-chart-overlay]').forEach(input => {
    const name = input.dataset.chartOverlay;
    input.checked = ['ma', 'boll', 'macd'].includes(name)
      ? Boolean(stockChartOverlayConfig.indicators?.[name])
      : Boolean(stockChartOverlayConfig[name]);
  });
  document.querySelectorAll('[data-chart-strategy]').forEach(input => {
    input.checked = stockChartOverlayConfig.strategies?.[input.dataset.chartStrategy] === true;
  });
  syncChartPatternControls(stockChartOverlayConfig, 'stock');
  renderAdvancedChartStrategyControls('stock');
}
function restrictedChartContext(kind) {
  const stock=kind==='stock';
  return {market:stock?'stocks':'crypto',instrument:stock?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`,timeframe:stock?currentStockKlinePeriod:bnCurrentInterval,workspace:document.getElementById('market-workspace-shell')?.dataset.workspace||''};
}
function renderAdvancedChartStrategyControls(kind, statuses = {}) {
  if (!window.MoneyChartStrategyControls) return;
  const stock=kind==='stock',host=document.getElementById(stock?'stock-advanced-strategies':'bn-advanced-strategies');
  const config=stock?stockChartOverlayConfig:cryptoChartOverlayConfig;
  window.MoneyChartStrategyControls.render({host,enabled:stock?config.strategies:cryptoChartStrategyConfig,parameters:config.strategyParameters||{},statuses,
    onChange(change){
      if(typeof change.enabled==='boolean'){
        if(stock)setStockChartStrategy(change.id,change.enabled);else setCryptoChartStrategy(change.id,change.enabled);
      }else setChartStrategyParameters(kind,change.id,change.parameters);
    },
  });
  window.MoneyRestrictedChart?.render({host,kind,getContext:()=>restrictedChartContext(kind),onChange(){if(stock)redrawStockKlineSelection();else if(window.cryptoMoneyKLine?.render)window.cryptoMoneyKLine.render();else if(bnKlineData.length)drawCandles(document.getElementById('bn-candlestick'),bnKlineData);}});
}
function setChartStrategyParameters(kind, id, parameters) {
  const checked=window.MoneyChartStrategies?.normalizeParameters(id,parameters);
  if(!checked?.valid)return;
  const stock=kind==='stock',config=stock?stockChartOverlayConfig:cryptoChartOverlayConfig;
  config.strategyParameters={...(config.strategyParameters||{}),[id]:checked.parameters};
  try{saveChartLayoutPreference(stock?stockChartStorageKey():cryptoChartOverlayStorageKey(),config);}catch{}
  renderAdvancedChartStrategyControls(kind);
  if(stock){if(stockChartKlines.length)drawStockKline(document.getElementById('stock-kline'),stockChartKlines);}
  else if(bnKlineData.length)drawCandles(document.getElementById('bn-candlestick'),bnKlineData);
}
async function restorePrivateChartBookmark(kind,context,saved) {
  const b=saved?.filters?.chartBookmark,canvas=document.getElementById(kind==='stock'?'stock-kline':'bn-candlestick');
  const current=()=>activeMarketScope===context.market&&saved.market===context.market&&saved.instrument===context.instrument&&saved.timeframe===context.timeframe&&context.instrument===(kind==='stock'?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`)&&context.timeframe===(kind==='stock'?currentStockKlinePeriod:bnCurrentInterval);
  if(!b||!current())throw Error('书签与当前市场、标的或周期不一致，未跨市场恢复');
  if(kind==='stock'){
    stockChartOverlayConfig=window.MoneyChartAnalysis.normalizeOverlayConfig(b.chartConfig||{});saveChartLayoutPreference(stockChartStorageKey(),stockChartOverlayConfig);loadStockChartOverlayConfig();
    const asOf=b.asOf==null?'':new Date(b.asOf).toISOString();
    if(stockChartAsOf!==asOf){stockChartAsOf=asOf;stockChartAsOfRevision++;try{localStorage.setItem(stockKlineAsOfStorageKey(),asOf);}catch{}syncStockKlineAsOfControl();await loadStockKline();}
    if(!current())throw Error('恢复期间上下文已变化，未覆盖新选择');
    if(b.view){
      if(!stockChartKlines.length||b.view.anchor<stockChartKlines[0].time||b.view.anchor>stockChartKlines.at(-1).time)throw Error('书签视窗不在当前加载区间，请主动加载更早数据；未替换为其他日期');
      stockChartFocusEnabled=false;stockChartReplayIndex=stockChartKlines.length-1;drawStockKline(canvas,stockChartKlines);
      if(!window.MoneyTradingChart?.applySavedView(canvas,b.view,currentStockSymbol+'|'+currentStockKlinePeriod))throw Error('当前模式无法恢复交互视窗；图层已载入，未声称日期恢复成功');
    }else {const i=stockChartKlines.findIndex(row=>row.time===b.at);if(i<0)throw Error('书签日期不在当前已加载数据中，未跳转其他日期');stockChartFocusIndex=i;stockChartFocusEnabled=true;drawStockKline(canvas,stockChartKlines);}
  }else{
    if(b.asOf!=null)throw Error('当前虚拟币主图没有已接线历史时点模式，不混用当前数据');
    cryptoChartOverlayConfig={...b.chartConfig};cryptoChartStrategyConfig={...(b.chartConfig?.strategies||{})};saveChartLayoutPreference(cryptoChartOverlayStorageKey(),cryptoChartOverlayConfig);saveChartLayoutPreference(cryptoChartStorageKey(),cryptoChartStrategyConfig);loadCryptoChartOverlayConfig();loadCryptoChartStrategyConfig();
    drawCandles(canvas,bnKlineData);if(b.view){if(!bnKlineData.length||b.view.anchor<bnKlineData[0].time||b.view.anchor>bnKlineData.at(-1).time)throw Error('书签日期不在当前加载区间，请主动加载更早数据');if(!window.MoneyTradingChart?.applySavedView(canvas,b.view,bnCurrentSymbol+'|'+bnCurrentInterval))throw Error('当前模式无法恢复交互视窗');}else throw Error('该虚拟币书签没有可恢复的交互视窗，未用当前数据冒充历史定位');
  }
  window.showToast?.('已恢复私人图表书签；数据缺口与来源状态仍按当前实际证据显示','info');return {reason:'书签已恢复；未创建订单、模型调用或自动回补。'};
}
function restoreChartBookmarkFromUrl(kind,context){
  const id=new URLSearchParams(location.search).get('bookmark');if(!id||window.mmBookmarkUrlAttempted===id||window.mm_isGuest||!window.mm_isLoggedIn)return;
  window.mmBookmarkUrlAttempted=id;
  fetch('/api/chart/bookmarks/'+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(10000)}).then(async response=>{const body=await response.json();if(!response.ok)throw Error(body.reason||'私人书签不可用');return restorePrivateChartBookmark(kind,context,body.data);}).catch(error=>window.showToast?.(error.message,'info'));
}
function renderChartResearchTools(kind,bars,points,metadata,context) {
  const host=document.getElementById(kind==='stock'?'stock-chart-research':'bn-chart-research');
  if(!host||!window.MoneyChartResearchControls)return;
  const config=kind==='stock'?stockChartOverlayConfig:cryptoChartOverlayConfig;
  const key=JSON.stringify([context.market,context.instrument,context.timeframe,config.strategies,config.strategyParameters,bars.length,bars.at(-1)?.time,kind==='stock'?stockChartAsOf:null]);
  window.MoneyChartResearchControls.render({host,key,
    onTimeframeNavigate:request=>{
      if(activeMarketScope!==context.market||request.market!==context.market||request.instrument!==context.instrument)return false;
      for(const canvas of document.querySelectorAll('canvas[data-chart-sync-group]'))if(canvas.getClientRects().length&&window.MoneyTradingChart?.navigateClosedEvidence(canvas,request)){canvas.scrollIntoView({block:'nearest'});return true;}return false;
    },
    onBookmark:window.mm_isLoggedIn===true&&!window.mm_isGuest?async(input,action,options)=>{
      if(action?.kind==='restore')return restorePrivateChartBookmark(kind,context,action.bookmark);
      const scope={market:input.market,instrument:input.instrument,timeframe:input.timeframe},cookie=document.cookie.split(';').map(row=>row.trim()).find(row=>row.startsWith('mm_csrf='));
      const view=input.chartView?{...input.chartView,follow:false,anchor:input.chartView.follow?input.bars.at(-1)?.time:input.chartView.anchor}:null;
      const payload=action?{...scope,name:action.name,note:action.note,at:input.at,asOf:input.asOf??null,view,chartConfig:input.chartConfig}:null;
      const response=await fetch('/api/chart/bookmarks'+(action?'':'?'+new URLSearchParams(scope)),{cache:'no-store',signal:options.signal,...(action?{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{'x-csrf-token':decodeURIComponent(cookie.slice(8))}:{})},body:JSON.stringify(payload)}:{})});const body=await response.json();if(!response.ok)throw Error(body.reason||'书签不可用');return body.data;
    }:null,
    onBasis:window.mm_isLoggedIn===true&&!window.mm_isGuest?async (input,change,options)=>{
      const scope={market:input.market,instrument:input.instrument,timeframe:input.timeframe},cookie=document.cookie.split(';').map(row=>row.trim()).find(row=>row.startsWith('mm_csrf='));
      const response=await fetch('/api/research/basis'+(change?'':'?'+new URLSearchParams(scope)),{cache:'no-store',signal:options.signal,...(change?{method:'POST',body:JSON.stringify({...scope,...change}),headers:{'Content-Type':'application/json',...(cookie?{'x-csrf-token':decodeURIComponent(cookie.slice(8))}:{})}}:{})});
      const body=await response.json();if(!response.ok||body.success===false)throw Error(body.reason||'研究口径不可用');return body.data;
    }:null,
    onSessionAudit:kind==='stock'&&window.mm_isLoggedIn===true&&!window.mm_isGuest?async (input,options)=>{
      const query=new URLSearchParams({market:input.market,instrument:input.instrument,timeframe:input.timeframe,gaps:JSON.stringify(input.gaps)});
      if(input.asOf!=null)query.set('asOf',String(input.asOf));
      const response=await fetch('/api/stock/session/gaps?'+query,{cache:'no-store',signal:options.signal}),body=await response.json();
      if(!response.ok||body.success===false)throw Error(body.reason||'交易日历审计失败');
      return body.data;
    }:null,
    onBackfill:window.mm_isLoggedIn===true&&!window.mm_isGuest?async preview=>{
      const current=()=>activeMarketScope===context.market&&context.instrument===(kind==='stock'?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`)&&context.timeframe===(kind==='stock'?currentStockKlinePeriod:bnCurrentInterval)&&host.getClientRects().length>0;
      if(!current())return {reason:'上下文已变化，未创建任务。'};
      if(!confirm(preview.reason+'\n'+JSON.stringify(preview.request,null,2)+'\n确认创建现有数据湖回补任务？'))return {reason:'已取消，没有创建任务。'};
      if(!current()||window.mm_isLoggedIn!==true||window.mm_isGuest)return {reason:'上下文或权限已变化，未创建任务。'};
      const csrf=document.cookie.split(';').map(value=>value.trim()).find(value=>value.startsWith('mm_csrf='))?.slice(8)||'';
      const response=await fetch('/api/data/backfills',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':decodeURIComponent(csrf)},body:JSON.stringify(preview.request)}),data=await response.json();
      if(!response.ok||data.success===false)throw Error(data.reason||data.error||'回补请求失败');
      return {reason:'回补任务 '+(data.data?.id||data.id||'已提交')+'；按现有Worker预算执行，查询结果保留新抓取时间，不覆盖历史时点证据。'};
    }:null,
    isCurrent:()=>!document.hidden&&activeMarketScope===context.market&&context.instrument===(kind==='stock'?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`)&&context.timeframe===(kind==='stock'?currentStockKlinePeriod:bnCurrentInterval)&&host.getClientRects().length>0,
    getInput:()=>({...context,source:metadata.source||'',sourceTime:metadata.sourceTime||null,dataStatus:metadata.dataStatus||'unknown',chartView:context.live?window.MoneyTradingChart?.snapshotView(document.getElementById(kind==='stock'?'stock-kline':'bn-candlestick')):null,chartConfig:kind==='stock'?config:{...config,strategies:cryptoChartStrategyConfig},buildVersion:document.querySelector('meta[name="moneymoney-build"]')?.content||null,evidenceRefs:metadata.evidenceRefs||[],points,
      requestTiming:metadata.requestTiming||null,providerTelemetry:metadata.providerTelemetry||null,
      pageTiming:window.MoneyMoneyPerformance.snapshot().pageTiming,
      layout:document.getElementById(kind==='stock'?'stock-kline':'bn-candlestick')?.moneyResearchLayout||null,
      renderMs:mmPerformanceSamples.chart.filter(row=>row.name===(kind==='stock'?'drawStockKline':'drawCandles')).at(-1)?.durationMs??null,
      at:window.MoneyTradingChart?.getCursor(document.getElementById(kind==='stock'?'stock-kline':'bn-candlestick'))?.time??(kind==='stock'&&stockChartAsOf?Date.parse(stockChartAsOf):Date.now()),
      series:[...document.querySelectorAll('canvas[data-chart-sync-group]')].filter(canvas=>canvas.getClientRects().length>0).map(canvas=>window.MoneyTradingChart?.getTemporalSeries(canvas)).filter(Boolean),
      bars:bars.map((bar,i)=>i===bars.length-1&&context.live?{...bar,closed:bar.closed===true}:bar),
      asOf:kind==='stock'&&stockChartAsOf?Date.parse(stockChartAsOf):undefined}),
    onSelect:id=>{const signal=points.find(point=>point.id===id);if(signal)handleChartSignalSelection(signal,kind==='stock'?'stock-chart-signal-markers':'bn-chart-signal-markers');},
  });
  restoreChartBookmarkFromUrl(kind,context);
}
function updateStockSupportResistanceStatus(message) {
  const host = document.getElementById('stock-sr-status');
  if (!host) return;
  const signature = String(message || '');
  if (host.dataset.statusSignature === signature) return;
  host.dataset.statusSignature = signature;
  host.replaceChildren();
  host.hidden = !message;
  if (!message) return;
  const label = document.createElement('span'); label.textContent = message; host.append(label);
}
function updateStockPivotStatus(bars) {
  const pivots = window.MoneyTradingChart?.pivotLevels(bars, { lookback: 3 });
  const count = (pivots?.supports?.length || 0) + (pivots?.resistances?.length || 0);
  const source = pivotSourceSummary(document.getElementById('stock-kline'), '当前股票K线来源');
  const context = stockChartAsOf ? ` · 历史截至 ${stockChartAsOf.slice(0, 10)}` : stockChartIntradayDate ? ` · 日内 ${stockChartIntradayDate}` : stockChartReplayIndex < stockChartKlines.length - 1 ? ' · Replay 当前步' : '';
  updateStockSupportResistanceStatus(count
    ? `${currentStockSymbol} · ${currentStockKlinePeriod} · 已确认 Pivot ${count} 条（${pivotLevelSummary(pivots)}）· ${source}${context} · 右侧3根完成后由下一根确认 · 不使用未来K线`
    : `${currentStockSymbol} · ${currentStockKlinePeriod} · ${pivots?.reason || '当前K线不足，暂无已确认 Pivot'} · ${source}${context}`);
  return pivots;
}
function setStockChartOverlay(name, enabled) {
  if (['ma', 'boll', 'macd'].includes(name)) stockChartOverlayConfig.indicators[name] = Boolean(enabled);
  else stockChartOverlayConfig[name] = Boolean(enabled);
  try { saveChartLayoutPreference(stockChartStorageKey(), stockChartOverlayConfig); } catch (e) {}
  if (name === 'supportResistance') {
    if (!enabled) updateStockSupportResistanceStatus('');
    if (stockChartKlines.length) drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
    return;
  }

  if (window.stockMoneyKLine) {
     window.stockMoneyKLine.toggleLayer(name, enabled);
  } else {
     if (stockChartKlines.length) {
         drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
     }
  }
}
function setStockChartStrategy(name, enabled) {
  if (!stockChartOverlayConfig.strategies) stockChartOverlayConfig.strategies = {};
  stockChartOverlayConfig.strategies[name] = Boolean(enabled);
  try { saveChartLayoutPreference(stockChartStorageKey(), stockChartOverlayConfig); } catch (e) {}
  if (stockChartKlines.length) if (window.stockMoneyKLine?.setReplayCursor) { window.stockMoneyKLine.setReplayCursor(stockChartReplayIndex); } else if (window.stockMoneyKLine) { window.stockMoneyKLine.create(stockChartKlines); } else { drawStockKline(document.getElementById('stock-kline'), stockChartKlines); }
}
function setStockChartPattern(name, enabled) {
  if (!stockChartOverlayConfig.patternTypes) stockChartOverlayConfig.patternTypes = {};
  stockChartOverlayConfig.patternTypes[name] = Boolean(enabled);
  try { saveChartLayoutPreference(stockChartStorageKey(), stockChartOverlayConfig); } catch (e) {}
  if (stockChartKlines.length) {
    if (window.stockMoneyKLine?.setReplayCursor) window.stockMoneyKLine.setReplayCursor(stockChartReplayIndex);
    else drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
  }
}
function buildStockStrategySignals(bars, live = false) {
  const analysis = window.MoneyChartAnalysis;
  const metadata = document.getElementById('stock-kline')?.moneySourceMetadata || {};
  const sourceTime = Number(metadata.sourceTime);
  const sourceFresh = Number.isFinite(sourceTime) && Date.now() - sourceTime >= -5000 && Date.now() - sourceTime <= 90_000
    && ['live', 'delayed'].includes(String(metadata.dataStatus || '').toLowerCase());
  const result=analysis?.evaluateChartStrategies?.(bars,stockChartOverlayConfig.strategies||{},{market:'stocks',timeframe:currentStockKlinePeriod,
    exchangeTimeZone:metadata.exchangeTimeZone,sessionStartMinutes:metadata.exchangeTimeZone&&['America/New_York','Asia/Shanghai','Asia/Hong_Kong'].includes(metadata.exchangeTimeZone)?570:null,
    parameters:stockChartOverlayConfig.strategyParameters||{},
  })||{signals:analysis?.detectStrategySignals(bars,stockChartOverlayConfig.strategies||{})||[],statuses:{}};
  const signals=result.signals;
  renderAdvancedChartStrategyControls('stock',result.statuses);
  const instrument = stockChartEventInstrumentId();
  const points = analysis?.buildStrategyChartPoints?.({
    bars, signals, market: 'stocks', instrument,
    timeframe: currentStockKlinePeriod, source: metadata.source || '股票行情来源', sourceTime: metadata.sourceTime,
    live, sourceFresh, currentBarClosed: bars[bars.length - 1]?.closed === true, evidenceRefs: metadata.evidenceRefs || [],
  }) || signals;
  points.push(...(window.MoneyRestrictedChart?.points('stock',bars,{...restrictedChartContext('stock'),source:metadata.source,sourceTime:metadata.sourceTime,sourceFresh,historical:Boolean(stockChartAsOf)||stockChartReplayIndex<stockChartKlines.length-1,asOf:stockChartAsOf?Date.parse(stockChartAsOf):Date.now(),evidenceRefs:metadata.evidenceRefs||[]}).points||[]));
  renderChartResearchTools('stock',bars,points,metadata,{market:'stocks',instrument,timeframe:currentStockKlinePeriod,live,exchangeTimeZone:metadata.exchangeTimeZone,sessionStartMinutes:metadata.exchangeTimeZone&&['America/New_York','Asia/Shanghai','Asia/Hong_Kong'].includes(metadata.exchangeTimeZone)?570:null});
  return filterChartSignalLifecycle(recordChartPointEvolution(points,{market:'stocks',instrument,timeframe:currentStockKlinePeriod,live,sourceFresh,sourceTime,barTimes:bars.map(row=>row.time),enabledStrategies:[...Object.keys(stockChartOverlayConfig.strategies||{}).filter(key=>stockChartOverlayConfig.strategies[key]),...(window.MoneyRestrictedChart?.enabled('stock')||[])]}),instrument,currentStockKlinePeriod);
}
function stockChartEventInstrumentId() {
  const raw = String(currentStockSymbol || '').trim().replace(/^stock:[^:]+:/i, '').replace(/^us(?=[A-Z])/, '').toUpperCase();
  if (!raw) return '';
  if (/^(?:SH|SZ|BJ)?\d{6}$/.test(raw)) return `stock:cn:${raw}`;
  return `stock:us:${raw}`;
}
function renderStockChartEventRail(payload) {
  const host = document.getElementById('stock-chart-event-rail');
  const status = document.getElementById('stock-chart-event-status');
  if (!host) return;
  const asOfTime = stockChartAsOf ? Date.parse(stockChartAsOf) : null;
  const sourceItems = Array.isArray(payload?.data) ? payload.data : [];
  const eligible = sourceItems.filter(item => {
    if (!Number.isFinite(asOfTime)) return true;
    const published = Date.parse(String(item?.publishedAt || ''));
    return Number.isFinite(published) && published <= asOfTime;
  }).sort((left, right) => Date.parse(String(right?.occurredAt || right?.scheduledAt || right?.publishedAt || right?.timelineAt || right?.at || 0)) - Date.parse(String(left?.occurredAt || left?.scheduledAt || left?.publishedAt || left?.timelineAt || left?.at || 0))).slice(0, 40);
  window.mmStockChartEvents = eligible;
  const statuses = payload?.sourceStatus || {};
  const statusSummary = Object.entries(statuses).map(([name, value]) => {
    const reason = payload?.sectionReasons?.[name];
    return [name, value, ['unavailable', 'partial'].includes(value) && reason].filter(Boolean).join(' ');
  }).join(' · ');
  if (status) status.textContent = `${payload?.dataStatus || 'unknown'}${statusSummary ? ` · ${statusSummary}` : ''}${stockChartAsOf ? ` · 截至 ${stockChartAsOf.slice(0, 10)}` : ''}`;
  if (!eligible.length) {
    host.innerHTML = `<div class="empty-tip">${stockEscapeHtml(payload?.reason || (Number.isFinite(asOfTime) ? '该历史时点之前没有具备发布时间的事件' : '当前标的暂无可核验事件'))}</div>`;
    document.getElementById('stock-chart-event-markers')?.replaceChildren();
    return;
  }
  host.innerHTML = eligible.map((item, index) => {
    const title = stockEscapeHtml(item.title || item.headline || '未命名事件');
    const sourceName = typeof item.source === 'string' ? item.source : item.source?.name || item.sourceName || '来源未提供';
    const sourceUrl = typeof item.source === 'object' ? item.source?.url : item.sourceUrl;
    let safeUrl = '';
    try { const parsed = new URL(String(sourceUrl || '')); if (['https:', 'http:'].includes(parsed.protocol)) safeUrl = parsed.href; } catch {}
    const stamp = item.occurredAt || item.scheduledAt || item.publishedAt || item.timelineAt || item.at || item.date || '';
    const time = stamp ? formatChartTime(stamp) : '时间未提供';
    const timeKind = item.occurredAt ? '发生' : item.scheduledAt ? '计划' : item.publishedAt ? '发布' : '时间';
    return `<article class="mm-chart-event-card"><button type="button" class="mm-chart-event-item" data-chart-event-id="${stockEscapeHtml(item.id || index)}" data-chart-event-index="${index}" aria-current="false"><strong>${title}</strong><small>${stockEscapeHtml(item.kind || '事件')} · ${timeKind} ${stockEscapeHtml(time)} · ${stockEscapeHtml(sourceName)}</small></button>${safeUrl ? `<a href="${stockEscapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">查看来源 ↗</a>` : '<small>来源链接未提供</small>'}</article>`;
  }).join('');
  const markers = document.getElementById('stock-chart-event-markers');
  if (markers) markers.replaceChildren();
  if (!host.dataset.chartEventBound) {
    host.dataset.chartEventBound = 'true';
    host.addEventListener('click', event => {
      const button = event.target?.closest?.('[data-chart-event-index]');
      if (!button) return;
      const item = window.mmStockChartEvents?.[Number(button.dataset.chartEventIndex)];
      if (!item) return;
      host.querySelectorAll('[data-chart-event-index]').forEach(row => row.setAttribute('aria-current', String(row === button)));
      showStockChartEvidence(item, 'event');
      focusStockChartTimestamp(item.occurredAt || item.scheduledAt || item.publishedAt || item.timelineAt || item.at || item.date);
    });
  }
}
async function loadStockChartEventRail(force = false) {
  const host = document.getElementById('stock-chart-event-rail');
  if (!host) return;
  const instrument = stockChartEventInstrumentId();
  const key = `${instrument}|${stockChartAsOf || 'latest'}`;
  const state = window.mmStockChartEventRailState || (window.mmStockChartEventRailState = { key: '', controller: null, loadedAt: 0, retryAt: 0 });
  if (!instrument) { renderStockChartEventRail({ data: [], dataStatus: 'empty', reason: '当前没有选中的股票标的' }); return; }
  const changedKey = state.key !== key;
  if (!force && state.key === key && (state.controller || (state.loadedAt && Date.now() - state.loadedAt < 60_000) || Date.now() < state.retryAt)) return;
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  if (changedKey) {
    state.loadedAt = 0; state.retryAt = 0;
    window.mmStockChartEvents = [];
    window.mmStockChartEventKey = '';
    document.getElementById('stock-chart-event-markers')?.replaceChildren();
    const detail = document.getElementById('stock-chart-evidence-detail');
    if (detail) detail.textContent = '选择事件、策略点位或形态，可查看对应时间、来源和说明。';
  }
  state.key = key;
  const status = document.getElementById('stock-chart-event-status');
  if (status) status.textContent = '正在读取该标的事件与证据…';
  if (!window.mmStockChartEvents?.length || window.mmStockChartEventKey !== key) host.innerHTML = '<div class="empty-tip">正在加载当前标的事件…</div>';
  try {
    const query = new URLSearchParams({ market: 'stocks', instrument });
    const response = await fetch(`/api/events/entities?${query.toString()}`, { signal: controller.signal, cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || payload?.success === false) throw new Error(payload?.reason || '事件来源不可用');
    if (state.controller !== controller || controller.signal.aborted || state.key !== key) return;
    window.mmStockChartEventKey = key;
    state.loadedAt = Date.now();
    state.retryAt = 0;
    renderStockChartEventRail(payload);
    if (status && payload?.reason && !payload.data?.length) status.textContent = payload.reason;
    redrawStockChartEventMarkers();
  } catch (error) {
    if (error?.name === 'AbortError' || state.controller !== controller) return;
    state.retryAt = Date.now() + 15_000;
    renderStockChartEventRail({ data: [], dataStatus: 'unavailable', reason: `事件来源不可用：${error?.message || '请求失败'}` });
  } finally {
    if (state.controller === controller) state.controller = null;
  }
}
function focusStockChartTimestamp(value) {
  const timestamp = typeof value === 'number' ? value : Date.parse(String(value || ''));
  if (!Number.isFinite(timestamp) || !stockChartKlines?.length) return false;
  let date = '';
  try { date = new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp)); }
  catch { date = new Date(timestamp).toISOString().slice(0, 10); }
  const focused = focusStockKlineDate(date);
  if (focused == null) {
    const status = document.getElementById('stock-chart-evidence-status');
    if (status) status.textContent = `事件已选中；${date} 不在当前K线窗口，需加载更早数据`;
    return false;
  }
  return true;
}
function showStockChartEvidence(item, kind = 'event') {
  const host = document.getElementById('stock-chart-evidence-detail');
  const status = document.getElementById('stock-chart-evidence-status');
  if (!host || !item) return;
  const sourceName = typeof item.source === 'string' ? item.source : item.source?.name || item.sourceName || item.source || '来源未提供';
  const sourceUrl = typeof item.source === 'object' ? item.source?.url : item.sourceUrl;
  let safeUrl = '';
  try { const parsed = new URL(String(sourceUrl || '')); if (['https:', 'http:'].includes(parsed.protocol)) safeUrl = parsed.href; } catch {}
  const time = item.occurredAt || item.scheduledAt || item.publishedAt || item.timelineAt || item.time || item.at || item.date;
  const timeKind = item.occurredAt ? '发生时间' : item.scheduledAt ? '计划时间' : item.publishedAt ? '发布时间' : '时间';
  const direction = item.direction === 'bullish' || item.side === 'buy' ? '看涨/买入' : item.direction === 'bearish' || item.side === 'sell' ? '看跌/卖出' : '';
  const state = item.status === 'forming' ? '形成中' : item.status === 'confirmed' ? '已确认' : item.status === 'invalidated' ? '已失效' : '';
  const details = [direction ? `方向：${direction}` : '', state ? `状态：${state}` : '', item.confidence ? `置信度：${item.confidence}` : '', item.reason, item.condition, item.meaning, item.disclaimer, item.dataStatus ? `数据状态：${item.dataStatus}` : '', item.strategyVersion ? `策略版本：${item.strategyVersion}` : '', item.parameters ? `策略参数：${JSON.stringify(item.parameters)}` : ''].filter(Boolean);
  const price = Number(item.price ?? item.triggerPrice);
  if (Number.isFinite(price)) details.unshift(`触发价格：${formatChartPrice(price)}`);
  const ohlc = ['open', 'high', 'low', 'close'].map(key => Number(item[key]));
  if (ohlc.every(Number.isFinite)) details.push(`OHLC：${ohlc.map(value => formatChartPrice(value)).join(' / ')}`);
  if (Number.isFinite(Number(item.volume))) details.push(`成交量：${formatChartPrice(Number(item.volume))}`);
  if (item.id && kind === 'signal') details.push(`点位 ID：${item.id}`);
  if (Array.isArray(item.outcomes)) details.push(...chartSignalOutcomeLines(item.outcomes));
  if(Array.isArray(item.evolution))details.push(...chartPointEvolutionLines(item.evolution));
  if (Array.isArray(item.evidenceRefs) && item.evidenceRefs.length) details.push(`证据引用：${item.evidenceRefs.join(' · ')}`);
  host.innerHTML = `<strong>${stockEscapeHtml(item.title || item.label || item.headline || (kind === 'signal' ? '策略点位' : '图表证据'))}</strong><div>${stockEscapeHtml(timeKind)}：${stockEscapeHtml(time ? formatChartTime(time) : '未提供')} · ${stockEscapeHtml(sourceName)}</div>${details.map(line => `<div>${stockEscapeHtml(line)}</div>`).join('')}${safeUrl ? `<a href="${stockEscapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">查看原始证据 ↗</a>` : ''}`;
  if (status) status.textContent = kind === 'signal' ? '策略研究信号 · 不构成订单' : '来源证据';
  if(kind==='signal')appendPointLifecycleAction(host,item,'stock');
}
function appendPointLifecycleAction(host,point,kind){
  if(!window.MoneyChartResearchControls?.openPointLifecycle||!point?.id)return;
  const button=document.createElement('button');button.type='button';button.className='tab';button.dataset.pointLifecycleOpen=point.id;button.textContent='完整生命周期与关联成交';host.append(button);
  button.onclick=()=>{
    const current=()=>activeMarketScope===point.market&&point.instrument===(kind==='stock'?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`)&&point.timeframe===(kind==='stock'?currentStockKlinePeriod:bnCurrentInterval)&&host.getClientRects().length>0;
    if(!current())return;
    let bars=kind==='stock'?stockChartKlines:bnKlineData;
    const cryptoReplay=kind==='crypto'&&Boolean(window.cryptoMoneyKLine?.timer),replay=cryptoReplay||(kind==='stock'&&stockChartReplayIndex>=0&&stockChartReplayIndex<bars.length-1);
    let at=kind==='stock'&&stockChartAsOf?Date.parse(stockChartAsOf):kind==='stock'&&replay?bars[stockChartReplayIndex]?.time:Date.now();
    if(cryptoReplay){
      const series=window.MoneyTradingChart?.getTemporalSeries(document.getElementById('bn-candlestick'));
      if(!series||series.market!==point.market||series.instrument!==point.instrument||series.timeframe!==point.timeframe||!series.points?.length)return;
      const times=new Set(series.points.map(row=>row.time));bars=bars.filter(row=>times.has(row.time));
      at=series.points[series.points.length-1].time;if(!bars.length||!Number.isFinite(at))return;
    }
    window.MoneyChartResearchControls.openPointLifecycle({host,isCurrent:current,input:{market:point.market,instrument:point.instrument,timeframe:point.timeframe,point,bars,at,live:!replay&&!(kind==='stock'&&stockChartAsOf)},
      loadFills:window.mm_isLoggedIn&&!window.mm_isGuest?async options=>{const response=await fetch('/api/paper/chart-markers?'+new URLSearchParams({market:point.market,instrument:point.instrument}),{cache:'no-store',signal:options.signal}),body=await response.json();if(!response.ok||body.success===false)throw Error(body.reason||'关联成交不可用');if(body.market!==point.market||body.instrument!==point.instrument)throw Error('成交身份不一致，未合并');return body.data?.markers||[];}:null});
  };
}
function redrawStockChartEventMarkers() {
  const host = document.getElementById('stock-chart-event-markers');
  const canvas = document.getElementById('stock-kline');
  const events = window.mmStockChartEvents || [];
  const bars = canvas && stockChartKlines?.length && events.length ? window.MoneyTradingChart?.visibleRows?.(canvas) : null;
  if (!host || !bars?.length) { host?.replaceChildren(); return; }
  let formatter;
  try { formatter = new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { host.replaceChildren(); return; }
  const dayKey = at => Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? formatter.format(at) : '';
  const days = new Map();
  bars.forEach((bar, index) => {
    const time = Number(bar.time), date = dayKey(time);
    if (!date) return;
    if (!days.has(date)) days.set(date, []);
    days.get(date).push({ index, time });
  });
  const intervalMs = ({ '1m': 60_000, '5m': 300_000, '15m': 900_000, '1h': 3_600_000 })[String(currentStockKlinePeriod || '').toLowerCase()];
  const matches = [];
  for (const [index, item] of events.entries()) {
    const value = item.occurredAt || item.scheduledAt || item.publishedAt || item.timelineAt || item.at || item.date;
    const eventTime = typeof value === 'number' ? value : Date.parse(value || '');
    const date = dayKey(eventTime), candidates = days.get(date);
    if (!candidates) continue;
    let nearest = candidates[0];
    if (intervalMs) {
      for (const bar of candidates) if (Math.abs(bar.time - eventTime) < Math.abs(nearest.time - eventTime)) nearest = bar;
      if (Math.abs(nearest.time - eventTime) > intervalMs * 2) continue;
    }
    matches.push({ item, index, date, barIndex: nearest.index });
    if (matches.length === 24) break;
  }
  if (!matches.length) { host.replaceChildren(); return; }
  const rect = canvas.getBoundingClientRect(), layer = host.getBoundingClientRect();
  const width = rect.width || canvas.clientWidth || 0;
  host.replaceChildren();
  if (!width) return;
  const lanes = new Map();
  matches.forEach(({ item, index, date, barIndex }) => {
    const lane = lanes.get(date) || 0; lanes.set(date, lane + 1);
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'stock-chart-event-marker'; button.dataset.chartEventIndex = String(index);
    button.style.left = `${Math.max(0, Math.min(100, ((58 + (barIndex + .5) * Math.max(0, width - 146) / Math.max(1, bars.length)) / width) * 100))}%`;
    button.dataset.chartEventId = String(item.id || index);
    button.style.top = `${rect.top - layer.top + 6 + lane * 23}px`;
    button.textContent = item.kind === 'news' ? 'N' : 'E';
    const timeKind = item.occurredAt ? '发生' : item.scheduledAt ? '计划' : item.publishedAt ? '发布' : '时间';
    button.title = `${item.title || '事件'} · ${timeKind} ${date}`;
    button.setAttribute('aria-label', `定位${timeKind}时间：${item.title || '未命名事件'}，${date}`);
    const sourceIndex = stockChartRenderedStartIndex + barIndex;
    const candleTime = bars[barIndex].time;
    button.addEventListener('click', () => {
      if (stockChartKlines[sourceIndex]?.time !== candleTime || sourceIndex >= stockKlineVisibleCount()) return;
      showStockChartEvidence(item, 'event');
      stockChartFocusIndex = sourceIndex;
      updateStockKlineFocusControl();
      redrawStockKlineSelection();
    });
    host.appendChild(button);
  });
}
function handleChartSignalSelection(signal, targetId) {
  if (!signal) return;
  if(signal.id&&signal.market&&signal.instrument&&signal.timeframe){
    const selected=handleChartSignalSelection.selected||(handleChartSignalSelection.selected=new Map()),key=JSON.stringify([signal.market,signal.instrument,signal.timeframe]);
    selected.delete(key);selected.set(key,signal.id);while(selected.size>16)selected.delete(selected.keys().next().value);
    document.querySelectorAll('[data-chart-signal-context]').forEach(marker=>{
      let ids=[];try{ids=JSON.parse(marker.dataset.chartSignalIds||'[]');}catch{}
      marker.setAttribute('aria-pressed',String(ids.includes(selected.get(marker.dataset.chartSignalContext))));
    });
  }
  if (targetId === 'stock-chart-signals' || targetId === 'stock-chart-signal-markers') {
    showStockChartEvidence({ ...signal, title: `${signal.side === 'buy' ? '买入' : '卖出'} · ${signal.label}`, triggerPrice: signal.triggerPrice ?? signal.price }, 'signal');
    const targetIndex = Number.isInteger(Number(signal.sourceIndex)) ? Number(signal.sourceIndex) : stockChartKlines.findIndex(bar => Number(bar.time) === Number(signal.time));
    if (targetIndex >= 0 && targetIndex < stockChartKlines.length) {
      stockChartReplayIndex = targetIndex;
      if (window.stockMoneyKLine?.setReplayCursor) window.stockMoneyKLine.setReplayCursor(targetIndex);
      else drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
    }
    return;
  }
  const detail = document.getElementById('bn-chart-signal-detail');
  if (detail) {
    const time = signal.time ? formatChartTime(signal.time) : '时间未提供';
    const price = Number(signal.triggerPrice ?? signal.price);
    const priceText = Number.isFinite(price) ? price.toLocaleString('zh-CN', { maximumFractionDigits: 8 }) : '价格未提供';
    const ohlc = [signal.open, signal.high, signal.low, signal.close].every(value => Number.isFinite(Number(value)))
      ? `OHLC ${signal.open} / ${signal.high} / ${signal.low} / ${signal.close}` : 'OHLC 未提供';
    detail.textContent = `${signal.side === 'buy' ? '买入' : '卖出'} · ${signal.label || signal.strategy || '策略信号'} · ${time} · 触发价 ${priceText} · ${ohlc} · ${signal.status === 'forming' ? '形成中' : '已确认'} · ${signal.reason || '触发原因未提供'} · 来源 ${signal.source || '来源未知'}${signal.sourceTime ? ` · 来源时间 ${formatChartTime(signal.sourceTime)}` : ''}${signal.strategyVersion ? ` · 策略版本 ${signal.strategyVersion}` : ''}${signal.parameters ? ` · 策略参数 ${JSON.stringify(signal.parameters)}` : ''}${signal.outcomes ? '\n'+chartSignalOutcomeLines(signal.outcomes).join('\n') : ''}`;
    detail.textContent+='\n'+chartPointEvolutionLines(signal.evolution||[]).join('\n');
    if(signal.condition)detail.textContent+='\n'+signal.condition;
    appendPointLifecycleAction(detail,signal,'crypto');
    window.mmSelectedCryptoChartSignal = signal;
  }
}

function chartSignalOutcomeLines(outcomes) {
  const percent=value=>Number.isFinite(value)?`${value.toFixed(2)}%`:'不可用';
  return outcomes.map(outcome=>outcome.status==='matured'
    ? `后续 ${outcome.horizon} 根已完成K线：方向收益 ${percent(outcome.returnPct)} · MFE ${percent(outcome.mfePct)} · MAE ${percent(outcome.maePct)} · 扣成本 ${percent(outcome.netReturnPct)}${outcome.reason?' · '+outcome.reason:''}`
    : `后续 ${outcome.horizon} 根：${outcome.reason || '未成熟'}（已观察 ${outcome.observedBars || 0} 根）`);
}

function renderChartSignalMarkers(targetId, signals, getPosition) {
  const layer = document.getElementById(targetId);
  if (!layer) return;
  const focused=layer.contains(document.activeElement)?document.activeElement.dataset.chartSignalPointId:null;
  const expanded=layer.mmExpandedSignalCluster;
  let restoredExpansion=false;
  layer.replaceChildren();
  const positioned = (signals || []).map(signal => ({ signal, ...(getPosition?.(signal) || {}) }))
    .filter(item => Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y))
      && Number(item.x) >= Number(item.minX ?? 0) && Number(item.x) <= Number(item.maxX ?? layer.clientWidth)
      && Number(item.y) >= Number(item.minY ?? 0) && Number(item.y) <= Number(item.maxY ?? layer.clientHeight));
  const clusters = window.MoneyChartAnalysis?.clusterChartPointsByPixel?.(positioned, { radius: 14 }) || positioned.map(item => ({ x: item.x, y: item.y, items: [item] }));
  clusters.forEach((cluster, clusterIndex) => {
    const members = cluster.items.map(item => item.signal);
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = `chart-signal-hit-target${members.length > 1 ? ' is-cluster' : ''}`;
    marker.dataset.chartSignalCluster = String(clusterIndex);
    const first=members[0],context=JSON.stringify([first.market,first.instrument,first.timeframe]);
    marker.dataset.chartSignalContext=context;marker.dataset.chartSignalIds=JSON.stringify(members.map(signal=>signal.id).filter(Boolean));
    marker.setAttribute('aria-pressed',String(members.some(signal=>signal.id&&handleChartSignalSelection.selected?.get(context)===signal.id)));
    marker.style.left = `${Number(cluster.x)}px`;
    marker.style.top = `${Number(cluster.y)}px`;
    const labels = members.map(signal => `${signal.label || signal.strategy || '策略信号'} ${signal.side === 'buy' ? '买入' : '卖出'} ${signal.status === 'forming' ? '形成中' : '已确认'}`);
    marker.setAttribute('aria-label', members.length > 1 ? `密集点位，共${members.length}个策略点位：${labels.join('；')}。点击选择具体信号` : `${labels[0]}，点击查看触发价格、OHLC和来源`);
    marker.title = members.length > 1 ? `密集点位 · ${members.length} 个策略信号` : labels[0];
    if (members.length > 1) marker.textContent = String(members.length);
    const expand=(focus=true) => {
      layer.querySelectorAll('.chart-signal-cluster-choices').forEach(node => node.remove());
      layer.querySelectorAll('[aria-expanded="true"]').forEach(node=>node.setAttribute('aria-expanded','false'));
      if (members.length === 1) {
        delete layer.mmExpandedSignalCluster;
        handleChartSignalSelection(members[0], targetId);
        return;
      }
      marker.setAttribute('aria-expanded','true');
      layer.mmExpandedSignalCluster={context,anchorId:members.find(signal=>signal.id)?.id||null};
      const choices = document.createElement('div');
      choices.className = 'chart-signal-cluster-choices';
      choices.setAttribute('role', 'group');
      choices.setAttribute('aria-label', `密集点位中的${members.length}个策略信号`);
      choices.style.left = `${Math.max(4, Math.min(Number(cluster.x) + 12, (layer.clientWidth || 640) - 228))}px`;
      choices.style.top = `${Math.max(4, Math.min(Number(cluster.y) + 12, (layer.clientHeight || 340) - Math.min(members.length * 34, 204)))}px`;
      choices.style.maxWidth=Math.max(80,(layer.clientWidth||640)-8)+'px';
      choices.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();delete layer.mmExpandedSignalCluster;choices.remove();marker.setAttribute('aria-expanded','false');marker.focus();}
        else if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();const buttons=[...choices.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
      });
      members.forEach(signal => {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.dataset.chartSignalChoice = 'true';
        if(signal.id)choice.dataset.chartSignalPointId=signal.id;
        choice.textContent = `${signal.side === 'buy' ? '买入' : '卖出'} · ${signal.label || signal.strategy || '策略信号'} · ${signal.time ? (targetId.startsWith('stock-') ? formatStockKlineTime(signal.time) : formatChartTime(signal.time)) : '时间未提供'} · ${signal.triggerPrice ?? signal.price ?? '价格未提供'}`;
        choice.addEventListener('click', () => {
          delete layer.mmExpandedSignalCluster;
          handleChartSignalSelection(signal, targetId);
          choices.remove();
        });
        choices.appendChild(choice);
      });
      layer.appendChild(choices);
      if(focus)choices.querySelector('button')?.focus();
      else if(focused)[...choices.querySelectorAll('button')].find(button=>button.dataset.chartSignalPointId===focused)?.focus();
    };
    marker.addEventListener('click',()=>expand());
    layer.appendChild(marker);
    if(expanded?.anchorId&&expanded.context===context&&members.length>1&&members.some(signal=>signal.id===expanded.anchorId)){expand(false);restoredExpansion=true;}
  });
  if(!restoredExpansion)delete layer.mmExpandedSignalCluster;
}

function recordChartPointEvolution(points,context){
  window.mmChartPointTracker ||= window.MoneyChartAnalysis?.createStrategyPointTracker?.();
  return window.mmChartPointTracker?.observe(points,{...context,now:Date.now()}).points||points;
}
function chartPointEvolutionLines(events){
  const labels={forming:'形成中',updated:'条件更新',withdrawn:'已撤回',confirmed:'收线后确认'};
  return events.map(row=>`${formatChartTime(row.at)} · ${labels[row.state]||row.state} · ${row.strategy} · ${row.price??'价格未关联'} · ${row.reason}`);
}
function chartSignalLifecyclePreferences(instrument,timeframe) {
  const key='mm-chart-signal-filter-v1|'+instrument+'|'+timeframe;
  try{const saved=JSON.parse(localStorage.getItem(key)||'{}');return {key,filters:{strategy:typeof saved.strategy==='string'?saved.strategy:'',side:['buy','sell'].includes(saved.side)?saved.side:'',status:['forming','confirmed'].includes(saved.status)?saved.status:''}};}catch{return {key,filters:{strategy:'',side:'',status:''}};}
}
function filterChartSignalLifecycle(points,instrument,timeframe) {
  const {filters}=chartSignalLifecyclePreferences(instrument,timeframe);
  return window.MoneyChartAnalysis?.filterStrategyChartPoints?.(points,filters)||points;
}
function renderChartSignalLifecycleControls(el,targetId) {
  el.querySelectorAll('[data-chart-signal-filters], [data-chart-signal-history]').forEach(node => node.remove());
  const stock=targetId==='stock-chart-signals',instrument=stock?stockChartEventInstrumentId():`crypto:binance:${bnCurrentSymbol}`,timeframe=stock?currentStockKlinePeriod:bnCurrentInterval;
  const {key,filters}=chartSignalLifecyclePreferences(instrument,timeframe),panel=document.createElement('div');panel.className='mm-action-tools';panel.dataset.chartSignalFilters='';
  const selected=stock?stockChartOverlayConfig.strategies||{}:cryptoChartStrategyConfig||{};
  const strategies=[...Object.keys(selected).filter(key=>selected[key]===true),...(window.MoneyRestrictedChart?.enabled(stock?'stock':'crypto')||[])];if(filters.strategy&&!strategies.includes(filters.strategy))strategies.push(filters.strategy);
  const strategyLabel=value=>window.MoneyRestrictedChart?.label(value)||window.MoneyChartAnalysis?.STRATEGY_CATALOG?.find(row=>row.id===value)?.label||value;
  panel.innerHTML=[['strategy','策略',[['','全部已选策略'],...strategies.map(value=>[value,strategyLabel(value)])]],['side','方向',[['','全部方向'],['buy','买入'],['sell','卖出']]],['status','确认状态',[['','全部状态'],['forming','形成中'],['confirmed','已确认']]]].map(([field,label,options])=>'<label>'+label+' <select data-signal-filter="'+field+'" aria-label="信号'+label+'">'+options.map(([value,text])=>'<option value="'+stockEscapeHtml(value)+'"'+(filters[field]===value?' selected':'')+'>'+stockEscapeHtml(text)+'</option>').join('')+'</select></label>').join('');
  panel.addEventListener('change',event=>{const field=event.target.dataset.signalFilter;if(!['strategy','side','status'].includes(field))return;filters[field]=event.target.value;try{localStorage.setItem(key,JSON.stringify(filters));}catch{}if(stock)redrawStockKlineSelection();else if(bnKlineData.length)drawCandles(document.getElementById('bn-candlestick'),bnKlineData);});
  el.prepend(panel);
  const historical=stock?Boolean((typeof stockChartAsOf!=='undefined'&&stockChartAsOf)||(typeof stockChartIntradayDate!=='undefined'&&stockChartIntradayDate)||window.stockMoneyKLine?.timer||(typeof stockChartReplayIndex!=='undefined'&&typeof stockChartKlines!=='undefined'&&stockChartReplayIndex>=0&&stockChartReplayIndex<stockChartKlines.length-1)):Boolean(window.cryptoMoneyKLine?.timer);
  const events=historical?[]:window.mmChartPointTracker?.history({market:stock?'stocks':'crypto',instrument,timeframe})||[];
  if(events.length){const history=document.createElement('details'),summary=document.createElement('summary'),text=document.createElement('pre');history.dataset.chartSignalHistory='';summary.textContent='为何出现 / 消失（当前会话观测）';text.style.whiteSpace='pre-wrap';text.style.overflowWrap='anywhere';text.textContent='不是逐笔历史，关闭页面前未观察到的变化保持未知。\n'+chartPointEvolutionLines(events).join('\n');history.append(summary,text);el.append(history);}
}
function renderChartSignalList(targetId, signals, emptyText) {
  const el = document.getElementById(targetId);
  if (!el) return;
  const views = renderChartSignalList.views ||= new WeakMap();
  let view = views.get(el);
  if (!view) {
    view = { html: null, signals: [], buttons: [] };
    views.set(el, view);
  }
  const allVisible = (signals || []).slice().reverse();
  view.signals = allVisible;
  if (!allVisible.length) {
    view.html = null;
    view.buttons = [];
    el.innerHTML = `<span class="chart-signal-empty">${stockEscapeHtml(emptyText)}</span>`;
    renderChartSignalLifecycleControls(el,targetId);
    return;
  }
  const html = allVisible.map(signal => {
    const time = signal.time ? (targetId === 'stock-chart-signals' ? formatStockKlineTime(signal.time) : new Date(signal.time).toLocaleDateString('zh-CN', { month:'numeric', day:'numeric' })) : '--';
    const price = Number(signal.triggerPrice ?? signal.price);
    const priceText = Number.isFinite(price) ? (price >= 1000 ? price.toFixed(0) : price.toFixed(2)) : '--';
    const state = signal.status === 'forming' ? '形成中' : '已确认';
    const sourceTime = signal.sourceTime ? formatChartTime(signal.sourceTime) : '来源时间未提供';
    const source = signal.source || '来源未知';
    const title = [signal.reason, `来源：${source}`, `来源时间：${sourceTime}`, `状态：${state}`, `策略版本：${signal.strategyVersion || '未知'}`].filter(Boolean).join(' · ');
    return `<button type="button" class="chart-signal-item ${signal.side === 'buy' ? 'buy' : 'sell'} ${signal.status === 'forming' ? 'forming' : 'confirmed'}" title="${stockEscapeHtml(title)}" data-signal-status="${signal.status === 'forming' ? 'forming' : 'confirmed'}">${signal.status === 'forming' ? '◯' : '●'} ${signal.side === 'buy' ? '买' : '卖'} · ${stockEscapeHtml(signal.label)} · ${time} · ${priceText} · ${state}</button>`;
  }).join('');
  if (view.html !== html || view.buttons.some(button => !el.contains(button))) {
    el.innerHTML = html;
    view.html = html;
    view.buttons = Array.from(el.querySelectorAll('.chart-signal-item'));
    view.buttons.forEach((button, index) => button.addEventListener('click', () => handleChartSignalSelection(view.signals[index], targetId)));
  }
  renderChartSignalLifecycleControls(el,targetId);
}
function renderChartPatternList(targetId, patterns, emptyText) {
  const el = document.getElementById(targetId);
  if (!el) return;
  const recent = (patterns || []).slice(-8).reverse();
  if (!recent.length) {
    el.innerHTML = `<span class="chart-signal-empty">${stockEscapeHtml(emptyText)}</span>`;
    return;
  }
  el.innerHTML = recent.map(item => {
    const direction = item.direction === 'bullish' ? '看涨' : item.direction === 'bearish' ? '看跌' : '中性';
    const time = targetId === 'stock-chart-pattern-list' ? formatStockKlineTime(item.time) : formatChartTime(item.time);
    return `<article class="chart-pattern-item ${stockEscapeHtml(item.direction || 'neutral')}" data-pattern-index="${Number(item.index)}">
      <strong>${stockEscapeHtml(item.label)} · ${direction}</strong>
      <div class="chart-pattern-item-meta">${time} · 置信度 ${stockEscapeHtml(item.confidence || '未知')} · ${stockEscapeHtml(item.condition || '条件未知')}</div>
      <div class="pattern-price-snapshot"><b>点位：</b>${stockEscapeHtml(formatPatternOHLC(item))}${Number.isFinite(Number(item.volume)) ? ` · V ${stockEscapeHtml(formatChartPrice(item.volume))}` : ''}</div>
      <div><b>通常含义：</b>${stockEscapeHtml(item.meaning || '暂无说明')}</div>
      <div class="chart-pattern-item-meta">${stockEscapeHtml(item.disclaimer || '形态仅供参考，不作为买卖建议。')}</div>
    </article>`;
  }).join('');
  if (targetId === 'stock-chart-pattern-list') {
    el.querySelectorAll('[data-pattern-index]').forEach(item => item.addEventListener('click', () => {
      const index = Number(item.dataset.patternIndex);
      if (!Number.isInteger(index) || !stockChartKlines.length) return;
      const pattern = recent.find(row => Number(row.index) === index);
      if (pattern) showStockChartEvidence({ ...pattern, title: pattern.label, source: document.getElementById('stock-kline')?.moneySourceMetadata?.source || '股票K线来源' }, 'pattern');
      stockChartReplayIndex = Math.max(0, Math.min(stockChartKlines.length - 1, index));
      if (window.stockMoneyKLine?.setReplayCursor) window.stockMoneyKLine.setReplayCursor(stockChartReplayIndex);
      else drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
    }));
  }
}
function renderChartStructureList(targetId, structures, chan, emptyText) {
  const el = document.getElementById(targetId);
  if (!el) return;
  const items = [];
  (structures || []).slice(-6).forEach(item => items.push({
    label: item.label || (item.type === 'swing-high' ? '摆动高点' : '摆动低点'),
    direction: item.direction || 'neutral', time: item.time, confidence: item.confidence,
    price: item.price, status: item.status, index: item.index, condition: item.condition, meaning: item.meaning, disclaimer: item.disclaimer,
  }));
  (chan?.tradePoints || []).slice(-6).forEach(item => items.push({
    label: `${item.type === 1 ? '一' : item.type === 2 ? '二' : item.type === 3 ? '三' : ''}类${item.side === 'buy' ? '买点' : '卖点'}`,
    direction: item.side === 'buy' ? 'bullish' : 'bearish', time: item.time, confidence: item.confidence,
    price: item.price, status: item.status, index: item.index,
    condition: item.status === 'confirmed' ? '结构已确认' : '结构仍在准备中', meaning: item.meaning,
    disclaimer: item.disclaimer,
  }));
  if (!items.length) { el.innerHTML = `<span class="chart-signal-empty">${stockEscapeHtml(emptyText)}</span>`; return; }
  const recent = items.reverse();
  el.innerHTML = '<div class="chart-pattern-controls-title">结构说明</div>' + recent.map((item, index) => {
    const direction = item.direction === 'bullish' ? '看涨' : item.direction === 'bearish' ? '看跌' : '中性';
    const time = item.time ? (targetId === 'stock-chart-structure-list' ? formatStockKlineTime(item.time) : new Date(item.time).toLocaleDateString('zh-CN', { month:'numeric', day:'numeric' })) : '--';
    const statusLabel = item.status === 'confirmed' ? '已确认' : item.status === 'invalidated' ? '已失效' : '准备中';
    const priceText = Number.isFinite(Number(item.price)) ? ` · 点位 ${stockEscapeHtml(formatChartPrice(item.price))}` : '';
    return `<article class="chart-structure-item ${stockEscapeHtml(item.direction || 'neutral')}" data-chart-structure-index="${index}" tabindex="0" role="button"><strong>${stockEscapeHtml(item.label)} · ${direction}</strong><div class="chart-pattern-item-meta">${time}${priceText} · 确认状态 ${statusLabel} · 置信度 ${stockEscapeHtml(item.confidence || '未知')} · ${stockEscapeHtml(item.condition || '条件未知')}</div><div><b>通常含义：</b>${stockEscapeHtml(item.meaning || '暂无说明')}</div><div class="chart-pattern-item-meta">${stockEscapeHtml(item.disclaimer || '结构仅供研究参考，不构成交易指令。')}</div></article>`;
  }).join('');
  el.querySelectorAll('[data-chart-structure-index]').forEach(row => {
    const select = () => {
      const item = recent[Number(row.dataset.chartStructureIndex)];
      if (!item) return;
      showStockChartEvidence({ ...item, title: item.label, source: document.getElementById('stock-kline')?.moneySourceMetadata?.source || '股票K线结构分析' }, 'structure');
      const index = Number(item.index);
      if (Number.isInteger(index) && index >= 0 && index < stockChartKlines.length) {
        stockChartReplayIndex = index;
        if (window.stockMoneyKLine?.setReplayCursor) window.stockMoneyKLine.setReplayCursor(index);
      }
    };
    row.addEventListener('click', select);
    row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); } });
  });
}
function renderChartPatternMarkers(targetId, patterns, getPosition) {
  const layer = document.getElementById(targetId);
  if (!layer) return;
  const positioned = (patterns || []).map((item, index) => ({ item, index, position: getPosition(item) }))
    .filter(entry => entry.position && Number.isFinite(Number(entry.position.x)) && Number.isFinite(Number(entry.position.y)));
  // An empty/disabled layer needs no geometry. Measure nonempty layers before
  // mutating their DOM so clearing old markers does not force a layout read.
  if (!positioned.length) { layer.replaceChildren(); return; }
  const chartWidth = layer.clientWidth || layer.parentElement?.clientWidth || 640;
  const chartHeight = layer.clientHeight || layer.parentElement?.clientHeight || 340;
  const canvasId = targetId === 'stock-chart-patterns' ? 'stock-kline' : targetId === 'bn-chart-patterns' ? 'bn-candlestick' : '';
  const chartCanvas = canvasId ? document.getElementById(canvasId) : null;
  const layerRect = layer.getBoundingClientRect();
  const canvasRect = chartCanvas?.getBoundingClientRect();
  const offsetX = canvasRect && layerRect ? canvasRect.left - layerRect.left : 0;
  const offsetY = canvasRect && layerRect ? canvasRect.top - layerRect.top : 0;
  const compact = positioned.length >= 6 && chartWidth / positioned.length < 55;
  layer.replaceChildren();
  if (!layer.dataset.patternEvents) {
    layer.dataset.patternEvents = 'true';
    const close = marker => {
      marker.classList.remove('is-open');
      marker.setAttribute('aria-expanded', 'false');
      const tip = marker.querySelector('.chart-pattern-tooltip');
      tip.hidden = true;
      tip.textContent = marker.title;
    };
    const handle = event => {
      const marker = event.target.closest('.chart-pattern-marker');
      if (!marker?.showPatternDetails) return;
      if (event.type === 'keydown') {
        if (event.key === 'Escape' && !marker.querySelector('.chart-pattern-tooltip').hidden) {
          event.stopPropagation();
          close(marker);
        }
        return;
      }
      if (event.type === 'focusout') return close(marker);
      if (event.type === 'pointerout') {
        if (!marker.contains(event.relatedTarget) && !marker.matches(':focus,.is-open')) close(marker);
        return;
      }
      if (event.type === 'pointerover' && marker.contains(event.relatedTarget)) return;
      if (event.type === 'click') {
        if (event.target.closest('.chart-pattern-tooltip')) return;
        if (marker.classList.contains('is-open')) return close(marker);
        layer.querySelectorAll('.chart-pattern-marker.is-open').forEach(close);
        marker.classList.add('is-open');
        marker.setAttribute('aria-expanded', 'true');
      }
      marker.showPatternDetails();
    };
    for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout', 'keydown', 'click']) {
      layer.addEventListener(type, handle);
    }
  }
  positioned.forEach(({ item, index, position }) => {
    const direction = item.direction === 'bullish' ? '看涨' : item.direction === 'bearish' ? '看跌' : '中性';
    const color = item.direction === 'bearish' ? '#fb7185' : item.direction === 'bullish' ? '#34d399' : '#fbbf24';
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'chart-pattern-marker';
    marker.dataset.displayMode = compact ? 'compact' : 'full';
    const markerWidth = compact ? 20 : 40;
    const markerHeight = 20;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value)));
    const minLeft = Number.isFinite(Number(position.minX)) ? Number(position.minX) + offsetX : 0;
    const maxRight = Number.isFinite(Number(position.maxX)) ? Number(position.maxX) + offsetX : chartWidth;
    const minTop = Number.isFinite(Number(position.minY)) ? Number(position.minY) + offsetY : 4;
    const maxBottom = Number.isFinite(Number(position.maxY)) ? Number(position.maxY) + offsetY : chartHeight - 4;
    const left = clamp(Number(position.x) + offsetX - markerWidth / 2, minLeft, Math.max(minLeft, maxRight - markerWidth));
    const top = clamp(Number(position.y) + offsetY, minTop, Math.max(minTop, maxBottom - markerHeight));
    marker.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${markerWidth}px;height:${markerHeight}px;box-sizing:border-box;line-height:20px;padding:0;overflow:visible;white-space:nowrap;text-align:center;background:transparent;border:none;color:${color};font:${compact ? '14px' : '10px'} Inter,system-ui,sans-serif;cursor:pointer;pointer-events:auto;`;
    marker.tabIndex = 0;
    const caption = document.createElement('span');
    caption.style.cssText = 'display:block;overflow:hidden;text-overflow:ellipsis;';
    marker.appendChild(caption);
    caption.textContent = compact ? '◆' : item.label;
    const tooltipId = `${targetId}-tooltip-${item.index}-${index}`;
    marker.setAttribute('aria-label', `${item.label}，${direction}，点击查看形态说明`);
    marker.title = `${item.label} · ${direction} · ${targetId === 'stock-chart-patterns' ? formatStockKlineTime(item.time) : formatChartTime(item.time)}`;
    marker.setAttribute('aria-expanded', 'false');
    marker.setAttribute('aria-describedby', tooltipId);


    const tooltip = document.createElement('div');
    tooltip.className = 'chart-pattern-tooltip';
    tooltip.id = tooltipId;
    tooltip.role = 'tooltip';
    tooltip.hidden = true;
    tooltip.textContent = marker.title;
    marker.showPatternDetails = () => {
      if (!tooltip.firstElementChild) {
        tooltip.innerHTML = `
        <div style="font-weight:bold;margin-bottom:4px;color:var(--text)">${stockEscapeHtml(item.label)} <span style="font-size:10px;font-weight:normal;color:var(--text-secondary)">(${direction} · 置信度 ${stockEscapeHtml(item.confidence || '未知')})</span></div>
        <div style="margin-bottom:4px"><strong>时间：</strong>${stockEscapeHtml(targetId === 'stock-chart-patterns' ? formatStockKlineTime(item.time) : formatChartTime(item.time))}</div>
        <div style="margin-bottom:4px"><strong>点位：</strong>${stockEscapeHtml(formatPatternOHLC(item))}</div>
        <div style="margin-bottom:4px"><strong>触发条件：</strong>${stockEscapeHtml(item.condition || '条件未知')}</div>
        <div style="margin-bottom:6px"><strong>通常含义：</strong>${stockEscapeHtml(item.meaning || '暂无说明')}</div>
        <div style="font-size:9px;color:var(--text-secondary)">${stockEscapeHtml(item.disclaimer || '形态仅供参考，不作为买卖建议。')}</div>
      `;
      }
      tooltip.hidden = false;
      tooltip.style.maxWidth = chartWidth + 'px';
      const width = tooltip.offsetWidth;
      tooltip.style.left = (clamp(left + markerWidth / 2 - width / 2, 0, chartWidth - width) - left) + 'px';
      const below = chartHeight - top - markerHeight;
      marker.classList.toggle('tooltip-below', below >= top);
      tooltip.style.maxHeight = Math.max(40, Math.max(below, top) - 12) + 'px';
    };
    marker.appendChild(tooltip);
    layer.appendChild(marker);
  });
}
function stepStockChartReplay(action) {
  if (!stockChartKlines.length || !window.MoneyChartAnalysis) return;
  stockChartReplayIndex = window.MoneyChartAnalysis.stepReplay(stockChartReplayIndex < 0 ? stockChartKlines.length - 1 : stockChartReplayIndex, stockChartKlines.length, action);
  if (window.stockMoneyKLine?.setReplayCursor) window.stockMoneyKLine.setReplayCursor(stockChartReplayIndex);
  else if (window.stockMoneyKLine) window.stockMoneyKLine.create(stockChartKlines);
  else drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
  window.MoneyLiveKline?.sync();
}
function getStockKlineIndexFromPointer(clientX, rect, count, padLeft = 58, padRight = 88) {
  const total = Math.floor(Number(count));
  const left = Number(rect?.left);
  const width = Number(rect?.width);
  const pointer = Number(clientX);
  if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0 || !Number.isFinite(pointer) || total <= 0) return null;
  const localX = pointer - left;
  const plotWidth = width - Number(padLeft) - Number(padRight);
  if (plotWidth <= 0 || localX < Number(padLeft) || localX > width - Number(padRight)) return null;
  return Math.max(0, Math.min(total - 1, Math.floor((localX - Number(padLeft)) / (plotWidth / total))));
}
function getStockKlineFocusStart(total, index) {
  const count = Math.max(0, Math.floor(Number(total)));
  const selected = Math.max(0, Math.min(count - 1, Math.floor(Number(index))));
  const windowSize = Math.min(11, count);
  return Math.max(0, Math.min(selected - Math.floor(windowSize / 2), count - windowSize));
}
function formatStockCandleSelection(bar) {
  if (!bar) return '点击图中某一根日K，可聚焦查看该日附近走势';
  const price = value => Number.isFinite(Number(value)) ? formatChartPrice(Number(value)) : '--';
  return `已选 ${formatStockKlineTime(bar.time)} · ${stockKlineIsIntraday() ? stockChartExchangeTimezone : '交易日'} · O ${price(bar.open)} · H ${price(bar.high)} · L ${price(bar.low)} · C ${price(bar.close)} · V ${price(bar.volume)}`;
}
function updateStockKlineFocusControl() {
  const button = document.querySelector('[data-chart-candle-focus]');
  const info = document.getElementById('stock-chart-candle-selection');
  const bar = Number.isInteger(stockChartFocusIndex) ? stockChartKlines[stockChartFocusIndex] : null;
  if (button) {
    button.disabled = !bar && !stockChartIntradayDate;
    button.textContent = stockChartIntradayDate ? '↩ 返回日K' : currentStockKlinePeriod === '1d' ? '🔎 查看当日日内' : stockChartFocusEnabled ? '↩ 退出K线放大' : '🔎 放大所选K线';
    button.title = stockChartIntradayDate ? `返回 ${stockChartDailyContext?.date || '日K'}` : bar ? (currentStockKlinePeriod === '1d' ? '加载所选交易日的 1/5/15 分钟K线' : '放大查看所选K线附近走势') : '先点击图中的某一根K线';
    button.setAttribute('aria-pressed', String(Boolean(stockChartIntradayDate || stockChartFocusEnabled)));
  }
  if (info) info.textContent = stockChartIntradaySession?.ohlc
    ? `${stockChartIntradaySession.date} ${stockChartExchangeTimezone} · O ${formatChartPrice(stockChartIntradaySession.ohlc.open)} · H ${formatChartPrice(stockChartIntradaySession.ohlc.high)} · L ${formatChartPrice(stockChartIntradaySession.ohlc.low)} · C ${formatChartPrice(stockChartIntradaySession.ohlc.close)} · V ${formatChartPrice(stockChartIntradaySession.ohlc.volume)}`
    : formatStockCandleSelection(bar);
  const dateInput = document.querySelector('[data-chart-candle-date]');
  if (dateInput) dateInput.value = stockChartIntradayDate || (bar?.time ? (stockKlineIsIntraday() ? new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(bar.time)) : new Date(bar.time).toISOString().slice(0, 10)) : '');
  const intradayControls = document.querySelector('[data-intraday-controls]');
  if (intradayControls) intradayControls.hidden = !stockChartIntradayDate;
  document.querySelectorAll('.intraday-period').forEach(item => item.classList.toggle('active', item.dataset.intradayPeriod === stockChartIntradayPeriod));
  const previous = document.querySelector('[data-intraday-prev]');
  const next = document.querySelector('[data-intraday-next]');
  if (previous) previous.disabled = !stockChartIntradaySession?.previousDate;
  if (next) next.disabled = !stockChartIntradaySession?.nextDate;
  renderStockChartCompanion();
}
function redrawStockKlineSelection() {
  const canvas = document.getElementById('stock-kline');
  if (!canvas || !stockChartKlines.length) return;
  if (window.stockMoneyKLine?.render) window.stockMoneyKLine.render();
  else drawStockKline(canvas, stockChartKlines);
}
function selectStockKlineCandle(event) {
  const canvas = event?.currentTarget || document.getElementById('stock-kline');
  if (!canvas || !stockChartKlines.length) return null;
  const visibleCount = stockChartReplayIndex >= 0 ? Math.min(stockChartKlines.length, stockChartReplayIndex + 1) : stockChartKlines.length;
  const rect = canvas.getBoundingClientRect();
  const localIndex = getStockKlineIndexFromPointer(event?.clientX, rect, Math.min(visibleCount, Math.max(1, stockChartFocusEnabled && Number.isInteger(stockChartFocusIndex) ? Math.min(11, visibleCount) : visibleCount)));
  if (localIndex == null) return null;
  const sourceIndex = Math.max(0, Math.min(visibleCount - 1, stockChartRenderedStartIndex + localIndex));
  stockChartFocusIndex = sourceIndex;
  updateStockKlineFocusControl();
  redrawStockKlineSelection();
  return sourceIndex;
}
function saveStockChartCompanionPreferences() {
  try { localStorage.setItem('mm-stock-chart-layout-v1', stockChartCompanionOpen ? 'open' : 'closed'); } catch (e) {}
  try { localStorage.setItem('mm-stock-chart-companion-v1', JSON.stringify({ mode: stockChartCompanionMode, period: stockChartCompanionPeriod })); } catch (e) {}
}
function syncStockChartCompanionControls() {
  const panel = document.querySelector('[data-stock-chart-companion]');
  const toggle = document.querySelector('[data-chart-layout-toggle]');
  const mode = document.querySelector('[data-chart-companion-mode]');
  const period = document.querySelector('[data-chart-companion-period]');
  if (panel) panel.hidden = !stockChartCompanionOpen;
  if (toggle) { toggle.setAttribute('aria-expanded', String(stockChartCompanionOpen)); toggle.textContent = stockChartCompanionOpen ? '▤ 收起双图' : '▤ 双图'; }
  if (mode) mode.value = stockChartCompanionMode;
  if (period) period.value = stockChartCompanionPeriod;
}
function toggleStockChartCompanion() {
  stockChartCompanionOpen = !stockChartCompanionOpen;
  saveStockChartCompanionPreferences();
  syncStockChartCompanionControls();
  if (stockChartCompanionOpen) loadStockChartCompanion();
  else {stockChartCompanionController?.abort();stockChartCompanionRequestRevision += 1;}
  return stockChartCompanionOpen;
}
function setStockChartCompanionMode(value) {
  if (!['same-symbol', 'benchmark'].includes(value)) return false;
  stockChartCompanionMode = value;
  stockChartCompanionKey = '';
  saveStockChartCompanionPreferences();
  if (stockChartCompanionOpen) loadStockChartCompanion();
  return true;
}
function setStockChartCompanionPeriod(value) {
  if (!['5m', '15m', '1h', '1d', '1y'].includes(value)) return false;
  stockChartCompanionPeriod = value;
  stockChartCompanionKey = '';
  saveStockChartCompanionPreferences();
  if (stockChartCompanionOpen) loadStockChartCompanion();
  return true;
}
function drawStockChartCompanion(canvas, bars) {
  if (!canvas) return;
  if(window.MoneyTradingChart?.render){
    const period=canvas.closest('[data-mm-multi-period]')?.dataset.mmMultiPeriod||stockChartCompanionPeriod;
    const instrument=stockChartCompanionMode==='benchmark'&&!canvas.closest('[data-mm-multi-period]')?'stock:us:SPY':stockChartEventInstrumentId();
    const identity=(canvas.id||'multi-'+period)+'|'+instrument+'|'+period,key='mm-secondary-chart-layers-v1|'+identity;
    let saved;try{saved=JSON.parse(localStorage.getItem(key)||'{}');}catch{}const layers={ma:saved?.ma!==false,volume:saved?.volume!==false};
    const height=canvas.closest('[data-mm-multi-period]')?190:260;
    window.MoneyTradingChart.render(canvas,bars||[],{...canvas.moneySourceMetadata,identity,interval:period,height,retry:()=>{stockChartCompanionKey='';return loadStockChartCompanion();},volumeUnit:'股',exchangeTimeZone:stockChartExchangeTimezone,interactive:!stockChartAsOf,paperLayer:false,showMovingAverages:layers.ma,showVolume:layers.volume,syncContext:{market:'stocks',group:stockChartEventInstrumentId()}});
    const status=canvas.parentElement.querySelector('.mm-trading-status');if(status){let controls=status.querySelector('[data-secondary-layers]');if(!controls){controls=document.createElement('span');controls.dataset.secondaryLayers='';controls.innerHTML='<label><input type="checkbox" data-secondary-layer="ma"> 均线</label> <label><input type="checkbox" data-secondary-layer="volume"> 成交量</label>';status.append(controls);}controls.hidden=!bars?.length;controls.querySelectorAll('input').forEach(input=>input.checked=layers[input.dataset.secondaryLayer]);controls.onchange=event=>{const field=event.target.dataset.secondaryLayer;if(!['ma','volume'].includes(field))return;layers[field]=event.target.checked;try{localStorage.setItem(key,JSON.stringify(layers));}catch{}drawStockChartCompanion(canvas,bars);};}
    return;
  }
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const width = Math.max(280, canvas.clientWidth || 640), height = Math.max(180, canvas.clientHeight || 260);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
  const padL = 55, padR = 12, padT = 16, padB = 24, plotH = height - padT - padB;
  const secondary = getComputedStyle(document.documentElement).getPropertyValue('--text-secondary') || '#94a3b8';
  const border = getComputedStyle(document.documentElement).getPropertyValue('--border') || '#334155';
  if (!bars?.length) {
    ctx.fillStyle = secondary; ctx.font = '12px system-ui'; ctx.textAlign = 'center'; ctx.fillText('暂无可用对照K线数据', width / 2, height / 2); return;
  }
  const low = Math.min(...bars.map(bar => Number(bar.low))), high = Math.max(...bars.map(bar => Number(bar.high)));
  const range = high - low || 1, xStep = (width - padL - padR) / bars.length;
  const y = value => padT + (high - value) / range * plotH;
  const exchangeDate = new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  for (let tick = 0; tick <= 4; tick += 1) {
    const price = low + range * tick / 4, yPos = y(price);
    ctx.strokeStyle = border; ctx.beginPath(); ctx.moveTo(padL, yPos); ctx.lineTo(width - padR, yPos); ctx.stroke();
    ctx.fillStyle = secondary; ctx.font = '10px system-ui'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(price >= 1000 ? price.toFixed(0) : price.toFixed(2), padL - 5, yPos);
  }
  const focusBar = Number.isInteger(stockChartFocusIndex) ? stockChartKlines[stockChartFocusIndex] : null;
  const focusTime = focusBar ? Number(focusBar.time) : null;
  const focusDate = focusTime == null ? null : exchangeDate.format(new Date(focusTime));
  const visible = bars;
  visible.forEach((bar, index) => {
    const x = padL + index * xStep + xStep / 2, up = Number(bar.close) >= Number(bar.open), color = up ? '#22c55e' : '#ef4444';
    const barDate = exchangeDate.format(new Date(Number(bar.time)));
    if (focusDate && barDate === focusDate) {
      ctx.fillStyle = 'rgba(245,158,11,.10)'; ctx.fillRect(Math.max(padL, x - xStep / 2), padT, xStep, plotH);
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y(Number(bar.high))); ctx.lineTo(x, y(Number(bar.low))); ctx.stroke();
    const bodyTop = Math.min(y(Number(bar.open)), y(Number(bar.close))), bodyHeight = Math.max(1.2, Math.abs(y(Number(bar.open)) - y(Number(bar.close))));
    ctx.fillStyle = color; ctx.fillRect(x - Math.max(1, Math.min(7, xStep * .3)), bodyTop, Math.max(2, Math.min(14, xStep * .6)), bodyHeight);
  });
  const step = Math.max(1, Math.ceil(visible.length / 5));
  ctx.fillStyle = secondary; ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  visible.forEach((bar, index) => { if (index % step === 0 || index === visible.length - 1) ctx.fillText(new Date(bar.time).toLocaleDateString('zh-CN', { timeZone: stockChartExchangeTimezone, month: 'numeric', day: 'numeric' }), padL + index * xStep + xStep / 2, height - padB + 5); });
}
function renderStockChartCompanion() {
  if (!stockChartCompanionOpen) return;
  const canvas = document.getElementById('stock-kline-companion');
  if (canvas) drawStockChartCompanion(canvas, stockChartCompanionBars);
}
function bindStockChartCompanionSelection() {
  const canvas = document.getElementById('stock-kline-companion');
  if (!canvas || canvas.dataset.selectionBound === 'true') return;
  canvas.dataset.selectionBound = 'true';
  canvas.addEventListener('click', event => {
    if (!stockChartCompanionBars.length || !stockChartKlines.length) return;
    const rect = canvas.getBoundingClientRect();
    const plotWidth = Math.max(1, rect.width - 67);
    const ratio = Math.max(0, Math.min(0.999999, (event.clientX - rect.left - 55) / plotWidth));
    const visible = stockChartReplayIndex >= 0 ? Math.min(stockChartKlines.length, stockChartReplayIndex + 1) : stockChartKlines.length;
    const index = Math.min(stockChartCompanionBars.length - 1, Math.floor(ratio * stockChartCompanionBars.length));
    const selected=window.MoneyTradingChart?.pickCandle?.(canvas,event.clientX);
    if(window.MoneyTradingChart?.pickCandle&&!selected)return;
    const focusTime = Number(selected?.time ?? stockChartCompanionBars[index]?.time);
    if (!Number.isFinite(focusTime)) return;
    let nearest = 0, nearestDelta = Infinity;
    for (let primaryIndex = 0; primaryIndex < visible; primaryIndex += 1) {
      const delta = Math.abs(Number(stockChartKlines[primaryIndex].time) - focusTime);
      if (delta < nearestDelta) { nearest = primaryIndex; nearestDelta = delta; }
    }
    stockChartFocusIndex = nearest;
    updateStockKlineFocusControl();
    redrawStockKlineSelection();
  });
}
async function loadStockChartCompanion() {
  if (!stockChartCompanionOpen) return;
  const canvas = document.getElementById('stock-kline-companion');
  const status = document.querySelector('[data-stock-chart-companion-status]');
  if (!canvas) return;
  bindStockChartCompanionSelection();
  const revision = ++stockChartCompanionRequestRevision;
  stockChartCompanionController?.abort();const controller=new AbortController();stockChartCompanionController=controller;
  const benchmark = stockChartCompanionMode === 'benchmark';
  const symbol = benchmark ? 'usSPY' : currentStockSymbol;
  const apiSymbol = benchmark ? 'SPY' : currentStockApiSymbol;
  const key = `${stockChartCompanionMode}:${symbol}:${apiSymbol}:${stockChartCompanionPeriod}:${stockChartAsOf}`;
  if (key === stockChartCompanionKey && stockChartCompanionBars.length) { renderStockChartCompanion(); return; }
  stockChartCompanionKey = key;
  stockChartCompanionBars = [];
  if (status) status.textContent = '正在请求数据源…';
  renderStockChartCompanion();
  try {
    const query = new URLSearchParams({ symbol, period: stockChartCompanionPeriod, interval: stockChartCompanionPeriod });
    if (apiSymbol) query.set('api', apiSymbol);
    if (stockChartAsOf) query.set('asOf', stockChartAsOf);
    const response = await fetch(`/api/stock/kline?${query.toString()}`, { cache: 'no-store',signal:controller.signal });
    const payload = await response.json();
    if (revision !== stockChartCompanionRequestRevision || controller.signal.aborted) return;
    if (!response.ok || !payload.success || !Array.isArray(payload.data) || !payload.data.length) throw new Error(payload.reason || '来源没有返回可用K线');
    stockChartCompanionBars = payload.data;
    canvas.moneySourceMetadata={connection:'snapshot',sourceTime:payload.sourceTime?Date.parse(payload.sourceTime):null,fetchedAt:payload.updatedAt||null,retrievedAt:Date.now(),reason:payload.reason||'',dataStatus:payload.dataStatus||'unknown',source:payload.source||'来源未知'};
    if (status) status.textContent = `${benchmark ? 'SPY基准' : safeNewsText(currentStockSymbol)} · ${stockChartCompanionPeriod} · ${payload.source || '来源未知'} · ${payload.data.length}根 · ${payload.dataStatus || '状态未知'}`;
    renderStockChartCompanion();
  } catch (error) {
    if (revision !== stockChartCompanionRequestRevision || controller.signal.aborted || error.name==='AbortError') return;
    stockChartCompanionBars = [];
    if (status) status.textContent = `来源不可用：${error?.message || '请求失败'}`;
    renderStockChartCompanion();
  }
}
syncStockChartCompanionControls();
bindStockChartCompanionSelection();
if (stockChartCompanionOpen) loadStockChartCompanion();
function stockKlineVisibleCount() {
  return stockChartReplayIndex >= 0 ? Math.min(stockChartKlines.length, stockChartReplayIndex + 1) : stockChartKlines.length;
}
function moveStockKlineSelection(offset) {
  const visibleCount = stockKlineVisibleCount();
  if (!visibleCount) return null;
  const delta = Math.trunc(Number(offset) || 0);
  const current = Number.isInteger(stockChartFocusIndex) && stockChartFocusIndex < visibleCount
    ? stockChartFocusIndex
    : delta < 0 ? visibleCount - 1 : 0;
  stockChartFocusIndex = Math.max(0, Math.min(visibleCount - 1, current + delta));
  updateStockKlineFocusControl();
  redrawStockKlineSelection();
  return stockChartFocusIndex;
}
function focusStockKlineDate(value) {
  const dateText = String(value || '').trim();
  if (stockChartIntradayDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return null;
    stockChartIntradayDate = dateText;
    stockChartIntradaySession = null;
    updateStockKlineFocusControl();
    loadStockKline();
    return dateText;
  }
  const visibleCount = stockKlineVisibleCount();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || !visibleCount) return null;
  const exchangeDate = timestamp => {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp)); }
    catch { return new Date(timestamp).toISOString().slice(0, 10); }
  };
  const index = stockChartKlines.slice(0, visibleCount).findIndex(bar => {
    const timestamp = new Date(bar?.time).getTime();
    return Number.isFinite(timestamp) && exchangeDate(timestamp) === dateText;
  });
  if (index < 0) {
    const info = document.getElementById('stock-chart-candle-selection');
    if (info) info.textContent = `未找到 ${dateText} 的K线，请检查当前周期或数据范围`;
    return null;
  }
  stockChartFocusIndex = index;
  updateStockKlineFocusControl();
  redrawStockKlineSelection();
  return index;
}
function handleStockKlineKeydown(event) {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    moveStockKlineSelection(event.key === 'ArrowLeft' ? -1 : 1);
  } else if (event.key === 'Enter' && Number.isInteger(stockChartFocusIndex)) {
    event.preventDefault();
    toggleStockKlineFocus();
  }
}
function toggleStockKlineFocus() {
  if (!Number.isInteger(stockChartFocusIndex) || !stockChartKlines[stockChartFocusIndex]) return false;
  stockChartFocusEnabled = !stockChartFocusEnabled;
  updateStockKlineFocusControl();
  redrawStockKlineSelection();
  return stockChartFocusEnabled;
}
function toggleStockKlineDrilldown() {
  if (stockChartIntradayDate) return exitStockIntraday();
  if (currentStockKlinePeriod === '1d' && Number.isInteger(stockChartFocusIndex)) return enterStockIntraday();
  return toggleStockKlineFocus();
}
function enterStockIntraday(date) {
  const bar = Number.isInteger(stockChartFocusIndex) ? stockChartKlines[stockChartFocusIndex] : null;
  if (!date && (!bar || currentStockKlinePeriod !== '1d')) return false;
  if (stockChartAsOf) {
    setStockKlineStatus('历史时点数据未提供该日期的日内分区；为避免混入事后数据，已阻止回退到实时日内行情');
    return false;
  }
  const selectedDate = String(date || new Intl.DateTimeFormat('en-CA', { timeZone: stockChartExchangeTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(bar.time)));
  if (!stockChartDailyContext) stockChartDailyContext = { period: currentStockKlinePeriod, asOf: stockChartAsOf, date: selectedDate };
  stockChartIntradayDate = selectedDate;
  stockChartIntradayPeriod = '5m';
  currentStockKlinePeriod = stockChartIntradayPeriod;
  stockChartIntradaySession = null;
  stockChartFocusIndex = null;
  stockChartFocusEnabled = false;
  document.querySelectorAll('.stock-kline-period').forEach(btn => btn.classList.toggle('active', btn.dataset.klinePeriod === currentStockKlinePeriod));
  updateStockKlineFocusControl();
  loadStockKline();
  return true;
}
async function exitStockIntraday() {
  if (!stockChartIntradayDate) return false;
  const selectedDate = stockChartIntradayDate;
  const restore = stockChartDailyContext || { period: '1d', asOf: '' };
  const selectedSymbol = currentStockSymbol;
  stockChartIntradayDate = '';
  stockChartIntradaySession = null;
  stockChartDailyContext = null;
  currentStockKlinePeriod = restore.period || '1d';
  stockChartAsOf = restore.asOf || '';
  document.querySelectorAll('.stock-kline-period').forEach(btn => btn.classList.toggle('active', btn.dataset.klinePeriod === currentStockKlinePeriod));
  updateStockKlineFocusControl();
  await loadStockKline();
  if (currentStockSymbol !== selectedSymbol || currentStockKlinePeriod !== (restore.period || '1d') || stockChartIntradayDate) return false;
  return focusStockKlineDate(selectedDate) != null;
}
function setStockIntradayPeriod(period) {
  const value = String(period || '').toLowerCase();
  if (!stockChartIntradayDate || !['1m', '5m', '15m'].includes(value)) return false;
  stockChartIntradayPeriod = value;
  currentStockKlinePeriod = value;
  document.querySelectorAll('.stock-kline-period').forEach(btn => btn.classList.toggle('active', btn.dataset.klinePeriod === value));
  updateStockKlineFocusControl();
  loadStockKline();
  return true;
}
function moveStockIntradayDate(direction) {
  const date = Number(direction) < 0 ? stockChartIntradaySession?.previousDate : stockChartIntradaySession?.nextDate;
  if (!date) return false;
  stockChartIntradayDate = date;
  stockChartIntradaySession = null;
  updateStockKlineFocusControl();
  loadStockKline();
  return true;
}
function clearStockKlineFocus() {
  stockChartFocusIndex = null;
  stockChartFocusEnabled = false;
  stockChartRenderedStartIndex = 0;
  updateStockKlineFocusControl();
  redrawStockKlineSelection();
}
function bindStockKlineSelection() {
  const canvas = document.getElementById('stock-kline');
  if (!canvas || canvas.dataset.candleSelectionBound === 'true') return;
  canvas.dataset.candleSelectionBound = 'true';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '股票日K线图，点击某根K线可选择并放大');
  canvas.tabIndex = 0;
  canvas.addEventListener('click', selectStockKlineCandle);
  canvas.addEventListener('keydown', handleStockKlineKeydown);
}
function setStockKlinePeriod(period) {
  const nextPeriod = String(period || '1d').toLowerCase();
  if (stockChartIntradayDate && ['1m', '5m', '15m'].includes(nextPeriod)) return setStockIntradayPeriod(nextPeriod);
  if (stockChartIntradayDate) { stockChartIntradayDate = ''; stockChartIntradaySession = null; stockChartDailyContext = null; }
  if (nextPeriod !== currentStockKlinePeriod) window.MoneyStockKlinePrefetch?.invalidate();
  if (nextPeriod !== currentStockKlinePeriod) stockChartAdjustment = 'source';
  currentStockKlinePeriod = nextPeriod;
  clearStockKlineFocus();
  document.querySelectorAll('.stock-kline-period').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.klinePeriod === currentStockKlinePeriod);
  });
  loadStockKline();
}
function stockKlineAsOfStorageKey() {
  return `moneymoney:kline-as-of:${currentStockSymbol || 'default'}`;
}
function syncStockKlineAsOfControl() {
  const input = document.querySelector('[data-chart-as-of]');
  if (input) input.value = stockChartAsOf ? stockChartAsOf.slice(0, 10) : '';
  const clear = document.querySelector('[data-chart-as-of-clear]');
  if (clear) clear.disabled = !stockChartAsOf;
}
function applyStockKlineAsOf(value) {
  const next = String(value || '').trim();
  stockChartAsOf = next ? (next.length === 10 ? `${next}T23:59:59.999Z` : next) : '';
  stockChartAsOfRevision++;
  try { localStorage.setItem(stockKlineAsOfStorageKey(), stockChartAsOf); } catch (e) {}
  syncStockKlineAsOfControl();
  loadStockKline();
}
function clearStockKlineAsOf() {
  stockChartAsOf = '';
  stockChartAsOfRevision++;
  try { localStorage.removeItem(stockKlineAsOfStorageKey()); } catch (e) {}
  syncStockKlineAsOfControl();
  loadStockKline();
}
function setStockKlineStatus(message) {
  const status = document.querySelector('#stock-chart-data-status [data-kline-status]') || document.getElementById('stock-chart-data-status');
  if (status) status.textContent = String(message || '');
}
function setStockKlineViewState(state, reason = '') {
  const card = document.getElementById('stock-chart-card');
  if (card) card.dataset.klineState = state;
  const canvas = document.getElementById('stock-kline');
  const ready = state === 'ready';
  if (canvas) { canvas.hidden = !ready; canvas.style.display = ready ? 'block' : 'none'; }
  const empty = document.getElementById('stock-chart-empty');
  if (empty) {
    empty.hidden = ready;
    const message = empty.querySelector('[data-kline-empty-reason]');
    if (message) message.textContent = reason;
    const retry = empty.querySelector('[data-kline-retry]');
    if (retry) retry.disabled = state === 'loading';
    const exit = empty.querySelector('[data-kline-exit-asof]');
    if (exit) exit.hidden = !stockChartAsOf;
  }
  document.querySelectorAll('#stock-chart-overlays input, #stock-chart-card [data-chart-replay]').forEach(control => { control.disabled = !ready; });
  for (const id of ['stock-chart-patterns', 'stock-chart-pattern-list', 'stock-chart-signals', 'stock-chart-structure-list', 'stock-chart-ma-values']) {
    const element = document.getElementById(id);
    if (element) { element.hidden = !ready; if (!ready) element.innerHTML = ''; }
  }
  if (!ready) {
    window.MoneyTradingChart?.clear(document.getElementById('stock-kline'));
    stockChartKlines = [];
    document.getElementById('stock-chart-event-markers')?.replaceChildren();
    stockChartIntradaySession = null;
    stockChartReplayIndex = -1;
    stockChartFocusIndex = null;
    stockChartFocusEnabled = false;
    updateStockKlineFocusControl();
    renderChartPatternMarkers('stock-chart-patterns', [], () => null);
    renderChartSignalMarkers('stock-chart-signal-markers', [], () => null);
    renderChartPatternList('stock-chart-pattern-list', [], '');
    renderChartSignalList('stock-chart-signals', [], '');
    renderChartStructureList('stock-chart-structure-list', [], null, '');
    renderMovingAverageValues('stock-chart-ma-values', [], [5, 10, 20]);
    const replay = document.getElementById('stock-chart-replay-status');
    if (replay) replay.textContent = state === 'loading' ? '加载中' : '暂无K线';
  }
}
function stockKlineRequestKey(symbol, apiSymbol) {
  const requestedSymbol = String(symbol || currentStockSymbol || '');
  const changedSymbol = Boolean(requestedSymbol && requestedSymbol !== currentStockSymbol);
  let asOf = changedSymbol ? '' : stockChartAsOf;
  if (changedSymbol) {
    try { asOf = localStorage.getItem(`moneymoney:kline-as-of:${requestedSymbol}`) || ''; } catch {}
  }
  const intradayDate = changedSymbol ? '' : stockChartIntradayDate;
  const adjustment = changedSymbol || asOf || intradayDate ? 'source' : stockChartAdjustment;
  const effectiveApiSymbol = apiSymbol !== undefined ? apiSymbol || '' : changedSymbol ? '' : currentStockApiSymbol;
  return JSON.stringify({ symbol: requestedSymbol, apiSymbol: effectiveApiSymbol, period: currentStockKlinePeriod, asOf, intradayDate, intradayPeriod: intradayDate ? stockChartIntradayPeriod : '', adjustment });
}
function stockKlineUrl(symbol, period, apiSymbol, state = {}) {
  const asOf = String(state.asOf || '');
  const intradayDate = String(state.intradayDate || '');
  const adjustment = asOf || intradayDate ? 'source' : String(state.adjustment || 'source');
  const query = new URLSearchParams({
    symbol: String(symbol || ''),
    period: String(period || ''),
    interval: String(period || ''),
    adjustment,
  });
  if (asOf) query.set('asOf', asOf);
  if (intradayDate) {
    query.set('date', intradayDate);
    query.set('intradayPeriod', String(state.intradayPeriod || '5m'));
  }
  if (!asOf && !intradayDate && adjustment === 'source' && ['1m', '5m', '15m', '1h', '1d'].includes(String(period || ''))) query.set('chartWindow', '1');
  if (apiSymbol) query.set('api', String(apiSymbol));
  return `/api/stock/kline?${query.toString()}`;
}
function bindStockKlineWorkspaceLifecycle() {
  if (window.__mmStockKlineWorkspaceLifecycleBound) return;
  window.__mmStockKlineWorkspaceLifecycleBound = true;
  const setSuspended = active => {
    if (Boolean(window.mmStockKlineSuspended) === !active) return;
    window.mmStockKlineSuspended = !active;
    if (active) {
      window.requestAnimationFrame(() => {
        if (window.mmStockKlineSuspended) return;
        const canvas = document.getElementById('stock-kline');
        if (!canvas || canvas.closest('[hidden]')) return;
        if (canvas.closest('#stock-chart-card')?.dataset.klineState === 'ready') drawStockKline(canvas, stockChartKlines);
        void loadStockChartEventRail();
      });
      return;
    }
    stockKlineController?.abort();
    window.MoneyLiveKline?.stop();
    const eventRail = window.mmStockChartEventRailState;
    eventRail?.controller?.abort();
    window.mmStockChartEventRailState = null;
    window.mmStockChartEventKey = '';
    window.mmStockChartEvents = [];
    for (const id of ['stock-chart-patterns', 'stock-chart-pattern-list', 'stock-chart-signals',
      'stock-chart-signal-markers', 'stock-chart-structure-list', 'stock-chart-event-markers',
      'stock-chart-event-rail', 'stock-chart-ma-values']) {
      const host = document.getElementById(id);
      if (!host) continue;
      delete host.mmExpandedSignalCluster;
      if (id === 'stock-chart-signals') renderChartSignalList.views?.delete(host);
      host.replaceChildren();
    }
  };
  window.addEventListener('mm-workspace-context', event => {
    const context = event.detail || {};
    const active = context.market === 'stocks' && ['stock-quotes', 'radar'].includes(context.workspace);
    setSuspended(active);
    const selected = String(context.instrument || '').replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase();
    const current = String(currentStockSymbol || '').replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase();
    if (active && selected === current) return;
    stockKlineContextRevision++;
    stockKlineRequestRevision++;
    stockKlineController?.abort();
    window.MoneyLiveKline?.stop();
    if (!active) window.MoneyStockKlinePrefetch?.invalidate();
  });
  window.addEventListener('mm-tab-context', event => {
    const active = event.detail?.tab === 'stocks' && event.detail.market === 'stocks'
      && ['stock-quotes', 'radar'].includes(activeWorkspaceId);
    setSuspended(active);
  });
}
bindStockKlineWorkspaceLifecycle();
function runStockKlineSingleFlight(key, operation) {
  const existing = stockKlineInFlightRequests.get(key);
  if (existing) return existing;
  const request = Promise.resolve().then(operation);
  stockKlineInFlightRequests.set(key, request);
  const clear = () => { if (stockKlineInFlightRequests.get(key) === request) stockKlineInFlightRequests.delete(key); };
  request.then(clear, clear);
  return request;
}
function loadStockKline(symbol, name, apiSymbol, options = {}) {
  if (options.live === true || options.signal) return performStockKlineLoad(symbol, name, apiSymbol, options);
  const key = stockKlineRequestKey(symbol, apiSymbol);
  return runStockKlineSingleFlight(key, () => performStockKlineLoad(symbol, name, apiSymbol, options));
}
async function performStockKlineLoad(symbol, name, apiSymbol, options = {}) {
  if (window.mmStockKlineSuspended) return;
  const live = options.live === true;
  if (live && (stockChartAsOf || stockChartIntradayDate || stockChartReplayIndex < stockChartKlines.length - 1 || window.stockMoneyKLine?.timer)) return;
  if (!live) {
    stockKlineContextRevision++; window.MoneyLiveKline?.stop();
    if (stockChartOverlayConfig.supportResistance) updateStockSupportResistanceStatus('K线上下文更新中，等待当前K线计算 Pivot');
  }
  const requestRevision = ++stockKlineRequestRevision;
  if (stockKlineController) stockKlineController.abort();
  const controller = new AbortController();
  const cancelRead = () => controller.abort();
  if (options.signal?.aborted) return;
  stockKlineController = controller;
  bindStockKlineSelection();
  if (!window.stockMoneyKLine) {
      const canvas = document.getElementById('stock-kline');
      // The initial dashboard bootstrap runs before the late chart runtime
      // script is evaluated. Read the constructor from window so that the
      // first async load can safely use the canvas fallback instead of
      // throwing a temporal-dead-zone ReferenceError.
      const KlineRuntime = window.MoneyKLine;
      if (canvas && typeof KlineRuntime === 'function') window.stockMoneyKLine = new KlineRuntime(canvas);
  }

  if (symbol && symbol !== currentStockSymbol) {
    stockChartIntradayDate = '';
    stockChartIntradaySession = null;
    stockChartDailyContext = null;
    stockChartCompanionKey = '';
    currentStockApiSymbol = '';
    stockChartAdjustment = 'source';
    stockChartAsOf = '';
    stockChartAsOfRevision++;
    try { stockChartAsOf = localStorage.getItem(`moneymoney:kline-as-of:${symbol}`) || ''; } catch (e) {}
  }
  if (symbol) currentStockSymbol = symbol;
  if (name) currentStockName = name;
  if (apiSymbol !== undefined) currentStockApiSymbol = apiSymbol || '';
  if (!live) void loadStockChartEventRail();
  const requestedAdjustment = stockChartAsOf || stockChartIntradayDate ? 'source' : stockChartAdjustment;
  syncStockKlineAsOfControl();
  if (!live) {
    stockChartFocusIndex = null;
    stockChartFocusEnabled = false;
    stockChartRenderedStartIndex = 0;
  }
  updateStockKlineFocusControl();
  const canvas = document.getElementById('stock-kline');
  const title = document.getElementById('stock-chart-title');
  if (title) title.textContent = currentStockName + ' · ' + currentStockSymbol;
  if (!canvas) return;
  const retryRead = () => {
    if (!controller.signal.aborted && requestRevision === stockKlineRequestRevision && !window.mmStockKlineSuspended)
      return loadStockKline();
  };
  let readSettled = false;
  options.signal?.addEventListener('abort', cancelRead, { once: true });
  try {
    if (!live) canvas.style.visibility = 'hidden';
    const chartCard = document.getElementById('stock-chart-card');
    chartCard?.setAttribute('aria-busy', 'true');
    if (!live) {
      setStockKlineStatus(`正在加载 ${stockChartIntradayDate ? `${stockChartIntradayDate} ${currentStockKlinePeriod}` : currentStockKlinePeriod}；旧周期图形暂时隐藏…`);
      setStockKlineViewState('loading', `正在加载 ${currentStockName} · ${currentStockKlinePeriod}${stockChartAsOf ? ' · 历史时点' : ''}…`);
    }
    const url = stockKlineUrl(currentStockSymbol, currentStockKlinePeriod, currentStockApiSymbol, {
      asOf: stockChartAsOf,
      intradayDate: stockChartIntradayDate,
      intradayPeriod: stockChartIntradayPeriod,
      adjustment: requestedAdjustment,
    });
    const prefetched = !live ? window.MoneyStockKlinePrefetch?.take(url) : null;
    if (prefetched) controller.signal.addEventListener('abort', prefetched.abort, { once: true });
    markMmPerformanceStage('stock-kline-request-start');
    const requestStartedAt=performance.now();
    const outcome = prefetched
      ? await prefetched.promise
      : await fetch(url, { signal: controller.signal }).then(async response => {
        const headersAt=performance.now();
        let body;
        try { body=await response.json(); }
        catch (error) { return {ok:false,status:response.status,retryAfter:response.headers.get('retry-after'),body:null,error}; }
        return {ok:response.ok,status:response.status,retryAfter:response.headers.get('retry-after'),body,requestTiming:{prefetched:false,waitMs:headersAt-requestStartedAt,decodeMs:performance.now()-headersAt,requestId:response.headers.get('x-request-id')}};
      });
    const requestTiming=outcome.requestTiming||{prefetched:Boolean(prefetched),waitMs:performance.now()-requestStartedAt,decodeMs:null,requestId:null};
    if (requestRevision !== stockKlineRequestRevision || controller.signal.aborted) return;
    readSettled = true;
    if (!live && !stockChartAsOf && !stockChartIntradayDate)
      window.MoneyReadRecovery?.observe('stocks', stockKlineRequestKey(), outcome.ok && outcome.body?.success, retryRead, outcome.status, outcome.retryAfter, !outcome.body?.data?.length);
    if (outcome.error) throw outcome.error;
    if (!outcome.ok && outcome.body?.success) throw new Error('股票K线来源返回异常 HTTP 状态');
    const d = outcome.body;
    if (!d || typeof d !== 'object') throw new Error('股票K线来源返回无效响应');
    markMmPerformanceStage('stock-kline-response-parsed');
    if (requestRevision !== stockKlineRequestRevision || controller.signal.aborted) return;
    if (prefetched && d.success) {
      const normalizeInstrument = value => String(value || '').replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase();
      if (d.market !== 'stocks' || normalizeInstrument(d.instrument) !== normalizeInstrument(currentStockSymbol)
        || String(d.timeframe || '').toLowerCase() !== String(currentStockKlinePeriod).toLowerCase()) {
        throw new Error('预取的股票K线标的或周期不匹配，已拒绝显示');
      }
    }
    if (live && (controller.signal.aborted || stockChartAsOf || stockChartIntradayDate || stockChartReplayIndex < stockChartKlines.length - 1 || window.stockMoneyKLine?.timer)) return;
    if (!live) loadUnifiedStockData(currentStockSymbol, d);
    if (!d.success || !d.data || !d.data.length) {
      if (live) { window.MoneyLiveKline?.note('stocks', '刷新失败：' + (d.reason || d.error || '暂无数据') + ' · 保留最后快照'); return; }
      currentStockKlineReason = d.reason || d.error || '暂无数据';
      setStockKlineStatus(currentStockKlineReason);
      if (stockChartOverlayConfig.supportResistance) updateStockSupportResistanceStatus('当前K线不可用，无法计算支撑/阻力');
      setStockKlineViewState(d.dataStatus === 'failed' ? 'failed' : 'empty', currentStockKlineReason);
      window.MoneyTradingChart?.showSourceState?.(canvas,{identity:currentStockSymbol+'|'+currentStockKlinePeriod,source:d.source,sourceTime:d.sourceTime||null,fetchedAt:d.updatedAt||null,retrievedAt:Date.now(),dataStatus:d.success?'empty':'failed',reason:currentStockKlineReason,retry:signal=>loadStockKline(undefined,undefined,undefined,{signal})});
      const context = canvas.getContext('2d');
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      stockChartKlines = [];
      stockChartIntradaySession = null;
      stockChartReplayIndex = -1;
      stockChartFocusIndex = null;
      stockChartFocusEnabled = false;
      updateStockKlineFocusControl();
      renderChartPatternMarkers('stock-chart-patterns', [], () => null);
      renderChartSignalMarkers('stock-chart-signal-markers', [], () => null);
      document.getElementById('stock-chart-event-markers')?.replaceChildren();
      renderChartPatternList('stock-chart-pattern-list', [], currentStockKlineReason);
      renderChartSignalList('stock-chart-signals', [], '');
      return;
    }
    currentStockKlineReason = '';
    const freshness = window.MoneyChartAnalysis?.chartDataStatusLabel?.(d) || '数据状态未知';
    stockChartExchangeTimezone = d.timezone || stockChartExchangeTimezone;
    document.getElementById('stock-kline').moneySourceMetadata={connection:'snapshot',exchangeTimeZone:d.timezone||null,sourceTime:d.sourceTime?Date.parse(d.sourceTime):null,fetchedAt:d.updatedAt||null,reason:d.reason||'',retrievedAt:Date.now(),dataStatus:d.dataStatus||'unknown',source:d.source||'股票行情来源',adjustment:d.adjustment||{actual:'unknown',conversionEnabled:false,reason:'来源未声明复权口径，转换不可用'},coverage:d.coverage,providerTelemetry:d.providerTelemetry||null,requestTiming};
    stockChartIntradaySession = d.session || null;
    const latestBarTime = stockChartKlinesTime(d.data[d.data.length - 1]);
    const actualCoverage = d.session?.dataWindow ? ` · 来源覆盖 ${d.session.dataWindow.firstBarLocalTime}–${d.session.dataWindow.lastBarLocalTime}（${d.session.dataWindow.bars}根；不代表完整交易时段）` : '';
    const providerTelemetry = d.providerTelemetry || {};
    const providerTiming = providerTelemetry.providerLatencyMs != null && Number.isFinite(Number(providerTelemetry.providerLatencyMs))
      ? ` · ${providerTelemetry.cacheMode === 'cache' || providerTelemetry.cacheMode === 'stale' ? '上次源站耗时' : providerTelemetry.cacheMode === 'coalesced' ? '共享源站耗时' : providerTelemetry.cacheMode === 'local-history' ? '本地查询耗时' : providerTelemetry.cacheMode === 'error' || providerTelemetry.cacheMode === 'expired' ? '最近源站尝试耗时' : '源站耗时'} ${Number(providerTelemetry.providerLatencyMs).toFixed(0)}ms · ${providerTelemetry.cacheMode || '请求状态未知'}` : '';
    setStockKlineStatus(`${freshness}${stockChartIntradayDate ? ` · ${stockChartIntradayDate} · ${currentStockKlinePeriod} · ${stockChartExchangeTimezone}` : ''}${actualCoverage} · K线时间 ${latestBarTime || '来源未提供'} · ${d.source || '股票行情'} · 抓取 ${d.updatedAt ? formatChartTime(d.updatedAt) : '时间未知'}${providerTiming}${d.reason ? ` · ${d.reason}` : ''}`);
    const focusedTime = stockChartFocusIndex == null ? null : stockChartKlines[stockChartFocusIndex]?.time;
    stockChartKlines = live && window.MoneyTradingChart?.mergeHistory ? window.MoneyTradingChart.mergeHistory(stockChartKlines,d.data) : d.data;
    if (live && focusedTime != null) { const index = stockChartKlines.findIndex(bar => bar.time === focusedTime); stockChartFocusIndex = index < 0 ? null : index; if (index < 0) stockChartFocusEnabled = false; }
    stockChartReplayIndex = stockChartKlines.length - 1;
    setStockKlineViewState('ready');
    if (!live) loadStockChartOverlayConfig();
    if (window.stockMoneyKLine?.update) window.stockMoneyKLine.update(stockChartKlines, { resetReplay: true });
    else drawStockKline(canvas, stockChartKlines);
    if (!live && stockChartCompanionOpen) loadStockChartCompanion();
    if (!live && !document.getElementById('mm-stock-multi-chart')?.hidden) window.MoneyMoneyExperience?.loadMultiChart?.();
    canvas.style.visibility = 'visible';
    markMmPerformanceStage('stock-kline-first-render');
    if (live) window.MoneyLiveKline?.note('stocks', '每 30 秒读取来源快照 · ' + freshness + ' · 不代表交易所实时');
  } catch(e) {
    if (requestRevision !== stockKlineRequestRevision || controller.signal.aborted) return;
    if (!readSettled && !live && !stockChartAsOf && !stockChartIntradayDate)
      window.MoneyReadRecovery?.observe('stocks', stockKlineRequestKey(), false, retryRead);
    if (live) { window.MoneyLiveKline?.note('stocks', '来源不可用 · 保留最后快照（缓存）'); return; }
    currentStockKlineReason = String(e?.message || '').includes('标的或周期不匹配') ? e.message : '股票K线来源不可用，请稍后重试';
    if (stockChartOverlayConfig.supportResistance) updateStockSupportResistanceStatus('K线来源不可用，暂不能计算支撑/阻力');
    setStockKlineStatus(currentStockKlineReason);
    setStockKlineViewState('failed', currentStockKlineReason);
    window.MoneyTradingChart?.showSourceState?.(canvas,{identity:currentStockSymbol+'|'+currentStockKlinePeriod,dataStatus:'failed',reason:currentStockKlineReason,retrievedAt:Date.now(),retry:signal=>loadStockKline(undefined,undefined,undefined,{signal})});
  } finally {
    options.signal?.removeEventListener('abort', cancelRead);
    if (requestRevision === stockKlineRequestRevision) document.getElementById('stock-chart-card')?.removeAttribute('aria-busy');
    if (!live) window.MoneyLiveKline?.sync();
  }
}
async function loadEarlierStockKline(signal) {
  const symbol=currentStockSymbol,apiSymbol=currentStockApiSymbol,period=currentStockKlinePeriod,revision=stockKlineContextRevision,before=stockChartKlines[0]?.time;
  if(stockChartAdjustment!=='source')return '当前前复权视图不支持历史分页，避免不同分页使用不同调整基准';
  if(!before||stockChartAsOf||stockChartIntradayDate||window.stockMoneyKLine?.timer||!['1m','5m','15m','1h','1d'].includes(period))return '当前时点、指定日期或聚合周期不支持来源历史分页';
  const query=new URLSearchParams({symbol,period,interval:period,limit:'200',before:String(before)});if(apiSymbol)query.set('api',apiSymbol);
  const response=await fetch('/api/stock/kline?'+query,{signal}),body=await response.json();
  if(signal.aborted||revision!==stockKlineContextRevision||symbol!==currentStockSymbol||apiSymbol!==currentStockApiSymbol||period!==currentStockKlinePeriod||stockChartAsOf||stockChartIntradayDate||document.getElementById('market-workspace-shell')?.dataset.marketScope!=='stocks')return;
  if(!response.ok||!body.success||body.market!=='stocks'||String(body.instrument).toUpperCase()!==(apiSymbol||symbol).toUpperCase()||body.timeframe!==period)throw Error(body.reason||body.error||'来源历史身份或周期不一致');
  const count=stockChartKlines.length;stockChartKlines=window.MoneyTradingChart.mergeHistory(stockChartKlines,body.data,before);stockChartReplayIndex=stockChartKlines.length-1;
  if(window.stockMoneyKLine?.update)window.stockMoneyKLine.update(stockChartKlines,{resetReplay:true});else drawStockKline(document.getElementById('stock-kline'),stockChartKlines);
  return stockChartKlines.length>count?'已加载更早记录 · '+body.source+' · 缺口不补值':'来源在请求区间没有更早有效记录；保留当前图表（最多2000根）';
}
function stockChartKlinesTime(bar) {
  const value = Number(bar?.time);
  if (!Number.isFinite(value)) return '';
  return formatStockKlineTime(value);
}
function drawStockKline(canvas, klines) {
  if (document.hidden || window.mmStockKlineSuspended) return;
  if (!canvas || !window.MoneyChartAnalysis) return;
  const fullKlines = Array.isArray(klines) ? klines : [];
  const visibleCount = stockChartReplayIndex >= 0 ? Math.min(fullKlines.length, stockChartReplayIndex + 1) : fullKlines.length;
  const replayKlines = fullKlines.slice(0, visibleCount);
  const selectedIndex = Number.isInteger(stockChartFocusIndex) && stockChartFocusIndex < replayKlines.length ? stockChartFocusIndex : null;
  const tradingActive = !stockChartFocusEnabled && !stockChartAsOf && !stockChartIntradayDate && stockChartReplayIndex >= stockChartKlines.length-1 && visibleCount === fullKlines.length && !window.stockMoneyKLine?.timer;
  const pivotData = stockChartOverlayConfig.supportResistance ? updateStockPivotStatus(replayKlines) : null;
  const tradingWindow = tradingActive ? window.MoneyTradingChart?.select(canvas,replayKlines,currentStockSymbol+'|'+currentStockKlinePeriod) : null;
  const focusStart = stockChartFocusEnabled && selectedIndex != null ? getStockKlineFocusStart(replayKlines.length, selectedIndex) : (tradingWindow?.start || 0);
  stockChartRenderedStartIndex = focusStart;
  klines = replayKlines.slice(focusStart, focusStart + (stockChartFocusEnabled && selectedIndex != null ? Math.min(11, replayKlines.length) : tradingWindow?.rows.length || replayKlines.length));
  const selectedVisibleIndex = selectedIndex == null ? -1 : selectedIndex - focusStart;
  if (!klines.length) {
    const replayStatus = document.getElementById('stock-chart-replay-status');
    if (replayStatus) replayStatus.textContent = '暂无K线数据';
    renderChartPatternMarkers('stock-chart-patterns', [], () => null);
    renderChartSignalMarkers('stock-chart-signal-markers', [], () => null);
    renderChartPatternList('stock-chart-pattern-list', [], '当前周期未识别到所选蜡烛形态');
    renderChartStructureList('stock-chart-structure-list', [], null, '当前周期未识别到结构标记');
    renderMovingAverageValues('stock-chart-ma-values', [], [5, 10, 20]);
    renderChartSignalList('stock-chart-signals', [], '当前周期未触发所选策略信号');
    return;
  }
  const visibleSignals = window.MoneyChartAnalysis.mapIndexedItemsToViewport(
    buildStockStrategySignals(replayKlines, tradingActive), focusStart, klines.length,
  );
  const overlays = window.MoneyChartAnalysis.buildChartOverlays({ bars: klines, signals: visibleSignals, config: stockChartOverlayConfig });
  renderMovingAverageValues('stock-chart-ma-values', klines, [5, 10, 20]);
  const replayStatus = document.getElementById('stock-chart-replay-status');
  if (replayStatus) replayStatus.textContent = `${visibleCount}/${fullKlines.length}`;
  // Render at the display's physical pixel density. Without this, the browser
  // stretches the old 640-pixel bitmap and the chart looks soft on Windows.
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const cssWidth = Math.max(280, canvas.clientWidth || 640);
  const cssHeight = document.body?.dataset.chartFullscreen === 'stocks'
    ? Math.max(420, Math.floor((window.innerHeight || 720) - 270))
    : 340;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  const W = cssWidth, H = cssHeight;
  const padL = 58, padR = 88, padT = 28, padB = 30;
  const priceH = (H - padT - padB) * 0.72;
  const volTop = padT + priceH + 16;
  const volH = H - volTop - padB - 4;
  const plotW = W - padL - padR;
  const cw = plotW / klines.length;
  const highs = klines.map(k => k.high), lows = klines.map(k => k.low), volumes = klines.map(k => k.volume || 0);
  const {maxP,minP} = window.MoneyTradingChart?.priceRange(tradingWindow?.state,Math.min(...lows),Math.max(...highs)) || {maxP:Math.max(...highs),minP:Math.min(...lows)};
  const range = maxP - minP || 1;
  const maxV = Math.max(...volumes) || 1;
  const green = '#22c55e', red = '#ef4444';
  const secondary = getComputedStyle(document.documentElement).getPropertyValue('--text-secondary') || '#888';
  const border = getComputedStyle(document.documentElement).getPropertyValue('--border') || '#333';
  const yPrice = value => padT + priceH - ((value - minP) / range) * priceH;
  const xCenter = idx => padL + idx * cw + cw / 2;
  const fmtPrice = value => value >= 1000 ? value.toFixed(0) : value.toFixed(2);
  const movingAverage = period => klines.map((_, i) => {
    if (i < period - 1) return null;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += klines[j].close;
    return sum / period;
  });
  ctx.font = '11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const value = minP + range * i / 4;
    const y = yPrice(value);
    ctx.strokeStyle = border; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = secondary;
    ctx.fillText(fmtPrice(value), padL - 6, y);
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillStyle = secondary;
  window.MoneyTradingChart?.drawTimeAxis(ctx,klines,{W,padL,padR},{interval:currentStockKlinePeriod,exchangeTimeZone:stockChartExchangeTimezone},window.MoneyTradingChart.snapshotView(canvas)||{},H-padB+7);
  klines.forEach((k, idx) => {
    const x = xCenter(idx), isUp = k.close >= k.open, color = isUp ? green : red;
    if (idx === selectedVisibleIndex) {
      ctx.fillStyle = 'rgba(245, 158, 11, .12)';
      ctx.fillRect(Math.max(padL, x - cw / 2), padT, Math.min(cw, W - padR - Math.max(padL, x - cw / 2)), H - padT - padB);
      ctx.strokeStyle = '#f59e0b';
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - padB); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, yPrice(k.high)); ctx.lineTo(x, yPrice(k.low)); ctx.stroke();
    const yo = yPrice(k.open), yc = yPrice(k.close);
    const bodyTop = Math.min(yo, yc), bodyH = Math.max(1.2, Math.abs(yc - yo));
    const bodyW = Math.max(1.2, Math.min(cw * 0.68, 18));
    ctx.fillStyle = color;
    ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyH);
    if (overlays.config.volume) {
      const vh = (k.volume || 0) / maxV * volH;
      ctx.globalAlpha = 0.42; ctx.fillStyle = color;
      ctx.fillRect(x - bodyW / 2, volTop + volH - vh, bodyW, vh);
      ctx.globalAlpha = 1;
    }
  });
  const lineColors = { 5:'#f59e0b', 10:'#8b5cf6', 20:'#38bdf8', boll:'#fb7185' };
  overlays.lines.forEach(line => {
    const values = line.type === 'boll' ? line.values.map(item => item.middle) : line.values;
    ctx.strokeStyle = lineColors[line.period || line.type] || '#94a3b8'; ctx.lineWidth = line.type === 'boll' ? 1 : 1.4; ctx.beginPath();
    let started = false;
    values.forEach((value, idx) => {
      if (value == null) return;
      const x = xCenter(idx), y = yPrice(value);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
    if (line.type === 'boll') ['upper', 'lower'].forEach(bound => {
      ctx.setLineDash([3, 3]); ctx.beginPath(); started = false;
      line.values.forEach((item, idx) => {
        const value = item[bound]; if (value == null) return;
        const x = xCenter(idx), y = yPrice(value);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      ctx.stroke(); ctx.setLineDash([]);
    });
  });
  if (stockChartOverlayConfig.supportResistance && pivotData) {
    const geometry = { W, H, padL, padR, padT, priceH, minP, maxP };
    const lines = window.MoneyTradingChart?.supportResistanceLineLayout(pivotData, geometry) || [];
    window.MoneyTradingChart?.drawSupportResistance(ctx, lines, geometry);
  }
  const plotBottom = padT + priceH;
  const markerBounds = { left: padL + 3, right: W - padR - 3, top: padT + 7, bottom: plotBottom - 7 };
  const clampPlot = (value, low, high) => Math.max(low, Math.min(high, value));
  const chartLabels = [];
  const signalLanes = new Map();
  const stockSignalPositions = new Map();
  const queueChartLabel = (id, label, x, y, color, font = 'bold 9px Inter, system-ui, sans-serif') => {
    if (!label) return;
    ctx.font = font;
    const width = Math.min(Math.max(16, ctx.measureText(label).width + 6), Math.max(16, plotW - 4));
    chartLabels.push({ id, label, x, y, width, color, font });
  };
  ctx.save();
  ctx.beginPath(); ctx.rect(padL, padT, plotW, priceH); ctx.clip();
  overlays.signals.forEach(signal => {
    const bar = klines[signal.index]; if (!bar) return;
    const x = clampPlot(xCenter(signal.index), markerBounds.left, markerBounds.right);
    const key = `${signal.index}:${signal.side}`;
    const lane = signalLanes.get(key) || 0;
    signalLanes.set(key, lane + 1);
    const baseY = signal.side === 'buy' ? yPrice(bar.low) + 14 : yPrice(bar.high) - 14;
    const y = clampPlot(baseY + (signal.side === 'buy' ? -lane : lane) * 9, markerBounds.top, markerBounds.bottom);
    stockSignalPositions.set(signal, { x, y });
  });
  const stockSignalClusters = window.MoneyChartAnalysis?.clusterChartPointsByPixel?.(
    overlays.signals.map(signal => ({ signal, ...(stockSignalPositions.get(signal) || {}) })), { radius: 14 },
  ) || overlays.signals.map(signal => ({ ...(stockSignalPositions.get(signal) || {}), items: [{ signal }] }));
  stockSignalClusters.forEach((cluster, clusterIndex) => {
    const members = cluster.items.map(item => item.signal);
    const side = members.every(signal => signal.side === members[0]?.side) ? members[0]?.side : 'mixed';
    const color = side === 'buy' ? '#22c55e' : side === 'sell' ? '#ef4444' : '#f59e0b';
    ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
    if (members.length > 1) {
      ctx.arc(cluster.x, cluster.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b1020'; ctx.font = 'bold 9px Inter, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(members.length), cluster.x, cluster.y);
    } else {
      const signal = members[0];
      if (signal.side === 'buy') { ctx.moveTo(cluster.x, cluster.y - 7); ctx.lineTo(cluster.x - 5, cluster.y + 4); ctx.lineTo(cluster.x + 5, cluster.y + 4); }
      else { ctx.moveTo(cluster.x, cluster.y + 7); ctx.lineTo(cluster.x - 5, cluster.y - 4); ctx.lineTo(cluster.x + 5, cluster.y - 4); }
      ctx.closePath();
      if (signal.status === 'forming') { ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-secondary')?.trim() || '#111827'; ctx.fill(); ctx.stroke(); }
      else ctx.fill();
    }
    const label = members.length > 1 ? `${members.length}个点位` : members[0].label;
    const labelSide = side === 'sell' ? 'sell' : 'buy';
    queueChartLabel(`signal-${clusterIndex}`, label, cluster.x, clampPlot(cluster.y + (labelSide === 'buy' ? 13 : -13), markerBounds.top, markerBounds.bottom), color);
  });
  overlays.structures.forEach((item, index) => {
    const bar = klines[item.index]; if (!bar) return;
    const x = xCenter(item.index), y = item.type === 'swing-high' ? yPrice(bar.high) - 10 : yPrice(bar.low) + 10;
    const label = item.type === 'swing-high' ? 'H' : 'L';
    queueChartLabel(`structure-${index}`, label, x, clampPlot(y, markerBounds.top, markerBounds.bottom), item.direction === 'bullish' ? '#60a5fa' : '#f97316', 'bold 9px Inter, system-ui, sans-serif');
  });
  if (overlays.config.structures && overlays.chan) {
    ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 1.1; ctx.setLineDash([4, 3]);
    overlays.chan.strokes.forEach(stroke => {
      const start = klines[stroke.startIndex], end = klines[stroke.endIndex];
      if (!start || !end) return;
      ctx.beginPath(); ctx.moveTo(xCenter(stroke.startIndex), yPrice(stroke.startPrice)); ctx.lineTo(xCenter(stroke.endIndex), yPrice(stroke.endPrice)); ctx.stroke();
    });
    ctx.setLineDash([]);
    overlays.chan.hubs.forEach(hub => {
      const start = klines[hub.startIndex], end = klines[hub.endIndex];
      if (!start || !end) return;
      const x = xCenter(hub.startIndex), width = Math.max(cw, xCenter(hub.endIndex) - x);
      const top = yPrice(hub.high), height = Math.max(3, yPrice(hub.low) - top);
      ctx.fillStyle = 'rgba(96,165,250,.12)'; ctx.strokeStyle = 'rgba(96,165,250,.65)';
      ctx.fillRect(x, top, width, height); ctx.strokeRect(x, top, width, height);
    });
    overlays.chan.tradePoints.forEach((point, index) => {
      const bar = klines[point.index]; if (!bar) return;
      const x = xCenter(point.index), anchor = point.side === 'buy' ? yPrice(bar.low) + 22 : yPrice(bar.high) - 22;
      const y = clampPlot(anchor, markerBounds.top, markerBounds.bottom);
      const label = `${point.type}类${point.side === 'buy' ? '买' : '卖'}${point.status === 'confirmed' ? '✓' : '…'}`;
      queueChartLabel(`chan-${index}`, label, x, y, point.side === 'buy' ? '#34d399' : '#fb7185');
    });
  }
  const laidOutLabels = window.MoneyChartAnalysis?.layoutMarkerLabels(chartLabels, markerBounds, {
    height: 13, gap: 2, maxLanes: Math.max(1, Math.ceil(priceH / 15)),
  }) || [];
  canvas.moneyResearchLayout={market:'stocks',instrument:stockChartEventInstrumentId(),timeframe:currentStockKlinePeriod,bounds:markerBounds,height:13,labels:laidOutLabels.map(({id,x,y,width,labelVisible})=>({id,x,y,width,labelVisible})),markers:[...stockSignalPositions].map(([signal,position])=>({id:signal.id,...position}))};
  laidOutLabels.forEach(item => {
    if (!item.labelVisible) return;
    ctx.font = item.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(12,16,28,.88)'; ctx.strokeText(item.label, item.x, item.y, Math.max(1, item.width - 4));
    ctx.lineWidth = 1; ctx.fillStyle = item.color; ctx.fillText(item.label, item.x, item.y, Math.max(1, item.width - 4));
  });
  ctx.restore();
  const first = klines[0], last = klines[klines.length - 1];
  const changePct = ((last.close - first.close) / (first.close || 1)) * 100;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = changePct >= 0 ? green : red;
  ctx.fillText(`${currentStockName} ${fmtPrice(last.close)}  区间${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`, padL, 12);
  ctx.textAlign = 'right';
  const legend = [];
  if (overlays.config.indicators.ma) legend.push(['MA', '#f59e0b']);
  if (overlays.config.indicators.boll) legend.push(['BOLL', '#fb7185']);
  if (overlays.config.signals) legend.push(['策略点位', '#22c55e']);
  ctx.textAlign = 'right';
  legend.forEach(([label, color], index) => { ctx.fillStyle = color; ctx.fillText(label, W - 8 - index * 58, 12); });
  renderChartSignalMarkers('stock-chart-signal-markers', overlays.signals, signal => {
    const point = stockSignalPositions.get(signal);
    return point ? { ...point, minX: markerBounds.left, maxX: markerBounds.right, minY: markerBounds.top, maxY: markerBounds.bottom } : null;
  });
  renderChartSignalList('stock-chart-signals', overlays.signals, '当前周期未触发所选策略信号');
  renderChartPatternList('stock-chart-pattern-list', overlays.patterns, '当前周期未识别到所选蜡烛形态');
  renderChartStructureList('stock-chart-structure-list', overlays.structures, overlays.chan, '当前周期未识别到结构标记');
  const alertSymbol=String(currentStockSymbol).match(/^us([A-Z0-9.-]+)$/i)?.[1]?.toUpperCase();
  window.MoneyTradingChart?.decorate(canvas,{...canvas.moneySourceMetadata,syncContext:{market:'stocks',group:stockChartEventInstrumentId()},alertContext:alertSymbol?{market:'stocks',instrument:'stock:us:'+alertSymbol}:null,identity:currentStockSymbol+'|'+currentStockKlinePeriod,canvas,full:replayKlines,rows:klines,interval:currentStockKlinePeriod,exchangeTimeZone:stockChartExchangeTimezone,ma:[5,10,20],volumeUnit:'股',interactive:tradingActive,retry:signal=>loadStockKline(undefined,undefined,undefined,{signal}),loadEarlier:!stockChartAsOf&&!stockChartIntradayDate&&stockChartAdjustment==='source'&&['1m','5m','15m','1h','1d'].includes(currentStockKlinePeriod)?loadEarlierStockKline:undefined,onAdjustmentChange:value=>{if(!['source','forward'].includes(value)||stockChartAsOf||stockChartIntradayDate)return;stockChartAdjustment=value;loadStockKline();},geometry:{W,H,padL,padR,padT,priceH,minP,maxP},redraw:()=>drawStockKline(canvas,stockChartKlines)});
  renderChartPatternMarkers('stock-chart-patterns', overlays.patterns, item => {
    const bar = klines[item.index];
    if (!bar) return null;
    return {
      x: xCenter(item.index), y: item.direction === 'bearish' ? yPrice(bar.high) - 24 : yPrice(bar.low) + 8,
      minX: padL + 2, maxX: W - padR - 2, minY: padT + 2, maxY: plotBottom - 2,
    };
  });
  redrawStockChartEventMarkers();
}
// --- DeFi Data ---
async function loadDefiData() {
  await Promise.allSettled([loadDefiTvl(), loadDefiProtocols()]);
}
async function loadDefiTvl() {
  const el = document.getElementById('defi-tvl-card');
  if (!el) return;
  try {
    const res = await fetch('/api/defi/tvl');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = ''; return; }
    const latest = d.data[d.data.length-1];
    const prev = d.data[d.data.length-2] || latest;
    const changePct = prev.tvl ? ((latest.tvl - prev.tvl) / prev.tvl * 100).toFixed(2) : '0';
    const tvlB = (latest.tvl / 1e9).toFixed(1);
    const cls = parseFloat(changePct) >= 0 ? 'bn-up' : 'bn-down';
    el.innerHTML =
      '<div class="idx-card" style="min-width:160px;">' +
      '<div class="idx-name">全球 DeFi TVL</div>' +
      '<div class="idx-price">$' + tvlB + 'B</div>' +
      '<div class="idx-change ' + cls + '">' + (parseFloat(changePct)>=0?'▲':'▼') + ' ' + Math.abs(parseFloat(changePct)).toFixed(2) + '% (日变)</div></div>';
  } catch(e) {}
}
async function loadDefiProtocols() {
  const el = document.getElementById('defi-protocols');
  if (!el) return;
  try {
    const res = await fetch('/api/defi/protocols');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = ''; return; }
    el.innerHTML = d.data.map((p, i) => {
      const tvlB = p.tvl >= 1e9 ? '$' + (p.tvl/1e9).toFixed(1) + 'B' : '$' + (p.tvl/1e6).toFixed(0) + 'M';
      return '<div class="mover-row"><span style="width:20px;color:var(--text-secondary);">' + (i+1) + '</span>' +
        '<span style="font-weight:600;flex:1;">' + p.name + '</span>' +
        '<span style="color:var(--text-secondary);font-size:11px;margin-right:8px;">' + p.category + '</span>' +
        '<span style="font-weight:700;">' + tvlB + '</span></div>';
    }).join('');
  } catch(e) {}
}
// --- Macro Indicators ---
async function loadMacroIndicators() {
  const el = document.getElementById('macro-indicators');
  if (!el) return;
  el.innerHTML = Array(4).fill('<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>').join('');
  const cards = [];
  const macroCommon = document.getElementById('macro-tab')?.classList.contains('active');
  const cryptoScope = macroCommon || activeMarketScope === 'crypto' || activeMarketScope === 'overview';
  const equityScope = macroCommon || activeMarketScope === 'stocks' || activeMarketScope === 'options' || activeMarketScope === 'overview';
  if (!equityScope && !cryptoScope) { el.innerHTML = ''; return; }
  // FX rates
  if (equityScope) try {
    const fxRes = await fetch('/api/macro/fx');
    const fxD = await fxRes.json();
    if (fxD.success) {
      cards.push({ name: 'USD/CNY', value: fxD.data.CNY.toFixed(4), icon: '💱' });
      cards.push({ name: 'USD/EUR', value: fxD.data.EUR.toFixed(4), icon: '💴' });
    }
  } catch(e) {}
  // Gold price
  if (equityScope) try {
    const goldRes = await fetch('/api/macro/gold');
    const goldD = await goldRes.json();
    if (goldD.success && goldD.data.price > 0) {
      cards.push({ name: '黄金 (美盎)', value: '$' + goldD.data.price.toFixed(0), icon: '🥇' });
    }
  } catch(e) {}
  // Commodities (gold/silver/oil via Sina)
  if (equityScope) try {
    const comRes = await fetch('/api/macro/commodities');
    const comD = await comRes.json();
    if (comD.success && comD.data) {
      if (comD.data.silver > 0) cards.push({ name: 'Silver', value: '$' + comD.data.silver.toFixed(2) });
      if (comD.data.crudeOil > 0) cards.push({ name: 'Crude Oil', value: '$' + comD.data.crudeOil.toFixed(2) });
      if (comD.data.naturalGas > 0) cards.push({ name: 'Nat Gas', value: '$' + comD.data.naturalGas.toFixed(3) });
    }
  } catch(e) {}
  // BTC on-chain (mempool.space)
  if (cryptoScope) try {
    const btcRes = await fetch('/api/macro/btc-chain');
    const btcD = await btcRes.json();
    if (btcD.success && btcD.data.blockHeight > 0) {
      cards.push({ name: 'BTC Block', value: '#' + btcD.data.blockHeight.toLocaleString() });
      const dpct = btcD.data.difficultyChangePct;
      if (dpct !== undefined) {
        cards.push({ name: 'Difficulty Change', value: (dpct >= 0 ? '+' : '') + dpct.toFixed(1) + '%' });
      }
    }
  } catch(e) {}
  // ETH Gas (ethgasprice.org)
  if (cryptoScope) try {
    const gasRes = await fetch('/api/macro/eth-gas');
    const gasD = await gasRes.json();
    if (gasD.success && gasD.data) {
      cards.push({ name: '⚡ ETH Gas', value: gasD.data.standardGwei + ' Gwei' });
    }
  } catch(e) {}
  el.innerHTML = cards.map(c =>
    '<div class="idx-card"><div class="idx-name">' + c.name + '</div>' +
    '<div class="idx-price">' + c.value + '</div></div>'
  ).join('') || '';
}
async function loadStablecoinLiquidity() {
  const el = document.getElementById('stablecoin-liquidity');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/macro/stablecoins');
    const payload = await res.json();
    const d = payload.data;
    if (!payload.success || !d) throw new Error(payload.reason || payload.error || '来源未返回数据');
    const hasScore = Number.isFinite(d.flowScore);
    const color = !hasScore ? 'var(--text-secondary)' : d.flowScore >= 12 ? 'var(--green)' : d.flowScore <= -12 ? 'var(--red)' : 'var(--warning)';
    const meterPct = hasScore ? Math.min(100, Math.abs(d.flowScore)) : 0;
    const meterLeft = hasScore && d.flowScore < 0 ? 50 - meterPct / 2 : 50;
    const knownUsd = value => value == null || !Number.isFinite(Number(value)) ? '暂无' : compactUsd(value);
    const coverage = d.coverage || {};
    const retrievalLabel = d.retrievedAt ? formatBeijingDateTime(d.retrievedAt) : '未知';
    const sourceTimeLabel = d.sourceUpdatedAt ? formatBeijingDateTime(d.sourceUpdatedAt) : '未提供';
    const chips = [
      { label: '1日', value: knownUsd(d.netFlow1dUsd), pct: d.change1dPct, count: coverage.flow1dCount },
      { label: '7日', value: knownUsd(d.netFlow7dUsd), pct: d.change7dPct, count: coverage.flow7dCount },
      { label: '30日', value: knownUsd(d.netFlow30dUsd), pct: d.change30dPct, count: coverage.flow30dCount },
    ].map(chip => {
      const pct = chip.pct == null ? null : Number(chip.pct);
      const hasPct = pct !== null && Number.isFinite(pct);
      const tone = hasPct ? (pct >= 0 ? 'var(--green)' : 'var(--red)') : 'var(--text-secondary)';
      const pctText = hasPct ? ` · ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%` : '';
      const countText = Number.isFinite(Number(chip.count)) ? ` · 覆盖 ${chip.count}/${coverage.validSupplyCount || 0}` : '';
      return `<span style="padding:5px 8px;border-radius:8px;background:var(--bg-secondary);font-size:11px;">${chip.label} <strong style="color:${tone};">${safeNewsText(chip.value)}${pctText}</strong><small style="color:var(--text-secondary);">${countText}</small></span>`;
    }).join('');
    const rows = (d.top5 || []).map(row => {
      const flow = row.netFlow7dUsd == null ? null : Number(row.netFlow7dUsd);
      const tone = flow !== null && Number.isFinite(flow) ? (flow >= 0 ? 'var(--green)' : 'var(--red)') : 'var(--text-secondary)';
      return `<div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid var(--border);font-size:12px;">
        <span style="font-weight:700;">${safeNewsText(row.symbol)}</span>
        <span style="color:var(--text-secondary);">总量 ${knownUsd(row.circulatingUsd)} · 锚定价 ${row.pegPrice == null ? '未知' : safeNewsText(Number(row.pegPrice).toFixed(4))}</span>
        <span style="color:${tone};">7日 ${safeNewsText(knownUsd(row.netFlow7dUsd))}</span>
      </div>`;
    }).join('');
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap;">
        <div>
          <div style="font-weight:800;color:${color};">${safeNewsText(d.signalZh)}</div>
          <div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">总量 ${knownUsd(d.totalCirculatingUsd)} · ${hasScore ? `流动性分 ${d.flowScore > 0 ? '+' : ''}${d.flowScore}` : '综合分暂不计算'}</div>
        </div>
        <span style="padding:5px 9px;border-radius:8px;background:var(--bg-secondary);font-size:11px;color:${color};">${safeNewsText(d.riskBias)}</span>
      </div>
      <div style="position:relative;height:7px;background:var(--bg-secondary);border-radius:99px;margin:10px 0;">
        <div style="position:absolute;left:calc(50% - 1px);top:0;width:2px;height:100%;background:var(--border);"></div>
        <div style="position:absolute;left:${meterLeft}%;top:0;width:${meterPct / 2}%;height:100%;background:${color};border-radius:99px;"></div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">${chips}</div>
      ${rows}
      <div style="font-size:11px;color:var(--text-secondary);margin-top:8px;line-height:1.5;">来源：DefiLlama · 来源观测时间：${safeNewsText(sourceTimeLabel)} · 抓取时间：${safeNewsText(retrievalLabel)} · 缓存：${d.cacheStatus === 'hit' ? '命中' : '新获取'}。资产 ${coverage.validSupplyCount || 0}/${coverage.assetCount || 0}；稳定币总量是慢速流动性 proxy，不代表资金直接流入交易所。${d.reason ? `<br>${safeNewsText(d.reason)}` : ''}</div>
    `;
  } catch(e) {
    el.innerHTML = `<div style="color:var(--red);font-size:12px;">稳定币流动性来源不可用：${safeNewsText(e && e.message || '请求失败')}</div>`;
  }
}
// --- Crypto News ---
async function loadCryptoNews() {
  const el = document.getElementById('crypto-news');
  if (!el) return;
  try {
    const res = await fetch('/api/crypto-news');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = '<div class="empty-tip">暂无新闻数据</div>'; return; }
    el.innerHTML = d.data.map(item =>
      (item.link ? `<a class="srch-item" href="${safeNewsText(item.link)}" target="_blank" rel="noopener noreferrer">` : `<div class="srch-item" onclick="window.showToast ? window.showToast('明确无链接状态', 'info') : alert('明确无链接状态')">`) +
        `<div style="flex:1;"><div style="font-size:13px;font-weight:500;line-height:1.4;">${safeNewsText(item.title)}</div>` +
        `<div style="font-size:11px;color:var(--text-secondary);margin-top:4px;">${formatBeijingDateTime(item.date)}</div></div>` +
        '<span style="color:var(--purple);font-size:12px;margin-left:8px;">↗</span>' +
        (item.link ? '</a>' : '</div>')
    ).join('');
  } catch(e) {
    if (el) el.innerHTML = '<div class="empty-tip">新闻加载失败</div>';
  }
}
async function loadDecryptNews() {
  const el = document.getElementById('decrypt-news');
  if (!el) return;
  try {
    const res = await fetch('/api/crypto-news-decrypt');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = ''; return; }
    el.innerHTML = d.data.slice(0,5).map(item =>
      (item.link ? `<a class="srch-item" href="${safeNewsText(item.link)}" target="_blank" rel="noopener noreferrer">` : `<div class="srch-item" onclick="window.showToast ? window.showToast('明确无链接状态', 'info') : alert('明确无链接状态')">`) +
        `<div style="font-size:12px;font-weight:500;line-height:1.3;">${safeNewsText(item.title.substring(0,80))}</div>` +
        (item.link ? '</a>' : '</div>')
    ).join('');
  } catch(e) {}
}
async function loadBtcMagNews() {
  const el = document.getElementById('btc-mag-news');
  if (!el) return;
  try {
    const res = await fetch('/api/crypto-news-btc-mag');
    const d = await res.json();
    if (!d.success || !d.data || !d.data.length) { el.innerHTML = ''; return; }
    el.innerHTML = d.data.map(function(item) {
      return (item.link ? `<a class="srch-item" href="${safeNewsText(item.link)}" target="_blank" rel="noopener noreferrer">` : `<div class="srch-item" onclick="window.showToast ? window.showToast('明确无链接状态', 'info') : alert('明确无链接状态')">`) +
          `<div style="font-size:12px;font-weight:500;line-height:1.3;">${safeNewsText(item.title)}</div>` + (item.link ? '</a>' : '</div>');
    }).join('');
  } catch(e) {}
}
// --- Chain TVL, Volume Ranking, Yields ---
async function loadChainTVL() {
  const el = document.getElementById('chain-tvl');
  if (!el) return;
  try {
    const res = await fetch('/api/defi/chains');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = ''; return; }
    el.innerHTML = d.data.map(c => {
      const tvlB = (c.tvl/1e9).toFixed(1);
      return '<div class="idx-card" style="min-width:130px;"><div class="idx-name">' + c.name + '</div>' +
        '<div class="idx-price">$' + tvlB + 'B</div></div>';
    }).join('');
  } catch(e) {}
}
async function loadVolumeRanking() {
  const el = document.getElementById('volume-ranking');
  if (!el) return;
  try {
    const res = await fetch('/api/binance/volume-ranking');
    const d = await res.json();
    if (!d.success || !d.data?.length) { el.innerHTML = ''; return; }
    el.innerHTML = d.data.map((t, i) =>
      '<div class="mover-row"><span style="width:24px;color:var(--text-secondary);">' + (i+1) + '</span>' +
      '<span style="font-weight:600;flex:1;">' + t.symbol + '</span>' +
      '<span class="' + (t.changePct>=0?'bn-up':'bn-down') + '" style="margin-right:12px;">' + (t.changePct>=0?'+':'') + t.changePct.toFixed(2) + '%</span>' +
      '<span style="font-weight:600;">$' + (t.volumeUsd/1e6).toFixed(0) + 'M</span></div>'
    ).join('');
  } catch(e) {}
}
async function loadDefiYields() {
  const el = document.getElementById('defi-yields');
  if (!el) return;
  el.innerHTML = '<div class="skl skl-card"><div class="skl-line"></div><div class="skl-line w60"></div></div>';
  try {
    const res = await fetch('/api/defi/yield-quality');
    const d = await res.json();
    if (!d.success || !d.data) throw new Error(d.reason || d.error || '收益质量来源不可用');
    window._defiYieldData = d.data;
    if (!window._defiYieldFilter) window._defiYieldFilter = 'all';
    renderDefiYieldQuality();
  } catch(e) {
    const reason = e instanceof Error ? e.message : String(e);
    el.innerHTML = `<div style="color:var(--red);font-size:12px;">${safeNewsText(reason || '收益质量来源不可用')}</div>`;
  }
}
function renderDefiYieldQuality() {
  const el = document.getElementById('defi-yields');
  const data = window._defiYieldData;
  if (!el || !data) return;
  const sourceName = data.source || data.sources?.join('、') || '来源未知';
  const retrievedMs = Date.parse(data.retrievedAt || '');
  const retrievedLabel = Number.isFinite(retrievedMs)
    ? new Date(retrievedMs).toLocaleString('zh-CN', { hour12: false })
    : '未知';
  const statusLabel = data.dataStatus === 'cached' ? '缓存数据' : data.dataStatus === 'empty' ? '暂无可评估记录' : '部分数据';
  const sourceTimeLabel = data.sourceUpdatedAt
    ? `来源时间 ${safeNewsText(data.sourceUpdatedAt)}`
    : '来源更新时间未验证';
  const filters = [
    { key: 'all', label: '全部', count: data.top.length },
    { key: '保守', label: '保守', count: data.conservative },
    { key: '平衡', label: '平衡', count: data.balanced },
    { key: '进取', label: '进取', count: data.aggressive },
    { key: '高风险', label: '高风险', count: data.highRisk },
  ];
  const rows = data.top.filter(p => window._defiYieldFilter === 'all' || p.riskLevelZh === window._defiYieldFilter);
  const filterHtml = filters.map(f =>
    `<button class="tab ${window._defiYieldFilter === f.key ? 'active' : ''}" onclick="setDefiYieldFilter('${f.key}')" style="padding:6px 10px;font-size:11px;">${f.label} ${f.count}</button>`
  ).join('');
  const riskColor = p => p.riskColor === 'green' ? 'var(--green)' : p.riskColor === 'warning' ? '#b7791f' : 'var(--red)';
  const rowsHtml = rows.slice(0, 18).map((p, index) => `
    <div style="padding:11px 0;border-top:1px solid var(--border);">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;min-width:0;">
        <div style="min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <span style="color:var(--text-secondary);font-size:11px;">${index + 1}</span>
            <strong style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(p.project)}">${safeNewsText(p.project)}</strong>
          </div>
          <div style="font-size:10.5px;color:var(--text-secondary);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(p.symbol)}">
            ${safeNewsText(p.symbol)} · ${safeNewsText(p.chain)} · TVL ${compactUsd(p.tvlUsd)}
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-weight:800;color:${riskColor(p)};">${p.riskAdjustedApy.toFixed(1)}%</div>
          <span style="display:inline-block;margin-top:2px;color:white;background:${riskColor(p)};border-radius:99px;padding:2px 6px;font-size:10px;">${safeNewsText(p.riskLevelZh)} ${p.riskScore}</span>
        </div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;font-size:10.5px;color:var(--text-secondary);">
        <span>现价 APY <strong style="color:${p.apy >= p.sustainableApy ? 'var(--green)' : 'var(--text-secondary)'};">${p.apy.toFixed(1)}%</strong></span>
        <span>30日可持续 <strong>${p.sustainableApy.toFixed(1)}%</strong></span>
        ${p.stablecoin ? '<span>稳定币</span>' : ''}
        ${p.impermanentLossRisk ? '<span style="color:var(--red);">无常损失</span>' : ''}
      </div>
      <div style="margin-top:5px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">${safeNewsText(p.adviceZh)}</div>
      ${p.qualityWarnings?.length ? `<div style="margin-top:4px;font-size:10px;color:var(--text-secondary);line-height:1.4;">数据缺项：${p.qualityWarnings.map(safeNewsText).join('；')}</div>` : ''}
    </div>
  `).join('');
  el.innerHTML = `
    <div style="background:var(--bg-card);border-radius:12px;padding:12px;">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;flex-wrap:wrap;">
        <div style="min-width:0;">
          <div style="font-weight:800;font-size:13px;">${safeNewsText(data.signalZh)}</div>
          <div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">扫描 ${data.scanned} 个池 · 符合质量门槛 ${data.eligible} 个</div>
          <div style="font-size:10px;color:var(--text-secondary);margin-top:3px;">${safeNewsText(sourceName)} · ${statusLabel} · 抓取时间 ${safeNewsText(retrievedLabel)} · ${sourceTimeLabel}</div>
        </div>
        <span style="font-size:10px;padding:4px 8px;border-radius:99px;background:var(--bg-secondary);color:var(--text-secondary);">风险调整 APY</span>
      </div>
      <div style="margin:9px 0;font-size:11px;color:var(--text-secondary);line-height:1.5;">${safeNewsText(data.adviceZh)}</div>
      ${data.reason ? `<div style="margin:-4px 0 8px;font-size:10.5px;color:var(--text-secondary);line-height:1.45;">${safeNewsText(data.reason)}</div>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px;">${filterHtml}</div>
      ${rowsHtml || `<div style="padding:12px 0;color:var(--text-secondary);font-size:12px;">${data.dataStatus === 'empty' ? '来源成功，但暂无符合筛选门槛的池子。' : '该风险级别暂无符合门槛的池子。'}</div>`}
      <div style="margin-top:9px;font-size:10.5px;color:var(--text-secondary);line-height:1.5;">评分使用 TVL、稳定币标记、无常损失、敞口、30日均值、7日趋势和激励依赖；智能合约、桥接、托管与费用风险仍需自行核对。</div>
    </div>
  `;
}
function setDefiYieldFilter(filter) {
  window._defiYieldFilter = filter;
  renderDefiYieldQuality();
}
function calcEMA(data, period) {
  const ema = [];
  const k = 2 / (period + 1);
  let prev = data[0];
  ema.push(prev);
  for (let i = 1; i < data.length; i++) {
    prev = data[i] * k + prev * (1 - k);
    ema.push(prev);
  }
  return ema;
}
function calcMACD(data) {
  const closes = data.map(k => k.close);
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = calcEMA(macdLine.slice(25), 9);
  // Pad signal to match length
  const paddedSignal = new Array(25).fill(null).concat(signalLine);
  const histogram = macdLine.map((v, i) =>
    paddedSignal[i] !== null ? v - paddedSignal[i] : null
  );
  return { macdLine, signalLine: paddedSignal, histogram };
}
function drawMACD(canvas, klines) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const padL = 60, padR = 10;
  ctx.clearRect(0, 0, W, H);
  const result = calcMACD(klines);
  const allValues = [
    ...result.macdLine.filter(v => v !== null),
    ...result.signalLine.filter(v => v !== null),
    ...result.histogram.filter(v => v !== null)
  ];
  if (!allValues.length) return;
  const maxVal = Math.max(...allValues.map(Math.abs)) || 1;
  // Zero line
  const zeroY = H / 2;
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--border-light') || '#333';
  ctx.beginPath(); ctx.moveTo(padL, zeroY); ctx.lineTo(W - padR, zeroY); ctx.stroke();
  const cw = (W - padL - padR) / klines.length;
  // Histogram bars
  result.histogram.forEach((v, i) => {
    if (v === null) return;
    const x = padL + i * cw + cw / 2;
    const barH = (Math.abs(v) / maxVal) * (H / 2 - 5);
    ctx.fillStyle = v >= 0 ? 'rgba(34,197,94,.5)' : 'rgba(239,68,68,.5)';
    if (v >= 0) ctx.fillRect(x - cw/4, zeroY - barH, cw/2, barH);
    else ctx.fillRect(x - cw/4, zeroY, cw/2, barH);
  });
  // MACD line (blue)
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  let started = false;
  result.macdLine.forEach((v, i) => {
    const x = padL + i * cw + cw / 2;
    const y = zeroY - (v / maxVal) * (H / 2 - 5);
    if (!started) { ctx.moveTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  // Signal line (orange)
  ctx.strokeStyle = '#f59e0b';
  ctx.beginPath();
  started = false;
  result.signalLine.forEach((v, i) => {
    if (v === null) return;
    const x = padL + i * cw + cw / 2;
    const y = zeroY - (v / maxVal) * (H / 2 - 5);
    if (!started) { ctx.moveTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.lineWidth = 1;
}
// --- Daily Research Briefing ---
async function loadResearchBriefing(force = false) {
  const el = document.getElementById('research-briefing');
  if (!el) return;
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  if (!canReadPrivate) {
    renderPrivateWidgetLocked(el, '访客模式不读取包含模拟盘风险的私有研究简报。');
    return;
  }
  if (currentResearchBriefingController) currentResearchBriefingController.abort();
  currentResearchBriefingController = new AbortController();
  const signal = currentResearchBriefingController.signal;
  const token = marketScopeRequestToken();
  if (force) {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <b>📅 今日研究简报</b><span style="font-size:11px;color:var(--text-secondary);">刷新中...</span>
      </div>`;
  }
  try {
    const res = await fetch(scopedUrl('/api/research/daily-briefing'), { cache: 'no-store', signal });
    const payload = await res.json();
    if (!isCurrentMarketScopeToken(token) || signal.aborted) return;
    if (!payload.success) throw new Error(payload.error || '简报暂时不可用');
    const d = payload.data;
    const riskColor = d.risk.levelZh === '偏高' ? 'var(--red)'
      : d.risk.levelZh === '观察' ? '#d97706'
      : d.risk.levelZh === '稳健' ? 'var(--green)' : 'var(--text-secondary)';
    const focusRows = d.focusMarkets?.length ? d.focusMarkets.map(item => `
      <${item.url ? `a href="${safeNewsText(item.url)}" target="_blank" rel="noopener noreferrer"` : 'div onclick="alert(\'明确无链接状态\')"'} class="briefing-focus" style="${item.url ? 'color:var(--text);text-decoration:none;display:block;' : ''}">
        <div style="display:flex;gap:7px;align-items:center;justify-content:space-between;">
          <span class="briefing-chip">${safeNewsText(item.platform)}</span>
          <span class="briefing-chip">${safeNewsText(item.dueLabelZh)}</span>
        </div>
        <div style="margin-top:6px;font-size:12.5px;font-weight:750;line-height:1.45;">${safeNewsText(item.titleZh || item.title)}</div>
        <div style="margin-top:4px;font-size:11px;color:var(--text-secondary);">市场 ${item.marketPct}% · 系统 ${item.modelPct}% · 差距 ${item.edgePct} 点</div>
        <div style="margin-top:3px;font-size:11px;color:var(--text-secondary);">${safeNewsText(item.reasonZh)}</div>
      </${item.url ? 'a' : 'div'}>`).join('') : '<div style="color:var(--text-secondary);font-size:12px;">当前没有足够突出的分歧对象，先保持观察。</div>';
    const metric = (label, value, sub = '') => `
      <div class="briefing-metric"><small style="display:block;color:var(--text-secondary);font-size:10px;">${label}</small><b style="font-size:14px;">${safeNewsText(value)}</b>${sub ? `<small style="display:block;color:var(--text-secondary);font-size:10px;margin-top:2px;">${safeNewsText(sub)}</small>` : ''}</div>`;
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
        <div style="min-width:0;">
          <div style="font-size:11px;font-weight:800;color:var(--text-secondary);letter-spacing:.05em;">DAILY BRIEFING · ${safeNewsText(d.dateLabelZh)}</div>
          <div class="briefing-headline">${safeNewsText(d.headlineZh)}</div>
        </div>
        <button class="refresh-btn" onclick="loadResearchBriefing(true)" title="刷新今日简报">↻</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:8px;margin-top:12px;">
        ${metric('风险状态', d.risk.levelZh)}
        ${metric('模拟净值', '$' + d.risk.metrics.equity, `回撤 ${d.risk.metrics.maxDrawdownPct}%`)}
        ${metric('胜率', d.risk.metrics.winRate + '%', `${d.risk.metrics.openCount} 个未平仓`)}
        ${metric('策略实验室', d.forecastLab.evaluatedSamples + ' 样本', `模型优势 ${d.forecastLab.modelEdgePct}%`)}
      </div>
      <div style="margin-top:13px;padding:11px;border-radius:15px;background:color-mix(in srgb,var(--bg-card) 48%,transparent);border:1px solid color-mix(in srgb,var(--border) 70%,transparent);">
        <b style="font-size:12.5px;">🛡 风险提示</b>
        <div style="margin-top:5px;font-size:11.5px;line-height:1.55;color:${riskColor};">${safeNewsText(d.risk.headlineZh)}</div>
        <div style="margin-top:4px;font-size:11.5px;line-height:1.55;color:var(--text-secondary);">${safeNewsText(d.risk.adviceZh)}</div>
      </div>
      <div style="margin-top:12px;">
        <b style="font-size:12.5px;">🎯 今日优先看</b>
        <div style="display:grid;gap:7px;margin-top:7px;">${focusRows}</div>
      </div>
      <details style="margin-top:11px;" class="dash-collapse">
        <summary>📋 研究清单与校准结论</summary>
        <div style="margin-top:8px;font-size:11.5px;line-height:1.65;color:var(--text-secondary);">
          ${d.checklistZh.map(item => `· ${safeNewsText(item)}`).join('<br>')}
          <br><b style="color:var(--text);">策略实验室：</b>${safeNewsText(d.forecastLab.verdictZh)} ${safeNewsText(d.forecastLab.bestGroupZh)}
        </div>
      </details>
      <div style="margin-top:9px;font-size:10.5px;color:var(--text-secondary);">${safeNewsText(d.noteZh)}</div>`;
  } catch (error) {
    if (error.name === 'AbortError' || !isCurrentMarketScopeToken(token)) return;
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;">
        <div><b>📅 今日研究简报</b><div style="margin-top:5px;color:var(--text-secondary);font-size:12px;">❌ ${safeNewsText(error.message)}</div></div>
        <button class="refresh-btn" onclick="loadResearchBriefing(true)">重试</button>
      </div>`;
  }
}
// --- Market Overview Bar ---
const marketOverviewCache = new Map();
const MARKET_OVERVIEW_CACHE_TTL_MS = 30000;
const MARKET_OVERVIEW_REQUEST_TIMEOUT_MS = 12000;
let currentMarketOverviewController = null;

function renderDataStatus(status = {}, detail = '') {
  const aliases = { stale: 'cached', fallback: 'degraded', unconfigured: 'unavailable', error: 'unavailable' };
  const state = aliases[status.state] || aliases[status.status] || status.state || status.status || 'unavailable';
  const labels = { live: '实时', delayed: '延迟', cached: '缓存', degraded: '部分可用', unavailable: '不可用' };
  const source = status.source || '';
  const reason = status.reason || '';
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const suffix = detail || reason || source;
  const label = state === 'cached' && suffix === '缓存 · 正在刷新' ? suffix : `${labels[state] || '不可用'}${suffix ? ` · ${safe(suffix)}` : ''}`;
  return `<span class="data-status-badge" data-status-state="${safe(state)}">${safe(label)}</span>`;
}

function fetchMarketOverviewJson(path, signal) {
  const controller = new AbortController();
  const relayAbort = () => controller.abort();
  const timeoutId = setTimeout(() => controller.abort(), MARKET_OVERVIEW_REQUEST_TIMEOUT_MS);
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', relayAbort, { once: true });
  return fetch(path, { cache: 'no-store', signal: controller.signal })
    .then(response => {
      if (!response.ok) throw new Error(`请求失败（${response.status}）`);
      return response.json();
    })
    .finally(() => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', relayAbort);
    });
}

async function loadMarketOverview() {
  const el = document.getElementById('market-overview');
  const itemsEl = document.getElementById('market-overview-items');
  const headingEl = document.getElementById('market-overview-heading');
  const statusEl = document.getElementById('market-overview-status');
  if (!el || !itemsEl) return;

  if (currentMarketOverviewController) {
    currentMarketOverviewController.abort();
  }
  currentMarketOverviewController = new AbortController();
  const signal = currentMarketOverviewController.signal;

  const scope = activeMarketScope;
  const token = marketScopeRequestToken();
  const headings = { overview: '总体大盘', stocks: '股票大盘', options: '期权大盘', crypto: '虚拟币大盘', prediction: '预测市场大盘', watchlist: '自选大盘' };
  if (headingEl) headingEl.textContent = headings[scope] || '市场大盘';
  if (scope === 'watchlist' && window.mm_isGuest === true) {
    marketOverviewCache.delete(scope);
    itemsEl.innerHTML = '<div class="empty-tip">自选大盘包含个人自选与模拟持仓；访客模式不读取私人数据，请登录后查看。</div>';
    if (statusEl) statusEl.textContent = '私有工作区 · 访客只读';
    return;
  }

  const cached = marketOverviewCache.get(scope);
  if (cached?.html) {
    if (Date.now() - cached.fetchedAt < MARKET_OVERVIEW_CACHE_TTL_MS) {
      itemsEl.innerHTML = cached.html;
      if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date(cached.fetchedAt).toLocaleTimeString()} · ${renderDataStatus({ state: 'cached', source: cached.source })}`;
      return;
    }
    itemsEl.innerHTML = cached.html;
    if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date(cached.fetchedAt).toLocaleTimeString()} · ${renderDataStatus({ state: 'cached', source: cached.source }, '缓存 · 正在刷新')}`;
  } else {
    itemsEl.innerHTML = Array(4).fill('<span class="skl" style="min-width:100px;height:36px;"></span>').join('');
    if (statusEl) statusEl.innerHTML = renderDataStatus({ state: 'delayed', source: '公开数据源' }, '正在读取');
  }

  const chips = [];
  let sourceLabel = '公开数据源';
  let hasPartialFailure = false;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const pct = value => value == null || !Number.isFinite(Number(value)) ? '' : `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(1)}%`;
  const chip = (label, value, change = '', note = '') => `<div class="ov-chip"><span class="ov-label">${escape(label)}</span><span class="ov-value">${escape(value)}</span>${change ? `<span class="ov-change ${Number(change) >= 0 ? 'bn-up' : 'bn-down'}">${escape(change)}</span>` : ''}${note ? `<small style="display:block;color:var(--text-secondary);font-size:10px;">${escape(note)}</small>` : ''}</div>`;

  try {
    let requests = [];
    if (scope === 'crypto') {
      sourceLabel = 'Binance/DeFiLlama/CoinGecko';
      requests = [
        fetchMarketOverviewJson('/api/binance/price/BTCUSDT', signal),
        fetchMarketOverviewJson('/api/binance/price/ETHUSDT', signal),
        fetchMarketOverviewJson('/api/sentiment', signal),
        fetchMarketOverviewJson('/api/defi/tvl', signal),
        fetchMarketOverviewJson('/api/crypto/global', signal)
      ];
    } else if (scope === 'overview') {
      sourceLabel = '综合大盘 / Overview';
      requests = [
        fetchMarketOverviewJson('/api/stock/indices', signal),
        fetchMarketOverviewJson('/api/prediction-radar?cachedOnly=1&limit=1', signal)
      ];
    } else if (scope === 'stocks') {
      sourceLabel = '腾讯财经/Nasdaq Public Screener';
      requests = [
        fetchMarketOverviewJson('/api/stock/indices', signal),
        fetchMarketOverviewJson('/api/stock/market-breadth', signal)
      ];
    } else if (scope === 'options') {
      sourceLabel = '期权行情聚合源';
      requests = [
        fetchMarketOverviewJson('/api/market-ticker?scope=options', signal)
      ];
    } else if (scope === 'prediction') {
      sourceLabel = '预测雷达';
      requests = [
        fetchMarketOverviewJson('/api/prediction-radar?cachedOnly=1&limit=24', signal)
      ];
    } else if (scope === 'watchlist') {
      sourceLabel = '本地沙盒/同步';
      requests = [fetchMarketOverviewJson('/api/watchlist', signal)];
      if (!window.mm_isGuest) {
        requests.push(fetchMarketOverviewJson('/api/risk/overview?scope=watchlist', signal));
      }
    }

    const results = await Promise.allSettled(requests);
    if (signal.aborted) return;

    hasPartialFailure = results.some(r => r.status === 'rejected' || (r.status === 'fulfilled' && r.value && r.value.success === false));

    const getRes = (idx) => results[idx]?.status === 'fulfilled' ? results[idx].value : null;

    if (scope === 'crypto') {
      const [btc, eth, sentiment, defi, global] = [0, 1, 2, 3, 4].map(getRes);
      if (btc?.success && btc.data) chips.push(chip('BTC', '$' + Math.round(btc.data.price).toLocaleString(), pct(btc.data.change24hPct), 'Binance'));
      if (eth?.success && eth.data) chips.push(chip('ETH', '$' + Math.round(eth.data.price).toLocaleString(), pct(eth.data.change24hPct), 'Binance'));
      if (sentiment?.success && sentiment.data?.length) {
        const val = parseInt(sentiment.data[0].value, 10);
        const label = val <= 24 ? '极度恐惧' : val <= 44 ? '恐惧' : val <= 55 ? '中性' : val <= 74 ? '贪婪' : '极度贪婪';
        chips.push(chip('恐贪', `${val} ${label}`, '', 'Alternative.me'));
      }
      if (defi?.success && defi.data?.length) chips.push(chip('DeFi TVL', '$' + (defi.data[defi.data.length - 1].tvl / 1e9).toFixed(0) + 'B', '', 'DeFiLlama'));
      if (global?.success && global.data) {
        chips.push(chip('总市值', compactUsd(global.data.totalMarketCapUsd), pct(global.data.marketCapChange24hPct), 'CoinGecko'));
        chips.push(chip('BTC占比', Number(global.data.bitcoinDominancePct).toFixed(1) + '%'));
      }
    } else if (scope === 'overview') {
      const [indicesRes, radarRes] = [0, 1].map(getRes);
      if (indicesRes?.success && Array.isArray(indicesRes.data)) {
        indicesRes.data.slice(0, 3).forEach(item => chips.push(chip(item.name, Number(item.price).toLocaleString(), pct(item.changePct), '指数')));
      }
      if (radarRes?.data?.markets && radarRes.data.markets.length > 0) {
        chips.push(chip('活跃预测', `${radarRes.data.markets.length} 个`, '', '雷达'));
      }
    } else if (scope === 'stocks') {
      const [indicesRes, breadthRes] = [0, 1].map(getRes);
      if (indicesRes?.success && Array.isArray(indicesRes.data)) {
        indicesRes.data.slice(0, 6).forEach(item => chips.push(chip(item.name, Number(item.price).toLocaleString(), pct(item.changePct), '指数')));
      }
      if (breadthRes?.success && breadthRes.data) {
        const bd = breadthRes.data;
        if (bd.advancers || bd.decliners) {
           chips.push(chip('涨跌比', `${bd.advancers || 0}:${bd.decliners || 0}`, '', '市场宽度'));
        }
        if (bd.leadingSectors && bd.leadingSectors.length) {
           const sector = bd.leadingSectors[0];
           chips.push(chip('热门板块', sector.nameZh || sector.name, pct(sector.averageChangePct), 'Nasdaq Sector'));
        }
      }
    } else if (scope === 'options') {
      const [optionsRes] = [0].map(getRes);
      if (optionsRes?.success && Array.isArray(optionsRes.data)) {
        optionsRes.data.forEach(item => {
          const iv = String(item.title || '').match(/IV30\s+([\d.]+%)/i)?.[1];
          chips.push(chip(item.label, Number(item.value).toLocaleString(), pct(item.changePct), iv ? `隐含波动率 ${iv}` : 'CBOE'));
        });
      }
    } else if (scope === 'prediction') {
      const [radarRes] = [0].map(getRes);
      if (radarRes?.data?.markets) {
        const markets = radarRes.data.markets;
        const sources = new Set(markets.map(item => item.platform).filter(Boolean));
        let vol = 0;
        markets.forEach(m => vol += Number(m.volume || 0));
        chips.push(chip('活跃市场', `${markets.length} 个`, '', markets.length ? '缓存雷达' : '等待雷达缓存'));
        chips.push(chip('数据平台', `${sources.size} 个`, '', '公开市场'));
        if (vol > 0) chips.push(chip('预估交易量', '$' + (vol).toLocaleString(), '', '总计'));
        markets.slice(0, 3).forEach(item => chips.push(chip(item.platform || '市场', `${Math.round(Number(item.yesPrice || 0) * 100)}%`, '', item.titleZh || item.title || '预测概率')));
      }
    } else if (scope === 'watchlist') {
      const [watchRes, riskRes] = [0, 1].map(getRes);
      if (watchRes?.success && Array.isArray(watchRes.data)) {
        const list = watchRes.data;
        const counts = { stock: 0, option: 0, crypto: 0, prediction: 0 };
        list.forEach(item => {
          const type = String(item.instrumentId || item.id || '').split(':')[0];
          if (type in counts) counts[type] += 1;
        });
        chips.push(chip('自选标的', `${list.length} 个`, '', '网页/TG同步'));
        chips.push(chip('股票', `${counts.stock} 个`));
        chips.push(chip('期权', `${counts.option} 个`));
        chips.push(chip('虚拟币', `${counts.crypto} 个`));
        chips.push(chip('预测市场', `${counts.prediction} 个`));
      }
      if (riskRes?.success && riskRes.data?.metrics) {
        chips.push(chip('模拟净值', '$' + riskRes.data.metrics.equity, '', '安全沙盒'));
      }
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    hasPartialFailure = true;
    if (!cached?.html) chips.push(chip(headings[scope] || '当前市场', '暂时不可用', '', '可点击刷新重试'));
  }

  if (!isCurrentMarketScopeToken(token)) return;

  const finalStatus = hasPartialFailure ? (chips.length > 0 ? '部分成功' : '失败') : '实时';

  if (chips.length) {
    const html = chips.join('');
    if (hasPartialFailure && cached?.html) {
      itemsEl.innerHTML = cached.html;
      if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date(cached.fetchedAt).toLocaleTimeString()} · ${renderDataStatus({ state: 'degraded', source: cached.source }, '部分成功，显示上一份完整缓存')}`;
      return;
    }
    marketOverviewCache.set(scope, { html, fetchedAt: Date.now(), source: sourceLabel });
    itemsEl.innerHTML = html;
    if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date().toLocaleTimeString()} · ${renderDataStatus({ state: finalStatus === '实时' ? 'live' : 'degraded', source: sourceLabel }, finalStatus)}`;
  } else if (cached?.html) {
    itemsEl.innerHTML = cached.html;
    if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date(cached.fetchedAt).toLocaleTimeString()} · ${renderDataStatus({ state: 'cached', source: cached.source }, '刷新失败，显示缓存')}`;
  } else {
    itemsEl.innerHTML = chip(headings[scope] || '当前市场', '暂无数据');
    if (statusEl) statusEl.innerHTML = `数据更新时间：${new Date().toLocaleTimeString()} · ${renderDataStatus({ state: 'unavailable', source: sourceLabel }, finalStatus)}`;
  }
}
// --- Market-scoped persistent ticker ---
async function loadNewsTicker() {
  const el = document.getElementById('ticker-content');
  if (!el) return;
  if (currentTickerController) currentTickerController.abort();
  currentTickerController = new AbortController();
  const signal = currentTickerController.signal;
  const token = marketScopeRequestToken();
  el.innerHTML = '<span class="ticker-item">正在读取当前市场持续信息…</span>';
  try {
    const res = await fetch(scopedUrl('/api/market-ticker'), { cache: 'no-store', signal });
    const d = await res.json();
    if (!isCurrentMarketScopeToken(token) || signal.aborted) return;
    const items = d.success && Array.isArray(d.data) ? d.data : [];
    if (!items.length) {
      el.innerHTML = `<span class="ticker-item">${safeNewsText(({ stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场', watchlist: '自选标的' }[activeMarketScope] || '总体市场'))}暂无持续信息</span>`;
      return;
    }
    const repeated = [...items, ...items];
    el.innerHTML = repeated.map(item => `<span class="ticker-item">📰 ${safeNewsText(item.title || item.label || '')}</span>`).join('');
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (isCurrentMarketScopeToken(token)) el.innerHTML = '<span class="ticker-item">当前市场持续信息暂不可用</span>';
  }
}
// --- Auto Refresh ---
let bnAutoRefreshTimer = null;

let currentNewsController = null;
let currentRadarController = null;
let currentAnalysisController = null;
let currentRiskController = null;
let currentTickerController = null;
let currentEventCalendarController = null;
let currentResearchBriefingController = null;
let currentStockDashboardController = null;


let currentTimelineController = null;
async function loadMarketTimeline() {
  const host = document.getElementById('market-timeline-list');
  if (!host) return;
  if (currentTimelineController) currentTimelineController.abort();
  currentTimelineController = new AbortController();
  const signal = currentTimelineController.signal;
  const scopeToken = marketScopeRequestToken();
  window.mm_eventEntities = [];
  window.mm_selectedStudyEventId = null;
  host.innerHTML = '<div class="event-loading">正在加载市场事件与新闻...</div>';
  try {
    const query = new URLSearchParams({ scope: activeMarketScope });
    const instrumentId = currentInstrumentFilterId();
    if (instrumentId) query.set('instrumentId', instrumentId);
    if (instrumentId && (activeMarketScope === 'stocks' || !window.mm_isGuest)) {
      const entityResponse = await fetch('/api/events/entities?market=' + encodeURIComponent(activeMarketScope) + '&instrumentId=' + encodeURIComponent(instrumentId), { signal });
      const entityPayload = await entityResponse.json();
      if (!entityResponse.ok || !entityPayload.success) throw new Error(entityPayload.reason || '标的事件来源不可用');
      if (!isCurrentMarketScopeToken(scopeToken) || signal.aborted) return;
      window.mm_eventEntities = entityPayload.data || [];
      const sourceLabels = { ok: '可用', stale: '缓存', unavailable: '不可用' };
      const sourceStatusLine = Object.entries(entityPayload.sourceStatus || {}).map(([source, status]) => `${safeNewsText(source)}：${sourceLabels[status] || safeNewsText(status)}`).join(' · ');
      const statusLine = `<div style="font-size:10px;color:var(--text-secondary);margin-bottom:8px;">时间线状态：${safeNewsText(entityPayload.dataStatus || 'unknown')}${sourceStatusLine ? ` · 来源 ${sourceStatusLine}` : ''}</div>`;
      host.innerHTML = statusLine + (window.mm_eventEntities.length ? window.mm_eventEntities.map(item => {
        const evidence = formatSourceEvidence({ title: item.title, sourceName: item.source?.name, sourceUrl: item.source?.url, scheduledAt: item.scheduledAt, occurredAt: item.occurredAt, publishedAt: item.publishedAt, fetchedAt: item.retrievedAt, sourceStatus: item.publishedAt ? 'live' : 'partial' });
        const id = safeAttr(item.id);
        const occurrenceTime = item.occurredAt ? Date.parse(item.occurredAt) : null;
        const scheduleTime = item.scheduledAt ? Date.parse(item.scheduledAt) : null;
        const publicationTime = item.publishedAt ? Date.parse(item.publishedAt) : null;
        const canStudy = Number.isFinite(publicationTime) && publicationTime <= Date.now()
          && (item.kind === 'news'
            ? (occurrenceTime === null || occurrenceTime <= Date.now())
          : (Number.isFinite(occurrenceTime) && occurrenceTime <= Date.now() && (scheduleTime === null || scheduleTime <= Date.now())));
        return `${evidence}<div class="event-research-actions">${activeMarketScope === 'stocks' ? `<button class="tab" type="button" data-event-id="${id}" onclick="openEventKlineFromTimeline(this)">定位 K 线</button><button class="tab guest-admin-only" type="button" data-event-id="${id}" onclick="openEventResearchFromTimeline(this)" ${canStudy ? '' : 'disabled title="事件未确认发生或缺少可核实的发布时间"'}>事件研究</button><button class="tab guest-admin-only" type="button" data-event-id="${id}" onclick="openEventDecisionFromTimeline(this)">写决策日记</button>` : '<span>真实快照变化；尚无可核验发布时间的记录不进入事件研究。</span>'}</div>`;
      }).join('') : `<div class="empty-tip">${safeNewsText(entityPayload.reason || '该股票暂无可核实的事件与新闻')}</div>`);
      return;
    }
    const res = await fetch('/api/events/timeline?' + query.toString(), { signal });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '无法获取时间线');
    if (!isCurrentMarketScopeToken(scopeToken) || signal.aborted) return;

    if (!payload.data || !payload.data.length) {
      const statuses = Object.values(payload.sourceStatus || {});
      const unavailable = statuses.length > 0 && statuses.every(status => status === 'unavailable');
      host.innerHTML = unavailable
        ? '<div style="color:var(--yellow);padding:14px 0;">事件数据源暂未接入或暂时不可用，请稍后刷新。</div>'
        : '<div style="color:var(--text-secondary);padding:14px 0;">当前市场暂无事件与新闻。</div>';
      return;
    }

    host.innerHTML = payload.data.map(item => formatSourceEvidence(item)).join('');
  } catch (error) {
    if (error.name === 'AbortError') return;
    host.innerHTML = `<div style="color:var(--red);padding:14px 0;">${safeNewsText(error.message)}</div>`;
  }
}

function abortQuoteAndForecastReads() {
  bnKlineContextRevision++;
  bnKlineRequestRevision++;
  bnKlineController?.abort();
  bnKlineController = null;
  bnDepthController?.abort();
  bnDepthController = null;
  bnTradesController?.abort();
  bnTradesController = null;
  currentForecastLabController?.abort();
  currentForecastLabController = null;
  forecastLabLoading = false;
}
function bindQuoteAndForecastReadLifecycle() {
  let previous = null;
  window.addEventListener('mm-workspace-context', event => {
    const context = event.detail || {}, next = [context.market, context.workspace, context.instrument || ''].join('|');
    if (context.market !== 'stocks' || context.workspace !== 'breadth') abortMarketBreadth();
    if (next === previous) return;
    previous = next;
    abortQuoteAndForecastReads();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) abortQuoteAndForecastReads(); });
  window.addEventListener('pagehide', abortQuoteAndForecastReads);
}
bindQuoteAndForecastReadLifecycle();

function abortMarketScopedRequests() {
  abortMarketBreadth();
  abortQuoteAndForecastReads();
  if (window._stockLibrarySearchTimer) {
    clearTimeout(window._stockLibrarySearchTimer);
    window._stockLibrarySearchTimer = null;
  }
  if (window._stockLibrarySearchController) {
    window._stockLibrarySearchController.abort();
    window._stockLibrarySearchController = null;
    const output = document.getElementById('stock-library-search-results');
    if (output) { output.innerHTML = ''; output.setAttribute('aria-busy','false'); }
  }
  currentTimelineController?.abort();
  marketResearchController?.abort();
  currentMarketOverviewController?.abort();
  currentNewsController?.abort();
  currentRadarController?.abort();
  currentAnalysisController?.abort();
  currentMarketAnalysisController?.abort();
  currentRiskController?.abort();
  currentTickerController?.abort();
  currentEventCalendarController?.abort();
  currentResearchBriefingController?.abort();
  currentStockDashboardController?.abort();
  if (typeof predictionRadarState !== 'undefined') predictionRadarState.loading = false;
  if (typeof eventCalendarState !== 'undefined') eventCalendarState.loading = false;
}

let bnActiveAlerts = [];
function toggleAutoRefresh() {
  const btn = document.getElementById('bn-auto-refresh');
  if (!btn) return;
  if (bnAutoRefreshTimer) {
    clearInterval(bnAutoRefreshTimer);
    bnAutoRefreshTimer = null;
    btn.classList.remove('active');
    btn.textContent = '⏱ 自动刷新: 关';
  } else {
    bnAutoRefreshTimer = setInterval(() => {
      if (document.hidden || activeMarketScope !== 'crypto' || activeWorkspaceId !== 'crypto-quotes') return;
      loadBinanceKlines({ live: true });
      loadBinanceDepth();
      loadBinanceTrades();
    }, 30000); // Every 30 seconds
    btn.classList.add('active');
    btn.textContent = '⏱ 自动刷新: 开';
  }
}
function exportKlineCSV() {
  if (!bnKlineData || !bnKlineData.length) { showToast('\u6CA1\u6709\u6570\u636E', 'warning'); return; }
  let csv = '\u65F6\u95F4,\u5F00\u76D8\u4EF7,\u6700\u9AD8\u4EF7,\u6700\u4F4E\u4EF7,\u6536\u76D8\u4EF7,\u6210\u4EA4\u91CF\n';
  bnKlineData.forEach(k => {
    const time = new Date(k.time).toLocaleString('zh-CN');
    csv += time + ',' + k.open + ',' + k.high + ',' + k.low + ',' + k.close + ',' + k.volume + '\n';
  });
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = bnCurrentSymbol + '_' + bnCurrentInterval + '_klines.csv';
  a.click();
  showToast('CSV \u5DF2\u5BFC\u51FA', 'success');
}
async function loadBinanceDashboard() {
  if (activeMarketScope !== 'crypto') return;
  const instrument = String(currentInstrumentId || '').trim();
  if (/^crypto:binance:/i.test(instrument)) {
    const symbol = instrument.split(':').at(-1).toUpperCase();
    if (/^[A-Z0-9]{2,24}USDT$/.test(symbol)) bnCurrentSymbol = symbol;
  } else if (/^crypto:/i.test(instrument) && activeWorkspaceId === 'crypto-quotes') {
    return; // Do not route a different venue's instrument to Binance.
  }
  switch (activeWorkspaceId) {
    case 'crypto-quotes':
      return Promise.allSettled([loadBinanceKlines(), loadBinanceDepth(), loadBinanceTrades()]);
    case 'events':
      return loadEventTimelineWorkspace();
    case 'funding-rate':
      return loadFundingCarry();
    case 'open-interest':
      return loadPerpetualCrowding();
    case 'on-chain':
      return loadBitcoinOnchain();
    case 'order-flow':
      return loadOrderFlowLiquidity();
    default:
      return; // Hidden workspaces do not fan out requests when the chart is active.
  }
}
async function loadBinancePortfolio() {
  const el = document.getElementById('binance-portfolio');
  el.innerHTML = "\u23F3 \u52A0\u8F7D\u4E2D...";
  try {
    const res = await fetch('/api/binance/portfolio');
    const d = await res.json();
    if (!d.success) {
      el.innerHTML = `<div style="padding:16px;background:var(--bg-card);border-radius:12px;font-size:13px;color:var(--text-secondary);">${d.error}</div>`;
      return;
    }
    const p = d.data;
    el.innerHTML = `
          <div style="background:var(--purple-light);padding:16px 20px;border-radius:12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:14px;font-weight:600;color:var(--purple-dark);">总价值</span>
            <span style="font-size:24px;font-weight:700;color:var(--purple-dark);">$${p.totalUsd.toLocaleString()}</span>
          </div>
          ${p.assets.map((a) => `
            <div style="display:flex;justify-content:space-between;padding:10px 14px;background:var(--bg-card);border-radius:10px;margin-bottom:6px;font-size:13px;box-shadow:var(--shadow);">
              <span><strong>${a.asset}</strong></span>
              <span style="color:var(--text-secondary);">${a.total.toFixed(4)}</span>
              <span>$${a.usdValue.toLocaleString()}</span>
            </div>`).join('')}`;
  } catch (e) {
    el.innerHTML = "\u274C \u8D44\u4EA7\u52A0\u8F7D\u5931\u8D25";
  }
}
// --- Alerts ---
async function loadAlerts() {
  void loadInstrumentSilences();
  try {
    const res = await fetch(scopedUrl('/api/alerts'));
    const { data: alerts } = await res.json();
    const el = document.getElementById('alerts-list');
    if (!alerts || alerts.length === 0) {
      el.innerHTML = "<div style=\"color:var(--text-secondary);font-size:13px;\">\u6682\u65E0\u9884\u8B66\uFF1B\u53EF\u5728\u4E0A\u65B9\u6DFB\u52A0\u3002</div>";
    } else {
      el.innerHTML = alerts.map((a) => `
          <div style="background:var(--bg-card);border-radius:10px;padding:12px 14px;margin-bottom:8px;box-shadow:var(--shadow);display:flex;justify-content:space-between;align-items:center;font-size:13px;">
            <div>
              <strong>${safeNewsText(a.symbol)}</strong> ${a.direction === 'ABOVE' ? "\u2B06\uFE0F \u9AD8\u4E8E" : "\u2B07\uFE0F \u4F4E\u4E8E"} $${safeNewsText(a.targetPrice)}
              ${a.triggered ? "<span style=\"color:var(--green);margin-left:8px;\">\u2713 \u5DF2\u89E6\u53D1</span>" : ''}
            </div>
            <button onclick="removeAlert('${encodeURIComponent(a.id)}')" style="background:none;border:none;cursor:pointer;font-size:16px;">🗑</button>
          </div>`).join('');
    }
    await loadAlertDeliveryFeedback();
  } catch (e) {}
}
let instrumentSilenceRevision=0;
async function loadInstrumentSilences() {
  const host=document.getElementById('instrument-silence-panel');if(!host)return;
  if(window.mm_isGuest===true||window.mm_isLoggedIn!==true){host.hidden=true;host.replaceChildren();return;}
  const token=marketScopeRequestToken(),revision=++instrumentSilenceRevision,market=activeMarketScope;
  host.hidden=false;if(!['stocks','options','crypto','prediction'].includes(market)){host.textContent='单标的静默：请先选择具体市场。';return;}
  const controller=new AbortController(),cancel=()=>controller.abort();window.addEventListener('mm-workspace-context',cancel,{once:true});
  host.textContent='正在读取共享静默状态…';
  try{const response=await fetch('/api/alerts/instrument-silences?market='+encodeURIComponent(market),{signal:controller.signal});const body=await response.json();if(revision!==instrumentSilenceRevision||!isCurrentMarketScopeToken(token))return;if(!response.ok||!body.success)throw new Error(body.reason||body.error||'读取失败');
    host.innerHTML='<h4>网页 / Telegram 共享静默</h4><p>仅普通提醒和信号；风险、数据源故障、模拟成交不受影响。不改变策略、持仓或自选。</p><div class="mm-action-tools"><label>完整标的身份 <input class="mm-input" data-silence-instrument aria-label="静默标的身份" placeholder="stock:us:AAPL"></label><label>分钟 <input class="mm-input" type="number" data-silence-minutes aria-label="静默分钟" value="60" min="1" max="43200"></label><button class="btn btn-secondary" type="button" data-silence-save>静默</button></div><div data-silence-list></div><p data-silence-result aria-live="polite"></p>';
    const input=host.querySelector('[data-silence-instrument]');input.value=/^(stock|option|crypto|prediction):/.test(String(currentInstrumentId||''))?currentInstrumentId:'';const list=host.querySelector('[data-silence-list]');
    const save=async(instrument,until)=>{const result=host.querySelector('[data-silence-result]');try{if(!isCurrentMarketScopeToken(token))throw new Error('市场已切换，请刷新');const response=await fetch('/api/alerts/instrument-silences',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({market,instrument,until})});const body=await response.json();if(!isCurrentMarketScopeToken(token)||revision!==instrumentSilenceRevision)return;if(!response.ok||!body.success)throw new Error(body.reason||body.error||'保存失败');await loadInstrumentSilences();}catch(error){if(isCurrentMarketScopeToken(token))result.textContent=error.message;}};
    for(const row of body.data.entries||[]){const line=document.createElement('div');line.className='mm-action-tools';const text=document.createElement('span');text.textContent=row.instrument+' · '+(row.active?'静默至 '+row.until:'已恢复/到期');line.append(text);if(row.active){const button=document.createElement('button');button.type='button';button.className='btn btn-secondary';button.textContent='恢复';button.onclick=()=>save(row.instrument,null);line.append(button);}list.append(line);}
    host.querySelector('[data-silence-save]').onclick=()=>{const minutes=Number(host.querySelector('[data-silence-minutes]').value);if(!Number.isFinite(minutes)||minutes<1||minutes>43200){host.querySelector('[data-silence-result]').textContent='分钟必须为1–43200';return;}return save(input.value.trim(),new Date(Date.now()+minutes*60000).toISOString());};
  }catch(error){if(error.name!=='AbortError'&&isCurrentMarketScopeToken(token)&&revision===instrumentSilenceRevision)host.textContent='静默状态读取失败：'+error.message+'。重新打开提醒区可重试。';}
  finally{window.removeEventListener('mm-workspace-context',cancel);}
}
async function loadAlertDeliveryFeedback() {
  const host = document.getElementById('alerts-list');
  if (!host || window.mm_isLoggedIn !== true || window.mm_isGuest) return;
  try {
    const response = await fetch('/api/alerts/deliveries?limit=12', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) return;
    host.querySelector('[data-alert-delivery-management]')?.remove();
    const statuses = { queued: '排队中', retrying: '重试中', suppressed: '已抑制', failed: '投递失败', sent: '已发送', acknowledged: '已确认' };
    const rows = (payload.data || []).filter(item => Object.hasOwn(statuses, item.status));
    const labels = { useful: '有用', irrelevant: '无关', duplicate: '重复' };
    const section = document.createElement('section');
    section.dataset.alertDeliveryManagement = 'true';
    section.style.marginTop = '18px';
    section.innerHTML = `<div style="font-weight:700;margin-bottom:8px;">提醒投递 · 状态、重试与确认</div>${rows.length ? rows.map(item => {
      const id = encodeURIComponent(String(item.id || ''));
      const rating = item.feedback?.rating;
      const message = safeNewsText(String(item.payload?.message || '提醒内容'));
      const status = statuses[item.status] || item.status;
      const attempts = Number(item.attempts || 0);
      const lastError = (item.lastError ? `<div style="color:var(--red);margin-top:4px;">原因：${safeNewsText(String(item.lastError))}</div>` : '')+(item.diagnostic?`<p>排障：${safeNewsText(item.diagnostic.reason)}${item.diagnostic.nextRetryAt?' · 重试窗口 '+safeNewsText(item.diagnostic.nextRetryAt):''}</p>`:'');
      const context = item.context || {};
      const canRetry = ['failed', 'queued'].includes(item.status);
      const canAck = item.status === 'sent';
      const evidenceButton = ['stocks', 'options', 'crypto', 'prediction'].includes(context.market) && context.instrument
        ? `<button class="tab" onclick="openAlertDeliveryEvidence('${id}')">查看标的/证据</button>` : '';
      return `<article style="padding:10px;margin:6px 0;border:1px solid var(--border);border-radius:9px;font-size:12px;"><div style="display:flex;justify-content:space-between;gap:8px;"><strong>${status}</strong><span style="color:var(--text-secondary);">${attempts} 次尝试 · ${safeNewsText(String(item.channel || '渠道未知'))}</span></div><div style="margin-top:5px;">${message}</div>${lastError}<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:7px;">${evidenceButton}${canRetry ? `<button class="tab" onclick="retryAlertDelivery('${id}')">重试投递</button>` : ''}${canAck ? `<button class="tab" onclick="ackAlertDelivery('${id}')">确认已读</button>` : ''}${['sent', 'acknowledged'].includes(item.status) ? `<span style="color:var(--text-secondary);">${rating ? `反馈：${labels[rating] || '已记录'}` : '提醒质量反馈'}</span>${rating ? '' : `<button class="tab" onclick="setAlertDeliveryFeedback('${id}','useful')">有用</button><button class="tab" onclick="setAlertDeliveryFeedback('${id}','irrelevant')">无关</button><button class="tab" onclick="setAlertDeliveryFeedback('${id}','duplicate')">重复</button>`}` : ''}</div></article>`;
    }).join('') : '<div style="font-size:12px;color:var(--text-secondary);">暂无提醒投递记录。</div>'}`;
    host.appendChild(section);
  } catch {}
}
async function retryAlertDelivery(encodedId) {
  try {
    const id = decodeURIComponent(String(encodedId || ''));
    const response = await fetch(`/api/alerts/deliveries/${encodeURIComponent(id)}/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '提醒重试失败');
    if (typeof window.showToast === 'function') window.showToast('提醒已重新投递', 'success');
    await loadAlerts();
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '提醒重试失败', 'error'); }
}
async function ackAlertDelivery(encodedId) {
  try {
    const id = decodeURIComponent(String(encodedId || ''));
    const response = await fetch(`/api/alerts/${encodeURIComponent(id)}/ack`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '提醒确认失败');
    await loadAlerts();
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '提醒确认失败', 'error'); }
}
function openAlertDeliveryEvidence(encodedId) {
  const id = decodeURIComponent(String(encodedId || ''));
  fetch('/api/alerts/deliveries?limit=100', { cache: 'no-store' }).then(response => response.json()).then(payload => {
    const delivery = (payload.data || []).find(item => String(item.id) === id);
    const context = delivery?.context || {};
    if (!['stocks', 'options', 'crypto', 'prediction'].includes(context.market) || !context.instrument) throw new Error('提醒没有可定位的市场和标的证据');
    const query = new URLSearchParams({ market: context.market, workspace: context.workspace || 'decision-intelligence', instrument: context.instrument });
    if (Array.isArray(delivery.evidenceRefs) && delivery.evidenceRefs[0]) query.set('evidence', delivery.evidenceRefs[0]);
    window.open(`${location.origin}/?${query.toString()}`, '_blank', 'noopener,noreferrer');
  }).catch(error => { if (typeof window.showToast === 'function') window.showToast(error.message || '证据定位失败', 'error'); });
}
async function setAlertDeliveryFeedback(encodedId, rating) {
  try {
    const id = decodeURIComponent(String(encodedId || ''));
    const response = await fetch(`/api/alerts/deliveries/${encodeURIComponent(id)}/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating }) });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '反馈提交失败');
    loadAlerts();
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '反馈提交失败', 'error'); }
}
async function addAlert() {
  const symbol = document.getElementById('alert-symbol').value.trim().toUpperCase();
  const direction = document.getElementById('alert-direction').value;
  const price = parseFloat(document.getElementById('alert-price').value);
  if (!symbol || !price) {alert("\u8BF7\u586B\u5199\u6240\u6709\u5B57\u6BB5");return;}
  await fetch('/api/alerts/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, targetPrice: price, direction }) });
  document.getElementById('alert-symbol').value = '';
  document.getElementById('alert-price').value = '';
  loadAlerts();
}
async function removeAlert(id) {
  id = decodeURIComponent(String(id || ''));
  await fetch('/api/alerts/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  loadAlerts();
}
// --- Whales ---
async function loadWhales() {
  const loading = document.getElementById('whales-loading');
  const listEl = document.getElementById('whales-list');
  loading.style.display = 'block';
  listEl.innerHTML = '';
  if (!['overview', 'crypto'].includes(activeMarketScope)) {
    loading.style.display = 'none';
    listEl.innerHTML = '<div class="empty-tip">巨鲸监控仅适用于虚拟币市场；请切换到“虚拟币”范围。</div>';
    return;
  }
  try {
    const res = await fetch(scopedUrl('/api/whales?threshold=1000000'));
    const { data: txs } = await res.json();
    loading.style.display = 'none';
    if (!txs || txs.length === 0) {
      listEl.innerHTML = "<div style=\"color:var(--text-secondary);\">\u5F53\u524D\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u5DE8\u9CB8\u8F6C\u8D26\u3002</div>";
      return;
    }
    listEl.innerHTML = txs.map((t) => `
          <div style="background:var(--bg-card);border-radius:10px;padding:12px 14px;margin-bottom:8px;box-shadow:var(--shadow);display:flex;justify-content:space-between;font-size:13px;">
            <div>
              <div style="font-weight:600;">🐋 $${t.usdValue.toLocaleString()}</div>
              <div style="color:var(--text-secondary);font-size:11px;">${t.amountBtc} BTC · ${new Date(t.time).toLocaleTimeString()}</div>
            </div>
            <a href="https://www.blockchain.com/btc/tx/${t.hash}" target="_blank" style="color:var(--purple);font-size:11px;align-self:center;">查看 ↗</a>
          </div>`).join('');
  } catch (e) {
    loading.style.display = 'none';
    listEl.innerHTML = "<div style=\"color:var(--red);\">\u5DE8\u9CB8\u6570\u636E\u52A0\u8F7D\u5931\u8D25</div>";
  }
}
// --- Strategies ---
async function loadStrategies() {
  try {
    const res = await fetch('/api/strategies');
    const { data: strategies } = await res.json();
    const el = document.getElementById('strategies-list');
    if (!strategies || strategies.length === 0) return;
    el.innerHTML = strategies.map((s) => {
      const retColor = s.totalReturnPct >= 0 ? 'var(--green)' : 'var(--red)';
      return `<div style="background:var(--bg-card);border-radius:12px;padding:16px;margin-bottom:10px;box-shadow:var(--shadow);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-weight:700;font-size:15px;">${translateStrategyName(s.name)}</span>
              <span style="color:${retColor};font-weight:700;font-size:18px;">${s.totalReturnPct >= 0 ? '+' : ''}${s.totalReturnPct.toFixed(2)}%</span>
            </div>
            <div style="display:flex;gap:16px;font-size:12px;color:var(--text-secondary);">
              <span>余额 $${s.balance.toFixed(2)}</span>
              <span>交易数： ${s.trades}</span>
              <span>胜率: ${(s.winRate * 100).toFixed(0)}%</span>
            </div>
          </div>`;
    }).join('');
  } catch (e) {}
}
async function resetStrategies() {
  if (!confirm("\u786E\u8BA4\u91CD\u7F6E\u6240\u6709\u7B56\u7565\u5BF9\u6BD4\u6570\u636E\u5417\uFF1F")) return;
  await fetch('/api/strategies/reset', { method: 'POST' });
  loadStrategies();
}
// --- Journal ---
async function loadJournal() {
  try {
    const res = await fetch('/api/journal');
    const { data: entries } = await res.json();
    const el = document.getElementById('journal-list');
    if (!entries || entries.length === 0) {
      el.innerHTML = "<div style=\"color:var(--text-secondary);font-size:13px;\">\u6682\u65E0\u4EA4\u6613\u65E5\u5FD7\uFF1B\u53D1\u751F\u4EA4\u6613\u65F6\u4F1A\u81EA\u52A8\u751F\u6210\u8BB0\u5F55\u3002</div>";
      return;
    }
    el.innerHTML = entries.map((e) => `
          <div style="background:var(--bg-card);border-radius:10px;padding:12px 14px;margin-bottom:8px;box-shadow:var(--shadow);font-size:13px;">
            <div style="display:flex;justify-content:space-between;">
              <span style="font-weight:600;">${translateAction(e.action)} — ${e.market.substring(0, 30)}</span>
              <span style="color:var(--text-secondary);font-size:11px;">${new Date(e.timestamp).toLocaleTimeString()}</span>
            </div>
            <div style="color:var(--text-secondary);font-size:12px;margin-top:4px;">${e.details}</div>
            ${e.reasoning ? `<div style="font-size:11px;color:var(--purple);margin-top:4px;">💡 ${e.reasoning}</div>` : ''}
          </div>`).join('');
  } catch (e) {}
}
// --- Signal Review Notes ---
let reviewNotesCache = [];
let reviewNotesTagFilter = '';
async function loadReviewNotes() {
  try {
    const res = await fetch('/api/journal/trades');
    const { data } = await res.json();
    reviewNotesCache = data || [];
    renderReviewNotes();
  } catch (e) {}
}
function renderReviewNotes() {
  const listEl = document.getElementById('review-notes-list');
  const filterEl = document.getElementById('review-notes-filter');
  if (!listEl) return;
  const allTags = [...new Set(reviewNotesCache.flatMap(t => t.tags || []))].sort();
  filterEl.innerHTML = allTags.length
    ? '<span style="font-size:11px;color:var(--text-secondary);align-self:center;">按标签：</span>' +
      allTags.map(tag => `<button onclick="filterReviewNotes('${tag.replace(/'/g, "\\'")}')" style="padding:3px 10px;border-radius:99px;font-size:11px;border:1px solid var(--border);cursor:pointer;background:${reviewNotesTagFilter === tag ? 'var(--purple)' : 'var(--bg-card)'};color:${reviewNotesTagFilter === tag ? 'white' : 'var(--text-secondary)'};">${safeNewsText(tag)}</button>`).join('') +
      (reviewNotesTagFilter ? `<button onclick="filterReviewNotes('')" style="padding:3px 10px;border-radius:99px;font-size:11px;border:1px solid var(--border);cursor:pointer;background:var(--bg-card);color:var(--text-secondary);">✕ 清除</button>` : '')
    : '';
  let rows = reviewNotesCache;
  if (reviewNotesTagFilter) rows = rows.filter(t => (t.tags || []).includes(reviewNotesTagFilter));
  if (!rows.length) {
    listEl.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;">暂无信号记录；助手生成新信号后会出现在这里。</div>';
    return;
  }
  listEl.innerHTML = rows.slice(0, 50).map(t => `
    <div style="background:var(--bg-card);border-radius:10px;padding:12px 14px;margin-bottom:8px;box-shadow:var(--shadow);font-size:12px;">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;min-width:0;">
        <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${safeNewsText(t.title)}">${safeNewsText(t.venue)} · ${safeNewsText(t.symbol)} · ${safeNewsText(t.direction)} ${t.result !== 'PENDING' ? `· <strong style="color:${t.result === 'WIN' ? 'var(--green)' : t.result === 'LOSS' ? 'var(--red)' : 'inherit'}">${safeNewsText(t.result)}${t.rMultiple != null ? ` ${(t.rMultiple >= 0 ? '+' : '')}${t.rMultiple}R` : ''}</strong>` : ''}</span>
        <span style="color:var(--text-secondary);font-size:10.5px;flex-shrink:0;">${new Date(t.openedAt).toLocaleDateString()}${t.closedAt ? ` → ${new Date(t.closedAt).toLocaleDateString()}` : ''}</span>
      </div>
      ${(t.tags || []).length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;">${t.tags.map(tag => `<span style="background:var(--bg-card);border-radius:99px;padding:2px 7px;font-size:10px;color:var(--text-secondary);">${safeNewsText(tag)}</span>`).join('')}</div>` : ''}
      <textarea id="note-input-${safeAttr(t.id)}" placeholder="写复盘笔记：为什么进？结果如何？学到什么？" style="width:100%;margin-top:6px;padding:6px 8px;border-radius:8px;border:1px solid var(--border);background:var(--bg-primary);color:var(--text-primary);font-size:11.5px;resize:vertical;min-height:36px;" rows="${Math.max(1, Math.ceil((t.noteZh || '').length / 40))}">${safeNewsText(t.noteZh)}</textarea>
      <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:4px;">
        <input id="tags-input-${safeAttr(t.id)}" placeholder="标签，逗号分隔" value="${safeNewsText((t.tags || []).join(', '))}" style="flex:1;padding:5px 8px;border-radius:8px;border:1px solid var(--border);background:var(--bg-primary);color:var(--text-primary);font-size:11px;" />
        <button onclick="saveNote('${safeAttr(t.id)}')" style="padding:4px 14px;border-radius:8px;border:none;background:var(--purple);color:white;font-size:11px;cursor:pointer;font-weight:600;">保存</button>
      </div>
    </div>`).join('');
}
function filterReviewNotes(tag) { reviewNotesTagFilter = tag; renderReviewNotes(); }
async function saveNote(id) {
  const noteEl = document.getElementById(`note-input-${id}`);
  const tagsEl = document.getElementById(`tags-input-${id}`);
  if (!noteEl) return;
  try {
    await fetch('/api/journal/note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, noteZh: noteEl.value, tags: tagsEl?.value?.split(/[,，]/).map(s => s.trim()).filter(Boolean) || [] }),
    });
    noteEl.style.borderColor = 'var(--green)';
    setTimeout(() => { if (noteEl) noteEl.style.borderColor = ''; }, 1200);
    showToast('✅ 复盘笔记已保存', 'success');
  } catch (e) { showToast('❌ 保存失败', 'error'); }
}
function safeAttr(text) { return String(text ?? '').replace(/[^a-zA-Z0-9_-]/g, ''); }
// --- Notification Center ---
let notifOpen = false;
function toggleNotifPanel(e) {
  e.stopPropagation();
  notifPanelOpen = !notifPanelOpen;
  const panel = document.getElementById('notif-panel');
  panel.style.display = notifPanelOpen ? 'block' : 'none';
  if (notifPanelOpen) {loadNotifications();markAllRead();}
}
let notifPanelOpen = false;
async function loadNotifications() {
  try {
    const res = await fetch('/api/notifications');
    const { data } = await res.json();
    const listEl = document.getElementById('notif-list');
    const badge = document.getElementById('notif-badge');
    if (badge) {
      if (data.unread > 0) {badge.textContent = data.unread;badge.style.display = 'flex';} else
      badge.style.display = 'none';
    }
    if (!data.items || data.items.length === 0) {
      listEl.innerHTML = "<div style=\"padding:24px;text-align:center;color:var(--text-secondary);font-size:13px;\">\u6682\u65E0\u901A\u77E5\u3002<br><small>\u9884\u8B66\u3001\u4FE1\u53F7\u548C\u4EA4\u6613\u90FD\u4F1A\u663E\u793A\u5728\u8FD9\u91CC\u3002</small></div>";
      return;
    }
    listEl.innerHTML = data.items.map((n) => {
      const icons = { alert: '🔔', trade: '💼', anomaly: '⚠️', signal: '📡', system: 'ℹ️' };
      const icon = icons[n.type] || 'ℹ️';
      return `<div style="padding:10px 16px;border-bottom:1px solid var(--border);font-size:12px;">
            <div style="display:flex;justify-content:space-between;">
              <span>${icon} ${n.message}</span>
            </div>
            <div style="color:var(--text-secondary);margin-top:3px;font-size:10px;">${new Date(n.time).toLocaleString()}</div>
          </div>`;
    }).join('');
  } catch (e) {}
}
async function markAllRead() {
  try {await fetch('/api/notifications/mark-read', { method: 'POST' });} catch (e) {}
}
// Poll notifications every 60s
setInterval(() => {
  if (!document.hidden && !window.mm_isGuest && window.mm_isLoggedIn && notifPanelOpen) loadNotifications();
}, 60000);
// Close panel on outside click
document.addEventListener('click', (e) => {
  if (notifPanelOpen && !document.getElementById('notif-panel').contains(e.target)) {
    notifPanelOpen = false;
    document.getElementById('notif-panel').style.display = 'none';
  }
});
// --- Portfolio Overview ---
async function loadOverview() {
  const el = document.getElementById('overview-banner');
  try {
    const res = await fetch('/api/overview');
    const { data: d } = await res.json();
    if (!d) return;
    const pnlColor = d.paper.totalPnl >= 0 ? 'var(--green)' : 'var(--red)';
    const btc = d.crypto?.find((c) => c.symbol === 'BTCUSDT');
    const eth = d.crypto?.find((c) => c.symbol === 'ETHUSDT');
    let html = `
          <div style="background:linear-gradient(135deg,var(--purple),var(--purple-dark));padding:14px;border-radius:14px;color:white;">
            <div style="font-size:11px;opacity:0.8;">模拟净值</div>
            <div style="font-size:22px;font-weight:800;">$${d.paper.equity.toFixed(2)}</div>
            <div style="font-size:12px;opacity:0.9;">${d.paper.totalPnl >= 0 ? '+' : ''}$${d.paper.totalPnl.toFixed(2)} 盈亏</div>
          </div>`;
    if (btc) {
      const c = btc.change24hPct >= 0 ? '#4ade80' : '#f87171';
      html += `<div style="background:var(--bg-card);padding:14px;border-radius:14px;box-shadow:var(--shadow);">
            <div style="font-size:11px;color:var(--text-secondary);">BTC</div>
            <div style="font-size:20px;font-weight:700;">$${btc.price.toLocaleString(undefined, { maximumFractionDigits: 0 })}</div>
            <div style="font-size:12px;color:${c};">${btc.change24hPct >= 0 ? '▲' : '▼'} ${Math.abs(btc.change24hPct).toFixed(1)}%</div>
          </div>`;
    }
    if (eth) {
      const c = eth.change24hPct >= 0 ? '#4ade80' : '#f87171';
      html += `<div style="background:var(--bg-card);padding:14px;border-radius:14px;box-shadow:var(--shadow);">
            <div style="font-size:11px;color:var(--text-secondary);">ETH</div>
            <div style="font-size:20px;font-weight:700;">$${eth.price.toLocaleString(undefined, { maximumFractionDigits: 0 })}</div>
            <div style="font-size:12px;color:${c};">${eth.change24hPct >= 0 ? '▲' : '▼'} ${Math.abs(eth.change24hPct).toFixed(1)}%</div>
          </div>`;
    }
    html += `<div style="background:var(--bg-card);padding:14px;border-radius:14px;box-shadow:var(--shadow);text-align:center;">
          <div style="font-size:11px;color:var(--text-secondary);">胜率</div>
          <div style="font-size:22px;font-weight:700;">${(d.paper.winRate * 100).toFixed(0)}%</div>
          <div style="font-size:12px;color:var(--text-secondary);">${d.paper.openPositions} 个未平仓</div>
        </div>`;
    el.innerHTML = html;
  } catch (e) {}
}
async function pauseRunner(id) {
  await fetch('/api/ai-runners/pause', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  showToast('⏸ 策略已暂停', 'info', 1500); loadAiRunners();
}
async function resumeRunner(id) {
  window.mmRunnerRecoveryClose?.();
  const market=activeMarketScope,controller=new AbortController(),origin=document.activeElement;let dialog;
  const close=()=>{controller.abort();window.removeEventListener('mm-workspace-context',close);dialog?.remove();if(origin?.isConnected)origin.focus();};
  window.mmRunnerRecoveryClose=close;window.addEventListener('mm-workspace-context',close,{once:true});
  const read=async(init={})=>{const response=await fetch('/api/ai-runners/'+encodeURIComponent(id)+'/recovery',{...init,cache:'no-store',signal:controller.signal});const result=await response.json();if(!response.ok||!result.success)throw Error(result.reason||'账户复核失败');return result;};
  try{
    const result=await read();if(controller.signal.aborted||market!==activeMarketScope)return;
    const report=result.data,el=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=String(text);return node;};
    dialog=el('dialog');dialog.dataset.aiRecoveryDialog='';dialog.setAttribute('aria-label','模拟账户对账与人工恢复');dialog.style.cssText='background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:16px;padding:20px;width:min(620px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;line-height:1.65';
    dialog.append(el('h3','模拟账户对账与恢复前检查'),el('p','本页不修复余额、不修改预算、风控、模型或标的范围，也不提交订单。'));
    dialog.append(el('p','账本现金 '+(report.cash??'未知')+' · 跑单现金 '+(report.runnerCash??'未知')+' · 持仓 '+(report.openPositions??'未知')+' · 订单 '+(report.orderCount??'未知')));
    const risk=el('details'),pre=el('pre',JSON.stringify(report.riskParameters,null,2));pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';risk.append(el('summary','保持不变的原风险参数'),pre);dialog.append(risk);
    for(const reason of report.blocked||[]){const p=el('p','阻止恢复：'+reason);p.style.color='var(--red)';dialog.append(p);}
    for(const reason of report.warnings||[])dialog.append(el('p','注意：'+reason));
    const fingerprints=el('small','配置Hash '+report.configurationHash+'；账本Hash '+report.ledgerHash+'。复核有效期5分钟。');fingerprints.style.overflowWrap='anywhere';dialog.append(fingerprints);
    const label=el('label'),check=el('input');label.style.cssText='display:flex;align-items:center;gap:8px;min-height:44px;margin-top:12px';check.type='checkbox';check.disabled=!report.canResume;label.append(check,el('span','我已核对账户，并保持原预算及全部风控条件不变'));dialog.append(label);
    const actions=el('div');actions.className='mm-action-tools';const confirm=el('button','确认恢复原调度（不立即执行）'),cancel=el('button','关闭 / 不恢复'),status=el('p');
    confirm.type=cancel.type='button';confirm.className=cancel.className='tab';confirm.dataset.aiRecoveryConfirm='';confirm.disabled=true;status.setAttribute('role','status');check.onchange=()=>{confirm.disabled=!report.canResume||!check.checked;};
    cancel.onclick=()=>dialog.close();dialog.addEventListener('close',close,{once:true});actions.append(confirm,cancel);dialog.append(actions,status);
    confirm.onclick=async()=>{
      if(controller.signal.aborted||!report.canResume||!check.checked)return;confirm.disabled=true;check.disabled=true;
      try{
        await read({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,expectedHash:report.reviewHash,reviewedAt:report.reviewedAt})});
        if(controller.signal.aborted||market!==activeMarketScope)return;
        dialog.close();showToast('已按人工复核恢复；下一轮重新校验行情和风险', 'success',2200);loadAiRunners();
      }catch(error){if(error.name!=='AbortError')status.textContent=error.message+'；请关闭后重新复核，不复用旧确认。';}
    };
    document.body.append(dialog);dialog.showModal();cancel.focus();
  }catch(error){close();if(error.name!=='AbortError')showToast(error.message||'账户复核失败','error');}
}
async function resetRunnerCircuit(id) {
  const res = await fetch('/api/ai-runners/reset-circuit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  const body = await res.json();
  if (!body.success) { showToast(body.error || '清除熔断失败', 'error'); return; }
  showToast('♻ 已清除熔断，策略保持停止', 'info', 1800); loadAiRunners();
}
// --- Unified Command Center / Research Workspace / Automation Ops ---
function commandMetric(label, value, note, color = 'var(--text)') {
  return `<div class="glass-card" style="padding:14px;border-radius:15px;"><div style="font-size:11px;color:var(--text-secondary);">${safeNewsText(label)}</div><div style="font-size:22px;font-weight:850;color:${color};margin-top:4px;">${safeNewsText(value)}</div><div style="font-size:11px;color:var(--text-secondary);margin-top:3px;">${safeNewsText(note || '')}</div></div>`;
}
async function loadCommandCenter() {
  const host = document.getElementById('command-center');
  const actions = document.getElementById('command-actions');
  const streams = document.getElementById('command-workstreams');
  if (!host || !actions || !streams) return;
  const auth = await waitForDashboardAuthState();
  const isGuest = Boolean(window.mm_isGuest);
  const canReadPrivate = window.mm_isLoggedIn === true && !isGuest && privateDashboardSessionReady(auth);
  host.innerHTML = '<div style="color:var(--text-secondary);font-size:13px;">正在汇总风险、研究和自动化状态...</div>';
  try {
    const [riskRes, opsRes] = await Promise.all([
      fetch('/api/risk/overview', { cache: 'no-store' }),
      canReadPrivate ? fetch('/api/ops', { cache: 'no-store' }) : Promise.resolve(null),
    ]);
    const riskBody = await riskRes.json();
    const opsBody = opsRes ? await opsRes.json() : { data: { overview: {}, jobs: [] } };
    if (!riskBody.success) throw new Error(riskBody.error || '风险总览暂不可用');
    const risk = riskBody.data;
    const ops = opsBody.data || { overview: {}, jobs: [] };
    const level = risk.levelZh || '观察';
    const levelColor = level === '危险' ? 'var(--red)' : level === '偏高' ? '#d97706' : level === '观察' ? '#b7791f' : 'var(--green)';
    host.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div><div style="font-size:11px;color:var(--text-secondary);letter-spacing:.08em;">TODAY / RISK COMMAND</div><div style="font-size:30px;font-weight:900;color:${levelColor};margin-top:5px;">${safeNewsText(level)}</div><div style="font-size:12px;color:var(--text-secondary);margin-top:3px;">${safeNewsText(risk.commandSummaryZh || '等待更多市场证据')}</div></div>
        <div style="text-align:right;font-size:11px;color:var(--text-secondary);">更新时间<br><strong style="color:var(--text);">${safeNewsText(new Date().toLocaleTimeString())}</strong></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:16px;">
        ${commandMetric('市场风险分', risk.marketRiskScore ?? '—', '跨资产背景')}
        ${commandMetric('模拟敞口', '$' + (risk.simulatedExposureUsd ?? 0), (risk.openPositionCount ?? 0) + ' 个开放仓位')}
        ${commandMetric('临近截止', risk.expiringSoonCount ?? 0, '需要优先复核', risk.expiringSoonCount ? '#b7791f' : 'var(--green)')}
        ${commandMetric('自动化失败', ops.overview.failedRuns ?? 0, (ops.overview.totalRuns ?? 0) + ' 次运行', ops.overview.failedRuns ? 'var(--red)' : 'var(--green)')}
      </div>`;
    const cautions = (risk.cautions || []).slice(0, 4);
    actions.innerHTML = cautions.length ? cautions.map(item => `
      <div class="glass-card" style="padding:14px;border-radius:15px;border-left:3px solid ${item.severity === 'high' ? 'var(--red)' : '#b7791f'};">
        <div style="font-weight:800;font-size:13px;">${safeNewsText(item.titleZh || item.title || '风险提醒')}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);line-height:1.55;margin-top:6px;">${safeNewsText(item.adviceZh || item.detailZh || '')}</div>
      </div>`).join('') : '<div class="glass-card" style="padding:14px;border-radius:15px;color:var(--text-secondary);font-size:12px;">当前没有高优先级风险提醒。</div>';
    const jobs = (ops.jobs || []).slice(0, 4);
    streams.innerHTML = jobs.map(job => {
      const statusColor = job.lastStatus === 'FAILED' ? 'var(--red)' : job.lastStatus === 'WARNING' ? 'var(--yellow)' : job.lastStatus === 'SUCCESS' ? 'var(--green)' : 'var(--text-secondary)';
      return `<div class="glass-card" style="padding:14px;border-radius:15px;"><div style="display:flex;justify-content:space-between;gap:8px;"><strong>${safeNewsText(job.nameZh)}</strong><span style="font-size:10px;color:${statusColor};">${safeNewsText(job.lastStatus)}</span></div><div style="font-size:11px;color:var(--text-secondary);margin-top:7px;">${safeNewsText(job.descriptionZh)}</div><div style="font-size:10.5px;color:var(--text-secondary);margin-top:8px;">${safeNewsText(job.cadenceZh)} · ${safeNewsText(job.lastMessage)}</div></div>`;
    }).join('');
  } catch (error) {
    host.innerHTML = `<div style="color:var(--red);font-size:12px;">指挥台暂时不可用：${safeNewsText(error.message)}</div>`;
  }
}
function renderResearchEntryUi(entry) {
  const s = entry.summary || {};
  const edge = s.edgePct == null ? '—' : `${s.edgePct >= 0 ? '+' : ''}${s.edgePct}%`;
  const edgeColor = s.edgePct == null ? 'var(--text-secondary)' : s.edgePct >= 0 ? 'var(--green)' : 'var(--red)';
  const snapshots = (entry.snapshots || []).slice().reverse().slice(0, 3).map(item => `<div style="padding:8px 0;border-top:1px dashed var(--border);font-size:11px;color:var(--text-secondary);">${safeNewsText(new Date(item.capturedAt).toLocaleString())} · 市场 ${item.marketProbability == null ? '—' : Math.round(item.marketProbability * 100) + '%'} · 模型 ${item.modelProbability == null ? '—' : Math.round(item.modelProbability * 100) + '%'} · 来源 ${(item.sources || []).length}</div>`).join('');
  const notes = (entry.notes || []).slice(0, 3).map(note => `<div style="padding:7px 0;border-top:1px dashed var(--border);font-size:11px;line-height:1.5;">${safeNewsText(note.text)} <span style="color:var(--purple);">${note.tags.map(safeNewsText).join(' ')}</span></div>`).join('');
  return `<article class="glass-card" style="padding:16px;border-radius:17px;margin-bottom:12px;"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;"><div><div style="font-size:10px;color:var(--text-secondary);letter-spacing:.06em;">${safeNewsText(entry.subjectType)} · ${safeNewsText(entry.subjectId)}</div><h3 style="margin:5px 0 4px;font-size:16px;">${safeNewsText(entry.title)}</h3><div style="font-size:12px;color:var(--text-secondary);">${safeNewsText(entry.thesis || '尚未填写研究假设')}</div></div><span style="font-size:10px;padding:4px 8px;border-radius:99px;background:var(--purple-light);color:var(--purple);">${safeNewsText(entry.status)}</span></div><div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:13px;"><div><div style="font-size:10px;color:var(--text-secondary);">市场概率</div><b>${s.marketProbabilityPct == null ? '—' : s.marketProbabilityPct + '%'}</b></div><div><div style="font-size:10px;color:var(--text-secondary);">模型概率</div><b>${s.modelProbabilityPct == null ? '—' : s.modelProbabilityPct + '%'}</b></div><div><div style="font-size:10px;color:var(--text-secondary);">模型优势</div><b style="color:${edgeColor};">${edge}</b></div><div><div style="font-size:10px;color:var(--text-secondary);">证据/笔记</div><b>${s.sourceCount || 0} / ${s.noteCount || 0}</b></div></div><details style="margin-top:12px;"><summary style="cursor:pointer;color:var(--purple);font-size:12px;">查看快照与笔记</summary><div style="margin-top:8px;">${snapshots || '<div style="font-size:11px;color:var(--text-secondary);">暂无概率快照</div>'}${notes || '<div style="font-size:11px;color:var(--text-secondary);margin-top:8px;">暂无复盘笔记</div>'}</div></details><div style="display:flex;gap:8px;margin-top:12px;"><button class="tab" onclick="addResearchNoteUi('${safeNewsText(entry.id)}')">＋ 写笔记</button><button class="tab" onclick="addResearchSnapshotUi('${safeNewsText(entry.id)}')">＋ 记录快照</button></div></article>`;
}
async function loadResearchWorkspace() {
  const host = document.getElementById('research-workspace-list');
  if (!host) return;
  host.innerHTML = '<div class="empty-tip">正在读取研究对象...</div>';
  try {
    const res = await fetch(scopedUrl('/api/research?limit=80'), { cache: 'no-store' });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || '研究对象读取失败');
    host.innerHTML = body.data.length ? body.data.map(renderResearchEntryUi).join('') : '<div class="empty-tip">还没有研究对象。可以从上方建立第一张研究卡。</div>';
  } catch (error) { host.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message)}</div>`; }
}
async function createResearchEntryUi() {
  const subjectType = document.getElementById('research-subject-type')?.value;
  const subjectId = document.getElementById('research-subject-id')?.value.trim();
  const title = document.getElementById('research-title')?.value.trim();
  const thesis = document.getElementById('research-thesis')?.value.trim();
  if (!subjectId || !title) return showToast('请填写研究标识和标题', 'error');
  const res = await fetch('/api/research', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subjectType, subjectId, title, thesis }) });
  const body = await res.json();
  if (!body.success) return showToast(body.error || '建立研究卡失败', 'error');
  ['research-subject-id', 'research-title', 'research-thesis'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  showToast('研究卡已建立', 'success');
  loadResearchWorkspace();
}
async function addResearchNoteUi(id) {
  const text = window.prompt('写下这次研究笔记：');
  if (!text?.trim()) return;
  const res = await fetch(`/api/research/${encodeURIComponent(id)}/note`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
  const body = await res.json();
  showToast(body.success ? '笔记已保存' : (body.error || '保存失败'), body.success ? 'success' : 'error');
  if (body.success) loadResearchWorkspace();
}
async function addResearchSnapshotUi(id) {
  const market = window.prompt('市场概率（0-1，可留空）：', '');
  const model = window.prompt('模型概率（0-1，可留空）：', '');
  const parse = value => value.trim() === '' ? undefined : Number(value);
  const payload = { marketProbability: parse(market || ''), modelProbability: parse(model || ''), sources: [{ name: '手动记录', status: 'unknown', capturedAt: new Date().toISOString() }] };
  const res = await fetch(`/api/research/${encodeURIComponent(id)}/snapshot`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await res.json();
  showToast(body.success ? '快照已记录' : (body.error || '记录失败'), body.success ? 'success' : 'error');
  if (body.success) loadResearchWorkspace();
}

function timelineSelectedEntity(button) {
  const entity = (window.mm_eventEntities || []).find(item => item.id === button?.dataset?.eventId);
  return entity && activeMarketScope === 'stocks' && entity.instrument === currentInstrumentFilterId() ? entity : null;
}
async function persistTimelineEventEvidence(entity) {
  const fetchedAt = entity.retrievedAt || new Date().toISOString();
  const publishedAt = entity.publishedAt && Date.parse(entity.publishedAt) <= Date.parse(fetchedAt) ? entity.publishedAt : null;
  const sourceName = entity.source?.name || '事件来源未标明';
  const result = await decisionFetchJson('/api/evidence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    id: `event-evidence-${entity.id}`, market: entity.market, instrument: entity.instrument, workspace: 'event-intelligence',
    dataStatus: publishedAt ? 'historical' : 'partial',
    source: { id: `event-source:${sourceName.toLowerCase().replace(/[^a-z0-9.-]+/g, '-')}`, name: sourceName, url: entity.source?.url || null },
    observedAt: publishedAt || fetchedAt, fetchedAt,
    fields: { title: entity.title, kind: entity.kind, occurredAt: entity.occurredAt, scheduledAt: entity.scheduledAt, publishedAt: entity.publishedAt, timelineAt: entity.timelineAt, retrievedAt: entity.retrievedAt, asOf: entity.asOf, sourceName, sourceUrl: entity.source?.url || null },
    expectedFields: ['title', 'kind', 'occurredAt', 'scheduledAt', 'publishedAt', 'timelineAt', 'retrievedAt', 'asOf', 'sourceName', 'sourceUrl'],
    ...(!publishedAt ? { reason: '来源未提供可核实且不晚于抓取时间的发布时间；不可用于时点回测入场条件' } : {}),
  }) });
  return result.data;
}
function openEventKlineFromTimeline(button) {
  const entity = timelineSelectedEntity(button);
  if (!entity) return showToast('事件与当前标的不匹配，请刷新', 'error');
  window.openWorkspace('stock-quotes');
  const focusAt = entity.timelineAt || entity.scheduledAt || entity.occurredAt || entity.publishedAt;
  if (focusAt) applyStockKlineAsOf(focusAt.slice(0, 10));
}
async function openEventResearchFromTimeline(button) {
  const entity = timelineSelectedEntity(button);
  if (!entity || !entity.publishedAt) return showToast('缺少可核实的发布时间，不能建立时点研究', 'error');
  try { window.mm_selectedStudyEventEvidenceId = (await persistTimelineEventEvidence(entity)).id; }
  catch (error) { return showToast(error.message || '事件证据快照保存失败', 'error'); }
  const start = new Date(Math.max(Date.parse(entity.occurredAt || entity.publishedAt), Date.parse(entity.publishedAt)));
  const local = new Date(start.getTime() - start.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  window.mm_selectedStudyEventId = entity.id;
  window.openWorkspace('decision-intelligence');
  const field = document.getElementById('event-study-at');
  if (field) field.value = local;
  const title = document.getElementById('event-study-title');
  if (title) title.value = entity.title;
  document.getElementById('event-study-result')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
async function openEventDecisionFromTimeline(button) {
  const entity = timelineSelectedEntity(button);
  if (!entity) return showToast('事件与当前标的不匹配，请刷新', 'error');
  let evidence;
  try { evidence = await persistTimelineEventEvidence(entity); }
  catch (error) { return showToast(error.message || '事件证据快照保存失败', 'error'); }
  window.openWorkspace('decision-intelligence');
  window.mm_decisionEvidenceIds = [...new Set([...(window.mm_decisionEvidenceIds || []), evidence.id])];
  const field = document.getElementById('decision-thesis');
  if (field && !field.value) field.value = `围绕「${entity.title}」的研究假设：`;
  field?.focus();
}

function decisionScopeInstrument() {
  const raw = String(currentInstrumentId || '').trim();
  if (activeMarketScope === 'stocks') return raw.replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase() || String(window._stockSelectedSymbol || currentStockSymbol || 'AAPL').toUpperCase();
  if (activeMarketScope === 'options') {
    const symbol = raw.replace(/^(option:|usoption:)(cboe:)?/i, '').toUpperCase() || String(document.getElementById('option-symbol')?.value || 'SPY').toUpperCase();
    return `option:cboe:${symbol}`;
  }
  if (activeMarketScope === 'crypto') return raw.replace(/^(crypto:|binance:)(binance:)?/i, '').toUpperCase() || String(window.bnCurrentSymbol || 'BTCUSDT').toUpperCase();
  if (activeMarketScope === 'prediction') return raw ? (/^(prediction:|predict:|market:)/i.test(raw) ? raw : `prediction:predict:${raw}`) : '';
  return '';
}

function decisionQualityBar(label, value) {
  const pct = Math.max(0, Math.min(100, Number(value || 0) * 100));
  return `<div style="display:grid;grid-template-columns:70px 1fr 34px;gap:6px;align-items:center;margin-top:4px;font-size:10px;color:var(--text-secondary);"><span>${safeNewsText(label)}</span><span style="height:5px;border-radius:99px;background:var(--bg-secondary);overflow:hidden;"><i style="display:block;height:100%;width:${pct.toFixed(0)}%;background:var(--purple);"></i></span><b>${pct.toFixed(0)}%</b></div>`;
}

function renderDecisionEvidence(items) {
  const host = document.getElementById('decision-evidence-list');
  if (!host) return;
  window.mm_decisionEvidenceIds = (items || []).map(item => item.id);
  queueMicrotask(() => { if(host.isConnected) window.MoneyMoneyProfessionalResearch?.renderCommittee(host, items); });
  host.innerHTML = (items || []).length ? items.slice(0, 8).map(item => `<details style="padding:8px 0;border-bottom:1px dashed var(--border);"><summary style="cursor:pointer;display:flex;justify-content:space-between;gap:8px;"><span><b>${safeNewsText(item.source?.name || item.source?.id)}</b><small style="display:block;color:var(--text-secondary);">${safeNewsText(item.source?.id)} · ${safeNewsText(item.dataStatus)}</small></span><span style="font-size:10px;color:${item.dataStatus === 'live' ? 'var(--green)' : item.dataStatus === 'unavailable' ? 'var(--red)' : '#b7791f'};">${safeNewsText(item.dataStatus)}</span></summary><div style="margin-top:8px;">${decisionQualityBar('时效', item.quality?.freshness)}${decisionQualityBar('完整度', item.quality?.completeness)}${decisionQualityBar('来源可靠', item.quality?.sourceReliability)}${decisionQualityBar('多源一致', item.quality?.corroboration)}<div style="margin-top:7px;font-size:10px;color:var(--text-secondary);">数据 ${safeNewsText(item.observedAt)} · 抓取 ${safeNewsText(item.fetchedAt)} · Hash ${safeNewsText(String(item.hash || '').slice(0, 12))}${item.source?.url ? `<br><a href="${safeNewsUrl(item.source.url)}" target="_blank" rel="noopener noreferrer">打开来源原文 ↗</a>` : ''}${item.reason ? `<br><span style="color:var(--red);">${safeNewsText(item.reason)}</span>` : ''}</div></div></details>`).join('') : '<div class="empty-tip">当前市场暂无证据，数据不会由其他市场补位。</div>';
}

function renderDecisionEvidenceChanges(data, reason) {
  const host = document.getElementById('decision-evidence-changes');
  if (!host) return;
  const change = data || {};
  const formatEvidenceValue = value => value === undefined ? '—' : safeNewsText(typeof value === 'object' ? JSON.stringify(value) : String(value));
  const rows = [];
  const changes = (change.fieldComparisons || change.fieldChanges || []).slice(0, 12).map(item => {
    const color = item.status === 'changed' ? 'var(--yellow)' : item.status === 'added' ? 'var(--green)' : 'var(--red)';
    const verb = item.status === 'changed' ? '变化' : item.status === 'added' ? '新增' : '失效';
    return `<span style="color:${color};">${verb} ${safeNewsText(item.field)}：${formatEvidenceValue(item.before)} → ${formatEvidenceValue(item.after)}${item.source ? `<small style="display:block;color:var(--text-secondary);">${safeNewsText(item.source.name)} · ${safeNewsText(item.beforeSourceTime || '未关联')} → ${safeNewsText(item.afterSourceTime)} · ${safeNewsText(item.reason)} · 证据 ${safeNewsText(item.beforeSnapshotId || '未关联')} → ${safeNewsText(item.afterSnapshotId)}</small>` : ''}</span>`;
  });
  if (changes.length) rows.push(...changes);
  else {
    if ((change.changed || []).length) rows.push(`<span style="color:var(--yellow);">变化：${change.changed.map(item => safeNewsText(item)).join('、')}</span>`);
    if ((change.added || []).length) rows.push(`<span style="color:var(--green);">新增：${change.added.map(item => safeNewsText(item)).join('、')}</span>`);
    if ((change.removed || []).length) rows.push(`<span style="color:var(--red);">失效：${change.removed.map(item => safeNewsText(item)).join('、')}</span>`);
  }
  rows.push(...(change.sourceChanges || []).filter(item=>item.beforeStatus!==item.afterStatus||item.reason).map(item=>`<span style="color:var(--text-secondary);">${safeNewsText(item.source.name)}：${safeNewsText(item.beforeStatus || '未关联')} → ${safeNewsText(item.afterStatus)} · ${safeNewsText(item.reason || '来源状态变化')} · ${safeNewsText(item.updatedAt)}</span>`));
  if (!rows.length) {
    host.innerHTML = `<div class="empty-tip">自上次查看以来暂无字段变化。${safeNewsText(reason || change.reason || '')}</div>`;
    return;
  }
  host.innerHTML = `<div style="padding:8px;border:1px solid var(--border);border-radius:9px;background:var(--bg-secondary);font-size:10px;"><b>自上次查看以来</b><div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:5px;">${rows.join('')}</div><div style="color:var(--text-secondary);margin-top:5px;">快照：${safeNewsText((change.evidenceRefs || []).join(' → ') || '无')} · ${safeNewsText(change.dataStatus || 'unknown')}</div></div>`;
}

function renderDecisionSourceHistory(items) {
  const host = document.getElementById('decision-source-history');
  if (!host) return;
  host.innerHTML = (items || []).length ? items.slice(0, 10).map(item => `<div style="padding:7px 0;border-bottom:1px dashed var(--border);font-size:10px;"><b style="color:${item.kind === 'recovery' ? 'var(--green)' : 'var(--red)'};">${item.kind === 'recovery' ? '已恢复' : item.kind === 'outage' ? '故障' : '降级'} · ${safeNewsText(item.sourceName)}</b><div style="color:var(--text-secondary);margin-top:3px;">${safeNewsText(item.detail)} · ${safeNewsText(item.at)}</div><div style="color:var(--text-secondary);">影响：${safeNewsText((item.affectedCapabilities || []).join('、') || '未声明')}</div></div>`).join('') : '<div class="empty-tip">暂无故障或恢复记录。</div>';
}

function renderDecisionNegativeKnowledge(items) {
  const host = document.getElementById('decision-negative-knowledge');
  if (!host) return;
  host.innerHTML = (items || []).length ? items.map(item => `<div style="padding:7px 0;border-bottom:1px dashed var(--border);"><b>${safeNewsText(item.pattern)}</b><span style="float:right;color:var(--red);">${Number(item.count || 0)} 次</span><div style="font-size:10px;color:var(--text-secondary);margin-top:3px;">${safeNewsText((item.instruments || []).join('、'))}</div></div>`).join('') : '<div class="empty-tip">暂无重复失败模式；复盘内容不会被伪造。</div>';
}

function renderDecisionScenarios(items) {
  const host = document.getElementById('decision-scenario-list');
  if (!host) return;
  const unit = { pricePct: '%', rateBps: 'bp', fundingPct: '%', probabilityPp: 'pp', absolute: '' };
  host.innerHTML = (items || []).length ? items.map(item => `<button class="market-research-row guest-admin-only" type="button" onclick="runDecisionScenario('${safeNewsText(item.id)}')"><strong>${safeNewsText(item.name)}</strong><span>${(item.shocks || []).map(shock => `${safeNewsText(shock.target)} ${Number(shock.value) >= 0 ? '+' : ''}${safeNewsText(shock.value)}${unit[shock.kind] || ''}`).join(' · ')}</span></button>`).join('') : '<div class="empty-tip">当前市场暂无情景模板。</div>';
}

function renderDecisionJournal(items) {
  const host = document.getElementById('decision-journal-list');
  if (!host) return;
  host.innerHTML = (items || []).length ? items.slice(0, 8).map(item => `<div style="padding:8px 0;border-bottom:1px dashed var(--border);"><div style="display:flex;justify-content:space-between;gap:8px;"><b>${safeNewsText(item.instrument)} · ${safeNewsText(item.direction)}</b><span style="font-size:10px;color:var(--purple);">${safeNewsText(item.status)}</span></div><div style="font-size:11px;margin-top:4px;">${safeNewsText(item.thesis)}</div><div style="font-size:10px;color:var(--text-secondary);margin-top:4px;">失效：${safeNewsText(item.invalidation?.field)} ${safeNewsText(item.invalidation?.operator)} ${safeNewsText(item.invalidation?.value)} · 证据 ${(item.evidenceIds || []).length}</div></div>`).join('') : '<div class="empty-tip">暂无决策记录。</div>';
}

function renderDecisionPortfolio(data, reason) {
  const host = document.getElementById('decision-portfolio');
  if (!host) return;
  const selection = data?.accountSource || 'paper';
  const controls = `<label>账户来源 <select id="decision-portfolio-source"><option value="paper">模拟仓位</option><option value="imported">导入仓位</option><option value="combined">显式合并</option></select></label> <button type="button" id="decision-portfolio-history">读取本地历史与风险序列</button>`;
  const metric = (value, suffix = '') => value == null ? '不可用' : Number(value).toFixed(2) + suffix;
  const positions = data?.positions || [];
  host.innerHTML = controls + (!positions.length ? `<p class="empty-tip">${safeNewsText(reason || '所选账户暂无仓位')}</p>` : `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-top:8px;">
    ${commandMetric('组合市值', metric(data.totalValue), safeNewsText(data.currencyReason || Object.keys(data.byCurrency || {}).join('/')))}
    ${commandMetric('最大集中度', metric(data.concentrationPct, '%'), '同币种仓位占比')}
    ${commandMetric('超额收益', metric(data.excessReturnPct, '%'), safeNewsText(data.returnReason || '相对已提供基准'))}</div>
    <p>${safeNewsText(reason || '')}</p>
    <p>按币种计价：${Object.entries(data.byCurrency || {}).map(([currency,value]) => safeNewsText(currency) + ' ' + Number(value).toFixed(2)).join(' · ')}</p>
    <p>协方差风险贡献：${(data.riskContributions || []).map(item => safeNewsText(item.instrument) + ' ' + Number(item.contributionPct).toFixed(2) + '%').join(' · ') || safeNewsText(data.riskContributionReason)}</p>
    <p>日期对齐相关性：${(data.correlations || []).map(item => safeNewsText(item.left) + '/' + safeNewsText(item.right) + ' ' + item.correlation + '（' + item.samples + '日）').join(' · ') || safeNewsText(data.correlationReason)}</p>
    <table class="workspace-watchlist-table"><thead><tr><th>标的</th><th>数量</th><th>币种</th><th>成本</th><th>来源</th></tr></thead><tbody>${positions.map(row => `<tr><td>${safeNewsText(row.instrument)}</td><td>${row.quantity}</td><td>${safeNewsText(row.currency)}</td><td>${metric(row.averageCost)}</td><td>${safeNewsText(row.accountSource || '导入')}</td></tr>`).join('')}</tbody></table>`);
  const select = host.querySelector('#decision-portfolio-source'); select.value = selection;
  window.MoneyMoneyProfessionalResearch?.renderTailRisk(host, data?.tailRisk);
  window.MoneyMoneyProfessionalResearch?.renderRiskBudgetPreview(host,data?.riskBudgetPreview,async cap=>{
    const market=activeMarketScope,source=select.value,workspace=activeWorkspaceId;
    const query=new URLSearchParams({market,accountSource:source,riskCapPct:String(cap)});
    if(data?.tailRisk?.dataStatus==='historical')query.set('history','1');
    const result=await decisionFetchJson('/api/portfolio/analytics?'+query);
    if(!host.isConnected||document.hidden||market!==activeMarketScope||source!==select.value||workspace!==activeWorkspaceId)return;
    renderDecisionPortfolio(result.data,result.reason);
  });
  const attribution=document.createElement('section');attribution.innerHTML='<button type="button" onclick="loadDecisionPortfolioAttribution()">查看账户 / 币种 / 策略归因</button><div id="decision-portfolio-attribution" aria-live="polite"></div>';host.append(attribution);
  if (data?.history) {
    const section=document.createElement('section');section.innerHTML='<p>'+safeNewsText(data.historyReason)+'</p><div data-portfolio-history></div><p>历史状态：'+safeNewsText(data.history.reason || data.history.dataStatus)+'</p><h4>成本与现金流口径</h4>'+(data.costCoverage || []).map(row=>'<p>'+safeNewsText(row.instrument)+' · '+safeNewsText(row.currency)+' · 未实现盈亏 '+metric(row.unrealizedPnl)+' · '+safeNewsText(row.reason || '')+'</p>').join('')+'<p>已记录现金流 '+(data.cashFlows || []).length+' 项；缺少历史仓位或汇率时不生成账户回报。</p>';host.append(section);
    window.MoneyMoneyHistoryChart?.render(section.querySelector('[data-portfolio-history]'),data.history.series,{title:'当前持仓历史风险序列（非账户回报）',unit:'%',reason:data.history.reason});
  }
  const snapshotPanel = document.createElement('section');
  snapshotPanel.dataset.portfolioSnapshotHistory = 'true';
  snapshotPanel.style.cssText = 'margin-top:14px;padding-top:10px;border-top:1px solid var(--border);';
  snapshotPanel.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;"><strong>导入估值快照</strong><button type="button" class="tab" data-refresh-portfolio-snapshots>刷新</button></div><div style="font-size:10px;color:var(--text-secondary);margin:5px 0;">只记录已确认导入时的估值；差额不是投资收益，不推算缺失现金流或汇率。</div><div data-portfolio-snapshot-list class="empty-tip">正在读取私有快照…</div><div data-portfolio-snapshot-comparison></div>';
  host.append(snapshotPanel);
  const exitPanel=document.createElement('details'),exitButton=document.createElement('button'),exitOutput=document.createElement('div');
  exitPanel.innerHTML='<summary>模拟仓位退出压力测试</summary><p>只使用同标的可见深度，不外推缺失报价，不创建订单。</p>';exitButton.type='button';exitButton.className='tab';exitButton.textContent='读取当前仓位与可见深度';exitPanel.append(exitButton,exitOutput);host.append(exitPanel);
  exitButton.onclick=async()=>{const market=activeMarketScope;exitButton.disabled=true;try{const result=await decisionFetchJson('/api/portfolio/exit-stress?market='+encodeURIComponent(market));if(market!==activeMarketScope||!exitPanel.isConnected)return;exitOutput.textContent=result.reason+'\n'+result.data.map(row=>`${row.instrument} · ${row.dataStatus} · ${row.proceeds==null?'不可估计':row.proceeds+' '+row.currency} · ${row.impactBps==null?'冲击未知':row.impactBps.toFixed(2)+' bps'} · ${row.reason}`).join('\n');exitOutput.style.whiteSpace='pre-wrap';}catch(error){if(market===activeMarketScope&&exitPanel.isConnected)exitOutput.textContent=error.message;}finally{exitButton.disabled=false;}};
  snapshotPanel.querySelector('[data-refresh-portfolio-snapshots]').onclick = () => loadPortfolioSnapshotHistory(activeMarketScope);
  void loadPortfolioSnapshotHistory(activeMarketScope);
  host.querySelector('#decision-portfolio-history').onclick=async()=>{try{const result=await decisionFetchJson('/api/portfolio/analytics?'+new URLSearchParams({market:activeMarketScope,accountSource:select.value,history:'1'}));renderDecisionPortfolio(result.data,result.reason);}catch(error){showToast(error.message,'error');}};
  select.onchange = async () => {
    try { const result = await decisionFetchJson('/api/portfolio/analytics?' + new URLSearchParams({ market: activeMarketScope, accountSource: select.value })); renderDecisionPortfolio(result.data,result.reason); }
    catch (error) { showToast(error.message,'error'); }
  };
}

async function loadDecisionPortfolioAttribution() {
  const host=document.getElementById('decision-portfolio-attribution'),market=activeMarketScope,selection=document.getElementById('decision-portfolio-source')?.value || 'paper';if(!host)return;
  host.textContent='正在读取所选账户原始记录…';
  try {
    const result=await decisionFetchJson('/api/portfolio/attribution?'+new URLSearchParams({market,accountSource:selection}));if(market!==activeMarketScope || selection!==document.getElementById('decision-portfolio-source')?.value)return;
    const data=result.data,metric=value=>typeof value==='number' ? value.toFixed(2):'不可用';
    host.innerHTML='<h4>归因口径</h4><p>'+safeNewsText(data.reason)+'</p><p>账户：'+data.accounts.map(row=>safeNewsText(row.source)+' / '+safeNewsText(row.id)+'（'+row.positions+'个仓位）').join(' · ')+'</p><div class="mm-table-scroll"><table><thead><tr><th>币种</th><th>当前市值</th><th>未实现价差</th><th>明确记录现金流</th></tr></thead><tbody>'+Object.entries(data.byCurrency).map(([currency,row])=>'<tr><td>'+safeNewsText(currency)+'</td><td>'+metric(row.marketValue)+'</td><td>'+metric(row.unrealizedPnl)+'</td><td>'+metric(row.cashFlows)+'</td></tr>').join('')+'</tbody></table></div><div class="mm-table-scroll"><table><thead><tr><th>证券 / 策略版本</th><th>账户</th><th>平仓价差（原始报价单位）</th><th>记录费用 USD</th><th>记录额外滑点 USD</th><th>关联</th></tr></thead><tbody>'+data.strategies.map(row=>'<tr><td>'+safeNewsText(row.instrument)+' / '+safeNewsText(row.strategy)+' @ '+safeNewsText(row.strategyVersion)+'</td><td>'+safeNewsText(row.accountId)+'</td><td>'+metric(row.realizedQuotePnl)+'</td><td>'+metric(row.recordedFeesUsd)+'</td><td>'+metric(row.recordedSlippageUsd)+'</td><td>'+row.lineage.filter(link=>link.signalId || link.experimentId || link.snapshotId).length+' / '+row.orders+'</td></tr>').join('')+'</tbody></table></div><ul>'+data.warnings.map(reason=>'<li>'+safeNewsText(reason)+'</li>').join('')+'</ul>';
  }catch(error){host.textContent=error.message || '归因请求失败';}
}
async function loadPortfolioSnapshotHistory(market) {
  const panel = document.querySelector('[data-portfolio-snapshot-history]');
  const list = panel?.querySelector('[data-portfolio-snapshot-list]');
  if (!panel || !list) return;
  const comparison = panel.querySelector('[data-portfolio-snapshot-comparison]');
  if (window.mm_isGuest || window.mm_isLoggedIn !== true) {
    list.innerHTML = '<div class="empty-tip">私人估值快照仅对管理员开放。</div>';
    return;
  }
  list.textContent = '正在读取…';
  try {
    const body = await decisionFetchJson('/api/portfolio/snapshots?' + new URLSearchParams({ market, limit: '50' }));
    const snapshots = body.data || [];
    if (!snapshots.length) {
      list.innerHTML = `<div class="empty-tip">${safeNewsText(body.reason || '尚无已确认导入的估值快照')}</div>`;
      return;
    }
    list.innerHTML = snapshots.slice(0, 8).map(item => `<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 0;border-bottom:1px dashed var(--border);font-size:10px;"><span>${safeNewsText(item.capturedAt)} · ${safeNewsText(item.accountSource)} · 账户 ${safeNewsText(item.accountId || '未关联')}</span><b>${Object.entries(item.currencyValues || {}).map(([currency, value]) => `${safeNewsText(currency)} ${Number(value).toFixed(2)}`).join(' · ')}</b></div>`).join('');
    const comparable = new Map();
    for (const item of snapshots) {
      if (!item.accountId) continue;
      const key = `${item.market}\0${item.accountSource}\0${item.accountId}`;
      const group = comparable.get(key) || [];
      group.push(item);
      comparable.set(key, group);
    }
    const pair = [...comparable.values()].find(group => group.length >= 2);
    if (pair) {
      const latest = [...pair].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
      const before = encodeURIComponent(latest[1].id), after = encodeURIComponent(latest[0].id);
      comparison.innerHTML = `<button class="tab" type="button" data-compare-snapshots data-before="${before}" data-after="${after}">比较同一账户最近两次估值</button>`;
      comparison.querySelector('[data-compare-snapshots]').onclick = () => comparePortfolioSnapshotHistory(before, after);
    } else {
      comparison.innerHTML = '<div class="empty-tip">需至少两次同一已关联账户的快照才能比较；未关联账户不会按时间猜测。</div>';
    }
  } catch (error) {
    list.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message || '私有快照读取失败')}</div>`;
  }
}

async function comparePortfolioSnapshotHistory(encodedBefore, encodedAfter) {
  const panel = document.querySelector('[data-portfolio-snapshot-history]');
  const output = panel?.querySelector('[data-portfolio-snapshot-comparison]');
  if (!output) return;
  output.innerHTML = '<div class="empty-tip">正在比较估值快照…</div>';
  try {
    const before = decodeURIComponent(encodedBefore), after = decodeURIComponent(encodedAfter);
    const body = await decisionFetchJson('/api/portfolio/snapshots/compare?' + new URLSearchParams({ before, after }));
    const data = body.data || {};
    output.innerHTML = `<div style="margin-top:8px;padding:8px;border:1px solid var(--border);border-radius:9px;font-size:10px;"><strong>估值变化（非投资收益）</strong><div style="margin-top:5px;">${Object.entries(data.currencies || {}).map(([currency, item]) => `${safeNewsText(currency)}：${Number(item.before).toFixed(2)} → ${Number(item.after).toFixed(2)}（${Number(item.delta) >= 0 ? '+' : ''}${Number(item.delta).toFixed(2)}${item.deltaPct == null ? '' : ` / ${Number(item.deltaPct).toFixed(2)}%`}` + '）').join('<br>') || '没有共同可比币种'}</div><div style="color:var(--text-secondary);margin-top:5px;">${safeNewsText(data.reason || body.reason || '未计算投资收益率')}</div></div>`;
  } catch (error) {
    output.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message || '估值快照比较失败')}</div>`;
  }
}

function renderDecisionSignalQuality(data, reason) {
  const host = document.getElementById('decision-signal-quality');
  if (!host) return;
  if (!data?.total) { host.innerHTML = `<div class="empty-tip">${safeNewsText(reason || '暂无已完成的信号样本')}</div>`; return; }
  const rate=value=>typeof value==='number' ? (value*100).toFixed(1)+'%':'暂无完成样本';
  host.innerHTML = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:7px;">${commandMetric('样本', data.total, `已闭合 ${data.resolved}`)}${commandMetric('命中率', rate(data.hitRate), data.hitRateReliable?'不等同未来收益':'样本不足，不能判断有效性')}${commandMetric('平均收益', typeof data.averageReturnPct==='number' ? data.averageReturnPct.toFixed(2)+'%':'不可用', `基准 ${data.baselines?.buyAndHold == null ? '未提供' : Number(data.baselines.buyAndHold).toFixed(2) + '%'}`)}</div><details style="margin-top:8px;"><summary style="cursor:pointer;font-size:10px;color:var(--purple);">查看策略版本/形态分组</summary><div style="margin-top:6px;font-size:10px;color:var(--text-secondary);">${Object.entries(data.byStrategyVersion || data.byStrategy || {}).map(([name,item]) => `${safeNewsText(name)}：${item.count} 个 / ${rate(item.hitRate)}`).join('<br>') || '暂无分组样本'}</div></details>${(data.warnings || []).map(item => `<div style="margin-top:6px;color:var(--yellow);font-size:10px;">⚠ ${safeNewsText(item)}</div>`).join('')}`;
}

function renderEventStudyResult(data, reason) {
  const host = document.getElementById('event-study-result');
  if (!host) return;
  if (!data) { host.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(reason || '事件研究暂无结果')}</div>`; return; }
  const metric = value => value == null ? '—' : `${Number(value).toFixed(2)}%`;
  const cohort = data.cohort;
  const interval = cohort?.confidence95Pct;
  const categoryNames = { earnings: '财报', filing: '文件披露', insider: '内部人', macro: '宏观', news: '新闻' };
  const cohortHtml = cohort ? `<section style="margin-top:9px;padding-top:8px;border-top:1px solid var(--border);"><b>同类历史事件 · ${safeNewsText(categoryNames[cohort.category] || cohort.category)}</b><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:6px;"><span>有效样本<br><b>${Number(cohort.sampleSize || 0)}</b></span><span>平均窗口收益<br><b>${metric(cohort.meanReturnPct)}</b></span><span>中位数<br><b>${metric(cohort.medianReturnPct)}</b></span></div><div style="margin-top:5px;color:var(--text-secondary);">95% Bootstrap 区间 ${interval ? `${metric(interval[0])} 至 ${metric(interval[1])}` : '样本不足，未计算'} · 基准调整均值 ${metric(cohort.benchmarkAdjustedMeanPct)} · 非事件日对照 ${cohort.placebo ? `${cohort.placebo.sampleSize} 件，均值 ${metric(cohort.placebo.meanReturnPct)}` : '不可用'}</div></section>` : `<div style="margin-top:8px;color:var(--text-secondary);">${data.market === 'stocks' ? '未提供事件标题，无法建立同类事件组。' : '当前市场没有可用的同类事件来源。'}</div>`;
  const sourceLink = data.sourceUrl ? `<a href="${safeNewsText(data.sourceUrl)}" target="_blank" rel="noopener noreferrer">打开事件原文</a>` : '';
  const volume = value => value == null ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const prePost = `<section class="event-study-before-after" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:8px;"><div class="glass-card" style="padding:8px;"><b>事件前 · ${Number(data.preEventSampleSize || 0)} 根</b><div>标的收益 ${metric(data.preEventReturnPct)} · 基准调整 ${metric(data.benchmarkAdjustedPreEventReturnPct)}</div><div>平均成交量 ${volume(data.preEventAverageVolume)}</div></div><div class="glass-card" style="padding:8px;"><b>事件后 · ${Number(data.postEventSampleSize || 0)} 根</b><div>标的收益 ${metric(data.postEventReturnPct)} · 基准调整 ${metric(data.benchmarkAdjustedPostEventReturnPct)}</div><div>平均成交量 ${volume(data.postEventAverageVolume)} · 量能变化 ${metric(data.volumeChangePct)}</div></div></section>`;
  host.innerHTML = `<div style="padding:9px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary);font-size:11px;line-height:1.55;"><div><b>${safeNewsText(data.instrument)}</b> · ${safeNewsText(data.title || '未命名事件')} · 事件K线 ${safeNewsText(data.eventAt)} ${sourceLink}</div><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:7px;"><span>窗口收益<br><b>${metric(data.rawReturnPct)}</b></span><span>最大有利<br><b style="color:var(--green);">${metric(data.mfePct)}</b></span><span>最大不利<br><b style="color:var(--red);">${metric(data.maePct)}</b></span></div>${prePost}<div style="margin-top:7px;color:var(--text-secondary);">事件收盘 ${Number(data.eventBar?.close || 0).toFixed(2)} · 后窗口 ${Number.isSafeInteger(data.postEventSampleSize) && data.postEventSampleSize >= 0 ? data.postEventSampleSize : '未知'} 根 · 恢复 ${data.recoveryBars == null ? (data.postEventSampleSize > 0 ? '窗口内未观察到恢复' : '未知') : data.recoveryBars + ' 根'}</div>${cohortHtml}${(data.warnings || []).map(item => `<div style="color:#b7791f;margin-top:4px;">⚠ ${safeNewsText(item)}</div>`).join('')}<div style="color:var(--text-secondary);margin-top:6px;">${safeNewsText(data.disclaimer)}</div></div>`;
}

async function runEventStudyUi() {
  const host = document.getElementById('event-study-result');
  if (host) host.innerHTML = '<div class="empty-tip">正在读取时点历史数据...</div>';
  const instrument = activeMarketScope === 'stocks' ? decisionScopeInstrument().replace(/^:/, '') : decisionScopeInstrument();
  const rawAt = document.getElementById('event-study-at')?.value;
  if (!instrument || !rawAt) { renderEventStudyResult(null, activeMarketScope === 'stocks' ? '请先选择标的和事件时间' : '事件研究当前只对已接入历史K线的市场开放'); return; }
  try {
    const body = await decisionFetchJson('/api/event-studies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: activeMarketScope, instrument, timeframe: window.stockKlinePeriod || '1d', eventId: window.mm_selectedStudyEventId || undefined, title: document.getElementById('event-study-title')?.value || '', benchmarkInstrument: document.getElementById('event-study-benchmark')?.value || 'SPY', eventAt: new Date(rawAt).toISOString(), asOf: new Date().toISOString(), beforeBars: 20, afterBars: Number(document.getElementById('event-study-after-bars')?.value || 20) }) });
    renderEventStudyResult(body.data, body.reason);
  } catch (error) { renderEventStudyResult(null, error.message); }
}

function renderDecisionWorkspaces(items) {
  const host = document.getElementById('decision-workspace-list');
  if (!host) return;
  host.innerHTML = (items || []).length ? items.map(item => `<div class="market-research-row"><button type="button" onclick="restoreDecisionWorkspace('${safeNewsText(item.id)}')" style="all:unset;cursor:pointer;flex:1;"><strong>${safeNewsText(item.name)}</strong><span style="display:block;">${safeNewsText(item.market)} / ${safeNewsText(item.instrument || '未固定标的')} / ${safeNewsText(item.timeframe || '默认周期')}</span></button><button class="tab guest-admin-only" type="button" onclick="shareDecisionWorkspace('${safeNewsText(item.id)}')">只读分享</button></div>`).join('') : '<div class="empty-tip">暂无保存的工作区。</div>';
  window.mm_savedDecisionWorkspaces = items || [];
}

async function decisionFetchJson(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({ success: false, error: `HTTP ${response.status}` }));
  if (!response.ok || !body.success) throw new Error(body.reason || body.error || `HTTP ${response.status}`);
  return body;
}

async function loadDecisionIntelligence() {
  if (!['stocks', 'options', 'crypto', 'prediction'].includes(activeMarketScope)) return;
  if (window.MoneyWorkspaceModules && !window.MoneyMoneyProfessionalResearch) {
    try { await window.MoneyWorkspaceModules.ensure('research'); }
    catch (error) {
      const host = document.getElementById('decision-context');
      if (host) host.textContent = error.message || '研究模块加载失败，请重试';
      return;
    }
  }
  if (window.mm_authReady) await window.mm_authReady.catch(() => null);
  const market = activeMarketScope;
  const instrument = decisionScopeInstrument();
  const query = `market=${encodeURIComponent(market)}${instrument ? `&instrument=${encodeURIComponent(instrument)}` : ''}`;
  const seenKey = `mm-evidence-seen:${market}:${instrument || 'all'}`;
  let since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  try {
    const saved = localStorage.getItem(seenKey);
    if (saved && Number.isFinite(new Date(saved).getTime())) since = new Date(saved).toISOString();
  } catch (_) { /* 私密浏览或禁用存储时仍允许读取实时证据 */ }
  const context = document.getElementById('decision-context');
  if (context) context.textContent = `${marketResearchLabel(market)} / ${instrument || '未选择标的'} / 正在检查来源与研究状态...`;
  const publicCalls = [decisionFetchJson(`/api/evidence?${query}`), decisionFetchJson(`/api/evidence/source-health/history?market=${encodeURIComponent(market)}`), decisionFetchJson(`/api/scenarios?market=${encodeURIComponent(market)}`), decisionFetchJson(`/api/signals/quality?${query}`), decisionFetchJson(`/api/evidence/changes?${query}&since=${encodeURIComponent(since)}`)];
  const privateCalls = window.mm_isGuest ? [] : [decisionFetchJson(`/api/decisions?${query}`), decisionFetchJson(`/api/decisions/negative-knowledge?market=${encodeURIComponent(market)}`), decisionFetchJson(`/api/portfolio/analytics?market=${encodeURIComponent(market)}`), decisionFetchJson(`/api/workspaces?market=${encodeURIComponent(market)}`)];
  const settled = await Promise.allSettled([...publicCalls, ...privateCalls]);
  if (settled[0].status === 'fulfilled') renderDecisionEvidence(settled[0].value.data); else renderDecisionEvidence([]);
  if (settled[1].status === 'fulfilled') renderDecisionSourceHistory(settled[1].value.data); else renderDecisionSourceHistory([]);
  if (settled[2].status === 'fulfilled') renderDecisionScenarios(settled[2].value.data); else renderDecisionScenarios([]);
  if (settled[3].status === 'fulfilled') renderDecisionSignalQuality(settled[3].value.data, settled[3].value.reason); else renderDecisionSignalQuality(null, settled[3].reason?.message);
  if (settled[4].status === 'fulfilled') {
    renderDecisionEvidenceChanges(settled[4].value.data, settled[4].value.reason);
    try { localStorage.setItem(seenKey, new Date().toISOString()); } catch (_) { /* 存储不可用时不阻断页面 */ }
  } else renderDecisionEvidenceChanges(null, settled[4].reason?.message || '变化接口暂不可用');
  const privateOffset = publicCalls.length;
  if (!window.mm_isGuest) {
    if (settled[privateOffset]?.status === 'fulfilled') renderDecisionJournal(settled[privateOffset].value.data); else renderDecisionJournal([]);
    if (settled[privateOffset + 1]?.status === 'fulfilled') renderDecisionNegativeKnowledge(settled[privateOffset + 1].value.data); else renderDecisionNegativeKnowledge([]);
    if (settled[privateOffset + 2]?.status === 'fulfilled') renderDecisionPortfolio(settled[privateOffset + 2].value.data, settled[privateOffset + 2].value.reason); else renderDecisionPortfolio(null, settled[privateOffset + 2]?.reason?.message);
    if (settled[privateOffset + 3]?.status === 'fulfilled') renderDecisionWorkspaces(settled[privateOffset + 3].value.data); else renderDecisionWorkspaces([]);
  }
  const usable = settled.filter(item => item.status === 'fulfilled').length;
  if (context) context.innerHTML = `<b>${safeNewsText(marketResearchLabel(market))}</b> / ${safeNewsText(instrument || '未选择标的')} · ${usable}/${settled.length} 个研究域可用 · 更新时间 ${safeNewsText(new Date().toLocaleTimeString())}`;
}

async function retryDecisionSources() {
  try {
    await decisionFetchJson('/api/evidence/source-health/retry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: activeMarketScope }) });
    showToast('数据源已重新检查', 'success');
    loadDecisionIntelligence();
  } catch (error) { showToast(error.message, 'error'); }
}

async function generateDueDecisionReviews() {
  try {
    const body = await decisionFetchJson('/api/decisions/review-due', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: activeMarketScope }) });
    showToast(body.data?.drafts?.length ? `已生成 ${body.data.drafts.length} 份人工确认草稿` : (body.reason || '暂无到期决策'), body.data?.drafts?.length ? 'success' : 'info');
    loadDecisionIntelligence();
  } catch (error) { showToast(error.message, 'error'); }
}

async function runDecisionScenario(id) {
  const result = document.getElementById('decision-scenario-result');
  if (result) result.innerHTML = '<div class="empty-tip">正在运行确定性压力测试...</div>';
  try {
    const body = await decisionFetchJson('/api/scenarios/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: activeMarketScope, scenarioId: id }) });
    const impact = body.data.impact;
    if (result) result.innerHTML = `<div style="padding:9px;border-radius:10px;background:var(--bg-secondary);font-size:11px;"><b>影响 ${Number(impact.change).toFixed(2)}</b><br>测试前 $${Number(impact.totalValueBefore).toFixed(2)} → 测试后 $${Number(impact.totalValueAfter).toFixed(2)}<br><small style="color:var(--text-secondary);">${safeNewsText(body.data.disclaimer)}</small></div>`;
  } catch (error) { if (result) result.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message)}</div>`; }
}

async function saveDecisionScenarioUi() {
  const name = document.getElementById('decision-scenario-name')?.value.trim();
  const target = document.getElementById('decision-scenario-target')?.value.trim();
  const kind = document.getElementById('decision-scenario-kind')?.value;
  const value = Number(document.getElementById('decision-scenario-value')?.value);
  if (!name || !target || !kind || !Number.isFinite(value)) return showToast('请填写情景名称、目标和数值', 'error');
  try {
    await decisionFetchJson('/api/scenarios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: `custom-${Date.now()}`, name, market: activeMarketScope, shocks: [{ target, kind, value }] }) });
    showToast('自定义情景已保存', 'success');
    loadDecisionIntelligence();
  } catch (error) { showToast(error.message, 'error'); }
}

async function saveDecisionRecordUi() {
  const instrument = decisionScopeInstrument();
  if (!instrument) return showToast('请先从右侧选择标的', 'error');
  const thesis = document.getElementById('decision-thesis')?.value.trim();
  const invalidValue = Number(document.getElementById('decision-invalid-value')?.value);
  if (!thesis || !Number.isFinite(invalidValue)) return showToast('请填写假设和失效值', 'error');
  const horizon = new Date(Date.now() + 30 * 86400000).toISOString();
  try {
    await decisionFetchJson('/api/decisions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market: activeMarketScope, instrument, direction: 'long', thesis, counterEvidence: String(document.getElementById('decision-counter')?.value || '').split(',').map(item => item.trim()).filter(Boolean), invalidation: { field: document.getElementById('decision-invalid-field')?.value || 'price', operator: document.getElementById('decision-invalid-op')?.value || 'lt', value: invalidValue }, horizonAt: horizon, evidenceIds: window.mm_decisionEvidenceIds || [] }) });
    showToast('决策和当前证据引用已保存', 'success');
    loadDecisionIntelligence();
  } catch (error) { showToast(error.message, 'error'); }
}

const portfolioHeaderAlias = {
  instrument: 'instrument', symbol: 'instrument', code: 'instrument', ticker: 'instrument', 标的: 'instrument', 代码: 'instrument',
  market: 'market', 市场: 'market', scope: 'market',
  quantity: 'quantity', qty: 'quantity', shares: 'quantity', 数量: 'quantity', 仓位: 'quantity',
  price: 'price', cost: 'price', 价格: 'price', 成本价: 'price',
  currency: 'currency', ccy: 'currency', 币种: 'currency',
  sector: 'sector', 行业: 'sector', factor: 'factor', 因子: 'factor',
};

function parsePortfolioCsv(text) {
  const rows = String(text || '').split(/\r?\n/).filter(line => line.trim()).map(line => {
    const cells = []; let value = ''; let quoted = false;
    for (let i = 0; i < line.length; i += 1) { const char = line[i]; if (char === '"' && line[i + 1] === '"' && quoted) { value += '"'; i += 1; } else if (char === '"') quoted = !quoted; else if (char === ',' && !quoted) { cells.push(value.trim()); value = ''; } else value += char; }
    cells.push(value.trim()); return cells;
  });
  if (rows.length < 2) return [];
  const headers = rows[0].map(item => portfolioHeaderAlias[String(item || '').trim().toLowerCase()] || '');
  return rows.slice(1).map(cells => Object.fromEntries(headers.map((header, index) => [header, ['quantity', 'price'].includes(header) ? Number(cells[index]) : cells[index]]).filter(([header]) => header)));
}

function renderPortfolioImportPreview(body, pendingRows = []) {
  const result = document.getElementById('portfolio-import-result');
  if (!result) return;
  const accepted = body.data?.accepted || [];
  const rejected = body.data?.rejected || [];
  window.mm_pendingPortfolioRows = pendingRows.length ? accepted : [];
  result.innerHTML = `<div style="font-size:10px;color:${accepted.length ? 'var(--green)' : 'var(--red)'};">字段映射已完成 · 通过 ${accepted.length} 条 · 拒绝 ${rejected.length} 条${rejected.slice(0, 3).map(item => `<br>${safeNewsText(item.reason)}`).join('')}</div>${accepted.length ? `<button class="tab active" type="button" style="margin-top:7px;" onclick="commitPortfolioCsv()">确认写入 ${accepted.length} 条</button>` : ''}`;
}

async function previewPortfolioCsv() {
  const result = document.getElementById('portfolio-import-result');
  try {
    const rows = parsePortfolioCsv(document.getElementById('portfolio-csv-input')?.value);
    if (!rows.length) throw new Error('CSV 没有可校验的数据行');
    const body = await fetch('/api/portfolio/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows, commit: false }) }).then(response => response.json());
    renderPortfolioImportPreview(body, rows);
  } catch (error) { if (result) result.innerHTML = `<div style="font-size:10px;color:var(--red);">${safeNewsText(error.message)}</div>`; }
}

async function commitPortfolioCsv() {
  const rows = Array.isArray(window.mm_pendingPortfolioRows) ? window.mm_pendingPortfolioRows : [];
  if (!rows.length) return showToast('没有待确认的仓位记录', 'error');
  try {
    const body = await fetch('/api/portfolio/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows, commit: true }) }).then(response => response.json());
    window.mm_pendingPortfolioRows = [];
    const result = document.getElementById('portfolio-import-result');
    if (result) result.innerHTML = `<div style="font-size:10px;color:${body.data?.accepted?.length ? 'var(--green)' : 'var(--red)'};">已写入 ${body.data?.accepted?.length || 0} 条 · 拒绝 ${body.data?.rejected?.length || 0} 条</div>`;
    if (body.data?.accepted?.length) { showToast(`已写入 ${body.data.accepted.length} 条仓位`, 'success'); loadDecisionIntelligence(); }
  } catch (error) { showToast(error.message, 'error'); }
}

async function saveCurrentDecisionWorkspace() {
  const name = document.getElementById('saved-workspace-name')?.value.trim();
  if (!name) return showToast('请填写工作区名称', 'error');
  try {
    await decisionFetchJson('/api/workspaces', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, market: activeMarketScope, workspace: 'decision-intelligence', instrument: decisionScopeInstrument() || undefined, timeframe: window.stockKlinePeriod || window.bnInterval || undefined, filters: window.mm_screenerState?.filters || {}, layers: Object.entries(window.stockKlineLayerState || {}).filter(([, enabled]) => enabled).map(([layer]) => layer), compare: String(document.getElementById('market-compare-ids')?.value || '').split(',').map(item => item.trim()).filter(Boolean), layout: { rightLibraryCollapsed: document.body.classList.contains('sidebar-collapsed') } }) });
    showToast('工作区已保存', 'success');
    loadDecisionIntelligence();
  } catch (error) { showToast(error.message, 'error'); }
}

async function shareDecisionWorkspace(id) {
  try {
    const body = await decisionFetchJson(`/api/workspaces/${encodeURIComponent(id)}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const url = `${location.origin}/?sharedWorkspace=${encodeURIComponent(body.data.id)}`;
    await navigator.clipboard?.writeText(url).catch(() => null);
    showToast('只读分享链接已生成并复制', 'success');
  } catch (error) { showToast(error.message, 'error'); }
}

function restoreDecisionWorkspace(id) {
  const saved = (window.mm_savedDecisionWorkspaces || []).find(item => item.id === id);
  if (!saved) return;
  setMarketScope(saved.market, { openTab: false });
  activeWorkspaceId = 'decision-intelligence';
  currentInstrumentId = saved.instrument || null;
  syncWorkspaceContextUrl();
  renderWorkspaceSidebar();
  showTab('research', null, { scopeAlreadySynced: true });
  applyWorkspaceView();
  if (saved.layout?.rightLibraryCollapsed !== document.body.classList.contains('sidebar-collapsed')) toggleSidebar();
  loadDecisionIntelligence();
}
async function restoreSharedWorkspaceFromUrl() {
  const id = new URLSearchParams(location.search).get('sharedWorkspace');
  if (!id) return;
  try {
    const body = await decisionFetchJson(`/api/workspaces/shared/${encodeURIComponent(id)}`);
    const saved = body.data;
    activeMarketScope = saved.market;
    activeWorkspaceId = saved.workspace;
    currentInstrumentId = saved.instrument || null;
    renderNavigationState();
    syncWorkspaceContextUrl();
    const tab = workspaceTabFor(activeWorkspaceId);
    if (tab) showTab(tab, null, { scopeAlreadySynced: true });
    if (activeWorkspaceId === 'decision-intelligence') loadDecisionIntelligence();
    showToast('已打开只读工作区快照', 'success');
  } catch (error) { showToast(error.message, 'error'); }
}
async function loadOpsConsole() {
  const jobsEl = document.getElementById('ops-jobs');
  const overviewEl = document.getElementById('ops-overview');
  if (!jobsEl || !overviewEl) return;
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  if (!canReadPrivate) {
    overviewEl.innerHTML = '<div class="empty-tip">访客模式不读取私有运维状态。</div>';
    jobsEl.innerHTML = '<div class="empty-tip">登录后查看任务、诊断和数据源运行状态。</div>';
    const diagnosticsEl = document.getElementById('runtime-diagnostics');
    renderPrivateWidgetLocked(diagnosticsEl, '访客模式不读取私有运行诊断。');
    return;
  }
  jobsEl.innerHTML = '<div class="empty-tip">正在读取自动化状态...</div>';
  const diagnosticsEl = document.getElementById('runtime-diagnostics');
  if (diagnosticsEl) fetch(`/api/diagnostics?market=${encodeURIComponent(['stocks','options','crypto','prediction'].includes(activeMarketScope) ? activeMarketScope : '')}`, { cache: 'no-store' }).then(response => response.json()).then(body => {
    if (!body.success) throw new Error(body.error || '诊断不可用');
    const d = body.data;
    diagnosticsEl.innerHTML = `<div style="display:flex;justify-content:space-between;gap:8px;"><strong>🩺 运行诊断</strong><span style="font-size:10px;color:var(--text-secondary);">${safeNewsText(d.generatedAt)}</span></div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:7px;margin-top:9px;">${commandMetric('数据库', d.storage?.ok ? '正常' : '异常', d.storage?.detail || '')}${commandMetric('数据源', `${d.sources?.online || 0}/${d.sources?.total || 0}`, '在线')}${commandMetric('数据湖', `${d.dataLake?.partitionCount || 0} 分区`, `${Number(d.dataLake?.usagePercent || 0).toFixed(1)}% · ${d.dataLake?.quotaState || 'unknown'}`)}${commandMetric('恢复演练', d.recoveryDrill?.status === 'passed' ? '通过' : d.recoveryDrill?.status || '未执行', d.recoveryDrill?.completedAt || d.recoveryDrill?.reason || '仅隔离副本演练')}${commandMetric('Telegram', d.telegram?.pollingRunning ? '轮询中' : d.telegram?.configured ? '已配置' : '未配置', '不显示密钥')}${commandMetric('真实交易', '永久关闭', safeNewsText(d.realTrading))}</div>`;
    if(d.reliabilityDrill){const drill=document.createElement('details');drill.setAttribute('data-build-reliability-drill','');drill.innerHTML='<summary>构建隔离夹具演练 · '+safeNewsText(d.reliabilityDrill.dataStatus)+'</summary><p>'+safeNewsText(d.reliabilityDrill.reason)+'</p><p>通过检查 '+safeNewsText(d.reliabilityDrill.tests)+' · 完成 '+safeNewsText(d.reliabilityDrill.completedAt||'未提供')+'</p>';diagnosticsEl.append(drill);}
  }).catch(error => { diagnosticsEl.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message)}</div>`; });
  try {
    const res = await fetch('/api/ops', { cache: 'no-store' });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || '自动化状态读取失败');
    const d = body.data;
    const o = d.overview;
    overviewEl.innerHTML = [commandMetric('任务总数', o.totalJobs, '已启用 ' + o.enabledJobs), commandMetric('累计运行', o.totalRuns, '全部记录'), commandMetric('失败次数', o.failedRuns, '需要复核', o.failedRuns ? 'var(--red)' : 'var(--green)')].join('');
    jobsEl.innerHTML = d.jobs.map(job => { const color = job.lastStatus === 'FAILED' ? 'var(--red)' : job.lastStatus === 'WARNING' ? 'var(--yellow)' : job.lastStatus === 'SUCCESS' ? 'var(--green)' : 'var(--text-secondary)'; return `<div class="glass-card" style="padding:16px;border-radius:17px;"><div style="display:flex;justify-content:space-between;gap:8px;"><strong>${safeNewsText(job.nameZh)}</strong><span style="font-size:10px;color:${color};">${safeNewsText(job.lastStatus)}</span></div><p style="font-size:11.5px;color:var(--text-secondary);line-height:1.55;">${safeNewsText(job.descriptionZh)}</p><div style="font-size:10.5px;color:var(--text-secondary);">${safeNewsText(job.cadenceZh)} · ${safeNewsText(job.lastMessage)}</div><button class="tab active" onclick="runOpsJob('${safeNewsText(job.id)}')" style="margin-top:12px;padding:7px 12px;">▶ 立即运行</button></div>`; }).join('');
  } catch (error) { jobsEl.innerHTML = `<div class="empty-tip" style="color:var(--red);">${safeNewsText(error.message)}</div>`; }
}
async function runOpsJob(jobId) {
  showToast('正在运行自动化任务...', 'info');
  const res = await fetch(`/api/ops/run/${encodeURIComponent(jobId)}`, { method: 'POST' });
  const body = await res.json();
  showToast(body.success ? body.data.message : (body.error || '自动化任务失败'), body.success ? 'success' : 'error', 3500);
  loadOpsConsole();
  if (activeWorkspaceId === 'overview') loadCommandCenter();
}
async function loadAll(retryCount = 0, forceCategories = false) {
  if (!['overview', 'prediction', 'watchlist'].includes(activeMarketScope)) {
    loadBalance();
    loadWallet();
    return;
  }
  loadOverview();
  if (activeMarketScope === 'overview') loadCrossAssetCorrelation();
  loadMovers();
  loadBalance();
  loadWallet();
  await loadCategories(retryCount || 0, forceCategories);
}
async function refresh() {
  showToast("正在刷新...", "info");
  try {
    await loadAll(undefined, true);
    loadMarketOverview();
    loadResearchBriefing();
    if (selectedCategory) {
      await loadCategoryOrderbooks(selectedCategory);
      renderOutcomes();
    }
    showToast("刷新完成", "success");
  } catch(e) {
    showToast("刷新失败", "error");
  }
}
async function loadCategories(retryCount = 0, force = false) {
  document.getElementById('loading').style.display = 'block';
  document.getElementById('categories-list').innerHTML = '';
  // Never merge new categories with stale odds/stats from the previous poll.
  categoryStatsCache = {};
  categoryOddsCache = {};
  orderbooksCache = {};
  categoryCardLoads.clear();
  try {
    const res = await fetch('/api/categories' + (force ? '?refresh=1' : ''), { cache: 'no-store' });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
    categoriesData = data.data;
    // Render immediately without waiting for stats
    renderCategories();
    document.getElementById('loading').style.display = 'none';
    // Load only visible cards now; scrolling loads the rest on demand.
    observeCategoryCards();
  } catch (err) {
    if (/authorization failed|API Error 401|unauthorized/i.test(err.message)) {
      showToast('Predict.fun 数据源授权不可用，其他市场数据仍会继续加载', 'warning');
      document.getElementById('loading').style.display = 'none';
      return;
    }
    // Auto-retry on rate limit
    const isRateLimit = err.message.includes("\u8BF7\u6C42\u9891\u7387\u9650\u5236") || err.message.includes('429');
    if (isRateLimit && retryCount < 2) {
      showToast("\u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41\uFF0C5 \u79D2\u540E\u91CD\u8BD5...", 'warning');
      setTimeout(() => loadCategories(retryCount + 1), 5000);
      return;
    }
    showToast(err.message, 'error');
    document.getElementById('loading').style.display = 'none';
  }
}
let categoryCardObserver = null;
const categoryCardLoads = new Map();
async function fetchJsonOrNull(url) {
  try {
    const response = await fetch(url);
    return await response.json();
  } catch { return null; }
}
async function runLimited(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}
async function loadCategoryCardStats(category) {
  if (!category || categoryCardLoads.has(category.id)) return categoryCardLoads.get(category.id);
  categoryStatsCache[category.id] = categoryStatsCache[category.id] || { volume: 0, liquidity: 0 };
  categoryOddsCache[category.id] = categoryOddsCache[category.id] || [];
  const task = runLimited(category.markets, 5, async (market) => {
    const [statsPayload, bookPayload] = await Promise.all([
      fetchJsonOrNull(`/api/markets/${market.id}/stats`),
      fetchJsonOrNull(`/api/markets/${market.id}/orderbook`)
    ]);
    if (statsPayload?.success) {
      categoryStatsCache[category.id].volume += statsPayload.data.volumeTotalUsd || 0;
      categoryStatsCache[category.id].liquidity += statsPayload.data.totalLiquidityUsd || 0;
    }
    if (bookPayload?.success) {
      orderbooksCache[market.id] = bookPayload.data;
      const book = bookPayload.data;
      let odds = null;
      if (book.bids.length && book.asks.length) odds = (book.bids[0][0] + book.asks[0][0]) / 2;
      else if (book.asks.length) odds = book.asks[0][0];
      else if (book.bids.length) odds = book.bids[0][0];
      if (!categoryOddsCache[category.id].some(item => item.market.id === market.id)) {
        categoryOddsCache[category.id].push({ market, odds });
      }
    }
    updateCategoryCard(category.id);
  });
  categoryCardLoads.set(category.id, task);
  try { await task; } finally { updateCategoryCard(category.id); }
}
function observeCategoryCards() {
  if (!('IntersectionObserver' in window)) {
    categoriesData.slice(0, 6).forEach(loadCategoryCardStats);
    return;
  }
  if (!categoryCardObserver) {
    categoryCardObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries.slice(0, 2)) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const category = categoriesData.find(item => String(item.id) === entry.target.dataset.categoryId);
        if (category) loadCategoryCardStats(category);
      }
    }, { rootMargin: '260px' });
  }
  document.querySelectorAll('.category-card[data-category-id]').forEach(card => {
    categoryCardObserver.observe(card);
  });
}
async function loadBalance() {
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  if (!canReadPrivate) return;
  try {
    const res = await fetch('/api/balance');
    const data = await res.json();
    if (data.success && data.data) {
      // Show actual USDT balance in header
      const usdtBal = parseFloat(data.data.usdtFormatted || '0');
      document.getElementById('balance-display').textContent = '$' + usdtBal.toFixed(2);
    } else {
      document.getElementById('balance-display').textContent = '$0.00';
    }
  } catch (err) {
    document.getElementById('balance-display').textContent = '$0.00';
  }
}
async function loadWallet() {
  const auth = await waitForDashboardAuthState();
  const canReadPrivate = window.mm_isLoggedIn === true && !window.mm_isGuest && privateDashboardSessionReady(auth);
  if (!canReadPrivate) return;
  try {
    const res = await fetch('/api/wallet');
    const data = await res.json();
    if (data.success) {
      const a = data.data.address;
      const info = data.data;
      // Show address with type indicator
      let label = a.slice(0, 6) + '...' + a.slice(-4);
      if (info.usingPredictAccount) {
        label = '🔐 ' + label;
      }
      document.getElementById('wallet-address').textContent = label;
      // Set BscScan link
      document.getElementById('wallet-link').href = 'https://bscscan.com/address/' + a;
      // Set tooltip with full info
      let tooltip = '地址：' + a;
      if (info.usingPredictAccount) {
        tooltip += '\n类型：Predict 账户（智能钱包）';
        tooltip += '\nEOA: ' + info.eoaAddress;
      } else {
        tooltip += '\n类型：EOA（直接钱包）';
      }
      tooltip += '\n点击在 BscScan 查看';
      document.getElementById('wallet-link').title = tooltip;
    }
  } catch (err) {}
}
function categoryCardHtml(cat) {
    const numOutcomes = cat.markets.length;
    const isBinary = numOutcomes === 1 && cat.markets[0].outcomes.length === 2;
    const stats = categoryStatsCache[cat.id] || { volume: 0, liquidity: 0 };
    const oddsData = categoryOddsCache[cat.id] || [];
    const startMs = new Date(cat.startsAt || '').getTime();
    const endMs = new Date(cat.endsAt || '').getTime();
    const nowMs = Date.now();
    let scheduleLabel = '开放中';
    let scheduleClass = '';
    let scheduleTime = '';
    if (Number.isFinite(endMs) && nowMs >= endMs) {
      scheduleLabel = '待结算';
      scheduleClass = 'schedule-settling';
      scheduleTime = `结束 ${formatBeijingDateTime(cat.endsAt)}`;
    } else if (Number.isFinite(endMs) && nowMs >= startMs) {
      scheduleLabel = '进行中';
      scheduleClass = 'schedule-live';
      scheduleTime = `结束 ${formatBeijingDateTime(cat.endsAt)}`;
    } else if (Number.isFinite(startMs)) {
      scheduleLabel = '即将开始';
      scheduleClass = 'schedule-upcoming';
      scheduleTime = `开始 ${formatBeijingDateTime(cat.startsAt)}`;
    }
    const scheduleHtml = `<span class="schedule-badge ${scheduleClass}">${scheduleLabel}</span>`;
    const scheduleDetail = scheduleTime ? `<div class="cat-schedule">${scheduleTime}</div>` : '';
    // Sort by odds descending to find favorite
    const sortedOdds = [...oddsData].filter((o) => o.odds !== null).sort((a, b) => b.odds - a.odds);
    const maxOdds = sortedOdds[0]?.odds || 0;
    let oddsHtml = '';
    if (sortedOdds.length > 0) {
      oddsHtml = '<div class="cat-odds">';
      // Show top 3 or all if less
      sortedOdds.slice(0, 3).forEach((item, idx) => {
        const isFavorite = item.odds === maxOdds;
        const pct = (item.odds * 100).toFixed(0);
        oddsHtml += `
              <div class="odds-chip ${isFavorite ? 'favorite' : ''}">
                <span class="name">${item.market.title}</span>
                <span class="pct">${pct}%</span>
              </div>
            `;
      });
      if (sortedOdds.length > 3) {
        oddsHtml += `<div class="odds-chip"><span class="name">+${sortedOdds.length - 3} 个更多</span></div>`;
      }
      oddsHtml += '</div>';
    }
    return `
          <div class="category-card ${selectedCategory?.id === cat.id ? 'selected' : ''}"
               data-category-id="${cat.id}" onclick="selectCategory(${cat.id})">
            <div class="cat-header">
              <div class="cat-title">${safeNewsText(cat.title)}</div>
              <div class="cat-badges">
                <span class="cat-badge">${isBinary ? '是/否' : numOutcomes + ' 个结果'}</span>
                ${scheduleHtml}
              </div>
            </div>
            <div class="cat-stats">
              <span>成交额：<strong>$${Math.round(stats.volume).toLocaleString()}</strong></span>
              <span>流动性：<strong>$${Math.round(stats.liquidity).toLocaleString()}</strong></span>
            </div>
            ${scheduleDetail}
            ${oddsHtml}
          </div>
        `;
}
function renderCategories() {
  document.getElementById('categories-list').innerHTML = categoriesData.map(categoryCardHtml).join('');
}
function updateCategoryCard(categoryId) {
  const category = categoriesData.find(item => String(item.id) === String(categoryId));
  const card = document.querySelector(`.category-card[data-category-id="${CSS.escape(String(categoryId))}"]`);
  if (!category || !card) return;
  const replacement = document.createRange().createContextualFragment(categoryCardHtml(category)).firstElementChild;
  if (replacement && categoryCardObserver) {
    categoryCardObserver.observe(replacement);
  }
  if (replacement) card.replaceWith(replacement);
}
async function selectCategory(catId) {
  // Prevent double-click while loading
  if (selectCategory._loading) return;
  selectCategory._loading = true;
  selectedCategory = categoriesData.find((c) => c.id === catId);
  if (!selectedCategory) { selectCategory._loading = false; return; }
  selectedMarket = null;
  showConditions = false;
  // Update selection highlight without re-rendering (prevents DOM detachment)
  document.querySelectorAll('.category-card').forEach(card => {
    card.classList.toggle('selected', card.getAttribute('onclick') === 'selectCategory(' + catId + ')');
  });
  document.getElementById('sidebar-title').textContent = selectedCategory.title;
  document.getElementById('sidebar-subtitle').textContent =
  selectedCategory.markets.length === 1 ? "\u4E8C\u5143\u5E02\u573A" : selectedCategory.markets.length + ' 个结果';
  document.getElementById('no-selection').style.display = 'none';
  document.getElementById('outcomes-container').style.display = 'block';
  document.getElementById('outcomes-container').innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  await loadCategoryOrderbooks(selectedCategory);
  renderOutcomes();
  selectCategory._loading = false;
}
async function loadCategoryOrderbooks(category) {
  const promises = category.markets.map((m) =>
  fetch(`/api/markets/${m.id}/orderbook`).
  then((r) => r.json()).
  then((data) => {if (data.success) orderbooksCache[m.id] = data.data;}).
  catch(() => {})
  );
  await Promise.all(promises);
}
function toggleConditions() {
  showConditions = !showConditions;
  renderOutcomes();
}
function renderOutcomes() {
  const container = document.getElementById('outcomes-container');
  let html = '';
  // Conditions button - show market description if available, fallback to category
  const firstMarket = selectedCategory.markets[0];
  const resolutionText = firstMarket?.description || selectedCategory.description;
  if (resolutionText) {
    html += `
          <button class="conditions-btn" onclick="toggleConditions()">
            📋 ${showConditions ? '隐藏' : '显示'} 结算条件
          </button>
          <div class="conditions-box ${showConditions ? 'show' : ''}">${resolutionText}</div>
        `;
  }
  html += "<div class=\"outcomes-section\"><div class=\"outcomes-title\">\u9009\u62E9\u7ED3\u679C</div>";
  html += selectedCategory.markets.map((m) => {
    const ob = orderbooksCache[m.id] || { bids: [], asks: [] };
    const isSelected = selectedMarket?.id === m.id;
    // Calculate YES and NO odds
    let yesOdds = null;
    if (ob.bids.length > 0 && ob.asks.length > 0) {
      yesOdds = (ob.bids[0][0] + ob.asks[0][0]) / 2;
    } else if (ob.asks.length > 0) {
      yesOdds = ob.asks[0][0];
    } else if (ob.bids.length > 0) {
      yesOdds = ob.bids[0][0];
    }
    const yesPct = yesOdds ? (yesOdds * 100).toFixed(0) : '-';
    const noPct = yesOdds ? (100 - yesOdds * 100).toFixed(0) : '-';
    return `
          <div class="outcome-card ${isSelected ? 'selected' : ''}" onclick="selectMarket(${m.id})">
            <div class="outcome-header">
              <span class="outcome-name">${m.title}</span>
              <div style="display:flex;gap:6px;">
                <span class="odds-chip" style="background:var(--green-light)"><span class="pct" style="color:var(--green)">看涨 ${yesPct}%</span></span>
                <span class="odds-chip" style="background:var(--red-light)"><span class="pct" style="color:var(--red)">看跌 ${noPct}%</span></span>
              </div>
            </div>
            <div class="orderbook-mini">
              <div class="ob-col asks">
                <h5>买入看涨（${ob.asks.length})</h5>
                ${ob.asks.length > 0 ? ob.asks.slice(0, 10).map((a) => `
                  <div class="ob-row">
                    <span class="price">${(a[0] * 100).toFixed(0)}¢</span>
                    <span class="size">${a[1].toFixed(0)}</span>
                  </div>
                `).join('') : '<div class="ob-empty">-</div>'}
              </div>
              <div class="ob-col bids">
                <h5>卖出看涨（${ob.bids.length})</h5>
                ${ob.bids.length > 0 ? ob.bids.slice(0, 10).map((b) => `
                  <div class="ob-row">
                    <span class="price">${(b[0] * 100).toFixed(0)}¢</span>
                    <span class="size">${b[1].toFixed(0)}</span>
                  </div>
                `).join('') : '<div class="ob-empty">-</div>'}
              </div>
            </div>
          </div>
        `;
  }).join('');
  html += '</div>';
  if (selectedMarket) {
    const ob = orderbooksCache[selectedMarket.id] || { bids: [], asks: [] };
    const isYes = tradeState.side === 'yes';
    // For YES: buy from asks, sell to bids
    // For NO: buy from bids (inverted), sell to asks (inverted)
    let buyOrders, sellOrders, defaultPrice;
    if (isYes) {
      // YES perspective: ASKS = buy prices, BIDS = sell prices
      buyOrders = ob.asks.slice(0, 8).map((a) => ({ price: a[0], size: a[1] }));
      sellOrders = ob.bids.slice(0, 8).map((b) => ({ price: b[0], size: b[1] }));
      defaultPrice = ob.asks[0]?.[0] || ob.bids[0]?.[0] || 0.5;
    } else {
      // NO perspective: invert prices (1 - price)
      // To buy NO, you sell YES (hit bids) - your cost = 1 - bid price
      // To sell NO, you buy YES (lift asks) - you receive = 1 - ask price
      buyOrders = ob.bids.slice(0, 8).map((b) => ({ price: 1 - b[0], size: b[1] }));
      sellOrders = ob.asks.slice(0, 8).map((a) => ({ price: 1 - a[0], size: a[1] }));
      defaultPrice = ob.bids[0] ? 1 - ob.bids[0][0] : ob.asks[0] ? 1 - ob.asks[0][0] : 0.5;
    }
    html += `
          <div class="trade-section">
            <div class="trade-title">下单目标： ${selectedMarket.title}</div>
            <div class="trade-orderbook">
              <div class="trade-ob-header">${isYes ? '看涨' : '看跌'}订单簿</div>
              <div class="orderbook-mini" style="margin-bottom:12px;">
                <div class="ob-col asks">
                  <h5 style="color:var(--green)">买入 ${isYes ? "看涨" : "看跌"}</h5>
                  ${buyOrders.length > 0 ? buyOrders.map((o) => `
                    <div class="ob-row">
                      <span class="price" style="color:var(--green)">${(o.price * 100).toFixed(0)}¢</span>
                      <span class="size">${o.size.toFixed(0)}</span>
                    </div>
                  `).join('') : '<div class="ob-empty">-</div>'}
                </div>
                <div class="ob-col bids">
                  <h5 style="color:var(--red)">卖出 ${isYes ? "看涨" : "看跌"}</h5>
                  ${sellOrders.length > 0 ? sellOrders.map((o) => `
                    <div class="ob-row">
                      <span class="price" style="color:var(--red)">${(o.price * 100).toFixed(0)}¢</span>
                      <span class="size">${o.size.toFixed(0)}</span>
                    </div>
                  `).join('') : '<div class="ob-empty">-</div>'}
                </div>
              </div>
            </div>
            <form class="trade-form" onsubmit="submitTrade(event)">
              <div class="form-row">
                <div class="form-label">方向</div>
                <div class="side-btns">
                  <button type="button" class="side-btn yes ${tradeState.side === 'yes' ? 'active' : ''}" onclick="setSide('yes')">看涨</button>
                  <button type="button" class="side-btn no ${tradeState.side === 'no' ? 'active' : ''}" onclick="setSide('no')">看跌</button>
                </div>
              </div>
              <div class="form-row">
                <div class="form-label">类型</div>
                <div class="type-btns">
                  <button type="button" class="type-btn ${tradeState.orderType === 'LIMIT' ? 'active' : ''}" onclick="setOrderType('LIMIT')">限价</button>
                  <button type="button" class="type-btn ${tradeState.orderType === 'MARKET' ? 'active' : ''}" onclick="setOrderType('MARKET')">市价</button>
                </div>
              </div>
              <div class="form-row" id="price-row" style="display:${tradeState.orderType === 'LIMIT' ? 'flex' : 'none'}">
                <div class="form-label">价格</div>
                <div class="input-group">
                  <input type="number" id="price-input" step="0.01" min="0.01" max="0.99" value="${defaultPrice.toFixed(2)}" oninput="updateSummary()">
                  <span class="input-suffix">$</span>
                </div>
              </div>
              <div class="form-row">
                <div class="form-label">份数</div>
                <div class="input-group">
                  <input type="number" id="qty-input" step="1" min="1" value="10" oninput="updateSummary()">
                  <span class="input-suffix">份</span>
                </div>
              </div>
              <div class="summary-box">
                <div class="summary-row">
                  <span class="label">每份价格</span>
                  <span class="value" id="sum-price">$${defaultPrice.toFixed(2)}</span>
                </div>
                <div class="summary-row">
                  <span class="label">份数</span>
                  <span class="value" id="sum-qty">10</span>
                </div>
                <div class="summary-row">
                  <span class="label">成本（你支付）</span>
                  <span class="value" id="sum-total">$${(defaultPrice * 10).toFixed(2)}</span>
                </div>
                <div class="summary-row" style="border-top:1px solid var(--border);margin-top:6px;padding-top:6px;">
                  <span class="label">如果获胜</span>
                  <span class="value" style="color:var(--green)" id="sum-payout">$10.00</span>
                </div>
                <div class="summary-row total" style="background:var(--green-light);margin:-8px;margin-top:8px;padding:10px;border-radius:6px;">
                  <span class="label" style="color:var(--green)">潜在利润</span>
                  <span class="value" style="color:var(--green)" id="sum-profit">+$${(10 - defaultPrice * 10).toFixed(2)}</span>
                </div>
              </div>
              <button type="submit" class="submit-btn ${tradeState.side}" id="submit-btn">
                买入 ${tradeState.side === "yes" ? "看涨" : "看跌"}
              </button>
            </form>
          </div>
        `;
  }
  container.innerHTML = html;
}
function selectMarket(marketId) {
  selectedMarket = selectedCategory.markets.find((m) => m.id === marketId);
  setWorkspaceInstrument(selectedMarket ? String(selectedMarket.id) : '');
  tradeState.side = 'yes';
  renderOutcomes();
}
function setSide(side) {tradeState.side = side;renderOutcomes();}
function setOrderType(type) {tradeState.orderType = type;renderOutcomes();}
function updateSummary() {
  const price = parseFloat(document.getElementById('price-input')?.value) || 0;
  const qty = parseInt(document.getElementById('qty-input')?.value) || 0;
  const cost = price * qty;
  const payout = qty * 1; // Each share pays $1 if you win
  const profit = payout - cost;
  if (document.getElementById('sum-price')) {
    document.getElementById('sum-price').textContent = '$' + price.toFixed(2);
    document.getElementById('sum-qty').textContent = qty;
    document.getElementById('sum-total').textContent = '$' + cost.toFixed(2);
    document.getElementById('sum-payout').textContent = '$' + payout.toFixed(2);
    document.getElementById('sum-profit').textContent = '+$' + profit.toFixed(2);
  }
}
async function submitTrade(e) {
  e.preventDefault();
  if (!selectedMarket) return;
  const btn = document.getElementById('submit-btn');
  btn.disabled = true;
  btn.textContent = '处理中...';
  try {
    const side = tradeState.side === 'yes' ? 0 : 1;
    const res = await fetch('/api/trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        marketId: selectedMarket.id,
        side: side,
        outcomeIndex: 0,
        orderType: tradeState.orderType,
        price: parseFloat(document.getElementById('price-input').value),
        quantity: parseInt(document.getElementById('qty-input').value)
      })
    });
    const data = await res.json();
    if (data.success) {
      showToast("\u8BA2\u5355\u5DF2\u63D0\u4EA4\uFF01", 'success');
      loadBalance();
      await loadCategoryOrderbooks(selectedCategory);
      renderOutcomes();
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    showToast('错误：' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = `买入 ${tradeState.side === "yes" ? "看涨" : "看跌"}`;
  }
}
const DASHBOARD_COLLAPSE_KEY = 'moneymoney-dashboard-collapse-v1';
function readDashboardCollapseState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DASHBOARD_COLLAPSE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}
function writeDashboardCollapseState(key, open) {
  const state = readDashboardCollapseState();
  state[key] = !!open;
  localStorage.setItem(DASHBOARD_COLLAPSE_KEY, JSON.stringify(state));
}
function initializeDashboardCollapses() {
  const state = readDashboardCollapseState();
  document.querySelectorAll('.dash-collapse[data-collapse-key]').forEach(section => {
    if (section.dataset.collapseInitialized === 'true') return;
    section.dataset.collapseInitialized = 'true';
    const key = section.dataset.collapseKey;
    if (!section.classList.contains('workspace-panel-flat') && Object.prototype.hasOwnProperty.call(state, key)) section.open = !!state[key];
    section.addEventListener('toggle', () => {
      if (section.classList.contains('workspace-panel-flat') && !section.open) {
        section.open = true;
        return;
      }
      writeDashboardCollapseState(key, section.open);
      if (section.open && (document.getElementById('stocks-tab')?.classList.contains('active') || document.getElementById('macro-tab')?.classList.contains('active'))) {
        runStockSectionOnce(key);
      }
    });
  });
}
// Stock dashboards used to fire 25+ research calls at once. Collapsed panels no
// longer fetch until opened, and open panels are staggered to avoid queueing.
const STOCK_SECTION_LOADERS = {
  'stocks-market': [loadStockQuotes, loadGlobalMetrics, loadMacroCalendar, loadStockKline],
  'stocks-insider': [() => loadInsiderRadar()],
  'stocks-institutional': [() => loadInstitutionalOwnership()],
  'stocks-guru-holdings': [() => loadGuruHoldings()],
  'stocks-analyst': [() => loadAnalystConsensus()],
  'stocks-fundamentals': [() => loadFundamentalQuality()],
  'stocks-breadth': [loadMarketBreadth],
  'stocks-short-interest': [() => loadShortInterest()],
  'stocks-global-spot': [loadGlobalMacroSpot],
  'stocks-macro': [loadMacroIndicators, loadStablecoinLiquidity, loadEconomicIndicators, loadTreasuryYields],
  'stocks-calendar': [loadEarningsCalendar, loadMacroCalendar, loadMarketSentiment, loadCotRadar],
  'stocks-defi': [loadDefiData, loadCryptoNews, loadChainTVL, loadVolumeRanking, loadDefiYields, loadDecryptNews, loadBtcMagNews],
};
const loadedStockSections = new Set();
let stockSectionTimer = 0;
function scopedStockLoaders(key) {
  if (document.getElementById('macro-tab')?.classList.contains('active')) {
    return key === 'stocks-global-spot' ? [loadGlobalMacroSpot]
      : key === 'stocks-macro' ? [loadMacroIndicators, loadStablecoinLiquidity, loadEconomicIndicators, loadTreasuryYields]
        : key === 'stocks-calendar' ? [loadEarningsCalendar, loadMacroCalendar, loadMarketSentiment, loadCotRadar] : [];
  }
  if (key === 'stocks-market') return activeMarketScope === 'overview' ? [loadStockQuotes, loadGlobalMetrics, loadMacroCalendar] : activeMarketScope === 'stocks' ? [() => loadStockQuotes({ refreshChart: !(activeWorkspaceId === 'stock-quotes' && currentInstrumentId) })] : [];
  if (key === 'stocks-macro') return activeMarketScope === 'crypto' ? [loadMacroIndicators, loadStablecoinLiquidity] : activeMarketScope === 'overview' ? [loadMacroIndicators, loadStablecoinLiquidity, loadEconomicIndicators, loadTreasuryYields] : ['stocks', 'options'].includes(activeMarketScope) ? [loadMacroIndicators, loadEconomicIndicators, loadTreasuryYields] : [];
  if (key === 'stocks-calendar') return activeMarketScope === 'crypto' ? [loadMarketSentiment] : ['stocks', 'options'].includes(activeMarketScope) ? [loadEarningsCalendar, loadMacroCalendar, loadCotRadar] : activeMarketScope === 'overview' ? [loadEarningsCalendar, loadMacroCalendar, loadMarketSentiment, loadCotRadar] : [];
  if (key === 'stocks-defi') return ['crypto', 'overview'].includes(activeMarketScope) ? STOCK_SECTION_LOADERS[key] : [];
  return ['stocks', 'overview'].includes(activeMarketScope) ? STOCK_SECTION_LOADERS[key] || [] : [];
}
function runStockSectionOnce(key) {
  const section = document.querySelector(`#stocks-tab .dash-collapse[data-collapse-key="${key}"], #macro-tab .dash-collapse[data-collapse-key="${key}"]`);
  if (!section || section.hidden || (!section.closest('#macro-tab') && !scopeAllowsView(section.dataset.marketScopes))) return;
  const cacheKey = `${activeMarketScope}:${key}`;
  const loaders = scopedStockLoaders(key);
  if (!loaders.length || loadedStockSections.has(cacheKey)) return;
  loadedStockSections.add(cacheKey);
  loaders.forEach(loader => { try { loader(); } catch (e) {} });
}
function queueOpenStockSections() {
  clearTimeout(stockSectionTimer);
  let delay = 0;
  for (const section of document.querySelectorAll('#stocks-tab .dash-collapse[data-collapse-key], #macro-tab .dash-collapse[data-collapse-key]')) {
    const cacheKey = `${activeMarketScope}:${section.dataset.collapseKey}`;
    if (!section.open || section.hidden || (!section.closest('#macro-tab') && !scopeAllowsView(section.dataset.marketScopes)) || loadedStockSections.has(cacheKey)) continue;
    setTimeout(() => runStockSectionOnce(section.dataset.collapseKey), delay);
    delay += 140;
  }
}
function setAllDashboardCollapses(open) {
  document.querySelectorAll('.dash-collapse[data-collapse-key]').forEach(section => {
    section.open = !!open;
    writeDashboardCollapseState(section.dataset.collapseKey, section.open);
  });
}
// --- Global Search ---
const globalSearchState = { items: [], active: 0, timer: null, request: 0, cache: new Map(), controller:null };
function globalSearchCommands() {
  const legacy = [
    { kind: 'page', title: '🌐 预测雷达', sub: '跨平台预测市场、共识与仓位研究', tab: 'radar', keywords: 'prediction radar forecast market 预测 市场 事件' },
    { kind: 'page', title: '📈 股票', sub: '美股、A股、港股与股票专属研究', tab: 'stocks', keywords: 'stock equity 美股 a股 港股 股票' },
    { kind: 'page', title: '🌍 宏观', sub: '跨市场宏观日历、指标与全球背景', tab: 'macro', keywords: 'macro global economy 宏观 经济 指标 日历' },
    { kind: 'page', title: '🏦 币安', sub: '现货、合约、资金费率与组合概览', tab: 'binance', keywords: 'binance crypto 币安 现货 合约 资金费率' },
    { kind: 'page', title: '🛡 风险总览', sub: '整体回撤、敞口、信号与环境风险', tab: 'risk', keywords: 'risk exposure drawdown 风险 回撤 敞口' },
    { kind: 'page', title: '📈 模拟盘', sub: '无风险的纸面交易和研究记录', tab: 'paper', keywords: 'paper trading simulation 模拟盘 纸面交易' },
    { kind: 'page', title: '📊 分析助手', sub: '综合信号、策略提醒和市场状态', tab: 'analysis', keywords: 'analysis assistant signal 分析 助手 信号' },
    { kind: 'page', title: '🎯 期权雷达', sub: '期权策略、波动率期限和风险提示', tab: 'options', keywords: 'option volatility vix 期权 波动率' },
    { kind: 'page', title: '📰 新闻情绪', sub: '加密新闻、市场叙事和情绪线索', tab: 'news', keywords: 'news sentiment narrative 新闻 情绪 叙事' },
    { kind: 'feature', title: '📅 今日研究简报', sub: '首页自动汇总重点机会、风险与校准', tab: 'markets', keywords: 'daily research briefing morning 简报 今日 研究' },
    { kind: 'feature', title: '🧮 预测仓位计算器', sub: '在预测雷达卡片中估算 YES / NO 研究仓位', tab: 'radar', keywords: 'position sizing kelly stake calculator 仓位 凯利 计算' },
    { kind: 'feature', title: '🧪 预测策略实验室', sub: '记录概率快照并复盘校准表现', tab: 'radar', keywords: 'forecast lab brier calibration 策略实验室 复盘 校准' },
    { kind: 'feature', title: '🏭 行业轮动雷达', sub: '11 个美股行业 ETF 的强弱与轮动', tab: 'stocks', keywords: 'sector rotation etf xlf xle 行业 轮动' },
    { kind: 'feature', title: '📅 宏观日历', sub: '重要经济事件、影响级别和时间表', tab: 'stocks', keywords: 'macro calendar economic cpi fomc 宏观 日历 经济' },
    { kind: 'feature', title: '📐 波动率期限', sub: 'VIX 期限结构和高低压环境识别', tab: 'stocks', keywords: 'vix term structure volatility 波动率 期限' },
    { kind: 'feature', title: '💱 外汇 / 商品 / 债券信号', sub: '汇率、黄金、原油和国债代理信号', tab: 'stocks', keywords: 'fx gold oil bond commodity 外汇 黄金 原油 债券' },
    { kind: 'feature', title: '🐋 巨鲸监测', sub: '链上大额动向和异常资金线索', tab: 'whales', keywords: 'whale onchain crypto 巨鲸 链上 大额' },
    { kind: 'feature', title: '🔔 预警中心', sub: '价格、信号与研究条件提醒', tab: 'alerts', keywords: 'alert notification warning 预警 提醒 通知' },
    { kind: 'feature', title: '📝 日志', sub: '交易、研究和系统操作记录', tab: 'journal', keywords: 'journal log history 日志 记录 历史' },
    { kind: 'feature', title: '⚙️ 设置', sub: '钱包、连接、数据源与偏好', tab: 'settings', keywords: 'settings wallet api source 设置 钱包 数据源' },
  ];
  const owner=window.mm_isLoggedIn===true&&window.mm_isGuest!==true,privateTabs=new Set(['paper','positions','orders','journal','settings','alerts']);
  const groups=workspaceNavigationState.get(activeMarketScope)?.groups||workspaceFallbackNavigation(activeMarketScope);
  const registered=groups.flatMap(group=>group.items).filter(item=>owner||!item.requiresAdmin&&!['paper','orders','positions','watchlist','research-lab','action-center','decision-intelligence'].includes(item.id)).map(item=>({kind:'workspace',workspace:item.id,title:item.label,sub:'当前市场工作区 · '+activeMarketScope,keywords:item.id+' '+item.label}));
  return [...registered,...legacy.filter(item=>owner||!privateTabs.has(item.tab))];
}
function globalSearchEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function globalSearchHighlight(text, query) {
  const safe = globalSearchEscape(text);
  const needle = String(query || '').trim();
  if (!needle) return safe;
  try {
    return safe.replace(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>');
  } catch {
    return safe;
  }
}
function globalSearchRecent() {
  try {
    const rows = JSON.parse(localStorage.getItem('moneymoneyGlobalSearch') || '[]');
    return Array.isArray(rows) ? rows.filter(Boolean).slice(0, 5) : [];
  } catch {
    return [];
  }
}
function saveGlobalSearchRecent(query) {
  const text = String(query || '').trim();
  if (text.length < 2) return;
  const rows = [text, ...globalSearchRecent().filter(item => item.toLowerCase() !== text.toLowerCase())].slice(0, 8);
  localStorage.setItem('moneymoneyGlobalSearch', JSON.stringify(rows));
}
function localGlobalSearch(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return globalSearchCommands()
    .map(item => {
      const haystack = `${item.title} ${item.sub} ${item.keywords}`.toLowerCase();
      const title = item.title.toLowerCase();
      const score = title.startsWith(q) ? 100 : title.includes(q) ? 78 : haystack.includes(q) ? 55 : 0;
      return score ? { ...item, score } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 7);
}
function renderGlobalSearchResults(groups, note = '') {
  const host = document.getElementById('global-search-results');
  if (!host) return;
  globalSearchState.items = groups.flatMap(group => group.items || []);
  globalSearchState.active = 0;
  if (!globalSearchState.items.length) {
    host.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-secondary);">${globalSearchEscape(note || '没有找到匹配结果')}</div>`;
    return;
  }
  let offset = 0;
  host.innerHTML = groups.map(group => {
    if (!group.items?.length) return '';
    const html = `<div class="global-search-group">${globalSearchEscape(group.label)}</div>` + group.items.map((item, index) => `
      <button class="global-search-item ${offset + index === 0 ? 'active' : ''}" data-index="${offset + index}" onclick="runGlobalSearchItem(${offset + index})">
        <span style="min-width:0;">
          <span class="global-search-title">${globalSearchHighlight(item.title, document.getElementById('global-search-input')?.value)}</span>
          <span class="global-search-sub">${globalSearchEscape(item.sub)}</span>
        </span>
        <span class="global-search-badge">${globalSearchEscape(item.badge)}</span>
      </button>`).join('');
    offset += group.items.length;
    return html;
  }).join('');
}
async function runGlobalSearchNow() {
  const query = document.getElementById('global-search-input')?.value?.trim() || '';
  const request = ++globalSearchState.request;
  globalSearchState.controller?.abort();globalSearchState.controller=new AbortController();const signal=globalSearchState.controller.signal;
  const scopeToken = marketScopeRequestToken();
  if (!query) {
    const recent = globalSearchRecent().map(text => ({
      kind: 'recent', title: text, sub: '最近搜索', badge: '历史',
      action: () => {
        document.getElementById('global-search-input').value = text;
        runGlobalSearchNow();
      }
    }));
    renderGlobalSearchResults([
      { label: '最近搜索', items: recent },
      { label: '快速前往', items: globalSearchCommands().slice(0, 6).map(item => ({ ...item, badge: '功能' })) },
    ]);
    return;
  }
  const searchScope = activeMarketScope === 'watchlist' ? 'overview' : activeMarketScope;
  const searchKey = `${searchScope}:${query.toLowerCase()}`;
  const privateMatch=query.match(/^(?:项目|实验|订单|记录|#)\s*(.+)$/),privateAllowed=window.mm_isLoggedIn===true&&window.mm_isGuest!==true&&['stocks','options','crypto','prediction'].includes(searchScope);
  const privatePromise=privateMatch&&privateAllowed?fetch('/api/workspace/records/search?'+new URLSearchParams({market:searchScope,q:privateMatch[1]}),{signal,cache:'no-store'}).then(response=>response.json()).catch(()=>({success:false,reason:'私人记录查询失败或已取消'})):Promise.resolve(null);
  const cached = globalSearchState.cache.get(searchKey);
  const unifiedPromise = privateMatch?Promise.resolve(null):cached?.unified ? Promise.resolve(cached.unified)
    : fetch('/api/instruments/search?q=' + encodeURIComponent(query) + '&scope=' + encodeURIComponent(searchScope), { signal,cache: 'no-store' }).then(res => res.json()).catch(() => null);
  renderGlobalSearchResults([{ label: '本机匹配', items: localGlobalSearch(query).map(item => ({ ...item, badge: item.kind === 'page' ? '页面' : '功能' })) }], '正在搜索...');
  const [unifiedBody,privateBody] = await Promise.all([unifiedPromise,privatePromise]);
  if (request !== globalSearchState.request || !isCurrentMarketScopeToken(scopeToken)) return;
  const instruments = unifiedBody?.success && Array.isArray(unifiedBody.data) ? unifiedBody.data.slice(0, 12) : [];
  const predictions = [];
  globalSearchState.cache.set(searchKey, { unified: unifiedBody });
  if (globalSearchState.cache.size > 60) globalSearchState.cache.delete(globalSearchState.cache.keys().next().value);
  const stockItems = instruments.map(item => ({
    kind: 'instrument',
    instrument:item,
    title: item.title,
    sub: `${item.id}${item.subtitle ? ' · ' + item.subtitle : ''}${item.price != null ? ' · ' + item.price : ''}`,
    badge: item.type === 'stock' ? '股票' : item.type === 'option'?'期权':item.type === 'crypto' ? '加密' : '预测',
    symbol: item.symbol,
    name: item.title,
    exchangeSymbol: item.symbol,
  }));
  const predictionItems = predictions.map(market => ({
    kind: 'prediction',
    title: market.titleZh || market.title,
    sub: `${market.platform} · 市场价 ${Math.round((market.yesPrice || 0) * 100)}% · 系统参考 ${Math.round((market.modelProbability || 0) * 100)}%`,
    badge: '预测',
    market,
  }));
  renderGlobalSearchResults([
    { label: '功能与页面', items: localGlobalSearch(query).map(item => ({ ...item, badge: item.kind === 'page' ? '页面' : '功能' })) },
    { label: privateBody?.success?'私人保存记录（非实时）':privateMatch?'私人查询：'+(privateBody?.reason||'需管理员登录并选择一个市场'):'',items:(privateBody?.success&&Array.isArray(privateBody.data)?privateBody.data:[]).map(row=>({kind:'record',title:row.kind==='project'?row.title:row.id,badge:row.kind==='project'?'研究项目':row.kind==='experiment'?'实验':'模拟订单',sub:(row.instrument||row.market)+' · '+(row.status||row.strategyVersion||'未关联'),action:()=>{
      if(window.mm_isGuest||!window.mm_isLoggedIn)return;
      if(row.kind==='project'){
        setMarketScope(row.market,{openTab:false});window.openWorkspace('research-lab');
        window.MoneyWorkspaceModules?.ensure('research').then(()=>{
          if(activeMarketScope!==row.market||activeWorkspaceId!=='research-lab')return;
          return window.MoneyResearchProjects?.open({market:row.market,id:row.id});
        }).catch(()=>window.showToast?.('项目详情加载失败，请在研究工作区重试','error'));
        return;
      }
      setMarketScope(row.market,{openTab:false});setWorkspaceInstrument(row.instrument);window.openWorkspace(row.kind==='experiment'?'research-lab':'orders');
      window.MoneyMoneyExperience?.createModal('保存记录摘要','<p>'+globalSearchEscape(row.id)+'</p><p>'+globalSearchEscape(row.instrument)+' · '+globalSearchEscape(row.status||'状态未提供')+'</p><p>策略版本 '+globalSearchEscape(row.strategyVersion||'未关联')+' · 记录时间 '+globalSearchEscape(row.updatedAt||'未知')+'</p><p>仅保存记录摘要；没有修改实验、账户或订单。使用当前工作区查看对应详情。</p>');
    }})) },
    { label: '统一标的', items: stockItems },
    { label: '预测市场', items: predictionItems },
  ]);
}
function globalSearchDebounce() {
  clearTimeout(globalSearchState.timer);
  globalSearchState.timer = setTimeout(runGlobalSearchNow, 180);
}
function openGlobalSearch() {
  const overlay = document.getElementById('global-search-overlay');
  const input = document.getElementById('global-search-input');
  if (!overlay || !input) return;
  overlay.classList.add('open');
  input.value = '';
  runGlobalSearchNow();
  setTimeout(() => input.focus(), 30);
}
function closeGlobalSearch() {
  document.getElementById('global-search-overlay')?.classList.remove('open');
}
function moveGlobalSearch(delta) {
  const items = globalSearchState.items;
  if (!items.length) return;
  globalSearchState.active = (globalSearchState.active + delta + items.length) % items.length;
  document.querySelectorAll('.global-search-item').forEach((node, index) => node.classList.toggle('active', index === globalSearchState.active));
  document.querySelector('.global-search-item.active')?.scrollIntoView({ block: 'nearest' });
}
async function runGlobalSearchItem(index) {
  const item = globalSearchState.items[Number(index)];
  if (!item) return;
  saveGlobalSearchRecent(document.getElementById('global-search-input')?.value || item.title);
  closeGlobalSearch();
  if(item.kind==='workspace'){window.openWorkspace(item.workspace);return;}
  if (typeof item.action === 'function') {
    item.action();
    return;
  }
  if (item.kind === 'instrument') {
    const instrumentScope = item.instrument?.type === 'stock' ? 'stocks' : item.instrument?.type === 'option'?'options':item.instrument?.type === 'crypto' ? 'crypto' : item.instrument?.type === 'prediction' ? 'prediction' : null;
    if (instrumentScope) setMarketScope(instrumentScope, { openTab: false });
    openUnifiedInstrument(item.instrument);
    return;
  }
  if (item.kind === 'stock') {
    setMarketScope('stocks', { openTab: false });
    showTab('stocks');
    setTimeout(() => {
      const result = { code: item.symbol, name: item.name, exchangeSymbol: item.exchangeSymbol };
      window._stockSearchResults = [result];
      const fakeNode = document.createElement('div');
      fakeNode.dataset.symbol = item.symbol;
      fakeNode.dataset.name = item.name;
      fakeNode.dataset.index = '0';
      selectStockResult(fakeNode);
    }, 120);
    return;
  }
  if (item.kind === 'prediction') {
    setMarketScope('prediction', { openTab: false });
    showTab('radar');
    const market = item.market || {};
    const query = (market.titleZh || market.title || '').slice(0, 42);
    setTimeout(() => {
      const input = document.getElementById('radar-search');
      if (input) input.value = query;
      loadPredictionRadar();
    }, 120);
    return;
  }
  showTab(item.tab || 'markets');
}
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openGlobalSearch();
    return;
  }
  const overlayOpen = document.getElementById('global-search-overlay')?.classList.contains('open');
  if (!overlayOpen) return;
  if (event.key === 'Escape') closeGlobalSearch();
  if (event.key === 'ArrowDown') { event.preventDefault(); moveGlobalSearch(1); }
  if (event.key === 'ArrowUp') { event.preventDefault(); moveGlobalSearch(-1); }
  if (event.key === 'Enter') { event.preventDefault(); runGlobalSearchItem(globalSearchState.active); }
});
// --- Grouped Navigation ---
function applyUiPreferences() {
  const root = document.documentElement;
  let density = 'comfortable', textSize = 'normal';
  try {
    density = localStorage.getItem('mm-ui-density') || density;
    textSize = localStorage.getItem('mm-ui-text-size') || textSize;
  } catch { /* Keep accessible defaults when storage is unavailable. */ }
  if (['comfortable', 'compact'].includes(density)) root.setAttribute('data-ui-density', density);
  else root.removeAttribute('data-ui-density');
  if (['normal', 'large'].includes(textSize)) root.setAttribute('data-ui-text', textSize);
  else root.removeAttribute('data-ui-text');
  return { density, textSize };
}

function saveUiPreference(key, value) {
  const allowed = key === 'mm-ui-density' ? ['comfortable', 'compact'] : key === 'mm-ui-text-size' ? ['normal', 'large'] : [];
  if (!allowed.includes(value)) return false;
  try { localStorage.setItem(key, value); } catch { return false; }
  applyUiPreferences();
  showToast('显示偏好已保存', 'success', 1400);
  return true;
}

function renderUiPreferencesForm() {
  let { density, textSize } = applyUiPreferences();
  if (!['comfortable', 'compact'].includes(density)) density = 'comfortable';
  if (!['normal', 'large'].includes(textSize)) textSize = 'normal';
  return `<div class="glass-card ui-preferences-card" aria-labelledby="ui-preferences-heading">
    <strong id="ui-preferences-heading">显示偏好</strong>
    <div class="ui-preferences-grid">
      <label for="ui-density">布局密度<select id="ui-density" onchange="saveUiPreference('mm-ui-density', this.value)">
        <option value="comfortable" ${density === 'comfortable' ? 'selected' : ''}>舒适</option>
        <option value="compact" ${density === 'compact' ? 'selected' : ''}>紧凑</option>
      </select></label>
      <label for="ui-text-size">文字大小<select id="ui-text-size" onchange="saveUiPreference('mm-ui-text-size', this.value)">
        <option value="normal" ${textSize === 'normal' ? 'selected' : ''}>标准</option>
        <option value="large" ${textSize === 'large' ? 'selected' : ''}>较大</option>
      </select></label>
    </div>
    <span class="ui-preferences-hint">只影响当前浏览器；主题颜色仍由顶部主题按钮控制。</span>
  </div>`;
}

function updateThemeButtons(theme) {
  const icon = theme === 'money' ? '🪙' : (theme === 'dark' ? '🌙' : '☀️');
  const title = theme === 'money' ? '纸醉金迷' : (theme === 'dark' ? '深色' : '浅色');

  const button = document.getElementById('theme-toggle');
  if (button) {
    button.textContent = icon;
    button.title = title;
    button.setAttribute('aria-label', title);
  }
}

function initTheme() {
  const saved = localStorage.getItem('mm-theme') || localStorage.getItem('theme');
  let current = saved || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  if (['light', 'dark', 'money'].indexOf(current) === -1) {
    current = 'light';
  }
  if (current === 'light') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', current);
  }
  localStorage.setItem('mm-theme', current);
  localStorage.setItem('theme', current);
  applyUiPreferences();
  updateThemeButtons(current);
}

function toggleTheme() {
  const root = document.documentElement;
  const current = root.getAttribute('data-theme') || 'light';
  let next = 'light';
  let msg = '☀️ 已切换到浅色主题';

  if (current === 'light') {
    next = 'dark';
    msg = '🌙 已切换到深色主题';
  } else if (current === 'dark') {
    next = 'money';
    msg = '🪙 已切换到纸醉金迷';
  }

  if (next === 'light') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', next);
  }
  localStorage.setItem('mm-theme', next);
  localStorage.setItem('theme', next);

  updateThemeButtons(next);
  if (typeof showToast === 'function') {
    showToast(msg, 'info', 1500);
  }
}
function showToast(message, type = 'info', durationMs = 2500) {
  const container = document.getElementById('mm-toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `mm-toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, durationMs);
}
const GUEST_ADMIN_TABS = new Set(['positions', 'orders', 'paper', 'journal', 'ops', 'settings']);
const MARKET_SCOPES = [
  { id: 'overview', label: '🏠 首页（总体）', tab: 'command' },
  { id: 'stocks', label: '📈 股票', tab: 'stocks' },
  { id: 'options', label: '🎯 期权', tab: 'options' },
  { id: 'crypto', label: '₿ 虚拟币', tab: 'binance' },
  { id: 'prediction', label: '🎯 预测市场', tab: 'radar' },
  { id: 'watchlist', label: '⭐ 自选', tab: 'positions' },
];
const UTILITY_NAV_ITEMS = [
  ['research', '🧾 证据工作台'], ['news', '📰 新闻日历'], ['macro', '🌍 宏观'], ['backtest', '🧪 回测'],
  ['strategies', '⚖️ 策略对比'], ['alerts', '🔔 提醒'], ['whales', '🐋 巨鲸监控'],
];
const CORE_NAV_ITEMS = [
  ['command', '🏠 指挥台'], ['radar', '🌐 雷达'], ['paper', '📈 模拟'],
  ['analysis', '🧠 分析'], ['positions', '💼 持仓'], ['risk', '🛡 风险'],
];
const WORKSPACE_ITEM_CATALOG = {
  overview: ['⌂', '市场总览'], radar: ['◉', '市场雷达'], analysis: ['⌁', '标的分析'],
  'stock-quotes': ['▥', '行情与选股'], 'crypto-quotes': ['₿', '行情与K线'], events: ['▤', '市场事件与新闻'],
  backtest: ['⌘', '策略回测'], screener: ['⌕', '筛选与比较'], watchlist: ['★', '我的自选'], positions: ['▣', '我的持仓'],
  paper: ['▧', '模拟盘与 AI 跑单'], orders: ['≡', '模拟订单'],
  risk: ['♡', '风险监控'], 'decision-intelligence': ['◇', '可信决策'], breadth: ['▥', '市场宽度'],
  'research-lab': ['▧', '研究实验室'], 'action-center': ['✓', '自选行动'],
  insider: ['♟', '内部人交易'], institutional: ['♜', '机构持仓'], 'guru-holdings': ['◈', '大神持仓'], analyst: ['◎', '分析师共识'],
  fundamentals: ['▥', '基本面质量'], 'short-interest': ['♟', '空头利息'],
  'option-chain': ['◌', '期权链'], volatility: ['∿', '隐含波动率'], greeks: ['Δ', 'Greeks'],
  'funding-rate': ['⇄', '资金费率'], 'open-interest': ['◫', '未平仓量'], 'on-chain': ['⌁', '链上数据'], 'order-flow': ['ϟ', '主动资金流'],
  'prediction-radar': ['◎', '预测雷达'],
  contracts: ['⇋', '永续与交割合约'],
};
const WORKSPACE_BASE_GROUPS = [
  ['market', '市场', ['overview', 'radar', 'analysis']],
  ['research', '研究', ['screener', 'backtest', 'risk']],
  ['intelligence', '决策', ['decision-intelligence', 'research-lab', 'action-center']],
  ['portfolio', '私人模拟账户', ['paper','orders']],
];
const WORKSPACE_SPECIFIC_IDS = {
  overview: [], watchlist: [],
  stocks: ['stock-quotes', 'events', 'breadth', 'insider', 'institutional', 'guru-holdings', 'analyst', 'fundamentals', 'short-interest'],
  options: ['events', 'option-chain', 'volatility', 'greeks'],
  crypto: ['crypto-quotes', 'events', 'contracts', 'funding-rate', 'open-interest', 'on-chain', 'order-flow'],
  prediction: ['events', 'prediction-radar'],
};
let activeMarketScope = 'overview';
let activeWorkspaceId = 'overview';
let currentInstrumentId = null;
let marketScopeRequestEpoch = 0;
const workspaceNavigationState = new Map();
const WORKSPACE_SIDEBAR_STATE_KEY = 'mm-workspace-sidebar-state';
const workspaceContext = { scope: 'overview', workspace: 'overview', instrument: null };

function workspaceContextKey() {
  return `${workspaceContext.scope}:${workspaceContext.workspace}:${workspaceContext.instrument || '-'}`;
}

function syncWorkspaceContextUrl() {
  workspaceContext.scope = activeMarketScope;
  workspaceContext.workspace = activeWorkspaceId;
  workspaceContext.instrument = currentInstrumentId || null;
  const params = new URLSearchParams(location.search);
  params.set('market', workspaceContext.scope);
  params.set('workspace', workspaceContext.workspace);
  if (workspaceContext.instrument) params.set('instrument', workspaceContext.instrument);
  else params.delete('instrument');
  const nextUrl=`${location.pathname}?${params}${location.hash}`;
  // Even an identical replaceState can synchronously snapshot scroll/layout in Chromium.
  // Keep shell/event synchronization below; only skip the redundant browser-history write.
  if(nextUrl!==`${location.pathname}${location.search}${location.hash}`)history.replaceState({}, '', nextUrl);
  const shell = document.getElementById('market-workspace-shell');
  if (shell) { shell.dataset.workspace = activeWorkspaceId; shell.dataset.instrument = currentInstrumentFilterId(); }
  window.dispatchEvent(new CustomEvent('mm-workspace-context', { detail: { market: activeMarketScope, workspace: activeWorkspaceId, instrument: currentInstrumentFilterId() } }));
}

function setWorkspaceInstrument(instrument) {
  const normalized = String(instrument || '').trim();
  currentInstrumentId = normalized || null;
  syncWorkspaceContextUrl();
  return currentInstrumentId;
}

function restoreWorkspaceContextFromUrl() {
  const params = new URLSearchParams(location.search);
  const requestedWorkspace = params.get('workspace');
  const allowed = (workspaceNavigationState.get(activeMarketScope)?.groups || workspaceFallbackNavigation(activeMarketScope))
    .some(group => group.items.some(item => item.id === requestedWorkspace));
  activeWorkspaceId = allowed ? requestedWorkspace : defaultWorkspaceForMarketScope(activeMarketScope);
  if (activeMarketScope === 'stocks' && activeWorkspaceId === 'stock-quotes') {
    const requestedPeriod = String(params.get('timeframe') || '').trim().toLowerCase();
    const supportedPeriods = ['1m', '5m', '15m', '1h', '1d', '3d', '5d', '60d', '120d', '1y', '5y'];
    currentStockKlinePeriod = supportedPeriods.includes(requestedPeriod) ? requestedPeriod : '5m';
    document.querySelectorAll('.stock-kline-period').forEach(button => {
      button.classList.toggle('active', button.dataset.klinePeriod === currentStockKlinePeriod);
    });
  }
  currentInstrumentId = String(params.get('instrument') || '').trim() || null;
  if (activeMarketScope === 'stocks' && currentInstrumentId) {
    const restoredSymbol = currentInstrumentId.replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase();
    if (stockInstrumentId(restoredSymbol)) window._stockSelectedSymbol = restoredSymbol;
  }
  workspaceContext.scope = activeMarketScope;
  workspaceContext.workspace = activeWorkspaceId;
  workspaceContext.instrument = currentInstrumentId;
}

function workspaceFallbackNavigation(scope) {
  const groups = WORKSPACE_BASE_GROUPS.map(([id, label, ids]) => ({
    id, label, items: ids.filter(itemId=>!window.mm_isGuest||!['paper','orders'].includes(itemId)).map(itemId => ({ id: itemId, icon: WORKSPACE_ITEM_CATALOG[itemId][0], label: WORKSPACE_ITEM_CATALOG[itemId][1],requiresAdmin:['paper','orders'].includes(itemId) })),
  }));
  const specific = WORKSPACE_SPECIFIC_IDS[scope] || [];
  if (specific.length) groups.push({ id: 'market-specific', label: '市场专属', items: specific.map(itemId => ({ id: itemId, icon: WORKSPACE_ITEM_CATALOG[itemId][0], label: WORKSPACE_ITEM_CATALOG[itemId][1] })) });
  return groups;
}

function canOpenWorkspaceShortcut(entry) {
  if (window.mm_isLoggedIn !== true || !entry || !isMarketScope(entry.market)) return false;
  if (entry.market === 'watchlist' && entry.workspace === 'watchlist') return !window.mm_isGuest;
  if (window.mm_isGuest && ['paper','orders','positions','action-center','research-lab'].includes(entry.workspace)) return false;
  const groups = workspaceNavigationState.get(entry.market)?.groups || workspaceFallbackNavigation(entry.market);
  return groups.some(group => group.items.some(item => item.id === entry.workspace && (!item.requiresAdmin || !window.mm_isGuest)));
}
function sessionWorkspaceShortcuts() {
  return window.MoneyWorkspaceHistory?.shortcutsForSession(window, canOpenWorkspaceShortcut) || null;
}
function requireWorkspaceShortcuts() {
  const shortcuts = sessionWorkspaceShortcuts();
  if (!shortcuts) throw new Error('本机工作区偏好不可用');
  return shortcuts;
}
window.mmWorkspaceShortcuts = {
  current: () => ({ market: activeMarketScope, workspace: activeWorkspaceId }),
  state: () => sessionWorkspaceShortcuts()?.get() || { favorites: [], recent: [], home: null },
  label: entry => canOpenWorkspaceShortcut(entry) ? `${MARKET_SCOPES.find(item => item.id === entry.market)?.label || entry.market} · ${WORKSPACE_ITEM_CATALOG[entry.workspace]?.[1] || entry.workspace}` : null,
  toggleFavorite: entry => requireWorkspaceShortcuts().toggleFavorite(entry),
  setHome: entry => requireWorkspaceShortcuts().setHome(entry),
  clearHome: () => requireWorkspaceShortcuts().clearHome(),
  open: entry => {
    if (!canOpenWorkspaceShortcut(entry)) return false;
    if (entry.market === 'watchlist' && entry.workspace === 'watchlist') { setMarketScope('watchlist'); return true; }
    if (entry.market !== activeMarketScope) setMarketScope(entry.market, { openTab: false });
    window.openWorkspace(entry.workspace);
    return true;
  },
};

function workspaceMenuMarkup(groups) {
  return groups.map(group => `<section class="workspace-group" data-workspace-group="${group.id}"><div class="workspace-group-label">${marketResearchEscape(group.label)}</div>${group.items.map(item => `<button type="button" class="workspace-item${item.id === activeWorkspaceId ? ' active' : ''}" data-workspace-id="${item.id}" onclick="openWorkspace('${item.id}')" aria-current="${item.id === activeWorkspaceId ? 'page' : 'false'}"><span class="workspace-item-icon">${marketResearchEscape(item.icon)}</span><span class="workspace-item-label">${marketResearchEscape(item.label)}</span></button>`).join('')}</section>`).join('');
}

const navigationMarkupCache = new WeakMap();
function setNavigationMarkup(host, markup) {
  if (!host || (host.firstElementChild && navigationMarkupCache.get(host) === markup)) return;
  host.innerHTML = markup;
  navigationMarkupCache.set(host, markup);
}
function renderWorkspaceMenu(groups) {
  const markup = groups?.length ? workspaceMenuMarkup(groups) : '<div class="workspace-empty">当前市场暂无专属功能。</div>';
  const content = document.getElementById('workspace-sidebar-content');
  const drawer = document.getElementById('workspace-drawer-content');
  setNavigationMarkup(content, markup);
  setNavigationMarkup(drawer, `<div class="workspace-sidebar-header"><div class="workspace-sidebar-title">市场功能区</div></div>${markup}`);
}

function renderWorkspaceSidebar() {
  const shell = document.getElementById('market-workspace-shell');
  if (!shell) return;
  const scope = activeMarketScope;
  shell.dataset.marketScope = scope;
  const state = workspaceNavigationState.get(scope) || { groups: workspaceFallbackNavigation(scope), requested: false };
  workspaceNavigationState.set(scope, state);
  renderWorkspaceMenu(state.groups);
  if (state.requested) return;
  state.requested = true;
  fetch(`/api/workspace/navigation?scope=${encodeURIComponent(scope)}`, { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .then(payload => {
      if (!payload?.success || !Array.isArray(payload.groups)) return;
      workspaceNavigationState.set(scope, { groups: payload.groups, requested: true });
      if (shell.dataset.marketScope === scope && activeMarketScope === scope) renderWorkspaceMenu(payload.groups);
    })
    .catch(() => {});
}

const WORKSPACE_DASHBOARD_FALLBACK = {
  overview: [['overview-markets', '跨市场大盘', 'MoneyMoney 综合数据', 'overview'], ['overview-events', '跨市场事件', '公开事件源', 'events']],
  stocks: [['stock-indices', '股票指数', 'Nasdaq / Tencent Finance', 'stock-quotes'], ['stock-breadth', '市场宽度', 'Nasdaq Public Screener', 'breadth'], ['stock-events', '股票事件', 'SEC EDGAR / 财报日历', 'events'], ['stock-guru-watchlist', '自选 13F 变化', 'SEC EDGAR Form 13F', 'guru-holdings']],
  options: [['option-chain', '期权链', 'CBOE / Deribit Public', 'option-chain'], ['option-volatility', '波动率与 Greeks', '公开期权链', 'volatility'], ['option-events', '期权相关事件', '公开事件源', 'events']],
  crypto: [['crypto-prices', '交易所行情', 'Binance Public', 'crypto-quotes'], ['crypto-derivatives', '衍生品结构', 'Binance Public', 'funding-rate'], ['crypto-chain', '链上与事件', 'CoinGecko / DeFiLlama', 'on-chain']],
  prediction: [['prediction-probability', '预测概率', 'Predict.fun / Polymarket Public', 'prediction-radar'], ['prediction-liquidity', '市场流动性', '公开预测市场快照', 'prediction-radar']],
  watchlist: [['watchlist-summary', '自选摘要', '本地自选库', 'watchlist'], ['watchlist-events', '自选事件', '当前市场事件源', 'watchlist']],
};
const workspaceDashboardState = new Map();

function renderWorkspaceDashboardCards(cards) {
  const host = document.getElementById('workspace-dashboard-cards');
  if (!host) return;
  const labels = { live:'实时', delayed:'延迟', cached:'缓存', partial:'部分成功', empty:'暂无记录', unavailable:'来源不可用', unsupported:'当前市场不支持', failed:'请求失败', historical:'历史数据' };
  host.innerHTML = (cards || []).map(card => {
    const scope = card.market || activeMarketScope;
    const metrics = (Array.isArray(card.metrics) ? card.metrics : []).slice(0, 6).map(metric => `<span class="workspace-dashboard-metric"><b>${marketResearchEscape(metric.label)}：</b>${marketResearchEscape(metric.value)}${metric.unit ? marketResearchEscape(metric.unit) : ''}${metric.changePct != null && Number.isFinite(Number(metric.changePct)) ? ` <small>${Number(metric.changePct) >= 0 ? '+' : ''}${Number(metric.changePct).toFixed(2)}%</small>` : ''}</span>`).join('');
    const links = (Array.isArray(card.evidenceRefs) ? card.evidenceRefs : []).slice(0, 2).map(value => {
      try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? `<a href="${marketResearchEscape(url.href)}" target="_blank" rel="noopener noreferrer">来源</a>` : ''; } catch (_) { return ''; }
    }).join(' ');
    return `<article class="workspace-dashboard-card" data-dashboard-card="${marketResearchEscape(card.id)}" data-status="${marketResearchEscape(card.status)}"><button type="button" class="workspace-dashboard-card-title" data-dashboard-workspace="${marketResearchEscape(card.workspace || '')}" data-dashboard-scope="${marketResearchEscape(scope)}" data-dashboard-instrument="${marketResearchEscape(card.instrument || '')}">${marketResearchEscape(card.title)} ↗</button><div class="workspace-dashboard-card-meta"><span>${marketResearchEscape(card.source || '数据源未标明')}</span><span class="workspace-dashboard-status-label">${marketResearchEscape(labels[card.status] || '状态未知')}</span></div>${metrics ? `<div class="workspace-dashboard-card-metrics">${metrics}</div>` : ''}${card.reason ? `<div class="workspace-dashboard-card-reason">${marketResearchEscape(card.reason)}</div>` : ''}${card.updatedAt || card.fetchedAt ? `<div class="workspace-dashboard-card-time">更新时间：${marketResearchEscape(card.updatedAt || card.fetchedAt)}</div>` : ''}${links ? `<div class="workspace-dashboard-card-time">${links}</div>` : ''}</article>`;
  }).join('');
  host.querySelectorAll('[data-dashboard-workspace]').forEach(button => button.addEventListener('click', () => openDashboardWorkspace(button.dataset.dashboardScope, button.dataset.dashboardWorkspace, button.dataset.dashboardInstrument)));
}

function openDashboardWorkspace(scope, workspace, instrument = '') {
  if (!isMarketScope(scope)) return;
  const open = () => {
    const groups = workspaceNavigationState.get(scope)?.groups || workspaceFallbackNavigation(scope);
    const allowed = groups.some(group => group.items.some(item => item.id === workspace));
    const target = allowed ? workspace : defaultWorkspaceForMarketScope(scope);
    if (scope !== activeMarketScope) setMarketScope(scope, { openTab: false });
    if (instrument) {
      setWorkspaceInstrument(instrument);
      const symbol = instrument.match(/^stock:us:([^:]+)$/i)?.[1];
      if (symbol) window._stockSelectedSymbol = symbol.toUpperCase();
    }
    window.openWorkspace(target);
  };
  open();
}

function loadWorkspaceDashboardCards() {
  if (activeWorkspaceId !== 'overview') return;
  const scope = activeMarketScope;
  loadMarketChangeDigest();
  const fallback = (WORKSPACE_DASHBOARD_FALLBACK[scope] || []).map(([id, title, source, workspace]) => ({ id, title, source, workspace, market: scope, status: 'unavailable', reason: '正在读取该市场的数据；失败时会显示具体原因。', metrics: [] }));
  const cached = workspaceDashboardState.get(scope);
  renderWorkspaceDashboardCards(cached?.cards || fallback);
  if (cached?.requested) return;
  workspaceDashboardState.set(scope, { cards: fallback, requested: true });
  const token = marketScopeRequestToken();
  fetch(`/api/workspace/dashboard?scope=${encodeURIComponent(scope)}`, { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .then(payload => {
      if (!payload?.success || !Array.isArray(payload.cards) || !isCurrentMarketScopeToken(token)) return;
      workspaceDashboardState.set(scope, { cards: payload.cards, requested: true });
      renderWorkspaceDashboardCards(payload.cards);
    })
    .catch(() => {});
}

let marketChangeDigestPromise = null;
function marketChangeWorkspace(record) {
  if (record.kind === '13f-change') return 'guru-holdings';
  if (record.kind === 'news' || record.kind === 'event') return 'events';
  if (record.kind === 'signal') return 'decision-intelligence';
  return record.market === 'stocks' ? 'stock-quotes' : record.market === 'options' ? 'option-chain' : record.market === 'crypto' ? 'crypto-quotes' : 'prediction-radar';
}
function marketChangeInternalHref(record) {
  const params = new URLSearchParams({ market: record.market, workspace: marketChangeWorkspace(record) });
  if (record.instrument) params.set('instrument', record.instrument);
  return `${location.pathname}?${params.toString()}`;
}
function renderMarketChangeDigest(payload) {
  const host = document.getElementById('market-change-digest-list');
  const status = document.getElementById('market-change-digest-status');
  if (!host || !status) return;
  const records = Array.isArray(payload?.records) ? payload.records : [];
  status.textContent = payload?.reason || (records.length ? `自上次查看后有 ${records.length} 项变化 · ${payload.updatedAt ? `更新于 ${payload.updatedAt}` : '更新时间未知'}` : '自上次查看以来暂无新的变化。');
  if (!records.length) { host.innerHTML = ''; return; }
  const names = { stocks:'股票', options:'期权', crypto:'虚拟币', prediction:'预测市场' };
  host.innerHTML = records.map(record => {
    const digestKind = record.kind === '13f-change' ? '13f' : ['news', 'event'].includes(record.kind) ? 'event' : record.kind === 'signal' ? 'signal' : ['source-failure', 'source-outage', 'source-recovery'].includes(record.kind) ? 'source' : 'price';
    const external = (() => { try { const url = new URL(record.sourceUrl); return ['https:', 'http:'].includes(url.protocol) ? `<a href="${marketResearchEscape(url.href)}" target="_blank" rel="noopener noreferrer">${marketResearchEscape(record.source || '来源原文')}</a>` : ''; } catch (_) { return ''; } })();
    const summary = [record.summary, record.publishedAt ? `发布 ${record.publishedAt}` : '', record.observedAt].filter(Boolean).join(' · ');
    return `<div class="market-change-digest-item" data-digest-id="${marketResearchEscape(record.id)}" data-digest-kind="${digestKind}"><div class="market-change-digest-item-main"><span class="market-change-digest-group">${marketResearchEscape(names[record.market] || record.market)}</span> · <a href="${marketResearchEscape(marketChangeInternalHref(record))}">${marketResearchEscape(record.title)}</a><span class="market-change-digest-item-meta">${marketResearchEscape(summary)}${external ? ` · ${external}` : record.source ? ` · ${marketResearchEscape(record.source)}` : ''}</span></div>${payload.guest ? '' : `<button type="button" class="tab" data-digest-ack="${marketResearchEscape(record.id)}">已读</button>`}</div>`;
  }).join('');
  host.querySelectorAll('[data-digest-ack]').forEach(button => button.addEventListener('click', () => acknowledgeMarketChange(button.dataset.digestAck)));
}
function loadMarketChangeDigest(force = false) {
  if (marketChangeDigestPromise && !force) return marketChangeDigestPromise;
  const status = document.getElementById('market-change-digest-status');
  if (force && status) status.textContent = '正在刷新自选变化...';
  marketChangeDigestPromise = fetch('/api/changes/digest', { credentials: 'include', cache: 'no-store' })
    .then(response => response.ok ? response.json() : Promise.reject(new Error(`摘要请求失败 (${response.status})`)))
    .then(payload => { if (!payload?.success) throw new Error(payload?.reason || '摘要读取失败'); renderMarketChangeDigest(payload); return payload; })
    .catch(error => { if (status) status.textContent = error?.message || '变化摘要暂不可用'; return null; })
    .finally(() => { marketChangeDigestPromise = null; });
  return marketChangeDigestPromise;
}
async function acknowledgeMarketChange(id) {
  if (!id) return;
  const csrf = document.cookie.split(';').map(value => value.trim()).find(value => value.startsWith('mm_csrf='))?.slice('mm_csrf='.length) || '';
  const response = await fetch('/api/changes/digest/ack', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) }, body: JSON.stringify({ id }) });
  if (!response.ok) { const status = document.getElementById('market-change-digest-status'); if (status) status.textContent = `确认失败 (${response.status})，请刷新后重试。`; return; }
  await loadMarketChangeDigest(true);
}

let workspaceWatchlistView = 'table';
let workspaceWatchlistRequested = false;
let workspaceWatchlistGroups = null;
let workspaceWatchlistGroup = 'watchlist';
let workspaceWatchlistColumns = { market: true, status: true, actions: true };

function watchlistScopeLabel(scope) {
  return ({ stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场' })[scope] || '其他';
}

function watchlistInstrumentScope(instrumentId) {
  const value = String(instrumentId || '').toLowerCase();
  if (value.startsWith('stock:')) return 'stocks';
  if (value.startsWith('crypto:')) return 'crypto';
  if (value.startsWith('option:')) return 'options';
  if (value.startsWith('prediction:')) return 'prediction';
  return activeMarketScope === 'watchlist' ? 'overview' : activeMarketScope;
}

function renderWorkspaceWatchlist(groups) {
  const host = document.getElementById('workspace-watchlist-groups');
  if (!host) return;
  const visibleGroups = (groups || []).filter(group => workspaceWatchlistGroup === 'all' || group.id === workspaceWatchlistGroup);
  if (!visibleGroups.length || !visibleGroups.some(group => group.items?.length)) {
    host.innerHTML = '<div class="workspace-empty">当前市场暂无自选标的。请从股票、期权或虚拟币工作区加入。</div>';
    return;
  }
  const renderItem = item => {
    const id = String(item.instrumentId || '');
    const scope = watchlistInstrumentScope(id);
    const title = String(item.title || id);
    const quantity = item.quantity == null ? '' : `${Number(item.quantity)} × ${Number(item.currentPrice || 0).toFixed(4)}`;
    return { id, scope, title, quantity };
  };
  host.innerHTML = visibleGroups.map(group => {
    const items = (group.items || []).map(renderItem).filter(item => item.id);
    if (!items.length) return '';
    const actionCell = group.id === 'watchlist' && !window.mm_isGuest
      ? item => `<button type="button" class="tab" onclick="event.stopPropagation();removeWorkspaceWatchlistInstrument(this.dataset.watchlistInstrument)" data-watchlist-instrument="${marketResearchEscape(item.id)}">移出</button>`
      : item => group.id === 'paper' ? '<span style="color:var(--text-secondary);">只读</span>' : '';
    const body = workspaceWatchlistView === 'cards'
      ? `<div class="workspace-watchlist-cards">${items.map(item => `<article class="workspace-watchlist-card" tabindex="0" role="button" data-watchlist-instrument="${marketResearchEscape(item.id)}" onclick="openWatchlistInstrument(this.dataset.watchlistInstrument)" onkeydown="if(event.key==='Enter')openWatchlistInstrument(this.dataset.watchlistInstrument)"><strong>${marketResearchEscape(item.title)}</strong><small style="display:block;margin-top:5px;color:var(--text-secondary);">${watchlistScopeLabel(item.scope)}${item.quantity ? ` · ${marketResearchEscape(item.quantity)}` : ''}</small><div style="margin-top:8px;" onclick="event.stopPropagation()">${actionCell(item)}</div></article>`).join('')}</div>`
      : `<table class="workspace-watchlist-table"><thead><tr><th>标的</th>${workspaceWatchlistColumns.market ? '<th data-watchlist-column="market">市场</th>' : ''}${workspaceWatchlistColumns.status ? '<th data-watchlist-column="status">状态</th>' : ''}${workspaceWatchlistColumns.actions ? '<th data-watchlist-column="actions">操作</th>' : ''}</tr></thead><tbody>${items.map(item => `<tr class="workspace-watchlist-row" tabindex="0" role="button" data-watchlist-instrument="${marketResearchEscape(item.id)}" onclick="openWatchlistInstrument(this.dataset.watchlistInstrument)" onkeydown="if(event.key==='Enter')openWatchlistInstrument(this.dataset.watchlistInstrument)"><td><strong>${marketResearchEscape(item.title)}</strong></td>${workspaceWatchlistColumns.market ? `<td data-watchlist-column="market">${watchlistScopeLabel(item.scope)}</td>` : ''}${workspaceWatchlistColumns.status ? `<td data-watchlist-column="status">${item.quantity ? marketResearchEscape(item.quantity) : '自选'}</td>` : ''}${workspaceWatchlistColumns.actions ? `<td data-watchlist-column="actions" onclick="event.stopPropagation()">${actionCell(item)}</td>` : ''}</tr>`).join('')}</tbody></table>`;
    return `<section class="workspace-watchlist-group"><div class="workspace-watchlist-group-title"><span>${marketResearchEscape(group.label || '标的库')}</span><span>${items.length}</span></div>${body}</section>`;
  }).join('') || '<div class="workspace-empty">当前市场暂无自选标的。</div>';
}

function updateWorkspaceWatchlistControls() {
  document.querySelectorAll('[data-watchlist-group]').forEach(button => button.classList.toggle('active', button.dataset.watchlistGroup === workspaceWatchlistGroup));
  document.querySelectorAll('[data-watchlist-column-toggle]').forEach(input => { input.checked = workspaceWatchlistColumns[input.dataset.watchlistColumnToggle] !== false; });
}

window.setWorkspaceWatchlistGroup = function(group) {
  workspaceWatchlistGroup = ['all', 'watchlist', 'paper'].includes(group) ? group : 'watchlist';
  const params = new URLSearchParams(location.search);
  params.set('watchlistGroup', workspaceWatchlistGroup);
  history.replaceState({}, '', `${location.pathname}?${params}${location.hash}`);
  updateWorkspaceWatchlistControls();
  renderWorkspaceWatchlist(workspaceWatchlistGroups);
};
window.toggleWorkspaceWatchlistColumns = function() {
  const panel = document.getElementById('workspace-watchlist-columns');
  if (panel) panel.hidden = !panel.hidden;
};
window.setWorkspaceWatchlistColumn = function(column, enabled) {
  if (!Object.prototype.hasOwnProperty.call(workspaceWatchlistColumns, column)) return;
  workspaceWatchlistColumns[column] = Boolean(enabled);
  try { localStorage.setItem('mm-watchlist-columns', JSON.stringify(workspaceWatchlistColumns)); } catch {}
  renderWorkspaceWatchlist(workspaceWatchlistGroups);
};
window.removeWorkspaceWatchlistInstrument = async function(instrumentId) {
  const id = String(instrumentId || '').trim();
  if (!id || window.mm_isGuest) return;
  try {
    const response = await fetch(`/api/watchlist/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '移出自选失败');
    if (typeof window.showToast === 'function') window.showToast('已移出自选', 'success');
    loadWorkspaceWatchlist(true);
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '移出自选失败', 'error'); }
};

window.setWorkspaceWatchlistView = function(view) {
  workspaceWatchlistView = view === 'cards' ? 'cards' : 'table';
  document.querySelectorAll('[data-watchlist-view]').forEach(button => button.classList.toggle('active', button.dataset.watchlistView === workspaceWatchlistView));
  try { localStorage.setItem('mm-watchlist-view', workspaceWatchlistView); } catch {}
  renderWorkspaceWatchlist(workspaceWatchlistGroups);
};

window.openWatchlistInstrument = function(instrumentId) {
  const id = String(instrumentId || '').trim();
  if (!id) return;
  const scope = watchlistInstrumentScope(id);
  const symbol = id.split(':').pop() || id;
  if (!['stocks', 'options', 'crypto', 'prediction'].includes(scope)) return;
  setMarketScope(scope, { openTab: false });
  activeWorkspaceId = 'analysis';
  setWorkspaceInstrument(symbol);
  if (scope === 'stocks') {
    showTab('stocks', null, { scopeAlreadySynced: true });
    selectStockSymbol(symbol, stockNameForSymbol(symbol));
  } else if (scope === 'crypto') {
    showTab('binance', null, { scopeAlreadySynced: true });
    bnSetSymbol(symbol);
  } else if (scope === 'options') {
    showTab('options', null, { scopeAlreadySynced: true });
    setOptionAsset(symbol);
  } else {
    showTab('radar', null, { scopeAlreadySynced: true });
  }
};

function loadWorkspaceWatchlist(force = false) {
  const host = document.getElementById('workspace-watchlist-groups');
  if (!host || activeMarketScope !== 'watchlist') return;
  if (!window.mm_isGuest) window.MoneyWorkspaceModules?.ensure('portfolio').then(() => {
    if (activeMarketScope === 'watchlist') window.MoneyWatchMetadata?.mount(document.getElementById('workspace-watchlist-metadata'));
  }).catch(() => {});
  if (!force && workspaceWatchlistRequested) {
    renderWorkspaceWatchlist(workspaceWatchlistGroups);
    return;
  }
  workspaceWatchlistRequested = true;
  host.innerHTML = '<div class="empty-tip">正在读取当前市场自选...</div>';
  fetch('/api/workspace/watchlist?scope=watchlist&group=all', { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .then(payload => {
      if (!payload?.success || !Array.isArray(payload.groups)) throw new Error(payload?.error || '自选库暂时不可用');
      workspaceWatchlistGroups = payload.groups;
      renderWorkspaceWatchlist(workspaceWatchlistGroups);
    })
    .catch(error => { host.innerHTML = `<div class="workspace-empty" style="color:var(--red);">${marketResearchEscape(error.message || '自选库暂时不可用')}</div>`; });
}

(function initWorkspaceWatchlistView() {
  try { workspaceWatchlistView = localStorage.getItem('mm-watchlist-view') === 'cards' ? 'cards' : 'table'; } catch {}
  try {
    const stored = JSON.parse(localStorage.getItem('mm-watchlist-columns') || '{}');
    workspaceWatchlistColumns = { ...workspaceWatchlistColumns, ...stored };
  } catch {}
  const requestedGroup = new URLSearchParams(location.search).get('watchlistGroup');
  if (['all', 'watchlist', 'paper'].includes(requestedGroup)) workspaceWatchlistGroup = requestedGroup;
  updateWorkspaceWatchlistControls();
})();

function setWorkspaceSidebarState(state) {
  const next = state === 'rail' ? 'rail' : 'expanded';
  const shell = document.getElementById('market-workspace-shell');
  const button = document.getElementById('workspace-sidebar-toggle');
  if (shell) shell.dataset.sidebarState = next;
  if (button) {
    button.textContent = next === 'rail' ? '›' : '‹';
    button.title = next === 'rail' ? '展开功能区' : '折叠功能区';
    button.setAttribute('aria-expanded', next === 'expanded' ? 'true' : 'false');
  }
  try { localStorage.setItem(WORKSPACE_SIDEBAR_STATE_KEY, next); } catch {}
}
window.toggleWorkspaceSidebar = function() {
  const shell = document.getElementById('market-workspace-shell');
  setWorkspaceSidebarState(shell?.dataset.sidebarState === 'rail' ? 'expanded' : 'rail');
};
window.openWorkspaceDrawer = function() {
  const drawer = document.getElementById('workspace-drawer');
  if (!drawer) return;
  drawer.hidden = false;
  document.getElementById('workspace-drawer-close')?.focus();
};
window.closeWorkspaceDrawer = function() {
  const drawer = document.getElementById('workspace-drawer');
  if (!drawer) return;
  drawer.hidden = true;
  document.getElementById('workspace-drawer-open')?.focus();
};
function workspaceTabFor(id) {
  if (id === 'paper') return 'paper';
  if (id === 'orders') return 'orders';
  if(id==='contracts') return 'binance';
  if (id === 'research-lab' || id === 'action-center') return 'research';
  if (id === 'overview') return 'command';
  if (id === 'stock-quotes' || id === 'events') return 'stocks';
  if (id === 'screener') return defaultTabForMarketScope(activeMarketScope);
  if (id === 'crypto-quotes') return 'binance';
  if (id === 'radar' || id === 'prediction-radar') return marketRadarTab();
  if (id === 'backtest') return 'backtest';
  if (id === 'analysis') return 'analysis';
  if (id === 'watchlist' || id === 'positions') return 'positions';
  if (id === 'risk') return 'risk';
  if (id === 'decision-intelligence') return 'research';
  if (id === 'guru-holdings') return 'stocks';
  if (id === 'search') return null;
  if (['breadth', 'insider', 'institutional', 'guru-holdings', 'analyst', 'fundamentals', 'short-interest'].includes(id)) return 'stocks';
  if (['option-chain', 'volatility', 'greeks'].includes(id)) return 'options';
  if (['funding-rate', 'open-interest', 'on-chain', 'order-flow'].includes(id)) return 'binance';
  return 'command';
}
function currentInstrumentFilterId() {
  const raw = String(currentInstrumentId || '').trim();
  if (!raw) return '';
  if (raw.includes(':')) return raw;
  if (activeMarketScope === 'stocks') return `stock:us:${raw.replace(/^us/i, '').toUpperCase()}`;
  if (activeMarketScope === 'options') return `option:cboe:${raw.toUpperCase()}`;
  if (activeMarketScope === 'crypto') return `crypto:binance:${raw.toUpperCase()}`;
  if (activeMarketScope === 'prediction') return `prediction:predictfun:${raw}`;
  return raw;
}
function loadEventTimelineWorkspace() {
  if (window.MoneyWorkspaceModules?.invoke) return window.MoneyWorkspaceModules.invoke('events', 'loadMarketTimeline', []);
  if (typeof loadMarketTimeline === 'function') return loadMarketTimeline();
  return false;
}
function loadActiveWorkspaceInstrument() {
  const raw = String(currentInstrumentId || '').trim();
  if (!raw) return false;
  if (activeMarketScope === 'stocks') {
    const symbol = raw.replace(/^stock:us:/i, '').replace(/^us/i, '').toUpperCase();
    const name = stockNameForSymbol(symbol);
    window._stockSelectedSymbol = symbol;
    if (activeWorkspaceId === 'events') return loadEventTimelineWorkspace(), true;
    if (activeWorkspaceId === 'stock-quotes') {
      loadUnifiedStockData(symbol);
      loadStockKline('us' + symbol, name);
      return true;
    }
    if (activeWorkspaceId === 'breadth') return loadMarketBreadth(), true;
    if (activeWorkspaceId === 'insider') return loadInsiderRadar(symbol, name), true;
    if (activeWorkspaceId === 'institutional') return loadInstitutionalOwnership(symbol, name), true;
    if (activeWorkspaceId === 'guru-holdings') {
      if (guruHoldingsView === 'consensus') {
        guruCurrentStockSymbol = symbol;
        const search = document.getElementById('guru-holdings-search');
        if (search) search.value = symbol;
        loadGuruConsensus();
        return true;
      }
      return setGuruHoldingsView('stocks'), true;
    }
    if (activeWorkspaceId === 'analyst') return loadAnalystConsensus(symbol, name), true;
    if (activeWorkspaceId === 'fundamentals') return loadFundamentalQuality(symbol, name), true;
    if (activeWorkspaceId === 'short-interest') return loadShortInterest(symbol, name), true;
    return false;
  }
  if (activeMarketScope === 'crypto') {
    if(activeWorkspaceId==='contracts') return true;
    if(/^crypto:(?!binance:)/i.test(raw) && activeWorkspaceId==='crypto-quotes') return false;
    const symbol = raw.replace(/^crypto:binance:/i, '').toUpperCase();
    bnCurrentSymbol = symbol;
    if (activeWorkspaceId === 'events') return loadEventTimelineWorkspace(), true;
    if (activeWorkspaceId === 'crypto-quotes') return loadBinanceDashboard(), true;
    if (activeWorkspaceId === 'funding-rate') return loadFundingCarry(), true;
    if (activeWorkspaceId === 'open-interest') return loadPerpetualCrowding(), true;
    if (activeWorkspaceId === 'on-chain') return loadBitcoinOnchain(), true;
    if (activeWorkspaceId === 'order-flow') return loadOrderFlowLiquidity(), true;
    return false;
  }
  if (activeMarketScope === 'options') {
    const symbol = raw.replace(/^option:cboe:/i, '').toUpperCase();
    const input = document.getElementById('option-symbol');
    if (input) input.value = symbol;
    if (activeWorkspaceId === 'events') return loadEventTimelineWorkspace(), true;
    if (['option-chain', 'volatility', 'greeks'].includes(activeWorkspaceId)) return loadOptions(), true;
    return false;
  }
  if (activeMarketScope === 'prediction' && activeWorkspaceId === 'prediction-radar') return loadPredictionRadar(), true;
  if (activeMarketScope === 'prediction' && activeWorkspaceId === 'events') return loadEventTimelineWorkspace(), true;
  return false;
}
window.openWorkspace = function(id, options = {}) {
  const groups = workspaceNavigationState.get(activeMarketScope)?.groups || workspaceFallbackNavigation(activeMarketScope);
  if (!groups.some(group => group.items.some(item => item.id === id))) return;
  // Restoring history must preserve even an explicitly empty instrument context.
  // Delayed section loaders may refresh indices, but must not select the last stock.
  window.mm_workspaceFromHistory = options.fromHistory === true;
  activeWorkspaceId = id;
  syncWorkspaceContextUrl();
  renderWorkspaceMenu(groups);
  applyWorkspaceView();
  updateStockLibraryCurrent(window._stockSelectedSymbol || currentStockSymbol || 'AAPL');
  if (id === 'search') {
    closeWorkspaceDrawer();
    openGlobalSearch();
    return;
  }
  const targetTab = workspaceTabFor(id);
  if (targetTab) showTab(targetTab, null, { scopeAlreadySynced: true });
  if (id === 'fundamentals' && activeMarketScope === 'stocks' && !window.mm_isGuest) {
    window.MoneyWorkspaceModules?.ensure('research').catch(() => window.showToast?.('财报研究模块加载失败，请重新打开此功能区重试', 'error'));
  }
  if (id === 'decision-intelligence') loadDecisionIntelligence();
  if (id === 'guru-holdings' && !currentInstrumentId) loadGuruHoldings();
  const tabLoadsCryptoWorkspace = activeMarketScope === 'crypto' && targetTab === 'binance';
  if (id === 'events') loadEventTimelineWorkspace();
  else if (currentInstrumentId && !tabLoadsCryptoWorkspace) loadActiveWorkspaceInstrument();
  closeWorkspaceDrawer();
  const section = document.querySelector(`[data-workspace-id="${id}"].dash-collapse`);
  if (section) {
    section.hidden = false;
    section.classList.remove('workspace-hidden', 'scope-hidden');
    section.open = true;
    setTimeout(() => section.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }
};

(function initWorkspaceSidebar() {
  let state = 'expanded';
  try { state = localStorage.getItem(WORKSPACE_SIDEBAR_STATE_KEY) === 'rail' ? 'rail' : 'expanded'; } catch {}
  setWorkspaceSidebarState(state);
  document.getElementById('workspace-sidebar-toggle')?.addEventListener('click', window.toggleWorkspaceSidebar);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') window.closeWorkspaceDrawer(); });
  document.getElementById('workspace-drawer')?.addEventListener('click', event => { if (event.target?.id === 'workspace-drawer') window.closeWorkspaceDrawer(); });
})();

function isMarketScope(value) { return MARKET_SCOPES.some(scope => scope.id === value); }
function marketRadarTab(scope = activeMarketScope) {
  return scope === 'stocks' ? 'stocks'
    : scope === 'options' ? 'options'
      : scope === 'crypto' ? 'binance'
        : scope === 'watchlist' ? 'positions' : 'radar';
}
function marketRadarLabel(scope = activeMarketScope) {
  return scope === 'stocks' ? '📈 股票雷达'
    : scope === 'options' ? '🎯 期权雷达'
      : scope === 'crypto' ? '₿ 币安雷达'
        : scope === 'watchlist' ? '⭐ 自选雷达' : '🌐 预测雷达';
}
function marketScopeForTab() { return null; }
function defaultTabForMarketScope(scope) { return MARKET_SCOPES.find(item => item.id === scope)?.tab || 'command'; }
function defaultWorkspaceForMarketScope(scope) {
  return scope === 'watchlist' ? 'watchlist'
    : scope === 'stocks' ? 'stock-quotes'
      : scope === 'options' ? 'option-chain'
        : scope === 'crypto' ? 'crypto-quotes'
          : scope === 'prediction' ? 'prediction-radar' : 'overview';
}
function scopeAllowsView(declared) {
  const scopes = String(declared || '').split(/[\s,|]+/).filter(Boolean);
  return scopes.includes('all') || scopes.includes('common') || scopes.includes(activeMarketScope);
}
function workspaceIdsForNode(node) {
  return String(node?.dataset?.workspaceIds || node?.dataset?.workspaceId || '')
    .split(/[\s,|]+/).filter(Boolean);
}
function workspaceAllowsView(node) {
  if (node.classList?.contains('workspace-item')) return true;
  const ids = workspaceIdsForNode(node);
  return ids.length === 0 || ids.includes(activeWorkspaceId);
}
const legacyWorkspaceVisibility = new WeakMap();
function applyWorkspaceView() {
  const shell = document.getElementById('market-workspace-shell');
  if (shell && shell.dataset.workspace !== activeWorkspaceId) shell.dataset.workspace = activeWorkspaceId;
  const exclusive = activeWorkspaceId !== 'overview';
  document.querySelectorAll('[data-workspace-id], [data-workspace-ids]').forEach(node => {
    const visible = (!node.dataset.marketScopes || scopeAllowsView(node.dataset.marketScopes)) && workspaceAllowsView(node);
    const flatPanel = exclusive
      && visible
      && node.matches('details.dash-collapse')
      && workspaceIdsForNode(node).includes(activeWorkspaceId);
    const hidden = !visible;
    if (node.hidden !== hidden) node.hidden = hidden;
    node.classList.toggle('workspace-hidden', !visible);
    node.classList.toggle('workspace-panel-flat', flatPanel);
    if (flatPanel && !node.open) node.open = true;
    if (!visible && node.tagName === 'DETAILS' && node.open) node.open = false;
  });
  ['stocks-tab', 'binance-tab'].forEach(tabId => {
    const tab = document.getElementById(tabId);
    if (!tab) return;
    tab.querySelectorAll(':scope > *').forEach(node => {
      if (node.matches('.section-title, #market-scope-empty, [data-workspace-id], [data-workspace-ids]')) return;
      if (exclusive) {
        if (!legacyWorkspaceVisibility.has(node)) legacyWorkspaceVisibility.set(node, node.hidden);
        if (!node.hidden) node.hidden = true;
        if (!node.classList.contains('workspace-hidden')) node.classList.add('workspace-hidden');
      } else if (node.classList.contains('workspace-hidden')) {
        const hidden = Boolean(legacyWorkspaceVisibility.get(node)) || node.classList.contains('scope-hidden');
        if (node.hidden !== hidden) node.hidden = hidden;
        legacyWorkspaceVisibility.delete(node);
        node.classList.remove('workspace-hidden');
      }
    });
  });
}
function scopedUrl(path) {
  const separator = String(path).includes('?') ? '&' : '?';
  return `${path}${separator}scope=${encodeURIComponent(activeMarketScope)}`;
}
function applyMarketScopeView() {
  document.querySelectorAll('[data-market-scopes]').forEach(node => {
    const visible = node.closest('#macro-tab') ? true : scopeAllowsView(node.dataset.marketScopes);
    const hidden = !visible;
    if (node.hidden !== hidden) node.hidden = hidden;
    node.classList.toggle('scope-hidden', !visible);
    if (!visible && node.tagName === 'DETAILS' && node.open) node.open = false;
  });
  const title = document.querySelector('#stocks-tab > .section-title');
  const labels = { overview: '总体市场工作区', stocks: '股票市场工作区', options: '期权市场工作区', crypto: '虚拟币市场工作区', prediction: '预测市场工作区', watchlist: '自选标的工作区' };
  const titleText = `📊 ${labels[activeMarketScope] || '市场工作区'}`;
  if (title && title.textContent !== titleText) title.textContent = titleText;
  const empty = document.getElementById('market-scope-empty');
  if (empty) {
    const hasVisibleSection = [...document.querySelectorAll('#stocks-tab .dash-collapse[data-market-scopes]')].some(node => !node.hidden);
    if (empty.hidden !== hasVisibleSection) empty.hidden = hasVisibleSection;
    const emptyText = `${labels[activeMarketScope] || '当前市场'}暂无可用的宏观工作区。请从对应市场首页进入专属功能。`;
    if (empty.textContent !== emptyText) empty.textContent = emptyText;
  }
  applyWorkspaceView();
}
function selectOptionLibraryAsset(symbol) {
  if (activeMarketScope !== 'options') return;
  activeWorkspaceId = 'option-chain';
  const market = document.getElementById('option-market');
  if (market) market.value = 'us';
  setOptionMarket('us');
  setEquitySymbol(symbol);
  showTab('options', null, { scopeAlreadySynced: true });
  const current = document.getElementById('options-library-current-symbol');
  if (current) current.textContent = symbol;
}
function selectCryptoLibraryAsset(symbol) {
  if (activeMarketScope !== 'crypto' || typeof bnSetSymbol !== 'function') return;
  const selected = String(symbol || '').toUpperCase();
  activeWorkspaceId = 'crypto-quotes';
  bnCurrentSymbol = selected;
  setWorkspaceInstrument(selected);
  const symbolSelect = document.getElementById('bn-symbol');
  if (symbolSelect) symbolSelect.value = selected;
  showTab('binance', null, { scopeAlreadySynced: true });
}
function applySidebarScope() {
  const layout = document.querySelector('.layout');
  const instrumentLibraryHidden = activeMarketScope === 'overview';
  layout?.classList.toggle('instrument-library-hidden', instrumentLibraryHidden);
  const library = document.getElementById('stock-instrument-library');
  const marketLibrary = document.getElementById('market-instrument-library');
  const empty = document.getElementById('no-selection');
  const outcomes = document.getElementById('outcomes-container');
  const title = document.getElementById('sidebar-title');
  const subtitle = document.getElementById('sidebar-subtitle');
  const stockScope = activeMarketScope === 'stocks';
  if (library) library.style.display = stockScope ? 'block' : 'none';
  if (marketLibrary) {
    marketLibrary.hidden = stockScope;
    marketLibrary.querySelectorAll('[data-market-library]').forEach(node => { node.hidden = node.dataset.marketLibrary !== activeMarketScope; });
  }
  if (stockScope) {
      if (empty) empty.style.display = 'none';
      if (outcomes) outcomes.style.display = 'none';
      if (title) title.textContent = '股票标的库';
      if (subtitle) subtitle.textContent = '点击自选或模拟持仓，加载全部股票工作区';
      loadStockInstrumentLibrary();
      return;
    }

    if (activeMarketScope === 'crypto') {
        if (typeof renderCryptoLibraryQuick === 'function') renderCryptoLibraryQuick();
    } else if (activeMarketScope === 'options') {
        if (typeof renderOptionsLibraryQuick === 'function') renderOptionsLibraryQuick();
    } else if (activeMarketScope === 'prediction') {
        if (typeof renderPredictionLibraryQuick === 'function') renderPredictionLibraryQuick();
      }


    const cryptoCurrent = document.getElementById('crypto-library-current-symbol');
    if (cryptoCurrent && activeMarketScope !== 'crypto') {
      cryptoCurrent.textContent = '--';
    }
    const optionsCurrent = document.getElementById('options-library-current-symbol');
    if (optionsCurrent) optionsCurrent.textContent = '--';
    const predictionCurrent = document.getElementById('prediction-library-current-symbol');
    if (predictionCurrent) predictionCurrent.textContent = '--';
    const stockCurrent = document.getElementById('stock-library-current-symbol');
    if (stockCurrent && activeMarketScope !== 'stocks') {
      stockCurrent.textContent = '--';
    }

      if (title) title.textContent = activeMarketScope === 'overview' ? '总体标的库' : activeMarketScope === 'watchlist' ? '自选标的库' : `${marketResearchLabel(activeMarketScope)}标的库`;
      if (subtitle) subtitle.textContent = '点击标的切换当前市场工作区';
      if (empty) empty.style.display = 'none';
      if (outcomes) outcomes.style.display = 'none';

  if (title) title.textContent = activeMarketScope === 'overview' ? '总体标的库' : activeMarketScope === 'watchlist' ? '自选标的库' : `${marketResearchLabel(activeMarketScope)}标的库`;
  if (subtitle) subtitle.textContent = '点击标的切换当前市场工作区';
  if (empty) empty.style.display = 'none';
  if (outcomes) outcomes.style.display = 'none';
}
function ensureMacroWorkspace() {
  const macro = document.getElementById('macro-tab');
  const stocks = document.getElementById('stocks-tab');
  if (!macro || !stocks || macro.dataset.ready === '1') return;
  for (const key of ['stocks-global-spot', 'stocks-macro', 'stocks-calendar']) {
    const section = stocks.querySelector(`[data-collapse-key="${key}"]`);
    if (section) {
      section.dataset.marketScopes = 'common';
      macro.appendChild(section);
    }
  }
  macro.dataset.ready = '1';
}
function readInitialMarketScope() {
  const queryScope = new URLSearchParams(location.search).get('market');
  if (isMarketScope(queryScope)) return queryScope;
  try {
    const stored = localStorage.getItem('mm-market-scope');
    if (isMarketScope(stored)) return stored;
  } catch (e) {}
  return 'overview';
}
function bindCompactNavigation(bar) {
  if (bar.dataset.compactBound === '1') return;
  bar.dataset.compactBound = '1';
  const close = () => bar.querySelectorAll('details[open]').forEach(menu => { menu.open = false; });
  bar.addEventListener('click', event => { if (event.target.closest('button')) close(); });
  bar.addEventListener('toggle', event => {
    if (!event.target.open) return;
    bar.querySelectorAll('details[open]').forEach(menu => { if (menu !== event.target) menu.open = false; });
  }, true);
  document.addEventListener('pointerdown', event => { if (!bar.contains(event.target)) close(); });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = bar.querySelector('details[open]');
    if (!menu) return;
    const restoreFocus = menu.contains(document.activeElement);
    close();
    if (restoreFocus) {
      event.preventDefault();
      event.stopPropagation();
      menu.querySelector('summary')?.focus();
    }
  }, true);
}
function renderMarketScopeBar() {
  const bar = document.getElementById('market-scope-bar');
  if (!bar) return;
  const scopes = MARKET_SCOPES.map(scope => `<button class="market-scope-btn${scope.id === activeMarketScope ? ' active' : ''}" data-market-scope="${scope.id}" aria-current="${scope.id === activeMarketScope ? 'page' : 'false'}" onclick="setMarketScope('${scope.id}')">${scope.label}</button>`).join('');
  const actions = [
    '<button class="market-scope-btn market-scope-action" onclick="openGlobalSearch()">🔎 搜索</button>',
    '<button class="market-scope-btn market-scope-action admin" data-admin-entry="settings" onclick="showTab(\'settings\')">⚙️ 总设置</button>',
    '<button class="market-scope-btn market-scope-action admin" data-admin-entry="ops" onclick="showTab(\'ops\')">🤖 自动化运营</button>',
  ].filter((_, index) => !window.mm_isGuest || index === 0).join('');
  const current = MARKET_SCOPES.find(scope => scope.id === activeMarketScope) || MARKET_SCOPES[0];
  const utilities = UTILITY_NAV_ITEMS.map(([tab, label]) => `<button class="utility-nav-btn" data-tab="${tab}" onclick="showTab('${tab}', this)">${label}</button>`).join('');
  setNavigationMarkup(bar, `<details class="compact-nav-menu" data-compact-market><summary class="market-scope-btn">${current.label} · 切换市场</summary><div class="compact-nav-panel">${scopes}</div></details><details class="compact-nav-menu" data-compact-tools><summary class="market-scope-btn">通用工具与设置</summary><div class="compact-nav-panel">${utilities}${actions}</div></details>`);
  bindCompactNavigation(bar);
}
function renderUtilityNav() {
  const bar = document.getElementById('utility-nav-bar');
  if (!bar) return;
  if (!bar.hidden) bar.hidden = true;
}
function renderCoreNav() {
  const items = CORE_NAV_ITEMS.filter(([tab]) => !(window.mm_isGuest && GUEST_ADMIN_TABS.has(tab)));
  const navigationItems = items.map(([tab, label]) => tab === 'radar' ? [marketRadarTab(), marketRadarLabel()] : [tab, label]);
  const markup = navigationItems.map(([tab, label]) => `<button class="core-workspace-btn" data-tab="${tab}" onclick="showTab('${tab}', this)">${label}</button>`).join('');
  const desktop = document.getElementById('core-workspace-nav');
  setNavigationMarkup(desktop, markup);
  const mobile = document.getElementById('mobile-nav');
  setNavigationMarkup(mobile, navigationItems.map(([tab, label]) => `<button class="mnav-btn" data-tab="${tab}" onclick="mobileTab('${tab}')"><span>${label.slice(0, 2)}</span><small>${label.slice(2).trim()}</small></button>`).join(''));
}
function mountStockChartWorkspace() {
  if (activeMarketScope !== 'stocks' || !['stock-quotes', 'radar'].includes(activeWorkspaceId)) return false;
  const template = document.getElementById('stock-chart-template');
  if (!template?.content) return false;
  if (!window.MoneyTradingChart || !window.MoneyChartAnalysis) {
    const status = document.getElementById('stock-chart-mount-status');
    const message = status?.querySelector('[data-stock-chart-mount-message]') || status;
    if (message) message.textContent = '正在加载图表工作区…';
    status?.setAttribute('aria-busy', 'true');
    window.MoneyWorkspaceModules?.ensure('charts').catch(error => {
      if (!status?.isConnected) return;
      status.setAttribute('aria-busy', 'false');
      if (message) message.textContent = (error.message || '图表资源加载失败') + '，请重试。';
    });
    return false;
  }
  template.replaceWith(template.content);
  document.getElementById('stock-chart-mount-status')?.remove();
  document.querySelectorAll('.stock-kline-period').forEach(button => button.classList.toggle('active', button.dataset.klinePeriod === currentStockKlinePeriod));
  initializeDashboardCollapses();
  renderChartPatternControls();
  syncStockChartCompanionControls();
  bindStockChartCompanionSelection();
  if(window.MoneyChartStrategyControls)renderAdvancedChartStrategyControls('stock');
  return true;
}
function renderNavigationState() {
  mountStockChartWorkspace();
  ensureMacroWorkspace();
  renderMarketScopeBar();
  renderUtilityNav();
  renderCoreNav();
  renderWorkspaceSidebar();
  loadWorkspaceDashboardCards();
  if (activeMarketScope === 'watchlist') loadWorkspaceWatchlist();
  document.querySelectorAll('[data-market-scope]').forEach(node => node.classList.toggle('active', node.dataset.marketScope === activeMarketScope));
  document.querySelectorAll('[data-tab]').forEach(node => node.classList.toggle('active', node.dataset.tab === (window.mm_active_tab || 'command')));
  applyMarketScopeView();
  applySidebarScope();
  const activeContent = document.querySelector('.tab-content.active');
  if (activeContent) activeContent.hidden = false;
  if (activeWorkspaceId === 'screener') loadMarketResearch();
  if (activeMarketScope === 'watchlist') loadStockWatchlistLibrary();
}
function setMarketScope(scope, options = {}) {
  if (!isMarketScope(scope)) return;
  window.mm_workspaceFromHistory = false;
  abortMarketScopedRequests();
  activeMarketScope = scope;
  activeWorkspaceId = defaultWorkspaceForMarketScope(scope);
  currentInstrumentId = null;
  marketScopeRequestEpoch += 1;
    syncWorkspaceContextUrl(); // clear url instrument
  if (typeof loadedStockSections !== 'undefined') loadedStockSections.clear();
  if (typeof eventCalendarState !== 'undefined') { eventCalendarState.cache = null; eventCalendarState.cacheAt = 0; }
  if (window.mm_screenerState) window.mm_screenerState.page = 1;
  const compareIds = document.getElementById('market-compare-ids');
  if (compareIds) compareIds.value = '';
  const compareResults = document.getElementById('market-compare-results');
  if (compareResults) compareResults.textContent = '最多比较 6 个同市场标的。';
  const screenerFields = document.getElementById('market-screener-fields');
  if (screenerFields) screenerFields.innerHTML = '<span class="empty-tip">选择市场后加载筛选字段</span>';
  const screenerResults = document.getElementById('market-screener-results');
  if (screenerResults) screenerResults.textContent = '只显示当前市场的可用标的。';
  const cryptoPrices = document.getElementById('binance-prices');
  if (cryptoPrices) cryptoPrices.innerHTML = '';

  const aiOutput = document.getElementById('ai-commentary');
  if (aiOutput) aiOutput.textContent = '暂无当前市场大局观和事件解读';
  const tradeAssistant = document.getElementById('trade-assistant');
  if (tradeAssistant) tradeAssistant.innerHTML = '';
  const portfolioRisk = document.getElementById('portfolio-risk');
  if (portfolioRisk) portfolioRisk.innerHTML = '';

  const backtestResults = document.getElementById('backtest-results');
  if (backtestResults) backtestResults.innerHTML = '';
  const backtestCompare = document.getElementById('backtest-compare');
  if (backtestCompare) backtestCompare.innerHTML = '';
  lastBacktestResult = null;
  const btMarketId = document.getElementById('bt-market-id');
  if (btMarketId) btMarketId.value = '';

  document.body.dataset.marketScope = scope;
  try { localStorage.setItem('mm-market-scope', scope); } catch (e) {}
  syncWorkspaceContextUrl();
  renderNavigationState();
  updateBacktestScopeNote();
  renderBacktestCandidates();
  const backtestInput = document.getElementById('bt-market-id');
  if (backtestInput) backtestInput.value = '';
  loadNewsTicker();
  if (scope === 'overview') loadMarketOverview();
  if (scope === 'overview') loadCrossAssetCorrelation();
  if (options.openTab !== false) showTab(defaultTabForMarketScope(scope), null, { scopeAlreadySynced: true });
}
function marketScopeRequestToken() { return { scope: activeMarketScope, epoch: marketScopeRequestEpoch }; }
function isCurrentMarketScopeToken(token) { return token?.scope === activeMarketScope && token?.epoch === marketScopeRequestEpoch; }
let marketResearchController = null;
function marketResearchLabel(scope) {
  return { stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场' }[scope] || '当前市场';
}
function marketResearchEscape(value) {
  return instrumentDetailEscape(String(value ?? ''));
}
async function loadMarketResearch(page = 1) {
  const fieldsEl = document.getElementById('market-screener-fields');
  const resultsEl = document.getElementById('market-screener-results');
  if (!fieldsEl || !resultsEl || !['stocks', 'options', 'crypto', 'prediction'].includes(activeMarketScope)) return;
  marketResearchController?.abort();
  marketResearchController = new AbortController();
  const controller = marketResearchController;
  const token = marketScopeRequestToken();
  fieldsEl.innerHTML = '<span class="empty-tip">正在读取当前市场筛选字段…</span>';
  resultsEl.textContent = `正在读取${marketResearchLabel(activeMarketScope)}标的…`;
  try {
    const query = new URLSearchParams({ scope: activeMarketScope, page: String(Math.max(1, page)), pageSize: '50' });
    const response = await fetch(`/api/screener?${query.toString()}`, { cache: 'no-store', signal: controller.signal });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '筛选数据暂不可用');
    if (!isCurrentMarketScopeToken(token) || controller.signal.aborted) return;
    renderMarketScreener(payload.data || {});
  } catch (error) {
    if (error?.name === 'AbortError') return;
    if (isCurrentMarketScopeToken(token)) {
      fieldsEl.innerHTML = '<span class="empty-tip">当前市场筛选字段暂不可用</span>';
      resultsEl.textContent = error?.message || '当前市场筛选数据暂不可用';
    }
  }
}
window.mm_screenerState = window.mm_screenerState || { page: 1, totalPages: 1 };
function renderMarketScreener(data) {
  const fieldsEl = document.getElementById('market-screener-fields');
  const resultsEl = document.getElementById('market-screener-results');
  if (!fieldsEl || !resultsEl) return;
  const fields = Array.isArray(data.fields) ? data.fields : (window.mm_screenerState.fields || []);
  const rows = Array.isArray(data.rows) ? data.rows : (window.mm_screenerState.rows || []);
  window.mm_screenerState.rows = rows;
  window.mm_screenerState.fields = fields;
  window.mm_screenerState.page = Number(data.page) || window.mm_screenerState.page || 1;
  window.mm_screenerState.totalPages = Number(data.totalPages) || 1;
  const options = fields.map(field => `<option value="${marketResearchEscape(field.key)}">${marketResearchEscape(field.label)}</option>`).join('');
  const extraBtns = `<button class="tab" type="button" onclick="exportScreenerCSV()">📥 导出</button>` + (window.mm_isGuest ? '' : `<button class="tab" type="button" onclick="saveMarketScreenerTemplate()">💾 保存模板</button>`);
  fieldsEl.innerHTML = fields.length
    ? `<select id="market-screener-field" aria-current="page" aria-label="筛选字段">${options}</select><input id="market-screener-min" type="number" step="any" placeholder="最小值" aria-current="page" aria-label="最小值"><button class="tab" type="button" onclick="loadMarketScreenerFilter()">应用筛选</button>${extraBtns}`
    : '<span class="empty-tip">当前市场暂无可用筛选字段</span>';
  if (!rows.length) {
    resultsEl.innerHTML = `<div class="empty-tip">暂无${marketResearchEscape(marketResearchLabel(activeMarketScope))}可用标的；数据源可能暂时不可用。</div>`;
    return;
  }
  const page = window.mm_screenerState.page || 1;
  const totalPages = window.mm_screenerState.totalPages || 1;
  const screenerActions = Array.isArray(data.actions) ? data.actions : [];
  const actionButton = (action, index) => {
    const handlers = {
      detail: `openScreenerDetail(${index})`,
      compare: `addScreenerIdToCompare(this.closest('[data-instrument-id]').dataset.instrumentId)`,
      watchlist: `addScreenerToWatchlist(${index})`,
      candidate: `saveScreenerCandidate(${index})`,
      alert: `createScreenerAlert(${index})`,
      backtest: `runScreenerBacktest(${index})`,
    };
    const icons = { detail: '详情', compare: '比较', watchlist: '⭐ 自选', candidate: '☆ 候选', alert: '🔔 提醒', backtest: '🧪 回测' };
    return handlers[action.id] ? `<button class="tab${action.id === 'backtest' ? ' active' : ''}" type="button" onclick="${handlers[action.id]}">${icons[action.id] || marketResearchEscape(action.label)}</button>` : '';
  };
  const listHtml = rows.map((row, index) => {
    const values = fields.slice(0, 3).map(field => `${marketResearchEscape(field.label)}: ${marketResearchEscape(row[field.key] ?? '—')}`).join(' · ');
    const id = marketResearchEscape(row.id || row.symbol || '');
    return `<article class="market-research-row" data-instrument-id="${id}"><strong>${marketResearchEscape(row.title || row.symbol || row.id)}</strong><span>${values}</span><div class="market-research-actions">${screenerActions.map(action => actionButton(action, index)).join('')}</div></article>`;
  }).join('');
  const paginationHtml = totalPages > 1 ? `<div style="display:flex;justify-content:center;gap:10px;margin-top:10px;"><button class="tab" onclick="loadMarketScreenerPage(${Math.max(1, page - 1)})">上一页</button><span style="padding:10px;font-size:12px;">${page} / ${totalPages}</span><button class="tab" onclick="loadMarketScreenerPage(${Math.min(totalPages, page + 1)})">下一页</button></div>` : '';
  resultsEl.innerHTML = listHtml + paginationHtml;
}

function exportScreenerCSV() {
  const rows = window.mm_screenerState?.rows || [];
  const fields = window.mm_screenerState?.fields || [];
  if (!rows.length || !fields.length) return;
  const csvCell = value => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = fields.map(f => csvCell(f.label)).join(',');
  const csv = [header, ...rows.map(row => fields.map(f => csvCell(row[f.key])).join(','))].join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `screener_${activeMarketScope}_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function saveMarketScreenerTemplate() {
  const field = document.getElementById('market-screener-field')?.value;
  const minimum = document.getElementById('market-screener-min')?.value;
  if (!field) { showToast('请先设置筛选条件', 'error'); return; }
  const name = prompt('请输入筛选模板名称：', `${marketResearchLabel(activeMarketScope)}_${field}_gte_${minimum || 0}`);
  if (!name) return;
  try {
    const filters = minimum !== '' ? { [field]: { gte: Number(minimum) } } : {};
    const sort = { field, direction: 'desc' };
    const payload = { name, scope: activeMarketScope, filters, sort };
    const response = await fetch('/api/screener/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || '保存模板失败');
    showToast('模板保存成功', 'success');
    window.MoneyMoneyExperience?.refreshScreenerMonitor?.(true);
  } catch (error) {
    showToast(error.message, 'error');
  }
}
async function loadMarketScreenerFilter(page = 1) {
  const field = document.getElementById('market-screener-field')?.value;
  const minimum = document.getElementById('market-screener-min')?.value;
  if (!field || minimum === '') return loadMarketResearch(1);
  const resultsEl = document.getElementById('market-screener-results');
  if (!resultsEl) return;
  marketResearchController?.abort();
  marketResearchController = new AbortController();
  const controller = marketResearchController;
  const token = marketScopeRequestToken();
  try {
    const query = new URLSearchParams({ scope: activeMarketScope, page: String(Math.max(1, page)), pageSize: '50', filters: JSON.stringify({ [field]: { gte: Number(minimum) } }), sort: JSON.stringify({ field, direction: 'desc' }) });
    const response = await fetch(`/api/screener?${query.toString()}`, { cache: 'no-store', signal: controller.signal });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '筛选失败');
    if (!isCurrentMarketScopeToken(token) || controller.signal.aborted) return;
    renderMarketScreener(payload.data || {});
  } catch (error) {
    if (error?.name === 'AbortError') return;
    if (isCurrentMarketScopeToken(token)) resultsEl.textContent = error?.message || '筛选失败';
  }
}
function loadMarketScreenerPage(page) {
  const minimum = document.getElementById('market-screener-min')?.value;
  return minimum === '' || minimum == null ? loadMarketResearch(page) : loadMarketScreenerFilter(page);
}
function screenerInstrumentRef(index) {
  const row = window.mm_screenerState?.rows?.[Number(index)];
  if (!row) return null;
  const raw = String(row.id || row.symbol || '').trim();
  if (!raw) return null;
  if (activeMarketScope === 'stocks') {
    const symbol = raw.split(':').pop().replace(/^us/i, '').toUpperCase();
    return { id: raw.includes(':') ? raw : `stock:us:${symbol}`, type: 'stock', venue: 'us', symbol, title: String(row.title || symbol), aliases: [] };
  }
  if (activeMarketScope === 'options') {
    const symbol = raw.split(':').pop().toUpperCase();
    return { id: raw.includes(':') ? raw : `option:cboe:${symbol}`, type: 'option', venue: 'cboe', symbol, title: String(row.title || symbol), aliases: [] };
  }
  if (activeMarketScope === 'crypto') {
    const symbol = raw.split(':').pop().toUpperCase();
    return { id: raw.includes(':') ? raw : `crypto:binance:${symbol}`, type: 'crypto', venue: 'binance', symbol, title: String(row.title || symbol), aliases: [] };
  }
  if (activeMarketScope === 'prediction') {
    const marketId = raw.split(':').pop();
    return { id: raw.includes(':') ? raw : `prediction:predictfun:${marketId}`, type: 'prediction', venue: 'predictfun', symbol: marketId, title: String(row.title || marketId), aliases: [] };
  }
  return null;
}
window.openScreenerDetail = function(index) {
  const instrument = screenerInstrumentRef(index);
  if (!instrument) { if (typeof window.showToast === 'function') window.showToast('当前市场暂无统一详情入口', 'info'); return; }
  setWorkspaceInstrument(instrument.symbol);
  openUnifiedInstrument(instrument);
};
window.runScreenerBacktest = function(index) {
  const instrument = screenerInstrumentRef(index);
  if (!instrument || !['stocks', 'crypto'].includes(activeMarketScope)) {
    if (typeof window.showToast === 'function') window.showToast('当前市场暂无可用的资产回测历史数据', 'info');
    return;
  }
  setWorkspaceInstrument(instrument.symbol);
  const input = document.getElementById('bt-market-id');
  if (input) input.value = instrument.symbol;
  showTab('backtest');
  setTimeout(() => runBacktest(), 0);
};
window.saveScreenerCandidate = function(index) {
  const instrument = screenerInstrumentRef(index);
  if (!instrument) return;
  const existing = readBacktestCandidates().filter(item => !(item.scope === activeMarketScope && item.instrument === instrument.symbol && item.source === 'screener'));
  writeBacktestCandidates([{ scope: activeMarketScope, instrument: instrument.symbol, strategyLabel: '筛选观察', source: 'screener', resultStatus: 'not-run', savedAt: new Date().toISOString() }, ...existing]);
  if (typeof window.showToast === 'function') window.showToast(`已保存 ${instrument.symbol} 为当前市场候选`, 'success');
};
window.addScreenerToWatchlist = async function(index) {
  const instrument = screenerInstrumentRef(index);
  if (!instrument || window.mm_isGuest) { if (typeof window.showToast === 'function') window.showToast(window.mm_isGuest ? '访客模式不能修改自选' : '当前标的暂不可加入自选', 'info'); return; }
  try {
    const response = await fetch('/api/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instrumentId: instrument.id }) });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '加入自选失败');
    if (typeof window.showToast === 'function') window.showToast(`已加入 ${instrument.symbol} 自选`, 'success');
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '加入自选失败', 'error'); }
};
window.createScreenerAlert = function(index) {
  const instrument = screenerInstrumentRef(index);
  if (!instrument) { if (typeof window.showToast === 'function') window.showToast('当前标的暂无提醒入口', 'info'); return; }
  setWorkspaceInstrument(instrument.symbol);
  window.mm_pendingAlertInstrument = instrument;
  showTab('alerts');
  if (typeof window.showToast === 'function') window.showToast(`已带入 ${instrument.symbol}，请在提醒区设置条件`, 'info');
};
function addScreenerIdToCompare(id) {
  const input = document.getElementById('market-compare-ids');
  if (!input || !id) return;
  const current = input.value.split(',').map(item => item.trim()).filter(Boolean);
  if (!current.includes(id) && current.length < 6) current.push(id);
  input.value = current.join(',');
  loadMarketCompare();
}
async function loadMarketCompare() {
  const input = document.getElementById('market-compare-ids');
  const resultsEl = document.getElementById('market-compare-results');
  if (!input || !resultsEl || !['stocks', 'options', 'crypto', 'prediction'].includes(activeMarketScope)) return;
  const ids = input.value.split(',').map(item => item.trim()).filter(Boolean).slice(0, 6);
  if (!ids.length) { resultsEl.textContent = '先从筛选结果选择标的，或输入同一市场的标的 ID。'; return; }
  try {
    const query = new URLSearchParams({ scope: activeMarketScope, ids: ids.join(',') });
    const response = await fetch(`/api/instruments/compare?${query.toString()}`, { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.error || '比较数据暂不可用');
    const rows = Array.isArray(payload.data) ? payload.data : [];
    const largestChange = Math.max(1, ...rows.map(item => Math.abs(Number(item.quote?.changePct) || 0)));
    resultsEl.innerHTML = rows.length ? rows.map(item => {
      const price = item.quote?.price != null && Number.isFinite(Number(item.quote.price)) ? Number(item.quote.price).toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—';
      const changePct = item.quote?.changePct != null && Number.isFinite(Number(item.quote.changePct)) ? Number(item.quote.changePct) : null;
      const change = changePct == null ? '暂无涨跌' : `${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%`;
      const barWidth = changePct == null ? 0 : Math.max(3, Math.min(100, Math.abs(changePct) / largestChange * 100));
      const barDirection = changePct == null || changePct === 0 ? 'flat' : changePct > 0 ? 'up' : 'down';
      const freshness = item.freshness?.status === 'fresh' ? '数据新鲜' : item.freshness?.status === 'stale' ? '数据可能过期' : '数据不可用';
      const fetchedAt = item.freshness?.fetchedAt ? new Date(item.freshness.fetchedAt).toLocaleString('zh-CN') : '时间未知';
      const sources = item.sourceStatus && typeof item.sourceStatus === 'object'
        ? Object.entries(item.sourceStatus).map(([source, status]) => `${source}: ${status}`).slice(0, 2).join(' · ')
        : String(item.sourceStatus || '来源未提供');
      return `<div class="market-compare-row"><strong>${marketResearchEscape(item.title || item.symbol)}</strong><span>价格 ${marketResearchEscape(price)} · 单日变化 ${marketResearchEscape(change)} · ${freshness} · ${marketResearchEscape(sources)} · ${marketResearchEscape(fetchedAt)}</span><div class="mm-peer-compare-track" aria-label="单日涨跌幅对比（非累计收益）"><i class="mm-peer-compare-bar ${barDirection}" style="width:${barWidth}%"></i></div></div>`;
    }).join('') : '暂无可比较数据。';
  } catch (error) {
    resultsEl.textContent = error?.message || '比较数据暂不可用';
  }
}

function toggleRightLibrary() {
  const shell = document.getElementById('market-workspace-shell');
  const toggleBtn = document.getElementById('right-library-toggle');
  if (shell.getAttribute('data-right-library') === 'collapsed') {
    shell.removeAttribute('data-right-library');
    if (toggleBtn) toggleBtn.textContent = '›';
  } else {
    shell.setAttribute('data-right-library', 'collapsed');
    if (toggleBtn) toggleBtn.textContent = '‹';
  }
}
function closeInstrumentDetail() {
  document.getElementById('instrument-detail-overlay')?.classList.remove('open');
}
function instrumentDetailEscape(value) { return globalSearchEscape(value); }
function formatSourceEvidence(item = {}) {
  const url = String(item.sourceUrl || item.url || '').trim();
  const safeUrl = /^https?:\/\//i.test(url) ? url : '';
  const sourceName = item.sourceName || item.source || '未知来源';
  const sourceType = item.sourceType || 'media';
  const typeLabel = { media: '媒体', official: '官方', company: '公司', 'market-data': '市场数据', prediction: '预测市场' }[sourceType] || sourceType;
  const status = item.sourceStatus || 'live';
  const statusLabel = { live: '实时', ok: '可用', stale: '缓存', cached: '缓存', partial: '部分可用', unavailable: '不可用', error: '错误' }[status] || status;
  const publishedAt = item.publishedAt || item.date || item.time;
  const timelineTimestamp = item.occurredAt || item.scheduledAt || publishedAt;
  const timelineLabel = item.occurredAt ? '发生' : item.scheduledAt ? '计划' : publishedAt ? '发布' : '时间';
  const fetchedAt = item.fetchedAt;
  const formatTime = value => {
    if (!value) return '时间未知';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString('zh-CN');
  };
  const statusText = status === 'live' || status === 'ok'
    ? `来源：${instrumentDetailEscape(statusLabel)}`
    : `来源：${instrumentDetailEscape(statusLabel)}${fetchedAt ? ` · 抓取 ${instrumentDetailEscape(formatTime(fetchedAt))}` : ''}`;
  return `<article class="source-evidence-card">
    <div class="source-evidence-title">${instrumentDetailEscape(item.title || '未命名事件')}</div>
    <div class="source-evidence-meta">
      <span>${instrumentDetailEscape(sourceName)}</span><span>·</span>
      <span>${instrumentDetailEscape(typeLabel)}</span><span>·</span>
      <span>${instrumentDetailEscape(timelineLabel)} ${instrumentDetailEscape(formatTime(timelineTimestamp))}</span><span>·</span>
      <span>${statusText}</span>
    </div>
    ${safeUrl
      ? `<a class="source-evidence-link" href="${instrumentDetailEscape(safeUrl)}" target="_blank" rel="noopener noreferrer">查看原文 ↗</a>`
      : '<span class="source-evidence-link source-evidence-link-disabled">暂无可用原文</span>'}
  </article>`;
}
function renderInstrumentDetail(data) {
  const instrument = data.instrument || {};
  const title = document.getElementById('instrument-detail-title');
  const sub = document.getElementById('instrument-detail-sub');
  const content = document.getElementById('instrument-detail-content');
  if (!title || !sub || !content) return;
  const statusLabels = { live: '实时', cached: '缓存', degraded: '部分可用', unavailable: '不可用' };
  const overviewStatus = data.status?.state || (data.freshness?.status === 'fresh' ? 'live' : data.freshness?.status === 'stale' ? 'cached' : status === 'degraded' ? 'degraded' : 'unavailable');
  title.textContent = instrument.title || instrument.symbol || '标的详情';
  sub.textContent = `${instrument.id || ''} · 数据${statusLabels[overviewStatus] || '不可用'}${data.status?.reason ? ` · ${data.status.reason}` : ''}`;
  window.mm_currentInstrument = instrument;
  const actions = window.mm_isGuest
    ? '<span class="briefing-chip">访客模式：只读</span>'
    : '<button class="tab active" onclick="addCurrentInstrumentToWatchlist()">⭐ 加入自选</button><button class="tab" onclick="showTab(\'alerts\');closeInstrumentDetail()">🔔 设置提醒</button><button class="tab" onclick="startAiRunnerFromInstrument()">🤖 AI 跑单</button><button class="tab" onclick="showTab(\'paper\');closeInstrumentDetail()">📈 模拟交易</button>';
  const quote = data.quote || data.marketData || {};
  const quoteEntries = Object.entries(quote).filter(([key]) => ['symbol','price','change24hPct','changePct','yesPrice','noPrice','modelProbability','high24h','low24h'].includes(key));
  const sourceRows = Object.entries(data.sourceStatus || {}).map(([key, value]) => `<span class="briefing-chip">${instrumentDetailEscape(key)} · ${value === 'ok' ? '正常' : value === 'stale' ? '过期' : '不可用'}</span>`).join('');
  const sectionRows = (data.sections || []).map(section => `<span class="briefing-chip" title="${instrumentDetailEscape(section.reason || '')}">${instrumentDetailEscape(section.label)} · ${statusLabels[section.status] || '不可用'}${section.reason ? ` · ${instrumentDetailEscape(section.reason)}` : ''}</span>`).join('');
  const eventRows = (data.events || []).slice(0, 6).map(item => `<div style="padding:8px 0;border-bottom:1px solid var(--border);"><strong>${instrumentDetailEscape(item.titleZh || item.title)}</strong><div style="font-size:11px;color:var(--text-secondary);">${instrumentDetailEscape(item.date)} · ${instrumentDetailEscape(item.impact)}${item.actual ? ` · 结果 ${instrumentDetailEscape(item.actual)}` : ''}</div></div>`).join('') || '<div style="color:var(--text-secondary);">暂无事件</div>';
  const newsRows = (data.news || []).slice(0, 6).map(item => `<div style="padding:8px 0;border-bottom:1px solid var(--border);"><a href="${instrumentDetailEscape(item.url || '#')}" target="_blank" rel="noreferrer">${instrumentDetailEscape(item.title)}</a><div style="font-size:11px;color:var(--text-secondary);">${instrumentDetailEscape(item.source)} · ${instrumentDetailEscape(item.publishedAt)}</div></div>`).join('') || '<div style="color:var(--text-secondary);">暂无相关新闻</div>';
  content.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">${actions}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;"><span class="briefing-chip">总状态 · ${instrumentDetailEscape(statusLabels[overviewStatus] || '不可用')}</span>${sectionRows}</div><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">${quoteEntries.map(([key, value]) => `<span class="briefing-chip">${instrumentDetailEscape(key)} <strong>${instrumentDetailEscape(typeof value === 'number' ? Number(value).toFixed(4) : value)}</strong></span>`).join('')}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">${sourceRows}</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;">
      <section class="glass-card" style="padding:14px;"><strong>🧠 AI 分析</strong><p style="white-space:pre-wrap;line-height:1.6;margin-top:8px;color:var(--text-secondary);">${instrumentDetailEscape(data.analysis?.text || '暂不可用')}</p></section>
      <section class="glass-card" style="padding:14px;"><strong>📅 事件</strong><div style="margin-top:8px;">${eventRows}</div></section>
      <section class="glass-card" style="padding:14px;"><strong>📰 新闻</strong><div style="margin-top:8px;">${newsRows}</div></section>
    </div>`;
}
async function addCurrentInstrumentToWatchlist() {
  const instrument = window.mm_currentInstrument;
  if (!instrument?.id) return;
  try {
    const response = await fetch('/api/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instrumentId: instrument.id }) });
    const body = await response.json();
    if (!body.success) throw new Error(body.error || '加入自选失败');
    if (typeof window.showToast === 'function') window.showToast('已加入统一自选', 'success');
  } catch (error) { if (typeof window.showToast === 'function') window.showToast(error.message || '加入自选失败', 'error'); }
}
function startAiRunnerFromInstrument() {
  const instrument = window.mm_currentInstrument;
  if (!instrument?.id) return;
  const venue = instrument.type === 'stock' ? 'Stocks' : instrument.type === 'crypto' ? 'Binance' : 'Predict.fun';
  const symbol = instrument.type === 'prediction' ? (instrument.marketId || instrument.symbol) : instrument.symbol;
  closeInstrumentDetail();
  showTab('paper');
  setTimeout(() => {
    const venueEl = document.getElementById('ai-runner-venue');
    const symbolEl = document.getElementById('ai-runner-symbol');
    if (venueEl) venueEl.value = venue;
    if (symbolEl) { symbolEl.value = symbol || ''; symbolEl.focus(); }
    if (typeof window.showToast === 'function') window.showToast(`已带入 ${instrument.title || symbol}，请填写预算后启动 AI 跑单`, 'info');
  }, 80);
}
async function openUnifiedInstrument(instrument) {
  const overlay = document.getElementById('instrument-detail-overlay');
  const content = document.getElementById('instrument-detail-content');
  if (!overlay || !content || !instrument) return;
  overlay.classList.add('open');
  content.innerHTML = '<div style="padding:30px;text-align:center;color:var(--text-secondary);">正在加载统一详情、事件、新闻和 AI 分析…</div>';
  const url = `/api/instruments/${encodeURIComponent(instrument.type)}/${encodeURIComponent(instrument.venue)}/${encodeURIComponent(instrument.symbol)}/overview?scope=${encodeURIComponent(activeMarketScope)}`;
  try {
    const response = await fetch(url);
    const body = await response.json();
    if (!body.success) throw new Error(body.error || '加载失败');
    renderInstrumentDetail(body.data);
  } catch (error) {
    content.innerHTML = `<div style="padding:24px;color:var(--red);">${instrumentDetailEscape(error.message || '详情加载失败')}</div>`;
  }
}
function showTab(tab, clicked, options = {}) {
  const workspaceStartedAt = performance.now();
  if (window.mm_isGuest && GUEST_ADMIN_TABS.has(tab)) {
    if (typeof window.showToast === 'function') window.showToast('访客模式仅支持只读浏览', 'error');
    return;
  }
  const targetTab = tab === 'radar' ? marketRadarTab() : tab;
  const impliedScope = marketScopeForTab(tab);
  if (!options.scopeAlreadySynced && impliedScope && impliedScope !== activeMarketScope) setMarketScope(impliedScope, { openTab: false });
  window.mm_active_tab = targetTab;
  window.dispatchEvent(new CustomEvent('mm-tab-context', { detail: { tab: targetTab, market: activeMarketScope, instrument: currentInstrumentFilterId() } }));
  try { localStorage.setItem('mm-last-tab', targetTab); } catch (e) {}
  // Only navigation tabs belong to showTab. K-line period controls also use
  // the shared .tab visual class and must retain their own active state.
  document.querySelectorAll('.tabs .tab').forEach((t) => t.classList.remove('active'));
  const button = clicked || [...document.querySelectorAll('.tabs .tab')].find(item => (item.getAttribute('onclick') || '').includes(`'${targetTab}'`));
  if (button) button.classList.add('active');
  const targetContent = document.getElementById(targetTab + '-tab');
  if (!targetContent) return;
  document.querySelectorAll('.tab-content').forEach((c) => {
    c.classList.toggle('active', c === targetContent);
    c.hidden = c !== targetContent;
  });
  targetContent.hidden = false;
  document.querySelectorAll('.nav-sub-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === targetTab));
  document.querySelectorAll('.utility-nav-btn, .core-workspace-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === targetTab));
  document.querySelectorAll('.mnav-btn').forEach(button => button.classList.toggle('active', button.dataset.tab === targetTab));
  renderNavigationState();
  if (targetTab === 'positions') {
    loadPositions();
    if (activeMarketScope === 'watchlist') loadStockWatchlistLibrary();
  }
  if (targetTab === 'command') loadCommandCenter();
  if (targetTab === 'orders') loadOrders();
if (targetTab === 'paper') { loadPaperPortfolio(); loadAiRunners(); }
  if (targetTab === 'analysis') loadTradeAssistant();
  if (targetTab === 'news') loadNews();
  if (targetTab === 'settings') {loadSettings();loadConnectionInfo();loadSourceHealth();}
  if (targetTab === 'binance') loadBinanceDashboard();
  if (targetTab === 'stocks') queueOpenStockSections();
  if (targetTab === 'options') loadOptions();
  if (targetTab === 'macro') queueOpenStockSections();
  if (targetTab === 'radar') { loadPredictionRadar(); loadForecastLab(); }
  if (targetTab === 'risk') {
    loadPortfolioRisk();
    if (scopeAllowsView('overview prediction')) loadCalibration();
  }
  if (targetTab === 'alerts') loadAlerts();
  if (targetTab === 'whales') loadWhales();
  if (targetTab === 'strategies') loadStrategies();
if (targetTab === 'journal') loadJournal();
  if (targetTab === 'journal') loadReviewNotes();
  if (targetTab === 'research') loadResearchWorkspace();
  if (targetTab === 'ops') loadOpsConsole();
  recordMmPerformance('workspace', targetTab, performance.now() - workspaceStartedAt);
}
// --- Cross-platform Prediction Radar ---
function riskLevelColor(level) {
  return level === '危险' ? 'var(--red)' : level === '偏高' ? 'orange' : level === '观察' ? 'var(--yellow)' : 'var(--green)';
}
async function loadPortfolioRisk() {
  const host = document.getElementById('portfolio-risk');
  if (!host) return;
  if (currentRiskController) currentRiskController.abort();
  currentRiskController = new AbortController();
  const signal = currentRiskController.signal;
  updateScopedRiskLinks();
  const scopeToken = marketScopeRequestToken();
  host.innerHTML = '<div class="glass-card" style="padding:16px;border-radius:18px;">⏳ 正在汇总模拟持仓、助手信号、市场环境与预测雷达...</div>';
  try {
    const res = await fetch(scopedUrl('/api/risk/overview'), { cache: 'no-store', signal });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '风险总览暂不可用');
    if (!isCurrentMarketScopeToken(scopeToken)) return;
    const d = payload.data;
    let history = null;
    try {
      const historyRes = await fetch(scopedUrl('/api/risk/history?limit=72'), { cache: 'no-store', signal });
      const historyPayload = await historyRes.json();
      if (historyPayload.success) history = historyPayload.data;
    } catch {
      history = null;
    }
    if (!isCurrentMarketScopeToken(scopeToken)) return;
    const metric = (label, value, sub='') => `
      <div class="radar-fact"><small>${label}</small><b>${safeNewsText(value)}</b>${sub ? `<span style="font-size:10px;color:var(--text-secondary);">${safeNewsText(sub)}</span>` : ''}</div>`;
    const riskSparkline = (points) => {
      const rows = (points || []).slice(-12);
      if (rows.length < 2) return '';
      const width = 240;
      const height = 46;
      const padding = 5;
      const coords = rows.map((point, index) => {
        const x = padding + index * ((width - padding * 2) / (rows.length - 1));
        const y = height - padding - (Math.min(3, Math.max(0, Number(point.riskScore || 0))) / 3) * (height - padding * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      const color = history.trend.direction === 'worsening' ? 'var(--red)' : history.trend.direction === 'improving' ? 'var(--green)' : 'var(--purple)';
      const dots = rows.map((point, index) => {
        const [x, y] = coords[index].split(',');
        return `<circle cx="${x}" cy="${y}" r="2.1" fill="${color}"></circle>`;
      }).join('');
      return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;" role="img" aria-current="page" aria-label="风险等级趋势"><polyline points="${coords.join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline>${dots}</svg>`;
    };
    const actionCard = (item) => `
      <div class="risk-action-card">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <strong style="font-size:12px;">${safeNewsText(item.title)}</strong>
          <span class="briefing-chip">${safeNewsText(item.confidencePct)}%</span>
        </div>
        <small style="display:block;margin-top:4px;color:var(--text-secondary);">${safeNewsText(item.venueZh)} · ${safeNewsText(item.directionZh)} · 建议风险 ${safeNewsText(item.riskPct)}%</small>
      </div>`;
    const cautionCard = (item) => `
      <div class="risk-action-card" style="border-left:3px solid ${item.severityZh === '高' ? 'var(--red)' : item.severityZh === '中' ? 'orange' : 'var(--yellow)'};">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <strong style="font-size:12px;">${safeNewsText(item.titleZh)}</strong>
          <span class="briefing-chip">${safeNewsText(item.severityZh)}风险</span>
        </div>
        <small style="display:block;margin-top:4px;color:var(--text-secondary);line-height:1.5;">${safeNewsText(item.adviceZh)}</small>
      </div>`;
    const watchCard = (item, index) => {
      const watched = predictionWatchlist.has(item.watchToken);
      const title = item.url
        ? `<a href="${safeNewsText(item.url)}" target="_blank" rel="noreferrer" style="color:inherit;text-decoration:none;">${safeNewsText(item.titleZh)}</a>`
        : safeNewsText(item.titleZh);
      return `
        <div class="risk-action-card">
          <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
            <strong style="font-size:12px;line-height:1.45;min-width:0;">${index + 1}. ${title}</strong>
            <span class="briefing-chip">分歧 ${safeNewsText(item.edgePct)}%</span>
          </div>
          <small style="display:block;margin-top:4px;color:var(--text-secondary);line-height:1.5;">${safeNewsText(item.platform)} · 市场 ${safeNewsText(item.marketPct)}% vs 模型 ${safeNewsText(item.modelPct)}%</small>
          <small style="display:block;margin-top:3px;color:var(--text-secondary);">${safeNewsText(item.reasonZh)} · ${safeNewsText(item.dueLabelZh)}</small>
          <button class="tab ${watched ? 'active' : ''}" data-risk-watch-token="${safeNewsText(item.watchToken)}" data-risk-platform="${safeNewsText(item.platform)}" data-risk-market-id="${safeNewsText(item.marketId)}" style="width:100%;margin-top:8px;padding:6px;" ${watched ? 'disabled' : ''}>
            ${watched ? '★ 已关注' : '☆ 一键关注'}
          </button>
        </div>`;
    };
    const groups = (d.groups || []).map(item => `
      <tr>
        <td style="padding:8px;">${safeNewsText(item.name)}</td>
        <td style="padding:8px;text-align:right;">${item.openCount}</td>
        <td style="padding:8px;text-align:right;">$${safeNewsText(item.exposureUsd)}</td>
        <td style="padding:8px;text-align:right;">${safeNewsText(item.avgConfidencePct)}%</td>
      </tr>`).join('');
    const predictionWatchlistBlock = ['overview', 'prediction', 'watchlist'].includes(activeMarketScope) ? `
      <div class="risk-command" style="margin-top:14px;" data-risk-scopes="prediction">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-weight:800;font-size:14px;">🌐 高分歧预测关注清单</div>
          <button class="tab" onclick="showTab('radar')">打开预测雷达</button>
        </div>
        <div id="risk-radar-watchlist" style="margin-top:10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
          ${(d.radarWatchlist || []).map(watchCard).join('')}
        </div>
        ${!(d.radarWatchlist || []).length ? '<div style="margin-top:8px;color:var(--text-secondary);font-size:12px;">当前没有达到筛选门槛的高分歧对象；这通常表示更适合等待，而不是强行找机会。</div>' : ''}
      </div>` : '';
    host.innerHTML = `
      <div class="risk-command">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;">
          <div style="min-width:min(100%,340px);">
            <div style="font-size:11px;font-weight:800;letter-spacing:.4px;color:var(--text-secondary);">UNIFIED RISK COMMAND</div>
            <h2 style="margin:6px 0 0;font-size:21px;line-height:1.35;">统一风险指挥台</h2>
            <p style="margin:7px 0 0;font-size:13px;line-height:1.65;color:var(--text-secondary);">${safeNewsText(d.commandSummaryZh || '')}</p>
          </div>
          <div class="risk-level-badge" style="color:${riskLevelColor(d.riskLevelZh)};">${safeNewsText(d.riskLevelZh)}</div>
        </div>
        <div class="radar-facts" style="margin-top:16px;">
          ${metric('跟踪仓位', d.openCount)}
          ${metric('模拟敞口', '$' + safeNewsText(d.simulatedExposureUsd))}
          ${metric('最大集中', safeNewsText(d.concentrationPct) + '%', d.largestGroup)}
          ${metric('市场风险分', d.marketRiskScore ?? '—')}
          ${metric('环境提醒', d.cautions?.length || 0)}
          ${metric('临近截止', d.expiringSoonCount || 0)}
          ${metric('历史胜率', safeNewsText(d.winRatePct) + '%')}
          ${metric('95% VaR', '$' + safeNewsText(d.var95Usd))}
        </div>
        ${history ? `
          <div class="risk-trend" style="margin-top:12px;border-color:${history.trend.direction === 'worsening' ? 'color-mix(in srgb, var(--red) 45%, transparent)' : 'color-mix(in srgb, var(--border) 78%, transparent)'};">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
              <strong style="font-size:12.5px;">📈 风险记忆</strong>
              <span class="briefing-chip">${history.trend.direction === 'worsening' ? '恶化' : history.trend.direction === 'improving' ? '改善' : history.trend.direction === 'stable' ? '稳定' : '积累中'}</span>
            </div>
            ${riskSparkline(history.points)}
            <div style="margin-top:5px;font-size:12.5px;font-weight:700;">${safeNewsText(history.trend.headlineZh)}</div>
            <small style="display:block;margin-top:3px;color:var(--text-secondary);line-height:1.55;">${safeNewsText(history.trend.detailZh)}</small>
          </div>` : ''}
        <div style="margin-top:15px;display:flex;gap:8px;flex-wrap:wrap;">
          <span class="briefing-chip"><strong>${safeNewsText(d.signalBalanceZh)}</strong></span>
          <span class="briefing-chip">看多 ${safeNewsText(d.bullishSignals)} / 看空 ${safeNewsText(d.bearishSignals)}</span>
          <span class="briefing-chip">雷达快照 ${d.radarReady ? safeNewsText(d.radarCount) + ' 个对象' : '准备中'}</span>
          ${d.themeWarningZh ? `<span class="briefing-chip" style="color:var(--yellow);">🧩 ${safeNewsText(d.themeWarningZh)}</span>` : ''}
          <span class="briefing-chip">${safeNewsText(d.regimeZh)} · ${new Date(d.updatedAt).toLocaleTimeString()}</span>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px;" class="risk-grid">
        <div class="risk-command">
          <div style="font-weight:800;font-size:14px;">🧾 今日风险行动清单</div>
          <div style="margin-top:9px;display:flex;flex-direction:column;gap:8px;">
            ${(d.recommendationsZh || []).map((item, index) => `
              <div style="display:flex;gap:8px;align-items:flex-start;">
                <span class="briefing-chip" style="flex-shrink:0;">${index + 1}</span>
                <span style="font-size:12.5px;line-height:1.6;color:var(--text-secondary);">${safeNewsText(item)}</span>
              </div>`).join('')}
          </div>
        </div>
        <div class="risk-command">
          <div style="font-weight:800;font-size:14px;">🚦 环境提醒与高信心信号</div>
          <div style="margin-top:9px;display:flex;flex-direction:column;gap:8px;">
            ${(d.cautions || []).slice(0, 3).map(cautionCard).join('')}
            ${(d.actionSignals || []).slice(0, Math.max(0, 4 - (d.cautions || []).length)).map(actionCard).join('')}
            ${!(d.cautions || []).length && !(d.actionSignals || []).length ? '<div style="color:var(--text-secondary);font-size:12px;">暂无高风险提醒，也没有足够突出的信号。</div>' : ''}
          </div>
        </div>
      </div>
      <div class="risk-command" style="margin-top:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-weight:800;font-size:14px;">🧩 重复主题集中度</div>
          <span style="font-size:11px;color:var(--text-secondary);">同一主题分散在多个标的时，风险也会叠加</span>
        </div>
        <div style="margin-top:10px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;" id="risk-theme-clusters">
          ${(d.themeClusters || []).map(item => `
            <div class="risk-action-card">
              <div style="display:flex;justify-content:space-between;gap:8px;">
                <strong style="font-size:12px;">${safeNewsText(item.themeZh)}</strong>
                <span class="briefing-chip">${safeNewsText(item.count)} 个</span>
              </div>
              <small style="display:block;margin-top:4px;color:var(--text-secondary);">${safeNewsText(item.venuesZh.join(' / '))} · 敞口 $${safeNewsText(item.exposureUsd)}</small>
              <small style="display:block;margin-top:4px;color:var(--text-secondary);line-height:1.5;">${safeNewsText(item.samples.join('；'))}</small>
              <small style="display:block;margin-top:5px;color:var(--text-secondary);line-height:1.5;">${safeNewsText(item.adviceZh)}</small>
            </div>`).join('')}
        </div>
        ${!(d.themeClusters || []).length ? '<div style="margin-top:8px;color:var(--text-secondary);font-size:12px;">暂未发现明显的重复主题；当前分散度看起来更接近真实分散。</div>' : ''}
      </div>
      ${predictionWatchlistBlock}
      ${groups ? `<div class="risk-command" style="margin-top:14px;overflow:auto;"><table class="risk-table"><thead><tr><th style="text-align:left;">分组</th><th style="text-align:right;">数量</th><th style="text-align:right;">模拟敞口</th><th style="text-align:right;">平均信心</th></tr></thead><tbody>${groups}</tbody></table></div>` : ''}`;
  } catch (error) {
    if (error.name === 'AbortError') return;
    host.innerHTML = `<div class="glass-card" style="padding:16px;border-radius:18px;color:var(--red);">❌ ${safeNewsText(error.message)}</div>`;
  }
}
function updateScopedRiskLinks() {
  document.querySelectorAll('#risk-tab a[href^="/api/export/"]').forEach(link => {
    const path = link.getAttribute('href') || '';
    if (path.includes('/api/export/radar')) return;
    link.setAttribute('href', scopedUrl(path.split('?')[0]));
  });
}
async function loadCalibration() {
  const host = document.getElementById('calibration-panel');
  if (!scopeAllowsView('overview prediction')) {
    if (host) {
      host.innerHTML = '';
      host.dataset.scope = '';
    }
    return;
  }
  if (!host || host.dataset.scope === activeMarketScope) return;
  const scopeToken = marketScopeRequestToken();
  host.innerHTML = '<div class="glass-card" style="padding:16px;border-radius:18px;">⏳ 正在读取概率校准...</div>';
  try {
    const res = await fetch(scopedUrl('/api/calibration'), { cache: 'no-store' });
    const payload = await res.json();
    if (!payload.success) throw new Error(payload.error || '校准暂不可用');
    if (!isCurrentMarketScopeToken(scopeToken)) return;
    const d = payload.data;
    const rows = (d.buckets || []).map(item => `
      <tr><td style="padding:8px;">${safeNewsText(item.label)}</td><td style="padding:8px;text-align:right;">${item.count}</td><td style="padding:8px;text-align:right;">${safeNewsText(item.avgForecastPct)}%</td><td style="padding:8px;text-align:right;">${safeNewsText(item.hitRatePct)}%</td><td style="padding:8px;text-align:right;">${safeNewsText(item.brierScore)}</td></tr>`).join('');
    host.innerHTML = `
      <div class="glass-card" style="padding:20px;border-radius:20px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <span class="radar-chip"><strong>Brier</strong> ${safeNewsText(d.brierScore)}</span>
          <span class="radar-chip"><strong>LogLoss</strong> ${safeNewsText(d.logLoss)}</span>
          <span class="radar-chip"><strong>样本</strong> ${d.evaluated}</span>
        </div>
        ${rows ? `<table style="width:100%;border-collapse:collapse;font-size:12px;"><thead><tr><th style="text-align:left;padding:8px;">预测区间</th><th style="text-align:right;padding:8px;">数量</th><th style="text-align:right;padding:8px;">平均预测</th><th style="text-align:right;padding:8px;">实际命中</th><th style="text-align:right;padding:8px;">区间Brier</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
        <div style="margin-top:11px;font-size:12px;color:var(--text-secondary);">${safeNewsText(d.noteZh)}</div>
      </div>`;
    host.dataset.scope = activeMarketScope;
  } catch (error) {
    host.innerHTML = `<div class="glass-card" style="padding:16px;border-radius:18px;color:var(--red);">❌ ${safeNewsText(error.message)} <button onclick="loadCalibration()">重试</button></div>`;
  }
}
let predictionRadarState = { data: null, loading: false, searchTimer: null, cards: new Map() };
let predictionWatchlist = new Set(JSON.parse(localStorage.getItem('moneymoneyPredictionWatchlist') || '[]'));
let predictionHistoryCache = new Map();
const predictionHistoryControllers=new Map();
window.addEventListener('mm-workspace-context',()=>{for(const controller of predictionHistoryControllers.values())controller.abort();predictionHistoryControllers.clear();});
function predictionMarketToken(item) {
  const key = `${item.platform}::${item.id}`;
  let hash = 5381;
  for (let i = 0; i < key.length; i++) hash = ((hash * 33) ^ key.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}
function renderPredictionRuleAudit(comparisons) {
  if(!Array.isArray(comparisons)||!comparisons.length)return '<p>暂无同一事件可比较的规则版本；从当前真实来源开始保存，不推测过去规则。</p>';
  return '<details class="mm-paper-marker-detail"><summary>规则内容 / 截止 / 来源变化对照</summary>'+comparisons.map(row=>'<section><h4>'+safeNewsText(row.beforeAt)+' → '+safeNewsText(row.afterAt)+' · '+safeNewsText(row.status)+'</h4><p>规则Hash '+safeNewsText(row.beforeHash)+' → '+safeNewsText(row.afterHash)+'</p>'+(row.textChange?'<p>移除 <del style="white-space:pre-wrap">'+safeNewsText(row.textChange.removed||'（无）')+'</del></p><p>新增 <ins style="white-space:pre-wrap">'+safeNewsText(row.textChange.added||'（无）')+'</ins></p>':'<p>文本无法核验，不生成差异</p>')+(row.fields||[]).map(field=>'<p>'+safeNewsText(field.field)+'：'+safeNewsText(field.before||'未知')+' → '+safeNewsText(field.after||'未知')+'</p>').join('')+'<p>'+safeNewsText(row.reason)+'</p></section>').join('')+'</details>';
}
async function togglePredictionSettlement(token) {
  const item = predictionRadarState.cards.get(token);
  const panel = document.getElementById(`radar-settlement-${token}`);
  if (!item || !panel) return;
  if (panel.dataset.loaded === 'true') { panel.hidden = !panel.hidden; return; }
  panel.hidden = false;
  panel.innerHTML = '<div class="empty-tip">正在读取官方结算规则与证据...</div>';
  try {
    const response = await fetch(`/api/prediction/settlement/${encodeURIComponent(item.platform)}/${encodeURIComponent(item.id)}`);
    const body = await response.json();
    if (!response.ok || !body.success) throw new Error(body.reason || body.error || `HTTP ${response.status}`);
    const evidence = body.data || {};
    const statusText = { open: '开放中', closed: '已关闭，结果待核实', disputed: '结果争议中，待裁定', settled: '已结算', unknown: '来源状态未知', unavailable: '来源不可用', unsupported: '平台暂不支持' }[evidence.status] || '状态未知';
    const announcedText = evidence.announcedResult || '平台未公布明确的 YES/NO 结果';
    const resultText = evidence.result || '未提供可核实的最终结算结果';
    const sourceStatusText = { success: '本次刷新成功', cached: '使用缓存', failed: '来源刷新失败', unsupported: '平台不支持' }[body.sourceStatus] || body.sourceStatus || body.dataStatus || '状态未知';
    const resolution = evidence.resolutionEvidence || {};
    const payoutText = Array.isArray(resolution.payouts) ? resolution.payouts.join(' / ') : '未提供';
    const transactionText = resolution.transactionHash ? `${String(resolution.transactionHash).slice(0, 12)}…` : '未提供';
    const history = (body.history || []).map((revision, index) => `<div style="margin-top:4px;color:var(--text-secondary);">规则版本 ${index + 1} · ${safeNewsText(revision.capturedAt)} · ${safeNewsText(String(revision.rulesHash || '无规则文本').slice(0, 14))}</div>`).join('');
    const timeline = body.timeline || {};
    const timelineStatus = { recorded: '已记录', announced: '已观察到公布', 'not-disputed': '来源标记无争议', arbitrated: '已仲裁', disputed: '争议中', settled: '已核验结算', pending: '等待中', unavailable: '来源不可用', unknown: '未知 / 待核验' };
    const timelineHtml = Array.isArray(timeline.stages) ? `<section class="prediction-settlement-timeline"><h4>结算进度时间线</h4><ol>${timeline.stages.map(stage => {
      let sourceLink = '';
      try { const url = new URL(String(stage.sourceUrl || '')); if (url.protocol === 'https:') sourceLink = `<a href="${safeNewsText(url.href)}" target="_blank" rel="noopener noreferrer">证据 ↗</a>`; } catch {}
      const timeLabel = stage.at ? `${stage.timeKind === 'observed' ? '本地首次观察' : '来源时间'}：${safeNewsText(stage.at)}` : '时间未提供';
      return `<li data-stage="${safeNewsText(stage.key)}" data-status="${safeNewsText(stage.status)}"><span class="prediction-settlement-dot" aria-hidden="true"></span><div><b>${safeNewsText(stage.label)}</b> · ${safeNewsText(timelineStatus[stage.status] || stage.status)}<small>${timeLabel}</small><div>${safeNewsText(stage.detail)} ${sourceLink}</div></div></li>`;
    }).join('')}</ol>${timeline.ruleRevisions?.length ? `<details><summary>规则修订时间线（${timeline.ruleRevisions.length}）</summary>${timeline.ruleRevisions.map((revision,index)=>`<div>版本 ${index+1} · ${safeNewsText(revision.capturedAt || '时间未知')} · ${safeNewsText(revision.hash || '规则 Hash 未提供')}</div>`).join('')}</details>` : ''}</section>` : '';
    panel.innerHTML = `<div style="padding:9px;border:1px solid var(--border);border-radius:10px;background:var(--bg-secondary);font-size:11px;line-height:1.55;"><b>结算规则与证据 · ${safeNewsText(statusText)}</b><div style="margin-top:5px;">平台公布/报告结果：${safeNewsText(announcedText)}</div><div>最终结算结果：${safeNewsText(resultText)}</div><div>平台状态：${safeNewsText(evidence.platformStatus || '未提供')} · 争议：${safeNewsText(timelineStatus[timeline.stages?.find(stage => stage.key === 'dispute')?.status] || '未知 / 待核验')}</div><div>官方市场记录：${evidence.sourceUrl ? `<a href="${safeNewsText(evidence.sourceUrl)}" target="_blank" rel="noopener noreferrer">查看来源数据</a>` : '来源地址不可用'} · 规则来源：${evidence.resolutionSourceUrl ? `<a href="${safeNewsText(evidence.resolutionSourceUrl)}" target="_blank" rel="noopener noreferrer">打开官方规则来源</a>` : '平台未提供独立规则原文链接'} · 裁定记录：${evidence.determinationSourceUrl ? `<a href="${safeNewsText(evidence.determinationSourceUrl)}" target="_blank" rel="noopener noreferrer">打开官方 resolution API</a>` : '无独立裁定接口'}</div><div>裁定状态：${safeNewsText(resolution.status || '未提供')} · Payouts：${safeNewsText(payoutText)} · 交易哈希：${safeNewsText(transactionText)}</div><div>关闭时间：${safeNewsText(evidence.closeAt || '未提供')} · 判定时间：${safeNewsText(evidence.determinationAt || '未提供')} · 结算时间：${safeNewsText(evidence.settlementAt || '未提供')}</div><div>规则 Hash：${safeNewsText(evidence.rulesHash || '暂无规则文本')} · 证据 Hash：${safeNewsText(evidence.evidenceHash || '—')}</div>${timelineHtml}${evidence.rulesText ? `<details style="margin-top:5px;"><summary style="cursor:pointer;">查看结算规则</summary><div style="white-space:pre-wrap;margin-top:5px;">${safeNewsText(evidence.rulesText)}</div></details>` : ''}${history}<div style="color:var(--text-secondary);margin-top:5px;">来源刷新：${safeNewsText(sourceStatusText)} · 抓取 ${safeNewsText(evidence.capturedAt || body.updatedAt || '时间未知')} · ${safeNewsText(body.reason || evidence.reason || '结算信息仅作核对，不自动结算模拟持仓。')}</div></div>`;
    panel.insertAdjacentHTML('beforeend',renderPredictionRuleAudit(timeline.ruleComparisons));
    if(timeline.audit){const audit=document.createElement('details');audit.dataset.settlementAudit='';const data=timeline.audit;audit.innerHTML='<summary>结算结果一致性与等待时间</summary><p>'+safeNewsText(data.reason)+'</p><p>可核验等待 '+(data.observedWaitMs==null?'未知':(data.observedWaitMs/3600000).toFixed(2)+' 小时')+' · 资金可释放时间：未知</p>'+data.conflicts.map(row=>'<p>'+safeNewsText(row.reason)+' · '+safeNewsText(row.evidenceRefs.join(' / '))+'</p>').join('')+data.resultRevisions.map(row=>'<p>已保存最终结果 '+safeNewsText(row.before)+' → '+safeNewsText(row.after)+' · '+safeNewsText(row.beforeAt)+' → '+safeNewsText(row.afterAt)+' · '+safeNewsText(row.evidenceRefs.join(' / '))+'</p>').join('');panel.append(audit);}
    attachPredictionRelationshipCheck(panel,item);
    attachPredictionBasket(panel);
    panel.dataset.loaded = 'true';
  } catch (error) {
    panel.innerHTML = `<div class="empty-tip" style="color:var(--red);">结算证据不可用：${safeNewsText(error.message)} <button class="tab" onclick="delete document.getElementById('radar-settlement-${token}')?.dataset.loaded;togglePredictionSettlement('${token}')">重试</button></div>`;
  }
}
function attachPredictionRelationshipCheck(panel,item) {
  if(window.mm_isGuest===true||window.mm_isLoggedIn!==true)return;
  const details=document.createElement('details');details.className='mm-paper-marker-detail';
  const summary=document.createElement('summary');summary.textContent='两个事件的条件一致性检查';details.append(summary);
  const target=document.createElement('select');target.className='mm-input';target.setAttribute('aria-label','比较事件');
  const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='选择已加载事件（先打开其官方规则）';target.append(placeholder);
  const identities=new Set();for(const row of predictionRadarState.cards.values()){
    const identity='prediction:'+row.platform.toLowerCase()+':'+row.id;
    if(identity==='prediction:'+item.platform.toLowerCase()+':'+item.id||identities.has(identity)||!['Kalshi','Polymarket'].includes(row.platform))continue;
    identities.add(identity);const option=document.createElement('option');option.value=identity;option.textContent=row.platform+' · '+(row.titleZh||row.title);target.append(option);
  }
  const relation=document.createElement('select');relation.className='mm-input';relation.setAttribute('aria-label','显式关系假设');
  for(const [value,text] of [['mutually-exclusive','两事件互斥（不假设穷尽）'],['left-implies-right','当前事件成立必然包含所选事件'],['equivalent','两事件结算条件等价']]){const option=document.createElement('option');option.value=value;option.textContent=text;relation.append(option);}
  const label=document.createElement('label'),confirm=document.createElement('input');confirm.type='checkbox';label.append(confirm,' 我已阅读双方规则；这是我声明的研究假设，不是系统核验的事实');
  const button=document.createElement('button');button.type='button';button.className='btn btn-secondary';button.textContent='检查现有快照';
  const output=document.createElement('p');output.setAttribute('aria-live','polite');
  details.append(target,relation,label,button,output);panel.append(details);
  const saveLabel=document.createElement('label'),save=document.createElement('input');save.type='checkbox';save.setAttribute('data-prediction-relationship-save','');saveLabel.append(save,' 同时保存人工声明关系（私人，不创建订单）');
  const reason=document.createElement('textarea');reason.maxLength=600;reason.placeholder='填写双方官方规则的核对依据（至少8字）；保存不是系统语义核验';reason.setAttribute('aria-label','人工关系核对依据');
  const readGraph=document.createElement('button');readGraph.type='button';readGraph.className='btn btn-secondary';readGraph.textContent='读取已保存的人工关系图';
  const graph=document.createElement('section');graph.setAttribute('data-prediction-relationship-graph','');graph.style.cssText='line-height:1.65;overflow-wrap:anywhere';
  details.append(saveLabel,reason,readGraph,graph);
  readGraph.onclick=async()=>{
    const scopeToken=marketScopeRequestToken(),controller=new AbortController(),cancel=()=>controller.abort();window.addEventListener('mm-workspace-context',cancel,{once:true});readGraph.disabled=true;
    try{
      const response=await fetch('/api/prediction/relationships?market=prediction',{cache:'no-store',signal:controller.signal}),body=await response.json();
      if(!details.isConnected||!isCurrentMarketScopeToken(scopeToken))return;if(!response.ok||!body.success)throw Error(body.reason||'关系图读取失败');
      graph.replaceChildren();const message=document.createElement('p');message.textContent=body.reason;graph.append(message);
      const selected=(body.data||[]).filter(row=>[row.record.left.instrument,row.record.right.instrument].includes('prediction:'+item.platform.toLowerCase()+':'+item.id));
      if(!selected.length){const empty=document.createElement('p');empty.textContent='当前事件尚无已保存人工关系；不按标题或主题猜测。';graph.append(empty);}
      for(const row of selected){
        const record=row.record,entry=document.createElement('details'),title=document.createElement('summary');title.textContent=record.left.instrument+' → '+record.relationship+' → '+record.right.instrument;entry.append(title);
        for(const text of ['人工声明 · '+record.attestedAt+' · '+({changed:'规则已变化，须重新核对',missing:'当前规则缺失',unchanged:'规则Hash未变化'})[row.ruleStatus],record.reason,row.reason,'原规则Hash '+record.left.ruleHash+' / '+record.right.ruleHash,'证据 '+record.left.evidenceRef+' / '+record.right.evidenceRef,'记录 '+record.id]){const p=document.createElement('p');p.textContent=text;entry.append(p);}graph.append(entry);
      }
    }catch(error){if(error.name!=='AbortError'&&details.isConnected)graph.textContent=error.message;}finally{window.removeEventListener('mm-workspace-context',cancel);readGraph.disabled=false;}
  };
  button.onclick=async()=>{
    if(!target.value||!confirm.checked){output.textContent='请选择事件并确认关系假设。';return;}
    if(save.checked&&reason.value.trim().length<8){output.textContent='保存关系前请填写至少8字的规则核对依据。';return;}
    const scopeToken=marketScopeRequestToken(),controller=new AbortController(),cancel=()=>controller.abort();window.addEventListener('mm-workspace-context',cancel,{once:true});button.disabled=true;
    try{const response=await fetch('/api/prediction/relationships/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({left:'prediction:'+item.platform.toLowerCase()+':'+item.id,right:target.value,relationship:relation.value,confirmed:true,...(save.checked?{save:true,reason:reason.value.trim()}:{})}),signal:controller.signal});const body=await response.json();if(!details.isConnected||!isCurrentMarketScopeToken(scopeToken))return;if(!response.ok||!body.success)throw new Error(body.reason||body.error||'检查失败');output.textContent=(body.violated===null||body.violated===undefined?'无法核验':body.violated?'在声明假设下存在不一致，差 '+(body.violationProbability*100).toFixed(2)+' 个百分点':'在声明假设下未发现概率不一致')+' · '+(body.reason||'')+' · '+(body.updatedAt||'时间未提供')+(body.saved?' · 已保存私人人工关系 '+body.saved.id:'');}
    catch(error){if(error.name!=='AbortError'&&details.isConnected)output.textContent=error.message;}
    finally{window.removeEventListener('mm-workspace-context',cancel);button.disabled=false;}
  };
}
function attachPredictionBasket(panel) {
  if(window.mm_isGuest===true||window.mm_isLoggedIn!==true)return;
  const root=document.createElement('details');root.className='mm-paper-marker-detail';root.dataset.predictionBasket='';
  root.innerHTML='<summary>预测事件情景篮子</summary><p>使用已保存双边报价、明确的合约单位与人工关系枚举情景；费用、盘口深度和实际成交未知。来源时间及规则为声明，不构成交易建议。</p><button type="button" class="btn btn-secondary" data-basket-load>读取已保存证据</button><label>计算时点（带时区 ISO）<input class="mm-input" data-basket-asof type="text" placeholder="2026-10-03T00:00:30Z"></label><div data-basket-legs></div><button type="button" class="btn btn-secondary" data-basket-add>增加头寸</button><fieldset><legend>明确选择人工声明的关系</legend><div data-basket-relations></div></fieldset><button type="button" class="btn btn-secondary" data-basket-preview>只读预览情景</button><div data-basket-output role="status" aria-live="polite"></div>';
  const quoteForm=document.createElement('fieldset');quoteForm.dataset.basketQuoteForm='';quoteForm.innerHTML='<legend>保存人工报价证据</legend><p>填写已观察的双边报价和时间。记录为人工声明，不证明来源或实际成交；请先读取已保存的人工关系。</p><label>事件和固定规则<select class="mm-input" data-quote-instrument><option value="">先读取已保存证据</option></select></label><label>来源名称<input class="mm-input" data-quote-source maxlength="160"></label><label>观察时间（带时区 ISO）<input class="mm-input" data-quote-observed placeholder="2026-10-03T00:00:00Z"></label><label>结算币种<input class="mm-input" data-quote-currency maxlength="8" placeholder="USD"></label><div class="mm-basket-quote-prices"><label>YES 买价<input class="mm-input" data-quote-yesBid type="number" min="0" max="1" step="0.00000001"></label><label>YES 卖价<input class="mm-input" data-quote-yesAsk type="number" min="0" max="1" step="0.00000001"></label><label>NO 买价<input class="mm-input" data-quote-noBid type="number" min="0" max="1" step="0.00000001"></label><label>NO 卖价<input class="mm-input" data-quote-noAsk type="number" min="0" max="1" step="0.00000001"></label></div><label class="mm-basket-ack"><input type="checkbox" data-quote-payout> 我已核对：每份合约赢时按所选币种支付 1，输时支付 0</label><button type="button" class="btn btn-secondary" data-quote-preview>预览报价</button><button type="button" class="btn btn-secondary" data-quote-confirm disabled>确认保存报价</button><div data-quote-output role="status" aria-live="polite"></div>';const quoteDetails=document.createElement('details'),quoteSummary=document.createElement('summary');quoteDetails.dataset.basketQuoteDetails='';quoteSummary.textContent='录入人工报价证据';quoteDetails.append(quoteSummary,quoteForm);root.querySelector('[data-basket-load]').after(quoteDetails);
  panel.append(root);let quotes=[],generation=0,basketDraft=null;const legs=root.querySelector('[data-basket-legs]'),relations=root.querySelector('[data-basket-relations]'),output=root.querySelector('[data-basket-output]');
  const basketConfirm=document.createElement('button'),basketHistory=document.createElement('button');basketConfirm.type=basketHistory.type='button';basketConfirm.className=basketHistory.className='btn btn-secondary';basketConfirm.dataset.basketConfirm='';basketHistory.dataset.basketHistory='';basketConfirm.textContent='确认保存研究结果';basketHistory.textContent='读取已保存结果';basketConfirm.disabled=true;root.querySelector('[data-basket-preview]').after(basketConfirm,basketHistory);
  const latestButton=document.createElement('button');latestButton.type='button';latestButton.className='btn btn-secondary';latestButton.dataset.basketUseLatest='';latestButton.textContent='使用所选报价最新保存时点';root.querySelector('[data-basket-asof]').closest('label').after(latestButton);
  let quoteDraft=null;const quoteOutput=quoteForm.querySelector('[data-quote-output]'),quoteConfirm=quoteForm.querySelector('[data-quote-confirm]');function clearQuote(){quoteDraft=null;quoteConfirm.disabled=true;quoteOutput.textContent='';}quoteForm.addEventListener('input',clearQuote);quoteForm.addEventListener('change',clearQuote);
  function invalidate(){generation++;basketDraft=null;basketConfirm.disabled=true;output.textContent='';}
  function updateButtons(){legs.querySelectorAll('[data-basket-remove]').forEach(button=>{button.disabled=legs.children.length<=2;});root.querySelector('[data-basket-add]').disabled=legs.children.length>=6;}
  function addLeg(){if(legs.children.length>=6)return;const row=document.createElement('div');row.dataset.basketLeg='';row.innerHTML='<label>已保存报价<select class="mm-input" data-basket-quote><option value="">请选择报价</option></select></label><label>方向<select class="mm-input" data-basket-outcome><option value="YES">买入 YES</option><option value="NO">买入 NO</option></select></label><label>合约数量<input class="mm-input" data-basket-quantity type="number" min="1" max="1000000" step="1" value="1"></label><button type="button" class="btn btn-secondary" data-basket-remove>移除</button>';const select=row.querySelector('[data-basket-quote]');for(const quote of quotes){const option=document.createElement('option');option.value=quote.id;option.textContent=`${quote.instrument} · ${quote.currency||'币种未知'} · ${quote.observedAt||'时间未知'} · ${quote.id}`;select.append(option);}row.querySelector('[data-basket-remove]').onclick=()=>{if(legs.children.length>2){row.remove();updateButtons();invalidate();}};legs.append(row);updateButtons();}
  addLeg();addLeg();root.addEventListener('input',invalidate);root.addEventListener('change',invalidate);root.querySelector('[data-basket-add]').onclick=()=>{addLeg();invalidate();};
  latestButton.onclick=()=>{invalidate();const times=[...legs.querySelectorAll('[data-basket-quote]')].map(select=>quotes.find(row=>row.id===select.value)?.fetchedAt).map(value=>Date.parse(value||''));if(times.length<2||times.some(value=>!Number.isFinite(value))){output.textContent='请先选择每个头寸的已保存报价及有效保存时间。';return;}root.querySelector('[data-basket-asof]').value=new Date(Math.max(...times)).toISOString();output.textContent='已填入所选报价最新保存时点；同步范围和规则仍由服务器核验。';};
  async function request(url,options={}){const token=marketScopeRequestToken(),current=generation,controller=new AbortController(),cancel=()=>controller.abort();window.addEventListener('mm-workspace-context',cancel,{once:true});try{const response=await fetch(url,{cache:'no-store',credentials:'same-origin',...options,signal:controller.signal}),body=await response.json();if(!root.isConnected||!isCurrentMarketScopeToken(token)||current!==generation)return null;if(!response.ok||!body.success)throw Error(body.reason||'请求失败');return body.data;}catch(error){if(!root.isConnected||!isCurrentMarketScopeToken(token)||current!==generation||controller.signal.aborted)return null;throw error;}finally{window.removeEventListener('mm-workspace-context',cancel);}}
  root.querySelector('[data-basket-load]').onclick=async()=>{invalidate();clearQuote();try{const data=await request('/api/prediction/basket/inputs');if(!data)return;quotes=Array.isArray(data.quotes)?data.quotes:[];legs.replaceChildren();addLeg();addLeg();const instrument=quoteForm.querySelector('[data-quote-instrument]');instrument.replaceChildren(new Option('选择已有规则的事件',''));for(const rule of data.rules||[]){const option=new Option(rule.instrument,rule.instrument);option.dataset.ruleHash=rule.ruleHash||'';instrument.append(option);}relations.replaceChildren();for(const relation of data.relationships||[]){const label=document.createElement('label'),checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.basketRelation='';checkbox.value=relation.id;const name={'mutually-exclusive':'互斥','left-implies-right':'前者成立包含后者','equivalent':'等价'}[relation.relationship]||'关系未知',status={unchanged:'规则未变化',changed:'规则已变化',missing:'规则缺失'}[relation.ruleStatus]||'需复查';label.append(checkbox,document.createTextNode(` ${relation.left} · ${name} · ${relation.right} · ${status}`));relations.append(label);}output.textContent=`已读取 ${quotes.length} 份报价与 ${relations.children.length} 项关系；仅使用已保存证据，缺失时不能计算。`;}catch(error){if(error.name!=='AbortError'&&root.isConnected)output.textContent=error.message;}};
  quoteForm.querySelector('[data-quote-preview]').onclick=async()=>{clearQuote();invalidate();try{const get=key=>quoteForm.querySelector(`[data-quote-${key}]`),select=get('instrument'),values=['yesBid','yesAsk','noBid','noAsk'];if(values.some(key=>get(key).value.trim()===''))throw Error('请填写四个双边报价');const input={instrument:select.value,ruleHash:select.selectedOptions[0]?.dataset.ruleHash||'',sourceName:get('source').value.trim(),observedAt:get('observed').value.trim(),currency:get('currency').value.trim().toUpperCase(),yesBid:Number(get('yesBid').value),yesAsk:Number(get('yesAsk').value),noBid:Number(get('noBid').value),noAsk:Number(get('noAsk').value),binaryPayoutConfirmed:get('payout').checked},data=await request('/api/prediction/basket/quotes/preview',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':decodeURIComponent(document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mm_csrf='))?.slice(8)||'')},body:JSON.stringify(input)});if(!data)return;if(!Number.isSafeInteger(data.revision)||!/^[a-f0-9]{64}$/.test(data.contentHash||'')||!/^[a-f0-9]{64}$/.test(data.confirmationToken||''))throw Error('报价预览凭据不可核验');quoteDraft={input,preview:data,requestId:crypto.randomUUID()};quoteOutput.textContent=`${data.reason} · ${data.instrument} · 来源 ${data.sourceName} · ${data.currency} · YES ${data.yesBid}/${data.yesAsk} · NO ${data.noBid}/${data.noAsk} · 观察 ${data.observedAt} · 每份合约赢时支付 1、输时 0 · 规则 ${data.ruleHash} · 规则证据 ${data.ruleEvidenceHash} · 声明抓取 ${data.ruleCapturedAt}`;quoteConfirm.disabled=false;}catch(error){if(error.name!=='AbortError'&&root.isConnected)quoteOutput.textContent=error.message;}};
  quoteConfirm.onclick=async()=>{const draft=quoteDraft;if(!draft||!window.confirm('确认保存上述人工声明报价和结算假设？'))return;const current=generation;quoteConfirm.disabled=true;try{const csrf=decodeURIComponent(document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mm_csrf='))?.slice(8)||''),data=await request('/api/prediction/basket/quotes/confirm',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'If-Match':String(draft.preview.revision),'Idempotency-Key':draft.requestId},body:JSON.stringify({input:draft.input,previewHash:draft.preview.contentHash,confirmationToken:draft.preview.confirmationToken,expiresAt:draft.preview.expiresAt,acknowledge:true})});if(!data)return;if(data.executionEnabled!==false||!data.snapshot?.id)throw Error('保存响应不可核验');quoteDraft=null;quoteOutput.textContent=`已保存人工报价 ${data.snapshot.id} · 保存时点 ${data.snapshot.fetchedAt||'未知'}；请重新读取已保存证据后选择。`;}catch(error){if(error.name!=='AbortError'&&root.isConnected&&current===generation){quoteConfirm.disabled=false;quoteOutput.textContent=error.message;}}};
  function renderResult(data){output.replaceChildren();const note=document.createElement('p');note.textContent=data.reason;output.append(note);if(data.asOf){const p=document.createElement('p');p.textContent=`计算时点：${data.asOf}`;output.append(p);}for(const group of data.groups){const p=document.createElement('p');p.textContent=`${group.currency} · 假设成本 ${group.entryCost} · 不计费用范围 ${group.minGrossProfit} 至 ${group.maxGrossProfit}`;output.append(p);}const evidence=document.createElement('details'),evidenceTitle=document.createElement('summary');evidenceTitle.textContent='查看报价与关系证据';evidence.append(evidenceTitle);for(const leg of data.legs||[]){const p=document.createElement('p');p.textContent=`${leg.instrument} · ${leg.outcome} ${leg.quantity} 份 · 假设买入价 ${leg.assumedAsk} ${leg.currency} · 来源 ${leg.source?.name||'未知'} · 声明观察 ${leg.observedAt||'未知'} · 保存 ${leg.fetchedAt||'未知'} · 报价 Hash ${leg.evidenceHash||'未知'} · 规则 Hash ${leg.ruleHash||'未知'}`;evidence.append(p);}for(const relation of data.relations||[]){const p=document.createElement('p');p.textContent=`人工关系 ${relation.id} · ${relation.relationship} · Hash ${relation.hash}`;evidence.append(p);}output.append(evidence);const details=document.createElement('details'),summary=document.createElement('summary'),list=document.createElement('ol');summary.textContent=`查看 ${data.scenarios.length} 种情景`;details.append(summary);for(const scenario of data.scenarios){const li=document.createElement('li');li.textContent=scenario.outcomes.map(row=>`${row.instrument}：${row.result}`).join(' · ')+'；'+scenario.groups.map(row=>`${row.currency}：${row.grossProfit}`).join(' · ');list.append(li);}details.append(list);output.append(details);const hash=document.createElement('p');hash.textContent=`内容 Hash：${data.contentHash}`;hash.style.overflowWrap='anywhere';output.append(hash);}
  function showReportLinks(id){if(!/^prediction_basket_[a-f0-9]{64}$/.test(id||''))throw Error('篮子记录身份不可核验');for(const format of ['html','json']){const link=document.createElement('a');link.className='btn btn-secondary';link.dataset.basketReport=format;link.href=`/api/prediction/basket/records/${encodeURIComponent(id)}/export?format=${format}`;link.textContent=format==='html'?'下载离线 HTML':'下载 JSON';output.append(link);}}
  root.querySelector('[data-basket-preview]').onclick=async()=>{invalidate();try{const input={asOf:root.querySelector('[data-basket-asof]').value.trim(),legs:[...legs.querySelectorAll('[data-basket-leg]')].map(row=>({evidenceId:row.querySelector('[data-basket-quote]').value,outcome:row.querySelector('[data-basket-outcome]').value,quantity:Number(row.querySelector('[data-basket-quantity]').value)})),relationshipIds:[...relations.querySelectorAll('[data-basket-relation]:checked')].map(row=>row.value)},csrf=document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mm_csrf='))?.slice(8)||'';const data=await request('/api/prediction/basket/preview',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':decodeURIComponent(csrf)},body:JSON.stringify(input)});if(!data)return;if(!Number.isSafeInteger(data.expectedRevision)||!/^[a-f0-9]{64}$/.test(data.contentHash||'')||!/^[a-f0-9]{64}$/.test(data.confirmationToken||''))throw Error('篮子预览凭据不可核验');basketDraft={input,preview:data,requestId:crypto.randomUUID()};renderResult(data);basketConfirm.disabled=false;}catch(error){if(error.name!=='AbortError'&&root.isConnected)output.textContent=error.message;}};
  basketConfirm.onclick=async()=>{const draft=basketDraft;if(!draft||!window.confirm('确认保存所示篮子研究结果和证据引用？不会创建订单。'))return;const current=generation;basketConfirm.disabled=true;try{const csrf=decodeURIComponent(document.cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('mm_csrf='))?.slice(8)||''),data=await request('/api/prediction/basket/confirm',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'If-Match':String(draft.preview.expectedRevision),'Idempotency-Key':draft.requestId},body:JSON.stringify({input:draft.input,previewHash:draft.preview.contentHash,confirmationToken:draft.preview.confirmationToken,expiresAt:draft.preview.expiresAt,acknowledge:true})});if(!data)return;if(!data.id||data.preview?.executionEnabled!==false)throw Error('篮子保存响应不可核验');basketDraft=null;const p=document.createElement('p');p.textContent=`已保存研究结果：${data.id}`;output.append(p);showReportLinks(data.id);}catch(error){if(error.name!=='AbortError'&&root.isConnected&&current===generation){basketConfirm.disabled=false;const p=document.createElement('p');p.textContent=error.message;output.append(p);}}};
  basketHistory.onclick=async()=>{invalidate();try{const data=await request('/api/prediction/basket/records');if(!data)return;const rows=Array.isArray(data.records)?data.records.slice().reverse():[];if(!rows.length){output.textContent='暂无已保存篮子研究结果。';return;}let shown=0;const more=document.createElement('button');more.type='button';more.className='btn btn-secondary';more.dataset.basketMore='';more.textContent='显示更多';function appendBatch(){more.remove();for(const row of rows.slice(shown,shown+25)){const button=document.createElement('button');button.type='button';button.className='btn btn-secondary';button.dataset.basketRecord='';button.textContent=`查看 ${row.confirmedAt} · ${row.id}`;button.onclick=async()=>{invalidate();try{const result=await request(`/api/prediction/basket/records/${encodeURIComponent(row.id)}`);if(!result)return;renderResult(result.record.preview);const note=document.createElement('p');note.textContent=`当前证据：${result.evidenceStatus==='current'?'一致':'需复查'} · ${result.evidenceReason}`;output.prepend(note);showReportLinks(result.record.id);}catch(error){if(error.name!=='AbortError'&&root.isConnected)output.textContent=error.message;}};output.append(button);}shown=Math.min(shown+25,rows.length);if(shown<rows.length)output.append(more);}more.onclick=appendBatch;appendBatch();}catch(error){if(error.name!=='AbortError'&&root.isConnected)output.textContent=error.message;}};
}
function savePredictionWatchlist() {
  localStorage.setItem('moneymoneyPredictionWatchlist', JSON.stringify([...predictionWatchlist]));
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-risk-watch-token]');
  if (!button || button.disabled) return;
  const token = button.getAttribute('data-risk-watch-token');
  const platform = button.getAttribute('data-risk-platform');
  const marketId = button.getAttribute('data-risk-market-id');
  if (!token || !platform || !marketId) return;
  predictionWatchlist.add(token);
  savePredictionWatchlist();
  const item = (predictionRadarState.data?.markets || []).find(market => predictionMarketToken(market) === token);
  if (item) predictionRadarState.cards.set(token, item);
  document.querySelectorAll(`[data-risk-watch-token="${token}"]`).forEach((node) => {
    node.disabled = true;
    node.classList.add('active');
    node.textContent = '★ 已关注';
  });
});
function togglePredictionWatch(token) {
  if (predictionWatchlist.has(token)) predictionWatchlist.delete(token);
  else predictionWatchlist.add(token);
  savePredictionWatchlist();
  renderPredictionRadar();
}
function predictionSparkline(points) {
  if (!points?.length) return '';
  const width = 260;
  const height = 62;
  const padding = 6;
  const values = points.map(point => Math.min(1, Math.max(0, Number(point.p))));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.04, max - min);
  const coords = values.map((value, index) => {
    const x = points.length === 1 ? width / 2 : padding + index * ((width - padding * 2) / (points.length - 1));
    const y = height - padding - ((value - min) / span) * (height - padding * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const first = Math.round(values[0] * 100);
  const last = Math.round(values.at(-1) * 100);
  const change = last - first;
  const color = change > 0 ? '#22c55e' : change < 0 ? '#ef4444' : 'var(--purple)';
  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;" role="img" aria-current="page" aria-label="概率走势">
      <polyline points="${coords.join(' ')}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"></polyline>
    </svg>
    <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--text-secondary);">
      <span>${points.length} 个本地快照</span>
      <span style="color:${change >= 0 ? 'var(--green)' : 'var(--red)'};">${change >= 0 ? '+' : ''}${change} 个百分点</span>
    </div>`;
}
async function togglePredictionHistory(token) {
  const item = predictionRadarState.cards.get(token);
  const host = document.getElementById(`radar-history-${token}`);
  if (!item || !host) return;
  if (host.style.display !== 'none') {
    host.style.display = 'none';
    return;
  }
  host.style.display = 'block';
  predictionHistoryControllers.get(token)?.abort();const historyController=new AbortController();predictionHistoryControllers.set(token,historyController);
  host.innerHTML = '<div style="font-size:11px;color:var(--text-secondary);">⏳ 正在读取概率走势...</div>';
  try {
    let payload = predictionHistoryCache.get(token);
    if (!payload) {
      const res = await fetch(`/api/prediction-history?platform=${encodeURIComponent(item.platform)}&id=${encodeURIComponent(item.id)}`, { cache: 'no-store',signal:historyController.signal });
      payload = await res.json();
      if(historyController.signal.aborted)return;
      if (payload.success) predictionHistoryCache.set(token, payload);
    }
    if(historyController.signal.aborted)return;
    if (!payload.success) throw new Error(payload.error || '暂无走势快照');
    host.innerHTML = `<div style="margin-top:8px;padding:9px;border-radius:12px;background:var(--bg-secondary);">${predictionSparkline(payload.data.points)}</div>`;
    renderMarketSourceExplanation(host,{identity:'prediction:'+token,source:payload.source||'本地概率快照',sourceTime:payload.sourceTime||null,fetchedAt:payload.updatedAt||null,retrievedAt:new Date().toISOString(),dataStatus:payload.dataStatus||'historical',reason:payload.reason||'',retry:()=>{predictionHistoryCache.delete(token);host.style.display='none';return togglePredictionHistory(token);}});
  } catch (error) {
    if(historyController.signal.aborted)return;
    host.innerHTML = `<div style="margin-top:8px;padding:8px;border-radius:10px;background:var(--bg-secondary);font-size:11px;color:var(--text-secondary);">${radarEscape(error.message)}</div>`;
    renderMarketSourceExplanation(host,{identity:'prediction:'+token,dataStatus:'failed',reason:error.message,retrievedAt:Date.now(),retry:()=>{host.style.display='none';return togglePredictionHistory(token);}});
  }
}
function predictionSizingSettings() {
  const defaults = { bankroll: 1000, kellyFractionPct: 25, maxPositionPct: 10, minEdgePct: 4 };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem('moneymoneyPositionSettings') || '{}') };
  } catch {
    return defaults;
  }
}
function predictionSizingInput(token, id, label, value, step, min, max) {
  return `
    <label style="display:flex;flex-direction:column;gap:4px;min-width:74px;flex:1;">
      <span style="font-size:10.5px;color:var(--text-secondary);">${radarEscape(label)}</span>
      <input id="sizing-${id}-${token}" type="number" value="${radarEscape(value)}" step="${radarEscape(step)}" min="${radarEscape(min)}" max="${radarEscape(max)}" style="width:100%;padding:6px 7px;border-radius:9px;border:1px solid var(--border);background:var(--bg-secondary);color:var(--text-primary);">
    </label>`;
}
function renderPredictionSizingForm(token, item) {
  const s = predictionSizingSettings();
  return `
    <div style="margin-top:8px;padding:11px;border-radius:14px;background:var(--bg-secondary);">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${predictionSizingInput(token, 'bankroll', '资金 $', s.bankroll, 10, 1, 100000000)}
        ${predictionSizingInput(token, 'kelly', '凯利比例 %', s.kellyFractionPct, 5, 1, 100)}
        ${predictionSizingInput(token, 'max', '单仓上限 %', s.maxPositionPct, 1, 0.1, 100)}
        ${predictionSizingInput(token, 'edge', '最小差距 %', s.minEdgePct, 1, 0, 40)}
      </div>
      <button class="tab active" style="width:100%;margin-top:8px;padding:7px;" onclick="calculatePredictionSizing('${token}')">🧮 计算研究仓位</button>
      <div id="sizing-result-${token}" style="margin-top:8px;font-size:11.5px;line-height:1.6;color:var(--text-secondary);">输入参数后计算；结果只是研究提示，不构成投资建议。</div>
    </div>`;
}
function togglePredictionSizing(token) {
  const item = predictionRadarState.cards.get(token);
  const host = document.getElementById(`radar-sizing-${token}`);
  if (!item || !host) return;
  if (host.style.display !== 'none') {
    host.style.display = 'none';
    host.innerHTML = '';
    return;
  }
  host.style.display = 'block';
  host.innerHTML = renderPredictionSizingForm(token, item);
}
function readPredictionSizingInput(token, id, fallback) {
  const value = Number(document.getElementById(`sizing-${id}-${token}`)?.value);
  return Number.isFinite(value) ? value : fallback;
}
function renderPredictionSizingResult(token, result) {
  const host = document.getElementById(`sizing-result-${token}`);
  if (!host) return;
  const color = result.side === 'YES' ? 'var(--green)' : result.side === 'NO' ? 'var(--red)' : 'var(--text-secondary)';
  const sideLabel = result.side === 'YES' ? '偏 YES' : result.side === 'NO' ? '偏 NO' : '观察';
  host.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
      <strong style="color:${color};">${radarEscape(sideLabel)}</strong>
      <span>建议 <b>$${radarEscape(result.suggestedAmountUsd)}</b> · ${radarEscape(result.riskPct)}%</span>
    </div>
    <div style="margin-top:5px;">方向成本 ${Math.round(result.sidePrice * 100)}% · 系统概率 ${Math.round(result.sideProbability * 100)}% · 优势 ${result.edgePct}%</div>
    <div style="margin-top:3px;">若正确约 +$${radarEscape(result.expectedProfitUsd)}（期望）；若错误最多 -$${radarEscape(result.maxLossUsd)}。</div>
    ${result.warningsZh?.length ? `<div style="margin-top:6px;color:var(--yellow);">${result.warningsZh.map(item => `· ${radarEscape(item)}`).join('<br>')}</div>` : ''}
    <div style="margin-top:6px;color:var(--text-secondary);">${radarEscape(result.verdictZh)}</div>`;
}
async function calculatePredictionSizing(token) {
  const item = predictionRadarState.cards.get(token);
  const host = document.getElementById(`sizing-result-${token}`);
  if (!item || !host) return;
  const settings = {
    bankroll: readPredictionSizingInput(token, 'bankroll', 1000),
    kellyFractionPct: readPredictionSizingInput(token, 'kelly', 25),
    maxPositionPct: readPredictionSizingInput(token, 'max', 10),
    minEdgePct: readPredictionSizingInput(token, 'edge', 4),
  };
  localStorage.setItem('moneymoneyPositionSettings', JSON.stringify(settings));
  host.textContent = '⏳ 正在计算...';
  try {
    const res = await fetch('/api/prediction-position-size', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        yesPrice: item.yesPrice,
        noPrice: item.noPrice,
        modelProbability: item.modelProbability,
        confidence: item.probabilityConfidence,
        liquidity: item.liquidity,
        volume24h: item.volume24h,
        spread: item.spread,
        bankroll: settings.bankroll,
        kellyFraction: settings.kellyFractionPct / 100,
        maxPositionPct: settings.maxPositionPct,
        minEdgePct: settings.minEdgePct,
      }),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || '仓位计算失败');
    renderPredictionSizingResult(token, body.data);
  } catch (error) {
    host.textContent = `❌ ${error.message}`;
  }
}
function radarEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
function radarMoney(value) {
  const amount = Number(value || 0);
  if (amount >= 1e9) return '$' + (amount / 1e9).toFixed(2) + 'B';
  if (amount >= 1e6) return '$' + (amount / 1e6).toFixed(2) + 'M';
  if (amount >= 1e3) return '$' + (amount / 1e3).toFixed(1) + 'K';
  return '$' + amount.toFixed(0);
}
function radarEndLabel(value) {
  if (!value) return '未公布';
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return '未公布';
  const days = Math.ceil((time - Date.now()) / 86400000);
  if (days < 0) return '已到期';
  if (days === 0) return '今日截止';
  if (days < 30) return `${days} 天`;
  return formatBeijingDateTime(time);
}
function radarBadge(platform) {
  const style = platform === 'Polymarket' ? 'background:#dcfce7;color:#166534;'
    : platform === 'Manifold' ? 'background:#f3e8ff;color:#6b21a8;'
    : platform === 'Good Judgment Open' ? 'background:#fef3c7;color:#92400e;'
    : platform === 'Metaculus' ? 'background:#ffedd5;color:#9a3412;'
    : 'background:#dbeafe;color:#1e40af;';
  return `<span class="platform-badge" style="${style}">${radarEscape(platform)}</span>`;
}
function radarSignalClass(value) {
  const text = String(value || '');
  if (text.includes('分歧显著')) return 'warn';
  if (text.includes('高共识')) return 'strong';
  return '';
}
function radarHost(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
function radarStatusText(value) {
  const text = String(value || '不可用');
  if (/aborted due to timeout|timeout|timed out/i.test(text)) return '连接超时';
  if (/HTTP 5\d\d|ECONN|ENOTFOUND|fetch failed/i.test(text)) return '暂时连不上';
  if (/HTTP 4\d\d/i.test(text)) return '访问受限';
  return text;
}
function radarMarketCard(item) {
  const yes = Math.round(item.yesPrice * 100);
  const outcome = item.outcome || 'YES';
  const opposite = outcome.toUpperCase() === 'YES' ? 'NO' : 'OTHER';
  const model = Math.round((item.modelProbability ?? item.yesPrice) * 100);
  const consensus = item.consensusProbability != null ? Math.round(item.consensusProbability * 100) : null;
  const participation = (item.participantCount || item.forecastCount)
    ? `<div class="radar-metric"><span>参与 ${item.participantCount || 0}</span><span>预测 ${item.forecastCount || 0}</span></div>`
    : '';
  const token = predictionMarketToken(item);
  const watched = predictionWatchlist.has(token);
  const displayTitle = item.titleZh || item.title;
  const originalTitle = item.titleZh ? `<div class="radar-original-title" title="${radarEscape(item.title)}">原文：${radarEscape(item.title)}</div>` : '';
  const summary = item.summaryZh ? `<div class="radar-summary"><strong>备注：</strong>${radarEscape(item.summaryZh)}</div>` : '';
  const signal = item.signalZh || (item.probabilityZh || '定价一致');
  const weather = item.weatherForecast ? `
    <div class="weather-evidence">
      <div><strong>🌤 ${radarEscape(item.weatherForecast.provider)} · ${radarEscape(item.weatherForecast.location)}</strong></div>
      <div><strong>${radarEscape(item.weatherForecast.metricZh)}</strong> ${radarEscape(item.weatherForecast.targetZh)} · ${radarEscape(item.weatherForecast.forecastZh)}</div>
      <div>${radarEscape(item.weatherForecast.judgmentZh)} 置信 ${Number(item.weatherForecast.confidence || 0).toFixed(0)}%。</div>
      <div><a href="${radarEscape(item.weatherForecast.sourceUrl)}" target="_blank" rel="noopener noreferrer">免费数据源</a> · 不是官方结算依据</div>
    </div>` : '';
  return `
    <article class="radar-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">
          ${radarBadge(item.platform)}
          <span class="radar-chip" title="${radarEscape(item.category)}">${radarEscape(item.categoryZh || item.category)}</span>
        </div>
        <button class="tab ${watched ? 'active' : ''}" style="padding:4px 8px;font-size:14px;line-height:1;" title="${watched ? '取消关注' : '加入关注'}" onclick="togglePredictionWatch('${token}')">${watched ? '★' : '☆'}</button>
      </div>
      <a class="radar-title" href="${radarEscape(item.url || '#')}" target="_blank" rel="noopener noreferrer" style="color:var(--text-primary);text-decoration:none;">${radarEscape(displayTitle)}</a>
      <span class="radar-signal ${radarSignalClass(signal)}">◆ ${radarEscape(signal)}</span>
      <div class="probability-track" title="${radarEscape(outcome)} ${yes}% / ${opposite} ${100 - yes}%">
        <div class="probability-yes" style="width:${yes}%;"></div>
        <div class="probability-no"></div>
      </div>
      <div style="display:flex;gap:6px;margin-top:7px;">
        <button class="tab" style="flex:1;padding:7px;" onclick="togglePredictionHistory('${token}')">📈 走势</button>
        <button class="tab" style="flex:1;padding:7px;" onclick="togglePredictionSizing('${token}')">🧮 仓位</button>
        <button class="tab" style="flex:1;padding:7px;" onclick="togglePredictionSettlement('${token}')">⚖️ 结算证据</button>
              <button class="tab" style="flex:1;padding:7px;" title="${(function(){ const logged=window.mm_isLoggedIn === true && window.mm_isGuest !== true; if(!logged) return ' 登录后可用'; if(item.liquidity!=null && item.liquidity<1000) return ' 流动性不足'; if(item.endDate && new Date(item.endDate).getTime()<Date.now()) return ' 已过期'; return ' 🚀 快捷下单';})()}" ${ (function(){ const logged=window.mm_isLoggedIn === true && window.mm_isGuest !== true; const isExpired=item.endDate && new Date(item.endDate).getTime()<Date.now(); const lowLiq=item.liquidity!=null && item.liquidity<1000; if(!logged || isExpired || lowLiq) return 'disabled style="flex:1;padding:7px;opacity:.55;cursor:not-allowed;"'; return 'style="flex:1;padding:7px;"';})()} onclick="(function(tok){ if(!(window.mm_isLoggedIn === true && window.mm_isGuest !== true)){ location.href='/login?next='+encodeURIComponent(location.pathname); return; } const it=predictionRadarState.cards.get(tok); const lowLiq=it && it.liquidity!=null && it.liquidity<1000; const exp=it && it.endDate && new Date(it.endDate).getTime()<Date.now(); if(lowLiq||exp){ togglePredictionSizing(tok); return; } togglePredictionSizing(tok); setTimeout(()=>{ const el=document.getElementById('radar-sizing-'+tok); if(el) el.scrollIntoView({behavior:'smooth',block:'center'}); }, 120); })('${token}')">🚀 快捷下单</button>
      </div>
      <div id="radar-history-${token}" style="display:none;"></div>
      <div id="radar-sizing-${token}" style="display:none;"></div>
      <div id="radar-settlement-${token}" style="margin-top:7px;" hidden></div>
      <div class="radar-primary">
        <div><strong>${yes}%</strong><small>市场概率 · ${radarEscape(item.outcome || 'YES')}</small></div>
        <div class="radar-details">
          <b>${model}%</b>
          <span>系统参考 · 置信 ${item.probabilityConfidence || 0}%</span>
          ${consensus != null ? `<b style="margin-top:6px;color:#166534;">${consensus}%</b><span>跨平台共识</span>` : ''}
        </div>
      </div>
      <div class="radar-facts">
        <div class="radar-fact"><small>24H 成交</small><b>${radarMoney(item.volume24h)}</b></div>
        <div class="radar-fact"><small>流动性</small><b>${radarMoney(item.liquidity)}</b></div>
        <div class="radar-fact"><small>截止</small><b title="${radarEscape(item.endDate || '')}">${radarEndLabel(item.endDate)}</b></div>
      </div>
      <details class="radar-more">
        <summary>${item.weatherForecast ? '气象证据与研究备注' : '研究备注与原文'}</summary>
        <div class="radar-more-body">
          ${weather}
          ${originalTitle}
          ${summary}
          ${participation}
          <div class="radar-metric">
            <span>点差 ${item.spread ? (item.spread * 100).toFixed(1) + '¢' : '—'}</span>
            <span>热度 ${Number(item.activityScore || 0).toFixed(1)}</span>
            <span>${item.internalEdge > 0.001 ? `内部套利 ${(item.internalEdge * 100).toFixed(1)}%` : '暂无明显套利'}</span>
          </div>
        </div>
      </details>
    </article>`;
}
function renderPredictionRadar() {
  const payload = predictionRadarState.data;
  if (!payload) return;
  predictionRadarState.cards = new Map((payload.markets || []).map(item => [predictionMarketToken(item), item]));
  const query = (document.getElementById('radar-search')?.value || '').trim().toLowerCase();
  const platform = document.getElementById('radar-platform')?.value || 'all';
  const group = document.getElementById('radar-group')?.value || 'all';
  const sort = document.getElementById('radar-sort')?.value || 'activity';
  let rows = [...(payload.markets || [])];
  if (document.getElementById('radar-watch-only')?.checked) {
    rows = rows.filter(item => predictionWatchlist.has(predictionMarketToken(item)));
  }
  if (query) rows = rows.filter(item => [
    item.title, item.titleZh, item.summaryZh, item.category, item.categoryZh,
  ].filter(Boolean).join(' ').toLowerCase().includes(query));
  if (platform !== 'all') rows = rows.filter(item => item.platform === platform);
  if (group !== 'all') rows = rows.filter(item => (item.categoryZh || item.group) === group);
  rows.sort((a, b) => {
    if (sort === 'volume24h') return (b.volume24h || 0) - (a.volume24h || 0);
    if (sort === 'liquidity') return (b.liquidity || 0) - (a.liquidity || 0);
    if (sort === 'consensus') return (b.probabilityConfidence || 0) - (a.probabilityConfidence || 0);
    if (sort === 'signal') {
      const score = item => Math.abs((item.yesPrice - (item.consensusProbability ?? item.modelProbability)) * 100)
        + (item.probabilityConfidence || 0) / 20;
      return score(b) - score(a);
    }
    if (sort === 'endDate') {
      const left = a.endDate ? new Date(a.endDate).getTime() : Infinity;
      const right = b.endDate ? new Date(b.endDate).getTime() : Infinity;
      return left - right;
    }
    return (b.activityScore || 0) - (a.activityScore || 0);
  });
  const source = payload.sources || {};
  const chip = (name, state) => {
    const ok = state?.ok;
    const detail = ok ? `${state.count} 个市场` : radarStatusText(state?.error);
    return `<span class="radar-chip"><span style="width:7px;height:7px;border-radius:99px;background:${ok ? '#22c55e' : '#ef4444'};"></span><strong>${name}</strong> ${radarEscape(detail)}</span>`;
  };
  document.getElementById('radar-status').innerHTML =
    chip('Polymarket', source.polymarket) + chip('Kalshi', source.kalshi) +
    chip('Manifold', source.manifold) +
    chip('GJ Open', source.gjopen) +
    chip('Metaculus', source.metaculus) +
    chip('天气', source.weather) +
    (() => {
      const count = (payload.markets || []).filter(item => item.weatherForecast).length;
      return count ? chip('气象证据', { ok: true, count }) : '';
    })() +
    `<span class="radar-chip">更新 ${new Date(payload.updatedAt).toLocaleTimeString()}</span>`;
  const watchCount = (payload.markets || []).filter(item => predictionWatchlist.has(predictionMarketToken(item))).length;
  document.getElementById('radar-status').insertAdjacentHTML('beforeend',
    `<span class="radar-chip">★ 关注 ${watchCount}</span><span class="radar-chip">📈 本地走势记录中</span>`);
  const opps = payload.opportunities || [];
  document.getElementById('radar-opportunities').innerHTML = opps.length ? opps.map((item) => `
    <article class="radar-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span class="radar-signal strong">理论价差 ${(item.edge * 100).toFixed(1)}%</span>
        <span class="radar-chip">匹配 ${(item.confidence * 100).toFixed(0)}%</span>
      </div>
      <div class="radar-title">${radarEscape(item.titleZh || item.title)}</div>
      <details class="radar-more">
        <summary>两边标题核对</summary>
        <div class="radar-more-body">
          <div class="radar-summary"><strong>A：</strong>${radarEscape(item.title || '')}</div>
          <div class="radar-summary"><strong>B：</strong>${radarEscape(item.titleB || '')}</div>
        </div>
      </details>
      <div class="radar-metric">${radarBadge(item.platformA)}<span>买 YES ${(item.priceA * 100).toFixed(1)}%</span></div>
      <div class="radar-metric">${radarBadge(item.platformB)}<span>买 NO ${(item.priceB * 100).toFixed(1)}%</span></div>
      <div style="display:flex;gap:6px;">
        <a href="${radarEscape(item.urlA || '#')}" target="_blank" rel="noopener noreferrer" style="flex:1;text-align:center;padding:8px;border-radius:10px;border:1px solid var(--border);font-size:12px;font-weight:650;">${radarEscape(radarHost(item.urlA) || '打开 A')}</a>
        <a href="${radarEscape(item.urlB || '#')}" target="_blank" rel="noopener noreferrer" style="flex:1;text-align:center;padding:8px;border-radius:10px;border:1px solid var(--border);font-size:12px;font-weight:650;">${radarEscape(radarHost(item.urlB) || '打开 B')}</a>
      </div>
      <div class="opportunity-note">这是机器匹配的研究线索，不是可自动执行的下单信号。请先核对截止时间、结算规则和两边标题是否完全一致。</div>
    </article>`).join('') :
    '<div class="empty-tip" style="grid-column:1/-1;"><div class="empty-tip-icon">🧭</div><div><strong>当前没有低风险匹配机会</strong><br>我们已过滤主题不符、截止时间差异过大和负价差的组合。稍后刷新，或搜索具体主题。</div></div>';
  const target = document.getElementById('radar-markets');
  target.innerHTML = rows.length ? rows.slice(0, 90).map(radarMarketCard).join('') :
    '<div class="empty-tip" style="grid-column:1/-1;"><div class="empty-tip-icon">🔍</div>没有匹配的市场，换个关键词试试。</div>';
}
async function loadAiMarketCommentary(force = false) {
  const output = document.getElementById('ai-commentary');
  const button = output?.previousElementSibling?.querySelector('button');
  if (button) { button.disabled = true; button.textContent = force ? '🔄 强制重写...' : '✨ 正在思考...'; }
  const scopeLabels = { overview: '总体市场', stocks: '股票', options: '期权', crypto: '虚拟币', prediction: '预测市场', watchlist: '自选标的' };
  if (output) output.textContent = `正在汇总${scopeLabels[activeMarketScope] || '当前市场'}并生成中文点评...`;
  try {
    let instrumentRef = '';
    if (activeMarketScope === 'stocks') {
      instrumentRef = typeof currentStockSymbol !== 'undefined' ? currentStockSymbol : '';
    } else if (activeMarketScope === 'options') {
      const optionMarket = document.getElementById('option-market')?.value || 'crypto';
      const optionAsset = document.getElementById('option-asset')?.value || 'BTC';
      const optionSymbol = (document.getElementById('option-symbol')?.value || 'SPY').trim().toUpperCase();
      instrumentRef = optionMarket === 'us' ? `option:cboe:${optionSymbol}` : `option:deribit:${optionAsset}`;
    } else if (activeMarketScope === 'crypto') {
      instrumentRef = typeof bnCurrentSymbol !== 'undefined' ? `crypto:binance:${bnCurrentSymbol}` : '';
    } else if (activeMarketScope === 'prediction' && typeof selectedMarket !== 'undefined' && selectedMarket) {
      instrumentRef = `prediction:${selectedMarket.platform || 'unknown'}:${selectedMarket.id || ''}`;
    }

    const res = await fetch('/api/ai/market-commentary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force, scope: activeMarketScope, instrumentRef, workspace: typeof activeWorkspaceId !== 'undefined' ? activeWorkspaceId : 'analysis', dataStatus: 'requested', sourceRefs: [] }),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || 'AI 点评不可用');
    const item = body.data;
    const actionButtons = (item.actions || []).filter(action => action.scope === activeMarketScope).map(action => `<button type="button" class="tab" onclick="handleAiMarketAction('${encodeURIComponent(action.type)}','${encodeURIComponent(action.instrument)}')">${radarEscape(action.label)}</button>`).join('');
    output.innerHTML = `<div style="white-space:pre-wrap;">${radarEscape(item.analysis)}</div><div style="margin-top:8px;font-size:11px;">模型 ${radarEscape(item.model || 'OpenRouter')} · ${new Date(item.updatedAt).toLocaleString()}${item.cached ? ' · 缓存' : ''} · 仅研究参考</div>${actionButtons ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;">${actionButtons}</div>` : ''}`;
  } catch (error) {
    output.textContent = `❌ ${error.message}`;
  } finally {
    if (button) { button.disabled = false; button.textContent = '✨ 生成点评'; }
  }
}
window.handleAiMarketAction = function(encodedType, encodedInstrument) {
  const type = decodeURIComponent(encodedType || '');
  const instrumentId = decodeURIComponent(encodedInstrument || '');
  if (!instrumentId || !instrumentId.startsWith(`${activeMarketScope === 'stocks' ? 'stock' : activeMarketScope === 'options' ? 'option' : activeMarketScope === 'crypto' ? 'crypto' : 'prediction'}:`)) return;
  const parts = instrumentId.split(':');
  const instrument = { id: instrumentId, type: parts[0], venue: parts[1] || '', symbol: parts.slice(2).join(':'), title: parts.slice(2).join(':'), aliases: [] };
  if (type === 'open_detail') return openUnifiedInstrument(instrument);
  if (type === 'add_watchlist') return fetch('/api/watchlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instrumentId }) }).then(() => typeof window.showToast === 'function' && window.showToast('已加入自选', 'success'));
  if (type === 'create_alert') { window.mm_pendingAlertInstrument = instrument; setWorkspaceInstrument(instrument.symbol); return showTab('alerts'); }
  if (type === 'run_backtest') { const input = document.getElementById('bt-market-id'); if (input) input.value = instrument.symbol; showTab('backtest'); return setTimeout(() => runBacktest(), 0); }
};
async function loadPredictionRadar(force = false) {
  if (currentRadarController) currentRadarController.abort();
  currentRadarController = new AbortController();
  const signal = currentRadarController.signal;
  const token = marketScopeRequestToken();

  if (!['overview', 'prediction'].includes(activeMarketScope)) return;
  if (!force && predictionRadarState.data) {
    predictionRadarState.loading = false;
    document.getElementById('radar-loading').style.display = 'none';
    renderPredictionRadar();
    return;
  }
  predictionRadarState.loading = true;
  document.getElementById('radar-loading').style.display = 'block';
  document.getElementById('radar-markets').innerHTML = '';
  try {
    const res = await fetch('/api/prediction-radar?limit=500', { signal });
    const body = await res.json().catch(error => {
      if (isCurrentMarketScopeToken(token) && !signal.aborted)
        window.MoneyReadRecovery?.observe('prediction','radar',false,()=>loadPredictionRadar(true),res.status,res.headers?.get('retry-after'));
      throw Object.assign(error,{observed:true});
    });
    if (!isCurrentMarketScopeToken(token) || signal.aborted) return;
    window.MoneyReadRecovery?.observe('prediction','radar',res.ok && body.success,()=>loadPredictionRadar(true),res.status,res.headers?.get('retry-after'));
    if (!res.ok || !body.success) throw Object.assign(new Error(body.error || '预测雷达加载失败'),{observed:true});
    predictionRadarState.data = body.data;
    renderPredictionRadar();
  } catch (error) {
    if (error.name === 'AbortError' || signal.aborted || !isCurrentMarketScopeToken(token)) return;
    if (!error.observed) window.MoneyReadRecovery?.observe('prediction','radar',false,()=>loadPredictionRadar(true));
    document.getElementById('radar-markets').innerHTML =
      `<div class="empty-tip" style="grid-column:1/-1;"><div class="empty-tip-icon">⚠️</div>${radarEscape(error.message)}</div>`;
  } finally {
    if (currentRadarController?.signal === signal) {
      predictionRadarState.loading = false;
      document.getElementById('radar-loading').style.display = 'none';
    }
  }
}
function radarSearchDebounce() {
  clearTimeout(predictionRadarState.searchTimer);
  predictionRadarState.searchTimer = setTimeout(renderPredictionRadar, 180);
}
let sourceHealthLoading = false;
async function loadSourceHealth(force = false) {
  const host = document.getElementById('source-health-panel');
  if (!host || (sourceHealthLoading && !force)) return;
  sourceHealthLoading = true;
  if (force) host.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);">⏳ 正在并行检查数据源...</div>';
  try {
    const res = await fetch('/api/source-health', { cache: 'no-store' });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || '健康检查暂不可用');
    const d = body.data;
    const rows = (d.items || []).map(item => {
      const color = item.ok ? 'var(--green)' : item.configured === false ? 'var(--yellow)' : 'var(--red)';
      const latency = item.latencyMs == null ? '' : `${item.latencyMs} ms`;
      const statusLabels = { live: '实时', delayed: '延迟', cached: '缓存', stale: '缓存', fallback: '降级', unavailable: '不可用', unconfigured: '未配置' };
      const status = statusLabels[item.status] || (item.ok ? '在线' : '不可用');
      const capabilities = Array.isArray(item.capabilities) && item.capabilities.length ? item.capabilities.join(' · ') : '—';
      return `
        <tr>
          <td style="padding:9px 8px;">
            <span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:${color};margin-right:7px;"></span>
            <strong>${safeNewsText(item.name)}</strong>
          </td>
          <td style="padding:9px 8px;color:var(--text-secondary);">${safeNewsText(item.group)}</td>
          <td style="padding:9px 8px;color:var(--text-secondary);">${safeNewsText(capabilities)}</td>
          <td style="padding:9px 8px;color:${color};">${safeNewsText(status)} · ${safeNewsText(item.detail)}</td>
          <td style="padding:9px 8px;text-align:right;color:var(--text-secondary);">${latency}</td>
        </tr>`;
    }).join('');
    host.innerHTML = `
      <div style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:10px;">
        <span class="radar-chip"><strong>在线</strong> ${d.online}/${d.total}</span>
        <span class="radar-chip">更新 ${new Date(d.updatedAt).toLocaleTimeString()}</span>
      </div>
      <div style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:12px;min-width:620px;">
          <thead><tr><th style="text-align:left;padding:8px;">数据源</th><th style="text-align:left;padding:8px;">用途</th><th style="text-align:left;padding:8px;">能力</th><th style="text-align:left;padding:8px;">状态</th><th style="text-align:right;padding:8px;">延迟</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div id="source-slo-panel" style="margin-top:14px;"><span style="font-size:12px;color:var(--text-secondary);">正在汇总近 7 天的数据覆盖…</span></div>`;
    loadSourceSloPanel();
  } catch (error) {
    host.innerHTML = `<div style="font-size:12px;color:var(--red);">❌ ${safeNewsText(error.message)} <button class="tab" onclick="loadSourceHealth(true)">重试</button></div>`;
  } finally {
    sourceHealthLoading = false;
  }
}
async function loadSourceSloPanel() {
  const host = document.getElementById('source-slo-panel');
  if (!host) return;
  const markets = [['stocks', '股票'], ['options', '期权'], ['crypto', '虚拟币'], ['prediction', '预测市场']];
  try {
    const auth = typeof waitForDashboardAuthState === 'function' ? await waitForDashboardAuthState() : { loggedIn: window.mm_isLoggedIn === true, guest: window.mm_isGuest === true };
    const reports = await Promise.all(markets.map(async ([market]) => {
      const response = await fetch(`/api/data/slo?market=${encodeURIComponent(market)}&window=7d`, { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.success) throw new Error(payload.reason || payload.error || `${market} SLO 加载失败`);
      return { market, payload };
    }));
    const summaryResponse = await fetch('/api/data/canaries/summary', { cache: 'no-store' });
    const summaryPayload = await summaryResponse.json();
    if (!summaryResponse.ok || !summaryPayload.success) throw new Error(summaryPayload.reason || '每日数据巡检摘要加载失败');
    let canaryDetail = null;
    if (auth.loggedIn && !auth.guest) {
      const selectedMarket = ['stocks', 'options', 'crypto', 'prediction'].includes(activeMarketScope) ? activeMarketScope : '';
      const detailResponse = await fetch(`/api/data/canaries?limit=1${selectedMarket ? `&market=${encodeURIComponent(selectedMarket)}` : ''}`, { cache: 'no-store' });
      const detailPayload = await detailResponse.json();
      if (detailResponse.ok && detailPayload.success) canaryDetail = detailPayload.data?.[0] || null;
    }
    const rows = reports.flatMap(({ market, payload }) => (payload.sources || []).map(source => {
      const marketLabel = markets.find(([id]) => id === market)?.[1] || market;
      const coverage = source.dataCoveragePct == null ? '—' : `${source.dataCoveragePct}%`;
      const freshness = source.latestDataAt ? `${Math.floor(Number(source.dataFreshnessSeconds || 0) / 3600)} 小时前` : source.latestSuccessAt ? '有返回 · 来源未给数据时点' : '暂无成功响应';
      return `<tr><td>${safeNewsText(marketLabel)}</td><td>${safeNewsText(source.sourceName)}</td><td>${source.responseSuccessPct}% (${source.available}/${source.checks})</td><td>${coverage} · 连续空结果 ${source.consecutiveEmpty}</td><td>${safeNewsText(freshness)}</td></tr>`;
    }));
    const canarySummary = summaryPayload.data || {};
    const canaryMarketLabels = markets.map(([id, label]) => {
      const item = canarySummary.marketStatus?.[id] || { checked: 0, status: 'empty', reason: '尚无检查' };
      return `<span style="display:inline-flex;gap:5px;align-items:center;padding:4px 7px;margin:2px;border:1px solid var(--border);border-radius:8px;">${safeNewsText(label)} <b>${safeNewsText(item.status)}</b> · ${Number(item.checked || 0)} 项${item.reason ? ` · ${safeNewsText(item.reason)}` : ''}</span>`;
    }).join('');
    const canaryRows = (canaryDetail?.results || []).map(item => {
      const capabilities = Object.entries(item.capabilities || {}).map(([name, cap]) => `<div style="margin-left:10px;color:var(--text-secondary);">${safeNewsText(name)}：${safeNewsText(cap.status)} · ${safeNewsText(cap.source)} · ${Number(cap.count ?? 0)} 条 · 数据 ${safeNewsText(cap.updatedAt || '来源未提供时点')} · 检查 ${safeNewsText(cap.retrievedAt || item.checkedAt)}${cap.coverage ? ` · 覆盖 ${safeNewsText(cap.coverage.from || '—')} 至 ${safeNewsText(cap.coverage.to || '—')}` : ''}${cap.reason ? ` · ${safeNewsText(cap.reason)}` : ''}</div>`).join('');
      return `<details style="padding:6px 0;border-top:1px solid var(--border);"><summary>${safeNewsText(item.label)} · ${safeNewsText(item.status)} · 检查 ${safeNewsText(item.checkedAt)}${item.reason ? ` · ${safeNewsText(item.reason)}` : ''}</summary>${capabilities || `<div style="color:var(--red);">${safeNewsText(item.reason || '巡检没有返回能力明细')}</div>`}</details>`;
    }).join('');
    const adminCanary = auth.loggedIn && !auth.guest
      ? `<div style="margin-top:9px;"><button class="tab" type="button" onclick="runCoverageCanaryFromUi(this)">立即重跑四市场数据巡检</button>${canaryDetail ? `<div style="margin-top:5px;font-size:10px;">最近一次标的结果 ${canaryRows || '当前筛选市场没有标的巡检记录'}</div>` : ''}</div>` : '';
    host.innerHTML = `${rows.length
      ? `<div style="font-size:12px;font-weight:700;margin-bottom:7px;">近 7 天：接口成功率与实际数据覆盖</div><div class="mm-slo-scroll-hint">横向滑动查看完整数据</div><div class="mm-slo-table-scroll" role="region" aria-label="数据源覆盖表，可横向滚动" tabindex="0"><table style="width:100%;min-width:600px;border-collapse:collapse;font-size:11px;"><thead><tr><th>市场</th><th>数据源</th><th>接口成功率</th><th>数据覆盖率</th><th>最近数据</th></tr></thead><tbody>${rows.join('')}</tbody></table></div><div style="font-size:10px;color:var(--text-secondary);margin-top:5px;">接口成功只代表来源响应正常；覆盖率统计返回实际记录的检查占比。</div>`
      : '<div style="font-size:12px;color:var(--text-secondary);">近 7 天尚无来源检查记录；这不代表市场没有数据。</div>'}<div style="font-size:12px;font-weight:700;margin-top:10px;">四市场每日真实数据巡检 · ${safeNewsText(canarySummary.completedAt || '尚未运行')}</div><div style="margin-top:4px;">${canaryMarketLabels}</div>${canarySummary.reason ? `<div style="font-size:10px;color:var(--text-secondary);margin-top:4px;">${safeNewsText(canarySummary.reason)}</div>` : ''}${adminCanary}`;
  } catch (error) {
    host.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);">覆盖率加载失败：${safeNewsText(error.message)} <button class="tab" onclick="loadSourceSloPanel()">重试</button></div>`;
  }
}
async function runCoverageCanaryFromUi(button) {
  if (window.mm_isLoggedIn !== true || window.mm_isGuest) { showToast('管理员登录后可运行数据巡检', 'error'); return; }
  if (button) { button.disabled = true; button.textContent = '正在巡检真实来源…'; }
  try {
    const response = await fetch('/api/data/canaries/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.reason || '覆盖巡检失败');
    showToast(`巡检完成：${payload.data.summary.total} 个标的 · ${payload.data.status}`, 'success');
    await loadSourceSloPanel();
  } catch (error) {
    showToast(error.message || '覆盖巡检失败', 'error');
    if (button) { button.disabled = false; button.textContent = '立即重跑四市场数据巡检'; }
  }
}
function forecastLabMetric(label, value, sub = '', color = '') {
  return `
    <div class="radar-fact">
      <small>${radarEscape(label)}</small>
      <b style="${color ? `color:${color};` : ''}">${radarEscape(value)}</b>
      ${sub ? `<span>${radarEscape(sub)}</span>` : ''}
    </div>`;
}
function forecastLabGroupTable(title, rows) {
  if (!rows?.length) return '';
  const body = rows.map(item => `
    <tr>
      <td style="padding:8px;">${radarEscape(item.name)}</td>
      <td style="padding:8px;text-align:right;">${item.cases}</td>
      <td style="padding:8px;text-align:right;">${item.samples}</td>
      <td style="padding:8px;text-align:right;">${item.modelBrier}</td>
      <td style="padding:8px;text-align:right;">${item.marketBrier}</td>
      <td style="padding:8px;text-align:right;color:${item.edgePct >= 0 ? 'var(--green)' : 'var(--red)'};">${item.edgePct >= 0 ? '+' : ''}${item.edgePct}%</td>
    </tr>`).join('');
  return `
    <details class="radar-more" style="margin-top:10px;">
      <summary>${radarEscape(title)}</summary>
      <div class="radar-more-body" style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;min-width:520px;">
          <thead><tr><th style="text-align:left;padding:7px;">分组</th><th style="text-align:right;padding:7px;">事件</th><th style="text-align:right;padding:7px;">样本</th><th style="text-align:right;padding:7px;">系统 Brier</th><th style="text-align:right;padding:7px;">市场 Brier</th><th style="text-align:right;padding:7px;">优势</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </details>`;
}
function renderForecastLab(d) {
  const edgeColor = d.modelEdgePct >= 0 ? 'var(--green)' : 'var(--red)';
  const calibrationRows = (d.calibration || []).map(item => `
    <tr>
      <td style="padding:7px;">${radarEscape(item.label)}</td>
      <td style="padding:7px;text-align:right;">${item.count}</td>
      <td style="padding:7px;text-align:right;">${item.avgForecastPct}%</td>
      <td style="padding:7px;text-align:right;">${item.hitRatePct}%</td>
      <td style="padding:7px;text-align:right;">${item.modelBrier}</td>
      <td style="padding:7px;text-align:right;">${item.marketBrier}</td>
    </tr>`).join('');
  const activeRows = (d.activeCases || []).slice(0, 10).map(item => {
    const key = encodeURIComponent(item.key);
    return `
      <tr>
        <td style="padding:8px;min-width:220px;">
          <div style="font-weight:650;">${radarEscape(item.titleZh || item.title)}</div>
          <div style="font-size:10.5px;color:var(--text-secondary);">${radarEscape(item.platform)} · ${item.snapshots} 次快照</div>
        </td>
        <td style="padding:8px;text-align:center;">市场 ${item.marketPct}%<br><span style="color:var(--text-secondary);">系统 ${item.modelPct}%</span></td>
        <td style="padding:8px;white-space:nowrap;text-align:right;">
          <button class="tab" style="padding:5px 7px;font-size:11px;" onclick="resolveForecastLabCase('${key}','YES')">✅ 发生</button>
          <button class="tab" style="padding:5px 7px;font-size:11px;" onclick="resolveForecastLabCase('${key}','NO')">❌ 未发生</button>
          <button class="tab" style="padding:5px 7px;font-size:11px;" onclick="resolveForecastLabCase('${key}','INVALID')">⚪ 无效</button>
        </td>
      </tr>`;
  }).join('');
  const outcomeMeta = { YES: ['✅ 发生', 'var(--green)'], NO: ['❌ 未发生', 'var(--red)'], INVALID: ['⚪ 无效', 'var(--text-secondary)'] };
  const resolvedRows = (d.resolvedCases || []).map(item => {
    const [label] = outcomeMeta[item.outcome] || ['—', ''];
    const key=encodeURIComponent(item.key).replaceAll("'",'%27');
    const verifyControl=item.verified!==true&&typeof window!=='undefined'&&window.mm_isLoggedIn===true&&window.mm_isGuest!==true?`<button type="button" class="tab" data-forecast-verify onclick="resolveForecastLabCase('${key}','',true)">用官方来源重新核验</button>`:'';
    return `
      <tr>
        <td style="padding:8px;min-width:220px;">
          <div style="font-weight:650;">${radarEscape(item.titleZh || item.title)}</div>
          <div style="font-size:10.5px;color:var(--text-secondary);">${radarEscape(item.platform)} · ${new Date(item.resolvedAt).toLocaleDateString()}</div>
        </td>
        <td style="padding:8px;text-align:center;">${radarEscape(label)}${verifyControl}</td>
        <td style="padding:8px;text-align:center;">市场 ${item.marketPct}%<br>系统 ${item.modelPct}%</td>
        <td style="padding:8px;text-align:right;color:${item.modelBrier==null?'var(--text-secondary)':item.modelBrier <= item.marketBrier ? 'var(--green)' : 'var(--red)'};">${item.verified!==true?'未核验，不参与校准':item.modelBrier==null||item.marketBrier==null?'快照未证明早于结果，未评估':item.modelBrier+' / '+item.marketBrier}</td>
      </tr>`;
  }).join('');
  return `
    <div style="display:flex;gap:7px;flex-wrap:wrap;margin-bottom:12px;">
      <span class="radar-chip"><strong>待复盘</strong> ${d.activeCount}</span>
      <span class="radar-chip"><strong>已复盘</strong> ${d.resolvedCount}</span>
      <span class="radar-chip"><strong>评估样本</strong> ${d.evaluatedSamples}</span>
      <span class="radar-chip"><strong>系统 Brier</strong> ${d.evaluatedSamples?d.model.brier:'暂无核验样本'}</span>
      <span class="radar-chip"><strong>市场 Brier</strong> ${d.evaluatedSamples?d.market.brier:'暂无核验样本'}</span>
      <span class="radar-chip">优势 <strong style="color:${edgeColor};">${d.evaluatedSamples?(d.modelEdgePct >= 0 ? '+' : '')+d.modelEdgePct+'%':'不可用'}</strong></span>
      <span class="radar-chip">未核验，不参与校准 ${Number(d.excludedUnverifiedCount||0)} 个事件</span>
    </div>
    <div style="padding:10px 12px;border-radius:14px;background:var(--bg-secondary);font-size:12.5px;line-height:1.6;color:var(--text-secondary);">${radarEscape(d.verdictZh)}</div>
    ${d.evaluatedSamples ? `
      <div class="radar-more" style="margin-top:10px;" open>
        <summary>🎯 概率校准</summary>
        <div class="radar-more-body" style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:11.5px;min-width:500px;">
            <thead><tr><th style="text-align:left;padding:7px;">区间</th><th style="text-align:right;padding:7px;">样本</th><th style="text-align:right;padding:7px;">平均预测</th><th style="text-align:right;padding:7px;">实际发生</th><th style="text-align:right;padding:7px;">系统 Brier</th><th style="text-align:right;padding:7px;">市场 Brier</th></tr></thead>
            <tbody>${calibrationRows}</tbody>
          </table>
        </div>
      </div>` : ''}
    ${forecastLabGroupTable('🌐 平台表现', d.platforms)}
    ${forecastLabGroupTable('🏷 分类表现', d.groups)}
    ${forecastLabGroupTable('⏱ 预测剩余期限表现（每个快照按当时剩余时间归组）', d.horizons)}
    ${forecastLabGroupTable('🎚 信心分组', d.confidenceGroups)}
    <details class="radar-more" style="margin-top:10px;" ${d.evaluatedSamples ? '' : 'open'}>
      <summary>📋 待复盘事件（事件落地后手动确认）</summary>
      <div class="radar-more-body">
        ${activeRows ? `<table style="width:100%;border-collapse:collapse;font-size:12px;"><tbody>${activeRows}</tbody></table>` : '<div style="font-size:12px;color:var(--text-secondary);">暂无待复盘事件。雷达刷新后会自动记录。</div>'}
      </div>
    </details>
    ${d.resolvedCount ? `
      <details class="radar-more" style="margin-top:10px;">
        <summary>📚 最近已复盘</summary>
        <div class="radar-more-body" style="overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:12px;min-width:560px;">
            <thead><tr><th style="text-align:left;padding:7px;">事件</th><th style="text-align:center;padding:7px;">结果</th><th style="text-align:center;padding:7px;">概率</th><th style="text-align:right;padding:7px;">Brier 系统 / 市场</th></tr></thead>
            <tbody>${resolvedRows}</tbody>
          </table>
        </div>
      </details>` : ''}
    <p style="margin-top:10px;font-size:11px;line-height:1.6;color:var(--text-secondary);">${radarEscape(d.noteZh)}</p>`;
}
let forecastLabLoading = false;
let currentForecastLabController = null;
async function loadForecastLab(force = false) {
  const token = marketScopeRequestToken();

  if (document.hidden || !['overview', 'prediction'].includes(activeMarketScope)) return;
  const host = document.getElementById('forecast-lab-panel');
  if (!host || (forecastLabLoading && !force)) return;
  currentForecastLabController?.abort();
  const controller = new AbortController(), workspace = activeWorkspaceId;
  currentForecastLabController = controller;
  const current = () => !controller.signal.aborted && currentForecastLabController === controller && isCurrentMarketScopeToken(token) && workspace === activeWorkspaceId && !document.hidden && host.isConnected !== false && document.getElementById('forecast-lab-panel') === host;
  forecastLabLoading = true;
  if (force) host.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);">⏳ 正在读取复盘数据...</div>';
  try {
    const res = await fetch('/api/forecast-lab', { cache: 'no-store', signal: controller.signal });
    const body = await res.json();
    if (!current()) return;
    if (!body.success) throw new Error(body.error || '策略实验室暂不可用');
    host.innerHTML = renderForecastLab(body.data);
  } catch (error) {
    if (!current()) return;
    host.innerHTML = `<div style="font-size:12px;color:var(--red);">❌ ${radarEscape(error.message)} <button class="tab" onclick="loadForecastLab(true)">重试</button></div>`;
  } finally {
    if (currentForecastLabController === controller) { forecastLabLoading = false; currentForecastLabController = null; }
  }
}
async function resolveForecastLabCase(encodedKey, outcome, verify = false) {
  const host = document.getElementById('forecast-lab-panel');
  if (!host) return;
  host.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);">'+(verify?'正在核验官方结果；成功后保存新版本，原记录保留…':'⏳ 正在保存复盘结果...')+'</div>';
  try {
    const res = await fetch('/api/forecast-lab/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: decodeURIComponent(encodedKey), outcome, ...(verify?{verify:true}:{}) }),
    });
    const body = await res.json();
    if (!body.success) throw new Error(body.error || '复盘结果保存失败');
    host.innerHTML = renderForecastLab(body.data);
  } catch (error) {
    host.innerHTML = `<div style="font-size:12px;color:var(--red);">❌ ${radarEscape(error.message)} <button class="tab" onclick="loadForecastLab(true)">重试</button></div>`;
  }
}
let positionsData = [];
async function loadPositions() {
  const list = document.getElementById('positions-list');
  list.innerHTML = "<tr><td colspan=\"5\" class=\"empty-state\">\u52A0\u8F7D\u4E2D...</td></tr>";
  try {
    const res = await fetch('/api/positions');
    const data = await res.json();
    if (data.success && data.data && data.data.length > 0) {
      positionsData = data.data;
      list.innerHTML = data.data.map((p, idx) => {
        const shares = parseFloat(p.amount) / 1e18;
        return `
            <tr>
              <td><strong>${p.market.title}</strong></td>
              <td>${p.outcome.name}</td>
              <td>${shares.toFixed(2)}</td>
              <td style="color:var(--green);font-weight:600">$${parseFloat(p.valueUsd).toFixed(2)}</td>
              <td><button class="cancel-btn" style="background:var(--red);color:white" onclick="openSellModal(${idx})">卖出</button></td>
            </tr>
          `;}).join('');
    } else {
      positionsData = [];
      list.innerHTML = "<tr><td colspan=\"5\" class=\"empty-state\">\u6682\u65E0\u6301\u4ED3</td></tr>";
    }
  } catch (err) {
    list.innerHTML = "<tr><td colspan=\"5\" class=\"empty-state\">\u52A0\u8F7D\u5931\u8D25</td></tr>";
  }
}
async function loadOrders() {
  const list = document.getElementById('orders-list');
  list.innerHTML = "<div class=\"orders-empty\"><div class=\"orders-empty-icon\">\u23F3</div>\u52A0\u8F7D\u4E2D...</div>";
  try {
    const res = await fetch('/api/orders');
    const data = await res.json();
    if (data.success && data.data && data.data.length > 0) {
      // Load market titles in parallel
      const marketIds = [...new Set(data.data.map((o) => o.marketId))];
      const marketTitles = {};
      await Promise.all(marketIds.map(async (id) => {
        try {
          const mRes = await fetch(`/api/markets/${id}`);
          const mData = await mRes.json();
          if (mData.success) marketTitles[id] = mData.data.title;
        } catch {}
      }));
      list.innerHTML = data.data.map((o) => {
        const isBuy = o.order.side === 0;
        const makerAmt = parseFloat(o.order.makerAmount) / 1e18;
        const takerAmt = parseFloat(o.order.takerAmount) / 1e18;
        // Price and quantity calculation
        const price = isBuy ? makerAmt / takerAmt : takerAmt / makerAmt;
        const qty = isBuy ? takerAmt : makerAmt;
        const total = price * qty;
        const filled = parseFloat(o.amountFilled || '0') / 1e18;
        const fillPct = qty > 0 ? (filled / qty * 100).toFixed(0) : 0;
        const title = marketTitles[o.marketId] || `市场 #${o.marketId}`;
        return `
            <div class="order-card">
              <div class="order-side ${isBuy ? 'buy' : 'sell'}">
                ${isBuy ? '买入' : '卖出'}
              </div>
              <div class="order-info">
                <div class="order-market" title="${title}">${title}</div>
                <div class="order-details">
                  <div class="order-detail">
                    <span class="order-detail-label">价格</span>
                    <span class="order-detail-value">$${price.toFixed(2)}</span>
                  </div>
                  <div class="order-detail">
                    <span class="order-detail-label">数量</span>
                    <span class="order-detail-value">${qty.toFixed(0)} 份</span>
                  </div>
                  <div class="order-detail">
                    <span class="order-detail-label">总额</span>
                    <span class="order-detail-value">$${total.toFixed(2)}</span>
                  </div>
                  <div class="order-detail">
                    <span class="order-detail-label">成交量</span>
                    <span class="order-detail-value">${fillPct}%</span>
                  </div>
                </div>
              </div>
              <div class="order-actions">
                <div class="order-status">${o.strategy}</div>
                <button class="cancel-btn" onclick="cancelOrder('${o.id}')">取消</button>
              </div>
            </div>
          `;}).join('');
    } else {
      list.innerHTML = "<div class=\"orders-empty\"><div class=\"orders-empty-icon\">\uD83D\uDCCB</div>\u6682\u65E0\u672A\u5B8C\u6210\u8BA2\u5355</div>";
    }
  } catch (err) {
    list.innerHTML = "<div class=\"orders-empty\"><div class=\"orders-empty-icon\">\u26A0\uFE0F</div>\u8BA2\u5355\u52A0\u8F7D\u5931\u8D25</div>";
  }
}
async function cancelOrder(orderId) {
  try {
    const res = await fetch('/api/orders/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderIds: [orderId] })
    });
    const data = await res.json();
    if (data.success) {
      showToast("\u8BA2\u5355\u5DF2\u53D6\u6D88", 'success');
      loadOrders();
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    showToast('错误：' + err.message, 'error');
  }
}
function showToast(message, type) {
  const toast = document.getElementById('toast');
  // Handle rate limit messages specially
  if (message.includes("\u8BF7\u6C42\u9891\u7387\u9650\u5236") || message.includes('429')) {
    message = "\u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41\uFF0C\u8BF7\u7A0D\u7B49...";
    type = 'warning';
  }
  toast.textContent = message;
  toast.className = 'toast ' + type + ' show';
  setTimeout(() => toast.classList.remove('show'), 4000);
}
let walletAddress = '';
async function showWalletModal() {
  document.getElementById('wallet-modal').style.display = 'flex';
  // Load wallet info
  try {
    const res = await fetch('/api/wallet');
    const data = await res.json();
    if (data.success) {
      walletAddress = data.data.address;
      document.getElementById('full-address').textContent = walletAddress;
      document.getElementById('bscscan-link').href = 'https://bscscan.com/address/' + walletAddress;
    }
  } catch {}
  // Load balance
  try {
    const res = await fetch('/api/balance');
    const data = await res.json();
    if (data.success && data.data) {
      const sdkBal = parseFloat(data.data.formatted || '0');
      const usdtBal = parseFloat(data.data.usdtFormatted || '0');
      document.getElementById('modal-sdk-balance').textContent = '$' + sdkBal.toFixed(2);
      document.getElementById('modal-usdt-balance').textContent = '$' + usdtBal.toFixed(2);
      // Show warnings
      document.getElementById('balance-warning').style.display = usdtBal === 0 ? 'block' : 'none';
      document.getElementById('deposit-note').style.display = usdtBal > 0 && sdkBal === 0 ? 'block' : 'none';
    } else {
      document.getElementById('modal-sdk-balance').textContent = '$0.00';
      document.getElementById('modal-usdt-balance').textContent = '$0.00';
      document.getElementById('balance-warning').style.display = 'block';
    }
  } catch {
    document.getElementById('modal-sdk-balance').textContent = '$0.00';
    document.getElementById('modal-usdt-balance').textContent = '$0.00';
    document.getElementById('balance-warning').style.display = 'block';
  }
}
function closeWalletModal() {
  document.getElementById('wallet-modal').style.display = 'none';
}
function copyAddress() {
  if (walletAddress) {
    navigator.clipboard.writeText(walletAddress);
    showToast("\u5730\u5740\u5DF2\u590D\u5236\uFF01", 'success');
  }
}
async function setApprovals() {
  const btn = document.getElementById('approvals-btn');
  btn.disabled = true;
  btn.textContent = "\u6B63\u5728\u8BBE\u7F6E\u6388\u6743...";
  try {
    const res = await fetch('/api/approvals', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      showToast("\u5408\u7EA6\u6388\u6743\u8BBE\u7F6E\u6210\u529F\uFF01", 'success');
      btn.textContent = "\u2713 \u6388\u6743\u5DF2\u8BBE\u7F6E";
    } else {
      throw new Error(data.error);
    }
  } catch (err) {
    showToast('错误：' + err.message, 'error');
    btn.disabled = false;
    btn.textContent = "\u8BBE\u7F6E\u6388\u6743";
  }
}
// Close modal on outside click
document.getElementById('wallet-modal').addEventListener('click', (e) => {
  if (e.target.id === 'wallet-modal') closeWalletModal();
});
// ========== SELL POSITION FUNCTIONS ==========
let currentSellPosition = null;
let sellOrderType = 'LIMIT';
let sellBestBid = null;
async function openSellModal(positionIdx) {
  const pos = positionsData[positionIdx];
  if (!pos) return;
  currentSellPosition = pos;
  sellOrderType = 'LIMIT';
  // Update modal content
  document.getElementById('sell-market-title').textContent = pos.market.title;
  document.getElementById('sell-outcome-name').textContent = pos.outcome.name;
  const shares = parseFloat(pos.amount) / 1e18;
  document.getElementById('sell-available-shares').textContent = shares.toFixed(2);
  document.getElementById('sell-available-value').textContent = parseFloat(pos.valueUsd).toFixed(2);
  // Reset inputs
  document.getElementById('sell-quantity').value = '';
  document.getElementById('sell-price').value = '';
  document.getElementById('sell-total').textContent = '$0.00';
  // Reset order type buttons
  document.getElementById('sell-type-limit').classList.add('active');
  document.getElementById('sell-type-market').classList.remove('active');
  document.getElementById('sell-price-section').style.display = 'block';
  // Load orderbook to get best bid
  sellBestBid = null;
  document.getElementById('sell-best-bid').textContent = '加载中...';
  try {
    const res = await fetch(`/api/markets/${pos.market.id}/orderbook`);
    const data = await res.json();
    if (data.success && data.data.bids && data.data.bids.length > 0) {
      sellBestBid = data.data.bids[0][0];
      document.getElementById('sell-best-bid').textContent = '$' + sellBestBid.toFixed(2);
      document.getElementById('sell-price').value = sellBestBid.toFixed(2);
      updateSellTotal();
    } else {
      document.getElementById('sell-best-bid').textContent = "\u6682\u65E0\u4E70\u4EF7";
    }
  } catch (err) {
    document.getElementById('sell-best-bid').textContent = '加载失败';
  }
  // Show modal
  document.getElementById('sell-modal').style.display = 'flex';
}
function closeSellModal() {
  document.getElementById('sell-modal').style.display = 'none';
  currentSellPosition = null;
}
function setSellOrderType(type) {
  sellOrderType = type;
  document.getElementById('sell-type-limit').classList.toggle('active', type === 'LIMIT');
  document.getElementById('sell-type-market').classList.toggle('active', type === 'MARKET');
  document.getElementById('sell-price-section').style.display = type === 'LIMIT' ? 'block' : 'none';
  updateSellTotal();
}
function setSellMax() {
  if (!currentSellPosition) return;
  const shares = parseFloat(currentSellPosition.amount) / 1e18;
  document.getElementById('sell-quantity').value = Math.floor(shares);
  updateSellTotal();
}
function updateSellTotal() {
  const qty = parseFloat(document.getElementById('sell-quantity').value) || 0;
  let price = 0;
  if (sellOrderType === 'LIMIT') {
    price = parseFloat(document.getElementById('sell-price').value) || 0;
  } else {
    price = sellBestBid || 0;
  }
  const total = qty * price;
  document.getElementById('sell-total').textContent = '$' + total.toFixed(2);
}
// Update total on input change
document.getElementById('sell-quantity').addEventListener('input', updateSellTotal);
document.getElementById('sell-price').addEventListener('input', updateSellTotal);
async function submitSellOrder() {
  if (!currentSellPosition) return;
  const qty = parseFloat(document.getElementById('sell-quantity').value);
  if (!qty || qty <= 0) {
    showToast("\u8BF7\u8F93\u5165\u6570\u91CF", 'error');
    return;
  }
  let price = null;
  if (sellOrderType === 'LIMIT') {
    price = parseFloat(document.getElementById('sell-price').value);
    if (!price || price <= 0 || price >= 1) {
      showToast("\u8BF7\u8F93\u5165\u6709\u6548\u4EF7\u683C\uFF080.01-0.99\uFF09", 'error');
      return;
    }
  }
  const btn = document.getElementById('sell-submit-btn');
  btn.disabled = true;
  btn.textContent = "\u5356\u51FA\u4E2D...";
  try {
    // Find outcome index (YES=0, NO=1)
    const outcomeIndex = currentSellPosition.outcome.indexSet === 1 ? 0 : 1;
    const body = {
      marketId: currentSellPosition.market.id,
      side: 1, // SELL = 1
      outcomeIndex: outcomeIndex,
      orderType: sellOrderType,
      quantity: qty
    };
    if (sellOrderType === 'LIMIT') {
      body.price = price;
    }
    const res = await fetch('/api/trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (data.success) {
      showToast("\u5356\u5355\u5DF2\u63D0\u4EA4\uFF01", 'success');
      closeSellModal();
      loadPositions(); // Refresh positions
    } else {
      throw new Error(data.error || "\u4E0B\u5355\u5931\u8D25");
    }
  } catch (err) {
    showToast('错误：' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = "\u5356\u51FA\u6301\u4ED3";
  }
}
// Close sell modal on outside click
document.getElementById('sell-modal').addEventListener('click', (e) => {
  if (e.target.id === 'sell-modal') closeSellModal();
});
// Restore the requested workspace only after auth and URL context have settled.
function restoreLastDashboardTab() {
  if (new URLSearchParams(location.search).has('sharedWorkspace')) return;
  const requestedWorkspaceFromUrl = new URLSearchParams(location.search).get('workspace');
  const requestedWorkspaceTab = requestedWorkspaceFromUrl === activeWorkspaceId ? workspaceTabFor(activeWorkspaceId) : null;
  if (requestedWorkspaceTab && document.getElementById(requestedWorkspaceTab + '-tab')) {
    showTab(requestedWorkspaceTab, null, { scopeAlreadySynced: true });
    if (activeWorkspaceId === 'decision-intelligence') loadDecisionIntelligence();
    return;
  }
  const saved = localStorage.getItem('mm-last-tab');
  if (activeMarketScope === 'watchlist') {
    showTab('positions', null, { scopeAlreadySynced: true });
    return;
  }
  if (saved !== 'radar' || marketRadarTab() === 'radar') {
    if (saved && document.getElementById(saved + '-tab')) {
      showTab(saved);
      return;
    }
  }
  showTab(defaultTabForMarketScope(activeMarketScope), null, { scopeAlreadySynced: true });
}
async function startDashboard() {
  markMmPerformanceStage('dashboard-start');
  await waitForDashboardAuthState();
  try{if(window.mm_isLoggedIn===true&&window.mm_isGuest!==true)window.mmPreferenceJournal=window.MoneyWorkspaceHistory?.createPreferenceJournal(localStorage);}catch{}
  window.mmLocalUsage=window.MoneyLocalUsage?.install(window);
  markMmPerformanceStage('dashboard-auth-ready');
  markMmPerformanceStage('theme-start');
  initTheme();
  markMmPerformanceStage('theme-end');
  window.MoneyWorkspaceHistory?.applyHome(window, sessionWorkspaceShortcuts());
  activeMarketScope = readInitialMarketScope();
  restoreWorkspaceContextFromUrl();
  markMmPerformanceStage('navigation-start');
  renderNavigationState();
  markMmPerformanceStage('navigation-end');
  markMmPerformanceStage('collapses-start');
  initializeDashboardCollapses();
  markMmPerformanceStage('collapses-end');
  markMmPerformanceStage('workspace-restore-start');
  await restoreSharedWorkspaceFromUrl();
  restoreLastDashboardTab();
  markMmPerformanceStage('workspace-restore-end');
  syncWorkspaceContextUrl();
  markMmPerformanceStage('dashboard-context-ready');
  if (activeWorkspaceId === 'events') loadEventTimelineWorkspace();
  else if (currentInstrumentId) loadActiveWorkspaceInstrument();
  if (activeWorkspaceId === 'overview') {
    loadNewsTicker();
    if (activeMarketScope === 'overview') { loadMarketOverview(); loadResearchBriefing(); }
  }
  markMmPerformanceStage('history-install-start');
  window.MoneyWorkspaceHistory?.install({window,
    current:()=>({market:activeMarketScope,workspace:activeWorkspaceId,instrument:currentInstrumentId}),
    canRestore:canOpenWorkspaceShortcut,
    restore:entry=>{setMarketScope(entry.market,{openTab:false});history.replaceState({mmWorkspace:entry},'',entry.url);restoreWorkspaceContextFromUrl();renderNavigationState();window.openWorkspace(activeWorkspaceId,{fromHistory:true});},
    onError:reason=>window.showToast?.(reason,'info'),
  });
  window.MoneyWorkspaceHistory?.observeShortcuts(window, sessionWorkspaceShortcuts, () => window.mmWorkspaceShortcuts.current());
  try { sessionWorkspaceShortcuts()?.visit(window.mmWorkspaceShortcuts.current()); } catch {}
  markMmPerformanceStage('history-install-end');
}
for (const [name, original] of [['drawCandles', drawCandles], ['drawStockKline', drawStockKline]]) {
  const measured = function (...args) {
    if (document.hidden) return;
    const startedAt = performance.now();
    try { return original.apply(this, args); }
    finally { recordMmPerformance('chart', name, performance.now() - startedAt); }
  };
  if (name === 'drawCandles') drawCandles = measured;
  else drawStockKline = measured;
}
window.addEventListener('mm-workspace-modules-ready', event => {
  if (event.detail?.group !== 'charts') return;
  if(window.mmNeedsStockPreferenceReload){loadStockChartOverlayConfig();window.mmNeedsStockPreferenceReload=false;}
  if(window.mmNeedsCryptoPreferenceReload){loadCryptoChartOverlayConfig();window.mmNeedsCryptoPreferenceReload=false;}
  if (mountStockChartWorkspace()) applyMarketScopeView();
  renderChartPatternControls();
  if (activeMarketScope === 'stocks' && activeWorkspaceId === 'stock-quotes' && stockChartKlines?.length) {
    drawStockKline(document.getElementById('stock-kline'), stockChartKlines);
  }
  if (activeMarketScope === 'crypto' && activeWorkspaceId === 'crypto-quotes' && bnKlineData?.length) {
    drawCandles(document.getElementById('bn-candlestick'), bnKlineData);
  }
});
window.addEventListener('mm-preference-restored',event=>{
  const key=event.detail?.key;if(window.mm_isGuest||!window.mm_isLoggedIn||typeof key!=='string')return;
  if(key==='mm-layout-widths-v1'){document.getElementById('market-workspace-shell')?.style.removeProperty('--mm-left-width');document.querySelector('.layout')?.style.removeProperty('--mm-right-width');window.MoneyMoneyExperience?.installLayoutControls();return;}
  if(key===stockChartStorageKey()){if(window.MoneyChartAnalysis){loadStockChartOverlayConfig();if(activeMarketScope==='stocks'&&activeWorkspaceId==='stock-quotes')redrawStockKlineSelection();}else window.mmNeedsStockPreferenceReload=true;}
  if(key===cryptoChartOverlayStorageKey()){if(window.MoneyChartAnalysis){loadCryptoChartOverlayConfig();if(activeMarketScope==='crypto'&&activeWorkspaceId==='crypto-quotes')drawCandles(document.getElementById('bn-candlestick'),bnKlineData);}else window.mmNeedsCryptoPreferenceReload=true;}
});
window.mm_dashboardReady = startDashboard();
