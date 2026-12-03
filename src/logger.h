// logger.h — CSV logging over Serial for tuning (toggle with 'l').
// Capture with tools/capture_log.py, analyse with tools/analyze_log.py.
#pragma once
#include <Arduino.h>
#include "mpu6050.h"
#include "motion_frontend.h"
#include "pointer_mapper.h"

class Logger {
 public:
  void setEnabled(bool on);
  bool enabled() const { return on_; }
  void log(uint32_t tUs, const ImuSample& s, const MotionState& m, const PointerMapper& p,
           Vec2 outRate, bool clutch);

 private:
  bool on_ = false;
  int count_ = 0;
};
