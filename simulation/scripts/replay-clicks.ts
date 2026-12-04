// Replays recordings through the live click path, minus the DOM, and checks it against the offline numbers.
//
// Run:  npm run replay:clicks
//
// Checks 1-7 run once for every click model in algorithms/clicks/models (check names carry the model id). The "first" model
// (the 27 Nov pm detector behind legacy-first/adapter.ts) has no tap model, side model or Teach: it skips 6, 7 and 9 and gets 8b.
//
// The live path is: serial text -> SerialStreamParser (src/ui/serial.ts) -> queue -> liveFrame's rate probe
// and per-reading loop (src/ui/main.ts, copied below: 16 readings measure the board rate, the rest are
// fed) -> ClickEngine.feed (algorithms/clicks/engine.ts, what the click tester calls) -> ClickDetector.
// The recording's own t,ax..gz text is cut into random-sized chunks like serial reads, so the parser's
// held-back sample, the rate probe and the lazy detector construction are all exercised.
//
// Checks (exit code 1 if one fails):
//   1  live replay finds the same taps as the detector run directly on the CSV samples
//   2  detection and side accuracy on the click takes match the offline evaluation (train-clicks)
//   3  0.2 % of the lines lost in transit (the parser drops the readings around the gap) barely changes it
//   4  a hand that is moving while the noise level is learned (2.5 s of sliding, then the take) still works
//      (3 and 4 compare the finger with the same takes run cleanly, not with a fixed accuracy: without Teach, the
//      finger on the Nov 27 takes depends on the model's fallback typical tap, which is set by every setup it was trained on)
//   5  sensitivity only moves thresholds: events at 0.5x / 2x keep the same side as at 1x
//   6  teaching (5 + 5 taps, a still and a moving hand) gives a valid profile (typical tap `ref` included)
//      that does not hurt a take; a model with a wrist-roll weight also gets a wrist-roll term that round-trips
//   7  a profile stored before `ref` existed still loads (gate shift and amplitude floor kept, no centres) and
//      works; the model's tap-gate features, tilt included, are all computed and finite on every candidate
//   8  (original only) the "original" model gives exactly the events the Nov 27 code gave on the click takes
//      (count, finger sequence, sum of times: numbers taken from the code before the tilt gate and relative side)
//   8b (first only) the "first" model gives exactly the events the first detector (commit 3bd774f) gave on the click takes
//   10 the whole mouse pipeline (clickSource 'model', as the app runs it) gives the same clicks as the detector alone
//      (those after its own calibration), with the right sides, and the cursor does not move because of a click
//   9  a profile taught on a relative model does not load for an absolute one, and the other way round; a malformed
//      wrist-roll term refuses the profile

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SerialStreamParser } from '../src/ui/serial.ts';
import { ClickDetector } from '../../algorithms/clicks/detector.ts';
import type { ClickEvent, ClickProfile, ImuReading, Side } from '../../algorithms/clicks/detector.ts';
import { ClickEngine, createClickDetector, isFirstModel } from '../../algorithms/clicks/engine.ts';
import type { AnyClickModel } from '../../algorithms/clicks/engine.ts';
import { CLICK_MODELS, DEFAULT_CLICK_MODEL_ID, clickModelById } from '../../algorithms/clicks/models/index.ts';
import type { ClickModel } from '../../algorithms/clicks/detector.ts';
import { buildProfile, parseProfile } from '../../algorithms/clicks/teach.ts';
import { Pipeline } from '../../algorithms/pipeline.ts';
import { APP_PIPELINE_CONFIG, LIVE_CURSOR_CONFIG } from '../../algorithms/config.ts';

const DATA = fileURLToPath(new URL('../../data/', import.meta.url));
const RATE_PROBE_N = 16; // same as main.ts

interface Rec { name: string; lines: string[]; samples: ImuReading[]; step: string[]; sec: string[]; move: string[]; click: string[] }
function load(file: string): Rec {
  const raw = readFileSync(DATA + file, 'utf8').split(/\r?\n/);
  const h = raw.findIndex((l) => l.length > 0 && !l.startsWith('#'));
  const hd = raw[h].split(',');
  const ci = ['t', 'ax', 'ay', 'az', 'gx', 'gy', 'gz'].map((n) => hd.indexOf(n));
  const g = ['guide_step', 'guide_section', 'guide_move', 'guide_click'].map((n) => hd.indexOf(n));
  const rec: Rec = { name: file, lines: [], samples: [], step: [], sec: [], move: [], click: [] };
  for (const row of raw.slice(h + 1)) {
    if (!row || row.startsWith('#')) continue;
    const f = row.split(',');
    const cells = ci.map((i) => f[i]);
    rec.lines.push(cells.join(','));
    const v = cells.map(Number);
    rec.samples.push({ t: v[0], ax: v[1], ay: v[2], az: v[3], gx: v[4], gy: v[5], gz: v[6] });
    rec.step.push(f[g[0]]); rec.sec.push(f[g[1]]); rec.move.push(f[g[2]]); rec.click.push(f[g[3]]);
  }
  return rec;
}

let rng = 12345;
const rand = (): number => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };

interface Live { events: ClickEvent[]; engine: ClickEngine; rateHz: number; parser: SerialStreamParser }
/** Pushes the lines through parser, rate probe and engine exactly as the live page does. dropEvery: lose that share of lines. */
function replayLive(model: AnyClickModel, lines: string[], opts: { sensitivity?: number; profile?: ClickProfile | null; drop?: number } = {}): Live {
  const queue: ImuReading[] = [];
  const parser = new SerialStreamParser((s) => queue.push(s));
  const engine = new ClickEngine({ sensitivity: opts.sensitivity ?? 1, profile: opts.profile ?? null, model });
  const live = { rateHz: 0, prevT: null as number | null, dts: [] as number[] };
  const events: ClickEvent[] = [];
  const frame = (): void => {            // main.ts liveFrame, click part only
    for (const s of queue) {
      if (!live.rateHz) {
        if (live.prevT !== null && s.t > live.prevT) live.dts.push(s.t - live.prevT);
        live.prevT = s.t;
        if (live.dts.length < RATE_PROBE_N) continue;
        const dts = [...live.dts].sort((a, b) => a - b);
        live.rateHz = Math.max(1, Math.round(1 / dts[dts.length >> 1]));
      }
      const e = engine.feed(s, live.rateHz);
      if (e) events.push(e);
    }
    queue.length = 0;
  };
  parser.push('t,ax,ay,az,gx,gy,gz\n');
  let text = '';
  const keep = lines.filter(() => !(opts.drop && rand() < opts.drop));
  for (const l of keep) {
    text += l + '\n';
    while (text.length > 0 && rand() < 0.02 + text.length / 400) {   // serial reads of 1..~400 characters
      const n = 1 + Math.floor(rand() * Math.min(text.length, 400));
      parser.push(text.slice(0, n));
      text = text.slice(n);
      if (rand() < 0.3) frame();
    }
  }
  parser.push(text);
  frame();
  return { events, engine, rateHz: live.rateHz, parser };
}

function direct(model: AnyClickModel, samples: ImuReading[], sensitivity = 1, profile: ClickProfile | null = null): ClickEvent[] {
  const det = createClickDetector({ sampleRateHz: 1000, sensitivity, profile, model });
  const out: ClickEvent[] = [];
  for (const s of samples) { const e = det.step(s); if (e) out.push(e); }
  return out;
}

/** The recording through the whole mouse pipeline (APP config, model source): its clicks, in the detector's event shape, and the cursor path. */
function viaPipeline(model: AnyClickModel | undefined, samples: ImuReading[], profile: ClickProfile | null = null,
  clicksOn = true, preset = APP_PIPELINE_CONFIG): {
    events: ClickEvent[]; calibEnd: number; frozenN: number; clickN: number; pathPx: number; frozenDriftPx: number;
  } {
  const p = new Pipeline({ ...preset, sampleRateHz: 1000, enableTaps: clicksOn, screenW: 1e6, screenH: 1e6 });
  p.reset(5e5, 5e5);
  if (model !== undefined) p.setClickModel(model, profile);
  let pathPx = 0, px = NaN, py = NaN;
  const events: ClickEvent[] = [];
  let calibEnd = 0, frozenN = 0, frozenDriftPx = 0;
  for (const s of samples) {
    const o = p.step(s);
    if (o.phase === 'calibrating') calibEnd = s.t;
    if (o.frozen) frozenN++;
    if (o.phase === 'running') {
      if (!Number.isNaN(px)) {
        const stepPx = Math.hypot(o.cursor[0] - px, o.cursor[1] - py);
        pathPx += stepPx;
        // The classified sample can roll back to the pre-tap position. During the hold it must stay there.
        if (o.frozen && !o.tap) frozenDriftPx = Math.max(frozenDriftPx, stepPx);
      }
      px = o.cursor[0]; py = o.cursor[1];
    }
    if (o.tap) events.push({ t: o.tap.tTrigger, side: o.tap.finger === 'index' ? 'L' : 'R', prob: o.tap.confidence, peakG: o.tap.peakG, tapScore: NaN, accepted: true, features: {} });
  }
  return { events, calibEnd, frozenN, clickN: events.length, pathPx, frozenDriftPx };
}

interface Win { t0: number; t1: number; label: Side }
function windowsOf(rec: Rec): Win[] {
  const out: Win[] = [];
  let open: { i0: number; i1: number } | null = null;
  const close = (): void => {
    if (!open) return;
    out.push({ t0: rec.samples[open.i0].t - 0.05, t1: rec.samples[open.i1 - 1].t + 0.5, label: rec.click[open.i0] as Side });
    open = null;
  };
  for (let i = 0; i < rec.samples.length; i++) {
    if (rec.step[i] !== 'click') { close(); continue; }
    const same = open && rec.move[i] === rec.move[i - 1] && rec.sec[i] === rec.sec[i - 1] && rec.step[i - 1] === 'click';
    if (same) open!.i1 = i + 1; else { close(); open = { i0: i, i1: i + 1 }; }
  }
  close();
  return out;
}
function score(events: ClickEvent[], wins: Win[], tShift = 0): { det: number; ok: number; n: number } {
  let det = 0, ok = 0;
  for (const w of wins) {
    const inW = events.filter((e) => e.t >= w.t0 + tShift && e.t <= w.t1 + tShift);
    if (!inW.length) continue;
    det++;
    const best = inW.reduce((a, e) => (e.peakG > a.peakG ? e : a));
    if (best.side === w.label) ok++;
  }
  return { det, ok, n: wins.length };
}

let failed = 0;
const check = (name: string, pass: boolean, detail: string): void => {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
};

const files = ['clicks_take01_2026-11-27_13-58-32.csv', 'clicks_take02_2026-11-27_14-05-43.csv'];
const pans = ['panning_take01_2026-11-27_13-52-33.csv', 'panning_take02_2026-11-27_13-55-28.csv'];
if (![...files, ...pans].every((f) => existsSync(DATA + f))) throw new Error('recordings missing in ../data');
const clicks = files.map(load);
const pan = pans.map(load);

for (const info of CLICK_MODELS) {
  const M = info.model, first = isFirstModel(M), tag = `[${info.id}]`;
  const SM = M as ClickModel;   // only used where `first` is false
  console.log(`\n== ${info.label} (${info.id}): ${first ? 'first detector (noise floor learned in the first 2.5 s, no Teach)' : `${SM.tap.features.length} gate features, side ${SM.side.ref ? 'relative' : 'absolute'}`} ==`);
  // 1 + 2: same taps as the direct run; same numbers as the offline evaluation
  for (const rec of [...clicks, ...pan]) {
    const live = replayLive(M, rec.lines);
    const dir = direct(M, rec.samples);
    const sameTimes = live.events.length === dir.length && live.events.every((e, i) => Math.abs(e.t - dir[i].t) < 1e-6 && e.side === dir[i].side);
    // the first RATE_PROBE_N readings are used up by the rate probe and the last one is held back by the parser
    const near = live.events.filter((e) => dir.some((d) => Math.abs(d.t - e.t) < 1e-6 && d.side === e.side)).length;
    check(`${tag} 1 live == direct (${rec.name.slice(0, 14)})`, live.rateHz === 1000 && near >= dir.length - 1 && near >= live.events.length - 1,
      `rate ${live.rateHz} Hz, ${live.events.length} live events, ${dir.length} direct, ${near} identical${sameTimes ? '' : ' (start-up filter state differs slightly)'}`);
  }
  for (const rec of clicks) {
    const wins = windowsOf(rec);
    const live = score(replayLive(M, rec.lines).events, wins), dir = score(direct(M, rec.samples), wins);
    check(`${tag} 2 accuracy (${rec.name.slice(0, 14)})`, live.det === dir.det && live.ok === dir.ok,
      `live ${live.det}/${live.n} detected, ${live.ok} right side | offline ${dir.det}/${dir.n}, ${dir.ok}`);
  }

  // 3: lost lines
  {
    let det = 0, ok = 0, n = 0, lost = 0, clean = 0, cleanOk = 0;
    for (const rec of clicks) {
      const c = score(replayLive(M, rec.lines).events, windowsOf(rec));
      clean += c.det; cleanOk += c.ok;
      const live = replayLive(M, rec.lines, { drop: 0.002 });
      lost += live.parser.badLines;
      const s = score(live.events, windowsOf(rec));
      det += s.det; ok += s.ok; n += s.n;
    }
    check(`${tag} 3 lost lines (0.2 %)`, det >= clean - 3 && ok >= cleanOk - 3, `${det}/${n} detected (${clean} without loss), ${ok} right side (${cleanOk} without loss), ${lost} lines the parser dropped`);
  }

  // 4: moving hand while the noise level is learned
  {
    const slide = pan[0];
    const mv = slide.step.map((s, i) => (s === 'move' && slide.sec[i] === 'slow' ? i : -1)).filter((i) => i >= 0).slice(0, 2500);
    let det = 0, ok = 0, n = 0, thrMax = 0, cleanOk = 0;
    for (const rec of clicks) {
      cleanOk += score(direct(M, rec.samples), windowsOf(rec)).ok;
      const shift = slide.samples[mv[mv.length - 1]].t + 0.001 - rec.samples[0].t;
      const lines = [...mv.map((i) => slide.lines[i])];
      const shifted = rec.samples.map((s, i) => ({ ...s, t: s.t + shift, line: i }));
      for (const s of shifted) lines.push([s.t.toFixed(4), rec.samples[s.line].ax, rec.samples[s.line].ay, rec.samples[s.line].az, rec.samples[s.line].gx, rec.samples[s.line].gy, rec.samples[s.line].gz].join(','));
      const live = replayLive(M, lines);
      thrMax = Math.max(thrMax, live.engine.det!.threshold());
      const s = score(live.events, windowsOf(rec), shift);
      det += s.det; ok += s.ok; n += s.n;
    }
    // the first detector learns its noise floor once, in the first 2.5 s, so a moving start hurts it more: looser bar
    const bar = first ? 0.85 : 0.9;
    check(`${tag} 4 moving hand at start`, det >= bar * n && ok >= cleanOk - 3 && thrMax < 0.15, `${det}/${n} detected, ${ok} right side (${cleanOk} with a still start), final threshold ${thrMax.toFixed(3)} g`);
  }

  // 5: sensitivity only moves thresholds
  {
    const rec = clicks[1];
    const e1 = direct(M, rec.samples, 1), eLo = direct(M, rec.samples, 0.5), eHi = direct(M, rec.samples, 2);
    const ref = (list: ClickEvent[]) => e1.filter((a) => list.some((b) => Math.abs(b.t - a.t) < 0.002));
    const sameSide = (list: ClickEvent[]) => e1.filter((a) => { const b = list.find((x) => Math.abs(x.t - a.t) < 0.002); return b && b.side === a.side; }).length;
    const det = createClickDetector({ sampleRateHz: 1000, sensitivity: 1, model: M });
    for (const s of rec.samples.slice(0, 4000)) det.step(s);
    const t1 = det.threshold(); det.sensitivity = 2; const t2 = det.threshold(); det.sensitivity = 0.5; const t05 = det.threshold();
    check(`${tag} 5 sensitivity direction`, t2 < t1 && t1 < t05 && Math.abs(t1 / t2 - 2) < 0.01, `threshold ${t05.toFixed(3)} g at 0.5x, ${t1.toFixed(3)} at 1x, ${t2.toFixed(3)} at 2x`);
    check(`${tag} 5 sensitivity keeps the side`, sameSide(eHi) === ref(eHi).length && sameSide(eLo) === ref(eLo).length,
      `of ${e1.length} taps at 1x: ${ref(eHi).length} also at 2x (${sameSide(eHi)} same side), ${ref(eLo).length} also at 0.5x (${sameSide(eLo)} same side)`);
  }

  if (!first) {
  // 6: teaching from take 1's first taps (a still hand and a moving hand from the panning take), tested on take 2
  {
    const rec = clicks[0], wins = windowsOf(rec);
    const det = new ClickDetector({ sampleRateHz: 1000, emitRejected: true, sensitivity: 2, model: SM });
    const evs: ClickEvent[] = [];
    for (const s of rec.samples) { const e = det.step(s); if (e) evs.push(e); }
    const pick = (label: Side): { side: Side; ev: ClickEvent }[] => wins.filter((w) => w.label === label).slice(0, 5)
      .map((w) => ({ side: label, ev: evs.filter((e) => e.t >= w.t0 && e.t <= w.t1).reduce((a, e) => (e.peakG > a.peakG ? e : a)) }));
    const negDet = new ClickDetector({ sampleRateHz: 1000, emitRejected: true, sensitivity: 2, model: SM });
    const negs: ClickEvent[] = [];
    for (const s of pan[1].samples.slice(0, 30000)) { const e = negDet.step(s); if (e) negs.push(e); }
    const { profile, summary } = buildProfile(SM, { taps: [...pick('L'), ...pick('R')], negatives: negs });
    const parsed = parseProfile(JSON.parse(JSON.stringify(profile)), SM);
    const test = windowsOf(clicks[1]);
    const base = score(direct(M, clicks[1].samples), test), taught = score(direct(M, clicks[1].samples, 1, parsed), test);
    const panBase = direct(M, pan[1].samples).length, panTaught = direct(M, pan[1].samples, 1, parsed).length;
    const nf = SM.side.features.length;
    check(`${tag} 6 teach profile fields`, parsed !== null && (SM.side.ref ? parsed.ref?.length === nf : parsed.ref === undefined) && parsed.muL?.length === nf && parsed.muR?.length === nf,
      `ref ${profile.ref?.map((v) => v.toFixed(2)).join(', ')} (model fallback ${SM.side.ref?.map((v) => v.toFixed(2)).join(', ')})`);
    check(`${tag} 6 teach`, parsed !== null && taught.det >= base.det - 1 && taught.ok >= base.ok - 1,
      `profile ${parsed ? 'round-trips' : 'REJECTED'}; shift ${summary.gateShift.toFixed(2)}, amp floor ${summary.ampMinG.toFixed(3)} g, mean peaks L ${summary.peakL?.toFixed(2)} R ${summary.peakR?.toFixed(2)} g; take 2: default ${base.det}/${base.n} det, ${base.ok} side; taught ${taught.det}/${taught.n} det, ${taught.ok} side; panning events ${panBase} -> ${panTaught}`);
    if (SM.side.kickWeight) {
      check(`${tag} 6 teach wrist roll`, summary.kick === true && parsed?.kick?.w.length === 3 && parsed.kick.w.every(Number.isFinite) && Number.isFinite(parsed.kick.b),
        `wrist-roll term ${parsed?.kick ? `w ${parsed.kick.w.map((v) => v.toFixed(2)).join(', ')}, b ${parsed.kick.b.toFixed(2)}` : 'MISSING'} (weight ${SM.side.kickWeight})`);
    }
  }

  // 7: old profile without ref; tilt features on every candidate
  {
    const old = { muL: [-1, 0.2], muR: [-2, 0.2], gateShift: -0.5, ampMinG: 0.04 };   // saved before ref existed
    const parsed = parseProfile(JSON.parse(JSON.stringify(old)), SM);
    const bad = parseProfile({ ...old, ref: [1] }, SM);
    const wins = windowsOf(clicks[1]);
    const base = score(direct(M, clicks[1].samples), wins), withOld = score(direct(M, clicks[1].samples, 1, parsed), wins);
    check(`${tag} 7 old profile`, parsed !== null && parsed.ref === undefined && (SM.side.ref ? parsed.muL === undefined : parsed.muL?.length === 2) && parsed.gateShift === -0.5 && bad === null && withOld.det >= base.det - 2 && withOld.ok >= base.ok - 2,
      `loads as ${SM.side.ref ? 'gate shift + amplitude floor only' : 'full centres (absolute model)'}; take 2: default ${base.det}/${base.n} det ${base.ok} side, with it ${withOld.det}/${withOld.n} det ${withOld.ok} side; wrong-length ref ${bad === null ? 'rejected' : 'ACCEPTED'}`);
    const det = new ClickDetector({ sampleRateHz: 1000, model: null });
    let n = 0, finite = 0;
    for (const s of clicks[1].samples) {
      const e = det.step(s);
      if (e) { n++; if (SM.tap.features.every((f) => Number.isFinite(e.features[f]))) finite++; }
    }
    check(`${tag} 7 gate features finite`, n > 0 && finite === n, `${finite}/${n} candidates have all ${SM.tap.features.length} gate features finite`);
  }

  }

  // 8: the original model reproduces the Nov 27 code
  if (info.id === 'original') {
    const gold = [
      { n: 42, sides: 'LLLLLLLLRLLLRRRRRRRRRLLLRRLRLRRRRRLLRRRLLR', tSum: 90447.2840 },
      { n: 45, sides: 'LLLRLLLLLLRRRRRRRRRRRLLRRRRLLLRRRLRRLLRRLRRRR', tSum: 116442.4340 },
    ];
    clicks.forEach((rec, k) => {
      const ev = direct(M, rec.samples), g = gold[k];
      const tSum = ev.reduce((a, e) => a + e.t, 0);
      check(`${tag} 8 matches the Nov 27 code (${rec.name.slice(0, 14)})`, ev.length === g.n && ev.map((e) => e.side).join('') === g.sides && Math.abs(tSum - g.tSum) < 1e-3,
        `${ev.length} events (${g.n} then), fingers ${ev.map((e) => e.side).join('') === g.sides ? 'identical' : 'DIFFERENT'}, sum of times ${tSum.toFixed(4)} (${g.tSum.toFixed(4)} then)`);
    });
  }

  // 8b: the first model reproduces the first detector (numbers from running commit 3bd774f's detector on the takes)
  if (first) {
    const gold = [
      { n: 57, sides: 'LRLRLRLRLRLRRLRLRLRLRLRRRRRRRRRLRLRRLRRLRRLRRRLRLRLLRRLLR', tSum: 122390.4780 },
      { n: 51, sides: 'LLLLRLRLRRRLLRRRRLRRRRRRRRLLRRRRRLLRRLRRRLRLLRRLLRR', tSum: 131726.5210 },
    ];
    clicks.forEach((rec, k) => {
      const ev = direct(M, rec.samples), g = gold[k];
      const tSum = ev.reduce((a, e) => a + e.t, 0);
      check(`${tag} 8b matches the first detector (${rec.name.slice(0, 14)})`, ev.length === g.n && ev.map((e) => e.side).join('') === g.sides && Math.abs(tSum - g.tSum) < 1e-3,
        `${ev.length} events (${g.n} then), fingers ${ev.map((e) => e.side).join('') === g.sides ? 'identical' : 'DIFFERENT'}, sum of times ${tSum.toFixed(4)} (${g.tSum.toFixed(4)} then)`);
    });
  }

  // 10: the full pipeline
  for (const rec of [...clicks, ...pan]) {
    const dir = direct(M, rec.samples);
    const pl = viaPipeline(M, rec.samples);
    const after = dir.filter((e) => e.t + 0.15 > pl.calibEnd + 0.001);
    const same = pl.events.length === after.length && pl.events.every((e, i) => Math.abs(e.t - after[i].t) < 1e-6 && e.side === after[i].side);
    check(`${tag} 10 pipeline == detector (${rec.name.slice(0, 14)})`, same, `${pl.events.length} pipeline clicks, ${after.length} detector events after the pipeline's calibration, ${dir.length} in all`);
  }
  for (const rec of clicks) {
    const wins = windowsOf(rec), dir = score(direct(M, rec.samples), wins), pl = score(viaPipeline(M, rec.samples).events, wins);
    check(`${tag} 10 pipeline accuracy (${rec.name.slice(0, 14)})`, pl.det === dir.det && pl.ok === dir.ok, `pipeline ${pl.det}/${pl.n} detected, ${pl.ok} right side | detector ${dir.det}/${dir.n}, ${dir.ok}`);
  }

  for (const rec of clicks) {
    const on = viaPipeline(M, rec.samples), off = viaPipeline(M, rec.samples, null, false);
    check(`${tag} 10 clicks do not move the cursor (${rec.name.slice(0, 14)})`, on.clickN > 0 && on.pathPx <= off.pathPx * 1.02 && on.frozenN > 0,
      `cursor path ${on.pathPx.toFixed(0)} px with clicks on (${on.clickN} clicks, frozen ${(on.frozenN / 1000).toFixed(1)} s), ${off.pathPx.toFixed(0)} px with clicks off`);
  }

  if (!first) {
  // 9: a profile only loads for the kind of model it was taught on
  {
    const rel = { muL: [-1, 0.2], muR: [-2, 0.2], ref: [-1.5, 0.2], gateShift: 0, ampMinG: 0.05 };
    const p = parseProfile(JSON.parse(JSON.stringify(rel)), SM);
    check(`${tag} 9 profile kind`, SM.side.ref ? p?.ref?.length === 2 : p === null, `a profile with a typical tap ${p ? 'loads' : 'is refused'} (${SM.side.ref ? 'relative' : 'absolute'} model)`);
    if (SM.side.ref) {
      const badKick = parseProfile({ ...rel, kick: { w: [1, 2], b: 0 } }, SM), goodKick = parseProfile({ ...rel, kick: { w: [1, 2, 3], b: 0.5 } }, SM);
      check(`${tag} 9 wrist-roll term`, badKick === null && goodKick !== null && (SM.side.kickWeight ? goodKick.kick?.b === 0.5 : goodKick.kick === undefined),
        `malformed term ${badKick === null ? 'refused' : 'ACCEPTED'}; a valid one is ${goodKick?.kick ? 'kept' : 'dropped'} (${SM.side.kickWeight ? 'model uses wrist roll' : 'model does not use it'})`);
    }
  }
  }

  // table: the numbers per take (detected, finger accuracy, events in the non-click windows of v2)
  {
    const f2 = ['clicks2_take01_2026-11-27_18-53-10.csv', 'clicks2_take02_2026-11-28_12-18-03.csv'];
    for (const viaPipe of [false, true]) {
    const rows: string[] = [];
    for (const rec of [...f2.map(load), clicks[1]]) {
      const ev = (viaPipe ? viaPipeline(M, rec.samples).events : direct(M, rec.samples)), wins = windowsOf(rec), sc = score(ev, wins);
      let negN = 0, negEv = 0;
      let open = -1;
      const flush = (i: number): void => {
        if (open < 0) return;
        negN++;
        const t0 = rec.samples[open].t - 0.05, t1 = rec.samples[i - 1].t + 1.0;
        negEv += ev.filter((e) => e.t >= t0 && e.t <= t1).length;
        open = -1;
      };
      for (let i = 0; i < rec.samples.length; i++) {
        const isNeg = rec.step[i] === 'neg' || (rec.step[i] === 'still' && rec.sec[i] === 'rest');
        if (!isNeg) { flush(i); continue; }
        if (open >= 0 && rec.move[i] !== rec.move[i - 1]) flush(i);
        if (open < 0) open = i;
      }
      flush(rec.samples.length);
      rows.push(`${rec.name.slice(0, 25)}: ${sc.det}/${sc.n} detected, side ${sc.det ? ((100 * sc.ok) / sc.det).toFixed(1) : '-'} %${negN ? `, ${negEv} events in ${negN} non-click windows` : ''}`);
    }
    if (!viaPipe) {
      let ev = 0, sec = 0;
      for (const rec of pan) { ev += direct(M, rec.samples).length; sec += rec.samples[rec.samples.length - 1].t - rec.samples[0].t; }
      rows.push(`panning (both takes): ${ev} false events in ${(sec / 60).toFixed(1)} min = ${(ev / (sec / 60)).toFixed(1)} per min`);
    }
    console.log(`  ${tag} ${viaPipe ? 'numbers, whole mouse pipeline' : 'numbers'}  ${rows.join('  |  ')}`);
    }
  }
}

// The live preset runs Ash's hybrid tracker and the default click model in one pipeline.
{
  const samples = load('clicks3_take07_2026-12-03_20-20-39.csv').samples;
  const result = viaPipeline(undefined, samples, null, true, LIVE_CURSOR_CONFIG);
  const clickModel = clickModelById(DEFAULT_CLICK_MODEL_ID);
  const expected = direct(clickModel.model, samples).filter(e => e.t + 0.15 > result.calibEnd + 0.001);
  const sameEvents = result.events.length === expected.length && result.events.every((e, i) =>
    e.side === expected[i].side && Math.abs(e.t - expected[i].t) < 1e-6);
  const panning = viaPipeline(undefined, pan[0].samples, null, true, LIVE_CURSOR_CONFIG);
  check('Live hybrid moves and reports both click buttons', LIVE_CURSOR_CONFIG.motionModel === 'hybrid' && sameEvents &&
    result.events.some(e => e.side === 'L') && result.events.some(e => e.side === 'R') && panning.pathPx > 0,
    `${result.clickN} ${clickModel.id} clicks match the detector, ${panning.pathPx.toFixed(0)} px of cursor motion on the panning take`);
  check('Live hybrid keeps the cursor still during the click freeze', result.frozenN > 0 && result.frozenDriftPx === 0,
    `${result.frozenN} held samples, ${result.frozenDriftPx.toFixed(2)} px of cursor drift`);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
