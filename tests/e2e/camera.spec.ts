/** Camera faults and hands-free capture, using the simulated inputs. */
import { expect, test } from '@playwright/test';
import { capture, idle, open, show, startCamera, values } from './helpers';

const tracks = (page: import('@playwright/test').Page) => page.evaluate(() => window.__sim.activeTracks());

test.beforeEach(async ({ page }) => {
  await open(page);
});

test('video only, one stream at a time, released on camera off', async ({ page }) => {
  await startCamera(page);
  await page.locator('#cameraSelect').selectOption('sim-web');
  await expect(page.locator('#cameraStatus')).toContainText('Sim Webcam (720p) · 1280×720');
  expect(await tracks(page)).toEqual(['sim-web']);
  expect(await page.evaluate(() => window.__sim.requests.every((r) => r.audio === false))).toBe(true);
  await page.locator('#cameraButton').click();
  expect(await tracks(page)).toEqual([]);
  await expect(page.locator('#captureButton')).toBeDisabled();
});

test('rapid switching leaves only the last camera open', async ({ page }) => {
  await startCamera(page);
  await page.evaluate(() => window.__sim.setDelay(400));
  for (const id of ['sim-web', 'sim-virtual', 'sim-web', 'sim-virtual']) {
    await page.locator('#cameraSelect').selectOption(id);
  }
  await expect(page.locator('#cameraStatus')).toContainText('Sim Virtual Camera');
  await page.waitForTimeout(900);
  expect(await tracks(page)).toEqual(['sim-virtual']);
});

test('unplugging stops capture and the camera can be picked again', async ({ page }) => {
  await startCamera(page);
  await page.evaluate(() => window.__sim.unplug('sim-pro'));
  await expect(page.locator('#cameraStatus')).toContainText('კამერა გაითიშა');
  await expect(page.locator('#captureButton')).toBeDisabled();
  expect(await tracks(page)).toEqual([]);
  await page.evaluate(() => window.__sim.plug('sim-pro'));
  await page.locator('#refreshButton').click();
  await page.locator('#cameraSelect').selectOption('sim-pro');
  await expect(page.locator('#captureButton')).toBeEnabled();
});

test('busy and denied cameras are explained, and manual entry still works', async ({ page }) => {
  await startCamera(page);
  await page.evaluate(() => window.__sim.setBusy('sim-web', true));
  await page.locator('#cameraSelect').selectOption('sim-web');
  await expect(page.locator('#cameraStatus')).toContainText('კამერა დაკავებულია');
  await page.locator('#cameraSelect').selectOption('sim-virtual');
  await expect(page.locator('#captureButton')).toBeEnabled();

  await page.evaluate(() => window.__sim.deny(true));
  await page.locator('#cameraSelect').selectOption('sim-pro');
  await expect(page.locator('#cameraStatus')).toContainText('წვდომა აკრძალულია');
  await page.locator('#manualButton').click();
  await expect(page.locator('#nameInput')).toBeFocused();
});

test('a rejected resolution is reported and the camera still runs', async ({ page }) => {
  await page.evaluate(() => window.__sim.rejectResolution(true));
  await startCamera(page);
  await expect(page.locator('#cameraStatus')).toContainText('გარჩევადობა ვერ ჩაირთო');
  await expect(page.locator('#captureButton')).toBeEnabled();
});

test('a frozen picture cannot be captured', async ({ page }) => {
  await startCamera(page);
  await expect(page.locator('#captureButton')).toBeEnabled();
  await page.evaluate(() => window.__sim.freeze(true));
  await expect(page.locator('#captureButton')).toBeDisabled({ timeout: 5000 });
  await page.evaluate(() => window.__sim.freeze(false));
  await expect(page.locator('#captureButton')).toBeEnabled();
});

test('hiding the page stops the camera', async ({ page }) => {
  await startCamera(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await tracks(page)).toEqual([]);
  await expect(page.locator('#cameraStatus')).toContainText('დაიმალა');
});

test('focus, exposure and optical zoom appear only where supported', async ({ page }) => {
  await startCamera(page);
  await page.locator('#calibrateButton').click();
  await expect(page.locator('#deviceControls label')).toHaveCount(4);
  await page.locator('#cameraSelect').selectOption('sim-web');
  await expect(page.locator('#cameraStatus')).toContainText('Sim Webcam');
  await page.locator('#calibrateButton').click();
  await page.locator('#calibrateButton').click();
  await expect(page.locator('#deviceControls label')).toHaveCount(0);
});

test('hands-free is on from the start', async ({ page }) => {
  await page.reload();
  await expect(page.locator('#autoToggle')).toBeChecked();
  await startCamera(page);
  await show(page, 'match', 'front');
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 30_000 });
  await idle(page);
  await show(page, 'match', 'back');
  await expect(page.locator('#stepReview')).toHaveClass(/current/, { timeout: 30_000 });
  expect((await values(page)).left).toBe('0000458794');
});

test('hands-free: captures a steady card once and waits for a change', async ({ page }) => {
  await startCamera(page);
  await page.locator('#autoToggle').check();
  await show(page, 'match', 'front');
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 15_000 });
  await idle(page);
  await show(page, 'match', 'back');
  await expect(page.locator('#stepReview')).toHaveClass(/current/, { timeout: 15_000 });
  await idle(page);

  // Retake while the same card lies still: nothing happens until it moves.
  await page.locator('#retakeBack').click();
  await page.waitForTimeout(2000);
  await expect(page.locator('#stepBack')).toHaveClass(/current/);
  await expect(page.locator('#statRetries')).toHaveText('0');
  await page.evaluate(() => window.__sim.clear());
  await page.waitForTimeout(700);
  await show(page, 'match', 'back');
  await expect(page.locator('#stepReview')).toHaveClass(/current/, { timeout: 15_000 });
  await expect(page.locator('#statRetries')).toHaveText('1');
});

test('hands-free holds back on wrong side, glare and blur', async ({ page }) => {
  await startCamera(page);
  await page.locator('#autoToggle').check();
  for (const [side, options, message] of [
    ['back', {}, 'მეორე მხარეა'],
    ['front', { glare: true }, 'ანარეკლია'],
    ['front', { blur: 7 }, 'ბუნდოვანია'],
  ] as const) {
    await show(page, 'match', side, options);
    await expect(page.locator('#quality')).toContainText(message);
    await page.waitForTimeout(1200);
    expect(await values(page)).toEqual({ name: '', program: '', left: '', right: '' });
  }
});

test('a saved camera setup survives a reload and can be reset', async ({ page }) => {
  await startCamera(page);
  await show(page, 'match', 'front');
  const box = () => page.locator('#guide').boundingBox();
  const before = (await box())!;
  await page.locator('#calibrateButton').click();
  await page.locator('#guide').focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.locator('#calDone').click();
  const moved = (await box())!;
  expect(moved.x).toBeGreaterThan(before.x + 10);

  await page.reload();
  await open(page);
  await startCamera(page);
  expect((await box())!.x).toBeCloseTo(moved.x, 0);

  await page.locator('#calibrateButton').click();
  await page.locator('#calReset').click();
  await page.locator('#calDone').click();
  expect((await box())!.x).toBeCloseTo(before.x, 0);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('manual capture still reads when the live check complains', async ({ page }) => {
  await startCamera(page);
  await show(page, 'match', 'front', { blur: 2.5 });
  await capture(page);
  await expect(page.locator('#captureButton')).toBeVisible();
});
