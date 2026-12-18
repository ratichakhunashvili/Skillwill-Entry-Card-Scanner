/** Runs the real apps-script/Code.gs against in-memory Google services. All data is fictional. */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';

const source = readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');
const HEADERS = ['სახელი და გვარი', 'პროგრამა', 'მარცხენა ნომერი', 'მარჯვენა კოდი'];
const STAFF = 'staff@college.example';

interface Options {
  email?: string | (() => string);
  properties?: Record<string, string | undefined>;
  rows?: string[][];
  failAppend?: boolean;
  lockBusy?: boolean;
}

function server(options: Options = {}) {
  const rows: string[][] = options.rows ?? [HEADERS.slice()];
  const logs: string[] = [];
  const appends: { values: string[][]; params: Record<string, string> }[] = [];
  const properties: Record<string, string | undefined> = {
    SPREADSHEET_ID: 'sheet-id',
    SHEET_NAME: 'რეგისტრაცია',
    ALLOWED_STAFF: STAFF,
    WRITES_ENABLED: 'true',
    ...options.properties,
  };
  let held = false;
  let reads = 0;
  const context = {
    console: { error: (m: string) => logs.push(m), log: (m: string) => logs.push(m) },
    Session: {
      getActiveUser: () => ({
        getEmail: () => (typeof options.email === 'function' ? options.email() : options.email ?? STAFF),
      }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => properties[k] ?? null }) },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => {
          if (held || options.lockBusy) return false;
          held = true;
          return true;
        },
        releaseLock: () => { held = false; },
      }),
    },
    Sheets: {
      Spreadsheets: {
        Values: {
          get: () => {
            reads++;
            return { values: rows.map((r) => r.slice()) };
          },
          append: (body: { values: string[][] }, _id: string, _range: string, params: Record<string, string>) => {
            expect(held).toBe(true); // every write happens under the script lock
            if (options.failAppend) throw Object.assign(new Error(`cannot write ${body.values[0]![0]}`), { name: 'ApiError' });
            appends.push({ values: body.values, params });
            rows.push(...body.values.map((r) => r.slice()));
          },
        },
      },
    },
  };
  const api = runInNewContext(`${source}\n;({ saveCard, saveReviewedCard, checkAccess })`, context) as {
    saveCard(p: unknown): { status: string };
    saveReviewedCard(p: unknown): { status: string };
    checkAccess(): { status: string };
  };
  return {
    ...api,
    rows,
    logs,
    appends,
    properties,
    get held() { return held; },
    get reads() { return reads; },
  };
}

const card = { name: 'ნინო ბერიძე', program: 'ბუღალტრული აღრიცხვა', left: '0000458794', right: '007,00042' };

describe('saving', () => {
  test('writes exactly four text columns, in order, with RAW input', () => {
    const s = server();
    expect(s.saveCard(card).status).toBe('saved');
    expect(s.rows[1]).toEqual([card.name, card.program, '0000458794', '007,00042']);
    expect(s.appends[0]!.params.valueInputOption).toBe('RAW');
    expect(s.held).toBe(false);
  });

  test('keeps leading zeros and the comma of both numbers', () => {
    const s = server();
    expect(s.saveCard({ ...card, left: '0000123456', right: '000,00001' }).status).toBe('saved');
    expect(s.saveCard({ name: 'გიორგი კაპანაძე', program: 'ლოჯისტიკა', left: '0009000001', right: '149,00002' }).status).toBe('saved');
    expect(s.rows.slice(1).map((r) => r.slice(2))).toEqual([['0000123456', '000,00001'], ['0009000001', '149,00002']]);
  });

  test('treats an identical row as already saved, which makes retries safe', () => {
    const s = server();
    s.saveCard(card);
    expect(s.saveCard(card).status).toBe('already_saved');
    expect(s.saveReviewedCard(card).status).toBe('already_saved');
    expect(s.rows).toHaveLength(2);
  });

  test('flags a number that belongs to different details and keeps the row', () => {
    const s = server();
    s.saveCard(card);
    const other = { ...card, name: 'ანა გელაშვილი' };
    expect(s.saveCard(other).status).toBe('conflict');
    expect(s.saveReviewedCard(other).status).toBe('conflict');
    expect(s.rows).toHaveLength(2);
    expect(s.rows[1]![0]).toBe(card.name);
  });

  test('either number alone is enough to call it the same card', () => {
    const s = server();
    s.saveCard(card);
    expect(s.saveCard({ ...card, right: '007,00099' }).status).toBe('conflict');
    expect(s.saveCard({ ...card, left: '0000458700' }).status).toBe('conflict');
    expect(s.rows).toHaveLength(2);
  });

  test('asks for review when the same name and program arrive with other numbers', () => {
    const s = server();
    s.saveCard(card);
    const twin = { ...card, left: '0000999999', right: '009,00001' };
    expect(s.saveCard(twin).status).toBe('possible_duplicate');
    expect(s.rows).toHaveLength(2);
    expect(s.saveReviewedCard(twin).status).toBe('saved');
    expect(s.rows).toHaveLength(3);
  });

  test('recognises an older row that kept one number, in either format', () => {
    for (const old of ['0000458794', '007,00042']) {
      const s = server({ rows: [HEADERS.slice(), [card.name, card.program, old, '']] });
      expect(s.saveCard(card).status).toBe('already_saved_other_format');
      expect(s.saveReviewedCard(card).status).toBe('already_saved_other_format');
      expect(s.saveCard({ ...card, name: 'ანა გელაშვილი' }).status).toBe('conflict');
      expect(s.rows).toHaveLength(2);
    }
  });

  test('reports a busy lock without reading or writing', () => {
    const s = server({ lockBusy: true });
    expect(s.saveCard(card).status).toBe('busy');
    expect(s.reads).toBe(0);
  });

  test('two submissions of one card add one row', () => {
    const s = server();
    expect([s.saveCard(card).status, s.saveCard(card).status]).toEqual(['saved', 'already_saved']);
    expect(s.rows).toHaveLength(2);
  });

  test('refuses unexpected headers', () => {
    for (const headers of [[], ['სახელი', 'პროგრამა', 'კოდი'], HEADERS.slice(0, 3), [...HEADERS, 'ფოტო']]) {
      const s = server({ rows: headers.length ? [headers] : [] });
      expect(s.saveCard(card).status).toBe('bad_headers');
      expect(s.appends).toHaveLength(0);
    }
  });

  test('releases the lock and keeps student values out of logs when writing fails', () => {
    const s = server({ failAppend: true });
    expect(() => s.saveCard(card)).toThrow('save failed');
    expect(s.held).toBe(false);
    expect(s.logs).toEqual(['save failed: ApiError']);
  });

  test('accepts only the four fields, as non-empty text', () => {
    const s = server();
    const bad: unknown[] = [
      null, 'x', [card], { ...card, extra: '1' }, { name: card.name, program: card.program, left: card.left },
      { ...card, left: 458794 }, { ...card, right: '' }, { ...card, name: '   ' }, { ...card, name: 'a'.repeat(201) },
      { ...card, program: 'ორი\nხაზი' },
    ];
    for (const payload of bad) {
      expect(s.saveCard(payload).status).toBe('bad_payload');
      expect(s.saveReviewedCard(payload).status).toBe('bad_payload');
    }
    expect(s.appends).toHaveLength(0);
  });
});

describe('staff authorisation', () => {
  const denied = (options: Options) => {
    const s = server(options);
    expect(s.checkAccess().status).toBe('unauthorized');
    expect(s.saveCard(card).status).toBe('unauthorized');
    expect(s.saveReviewedCard(card).status).toBe('unauthorized');
    expect(s.appends).toHaveLength(0);
    expect(s.reads).toBe(0); // the sheet is never touched
  };

  test('allows a listed address regardless of case or separators', () => {
    const s = server({ email: 'Staff@College.example', properties: { ALLOWED_STAFF: `boss@college.example,\n ${STAFF}` } });
    expect(s.checkAccess().status).toBe('ok');
    expect(s.saveCard(card).status).toBe('saved');
  });

  test('rejects an account that is not listed', () => denied({ email: 'outsider@elsewhere.example' }));
  test('rejects a colleague on the same domain who is not listed', () => denied({ email: 'student@college.example' }));
  test('rejects a blank identity', () => denied({ email: '' }));
  test('rejects when the identity cannot be read', () => denied({ email: () => { throw new Error('no scope'); } }));
  test('rejects a missing list', () => denied({ properties: { ALLOWED_STAFF: undefined } }));
  test('rejects an empty list', () => denied({ properties: { ALLOWED_STAFF: ' , ' } }));
  test('rejects a domain entry', () => denied({ properties: { ALLOWED_STAFF: '@college.example' } }));
  test('rejects a whole list that contains a wildcard', () =>
    denied({ properties: { ALLOWED_STAFF: `${STAFF}, *@college.example` } }));

  test('blocks every write until writing is switched on', () => {
    for (const value of [undefined, 'false', 'TRUE', '1']) {
      const s = server({ properties: { WRITES_ENABLED: value } });
      expect(s.checkAccess().status).toBe('writes_disabled');
      expect(s.saveCard(card).status).toBe('writes_disabled');
      expect(s.saveReviewedCard(card).status).toBe('writes_disabled');
      expect(s.appends).toHaveLength(0);
    }
  });

  test('exposes only three callable functions', () => {
    const publicNames = [...source.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]!).filter((n) => !n.endsWith('_'));
    expect(publicNames).toEqual(['checkAccess', 'saveCard', 'saveReviewedCard']);
  });
});
