#include "mpu6050.h"

namespace {
constexpr uint8_t REG_SMPLRT_DIV = 0x19;
constexpr uint8_t REG_CONFIG = 0x1A;
constexpr uint8_t REG_GYRO_CONFIG = 0x1B;
constexpr uint8_t REG_ACCEL_CONFIG = 0x1C;
constexpr uint8_t REG_ACCEL_XOUT_H = 0x3B;
constexpr uint8_t REG_PWR_MGMT_1 = 0x6B;
constexpr uint8_t REG_WHO_AM_I = 0x75;
}  // namespace

bool Mpu6050::begin(TwoWire& wire, uint8_t addr, uint8_t dlpfCfg, uint32_t sampleHz) {
  wire_ = &wire;
  addr_ = addr;

  if (!writeReg(REG_PWR_MGMT_1, 0x80)) return false;  // device reset
  delay(100);
  if (!writeReg(REG_PWR_MGMT_1, 0x01)) return false;  // wake, clock = PLL on gyro X
  delay(10);

  uint8_t who = 0;
  if (readRegs(REG_WHO_AM_I, &who, 1)) whoAmI_ = who;  // 0x68 on genuine parts; clones vary

  // With the DLPF enabled the internal rate is 1 kHz: rate = 1000 / (1 + div).
  uint32_t div = sampleHz >= 1000 ? 0 : (1000 / sampleHz) - 1;
  writeReg(REG_CONFIG, dlpfCfg & 0x07);
  writeReg(REG_SMPLRT_DIV, (uint8_t)div);
  writeReg(REG_GYRO_CONFIG, 0x08);   // +-500 dps
  writeReg(REG_ACCEL_CONFIG, 0x00);  // +-2 g
  delay(50);
  return true;
}

bool Mpu6050::read(ImuSample& out) {
  uint8_t b[14];
  if (!readRegs(REG_ACCEL_XOUT_H, b, 14)) return false;
  auto s16 = [&](int i) { return (int16_t)((b[i] << 8) | b[i + 1]); };
  out.accel_g = Vec3(s16(0), s16(2), s16(4)) * (1.0f / ACCEL_LSB_PER_G);
  out.temp_c = s16(6) / 340.0f + 36.53f;
  out.gyro_dps = Vec3(s16(8), s16(10), s16(12)) * (1.0f / GYRO_LSB_PER_DPS);
  return true;
}

bool Mpu6050::writeReg(uint8_t reg, uint8_t val) {
  wire_->beginTransmission(addr_);
  wire_->write(reg);
  wire_->write(val);
  return wire_->endTransmission() == 0;
}

bool Mpu6050::readRegs(uint8_t reg, uint8_t* buf, uint8_t n) {
  wire_->beginTransmission(addr_);
  wire_->write(reg);
  if (wire_->endTransmission(false) != 0) return false;
  if (wire_->requestFrom(addr_, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = wire_->read();
  return true;
}
