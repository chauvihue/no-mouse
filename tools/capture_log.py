#!/usr/bin/env python3
"""Capture No Mouse CSV logs from the ESP32's serial port.

Usage:
    pip install pyserial
    python tools/capture_log.py --port COM6 --out logs/rest.csv --seconds 20
    python tools/capture_log.py --port /dev/ttyACM0 --out logs/slides_fwd.csv

Close the PlatformIO Serial Monitor first: only one program can hold the port.

Turns logging on with 'l' once the board is ready, records until --seconds
elapse (counted from the first logged row) or Ctrl+C, then turns it off again.
If the board was just reset, hold your hand still until it prints "Calibrated.";
logging starts after that.
"""
import argparse
import os
import sys
import time

import serial

HEADER = "t_us,"


def open_port(port, baud):
    # Open without toggling DTR/RTS: on the ESP32-S3's built-in USB port that
    # toggle resets the board, which would restart calibration mid-capture.
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = baud
    ser.timeout = 0.2
    ser.dtr = False
    ser.rts = False
    ser.open()
    return ser


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True, help="e.g. COM6 (see: pio device list)")
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seconds", type=float, default=0, help="0 = until Ctrl+C")
    args = ap.parse_args()

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    ser = open_port(args.port, args.baud)

    rows = 0
    started = False      # header seen: rows from here on go to the file
    sent_on = False      # we sent the 'l' that turned logging on
    t_open = time.time()
    t_sent = None
    t_first_row = None
    warned = False

    try:
        with open(args.out, "w", newline="") as f:
            while True:
                now = time.time()
                if args.seconds and t_first_row and now - t_first_row > args.seconds:
                    break

                # Give a freshly opened board a moment, then ask for logging once.
                if not started and not sent_on and now - t_open > 1.0:
                    ser.write(b"l")
                    sent_on = True
                    t_sent = now
                if sent_on and not started and not warned and now - t_sent > 5.0:
                    print("(no log yet: if the board is calibrating, hold your hand still)")
                    warned = True

                line = ser.readline().decode("ascii", errors="ignore").strip()
                if not line:
                    continue
                if line.startswith(HEADER):
                    started = True
                    f.write(line + "\n")
                    print("Logging...")
                    continue
                if not line[0].isdigit():
                    print(line)  # status messages from the firmware
                    continue
                if not started:
                    # Logging was already on before we connected: keep it on, but
                    # we have no header yet, so wait for one (toggle off and on).
                    if not sent_on:
                        ser.write(b"ll")
                        sent_on = True
                        t_sent = now
                    continue
                if t_first_row is None:
                    t_first_row = now
                f.write(line + "\n")
                rows += 1
                if rows % 1000 == 0:
                    sys.stdout.write(f"\r{rows} rows")
                    sys.stdout.flush()
    except KeyboardInterrupt:
        pass
    finally:
        if started:
            ser.write(b"l")  # logging off
        ser.close()
    print(f"\nSaved {rows} rows to {args.out}")


if __name__ == "__main__":
    main()
