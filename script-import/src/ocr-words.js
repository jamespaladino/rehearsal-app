// Words read from a scan -> the positioned items parseLayout expects. Pure, so it runs in tests.
//
// A scan also has arrows, borders, handwriting and casting notes, which come back as odd words.
// Scripts are typed in a fixed-width font, so the spacing of a word's letters shows whether it
// belongs to the script.

import { median } from './layout.js';

const letters = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;

/**
 * pages: the words read on each scanned page, [{ text, confidence, x0, x1, baseline }] in points
 * -> each page's [{ str, x, y, w, size, family, unsure? }]
 */
export function wordsToItems(pages) {
  const read = pages.map((words) => words.filter((w) => w.text.trim() && w.x1 > w.x0).map((w) => ({ ...w, text: w.text.trim() })));
  const all = read.flat();
  const cw = median(all.filter((w) => w.text.length >= 4 && w.confidence > 80).map(pitch)) || 7.2;
  // Scripts set in Times and the like have no fixed pitch, so there a clear reading has to do.
  const long = all.filter((w) => w.text.length >= 5 && w.confidence > 80);
  const fixed = long.filter((w) => Math.abs(pitch(w) - cw) < cw * 0.03).length > long.length * 0.4;
  const typed = (w) => (fixed ? Math.abs(pitch(w) - cw) < cw * (w.text.length >= 6 ? 0.08 : 0.16) : w.confidence > 60);
  return read.map((words) => pageItems(words, { cw, fixed, typed }));
}

// The width of one letter. The box stops at the ink, so a word is a little short of its full width,
// and shorter still when it starts or ends with a small mark.
const SMALL = /[.,'’‘:;!|()]/;
const pitch = (w) => (w.x1 - w.x0) / (w.text.length - 0.2 - (SMALL.test(w.text[0]) ? 0.3 : 0) - (SMALL.test(w.text.at(-1)) ? 0.3 : 0));

function pageItems(seen, { cw, fixed, typed }) {
  // Where the script's text starts: the leftmost place that several rows of typed words share.
  const rows = [];
  for (const w of seen) {
    const row = rows.find((r) => Math.abs(r[0].baseline - w.baseline) < 3);
    if (row) row.push(w); else rows.push([w]);
  }
  const starts = rows.map((r) => r.filter((w) => w.text.length >= 2 && letters(w.text) >= 2 && typed(w) && w.confidence > 60).sort((a, b) => a.x0 - b.x0)[0]?.x0).filter((x) => x !== undefined).sort((a, b) => a - b);
  const left = starts.find((x) => starts.filter((y) => Math.abs(y - x) < 4).length >= Math.min(3, starts.length)) ?? 0;

  const out = [];
  for (const row of rows) {
    row.sort((a, b) => a.x0 - b.x0);
    const all = row.map((w) => w.text).join(' ');
    const length = (list) => list.filter((w) => !BESIDE.test(w.text)).reduce((n, w) => n + w.text.length, 0);
    if (NOTE_ROW.test(all) || /^[\d\s/|.]+$/.test(all) && row.length > 1) continue;
    if (length(row.filter(typed)) < length(row) * 0.5 && length(row) > 5) continue; // a footer or a stamp
    row.forEach((w, i) => {
      const gapBefore = i ? w.x0 - row[i - 1].x1 : Infinity;
      const gapAfter = i + 1 < row.length ? row[i + 1].x0 - w.x1 : Infinity;
      const dash = /^(?:-{1,3}|[–—]+)$/.test(w.text);
      const good = typed(w) && letters(w.text) >= 2;
      // Margin notes and arrows. Scene numbers stay: the parser knows them.
      if (w.x1 < left - 2 && !(good && w.confidence > 60) && !/^[A-Z]?\d{1,3}[A-Z]?$/.test(w.text)) return;
      if (!letters(w.text) && !dash && !/^(?:\.{2,4}|…|&|\*)$/.test(w.text)) return;
      if (w.confidence < 30 && !good && !dash) return;
      // Scraps of arrows and watermarks: a letter or two on their own, away from the line.
      const gaps = [gapBefore, gapAfter].filter(Number.isFinite);
      const apart = !gaps.length || Math.min(...gaps) > cw * 2.5;
      if (w.text.length <= 3 && (/[[\]{}<>=£€°]/.test(w.text) || (apart && (!good || w.confidence < 70) && !/^(?:[A-Z]?\d+[A-Z]?\.?|\*+)$/.test(w.text)))) return;
      if (/^[^\W\dIaA]$/.test(w.text) && w.confidence < 90) return;
      if (w.text === '&' && (i === 0 || i === row.length - 1)) return;
      // START and END written beside a line, with a gap no typed line has.
      if (BESIDE.test(w.text) && (!gaps.length || Math.max(...gaps) > cw * 2)) return;
      const meansI = w.text === '1' && /^[a-z']/.test(row[i + 1]?.text || '');
      const text = meansI ? 'I' : fixDigits(w.text.replace(/^[|\\~»€©®]+|[|\\~«€©®]+$/g, ''));
      if (!text) return;
      // A typed word gets its full width back, since the layout tells typing from stamps by it.
      const isTyping = fixed && (w.text.length < 4 || typed(w));
      out.push({
        str: text, x: w.x0, y: w.baseline, w: isTyping ? text.length * cw : w.x1 - w.x0, size: cw / 0.6, family: isTyping ? 'monospace' : 'other',
        ...(meansI || letters(text) >= 3 && w.confidence < 50 ? { unsure: true } : {}),
      });
    });
  }
  return out;
}

const BESIDE = /^\W*(?:START|END|STOP)\W*$/;
const NOTE_ROW = /^\W*(?:role:|fyi\b|(?:scene|sc\.?|page)\s*\d+\s*(?:of|0f|\/)?\s*\d*\W*$|sides\s*by\b)|\b(?:pg|page)\.?\s*\S{1,3}\s*(?:of|\/)\s*\d+\W*$/i;

/** Letters read as digits inside a word: "I'11" -> "I'll", "0ld" -> "Old", "1s" -> "is". */
function fixDigits(t) {
  return t.replace(/^\(0(?=\.\s?[SC]\b)/, '(O').replace(/(['’‘]){2,}(?=[a-z])/gi, "'").replace(/(['’])11\b/g, '$1ll').replace(/^0(?=[a-z]{2})/, 'O').replace(/^1(?=[stnf]$)/, 'i').replace(/(?<=[a-z])1(?=[a-z])/g, 'l').replace(/(?<=[a-z])0(?=[a-z])/g, 'o');
}

/**
 * A misread letter turns one character into two ("DR. OKAF0R"). In a scan, a name used once
 * that's a letter away from a name used more is that name.
 */
export function mendNames(blocks) {
  const counts = new Map();
  for (const b of blocks) if (b.type === 'character') counts.set(b.text, (counts.get(b.text) || 0) + 1);
  for (const b of blocks) {
    if (b.type !== 'character' || counts.get(b.text) > 1 || b.text.length < 4) continue;
    const match = [...counts].find(([name, n]) => n > 1 && name.length === b.text.length && [...name].filter((c, i) => c !== b.text[i]).length === 1);
    if (match && !/\d$/.test(match[0])) b.text = match[0];
  }
}
