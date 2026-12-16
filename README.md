# No Mouse ESP32 firmware

The ESP32-S3 pairs with a host as **No Mouse Integration**, a Bluetooth LE HID mouse. The firmware runs Ash's **No Mouse tilt** panning and Hue's **Across-tap tilt + wrist roll** click model on the same MPU-6050 stream. Forearm yaw drives horizontal movement, wrist tilt drives vertical movement, and index/pinky taps generate left/right clicks. The HID report contains relative X/Y and two buttons.

## Build and pair

Use the ESP32-S3-DevKitC-1 with the MPU-6050 connected to 3.3 V, GND, GPIO 8 (SDA), and GPIO 17 (SCL). Tie AD0 to GND for I²C address 0x68.

```sh
pio run
pio run -t upload
pio device monitor
```

For the connector labeled UART, use `pio run -e esp32s3_uart -t upload` and `pio device monitor -e esp32s3_uart`. The monitor runs at 115200 baud.

The build targets the team's board, which has octal flash. For a quad-flash board, remove `board_build.arduino.memory_type` from `platformio.ini`.

Hold the hand still for the one-second startup calibration. It repeats until the hand is still, and the mouse does not move before it finishes. Pair **No Mouse Integration** from the host's Bluetooth settings. If it was paired before the scroll wheel was added, remove it and pair it again, because hosts remember the old layout without a wheel. The USB cable can be replaced by an external power source after flashing.

## Motion settings

The cursor mapping and gains follow Ash's lab at commit `4f6084c`. Mount the sensor with **−X pointing toward the fingertips**. Fingertips up moves the cursor up. Swing and tilt each use a 3 °/s deadband, a 20–60 px/° gain with a slope of 0.4, and a 0.5× output scale. The 1€ filter uses a 2 Hz minimum cutoff, 0.005 beta, and a 1 Hz derivative cutoff.

Madgwick is the default orientation filter. It supplies the gravity direction used to project swing and wrist tilt, with β = 0.02 while still and β = 0 during motion. Ash's lab computes its cursor with a separate gravity tracker. Set `FUSION_MODE` to `FusionMode::AshGravity` to use that tracker in firmware.

The settings are in `src/config.h`. For the team +Y mount, set `SENSOR_FORWARD_AXIS` to `(0, 1, 0)`. To use Ash's earlier push-based vertical mode, set `MOTION_MODEL` to `MotionModel::Hybrid`. Rebuild and flash after changing either setting.

## Turn the mouse on and off

Flick the wrist up or down, let it snap straight back, then hold still until the mouse responds. The mouse turns off and the cursor returns to where it was before the flick. The same flick turns it back on. It accepts about one flick per second. The mouse is always on after a restart. The `FLICK_*` settings in `src/config.h` tune the gesture.

## Scroll

Twist the forearm more than 20 degrees and hold it. Scrolling starts after 0.3 seconds and gets faster the further you twist. Clockwise, seen from the elbow, scrolls down. The cursor holds still while scrolling. Reaching for something or touching your face can also scroll, so turn the mouse off first.

Level is the hand's roll at calibration. If the page scrolls while the hand is level, hold still for five seconds or turn the mouse off and on to set a new level.

The `SCROLL_*` settings in `src/config.h` change the speed, angle and direction. Set `SCROLL_MODE` to `ScrollMode::Knob` to make the speed follow how fast you twist instead.

## Teach the wrist roll

The trained model works from boot with its default tap features. To personalize index and pinky recognition for your hand and mount, open the serial monitor after calibration and enter `i`. Tap the index finger five times, about one second apart. Enter `p` when prompted, then tap the pinky five times. The firmware fits the class centers and wrist-roll term and saves the profile on the ESP32. It pauses mouse input during teaching. Enter `x` to cancel or `c` to recalibrate motion.

The click detector waits 150 ms after a tap peak for the post-tap features. The firmware rewinds recent relative motion and pauses movement briefly during the click. Host pointer acceleration can affect how precisely relative reports land back at the original point.
