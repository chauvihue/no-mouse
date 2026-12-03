// Trains a click model (tap-or-not gate and index-or-pinky classifier) and writes it to
// algorithms/clicks/models/<name>.ts (the models the click tester can pick, see models/index.ts).
//
// Run:  npm run train:clicks                        "Tilt + typical tap": 9 gate features, relative side -> models/tilt-ref.ts
//       npm run train:clicks -- --name=tilt --side=absolute
//                                                   "Tilt check": 9 gate features, absolute side -> models/tilt.ts
//       npm run train:clicks -- file1.csv file2.csv ...   (explicit list instead of every clicks*/panning* recording in ../data)
//       --eval-only --model=<id> run a FIXED model from algorithms/clicks/models (e.g. tilt-ref, original, first)
//                                on the recordings (no training, no file written); prints the numbers and the clicks3 table
//       --dry                    print the numbers without writing a file
//       --name=<id>              model id = file name (default tilt-ref; "original" is frozen and refused)
//       --out=<file>             write there instead of models/<name>.ts
//       --side=relative|absolute side decision relative to the session's typical tap (default) or absolute
//       --side-features=a,b      side features (default lpk,lfshare);  --tap=a,b,...  gate features
// The "Original" model (models/original.ts) is the 27 Nov model and is not regenerated.
//
// Recordings (told apart by file name):
//   clicks_*.csv    guided "clicks v1": labelled taps (guide_click L/R); everything else is unlabelled.
//   clicks2_*.csv   guided "clicks v2": labelled firm and soft taps (section "soft...") plus labelled
//                   non-click motions (guide_step "neg": lift, slide, rotate, palm, thumb) and rests.
//   clicks3_*.csv   guided "clicks v3" (real-use clicks): taps after a motion stops (section settle-<motion>-<wait s>),
//                   while moving, soft/firm, light-pinky; negatives = guide_step "neg" (pan, move-stop). Gets a
//                   per-context detection table (motion x wait, while-moving, soft/firm, light-pinky).
//   panning_*.csv   hand sliding on the desk with no clicks: all of it is negative.
//
// Taps and their features come from the streaming detector in algorithms/clicks/detector.ts, the
// class the live click tester runs, so training and live use identical code. The detector is first run
// without a model, which returns every candidate peak. A candidate inside a click window (window start
// - 50 ms .. end + 500 ms) is the tap if it is the largest there (the others are "extra"); candidates
// in a negative window or in a panning take are negatives; the rest (pauses of v1 takes) are
// unlabelled, since a late tap can land there, and are only reported.
//
// Then: tap gate = logistic regression tap vs negative (TAP_FEATURES, incl. the tilt features), threshold at
// the TAP_QUANTILE of the training taps' scores; side = linear discriminant on (lpk, lfshare), with --side=relative
// taken relative to each recording's typical tap (the median over its firm taps, both fingers; the
// average of those medians is stored as the model's fallback typical tap `ref`), with --side=absolute as they are. Evaluation is leave-one-group-
// out: each clicks recording is a group, panning recordings are spread over the groups; the models are
// fitted on the other groups and the real gated detector is run on the held-out one.

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClickDetector } from '../../algorithms/clicks/engine.ts';
import type { AnyClickModel } from '../../algorithms/clicks/engine.ts';
import { clickModelById, CLICK_MODELS } from '../../algorithms/clicks/models/index.ts';
import { ClickDetector } from '../../algorithms/clicks/detector.ts';
import type { ClickEvent, ClickModel, ImuReading, Side } from '../../algorithms/clicks/detector.ts';

const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url));
const args = process.argv.slice(2);
const argVal = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const NAME = argVal('name') ?? 'tilt-ref';
if (!/^[a-z][a-z0-9-]*$/.test(NAME)) throw new Error(`bad --name "${NAME}"`);
if (NAME === 'original') throw new Error('the original model is frozen (algorithms/clicks/models/original.ts) and is not regenerated');
const MODEL_FILE = argVal('out') ?? fileURLToPath(new URL(`../../algorithms/clicks/models/${NAME}.ts`, import.meta.url));
const CONST_NAME = `${NAME.toUpperCase().replace(/-/g, '_')}_MODEL`;
const SIDE_MODE = argVal('side') ?? 'relative';
if (SIDE_MODE !== 'relative' && SIDE_MODE !== 'absolute') throw new Error('--side must be relative or absolute');
const RELATIVE = SIDE_MODE === 'relative';
const DRY = args.includes('--dry');
const EVAL_ONLY = args.includes('--eval-only');
const cliFiles = args.filter((a) => !a.startsWith('-'));

const tapArg = args.find((a) => a.startsWith('--tap='));
const TAP_FEATURES = tapArg ? tapArg.slice(6).split(',') : ['lratio', 'lhw', 'lpost150', 'prelf1s', 'lpre1s', 'lpk', 'gAngPre', 'gAngPost', 'prelf'];
const sideArg = args.find((a) => a.startsWith('--side-features='));
const skipArg = args.find((a) => a.startsWith('--skip-neg='));
const SKIP_NEG = new Set(skipArg ? skipArg.slice(11).split(',') : []);   // v2 non-click sections left out of training
const SIDE_FEATURES = sideArg ? sideArg.slice(16).split(',') : ['lpk', 'lfshare'];
const qArg = args.find((a) => a.startsWith('--q='));
const TAP_QUANTILE = qArg ? Number(qArg.slice(4)) : 0.06;   // share of the training taps the gate may refuse
const NEG_WEIGHT_CAP = 10;   // positive-class weight in the logistic fit is min(this, #neg / #pos)

// ---------- recordings ----------
type Kind = 'clicks' | 'clicks2' | 'clicks3' | 'panning';
interface Win { t0: number; t1: number; label: Side | ''; section: string; ord: number }
interface Rec { name: string; kind: Kind; fs: number; samples: ImuReading[]; clicks: Win[]; negs: Win[]; minutes: number }

function kindOf(path: string): Kind {
  const b = basename(path);
  return b.startsWith('panning') ? 'panning' : b.startsWith('clicks3') ? 'clicks3' : b.startsWith('clicks2') ? 'clicks2' : 'clicks';
}

function defaultFiles(): string[] {
  if (!existsSync(DATA_DIR)) return [];
  return readdirSync(DATA_DIR)
    .filter((f) => /^(clicks[23]?|panning)_take.*\.csv$/.test(f) && !f.includes('_aborted') && !f.endsWith('.labels.csv'))
    .sort()
    .map((f) => DATA_DIR + f);
}

function loadRec(path: string): Rec {
  const kind = kindOf(path);
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const hdrAt = lines.findIndex((l) => l.length > 0 && !l.startsWith('#'));
  const header = lines[hdrAt].split(',');
  const col = (name: string): number => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`column "${name}" missing in ${path}`);
    return i;
  };
  const cT = col('t'), cAx = col('ax'), cAy = col('ay'), cAz = col('az');
  const cGx = col('gx'), cGy = col('gy'), cGz = col('gz');
  const cSec = col('guide_section'), cStep = col('guide_step');
  const cMove = col('guide_move'), cClick = col('guide_click');

  const rows = lines.slice(hdrAt + 1).filter((l) => l.length > 0 && !l.startsWith('#'));
  const N = rows.length;
  const samples: ImuReading[] = new Array(N);
  const STEP: string[] = new Array(N), SEC: string[] = new Array(N);
  const MOVE: string[] = new Array(N), CLK: string[] = new Array(N);
  for (let i = 0; i < N; i++) {
    const f = rows[i].split(',');
    samples[i] = {
      t: Number(f[cT]), ax: Number(f[cAx]), ay: Number(f[cAy]), az: Number(f[cAz]),
      gx: Number(f[cGx]), gy: Number(f[cGy]), gz: Number(f[cGz]),
    };
    STEP[i] = f[cStep]; SEC[i] = f[cSec]; MOVE[i] = f[cMove]; CLK[i] = f[cClick];
  }
  const dts: number[] = [];
  for (let i = 1; i < Math.min(N, 20000); i++) dts.push(samples[i].t - samples[i - 1].t);
  dts.sort((a, b) => a - b);
  const fs = 1 / dts[Math.floor(dts.length / 2)];

  // a window = a run of rows of the wanted step with the same section and move index
  const runs = (wanted: (i: number) => boolean, label: (i: number) => string, tail: number): Win[] => {
    const out: Win[] = [];
    let open: { i0: number; i1: number } | null = null;
    const close = (): void => {
      if (!open) return;
      out.push({
        t0: samples[open.i0].t - 0.05, t1: samples[open.i1 - 1].t + tail,
        label: label(open.i0) as Side | '', section: SEC[open.i0], ord: -1,
      });
      open = null;
    };
    for (let i = 0; i < N; i++) {
      if (!wanted(i)) { close(); continue; }
      const same = open && MOVE[i] === MOVE[i - 1] && SEC[i] === SEC[i - 1] && wanted(i - 1);
      if (same) open!.i1 = i + 1; else { close(); open = { i0: i, i1: i + 1 }; }
    }
    close();
    return out;
  };
  const clicks = kind === 'panning' ? [] : runs((i) => STEP[i] === 'click', (i) => CLK[i], 0.5);
  for (const w of clicks) if (w.label !== 'L' && w.label !== 'R') throw new Error(`click window at ${w.t0} in ${path} has no L/R label`);
  const negs = kind === 'clicks2' || kind === 'clicks3'
    ? runs((i) => STEP[i] === 'neg' || (kind === 'clicks2' && STEP[i] === 'still' && SEC[i] === 'rest'), () => '', 1.0)
    : [];
  [...clicks, ...negs].sort((a, b) => a.t0 - b.t0).forEach((w, k) => { w.ord = k; });   // window order, for the even/odd split
  return { name: basename(path).replace(/\.csv$/, ''), kind, fs, samples, clicks, negs, minutes: N / fs / 60 };
}

// soft = soft taps of v2/v3 and the light pinky taps of v3 (kept out of the typical-tap median)
const isSoftSection = (sec: string): boolean => sec.startsWith('soft') || sec === 'light-pinky';

// ---------- candidates ----------
type Cls = 'tap' | 'extra' | 'neg' | 'unl';
interface Cand { rec: number; ev: ClickEvent; cls: Cls; label: Side | ''; soft: boolean; section: string; ord: number }

function candidatesOf(rec: Rec, recIdx: number): Cand[] {
  const det = new ClickDetector({ sampleRateHz: rec.fs, model: null });
  const evs: ClickEvent[] = [];
  for (const s of rec.samples) { const e = det.step(s); if (e) evs.push(e); }
  const out: Cand[] = evs.map((ev) => ({ rec: recIdx, ev, cls: rec.kind === 'panning' ? 'neg' : 'unl', label: '', soft: false, section: '', ord: -1 }));
  for (const w of rec.negs) for (const c of out) if (c.ev.t >= w.t0 && c.ev.t <= w.t1) { c.cls = 'neg'; c.section = w.section; c.ord = w.ord; }
  for (const w of rec.clicks) {
    const inWin = out.filter((c) => c.ev.t >= w.t0 && c.ev.t <= w.t1);
    let best: Cand | null = null;
    for (const c of inWin) { c.cls = 'extra'; if (!best || c.ev.peakG > best.ev.peakG) best = c; }
    if (best) { best.cls = 'tap'; best.label = w.label; best.soft = isSoftSection(w.section); best.section = w.section; best.ord = w.ord; }
  }
  return out;
}

// ---------- fitting ----------
const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
const sd = (v: number[]): number => {
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, v.length - 1));
};
const quantile = (v: number[], q: number): number => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.floor(q * s.length)))];
};

function fitTap(taps: Cand[], negs: Cand[]): ClickModel['tap'] {
  const feats = TAP_FEATURES;
  const rows = [...taps, ...negs];
  const y = rows.map((c) => (c.cls === 'tap' ? 1 : 0));
  const wpos = Math.min(NEG_WEIGHT_CAP, negs.length / Math.max(1, taps.length));
  const sw = y.map((v) => (v ? wpos : 1));
  const mu = feats.map((f) => mean(rows.map((r) => r.ev.features[f])));
  const sg = feats.map((f) => sd(rows.map((r) => r.ev.features[f])) || 1);
  const Z = rows.map((r) => feats.map((f, q) => (r.ev.features[f] - mu[q]) / sg[q]));
  const k = feats.length;
  const w = new Array<number>(k).fill(0);
  let b = 0;
  const sws = sw.reduce((s, x) => s + x, 0);
  const lr = 0.3, lam = 0.05;
  for (let it = 0; it < 2500; it++) {
    const gw = new Array<number>(k).fill(0);
    let gb = 0;
    for (let s = 0; s < Z.length; s++) {
      let a = b;
      for (let q = 0; q < k; q++) a += w[q] * Z[s][q];
      const e = (1 / (1 + Math.exp(-a)) - y[s]) * sw[s];
      for (let q = 0; q < k; q++) gw[q] += e * Z[s][q];
      gb += e;
    }
    for (let q = 0; q < k; q++) w[q] -= lr * (gw[q] / sws + lam * w[q]);
    b -= (lr * gb) / sws;
  }
  const scoreOf = (c: Cand): number => b + feats.reduce((a, f, q) => a + w[q] * ((c.ev.features[f] - mu[q]) / sg[q]), 0);
  const threshold = quantile(taps.map(scoreOf), TAP_QUANTILE);
  return { features: feats, mean: mu, std: sg, weights: w, bias: b, threshold };
}

const median = (v: number[]): number => {
  const s = [...v].sort((x, y) => x - y);
  return s.length % 2 ? s[s.length >> 1] : 0.5 * (s[s.length / 2 - 1] + s[s.length / 2]);
};

function fitSide(taps: Cand[]): ClickModel['side'] {
  const feats = SIDE_FEATURES, k = feats.length;
  // typical tap of each recording: median over its firm taps (soft ones left out: Teach hears normal taps, so
  // this matches it), both fingers; the stored fallback is the average of these
  const recIds = [...new Set(taps.map((c) => c.rec))];
  const med = new Map<number, number[]>();
  for (const r of recIds) med.set(r, feats.map((f) => (RELATIVE ? median(taps.filter((c) => c.rec === r && !c.soft).map((c) => c.ev.features[f])) : 0)));
  const ref = feats.map((_, q) => mean(recIds.map((r) => med.get(r)![q])));
  const x = (c: Cand, f: string, q: number): number => c.ev.features[f] - med.get(c.rec)![q];
  const L = taps.filter((c) => c.label === 'L'), R = taps.filter((c) => c.label === 'R');
  const muL = feats.map((f, q) => mean(L.map((c) => x(c, f, q))));
  const muR = feats.map((f, q) => mean(R.map((c) => x(c, f, q))));
  const cov = new Array<number>(k * k).fill(0);
  for (const [grp, mu] of [[L, muL], [R, muR]] as const) {
    for (const c of grp) {
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
        cov[a * k + b] += (x(c, feats[a], a) - mu[a]) * (x(c, feats[b], b) - mu[b]);
      }
    }
  }
  const dof = Math.max(1, L.length + R.length - 2);
  for (let q = 0; q < cov.length; q++) cov[q] /= dof;
  return RELATIVE ? { features: feats, muL, muR, cov, ref } : { features: feats, muL, muR, cov };
}

function fitModel(cands: Cand[], trainedOn: string[]): ClickModel {
  const taps = cands.filter((c) => c.cls === 'tap');
  const negs = cands.filter((c) => c.cls === 'neg' && !SKIP_NEG.has(c.section));
  return { tap: fitTap(taps, negs), side: fitSide(taps), trainedOn };
}

// ---------- evaluation with the real gated detector ----------
/** Scales the 20 Hz+ part of every channel by `k` (zero-phase high-pass), to imitate a softer tap. */
function scaleTapBand(samples: ImuReading[], fs: number, k: number): ImuReading[] {
  if (k === 1) return samples;
  const w0 = (2 * Math.PI * 20) / fs, cw = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2), a0 = 1 + al;
  const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, a1 = (-2 * cw) / a0, a2 = (1 - al) / a0;
  const hpass = (x: Float64Array): Float64Array => {
    const run = (src: Float64Array, rev: boolean): Float64Array => {
      const out = new Float64Array(src.length);
      let x1 = src[rev ? src.length - 1 : 0], x2 = x1, y1 = 0, y2 = 0;
      for (let q = 0; q < src.length; q++) {
        const i = rev ? src.length - 1 - q : q;
        const y = b0 * src[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
        out[i] = y; x2 = x1; x1 = src[i]; y2 = y1; y1 = y;
      }
      return out;
    };
    return run(run(x, false), true);
  };
  const keys = ['ax', 'ay', 'az', 'gx', 'gy', 'gz'] as const;
  const out: ImuReading[] = samples.map((s) => ({ ...s }));
  for (const key of keys) {
    const x = Float64Array.from(samples, (s) => s[key]);
    const h = hpass(x);
    for (let i = 0; i < out.length; i++) out[i][key] = x[i] - (1 - k) * h[i];
  }
  return out;
}

interface Tally {
  windows: number; detected: number; sideOk: number; sideOkL: number; detL: number; sideOkR: number; detR: number;
  softWindows: number; softDetected: number; softSideOk: number;
  extras: number; pauseEvents: number; pauseMin: number; negEvents: number; negWindows: number;
  panEvents: number; panMin: number;
  negBy: Record<string, { w: number; ev: number }>;
}
const newTally = (): Tally => ({
  windows: 0, detected: 0, sideOk: 0, sideOkL: 0, detL: 0, sideOkR: 0, detR: 0,
  softWindows: 0, softDetected: 0, softSideOk: 0,
  extras: 0, pauseEvents: 0, pauseMin: 0, negEvents: 0, negWindows: 0, panEvents: 0, panMin: 0, negBy: {},
});

function evaluate(model: AnyClickModel, recs: Rec[], sens: number, softScale: number, into: Tally, parity = -1, ctx?: CtxMap): void {
  const mine = (w: Win): boolean => parity < 0 || w.ord % 2 === parity;
  for (const rec of recs) {
    const samples = rec.kind === 'panning' ? rec.samples : scaleTapBand(rec.samples, rec.fs, softScale);
    const det = createClickDetector({ sampleRateHz: rec.fs, model, sensitivity: sens });
    const evs: ClickEvent[] = [];
    for (const s of samples) { const e = det.step(s); if (e) evs.push(e); }
    if (rec.kind === 'panning') { into.panEvents += evs.length; into.panMin += rec.minutes; continue; }
    const used = new Set<ClickEvent>();
    for (const w of rec.clicks) {
      if (!mine(w)) continue;
      const inWin = evs.filter((e) => e.t >= w.t0 && e.t <= w.t1);
      inWin.forEach((e) => used.add(e));
      const best = inWin.reduce<ClickEvent | null>((b, e) => (!b || e.peakG > b.peakG ? e : b), null);
      const soft = isSoftSection(w.section);
      into.windows++;
      if (soft) into.softWindows++;
      if (best) {
        into.detected++;
        if (soft) into.softDetected++;
        const ok = best.side === w.label;
        if (ok) { into.sideOk++; if (soft) into.softSideOk++; }
        if (w.label === 'L') { into.detL++; if (ok) into.sideOkL++; } else { into.detR++; if (ok) into.sideOkR++; }
        into.extras += inWin.length - 1;
      }
      if (ctx && rec.kind === 'clicks3') addCtx(ctx, w, best);
    }
    for (const w of rec.negs) {
      if (!mine(w)) continue;
      into.negWindows++;
      if (ctx && rec.kind === 'clicks3') for (const e of evs) if (e.t >= w.t0 && e.t <= w.t1) addNegCtx(ctx, w.section);
      if (ctx && rec.kind === 'clicks3') addNegWin(ctx, w.section);
      const nb = (into.negBy[w.section] ??= { w: 0, ev: 0 });
      nb.w++;
      for (const e of evs) if (e.t >= w.t0 && e.t <= w.t1) { into.negEvents++; nb.ev++; used.add(e); }
    }
    if (parity < 0) { into.pauseEvents += evs.filter((e) => !used.has(e)).length; into.pauseMin += rec.minutes; }
  }
}

const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(1)}%` : '-').padStart(6);
const per = (a: number, b: number): string => (b ? (a / b).toFixed(1) : '-').padStart(5);

// ---------- per-context table (clicks3) ----------
interface Cell { n: number; det: number; ok: number; extra: number }
interface CtxMap { cells: Map<string, Cell>; negW: Map<string, number>; negE: Map<string, number> }
const newCtx = (): CtxMap => ({ cells: new Map(), negW: new Map(), negE: new Map() });
/** Row and column of a clicks3 window: settle-<motion>-<wait> -> (motion, wait s); other sections are rows with no column. */
function ctxKey(section: string): [string, string] {
  const m = /^settle-(.+)-([0-9.]+)$/.exec(section);
  return m ? [m[1], m[2]] : [section, '-'];
}
function addCtx(ctx: CtxMap, w: Win, best: ClickEvent | null): void {
  const [row, col] = ctxKey(w.section);
  const k = `${row}|${col}`;
  const c = ctx.cells.get(k) ?? { n: 0, det: 0, ok: 0, extra: 0 };
  c.n++;
  if (best) { c.det++; if (best.side === w.label) c.ok++; }
  ctx.cells.set(k, c);
}
const addNegWin = (ctx: CtxMap, sec: string): void => { ctx.negW.set(sec, (ctx.negW.get(sec) ?? 0) + 1); };
const addNegCtx = (ctx: CtxMap, sec: string): void => { ctx.negE.set(sec, (ctx.negE.get(sec) ?? 0) + 1); };

function printCtx(title: string, ctx: CtxMap): void {
  if (ctx.cells.size === 0) return;
  const rows = [...new Set([...ctx.cells.keys()].map((k) => k.split('|')[0]))];
  const cell = (row: string, col: string): string => {
    const c = ctx.cells.get(`${row}|${col}`);
    return (c ? `${c.det}/${c.n} (${c.det ? `${Math.round((100 * c.ok) / c.det)}%` : '-'})` : '').padEnd(14);
  };
  console.log(`  ${title}: detected/taps (finger right % of detected)`);
  const settle = rows.filter((r) => ctx.cells.has(`${r}|0.3`) || ctx.cells.has(`${r}|1`) || ctx.cells.has(`${r}|3`));
  if (settle.length) {
    console.log(`    ${'after motion'.padEnd(14)} ${'0.3 s'.padEnd(14)} ${'1 s'.padEnd(14)} ${'3 s'.padEnd(14)}`);
    for (const r of settle) console.log(`    ${r.padEnd(14)} ${cell(r, '0.3')} ${cell(r, '1')} ${cell(r, '3')}`);
    const tot = ['0.3', '1', '3'].map((x) => {
      let n = 0, d = 0;
      for (const r of settle) { const c = ctx.cells.get(`${r}|${x}`); if (c) { n += c.n; d += c.det; } }
      return `${d}/${n} (${n ? Math.round((100 * d) / n) : '-'}%)`.padEnd(14);
    });
    console.log(`    ${'all motions'.padEnd(14)} ${tot.join(' ')}`);
  }
  for (const r of rows.filter((x) => !settle.includes(x))) console.log(`    ${r.padEnd(14)} ${cell(r, '-')}`);
  const nb = [...ctx.negW.keys()].map((k) => `${k} ${ctx.negE.get(k) ?? 0} events in ${ctx.negW.get(k)} windows`);
  if (nb.length) console.log(`    no-tap: ${nb.join(', ')}`);
}

function report(label: string, t: Tally): void {
  const parts = [
    `detected ${t.detected}/${t.windows} (${pct(t.detected, t.windows).trim()})`,
    `side ${pct(t.sideOk, t.detected).trim()} (L ${pct(t.sideOkL, t.detL).trim()}, R ${pct(t.sideOkR, t.detR).trim()})`,
  ];
  if (t.softWindows) parts.push(`soft: det ${pct(t.softDetected, t.softWindows).trim()} side ${pct(t.softSideOk, t.softDetected).trim()}`);
  parts.push(`extra in windows ${t.extras}`);
  parts.push(`pause/rest events ${per(t.pauseEvents, t.pauseMin).trim()}/min`);
  if (t.negWindows) parts.push(`${t.negEvents} events in ${t.negWindows} non-click windows`);
  if (t.negWindows) parts.push(`by motion: ${Object.entries(t.negBy).map(([k, v]) => `${k} ${v.ev}/${v.w}`).join(' ')}`);
  parts.push(`panning ${per(t.panEvents, t.panMin).trim()}/min (${t.panEvents} in ${t.panMin.toFixed(1)} min)`);
  console.log(`  ${label.padEnd(26)} ${parts.join(' | ')}`);
}

// ---------- run ----------
const FILES = cliFiles.length > 0 ? cliFiles : defaultFiles();
if (FILES.length === 0) throw new Error(`no recordings found in ${DATA_DIR}`);
const recs = FILES.map(loadRec);
const cands = recs.map((r, i) => candidatesOf(r, i));

console.log('Recordings');
recs.forEach((rec, i) => {
  const c = cands[i];
  const nT = c.filter((x) => x.cls === 'tap').length;
  const soft = c.filter((x) => x.cls === 'tap' && x.soft).length;
  console.log(`  ${rec.name.padEnd(40)} ${rec.kind.padEnd(7)} ${rec.minutes.toFixed(1)} min  windows ${rec.clicks.length} (taps found ${nT}, soft ${soft}), non-click windows ${rec.negs.length}, candidates ${c.length} (neg ${c.filter((x) => x.cls === 'neg').length}, unlabelled ${c.filter((x) => x.cls === 'unl').length}, extra ${c.filter((x) => x.cls === 'extra').length})`);
});
if (EVAL_ONLY) {
  const id = argVal('model');
  if (!id) throw new Error('--eval-only needs --model=<id> (' + CLICK_MODELS.map((m) => m.id).join(', ') + ')');
  const info = clickModelById(id);
  if (info.id !== id) throw new Error(`unknown model "${id}" (${CLICK_MODELS.map((m) => m.id).join(', ')})`);
  console.log('');
  console.log(`Fixed model "${info.id}" (no training), sensitivity 1`);
  const all = newTally(), ctx = newCtx();
  for (const rec of recs) {
    const t = newTally(), c = newCtx();
    evaluate(info.model, [rec], 1, 1, t, -1, c);
    evaluate(info.model, [rec], 1, 1, all, -1, ctx);
    report(rec.name.slice(0, 26), t);
    if (rec.kind === 'clicks3') printCtx(`${rec.name}`, c);
  }
  report('all files', all);
  printCtx('clicks3 files together', ctx);
  process.exit(0);
}

// Groups for leave-one-group-out: every clicks recording is a group; a clicks v2 recording is split into
// two groups by the order of its windows (even / odd), because one session is all there is. The even/odd
// split shares the session (same hand position and mood), so it is more optimistic than a new take.
interface Group { recs: number[]; parity: number }
const groups: Group[] = [];
recs.forEach((r, i) => {
  if (r.kind === 'clicks2' || r.kind === 'clicks3') { groups.push({ recs: [i], parity: 0 }, { recs: [i], parity: 1 }); }
  else if (r.kind === 'clicks') groups.push({ recs: [i], parity: -1 });
});
if (groups.length === 0) throw new Error('need at least one clicks recording');
const panIdx = recs.map((r, i) => (r.kind === 'panning' ? i : -1)).filter((i) => i >= 0);
panIdx.forEach((i, k) => groups[k % groups.length].recs.push(i));
const G = groups.length;
const groupName = (g: Group): string => g.recs.filter((i) => recs[i].kind !== 'panning').map((i) => recs[i].name.split('_')[0] + recs[i].name.split('_')[1].replace('take', '') + (g.parity >= 0 ? (g.parity ? ' odd' : ' even') : '')).join(',');

console.log('');
console.log(G > 1 ? 'Leave-one-group-out (fit on the other groups, run the gated detector on the held-out one)' : 'Only one clicks recording: no cross-validation, training-set numbers only');
const cvCtx = newCtx();
const cv: Record<string, Tally> = {
  'sens 1': newTally(), 'sens 0.75': newTally(), 'sens 1.5': newTally(),
  'tap x0.5 (soft), sens 1': newTally(), 'tap x0.5, sens 1.5': newTally(),
};
if (G > 1) {
  for (let g = 0; g < G; g++) {
    const grp = groups[g];
    const trainC = cands.flatMap((c, i) => {
      if (!grp.recs.includes(i)) return c;
      if (grp.parity < 0 || recs[i].kind === 'panning') return [];
      return c.filter((x) => x.ord >= 0 && x.ord % 2 !== grp.parity);   // the other half of the same v2 recording
    });
    const test = grp.recs.map((i) => recs[i]);
    const model = fitModel(trainC, []);
    evaluate(model, test, 1, 1, cv['sens 1'], grp.parity, cvCtx);
    evaluate(model, test, 0.75, 1, cv['sens 0.75'], grp.parity);
    evaluate(model, test, 1.5, 1, cv['sens 1.5'], grp.parity);
    evaluate(model, test, 1, 0.5, cv['tap x0.5 (soft), sens 1'], grp.parity);
    evaluate(model, test, 1.5, 0.5, cv['tap x0.5, sens 1.5'], grp.parity);
    const one = newTally();
    evaluate(model, test, 1, 1, one, grp.parity);
    report(`fold ${g + 1} (${groupName(grp)})`, one);
  }
  console.log('  all folds:');
  for (const [k, t] of Object.entries(cv)) report(k, t);
  printCtx('clicks3 by context, leave-one-group-out, sens 1', cvCtx);
}

const finalModel = fitModel(cands.flat(), recs.map((r) => r.name));
const train = newTally(), trainCtx = newCtx();
evaluate(finalModel, recs, 1, 1, train, -1, trainCtx);
console.log('');
console.log('Final model on all recordings (training-set numbers, optimistic)');
report('sens 1', train);
printCtx('clicks3 by context, training-set numbers', trainCtx);
const tapsAll = cands.flat().filter((c) => c.cls === 'tap');
const L = tapsAll.filter((c) => c.label === 'L'), R = tapsAll.filter((c) => c.label === 'R');
const gm = (c: Cand[], f: string): number => mean(c.map((x) => x.ev.features[f]));
console.log(`  taps: ${L.length} L, ${R.length} R; mean peak L ${Math.exp(gm(L, 'lpk')).toFixed(2)} g, R ${Math.exp(gm(R, 'lpk')).toFixed(2)} g; mean half-width L ${Math.exp(gm(L, 'lhw')).toFixed(1)} ms, R ${Math.exp(gm(R, 'lhw')).toFixed(1)} ms`);
console.log(`  tap gate: ${finalModel.tap.features.map((f, q) => `${f} ${finalModel.tap.weights[q].toFixed(2)}`).join(', ')}; bias ${finalModel.tap.bias.toFixed(2)}, threshold ${finalModel.tap.threshold.toFixed(2)}`);

// ---------- write algorithms/clicks/models/<name>.ts ----------
if (DRY) {
  console.log('\n--dry: no model file written');
} else {
  const num = (v: number): string => String(Number(v.toPrecision(7)));
  const list = (xs: number[]): string => `[${xs.map(num).join(', ')}]`;
  const t = finalModel.tap, s = finalModel.side;
  const sideDoc = RELATIVE ? `${s.features.join(' and ')}, each minus the session's typical tap (ref = fallback)` : `${s.features.join(' and ')} (absolute, no typical tap)`;
  const source = `// Generated by scripts/train-clicks.ts (npm run train:clicks -- --name=${NAME} --side=${SIDE_MODE}). Do not edit by hand:
// change the recordings or the detector, then run the script again to regenerate this file.
import type { ClickModel } from '../detector.ts';

/**
 * tap:  logistic regression (tap vs not a tap) on ${t.features.length} features of a candidate peak; a tap when score >= threshold.
 * side: linear discriminant on ${sideDoc};
 * L = index (left click), R = pinky (right click).
 */
export const ${CONST_NAME}: ClickModel = {
  tap: {
    features: ${JSON.stringify(t.features)},
    mean: ${list(t.mean)},
    std: ${list(t.std)},
    weights: ${list(t.weights)},
    bias: ${num(t.bias)},
    threshold: ${num(t.threshold)},
  },
  side: {
    features: ${JSON.stringify(s.features)},
    muL: ${list(s.muL)},
    muR: ${list(s.muR)},
    cov: ${list(s.cov)},${RELATIVE ? `\n    ref: ${list(s.ref!)},` : ''}
  },
  trainedOn: ${JSON.stringify(finalModel.trainedOn)},
};
`;
  writeFileSync(MODEL_FILE, source);
  console.log(`\nWrote ${MODEL_FILE}`);
}
