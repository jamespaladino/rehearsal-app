// Reads script files for the app's import flow. The parsing itself is in src/.
//
//   const result = await readScriptFile(file);
//   const script = toRehearsalScript(result, { title, meCharacter });

import { importScript, toRehearsalScript, scriptTitle } from './src/index.js';

const PDFJS = new URL('../vendor/pdfjs-4.10.38/pdf.min.mjs', import.meta.url).href;
const PDF_WORKER = new URL('../vendor/pdfjs-4.10.38/pdf.worker.min.mjs', import.meta.url).href;
export { toRehearsalScript, scriptTitle };

let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(PDFJS);
    pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER;
  }
  return pdfjs;
}

/** Reads a File (PDF, Word, Final Draft, Fountain, text) into an ImportResult. pdf.js loads only for PDFs. */
export async function readScriptFile(file, { onProgress } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const isPdf = data.length > 4 && String.fromCharCode(...data.subarray(0, 4)) === '%PDF';
  if (!isPdf) return importScript({ name: file.name, data });
  let reader = null; // loaded on the first scanned page
  try {
    return await importScript({ name: file.name, data }, {
      pdfjs: await loadPdfjs(),
      onProgress,
      readScan: async (page) => (reader ||= await (await import('./ocr.js')).openReader()).read(page),
    });
  } finally {
    await reader?.close();
  }
}
