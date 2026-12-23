import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Windows checkouts may use CRLF line endings.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('security headers', () => {
  const json = JSON.parse(read('security-headers.json')) as Record<string, string>;
  const hosted = Object.fromEntries(
    [...read('public/_headers').split('\n\n')[0]!.matchAll(/^ {2}([A-Za-z-]+): (.+)$/gm)].map((m) => [m[1], m[2]]),
  );

  it('are the same in the hosting file and the preview server', () => {
    expect(hosted).toEqual(json);
  });

  it('are the same on Vercel', () => {
    const vercel = JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
    const all = vercel.headers.find((rule) => rule.source === '/(.*)')!;
    expect(Object.fromEntries(all.headers.map((h) => [h.key, h.value]))).toEqual(json);
  });

  it('keep the page on HTTPS, framed by nobody, and talking only to Google and itself', () => {
    expect(json['Strict-Transport-Security']).toMatch(/max-age=\d{7,}/);
    const csp = json['Content-Security-Policy']!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toMatch(/connect-src 'self' data: https:\/\/script\.googleapis\.com https:\/\/accounts\.google\.com\/gsi\/;/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(json['Referrer-Policy']).toBe('no-referrer');
    expect(json['Permissions-Policy']).toContain('microphone=()');
  });

  it('keep every .env file out of git', () => {
    expect(read('.gitignore').split('\n')).toContain('.env*');
  });
});
