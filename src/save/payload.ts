import type { Draft } from '../flow/draft';
import type { Payload } from './types';

const tidy = (value: string) => value.normalize('NFC').replace(/\s+/g, ' ').trim();

/** A fresh object with the four reviewed strings and nothing else. */
export function buildPayload(draft: Draft): Payload {
  return {
    name: tidy(draft.values.name), program: tidy(draft.values.program),
    left: tidy(draft.values.left), right: tidy(draft.values.right),
  };
}
