// buttons.h — debounced digital input.
#pragma once
#include <Arduino.h>

class DebouncedButton {
 public:
  void begin(int pin, bool activeLow, uint32_t debounceMs) {
    pin_ = pin;
    activeLow_ = activeLow;
    debounceMs_ = debounceMs;
    pinMode(pin_, activeLow_ ? INPUT_PULLUP : INPUT_PULLDOWN);
    stable_ = raw();
    lastRaw_ = stable_;
  }

  // Returns true when the debounced state changed this call.
  bool update(uint32_t nowMs) {
    bool r = raw();
    if (r != lastRaw_) {
      lastRaw_ = r;
      lastChange_ = nowMs;
    }
    if (r != stable_ && (nowMs - lastChange_) >= debounceMs_) {
      stable_ = r;
      return true;
    }
    return false;
  }

  bool pressed() const { return stable_; }

 private:
  bool raw() const { return digitalRead(pin_) == (activeLow_ ? LOW : HIGH); }

  int pin_ = -1;
  bool activeLow_ = true;
  uint32_t debounceMs_ = 15;
  bool stable_ = false, lastRaw_ = false;
  uint32_t lastChange_ = 0;
};
