import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combine } from '../../src/ocr/back';
import { DOT_FONT, readDots } from '../../src/ocr/dots';
import { splitTouching } from '../../src/ocr/front';
import { checkLookalikes, shapeOf, type Shape } from '../../src/ocr/lookalikes';
import { matchProgram, parsePrograms } from '../../src/ocr/programs';
import { brighten, gray, type Gray } from '../../src/vision/image';
import { spread } from '../../src/vision/locate';

const LIST = parsePrograms(readFileSync('public/programs.txt', 'utf8'));

/** A strip with the numbers printed in dots, 19 px tall as on the station's frames. */
function strip(text: string, skip: number[] = []): Gray {
  const img = gray(520, 40, 200);
  [...text].forEach((character, i) => {
    if (skip.includes(i)) return;
    DOT_FONT[character]?.forEach((row, r) => [...row].forEach((on, c) => {
      if (on !== '1') return;
      const x = 120 + i * 17 + 3 + c * 3;
      const y = 10 + r * 3;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) img.data[(y + dy) * 520 + x + dx] = 40;
    }));
  });
  return img;
}

describe('dotted numbers', () => {
  it('reads both numbers with their zeros and comma', () => {
    const read = readDots(strip('0006621161 101,02025'))!;
    expect(read.left).toEqual({ value: '0006621161', sure: true });
    expect(read.right).toEqual({ value: '101,02025', sure: true });
  });

  it('reads every digit', () => {
    expect(readDots(strip('1234567890 012,34567'))!.left.value).toBe('1234567890');
  });

  it('never fills in a digit that is not there, and says so', () => {
    const read = readDots(strip('0006621161 101,02025', [5]))!;
    expect(read.left).toEqual({ value: '000661161', sure: false });
    expect(read.right.value).toBe('101,02025');
  });

  it('finds nothing in a blank strip', () => {
    expect(readDots(gray(520, 40, 200))).toBeNull();
  });
});

const field = (value: string, alt = '') => ({ value, uncertain: false, alt });

describe('number check', () => {
  const dots = (left: string, right: string) => ({ left: { value: left, sure: false }, right: { value: right, sure: false } });

  it('chooses the pair of readings that names one card, and marks it', () => {
    const out = combine(dots('0000458704', '007,00042'), { left: field('0000458794'), right: field('007,00042') });
    expect(out.left).toMatchObject({ value: '0000458794', uncertain: true, alt: '0000458704' });
    expect(out.right.value).toBe('007,00042');
  });

  it('keeps what was read when no pair agrees, without working digits out', () => {
    const out = combine(dots('0000123456', '007,00042'), { left: field('0000123457'), right: field('007,00042') });
    expect(out.left).toMatchObject({ value: '0000123456', uncertain: true, alt: '0000123457' });
    expect(out.right.value).toBe('007,00042');
  });
});

describe('programme list', () => {
  it('has the college programmes', () => {
    expect(LIST).toHaveLength(11);
  });

  it('accepts every name read exactly', () => {
    for (const name of LIST) expect(matchProgram(name, name, LIST)).toEqual({ name, off: 0 });
  });

  it('restores a worn letter and reports the correction', () => {
    const match = matchProgram('უღალტრული აღრიცხვა', '', LIST)!;
    expect(match.name).toBe('ბუღალტრული აღრიცხვა');
    expect(match.off).toBeGreaterThan(0);
  });

  it('reads Latin parts with the other reader', () => {
    expect(matchProgram('ოო პროექტების მართვა', 'IT 3mmbymdob', LIST)!.name).toBe('IT პროექტების მართვა');
    expect(matchProgram('ოოჯლლ', 'MedSkill', LIST)!.name).toBe('MedSkill');
  });

  it('fills nothing for a programme that is not listed or is half read', () => {
    expect(matchProgram('ლოჯისტიკა', 'mmm', LIST)).toBeNull();
    expect(matchProgram('პროგრამული უზრუნველყოფის', '', LIST)).toBeNull();
  });
});

/** A crude letter: a block as wide as asked. */
function blocks(widths: number[]): Gray {
  const img = gray(10 + widths.reduce((s, w) => s + w + 6, 0), 30, 255);
  let x = 5;
  for (const w of widths) {
    for (let y = 5; y < 25; y++) for (let k = 0; k < w; k++) if (y < 10 || k < 4) img.data[y * img.width + x + k] = 0;
    x += w + 6;
  }
  return img;
}

describe('look-alike letters', () => {
  const shape = (width: number): Shape => shapeOf(blocks([width]))!;
  const shapes = async (letter: string) => [shape(letter === 'ე' || letter === 'კ' ? 8 : 16)];

  it('changes a letter whose shape belongs to its twin, and reports doubt', async () => {
    expect(await checkLookalikes(blocks([8, 8]), 'ეუ', shapes)).toEqual({ text: 'ეე', doubt: true });
  });

  it('keeps a letter whose shape agrees', async () => {
    expect(await checkLookalikes(blocks([8, 16]), 'ეუ', shapes)).toEqual({ text: 'ეუ', doubt: false });
  });

  it('always doubts the letters that are rarely right, and leaves text it cannot cut up', async () => {
    expect((await checkLookalikes(blocks([16]), 'პ', shapes)).doubt).toBe(true);
    expect(await checkLookalikes(blocks([8]), 'ეუ', shapes)).toEqual({ text: 'ეუ', doubt: false });
  });
});

describe('dim pictures and touching lines', () => {
  it('raises dim paper and leaves a bright picture alone', () => {
    const img = (level: number) => ({ data: new Uint8ClampedArray([level, level, level, 255]), width: 1, height: 1 });
    expect(brighten(img(125)).data[0]).toBe(215);
    const bright = img(230);
    expect(brighten(bright)).toBe(bright);
  });

  it('cuts two touching lines at the emptiest row between them', () => {
    const rows = [0, 9, 9, 9, 9, 1, 9, 9, 9, 9, 0];
    expect(splitTouching([{ start: 1, end: 10 }], rows, 6)).toEqual([{ start: 1, end: 5 }, { start: 5, end: 10 }]);
    expect(splitTouching([{ start: 1, end: 6 }], rows, 6)).toEqual([{ start: 1, end: 6 }]);
  });
});

describe('local paper level', () => {
  it('finds the brightest and darkest value within reach, edges included', () => {
    const img = gray(23, 17, 0);
    img.data.forEach((_, i) => { img.data[i] = (i * 73 + 11) % 256; });
    for (const radius of [1, 3, 9]) {
      for (const brightest of [true, false]) {
        const out = spread(img, radius, brightest);
        for (let y = 0; y < 17; y++) for (let x = 0; x < 23; x++) {
          const seen: number[] = [];
          for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
            if (x + dx >= 0 && x + dx < 23 && y + dy >= 0 && y + dy < 17) seen.push(img.data[(y + dy) * 23 + x + dx]!);
          }
          expect(out.data[y * 23 + x]).toBe(brightest ? Math.max(...seen) : Math.min(...seen));
        }
      }
    }
  });
});
