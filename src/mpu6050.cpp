#include <Arduino.h>
#include <Wire.h>
#include "config.h"
#include "mpu6050.h"

namespace {
constexpr uint8_t REG_SMPLRT_DIV = 0x19;
constexpr uint8_t REG_CONFIG = 0x1A;
constexpr uint8_t REG_GYRO_CONFIG = 0x1B;
constexpr uint8_t REG_ACCEL_CONFIG = 0x1C;
constexpr uint8_t REG_FIFO_EN = 0x23;
constexpr uint8_t REG_USER_CTRL = 0x6A;
constexpr uint8_t REG_PWR_MGMT_1 = 0x6B;
constexpr uint8_t REG_FIFO_COUNT = 0x72;
constexpr uint8_t REG_FIFO_DATA = 0x74;
constexpr int FRAME_BYTES = 12;
constexpr int FRAMES_PER_READ = 10;
constexpr int FIFO_FULL_ALIGNED = 1020;
static_assert(cfg::SAMPLE_HZ == 1000, "Update the sensor divider for a different sample rate");

bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(cfg::MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readRegisters(uint8_t reg, uint8_t* buf, size_t n) {
  Wire.beginTransmission(cfg::MPU_ADDR);
  Wire.write(reg);
  // The team's board needs a STOP between writing the register and reading it.
  if (Wire.endTransmission() != 0 || Wire.requestFrom(cfg::MPU_ADDR, n) != n) return false;
  for (size_t i = 0; i < n; ++i) buf[i] = Wire.read();
  return true;
}

bool repeatedWord(const uint8_t* frame) {
  for (int i = 2; i < FRAME_BYTES; i += 2) {
    if (frame[i] != frame[0] || frame[i + 1] != frame[1]) return false;
  }
  return true;
}

int16_t readWord(const uint8_t* p) {
  return static_cast<int16_t>((p[0] << 8) | p[1]);
}
}  // namespace

bool Mpu6050::restartFifo() {
  return writeRegister(REG_USER_CTRL, 0x00) && writeRegister(REG_USER_CTRL, 0x04) &&
         writeRegister(REG_USER_CTRL, 0x40);
}

bool Mpu6050::begin() {
  if (!(writeRegister(REG_PWR_MGMT_1, 0x01) &&
        writeRegister(REG_USER_CTRL, 0x00) &&
        writeRegister(REG_SMPLRT_DIV, 0x00) &&   // 1 kHz
        writeRegister(REG_CONFIG, 0x01) &&      // ~188 Hz bandwidth preserves taps
        writeRegister(REG_GYRO_CONFIG, 0x10) && // +/-1000 degrees/s
        writeRegister(REG_ACCEL_CONFIG, 0x10) && // +/-8 g
        writeRegister(REG_FIFO_EN, 0x78))) return false;
  delay(100);
  lastFrame_ = millis();
  return restartFifo();
}

// After a failed read: a short gap if samples were arriving until now, otherwise the sensor needs begin().
Mpu6050::Result Mpu6050::recover() {
  return restartFifo() && millis() - lastFrame_ < cfg::IMU_STALL_MS ? Result::Gap : Result::Offline;
}

Mpu6050::Result Mpu6050::drain(void (*consume)(const ImuSample&)) {
  uint8_t countBytes[2];
  if (!readRegisters(REG_FIFO_COUNT, countBytes, sizeof(countBytes))) {
    return recover();
  }
  const int count = (countBytes[0] << 8) | countBytes[1];
  if (count > FIFO_FULL_ALIGNED) return restartFifo() ? Result::Gap : Result::Offline;

  // A sensor that lost power answers again but sleeps with its FIFO off, so the count stays at zero.
  if (count < FRAME_BYTES) return millis() - lastFrame_ < cfg::IMU_STALL_MS ? Result::Ok : Result::Offline;

  uint8_t buf[FRAMES_PER_READ * FRAME_BYTES];
  for (int frames = count / FRAME_BYTES; frames > 0;) {
    const int n = min(frames, FRAMES_PER_READ);
    if (!readRegisters(REG_FIFO_DATA, buf, n * FRAME_BYTES)) {
      return recover();
    }
    for (int i = 0; i < n; ++i) {
      if (repeatedWord(buf + i * FRAME_BYTES)) return recover();
    }
    for (int i = 0; i < n; ++i) {
      const uint8_t* f = buf + i * FRAME_BYTES;
      const Vec3 accel(readWord(f), readWord(f + 2), readWord(f + 4));
      const Vec3 gyro(readWord(f + 6), readWord(f + 8), readWord(f + 10));
      consume({accel * (1.0f / 4096.0f), gyro * (1.0f / 32.8f)});
    }
    lastFrame_ = millis();
    frames -= n;
  }
  return Result::Ok;
}
