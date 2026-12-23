/** The station controller: connects camera, reading, review and saving to the page. */
import { CameraManager, type Control, type ControlName, type Resolution } from './camera/manager';
import {
  applyBack, applyFront, canSave, edit, newDraft, nextStep,
  type Draft, type FieldName, type Step,
} from './flow/draft';
import { Stats } from './flow/stats';
import { readBack } from './ocr/back';
import { OcrEngine } from './ocr/engine';
import { readFront } from './ocr/front';
import { loadPrograms } from './ocr/programs';
import { consistency } from './ocr/text';
import { buildPayload } from './save/payload';
import type { SaveAdapter, SaveStatus } from './save/types';
import { loadConfig, resetConfig, saveConfig, type CameraConfig } from './store/calibration';
import { Preview } from './ui/preview';
import { Sound } from './ui/sound';
import { T } from './ui/strings';
import { AutoCapture } from './vision/autoCapture';
import { defaultGuide, uprightSize, type Rect, type Rotation, type Side } from './vision/geometry';
import { findCard, grab, grabTilted, insideFrame } from './vision/grab';
import { brighten, percentile, subImage, toGray, type Gray, type Rgba } from './vision/image';
import type { Placement } from './vision/locate';
import { defaultWindows, type Windows } from './vision/layout';
import {
  changedShare, classifySide, DEFAULT_THRESHOLDS, differentFace, faceOf, frameDifference, glareShare,
  inkTouchesEdge, isUpsideDown, sharpness, type Problem,
} from './vision/quality';

const ANALYSE_MS = 120;
/** Lower than the live warning: any sizeable glare makes a reading worth checking. */
const GLARE_CHECK = 0.02;
/** Paper dimmer than this is readable, but staff should add light. */
const DIM_PAPER = 150;
/** How many still looks in a row make a front that came back a new record. */
const NEW_FRONT_TICKS = 3;
/** The size the live checks cut a front out at. */
const FRONT_LOOK = { width: 150, height: 240 };
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Tone = 'ok' | 'warn' | 'bad' | '';

export class App {
  private config: CameraConfig = loadConfig(localStorage);
  private draftSequence = 1;
  private draft: Draft;
  private step: Step = 'front';
  /** Draft ids with a reading or a save in progress. */
  private reading: number | null = null;
  private saving: number | null = null;
  /** The exact record staff must review because a similar one exists. */
  private duplicatePending = '';
  private held = false;
  /** Hands-free from the start: front, then back, without touching the laptop. */
  private autoOn = true;
  private autoSaveOn = true;
  private autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  private calibrating = false;
  private calibrationSide: Side = 'front';
  private backgrounded = false;
  private notice: { text: string; tone: Tone } | null = null;
  private ocrState = T.ocrLoading;

  private readonly auto = new AutoCapture();
  private previousGuide: Gray | null = null;
  private previousCard: Placement | null = null;
  /** What the last capture saw, to tell when something else is in front of the camera. */
  private capturedSide: Side | null = null;
  private capturedFound = false;
  private dim = false;
  private capturedScene: Gray | null = null;
  private changeCount = 0;
  private newFrontCount = 0;
  /** The front that was read, to tell it from another one laid on top of it. */
  private frontFace: Gray | null = null;
  private lastSharpness = 0;
  private deviceKey = '';

  private readonly stats = new Stats();
  private readonly sound = new Sound();
  private readonly engine = new OcrEngine();
  private readonly programs = loadPrograms(new URL('programs.txt', document.baseURI).href);
  private readonly camera: CameraManager;
  private readonly preview: Preview;
  private readonly adapter: SaveAdapter;

  private readonly video = $<HTMLVideoElement>('video');
  private readonly stage = $('stage');
  private readonly saveButton = $<HTMLButtonElement>('saveButton');
  private readonly inputs: Record<FieldName, HTMLInputElement> = {
    name: $('nameInput'), program: $('programInput'), left: $('leftInput'), right: $('rightInput'),
  };

  constructor(adapter: SaveAdapter) {
    this.adapter = adapter;
    this.draft = newDraft(this.draftSequence);
    this.camera = new CameraManager(this.video, () => this.onCamera());
    this.preview = new Preview(this.stage, this.video, $('guide'), {
      guide: (side, rect) => this.setGuide(side, rect),
      window: (name, rect) => {
        this.config.windows[name] = rect;
        this.persist();
        this.drawPreview();
      },
    });
    this.bind();
    void this.camera.list();
    void this.engine.load().then(
      () => { this.ocrState = T.ocrReady; this.render(); },
      () => { this.ocrState = T.ocrFailed; this.say(T.ocrFailed, 'bad'); },
    );
    setInterval(() => this.tick(), ANALYSE_MS);
    this.render();
  }

  // ---------------------------------------------------------------- events

  private bind(): void {
    const on = (id: string, type: string, handler: (event: Event) => void) => $(id).addEventListener(type, handler);

    on('cameraButton', 'click', () => {
      if (this.camera.status === 'live' || this.camera.status === 'starting') this.camera.stop();
      else void this.startCamera(this.config.deviceId);
    });
    on('cameraSelect', 'change', (e) => {
      const id = (e.target as HTMLSelectElement).value;
      if (id) void this.startCamera(id);
    });
    on('refreshButton', 'click', () => void this.camera.list());
    on('resolutionSelect', 'change', (e) => {
      this.config.resolution = (e.target as HTMLSelectElement).value as Resolution;
      this.persist();
      if (this.camera.status === 'live') void this.startCamera(this.camera.activeId);
    });
    on('rotateButton', 'click', () => {
      this.config.rotation = ((this.config.rotation + 90) % 360) as Rotation;
      this.persist();
      this.resetScene();
      this.render();
    });
    on('zoomRange', 'input', (e) => {
      this.config.zoom = Number((e.target as HTMLInputElement).value);
      this.persist();
      this.drawPreview();
    });
    on('autoToggle', 'change', (e) => {
      this.autoOn = (e.target as HTMLInputElement).checked;
      this.auto.reset();
      this.render();
      if (this.autoOn) this.stage.focus();
    });
    on('autoSaveToggle', 'change', (e) => {
      this.autoSaveOn = (e.target as HTMLInputElement).checked;
    });
    on('captureButton', 'click', () => void this.capture());

    this.stage.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.target !== this.stage) return;
      e.preventDefault();
      if (!e.repeat) void this.capture();
    });
    // A held key must never fire a button twice.
    document.addEventListener('keydown', (e) => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLButtonElement) e.preventDefault();
    }, true);
    // Saving is deliberate: Enter or a click, never a stray Space.
    for (const type of ['keydown', 'keyup'] as const) {
      this.saveButton.addEventListener(type, (e) => { if (e.key === ' ') e.preventDefault(); });
    }

    for (const [field, input] of Object.entries(this.inputs) as [FieldName, HTMLInputElement][]) {
      input.addEventListener('input', () => {
        edit(this.draft, field, input.value);
        // Typing the second matching number is the moment to save; the pause lets typing finish.
        if (field === 'left' || field === 'right') this.scheduleAutoSave();
        this.draft.startedAt ??= performance.now();
        this.notice = null;
        this.render();
      });
    }
    for (const side of ['left', 'right'] as const) {
      on(`${side}Alt`, 'click', () => {
        const other = this.draft.values[side];
        edit(this.draft, side, this.draft.alt[side]);
        this.draft.alt[side] = other;
        this.draft.flags.add(side);
        this.render();
      });
    }

    this.saveButton.addEventListener('click', () => void this.save());
    on('restartButton', 'click', () => this.restart());
    on('cancelButton', 'click', () => {
      this.restart();
      this.auto.reset();
      this.held = true;
      this.render();
    });
    on('manualButton', 'click', () => {
      this.step = 'review';
      this.held = false;
      this.draft.startedAt ??= performance.now();
      this.render();
      this.inputs.name.focus();
    });
    on('retakeFront', 'click', () => this.retake('front'));
    on('retakeBack', 'click', () => this.retake('back'));

    on('calibrateButton', 'click', () => this.setCalibrating(!this.calibrating));
    on('calDone', 'click', () => this.setCalibrating(false));
    on('calFront', 'click', () => { this.calibrationSide = 'front'; this.render(); });
    on('calBack', 'click', () => { this.calibrationSide = 'back'; this.render(); });
    on('calResetSide', 'click', () => {
      this.config.guides[this.calibrationSide] = null;
      const fresh = loadConfig({ getItem: () => null }).windows;
      if (this.calibrationSide === 'front') Object.assign(this.config.windows, { name: fresh.name, program: fresh.program });
      else this.config.windows.code = fresh.code;
      this.persist();
      this.render();
    });
    on('calReset', 'click', () => {
      resetConfig(localStorage);
      this.config = loadConfig({ getItem: () => null });
      this.resetScene();
      this.render();
    });
    on('calSharpness', 'click', () => {
      if (this.lastSharpness > 0) {
        this.config.sharpnessMin = Math.round(this.lastSharpness * 0.65 * 100) / 100;
        this.persist();
      }
      this.render();
    });

    on('muteButton', 'click', () => {
      this.sound.muted = !this.sound.muted;
      this.render();
    });
    on('authButton', 'click', () => {
      if (this.adapter.signedIn) {
        this.adapter.signOut();
        this.render();
      } else void this.signIn();
    });
    on('stationButton', 'click', () => {
      this.renderStation();
      $<HTMLDialogElement>('stationDialog').showModal();
    });
    on('stationReset', 'click', () => {
      this.stats.resetStation();
      this.renderStation();
    });
    on('stationClose', 'click', () => $<HTMLDialogElement>('stationDialog').close());

    this.video.addEventListener('resize', () => this.render());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (this.camera.status === 'live' || this.camera.status === 'starting')) {
        this.backgrounded = true;
        this.camera.stop();
      }
    });
    addEventListener('pagehide', () => this.camera.stop());
    addEventListener('focusin', () => this.renderInstruction());
  }

  // ---------------------------------------------------------------- camera

  private async startCamera(deviceId: string): Promise<void> {
    this.backgrounded = false;
    this.resetScene();
    let ok = await this.camera.start(deviceId, this.config.resolution);
    if (!ok && this.camera.error === 'notFound' && deviceId === this.config.deviceId && this.config.deviceLabel) {
      if (!(await this.camera.list()).some((d) => d.id)) await this.camera.unlock();
      // Browsers may issue a new id for the same camera: match the saved name.
      const match = this.camera.devices.find((d) => d.label === this.config.deviceLabel && d.id !== deviceId);
      if (match) ok = await this.camera.start(match.id, this.config.resolution);
    }
    if (!ok) return;
    const sameCamera = this.config.deviceId === this.camera.activeId;
    if (!sameCamera) this.config.controls = {};
    this.config.deviceId = this.camera.activeId;
    this.config.deviceLabel = this.camera.activeLabel;
    this.persist();
    for (const [name, value] of Object.entries(this.config.controls)) await this.camera.apply(name as ControlName, value);
    this.renderControls();
    this.render();
    if (this.step !== 'review') this.stage.focus();
  }

  private onCamera(): void {
    if (this.camera.status !== 'live') this.resetScene();
    this.render();
  }

  private resetScene(): void {
    this.previousGuide = null;
    this.previousCard = null;
    this.capturedScene = null;
    this.capturedSide = null;
    this.changeCount = 0;
    this.newFrontCount = 0;
    this.frontFace = null;
    this.auto.reset();
  }

  private persist(): void {
    saveConfig(localStorage, this.config);
  }

  /** Saved guides apply only to the frame shape they were fitted on. */
  private guideFor(side: Side): Rect | null {
    if (!this.camera.size.w) return null;
    const upright = uprightSize(this.camera.size, this.config.rotation);
    const saved = this.config.guides[side];
    const fitted = this.config.calibratedFor;
    if (saved && fitted) {
      const then = uprightSize({ w: fitted.width, h: fitted.height }, fitted.rotation);
      if (Math.abs(then.w / then.h - upright.w / upright.h) < 0.02) return saved;
    }
    return defaultGuide(side, upright);
  }

  private setGuide(side: Side, rect: Rect): void {
    // Keep the other side as it looks now, so both belong to the same frame.
    const other: Side = side === 'front' ? 'back' : 'front';
    this.config.guides[other] = this.guideFor(other);
    this.config.guides[side] = rect;
    this.config.calibratedFor = {
      deviceId: this.camera.activeId,
      width: this.camera.size.w,
      height: this.camera.size.h,
      rotation: this.config.rotation,
    };
    this.persist();
    this.drawPreview();
  }

  private guideNeedsCheck(): boolean {
    const fitted = this.config.calibratedFor;
    if (!fitted || this.camera.status !== 'live' || !this.camera.size.w) return false;
    return fitted.deviceId !== this.camera.activeId || fitted.width !== this.camera.size.w
      || fitted.height !== this.camera.size.h || fitted.rotation !== this.config.rotation;
  }

  private setCalibrating(on: boolean): void {
    this.calibrating = on;
    if (on) {
      this.calibrationSide = this.step === 'back' ? 'back' : 'front';
      this.renderControls();
    } else {
      this.auto.reset();
    }
    this.render();
    if (!on) this.stage.focus();
  }

  // ---------------------------------------------------------------- live checks

  private tick(): void {
    if (!this.camera.fresh) {
      this.renderCapture();
      this.showQuality(null, 0);
      return;
    }
    this.renderCapture();
    const side: Side | null = this.calibrating ? this.calibrationSide : this.step === 'review' ? null : this.step;
    const guide = this.guideFor(side ?? 'back');
    if (!guide) return;
    const { rotation } = this.config;
    const size = this.camera.size;
    const scene = toGray(grab(this.video, size, WHOLE, rotation, { width: 96, height: 72 }));
    // The card is looked for anywhere in the picture; the frame is the fallback.
    const found = side && !this.calibrating ? findCard(this.video, size, rotation) : null;
    const shape = found?.side === 'front' ? FRONT_LOOK : { width: 240, height: 150 };
    const small = found
      ? grabTilted(this.video, size, found.card, rotation, shape)
      : grab(this.video, size, guide, rotation, { maxSide: 240 });
    const smallGray = toGray(small);
    const comparable = this.previousGuide?.data.length === smallGray.data.length;
    const motion = comparable ? frameDifference(smallGray, this.previousGuide!) : 255;
    const last = this.previousCard;
    const shifted = found && last ? Math.hypot(found.card.cx - last.cx, found.card.cy - last.cy) / found.card.w : 0;
    this.previousGuide = smallGray;
    this.previousCard = found?.card ?? null;
    const steady = motion <= DEFAULT_THRESHOLDS.motion && shifted < 0.02;

    // Re-arm once the scene has clearly changed: turned over, taken away or replaced.
    const differs = !this.capturedScene || (found !== null && found.side !== this.capturedSide)
      || (found === null && this.capturedFound) || changedShare(scene, this.capturedScene) > 0.05;
    // Only while looking for a side: in review the card is not tracked, so its absence means nothing.
    if (side) this.changeCount = differs && (steady || !found) ? this.changeCount + 1 : 0;

    let problem: Problem | null = null;
    this.dim = false;
    if (side && found) {
      if (found.side !== side) problem = 'wrongSide';
      else if (found.upsideDown) problem = 'upsideDown';
      else if (!insideFrame(found.card, uprightSize(size, rotation))) problem = 'clipped';
      else if (classifySide(brighten(small)) !== side) problem = 'noCard';
      else if (!steady) problem = 'motion';
      else problem = this.inspectText(side, grabTilted(this.video, size, found.card, rotation, { maxSide: 900 }), defaultWindows(), false);
    } else if (side) {
      const bright = brighten(small);
      const seen = classifySide(bright);
      if (isUpsideDown(bright, side)) problem = 'upsideDown';
      else if (!seen) problem = this.otherSideShown(side, size) ? 'wrongSide' : 'noCard';
      else if (seen !== side) problem = 'wrongSide';
      else if (!steady) problem = 'motion';
      else problem = this.inspectText(side, grab(this.video, size, guide, rotation, { maxSide: 900 }), this.config.windows, true);
    }

    // A back carries no name. So a front seen before the back was read may be the next student's,
    // if the scene has changed or its print differs: nothing from the earlier front is kept.
    const awaitingBack = !this.draft.hasBack && (this.draft.hasFront || this.reading === this.draft.id);
    const front = found
      ? found.side === 'front'
      : side === 'back' ? problem === 'wrongSide' : side === 'front' && classifySide(brighten(small)) === 'front';
    let another = false;
    if (awaitingBack && front && steady) {
      const differs = found && this.frontFace ? differentFace(faceOf(small), this.frontFace) : null;
      // Once staff have typed, a card that was only moved must not wipe it: the print decides.
      const typed = this.draft.edits.name + this.draft.edits.program > 0;
      another = typed ? differs ?? this.auto.isArmed : this.auto.isArmed || differs === true;
    }
    this.newFrontCount = another ? this.newFrontCount + 1 : 0;
    if (this.newFrontCount >= NEW_FRONT_TICKS) {
      this.newFrontCount = 0;
      this.restart();
      this.auto.reset();
      this.say(T.newFront, 'warn');
      return;
    }

    if (this.calibrating) {
      $('calReadout').textContent = T.sharpnessNow(this.lastSharpness, this.config.sharpnessMin ?? DEFAULT_THRESHOLDS.sharpness);
      this.showQuality(null, 0);
      return;
    }

    const paused = !this.autoOn || this.held || this.reading === this.draft.id || this.saving === this.draft.id
      || Boolean(this.duplicatePending) || Boolean(this.draft.uncertainKey) || this.isEditing()
      || $<HTMLDialogElement>('stationDialog').open;
    const fire = this.auto.update({
      now: performance.now(),
      paused: paused || !side,
      ready: Boolean(side) && !problem,
      changed: this.changeCount >= 2,
    });
    $('guide').classList.toggle('ready', Boolean(side) && !problem);

    if (!side || this.reading === this.draft.id) this.showQuality(null, 0);
    else if (this.autoOn && !this.auto.isArmed && !fire) this.showQuality(T.quality.waitChange, 0);
    else if (problem) this.showQuality(T.quality[problem], 0);
    else {
      const hands = this.autoOn && !paused;
      const text = hands ? T.quality.hold : T.quality.ready;
      this.showQuality(this.dim ? `${text} ${T.quality.tooDark}` : text, hands ? this.auto.progress(performance.now()) : 0);
    }

    if (fire) void this.capture();
  }

  /** The two sides have different shapes, so the other one is looked for in its own guide. */
  private otherSideShown(side: Side, size: { w: number; h: number }): boolean {
    const other: Side = side === 'front' ? 'back' : 'front';
    const guide = this.guideFor(other);
    if (!guide) return false;
    return classifySide(brighten(grab(this.video, size, guide, this.config.rotation, { maxSide: 240 }))) === other;
  }

  /** Checks the text areas of a card image. `edges` also asks whether text runs off them. */
  private inspectText(side: Side, card: Rgba, layout: Windows, edges: boolean): Problem | null {
    const names = side === 'front' ? (['name', 'program'] as const) : (['code'] as const);
    const raw = toGray(card);
    this.dim = percentile(raw, 0.75) < DIM_PAPER;
    // Glare is judged as the camera saw it; sharpness and edges after evening out the light.
    const bright = brighten(card);
    const paper = percentile(raw, 0.6);
    const windows = names.map((n) => toGray(subImage(bright, layout[n]), 'green'));
    this.lastSharpness = Math.min(...windows.map(sharpness));
    if (names.some((n) => glareShare(toGray(subImage(card, layout[n]), 'green'), paper) > DEFAULT_THRESHOLDS.glare)) {
      return 'glare';
    }
    if (this.lastSharpness < (this.config.sharpnessMin ?? DEFAULT_THRESHOLDS.sharpness)) return 'blur';
    if (edges && windows.some(inkTouchesEdge)) return 'clipped';
    return null;
  }

  /** Averages a few frames of a still card, which takes out camera noise. */
  private async averaged(first: Rgba, place: Placement, generation: number): Promise<Rgba> {
    const sum = Float32Array.from(first.data);
    const reference = toGray(first);
    let count = 1;
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (generation !== this.camera.generation || !this.camera.fresh) break;
      const next = grabTilted(this.video, this.camera.size, place, this.config.rotation,
        { width: first.width, height: first.height });
      if (frameDifference(toGray(next), reference) > 4) break;
      for (let p = 0; p < sum.length; p++) sum[p]! += next.data[p]!;
      count++;
    }
    return { data: Uint8ClampedArray.from(sum, (v) => v / count), width: first.width, height: first.height };
  }

  private isEditing(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLSelectElement
      || (active instanceof HTMLInputElement && (active.type === 'text' || active.type === 'radio'));
  }

  // ---------------------------------------------------------------- capture

  private async capture(): Promise<void> {
    const draft = this.draft;
    const side = this.step;
    if (side === 'review' || this.calibrating || !this.camera.fresh) return;
    if (this.reading === draft.id || this.saving === draft.id) return;
    const guide = this.guideFor(side);
    if (!guide) return;

    const generation = this.camera.generation;
    const found = findCard(this.video, this.camera.size, this.config.rotation);
    const own = found?.side === side ? found : null;
    let card = own
      ? grabTilted(this.video, this.camera.size, own.card, this.config.rotation)
      : grab(this.video, this.camera.size, guide, this.config.rotation);
    if (side === 'front') {
      this.frontFace = own ? faceOf(grabTilted(this.video, this.camera.size, own.card, this.config.rotation, FRONT_LOOK)) : null;
    }
    this.capturedSide = side;
    this.capturedFound = found !== null;
    this.capturedScene = toGray(
      grab(this.video, this.camera.size, { x: 0, y: 0, w: 1, h: 1 }, this.config.rotation, { width: 96, height: 72 }),
    );
    this.changeCount = 0;
    this.auto.captured();
    this.sound.capture();
    draft.startedAt ??= performance.now();
    if (draft.captured[side]) {
      draft.retries++;
      this.stats.retries++;
    }
    draft.captured[side] = true;
    const edits = { ...draft.edits };
    this.reading = draft.id;
    this.held = false;
    this.notice = null;
    this.duplicatePending = '';
    this.render();

    const stale = () => draft !== this.draft || generation !== this.camera.generation;
    try {
      // A card turned around would be read as nonsense, so fill nothing.
      if (own?.upsideDown) return this.unreadable(T.upsideDown);
      const raw = own ? await this.averaged(card, own.card, generation) : card;
      card = brighten(raw);
      if (isUpsideDown(card, side)) return this.unreadable(T.upsideDown);
      // A found card carries its own layout. Calibrated boxes belong to the on-screen frame.
      const windows = own ? defaultWindows() : structuredClone(this.config.windows);
      // Glare can swallow part of a word and still leave a confident reading behind.
      const paper = percentile(toGray(raw), 0.6);
      const dazzled = (name: keyof typeof windows) =>
        glareShare(toGray(subImage(raw, windows[name]), 'green'), paper) > GLARE_CHECK;
      const glare = side === 'front'
        ? { name: dazzled('name'), program: dazzled('program'), code: false }
        : { name: false, program: false, code: dazzled('code') };
      if (side === 'front') {
        const reading = await readFront(card, windows, this.engine, await this.programs);
        if (stale()) return;
        if (!reading.name.value && !reading.program.value) return this.unreadable(T.unreadFront);
        reading.name.uncertain ||= glare.name;
        reading.program.uncertain ||= glare.program;
        applyFront(draft, reading, edits);
      } else {
        const reading = await readBack(card, windows, this.engine);
        if (stale()) return;
        if (!reading.left.value && !reading.right.value) return this.unreadable(T.unreadBack);
        reading.left.uncertain ||= glare.code;
        reading.right.uncertain ||= glare.code;
        applyBack(draft, reading, edits);
      }
      if (glare.name || glare.program || glare.code) this.notice = { text: T.glareSeen, tone: 'warn' };
      // Staff may have moved on (manual entry) while this was being read.
      if (this.step === side) this.step = nextStep(draft);
    } catch {
      if (!stale()) this.unreadable(T.ocrError);
    } finally {
      // Release the image as soon as it has been read or discarded.
      card = { data: new Uint8ClampedArray(), width: 0, height: 0 };
      if (this.reading === draft.id) {
        this.reading = null;
        this.render();
        if (draft === this.draft) {
          this.focusNext();
          this.maybeAutoSave();
        }
      }
    }
  }

  private scheduleAutoSave(): void {
    clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = setTimeout(() => this.maybeAutoSave(), 800);
  }

  /**
   * Saves by itself only when the two numbers agree, as `left = first × 65536 + second`, and
   * nothing else needs a look: name and programme filled and not marked, no pairing warning.
   * Numbers that disagree never save until staff fix them.
   */
  private maybeAutoSave(): void {
    clearTimeout(this.autoSaveTimer);
    const { draft } = this;
    if (!this.autoSaveOn || this.step !== 'review' || this.reading === draft.id || this.saving === draft.id) return;
    if (!canSave(draft) || this.duplicatePending || draft.uncertainKey || this.calibrating) return;
    if (consistency(draft.values.left, draft.values.right) !== 'match') return;
    if (draft.flags.has('name') || draft.flags.has('program') || draft.pairingWarning) {
      this.say(T.autoSave.checkFields, 'warn');
      return;
    }
    // A name or programme still being typed is not finished.
    if (document.activeElement === this.inputs.name || document.activeElement === this.inputs.program) return;
    // Signing in needs a click, so a signed-out station waits for the button.
    if (!this.adapter.signedIn) {
      this.say(T.autoSave.signIn, 'warn');
      return;
    }
    void this.save();
  }

  private unreadable(message: string): void {
    this.sound.error();
    this.notice = { text: message, tone: 'warn' };
  }

  private focusNext(): void {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.type === 'text') return;
    if (this.step !== 'review') {
      this.stage.focus();
      return;
    }
    const flagged = (['name', 'program', 'left', 'right'] as const).find((f) => this.draft.flags.has(f));
    if (flagged) this.inputs[flagged].focus();
    else if (canSave(this.draft) && !this.draft.pairingWarning && !this.mismatch()) this.saveButton.focus();
  }

  private retake(side: Side): void {
    this.step = side;
    this.held = false;
    this.notice = null;
    this.duplicatePending = '';
    this.render();
    this.stage.focus();
  }

  private restart(): void {
    clearTimeout(this.autoSaveTimer);
    this.draft = newDraft(++this.draftSequence);
    this.step = 'front';
    this.reading = null;
    this.duplicatePending = '';
    this.held = false;
    this.notice = null;
    this.render();
    this.stage.focus();
  }

  // ---------------------------------------------------------------- saving

  private async signIn(): Promise<void> {
    const result = await this.adapter.signIn();
    if (result === 'ok') this.say(T.notice.signedIn, 'ok');
    else if (result === 'failed') this.say(T.notice.signInFailed, 'bad');
    else this.say(T.notice[result], 'bad');
  }

  private async save(): Promise<void> {
    const draft = this.draft;
    if (!canSave(draft) || this.saving === draft.id || this.reading === draft.id) return;
    // Sign-in must start inside this click; saving needs a second, explicit press.
    if (!this.adapter.signedIn) return this.signIn();
    const payload = buildPayload(draft);
    const key = JSON.stringify(payload);
    const reviewed = this.duplicatePending === key;
    this.saving = draft.id;
    this.notice = null;
    this.render();
    let status: SaveStatus;
    try {
      status = await this.adapter.save(payload, reviewed);
    } catch {
      status = 'uncertain';
    }
    if (this.saving === draft.id) this.saving = null;
    this.finishSave(draft, payload.name, key, status);
  }

  /** A late answer updates totals and messages, never a newer student's record. */
  private finishSave(draft: Draft, name: string, key: string, status: SaveStatus): void {
    const current = draft === this.draft;
    const stored = status === 'saved' || status === 'already_saved' || status === 'already_saved_other_format';
    if (stored) {
      const recovered = status !== 'saved' && draft.uncertainKey === key;
      if (status === 'saved') this.stats.saved(draft, performance.now());
      else if (recovered) this.stats.recovered++;
      else this.stats.duplicates++;
      if (status === 'saved' || recovered) this.sound.success();
      else this.sound.error();
      if (current) this.restart();
      if (status === 'saved') {
        this.say(this.adapter.kind === 'mock' ? T.notice.savedMock(name) : T.notice.saved(name), 'ok');
      } else {
        this.say(recovered ? T.notice.recovered : T.notice[status], recovered ? 'ok' : 'warn');
      }
      return;
    }
    this.sound.error();
    if (status === 'conflict') this.stats.duplicates++;
    if (!current) {
      this.say(T.notice.previousFailed(name), 'bad');
      return;
    }
    if (status === 'possible_duplicate') this.duplicatePending = key;
    if (status === 'uncertain') draft.uncertainKey = key;
    this.say(T.notice[status], status === 'possible_duplicate' || status === 'uncertain' ? 'warn' : 'bad');
    this.saveButton.focus();
  }

  private say(text: string, tone: Tone): void {
    this.notice = { text, tone };
    this.render();
  }

  // ---------------------------------------------------------------- rendering

  private mismatch(): boolean {
    return consistency(this.draft.values.left, this.draft.values.right) === 'mismatch';
  }

  private render(): void {
    const { draft } = this;
    const busy = this.saving === draft.id;

    document.body.dataset.busy = this.reading === draft.id ? 'reading' : busy ? 'saving' : '';
    $('statRegistered').textContent = String(this.stats.registered);
    $('statDuplicates').textContent = String(this.stats.duplicates);
    $('statRetries').textContent = String(this.stats.retries);
    const average = this.stats.averageSeconds;
    $('statAverage').textContent = average === null ? '—' : `${average.toFixed(1)} ${T.stats.seconds}`;
    $('ocrStatus').textContent = this.ocrState;
    $('muteButton').textContent = this.sound.muted ? T.unmute : T.mute;
    $('muteButton').setAttribute('aria-pressed', String(this.sound.muted));
    const auth = $('authButton');
    auth.hidden = this.adapter.kind === 'mock';
    auth.textContent = this.adapter.signedIn ? T.signOut : T.signIn;
    const banner = $('modeBanner');
    banner.hidden = this.adapter.kind !== 'mock';
    banner.textContent = T.mockBanner;

    this.renderCamera();

    $('stepFront').className = this.step === 'front' ? 'current' : draft.hasFront ? 'done' : '';
    $('stepBack').className = this.step === 'back' ? 'current' : draft.hasBack ? 'done' : '';
    $('stepReview').className = this.step === 'review' ? 'current' : '';
    this.renderInstruction();

    for (const [field, input] of Object.entries(this.inputs) as [FieldName, HTMLInputElement][]) {
      if (input.value !== draft.values[field]) input.value = draft.values[field];
      input.disabled = busy;
    }
    const flag = (id: string, field: FieldName) => {
      const flagged = draft.flags.has(field);
      $(id).classList.toggle('flagged', flagged);
      $(id).querySelector('em')!.textContent = flagged ? T.check : '';
    };
    flag('fieldName', 'name');
    flag('fieldProgram', 'program');
    flag('fieldLeft', 'left');
    flag('fieldRight', 'right');
    for (const side of ['left', 'right'] as const) {
      const button = $(`${side}Alt`);
      button.hidden = !draft.alt[side];
      button.textContent = draft.alt[side] ? T.otherReading(draft.alt[side]) : '';
    }

    const agreement = consistency(draft.values.left, draft.values.right);
    const note = $('consistency');
    note.hidden = agreement === 'unknown';
    note.className = `consistency ${agreement}`;
    note.textContent = agreement === 'match' ? T.match : agreement === 'mismatch' ? T.mismatch : '';
    const pairing = $('pairing');
    pairing.hidden = !draft.pairingWarning;
    pairing.textContent = T.pairing;

    $('sumName').textContent = draft.values.name.trim() || T.notSet;
    $('sumProgram').textContent = draft.values.program.trim() || T.notSet;
    $('sumLeft').textContent = draft.values.left.trim() || T.notSet;
    $('sumRight').textContent = draft.values.right.trim() || T.notSet;

    const notice = $('notice');
    notice.hidden = !this.notice;
    notice.className = `notice ${this.notice?.tone ?? ''}`;
    notice.textContent = this.notice?.text ?? '';

    const payloadKey = this.duplicatePending ? JSON.stringify(buildPayload(draft)) : '';
    this.saveButton.disabled = !canSave(draft) || busy || this.reading === draft.id;
    this.saveButton.textContent =
      this.duplicatePending && payloadKey === this.duplicatePending ? T.confirmSave
      : draft.uncertainKey ? T.retry
      : T.save;
    for (const id of ['retakeFront', 'retakeBack', 'manualButton']) {
      $<HTMLButtonElement>(id).disabled = busy || (id !== 'manualButton' && this.reading === draft.id);
    }
    this.renderCapture();
    this.drawPreview();
  }

  private renderCapture(): void {
    const button = $<HTMLButtonElement>('captureButton');
    button.textContent = this.step === 'back' ? T.captureBack : T.captureFront;
    button.disabled = this.step === 'review' || this.calibrating || !this.camera.fresh
      || this.reading === this.draft.id || this.saving === this.draft.id;
  }

  private renderInstruction(): void {
    const { draft } = this;
    const text = T.instruction;
    let line: string;
    if (this.calibrating) line = text.calibrate;
    else if (this.saving === draft.id) line = text.saving;
    else if (this.reading === draft.id) line = text.reading;
    else if (this.held) line = text.held;
    else if (this.step === 'review') {
      const complete = draft.values.name.trim() && draft.values.program.trim();
      line = !complete || !draft.values.left.trim() || !draft.values.right.trim() ? text.fill : text.review;
    } else if (this.camera.status !== 'live') line = text.off;
    else if (this.autoOn) line = this.step === 'front' ? text.frontAuto : text.backAuto;
    else line = text[this.step];
    const element = $('instruction');
    if (element.textContent !== line) element.textContent = line;
  }

  private renderCamera(): void {
    const { camera } = this;
    const active = camera.status === 'live' || camera.status === 'starting';
    $('cameraButton').textContent = active ? 'კამერის გამორთვა' : 'კამერის ჩართვა';
    $('cameraButton').className = active ? '' : 'primary';

    const select = $<HTMLSelectElement>('cameraSelect');
    const key = camera.devices.map((d) => `${d.id}|${d.label}`).join('\n');
    if (key !== this.deviceKey) {
      this.deviceKey = key;
      select.replaceChildren(new Option(T.noDevices, ''), ...camera.devices.filter((d) => d.id).map((d) => new Option(d.label, d.id)));
    }
    select.value = active ? camera.activeId : this.config.deviceId;
    if (select.selectedIndex < 0) select.value = '';

    const resolution = $<HTMLSelectElement>('resolutionSelect');
    resolution.value = this.config.resolution;
    const max = camera.maxSize;
    const need = { '720p': 1280, '1080p': 1920, '4k': 3840 } as Record<string, number>;
    for (const option of resolution.options) {
      option.disabled = Boolean(max && need[option.value] && need[option.value]! > Math.max(max.width, max.height));
    }

    const status = $('cameraStatus');
    const parts: string[] = [];
    if (camera.status === 'live') {
      parts.push(T.cameraLive(camera.activeLabel, camera.size.w, camera.size.h));
      if (camera.substituted) parts.push(T.substituted);
      if (this.guideNeedsCheck()) parts.push(T.checkGuide);
    } else if (camera.status === 'error') parts.push(T.errors[camera.error ?? 'failed']);
    else parts.push(camera.status === 'starting' ? T.cameraStarting : this.backgrounded ? T.backgrounded : T.cameraOff);
    status.textContent = parts.join(' · ');
    status.classList.toggle('bad', camera.status === 'error' || camera.substituted || this.guideNeedsCheck());

    const message = $('stageMessage');
    message.textContent =
      camera.status === 'live' ? ''
      : camera.status === 'error' ? `${T.errors[camera.error ?? 'failed']} ${T.externalHint}`
      : camera.status === 'starting' ? T.cameraStarting
      : this.backgrounded ? T.backgrounded
      : `${T.cameraOff}. ${T.externalHint}`;

    $<HTMLInputElement>('zoomRange').value = String(this.config.zoom);
    $<HTMLInputElement>('autoToggle').checked = this.autoOn;
    $<HTMLInputElement>('autoSaveToggle').checked = this.autoSaveOn;
    $('calibration').hidden = !this.calibrating;
    $('calibrateButton').setAttribute('aria-expanded', String(this.calibrating));
    $('calFront').classList.toggle('primary', this.calibrationSide === 'front');
    $('calBack').classList.toggle('primary', this.calibrationSide === 'back');
  }

  private renderControls(): void {
    const box = $('deviceControls');
    box.replaceChildren(...this.camera.controls().map((control) => this.controlElement(control)));
  }

  private controlElement(control: Control): HTMLElement {
    const label = document.createElement('label');
    label.className = 'inline';
    label.append(T.controls[control.name]);
    const input = control.options ? document.createElement('select') : document.createElement('input');
    if (input instanceof HTMLSelectElement) input.append(...control.options!.map((o) => new Option(o, o)));
    else {
      input.type = 'range';
      Object.assign(input, { min: String(control.range!.min), max: String(control.range!.max), step: String(control.range!.step) });
    }
    if (control.value !== undefined) input.value = String(control.value);
    input.addEventListener('change', async () => {
      const value = control.options ? input.value : Number(input.value);
      if (await this.camera.apply(control.name, value)) {
        this.config.controls[control.name] = value;
        this.persist();
      }
    });
    label.append(input);
    return label;
  }

  private drawPreview(): void {
    const live = this.camera.status === 'live' && this.camera.size.w > 0;
    const side: Side | null = !live ? null : this.calibrating ? this.calibrationSide : this.step === 'review' ? null : this.step;
    this.video.style.visibility = live ? 'visible' : 'hidden';
    this.preview.draw({
      native: live ? this.camera.size : { w: 0, h: 0 },
      rotation: this.config.rotation,
      zoom: this.config.zoom,
      side,
      guide: side ? this.guideFor(side) : null,
      windows: this.config.windows,
      calibrating: this.calibrating,
    });
  }

  private showQuality(message: string | null, progress: number): void {
    const quality = $('quality');
    quality.hidden = !message;
    if (message && quality.textContent !== message) quality.textContent = message;
    const hold = $('holdBar');
    hold.hidden = !progress;
    (hold.firstElementChild as HTMLElement).style.width = `${progress * 100}%`;
  }

  private renderStation(): void {
    const s = this.stats.station;
    $('stationText').textContent = [
      T.stationSummary(s.cards, s.retries, s.cards ? s.ms / s.cards / 1000 : null),
      T.stationRow(T.stationLabels.name, s.name.exact, s.name.total),
      T.stationRow(T.stationLabels.program, s.program.exact, s.program.total),
      T.stationRow(T.stationLabels.code, s.code.exact, s.code.total),
      `${T.stats.recovered}: ${this.stats.recovered}`,
    ].join('\n');
  }
}
