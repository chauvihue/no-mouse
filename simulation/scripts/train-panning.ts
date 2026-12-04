// Fit a gyro panning model from one complete guided panning CSV.
// Run from simulation/: npm run train:panning -- path/to/panning.csv [--write]
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_PIPELINE_CONFIG } from '../../algorithms/config.ts';
import type { PipelineConfig } from '../../algorithms/config.ts';
import { panningRate } from '../../algorithms/motion/panning.ts';
import type { PanningModel } from '../../algorithms/motion/panning.ts';
import { Pipeline } from '../../algorithms/pipeline.ts';
import type { StepOutput } from '../../algorithms/pipeline.ts';
import { parseImuCsv } from '../src/ui/csv.ts';
import type { ReplayData } from '../src/ui/csv.ts';

declare const process: { argv: string[] };

const SPEEDS = ['quick', 'normal', 'slow', 'very-slow'];
const MODEL_FILE = fileURLToPath(new URL('../../algorithms/motion/panning-model.ts', import.meta.url));
const CANDIDATES: PanningModel[] = [0, 0.5, 1, 2, 3].flatMap(deadbandDps =>
  [0, 0.1, 0.2, 0.3, 0.4, 0.6, 1].map(tiltPenalty => ({ deadbandDps, tiltPenalty, metresPerDegree: 1 })),
);

interface Window {
  start: number;
  end: number;
  kind: 'move' | 'still' | 'tilt';
  section: string;
  targetM: number;
  fold?: number;
}

function readWindows(text: string): Window[] {
  const segments = text.split(/\r?\n/).filter(line => line.startsWith('# seg,')).map(line => {
    const [, start, end, section, step, intent] = line.split(',');
    return { start: Number(start), end: Number(end), section, step, intent };
  });
  const windows: Window[] = [];
  const moves = new Set<string>();
  for (const [index, segment] of segments.entries()) {
    const { start, end, section, step, intent } = segment;
    if (!(start >= 0 && end > start)) throw new Error(`Invalid guide times in segment ${index + 1}`);
    const move = /^move ([1-6])$/.exec(step);
    if (move) {
      const repetition = Number(move[1]);
      const cue = /^slide (left|right) (\d+(?:\.\d+)?) cm\b/.exec(intent);
      const pause = segments[index + 1];
      const dir = repetition % 2 === 1 ? 'right' : 'left';
      const key = `${section}:${repetition}`;
      if (!SPEEDS.includes(section) || moves.has(key) || cue?.[1] !== dir || !(Number(cue[2]) > 0) ||
          pause?.step !== 'pause' || pause.section !== section || pause.start !== end) {
        throw new Error(`Invalid panning cue or missing pause in ${section} ${step}`);
      }
      moves.add(key);
      // Score the settled displacement, including motion that lands during the cue's pause.
      const targetM = Number(cue[2]) * (dir === 'right' ? 0.01 : -0.01);
      windows.push({ start, end: pause.end, section, kind: 'move', targetM, fold: Math.floor((repetition - 1) / 2) });
    } else if (step === 'still' || step === 'tilt') {
      windows.push({ start, end, section, kind: step, targetM: 0 });
    }
  }
  if (moves.size !== SPEEDS.length * 6 || !windows.some(w => w.kind === 'tilt') ||
      !windows.some(w => w.kind === 'still' && w.section === 'start')) {
    throw new Error('Expected a complete guided panning v1 recording with 24 moves and the still and tilt cues');
  }
  return windows;
}

function replay(data: ReplayData, config: Partial<PipelineConfig>,
  sample: (out: StepOutput, pipe: Pipeline, dt: number) => void): void {
  const pipe = new Pipeline({ ...APP_PIPELINE_CONFIG, ...config, enableTaps: false, sampleRateHz: data.rateHz,
    screenW: 1e6, screenH: 1e6 });
  let prev = NaN;
  for (const imu of data.samples) {
    const dt = imu.t - prev;
    sample(pipe.step(imu), pipe, dt > 0 && dt < 0.1 ? dt : 1 / data.rateHz);
    prev = imu.t;
  }
}

function windowIndex(windows: Window[]): (t: number) => number {
  let index = 0;
  return t => {
    // Guide segment times are rounded to milliseconds in the CSV header.
    const time = t + 1e-7;
    while (index < windows.length && time >= windows[index].end) index++;
    return index < windows.length && time >= windows[index].start ? index : -1;
  };
}

interface FeatureWindow { signedDeg: Float64Array; travelDeg: Float64Array }

function collectFeatures(data: ReplayData, windows: Window[]): FeatureWindow[] {
  const features = windows.map(() => ({ signedDeg: new Float64Array(CANDIDATES.length),
    travelDeg: new Float64Array(CANDIDATES.length) }));
  const indexAt = windowIndex(windows);
  const model = { ...CANDIDATES[0], metresPerDegree: 0 };
  replay(data, { motionModel: 'panning', panningModel: model }, (out, pipe, dt) => {
    const index = indexAt(out.t);
    if (out.phase !== 'running' || index < 0) return;
    const { yawDps, tiltDps } = pipe.panning;
    const { signedDeg, travelDeg } = features[index];
    for (const [i, candidate] of CANDIDATES.entries()) {
      const stepDeg = panningRate(yawDps, tiltDps, candidate) * dt;
      signedDeg[i] += stepDeg;
      travelDeg[i] += Math.abs(stepDeg);
    }
  });
  return features;
}

function fit(windows: Window[], features: FeatureWindow[], heldOut?: number): PanningModel {
  const items = windows.map((window, i) => ({ window, ...features[i] }));
  const moves = items.filter(({ window }) => window.kind === 'move' && (heldOut === undefined || window.fold !== heldOut));
  const rests = items.filter(({ window }) => window.kind === 'still' && window.section !== 'end');
  let best: PanningModel | undefined;
  let bestLoss = Infinity;
  for (const [i, candidate] of CANDIDATES.entries()) {
    // Fit the no-intercept linear gain to the signed endpoint displacements.
    const numerator = moves.reduce((sum, row) => sum + row.signedDeg[i] * row.window.targetM, 0);
    const denominator = moves.reduce((sum, row) => sum + row.signedDeg[i] ** 2, 0);
    if (numerator <= 0 || denominator === 0) continue;
    const gain = numerator / denominator;
    const moveError = moves.reduce((sum, row) => sum + Math.abs(gain * row.signedDeg[i] - row.window.targetM), 0) / moves.length;
    const restTravel = rests.reduce((sum, row) => sum + gain * row.travelDeg[i], 0) / rests.length;
    if (moveError + restTravel < bestLoss) {
      best = { ...candidate, metresPerDegree: gain };
      bestLoss = moveError + restTravel;
    }
  }
  if (!best) throw new Error('The recording did not yield a positive yaw-to-distance fit');
  return best;
}

interface Displacement { x: number; y: number; peak: number }

function measure(data: ReplayData, windows: Window[], model?: PanningModel): Displacement[] {
  const result = windows.map(() => ({ x: 0, y: 0, peak: 0 }));
  const indexAt = windowIndex(windows);
  let x = 0, y = 0;
  replay(data, model ? { motionModel: 'panning', panningModel: model } : {}, out => {
    const index = indexAt(out.t);
    if (out.phase === 'running' && index >= 0) {
      const current = result[index];
      current.x += out.pos[0] - x;
      current.y += out.pos[1] - y;
      current.peak = Math.max(current.peak, Math.hypot(current.x, current.y));
    }
    [x, y] = out.pos;
  });
  return result;
}

function summarize(windows: Window[], displacements: Displacement[], section?: string): string {
  const moves = windows.map((window, i) => ({ window, ...displacements[i] })).filter(({ window }) =>
    window.kind === 'move' && (section === undefined || window.section === section));
  const mae = moves.reduce((sum, move) => sum + Math.abs(move.x - move.window.targetM), 0) / moves.length;
  const correct = moves.filter(move => Math.sign(move.x) === Math.sign(move.window.targetM)).length;
  return `${(mae * 100).toFixed(2)} cm x error, ${correct}/${moves.length} correct directions`;
}

const args = process.argv.slice(2);
const paths = args.filter(arg => !arg.startsWith('--'));
if (paths.length !== 1 || args.some(arg => arg.startsWith('--') && arg !== '--write')) {
  throw new Error('Usage: npm run train:panning -- path/to/panning.csv [--write]');
}
const [path] = paths;
const text = readFileSync(path, 'utf8');
const windows = readWindows(text);
const data = parseImuCsv(text);
const features = collectFeatures(data, windows);
const baseline = measure(data, windows);
// Each fold holds out one left/right pair at each speed. Across three folds each move is scored once.
const folds = [0, 1, 2].map(fold => measure(data, windows, fit(windows, features, fold)));
const heldOut = windows.map((window, i) => folds[window.fold ?? 0][i]);
console.log(`${basename(path)} · ${data.samples.length} samples · 24 moves`);
console.log(`Default, same windows: ${summarize(windows, baseline)}`);
console.log(`Panning, held-out pairs: ${summarize(windows, heldOut)}`);
for (const speed of SPEEDS) console.log(`  ${speed}: ${summarize(windows, heldOut, speed)}`);

const model = fit(windows, features);
const fitted = measure(data, windows, model);
for (const [i, window] of windows.entries()) {
  if (window.kind !== 'tilt') continue;
  const cm = (value: number) => (value * 100).toFixed(2);
  console.log(`Tilt cue, excluded from fit: ${cm(Math.hypot(baseline[i].x, baseline[i].y))} → ` +
    `${cm(Math.hypot(fitted[i].x, fitted[i].y))} cm net, ${cm(baseline[i].peak)} → ${cm(fitted[i].peak)} cm peak`);
}
console.log('Final fit on all 24 moves', model);
if (args.includes('--write')) {
  const recording = basename(path).replace(/[\r\n]/g, ' ');
  writeFileSync(MODEL_FILE, `import type { PanningModel } from './panning.ts';\n\n` +
    `// Generated by simulation/scripts/train-panning.ts from ${recording}.\n` +
    `export const PANNING_MODEL: PanningModel = {\n` +
    `  deadbandDps: ${model.deadbandDps},\n` +
    `  tiltPenalty: ${model.tiltPenalty},\n` +
    `  metresPerDegree: ${model.metresPerDegree.toFixed(10)},\n};\n`);
  console.log(`Wrote ${MODEL_FILE}`);
}
