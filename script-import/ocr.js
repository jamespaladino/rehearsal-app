// Reads scanned PDF pages in the browser with tesseract.js (vendor/tesseract.js-7.0.0), loaded the
// first time a scan is imported. Turning its words into script lines is src/ocr-words.js.

const VENDOR = new URL('../vendor/tesseract.js-7.0.0/', import.meta.url).href;
const DPI = 220; // the reader's best and fastest on 150 to 300 dpi scans

async function loadWorker() {
  try {
    const { createWorker } = (await import(VENDOR + 'tesseract.esm.min.js')).default;
    const worker = await createWorker('eng', 1, {
      workerPath: VENDOR + 'worker.min.js',
      corePath: VENDOR + 'tesseract-core-simd-lstm.wasm.js',
      langPath: VENDOR.replace(/\/$/, ''),
      workerBlobURL: false,
      cacheMethod: 'none', // the browser's own cache already keeps it
      errorHandler: () => {}, // failures reject the call that caused them
    });
    await worker.setParameters({ tessedit_pageseg_mode: '6' }); // one block of text, read line by line
    return worker;
  } catch (e) {
    console.warn('Scan reader', e);
    throw new Error('It’s a scan, and the scan reader didn’t load. Check your connection and try again.');
  }
}

/** One reader per import: { read(page), close() }. Close it to free its memory. */
export async function openReader() {
  const worker = await loadWorker();
  return { read: (page) => readPage(worker, page), close: () => worker.terminate() };
}

/** A pdf.js page -> [{ text, confidence, x0, x1, top, bottom, baseline }] in points from the top left. */
async function readPage(worker, page) {
  const scale = DPI / 72;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: context, viewport, background: '#fff' }).promise;
  dropPaleInk(context, canvas);
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
  canvas.width = canvas.height = 0; // iOS keeps canvas memory until it's resized away
  return (data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words.map((w) => ({
    text: w.text, confidence: w.confidence,
    x0: w.bbox.x0 / scale, x1: w.bbox.x1 / scale, top: w.bbox.y0 / scale, bottom: w.bbox.y1 / scale,
    baseline: (l.baseline.y0 + l.baseline.y1) / 2 / scale,
  })));
}

// Watermarks are printed pale so the script shows through: turn them white. A lower limit also
// thins the letters, and "o" starts to read as "c".
function dropPaleInk(context, { width, height }) {
  const image = context.getImageData(0, 0, width, height);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const grey = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = grey > 215 ? 255 : grey;
  }
  context.putImageData(image, 0, 0);
}
