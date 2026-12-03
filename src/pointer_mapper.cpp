#include "pointer_mapper.h"

const char* modeName(PointerMode m) {
  switch (m) {
    case PointerMode::Hybrid: return "HYBRID (gyro x, stroke y)";
    case PointerMode::AccelBoth: return "ACCEL_BOTH (stroke x and y)";
    case PointerMode::GyroBoth: return "GYRO_BOTH (yaw x, pitch y)";
  }
  return "?";
}

PointerMapper::PointerMapper()
    : fx_(cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ),
      fy_(cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ) {}

void PointerMapper::setMode(PointerMode m) {
  mode_ = m;
  reset();
}

void PointerMapper::reset() {
  stroke_.reset();
  fx_.reset();
  fy_.reset();
}

// Soft deadband + speed-dependent gain (px per degree).
float PointerMapper::gyroToPxRate(float dps) {
  float a = fabsf(dps);
  if (a <= cfg::GYRO_DEADBAND_DPS) return 0;
  float e = a - cfg::GYRO_DEADBAND_DPS;
  float gain = clampf(cfg::GYRO_GAIN_MIN + cfg::GYRO_GAIN_SLOPE * e, cfg::GYRO_GAIN_MIN, cfg::GYRO_GAIN_MAX);
  return (dps < 0 ? -1.0f : 1.0f) * e * gain;
}

// px per metre, rising with hand speed (like OS pointer acceleration).
float PointerMapper::accelGain(float speed) {
  return clampf(cfg::ACC_GAIN_MIN + cfg::ACC_GAIN_SLOPE * speed, cfg::ACC_GAIN_MIN, cfg::ACC_GAIN_MAX);
}

Vec2 PointerMapper::update(const MotionState& m, float dt) {
  const bool accX = (mode_ == PointerMode::AccelBoth);
  const bool accY = (mode_ != PointerMode::GyroBoth);

  // ---- accelerometer strokes (x = right, y = forward) ----
  if (accX || accY) {
    Vec2 a(accX ? -m.a_left : 0.0f, accY ? m.a_fwd : 0.0f);
    // In Hybrid, a sideways swing is the gyro's job: don't let it start a forward stroke.
    bool allowStart = !(mode_ == PointerMode::Hybrid && fabsf(m.yaw_rate_dps) > cfg::YAW_START_GATE_DPS);
    stroke_.update(a, m.still, m.omega_mag_dps, allowStart, dt);
  } else {
    stroke_.reset();
  }

  Vec2 rate;  // px/s, x right, y forward ("up" on screen)
  Vec2 v = stroke_.velocity();
  float speed = norm(v);
  if (speed > cfg::V_DEADBAND) rate = v * accelGain(speed);

  // ---- gyro ----
  if (mode_ != PointerMode::AccelBoth) {
    rate.x += gyroToPxRate(-m.yaw_rate_dps);       // turning right -> cursor right
  }
  if (mode_ == PointerMode::GyroBoth) {
    rate.y += gyroToPxRate(m.pitch_down_dps);      // tip fingers down/forward -> cursor up
  }

  // ---- to screen coordinates (y grows downward) ----
  float sx = rate.x * (cfg::INVERT_X ? -1.0f : 1.0f);
  float sy = -rate.y * (cfg::INVERT_Y ? -1.0f : 1.0f);

  return Vec2(fx_.filter(sx, dt), fy_.filter(sy, dt));
}
