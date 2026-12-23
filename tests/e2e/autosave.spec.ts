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

/** Waits long enough for a steady card to be noticed by the live checks. */
const settle = (page: Page) => page.waitForTimeout(1500);

test('a new front shown before the back starts a new record, so two students are never mixed', async ({ page }) => {
  test.slow();
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').check();
  await show(page, 'match', 'front');
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 90_000 });
  await idle(page);

  // The first student leaves without their back being read; the next one puts down a front.
  await page.evaluate(() => window.__sim.clear());
  await settle(page);
  await show(page, 's01', 'front');
  await expect(page.locator('#nameInput')).toHaveValue('ანა გელაშვილი', { timeout: 90_000 });
  await expect(page.locator('#stepBack')).toHaveClass(/current/);
  await idle(page);

  await show(page, 's01', 'back');
  await expect.poll(async () => (await rows(page)).length, { timeout: 90_000 }).toBe(1);
  expect((await rows(page))[0]).toMatchObject({ name: 'ანა გელაშვილი', left: '0000817303', right: '012,30871' });
});

test('a second card laid straight on top of the first starts a new record', async ({ page }) => {
  test.slow();
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').check();
  await show(page, 'match', 'front');
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 90_000 });
  await idle(page);
  await settle(page);

  // No empty desk in between.
  await show(page, 's01', 'front');
  await expect(page.locator('#nameInput')).toHaveValue('ანა გელაშვილი', { timeout: 90_000 });
});

test('the same front moved a little before it is turned over saves one record, the right one', async ({ page }) => {
  test.slow();
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').check();
  await show(page, 'match', 'front');
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 90_000 });
  await idle(page);
  await show(page, 'match', 'front', { dx: 0.05, dy: 0.02 });
  await settle(page);
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 90_000 });
  await idle(page);
  await show(page, 'match', 'back');
  await expect.poll(async () => (await rows(page)).length, { timeout: 90_000 }).toBe(1);
  expect((await rows(page))[0]).toMatchObject({ name: 'ნინო ბერიძე', left: MATCHING[0], right: MATCHING[1] });
});

test('a card moved while staff correct the name keeps what they typed', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front');
  await capture(page);
  await page.locator('#nameInput').fill('შესწორებული სახელი');
  await page.evaluate(() => window.__sim.clear());
  await settle(page);
  await show(page, 'match', 'front', { dx: 0.05 });
  await page.waitForTimeout(3000);
  await expect(page.locator('#nameInput')).toHaveValue('შესწორებული სახელი');
});

test('another student\'s front clears a name typed for the one before', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front');
  await capture(page);
  await page.locator('#nameInput').fill('შესწორებული სახელი');
  await show(page, 's01', 'front');
  await expect(page.locator('#nameInput')).toHaveValue('', { timeout: 30_000 });
  await expect(page.locator('#stepFront')).toHaveClass(/current/);
});

test('a new front swapped in while the first is still being read is not missed', async ({ page }) => {
  await withAutoSave(page);
  await startCamera(page);
  await page.locator('#autoToggle').uncheck();
  await show(page, 'match', 'front');
  await page.locator('#captureButton').click();
  await page.evaluate(() => window.__sim.clear());
  await page.waitForTimeout(1500);
  await show(page, 's01', 'front');
  await page.waitForTimeout(1500);
  await idle(page);
  // Whatever was read from the first card must not be left waiting for the second card's back.
  await expect(page.locator('#stepFront')).toHaveClass(/current/);
  await expect(page.locator('#nameInput')).toHaveValue('');
});

test('a name still being typed is not saved', async ({ page }) => {
  await withAutoSave(page);
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', ...MATCHING);
  await page.locator('#nameInput').fill('ნი');
  await page.waitForTimeout(2000);
  expect(await rows(page)).toHaveLength(0);
});
