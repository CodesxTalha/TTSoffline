# Ecco

**Text-to-speech that runs entirely in your browser.** Download a voice model once, then generate speech
on your own device, even offline. Nothing you type is ever uploaded.

**Live demo:** https://codesxtalha.github.io/ecco/

## Features

- **Chat-style interface with a sidebar.** Type a line, get a playable clip with an animated waveform. Start new chats, switch between them and delete them from the sidebar, which is a drawer on phones. Clips are kept on the device.
- **Eight on-device voice models** in one picker, from 16 MB to 107 MB on phones. Related models are grouped (Kitten Nano, Micro and Mini).
- **Download queue.** Tap download on several models and they fetch one after another, with a progress ring at the top. Tap it for size, speed and time left.
- **Per-model controls.** Speed, language and quality sliders appear only where a model supports them. Voices are chosen right on the chat bar.
- **Works offline.** A service worker keeps a copy of the app. It uses the live page when online and the saved copy when not. The copy can be deleted from the storage panel.
- **Storage ring.** Shows how much browser storage is free. Generating and downloading are blocked when it is full. Models, clips and the page copy can each be deleted one by one.
- **Private by design.** There is no backend. Text and audio never leave the device.
- **Light and dark themes**, installable as an app (web manifest).

## Models

| Model | Params | Download | Voices / notes | License |
|---|---|---|---|---|
| Kitten TTS Nano | 15M | 28 MB | 8 voices, speed control | Apache-2.0 |
| Kitten TTS Micro | 40M | 45 MB | 8 voices, speed control | Apache-2.0 |
| Kitten TTS Mini | 80M | 82 MB | 8 voices, speed control | Apache-2.0 |
| Kokoro | 82M | 107 MB | 28 US/UK voices | Apache-2.0 |
| Phonon 31M (Gradium) | 31M | 66 MB | Expressive English voice, vendored `phonon-tts` | Apache-2.0 |
| Tiny Voca | 4.5M | 27 MB | 2 voices, Pyodide phonemizer, lighter mode on phones | Apache-2.0 |
| Inflect Nano v2 | 4M | 16 MB | Experimental, single voice | Apache-2.0 |
| Supertonic 3 | 99M | 400 MB | 31 languages, WebGPU with WASM fallback. **Desktop only** (needs about 1 GB of memory) | OpenRAIL |

Sizes are one-time downloads, stored in the browser's Cache API.

## How it works

1. The picker lists the models. Choosing **Download** fetches the model files and streams them straight into the Cache API.
2. When a model is selected, its engine starts in a Web Worker (ONNX Runtime Web, WebAssembly, or WebGPU where available), so the page stays responsive.
3. Typing text and pressing send runs inference in the worker and returns audio samples. The app trims silence, encodes a WAV and shows it in the chat.
4. Clips are saved in IndexedDB. Preferences are kept in `localStorage`.
5. `sw.js` caches the app shell so it opens without a connection.

There is no framework and no build step: plain HTML, CSS and ES modules.

## Run locally

ES modules and workers need http, not `file://`:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy

The site is static. `.github/workflows/static.yml` publishes the repository root to GitHub Pages on every push to `main`.

## Project layout

```
index.html              layout and all CSS
js/app.js               UI, download queue, storage, player, history
js/engines.js           model registry, engine adapters, downloader
js/inflect-frontend.js  text front end for Inflect
js/workers/*.js         Web Workers that run the models (ONNX Runtime, Supertonic, Tiny Voca, Inflect)
sw.js                   offline service worker (must sit in the root to control the whole app)
manifest.webmanifest    installable app metadata (name, icons, colours)
assets/                 logos and brand icons
js/vendor/phonon-tts/  vendored Phonon client (Apache-2.0 / MIT), kept same-origin for its worker
```

## Known limits

- **Phones have tight memory.** A browser tab is killed when it uses too much, so very large models are desktop only. If a model stopped the page last time, the app pauses it and shows a Start button instead of restarting in a loop.
- **Single-threaded inference on GitHub Pages.** Multi-threaded WebAssembly needs cross-origin isolation headers that GitHub Pages can't send, so generation is slower than it could be.
- **Browser storage is limited.** The storage panel shows what is left.

## Credits

Model weights belong to their authors: [KittenML](https://huggingface.co/KittenML), [hexgrad (Kokoro)](https://huggingface.co/hexgrad/Kokoro-82M),
[Gradium (Phonon)](https://huggingface.co/gradium), [Supertone](https://huggingface.co/Supertone/supertonic-3),
[n4ze3m (Tiny Voca)](https://huggingface.co/n4ze3m/tiny-voca) and [owensong (Inflect Nano)](https://huggingface.co/owensong/Inflect-Nano-v2-ONNX).
Each keeps its own license, listed above. Check a model's card before using its output commercially.
