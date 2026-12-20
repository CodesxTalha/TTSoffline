/* Voice Studio app-shell cache.
 * Online  -> always fetch fresh from the network and store the new copy over the old one.
 * Offline -> serve the last saved copy, so the page and its scripts still open.
 * Model weights live in their own cache (voice-studio-v2) and are never touched here. */
const SHELL = "vs-shell";
const CORE = ["./", "index.html", "js/app.js", "js/engines.js", "js/inflect-frontend.js",
  "engines/ort-worker.js", "engines/supertonic-worker.js", "engines/tinyvoca-worker.js", "engines/inflect-worker.js",
  "assets/logos/kitten.webp", "assets/logos/kokoro.webp", "assets/logos/gradium.webp", "assets/logos/supertone.webp",
  "assets/logos/tiny-voca.svg", "assets/logos/inflect.svg"];
const CDN = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];
const PROTECTED = ["/vendor/", "/engines/"]; // loaded lazily, so never pruned just for being unused this visit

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
    await self.clients.claim();
  })());
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || req.headers.has("range")) return;
  const same = url.origin === location.origin;
  if (!same && !CDN.includes(url.hostname)) return; // model downloads etc. go straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const key = req.mode === "navigate" ? new Request("index.html") : req;
    try {
      const res = await Promise.race([fetch(req, same ? { cache: "no-cache" } : undefined), timeout(6000)]);
      if (res && (res.ok || res.type === "opaque")) cache.put(key, res.clone());
      return res;
    } catch (err) {
      const hit = (await cache.match(key, { ignoreSearch: true })) || (req.mode === "navigate" && (await cache.match("index.html")));
      if (hit) return hit;
      throw err;
    }
  })());
});

/* After a page has fully loaded online, drop saved copies of same-origin files it no longer uses. */
self.addEventListener("message", (e) => {
  if (e.data?.type !== "prune") return;
  const keep = new Set((e.data.urls || []).concat(CORE).map((u) => new URL(u, location.href).pathname));
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    for (const r of await cache.keys()) {
      const u = new URL(r.url);
      if (u.origin !== location.origin) continue;
      const p = u.pathname;
      if (keep.has(p) || p.endsWith("/") || p.endsWith("/index.html") || PROTECTED.some((x) => p.includes(x))) continue;
      await cache.delete(r);
    }
  })());
});
