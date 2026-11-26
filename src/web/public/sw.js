const CACHE_NAME = "moneymoney-v62-hashed-workspaces";
const STATIC_ASSETS = ["/", "/manifest.json"];
const OFFLINE_SAFE_API_PATHS = ["/api/evidence/source-health/history"];
const OFFLINE_SAFE_API_PREFIXES = ["/api/workspaces/shared/"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS));
    // Claim on first install, but keep upgrades waiting until an explicit user action.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
    return;
  }
  if (event.data?.type === "CLEAR_PUBLIC_SNAPSHOTS") {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE_NAME);
      const requests = await cache.keys();
      await Promise.all(requests.filter((request) => new URL(request.url).pathname.startsWith("/api/" )).map((request) => cache.delete(request)));
      event.ports?.[0]?.postMessage({ cleared: true });
    })());
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const resourceUrl = new URL(event.request.url);
  // The general navigation fallback is shared with the dashboard; private research and
  // authenticated report downloads must never use that cache, including navigations.
  if (resourceUrl.origin === self.location.origin &&
      /^\/(?:private-research(?:\.html)?|research-collaboration-admin|research-offline-workpack|offline-research-workpack\.html|research-custom-indicators|custom-indicators\.html|research-daily|daily-research\.html|api\/private-research|api\/research\/(?:collaboration|offline-workpack|custom-indicators|desk|replay-bookmarks))(?:\/|$)/i.test(resourceUrl.pathname)) return;
  if (resourceUrl.origin === self.location.origin && /^\/assets\/[a-zA-Z0-9_-]+\.[a-f0-9]{16}\.(js|css)$/.test(resourceUrl.pathname)) {
    event.respondWith((async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) (await caches.open(CACHE_NAME)).put(event.request, response.clone());
      return response;
    })());
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("/", clone));
          return res;
        })
        .catch(async () => (await caches.match("/")) || new Response(
          '<!doctype html><meta charset="utf-8"><title>MoneyMoney 正在连接</title><meta http-equiv="refresh" content="2">' +
          '<div style="font:16px system-ui,sans-serif;padding:28px;text-align:center;color:#333">MoneyMoney 正在连接本地服务，请稍候……</div>',
          { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
        ))
    );
    return;
  }

  if (event.request.url.includes("/api/")) {
    const url = new URL(event.request.url);
    const offlineSafe = OFFLINE_SAFE_API_PATHS.some((path) => url.pathname === path) || OFFLINE_SAFE_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          // HTTP errors are real API responses (auth/CSRF, validation, or server
          // failures), not network outages. Preserve their status and body.
          if (offlineSafe && res.ok) caches.open(CACHE_NAME).then((cache) => cache.put(event.request, res.clone()));
          return res;
        })
        .catch(async () => {
          if (offlineSafe) {
            const cached = await caches.match(event.request);
            if (cached) return cached;
          }
          return new Response(
            JSON.stringify({ success: false, dataStatus: "cached", error: "网络不可用且没有最近的公开快照", reason: "离线状态，仅可查看已缓存的公开证据快照" }),
            { status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } }
          );
        })
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
