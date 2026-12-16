#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>
#include "across_roll.h"
#include "flick_toggle.h"
#include "hid_mouse.h"
#include "hybrid.h"
#include "teach.h"

namespace {
constexpr uint32_t DRAIN_US = 4000;
constexpr uint32_t CALIBRATION_SAMPLES = cfg::BOOT_CAL_MS * cfg::SAMPLE_HZ / 1000;
constexpr char PROFILE_NAMESPACE[] = "no-mouse";
constexpr char PROFILE_KEY[] = "across-roll-v1";

Mpu6050 imu;
HybridPointer pointer;
AcrossRoll clicks;
HidMouse mouse;
FlickToggle toggle;
bool mouseOn = true;  // flipped by the wrist flick
bool sensorReady = false, calibrated = false;
uint32_t calibrationSamples = 0;

enum class TeachStage { Idle, Index, AwaitPinky, Pinky };
TeachStage teachStage = TeachStage::Idle;
ClickCandidate leftTaps[TEACH_TAPS], rightTaps[TEACH_TAPS];
int tapsSeen = 0;
uint32_t teachStarted = 0;
bool saveProfile = false;

void loadClickProfile() {
  Preferences storage;
  if (!storage.begin(PROFILE_NAMESPACE, true)) return;
  ClickProfile profile;
  if (storage.getBytesLength(PROFILE_KEY) == sizeof(profile) &&
      storage.getBytes(PROFILE_KEY, &profile, sizeof(profile)) == sizeof(profile) &&
      validClickProfile(profile)) {
    clicks.setProfile(profile);
    Serial.println("Loaded taught click profile.");
  }
}

void saveClickProfile() {
  saveProfile = false;
  const ClickProfile profile = fitClickProfile(leftTaps, rightTaps);
  if (!validClickProfile(profile)) {
    Serial.println("Teaching failed. Enter i to try again.");
    return;
  }
  clicks.setProfile(profile);
  Preferences storage;
  const bool saved = storage.begin(PROFILE_NAMESPACE, false) &&
                     storage.putBytes(PROFILE_KEY, &profile, sizeof(profile)) == sizeof(profile);
  Serial.println(saved ? "Click profile saved." : "Click profile active for this session. Storage failed.");
}

void calibrate() {
  calibrated = false;
  calibrationSamples = 0;
  pointer.motion().calReset();
  pointer.resetPointer();
  clicks.reset();
  toggle.reset();
  teachStage = TeachStage::Idle;
  mouse.stopMotion(millis());
  Serial.println("Hold the sensor still until calibrated.");
}

void startTeach(TeachStage stage) {
  teachStage = stage;
  tapsSeen = 0;
  teachStarted = millis();
  mouse.stopMotion(teachStarted);
  Serial.println(stage == TeachStage::Index
                     ? "Tap your index finger five times, one tap per second."
                     : "Tap your pinky five times, one tap per second.");
}

void handleSerial() {
  if (!Serial.available()) return;
  switch (Serial.read()) {
    case 'i':
      if (calibrated) startTeach(TeachStage::Index);
      break;
    case 'p':
      if (teachStage == TeachStage::AwaitPinky) startTeach(TeachStage::Pinky);
      break;
    case 'x':
      teachStage = TeachStage::Idle;
      Serial.println("Teaching canceled.");
      break;
    case 'c':
      calibrate();
      break;
    case '?':
      Serial.println("i: teach index  p: teach pinky  x: cancel teaching  c: recalibrate motion");
      break;
  }
}

void collectTaughtTap(const ClickCandidate& tap, uint32_t now) {
  if (now - teachStarted < 400) return;
  const bool index = teachStage == TeachStage::Index;
  auto& samples = index ? leftTaps : rightTaps;
  samples[tapsSeen++] = tap;
  Serial.printf("Tap %d/%d\n", tapsSeen, TEACH_TAPS);
  if (tapsSeen < TEACH_TAPS) return;
  teachStage = index ? TeachStage::AwaitPinky : TeachStage::Idle;
  if (index) Serial.println("Enter p when ready to teach pinky taps.");
  else saveProfile = true;
}

void processSample(const ImuSample& sample) {
  const bool teaching = teachStage == TeachStage::Index || teachStage == TeachStage::Pinky;
  ClickCandidate tap;
  const bool found = clicks.step(sample, tap, teaching);
  if (!calibrated) {
    pointer.motion().calAdd(sample);
    if (++calibrationSamples == CALIBRATION_SAMPLES) {
      calibrated = pointer.motion().calFinish();
      if (calibrated) Serial.println("Calibrated. Enter i to teach clicks, or ? for commands.");
      else calibrate();
    }
    return;
  }

  const Vec2 rate = pointer.update(sample);
  const auto now = millis();
  uint32_t flickAgoMs = 0;
  const bool flick = cfg::FLICK_TOGGLE &&
                     toggle.step(pointer.motion().state().gyro_dps, sample.accel_g, flickAgoMs);
  if (teaching && found) collectTaughtTap(tap, now);
  if (teachStage != TeachStage::Idle || teaching || saveProfile) return;
  if (flick) {
    mouseOn = !mouseOn;
    // Turning off: undo the cursor jump the flick itself caused.
    if (mouseOn) {
      mouse.stopMotion(now);
      pointer.resetScroll();
    } else {
      mouse.rewind(now - flickAgoMs - cfg::TOGGLE_MARGIN_MS, now);
    }
    Serial.println(mouseOn ? "Mouse ON (flick again to turn off)" : "Mouse OFF (flick to turn on)");
  }
  if (!mouseOn) return;
  // A flick's jolt can look like a tap. Real taps come with the hand turning slowly.
  if (found && toggle.recentPeakDps(cfg::CLICK_GATE_MS) <= cfg::CLICK_GATE_DPS) mouse.click(tap.button, now);
  mouse.accumulate(rate * cfg::DT, pointer.scrollRate() * cfg::DT);
}
}  // namespace

void setup() {
  Serial.setTxBufferSize(1024);
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  Serial.setTxTimeoutMs(0);
#endif
  Serial.begin(115200);
  loadClickProfile();
  Wire.begin(cfg::PIN_SDA, cfg::PIN_SCL, 400000);
  Wire.setTimeOut(10);
  mouse.begin();
  Serial.printf("Pair %s in Bluetooth settings.\n", cfg::BLE_NAME);
}

void loop() {
  handleSerial();
  mouse.service(millis());
  if (!sensorReady) {
    static uint32_t lastAttempt = 0;
    if (lastAttempt && millis() - lastAttempt < 1000) {
      delay(1);
      return;
    }
    sensorReady = imu.begin();
    lastAttempt = millis();
    if (sensorReady) calibrate();
    else Serial.println("MPU-6050 unavailable at 0x68. Check SDA on GPIO 8 and SCL on GPIO 17.");
    return;
  }

  static uint32_t lastDrain = 0, lastWarning = 0;
  const auto now = micros();
  if (now - lastDrain >= DRAIN_US) {
    lastDrain = now;
    const auto result = imu.drain(processSample);
    if (result != Mpu6050::Result::Ok) {
      if (millis() - lastWarning >= 1000) {
        lastWarning = millis();
        Serial.println("IMU readings interrupted.");
      }
      sensorReady = result != Mpu6050::Result::Offline;
      // A short gap leaves the gyro bias and gravity valid, so the cursor carries on. Recalibrating would
      // stop the mouse until the hand is still. Only the tap filters need unbroken samples. The flick must
      // survive a gap, because the jolt of a flick can itself interrupt the sensor.
      if (sensorReady && calibrated) clicks.reset();
      else calibrate();
    }
    if (saveProfile) saveClickProfile();
  }
  delay(1);
}
