/** Wrongly placed cards must never put text into the record. */
import { expect, test } from '@playwright/test';
import { capture, idle, open, show, startCamera, values } from './helpers';

test('an upside-down card is refused and fills nothing', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front', { mounted: 180 });
  await expect(page.locator('#quality')).toHaveText('ბარათი თავდაყირაა. შემოატრიალეთ.');
  await capture(page);
  await expect(page.locator('#notice')).toContainText('თავდაყირაა');
  await expect(page.locator('#stepFront')).toHaveClass(/current/);
  expect(await values(page)).toEqual({ name: '', program: '', left: '', right: '' });

  await show(page, 'match', 'front');
  await capture(page);
  await expect(page.locator('#stepBack')).toHaveClass(/current/);

  await show(page, 'match', 'back', { mounted: 180 });
  await capture(page);
  await expect(page.locator('#notice')).toContainText('თავდაყირაა');
  expect((await values(page)).left).toBe('');
  expect((await values(page)).right).toBe('');
});

test('glare over the text never produces an unmarked wrong value', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  await startCamera(page);
  const cards = (await page.evaluate(() => window.__sim.cards)).slice(0, 6);
  for (const card of cards) {
    await page.locator('#restartButton').click();
    for (const side of ['front', 'back'] as const) {
      // Capture each side even when the previous one could not be read.
      if (side === 'back') await page.locator('#retakeBack').click();
      await show(page, card.id, side, { glare: true });
      await expect(page.locator('#quality')).toContainText('ანარეკლია');
      await capture(page);
      await idle(page);
    }
    const read = await values(page);
    const truth = { name: card.name.replace('\n', ' '), program: card.program.join(' '), left: card.left, right: card.right };
    for (const field of ['name', 'program', 'left', 'right'] as const) {
      if (!read[field] || read[field] === truth[field]) continue;
      const box = { name: 'Name', program: 'Program', left: 'Left', right: 'Right' }[field];
      await expect(page.locator(`#field${box}`), `${card.id}.${field} read ${read[field]}`).toHaveClass(/flagged/);
    }
  }
});
