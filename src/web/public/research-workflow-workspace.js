(() => {
  'use strict';
  const markets = ['stocks', 'options', 'crypto', 'prediction'];
  const kinds = { screen: '时序筛选命中', snapshot: '已保存快照', backtest: '已保存回测', stress: '已保存压力结果', 'manual-review': '人工复查', report: '项目报告' };
  const statuses = { ready: '待推进', blocked: '需处理失败步骤', paused: '已暂停', completed: '已完成', 'budget-exhausted': '预算不足', pending: '待处理', failed: '失败' };
  const base = '/api/research/workflows';
  let root, market = null, catalog = [], currentRun = null, draft = null, request = null, busy = false, editId = null, rowSequence = 0;
  const shell = () => document.getElementById('market-workspace-shell');
  const activeMarket = () => window.mm_isLoggedIn === true && window.mm_isGuest !== true && shell()?.dataset.workspace === 'research-lab' && markets.includes(shell()?.dataset.marketScope) ? shell().dataset.marketScope : null;
  const q = selector => root.querySelector(selector);
  function el(tag, text) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; }
  const option = (value, label) => new Option(label, value);
  const button = (label, callback) => { const node = el('button', label); node.type = 'button'; node.addEventListener('click', callback); return node; };
  const field = (label, control) => { const node = el('label'); node.append(el('span', label), control); return node; };
  const say = text => { q('[data-workflow-status]').textContent = text; };
  const invalidate = () => { draft = null; q('[data-workflow-confirm]').disabled = true; q('[data-workflow-preview]').replaceChildren(); };
  const scoped = extra => new URLSearchParams({ market, ...extra }).toString();
  function sync() {
    if (!root) return;
    const next = activeMarket();
    root.hidden = !next;
    if (next === market) return;
    request?.abort(); request = null; busy = false; root.removeAttribute('aria-busy');
    market = next; catalog = []; currentRun = null; editId = null; rowSequence = 0;
    q('[data-workflow-project]').replaceChildren(option('', '先读取本市场项目'));
    q('[data-workflow-definition]').replaceChildren(option('', '请选择版本'));
    q('[data-workflow-run]').replaceChildren(option('', '请选择运行'));
    q('[data-workflow-title]').value = ''; q('[data-workflow-budget]').value = '8';
    q('[data-workflow-editor]').replaceChildren(); q('[data-workflow-links]').replaceChildren(); q('[data-workflow-view]').replaceChildren();
    q('[data-workflow-reason]').value = ''; q('[data-workflow-review]').value = '';
    invalidate(); say('');
  }
  async function get(url, context, body, headers = {}) {
    const csrf = decodeURIComponent(document.cookie.split(';').map(row => row.trim()).find(row => row.startsWith('mm_csrf='))?.slice(8) || '');
    const result = await fetch(url, { signal: context.signal, credentials: 'same-origin', cache: 'no-store',
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...headers }, body: JSON.stringify(body) } : {}) });
    const data = await result.json();
    if (context.signal.aborted || activeMarket() !== context.market) throw new DOMException('范围已切换', 'AbortError');
    if (!result.ok || !data.success) { const error = Error(data.reason || '研究流程请求失败'); error.status = result.status; throw error; }
    return data.data;
  }
  async function use(task) {
    if (!market || busy) return;
    busy = true;
    const controller = new AbortController(), context = { signal: controller.signal, market };
    request = controller; root.setAttribute('aria-busy', 'true');
    try { await task(context); }
    catch (error) { if (error.name !== 'AbortError' && market === context.market) say(String(error.message || error)); }
    finally { if (request === controller) { request = null; busy = false; root.removeAttribute('aria-busy'); } }
  }
  function projectSelect() { return q('[data-workflow-project]'); }
  function versions() { return q('[data-workflow-definition]'); }
  function runSelect() { return q('[data-workflow-run]'); }
  const versionKey = record => record.id + ':' + record.version;
  async function refresh(context) {
    const [records, projects] = await Promise.all([get(base + '?' + scoped(), context), get('/api/research/projects?' + scoped(), context)]);
    const def = versions().value, run = runSelect().value, project = projectSelect().value;
    catalog = records.definitions;
    versions().replaceChildren(option('', '请选择版本'), ...[...catalog].reverse().map(row => option(versionKey(row), row.definition.title + ' · 版本 ' + row.version)));
    runSelect().replaceChildren(option('', '请选择运行'), ...[...records.runs].reverse().map(row => {
      const version = catalog.find(definition => definition.id === row.definitionId && definition.version === row.definitionVersion);
      return option(row.id, (version?.definition.title || row.definitionId) + ' · ' + row.createdAt);
    }));
    projectSelect().replaceChildren(option('', '请选择研究项目'), ...projects.map(row => option(row.id, row.title)));
    versions().value = def; runSelect().value = run; projectSelect().value = project;
  }
  async function loadLinks(context, selected = []) {
    const target = q('[data-workflow-links]'), id = projectSelect().value;
    target.replaceChildren();
    if (!id) return;
    const project = await get('/api/research/projects/' + encodeURIComponent(id) + '?' + scoped(), context);
    if (projectSelect().value !== id) return;
    const list = el('div');
    for (const link of project.links) {
      const check = el('input'); check.type = 'checkbox'; check.value = link.linkId; check.checked = selected.includes(link.linkId);
      list.append(field(link.kind + ' · ' + link.id, check));
    }
    target.append(el('summary', '报告可引用的项目记录'), project.links.length ? list : el('p', '该项目还没有保存引用。'));
  }
  function addStep(saved = {}) {
    const row = el('fieldset'); row.dataset.workflowStep = '';
    const id = el('input'), kind = el('select'), label = el('input'), dependencies = el('input'), ref = el('input'), fixed = el('input'), links = el('input');
    const controls = [id, kind, label, dependencies, ref, fixed, links];
    ['id', 'kind', 'label', 'deps', 'ref', 'hash', 'link-ids'].forEach((name, index) => controls[index].setAttribute('data-step-' + name, ''));
    do { rowSequence++; } while ([...q('[data-workflow-editor]').querySelectorAll('[data-step-id]')].some(node => node.value === 'step' + rowSequence));
    id.maxLength = 48; id.value = saved.id || 'step' + rowSequence; label.maxLength = 120; label.value = saved.label || '';
    dependencies.placeholder = '用逗号分隔步骤 ID'; dependencies.value = (saved.dependsOn || []).join(',');
    kind.replaceChildren(...Object.entries(kinds).map(([key, name]) => option(key, name))); kind.value = saved.kind || 'snapshot';
    ref.maxLength = 200; ref.value = saved.reference?.id || ''; fixed.readOnly = true; fixed.value = saved.reference?.contentHash || '';
    links.placeholder = '先选择下方项目引用，再点带入'; links.value = (saved.linkIds || []).join(','); links.readOnly = true;
    const check = button('核验保存引用', () => use(async context => {
      const sourceId = ref.value.trim(), selectedKind = kind.value;
      const result = await get(base + '/evidence?' + scoped({ kind: selectedKind, id: sourceId }), context);
      if (row.isConnected && sourceId === ref.value.trim() && selectedKind === kind.value) {
        fixed.value = result.contentHash; invalidate(); say('已核验保存记录：' + result.instruments.join('、'));
      }
    }));
    const refFields = el('div'), reportFields = el('div');
    refFields.className = 'mm-workflow-fields'; refFields.append(field('保存记录 ID', ref), field('固定内容 Hash', fixed), check);
    reportFields.className = 'mm-workflow-fields'; reportFields.append(field('固定项目引用 ID（2–6 项）', links), button('带入已勾选引用', () => {
      links.value = [...q('[data-workflow-links]').querySelectorAll('input:checked')].map(node => node.value).join(',');
      invalidate();
    }));
    const adjust = () => { refFields.hidden = kind.value === 'manual-review' || kind.value === 'report'; reportFields.hidden = kind.value !== 'report'; };
    const grid = el('div'); grid.className = 'mm-workflow-fields';
    grid.append(field('步骤 ID', id), field('名称', label), field('类型', kind), field('前序依赖', dependencies));
    row.append(el('legend', '研究步骤'), grid, refFields, reportFields, button('移除此步骤', () => { row.remove(); invalidate(); }));
    kind.addEventListener('change', () => { fixed.value = ''; adjust(); }); ref.addEventListener('input', () => { fixed.value = ''; });
    adjust(); q('[data-workflow-editor]').append(row);
  }
  const tokens = value => value.split(/[,，]/).map(text => text.trim()).filter(Boolean);
  function definitionDraft() {
    const steps = [...q('[data-workflow-editor]').querySelectorAll('[data-workflow-step]')].map(row => {
      const val = name => row.querySelector('[data-step-' + name + ']').value.trim();
      const item = { id: val('id'), kind: val('kind'), label: val('label'), dependsOn: tokens(val('deps')) };
      if (item.kind === 'report') item.linkIds = tokens(val('link-ids'));
      else if (item.kind !== 'manual-review') item.reference = { id: val('ref'), contentHash: val('hash') };
      return item;
    });
    return { title: q('[data-workflow-title]').value.trim(), market, projectId: projectSelect().value,
      attemptBudget: Number(q('[data-workflow-budget]').value), steps };
  }
  function graph(definition, view, runId) {
    const list = el('ol'); list.className = 'mm-workflow-graph';
    for (const id of definition.order) {
      const step = definition.steps.find(row => row.id === id), state = view?.steps.find(row => row.id === id);
      const card = el('li'); card.append(el('strong', step.label), el('span', kinds[step.kind] + ' · ' + id),
        el('span', step.dependsOn.length ? '依赖 → ' + step.dependsOn.join('、') : '无前序依赖'));
      if (state) {
        card.append(el('span', (statuses[state.status] || state.status) + ' · 已尝试 ' + state.attempts + ' 次'));
        if (state.message) card.append(el('p', state.message));
        if (view.readyStepIds.includes(id)) card.append(button('预览此步骤', () => {
          const command = { action: 'step', runId, stepId: id };
          if (step.kind === 'manual-review') command.review = { decision: q('[data-workflow-review]').value, note: q('[data-workflow-reason]').value };
          ask(command);
        }));
        if (state.status === 'completed' && step.kind === 'report') {
          for (const format of ['html', 'json']) {
            const link = el('a', '下载 ' + format.toUpperCase());
            link.href = base + '/runs/' + encodeURIComponent(runId) + '/reports/' + encodeURIComponent(id) + '?' + scoped({ format });
            card.append(link);
          }
        }
      }
      list.append(card);
    }
    return list;
  }
  async function showRun(id, context) {
    const result = await get(base + '/runs/' + encodeURIComponent(id) + '?' + scoped(), context);
    const { view, definition } = result;
    currentRun = id; runSelect().value = id;
    const title = el('h5', definition.definition.title + ' · 定义版本 ' + definition.version);
    const info = el('p', (statuses[view.state] || view.state) + ' · 运行版本 ' + view.revision + ' · 剩余 ' + view.remainingAttempts + ' 次');
    const target = q('[data-workflow-view]'); target.replaceChildren(title, info, graph(definition.definition, view, id));
    if (view.state === 'paused' || view.state === 'ready' || view.state === 'blocked') {
      const action = view.state === 'paused' ? 'resume' : 'pause';
      target.append(button(action === 'pause' ? '预览暂停' : '预览恢复', () => ask({ action, runId: id, reason: q('[data-workflow-reason]').value })));
    }
  }
  function ask(command) {
    if (busy) return;
    invalidate();
    use(async context => {
      const formEpoch = q('[data-workflow-confirm]').dataset.formEpoch;
      const result = await get(base + '/preview', context, { command, market });
      if (formEpoch !== q('[data-workflow-confirm]').dataset.formEpoch) return;
      draft = { command, result, requestId: crypto.randomUUID() };
      const area = q('[data-workflow-preview]');
      area.replaceChildren(el('h5', '待确认预览'), el('p', result.outcome ?
        (result.outcome.status === 'failed' ? '将记录失败：' : '将完成步骤：') + result.outcome.message : '请核对流程版本及依赖。'));
      if (command.action === 'publish' || command.action === 'start') area.append(graph(result.definition));
      q('[data-workflow-confirm]').disabled = false; say('预览不会写入，确认后才保存。');
    });
  }
  function install() {
    const host = document.getElementById('mm-research-lab');
    if (!host || root) return;
    root = el('details'); root.className = 'mm-data-assets mm-research-workflow'; root.dataset.researchWorkflow = '';
    root.innerHTML = '<summary>可视化研究流程</summary><p>按依赖组织已保存证据，逐步预览和确认。不会自动采集、运行模型或启动交易。</p><div class="mm-workflow-fields"><button type="button" data-workflow-refresh>读取本市场流程与项目</button><label>已发布定义<select data-workflow-definition></select></label><button type="button" data-workflow-edit>用所选版本创建修订</button><button type="button" data-workflow-start>预览开始所选版本</button><label>已保存运行<select data-workflow-run></select></label><button type="button" data-workflow-load-run>打开所选运行</button></div><details><summary>编辑流程定义</summary><div class="mm-workflow-fields"><label>流程名称<input data-workflow-title maxlength="160"></label><label>研究项目<select data-workflow-project></select></label><label>尝试预算<input type="number" data-workflow-budget min="1" max="64" value="8"></label></div><div data-workflow-editor></div><details data-workflow-links></details><div class="mm-workflow-actions"><button type="button" data-workflow-add>添加步骤</button><button type="button" data-workflow-reset>新建独立定义</button><button type="button" data-workflow-publish>预览发布</button></div></details><div class="mm-workflow-fields"><label>人工复查结论<select data-workflow-review><option value="">请选择</option><option value="approve">通过</option><option value="reject">拒绝</option></select></label><label>复查、暂停或恢复理由<textarea data-workflow-reason maxlength="1000"></textarea></label></div><div data-workflow-view></div><section data-workflow-preview></section><button type="button" data-workflow-confirm disabled>确认所示操作</button><p data-workflow-status role="status"></p>';
    host.append(root);
    const markEdited = () => { const confirm = q('[data-workflow-confirm]'); confirm.dataset.formEpoch = String(Number(confirm.dataset.formEpoch || 0) + 1); invalidate(); };
    root.addEventListener('input', markEdited); root.addEventListener('change', markEdited);
    q('[data-workflow-refresh]').onclick = () => use(async context => { invalidate(); await refresh(context); say('已读取保存记录。'); });
    q('[data-workflow-add]').onclick = () => { if (q('[data-workflow-editor]').children.length < 16) addStep(); markEdited(); };
    q('[data-workflow-reset]').onclick = () => {
      editId = null; rowSequence = 0; q('[data-workflow-title]').value = ''; q('[data-workflow-editor]').replaceChildren(); markEdited();
    };
    projectSelect().onchange = () => use(context => loadLinks(context));
    runSelect().onchange = () => { currentRun = null; q('[data-workflow-view]').replaceChildren(); };
    q('[data-workflow-edit]').onclick = () => {
      const selected = catalog.find(row => versionKey(row) === versions().value);
      if (!selected) { say('请先选择已发布版本。'); return; }
      editId = selected.id; rowSequence = 0; markEdited();
      q('[data-workflow-title]').value = selected.definition.title; projectSelect().value = selected.definition.projectId;
      q('[data-workflow-budget]').value = String(selected.definition.attemptBudget); q('[data-workflow-editor]').replaceChildren();
      for (const id of selected.definition.order) addStep(selected.definition.steps.find(row => row.id === id));
      q('[data-workflow-title]').closest('details').open = true;
      use(context => loadLinks(context));
    };
    q('[data-workflow-publish]').onclick = () => ask({ action: 'publish', ...(editId ? { definitionId: editId } : {}), definition: definitionDraft() });
    q('[data-workflow-start]').onclick = () => {
      const selected = catalog.find(row => versionKey(row) === versions().value);
      if (!selected) { say('请先选择要开始的流程版本。'); return; }
      ask({ action: 'start', definitionId: selected.id, definitionVersion: selected.version });
    };
    q('[data-workflow-load-run]').onclick = () => {
      if (!runSelect().value) { say('请先选择运行。'); return; }
      invalidate(); use(context => showRun(runSelect().value, context));
    };
    q('[data-workflow-confirm]').onclick = () => {
      const selected = draft;
      if (busy || !selected || !window.confirm('确认保存当前显示的流程操作？')) return;
      use(async context => {
        const { command, result, requestId } = selected;
        let response;
        try {
          response = await get(base + '/confirm', context, { market, command, acknowledge: true, expiresAt: result.expiresAt, previewToken: result.previewToken },
            { 'If-Match': String(result.expectedRevision), 'Idempotency-Key': requestId });
        } catch (error) {
          if (error.status >= 400 && error.status < 500) invalidate();
          throw error;
        }
        invalidate(); say('操作已保存 · 版本 ' + response.revision);
        await refresh(context);
        versions().value = response.definitionId + ':' + response.definitionVersion;
        if (command.action === 'publish') editId = response.definitionId;
        if (response.runId || currentRun) await showRun(response.runId || currentRun, context);
      });
    };
    sync();
  }
  const start = () => { install(); sync(); };
  window.addEventListener('mm-workspace-context', start);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
