// The click models the click tester can run. One detector code path; each model carries its own gate
// feature list, and the side decision is relative to a typical tap only when the model has a `ref`.
//   original   models/original.ts   frozen, 6 gate features, absolute side
//   tilt       models/tilt.ts       generated: npm run train:clicks -- --name=tilt --side=absolute
//   tilt-ref   models/tilt-ref.ts   generated: npm run train:clicks            (the default)
//   first      legacy-first/        the very first detector (27 Nov pm), own code and noise-floor start-up, no Teach
import type { AnyClickModel } from '../engine.ts';
import { FIRST_MODEL } from '../legacy-first/adapter.ts';
import { ORIGINAL_MODEL } from './original.ts';
import { TILT_MODEL } from './tilt.ts';
import { TILT_REF_MODEL } from './tilt-ref.ts';

export interface ClickModelInfo {
  id: string;
  label: string;
  desc: string;     // plain-language, what it changes for the mouse
  model: AnyClickModel;   // a first-kind model runs the old detector through legacy-first/adapter.ts
}

export const CLICK_MODELS: ClickModelInfo[] = [
  {
    id: 'original', label: 'Original', model: ORIGINAL_MODEL,
    desc: 'The first model (27 Nov). A tap is judged by its own shape and size only, so lifting or turning the hand can still pass as a click. Index or pinky is decided by absolute tap strength, so a harder or softer session can mix them up.',
  },
  {
    id: 'tilt', label: 'Tilt check', model: TILT_MODEL,
    desc: 'Original plus a tilt check: a tap leaves the hand angle alone, a lift, palm press or rotation turns it, so fewer false clicks while you move. Index or pinky is still decided by absolute tap strength.',
  },
  {
    id: 'tilt-ref', label: 'Tilt + typical tap', model: TILT_REF_MODEL,
    desc: 'Tilt check plus a typical tap: index or pinky is judged against how hard your normal tap is, so a harder or softer session shifts both fingers together. Teach sets your typical tap.',
  },
  {
    id: 'first', label: 'First (Nov 27 pm)', model: FIRST_MODEL,
    desc: 'The very first click detector, unchanged: it learns the noise level in the first 2.5 s, then needs a sharp, short tap of at least 5 times that noise; it has no tilt check, no Teach and no typical-tap correction.',
  },
];

export const DEFAULT_CLICK_MODEL_ID = 'tilt-ref';

export function clickModelById(id: string | null | undefined): ClickModelInfo {
  return CLICK_MODELS.find((m) => m.id === id) ?? CLICK_MODELS.find((m) => m.id === DEFAULT_CLICK_MODEL_ID)!;
}
