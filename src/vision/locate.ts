/**
 * Finds the card anywhere in the picture, with its tilt, so it does not have to
 * sit exactly in the on-screen frame. The front is found by its red header. The
 * back is found by its printed number row, because a white card on a pale desk
 * has hardly any edge to see.
 */
import { ID1_RATIO, type Side } from './geometry';
import { blur, redness, toGray, type Gray, type Rgba } from './image';

/** A tilted rectangle: centre, size along its own axes, and the angle of its x axis. */
export interface Placement { cx: number; cy: number; w: number; h: number; angle: number }
export interface Located { side: Side; card: Placement; upsideDown: boolean }

/** Where the number row sits on the back, as fractions of the card. */
export const ROW = { centreX: 0.66, centreY: 0.91, width: 0.625 };

interface Axis { cos: number; sin: number }
const axis = (angle: number): Axis => ({ cos: Math.cos(angle), sin: Math.sin(angle) });

/** Connected groups of set pixels, as index lists, largest first. */
export function components(mask: Uint8Array, width: number, minSize: number): number[][] {
  const seen = new Uint8Array(mask.length);
  const out: number[][] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const group: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      group.push(i);
      const x = i % width;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (n >= 0 && n < mask.length && mask[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (group.length >= minSize) out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Extent of points along a tilted axis pair, ignoring a few stragglers. */
function extent(points: number[], width: number, a: Axis) {
  const step = Math.max(1, Math.floor(points.length / 3000));
  const us: number[] = [];
  const vs: number[] = [];
  for (let k = 0; k < points.length; k += step) {
    const x = points[k]! % width;
    const y = Math.floor(points[k]! / width);
    us.push(x * a.cos + y * a.sin);
    vs.push(y * a.cos - x * a.sin);
  }
  us.sort((p, q) => p - q);
  vs.sort((p, q) => p - q);
  const at = (list: number[], q: number) => list[Math.round(q * (list.length - 1))]!;
  return { u0: at(us, 0.003), u1: at(us, 0.997) + 1, v0: at(vs, 0.003), v1: at(vs, 0.997) + 1, us };
}

/** A card-space point (u, v) back in picture pixels. */
function place(u: number, v: number, a: Axis) {
  return { x: u * a.cos - v * a.sin, y: u * a.sin + v * a.cos };
}

/**
 * Share of clearly dark pixels in a tilted box given in card space. Dark is judged
 * against the box's own paper: the desk may be far darker or paler than the card.
 */
function inkShare(gray: Gray, a: Axis, u0: number, u1: number, v0: number, v1: number): number {
  const seen: number[] = [];
  for (let v = v0; v < v1; v += 1) {
    for (let u = u0; u < u1; u += 1) {
      const p = place(u, v, a);
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= gray.width || y >= gray.height) continue;
      seen.push(gray.data[y * gray.width + x]!);
    }
  }
  if (!seen.length) return 0;
  seen.sort((p, q) => p - q);
  const limit = seen[Math.floor(seen.length * 0.85)]! * 0.65;
  let n = 0;
  while (n < seen.length && seen[n]! < limit) n++;
  return n / seen.length;
}

/**
 * The header's bottom edge is long and straight, so it gives the tilt far more
 * exactly than the outline does. Returns the correction to add to the angle.
 */
function edgeTilt(points: number[], width: number, a: Axis, u0: number, u1: number): number {
  const bins = 40;
  const lowest = new Array<number>(bins).fill(-Infinity);
  const from = u0 + (u1 - u0) * 0.06;
  const size = ((u1 - u0) * 0.88) / bins;
  for (const i of points) {
    const x = i % width;
    const y = Math.floor(i / width);
    const k = Math.floor((x * a.cos + y * a.sin - from) / size);
    if (k >= 0 && k < bins) lowest[k] = Math.max(lowest[k]!, y * a.cos - x * a.sin);
  }
  // The median slope between columns half the header apart ignores ragged spots.
  const slopes: number[] = [];
  for (let k = 0; k + bins / 2 < bins; k++) {
    const l = lowest[k]!;
    const r = lowest[k + bins / 2]!;
    if (Number.isFinite(l) && Number.isFinite(r)) slopes.push((r - l) / (size * (bins / 2)));
  }
  if (slopes.length < 5) return 0;
  slopes.sort((p, q) => p - q);
  const slope = slopes[Math.floor(slopes.length / 2)]!;
  return Math.abs(slope) < 0.05 ? Math.atan(slope) : 0;
}

export function locateFront(img: Rgba): Located | null {
  const { width, height, data } = img;
  const mask = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < mask.length; i += 4, p++) mask[p] = redness(data[i]!, data[i + 1]!, data[i + 2]!) >= 32 ? 1 : 0;
  const gray = toGray(img);
  for (const group of components(mask, width, width * height * 0.004).slice(0, 3)) {
    // The tilt is the one whose upright box is smallest: a coarse search, then a fine one.
    const sample = group.filter((_, k) => k % Math.max(1, Math.floor(group.length / 700)) === 0);
    let best = { angle: 0, area: Infinity };
    const search = (from: number, to: number, step: number) => {
      for (let degrees = from; degrees <= to + 1e-6; degrees += step) {
        const angle = (degrees * Math.PI) / 180;
        const e = extent(sample, width, axis(angle));
        const area = (e.u1 - e.u0) * (e.v1 - e.v0);
        if (area < best.area) best = { angle, area };
      }
    };
    search(-25, 25, 2.5);
    const around = (best.angle * 180) / Math.PI;
    search(around - 2, around + 2, 0.25);
    const rough = axis(best.angle);
    const outline = extent(group, width, rough);
    best.angle += edgeTilt(group, width, rough, outline.u0, outline.u1);
    const a = axis(best.angle);
    const e = extent(group, width, a);
    const w = e.u1 - e.u0;
    const h = e.v1 - e.v0;
    if (w < width * 0.08 || w / h < 1.55 || w / h > 2.35 || group.length / (w * h) < 0.6) continue;

    const full = w * ID1_RATIO;
    const middle = (e.u0 + e.u1) / 2;
    // The name and programme are printed below the header, or above it if the card is turned round.
    const down = inkShare(gray, a, e.u0 + w * 0.08, e.u1 - w * 0.08, e.v0 + full * 0.36, e.v0 + full * 0.62);
    const up = inkShare(gray, a, e.u0 + w * 0.08, e.u1 - w * 0.08, e.v1 - full * 0.62, e.v1 - full * 0.36);
    if (Math.max(down, up) < 0.01) continue;
    const upsideDown = up > down;
    const centre = place(middle, upsideDown ? e.v1 - full / 2 : e.v0 + full / 2, a);
    return {
      side: 'front',
      upsideDown,
      card: { cx: centre.x, cy: centre.y, w, h: full, angle: best.angle + (upsideDown ? Math.PI : 0) },
    };
  }
  return null;
}

/**
 * The brightest (or darkest) value within reach of each pixel. Running maxima over
 * blocks as long as the window make the cost independent of the reach.
 */
export function spread(img: Gray, radius: number, brightest: boolean): Gray {
  const { width, height } = img;
  const size = radius * 2 + 1;
  const none = brightest ? 0 : 255;
  const longest = Math.max(width, height) + radius * 2;
  const line = new Uint8Array(longest);
  const ahead = new Uint8Array(longest);
  const behind = new Uint8Array(longest);
  const pass = (from: Uint8ClampedArray, length: number, lines: number, step: number, next: number) => {
    const to = new Uint8ClampedArray(from.length);
    const padded = length + radius * 2;
    for (let n = 0; n < lines; n++) {
      line.fill(none, 0, padded);
      for (let k = 0; k < length; k++) line[k + radius] = from[n * next + k * step]!;
      for (let i = 0; i < padded; i++) {
        const v = line[i]!;
        ahead[i] = i % size && (brightest ? ahead[i - 1]! > v : ahead[i - 1]! < v) ? ahead[i - 1]! : v;
      }
      for (let i = padded - 1; i >= 0; i--) {
        const v = line[i]!;
        const inside = i < padded - 1 && i % size !== size - 1;
        behind[i] = inside && (brightest ? behind[i + 1]! > v : behind[i + 1]! < v) ? behind[i + 1]! : v;
      }
      for (let k = 0; k < length; k++) {
        const x = behind[k]!;
        const y = ahead[k + radius * 2]!;
        to[n * next + k * step] = (brightest ? x > y : x < y) ? x : y;
      }
    }
    return to;
  };
  const across = pass(img.data, width, height, 1, width);
  return { width, height, data: pass(across, height, width, width, 1) };
}

export function locateBack(img: Rgba): Located | null {
  const gray = toGray(img);
  const { width, height, data } = gray;
  const radius = Math.max(4, Math.round(width * 0.012));
  const around = blur(gray, radius);
  // Print is a small dark mark with paper on every side. Desk beside a card's edge is
  // not, so it drops out however dark the desk is.
  const paper = spread(spread(gray, radius, true), radius, false);
  const ink = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const contrast = Math.max(16, paper.data[i]! * 0.2);
    ink[i] = around.data[i]! - data[i]! > contrast && paper.data[i]! - data[i]! > contrast ? 1 : 0;
  }

  // Join neighbouring characters, so the whole row is one group.
  const reach = Math.max(5, Math.round(width * 0.013));
  const joined = new Uint8Array(data.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      if (!ink[y * width + x]) continue;
      for (let k = Math.max(0, x - reach); k <= Math.min(width - 1, x + reach); k++) {
        joined[(y - 1) * width + k] = joined[y * width + k] = joined[(y + 1) * width + k] = 1;
      }
    }
  }

  let best: { points: number[]; angle: number; length: number } | null = null;
  for (const group of components(joined, width, width * 0.5)) {
    const points = group.filter((i) => ink[i]);
    if (points.length < 60) continue;
    let mx = 0;
    let my = 0;
    for (const i of points) {
      mx += i % width;
      my += Math.floor(i / width);
    }
    mx /= points.length;
    my /= points.length;
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const i of points) {
      const dx = (i % width) - mx;
      const dy = Math.floor(i / width) - my;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
    }
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
    if (Math.abs(angle) > (25 * Math.PI) / 180) continue;
    const e = extent(points, width, axis(angle));
    const length = e.u1 - e.u0;
    const tall = e.v1 - e.v0;
    const density = points.length / (length * tall);
    if (length < width * 0.14 || tall < 4 || length / tall < 9 || length / tall > 28) continue;
    if (density < 0.1 || density > 0.8) continue;
    if (!best || length > best.length) best = { points, angle, length };
  }
  if (!best) return null;

  // Ten digits, a space, then nine characters: the space sits past the middle unless the card is turned round.
  let angle = best.angle;
  let a = axis(angle);
  let e = extent(best.points, width, a);
  const columns = new Uint8Array(Math.ceil(e.u1 - e.u0) + 1);
  for (const u of e.us) columns[Math.max(0, Math.min(columns.length - 1, Math.round(u - e.u0)))] = 1;
  let gap = { at: 0.5, size: 0 };
  let from = -1;
  for (let k = 0; k <= columns.length; k++) {
    if (k < columns.length && !columns[k]) {
      if (from < 0) from = k;
    } else if (from >= 0) {
      const at = (from + k) / 2 / columns.length;
      if (at > 0.25 && at < 0.75 && k - from > gap.size) gap = { at, size: k - from };
      from = -1;
    }
  }
  const upsideDown = gap.size > (e.v1 - e.v0) * 0.4 && gap.at < 0.49;
  if (upsideDown) {
    angle += Math.PI;
    a = axis(angle);
    e = extent(best.points, width, a);
  }
  const w = (e.u1 - e.u0) / ROW.width;
  const h = w / ID1_RATIO;
  const centre = place((e.u0 + e.u1) / 2 - (ROW.centreX - 0.5) * w, (e.v0 + e.v1) / 2 - (ROW.centreY - 0.5) * h, a);
  return { side: 'back', upsideDown, card: { cx: centre.x, cy: centre.y, w, h, angle } };
}

/** Whichever side is in the picture. */
export function locate(img: Rgba): Located | null {
  // The front is checked first: its text rows could pass for a number row.
  const front = locateFront(img);
  if (front) return front;
  return locateBack(img);
}
