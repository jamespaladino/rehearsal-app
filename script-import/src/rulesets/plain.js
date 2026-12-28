// Scripts whose indents say nothing: published plays, transcripts, hand-typed scenes and text
// copied out of a PDF. Works from the words and the line breaks instead of positions.
//
// Two shapes:
//   inline   the name and the line share a row     "MARA. Shut the door."   "Mara: Shut the door."
//   stacked  the name has its own row, and the line follows at the same margin
//
//   Line { text, gap: boolean, page?, x? }   gap = blank space above this line

import { makeBlock, addFlag } from '../model.js';
import { isAllCaps, isCueCaps, isSceneHeading, isActHeading, isEndLabel, splitSceneNumber, isTransitionText, isMore, isContinuedMarker, isPageNumber, parseCue, clean } from '../text.js';

export const plain = { id: 'plain', name: 'Plain text or stage play' };

// Labels that look like "Name: text" but aren't people talking.
const NOT_A_NAME = /^(?:title|author|authors|written by|by|credit|source|draft|date|draft date|contact|copyright|setting|time|place|at rise|note|notes|scene|act|characters?|cast|re|subject|from|to|cc|http|https|fade in|fade out|cut to|dissolve to)$/i;
const TITLES = '(?:(?:DR|MR|MRS|MS|MX|ST|PROF|SGT|LT|CAPT|REV|GEN|COL|HON|JR|SR)\\.\\s*)*';
const INLINE = new RegExp(`^(${TITLES}\\p{L}[\\p{L}\\p{N} '’#&/-]{0,30}?)\\s*(\\([^)]*\\))?\\s*([.:])(?:\\s+(\\S.*))?$`, 'u');
const INLINE_TITLE = new RegExp(INLINE.source, 'iu');

/** "MARA. (quietly) Hi." -> { name, extension, text }. A full stop needs a name in capitals. */
export function parseInline(text) {
  const t = text.trim();
  const m = t.match(INLINE_TITLE);
  if (!m) return null;
  const [, name, extension, mark, rest = ''] = m;
  if (NOT_A_NAME.test(name) || isSceneHeading(t) || isTransitionText(t) || isActHeading(t)) return null;
  if (/^(?:DR|MR|MRS|MS|MX|ST|PROF|SGT|LT|CAPT|REV|GEN|COL|HON)$/i.test(name)) return null; // "DR. OKAFOR, sixties, ..."
  if (mark === '.' && (!isAllCaps(name) || !rest)) return null;
  // With a colon, names can be typed as "Mara", but each word has to start with a capital or digit.
  if (!name.split(/\s+/).every((w) => /^[\p{Lu}\p{N}#&(]/u.test(w)) || name.split(/\s+/).length > 4) return null;
  return { name: name.toUpperCase().replace(/’/g, "'"), extension: extension || '', text: rest };
}

/** A name on its own row. Names don't end in punctuation, which is what separates them from "NO!". */
export function stackedCue(text) {
  const t = text.trim().replace(/:$/, '');
  if (/[.!?,;:…-]$/.test(t.replace(/\([^)]*\)/g, '').trim()) || isSceneHeading(t) || isTransitionText(t) || isActHeading(t) || isEndLabel(t) || isMore(t) || isContinuedMarker(t)) return null;
  return isCueCaps(t) ? parseCue(t) : null;
}

/** How many rows look like each shape. Inline names only count when somebody speaks twice. */
export function shapeOf(lines) {
  const names = new Map();
  let stacked = 0;
  lines.forEach((l, i) => {
    const inline = parseInline(l.text);
    if (inline && inline.text) names.set(inline.name, (names.get(inline.name) || 0) + 1);
    else if (stackedCue(l.text) && lines[i + 1] && !stackedCue(lines[i + 1].text)) stacked++;
  });
  const inline = [...names.values()].some((n) => n > 1) ? [...names.values()].reduce((a, b) => a + b, 0) : 0;
  return { inline, stacked, names };
}

export function classifyPlain(input) {
  let lines = input.map((l) => ({ ...l, text: clean(l.text) })).filter((l) => l.text);
  const gaps = lines.filter((l, i) => i && l.gap).length;
  // Nearly every row spaced out (or none) means blank lines carry no information.
  const useGaps = lines.length > 1 && gaps >= lines.length * 0.08 && gaps <= (lines.length - 1) * 0.9;
  if (!useGaps) lines = lines.map((l) => ({ ...l, gap: false }));
  const shape = shapeOf(lines);
  const blocks = shape.inline >= 3 && shape.inline > shape.stacked ? inlineBlocks(lines, shape.names, useGaps) : stackedBlocks(lines, useGaps);
  return { blocks, warnings: [] };
}

const unfinished = (a, b) => !/[.!?…:"”')\]—-]$/.test(a) || /^\p{Ll}/u.test(b);

function headingOrTransition(text, page) {
  if (isSceneHeading(text)) {
    const { text: heading, sceneNumber } = splitSceneNumber(text);
    return makeBlock('scene_heading', heading, 0.95, { page, meta: sceneNumber ? { sceneNumber } : {} });
  }
  if (isActHeading(text)) return makeBlock('scene_heading', text, 0.9, { page });
  if (isTransitionText(text)) return makeBlock('transition', text, 0.9, { page });
  return null;
}

// ---- "MARA. Shut the door." ---------------------------------------------------------------------

function inlineBlocks(lines, names, useGaps) {
  const out = [];
  let para = null; // { cue, text, page, x }
  const flush = () => {
    if (!para) return;
    const { cue, text, page } = para;
    if (cue) {
      const extensions = cue.extension ? parseCue(`X ${cue.extension}`)?.extensions || [] : [];
      // "(V.O.)" belongs to the name; "(quietly)" is a direction.
      const isExtension = /^(?:V\.?\s?O\.?|O\.?\s?S\.?|O\.?\s?C\.?|CONT\b|CONT'D)/i.test(extensions[0] || '');
      out.push(makeBlock('character', cue.name, 0.92, { page, meta: { extensions: isExtension ? extensions : [] } }));
      if (cue.extension && !isExtension) out.push(makeBlock('parenthetical', cue.extension, 0.9, { page }));
      out.push(...splitDirections(text, page));
    } else {
      out.push(makeBlock('action', text, 0.85, { page }));
    }
    para = null;
  };
  for (const l of lines) {
    if (isContinuedMarker(l.text) || isMore(l.text)) continue;
    const block = headingOrTransition(l.text, l.page);
    if (block) { flush(); out.push(block); continue; }
    let cue = parseInline(l.text);
    // A name seen once could be a wrapped sentence with a colon in it ("... I'll say it once / Mara:
    // no"), so the paragraph before it has to have ended.
    if (cue && names.get(cue.name) === 1 && para && !l.gap && unfinished(para.text, l.text)) cue = null;
    const direction = /^[[(]/.test(l.text) && (!para || !para.cue || /[.!?)\]…"”]$/.test(para.text)) && (l.gap || !useGaps) && !cue;
    if (cue || direction) {
      flush();
      para = { cue, text: cue ? cue.text : l.text, page: l.page, x: l.x };
      continue;
    }
    const newPage = para && l.page !== para.lastPage && para.lastPage !== undefined;
    const hanging = para && l.x !== undefined && l.x > para.x + 4;
    const wraps = para && (!l.gap || (newPage && (hanging || unfinished(para.text, l.text)))) && !(!para.cue && /^\[.*\]$/.test(para.text));
    if (wraps) para.text += ' ' + l.text;
    else { flush(); para = { cue: null, text: l.text, page: l.page, x: l.x }; }
    para.lastPage = l.page;
  }
  flush();
  return out.filter((b) => b.text);
}

/**
 * Splits "(quietly) Shut it. (beat) Now." into directions and speech. Only brackets that open or
 * close the speech, or sit between sentences, are directions: "the blue one (mine)" is spoken.
 */
function splitDirections(text, page) {
  const out = [];
  let spoken = '';
  const push = () => { if (spoken.trim()) out.push(makeBlock('dialogue', spoken.trim(), 0.9, { page })); spoken = ''; };
  const re = /\([^)]*\)|\[[^\]]*\]/g;
  let at = 0;
  let m;
  while ((m = re.exec(text))) {
    const before = (spoken + text.slice(at, m.index)).trim();
    if (!before || /[.!?…—-]["”']?$/.test(before)) {
      spoken += text.slice(at, m.index);
      push();
      out.push(makeBlock('parenthetical', m[0], 0.9, { page }));
    } else spoken += text.slice(at, m.index + m[0].length);
    at = m.index + m[0].length;
  }
  spoken += text.slice(at);
  push();
  return out;
}

// ---- Names on their own row ---------------------------------------------------------------------

function stackedBlocks(lines, useGaps) {
  const out = [];
  const isCue = (i) => {
    const cue = stackedCue(lines[i].text);
    const next = lines[i + 1];
    if (!cue || !next || (next.gap && next.page === lines[i].page)) return null;
    if (useGaps && i && !lines[i].gap && lines[i].page === lines[i - 1].page) return null;
    if (headingOrTransition(next.text)) return null;
    return cue;
  };
  // Without blank lines, the widths tell paragraphs apart: a row that stops short, when the next
  // word would have fitted, ended its paragraph. Speeches are set narrower than action, so the
  // rows right after a name give the width of a speech.
  let speechWidth = 0;
  let width = 0;
  lines.forEach((l, i) => {
    width = Math.max(width, l.text.length);
    if (i && isCue(i - 1) && !l.text.startsWith('(')) speechWidth = Math.max(speechWidth, l.text.length);
  });
  // A speech's second row can be a word longer than any first row.
  const firstWidth = speechWidth;
  lines.forEach((l, i) => {
    if (i > 1 && isCue(i - 2) && lines[i - 1].text.length >= firstWidth * 0.85 && l.text.length <= Math.min(firstWidth * 1.2, width * 0.75)) speechWidth = Math.max(speechWidth, l.text.length);
  });
  const ended = (prev, l, w) => prev.length + 1 + l.split(' ')[0].length <= w;

  let speech = null; // { x }
  let parenOpen = false;
  let more = null; // speaker cut off by (MORE)
  let prev = null;
  let afterCue = false;
  const lastOf = () => out[out.length - 1];

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const { text, page } = l;
    const newPage = prev && page !== prev.page;
    if (isContinuedMarker(text)) continue;
    // Page numbers left in copied text (a number right after a name is a line: "1987.").
    if (page === undefined && !afterCue && /^\d{1,3}\.?$/.test(text) && isPageNumber(text)) continue;
    if (isMore(text)) { more = [...out].reverse().find((b) => b.type === 'character')?.text; continue; }

    const fixed = afterCue ? null : headingOrTransition(text, page);
    if (fixed) { out.push(fixed); speech = null; parenOpen = false; prev = l; continue; }

    const cue = afterCue ? null : isCue(i);
    if (cue && !parenOpen) {
      if (!(more && cue.name === more)) out.push(makeBlock('character', cue.name, 0.92, { page, meta: { extensions: cue.extensions } }));
      more = null;
      speech = { x: undefined };
      afterCue = true;
      prev = l;
      continue;
    }

    let confidence = 0.88;
    let continues = !!speech;
    if (speech && !afterCue) {
      const last = lastOf();
      if (newPage) {
        const sameMargin = l.x !== undefined && speech.x !== undefined && Math.abs(l.x - speech.x) < 4;
        const cut = unfinished(prev.text, text);
        continues = cut || (sameMargin && !text.startsWith('('));
        if (continues && !cut) confidence = 0.55;
      } else if (l.gap) continues = false;
      else if (!useGaps && !parenOpen && !text.startsWith('(') && last?.type === 'dialogue') {
        continues = text.length <= speechWidth && !ended(prev.text, text, speechWidth);
      }
    }
    if (continues) {
      const paren = parenOpen || (text.startsWith('(') && (/\)$/.test(text) || !/\)/.test(text)));
      const type = paren ? 'parenthetical' : 'dialogue';
      const last = lastOf();
      if (last && last.type === type && (type === 'dialogue' || parenOpen)) {
        last.text += ' ' + text;
        last.confidence = Math.min(last.confidence, confidence);
      } else out.push(makeBlock(type, text, confidence, { page }));
      parenOpen = paren && !/\)$/.test(text);
      if (!paren && speech.x === undefined) speech.x = l.x;
      if (l.x === undefined) speech.x = undefined;
    } else {
      speech = null;
      parenOpen = false;
      const last = lastOf();
      const joins = last && last.type === 'action' && prev
        && (newPage ? unfinished(last.text, text) : !l.gap && (useGaps || !ended(prev.text, text, width)));
      if (joins) last.text += ' ' + text;
      else out.push(makeBlock('action', text, 0.85, { page }));
    }
    afterCue = false;
    prev = l;
  }
  // A lone word in capitals with nothing under it was never a name.
  out.forEach((b, i) => { if (b.type === 'character' && !['dialogue', 'parenthetical'].includes(out[i + 1]?.type)) addFlag(b, 'no_dialogue'); });
  return out;
}
