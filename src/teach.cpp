#include <algorithm>
#include <cmath>
#include "across_roll_model.h"
#include "teach.h"

namespace {
bool fitWristRoll(const ClickCandidate (&left)[TEACH_TAPS],
                  const ClickCandidate (&right)[TEACH_TAPS], ClickProfile& profile) {
  const ClickCandidate* classes[] = {left, right};
  float means[2][3] = {};
  float cov[3][3] = {};
  for (int side = 0; side < 2; ++side) {
    for (int n = 0; n < TEACH_TAPS; ++n) {
      const Vec3& k = classes[side][n].kick;
      means[side][0] += k.x / TEACH_TAPS;
      means[side][1] += k.y / TEACH_TAPS;
      means[side][2] += k.z / TEACH_TAPS;
    }
    for (int n = 0; n < TEACH_TAPS; ++n) {
      const Vec3& k = classes[side][n].kick;
      const float d[] = {k.x - means[side][0], k.y - means[side][1], k.z - means[side][2]};
      for (int i = 0; i < 3; ++i) {
        for (int j = 0; j < 3; ++j) cov[i][j] += d[i] * d[j] / (2 * TEACH_TAPS - 2);
      }
    }
  }

  const float trace = cov[0][0] + cov[1][1] + cov[2][2];
  if (trace <= 0) return false;
  // Shrink the estimated covariance 30% toward a sphere, as in Dev's Teach.
  float system[3][4];
  for (int i = 0; i < 3; ++i) {
    for (int j = 0; j < 3; ++j) system[i][j] = 0.7f * cov[i][j] + (i == j ? 0.1f * trace : 0);
    system[i][3] = means[0][i] - means[1][i];
  }
  for (int i = 0; i < 3; ++i) {
    int pivot = i;
    for (int j = i + 1; j < 3; ++j) {
      if (fabsf(system[j][i]) > fabsf(system[pivot][i])) pivot = j;
    }
    if (fabsf(system[pivot][i]) < 1e-12f) return false;
    std::swap(system[pivot], system[i]);
    const float scale = system[i][i];
    for (int col = i; col < 4; ++col) system[i][col] /= scale;
    for (int j = 0; j < 3; ++j) {
      if (j == i) continue;
      const float factor = system[j][i];
      for (int col = i; col < 4; ++col) system[j][col] -= factor * system[i][col];
    }
  }

  Vec3 weights(system[0][3], system[1][3], system[2][3]);
  const Vec3 center(means[0][0] + means[1][0], means[0][1] + means[1][1], means[0][2] + means[1][2]);
  const float bias = -0.5f * dot(weights, center);
  if (!(std::isfinite(weights.x) && std::isfinite(weights.y) && std::isfinite(weights.z) && std::isfinite(bias))) return false;
  profile.kickWeights = weights;
  profile.kickBias = bias;
  return true;
}
}  // namespace

ClickProfile fitClickProfile(const ClickCandidate (&left)[TEACH_TAPS],
                             const ClickCandidate (&right)[TEACH_TAPS]) {
  auto profile = across_roll_model::prior();
  for (int feature = 0; feature < 2; ++feature) {
    float values[2 * TEACH_TAPS];
    for (int n = 0; n < TEACH_TAPS; ++n) {
      values[n] = left[n].sideFeatures[feature];
      values[TEACH_TAPS + n] = right[n].sideFeatures[feature];
    }
    std::sort(values, values + 2 * TEACH_TAPS);
    const float ref = (values[TEACH_TAPS - 1] + values[TEACH_TAPS]) * 0.5f;
    profile.ref[feature] = ref;
    float sumLeft = 2 * profile.left[feature], sumRight = 2 * profile.right[feature];
    for (int n = 0; n < TEACH_TAPS; ++n) {
      sumLeft += left[n].sideFeatures[feature] - ref;
      sumRight += right[n].sideFeatures[feature] - ref;
    }
    profile.left[feature] = sumLeft / (2 + TEACH_TAPS);
    profile.right[feature] = sumRight / (2 + TEACH_TAPS);
  }

  float lowestScore = left[0].tapScore;
  float lowestPeak = left[0].peakG;
  for (int n = 0; n < TEACH_TAPS; ++n) {
    lowestScore = fminf(lowestScore, fminf(left[n].tapScore, right[n].tapScore));
    lowestPeak = fminf(lowestPeak, fminf(left[n].peakG, right[n].peakG));
  }
  profile.gateShift = clampf(lowestScore - 0.5f - across_roll_model::TAP_THRESHOLD, -3, 0);
  profile.ampMinG = clampf(0.6f * lowestPeak, 0.03f, across_roll_model::AMP_MIN_G);
  fitWristRoll(left, right, profile);
  return profile;
}

bool validClickProfile(const ClickProfile& p) {
  for (int i = 0; i < 2; ++i) {
    if (!std::isfinite(p.ref[i]) || !std::isfinite(p.left[i]) || !std::isfinite(p.right[i])) return false;
  }
  return std::isfinite(p.kickWeights.x) && std::isfinite(p.kickWeights.y) &&
         std::isfinite(p.kickWeights.z) && std::isfinite(p.kickBias) &&
         p.gateShift >= -3 && p.gateShift <= 0 &&
         p.ampMinG >= 0.03f && p.ampMinG <= across_roll_model::AMP_MIN_G;
}
