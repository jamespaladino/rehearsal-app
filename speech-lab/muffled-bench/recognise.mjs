// Feeds clips to a speech engine in 100 ms chunks, as the app does, and records each result
// with its position in the audio. Runs the app's models natively, much faster than real time.
// Started by run.mjs as a child process: receives { engine, boost, clips }, sends clips back with events.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { parseWav } from '../js/audio.js';

const require = createRequire(import.meta.url);
const HERE = import.meta.dirname, CACHE = path.join(HERE, '.cache'), MODELS = path.join(HERE, '../models');
const pins = JSON.parse(fs.readFileSync(path.join(HERE, '../pins.json')));
const RATE = 16000, CHUNK = 1600;

export const modelsInstalled = () => fs.existsSync(path.join(MODELS, pins.vosk.model.archive)) && fs.existsSync(path.join(MODELS, pins.sherpa.model.dir));
export function unpackVosk() {
  if (!fs.existsSync(path.join(CACHE, pins.vosk.model.name))) execFileSync('tar', ['xzf', path.join(MODELS, pins.vosk.model.archive), '-C', CACHE]);
}

const spoken = (text) => text.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean);
// What to tell Vosk about a line: the whole line, each word, and "something else".
export const grammarFor = (text) => JSON.stringify([...new Set([spoken(text).join(' '), ...spoken(text)]), '[unk]']);

function vosk() {
  // The vosk package's own binding doesn't build on current Node, so call its library directly.
  const koffi = require('koffi');
  const file = { darwin: 'osx-universal/libvosk.dylib', linux: 'linux-x86_64/libvosk.so', win32: 'win-x86_64/libvosk.dll' }[process.platform];
  const lib = koffi.load(path.join(path.dirname(require.resolve('vosk/package.json')), 'lib', file));
  lib.func('void vosk_set_log_level(int)')(-1);
  const create = lib.func('void *vosk_recognizer_new(void *, float)');
  const createWithGrammar = lib.func('void *vosk_recognizer_new_grm(void *, float, const char *)');
  const accept = lib.func('int vosk_recognizer_accept_waveform_f(void *, const float *, int)');
  const result = lib.func('const char *vosk_recognizer_result(void *)');
  const partial = lib.func('const char *vosk_recognizer_partial_result(void *)');
  const free = lib.func('void vosk_recognizer_free(void *)');
  const model = lib.func('void *vosk_model_new(const char *)')(path.join(CACHE, pins.vosk.model.name));
  const clean = (text) => text.replaceAll('[unk]', '').replace(/\s+/g, ' ').trim();
  return (text, boost, emit) => {
    const rec = boost ? createWithGrammar(model, RATE, grammarFor(text)) : create(model, RATE);
    return {
      feed(x) {
        if (accept(rec, x.map((v) => v * 32767), x.length)) emit('final', clean(JSON.parse(result(rec)).text));
        else emit('partial', clean(JSON.parse(partial(rec)).partial));
      },
      done: () => free(rec),
    };
  };
}

function sherpa() {
  const { OnlineRecognizer } = require('sherpa-onnx-node');
  const dir = path.join(MODELS, pins.sherpa.model.dir), use = pins.sherpa.model.use;
  const recognizer = new OnlineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: { transducer: { encoder: path.join(dir, use.encoder), decoder: path.join(dir, use.decoder), joiner: path.join(dir, use.joiner) }, tokens: path.join(dir, use.tokens), numThreads: 1 },
    decodingMethod: 'greedy_search', enableEndpoint: 1, // same settings as ../js/engines/sherpa-worker.js
    rule1MinTrailingSilence: 2.4, rule2MinTrailingSilence: 1.2, rule3MinUtteranceLength: 20,
  });
  return (text, boost, emit) => {
    const stream = recognizer.createStream();
    return {
      feed(samples) {
        stream.acceptWaveform({ sampleRate: RATE, samples });
        while (recognizer.isReady(stream)) recognizer.decode(stream);
        const heard = recognizer.getResult(stream).text.trim();
        emit('partial', heard);
        if (recognizer.isEndpoint(stream)) { if (heard) emit('final', heard); recognizer.reset(stream); }
      },
      done() {},
    };
  };
}

process.on('message', ({ engine, boost, clips }) => {
  const start = { vosk, sherpa }[engine]();
  const rows = clips.map((clip) => {
    const events = [];
    let t = 0, last = '';
    const listener = start(clip.text, boost, (type, text) => {
      if (type === 'final' || text !== last) events.push({ type, text, t });
      last = type === 'final' ? '' : text;
    });
    const file = fs.readFileSync(clip.file);
    const { samples } = parseWav(file.buffer.slice(file.byteOffset, file.byteOffset + file.length));
    for (let i = 0; i < samples.length; i += CHUNK) {
      t = Math.min(i + CHUNK, samples.length) / RATE;
      listener.feed(samples.slice(i, i + CHUNK));
    }
    listener.done();
    return { ...clip, events };
  });
  process.send(rows, () => process.exit(0));
});
