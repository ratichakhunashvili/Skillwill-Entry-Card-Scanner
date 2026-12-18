/** Reads pixels from the full camera frame, upright, at source resolution. */
import { uprightRectToNative, uprightSize, type Rect, type Rotation, type Size } from './geometry';
import { locate, type Located, type Placement } from './locate';
import type { Rgba } from './image';

export interface Target { width?: number; height?: number; maxSide?: number }

export function grab(source: CanvasImageSource, native: Size, rect: Rect, rotation: Rotation, target: Target = {}): Rgba {
  const box = uprightRectToNative(rect, native, rotation);
  const turned = rotation === 90 || rotation === 270;
  let width = turned ? box.h : box.w;
  let height = turned ? box.w : box.h;
  if (target.width && target.height) {
    width = target.width;
    height = target.height;
  } else {
    const factor = target.width ? target.width / width : Math.min(1, (target.maxSide ?? Infinity) / Math.max(width, height));
    width = Math.max(1, Math.round(width * factor));
    height = Math.max(1, Math.round(height * factor));
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.translate(width / 2, height / 2);
  context.rotate((rotation * Math.PI) / 180);
  const dw = turned ? height : width;
  const dh = turned ? width : height;
  context.drawImage(source, box.x, box.y, box.w, box.h, -dw / 2, -dh / 2, dw, dh);
  const { data } = context.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  return { data, width, height };
}

/**
 * Cuts a tilted rectangle out of the upright frame and returns it straight, at
 * source resolution unless a size is asked for. The placement is in upright-frame pixels.
 */
export function grabTilted(
  source: CanvasImageSource, native: Size, placement: Placement, rotation: Rotation, target: Target = {},
): Rgba {
  const factor = Math.min(1, (target.maxSide ?? 1800) / Math.max(placement.w, placement.h));
  const width = target.width && target.height ? target.width : Math.max(1, Math.round(placement.w * factor));
  const height = target.width && target.height ? target.height : Math.max(1, Math.round(placement.h * factor));
  const upright = uprightSize(native, rotation);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.translate(width / 2, height / 2);
  context.scale(width / placement.w, height / placement.h);
  context.rotate(-placement.angle);
  context.translate(-placement.cx, -placement.cy);
  context.translate(upright.w / 2, upright.h / 2);
  context.rotate((rotation * Math.PI) / 180);
  context.drawImage(source, -native.w / 2, -native.h / 2, native.w, native.h);
  const { data } = context.getImageData(0, 0, width, height);
  canvas.width = canvas.height = 0;
  return { data, width, height };
}

/** Looks for a card anywhere in the frame. The placement is in upright-frame pixels. */
export function findCard(source: CanvasImageSource, native: Size, rotation: Rotation): Located | null {
  const view = grab(source, native, { x: 0, y: 0, w: 1, h: 1 }, rotation, { maxSide: 800 });
  const found = locate(view);
  if (!found) return null;
  const k = uprightSize(native, rotation).w / view.width;
  const { cx, cy, w, h, angle } = found.card;
  return { ...found, card: { cx: cx * k, cy: cy * k, w: w * k, h: h * k, angle } };
}

/** Whether the card, but for its very rim, is inside the frame. */
export function insideFrame(card: Placement, upright: Size): boolean {
  const cos = Math.cos(card.angle);
  const sin = Math.sin(card.angle);
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([sx, sy]) => {
    const u = (sx! * card.w * 0.47);
    const v = (sy! * card.h * 0.47);
    const x = card.cx + u * cos - v * sin;
    const y = card.cy + u * sin + v * cos;
    return x >= 0 && y >= 0 && x <= upright.w && y <= upright.h;
  });
}
