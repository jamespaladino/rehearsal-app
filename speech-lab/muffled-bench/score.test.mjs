// Quick tests of the matching the benchmark compares. No models or installs: node score.test.mjs
import assert from 'node:assert/strict';
import { STRATEGIES } from './score.mjs';
import { grammarFor } from './recognise.mjs';

const today = STRATEGIES['today: last 2 words'];
const held = STRATEGIES['last 2 words, held 0.3 s'];
const clip = (...events) => ({ text: 'Put the gun down and walk away.', end: 2, events: events.map(([t, text, type = 'partial']) => ({ t, text, type })) });

const tests = {
  'moves on when the last two words are heard': () => assert.equal(today(clip([1, 'put the gun'], [2, 'put the gun down and walk away'])), 2),
  'accepts a near miss': () => assert.equal(today(clip([2, 'gun down and walk a way'])), 2),
  'waits when the line stops partway': () => assert.equal(today(clip([1, 'put the gun down'])), null),
  'ignores a different line': () => assert.equal(today(clip([2, 'she told me everything last night'])), null),
  'joins words split across two results': () => assert.equal(today(clip([1.5, 'gun down and walk', 'final'], [2, 'away'])), 2),
  'held: ignores a guess the engine takes back': () => assert.equal(held(clip([1, 'walk away'], [1.2, 'put the gun'])), null),
  'held: moves on 0.3 s after a guess that stays': () => assert.equal(held(clip([2, 'walk away'])), 2.3),
  'tells Vosk the line, its words and [unk], without repeats': () =>
    assert.deepEqual(JSON.parse(grammarFor('No, no. I don’t!')), ["no no i don't", 'no', 'i', "don't", '[unk]']),
};
for (const [name, test] of Object.entries(tests)) {
  try { test(); } catch (e) { console.error(`✗ ${name}\n${e.message}`); process.exitCode = 1; }
}
if (!process.exitCode) console.log(`${Object.keys(tests).length} tests passed`);
