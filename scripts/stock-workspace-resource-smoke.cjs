'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const { performance } = require('node:perf_hooks');
const { evaluateContinuousSoak } = require('./lib/continuous-soak.cjs');

const root = path.resolve(__dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-stock-workspace-resources-'));
const duration = Number(process.env.MM_RESOURCE_SMOKE_MINUTES || 0) * 60000;
const port = 3287;
const base = `http://127.0.0.1:${port}`;
const fixtureUser = 'resource-fixture';
const fixturePassword = 'isolated-resource-fixture-only';
const env = { ...process.env, NETWORK: 'mainnet', APP_HOST: '127.0.0.1', APP_PORT: String(port),
  MONEYMONEY_DATA_DIR: data, MONEYMONEY_LOGIN_USER: fixtureUser, MONEYMONEY_LOGIN_PASS: fixturePassword,
  MONEYMONEY_JWT_SECRET: 'isolated-resource-smoke-only-0123456789',
  TELEGRAM_NETWORK_ENABLED: 'false', TELEGRAM_POLLING_ENABLED: 'false',
  AI_PAPER_TRADING_ENABLED: 'false', MONEYMONEY_KLINE_STREAM_ENABLED: 'false',
  MONEYMONEY_DISABLE_HISTORY_CAPTURE: 'true', MONEYMONEY_DISABLE_GURU_REFRESH: 'true' };
delete env.NODE_OPTIONS;
for (const key of Object.keys(env)) if (/TOKEN|API_KEY|PRIVATE_KEY|WEBHOOK|TELEGRAM_CHAT/i.test(key)) delete env[key];
const bars = Array.from({ length: 300 }, (_, index) => {
  const close = 100 + 18 * Math.sin(index / 2) + index / 10;
  return { time: Date.UTC(2025, 6, index + 1, 20), open: close - 1, high: close + 3, low: close - 3, close, volume: 1000 + index };
});

async function run() {
  assert.ok(Number.isFinite(duration) && duration >= 0 && duration <= 30 * 60000);
  const log = fs.openSync(path.join(data, 'server.log'), 'a');
  const server = spawn(process.execPath, ['--require', path.join(root, 'tests/helpers/offline-drill-guard.cjs'), ...(process.env.MM_SLOW_EVENTS === '1' ? ['--require', path.join(root, 'tests/helpers/slow-stock-events.cjs')] : []), path.join(root, 'dist/web/server.js')],
    { cwd: data, env, windowsHide: true, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  const report = { samples: [], measurements: [], pageErrors: [], restarts: 0, transitions: [], data, duration, status: 'running' };
  const save = () => fs.writeFileSync(path.join(data, 'resource-evidence.json'), JSON.stringify(report, null, 2));
  console.log('Stock resource fixture artifacts: ' + data);
  let browser;
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 75; attempt++) {
      assert.equal(server.exitCode, null, 'isolated server exited');
      try { healthy = (await fetch(base + '/api/health/live')).ok; } catch {}
      if (healthy) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(healthy, 'isolated server did not start');
    browser = await chromium.launch({ channel: process.env.MONEYMONEY_SMOKE_BROWSER || 'chrome' });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    assert.equal((await context.request.post(base + '/api/auth/login', { data: { username: fixtureUser, password: fixturePassword } })).status(), 200);
    const page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    const cdp = await context.newCDPSession(page);
    const pending = new Set();
    page.on('request', request => { if (request.url().startsWith(base + '/') && request.resourceType() !== 'eventsource') pending.add(request); });
    for (const event of ['requestfinished', 'requestfailed']) page.on(event, request => pending.delete(request));
    await cdp.send('Performance.enable');
    let empty = false;
    let heldResponse;
    let optionOutage = false, optionReads = 0;
    const expiry = { label: '远期', expiryMs: Date.UTC(2029, 0, 1), daysToExpiry: 365,
      rows: Array.from({length: 90}, (_, i) => ({ instrumentName: 'fixture-' + i,
        optionType: i % 2 ? 'call' : 'put', strike: 80 + Math.floor(i / 2), bidPrice: 1, askPrice: 2 })) };
    await page.route('**/api/options/BTC', route => {
      optionReads++;
      return route.fulfill(optionOutage ? {status:503,json:{success:false,error:'isolated interruption'}} :
        {json:{success:true, data:{market:'crypto',spot:100,asset:'BTC',expiries:[expiry],source:'isolated',fetchedAt:new Date().toISOString()}}});
    });
    await page.route('**/api/stock/kline?*', async route => {
      const query = new URL(route.request().url()).searchParams;
      const body = { success: true, market: 'stocks', instrument: query.get('symbol'), timeframe: query.get('period'),
        updatedAt: '2026-05-01T00:00:00Z', source: 'isolated resource fixture', dataStatus: empty ? 'empty' : 'historical', data: empty ? [] : bars };
      const release = heldResponse;
      if (release) await release;
      await route.fulfill({ json: body }).catch(error => { if (!release && !page.isClosed()) throw error; });
    });
    await page.goto(base + '/?market=stocks&workspace=stock-quotes&instrument=AAPL&timeframe=1d');
    await page.waitForFunction(() => document.querySelector('#stock-chart-card')?.dataset.klineState === 'ready');
    if (process.env.MM_SLOW_EVENTS === '1') {
      await page.waitForFunction(() => document.querySelector('#stock-chart-event-status')?.textContent.includes('Form 4 读取超时'), null, { timeout: 18000 });
      assert.ok(await page.evaluate(() => window.mmStockChartEvents.some(row => row.title === 'Offline news')));
      const retry = await context.request.get(base + '/api/events/entities?market=stocks&instrument=stock:us:AAPL');
      assert.equal(retry.status(), 200);
      const recovered = await retry.json();
      assert.equal(recovered.sourceStatus.secForm4, 'ok');
      assert.doesNotMatch(JSON.stringify(recovered.sectionReasons), /读取超时/);
    }
    const eventPosition = await page.evaluate(() => {
      const canvas = document.getElementById('stock-kline');
      const rows = window.MoneyTradingChart.visibleRows(canvas);
      const index = Math.floor(rows.length / 2);
      window.mmFixtureSavedEvents = window.mmStockChartEvents;
      const item = { id: 'fixture-event', title: 'Offline viewport event', occurredAt: new Date(rows[index].time).toISOString() };
      window.mmStockChartEvents = [item];
      redrawStockChartEventMarkers();
      const marker = document.querySelector('#stock-chart-event-markers [data-chart-event-id="fixture-event"]');
      const rect = canvas.getBoundingClientRect(), box = marker?.getBoundingClientRect();
      const expected = rect.left + 58 + (index + 0.5) * (rect.width - 146) / rows.length;
      const result = { found: !!marker, dx: box && Math.abs(box.left + box.width / 2 - expected), dy: box && box.top - rect.top };
      result.time = rows[index].time;
      return result;
    });
    assert.ok(eventPosition.found && eventPosition.dx < 1 && Math.abs(eventPosition.dy - 6) < 1, JSON.stringify(eventPosition));
    await page.locator('#stock-chart-event-markers [data-chart-event-id="fixture-event"]').tap({timeout:5000});
    assert.match(await page.locator('#stock-chart-evidence-detail').textContent(), /Offline viewport event/);
    assert.equal(await page.evaluate(() => stockChartKlines[stockChartFocusIndex]?.time), eventPosition.time);
    await page.evaluate(() => {
      window.mmStockChartEvents = window.mmFixtureSavedEvents;
      delete window.mmFixtureSavedEvents;
      redrawStockChartEventMarkers();
    });
    const chart = await page.evaluate(() => {
      const section = document.querySelector('[data-collapse-key="stocks-market"]');
      new MutationObserver(records => {
        window.mmResourceTransitions.push({ at: performance.now(), scope: document.body.dataset.marketScope,
          additions: records.reduce((n, row) => n + row.addedNodes.length, 0), removals: records.reduce((n, row) => n + row.removedNodes.length, 0) });
      }).observe(section, { childList: true, subtree: true });
      window.mmResourceTransitions = [];
      return !!section;
    });
    assert.ok(chart);
    const icons = page.locator('#stock-chart-patterns .chart-pattern-marker');
    const icon = icons.last();
    await icon.scrollIntoViewIfNeeded();
    await icon.tap({timeout:5000});
    assert.equal(await icon.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#stock-chart-patterns .chart-pattern-tooltip strong').count(), 4);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#stock-chart-patterns .chart-pattern-tooltip strong').count(), 0);
    const sample = async (stage) => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await cdp.send('HeapProfiler.collectGarbage');
      const { result } = await cdp.send('Runtime.evaluate', { includeCommandLineAPI: true, returnByValue: true, expression: `(() => {
        const section = document.querySelector('[data-collapse-key="stocks-market"]');
        const root = document.querySelector('[data-chart-region="evidence"]');
        const parts = ['stock-chart-signals','stock-chart-event-markers','stock-chart-signal-markers','stock-chart-patterns','stock-chart-pattern-list','stock-chart-structure-list'];
        const tally = el => { const elements = el ? [el, ...el.querySelectorAll('*')] : []; return { elements: elements.length,
          listeners: elements.reduce((total, node) => total + Object.values(getEventListeners(node)).reduce((n, list) => n + list.length, 0), 0) }; };
        return { scope: document.body.dataset.marketScope, stock: tally(section), evidence: tally(root),
          optionChain: tally(document.querySelector('#option-chain')),
          parts: Object.fromEntries(parts.map(id => [id, tally(document.getElementById(id))])), transitions: window.mmResourceTransitions.splice(0) }; })()` });
      const row = { stage, ...result.value, ...await cdp.send('Memory.getDOMCounters'), pendingRequests: pending.size };
      report.transitions.push(...row.transitions);
      delete row.transitions;
      report.samples.push(row);
      save();
      return row;
    };
    async function switchTo(market) {
      await page.evaluate(market => window.setMarketScope(market), market);
      await page.waitForFunction(market => document.getElementById('market-workspace-shell')?.dataset.marketScope === market, market);
    }
    async function refresh(state) {
      empty = state === 'empty';
      await page.evaluate(() => window.loadStockKline());
      await page.waitForFunction(state => document.querySelector('#stock-chart-card')?.dataset.klineState === state, state);
    }
    async function leaveStock(index) {
      await switchTo('options');
      await page.evaluate(() => window.openWorkspace('option-chain'));
      await page.waitForFunction(failed => failed
        ? document.getElementById('options-error')?.textContent.includes('isolated interruption') && document.getElementById('options-error').style.display !== 'none'
        : document.querySelectorAll('#option-chain tbody tr').length > 10, optionOutage);
      await sample(optionOutage ? 'options-unavailable' : 'options-ready');
      for (const market of ['crypto', 'prediction']) await switchTo(market);
      assert.equal(await page.locator('#option-chain *').count(), 0, 'hidden option chain was retained');
      await page.setViewportSize(index % 2 ? { width: 390, height: 844 } : { width: 844, height: 390 });
    }
    const started = performance.now();
    for (let cycle = 0; ; cycle++) {
      const hidden = [];
      for (const state of ['ready', 'empty', 'ready']) {
        optionOutage = state === 'empty';
        await switchTo('stocks');
        await refresh(state);
        await sample('visible-' + state);
        await leaveStock(cycle);
        hidden.push(await sample('hidden-' + state));
      }
      await switchTo('stocks');
      let release;
      heldResponse = new Promise(resolve => { release = resolve; });
      const request = page.waitForRequest(request => new URL(request.url()).pathname === '/api/stock/kline');
      await page.evaluate(() => { void window.loadStockKline(undefined, undefined, undefined, { signal: new AbortController().signal }); });
      await request;
      await leaveStock(cycle);
      const beforeLate = await sample('hidden-before-late-response');
      release();
      heldResponse = null;
      const late = await sample('hidden-after-late-response');
      assert.deepEqual(late.parts, beforeLate.parts, 'late stock response must not rebuild hidden derived content');
      assert.deepEqual(hidden[2].parts, hidden[1].parts, 'hidden stock derived content must have identical footprint after empty and recovered data');
      assert.deepEqual(hidden[0].parts, hidden[2].parts, 'repeated stock mount must not retain extra hidden overlays');
      assert.ok(optionReads >= 3);
      assert.deepEqual(hidden[1].optionChain, hidden[2].optionChain);
      assert.deepEqual(report.pageErrors, []);
      const { metrics } = await cdp.send('Performance.getMetrics');
      report.measurements.push({ measuredMs: performance.now() - started, nodes: late.nodes, listeners: late.jsEventListeners,
        heapBytes: metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value ?? 0, pendingRequests: late.pendingRequests });
      if (performance.now() - started >= duration) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(60000, duration - (performance.now() - started))));
    }
    report.measuredElapsedMs = performance.now() - started;
    if (duration) {
      report.rollingAcceptance = evaluateContinuousSoak(report, duration);
      assert.equal(report.rollingAcceptance.status, 'passed', report.rollingAcceptance.reasons.join('; '));
    }
    report.status = 'passed';
  } catch (error) {
    report.error = error.message;
    report.status = 'failed';
    throw error;
  } finally {
    save();
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      await new Promise(resolve => { server.once('exit', resolve); server.kill(); });
    }
  }
}

run().catch(error => { console.error(error.stack); process.exitCode = 1; });
