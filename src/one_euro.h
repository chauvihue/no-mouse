// one_euro.h — 1-euro filter (Casiez, Roussel & Vogel, CHI 2012).
// Low cutoff when moving slowly (kills jitter), higher cutoff when moving fast (kills lag).
#pragma once
#include <math.h>

class OneEuroFilter {
 public:
  OneEuroFilter(float minCutoffHz, float beta, float dCutoffHz)
      : minCut_(minCutoffHz), beta_(beta), dCut_(dCutoffHz) {}

  float filter(float x, float dt) {
    if (dt <= 0) return x;
    if (!init_) {
      x_ = x;
      dx_ = 0;
      init_ = true;
      return x;
    }
    float dxRaw = (x - x_) / dt;
    dx_ += alpha(dCut_, dt) * (dxRaw - dx_);
    float cutoff = minCut_ + beta_ * fabsf(dx_);
    x_ += alpha(cutoff, dt) * (x - x_);
    return x_;
  }

  void reset() { init_ = false; }

 private:
  static float alpha(float cutoffHz, float dt) {
    float tau = 1.0f / (2.0f * (float)M_PI * cutoffHz);
    return 1.0f / (1.0f + tau / dt);
  }

  float minCut_, beta_, dCut_;
  float x_ = 0, dx_ = 0;
  bool init_ = false;
};
