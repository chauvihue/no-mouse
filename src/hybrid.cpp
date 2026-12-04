#include "hybrid.h"

namespace {
float rateToCursor(float dps, float deadband, float minGain, float maxGain, float gainSlope) {
  const float magnitude = fabsf(dps);
  if (magnitude <= deadband) return 0;
  const float effective = magnitude - deadband;
  const float gain = clampf(minGain + gainSlope * effective, minGain, maxGain);
  return copysignf(effective * gain, dps);
}
}  // namespace

Vec2 HybridPointer::update(const ImuSample& sample) {
  const bool tilt = cfg::MOTION_MODEL == cfg::MotionModel::Tilt;
  const auto stroke = stroke_.state();
  motion_.update(sample, cfg::DT, !tilt && stroke == StrokeDetector::State::Stroke,
                 !tilt && stroke == StrokeDetector::State::Settle);
  const MotionState& m = motion_.state();
  const float x = rateToCursor(-m.yaw_rate_dps, cfg::GYRO_DEADBAND_DPS, cfg::GYRO_GAIN_MIN,
                               cfg::GYRO_GAIN_MAX, cfg::GYRO_GAIN_SLOPE);
  float y = 0;
  if (tilt) {
    const float pitch = cfg::TILT_UP_IS_UP ? m.pitch_down_dps : -m.pitch_down_dps;
    y = rateToCursor(pitch, cfg::TILT_DEADBAND_DPS, cfg::TILT_GAIN_MIN,
                     cfg::TILT_GAIN_MAX, cfg::TILT_GAIN_SLOPE);
  } else {
    bool allowStart = fabsf(m.yaw_rate_dps) <= cfg::YAW_START_GATE_DPS;
    if (cfg::TILT_START_GATE_DPS > 0) {
      const float omega = m.omega_mag_dps;
      const float yaw = m.yaw_rate_dps;
      const float tiltRate = sqrtf(fmaxf(omega * omega - yaw * yaw, 0));
      allowStart = allowStart && tiltRate <= cfg::TILT_START_GATE_DPS;
    }
    const bool impact = cfg::SIDEWAYS_IMPACT > 0 && fabsf(m.a_left) > cfg::SIDEWAYS_IMPACT;
    stroke_.update(Vec2(0, m.a_fwd), m.still, m.omega_mag_dps, allowStart, impact, cfg::DT);

    const float forward = stroke_.velocity().y;
    const float speed = fabsf(forward);
    if (speed > cfg::V_DEADBAND) {
      const float gain = clampf(cfg::ACC_GAIN_MIN + cfg::ACC_GAIN_SLOPE * speed,
                                cfg::ACC_GAIN_MIN, cfg::ACC_GAIN_MAX);
      y = -forward * gain;
    }
  }
  return Vec2(xFilter_.filter(x, cfg::DT), yFilter_.filter(y, cfg::DT)) * cfg::POINTER_SCALE;
}

void HybridPointer::resetPointer() {
  stroke_.reset();
  xFilter_.reset();
  yFilter_.reset();
}
