import { describe, expect, it } from 'vitest';
import {
  clampRect, defaultGuide, ID1_RATIO, normToView, uprightRectToNative, uprightSize, viewRect, viewToNorm,
  type Rotation,
} from '../../src/vision/geometry';
import { clearSides, findGroupGap, findRedRule, gray, shear, skewSlope, type Gray, type Rgba } from '../../src/vision/image';
import { AutoCapture } from '../../src/vision/autoCapture';
import { classifySide, isUpsideDown } from '../../src/vision/quality';

const native = { w: 1920, h: 1080 };
const rect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 };

/** Where an upright point sits in the camera frame, worked out independently of the code under test. */
function toNative(u: number, v: number, rotation: Rotation): [number, number] {
  const up = uprightSize(native, rotation);
  const x = u * up.w;
  const y = v * up.h;
  // Undo a clockwise turn about the frame.
  if (rotation === 90) return [y, native.h - x];
  if (rotation === 180) return [native.w - x, native.h - y];
  if (rotation === 270) return [native.w - y, x];
  return [x, y];
}

describe('guide to camera pixels', () => {
  it.each([0, 90, 180, 270] as const)('maps a guide correctly at %i degrees', (rotation) => {
    const corners = [
      toNative(rect.x, rect.y, rotation),
      toNative(rect.x + rect.w, rect.y + rect.h, rotation),
    ];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const got = uprightRectToNative(rect, native, rotation);
    expect(got.x).toBeCloseTo(Math.min(...xs), 0);
    expect(got.y).toBeCloseTo(Math.min(...ys), 0);
    expect(got.w).toBeCloseTo(Math.abs(xs[1]! - xs[0]!), 0);
    expect(got.h).toBeCloseTo(Math.abs(ys[1]! - ys[0]!), 0);
  });

  it('letterboxes, zooms about the centre and converts back', () => {
    const frame = viewRect(native, { w: 800, h: 800 }, 0);
    expect(frame).toEqual({ x: 0, y: 175, w: 800, h: 450 });
    const zoomed = viewRect(native, { w: 800, h: 800 }, 0, 2);
    expect(zoomed).toEqual({ x: -400, y: -50, w: 1600, h: 900 });
    const view = normToView(rect, zoomed);
    const back = viewToNorm({ x: view.x, y: view.y }, zoomed);
    expect(back.x).toBeCloseTo(rect.x);
    expect(back.y).toBeCloseTo(rect.y);
  });

  it('keeps a card-shaped guide inside every frame shape', () => {
    for (const size of [native, { w: 1080, h: 1920 }, { w: 640, h: 480 }]) {
      for (const side of ['front', 'back'] as const) {
        const g = defaultGuide(side, size);
        const ratio = (g.w * size.w) / (g.h * size.h);
        expect(ratio).toBeCloseTo(side === 'front' ? 1 / ID1_RATIO : ID1_RATIO, 3);
        expect(g.x).toBeGreaterThanOrEqual(0);
        expect(g.y).toBeGreaterThanOrEqual(0);
        expect(g.x + g.w).toBeLessThanOrEqual(1);
        expect(g.y + g.h).toBeLessThanOrEqual(1);
      }
    }
    expect(clampRect({ x: 0.9, y: -1, w: 0.5, h: 2 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
  });
});

function paint(img: Gray, x0: number, x1: number, y0: number, y1: number, value = 0): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data[y * img.width + x] = value;
}

/** A plain card picture: pale paper with solid coloured boxes (fractions of the card). */
function card(boxes: [y0: number, y1: number, x0: number, x1: number, color: [number, number, number]][]): Rgba {
  const width = 100;
  const height = 160;
  const data = new Uint8ClampedArray(width * height * 4).fill(232);
  for (const [y0, y1, x0, x1, [r, g, b]] of boxes) {
    for (let y = Math.floor(y0 * height); y < y1 * height; y++) {
      for (let x = Math.floor(x0 * width); x < x1 * width; x++) data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

describe('layout analysis', () => {
  it('finds the gap between two number groups, and not the space between digits', () => {
    const img = gray(200, 20);
    for (const x of [0, 10, 20, 30]) paint(img, x, x + 7, 2, 18);
    expect(findGroupGap(img, 128)).toBeNull();
    for (const x of [100, 110, 120]) paint(img, x, x + 7, 2, 18);
    expect(findGroupGap(img, 128)).toBeGreaterThan(37);
    expect(findGroupGap(img, 128)).toBeLessThan(100);
  });

  it('clears what reaches the sides and keeps what stands alone', () => {
    const img = gray(60, 20);
    paint(img, 0, 4, 0, 20);
    paint(img, 4, 9, 15, 20); // a corner wedge joined to the desk
    paint(img, 20, 30, 5, 15); // a digit
    const out = clearSides(img, 128);
    expect(out.data[10 * 60 + 2]).toBe(255);
    expect(out.data[17 * 60 + 6]).toBe(255);
    expect(out.data[10 * 60 + 25]).toBe(0);
  });

  it('finds the short red rule between name and program', () => {
    const picture = card([[0.455, 0.465, 0.4, 0.6, [180, 20, 40]]]);
    expect(findRedRule(picture, 0.42, 0.5)).toBeCloseTo(0.46, 2);
    expect(findRedRule(card([]), 0.42, 0.5)).toBeNull();
  });

  it('straightens a tilted line and leaves a straight one alone', () => {
    const straight = gray(200, 60);
    paint(straight, 10, 190, 26, 34);
    expect(skewSlope(straight, 128)).toBe(0);
    const tilted = shear(straight, -0.04);
    const slope = skewSlope(tilted, 128);
    expect(slope).toBeCloseTo(0.04, 2);
    expect(skewSlope(shear(tilted, slope), 128)).toBe(0);
  });
});

describe('which side, and which way up', () => {
  const burgundy: [number, number, number] = [110, 16, 36];
  const black: [number, number, number] = [20, 20, 20];
  const front = card([[0, 0.32, 0, 1, burgundy], [0.38, 0.42, 0.2, 0.8, black]]);
  const frontTurned = card([[0.68, 1, 0, 1, burgundy], [0.58, 0.62, 0.2, 0.8, black]]);
  const back = card([[0.9, 0.95, 0.3, 0.9, black]]);
  const backTurned = card([[0.05, 0.1, 0.1, 0.7, black]]);

  it('tells front from back', () => {
    expect(classifySide(front)).toBe('front');
    expect(classifySide(back)).toBe('back');
    expect(classifySide(card([]))).toBeNull();
  });

  it('notices a card turned by 180 degrees', () => {
    expect(isUpsideDown(front, 'front')).toBe(false);
    expect(isUpsideDown(frontTurned, 'front')).toBe(true);
    expect(isUpsideDown(back, 'back')).toBe(false);
    expect(isUpsideDown(backTurned, 'back')).toBe(true);
    expect(isUpsideDown(card([]), 'back')).toBe(false);
  });
});

describe('hands-free capture timing', () => {
  const input = (now: number, extra = {}) => ({ now, paused: false, ready: true, changed: false, ...extra });

  it('fires once after a steady 400 ms and waits for a change', () => {
    const auto = new AutoCapture();
    expect(auto.update(input(0))).toBe(false);
    expect(auto.update(input(399))).toBe(false);
    expect(auto.update(input(400))).toBe(true);
    for (let t = 500; t < 5000; t += 100) expect(auto.update(input(t))).toBe(false);
    expect(auto.update(input(5000, { changed: true }))).toBe(false);
    expect(auto.update(input(5400))).toBe(true);
  });

  it('restarts the steady period after any interruption', () => {
    const auto = new AutoCapture();
    auto.update(input(0));
    auto.update(input(400, { paused: true }));
    expect(auto.update(input(700))).toBe(false);
    auto.update(input(900, { ready: false }));
    expect(auto.update(input(1200))).toBe(false);
    expect(auto.update(input(1800))).toBe(true);
  });
});
