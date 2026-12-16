// motion_frontend.h — turns raw IMU samples into heading-frame linear
// acceleration and tilt-compensated rotation rates.
//
//   * Gyro bias and gravity (+ accel bias) are learned while the hand is still.
//   * Gravity comes from the selected fusion mode. Madgwick uses accel correction
//     while still and carries orientation with the gyro during motion.
//   * "Forward" is re-captured at every rest from the sensor's forward axis,
//     so it follows where the hand points (no magnetometer needed).
#pragma once
#include "mpu6050.h"
#include "vec3.h"
#include "config.h"
#include "madgwick.h"

struct MotionState {
  bool still = true;
  Vec3 gyro_dps;              // bias-corrected, body frame
  float omega_mag_dps = 0;    // |gyro|
  float yaw_rate_dps = 0;     // about world-up; + = hand turning LEFT
  float pitch_down_dps = 0;   // about hand-left axis; + = fingertips tipping DOWN
  float a_fwd = 0;            // m/s^2, linear accel toward fingertips (horizontal)
  float a_left = 0;           // m/s^2, linear accel to the hand's left (horizontal)
  Vec3 g_body;                // current gravity estimate (g units, body frame)
};

class MotionFrontend {
 public:
  // Boot calibration: call calReset(), feed samples with calAdd() while the
  // hand is held still, then calFinish(). Returns false if it moved.
  void calReset();
  void calAdd(const ImuSample& s);
  bool calFinish();

  void update(const ImuSample& s, float dt, bool inStroke, bool settling);
  const MotionState& state() const { return st_; }

 private:
  void rebuildHeading();

  // calibration accumulators
  Vec3 calAcc_, calGyr_, calAccHalf_;
  Vec3 calGyrMin_, calGyrMax_;
  int calN_ = 0;

  Madgwick orientation_;
  Vec3 gyroBias_;
  Vec3 gBody_ = Vec3(0, 0, 1);
  float gMag_ = 1.0f;
  Vec3 up_ = Vec3(0, 0, 1), fwd_ = Vec3(1, 0, 0), left_ = Vec3(0, 1, 0);

  // stillness: running window over |a|
  float win_[cfg::STILL_WINDOW] = {0};
  int winIdx_ = 0, winFill_ = 0;
  float winSum_ = 0, winSumSq_ = 0;
  int stillCount_ = 0, quietCount_ = 0;

  // steadiness: raw readings since the rate or gravity last changed
  bool steady(const ImuSample& s, bool calm);
  int steadyCount_ = 0;
  Vec3 steadyAcc_, steadyMin_, steadyMax_;

  float aFwdLpf_ = 0, aLeftLpf_ = 0;
  MotionState st_;
};
