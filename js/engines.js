// Model registry + engine adapters. Every model runs fully on-device.
// An engine exposes:  files(), isInstalled(), install(onProgress, signal), load(onStatus),
//                     speak(text, opts, onProgress) -> {samples, sampleRate}, uninstall(), dispose()
import { normalizeText as inflectNormalize } from "./inflect-frontend.js";

export const CACHE_NAME = "voice-studio-v2";
const HF = "https://huggingface.co";
const PHONEMIZER_URL = "https://cdn.jsdelivr.net/npm/phonemizer@1.2.1/+esm";
const ENGINE_DIR = new URL("./workers/", import.meta.url).href;

/* ───────────────────────── helpers ───────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cacheHas(url) {
  try { return !!(await (await caches.open(CACHE_NAME)).match(url)); } catch { return false; }
}

export function fmtBytes(n) {
  if (!isFinite(n) || n <= 0) return "0 MB";
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

/** Download every file into the Cache API with aggregated, live progress. */
async function downloadAll(files, onProgress, signal) {
  if (!("caches" in self)) throw new Error("This browser does not support offline storage (Cache API).");
  const cache = await caches.open(CACHE_NAME);
  const items = files.map((f) => ({ f, loaded: 0, total: f.bytes || 1, done: false, fresh: 0 }));

  await Promise.all(items.map(async (it) => {
    if (await cache.match(it.f.url)) { it.done = true; it.loaded = it.total; }
  }));

  const t0 = performance.now();
  const window = [];            // [time, freshBytes] samples for speed
  let lastEmit = 0;

  const emit = (label, force) => {
    const now = performance.now();
    if (!force && now - lastEmit < 80) return;
    lastEmit = now;
    const loaded = items.reduce((n, i) => n + Math.min(i.loaded, Math.max(i.total, i.loaded)), 0);
    const total = items.reduce((n, i) => n + Math.max(i.total, i.loaded), 0);
    const fresh = items.reduce((n, i) => n + i.fresh, 0);
    window.push([now, fresh]);
    while (window.length > 2 && now - window[0][0] > 2500) window.shift();
    const dt = (now - window[0][0]) / 1000;
    const speed = dt > 0.3 ? (fresh - window[0][1]) / dt : 0;
    const remaining = Math.max(0, total - loaded);
    onProgress && onProgress({
      loaded, total, pct: total ? Math.min(100, (loaded / total) * 100) : 0, speed,
      eta: speed > 1000 ? remaining / speed : null,
      label: label || "",
      filesDone: items.filter((i) => i.done).length, fileCount: items.length,
      elapsed: (now - t0) / 1000,
    });
  };

  const fetchOne = async (it) => {
    if (it.done) return;
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      try {
        it.fresh -= it.loaded && !it.done ? 0 : 0;
        const res = await fetch(it.f.url, { signal });
        if (!res.ok) throw new Error(`Server returned ${res.status} for ${it.f.label}`);
        const len = parseInt(res.headers.get("content-length") || "0", 10);
        if (len > 0) it.total = len;
        let got = 0;
        const headers = { "content-type": "application/octet-stream" };
        if (typeof TransformStream === "function") {
          // Stream straight into the cache so a 250 MB file never sits in the page's memory (phones run out and the tab dies).
          const counter = new TransformStream({
            transform(chunk, ctl) {
              got += chunk.length; it.fresh += chunk.length; it.loaded = got;
              if (got > it.total) it.total = got;
              emit(it.f.label);
              ctl.enqueue(chunk);
            },
          });
          try {
            await cache.put(it.f.url, new Response(res.body.pipeThrough(counter), { headers }));
          } catch (e) {
            if (e && e.name === "QuotaExceededError") throw new Error("Not enough free storage in this browser for this model.");
            throw e;
          }
        } else {
          const reader = res.body.getReader();
          const chunks = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.length;
            it.fresh += value.length;
            it.loaded = got;
            if (got > it.total) it.total = got;
            emit(it.f.label);
          }
          try {
            await cache.put(it.f.url, new Response(new Blob(chunks), { headers }));
          } catch (e) {
            if (e && e.name === "QuotaExceededError") throw new Error("Not enough free storage in this browser for this model.");
            throw e;
          }
        }
        it.loaded = it.total = got;
        it.done = true;
        emit(it.f.label, true);
        return;
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        if (e && /storage/i.test(e.message || "")) throw e;
        lastErr = e;
        it.fresh -= it.loaded;       // that attempt's bytes will be re-downloaded
        it.loaded = 0;
        await sleep(600 * (attempt + 1));
      }
    }
    throw new Error(`${lastErr?.message || "Network error"} — check your connection and try again.`);
  };

  emit("Starting…", true);
  // Big files alone, small files a few at a time.
  const queue = [...items].sort((a, b) => b.total - a.total);
  const workers = Array.from({ length: Math.min(IS_MOBILE ? 2 : 4, queue.length) }, async () => {
    while (queue.length) await fetchOne(queue.shift());
  });
  await Promise.all(workers);
  emit("Done", true);
  try { navigator.storage?.persist?.(); } catch { /* best effort */ }
}

async function deleteFiles(files) {
  try {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(files.map((f) => cache.delete(f.url)));
  } catch { /* ignore */ }
}

/** Promise-based wrapper over a Worker. */
export const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

class RPC {
  constructor(file) {
    this.w = new Worker(ENGINE_DIR + file);
    this.n = 0;
    this.pending = new Map();
    this.onStatus = null;
    this.w.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === "status") { this.onStatus && this.onStatus(m); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") { p.onEvent && p.onEvent(m); return; }
      this.pending.delete(m.id);
      if (m.type === "error") p.reject(new Error(m.error));
      else p.resolve(m);
    };
    this.w.onerror = (e) => {
      const err = new Error(e.message || "The engine crashed (it may have run out of memory).");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }
  call(type, payload = {}, { transfer = [], onEvent = null } = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.n;
      this.pending.set(id, { resolve, reject, onEvent });
      this.w.postMessage({ type, id, ...payload }, transfer);
    });
  }
  terminate() { this.w.terminate(); this.pending.clear(); }
}

/* ───────────── shared text tooling (phonemizer) ───────────── */

let phonemizerPromise = null;
function getPhonemizer() {
  if (!phonemizerPromise) {
    // Kept in our own cache and imported from a blob URL (the file is self-contained), so it never depends on the service worker.
    phonemizerPromise = (async () => {
      const cache = await caches.open("vs-runtime");
      let res = await cache.match(PHONEMIZER_URL);
      if (!res) {
        try { res = await fetch(PHONEMIZER_URL, { mode: "cors", credentials: "omit" }); } catch { res = null; }
        if (!res || !res.ok) throw new Error("This voice needs an internet connection once more to finish setting up. After that it works offline.");
        await cache.put(PHONEMIZER_URL, res.clone()).catch(() => {});
      }
      const url = URL.createObjectURL(new Blob([await res.text()], { type: "text/javascript" }));
      return (await import(/* @vite-ignore */ url)).phonemize;
    })();
    phonemizerPromise.catch(() => { phonemizerPromise = null; });
  }
  return phonemizerPromise;
}

const PUNCT_CLUSTER_RE = /(\s*[;:,.!?¡¿—…"«»“”()[\]{}]+\s*)+/g;
const TOKEN_RE = /[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu;

/** Phonemize text, keeping punctuation in place. Returns the raw joined IPA string. */
async function phonemizeKeepingPunct(text, lang) {
  const phonemize = await getPhonemizer();
  const segs = [];
  let last = 0;
  for (const m of text.matchAll(PUNCT_CLUSTER_RE)) {
    if (last < m.index) segs.push({ punct: false, text: text.slice(last, m.index) });
    segs.push({ punct: true, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) segs.push({ punct: false, text: text.slice(last) });
  const parts = await Promise.all(segs.map(async (s) => {
    if (s.punct || !s.text.trim()) return s.text;
    try {
      const ph = await phonemize(s.text, lang);
      return Array.isArray(ph) ? ph.join(" ") : String(ph);
    } catch { return s.text; }
  }));
  return parts.join("");
}

function chunkSentences(text, max = 380) {
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?]*[.!?]+|[^.!?]+$/g) || [text];
  const out = [];
  for (let s of sentences) {
    s = s.trim();
    if (!s) continue;
    while (s.length > max) {
      let cut = Math.max(s.lastIndexOf(",", max), s.lastIndexOf(" ", max));
      if (cut < max / 2) cut = max;
      out.push(s.slice(0, cut).trim());
      s = s.slice(cut).trim();
    }
    if (s) out.push(s);
  }
  return out.length ? out : [text];
}
const withEndMark = (s) => (/[.!?,;:]$/.test(s) ? s : s + ".");

/* ───────────── npz / npy (voice packs) ───────────── */

async function unzip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd === -1) throw new Error("Voice pack is not a valid archive.");
  const total = view.getUint16(eocd + 10, true);
  let cur = view.getUint32(eocd + 16, true);
  const entries = [];
  for (let i = 0; i < total; i++) {
    if (view.getUint32(cur, true) !== 0x02014b50) break;
    const nameLen = view.getUint16(cur + 28, true), extraLen = view.getUint16(cur + 30, true), commentLen = view.getUint16(cur + 32, true);
    entries.push({
      method: view.getUint16(cur + 10, true), csize: view.getUint32(cur + 20, true), usize: view.getUint32(cur + 24, true),
      offset: view.getUint32(cur + 42, true), name: new TextDecoder().decode(bytes.slice(cur + 46, cur + 46 + nameLen)),
    });
    cur += 46 + nameLen + extraLen + commentLen;
  }
  const files = new Map();
  for (const e of entries) {
    const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
    let data;
    if (e.method === 0) data = bytes.slice(start, start + e.usize);
    else if (e.method === 8) {
      const ds = new DecompressionStream("deflate-raw");
      const w = ds.writable.getWriter();
      w.write(bytes.slice(start, start + e.csize));
      w.close();
      data = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    files.set(e.name, data);
  }
  return files;
}

function parseNpy(bytes) {
  const major = bytes[6];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hlen = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const hstart = major === 1 ? 10 : 12;
  const header = new TextDecoder().decode(bytes.slice(hstart, hstart + hlen));
  const m = header.match(/'shape'\s*:\s*\(([^)]*)\)/);
  const shape = m ? m[1].split(",").map((s) => parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n)) : [];
  const raw = bytes.slice(hstart + hlen);
  const data = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
  return { data, shape };
}

async function loadNpzVoices(buf) {
  const voices = {};
  for (const [name, bytes] of await unzip(buf)) {
    if (!name.endsWith(".npy")) continue;
    const { data, shape } = parseNpy(bytes);
    voices[name.replace(/\.npy$/, "")] = { data, shape: [shape[0] || 1, shape[1] || data.length] };
  }
  return voices;
}

async function cacheBuffer(url) {
  const res = await (await caches.open(CACHE_NAME)).match(url);
  if (!res) throw new Error("A downloaded file is missing from local storage. Please download the model again.");
  return res.arrayBuffer();
}

/* ───────────── base class ───────────── */

class Engine {
  constructor(cfg) { this.cfg = cfg; this.backend = "WASM"; }
  files() { return []; }
  async isInstalled() {
    const fs = this.files();
    if (!fs.length) return false;
    for (const f of fs) if (!(await cacheHas(f.url))) return false;
    return true;
  }
  install(onProgress, signal) { return downloadAll(this.files(), onProgress, signal); }
  async load() { return []; }
  async speak() { throw new Error("Not implemented"); }
  async uninstall() { this.dispose(); await deleteFiles(this.files()); }
  dispose() {}
}

/* ───────────── Kitten TTS 0.8 + Kokoro (style-vector ONNX) ───────────── */

const IPA_SYMBOLS = (() => {
  const pad = "$";
  const punct = ';:,.!?¡¿—…"«»“” ';
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const ipa = "ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ";
  const map = Object.create(null);
  [pad, ...punct, ...letters, ...ipa].forEach((s, i) => { map[s] = i; });
  return map;
})();

const KOKORO_VOCAB = {
  ";": 1, ":": 2, ",": 3, ".": 4, "!": 5, "?": 6, "—": 9, "…": 10, '"': 11, "(": 12, ")": 13, "\u201C": 14, "\u201D": 15,
  " ": 16, "\u0303": 17, "ʣ": 18, "ʥ": 19, "ʦ": 20, "ʨ": 21, "ᵝ": 22, "\uAB67": 23, "A": 24, "I": 25, "O": 31, "Q": 33,
  "S": 35, "T": 36, "W": 39, "Y": 41, "ᵊ": 42, "a": 43, "b": 44, "c": 45, "d": 46, "e": 47, "f": 48, "h": 50, "i": 51,
  "j": 52, "k": 53, "l": 54, "m": 55, "n": 56, "o": 57, "p": 58, "q": 59, "r": 60, "s": 61, "t": 62, "u": 63, "v": 64,
  "w": 65, "x": 66, "y": 67, "z": 68, "ɑ": 69, "ɐ": 70, "ɒ": 71, "æ": 72, "β": 75, "ɔ": 76, "ɕ": 77, "ç": 78, "ɖ": 80,
  "ð": 81, "ʤ": 82, "ə": 83, "ɚ": 85, "ɛ": 86, "ɜ": 87, "ɟ": 90, "ɡ": 92, "ɥ": 99, "ɨ": 101, "ɪ": 102, "ʝ": 103,
  "ɯ": 110, "ɰ": 111, "ŋ": 112, "ɳ": 113, "ɲ": 114, "ɴ": 115, "ø": 116, "ɸ": 118, "θ": 119, "œ": 120, "ɹ": 123,
  "ɾ": 125, "ɻ": 126, "ʁ": 128, "ʂ": 130, "ʃ": 131, "ʈ": 132, "ʧ": 133, "ʊ": 135, "ʋ": 136, "ʌ": 138, "ɣ": 139,
  "ɤ": 140, "χ": 142, "ʎ": 143, "ʒ": 147, "ʔ": 148, "ˈ": 156, "ˌ": 157, "ː": 158, "ʰ": 162, "ʲ": 164, "↓": 169,
  "→": 171, "↗": 172, "↘": 173, "ᵻ": 177,
};

class StyleOrtEngine extends Engine {
  files() {
    const c = this.cfg.src;
    const list = [{ url: c.modelUrl, label: "Model weights", bytes: c.modelBytes }];
    if (c.voicesUrl) list.push({ url: c.voicesUrl, label: "Voice pack", bytes: c.voicesBytes });
    (c.voiceFiles || []).forEach((v) => list.push({ url: v.url, label: `Voice ${v.id}`, bytes: 522240 }));
    return list;
  }

  async load(onStatus) {
    const c = this.cfg.src;
    onStatus?.("Reading voices…");
    if (c.voicesUrl) {
      this.voiceData = await loadNpzVoices(await cacheBuffer(c.voicesUrl));
    } else {
      this.voiceData = {};
      for (const v of c.voiceFiles) {
        this.voiceData[v.id] = { data: new Float32Array(await cacheBuffer(v.url)), shape: [510, 256] };
      }
    }
    onStatus?.("Starting engine…");
    this.rpc?.terminate();
    this.rpc = new RPC("ort-worker.js");
    await this.rpc.call("init", { cacheName: CACHE_NAME, modelUrl: c.modelUrl, trimTail: c.kind === "kitten" });
    this.backend = "WASM";
    await getPhonemizer().catch(() => {});
    return this.cfg.voiceList(Object.keys(this.voiceData));
  }

  async speak(text, { voice, speed }, onProgress) {
    const c = this.cfg.src;
    const vd = this.voiceData[voice];
    if (!vd) throw new Error("That voice is not available.");
    const dim = vd.shape[1] || 256;
    const isKokoro = c.kind === "kokoro";
    const lang = isKokoro && voice.startsWith("b") ? "en-gb" : "en-us";
    const eff = speed * (c.speedPriors?.[voice] ?? 1);
    const chunks = chunkSentences(text);
    const parts = [];
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.({ label: chunks.length > 1 ? `Sentence ${i + 1} of ${chunks.length}` : "Synthesizing", step: i, total: chunks.length });
      const chunk = withEndMark(chunks[i]);
      const raw = await phonemizeKeepingPunct(chunk, lang);
      const cleaned = (raw.match(TOKEN_RE) || []).join(" ");
      let ids;
      if (isKokoro) {
        ids = [0];
        for (const ch of cleaned) if (KOKORO_VOCAB[ch] !== undefined) ids.push(KOKORO_VOCAB[ch]);
        ids.push(0);
        ids = ids.slice(0, 510);
      } else {
        ids = [0];
        for (const ch of cleaned) if (IPA_SYMBOLS[ch] !== undefined) ids.push(IPA_SYMBOLS[ch]);
        ids.push(10, 0);
      }
      if (ids.length <= 2) continue;
      const refId = Math.min(isKokoro ? ids.length : chunk.length, vd.shape[0] - 1);
      const style = vd.data.slice(refId * dim, (refId + 1) * dim);
      const res = await this.rpc.call("infer", { inputIds: ids, style, styleDim: dim, speed: eff });
      parts.push(new Float32Array(res.audio));
    }
    if (!parts.length) throw new Error("Couldn't turn that text into speech. Try plain words.");
    return { samples: concat(parts), sampleRate: 24000 };
  }

  dispose() { this.rpc?.terminate(); this.rpc = null; }
}

function concat(parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ───────────── Phonon 31M (phonon-tts, WASM / WebGPU) ───────────── */

class PhononEngine extends Engine {
  get flag() { return "vs.installed.phonon"; }
  files() { return []; }
  async isInstalled() { return localStorage.getItem(this.flag) === "1"; }

  async _boot(onProgress) {
    if (this.tts) return;
    const mod = await import("./vendor/phonon-tts/index.js");
    this.mod = mod;
    const seen = new Map();
    const declared = 66e6;
    const t0 = performance.now();
    const win = [];
    const emit = (label) => {
      const now = performance.now();
      let loaded = 0, total = 0;
      for (const v of seen.values()) { loaded += v.loaded; total += Math.max(v.total, v.loaded); }
      total = Math.max(total, declared);
      win.push([now, loaded]);
      while (win.length > 2 && now - win[0][0] > 2500) win.shift();
      const dt = (now - win[0][0]) / 1000;
      const speed = dt > 0.3 ? (loaded - win[0][1]) / dt : 0;
      onProgress?.({ loaded, total, pct: Math.min(99, (loaded / total) * 100), speed,
        eta: speed > 1000 ? (total - loaded) / speed : null, label, elapsed: (now - t0) / 1000 });
    };
    const opts = {
      lang: "en", quant: "q8", threads: 1, cache: true,
      onProgress: ({ file, loaded, total }) => { seen.set(file, { loaded, total: total || loaded }); emit(String(file).split("/").pop()); },
    };
    try {
      this.tts = await mod.PhononTTS.load({ ...opts, device: "auto" });
    } catch (e) {
      console.warn("Phonon: auto device failed, retrying on CPU", e);
      this.tts = await mod.PhononTTS.load({ ...opts, device: "cpu" });
    }
    this.backend = this.tts.device === "webgpu" ? "WebGPU" : "WASM";
    localStorage.setItem(this.flag, "1");
  }

  async install(onProgress) { await this._boot(onProgress); }

  async load(onStatus, onProgress) {
    onStatus?.("Starting engine…");
    await this._boot(onProgress);
    return (this.tts.voices || ["default"]).map((v) => ({ id: v, name: v === "default" ? "Phonon voice" : v, group: "Voices" }));
  }

  async speak(text, { voice, extras }, onProgress) {
    const parts = [];
    let secs = 0;
    const stream = this.tts.stream(text, { voice, temperature: extras?.temp ?? 0.3 });
    for await (const pcm of stream) {
      parts.push(pcm);
      secs += pcm.length / this.tts.sampleRate;
      onProgress?.({ label: `Generated ${secs.toFixed(1)} s of audio` });
    }
    if (!parts.length) throw new Error("No audio was generated for that text.");
    return { samples: concat(parts), sampleRate: this.tts.sampleRate };
  }

  async uninstall() {
    this.dispose();
    try { await this.mod?.clearCache?.() ?? (await import("./vendor/phonon-tts/index.js")).clearCache?.(); } catch { /* ignore */ }
    localStorage.removeItem(this.flag);
  }

  dispose() { try { this.tts?.dispose?.(); } catch { /* ignore */ } this.tts = null; }
}

/* ───────────── tiny-voca (Pyodide front end + ONNX) ───────────── */

const TV_REPO = `${HF}/n4ze3m/tiny-voca/resolve/main`;
const TV_DZ = "https://cdn.jsdelivr.net/gh/n4ze3m/dizione@8cd889e4de7be6bd1dd2e6891344a0729fa14dd4/src/dizione";
const TV_DZ_FILES = [
  "__init__.py", "__main__.py", "align.py", "convert.py", "engine.py", "g2p.py", "homographs.py", "morphology.py",
  "normalize.py", "sentence.py", "symbols.py", "tables.py", "data/abbreviations.txt", "data/chat.txt", "data/endings.txt",
  "data/exceptions.txt", "data/function_words.txt", "data/homograph_fixes.txt", "data/homograph_rules.txt",
  "data/letters.txt", "data/phrases.txt", "data/units.txt",
];
const TV_DATA = [["lexicon.tsv", 3454357], ["lexicon.json", 245], ["align.json", 29729], ["g2p.json", 834], ["g2p.npz", 1840104], ["homographs.json", 51956], ["sources.json", 213]];

class TinyVocaEngine extends Engine {
  files() {
    return [
      { url: `${TV_REPO}/onnx/model.onnx`, label: "Synthesizer model", bytes: 21386372 },
      { url: `${TV_REPO}/config.json`, label: "Config", bytes: 2129 },
      ...TV_DATA.map(([n, b]) => ({ url: `${TV_REPO}/phonemizer/${n}`, label: `Phonemizer data: ${n}`, bytes: b })),
      ...TV_DZ_FILES.map((n) => ({ url: `${TV_DZ}/${n}`, label: "Phonemizer code", bytes: 6000 })),
    ];
  }

  async load(onStatus) {
    this.rpc?.terminate();
    this.rpc = new RPC("tinyvoca-worker.js" + (IS_MOBILE ? "?lite=1" : ""));
    this.rpc.onStatus = (m) => onStatus?.(m.message);
    const r = await this.rpc.call("load", { cacheName: CACHE_NAME });
    this.backend = r.ep === "webgpu" ? "WebGPU" : "WASM";
    return r.voices.map((v) => ({ id: v, name: v === "F2" ? "Fiona" : "Marcus", group: v === "F2" ? "Female" : "Male" }));
  }

  async speak(text, { voice, speed }, onProgress) {
    const r = await this.rpc.call("speak", { text, voice, speed }, {
      onEvent: (m) => onProgress?.({ label: m.total > 1 ? `Sentence ${m.step} of ${m.total}` : "Synthesizing", step: m.step, total: m.total }),
    });
    return { samples: new Float32Array(r.audio), sampleRate: r.sampleRate };
  }

  dispose() { this.rpc?.terminate(); this.rpc = null; }
}

/* ───────────── Supertonic 3 ───────────── */

const ST_BASE = `${HF}/Supertone/supertonic-3/resolve/main`;
const ST_VOICES = ["F1", "F2", "F3", "F4", "F5", "M1", "M2", "M3", "M4", "M5"];
export const ST_LANGS = ["en","ko","ja","ar","bg","cs","da","de","el","es","et","fi","fr","hi","hr","hu","id","it","lt","lv","nl","pl","pt","ro","ru","sk","sl","sv","tr","uk","vi"];

class SupertonicEngine extends Engine {
  files() {
    return [
      { url: `${ST_BASE}/onnx/vector_estimator.onnx`, label: "Denoiser network", bytes: 256534781 },
      { url: `${ST_BASE}/onnx/vocoder.onnx`, label: "Vocoder", bytes: 101424195 },
      { url: `${ST_BASE}/onnx/text_encoder.onnx`, label: "Text encoder", bytes: 36416150 },
      { url: `${ST_BASE}/onnx/duration_predictor.onnx`, label: "Duration predictor", bytes: 3700147 },
      { url: `${ST_BASE}/onnx/tts.json`, label: "Config", bytes: 8253 },
      { url: `${ST_BASE}/onnx/unicode_indexer.json`, label: "Tokenizer", bytes: 277676 },
      ...ST_VOICES.map((v) => ({ url: `${ST_BASE}/voice_styles/${v}.json`, label: `Voice ${v}`, bytes: 292000 })),
    ];
  }

  async load(onStatus) {
    this.rpc?.terminate();
    this.rpc = new RPC("supertonic-worker.js");
    this.rpc.onStatus = (m) => onStatus?.(m.message);
    onStatus?.("Starting engine…");
    const r = await this.rpc.call("init", { cacheName: CACHE_NAME, base: ST_BASE, allowGpu: true });
    this.backend = r.ep === "webgpu" ? "WebGPU" : "WASM";
    return ST_VOICES.map((v, i) => ({
      id: v, name: ["Aria", "Bella", "Clara", "Dana", "Elena", "Mason", "Noah", "Owen", "Peter", "Ryan"][i],
      group: v.startsWith("F") ? "Female" : "Male",
    }));
  }

  async speak(text, { voice, speed, extras }, onProgress) {
    const r = await this.rpc.call("speak", { text, voice, speed, lang: extras?.lang || "en", steps: extras?.steps || 5 }, {
      onEvent: (m) => onProgress?.({
        label: `${m.chunks > 1 ? `Part ${m.chunk}/${m.chunks} · ` : ""}Denoising step ${m.step}/${m.total}`,
        step: (m.chunk - 1) * m.total + m.step, total: m.chunks * m.total,
      }),
    });
    return { samples: new Float32Array(r.audio), sampleRate: r.sampleRate };
  }

  dispose() { this.rpc?.terminate(); this.rpc = null; }
}

/* ───────────── Inflect Nano v2 ───────────── */

const IF_BASE = `${HF}/owensong/Inflect-Nano-v2-ONNX/resolve/main/onnx`;
const IF_SYMBOLS = (() => {
  const s = ["_", ...';:,.!?¡¿—…"«»“” ', ..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    ..."ɑɐɒæɓʙβɔɕçɗɖðʤəɘɚɛɜɝɞɟʄɡɠɢʛɦɧħɥʜɨɪʝɭɬɫɮʟɱɯɰŋɳɲɴøɵɸθœɶʘɹɺɾɻʀʁɽʂʃʈʧʉʊʋⱱʌɣɤʍχʎʏʑʐʒʔʡʕʢǀǁǂǃˈˌːˑʼʴʰʱʲʷˠˤ˞↓↑→↗↘'̩'ᵻ"];
  const m = Object.create(null);
  s.forEach((c, i) => { if (!(c in m)) m[c] = i; });
  return m;
})();
const IF_OVERRIDES = [["sˈæskɐtʃˌuːən", "sɐskˈætʃəwən"], ["flʊɹɹˈɛsənt", "flʊˈɹɛsənt"]];
const PAUSE = { "?": 0.28, "!": 0.24, ".": 0.22, ";": 0.16, ":": 0.13, ",": 0.09 };

class InflectEngine extends Engine {
  files() {
    return [
      { url: `${IF_BASE}/decode.onnx`, label: "Waveform decoder", bytes: 12570009 },
      { url: `${IF_BASE}/duration.onnx`, label: "Duration model", bytes: 3636541 },
    ];
  }

  async load(onStatus) {
    onStatus?.("Starting engine…");
    this.rpc?.terminate();
    this.rpc = new RPC("inflect-worker.js");
    await this.rpc.call("init", { cacheName: CACHE_NAME, durationUrl: `${IF_BASE}/duration.onnx`, decodeUrl: `${IF_BASE}/decode.onnx` });
    await getPhonemizer().catch(() => {});
    this.backend = "WASM";
    return [{ id: "default", name: "Inflect voice", group: "Voices" }];
  }

  async speak(text, { speed, extras }, onProgress) {
    const chunks = chunkSentences(inflectNormalize(text), 280);
    const parts = [];
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.({ label: chunks.length > 1 ? `Sentence ${i + 1} of ${chunks.length}` : "Synthesizing", step: i, total: chunks.length });
      let ph = await phonemizeKeepingPunct(chunks[i], "en-us");
      for (const [a, b] of IF_OVERRIDES) ph = ph.replace(a, b);
      ph = ph.replace(/\s+/g, " ").trim();
      const seq = [...ph].filter((c) => IF_SYMBOLS[c] !== undefined).map((c) => IF_SYMBOLS[c]);
      if (!seq.length) continue;
      const tokens = new Array(seq.length * 2 + 1).fill(0);
      seq.forEach((id, k) => { tokens[k * 2 + 1] = id; });
      const r = await this.rpc.call("infer", { tokens, speed, variation: extras?.variation ?? 0.667 });
      if (parts.length) parts.push(new Float32Array(Math.round(24000 * (PAUSE[chunks[i - 1].trim().slice(-1)] ?? 0.08))));
      parts.push(new Float32Array(r.audio));
    }
    if (!parts.length) throw new Error("Couldn't turn that text into speech. Try plain English words.");
    const out = concat(parts);
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
    return { samples: out, sampleRate: 24000 };
  }

  dispose() { this.rpc?.terminate(); this.rpc = null; }
}

/* ───────────────────────── registry ───────────────────────── */

const KITTEN_VOICES = {
  "expr-voice-2-f": ["Bella", "Female"], "expr-voice-2-m": ["Jasper", "Male"], "expr-voice-3-f": ["Luna", "Female"],
  "expr-voice-3-m": ["Bruno", "Male"], "expr-voice-4-f": ["Rosie", "Female"], "expr-voice-4-m": ["Hugo", "Male"],
  "expr-voice-5-f": ["Kiki", "Female"], "expr-voice-5-m": ["Leo", "Male"],
};
const KITTEN_PRIORS = { "expr-voice-2-f": 0.8, "expr-voice-2-m": 0.8, "expr-voice-3-m": 0.8, "expr-voice-3-f": 0.8, "expr-voice-4-m": 0.9, "expr-voice-4-f": 0.8, "expr-voice-5-m": 0.8, "expr-voice-5-f": 0.8 };
const kittenVoiceList = (keys) => keys.filter((k) => KITTEN_VOICES[k]).sort((a, b) => KITTEN_VOICES[a][0].localeCompare(KITTEN_VOICES[b][0]))
  .map((k) => ({ id: k, name: KITTEN_VOICES[k][0], group: KITTEN_VOICES[k][1] }));

const KOKORO_IDS = [
  "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
  "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa",
  "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis",
];
const KOKORO_GROUP = { af: "American · Female", am: "American · Male", bf: "British · Female", bm: "British · Male" };
const kokoroVoiceList = (keys) => keys.map((k) => ({ id: k, name: k.slice(3).replace(/^./, (c) => c.toUpperCase()), group: KOKORO_GROUP[k.slice(0, 2)] || "Voices" }));

const KITTEN_HF = (repo, file) => ({ modelUrl: `${HF}/KittenML/${repo}/resolve/main/${file}`, voicesUrl: `${HF}/KittenML/${repo}/resolve/main/voices.npz`, voicesBytes: 3278902 });

const langName = (code) => { try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || code; } catch { return code; } };

export const MODELS = [
  {
    id: "kokoro", Engine: StyleOrtEngine, title: "Kokoro", short: "Kokoro", by: "hexgrad", params: "82M", size: 107e6,
    tag: "Natural", blurb: "Warm, natural English voices. 28 voices, US & UK.",
    logo: "assets/logos/kokoro.webp", logoBg: "#000000", license: "Apache-2.0", link: `${HF}/onnx-community/Kokoro-82M-v1.0-ONNX`,
    defaults: { voice: "af_heart", speed: 1 },
    src: {
      kind: "kokoro", modelUrl: `${HF}/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx`, modelBytes: 92361116,
      voiceFiles: KOKORO_IDS.map((id) => ({ id, url: `${HF}/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/${id}.bin` })),
    },
    voiceList: kokoroVoiceList, extras: [],
  },
  {
    id: "supertonic", Engine: SupertonicEngine, title: "Supertonic 3", short: "Supertonic", by: "Supertone", params: "99M", size: 400e6,
    tag: "31 languages", blurb: "Fast, expressive and multilingual. Large download — best on desktop.",
    logo: "assets/logos/supertone.webp", logoBg: "#005CFE", license: "OpenRAIL", link: `${HF}/Supertone/supertonic-3`, heavy: true, desktopOnly: true,
    defaults: { voice: "F1", speed: 1.05 },
    voiceList: null,
    extras: [
      { id: "lang", type: "select", label: "Language", default: "en", options: ST_LANGS.map((c) => ({ v: c, l: `${langName(c)} (${c})` })) },
      { id: "steps", type: "range", label: "Quality steps", min: 2, max: 12, step: 1, default: 5, hint: "More steps sound cleaner but take longer", ends: ["Faster", "Cleaner"], fmt: (v) => `${v}` },
    ],
  },
  {
    id: "phonon", Engine: PhononEngine, title: "Phonon 31M", short: "Phonon", by: "Gradium", params: "31M", size: 66e6,
    tag: "Studio quality", blurb: "Expressive English voice from Gradium, tuned for on-device use.",
    logo: "assets/logos/gradium.webp", logoBg: "#000000", license: "Apache-2.0", link: `${HF}/gradium/phonon-31m-en`, noSpeed: true,
    defaults: { voice: "default", speed: 1 },
    voiceList: null,
    extras: [{ id: "temp", type: "range", label: "Expressiveness", min: 0, max: 1, step: 0.05, default: 0.3, hint: "How much the delivery varies from sentence to sentence", ends: ["Steady", "Expressive"], fmt: (v) => (+v).toFixed(2) }],
  },
  {
    id: "kitten-mini", Engine: StyleOrtEngine, title: "Kitten TTS Mini", short: "Kitten Mini", by: "KittenML", params: "80M", size: 82e6,
    tag: "Higher quality", blurb: "The best-sounding Kitten. Eight voices.",
    logo: "assets/logos/kitten.webp", logoBg: "#FEFEFE", family: "kitten", license: "Apache-2.0", link: `${HF}/KittenML/kitten-tts-mini-0.8`,
    defaults: { voice: "expr-voice-2-f", speed: 1 },
    src: { kind: "kitten", ...KITTEN_HF("kitten-tts-mini-0.8", "kitten_tts_mini_v0_8.onnx"), modelBytes: 78268016, speedPriors: {} },
    voiceList: kittenVoiceList, extras: [],
  },
  {
    id: "kitten-micro", Engine: StyleOrtEngine, title: "Kitten TTS Micro", short: "Kitten Micro", by: "KittenML", params: "40M", size: 45e6,
    tag: "Balanced", blurb: "Great quality at a small size. Eight voices.",
    logo: "assets/logos/kitten.webp", logoBg: "#FEFEFE", family: "kitten", license: "Apache-2.0", link: `${HF}/KittenML/kitten-tts-micro-0.8`,
    defaults: { voice: "expr-voice-2-f", speed: 1 },
    src: { kind: "kitten", ...KITTEN_HF("kitten-tts-micro-0.8", "kitten_tts_micro_v0_8.onnx"), modelBytes: 41384970, speedPriors: {} },
    voiceList: kittenVoiceList, extras: [],
  },
  {
    id: "kitten-nano", Engine: StyleOrtEngine, title: "Kitten TTS Nano", short: "Kitten Nano", by: "KittenML", params: "15M", size: 28e6,
    tag: "Light", blurb: "Small and quick. Eight voices in 28 MB.",
    logo: "assets/logos/kitten.webp", logoBg: "#FEFEFE", family: "kitten", license: "Apache-2.0", link: `${HF}/KittenML/kitten-tts-nano-0.8-int8`,
    defaults: { voice: "expr-voice-2-f", speed: 1 },
    src: { kind: "kitten", ...KITTEN_HF("kitten-tts-nano-0.8-int8", "kitten_tts_nano_v0_8.onnx"), modelBytes: 24369971, speedPriors: KITTEN_PRIORS },
    voiceList: kittenVoiceList, extras: [],
  },
  {
    id: "tiny-voca", Engine: TinyVocaEngine, title: "Tiny Voca", short: "Tiny Voca", by: "n4ze3m", params: "4.5M", size: 27e6,
    tag: "Fastest", blurb: "4.5M parameters, two English voices. The quickest model here.",
    logo: "assets/logos/tiny-voca.svg", logoBg: "#E2531F", license: "Apache-2.0", link: `${HF}/n4ze3m/tiny-voca`,
    defaults: { voice: "F2", speed: 1 },
    voiceList: null, extras: [],
  },
  {
    id: "inflect-nano", Engine: InflectEngine, title: "Inflect Nano v2", short: "Inflect Nano", by: "owensong", params: "4M", size: 16.3e6,
    tag: "Experimental", blurb: "Very new 4M-parameter English model. Single voice.",
    logo: "assets/logos/inflect.svg", logoBg: "#ECE8DE", license: "Apache-2.0", link: `${HF}/owensong/Inflect-Nano-v2-ONNX`,
    defaults: { voice: "default", speed: 1 },
    voiceList: null,
    extras: [{ id: "variation", type: "range", label: "Variation", min: 0, max: 1, step: 0.05, default: 0.667, hint: "How much each read differs from the last", ends: ["Consistent", "Varied"], fmt: (v) => (+v).toFixed(2) }],
  },
];

export const getModel = (id) => MODELS.find((m) => m.id === id);
export const createEngine = (model) => new model.Engine(model);
