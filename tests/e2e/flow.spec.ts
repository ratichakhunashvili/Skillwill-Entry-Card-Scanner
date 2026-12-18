/** Review, keyboard, retakes, saving and continuous scanning. All data is fictional. */
import { expect, test, type Page } from '@playwright/test';
import { capture, fillRecord, idle, open, save, scanCard, show, startCamera, values } from './helpers';

const rows = (page: Page) => page.evaluate(() => window.__mock.rows);
const sent = (page: Page) => page.evaluate(() => window.__mock.sent);
const empty = { name: '', program: '', left: '', right: '' };

async function ready(page: Page): Promise<void> {
  await open(page);
  await startCamera(page);
}

test('scan, save both numbers and move to the next card', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await expect(page.locator('#saveButton')).toBeEnabled();
  await expect(page.locator('#consistency')).toHaveClass(/match/);
  expect(await sent(page)).toHaveLength(0);

  await expect(page.locator('#sumLeft')).toHaveText('0000458794');
  await expect(page.locator('#sumRight')).toHaveText('007,00042');
  await save(page);
  expect(await rows(page)).toEqual([
    { name: 'ნინო ბერიძე', program: 'ბუღალტრული აღრიცხვა', left: '0000458794', right: '007,00042' },
  ]);
  await expect(page.locator('#statRegistered')).toHaveText('1');
  await expect(page.locator('#statAverage')).not.toHaveText('—');
  await expect(page.locator('#notice')).toContainText('საცდელად შენახულია');
  await expect(page.locator('#stepFront')).toHaveClass(/current/);
  expect(await values(page)).toEqual(empty);
  await expect(page.locator('#sumName')).toHaveText('—');
  await expect(page.locator('#captureButton')).toBeEnabled();

  // Numbers that do not belong together are warned about. This card also shares its right
  // number with the saved one, and either number is enough for a conflict.
  await scanCard(page, 'wrapped');
  await expect(page.locator('#consistency')).toHaveClass(/mismatch/);
  await save(page);
  await expect(page.locator('#notice')).toContainText('სხვა მონაცემებზეა');
  expect(await rows(page)).toHaveLength(1);
});

test('saving needs both numbers', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await page.locator('#rightInput').fill('');
  await expect(page.locator('#saveButton')).toBeDisabled();
  await page.locator('#rightInput').fill('007,00042');
  await page.locator('#leftInput').fill('');
  await expect(page.locator('#saveButton')).toBeDisabled();
  await page.locator('#leftInput').fill('0000458794');
  await expect(page.locator('#saveButton')).toBeEnabled();
});

test('dotted codes and leading zeros stay exactly as text', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'wrapped');
  await save(page);
  expect((await rows(page))[0]).toMatchObject({ left: '0000123456', right: '007,00042' });
});

test('a manual record works with no camera, including letters', async ({ page }) => {
  await open(page);
  await fillRecord(page, 'საცდელი სტუდენტი', 'საცდელი პროგრამა', 'AB-00917x', 'CD,00918y');
  await save(page);
  expect(await rows(page)).toEqual([
    { name: 'საცდელი სტუდენტი', program: 'საცდელი პროგრამა', left: 'AB-00917x', right: 'CD,00918y' },
  ]);
});

test('a short number is never padded or guessed', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'missing');
  expect((await values(page)).left).toBe('000045879');
  await expect(page.locator('#fieldLeft')).toHaveClass(/flagged/);
});

test('retaking one side keeps the other and staff edits', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await page.locator('#programInput').fill('ხელით შესწორებული');

  await page.locator('#retakeBack').click();
  await show(page, 'wrapped', 'back');
  await capture(page);
  expect((await values(page)).program).toBe('ხელით შესწორებული');
  expect((await values(page)).left).toBe('0000123456');
  await expect(page.locator('#pairing')).toBeHidden();

  await page.locator('#retakeFront').click();
  await show(page, 'hyphen', 'front');
  await capture(page);
  expect((await values(page)).left).toBe('0000123456');
  await expect(page.locator('#pairing')).toBeVisible();
  await expect(page.locator('#statRetries')).toHaveText('2');
});

test('restart and cancel leave nothing of the previous student', async ({ page }) => {
  await ready(page);
  for (const button of ['#restartButton', '#cancelButton']) {
    await scanCard(page, 'match');
    await page.locator(button).click();
    expect(await values(page)).toEqual(empty);
    await expect(page.locator('#sumName')).toHaveText('—');
    await expect(page.locator('.alt:visible')).toHaveCount(0);
  }
  await expect(page.locator('#instruction')).toContainText('ჩანაწერი გაუქმდა');
});

test('a reading that finishes after restart is thrown away', async ({ page }) => {
  await ready(page);
  await show(page, 'match', 'front');
  await page.locator('#captureButton').click();
  await page.locator('#restartButton').click();
  await page.waitForTimeout(4000);
  expect(await values(page)).toEqual(empty);
  await expect(page.locator('#stepFront')).toHaveClass(/current/);
});

test('Space captures once from the preview; a held key does not repeat', async ({ page }) => {
  await ready(page);
  await show(page, 'match', 'front');
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await idle(page);
  await expect(page.locator('#stepBack')).toHaveClass(/current/);
  await expect(page.locator('#statRetries')).toHaveText('0');
});

test('saving needs the focused save button and happens once', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');

  await page.locator('#nameInput').press('Enter');
  await page.locator('#stage').press('Enter');
  await page.locator('#saveButton').focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(500);
  expect(await sent(page)).toHaveLength(0);

  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await idle(page);
  expect(await sent(page)).toHaveLength(1);
});

test('a double click saves once', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await page.locator('#saveButton').dblclick();
  await page.waitForTimeout(800);
  expect(await sent(page)).toHaveLength(1);
});

test('a lost response keeps the text, and the retry adds no second row', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await page.evaluate(() => window.__mock.faults.push('lost_response'));
  await save(page);
  await expect(page.locator('#notice')).toContainText('პასუხი ვერ მივიღეთ');
  await expect(page.locator('#saveButton')).toHaveText('ხელახლა ცდა');
  expect((await values(page)).name).toBe('ნინო ბერიძე');

  await save(page);
  expect(await rows(page)).toHaveLength(1);
  expect(await values(page)).toEqual(empty);
  await expect(page.locator('#notice')).toContainText('დადასტურდა');
  await expect(page.locator('#statRegistered')).toHaveText('0');
});

test('a timeout before writing is saved by the retry', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__mock.faults.push('timeout_before_write', 'auth_required'));
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0001');
  await save(page);
  expect(await rows(page)).toHaveLength(0);
  await save(page);
  await expect(page.locator('#notice')).toContainText('ავტორიზაცია');
  expect((await values(page)).name).toBe('საცდელი ერთი');
  await save(page);
  expect(await rows(page)).toHaveLength(1);
  await expect(page.locator('#statRegistered')).toHaveText('1');
});

test('duplicates and conflicts', async ({ page }) => {
  await open(page);
  const record = async (name: string, code: string) => {
    await page.locator('#restartButton').click();
    await fillRecord(page, name, 'საცდელი პროგრამა', code);
    await save(page);
  };
  await record('საცდელი ერთი', '0001');
  await record('საცდელი ერთი', '0001');
  await expect(page.locator('#notice')).toContainText('უკვე შენახულია');
  await record('საცდელი ორი', '0001');
  await expect(page.locator('#notice')).toContainText('სხვა მონაცემებზეა');
  expect((await values(page)).name).toBe('საცდელი ორი');
  await record('საცდელი ერთი', '0002');
  await expect(page.locator('#saveButton')).toHaveText('შემოწმებულია, შენახვა');
  expect(await rows(page)).toHaveLength(1);
  await save(page);
  expect(await rows(page)).toHaveLength(2);

  const calls = await sent(page);
  expect(calls[calls.length - 1]!.reviewed).toBe(true);
  for (const call of calls) expect(Object.keys(call.payload)).toEqual(['name', 'program', 'left', 'right']);
  await expect(page.locator('#statRegistered')).toHaveText('2');
  await expect(page.locator('#statDuplicates')).toHaveText('2');
});

test('a late save answer never touches the next student', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.__mock.delayMs = 1500; });
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0001');
  await page.locator('#saveButton').click();
  await page.locator('#restartButton').click();
  await fillRecord(page, 'საცდელი ორი', 'სხვა პროგრამა', '0002');
  await expect(page.locator('#notice')).toContainText('საცდელი ერთი', { timeout: 5000 });
  expect((await values(page)).name).toBe('საცდელი ორი');
  await expect(page.locator('#sumLeft')).toHaveText('0002');

  // A late failure is reported by name and leaves the new record alone too.
  await page.evaluate(() => window.__mock.faults.push('timeout_before_write'));
  await page.locator('#saveButton').click();
  await page.locator('#restartButton').click();
  await fillRecord(page, 'საცდელი სამი', 'სხვა პროგრამა', '0003');
  await expect(page.locator('#notice')).toContainText('წინა ჩანაწერი არ შენახულა: საცდელი ორი', { timeout: 5000 });
  expect((await values(page)).name).toBe('საცდელი სამი');
  await expect(page.locator('#saveButton')).toHaveText('შენახვა');
});

test('sound can be muted', async ({ page }) => {
  await open(page);
  await page.locator('#muteButton').click();
  await expect(page.locator('#muteButton')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#muteButton')).toHaveText('ხმის ჩართვა');
});

test('station test keeps only totals', async ({ page }) => {
  await ready(page);
  await scanCard(page, 'match');
  await page.locator('#nameInput').fill('შესწორებული სახელი');
  await save(page);
  await page.locator('#stationButton').click();
  const text = await page.locator('#stationText').innerText();
  expect(text).toContain('სახელი ზუსტად: 0/1');
  expect(text).toContain('პროგრამა ზუსტად: 1/1');
  expect(text).toContain('კოდი ზუსტად: 1/1');
  expect(text).not.toContain('ნინო');
});
