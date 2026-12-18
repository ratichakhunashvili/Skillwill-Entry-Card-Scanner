/** Google sign-in plus an Apps Script API executable. The token stays in memory. */
import type { AccessStatus, Payload, SaveAdapter, SaveStatus } from './types';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

interface TokenResponse { access_token?: string; expires_in?: number | string; error?: string }
interface TokenClient { requestAccessToken(): void }
interface Gis {
  accounts: { oauth2: { initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: () => void;
  }): TokenClient } };
}
declare const google: Gis;

export interface GoogleOptions {
  clientId: string;
  deploymentId: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  requestToken?: () => Promise<TokenResponse>;
}

const SERVER_STATUSES: SaveStatus[] = [
  'saved', 'already_saved', 'already_saved_other_format', 'conflict', 'possible_duplicate',
  'unauthorized', 'writes_disabled', 'not_configured', 'bad_payload', 'bad_headers', 'busy',
];

type Failure = 'uncertain' | 'auth_required' | 'refused' | 'not_configured';
type Answer = { kind: 'status'; status: string } | { kind: 'failure'; status: Failure };

export class GoogleAdapter implements SaveAdapter {
  readonly kind = 'google';
  private token = '';
  private expires = 0;
  private client: TokenClient | null = null;
  private pending: ((response: TokenResponse) => void) | null = null;
  private readonly options: GoogleOptions;

  constructor(options: GoogleOptions) {
    this.options = options;
  }

  get signedIn(): boolean { return Boolean(this.token) && Date.now() < this.expires; }

  /** Loads the Google Identity Services script ahead of the first click. */
  load(): Promise<void> {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => {
        this.client = google.accounts.oauth2.initTokenClient({
          client_id: this.options.clientId,
          scope: SCOPES,
          callback: (response) => this.pending?.(response),
          error_callback: () => this.pending?.({ error: 'popup' }),
        });
        resolve();
      };
      script.onerror = () => reject(new Error('sign-in library unavailable'));
      document.head.append(script);
    });
  }

  private requestToken(): Promise<TokenResponse> {
    if (this.options.requestToken) return this.options.requestToken();
    if (!this.client) return Promise.resolve({ error: 'not_loaded' });
    return new Promise((resolve) => {
      this.pending = resolve;
      this.client!.requestAccessToken();
    });
  }

  async signIn(): Promise<AccessStatus> {
    const response = await this.requestToken();
    this.pending = null;
    if (!response.access_token) return 'auth_required';
    this.token = response.access_token;
    this.expires = Date.now() + (Number(response.expires_in ?? 3600) - 60) * 1000;
    const access = await this.call('checkAccess', []);
    if (access.status === 'ok') return 'ok';
    if (access.status === 'writes_disabled') return 'writes_disabled';
    this.signOut();
    if (access.status === 'unauthorized' || access.status === 'refused' || access.status === 'not_configured'
      || access.status === 'auth_required') {
      return access.status;
    }
    return 'failed';
  }

  signOut(): void {
    this.token = '';
    this.expires = 0;
  }

  async save(payload: Payload, reviewed: boolean): Promise<SaveStatus> {
    if (!this.signedIn) return 'auth_required';
    // Copy the four fields again so nothing extra can ride along.
    const exact = { name: payload.name, program: payload.program, left: payload.left, right: payload.right };
    const answer = await this.call(reviewed ? 'saveReviewedCard' : 'saveCard', [exact]);
    if (answer.kind === 'failure') return answer.status;
    return SERVER_STATUSES.includes(answer.status as SaveStatus) ? (answer.status as SaveStatus) : 'uncertain';
  }

  private async call(fn: string, parameters: unknown[]): Promise<Answer> {
    const failure = (status: Failure): Answer => ({ kind: 'failure', status });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 45000);
    try {
      const send = this.options.fetch ?? fetch;
      const response = await send(
        `https://script.googleapis.com/v1/scripts/${encodeURIComponent(this.options.deploymentId)}:run`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ function: fn, parameters }),
          signal: controller.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        },
      );
      if (response.status === 401) {
        this.signOut();
        return failure('auth_required');
      }
      // Google itself said no. The staff list answers with HTTP 200 and its own status.
      if (response.status === 403) return failure('refused');
      if (response.status === 400 || response.status === 404) return failure('not_configured');
      if (!response.ok) return failure('uncertain');
      const body = (await response.json()) as { error?: unknown; response?: { result?: { status?: unknown } } };
      // A script that threw still answers HTTP 200, with `error` in the body.
      const status = body.error ? undefined : body.response?.result?.status;
      return typeof status === 'string' ? { kind: 'status', status } : failure('uncertain');
    } catch {
      return failure('uncertain');
    } finally {
      clearTimeout(timer);
    }
  }
}
