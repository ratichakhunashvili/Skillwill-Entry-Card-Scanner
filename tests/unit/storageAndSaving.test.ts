import { describe, expect, it, vi } from 'vitest';
import { GoogleAdapter, type GoogleOptions } from '../../src/save/google';
import { MockAdapter } from '../../src/save/mock';
import { defaultConfig, loadConfig, resetConfig, saveConfig, sanitize, STORAGE_KEY } from '../../src/store/calibration';

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const record = { name: 'საცდელი', program: 'პროგრამა', left: '0000000001', right: '000,00001' };

describe('the one thing written to disk', () => {
  it('writes only the listed camera fields, however much it is given', () => {
    const storage = memory();
    const dirty = {
      ...defaultConfig(),
      name: record.name,
      token: 'secret',
      photo: 'data:image/png;base64,AAAA',
      guides: { front: { x: 0, y: 0, w: 1, h: 1, note: record.name }, back: null },
      controls: { focusDistance: 4, student: record.name },
      calibratedFor: { deviceId: 'a', width: 1920, height: 1080, rotation: 0, code: record.left },
    };
    saveConfig(storage, dirty as never);
    expect([...storage.map.keys()]).toEqual([STORAGE_KEY]);
    const written = JSON.parse(storage.map.get(STORAGE_KEY)!);
    expect(Object.keys(written).sort()).toEqual([
      'calibratedFor', 'controls', 'deviceId', 'deviceLabel', 'guides', 'resolution', 'rotation', 'sharpnessMin',
      'windows', 'zoom',
    ]);
    expect(Object.keys(written.guides.front)).toEqual(['x', 'y', 'w', 'h']);
    expect(Object.keys(written.controls)).toEqual(['focusDistance']);
    expect(Object.keys(written.calibratedFor)).toEqual(['deviceId', 'width', 'height', 'rotation']);
    expect(storage.map.get(STORAGE_KEY)).not.toMatch(/საცდელი|secret|base64|0001/);
  });

  it('moves the earlier narrow number box to the wide one and keeps a box staff placed', () => {
    const old = { x: 0.27, y: 0.87, w: 0.72, h: 0.12 };
    expect(sanitize({ windows: { code: old } }).windows.code).toEqual(defaultConfig().windows.code);
    const placed = { x: 0.2, y: 0.85, w: 0.75, h: 0.12 };
    expect(sanitize({ windows: { code: placed } }).windows.code).toEqual(placed);
  });

  it('survives bad or blocked storage and can be reset', () => {
    expect(loadConfig({ getItem: () => '{oops' })).toEqual(defaultConfig());
    expect(sanitize({ zoom: 99, rotation: 45, resolution: '8k' })).toMatchObject({ zoom: 4, rotation: 0, resolution: '1080p' });
    expect(() => saveConfig({ setItem: () => { throw new Error('blocked'); } }, defaultConfig())).not.toThrow();
    const storage = memory();
    saveConfig(storage, defaultConfig());
    resetConfig(storage);
    expect(storage.map.size).toBe(0);
  });
});

describe('mock sheet', () => {
  const adapter = () => Object.assign(new MockAdapter(), { delayMs: 0 });

  it('follows the duplicate and conflict rules', async () => {
    const mock = adapter();
    expect(await mock.save(record, false)).toBe('saved');
    expect(await mock.save(record, false)).toBe('already_saved');
    expect(await mock.save({ ...record, name: 'სხვა' }, false)).toBe('conflict');
    expect(await mock.save({ ...record, right: '000,00002' }, false)).toBe('conflict');
    expect(await mock.save({ ...record, left: '0000000002', right: '000,00002' }, false)).toBe('possible_duplicate');
    expect(await mock.save({ ...record, name: 'სხვა' }, true)).toBe('conflict');
    expect(await mock.save({ ...record, left: '0000000002', right: '000,00002' }, true)).toBe('saved');
    expect(mock.rows).toHaveLength(2);
  });

  it('calls a card the same when either number is already on another row', async () => {
    const mock = adapter();
    await mock.save(record, false);
    expect(await mock.save({ ...record, name: 'სხვა', left: '0000000009' }, false)).toBe('conflict');
    expect(await mock.save({ ...record, name: 'სხვა', right: '000,00009' }, false)).toBe('conflict');
    expect(mock.rows).toHaveLength(1);
  });
});

describe('Google adapter', () => {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const status = (value: string) => reply({ done: true, response: { result: { status: value } } });

  async function signedIn(next: () => Promise<Response>, extra: Partial<GoogleOptions> = {}) {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(status('ok')).mockImplementation(next);
    const google = new GoogleAdapter({
      clientId: 'c', deploymentId: 'd', fetch: send,
      requestToken: async () => ({ access_token: 't', expires_in: 3600 }), ...extra,
    });
    expect(await google.signIn()).toBe('ok');
    return { google, send };
  }

  it('will not send anything before sign-in', async () => {
    const send = vi.fn<typeof fetch>();
    const google = new GoogleAdapter({ clientId: 'c', deploymentId: 'd', fetch: send });
    expect(await google.save(record, false)).toBe('auth_required');
    expect(send).not.toHaveBeenCalled();
  });

  it('sends only the four fields, to the matching function', async () => {
    const { google, send } = await signedIn(async () => status('saved'));
    expect(await google.save({ ...record, extra: 'x' } as never, true)).toBe('saved');
    const body = JSON.parse(send.mock.calls[1]![1]!.body as string);
    expect(body).toEqual({ function: 'saveReviewedCard', parameters: [record] });
  });

  it.each([
    [401, 'auth_required'], [403, 'refused'], [400, 'not_configured'], [404, 'not_configured'], [500, 'uncertain'],
  ])('reads HTTP %i as %s', async (code, expected) => {
    const { google } = await signedIn(async () => reply({}, code));
    expect(await google.save(record, false)).toBe(expected);
    expect(google.signedIn).toBe(code !== 401);
  });

  it('treats a script error, an unknown answer and a lost connection as unconfirmed', async () => {
    for (const next of [
      async () => reply({ done: true, error: { message: 'boom' } }),
      async () => status('something_new'),
      async () => reply({ done: true }),
      async () => new Response('<html>', { status: 200 }),
      async () => { throw new TypeError('offline'); },
    ]) {
      const { google } = await signedIn(next as () => Promise<Response>);
      expect(await google.save(record, false)).toBe('uncertain');
    }
  });

  it('gives up after the timeout', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(status('ok'))
      .mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('aborted')));
      }));
    const google = new GoogleAdapter({
      clientId: 'c', deploymentId: 'd', fetch: send, timeoutMs: 20,
      requestToken: async () => ({ access_token: 't' }),
    });
    await google.signIn();
    expect(await google.save(record, false)).toBe('uncertain');
  });

  it('forgets the token of an account that is not authorized', async () => {
    const google = new GoogleAdapter({
      clientId: 'c', deploymentId: 'd',
      fetch: async () => status('unauthorized'),
      requestToken: async () => ({ access_token: 't' }),
    });
    expect(await google.signIn()).toBe('unauthorized');
    expect(google.signedIn).toBe(false);
  });
});
