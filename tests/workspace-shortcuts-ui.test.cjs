const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

function setup() {
  const dom = new JSDOM('<div id="global-search-overlay"><div class="global-search-panel"><input id="global-search-input"><div id="global-search-results"></div></div></div>', { url: 'https://test.invalid/', runScripts: 'outside-only' });
  const w = dom.window;
  let favorites = [], home = null, current = { market: 'stocks', workspace: 'events' }, opened = [];
  w.mm_isLoggedIn = true; w.mm_isGuest = false;
  w.mmWorkspaceShortcuts = {
    current: () => current,
    state: () => ({ favorites, recent: [{ market: 'crypto', workspace: 'crypto-quotes' }], home }),
    label: row => row.market === 'stocks' ? '股票 · 市场事件' : '虚拟币 · 行情与K线',
    toggleFavorite: row => { favorites = favorites.length ? [] : [row]; },
    setHome: row => { home = row; }, clearHome: () => { home = null; },
    open: row => { opened.push(row); return true; },
  };
  w.closeGlobalSearch = () => {};
  w.eval(fs.readFileSync('src/web/public/experience-enhancements.js', 'utf8'));
  w.MoneyMoneyExperience.installCommandPaletteActions();
  w.MoneyMoneyExperience.installWorkspaceShortcuts();
  return { dom, w, opened, setCurrent: row => { current = row; } };
}

test('workspace shortcut controls save the current workspace, reopen it and clear home', () => {
  const { dom, w, opened } = setup(), panel = w.document.querySelector('[data-workspace-shortcuts]');
  assert.ok(panel);
  panel.querySelector('[data-shortcut-favorite]').click();
  assert.match(panel.textContent, /股票 · 市场事件/);
  assert.equal(panel.querySelector('[data-shortcut-favorite]').getAttribute('aria-pressed'), 'true');
  panel.querySelector('[data-shortcut-home]').click();
  assert.equal(panel.querySelector('[data-shortcut-home]').getAttribute('aria-pressed'), 'true');
  panel.querySelector('[data-shortcut-open]').click();
  assert.equal(opened[0].market, 'stocks'); assert.equal(opened[0].workspace, 'events');
  panel.querySelector('[data-shortcut-home]').click();
  assert.equal(panel.querySelector('[data-shortcut-home]').getAttribute('aria-pressed'), 'false');
  dom.window.close();
});

test('typing a search hides shortcut actions and clearing it restores them', () => {
  const { dom, w } = setup(), input = w.document.getElementById('global-search-input'), actions = w.document.getElementById('mm-command-actions');
  input.value = '市场'; input.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(actions.hidden, true);
  input.value = ''; input.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(actions.hidden, false);
  dom.window.close();
});

test('shortcut UI hides immediately on logout and announces storage errors', async () => {
  const { dom, w } = setup(), panel = w.document.querySelector('[data-workspace-shortcuts]');
  w.mmWorkspaceShortcuts.toggleFavorite = () => { throw Error('本机存储不可用'); };
  panel.querySelector('[data-shortcut-favorite]').click();
  assert.match(panel.querySelector('[role="status"]').textContent, /本机存储不可用/);
  w.mm_isLoggedIn = false; w.dispatchEvent(new w.Event('mm-auth-context-change'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.hidden, true);
  dom.window.close();
});
