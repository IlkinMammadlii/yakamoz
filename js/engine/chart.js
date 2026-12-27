// Turns an analysis into a playable chart for one level.
//
// Rules that keep it honest to the song:
//  * a tile only ever sits on something audible; nothing is placed on an empty grid line
//  * while somebody sings, the voice leads and the band only fills in
//  * quiet passages get fewer tiles, big moments get more
//  * long sung notes become long tiles that end when the voice ends
//  * lanes follow the melody: up in pitch is to the right
import { clamp, percentile, mulberry } from './util.js';
import { CURVE_RATE } from './mood.js';

export const LEVELS = {
  calm:  { nps: 1.05, tie: 1, gap: 0.42, soft: 0.70, hole: 3.0, band: 0.35, hold: 0.62, holdShare: 0.42, over: 0,    doubles: 0,    fall: 2.1 },
  flow:  { nps: 1.75, tie: 0.9, gap: 0.27, soft: 0.45, hole: 2.4, band: 0.50, hold: 0.55, holdShare: 0.36, over: 0,    doubles: 0.02, fall: 1.75 },
  wave:  { nps: 2.60, tie: 0.65, gap: 0.18, soft: 0.32, hole: 1.9, band: 0.72, hold: 0.50, holdShare: 0.32, over: 0.30, doubles: 0.05, fall: 1.45 },
  storm: { nps: 3.80, tie: 0.4, gap: 0.13, soft: 0.22, hole: 1.5, band: 0.90, hold: 0.45, holdShare: 0.28, over: 0.22, doubles: 0.09, fall: 1.2 },
};
export const LANES = 4;

export function makeChart(a, levelName, seed = 1) {
  const cfg = LEVELS[levelName], ev = scoreEvents(a, cfg);
  if (!ev.length) return { level: levelName, notes: [], fall: cfg.fall };
  // Every tile has a "price". It is searched for each stretch of the song on its own, so that
  // a quiet verse keeps its share next to a loud chorus. It never goes below a floor: sparse
  // music gets fewer tiles, not weak ones.
  const want = targets(a, ev, cfg), n = want.length, P = new Float64Array(n).fill(0.7);
  const price = t => { const x = clamp(t / STRETCH - 0.5, 0, n - 1), k = Math.min(n - 1, Math.floor(x)), f = x - k; return P[k] * (1 - f) + P[Math.min(n - 1, k + 1)] * f; };
  let chosen = [];
  for (let i = 0; i < 18; i++) {
    chosen = select(ev, a, cfg, price);
    const got = new Float64Array(n); for (const j of chosen) got[Math.min(n - 1, Math.floor(ev[j].t / STRETCH))]++;
    // Below 0.5 only where a stretch with audible notes would otherwise stay empty.
    if (i < 17) for (let k = 0; k < n; k++) P[k] = clamp(P[k] + clamp((got[k] - want[k]) / Math.max(4, want[k]), -1, 1) * 0.5 * 0.86 ** i, got[k] < 1 && want[k] >= 1 ? 0.3 : Math.min(0.5, P[k]), 2);
  }
  let notes = addHolds(chosen.map(i => ev[i]), ev, a, cfg);
  notes = addDoubles(assignLanes(notes, seed), a, cfg);
  return { level: levelName, fall: cfg.fall, notes };
}

// Quiet is not silent: where something is heard, a soft verse still counts a little.
const feltAt = (a, t) => Math.max(0.3, curveAt(a, t));
const curveAt = (a, t) => a.curve[clamp(Math.round(t * CURVE_RATE), 0, a.curve.length - 1)] ?? 0;

function scoreEvents(a, cfg) {
  const src = a.events.filter(e => e.t > 0.4 && e.t < a.duration - 0.25), n = src.length;
  // 0..1: is somebody singing (or a solo instrument leading) around this moment?
  const lead = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i; j >= 0 && src[i].t - src[j].t < 4; j--) {
      const e = src[j]; if (e.v < 0.2) continue;
      if (e.e > src[i].t - 0.25) { s = 1; break; }
      s = Math.max(s, 1 - (src[i].t - Math.max(e.t, e.e)) / 1.2);
    }
    lead[i] = clamp(s, 0, 1);
  }
  // A weak stir inside a note that is still being held (vibrato, a slide) is not a new note:
  // the long tile that began at the real start should carry on through it.
  const tie = new Float32Array(n); let last = null;
  src.forEach((e, i) => { if (e.v < 0.2) return; if (last && e.t - last.e < 0.1 && !e.p) tie[i] = clamp((0.75 - e.v) / 0.35, 0, 1) * (1 - clamp(e.h / 0.8, 0, 1)); last = e; });
  let k = 0;
  return src.map((e, i) => {
    while (k + 1 < a.beats.length && a.beats[k + 1] <= e.t) k++;
    let grid = 0;
    if (a.beats.length > 2 && e.t >= a.beats[0] - 0.05) {
      const b0 = a.beats[k], L = (a.beats[k + 1] ?? b0 + (b0 - (a.beats[k - 1] ?? b0 - 0.6))) - b0;
      const ph = (e.t - b0) / (L || 0.6), d = x => Math.max(0, 1 - Math.abs(ph - x) * L / 0.06);
      grid = (a.beatConf[k] ?? 0) * Math.max(d(0), d(1), 0.45 * d(0.5));
    }
    const voice = Math.min(1, e.v), hit = Math.min(1, e.h) * (1 - (1 - cfg.band) * lead[i]);
    const value = Math.max(voice, hit) + 0.35 * Math.min(voice, hit) + 0.28 * grid * (0.3 + hit) + 0.18 * clamp(e.l, 0, 1.2)
      + 0.9 * e.p * Math.min(1, voice * 2) - 0.45 * cfg.tie * tie[i];
    return { ...e, i, lead: lead[i], grid, value };
  });
}

const STRETCH = 9; // seconds

// How many tiles each stretch should have: more where the song is more intense.
function targets(a, ev, cfg) {
  const out = new Float64Array(Math.max(1, Math.ceil(a.duration / STRETCH)));
  // Songs with few audible notes get fewer tiles rather than weak ones.
  const rich = clamp(ev.reduce((s, e) => s + Math.min(1, e.value), 0) / Math.max(20, a.duration) / 2.2, 0.35, 1.25);
  a.curve.forEach((c, i) => { if (c > 0.03) out[Math.min(out.length - 1, Math.floor(i / CURVE_RATE / STRETCH))] += ((0.55 + 0.75 * c) / CURVE_RATE) * cfg.nps * rich ** 0.6; });
  // Where notes are clearly heard there are some tiles, however soft the passage is.
  const heard = new Float64Array(out.length); for (const e of ev) if (e.value > 0.5) heard[Math.min(out.length - 1, Math.floor(e.t / STRETCH))]++;
  return out.map((x, i) => Math.max(x, Math.min(heard[i], 0.4 * STRETCH * cfg.nps * rich ** 0.6)));
}

// Best subset by dynamic programming: total value, minus a price per tile, minus the cost of
// gaps that are uncomfortably short or leave audible music without tiles.
function select(ev, a, cfg, price) {
  const n = ev.length, best = new Float64Array(n), from = new Int32Array(n).fill(-1);
  // A sung note that goes on keeps the gap after it filled: it becomes a long tile.
  const tail = Float64Array.from(ev, e => e.t), chain = Float64Array.from(tail);
  for (let i = n - 1, next = -1; i >= 0; i--) {
    if (ev[i].v < 0.2) continue;
    const from = ev[i].t, end = next >= 0 && ev[next].t - ev[i].e < 0.12 ? Math.max(ev[i].e, chain[next]) : ev[i].e;
    chain[i] = end; next = i;
    tail[i] = ev[i].v >= 0.25 && end - from >= cfg.hold ? end : from; // only if it can become a long tile
  }
  const gain = i => ev[i].value - price(ev[i].t) * (1.32 - 0.62 * feltAt(a, ev[i].t));
  const lead = new Int32Array(n); // best chain that ends at or before each event
  let end = 0;
  for (let i = 0; i < n; i++) {
    let top = 0, arg = -1;
    for (let j = i - 1; j >= 0; j--) {
      const g = ev[i].t - ev[j].t;
      if (g < cfg.gap) continue;
      let c = best[j];
      if (g < cfg.soft) c -= 0.22 * (cfg.soft - g) / (cfg.soft - cfg.gap);
      const empty = ev[i].t - Math.min(Math.max(tail[j], ev[j].t), ev[j].t + 5);
      if (empty > cfg.hole) c -= 0.3 * Math.min(4, empty - cfg.hole) * feltAt(a, ev[j].t + g / 2);
      if (c > top || arg < 0) { top = c; arg = j; }
      if (g > cfg.hole + 9) { // further back only the best chain matters: the cost of the gap no longer grows
        const q = lead[j], d = best[q] - 1.2 * feltAt(a, (ev[i].t + ev[q].t) / 2);
        if (d > top) { top = d; arg = q; }
        break;
      }
    }
    best[i] = gain(i) + (arg >= 0 ? Math.max(top, 0) : 0);
    from[i] = arg >= 0 && top > 0 ? arg : -1;
    if (best[i] >= best[end]) end = i;
    lead[i] = end;
  }
  const out = [];
  for (let i = end; i >= 0; i = from[i]) out.push(i);
  return out.reverse();
}

function addHolds(sel, all, a, cfg) {
  // How long does the voice carry on from each chosen note, through notes that were left out?
  const cand = [];
  const notes = sel.map((e, k) => {
    const note = { t: e.t, end: 0, v: e.v, h: e.h, lo: e.lo, m: e.v >= 0.2 ? e.m : null, value: e.value, grid: e.grid };
    if (e.v < 0.25) return note;
    const nextVoice = sel.slice(k + 1, k + 30).find(x => x.v >= 0.2)?.t ?? Infinity;
    let end = e.e;
    for (let j = e.i + 1; j < all.length && all[j].t < Math.min(nextVoice, e.t + 6); j++) {
      const x = all[j];
      if (x.v < 0.2) continue;
      if (x.t - end > 0.12) break;
      end = Math.max(end, x.e);
    }
    end = Math.min(end, nextVoice - 0.16, e.t + 6, a.duration - 0.05);
    if (end - e.t >= cfg.hold) { note.voiceEnd = end; cand.push(note); }
    return note;
  });
  cand.sort((x, y) => (y.voiceEnd - y.t) - (x.voiceEnd - x.t));
  const limit = Math.round(notes.length * cfg.holdShare);
  for (const x of cand.slice(0, limit)) x.end = x.voiceEnd;
  // Resolve band tiles that fall inside a hold.
  const out = [];
  let open = null, lastInside = -9;
  for (const x of notes) {
    if (open && x.t < open.end + 0.1) {
      if (x.m !== null) { open.end = Math.min(open.end, x.t - 0.14); if (open.end - open.t < cfg.hold * 0.8) open.end = 0; }
      else {
        const ok = cfg.over && x.t - open.t > 0.25 && open.end - x.t > 0.1 && x.t - Math.max(lastInside, open.t) >= cfg.over;
        if (!ok) continue; // the long tile already carries this moment
        lastInside = x.t; x.inside = true;
      }
    }
    if (x.end) open = x;
    out.push(x);
  }
  return out;
}

function assignLanes(notes, seed) {
  const rnd = mulberry(seed), n = notes.length;
  if (!n) return notes;
  // Where the note lies between the lowest and highest pitch of its surroundings.
  const x = notes.map((a, i) => {
    if (a.m === null) return null;
    const near = [];
    for (let j = i; j >= 0 && a.t - notes[j].t < 9; j--) if (notes[j].m !== null) near.push(notes[j].m);
    for (let j = i + 1; j < n && notes[j].t - a.t < 9; j++) if (notes[j].m !== null) near.push(notes[j].m);
    let lo = percentile(near, 0.08), hi = percentile(near, 0.92);
    if (hi - lo < 5) { const c = (hi + lo) / 2; lo = c - 2.5; hi = c + 2.5; }
    return clamp((a.m - lo) / (hi - lo), 0, 1) * (LANES - 1);
  });
  const cost = new Float64Array(n * LANES), back = new Int8Array(n * LANES);
  for (let i = 0; i < n; i++) {
    const a = notes[i], p = i ? notes[i - 1] : null, gap = p ? a.t - p.t : 9;
    const hold = holdAt(notes, i);
    for (let l = 0; l < LANES; l++) {
      let own = 0.12 * rnd();
      if (x[i] !== null) own += 0.4 * (l - x[i]) ** 2;
      else if (a.lo > 0.8) own += l === 0 || l === 3 ? 0.25 : 0;
      let top = Infinity, arg = 0;
      for (let q = 0; q < LANES; q++) {
        let c = i ? cost[(i - 1) * LANES + q] : 0;
        if (p) {
          if (q === l) c += gap < 0.3 ? 4 : gap < 0.55 ? 0.9 : x[i] !== null && x[i - 1] !== null && Math.abs(a.m - p.m) < 0.6 ? 0 : 0.35;
          if (x[i] !== null && x[i - 1] !== null && gap < 1.6) {
            const d = a.m - p.m;
            if (Math.abs(d) > 0.8 && Math.sign(l - q) !== Math.sign(d)) c += l === q ? 0.5 : 1.1;
          }
          if (gap < 0.25) c += 0.12 * Math.abs(l - q);
          if (p.end && p.end > a.t - 0.12 && q === l) c += 50;
          // a tap while holding belongs to the other hand
          if (hold === i - 1 && (q < 2) === (l < 2)) c += 1.2;
        }
        if (c < top) { top = c; arg = q; }
      }
      cost[i * LANES + l] = top + own; back[i * LANES + l] = arg;
    }
  }
  let l = 0;
  for (let q = 1; q < LANES; q++) if (cost[(n - 1) * LANES + q] < cost[(n - 1) * LANES + l]) l = q;
  for (let i = n - 1; i >= 0; i--) { notes[i].lane = l; l = back[i * LANES + l]; }
  // Several taps can fall inside one hold; the path above only sees the direct neighbour.
  let open = null;
  for (let i = 0; i < n; i++) {
    const a = notes[i];
    if (open && a.t < open.end + 0.12 && a.lane === open.lane) {
      const prev = notes[i - 1], opts = [0, 1, 2, 3].filter(q => q !== open.lane && (prev === open || q !== prev.lane || a.t - prev.t > 0.3));
      a.lane = opts.sort((p, q) => Math.abs(q - open.lane) - Math.abs(p - open.lane))[0];
    }
    if (a.end) open = a;
  }
  return notes;
}

function holdAt(notes, i) {
  for (let j = i - 1; j >= 0 && j > i - 12; j--) if (notes[j].end) return notes[j].end > notes[i].t ? j : -1;
  return -1;
}

function addDoubles(notes, a, cfg) {
  const out = notes.map(x => ({
    t: Math.round(x.t * 1000) / 1000, lane: x.lane,
    ...(x.end ? { end: Math.round(x.end * 1000) / 1000 } : {}), ...(x.m !== null ? { voice: 1 } : {}),
  }));
  if (!cfg.doubles) return out;
  const want = Math.round(notes.length * cfg.doubles), free = i => {
    const g0 = i ? notes[i].t - notes[i - 1].t : 9, g1 = i + 1 < notes.length ? notes[i + 1].t - notes[i].t : 9;
    return Math.min(g0, g1) > Math.max(0.3, cfg.gap * 1.7) && !notes[i].inside && !notes.slice(Math.max(0, i - 40), i).some(x => x.end > notes[i].t - 0.2);
  };
  const near = t => a.moments.reduce((m, x) => Math.max(m, Math.abs(x.t - t) < 1.5 ? x.size : 0), 0);
  const rank = notes.map((x, i) => ({ i, s: Math.min(1.2, x.h) + 0.5 * Math.min(1.5, x.lo) + 0.4 * x.grid + 0.6 * near(x.t) + 0.4 * curveAt(a, x.t) }))
    .filter(r => free(r.i) && r.s > 1.5).sort((p, q) => q.s - p.s).slice(0, want);
  for (const { i } of rank) out[i].extra = notes[i].lane < 2 ? notes[i].lane + 2 : notes[i].lane - 2;
  const all = [];
  for (const { extra, ...x } of out) {
    all.push(x);
    if (extra !== undefined) { all.push({ t: x.t, lane: extra, pair: 1 }); x.pair = 1; }
  }
  return all;
}
