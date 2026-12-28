// Decides when each clip's line would have moved on, using the app's own cue matching
// (../js/cue.js), and prints the results as a table.
//
//   Hit:   moved on from 0.25 s before to 2.5 s after the actor finished the line.
//   Wrong: moved on early, after the actor dried partway, or while they said another line.
import fs from 'node:fs';
import { parseWav } from '../js/audio.js';
import { autoCue, tokenize, findCue, similarity, TranscriptState } from '../js/cue.js';
import { CONDITION_NAMES as CONDITIONS } from './corpus.mjs';

const EARLY = 0.25, LATE = 2.5, PAUSE = 0.9;

// The app today: the last N words, close enough.
const cue = (n, threshold) => (clip) => {
  const want = tokenize(autoCue(clip.text, n));
  const state = new TranscriptState();
  for (const ev of clip.events) {
    state.apply(ev);
    if (findCue(tokenize(state.text), want, { mode: 'fuzzy', threshold }).matched) return ev.t;
  }
  return null;
};

// The cue has to stay heard for a moment, so a guess the engine takes back doesn't count.
const steadyCue = (n, threshold, hold) => (clip) => {
  const want = tokenize(autoCue(clip.text, n));
  const state = new TranscriptState();
  let since = null;
  for (const ev of [...clip.events, { t: clip.end + LATE, end: true }]) {
    if (since !== null && ev.t - since > hold) return since + hold;
    if (ev.end) break;
    state.apply(ev);
    if (findCue(tokenize(state.text), want, { mode: 'fuzzy', threshold }).matched) since ??= ev.t;
    else since = null;
  }
  return null;
};

// Tried and rejected: the cue as today, or one clear word from the end of the line and then a pause.
const cueOrTail = (n, threshold, tail) => (clip) => {
  const exact = cue(n, threshold)(clip);
  const line = tokenize(clip.text);
  const last = line.slice(-tail).filter((w) => w.length > 2 && line.indexOf(w) >= line.length - tail);
  const state = new TranscriptState();
  let since = null, text = '';
  for (const ev of [...clip.events, { t: clip.end + LATE, end: true }]) {
    if (since !== null && ev.t - since >= PAUSE) { since += PAUSE; return exact === null ? since : Math.min(exact, since); }
    if (ev.end) break;
    state.apply(ev);
    if (state.text === text) continue;
    text = state.text;
    since = tokenize(text).some((h) => last.some((w) => similarity(h, w) >= 0.7)) ? ev.t : null;
  }
  return exact;
};

export const STRATEGIES = {
  'today: last 2 words': cue(2, 0.7),
  'last 2 words, held 0.3 s': steadyCue(2, 0.7, 0.3),
  'last 3 words, held 0.3 s': steadyCue(3, 0.7, 0.3),
  'looser: last 2 words at 0.6': cue(2, 0.6),
  'last 2 words, or 1 of last 3 + pause': cueOrTail(2, 0.7, 3),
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
    + rate('dried', (x) => fire(x) !== null) + rate('wrong-line', (x) => fire(x) !== null) + `${(late[late.length >> 1] ?? 0).toFixed(2)}s`.padStart(11));
}

export const header = () => console.log(''.padEnd(40) + [...CONDITIONS, 'too early', 'dried', 'wrong line', 'delay'].map((c) => c.padStart(11)).join(''));

export function reportEngine(name, clips) {
  console.log(name);
  for (const [strategy, fire] of Object.entries(STRATEGIES)) report('  ' + strategy, clips, fire);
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
