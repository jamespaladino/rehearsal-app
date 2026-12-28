// Entry point: import a screenplay file of any supported format into blocks.
//
//   import { importScript } from './script-import/src/index.js';
//   const result = await importScript({ name: 'draft.pdf', data: uint8Array }, { pdfjs });
//   const script = toRehearsalScript(result, { meCharacter: 'ANNA' });
//
// Formats: PDF (needs the pdf.js module), Word (.docx), Final Draft (.fdx), Fountain
// (.fountain / .spmd) and plain text (.txt, or anything typed or pasted).

import { readPdfPages } from './pdf.js';
import { parseLayout, RULESETS } from './parse-layout.js';
import { parseFountain } from './fountain.js';
import { parseFdx } from './fdx.js';
import { parseDocx } from './docx.js';
import { parsePlainText } from './plain-text.js';

export { parseLayout, RULESETS, parseFountain, parseFdx, parseDocx, parsePlainText };
export { toRehearsalScript, scriptTitle } from './convert.js';
export { retypeBlock, acceptBlock, deleteBlock } from './edit.js';
export { BLOCK_TYPES, FLAGS, REVIEW_THRESHOLD, guessMyCharacter } from './model.js';

const starts = (data, ...bytes) => !!data && bytes.every((b, i) => data[i] === b);

/** 'pdf' | 'docx' | 'fdx' | 'fountain' | 'text', from the bytes first and the file name second. */
export function detectFormat(name = '', data) {
  if (starts(data, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  if (starts(data, 0x50, 0x4b, 3, 4) && !/\.pages$/i.test(name)) return 'docx';
  const head = data ? decodeText(data.subarray(0, 600)) : '';
  if (/\.fdx$/i.test(name) || /<FinalDraft\b/.test(head)) return 'fdx';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.(?:fountain|spmd)$/i.test(name)) return 'fountain';
  return 'text';
}

// Files people will try that can't be read here, and what to do about it.
function unsupported(name = '', data) {
  if (/\.(?:pages|doc|rtf|odt|gdoc|wpd|celtx|fadein|highland)$/i.test(name) && !starts(data, 0x25, 0x50, 0x44, 0x46)
    && !(/\.doc$/i.test(name) && starts(data, 0x50, 0x4b))) return 'Save it as a PDF, then import that.';
  if (starts(data, 0xd0, 0xcf, 0x11, 0xe0)) return 'Save it as a PDF, then import that.';
  if (starts(data, 0x89, 0x50, 0x4e, 0x47) || starts(data, 0xff, 0xd8, 0xff) || /\.(?:png|jpe?g|heic|gif|webp)$/i.test(name)) return 'It’s a picture. Import a PDF with text you can select.';
  return null;
}

/** UTF-8, or UTF-16 / Windows-1252 as older editors save it. */
function decodeText(data) {
  if (starts(data, 0xff, 0xfe)) return new TextDecoder('utf-16le').decode(data);
  if (starts(data, 0xfe, 0xff)) return new TextDecoder('utf-16be').decode(data);
  // `stream` allows a character cut off at the end of the sample detectFormat reads.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data, { stream: true }); }
  catch (e) { return new TextDecoder('windows-1252').decode(data); }
}

/** Syntax only Fountain uses. A .txt without any is read as plain text. */
function looksLikeFountain(text) {
  return /^\s*title:\s/i.test(text) || /^(?:\.(?!\.)[A-Za-z]|@\p{L}|>\s*\S|={3,}\s*$|#+\s)/mu.test(text) || /\[\[[\s\S]*?\]\]|\/\*[\s\S]*?\*\/|^[^\n]*\^\s*$/m.test(text);
}

/**
 * @param {{ name?: string, data?: Uint8Array, text?: string }} file
 * @param {{ pdfjs?: object, ruleset?: object, readScan?: Function, onProgress?: Function }} options
 */
export async function importScript(file, options = {}) {
  const result = await read(file, options);
  if (result.blocks.length && !result.characters.length && !result.warnings.length) {
    result.warnings.push('No character names found, so there are no lines to rehearse.');
  }
  return result;
}

async function read(file, options) {
  const problem = unsupported(file.name, file.data);
  if (problem) throw new Error(problem);
  const format = file.text != null
    ? (/\.fdx$/i.test(file.name || '') || /<FinalDraft\b/.test(file.text) ? 'fdx' : /\.(?:fountain|spmd)$/i.test(file.name || '') ? 'fountain' : 'text')
    : detectFormat(file.name, file.data);
  if (format === 'pdf') {
    if (!options.pdfjs) throw new Error('Importing a PDF needs the pdf.js module (options.pdfjs).');
    const { pages, title } = await readPdfPages(file.data, options.pdfjs, options);
    const result = parseLayout(pages, { ruleset: options.ruleset });
    if (!result.title && title) result.title = title;
    return result;
  }
  if (format === 'docx') return parseDocx(file.data);
  const text = file.text != null ? file.text : decodeText(file.data);
  if (format === 'fdx') return parseFdx(text);
  if (format === 'fountain' || looksLikeFountain(text)) return parseFountain(text);
  const result = parsePlainText(text);
  return result.characters.length ? result : parseFountain(text);
}
