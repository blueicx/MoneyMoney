const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const repo = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-decision-training-'));
process.env.MONEYMONEY_DATA_DIR = dir;
require('../tests/helpers/offline-drill-guard.cjs');
const base = '/api/research/decision-training', market = 'stocks', instrument = 'stock:us:AAPL';
const start = Date.UTC(2026, 0, 1), day = 86400000, interval = 300000;
const iso = value => new Date(value).toISOString();

async function seed() {
  const { dataLakeCatalog } = require('../dist/storage/data-lake');
  const { stateStore } = require('../dist/storage/sqlite-state');
  const { decisionIntelligenceStore } = require('../dist/features/decision-intelligence-store');
  const { createEvidenceSnapshot } = require('../dist/features/decision-intelligence');
  const common = { market, dataset: 'bars', instrument: 'AAPL', source: 'isolated research training fixture', units: { price: 'USD' } };
  const bar = (time, i, span) => ({ timestamp: iso(time), publishedAt: iso(time + span),
    open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 300 + i });
  const minutes = Array.from({ length: 32 }, (_, i) => bar(start + interval * i, i, interval));
  for (const minute of minutes) await dataLakeCatalog.stageBars({ ...common, timeframe: '5m', rows: [minute], publishedAt: minute.publishedAt });
  const days = Array.from({ length: 4 }, (_, i) => bar(start - day * (4 - i), i, day));
  const RealDate = Date;
  // A private synthetic archive predating the blind judgment, to exercise the observed-proof contract.
  global.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [start + interval])); }
    static now() { return start + interval; }
  };
  try { await dataLakeCatalog.stageBars({ ...common, timeframe: '1d', rows: days, publishedAt: days.at(-1).publishedAt }); }
  finally { global.Date = RealDate; }
  const late = decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({ market, instrument, workspace: 'event-intelligence',
    dataStatus: 'historical', source: { id: 'training-late-fixture', name: 'Isolated late archive' },
    observedAt: iso(start + 30 * interval - day), fetchedAt: iso(start + 30 * interval), fields: { title: 'Late capture' } }));
  dataLakeCatalog.close(); stateStore.close();
  return late.id;
}
async function loopbackPort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}
async function main() {
  let child, browser, page;
  try {
    const late = await seed();
    const env = { ...process.env, APP_HOST: '127.0.0.1', APP_PORT: String(await loopbackPort()),
      MONEYMONEY_LOGIN_USER: 'isolated-training-owner', MONEYMONEY_LOGIN_PASS: 'isolated-training-fixture',
      MONEYMONEY_JWT_SECRET: randomUUID(), AI_PAPER_TRADING_ENABLED: 'false', TELEGRAM_NETWORK_ENABLED: 'false',
      TELEGRAM_POLLING_ENABLED: 'false', MONEYMONEY_DISABLE_GURU_REFRESH: 'true', MONEYMONEY_KLINE_STREAM_ENABLED: 'false' };
    for (const key of Object.keys(env)) if (/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key)) env[key] = '';
    const origin = 'http://127.0.0.1:' + env.APP_PORT;
    child = spawn(process.execPath, ['--require', path.join(repo, 'tests/helpers/offline-drill-guard.cjs'), 'dist/web/server.js'],
      { cwd: repo, env, stdio: 'ignore', windowsHide: true });
    let ready = false;
    for (let index = 0; index < 100; index++) {
      try { if ((await fetch(origin + '/api/health/live')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.ok(ready);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(11000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/login'); await page.fill('#username', env.MONEYMONEY_LOGIN_USER); await page.fill('#password', env.MONEYMONEY_LOGIN_PASS);
    await Promise.all([page.waitForURL(url => url.pathname === '/'), page.click('#submitBtn')]);
    await page.waitForFunction(() => window.mm_dashboardCoreReady && typeof openWorkspace === 'function');
    const csrf = (await context.cookies()).find(row => row.name === 'mm_csrf').value;
    const read = async route => {
      const response = await page.request.get(origin + route), body = await response.json();
      assert.ok(response.ok(), JSON.stringify(body)); return body.data;
    };
    const write = async (route, input) => {
      const response = await page.request.post(origin + route, { data: { market, ...input }, headers: { 'x-csrf-token': csrf } }), body = await response.json();
      assert.ok(response.ok(), JSON.stringify(body)); return body.data;
    };
    const beforeLedger = await read('/api/paper/ledger');
    const blindRoute = '/api/research/blind-sessions', replayRoute = '/api/research/market-replays';
    const initial = await write(blindRoute + '/preview', { instrument, timeframe: '5m', asOf: iso(start + day), from: iso(start), count: 32, requestId: randomUUID() });
    const blind = blindRoute + '/' + initial.id;
    let session = await write(blind + '/confirm', { revision: initial.revision, hash: initial.manifestHash, acknowledge: true });
    session = await write(blind + '/judge', { revision: session.revision, direction: 'up', hypothesis: '测试假设', invalidation: '下一根收盘低于标记' });
    const judgmentId = session.decisions[0].id;
    assert.equal((await read(base + '/sessions/' + session.id + '/choices?market=stocks')).judgments.length, 0);
    session = await write(blind + '/advance', { revision: session.revision });
    const journal = await write('/api/decisions', { instrument, direction: 'long', thesis: '隔离日记 <文本>', invalidation: { field: 'close', operator: 'lt', value: 80 },
      horizonAt: iso(start + day), createdAt: iso(start), evidenceIds: [], counterEvidence: [] });
    let replay = await write(replayRoute + '/preview', { instrument, asOf: iso(start + day), requestId: randomUUID(), evidenceRefs: [late] });
    const replayApi = replayRoute + '/' + replay.id;
    replay = await write(replayApi + '/confirm', { revision: replay.revision, hash: replay.manifestHash, acknowledge: true });
    while (replay.cursor < replay.totalFrames - 1) replay = await write(replayApi + '/advance', { revision: replay.revision });
    assert.ok(replay.frames.some(frame => frame.id === late));
    const choices = await read(base + '/frames?' + new URLSearchParams({ market, replayId: replay.id, sessionId: session.id, judgmentId }));
    assert.ok(choices.length); assert.equal(choices.some(row => row.id === late), false);
    const list = () => read(base + '?market=stocks');
    await page.evaluate(() => { setMarketScope('stocks'); openWorkspace('research-lab'); });
    const panel = page.locator('[data-decision-training]'), take = name => panel.locator('[data-training-' + name + ']');
    await panel.locator(':scope > summary').click(); await take('load').click();
    await take('session').selectOption(session.id); await take('judgment').selectOption(judgmentId);
    await take('journal').selectOption(journal.id); await take('replay').selectOption(replay.id); await take('frame').selectOption(choices[0].id);
    const preview = async keyboard => {
      const [res] = await Promise.all([page.waitForResponse(response => response.url().endsWith(base + '/preview')),
        keyboard ? take('preview').press('Enter') : take('preview').tap()]);
      const body = await res.json(); assert.equal(res.status(), 200, JSON.stringify(body));
      await take('result').getByRole('heading', { name: '待确认案例' }).waitFor();
      return body.data;
    };
    const save = async () => {
      page.once('dialog', dialog => dialog.accept());
      const [res] = await Promise.all([page.waitForResponse(response => response.url().endsWith(base + '/confirm')), take('confirm').tap()]);
      const body = await res.json(); assert.equal(res.status(), 200, JSON.stringify(body));
      await page.waitForFunction(() => !document.querySelector('[data-decision-training]').hasAttribute('aria-busy'));
      return body.data;
    };
    const candidate = await preview(true);
    assert.equal(candidate.snapshot.journal.chronology, 'declared_only'); assert.equal(candidate.snapshot.replay.contentHash, replay.frames.find(row => row.id === choices[0].id).contentHash);
    page.once('dialog', dialog => dialog.dismiss()); await take('confirm').click();
    assert.equal((await list()).cases.length, 0);
    const first = await save();
    await write('/api/decisions/' + journal.id + '/review', { observed: { close: 79 }, at: iso(start + 2 * day) });
    await take('saved').selectOption(first.id); await take('read').tap();
    await take('result').getByRole('heading', { name: '原案例 · 当前证据需复查' }).waitFor();
    await take('result').getByRole('button', { name: '以此案例准备修订' }).tap();
    await take('status').getByText(/修订身份已固定/).waitFor();
    assert.equal((await preview(false)).previousId, first.id);
    const revised = await save();
    assert.equal(revised.previousId, first.id);
    const saved = await list(); assert.equal(saved.cases.length, 2); assert.equal(saved.summary[0].selected, 1);
    assert.equal(saved.summary[0].metrics.directionCorrect.proportion, null);
    for (const width of [375, 390, 1003, 1440]) for (const theme of ['light', 'dark', 'money']) {
      await page.setViewportSize({ width, height: 850 }); await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const link = take('result').getByRole('link', { name: '下载 HTML' });
      await link.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await page.screenshot({ path: path.join(dir, 'training-' + theme + '-' + width + '.png') });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const files = {};
    for (const format of ['html', 'json']) {
      files[format] = path.join(dir, 'decision-training.' + format);
      const [download] = await Promise.all([page.waitForEvent('download'), take('result').getByRole('link', { name: '下载 ' + format.toUpperCase() }).tap()]);
      await download.saveAs(files[format]);
    }
    const { contentHash, ...report } = JSON.parse(fs.readFileSync(files.json, 'utf8'));
    assert.equal(createHash('sha256').update(JSON.stringify(report)).digest('hex'), contentHash);
    assert.match(fs.readFileSync(files.html, 'utf8'), new RegExp(contentHash));
    const offline = await browser.newContext({ offline: true }), reader = await offline.newPage();
    await reader.goto(pathToFileURL(files.html).href); assert.equal(await reader.locator('script,[src],link').count(), 0);
    await reader.pdf({ path: path.join(dir, 'decision-training.pdf'), printBackground: true, format: 'A4' }); await offline.close();
    assert.equal((await page.request.get(origin + base + '/' + first.id + '?market=crypto')).status(), 404);
    assert.equal((await page.request.post(origin + base + '/preview', { data: { market, command: {} } })).status(), 403);
    assert.deepEqual(await read(blind + '?market=stocks'), session); assert.deepEqual(await read('/api/paper/ledger'), beforeLedger);
    await page.evaluate(() => { setMarketScope('crypto'); openWorkspace('research-lab'); });
    await page.waitForFunction(() => document.querySelector('#market-workspace-shell')?.dataset.marketScope === 'crypto');
    assert.equal(await take('result').innerText(), '');
    const guest = await browser.newContext(), guestPage = await guest.newPage();
    await guestPage.goto(origin + '/login');
    await Promise.all([guestPage.waitForURL(url => url.pathname === '/'), guestPage.click('#guestBtn')]);
    assert.equal((await guest.request.get(origin + base + '?market=stocks')).status(), 403);
    assert.equal((await guest.request.get(origin + base + '/' + first.id + '/report?market=stocks&format=html')).status(), 403);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, frozenCase: true, lateFetchRejected: true, journalRevision: true, ledgerUnchanged: true,
      themes: 3, widths: [375, 390, 1003, 1440], offlinePrint: true, artifacts: dir }));
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
    console.error('Isolated artifacts:', dir); throw error;
  } finally { await browser?.close(); child?.kill(); }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
