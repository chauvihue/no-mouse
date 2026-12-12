// flick_toggle.h — the mouse on/off gesture: a quick wrist flick that snaps back.
//
// Measured on Ash's toggle_take01 recording (Dec 4): the wrist turns one way about the sensor's
// side axis at ~300 dps for ~80 ms, then back at ~450 dps, all within ~0.3 s, with a 2.7-5 g jolt,
// and the hand is calm right after. Detected as two opposite "lobes" of rotation about FLICK_AXIS,
// close together, with the hand calm-ish just before and calm just after.
// Offline: 16/16 gestures found, 0 false triggers there and in 27 min of other recordings.
#pragma once
#include "config.h"
#include "vec3.h"

class FlickToggle {
 public:
  void reset();
  // Feed one sample: bias-corrected gyro (dps, body frame) and raw accel (g). Returns true when a
  // flick has just been confirmed; agoMs is then how long ago the flick began.
  bool step(const Vec3& gyroDps, const Vec3& accelG, uint32_t& agoMs);
  // Largest |gyro| over the last `ms` milliseconds (used to drop clicks caused by a flick).
  float recentPeakDps(uint32_t ms) const;

 private:
  struct Lobe {
    uint32_t start = 0, end = 0;  // sample indices
    int sign = 0;
    float peak = 0;
  };
  static constexpr int RING = 1024;  // samples kept (~1 s); every lookback below fits inside it
  float maxOver(const float* ring, uint32_t from, uint32_t to) const;  // [from, to)

  float w_[RING] = {}, a_[RING] = {};
  uint32_t n_ = 0;  // samples seen
  bool inLobe_ = false;
  Lobe cur_, last_, prev_;
  int lobes_ = 0;  // completed lobes kept (0..2)
  bool pending_ = false;
  uint32_t pendStart_ = 0, pendEnd_ = 0;
  bool fired_ = false;
  uint32_t lastFire_ = 0;
};
