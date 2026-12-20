const test = require('node:test');
const assert = require('node:assert/strict');
const { readStockEventSources } = require('../dist/features/stock-event-deadline');

test('a slow disclosure cannot block available news or mutate the result later', async () => {
  let finish, signal;
  const result = await readStockEventSources({
    timeline: async () => ['news'],
    form4: s => { signal = s; return new Promise(resolve => { finish = resolve; }); },
    form13f: async () => ['holders'],
  }, 25);
  assert.equal(signal.aborted, true);
  assert.deepEqual(result.timeline.value, ['news']);
  assert.deepEqual(result.form13f.value, ['holders']);
  finish(['late']);
  await Promise.resolve();
  assert.equal(result.form4.status, 'rejected');
  assert.match(result.form4.reason.message, /Form 4.*超时/);
});

test('a stalled base timeline preserves disclosures and individual failures', async () => {
  const result = await readStockEventSources({
    timeline: () => new Promise(() => {}),
    form4: async () => ['filing'],
    form13f: () => { throw Error('unavailable'); },
  }, 25);
  assert.match(result.timeline.reason.message, /超时/);
  assert.deepEqual(result.form4.value, ['filing']);
  assert.equal(result.form13f.reason.message, 'unavailable');
});

test('aborted Form 4 batches stop before fallback URLs and do not populate the result cache', async t => {
  const sec = require('../dist/features/sec-edgar-client');
  const { getInsiderRadar } = require('../dist/features/insider-transactions');
  t.mock.method(sec, 'loadSecTickerDirectory', async () => [{ ticker: 'TEST', cik: '1' }]);
  const controller = new AbortController();
  let submissions = 0, xml = 0;
  t.mock.method(global, 'fetch', async (url, { signal }) => {
    if (url.includes('/submissions/')) {
      submissions++;
      const recent = submissions === 1 ? {
        form: Array(6).fill('4'), filingDate: Array(6).fill(new Date().toISOString().slice(0,10)),
        accessionNumber: Array(6).fill('0000000001-26-000001'), primaryDocument: Array(6).fill('xslF345X05/doc.xml')
      } : {};
      return Response.json({ filings: { recent } });
    }
    xml++;
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      if (xml === 3) controller.abort();
    });
  });
  await assert.rejects(getInsiderRadar('TEST', controller.signal), { name: 'AbortError' });
  assert.equal(xml, 3);
  await getInsiderRadar('TEST');
  assert.equal(submissions, 2);
});
