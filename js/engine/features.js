// Turns stereo audio (22.05 kHz) into frame-wise features, about 100 frames per second.
//
// The music this is made for is slow, vocal and often has no drums, so two things matter
// more than in a usual beat detector:
//  * "centre" emphasis: lead vocals are nearly always mixed to the middle, so bins where
//    left and right agree are favoured. A mono recording simply passes unchanged.
//  * the lead melody (voice, or the solo instrument while nobody sings) is tracked as a
//    pitch line, because sung notes often begin with no jump in loudness at all.
import { FFT, hann } from './fft.js';

export const SR = 22050;
export const HOP = 220;
export const FPS = SR / HOP;
export const PITCH_MIN = 41;          // midi note of the lowest tracked pitch (87 Hz)
export const PITCH_STEPS = 5;         // steps per semitone
export const PITCH_BINS = 46 * PITCH_STEPS; // up to midi 87 (1245 Hz)
const HARMONICS = 9;
export const CQ_BINS = 128;              // 24 per octave from 110 Hz, input of the network

function bandEdges() {
  // Linear spacing up to ~400 Hz, then about 9 bands per octave up to 10 kHz.
  const c = [];
  let f = 43;
  while (f < 400) { c.push(f); f += 32.3; }
  while (f < 10000) { c.push(f); f *= 2 ** (1 / 9); }
  return c;
}

export function computeFeatures(L, R, onProgress = () => {}) {
  const n = L.length, frames = Math.max(1, Math.floor(n / HOP) + 1);
  const N1 = 2048, N2 = 1024;
  const f1 = new FFT(N1), f2 = new FFT(N2), w1 = hann(N1), w2 = hann(N2);
  const top1 = Math.ceil((6000 * N1) / SR) + 2;
  const mag = new Float64Array(top1 + 1), lin = new Float64Array(top1 + 1);

  // salience lookup: fractional bin for every (pitch, harmonic)
  const hb = new Float64Array(PITCH_BINS * HARMONICS * 2), hw = new Float64Array(HARMONICS);
  for (let h = 0; h < HARMONICS; h++) hw[h] = 0.82 ** h;
  for (let p = 0; p < PITCH_BINS; p++) {
    const f0 = 440 * 2 ** ((PITCH_MIN + p / PITCH_STEPS - 69) / 12);
    for (let h = 0; h < HARMONICS; h++) {
      const on = (f0 * (h + 1) * N1) / SR, off = (f0 * (h + 1.5) * N1) / SR;
      hb[(p * HARMONICS + h) * 2] = on < top1 - 1 ? on : -1;
      hb[(p * HARMONICS + h) * 2 + 1] = off < top1 - 1 ? off : -1;
    }
  }

  const centres = bandEdges(), bands = centres.length - 2;
  const bandOf = [];
  for (let b = 0; b < bands; b++) {
    const lo = (centres[b] * N2) / SR, mid = (centres[b + 1] * N2) / SR, hi = (centres[b + 2] * N2) / SR;
    const list = [];
    for (let k = Math.max(1, Math.floor(lo)); k <= Math.min(N2 / 2 - 1, Math.ceil(hi)); k++) {
      const w = k <= mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid);
      if (w > 0) list.push([k, w]);
    }
    if (!list.length) list.push([Math.max(1, Math.round(mid)), 1]);
    const s = list.reduce((a, x) => a + x[1], 0);
    bandOf.push({ k: Int32Array.from(list, x => x[0]), w: Float64Array.from(list, x => x[1] / s) });
  }

  const cqOf = [];
  for (let b = 0; b < CQ_BINS; b++) {
    const c = (110 * 2 ** (b / 24) * N1) / SR, r = Math.max(1, c * (2 ** (1 / 24) - 1)), list = [];
    for (let k = Math.ceil(c - r); k <= Math.floor(c + r); k++) { const w = 1 - Math.abs(k - c) / r; if (k > 0 && k < top1 && w > 0) list.push([k, w]); }
    const s = list.reduce((a, x) => a + x[1], 0) || 1;
    cqOf.push({ k: Int32Array.from(list, x => x[0]), w: Float64Array.from(list, x => x[1] / s) });
  }

  const cq = new Float32Array(frames * CQ_BINS);
  const sal = new Float32Array(frames * PITCH_BINS);
  const full = new Float32Array(frames * bands);   // whole mix, band magnitudes
  const mid = new Float32Array(frames * bands);    // centre-panned part
  const salSum = new Float32Array(frames);
  const chroma = new Float32Array(frames * 12);
  const rms = new Float32Array(frames);
  const bright = new Float32Array(frames);
  const chromaBin = new Int8Array(top1).fill(-1);
  for (let k = 6; k < top1; k++) {
    const f = (k * SR) / N1;
    if (f > 60 && f < 2000) chromaBin[k] = (((Math.round(69 + 12 * Math.log2(f / 440))) % 12) + 12) % 12;
  }

  const cm = new Float64Array(N2 / 2), fm = new Float64Array(N2 / 2);
  for (let t = 0; t < frames; t++) {
    const centre = t * HOP;
    // long window: pitch
    f1.load(L, R, centre - N1 / 2, w1); f1.run();
    let total = 0;
    for (let k = 1; k < top1; k++) {
      const j = N1 - k;
      const ar = (f1.re[k] + f1.re[j]) / 2, ai = (f1.im[k] - f1.im[j]) / 2;
      const br = (f1.im[k] + f1.im[j]) / 2, bi = (f1.re[j] - f1.re[k]) / 2;
      const pl = ar * ar + ai * ai, pr = br * br + bi * bi, e = pl + pr;
      const sim = e > 1e-12 ? Math.max(0, (2 * (ar * br + ai * bi)) / e) : 0;
      const m = Math.hypot(ar + br, ai + bi) / 2;
      if (chromaBin[k] >= 0) chroma[t * 12 + chromaBin[k]] += m;
      // square-root compression keeps quiet upper harmonics of a voice useful
      lin[k] = m * sim * sim * sim;
      mag[k] = Math.sqrt(lin[k]);
      total += mag[k];
    }
    for (let b = 0; b < CQ_BINS; b++) {
      const { k, w } = cqOf[b];
      let a = 0;
      for (let i = 0; i < k.length; i++) a += lin[k[i]] * w[i];
      cq[t * CQ_BINS + b] = a;
    }
    salSum[t] = total;
    const o = t * PITCH_BINS;
    for (let p = 0; p < PITCH_BINS; p++) {
      let s = 0;
      for (let h = 0; h < HARMONICS; h++) {
        const i = (p * HARMONICS + h) * 2, a = hb[i], b = hb[i + 1];
        if (a < 0) break;
        const ka = a | 0, fa = a - ka;
        let v = mag[ka] + (mag[ka + 1] - mag[ka]) * fa;
        if (b >= 0) { const kb = b | 0, fb = b - kb; v -= 0.75 * (mag[kb] + (mag[kb + 1] - mag[kb]) * fb); }
        s += hw[h] * v;
      }
      sal[o + p] = s > 0 ? s : 0;
    }
    // short window: onsets
    f2.load(L, R, centre - N2 / 2, w2); f2.run();
    let pow = 0, wsum = 0, msum = 0;
    for (let k = 1; k < N2 / 2; k++) {
      const j = N2 - k;
      const ar = (f2.re[k] + f2.re[j]) / 2, ai = (f2.im[k] - f2.im[j]) / 2;
      const br = (f2.im[k] + f2.im[j]) / 2, bi = (f2.re[j] - f2.re[k]) / 2;
      const e = ar * ar + ai * ai + br * br + bi * bi;
      const sim = e > 1e-12 ? Math.max(0, (2 * (ar * br + ai * bi)) / e) : 0;
      const m = Math.sqrt(e / 2);
      fm[k] = m; cm[k] = m * sim * sim * sim;
      pow += e; wsum += m * k; msum += m;
    }
    rms[t] = Math.sqrt(pow) / N2;
    bright[t] = msum > 1e-9 ? ((wsum / msum) * SR) / N2 : 0;
    for (let b = 0; b < bands; b++) {
      const { k, w } = bandOf[b];
      let a = 0, c = 0;
      for (let i = 0; i < k.length; i++) { a += fm[k[i]] * w[i]; c += cm[k[i]] * w[i]; }
      full[t * bands + b] = a; mid[t * bands + b] = c;
    }
    if ((t & 1023) === 0) onProgress(t / frames);
  }
  return { frames, bands, centres, sal, salSum, full, mid, chroma, rms, bright, cq };
}
