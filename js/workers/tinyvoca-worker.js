"use strict";
/*
 * tiny-voca worker (4.5M params, Apache-2.0, https://huggingface.co/n4ze3m/tiny-voca).
 *
 * tiny-voca's text front end ("dizione") exists only as a Python package, so, as the
 * model authors do in their own browser demo, it runs under Pyodide. The synthesizer
 * graph runs in onnxruntime-web (WebGPU if it works, WASM otherwise).
 * All model/data files are read from the Cache API (the page downloads them with a
 * live progress bar before this worker starts).
 */
const HF_REPO = "https://huggingface.co/n4ze3m/tiny-voca/resolve/main";
const DIZIONE_COMMIT = "8cd889e4de7be6bd1dd2e6891344a0729fa14dd4";
const DIZIONE_CDN = `https://cdn.jsdelivr.net/gh/n4ze3m/dizione@${DIZIONE_COMMIT}/src/dizione`;
const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";

const SAMPLE_RATE = 24000;
const MAX_TOKENS = 500;       // the graph reads one utterance of up to 512 tokens
const PEAK = 0.99;            // the model can peak above 1.0 (model card)

const DIZIONE_FILES = [
  "__init__.py", "__main__.py", "align.py", "convert.py", "engine.py", "g2p.py",
  "homographs.py", "morphology.py", "normalize.py", "sentence.py", "symbols.py", "tables.py",
  "data/abbreviations.txt", "data/chat.txt", "data/endings.txt", "data/exceptions.txt",
  "data/function_words.txt", "data/homograph_fixes.txt", "data/homograph_rules.txt",
  "data/letters.txt", "data/phrases.txt", "data/units.txt",
];
const DATA_FILES = ["lexicon.tsv", "lexicon.json", "align.json", "g2p.json", "g2p.npz", "homographs.json", "sources.json"];

// On phones (?lite=1) use the plain WASM build: no WebGPU, and half the runtime size (15 MB vs 30 MB),
// which matters because Python (Pyodide) is already loaded in this same worker.
const LITE = new URLSearchParams(self.location.search).has("lite");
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
const PY_SCRIPTS = new Map();   // Pyodide calls importScripts() itself, synchronously: hand it the cached copy
const rtImportScripts = self.importScripts.bind(self);
self.importScripts = (...us) => rtImportScripts(...us.map((u) => PY_SCRIPTS.get(String(u)) || u));
self.fetch = (input, init) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return u.startsWith(PYODIDE_BASE) ? rtGet(u) : rtNet(input, init);
};
const ready = (async () => {
  await rtOrt(ORT_BASE, LITE ? "ort.wasm.min.js" : "ort.webgpu.min.js", LITE ? "" : "asyncify");
  ort.env.wasm.numThreads = 1;
  await rtImport(PYODIDE_BASE + "pyodide.js");
  PY_SCRIPTS.set(PYODIDE_BASE + "pyodide.asm.js", await rtURL(PYODIDE_BASE + "pyodide.asm.js", "text/javascript"));
})();

let cacheName = "";
let session = null;
let phonemizeFn = null;
let config = null;
let ep = "wasm";
let latest = 0;

const status = (message, progress) => self.postMessage({ type: "status", message, progress });

async function cachedBytes(url) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  cache.put(url, new Response(bytes.slice(0))).catch(() => {});
  return bytes;
}

/* ---------- text handling ---------- */

const ABBR = /(?:\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|no|inc|ltd|co|e\.g|i\.e|a\.m|p\.m)|\b[A-Z])\.$/i;

function sentences(text) {
  const raw = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?…]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/);
  const out = [];
  let cur = "";
  for (const piece of raw) {
    cur = cur ? cur + " " + piece : piece;
    if (!ABBR.test(cur)) { out.push(cur); cur = ""; }
  }
  if (cur) out.push(cur);
  return out.filter((s) => /[\p{L}\p{N}]/u.test(s));
}

function ensureEnd(s) {
  const t = s.trim();
  return /[.!?…,;:]["'”’)\]]*$/.test(t) ? t : t + ".";
}

function splitSmaller(piece) {
  const clauses = piece.split(/(?<=[,;:—])\s+/);
  if (clauses.length > 1) return clauses;
  const words = piece.split(" ");
  if (words.length < 2) return [];
  const half = Math.ceil(words.length / 2);
  return [words.slice(0, half).join(" "), words.slice(half).join(" ")];
}

function phonemize(piece) {
  try { return JSON.parse(phonemizeFn(piece)); } catch { return null; }
}

function collect(piece, out) {
  const ph = phonemize(ensureEnd(piece));
  if (!ph) return;
  if (ph.ids.length <= MAX_TOKENS) { out.push(ph); return; }
  const parts = splitSmaller(piece);
  if (!parts.length) throw new Error("A single word in the text is too long to read.");
  for (const p of parts) collect(p, out);
}

function limitPeak(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  if (m > PEAK) { const k = PEAK / m; for (let i = 0; i < a.length; i++) a[i] *= k; }
  return a;
}

/* ---------- synthesis ---------- */

async function run(ph, voiceId, speed) {
  const n = ph.ids.length;
  const ints = (arr) => new ort.Tensor("int64", BigInt64Array.from(arr, BigInt), [1, n]);
  const f1 = (v) => new ort.Tensor("float32", Float32Array.from([v]), [1]);
  const out = await session.run({
    tokens: ints(ph.ids),
    stress: ints(ph.stress),
    voice: new ort.Tensor("int64", BigInt64Array.from([BigInt(voiceId)]), [1]),
    speed: f1(speed),
    pitch_shift: f1(0),
    pitch_range: f1(1),
  });
  const audio = out.audio.data;
  for (let i = 0; i < audio.length; i++) if (!Number.isFinite(audio[i])) throw new Error("The model produced invalid audio.");
  return audio;
}

async function makeSession(bytes) {
  const warm = async () => { const ph = phonemize("Hello."); if (ph) await run(ph, 0, 1); };
  if (!LITE && self.navigator && navigator.gpu) {
    try {
      status("Starting the model on WebGPU…", 0.9);
      session = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu", "wasm"] });
      ep = "webgpu";
      await warm();
      return;
    } catch (err) {
      console.warn("WebGPU failed, using WASM:", err);
      session = null;
    }
  }
  status("Starting the model…", 0.9);
  session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  ep = "wasm";
  await warm();
}

async function load() {
  status("Reading model files…", 0.05);
  config = JSON.parse(new TextDecoder().decode(await cachedBytes(`${HF_REPO}/config.json`)));
  const modelBytes = await cachedBytes(`${HF_REPO}/onnx/model.onnx`);
  const data = [];
  for (const f of DATA_FILES) data.push(await cachedBytes(`${HF_REPO}/phonemizer/${f}`));
  const sources = [];
  for (const f of DIZIONE_FILES) sources.push(await cachedBytes(`${DIZIONE_CDN}/${f}`));

  status("Starting Python runtime (first run fetches ~12 MB)…", 0.3);
  const py = await loadPyodide({ indexURL: PYODIDE_BASE });
  status("Loading NumPy…", 0.6);
  await py.loadPackage("numpy");

  py.FS.mkdirTree("/dz-data");
  DATA_FILES.forEach((f, i) => py.FS.writeFile("/dz-data/" + f, data[i]));
  py.FS.mkdirTree("/dz-src/dizione/data");
  DIZIONE_FILES.forEach((f, i) => py.FS.writeFile("/dz-src/dizione/" + f, sources[i]));
  data.length = 0; sources.length = 0; // Python has its own copies now

  status("Warming up the phonemizer…", 0.8);
  py.runPython(`
import json, os, sys
os.environ["DIZIONE_DATA"] = "/dz-data"
sys.path.insert(0, "/dz-src")
import dizione

def phonemize_json(text):
    try:
        r = dizione.phonemize(text)
    except ValueError:
        return "null"
    return json.dumps({"ids": list(r.ids), "stress": list(r.stress)})

phonemize_json("Warm up.")
`);
  phonemizeFn = py.globals.get("phonemize_json");
  await makeSession(modelBytes);
}

async function speak(msg) {
  const pieces = [];
  for (const s of sentences(msg.text)) collect(s, pieces);
  if (!pieces.length) throw new Error("Nothing readable in that text. tiny-voca reads English only.");
  const voiceId = Math.max(0, config.voices.indexOf(msg.voice));
  const parts = [];
  for (let i = 0; i < pieces.length; i++) {
    if (msg.id !== latest) return;
    parts.push(limitPeak(await run(pieces[i], voiceId, msg.speed)).slice(0));
    self.postMessage({ type: "progress", id: msg.id, step: i + 1, total: pieces.length });
  }
  const full = new Float32Array(parts.reduce((n, a) => n + a.length, 0));
  let off = 0;
  for (const a of parts) { full.set(a, off); off += a.length; }
  limitPeak(full);
  self.postMessage({ type: "done", id: msg.id, audio: full.buffer, sampleRate: SAMPLE_RATE }, [full.buffer]);
}

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    await ready;
    if (msg.type === "load") {
      cacheName = msg.cacheName;
      await load();
      self.postMessage({ type: "ready", id: msg.id, ep, voices: config.voices });
    } else if (msg.type === "speak") {
      latest = msg.id;
      await speak(msg);
    }
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, error: String((err && err.message) || err) });
  }
};
