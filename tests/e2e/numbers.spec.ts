/** Leading zeros and commas must survive different print positions and styles. */
import { expect, test } from '@playwright/test';
import type { SceneOptions } from '../../src/sim/fixtures';
import { capture, idle, open, show, startCamera, values } from './helpers';

const prints: [string, SceneOptions][] = [
  ['printed further left', { print: { startAt: 180 } }],
  ['printed near the left edge', { print: { startAt: 70 } }],
  ['card shifted left in the frame', { dx: -0.035 }],
  ['small comma', { print: { smallComma: true } }],
  ['dark and tilted', { light: 0.52, tilt: -4 }],
  ['faint thin dots', { print: { dot: 0.4 } }],
  ['card small in the frame, desk around it', { scale: 0.95, dx: 0.01, dy: -0.006 }],
  ['card low in the frame', { dy: 0.015 }],
];

for (const [label, options] of prints) {
  test(`keeps zeros and commas: ${label}`, async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await startCamera(page);
    const cards = await page.evaluate(() => window.__sim.cards);
    for (const id of ['match', 'wrapped', 's05', 's13']) {
      const card = cards.find((c) => c.id === id)!;
      await page.locator('#restartButton').click();
      await idle(page);
      await page.locator('#retakeBack').click();
      await show(page, id, 'back', options);
      await capture(page);
      const read = await values(page);
      expect.soft({ id, left: read.left, right: read.right }).toEqual({ id, left: card.left, right: card.right });
    }
  });
}

test('hands-free does not mistake a real card corner for clipped text', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await page.locator('#retakeBack').click();
  await show(page, 'match', 'back');
  await expect(page.locator('#quality')).toHaveText('მზადაა გადასაღებად.');
});
