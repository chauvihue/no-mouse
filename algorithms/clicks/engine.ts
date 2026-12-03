// The live feed of the click detector, without any DOM: what the click tester does with the readings that
// arrive from the serial port. The detector is created on the first reading, with the measured board rate
// (the pipeline's rate probe), the sensitivity and the personal profile in force at that moment. Every
// reading goes in, in order, with its own device timestamp; nothing is resampled, batched or corrected.
// A model is either a standard ClickModel (detector.ts) or the first detector (legacy-first/adapter.ts);
// both are driven through ClickDetectorLike.

import { ClickDetector } from './detector.ts';
import type { ClickEvent, ClickModel, ClickProfile, ImuReading } from './detector.ts';
import { FirstClickAdapter } from './legacy-first/adapter.ts';
import type { FirstClickModel } from './legacy-first/adapter.ts';

export type AnyClickModel = ClickModel | FirstClickModel;

/** What the tester, the pipeline and the engine use of a detector. */
export interface ClickDetectorLike {
  readonly fs: number;
  sensitivity: number;
  readonly calibrating: boolean;
  calibrationProgress(): number;
  noiseUnitG(): number | null;
  threshold(): number;
  recalibrate(): void;
  recent(seconds: number): { t: Float64Array; acc: Float64Array };
  setProfile(p: ClickProfile | null): void;
  rejectedEvents: boolean;
  step(s: ImuReading): ClickEvent | null;
}

export const isFirstModel = (m: AnyClickModel | null | undefined): m is FirstClickModel => !!m && 'kind' in m && m.kind === 'first';
/** Teach only exists for the standard models. */
export const canTeach = (m: AnyClickModel | null | undefined): boolean => !isFirstModel(m);

export function createClickDetector(opts: { sampleRateHz: number; sensitivity?: number; profile?: ClickProfile | null; model?: AnyClickModel | null; emitRejected?: boolean }): ClickDetectorLike {
  if (isFirstModel(opts.model)) return new FirstClickAdapter({ sampleRateHz: opts.sampleRateHz, sensitivity: opts.sensitivity, model: opts.model });
  return new ClickDetector({ sampleRateHz: opts.sampleRateHz, sensitivity: opts.sensitivity, profile: opts.profile, model: opts.model as ClickModel | null | undefined, emitRejected: opts.emitRejected });
}

export class ClickEngine {
  det: ClickDetectorLike | null = null;
  sensitivity: number;
  profile: ClickProfile | null;
  private readonly model: AnyClickModel | null | undefined;

  constructor(opts: { sensitivity?: number; profile?: ClickProfile | null; model?: AnyClickModel | null } = {}) {
    this.sensitivity = opts.sensitivity ?? 1;
    this.profile = opts.profile ?? null;
    this.model = opts.model;
  }

  /** Drops the detector: the next reading starts a new one (new noise estimate). */
  reset(): void { this.det = null; }

  setSensitivity(v: number): void {
    this.sensitivity = v;
    if (this.det) this.det.sensitivity = v;
  }

  setProfile(p: ClickProfile | null): void {
    this.profile = p;
    this.det?.setProfile(p);
  }

  /** One live reading; rateHz is the measured board rate. Returns a confirmed tap, or null. */
  feed(s: ImuReading, rateHz: number): ClickEvent | null {
    if (!(rateHz > 0)) return null;
    this.det ??= createClickDetector({ sampleRateHz: rateHz, sensitivity: this.sensitivity, profile: this.profile, model: this.model });
    return this.det.step(s);
  }
}
