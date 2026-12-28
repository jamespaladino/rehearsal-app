// pdf.js adapter: PDF bytes -> positioned pages for parseLayout. The pdf.js module is passed in,
// so the same code runs in the browser (vendor/pdfjs-4.10.38/pdf.min.mjs) and in Node 20+.

import { drawingOrder, isCovered, removeFalseSpaces } from './pdf-order.js';

const IMAGE_OPS = ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintJpegXObject'];

/**
 * @param {Uint8Array} data
 * @param {object} pdfjs  the pdf.js module (with GlobalWorkerOptions.workerSrc already set)
 * @returns {Promise<{ pages, title }>}  pages: [{ width, height, items, hasImages }]
 */
export async function readPdfPages(data, pdfjs) {
  const doc = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  try {
    const imageOps = new Set(IMAGE_OPS.map((k) => pdfjs.OPS[k]).filter((v) => v !== undefined));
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
      // Images only matter on pages with little text (probably scanned).
      let hasImages = false;
      const chars = items.reduce((sum, it) => sum + it.str.trim().length, 0);
      if (chars < 20) {
        hasImages = ops.fnArray.some((fn) => imageOps.has(fn));
      }
      pages.push({ width: vp.width, height: vp.height, items, hasImages });
      page.cleanup();
    }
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
