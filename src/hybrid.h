#pragma once
#include "motion_frontend.h"
#include "one_euro.h"
#include "stroke_detector.h"

class HybridPointer {
 public:
  Vec2 update(const ImuSample& sample);
  MotionFrontend& motion() { return motion_; }
  void resetPointer();
  // Wheel notches per second from the forearm twist (+ = scroll up), set by update().
  float scrollRate() const { return scrollRate_; }
  // Stops scrolling and takes the hand's next roll angle as "level".
  void resetScroll();

 private:
  float holdScroll(const MotionState& m);
  float knobScroll(const MotionState& m);
  float scrollRate_ = 0;
  uint32_t twistMs_ = 0, freezeMs_ = 0, restMs_ = 0;
  bool levelSet_ = false;
  Vec3 level_;  // gravity's direction across the forearm when the hand is level
  float levelTrimDeg_ = 0;
  MotionFrontend motion_;
  StrokeDetector stroke_;
  OneEuroFilter xFilter_{cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ};
  OneEuroFilter yFilter_{cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ};
};
