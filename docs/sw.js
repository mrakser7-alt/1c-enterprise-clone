const release = "409cc12afa082054";
const assets = [
  "assets/accounts-D1AprCbH.js",
  "assets/backup-D8qscVam.js",
  "assets/commands-CZM3E9qG.js",
  "assets/index-DTZTsUYx.js",
  "assets/index-meRbvK5F.css",
  "assets/manrope-cyrillic-wght-normal-DfGDO6bq.woff2",
  "assets/manrope-greek-wght-normal-DYTlBpHj.woff2",
  "assets/manrope-latin-ext-wght-normal-C-cYlMBm.woff2",
  "assets/manrope-latin-wght-normal-B6Sd7_ZV.woff2",
  "assets/manrope-vietnamese-wght-normal-CYN2vEce.woff2",
  "assets/notices.txt",
  "assets/pulse-DRzYx43m.svg",
  "assets/sql-wasm-browser-Bu87Kycj.wasm",
  "assets/sql-wasm-browser-Coo6C6rJ.js",
  "assets/storage-m85tqpS_.js",
  "assets/vendor-charts-BW26eFzH.js",
  "assets/vendor-icons-Bx74lzlz.js"
];
// The Pages build prepends the exact list of public assets and a version.
// This worker never stores API responses, credentials or user documents.
const scope = self.registration.scope;
const prefix = "pulse-shell:" + scope + ":";
const name = prefix + release;
const entry = new URL("index.html", scope).href;
const urls = new Set(assets.map((file) => new URL(file, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name);
      await cache.addAll(
        [entry, ...urls].map(
          (url) =>
            new Request(url, {
              cache: "reload",
              credentials: "omit",
              redirect: "error",
            }),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Retain one prior bundle for an already open tab with lazy imports.
      const previous = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== name);
      await Promise.all(previous.slice(0, -1).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

async function offlineEntry(request) {
  try {
    const response = await fetch(request);
    if (response.ok || response.status < 500) return response;
    return (await caches.match(entry, { cacheName: name })) ?? response;
  } catch {
    return (await caches.match(entry, { cacheName: name })) ?? Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("authorization") || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (
    request.mode === "navigate" &&
    (url.origin + url.pathname === scope || url.origin + url.pathname === entry)
  ) {
    event.respondWith(offlineEntry(request));
    return;
  }
  if (!request.url.startsWith(scope + "assets/") || url.search) return;
  event.respondWith(
    (async () => {
      if (urls.has(request.url)) {
        const current = await caches.match(request.url, { cacheName: name });
        if (current) return current;
      } else {
        for (const key of await caches.keys()) {
          if (!key.startsWith(prefix) || key === name) continue;
          const previous = await caches.match(request.url, { cacheName: key });
          if (previous) return previous;
        }
      }
      return fetch(request);
    })(),
  );
});
