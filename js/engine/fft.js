// Complex radix-2 FFT with precomputed tables. One complex transform carries two real
// signals (left in the real part, right in the imaginary part), which halves the work.
export class FFT {
  constructor(n) {
    if (n & (n - 1)) throw new Error('FFT size must be a power of two');
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.re = new Float64Array(n);
    this.im = new Float64Array(n);
  }

  // Transforms this.re / this.im in place. Input must have been written in bit-reversed
  // order with load().
  run() {
    const { n, re, im, cos, sin } = this;
    for (let i = 0; i < n; i += 2) {
      const a = re[i], b = im[i], c = re[i + 1], d = im[i + 1];
      re[i] = a + c; im[i] = b + d; re[i + 1] = a - c; im[i + 1] = b - d;
    }
    for (let size = 4; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = -sin[k * step];
        for (let i = k; i < n; i += size) {
          const j = i + half;
          const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
          re[j] = re[i] - xr; im[j] = im[i] - xi;
          re[i] += xr; im[i] += xi;
        }
      }
    }
  }

  // Loads n samples of two real signals around `start` (zero outside), multiplied by `win`.
  load(a, b, start, win) {
    const { n, re, im, rev } = this, len = a.length;
    for (let i = 0; i < n; i++) {
      const s = start + i, r = rev[i];
      if (s >= 0 && s < len) { re[r] = a[s] * win[i]; im[r] = b[s] * win[i]; }
      else { re[r] = 0; im[r] = 0; }
    }
  }
}

export function hann(n) {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}
