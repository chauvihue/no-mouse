// Writes a `<recording>.labels.csv` next to every recording in ../data: one row per segment with what the
// person should have been doing (intent) and what the mouse should do (expect). Recordings are never edited.
// Run:  node scripts/label-sidecars.ts
//
// Guided files: segments come from the file's own guide_* columns (a new row every time they change), the
// words from describeStep() in src/ui/guide.ts. imu_session files: the phases known from bench-real.ts and
// bench-moves.ts, everything else is "free (no script)".
// Segment times are seconds from the first sample, like the recorder's `# seg` lines.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeStep, scriptFor } from '../src/ui/guide.ts';
import type { ScriptId } from '../src/ui/guide.ts';

declare const process: { argv: string[] };

const DATA = fileURLToPath(new URL('../../data/', import.meta.url));
const HEADER = 't_start_s,t_end_s,section,step,intent,expect';

interface Seg { a: number; b: number; section: string; step: string; intent: string; expect: string }
const clean = (s: string): string => s.replace(/,/g, ' ');
const line = (g: Seg): string => [g.a.toFixed(3), g.b.toFixed(3), g.section, g.step, clean(g.intent), clean(g.expect)].join(',');

function readRows(file: string): { hdr: string[]; rows: string[][] } {
  const lines = readFileSync(DATA + file, 'utf8').split(/\r?\n/).filter(l => l && !l.startsWith('#'));
  return { hdr: lines[0].split(','), rows: lines.slice(1).map(l => l.split(',')) };
}

// ── guided recordings ──
function guidedSegs(file: string, id: ScriptId): { segs: Seg[]; problems: string[] } {
  const { hdr, rows } = readRows(file);
  const c = (n: string): number => hdr.indexOf(n);
  const [cT, cSec, cStep, cMove, cDir, cClick] = ['t', 'guide_section', 'guide_step', 'guide_move', 'guide_dir', 'guide_click'].map(c);
  const t0 = Number(rows[0][cT]), tEnd = Number(rows[rows.length - 1][cT]) - t0;
  const key = (r: string[]): string => [r[cSec], r[cStep], r[cMove], r[cClick]].join('|');
  const segs: Seg[] = [];
  let prev: { kind: never; section: string; dir: number; click: string } | undefined;
  for (let k = 0; k < rows.length;) {
    let e = k + 1;
    while (e < rows.length && key(rows[e]) === key(rows[k])) e++;
    const r = rows[k];
    const a = Number(r[cT]) - t0, b = e < rows.length ? Number(rows[e][cT]) - t0 : tEnd;
    if (r[cStep]) {
      const f = { kind: r[cStep] as never, section: r[cSec], dir: Number(r[cDir] || 0) as never, click: r[cClick] as never };
      const l = describeStep(id, f, prev);
      const indexed = ['move', 'click', 'neg'].includes(r[cStep]) && r[cMove];
      segs.push({ a, b, section: r[cSec], step: indexed ? `${r[cStep]} ${r[cMove]}` : r[cStep], ...l });
      prev = f;
    } else {
      segs.push({ a, b, section: 'none', step: 'outside', intent: 'outside script', expect: 'unknown' });
      prev = undefined;
    }
    k = e;
  }
  // timing check against the script definition of today (same step order, expected durations)
  const problems: string[] = [];
  const sc = scriptFor(id, Number((file.match(/_take(\d+)_/) ?? [])[1] ?? 1));
  if (segs.length > sc.steps.length) problems.push(`${segs.length} segments but the script has ${sc.steps.length} steps`);
  segs.forEach((g, i) => {
    const st = sc.steps[i];
    if (!st) return;
    const last = i === segs.length - 1;
    if (st.section !== g.section || st.kind !== g.step.split(' ')[0]) problems.push(`segment ${i}: ${g.section}/${g.step} vs script ${st.section}/${st.kind}`);
    else if (!last && Math.abs(g.b - g.a - st.seconds) > 0.05) problems.push(`segment ${i} (${g.section} ${g.step}): ${(g.b - g.a).toFixed(3)} s vs ${st.seconds} s`);
  });
  return { segs, problems };
}

// ── free recordings with known phases (times from the bench scripts) ──
interface Phase { a: number; b: number; section: string; intent: string; expect: string }
const FREE: Seg = { a: 0, b: 0, section: 'free', step: 'free', intent: 'free (no script)', expect: 'unknown' };
const MARKER = { intent: 'double-tap the desk as a section marker', expect: 'no click (marker only)' };

const PHASES: Record<string, Phase[]> = {
  // bench-real.ts
  'imu_session_2026-11-25T18-20-44-305Z.csv': [
    { a: 1.0, b: 12.5, section: 'right-left', intent: 'slide right and left 10 cm between marks', expect: 'cursor moves right and left ~10 cm' },
    { a: 16.3, b: 27.6, section: 'forward-back', intent: 'slide forward and back 10 cm between marks', expect: 'cursor moves up and down ~10 cm' },
    { a: 41.5, b: 47.5, section: 'flicks', intent: 'quick short flicks of about 5 cm', expect: 'cursor moves ~5 cm per flick' },
    { a: 50.5, b: 54.0, section: 'nonstop-lr', intent: 'slide left and right nonstop 10 cm', expect: 'cursor swings left and right ~10 cm' },
  ],
  // bench-moves.ts HARD_WINDOWS and MARKERS_S
  'imu_session_2026-11-25T19-48-25-866Z.csv': [
    { a: 5.5, b: 29.0, section: 'S1', intent: 'slide right and left 10 cm (quick)', expect: 'cursor moves right and left ~10 cm' },
    { a: 29.5, b: 49.5, section: 'S2', intent: 'slide right and left 10 cm (normal)', expect: 'cursor moves right and left ~10 cm' },
    { a: 55, b: 89.5, section: 'S3', intent: 'slide right and left 10 cm (slow)', expect: 'cursor moves right and left ~10 cm' },
    { a: 94, b: 108, section: 'S4', intent: 'slide left and right nonstop 10 cm', expect: 'cursor swings left and right ~10 cm' },
    { a: 111, b: 162.5, section: 'S5', intent: 'rock the wrist with no sliding', expect: 'cursor stays put' },
    { a: 163.5, b: 204.5, section: 'S6', intent: 'lift the hand and reposition it', expect: 'unknown (not scored)' },
    { a: 207, b: 226, section: 'S7', intent: 'slide forward and back 10 cm (quick)', expect: 'cursor moves up and down ~10 cm' },
    { a: 252, b: 288, section: 'S8', intent: 'slide forward and back 10 cm (slow)', expect: 'cursor moves up and down ~10 cm' },
    ...[50.1, 91.2, 108.7, 163.1, 205.1, 250.6, 288.5].map(m => ({ a: m - 0.6, b: m + 0.6, section: 'marker', ...MARKER })),
  ],
};

function phaseSegs(file: string, dur: number): Seg[] {
  const ph = (PHASES[file] ?? []).slice().sort((x, y) => x.a - y.a);
  if (!ph.length) return [{ ...FREE, b: dur }];
  const out: Seg[] = [];
  let at = 0;
  const gap = (a: number, b: number): void => {
    if (b - a > 1e-6) out.push({ a, b, section: 'gap', step: 'free', intent: 'free (not scripted or not confirmed)', expect: 'unknown' });
  };
  for (const p of ph) {
    gap(at, Math.min(p.a, dur));
    if (p.a < dur) out.push({ a: Math.max(p.a, at), b: Math.min(p.b, dur), section: p.section, step: p.section === 'marker' ? 'marker' : 'phase', intent: p.intent, expect: p.expect });
    at = Math.max(at, Math.min(p.b, dur));
  }
  gap(at, dur);
  return out;
}

const only = process.argv.slice(2);
for (const file of readdirSync(DATA).filter(f => f.endsWith('.csv') && !f.endsWith('.labels.csv')).sort()) {
  if (only.length && !only.includes(file)) continue;
  const id = (file.match(/^(panning|clicks[23]?)_take/) ?? [])[1] as ScriptId | undefined;
  let segs: Seg[], problems: string[] = [];
  if (id) ({ segs, problems } = guidedSegs(file, id));
  else {
    const { hdr, rows } = readRows(file);
    const cT = hdr.indexOf('t');
    segs = phaseSegs(file, Number(rows[rows.length - 1][cT]) - Number(rows[0][cT]));
  }
  writeFileSync(DATA + file.replace(/\.csv$/, '.labels.csv'), [HEADER, ...segs.map(line)].join('\n') + '\n');
  console.log(`${file}: ${segs.length} segments${problems.length ? `, ${problems.length} timing differences: ${problems.slice(0, 3).join(' | ')}` : id ? ', timings match the script' : ''}`);
}
