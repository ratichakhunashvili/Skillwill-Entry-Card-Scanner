/** Camera access. Every open carries a generation so late results are dropped. */

export type Resolution = 'auto' | '720p' | '1080p' | '4k';
export const RESOLUTIONS: Record<Exclude<Resolution, 'auto'>, { width: number; height: number }> = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '4k': { width: 3840, height: 2160 },
};

export type CameraStatus = 'off' | 'starting' | 'live' | 'error';
export type CameraError = 'denied' | 'busy' | 'notFound' | 'lost' | 'insecure' | 'failed';
export type ControlName = 'focusMode' | 'focusDistance' | 'exposureMode' | 'exposureCompensation' | 'zoom';

export interface CameraInfo { id: string; label: string }
export interface Control {
  name: ControlName;
  options?: string[];
  range?: { min: number; max: number; step: number };
  value: string | number | undefined;
}

const STALE_MS = 1500;

export class CameraManager {
  devices: CameraInfo[] = [];
  status: CameraStatus = 'off';
  error: CameraError | null = null;
  activeId = '';
  activeLabel = '';
  /** True when the requested resolution was not delivered. */
  substituted = false;
  generation = 0;

  private stream: MediaStream | null = null;
  private lastFrame = 0;
  private hasFrame = false;
  private readonly video: HTMLVideoElement;
  private readonly changed: () => void;

  constructor(video: HTMLVideoElement, changed: () => void) {
    this.video = video;
    this.changed = changed;
    navigator.mediaDevices?.addEventListener('devicechange', () => void this.handleDeviceChange());
  }

  get size() { return { w: this.video.videoWidth, h: this.video.videoHeight }; }

  /** A recent frame from the selected input is on screen. */
  get fresh(): boolean {
    return this.status === 'live' && this.hasFrame && performance.now() - this.lastFrame < STALE_MS
      && this.video.videoWidth > 0;
  }

  async list(): Promise<CameraInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return (this.devices = []);
    const all = await navigator.mediaDevices.enumerateDevices();
    this.devices = all
      .filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `კამერა ${i + 1}` }));
    this.changed();
    return this.devices;
  }

  /**
   * A browser hides camera names until one has been allowed, which leaves nothing to choose from
   * when the saved camera is gone. Ask for any camera, release it at once, then list.
   */
  async unlock(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch (error) {
      if ((error as DOMException).name === 'NotAllowedError') this.fail('denied', this.generation);
    }
    await this.list();
  }

  /** Releases the old stream, then opens the requested input. */
  async start(deviceId: string, resolution: Resolution): Promise<boolean> {
    const generation = ++this.generation;
    this.release();
    this.status = 'starting';
    this.error = null;
    this.substituted = false;
    this.changed();
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('insecure', generation);

    const size = resolution === 'auto' ? null : RESOLUTIONS[resolution];
    const phone = matchMedia('(pointer: coarse)').matches;
    const device: MediaTrackConstraints = deviceId
      ? { deviceId: { exact: deviceId } }
      : phone ? { facingMode: { ideal: 'environment' } } : {};
    const request = (withSize: boolean) =>
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: withSize && size
          ? { ...device, width: { ideal: size.width }, height: { ideal: size.height } }
          : { ...device },
      });

    let stream: MediaStream;
    let substituted = false;
    try {
      try {
        stream = await request(true);
      } catch (error) {
        if ((error as DOMException).name !== 'OverconstrainedError' || !size) throw error;
        substituted = true;
        stream = await request(false);
      }
    } catch (error) {
      const name = (error as DOMException).name;
      const kind: CameraError =
        name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
        : name === 'NotReadableError' || name === 'AbortError' ? 'busy'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'notFound'
        : 'failed';
      return this.fail(kind, generation);
    }
    if (generation !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }

    const track = stream.getVideoTracks()[0]!;
    this.stream = stream;
    track.addEventListener('ended', () => {
      if (generation !== this.generation) return;
      this.release();
      this.fail('lost', generation);
      void this.list();
    });
    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch {
      // Playback of a muted stream can be interrupted by a newer switch.
    }
    if (generation !== this.generation) return false;
    this.watchFrames(generation);
    this.status = 'live';
    this.activeId = track.getSettings().deviceId ?? deviceId;
    await this.list();
    if (generation !== this.generation) return false;
    this.activeLabel = this.devices.find((d) => d.id === this.activeId)?.label ?? track.label;
    const got = track.getSettings();
    this.substituted = substituted || Boolean(size && got.width && got.height
      && Math.max(got.width, got.height) !== size.width && Math.min(got.width, got.height) !== size.height);
    this.changed();
    return true;
  }

  stop(): void {
    this.generation++;
    this.release();
    this.status = 'off';
    this.error = null;
    this.changed();
  }

  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.hasFrame = false;
  }

  private fail(kind: CameraError, generation: number): false {
    if (generation === this.generation) {
      this.status = 'error';
      this.error = kind;
      this.changed();
    }
    return false;
  }

  private watchFrames(generation: number): void {
    const tick = () => {
      if (generation !== this.generation) return;
      const first = !this.hasFrame;
      this.hasFrame = true;
      this.lastFrame = performance.now();
      if (first) this.changed();
      this.video.requestVideoFrameCallback(tick);
    };
    this.video.requestVideoFrameCallback(tick);
  }

  private async handleDeviceChange(): Promise<void> {
    await this.list();
    if (this.status === 'live' && this.activeId && !this.devices.some((d) => d.id === this.activeId)) {
      this.generation++;
      this.release();
      this.fail('lost', this.generation);
    }
  }

  private get track(): MediaStreamTrack | null { return this.stream?.getVideoTracks()[0] ?? null; }

  get maxSize(): { width: number; height: number } | null {
    const caps = this.track?.getCapabilities?.();
    return caps?.width?.max && caps.height?.max ? { width: caps.width.max, height: caps.height.max } : null;
  }

  /** Focus, exposure and optical zoom, only where the camera reports them. */
  controls(): Control[] {
    const track = this.track;
    if (!track?.getCapabilities) return [];
    const caps = track.getCapabilities() as Record<string, unknown>;
    const settings = track.getSettings() as Record<string, unknown>;
    const names: ControlName[] = ['focusMode', 'focusDistance', 'exposureMode', 'exposureCompensation', 'zoom'];
    return names.flatMap((name): Control[] => {
      const cap = caps[name] as string[] | { min?: number; max?: number; step?: number } | undefined;
      const value = settings[name] as string | number | undefined;
      if (Array.isArray(cap)) return cap.length > 1 ? [{ name, options: cap, value }] : [];
      if (cap?.min === undefined || cap.max === undefined || cap.max <= cap.min) return [];
      return [{ name, range: { min: cap.min, max: cap.max, step: cap.step || (cap.max - cap.min) / 100 }, value }];
    });
  }

  async apply(name: ControlName, value: string | number): Promise<boolean> {
    try {
      const extra = name === 'focusDistance' ? { focusMode: 'manual' } : {};
      await this.track?.applyConstraints({ advanced: [{ ...extra, [name]: value } as MediaTrackConstraintSet] });
      return true;
    } catch {
      return false;
    }
  }
}
