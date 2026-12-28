// Builds the test clips: scripted lines in synthetic voices, with muffling added on top.
// buildCorpus(voices) returns the clip list. Clips are cached in .cache/, one folder per set
// of voices, so every comparison hears the same audio.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resampleAll, encodeWav } from '../js/audio.js';

const HERE = import.meta.dirname;
const CACHE = path.join(HERE, '.cache');
const RATE = 16000;
const VOICE = {
  name: 'vits-piper-en_US-libritts_r-medium',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-libritts_r-medium.tar.bz2',
  sha256: '10dc268f3e371696d721486123e2705a9fc1faa113491979fde4d88dba1f1b1c',
};
const { lines: LINES, names: NAMES } = JSON.parse(fs.readFileSync(path.join(HERE, 'lines.json')));

const db = (x) => 10 ** (x / 20);
const rms = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const gain = (x, g) => x.map((v) => v * g);

function random(seed) { // mulberry32, so the muffling is the same every time
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const normal = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

// Butterworth low-pass: one biquad per pair of poles.
function lowpass(x, hz, order) {
  const w = (2 * Math.PI * hz) / RATE, cos = Math.cos(w);
  let y = x;
  for (let k = 0; k < order / 2; k++) {
    const alpha = Math.sin(w) * Math.cos((Math.PI * (2 * k + 1)) / (2 * order));
    const a0 = 1 + alpha, b = (1 - cos) / 2 / a0, a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    y = y.map((v) => {
      const out = b * v + 2 * b * x1 + b * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = out;
      return out;
    });
  }
  return y;
}

// A small room: 600 echoes dying away over half a second.
function room(x, rand) {
  const y = Float64Array.from(x);
  for (let k = 0; k < 600; k++) {
    const delay = 1 + Math.floor(rand() * RATE * 0.5);
    const level = 0.45 * normal(rand) * Math.exp((-6.9 * delay) / (RATE * 0.5));
    for (let i = delay; i < x.length; i++) y[i] += x[i - delay] * level;
  }
  return gain(y, rms(x) / rms(y));
}

// The voice fades and dulls over the last 40% of the line.
function trailOff(x) {
  const dull = lowpass(x, 1500, 2), start = x.length * 0.6;
  return x.map((v, i) => {
    const f = Math.max(0, (i - start) / (x.length - start));
    return (v * (1 - f) + dull[i] * f) * db(-18 * f);
  });
}

// noise is the room's background level in dBFS.
const CONDITIONS = {
  clear: { noise: -60, apply: (x) => x },
  muffled: { noise: -60, apply: (x) => gain(lowpass(x, 1500, 2), db(-3)) },
  heavy: { noise: -60, apply: (x) => gain(lowpass(x, 900, 4), db(-6)) },
  quiet: { noise: -60, apply: (x) => gain(x, db(-22)) },
  far: { noise: -50, apply: (x, rand) => gain(lowpass(room(x, rand), 3000, 2), db(-12)) },
  'trail-off': { noise: -60, apply: trailOff },
  mumbled: { noise: -55, speed: 1.35, apply: (x) => gain(lowpass(x, 1800, 2), db(-10)) },
};
export const CONDITION_NAMES = Object.keys(CONDITIONS);
const SAFETY = ['clear', 'muffled', 'heavy'];

async function voiceModel() {
  const dir = path.join(CACHE, VOICE.name);
  if (fs.existsSync(dir)) return dir;
  fs.mkdirSync(CACHE, { recursive: true });
  console.error('Downloading the test voices (82 MB, once)');
  const res = await fetch(VOICE.url);
  if (!res.ok) throw new Error(`${res.status} ${VOICE.url}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash('sha256').update(data).digest('hex') !== VOICE.sha256) throw new Error(`SHA-256 mismatch for ${VOICE.url}`);
  const archive = path.join(CACHE, 'voice.tar.bz2');
  fs.writeFileSync(archive, data);
  execFileSync('tar', ['xjf', archive, '-C', CACHE]);
  return dir;
}

export async function buildCorpus(voices) {
  const dir = path.join(CACHE, `clips-${voices}`), manifest = path.join(dir, 'manifest.json');
  if (fs.existsSync(manifest)) return JSON.parse(fs.readFileSync(manifest));
  const model = await voiceModel();
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
  const tts = new sherpa.OfflineTts({
    model: { vits: { model: `${model}/en_US-libritts_r-medium.onnx`, tokens: `${model}/tokens.txt`, dataDir: `${model}/espeak-ng-data` }, numThreads: 4 },
  });
  const speak = (text, sid, speed) => {
    const audio = tts.generate({ text, sid, speed });
    const x = Float64Array.from(resampleAll(audio.samples, audio.sampleRate));
    const loud = x.reduce((peak, v) => Math.max(peak, Math.abs(v)), 0) * db(-35);
    const line = x.slice(x.findIndex((v) => Math.abs(v) > loud), x.findLastIndex((v) => Math.abs(v) > loud) + 1);
    return gain(line, db(-23) / rms(line)); // a usual speech level after a phone's gain control
  };

  fs.mkdirSync(dir, { recursive: true });
  const clips = [];
  for (const [i, text] of [...LINES, ...NAMES].entries()) {
    const named = i >= LINES.length; // ends in a name the engines don't know
    const sid = (i * 37 + voices) % 904, words = text.split(' ');
    const spoken = { 1: speak(text, sid, 1), 1.35: speak(text, sid, 1.35) };
    // The actor dries before the end of the line.
    const dried = speak(words.slice(0, Math.max(2, Math.round(words.length * 0.6))).join(' '), sid, 1);
    const takes = named ? SAFETY.map((c) => [c, 'name', spoken[1]]) : [
      ...CONDITION_NAMES.map((c) => [c, 'line', spoken[CONDITIONS[c].speed ?? 1]]),
      ...SAFETY.map((c) => [c, 'dried', dried]),
    ];
    for (const [condition, kind, speech] of takes) {
      const { noise, apply } = CONDITIONS[condition];
      const rand = random(i * 100 + CONDITION_NAMES.indexOf(condition) * 2 + (kind === 'dried'));
      const lead = 0.4 * RATE;
      const y = new Float32Array(lead + speech.length + 2.5 * RATE);
      y.set(apply(speech, rand), lead);
      for (let k = 0; k < y.length; k++) y[k] += normal(rand) * db(noise);
      const file = path.join(dir, `${String(i).padStart(2, '0')}-${kind}-${condition}.wav`);
      fs.writeFileSync(file, Buffer.from(await encodeWav(y).arrayBuffer()));
      const clip = { file, condition, end: (lead + speech.length) / RATE };
      clips.push({ ...clip, text, kind });
      // The same audio while the app is waiting for a different line.
      if (kind === 'line' && SAFETY.includes(condition)) clips.push({ ...clip, text: LINES[(i + 7) % LINES.length], kind: 'wrong-line' });
    }
  }
  fs.writeFileSync(manifest, JSON.stringify(clips));
  return clips;
}
