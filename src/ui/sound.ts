/** Short generated tones, so no audio files are needed. */
export class Sound {
  muted = false;
  private context: AudioContext | null = null;

  private tone(notes: [frequency: number, start: number, length: number][]): void {
    if (this.muted || typeof AudioContext === 'undefined') return;
    try {
      this.context ??= new AudioContext();
      void this.context.resume();
      const now = this.context.currentTime;
      for (const [frequency, start, length] of notes) {
        const oscillator = this.context.createOscillator();
        const gain = this.context.createGain();
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.12, now + start);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + length);
        oscillator.connect(gain).connect(this.context.destination);
        oscillator.start(now + start);
        oscillator.stop(now + start + length);
      }
    } catch {
      // Sound is optional.
    }
  }

  capture(): void { this.tone([[880, 0, 0.08]]); }
  success(): void { this.tone([[660, 0, 0.1], [990, 0.1, 0.16]]); }
  error(): void { this.tone([[220, 0, 0.18], [180, 0.2, 0.22]]); }
}
