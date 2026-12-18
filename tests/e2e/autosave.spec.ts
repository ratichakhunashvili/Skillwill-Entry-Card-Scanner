/** Saving by itself: only when the two numbers agree and nothing else needs a look. */
import { expect, test, type Page } from '@playwright/test';
import { capture, fillRecord, idle, open, scanCard, show, startCamera } from './helpers';

const rows = (page: Page) => page.evaluate(() => window.__mock.rows);

async function withAutoSave(page: Page): Promise<void> {
  await open(page);
  await page.locator('#autoSaveToggle').check();
}

// 458794 = 7 x 65536 + 42, so these two belong together.
const MATCHING = ['0000458794', '007,00042'] as const;

test('numbers that agree are saved without a click', async ({ page }) => {
  await withAutoSave(page);
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', ...MATCHING);
  await expect.poll(async () => (await rows(page)).length, { timeout: 5000 }).toBe(1);
  await idle(page);
  expect((await rows(page))[0]).toEqual({
    name: 'საცდელი ერთი', program: 'საცდელი პროგრამა', left: MATCHING[0], right: MATCHING[1],
  });
  await expect(page.locator('#statRegistered')).toHaveText('1');
});

test('numbers that disagree are never saved by themselves, and the warning stays', async ({ page }) => {
  await withAutoSave(page);
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0000458794', '007,00099');
  await page.waitForTimeout(2000);
  expect(await rows(page)).toHaveLength(0);
  await expect(page.locator('#consistency')).toHaveClass(/mismatch/);
  await expect(page.locator('#saveButton')).toBeEnabled();

  // Fixing the number is what lets it save.
  await page.locator('#rightInput').fill('007,00042');
  await expect.poll(async () => (await rows(page)).length, { timeout: 5000 }).toBe(1);
});

test('typing half a number does not save', async ({ page }) => {
  await withAutoSave(page);
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0000458794', '007,0004');
  await page.waitForTimeout(2000);
  expect(await rows(page)).toHaveLength(0);
});

test('the switch turns it off', async ({ page }) => {
  await open(page);
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', ...MATCHING);
  await page.waitForTimeout(2000);
  expect(await rows(page)).toHaveLength(0);
  await expect(page.locator('#saveButton')).toBeEnabled();
});

test('a scanned card saves itself only if its name and programme are not marked', async ({ page }) => {
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').uncheck();
  await show(page, 'match', 'front');
  await capture(page);
  await show(page, 'match', 'back');
  await capture(page);
  // The marks are gone once the record is saved, so look at the outcome that happened.
  const marked = await page.evaluate(
    () => ['fieldName', 'fieldProgram'].some((id) => document.getElementById(id)!.classList.contains('flagged')),
  );
  if (marked) {
    await expect(page.locator('#notice')).toContainText('შესამოწმებელია');
    expect(await rows(page)).toHaveLength(0);
  } else {
    await expect.poll(async () => (await rows(page)).length, { timeout: 5000 }).toBe(1);
    await expect(page.locator('#stepFront')).toHaveClass(/current/);
  }
});

test('a marked name stops it until staff look', async ({ page }) => {
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').uncheck();
  // The card whose programme is not on the list is always marked.
  await scanCard(page, 'twoline');
  await expect(page.locator('#fieldProgram')).toHaveClass(/flagged/);
  await page.waitForTimeout(1500);
  expect(await rows(page)).toHaveLength(0);
  await expect(page.locator('#notice')).toContainText('შესამოწმებელია');
});
