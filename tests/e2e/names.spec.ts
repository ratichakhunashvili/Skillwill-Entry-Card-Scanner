/** Names that do not sit neatly in the middle of the name window. */
import { expect, test } from '@playwright/test';
import type { SceneOptions } from '../../src/sim/fixtures';
import { capture, idle, open, show, startCamera, values } from './helpers';

const placements: [string, SceneOptions][] = [
  ['centred', {}],
  ['card a little low in the frame', { dy: 0.03 }],
  ['card a little high in the frame', { dy: -0.03 }],
];

for (const [label, options] of placements) {
  test(`keeps the surname: ${label}`, async ({ page }) => {
    await open(page);
    await startCamera(page);
    for (const [card, name] of [['twoline', 'ალექსანდრა მაღრაძე-ბერიძე'], ['match', 'ნინო ბერიძე']] as const) {
      await page.locator('#restartButton').click();
      await idle(page);
      await show(page, card, 'front', options);
      await capture(page);
      expect((await values(page)).name).toBe(name);
    }
  });
}
