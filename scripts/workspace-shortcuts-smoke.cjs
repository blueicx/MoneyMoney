const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-workspace-shortcuts-'));
const base = 'http://127.0.0.1:3196';
const child = spawn(process.execPath, ['--require', path.join(root, 'tests/helpers/offline-drill-guard.cjs'), path.join(root, 'dist/web/server.js')], {
  cwd: dir, stdio: 'ignore', env: { ...process.env, MONEYMONEY_DATA_DIR: dir, APP_HOST: '127.0.0.1', APP_PORT: '3196',
    MONEYMONEY_LOGIN_USER: 'shortcuts-owner', MONEYMONEY_LOGIN_PASS: 'isolated-shortcuts-password', MONEYMONEY_JWT_SECRET: 'isolated-shortcuts-jwt-secret-123456',
    TELEGRAM_NETWORK_ENABLED: 'false', TELEGRAM_POLLING_ENABLED: 'false', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', TELEGRAM_ALLOWED_CHAT_IDS: '', TELEGRAM_ADMIN_CHAT_IDS: '',
    OPENROUTER_API_KEY: '', GROQ_API_KEY: '', WECOM_WEBHOOK_URL: '', BARK_DEVICE_KEY: '', MONEYMONEY_DISCORD_WEBHOOK_URL: '', MONEYMONEY_LARK_WEBHOOK_URL: '', MONEYMONEY_JSON_WEBHOOK_URL: '',
    AI_PAPER_TRADING_ENABLED: 'false', MONEYMONEY_DISABLE_HISTORY_CAPTURE: 'true', MONEYMONEY_DISABLE_GURU_REFRESH: 'true', PRIVATE_KEY: '', API_KEY: '' },
});

async function ready() {
  for (let i=0;i<80;i++) { try { if ((await fetch(base+'/api/health/live')).ok) return; } catch {} await new Promise(resolve=>setTimeout(resolve,250)); }
  throw Error('isolated server did not start');
}
async function dashboard(page) {
  await page.waitForFunction(() => window.mm_isLoggedIn === true && window.mm_dashboardCoreReady === true);
  await page.waitForFunction(() => !!document.querySelector('[data-workspace-shortcuts]'));
}
async function openPalette(page) {
  if (!(await page.locator('#global-search-overlay').isVisible())) await page.keyboard.press('Control+k');
  await page.locator('[data-workspace-shortcuts]').waitFor({ state: 'visible' });
}
async function main() {
  let browser;
  try {
    await ready(); browser = await chromium.launch({ headless: true, channel: process.env.MONEYMONEY_SMOKE_BROWSER || 'chrome' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', hasTouch: true });
    await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    const page = await context.newPage(), errors = [], modelRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/\/api\/(?:ai\/(?:test|analysis)|ai-runners\/.*(?:tick|execute))/.test(request.url())) modelRequests.push(request.url()); });
    await page.goto(base+'/login'); await page.fill('#username','shortcuts-owner'); await page.fill('#password','isolated-shortcuts-password');
    await Promise.all([page.waitForURL(url => url.pathname === '/'),page.click('#submitBtn')]); await dashboard(page);
    await page.evaluate(() => { setMarketScope('stocks', {openTab:false}); window.openWorkspace('events'); });
    await openPalette(page);
    const panel = page.locator('[data-workspace-shortcuts]');
    await panel.locator('[data-shortcut-favorite]').click(); await panel.locator('[data-shortcut-home]').click();
    assert.equal(await panel.locator('[data-shortcut-favorite]').getAttribute('aria-pressed'),'true');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('mm-workspace-shortcuts-v1')));
    assert.deepEqual(stored.home,{market:'stocks',workspace:'events'}); assert.doesNotMatch(JSON.stringify(stored),/instrument/);
    await page.keyboard.press('Escape'); await page.evaluate(() => { setMarketScope('crypto', {openTab:false}); window.openWorkspace('crypto-quotes'); });
    await openPalette(page); await panel.locator('[data-shortcut-favorites] [data-shortcut-open]').click();
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-workspace'),'events');
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-market-scope'),'stocks');
    await page.goto(base+'/'); await dashboard(page);
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-workspace'),'events');
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-market-scope'),'stocks');
    await page.goto(base+'/?market=crypto&workspace=crypto-quotes'); await dashboard(page);
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-market-scope'),'crypto');
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-workspace'),'crypto-quotes');
    await page.setViewportSize({width:390,height:900}); await openPalette(page);
    await page.locator('#global-search-input').fill('市场');
    await page.waitForFunction(() => !!document.querySelector('#global-search-results .global-search-item'));
    const searchGeometry = await page.evaluate(() => {
      const panel=document.querySelector('.global-search-panel').getBoundingClientRect(), item=document.querySelector('#global-search-results .global-search-item').getBoundingClientRect();
      return {panelTop:panel.top,panelBottom:panel.bottom,itemTop:item.top,itemBottom:item.bottom};
    });
    assert.ok(searchGeometry.itemTop>=searchGeometry.panelTop && searchGeometry.itemBottom<=searchGeometry.panelBottom, `typed search result must be visible: ${JSON.stringify(searchGeometry)}`);
    await page.locator('#global-search-input').fill('');
    assert.equal(await panel.isVisible(),true,'clearing search restores shortcuts');
    await panel.locator('[data-shortcut-favorite]').click();
    assert.equal(await panel.locator('[data-shortcut-favorite]').getAttribute('aria-pressed'),'true');
    const touchTarget = await panel.locator('[data-shortcut-favorite]').boundingBox();
    assert.ok(touchTarget.height >= 44,'mobile shortcuts must provide a touch-sized target');
    await page.touchscreen.tap(touchTarget.x+touchTarget.width/2,touchTarget.y+touchTarget.height/2);
    assert.equal(await panel.locator('[data-shortcut-favorite]').getAttribute('aria-pressed'),'false');
    await page.touchscreen.tap(touchTarget.x+touchTarget.width/2,touchTarget.y+touchTarget.height/2);
    assert.equal(await panel.locator('[data-shortcut-favorite]').getAttribute('aria-pressed'),'true');
    for (const theme of ['light','dark','money']) {
      await page.evaluate(theme => theme === 'light' ? document.documentElement.removeAttribute('data-theme') : document.documentElement.setAttribute('data-theme',theme),theme);
      await page.waitForTimeout(300);
      const themeColors = await panel.locator('[data-shortcut-favorite]').evaluate(button => {
        const probe=document.createElement('span');probe.style.color='var(--purple)';document.body.append(probe);
        const colors={button:getComputedStyle(button).color,accent:getComputedStyle(probe).color,pressed:button.getAttribute('aria-pressed'),label:button.textContent,current:window.mmWorkspaceShortcuts.current()};probe.remove();return colors;
      });
      assert.equal(themeColors.button,themeColors.accent,`${theme} selected control must use the theme accent: ${JSON.stringify(themeColors)}`);
      for (const width of [375,390,1003,1440]) {
        await page.setViewportSize({width,height:900}); await openPalette(page);
        assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2),`${theme}/${width} shortcuts overflow`);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${theme}/${width} document overflow`);
        if (width===390 || width===1440) await page.screenshot({path:path.join(dir,`shortcuts-${theme}-${width}.png`)});
      }
    }
    await page.keyboard.press('Escape'); await page.evaluate(() => setMarketScope('watchlist'));
    await openPalette(page); await panel.locator('[data-shortcut-favorite]').click(); await panel.locator('[data-shortcut-home]').click();
    assert.deepEqual((await page.evaluate(() => window.mmWorkspaceShortcuts.state())).home,{market:'watchlist',workspace:'watchlist'});
    await page.keyboard.press('Escape'); await page.evaluate(() => setMarketScope('stocks'));
    await openPalette(page); await panel.locator('[data-shortcut-favorites] [data-shortcut-open]').last().click();
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-market-scope'),'watchlist');
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-workspace'),'watchlist');
    await page.goto(base+'/'); await dashboard(page);
    assert.equal(await page.locator('#market-workspace-shell').getAttribute('data-market-scope'),'watchlist');
    const storageKey='mm-local-usage-v1', usage=page.locator('#local-usage');
    await page.waitForFunction(()=>!!window.mmLocalUsage);
    await page.evaluate(()=>showTab('settings'));await usage.locator('summary').click();
    const enabled=usage.getByLabel('记录本机使用统计');
    assert.equal(await enabled.isChecked(),false);
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),storageKey),null);
    await page.setViewportSize({width:390,height:900}); await enabled.tap(); assert.equal(await enabled.isChecked(),true);
    await page.evaluate(()=>{setMarketScope('stocks',{openTab:false});openWorkspace('events');});
    await page.waitForFunction(()=>window.mmLocalUsage.snapshot().opens.events?.count>0&&window.mmLocalUsage.snapshot().loads.events?.count>0);
    await page.evaluate(()=>{window.dispatchEvent(new ErrorEvent('error',{message:'isolated private diagnostics sample'}));});
    await page.waitForFunction(()=>window.mmLocalUsage.snapshot().errors.client?.count===1);
    assert.doesNotMatch(await page.evaluate(key=>localStorage.getItem(key),storageKey),/private diagnostics sample|stock:us:|\/api\//);
    await page.reload(); await dashboard(page); await page.waitForFunction(()=>!!window.mmLocalUsage);
    assert.equal(await page.evaluate(()=>window.mmLocalUsage.snapshot().enabled),true);
    await page.evaluate(()=>showTab('settings'));await usage.locator('summary').click();
    await usage.getByText('页面脚本：错误 1 次',{exact:true}).waitFor();
    assert.equal(await enabled.isChecked(),true);
    for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
      await page.setViewportSize({width,height:900});
      await page.evaluate(t=>t==='light'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',t),theme);
      assert.ok(await usage.evaluate(el=>el.scrollWidth<=el.clientWidth+2),theme+' '+width);
      if(theme==='money'&&width===390)await usage.screenshot({path:path.join(dir,'local-usage-money-390.png')});
    }
    await enabled.uncheck();
    await usage.getByRole('status').getByText('已停止记录。',{exact:true}).waitFor();
    page.once('dialog', dialog => dialog.dismiss());await usage.getByRole('button',{name:'清空本机汇总'}).click();
    await usage.getByText('页面脚本：错误 1 次',{exact:true}).waitFor();
    page.once('dialog', dialog => dialog.accept());await usage.getByRole('button',{name:'清空本机汇总'}).click();
    await usage.getByText('还没有本机统计。',{exact:true}).waitFor();
    const beforeGuestUsage=await page.evaluate(key=>localStorage.getItem(key),storageKey);
    page.once('dialog', dialog => dialog.accept());
    await Promise.all([page.waitForURL(url=>url.pathname==='/login'),page.evaluate(() => window.mmLogout())]);
    await Promise.all([page.waitForURL(url=>url.pathname==='/'),page.click('#guestBtn')]); await dashboard(page);
    assert.equal(await page.evaluate(() => window.mm_isGuest),true);
    assert.equal(await usage.isVisible(),false);
    assert.equal(await page.evaluate(()=>!!window.mmLocalUsage),false);
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),storageKey),beforeGuestUsage);
    assert.equal(await page.evaluate(() => window.mmWorkspaceShortcuts.state().home),null);
    assert.equal(await page.evaluate(() => window.mmWorkspaceShortcuts.open({market:'stocks',workspace:'paper'})),false);
    await openPalette(page); assert.doesNotMatch(await panel.innerText(),/模拟盘与 AI 跑单/);
    await page.evaluate(() => sessionStorage.setItem('mm-workspace-shortcuts-v1',JSON.stringify({version:1,favorites:[{market:'stocks',workspace:'paper'}],recent:[],home:{market:'stocks',workspace:'paper'}})));
    await page.goto(base+'/'); await dashboard(page);
    assert.notEqual(await page.locator('#market-workspace-shell').getAttribute('data-workspace'),'paper');
    assert.equal(await page.evaluate(() => window.mmWorkspaceShortcuts.state().home),null);
    assert.deepEqual(modelRequests,[]); assert.deepEqual(errors,[]);
    console.log(JSON.stringify({success:true,offline:true,adminGuestIsolation:true,explicitUrlPriority:true,homeAndFavorites:true,localUsage:true,threeThemes:true,widths:[375,390,1003,1440],modelRequests:0,artifacts:dir}));
  } finally { await browser?.close(); if (child.exitCode==null) { child.kill(); await new Promise(resolve=>child.once('exit',resolve)); } }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
