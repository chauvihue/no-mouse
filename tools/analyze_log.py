#!/usr/bin/env python3
"""Analyse a No Mouse CSV log.

Usage:
    pip install pandas matplotlib numpy
    python tools/analyze_log.py logs/rest.csv              # noise / stillness check
    python tools/analyze_log.py logs/slides_side.csv       # per-stroke summary + plot

Prints:
  * rest statistics (accel |a| noise, gyro noise) over samples flagged still
  * how much of the log was flagged still
  * one row per movement segment (between rests): duration, integrated yaw
    (deg), integrated pitch (deg), single-integrated forward/left velocity peak,
    and the cursor distance the firmware produced.
Compare "yaw_deg" against the ruler distance you slid: if sideways slides give
a consistent yaw per cm, Hybrid mode's gyro x-axis will feel like translation.
"""
import sys

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


def segments(still):
    """Yield (start, end) index pairs of contiguous non-still runs."""
    moving = ~still.astype(bool)
    idx = np.flatnonzero(np.diff(np.r_[0, moving.astype(int), 0]))
    return list(zip(idx[::2], idx[1::2]))


def main(path):
    df = pd.read_csv(path)
    t = (df.t_us - df.t_us.iloc[0]) / 1e6
    dt = np.r_[np.diff(t), np.median(np.diff(t))]
    amag = np.sqrt(df.ax_g**2 + df.ay_g**2 + df.az_g**2)

    print(f"{path}: {len(df)} samples, {t.iloc[-1]:.1f} s, ~{1/np.median(np.diff(t)):.0f} Hz logged")
    st = df.still == 1
    print(f"flagged still: {st.mean()*100:.0f}% of samples")
    if st.any():
        print("rest noise (still samples):")
        print(f"  |a| std  = {amag[st].std()*1000:.2f} mg      mean |a| = {amag[st].mean():.4f} g")
        for ax in ("gx_dps", "gy_dps", "gz_dps"):
            print(f"  {ax} std = {df[ax][st].std():.3f} dps   mean = {df[ax][st].mean():+.3f} dps")
        print(f"  temp range = {df.temp_c.min():.1f}..{df.temp_c.max():.1f} C")

    segs = [(a, b) for a, b in segments(df.still.values) if (t.iloc[b - 1] - t.iloc[a]) > 0.1]
    if segs:
        print("\nmovement segments:")
        print(f"{'#':>3} {'start_s':>8} {'dur_s':>6} {'yaw_deg':>8} {'pitch_deg':>9} "
              f"{'vfwd_pk':>8} {'vleft_pk':>8} {'cursor_dx':>9} {'cursor_dy':>9}")
        for i, (a, b) in enumerate(segs):
            sl = slice(a, b)
            yaw = np.sum(df.yaw_dps.values[sl] * dt[sl])
            pitch = np.sum(df.pitch_dps.values[sl] * dt[sl])
            vf = np.cumsum(df.a_fwd.values[sl] * dt[sl])
            vl = np.cumsum(df.a_left.values[sl] * dt[sl])
            cx = np.sum(df.rate_x.values[sl] * dt[sl])
            cy = np.sum(df.rate_y.values[sl] * dt[sl])
            print(f"{i:>3} {t.iloc[a]:>8.2f} {t.iloc[b-1]-t.iloc[a]:>6.2f} {yaw:>8.1f} {pitch:>9.1f} "
                  f"{vf[np.argmax(abs(vf))]:>8.2f} {vl[np.argmax(abs(vl))]:>8.2f} {cx:>9.0f} {cy:>9.0f}")

    fig, axs = plt.subplots(4, 1, sharex=True, figsize=(12, 9))
    axs[0].plot(t, df.a_fwd, label="a_fwd")
    axs[0].plot(t, df.a_left, label="a_left")
    axs[0].set_ylabel("lin accel m/s²")
    axs[1].plot(t, df.yaw_dps, label="yaw")
    axs[1].plot(t, df.pitch_dps, label="pitch down")
    axs[1].set_ylabel("dps")
    axs[2].plot(t, df.vy, label="stroke v fwd")
    axs[2].plot(t, df.vx, label="stroke v right")
    axs[2].step(t, df.stroke_state * 0.1, label="state×0.1", alpha=0.6)
    axs[2].set_ylabel("m/s")
    axs[3].plot(t, df.rate_x, label="cursor x")
    axs[3].plot(t, df.rate_y, label="cursor y")
    axs[3].set_ylabel("px/s")
    axs[3].set_xlabel("time (s)")
    for a in axs:
        a.fill_between(t, *a.get_ylim(), where=st, color="grey", alpha=0.12, step="mid")
        a.legend(loc="upper right")
        a.grid(alpha=0.3)
    fig.suptitle(f"{path}  (grey = flagged still)")
    plt.tight_layout()
    plt.show()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
