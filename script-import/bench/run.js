// Import accuracy benchmark: node script-import/bench/run.js [filter] [--diff]
//
// Reads every file in bench/files, compares the result with its answer key and prints two scores:
//   words   share of the script's words that got the right type and the right speaker
//   lines   share of speeches that came out exactly right (speaker and full text). This is the
//           one a rehearsal depends on: a wrong speech means a missed or mangled cue.
// To score a real script, put it in fixtures/real/ with a hand-checked .json beside it.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { importScript } from '../src/index.js';
import { loadPdfjs } from '../node-pdfjs.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const norm = (t) => t.replace(/[’‘]/g, "'").toUpperCase();
const tokens = (blocks, who) => blocks.flatMap((b) => norm(b.text).split(/\s+/).filter(Boolean).map((w) => ({ w, label: `${b.type}|${who(b) || ''}` })));

/** Words of the key matched in order (longest common subsequence), and how many have the right label. */
function wordScore(want, got) {
  const n = want.length, m = got.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  // A match with the right label counts slightly more, so repeated words align sensibly.
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const s = want[i].w === got[j].w ? 100 + (want[i].label === got[j].label ? 1 : 0) : 0;
    L[i][j] = Math.max(L[i + 1][j], L[i][j + 1], s ? s + L[i + 1][j + 1] : 0);
  }
  let i = 0, j = 0, right = 0;
  while (i < n && j < m) {
    const s = want[i].w === got[j].w ? 100 + (want[i].label === got[j].label ? 1 : 0) : 0;
    if (s && L[i][j] === s + L[i + 1][j + 1]) { if (want[i].label === got[j].label) right++; i++; j++; }
    else if (L[i][j] === L[i + 1][j]) i++; else j++;
  }
  // Extra words (page numbers, watermarks) count against the score too.
  return right / Math.max(n, m, 1);
}

/** Consecutive speeches as "WHO: text", parentheticals left out. */
function speeches(blocks) {
  const out = [];
  let cur = null;
  for (const b of blocks) {
    if (b.type === 'character') out.push(cur = { who: b.text, text: '' });
    else if (b.type === 'dialogue' && cur) cur.text += ' ' + b.text;
    else if (b.type !== 'parenthetical') cur = null;
  }
  return out.map((s) => norm(`${s.who}: ${s.text.trim().replace(/\s+/g, ' ')}`));
}

function speechScore(want, got) {
  const pool = [...got];
  let hit = 0;
  for (const s of want) { const i = pool.indexOf(s); if (i >= 0) { hit++; pool.splice(i, 1); } }
  return { hit, total: want.length, extra: pool, missed: want.filter((s) => !got.includes(s)) };
}

/** Scores an import against its key. */
export function score(key, result) {
  return {
    words: wordScore(tokens(key.blocks, (b) => b.who), tokens(result.blocks, (b) => (b.type === 'character' ? b.text : b.meta.character))),
    lines: speechScore(speeches(key.blocks), speeches(result.blocks)),
  };
}

export async function runBench({ filter = '', dirs = [path.join(here, 'files'), path.join(here, '../fixtures/real')] } = {}) {
  const pdfjs = await loadPdfjs();
  const results = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /\.(pdf|txt|docx|fountain|fdx)$/i.test(x) && x.includes(filter)).sort()) {
      const keyFile = path.join(dir, f.replace(/\.[^.]+$/, '.json'));
      if (!fs.existsSync(keyFile)) continue;
      const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
      try {
        const r = await importScript({ name: f, data: new Uint8Array(fs.readFileSync(path.join(dir, f))) }, { pdfjs });
        results.push({ file: f, ...score(key, r), review: r.stats.review, blocks: r.stats.blocks, result: r });
      } catch (e) {
        results.push({ file: f, words: 0, lines: { hit: 0, total: speeches(key.blocks).length, extra: [], missed: [] }, error: e.message });
      }
    }
  }
  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const diff = args.includes('--diff');
  const results = await runBench({ filter: args.find((a) => !a.startsWith('--')) || '' });
  const pct = (x) => `${Math.round(x * 100)}%`.padStart(5);
  console.log(`${'file'.padEnd(30)}words  lines          to review`);
  for (const r of results) {
    console.log(`${r.file.padEnd(30)}${pct(r.words)}  ${pct(r.lines.hit / r.lines.total)} (${r.lines.hit}/${r.lines.total})  ${r.error ? 'failed: ' + r.error : `${r.review} of ${r.blocks}`}`);
    if (diff) {
      r.lines.missed.forEach((s) => console.log('   missed  ' + s));
      r.lines.extra.forEach((s) => console.log('   extra   ' + s));
      if (r.result && r.words < 0.995) r.result.blocks.forEach((b) => console.log(`     ${b.type.padEnd(14)}${b.review ? '!' : ' '} ${b.text}`));
    }
  }
  const mean = (f) => results.reduce((s, r) => s + f(r), 0) / results.length;
  console.log(`${'average'.padEnd(30)}${pct(mean((r) => r.words))}  ${pct(mean((r) => r.lines.hit / r.lines.total))}`);
}
