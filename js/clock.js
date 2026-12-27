// Exact song position.
//
// AudioContext.currentTime moves in steps of one audio buffer and is read at uneven moments.
// performance.now() is smooth but does not know about the audio. AudioClock compares the two
// all the time and keeps the best fit, so song time is smooth AND locked to the sound card.
// Everything that delays the sound after that point (Bluetooth above all) is constant and is
// measured once by the tap calibration.
export class AudioClock {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.reset();
  }

  reset() {
    this.samples = [];      // {at, d}: d = context time minus wall time, in ms
    this.offset = null;
    this.jumps = 0;
    this.moved = null;      // wall time at which the context time last moved
    this.steps = []; this.step = 0.02;       // how far it usually moves at once (one audio buffer), s
  }

  // No movement for this long (ms) means that the sound has stopped, not just a big buffer.
  get limit() { return Math.max(110, this.step * 2500); }
  still(at = this.now()) { return this.moved !== null && at - this.moved > Math.max(60, this.step * 1600); }

  // Call every frame with ctx.currentTime (s).
  sample(ctxTime, at = this.now()) {
    const d = ctxTime * 1000 - at, s = this.samples;
    if (s.length && s[s.length - 1].c === ctxTime) return; // same buffer, nothing new
    if (this.moved !== null && at - this.moved > this.limit && s.length && ctxTime - s[s.length - 1].c < (at - this.moved) / 1000 - 0.06) {
      this.samples = [{ at, d, c: ctxTime }]; this.offset = d; this.moved = at; this.jumps++; return; // the sound had stood still
    }
    if (s.length) { // the median, so that one late picture does not count as a big buffer
      this.steps.push(ctxTime - s[s.length - 1].c); if (this.steps.length > 9) this.steps.shift();
      this.step = Math.min(0.2, [...this.steps].sort((a, b) => a - b)[this.steps.length >> 1]);
    }
    this.moved = at;
    s.push({ at, d, c: ctxTime });
    while (s.length > 2 && at - s[0].at > 2500) s.shift();
    // A read just after a buffer switch has the largest d, and that one is the truth.
    let top = -Infinity, recent = -Infinity, rc = 0;
    for (const x of s) { if (x.d > top) top = x.d; if (at - x.at < 400) { rc++; if (x.d > recent) recent = x.d; } }
    if (this.offset === null) { this.offset = top; return; }
    if (rc >= 6 && Math.abs(recent - this.offset) > 25) {
      // The audio really stalled or jumped (a glitch or a device switch): follow at once.
      this.samples = s.filter(x => at - x.at < 400);
      this.offset = recent; this.jumps++;
      return;
    }
    this.offset += (top - this.offset) * 0.06;
  }

  // Context time (s) at a wall-clock moment (ms), smooth.
  // If the sound stands still (a Bluetooth dropout), song time stands still too.
  timeAt(at = this.now()) { return this.offset === null ? 0 : (Math.min(at, this.moved === null ? at : this.moved + this.limit) + this.offset) / 1000; }
}

// Plays one decoded song and answers "where in the song is the listener right now?".
export class SongPlayer {
  constructor(ctx) {
    this.ctx = ctx; this.clock = new AudioClock(); this.gain = ctx.createGain();
    this.gain.connect(ctx.destination); this.src = null; this.latency = 0; this.startCtx = 0; this.startPos = 0;
    this.playing = false; this.buffer = null; this.pos = 0;
  }

  // latency: seconds from "the context plays it" to "I hear it and my tap arrives"
  play(buffer, from = 0, lead = 0, latency = 0) {
    this.stop();
    this.buffer = buffer; this.latency = latency;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer; src.connect(this.gain);
    const at = this.ctx.currentTime + 0.12 + lead;
    const g = this.gain.gain;
    g.cancelScheduledValues(0); g.setValueAtTime(from > 0.05 ? 0.0001 : 1, at);
    if (from > 0.05) g.exponentialRampToValueAtTime(1, at + 0.5);
    src.start(at, Math.max(0, from));
    this.src = src; this.startCtx = at; this.startPos = from; this.playing = true;
    this.clock.reset(); this.clock.sample(this.ctx.currentTime);
  }

  tick() { this.clock.sample(this.ctx.currentTime); }

  // Song position (s) that the listener hears at wall time `at` (ms). Negative before the start.
  positionAt(at = performance.now()) {
    if (!this.playing) return this.pos;
    return this.clock.timeAt(at) - this.startCtx + this.startPos - this.latency;
  }

  dispose() { this.stop(); this.gain.disconnect(); this.buffer = null; }

  stop() {
    // never beyond what the context has really played: after a call the wall clock is far ahead
    if (this.playing) this.pos = Math.min(this.positionAt(), this.ctx.currentTime + 0.06 - this.startCtx + this.startPos - this.latency);
    this.playing = false;
    if (this.src) { try { this.src.stop(); } catch { /* not started */ } this.src.disconnect(); this.src = null; }
  }
}
