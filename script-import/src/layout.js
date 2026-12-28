// Positioned text -> rows of segments. Input is format-neutral, so tests can build it directly:
//
//   Page { width, height, items: Item[], hasImages?: boolean }      (points, 72 per inch)
//   Item { str, x, y, w?, size? }   x = left edge, y = baseline measured from the TOP of the page
//
// Output rows (one per visual line), each split into segments where there's a wide horizontal
// gap, so side-by-side text (dual dialogue, margin scene numbers, revision asterisks) stays apart.
//
//   Row { page, y, segments: Segment[] }
//   Segment { text, x, right, y, page, size }

export const PT_PER_INCH = 72;

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export { median };

const STAMP_WORDS = /^(?:[<←–—\s-]*)(?:start|end|stop|begin|scene|sc\.?|role|fyi|pages?|\d+ (?:scenes?|pages?))\b/i;

/**
 * Casting offices type over a script: START, END, the role, "Sc 1". Scripts are set in a
 * fixed-width font and those notes aren't, so in a fixed-width script anything else is a note,
 * unless it sits inside a line of the script (a word in a substituted font).
 */
function stampTest(pages) {
  const all = pages.flatMap((p) => p.items).filter((it) => it.str?.trim() && it.w && it.size);
  const chars = (items) => items.reduce((n, it) => n + it.str.length, 0);
  const total = chars(all);
  const fixed = (it) => { const r = it.w / it.str.length / it.size; return r > 0.54 && r < 0.625; };
  if (!total || chars(all.filter(fixed)) < total * 0.8) return () => false;
  const named = chars(all.filter((it) => it.family === 'monospace')) > total * 0.8;
  const size = median(all.filter(fixed).map((it) => it.size));
  const other = (it) => !!it.family && ((named && it.family !== 'monospace') || (it.str.length > 3 && !fixed(it)) || Math.abs(it.size - size) > size * 0.15);
  return (it, page) => {
    if (!other(it)) return false;
    if (STAMP_WORDS.test(it.str.trim())) return true;
    return !page.items.some((o) => o !== it && o.str.trim() && !other(o) && Math.abs(o.y - it.y) < 2
      && (Math.abs(o.x - (it.x + it.w)) < size * 1.3 || Math.abs(it.x - (o.x + o.w)) < size * 1.3));
  };
}

/** Average character width of an item (Courier 12pt is 7.2pt). */
function charWidth(item) {
  const n = item.str.length;
  if (item.w && n) return item.w / n;
  return (item.size || 12) * 0.6;
}

export function buildRows(pages) {
  const rows = [];
  const widths = [];
  const isStamp = stampTest(pages);
  pages.forEach((page, pi) => {
    const items = [];
    for (const it of page.items) {
      if (!it.str || !it.str.trim() || isStamp(it, page)) continue;
      const cw = charWidth(it);
      widths.push(cw);
      // Some PDFs indent with spaces inside one text run: move x to the first visible character.
      const lead = it.str.length - it.str.trimStart().length;
      const str = it.str.trim();
      const x = it.x + lead * cw;
      items.push({ str, x, right: x + str.length * cw, y: it.y, size: it.size || 12, cw });
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    dropOverprints(items);
    // Group into rows: items whose baselines are within 40% of the font size.
    const pageRows = [];
    for (const it of items) {
      const row = pageRows[pageRows.length - 1];
      if (row && Math.abs(it.y - row.y) <= it.size * 0.4) row.items.push(it);
      else pageRows.push({ y: it.y, items: [it] });
    }
    for (const row of pageRows) {
      row.items.sort((a, b) => a.x - b.x);
      const segments = [];
      for (const it of row.items) {
        const seg = segments[segments.length - 1];
        // Same segment when the gap is under ~2.5 characters (a normal word space is 1).
        // A revision asterisk always stands alone, even beside a line that runs to the margin.
        if (seg && it.x - seg.right <= it.cw * 2.5 && !/^\*+$/.test(it.str)) {
          const gap = it.x - seg.right > it.cw * 0.3 ? ' ' : '';
          seg.text += gap + it.str;
          seg.right = Math.max(seg.right, it.right);
        } else {
          segments.push({ text: it.str, x: it.x, right: it.right, y: row.y, page: pi + 1, size: it.size });
        }
      }
      rows.push({ page: pi + 1, y: row.y, segments });
    }
  });
  const size = median(rows.flatMap((r) => r.segments.map((s) => s.size))) || 12;
  return { rows, charWidth: median(widths) || 7.2, lineHeight: lineHeight(rows, size) };
}

/**
 * The document's single-spaced line height: the smallest gap between consecutive rows that's at
 * least 3/4 of the font size (blank lines double the gap, so the most common gap can be wrong).
 */
function lineHeight(rows, size) {
  let best = null;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].page !== rows[i - 1].page) continue;
    const g = rows[i].y - rows[i - 1].y;
    if (g >= size * 0.75 && (best === null || g < best)) best = g;
  }
  return best && best < size * 2.5 ? best : size;
}

/**
 * Bold and shadowed text is sometimes drawn twice, a hair apart, which would read as "ANNA ANNA".
 * Keeps the first of any items with the same text in (nearly) the same place.
 */
function dropOverprints(items) {
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length && items[j].y - items[i].y <= items[i].size * 0.2; j++) {
      if (items[j].str === items[i].str && Math.abs(items[j].x - items[i].x) < items[i].cw * 0.5) items.splice(j--, 1);
    }
  }
}

/** Joins a row's segments into one string (used when a row isn't treated as columns). */
export function rowText(row) {
  return row.segments.map((s) => s.text).join(' ');
}
