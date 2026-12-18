/** A clearly labelled stand-in that keeps rows in memory. It never talks to Google. */
import type { AccessStatus, Payload, SaveAdapter, SaveStatus } from './types';

export type MockFault = 'lost_response' | 'timeout_before_write' | 'auth_required' | 'unauthorized';

export class MockAdapter implements SaveAdapter {
  readonly kind = 'mock';
  readonly signedIn = true;
  rows: Payload[] = [];
  delayMs = 250;
  faults: MockFault[] = [];
  /** Everything handed to the adapter, for tests. */
  sent: { payload: Payload; reviewed: boolean }[] = [];

  async signIn(): Promise<AccessStatus> { return 'ok'; }
  signOut(): void {}

  async save(payload: Payload, reviewed: boolean): Promise<SaveStatus> {
    this.sent.push({ payload: { ...payload }, reviewed });
    const fault = this.faults.shift();
    await new Promise((done) => setTimeout(done, this.delayMs));
    if (fault === 'auth_required' || fault === 'unauthorized') return fault;
    if (fault === 'timeout_before_write') return 'uncertain';
    const status = this.write(payload, reviewed);
    return fault === 'lost_response' ? 'uncertain' : status;
  }

  private write(p: Payload, reviewed: boolean): SaveStatus {
    const sameDetails = (r: Payload) => r.name === p.name && r.program === p.program;
    if (this.rows.some((r) => sameDetails(r) && r.left === p.left && r.right === p.right)) return 'already_saved';
    // Either number already on another row means this is not a new card.
    if (this.rows.some((r) => r.left === p.left || r.right === p.right)) return 'conflict';
    if (!reviewed && this.rows.some(sameDetails)) return 'possible_duplicate';
    this.rows.push({ ...p });
    return 'saved';
  }
}
