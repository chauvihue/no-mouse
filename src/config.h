#pragma once
#include <stdint.h>
#include "vec3.h"

namespace cfg {
constexpr int PIN_SDA = 8;
constexpr int PIN_SCL = 17;
constexpr uint8_t MPU_ADDR = 0x68;
constexpr uint32_t SAMPLE_HZ = 1000;
constexpr float DT = 1.0f / SAMPLE_HZ;

// Sensor +Y points toward the fingertips on the team's mount.
const Vec3 SENSOR_FORWARD_AXIS(0, 1, 0);

constexpr uint32_t BOOT_CAL_MS = 1500;
constexpr float BOOT_CAL_MAX_GYRO_SPREAD_DPS = 4.0f;
constexpr int STILL_WINDOW = 64;
constexpr int STILL_HOLD = 60;
constexpr float STILL_ACC_DEV_G = 0.04f;
constexpr float STILL_VAR_G2 = 0.015f * 0.015f;
constexpr float STILL_GYRO_DPS = 6.0f;
constexpr float GRAVITY_REST_TAU_S = 0.25f;
constexpr float GRAVITY_MOVING_TAU_S = 0.5f;
constexpr float GYRO_BIAS_TAU_S = 2.0f;
constexpr float ACC_LPF_HZ = 30.0f;
constexpr bool CENTRIPETAL_COMP = true;
constexpr float FOREARM_RADIUS_M = 0.30f;

constexpr float A_DEADBAND = 0.010f * GRAVITY_MS2;
constexpr float A_START = 0.040f * GRAVITY_MS2;
constexpr float SIDEWAYS_IMPACT = 0.30f * GRAVITY_MS2;
constexpr int START_SAMPLES = 6;
constexpr float V_END = 0.03f;
constexpr float T_MIN_S = 0.08f;
constexpr float T_MAX_S = 1.5f;
constexpr float V_MAX = 1.5f;
constexpr float VEL_LEAK_TAU_S = 0.0f;
constexpr float SETTLE_MAX_S = 0.25f;
constexpr float ROT_GATE_DPS = 120.0f;
constexpr float YAW_START_GATE_DPS = 25.0f;
constexpr float V_DEADBAND = 0.03f;
constexpr float ACC_GAIN_MIN = 8000.0f;
constexpr float ACC_GAIN_MAX = 25000.0f;
constexpr float ACC_GAIN_SLOPE = 30000.0f;
constexpr float GYRO_DEADBAND_DPS = 3.0f;
constexpr float GYRO_GAIN_MIN = 20.0f;
constexpr float GYRO_GAIN_MAX = 60.0f;
constexpr float GYRO_GAIN_SLOPE = 0.4f;
constexpr float ONE_EURO_MINCUTOFF_HZ = 2.0f;
constexpr float ONE_EURO_BETA = 0.005f;
constexpr float ONE_EURO_DCUTOFF_HZ = 1.0f;
constexpr float POINTER_SCALE = 0.5f;

constexpr char BLE_NAME[] = "No Mouse Integration";
constexpr uint32_t REPORT_MS = 10;
constexpr uint32_t CLICK_LOOKBACK_MS = 170;
constexpr uint32_t CLICK_FREEZE_MS = 80;
constexpr uint32_t CLICK_PULSE_MS = 30;
}  // namespace cfg
