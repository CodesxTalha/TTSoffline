/* Ecco app-shell cache.
 * Online  -> always fetch fresh from the network and store the new copy over the old one.
 * Offline -> serve the last saved copy, so the page and its scripts still open.
 * Model weights live in their own cache (voice-studio-v2) and are never touched here. */
const SHELL = "vs-shell";
// Replaced with the commit id at deploy time, so every deploy installs a new service worker, which
// downloads all the app files again (below). Offline then always has the matching set, never a stale engine script.
const BUILD = "__BUILD__";
const CORE = ["./", "index.html", "js/app.js", "js/engines.js", "js/inflect-frontend.js",
  "js/workers/ort-worker.js", "js/workers/supertonic-worker.js", "js/workers/tinyvoca-worker.js", "js/workers/tinyvoca-worker.js?lite=1", "js/workers/inflect-worker.js",
  "manifest.webmanifest", "assets/brand/icon.svg", "assets/brand/icon-192.png", "assets/brand/apple-touch-icon.png", "assets/logos/kitten.webp", "assets/logos/kokoro.webp", "assets/logos/gradium.webp", "assets/logos/supertone.webp",
  "assets/logos/tiny-voca.svg", "assets/logos/inflect.svg"];
const CDN = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];
// The engines keep these big runtimes in their own cache (vs-runtime), so the shell must not hold a second copy.
const RUNTIME = /\/npm\/onnxruntime-web@|\/pyodide\/|\/npm\/phonemizer@/;
const PROTECTED = ["/js/vendor/", "/js/workers/"]; // loaded lazily, so never pruned just for being unused this visit

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.all(CORE.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("vs-shell") && k !== SHELL) await caches.delete(k);
    const c = await caches.open(SHELL);
    for (const r of await c.keys()) if (RUNTIME.test(new URL(r.url).pathname)) await c.delete(r);
    await self.clients.claim();
  })());
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));

let paused = false; // set when the user deletes the saved page: nothing is saved again until the next reload

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || req.headers.has("range")) return;
  const same = url.origin === location.origin;
  if (!same && !CDN.includes(url.hostname)) return; // model downloads etc. go straight to the network
  if (!same && RUNTIME.test(url.pathname)) return;   // engine runtimes: the workers cache these themselves
  if (req.mode === "navigate") paused = false;
  if (!same) {
    // CDN files (phonemizer, fonts…) live at versioned URLs that never change: answer from the saved copy at once, no network race.
    e.respondWith((async () => {
      const cache = await caches.open(SHELL);
      const hit = await cache.match(req, { ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (!paused && res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
      return res;
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const key = req.mode === "navigate" ? new Request("index.html") : req;
    // Always ask the network (and store the fresh copy); only if it is slow or down do we answer from the saved one.
    let saved = Promise.resolve();
    const net = fetch(req, same ? { cache: "no-cache" } : undefined).then((res) => {
      if (!paused && res && (res.ok || res.type === "opaque")) saved = cache.put(key, res.clone()).catch(() => {});
      return res;
    });
    net.catch(() => {});
    // Keep the service worker alive until the fresh copy is saved, even when we answered from the old one.
    e.waitUntil(net.then(() => saved, () => {}));
    const hit = (await cache.match(key)) || (await cache.match(key, { ignoreSearch: true })) || (req.mode === "navigate" && (await cache.match("index.html")));
    if (!hit) return net;
    try { return await Promise.race([net, timeout(3000)]); } catch { return hit; }
  })());
});

/* After a page has fully loaded online, drop saved copies of same-origin files it no longer uses. */
self.addEventListener("message", (e) => {
  if (e.data?.type === "pause") { paused = true; return; }
  if (e.data?.type !== "prune") return;
  const keep = new Set((e.data.urls || []).concat(CORE).map((u) => new URL(u, location.href).pathname));
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    if (!paused) await Promise.all(CORE.map(async (u) => { if (!(await cache.match(u))) await cache.add(new Request(u, { cache: "reload" })).catch(() => {}); }));
    for (const r of await cache.keys()) {
      const u = new URL(r.url);
      if (u.origin !== location.origin) continue;
      const p = u.pathname;
      if (keep.has(p) || p.endsWith("/") || p.endsWith("/index.html") || PROTECTED.some((x) => p.includes(x))) continue;
      await cache.delete(r);
    }
  })());
});
