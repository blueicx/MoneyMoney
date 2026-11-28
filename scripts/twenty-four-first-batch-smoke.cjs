const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-first-batch-browser-'));
let port, base;
process.env.MONEYMONEY_DATA_DIR = dataDir;
process.env.NETWORK = 'mainnet';

async function waitForServer() {
  for (let index = 0; index < 100; index += 1) {
    try {
      if ((await fetch(base + '/api/health/live')).ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('isolated first-batch server did not become healthy');
}

async function main() {
  let browser;
  let child;
  try {
    const probe=net.createServer();await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve);});port=probe.address().port;await new Promise(resolve=>probe.close(resolve));base=`http://127.0.0.1:${port}`;
    const { stateStore } = require('../dist/storage/sqlite-state');
    const { decisionIntelligenceStore } = require('../dist/features/decision-intelligence-store');
    const { createEvidenceSnapshot } = require('../dist/features/decision-intelligence');
    const events = [
      createEvidenceSnapshot({ id:'browser-sequence-a', market:'stocks', instrument:'stock:us:AAPL', workspace:'event-intelligence', dataStatus:'historical', source:{id:'isolated-fixture',name:'Isolated browser evidence'}, observedAt:'2026-10-28T01:00:00.000Z', fetchedAt:'2026-10-28T01:00:10.000Z', fields:{stage:'A',magnitude:1} }),
      createEvidenceSnapshot({ id:'browser-sequence-b', market:'stocks', instrument:'stock:us:AAPL', workspace:'event-intelligence', dataStatus:'historical', source:{id:'isolated-fixture',name:'Isolated browser evidence'}, observedAt:'2026-10-28T01:10:00.000Z', fetchedAt:'2026-10-28T01:10:10.000Z', fields:{stage:'B',magnitude:2} }),
    ];
    for (const event of events) decisionIntelligenceStore.saveEvidence(event);
    const statementTime='2026-01-02T00:00:00.000Z';
    for(const [id,fields] of [['browser-model-income',{revenue:1000}],['browser-model-balance',{cash:1000,receivables:200,inventory:300,payables:300,ppe:500,debt:700,equity:1000}]])decisionIntelligenceStore.saveEvidence(createEvidenceSnapshot({id,market:'stocks',instrument:'stock:us:AAPL',workspace:'three-statement',dataStatus:'historical',source:{id:'isolated-fixture',name:'Isolated statement fixture'},observedAt:statementTime,fetchedAt:statementTime,fields}));
    stateStore.close();

    const env = {
      ...process.env,
      NETWORK:'mainnet',
      MONEYMONEY_DATA_DIR:dataDir,
      APP_HOST:'127.0.0.1',
      APP_PORT:String(port),
      MONEYMONEY_LOGIN_USER:'first-batch-owner',
      MONEYMONEY_LOGIN_PASS:'first-batch-isolated-password',
      MONEYMONEY_JWT_SECRET:'first-batch-isolated-secret-0123456789',
      AI_PAPER_TRADING_ENABLED:'false',
      TELEGRAM_NETWORK_ENABLED:'false',
      TELEGRAM_POLLING_ENABLED:'false',
      MONEYMONEY_DISABLE_GURU_REFRESH:'true',
      MONEYMONEY_KLINE_STREAM_ENABLED:'false',
    };
    for (const key of Object.keys(env)) if (/TOKEN|API_KEY|WEBHOOK|PRIVATE_KEY|BARK_DEVICE_KEY|TELEGRAM_CHAT|TELEGRAM_ALLOWED|TELEGRAM_ADMIN/.test(key)) env[key] = '';
    child = spawn(process.execPath,['--require',path.join(root,'tests/helpers/offline-drill-guard.cjs'),path.join(root,'dist/web/server.js')],{cwd:dataDir,env,stdio:'ignore'});
    await waitForServer();

    browser = await chromium.launch({channel:process.env.MONEYMONEY_SMOKE_BROWSER || 'chrome',headless:true});
    const context = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base + '/login');
    await page.fill('#username',env.MONEYMONEY_LOGIN_USER);
    await page.fill('#password',env.MONEYMONEY_LOGIN_PASS);
    await Promise.all([page.waitForURL(url=>url.pathname==='/'),page.click('#submitBtn')]);
    await page.waitForFunction(()=>window.mm_dashboardCoreReady&&typeof openWorkspace==='function');

    const screenerResponsePromise = page.waitForResponse(response=>response.url().includes('/api/screener?scope=stocks'));
    await page.evaluate(()=>{
      setMarketScope('stocks');
      openWorkspace('screener');
    });
    const screenerResponse = await screenerResponsePromise;
    assert.equal(screenerResponse.status(),200);
    await page.evaluate(()=>{
      setWorkspaceInstrument('stock:us:AAPL');
    });
    await page.waitForFunction(()=>{
      const shell = document.getElementById('market-workspace-shell');
      return shell?.dataset.marketScope === 'stocks'
        && shell?.dataset.workspace === 'screener'
        && shell?.dataset.instrument === 'stock:us:AAPL';
    });
    await page.waitForTimeout(750);
    await page.waitForFunction(()=>{
      const shell = document.getElementById('market-workspace-shell');
      const panel = document.getElementById('time-series-conditions');
      return shell?.dataset.marketScope === 'stocks'
        && shell?.dataset.workspace === 'screener'
        && shell?.dataset.instrument === 'stock:us:AAPL'
        && panel && !panel.hidden;
    });
    const sequence = page.locator('#time-series-conditions');
    await sequence.waitFor({state:'visible'});
    await sequence.locator('details').first().evaluate(element => { element.open = true; });
    await sequence.locator('[data-sequence-evidence]').fill(events.map(row=>row.id).join('\n'));
    const formValidity = await sequence.locator('[data-sequence-form]').evaluate(form=>({valid:form.reportValidity(),invalid:[...form.elements].filter(element=>!element.checkValidity()).map(element=>({name:element.getAttribute('data-sequence-evidence')!==null?'evidence':element.getAttribute('data-sequence-asof')!==null?'asof':element.outerHTML.slice(0,120),message:element.validationMessage}))}));
    assert.equal(formValidity.valid,true,JSON.stringify(formValidity));
    const previewResponsePromise = page.waitForResponse(response=>response.url().endsWith('/api/research/time-series-conditions/rules/preview'));
    await sequence.locator('[data-sequence-preview]').click();
    const previewResponse = await previewResponsePromise;
    const previewBody = await previewResponse.json();
    assert.equal(previewResponse.status(),201,JSON.stringify(previewBody));
    assert.equal(previewBody.data.status,'preview');
    page.once('dialog',dialog=>dialog.accept());
    const confirmResponsePromise = page.waitForResponse(response=>response.url().includes('/api/research/time-series-conditions/rules/')&&response.url().endsWith('/confirm'));
    await sequence.locator('[data-sequence-confirm]').click();
    const confirmResponse = await confirmResponsePromise;
    assert.equal(confirmResponse.status(),200);
    const runResponsePromise = page.waitForResponse(response=>response.url().includes('/api/research/time-series-conditions/rules/')&&response.url().endsWith('/run'));
    await sequence.locator('[data-sequence-run]').click();
    const runResponse = await runResponsePromise;
    const runBody = await runResponse.json();
    assert.equal(runResponse.status(),201,JSON.stringify(runBody));
    assert.equal(runBody.data.hits.length,1);
    await sequence.locator('[data-sequence-result]').filter({hasText:'命中 1'}).waitFor();

    const project = await page.evaluate(async()=>{
      const csrf = document.cookie.split(';').map(part=>part.trim()).find(part=>part.startsWith('mm_csrf='));
      const response = await fetch('/api/research/projects',{method:'POST',credentials:'include',headers:{'content-type':'application/json',...(csrf?{'x-csrf-token':decodeURIComponent(csrf.slice(8))}:{})},body:JSON.stringify({market:'stocks',title:'Browser condition study',question:'Can the saved sequence be reproduced?',hypothesis:'The ordered evidence window remains stable',counterEvidence:'No exclusion evidence appears in the saved window',acceptance:'The project keeps a fixed condition-hit reference'})});
      const body = await response.json();
      if (!response.ok) throw new Error(body.reason || 'project creation failed');
      return body.data;
    });
    await sequence.locator('[data-sequence-project-id]').fill(project.id);
    await sequence.locator('[data-sequence-project-version]').fill(String(project.version));
    page.once('dialog',dialog=>dialog.accept());
    const linkResponsePromise = page.waitForResponse(response=>response.url().includes('/hits/')&&response.url().endsWith('/link'));
    await sequence.locator('[data-sequence-link]').first().click();
    const linkResponse = await linkResponsePromise;
    assert.equal(linkResponse.status(),200);
    const linkedProject = await page.evaluate(async id=>{
      const response = await fetch('/api/research/projects/'+encodeURIComponent(id)+'?market=stocks',{credentials:'include'});
      return response.json();
    },project.id);
    assert.equal(linkedProject.data.links.length,1);
    assert.equal(linkedProject.data.links[0].kind,'condition-hit');

    await page.evaluate(()=>openWorkspace('research-lab'));
    await page.locator('#research-statistics-audit').waitFor({state:'visible'});
    assert.match(await page.locator('#research-statistics-audit').innerText(),/研究统计审计台/);

    await page.evaluate(()=>openWorkspace('fundamentals'));
    await page.locator('#financial-text-research').waitFor({state:'visible'});
    await page.locator('#company-industry-graph').waitFor({state:'visible'});
    await page.locator('#three-statement-model').waitFor({state:'visible'});
    assert.match(await page.locator('#financial-text-research').innerText(),/SEC 财报版本/);
    assert.match(await page.locator('#company-industry-graph').innerText(),/公司与产业关系图谱/);
    assert.match(await page.locator('#three-statement-model').innerText(),/三表联动/);

    const model=page.locator('#three-statement-model'),assumptions={forecastYears:2,segments:[{id:'devices',label:'Devices',initialRevenuePct:60,growthPct:[10,8]},{id:'services',label:'Services',initialRevenuePct:40,growthPct:[12,15]}],cogsPctRevenue:[55,54],operatingExpensePctRevenue:[30,30],depreciationPctRevenue:[5,5],capexPctRevenue:[6,6],workingCapitalPctRevenue:25,receivablePctRevenue:20,inventoryPctRevenue:30,payablePctRevenue:30,interestRatePct:5,taxRatePct:20,debtRepaymentByYear:[50,50],financingScenarios:[{id:'base',label:'Base <fixture>',equityIssuanceByYear:[0,0],debtIssuanceByYear:[0,0],dividendPayoutPct:[0,20]}]};
    const accountBefore=await page.request.get(base+'/api/paper/ledger').then(r=>r.json());assert.ok(Array.isArray(accountBefore.data.orders));
    await model.locator('[data-three-income]').fill('browser-model-income');await model.locator('[data-three-balance]').fill('browser-model-balance');await model.locator('[data-three-assumptions]').fill(JSON.stringify(assumptions,null,2));
    const calculateModel=async()=>{const pending=page.waitForResponse(r=>r.url().endsWith('/api/research/three-statement/preview'));await model.locator('button[type=submit]').click();const response=await pending;const body=await response.json();assert.equal(response.status(),200,JSON.stringify(body));return body.data;};
    const calculated=await calculateModel();assert.equal(calculated.status,'balanced');assert.equal(calculated.calculationVersion,'three-statement-sequential-growth:v2');assert.ok(Math.abs(calculated.scenarios[0].incomeStatements[1].segmentRevenue.devices-712.8)<1e-8);assert.equal(calculated.workingCapitalBasis.appliedPctRevenue,20);
    await model.locator('[data-three-output]').filter({hasText:'sequential-growth:v2'}).waitFor();assert.equal(await model.locator('[data-three-output] fixture').count(),0);
    await model.locator('[data-three-output] article > details').evaluate(node=>node.open=true);
    for(const width of [375,390,1003,1440])for(const theme of ['light','dark','money']){
      await page.setViewportSize({width,height:900});await page.evaluate(theme=>{if(theme==='light')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',theme);},theme);
      await model.locator('.mm-table-scroll').evaluate(node=>node.scrollLeft=0);
      await model.locator('[data-three-output]').evaluate(node=>node.scrollIntoView({behavior:'instant',block:'center'}));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`model overflow ${width}/${theme}`);
      await page.screenshot({path:path.join(dataDir,`three-statement-${theme}-${width}.png`)});
      assert.ok(await model.locator('[data-three-output]').evaluate(node=>[...node.querySelectorAll('h4')].every(heading=>{const range=document.createRange();range.selectNodeContents(heading);const b=node.getBoundingClientRect();return [...range.getClientRects()].every(r=>r.left>=b.left-2&&r.right<=b.right+2);})),`statement text clipped ${width}/${theme}`);
      const geometry=await model.evaluate(node=>{const b=node.getBoundingClientRect();return {left:b.left,right:b.right,width:innerWidth,fields:[...node.querySelectorAll('form input,form textarea,form button')].map(n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right};})};});assert.ok(geometry.left>=-2&&geometry.right<=geometry.width+2&&geometry.fields.every(b=>b.left>=geometry.left-2&&b.right<=geometry.right+2),JSON.stringify(geometry));
      // Table sorting buttons are inside an intentional horizontal scroller;
      // verify reachability there rather than requiring every column at once.
      assert.ok(await model.locator('.mm-table-scroll').last().evaluate(node=>{const last=[...node.querySelectorAll('thead button')].filter(n=>n.getClientRects().length).at(-1);if(!last)return false;last.focus();last.scrollIntoView({behavior:'instant',block:'nearest',inline:'nearest'});const r=last.getBoundingClientRect(),b=node.getBoundingClientRect();return r.left>=b.left-2&&r.right<=b.right+2;}),`table controls unreachable ${width}/${theme}`);
    }
    let unblock;const block=new Promise(resolve=>unblock=resolve);await page.route('**/api/research/three-statement/preview',async route=>{await block;await route.continue().catch(()=>{});});
    await model.locator('button[type=submit]').click();await page.waitForFunction(()=>document.querySelector('#three-statement-model button[type=submit]').disabled);
    await model.locator('[data-three-assumptions]').fill(JSON.stringify({...assumptions,taxRatePct:22}));assert.equal(await model.locator('[data-three-output]').innerText(),'');unblock();await page.unroute('**/api/research/three-statement/preview');
    assert.ok(await model.locator('button[type=submit]').isEnabled());await calculateModel();
    assert.equal(calculated.ordersCreated,0);assert.equal(calculated.modelCalls,0);assert.deepEqual(await page.request.get(base+'/api/paper/ledger').then(r=>r.json()).then(body=>body.data),accountBefore.data);
    const touchContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'}),touchPage=await touchContext.newPage();
    touchPage.on('pageerror',error=>errors.push(error.message));await touchPage.goto(base+'/login');await touchPage.fill('#username',env.MONEYMONEY_LOGIN_USER);await touchPage.fill('#password',env.MONEYMONEY_LOGIN_PASS);await Promise.all([touchPage.waitForURL(url=>url.pathname==='/'),touchPage.locator('#submitBtn').tap()]);
    await touchPage.waitForFunction(()=>window.mm_dashboardCoreReady&&typeof openWorkspace==='function');await touchPage.evaluate(()=>{setMarketScope('stocks');openWorkspace('fundamentals');setWorkspaceInstrument('stock:us:AAPL');});
    const touchModel=touchPage.locator('#three-statement-model');await touchModel.waitFor({state:'visible'});await touchModel.locator('[data-three-income]').fill('browser-model-income');await touchModel.locator('[data-three-balance]').fill('browser-model-balance');await touchModel.locator('[data-three-assumptions]').fill(JSON.stringify(assumptions));
    const touchResponse=touchPage.waitForResponse(r=>r.url().endsWith('/api/research/three-statement/preview'));await touchModel.locator('button[type=submit]').tap();assert.equal((await touchResponse).status(),200);await touchModel.locator('[data-three-output]').filter({hasText:'sequential-growth:v2'}).waitFor();
    await touchModel.locator('[data-three-assumptions]').fill(JSON.stringify({...assumptions,taxRatePct:22}));assert.equal(await touchModel.locator('[data-three-output]').innerText(),'');
    await touchModel.locator('button[type=submit]').evaluate(node=>node.scrollIntoView({behavior:'instant',block:'center'}));assert.ok(await touchModel.locator('button[type=submit]').evaluate(node=>{const b=node.getBoundingClientRect(),navs=['mm-mobile-actions','mobile-nav'].map(id=>document.getElementById(id)).filter(n=>n&&getComputedStyle(n).display!=='none').map(n=>n.getBoundingClientRect()),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return b.height>=44&&b.top>=0&&b.bottom<=innerHeight&&!navs.some(nav=>b.left<nav.right&&b.right>nav.left&&b.top<nav.bottom&&b.bottom>nav.top)&&(hit===node||node.contains(hit));}));
    await touchPage.screenshot({path:path.join(dataDir,'three-statement-touch-390.png')});await touchContext.close();

    await page.evaluate(()=>{
      openWorkspace('screener');
      setWorkspaceInstrument('stock:us:AAPL');
    });
    await page.waitForFunction(()=>{
      const shell=document.getElementById('market-workspace-shell');
      const panel=document.getElementById('time-series-conditions');
      return shell?.dataset.marketScope==='stocks'
        && shell?.dataset.workspace==='screener'
        && shell?.dataset.instrument==='stock:us:AAPL'
        && panel
        && !panel.hidden;
    });
    await sequence.waitFor({state:'visible'});
    await sequence.locator('details').first().evaluate(element=>{element.open=true;});
    for (const width of [375,390,1003,1440]) for (const theme of ['light','dark','money']) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(theme=>{if(theme==='light')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',theme);},theme);
      await sequence.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(dataDir,`first-batch-${theme}-${width}.png`)});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`horizontal overflow at ${width}/${theme}`);
      assert.ok(await sequence.evaluate(node=>node.getBoundingClientRect().right<=innerWidth+2),`sequence panel clipped at ${width}/${theme}`);
      assert.ok((await sequence.locator('[data-sequence-preview]').boundingBox()).height>=30,`sequence control too small at ${width}/${theme}`);
    }

    const guest = await browser.newPage({viewport:{width:390,height:844}});
    await guest.goto(base + '/login');
    await Promise.all([guest.waitForURL(url=>url.pathname==='/'),guest.click('#guestBtn')]);
    assert.equal(await guest.evaluate(url=>fetch(url).then(response=>response.status),'/api/research/time-series-conditions?market=stocks'),403);
    assert.equal(await guest.evaluate(()=>fetch('/api/research/three-statement/preview',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(r=>r.status)),403);
    assert.equal(await page.request.post(base+'/api/research/time-series-conditions/rules/preview',{data:{market:'stocks'}}).then(response=>response.status()),403);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({ok:true,isolatedSQLite:true,sequencePreviewConfirmRunLink:true,threeStatementSequentialGrowth:true,threeStatementDraftInvalidation:true,researchProjects:true,privateEndpointsAdminOnly:true,themes:['light','dark','money'],widths:[375,390,1003,1440],noExternalNetwork:true,artifacts:dataDir}));
  } finally {
    await browser?.close();
    child?.kill();
  }
}

main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
