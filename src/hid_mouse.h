#pragma once
#include "across_roll.h"

class HidMouse {
 public:
  void begin();
  void accumulate(Vec2 delta, float wheel = 0);  // wheel in notches, + = scroll up
  void click(ClickButton button, uint32_t now);
  void service(uint32_t now);
  void stopMotion(uint32_t now);
  // Undoes the cursor motion sent since `sinceMs` (millis()), then stops all motion.
  void rewind(uint32_t sinceMs, uint32_t now);

 private:
  struct MotionReport {
    uint32_t ms;
    int16_t x, y;
  };
  static constexpr uint32_t LOOKBACK_MS =
      cfg::CLICK_LOOKBACK_MS > cfg::TOGGLE_LOOKBACK_MS ? cfg::CLICK_LOOKBACK_MS : cfg::TOGGLE_LOOKBACK_MS;
  static constexpr int HISTORY = 1 + LOOKBACK_MS / cfg::REPORT_MS;

  void clearMotion();
  bool syncConnection();
  void setRewind(uint32_t sinceMs);
  void sendClick(uint32_t now);
  Vec2 delta_;
  float wheel_ = 0;
  MotionReport history_[HISTORY] = {};
  int historyNext_ = 0, historyCount_ = 0;
  uint32_t connection_ = 0, samples_ = 0, clickAt_ = 0;
  bool freezing_ = false;
  uint8_t buttons_ = 0, pending_ = 0;  // held on the host / still to be pressed
  int16_t rewindX_ = 0, rewindY_ = 0;
};
