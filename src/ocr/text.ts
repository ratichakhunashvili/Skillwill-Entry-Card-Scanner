/** Pure text rules for names, programs and card codes. */

export interface Draft3 { name: string; program: string; code: string }

export const LEFT_SHAPE = /^\d{10}$/;
export const RIGHT_SHAPE = /^(\d{3}),(\d{5})$/;

const DATE = /\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{2,4}/g;
const IGNORED_WORDS = new Set(['სტუდენტი', 'skillwill', 'college', 'კოლეჯი']);

/** Keeps letters, spaces and hyphens; drops the stray punctuation OCR invents. */
export function cleanLine(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(DATE, ' ')
    .replace(/[‐-―−]/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}\s\-'().,/&+]/gu, ' ')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w) && !IGNORED_WORDS.has(w.toLowerCase()))
    .join(' ')
    // A hyphen ending a line is kept here: a wrapped title may continue the word.
    .replace(/^[\s\-'.,/]+|[\s'.,/]+$/g, '')
    .trim();
}

/** Joins a wrapped title; a trailing hyphen continues the word. */
export function joinLines(lines: string[]): string {
  return lines
    .map(cleanLine)
    .filter(Boolean)
    .reduce((all, line) => (all.endsWith('-') ? all + line : all ? `${all} ${line}` : line), '')
    .replace(/-+$/, '');
}

/** Removes OCR spacing inside one number group. Characters are never added or swapped. */
export function cleanCode(raw: string): string {
  return raw.replace(/\s+/g, '').replace(/^,+|,+$/g, '');
}

export type Consistency = 'match' | 'mismatch' | 'unknown';

/** One observed card: left = facility * 65536 + number. A reading check only. */
export function codeNumber(code: string): number | null {
  if (LEFT_SHAPE.test(code)) return Number(code);
  const right = RIGHT_SHAPE.exec(code);
  if (!right) return null;
  const low = Number(right[2]);
  return low > 65535 ? null : Number(right[1]) * 65536 + low;
}

export function consistency(left: string, right: string): Consistency {
  if (!LEFT_SHAPE.test(left) || !RIGHT_SHAPE.test(right)) return 'unknown';
  const a = codeNumber(left);
  const b = codeNumber(right);
  if (a === null || b === null) return 'mismatch';
  return a === b ? 'match' : 'mismatch';
}
