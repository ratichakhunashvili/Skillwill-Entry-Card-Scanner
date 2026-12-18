/**
 * Reads the dot-matrix numbers on the back of a card. The print is fixed-pitch,
 * so the row is cut into equal character cells and each cell is compared with
 * the dot pattern of every digit and the comma. A cell that cannot be read is
 * left out or flagged, never filled in.
 */
import { background, type Gray } from '../vision/image';

/** A straightened character cell, as ink strength. */
export const CELL_W = 15;
export const CELL_H = 21;

export interface Cell {
  /** Ink strength, CELL_W x CELL_H. */
  patch: Float32Array;
  empty: boolean;
}

export interface Row {
  cells: Cell[];
  /** Digit height and character pitch in source pixels. */
  height: number;
  pitch: number;
}

/** Ink darkness against the paper around each pixel. */
function inkMap(img: Gray): { data: Float32Array; threshold: number } {
  const paper = background(img, Math.max(3, Math.round(img.height * 0.09)));
  const data = new Float32Array(img.data.length);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.max(0, paper.data[i]! - img.data[i]!);
    histogram[Math.round(data[i]!)]!++;
  }
  let seen = 0;
  let strong = 255;
  for (let v = 255; v >= 0; v--) {
    seen += histogram[v]!;
    if (seen >= data.length * 0.01) {
      strong = v;
      break;
    }
  }
  return { data, threshold: Math.max(22, strong * 0.35) };
}

function sample(map: Float32Array, width: number, height: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * width + x0;
  return (map[i]! * (1 - fx) + map[i + 1]! * fx) * (1 - fy) + (map[i + width]! * (1 - fx) + map[i + width + 1]! * fx) * fy;
}

/** Finds the number row and cuts it into character cells. */
export function findRow(img: Gray): Row | null {
  const { width, height } = img;
  const map = inkMap(img);
  const points: { x: number; y: number; v: number }[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = map.data[y * width + x]!;
      if (v > map.threshold) points.push({ x, y, v });
    }
  }
  if (points.length < 40) return null;

  // The slope that packs the ink into the fewest rows.
  const middle = width / 2;
  let slope = 0;
  let score = -1;
  for (let s = -0.1; s <= 0.1001; s += 0.004) {
    const rows = new Map<number, number>();
    for (const p of points) {
      const r = Math.round(p.y - s * (p.x - middle));
      rows.set(r, (rows.get(r) ?? 0) + 1);
    }
    let sum = 0;
    for (const n of rows.values()) sum += n * n;
    if (sum > score) {
      score = sum;
      slope = s;
    }
  }
  const level = points.map((p) => p.y - slope * (p.x - middle));

  // The row of text: the band of inked lines holding the most ink.
  const lines = new Map<number, number>();
  for (const v of level) lines.set(Math.round(v), (lines.get(Math.round(v)) ?? 0) + 1);
  const peak = Math.max(...lines.values());
  const inked = [...lines].filter(([, n]) => n > peak * 0.06).map(([r]) => r).sort((a, b) => a - b);
  const bridge = Math.max(2, Math.round(height * 0.05));
  const bands: { top: number; bottom: number; ink: number }[] = [];
  for (const r of inked) {
    const last = bands[bands.length - 1];
    if (last && r - last.bottom <= bridge) {
      last.bottom = r;
      last.ink += lines.get(r)!;
    } else bands.push({ top: r, bottom: r, ink: lines.get(r)! });
  }
  if (!bands.length) return null;
  const band = bands.reduce((a, b) => (b.ink > a.ink ? b : a));
  const top = band.top;
  const tall = band.bottom - band.top + 1;
  if (tall < 9) return null;

  // Columns of the band: the longest stretch with no hole wider than a few characters.
  const columns = new Float32Array(width);
  for (let k = 0; k < points.length; k++) {
    if (level[k]! >= top - 1 && level[k]! <= band.bottom + 1) columns[points[k]!.x]! += 1;
  }
  const pitchGuess = tall * 0.86;
  const spans: { from: number; to: number; ink: number }[] = [];
  for (let x = 0; x < width; x++) {
    if (!columns[x]) continue;
    const last = spans[spans.length - 1];
    if (last && x - last.to <= pitchGuess * 2.2) {
      last.to = x;
      last.ink += columns[x]!;
    } else spans.push({ from: x, to: x, ink: columns[x]! });
  }
  if (!spans.length) return null;
  const span = spans.reduce((a, b) => (b.ink > a.ink ? b : a));

  // Character pitch and phase: cell boundaries must fall in the gaps between characters.
  const inkAt = (x: number) => {
    const i = Math.floor(x);
    const f = x - i;
    return (columns[i] ?? 0) * (1 - f) + (columns[i + 1] ?? 0) * f;
  };
  let fit = { pitch: pitchGuess, start: span.from, cost: Infinity };
  for (let pitch = tall * 0.76; pitch <= tall * 0.97; pitch += tall * 0.004) {
    for (let start = span.from - pitch * 0.45; start <= span.from + 0.5; start += 0.5) {
      let sum = 0;
      let n = 0;
      for (let b = start; b <= span.to + pitch * 0.6; b += pitch) {
        sum += inkAt(b);
        n++;
      }
      const cost = sum / n;
      if (cost < fit.cost - 1e-9) fit = { pitch, start, cost };
    }
  }

  const count = Math.ceil((span.to - fit.start) / fit.pitch - 0.15);
  if (count < 4 || count > 40) return null;
  const cells: Cell[] = [];
  for (let k = 0; k < count; k++) {
    const patch = new Float32Array(CELL_W * CELL_H);
    let strong = 0;
    for (let row = 0; row < CELL_H; row++) {
      for (let col = 0; col < CELL_W; col++) {
        const x = fit.start + k * fit.pitch + ((col + 0.5) / CELL_W) * fit.pitch;
        const y = top - 1 + ((row + 0.5) / CELL_H) * (tall + 2) + slope * (x - middle);
        const v = sample(map.data, width, height, x - 0.5, y - 0.5);
        patch[row * CELL_W + col] = v;
        if (v > map.threshold) strong++;
      }
    }
    cells.push({ patch, empty: strong < CELL_W * CELL_H * 0.02 });
  }
  return { cells, height: tall, pitch: fit.pitch };
}

/** The printer's 5 x 7 dot font. The zero is plain; the comma sits low. */
export const DOT_FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ',': ['00000', '00000', '00000', '00000', '01100', '00100', '01000'],
};

/** Where the printed dots fall inside a cell, and how wide they print. */
const DOT = { left: 2.7, across: 2.5, top: 2, down: 2.67, spread: 1.05 };

function soften(patch: Float32Array): Float32Array {
  const out = new Float32Array(patch.length);
  for (let y = 0; y < CELL_H; y++) {
    for (let x = 0; x < CELL_W; x++) {
      let sum = 0;
      let weight = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= CELL_W || yy >= CELL_H) continue;
          const w = (dx ? 1 : 2) * (dy ? 1 : 2);
          sum += patch[yy * CELL_W + xx]! * w;
          weight += w;
        }
      }
      out[y * CELL_W + x] = sum / weight;
    }
  }
  return out;
}

/** Zero mean, unit length, so matching ignores brightness and contrast. */
function normalised(patch: Float32Array): Float32Array {
  let mean = 0;
  for (const v of patch) mean += v;
  mean /= patch.length;
  let norm = 0;
  for (const v of patch) norm += (v - mean) ** 2;
  norm = Math.sqrt(norm) || 1;
  return patch.map((v) => (v - mean) / norm);
}

function template(rows: string[], shiftX: number, shiftY: number): Float32Array {
  const patch = new Float32Array(CELL_W * CELL_H);
  rows.forEach((row, r) => [...row].forEach((on, c) => {
    if (on !== '1') return;
    const cx = DOT.left + c * DOT.across + shiftX;
    const cy = DOT.top + r * DOT.down + shiftY;
    for (let y = 0; y < CELL_H; y++) {
      for (let x = 0; x < CELL_W; x++) {
        const value = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * DOT.spread ** 2));
        const i = y * CELL_W + x;
        if (value > patch[i]!) patch[i] = value;
      }
    }
  }));
  return normalised(soften(patch));
}

let templates: { char: string; patch: Float32Array }[] | null = null;

function library() {
  templates ??= Object.entries(DOT_FONT).flatMap(([char, rows]) =>
    [-1, -0.5, 0, 0.5, 1].flatMap((dx) => [-1, -0.5, 0, 0.5, 1].map((dy) => ({ char, patch: template(rows, dx, dy) }))));
  return templates;
}

export interface Glyph { char: string; score: number; margin: number }

/** The closest dot pattern, how close it is, and its lead over the runner-up. */
export function matchCell(patch: Float32Array): Glyph {
  const seen = normalised(soften(patch));
  const best = new Map<string, number>();
  for (const t of library()) {
    let sum = 0;
    for (let i = 0; i < seen.length; i++) sum += seen[i]! * t.patch[i]!;
    if (sum > (best.get(t.char) ?? -1)) best.set(t.char, sum);
  }
  const [first, second] = [...best].sort((a, b) => b[1] - a[1]);
  return { char: first![0], score: first![1], margin: first![1] - second![1] };
}

/** Below these a character is shown, but marked for checking. */
export const MIN_SCORE = 0.65;
export const MIN_MARGIN = 0.08;

export interface DotGroup { value: string; sure: boolean }
export interface DotReading { left: DotGroup; right: DotGroup }

/** Reads the two printed numbers, or null when there is no dotted row to read. */
export function readDots(img: Gray): DotReading | null {
  const row = findRow(img);
  if (!row) return null;
  const glyphs = row.cells.map((cell) => (cell.empty ? null : matchCell(cell.patch)));
  // Most cells must look like dot print, or this is some other kind of lettering.
  const present = glyphs.filter((g): g is Glyph => g !== null);
  if (present.length < 6 || present.filter((g) => g.score >= MIN_SCORE).length < present.length * 0.6) return null;

  const text = glyphs.map((g) => g?.char ?? ' ');
  const comma = text.lastIndexOf(',');
  // The group separator: the last gap before the comma, or the widest gap without one.
  let split = -1;
  if (comma >= 0) split = text.lastIndexOf(' ', comma);
  else {
    let run = 0;
    let widest = 0;
    text.forEach((c, i) => {
      run = c === ' ' ? run + 1 : 0;
      if (run > widest) {
        widest = run;
        split = i;
      }
    });
  }

  const group = (from: number, to: number): DotGroup => {
    const part = glyphs.slice(from, to);
    while (part.length && !part[0]) part.shift();
    while (part.length && !part[part.length - 1]) part.pop();
    const value = part.map((g) => g?.char ?? '').join('');
    // A hole inside a group means a character was not seen: never filled in.
    const sure = part.length > 0 && part.every((g) => g !== null && g.score >= MIN_SCORE && g.margin >= MIN_MARGIN);
    return { value, sure };
  };
  if (split < 0) {
    const only = group(0, glyphs.length);
    const flagged = { ...only, sure: false };
    const empty = { value: '', sure: false };
    return only.value.includes(',') ? { left: empty, right: flagged } : { left: flagged, right: empty };
  }
  return { left: group(0, split), right: group(split + 1, glyphs.length) };
}
