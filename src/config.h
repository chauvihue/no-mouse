// config.h — every pin, threshold and gain lives here.
//
// Values marked (TUNE) are engineering starting points, not measured values.
// Use log mode ('l' over Serial) + tools/analyze_log.py to tune them on your
// own hand and mounting.
#pragma once
#include <Arduino.h>  // for LED_BUILTIN
#include <stdint.h>
#include "vec3.h"

enum class PointerMode : uint8_t {
  Hybrid = 0,     // x = gyro yaw rate, y = stroke-gated accelerometer velocity (recommended)
  AccelBoth = 1,  // x and y = stroke-gated accelerometer velocity
  GyroBoth = 2,   // x = yaw rate, y = pitch rate (classic "air mouse", for A/B comparison)
};

namespace cfg {

// ---------------- Pins (ESP32-S3-DevKitC-1) ----------------
// Avoid GPIO 19/20 (USB D-/D+), 0/3/45/46 (strapping) and 35-37 (octal flash/PSRAM).
// SDA/SCL match firmware/imu_testing (the wiring on the team's board).
constexpr int PIN_SDA = 8;
constexpr int PIN_SCL = 17;
constexpr int PIN_CLUTCH = 4;        // hold = cursor frozen, release = resume
constexpr int PIN_LEFT_CLICK = 18;
constexpr int PIN_RIGHT_CLICK = 16;
constexpr int PIN_LED = LED_BUILTIN; // on-board RGB LED (the core drives it as white); lit when BLE connected
constexpr bool BUTTONS_ACTIVE_LOW = true;  // buttons wired pin -> GND, internal pull-up
constexpr uint32_t DEBOUNCE_MS = 15;

// ---------------- BLE ----------------
constexpr const char* BLE_NAME = "No Mouse";
constexpr const char* BLE_MAKER = "No Mouse Team";

// ---------------- Sampling ----------------
constexpr uint32_t SAMPLE_HZ = 500;      // IMU read + pipeline rate
constexpr uint32_t REPORT_HZ = 100;      // BLE mouse reports per second
constexpr uint8_t MPU_ADDR = 0x68;       // AD0 -> GND
constexpr uint8_t MPU_DLPF_CFG = 3;      // ~44 Hz bandwidth, ~4.9 ms delay
constexpr uint32_t I2C_HZ = 400000;

// ---------------- Mounting ----------------
// Which sensor axis points toward the fingertips (in sensor coordinates).
// Run log mode and push your hand forward: whichever of ax/ay/az spikes
// positive first is your forward axis. Example: chip's -Y points to fingers
// -> {0, -1, 0}.
const Vec3 SENSOR_FORWARD_AXIS(1.0f, 0.0f, 0.0f);

// Distance elbow -> sensor. Used to cancel the centripetal acceleration that a
// sideways forearm swing creates along the forward axis (it would otherwise
// look like a "backward" push). (TUNE)
constexpr bool CENTRIPETAL_COMP = true;
constexpr float FOREARM_RADIUS_M = 0.30f;

// ---------------- Boot calibration ----------------
constexpr uint32_t BOOT_CAL_MS = 1500;
constexpr float BOOT_CAL_MAX_GYRO_SPREAD_DPS = 4.0f;  // reject calibration if hand moved

// ---------------- Stillness detection (TUNE) ----------------
// A hand held in the air is never perfectly still (tremor), so these are looser
// than the foot-mounted ZUPT literature. Tighten them if the hand rests on a desk.
constexpr int STILL_WINDOW = 32;               // samples (64 ms at 500 Hz)
constexpr float STILL_ACC_DEV_G = 0.04f;       // | |a| - |g| | below this
constexpr float STILL_VAR_G2 = 0.015f * 0.015f;// variance of |a| over window below this
constexpr float STILL_GYRO_DPS = 6.0f;         // |omega| below this
constexpr int STILL_HOLD = 30;                 // consecutive samples (60 ms) to declare still

constexpr float GRAVITY_REST_TAU_S = 0.25f;    // how fast gravity re-converges at rest
constexpr float GYRO_BIAS_TAU_S = 2.0f;        // how fast gyro bias tracks at rest
constexpr float ACC_LPF_HZ = 30.0f;            // extra software low-pass on linear accel (0 = off)

// ---------------- Stroke detector (TUNE) ----------------
constexpr float A_DEADBAND = 0.010f * GRAVITY_MS2;   // m/s^2, soft deadband on linear accel
constexpr float A_START = 0.040f * GRAVITY_MS2;      // m/s^2, accel needed to start a stroke
constexpr int START_SAMPLES = 3;                     // consecutive samples above A_START
constexpr float V_END = 0.03f;                       // m/s, stroke ends when velocity falls below
constexpr float T_MIN_S = 0.08f;                     // stroke can't end on velocity before this
constexpr float T_MAX_S = 1.5f;                      // hard stroke timeout (drift guard)
constexpr float V_MAX = 1.5f;                        // m/s clamp
constexpr float VEL_LEAK_TAU_S = 0.0f;               // 0 = no leak inside a stroke; try 0.5-1.0
constexpr float SETTLE_MAX_S = 0.25f;                // after a stroke, block reverse strokes this long
constexpr float ROT_GATE_DPS = 120.0f;               // skip integration while rotating this fast
constexpr float YAW_START_GATE_DPS = 25.0f;          // Hybrid: no forward stroke starts during a sideways swing

// ---------------- Output: accelerometer velocity -> pixels (TUNE) ----------------
constexpr float V_DEADBAND = 0.03f;            // m/s
constexpr float ACC_GAIN_MIN = 8000.0f;        // px per metre at slow speed (5 cm -> 400 px)
constexpr float ACC_GAIN_MAX = 25000.0f;       // px per metre at fast speed
constexpr float ACC_GAIN_SLOPE = 30000.0f;     // extra px/m per (m/s)

// ---------------- Output: gyro rate -> pixels (TUNE) ----------------
constexpr float GYRO_DEADBAND_DPS = 3.0f;
constexpr float GYRO_GAIN_MIN = 20.0f;         // px per degree at slow rotation
constexpr float GYRO_GAIN_MAX = 60.0f;         // px per degree at fast rotation
constexpr float GYRO_GAIN_SLOPE = 0.4f;        // extra px/deg per dps

// ---------------- 1-euro filter on output (TUNE) ----------------
// Tune: set BETA = 0, lower MINCUTOFF until resting jitter is gone,
// then raise BETA until fast moves stop lagging.
constexpr float ONE_EURO_MINCUTOFF_HZ = 2.0f;
constexpr float ONE_EURO_BETA = 0.005f;
constexpr float ONE_EURO_DCUTOFF_HZ = 1.0f;

constexpr bool INVERT_X = false;
constexpr bool INVERT_Y = false;

// ---------------- Clicks ----------------
constexpr uint32_t CLICK_FREEZE_MS = 150;  // ignore motion after press/release
constexpr uint32_t CLICK_UNDO_MS = 0;      // >0: on press, undo cursor motion from the last N ms

// ---------------- Startup / debug ----------------
constexpr PointerMode DEFAULT_MODE = PointerMode::Hybrid;
constexpr uint32_t SERIAL_BAUD = 921600;
constexpr int LOG_DECIMATE = 2;            // log every Nth sample (2 -> 250 Hz)
constexpr bool LOG_AT_BOOT = false;

}  // namespace cfg
