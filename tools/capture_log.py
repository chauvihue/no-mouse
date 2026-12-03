#!/usr/bin/env python3
"""Capture No Mouse CSV logs from the ESP32's serial port.

Usage:
    pip install pyserial
    python tools/capture_log.py --port COM5 --out logs/rest.csv --seconds 20
    python tools/capture_log.py --port /dev/ttyUSB0 --out logs/slides_fwd.csv

Sends 'l' to turn logging on, records until --seconds elapse (or Ctrl+C),
then sends 'l' again to turn it off.
"""
import argparse
import os
import sys
import time

import serial


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", required=True)
    ap.add_argument("--baud", type=int, default=921600)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seconds", type=float, default=0, help="0 = until Ctrl+C")
    args = ap.parse_args()

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    ser = serial.Serial(args.port, args.baud, timeout=0.5)
    time.sleep(0.3)
    ser.reset_input_buffer()
    ser.write(b"l")

    rows = 0
    started = False
    t0 = time.time()
    try:
        with open(args.out, "w", newline="") as f:
            while True:
                if args.seconds and time.time() - t0 > args.seconds:
                    break
                line = ser.readline().decode("ascii", errors="ignore").strip()
                if not line:
                    continue
                if line.startswith("t_us,"):
                    started = True
                    f.write(line + "\n")
                    continue
                if not started or not line[0].isdigit():
                    print(line)  # status messages from the firmware
                    continue
                f.write(line + "\n")
                rows += 1
                if rows % 1000 == 0:
                    sys.stdout.write(f"\r{rows} rows")
                    sys.stdout.flush()
    except KeyboardInterrupt:
        pass
    finally:
        ser.write(b"l")
        ser.close()
    print(f"\nSaved {rows} rows to {args.out}")


if __name__ == "__main__":
    main()
