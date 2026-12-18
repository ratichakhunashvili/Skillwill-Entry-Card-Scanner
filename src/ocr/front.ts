/**
 * The front: a red header, then the name on one or two lines, a short red rule,
 * the programme in red, and grey dates. A second name line pushes everything
 * below it down, so the rule is found first and the rest is measured from it.
 */
import type { Windows } from '../vision/layout';
import {
  blur, clearBorders, crop, dropRed, findRedRule, inkBox, inkThreshold, normalise, pad, profile, redFraction, redInk,
  scale, shear, skewSlope, subImage, textLines, toGray, type Gray, type Rgba, type Run,
} from '../vision/image';
import { checkLookalikes } from './lookalikes';
import { matchProgram, needsLatin } from './programs';
import type { LineReader, LineResult } from './reader';
import { cleanLine, joinLines } from './text';

export interface Field { value: string; uncertain: boolean }
export interface FrontReading { name: Field; program: Field }

/** Letter heights the Georgian reader gets right most often, measured on real cards. */
const SHARP_HEIGHT = 34;
const SOFT_HEIGHT = 30;
const CONFIDENT = 70;
/** Where the rule can be: higher with a one-line name, lower with two. */
const RULE_FROM = 0.4;
const RULE_TO = 0.57;

/**
 * Two lines whose tops and tails touch come out as one tall band. Such a band is
 * cut at its emptiest row near the middle.
 */
export function splitTouching(lines: Run[], rows: ArrayLike<number>, tallest: number): Run[] {
  return lines.flatMap((line) => {
    const height = line.end - line.start;
    if (height <= tallest) return [line];
    let at = -1;
    for (let y = line.start + Math.round(height * 0.3); y < line.start + height * 0.7; y++) {
      if (at < 0 || rows[y]! < rows[at]!) at = y;
    }
    return at < 0 ? [line] : [{ start: line.start, end: at }, { start: at, end: line.end }];
  });
}

/** Each line owns the rows halfway to its neighbours, so thin tops and tails are kept. */
export function widen(lines: Run[], height: number): Run[] {
  return lines.map((line, i) => ({
    start: i ? Math.floor((lines[i - 1]!.end + line.start) / 2) : 0,
    end: i < lines.length - 1 ? Math.ceil((line.end + lines[i + 1]!.start) / 2) : height,
  }));
}

/**
 * The printed line at reading size: once sharp and once slightly softened.
 * `source` says where the ink is; the pixels are taken from `pixels`.
 */
function prepare(source: Gray, line: Run, threshold: number, pixels: Gray): Gray[] {
  const box = inkBox(source, threshold, line);
  if (!box) return [];
  const height = box.y1 - box.y0;
  const cut = crop(pixels, box, Math.round(height * 0.25));
  const sized = (to: number) => normalise(scale(cut, to / height));
  return [pad(sized(SHARP_HEIGHT), 12), pad(blur(sized(SOFT_HEIGHT), 1), 12)];
}

interface Line extends LineResult { agreed: boolean; readings: string[]; image: Gray | null }

/** Reads a line from each rendering and flags disagreement. */
async function readLine(reader: LineReader, source: Gray, line: Run, threshold: number, pixels = source): Promise<Line> {
  const read = await Promise.all(prepare(source, line, threshold, pixels).map((variant) => reader.read(variant, 'text')));
  const results: LineResult[] = read.map((result) => ({ text: cleanLine(result.text), confidence: result.confidence }));
  const box = inkBox(source, threshold, line);
  const image = box ? crop(pixels, box, 2) : null;
  const readable = results.filter((r) => r.text);
  if (!readable.length) return { text: '', confidence: 0, agreed: false, readings: results.map((r) => r.text), image };
  const best = readable.reduce((a, b) => (b.confidence > a.confidence ? b : a));
  return { ...best, agreed: results.every((r) => r.text === best.text), readings: results.map((r) => r.text), image };
}

/** Ink found on white: borders cleared and any tilt left over straightened. */
function tidy(img: Gray) {
  const threshold = inkThreshold(img);
  const cleared = clearBorders(img, threshold);
  return { clean: shear(cleared, skewSlope(cleared, threshold)), threshold };
}

async function readName(card: Rgba, windows: Windows, rule: number | null, reader: LineReader): Promise<Field> {
  const w = windows.name;
  const bottom = rule === null ? w.y + w.h : rule - 0.008;
  const region = subImage(card, { x: w.x, y: w.y, w: w.w, h: Math.max(0.04, bottom - w.y) });
  const { clean, threshold } = tidy(toGray(dropRed(region)));
  // One printed line is about 0.045 of the card's height.
  const found = splitTouching(textLines(clean, threshold), profile(clean, 'rows', threshold), card.height * 0.068);
  const tallest = Math.max(0, ...found.map((l) => l.end - l.start));
  // The name sits just above the rule, so keep the lowest two real lines.
  const lines = widen(found.filter((l) => l.end - l.start >= tallest * 0.5).slice(-2), clean.height);

  // Lines are read side by side; the results keep their order.
  const done = await Promise.all(lines.map(async (run) => {
    const line = await readLine(reader, clean, run, threshold);
    const checked = line.image ? await checkLookalikes(line.image, line.text) : { text: line.text, doubt: false };
    return { text: checked.text, bad: !line.text || line.confidence < CONFIDENT || !line.agreed || checked.doubt };
  }));
  const texts = done.map((d) => d.text);
  const uncertain = !lines.length || done.some((d) => d.bad);
  const value = joinLines(texts);
  return { value, uncertain: uncertain || !value };
}

/** Lines that start inside the window, plus directly continuing lines below it. */
export function titleLines(lines: Run[], windowHeight: number): Run[] {
  const picked: Run[] = [];
  for (const line of lines) {
    const previous = picked[picked.length - 1];
    if (!previous) {
      if (line.start < windowHeight) picked.push(line);
      continue;
    }
    const height = previous.end - previous.start;
    if (line.start - previous.end > height * 0.9 || picked.length === 3) break;
    picked.push(line);
  }
  return picked;
}

async function readProgram(
  card: Rgba, windows: Windows, rule: number | null, reader: LineReader, list: string[],
): Promise<Field> {
  const w = windows.program;
  const top = rule === null ? w.y : rule + 0.012;
  const height = Math.min(1 - top, Math.max(w.h, 0.17));
  const region = subImage(card, { x: w.x, y: top, w: w.w, h: height });
  const windowHeight = (w.h / height) * region.height;

  // In the green channel red ink is dark, so this picture holds the letters at full quality.
  const green = toGray(region, 'green');
  const read = async (found: Gray, letters?: Gray) => {
    let clean: Gray;
    let threshold: number;
    let pixels = letters;
    if (letters) {
      // Both pictures are straightened alike, so two lines do not run together.
      threshold = inkThreshold(found);
      // The card is already straight; only a clear leftover tilt is worth resampling for.
      const slope = skewSlope(found, threshold);
      const tilted = Math.abs(slope) > 0.006;
      clean = tilted ? shear(found, slope) : found;
      pixels = tilted ? shear(letters, slope) : letters;
    } else ({ clean, threshold } = tidy(found));
    const lines = splitTouching(textLines(clean, threshold), profile(clean, 'rows', threshold), card.height * 0.065);
    const out = await Promise.all(titleLines(lines, windowHeight).map((run) => readLine(reader, clean, run, threshold, pixels)));
    const value = joinLines(out.map((o) => o.text));
    const confidence = out.length ? Math.min(...out.map((o) => o.confidence)) : 0;
    return { lines: out, value, confidence, agreed: out.every((o) => o.agreed) };
  };

  /** The list's spelling for whichever rendering comes closest to one of its names. */
  const fromList = async (lines: Line[]) => {
    if (!list.length || !lines.length) return null;
    let latin = '';
    if (needsLatin(list)) {
      const parts = await Promise.all(lines.map(async (line) =>
        line.image ? (await reader.read(pad(normalise(scale(line.image, 2)), 12), 'latin')).text : ''));
      latin = parts.filter(Boolean).join(' ');
    }
    const renderings = Math.max(...lines.map((l) => l.readings.length));
    let best: ReturnType<typeof matchProgram> = null;
    for (let i = 0; i < renderings; i++) {
      const match = matchProgram(joinLines(lines.map((l) => l.readings[i] ?? '')), latin, list);
      if (match && (!best || match.off < best.off)) best = match;
    }
    return best;
  };

  const red = redFraction(subImage(region, { x: 0, y: 0, w: 1, h: windowHeight / region.height }));
  // The red-only picture shows which lines are the programme (the dates are grey).
  const separated = red > 0.004 ? await read(clearBorders(redInk(region), 128), green) : null;
  if (separated) {
    const match = await fromList(separated.lines);
    // An exact name needs no second look; a corrected one is filled in and marked.
    if (match) return { value: match.name, uncertain: match.off > 0 };
    if (separated.value && separated.confidence >= CONFIDENT) {
      return { value: separated.value, uncertain: Boolean(list.length) || !separated.agreed };
    }
  }
  // Colour separation is unreliable: read the original crop too and ask staff to check.
  const original = await read(green);
  const match = await fromList(original.lines);
  if (match) return { value: match.name, uncertain: true };
  const best = separated && separated.value && separated.confidence >= original.confidence ? separated : original;
  return { value: best.value, uncertain: true };
}

export async function readFront(
  card: Rgba, windows: Windows, reader: LineReader, programs: string[] = [],
): Promise<FrontReading> {
  const rule = findRedRule(card, RULE_FROM, RULE_TO);
  const [name, program] = await Promise.all([
    readName(card, windows, rule, reader),
    readProgram(card, windows, rule, reader, programs),
  ]);
  return { name, program };
}
