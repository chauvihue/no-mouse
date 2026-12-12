// Guided recording: a timed on-screen script that tells the user what to do while the live
// IMU is recorded. Three scripts: "panning" (slide between two marks 10 cm apart, with pauses),
// "clicks" (hand stays on the paper, tap index = left click or pinky = right click), "clicks2"
// (clicks v2: firm and soft taps in shuffled order, plus labelled non-click motions as negatives) and
// "clicks3" (clicks v3: real-use clicks: tap shortly after a motion stops, while moving, soft/firm, light pinky) and
// "toggle" (on/off gesture: the mouse activate/deactivate gesture from rest and while using, plus everyday no-gesture motions).
// Every recorded sample is labelled with the step active when it was processed.
//
// All times are measured from one performance.now() reference: the countdown starts at the
// button click and every step boundary is an offset from the end of the countdown.

export type ScriptId = 'panning' | 'clicks' | 'clicks2' | 'clicks3' | 'toggle';
export type StepKind = 'still' | 'move' | 'pause' | 'tilt' | 'click' | 'neg' | 'gesture';

export interface GuideStep {
  kind: StepKind;
  section: string;   // 'start' | speed name | 'left' | 'right' | 'mixed' | 'tilt' | 'end' | v2: 'firm' | 'soft' | 'lift' | 'slide' | 'rotate' | 'palm' | 'thumb' | 'otherfinger' | 'rest'
  seconds: number;
  dir: 1 | -1 | 0;   // panning move direction: +1 left→right, -1 right→left, 0 for non-moves
  click: 'L' | 'R' | '';  // click steps: which button (index = L, pinky = R)
  unit: 'move' | 'click'; // what the index counts in its section ('neg' steps count as 'move')
  n: number;         // index within the section (1..of); for pauses/rest, the one they follow
  of: number;        // how many in the section
  text: string;
  head?: string;     // overrides the small heading line
  big?: string;      // overrides the big cue text of a click step
  noPace?: boolean;  // move step without the pacing dot
}

export interface GuideScript {
  id: ScriptId;
  version: number;       // bump when the steps or their timing change (written to the CSV header)
  label: string;
  note: string;          // '#' comment line written at the top of a guided CSV
  steps: GuideStep[];
  starts: number[];      // start offset of each step, ms from the end of the countdown
  totalMs: number;
}

export const COUNTDOWN_S = 3;

// ── take numbers: one counter per script, kept in localStorage (memory if storage is unavailable) ──
const memTake: Partial<Record<ScriptId, number>> = {};
const takeKey = (id: ScriptId) => `wml.guideTake.${id}`;

/** The take number the next guided run of `id` will get (1 if nothing is known). */
export function nextTake(id: ScriptId): number {
  try {
    const v = Number(localStorage.getItem(takeKey(id)));
    if (Number.isInteger(v) && v >= 1) return v;
  } catch { /* storage blocked: use the in-memory value */ }
  return memTake[id] ?? 1;
}

/** Stores the next take number for `id`. */
export function storeTake(id: ScriptId, next: number): void {
  memTake[id] = next;
  try { localStorage.setItem(takeKey(id), String(next)); } catch { /* storage blocked */ }
}

/** Local date and time as YYYY-MM-DD_HH-MM-SS (file names) or YYYY-MM-DD HH:MM:SS (header). */
export function localStamp(d: Date, sep: '_' | ' ' = '_'): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const time = sep === '_' ? `${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}` : `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return `${date}${sep}${time}`;
}

/** <script>_take<NN>_<YYYY-MM-DD>_<HH-MM-SS>[_aborted].csv, with the local start time. */
export function guideFileName(id: ScriptId, take: number, started: Date, aborted: boolean): string {
  return `${id}_take${String(take).padStart(2, '0')}_${localStamp(started)}${aborted ? '_aborted' : ''}.csv`;
}

// ── plain-English labels: what the person should do and what the mouse should do ─────────────
// Derived only from a step's kind/section/dir/click (the same fields the CSV guide_* columns hold),
// so old recordings can be labelled from their own columns. No commas: the CSVs are split on ','.
export interface StepLabel { intent: string; expect: string }
type LabelFields = Pick<GuideStep, 'kind' | 'section' | 'dir' | 'click'>;
const FINGER_OF: Record<'L' | 'R', string> = { L: 'index', R: 'pinky' };
const BUTTON_OF: Record<'L' | 'R', string> = { L: 'left click', R: 'right click' };
const waitOf = (section: string): string => section.replace(/^settle-.*-/, '');
const motionOf = (section: string): string => section.replace(/^settle-/, '').replace(/-[0-9.]+$/, '');

const NEG_LABEL: Record<string, StepLabel> = {
  lift: { intent: 'lift hand about 5 cm and put down', expect: 'no click' },
  slide: { intent: 'slide about 10 cm with no tap', expect: 'cursor moves ~10 cm and no click' },
  rotate: { intent: 'rotate wrist left and right with no tap', expect: 'no click' },
  palm: { intent: 'tap desk once with palm (not a click)', expect: 'no click' },
  thumb: { intent: 'tap desk once with thumb (not a click)', expect: 'no click' },
  otherfinger: { intent: 'tap desk once with middle or ring finger (not a click)', expect: 'no click' },
  pan: { intent: 'pan normally with no clicks', expect: 'cursor follows hand and no click' },
  'move-stop': { intent: 'move to a spot and stop with no tap', expect: 'cursor stops and no click' },
};
const TOGGLE_NEG_LABEL: Record<string, StepLabel> = {
  point: { intent: 'point around normally with no gesture', expect: 'no toggle' },
  pan: { intent: 'point around normally with no gesture', expect: 'no toggle' },
  taps: { intent: 'tap index and pinky (clicks) with no gesture', expect: 'no toggle' },
  scroll: { intent: 'twist forearm to scroll with no gesture', expect: 'no toggle' },
  desk: { intent: 'rest hand flat on the desk', expect: 'no toggle' },
  reach: { intent: 'reach for something and come back', expect: 'no toggle' },
  face: { intent: 'touch face or scratch head', expect: 'no toggle' },
  shake: { intent: 'shake out the hand loosely', expect: 'no toggle' },
  type: { intent: 'pretend to type', expect: 'no toggle' },
};
const SETTLE_MOVE: Record<string, StepLabel> = {
  'slide-left': { intent: 'slide left', expect: 'cursor moves left' },
  'slide-right': { intent: 'slide right', expect: 'cursor moves right' },
  lift: { intent: 'lift hand and put down', expect: 'no click' },
  rotate: { intent: 'rotate wrist and back', expect: 'no click' },
  palm: { intent: 'put palm on desk', expect: 'no click' },
};

/** `prev` is the step before this one (a pause or a v3 sliding step reads differently after a move or a tap). */
export function describeStep(script: ScriptId, st: LabelFields, prev?: Partial<LabelFields>): StepLabel {
  const { kind, section, dir, click } = st;
  const side = dir > 0 ? 'right' : 'left';
  let r: StepLabel;
  switch (kind) {
    case 'click': {
      const how = section === 'soft' ? ' soft' : section === 'firm' ? ' firm' : section === 'light-pinky' ? ' light' : '';
      const when = section === 'while-moving' ? ' while sliding' : section.startsWith('settle-') ? ` (${waitOf(section)} s after stopping)` : '';
      r = { intent: `tap ${FINGER_OF[click as 'L' | 'R']}${how}${when}`, expect: BUTTON_OF[click as 'L' | 'R'] };
      break;
    }
    case 'move':
      if (script === 'panning') r = { intent: `slide ${side} 10 cm (${section.replace('-', ' ')})`, expect: `cursor moves ${side} ~10 cm` };
      else if (section === 'while-moving') {
        r = prev?.kind === 'click' ? { intent: 'keep sliding slowly', expect: `cursor keeps moving ${side}` }
          : { intent: `slide slowly ${side}`, expect: `cursor moves ${side}` };
      } else r = SETTLE_MOVE[motionOf(section)] ?? { intent: `move (${section})`, expect: 'unknown' };
      break;
    case 'still':
      if (section.startsWith('settle-')) r = { intent: `stop and hold still (${waitOf(section)} s)`, expect: 'cursor stops' };
      else if (section === 'intro') r = { intent: 'hold still and read the next part', expect: 'nothing' };
      else if (section === 'end') r = { intent: 'hold still (finishing)', expect: 'nothing' };
      else if (script === 'panning') r = { intent: section === 'start' ? 'hold still on the left mark' : 'rest on the left mark', expect: 'nothing' };
      else r = { intent: 'rest and keep the hand still', expect: 'nothing' };
      break;
    case 'gesture':
      r = { intent: section === 'in-use' ? 'do the on/off gesture right after pointing' : 'do the on/off gesture', expect: 'mouse toggles on/off' };
      break;
    case 'pause':
      if (script === 'toggle') r = { intent: 'hold still', expect: 'nothing' };
      else if (script === 'panning' && prev?.kind === 'move') r = { intent: `hold still on the ${prev.dir! > 0 ? 'right' : 'left'} mark`, expect: 'cursor stops' };
      else if (script === 'panning') r = { intent: 'hold still on the mark', expect: 'cursor stops' };
      else if (section === 'while-moving') r = { intent: 'stop and keep the hand still', expect: 'cursor stops' };
      else r = { intent: 'relax and keep the hand still', expect: 'no click' };
      break;
    case 'tilt':
      r = { intent: 'rock the wrist slowly with no sliding', expect: 'cursor stays put' };
      break;
    default:
      if (script === 'toggle') r = TOGGLE_NEG_LABEL[section] ?? { intent: `no-gesture motion (${section})`, expect: 'no toggle' };
      else r = NEG_LABEL[section] ?? { intent: `no-tap motion (${section})`, expect: 'no click' };
  }
  return { intent: r.intent.replace(/,/g, ' '), expect: r.expect.replace(/,/g, ' ') };
}

/** The step column of a segment line: the kind, plus its index for moves / clicks / no-tap motions. */
export function stepName(kind: StepKind, n: number): string {
  return kind === 'move' || kind === 'click' || kind === 'neg' || kind === 'gesture' ? `${kind} ${n}` : kind;
}

/** Labels for every step of a script, in order. */
export function scriptLabels(sc: GuideScript): StepLabel[] {
  return sc.steps.map((s, i) => describeStep(sc.id, s, sc.steps[i - 1]));
}

function step(p: Partial<GuideStep> & Pick<GuideStep, 'kind' | 'section' | 'seconds' | 'text'>): GuideStep {
  return { dir: 0, click: '', unit: 'move', n: 0, of: 0, ...p };
}

function makeScript(id: ScriptId, version: number, label: string, note: string, steps: GuideStep[]): GuideScript {
  const starts: number[] = [];
  let total = 0;
  for (const s of steps) { starts.push(total); total += s.seconds * 1000; }
  return { id, version, label, note, steps, starts, totalMs: total };
}

// ── panning v1 ──────────────────────────────────────────────────────────────
const SPEEDS: { name: string; move: number }[] = [
  { name: 'quick', move: 0.3 },
  { name: 'normal', move: 0.6 },
  { name: 'slow', move: 1.5 },
  { name: 'very-slow', move: 3.5 },
];
const MOVES_PER_SPEED = 6;
const PAUSE_S = 1.5;   // hold after every move
const REST_S = 4;      // extra still step after the last pause of each speed

function panningSteps(): GuideStep[] {
  const steps: GuideStep[] = [
    step({ kind: 'still', section: 'start', seconds: 5, text: 'Hold still on the LEFT mark' }),
  ];
  for (const sp of SPEEDS) {
    for (let m = 1; m <= MOVES_PER_SPEED; m++) {
      const dir: 1 | -1 = m % 2 === 1 ? 1 : -1;
      steps.push(step({ kind: 'move', section: sp.name, seconds: sp.move, dir, n: m, of: MOVES_PER_SPEED, text: dir > 0 ? 'Move RIGHT →' : '← Move LEFT' }));
      steps.push(step({ kind: 'pause', section: sp.name, seconds: PAUSE_S, n: m, of: MOVES_PER_SPEED, text: `Hold still on the ${dir > 0 ? 'RIGHT' : 'LEFT'} mark` }));
    }
    steps.push(step({ kind: 'still', section: sp.name, seconds: REST_S, n: MOVES_PER_SPEED, of: MOVES_PER_SPEED, text: 'Rest on the LEFT mark' }));
  }
  steps.push(step({ kind: 'tilt', section: 'tilt', seconds: 8, text: 'Rock your wrist slowly (left/right, up/down) — do NOT slide' }));
  steps.push(step({ kind: 'still', section: 'end', seconds: 5, text: 'Hold still — finishing' }));
  return steps;
}

// ── clicks v1 ───────────────────────────────────────────────────────────────
const CLICK_S = 1.0;
const CLICK_PAUSE_S = 1.5;
const CLICKS_PER_SECTION = 10;
const MIXED_CLICKS = 20;
const CLICK_TEXT: Record<'L' | 'R', string> = { L: 'TAP with INDEX finger (LEFT click)', R: 'TAP with PINKY finger (RIGHT click)' };
export const CLICK_BIG: Record<'L' | 'R', string> = { L: 'LEFT · INDEX', R: 'RIGHT · PINKY' };

/** Fixed-seed PRNG (mulberry32) so the mixed order is the same in every run. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clickSection(name: string, order: ('L' | 'R')[]): GuideStep[] {
  const out: GuideStep[] = [];
  order.forEach((c, i) => {
    out.push(step({ kind: 'click', section: name, seconds: CLICK_S, click: c, unit: 'click', n: i + 1, of: order.length, text: CLICK_TEXT[c] }));
    out.push(step({ kind: 'pause', section: name, seconds: CLICK_PAUSE_S, unit: 'click', n: i + 1, of: order.length, text: 'Relax, hand still' }));
  });
  out.push(step({ kind: 'still', section: name, seconds: REST_S, unit: 'click', n: order.length, of: order.length, text: 'Rest your hand still' }));
  return out;
}

function clicksSteps(): GuideStep[] {
  const left: ('L' | 'R')[] = Array(CLICKS_PER_SECTION).fill('L');
  const right: ('L' | 'R')[] = Array(CLICKS_PER_SECTION).fill('R');
  const mixed: ('L' | 'R')[] = [...Array(MIXED_CLICKS / 2).fill('L'), ...Array(MIXED_CLICKS / 2).fill('R')];
  const rnd = seededRandom(1);
  for (let i = mixed.length - 1; i > 0; i--) {  // Fisher–Yates
    const j = Math.floor(rnd() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return [
    step({ kind: 'still', section: 'start', seconds: 5, text: 'Rest your hand still' }),
    ...clickSection('left', left),
    ...clickSection('right', right),
    ...clickSection('mixed', mixed),
    step({ kind: 'still', section: 'end', seconds: 5, text: 'Hold still — finishing' }),
  ];
}


// ── clicks v2 ───────────────────────────────────────────────────────────────
// Adds what v1 lacks for training the tap/not-a-tap test and for soft taps: firm and soft index/pinky taps
// in shuffled order, and non-click motions labelled as negatives (guide_step "neg", the section names the
// motion). scripts/train-clicks.ts reads the labels from the CSV columns, so the order here is free to change.
const V2_FIRM = 20;      // firm taps, 10 L + 10 R shuffled
const V2_SOFT = 20;      // soft taps, 10 L + 10 R shuffled
const V2_NEG_N = 6;      // repeats of each non-click motion
const NEG_PAUSE_S = 1.5;
const NEG_MOTIONS: { section: string; seconds: number; text: string }[] = [
  { section: 'lift', seconds: 2, text: 'LIFT the whole hand about 5 cm and put it back down' },
  { section: 'slide', seconds: 1, text: 'SLIDE the hand about 10 cm across the desk' },
  { section: 'rotate', seconds: 2, text: 'ROTATE the wrist (roll left and right), no tap' },
  { section: 'palm', seconds: 1, text: 'Tap the desk once with the PALM (heel of the hand)' },
  { section: 'thumb', seconds: 1, text: 'Tap the desk once with the THUMB' },
  { section: 'otherfinger', seconds: 1, text: 'Tap the desk once with the MIDDLE or RING finger' },
];

function shuffledSides(n: number, seed: number): ('L' | 'R')[] {
  const order: ('L' | 'R')[] = [...Array(n / 2).fill('L'), ...Array(n / 2).fill('R')];
  const rnd = seededRandom(seed);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function negSection(m: { section: string; seconds: number; text: string }): GuideStep[] {
  const out: GuideStep[] = [];
  for (let k = 1; k <= V2_NEG_N; k++) {
    out.push(step({ kind: 'neg', section: m.section, seconds: m.seconds, n: k, of: V2_NEG_N, text: m.text }));
    out.push(step({ kind: 'pause', section: m.section, seconds: NEG_PAUSE_S, n: k, of: V2_NEG_N, text: 'Relax, hand still' }));
  }
  return out;
}

function clicks2Steps(): GuideStep[] {
  const soft = (steps: GuideStep[]): GuideStep[] =>
    steps.map(s => (s.kind === 'click' ? { ...s, text: `SOFT ${CLICK_TEXT[s.click as 'L' | 'R']}` } : s));
  return [
    step({ kind: 'still', section: 'start', seconds: 5, text: 'Rest your hand still' }),
    ...clickSection('firm', shuffledSides(V2_FIRM, 11)),
    ...soft(clickSection('soft', shuffledSides(V2_SOFT, 12))),
    ...NEG_MOTIONS.flatMap(negSection),
    step({ kind: 'still', section: 'rest', seconds: 8, text: 'Rest your hand still' }),
    step({ kind: 'still', section: 'end', seconds: 5, text: 'Hold still — finishing' }),
  ];
}

// ── clicks v3 ───────────────────────────────────────────────────────────────
// Real-use clicks: the tap comes shortly after a motion stops, or while moving. Labels (CSV columns):
//   guide_step  start/end/intro 'still'; 'move' = motion cue; 'still' = the stop wait; 'click' = the tap window (guide_click L/R);
//               'pause' = rest; 'neg' = no-tap motion (negative)
//   guide_section  settle-<motion>-<wait s> (section 1), while-moving, firm, soft, light-pinky, pan, move-stop
//   guide_move  item index within its section; guide_dir -1/+1 for slides
// The tap window starts after the motion step and the wait are over. Finger order is shuffled with a seed from the take number.
const V3_TAP_S = 1.2;
const V3_REST_S = 2.0;      // rest after a settle tap
const V3_ISO_REST_S = 2.0;  // rest after an isolated tap (so the next one comes after normal stillness)
const V3_WAITS = [0.3, 1, 3];
const V3_MOTIONS: { id: string; name: string; text: string; seconds: number; dir: 1 | -1 | 0 }[] = [
  { id: 'slide-left', name: 'slide left', text: 'Slide left', seconds: 1.0, dir: -1 },
  { id: 'slide-right', name: 'slide right', text: 'Slide right', seconds: 1.0, dir: 1 },
  { id: 'lift', name: 'lift and put down', text: 'Lift, put down', seconds: 1.2, dir: 0 },
  { id: 'rotate', name: 'rotate wrist and back', text: 'Rotate wrist, back', seconds: 1.2, dir: 0 },
  { id: 'palm', name: 'palm on desk', text: 'Palm on desk', seconds: 1.0, dir: 0 },
];
const V3_WHILE_N = 6;
const V3_SOFTFIRM_N = 12;
const V3_LIGHT_N = 6;
const V3_PAN_S = 20;
const V3_MOVESTOP_N = 5;
const V3_MOVESTOP_S = 2;
const FINGER: Record<'L' | 'R', string> = { L: 'index', R: 'pinky' };

function shuffled<T>(items: T[], seed: number): T[] {
  const a = [...items];
  const rnd = seededRandom(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function v3Intro(head: string, text: string): GuideStep {
  return step({ kind: 'still', section: 'intro', seconds: 3, head, text });
}

function clicks3Steps(take: number): GuideStep[] {
  const seed = (k: number): number => take * 100 + k;
  const out: GuideStep[] = [step({ kind: 'still', section: 'start', seconds: 3, text: 'Rest your hand still' })];

  // 1. move, stop, tap
  out.push(v3Intro('1 · MOVE, STOP, TAP', 'Move, stop, then tap when told'));
  const total1 = V3_MOTIONS.length * V3_WAITS.length * 2;
  let n = 0;
  for (const m of V3_MOTIONS) {
    for (const w of V3_WAITS) {
      const order = shuffled<'L' | 'R'>(['L', 'R'], seed(1 + n));
      for (const c of order) {
        n++;
        const section = `settle-${m.id}-${w}`;
        const head = `1 · ${m.name} · wait ${w} s · ${n} / ${total1}`;
        const base = { section, n, of: total1, head, unit: 'click' as const };
        out.push(step({ ...base, kind: 'move', seconds: m.seconds, dir: m.dir, noPace: true, text: m.text }));
        out.push(step({ ...base, kind: 'still', seconds: w, text: w < 0.5 ? 'Stop (tap right away)' : 'Stop' }));
        out.push(step({ ...base, kind: 'click', seconds: V3_TAP_S, click: c, text: `TAP ${FINGER[c]}`, big: `TAP ${FINGER[c]}` }));
        out.push(step({ ...base, kind: 'pause', seconds: V3_REST_S, text: 'Relax, hand still' }));
      }
    }
  }

  // 2. tap while moving: slow sweeps left/right, one tap cue in each
  out.push(v3Intro('2 · TAP WHILE MOVING', 'Keep sliding slowly, tap when told'));
  const sides = shuffled<'L' | 'R'>(['L', 'L', 'L', 'R', 'R', 'R'], seed(50));
  sides.forEach((c, k) => {
    const dir: 1 | -1 = k % 2 === 0 ? 1 : -1;
    const base = { section: 'while-moving', n: k + 1, of: V3_WHILE_N, dir, unit: 'click' as const, head: `2 · tap while moving · ${k + 1} / ${V3_WHILE_N}` };
    out.push(step({ ...base, kind: 'move', seconds: 1.2, noPace: true, text: dir > 0 ? 'Slide slowly right' : 'Slide slowly left' }));
    out.push(step({ ...base, kind: 'click', seconds: V3_TAP_S, click: c, text: `TAP ${FINGER[c]}, keep sliding`, big: `TAP ${FINGER[c]}` }));
    out.push(step({ ...base, kind: 'move', seconds: 0.8, noPace: true, text: 'Keep sliding' }));
  });
  out.push(step({ kind: 'pause', section: 'while-moving', seconds: V3_ISO_REST_S, unit: 'click', n: V3_WHILE_N, of: V3_WHILE_N, head: '2 · tap while moving', text: 'Stop, hand still' }));

  // 3. soft and firm, isolated taps
  out.push(v3Intro('3 · SOFT AND FIRM', 'Tap soft or firm as told'));
  const combos: { f: 'firm' | 'soft'; c: 'L' | 'R' }[] = [];
  for (const f of ['firm', 'soft'] as const) for (const c of ['L', 'R'] as const) for (let k = 0; k < V3_SOFTFIRM_N / 4; k++) combos.push({ f, c });
  shuffled(combos, seed(60)).forEach(({ f, c }, k) => {
    const base = { section: f, n: k + 1, of: V3_SOFTFIRM_N, unit: 'click' as const, head: `3 · ${f} · ${k + 1} / ${V3_SOFTFIRM_N}` };
    out.push(step({ ...base, kind: 'click', seconds: V3_TAP_S, click: c, text: `${f} TAP ${FINGER[c]}`, big: `${f} · TAP ${FINGER[c]}` }));
    out.push(step({ ...base, kind: 'pause', seconds: V3_ISO_REST_S, text: 'Relax, hand still' }));
  });

  // 4. light pinky
  out.push(v3Intro('4 · LIGHT PINKY', 'Pinky close to the desk, tap lightly'));
  for (let k = 1; k <= V3_LIGHT_N; k++) {
    const base = { section: 'light-pinky', n: k, of: V3_LIGHT_N, unit: 'click' as const, head: `4 · light pinky · ${k} / ${V3_LIGHT_N}` };
    out.push(step({ ...base, kind: 'click', seconds: V3_TAP_S, click: 'R', text: 'light TAP pinky', big: 'light · TAP pinky' }));
    out.push(step({ ...base, kind: 'pause', seconds: V3_ISO_REST_S, text: 'Relax, hand still' }));
  }

  // 5. no taps at all: normal panning, then move-and-stop
  out.push(v3Intro('5 · JUST PAN', 'No taps: pan, then move and stop'));
  out.push(step({ kind: 'neg', section: 'pan', seconds: V3_PAN_S, n: 1, of: 1, head: '5 · pan, no taps', text: 'Pan normally, NO taps' }));
  for (let k = 1; k <= V3_MOVESTOP_N; k++) {
    out.push(step({ kind: 'neg', section: 'move-stop', seconds: V3_MOVESTOP_S, n: k, of: V3_MOVESTOP_N, head: `5 · move, stop, no tap · ${k} / ${V3_MOVESTOP_N}`, text: 'Move to a spot and stop, NO tap' }));
  }

  out.push(step({ kind: 'still', section: 'end', seconds: 3, text: 'Hold still, finishing' }));
  return out;
}

// ── on/off gesture v1 ──
// Positives: the user's mouse activate/deactivate gesture, from rest and right after pointing (guide_step gesture,
// section rest / in-use). Negatives: everyday motions without it (guide_step neg, the section names the motion).
const TG_REST_N = 10;
const TG_REST_S = 2.5;
const TG_REST_PAUSE_S = 3;
const TG_USE_N = 6;
const TG_POINT_S = 3;
const TG_USE_S = 2.5;
const TG_USE_PAUSE_S = 2;
const TG_NEG_PAUSE_S = 2;
const TOGGLE_NEG_MOTIONS: { id: string; seconds: number; text: string }[] = [
  { id: 'pan', seconds: 20, text: 'Point around normally: swing and tilt, NO gesture' },
  { id: 'taps', seconds: 10, text: 'Tap index and pinky a few times (clicks)' },
  { id: 'scroll', seconds: 10, text: 'Twist your forearm to scroll, back and forth' },
  { id: 'desk', seconds: 5, text: 'Rest your hand flat on the desk' },
  { id: 'reach', seconds: 6, text: 'Reach for something and come back' },
  { id: 'face', seconds: 5, text: 'Touch your face or scratch your head' },
  { id: 'shake', seconds: 5, text: 'Shake out your hand loosely' },
  { id: 'type', seconds: 8, text: 'Pretend to type on a keyboard' },
];

function toggleSteps(): GuideStep[] {
  const out: GuideStep[] = [
    step({ kind: 'still', section: 'start', seconds: 5, text: 'Rest your hand still', head: 'GET READY' }),
    step({ kind: 'still', section: 'intro', seconds: 3, head: '1 · GESTURE FROM REST', text: 'Hold still, then do your on/off gesture when told' }),
  ];
  for (let k = 1; k <= TG_REST_N; k++) {
    const base = { section: 'rest', n: k, of: TG_REST_N, head: `1 · gesture from rest · ${k} / ${TG_REST_N}` };
    out.push(step({ ...base, kind: 'gesture', seconds: TG_REST_S, text: 'Do your ON/OFF gesture', big: 'GESTURE' }));
    out.push(step({ ...base, kind: 'pause', seconds: TG_REST_PAUSE_S, text: 'Hold still' }));
  }
  out.push(step({ kind: 'still', section: 'intro', seconds: 3, head: '2 · GESTURE WHILE USING', text: 'Point around, then do the gesture when told' }));
  for (let k = 1; k <= TG_USE_N; k++) {
    const head = `2 · gesture while using · ${k} / ${TG_USE_N}`;
    out.push(step({ kind: 'neg', section: 'point', seconds: TG_POINT_S, n: k, of: TG_USE_N, head, text: 'Point around normally (no gesture)' }));
    out.push(step({ kind: 'gesture', section: 'in-use', seconds: TG_USE_S, n: k, of: TG_USE_N, head, text: 'Do your ON/OFF gesture', big: 'GESTURE' }));
    out.push(step({ kind: 'pause', section: 'in-use', seconds: TG_USE_PAUSE_S, n: k, of: TG_USE_N, head, text: 'Hold still' }));
  }
  out.push(step({ kind: 'still', section: 'intro', seconds: 3, head: '3 · NO GESTURE', text: 'Everyday motions: do NOT do the gesture' }));
  TOGGLE_NEG_MOTIONS.forEach((m, i) => {
    const base = { section: m.id, n: i + 1, of: TOGGLE_NEG_MOTIONS.length, head: `3 · no gesture · ${i + 1} / ${TOGGLE_NEG_MOTIONS.length}` };
    out.push(step({ ...base, kind: 'neg', seconds: m.seconds, text: m.text }));
    out.push(step({ ...base, kind: 'pause', seconds: TG_NEG_PAUSE_S, text: 'Hold still' }));
  });
  out.push(step({ kind: 'still', section: 'end', seconds: 5, head: 'FINISHING', text: 'Hold still, finishing' }));
  return out;
}

/** The script for `id`; clicks v3 is built per take number (its shuffles are seeded by the take). */
export function scriptFor(id: ScriptId, take: number): GuideScript {
  return id === 'clicks3' ? buildClicks3(take) : GUIDE_SCRIPTS[id];
}

function buildClicks3(take: number): GuideScript {
  return makeScript('clicks3', 3, 'Clicks v3 (real use: tap after a move, while moving)',
    `# guide: clicks v3, tap ${V3_TAP_S} s after motion+wait: ${V3_MOTIONS.map(m => m.id).join('/')} x waits ${V3_WAITS.join('/')} s x L/R (fingers shuffled, seed ${take * 100}+), while-moving ${V3_WHILE_N}, firm/soft ${V3_SOFTFIRM_N}, light-pinky ${V3_LIGHT_N}, then no-tap negatives pan ${V3_PAN_S} s and move-stop x${V3_MOVESTOP_N} (guide_step neg); section settle-<motion>-<wait>`,
    clicks3Steps(take));
}

export const GUIDE_SCRIPTS: Record<ScriptId, GuideScript> = {
  panning: makeScript('panning', 1, 'Panning (L/R, 4 speeds)',
    `# guide: panning v1, 10 cm, moves ${SPEEDS.map(s => `${s.name} ${s.move}`).join('/')} s, pause ${PAUSE_S} s, rest ${REST_S} s`,
    panningSteps()),
  clicks: makeScript('clicks', 1, 'Clicks (index = left, pinky = right)',
    `# guide: clicks v1, hand still on the paper, tap ${CLICK_S} s, pause ${CLICK_PAUSE_S} s, rest ${REST_S} s, left ${CLICKS_PER_SECTION} L, right ${CLICKS_PER_SECTION} R, mixed ${MIXED_CLICKS / 2} L + ${MIXED_CLICKS / 2} R shuffled (seed 1)`,
    clicksSteps()),
  clicks2: makeScript('clicks2', 2, 'Clicks v2 (firm + soft taps, non-click motions)',
    `# guide: clicks v2, hand still on the paper, tap ${CLICK_S} s, pause ${CLICK_PAUSE_S} s, firm ${V2_FIRM} shuffled (seed 11), soft ${V2_SOFT} shuffled (seed 12), then non-click motions ${NEG_MOTIONS.map(m => m.section).join('/')} x${V2_NEG_N} labelled guide_step neg, rest 8 s`,
    clicks2Steps()),
  clicks3: buildClicks3(1),
  toggle: makeScript('toggle', 1, 'On/off gesture (activate / deactivate the mouse)',
    `# guide: toggle v1, gesture from rest x${TG_REST_N} (${TG_REST_S} s, pause ${TG_REST_PAUSE_S} s), gesture after pointing x${TG_USE_N} (point ${TG_POINT_S} s, gesture ${TG_USE_S} s, pause ${TG_USE_PAUSE_S} s), negatives ${TOGGLE_NEG_MOTIONS.map(m => m.id).join('/')} (guide_step neg), gesture steps are guide_step gesture with section rest or in-use`,
    toggleSteps()),
};

/** Index of the step active at `relMs` after the countdown ended, or -1 outside the script. */
function stepAt(sc: GuideScript, relMs: number): number {
  if (relMs < 0 || relMs >= sc.totalMs) return -1;
  let lo = 0, hi = sc.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sc.starts[mid] <= relMs) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function byId<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

export interface GuideHooks {
  /** Called when the countdown ends: start the CSV recording now, labelled with this script. */
  startRecording: (script: GuideScript) => void;
  /** Called when the script ends (aborted = false) or is stopped early (true): stop and save the CSV (no-op if not recording). */
  stopRecording: (aborted: boolean) => void;
}

interface Run {
  script: GuideScript;
  scriptStart: number;   // performance.now() when step 1 begins
  end: number;           // performance.now() when the script ends
  recording: boolean;
  raf: number;
  timers: number[];
  master: GainNode | null;
}

interface View {
  panel: 'count' | 'move' | 'pause' | 'tilt' | 'clickL' | 'clickR' | 'gesture';
  head: string;
  text: string;
  time: number;          // seconds left in the current step
  next: string;
  pace: number | null;   // 0..1 position of the pacing dot, null when not a move
  overall: number;       // 0..1 of the whole script
}

function panelOf(s: GuideStep): View['panel'] {
  if (s.kind === 'click') return s.click === 'L' ? 'clickL' : 'clickR';
  if (s.kind === 'gesture') return 'gesture';
  if (s.kind === 'move') return 'move';
  if (s.kind === 'tilt' || s.kind === 'neg') return 'tilt';
  return 'pause';
}

function headLabel(s: GuideStep): string {
  if (s.head) return s.head;
  const sec = s.section.toUpperCase();
  const unit = s.unit;
  if (s.kind === 'move' || s.kind === 'click' || s.kind === 'neg' || s.kind === 'gesture') return `${sec} · ${s.kind === 'neg' ? 'no tap' : unit} ${s.n} / ${s.of}`;
  if (s.kind === 'pause') return `${sec} · pause after ${unit} ${s.n} / ${s.of}`;
  if (s.kind === 'still' && s.section !== 'start' && s.section !== 'end') return `${sec} · rest`;
  return sec;
}

function beep(ctx: AudioContext, dest: AudioNode, at: number, freq: number, ms: number, peak = 0.35): void {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  const d = ms / 1000;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + 0.005);
  g.gain.setValueAtTime(peak, at + Math.max(0.006, d - 0.01));
  g.gain.linearRampToValueAtTime(0, at + d);
  osc.connect(g).connect(dest);
  osc.start(at);
  osc.stop(at + d + 0.01);
}

/** Pitch of the beep at the start of a step: high for panning moves, L/R pitches for clicks, low otherwise. */
function beepFreq(s: GuideStep): number {
  if (s.kind === 'click') return s.click === 'L' ? 990 : 660;
  if (s.kind === 'gesture') return 1200;
  if (s.kind === 'neg') return 523;
  return s.kind === 'move' ? 880 : 440;
}

export class PanningGuide {
  private run: Run | null = null;
  private audio: AudioContext | null = null;
  private available = false;
  private last: Record<string, string> = {};
  private readonly hooks: GuideHooks;
  private readonly btn = byId<HTMLButtonElement>('guideBtn');
  private readonly select = byId<HTMLSelectElement>('guideScript');
  private readonly sound = byId<HTMLInputElement>('guideSound');
  private readonly overlay = byId<HTMLElement>('guideOverlay');
  private readonly panel = byId<HTMLElement>('guidePanel');
  private readonly head = byId<HTMLElement>('guideHead');
  private readonly text = byId<HTMLElement>('guideText');
  private readonly time = byId<HTMLElement>('guideTime');
  private readonly pace = byId<HTMLElement>('guidePace');
  private readonly dot = byId<HTMLElement>('guideDot');
  private readonly next = byId<HTMLElement>('guideNext');
  private readonly bar = byId<HTMLElement>('guideBar');
  private readonly stopBtn = byId<HTMLButtonElement>('guideStop');
  private readonly takeInfo = byId<HTMLElement>('guideTake');
  private readonly takeReset = byId<HTMLButtonElement>('guideTakeReset');

  constructor(hooks: GuideHooks) {
    this.hooks = hooks;
    this.btn.addEventListener('click', () => { if (this.run) this.abort(); else this.start(); });
    this.stopBtn.addEventListener('click', () => this.abort());
    this.sound.addEventListener('change', () => {
      if (this.run?.master) this.run.master.gain.value = this.sound.checked ? 1 : 0;
    });
    this.select.addEventListener('change', () => this.refreshTakes());
    this.takeReset.addEventListener('click', () => {
      for (const id of Object.keys(GUIDE_SCRIPTS) as ScriptId[]) storeTake(id, 1);
      this.refreshTakes();
    });
    this.refreshTakes();
  }

  /** Shows the next take number of the selected script. */
  refreshTakes(): void {
    const id = this.select.value as ScriptId;
    this.takeInfo.textContent = `next: take ${String(nextTake(id)).padStart(2, '0')}`;
    this.takeReset.disabled = this.run !== null;
  }

  /** The script that the Start button would run now. */
  get selected(): GuideScript {
    return GUIDE_SCRIPTS[(this.select.value as ScriptId)] ?? GUIDE_SCRIPTS.panning;
  }

  get running(): boolean { return this.run !== null; }

  /** Enables the button only while the live IMU is connected (a run in progress keeps it enabled). */
  setAvailable(ok: boolean): void {
    this.available = ok;
    this.btn.disabled = !ok && !this.run;
  }

  /** Starts the countdown of the selected script; recording and the script begin when it ends. Must run from a click (AudioContext). */
  start(): void {
    if (this.run || !this.available) return;
    const sel = this.selected;
    const script = scriptFor(sel.id, nextTake(sel.id));
    const t0 = performance.now();
    const r: Run = {
      script,
      scriptStart: t0 + COUNTDOWN_S * 1000,
      end: t0 + COUNTDOWN_S * 1000 + script.totalMs,
      recording: false, raf: 0, timers: [], master: null,
    };
    this.run = r;
    this.last = {};
    this.scheduleSounds(r, t0);
    r.timers.push(window.setTimeout(() => this.beginRecording(), r.scriptStart - performance.now()));
    r.timers.push(window.setTimeout(() => this.finish(false), r.end - performance.now()));
    this.overlay.classList.remove('hidden');
    this.btn.textContent = '■ Stop guide';
    this.btn.classList.add('recording');
    this.btn.disabled = false;
    this.select.disabled = true;
    this.refreshTakes();
    r.raf = requestAnimationFrame(this.frame);
  }

  /** Ends the run now: stops recording, saves the CSV and closes the overlay. */
  abort(): void { this.finish(true); }

  /** Label for a sample processed at `now` (performance.now()): index into the running script's steps, or -1. */
  stepIndexAt(now: number): number {
    const r = this.run;
    if (!r || now < r.scriptStart || now >= r.end) return -1;
    return stepAt(r.script, now - r.scriptStart);
  }

  private scheduleSounds(r: Run, t0: number): void {
    try {
      this.audio ??= new AudioContext();
      void this.audio.resume();
      const ctx = this.audio;
      const master = ctx.createGain();
      master.gain.value = this.sound.checked ? 1 : 0;
      master.connect(ctx.destination);
      r.master = master;
      // times are scheduled on the audio clock, so they don't drift with the display
      const at = (ms: number) => ctx.currentTime + (t0 + ms - performance.now()) / 1000;
      for (let k = 0; k < COUNTDOWN_S; k++) beep(ctx, master, at(k * 1000), 1000, 40, 0.25);
      r.script.steps.forEach((s, i) => {
        beep(ctx, master, at(COUNTDOWN_S * 1000 + r.script.starts[i]), beepFreq(s), 80);
      });
    } catch {
      /* no audio available: the guide still runs silently */
    }
  }

  private beginRecording(): void {
    const r = this.run;
    if (!r || r.recording) return;
    r.recording = true;
    this.hooks.startRecording(r.script);
  }

  private finish(aborted: boolean): void {
    const r = this.run;
    if (!r) return;
    this.run = null; // cleared first: the stop hook may call back into the recorder
    cancelAnimationFrame(r.raf);
    r.timers.forEach(t => clearTimeout(t));
    r.master?.disconnect(); // drops any beeps still queued for this run
    this.overlay.classList.add('hidden');
    this.btn.textContent = 'Start guided';
    this.btn.classList.remove('recording');
    this.btn.disabled = !this.available;
    this.select.disabled = false;
    this.refreshTakes();
    this.hooks.stopRecording(aborted);
  }

  private frame = (): void => {
    const r = this.run;
    if (!r) return;
    this.render(r, performance.now());
    r.raf = requestAnimationFrame(this.frame);
  };

  private render(r: Run, now: number): void {
    const sc = r.script;
    if (now < r.scriptStart) {
      this.show({
        panel: 'count', head: 'GET READY', text: 'Get ready', time: (r.scriptStart - now) / 1000,
        next: `Next: ${sc.steps[0].text}`, pace: null, overall: 0,
      });
      return;
    }
    const rel = now - r.scriptStart;
    const i = stepAt(sc, rel);
    if (i < 0) return; // the end timer finishes the run
    const s = sc.steps[i];
    const inStep = rel - sc.starts[i];
    const stepMs = s.seconds * 1000;
    const p = Math.min(1, inStep / stepMs);
    const isClick = s.kind === 'click';
    this.show({
      panel: panelOf(s),
      head: headLabel(s),
      text: s.kind === 'gesture' ? s.big ?? 'GESTURE' : isClick ? s.big ?? `${s.section === 'soft' ? 'SOFT · ' : ''}${CLICK_BIG[s.click as 'L' | 'R']}` : s.text,
      time: (stepMs - inStep) / 1000,
      next: `Next: ${i + 1 < sc.steps.length ? sc.steps[i + 1].text : 'end of script'}`,
      pace: s.kind === 'move' && !s.noPace ? (s.dir > 0 ? p : 1 - p) : null,
      overall: rel / sc.totalMs,
    });
  }

  /** Writes only what changed since the last frame. */
  private show(v: View): void {
    this.put('panel', `guide-panel ${v.panel}`, t => { this.panel.className = t; });
    this.put('head', v.head, t => { this.head.textContent = t; });
    this.put('text', v.text, t => { this.text.textContent = t; });
    this.put('time', `${Math.max(0, v.time).toFixed(1)} s`, t => { this.time.textContent = t; });
    this.put('next', v.next, t => { this.next.textContent = t; });
    this.put('pace', v.pace === null ? 'hide' : 'show', t => this.pace.classList.toggle('hidden', t === 'hide'));
    if (v.pace !== null) this.put('dot', `${(v.pace * 100).toFixed(2)}%`, t => { this.dot.style.left = t; });
    this.put('bar', `${(Math.min(1, v.overall) * 100).toFixed(2)}%`, t => { this.bar.style.width = t; });
  }

  private put(key: string, value: string, apply: (v: string) => void): void {
    if (this.last[key] === value) return;
    this.last[key] = value;
    apply(value);
  }
}
