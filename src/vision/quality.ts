/** Live frame checks. Inputs are small copies of the guide area and its text windows. */
import { brighten, percentile, redFraction, toGray, type Gray, type Rgba, profile, inkThreshold } from './image';
import type { Side } from './geometry';

export type Problem = 'noCard' | 'upsideDown' | 'wrongSide' | 'motion' | 'glare' | 'blur' | 'clipped';

export interface Thresholds {
  sharpness: number;
  motion: number;
  glare: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = { sharpness: 0.14, motion: 4, glare: 0.06 };

/** Which side the guide area looks like, or null when neither. */
export function classifySide(card: Rgba): Side | null {
  const { width, height } = card;
  const part = (from: number, to: number): Rgba => {
    const y0 = Math.floor(from * height);
    const y1 = Math.max(y0 + 1, Math.floor(to * height));
    return { data: card.data.subarray(y0 * width * 4, y1 * width * 4), width, height: y1 - y0 };
  };
  const bright = (img: Rgba) => {
    const g = toGray(img);
    let n = 0;
    for (const v of g.data) if (v > 140) n++;
    return n / g.data.length;
  };
  const headerRed = redFraction(part(0.03, 0.27), 35);
  if (headerRed > 0.35 && bright(part(0.55, 0.75)) > 0.6) return 'front';

  // Back: pale and nearly colourless, with some dark print along the bottom.
  if (headerRed < 0.08 && bright(part(0.05, 0.6)) > 0.8) {
    const bottom = toGray(part(0.85, 0.99));
    const paper = percentile(bottom, 0.9);
    let ink = 0;
    for (const v of bottom.data) if (v < paper - 60) ink++;
    const share = ink / bottom.data.length;
    if (share > 0.01 && share < 0.45) return 'back';
  }
  return null;
}

/**
 * A card turned by 180 degrees: the front's coloured header is at the bottom, or
 * the back's printed numbers are along the top. Such a capture is never read.
 */
export function isUpsideDown(card: Rgba, side: Side): boolean {
  const { width, height } = card;
  const part = (from: number, to: number): Rgba => {
    const y0 = Math.floor(from * height);
    const y1 = Math.max(y0 + 1, Math.floor(to * height));
    return { data: card.data.subarray(y0 * width * 4, y1 * width * 4), width, height: y1 - y0 };
  };
  if (side === 'front') return redFraction(part(0.73, 0.97), 35) > 0.35 && redFraction(part(0.03, 0.27), 35) < 0.15;

  // Only the middle of the width, so a slightly shifted card does not count the desk.
  const inkShare = (from: number, to: number) => {
    const band = toGray(part(from, to));
    const paper = percentile(band, 0.9);
    let ink = 0;
    let all = 0;
    for (let y = 0; y < band.height; y++) {
      for (let x = Math.floor(width * 0.08); x < width * 0.92; x++) {
        all++;
        if (band.data[y * width + x]! < paper - 60) ink++;
      }
    }
    return ink / all;
  };
  const top = inkShare(0.03, 0.15);
  // Numbers belong at the bottom, so clearly more print at the top means a turned card.
  return top > 0.03 && top < 0.45 && top > inkShare(0.85, 0.97) * 2.5;
}

/**
 * Edge steepness relative to local contrast, so the score does not depend on how
 * much text there is. A crisp edge scores near 1; a blurred one spreads out.
 */
export function sharpness(img: Gray): number {
  const { width, height, data } = img;
  const range = percentile(img, 0.98) - percentile(img, 0.02);
  if (range < 40) return 0; // nothing to judge
  const gradients: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const g = Math.max(Math.abs(data[i + 1]! - data[i - 1]!), Math.abs(data[i + width]! - data[i - width]!));
      if (g > range * 0.08) gradients.push(g);
    }
  }
  if (gradients.length < 20) return 0;
  gradients.sort((a, b) => a - b);
  return gradients[Math.floor(gradients.length * 0.9)]! / range / 2;
}

export function frameDifference(a: Gray, b: Gray): number {
  if (a.data.length !== b.data.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i]! - b.data[i]!);
  return sum / a.data.length;
}

/** Share of pixels that changed noticeably between two thumbnails. */
export function changedShare(a: Gray, b: Gray, step = 30): number {
  if (a.data.length !== b.data.length) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i++) if (Math.abs(a.data[i]! - b.data[i]!) > step) n++;
  return n / a.data.length;
}

/**
 * A straightened front at half size, which forgives a pixel of misplacement. It is given the
 * 150 by 240 copy the live checks already cut out, so comparing costs no extra camera grab.
 */
export function faceOf(card: Rgba): Gray {
  const gray = toGray(brighten(card));
  const width = gray.width >> 1;
  const height = gray.height >> 1;
  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 2 * y * gray.width + 2 * x;
      data[y * width + x] = (gray.data[i]! + gray.data[i + 1]! + gray.data[i + gray.width]! + gray.data[i + gray.width + 1]!) / 4;
    }
  }
  return { data, width, height };
}

/**
 * Whether two straightened fronts carry different print where the name and programme are.
 * In the simulator the same card moved, tilted, dimmed or blurred differs by under 3.5% of
 * those pixels, and another student's card by over 5%.
 */
export function differentFace(a: Gray, b: Gray): boolean {
  if (a.data.length !== b.data.length) return false;
  const from = Math.floor(a.height * 0.33) * a.width;
  const to = Math.floor(a.height * 0.75) * a.width;
  let n = 0;
  for (let i = from; i < to; i++) if (Math.abs(a.data[i]! - b.data[i]!) > 50) n++;
  return n / (to - from) > 0.045;
}

/**
 * Share of a text window that is blown out above the surrounding paper.
 * A uniformly white card is normal and does not count.
 */
export function glareShare(window: Gray, paper: number): number {
  if (paper >= 250) return 0;
  const limit = Math.max(250, paper + 14);
  let n = 0;
  for (const v of window.data) if (v >= limit) n++;
  return n / window.data.length;
}

/** Ink touching the left or right edge of a text window suggests the card is shifted. */
export function inkTouchesEdge(window: Gray): boolean {
  const threshold = inkThreshold(window);
  const cols = profile(window, 'cols', threshold);
  const band = Math.max(1, Math.round(window.width * 0.01));
  const limit = window.height * 0.12;
  const solid = window.height * 0.9;
  for (let k = 0; k < band; k++) {
    for (const n of [cols[k]!, cols[window.width - 1 - k]!]) if (n > limit && n <= window.height && n < solid + 1) return true;
  }
  return false;
}
