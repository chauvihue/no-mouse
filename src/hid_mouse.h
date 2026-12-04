#pragma once
#include "across_roll.h"

class HidMouse {
 public:
  void begin();
  void accumulate(Vec2 delta);
  void click(ClickButton button, uint32_t now);
  void service(uint32_t now);
  void stopMotion(uint32_t now);

 private:
  struct MotionReport {
    uint32_t ms;
    int16_t x, y;
  };
  static constexpr int HISTORY = 1 + cfg::CLICK_LOOKBACK_MS / cfg::REPORT_MS;

  void clearMotion();
  bool syncConnection();
  Vec2 delta_;
  MotionReport history_[HISTORY] = {};
  int historyNext_ = 0, historyCount_ = 0;
  uint32_t connection_ = 0, lastReport_ = 0, clickAt_ = 0;
  bool freezing_ = false;
  uint8_t buttons_ = 0;
};
