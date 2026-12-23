"use strict";
/*
 * Supertonic 3 worker (https://huggingface.co/Supertone/supertonic-3, ~99M params, 31 languages).
 * Pipeline: duration predictor -> text encoder -> N-step latent denoiser (vector estimator) -> vocoder.
 * Written against Supertone's public reference (supertone-inc/supertonic, web/helper.js).
 * Model files are read from the Cache API; the page downloads them with live progress first.
 */
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
/* Offline: the CDN runtime (ONNX Runtime, Pyodide) is kept in our own cache and read from there as blob URLs,
   so the engine starts with no connection, also in Safari, whose service worker never sees a worker's module imports. */
const RT_CACHE = "vs-runtime";
const rtNet = self.fetch.bind(self);
async function rtGet(url) {
  const cache = await caches.open(RT_CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  let res;
  try { res = await rtNet(url, { mode: "cors", credentials: "omit" }); } catch { res = null; }
  if (!res || !res.ok) throw new Error("This voice needs an internet connection once more to finish setting up. After that it works offline.");
  await cache.put(url, res.clone()).catch(() => {});
  return res;
}
async function rtURL(url, type) {
  const b = await (await rtGet(url)).blob();
  return URL.createObjectURL(b.type === type ? b : new Blob([b], { type }));
}
async function rtImport(...urls) {
  const us = [];
  for (const u of urls) us.push(await rtURL(u, "text/javascript"));
  importScripts(...us);
}
/** Load an ONNX Runtime build and point it at its own wasm pair ("jsep" for ort.min.js, "" for ort.wasm.min.js, "asyncify" for ort.webgpu.min.js). */
async function rtOrt(base, script, pair) {
  await rtImport(base + script);
  const n = base + "ort-wasm-simd-threaded" + (pair ? "." + pair : "");
  ort.env.wasm.wasmPaths = { mjs: await rtURL(n + ".mjs", "text/javascript"), wasm: await rtURL(n + ".wasm", "application/wasm") };
}
const ready = rtOrt(ORT_BASE, "ort.webgpu.min.js", "asyncify").then(() => { ort.env.wasm.numThreads = 1; });

const LANGS = ["en","ko","ja","ar","bg","cs","da","de","el","es","et","fi","fr","hi","hr","hu","id","it","lt","lv","nl","pl","pt","ro","ru","sk","sl","sv","tr","uk","vi"];

let cacheName = "";
let base = "";
let cfg = null;
let indexer = null;
let dp, te, ve, voc;
let ep = "wasm";
const styles = new Map();

async function cacheGet(url) {
  const cache = await caches.open(cacheName);
  const res = await cache.match(url);
  if (!res) throw new Error("A model file is missing from local storage. Please download the model again.");
  return res;
}

async function makeSession(name, providers) {
  const bytes = new Uint8Array(await (await cacheGet(`${base}/onnx/${name}.onnx`)).arrayBuffer());
  return ort.InferenceSession.create(bytes, { executionProviders: providers, graphOptimizationLevel: "all" });
}

async function loadAll(msg) {
  cacheName = msg.cacheName;
  base = msg.base;
  cfg = await (await cacheGet(`${base}/onnx/tts.json`)).json();
  indexer = await (await cacheGet(`${base}/onnx/unicode_indexer.json`)).json();

  const attempt = async (providers) => {
    const names = ["duration_predictor", "text_encoder", "vector_estimator", "vocoder"];
    const out = [];
    for (let i = 0; i < names.length; i++) {
      self.postMessage({ type: "status", message: `Starting ${names[i].replace("_", " ")} (${i + 1}/4)…`, progress: i / 4 });
      out.push(await makeSession(names[i], providers));
    }
    [dp, te, ve, voc] = out;
  };

  if (self.navigator && navigator.gpu && msg.allowGpu) {
    try { await attempt(["webgpu", "wasm"]); ep = "webgpu"; return; }
    catch (err) { console.warn("WebGPU failed, using WASM:", err); }
  }
  await attempt(["wasm"]);
  ep = "wasm";
}

/* ---------- text ---------- */

function preprocess(text, lang) {
  text = text.normalize("NFKD");
  text = text.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, "");
  const rep = { "–": "-", "‑": "-", "—": "-", "_": " ", "\u201C": '"', "\u201D": '"', "\u2018": "'", "\u2019": "'", "´": "'", "`": "'", "[": " ", "]": " ", "|": " ", "/": " ", "#": " ", "→": " ", "←": " " };
  for (const [k, v] of Object.entries(rep)) text = text.replaceAll(k, v);
  text = text.replace(/[♥☆♡©\\]/g, "");
  text = text.replaceAll("@", " at ").replaceAll("e.g.,", "for example, ").replaceAll("i.e.,", "that is, ");
  text = text.replace(/ ,/g, ",").replace(/ \./g, ".").replace(/ !/g, "!").replace(/ \?/g, "?").replace(/ ;/g, ";").replace(/ :/g, ":").replace(/ '/g, "'");
  while (text.includes('""')) text = text.replace('""', '"');
  while (text.includes("''")) text = text.replace("''", "'");
  text = text.replace(/\s+/g, " ").trim();
  if (!/[.!?;:,'")\]}…。」』】〉》›»]$/.test(text)) text += ".";
  return `<${lang}>${text}</${lang}>`;
}

function chunkText(text, maxLen) {
  const out = [];
  for (let para of text.trim().split(/\n\s*\n+/)) {
    para = para.trim();
    if (!para) continue;
    const sents = para.split(/(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|Ph\.D\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.|Ave\.|Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/);
    let cur = "";
    for (const s of sents) {
      if (cur.length + s.length + 1 <= maxLen) cur += (cur ? " " : "") + s;
      else { if (cur) out.push(cur.trim()); cur = s; }
    }
    if (cur) out.push(cur.trim());
  }
  return out;
}

/* ---------- voices ---------- */

async function getStyle(voice) {
  if (styles.has(voice)) return styles.get(voice);
  const j = await (await cacheGet(`${base}/voice_styles/${voice}.json`)).json();
  const mk = (o) => new ort.Tensor("float32", Float32Array.from(o.data.flat(Infinity)), o.dims);
  const s = { ttl: mk(j.style_ttl), dp: mk(j.style_dp) };
  styles.set(voice, s);
  return s;
}

/* ---------- synthesis ---------- */

function gaussian(n) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u1 = Math.max(1e-4, Math.random());
    a[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * Math.random());
  }
  return a;
}

async function inferChunk(text, lang, style, steps, speed, report) {
  const pre = preprocess(text, lang);
  const L = pre.length;
  const ids = new BigInt64Array(L);
  for (let j = 0; j < L; j++) {
    const cp = pre.codePointAt(j);
    ids[j] = BigInt(cp < indexer.length ? indexer[cp] : -1);
  }
  const idsT = new ort.Tensor("int64", ids, [1, L]);
  const maskT = new ort.Tensor("float32", new Float32Array(L).fill(1), [1, 1, L]);

  const d = await dp.run({ text_ids: idsT, style_dp: style.dp, text_mask: maskT });
  const duration = d.duration.data[0] / speed;
  const enc = await te.run({ text_ids: idsT, style_ttl: style.ttl, text_mask: maskT });
  const textEmb = enc.text_emb;

  const sr = cfg.ae.sample_rate;
  const chunkSize = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
  const latentLen = Math.floor((Math.floor(duration * sr) + chunkSize - 1) / chunkSize);
  const latentDim = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor;
  let xt = gaussian(latentDim * latentLen);
  const latentMask = new ort.Tensor("float32", new Float32Array(latentLen).fill(1), [1, 1, latentLen]);
  const total = new ort.Tensor("float32", new Float32Array([steps]), [1]);

  for (let s = 0; s < steps; s++) {
    report(s + 1, steps);
    const out = await ve.run({
      noisy_latent: new ort.Tensor("float32", xt, [1, latentDim, latentLen]),
      text_emb: textEmb,
      style_ttl: style.ttl,
      latent_mask: latentMask,
      text_mask: maskT,
      current_step: new ort.Tensor("float32", new Float32Array([s]), [1]),
      total_step: total,
    });
    xt = Float32Array.from(out.denoised_latent.data);
  }
  const v = await voc.run({ latent: new ort.Tensor("float32", xt, [1, latentDim, latentLen]) });
  return Float32Array.from(v.wav_tts.data);
}

async function speak(msg) {
  const lang = LANGS.includes(msg.lang) ? msg.lang : "en";
  const style = await getStyle(msg.voice);
  const chunks = chunkText(msg.text, lang === "ko" || lang === "ja" ? 120 : 300);
  if (!chunks.length) throw new Error("There is no text to read.");
  const sr = cfg.ae.sample_rate;
  const parts = [];
  for (let i = 0; i < chunks.length; i++) {
    const wav = await inferChunk(chunks[i], lang, style, msg.steps, msg.speed, (step, total) =>
      self.postMessage({ type: "progress", id: msg.id, chunk: i + 1, chunks: chunks.length, step, total }));
    if (i > 0) parts.push(new Float32Array(Math.floor(0.3 * sr)));
    parts.push(wav);
  }
  const full = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
  let off = 0;
  for (const a of parts) { full.set(a, off); off += a.length; }
  self.postMessage({ type: "done", id: msg.id, audio: full.buffer, sampleRate: sr }, [full.buffer]);
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    await ready;
    if (msg.type === "init") {
      await loadAll(msg);
      self.postMessage({ type: "done", id: msg.id, ep });
    } else if (msg.type === "speak") {
      await speak(msg);
    }
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, error: String((err && err.message) || err) });
  }
};
