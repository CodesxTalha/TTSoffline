# Voice Studio

A chat-style, fully on-device text-to-speech player. Pick a model, download it once (live progress),
then generate speech in the browser. Nothing is uploaded.

Run locally (ES modules and workers need http, not `file://`):

    python3 -m http.server 8000   # then open http://localhost:8000

Deployed as static files by `.github/workflows/static.yml`.

## Models

| Model | Params | Download | Notes |
|---|---|---|---|
| Kitten TTS Nano / Micro / Mini 0.8 | 15M / 40M / 80M | 28 / 45 / 82 MB | 8 voices, speed control |
| Kokoro 82M | 82M | 107 MB | 28 US/UK voices |
| Phonon 31M (Gradium) | 31M | 66 MB | Apache-2.0, via vendored `phonon-tts` |
| Supertonic 3 | 99M | 400 MB | 31 languages, WebGPU with WASM fallback |
| tiny-voca | 4.5M | 27 MB | 2 voices, Pyodide phonemizer |
| Inflect Nano v2 | 4M | 16 MB | experimental, single voice |

Layout: `js/engines.js` (registry + adapters + downloader), `js/app.js` (UI), `engines/*.js` (workers),
`vendor/phonon-tts` (Apache-2.0/MIT, vendored so its worker is same-origin).
