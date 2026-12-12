# Wrist Mouse: Progress & Engineering Log

Nov 25, 2026 · @Dev

## Status at a glance

The real MPU-6050 now drives the cursor at 1,000 readings a second, using the accelerometer only and a stroke-by-stroke motion model. After filtering out desk vibration, the tracker measures the real 10 cm swings of recording 1 at 10.4 ± 4.7 cm (accel-only). Sideways spread and drift during fast nonstop motion are what's left.

| Area | State now |
| --- | --- |
| Sensor stream | ESP32 + MPU-6050 FIFO at 1 kHz, sent over USB (921600 baud; 29,719 readings in 29.7 s, no gaps) and over Bluetooth LE at the same time (running on the board since Dec 2 at ≈1000 Hz; losses not yet checked; board still powered over USB). |
| Live input | The Simulation app reads the ESP32 over Web Serial (Connect USB) or Web Bluetooth (Connect Bluetooth), in Chrome, Edge or Vivaldi. Damaged lines (USB) and lost readings (Bluetooth) are counted in the status line. |
| Default motion | Accel-only Kalman gravity filter + stroke tracker (push → brake → halt), deciding on a 12 Hz low-pass with thresholds relative to each stroke, learning the gravity leak at each stop, and a desk-vibration sliding detector so steady pans glide. |
| Taps | Switched off (detection, click freeze, simulated tap jolts) until motion is right. Real sliding vibration alone sets the tap detector off. |
| Testing | Simulator with a known true path + `npm run verify` (all checks pass). One real scripted recording (Nov 25), scored with npm run bench:real; the simulator's default sensor now copies its vibration, gyro drift and wobble. |
| No Mouse hybrid | Optional motion model in the browser lab (the Ash branch, Dec 3–4): gyro swing → x, stroke-gated accelerometer → y. Left/right works (24/24 moves in the right direction on Dec 4). Up/down is being fixed: on the rotated mount forward = sensor −x (inferred), and a sideways-jolt gate cuts up/down wobble 6,962 → 932 px. The No Mouse firmware (`src/`) is not used yet. A second model, "No Mouse tilt" (gyro swing → x, wrist tilt → y, Dec 4), works quite a bit better on the board than the push-based y and is the better option for now. |
| Integration firmware | Dev05d's `integration` branch (unified Bluetooth mouse firmware) runs on the team's board, with a local octal-flash fix. It has scrolling by twisting the forearm and a wrist-flick on/off toggle (Dec 4). Neither is tried live yet. |
| Waiting on | A second recording with a 5 s still start and \~1 s pauses, so the leak learner has stops to learn from. Bluetooth already arrives at ≈1000 Hz; still to check: readings lost over a longer run, and a run on a power bank with no cable. |

## Milestones so far

Nine milestones in about two weeks took the project from an empty sketch to a live, accelerometer-only wrist mouse that streams over Bluetooth. Dates before Nov 25 are reconstructed from session notes and are approximate (≈).

| Date | Milestone | Result |
| --- | --- | --- |
| Dec 4 | No Mouse tilt model | New motion model "No Mouse tilt (gyro swing → x, wrist tilt → y)": the up/down axis comes from the wrist tilt rate, not from accelerometer pushes. Tested on the board: works quite a bit better than the push-based y. The No Mouse hybrid's output is unchanged. |
| Dec 4 | Push-based y diagnosed on a free session | 62 s free session: of 24 up/down strokes, 15 matched the hand, 5 went the wrong way, 4 happened with the hand still. Gentle pushes were cut off early, and each push's braking started a stroke the other way. Four fixes tried, none kept. |
| Dec 4 | Hybrid forward-axis selector | Dropdown "Hybrid: forward (to fingertips) is" (+x / −x / +y (team mount) / −y). The browser remembers the forward axis and the motion model; everything else still resets on reload. |
| Dec 4 | Hybrid sideways-jolt gate + forward = −x | On the Dec 3–4 takes, up/down wobble on sideways moves 28,280 px (+x) → 6,962 px (−x) → 932 px (−x + gate). |
| Dec 4 | imu\_testing builds again | Platform pinned to pioarduino 55.03.313 (Arduino core 3.3.13). |
| Dec 3–4 | First hybrid recordings | Two guided panning v1 takes on a sensor mounted 90° from the team's. Left/right 24/24 in the right direction; up/down threw the cursor to the top edge for 48 of 105 s. |
| Dec 3 | Hybrid forward axis + runaway guards | Forward = +y: forward/back y travel 179 / 366 → 14,163 / 6,019 px (Nov 25 session). Wrist-rock steps 7,400 / 40,000 → 260 / 770 px (Nov 27 takes). |
| Dec 3 | No Mouse hybrid in the browser lab | Port of the firmware's method as a motion model, plus `npm run bench:hybrid`. Other models' outputs identical. |
| Dec 3 | No Mouse firmware on the team's board | Runs on the team's ESP32-S3 wiring and USB port as a Bluetooth HID mouse. Not used for now. |
| Dec 2 | Bluetooth stream | Readings reach the app over Bluetooth LE (Connect Bluetooth, Web Bluetooth) from the real board, so the data link no longer depends on the USB cable. The app measures ≈1000 Hz, the sensor's full rate. The board was still powered over USB; losses not yet checked. |
| Nov 25 | Stroke tracker | New motion model: push sets direction, braking ends the stroke at exactly zero speed. Now the app's default. Taps switched off. |
| ≈ Nov 21 | Clean live data | "Messy data while still" traced to the browser's 255-byte serial buffer overflowing. Fixed with a 64 KB buffer + a parser that drops glued lines. Confirmed clean. |
| ≈ Nov 21 | Corner-sticking fixed (gyro mode) | Tilt-proof rest test (step 4b) breaks the tilt-error deadlock. A 2° hidden tilt now moves the cursor 5 px instead of pinning it for 24 s. |
| ≈ Nov 20–21 | Accel-only modes + recording | Complementary and Kalman gravity filters (no gyro), ● Record button, Compare cursor modes, screen-edge wall. |
| Nov 20 | 1 kHz stream | MPU-6050 FIFO streaming at 1,000 readings/s, 921600 baud. OLED removed from the bus. |
| ≈ Nov 19–20 | Live IMU in the Simulation | Real sensor replaces the simulated one via Web Serial, without touching the firmware folder. |
| ≈ Nov 19 | OLED live readings | IMU values on the SSD1306 (later removed: its I2C traffic corrupted the 1 kHz reads). |
| ≈ Nov 19 | PlatformIO + board | `imu_testing` made a PlatformIO project; ESP32 found on the CH340 port. |

## Hardware and firmware

The firmware (`imu_testing/imu_testing.ino`) does one job: stream every MPU-6050 sample, 1,000 a second, as a text line over USB and as binary packets over Bluetooth LE, both at once. All processing happens on the computer, in the Simulation app.

| Setting | Value | Why |
| --- | --- | --- |
| Board | ESP32-S3 DevKitC on its built-in USB port (default env `esp32s3`) or its CP2102N port (`esp32s3_uart`); the original ESP32 dev board with CH340 (`/dev/cu.wchusbserial310`) still builds with `-e esp32dev` | The S3 has Bluetooth LE only (no Classic Bluetooth), so a "Bluetooth serial port" is not an option. |
| Sensor | MPU-6050 at I2C 0x68, SDA 8 / SCL 17 (`SDA_PIN` / `SCL_PIN`) | The SSD1306 OLED (0x3C) is still wired but not driven. |
| Build | PlatformIO, `src_dir = .`; `pio` at `~/.platformio/penv/bin/pio` (Mac) or `~/.platformio/penv/Scripts/pio.exe` (Windows) | `pio` is not on PATH. Arduino-ESP32 core 3.3. |
| Platform (Dec 4) | pioarduino 55.03.313 (Arduino core 3.3.13), pinned in `firmware/imu_testing/platformio.ini` | The sketch needs core 3.x. PlatformIO's official espressif32 platform only has core 2.x (no `requestConnParams`); pioarduino's "stable" link now gives core 4.0, which removed `BLEDevice.h`. |
| First build on Windows | About 25 min (about 58,000 library files to unpack). Run it from PowerShell with VS Code closed | The platform's Python setup fails from Git Bash ("MSys/Mingw is not supported") and while PlatformIO Home is running (locked files). |
| Firmware size | S3: 53% of flash, 9% of RAM. ESP32: 96% of flash, 13% of RAM | The ESP32's Bluetooth stack (Bluedroid) is large: little room is left on that board. |
| Sample rate | 1 kHz (SMPLRT\_DIV 0, DLPF\_CFG 1 ≈ 188 Hz) | Fast enough for strokes and taps; matches the simulator. |
| Ranges | ±8 g (4096 LSB/g), ±1000 °/s (32.8 LSB/°/s) | Headroom for flicks and taps; matches the simulator. |
| Read path | FIFO, 12-byte frames, drained every 5 ms; overflow → restart + `#` note | Polling registers can't keep 1 kHz without gaps. |
| I2C | 400 kHz, STOP before every register read | Repeated start gave timeouts and 0xFEFE garbage. |
| Serial | 921600 baud, 8 KB TX buffer; `STREAM_OVER_SERIAL = false` turns the readings off (`#` notes stay) | 1,000 lines of \~48 characters a second doesn't fit in 115200. |
| Bluetooth LE | Advertises as "no-mouse IMU". Data notifications: 4-byte index of the first reading + up to 20 raw 12-byte FIFO frames (244 bytes, one every 20 ms). Status notifications: the `#` notes as text. Asks for a 7.5–15 ms connection interval | Text at 1 kHz (about 48 KB/s) is too much for BLE; raw frames need about 12 KB/s. The index makes lost readings countable. |
| BLE idle links | The board drops a link after 3 s without a keepalive (the app writes one every second) or when nothing has subscribed to the readings 5 s after connecting, then advertises again | Windows keeps the radio link open after the program using it closes, so the board would stay "connected" and never be found again. |
| BLE library | The core's own `BLE` library: NimBLE underneath on the S3, Bluedroid on the ESP32 | Nothing to install. NimBLE-Arduino was tried first and dropped (see What didn't work). |
| BLE packet size | 20 readings need an MTU of 247, which the computer negotiates; with less, the board sends fewer readings per packet | The board prints `# Bluetooth: MTU …` on serial; the app flags "small packets". At MTU 23 (1 reading per packet) 1 kHz can't fit. |
| Line format | `t,ax,ay,az,gx,gy,gz` (s, g, °/s) | Timestamps come from the sample counter, so gaps are visible. |

The team's ESP32-S3 module has 32 MB octal flash and 8 MB octal PSRAM, so builds need `board_build.flash_mode = opi` and `board_build.arduino.memory_type = opi_opi`. Quad-flash builds of the integration firmware boot-loop (see Integration firmware under Tests and results).

**No Mouse firmware** (`src/`, PlatformIO env `no_mouse`, the Ash branch, Dec 3). A second firmware runs the "hybrid" motion method on the board and acts as a Bluetooth HID mouse.

- Fixed for the team's board: serial on the S3's built-in USB (`ARDUINO_USB_CDC_ON_BOOT=1`), I2C SDA 8 / SCL 17, Bluetooth starts before the sensor check, flash settings matching the team's.
- Clicks come from physical buttons on GPIO 18 / 16; there is no tap detection.
- For now the team tests the method in the browser lab instead (see Tests and results), and this firmware is not used.

## Data collection techniques

We collect data five ways. Only the simulator knows the true hand path, so only it gives accuracy in centimetres; real recordings give behaviour (drift, edge time, start→end).

| Technique | What it gives | Use it to |
| --- | --- | --- |
| Direct serial capture (pyserial script) | The raw stream, board reset through RTS | Tell sensor problems from browser problems: check rate, 1 ms timestamp steps, jumps. |
| Live mode (Connect USB or Bluetooth) | Real readings into the app; a Data health line counts readings, damaged lines (USB), lost readings and small packets (Bluetooth), firmware notes | Try changes on the real hand at once; over Bluetooth, without a cable. |
| ● Record → `imu_session_<time>.csv` | Every sample up to 10 min: raw `t, ax…gz` + what the pipeline made of it (`lin`, `vel`, `pos`) + cursor + still/frozen flags + a header naming the mode | Keep real sessions for offline analysis and replay. |
| Replay real data + Compare cursor modes | A recording re-run through 6 setups (3 gravity filters × 2 motion models): still %, time at screen edge, cursor path, start→end, top speed | Compare methods on the same real motion. |
| Simulator ground truth | MPU-6050 noise, offsets, bias drift, plus the vibration, gyro warm-up and 0.8° wobble measured on the real wrist, on a known path; scripted strokes and a mouse-driven hand; 5 seeds per test | Measure error in cm and degrees; run `npm run verify`. |
| Real-data benchmark (npm run bench:real) | Each recording replayed through every setup; back-and-forth phases scored per swing: mean swing vs true, scatter, sideways spread, drift | Score every change on real data in half a second; compare with the simulator's back-and-forth scenario, scored the same way. |

### Recording protocol (real data)

Mark two points 10 cm apart, start with the hand on the left mark, press ● Record after calibration, and rest about 1 s between moves:

1. Still for 5 s.
2. Right 10 cm and back, 5 times.
3. Forward 10 cm and back, 5 times.
4. Three slow moves of about 2 cm, about 1 s each.
5. Three quick 5 cm flicks, right then back.
6. Left-right quickly without pausing, about 4 times.
7. Roll the wrist a few degrees without sliding, hold 2 s, level again; twice.
8. End on the start mark, still for 3 s, then ■ Stop & save.

The marks give known distances and directions; ending on the start mark turns start→end into a drift measure; step 7 tests the case accel-only mode handles worst.

## Motion tracking techniques

The hard part is not integration but separating gravity from hand motion: any tilt error leaks gravity into "hand acceleration". Each technique below attacks that, or limits how long an error can build up.

The pipeline, in order (`Simulation/src/pipeline/`):

1. **Calibration**: 1 s at rest gives the gyro bias and the gravity direction.
2. **Gravity tracking**: Madgwick (gyro + accel), or accel-only complementary / Kalman.
3. **Gravity removal**: subtract gravity, express the rest in the hand's heading frame.
4. **Stillness / zero-velocity reset** (+ 4b tilt-proof rest test in gyro modes).
5. **Motion model**: plain double integration, or the stroke tracker.
6. **Deadzone**, 7. **speed curve** (gain grows with speed), then the cursor, with screen edges as a wall.

| Technique | Idea | Worked? |
| --- | --- | --- |
| Madgwick fusion (gyro + accel) | Gyro tracks tilt during strokes; accel corrects it at rest | Most accurate (0.2 cm per stroke in sim), but a few-% gyro error left tilt errors that pinned the cursor to a corner. |
| Tilt-proof rest test (4b) | Rest = quiet gyro + steady accel + \|a\| ≈ 1 g for 500 ms; none depend on the tilt estimate. Re-level and undo the drift from the hold. | Yes: fixed the corner deadlock in gyro mode. |
| Accel-only complementary | Gravity = 2 s low-pass of the accelerometer | Partly: recovers from tilt but slowly (a 2° tilt walked the cursor 3,100 px). |
| Accel-only Kalman | Gravity is a slowly drifting state; trust the accel when it's steady, distrust it while it varies | Partly: recovers fast, but wrist wobble gives 1.7 cm / up to 55° errors per stroke. |
| Plain double integration + ZUPT | Integrate all the time; zero velocity when still | Error-prone: leaked gravity builds up until stillness is detected. |
| Stroke tracker (our idea) | First push sets direction; once braking starts only braking along that direction counts; when braking fades the hand has stopped → velocity exactly 0 | Yes: better on every simulated test except very slow strokes (see Tests). |
| Vibration low-pass + relative thresholds | Decide on a 12 Hz low-pass of the acceleration; braking, pushing again or turning must exceed 25% of the stroke's own peak | Yes, on real data: per-swing score 30.6 → 17.5 (accel-only); right/left swings 10.4 ± 4.7 cm for 10 cm. Neutral in the simulator. |
| Leak learning at each stop | When the hand goes quiet, the speed left over is leaked gravity × time; learn 20% of it and subtract it from later strokes | A little: 17.5 → 15.8 on real data, neutral in the simulator. Recording 1 had few stops to learn from. |
| Sliding detector (desk vibration) | Sliding on the desk makes the board vibrate (60–85 mg at 100–300 Hz, \~4 mg at rest), so it says "moving" even at steady speed. Used to: stop tilt learning while sliding, start strokes only while sliding, let strokes glide up to 1.5 s | Yes for pans: steady 20 cm pan 0 → 19.1 cm (gyro mode, sim). Real score about the same. Costs drift in nonstop swings (sim 4 → 12–16 cm). |

### How the stroke tracker works

(Diagram of the stroke tracker phases: see algorithms/motion/stroke.ts.)

Every stroke runs left to right and returns to rest at exactly zero speed. The loop above handles turns and reversals; the paths below cut a "stroke" that never brakes.

- **Start**: acceleration, measured against what the sensor reads at rest, passes 6 mg in one direction for 10 ms. The few ms before that are integrated back in.
- **Reversal and turns**: a hard push back after the speed is used up starts a stroke the other way; a sideways push returns to speeding up.
- **Not a stroke**: speeding up for over 600 ms is a wrist tilt. The movement is undone and gravity is re-taken from the current reading.
- **Edge and freeze**: hitting a screen edge head-on (or a tap freeze) ends the stroke and ignores its braking until the hand is quiet.

## Tests and results

The stroke tracker beats plain double integration on every simulated test except very slow strokes. Double integration itself turned out not to be lossy: the loss is gravity leaking in through tilt errors.

**Is double integration lossy?** Integrating the true hand acceleration twice at 1 kHz reproduced 34 cm of strokes with 0.0000 mm error. Adding MPU-6050 white noise (400 µg/√Hz) cost 0.07–1.74 mm per stroke. Wrist wobble is what hurts accel-only mode: with no wobble, Kalman's stroke error is 0.43 cm; with 3° of wobble, 1.68 cm.

**Stroke tracker vs plain integration** (MPU-6050 noise, 3° wobble, 5 seeds each):

| Test | Madgwick, integrate | Madgwick, stroke | Accel-only Kalman, integrate | Accel-only Kalman, stroke |
| --- | --- | --- | --- | --- |
| Stroke end-point error | 0.20 cm | 0.09 cm | 1.68 cm | 0.99 cm |
| Direction error (excl. 1 cm slow stroke) | \~2° | \~1° | up to 55° | mostly ≤ 5° |
| Back-and-forth strokes | 0.17 cm | 0.06 cm | 1.68 cm | 0.86 cm |
| 2 m of mousing with pauses | 1.43 cm | 0.30 cm | 9.00 cm | 2.78 cm |
| 6 s nonstop mousing | 15.8 cm | 7.4 cm | 36.8 cm | 8.4 cm |
| 2° wrist tilt at rest | 1 px | 0 px | 210 px | 0 px (peaks \~118 px, then undone) |
| Hand still 30 s | 0 px | 0 px | 0 px | 0 px |
| Stroke into screen edge, bounce back | 570–760 px | 0 px | 450–670 px | 0 px |
| Slow strokes (1 cm in 0.8 s etc.), end-point error | 5.3 cm | 3.8 cm | 4.9 cm | 3.7 cm |

**Tuning sweeps behind the defaults:**

- Start threshold 12 → 6 mg: slow strokes less often backwards (150° → \~60–90° mean direction error).
- Start must hold 10 ms: false starts with the hand still fell from \~90 to 1 per 30 s; cursor creep 1 px → 0 px.
- Max speed-up 600 ms: 500 also undid genuine 1 s strokes; 800 let a tilt run to \~160 px before being undone.
- Glide limit 200 → 120 ms: nonstop mousing error 9.7 → 8.4 cm (accel-only).
- Look-back at a stroke's start: 40 samples beat 50 and 60 (nonstop 9.7 vs 10.5 vs 11.1 cm).

**Earlier tests:**

- 1 kHz stream: 29,719 readings in 29.7 s, all 1 ms steps, no garbage frames, with the OLED off.
- Browser parser on simulated byte loss: 0 implausible jumps, against 2–4 spikes of up to 6 g before the fix.
- Real at-rest recording with a 2° hidden tilt (Madgwick): before 4b, pinned to an edge for 24 s; after, 5 px.
- `npm run verify`: 6 sections, all checks pass (ideal path, ZUPT drift, tilt runaway, tap classification, mousing regression, motion model incl. edge bounce).
- Bluetooth packets (Dec 1, verify section 8, now 19 checks): packets built byte for byte like the firmware's decode to the same units as the serial lines; a 7-reading gap counts as 7 lost, a board restart (index going back) is not counted as a loss, and 2 malformed packets count as bad. Both firmware builds compile with 0 warnings. On the board (Dec 2) it connects and streams at ≈1000 Hz (board powered over USB); readings lost and packet size are not written down yet.

### Real recording 1 (Nov 25)

`data/imu_session_2026-11-25T18-20-44-305Z.csv`: 73.7 s, 73,728 readings, every step exactly 1 ms. It was recorded live with accel-only Kalman + stroke tracker. The sensor is mounted upside down compared with the simulator (z reads −1 g at rest); the filters handle that.

Phases found in the data: right/left 1–12.5 s, forward/back 16–27.5 s, about five slow moves 30–40.5 s, flicks 41.5–47 s (peaks 1.8 g), nonstop left-right 50.5–53.3 s, wrist rolls of about 36° 56–69 s. There was no 5 s still start, and no pause of 0.25 s or more inside the right/left and forward/back runs.

Path shape per phase. The right/left path should be a line about 10 cm long with no sideways spread:

| Setup | Right/left: length / sideways (cm) | Forward/back: length / sideways (cm) | Flicks: length (cm) | Whole session start→end |
| --- | --- | --- | --- | --- |
| Madgwick + integrate | 1495 / 30 | 1285 / 18 | 231 | 50.3 m |
| Madgwick + stroke | 59 / 41 | 61 / 35 | 20 | 61 cm |
| Kalman + integrate | 1132 / 52 | 232 / 30 | 159 | 32.0 m |
| Kalman + stroke (used live) | 106 / 15 | 70 / 30 | 26 | 92 cm |
| Complementary + stroke | 100 / 49 | 39 / 13 | 12 | 74 cm |

- **The motion is in the data.** In an offline best case (gyro-based gravity removal, each push forced to start and end at rest), right/left pushes come out at −6°, 179°, −1°; forward/back at 91°, −95°, 94°; the 5 cm flicks measure 3.9–4.6 cm at 0° and 180°.
- **A gravity leak is what breaks it.** At rest moments after long motion, the gyro-based estimate is 40–80 mg off. The gyro's y bias drifted about 0.4 °/s from its start-up value: the gyro alone claims 26° of tilt over the session, while the accelerometer shows almost none. Accel-only Kalman stays mostly under 10 mg at rest, up to 32 mg after some moves.
- **Quick fixes tried, none enough:** re-levelling after 150–200 ms of rest, gyro bias tracking with a 2 s time constant, a 5× faster Kalman. Faster bias tracking helped flicks (net 14.5 → 3.5 cm) and nonstop (net 50.7 → 7.6 cm), but the right/left run stayed 82 cm long.
- **Slow \~2 cm moves** (about 0.01 g) register as 0–0.5 cm in every setup.

**After the fixes.** Real strokes carry vibration the simulator lacks: in the right/left run, acceleration above 50 Hz is 1.2 m/s² RMS against 0.45 m/s² of hand motion below 10 Hz, and it flipped the tracker between phases every few ms. Filtering the decisions fixed most of the problem. Measured per swing with `npm run bench:real` (mean swing ± scatter; "before" approximates the old settings):

| Setup | Right/left (true 10 cm) | Forward/back (true 10 cm) | Flicks (true 5 cm) | Nonstop drift | Score |
| --- | --- | --- | --- | --- | --- |
| Kalman + stroke, before | 14.0 ± 8.5 | 19.3 ± 14.1 | 5.6 ± 3.2 | 77 cm | 30.6 |
| Kalman + stroke, now | 10.4 ± 4.7 | 9.4 ± 4.9 | 5.9 ± 3.7 | 77 cm | 15.8 |
| Madgwick + stroke, before | 5.3 ± 2.4 | 9.9 ± 4.6 | 7.4 ± 4.1 | 53 cm | 16.5 |
| Madgwick + stroke, now | 10.6 ± 4.1 | 11.1 ± 3.8 | 7.6 ± 4.5 | 12 cm | 13.4 |
| Plain integration | runs away (11–15 m) | runs away (2–13 m) | 1.4–2.3 m | 60–230 cm | 438–766 |

Score = |mean swing − true| + scatter + sideways spread, averaged over the four phases (cm, lower is better). Sideways spread in forward/back is still 15–18 cm. Some of the ±4 cm scatter is the hand's own: fast continuous swings don't hit the marks exactly.

### Simulator made realistic (Nov 25)

The app's default sensor is now "MPU-6050 on the wrist (measured)", copied from recording 1. The datasheet preset stays, and verify sections 1–6 still use it.

| Real effect | Measured on recording 1 | In the simulator now |
| --- | --- | --- |
| Vibration while the hand slides | 60–85 mg horizontal, \~30 mg vertical, mostly 100–300 Hz; 2 mg at rest | 70 mg band-passed around 200 Hz, on from \~0.5 cm/s |
| The same vibration in the gyro | 2–6 °/s, most on yaw | 4 °/s |
| Gyro bias moves after start-up | \~0.4 °/s | ±0.4 °/s per axis, 10 s time constant |
| Wrist tilt during swings | 0.3–0.4° RMS, unrelated to the acceleration | 0.8° wobble (was 3°, about 4× too much) |
| Board upside down | z reads −1 g at rest | checked at 180° base roll: same accuracy |

- **Reproduces:** plain integration runs away in nonstop swings (2–3 m simulated, 11–15 m real), while the stroke tracker drifts \~4 cm.
- **Doesn't yet:** simulated accel-only swings come out 15.5 ± 6.6 cm for 10 cm; the real recording gives 10.2 ± 4.8.
- **Found a real bug:** undoing a "stroke" that was a wrist tilt re-took gravity from one noisy reading (up to 0.1 g off with vibration). Now it uses the last \~100 ms: simulated sideways spread 22.8 → 2.1 cm; the real score is about the same (15.8 → 15.9).
- **Found a tap problem:** this vibration alone sets off the tap detector, and the click freeze then swallows the motion.

### Pans vs tilts (Nov 25)

Live, the cursor moved when the sensor was tilted but not when it was panned. The simulator reproduced it: the stroke tracker erased steady and slow pans. With the fixes (measured sensor, gyro mode):

| Simulated pan | Before | Now |
| --- | --- | --- |
| 10 cm, steady middle | −1.7 cm | 9.8 cm |
| 20 cm, 1.2 s steady middle | 0.0 cm | 19.1 cm |
| 10 cm over 1.5 s | 1.1 cm | 5.1 cm |
| 10 cm in 0.4 s | 9.9 cm | 9.8 cm |

Accel-only mode gets the 10 cm steady pan (9.8 cm) but not the 20 cm one (−3.4 cm). Tilt moving the cursor is the accelerometer-only limit: without the gyro a tilt is a sideways acceleration, and real wrist rolls on the desk vibrate too (the detector saw "sliding" 60% of the time during the rolls). Gyro mode tracks the tilt instead.

### No Mouse hybrid (Dec 3–4)

The Ash branch ported the No Mouse firmware's method into the lab (Motion model → "No Mouse hybrid (gyro swing → x, strokes → y)", sliders under "5d · No Mouse hybrid"). x is the gyro yaw rate about world-up (the forearm swinging about a planted elbow), with a deadband and speed-dependent gain. y is a stroke-gated accelerometer: integrated once, direction locked, then a settle phase. Gravity is learned at rest and carried by the gyro while moving. The team's click detector runs alongside it unchanged, and the hybrid honours the click freeze. The other models are untouched: verify, bench:real, bench:moves, bench:pan and analyze:clicks give identical output. `npm run bench:hybrid` replays labelled recordings through the hybrid and writes per-move rows (swing °, cursor x/y px, hand cm, right direction) to `logs/hybrid_*.csv`.

Runaway guards (lab only, not in the firmware):

- Gravity re-learned while moving when no stroke is running and \|a\| ≈ 1 g (`hybMovingGravityTauS` 0.5 s; `hybSettleGravityMul` 1).
- After a stroke times out, no new stroke until the hand is still (`hybTimeoutNeedsStill`).
- Optional tilt start gate (`hybTiltStartGateDps`, off).
- Sideways-jolt gate (`hybImpactG` 0.3 g, on, Dec 4): a hard sideways jolt (a quick slide stopping hard) cancels any forward stroke, and none starts again until the hand is still.

| Change | Recording | Result (cursor px) |
| --- | --- | --- |
| Forward axis +x (firmware default) → +y (the lab's convention: +y forward, +x right) | Nov 25 session | Forward/back phases' y travel 179 / 366 → 14,163 / 6,019 px; right/left phases drop to 0–1,400 px. With +x, forward pushes barely registered and sideways slides were read as pushes. |
| Runaway guards (first three above) | Nov 27 panning takes | Wrist-rock steps 7,400 / 40,000 → 260 / 770 px of cursor movement. |
| Sideways-jolt gate | Dec 3–4 takes, forward = −x | Up/down wobble on sideways moves 6,962 → 932 px; drift during still steps 1,939 → 600 px. |
| Sideways-jolt gate | Nov 25 session | Quick sideways slides' unwanted y 1,410 → 0 px; quick forward/back y travel 13,929 → 12,350 px (−11%); slow forward/back unchanged (5,617 px). |

**Dec 3–4 recordings** (`data/panning_take01_2026-12-03_23-50-25.csv`, `data/panning_take02_2026-12-04_00-05-52.csv`; guided panning v1, sideways slides only):

- Take 01 was recorded with the stroke tracker by mistake. Take 02 used the hybrid; replaying it reproduces the live cursor exactly (correlation 1.00 on x and y).
- Left/right: 24/24 moves in the right direction.
- Up/down: every right slide threw the cursor down and every left slide threw it up; the cursor was pinned at the top edge for 48 of 105 s.
- Cause: this sensor is mounted rotated 90° from the team's mount. Both are upside down on top of the wrist (z ≈ −1 g), but sideways slides shake sensor y (0.073 g), not x (0.032 g); in the team's takes it is x 0.095–0.107 g vs y 0.041–0.058 g.

| Forward axis (Dec 3–4 takes) | Up/down wobble on sideways moves |
| --- | --- |
| +x | 28,280 px |
| −x | 6,962 px |
| Forearm-swing (centripetal) correction off | 7,736 px |

The forearm-swing correction only helps with forward = −x, and −x is within about 5° of the best direction, so forward = −x for this mount. The 5d section now has a dropdown "Hybrid: forward (to fingertips) is" (+x / −x / +y (team mount) / −y). The browser remembers the forward axis and the motion model (localStorage, `simulation/src/ui/prefs.ts`); everything else still resets on reload. Recording headers include "(forward = sensor −x)" etc. when the hybrid is selected.

### No Mouse tilt and the push-based y (Dec 4)

The Ash branch analysed a free session and added a second motion model whose y does not use pushes.

**Free session** (`data/imu_session_2026-12-04T06-41-13-060Z.csv`): 62 s, No Mouse hybrid, forward = sensor −x. Replaying it reproduces the live cursor (correlation 0.99 on x, 1.00 on y). The offline reference was rest-to-rest integration: velocity integrated between stillness periods, with its linear drift removed so it is zero at both ends.

| Up/down strokes (24) | Count |
| --- | --- |
| Matched the hand's direction | 15 |
| Went the wrong way | 5 |
| Happened while the hand was about still | 4 |

- Right-way strokes started with the hand at rest. Wrong-way ones started while the hand was already moving at 0.1–0.2 m/s.
- Cause: gentle pushes were cut off early. Of all 55 strokes in the session (most too short to move the cursor 5 px, so not among the 24 above), 41 ended on "speed below `hybVEnd` (0.03 m/s)", almost all at 74–75 ms and still accelerating.
- 14 more ended on "hand still" in the middle of a push. Stillness is judged from \|a\|, and a 0.05 g horizontal push changes \|a\| by only about 0.1%. The push is then also learned as gravity.
- Each push's braking then started a stroke in the opposite direction.

**No Mouse tilt** (Motion model "No Mouse tilt (gyro swing → x, wrist tilt → y)", code `'hybrid-tilt'` in `algorithms/motion/hybrid.ts`, commit 2baa4be):

- x is the same forearm-swing yaw rate as in the hybrid.
- y is the wrist tilt rate (rotation about the across-the-hand axis, fingertips up/down), through the same deadband and speed-dependent gain curve as x: `hybTilt*` settings, 3 °/s deadband, 20–60 px/°, plus an up/down switch.
- The accelerometer stroke detector is off in this mode. The No Mouse hybrid is unchanged: its bench output is byte-identical.
- Sign check against gravity on two recordings (fingertips down vs. accel along forward): correlation −0.72 and −0.47. So fingertips up = cursor up, with forward = −x.
- On the Nov 27 panning takes, sideways slides moved y by ±22–50 px with tilt, against hundreds of px with pushes.
- `npm run bench:hybrid -- '{"motionModel":"hybrid-tilt"}'` scores it.
- Live, on the board: it "works quite a bit better" than the push-based y. At the same gain per degree, tilt feels stronger than the forearm swing, because the wrist tilts much more freely. Suggested starting point: tilt gains about half (10 / 30 px/°).

### Integration firmware: scrolling and the on/off flick (Dec 4)

**Integration firmware on the team's board.** Dev05d's `integration` branch (origin/integration at 05c07f0: the unified ESP32 Bluetooth mouse firmware with Hue's across-roll clicks, Ash's tilt tracker and Madgwick fusion) was checked out as a separate git worktree, `../no-mouse-integration`, so the Ash folder stays as it is.

- The first flash boot-looped with `assert failed: do_core_init startup.c:328 (flash_ret == ESP_OK)`.
- esptool showed the board has 32 MB octal flash (flash type in eFuse: octal) and 8 MB octal PSRAM (AP_1v8), not the 8 MB quad flash the generic `esp32-s3-devkitc-1` definition assumes.
- Fix in `[env:esp32s3]`: `board_build.flash_mode = opi` and `board_build.arduino.memory_type = opi_opi`. It then boots, calibrates and advertises "No Mouse Integration".
- imu\_testing (Arduino core 3.3.13) boots with the generic definition anyway; the integration branch's `espressif32 @ 7.1.3` does not.
- Dev's `integration` branch does not have this fix yet. It is on the Ash branch with the rest of these changes, in `firmware/integration_additions/` (see below).

**Where these changes live (Dec 12).** Merging `integration` into Ash is not possible: integration deletes the lab, `algorithms/`, `data/` and `website/`, and both branches have a different root `src/`. So Ash's additions are on the Ash branch in `firmware/integration_additions/`. The folder holds the new `flick_toggle.cpp/.h`, `integration_changes.patch` (the edits to Dev's files) and a README with how to apply them. On a clean `05c07f0`, the patch plus the two files reproduce the flashed firmware file for file. Dev's `integration` branch is unchanged.

**Faster left/right.** Swing gains `GYRO_GAIN_MIN` / `GYRO_GAIN_MAX` 20–60 → 30–90 counts per degree (1.5×), at the user's request.

**Scrolling by twisting the forearm.**

- The Bluetooth HID report gained a signed 8-bit wheel (the report is now 6 bytes), so Windows must remove and re-pair the device.
- Scroll comes from the spin about the sensor's forward axis (`SENSOR_FORWARD_AXIS`, body frame, so the forearm's pitch doesn't matter).
- Rate = (\|twist\| − 25 °/s) × 0.08 wheel notches per degree, so a quick 90° twist is about 5–7 notches; fractions carry over.
- The twist must be more than 1.5× the rest of the rotation and last 40 ms (to ignore finger taps). The cursor is held still while scrolling and for 200 ms after.
- Clockwise seen from the elbow = scroll down; `SCROLL_INVERT` flips it. Settings `SCROLL_*` in `config.h`.
- Not yet tried live: the direction and whether taps cause stray scrolling are unchecked.

**Hold-to-scroll (replaces the knob as the default, `SCROLL_MODE = ScrollMode::Hold`; the knob stays as an option).** At the user's request: twist past a dead zone and hold it, and it keeps scrolling, faster the further you twist.

- The twist angle comes from gravity's direction across the forearm (the plane perpendicular to `SENSOR_FORWARD_AXIS`), so a held twist doesn't drift and swinging or tilting barely changes it. Level = the hand's roll at calibration, re-learned slowly (10 s) while the hand is still and within 10° of level. No roll is measured when the forearm points nearly straight up or down.
- Roll measured on `toggle_take01`: pointing ≤ 9°, taps ≤ 11°, typing ≤ 14°, the flick briefly ~20°; the scroll twists reached 48° one way and 100° the other. Shaking crossed 20° for at most 279 ms at a time. Reaching (−52°) and touching the face (±80°) roll a lot.
- Settings: dead zone 20° (stops below 15°), held 300 ms before scrolling starts, (angle − 20°) × 0.25 notches/s per degree (45° ≈ 6 notches/s), top speed 30 notches/s.
- Simulated on the recording: no scrolling during taps, typing, shaking, the flicks, the desk rest or the pointing steps; 4 notches in the 20 s free-pointing step (two held twists of −40° and +24° to +31°); reaching and face-touching do scroll (flick the mouse off for those). Flashed; not yet tried live.

**On/off gesture: guided recording.**

- New lab guided script "On/off gesture" (`toggle` v1 in `simulation/src/ui/guide.ts`, new step kind `gesture`, purple panel, 1200 Hz beep).
- 10 gestures from rest (2.5 s window, 3 s pause), 6 gestures right after 3 s of pointing, then 8 everyday motions without it (pan 20 s, taps 10 s, scroll 10 s, desk 5 s, reach 6 s, face 5 s, shake 5 s, type 8 s). 59 steps, 204 s.
- Recorded `data/toggle_take01_2026-12-04_03-23-48.csv` (1 kHz, sensor upside down, forward = −x).

**What the gesture looks like.** A quick wrist flick that snaps back, about the sensor's y (side) axis: about −300 °/s for ~80 ms, then about +450 °/s for ~100 ms, both within ~0.3 s. The jolt is 2.7–5.3 g and the net rotation is about 0°. For comparison: pointing stayed under ~265 °/s, shaking reached 817 °/s but for seconds at a time, and scroll twists peaked at 472 °/s about the x axis.

**Detector.** It looks for two opposite "lobes" of rotation about sensor y:

- Each lobe is ≥ 200 °/s (a lobe ends below 60 °/s) and the bigger one is ≥ 250 °/s.
- Same-way pieces within 150 ms are merged (a bounce can split one stroke).
- The gap between lobes is ≤ 260 ms and the whole flick ≤ 500 ms.
- In the 200 ms before, \|gyro\| ≤ 300 °/s.
- After an 80 ms settle, 150 ms with \|gyro\| ≤ 180 °/s (rejects shaking).
- Jolt ≥ 2.2 g. At most one toggle per second.

**Results (offline).**

- First version: 13/16. Misses: a bounce split the return stroke; an overshoot after the flick.
- With merging and the 80 ms settle skip: 16/16 found, 0 false triggers in the everyday section. Looser settings in a sweep still gave 14–16/16 with 0 false.
- On 27 min of older recordings (clicks, panning, free sessions): one false trigger, in the Nov 27 clicks v2 take during a slide (team mount, so a different physical axis; 1.85 g). The 2.2 g jolt rule removes it, leaving 0 in 27 min.
- Median delay is 521 ms after the flick starts (it waits for the calm after).

**In the firmware.** `src/flick_toggle.cpp/.h` (settings `FLICK_*` in `config.h`).

- The mouse starts ON. Each flick toggles it and prints "Mouse ON/OFF" on serial.
- Turning off undoes the cursor motion sent since the flick began (motion history extended to 800 ms, `TOGGLE_LOOKBACK_MS`).
- Clicks are dropped if \|gyro\| exceeded 300 °/s in the last 300 ms, because the flick's jolt looks like a tap (real taps stayed under ~100 °/s).
- There is no desktop C++ compiler on this PC, so the C++ was checked with a line-for-line Python mirror: identical detections to the tested detector on 3 recordings.
- Flashed; boots and calibrates. Not yet tried live.

## What didn't work

Most failures came from one of three things: shared I2C traffic, a buffer too small for 1 kHz, or a filter that can't tell tilt from motion. Newest first.

| What went wrong | Root cause | Fix or lesson |
| --- | --- | --- |
| Hybrid, Dec 4: a longer minimum stroke time (`hybTMinS` 0.15–0.5 s), a lower end speed (`hybVEnd` 0.015), a longer settle (0.5 s) | Tried on the Dec 4 free session to stop gentle pushes being cut off at 74–75 ms | Dropped: no real change in right-way / wrong-way strokes. |
| Hybrid, Dec 4: ending a stroke on low speed only once it is slowing | Tried on the Dec 4 free session | Dropped: right-way strokes 16 → 20, but wrong-way 5 → 7. |
| Hybrid, Dec 4: a vector stillness check (\|a − gravity\| < 0.02–0.03 g) instead of \|a\| | Tried on the Dec 4 free session. Gravity is only re-learned while still, so a slightly-off estimate never counts as still again | Dropped: much worse. Push-based y was replaced by wrist tilt in the "No Mouse tilt" model instead. |
| Hybrid, Dec 4: other ways to cut up/down wobble on sideways moves: a lower rotation gate (`hybRotGateDps` 30 / 60), a higher push threshold (`hybAStartG` 60 / 80 mg), a tilt start gate at 40 / 60 °/s | Tried on the Dec 3–4 takes with forward = −x | Dropped: the rotation gate made wobble worse (19,479 / 9,120 px); the push threshold was inconsistent or worse; the tilt gate did nothing. The sideways-jolt gate was kept instead. |
| Hybrid, Dec 4: impact gate on all directions at 0.4 g | A quick real push reaches about 0.4–0.6 g itself, so a strength limit alone can't tell it from a hard stop | Dropped: it killed real quick forward pushes on the Nov 25 session (13,929 → 604 px). The gate now acts on sideways jolts only (`hybImpactG` 0.3 g). |
| Hybrid, Dec 4: forward axis rotated ±5–40° away from −x | Tried on the Dec 3–4 takes | Worse than −x; forward = −x kept for this mount. |
| NimBLE-Arduino 1.4.3 for the Bluetooth stream: compiled, but with dozens of "CONFIG\_BT\_NIMBLE\_… redefined" warnings | Arduino core 3.3 already runs NimBLE as the S3's Bluetooth stack, so the library put a second copy of it into the firmware; that could misbehave at runtime | Use the core's own `BLE` library: 0 warnings, no dependency, and it also builds for the original ESP32 (Bluedroid). Lesson: check which stack the core ships (`sdkconfig.h`) before adding a BLE library. |
| Live: cursor moved on tilt, not on pan | "A hand doesn't glide" (120 ms) erased steady pans, and the end-of-pan braking read as a push back; 4b re-levelled the start of slow pushes away as tilt; accel-only can't tell tilt from push | Sliding detector lets pans glide; 4b waits 200 ms before re-levelling; the tilt-undo rule counts only pushing time. Tilt in accel-only mode remains. |
| Ending strokes when the vibration stops (tried) | The real hand vibrates \~90% of the time in back-and-forth, so leaked speed lived on; rest read as sliding 10% of the time | Dropped: real accel-only nonstop drift 77 → 180 cm with it. |
| Accel-only gravity re-taken from one noisy reading | When a "stroke" turned out to be a tilt, gravity was set from that single sample; with vibration it can be 0.1 g off | Take the last \~100 ms average: simulated sideways spread 22.8 → 2.1 cm. |
| Sliding vibration sets off the tap detector | 70 mg at 100–300 Hz passes the 25 Hz tap high-pass and its 0.2 g threshold | Taps stay off; tap detection must learn to tell taps from vibration. |
| Simulated accel-only swings come out too long (15.5 vs 10 cm) | Unknown; the real recording gives 10.2 cm | Open. |
| Tracker phases flipped every few ms on real data | Vibration while sliding on the desk (above 50 Hz, about twice the hand motion) beat the 10 ms smoothing and the fixed 6 mg thresholds | 12 Hz low-pass for decisions + thresholds relative to each stroke's peak. Lesson: the simulator needs this vibration. |
| Leak learning helped only a little | Recording 1 had almost no pauses, so few stops to learn from; at reversals only the sideways part can be learned | Kept at a gain of 0.2; retest on a recording with pauses. |
| Real recording: a 10 cm back-and-forth came out 59–106 cm long in every setup; plain integration ran away 11–50 m | Gravity leaks in during 11 s of motion with no pause: the gyro y bias drifted \~0.4 °/s from start-up (40–80 mg); accel-only filters lag (up to 32 mg) | Open. Shorter rest hold, faster bias tracking and a faster Kalman each fell short; faster bias tracking did help flicks (net 14.5 → 3.5 cm). |
| Simulator results were far better than real ones | The sim has no gyro bias drift this large, its strokes pause between moves, and its wrist only wobbles 3° | Score every change on real recordings; make the simulator harsher. |
| Slow 2 cm moves never registered (real data) | About 0.01 g of push, below every detector | Open; may be beyond this sensor. |
| A fast flick moved the cursor backwards | A \~1 g flick set off the tap detector; the click freeze hid the push, so only the braking was seen | Tracker sits out a freeze until the hand is quiet; taps switched off for now. Lesson: taps and flicks must be told apart. |
| Flicking into a screen edge bounced the cursor back 450–760 px | The edge wall dropped the outward speed, so the braking that followed had nothing to cancel | Stroke ends at the edge and its braking is ignored. Plain integration still bounces. |
| Stroke tracker v1 failed back-and-forth and nonstop motion (130–170 cm error) | Braking and a reverse push look the same; the settle phase then absorbed real motion as "rest" | Reversal (strong braking after the speed is used up = new stroke the other way) and turn handling. |
| \~90 false strokes per 30 s with the hand still | 6 mg start threshold sits near the noise | The push must hold 10 ms in one direction. |
| Very slow strokes come out backwards (both motion models) | Anything that learns "rest" slowly absorbs a 0.01 g push, leaving only the braking | Unsolved; see Open problems. |
| Accel-only: a wrist tilt walks the cursor | The accelerometer can't tell a tilt from a push | Kalman recovers in under 1 s; stroke tracker undoes a push that never brakes. Fundamental limit without the gyro. |
| Cursor pinned to a corner (Madgwick) | Gyro scale error → 1–2° tilt error → never "still" → no tilt correction or velocity reset → runaway | Tilt-proof rest test (4b). A 150 ms hold cut slow strokes (500 ms works); in accel-only modes it caused 40° errors, so gyro modes only. |
| "Messy" live data while still: fake multi-g spikes | Web Serial's default 255-byte buffer (\~5 ms of stream) overflowed; lost bytes glued lines together | 64 KB buffer + parser that drops a reading followed by a timestamp jump. Capture with pyserial to separate sensor from transport problems. |
| 1 kHz FIFO reads corrupted (0xFEFE / 0x7F7F, misaligned frames) | OLED refreshes on the same I2C bus | Garbage detection + FIFO restart, then the OLED was removed. |
| I2C timeouts (Error 263) and 0xFEFE gyro values | Repeated-start reads on this board | STOP before every register read. |
| OLED library ran the bus at 700 kHz | Library default above the MPU-6050's 400 kHz | Bus set to 400 kHz. |
| Recordings re-imported with zero true position | Importer read blank columns as 0 | Blank = missing. |
| Serial port "busy" during captures | The browser tab had auto-reconnected | Close the live tab before capturing from the terminal. |

## Open problems and next steps

The priority is perfecting motion on real data; taps wait until then.

- [ ] Record a scripted real session (protocol above) and replay it through all 6 setups.
- [ ] Measure real stroke length and direction against the 10 cm marks; compare to the simulator's numbers.
- [ ] Tune the stroke tracker (sliders under 5b) on the real recording.
- [ ] Very slow strokes: find a way to stop rest-learning from absorbing weak pushes.
- [ ] Decide whether the gyro may help detect rest or tilt, even if cursor motion stays accelerometer-only.
- [ ] Accel-only distance scale varies about ±30% per stroke from wobble; check whether real wrists wobble as much as the simulated 3°.
- [ ] Later: tell flicks from finger taps, then switch taps back on.
- [ ] Later: port the pipeline to the ESP32 (it is written allocation-free for that).

New from the No Mouse hybrid (Dec 3–4):

- [ ] Confirm forward = −x with a recording that has real forward/back pushes on this mount; the sign is inferred so far.
- [ ] Small real hand drift during pauses still moves y a little; it cannot be told from a small push.
- [ ] A slow wrist rock can still move y a few hundred px.
- [ ] Check the swing gain on the lab pad: one 10 cm slide reached 1,100–1,800 pad px unclamped, with 40–100° of measured turn per move, much more than a pure forearm swing.
- [ ] Port the lab-only guards and the forward-axis fix to the firmware (none are there yet).

New from the No Mouse tilt model (Dec 4):

- [ ] Tune the tilt gains and deadband live, and make the chosen values the defaults. Sliders reset on reload; only the motion model and forward axis are remembered.
- [ ] Consider a combined model (tilt + push) only if tilt alone feels limiting.
- [ ] Neither No Mouse lab model (hybrid, tilt) is in the `src/` firmware yet.

New from the integration firmware (Dec 4):

- [ ] Try scrolling and the flick live: scroll direction; stray scroll from taps; flick misses or false toggles in real use.
- [ ] Record a second toggle take to test the detector on data it was not tuned on.
- [ ] Get the octal flash fix and the scroll/flick changes into Dev's integration branch. They are ready to apply from `firmware/integration_additions/` on Ash.
- [ ] The board currently holds the integration firmware, so imu\_testing must be re-flashed before using the lab.

New from the Bluetooth stream (Dec 1):

- [x] First run on the board: flash, Connect Bluetooth in Chrome or Edge, readings arrive (Dec 2).
- [x] Sample rate over Bluetooth: ≈1000 Hz, the full rate (Dec 2, board on USB power).
- [ ] After a few minutes, check the status line for readings lost and "small packets", and note the MTU the serial monitor prints.
- [ ] Run it on a power bank or battery with no cable to the computer, and record a session over Bluetooth to compare with a USB one.
- [ ] If readings are lost steadily: find out whether Windows accepted the 7.5–15 ms interval and an MTU of 247; fewer readings per second is the fallback.
- [ ] Measure the added delay (packets of 20 readings mean up to 20 ms, plus the connection interval) and check that the cursor still feels direct.

New from real recording 1:

- [x] Learn the gravity leak from each stroke: every halt is a moment of known zero speed, so the speed left over says how much gravity leaked in. Subtract that estimate from later strokes.
- [ ] Better gyro bias: 3–5 s still calibration at start (the sensor warms up), and keep refining the bias during short pauses.
- [x] Turn the real recording into a benchmark script, so every change is scored on real data.
- [x] Make the simulator harsher: desk vibration above 50 Hz, \~0.4 °/s gyro bias drift, long back-and-forth runs without pauses.
- [ ] Second recording: start with 5 s still, pause about 1 s between moves.

* [ ] Sideways spread in forward/back (15–18 cm on real data).
* [ ] Drift during fast nonstop back-and-forth (up to 77 cm with no pause at all).

- [ ] Find why simulated accel-only swings come out \~50% long when the real ones don't.
- [ ] Tap detection must ignore sliding vibration before taps go back on.

Open question: in real use, how often are strokes slower than \~1 s? That decides how much the slow-stroke problem matters.

## Change log

Every step gets a row here, newest first, with what changed and what the numbers said. Today's rows show how the stroke tracker got to its current form.

| Date | Change | Why / result |
| --- | --- | --- |
| Dec 12 | Ash's integration-firmware changes saved on the Ash branch in `firmware/integration_additions/`: new `flick_toggle` files, `integration_changes.patch` and a README. | Integration can't be merged into Ash (it deletes the lab and data). The patch applies cleanly to `05c07f0` and reproduces the flashed firmware file for file. Dev's branch is untouched. |
| Dec 4 | Hold-to-scroll: forearm roll angle from gravity, 20° dead zone, held 300 ms, 0.25 notches/s per degree past it (max 30); knob mode kept as an option. | Simulated on `toggle_take01`: no scroll from taps, typing, shaking or flicks; 4 notches from two held twists while pointing; reaching and face-touching scroll. Flashed, not yet tried live. |
| Dec 4 | On/off flick: guided `toggle` script, `toggle_take01` recording, detector, firmware `flick_toggle`, rewind on off, click gate. | 16/16, 0 false; 0 false in 27 min of other recordings after the 2.2 g jolt rule (was 1); 521 ms median delay; Python mirror identical; flashed, not yet tried live. |
| Dec 4 | Integration firmware flashed on the team's board via a worktree; octal flash fix; scrolling by forearm twist (8-bit wheel, re-pair needed); swing gains 20–60 → 30–90. | Boot loop → boots and calibrates; scrolling not yet tried live; changes kept local at first (saved on Ash on Dec 12, row above). |
| Dec 4 | The Ash branch: new motion model "No Mouse tilt" (`'hybrid-tilt'` in `algorithms/motion/hybrid.ts`, commit 2baa4be): x from the gyro swing, y from the wrist tilt rate, `hybTilt*` settings (3 °/s deadband, 20–60 px/°, up/down switch), accelerometer stroke detector off. Analysed the 62 s free session `imu_session_2026-12-04T06-41-13-060Z.csv`. | The hybrid's bench output is byte-identical. Free session, 24 up/down strokes: 15 right way, 5 wrong way, 4 with the hand still; gentle pushes were cut off early (41 strokes ended on speed below 0.03 m/s at 74–75 ms; 14 ended on "hand still" mid-push). Longer stroke time, lower end speed, longer settle, slowing-only end (right 16 → 20 but wrong 5 → 7) and a vector stillness check (much worse) were all dropped. Tilt sign checked against gravity (correlation −0.72, −0.47). Nov 27 sideways slides: y ±22–50 px with tilt, hundreds with pushes. On the board it works quite a bit better than push-based y; suggested start: gains 10 / 30 px/°. |
| Dec 4 | The Ash branch: two guided panning v1 takes with the sensor on a rotated mount (take 01 by mistake with the stroke tracker). Hybrid: sideways-jolt gate (`hybImpactG` 0.3 g, on), forward-axis dropdown under 5d, forward axis and motion model remembered by the browser (`prefs.ts`), forward axis named in recording headers. imu\_testing pinned to pioarduino 55.03.313 (Arduino core 3.3.13). | Take 02 replays exactly (correlation 1.00). Left/right 24/24; up/down pinned at the top edge 48 of 105 s, because this mount is rotated 90°: forward = −x. Up/down wobble on sideways moves 28,280 (+x) → 6,962 (−x) → 932 px (−x + gate); still-step drift 1,939 → 600 px; Nov 25 quick sideways y 1,410 → 0 px, quick forward/back −11%. Lower rotation gate, higher push threshold, tilt gate, all-direction impact gate and rotated axes were worse. The core 3.3.13 pin fixes the build: core 2.x lacks `requestConnParams`, core 4.0 removed `BLEDevice.h`. |
| Dec 3 | The Ash branch: No Mouse firmware (`src/`, env `no_mouse`) fixed for the team's board. Hybrid method ported to the lab as a motion model (5d sliders) with `npm run bench:hybrid`. Forward axis +x → +y; runaway guards (gravity re-learned while moving, timeout needs still, optional tilt start gate). | Firmware runs as a Bluetooth HID mouse but is not used for now. Other models' outputs identical (verify, bench:real, bench:moves, bench:pan, analyze:clicks). Nov 25 forward/back y 179 / 366 → 14,163 / 6,019 px; Nov 27 wrist-rock steps 7,400 / 40,000 → 260 / 770 px. |
| Dec 2 | Bluetooth stream tried on the board. Firmware additions: idle links are dropped (keepalive characteristic, written by the app every second; subscription check 5 s after connecting); I2C moved to SDA 8 / SCL 17; default target is now the S3's built-in USB port (`esp32s3_uart` for the CP2102N port), where serial no longer waits when nobody reads the port, which had starved Bluetooth. | It runs: Connect Bluetooth finds "no-mouse IMU" and readings reach the app at ≈1000 Hz, so Windows keeps up with the full rate. The board was still powered over USB. Not yet measured: readings lost, packet size (MTU), delay, running on a power bank. |
| Dec 1 | Bluetooth LE stream. Firmware: every reading also goes out over BLE as "no-mouse IMU" (packets of up to 20 raw FIFO readings behind a 4-byte index, about 12 KB/s; `#` notes on a status characteristic; asks for a 7.5–15 ms interval), using the core's own BLE library. USB serial unchanged. App: Connect USB (was Connect ESP32) and Connect Bluetooth (Web Bluetooth, new src/ui/ble.ts); both links share one interface, and the status line shows lost readings and small packets. Docs: firmware README (UUIDs, packet layout), Simulation README, info text; I2C pins corrected to SDA 4 / SCL 5. | The USB cable tied the wrist to the computer. Chose BLE over WiFi: no network setup (eduroam blocks device-to-device), the laptop keeps its internet, lower power for a battery. Text lines (about 48 KB/s) are too much for BLE, so binary packets. NimBLE-Arduino 1.4.3 tried first and dropped: a second copy of the core's own NimBLE stack. Both boards build with 0 warnings (S3 53% flash; ESP32 96%); typecheck, verify 19/19 (2 new packet checks) and build pass. Not yet tried with the board. |
| Nov 29 | The mouse now clicks with the model chosen in the Click tester (new pipeline option clickSource: model \| legacy; app default model with clicks and the click freeze on). An accepted click rolls the cursor back to 20 ms before the tap peak and holds it 80 ms, so the 150 ms decision delay doesn't nudge the cursor. The simulator's fake taps still use the legacy trigger. | Panning takes with clicks on (default model): 3 false clicks in 3.5 min (0.85/min), settled displacement change 0.0% / -0.2%, cursor frozen 0.24 s of 105 s. Full-pipeline clicks match the Click tester exactly for all three models (clicks2 Nov 27: 39/40, side 92.3%; Nov 28: 40/40, side 95.0%). bench:pan with clicks off identical to before. Checks: verify, replay (new check 10), tsc, build pass. Not tried with the board; mouse sensitivity fixed at 1x. |
| Nov 29 | Click tester now has a Model select: Original (Nov 27), Tilt check (9 gate features, absolute side), Tilt + typical tap (default). Models live in algorithms/clicks/models/; Teach profiles stored per model (wml.clickProfile.v1.\<id>), the old profile migrates to Original. train-clicks gained --name / --side=absolute. (A revert of the typical-tap change was started and stopped; files restored from backup first.) | Original run by the new detector is bit-identical to the Nov 27 code (24 comparison runs). Replay, no Teach: false events in v2 non-click windows Original 24 / 31, both tilt models 12 / 18 (Nov 27 / Nov 28 take; tilt numbers are on training data). v1 take 2 detected: Original 36/40, tilt models 34/40. Checks: replay (all models), tsc, verify, build pass. Note: the main mouse uses its own tap pipeline, not these models. |
| Nov 29 | Built both winners into the click detector (not committed): tilt features gAngPre/gAngPost + prelf in the tap gate (detector keeps raw accel), and side measured relative to a reference tap (Teach sets it; training median as fallback). Model retrained (9 gate features). | Leave-one-take-out, old to new: false events in v2 non-click windows 17 to 11 (Nov 27) and 31 to 20 (Nov 28); palm taps 5/6 to 0, slide 4 to 1, lift 6 to 4; thumb and other-finger unchanged. Detection unchanged except v1 take 2 (34 to 32 of 40). Side change gave no gain: identical without Teach, 93% vs 94% with a simulated Teach (the offline 96% used each take's full median, which a 10-tap Teach can't match). Old Teach profiles now keep only their gate shift and amplitude floor. Checks: replay 7/7, tsc, verify, build all pass. Replay check 6: a taught profile raises panning events 3 to 13 on take 2. |
| Nov 28 | Three new click algorithms tried offline (leave-one-take-out over the 4 click takes): side features, tap-gate features, and raw-waveform kNN/templates. | Side: same two features (lpk, lfshare) measured relative to the session's median tap fixes the day-to-day shift. Side 91% to 96% on average; Nov-28 take 90% to 98% (pinky 80% to 95%). Impulse-direction and gyro-direction features flipped between takes and were rejected. Gate: adding wrist-tilt features (gravity angle change 1 s before vs just before/after the peak) cut false events 31 to 20 (Nov-28 fold) and 24 to 12 (Nov-27 fold), with palm taps to 0 and no taps lost; thumb and other-finger taps still pass. Waveform kNN5: side 97% but detected only 32/40 on the Nov-28 take (current model 40/40), so it was rejected. Nothing changed in the project yet. |
| Nov 28 | Second clicks v2 take (clicks2\_take01\_2026-11-28\_12-18-03). Current click model checked on it; retraining on all data tried (dry run). | Current model on the new take, which it was not trained on: 40/40 taps detected, side 90% (index 100%, pinky 80%), 31 false events in 37 non-click windows (24 on the Nov 27 take). Index taps were about 40% harder (median 0.87 g vs 0.62 g). Pinky lfshare rose from 0.11 to 0.33, so the feature that separated index from pinky stopped separating them. Retraining on everything scored slightly worse on held-out folds (detected 86.9% vs 88.3%, side 90.6% vs 92.5%), so model.ts was kept. Diagnosis: day-to-day drift (mounting or finger posture), not a broken model. Next: run Teach each session; a third v2 take makes a whole-take held-out test possible. |
| Nov 27 | UI cleanup adopted as the main app and pushed to Dev with the click rebuild and the clicks v2 recording. | A full layout redesign (app shell, tiles, three panes) was tried and rejected: wrong pad size, scroll capture, still blank space. Kept the original layout and only cut the text (501 → 200 visible words), added an info button with a fact-checked explanation on all 104 settings, made the charts visible on every tab, and grouped the Live card into Connection + Tools (Recorder with Free/Guided, Click tester, Accel calibration). Recalibrate → Re-zero, Debug → True path. Typecheck, verify 17/17 and build pass; not yet tried with the board. |
| Nov 27 | First Clicks v2 take (firm + soft taps, labelled non-clicks). Click model retrained on v1 ×2 + v2 + panning; finger decision now amplitude + low-frequency share. | Old model on the unseen v2 take: firm pinky only 5/10 right (the user's firm pinky taps, \~0.20 g, sit near the index boundary); soft taps fine. After retrain (leave-one-group-out): detection 88%, side 92.5%, soft taps 100% side, panning 2.0/min, pauses 0.7/min. Not solved: hand lifts still fire (5–6 of 6 windows), and palm, thumb and other-finger taps always count as clicks; they look like real taps. Amplitude is the weak basis for L/R because tap strength varies. |
| Nov 27 | Click detection rebuilt after poor live behaviour (only slams detected, pinky needed max sensitivity and was read as index, hand lifts counted as clicks). New: robust noise floor, logistic tap-vs-motion test, index/pinky discriminant on amplitude + width, Teach step in the tester, clicks v2 recording script with soft taps and labelled non-clicks. | Root cause: the tester's noise floor came from a fixed window after opening, so any hand motion then pushed the threshold to 0.5–0.7 g (vs 0.05 g when still); index taps peak \~0.45 g, pinky \~0.15 g. Old rule fired 71 times/min while panning. New (leave-one-take-out): detection 78/80, side 98.7% (was \~90%), panning false events 5.4/min, pauses 3.0/min. Weak spot: a half-strength index tap looks like a pinky (40% correct in simulation), so soft-tap data is needed. Offline only, not yet tried live. |
| Nov 27 | All algorithms moved to their own folder, Final\_Project/algorithms (next to Simulation): pipeline + config, fusion (Madgwick, gravity), motion (stroke tracker), taps, clicks (detector + model), calibration (six-face accel, pulled out of the UI), shared math, with a README index. | Pure reorganisation: every test and benchmark output matched before vs after (verify 17/17; bench:pan, bench:real, bench:moves, analyze:clicks byte-identical; click model byte-identical). The app imports ../algorithms; dev server and build both load it. |
| Nov 27 | Clicks: two-take analysis, then a live Click tester in the app (streaming detector + logistic L/R classifier trained on both takes; pads, live strip, sensitivity, quiz mode). | Index vs pinky peaks are stable across takes (0.45/0.18 g and 0.44/0.17 g). Offline, cross-take L/R accuracy is 92.5–100%. The live (causal) version: 38–39 of 40 taps detected per take, cross-take side accuracy 90–92% (87.5% end to end), 4–5 false events outside tap windows. Amplitude-normalised features carried over worse than raw. Not yet tried live with the board. |
| Nov 27 | Panning bench on labelled takes (bench:pan; tune on take 1, test on take 2). Clicks analysis on take 1 (analyze:clicks). | Panning: best tuned stroke tracker (accel-Kalman + slide detect) scores 8.0 on take 1 / 13.1 on take 2 (app default 14.6 / 21.7). Take 2, true 10 cm: quick 7.1, normal 7.7, slow 4.2, very slow 0.9 cm; direction right 100% except very slow (67%). Very slow moves peak at about 5 mg of acceleration, too small for the accelerometer. Segment model over-fit take 1 (7.0 → 22.7 on take 2). Vibration-defined rests, \|a\|-weighted drift and glide hold gave no gain. Clicks: index taps peak at 0.45 g vs pinky 0.18 g (AUC 0.98); classifier 75–80% on the mixed section, 90–95% leave-one-out; detector has 11 false events in pauses. |
| Nov 27 | Code pushed to team repo (Dev branch: 1 kHz firmware + simulation app). Guided recording mode added: on-screen step guide with timers, pacing dot and beeps; two scripts (panning v1: quick 0.3 / normal 0.6 / slow 1.5 / very slow 3.5 s × 6 moves, plus a tilt-only block; clicks v1: 10 index-left, 10 pinky-right, 20 mixed with a fixed seed). | Focus moves to panning only, plus collecting click data. Every sample is now labelled (guide\_section, guide\_step, guide\_move, guide\_dir, guide\_click), so moves don't have to be found by hand. Files are named \<script>\_take\<NN>\_\<date>\_\<time>.csv. Plan: record two takes of each script, tune on one and test on the other. Typecheck, verify 17/17 and build all pass; not yet tried with the board. |
| Nov 27 | Rest-to-rest correction merged (optional motion model, gyro mode) | Live cursor from the stroke tracker; at rest (quiet gyro + steady accel) the move is re-integrated with zero velocity at both ends; skipped if the wrist rotated > 6°. Recording 2, settled position: normal L/R 2.4 → 7.3 cm, slow L/R 2.1 → 5.1, slow F/B 5.4 → 10.7, quick F/B 10.2 → 10.9; tilts 2.4 → 4.9 cm; visible snap mean 1.8 cm. Cause of earlier "failure": the scorer read the position before the correction landed. Verify 17/17. |
| Nov 26 | Six-face accelerometer calibration (live only) added; pause refresh tried; sensor research | Calibration merged, awaiting a run on the board. Pause refresh (gyro bias + re-level + reset at every pause) did not beat off (23.5 vs 22.6), not merged. Signed gravity offset at rest is only \~0.02 m/s², so the slow-move loss is in the tracker's stop/start logic. Research: IMU-only position is physics-limited; gyro (rotation) pointing is the proven IMU-only design. |
| Nov 26 | Recording 2 + experiment round (scorer npm run bench:moves; velocity leak, gyro tilt guard, settings sweep, rest-to-rest correction) | Nothing merged. Best (gyro + stroke): quick F/B 10.2 cm, quick L/R 7.6, slow F/B 5.2, normal L/R 3.0, slow L/R 2.5 for 10 cm; tilts ≤ 3 cm. Root cause found: a 0.02–0.15 m/s² gravity offset at rest stops the rest detector firing in pauses and causes fake reversals. Offline rest-to-rest integration gets normal moves to median 9.5 cm, so the information is there. First score version rewarded not moving; fixed. |
| Nov 25 | Sliding detector (4c), 4b re-level delay, pushing-time tilt rule | Fixes pans that didn't move the cursor: steady 20 cm pan 0 → 19.1 cm (sim, gyro). Real score about the same; nonstop sim drift 4 → 12–16 cm. Verify: 17 checks pass (new steady-pan check). |
| Nov 25 | Measured preset noise 400 → 140 µg/√Hz | The real sensor reads \~3 mg RMS at rest, not 9 mg. |
| Nov 25 | Back-and-forth scenario + verify section 7 | Simulated and real swings scored the same way; checks nonstop swings with vibration and the upside-down mount. All 16 checks pass. |
| Nov 25 | Fix: accel-only gravity re-taken from a 100 ms average | Found by the vibrating simulator. Simulated sideways spread 22.8 → 2.1 cm; real score about the same. |
| Nov 25 | Measured sensor preset (vibration, gyro warm-up, 0.8° wobble), now the app default | Copied from recording 1. Plain integration now runs away in simulation too (2–3 m); the stroke tracker drifts \~4 cm. |
| Nov 25 | Leak learning at each stop (gain 0.2) | Real score 17.5 → 15.8 (accel-only); neutral in the simulator. Higher gains helped one mode and hurt another. |
| Nov 25 | 12 Hz decision low-pass + relative thresholds | Desk vibration was flipping the phases. Real score 30.6 → 17.5; right/left swings 14.0 ± 8.5 → 10.4 ± 4.7 cm. All verify checks still pass. |
| Nov 25 | Real-data benchmark (npm run bench:real) | Every change is now scored per swing on recording 1, in half a second. |
| Nov 25 | Real recording 1 analysed | Perfect stream (73,728 readings, all 1 ms apart). Directions come out right in an offline best case; live estimates are far off because gravity leaks in during long runs without a pause. |
| Nov 25 | This log started | One place for progress, techniques, tests and failures; updated as work continues. |
| Nov 25 | Taps switched off in the app; no simulated tap jolts | Focus on motion first. |
| Nov 25 | Tracker sits out click freezes | A \~1 g flick was taken for a tap; only its braking was seen, so the cursor moved backwards. Now it ends where the hand ends. |
| Nov 25 | Stroke ends at the screen edge, its braking ignored | Bounce back off the edge 450–760 px → 0 px. |
| Nov 25 | Glide limit 120 ms, judged against the stroke's own push | Wobble kept a brakeless "stroke" coasting at 30 cm/s; nonstop mousing 9.7 → 8.4 cm. |
| Nov 25 | A start must hold 10 ms | False starts at rest \~90 → 1 per 30 s; the status pill stopped flickering. |
| Nov 25 | Start 6 mg; max speed-up 600 ms; gravity re-taken when a "stroke" is undone | 2° tilt at rest (accel-only) 132 → 0 px; slow strokes less often backwards. |
| Nov 25 | Reversals, turns and gliding handled | Back-and-forth 7.5 → 0.08 cm (gyro); nonstop 130 → 8.5 cm. |
| Nov 25 | Stroke tracker v1 | Strokes and paused mousing better than integration; back-and-forth and nonstop failed. |
| Nov 25 | Experiment: is double integration lossy? | No: the true acceleration integrates exactly; noise costs < 2 mm. The loss is gravity leaking in through tilt. |
