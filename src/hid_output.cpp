#include "hid_output.h"
#include <BleMouse.h>

static BleMouse bleMouse(cfg::BLE_NAME, cfg::BLE_MAKER, 100);

void HidOutput::begin() { bleMouse.begin(); }

bool HidOutput::connected() const { return bleMouse.isConnected(); }

void HidOutput::addMotion(Vec2 pxPerSec, float dt, uint32_t nowMs) {
  if (clutch_) return;
  if ((int32_t)(nowMs - freezeUntilMs_) < 0) return;  // frozen around a click
  accX_ = clampf(accX_ + pxPerSec.x * dt, -1000.0f, 1000.0f);
  accY_ = clampf(accY_ + pxPerSec.y * dt, -1000.0f, 1000.0f);
}

void HidOutput::service(uint32_t nowMs) {
  if (nowMs - lastReportMs_ < 1000 / cfg::REPORT_HZ) return;
  lastReportMs_ = nowMs;

  // take whole pixels, keep the fraction for next time
  int dx = (int)clampf(accX_, -127.0f, 127.0f);
  int dy = (int)clampf(accY_, -127.0f, 127.0f);
  accX_ -= dx;
  accY_ -= dy;
  lastDx_ = dx;
  lastDy_ = dy;

  if (!connected()) {  // don't let motion pile up while unpaired
    accX_ = accY_ = 0;
    return;
  }
  if (dx == 0 && dy == 0) return;

  sendMove(dx, dy);
  hist_[histIdx_] = {nowMs, (int16_t)dx, (int16_t)dy};
  histIdx_ = (histIdx_ + 1) % HIST;
}

void HidOutput::sendMove(int dx, int dy) {
  while (dx != 0 || dy != 0) {
    int sx = dx > 127 ? 127 : (dx < -127 ? -127 : dx);
    int sy = dy > 127 ? 127 : (dy < -127 ? -127 : dy);
    bleMouse.move((signed char)sx, (signed char)sy);
    dx -= sx;
    dy -= sy;
  }
}

void HidOutput::undoRecent(uint32_t nowMs) {
  int sx = 0, sy = 0;
  for (auto& h : hist_) {
    if (h.ms != 0 && nowMs - h.ms <= cfg::CLICK_UNDO_MS) {
      sx += h.dx;
      sy += h.dy;
    }
    h = {0, 0, 0};
  }
  if ((sx || sy) && connected()) sendMove(-sx, -sy);
}

void HidOutput::setClutch(bool held) {
  if (held && !clutch_) accX_ = accY_ = 0;
  clutch_ = held;
}

void HidOutput::press(Button b, uint32_t nowMs) {
  accX_ = accY_ = 0;
  if (cfg::CLICK_UNDO_MS > 0) undoRecent(nowMs);
  freezeUntilMs_ = nowMs + cfg::CLICK_FREEZE_MS;
  if (connected()) bleMouse.press(b == LEFT ? MOUSE_LEFT : MOUSE_RIGHT);
}

void HidOutput::release(Button b, uint32_t nowMs) {
  accX_ = accY_ = 0;
  freezeUntilMs_ = nowMs + cfg::CLICK_FREEZE_MS;
  if (connected()) bleMouse.release(b == LEFT ? MOUSE_LEFT : MOUSE_RIGHT);
}
