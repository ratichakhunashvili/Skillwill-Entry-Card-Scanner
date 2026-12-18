import type { Windows } from '../vision/layout';
import {
  binarise, blur, clearBorders, clearSides, closeInk, crop, findGroupGap, inkBox, inkThreshold, normalise, pad,
  profile, runs, scale, shear, skewSlope, subImage, textLines, toGray, type Box, type Gray, type Rgba,
} from '../vision/image';
import { readDots, type DotReading } from './dots';
import type { LineReader, LineResult } from './reader';
import { cleanCode, consistency, LEFT_SHAPE, RIGHT_SHAPE } from './text';

export interface CodeField { value: string; uncertain: boolean; alt: string }
export interface BackReading { left: CodeField; right: CodeField }

const EMPTY: CodeField = { value: '', uncertain: true, alt: '' };

/**
 * Enlarged renderings as [digit height, horizontal stretch]. Dot-matrix digits are
 * wider than the typefaces the engine learned from, so narrower copies help.
 */
const JOINED: [number, number][] = [[30, 1], [34, 1], [30, 0.8], [30, 0.65], [34, 0.8]];

/**
 * Renderings of one number group: the original, and enlarged copies in which the
 * printed dots are blurred into strokes. No single setting suits every print and
 * framing, so the readings are compared and disagreement is shown to staff.
 */
export function renderings(group: Gray): Gray[] {
  // The crop carries 20% padding above and below the digits.
  const digit = group.height / 1.4;
  const plain = pad(normalise(scale(group, 44 / group.height)), 14);
  const large = scale(digit > 36 ? scale(group, 34 / digit) : group, 4);
  const height = large.height / 1.4;
  const radius = Math.max(1, Math.round(height * 0.065));
  const strokes = binarise(normalise(blur(blur(blur(large, radius), radius), radius)), 100);
  return [plain, ...JOINED.map(([target, stretch]) => pad(scale(strokes, (target / height) * stretch, target / height), 12))];
}

/**
 * Picks the reading most renderings agree on; the expected shape only breaks
 * close calls, so a consistently read short number is never replaced.
 */
export function choose(results: LineResult[], shape: RegExp): CodeField {
  const votes = new Map<string, { count: number; confidence: number }>();
  for (const result of results) {
    const text = cleanCode(result.text);
    if (!text) continue;
    const vote = votes.get(text) ?? { count: 0, confidence: 0 };
    vote.count++;
    vote.confidence = Math.max(vote.confidence, result.confidence);
    votes.set(text, vote);
  }
  const score = ([text, v]: [string, { count: number; confidence: number }]) =>
    v.count + (shape.test(text) ? 1.5 : 0) + v.confidence / 1000;
  const [best, ...others] = [...votes].sort((a, b) => score(b) - score(a));
  if (!best) return EMPTY;
  const [value, vote] = best;
  // Another well-formed number is a real disagreement, shown even when outvoted.
  const dissent = others.filter(([text]) => shape.test(text));
  const dissenting = dissent.reduce((sum, [, v]) => sum + v.count, 0);
  const uncertain = !shape.test(value) || vote.count < Math.ceil(results.length * 0.6) || dissenting >= 2;
  return { value, uncertain, alt: dissent[0]?.[0] ?? (uncertain ? others[0]?.[0] ?? '' : '') };
}

async function readGroup(reader: LineReader, source: Gray, box: Box, side: 'left' | 'right'): Promise<CodeField> {
  const group = crop(source, box, Math.round((box.y1 - box.y0) * 0.2));
  const results: LineResult[] = [];
  for (const image of renderings(group)) results.push(await reader.read(image, side === 'left' ? 'digits' : 'code'));
  return choose(results, side === 'left' ? LEFT_SHAPE : RIGHT_SHAPE);
}

/** The general engine: several renderings of each group, and a vote. */
async function readWithEngine(region: Gray, reader: LineReader): Promise<BackReading> {
  const threshold = inkThreshold(region);
  // Sides first: the other order would leave thin fringes cut off from the edge.
  const cleared = clearBorders(clearSides(region, threshold), threshold);
  const source = shear(cleared, skewSlope(closeInk(cleared, 2), threshold));
  // The printed dots are joined for layout analysis only.
  const joined = closeInk(source, Math.max(1, Math.round(region.height * 0.035)));
  const lines = textLines(joined, threshold);
  if (!lines.length) return { left: EMPTY, right: EMPTY };

  const ink = (l: { start: number; end: number }) =>
    profile(joined, 'rows', threshold).subarray(l.start, l.end).reduce((s, n) => s + n, 0);
  const line = lines.reduce((a, b) => (ink(b) > ink(a) ? b : a));
  const box = inkBox(joined, threshold, line);
  if (!box) return { left: EMPTY, right: EMPTY };

  const gap = findGroupGap(crop(joined, box), threshold);
  if (gap === null) {
    // Only one group is visible. Place it by its shape and ask staff to check.
    const only = await readGroup(reader, source, box, 'right');
    const flagged = { ...only, uncertain: true };
    return only.value.includes(',') ? { left: EMPTY, right: flagged } : { left: flagged, right: EMPTY };
  }

  const split = box.x0 + gap;
  const tighten = (x0: number, x1: number): Box => {
    const cols = profile(joined, 'cols', threshold, line).subarray(x0, x1);
    const inked = runs(cols, 1);
    return {
      x0: x0 + (inked[0]?.start ?? 0),
      x1: x0 + (inked[inked.length - 1]?.end ?? x1 - x0),
      y0: box.y0,
      y1: box.y1,
    };
  };
  return {
    left: await readGroup(reader, source, tighten(box.x0, split), 'left'),
    right: await readGroup(reader, source, tighten(split, box.x1), 'right'),
  };
}

/** Picks, from readings actually made, the two that name the same number. */
function agreeing(left: string[], right: string[]): [string, string] | null {
  for (const l of left) {
    for (const r of right) if (consistency(l, r) === 'match') return [l, r];
  }
  return null;
}

/** Joins the dot reading with the engine's, which is asked only when in doubt. */
export function combine(dots: DotReading, engine: BackReading): BackReading {
  const sides = ['left', 'right'] as const;
  const candidates = (side: 'left' | 'right') =>
    [dots[side].value, engine[side].value, engine[side].alt].filter(Boolean);
  const dotsAgree = consistency(dots.left.value, dots.right.value) === 'match';
  // The number check only chooses between readings; no digit is ever worked out from the other.
  const pair = dotsAgree ? null : agreeing(candidates('left'), candidates('right'));
  const out = {} as BackReading;
  sides.forEach((side, i) => {
    const own = dots[side].value;
    const value = pair ? pair[i]! : own || engine[side].value;
    const shape = side === 'left' ? LEFT_SHAPE : RIGHT_SHAPE;
    const other = [own, engine[side].value].find((text) => text && text !== value) ?? '';
    const uncertain = !shape.test(value) || value !== own || !dots[side].sure || (!dotsAgree && other !== '');
    out[side] = { value, uncertain, alt: uncertain ? other : '' };
  });
  return out;
}

export async function readBack(card: Rgba, windows: Windows, reader: LineReader): Promise<BackReading> {
  const region = toGray(subImage(card, windows.code));
  const dots = readDots(region);
  if (!dots) return readWithEngine(region, reader);
  const clear = dots.left.sure && dots.right.sure && LEFT_SHAPE.test(dots.left.value) && RIGHT_SHAPE.test(dots.right.value);
  // Two clear numbers that name the same card need no second opinion.
  if (clear && consistency(dots.left.value, dots.right.value) === 'match') {
    return {
      left: { value: dots.left.value, uncertain: false, alt: '' },
      right: { value: dots.right.value, uncertain: false, alt: '' },
    };
  }
  return combine(dots, await readWithEngine(region, reader));
}
