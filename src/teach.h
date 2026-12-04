#pragma once
#include "across_roll.h"

constexpr int TEACH_TAPS = 5;
ClickProfile fitClickProfile(const ClickCandidate (&left)[TEACH_TAPS],
                             const ClickCandidate (&right)[TEACH_TAPS]);
bool validClickProfile(const ClickProfile& profile);
