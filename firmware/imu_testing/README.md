# IMU streamer firmware (ESP32 + MPU-6050)

Reads the MPU-6050 at 1 kHz from its FIFO and streams every reading over Bluetooth LE and USB serial at the same time, so the board can run with no cable to the computer.

- **Wiring:** MPU-6050 at I2C 0x68 on SDA = GPIO 8, SCL = GPIO 17 (`SDA_PIN` / `SCL_PIN` in the sketch). Keep other devices (e.g. the OLED) quiet on the bus while streaming. On the ESP32-S3, avoid GPIO 19/20 (USB) and, on modules with octal PSRAM, GPIO 35–37.
- **Sensor settings:** ±8 g, ±1000 °/s, ~188 Hz low-pass, 1 kHz sample rate.
- **USB serial:** 921600 baud. A `t,ax,ay,az,gx,gy,gz` header, then one line per reading (t in s on the sensor's clock, accel in g, gyro in °/s). Lines starting with `#` are status messages. Set `STREAM_OVER_SERIAL = false` to send readings over Bluetooth only.
- **Bluetooth LE:** see below.

## Bluetooth LE

The board advertises as **no-mouse IMU**. In the Simulation (Chrome or Edge), click **Connect Bluetooth** and pick it from the list. Don't pair it in the computer's Bluetooth settings; the browser connects on its own. The board then only needs power: a USB charger, power bank, or battery.

It uses the Arduino core's own BLE library (NimBLE on the ESP32-S3, Bluedroid on the original ESP32), so there is nothing extra to install.

| | UUID |
| --- | --- |
| Service | `8f3c0001-5b6e-4c2a-9d1f-6a7b2c4e9f10` |
| Data (notify) | `8f3c0002-5b6e-4c2a-9d1f-6a7b2c4e9f10` |
| Status (notify) | `8f3c0003-5b6e-4c2a-9d1f-6a7b2c4e9f10` |
| Keepalive (write) | `8f3c0004-5b6e-4c2a-9d1f-6a7b2c4e9f10` |

Each **data** notification holds up to 20 consecutive readings (one every 20 ms):

| Bytes | Content |
| --- | --- |
| 0–3 | Index of the first reading, uint32 little-endian, counted at the sensor's 1 kHz (t = index / 1000 s) |
| then 12 per reading | ax, ay, az, gx, gy, gz as big-endian int16: the raw FIFO bytes (4096 LSB/g, 32.8 LSB per °/s) |

Text lines would need about 48 KB/s, more than BLE carries reliably; these packets need about 12 KB/s. If the index of a packet skips ahead of where the last one ended, readings were lost, and the Simulation shows how many. The **status** characteristic sends the same `#` messages as serial (FIFO overflow, bad I2C read, MPU not found) as plain text.

A full packet needs an MTU of 247, which the computer negotiates; with a smaller MTU the board sends fewer readings per packet. On connect the board prints `# Bluetooth: MTU …, … readings per packet` on serial, and the Simulation flags `small packets` if it never sees 20 readings in one packet.

### Dropping unused links

Windows keeps the radio link open after the program using it disconnects, or even exits. The board would then stay "connected", never advertise again, and not show up when you click Connect Bluetooth. So the board drops a link nobody is using, prints why on serial, and advertises again:

- **No keepalive for 3 s.** The Simulation writes a byte to the keepalive characteristic every second. This catches a closed tab, a reload, or a crashed browser. It only applies once the computer has written a keepalive, so other tools (e.g. a Python script) aren't cut off.
- **Not subscribed to data 5 s after connecting.** The Simulation unsubscribes before it disconnects, so the link is dropped right after a clean disconnect.

After a crashed client, Windows may reconnect to the board on its own a few times over ~20 s. Each of those is dropped after 5 s, so Connect Bluetooth may need a second try during that window.

## Build and flash (PlatformIO)

```bash
cd firmware/imu_testing
pio run -t upload
pio device monitor
```

Pick the target that matches the USB port the board is plugged into (serial output goes to that port):

| Target | Board and port |
| --- | --- |
| `esp32s3` (default) | ESP32-S3 on its built-in USB port ("USB Serial Device" on Windows) |
| `esp32s3_uart` | ESP32-S3 on a CP2102N USB-to-UART port ("Silicon Labs CP210x"; needs the Silicon Labs driver on Windows) |
| `esp32dev` | Original ESP32 dev board with a CH340 USB chip |

For example `pio run -e esp32s3_uart -t upload`. Close the serial monitor before uploading: only one program can hold the port. Opening the port resets an ESP32-S3 on its built-in USB.
