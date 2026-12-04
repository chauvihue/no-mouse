// stroke_detector.h — turns heading-frame linear acceleration into a
// bounded, direction-locked velocity (single integration, never position).
//
//   IDLE   : velocity = 0. A stroke starts when |a| > A_START for START_SAMPLES.
//   STROKE : v += a*dt (trapezoid). Output = max(v . dir, 0) * dir, so the
//            deceleration at the end can only slow the cursor, never reverse it.
//            Ends when speed < V_END (after T_MIN), when the hand is still, or at T_MAX.
//   SETTLE : velocity = 0. Strokes in the reverse direction are blocked until
//            the hand is still or SETTLE_MAX passes (kills end-of-stroke backlash).
//
// Vec2 convention here: x = hand-right, y = hand-forward.
#pragma once
#include "vec3.h"
#include "config.h"

class StrokeDetector {
 public:
  enum class State : uint8_t { Idle = 0, Stroke = 1, Settle = 2 };

  void reset();
  // a: m/s^2 (x right, y forward). allowStart: caller can veto new strokes.
  void update(Vec2 a, bool still, float omegaDps, bool allowStart, bool impact, float dt);

  Vec2 velocity() const { return vOut_; }   // m/s, direction-locked
  State state() const { return state_; }

 private:
  void startStroke(Vec2 v0, float t0);

  State state_ = State::Idle;
  Vec2 v_, vOut_, dir_, lastDir_, aPrev_, pendV_;
  int startCount_ = 0;
  float t_ = 0, settleT_ = 0;
  bool lockedUntilStill_ = false;
};
