// Word (.docx) -> ImportResult. A .docx is a zip of XML; the browser's own DecompressionStream
// unpacks it (Safari 16.4+, Chrome 103+, Firefox 113+, Node 18+), so there's no library.
//
// Documents made from a screenplay template name their paragraph styles ("Character",
// "Dialogue"), which settles every block. Otherwise the paragraphs' indents and spacing are read.

import { makeBlock, finalize } from './model.js';
import { parseCue, splitSceneNumber } from './text.js';
import { parseRichLines } from './plain-text.js';

const TWIPS = 1440; // per inch

/** The named files in a zip, as text. */
export async function unzip(data, names) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('The file is damaged.');
  const files = {};
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLength));
    if (names.includes(name)) {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const bytes = data.slice(start, start + size);
      files[name] = method === 0 ? new TextDecoder().decode(bytes)
        : await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

export async function parseDocx(data) {
  const files = await unzip(data, ['word/document.xml', 'word/styles.xml']);
  if (!files['word/document.xml']) throw new Error('This isn\'t a Word document.');
  return parseDocxXml(files['word/document.xml'], files['word/styles.xml'] || '');
}

export function parseDocxXml(documentXml, stylesXml = '') {
  const styles = readStyles(stylesXml);
  const paragraphs = [];
  // Deleted text in tracked changes stays out; text boxes repeat their text in a fallback.
  const xml = documentXml.replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '').replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '');
  for (const m of xml.matchAll(/<w:p(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const inner = m[1] || '';
    const ppr = (inner.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [])[1] || '';
    const style = styles.get(attr(ppr, 'pStyle', 'val')) || {};
    const format = { ...style.format, ...readFormat(ppr) };
    const pageBreak = /<w:br\b[^>]*w:type="page"/.test(inner);
    const text = [...inner.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, '').matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<w:noBreakHyphen\/>/g)]
      .map((t) => (t[1] !== undefined ? decode(t[1]) : t[0].startsWith('<w:tab') ? '\t' : t[0].startsWith('<w:noBreak') ? '-' : '\n')).join('');
    paragraphs.push({ text, kind: style.kind, format, pageBreak });
  }

  const count = (kind) => paragraphs.filter((p) => p.kind === kind && p.text.trim()).length;
  if (count('character') >= 1 && count('dialogue') >= 1) return fromStyles(paragraphs);

  const lines = [];
  let gap = false;
  for (const p of paragraphs) {
    if (p.format.before >= 100) gap = true;
    for (const raw of p.text.split('\n')) {
      const lead = raw.match(/^[\t ]*/)[0];
      const text = raw.trim().replace(/\t+/g, ' ');
      if (!text) { gap = true; continue; }
      const indent = ((p.format.left || 0) + (p.format.first || 0)) / TWIPS + [...lead].reduce((n, c) => n + (c === '\t' ? 0.5 : 0.1), 0);
      lines.push({ text, indent, gap, ...(p.format.align ? { align: p.format.align } : {}) });
      gap = false;
    }
    if (p.format.after >= 100) gap = true;
  }
  return parseRichLines(lines, { source: 'docx' });
}

function fromStyles(paragraphs) {
  const blocks = [];
  for (const p of paragraphs) {
    const text = p.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (p.kind === 'character') {
      const cue = parseCue(text.toUpperCase());
      blocks.push(makeBlock('character', cue ? cue.name : text.toUpperCase(), cue ? 1 : 0.8, { meta: { extensions: cue ? cue.extensions : [] } }));
    } else if (p.kind === 'scene_heading') {
      const { text: heading, sceneNumber } = splitSceneNumber(text);
      blocks.push(makeBlock('scene_heading', heading, 1, { meta: sceneNumber ? { sceneNumber } : {} }));
    } else blocks.push(makeBlock(p.kind || 'action', text, p.kind ? 1 : 0.7));
  }
  return finalize({ source: 'docx', blocks });
}

function kindOf(name) {
  const n = name.toLowerCase().replace(/[^a-z]/g, '');
  if (/heading\d*$/.test(n) && /scene|slug/.test(n) || /^slugline/.test(n)) return 'scene_heading';
  if (/parenthetical|^wryly/.test(n)) return 'parenthetical';
  if (/dialog/.test(n)) return 'dialogue';
  // Word's built-in "... Char" styles are character formatting, not a speaker.
  if (/^(?:sp|script|screenplay)?character(?:name|cue)?$/.test(n)) return 'character';
  if (/transition/.test(n)) return 'transition';
  if (/^(?:sp|script|screenplay)?action$|stagedirection/.test(n)) return 'action';
  return undefined;
}

function readStyles(xml) {
  const raw = new Map();
  for (const m of xml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    if (!/w:type="paragraph"/.test(m[1])) continue;
    const id = (m[1].match(/w:styleId="([^"]*)"/) || [])[1];
    raw.set(id, { kind: kindOf(attr(m[2], 'name', 'val') || id || ''), base: attr(m[2], 'basedOn', 'val'), format: readFormat(m[2]) });
  }
  const resolve = (id, depth = 0) => {
    const s = raw.get(id);
    if (!s) return { format: {} };
    const base = s.base && depth < 10 ? resolve(s.base, depth + 1) : { format: {} };
    return { kind: s.kind, format: { ...base.format, ...s.format } };
  };
  return new Map([...raw.keys()].map((id) => [id, resolve(id)]));
}

function readFormat(xml) {
  const out = {};
  const number = (key, tag, ...names) => {
    for (const n of names) { const v = attr(xml, tag, n); if (v !== undefined) { out[key] = Number(v) || 0; return; } }
  };
  number('left', 'ind', 'left', 'start');
  number('first', 'ind', 'firstLine');
  number('before', 'spacing', 'before');
  number('after', 'spacing', 'after');
  const align = attr(xml, 'jc', 'val');
  if (align) out.align = align === 'center' ? 'center' : align === 'right' || align === 'end' ? 'right' : undefined;
  return out;
}

function attr(xml, tag, name) {
  const el = xml.match(new RegExp(`<w:${tag}\\b[^>]*>`));
  return el ? (el[0].match(new RegExp(`\\bw:${name}="([^"]*)"`)) || [])[1] : undefined;
}

function decode(s) {
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
