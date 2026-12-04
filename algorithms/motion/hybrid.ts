// Hybrid motion (motionModel 'hybrid'): a port of the No Mouse firmware (src/ in the repo root,
// Hybrid mode), so the same method can be watched, recorded and replayed in the browser.
//
//   left/right   = gyro yaw rate about the vertical: with the elbow planted, a sideways slide
//                  swings the forearm, and the gyro measures that rotation without drift.
//   forward/back = stroke-gated accelerometer velocity: each push is one stroke, integrated ONCE
//                  to velocity, with its direction locked so the slowdown can't reverse the cursor.
//   gravity      = learned while still, carried by the gyro alone while moving.
//
// Line-by-line with the firmware: motion_frontend.cpp (MotionFrontend), stroke_detector.cpp
// (StrokeDetector), pointer_mapper.cpp (Hybrid branch) and one_euro.h. Settings are the hyb* fields
// of PipelineConfig, defaulting to the firmware's config.h; counts of samples there (the firmware
// runs at 500 Hz) are times here, so the behaviour is the same at the browser's 1 kHz.
// Keep the two in step: a change to one should be made to the other.

import type { PipelineConfig } from '../config.ts';
import { DEG, G } from '../shared/math.ts';
import type { Vec3 } from '../shared/math.ts';

export type HybridStrokeState = 'idle' | 'stroke' | 'settle';

const WIN_CAP = 1024; // stillness window buffer (samples); hybStillWindowMs at 1 kHz is 64

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3) => Math.sqrt(dot(a, a));
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
function cross(a: Vec3, b: Vec3, out: Vec3): Vec3 {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}
/** a / |a| into out, or the fallback if a is ~0 (firmware normalized()). */
function normalizeInto(a: Vec3, out: Vec3, fallback: Vec3): Vec3 {
  const n = norm(a);
  if (n > 1e-6) { out[0] = a[0] / n; out[1] = a[1] / n; out[2] = a[2] / n; }
  else { out[0] = fallback[0]; out[1] = fallback[1]; out[2] = fallback[2]; }
  return out;
}

/** 1-euro filter (Casiez, Roussel & Vogel, CHI 2012), as in the firmware's one_euro.h. */
class OneEuro {
  private x = 0; private dx = 0; private init = false;
  reset(): void { this.init = false; }
  filter(v: number, dt: number, minCut: number, beta: number, dCut: number): number {
    if (dt <= 0) return v;
    if (!this.init) { this.x = v; this.dx = 0; this.init = true; return v; }
    const alpha = (fc: number) => 1 / (1 + 1 / (2 * Math.PI * fc) / dt);
    this.dx += alpha(dCut) * ((v - this.x) / dt - this.dx);
    this.x += alpha(minCut + beta * Math.abs(this.dx)) * (v - this.x);
    return this.x;
  }
}

/**
 * Stroke detector (forward/back), firmware stroke_detector.cpp. Vectors are (x right, y forward);
 * in Hybrid mode only y is fed, so x stays 0.
 *   idle   : velocity 0. A stroke starts when |a| > hybAStartG for hybStartMs.
 *   stroke : v += a·dt (trapezoid). Output = max(v·dir, 0)·dir, so the slowdown at the end can only
 *            slow the cursor, never reverse it. Ends when speed < hybVEnd (after hybTMinS), when the
 *            hand is still, or at hybTMaxS.
 *   settle : velocity 0. Reverse strokes blocked until still or hybSettleMaxS passes.
 */
class HybridStroke {
  state: HybridStrokeState = 'idle';
  readonly vOut: [number, number] = [0, 0];
  private v = [0, 0]; private dir = [0, 0]; private lastDir = [0, 0];
  private aPrev = [0, 0]; private pendV = [0, 0];
  private startCount = 0; private t = 0; private settleT = 0;
  /** The last stroke hit hybTMaxS: a real push is never that long, so it was gravity error. */
  private lockedUntilStill = false;

  reset(): void {
    this.state = 'idle';
    this.v[0] = this.v[1] = this.vOut[0] = this.vOut[1] = 0;
    this.dir[0] = this.dir[1] = this.aPrev[0] = this.aPrev[1] = this.pendV[0] = this.pendV[1] = 0;
    this.startCount = 0; this.t = 0; this.settleT = 0;
    this.lockedUntilStill = false;
  }

  private start(t0: number): void {
    const m = Math.hypot(this.pendV[0], this.pendV[1]);
    if (m > 1e-6) { this.dir[0] = this.pendV[0] / m; this.dir[1] = this.pendV[1] / m; }
    else { this.dir[0] = 0; this.dir[1] = 1; }
    this.v[0] = this.pendV[0]; this.v[1] = this.pendV[1];
    this.t = t0;
    this.state = 'stroke';
  }

  update(rawX: number, rawY: number, still: boolean, omegaDps: number, allowStart: boolean, impact: boolean, dt: number, c: PipelineConfig): void {
    // soft deadband: shrink the vector by hybADeadbandG, zero if smaller
    const db = c.hybADeadbandG * G;
    const m = Math.hypot(rawX, rawY);
    const f = m <= db ? 0 : (m - db) / m;
    const ax = rawX * f, ay = rawY * f;
    const aStart = c.hybAStartG * G;
    const startN = Math.max(1, Math.round(c.hybStartMs * c.sampleRateHz / 1000));

    if (still) this.lockedUntilStill = false;
    if (impact) {
      // lab addition: a hard sideways jolt (a quick slide stopping) is not a push: drop the stroke
      // and ignore the ringing that follows until the hand is still
      if (this.state === 'stroke') { this.v[0] = this.v[1] = 0; this.settleT = 0; this.state = 'settle'; }
      this.vOut[0] = this.vOut[1] = 0;
      this.startCount = 0; this.pendV[0] = this.pendV[1] = 0;
      this.lockedUntilStill = true;
    }
    if (this.lockedUntilStill) allowStart = false;

    switch (this.state) {
      case 'idle': {
        this.vOut[0] = this.vOut[1] = 0;
        if (still || !allowStart) { this.startCount = 0; this.pendV[0] = this.pendV[1] = 0; break; }
        if (m > aStart) {
          this.startCount++;
          this.pendV[0] += ax * dt; this.pendV[1] += ay * dt; // keep the velocity built up while confirming
        } else { this.startCount = 0; this.pendV[0] = this.pendV[1] = 0; }
        if (this.startCount >= startN) {
          this.start(this.startCount * dt);
          this.startCount = 0; this.pendV[0] = this.pendV[1] = 0;
          this.aPrev[0] = ax; this.aPrev[1] = ay;
        }
        break;
      }
      case 'stroke': {
        if (omegaDps < c.hybRotGateDps) { // fast wrist rotation corrupts accel
          this.v[0] += (ax + this.aPrev[0]) * 0.5 * dt; // trapezoid
          this.v[1] += (ay + this.aPrev[1]) * 0.5 * dt;
        }
        this.aPrev[0] = ax; this.aPrev[1] = ay;
        if (c.hybVelLeakTauS > 0) { const k = 1 - dt / c.hybVelLeakTauS; this.v[0] *= k; this.v[1] *= k; }
        this.t += dt;
        let s = this.v[0] * this.dir[0] + this.v[1] * this.dir[1]; // speed along the locked direction
        if (s < 0) s = 0;
        if (s > c.hybVMax) s = c.hybVMax;
        this.vOut[0] = this.dir[0] * s; this.vOut[1] = this.dir[1] * s;
        const ended = (this.t > c.hybTMinS && s < c.hybVEnd) || still || this.t > c.hybTMaxS;
        if (ended) {
          if (c.hybTimeoutNeedsStill && !still && this.t > c.hybTMaxS) this.lockedUntilStill = true;
          this.lastDir[0] = this.dir[0]; this.lastDir[1] = this.dir[1];
          this.v[0] = this.v[1] = this.vOut[0] = this.vOut[1] = 0;
          this.settleT = 0;
          this.state = 'settle';
        }
        break;
      }
      case 'settle': {
        this.vOut[0] = this.vOut[1] = 0;
        this.settleT += dt;
        if (still || this.settleT > c.hybSettleMaxS) {
          this.state = 'idle'; this.startCount = 0; this.pendV[0] = this.pendV[1] = 0;
          break;
        }
        // an immediate follow-up push in the SAME direction only
        if (allowStart && rawX * this.lastDir[0] + rawY * this.lastDir[1] > aStart) {
          this.startCount++;
          this.pendV[0] += ax * dt; this.pendV[1] += ay * dt;
          if (this.startCount >= startN) {
            this.start(this.startCount * dt);
            this.startCount = 0; this.pendV[0] = this.pendV[1] = 0;
            this.aPrev[0] = ax; this.aPrev[1] = ay;
          }
        } else { this.startCount = 0; this.pendV[0] = this.pendV[1] = 0; }
        break;
      }
    }
  }
}

/** The firmware's MotionFrontend + StrokeDetector + PointerMapper (Hybrid) in one object. */
export class HybridTracker {
  /** Cursor rate, px/s on a laptop screen (x right, y down), after the 1-euro filter. */
  readonly rate: [number, number] = [0, 0];
  /** Hand velocity estimate, m/s (x right, y forward): x from yaw rate × hybForearmRadiusM, y from the stroke. */
  readonly vel: [number, number] = [0, 0];
  still = true;
  yawDps = 0;        // about world-up, + = hand turning LEFT
  pitchDownDps = 0;  // about the hand-left axis, + = fingertips tipping DOWN
  aFwd = 0;          // m/s², toward the fingertips (horizontal)
  aLeft = 0;         // m/s², to the hand's left (horizontal)
  readonly stroke = new HybridStroke();

  private gyroBias: Vec3 = [0, 0, 0];
  private gBody: Vec3 = [0, 0, 1];
  private gMag = 1;
  private up: Vec3 = [0, 0, 1]; private fwd: Vec3 = [1, 0, 0]; private left: Vec3 = [0, 1, 0];
  private win = new Float64Array(WIN_CAP);
  private winIdx = 0; private winFill = 0; private winN = 0;
  private winSum = 0; private winSumSq = 0;
  private stillCount = 0;
  private aFwdLpf = 0; private aLeftLpf = 0;
  private fx = new OneEuro(); private fy = new OneEuro();
  private t1: Vec3 = [0, 0, 0]; private t2: Vec3 = [0, 0, 0]; private w: Vec3 = [0, 0, 0];

  /** Start from the calibration result: mean accel at rest (g, sensor frame) and the gyro bias (°/s). */
  reset(meanAccel: Vec3, gyroBias: Vec3, c: PipelineConfig): void {
    this.gyroBias[0] = gyroBias[0]; this.gyroBias[1] = gyroBias[1]; this.gyroBias[2] = gyroBias[2];
    this.gBody[0] = meanAccel[0]; this.gBody[1] = meanAccel[1]; this.gBody[2] = meanAccel[2];
    this.gMag = norm(this.gBody) || 1;
    this.up[0] = 0; this.up[1] = 0; this.up[2] = 1;
    this.fwd[0] = 1; this.fwd[1] = 0; this.fwd[2] = 0;
    this.rebuildHeading(c);
    this.winIdx = this.winFill = 0; this.winN = 0; this.winSum = this.winSumSq = 0;
    this.stillCount = Number.MAX_SAFE_INTEGER; // firmware: starts still after calibration
    this.still = true;
    this.aFwdLpf = this.aLeftLpf = 0;
    this.stroke.reset();
    this.fx.reset(); this.fy.reset();
    this.rate[0] = this.rate[1] = 0; this.vel[0] = this.vel[1] = 0;
  }

  /** Clutch / mode change: drop the stroke and the filter state (firmware PointerMapper::reset). */
  resetPointer(): void { this.stroke.reset(); this.fx.reset(); this.fy.reset(); }

  private rebuildHeading(c: PipelineConfig): void {
    normalizeInto(this.gBody, this.up, [0, 0, 1]);
    const f = c.hybForwardAxis, u = this.up;
    const d = dot(f, u);
    const fh = this.t1; fh[0] = f[0] - u[0] * d; fh[1] = f[1] - u[1] * d; fh[2] = f[2] - u[2] * d;
    if (norm(fh) > 0.3) normalizeInto(fh, this.fwd, [1, 0, 0]); // forward axis not (nearly) vertical
    else {                                                     // keep previous forward, re-orthogonalise
      const e = dot(this.fwd, u);
      fh[0] = this.fwd[0] - u[0] * e; fh[1] = this.fwd[1] - u[1] * e; fh[2] = this.fwd[2] - u[2] * e;
      normalizeInto(fh, this.fwd, [this.fwd[0], this.fwd[1], this.fwd[2]]);
    }
    cross(this.up, this.fwd, this.left);
  }

  /** One reading: accel in g (after the 6-face calibration), raw gyro in °/s. */
  step(ax: number, ay: number, az: number, gxRaw: number, gyRaw: number, gzRaw: number, dt: number, c: PipelineConfig): void {
    // ───── MotionFrontend::update ─────
    const w = this.w;
    w[0] = gxRaw - this.gyroBias[0]; w[1] = gyRaw - this.gyroBias[1]; w[2] = gzRaw - this.gyroBias[2];
    const wMag = norm(w);
    const aMag = Math.hypot(ax, ay, az);

    // stillness: running window over |a|
    const N = Math.max(2, Math.min(WIN_CAP, Math.round(c.hybStillWindowMs * c.sampleRateHz / 1000)));
    if (N !== this.winN) { this.winN = N; this.winIdx = this.winFill = 0; this.winSum = this.winSumSq = 0; }
    if (this.winFill === N) { const old = this.win[this.winIdx]; this.winSum -= old; this.winSumSq -= old * old; }
    else this.winFill++;
    this.win[this.winIdx] = aMag; this.winSum += aMag; this.winSumSq += aMag * aMag;
    this.winIdx = (this.winIdx + 1) % N;
    const mean = this.winSum / this.winFill;
    const variance = Math.max(this.winSumSq / this.winFill - mean * mean, 0);

    const candidate = Math.abs(aMag - this.gMag) < c.hybStillAccDevG && variance < c.hybStillSdG * c.hybStillSdG && wMag < c.hybStillGyroDps;
    this.stillCount = candidate ? Math.min(this.stillCount + 1, Number.MAX_SAFE_INTEGER) : 0;
    const holdN = Math.max(1, Math.round(c.hybStillHoldMs * c.sampleRateHz / 1000));
    const still = this.stillCount >= holdN;

    const gB = this.gBody;
    if (still) {
      // at rest: learn gravity (+accel bias) and gyro bias, re-capture forward
      const ag = clamp(dt / c.hybGravityTauS, 0, 1), ab = clamp(dt / c.hybGyroBiasTauS, 0, 1);
      gB[0] += (ax - gB[0]) * ag; gB[1] += (ay - gB[1]) * ag; gB[2] += (az - gB[2]) * ag;
      this.gMag = norm(gB);
      this.gyroBias[0] += (gxRaw - this.gyroBias[0]) * ab;
      this.gyroBias[1] += (gyRaw - this.gyroBias[1]) * ab;
      this.gyroBias[2] += (gzRaw - this.gyroBias[2]) * ab;
      this.rebuildHeading(c);
    } else {
      // moving: carry world-fixed vectors with the gyro only (dv/dt = −ω × v)
      const wr = this.t2; wr[0] = w[0] * DEG; wr[1] = w[1] * DEG; wr[2] = w[2] * DEG;
      const cg = cross(wr, gB, this.t1);
      gB[0] -= cg[0] * dt; gB[1] -= cg[1] * dt; gB[2] -= cg[2] * dt;
      if (c.hybMovingGravityTauS > 0 && this.stroke.state !== 'stroke' && Math.abs(aMag - this.gMag) < c.hybStillAccDevG) {
        // lab addition: no push in progress and |a| ≈ 1 g, so the accelerometer is (nearly) all gravity:
        // pull the gyro-carried estimate toward it so tilt drift can't build up into fake strokes
        const tau = c.hybMovingGravityTauS * (this.stroke.state === 'settle' ? c.hybSettleGravityMul : 1);
        const k = clamp(dt / tau, 0, 1);
        gB[0] += (ax - gB[0]) * k; gB[1] += (ay - gB[1]) * k; gB[2] += (az - gB[2]) * k;
      }
      const n = norm(gB) || 1; // keep the magnitude fixed
      gB[0] *= this.gMag / n; gB[1] *= this.gMag / n; gB[2] *= this.gMag / n;
      const cf = cross(wr, this.fwd, this.t1);
      this.fwd[0] -= cf[0] * dt; this.fwd[1] -= cf[1] * dt; this.fwd[2] -= cf[2] * dt;
      normalizeInto(gB, this.up, [0, 0, 1]);
      const e = dot(this.fwd, this.up), fh = this.t1;
      fh[0] = this.fwd[0] - this.up[0] * e; fh[1] = this.fwd[1] - this.up[1] * e; fh[2] = this.fwd[2] - this.up[2] * e;
      normalizeInto(fh, this.fwd, [this.fwd[0], this.fwd[1], this.fwd[2]]);
      cross(this.up, this.fwd, this.left);
    }

    // linear acceleration in the heading frame
    const lx = (ax - gB[0]) * G, ly = (ay - gB[1]) * G, lz = (az - gB[2]) * G;
    let aF = lx * this.fwd[0] + ly * this.fwd[1] + lz * this.fwd[2];
    let aL = lx * this.left[0] + ly * this.left[1] + lz * this.left[2];
    const yawDps = dot(w, this.up);
    if (c.hybCentripetal) {
      // a sideways forearm swing about the elbow pulls the sensor toward the elbow ("backward")
      // with ω²·r: add it back
      const wy = yawDps * DEG;
      aF += wy * wy * c.hybForearmRadiusM;
    }
    if (c.hybAccLpfHz > 0) {
      const rc = 1 / (2 * Math.PI * c.hybAccLpfHz), a = dt / (dt + rc);
      this.aFwdLpf += (aF - this.aFwdLpf) * a; this.aLeftLpf += (aL - this.aLeftLpf) * a;
      aF = this.aFwdLpf; aL = this.aLeftLpf;
    }
    this.still = still;
    this.yawDps = yawDps;
    this.pitchDownDps = dot(w, this.left);
    this.aFwd = aF; this.aLeft = aL;

    // ───── PointerMapper::update, Hybrid mode ─────
    // a sideways swing is the gyro's job: it may not start a forward stroke
    let allowStart = !(Math.abs(yawDps) > c.hybYawStartGateDps);
    if (c.hybTiltStartGateDps > 0) {
      // rotation other than yaw (fingertips tipping, wrist rolling) tilts gravity into "forward"
      const tilt = Math.sqrt(Math.max(wMag * wMag - yawDps * yawDps, 0));
      if (tilt > c.hybTiltStartGateDps) allowStart = false;
    }
    // lab addition: a sideways jolt this hard (a quick slide stopping) is not a push, and part of it leaks into "forward"
    const impact = c.hybImpactG > 0 && Math.abs(aL) > c.hybImpactG * G;
    const tiltMode = c.motionModel === 'hybrid-tilt';
    let vy = 0;
    if (tiltMode) {
      if (this.stroke.state !== 'idle') this.stroke.reset(); // the accelerometer plays no part in y here
    } else {
      this.stroke.update(0, aF, still, wMag, allowStart, impact, dt, c);
      vy = this.stroke.vOut[1];
    }
    const speed = Math.abs(vy);
    let rx = 0, ry = 0;
    if (!tiltMode && speed > c.hybVDeadband) {
      const gain = clamp(c.hybAccGainMin + c.hybAccGainSlope * speed, c.hybAccGainMin, c.hybAccGainMax);
      ry = vy * gain;
    }
    rx += this.gyroToPxRate(-yawDps, c); // turning right → cursor right
    // to screen coordinates (y grows downward), then the 1-euro filter
    this.rate[0] = this.fx.filter(rx, dt, c.hybOneEuroMinCutoffHz, c.hybOneEuroBeta, c.hybOneEuroDCutoffHz);
    // wrist tilt → y: fingertips down (pitchDownDps > 0) = cursor down (screen +y) when hybTiltUpIsUp
    const tiltPx = tiltMode
      ? this.rateToPx(this.pitchDownDps, c.hybTiltDeadbandDps, c.hybTiltGainMin, c.hybTiltGainMax, c.hybTiltGainSlope) * (c.hybTiltUpIsUp ? 1 : -1)
      : 0;
    this.rate[1] = this.fy.filter(tiltMode ? tiltPx : -ry, dt, c.hybOneEuroMinCutoffHz, c.hybOneEuroBeta, c.hybOneEuroDCutoffHz);
    this.vel[0] = -yawDps * DEG * c.hybForearmRadiusM; // arc length per second at the sensor
    this.vel[1] = tiltMode ? -this.pitchDownDps * DEG * c.hybForearmRadiusM : vy;
  }

  /** Soft deadband + speed-dependent gain (px per degree), firmware gyroToPxRate. */
  private gyroToPxRate(dps: number, c: PipelineConfig): number {
    return this.rateToPx(dps, c.hybGyroDeadbandDps, c.hybGyroGainMin, c.hybGyroGainMax, c.hybGyroGainSlope);
  }

  private rateToPx(dps: number, deadband: number, gMin: number, gMax: number, slope: number): number {
    const a = Math.abs(dps);
    if (a <= deadband) return 0;
    const e = a - deadband;
    const gain = clamp(gMin + slope * e, gMin, gMax);
    return (dps < 0 ? -1 : 1) * e * gain;
  }
}
