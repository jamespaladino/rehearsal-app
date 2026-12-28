// Quick tests of how the app decides a line is finished. No models or installs: node score.test.mjs
import assert from 'node:assert/strict';
import { lineWords, LineListener } from '../js/cue.js';
import { lineGrammar, withoutUnknown } from '../js/engines/vosk.js';

const LINE = 'Put the gun down and walk away.';
const vocabulary = new Set("put the gun down and walk away ask don't i talkin ten cafe wait for".split(' '));
const told = { takesLine: true, knows: (w) => vocabulary.has(w) };

// Feeds [time, heard] partials ([time, heard, 'final'] for finals) with the audio moving on
// 0.1 s at a time, and returns when the line finished.
function finishes(text, engine, ...events) {
  const line = new LineListener(text, { cueWords: 2, engine });
  for (let k = 1; k <= 50; k++) {
    const t = k / 10;
    if (line.passed(t)) return t;
    while (events.length && events[0][0] <= t) {
      const [, heard, type = 'partial'] = events.shift();
      if (line.hear({ type, text: heard })) return t;
    }
  }
  return null;
}

const tests = {
  'moves on as soon as the cue is heard': () => assert.equal(finishes(LINE, {}, [1, 'put the gun'], [2, 'put the gun down and walk away']), 2),
  'accepts a near miss': () => assert.equal(finishes(LINE, {}, [2, 'gun down and walk a way']), 2),
  'waits when the line stops partway': () => assert.equal(finishes(LINE, {}, [1, 'put the gun down']), null),
  'ignores a different line': () => assert.equal(finishes(LINE, {}, [2, 'she told me everything last night']), null),
  'joins words split across two results': () => assert.equal(finishes(LINE, {}, [1.5, 'gun down and walk', 'final'], [2, 'away']), 2),
  'told: waits for the cue to stay heard': () => assert.equal(finishes(LINE, told, [2, 'walk away']), 2.4),
  'told: ignores a guess the engine takes back': () => assert.equal(finishes(LINE, told, [1, 'walk away'], [1.3, 'put the gun']), null),
  'told: starts the wait again after a wrong guess': () => assert.equal(finishes(LINE, told, [1, 'walk away'], [1.2, 'put'], [2, 'walk away']), 2.4),
  'told: "the car" is not "the way"': () => assert.equal(finishes("Get in the car, I'll explain on the way.", { takesLine: true, knows: () => true }, [1, 'get in the car']), null),
  'told: leaves an unknown name out of the cue and allows time for it': () => {
    assert.equal(new LineListener('Wait for Kaelith', { cueWords: 2, engine: told }).cue, 'wait for');
    assert.equal(finishes('Wait for Kaelith', told, [1, 'wait for']), 1.8);
  },
  'told: listens for anything when no word is known': () => {
    const line = new LineListener('Kaelith! Brynnoch!', { cueWords: 2, engine: told });
    assert.deepEqual([line.words, line.cue, line.hold], [null, 'kaelith brynnoch', 0]);
  },
  'spells words the way the engine does': () =>
    assert.deepEqual(lineWords('I don’t… talkin’ 10 Cafés, café – Zorb', told.knows), ['i', "don't", 'talkin', 'ten', null, 'cafe', null]),
  'gives Vosk the line, its words and [unk], without repeats': () =>
    assert.deepEqual(JSON.parse(lineGrammar(['no', 'no', 'i'])), ['no no i', 'no', 'i', '[unk]']),
  'hides [unk] from what was heard': () => assert.equal(withoutUnknown('[unk] walk [unk] away'), 'walk away'),
};
for (const [name, test] of Object.entries(tests)) {
  try { test(); } catch (e) { console.error(`✗ ${name}\n${e.message}`); process.exitCode = 1; }
}
if (!process.exitCode) console.log(`${Object.keys(tests).length} tests passed`);
