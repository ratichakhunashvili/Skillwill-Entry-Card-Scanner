/** Conditions measured at the real station: dim picture, pale desk, card placed loosely. */
import { expect, test } from '@playwright/test';
import type { SceneOptions } from '../../src/sim/fixtures';
import { capture, idle, open, show, startCamera, values } from './helpers';

const LOOSE: SceneOptions = { light: 0.52, scale: 0.72, dx: 0.1, dy: 0.05, tilt: -4 };

test('hands-free reads a dim, loosely placed, tilted card on a pale desk', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await page.locator('#autoToggle').check();
  await show(page, 'match', 'front', LOOSE);
  await expect(page.locator('#stepBack')).toHaveClass(/current/, { timeout: 30_000 });
  await idle(page);
  await show(page, 'match', 'back', LOOSE);
  await expect(page.locator('#stepReview')).toHaveClass(/current/, { timeout: 30_000 });
  await idle(page);
  expect(await values(page)).toEqual({
    name: 'ნინო ბერიძე', program: 'ბუღალტრული აღრიცხვა', left: '0000458794', right: '007,00042',
  });
});

test('asks for more light without refusing a dim card', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front', LOOSE);
  await expect(page.locator('#quality')).toContainText('ძალიან ბნელია');
  await capture(page);
  await expect(page.locator('#stepBack')).toHaveClass(/current/);
});

test('reads a two-line name, on which everything below sits lower', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'hyphen', 'front', LOOSE);
  await capture(page);
  const read = await values(page);
  expect(read.name).toBe('მარიამ ჯავახიშვილი-წერეთელი');
  expect(read.program).toBe('Front-end პროგრამირება');
});

test('keeps a programme that is not on the list as read, and marks it', async ({ page }) => {
  await open(page);
  await startCamera(page);
  await show(page, 'twoline', 'front');
  await capture(page);
  expect((await values(page)).program).toBe('ლოჯისტიკა');
  await expect(page.locator('#fieldProgram')).toHaveClass(/flagged/);
});

test('a calibration saved earlier does not misplace the text on a found card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('skillwill-scanner.camera.v1', JSON.stringify({
    windows: {
      name: { x: 0.1, y: 0.6, w: 0.5, h: 0.08 },
      program: { x: 0.1, y: 0.7, w: 0.5, h: 0.08 },
      code: { x: 0.1, y: 0.5, w: 0.5, h: 0.08 },
    },
  })));
  await open(page);
  await startCamera(page);
  await show(page, 'match', 'front', LOOSE);
  await capture(page);
  await show(page, 'match', 'back', LOOSE);
  await capture(page);
  expect(await values(page)).toEqual({
    name: 'ნინო ბერიძე', program: 'ბუღალტრული აღრიცხვა', left: '0000458794', right: '007,00042',
  });
});

test('reads a card on a dark desk too', async ({ page }) => {
  await open(page);
  await startCamera(page);
  for (const side of ['front', 'back'] as const) {
    await show(page, 'match', side, { ...LOOSE, desk: '#2f2a2b' });
    await capture(page);
    await idle(page);
  }
  expect(await values(page)).toEqual({
    name: 'ნინო ბერიძე', program: 'ბუღალტრული აღრიცხვა', left: '0000458794', right: '007,00042',
  });
});

test('a saved camera that is gone still leaves a list to choose from', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('skillwill-scanner.camera.v1', JSON.stringify({
    deviceId: 'gone', deviceLabel: 'Gone Camera',
  })));
  await open(page);
  await page.locator('#cameraButton').click();
  await expect(page.locator('#cameraStatus')).toContainText('ვერ მოიძებნა');
  await page.locator('#cameraSelect').selectOption({ label: 'Sim Pro Camera (4K)' });
  await expect(page.locator('#cameraStatus')).toContainText('Sim Pro Camera');
});
