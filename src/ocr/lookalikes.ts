/**
 * The reader confuses a few letters of the card's lettering. Each such letter is
 * compared again, shape against shape, with both letters of its pair drawn in
 * the app's own Georgian font. Nothing from any card is stored.
 */
import { binarise, crop, inkBox, inkThreshold, normalise, profile, runs, scale, type Gray } from '../vision/image';

const PAIRS = ['კპ', 'ჭყ', 'ეუ'];
/** Rarely read correctly or never seen on a real card: always worth a look. */
const RARE = /[პყ]/;
const FONT = "'Noto Sans Georgian Variable'";
const W = 24;
const H = 36;
/** A lead smaller than this settles nothing. */
const LEAD = 0.03;

export interface Shape { values: Float32Array; ratio: number }

/** A glyph's ink squeezed into a fixed box, so size and position do not matter. */
export function shapeOf(img: Gray): Shape | null {
  const box = inkBox(img, inkThreshold(img));
  if (!box) return null;
  const values = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = box.x0 + ((x + 0.5) / W) * (box.x1 - box.x0) - 0.5;
      const sy = box.y0 + ((y + 0.5) / H) * (box.y1 - box.y0) - 0.5;
      const x0 = Math.max(0, Math.floor(sx));
      const y0 = Math.max(0, Math.floor(sy));
      const x1 = Math.min(img.width - 1, x0 + 1);
      const y1 = Math.min(img.height - 1, y0 + 1);
      const fx = Math.max(0, sx - x0);
      const fy = Math.max(0, sy - y0);
      const ink = (a: number, b: number) => 255 - img.data[b * img.width + a]!;
      values[y * W + x] = (ink(x0, y0) * (1 - fx) + ink(x1, y0) * fx) * (1 - fy) + (ink(x0, y1) * (1 - fx) + ink(x1, y1) * fx) * fy;
    }
  }
  let mean = 0;
  for (const v of values) mean += v;
  mean /= values.length;
  let norm = 0;
  for (const v of values) norm += (v - mean) ** 2;
  norm = Math.sqrt(norm) || 1;
  return { values: values.map((v) => (v - mean) / norm), ratio: (box.x1 - box.x0) / (box.y1 - box.y0) };
}

export function likeness(a: Shape, b: Shape): number {
  let sum = 0;
  for (let i = 0; i < a.values.length; i++) sum += a.values[i]! * b.values[i]!;
  return sum - 0.3 * Math.abs(Math.log(a.ratio / b.ratio));
}

const drawn = new Map<string, Shape[]>();

/** The letter in the app's font at a few weights. */
export async function fontShapes(letter: string): Promise<Shape[]> {
  let shapes = drawn.get(letter);
  if (shapes) return shapes;
  await document.fonts.load(`700 80px ${FONT}`, letter);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  shapes = [];
  for (const weight of [600, 700, 800]) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 160, 160);
    context.fillStyle = '#000';
    context.font = `${weight} 80px ${FONT}`;
    context.fillText(letter, 30, 100);
    const { data } = context.getImageData(0, 0, 160, 160);
    const gray: Gray = { data: new Uint8ClampedArray(160 * 160), width: 160, height: 160 };
    for (let i = 0; i < gray.data.length; i++) gray.data[i] = data[i * 4]!;
    const shape = shapeOf(gray);
    if (shape) shapes.push(shape);
  }
  drawn.set(letter, shapes);
  return shapes;
}

export interface Checked { text: string; doubt: boolean }

/**
 * `line` is the image of one printed line and `text` what was read from it.
 * The letters are cut apart at the blank columns; if their number does not match
 * the text, nothing is changed.
 */
export async function checkLookalikes(line: Gray, text: string, shapes = fontShapes): Promise<Checked> {
  let doubt = RARE.test(text);
  const letters = [...text];
  const wanted = letters.map((c, i) => ({ c, i })).filter((l) => l.c !== ' ');
  if (!wanted.some((l) => PAIRS.some((p) => p.includes(l.c)))) return { text, doubt };

  const big = normalise(scale(line, 3));
  const threshold = inkThreshold(big);
  const pieces = runs(profile(binarise(big, threshold), 'cols', 128), 1).filter((r) => r.end - r.start > 2);
  if (pieces.length !== wanted.length) return { text, doubt };

  for (let k = 0; k < wanted.length; k++) {
    const { c, i } = wanted[k]!;
    const pair = PAIRS.find((p) => p.includes(c));
    if (!pair) continue;
    const seen = shapeOf(crop(big, { x0: pieces[k]!.start, x1: pieces[k]!.end, y0: 0, y1: big.height }, 2));
    if (!seen) continue;
    const other = pair.replace(c, '');
    const score = async (letter: string) => Math.max(...(await shapes(letter)).map((s) => likeness(seen, s)));
    const lead = (await score(c)) - (await score(other));
    if (lead <= -LEAD) {
      letters[i] = other;
      doubt = true;
    } else if (lead < LEAD) doubt = true;
  }
  return { text: letters.join(''), doubt };
}
