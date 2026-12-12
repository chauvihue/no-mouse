#include "flick_toggle.h"

namespace {
constexpr uint32_t samples(uint32_t ms) { return ms * cfg::SAMPLE_HZ / 1000; }
int signOf(float x) { return x > 0 ? 1 : (x < 0 ? -1 : 0); }
}  // namespace

void FlickToggle::reset() {
  // Field by field: a temporary FlickToggle would put 8 KB on the loop task's stack.
  for (int k = 0; k < RING; ++k) w_[k] = a_[k] = 0;
  n_ = 0;
  inLobe_ = pending_ = fired_ = false;
  cur_ = last_ = prev_ = Lobe();
  lobes_ = 0;
  pendStart_ = pendEnd_ = lastFire_ = 0;
}

float FlickToggle::maxOver(const float* ring, uint32_t from, uint32_t to) const {
  const uint32_t oldest = n_ > RING ? n_ - RING : 0;
  if (from < oldest) from = oldest;
  if (to > n_) to = n_;
  float m = 0;
  for (uint32_t k = from; k < to; ++k) m = fmaxf(m, ring[k % RING]);
  return m;
}

float FlickToggle::recentPeakDps(uint32_t ms) const {
  const uint32_t span = samples(ms);
  return maxOver(w_, n_ > span ? n_ - span : 0, n_);
}

bool FlickToggle::step(const Vec3& gyroDps, const Vec3& accelG, uint32_t& agoMs) {
  const uint32_t i = n_;
  w_[i % RING] = norm(gyroDps);
  a_[i % RING] = norm(accelG);
  ++n_;
  const float x = dot(gyroDps, normalized(cfg::FLICK_AXIS, Vec3(0, 1, 0)));

  // A lobe is a stretch of rotation one way; it ends when the rate drops low or reverses.
  if (inLobe_ && (signOf(x) != cur_.sign || fabsf(x) < cfg::FLICK_LOBE_END_DPS)) {
    inLobe_ = false;
    if (cur_.peak >= cfg::FLICK_LOBE_DPS) {
      // A small bounce can split one stroke in two: merge same-way lobes that are close.
      if (lobes_ > 0 && last_.sign == cur_.sign && cur_.start - last_.end <= samples(cfg::FLICK_MERGE_MS)) {
        cur_.start = last_.start;
        cur_.peak = fmaxf(cur_.peak, last_.peak);
        last_ = cur_;
      } else {
        prev_ = last_;
        last_ = cur_;
        if (lobes_ < 2) ++lobes_;
      }
      if (lobes_ == 2) {
        const Lobe& a = prev_;
        const Lobe& b = last_;
        if (a.sign != b.sign && b.start - a.end <= samples(cfg::FLICK_GAP_MS) &&
            b.end - a.start <= samples(cfg::FLICK_BURST_MS) &&
            fmaxf(a.peak, b.peak) >= cfg::FLICK_PEAK_DPS) {
          // The hand may be pointing beforehand, but not swinging hard.
          const uint32_t pre = samples(cfg::FLICK_PRE_MS);
          const uint32_t from = a.start > pre ? a.start - pre : 0;
          const uint32_t to = a.start > samples(20) ? a.start - samples(20) : 1;
          pending_ = maxOver(w_, from, to) <= cfg::FLICK_PRE_MAX_DPS;
          pendStart_ = a.start;
          pendEnd_ = b.end;
        } else if (pending_ && b.start > pendEnd_) {
          pending_ = false;  // another big stroke after the pair: shaking, not a clean flick
        }
      }
    }
  }
  if (!inLobe_ && fabsf(x) >= cfg::FLICK_LOBE_END_DPS) {
    inLobe_ = true;
    cur_.start = i;
    cur_.sign = signOf(x);
    cur_.peak = 0;
  }
  if (inLobe_) {
    cur_.end = i;
    cur_.peak = fmaxf(cur_.peak, fabsf(x));
  }

  // Confirm once the hand has been calm for a moment after the flick.
  const uint32_t skip = samples(cfg::FLICK_POST_SKIP_MS);
  if (pending_ && i - pendEnd_ >= skip + samples(cfg::FLICK_POST_MS)) {
    pending_ = false;
    const bool calmAfter = maxOver(w_, pendEnd_ + skip, i) <= cfg::FLICK_POST_MAX_DPS;
    const bool jolt = maxOver(a_, pendStart_, i) >= cfg::FLICK_MIN_JOLT_G;
    const bool rested = !fired_ || (pendStart_ >= lastFire_ &&
                                    pendStart_ - lastFire_ >= samples(cfg::FLICK_REFRACTORY_MS));
    if (calmAfter && jolt && rested) {
      fired_ = true;
      lastFire_ = i;
      agoMs = (i - pendStart_) * 1000 / cfg::SAMPLE_HZ;
      return true;
    }
  }
  return false;
}
