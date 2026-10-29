const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { createShortcuts, shortcutsForSession, applyHome, observeShortcuts } = require('../src/web/public/workspace-history');

const allowed = entry => ['stocks', 'crypto'].includes(entry.market) && ['events', 'paper', 'stock-quotes', 'crypto-quotes'].includes(entry.workspace);
const entry = (market, workspace, extra = {}) => ({ market, workspace, ...extra });

test('shortcuts retain bounded, deduplicated workspace identities without instrument or arbitrary fields', () => {
  const dom = new JSDOM('', { url: 'https://test.invalid/' });
  const api = createShortcuts(dom.window.localStorage, allowed);
  api.visit(entry('stocks', 'events', { instrument: 'private-id', secret: 'ignore' }));
  api.visit(entry('crypto', 'crypto-quotes'));
  api.visit(entry('stocks', 'events'));
  api.toggleFavorite(entry('stocks', 'events', { instrument: 'other' }));
  api.setHome(entry('crypto', 'crypto-quotes', { instrument: 'other' }));
  const state = api.get();
  assert.deepEqual(state.recent, [entry('stocks', 'events'), entry('crypto', 'crypto-quotes')]);
  assert.deepEqual(state.favorites, [entry('stocks', 'events')]);
  assert.deepEqual(state.home, entry('crypto', 'crypto-quotes'));
  assert.doesNotMatch(dom.window.localStorage.getItem('mm-workspace-shortcuts-v1'), /instrument|private-id|secret/);
  api.toggleFavorite(entry('stocks', 'events'));
  assert.deepEqual(api.get().favorites, []);
  assert.throws(() => api.setHome(entry('stocks', 'unknown')), /不可用/);
  dom.window.close();
});

test('malformed, duplicated and unauthorized stored entries cannot appear as shortcuts', () => {
  const dom = new JSDOM('', { url: 'https://test.invalid/' });
  const storage = dom.window.localStorage;
  storage.setItem('mm-workspace-shortcuts-v1', JSON.stringify({ version: 1, favorites: [entry('stocks', 'paper'), entry('stocks', 'events'), entry('stocks', 'events'), entry('invalid', 'events')], recent: 'invalid', home: entry('stocks', 'paper') }));
  const guestAllowed = row => allowed(row) && row.workspace !== 'paper';
  const api = createShortcuts(storage, guestAllowed);
  assert.deepEqual(api.get(), { favorites: [entry('stocks', 'events')], recent: [], home: null });
  storage.setItem('mm-workspace-shortcuts-v1', '{invalid');
  assert.deepEqual(api.get(), { favorites: [], recent: [], home: null });
  dom.window.close();
});

test('shortcut limits are enforced and repeated context notifications do not rewrite storage', () => {
  const values = new Map(); let writes = 0;
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { writes++; values.set(key, value); } };
  const api = createShortcuts(storage, () => true);
  for (const name of ['a','b','c','d','e','f','g','h']) api.toggleFavorite(entry('stocks', name));
  assert.throws(() => api.toggleFavorite(entry('stocks', 'i')), /收藏已满/);
  for (const name of ['a','b','c','d','e','f','g','h','i']) api.visit(entry('stocks', name));
  assert.equal(api.get().recent.length, 8);
  const before = writes; api.visit(entry('stocks', 'i'));
  assert.equal(writes, before);
});

test('temporarily unavailable shortcuts stay stored while another workspace is visited', () => {
  const dom = new JSDOM('', { url: 'https://test.invalid/' });
  let stockVisible = true;
  const api = createShortcuts(dom.window.localStorage, row => allowed(row) && (stockVisible || row.market !== 'stocks'));
  api.toggleFavorite(entry('stocks', 'events')); api.setHome(entry('stocks', 'events'));
  stockVisible = false;
  assert.equal(api.get().home, null); assert.deepEqual(api.get().favorites, []);
  api.visit(entry('crypto', 'crypto-quotes'));
  stockVisible = true;
  assert.deepEqual(api.get().home, entry('stocks', 'events'));
  assert.deepEqual(api.get().favorites, [entry('stocks', 'events')]);
  dom.window.close();
});

test('admin and guest shortcuts use separate stores and logged-out sessions read neither', () => {
  const dom = new JSDOM('', { url: 'https://test.invalid/' });
  const w = dom.window;
  w.mm_isLoggedIn = true; w.mm_isGuest = false;
  shortcutsForSession(w, allowed).setHome(entry('stocks', 'paper'));
  w.mm_isGuest = true;
  assert.equal(shortcutsForSession(w, row => allowed(row) && row.workspace !== 'paper').get().home, null);
  shortcutsForSession(w, allowed).setHome(entry('crypto', 'crypto-quotes'));
  w.mm_isGuest = false;
  assert.deepEqual(shortcutsForSession(w, allowed).get().home, entry('stocks', 'paper'));
  w.mm_isLoggedIn = false;
  assert.equal(shortcutsForSession(w, allowed), null);
  dom.window.close();
});

test('a selected home restores only when no explicit URL context exists', () => {
  for (const query of ['?market=stocks', '?workspace=events', '?instrument=stock:us:AAPL', '?sharedWorkspace=abc', '?timeframe=1d']) {
    const dom = new JSDOM('', { url: `https://test.invalid/${query}#chart` });
    const api = createShortcuts(dom.window.localStorage, allowed);
    api.setHome(entry('crypto', 'crypto-quotes'));
    assert.equal(applyHome(dom.window, api), false);
    assert.equal(dom.window.location.search, query);
    dom.window.close();
  }
  const dom = new JSDOM('', { url: 'https://test.invalid/?view=compact#chart' });
  const w = dom.window, api = createShortcuts(w.localStorage, allowed);
  w.history.replaceState({ marker: 7 }, '', w.location.href);
  api.setHome(entry('crypto', 'crypto-quotes'));
  assert.equal(applyHome(w, api), true);
  assert.equal(w.location.search, '?view=compact&market=crypto&workspace=crypto-quotes');
  assert.equal(w.location.hash, '#chart');
  assert.equal(w.history.state.marker, 7);
  dom.window.close();
});

test('recent visits coalesce intermediate context changes and stop recording after disposal', async () => {
  const dom = new JSDOM('', { url: 'https://test.invalid/' });
  const w = dom.window, api = createShortcuts(w.localStorage, allowed);
  let current = entry('stocks', 'stock-quotes');
  const dispose = observeShortcuts(w, () => api, () => current);
  current = entry('crypto', 'crypto-quotes'); w.dispatchEvent(new w.Event('mm-workspace-context'));
  current = entry('crypto', 'events'); w.dispatchEvent(new w.Event('mm-workspace-context'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(api.get().recent, [entry('crypto', 'events')]);
  dispose(); current = entry('stocks', 'events'); w.dispatchEvent(new w.Event('mm-workspace-context'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(api.get().recent, [entry('crypto', 'events')]);
  w.close();
});
