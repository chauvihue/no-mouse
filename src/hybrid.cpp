#include <algorithm>
#include "hybrid.h"

namespace {
float rateToCursor(float dps, float deadband, float minGain, float maxGain, float gainSlope) {
  const float magnitude = fabsf(dps);
  if (magnitude <= deadband) return 0;
  const float effective = magnitude - deadband;
  const float gain = clampf(minGain + gainSlope * effective, minGain, maxGain);
  return copysignf(effective * gain, dps);
}

constexpr uint32_t STEP_MS = 1000 / cfg::SAMPLE_HZ;

// Adds one sample to a timer that stops at `limit`, or clears it.
uint32_t timeWhile(bool active, uint32_t ms, uint32_t limit) { return active ? std::min(ms + STEP_MS, limit) : 0; }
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
  const Vec2 cursor = Vec2(xFilter_.filter(x, cfg::DT), yFilter_.filter(y, cfg::DT)) * cfg::POINTER_SCALE;

  // Clockwise seen from the elbow (a positive twist) scrolls down.
  const float twist = cfg::SCROLL_MODE == cfg::ScrollMode::Hold ? holdScroll(m) : knobScroll(m);
  scrollRate_ = cfg::SCROLL_INVERT ? twist : -twist;
  // A forearm twist also leaks a little into swing and tilt, so hold the cursor while scrolling.
  if (freezeMs_ == 0) return cursor;
  freezeMs_ -= STEP_MS;
  return Vec2();
}

// The forearm's roll angle, from gravity's direction across the forearm. A held twist keeps its value,
// and swinging or tilting barely changes it.
float HybridPointer::holdScroll(const MotionState& m) {
  const Vec3 forward = normalized(cfg::SENSOR_FORWARD_AXIS, Vec3(1, 0, 0));
  const Vec3 up = normalized(m.g_body);
  const Vec3 across = up - forward * dot(up, forward);
  if (norm(across) < 0.3f) {  // forearm nearly straight up or down: roll is undefined
    twistMs_ = restMs_ = 0;
    return 0;
  }
  const Vec3 roll = normalized(across);
  if (!levelSet_) {
    level_ = roll;
    levelSet_ = true;
  }
  const float angle = atan2f(dot(cross(level_, roll), forward), dot(level_, roll)) / DEG2RAD - levelTrimDeg_;
  if (m.still && fabsf(angle) < 0.5f * cfg::SCROLL_DEADZONE_DEG) {
    levelTrimDeg_ += angle * cfg::DT / cfg::SCROLL_LEVEL_TAU_S;
  }
  const bool scrolling = twistMs_ >= cfg::SCROLL_HOLD_START_MS;
  const float limit = cfg::SCROLL_DEADZONE_DEG - (scrolling ? cfg::SCROLL_HYSTERESIS_DEG : 0);
  twistMs_ = timeWhile(fabsf(angle) > limit, twistMs_, cfg::SCROLL_HOLD_START_MS);
  if (twistMs_ < cfg::SCROLL_HOLD_START_MS) {
    restMs_ = 0;
    return 0;
  }
  // Strapped on at a new angle after calibration, the board would otherwise scroll forever.
  restMs_ = timeWhile(m.still, restMs_, cfg::SCROLL_RELEVEL_MS);
  if (restMs_ >= cfg::SCROLL_RELEVEL_MS) {
    resetScroll();
    return 0;
  }
  freezeMs_ = cfg::SCROLL_FREEZE_MS;
  const float excess = fmaxf(fabsf(angle) - cfg::SCROLL_DEADZONE_DEG, 0);
  return copysignf(fminf(excess * cfg::SCROLL_RATE_PER_DEG, cfg::SCROLL_MAX_NOTCHES_S), angle);
}

// The forearm's spin rate about its long axis. It must clearly beat swing and tilt, so finger taps and
// ordinary pointing don't scroll.
float HybridPointer::knobScroll(const MotionState& m) {
  const Vec3 forward = normalized(cfg::SENSOR_FORWARD_AXIS, Vec3(1, 0, 0));
  const float twist = dot(m.gyro_dps, forward);
  const float other = norm(m.gyro_dps - forward * twist);
  const bool twisting = fabsf(twist) > cfg::SCROLL_DEADBAND_DPS && fabsf(twist) > cfg::SCROLL_DOMINANCE * other;
  twistMs_ = timeWhile(twisting, twistMs_, cfg::SCROLL_KNOB_START_MS);
  if (twistMs_ < cfg::SCROLL_KNOB_START_MS) return 0;
  freezeMs_ = cfg::SCROLL_FREEZE_MS;
  return copysignf((fabsf(twist) - cfg::SCROLL_DEADBAND_DPS) * cfg::SCROLL_NOTCHES_PER_DEG, twist);
}

void HybridPointer::resetScroll() {
  scrollRate_ = levelTrimDeg_ = 0;
  twistMs_ = freezeMs_ = restMs_ = 0;
  levelSet_ = false;
}

void HybridPointer::resetPointer() {
  resetScroll();
  stroke_.reset();
  xFilter_.reset();
  yFilter_.reset();
}
