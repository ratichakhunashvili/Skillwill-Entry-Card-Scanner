/**
 * Coordinate mapping between three spaces:
 *  - native: pixels of the camera frame as delivered by the browser
 *  - upright: the native frame after the mounting rotation (what staff see)
 *  - view: CSS pixels of the preview stage, after letterboxing and zoom
 *
 * Guides are stored normalised (0..1) against the upright frame.
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface Size { w: number; h: number }
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

export const ID1_RATIO = 85.6 / 53.98;

export function uprightSize(native: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { w: native.h, h: native.w } : { w: native.w, h: native.h };
}

/** Where the upright frame lands inside the stage: "contain" fit, then zoom about the centre. */
export function viewRect(native: Size, stage: Size, rotation: Rotation, zoom = 1): Rect {
  const upright = uprightSize(native, rotation);
  if (!upright.w || !upright.h) return { x: 0, y: 0, w: 0, h: 0 };
  const scale = Math.min(stage.w / upright.w, stage.h / upright.h) * zoom;
  const w = upright.w * scale;
  const h = upright.h * scale;
  return { x: (stage.w - w) / 2, y: (stage.h - h) / 2, w, h };
}

export function viewToNorm(p: Point, frame: Rect): Point {
  return { x: (p.x - frame.x) / frame.w, y: (p.y - frame.y) / frame.h };
}

export function normToView(r: Rect, frame: Rect): Rect {
  return { x: frame.x + r.x * frame.w, y: frame.y + r.y * frame.h, w: r.w * frame.w, h: r.h * frame.h };
}

/** A normalised upright-frame rect expressed in native frame pixels. */
export function uprightRectToNative(r: Rect, native: Size, rotation: Rotation): Rect {
  const { w: W, h: H } = native;
  const box =
    rotation === 0 ? { x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H }
    : rotation === 90 ? { x: r.y * W, y: (1 - r.x - r.w) * H, w: r.h * W, h: r.w * H }
    : rotation === 180 ? { x: (1 - r.x - r.w) * W, y: (1 - r.y - r.h) * H, w: r.w * W, h: r.h * H }
    : { x: (1 - r.y - r.h) * W, y: r.x * H, w: r.h * W, h: r.w * H };
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  return {
    x,
    y,
    w: Math.max(1, Math.min(W - x, Math.round(box.w))),
    h: Math.max(1, Math.min(H - y, Math.round(box.h))),
  };
}

export function clampRect(r: Rect, min = 0.05): Rect {
  const w = Math.min(1, Math.max(min, r.w));
  const h = Math.min(1, Math.max(min, r.h));
  return { x: Math.min(1 - w, Math.max(0, r.x)), y: Math.min(1 - h, Math.max(0, r.y)), w, h };
}

/** Rect `inner`, given relative to `outer`, expressed in outer's parent space. */
export function nest(outer: Rect, inner: Rect): Rect {
  return { x: outer.x + inner.x * outer.w, y: outer.y + inner.y * outer.h, w: inner.w * outer.w, h: inner.h * outer.h };
}

export type Side = 'front' | 'back';

/** A card-shaped guide centred in the upright frame, with the same physical size for both sides. */
export function defaultGuide(side: Side, upright: Size): Rect {
  const long = Math.min(upright.h * 0.85, upright.w * 0.85);
  const short = long / ID1_RATIO;
  const [pw, ph] = side === 'front' ? [short, long] : [long, short];
  return { x: (upright.w - pw) / 2 / upright.w, y: (upright.h - ph) / 2 / upright.h, w: pw / upright.w, h: ph / upright.h };
}
