# Ecco

**Text-to-speech that runs entirely in your browser.** Pick a voice model, download it once, and turn text into
speech on your own device, with or without an internet connection. There is no server: nothing you type is uploaded.

**Live:** https://codesxtalha.github.io/ecco/

---

## What it is

Ecco is a chat-style text-to-speech app. You type a line, and a few moments later it comes back as a playable
voice clip with a waveform, inside a conversation you can return to later. Eight open-source speech models are
available, from a 16 MB experimental model to a 400 MB multilingual one, and all of them run locally through
WebAssembly (and WebGPU where available).

It is built with plain HTML, CSS and JavaScript modules: no framework, no build step, no backend. It is hosted as a
static site on GitHub Pages and can be installed to a phone's home screen like an app.

## Why I built it

Most text-to-speech tools are cloud services: your text goes to someone else's server, you need a connection,
and there is usually a usage limit. Small open models have become good enough to run on a laptop or even a phone,
but trying them means Python, model files and command lines. Ecco puts those models behind an interface anyone
can use: open a link, pick a voice, type. After the first download it keeps working on a plane.

## Features

**Using it**
- **Conversations.** Every chat keeps its own clips. Start, rename and delete chats from the sidebar (a drawer on
  phones). Press and hold a chat (or right-click on desktop) for its options.
- **Clips you can keep.** Each result has a waveform player, plus download as WAV, regenerate, copy text and delete.
- **Voice controls on the chat bar.** One pop-up holds the voice list, language (where the model has one), speed
  and model-specific sliders such as expressiveness or quality steps. The chip shows the current voice and language.
- **Model picker.** All models in one list with size, parameters and a short description. Related models are
  grouped (Kitten Nano, Micro and Mini).
- **First-run welcome.** With no model on the device, the app opens on a short, self-scrolling shelf of
  recommended models instead of an empty chat.

**On-device and offline**
- **Works fully offline.** Once a model has run once, the app, the model and the speech runtime are all stored on
  the device. A small Wi-Fi icon in the top bar shows whether you are connected.
- **Download queue.** Queue several models; they download one after another with a progress ring and an estimate
  of time left.
- **Storage panel.** A ring shows how much browser storage is used. Models, clips and the saved app can each be
  removed one by one.
- **Export.** Settings → Data exports every chat and clip as a single ZIP (JSON plus WAV files).
- **Private.** No accounts, no analytics, no backend. Text and audio never leave the browser.

**Look and feel**
- Light, dark and automatic themes; a profile name for the greeting; autoplay on or off.
- Flat surfaces, one orange accent, a hand-drawn microphone logo, soft shadows only where something floats.
- Designed for phones first: bottom sheets, a drawer sidebar, large touch targets, safe-area aware.

## Models

| Model | Params | Download | Voices and notes | License |
|---|---|---|---|---|
| Tiny Voca | 4.5M | 27 MB | 2 English voices. The fastest model. Python phonemizer (Pyodide) | Apache-2.0 |
| Kitten TTS Nano | 15M | 28 MB | 8 voices | Apache-2.0 |
| Kitten TTS Micro | 40M | 45 MB | 8 voices | Apache-2.0 |
| Kitten TTS Mini | 80M | 82 MB | 8 voices, best-sounding Kitten | Apache-2.0 |
| Kokoro | 82M | 107 MB | 28 US and UK English voices | Apache-2.0 |
| Phonon 31M (Gradium) | 31M | 66 MB | Expressive English voice, expressiveness slider | Apache-2.0 |
| Inflect Nano v2 | 4M | 16 MB | Experimental, single voice, variation slider | Apache-2.0 |
| Supertonic 3 | 99M | 400 MB | 31 languages, quality steps. **Desktop only** (needs about 1 GB of memory) | OpenRAIL |

Sizes are one-time downloads, stored in the browser's Cache API.

## How it works

```
 page (app.js)                         Web Worker (one per engine)
 ───────────────                       ───────────────────────────
 text ──► normalise / phonemise ─────► ONNX Runtime Web (WASM / WebGPU)
                                        or Pyodide + ONNX (Tiny Voca)
 waveform player ◄── WAV ◄── trim ◄─── raw audio samples
        │
        └─► IndexedDB (chats and clips)

 Cache API:  voice-studio-v2 (model files) · vs-runtime (ONNX Runtime, Pyodide, phonemizer) · vs-shell (the app)
```

1. **Download.** Model files stream from Hugging Face straight into the Cache API, with live progress.
2. **Load.** The engine starts in a Web Worker, so the page stays smooth while the model loads and runs.
   Kokoro and Kitten use an espeak-based phonemizer; Tiny Voca runs its own Python text front end under Pyodide.
3. **Speak.** The worker returns raw audio samples. The page trims silence, encodes a WAV, draws the waveform and
   saves the clip to IndexedDB.
4. **Offline.** A service worker keeps the app itself, and each engine keeps its runtime files in its own cache.

## Engineering notes

The interesting problems were less about the models and more about making them behave inside a phone browser.

- **Offline that actually works on iPhone.** Caching the app with a service worker was not enough. The speech
  runtimes load extra code and WebAssembly from a CDN inside Web Workers, and Safari's service worker does not
  reliably serve those requests. So each engine keeps its own copy of the runtime in the Cache API and loads it
  through blob URLs, independent of the service worker. Pyodide's internal `fetch` and `importScripts` calls are
  routed through the same cache.
- **No stale code offline.** The service worker is stamped with the commit id at deploy time, so every release
  reinstalls it and re-downloads the whole app at once. Background updates are kept alive until they are saved.
  Offline therefore always runs a matching set of files, never a new page with an old engine script.
- **Phone memory limits.** iOS kills a tab that uses too much memory. The app marks a model as "starting" in
  `sessionStorage`; if the page dies and reloads with that mark still set, it switches to a lighter model already
  on the device, or waits for the user instead of crashing in a loop. Very large models are hidden on phones.
- **Instant reloads.** Voice lists and clip waveforms are cached, so a reload shows the conversation and the
  selected voice immediately while the engine starts in the background.
- **Safari rendering quirks.** Fade-in animations that start while the page is still hidden can stay frozen at
  invisible in Safari. Startup now hides the page with opacity and holds all entrance animations until it is shown.
- **The Safari toolbar.** iOS only shrinks its bottom toolbar on real finger scrolling of the whole page, which
  conflicts with a fixed chat layout. Rather than fight it, the app is installable (Share → Add to Home Screen) and
  runs full screen there.

## Tech

- Plain HTML, CSS and ES modules. No framework, no bundler, no build step.
- [ONNX Runtime Web](https://onnxruntime.ai/) 1.31 for inference (WebAssembly, WebGPU where available).
- [Pyodide](https://pyodide.org/) 0.26 for Tiny Voca's text front end, [phonemizer](https://www.npmjs.com/package/phonemizer) (espeak-ng in WebAssembly) for Kokoro and Kitten.
- Web Workers, Cache API, IndexedDB, Service Worker, Web App Manifest.
- GitHub Pages and GitHub Actions for hosting and deploys.

## Run locally

ES modules, workers and the service worker need http, not `file://`:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy

`.github/workflows/static.yml` stamps `sw.js` with the commit id and publishes the repository root to GitHub Pages on
every push to `main`.

## Project layout

```
index.html              layout and all CSS
js/app.js               UI: chats, sidebar, player, voice controls, settings, downloads, storage, export
js/engines.js           model registry, engine adapters, downloader, phonemizer loading
js/inflect-frontend.js  text front end for Inflect
js/workers/*.js         Web Workers that run the models (Kokoro and Kitten, Supertonic, Tiny Voca, Inflect)
js/vendor/phonon-tts/   vendored Phonon client (Apache-2.0 / MIT), kept same-origin for its worker
sw.js                   service worker for the offline app (must sit at the root)
manifest.webmanifest    installable app metadata
assets/                 brand icons and model logos
```

## Known limits

- **Phones have tight memory.** Large models are desktop only, and the biggest phone models can still be slow on
  older devices.
- **Single-threaded inference on GitHub Pages.** Multi-threaded WebAssembly needs cross-origin isolation headers
  that GitHub Pages cannot send, so generation is slower than it could be.
- **First use of each model needs a connection** to fetch the model and its runtime. After that it works offline.
- **Browser storage is limited** and can be cleared by the browser under pressure. The storage panel shows what is
  left.

## Credits

Model weights belong to their authors: [KittenML](https://huggingface.co/KittenML), [hexgrad (Kokoro)](https://huggingface.co/hexgrad/Kokoro-82M),
[Gradium (Phonon)](https://huggingface.co/gradium), [Supertone](https://huggingface.co/Supertone/supertonic-3),
[n4ze3m (Tiny Voca)](https://huggingface.co/n4ze3m/tiny-voca) and [owensong (Inflect Nano)](https://huggingface.co/owensong/Inflect-Nano-v2-ONNX).
Each keeps its own license, listed above. Check a model's card before using its output commercially.

Built by [@talhaxcodes](https://www.instagram.com/talhaxcodes/).
