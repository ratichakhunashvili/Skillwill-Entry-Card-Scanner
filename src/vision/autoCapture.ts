/** Decides when hands-free capture fires. Pure: time is passed in. */

export interface AutoInput {
  now: number;
  /** True while editing, switching camera, reading, saving or waiting for a retry. */
  paused: boolean;
  /** The frame shows the expected side, sharp, still and free of glare. */
  ready: boolean;
  /** The scene differs clearly from the last captured one, or the card is gone. */
  changed: boolean;
}

export class AutoCapture {
  private since: number | null = null;
  private armed = true;
  readonly holdMs: number;

  constructor(holdMs = 400) {
    this.holdMs = holdMs;
  }

  get isArmed(): boolean { return this.armed; }

  /** 0..1 progress of the current steady period. */
  progress(now: number): number {
    return this.since === null ? 0 : Math.min(1, (now - this.since) / this.holdMs);
  }

  /** Call after any capture, automatic or manual. */
  captured(): void {
    this.armed = false;
    this.since = null;
  }

  reset(): void {
    this.armed = true;
    this.since = null;
  }

  /** Returns true when the frame should be captured now. */
  update({ now, paused, ready, changed }: AutoInput): boolean {
    if (!this.armed && changed) this.armed = true;
    if (paused || !this.armed || !ready) {
      this.since = null;
      return false;
    }
    this.since ??= now;
    if (now - this.since < this.holdMs) return false;
    this.captured();
    return true;
  }
}
