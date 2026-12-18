/** The student record being worked on. Lives in memory only. */
import type { BackReading } from '../ocr/back';
import type { FrontReading } from '../ocr/front';

export type Step = 'front' | 'back' | 'review';
export type FieldName = 'name' | 'program' | 'left' | 'right';

export interface Draft {
  id: number;
  values: Record<FieldName, string>;
  alt: { left: string; right: string };
  flags: Set<FieldName>;
  hasFront: boolean;
  hasBack: boolean;
  /** The name changed after the back was read: confirm both belong to one student. */
  pairingWarning: boolean;
  /** Unedited readings, used only for station accuracy totals. */
  raw: Partial<Record<FieldName, string>>;
  startedAt: number | null;
  /** Captures beyond the first for either side. */
  retries: number;
  captured: { front: boolean; back: boolean };
  /** The record that was sent when no answer came back, or empty. */
  uncertainKey: string;
  edits: Record<FieldName, number>;
}

const blank = <T>(value: T): Record<FieldName, T> =>
  ({ name: value, program: value, left: value, right: value });

export function newDraft(id: number): Draft {
  return {
    id,
    values: blank(''),
    alt: { left: '', right: '' },
    flags: new Set(),
    hasFront: false,
    hasBack: false,
    pairingWarning: false,
    raw: {},
    startedAt: null,
    retries: 0,
    captured: { front: false, back: false },
    uncertainKey: '',
    edits: blank(0),
  };
}

export function edit(draft: Draft, field: FieldName, value: string): void {
  draft.values[field] = value;
  draft.edits[field]++;
  draft.flags.delete(field);
  if (field === 'name' || field === 'program') draft.pairingWarning = false;
}

/** Applies a reading, leaving alone any field staff typed into after the capture. */
function apply(draft: Draft, field: FieldName, value: string, uncertain: boolean, editsAtCapture: number): void {
  draft.raw[field] = value;
  if (draft.edits[field] !== editsAtCapture) return;
  draft.values[field] = value;
  if (uncertain) draft.flags.add(field);
  else draft.flags.delete(field);
}

export function applyFront(draft: Draft, reading: FrontReading, edits: Draft['edits']): void {
  const previousName = draft.values.name.trim();
  apply(draft, 'name', reading.name.value, reading.name.uncertain, edits.name);
  apply(draft, 'program', reading.program.value, reading.program.uncertain, edits.program);
  draft.pairingWarning = draft.hasBack && Boolean(previousName) && previousName !== draft.values.name.trim();
  draft.hasFront = true;
}

export function applyBack(draft: Draft, reading: BackReading, edits: Draft['edits']): void {
  for (const side of ['left', 'right'] as const) {
    apply(draft, side, reading[side].value, reading[side].uncertain, edits[side]);
    draft.alt[side] = reading[side].alt;
  }
  draft.hasBack = true;
}

export function nextStep(draft: Draft): Step {
  return !draft.hasFront ? 'front' : !draft.hasBack ? 'back' : 'review';
}

export function canSave(draft: Draft): boolean {
  return Boolean(
    draft.values.name.trim() && draft.values.program.trim() && draft.values.left.trim() && draft.values.right.trim(),
  );
}
