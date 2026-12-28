// What was drawn when. pdf.js gives a page's text without its drawing order, so this replays the
// page's drawing operations to find text that was later painted over, and where each piece of text
// really starts.

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (m, [x0, y0, x1, y1]) => {
  const p = [at(m, x0, y0), at(m, x1, y0), at(m, x0, y1), at(m, x1, y1)];
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const overlap = (a, b) => (a && b ? [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])] : a || b);

/** { texts: [{ x, y, w, n, space }], covers: [{ box, n }], images: [box] } in PDF coordinates; n is the drawing order. */
export function drawingOrder(list, OPS) {
  const texts = [];
  const covers = [];
  const images = [];
  let s = { m: IDENTITY, white: false, alpha: 1, clip: null };
  const stack = [];
  let tm = IDENTITY;
  let line = IDENTITY;
  let leading = 0;
  const font = { size: 12, scale: 1, charSpace: 0, wordSpace: 0 };
  let path = null; // the box of the current path when it's a single upright rectangle
  let pendingClip = false;
  const save = () => stack.push({ ...s });
  const restore = () => { s = stack.pop() || s; };
  const move = (x, y) => { line = mul(line, [1, 0, 0, 1, x, y]); tm = line; };
  // Every character with where it starts and how far it advances.
  const showText = (n, glyphs) => {
    for (const g of glyphs || []) {
      if (typeof g === 'number') { tm = mul(tm, [1, 0, 0, 1, (-g / 1000) * font.size * font.scale, 0]); continue; }
      if (!g) continue;
      const m = mul(s.m, tm);
      const step = ((g.width / 1000) * font.size + font.charSpace + (g.isSpace ? font.wordSpace : 0)) * font.scale;
      texts.push({ x: m[4], y: m[5], w: step * Math.hypot(m[0], m[1]), n, space: !/\S/.test(g.unicode || ' ') });
      tm = mul(tm, [1, 0, 0, 1, step, 0]);
    }
  };
  list.fnArray.forEach((fn, n) => {
    const a = list.argsArray[n];
    switch (fn) {
      case OPS.save: save(); break;
      case OPS.restore: restore(); break;
      case OPS.transform: s.m = mul(s.m, a); break;
      case OPS.paintFormXObjectBegin: save(); if (a[0]) s.m = mul(s.m, a[0]); break;
      case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.beginAnnotation: save(); s = { m: mul(mul(IDENTITY, a[2] || IDENTITY), a[3] || IDENTITY), white: false, alpha: 1, clip: null }; break;
      case OPS.endAnnotation: restore(); break;
      case OPS.setGState: for (const [k, v] of a[0]) if (k === 'ca') s.alpha = v; break;
      case OPS.setFillRGBColor: s.white = [0, 1, 2].every((i) => a[i] >= 250); break;
      case OPS.setFillColorN: s.white = false; break;
      case OPS.beginText: tm = IDENTITY; line = IDENTITY; break;
      case OPS.setTextMatrix: line = Array.from(a[0]?.length ? a[0] : a); tm = line; break;
      case OPS.setFont: font.size = a[1]; break;
      case OPS.setCharSpacing: font.charSpace = a[0]; break;
      case OPS.setWordSpacing: font.wordSpace = a[0]; break;
      case OPS.setHScale: font.scale = a[0] / 100; break;
      case OPS.setLeading: leading = -a[0]; break;
      case OPS.moveText: move(a[0], a[1]); break;
      case OPS.setLeadingMoveText: leading = a[1]; move(a[0], a[1]); break;
      case OPS.nextLine: move(0, leading); break;
      case OPS.showText: case OPS.showSpacedText: showText(n, a[0]); break;
      case OPS.nextLineShowText: case OPS.nextLineSetSpacingShowText: move(0, leading); showText(n, a[a.length - 1]); break;
      case OPS.constructPath: path = rectangle(a, OPS) && boxOf(s.m, a[2]); break;
      case OPS.clip: case OPS.eoClip: pendingClip = true; break;
      case OPS.fill: case OPS.eoFill: case OPS.fillStroke: case OPS.eoFillStroke:
        if (path && s.white && s.alpha > 0.95) covers.push({ box: overlap(path, s.clip), n });
        path = null;
        break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject: images.push(boxOf(s.m, [0, 0, 1, 1])); break;
      case OPS.endPath:
        if (pendingClip && path) s.clip = overlap(path, s.clip);
        pendingClip = false;
        path = null;
        break;
      default:
    }
  });
  return { texts, covers, images };
}

function rectangle([ops, coords], OPS) {
  if (!Array.isArray(ops)) return false;
  if (ops.length === 1) return ops[0] === OPS.rectangle;
  // Or four straight lines along the axes.
  if (ops[0] !== OPS.moveTo || coords.length < 8 || coords.length > 10 || !ops.slice(1).every((o) => o === OPS.lineTo || o === OPS.closePath)) return false;
  for (let i = 2; i < coords.length; i += 2) if (Math.abs(coords[i] - coords[i - 2]) > 0.5 && Math.abs(coords[i + 1] - coords[i - 1]) > 0.5) return false;
  return true;
}

/** True when a white box was drawn over the text after it. Unsure means visible. */
export function isCovered({ texts, covers }, x, y, width, size) {
  const cx = x + width / 2;
  const cy = y + size * 0.3;
  let last = -1;
  for (const { box, n } of covers) if (cx > box[0] && cx < box[2] && cy > box[1] && cy < box[3]) last = n;
  if (last < 0) return false;
  const own = texts.filter((t) => Math.abs(t.x - x) < 2 && Math.abs(t.y - y) < 2);
  return own.length > 0 && own.every((t) => t.n < last);
}

/**
 * Some PDFs nudge letters inside a word, and pdf.js reads the hairline gap as a space ("in stant").
 * A space stays if one was really drawn, or if the gap is wide enough to be one.
 */
export function removeFalseSpaces(str, x, y, width, { texts }) {
  if (!/\S \S/.test(str)) return str;
  const drawn = texts.filter((t) => Math.abs(t.y - y) < 1 && t.x > x - 1 && t.x < x + width + 1).sort((a, b) => a.x - b.x);
  const letters = drawn.filter((t) => !t.space);
  if (letters.length !== str.replace(/\s/g, '').length) return str;
  let out = '';
  let k = 0; // letters passed so far
  for (let i = 0; i < str.length; i++) {
    if (/\s/.test(str[i]) && k > 0 && k < letters.length) {
      const [a, b] = [letters[k - 1], letters[k]];
      const space = drawn.some((t) => t.space && t.x > a.x && t.x < b.x + 0.5);
      if (!space && b.x - a.x - a.w < a.w * 0.25) continue;
    } else if (/\S/.test(str[i])) k++;
    out += str[i];
  }
  return out;
}
