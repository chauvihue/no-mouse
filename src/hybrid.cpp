#include "hybrid.h"

Vec2 HybridPointer::update(const ImuSample& sample) {
  motion_.update(sample, cfg::DT, stroke_.state() == StrokeDetector::State::Stroke);
  const MotionState& m = motion_.state();
  const float yaw = -m.yaw_rate_dps;
  const bool allowStart = fabsf(yaw) <= cfg::YAW_START_GATE_DPS;
  const bool impact = fabsf(m.a_left) > cfg::SIDEWAYS_IMPACT;
  stroke_.update(Vec2(0, m.a_fwd), m.still, m.omega_mag_dps, allowStart, impact, cfg::DT);

  const float effectiveYaw = fmaxf(0, fabsf(yaw) - cfg::GYRO_DEADBAND_DPS);
  const float yawGain = clampf(cfg::GYRO_GAIN_MIN + cfg::GYRO_GAIN_SLOPE * effectiveYaw,
                               cfg::GYRO_GAIN_MIN, cfg::GYRO_GAIN_MAX);
  const float x = copysignf(effectiveYaw * yawGain, yaw);
  const float forward = stroke_.velocity().y;
  const float speed = fabsf(forward);
  const float gain = clampf(cfg::ACC_GAIN_MIN + cfg::ACC_GAIN_SLOPE * speed,
                            cfg::ACC_GAIN_MIN, cfg::ACC_GAIN_MAX);
  const float y = speed > cfg::V_DEADBAND ? -forward * gain : 0;
  return Vec2(xFilter_.filter(x, cfg::DT), yFilter_.filter(y, cfg::DT)) * cfg::POINTER_SCALE;
}

void HybridPointer::resetPointer() {
  stroke_.reset();
  xFilter_.reset();
  yFilter_.reset();
}
