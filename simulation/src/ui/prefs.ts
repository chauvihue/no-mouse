// Settings the browser remembers between visits (localStorage). Everything else resets on reload.
// Kept to what depends on the person and their hardware: which motion model they test and how the
// sensor sits on their hand (No Mouse hybrid's forward axis).

import type { MotionModel, PipelineConfig } from '../../../algorithms/config.ts';

const KEY = 'wml-prefs';
const MODELS: MotionModel[] = ['stroke', 'integrate', 'segment', 'panning', 'hybrid'];

interface Prefs { motionModel?: MotionModel; hybForwardAxis?: [number, number, number] }

function read(): Prefs {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Prefs; } catch { return {}; }
}

/** Applies the remembered choices to the live config (invalid or missing entries are ignored). */
export function applyPrefs(c: PipelineConfig): MotionModel | undefined {
  const p = read();
  const motionModel = p.motionModel && MODELS.includes(p.motionModel) ? p.motionModel : undefined;
  if (motionModel) c.motionModel = motionModel;
  const a = p.hybForwardAxis;
  if (Array.isArray(a) && a.length === 3 && a.every(v => v === 0 || v === 1 || v === -1) && a.some(v => v !== 0)) {
    c.hybForwardAxis = [a[0], a[1], a[2]];
  }
  return motionModel;
}

export function savePref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(), [key]: value })); } catch { /* storage blocked: this page only */ }
}
