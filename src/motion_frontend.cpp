#include "motion_frontend.h"

namespace {
constexpr int CAL_HALF = cfg::BOOT_CAL_MS * cfg::SAMPLE_HZ / 2000;

Vec3 minOf(const Vec3& a, const Vec3& b) { return Vec3(fminf(a.x, b.x), fminf(a.y, b.y), fminf(a.z, b.z)); }
Vec3 maxOf(const Vec3& a, const Vec3& b) { return Vec3(fmaxf(a.x, b.x), fmaxf(a.y, b.y), fmaxf(a.z, b.z)); }
}  // namespace

void MotionFrontend::calReset() {
  calAcc_ = calAccHalf_ = Vec3();
  calGyr_ = Vec3();
  calGyrMin_ = Vec3(1e9f, 1e9f, 1e9f);
  calGyrMax_ = Vec3(-1e9f, -1e9f, -1e9f);
  calN_ = 0;
}

void MotionFrontend::calAdd(const ImuSample& s) {
  calAcc_ = calAcc_ + s.accel_g;
  calGyr_ = calGyr_ + s.gyro_dps;
  // per-axis min/max: a large spread means the hand moved during calibration
  calGyrMin_ = minOf(calGyrMin_, s.gyro_dps);
  calGyrMax_ = maxOf(calGyrMax_, s.gyro_dps);
  calN_++;
  if (calN_ == CAL_HALF) calAccHalf_ = calAcc_;
}

bool MotionFrontend::calFinish() {
  if (calN_ <= CAL_HALF) return false;
  Vec3 meanGyr = calGyr_ * (1.0f / calN_);
  Vec3 spread = calGyrMax_ - calGyrMin_;
  float maxSpread = fmaxf(fmaxf(spread.x, spread.y), spread.z);
  if (maxSpread > cfg::BOOT_CAL_MAX_GYRO_SPREAD_DPS) return false;
  // A hand tilting at a constant rate passes the spread check and its rate would be taken for the bias.
  const Vec3 shift = (calAcc_ - calAccHalf_) * (1.0f / (calN_ - CAL_HALF)) - calAccHalf_ * (1.0f / CAL_HALF);
  if (norm(shift) > cfg::BOOT_CAL_MAX_TILT_G) return false;

  gyroBias_ = meanGyr;
  gBody_ = calAcc_ * (1.0f / calN_);
  gMag_ = norm(gBody_);
  if (gMag_ < 0.5f || gMag_ > 1.5f) return false;  // sensor not reading ~1 g

  if (cfg::FUSION_MODE == cfg::FusionMode::Madgwick) orientation_.reset(gBody_);
  fwd_ = cfg::SENSOR_FORWARD_AXIS;  // the fallback heading when this axis is nearly vertical
  rebuildHeading();
  winIdx_ = winFill_ = 0;
  winSum_ = winSumSq_ = 0;
  stillCount_ = cfg::STILL_HOLD;
  quietCount_ = steadyCount_ = 0;
  aFwdLpf_ = aLeftLpf_ = 0;
  st_ = MotionState();
  st_.g_body = gBody_;
  return true;
}

void MotionFrontend::rebuildHeading() {
  up_ = normalized(gBody_);
  Vec3 f = cfg::SENSOR_FORWARD_AXIS;
  Vec3 fh = f - up_ * dot(f, up_);
  if (norm(fh) > 0.3f) {  // forward axis not (nearly) vertical
    fwd_ = normalized(fh);
  } else {                 // keep previous forward, just re-orthogonalise it
    fwd_ = normalized(fwd_ - up_ * dot(fwd_, up_), fwd_);
  }
  left_ = cross(up_, fwd_);
}

bool MotionFrontend::steady(const ImuSample& s, bool calm) {
  steadyMin_ = minOf(steadyMin_, s.gyro_dps);
  steadyMax_ = maxOf(steadyMax_, s.gyro_dps);
  const Vec3 spread = steadyMax_ - steadyMin_;
  if (steadyCount_ == 0 || !calm || norm(s.accel_g - steadyAcc_) > cfg::STEADY_TILT_G ||
      fmaxf(fmaxf(spread.x, spread.y), spread.z) > cfg::STEADY_GYRO_SPREAD_DPS) {
    steadyAcc_ = s.accel_g;
    steadyMin_ = steadyMax_ = s.gyro_dps;
    steadyCount_ = 1;
  } else if (steadyCount_ < cfg::STEADY_HOLD) {
    ++steadyCount_;
  }
  return steadyCount_ >= cfg::STEADY_HOLD;
}

void MotionFrontend::update(const ImuSample& s, float dt, bool inStroke, bool settling) {
  // ---- stillness detection ----
  Vec3 w = s.gyro_dps - gyroBias_;
  float wMag = norm(w);
  float aMag = norm(s.accel_g);

  if (winFill_ == cfg::STILL_WINDOW) {
    float old = win_[winIdx_];
    winSum_ -= old;
    winSumSq_ -= old * old;
  } else {
    winFill_++;
  }
  win_[winIdx_] = aMag;
  winSum_ += aMag;
  winSumSq_ += aMag * aMag;
  winIdx_ = (winIdx_ + 1) % cfg::STILL_WINDOW;
  if (winIdx_ == 0) {
    // Re-add the window once per lap. Rounding errors in the running sums otherwise build up while
    // the hand moves, and can exceed STILL_VAR_G2 within an hour when |a| is close to 1 g.
    winSum_ = winSumSq_ = 0;
    for (float v : win_) {
      winSum_ += v;
      winSumSq_ += v * v;
    }
  }

  float mean = winSum_ / winFill_;
  float var = fmaxf(winSumSq_ / winFill_ - mean * mean, 0.0f);

  const bool calm = var < cfg::STILL_VAR_G2;
  const bool quiet = calm && wMag < cfg::STILL_GYRO_DPS;
  const bool candidate = quiet && fabsf(aMag - gMag_) < cfg::STILL_ACC_DEV_G;
  quietCount_ = quiet ? (quietCount_ < cfg::STILL_NEW_POSE_HOLD ? quietCount_ + 1 : quietCount_) : 0;
  stillCount_ = candidate ? (stillCount_ < cfg::STILL_HOLD ? stillCount_ + 1 : stillCount_) : 0;
  const bool constantRate = steady(s, calm);  // runs every sample to keep its history
  const bool still = constantRate || stillCount_ >= cfg::STILL_HOLD || quietCount_ >= cfg::STILL_NEW_POSE_HOLD;

  const Vec3 wr = w * DEG2RAD;
  const bool madgwick = cfg::FUSION_MODE == cfg::FusionMode::Madgwick;
  if (still) {
    // At rest, learn the gyro bias and the magnitude of gravity.
    const float ag = clampf(dt / cfg::GRAVITY_REST_TAU_S, 0.0f, 1.0f);
    const float ab = clampf(dt / cfg::GYRO_BIAS_TAU_S, 0.0f, 1.0f);
    gBody_ = gBody_ + (s.accel_g - gBody_) * ag;
    gMag_ = norm(gBody_);
    gyroBias_ = gyroBias_ + (s.gyro_dps - gyroBias_) * ab;
  } else if (!madgwick) {
    // The lab's own gravity estimate carries world-fixed vectors by −ω × v.
    gBody_ = gBody_ - cross(wr, gBody_) * dt;
    if (cfg::GRAVITY_MOVING_TAU_S > 0 && !inStroke && fabsf(aMag - gMag_) < cfg::STILL_ACC_DEV_G) {
      const float tau = cfg::GRAVITY_MOVING_TAU_S * (settling ? cfg::SETTLE_GRAVITY_MULTIPLIER : 1);
      const float k = clampf(dt / tau, 0.0f, 1.0f);
      gBody_ = gBody_ + (s.accel_g - gBody_) * k;
    }
    gBody_ = normalized(gBody_) * gMag_;
  }

  if (madgwick) {
    const float beta = still ? cfg::MADGWICK_BETA_STILL : cfg::MADGWICK_BETA_MOVING;
    orientation_.update(wr, s.accel_g, beta, dt);
    gBody_ = orientation_.up() * gMag_;
  }

  if (still) {
    rebuildHeading();
  } else {
    fwd_ = fwd_ - cross(wr, fwd_) * dt;
    up_ = normalized(gBody_);
    fwd_ = normalized(fwd_ - up_ * dot(fwd_, up_), fwd_);
    left_ = cross(up_, fwd_);
  }

  // ---- linear acceleration in the heading frame ----
  Vec3 aLin = (s.accel_g - gBody_) * GRAVITY_MS2;
  float aF = dot(aLin, fwd_);
  float aL = dot(aLin, left_);

  float yawDps = dot(w, up_);
  if (cfg::CENTRIPETAL_COMP) {
    // A sideways forearm swing about the elbow pulls the sensor toward the
    // elbow (i.e. "backward") with omega^2 * r. Add it back.
    float wy = yawDps * DEG2RAD;
    aF += wy * wy * cfg::FOREARM_RADIUS_M;
  }

  if (cfg::ACC_LPF_HZ > 0) {
    float rc = 1.0f / (2.0f * (float)M_PI * cfg::ACC_LPF_HZ);
    float a = dt / (dt + rc);
    aFwdLpf_ += (aF - aFwdLpf_) * a;
    aLeftLpf_ += (aL - aLeftLpf_) * a;
    aF = aFwdLpf_;
    aL = aLeftLpf_;
  }

  st_.still = still;
  st_.gyro_dps = w;
  st_.omega_mag_dps = wMag;
  st_.yaw_rate_dps = yawDps;
  st_.pitch_down_dps = dot(w, left_);
  st_.a_fwd = aF;
  st_.a_left = aL;
  st_.g_body = gBody_;
}
