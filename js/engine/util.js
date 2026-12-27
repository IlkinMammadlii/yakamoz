// Small numeric helpers shared by the engine.
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = Float64Array.from(arr).sort();
  const i = clamp(p, 0, 1) * (s.length - 1), k = Math.floor(i);
  return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (i - k) : s[k];
}

// Centred moving average with half-width r, edges use the available samples.
export function boxSmooth(x, r) {
  const n = x.length, out = new Float32Array(n);
  let sum = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    while (b < n && b <= i + r) sum += x[b++];
    while (a < i - r) sum -= x[a++];
    out[i] = sum / (b - a);
  }
  return out;
}

export function medianSmooth(x, r) {
  const n = x.length, out = new Float32Array(n), buf = [];
  for (let i = 0; i < n; i++) {
    buf.length = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) buf.push(x[j]);
    buf.sort((p, q) => p - q);
    out[i] = buf[buf.length >> 1];
  }
  return out;
}

// Local maxima that rise above the local mean by delta. Returns frame indices.
export function pickPeaks(x, { near = 3, wide = 40, delta = 0.1 }) {
  const mean = boxSmooth(x, wide), out = [];
  for (let i = 1; i < x.length - 1; i++) {
    if (x[i] < mean[i] + delta) continue;
    let top = true;
    for (let j = Math.max(0, i - near); j <= Math.min(x.length - 1, i + near); j++) {
      if (x[j] > x[i] || (x[j] === x[i] && j < i)) { top = false; break; }
    }
    if (top) out.push(i);
  }
  return out;
}

// First index in a sorted array of {t} whose t is >= value.
export function lowerBound(arr, value) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].t < value) lo = m + 1; else hi = m; }
  return lo;
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The level that the loudest part (1 - q) of the surrounding frames reaches, as a smooth curve.
export function localLevel(x, half, q) {
  const n = x.length, hop = 100, knots = [];
  for (let c = 0; c < n + hop; c += hop) { const v = []; for (let u = Math.max(0, c - half); u < Math.min(n, c + half); u++) v.push(x[u]); knots.push(v.length ? percentile(v, q) : 0); }
  return Float32Array.from({ length: n }, (_, t) => { const k = Math.floor(t / hop), f = t / hop - k; return knots[k] * (1 - f) + knots[k + 1] * f; });
}
