"use strict";
/*
 * Inflect-Nano-v2 worker (https://huggingface.co/owensong/Inflect-Nano-v2-ONNX, Apache-2.0).
 * Two graphs: duration.onnx (tokens -> aligned acoustic distribution) and
 * decode.onnx (distribution + noise -> 24 kHz waveform).
 * Mirrors onnx/inference_onnx.py from the model repo. Tokenisation happens on the page.
 */
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
importScripts(ORT_BASE + "ort.min.js");
ort.env.wasm.wasmPaths = ORT_BASE;
ort.env.wasm.numThreads = self.crossOriginIsolated ? 4 : 1;

let dur = null;
let dec = null;

async function fromCache(cacheName, url) {
  const res = await (await caches.open(cacheName)).match(url);
  if (!res) throw new Error("A model file is missing from local storage. Please download the model again.");
  return new Uint8Array(await res.arrayBuffer());
}

function gaussian(n) {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = Math.sqrt(-2 * Math.log(Math.max(1e-7, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
  }
  return a;
}

function edgeFade(w, sr, ms) {
  const frames = Math.min(Math.round(sr * ms / 1000), w.length >> 1);
  for (let i = 0; i < frames; i++) {
    const k = frames > 1 ? i / (frames - 1) : 1;
    w[i] *= k;
    w[w.length - 1 - i] *= k;
  }
  return w;
}

self.onmessage = async (e) => {
  const { type, id } = e.data;
  try {
    if (type === "init") {
      const opts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
      dur = await ort.InferenceSession.create(await fromCache(e.data.cacheName, e.data.durationUrl), opts);
      dec = await ort.InferenceSession.create(await fromCache(e.data.cacheName, e.data.decodeUrl), opts);
      self.postMessage({ type: "done", id });
    } else if (type === "infer") {
      const { tokens, speed, variation } = e.data;
      const n = tokens.length;
      const ids = new BigInt64Array(n);
      for (let i = 0; i < n; i++) ids[i] = BigInt(tokens[i]);
      const d = await dur.run({
        tokens: new ort.Tensor("int64", ids, [1, n]),
        lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(n)]), [1]),
        length_scale: new ort.Tensor("float32", Float32Array.from([1 / speed]), []),
      });
      const m = d.m_p_exp;
      const out = await dec.run({
        m_p_exp: m,
        logs_p_exp: d.logs_p_exp,
        y_mask: d.y_mask,
        zp_noise: new ort.Tensor("float32", gaussian(m.data.length), m.dims),
        noise_scale: new ort.Tensor("float32", Float32Array.from([variation]), []),
      });
      const wav = Float32Array.from(out.waveform.data);
      for (let i = 0; i < wav.length; i++) if (!Number.isFinite(wav[i])) throw new Error("The model produced invalid audio.");
      edgeFade(wav, 24000, 5);
      self.postMessage({ type: "done", id, audio: wav.buffer }, [wav.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: "error", id, error: String((err && err.message) || err) });
  }
};
