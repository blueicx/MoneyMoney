const test = require('node:test'), assert = require('node:assert/strict'), express = require('express');
require('ts-node/register/transpile-only');
const { createResearchTemplateRouter } = require('../src/web/research-template-routes');
const { createReportScheduleRouter } = require('../src/web/report-schedule-routes');
const { createAnalysisPreviewRouter } = require('../src/web/analysis-preview-routes');

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try { await run(base); } finally { await new Promise(resolve => server.close(resolve)); }
}

function appWith(routerFactory, mount) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { role: req.headers['x-test-role'] || 'guest', user:'fixture-admin' }; next(); });
  app.use(mount, routerFactory({
    adminOnly: (req, res) => {
      if (req.user?.role === 'admin') return true;
      res.status(403).json({ success: false, reason: 'denied' });
      return false;
    },
    csrfValid: req => req.headers['x-test-csrf'] === 'valid',
    listSignals: (market) => [{ id: 's1', strategyId: 'momentum', market, instrument: 'stock:us:AAA', action: 'BUY', triggeredAt: Date.now() - 1000, evidenceRefs: ['e1'] }],
  }));
  return app;
}

test('template routes list catalog and require admin plus csrf for checklist', async () => {
  const app = appWith(deps => createResearchTemplateRouter(deps), '/api/research/templates');
  await withServer(app, async base => {
    assert.equal((await fetch(base + '/api/research/templates')).status, 403);
    const headers = { 'x-test-role': 'admin' };
    const list = await (await fetch(base + '/api/research/templates?market=stocks', { headers })).json();
    assert.ok(list.data.every(row => row.market === 'stocks'));
    assert.equal((await fetch(base + '/api/research/templates/factor-validation@1', { headers })).status, 200);
    assert.equal((await fetch(base + '/api/research/templates/nope', { headers })).status, 404);
    const noCsrf = await fetch(base + '/api/research/templates/factor-validation/checklist', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ completed: [] }) });
    assert.equal(noCsrf.status, 403);
    const ok = await fetch(base + '/api/research/templates/factor-validation/checklist', { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-test-csrf': 'valid' }, body: JSON.stringify({ completed: ['universe-as-of'] }) });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).status, 'missing');
  });
});

test('report schedule routes require preview, administrator, CSRF, version and idempotency', async () => {
  const calls = [];
  const fakeStore = {
    list: () => [{ id: 'report_schedule_00000000-0000-0000-0000-000000000001' }],
    get: id => ({ id }),
    preview: id => ({ id, due: true, window: '2026-10-28:daily', timezone: 'Asia/Shanghai', wouldWrite: true }),
    runDue: () => ({ generated: [], skipped: [], failed: [] }),
  };
  const management={
    preview:(market, command, actor)=>{ calls.push(['preview',market,command,actor]); return {expectedVersion:0,token:'signed',expiresAt:123}; },
    confirm:(market, command, confirmation, actor)=>{calls.push(['confirm',market,command,confirmation,actor]);return {id:'created',version:1}; },
  };
  const app = appWith(deps => createReportScheduleRouter(fakeStore, {...deps,management}), '/api/report-schedules');
  await withServer(app, async base => {
    assert.equal((await fetch(base + '/api/report-schedules')).status, 403);
    const headers = { 'x-test-role': 'admin', 'content-type': 'application/json' };
    assert.equal((await fetch(base + '/api/report-schedules', { method: 'POST', headers, body: JSON.stringify({ projectId: 'project_00000000-0000-0000-0000-000000000001' }) })).status, 403);
    const secure={...headers,'x-test-csrf':'valid'},route=base+'/api/report-schedules';
    const command={kind:'create',projectId:'project_00000000-0000-0000-0000-000000000001',linkIds:['a','b'],cadence:'daily',timeOfDay:'09:00'};
    const payload={market:'stocks',command};
    const post=(suffix,body,extra={})=>fetch(route+suffix,{method:'POST',headers:{...secure,...extra},body:JSON.stringify(body)});
    assert.equal((await post('',command)).status,428);
    assert.equal(calls.length,0);
    const preview=await post('/preview',payload);
    assert.equal(preview.status,200);assert.equal((await preview.json()).data.token,'signed');
    const confirmation={...payload,expiresAt:123,token:'signed',acknowledge:true};
    assert.equal((await post('/confirm',confirmation)).status,400);
    const created = await post('/confirm',confirmation,{'If-Match':'"0"','Idempotency-Key':'request-id-0000001'});
    assert.equal(created.status, 201);
    assert.deepEqual(calls,[['preview','stocks',command,'fixture-admin'],
      ['confirm','stocks',command,{expectedVersion:0,requestId:'request-id-0000001',expiresAt:123,token:'signed',acknowledge:true},'fixture-admin']]);
    assert.equal((await post('/run-due',{})).status,200);
    for(const method of ['PATCH','DELETE'])assert.equal((await fetch(route+'/x',{method,headers:secure,body:'{}'})).status,428);
    assert.equal((await fetch(route,{headers})).status,200);
  });
});

test('signal board route reads saved signals only', async () => {
  const app = appWith(deps => createAnalysisPreviewRouter(deps), '/api/analysis');
  await withServer(app, async base => {
    assert.equal((await fetch(base + '/api/analysis/signals?market=stocks')).status, 403);
    const response = await fetch(base + '/api/analysis/signals?market=stocks&instrument=stock:us:AAA', { headers: { 'x-test-role': 'admin' } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.rows.length, 1);
    assert.equal(body.rows[0].longs, 1);
    assert.equal((await fetch(base + '/api/analysis/signals?market=bonds', { headers: { 'x-test-role': 'admin' } })).status, 400);
  });
});
