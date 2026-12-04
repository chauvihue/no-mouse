// Settings the browser remembers between visits (localStorage). Everything else resets on reload.
// Kept to what depends on the person and their hardware: which motion model they test and how the
// sensor sits on their hand (No Mouse hybrid's forward axis).

import type { MotionModel, PipelineConfig } from '../../../algorithms/config.ts';

const KEY = 'wml-prefs';
const MODELS: MotionModel[] = ['stroke', 'integrate', 'segment', 'hybrid', 'hybrid-tilt'];

interface Prefs { motionModel?: MotionModel; hybForwardAxis?: [number, number, number] }

function read(): Prefs {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs; } catch { return {}; }
}

/** The lab's starting choices when this browser has none saved: the No Mouse tilt model, and forward =
 *  sensor −x for the sensor mounted rotated 90° from the team's (Ash branch). The algorithm defaults
 *  in config.ts stay as they are, so the headless checks and benchmarks are unaffected. */
const LAB_DEFAULTS: Prefs = { motionModel: 'hybrid-tilt', hybForwardAxis: [-1, 0, 0] };

/** Applies the remembered choices to the live config (falling back to LAB_DEFAULTS; invalid entries are ignored). */
export function applyPrefs(c: PipelineConfig): void {
  const p = { ...LAB_DEFAULTS, ...read() };
  if (p.motionModel && MODELS.includes(p.motionModel)) c.motionModel = p.motionModel;
  const a = p.hybForwardAxis;
  if (Array.isArray(a) && a.length === 3 && a.every(v => v === 0 || v === 1 || v === -1) && a.some(v => v !== 0)) {
    c.hybForwardAxis = [a[0], a[1], a[2]];
  }
}

export function savePref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(), [key]: value })); } catch { /* storage blocked: this page only */ }
}
