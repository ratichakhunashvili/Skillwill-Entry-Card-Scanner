/**
 * The only thing this app writes to disk: non-sensitive camera setup.
 * Every value is copied field by field, so nothing else can slip in.
 */
import type { ControlName, Resolution } from '../camera/manager';
import type { Rect, Rotation } from '../vision/geometry';
import { defaultWindows, type Windows } from '../vision/layout';

export const STORAGE_KEY = 'skillwill-scanner.camera.v1';

export interface CameraConfig {
  deviceId: string;
  deviceLabel: string;
  resolution: Resolution;
  rotation: Rotation;
  guides: { front: Rect | null; back: Rect | null };
  windows: Windows;
  zoom: number;
  sharpnessMin: number | null;
  controls: Partial<Record<ControlName, string | number>>;
  /** The input and frame the guides were fitted on. */
  calibratedFor: { deviceId: string; width: number; height: number; rotation: Rotation } | null;
}

export function defaultConfig(): CameraConfig {
  return {
    deviceId: '', deviceLabel: '', resolution: '1080p', rotation: 0,
    guides: { front: null, back: null }, windows: defaultWindows(), zoom: 1,
    sharpnessMin: null, controls: {}, calibratedFor: null,
  };
}

type Unknown = Record<string, unknown>;
const object = (v: unknown): Unknown => (v && typeof v === 'object' ? (v as Unknown) : {});
const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '');
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const rotation = (v: unknown): Rotation => (v === 90 || v === 180 || v === 270 ? v : 0);

function rect(v: unknown): Rect | null {
  const r = object(v);
  if (![r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  return { x: num(r.x, 0, 1, 0), y: num(r.y, 0, 1, 0), w: num(r.w, 0.02, 1, 1), h: num(r.h, 0.02, 1, 1) };
}

function isOldNameWindow(r: Rect | null): boolean {
  return r !== null && Math.abs(r.x - 0.05) < 1e-6 && Math.abs(r.w - 0.92) < 1e-6
    && Math.abs(r.y - 0.36) < 1e-6 && Math.abs(r.h - 0.09) < 1e-6;
}

function isOldCodeWindow(r: Rect | null): boolean {
  return r !== null && Math.abs(r.x - 0.27) < 1e-6 && Math.abs(r.w - 0.72) < 1e-6
    && Math.abs(r.y - 0.87) < 1e-6 && Math.abs(r.h - 0.12) < 1e-6;
}

export function sanitize(input: unknown): CameraConfig {
  const v = object(input);
  const base = defaultConfig();
  const guides = object(v.guides);
  const windows = object(v.windows);
  const controls = object(v.controls);
  const calibrated = object(v.calibratedFor);
  const out: CameraConfig = {
    deviceId: text(v.deviceId),
    deviceLabel: text(v.deviceLabel),
    resolution: (['auto', '720p', '1080p', '4k'] as const).find((r) => r === v.resolution) ?? base.resolution,
    rotation: rotation(v.rotation),
    guides: { front: rect(guides.front), back: rect(guides.back) },
    windows: {
      name: isOldNameWindow(rect(windows.name)) ? base.windows.name : rect(windows.name) ?? base.windows.name,
      program: rect(windows.program) ?? base.windows.program,
      // A setup saved with the earlier, narrower default moves to the new one.
      code: isOldCodeWindow(rect(windows.code)) ? base.windows.code : rect(windows.code) ?? base.windows.code,
    },
    zoom: num(v.zoom, 1, 4, 1),
    sharpnessMin: typeof v.sharpnessMin === 'number' ? num(v.sharpnessMin, 0.02, 0.9, 0.14) : null,
    controls: {},
    calibratedFor: typeof calibrated.width === 'number'
      ? {
          deviceId: text(calibrated.deviceId),
          width: num(calibrated.width, 0, 20000, 0),
          height: num(calibrated.height, 0, 20000, 0),
          rotation: rotation(calibrated.rotation),
        }
      : null,
  };
  for (const name of ['focusMode', 'exposureMode'] as const) {
    if (typeof controls[name] === 'string') out.controls[name] = text(controls[name]).slice(0, 30);
  }
  for (const name of ['focusDistance', 'exposureCompensation', 'zoom'] as const) {
    if (typeof controls[name] === 'number') out.controls[name] = num(controls[name], -1e6, 1e6, 0);
  }
  return out;
}

export function loadConfig(storage: Pick<Storage, 'getItem'>): CameraConfig {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : defaultConfig();
  } catch {
    return defaultConfig();
  }
}

export function saveConfig(storage: Pick<Storage, 'setItem'>, config: CameraConfig): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(sanitize(config)));
  } catch {
    // Storage blocked: the setup simply lasts for this session.
  }
}

export function resetConfig(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
}
