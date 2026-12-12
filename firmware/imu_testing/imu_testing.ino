// Streams the MPU-6050 at 1 kHz over Bluetooth LE and USB serial (ESP32-S3, I2C
// on SDA=8, SCL=17; set in SDA_PIN / SCL_PIN).
//
// The sensor samples itself at exactly 1 kHz into its 1 KB FIFO (85 ms of data)
// and the loop drains it in batches, so timing comes from the sensor's own clock
// and a short stall in the loop doesn't lose readings.
//
// Bluetooth LE: advertises as "no-mouse IMU" with BLE_SERVICE_UUID. The data
// characteristic notifies packets of up to 20 consecutive readings:
//   bytes 0-3  index of the first reading (uint32, little-endian), counted at the
//              sensor's 1 kHz, so t = index / 1000 s
//   then 12 bytes per reading: ax, ay, az, gx, gy, gz as big-endian int16, the raw
//              FIFO bytes (accel 4096 LSB/g, gyro 32.8 LSB per deg/s)
// A jump in the index from one packet to the next means readings were lost. The
// status characteristic notifies the '#' status messages as plain text. The
// Simulation's "Connect Bluetooth" button (simulation/src/ui/ble.ts) reads both;
// keep its constants in step with the ones here. Text lines would need ~48 KB/s,
// more than BLE carries reliably; the packets need ~12 KB/s.
//
// Windows keeps the radio link open after the program using it disconnects or
// exits, so the board would stay "connected" and never advertise again. The board
// therefore drops a link nobody is using:
//   - not subscribed to the data characteristic 5 s after connecting (the
//     Simulation unsubscribes before it disconnects);
//   - 3 s without a keepalive, once the computer has written one. The Simulation
//     writes a byte to the keepalive characteristic every second, which also covers
//     a closed tab or a crashed browser. Computers that never write one are only
//     held to the subscription rule.
//
// Serial, 921600 baud: a "t,ax,ay,az,gx,gy,gz" header, then one line per reading
// (t in s on the sensor's clock, accel in g, gyro in deg/s). This is the format
// the Simulation's "Connect USB" and CSV import read. Lines starting with '#' are
// status messages that readers skip.
//
// Nothing else may talk on the I2C bus while streaming: with the OLED refreshing
// on the same bus, FIFO reads came back corrupted.

#include <Arduino.h>
#include <BLEDevice.h>  // the core's own BLE library: NimBLE on the ESP32-S3, Bluedroid on the ESP32
#include <BLEServer.h>
#include <Wire.h>
#include <stdarg.h>
#if defined(CONFIG_BLUEDROID_ENABLED)
#include <BLE2902.h>
#endif

constexpr uint32_t BAUD_RATE = 921600;  // 115200 only carries ~270 lines per second
constexpr uint32_t I2C_HZ = 400000;     // the MPU-6050's maximum
constexpr int SDA_PIN = 8;
constexpr int SCL_PIN = 17;
// Set to false to send readings over Bluetooth only (status messages still go to serial).
constexpr bool STREAM_OVER_SERIAL = true;

constexpr uint8_t MPU_ADDR = 0x68;  // 0x69 if the AD0 pin is pulled high
constexpr uint8_t REG_SMPLRT_DIV = 0x19;
constexpr uint8_t REG_CONFIG = 0x1A;
constexpr uint8_t REG_GYRO_CONFIG = 0x1B;
constexpr uint8_t REG_ACCEL_CONFIG = 0x1C;
constexpr uint8_t REG_FIFO_EN = 0x23;
constexpr uint8_t REG_USER_CTRL = 0x6A;
constexpr uint8_t REG_PWR_MGMT_1 = 0x6B;
constexpr uint8_t REG_FIFO_COUNT_H = 0x72;
constexpr uint8_t REG_FIFO_R_W = 0x74;

// Ranges match the Simulation's sensor model: accel +-8 g, gyro +-1000 deg/s.
constexpr float ACCEL_LSB_PER_G = 4096.0f;
constexpr float GYRO_LSB_PER_DPS = 32.8f;

constexpr uint32_t SAMPLE_RATE_HZ = 1000;
constexpr int FRAME_BYTES = 12;          // accel xyz + gyro xyz, 2 bytes each
constexpr int FIFO_FULL_ALIGNED = 1020;  // 85 whole frames in the 1024-byte FIFO; more means it overflowed
constexpr int FRAMES_PER_READ = 10;      // 120 bytes, within Wire's 128-byte buffer

constexpr uint32_t DRAIN_PERIOD_US = 5000;  // read the FIFO in batches of ~5 readings
constexpr int MAX_FAILED_READS = 20;        // failed reads in a row before re-initialising

constexpr char BLE_NAME[] = "no-mouse IMU";
constexpr char BLE_SERVICE_UUID[] = "8f3c0001-5b6e-4c2a-9d1f-6a7b2c4e9f10";
constexpr char BLE_DATA_UUID[] = "8f3c0002-5b6e-4c2a-9d1f-6a7b2c4e9f10";
constexpr char BLE_STATUS_UUID[] = "8f3c0003-5b6e-4c2a-9d1f-6a7b2c4e9f10";
constexpr char BLE_KEEPALIVE_UUID[] = "8f3c0004-5b6e-4c2a-9d1f-6a7b2c4e9f10";
constexpr uint32_t BLE_SUBSCRIBE_GRACE_MS = 5000;    // connect to subscribe took 2-4 s in tests
constexpr uint32_t BLE_KEEPALIVE_TIMEOUT_MS = 3000;  // the Simulation writes one every second
constexpr uint32_t BLE_DROP_RETRY_MS = 2000;         // try again if a disconnect didn't take
constexpr uint16_t BLE_MTU = 247;      // the most a notification can carry is MTU - 3 = 244 bytes
constexpr int BLE_HEADER_BYTES = 4;    // index of the packet's first reading
constexpr int BLE_MAX_FRAMES = 20;     // 4 + 20 * 12 = 244 bytes, one packet every 20 ms
constexpr int ATT_HEADER_BYTES = 3;    // a notification's own overhead within the MTU
constexpr uint16_t BLE_DEFAULT_MTU = 23;

bool mpuReady = false;
uint32_t sampleIndex = 0;  // readings since the stream started, at the sensor's 1 kHz
uint32_t streamStartUs = 0;

BLEServer *bleServer = nullptr;
BLECharacteristic *bleData = nullptr;
BLECharacteristic *bleStatus = nullptr;
// Set from the BLE task. notify() itself skips a computer that isn't subscribed.
volatile bool bleConnected = false;
volatile uint16_t bleMtu = BLE_DEFAULT_MTU;
volatile uint32_t bleConnectedAtMs = 0;
volatile uint32_t bleKeepaliveAtMs = 0;  // 0: this computer hasn't written one
#if defined(CONFIG_NIMBLE_ENABLED)
volatile bool bleDataSubscribed = false;  // NimBLE reports (un)subscribes as events
#else
BLE2902 *bleDataCccd = nullptr;  // Bluedroid keeps the state in the descriptor
#endif
uint8_t packet[BLE_HEADER_BYTES + BLE_MAX_FRAMES * FRAME_BYTES];
int packetFrames = 0;      // readings in the packet being filled
uint32_t packetStart = 0;  // index of its first reading

// Ask for a 7.5-15 ms connection interval (units of 1.25 ms; timeout in 10 ms):
// at the usual 30-50 ms the link can fall behind 1 kHz.
constexpr uint16_t BLE_MIN_INTERVAL = 6, BLE_MAX_INTERVAL = 12, BLE_TIMEOUT = 200;

bool bleDataIsSubscribed() {
#if defined(CONFIG_NIMBLE_ENABLED)
  return bleDataSubscribed;
#else
  return bleDataCccd && bleDataCccd->getNotifications();
#endif
}

void clearBleSubscription() {
#if defined(CONFIG_NIMBLE_ENABLED)
  bleDataSubscribed = false;
#else
  if (bleDataCccd) bleDataCccd->setNotifications(false);
#endif
}

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *) override {
    bleKeepaliveAtMs = 0;
    bleConnectedAtMs = millis();
    bleConnected = true;
  }
  void onDisconnect(BLEServer *) override {
    bleConnected = false;
    bleMtu = BLE_DEFAULT_MTU;
    clearBleSubscription();
    BLEDevice::startAdvertising();  // so the computer can connect again
  }
  // The connection handle and the MTU come in a different shape for each BLE stack.
#if defined(CONFIG_NIMBLE_ENABLED)
  void onConnect(BLEServer *server, ble_gap_conn_desc *desc) override {
    server->requestConnParams(desc->conn_handle, BLE_MIN_INTERVAL, BLE_MAX_INTERVAL, 0, BLE_TIMEOUT);
  }
  void onMtuChanged(BLEServer *, ble_gap_conn_desc *, uint16_t mtu) override { bleMtu = mtu; }
#else
  void onConnect(BLEServer *server, esp_ble_gatts_cb_param_t *param) override {
    server->requestConnParams(param->connect.remote_bda, BLE_MIN_INTERVAL, BLE_MAX_INTERVAL, 0, BLE_TIMEOUT);
  }
  void onMtuChanged(BLEServer *, esp_ble_gatts_cb_param_t *param) override { bleMtu = param->mtu.mtu; }
#endif
};

class KeepaliveCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *) override {
    uint32_t now = millis();
    bleKeepaliveAtMs = now ? now : 1;  // 0 means "none yet"
  }
};

#if defined(CONFIG_NIMBLE_ENABLED)
class DataCallbacks : public BLECharacteristicCallbacks {
  void onSubscribe(BLECharacteristic *, ble_gap_conn_desc *, uint16_t subValue) override {
    bleDataSubscribed = subValue != 0;
  }
};
#endif

// Prints a '#' status line on serial and sends the same text to Bluetooth.
void note(const char *fmt, ...) {
  char msg[96];
  va_list args;
  va_start(args, fmt);
  vsnprintf(msg, sizeof msg, fmt, args);
  va_end(args);
  Serial.printf("# %s\n", msg);
  if (bleConnected) {
    bleStatus->setValue((const uint8_t *)msg, strlen(msg));
    bleStatus->notify();
  }
}

BLECharacteristic *addNotifyCharacteristic(BLEService *service, const char *uuid) {
  BLECharacteristic *c = service->createCharacteristic(uuid, BLECharacteristic::PROPERTY_NOTIFY);
#if defined(CONFIG_BLUEDROID_ENABLED)
  c->addDescriptor(new BLE2902());  // lets the computer subscribe (NimBLE adds this by itself)
#endif
  return c;
}

void setupBle() {
  BLEDevice::init(BLE_NAME);
  BLEDevice::setMTU(BLE_MTU);
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCallbacks());
  BLEService *service = bleServer->createService(BLE_SERVICE_UUID);
  bleData = addNotifyCharacteristic(service, BLE_DATA_UUID);
#if defined(CONFIG_NIMBLE_ENABLED)
  bleData->setCallbacks(new DataCallbacks());
#else
  bleDataCccd = (BLE2902 *)bleData->getDescriptorByUUID(BLEUUID((uint16_t)0x2902));
#endif
  bleStatus = addNotifyCharacteristic(service, BLE_STATUS_UUID);
  BLECharacteristic *keepalive = service->createCharacteristic(
      BLE_KEEPALIVE_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  keepalive->setCallbacks(new KeepaliveCallbacks());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SERVICE_UUID);
  adv->setScanResponse(true);  // the name goes in the scan response; the 128-bit UUID fills the advert
  BLEDevice::startAdvertising();
}

// Readings per packet: as many as the negotiated MTU fits, up to BLE_MAX_FRAMES.
int framesPerPacket() {
  int n = (bleMtu - ATT_HEADER_BYTES - BLE_HEADER_BYTES) / FRAME_BYTES;
  return constrain(n, 1, BLE_MAX_FRAMES);
}

void flushPacket() {
  if (packetFrames == 0) return;
  // If the link can't keep up, the stack drops this packet; the computer sees
  // the jump in the next packet's index and counts the readings as lost.
  bleData->setValue(packet, BLE_HEADER_BYTES + packetFrames * FRAME_BYTES);
  bleData->notify();
  packetFrames = 0;
}

// Adds one raw FIFO frame (the reading at sampleIndex) to the Bluetooth packet.
void blePush(const uint8_t *f) {
  if (!bleConnected) {
    packetFrames = 0;
    return;
  }
  // Readings in a packet must be consecutive: after a FIFO restart skipped some,
  // send what we have and start a new packet.
  if (packetFrames > 0 && sampleIndex != packetStart + packetFrames) flushPacket();
  if (packetFrames == 0) {
    packetStart = sampleIndex;
    for (int i = 0; i < BLE_HEADER_BYTES; i++) packet[i] = (sampleIndex >> (8 * i)) & 0xFF;
  }
  memcpy(packet + BLE_HEADER_BYTES + packetFrames * FRAME_BYTES, f, FRAME_BYTES);
  if (++packetFrames >= framesPerPacket()) flushPacket();
}

// Prints the negotiated MTU on serial when it changes: an MTU of 23 fits one
// reading per packet, too few for 1 kHz. (The computer sees the packet size itself.)
void reportBleLink() {
  static uint16_t reportedMtu = 0;
  uint16_t mtu = bleConnected ? bleMtu : 0;
  if (mtu == reportedMtu) return;
  reportedMtu = mtu;
  if (mtu) Serial.printf("# Bluetooth: MTU %u, %d readings per packet\n", mtu, framesPerPacket());
  else Serial.println("# Bluetooth: disconnected, advertising again");
}

// True once more than `ms` has passed since `then`. Signed, so a `then` a moment
// ahead of `now` (set by the BLE task on the other core) counts as "just now".
bool olderThan(uint32_t then, uint32_t now, uint32_t ms) {
  return (int32_t)(now - then) > (int32_t)ms;
}
 
// Disconnects a computer that is no longer using the link (see the top of the
// file), so the board advertises again and can be found.
void dropIdleBleLink() {
  static bool dropping = false;
  static uint32_t droppedAtMs = 0;
  if (!bleConnected) {
    dropping = false;
    return;
  }
  uint32_t connectedAt = bleConnectedAtMs, keepaliveAt = bleKeepaliveAtMs;
  uint32_t now = millis();
  if (dropping) {
    // The computer may take a while to acknowledge; ask again now and then.
    if (olderThan(droppedAtMs, now, BLE_DROP_RETRY_MS)) {
      droppedAtMs = now;
      bleServer->disconnect(bleServer->getConnId());
    }
    return;
  }

  const char *why = nullptr;
  if (keepaliveAt && olderThan(keepaliveAt, now, BLE_KEEPALIVE_TIMEOUT_MS)) {
    why = "no keepalive from the computer for 3 s";
  } else if (!bleDataIsSubscribed() && olderThan(connectedAt, now, BLE_SUBSCRIBE_GRACE_MS)) {
    why = "the computer isn't subscribed to readings";
  }
  if (!why) return;
  Serial.printf("# Bluetooth: %s, dropping the link\n", why);
  dropping = true;
  droppedAtMs = now;
  bleServer->disconnect(bleServer->getConnId());
}

bool writeRegister(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool readRegisters(uint8_t reg, uint8_t *buf, uint8_t n) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  // Send a STOP here, not a repeated start (endTransmission(false)): on this
  // board the repeated start gave timeouts and corrupt bytes.
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

// Empties the FIFO and restarts it. Readings lost since the last drain are
// skipped in the timestamps, so t keeps following real time.
bool restartFifo() {
  bool ok = writeRegister(REG_USER_CTRL, 0x00)   // FIFO off
         && writeRegister(REG_USER_CTRL, 0x04)   // FIFO_RESET
         && writeRegister(REG_USER_CTRL, 0x40);  // FIFO on
  sampleIndex = (uint64_t)(micros() - streamStartUs) * SAMPLE_RATE_HZ / 1000000;
  return ok;
}

bool initMPU() {
  bool ok = writeRegister(REG_PWR_MGMT_1, 0x01)    // wake up, clock from gyro X PLL
         && writeRegister(REG_SMPLRT_DIV, 0x00)    // 1 kHz / (1 + 0) = 1 kHz
         && writeRegister(REG_CONFIG, 0x01)        // ~188 Hz low-pass: keeps tap vibrations
         && writeRegister(REG_GYRO_CONFIG, 0x10)   // +-1000 deg/s
         && writeRegister(REG_ACCEL_CONFIG, 0x10)  // +-8 g
         && writeRegister(REG_FIFO_EN, 0x78);      // accel + gyro xyz into the FIFO
  if (!ok) return false;
  delay(100);  // let the gyro settle so the first readings aren't garbage
  streamStartUs = micros();
  if (!restartFifo()) return false;
  if (STREAM_OVER_SERIAL) Serial.println("t,ax,ay,az,gx,gy,gz");
  return true;
}

// A failed bus read comes back as one repeated word (0xFEFE, 0x7F7F, 0xFFFF).
// A real reading never has all six values identical.
bool isGarbage(const uint8_t *f) {
  for (int i = 2; i < FRAME_BYTES; i += 2) {
    if (f[i] != f[0] || f[i + 1] != f[1]) return false;
  }
  return true;
}

// Sends one reading over serial and Bluetooth.
void emitReading(const uint8_t *f) {
  if (STREAM_OVER_SERIAL) {
    auto s16 = [](const uint8_t *p) { return (int16_t)((p[0] << 8) | p[1]); };
    // t printed from integers: a float loses millisecond precision after a few hours.
    Serial.printf("%lu.%03lu,%.4f,%.4f,%.4f,%.2f,%.2f,%.2f\n",
                  (unsigned long)(sampleIndex / SAMPLE_RATE_HZ), (unsigned long)(sampleIndex % SAMPLE_RATE_HZ),
                  s16(f + 0) / ACCEL_LSB_PER_G, s16(f + 2) / ACCEL_LSB_PER_G, s16(f + 4) / ACCEL_LSB_PER_G,
                  s16(f + 6) / GYRO_LSB_PER_DPS, s16(f + 8) / GYRO_LSB_PER_DPS, s16(f + 10) / GYRO_LSB_PER_DPS);
  }
  blePush(f);
  sampleIndex++;
}

// Sends every complete reading waiting in the FIFO. Returns false if the
// sensor didn't answer.
bool drainFifo() {
  uint8_t countBytes[2];
  if (!readRegisters(REG_FIFO_COUNT_H, countBytes, 2)) return false;
  int count = (countBytes[0] << 8) | countBytes[1];
  if (count > FIFO_FULL_ALIGNED) {
    // The FIFO filled up and overwrote old bytes, so readings are no longer aligned.
    note("FIFO overflow: some readings were lost");
    return restartFifo();
  }

  uint8_t buf[FRAMES_PER_READ * FRAME_BYTES];
  for (int frames = count / FRAME_BYTES; frames > 0;) {
    int n = min(frames, FRAMES_PER_READ);
    bool ok = readRegisters(REG_FIFO_R_W, buf, n * FRAME_BYTES);
    for (int i = 0; ok && i < n; i++) ok = !isGarbage(buf + i * FRAME_BYTES);
    if (!ok) {
      // We no longer know where the next reading starts in the FIFO:
      // throw its contents away and start clean.
      note("bad I2C read: FIFO restarted, some readings were lost");
      return restartFifo();
    }
    for (int i = 0; i < n; i++) emitReading(buf + i * FRAME_BYTES);
    frames -= n;
  }
  return true;
}

void setup() {
  Serial.setTxBufferSize(8192);  // printing queues instead of blocking the loop
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  // On the S3's built-in USB, a full buffer (USB plugged in but no program reading
  // the port) made every print wait 100 ms, starving Bluetooth. Drop the text instead.
  Serial.setTxTimeoutMs(0);
#endif
  Serial.begin(BAUD_RATE);
  setupBle();
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(I2C_HZ);
  mpuReady = initMPU();
}

void loop() {
  dropIdleBleLink();  // before the sensor check, so it also runs while the sensor is missing
  if (!mpuReady) {
    note("MPU-6050 not found at 0x68: check wiring");
    delay(1000);
    mpuReady = initMPU();
    return;
  }

  static uint32_t lastDrainUs = 0;
  uint32_t nowUs = micros();
  if (nowUs - lastDrainUs < DRAIN_PERIOD_US) return;
  lastDrainUs = nowUs;
  reportBleLink();

  // Skip the odd failed read; only treat the sensor as gone if reads keep failing.
  static int failedReads = 0;
  if (!drainFifo()) {
    if (++failedReads >= MAX_FAILED_READS) {
      failedReads = 0;
      mpuReady = false;
    }
    return;
  }
  failedReads = 0;
}
