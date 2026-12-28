// Text without positions of its own (.txt files, pasted text, Word paragraphs) -> ImportResult.
// Indented text is laid out as pages so the PDF ruleset can read the indents; everything else
// goes to the plain ruleset.
//
//   RichLine { text, indent: inches, align?: 'center' | 'right', gap: boolean }

import { PT_PER_INCH as IN } from './layout.js';
import { finalize } from './model.js';
import { parseLayout } from './parse-layout.js';
import { classifyPlain, shapeOf } from './rulesets/plain.js';

const CW = 7.2; // Courier 12
const LINE = 12;

export function parsePlainText(text) {
  const lines = [];
  let gap = false;
  for (const raw of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n').split('\n')) {
    const line = raw.replace(/\t/g, '     ').replace(/\u00a0/g, ' ');
    if (!line.trim()) { gap = true; continue; }
    lines.push({ text: line.trim(), indent: (line.length - line.trimStart().length) / 10, gap });
    gap = false;
  }
  return parseRichLines(lines, { source: 'text' });
}

export function parseRichLines(lines, { source, title = null } = {}) {
  if (usesIndents(lines)) {
    const result = parseLayout([toPage(lines)]);
    return { ...result, source, title, stats: withoutPages(result.stats), blocks: result.blocks.map((b) => ({ ...b, page: null })) };
  }
  const { blocks, warnings } = classifyPlain(lines.map(({ text, gap }) => ({ text, gap })));
  return finalize({ source, title, blocks, warnings });
}

const withoutPages = ({ pages, ...stats }) => stats;

/** Names set further in than most of the text, more than once, and not a play with names inline. */
function usesIndents(lines) {
  if (!lines.length) return false;
  const shape = shapeOf(lines);
  if (shape.inline >= 3 && shape.inline > shape.stacked) return false;
  const left = Math.min(...lines.map((l) => l.indent));
  const levels = new Set(lines.filter((l) => l.align !== 'center' && l.align !== 'right').map((l) => Math.round((l.indent - left) * 4)));
  const inset = lines.filter((l) => l.indent - left >= 0.4 || l.align).length;
  return levels.size >= 3 && inset >= lines.length * 0.2;
}

/** One tall page, wrapped at the right margin so a long Word paragraph can't pass for a wide row. */
function toPage(lines) {
  const left = Math.min(...lines.map((l) => l.indent));
  const items = [];
  let y = 1.5 * IN;
  for (const l of lines) {
    if (l.gap) y += LINE;
    const indent = 1.5 + l.indent - left;
    const room = l.align ? 60 : Math.max(20, Math.round(((7.5 - indent) * IN) / CW));
    for (const str of wrap(l.text, room)) {
      const w = str.length * CW;
      const x = l.align === 'center' ? (8.5 * IN - w) / 2 : l.align === 'right' ? 7.5 * IN - w : indent * IN;
      items.push({ str, x, y, w, size: 12 });
      y += LINE;
    }
  }
  return { width: 8.5 * IN, height: y + 2 * IN, items };
}

function wrap(text, n) {
  const out = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    if (cur && cur.length + 1 + word.length > n) { out.push(cur); cur = word; } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) out.push(cur);
  return out;
}
