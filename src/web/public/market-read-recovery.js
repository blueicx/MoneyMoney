// Only active, read-only market loaders register here. No global fetch interception.
(() => {
  const pending = new Map(), history = new Map();
  const snapshot = () => [...history.values()].map(item => ({ ...item }));
  function state(market, value) {
    const item = history.get(market);
    if (item) item.state = value;
  }
  const delays = [5000, 15000, 45000];
  const clear = market => {
    clearTimeout(pending.get(market)?.timer);
    if (pending.delete(market)) state(market, 'cancelled');
  };
  function reset() { for (const market of pending.keys()) clear(market); }
  function arm(row) {
    clearTimeout(row.timer);
    row.timer = null;
    if (row.attempt >= delays.length) return state(row.market,'exhausted');
    if (row.running) return;
    if (navigator.onLine === false || document.hidden) return state(row.market,'paused');
    state(row.market,'waiting');
    const delay = Math.max(delays[row.attempt], row.until - Date.now());
    if (delay > 2147483647) return;
    row.timer = setTimeout(() => {
      if (pending.get(row.market) !== row || navigator.onLine === false || document.hidden) return;
      row.timer = null;
      const flight = row.running = {};
      history.get(row.market).attempts = ++row.attempt;
      state(row.market,'retrying');
      Promise.resolve().then(() => {
        if (pending.get(row.market) === row && !document.hidden && navigator.onLine !== false) return row.retry();
      }).catch(() => {}).finally(() => {
        if (pending.get(row.market) === row && row.running === flight) {
          row.running = false;
          clear(row.market);
        }
      });
    }, delay);
  }
  function observe(market, key, ok, retry, status, retryAfter, empty = false) {
    if (!['stocks','crypto','options','prediction'].includes(market)) return;
    const old = pending.get(market);
    const item = history.get(market) || { market, recoveries:0, failures:0 };
    history.set(market,item);
    item.at = new Date().toISOString();
    item.status = Number.isInteger(status) && status > 0 ? status : null;
    item.attempts = old?.key === key ? old.attempt : 0;
    if (!ok) item.failures++;
    if (ok || status >= 400 && status < 500 && ![408, 429].includes(status)) {
      if (ok && old?.key === key) item.recoveries++;
      clear(market);
      return state(market,ok ? (empty ? 'empty' : 'success') : 'blocked');
    }
    const row = old?.key === key ? old : { market, key, attempt: 0, until: 0 };
    if (row !== old) clear(market);
    row.running = false;
    row.retry = retry;
    const until = retryAfter && (/^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter));
    if (until > row.until) row.until = until;
    else if (row.timer != null) return;
    pending.set(market, row);
    arm(row);
  }
  for (const event of ['mm-workspace-context', 'mm-tab-context', 'pagehide']) window.addEventListener(event, reset);
  window.addEventListener('offline', () => pending.forEach(arm));
  window.addEventListener('online', () => pending.forEach(arm));
  document.addEventListener('visibilitychange', () => pending.forEach(arm));
  window.MoneyReadRecovery = { observe, clear, snapshot };
})();
