// Plays a clip into a speech engine at real-time speed, for browser.mjs, which loads it in the page.
import { MODEL_RATE } from '../js/audio.js';

const CHUNK = MODEL_RATE / 10; // 100 ms, as play mode sends it
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Each chunk is delivered when its audio would have finished arriving from a live microphone, so
// event times (t, in seconds) equal positions in the clip. words: the line to tell the engine, if any.
export async function replay(adapter, samples, words = null) {
  await adapter.reset(words);
  const events = [];
  const t0 = performance.now();
  adapter.onResult = (ev) => events.push({ type: ev.type, text: ev.text, t: (ev.at - t0) / 1000 });
  for (let i = 0; i < samples.length; i += CHUNK) {
    const due = t0 + (Math.min(i + CHUNK, samples.length) / MODEL_RATE) * 1000;
    await sleep(due - performance.now());
    adapter.feed(samples.subarray(i, i + CHUNK));
  }
  await adapter.flush();
  adapter.onResult = () => {};
  return events;
}
