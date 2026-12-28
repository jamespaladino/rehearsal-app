# Speech engines

The offline speech engines play mode uses to hear when you've finished a line: **Vosk** (Kaldi, WebAssembly via vosk-browser) and **Sherpa-ONNX** (streaming Zipformer, WebAssembly). Both run entirely in the browser, and no audio leaves the device.

## Setup

Needs Python 3.8+ (no packages).

```sh
# from the repository root
python3 speech-lab/setup.py        # downloads ~280 MB once, installs ~100 MB, verifies SHA-256
python3 speech-lab/serve.py        # serves the app at http://localhost:8000/ with caching off
```

- `setup.py` reads every URL and hash from `pins.json`. A download that doesn't match its pinned SHA-256 is rejected. Downloads are cached in `speech-lab/.cache/`, so re-running is cheap. `python3 speech-lab/setup.py --verify` checks an existing install without downloading.
- Installed files go to `speech-lab/vendor/` and `speech-lab/models/`. These folders and `.cache/` are git-ignored, so no model or runtime binaries are committed.
- The Sherpa runtime only ships inside a 175 MB release archive that also bundles a large model. `setup.py` keeps just the three runtime files (13 MB) and discards the rest.
- **Port 8000 already in use?** Run `python3 speech-lab/serve.py 8010` and open `http://localhost:8010/`.

## Architecture

```
speech-lab/
  pins.json               Pinned versions, URLs, SHA-256s, licences (single source of truth)
  setup.py                Downloads + verifies + installs pinned assets
  serve.py                Local server for the whole app
  js/
    rehearsal-engine.js   What the app loads: starts an engine and listens for each line
    audio.js              Shared preprocessing: mic tap (AudioWorklet), Resampler, Chunker, WAV I/O
    cue.js                Cue matching and LineListener, which decides when a line is finished
    engines/
      adapter.js          The adapter contract all engines implement
      sherpa.js           Sherpa-ONNX adapter (main thread side)
      sherpa-worker.js    Sherpa-ONNX WASM runtime in a Web Worker
      vosk.js             Vosk adapter (vosk-browser runs its own worker)
  muffled-bench/          Benchmark for muffled speech, below
```

Adapter contract (`js/engines/adapter.js`): `load(onProgress)`, `reset(words)`, `feed(Float32Array @ 16 kHz)`, `flush()`, `onResult({type: 'partial'|'final', text, at})`. `reset(words)` can tell an engine the line before it's spoken; Vosk uses this (`takesLine`), and `knows(word)` checks its vocabulary, which `setup.py` extracts from the model. To add an engine, implement this contract and register it in `rehearsal-engine.js`. Nothing in `cue.js` needs to change.

Matching ignores case and punctuation, drops apostrophes (*don't* becomes *dont*) and spells out 0–12. Vosk's `flush()` has no explicit acknowledgement, so it waits until results stop arriving for 400 ms.

**How the Sherpa model is loaded.** The prebuilt sherpa-onnx WASM ASR bundle embeds a large fp32 model in an Emscripten `.data` package. The worker skips that package through Emscripten's `Module.getPreloadedPackage` hook, which returns an empty buffer. It then fetches the pinned 20M int8 model itself, with download progress, and writes it into the WASM filesystem with `FS_createDataFile`.

## Pinned versions

| Component | Version | Source | Licence |
|---|---|---|---|
| sherpa-onnx WASM runtime (SIMD, single-thread) | v1.13.7 (2026-09-01): the latest release that publishes an English ASR WASM build. v1.13.8 through v2.0.3 ship WASM builds for TTS/VAD only. | GitHub release asset | Apache-2.0 |
| Sherpa model: `sherpa-onnx-streaming-zipformer-en-20M-2023-02-17` (int8 encoder/joiner, fp32 decoder, ~43 MB) | HF revision `d42f2d9` | huggingface.co/csukuangfj | Apache-2.0 (model card). Trained on LibriSpeech (CC BY 4.0). |
| vosk-browser | 0.0.8 (2022-12-25, latest) | npm registry tarball | Apache-2.0 |
| Vosk model: `vosk-model-small-en-us-0.15` (~39 MB) | 0.15 | alphacephei.com, repacked deterministically to `.tar.gz` | Apache-2.0 (Vosk models page) |

All file hashes are in `pins.json`.

## Commercial licensing notes

Checked on 2026-11-24 against the upstream repositories, npm metadata, the Hugging Face model card and the Vosk models page. This is not legal advice; have the licences reviewed before shipping.

- **Sherpa-ONNX:** Apache-2.0, which allows commercial use, modification and redistribution. Keep the licence and any NOTICE text. The WASM build statically includes onnxruntime (MIT) and other permissive dependencies.
- **Zipformer 20M model:** Apache-2.0 according to its Hugging Face card. Its training data, LibriSpeech, is CC BY 4.0. That licence generally attaches to the data rather than the trained weights, but crediting it is good practice.
- **vosk-browser, Vosk and Kaldi:** all Apache-2.0. The vosk-browser bundle also includes permissive third-party code (libarchive, zlib, tslib).
- **vosk-model-small-en-us-0.15:** listed as Apache-2.0. Some other Vosk models are **not** (for example, `vosk-model-small-en-us-zamia-0.5` is LGPL-3.0, and some large models carry other terms). Check the licence of any model you swap in.
- **Maintenance risk:** vosk-browser has had no release since December 2022. sherpa-onnx is very active, but its English ASR WASM release asset stopped after v1.13.7. Future upgrades may mean building the WASM runtime from source with Emscripten, using the scripts in the sherpa-onnx repo.

## Browser compatibility

| Requirement | Used by | Support |
|---|---|---|
| WebAssembly SIMD | Sherpa runtime (SIMD build) | Chrome/Edge 91+, Firefox 89+, Safari 16.4+ |
| Web Workers, `fetch` streams | both | all current browsers |
| IndexedDB | Vosk (model cache) | all current browsers; may be unavailable in some private modes |
| AudioWorklet, `getUserMedia` | live microphone | Chrome 66+, Firefox 76+, Safari 14.1+; needs a secure context (`localhost` qualifies) |

Neither runtime needs cross-origin isolation (`SharedArrayBuffer`), so a plain static server is enough.

## Muffled speech benchmark

`muffled-bench/` measures how often the app catches the end of a line when speech is muffled, quiet, far from the microphone, mumbled or trails off. It runs in Node, plays 40 made-up lines in synthetic voices to VAD, Sherpa and Vosk, and prints a table. Vosk runs twice: listening for anything, and told the line as play mode does. The table also counts false starts: moving on early, after the actor dries, or on a different line.

```sh
python3 speech-lab/setup.py                   # the speech models, once
cd speech-lab/muffled-bench
npm install --ignore-scripts
npm run bench                                 # about 3 minutes
npm run bench -- --voices 400                 # the same lines in other voices, to confirm a result
node browser.mjs                              # the heavy muffling again, in the real browser engine (needs Playwright)
node score.test.mjs                           # quick tests, part of npm run check
```

The scores come from `LineListener`, the same code play mode uses. To try a setting, add it to `STRATEGIES` in `score.mjs`. The voices are synthetic and the muffling is simulated, so use the results to compare ideas, not to predict exact rates for a real actor. The clips never pass through a browser's noise suppression or gain control.
