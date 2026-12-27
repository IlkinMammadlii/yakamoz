// The arithmetic of the tap calibration, separate from the screen so that it can be tested.
export const GAP = 0.75, FIRST = 1.5, BEATS = 4, NEED = 12, SKIP = 2, MAX = 24;
const WIDE = 0.16, LAST = 20; // taps that belong together lie within 160 ms; only the last 20 count

// tap times (s in the pulse track) -> null while there are too few, else { ms, n, steady, usable }
// most: the longest delay (s) this way of listening can have; more means that the player was early
// steady: sure enough to stop. usable: after MAX taps, still a better start than the usual value.
export function solve(taps, most = 0.6) {
  const s = taps.slice(SKIP).slice(-LAST).map(t => (((t - FIRST) % GAP) + GAP) % GAP).sort((a, b) => a - b), N = s.length;
  if (N < NEED) return null;
  const at = i => s[i % N] + (i >= N ? GAP : 0); // the beat is a circle: just before one knock is long after the last
  let from = 0, n = 0; // the tightest crowd of taps; strays do not matter
  for (let i = 0, j = 0; i < N; i++) {
    while (j < i + N && at(j) - at(i) <= WIDE) j++;
    if (j - i > n || (j - i === n && at(j - 1) - at(i) < at(from + n - 1) - at(from))) { from = i; n = j - i; }
  }
  const good = Array.from({ length: n }, (_, k) => at(from + k)), mean = good.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(good.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1)), share = n / N;
  let d = mean % GAP; if (d > 0.69) d -= GAP; // up to 60 ms early, else late; in between it could be either, so it is no measurement
  const usable = share >= 0.6 && d <= most;
  return { ms: Math.round(d * 1000), n, steady: usable && share >= 0.65 && sd / Math.sqrt(n) < 0.012, usable };
}
