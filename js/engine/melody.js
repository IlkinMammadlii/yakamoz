// Lead melody: one pitch line through the song, and the notes sung or played on it.
import { FPS, PITCH_BINS, PITCH_STEPS, PITCH_MIN } from './features.js';
import { boxSmooth, medianSmooth, percentile, clamp, localLevel } from './util.js';

const REACH = 14;        // largest pitch move per frame, in pitch bins
const MOVE_COST = 0.035; // price of moving one bin, relative to a typical salience peak

export function trackPitch({ frames, sal, salSum }) {
  const P = PITCH_BINS;
  // Normalise by the typical peak, so the same costs suit quiet and loud songs.
  const peak = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    let m = 0;
    for (let p = t * P, e = p + P; p < e; p++) if (sal[p] > m) m = sal[p];
    peak[t] = m;
  }
  const ref = percentile(peak, 0.8) || 1;
  const localPeak = boxSmooth(peak, 50);

  // Prior: sung melodies mostly lie between about 130 and 700 Hz.
  const prior = new Float32Array(P);
  for (let p = 0; p < P; p++) {
    const m = PITCH_MIN + p / PITCH_STEPS;
    prior[p] = m < 48 ? 0.72 + 0.04 * (m - 41) : m > 76 ? Math.max(0.6, 1 - 0.035 * (m - 76)) : 1;
  }

  let prev = new Float32Array(P), cur = new Float32Array(P);
  const back = new Int8Array(frames * P);
  for (let t = 0; t < frames; t++) {
    const o = t * P, norm = 1 / Math.max(localPeak[t], 0.15 * ref);
    let best = -Infinity;
    for (let p = 0; p < P; p++) {
      const a = Math.max(0, p - REACH), b = Math.min(P - 1, p + REACH);
      let v = -Infinity, arg = p;
      for (let q = a; q <= b; q++) {
        const c = prev[q] - MOVE_COST * (q > p ? q - p : p - q);
        if (c > v) { v = c; arg = q; }
      }
      cur[p] = v + sal[o + p] * norm * prior[p];
      back[o + p] = arg - p;
      if (cur[p] > best) best = cur[p];
    }
    for (let p = 0; p < P; p++) cur[p] = Math.max(cur[p] - best, -6); // -6 also allows a free jump
    [prev, cur] = [cur, prev];
  }
  const path = new Int16Array(frames);
  let p = 0;
  for (let q = 1; q < P; q++) if (prev[q] > prev[p]) p = q;
  for (let t = frames - 1; t >= 0; t--) { path[t] = p; p += back[t * P + p]; }

  const midi = new Float32Array(frames), strength = new Float32Array(frames), harmonicity = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    const q = path[t], o = t * P, y1 = sal[o + q];
    let d = 0;
    if (q > 0 && q < P - 1) {
      const y0 = sal[o + q - 1], y2 = sal[o + q + 1], den = y0 - 2 * y1 + y2;
      if (den < 0) d = clamp((0.5 * (y0 - y2)) / den, -0.5, 0.5);
    }
    midi[t] = PITCH_MIN + (q + d) / PITCH_STEPS;
    strength[t] = y1 / ref;
    harmonicity[t] = salSum[t] > 1e-9 ? y1 / salSum[t] : 0;
  }
  return { midi, strength, harmonicity };
}

// Marks frames where a lead melody is really sounding, with hysteresis.
export function voicing(track) {
  const s = boxSmooth(track.strength, 2), n = s.length, on = new Uint8Array(n);
  // A quiet verse is judged by its own level, not by the loudest chorus (but silence stays silent).
  const local = localLevel(track.strength, 600, 0.8);
  for (let t = 0; t < n; t++) s[t] /= clamp(local[t], 0.3, 1);
  const hi = 0.38, lo = 0.2;
  let state = 0;
  for (let t = 0; t < n; t++) {
    if (!state && s[t] > hi) {
      state = 1;
      for (let u = t; u >= 0 && s[u] > lo && t - u < 12; u--) on[u] = 1;
    } else if (state && s[t] < lo) state = 0;
    if (state) on[t] = 1;
  }
  fillRuns(on, 0, 5, 1);   // close gaps up to 50 ms
  fillRuns(on, 1, 9, 0);   // drop blips up to 90 ms
  return on;
}

function fillRuns(x, value, maxLen, to) {
  for (let i = 0; i < x.length;) {
    if (x[i] !== value) { i++; continue; }
    let j = i;
    while (j < x.length && x[j] === value) j++;
    if (j - i <= maxLen && i > 0 && j < x.length) x.fill(to, i, j);
    i = j;
  }
}

// Evidence, frame by frame, that a new sung note or syllable begins.
export function melodyNovelty(feat, track, on) {
  const { frames, bands, mid, centres } = feat, { midi } = track;
  const pitch = medianSmooth(midi, 2);

  // 1. Pitch steps: mean pitch after minus before. 180 ms windows cancel vibrato.
  const W = 18, step = new Float32Array(frames);
  const cum = new Float64Array(frames + 1), cnt = new Int32Array(frames + 1);
  for (let t = 0; t < frames; t++) { cum[t + 1] = cum[t] + (on[t] ? pitch[t] : 0); cnt[t + 1] = cnt[t] + on[t]; }
  const mean = (a, b) => {
    a = Math.max(0, a); b = Math.min(frames, b);
    const c = cnt[b] - cnt[a];
    return c >= 6 ? (cum[b] - cum[a]) / c : NaN;
  };
  for (let t = 0; t < frames; t++) {
    if (!on[t]) continue;
    const d = mean(t + 2, t + 2 + W) - mean(t - 1 - W, t - 1);
    if (!Number.isFinite(d)) continue;
    const a = Math.abs(d), oct = Math.abs(a - 12);
    step[t] = oct < 0.6 ? 0.2 : a; // an exact octave is nearly always a tracking slip
  }

  // 2. Re-attacks and 3. vowel changes in the voice range of the centre signal.
  const lo = centres.findIndex(f => f > 200), hiIdx = centres.findIndex(f => f > 4200) - 2;
  const nb = hiIdx - lo;
  const ref = percentile(feat.rms, 0.9) || 1e-6;
  const log = new Float32Array(frames * nb), level = new Float32Array(frames);
  let magRef = 0;
  { const v = []; for (let t = 0; t < frames; t += 7) for (let b = 0; b < nb; b += 3) v.push(mid[t * bands + lo + b]); magRef = percentile(v, 0.9) || 1e-6; }
  for (let t = 0; t < frames; t++) {
    let e = 0;
    for (let b = 0; b < nb; b++) {
      const m = mid[t * bands + lo + b] / magRef;
      e += m * m; log[t * nb + b] = Math.log10(1 + 30 * m);
    }
    level[t] = 10 * Math.log10(e / nb + 1e-5);
  }
  const flux = new Float32Array(frames), timbre = new Float32Array(frames), rise = new Float32Array(frames);
  const A = new Float32Array(nb), B = new Float32Array(nb);
  for (let t = 3; t < frames; t++) {
    let s = 0;
    for (let b = 0; b < nb; b++) {
      const i = (t - 2) * nb + b;
      const m = Math.max(log[i], b ? log[i - 1] : 0, b < nb - 1 ? log[i + 1] : 0);
      const d = log[t * nb + b] - m;
      if (d > 0) s += d;
    }
    flux[t] = s / nb;
  }
  const smoothLevel = boxSmooth(level, 1);
  for (let t = 10; t < frames - 9; t++) {
    let low = Infinity, after = 0;
    for (let u = t - 9; u <= t; u++) low = Math.min(low, smoothLevel[u]);
    for (let u = t + 1; u <= t + 6; u++) after += smoothLevel[u] / 6;
    rise[t] = Math.max(0, after - low);
    // spectral shape before / after, level removed
    let ma = 0, mb = 0;
    for (let b = 0; b < nb; b++) {
      A[b] = (log[(t - 3) * nb + b] + log[(t - 5) * nb + b] + log[(t - 7) * nb + b]) / 3;
      B[b] = (log[(t + 3) * nb + b] + log[(t + 5) * nb + b] + log[(t + 7) * nb + b]) / 3;
      ma += A[b]; mb += B[b];
    }
    let d = 0;
    // compare in groups of bands, so that a pure pitch change does not count as a vowel change
    for (let b = 0; b < nb; b += 5) {
      let x = 0, y = 0;
      for (let c = b; c < Math.min(nb, b + 5); c++) { x += A[c]; y += B[c]; }
      d += Math.abs(x / (ma + 1) - y / (mb + 1));
    }
    timbre[t] = d;
  }
  return { step, flux, rise, timbre, level: smoothLevel, pitch, ref };
}

export const seconds = frame => frame / FPS;
