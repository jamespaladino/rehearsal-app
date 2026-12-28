import { test, assert } from './harness.js';
import { wordsToItems, mendNames } from '../src/ocr-words.js';
import { parseLayout } from '../src/parse-layout.js';

const CW = 7.2;
/** A line of typing as the reader reports it: one box per word, only as wide as the ink. */
const line = (text, x, baseline, confidence = 95) => {
  const words = [];
  for (const m of text.matchAll(/\S+/g)) {
    const at = x + m.index * CW;
    words.push({ text: m[0], confidence, x0: at + 0.7, x1: at + m[0].length * CW - 0.7 - (/[.,!]$/.test(m[0]) ? 2 : 0), baseline });
  }
  return words;
};
const word = (text, x0, x1, baseline, confidence) => ({ text, x0, x1, baseline, confidence });
const page = [
  ...line('INT. BOATHOUSE - NIGHT', 108, 72),
  ...line('Rain hammers the roof of the boathouse.', 108, 96),
  ...line('MARA', 252, 120),
  ...line('I have been waiting here since', 180, 132),
  ...line('1987.', 180, 144),
  ...line('TOBY', 252, 168),
  ...line('Then one more hour is nothing.', 180, 180),
  ...line('Mara considers throwing the torch.', 108, 204),
];
const strings = (words) => wordsToItems([words])[0].map((it) => it.str);
const read = (words) => parseLayout([{ width: 612, height: 792, items: wordsToItems([words])[0], scanned: true }]);

test('a scan: typed words become a script, short last lines included', () => {
  const r = read(page);
  assert.deepStrictEqual(r.blocks.map((b) => b.type), ['scene_heading', 'action', 'character', 'dialogue', 'character', 'dialogue', 'action']);
  assert.strictEqual(r.blocks[3].text, 'I have been waiting here since 1987.');
  assert.deepStrictEqual(r.warnings, []);
});

test('a scan: arrows, margin notes, START and casting footers are left out', () => {
  const noise = [
    word('>', 40, 50, 132, 60), word('[7]', 583, 598, 144, 20), word('Fy', 581, 590, 180, 43), word('START', 30, 62, 168, 92),
    ...line('Role: MARA', 60, 30), ...line('Sides by Breakdown Services', 190, 765),
  ];
  assert.deepStrictEqual(strings([...page, ...noise]).join(' '), strings(page).join(' '));
});

test('a scan: digits read inside words are mended', () => {
  assert.deepStrictEqual(strings([...page, ...line("I'11 go. 0ld boat, and 1 want Mara''s.", 180, 230)]).slice(-8).join(' '), "I'll go. Old boat, and I want Mara's.");
});

test('a scan: a word the reader was unsure of is flagged for review', () => {
  const r = read(page.map((w) => (w.text === 'nothing.' ? { ...w, confidence: 40 } : w)));
  assert.deepStrictEqual(r.blocks.filter((b) => b.flags.includes('misread')).map((b) => b.text), ['Then one more hour is nothing.']);
});

test('a scan: a name misread by one letter joins its character', () => {
  const cue = (text) => ({ type: 'character', text });
  const blocks = [cue('SECURITY GUARD'), cue('SECURITY GUARD'), cue('SECURITY GUARC'), cue('GUARD 1'), cue('GUARD 2')];
  mendNames(blocks);
  assert.deepStrictEqual(blocks.map((b) => b.text), ['SECURITY GUARD', 'SECURITY GUARD', 'SECURITY GUARD', 'GUARD 1', 'GUARD 2']);
});

test('scanned pages nobody read are reported, and blank ones are not', () => {
  const items = wordsToItems([page])[0];
  const size = { width: 612, height: 792 };
  assert.match(parseLayout([{ ...size, items: [], unread: true }]).warnings[0], /scan/);
  assert.match(parseLayout([{ ...size, items }, { ...size, items: [], unread: true }]).warnings[0], /^Page 2 is a scan/);
  assert.deepStrictEqual(parseLayout([{ ...size, items }, { ...size, items: [] }]).warnings, []);
});
