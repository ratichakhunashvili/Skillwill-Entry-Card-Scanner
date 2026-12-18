/**
 * Programmes come from a short fixed list, so a reading is matched against it.
 * Only a clear match is filled in; anything else is left as read for staff.
 */
export interface ProgramMatch {
  name: string;
  /** Share of the name's letters that had to be corrected: 0 is an exact reading. */
  off: number;
}

/** The list file: one name per line, # starts a comment. */
export function parsePrograms(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim().normalize('NFC')).filter((l) => l && !l.startsWith('#'));
}

export async function loadPrograms(url: string): Promise<string[]> {
  try {
    const response = await fetch(url, { cache: 'no-cache' });
    return response.ok ? parsePrograms(await response.text()) : [];
  } catch {
    return [];
  }
}

const georgian = (text: string) => text.replace(/[^\u10D0-\u10FA]/g, '');
const latin = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

/** Edit distance from `want` to `got`; `anywhere` lets `got` carry extra text at either end. */
function distance(want: string, got: string, anywhere: boolean): number {
  let row: number[] = Array.from({ length: got.length + 1 }, (_, j) => (anywhere ? 0 : j));
  for (let i = 1; i <= want.length; i++) {
    const next = [i];
    for (let j = 1; j <= got.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (want[i - 1] === got[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return anywhere ? Math.min(...row) : row[got.length]!;
}

/** A name is filled in only if it is this close, and this far ahead of the next one. */
const MAX_OFF = 0.3;
const LEAD = 0.12;

/**
 * `read` is the Georgian reader's text and `readLatin` the English reader's,
 * needed for names written partly or wholly in Latin letters.
 */
export function matchProgram(read: string, readLatin: string, list: string[]): ProgramMatch | null {
  const scored = list.map((name) => {
    const ka = georgian(name);
    const en = latin(name);
    // Each reader makes nonsense of the other alphabet, so that part is skipped over.
    const off = ((ka ? distance(ka, georgian(read), Boolean(en)) : 0) + (en ? distance(en, latin(readLatin), Boolean(ka)) : 0))
      / Math.max(1, ka.length + en.length);
    return { name, off };
  }).sort((a, b) => a.off - b.off);
  const [best, next] = scored;
  if (!best || best.off > MAX_OFF || (next && next.off - best.off < LEAD)) return null;
  return best;
}

export const needsLatin = (list: string[]) => list.some((name) => latin(name));
