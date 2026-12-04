#include <algorithm>
#include <cmath>
#include "across_roll.h"
#include "across_roll_model.h"

namespace model = across_roll_model;

static_assert(cfg::SAMPLE_HZ == 1000, "Across-roll features use a 1 kHz sample clock");

void AcrossRoll::Biquad::configure(double frequency, bool low) {
  const double w = 2 * M_PI * frequency / cfg::SAMPLE_HZ;
  const double c = std::cos(w);
  const double alpha = std::sin(w) / std::sqrt(2.0);
  const double a0 = 1 + alpha;
  lowpass = low;
  b0 = (low ? 1 - c : 1 + c) / 2 / a0;
  b1 = low ? 2 * b0 : -2 * b0;
  a1 = -2 * c / a0;
  a2 = (1 - alpha) / a0;
  started = false;
}

double AcrossRoll::Biquad::process(double x) {
  if (!started) {
    started = true;
    x1 = x2 = x;
    y1 = y2 = lowpass ? x : 0;
  }
  const double y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
  x2 = x1;
  x1 = x;
  y2 = y1;
  y1 = y;
  return y;
}

AcrossRoll::AcrossRoll() : profile_(model::prior()) {
  for (int axis = 0; axis < 3; ++axis) {
    hp20_[axis].configure(20);
    hp5_[axis].configure(5);
    lp10_[axis].configure(10, true);
    hp1_[axis].configure(1);
    hp2g_[axis].configure(2);
  }
}

void AcrossRoll::reset() {
  samples_ = lastTap_ = 0;
  ready_ = false;
  binPos_ = binCount_ = binFill_ = 0;
  binMax_ = noise_ = 0;
  for (int axis = 0; axis < 3; ++axis) {
    hp20_[axis].started = hp5_[axis].started = lp10_[axis].started = false;
    hp1_[axis].started = hp2g_[axis].started = false;
  }
}

void AcrossRoll::updateNoise(float peak) {
  binMax_ = fmaxf(binMax_, peak);
  if (++binFill_ < BIN_SAMPLES) return;
  bins_[binPos_] = binMax_;
  binPos_ = (binPos_ + 1) % NOISE_BINS;
  if (binCount_ < NOISE_BINS) ++binCount_;
  binFill_ = 0;
  binMax_ = 0;
  if (binCount_ < 100 || (binPos_ & 15) != 0) return;
  std::copy(bins_, bins_ + binCount_, scratch_);
  std::nth_element(scratch_, scratch_ + binCount_ / 2, scratch_ + binCount_);
  noise_ = scratch_[binCount_ / 2];
}

bool AcrossRoll::step(const ImuSample& sample, ClickCandidate& event, bool teaching) {
  const uint32_t i = samples_++;
  Frame& frame = ring_[i & (HISTORY - 1)];
  const float a[] = {sample.accel_g.x, sample.accel_g.y, sample.accel_g.z};
  const float g[] = {sample.gyro_dps.x, sample.gyro_dps.y, sample.gyro_dps.z};
  double s20 = 0, s5 = 0, slf = 0;
  float gyro2[3];
  for (int axis = 0; axis < 3; ++axis) {
    const double a20 = hp20_[axis].process(a[axis]);
    const double a5 = hp5_[axis].process(a[axis]);
    const double alf = hp1_[axis].process(lp10_[axis].process(a[axis]));
    gyro2[axis] = hp2g_[axis].process(g[axis]);
    s20 += a20 * a20;
    s5 += a5 * a5;
    slf += alf * alf;
  }
  frame = {static_cast<float>(std::sqrt(s20)), static_cast<float>(std::sqrt(s5)),
           static_cast<float>(std::sqrt(slf)), sample.accel_g, Vec3(gyro2[0], gyro2[1], gyro2[2])};
  updateNoise(frame.a20);
  ready_ = ready_ || (i >= READY + DECISION && binCount_ >= 100);
  if (!ready_) return false;

  const uint32_t p = i - DECISION;
  const uint32_t refractory = teaching ? 450 : 150;
  if (p - lastTap_ <= refractory) return false;
  const float peak = at(p).a20;
  const float threshold = fmaxf(teaching ? 0.03f : profile_.ampMinG, 8 * noise_);
  if (peak < threshold) return false;
  for (uint32_t offset = 0; offset <= 2 * DECISION; ++offset) {
    if (at(p - DECISION + offset).a20 > peak) return false;
  }

  features(p, event);
  event.accepted = event.tapScore >= model::TAP_THRESHOLD + profile_.gateShift;
  if (!event.accepted && !teaching) return false;
  lastTap_ = p;
  return true;
}

double AcrossRoll::rms(float Frame::*field, uint32_t first, uint32_t last) const {
  double sum = 0;
  const uint32_t count = last - first + 1;
  for (uint32_t j = 0; j < count; ++j) {
    const double v = at(first + j).*field;
    sum += v * v;
  }
  return std::sqrt(sum / count);
}

Vec3 AcrossRoll::meanAccel(uint32_t first, uint32_t last) const {
  double x = 0, y = 0, z = 0;
  const uint32_t count = last - first + 1;
  for (uint32_t j = 0; j < count; ++j) {
    const Vec3& a = at(first + j).accel;
    x += a.x;
    y += a.y;
    z += a.z;
  }
  return Vec3(x / count, y / count, z / count);
}

int AcrossRoll::halfWidth(uint32_t p) const {
  const double half = 0.5 * at(p).a20;
  int left = 0, right = 0;
  while (left < 200 && at(p - left - 1).a20 > half) ++left;
  while (right < static_cast<int>(DECISION) && at(p + right + 1).a20 > half) ++right;
  return left + right + 1;
}

void AcrossRoll::features(uint32_t p, ClickCandidate& event) const {
  const double peak = at(p).a20;
  double pk5 = 0;
  for (int j = -100; j <= 100; ++j) pk5 = fmax(pk5, at(p + j).a5);
  const Vec3 before = meanAccel(p - 300, p - 50);
  const Vec3 after = meanAccel(p + 50, p + 150);
  const auto dotD = [](Vec3 a, Vec3 b) {
    return static_cast<double>(a.x) * b.x + static_cast<double>(a.y) * b.y + static_cast<double>(a.z) * b.z;
  };
  const double ratio = dotD(before, after) / (std::sqrt(dotD(before, before) * dotD(after, after)) + 1e-12);
  const double tilt = std::acos(fmax(-1, fmin(1, ratio))) * (180 / M_PI);
  const double f[] = {
    std::log(peak / (rms(&Frame::a20, p - 300, p - 40) + 0.004)),
    std::log(halfWidth(p)),
    std::log(rms(&Frame::a20, p + 100, p + 150) / peak + 0.01),
    std::log(rms(&Frame::alf, p - 1000, p - 300) / peak + 0.01),
    std::log(peak / (rms(&Frame::a20, p - 1000, p - 300) + 0.004)),
    std::log(rms(&Frame::alf, p - 300, p - 40) / peak + 0.01),
    std::log(1 + tilt)
  };
  double score = model::TAP_BIAS;
  for (int q = 0; q < 7; ++q) score += model::TAP_WEIGHTS[q] * ((f[q] - model::TAP_MEAN[q]) / model::TAP_STD[q]);

  event.peakG = peak;
  event.tapScore = score;
  event.sideFeatures[0] = std::log(peak);
  event.sideFeatures[1] = std::log((pk5 + 1e-6) / peak);
  event.kick = {};
  for (int j = -5; j <= 30; ++j) event.kick = event.kick + at(p + j).gyro2;
  event.kick = event.kick * cfg::DT;

  const double d0 = profile_.left[0] - profile_.right[0], d1 = profile_.left[1] - profile_.right[1];
  const double c00 = model::COV_DIAG_0, c11 = model::COV_DIAG_1, c01 = model::COV_OFF_DIAG;
  const double determinant = c00 * c11 - c01 * c01;
  const double w0 = (c11 * d0 - c01 * d1) / determinant, w1 = (c00 * d1 - c01 * d0) / determinant;
  const double x0 = event.sideFeatures[0] - profile_.ref[0] - 0.5 * (profile_.left[0] + profile_.right[0]);
  const double x1 = event.sideFeatures[1] - profile_.ref[1] - 0.5 * (profile_.left[1] + profile_.right[1]);
  const float kick = clampf(dot(profile_.kickWeights, event.kick) + profile_.kickBias, -6, 6);
  const double logOdds = w0 * x0 + w1 * x1 + model::KICK_WEIGHT * kick;
  event.button = logOdds >= 0 ? ClickButton::Left : ClickButton::Right;
}
