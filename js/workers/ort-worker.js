"use strict";
/*
 * Style-vector TTS worker (Kitten TTS 0.8, Kokoro): one ONNX graph that takes
 * phoneme ids + a style vector + speed and returns a 24 kHz waveform.
 * The model bytes are read straight from the Cache API so the main thread never
 * holds a second copy of them.
 */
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

const ready = rtOrt("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/", "ort.min.js", "jsep").then(() => {
  ort.env.wasm.numThreads = 1;   // blob-loaded runtime: keep it single-threaded (GitHub Pages is not cross-origin isolated anyway)
  ort.env.wasm.simd = true;
});

let session = null;
let trimTail = true;

async function fromCache(cacheName, url) {
  const cache = await caches.open(cacheName);
  const res = await cache.match(url);
  if (!res) throw new Error("The model file is missing from local storage. Please download it again.");
  return new Uint8Array(await res.arrayBuffer());
}

self.onmessage = async (e) => {
  const { type, id } = e.data || {};
  try {
    await ready;
    if (type === "init") {
      trimTail = e.data.trimTail !== false;
      const bytes = await fromCache(e.data.cacheName, e.data.modelUrl);
      session = await ort.InferenceSession.create(bytes, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      self.postMessage({ type: "done", id });
    } else if (type === "infer") {
      if (!session) throw new Error("The engine is not initialised.");
      const { inputIds, style, styleDim, speed } = e.data;

      const idsBig = new BigInt64Array(inputIds.length);
      for (let i = 0; i < inputIds.length; i++) idsBig[i] = BigInt(inputIds[i]);

      const names = session.inputNames;
      const feeds = {};
      const idsTensor = new ort.Tensor("int64", idsBig, [1, inputIds.length]);
      const styleTensor = new ort.Tensor("float32", new Float32Array(style), [1, styleDim]);
      const speedTensor = new ort.Tensor("float32", new Float32Array([speed]), [1]);

      feeds[names.includes("input_ids") ? "input_ids" : names.includes("tokens") ? "tokens" : names[0]] = idsTensor;
      feeds[names.includes("style") ? "style" : names.includes("ref_s") ? "ref_s" : names[1]] = styleTensor;
      feeds[names.includes("speed") ? "speed" : names[2]] = speedTensor;

      const outputs = await session.run(feeds);
      const raw = outputs[session.outputNames[0]].data;

      let bad = false;
      for (let i = 0; i < raw.length; i++) if (Number.isNaN(raw[i])) { bad = true; break; }
      if (bad) throw new Error("The model produced invalid audio for this input.");

      const trimmed = trimTail && raw.length > 24000 ? raw.subarray(0, raw.length - 5000) : raw;
      const out = new Float32Array(trimmed);
      self.postMessage({ type: "done", id, audio: out.buffer }, [out.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: "error", id, error: (err && err.message) || String(err) });
  }
};
