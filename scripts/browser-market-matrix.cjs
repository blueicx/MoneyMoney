const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const net = require('node:net');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const isolatedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneymoney-browser-matrix-'));
process.env.MONEYMONEY_DATA_DIR=isolatedDataDir;
let base, child, launchError;
async function startIsolatedServer() {
  const probe = net.createServer();
  await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});
  const port = probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, APP_HOST: '127.0.0.1', APP_PORT: String(port),
    MONEYMONEY_DATA_DIR: isolatedDataDir, TELEGRAM_POLLING_ENABLED: 'false', TELEGRAM_NETWORK_ENABLED: 'false',
    AI_PAPER_TRADING_ENABLED: 'false', MONEYMONEY_KLINE_STREAM_ENABLED: 'false', MONEYMONEY_DISABLE_HISTORY_CAPTURE: 'true',
    MONEYMONEY_DISABLE_GURU_REFRESH: 'true', MONEYMONEY_LOGIN_USER: 'matrix-owner',
    MONEYMONEY_LOGIN_PASS: 'local-matrix-test-only-92!', MONEYMONEY_JWT_SECRET: 'local-matrix-jwt-secret-0123456789abcdef' };
  for (const key of Object.keys(env)) if (/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key)) env[key] = '';
  delete env.NODE_OPTIONS;
  const log = fs.openSync(path.join(isolatedDataDir, 'server.log'), 'a');
  try {
    child = spawn(process.execPath, ['--require', path.join(root, 'tests/helpers/offline-drill-guard.cjs'), path.join(root,'dist/web/server.js')],
      { cwd: isolatedDataDir, env, stdio: ['ignore',log,log] });
    child.once('error',error=>{launchError=error;});
  } finally { fs.closeSync(log); }
}

function colorToRgb(value) {
  const normalized = String(value).trim().replace(/^#/, '');
  const hex = normalized.length === 3 ? normalized.split('').map(part => part + part).join('') : normalized;
  assert.match(hex, /^[0-9a-f]{6}$/i, `expected a hex CSS color, received ${value}`);
  return `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
}

async function waitForServer() {
  for (let index = 0; index < 50; index += 1) {
    if (launchError) throw launchError;
    if (child.exitCode !== null) throw Error(`isolated matrix server exited (${child.exitCode}); inspect server.log`);
    try {
      const response = await fetch(base + '/api/health/live');
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('local browser matrix server did not become healthy');
}

async function auditThemeControls(page) {
  // This module is intentionally absent from the stock first screen. Load it
  // for its actual-control theme audit, not as part of normal chart startup.
  await page.evaluate(() => window.MoneyWorkspaceModules.ensure('contracts'));
  const snapshots = await page.evaluate(() => {
    const root = document.documentElement;
    const originalTheme = root.getAttribute('data-theme');
    const noMotion = document.createElement('style');
    noMotion.textContent = '*,*::before,*::after{transition:none!important}';
    document.head.append(noMotion);
    const fixture = document.createElement('div');
    fixture.dataset.themeControlAudit = 'true';
    fixture.style.cssText = 'position:fixed;left:12px;top:12px;z-index:2147483647;padding:8px;display:grid;gap:6px;pointer-events:none;';
    fixture.innerHTML = '<button type="button">主题测试按钮</button><button type="button" class="btn btn-secondary" data-theme-secondary>主题测试次按钮</button><button type="button" class="link-button" data-theme-manager>主题测试 13F 持有人</button><a href="#theme-audit">主题测试链接</a><input aria-label="主题测试输入框" value="测试"><select aria-label="主题测试下拉框"><option>测试选项</option></select><textarea aria-label="主题测试文本区">测试</textarea><div class="event-research-actions"><button type="button" class="tab" data-theme-event-action>定位 K 线</button></div>' + window.formatSourceEvidence({ title: '主题测试新闻证据卡', sourceName: '浏览器测试', sourceUrl: 'https://example.org/evidence', publishedAt: '2026-10-05T00:00:00.000Z' });
    document.body.append(fixture);
    const read = (element, pseudo) => {
      const style = getComputedStyle(element, pseudo);
      return { color: style.color, background: style.backgroundColor, backgroundImage: style.backgroundImage, border: style.borderColor, borderStyle: style.borderStyle, radius: style.borderRadius, textDecoration: style.textDecorationLine, colorScheme: style.colorScheme };
    };
    const result = [];
    for (const theme of ['light', 'dark', 'money']) {
      if (theme === 'light') root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', theme);
      const query = selector => fixture.querySelector(selector);
      const holderLink = query('[data-theme-manager]');
      const contractInput = document.querySelector('#mm-contract-library input');
      const contractSelect = document.querySelector('#mm-contract-library select');
      const contractButton = document.querySelector('#mm-contract-library button');
      const runnerSymbol = document.querySelector('#ai-runner-symbol');
      const runnerMode = document.querySelector('#ai-runner-mode');
      const runnerTrigger = document.querySelector('#ai-runner-trigger');
      const runnerCreate = document.querySelector('#ai-runner-create-btn');
      result.push({
        theme,
        text: getComputedStyle(document.body).color,
        accent: getComputedStyle(root).getPropertyValue('--purple').trim(),
        accentContrast: getComputedStyle(root).getPropertyValue('--accent-contrast').trim(),
        button: read(query('button')),
        secondaryButton: read(query('[data-theme-secondary]')),
        eventAction: read(query('[data-theme-event-action]')),
        anchor: read(query('a')),
        input: read(query('input')),
        select: read(query('select')),
        textarea: read(query('textarea')),
        evidence: read(query('.source-evidence-card')),
        evidenceLink: read(query('.source-evidence-link')),
        holderLink: holderLink ? read(holderLink) : null,
        contractInput: contractInput ? read(contractInput) : null,
        contractSelect: contractSelect ? read(contractSelect) : null,
        contractButton: contractButton ? read(contractButton) : null,
        runnerSymbol: runnerSymbol ? read(runnerSymbol) : null,
        runnerMode: runnerMode ? read(runnerMode) : null,
        runnerTrigger: runnerTrigger ? read(runnerTrigger) : null,
        runnerCreate: runnerCreate ? read(runnerCreate) : null,
      });
    }
    if (originalTheme == null) root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', originalTheme);
    fixture.remove();
    noMotion.remove();
    return result;
  });
  const accents = new Set(snapshots.map(item => item.accent));
  assert.equal(accents.size, 3, 'the three themes should retain distinct accent tokens');
  assert.ok(snapshots.every(item => item.holderLink), 'the SEC manager-name button should be included in the theme audit');
  assert.ok(snapshots.every(item => item.contractInput && item.contractSelect && item.contractButton), 'the actual crypto contract controls should be present for the theme audit');
  assert.ok(snapshots.every(item => item.runnerSymbol && item.runnerMode && item.runnerTrigger && item.runnerCreate), 'the actual AI runner controls should be included in the theme audit');
  for (const item of snapshots) {
    assert.equal(item.button.color, item.text, `${item.theme}: plain button text should follow the theme`);
    assert.notEqual(item.button.background, 'rgb(239, 239, 239)', `${item.theme}: plain buttons must not use the browser white default`);
    assert.ok(parseFloat(item.button.radius) >= 6, `${item.theme}: plain buttons need the shared rounded treatment`);
    assert.equal(item.secondaryButton.color, item.text, `${item.theme}: btn-secondary actions should use theme text`);
    assert.notEqual(item.secondaryButton.background, 'rgb(239, 239, 239)', `${item.theme}: btn-secondary actions must not retain native white styling`);
    assert.ok(parseFloat(item.secondaryButton.radius) >= 6, `${item.theme}: btn-secondary actions should use the shared rounded treatment`);
    assert.equal(item.eventAction.borderStyle, 'solid', `${item.theme}: event action should have a visible themed border`);
    assert.notEqual(item.eventAction.background, 'rgba(0, 0, 0, 0)', `${item.theme}: event action should be a compact surface, not loose text`);
    assert.ok(parseFloat(item.eventAction.radius) >= 6, `${item.theme}: event actions should use the same rounded treatment`);
    assert.notEqual(item.anchor.color, 'rgb(0, 0, 238)', `${item.theme}: links must not fall back to browser blue`);
    assert.equal(item.anchor.color, item.evidenceLink.color, `${item.theme}: source links should follow the theme accent`);
    for (const field of ['input', 'select', 'textarea']) {
      assert.equal(item[field].color, item.text, `${item.theme}: ${field} text should follow the theme`);
      assert.ok(parseFloat(item[field].radius) >= 6, `${item.theme}: ${field} should use the shared rounded treatment`);
    }
    assert.equal(item.select.colorScheme, item.theme === 'light' ? 'light' : 'dark', `${item.theme}: native select popup should follow the active color scheme`);
    assert.ok(item.evidence.backgroundImage.includes('linear-gradient'), `${item.theme}: event evidence should use the shared card surface`);
    assert.ok(parseFloat(item.evidence.radius) >= 10, `${item.theme}: event evidence should have a consistent card radius`);
    assert.equal(item.holderLink.color, item.anchor.color, `${item.theme}: SEC manager links should use the same themed accent as other links`);
    assert.equal(item.holderLink.background, 'rgba(0, 0, 0, 0)', `${item.theme}: manager names must not have a native button fill`);
    assert.notEqual(item.holderLink.color, 'rgb(0, 0, 0)', `${item.theme}: manager link text should not fall back to native black`);
    assert.equal(item.contractInput.color, item.text, `${item.theme}: contract search input should follow the theme`);
    assert.equal(item.contractSelect.color, item.text, `${item.theme}: contract type selector should follow the theme`);
    assert.equal(item.contractButton.color, item.text, `${item.theme}: contract action button should follow the theme`);
    assert.equal(item.contractSelect.colorScheme, item.theme === 'light' ? 'light' : 'dark', `${item.theme}: contract selector popup should follow the active color scheme`);
    assert.ok(parseFloat(item.contractInput.radius) >= 6, `${item.theme}: contract search input should not use browser-default square styling`);
    assert.ok(parseFloat(item.contractSelect.radius) >= 6, `${item.theme}: contract selector should not use browser-default square styling`);
    assert.ok(parseFloat(item.contractButton.radius) >= 6, `${item.theme}: contract action should not use browser-default button styling`);
    assert.equal(item.runnerSymbol.color, item.text, `${item.theme}: runner symbol input should follow theme text`);
    assert.equal(item.runnerMode.color, item.text, `${item.theme}: runner mode selector should follow theme text`);
    assert.equal(item.runnerTrigger.color, item.text, `${item.theme}: runner trigger selector should follow theme text`);
    assert.equal(item.runnerCreate.color, colorToRgb(item.accentContrast), `${item.theme}: runner create action should use the readable accent contrast color`);
    assert.equal(item.runnerMode.colorScheme, item.theme === 'light' ? 'light' : 'dark', `${item.theme}: runner mode popup should follow the active color scheme`);
    assert.equal(item.runnerTrigger.colorScheme, item.theme === 'light' ? 'light' : 'dark', `${item.theme}: runner trigger popup should follow the active color scheme`);
    assert.ok(parseFloat(item.runnerSymbol.radius) >= 6, `${item.theme}: runner symbol input should use the shared rounded treatment`);
    assert.ok(parseFloat(item.runnerMode.radius) >= 6, `${item.theme}: runner mode selector should use the shared rounded treatment`);
    assert.ok(parseFloat(item.runnerTrigger.radius) >= 6, `${item.theme}: runner trigger selector should use the shared rounded treatment`);
    assert.ok(parseFloat(item.runnerCreate.radius) >= 6, `${item.theme}: runner create action should use the shared rounded treatment`);
  }
  assert.equal(new Set(snapshots.map(item => item.button.backgroundImage)).size, 3, 'button surfaces should visibly change with all three themes');
  assert.equal(new Set(snapshots.map(item => item.eventAction.background)).size, 3, 'event action surfaces should visibly change with all three themes');
  assert.equal(new Set(snapshots.map(item => item.anchor.color)).size, 3, 'link accents should visibly change with all three themes');
  assert.equal(new Set(snapshots.map(item => item.text)).size, 3, 'control foregrounds should visibly change with all three themes');
  assert.equal(new Set(snapshots.map(item => item.runnerSymbol.background)).size, 3, 'runner inputs should visibly follow all three theme surfaces');
  assert.equal(new Set(snapshots.map(item => item.runnerCreate.background)).size, 3, 'runner actions should visibly follow all three theme accents');
  return snapshots;
}

async function assertNoNativeControlLeaks(page, context) {
  const issues = await page.evaluate(() => {
    const rendered = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const issueRows = [];
    for (const element of document.querySelectorAll('button,a,input,select,textarea')) {
      if (!rendered(element)) continue;
      const style = getComputedStyle(element);
      const label = element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 32) || element.outerHTML.slice(0, 64);
      if (element.matches('a[href]') && style.color === 'rgb(0, 0, 238)') issueRows.push({ tag: 'a', label, problem: 'browser-default blue link' });
      if (element.matches('button') && (style.appearance !== 'none' || style.borderStyle === 'outset' || style.backgroundColor === 'rgb(239, 239, 239)' || parseFloat(style.borderRadius) <= 2)) {
        issueRows.push({ tag: 'button', label, problem: `native button style (${style.appearance}/${style.borderStyle}/${style.backgroundColor}/${style.borderRadius})` });
      }
      if (element.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),select,textarea') && (style.borderStyle === 'inset' || parseFloat(style.borderRadius) < 6)) {
        issueRows.push({ tag: element.tagName.toLowerCase(), label, problem: `native form style (${style.borderStyle}/${style.borderRadius})` });
      }
    }
    return issueRows;
  });
  assert.deepEqual(issues, [], `${context}: visible controls must not leak browser-native styles`);
}

async function main() {
  let browser;
  let context;
  try {
    await startIsolatedServer();
    await waitForServer();
    browser = await chromium.launch({ headless: true, channel: process.env.MONEYMONEY_SMOKE_BROWSER || 'chrome' });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__workspaceContextTrace = [];
      window.addEventListener('mm-workspace-context', event => window.__workspaceContextTrace.push(event.detail || {}));
      Object.defineProperty(window, 'MoneyWorkspaceModules', {
        configurable: true,
        set(api) {
          const ensure = api.ensure.bind(api);
          api.ensure = group => {
            if (group === 'charts') window.__chartEnsureStack = new Error().stack;
            return ensure(group);
          };
          const invoke = api.invoke.bind(api);
          api.invoke = (group, name, args) => {
            if (group === 'charts') window.__chartEnsureStack = new Error().stack + `\\n${name}`;
            return invoke(group, name, args);
          };
          Object.defineProperty(window, 'MoneyWorkspaceModules', { configurable: true, writable: true, value: api });
        },
      });
    });
    const pageErrors = [];
    const lazyAssetRequests = [];
    let stockTimelineRequests = 0;
    let stockTimelineFixture = null;
    let captureCryptoWorkspaceRequests = false;
    const cryptoWorkspaceRequests = [];
    page.on('request', request => {
      const url = request.url();
      if (/\/assets\/(?:chart-analysis|live-kline|trading-chart|workspace-charts|interactive-history|workflow-polish|professional-research|automatic-comparison|action-research-workspace|contracts-workspace|workspace-research|workspace-contracts|workspace-comparison|workspace-(?:stocks|options|crypto|prediction|portfolio|trading|events|ops))/.test(url)) lazyAssetRequests.push(url);
      if (captureCryptoWorkspaceRequests && url.startsWith(base)) {
        const pathname = new URL(url).pathname;
        if (/^\/api\/(?:binance|defi\/tvl|crypto\/global|sentiment|stock\/(?:indices|market-breadth)|prediction-radar|events\/timeline)/.test(pathname)) cryptoWorkspaceRequests.push(pathname);
      }
    });
    await page.route('**/api/events/timeline?*', route => {
      stockTimelineRequests += 1;
      stockTimelineFixture = { url: route.request().url(), method: route.request().method() };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, market: 'stocks', dataStatus: 'empty', source: 'Browser acceptance fixture', updatedAt: '2026-09-29T01:00:00.000Z', reason: '验收夹具未提供事件记录。', sourceStatus: {}, data: [] }) });
    });
    let settlementStatus = null;
    let optionPayoffRequest = null;
    let optionHistoryComparisonRequest = null;
    const graphDocuments=new Map(),graphModule=require('../dist/features/prediction-relationship-audit'),graphStore=new graphModule.PredictionRelationshipStore({get:key=>graphDocuments.get(key)||null,set:(key,value)=>graphDocuments.set(key,value),transaction:fn=>fn()});
    await page.route('**/api/prediction/relationships**',async route=>{
      const now=new Date().toISOString(),quote=(instrument)=>({market:'prediction',instrument,probability:instrument.includes('kalshi')?.5:.6,observedAt:now,source:'ISOLATED RULE FIXTURE',ruleHash:'a'.repeat(64),evidenceRef:'isolated-rule-'+instrument});
      if(route.request().method()==='GET')return route.fulfill({json:{success:true,market:'prediction',reason:'ISOLATED human-attested fixture, not verified semantics',data:graphStore.list({market:'prediction',now,ruleHash:()=> 'a'.repeat(64)})}});
      const input=route.request().postDataJSON(),data=graphModule.auditPredictionRelationship({...input,left:quote(input.left),right:quote(input.right)}),saved=input.save?graphStore.save({...input,left:quote(input.left),right:quote(input.right)},now):null;
      return route.fulfill({json:{success:true,...data,updatedAt:now,saved}});
    });
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('response', response => {
      if (response.url().includes('/api/prediction/settlement/')) settlementStatus = response.status();
    });
    await page.route('**/api/prediction-radar**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      success: true,
      data: {
        updatedAt: '2026-09-29T01:00:00.000Z', opportunities: [],
        sources: { polymarket: { ok: true, count: 1 }, kalshi: { ok: true, count: 0 }, manifold: { ok: true, count: 0 }, gjopen: { ok: true, count: 0 }, metaculus: { ok: true, count: 0 }, weather: { ok: true, count: 0 } },
        markets: [{ id: 'matrix-prediction-001', platform: 'Polymarket', title: 'Browser acceptance prediction event', titleZh: '浏览器验收预测事件', category: 'Test', categoryZh: '测试', group: '综合', outcome: 'YES', url: 'https://polymarket.com/event/matrix-prediction-001', yesPrice: 0.61, noPrice: 0.39, bid: 0.6, ask: 0.62, spread: 0.02, volume24h: 1000, volumeTotal: 5000, liquidity: 2000, endDate: '2026-12-31T00:00:00.000Z', activityScore: 1, internalEdge: 0, modelProbability: 0.6, probabilityConfidence: 50, probabilityZh: '测试概率' }],
      },
    }) }));
    await page.route('**/api/workspace/navigation**', async route => {
      const url = new URL(route.request().url());
      const response = await route.fetch();
      if (url.searchParams.get('scope') === 'prediction') await new Promise(resolve => setTimeout(resolve, 400));
      await route.fulfill({ response });
    });
    const klineRequests = [];
    const guruConsensusRequests = [];
    let preflightReady = false;
    let backtestRuns = 0;
    let retryDeliveryCount = 0;
    let acknowledgeDeliveryCount = 0;
    const alertRows = [
      { id: 'delivery-browser-sent', alertId: 'alert-browser-sent', status: 'sent', deliveredAt: '2026-09-27T07:00:00.000Z', attempts: 1, channel: 'web', context: { market: 'stocks', workspace: 'alerts', instrument: 'stock:us:AAPL', timeframe: '1d' }, payload: { message: 'AAPL 测试提醒' } },
      { id: 'delivery-browser-failed', alertId: 'alert-browser-failed', status: 'failed', attempts: 2, lastError: '临时网络错误', channel: 'telegram', context: { market: 'stocks', workspace: 'alerts', instrument: 'stock:us:AAPL', timeframe: '1d' }, payload: { message: '失败提醒' } },
      { id: 'delivery-browser-queued', alertId: 'alert-browser-queued', status: 'queued', attempts: 1, channel: 'web', context: { market: 'stocks', workspace: 'alerts', instrument: 'stock:us:AAPL', timeframe: '1d' }, payload: { message: '排队提醒' } },
      { id: 'delivery-browser-suppressed', alertId: 'alert-browser-suppressed', status: 'suppressed', attempts: 0, channel: 'telegram', context: { market: 'stocks', workspace: 'alerts', instrument: 'stock:us:AAPL', timeframe: '1d' }, payload: { message: '静默时段提醒' } },
    ];
    const dailyBars = [
      { time: Date.parse('2026-09-22T20:00:00.000Z'), open: 100, high: 104, low: 99, close: 103, volume: 1000 },
      { time: Date.parse('2026-09-23T20:00:00.000Z'), open: 103, high: 106, low: 102, close: 105, volume: 1200 },
      { time: Date.parse('2026-09-24T20:00:00.000Z'), open: 105, high: 109, low: 104, close: 108, volume: 1500 },
    ];
    await page.route('**/api/stock/kline**', async route => {
      const url = new URL(route.request().url());
      const period = url.searchParams.get('period') || '1d';
      const date = url.searchParams.get('date');
      klineRequests.push({ period, date, intradayPeriod: url.searchParams.get('intradayPeriod'), symbol: url.searchParams.get('symbol'), api: url.searchParams.get('api') });
      if (period === '15m') await new Promise(resolve => setTimeout(resolve, 450));
      const day = date || '2026-09-24';
      const bars = date
        ? [
          { time: Date.parse(`${day}T14:30:00.000Z`), open: 105, high: 106, low: 104, close: 105, volume: 200 },
          { time: Date.parse(`${day}T14:35:00.000Z`), open: 105, high: 108, low: 105, close: 107, volume: 260 },
          { time: Date.parse(`${day}T14:40:00.000Z`), open: 107, high: 109, low: 106, close: 108, volume: 320 },
        ]
        : dailyBars;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        success: true, market: 'stocks', instrument: `stock:us:${url.searchParams.get('api') || 'AAPL'}`, dataStatus: 'historical',
        source: 'Browser acceptance fixture', updatedAt: '2026-09-27T08:00:00.000Z', timezone: 'America/New_York',
        session: date ? { date, previousDate: '2026-09-23', nextDate: '2026-09-25', dataWindow: { firstBarLocalTime: '09:30', lastBarLocalTime: '09:40', bars: 3, note: '来源K线覆盖时段，不代表完整交易所交易时段' }, ohlc: { open: 105, high: 109, low: 104, close: 108, volume: 780 } } : null,
        data: bars,
      }) });
    });
    await page.route('**/api/stocks/guru-holdings/**', async route => {
      const url = new URL(route.request().url());
      const parts = url.pathname.split('/').filter(Boolean);
      const last = parts.at(-1);
      const secUrl = 'https://www.sec.gov/Archives/edgar/data/1067983/000106798326000001/infotable.xml';
      let payload;
      if (last === 'managers') {
        payload = { market: 'stocks', dataStatus: 'historical', source: 'SEC EDGAR CIK fixture', updatedAt: '2026-09-29T01:00:00.000Z', reason: null, evidenceRefs: [], data: [{ cik: '0001067983', filingName: 'Berkshire Hathaway Inc.', personAssociation: 'Warren Buffett', dataStatus: 'cached', reportPeriod: '2026-06-30', filedAt: '2026-08-14' }] };
      } else if (last === 'consensus') {
        const reportPeriod = url.searchParams.get('reportPeriod') || '2026-06-30';
        const symbol = url.searchParams.get('symbol') || null;
        guruConsensusRequests.push({ reportPeriod, symbol });
        payload = { market: 'stocks', instrument: symbol, reportPeriod, availableReportPeriods: ['2026-06-30', '2026-03-31'], trackedManagerCount: 10,
          reportManagerCount: 2, missingManagerCount: 8, unavailableManagerCount: 8, partialManagerCount: 0, staleManagerCount: 0, incomparableManagerCount: 0,
          dataStatus: 'partial', source: 'SEC EDGAR Form 13F fixture', updatedAt: '2026-09-29T01:00:00.000Z', reason: '部分机构尚未提供该报告期快照。', evidenceRefs: [secUrl],
          rows: [{ cusip: '037833100', classTitle: 'COM', putCall: null, issuerName: 'APPLE INC', symbol: 'AAPL', disclosedManagerCount: 2, managers: [
            { cik: '0001067983', filingName: 'Berkshire Hathaway Inc.', personAssociation: 'Warren Buffett', reportPeriod, filedAt: '2026-08-14', sourceUrl: secUrl, shares: 150, previousShares: 100, shareDelta: 50, change: 'increased' },
            { cik: '0001350694', filingName: 'Bridgewater Associates, LP', personAssociation: 'Ray Dalio', reportPeriod, filedAt: '2026-08-14', sourceUrl: secUrl, shares: 90, previousShares: 80, shareDelta: 10, change: 'increased' },
          ] }] };
        payload.rows.forEach(row=>row.managers.forEach(manager=>manager.shareAmountType='SH'));
        payload.coholdingRelationships=require('../dist/features/guru-holdings').buildGuruCoholdingRelationships(payload.rows,reportPeriod);
      } else if (last === 'history') {
        payload = { market: 'stocks', dataStatus: 'cached', source: 'SEC EDGAR Form 13F fixture', updatedAt: '2026-09-29T01:00:00.000Z', reason: null,
          evidenceRefs: [secUrl], manager: { cik: '0001067983', filingName: 'Berkshire Hathaway Inc.', personAssociation: 'Warren Buffett' },
          availableReportCount: 4, requestedLimit: Number(url.searchParams.get('limit') || 4), reports: [
            { reportPeriod: '2026-06-30', filedAt: '2026-08-14', form: '13F-HR', sourceUrl: secUrl, informationTableUrl: secUrl, positions: [{ cusip: '037833100' }] },
            { reportPeriod: '2026-03-31', filedAt: '2026-05-14', form: '13F-HR', sourceUrl: secUrl, positions: [{ cusip: '037833100' }] },
            { reportPeriod: '2025-12-31', filedAt: '2026-02-14', form: '13F-HR', sourceUrl: secUrl, positions: [] },
            { reportPeriod: '2025-09-30', filedAt: '2025-11-14', form: '13F-HR/A', sourceUrl: secUrl, positions: [] },
          ] };
      } else if (last === '0001067983') {
        payload = { market: 'stocks', instrument: null, dataStatus: 'cached', source: 'SEC EDGAR Form 13F', updatedAt: '2026-09-29T01:00:00.000Z', reason: null, evidenceRefs: [secUrl], manager: { cik: '0001067983', filingName: 'Berkshire Hathaway Inc.', personAssociation: 'Warren Buffett', attributionNote: '公开关联人物；SEC 申报主体仍为公司' }, latestReport: { reportPeriod: '2026-06-30', filedAt: '2026-08-14', informationTableUrl: secUrl, positions: [{ issuerName: 'APPLE INC', classTitle: 'COM', cusip: '037833100', putCall: null, shares: 150, reportedValueUsd: 125000 }] }, previousReport: null, changes: [{ issuerName: 'APPLE INC', classTitle: 'COM', cusip: '037833100', putCall: null, currentShares: 150, previousShares: null, shareDelta: null, change: 'newly-disclosed' }], caveats: ['季度披露，非实时持仓。'] };
      } else if (last === 'SNDK') {
        payload = { market: 'stocks', instrument: 'SNDK', dataStatus: 'unavailable', source: 'SEC CUSIP/class registry', updatedAt: null, reason: '该股票尚无已核验的 SEC CUSIP 与证券类别映射，不能按公司名称猜测持仓。', evidenceRefs: [], mapping: null, holders: [], caveats: ['13F 报告期持仓，不是实时持仓。'] };
      } else {
        payload = { market: 'stocks', instrument: 'AAPL', dataStatus: 'cached', source: 'SEC EDGAR Form 13F fixture', updatedAt: '2026-09-29T01:00:00.000Z', reason: null, evidenceRefs: [secUrl], mapping: { cusip: '037833100', classTitle: 'COM', issuerName: 'Apple Inc.' }, holders: [{ manager: { cik: '0001067983', filingName: 'Berkshire Hathaway Inc.', personAssociation: 'Warren Buffett' }, reportPeriod: '2026-06-30', filedAt: '2026-08-14', sourceUrl: secUrl, shares: 150, reportedValueUsd: 125000, portfolioWeightPct: 1.25, previousShares: 100, shareDelta: 50, change: 'increased' }], caveats: ['13F 报告期持仓，不是实时持仓。'] };
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    let breadthFailure=false;
    await page.route('**/api/stock/market-breadth', route => breadthFailure
      ? route.fulfill({status:503,json:{success:false,data:null,reason:'Nasdaq 市场宽度有效样本不足：49 家，至少需要 500 家。'}})
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { generatedAt: '2026-09-29T01:00:00.000Z', source:'Browser acceptance fixture, not live', advancersPct:50,declinersPct:50,advanceDeclineRatio:1,medianChangePct:1.05,strongAdvancersPct:0,strongDeclinersPct:0,totalVolume:20,totalCount:2,coverage:{received:4,invalid:2,duplicateRows:0,missingVolume:1,missingMarketCap:1},capGroups:[],leadingSectors:[],laggingSectors:[],signal:'mixed',signalZh:'测试快照',adviceZh:'Browser acceptance fixture',regimeBoost:0,confidence:0, gainers: [{ symbol: 'SNDK', name: 'Fixture Semiconductor', changePct: 4.2,priceUsd:100,volume:10 }], losers: [{ symbol: 'TEST', name: 'Fixture Test Inc.', changePct: -2.1,priceUsd:100,volume:10 }] } }) }));
    await page.route('**/api/workspace/watchlist**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, groups: [{ id: 'watchlist', label: '我的自选', items: [{ instrumentId: 'stock:us:FIX', title: 'Fixture Watchlist' }] }] }) }));
    await page.route('**/api/backtest/preflight**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      success: preflightReady, market: 'stocks', instrument: 'AAPL', timeframe: '1d', dataStatus: preflightReady ? 'ready' : 'insufficient',
      source: 'Browser acceptance fixture', sourceStatus: 'live', updatedAt: '2026-09-27T08:00:00.000Z', availableBars: preflightReady ? 40 : 6,
      requiredBars: 16, dataRange: { from: '2026-07-01T00:00:00.000Z', to: '2026-09-27T00:00:00.000Z' },
      calendarNote: '仅报告数据源实际返回的K线，不推断节假日、休市或缺失交易日。', reason: preflightReady ? null : '来源K线不足',
    }) }));
    await page.route('**/api/backtest?*', route => {
      backtestRuns += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, scope: 'stocks', data: {
        availability: 'ready', market: 'stocks', instrumentId: 'AAPL', dataSource: 'Browser acceptance fixture', dataSnapshotHash: 'a'.repeat(64), strategyVersion: 'asset-backtest-v1',
        barCount: 40, startTime: Date.parse('2026-07-01T00:00:00.000Z'), endTime: Date.parse('2026-09-27T00:00:00.000Z'), totalTrades: 1, winningTrades: 1, losingTrades: 0,
        winRate: 1, totalReturnPct: 1.2, maxDrawdownPct: 0.4, sharpeRatio: 1.1, trades: [{ instrumentId: 'AAPL', side: 'long', entryPrice: 100, exitPrice: 102, entryTime: Date.parse('2026-09-01T00:00:00.000Z'), exitTime: Date.parse('2026-09-05T00:00:00.000Z'), pnlPct: 1.2 }],
        equityCurve: [{ time: Date.parse('2026-07-01T00:00:00.000Z'), equity: 1000 }, { time: Date.parse('2026-09-27T00:00:00.000Z'), equity: 1012 }],
        metrics: { cagrPct: 5, sortinoRatio: 1.2, profitFactor: 2, turnoverPct: 5, feesImpactPct: 0.1, slippageImpactPct: 0.1, benchmarkDiffPct: 0.2 },
        assumptions: { session: 'US regular session', settlement: 'T+1', positionPct: 5, feesBps: 10, slippageBps: 5 },
      } }) });
    });
    await page.route('**/api/options/history?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, market: 'options', instrument: 'option:cboe:SPY', data: [
      { id: 'spy-snapshot-before', market: 'options', instrument: 'option:cboe:SPY', source: 'CBOE browser fixture', tradeDate: '2026-09-25', fetchedAt: '2026-09-25T20:00:00.000Z', contentHash: 'snapshot-before-hash' },
      { id: 'spy-snapshot-after', market: 'options', instrument: 'option:cboe:SPY', source: 'CBOE browser fixture', tradeDate: '2026-09-26', fetchedAt: '2026-09-26T20:00:00.000Z', contentHash: 'snapshot-after-hash' },
      { id: 'spy-other-source', market: 'options', instrument: 'option:cboe:SPY', source: 'Other provider', tradeDate: '2026-09-27', fetchedAt: '2026-09-27T20:00:00.000Z', contentHash: 'snapshot-other-hash' },
    ], dataStatus: 'historical', source: 'CBOE browser fixture', reason: null }) }));
    await page.route('**/api/options/history/compare?*', route => {
      const url = new URL(route.request().url());
      optionHistoryComparisonRequest = { instrument: url.searchParams.get('instrument'), fromId: url.searchParams.get('fromId'), toId: url.searchParams.get('toId') };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, source: 'CBOE browser fixture', data: { coverage: [{ id: 'spy-snapshot-before', at: '2026-09-25T20:00:00.000Z', source: 'CBOE browser fixture' }, { id: 'spy-snapshot-after', at: '2026-09-26T20:00:00.000Z', source: 'CBOE browser fixture' }], changes: [{ fromAt: '2026-09-25T20:00:00.000Z', toAt: '2026-09-26T20:00:00.000Z', contracts: [{ contract: 'SPY-C-510', fields: { impliedVolPct: { before: 19, after: 21, delta: 2 }, bidPrice: { before: 1, after: 1.2, delta: .2 }, askPrice: { before: 1.2, after: 1.3, delta: .1 }, volume: { before: 120, after: 150, delta: 30 }, openInterest: { before: 400, after: 430, delta: 30 } } }] }] }, dataStatus: 'historical', reason: null }) });
    });
    await page.route('**/api/equity-options/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: {
      market: 'us_equity', asset: 'SPY', source: 'CBOE browser fixture', fetchedAt: '2026-09-27T08:00:00.000Z', spot: 500,
      ivTermStructure: { status: 'available', source: 'CBOE browser fixture', fetchedAt: '2026-09-27T08:00:00.000Z', spot: 500, maxMoneynessPct: 3, coveredExpiries: 1, totalExpiries: 1, coveragePct: 100, points: [{ expiryMs: Date.parse('2026-10-16T00:00:00.000Z'), label: '2026-10-16', daysToExpiry: 19, atmStrike: 510, moneynessPct: 2, callIvPct: 19, putIvPct: 23, atmIvPct: 21, putMinusCallPp: 4, pairedContracts: 2 }], missingExpiries: [], reason: null },
      totalCallOpenInterest: null, totalPutOpenInterest: null, totalPutCallOIRatio: null,
      quote: { change: 1, changePercent: 0.2, volume: 10000, iv30Pct: 18 },
      expiries: [{ expiryMs: Date.parse('2026-10-16T00:00:00.000Z'), label: '2026-10-16', daysToExpiry: 19,
        rows: [
          { instrumentName: 'SPY-C-500', strike: 500, optionType: 'call', markPrice: 2, premiumUsd: 200, impliedVolPct: 18, bidPrice: 1.9, askPrice: 2.1, spreadPct: 10, volume: 200, volumeUsd: 40000, openInterest: 800, delta: 0.5, quoteQuality: { status: 'quoted', label: '双边报价可见', referenceAsk: 2.1, referenceBid: 1.9 } },
          { instrumentName: 'SPY-C-510', strike: 510, optionType: 'call', markPrice: 1.1, premiumUsd: 110, impliedVolPct: 19, bidPrice: 1, askPrice: 1.2, spreadPct: 18.2, volume: 120, volumeUsd: 13200, openInterest: 400, delta: 0.32, quoteQuality: { status: 'quoted', label: '双边报价可见', referenceAsk: 1.2, referenceBid: 1 } },
          { instrumentName: 'SPY-P-510', strike: 510, optionType: 'put', markPrice: 1.4, premiumUsd: 140, impliedVolPct: 23, bidPrice: 1.3, askPrice: 1.5, spreadPct: 14.3, volume: 100, volumeUsd: 14000, openInterest: 200, delta: -0.48, quoteQuality: { status: 'quoted', label: '双边报价可见', referenceAsk: 1.5, referenceBid: 1.3 } },
          { instrumentName: 'SPY-P-500', strike: 500, optionType: 'put', markPrice: 3, premiumUsd: 300, impliedVolPct: 22, bidPrice: 1, askPrice: 2, spreadPct: 66.7, volume: 1, volumeUsd: 300, openInterest: 2, delta: -0.5, quoteQuality: { status: 'wide-spread', label: '价差过宽', referenceAsk: 2, referenceBid: 1 } },
          { instrumentName: 'SPY-P-1000', strike: 1000, optionType: 'put', markPrice: null, premiumUsd: null, impliedVolPct: null, bidPrice: 1, askPrice: 1.1, spreadPct: 9.5, volume: null, volumeUsd: null, openInterest: null, delta: -0.2, quoteQuality: { status: 'metrics-incomplete', label: '流动性字段缺失', referenceAsk: 1.1, referenceBid: 1 } },
        ], callOpenInterest: null, putOpenInterest: null, callVolume: null, putVolume: null, putCallOIRatio: null, putCallVolumeRatio: null, maxPainStrike: null, strategyIdeas: [], strategyIdeasStatus: { status: 'unavailable', reason: 'OI 字段存在缺失；PCR、最大痛点及依赖它们的策略评分已停用。' }, dataQuality: { openInterest: { available: 4, total: 5, status: 'partial' }, volume: { available: 4, total: 5, status: 'partial' }, impliedVolatility: { available: 4, total: 5, status: 'partial' }, gammaExposure: { available: 0, total: 5, status: 'unavailable' } } }],
    } }) }));
    await page.route('**/api/options/payoff', route => {
      optionPayoffRequest = route.request().postDataJSON();
      const lifecycleCalendar=require('../dist/features/options-market').buildOptionLifecycleCalendar({source:'CBOE browser fixture',fetchedAt:new Date().toISOString(),legs:optionPayoffRequest.legs.map(leg=>({...leg,row:{instrumentName:leg.instrumentName}}))});
      const scenario=optionPayoffRequest.scenario ? require('../dist/features/options-market').calculateOptionScenario({spot:510,multiplier:optionPayoffRequest.multiplier,underlyingSymbol:'SPY',nowMs:Date.parse('2026-10-14T00:00:00Z'),legs:optionPayoffRequest.legs.map(leg=>({action:leg.action,contracts:leg.contracts,row:{instrumentName:'SPY-20261016-'+(leg.instrumentName.includes('500')?'500':'510')+'-C',strike:leg.instrumentName.includes('500')?500:510,optionType:'call',bidPrice:1.9,askPrice:2.1,quoteQuality:{status:'quoted'},expiryMs:Date.parse('2026-10-16T00:00:00Z'),quoteTime:'2026-10-14T00:00:00Z',impliedVolPct:18}})),scenario:optionPayoffRequest.scenario}):null;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, market: 'options', source: 'CBOE browser fixture', sourceTime: '2026-09-27T08:00:00.000Z', dataStatus: 'delayed', data: {
        netPremiumUsd: 110, maxLossUsd: 110, maxGainUsd: 890, unboundedLoss: false, unboundedGain: false, payoffAtSpotUsd: -110, breakEvenPrices: [511.1],
        curve: [{ underlyingPrice: 500, pnlUsd: -110 }, { underlyingPrice: 510, pnlUsd: -110 }, { underlyingPrice: 520, pnlUsd: 890 }], assumptions: '验收情景；不会创建订单。', executionEnabled: false,lifecycleCalendar,...(scenario?{scenario}:{}),
      } }) });
    });
    await page.route('**/api/instruments/compare?**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [
      { id: 'stock:us:AAPL', type: 'stock', symbol: 'AAPL', title: 'Apple', quote: { price: 250, changePct: 1.25 }, freshness: { status: 'fresh', fetchedAt: '2026-09-27T08:00:00.000Z' }, sourceStatus: { nasdaq: 'live' } },
      { id: 'stock:us:MSFT', type: 'stock', symbol: 'MSFT', title: 'Microsoft', quote: { price: null, changePct: null }, freshness: { status: 'unavailable', fetchedAt: null }, sourceStatus: { nasdaq: 'unavailable' } },
    ] }) }));
    await page.route('**/api/screener?**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { market: 'stocks', fields: [], rows: [], page: 1, pageSize: 50, total: 0, reason: '浏览器验收使用的空筛选集' } }) }));
    await page.route('**/api/data/slo?**', route => {
      const market = new URL(route.request().url()).searchParams.get('market');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, market, sources: [{
        sourceId: 'fixture', sourceName: '验收数据源', responseSuccessPct: 90, available: 9, checks: 10,
        dataCoveragePct: 66.67, consecutiveEmpty: 2, latestDataAt: '2026-09-27T07:00:00.000Z', dataFreshnessSeconds: 3600, latestSuccessAt: '2026-09-27T07:01:00.000Z',
      }], coverage: [], dataStatus: 'historical', source: 'Browser acceptance fixture', updatedAt: '2026-09-27T08:00:00.000Z' }) });
    });
    await page.route('**/api/source-health', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: {
      updatedAt: '2026-09-27T08:00:00.000Z', total: 1, online: 1, items: [{ id: 'fixture', name: '验收源', group: '测试', ok: true, latencyMs: 20, detail: '正常', status: 'live', capabilities: ['quote'] }],
    } }) }));
    let alertFeedback = null;
    await page.route('**/api/research/freshness**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { status: 'current', findings: [], reason: '已固定数据快照，未发现后续修订。' } }) }));
    await page.route('**/api/alerts/deliveries**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname.endsWith('/feedback')) {
        alertFeedback = request.postDataJSON().rating;
        const id = decodeURIComponent(url.pathname.split('/').at(-2));
        const row = alertRows.find(item => item.id === id);
        if (row) row.feedback = { rating: alertFeedback, at: '2026-09-27T08:00:00.000Z' };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: row || { id, status: 'sent', feedback: { rating: alertFeedback, at: '2026-09-27T08:00:00.000Z' } } }) });
      }
      if (request.method() === 'POST' && url.pathname.endsWith('/retry')) {
        retryDeliveryCount += 1;
        const id = decodeURIComponent(url.pathname.split('/').at(-2));
        const row = alertRows.find(item => item.id === id);
        if (row) { row.status = 'sent'; row.attempts += 1; row.deliveredAt = '2026-09-27T08:01:00.000Z'; row.lastError = null; }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: row }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: alertRows }) });
    });
    await page.route('**/api/alerts/**/ack', async route => {
      acknowledgeDeliveryCount += 1;
      const url = new URL(route.request().url());
      const deliveryId = decodeURIComponent(url.pathname.split('/').at(-2));
      const row = alertRows.find(item => item.id === deliveryId);
      if (row) row.status = 'acknowledged';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: row || { id: deliveryId, status: 'acknowledged' } }) });
    });
    await page.route('**/api/prediction/settlement/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        market: 'prediction',
        instrument: 'prediction:polymarket:12345',
        dataStatus: 'historical',
        source: 'https://gamma-api.polymarket.com/markets/12345',
        updatedAt: '2026-09-26T12:00:00.000Z',
        reason: '未提供可核实的最终结果；不会根据概率或收盘价格推断结算。',
        data: { market: 'prediction', instrument: 'prediction:polymarket:12345', platform: 'Polymarket', marketId: '12345', status: 'closed', result: null, rulesText: 'Resolution: use the cited official source.', rulesHash: 'rule-hash', resolutionSourceUrl: 'https://example.org/settlement', closeAt: '2026-09-25T12:00:00.000Z', determinationAt: null, settlementAt: null, capturedAt: '2026-09-26T12:00:00.000Z', sourceUrl: 'https://gamma-api.polymarket.com/markets/12345', evidenceHash: 'evidence-hash', reason: '未提供可核实的最终结果；不会根据概率或收盘价格推断结算。' },
        history: [],
        timeline: { stages: [
          { key: 'close', label: '市场关闭 / 截止', status: 'recorded', at: '2026-09-25T12:00:00.000Z', timeKind: 'source', detail: '平台来源记录的截止时间', sourceUrl: 'https://gamma-api.polymarket.com/markets/12345', evidenceHash: 'evidence-hash' },
          { key: 'announcement', label: '平台公布 / 报告', status: 'unknown', at: null, timeKind: 'unknown', detail: '未取得平台明确 YES/NO 公布结果', sourceUrl: null, evidenceHash: 'evidence-hash' },
          { key: 'dispute', label: '争议 / 裁定', status: 'unknown', at: null, timeKind: 'unknown', detail: '来源未提供明确争议/裁定状态', sourceUrl: null, evidenceHash: 'evidence-hash' },
          { key: 'final', label: '最终结算', status: 'unknown', at: null, timeKind: 'unknown', detail: '市场已关闭，但最终结果未核验', sourceUrl: null, evidenceHash: 'evidence-hash' },
        ], ruleRevisions: [] },
      }),
    }));
    const capitalModule=require('../dist/features/stock-capital-history');
    const annualCapital=(val)=>({start:'2025-01-01',end:'2025-12-31',filed:'2026-02-15',form:'10-K',fp:'FY',val,accn:'0000000001-26-000001'});
    const capitalFixture=capitalModule.buildCapitalHistory({facts:{'us-gaap':{NetCashProvidedByUsedInOperatingActivities:{units:{USD:[annualCapital(100)]}},NetIncomeLoss:{units:{USD:[annualCapital(100)]}},WeightedAverageNumberOfDilutedSharesOutstanding:{units:{shares:[annualCapital(50)]}},EarningsPerShareDiluted:{units:{'USD/shares':[annualCapital(2)]}}}}},'2026-10-14T00:00:00Z');
    await page.route('**/api/stock/fundamentals/*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:true,dataStatus:'partial',source:'SEC test fixture, not live',data:{symbol:decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)),cik:'1',companyName:'Acceptance fixture',metrics:{},history:[{periodKey:'2025',revenueUsd:null}],capitalHistory:capitalFixture,missingFields:['revenue'],supportingFactors:[],riskFactors:[]}})}));
    await page.route('**/api/stock/capital/compare?*',route=>{const symbols=new URL(route.request().url()).searchParams.get('symbols').split(',');const data=capitalModule.compareCapitalHistory(symbols.map(symbol=>({symbol,capitalHistory:capitalFixture})));return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:true,...data,data})});});
    await page.goto(base + '/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#username', 'matrix-owner');
    await page.fill('#password', 'local-matrix-test-only-92!');
    await Promise.all([page.waitForURL(url => url.pathname === '/', { timeout: 15_000 }), page.click('#submitBtn')]);
    await page.waitForFunction(() => window.mm_authReady && window.mm_isLoggedIn === true, null, { timeout: 10_000 });
    await page.waitForSelector('#market-workspace-shell');
    await page.waitForTimeout(500);
    assert.deepEqual(lazyAssetRequests, [], `the overview cold start must not download chart, research, comparison or contract bundles; contexts=${JSON.stringify(await page.evaluate(() => window.__workspaceContextTrace))}; stack=${await page.evaluate(() => window.__chartEnsureStack || '')}`);
    assert.equal(await page.locator('#stock-kline').count(),0,'overview must not mount the inactive stock chart DOM');
    await page.evaluate(() => showTab('analysis'));
    await page.waitForFunction(() => window.loadTradeAssistant && !window.loadTradeAssistant.toString().includes('MoneyWorkspaceModules.invoke'), null, { timeout: 10_000 });
    assert.ok(lazyAssetRequests.some(url => /workspace-trading/.test(url)), 'opening the trade-assistant workspace should load its large feature bundle on demand');
    await page.evaluate(() => setMarketScope('stocks'));
    await page.waitForFunction(() => window.MoneyTradingChart && window.MoneyChartAnalysis, null, { timeout: 10_000 });
    assert.ok(lazyAssetRequests.some(url => /workspace-charts/.test(url)), 'opening the stock workspace should load its chart bundle on demand');
    assert.equal(await page.locator('#stock-kline').count(),1,'stock workspace mounts its existing chart exactly once');
    const stockMountRestored=await page.evaluate(()=>{
      const canvas=document.getElementById('stock-kline'),period=currentStockKlinePeriod;
      canvas.dataset.mountProbe='preserved';
      openWorkspace('breadth');openWorkspace('stock-quotes');
      return document.getElementById('stock-kline')===canvas&&canvas.dataset.mountProbe==='preserved'&&currentStockKlinePeriod===period&&document.querySelectorAll('#stock-kline').length===1;
    });
    assert.equal(stockMountRestored,true,'returning to the stock workspace preserves its canvas and selected period');
    // Loading intentionally disables overlays. A disabled input cannot receive
    // focus, which must not be mistaken for a repeated-render focus regression.
    await page.waitForFunction(() => {
      const ready = document.getElementById('stock-chart-card')?.dataset.klineState === 'ready';
      const input = document.querySelector('#stock-chart-pattern-controls input');
      return ready && input && !input.disabled;
    }, null, { timeout: 10_000 });
    await page.locator('#stock-chart-layer-tools > summary').click();
    const patternControlsStable=await page.evaluate(()=>{
      const input=document.querySelector('#stock-chart-pattern-controls input');
      if(!input)return false;
      input.focus();
      renderChartPatternControls();renderChartPatternControls();
      return document.querySelector('#stock-chart-pattern-controls input')===input&&document.activeElement===input;
    });
    assert.equal(patternControlsStable,true,'repeated chart initialization preserves pattern controls and keyboard focus');
    const signalTargetsStable = await page.evaluate(() => {
      const theme = document.documentElement.dataset.theme;
      const checks = [];
      try {
        for (const next of ['light', 'dark', 'money']) {
          document.documentElement.dataset.theme = next;
          // Explicit interaction fixture in the isolated browser, never a provider quote or order.
          const point = { label:'验收：放量突破', side:'buy', status:'confirmed', time:1, price:12, open:10, high:13, low:9, close:12, sourceIndex:-1, source:'browser interaction fixture' };
          renderChartSignalList('stock-chart-signals', [point], '无信号');
          const host = document.getElementById('stock-chart-signals');
          const button = host.querySelector('.chart-signal-item');
          button.focus();
          for (let i=0;i<3;i++) renderChartSignalList('stock-chart-signals', [{ ...point, open:11 }], '无信号');
          checks.push(host.querySelector('.chart-signal-item') === button && document.activeElement === button
            && host.querySelectorAll('[data-chart-signal-filters]').length === 1);
          button.click();
          checks.push(document.getElementById('stock-chart-evidence-detail').textContent.includes('OHLC：11.00 / 13.00 / 9.00 / 12.00'));
        }
      } finally {
        document.documentElement.dataset.theme = theme;
        redrawStockKlineSelection();
      }
      return checks.every(Boolean);
    });
    assert.equal(signalTargetsStable, true, 'three themes preserve signal targets/focus and select current OHLC without duplicate filters');
    const libraryHost=page.locator('#stock-advanced-strategies');
    await libraryHost.locator('..').locator(':scope > summary').click();
    assert.equal(await libraryHost.locator('input[type=checkbox]').count(),10);
    const donchian=libraryHost.locator('[data-strategy-id="donchianBreakout"][type=checkbox]');
    await donchian.check();
    const row=donchian.locator('..').locator('..');
    await row.locator('summary').click();
    const lookback=row.locator('[data-parameter="lookback"]');
    await lookback.fill('10');await lookback.press('Tab');
    const savedChartPreference=await page.evaluate(()=>({key:stockChartStorageKey(),value:JSON.parse(localStorage.getItem(stockChartStorageKey()))}));
    assert.equal(savedChartPreference.value?.strategyParameters?.donchianBreakout?.lookback,10,JSON.stringify(savedChartPreference));
    await lookback.fill('0');await lookback.press('Tab');
    assert.equal(await lookback.inputValue(),'10','invalid parameters must not overwrite a valid saved experiment configuration');
    assert.match(await row.textContent(),/参数/);
    const strategyAudit=await page.evaluate(()=>{
      const checks=[],colors=[],theme=document.documentElement.getAttribute('data-theme');
      const bars=Array.from({length:60},(_,i)=>({time:Date.parse('2026-10-01T00:00:00Z')+i*60000,open:i<25?100:108+i-25,close:i<25?100:108+i-25,high:i<25?101:109+i-25,low:i<25?99:107+i-25,volume:100}));
      // Isolated interaction fixture, never presented as a provider quote or an order.
      const signals=MoneyChartAnalysis.detectStrategySignals(bars,{maCross:false,donchianBreakout:true},{market:'stocks',parameters:{donchianBreakout:{lookback:10}}});
      const points=MoneyChartAnalysis.buildStrategyChartPoints({bars,signals,market:'stocks',instrument:'stock:us:AAPL',timeframe:'1m',source:'Browser strategy acceptance fixture',costBps:10}).map(point=>({...point,sourceIndex:-1}));
      for(const next of ['light','dark','money']){
        document.documentElement.setAttribute('data-theme',next);
        colors.push(getComputedStyle(document.querySelector('#stock-advanced-strategies input[type=number]')).color);
        renderChartSignalList('stock-chart-signals',points,'无信号');
        const button=[...document.querySelectorAll('#stock-chart-signals .chart-signal-item')].find(b=>b.textContent.includes('唐奇安'));
        if(!button){checks.push(false);continue;}button.click();
        const evidence=document.getElementById('stock-chart-evidence-detail').textContent;
        checks.push(evidence.includes('OHLC')&&evidence.includes('lookback')&&evidence.includes('后续 20 根')&&evidence.includes('Browser strategy acceptance fixture'));
      }
      if(theme===null)document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',theme);
      redrawStockKlineSelection();return {ok:checks.every(Boolean),colors};
    });
    assert.equal(strategyAudit.ok,true,'new strategy markers share parameter/version, OHLC, evidence and forward-outcome explanations across three themes');
    assert.equal(new Set(strategyAudit.colors).size,3,'new parameter controls follow all three themes');
    await page.setViewportSize({width:390,height:844});
    await lookback.scrollIntoViewIfNeeded();
    assert.equal(await lookback.isVisible(),true);
    const bounds=await lookback.boundingBox();assert.ok(bounds.height>=36&&bounds.x>=0&&bounds.x+bounds.width<=390,'mobile strategy parameters remain touchable and within viewport');
    await donchian.uncheck();await libraryHost.locator('..').locator(':scope > summary').click();
    await page.setViewportSize({width:1440,height:900});
    const researchPanel=page.locator('#stock-chart-research [data-chart-research]');
    await researchPanel.locator(':scope > summary').click();
    assert.equal(await page.evaluate(()=>typeof window.MoneyWorkspaceHistory?.install),'function','navigation helper ships inside existing startup, not a new unrelated request');
    await researchPanel.locator('[data-research-diagnostics]').click();assert.match(await researchPanel.innerText(),/Provider|Provider来源/);
    await researchPanel.locator('[data-research-layout]').click();assert.match(await researchPanel.innerText(),/越界点位 0/);assert.match(await researchPanel.innerText(),/越界文字 0/);
    await researchPanel.locator('[data-research-audit]').click();
    await page.waitForFunction(()=>document.querySelector('#stock-chart-research [data-research-output]')?.textContent.includes('未修复或覆盖'));
    assert.match(await researchPanel.innerText(),/未修复或覆盖/);
    const savedResearchSettings=await page.evaluate(()=>JSON.stringify(stockChartOverlayConfig));
    // The existing provider fixture deliberately has fewer than 60 bars: verify its real empty reason first.
    await researchPanel.locator('[data-research-lab]').click();
    await page.waitForFunction(()=>/至少需要60根|配置 SHA256/.test(document.querySelector('#stock-chart-research [data-research-output]')?.textContent||''));
    await page.evaluate(()=>{
      const bars=Array.from({length:250},(_,i)=>{const close=100+i*.03+Math.sin(i/8)*4;return {time:Date.UTC(2025,0,1)+i*86400000,open:close,close,high:close+1,low:close-1,volume:100,closed:true};});
      // Explicit isolated UI fixture, not a live provider, portfolio result or production order.
      MoneyChartResearchControls.render({host:document.getElementById('stock-chart-research'),key:'browser-parameter-research-fixture',
        getInput:()=>({market:'stocks',instrument:'stock:us:AAPL',timeframe:'1d',bars,points:[{id:'browser-confirmed',market:'stocks',instrument:'stock:us:AAPL',timeframe:'1d',time:bars[50].time,price:bars[50].close,side:'buy',status:'confirmed',strategy:'maCross',strategyVersion:'browser-fixture-v1',outcomes:MoneyChartAnalysis.strategyPointOutcomes(bars,50,bars[50].close,'buy',{status:'confirmed',costBps:10})}],source:'Browser research acceptance fixture, not live'}),
        isCurrent:()=>activeMarketScope==='stocks'&&activeWorkspaceId==='stock-quotes'});
    });
    await researchPanel.locator('[data-research-lab]').click();
    try{await page.waitForFunction(()=>/配置 SHA256/.test(document.querySelector('#stock-chart-research [data-research-output]')?.textContent||''),null,{timeout:15000});}
    catch(error){console.error('Research lab diagnostic:',await researchPanel.innerText());throw error;}
    assert.equal(await page.evaluate(()=>JSON.stringify(stockChartOverlayConfig)),savedResearchSettings,'parameter lab must not mutate active chart strategies');
    assert.match(await researchPanel.innerText(),/out-of-sample/);
    const [researchDownload]=await Promise.all([page.waitForEvent('download'),researchPanel.getByRole('button',{name:'导出本次研究证据 JSON（含当前标的历史数据）'}).click()]);
    const exported=JSON.parse(fs.readFileSync(await researchDownload.path(),'utf8'));
    assert.equal(exported.evidencePack.bars.length,250);
    assert.equal(require('node:crypto').createHash('sha256').update(JSON.stringify(exported.evidencePack.bars)).digest('hex'),exported.dataHash,'exported bars reproduce the recorded hash');
    assert.equal(exported.modelCalls,0);assert.equal(exported.orderChanges,0);
    await researchPanel.locator('[data-research-quality]').click();
    assert.match(await researchPanel.innerText(),/质量矩阵/);
    await researchPanel.locator('[data-research-agreement]').click();
    assert.match(await researchPanel.innerText(),/不生成综合概率/);
    await researchPanel.locator('[data-research-timeframes]').click();
    assert.match(await researchPanel.innerText(),/不额外请求行情/);
    await researchPanel.locator('[data-research-regimes]').click();assert.match(await researchPanel.innerText(),/browser-fixture-v1/);
    await researchPanel.locator('[data-research-redundancy]').click();assert.match(await researchPanel.innerText(),/不证明独立性/);
    await researchPanel.locator('[data-research-counterfactual]').click();await page.waitForFunction(()=>/快照 SHA256/.test(document.querySelector('#stock-chart-research [data-research-output]')?.textContent||''));
    const [counterfactualDownload]=await Promise.all([page.waitForEvent('download'),researchPanel.getByRole('button',{name:'导出可重放快照 JSON（含当前标的数据）'}).click()]);
    const counterfactual=JSON.parse(fs.readFileSync(await counterfactualDownload.path(),'utf8'));assert.equal(counterfactual.orderChanges,0);assert.equal(counterfactual.modelCalls,0);assert.equal(counterfactual.rows[0].noTradeReturnPct,0);
    const reproducedHash=await page.evaluate(async pack=>(await MoneyChartResearch.evaluateCounterfactual({...pack.configuration,bars:pack.bars,points:pack.points})).configurationHash,counterfactual.evidencePack);assert.equal(reproducedHash,counterfactual.configurationHash);
    for(const theme of ['light','dark','money']){
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      await page.setViewportSize({width:390,height:844});
      const run=researchPanel.locator('[data-research-lab]');await run.scrollIntoViewIfNeeded();await run.focus();
      assert.equal(await run.evaluate(e=>document.activeElement===e),true,'research action is keyboard reachable');
      const bounds=await run.boundingBox();assert.ok(bounds.height>=44&&bounds.x>=0&&bounds.x+bounds.width<=390,'research controls fit mobile theme');
      await page.screenshot({path:path.join(isolatedDataDir,'chart-research-'+theme+'-mobile.png')});
    }
    await page.setViewportSize({width:1440,height:900});
    await researchPanel.locator(':scope > summary').click();
    await page.evaluate(()=>redrawStockKlineSelection());
    await page.evaluate(() => openWorkspace('decision-intelligence'));
    await page.waitForFunction(() => window.MoneyMoneyHistoryChart && window.MoneyMoneyWorkflow, null, { timeout: 10_000 });
    assert.ok(lazyAssetRequests.some(url => /workspace-research/.test(url)), 'opening research should load its bundle on demand');
    // Clear both the selected instrument and its deep-link context, as the UI does.
    await page.evaluate(() => { setWorkspaceInstrument(null); openWorkspace('events'); });
    await page.waitForFunction(() => document.getElementById('market-timeline-list')?.textContent.includes('当前市场暂无事件与新闻'), null, { timeout: 10_000 }).catch(async error => {
      console.error(JSON.stringify(await page.evaluate(state => ({
        timelineRequests: state.requests,
        fixture: state.fixture,
        pageErrors: state.pageErrors,
        workspace: document.getElementById('market-workspace-shell')?.dataset.workspace,
        market: document.body.dataset.marketScope,
        timeline: document.getElementById('market-timeline-list')?.outerHTML.slice(0, 3000),
        contextTrace: window.__workspaceContextTrace,
      }), { requests: stockTimelineRequests, fixture: stockTimelineFixture, pageErrors })));
      throw error;
    });
    assert.equal(stockTimelineRequests, 1, 'opening the events workspace without an instrument should request its market timeline once');
    assert.ok(lazyAssetRequests.some(url => /workspace-events/.test(url)), 'the event timeline module should load only when its workspace is opened');
    await page.evaluate(() => setMarketScope('overview'));
    await auditThemeControls(page);
    await page.evaluate(() => showTab('settings'));
    await page.locator('#ui-density').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#ui-density').selectOption('compact');
    await page.locator('#ui-text-size').selectOption('large');
    assert.equal(await page.locator('html').getAttribute('data-ui-density'), 'compact');
    assert.equal(await page.locator('html').getAttribute('data-ui-text'), 'large');
    assert.equal(await page.evaluate(() => localStorage.getItem('mm-ui-density')), 'compact');
    assert.equal(await page.evaluate(() => localStorage.getItem('mm-ui-text-size')), 'large');
    await page.locator('#ui-density').selectOption('comfortable');
    await page.locator('#ui-text-size').selectOption('normal');
    await page.evaluate(() => { setMarketScope('prediction'); setMarketScope('stocks'); });
    await page.waitForTimeout(500);
    assert.ok(await page.locator('#workspace-sidebar-content [data-workspace-id="guru-holdings"]').count(), 'a late prediction navigation response must not overwrite the stocks menu');
    for (const market of ['stocks', 'options', 'crypto', 'prediction']) {
      await page.locator('[data-compact-market] > summary').click();
      await page.locator(`[data-compact-market] button[data-market-scope="${market}"]`).click().catch(async error=>{
        console.error(JSON.stringify(await page.evaluate(scope=>({scope,scrollY,viewport:[innerWidth,innerHeight],nodes:['#market-scope-bar','[data-compact-market] > summary','[data-compact-market] .compact-nav-panel',`button[data-market-scope="${scope}"]`,'#top-market-bar'].map(selector=>{const n=document.querySelector(selector),r=n?.getBoundingClientRect();return {selector,rect:r?.toJSON(),z:n&&getComputedStyle(n).zIndex};})}),market)));
        throw error;
      });
      assert.equal(await page.locator('[data-compact-market]').getAttribute('open'), null, 'choosing a market closes the compact menu');
      await page.waitForFunction(scope => document.body.dataset.marketScope === scope, market);
      const state = await page.locator('#market-workspace-shell').getAttribute('data-market-scope');
      assert.equal(state, market);
      const library = market === 'stocks' ? '#stock-instrument-library' : `[data-market-library="${market}"]`;
      await page.locator(library).waitFor({ state: 'visible', timeout: 10_000 });
      await assertNoNativeControlLeaks(page, `${market} workspace`);
    }
    await page.evaluate(() => setMarketScope('options'));
    await page.locator('#options-library-quick .stock-library-item').first().click();
    assert.equal((await page.locator('#options-library-current-symbol').innerText()).trim(), 'SPY');
    assert.equal(await page.locator('#option-symbol').inputValue(), 'SPY');
    await page.evaluate(() => setMarketScope('crypto'));
    await page.locator('#crypto-library-quick .stock-library-item').first().click();
    assert.ok((await page.locator('#crypto-library-current-symbol').innerText()).trim() !== '--');
    await page.evaluate(()=>{loadCryptoChartStrategyConfig();loadCryptoChartOverlayConfig();});
    const cryptoLibrary=page.locator('#bn-advanced-strategies');
    await cryptoLibrary.locator('..').locator(':scope > summary').click();
    assert.equal(await cryptoLibrary.locator('input[type=checkbox]').count(),10);
    const cryptoMacd=cryptoLibrary.locator('[data-strategy-id=macdCross][type=checkbox]');
    await cryptoMacd.check();
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(cryptoChartStorageKey())).macdCross),true);
    assert.equal(await page.evaluate(()=>stockChartOverlayConfig.strategies.macdCross),false,'crypto selection must not enable a stock strategy');
    await cryptoMacd.uncheck();
    await cryptoLibrary.locator('..').locator(':scope > summary').click();
    await page.evaluate(() => setMarketScope('prediction'));
    await page.waitForFunction(() => !document.querySelector('#prediction-library-quick')?.textContent?.includes('正在读取'), null, { timeout: 30_000 });
    assert.ok((await page.locator('#prediction-library-quick').innerText()).trim());
    assert.match(await page.locator('#prediction-library-quick').innerText(), /浏览器验收预测事件/);
    await page.evaluate(() => {
      predictionRadarState.loading = true;
      window.openWorkspace('prediction-radar');
      predictionRadarState.data = {
        updatedAt: new Date().toISOString(), markets: [{ platform: 'Polymarket', id: '12345', title: 'Settlement evidence test', category: 'Test', group: '综合', outcome: 'YES', yesPrice: 0.6, noPrice: 0.4, volume24h: 0, volumeTotal: 0, liquidity: 2000, activityScore: 1, internalEdge: 0, modelProbability: 0.58, probabilityConfidence: 50, probabilityZh: '测试' }], opportunities: [], sources: {},
      };
      predictionRadarState.data.markets.push({...predictionRadarState.data.markets[0],platform:'Kalshi',id:'EVENT-B',title:'Second explicit fixture identity'});
      renderPredictionRadar();
    });
    await page.locator('#radar-markets .radar-card').first().getByRole('button', { name: /结算证据/ }).click();
    const settlement = page.locator('#radar-markets .radar-card [id^="radar-settlement-"]').first();
    await settlement.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const panel = document.querySelector('#radar-markets [id^="radar-settlement-"]');
      return panel && !panel.textContent.includes('正在读取官方结算规则与证据');
    }, null, { timeout: 12_000 });
    assert.equal(settlementStatus, 200, await settlement.innerText());
    assert.match(await settlement.innerText(), /official source|最终结果/);
    assert.match(await settlement.innerText(), /结算进度时间线/);
    assert.match(await settlement.innerText(), /时间未提供/);
    const relationships=settlement.locator('details').filter({has:page.locator('[data-prediction-relationship-save]')});await relationships.locator(':scope > summary').click();
    await relationships.locator('select[aria-label="比较事件"]').selectOption('prediction:kalshi:EVENT-B');await relationships.locator('input[type=checkbox]').first().check();await relationships.locator('[data-prediction-relationship-save]').check();await relationships.locator('textarea').fill('ISOLATED manually reviewed official rule references');await relationships.getByRole('button',{name:'检查现有快照',exact:true}).click();await page.waitForFunction(()=>document.body.textContent.includes('已保存私人人工关系 prg_'));await relationships.getByRole('button',{name:'读取已保存的人工关系图',exact:true}).click();
    await relationships.locator('[data-prediction-relationship-graph] details').waitFor();await relationships.locator('[data-prediction-relationship-graph] summary').click();assert.match(await relationships.innerText(),/人工声明/);assert.match(await relationships.innerText(),/规则Hash未变化/);
    await page.evaluate(() => setMarketScope('options'));
    assert.equal(await page.locator('#options-tab').isVisible(), true, 'options workspace must open with the options market');
    assert.equal(await page.evaluate(() => activeWorkspaceId), 'option-chain');
    await page.evaluate(() => { document.getElementById('option-market').value = 'us'; setOptionMarket('us'); });
    await page.locator('#option-chain table').waitFor({ state: 'visible', timeout: 15_000 });
    assert.match(await page.locator('#option-iv-term-structure').innerText(), /当前链 IV 期限结构/);
    const ivTerm = page.locator('#option-iv-term-structure');
    assert.equal(await ivTerm.locator('[data-expiry-ms]').count(), 3, 'one real expiry yields exactly one marker for each displayed IV series');
    assert.match(await page.evaluate(() => document.querySelector('circle[data-series-point="atm"] title')?.textContent || ''), /21\.00%/);
    await ivTerm.locator('[data-iv-view="table"]').click();
    assert.equal(await ivTerm.locator('.option-iv-chart').isVisible(), false);
    assert.equal(await ivTerm.locator('.option-iv-table').isVisible(), true);
    assert.match(await ivTerm.locator('.option-iv-table').innerText(), /21\.00%/);
    assert.match(await ivTerm.locator('.option-iv-table').innerText(), /\+4\.00 个百分点/);
    await ivTerm.locator('[data-option-iv-evidence]').click();
    assert.equal(await ivTerm.locator('[data-option-iv-evidence-detail]').isVisible(), true);
    assert.match(await ivTerm.locator('[data-option-iv-evidence-detail]').innerText(), /CBOE browser fixture/);
    const optionHistory = page.locator('#option-iv-history');
    await optionHistory.locator('[data-option-iv-compare]').click();
    await page.waitForFunction(() => document.querySelector('#option-iv-history [data-option-iv-compare-output]')?.textContent.includes('SPY-C-510'));
    assert.equal(optionHistoryComparisonRequest.instrument, 'option:cboe:SPY');
    assert.equal(optionHistoryComparisonRequest.fromId, 'spy-snapshot-before');
    assert.equal(optionHistoryComparisonRequest.toId, 'spy-snapshot-after');
    assert.match(await optionHistory.innerText(), /19 → 21/);
    assert.match(await page.locator('#option-chain').innerText(), /双边报价可见/);
    assert.match(await page.locator('#option-chain').innerText(), /价差过宽/);
    assert.match(await page.locator('#option-chain').innerText(), /流动性字段缺失/);
    assert.match(await page.locator('#options-summary').innerText(), /OI 4\/5/);
    assert.match(await page.locator('#option-strategies').innerText(), /OI 字段存在缺失/);
    const missingMetricRow = page.locator('#option-chain tbody tr').filter({ hasText: '1,000' });
    assert.equal((await missingMetricRow.locator('td').nth(16).innerText()).trim(), '--', 'missing OI should render as unknown, not zero');
    assert.equal((await missingMetricRow.locator('td').nth(15).innerText()).trim(), '--', 'missing volume should render as unknown, not zero');
    assert.match(await page.locator('#options-updated').innerText(), /不等于合约逐笔报价时间/);
    const payoffBuilder = page.locator('#option-payoff-builder');
    await payoffBuilder.getByRole('button', { name: '计算到期损益' }).click();
    assert.match(await payoffBuilder.locator('[data-result]').innerText(), /先核实.*乘数/);
    assert.equal(optionPayoffRequest, null, 'payoff must not reach the API before the contract multiplier is explicitly verified');
    await payoffBuilder.locator('[data-multiplier]').fill('100');
    await payoffBuilder.getByRole('button', { name: '计算到期损益' }).click();
    await page.waitForFunction(() => document.querySelector('#option-payoff-builder [data-result]')?.textContent.includes('净权利金'));
    await payoffBuilder.locator('details > summary').filter({hasText:'价格 / 时间 / IV'}).click();
    await payoffBuilder.locator('[data-option-lifecycle] > summary').click();assert.match(await payoffBuilder.locator('[data-option-lifecycle]').innerText(),/合约身份日期不可核验/);assert.match(await payoffBuilder.locator('[data-option-lifecycle]').innerText(),/禁用/);
    await payoffBuilder.locator('[data-option-scenario-enabled]').check();
    for(const [field,value] of Object.entries({spotShockPct:5,elapsedDays:1,ivShiftPctPoints:2,ratePct:4,dividendYieldPct:1,feePerContractUsd:1}))await payoffBuilder.locator('[data-option-scenario="'+field+'"]').fill(String(value));
    await payoffBuilder.locator('[data-calculate]').click();
    await page.waitForFunction(()=>document.querySelector('#option-payoff-builder [data-result]')?.textContent.includes('三变量模型情景'));
    assert.match(await payoffBuilder.innerText(),/European Black-Scholes-Merton approximation/);
    assert.match(await payoffBuilder.innerText(),/模型 Greeks/);assert.equal(optionPayoffRequest.scenario.elapsedDays,1);
    assert.equal(optionPayoffRequest.symbol, 'SPY');
    assert.equal(optionPayoffRequest.legs.length, 2);
    assert.deepEqual(optionPayoffRequest.legs.map(leg => leg.action), ['buy', 'sell']);
    assert.ok(optionPayoffRequest.legs.every(leg => ['SPY-C-500', 'SPY-C-510'].includes(leg.instrumentName)));
    assert.match(await payoffBuilder.innerText(), /最大亏损 \$110\.00/);
    const payoffThemeStates = await page.evaluate(() => {
      const root = document.documentElement, original = root.getAttribute('data-theme');
      const states = ['light','dark','money'].map(theme => {
        if (theme === 'light') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
        const card = getComputedStyle(document.querySelector('#option-payoff-builder .option-payoff'));
        const termCard = getComputedStyle(document.querySelector('#option-iv-term-structure .option-iv-term'));
        const ivHistoryCard = getComputedStyle(document.querySelector('#option-iv-history .option-iv-history'));
        const select = getComputedStyle(document.querySelector('#option-payoff-builder [data-contract]'));
        const input = getComputedStyle(document.querySelector('#option-payoff-builder [data-multiplier]'));
        const button = getComputedStyle(document.querySelector('#option-payoff-builder [data-calculate]'));
        return { theme, card:card.backgroundImage, text:card.color, termSurface:termCard.backgroundColor, termText:termCard.color, historySurface:ivHistoryCard.backgroundColor, historyText:ivHistoryCard.color, selectRadius:select.borderRadius, inputRadius:input.borderRadius, buttonRadius:button.borderRadius };
      });
      if (original == null) root.removeAttribute('data-theme'); else root.setAttribute('data-theme', original);
      return states;
    });
    assert.equal(new Set(payoffThemeStates.map(item => item.card)).size, 3, 'payoff card surface follows all three themes');
    assert.equal(new Set(payoffThemeStates.map(item => item.text)).size, 3, 'payoff text follows all three themes');
    assert.equal(new Set(payoffThemeStates.map(item => item.termSurface)).size, 3, 'IV term structure surface follows all three themes');
    assert.equal(new Set(payoffThemeStates.map(item => item.termText)).size, 3, 'IV term structure text follows all three themes');
    assert.equal(new Set(payoffThemeStates.map(item => item.historySurface)).size, 3, 'historical IV comparison card follows all three themes');
    assert.equal(new Set(payoffThemeStates.map(item => item.historyText)).size, 3, 'historical IV comparison text follows all three themes');
    assert.ok(payoffThemeStates.every(item => parseFloat(item.selectRadius) >= 6 && parseFloat(item.inputRadius) >= 6 && parseFloat(item.buttonRadius) >= 6));
    captureCryptoWorkspaceRequests = true;
    await page.evaluate(() => setMarketScope('crypto'));
    await page.waitForFunction(() => document.body.dataset.marketScope === 'crypto');
    await page.waitForTimeout(900);
    captureCryptoWorkspaceRequests = false;
    assert.deepEqual(cryptoWorkspaceRequests.sort(), ['/api/binance/depth', '/api/binance/klines', '/api/binance/trades'], 'crypto chart entry must fetch only its visible candles and order-book panels, not hidden overview/research workspaces');
    await page.evaluate(() => setMarketScope('stocks'));
    await page.waitForSelector('#stock-library-quick .stock-library-item');
    await page.locator('#stock-library-quick .stock-library-item').first().click();
    const selected = (await page.locator('#stock-library-current-symbol').innerText()).trim();
    assert.ok(selected);
    await page.waitForFunction(symbol => document.querySelector('#stock-chart-title')?.textContent?.includes(symbol), selected, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('#stock-kline')?.style.visibility === 'visible', null, { timeout: 10_000 });
    const chartLayoutBounds = await page.evaluate(() => ({
      card: document.querySelector('#stock-chart-card')?.getBoundingClientRect().width,
      chart: document.querySelector('[data-stock-chart-region="chart"]')?.getBoundingClientRect().width,
      canvas: document.querySelector('#stock-kline')?.getBoundingClientRect().width,
    }));
    assert.ok(chartLayoutBounds.chart >= 360, `B layout must keep a usable central chart at this viewport: ${JSON.stringify(chartLayoutBounds)}`);
    assert.match(await page.locator('#stock-chart-data-status').innerText(), /历史时点数据/);
    assert.match(await page.locator('#stock-chart-data-status').innerText(), /Browser acceptance fixture/);
    await page.locator('[data-kline-period="15m"]').click();
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.getAttribute('aria-busy') === 'true', null, { timeout: 5_000 });
    assert.equal(await page.locator('#stock-kline').evaluate(canvas => getComputedStyle(canvas).visibility), 'hidden', 'old-period chart must not remain visible while loading');
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.getAttribute('aria-busy') !== 'true', null, { timeout: 10_000 });
    assert.equal(await page.locator('#stock-kline').evaluate(canvas => getComputedStyle(canvas).visibility), 'visible');
    await page.locator('[data-kline-period="1d"]').click();
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.getAttribute('aria-busy') !== 'true', null, { timeout: 10_000 });
    assert.equal(await page.evaluate(() => focusStockKlineDate('2026-09-24')), 2);
    assert.equal(await page.locator('[data-chart-candle-date]').inputValue(), '2026-09-24', 'daily chart selection and date input must use the same session date');
    await page.locator('#stock-chart-history-tools > summary').click();
    await page.locator('[data-chart-candle-focus]').click();
    await page.waitForFunction(() => document.querySelector('[data-intraday-controls]')?.hidden === false, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.getAttribute('aria-busy') !== 'true', null, { timeout: 10_000 });
    assert.ok(klineRequests.some(item => item.date === '2026-09-24' && item.intradayPeriod === '5m'));
    assert.match(await page.locator('#stock-chart-data-status').innerText(), /2026-09-24.*5m.*America\/New_York/);
    await page.locator('.intraday-period[data-intraday-period="1m"]').click();
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.getAttribute('aria-busy') !== 'true', null, { timeout: 10_000 });
    assert.ok(klineRequests.some(item => item.date === '2026-09-24' && item.intradayPeriod === '1m'));
    assert.match(await page.locator('#stock-chart-data-status').innerText(), /来源覆盖 09:30–09:40/);
    await page.locator('[data-chart-candle-focus]').click();
    await page.waitForFunction(() => document.querySelector('[data-intraday-controls]')?.hidden === true, null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('#stock-chart-candle-selection')?.textContent?.includes('2026-09-24'), null, { timeout: 10_000 });
    assert.match(await page.locator('#stock-chart-candle-selection').innerText(), /2026-09-24/);
    await page.locator('[data-chart-layout-toggle]').click();
    await page.locator('[data-stock-chart-companion]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('[data-stock-chart-companion-status]')?.textContent?.includes('Browser acceptance fixture'), null, { timeout: 10_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('mm-stock-chart-layout-v1')), 'open');
    const companionPreferences = await page.evaluate(() => JSON.parse(localStorage.getItem('mm-stock-chart-companion-v1')));
    assert.equal(companionPreferences.period, '1h');
    assert.ok(klineRequests.some(item => item.period === '1h' && item.symbol === 'usAAPL'), 'companion chart should use the selected stock in its own period');
    const companion = page.locator('#stock-kline-companion');
    await companion.locator('..').locator('.mm-trading-crosshair').click({ position: { x: 105, y: 110 } });
    await page.waitForFunction(() => document.querySelector('[data-chart-candle-date]')?.value === '2026-09-22', null, { timeout: 10_000 }).catch(async error => {
      console.error(JSON.stringify(await page.evaluate(() => {
        const canvas = document.querySelector('#stock-kline-companion');
        const rect = canvas?.getBoundingClientRect();
        return {
          selectedDate: document.querySelector('[data-chart-candle-date]')?.value,
          selectionText: document.querySelector('#stock-chart-candle-selection')?.textContent,
          companionStatus: document.querySelector('[data-stock-chart-companion-status]')?.textContent,
          canvas: rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height, backingWidth: canvas.width, backingHeight: canvas.height },
          hitTarget: rect && document.elementFromPoint(rect.x + 105, rect.y + 110)?.outerHTML?.slice(0, 240),
        };
      })));
      throw error;
    });
    await page.locator('[data-chart-companion-mode]').selectOption('benchmark');
    await page.waitForFunction(() => document.querySelector('[data-stock-chart-companion-status]')?.textContent?.includes('SPY基准'), null, { timeout: 10_000 });
    assert.ok(klineRequests.some(item => item.api === 'SPY' && item.symbol === 'usSPY'), 'benchmark chart must route to the stock benchmark only');
    await page.evaluate(() => openWorkspace('screener'));
    await page.locator('#market-compare-ids').waitFor({ state: 'visible' });
    await page.locator('#market-compare-ids').fill('stock:us:AAPL,stock:us:MSFT');
    await page.evaluate(() => loadMarketCompare());
    await page.waitForFunction(() => document.querySelector('#market-compare-results')?.textContent?.includes('Microsoft'));
    assert.match(await page.locator('#market-compare-results').innerText(), /\+1\.25%/);
    assert.match(await page.locator('#market-compare-results').innerText(), /暂无涨跌/);
    assert.match(await page.locator('#market-compare-results').innerText(), /nasdaq: live/);
    const events = await page.evaluate(async symbol => {
      const response = await fetch('/api/events/entities?market=stocks&instrumentId=stock:us:' + encodeURIComponent(symbol));
      return { status: response.status, body: await response.json() };
    }, selected);
    assert.equal(events.status, 200);
    assert.ok(Array.isArray(events.body.data));
    assert.ok(events.body.data.length || events.body.reason);
    assert.ok(events.body.data.every(item => item.instrument === `stock:us:${selected}`));
    let releaseSlowSearch;
    const slowSearch=new Promise(resolve=>{releaseSlowSearch=resolve;});
    await page.route('**/api/stock/search?*',async route=>{
      const query=new URL(route.request().url()).searchParams.get('q');
      if(query==='FAILFIXTURE')return route.abort('failed');
      if(query==='SLOWFIXTURE'){
        await slowSearch;
        await route.abort('aborted').catch(()=>{});
        return;
      }
      return route.fulfill({json:{success:true,data:query==='SNDK'?[{code:'usSNDK',exchangeSymbol:'SNDK',name:'Fixture Semiconductor',market:'美股'}]:[]}});
    });
    await page.locator('#stock-library-search-input').fill('EMPTYFIXTURE');
    await page.locator('#stock-library-search-input').press('Enter');
    await page.getByText('没有找到股票结果。',{exact:true}).waitFor();
    await page.locator('#stock-library-search-input').fill('FAILFIXTURE');
    await page.locator('#stock-library-search-input').press('Enter');
    await page.getByText('搜索暂时失败，请稍后重试。',{exact:true}).waitFor();
    await page.locator('#stock-library-search-input').fill('SLOWFIXTURE');
    await page.locator('#stock-library-search-input').press('Enter');
    try { await page.getByText('搜索超时，请重试。',{exact:true}).waitFor({timeout:15_000}); }
    finally { releaseSlowSearch(); }
    await page.locator('#stock-library-search-input').fill('SNDK');
    await page.locator('#stock-library-search-input').press('Enter');
    const searchResults = page.locator('#stock-library-search-results .stock-library-search-result');
    await searchResults.filter({hasText:'Fixture Semiconductor'}).click();
    assert.match(await page.locator('#stock-chart-title').innerText(), /SNDK/i);
    breadthFailure=true;
    const beforeBreadthViewport=page.viewportSize();
    await page.setViewportSize({width:390,height:850});
    await page.evaluate(()=>openWorkspace('breadth'));
    const breadthStatus=page.locator('#market-breadth-updated');
    await breadthStatus.filter({hasText:'有效样本不足'}).waitFor();
    const breadthRetry=page.getByRole('button',{name:'重试市场宽度'});
    await breadthRetry.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.ok(await breadthRetry.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));}));
    breadthFailure=false;
    await breadthRetry.click();
    await breadthStatus.filter({hasText:'快照生成于'}).waitFor();
    await page.getByText(/缺成交量 1 家，缺市值 1 家/).waitFor();
    assert.equal(await page.getByText('当前快照没有板块样本。',{exact:true}).count(),2);
    await page.screenshot({path:path.join(isolatedDataDir,'breadth-retry-390.png')});
    await page.setViewportSize(beforeBreadthViewport);
    await page.evaluate(()=>openWorkspace('stock-quotes'));
    await page.evaluate(() => renderEventStudyResult({
      market: 'stocks', instrument: 'SNDK', title: 'Quarterly earnings', eventAt: '2026-09-01T00:00:00.000Z',
      eventBar: { close: 100 }, window: { length: 21 }, rawReturnPct: 1.2, mfePct: 2.4, maePct: -0.8, recoveryBars: 4,
      preEventSampleSize: 20, postEventSampleSize: 20, preEventReturnPct: -2.1, postEventReturnPct: 1.2,
      benchmarkAdjustedPreEventReturnPct: -0.4, benchmarkAdjustedPostEventReturnPct: 0.7,
      preEventAverageVolume: 120000, postEventAverageVolume: 180000, volumeChangePct: 50,
      cohort: { category: 'earnings', sampleSize: 6, meanReturnPct: 1.1, medianReturnPct: 0.9, confidence95Pct: [0.1, 2.2], benchmarkAdjustedMeanPct: 0.5, placebo: { sampleSize: 6, meanReturnPct: 0.2 } },
      warnings: [], disclaimer: '历史统计，不是预测。',
    }, null));
    const eventStudyText = await page.locator('#event-study-result').textContent();
    assert.match(eventStudyText, /同类历史事件/);
    assert.match(eventStudyText, /事件前 · 20 根/);
    assert.match(eventStudyText, /事件后 · 20 根/);
    assert.match(eventStudyText, /量能变化 50\.00%/);
    assert.match(eventStudyText, /95% Bootstrap 区间/);
    await page.evaluate(() => renderEventStudyResult({market:'stocks',instrument:'SNDK',eventAt:'2026-09-01T00:00:00.000Z',eventBar:{close:100},window:[{},{}],postEventSampleSize:0,rawReturnPct:null,postEventReturnPct:null,recoveryBars:null,warnings:['事件后窗口没有样本'],disclaimer:'历史统计'},null));
    const emptyEventText=await page.locator('#event-study-result').textContent();assert.match(emptyEventText,/后窗口\s*0\s*根/);assert.match(emptyEventText,/恢复\s*未知/);assert.doesNotMatch(emptyEventText,/恢复\s*未恢复/);
    await page.evaluate(() => selectStockFromInstrumentLibrary('SNDK', 'Fixture Semiconductor', 'SNDK'));
    try {
      await page.locator('#workspace-sidebar-content [data-workspace-id="guru-holdings"]').waitFor({ state: 'visible', timeout: 5_000 });
    } catch {
      const navigationDiagnostic = await page.evaluate(() => ({
        activeMarketScope,
        activeWorkspaceId,
        currentInstrumentId,
        sidebar: document.querySelector('#workspace-sidebar-content')?.innerText,
        cachedGroups: workspaceNavigationState.get(activeMarketScope)?.groups,
        fallbackGroups: workspaceFallbackNavigation(activeMarketScope),
      }));
      throw new Error(`guru-holdings navigation item missing: ${JSON.stringify(navigationDiagnostic)}`);
    }
    await page.locator('#workspace-sidebar-content [data-workspace-id="guru-holdings"]').click();
    await page.locator('#guru-holdings-tab').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('SEC'), null, { timeout: 10_000 });
    assert.equal(await page.evaluate(() => guruHoldingsView), 'stocks', 'selecting a stock in the right library should open the stock-holder view');
    await page.locator('[data-guru-view="managers"]').click();
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('Warren Buffett'), null, { timeout: 10_000 });
    await page.locator('[data-guru-manager-index="0"]').click();
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('报告期截至'), null, { timeout: 10_000 });
    assert.match(await page.locator('#guru-holdings-content').innerText(), /2026-06-30/);
    assert.match(await page.locator('#guru-holdings-content').innerText(), /查看 SEC 原文申报/);
    assert.match(await page.locator('#guru-holdings-content a').first().getAttribute('href'), /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//);
    assert.match(await page.locator('#guru-holdings-content').innerText(), /机构历史.*4/);
    assert.ok(await page.locator('#guru-holdings-content a[target="_blank"]').count() >= 4, 'historical filings should link to SEC evidence');
    await page.locator('[data-guru-view="consensus"]').click();
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('同一报告期'), null, { timeout: 10_000 });
    assert.match(await page.locator('#guru-holdings-content').innerText(), /Warren Buffett/);
    assert.match(await page.locator('#guru-holdings-content').innerText(), /2 家申报主体/);
    await page.locator('#guru-holdings-content details.mm-paper-marker-detail > summary').click();
    const relationGraph=page.locator('[data-guru-relationship-graph]');await relationGraph.waitFor();assert.equal(await relationGraph.locator('circle').count(),2);assert.equal(await relationGraph.locator('line').count(),1);assert.match(await relationGraph.innerText(),/缺报不等于无持仓/);
    for(const width of [1440,390])for(const theme of ['light','dark','money']){await page.setViewportSize({width,height:900});await page.evaluate(theme=>theme==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',theme),theme);const control=relationGraph.locator('button').first();await control.scrollIntoViewIfNeeded();assert.ok(await control.isVisible());assert.ok((await control.boundingBox()).height>=30);await control.focus();assert.equal(await control.evaluate(el=>el===document.activeElement),true);await page.screenshot({path:path.join(isolatedDataDir,'guru-graph-'+theme+'-'+width+'.png')});}
    await page.setViewportSize({width:1440,height:900});await page.evaluate(()=>document.documentElement.removeAttribute('data-theme'));
    assert.match(await page.locator('#guru-holdings-content a').first().getAttribute('href'), /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//);
    await page.locator('#guru-holdings-report-period').selectOption('2026-03-31');
    await page.waitForFunction(() => document.querySelector('#guru-holdings-source-status')?.textContent?.includes('2026-03-31'), null, { timeout: 10_000 });
    assert.ok(guruConsensusRequests.some(item => item.reportPeriod === '2026-03-31'), 'quarter selector should reload the exact selected period');
    await page.locator('[data-guru-view="stocks"]').click();
    await page.locator('[data-guru-stock="SNDK"]').click();
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('不能按公司名称猜测持仓'), null, { timeout: 10_000 });
    await page.locator('#guru-holdings-search').fill('AAPL');
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content tbody tr')?.textContent?.includes('Warren Buffett'), null, { timeout: 10_000 });
    assert.match(await page.locator('#guru-holdings-content').innerText(), /股数变化/);
    await auditThemeControls(page);
    await page.locator('#guru-holdings-content [data-guru-cik="0001067983"]').click();
    await page.waitForFunction(() => document.querySelector('#guru-holdings-content')?.textContent?.includes('申报证券'), null, { timeout: 10_000 });
    await page.evaluate(() => setMarketScope('options'));
    assert.equal(await page.locator('#workspace-sidebar-content [data-workspace-id="guru-holdings"]').count(), 0, 'guru holdings must not appear in options navigation');
    assert.equal(await page.locator('#guru-holdings-tab').isVisible(), false, 'guru holdings panel must be hidden outside stocks');
    await page.evaluate(() => setMarketScope('stocks'));
    await page.evaluate(() => openWorkspace('fundamentals'));
    await page.locator('[data-stock-capital]').waitFor({state:'visible'});
    const capitalPanel=page.locator('[data-stock-capital]');
    assert.match(await capitalPanel.innerText(),/100 USD/);assert.match(await capitalPanel.innerText(),/不可用/);
    const perShare=capitalPanel.locator('[data-per-share-bridge]');await perShare.locator('summary').first().click();assert.match(await perShare.innerText(),/50 shares/);assert.match(await perShare.innerText(),/2\.0000 USD\/股/);assert.match(await perShare.innerText(),/不使用期末股数/);
    for(const width of [1440,390])for(const theme of ['light','dark','money']){await page.setViewportSize({width,height:900});await page.evaluate(theme=>theme==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',theme),theme);await perShare.scrollIntoViewIfNeeded();assert.ok(await perShare.isVisible());assert.ok(await perShare.evaluate(el=>el.getBoundingClientRect().width<=innerWidth));await page.screenshot({path:path.join(isolatedDataDir,'per-share-'+theme+'-'+width+'.png')});}
    await page.setViewportSize({width:1440,height:900});await page.evaluate(()=>document.documentElement.removeAttribute('data-theme'));
    await capitalPanel.locator('[data-capital-peers]').fill('AAPL,MSFT');await capitalPanel.locator('[data-capital-compare]').click();
    await page.waitForFunction(()=>document.querySelector('[data-capital-comparison]')?.textContent.includes('MSFT'));
    assert.match(await capitalPanel.locator('[data-capital-comparison]').innerText(),/partial/);
    await capitalPanel.locator('[data-mm-table-tools]').first().waitFor({state:'visible'});
    const tableTools=capitalPanel.locator('[data-mm-table-tools]').first();await tableTools.locator('summary').click();
    await tableTools.locator('[data-mm-table-column="1"]').uncheck();
    assert.equal(await capitalPanel.locator('table').first().locator('thead th').nth(1).isVisible(),false);
    await tableTools.locator('[data-mm-table-reset]').click();
    assert.equal(await capitalPanel.locator('table').first().locator('thead th').nth(1).isVisible(),true);
    await assertNoNativeControlLeaks(page,'SEC capital comparison');
    await page.evaluate(() => showTab('backtest'));
    await page.locator('#bt-market-id').fill('AAPL');
    await page.evaluate(() => runBacktest());
    await page.waitForFunction(() => document.querySelector('#backtest-data-preflight')?.textContent?.includes('数据预检未通过'), null, { timeout: 10_000 });
    assert.equal(backtestRuns, 0, 'backtest must not run when the market-scoped data preflight fails');
    preflightReady = true;
    await page.evaluate(() => runBacktest());
    await page.waitForFunction(() => document.querySelector('#backtest-results')?.textContent?.includes('指标定义与本次输入口径'), null, { timeout: 10_000 });
    assert.equal(backtestRuns, 1);
    assert.match(await page.locator('#backtest-results').innerText(), /Browser acceptance fixture/);
    assert.match(await page.locator('#backtest-results').innerText(), /252日年化/);
    await page.evaluate(() => saveBacktestCandidate());
    await page.locator('[data-candidate-freshness="0"]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('[data-candidate-freshness="0"]')?.dataset.status === 'current', null, { timeout: 10_000 });
    await page.locator('#backtest-candidates button').filter({ hasText: '人工复跑' }).click();
    await page.waitForFunction(() => document.querySelector('#backtest-results')?.textContent?.includes('指标定义与本次输入口径'), null, { timeout: 10_000 });
    assert.equal(backtestRuns, 2, 'candidate manual rerun should create a fresh backtest only after preflight');
    await page.evaluate(() => toggleRightLibrary());
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-right-library'), 'collapsed');
    await page.evaluate(() => toggleRightLibrary());
    assert.notEqual(await page.locator('#market-workspace-shell').getAttribute('data-right-library'), 'collapsed');
    await page.evaluate(() => showTab('alerts'));
    await page.waitForFunction(() => document.querySelector('[data-alert-delivery-management]')?.textContent?.includes('投递失败'));
    assert.match(await page.locator('[data-alert-delivery-management]').innerText(), /已抑制/);
    await page.locator('[data-alert-delivery-management] button').filter({ hasText: '重试投递' }).first().click();
    await page.waitForFunction(() => document.querySelector('[data-alert-delivery-management]')?.textContent?.includes('已发送'), null, { timeout: 10_000 });
    assert.equal(retryDeliveryCount, 1);
    await page.locator('[data-alert-delivery-management] button').filter({ hasText: '确认已读' }).first().click();
    await page.waitForFunction(() => document.querySelector('[data-alert-delivery-management]')?.textContent?.includes('已确认'), null, { timeout: 10_000 });
    assert.equal(acknowledgeDeliveryCount, 1);
    await page.locator('#alerts-list button').filter({ hasText: '有用' }).first().click();
    await page.waitForFunction(() => document.querySelector('[data-alert-delivery-management]')?.textContent?.includes('反馈：有用'));
    assert.equal(alertFeedback, 'useful');
    await page.evaluate(() => showTab('settings'));
    await page.waitForFunction(() => document.querySelector('#source-slo-panel')?.textContent?.includes('接口成功率与实际数据覆盖'), null, { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelector('#source-slo-panel')?.textContent?.includes('连续空结果 2'), null, { timeout: 15_000 });
    assert.match(await page.locator('#source-slo-panel').innerText(), /连续空结果 2/);
    await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('stock-quotes');});
    for(let navigationRound=0;navigationRound<12;navigationRound++){
    if(navigationRound>0)await page.evaluate(()=>openWorkspace('stock-quotes'));
    await page.waitForFunction(()=>history.state?.mmWorkspace?.workspace==='stock-quotes');
    await page.evaluate(()=>openWorkspace('events'));
    await page.waitForFunction(()=>history.state?.mmWorkspace?.workspace==='events');
    await page.goBack();
    await page.waitForFunction(()=>activeMarketScope==='stocks'&&activeWorkspaceId==='stock-quotes'&&history.state?.mmWorkspace?.workspace==='stock-quotes');
    await page.goForward();
    try{await page.waitForFunction(()=>activeMarketScope==='stocks'&&activeWorkspaceId==='events'&&history.state?.mmWorkspace?.workspace==='events');}catch(error){const evidence=await page.evaluate(()=>({market:activeMarketScope,workspace:activeWorkspaceId,url:location.href,state:history.state,length:history.length}));fs.writeFileSync(path.join(isolatedDataDir,'navigation-diagnostic.json'),JSON.stringify(evidence,null,2));console.error(JSON.stringify(evidence));throw error;}
    }
    assert.equal(await page.evaluate(()=>!!window.mmPreferenceJournal),true,'owner preference history is installed after authentication');
    const layoutAudit=[];
    for (const [scope,workspace] of [['overview','overview'],['stocks','stock-quotes'],['options','option-chain'],['crypto','crypto-quotes'],['prediction','prediction-radar'],['stocks','events'],['stocks','breadth'],['stocks','screener'],['stocks','risk'],['stocks','decision-intelligence'],['stocks','research-lab'],['stocks','action-center'],['stocks','paper'],['stocks','settings']]) {
      await page.evaluate(([scope,workspace])=>{setMarketScope(scope,{openTab:false});if(workspace==='settings')showTab('settings');else openWorkspace(workspace);},[scope,workspace]);
      for(const theme of ['light','dark','money']) for(const width of [375,390,1003,1440]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(theme=>theme==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',theme),theme);
        await page.waitForTimeout(220);
        const dimensions=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth,center:document.querySelector('#center-workspace')?.getBoundingClientRect().toJSON()}));
        layoutAudit.push({scope,workspace,theme,width,...dimensions});
        if(width<=390) {
          const mobileNav=page.locator('#mm-mobile-actions');
          assert.equal(await mobileNav.isVisible(),true,`${scope}/${workspace}/${theme}/${width}: mobile actions remain available`);
          const surface=await mobileNav.evaluate(el=>{
            const style=getComputedStyle(el),box=el.getBoundingClientRect();
            return {opaque:!style.backgroundColor.startsWith('rgba')&&style.backgroundColor!=='transparent',
              bottomGap:Math.abs(innerHeight-box.bottom),everyButtonFits:[...el.querySelectorAll('button')].every(button=>{
                const b=button.getBoundingClientRect();return b.height>=44&&b.left>=0&&b.right<=innerWidth;
              })};
          });
          assert.deepEqual(surface,{opaque:true,bottomGap:0,everyButtonFits:true},`${scope}/${workspace}/${theme}/${width}: mobile actions must not blend with underlying content`);
        }
        if(workspace==='research-lab') {
          const colors=await page.locator('#mm-research-lab [data-research-tab].active').evaluate(el=>{const probe=document.createElement('span');probe.style.color='var(--accent-contrast)';el.append(probe);const result={actual:getComputedStyle(el).color,expected:getComputedStyle(probe).color};probe.remove();return result;});
          assert.equal(colors.actual,colors.expected,`${theme}/${width}: selected research tab must use the theme contrast color`);
        }
        if(workspace==='settings' && width===390) {
          const table=page.locator('#source-slo-panel table').first();
          const overflowTable=await table.evaluate(el=>{const p=el.parentElement;return {table:el.scrollWidth,container:p.clientWidth,scrollWidth:p.scrollWidth};});
          assert.ok(overflowTable.table>overflowTable.container && overflowTable.scrollWidth>=overflowTable.table,'narrow SLO table must remain horizontally scrollable');
          assert.equal(await table.locator('th').last().innerText(),'最近数据');
          assert.ok(await table.locator('..').getAttribute('aria-label'),'scrollable SLO table needs an accessible description');
        }
        if(width===390 || width===1440) await page.screenshot({path:path.join(isolatedDataDir,`layout-${workspace}-${theme}-${width}.png`)});
      }
    }
    fs.writeFileSync(path.join(isolatedDataDir,'workspace-layout-audit.json'),JSON.stringify(layoutAudit,null,2));
    const overflow=layoutAudit.filter(row=>row.document>row.viewport+2);
    assert.deepEqual(overflow,[],`workspace viewport overflow: ${JSON.stringify(overflow)}`);
    // Closed disclosures hide form-size defects from the normal workspace audit.
    // Open only research disclosures; never activate a submit, model or scheduling action.
    const disclosureAudit=[];
    await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('research-lab');});
    const researchTabs=await page.locator('#mm-research-lab [data-research-tab]').evaluateAll(nodes=>nodes.map(n=>n.dataset.researchTab));
    for(const tab of researchTabs) {
      await page.locator(`#mm-research-lab [data-research-tab="${tab}"]`).click();
      await page.locator('#mm-research-lab').evaluate(lab=>{for(const details of lab.querySelectorAll('details'))details.open=true;});
      for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]) {
        await page.setViewportSize({width,height:900});
        await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme);
        await page.waitForTimeout(220);
        const audit=await page.locator('#mm-research-lab').evaluate(lab=>{
          const visible=node=>node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
          const controls=[...lab.querySelectorAll('input,select,textarea,button,summary')].filter(visible);
          const legacyLabels=[...lab.querySelectorAll('#research-statistics-audit .compact-controls > label')].filter(visible);
          const legacyLabelsAboveInputs=legacyLabels.length===2&&legacyLabels.every(node=>{
            const text=[...node.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
            const range=document.createRange();range.selectNode(text);
            return node.querySelector('input').getBoundingClientRect().top>=range.getBoundingClientRect().bottom-1;
          });
          return {viewport:innerWidth,document:document.documentElement.scrollWidth,
            legacyLabelsAboveInputs,
            disclosures:[...lab.querySelectorAll('details[open]')].filter(visible).length,controls:controls.length,
            clipped:controls.filter(node=>{const box=node.getBoundingClientRect();return box.left < -2 || box.right > innerWidth+2;})
              .map(node=>({tag:node.tagName,label:(node.getAttribute('aria-label')||node.name||node.textContent).trim().slice(0,90),box:node.getBoundingClientRect().toJSON()}))};
        });
        disclosureAudit.push({tab,theme,width,...audit});
        if(width===390&&theme==='money') {
          const target=page.locator('#mm-research-lab input:visible:not([type="hidden"]),#mm-research-lab textarea:visible,#mm-research-lab select:visible').last();
          await target.evaluate(node=>node.scrollIntoView({block:'center',behavior:'instant'}));
          await target.focus();
          assert.equal(await target.evaluate(node=>document.activeElement===node),true,'expanded form controls accept keyboard focus');
          const reachable=await target.evaluate(node=>{const box=node.getBoundingClientRect(),nav=document.getElementById('mm-mobile-actions')?.getBoundingClientRect();return box.top>=0&&box.bottom<=(nav?.top??innerHeight);});
          assert.equal(reachable,true,`${tab}: final expanded control remains above mobile navigation`);
          await page.screenshot({path:path.join(isolatedDataDir,`expanded-research-${tab}-money-390.png`)});
        }
      }
    }
    fs.writeFileSync(path.join(isolatedDataDir,'research-disclosure-audit.json'),JSON.stringify(disclosureAudit,null,2));
    assert.ok(disclosureAudit.every(row=>row.disclosures>0&&row.controls>0),'expanded research forms are present in every tab');
    const clippedDisclosures=disclosureAudit.filter(row=>row.document>row.viewport+2||row.clipped.length||!row.legacyLabelsAboveInputs);
    assert.deepEqual(clippedDisclosures,[],`expanded research controls overflow: ${JSON.stringify(clippedDisclosures)}`);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('#center-workspace').isVisible(), true);
    assert.deepEqual(pageErrors, []);
    console.log('Browser market matrix passed: three-theme controls/news/SEC/contracts/options IV term-structure audit, four scopes, SEC 13F manager/stock views and source links, strict guru market isolation, options quote-quality cells, chart freshness/date drilldown/coverage, synchronized companion and same-market SPY comparison, data-preflight-blocked backtest/candidate freshness/manual rerun, alert retry/ACK/feedback, SLO, prediction evidence, collapse/restore, mobile center, no page errors');
    console.log('Isolated artifacts: ' + isolatedDataDir);
  } finally {
    if (browser) await browser.close();
    if (child?.pid && child.exitCode===null && child.signalCode===null) {
      const exited = new Promise(resolve=>child.once('exit',resolve));
      child.kill('SIGINT');
      await exited;
    }
  }
}

main().catch(error => { console.error('Isolated artifacts: ' + isolatedDataDir); console.error(error.stack || error.message); process.exitCode = 1; });
