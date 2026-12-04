# No Mouse ESP32 firmware

The ESP32-S3 pairs with a host as **No Mouse Integration**, a Bluetooth LE HID mouse. The firmware runs Ash's No Mouse hybrid panning tracker and Hue's Across-tap tilt + wrist roll model on the same MPU-6050 stream. Forearm yaw drives horizontal movement, forward/back strokes drive vertical movement, and index/pinky taps generate left/right clicks. The HID report contains relative X/Y and two buttons.

## Build and pair

Use the ESP32-S3-DevKitC-1 with the MPU-6050 connected to 3.3 V, GND, GPIO 8 (SDA), and GPIO 17 (SCL). Tie AD0 to GND for I²C address 0x68.

```sh
pio run
pio run -t upload
pio device monitor
```

For the connector labeled UART, use `pio run -e esp32s3_uart -t upload` and `pio device monitor -e esp32s3_uart`. The monitor runs at 115200 baud.

Hold the hand still during startup calibration. Pair **No Mouse Integration** from the host's Bluetooth settings. The USB cable can be replaced by an external power source after flashing. The team mount has sensor +Y pointing toward the fingertips. For the rotated December 4 mount, set `SENSOR_FORWARD_AXIS` to `(-1, 0, 0)` in `src/config.h` and reflash.

## Teach the wrist roll

The trained model works from boot with its default tap features. To personalize index and pinky recognition for your hand and mount, open the serial monitor after calibration and enter `i`. Tap the index finger five times, about one second apart. Enter `p` when prompted, then tap the pinky five times. The firmware fits the class centers and wrist-roll term and saves the profile on the ESP32. It pauses mouse input during teaching. Enter `x` to cancel or `c` to recalibrate motion.

The click detector waits 150 ms after a tap peak for the post-tap features. The firmware rewinds recent relative motion and pauses movement briefly during the click. Host pointer acceleration can affect how precisely relative reports land back at the original point.
