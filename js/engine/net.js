// A small neural network that hears where sung notes begin. It was trained for this app
// (tools/net/) on openly licensed singing and runs in plain JavaScript on the phone.
import { CQ_BINS } from './features.js';
import { percentile } from './util.js';

export const inputSize = bands => CQ_BINS + 2 * bands;

// Log magnitudes relative to the loudness of the song. fill(t, out) writes one frame, so that
// a long song never needs the whole matrix in memory.
export function netInput(feat) {
  const { frames, bands, cq, full, mid } = feat, D = inputSize(bands);
  const ref = x => { const v = []; for (let i = 0; i < x.length; i += 41) v.push(x[i]); return percentile(v, 0.9) || 1e-6; };
  const rc = 30 / ref(cq), rf = 30 / ref(full);
  const fill = (t, out) => {
    for (let b = 0; b < CQ_BINS; b++) out[b] = Math.log10(1 + rc * cq[t * CQ_BINS + b]);
    for (let b = 0; b < bands; b++) {
      out[CQ_BINS + b] = Math.log10(1 + rf * full[t * bands + b]);
      out[CQ_BINS + bands + b] = Math.log10(1 + rf * mid[t * bands + b]);
    }
  };
  return { D, frames, fill };
}

export function parseNet(buffer) {
  const n = new DataView(buffer).getUint32(0, true), meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
  let o = 4 + n;
  const floats = k => { const a = new Float32Array(buffer, o, k); o += 4 * k; return a; };
  const layer = (outN, inN, k) => {
    const scale = floats(outN), q = new Int8Array(buffer, o, outN * inN * k);
    o += Math.ceil(q.length / 4) * 4;
    const w = new Float32Array(q.length), per = inN * k;
    for (let i = 0; i < q.length; i++) w[i] = q[i] * scale[(i / per) | 0];
    return { outN, inN, k, w, b: floats(outN) };
  };
  const { D, ch, dil } = meta, mean = floats(D), std = floats(D);
  return { D, ch, dil, mean, std, inp: layer(ch, D, 1), blocks: dil.map(() => layer(ch, ch, 3)), out: layer(3, ch, 1) };
}

// Returns three curves (0..1 per frame): a sung note begins, somebody sings, a struck note.
export function runNet(net, { D, frames, fill }, onProgress = () => {}) {
  if (D !== net.D) throw new Error('network input size');
  const C = net.ch;
  let h = new Float32Array(frames * C);
  const inp = net.inp, row = new Float32Array(D);
  for (let t = 0; t < frames; t++) {
    fill(t, row);
    for (let i = 0; i < D; i++) row[i] = (row[i] - net.mean[i]) / net.std[i];
    for (let c = 0; c < C; c++) {
      let s = inp.b[c]; const o = c * D, w = inp.w;
      for (let i = 0; i < D; i++) s += w[o + i] * row[i];
      h[t * C + c] = s > 0 ? s : 0;
    }
  }
  net.blocks.forEach((L, k) => {
    const d = net.dil[k], next = new Float32Array(h.length);
    // Four output channels are summed side by side, which is about four times faster. The
    // weights are interleaved to match: [group of 4 outputs][tap][input][output in group].
    const G = C >> 2, w = new Float32Array(C * 3 * C);
    for (let c = 0; c < C; c++) for (let j = 0; j < 3; j++) for (let i = 0; i < C; i++) w[(((c >> 2) * 3 + j) * C + i) * 4 + (c & 3)] = L.w[(c * C + i) * 3 + j];
    for (let t = 0; t < frames; t++) {
      const m = t * C;
      for (let g = 0; g < G; g++) {
        let s0 = L.b[g * 4], s1 = L.b[g * 4 + 1], s2 = L.b[g * 4 + 2], s3 = L.b[g * 4 + 3];
        for (let j = 0; j < 3; j++) {
          const u = t + (j - 1) * d; if (u < 0 || u >= frames) continue;
          let o = (g * 3 + j) * C * 4;
          for (let i = u * C, e = i + C; i < e; i++, o += 4) {
            const v = h[i]; if (v === 0) continue;
            s0 += w[o] * v; s1 += w[o + 1] * v; s2 += w[o + 2] * v; s3 += w[o + 3] * v;
          }
        }
        const q = m + g * 4;
        next[q] = h[q] + (s0 > 0 ? s0 : 0); next[q + 1] = h[q + 1] + (s1 > 0 ? s1 : 0);
        next[q + 2] = h[q + 2] + (s2 > 0 ? s2 : 0); next[q + 3] = h[q + 3] + (s3 > 0 ? s3 : 0);
      }
    }
    h = next; onProgress((k + 1) / net.blocks.length);
  });
  const res = [new Float32Array(frames), new Float32Array(frames), new Float32Array(frames)];
  for (let t = 0; t < frames; t++) for (let c = 0; c < 3; c++) {
    let s = net.out.b[c];
    for (let i = 0; i < C; i++) s += net.out.w[c * C + i] * h[t * C + i];
    res[c][t] = 1 / (1 + Math.exp(-s));
  }
  return { onset: res[0], voice: res[1], hit: res[2] };
}
