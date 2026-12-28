// Decides when each clip's line would have moved on, using the app's own cue matching
// (../js/cue.js), and prints the results as a table.
//
//   Hit:   moved on from 0.25 s before to 2.5 s after the actor finished the line.
//   Names: hits on lines that end in an invented name.
//   Wrong: moved on early, after the actor dried partway, or while they said another line.
import fs from 'node:fs';
import { parseWav } from '../js/audio.js';
import { LineListener } from '../js/cue.js';
import { knows } from './recognise.mjs';
import { CONDITION_NAMES as CONDITIONS } from './corpus.mjs';

const EARLY = 0.25, LATE = 2.5, CHUNK = 0.1;

// Replays a clip through the app's own listener, in the order the app would see it: the audio
// position first, then whatever the engine made of that audio.
const listen = (options) => (clip) => {
  const line = new LineListener(clip.text, { threshold: 0.7, ...options });
  const events = [...clip.events];
  for (let k = 1; k * CHUNK <= clip.end + LATE + 1e-6; k++) {
    const t = k * CHUNK;
    if (line.passed(t)) return t;
    while (events.length && events[0].t <= t + 1e-6) if (line.hear(events.shift())) return t;
  }
  return null;
};

const ANYTHING = {
  'last 2 words': listen({ cueWords: 2 }),
  'last 3 words': listen({ cueWords: 3 }),
};
const TOLD = { takesLine: true, knows };
export const STRATEGIES = {
  anything: ANYTHING,
  told: { 'last 2 words, held (the app)': listen({ cueWords: 2, engine: TOLD }), 'last 3 words, held (the app)': listen({ cueWords: 3, engine: TOLD }) },
};

// Port of onLevel() in js/app.js: RMS of 2048 samples every 1024 at 48 kHz.
function pauseEnd(samples, floorThreshold, ratio) {
  const hop = Math.round(16000 * 1024 / 48000);
  let noise = 0.015, speechAt = null, heard = false, lastVoice = 0;
  for (let i = hop * 2; i <= samples.length; i += hop) {
    let sum = 0;
    for (let k = i - hop * 2; k < i; k++) sum += samples[k] * samples[k];
    const rms = Math.sqrt(sum / (hop * 2)), now = i / 16000;
    if (rms > Math.max(floorThreshold, noise * ratio)) {
      speechAt ??= now;
      if (now - speechAt > 0.12) { heard = true; lastVoice = now; }
    } else {
      speechAt = null;
      // Today the floor moves 2% per reading; the proposal lets it fall quickly, rise slowly.
      if (!heard) noise = floorThreshold < 0.022 && rms < noise ? noise * 0.7 + rms * 0.3 : noise * 0.98 + rms * 0.02;
      if (heard && now - lastVoice > 0.85) return now;
    }
  }
  return null;
}

const pct = (hit, all) => (all ? `${Math.round((100 * hit) / all)}%` : '-').padStart(11);
function report(name, clips, fire) {
  const cells = CONDITIONS.map((c) => {
    const rows = clips.filter((x) => x.kind === 'line' && x.condition === c);
    return pct(rows.filter((x) => { const t = fire(x); return t !== null && t >= x.end - EARLY && t <= x.end + LATE; }).length, rows.length);
  });
  const rate = (kind, test) => { const r = clips.filter((x) => x.kind === kind); return pct(r.filter(test).length, r.length); };
  const late = clips.filter((x) => x.kind === 'line').map((x) => { const t = fire(x); return t === null ? null : t - x.end; }).filter((d) => d !== null && d >= -EARLY && d <= LATE).sort((a, b) => a - b);
  console.log(name.padEnd(40) + cells.join('') + rate('line', (x) => { const t = fire(x); return t !== null && t < x.end - EARLY; })
    + rate('dried', (x) => fire(x) !== null) + rate('wrong-line', (x) => fire(x) !== null)
    + rate('name', (x) => { const t = fire(x); return t !== null && t >= x.end - EARLY && t <= x.end + LATE; }) + `${(late[late.length >> 1] ?? 0).toFixed(2)}s`.padStart(11));
}

export const header = () => console.log(''.padEnd(40) + [...CONDITIONS, 'too early', 'dried', 'wrong line', 'names', 'delay'].map((c) => c.padStart(11)).join(''));

export function reportEngine(name, clips, strategies) {
  console.log(name);
  for (const [strategy, fire] of Object.entries(strategies)) report('  ' + strategy, clips, fire);
}

export function reportPause(all) {
  const clips = all.filter((c) => c.kind === 'line').map((c) => {
    const b = fs.readFileSync(c.file);
    return { ...c, samples: parseWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).samples };
  });
  console.log('VAD (pause)');
  report('  today: fixed 0.022 threshold', clips, (c) => pauseEnd(c.samples, 0.022, 2.8));
  report('  follows the room, 0.003 minimum', clips, (c) => pauseEnd(c.samples, 0.003, 2.8));
}
