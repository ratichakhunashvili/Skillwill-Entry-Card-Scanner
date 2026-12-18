/** After a full synthetic run, no student data may be left behind or sent anywhere. */
import { expect, test } from '@playwright/test';
import { open, save, scanCard, startCamera } from './helpers';

const SECRETS = ['ნინო ბერიძე', 'ბუღალტრული აღრიცხვა', '0000458794', '007,00042'];

test('nothing about the student is stored, logged or sent', async ({ page, context }) => {
  const requests: { url: string; method: string; body: string }[] = [];
  const console_: string[] = [];
  context.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() ?? '' }));
  page.on('console', (m) => console_.push(`${m.type()} ${m.text()}`));
  page.on('pageerror', (e) => console_.push(`pageerror ${e.message}`));

  await open(page);
  await startCamera(page);
  await scanCard(page, 'match');
  await save(page);

  const stored = await page.evaluate(async () => ({
    local: Object.entries(localStorage),
    session: sessionStorage.length,
    databases: (await indexedDB.databases()).map((d) => d.name),
    caches: await caches.keys(),
    cookies: document.cookie,
    url: location.href,
  }));
  expect(stored.local.map(([key]) => key)).toEqual(['skillwill-scanner.camera.v1']);
  expect(stored.session).toBe(0);
  expect(stored.databases).toEqual([]);
  expect(stored.caches).toEqual([]);
  expect(stored.cookies).toBe('');

  const everything = JSON.stringify([stored, requests, console_, await context.cookies()]);
  for (const secret of SECRETS) {
    expect(everything).not.toContain(secret);
    expect(everything).not.toContain(encodeURIComponent(secret));
  }
  const elsewhere = requests.filter((r) => !/^(http:\/\/localhost:4174\/|blob:|data:)/.test(r.url));
  expect(elsewhere).toEqual([]);
  expect(requests.filter((r) => r.method !== 'GET')).toEqual([]);
  // Includes content-security-policy violations, which the browser reports here.
  expect(console_.filter((line) => /^(error|pageerror)/.test(line))).toEqual([]);
});
