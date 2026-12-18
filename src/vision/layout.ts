/** Text windows relative to the aligned card, measured from its top-left corner. */
import type { Rect } from './geometry';

export interface Windows { name: Rect; program: Rect; code: Rect }

const span = (x1: number, x2: number, y1: number, y2: number): Rect => ({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });

export function defaultWindows(): Windows {
  return {
    // The name starts under the header and ends at the red rule, wherever that is.
    name: span(0.05, 0.97, 0.345, 0.45),
    program: span(0.05, 0.97, 0.465, 0.535),
    // Nearly the whole width: printing position varies, and a tighter box cut off leading zeros.
    // It stops short of the edges so the card's rounded corners stay outside.
    code: span(0.03, 0.98, 0.87, 0.99),
  };
}
