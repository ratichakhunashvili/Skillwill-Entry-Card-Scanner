/** Pure pixel operations. No DOM, so they can be unit tested. */

export interface Rgba { data: Uint8ClampedArray; width: number; height: number }
export interface Gray { data: Uint8ClampedArray; width: number; height: number }
export interface Run { start: number; end: number } // end is exclusive

export function gray(width: number, height: number, fill = 255): Gray {
  return { data: new Uint8ClampedArray(width * height).fill(fill), width, height };
}

export function toGray(img: Rgba, mode: 'luma' | 'green' = 'luma'): Gray {
  const out = gray(img.width, img.height);
  const d = img.data;
  for (let i = 0, p = 0; p < out.data.length; i += 4, p++) {
    out.data[p] = mode === 'green' ? d[i + 1]! : (d[i]! * 299 + d[i + 1]! * 587 + d[i + 2]! * 114) / 1000;
  }
  return out;
}

/** The level the paper is raised to in a dim picture. */
const PAPER_LEVEL = 215;

/**
 * Raises a dim picture so the paper is bright again. Every channel is scaled
 * alike, so colours keep their balance; a bright picture is left as it is.
 */
export function brighten(img: Rgba): Rgba {
  const paper = percentile(toGray(img), 0.75);
  const gain = Math.min(3, PAPER_LEVEL / Math.max(1, paper));
  if (gain < 1.05) return img;
  const data = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = img.data[i]! * gain;
    data[i + 1] = img.data[i + 1]! * gain;
    data[i + 2] = img.data[i + 2]! * gain;
    data[i + 3] = 255;
  }
  return { data, width: img.width, height: img.height };
}

/** The paper behind small dark marks: every mark narrower than the window is removed. */
export function background(img: Gray, radius: number): Gray {
  return extreme(extreme(img, radius, Math.max), radius, Math.min);
}

/** How much red dominates the other channels, 0..255. */
export function redness(r: number, g: number, b: number): number {
  return Math.max(0, r - Math.max(g, b));
}

/**
 * Red ink becomes dark on white; black ink and paper both become white.
 * This keeps red lettering while suppressing black dates.
 */
export function redInk(img: Rgba): Gray {
  const out = gray(img.width, img.height);
  const d = img.data;
  let peak = 0;
  const red = new Uint8Array(out.data.length);
  for (let i = 0, p = 0; p < red.length; i += 4, p++) {
    const v = redness(d[i]!, d[i + 1]!, d[i + 2]!);
    red[p] = v;
    if (v > peak) peak = v;
  }
  // Normalise to the strongest red present so dim lighting keeps full contrast.
  const scale = 255 / Math.max(60, peak * 0.8);
  for (let p = 0; p < red.length; p++) out.data[p] = 255 - (red[p]! < 18 ? 0 : red[p]! * scale);
  return out;
}

export function redFraction(img: Rgba, min = 45): number {
  const d = img.data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (redness(d[i]!, d[i + 1]!, d[i + 2]!) >= min) n++;
  return n / (d.length / 4 || 1);
}

export function percentile(img: Gray, q: number): number {
  const hist = new Uint32Array(256);
  for (const v of img.data) hist[v]!++;
  let seen = 0;
  const target = q * (img.data.length - 1);
  for (let v = 0; v < 256; v++) {
    seen += hist[v]!;
    if (seen > target) return v;
  }
  return 255;
}

/** Otsu's threshold, capped so that a blank window is not read as ink. */
export function inkThreshold(img: Gray): number {
  const hist = new Float64Array(256);
  for (const v of img.data) hist[v]!++;
  const total = img.data.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v]!;
  let below = 0;
  let belowSum = 0;
  let best = 0;
  let bestVar = -1;
  for (let v = 0; v < 256; v++) {
    below += hist[v]!;
    if (!below) continue;
    const above = total - below;
    if (!above) break;
    belowSum += v * hist[v]!;
    const diff = belowSum / below - (sum - belowSum) / above;
    const variance = below * above * diff * diff;
    if (variance > bestVar) {
      bestVar = variance;
      best = v;
    }
  }
  const paper = percentile(img, 0.9);
  return Math.min(best, paper - 40);
}

export function profile(img: Gray, axis: 'rows' | 'cols', threshold: number, area?: Run): Uint32Array {
  const { width, height, data } = img;
  const out = new Uint32Array(axis === 'rows' ? height : width);
  const x0 = axis === 'rows' && area ? area.start : 0;
  const x1 = axis === 'rows' && area ? area.end : width;
  const y0 = axis === 'cols' && area ? area.start : 0;
  const y1 = axis === 'cols' && area ? area.end : height;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (data[y * width + x]! <= threshold) out[axis === 'rows' ? y : x]!++;
    }
  }
  return out;
}

export function runs(values: ArrayLike<number>, min = 1): Run[] {
  const out: Run[] = [];
  let start = -1;
  for (let i = 0; i <= values.length; i++) {
    const on = i < values.length && values[i]! >= min;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      out.push({ start, end: i });
      start = -1;
    }
  }
  return out;
}

export function mergeRuns(list: Run[], maxGap: number): Run[] {
  const out: Run[] = [];
  for (const run of list) {
    const last = out[out.length - 1];
    if (last && run.start - last.end <= maxGap) last.end = run.end;
    else out.push({ ...run });
  }
  return out;
}

/** Text lines: horizontal bands of ink, ignoring specks and solid borders. */
export function textLines(img: Gray, threshold: number): Run[] {
  const rows = profile(img, 'rows', threshold);
  const minInk = Math.max(2, Math.round(img.width * 0.004));
  const solid = img.width * 0.85;
  const cleaned = Array.from(rows, (n) => (n > solid ? 0 : n));
  const merged = mergeRuns(runs(cleaned, minInk), Math.max(1, Math.round(img.height * 0.02)));
  const tallest = Math.max(0, ...merged.map((r) => r.end - r.start));
  return merged.filter((r) => r.end - r.start >= Math.max(4, tallest * 0.45));
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

export function inkBox(img: Gray, threshold: number, rows?: Run): Box | null {
  const cols = runs(profile(img, 'cols', threshold, rows), 1);
  if (!cols.length) return null;
  const y = rows ?? { start: 0, end: img.height };
  const lines = runs(profile(img, 'rows', threshold), 1).filter((r) => r.end > y.start && r.start < y.end);
  if (!lines.length) return null;
  return {
    x0: cols[0]!.start,
    x1: cols[cols.length - 1]!.end,
    y0: Math.max(y.start, lines[0]!.start),
    y1: Math.min(y.end, lines[lines.length - 1]!.end),
  };
}

export function crop(img: Gray, box: Box, pad = 0): Gray {
  const w = box.x1 - box.x0 + pad * 2;
  const h = box.y1 - box.y0 + pad * 2;
  const out = gray(w, h, 255);
  for (let y = 0; y < h; y++) {
    const sy = box.y0 - pad + y;
    if (sy < box.y0 || sy >= box.y1) continue;
    for (let x = pad; x < w - pad; x++) out.data[y * w + x] = img.data[sy * img.width + box.x0 + x - pad]!;
  }
  return out;
}

/** Stretches contrast so the paper is white and the ink is black. */
export function normalise(img: Gray): Gray {
  const lo = percentile(img, 0.02);
  const hi = percentile(img, 0.85);
  if (hi - lo < 30) return img;
  const out = gray(img.width, img.height);
  const k = 255 / (hi - lo);
  for (let i = 0; i < out.data.length; i++) out.data[i] = (img.data[i]! - lo) * k;
  return out;
}

export function scale(img: Gray, factor: number, factorY = factor): Gray {
  const width = Math.max(1, Math.round(img.width * factor));
  const height = Math.max(1, Math.round(img.height * factorY));
  const out = gray(width, height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) / factorY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) / factor - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const fx = sx - x0;
      const top = img.data[y0 * img.width + x0]! * (1 - fx) + img.data[y0 * img.width + x1]! * fx;
      const bottom = img.data[y1 * img.width + x0]! * (1 - fx) + img.data[y1 * img.width + x1]! * fx;
      out.data[y * width + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/** Separable min or max filter with a square window of the given radius. */
function extreme(img: Gray, radius: number, pick: (a: number, b: number) => number): Gray {
  if (radius < 1) return img;
  const { width, height } = img;
  const pass = (src: Uint8ClampedArray, horizontal: boolean): Uint8ClampedArray => {
    const dst = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let v = src[y * width + x]!;
        for (let k = -radius; k <= radius; k++) {
          const xx = horizontal ? x + k : x;
          const yy = horizontal ? y : y + k;
          if (xx >= 0 && xx < width && yy >= 0 && yy < height) v = pick(v, src[yy * width + xx]!);
        }
        dst[y * width + x] = v;
      }
    }
    return dst;
  };
  return { data: pass(pass(img.data, true), false), width, height };
}

/** Morphological closing of dark ink: joins printed dots without thickening strokes much. */
export function closeInk(img: Gray, radius: number): Gray {
  return extreme(extreme(img, radius, Math.min), radius, Math.max);
}

/** Box blur with running sums, so the cost does not grow with the radius. */
export function blur(img: Gray, radius = 1): Gray {
  if (radius < 1) return img;
  const { width, height } = img;
  const pass = (src: Uint8ClampedArray, horizontal: boolean): Uint8ClampedArray => {
    const dst = new Uint8ClampedArray(src.length);
    const lines = horizontal ? height : width;
    const length = horizontal ? width : height;
    const step = horizontal ? 1 : width;
    for (let line = 0; line < lines; line++) {
      const start = horizontal ? line * width : line;
      let sum = 0;
      let n = 0;
      for (let k = 0; k <= Math.min(radius, length - 1); k++) {
        sum += src[start + k * step]!;
        n++;
      }
      for (let i = 0; i < length; i++) {
        dst[start + i * step] = sum / n;
        const add = i + radius + 1;
        const drop = i - radius;
        if (add < length) {
          sum += src[start + add * step]!;
          n++;
        }
        if (drop >= 0) {
          sum -= src[start + drop * step]!;
          n--;
        }
      }
    }
    return dst;
  };
  return { data: pass(pass(img.data, true), false), width, height };
}

/**
 * The column separating the two printed number groups: the widest empty stretch
 * that has ink on both sides. Returns null when no stretch is clearly a group gap.
 */
export function findGroupGap(img: Gray, threshold: number): number | null {
  const cols = profile(img, 'cols', threshold);
  const inked = runs(cols, 1);
  if (inked.length < 2) return null;
  const gaps = inked.slice(1).map((r, i) => ({ start: inked[i]!.end, end: r.start }));
  const widest = gaps.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const rows = runs(profile(img, 'rows', threshold), 1);
  const inkHeight = Math.max(0, ...rows.map((r) => r.end - r.start));
  if (widest.end - widest.start < inkHeight * 0.75) return null;
  return Math.round((widest.start + widest.end) / 2);
}

/** Removes dark bands that touch the crop border, such as the desk showing past the card edge. */
export function clearBorders(img: Gray, threshold: number): Gray {
  const out: Gray = { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
  const rows = profile(img, 'rows', threshold);
  const cols = profile(img, 'cols', threshold);
  const paint = (x: number, y: number) => { out.data[y * img.width + x] = 255; };
  const sweep = (length: number, dense: (i: number) => boolean, clear: (i: number) => void) => {
    for (let i = 0; i < length && dense(i); i++) clear(i);
    for (let i = length - 1; i >= 0 && dense(i); i--) clear(i);
  };
  sweep(img.height, (y) => rows[y]! > img.width * 0.6, (y) => { for (let x = 0; x < img.width; x++) paint(x, y); });
  sweep(img.width, (x) => cols[x]! > img.height * 0.6, (x) => { for (let y = 0; y < img.height; y++) paint(x, y); });
  return out;
}

/**
 * Removes every dark shape that reaches the left or right edge: the desk beside
 * the card and the wedge it shows at a rounded corner.
 */
export function clearSides(img: Gray, threshold: number): Gray {
  const { width, height } = img;
  const out: Gray = { data: new Uint8ClampedArray(img.data), width, height };
  const stack: number[] = [];
  const take = (i: number) => {
    if (out.data[i]! > threshold) return;
    out.data[i] = 255;
    stack.push(i);
  };
  for (let y = 0; y < height; y++) {
    take(y * width);
    take(y * width + width - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    if (x > 0) take(i - 1);
    if (x < width - 1) take(i + 1);
    if (i >= width) take(i - width);
    if (i < width * (height - 1)) take(i + width);
  }
  return out;
}

/** Vertical position (0..1) of a short red horizontal rule, or null. */
export function findRedRule(img: Rgba, yFrom: number, yTo: number, minShare = 0.18): number | null {
  const { width, height, data } = img;
  const y0 = Math.max(0, Math.floor(yFrom * height));
  const y1 = Math.min(height, Math.ceil(yTo * height));
  const hits: { y: number; len: number }[] = [];
  for (let y = y0; y < y1; y++) {
    let longest = 0;
    let current = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      current = redness(data[i]!, data[i + 1]!, data[i + 2]!) >= 45 ? current + 1 : 0;
      if (current > longest) longest = current;
    }
    // Longer than any letter stroke, shorter than a full-width band.
    if (longest >= width * minShare && longest <= width * 0.7) hits.push({ y, len: longest });
  }
  if (!hits.length) return null;
  const bands = mergeRuns(hits.map((h) => ({ start: h.y, end: h.y + 1 })), 1)
    .filter((b) => b.end - b.start <= Math.max(4, height * 0.015));
  if (!bands.length) return null;
  // Only the name sits between the header and the rule, and it is black: the first red line is the rule.
  const best = bands[0]!;
  return (best.start + best.end) / 2 / height;
}

/** Copies a normalised region out of an RGBA image. */
export function subImage(img: Rgba, r: { x: number; y: number; w: number; h: number }): Rgba {
  const x0 = Math.min(img.width - 1, Math.max(0, Math.round(r.x * img.width)));
  const y0 = Math.min(img.height - 1, Math.max(0, Math.round(r.y * img.height)));
  const width = Math.max(1, Math.min(img.width - x0, Math.round(r.w * img.width)));
  const height = Math.max(1, Math.min(img.height - y0, Math.round(r.h * img.height)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * img.width + x0) * 4;
    data.set(img.data.subarray(from, from + width * 4), y * width * 4);
  }
  return { data, width, height };
}

/** Whites out strongly red pixels, so the red rule cannot join black text. */
export function dropRed(img: Rgba): Rgba {
  const data = new Uint8ClampedArray(img.data);
  for (let i = 0; i < data.length; i += 4) {
    if (redness(data[i]!, data[i + 1]!, data[i + 2]!) >= 45) data[i] = data[i + 1] = data[i + 2] = 255;
  }
  return { data, width: img.width, height: img.height };
}

export function binarise(img: Gray, threshold: number): Gray {
  const out = gray(img.width, img.height);
  for (let i = 0; i < out.data.length; i++) out.data[i] = img.data[i]! <= threshold ? 0 : 255;
  return out;
}

export function pad(img: Gray, by: number): Gray {
  return crop(img, { x0: 0, y0: 0, x1: img.width, y1: img.height }, by);
}

/** Shifts each column vertically, which straightens a slightly tilted line of text. */
export function shear(img: Gray, slope: number): Gray {
  if (!slope) return img;
  const { width, height, data } = img;
  const out = gray(width, height);
  for (let x = 0; x < width; x++) {
    const shift = (x - width / 2) * slope;
    for (let y = 0; y < height; y++) {
      const from = y + shift;
      const y0 = Math.floor(from);
      if (y0 < 0 || y0 + 1 >= height) continue;
      const f = from - y0;
      out.data[y * width + x] = data[y0 * width + x]! * (1 - f) + data[(y0 + 1) * width + x]! * f;
    }
  }
  return out;
}

/**
 * The slope of the text lines: the shear that packs ink into the fewest rows.
 * Searches up to about 4 degrees either way; 0 when there is nothing to align.
 */
export function skewSlope(img: Gray, threshold: number): number {
  const { width, height, data } = img;
  const points: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (data[y * width + x]! <= threshold) points.push(x - width / 2, y);
  }
  if (points.length < 40) return 0;
  const score = (slope: number) => {
    const rows = new Float64Array(height * 2);
    for (let i = 0; i < points.length; i += 2) {
      const row = points[i + 1]! - points[i]! * slope + height / 2;
      const base = Math.floor(row);
      if (base < 0 || base + 1 >= rows.length) continue;
      rows[base]! += 1 - (row - base);
      rows[base + 1]! += row - base;
    }
    let sum = 0;
    for (const n of rows) sum += n * n;
    return sum;
  };
  let best = 0;
  let bestScore = score(0);
  for (let degrees = -4; degrees <= 4; degrees += 0.25) {
    const slope = Math.tan((degrees * Math.PI) / 180);
    const s = score(slope);
    // Require a real gain, so straight text is left alone.
    if (s > bestScore * 1.01) {
      best = slope;
      bestScore = s;
    }
  }
  return best;
}
