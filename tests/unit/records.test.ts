import { describe, expect, it } from 'vitest';
import { applyBack, applyFront, canSave, edit, newDraft, nextStep } from '../../src/flow/draft';
import { Stats } from '../../src/flow/stats';
import { choose } from '../../src/ocr/back';
import { cleanCode, cleanLine, consistency, joinLines, LEFT_SHAPE, RIGHT_SHAPE } from '../../src/ocr/text';
import { buildPayload } from '../../src/save/payload';

const front = (name = 'საცდელი სახელი', program = 'საცდელი პროგრამა') => ({
  name: { value: name, uncertain: false },
  program: { value: program, uncertain: false },
});
const back = {
  left: { value: '0000458794', uncertain: false, alt: '' },
  right: { value: '007,00042', uncertain: true, alt: '007,00092' },
};

describe('text rules', () => {
  it('keeps the printed spelling, spaces and hyphens, and drops dates and labels', () => {
    expect(cleanLine('  ჯავახიშვილი-წერეთელი  ')).toBe('ჯავახიშვილი-წერეთელი');
    expect(cleanLine('სტუდენტი 01.10.2025 ბუღალტერია')).toBe('ბუღალტერია');
    expect(joinLines(['ინფორმაციული ტექნოლოგიის', 'მხარდაჭერა'])).toBe('ინფორმაციული ტექნოლოგიის მხარდაჭერა');
    expect(joinLines(['ვებ-', 'პროგრამირება'])).toBe('ვებ-პროგრამირება');
    expect(cleanCode(' 007 ,00042, ')).toBe('007,00042');
  });

  it('checks the two numbers against each other without changing them', () => {
    // 7 * 65536 + 42
    expect(consistency('0000458794', '007,00042')).toBe('match');
    expect(consistency('0000458795', '007,00042')).toBe('mismatch');
    expect(consistency('000045879', '007,00042')).toBe('unknown');
    expect(consistency('0000458794', '007,70000')).toBe('mismatch');
  });
});

describe('choosing between readings of a number', () => {
  const read = (...texts: string[]) => texts.map((text) => ({ text, confidence: 50 }));

  it('accepts an agreed, well-formed number', () => {
    expect(choose(read('0001234567', '0001234567', '0001234567', '0001234567', '0001234567', ''), LEFT_SHAPE))
      .toEqual({ value: '0001234567', uncertain: false, alt: '' });
  });

  it('shows an outvoted well-formed number as the other reading', () => {
    const got = choose(read('201,85096', '201,85096', '201,85096', '201,85096', '201,05096', '201,85096'), RIGHT_SHAPE);
    expect(got).toEqual({ value: '201,85096', uncertain: false, alt: '201,05096' });
    const split = choose(read('201,85096', '201,85096', '201,85096', '201,05096', '201,05096', ''), RIGHT_SHAPE);
    expect(split.uncertain).toBe(true);
    expect(split.alt).toBe('201,05096');
  });

  it('never pads or repairs a short number', () => {
    const got = choose(read('000045879', '000045879', '000045879', '000045879', '000045879'), LEFT_SHAPE);
    expect(got.value).toBe('000045879');
    expect(got.uncertain).toBe(true);
    expect(choose(read('', ''), LEFT_SHAPE)).toEqual({ value: '', uncertain: true, alt: '' });
  });
});

describe('the student draft', () => {
  it('walks front, back, review and needs both numbers to save', () => {
    const draft = newDraft(1);
    expect(nextStep(draft)).toBe('front');
    applyFront(draft, front(), draft.edits);
    expect(nextStep(draft)).toBe('back');
    applyBack(draft, back, draft.edits);
    expect(nextStep(draft)).toBe('review');
    expect(canSave(draft)).toBe(true);
    expect([...draft.flags]).toEqual(['right']);
    edit(draft, 'right', '  ');
    expect(canSave(draft)).toBe(false);
    edit(draft, 'right', '007,00042');
    edit(draft, 'left', '');
    expect(canSave(draft)).toBe(false);
  });

  it('never overwrites what staff typed after the capture', () => {
    const draft = newDraft(1);
    const atCapture = { ...draft.edits };
    edit(draft, 'name', 'ხელით ჩაწერილი');
    applyFront(draft, front(), atCapture);
    expect(draft.values.name).toBe('ხელით ჩაწერილი');
    expect(draft.values.program).toBe('საცდელი პროგრამა');
  });

  it('warns when the front changes after the back was read', () => {
    const draft = newDraft(1);
    applyFront(draft, front('პირველი'), draft.edits);
    applyBack(draft, back, draft.edits);
    applyFront(draft, front('მეორე'), draft.edits);
    expect(draft.pairingWarning).toBe(true);
    expect(draft.values.left).toBe('0000458794');
  });

  it('starts every student with nothing carried over', () => {
    expect(Object.values(newDraft(4).values).join('')).toBe('');
  });

  it('builds a payload of four tidy strings and nothing else', () => {
    const draft = newDraft(1);
    edit(draft, 'name', '  საცდელი   სახელი ');
    edit(draft, 'program', 'პროგრამა');
    edit(draft, 'left', ' 0000458794 ');
    edit(draft, 'right', '007,00042');
    expect(buildPayload(draft)).toEqual({
      name: 'საცდელი სახელი', program: 'პროგრამა', left: '0000458794', right: '007,00042',
    });
  });
});

describe('session statistics', () => {
  it('averages saved cards and compares raw readings with confirmed values', () => {
    const stats = new Stats();
    expect(stats.averageSeconds).toBeNull();
    const draft = newDraft(1);
    draft.startedAt = 1000;
    draft.retries = 2;
    applyFront(draft, front(), draft.edits);
    applyBack(draft, back, draft.edits);
    edit(draft, 'name', 'შესწორებული');
    stats.saved(draft, 7000);
    expect(stats.registered).toBe(1);
    expect(stats.averageSeconds).toBe(6);
    expect(stats.station).toMatchObject({
      cards: 1, retries: 2, name: { exact: 0, total: 1 }, program: { exact: 1, total: 1 }, code: { exact: 1, total: 1 },
    });
    // Only numbers are held.
    expect(JSON.stringify(stats)).not.toContain('საცდელი');
    stats.resetStation();
    expect(stats.station.cards).toBe(0);
    expect(stats.registered).toBe(1);
  });
});
