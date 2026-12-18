/** Anonymous session totals, in memory only. */
import type { Draft } from './draft';

export interface Accuracy { exact: number; total: number }

const emptyStation = () => ({
  name: { exact: 0, total: 0 },
  program: { exact: 0, total: 0 },
  code: { exact: 0, total: 0 },
  cards: 0,
  retries: 0,
  ms: 0,
});

export class Stats {
  registered = 0;
  duplicates = 0;
  retries = 0;
  /** Rows confirmed only after a lost response: in the sheet, but not provably new. */
  recovered = 0;
  private timeTotal = 0;
  private timed = 0;
  station = emptyStation();

  get averageSeconds(): number | null {
    return this.timed ? this.timeTotal / this.timed / 1000 : null;
  }

  saved(draft: Draft, now: number): void {
    this.registered++;
    const ms = draft.startedAt === null ? null : now - draft.startedAt;
    if (ms !== null) {
      this.timeTotal += ms;
      this.timed++;
    }
    // Compare raw readings with what staff confirmed. Only counts are kept.
    const note = (field: Accuracy, raw: string | undefined, final: string) => {
      if (raw === undefined) return;
      field.total++;
      if (raw.trim() === final) field.exact++;
    };
    note(this.station.name, draft.raw.name, draft.values.name.trim());
    note(this.station.program, draft.raw.program, draft.values.program.trim());
    // A card's codes count as right only when both numbers were read exactly.
    if (draft.raw.left !== undefined && draft.raw.right !== undefined) {
      const exact = draft.raw.left.trim() === draft.values.left.trim() && draft.raw.right.trim() === draft.values.right.trim();
      this.station.code.total++;
      if (exact) this.station.code.exact++;
    }
    if (draft.raw.name !== undefined && ms !== null) {
      this.station.cards++;
      this.station.ms += ms;
      this.station.retries += draft.retries;
    }
  }

  resetStation(): void {
    this.station = emptyStation();
  }
}
