// hid_output.h — BLE HID mouse: sub-pixel accumulation, report pacing,
// clutch, clicks with motion freeze and optional click "undo".
//
// The ESP32 sends only relative moves, so the OS clamps the cursor at the
// screen edges for free.
#pragma once
#include <Arduino.h>
#include "vec3.h"
#include "config.h"

class HidOutput {
 public:
  enum Button : uint8_t { LEFT = 1, RIGHT = 2 };

  void begin();
  bool connected() const;

  void addMotion(Vec2 pxPerSec, float dt, uint32_t nowMs);  // integrate cursor rate
  void service(uint32_t nowMs);                             // send a report at REPORT_HZ

  void setClutch(bool held);
  bool clutched() const { return clutch_; }
  void press(Button b, uint32_t nowMs);
  void release(Button b, uint32_t nowMs);

  // last report actually sent (for logging)
  int lastDx() const { return lastDx_; }
  int lastDy() const { return lastDy_; }

 private:
  void sendMove(int dx, int dy);
  void undoRecent(uint32_t nowMs);

  float accX_ = 0, accY_ = 0;
  uint32_t lastReportMs_ = 0, freezeUntilMs_ = 0;
  bool clutch_ = false;
  int lastDx_ = 0, lastDy_ = 0;

  struct Sent { uint32_t ms; int16_t dx, dy; };
  static constexpr int HIST = 32;
  Sent hist_[HIST] = {};
  int histIdx_ = 0;
};
