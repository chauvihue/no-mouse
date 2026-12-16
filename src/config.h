#pragma once
#include <stdint.h>
#include "vec3.h"

namespace cfg {
constexpr int PIN_SDA = 8;
constexpr int PIN_SCL = 17;
constexpr uint8_t MPU_ADDR = 0x68;
constexpr uint32_t SAMPLE_HZ = 1000;
constexpr float DT = 1.0f / SAMPLE_HZ;

// Ash 4f6084c: fresh lab settings use wrist tilt and the rotated sensor mount.
enum class MotionModel { Tilt, Hybrid };
constexpr MotionModel MOTION_MODEL = MotionModel::Tilt;
const Vec3 SENSOR_FORWARD_AXIS(-1, 0, 0);

enum class FusionMode { Madgwick, AshGravity };
constexpr FusionMode FUSION_MODE = FusionMode::Madgwick;
constexpr float MADGWICK_BETA_STILL = 0.02f;
constexpr float MADGWICK_BETA_MOVING = 0.0f;

constexpr uint32_t BOOT_CAL_MS = 1000;
constexpr float BOOT_CAL_MAX_GYRO_SPREAD_DPS = 4.0f;
constexpr float BOOT_CAL_MAX_TILT_G = 0.01f;  // gravity may not shift more than this between the two halves
constexpr int STILL_WINDOW = 64;
constexpr int STILL_HOLD = 60;
constexpr float STILL_ACC_DEV_G = 0.04f;
// |a| at rest shifts with the pose (axis scale errors), so a hand this quiet for this long is still
// even when |a| no longer matches the gravity learned in the previous pose.
constexpr int STILL_NEW_POSE_HOLD = 500;
constexpr float STILL_VAR_G2 = 0.015f * 0.015f;
// Matches the cursor deadbands: rotation fast enough to move the cursor is never rest, or the gyro bias
// would learn a slow movement, swallow it and then push the cursor back.
constexpr float STILL_GYRO_DPS = 3.0f;
// A wrong bias looks like rotation at a perfectly steady rate with gravity staying put. No hand moves like that.
constexpr int STEADY_HOLD = 1000;
constexpr float STEADY_GYRO_SPREAD_DPS = 1.5f;
constexpr float STEADY_TILT_G = 0.03f;
constexpr float GRAVITY_REST_TAU_S = 0.25f;
constexpr float GRAVITY_MOVING_TAU_S = 0.5f;
constexpr float SETTLE_GRAVITY_MULTIPLIER = 1.0f;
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
constexpr float TILT_START_GATE_DPS = 0.0f;
constexpr bool TIMEOUT_NEEDS_STILL = true;
constexpr float V_DEADBAND = 0.03f;
constexpr float ACC_GAIN_MIN = 8000.0f;
constexpr float ACC_GAIN_MAX = 25000.0f;
constexpr float ACC_GAIN_SLOPE = 30000.0f;
constexpr float GYRO_DEADBAND_DPS = 3.0f;
// Left/right (swing) speed: cursor counts per degree of swing, slow..fast.
constexpr float GYRO_GAIN_MIN = 30.0f;
constexpr float GYRO_GAIN_MAX = 90.0f;
constexpr float GYRO_GAIN_SLOPE = 0.4f;
constexpr float TILT_DEADBAND_DPS = 3.0f;
constexpr float TILT_GAIN_MIN = 20.0f;
constexpr float TILT_GAIN_MAX = 60.0f;
constexpr float TILT_GAIN_SLOPE = 0.4f;
constexpr bool TILT_UP_IS_UP = true;
constexpr float ONE_EURO_MINCUTOFF_HZ = 2.0f;
constexpr float ONE_EURO_BETA = 0.005f;
constexpr float ONE_EURO_DCUTOFF_HZ = 1.0f;
constexpr float POINTER_SCALE = 0.5f;

// Scrolling: twist the forearm (roll about SENSOR_FORWARD_AXIS). The cursor holds still while scrolling.
//   Hold: twist past SCROLL_DEADZONE_DEG and hold; it scrolls faster the further you twist.
//   Knob: speed follows how fast you twist, and stops when you stop twisting.
enum class ScrollMode { Hold, Knob };
constexpr ScrollMode SCROLL_MODE = ScrollMode::Hold;
constexpr bool SCROLL_INVERT = false;             // true if twisting scrolls the wrong way
constexpr uint32_t SCROLL_FREEZE_MS = 200;        // the cursor stays frozen this long after a scroll
// Hold mode. The angle comes from gravity, so it doesn't drift. Pointing, taps and typing roll 14 deg at most.
constexpr float SCROLL_DEADZONE_DEG = 20.0f;      // twists smaller than this do nothing
constexpr float SCROLL_HYSTERESIS_DEG = 5.0f;     // once scrolling, stops below deadzone - this
constexpr uint32_t SCROLL_HOLD_START_MS = 300;    // twist held this long first (ignores shaking)
constexpr float SCROLL_RATE_PER_DEG = 0.25f;      // notches/s per degree past the deadzone (45 deg -> ~6/s)
constexpr float SCROLL_MAX_NOTCHES_S = 30.0f;     // top speed
constexpr float SCROLL_LEVEL_TAU_S = 10.0f;       // how slowly "level" follows a still, level hand
constexpr uint32_t SCROLL_RELEVEL_MS = 5000;      // a twist held perfectly still this long is the new "level"
// Knob mode: notches/s = (twist rate - deadband) * SCROLL_NOTCHES_PER_DEG.
constexpr float SCROLL_DEADBAND_DPS = 25.0f;      // slower twists do nothing
constexpr float SCROLL_NOTCHES_PER_DEG = 0.08f;   // scroll speed
constexpr float SCROLL_DOMINANCE = 1.5f;          // twist must beat swing+tilt by this factor
constexpr uint32_t SCROLL_KNOB_START_MS = 40;     // twist must last this long (ignores finger taps)

// Mouse on/off: a quick wrist flick that snaps back (see flick_toggle.h). Tuned by Ash on toggle_take01.
constexpr bool FLICK_TOGGLE = true;
const Vec3 FLICK_AXIS(0, 1, 0);                   // sensor side axis (wrist bending up/down)
constexpr float FLICK_LOBE_DPS = 200.0f;          // each half of the flick must reach this
constexpr float FLICK_PEAK_DPS = 250.0f;          // and the bigger half this
constexpr float FLICK_LOBE_END_DPS = 60.0f;       // a half ends below this rate
constexpr uint32_t FLICK_MERGE_MS = 150;          // same-way pieces this close are one half
constexpr uint32_t FLICK_GAP_MS = 260;            // max gap between the two halves
constexpr uint32_t FLICK_BURST_MS = 500;          // max length of the whole flick
constexpr uint32_t FLICK_PRE_MS = 200;            // just before the flick ...
constexpr float FLICK_PRE_MAX_DPS = 300.0f;       // ... the hand may point, but not swing hard
constexpr uint32_t FLICK_POST_SKIP_MS = 80;       // ignore the settle right after the flick, then ...
constexpr uint32_t FLICK_POST_MS = 150;           // ... for this long ...
constexpr float FLICK_POST_MAX_DPS = 180.0f;      // ... the hand must be calm (rejects shaking)
constexpr float FLICK_MIN_JOLT_G = 2.2f;          // real flicks jolt 2.7-5 g
constexpr uint32_t FLICK_REFRACTORY_MS = 1000;    // one toggle per second at most
constexpr uint32_t TOGGLE_LOOKBACK_MS = 800;      // cursor motion undone when the flick turns the mouse off
constexpr uint32_t TOGGLE_MARGIN_MS = 50;         // and this much from before the flick began
constexpr float CLICK_GATE_DPS = 300.0f;          // drop a click if the hand rotated faster than this ...
constexpr uint32_t CLICK_GATE_MS = 300;           // ... within this long (the flick's jolt looks like a tap)

constexpr char BLE_NAME[] = "No Mouse Integration";
constexpr uint32_t REPORT_MS = 8;  // motion per report: two sensor reads, about one 7.5 ms link interval
// Link interval to ask the host for, in 1.25 ms units. Left alone, hosts pick 30-50 ms: a 20-30 Hz cursor.
constexpr uint16_t LINK_INTERVAL = 6;            // 7.5 ms, the fastest Bluetooth LE allows
constexpr uint16_t LINK_INTERVAL_FALLBACK = 12;  // accept up to 15 ms from hosts that refuse 7.5 ms
constexpr uint16_t LINK_TIMEOUT = 400;           // 4 s, in 10 ms units
constexpr uint32_t CLICK_LOOKBACK_MS = 170;
constexpr uint32_t CLICK_FREEZE_MS = 80;
constexpr uint32_t CLICK_PULSE_MS = 30;
constexpr uint32_t CLICK_RETRY_MS = 200;  // keep retrying a click this long while the link is congested
constexpr uint32_t IMU_STALL_MS = 250;    // no samples for this long: set the sensor up again
}  // namespace cfg
