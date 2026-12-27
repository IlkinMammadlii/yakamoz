// Song in, analysis out. The result is small (about 100 kB) and is saved with the song;
// charts for every level are made from it in a few milliseconds.
import { computeFeatures, SR, FPS } from './features.js';
import { trackPitch, voicing, melodyNovelty } from './melody.js';
import { onsetCurves, trackBeats } from './beats.js';
import { melodyEvents, hitEvents, refineHits, mergeEvents } from './events.js';
import { netInput, runNet } from './net.js';
import { intensityCurve, findMoments, mood } from './mood.js';

export const ENGINE_VERSION = 1;
const r3 = x => Math.round(x * 1000) / 1000;

export function analyze(L, R = L, onProgress = () => {}, { net = null, debug = false } = {}) {
  const feat = computeFeatures(L, R, p => onProgress(p * (net ? 0.5 : 0.8)));
  const heard = net ? runNet(net, netInput(feat), p => onProgress(0.5 + 0.4 * p)) : null;
  if (!debug) feat.cq = null; // long songs: free what is no longer needed
  const track = trackPitch(feat);
  if (!debug) feat.sal = null;
  const on = voicing(track);
  const nov = melodyNovelty(feat, track, on);
  const mel = melodyEvents(feat, track, on, nov, heard);
  onProgress(0.95);
  const curves = onsetCurves(feat);
  const hits = refineHits(hitEvents(curves, feat), L, R, heard);
  const beat = trackBeats(curves);
  const events = mergeEvents(mel.list, hits, feat, heard);
  const curve = intensityCurve(feat, curves, on);
  onProgress(1);
  const result = {
    version: ENGINE_VERSION, duration: r3(L.length / SR),
    events: events.map(e => ({
      t: r3(e.t), v: r3(e.voice), h: r3(e.hit), lo: r3(e.low), hi: r3(e.high), l: r3(e.loud),
      m: e.midi === null ? null : r3(e.midi), e: r3(e.end), k: e.linked ? 1 : 0, p: r3(e.phrase),
    })),
    beats: beat.beats.map(r3), beatConf: beat.confidence.map(r3),
    curve: Array.from(curve, r3), moments: findMoments(curve), mood: mood(feat, beat, curve),
  };
  if (debug) result.debug = { feat, track, on, nov, mel, curves, hits, beat, heard };
  return result;
}
