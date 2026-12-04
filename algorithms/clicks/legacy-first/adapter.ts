// Runs the first (27 Nov) click detector behind the same surface as the current ClickDetector, so the
// click tester and the pipeline can use it through ClickEngine. Detection logic is in detector.ts, untouched.
import { ClickDetector as FirstDetector } from './detector.ts';
import type { ClickModel as FirstLogistic } from './detector.ts';
import { CLICK_MODEL as FIRST_LOGISTIC } from './model.ts';
import type { ClickEvent, ClickProfile, ImuReading } from '../detector.ts';

/** Model entry for the first detector: a logistic side model plus its fixed noise-floor start-up. */
export interface FirstClickModel {
  kind: 'first';
  model: FirstLogistic | null;
  trainedOn: string[];
}

export const FIRST_MODEL: FirstClickModel = { kind: 'first', model: FIRST_LOGISTIC, trainedOn: FIRST_LOGISTIC?.trainedOn ?? [] };

export class FirstClickAdapter {
  private readonly det: FirstDetector;
  constructor(opts: { sampleRateHz: number; sensitivity?: number; model?: FirstClickModel }) {
    this.det = new FirstDetector({ sampleRateHz: opts.sampleRateHz, sensitivity: opts.sensitivity, model: (opts.model ?? FIRST_MODEL).model });
  }
  get fs(): number { return this.det.fs; }
  get sensitivity(): number { return this.det.sensitivity; }
  set sensitivity(v: number) { this.det.sensitivity = v; }
  get calibrating(): boolean { return this.det.calibrating; }
  get samplesSeen(): number { return this.det.samplesSeen; }
  calibrationProgress(): number { return this.det.calibrationProgress(); }
  noiseUnitG(): number | null { return this.det.noiseRms()?.acc5 ?? null; }
  threshold(): number { return this.det.threshold(); }
  recalibrate(): void { this.det.recalibrate(); }
  recent(seconds: number): { t: Float64Array; acc: Float64Array } {
    const r = this.det.recent(seconds);
    return { t: r.t, acc: r.acc5 };
  }
  // The first version had no Teach and no rejected-candidate output: both are accepted and ignored.
  setProfile(_p: ClickProfile | null): void { /* no Teach for this model */ }
  set rejectedEvents(_on: boolean) { /* not supported */ }
  step(s: ImuReading): ClickEvent | null {
    const e = this.det.step(s);
    return e ? { t: e.t, side: e.side, prob: e.prob, peakG: e.peakG, tapScore: NaN, accepted: true, features: e.features } : null;
  }
}
