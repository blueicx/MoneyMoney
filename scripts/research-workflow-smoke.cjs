const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const net = require('node:net');
const { chromium } = require('playwright');

const repo = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-research-workflow-'));
process.env.MONEYMONEY_DATA_DIR = dir;
require('../tests/helpers/offline-drill-guard.cjs');
const routes = '/api/research/workflows';
const market = 'stocks', source = 'isolated workflow fixture';
const iso = value => new Date(value).toISOString();

async function fixture() {
  const { dataLakeCatalog: catalog } = require('../dist/storage/data-lake');
  const { stateStore } = require('../dist/storage/sqlite-state');
  const { researchRepository } = require('../dist/features/research-repository');
  const { ResearchProjectStore } = require('../dist/features/research-projects');
  const { createProjectReferenceResolver } = require('../dist/features/research-project-references');
  const { runResearchExperiment } = require('../dist/features/experiment-runner');
  const { createStressScenarioStore } = require('../dist/features/saved-stress-scenarios');
  const { createSavedStressSourceAdapters } = require('../dist/features/saved-stress-source-adapters');
  const { unifiedPaperLedgerStore } = require('../dist/features/unified-paper-trading');
  const { createEvidenceSnapshot } = require('../dist/features/decision-intelligence');
  const { decisionIntelligenceStore } = require('../dist/features/decision-intelligence-store');
  const { TimeSeriesConditionStore } = require('../dist/features/time-series-conditions');
  const day = 86400000, start = Date.UTC(2026, 0, 1), publishedAt = iso(start + 41 * day);
  const instrument = catalog.registerInstrument({ type: 'stock', venue: 'us', symbol: 'AAPL' }).id;
  const events = ['A', 'B'].map((stage, index) => {
    const at = iso(start + index * 600000);
    return decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({ market, instrument, workspace: 'event-intelligence',
      dataStatus: 'historical', source: { id: 'workflow-event-fixture', name: source }, observedAt: at, fetchedAt: at, fields: { stage } }));
  });
  const conditions = new TimeSeriesConditionStore(stateStore, id => decisionIntelligenceStore.getEvidence(id));
  const draft = conditions.preview({ market, instrument, name: '隔离筛选', asOf: iso(start + day), requestId: 'workflow-screen-preview',
    evidenceIds: events.map(row => row.id), maxSpanMs: 1800000, exclusions: [],
    steps: [{ id: 'a', label: '阶段 A', predicate: { field: 'stage', operator: 'eq', value: 'A' } },
      { id: 'b', label: '阶段 B', afterPreviousMs: 0, withinPreviousMs: 900000, predicate: { field: 'stage', operator: 'eq', value: 'B' } }] });
  const savedRule = conditions.confirm(draft.id, { expectedVersion: draft.version, contentHash: draft.contentHash, acknowledge: true, confirmationKey: 'workflow-screen-confirm' });
  const screen = conditions.run(savedRule.id, { expectedVersion: savedRule.version, contentHash: savedRule.contentHash, runKey: 'workflow-screen-run' });
  assert.equal(screen.hits.length, 1);
  const bars = Array.from({ length: 40 }, (_, i) => ({ timestamp: iso(start + day * i), open: 101 + i, high: 102 + i, low: 100 + i, close: 101 + i, volume: 100 + i, publishedAt }));
  const partition = await catalog.stageBars({ market, dataset: 'bars', instrument: 'AAPL', timeframe: '1d', source, publishedAt, rows: bars, units: { price: 'USD' } });
  const { snapshot } = await catalog.queryBarsAsOf({ market, instrument: 'AAPL', timeframe: '1d', asOf: iso(start + 42 * day) });
  assert.ok(snapshot);
  assert.ok(catalog.readWorkflowSnapshot(market, snapshot.id));
  const access = createSavedStressSourceAdapters({ catalog, ledger: unifiedPaperLedgerStore });
  const stress = createStressScenarioStore({ ...access, state: stateStore });
  const scenario = await stress.savePortfolio({ revision: 0, asOf: snapshot.asOf, positions: [
    { identity: instrument, kind: 'cash-stock', quantity: 1, direction: 'long', snapshotRefs: [snapshot.id] },
  ], shocks: [{ name: '隔离价格冲击', pct: -5 }] }, 'fixture-admin', 'workflow-stress-fixture');
  assert.equal(scenario.partial, false);
  for (const id of ['workflow-backtest', 'workflow-reference']) {
    const input = { context: { market, instrument, workspace: 'research-lab', timeframe: '1d', strategyId: id,
      strategyVersion: 'a'.repeat(64), dataSource: source, dataSnapshotHash: snapshot.contentHash,
      dataFrom: bars[0].timestamp, dataTo: bars.at(-1).timestamp, feeRate: .001, slippage: .001 },
      prices: bars.map(row => row.close), signals: [] };
    const saved = { ...runResearchExperiment(input), input };
    saved.experiment.id = id; researchRepository.saveExperiment(id, saved);
  }
  const projects = new ResearchProjectStore(stateStore, createProjectReferenceResolver({
    experiment: id => researchRepository.getExperiment(id), evidence: () => null, verifyEvidence: () => false,
    partition: () => null, decision: () => null, signal: () => null,
  }));
  let project = projects.create({ market, title: '研究流程隔离项目', question: '能否复查保存结果？',
    hypothesis: '固定输入不发生变化', counterEvidence: '发现 Hash 不一致', acceptance: '通过人工复查' });
  for (const id of ['workflow-backtest', 'workflow-reference']) project = projects.link(project.id, project.version, { kind: 'experiment', id });
  stateStore.close(); catalog.close();
  return { project, snapshot, scenario, partition, screenHitId: screen.hits[0].id };
}

async function loopbackPort() {
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function main() {
  let server, browser, page;
  try {
    const { project, snapshot, scenario, partition, screenHitId } = await fixture();
    const env = { ...process.env, APP_HOST: '127.0.0.1', APP_PORT: String(await loopbackPort()),
      MONEYMONEY_LOGIN_USER: 'workflow-fixture', MONEYMONEY_LOGIN_PASS: 'workflow-fixture-password',
      MONEYMONEY_JWT_SECRET: randomUUID(), AI_PAPER_TRADING_ENABLED: 'false', TELEGRAM_NETWORK_ENABLED: 'false',
      TELEGRAM_POLLING_ENABLED: 'false', MONEYMONEY_KLINE_STREAM_ENABLED: 'false' };
    for (const key of Object.keys(env)) if (/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key)) env[key] = '';
    const base = 'http://127.0.0.1:' + env.APP_PORT;
    server = spawn(process.execPath, ['--require', path.join(repo, 'tests/helpers/offline-drill-guard.cjs'), 'dist/web/server.js'], { cwd: repo, env, stdio: 'ignore', windowsHide: true });
    let ready = false;
    for (let index = 0; index < 100; index++) {
      try { if ((await fetch(base + '/api/health/live')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.ok(ready, 'local fixture server did not become ready');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true, acceptDownloads: true });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    page = await context.newPage(); page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/login'); await page.fill('#username', env.MONEYMONEY_LOGIN_USER); await page.fill('#password', env.MONEYMONEY_LOGIN_PASS);
    await Promise.all([page.waitForURL(url => url.pathname === '/'), page.click('#submitBtn')]);
    await page.waitForFunction(() => window.mm_dashboardCoreReady && typeof openWorkspace === 'function');
    await page.evaluate(() => { setMarketScope('stocks'); openWorkspace('research-lab'); });
    const panel = page.locator('[data-research-workflow]'), take = name => panel.locator('[data-workflow-' + name + ']');
    await panel.locator(':scope > summary').click(); await take('refresh').click();
    const list = async () => (await (await page.request.get(base + routes + '?market=stocks')).json()).data;
    const ledger = async () => (await (await page.request.get(base + '/api/paper/ledger')).json()).data;
    const before = await ledger();
    await take('title').locator('xpath=ancestor::details[1]').locator(':scope > summary').click();
    await take('title').fill('流程 <离线复查>'); await take('budget').fill('8');
    await take('project').selectOption(project.id);
    await take('links').locator('summary').click();
    for (const link of project.links) await take('links').locator('input[value="' + link.linkId + '"]').check();
    for (const [index, [id, label, kind, dependencies, sourceId]] of [
      ['screen', '筛选命中', 'screen', '', screenHitId], ['snapshot', '快照核验', 'snapshot', 'screen', snapshot.id],
      ['backtest', '回测结果', 'backtest', 'snapshot', 'workflow-backtest'],
      ['stress', '压力结果', 'stress', 'snapshot', scenario.id], ['review', '人工复查', 'manual-review', 'backtest,stress', ''],
      ['report', '归档报告', 'report', 'review', ''],
    ].entries()) {
      await take('add').click();
      const row = take('editor').locator('fieldset').nth(index);
      await row.locator('[data-step-id]').fill(id); await row.locator('[data-step-label]').fill(label);
      await row.locator('[data-step-kind]').selectOption(kind); await row.locator('[data-step-deps]').fill(dependencies);
      if (sourceId) {
        await row.locator('[data-step-ref]').fill(sourceId);
        const [checked] = await Promise.all([page.waitForResponse(res => res.url().includes(routes + '/evidence?')), row.getByRole('button', { name: '核验保存引用' }).click()]);
        assert.equal(checked.status(), 200, await checked.text());
        await page.waitForFunction(el => /^[a-f0-9]{64}$/.test(el.value), await row.locator('[data-step-hash]').elementHandle());
      }
      if (kind === 'report') await row.getByRole('button', { name: '带入已勾选引用' }).click();
    }
    const preview = async (button, keyboard = false) => {
      const [response] = await Promise.all([page.waitForResponse(res => res.url().endsWith(routes + '/preview')), keyboard ? button.press('Enter') : button.tap()]);
      const result = await response.json(); assert.equal(response.status(), 200, JSON.stringify(result));
      await take('preview').getByRole('heading', { name: '待确认预览' }).waitFor();
      return result.data;
    };
    const apply = async () => {
      page.once('dialog', dialog => dialog.accept());
      const [response] = await Promise.all([page.waitForResponse(res => res.url().endsWith(routes + '/confirm')), take('confirm').tap()]);
      const result = await response.json(); assert.equal(response.status(), 200, JSON.stringify(result));
      await page.waitForFunction(() => !document.querySelector('[data-research-workflow]').hasAttribute('aria-busy'));
      return result.data;
    };
    await preview(take('publish')); assert.equal((await list()).definitions.length, 0);
    page.once('dialog', dialog => dialog.dismiss()); await take('confirm').click();
    assert.equal((await list()).definitions.length, 0);
    const published = await apply();
    assert.equal((await list()).definitions[0].id, published.definitionId);
    await preview(take('start')); const { runId } = await apply();
    const getRun = async () => (await (await page.request.get(base + routes + '/runs/' + runId + '?market=stocks')).json()).data;
    assert.equal((await getRun()).view.revision, 0);
    const stepButton = name => take('view').locator('li').filter({ has: page.getByText(name, { exact: true }) }).getByRole('button', { name: '预览此步骤' });
    await take('reason').fill('测试手动暂停');
    await preview(take('view').getByRole('button', { name: '预览暂停' }), true); await apply();
    assert.equal((await getRun()).view.state, 'paused');
    await preview(take('view').getByRole('button', { name: '预览恢复' })); await apply();
    assert.equal((await preview(stepButton('筛选命中'))).outcome.status, 'completed'); await apply();
    const file = fs.realpathSync(partition.path);
    assert.ok(path.relative(fs.realpathSync(dir), file).startsWith('lake' + path.sep));
    const bytes = fs.readFileSync(file);
    try {
      fs.writeFileSync(file, Buffer.from('isolated changed test snapshot'));
      assert.equal((await preview(stepButton('快照核验'))).outcome.status, 'failed');
      await apply(); assert.equal((await getRun()).view.state, 'blocked');
    } finally { fs.writeFileSync(file, bytes); }
    for (const step of ['快照核验', '回测结果', '压力结果']) {
      assert.equal((await preview(stepButton(step))).outcome.status, 'completed'); await apply();
    }
    await take('review').selectOption('approve'); await take('reason').fill('已核对行情文件与固定模型引用');
    await preview(stepButton('人工复查')); await apply();
    await preview(stepButton('归档报告')); await apply();
    assert.equal((await getRun()).view.state, 'completed');
    assert.equal((await page.request.get(base + routes + '/runs/' + runId + '?market=options')).status(), 404);
    assert.equal((await page.request.post(base + routes + '/preview', { data: { market, command: {} } })).status(), 403);
    const htmlFile = path.join(dir, 'workflow.html'), jsonFile = path.join(dir, 'workflow.json');
    for (const [format, output] of [['HTML', htmlFile], ['JSON', jsonFile]]) {
      const [download] = await Promise.all([page.waitForEvent('download'), take('view').getByRole('link', { name: '下载 ' + format }).tap()]);
      await download.saveAs(output);
    }
    const { contentHash, ...data } = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
    assert.equal(createHash('sha256').update(JSON.stringify(data)).digest('hex'), contentHash);
    assert.equal(data.evidence.verifiedOnArchive, 4); assert.match(fs.readFileSync(htmlFile, 'utf8'), new RegExp(contentHash));
    assert.equal(data.runHash, (await getRun()).view.headHash);
    for (const width of [375, 390, 1003, 1440]) for (const theme of ['light', 'dark', 'money']) {
      await page.setViewportSize({ width, height: 850 });
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await take('view').getByRole('link', { name: '下载 HTML' }).evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await page.screenshot({ path: path.join(dir, 'workflow-' + theme + '-' + width + '.png') });
    }
    const offline = await browser.newContext({ offline: true });
    const reader = await offline.newPage(); await reader.goto(pathToFileURL(htmlFile).href);
    assert.match(await reader.locator('body').innerText(), /流程 <离线复查>/);
    assert.equal(await reader.locator('script,[src],link').count(), 0);
    await reader.pdf({ path: path.join(dir, 'workflow.pdf'), format: 'A4', printBackground: true });
    await offline.close();
    await page.evaluate(() => { setMarketScope('crypto'); openWorkspace('research-lab'); });
    await page.waitForFunction(() => document.querySelector('#market-workspace-shell')?.dataset.marketScope === 'crypto');
    await panel.waitFor({ state: 'visible' });
    assert.equal(await take('view').innerText(), '');
    assert.deepEqual(await ledger(), before); assert.deepEqual(errors, []);
    const guest = await browser.newContext();
    const guestPage = await guest.newPage(); await guestPage.goto(base + '/login');
    await Promise.all([guestPage.waitForURL(url => url.pathname === '/'), guestPage.click('#guestBtn')]);
    assert.equal((await guest.request.get(base + routes + '?market=stocks')).status(), 403);
    assert.equal((await guest.request.get(base + routes + '/runs/' + runId + '/reports/report?market=stocks&format=html')).status(), 403);
    console.log(JSON.stringify({ ok: true, isolated: true, archived: contentHash, pauseResume: true, confirmedRetry: true, mobile: true, fourWidthsThreeThemes: true, offlinePrint: true, ledgerUnchanged: true, dir }));
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(dir, 'failure.png') }).catch(() => {});
    console.error('Isolated artifacts:', dir); throw error;
  } finally { await browser?.close(); server?.kill(); }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
