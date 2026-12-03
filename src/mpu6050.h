// mpu6050.h — minimal register-level MPU-6050 driver (no external library).
#pragma once
#include <Arduino.h>
#include <Wire.h>
#include "vec3.h"

struct ImuSample {
  Vec3 accel_g;    // specific force in g (reads +1 g "up" when still)
  Vec3 gyro_dps;   // angular rate in deg/s, NOT bias corrected
  float temp_c = 0;
};

class Mpu6050 {
 public:
  // Returns false if the chip does not respond.
  bool begin(TwoWire& wire, uint8_t addr, uint8_t dlpfCfg, uint32_t sampleHz);
  // Burst-reads accel, temp and gyro. Returns false on an I2C error.
  bool read(ImuSample& out);
  uint8_t whoAmI() const { return whoAmI_; }

 private:
  bool writeReg(uint8_t reg, uint8_t val);
  bool readRegs(uint8_t reg, uint8_t* buf, uint8_t n);

  TwoWire* wire_ = nullptr;
  uint8_t addr_ = 0x68;
  uint8_t whoAmI_ = 0;

  static constexpr float ACCEL_LSB_PER_G = 16384.0f;  // +-2 g
  static constexpr float GYRO_LSB_PER_DPS = 65.5f;    // +-500 dps
};
