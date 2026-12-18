/** Drives the station through simulated cameras. All names and numbers are fictional. */
import { expect, type Page } from '@playwright/test';
import type { SceneOptions } from '../../src/sim/fixtures';

export interface Sim {
  cards: { id: string; name: string; program: string[]; left: string; right: string }[];
  requests: MediaStreamConstraints[];
  applied: unknown[];
  show(card: string, side: 'front' | 'back', options?: SceneOptions): void;
  clear(): void;
  unplug(id: string): void;
  plug(id: string): void;
  setBusy(id: string, value: boolean): void;
  deny(value: boolean): void;
  setDelay(ms: number): void;
  rejectResolution(value: boolean): void;
  freeze(value: boolean): void;
  activeTracks(): string[];
}

export interface Mock {
  rows: { name: string; program: string; left: string; right: string }[];
  sent: { payload: Record<string, string>; reviewed: boolean }[];
  faults: string[];
  delayMs: number;
}

declare global {
  interface Window { __sim: Sim; __mock: Mock }
}

export async function open(page: Page): Promise<void> {
  await page.goto('/?sim=1');
  await expect(page.locator('#ocrStatus')).toHaveText('ამომცნობი მზადაა', { timeout: 45_000 });
  await page.locator('#autoToggle').uncheck();
  await page.locator('#autoSaveToggle').uncheck();
}

export async function startCamera(page: Page): Promise<void> {
  await page.locator('#cameraButton').click();
  await expect(page.locator('#cameraStatus')).toContainText('Sim Pro Camera');
}

export async function show(page: Page, card: string, side: 'front' | 'back', options: SceneOptions = {}): Promise<void> {
  await page.evaluate(([c, s, o]) => window.__sim.show(c as string, s as 'front' | 'back', o as SceneOptions), [card, side, options]);
  // Let a frame with the new scene reach the preview.
  await page.waitForTimeout(350);
}

export const idle = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-busy', '', { timeout: 30_000 });

export async function capture(page: Page): Promise<void> {
  await expect(page.locator('#captureButton')).toBeEnabled();
  await page.locator('#captureButton').click();
  await idle(page);
}

export async function scanCard(page: Page, card: string, options: SceneOptions = {}): Promise<void> {
  await show(page, card, 'front', options);
  await capture(page);
  await expect(page.locator('#stepBack')).toHaveClass(/current/);
  await show(page, card, 'back', options);
  await capture(page);
  await expect(page.locator('#stepReview')).toHaveClass(/current/);
}

export const values = (page: Page) =>
  page.evaluate(() => {
    const v = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    return { name: v('nameInput'), program: v('programInput'), left: v('leftInput'), right: v('rightInput') };
  });

/** Types a whole record. The right number defaults to one that goes with the left. */
export async function fillRecord(
  page: Page, name: string, program: string, left: string, right = `000,${left}`,
): Promise<void> {
  await page.locator('#manualButton').click();
  await page.locator('#nameInput').fill(name);
  await page.locator('#programInput').fill(program);
  await page.locator('#leftInput').fill(left);
  await page.locator('#rightInput').fill(right);
}

export async function save(page: Page): Promise<void> {
  await expect(page.locator('#saveButton')).toBeEnabled();
  await page.locator('#saveButton').click();
  await idle(page);
}
