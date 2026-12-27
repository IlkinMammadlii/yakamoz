// The arithmetic of the tap calibration, separate from the screen so that it can be tested.
export const GAP = 0.75, FIRST = 1.5, BEATS = 40, NEED = 16, SKIP = 3;

// tap times (s in the pulse track) -> { ms, spread, n } or null while there are too few
export function solve(taps) {
  const e = taps.slice(SKIP).map(t => { const k = Math.round((t - FIRST - 0.2) / GAP); return t - FIRST - k * GAP; }); // -175..+575 ms
  if (e.length < NEED) return null;
  const s = [...e].sort((a, b) => a - b), med = s[s.length >> 1];
  const good = e.filter(x => Math.abs(x - med) < 0.09), dev = good.map(x => Math.abs(x - med)).sort((a, b) => a - b);
  const mean = good.reduce((a, b) => a + b, 0) / good.length;
  return { ms: Math.max(-60, Math.min(600, Math.round(((mean + med) / 2) * 1000))), spread: Math.round(dev[dev.length >> 1] * 1000), n: good.length, steady: good.length >= NEED * 0.75 && dev[dev.length >> 1] < 0.035 };
}
