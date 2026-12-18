/**
 * Real capture and OCR over fictional cards. These numbers describe the drawn
 * fixtures only; accuracy on real cards needs the station test.
 */
import { expect, test } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import type { SceneOptions } from '../../src/sim/fixtures';
import { idle, open, scanCard, startCamera, values } from './helpers';

test.describe.configure({ mode: 'serial' });

const conditions: [string, SceneOptions][] = [
  ['clean', {}],
  ['tilted 1.5°', { tilt: 1.5 }],
  ['small and shifted', { scale: 0.96, dx: 0.008, dy: -0.006 }],
  ['camera mounted sideways', { mounted: 90 }],
  ['camera mounted the other way', { mounted: 270 }],
  ['tilted -2.5°', { tilt: -2.5 }],
  ['slightly soft', { blur: 1 }],
];

for (const [label, options] of conditions) {
  test(`reads the fixture cards: ${label}`, async ({ page }) => {
    test.setTimeout(300_000);
    await open(page);
    await startCamera(page);
    // Each click turns the view 90 degrees clockwise, which undoes the mount.
    for (let turns = options.mounted ?? 0; turns > 0; turns -= 90) await page.locator('#rotateButton').click();

    const cards = await page.evaluate(() => window.__sim.cards);
    const wanted = label === 'clean' ? cards : cards.slice(0, 8);
    const score = { name: 0, program: 0, left: 0, right: 0 };
    const misses: string[] = [];
    const times: number[] = [];
    let silent = 0;
    let flaggedCorrect = 0;

    for (const card of wanted) {
      await page.locator('#restartButton').click();
      await idle(page);
      const started = Date.now();
      await scanCard(page, card.id, options);
      times.push(Date.now() - started);
      const read = await values(page);
      const truth = { name: card.name.replace('\n', ' '), program: card.program.join(' '), left: card.left, right: card.right };
      for (const field of ['name', 'program', 'left', 'right'] as const) {
        const box = { name: 'Name', program: 'Program', left: 'Left', right: 'Right' }[field];
        const flagged = (await page.locator(`#field${box}`).getAttribute('class'))?.includes('flagged');
        if (read[field] === truth[field]) {
          score[field]++;
          if (flagged) flaggedCorrect++;
        } else {
          misses.push(`${card.id}.${field}: expected ${truth[field]} read ${read[field]}`);
          if (!flagged) silent++;
        }
      }
    }

    const n = wanted.length;
    const summary = { label, cards: n, ...score, unflaggedErrors: silent, markedThoughCorrect: flaggedCorrect, medianMs: times.sort((a, b) => a - b)[n >> 1], misses };
    mkdirSync('test-results', { recursive: true });
    writeFileSync(`test-results/accuracy-${label.replace(/\W+/g, '-')}.json`, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary));

    expect(score.name / n).toBeGreaterThanOrEqual(0.95);
    expect(score.program / n).toBeGreaterThanOrEqual(0.95);
    expect((score.left + score.right) / (2 * n)).toBeGreaterThanOrEqual(0.85);
  });
}
