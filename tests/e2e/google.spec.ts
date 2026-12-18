/** The real Google adapter in a browser, with Google itself faked. */
import { expect, test, type Page } from '@playwright/test';
import { fillRecord, idle } from './helpers';

test.use({ baseURL: 'http://localhost:4175' });

const FAKE_GIS = `window.google = { accounts: { oauth2: { initTokenClient: (c) => ({
  requestAccessToken: () => setTimeout(() => c.callback({ access_token: 'fake-token', expires_in: 3600 }), 20) }) } } };`;

async function fake(page: Page, answer: (fn: string) => object) {
  const calls: { fn: string; parameters: unknown[]; auth: string; url: string }[] = [];
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('https://accounts.google.com/gsi/client', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_GIS }));
  await page.route('https://script.googleapis.com/**', async (route) => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const body = request.postDataJSON() as { function: string; parameters: unknown[] };
    calls.push({ fn: body.function, parameters: body.parameters, auth: request.headers()['authorization'] ?? '', url: request.url() });
    return route.fulfill({ headers, json: answer(body.function) });
  });
  await page.goto('/');
  return { calls, errors };
}

const result = (status: string) => ({ done: true, response: { result: { status } } });

test('sign in, check access, then save exactly four fields', async ({ page }) => {
  const { calls, errors } = await fake(page, (fn) => result(fn === 'checkAccess' ? 'ok' : 'saved'));
  await expect(page.locator('#modeBanner')).toBeHidden();
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0001');
  await page.locator('#saveButton').click();
  await expect(page.locator('#notice')).toContainText('ავტორიზაცია წარმატებულია');
  expect(calls.map((c) => c.fn)).toEqual(['checkAccess']);

  await page.locator('#saveButton').click();
  await idle(page);
  await expect(page.locator('#notice')).toContainText('შენახულია: საცდელი ერთი');
  expect(calls[1]).toEqual({
    fn: 'saveCard',
    parameters: [{ name: 'საცდელი ერთი', program: 'საცდელი პროგრამა', left: '0001', right: '000,0001' }],
    auth: 'Bearer fake-token',
    url: 'https://script.googleapis.com/v1/scripts/test-deployment:run',
  });
  expect(errors).toEqual([]);
});

test('an account that is not on the list cannot save', async ({ page }) => {
  const { calls } = await fake(page, () => result('unauthorized'));
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0001');
  await page.locator('#saveButton').click();
  await expect(page.locator('#notice')).toContainText('უფლება არ აქვს');
  await page.locator('#saveButton').click();
  await expect(page.locator('#notice')).toContainText('უფლება არ აქვს');
  expect(calls.every((c) => c.fn === 'checkAccess')).toBe(true);
});

test('a script error is not treated as saved', async ({ page }) => {
  const { calls } = await fake(page, (fn) =>
    fn === 'checkAccess' ? result('ok') : { done: true, error: { code: 3, message: 'ScriptError' } });
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0001');
  await page.locator('#saveButton').click();
  await expect(page.locator('#notice')).toContainText('ავტორიზაცია წარმატებულია');
  await page.locator('#saveButton').click();
  await idle(page);
  await expect(page.locator('#notice')).toContainText('პასუხი ვერ მივიღეთ');
  await expect(page.locator('#nameInput')).toHaveValue('საცდელი ერთი');
  await expect(page.locator('#statRegistered')).toHaveText('0');
  expect(calls).toHaveLength(2);
});

test('the sign-in button stays on screen in narrower windows', async ({ page }) => {
  await fake(page, () => result('ok'));
  for (const [width, height] of [[1920, 1080], [1366, 657], [1280, 600], [1024, 600], [920, 600], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const id of ['authButton', 'muteButton', 'stationButton']) {
      await expect(page.locator(`#${id}`), `${id} at ${width}px`).toBeInViewport({ ratio: 1 });
    }
  }
});

test('signed out, matching numbers wait for the button; signed in, they save themselves', async ({ page }) => {
  const { calls } = await fake(page, (fn) => result(fn === 'checkAccess' ? 'ok' : 'saved'));
  await fillRecord(page, 'საცდელი ერთი', 'საცდელი პროგრამა', '0000458794', '007,00042');
  await expect(page.locator('#notice')).toContainText('შედით Google-ით', { timeout: 5000 });
  expect(calls).toHaveLength(0);

  await page.locator('#saveButton').click();
  await expect(page.locator('#notice')).toContainText('ავტორიზაცია წარმატებულია');
  // Touching a number once signed in lets the record save by itself.
  await page.locator('#rightInput').fill('007,00042');
  await expect.poll(() => calls.map((c) => c.fn), { timeout: 5000 }).toEqual(['checkAccess', 'saveCard']);
  expect(calls[1]!.parameters).toEqual([{
    name: 'საცდელი ერთი', program: 'საცდელი პროგრამა', left: '0000458794', right: '007,00042',
  }]);
});
