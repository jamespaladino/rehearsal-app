// The accuracy benchmark as a test, so a change that breaks one format while fixing another fails.
import { test, assert } from './harness.js';
import { nodeSupportsPdf, MIN_NODE } from '../node-pdfjs.js';
import { runBench } from '../bench/run.js';
import { fileURLToPath } from 'url';

const skip = nodeSupportsPdf() ? false : `needs Node ${MIN_NODE}+ for pdf.js (this is ${process.versions.node})`;

test('benchmark: every speech in every format comes out exactly', async () => {
  const results = await runBench({ dirs: [fileURLToPath(new URL('../bench/files', import.meta.url))] });
  assert.ok(results.length >= 36);
  const wrong = results.filter((r) => r.error || r.lines.hit < r.lines.total || r.lines.extra.length || r.words < 0.98);
  assert.deepStrictEqual(wrong.map((r) => `${r.file}: ${r.error || `${r.lines.hit}/${r.lines.total}, words ${r.words.toFixed(2)}`}`), []);
}, { skip });
