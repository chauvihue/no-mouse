# Recordings

Raw 1 kHz recordings of the wrist IMU mouse (ESP32 + MPU-6050, ±8 g, ±1000 dps, sensor upside down on top of the wrist; the hand slides on the desk to move the cursor, tapping the index finger = LEFT click, the pinky = RIGHT click). Raw files are never edited; labels for old files live in `.labels.csv` sidecars.

## Files

Times are local (US Eastern). Duration is from the first to the last sample.

| File | Script (version) | Take | Recorded | Duration | What was done | Sensor / mounting | Used for |
|---|---|---|---|---|---|---|---|
| `panning_take01_2026-11-27_13-52-33.csv` | panning (v1) | 01 | 2026-11-27 13:52:33 | 105.4 s | Slide right/left 10 cm between two marks, 6 moves at each of 4 speeds (quick 0.3 s, normal 0.6 s, slow 1.5 s, very slow 3.5 s) with 1.5 s holds, 8 s wrist rocking, no clicks | Hand dragged the sensor on paper, which added vibration | `bench:pan` (train take), `train:clicks` (all negatives), `replay:clicks` |
| `panning_take02_2026-11-27_13-55-28.csv` | panning (v1) | 02 | 2026-11-27 13:55:28 | 105.4 s | Same as take 01 | Same: sensor dragged on paper, vibration | `bench:pan` (test take), `train:clicks`, `replay:clicks` |
| `clicks_take01_2026-11-27_13-58-32.csv` | clicks (v1) | 01 | 2026-11-27 13:58:32 | 122.0 s | Hand resting on the paper: 10 index taps (left), 10 pinky taps (right), then 20 shuffled mixed taps, 1 s per tap, 1.5 s pause | On paper | `train:clicks`, `analyze:clicks`, `replay:clicks` |
| `clicks_take02_2026-11-27_14-05-43.csv` | clicks (v1) | 02 | 2026-11-27 14:05:43 | 122.0 s | Same as take 01 | On paper | `train:clicks`, `analyze:clicks`, `replay:clicks` |
| `clicks2_take01_2026-11-27_18-53-10.csv` | clicks2 (v2) | 01 | 2026-11-27 18:53:10 | 227.9 s | 20 firm and 20 soft taps (index/pinky shuffled), then 6 each of non-click motions: lift hand, slide 10 cm, rotate wrist, palm tap, thumb tap, middle/ring tap; 8 s rest | On paper | `train:clicks`, `replay:clicks` |
| `clicks2_take02_2026-11-28_12-18-03.csv` | clicks2 (v2) | 02 | 2026-11-28 12:18:03 | 227.9 s | Same script on a new day | Index taps about 40% harder than Nov 27, pinky finger position shifted. Renamed from `clicks2_take01_...` (the take counter had reset); its `# guide:` header line still says take 01 | `train:clicks`, `replay:clicks` |
| `imu_session_2026-11-25T18-20-44-305Z.csv` | free (no script) | n/a | 2026-11-25 13:19:30 (saved 13:20:44) | 73.7 s | Phases known from `bench-real.ts`: right/left 1.0-12.5 s, forward/back 16.3-27.6 s, flicks 41.5-47.5 s (5 cm), nonstop left/right 50.5-54.0 s, between 10 cm marks | Early setup (no accel calibration line in header) | `bench:real` |
| `imu_session_2026-11-25T19-48-25-866Z.csv` | free (no script) | n/a | 2026-11-25 14:43:32 (saved 14:48:25) | 293.3 s | Protocol with hand-confirmed sections S1-S8 (quick/normal/slow right-left, nonstop, tilts, repositioning, forward/back quick/slow) and double-tap markers, windows from `bench-moves.ts` | Early setup | `bench:moves` (hardcoded windows) |
| `imu_session_2026-11-27T18-27-45-562Z.csv` | free (no script) | n/a | 2026-11-27 13:26:26 (saved 13:27:45) | 78.8 s | Not documented (no phases known) | Not documented | Nothing yet |

Not found: `no-mouse/progress.md` does not exist, so mounting notes come from the recording sessions' own descriptions; the 11-27 free session has none.

## Columns

`t` is the board timestamp in seconds (absolute, not zero-based; the segment tables below use seconds from the first sample). `ax..az` in g, `gx..gz` in deg/s. Then what the pipeline made of it (`true_x_m, true_y_m` empty for live data, `lin_*` hand acceleration, `vel_*`, `pos_*`, `cursor_*_px`, `still`, `frozen`, `tap_detected`). Guided files add `guide_section`, `guide_step` (`still move pause tilt click neg`), `guide_move` (index of the move/click), `guide_dir` (+1 right, -1 left) and `guide_click` (L = index, R = pinky). Every row is labelled with the step active when the sample was processed.

Files recorded after the labelling change also have:

- `intent`: plain-English description of what the person should be doing in that row (`tap index firm`, `slide left 10 cm (quick)`, `stop and hold still (0.3 s)`, `relax and keep the hand still`). Free recordings: `free (no script)`.
- `expect`: what the mouse should do (`left click`, `right click`, `cursor moves left ~10 cm`, `cursor stops`, `no click`, `nothing`). Free recordings: `unknown`.
- A `#` header block at the top: `# script`, `# script_version`, `# take`, `# recorded` (local), `# board_rate_hz` (measured), `# sensor`, `# notes` (the Notes box in the Recorder), and one segment line per guided step: `# seg,<t_start_s>,<t_end_s>,<section>,<step>,<intent>,<expect>`. All loaders skip `#` lines.

Neither column contains commas, so plain `split(',')` works.

## Sidecar labels

Every file above has `<same name>.labels.csv` with the same segment table (`t_start_s,t_end_s,section,step,intent,expect`, seconds from the first sample), derived from the file's own `guide_*` changes (guided files; timings agree with the script) or from the phases in the bench scripts (`imu_session`). `node scripts/label-sidecars.ts` in `Simulation/` regenerates them. The trainers and benches skip `*.labels.csv`.

## File naming

Guided: `<script>_take<NN>_<YYYY-MM-DD>_<HH-MM-SS>.csv` (local start time; `_aborted` if stopped early). The take counter lives in the browser's localStorage per script and cannot see files on disk, so it can repeat after a reset or on another browser; the date and time in the name still keep file names unique. Free: `imu_session_<UTC time of saving>.csv`.
