import type { Gray } from '../vision/image';

export type LineKind = 'text' | 'latin' | 'digits' | 'code';
export interface LineResult { text: string; confidence: number }

/** Reads one prepared line of text. Implemented by the Tesseract workers. */
export interface LineReader {
  read(img: Gray, kind: LineKind): Promise<LineResult>;
}
