// Onset strength of the accompaniment and a beat grid that may drift with the performance.
// The grid is only ever used as a hint: free-time songs simply get a low confidence.
import { FPS } from './features.js';
import { boxSmooth, percentile, clamp } from './util.js';

export function onsetCurves({ frames, bands, full, centres }) {
  const mags = [];
  for (let i = 0; i < full.length; i += 37) mags.push(full[i]);
  const ref = percentile(mags, 0.9) || 1e-6;
  const log = new Float32Array(full.length);
  for (let i = 0; i < full.length; i++) log[i] = Math.log10(1 + (30 * full[i]) / ref);
  const lowEnd = centres.findIndex(f => f > 170), highStart = centres.findIndex(f => f > 4500);
  const all = new Float32Array(frames), low = new Float32Array(frames), high = new Float32Array(frames);
  for (let t = 2; t < frames; t++) {
    let s = 0, l = 0, h = 0;
    for (let b = 0; b < bands; b++) {
      // Comparing with the loudest neighbouring band two frames ago hides vibrato (SuperFlux).
      const i = (t - 2) * bands + b;
      const m = Math.max(log[i], b ? log[i - 1] : 0, b < bands - 1 ? log[i + 1] : 0);
      const d = log[t * bands + b] - m;
      if (d <= 0) continue;
      s += d;
      if (b < lowEnd) l += d;
      if (b >= highStart) h += d;
    }
    all[t] = s / bands; low[t] = l / lowEnd; high[t] = h / (bands - highStart);
  }
  return { all, low, high, log };
}

export function trackBeats({ all, low }) {
  const frames = all.length;
  const env = new Float32Array(frames), mean = boxSmooth(all, 60), meanLow = boxSmooth(low, 60);
  for (let t = 0; t < frames; t++) env[t] = Math.max(0, all[t] - mean[t]) + 0.6 * Math.max(0, low[t] - meanLow[t]);
  const sd = Math.sqrt(env.reduce((a, x) => a + x * x, 0) / frames) || 1e-9;
  for (let t = 0; t < frames; t++) env[t] = Math.min(env[t] / sd, 6);
  const sm = boxSmooth(env, 1);

  const minLag = Math.round(0.33 * FPS), maxLag = Math.round(1.25 * FPS), lags = maxLag - minLag + 1;
  const hop = Math.round(FPS), win = Math.round(5 * FPS), steps = Math.max(1, Math.ceil(frames / hop));
  const score = new Float32Array(steps * lags);
  for (let s = 0; s < steps; s++) {
    const a = Math.max(0, s * hop - win), b = Math.min(frames, s * hop + win);
    let zero = 1e-9;
    for (let t = a; t < b; t++) zero += sm[t] * sm[t];
    let top = 0;
    const ac = lag => { let v = 0; for (let t = a; t + lag < b; t++) v += sm[t] * sm[t + lag]; return v / zero; };
    const cache = new Float32Array(maxLag * 2 + 2);
    for (let L = minLag; L <= maxLag * 2 + 1; L++) cache[L] = ac(L);
    for (let i = 0; i < lags; i++) {
      const L = minLag + i, sec = L / FPS;
      const prior = Math.exp(-0.5 * (Math.log2(sec / 0.62) / 0.75) ** 2);
      const v = prior * (cache[L] + 0.6 * Math.max(cache[2 * L], cache[2 * L + 1], cache[2 * L - 1]));
      score[s * lags + i] = v; top = Math.max(top, v);
    }
    if (top > 0) for (let i = 0; i < lags; i++) score[s * lags + i] /= top;
  }
  // smooth tempo path
  let prev = new Float32Array(lags), cur = new Float32Array(lags);
  const back = new Int16Array(steps * lags);
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < lags; i++) {
      let v = -Infinity, arg = i;
      for (let j = 0; j < lags; j++) {
        const c = prev[j] - 9 * Math.abs(Math.log2((minLag + i) / (minLag + j)));
        if (c > v) { v = c; arg = j; }
      }
      cur[i] = v + score[s * lags + i]; back[s * lags + i] = arg;
    }
    [prev, cur] = [cur, prev];
  }
  let i = 0;
  for (let j = 1; j < lags; j++) if (prev[j] > prev[i]) i = j;
  const period = new Float32Array(steps);
  for (let s = steps - 1; s >= 0; s--) { period[s] = minLag + i; i = back[s * lags + i]; }

  // dynamic programming over beat positions
  const C = new Float32Array(frames), from = new Int32Array(frames).fill(-1);
  for (let t = 0; t < frames; t++) {
    const L = period[Math.min(steps - 1, Math.round(t / hop))];
    let best = 0, arg = -1;
    for (let u = Math.max(0, Math.round(t - 1.7 * L)); u <= t - 0.6 * L; u++) {
      const c = C[u] - 6 * Math.log2((t - u) / L) ** 2;
      if (c > best) { best = c; arg = u; }
    }
    C[t] = sm[t] + 0.985 * best; from[t] = arg;
  }
  let end = frames - 1;
  for (let t = Math.max(0, frames - Math.round(1.3 * FPS)); t < frames; t++) if (C[t] > C[end]) end = t;
  const beats = [];
  for (let t = end; t >= 0; t = from[t]) beats.push(t);
  beats.reverse();

  // Confidence per beat: do real attacks sit on the grid rather than between its lines?
  const conf = beats.map((_, k) => {
    let on = 0, off = 0, c = 0;
    for (let j = Math.max(0, k - 6); j < Math.min(beats.length - 1, k + 6); j++) {
      const a = beats[j], L = beats[j + 1] - a;
      let peak = 0;
      for (let u = Math.max(0, a - 2); u <= a + 2 && u < frames; u++) peak = Math.max(peak, sm[u]);
      on += peak;
      let m = 0;
      for (let u = a + 3; u < a + L - 2; u++) m += sm[u];
      off += m / Math.max(1, L - 5); c++;
    }
    return c ? clamp((on / c - 2.2 * (off / c)) / 1.6, 0, 1) : 0;
  });
  return { beats: beats.map(f => f / FPS), confidence: conf, env: sm, period: Array.from(period, p => p / FPS) };
}
