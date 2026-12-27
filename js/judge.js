// The rules of play, free of any drawing or audio so that they can be tested on their own.
// All times are song seconds as the player hears them.
export const WINDOWS = { perfect: 0.055, great: 0.1, good: 0.155 };
export const WORTH = { perfect: 1, great: 0.75, good: 0.45, miss: 0 };
// Relaxed: the tile is the target, not a moment. Every tapped tile is worth nearly everything,
// a tap on the beat a little more; a tile is only missed once it has left the screen.
const EASY = { perfect: 1, great: 0.9 }, ON_BEAT = 0.1001;
const NEAR = 0.3; // relaxed: a tap in the lane but beside the tile takes a tile this close to its beat
const RELEASE_GRACE = 0.2;
const DELIVERY = 0.07; // a touch can reach the page a few frames after the finger landed

export class Judge {
  constructor(notes, { strict = false, late = NEAR, onEvent = () => {} } = {}) {
    this.notes = notes.map((n, i) => ({ ...n, i, state: 0, grade: null, err: 0, held: 0, pointer: null }));
    this.head = 0;             // everything before this index is finished
    this.strict = strict; this.onEvent = onEvent; this.late = strict ? WINDOWS.good : Math.max(NEAR, late); this.worth = strict ? WORTH : EASY; this.loose = 0;
    this.combo = 0; this.maxCombo = 0; this.energy = 1; this.failed = false;
    this.counts = { perfect: 0, great: 0, good: 0, miss: 0 };
    this.errors = [];          // signed timing errors in seconds, + means late
    this.weight = this.notes.reduce((a, n) => a + (n.end ? 1.5 : 1), 0) || 1;
    this.points = 0; this.lastT = -Infinity;
  }

  get score() {
    const n = this.notes.length || 1;
    return Math.round(900000 * (this.points / this.weight) + 100000 * (this.maxCombo / n));
  }
  get accuracy() {
    let done = 0, got = 0;
    for (const n of this.notes) if (n.grade) { done++; got += this.worth[n.grade] ?? 0; }
    return done ? got / done : 1;
  }

  // A finger lands. xFrac: 0..1 across the lane, used to forgive taps near a lane border.
  // under: the tile the finger touched on the screen. In relaxed play it counts wherever it is.
  press(lane, t, pointer, xFrac = 0.5, under = null) {
    this.advance(t - this.late);
    if (this.failed) return null;
    if (this.strict || under?.state !== 0) under = null;
    let best = under || this.find(lane, t, this.strict ? WINDOWS.good : NEAR);
    if (!best) {
      const side = xFrac < 0.22 ? lane - 1 : xFrac > 0.78 ? lane + 1 : -1;
      if (side >= 0) best = this.find(side, t);
    }
    if (!best) {
      this.onEvent({ type: 'empty', lane, t });
      if (this.strict) this.drain(0.015);
      return null;
    }
    const err = t - best.t, a = Math.abs(err), loose = a > WINDOWS.good;
    const grade = !this.strict ? (a <= ON_BEAT ? 'perfect' : 'great') : a <= WINDOWS.perfect ? 'perfect' : a <= WINDOWS.great ? 'great' : 'good';
    best.grade = grade; best.err = err; best.loose = loose; if (loose) this.loose++; else this.errors.push(err); // loose taps say nothing about the timing
    this.counts[grade]++; this.points += this.worth[grade];
    this.combo++; this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.energy = Math.min(1, this.energy + (grade === 'perfect' ? 0.02 : 0.01));
    if (best.end) { best.state = 1; best.pointer = pointer; best.from = this.strict ? Math.max(t, best.t) : t; best.to = best.end + (this.strict ? 0 : err); } // relaxed: it stays where it was tapped until its end passes the finger
    else best.state = 2;
    this.onEvent({ type: 'hit', note: best, grade, err, t, touched: best === under });
    return best;
  }

  release(pointer, t) {
    if (this.failed) return;
    for (const n of this.active()) if (n.state === 1 && n.pointer === pointer) this.finishHold(n, t);
  }

  // Lets time pass: misses what was not tapped and completes held notes.
  update(t) {
    this.advance(t - this.late - DELIVERY);
    if (this.failed) return;
    for (const n of this.active()) if (n.state === 1 && t >= n.to) this.finishHold(n, n.to);
  }

  advance(limit) {
    const N = this.notes;
    for (let i = this.head; i < N.length && N[i].t < limit && !this.failed; i++) {
      const n = N[i];
      if (n.state !== 0) continue;
      n.state = 3; n.grade = 'miss'; this.counts.miss++; this.combo = 0;
      if (this.strict) this.drain(0.09);
      this.onEvent({ type: 'miss', note: n, t: limit });
    }
    while (this.head < N.length && N[this.head].state >= 2) this.head++;
  }

  finishHold(n, t) {
    if (this.failed) return;
    const len = n.end - n.t, held = t >= n.to - RELEASE_GRACE ? 1 : Math.max(0, Math.min(1, (t - (n.from ?? n.t)) / len));
    n.held = held; n.state = 2; n.pointer = null; n.releasedAt = t;
    this.points += 0.5 * held;
    if (held < 0.5 && this.strict) this.combo = 0;
    this.onEvent({ type: 'holdEnd', note: n, held, t });
  }

  *active() {
    for (let i = this.head; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.state === 1) yield n;
    }
  }

  // The tile this tap belongs to: the closest one in the lane, but an earlier tile that is
  // still open wins if it is nearly as close, so fast repeats are never eaten out of order.
  find(lane, t, reach = WINDOWS.good) {
    let best = null, bd = reach;
    for (let i = this.head; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.t > t + reach) break;
      if (n.lane !== lane || n.state !== 0) continue;
      const d = Math.abs(n.t - t);
      if (d <= bd && (!best || d < bd - 0.03)) { best = n; bd = d; }
    }
    return best;
  }

  drain(x) {
    this.energy = Math.max(0, this.energy - x);
    if (this.energy <= 0 && !this.failed) { this.failed = true; this.onEvent({ type: 'fail' }); }
  }

  get finished() { return this.head >= this.notes.length; }

  result() {
    const e = [...this.errors].sort((a, b) => a - b), med = e.length ? e[e.length >> 1] : 0;
    const spread = e.length ? e.map(x => Math.abs(x - med)).sort((a, b) => a - b)[e.length >> 1] : 0;
    const share = this.points / this.weight;
    const lights = share >= 0.95 ? 5 : share >= 0.87 ? 4 : share >= 0.74 ? 3 : share >= 0.55 ? 2 : share >= 0.3 ? 1 : 0;
    return { score: this.score, accuracy: share, maxCombo: this.maxCombo, counts: { ...this.counts }, total: this.notes.length, medianError: med, spread, lights, failed: this.failed };
  }
}
