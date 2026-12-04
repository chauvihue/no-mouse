# no-mouse

The future of mice.

Project site: see [website/](website/README.md) (deployed to GitHub Pages).

A hand-strapped Bluetooth mouse built from an ESP32-S3 and an MPU-6050. The cursor follows physical hand movement using the **gyro + stroke-gated accelerometer** design:

- **Left/right → gyro yaw rate.** With the elbow planted, a sideways slide swings the forearm. The gyro measures that rotation without drift.
- **Forward/back → stroke-gated accelerometer velocity.** Each push is one *stroke*. Acceleration is integrated **once** to velocity, the direction is locked so the deceleration can't reverse the cursor, and velocity is reset to zero whenever the hand is still.
- **Gravity** is learned while the hand is at rest and carried by the gyro alone while it moves. A push is therefore not mistaken for a tilt, and a tilt is not mistaken for a push.

The ESP32 appears as a standard BLE mouse and sends relative moves. The OS stops the cursor at screen edges, and no driver is needed.

## Folder structure

```
no-mouse/                      ← open this folder in VS Code (PlatformIO)
├── platformio.ini             two builds (no_mouse, imu_test), board, libraries, monitor speeds
├── README.md
├── src/
│   ├── main.cpp               main loop: 500 Hz sampling, buttons, serial commands
│   ├── config.h               ALL pins, thresholds and gains (tune here)
│   ├── vec3.h                 small vector math
│   ├── mpu6050.h/.cpp         register-level IMU driver (no library needed)
│   ├── motion_frontend.h/.cpp bias + gravity learning, stillness, heading frame,
│   │                          linear accel, yaw/pitch rates, centripetal fix
│   ├── stroke_detector.h/.cpp IDLE → STROKE → SETTLE state machine (single integration)
│   ├── one_euro.h             1-euro jitter filter
│   ├── pointer_mapper.h/.cpp  modes (Hybrid / AccelBoth / GyroBoth), gain curves
│   ├── hid_output.h/.cpp      BLE mouse, sub-pixel accumulation, clutch, click freeze/undo
│   ├── buttons.h              debounced buttons
│   ├── logger.h/.cpp          CSV logging for tuning
│   └── imudetection.ino       stand-alone IMU readout (imu_test build only)
├── tools/
│   ├── capture_log.py         record logs from the serial port (into logs/, git-ignored)
│   └── analyze_log.py         rest noise, per-movement summary, plots
│
│   Shared with the rest of the team (from main):
├── firmware/imu_testing/      IMU streamer firmware (USB serial + Bluetooth LE, 1 kHz), its own PlatformIO project
├── simulation/                Wrist Mouse Lab browser app: live IMU, cursor, click tester, recorder
├── algorithms/                the browser app's motion and click algorithms (TypeScript)
├── data/                      recorded IMU sessions (CSV) with label sidecars
├── website/                   project website (GitHub Pages)
└── progress.md                progress and engineering log
```

## Hardware

Board: **ESP32-S3-DevKitC-1**. The I2C pins match the team's streamer firmware (`firmware/imu_testing`), so both run on the same wiring.

| MPU-6050 | ESP32-S3 |
|---|---|
| VCC | 3.3V |
| GND | GND |
| SDA | GPIO 8 |
| SCL | GPIO 17 |
| AD0 | GND |

Each button connects its GPIO pin to GND (internal pull-ups are used):

| Button | GPIO |
|---|---|
| Clutch (hold to freeze the cursor and reposition the hand) | 4 |
| Left click | 18 |
| Right click | 16 |

The on-board RGB LED lights while Bluetooth is connected and blinks during calibration.

When moving a pin in `src/config.h`, avoid GPIO 19/20 (USB D-/D+), 0, 3, 45 and 46 (strapping pins) and 35–37 (used by octal flash/PSRAM on some modules). GPIO 22–25 don't exist on the S3.

Mount the IMU rigidly on the **back of the hand**, not the wrist strap. Any wobble shows up as fake acceleration.

## Build and flash (PlatformIO)

`platformio.ini` has two builds that share `src/`:

| Build | What it runs | Serial speed |
|---|---|---|
| `no_mouse` (default) | the mouse firmware | 921600 |
| `imu_test` | `src/imudetection.ino`: prints acceleration, rotation and temperature every 0.5 s. Use it to check the wiring. | 115200 |

Switch between them in the PlatformIO status bar (the `env:` selector), or from a terminal: `pio run -e imu_test -t upload`.

1. In VS Code, open the `no-mouse/` folder (the one containing `platformio.ini`).
2. Click **Build** (✓ in the status bar). The first build downloads the ESP32 toolchain, the Arduino framework (which provides `Arduino.h` and `Wire.h`) and the libraries in `lib_deps` (ESP32-BLE-Mouse for `no_mouse`, the Adafruit MPU6050 libraries for `imu_test`).
   - The platform is pinned to `espressif32@^6.9.0`, which uses Arduino-ESP32 core 2.0.x. Don't upgrade to a core 3.x platform: ESP32-BLE-Mouse doesn't compile there.
   - The flash settings (`board_upload.flash_size = 4MB`, default flash mode) are the ones `firmware/imu_testing` already runs with on the team's board.
3. Plug into the board's built-in **USB** connector (Windows shows it as "USB Serial Device (COMx)"). `ARDUINO_USB_CDC_ON_BOOT=1` sends serial output there; set it to 0 in `platformio.ini` if you use the connector labelled **UART** instead. Click **Upload** (→), then **Serial Monitor** (plug icon). The monitor speed is set per build. Opening the monitor may restart the board, which then calibrates again.
4. The board starts Bluetooth first (`Bluetooth: advertising as "No Mouse"`), then looks for the IMU. Hold your hand still in a neutral pose until it prints `Calibrated.` In the monitor, type `h` for commands.
5. On the laptop, pair **"No Mouse"** in the Bluetooth settings.
6. **Turn off the OS's pointer acceleration.** On Windows that is "Enhance pointer precision"; on macOS, set tracking speed low or use a tool that disables acceleration. The firmware already applies its own gain curve, and two curves stacked feel unpredictable.

Serial commands: `h` help · `m` cycle mode · `l` toggle CSV log · `c` recalibrate · `s` status

## First test on the real device (do this before tuning feel)

The tools need Python with `pip install pyserial pandas matplotlib numpy`. Close the Serial Monitor before running `capture_log.py` (only one program can hold the port); find the port name with `pio device list`.

1. **Find your forward axis.** Run `python tools/capture_log.py --port <PORT> --out logs/axes.csv --seconds 10` and push your hand forward a few times. Open the CSV: whichever of `ax_g`/`ay_g`/`az_g` goes positive first is the forward axis. Set `SENSOR_FORWARD_AXIS` in `src/config.h` (for example `{0, -1, 0}`).
2. **Rest log** (20 s, hand held still): `python tools/analyze_log.py logs/rest.csv`.
   - "Flagged still" should be near 100%. If it isn't, your tremor is above the stillness thresholds, so raise `STILL_VAR_G2`, `STILL_ACC_DEV_G` or `STILL_GYRO_DPS` a little.
3. **Ruler slides.** Slide 5, 10 and 20 cm sideways and log it. Check the `yaw_deg` column: a consistent yaw per cm means Hybrid's gyro x-axis will feel like translation. Do the same forward/back and check that the cursor moves one way only (no backlash).
4. **Try all three modes** (`m`) on the same pointing task and keep whichever feels best.

## Testing panning without the firmware (browser lab)

The hybrid method is also in the team's browser pipeline as the motion model **No Mouse hybrid** (`algorithms/motion/hybrid.ts`, a port of `motion_frontend` + `stroke_detector` + the Hybrid branch of `pointer_mapper`). Its defaults mirror `src/config.h`. You can try it without pairing anything:

- **Live, on screen:** flash `firmware/imu_testing` (it streams the raw IMU over USB and Bluetooth), then `cd simulation && npm run dev`. Connect, pick *Motion model → No Mouse hybrid*, and move. The cursor only moves inside the page, so the real mouse is untouched. The sliders under **5d · No Mouse hybrid** change gains and thresholds live. The *Recorder* saves a CSV you can replay.
- **Measurements in a CSV:** `cd simulation && npm run bench:hybrid` replays the labelled panning takes in `data/`. It writes one row per move to `logs/hybrid_*.csv` (forearm swing in °, cursor x/y in laptop px, estimated hand travel in cm, right direction yes/no) and prints a per-speed summary. Pass your own guided recording (`npm run bench:hybrid -- ../data/my_take.csv`) or override settings (`npm run bench:hybrid -- '{"hybGyroGainMin":30}'`).

The firmware itself has its own CSV log (`l`, or `tools/capture_log.py`, see above) for checking the real device.

## Tuning order

Change one thing at a time, all in `src/config.h`:

1. **Stillness**: `STILL_*`. The cursor must stop dead at rest.
2. **Stroke start**: `A_START`, `A_DEADBAND`.
   - Raise them if the cursor moves when you don't mean it to.
   - Lower them if gentle pushes are ignored.
3. **Stroke end**: `V_END`, `SETTLE_MAX_S`. Adjust these if the cursor creeps after a push or jumps backwards.
4. **Speed**: `ACC_GAIN_*` for forward/back and `GYRO_GAIN_*` for left/right. Match the two axes so a diagonal move looks diagonal.
5. **Smoothness**: `ONE_EURO_*`.
   - Set `BETA = 0`, then lower `MINCUTOFF` until resting jitter disappears.
   - Then raise `BETA` until fast moves stop lagging.
6. **Sideways swing causing up/down motion**: adjust `FOREARM_RADIUS_M` (elbow-to-sensor distance) and `YAW_START_GATE_DPS`.

## Known limitations

- **Constant-speed glides are invisible.** The accelerometer only sees speeding up and slowing down. Strokes therefore time out at `T_MAX_S`, so short, deliberate pushes work best.
- **Slow forward/back pushes are ignored.** A stroke starts only above `A_START` (0.04 g), so a 10 cm push has to take about 1.2 s or less. Left/right (gyro) has no such limit.
- **A long, slow wrist tilt can run the cursor away up/down.** While moving, gravity is carried by the gyro alone. After several seconds of rocking, a few degrees of error leave about 0.05 g of fake forward acceleration, which is above `A_START`. Each stroke then times out at `T_MAX_S` and the next one restarts straight from *settle*. On the recorded "rock the wrist" step this was up to ~27,000 px (`npm run bench:hybrid`). Brief tilts are fine. The browser lab's version has two guards for this that the firmware doesn't have yet: gravity is re-learned while moving whenever no stroke is running and the accelerometer reads about 1 g, and after a stroke times out no new one starts until the hand has been still. On the recordings these cut the tilt runaway from up to ~40,000 px to under ~800 px. Port them to `stroke_detector`/`motion_frontend` if the firmware shows the same problem.
- **Forward/back distance is approximate.** The direction should be reliable; the distance per push will vary somewhat. Expect to rely on visual feedback, as with any air mouse.
- **The tuning values are starting points.** Nobody has published tuned values for a hand-mounted translation mouse, so the logs are how you find yours.
- **Clicks are buttons for now.** They freeze the cursor for `CLICK_FREEZE_MS` after each press and release.
  - To add gesture clicks (finger taps), detect the gesture in `loop()` and call `hid.press()`/`hid.release()`. The freeze then applies automatically.
  - If gesture clicks still jitter the target, set `CLICK_UNDO_MS` (for example 80). Each press then rolls back the last 80 ms of cursor motion.
  - The firmware sets the accelerometer to ±2 g. Firm finger taps can exceed that, so raise the range in `mpu6050.cpp` before relying on tap detection.
