#pragma once
#include "motion_frontend.h"
#include "one_euro.h"
#include "stroke_detector.h"

class HybridPointer {
 public:
  Vec2 update(const ImuSample& sample);
  MotionFrontend& motion() { return motion_; }
  void resetPointer();

 private:
  MotionFrontend motion_;
  StrokeDetector stroke_;
  OneEuroFilter xFilter_{cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ};
  OneEuroFilter yFilter_{cfg::ONE_EURO_MINCUTOFF_HZ, cfg::ONE_EURO_BETA, cfg::ONE_EURO_DCUTOFF_HZ};
};
