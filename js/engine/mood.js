// Intensity curve, sections, big moments and the mood that picks the look of a song.
import { FPS } from './features.js';
import { boxSmooth, percentile, clamp } from './util.js';

export const CURVE_RATE = 4; // values per second

export function intensityCurve(feat, curves, on) {
  const { rms, bright, frames } = feat;
  const db = new Float32Array(frames);
  const ref = percentile(rms, 0.95) || 1e-6;
  for (let t = 0; t < frames; t++) db[t] = Math.max(-45, 20 * Math.log10(rms[t] / ref + 1e-6));
  const loud = boxSmooth(db, 90), busy = boxSmooth(curves.all, 150), br = boxSmooth(bright, 150);
  const b1 = percentile(busy, 0.1), b2 = percentile(busy, 0.95), c1 = percentile(br, 0.1), c2 = percentile(br, 0.95);
  const n = Math.max(1, Math.ceil((frames / FPS) * CURVE_RATE)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = Math.min(frames - 1, Math.round((i / CURVE_RATE) * FPS));
    const l = clamp((loud[t] + 24) / 24, 0, 1);
    const b = clamp((busy[t] - b1) / (b2 - b1 + 1e-6), 0, 1), c = clamp((br[t] - c1) / (c2 - c1 + 1e-6), 0, 1);
    out[i] = clamp(0.62 * l + 0.25 * b + 0.13 * c, 0, 1);
  }
  return boxSmooth(out, 3);
}

export function findMoments(curve) {
  // A clear step up that lasts: the chorus arrives, the strings come in.
  const n = curve.length, w = CURVE_RATE * 6, jump = new Float32Array(n);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + curve[i];
  for (let i = w; i < n - w; i++) jump[i] = (cum[i + w] - cum[i]) / w - (cum[i] - cum[i - w]) / w;
  const out = [];
  for (let i = w; i < n - w; i++) {
    if (jump[i] < 0.13) continue;
    let top = true;
    for (let j = Math.max(0, i - w * 2); j < Math.min(n, i + w * 2); j++) if (jump[j] > jump[i] || (jump[j] === jump[i] && j < i)) { top = false; break; }
    if (top) out.push({ t: i / CURVE_RATE, size: clamp(jump[i] / 0.35, 0, 1) });
  }
  return out;
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function mood(feat, beatInfo, curve) {
  const c = new Float64Array(12);
  for (let t = 0; t < feat.frames; t += 4) for (let k = 0; k < 12; k++) c[k] += Math.sqrt(feat.chroma[t * 12 + k]);
  const corr = (prof, r) => {
    let mx = 0, my = 0; for (let k = 0; k < 12; k++) { mx += c[k] / 12; my += prof[k] / 12; }
    let a = 0, b = 0, d = 0;
    for (let k = 0; k < 12; k++) { const x = c[(k + r) % 12] - mx, y = prof[k] - my; a += x * y; b += x * x; d += y * y; }
    return a / Math.sqrt(b * d + 1e-12);
  };
  let best = { v: -2 }, bestMaj = -2, bestMin = -2;
  for (let r = 0; r < 12; r++) {
    const M = corr(MAJOR, r), m = corr(MINOR, r);
    bestMaj = Math.max(bestMaj, M); bestMin = Math.max(bestMin, m);
    if (M > best.v) best = { v: M, key: r, minor: false };
    if (m > best.v) best = { v: m, key: r, minor: true };
  }
  const per = Array.from(beatInfo.period).sort((a, b) => a - b), p = per[per.length >> 1] || 0.6;
  const conf = beatInfo.confidence.length ? beatInfo.confidence.reduce((a, b) => a + b, 0) / beatInfo.confidence.length : 0;
  return {
    key: best.key ?? 0, minor: !!best.minor, valence: clamp(0.5 + 2.5 * (bestMaj - bestMin), 0, 1),
    bpm: Math.round(60 / p), beat: Math.round(conf * 100) / 100,
    brightness: clamp((percentile(feat.bright, 0.5) - 900) / 2200, 0, 1),
    energy: curve.reduce((a, b) => a + b, 0) / curve.length,
  };
}
