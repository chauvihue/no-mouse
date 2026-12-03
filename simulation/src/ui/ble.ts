// Live input over Bluetooth LE: read the real MPU-6050 from the ESP32 with the Web
// Bluetooth API (Chrome / Edge only), so the board needs no cable to the computer.
//
// Text lines at 1 kHz would need ~48 KB/s, more than BLE carries reliably, so the
// firmware (firmware/imu_testing/imu_testing.ino) sends binary packets instead:
//
//   bytes 0-3   index of the first reading (uint32, little-endian), counted at the
//               sensor's 1 kHz, so t = index / 1000 s
//   then 12 bytes per reading: ax, ay, az, gx, gy, gz as big-endian int16, the raw
//               MPU-6050 FIFO bytes
//
// Readings inside a packet are consecutive, so a forward jump in the index from one
// packet to the next means readings were lost on the way. A second characteristic
// carries the firmware's '#' status messages as plain text.
//
// Windows keeps the radio link open after the page disconnects or closes, and the
// board would never advertise again. So the page writes a byte to the keepalive
// characteristic every second (the board drops the link after 3 s without one, which
// covers a closed tab or a crashed browser), and unsubscribes before disconnecting
// (the board drops a link with nobody subscribed).

import type { ImuSample } from '../../../algorithms/pipeline.ts';
import { count, MAX_QUEUE } from './serial.ts';
import type { ImuLink } from './serial.ts';

// These must match imu_testing.ino.
export const BLE_SERVICE_UUID = '8f3c0001-5b6e-4c2a-9d1f-6a7b2c4e9f10';
export const BLE_DATA_UUID = '8f3c0002-5b6e-4c2a-9d1f-6a7b2c4e9f10';
export const BLE_STATUS_UUID = '8f3c0003-5b6e-4c2a-9d1f-6a7b2c4e9f10';
export const BLE_KEEPALIVE_UUID = '8f3c0004-5b6e-4c2a-9d1f-6a7b2c4e9f10';
export const KEEPALIVE_INTERVAL_MS = 1000; // the board gives up after 3 s without one
const UNSUBSCRIBE_TIMEOUT_MS = 1000; // don't let a stuck unsubscribe hold up disconnecting
export const SAMPLE_RATE_HZ = 1000;
export const ACCEL_LSB_PER_G = 4096; // ±8 g
export const GYRO_LSB_PER_DPS = 32.8; // ±1000 °/s
export const HEADER_BYTES = 4;
export const FRAME_BYTES = 12;
// Readings in a full packet (MTU 247). The board sends fewer when the computer agreed to a
// smaller MTU; at the BLE minimum (MTU 23) that is 1 reading per packet, too few for 1 kHz.
export const FULL_PACKET_READINGS = 20;

/** Decodes data packets into readings and counts what went missing. */
export class BlePacketReader {
  received = 0;     // readings passed on
  badPackets = 0;   // packets whose length isn't a header plus whole readings
  lostReadings = 0; // readings skipped between packets (link too slow, or a FIFO restart on the board)
  largestPacket = 0; // most readings seen in one packet: shows the negotiated packet size
  private readonly emit: (s: ImuSample) => void;
  private nextIndex: number | null = null; // index the next packet should start at

  constructor(emit: (s: ImuSample) => void) { this.emit = emit; }

  /** Feeds the value of one data notification. */
  push(v: DataView): void {
    const n = (v.byteLength - HEADER_BYTES) / FRAME_BYTES;
    if (!Number.isInteger(n) || n < 1) { this.badPackets++; return; }
    const start = v.getUint32(0, true);
    // A backward jump means the board restarted its count (reset, or the sensor was re-found).
    if (this.nextIndex !== null && start > this.nextIndex) this.lostReadings += start - this.nextIndex;
    this.nextIndex = start + n;
    this.largestPacket = Math.max(this.largestPacket, n);
    for (let i = 0; i < n; i++) {
      const o = HEADER_BYTES + i * FRAME_BYTES;
      this.received++;
      this.emit({
        t: (start + i) / SAMPLE_RATE_HZ,
        ax: v.getInt16(o, false) / ACCEL_LSB_PER_G,
        ay: v.getInt16(o + 2, false) / ACCEL_LSB_PER_G,
        az: v.getInt16(o + 4, false) / ACCEL_LSB_PER_G,
        gx: v.getInt16(o + 6, false) / GYRO_LSB_PER_DPS,
        gy: v.getInt16(o + 8, false) / GYRO_LSB_PER_DPS,
        gz: v.getInt16(o + 10, false) / GYRO_LSB_PER_DPS,
      });
    }
  }
}

// The parts of the Web Bluetooth API used here (TypeScript's DOM types don't include it).
interface BleCharacteristic extends EventTarget {
  readonly value?: DataView;
  startNotifications(): Promise<BleCharacteristic>;
  stopNotifications(): Promise<BleCharacteristic>;
  writeValueWithoutResponse(value: BufferSource): Promise<void>;
}
interface BleService {
  getCharacteristic(uuid: string): Promise<BleCharacteristic>;
}
interface BleGattServer {
  connect(): Promise<BleGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<BleService>;
}
interface BleDevice extends EventTarget {
  readonly gatt?: BleGattServer;
}
interface WebBluetooth {
  requestDevice(options: { filters: { services: string[] }[] }): Promise<BleDevice>;
}
const webBluetooth = (): WebBluetooth | undefined => (navigator as Navigator & { bluetooth?: WebBluetooth }).bluetooth;

export class BleImuLink implements ImuLink {
  readonly queue: ImuSample[] = [];
  lastDataAt = 0;
  onClose: ((error: string | null) => void) | null = null;
  sensorNotes = 0;   // '#' status messages from the firmware (bad I2C read, FIFO overflow)
  lastSensorNote = '';
  readonly noDataHint = 'Is the board powered, within Bluetooth range, and running the IMU sketch?';
  private reader = this.newReader();
  private device: BleDevice | null = null;
  private closing = false;
  private subscribed: BleCharacteristic[] = []; // to unsubscribe from before disconnecting
  private keepalive: BleCharacteristic | null = null; // null with firmware that predates keepalives
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private keepaliveSentAt = 0;
  private keepaliveBusy = false;

  static get supported(): boolean { return !!webBluetooth(); }

  get connected(): boolean { return this.device !== null; }
  get received(): number { return this.reader.received; }
  get lostReadings(): number { return this.reader.lostReadings; }
  get badPackets(): number { return this.reader.badPackets; }

  health(): { parts: string[]; error: boolean } {
    const parts: string[] = [];
    // Judged after a second of data, so the odd short packet after a FIFO restart doesn't count.
    const most = this.reader.largestPacket;
    if (this.received >= SAMPLE_RATE_HZ && most < FULL_PACKET_READINGS) parts.push(`small packets (${count(most, 'reading')})`);
    if (this.lostReadings) parts.push(`${count(this.lostReadings, 'reading')} lost`);
    if (this.badPackets) parts.push(count(this.badPackets, 'bad packet'));
    if (this.sensorNotes) parts.push(count(this.sensorNotes, 'sensor warning'));
    return { parts, error: this.lostReadings + this.badPackets > 0 };
  }

  private newReader(): BlePacketReader {
    return new BlePacketReader(s => {
      this.queue.push(s);
      if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
      this.lastDataAt = performance.now();
    });
  }

  /** Asks the user to pick the board (only allowed from a click), then subscribes to its readings. */
  async connect(): Promise<void> {
    const api = webBluetooth();
    if (!api) throw new Error('this browser has no Web Bluetooth support (use Chrome or Edge)');
    const device = await api.requestDevice({ filters: [{ services: [BLE_SERVICE_UUID] }] });
    const gatt = device.gatt;
    if (!gatt) throw new Error('the device offers no Bluetooth services');

    const onDisconnected = (): void => {
      device.removeEventListener('gattserverdisconnected', onDisconnected);
      if (this.device !== device) return; // connecting failed part-way: connect() reports it
      this.stopKeepalive();
      this.device = null;
      this.onClose?.(this.closing ? null : 'the Bluetooth link was lost');
    };
    device.addEventListener('gattserverdisconnected', onDisconnected);

    try {
      const server = await gatt.connect();
      const service = await server.getPrimaryService(BLE_SERVICE_UUID);
      const data = await service.getCharacteristic(BLE_DATA_UUID);
      const status = await service.getCharacteristic(BLE_STATUS_UUID);
      const keepalive = await service.getCharacteristic(BLE_KEEPALIVE_UUID).catch(() => null);
      this.queue.length = 0;
      this.reader = this.newReader();
      this.sensorNotes = 0;
      this.lastSensorNote = '';
      this.closing = false;
      this.lastDataAt = performance.now();
      const text = new TextDecoder();
      data.addEventListener('characteristicvaluechanged', () => {
        if (data.value) this.reader.push(data.value);
        // Also from here: a hidden tab's timers can be throttled to once a minute,
        // but Bluetooth events keep arriving.
        this.sendKeepalive();
      });
      status.addEventListener('characteristicvaluechanged', () => {
        if (!status.value) return;
        this.sensorNotes++;
        this.lastSensorNote = text.decode(status.value).trim();
      });
      // Start keepalives first: they are what tell the board to hold the link.
      this.keepalive = keepalive;
      this.keepaliveSentAt = 0;
      this.sendKeepalive();
      // The timer covers stretches without data (sensor missing, board re-finding it).
      this.keepaliveTimer = setInterval(() => this.sendKeepalive(), KEEPALIVE_INTERVAL_MS);
      this.subscribed = [];
      await status.startNotifications();
      this.subscribed.push(status);
      await data.startNotifications();
      this.subscribed.push(data);
      this.device = device;
    } catch (e) {
      this.stopKeepalive();
      device.removeEventListener('gattserverdisconnected', onDisconnected);
      gatt.disconnect();
      throw e;
    }
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    this.stopKeepalive();
    // Unsubscribe first: Windows keeps the link open after disconnect(), and an
    // unsubscribe is how the board learns the page is done with it.
    const subscribed = this.subscribed;
    this.subscribed = [];
    if (this.device) {
      const unsubscribe = Promise.allSettled(subscribed.map(c => c.stopNotifications()));
      await Promise.race([unsubscribe, new Promise(r => setTimeout(r, UNSUBSCRIBE_TIMEOUT_MS))]);
    }
    this.device?.gatt?.disconnect(); // fires gattserverdisconnected, which calls onClose(null)
  }

  /** Writes a keepalive byte, at most once per interval and one write at a time. */
  private sendKeepalive(): void {
    const now = performance.now();
    if (!this.keepalive || this.keepaliveBusy || now - this.keepaliveSentAt < KEEPALIVE_INTERVAL_MS) return;
    this.keepaliveBusy = true;
    this.keepaliveSentAt = now;
    this.keepalive.writeValueWithoutResponse(new Uint8Array([1]))
      .catch(() => { /* a missed keepalive is retried next interval; the board allows 3 s */ })
      .finally(() => { this.keepaliveBusy = false; });
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer !== null) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    this.keepalive = null;
  }
}
