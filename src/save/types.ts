/** The four reviewed strings: name, program, and both numbers printed on the back. */
export interface Payload { name: string; program: string; left: string; right: string }

export type SaveStatus =
  | 'saved'
  | 'already_saved'
  | 'already_saved_other_format'
  | 'conflict'
  | 'possible_duplicate'
  | 'unauthorized'
  | 'refused'
  | 'writes_disabled'
  | 'not_configured'
  | 'bad_payload'
  | 'bad_headers'
  | 'busy'
  | 'auth_required'
  | 'uncertain';

export type AccessStatus = 'ok' | 'writes_disabled' | 'unauthorized' | 'refused' | 'not_configured' | 'auth_required' | 'failed';

export interface SaveAdapter {
  readonly kind: 'mock' | 'google';
  readonly signedIn: boolean;
  /** Must be called from a click: it may open a sign-in window. */
  signIn(): Promise<AccessStatus>;
  signOut(): void;
  save(payload: Payload, reviewed: boolean): Promise<SaveStatus>;
}
