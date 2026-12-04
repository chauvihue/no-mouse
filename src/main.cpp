// No Mouse — hand-strapped BLE mouse (ESP32 + MPU-6050)
//
// Pipeline (500 Hz):
//   MPU-6050 -> MotionFrontend (bias, gravity, stillness, heading frame)
//            -> PointerMapper  (Hybrid: gyro yaw -> x, stroke-gated accel -> y)
//            -> HidOutput      (sub-pixel accumulation, clutch, clicks, BLE @ 100 Hz)
//
// Serial commands (921600 baud): h = help, m = cycle mode, l = toggle CSV log,
//                                c = recalibrate, s = status
//
// Library: ESP32-BLE-Mouse (pulled in by lib_deps in platformio.ini)

#include <Arduino.h>  // needed in a .cpp (the Arduino IDE adds this to .ino files automatically)
#include <Wire.h>
#include "config.h"
#include "mpu6050.h"
#include "motion_frontend.h"
#include "pointer_mapper.h"
#include "hid_output.h"
#include "buttons.h"
#include "logger.h"

Mpu6050 imu;
MotionFrontend motion;
PointerMapper mapper;
HidOutput hid;
Logger logger;
DebouncedButton btnClutch, btnLeft, btnRight;

constexpr uint32_t SAMPLE_PERIOD_US = 1000000UL / cfg::SAMPLE_HZ;
uint32_t nextSampleUs = 0;
uint32_t lastSampleUs = 0;
uint32_t i2cErrors = 0;
uint32_t overruns = 0;

// Blocks until the hand is held still long enough to calibrate.
void calibrate() {
  Serial.println("Calibrating: hold your hand still in a comfortable neutral pose...");
  while (true) {
    motion.calReset();
    uint32_t start = millis();
    uint32_t next = micros();
    while (millis() - start < cfg::BOOT_CAL_MS) {
      if ((int32_t)(micros() - next) < 0) continue;
      next += SAMPLE_PERIOD_US;
      ImuSample s;
      if (imu.read(s)) motion.calAdd(s);
      digitalWrite(cfg::PIN_LED, (millis() / 100) % 2);  // fast blink
    }
    if (motion.calFinish()) break;
    Serial.println("  moved during calibration (or IMU not reading ~1 g) - retrying");
  }
  digitalWrite(cfg::PIN_LED, LOW);
  mapper.reset();
  Serial.println("Calibrated.");
  nextSampleUs = micros();
  lastSampleUs = nextSampleUs;
}

void printHelp() {
  Serial.println("Commands: h=help  m=cycle mode  l=toggle CSV log  c=recalibrate  s=status");
}

void printStatus() {
  Serial.printf("mode=%s  ble=%s  log=%s  i2c_err=%lu  overruns=%lu  whoami=0x%02X\n",
                modeName(mapper.mode()), hid.connected() ? "connected" : "waiting",
                logger.enabled() ? "on" : "off", (unsigned long)i2cErrors,
                (unsigned long)overruns, imu.whoAmI());
}

void handleSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    switch (c) {
      case 'h': printHelp(); break;
      case 's': printStatus(); break;
      case 'l': logger.setEnabled(!logger.enabled()); break;
      case 'c': calibrate(); break;
      case 'm': {
        PointerMode next = (PointerMode)(((int)mapper.mode() + 1) % 3);
        mapper.setMode(next);
        Serial.printf("Mode: %s\n", modeName(next));
        break;
      }
      default: break;
    }
  }
}

void setup() {
  Serial.setTxBufferSize(4096);  // logging at 250 Hz must not block the loop
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  // On the S3's built-in USB, a full buffer (cable plugged in but no program
  // reading the port) makes every print wait. Drop the text instead.
  Serial.setTxTimeoutMs(0);
#endif
  Serial.begin(cfg::SERIAL_BAUD);
  delay(200);
  Serial.println("\n=== No Mouse ===");

  pinMode(cfg::PIN_LED, OUTPUT);
  btnClutch.begin(cfg::PIN_CLUTCH, cfg::BUTTONS_ACTIVE_LOW, cfg::DEBOUNCE_MS);
  btnLeft.begin(cfg::PIN_LEFT_CLICK, cfg::BUTTONS_ACTIVE_LOW, cfg::DEBOUNCE_MS);
  btnRight.begin(cfg::PIN_RIGHT_CLICK, cfg::BUTTONS_ACTIVE_LOW, cfg::DEBOUNCE_MS);

  // Start Bluetooth first, so "No Mouse" can be paired even while the sensor
  // check or calibration below is still waiting.
  hid.begin();
  Serial.printf("Bluetooth: advertising as \"%s\"\n", cfg::BLE_NAME);

  Wire.begin(cfg::PIN_SDA, cfg::PIN_SCL);
  Wire.setClock(cfg::I2C_HZ);
  while (!imu.begin(Wire, cfg::MPU_ADDR, cfg::MPU_DLPF_CFG, cfg::SAMPLE_HZ)) {
    Serial.printf("MPU-6050 not found - check wiring (SDA %d, SCL %d, 3.3V, AD0->GND)\n",
                  cfg::PIN_SDA, cfg::PIN_SCL);
    delay(1000);
  }
  Serial.printf("MPU-6050 WHO_AM_I = 0x%02X\n", imu.whoAmI());

  calibrate();
  mapper.setMode(cfg::DEFAULT_MODE);
  Serial.printf("Mode: %s\n", modeName(mapper.mode()));

  logger.setEnabled(cfg::LOG_AT_BOOT);
  printHelp();
}

void loop() {
  handleSerial();

  uint32_t nowUs = micros();
  uint32_t nowMs = millis();
  hid.service(nowMs);

  // ---- fixed-rate sampling ----
  if ((int32_t)(nowUs - nextSampleUs) < 0) return;
  nextSampleUs += SAMPLE_PERIOD_US;
  if ((int32_t)(nowUs - nextSampleUs) > (int32_t)(5 * SAMPLE_PERIOD_US)) {  // fell far behind
    nextSampleUs = nowUs + SAMPLE_PERIOD_US;
    overruns++;
  }
  float dt = (nowUs - lastSampleUs) * 1e-6f;
  lastSampleUs = nowUs;
  dt = clampf(dt, 0.5f / cfg::SAMPLE_HZ, 5.0f / cfg::SAMPLE_HZ);

  ImuSample s;
  if (!imu.read(s)) {
    i2cErrors++;
    return;
  }

  motion.update(s, dt);
  const MotionState& m = motion.state();

  // ---- buttons ----
  if (btnClutch.update(nowMs)) {
    hid.setClutch(btnClutch.pressed());
    if (!btnClutch.pressed()) mapper.reset();  // fresh start after repositioning the hand
  }
  if (btnLeft.update(nowMs)) {
    btnLeft.pressed() ? hid.press(HidOutput::LEFT, nowMs) : hid.release(HidOutput::LEFT, nowMs);
  }
  if (btnRight.update(nowMs)) {
    btnRight.pressed() ? hid.press(HidOutput::RIGHT, nowMs) : hid.release(HidOutput::RIGHT, nowMs);
  }
  // Gesture clicks: detect your gesture here and call hid.press()/hid.release()
  // the same way; the freeze/undo logic then applies automatically.

  // ---- pointer ----
  Vec2 rate = mapper.update(m, dt);
  if (hid.clutched()) mapper.reset();
  hid.addMotion(rate, dt, nowMs);

  // The S3's LED is an addressable RGB LED: only write it when the state changes.
  static int ledState = -1;
  int ledNow = hid.connected() ? HIGH : LOW;
  if (ledNow != ledState) {
    ledState = ledNow;
    digitalWrite(cfg::PIN_LED, ledNow);
    Serial.println(ledNow ? "Bluetooth: connected" : "Bluetooth: waiting for connection");
  }
  logger.log(nowUs, s, m, mapper, rate, hid.clutched());
}
