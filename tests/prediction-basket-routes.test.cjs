const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const express = require('express');
const { createPredictionBasketRouter } = require('../src/web/prediction-basket-routes');

test('basket preview requires administrator and CSRF and never accepts computed results', async () => {
  const app = express(); app.use(express.json());
  let calls = 0;
  app.use('/basket', createPredictionBasketRouter({ adminOnly: (req, res) => { if (req.get('x-role') !== 'admin') { res.sendStatus(403); return false; } return true; }, csrfValid: req => req.get('x-csrf') === 'valid', inputs: () => ({quotes:[],relationships:[]}), preview: body => { calls++; if (Object.hasOwn(body, 'result')) throw Error('输入字段无效'); return { executionEnabled: false }; } }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/basket/preview`;
  try {
    const send = (headers, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    assert.equal((await send({})).status, 403);
    assert.equal((await send({ 'x-role': 'admin' })).status, 403);
    assert.equal((await send({ 'x-role': 'admin', 'x-csrf': 'valid' }, { result: 99 })).status, 400);
    const ok = await send({ 'x-role': 'admin', 'x-csrf': 'valid' }); assert.equal(ok.status, 200); assert.equal((await ok.json()).data.executionEnabled, false);
    assert.equal((await fetch(url.replace('/preview','/inputs'))).status,403);
    const inputs=await fetch(url.replace('/preview','/inputs'),{headers:{'x-role':'admin'}});assert.equal(inputs.status,200);assert.deepEqual((await inputs.json()).data,{quotes:[],relationships:[]});
    assert.equal(calls, 2);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
