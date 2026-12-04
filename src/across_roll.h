#pragma once
#include "config.h"
#include "mpu6050.h"

enum class ClickButton : uint8_t { Left = 1, Right = 2 };

struct ClickCandidate {
  ClickButton button;
  bool accepted;
  float peakG;
  float tapScore;
  float sideFeatures[2];
  Vec3 kick;
};

struct ClickProfile {
  float ref[2];
  float left[2];
  float right[2];
  Vec3 kickWeights;
  float kickBias;
  float gateShift;
  float ampMinG;
};

class AcrossRoll {
 public:
  AcrossRoll();
  void reset();
  void setProfile(const ClickProfile& profile) { profile_ = profile; }
  bool step(const ImuSample& sample, ClickCandidate& event, bool teaching = false);

 private:
  struct Biquad {
    void configure(double frequency, bool lowpass = false);
    double process(double input);
    double b0, b1, a1, a2;
    double x1, x2, y1, y2;
    bool lowpass;
    bool started = false;
  };

  struct Frame {
    float a20, a5, alf;
    Vec3 accel, gyro2;
  };

  static constexpr int HISTORY = 2048;
  static constexpr int NOISE_BINS = 600;
  static constexpr int BIN_SAMPLES = 10;
  static constexpr uint32_t DECISION = 150;
  static constexpr uint32_t READY = 1300;

  void updateNoise(float peak);
  const Frame& at(uint32_t index) const { return ring_[index & (HISTORY - 1)]; }
  double rms(float Frame::*field, uint32_t first, uint32_t last) const;
  Vec3 meanAccel(uint32_t first, uint32_t last) const;
  int halfWidth(uint32_t peak) const;
  void features(uint32_t peak, ClickCandidate& event) const;

  Biquad hp20_[3], hp5_[3], lp10_[3], hp1_[3], hp2g_[3];
  Frame ring_[HISTORY];
  float bins_[NOISE_BINS], scratch_[NOISE_BINS];
  int binPos_ = 0, binCount_ = 0, binFill_ = 0;
  float binMax_ = 0, noise_ = 0;
  uint32_t samples_ = 0, lastTap_ = 0;
  bool ready_ = false;
  ClickProfile profile_;
};
