const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),source=path.join(root,'src/web/public');
const output=fs.mkdtempSync(path.join(os.tmpdir(),'mm-research-form-layout-'));
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.MONEYMONEY_SMOKE_BROWSER||'chrome'});
 try{
  const context=await browser.newContext();await context.route('**/*',route=>route.abort());
  const page=await context.newPage();
  await page.setContent('<div id="market-workspace-shell" data-market-scope="stocks" data-workspace="research-lab"></div><main id="mm-research-lab"></main>');
  for(const file of ['modules/dashboard-base.css','experience-enhancements.css','action-research-workspace.css'])await page.addStyleTag({content:fs.readFileSync(path.join(source,file),'utf8')});
  // Match the available content width inside the real mobile research card.
  await page.addStyleTag({content:'body{margin:0}#mm-research-lab{width:calc(100% - 60px);max-width:1100px;margin:16px auto}*,*::before,*::after{transition:none!important;animation:none!important}'});
  await page.evaluate(()=>{window.mm_isLoggedIn=true;window.mm_isGuest=false;});
  await page.addScriptTag({content:fs.readFileSync(path.join(source,'statistical-audit-workspace.js'),'utf8')});
  const results=[];
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});
   await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const labels=await page.locator('#research-statistics-audit .compact-controls label').evaluateAll(nodes=>nodes.map(node=>{
    const text=[...node.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());
    const range=document.createRange();range.selectNode(text);
    return {label:text.textContent.trim(),text:range.getBoundingClientRect().toJSON(),input:node.querySelector('input').getBoundingClientRect().toJSON()};
   }));
   assert.equal(labels.length,2);
   results.push({theme,width,labels});
   for(const row of labels){
    assert.ok(row.input.top>=row.text.bottom-1,`${theme}/${width}: ${row.label} stays together above its input`);
    assert.ok(row.input.width>=120&&row.input.left>=0&&row.input.right<=width,`${theme}/${width}: input is readable and inside the viewport`);
   }
   if(width===390)await page.screenshot({path:path.join(output,`statistics-${theme}-390.png`)});
  }
  await page.evaluate(()=>{const shell=document.getElementById('market-workspace-shell');shell.dataset.workspace='fundamentals';shell.dataset.instrument='stock:us:AAPL';shell.innerHTML='<section data-workspace-id="fundamentals"><div class="collapse-body"></div></section>';});
  await page.addStyleTag({content:'#market-workspace-shell{display:block;width:calc(100% - 60px);max-width:1100px;margin:16px auto}'});
  await page.addScriptTag({content:fs.readFileSync(path.join(source,'professional-research.js'),'utf8')});
  await page.locator('[data-filing-version-desk]').evaluate(node=>{node.open=true;});
  for(const theme of ['light','dark','money'])for(const width of [375,390,1003,1440]){
   await page.setViewportSize({width,height:844});await page.evaluate(theme=>document.documentElement.setAttribute('data-theme',theme),theme);
   const readable=await page.locator('#financial-text-research').evaluate(panel=>{
    const labels=[...panel.querySelectorAll('.compact-controls > label')];
    return labels.length>0&&labels.every(label=>{const text=[...label.childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());const range=document.createRange();range.selectNode(text);return label.querySelector('input,select').getBoundingClientRect().top>=range.getBoundingClientRect().bottom-1;});
   });
   assert.equal(readable,true,`${theme}/${width}: filing labels sit above their controls`);
   const textarea=await page.locator('[data-filing-annotation-body]').evaluate(node=>({width:node.getBoundingClientRect().width,parent:node.parentElement.getBoundingClientRect().width}));
   assert.ok(textarea.width>=textarea.parent-2,`${theme}/${width}: annotation text uses its available width`);
   if(width===390)await page.screenshot({path:path.join(output,`filing-${theme}-390.png`)});
  }
  fs.writeFileSync(path.join(output,'layout.json'),JSON.stringify(results,null,2));
  console.log('Research form layout passed: three themes, four widths, real statistics form, offline. Artifacts: '+output);
 }finally{await browser.close();}
})().catch(error=>{console.error(error);console.error('Artifacts: '+output);process.exitCode=1;});
