#include "stroke_detector.h"

namespace {
// Soft deadband: shrink the vector by A_DEADBAND, zero if smaller.
Vec2 deadband(Vec2 a, float db) {
  float m = norm(a);
  if (m <= db) return Vec2();
  return a * ((m - db) / m);
}
}  // namespace

void StrokeDetector::reset() {
  state_ = State::Idle;
  v_ = vOut_ = dir_ = aPrev_ = pendV_ = Vec2();
  startCount_ = 0;
  t_ = settleT_ = 0;
  lockedUntilStill_ = false;
}

void StrokeDetector::startStroke(Vec2 v0, float t0) {
  float m = norm(v0);
  dir_ = m > 1e-6f ? v0 * (1.0f / m) : Vec2(0, 1);
  v_ = v0;
  t_ = t0;
  state_ = State::Stroke;
}

void StrokeDetector::update(Vec2 aRaw, bool still, float omegaDps, bool allowStart, bool impact, float dt) {
  Vec2 a = deadband(aRaw, cfg::A_DEADBAND);

  if (still) lockedUntilStill_ = false;
  if (impact) {
    if (state_ == State::Stroke) {
      v_ = Vec2();
      settleT_ = 0;
      state_ = State::Settle;
    }
    vOut_ = pendV_ = Vec2();
    startCount_ = 0;
    lockedUntilStill_ = true;
  }
  if (lockedUntilStill_) allowStart = false;

  switch (state_) {
    case State::Idle: {
      vOut_ = Vec2();
      if (still || !allowStart) {
        startCount_ = 0;
        pendV_ = Vec2();
        break;
      }
      if (norm(aRaw) > cfg::A_START) {
        startCount_++;
        pendV_ = pendV_ + a * dt;  // don't lose the velocity built up while confirming
      } else {
        startCount_ = 0;
        pendV_ = Vec2();
      }
      if (startCount_ >= cfg::START_SAMPLES) {
        startStroke(pendV_, startCount_ * dt);
        startCount_ = 0;
        pendV_ = Vec2();
        aPrev_ = a;
      }
      break;
    }

    case State::Stroke: {
      if (omegaDps < cfg::ROT_GATE_DPS) {          // fast wrist rotation corrupts accel
        v_ = v_ + (a + aPrev_) * (0.5f * dt);       // trapezoid
      }
      aPrev_ = a;
      if (cfg::VEL_LEAK_TAU_S > 0) v_ = v_ * (1.0f - dt / cfg::VEL_LEAK_TAU_S);
      t_ += dt;

      float s = dot(v_, dir_);                       // speed along locked direction
      if (s < 0) s = 0;
      if (s > cfg::V_MAX) s = cfg::V_MAX;
      vOut_ = dir_ * s;

      bool ended = (t_ > cfg::T_MIN_S && s < cfg::V_END) || still || t_ > cfg::T_MAX_S;
      if (ended) {
        if (cfg::TIMEOUT_NEEDS_STILL && !still && t_ > cfg::T_MAX_S) lockedUntilStill_ = true;
        lastDir_ = dir_;
        v_ = vOut_ = Vec2();
        settleT_ = 0;
        state_ = State::Settle;
      }
      break;
    }

    case State::Settle: {
      vOut_ = Vec2();
      settleT_ += dt;
      if (still || settleT_ > cfg::SETTLE_MAX_S) {
        state_ = State::Idle;
        startCount_ = 0;
        pendV_ = Vec2();
        break;
      }
      // Allow an immediate follow-up push in the SAME direction only.
      if (allowStart && dot(aRaw, lastDir_) > cfg::A_START) {
        startCount_++;
        pendV_ = pendV_ + a * dt;
        if (startCount_ >= cfg::START_SAMPLES) {
          startStroke(pendV_, startCount_ * dt);
          startCount_ = 0;
          pendV_ = Vec2();
          aPrev_ = a;
        }
      } else {
        startCount_ = 0;
        pendV_ = Vec2();
      }
      break;
    }
  }
}
