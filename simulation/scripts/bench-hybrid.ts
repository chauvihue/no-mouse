// Measures the No Mouse hybrid method (motionModel 'hybrid', ../../algorithms/motion/hybrid.ts) on labelled
// recordings, and writes one CSV row per movement.
// Run:  npm run bench:hybrid                                  (both panning takes in ../data)
//       npm run bench:hybrid -- ../data/my_take.csv            (any recording with a .labels.csv sidecar or guide_* columns)
//       npm run bench:hybrid -- '{"hybGyroGainMin":30}'        (extra config merged over APP_PIPELINE_CONFIG)
//       npm run bench:hybrid -- --out ../logs/hybrid.csv       (CSV path; default ../logs/hybrid_<first file>.csv)
//
// For each "move" step (guided panning: slide right/left 10 cm at four speeds), the window is the move plus
// the pause after it, so the end of the movement is included. Per move:
//   swing_deg   forearm rotation the hybrid measured, + = turned right (∫ −yaw rate dt)
//   cursor_x_px cursor movement in laptop-screen px (what the firmware would send), + = right
//   cursor_y_px the same for up/down, + = down; for a sideways slide it should stay near 0
//   hand_x_cm   swing × forearm radius: the hybrid's estimate of how far the hand slid
//   correct     cursor_x went the instructed way
// Rest steps (still / rest / tilt) get one row each with the cursor travel during them (should be ~0).
// The cursor isn't clamped to a screen here, so edges don't hide movement.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_PIPELINE_CONFIG } from '../../algorithms/config.ts';
import type { PipelineConfig } from '../../algorithms/config.ts';
import { Pipeline } from '../../algorithms/pipeline.ts';
import type { ImuSample } from '../../algorithms/pipeline.ts';

declare const process: { argv: string[]; exitCode?: number };

const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
const DEFAULT_FILES = ['panning_take01_2026-11-27_13-52-33.csv', 'panning_take02_2026-11-27_13-55-28.csv'];
const BIG = 1e7; // virtual screen size: no clamping at edges

interface Seg { t0: number; t1: number; section: string; step: string; intent: string; expect: string }
interface Row {
  file: string; kind: 'move' | 'rest'; section: string; step: string; intent: string; dir: number;
  t0: number; t1: number; swingDeg: number; cx: number; cy: number; handCm: number; correct: string;
}

function loadSamples(path: string): { samples: ImuSample[]; rateHz: number } {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const hdr = lines.find(l => l.startsWith('t,'))!.split(',').map(h => h.trim());
  const ix = (n: string) => { const i = hdr.indexOf(n); if (i < 0) throw new Error(`${path}: no column ${n}`); return i; };
  const C = [ix('t'), ix('ax'), ix('ay'), ix('az'), ix('gx'), ix('gy'), ix('gz')];
  const samples: ImuSample[] = [];
  for (const l of lines) {
    if (!l || l.startsWith('#') || l.startsWith('t,')) continue;
    const c = l.split(',');
    samples.push({ t: +c[C[0]], ax: +c[C[1]], ay: +c[C[2]], az: +c[C[3]], gx: +c[C[4]], gy: +c[C[5]], gz: +c[C[6]] });
  }
  const dur = samples[samples.length - 1].t - samples[0].t;
  return { samples, rateHz: Math.round((samples.length - 1) / dur) };
}

/** Segments from the .labels.csv sidecar (t in s from the first sample). */
function loadSegments(path: string): Seg[] {
  const side = path.replace(/\.csv$/, '.labels.csv');
  if (!existsSync(side)) throw new Error(`${path}: no ${basename(side)} (run scripts/label-sidecars.ts, or record with the Guided recorder)`);
  return readFileSync(side, 'utf8').trim().split(/\r?\n/).slice(1).map(l => {
    const [a, b, section, step, intent, expect] = l.split(',');
    return { t0: +a, t1: +b, section, step, intent, expect };
  });
}

function measure(path: string, cfg: PipelineConfig): Row[] {
  const { samples, rateHz } = loadSamples(path);
  const segs = loadSegments(path);
  const c: PipelineConfig = { ...cfg, sampleRateHz: rateHz, screenW: BIG, screenH: BIG, enableTaps: false };
  const pipe = new Pipeline(c);
  pipe.reset(BIG / 2, BIG / 2);
  const n = samples.length, t0 = samples[0].t;
  const cx = new Float64Array(n), cy = new Float64Array(n), px = new Float64Array(n), swing = new Float64Array(n);
  let sw = 0, tPrev = t0;
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const o = pipe.step(s);
    const dt = Math.min(0.1, Math.max(0, s.t - tPrev)); tPrev = s.t;
    if (o.phase === 'running') sw += -pipe.hybrid.yawDps * dt;
    cx[i] = o.cursor[0]; cy[i] = o.cursor[1]; px[i] = o.pos[0]; swing[i] = sw;
  }
  const at = (t: number) => Math.min(n - 1, Math.max(0, Math.round(t * rateHz))); // sample index at t s from start
  const name = basename(path);
  const rows: Row[] = [];
  for (let k = 0; k < segs.length; k++) {
    const g = segs[k];
    const isMove = /^move\b/.test(g.step);
    const isRest = ['still', 'tilt'].includes(g.step) || g.section === 'tilt';
    if (!isMove && !isRest) continue;
    let tEnd = g.t1;
    if (isMove && segs[k + 1]?.step === 'pause') tEnd = segs[k + 1].t1; // include the stop
    const i0 = at(g.t0), i1 = at(tEnd);
    if (i0 < Math.round(c.calibrationMs * rateHz / 1000)) continue; // still calibrating
    const dir = /\bright\b/.test(g.intent) ? 1 : /\bleft\b/.test(g.intent) ? -1 : 0;
    const dxPx = (cx[i1] - cx[i0]) / c.hybPxScale, dyPx = (cy[i1] - cy[i0]) / c.hybPxScale;
    rows.push({
      file: name, kind: isMove ? 'move' : 'rest', section: g.section, step: g.step, intent: g.intent, dir,
      t0: g.t0, t1: tEnd, swingDeg: swing[i1] - swing[i0], cx: dxPx, cy: dyPx, handCm: (px[i1] - px[i0]) * 100,
      correct: dir === 0 ? '' : Math.sign(dxPx) === dir ? 'yes' : 'no',
    });
  }
  return rows;
}

// ── arguments ──
const args = process.argv.slice(2);
let out = '';
const files: string[] = [];
let extra: Partial<PipelineConfig> = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--out') out = args[++i];
  else if (a.startsWith('{')) extra = JSON.parse(a);
  else files.push(existsSync(a) ? resolve(a) : resolve(DATA_DIR, a));
}
if (!files.length) files.push(...DEFAULT_FILES.map(f => resolve(DATA_DIR, f)));
const cfg: PipelineConfig = { ...APP_PIPELINE_CONFIG, ...extra, motionModel: extra.motionModel ?? 'hybrid' };

const all: Row[] = [];
for (const f of files) all.push(...measure(f, cfg));

// ── CSV ──
if (!out) out = resolve(DATA_DIR, '../logs', `hybrid_${basename(files[0]).replace(/\.csv$/, '')}.csv`);
mkdirSync(dirname(out), { recursive: true });
const q = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const head = 'file,kind,section,step,intent,dir,t_start_s,t_end_s,swing_deg,cursor_x_px,cursor_y_px,hand_x_cm,correct';
writeFileSync(out, [head, ...all.map(r => [r.file, r.kind, r.section, r.step, q(r.intent), r.dir, r.t0.toFixed(3), r.t1.toFixed(3),
  r.swingDeg.toFixed(2), r.cx.toFixed(1), r.cy.toFixed(1), r.handCm.toFixed(2), r.correct].join(','))].join('\n') + '\n');

// ── summary ──
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map(x => (x - m) ** 2))); };
const f1 = (x: number) => (x >= 0 ? ' ' : '') + x.toFixed(1);
console.log(`No Mouse hybrid on ${files.length} file(s); gains: swing ${cfg.hybGyroGainMin}–${cfg.hybGyroGainMax} px/°, deadband ${cfg.hybGyroDeadbandDps} °/s, forearm ${cfg.hybForearmRadiusM * 100} cm`);
console.log('Moves (signed so the instructed direction is +; px are laptop-screen px):');
console.log('  section     n  swing °        cursor x px        cursor y px   hand cm (est)  correct');
const sections = [...new Set(all.filter(r => r.kind === 'move').map(r => r.section))];
for (const s of sections) {
  const m = all.filter(r => r.kind === 'move' && r.section === s && r.dir !== 0);
  const sw = m.map(r => r.swingDeg * r.dir), x = m.map(r => r.cx * r.dir), y = m.map(r => r.cy), h = m.map(r => r.handCm * r.dir);
  const ok = m.filter(r => r.correct === 'yes').length;
  console.log(`  ${s.padEnd(10)} ${String(m.length).padStart(2)}  ${f1(mean(sw)).padStart(6)} ±${sd(sw).toFixed(1).padEnd(5)}  ${f1(mean(x)).padStart(7)} ±${sd(x).toFixed(0).padEnd(6)}  ${f1(mean(y)).padStart(7)} ±${sd(y).toFixed(0).padEnd(5)}  ${f1(mean(h)).padStart(6)} ±${sd(h).toFixed(1).padEnd(4)}  ${ok}/${m.length}`);
}
const rest = all.filter(r => r.kind === 'rest');
if (rest.length) {
  console.log('Rest / tilt steps (cursor should stay put):');
  for (const r of rest) console.log(`  ${r.file.slice(0, 14)} ${r.section.padEnd(10)} ${r.step.padEnd(6)} ${(r.t1 - r.t0).toFixed(1).padStart(5)} s  cursor moved ${Math.hypot(r.cx, r.cy).toFixed(0).padStart(5)} px  (swing ${r.swingDeg.toFixed(1)}°)`);
}
console.log(`Wrote ${all.length} rows to ${out}`);
