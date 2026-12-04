import type { Vec3 } from '../shared/math.ts';

export interface PanningModel {
  deadbandDps: number;
  tiltPenalty: number;
  metresPerDegree: number;
}

/** Rightward angular rate after suppressing small rotations and rotations dominated by tilt. */
export function panningRate(yawDps: number, tiltDps: number, model: PanningModel): number {
  const rate = Math.max(0, Math.abs(yawDps) - model.deadbandDps - model.tiltPenalty * tiltDps);
  return Math.sign(yawDps) * rate;
}

/** Causal features for a desk pan: a sideways forearm swing rotates about gravity. */
export class PanningTracker {
  private up: Vec3 = [0, 0, 1];
  private gyro: Vec3 = [0, 0, 0];
  yawDps = 0;
  tiltDps = 0;

  reset(ax: number, ay: number, az: number): void {
    this.up[0] = ax; this.up[1] = ay; this.up[2] = az;
    this.gyro.fill(0);
    this.yawDps = this.tiltDps = 0;
  }

  observe(ax: number, ay: number, az: number, gx: number, gy: number, gz: number, dt: number): void {
    const up = this.up, gyro = this.gyro;
    const accelMix = dt / (dt + 0.12), gyroMix = dt / (dt + 0.025);
    up[0] += accelMix * (ax - up[0]);
    up[1] += accelMix * (ay - up[1]);
    up[2] += accelMix * (az - up[2]);
    gyro[0] += gyroMix * (gx - gyro[0]);
    gyro[1] += gyroMix * (gy - gyro[1]);
    gyro[2] += gyroMix * (gz - gyro[2]);
    const magnitude = Math.hypot(up[0], up[1], up[2]);
    // Clockwise rotation about up is a rightward swing. The perpendicular component is wrist tilt.
    const yaw = -(gyro[0] * up[0] + gyro[1] * up[1] + gyro[2] * up[2]) / (magnitude || 1);
    this.yawDps = yaw;
    this.tiltDps = Math.sqrt(Math.max(0, gyro[0] ** 2 + gyro[1] ** 2 + gyro[2] ** 2 - yaw ** 2));
  }
}
