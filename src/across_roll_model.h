#pragma once
#include "across_roll.h"

namespace across_roll_model {
// Hue's across-roll coefficients from Dev algorithms/clicks/models/across-roll.ts (a1c6ab7).
// Feature order: lratio, lhw, lpost150, prelf1s, lpre1s, prelf, gAngAcross.
constexpr double TAP_MEAN[] = {2.24729, 1.743916, -2.4428, -2.765865, 2.830995, -1.978075, 1.669828};
constexpr double TAP_STD[] = {0.9250873, 0.8109007, 0.8347841, 1.401077, 1.198544, 1.217685, 1.291376};
constexpr double TAP_WEIGHTS[] = {0.05605091, 0.673053, -0.7159883, -0.2734025, 0.2254883, -0.2370195, -0.8690881};
constexpr double TAP_BIAS = -0.4604781;
constexpr double TAP_THRESHOLD = -0.2072363;
constexpr float AMP_MIN_G = 0.05f;
constexpr double COV_DIAG_0 = 0.283231;
constexpr double COV_DIAG_1 = 0.01836051;
constexpr double COV_OFF_DIAG = 0.006288091;
constexpr double KICK_WEIGHT = 0.5;

inline ClickProfile prior() {
  return {{-0.8288218f, 0.2890804f}, {0.3214787f, -0.02333995f}, {-0.8010031f, -0.0301926f},
          {}, 0, 0, AMP_MIN_G};
}
}  // namespace across_roll_model
