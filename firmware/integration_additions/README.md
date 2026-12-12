# Ash's additions to the integration firmware

These are Ash's changes to Dev's end-to-end Bluetooth mouse firmware (the `integration` branch, commit `05c07f0`). They do not build on their own. They go on top of that branch.

| Addition | What it does |
|---|---|
| Faster left/right | Swing gains 20–60 → 30–90 cursor counts per degree (1.5×). |
| Scrolling | Twist the forearm past 20° and hold it. It keeps scrolling, faster the further you twist. An older "knob" mode, where scroll speed follows how fast you twist, is still available. |
| On/off gesture | A quick wrist flick that snaps back turns the mouse off. The same flick turns it on again. |
| Octal-flash fix | The team's ESP32-S3 has 32 MB octal flash and 8 MB octal PSRAM. Without this fix the firmware boot-loops. |

## Files

- `flick_toggle.h`, `flick_toggle.cpp`: new files with the on/off flick detector.
- `integration_changes.patch`: Ash's edits to Dev's files. It touches `platformio.ini`, `src/config.h`, `src/hid_mouse.*`, `src/hybrid.*` and `src/main.cpp`.

## How to apply

From a checkout of the `integration` branch:

```
git apply <path-to-Ash>/firmware/integration_additions/integration_changes.patch
cp <path-to-Ash>/firmware/integration_additions/flick_toggle.* src/
pio run -e esp32s3 -t upload --upload-port COM7
```

On a clean `05c07f0` the patch applies without errors. The result matches the firmware flashed on the team's board on Dec 4, file for file. If `integration` has moved on and `git apply` refuses, try `git apply -3`, or make the edits by hand using the list below.

**After flashing, re-pair the mouse.** The Bluetooth report gained a scroll wheel. In Windows, remove "No Mouse Integration" from Bluetooth settings and pair it again.

## What changes where

- **`platformio.ini`**: `board_build.flash_mode = opi` and `board_build.arduino.memory_type = opi_opi` in `[env:esp32s3]` (the octal-flash fix).
- **`src/config.h`**:
  - Swing gains raised.
  - New `SCROLL_*` settings and the `ScrollMode` choice (Hold or Knob).
  - New `FLICK_*` settings, plus `TOGGLE_LOOKBACK_MS`, `CLICK_GATE_DPS` and `CLICK_GATE_MS`.
- **`src/hybrid.h`, `src/hybrid.cpp`**:
  - Hold-to-scroll measures the forearm's roll angle from gravity. It needs a 20° dead zone, held for 0.3 s, then scrolls at 0.25 notches/s per degree past 20°, up to 30 notches/s. "Level" is the hand's roll at calibration.
  - The cursor is held still while scrolling.
- **`src/hid_mouse.h`, `src/hid_mouse.cpp`**:
  - The Bluetooth report has a signed 8-bit wheel.
  - New `rewind()`: when the flick turns the mouse off, it undoes the cursor jump the flick itself caused.
  - Motion history extended to 800 ms.
- **`src/main.cpp`**:
  - Runs the flick detector on every sample and keeps the mouse on/off state. The mouse starts on, and each toggle prints "Mouse ON/OFF" on serial.
  - Drops clicks if the hand rotated faster than 300 °/s in the last 0.3 s, because a flick's jolt looks like a tap.

## Tuning

All settings are in `src/config.h`, each with a comment.

| To change | Setting |
|---|---|
| Left/right speed | `GYRO_GAIN_MIN`, `GYRO_GAIN_MAX` |
| Scroll speed | `SCROLL_RATE_PER_DEG`, `SCROLL_MAX_NOTCHES_S` |
| Twist needed before scrolling | `SCROLL_DEADZONE_DEG`, `SCROLL_HOLD_START_MS` |
| Scroll goes the wrong way | `SCROLL_INVERT = true` |
| Use the knob mode instead | `SCROLL_MODE = ScrollMode::Knob` |
| Flick missed or fires by itself | `FLICK_*` (see the comments) |

## Where the numbers come from

The flick detector and the scroll dead zone were tuned on `data/toggle_take01_2026-12-04_03-23-48.csv`. That recording comes from the lab's guided "On/off gesture" script.

- **Flick:** 16 of 16 gestures found, with 0 false triggers in that recording and 0 in 27 minutes of other recordings.
- **Hold-to-scroll:** the dead zone and delay were set from the roll angles measured in that recording.

Details are in `progress.md`, under "Integration firmware: scrolling and the on/off flick (Dec 4)".
