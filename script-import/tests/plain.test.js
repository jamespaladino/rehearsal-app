import { test, assert } from './harness.js';
import { importScript, toRehearsalScript, scriptTitle, detectFormat } from '../src/index.js';
import { parseInline, stackedCue } from '../src/rulesets/plain.js';
import { parseLayout } from '../src/parse-layout.js';
import { layout } from '../test-support/synthetic.js';

const bytes = (s) => new TextEncoder().encode(s);

test('inline names: plays, colons, titles and things that only look like names', () => {
  assert.deepStrictEqual(parseInline('MARA (quietly). Shut it.'), { name: 'MARA', extension: '(quietly)', text: 'Shut it.' });
  assert.strictEqual(parseInline('Dr. Okafor: Hello.').name, 'DR. OKAFOR');
  assert.strictEqual(parseInline('DR. OKAFOR, sixties, picks her way along.'), null);
  assert.strictEqual(parseInline('INT. KITCHEN - DAY'), null);
  assert.strictEqual(parseInline('Setting: A kitchen.'), null);
  assert.strictEqual(parseInline('Tell them: the bride is fine.'), null);
});

test('a shouted line is not a name', () => {
  assert.strictEqual(stackedCue('NO!'), null);
  assert.strictEqual(stackedCue('MARA (V.O.)').name, 'MARA');
});

test('sides that start with dialogue are not mistaken for a title page', () => {
  const page = [['character', 'ANNA'], ['dialogue', 'Hello there.'], ['blank'], ['character', 'BEN'], ['dialogue', 'Hello yourself.'], ['blank']];
  const r = parseLayout(layout([...page, ['pagebreak'], ...page]));
  assert.strictEqual(r.characters.reduce((n, c) => n + c.speeches, 0), 4);
});

test('text files saved by Windows editors keep their quotes', async () => {
  const text = 'MARA\nDon\x92t.\n\nTOBY\nFine.\n';
  const r = await importScript({ name: 'a.txt', data: Uint8Array.from(text, (c) => c.charCodeAt(0)) });
  assert.strictEqual(r.blocks[1].text, "Don't.");
});

test('.txt with Fountain syntax is still read as Fountain', async () => {
  const r = await importScript({ name: 'a.txt', data: bytes('Title: Boats\n\n.THE JETTY\n\n@McCoy\nHello.\n') });
  assert.strictEqual(r.source, 'fountain');
  assert.strictEqual(r.title, 'Boats');
});

test('files that can\'t be read say what to do', async () => {
  await assert.rejects(importScript({ name: 'a.pages', data: bytes('PK\x03\x04') }), /Save it as a PDF/);
  await assert.rejects(importScript({ name: 'a.png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }), /picture/);
  assert.strictEqual(detectFormat('a.docx', bytes('PK\x03\x04')), 'docx');
});

test('script names skip software leftovers', () => {
  assert.strictEqual(scriptTitle({ title: 'Microsoft Word - Boats.docx' }, 'x.pdf'), 'Boats');
  assert.strictEqual(scriptTitle({ title: 'Untitled' }, 'My_scene v2 (1).pdf'), 'My scene v2');
});

test('unsure blocks are marked for the editor, and a name with no line is kept', () => {
  const r = parseLayout(layout([['heading', 'INT. A - DAY'], ['blank'], ['action', 'Rain.'], ['blank'], ['character', 'ANNA'], ['dialogue', 'Hi.'], ['blank'], ['character', 'BEN'], ['blank'], ['action', 'He waits.']]));
  const s = toRehearsalScript(r, { meCharacter: 'ANNA' });
  assert.deepStrictEqual(s.turns.filter((t) => t.check).map((t) => t.text), ['BEN']);
});

test('a one-off near-copy of a bigger part is marked', () => {
  const say = (name, text) => [['character', name], ['dialogue', text], ['blank']];
  const r = parseLayout(layout([['heading', 'INT. BAR - DAY'], ['blank'], ['action', 'Rain.'], ['blank'],
    ...say('FRANK THE POSTMAN', 'One.'), ...say('MARA', 'Two.'), ...say('FRANK THE POSTMAN', 'Three.'), ...say('FRANK POSTMAN', 'Four.'), ...say('FRANK THE POSTMAN', 'Five.'), ...say('YOUNG MARA', 'Six.')]));
  assert.deepStrictEqual(r.blocks.filter((b) => b.review).map((b) => b.text), ['FRANK POSTMAN']);
});
