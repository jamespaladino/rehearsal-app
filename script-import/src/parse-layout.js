// Positioned pages -> ImportResult. Pure: no pdf.js, no DOM, so it's unit-testable with
// hand-built pages (see test-support/synthetic.js). pdf.js extraction lives in pdf.js.

import { PT_PER_INCH as IN, buildRows, rowText } from './layout.js';
import { cleanRows } from './clean.js';
import { finalize, makeBlock, addFlag } from './model.js';
import { isSceneHeading } from './text.js';
import { screenplay } from './rulesets/screenplay.js';
import { plain, classifyPlain, shapeOf, stackedCue } from './rulesets/plain.js';

export const RULESETS = { screenplay };

/**
 * pages: [{ width, height, items: [{ str, x, y, w?, size? }], hasImages? }]  (y from the top)
 * options.ruleset: a ruleset object (default: screenplay, or plain when the indents mean nothing)
 */
export function parseLayout(pages, options = {}) {
  const warnings = [];
  const { rows: allRows, charWidth, lineHeight } = buildRows(pages);

  // Pages with no text: probably scanned. Flag them (no OCR yet).
  const scanned = [];
  pages.forEach((p, i) => {
    const chars = p.items.reduce((n, it) => n + (it.str || '').trim().length, 0);
    if (chars < 20 && (p.hasImages || chars === 0)) scanned.push(i + 1);
  });
  if (scanned.length) {
    warnings.push(`${scanned.length === pages.length ? 'No pages have' : `Page${scanned.length > 1 ? 's' : ''} ${scanned.join(', ')} ${scanned.length > 1 ? 'have' : 'has'}`} a text layer; ${scanned.length === pages.length ? 'this looks like a scanned PDF' : 'they look scanned'}. OCR isn't available yet, so ${scanned.length > 1 ? 'they were' : 'it was'} skipped.`);
  }

  // Title page: the first page when it has no scene heading and looks like a cover.
  const { title, rows: bodyRows } = stripTitlePage(allRows, pages, lineHeight);

  const { rows, removed, leftMargin } = cleanRows(bodyRows, pages);
  const ctx = { leftMargin, charWidth, lineHeight, pages };
  const lines = plainLines(rows, lineHeight);
  const ruleset = options.ruleset || (indentsMeanNothing(lines) ? plain : screenplay);
  const { blocks, warnings: rulesetWarnings = [] } = ruleset === plain ? classifyPlain(lines) : ruleset.classify(rows, ctx);
  warnings.push(...rulesetWarnings);

  // A marker block per scanned page, so the gap is visible in the block list.
  for (const page of scanned) {
    const at = blocks.findIndex((b) => b.page != null && b.page > page);
    const marker = makeBlock('action', `[Page ${page}: no text layer]`, 0.1, { page, flags: ['scanned_page'] });
    if (at === -1) blocks.push(marker); else blocks.splice(at, 0, marker);
  }
  for (const b of blocks) if (b.flags.includes('scanned_page')) addFlag(b, 'low_confidence');

  const result = finalize({ source: 'pdf', title, blocks, warnings, pages: pages.length });
  result.debug = { removed, ruleset: ruleset.id, lineHeight: round(lineHeight), charWidth: round(charWidth), leftMarginInches: round(ctx.leftMargin / IN) };
  return result;
}

function plainLines(rows, lineHeight) {
  return rows.map((r, i) => {
    const prev = rows[i - 1];
    return { text: rowText(r), x: r.segments[0].x, page: r.page, gap: !prev || prev.page !== r.page || r.y - prev.y > lineHeight * 1.25 };
  });
}

/**
 * True for plays and transcripts: names share a row with their lines, or stand above speeches set
 * at the page's left margin (a screenplay's speeches are always set in from its action).
 */
function indentsMeanNothing(lines) {
  const { inline, stacked } = shapeOf(lines);
  if (inline >= 3 && inline > stacked) return true;
  const starts = [];
  lines.forEach((l, i) => {
    let next = lines[i + 1];
    if (next && next.text.startsWith('(') && !next.gap) next = lines[i + 2];
    if (stackedCue(l.text) && next && !next.gap && !stackedCue(next.text)) starts.push(next.x);
  });
  if (starts.length < 3) return false;
  const left = Math.min(...lines.map((l) => l.x));
  return starts.filter((x) => x - left < 0.15 * IN).length >= starts.length * 0.7;
}

const round = (n) => Math.round(n * 100) / 100;

function stripTitlePage(rows, pages, lineHeight) {
  if (pages.length < 2) return { title: null, rows };
  const first = rows.filter((r) => r.page === 1);
  if (!first.length || first.some((r) => isSceneHeading(rowText(r)))) return { title: null, rows };
  // A page of dialogue isn't a cover, even when nothing on it looks like a scene heading (audition
  // sides often start mid-scene). Two names with a line right under them is enough to tell.
  const spoken = first.filter((r, i) => {
    const next = first[i + 1];
    return next && stackedCue(rowText(r)) && next.y - r.y <= lineHeight * 2.5 && /\p{Ll}/u.test(rowText(next)) && !/\bby$/i.test(rowText(r));
  }).length;
  if (spoken >= 2 || first.reduce((n, r) => n + rowText(r).split(/\s+/).length, 0) > 150) return { title: null, rows };
  const width = pages[0].width || 612;
  const texts = first.map(rowText);
  const centred = first.filter((r) => {
    const s = r.segments[0];
    const mid = (s.x + r.segments[r.segments.length - 1].right) / 2;
    return Math.abs(mid - width / 2) < 0.6 * IN;
  }).length;
  const coverWords = texts.some((t) => /\b(?:written by|screenplay by|story by|teleplay by|draft|copyright)\b|^by$|©/i.test(t));
  if (!coverWords && centred < first.length * 0.6) return { title: null, rows };
  // Title: the first centred line below the header area that isn't "by ...", a date or contact
  // details (a running header on the cover isn't the title).
  const isCentred = (r) => Math.abs((r.segments[0].x + r.segments[r.segments.length - 1].right) / 2 - width / 2) < 0.6 * IN;
  const titleRow = first.find((r) => {
    const t = rowText(r);
    return r.y > 0.92 * IN && isCentred(r) && t.length > 1 && !/^(?:by|written by|screenplay by)\b/i.test(t) && !/@|\d{3}.*\d{4}/.test(t);
  });
  return { title: titleRow ? rowText(titleRow).replace(/^["“]|["”]$/g, '') : null, rows: rows.filter((r) => r.page !== 1) };
}
