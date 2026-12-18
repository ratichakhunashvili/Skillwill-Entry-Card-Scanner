/** The station screen must show everything staff need without scrolling. */
import { expect, test, type Page } from '@playwright/test';
import { open, scanCard, show, capture, startCamera } from './helpers';

const fits = (page: Page) =>
  page.evaluate(() => {
    const fields = document.querySelector('.fields')!;
    const save = document.getElementById('saveButton')!.getBoundingClientRect();
    const cancel = document.getElementById('cancelButton')!.getBoundingClientRect();
    return {
      hiddenFieldPixels: Math.max(0, fields.scrollHeight - fields.clientHeight),
      saveVisible: save.top >= 0 && save.bottom <= innerHeight,
      cancelVisible: cancel.bottom <= innerHeight,
      sideways: document.documentElement.scrollWidth > innerWidth,
    };
  });

const allVisible = { hiddenFieldPixels: 0, saveVisible: true, cancelVisible: true, sideways: false };

for (const [width, height] of [[1366, 657], [1366, 768], [1920, 1080]] as const) {
  test(`review fits at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await startCamera(page);
    await scanCard(page, 'wrapped');
    await page.screenshot({ path: `test-results/layout-${width}x${height}.png` });
    expect(await fits(page)).toEqual(allVisible);
  });
}

test('both readings of an uncertain number still fit', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 's02', 'front');
  await capture(page);
  await show(page, 's02', 'back', { blur: 1 });
  await capture(page);
  await page.screenshot({ path: 'test-results/layout-uncertain.png' });
  expect(await fits(page)).toEqual(allVisible);
});

test('a phone screen stacks without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front');
  await capture(page);
  await page.screenshot({ path: 'test-results/layout-phone.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
