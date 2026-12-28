// pdf.js adapter: PDF bytes -> positioned pages for parseLayout. The pdf.js module is passed in,
// so the same code runs in the browser (vendor/pdfjs-4.10.38/pdf.min.mjs) and in Node 20+.

import { wordsToItems } from './ocr-words.js';
import { drawingOrder, isCovered, removeFalseSpaces } from './pdf-order.js';

// A page to read by eye: a picture of a page, perhaps with a casting site's typed stamp on top, or
// letters drawn as shapes. A blank page isn't one.
function isScan(items, drawn, ops, { width, height }) {
  const chars = items.reduce((sum, it) => sum + it.str.trim().length, 0);
  const pictured = drawn.images.reduce((sum, [x0, y0, x1, y1]) => sum + (x1 - x0) * (y1 - y0), 0);
  if (chars < 20) return drawn.images.length > 0 || ops.fnArray.length > 200;
  return chars < 300 && pictured > width * height * 0.5;
}

/**
 * @param {Uint8Array} data
 * @param {object} pdfjs  the pdf.js module (with GlobalWorkerOptions.workerSrc already set)
 * @param {{ readScan?: (page) => Promise<object[]>, onProgress?: (page, pages) => void }} [options]
 *   readScan reads the words on a scanned page (script-import/ocr.js); without it they're marked unread
 * @returns {Promise<{ pages, title }>}  pages: [{ width, height, items, unread?, scanned? }]
 */
export async function readPdfPages(data, pdfjs, { readScan, onProgress } = {}) {
  const doc = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const ops = await page.getOperatorList();
      const drawn = drawingOrder(ops, pdfjs.OPS);
      const items = [];
      for (const it of content.items) {
        if (typeof it.str !== 'string' || !it.str) continue;
        const [a, b, c, d, e, f] = it.transform;
        // Diagonal or vertical text is a watermark or a margin stamp, never part of the script.
        if (Math.abs(b) > Math.abs(a) * 0.1 && page.rotate % 180 === 0) continue;
        const [x, y] = vp.convertToViewportPoint(e, f);
        const size = Math.hypot(c, d) || it.height || 12;
        // A casting office whites out other scenes by drawing boxes over them; the text is still
        // in the file.
        if (isCovered(drawn, e, f, it.width, size)) continue;
        items.push({ str: removeFalseSpaces(it.str, e, f, it.width, drawn), x, y, w: it.width, size, family: content.styles[it.fontName]?.fontFamily });
      }
      const size = { width: vp.width, height: vp.height };
      if (!isScan(items, drawn, ops, size)) pages.push({ ...size, items });
      else if (!readScan) pages.push({ ...size, items, unread: true });
      else {
        onProgress?.(n, doc.numPages);
        pages.push({ ...size, items: [], words: await readScan(page), scanned: true });
      }
      page.cleanup();
    }
    // Read together, so a page with few words is measured by the others.
    const scans = pages.filter((p) => p.scanned);
    wordsToItems(scans.map((p) => p.words)).forEach((items, i) => { scans[i].items = items; delete scans[i].words; });
    let title = null;
    try {
      const meta = await doc.getMetadata();
      title = meta?.info?.Title?.trim() || null;
    } catch (e) { /* no metadata */ }
    return { pages, title };
  } finally {
    doc.destroy();
  }
}
