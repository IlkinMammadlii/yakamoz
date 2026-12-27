// Merges everything audible (sung notes, struck and plucked notes) into one list of events.
import { FPS, HOP, SR } from './features.js';
import { boxSmooth, percentile, pickPeaks, clamp, localLevel } from './util.js';

// Weights of the melody evidence. Checked with tools/eval_synth.mjs and tools/eval_words.mjs.
export const W = { flux: 0.9, rise: 0.55, step: 0.75, timbre: 0.45, start: 1.0, delta: 0.42 };

export function melodyEvents(feat, track, on, nov, heard = null) {
  const { frames } = feat, voiced = [];
  for (let t = 0; t < frames; t += 3) if (on[t]) voiced.push(t);
  const p95 = x => percentile(voiced.map(t => x[t]), 0.95) || 1e-6;
  const nf = p95(nov.flux), nt = p95(nov.timbre);
  const V = new Float32Array(frames);
  const step = maxSpread(nov.step, 2), rise = maxSpread(nov.rise, 2), timbre = maxSpread(nov.timbre, 1);
  for (let t = 1; t < frames; t++) {
    if (!on[t] && !on[Math.min(frames - 1, t + 4)]) continue;
    V[t] = W.flux * Math.min(1.6, nov.flux[t] / nf)
      + W.rise * Math.min(1.5, rise[t] / 9)
      + W.step * Math.min(1.4, step[t] / 2)
      + W.timbre * Math.min(1.4, timbre[t] / nt);
  }
  // a start after silence is always a note
  for (let t = 1; t < frames; t++) {
    if (!on[t] || on[t - 1]) continue;
    let gap = 0;
    while (t - 1 - gap >= 0 && !on[t - 1 - gap] && gap < 40) gap++;
    const boost = W.start * Math.min(1, gap / 14);
    for (let u = Math.max(0, t - 3); u < Math.min(frames, t + 7); u++) V[u] += boost;
  }
  const S = boxSmooth(V, 1);
  const out = heard ? sungNotes(heard, S, nov, step) : pickPeaks(S, { near: 7, wide: 45, delta: W.delta }).map(t => ({ f: refineAttack(t, nov, step), strength: S[t], step: step[t] }));
  // sustain and pitch of each note
  for (let i = 0; i < out.length; i++) {
    const a = out[i].f, stop = i + 1 < out.length ? out[i + 1].f : frames;
    let e = a, gap = 0, top = -Infinity;
    for (let u = a; u < stop; u++) {
      top = Math.max(top, nov.level[u]);
      if (heard ? heard.voice[u] > 0.4 : on[u] && nov.level[u] > top - 16) { e = u; gap = 0; } else if (++gap > 8) break;
    }
    out[i].e = e;
    const ps = [];
    for (let u = a + 3; u <= Math.min(e, a + 45); u++) if (on[u]) ps.push(nov.pitch[u]);
    out[i].midi = ps.length ? percentile(ps, 0.5) : track.midi[a];
    out[i].linked = stop - e < 9 && stop < frames; // runs straight on into the next note
  }
  return { list: out, curve: S };
}

// Notes the network hears, together with the hand-made evidence. Each is weak where the other
// is strong: the network ignores instruments, the evidence follows ornamented singing closely.
export const MIX = { hand: 0.3, min: 0.2 };
function sungNotes(heard, S, nov, step) {
  const { onset, voice } = heard, n = onset.length, x = new Float32Array(n), sing = boxSmooth(voice, 8), out = [];
  const ref = percentile(S.filter((v, t) => sing[t] > 0.5), 0.95) || percentile(S, 0.97) || 1;
  for (let t = 0; t < n; t++) {
    const v = Math.max(sing[t], sing[Math.min(n - 1, t + 12)]);
    x[t] = Math.min(1, 0.1 + 1.2 * v) * (1 - MIX.hand) * onset[t] + clamp((v - 0.35) / 0.4, 0, 1) * MIX.hand * Math.min(1.2, S[t] / ref);
  }
  for (const t of pickPeaks(boxSmooth(x, 1), { near: 6, wide: 60, delta: 0.08 })) if (x[t] > MIX.min) out.push({ f: t, strength: x[t], step: step[t] });
  // Every time the singing sets in there is a note, even if it starts too softly for a peak.
  const thin = boxSmooth(voice, 3); let quiet = 99, low = 0;
  for (let t = 0; t < n; t++) {
    if (thin[t] < 0.3) { quiet++; low = 0; continue; }
    if (thin[t] < 0.5) continue;
    if (quiet >= 25 && ++low === 1) {
      const a = Math.max(0, t - 14), b = Math.min(n - 1, t + 18);
      if (!out.some(e => e.f >= a - 4 && e.f <= b)) { let f = t; for (let u = a; u <= b; u++) if (x[u] > x[f]) f = u; out.push({ f, strength: Math.max(0.3, x[f]), step: step[f] }); }
    }
    quiet = 0;
  }
  return out.sort((p, q) => p.f - q.f);
}

function maxSpread(x, r) {
  const n = x.length, o = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) if (x[j] > m) m = x[j]; o[i] = m; }
  return o;
}

// The listener hears a sung note at the steepest rise of its vowel. If there is no rise,
// the middle of the pitch move is used.
function refineAttack(t, nov, step) {
  let best = nov.flux[t], arg = t;
  for (let u = Math.max(0, t - 4); u <= Math.min(nov.flux.length - 1, t + 4); u++) if (nov.flux[u] > best) { best = nov.flux[u]; arg = u; }
  return nov.rise[t] > 2.5 || step[t] < 0.8 ? arg : t;
}

// How surely a peak is a real attack and not vibrato, bow noise or crackle. Fitted on songs
// with known notes (tools/fit_hits.mjs): log of its size, contrast with its surroundings,
// energy that stays afterwards, and the steepness of the waveform envelope.
export const HIT_MODEL = { w: [0.138, 1.529, 2.256, 1.05], b: 5.471 };
export const hitFeatures = h => [Math.log(h.abs + 0.004), Math.log(h.ratio + 0.05), Math.log(h.sus + 0.01), h.rise ?? 0];
const HIT = { trust: 0.35, sharp: 0.9 };
const sureness = h => { const x = hitFeatures(h); let z = HIT_MODEL.b; for (let i = 0; i < 4; i++) z += HIT_MODEL.w[i] * x[i]; return 1 / (1 + Math.exp(-z)); };

export function hitEvents(curves, feat) {
  const { all, low, high, log } = curves, { bands } = feat, n = all.length;
  const ref = percentile(all, 0.97) || percentile(all.filter(v => v > 0), 0.5) || 1e-6, rl = percentile(low, 0.97) || 1e-6, rh = percentile(high, 0.97) || 1e-6;
  // Soft passages are measured against their own surroundings, down to a third of the loudest.
  const x = new Float32Array(n), near = localLevel(all, 700, 0.97);
  for (let t = 0; t < n; t++) x[t] = all[t] / (ref * clamp(near[t] / ref, 0.3, 1)) + 0.35 * Math.min(1.5, low[t] / rl);
  const mean = boxSmooth(all, 40);
  return pickPeaks(x, { near: 4, wide: 45, delta: 0.1 }).map(t => {
    let sus = 0;
    for (let b = 0; b < bands; b++) {
      let p = 0, q = 0;
      for (let k = 3; k <= 8; k++) { p += log[Math.max(0, t - k) * bands + b]; q += log[Math.min(n - 1, t + k) * bands + b]; }
      if (q > p) sus += (q - p) / 6;
    }
    return { f: t, strength: x[t], abs: all[t], ratio: all[t] / (mean[t] + 0.01), sus: sus / bands, low: Math.min(2, low[t] / rl), high: Math.min(2, high[t] / rh) };
  });
}

// Exact attack times for struck notes, from the waveform envelope (2.5 ms steps).
export function refineHits(hits, L, R, heard = null) {
  const h = 55, n = Math.floor(L.length / h), env = new Float32Array(n);
  let pl = 0, pr = 0, power = 0;
  for (let i = 0; i < L.length; i += 37) power += L[i] * L[i];
  const floor = 1e-7 * clamp(power / Math.max(1, L.length / 37) / 0.004, 1e-4, 1); // very quiet recordings
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = i * h, e = k + h; k < e; k++) {
      const a = L[k] - 0.9 * pl, b = R[k] - 0.9 * pr; pl = L[k]; pr = R[k]; // light high-pass
      s += a * a + b * b;
    }
    env[i] = Math.log10(s / h + floor);
  }
  for (const x of hits) {
    const c = Math.round((x.f * HOP) / h);
    let best = 0, arg = -1;
    for (let i = Math.max(4, c - 14); i <= Math.min(n - 5, c + 14); i++) {
      const d = (env[i] + env[i + 1] + env[i + 2] - env[i - 1] - env[i - 2] - env[i - 3]) / 3;
      const w = d * (1 - 0.02 * Math.abs(i - c));
      if (w > best) { best = w; arg = i; }
    }
    x.rise = best;
    x.t = arg >= 0 && best > 0.12 ? (arg * h) / SR : x.f / FPS;
  }
  for (const x of hits) {
    x.sure = sureness(x);
    if (heard) { // swelling strings can look like attacks; the network knows better unless the attack is very sharp
      let m = 0; for (let u = Math.max(0, x.f - 5); u <= Math.min(heard.hit.length - 1, x.f + 5); u++) m = Math.max(m, heard.hit[u]);
      x.sure *= Math.max(clamp(0.15 + m / HIT.trust, 0, 1), clamp((x.sure - HIT.sharp) / (1 - HIT.sharp) * 1.5, 0, 1));
    }
    x.strength *= x.sure;
  }
  const sure = hits.filter(x => x.sure > 0.2);
  if (!heard) return sure;
  // Bowed and blown notes have no sharp attack; the network adds the ones it is certain of.
  const near = t => sure.some(x => Math.abs(x.t - t) < 0.08), top = percentile(sure.map(x => x.strength), 0.9) || 1;
  const soft = pickPeaks(heard.hit, { near: 7, wide: 60, delta: 0.2 }).filter(f => heard.hit[f] > 0.5 && !near(f / FPS)).map(f => ({ f, t: f / FPS, strength: top * 0.75 * heard.hit[f], sure: heard.hit[f], low: 0, high: 0 }));
  return [...sure, ...soft].sort((a, b) => a.t - b.t);
}

// One list. Events closer than 70 ms are one moment to the ear.
export function mergeEvents(melody, hits, feat, heard = null, bias = { voice: 0, hit: 0 }) {
  const { rms } = feat, loud = percentile(rms, 0.95) || 1e-6;
  const all = [];
  const topV = heard ? 0.85 : percentile(melody.map(m => m.strength), 0.9) || 1, topH = Math.max(0.5, percentile(hits.map(h => h.strength), 0.9));
  for (const m of melody) all.push({ t: m.f / FPS + bias.voice, voice: clamp(m.strength / topV, 0.05, 1.2), hit: 0, low: 0, high: 0, midi: m.midi, end: m.e / FPS, linked: m.linked, step: m.step });
  for (const h of hits) all.push({ t: h.t + bias.hit, voice: 0, hit: clamp(h.strength / topH, 0.03, 1.2), low: h.low, high: h.high, midi: null, end: 0, linked: false, step: 0 });
  all.sort((a, b) => a.t - b.t);
  const out = [];
  for (const e of all) {
    const p = out[out.length - 1];
    if (p && e.t - p.t < 0.07 && !p.voice && !e.voice) { if (e.hit > p.hit) out[out.length - 1] = { ...e }; } // two struck notes: the clearer one
    // The voice is often found a little late (a consonant comes before the vowel), so it joins a
    // clear hit up to 95 ms before it, but a hit after it only up to 50 ms.
    else if (p && !(p.voice && e.voice) && e.t - p.t < (p.voice ? 0.05 : p.hit > 0.3 ? 0.095 : 0.07)) {
      const v = p.voice ? p : e, h = p.voice ? e : p;
      if (p.voice && p.hit > e.hit && e !== v) continue; // it already has a clearer attack
      // a clear struck attack gives the more exact time
      p.t = h.hit > 0.3 ? h.t : v.t;
      p.voice = v.voice; p.hit = h.hit; p.low = h.low; p.high = h.high;
      p.midi = v.midi; p.end = v.end; p.linked = v.linked; p.step = v.step;
    } else out.push({ ...e });
  }
  for (const e of out) {
    const f = Math.min(rms.length - 1, Math.round(e.t * FPS) + 5);
    e.loud = Math.sqrt(rms[f] / loud);
  }
  // Where a sung line begins after a breath: the moment the ear waits for.
  for (const e of out) {
    e.phrase = 0;
    if (!e.voice || !heard) continue;
    const a = Math.max(0, Math.round((e.t - 0.45) * FPS)), b = Math.round((e.t - 0.1) * FPS); let s = 0;
    for (let u = a; u < b; u++) s += heard.voice[u];
    e.phrase = clamp(1.25 - 2.5 * (b > a ? s / (b - a) : 0), 0, 1);
  }
  return out;
}
