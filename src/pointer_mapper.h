// pointer_mapper.h — combines gyro rates and stroke velocity into a cursor
// rate in screen pixels per second, according to the active PointerMode.
#pragma once
#include "config.h"
#include "motion_frontend.h"
#include "stroke_detector.h"
#include "one_euro.h"

class PointerMapper {
 public:
  PointerMapper();
  void setMode(PointerMode m);
  PointerMode mode() const { return mode_; }
  void reset();  // e.g. on clutch release

  // Returns cursor rate in px/s, screen convention (x right, y DOWN).
  Vec2 update(const MotionState& m, float dt);

  const StrokeDetector& stroke() const { return stroke_; }

 private:
  static float gyroToPxRate(float dps);
  static float accelGain(float speed);

  PointerMode mode_ = cfg::DEFAULT_MODE;
  StrokeDetector stroke_;
  OneEuroFilter fx_, fy_;
};

const char* modeName(PointerMode m);
