(() => {
  'use strict';
  const base = '/api/research/decision-training';
  const headings = { directionCorrect: '方向判断一致', declaredStructuredRule: '声明结构化规则', invalidationTriggered: '已触发失效规则', invalidationAdhered: '明确回应遵守规则' };
  const directions = { up: '上涨', down: '下跌', flat: '持平', long: '偏多', short: '偏空', neutral: '中性' };
  let root, market, generation = 0, pending, draft, priorId = null, records = [];
  const shell = () => document.getElementById('market-workspace-shell');
  const active = () => window.mm_isLoggedIn === true && window.mm_isGuest !== true && shell()?.dataset.workspace === 'research-lab' &&
    ['stocks', 'crypto'].includes(shell().dataset.marketScope) ? shell().dataset.marketScope : null;
  const q = name => root.querySelector('[data-training-' + name + ']');
  function make(tag, text) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; }
  function choices(select, placeholder, records, title) {
    select.replaceChildren(new Option(placeholder, ''), ...records.map(record => new Option(title(record), record.id)));
  }
  const query = extra => new URLSearchParams({ market, ...extra }).toString();
  const output = message => { q('status').textContent = message; };
  const resetDraft = () => { draft = null; q('confirm').disabled = true; };
  function cancel() {
    generation++; pending?.abort(); pending = null; root.removeAttribute('aria-busy'); resetDraft();
  }
  function changed() {
    cancel();
    q('result').replaceChildren();
  }
  async function action(work) {
    if (pending || !market) return;
    const current = generation, controller = new AbortController(), scope = market;
    pending = controller; root.setAttribute('aria-busy', 'true');
    try {
      await work(async (url, body, extra = {}) => {
        const csrf = decodeURIComponent(document.cookie.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith('mm_csrf='))?.slice(8) || '');
        const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin', cache: 'no-store',
          ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...extra }, body: JSON.stringify(body) } : {}) });
        const json = await response.json();
        if (current !== generation || controller.signal.aborted || active() !== scope) throw new DOMException('范围已切换', 'AbortError');
        if (!response.ok || !json.success) { const error = Error(json.reason || '训练记录不可用'); error.status = response.status; throw error; }
        return json.data;
      });
    } catch (error) { if (error.name !== 'AbortError' && current === generation) output(error.message); }
    finally { if (pending === controller) { pending = null; root.removeAttribute('aria-busy'); } }
  }
  const setEmptyChoices = () => {
    choices(q('judgment'), '请选择已揭示判断', [], String); choices(q('journal'), '不关联日记', [], String);
    choices(q('replay'), '不关联回放', [], String); choices(q('frame'), '请选择回放帧', [], String);
  };
  async function loadChoices(request, selected = {}) {
    const id = q('session').value;
    setEmptyChoices();
    if (!id) return;
    const rows = await request(base + '/sessions/' + encodeURIComponent(id) + '/choices?' + query());
    choices(q('judgment'), '请选择已揭示判断', rows.judgments, row => row.knowledgeAt + ' · ' + directions[row.direction]);
    choices(q('journal'), '不关联日记', rows.journal, row => row.declaredAt + ' · ' + (directions[row.direction] || row.direction) + ' · ' + row.id);
    choices(q('replay'), '不关联回放', rows.replays, row => row.instrument + ' · ' + row.id);
    if (selected.judgmentId) q('judgment').value = selected.judgmentId;
    if (selected.journalId) q('journal').value = selected.journalId;
    if (selected.replay) q('replay').value = selected.replay.id;
    await loadFrames(request, selected.replay?.frameId);
    if (!rows.judgments.length) output('该会话尚无已揭示判断。');
  }
  async function loadFrames(request, format) {
    choices(q('frame'), '请选择回放帧', [], String);
    if (!q('replay').value || !q('judgment').value) return;
    const frames = await request(base + '/frames?' + query({ sessionId: q('session').value, judgmentId: q('judgment').value, replayId: q('replay').value }));
    choices(q('frame'), frames.length ? '请选择判断截止前的帧' : '无符合时点的已揭示帧', frames, row => row.availableAt + ' · ' + row.kind);
    if (format) q('frame').value = format;
  }
  function render(snapshot, title) {
    const target = q('result'); target.replaceChildren(make('h5', title),
      make('p', snapshot.instrument + ' · ' + snapshot.timeframe + ' · ' + (snapshot.availability === 'observed' ? '已观察时间口径' : '发布时间口径')),
      make('p', '判断截止 ' + snapshot.blind.knowledgeAt + '；下一根已揭示材料 ' + snapshot.blind.outcomeAt),
      make('p', '原判断：' + directions[snapshot.blind.direction] + ' · 已揭示：' + directions[snapshot.blind.actual]));
    const list = make('dl');
    for (const [key, label] of Object.entries(headings)) list.append(make('dt', label), make('dd', snapshot.behavior[key] === null ? '未知' : snapshot.behavior[key] ? '是' : '否'));
    target.append(list, make('p', '日记：' + (snapshot.journal ? '已选 · 声明时间 ' + snapshot.journal.declaredAt : '未选') +
      '；回放：' + (snapshot.replay ? '已选 · 帧可用 ' + snapshot.replay.availableAt : '未选')), make('p', snapshot.reason));
  }
  function sourceLink(label, href, parent, newTab = true) {
    const link = make('a', label); link.href = href;
    if (newTab) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
    parent.append(link);
  }
  function renderSaved(record, evidenceStatus) {
    const { snapshot, id } = record;
    render(snapshot, evidenceStatus === 'needs_review' ? '原案例 · 当前证据需复查' : '已保存案例');
    const target = q('result'), links = make('div'); links.className = 'mm-training-links';
    for (const format of ['html', 'json']) sourceLink('下载 ' + format.toUpperCase(), base + '/' + encodeURIComponent(id) + '/report?' + query({ format }), links, false);
    sourceLink('盲测原记录', '/api/research/blind-sessions/' + encodeURIComponent(snapshot.blind.sessionId) + '?' + query(), links);
    if (snapshot.replay) sourceLink('回放原记录', '/api/research/market-replays/' + encodeURIComponent(snapshot.replay.id) + '?' + query(), links);
    if (snapshot.journal) sourceLink('决策日记记录', '/api/decisions?' + query({ instrument: snapshot.instrument }), links);
    const revise = make('button', '以此案例准备修订'); revise.type = 'button';
    revise.onclick = () => {
      changed(); priorId = id;
      action(async request => {
        q('session').value = snapshot.blind.sessionId;
        await loadChoices(request, record.input); output('修订身份已固定。旧版本仍可读取。');
      });
    };
    target.append(links, revise);
  }
  async function loadAll(request) {
    const [sessions, saved] = await Promise.all([request(base + '/sessions?' + query()), request(base + '?' + query())]);
    records = saved.cases;
    const session = q('session').value;
    choices(q('session'), '请选择盲测会话', sessions, row => row.instrument + ' · ' + row.timeframe + ' · ' + row.id.slice(-12));
    if (session) q('session').value = session;
    choices(q('saved'), '选择原案或修订版本', [...records].reverse(), row => row.confirmedAt + ' · ' + row.instrument + ' · ' + row.id.slice(-8));
    const summaries = q('summary'); summaries.replaceChildren();
    for (const group of saved.summary) {
      const section = make('section');
      section.append(make('h5', group.timeframe + ' · ' + (group.availability === 'observed' ? '已观察口径' : '发布时间口径')),
        make('p', '纳入 ' + group.selected + ' 个案例；去重或时段重叠排除 ' + group.excluded + ' 个。'));
      const list = make('ul');
      for (const [key, metric] of Object.entries(group.metrics)) list.append(make('li', headings[key] + '：' + metric.yes + '/' + metric.known +
        '，未知 ' + metric.unknown + '；' + (metric.proportion === null ? '已知样本不足 ' + group.minimumKnown + '，不报比例' :
          (100 * metric.proportion).toFixed(1) + '%（描述性）')));
      section.append(list); summaries.append(section);
    }
  }
  function install() {
    const host = document.getElementById('mm-research-lab');
    if (!host || root) return;
    root = make('details'); root.dataset.decisionTraining = ''; root.className = 'mm-data-assets mm-decision-training';
    root.innerHTML = '<summary>个人决策训练与复盘</summary><p>选取已揭示的盲测判断；日记和判断截止前的回放帧可选。只观察已保存行为，不推断实际收益。</p><button type="button" data-training-load>读取会话与案例</button><div class="mm-training-grid"><label>盲测会话<select data-training-session></select></label><label>已揭示判断<select data-training-judgment></select></label><label>决策日记（可选）<select data-training-journal></select></label><label>历史回放（可选）<select data-training-replay></select></label><label>已揭示回放帧<select data-training-frame></select></label></div><div class="mm-training-links"><button type="button" data-training-new>新案例</button><button type="button" data-training-preview>预览案例</button><button type="button" data-training-confirm disabled>确认保存案例</button></div><div class="mm-training-grid"><label>已保存案例<select data-training-saved></select></label><button type="button" data-training-read>打开所选版本</button></div><p data-training-status role="status"></p><div data-training-result></div><details><summary>保存案例的行为统计</summary><p>按市场、周期与可用口径分组。每个会话只纳入一例，同标的重叠窗口剔除；不排名。</p><div data-training-summary></div></details>';
    host.append(root);
    q('load').onclick = () => action(async request => { resetDraft(); await loadAll(request); output('已读取当前市场的私人训练记录。'); });
    q('session').onchange = () => { changed(); priorId = null; action(loadChoices); };
    q('judgment').onchange = () => { changed(); priorId = null; action(loadFrames); };
    q('replay').onchange = () => { changed(); action(loadFrames); };
    for (const key of ['journal', 'frame']) q(key).onchange = changed;
    q('new').onclick = () => { changed(); priorId = null; q('session').value = ''; setEmptyChoices(); output('请选择一个已揭示判断。'); };
    q('preview').onclick = () => action(async request => {
      resetDraft();
      const input = { market, sessionId: q('session').value, judgmentId: q('judgment').value };
      if (q('journal').value) input.journalId = q('journal').value;
      if (q('replay').value) input.replay = { id: q('replay').value, frameId: q('frame').value };
      const command = { input, ...(priorId ? { previousId: priorId } : {}) }, preview = await request(base + '/preview', { market, command });
      draft = { command, preview, key: crypto.randomUUID() };
      render(preview.snapshot, '待确认案例'); q('confirm').disabled = false; output('预览未写入。');
    });
    q('confirm').onclick = () => {
      if (pending || !draft || !window.confirm('确认保存当前显示的训练案例？')) return;
      action(async request => {
        const { command, preview, key } = draft;
        let saved;
        try {
          saved = await request(base + '/confirm', { market, command, acknowledge: true, token: preview.token, expiresAt: preview.expiresAt },
            { 'If-Match': String(preview.expectedRevision), 'Idempotency-Key': key });
        } catch (error) { if (error.status >= 400 && error.status < 500) resetDraft(); throw error; }
        resetDraft(); renderSaved(saved, 'matches'); priorId = saved.id; output('案例版本已保存。');
        await loadAll(request); q('saved').value = saved.id;
      });
    };
    q('read').onclick = () => action(async request => {
      resetDraft();
      if (!q('saved').value) { output('请选择保存版本。'); return; }
      const result = await request(base + '/' + encodeURIComponent(q('saved').value) + '?' + query());
      renderSaved(result.record, result.evidenceStatus);
    });
  }
  function sync() {
    install(); if (!root) return;
    const scope = active(); root.hidden = !scope;
    if (scope === market) return;
    cancel(); market = scope; priorId = null; records = [];
    choices(q('session'), '先读取本市场记录', [], String); choices(q('saved'), '暂无选择', [], String);
    setEmptyChoices(); q('result').replaceChildren(); q('summary').replaceChildren(); output('');
  }
  window.addEventListener('mm-workspace-context', sync);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync, { once: true }); else sync();
})();
