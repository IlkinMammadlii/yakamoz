// One play of one song: connects the audio clock, the judge, touch input and the drawing.
import { SongPlayer } from './clock.js';
import { Judge } from './judge.js';
import { CURVE_RATE } from './engine/mood.js';

const DISPLAY_LEAD = 0.012; // a frame drawn now is seen about 12 ms later
const LEAD_IN = 2.2;

export class Game {
  // o: { ctx, scene, view, buffer, chart, analysis, latency, visual, speed, strict, haptics, tick, onEnd, onHud }
  constructor(o) {
    Object.assign(this, o);
    this.player = new SongPlayer(o.ctx);
    const v = o.view; v.easy = !o.strict; v.resize();
    this.fall = o.chart.fall / o.speed * (o.strict ? 1 : 0.85); // relaxed tiles have a shorter way to their beat
    this.judge = new Judge(o.chart.notes, { strict: o.strict, late: this.gone(), onEvent: e => this.event(e) });
    this.pointers = new Map(); this.state = 'idle'; this.log = null;
    this.frame = this.frame.bind(this); this.down = this.down.bind(this); this.up = this.up.bind(this); this.cancel = this.cancel.bind(this); this.hide = this.hide.bind(this);
    this.nextMoment = 0; this.ui = { count: 0, hint: o.hint || '' }; this.lastPress = -9; this.keep = [];
  }

  start(from = 0) {
    const el = this.view.cv;
    el.addEventListener('touchstart', this.down, { passive: false }); el.addEventListener('touchend', this.up, { passive: false }); el.addEventListener('touchcancel', this.cancel, { passive: false });
    el.addEventListener('mousedown', this.down); window.addEventListener('mouseup', this.up);
    this.key = e => this.keyboard(e); window.addEventListener('keydown', this.key); window.addEventListener('keyup', this.key);
    document.addEventListener('visibilitychange', this.hide);
    this.play(from, LEAD_IN);
    this.last = performance.now(); this.raf = requestAnimationFrame(this.frame);
  }

  play(from, lead) { this.player.play(this.buffer, from, lead, this.latency); this.state = 'playing'; this.resumeAt = lead ? from : null; }

  gone() { return this.view.gone(this.fall) + Math.max(0, -this.visual); } // s from the beat until a tile has left the screen

  // Song time the player's finger or eye refers to.
  heard(at) { return this.player.positionAt(at); }

  // Heard so far: the run-in is over once the old place is reached again.
  frame(at) {
    this.raf = requestAnimationFrame(this.frame);
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    if (this.state === 'playing') {
      if (this.ctx.state !== 'running') { this.onHidden?.(); return; } // a call, or the sound device went away
      this.player.tick();
      const t = this.heard(now), seen = t + DISPLAY_LEAD + this.visual;
      if (this.resumeAt !== null && t >= this.resumeAt) this.resumeAt = null;
      this.ui.count = this.resumeAt !== null && t < this.resumeAt ? Math.min(3, Math.ceil((this.resumeAt - t) / 0.7)) : 0;
      if (!this.strict) this.judge.late = Math.max(0.3, this.gone()); // the screen may have been turned
      if (this.autoplay) this.auto(t);
      if (!this.player.clock.still(now)) this.judge.update(t); // no misses while the sound is stuck
      const a = this.analysis, i = Math.max(0, Math.min(a.curve.length - 1, Math.floor(t * CURVE_RATE)));
      this.scene.targetEnergy = t < 0 ? 0.15 : a.curve[i];
      while (this.nextMoment < a.moments.length && a.moments[this.nextMoment].t <= t) { const m = a.moments[this.nextMoment++]; if (t - m.t < 0.5) { this.scene.pulse = 0.6 + m.size; this.scene.bloom = Math.max(this.scene.bloom, 0.6 + 0.6 * m.size); } }
      this.view.draw(seen, dt, this.judge, this.fall, this.ui);
      this.onHud(this.judge, Math.max(0, Math.min(1, t / this.buffer.duration)));
      if (this.judge.failed) this.finish(); else if (t > this.buffer.duration + 0.3 || (this.judge.finished && t > this.endTime())) this.finish();
    }
    if (this.state !== 'playing') return; // the picture rests during a pause
    this.half = !this.half; if (dt > 0.012 || this.half) this.scene.draw(this.sceneDt = (this.sceneDt || 0) + dt), this.sceneDt = 0; else this.sceneDt = (this.sceneDt || 0) + dt;
  }
  // After the last tile the song plays out, but not its trailing silence.
  endTime() {
    if (this.over) return this.over;
    const c = this.analysis.curve; let i = c.length - 1; while (i > 0 && c[i] < 0.05) i--;
    return this.over = Math.min(this.buffer.duration, Math.max(i / CURVE_RATE + 2, this.judge.notes.reduce((m, n) => Math.max(m, n.end ?? n.t), 0) + 2));
  }

  down(e) {
    if (e.cancelable) e.preventDefault();
    if (this.state !== 'playing' || this.autoplay) return;
    // e.timeStamp is when the finger landed, not when the browser got round to telling us
    const at = goodStamp(e.timeStamp), t = this.heard(at);
    for (const p of e.changedTouches || [{ identifier: 'mouse', clientX: e.clientX, clientY: e.clientY }]) this.press(p.identifier, p.clientX, t, p.clientY);
  }
  press(id, x, t, y) {
    const { lane, frac } = this.view.laneAt(x);
    this.pointers.set(id, lane); this.view.lanes[lane].down++;
    this.touchY = y; this.judge.advance(t - this.judge.late); // first, so that a tile that is over hides no other
    this.judge.press(lane, t, id, frac, y === undefined ? null : this.view.noteAt(x, y, t + DISPLAY_LEAD + this.visual, this.judge, this.fall));
  }
  up(e) {
    if (e.type !== 'mouseup' && e.cancelable) e.preventDefault();
    const t = this.heard(goodStamp(e.timeStamp));
    for (const p of e.changedTouches || [{ identifier: 'mouse' }]) this.lift(p.identifier, t);
  }
  // Android took the touch away (a call, the notification shade): not the player's doing.
  cancel(e) {
    for (const p of e.changedTouches) { for (const n of this.judge.notes) if (n.state === 1 && n.pointer === p.identifier) this.judge.finishHold(n, n.to); this.lift(p.identifier, 0); }
  }
  lift(id, t) {
    if (!this.pointers.has(id)) return;
    const l = this.pointers.get(id); this.pointers.delete(id); this.view.lanes[l].down = Math.max(0, this.view.lanes[l].down - 1);
    if (this.state === 'playing') this.judge.release(id, t);
  }
  keyboard(e) {
    const l = ['d', 'f', 'j', 'k'].indexOf(e.key.toLowerCase());
    if (e.key === 'Escape' && e.type === 'keydown') { this.onPauseKey?.(); return; }
    if (l < 0 || e.repeat || this.autoplay) return;
    const t = this.heard(goodStamp(e.timeStamp));
    if (e.type === 'keydown') { if (this.state === 'playing') this.press('k' + l, this.view.laneX(l), t); } else this.lift('k' + l, t);
  }

  event(e) {
    const v = this.view;
    if (e.type === 'hit') {
      const y = e.touched ? this.touchY : v.line; v.hit(e.note, e.grade, e.err, y); if (this.judge.errors.length + (this.strict ? 0 : this.judge.loose) >= 3) this.ui.hint = '';
      this.scene.ripple(v.laneX(e.note.lane) / v.W, y / v.H, e.grade === 'perfect' ? 1 : 0.6);
      this.scene.pulse = Math.max(this.scene.pulse, 0.25); this.scene.bloom = Math.min(1.1, Math.max(this.scene.bloom, 0.1) + 0.02);
      if (this.haptics && navigator.vibrate) navigator.vibrate(e.note.pair ? 16 : 9);
      if (this.tick) this.tick();
    } else if (e.type === 'miss') { v.say('miss'); this.scene.bloom *= 0.7; }
    else if (e.type === 'holdEnd' && e.held === 1) { this.scene.ripple(v.laneX(e.note.lane) / v.W, v.line / v.H, 0.7); }
    if (this.log) this.log.push({ type: e.type, t: e.t, err: e.err, i: e.note?.i });
  }

  // For demos and tests: plays perfectly.
  auto(t) {
    for (let i = this.judge.head; i < this.judge.notes.length; i++) { const n = this.judge.notes[i]; if (n.t > t) break; if (n.state === 0) this.judge.press(n.lane, n.t, 'auto' + i); }
  }

  hide() { if (document.hidden && this.state === 'playing') this.onHidden?.(); }
  pause() {
    if (this.state !== 'playing') return;
    this.player.stop(); this.pausedAt = Math.max(0, this.player.pos, this.resumeAt ?? 0); // pausing again in the run-in does not walk backwards
    this.state = 'paused';
    for (const n of this.judge.notes) if (n.state === 1) this.judge.finishHold(n, n.to); // a pause never costs a held note
    for (const id of [...this.pointers.keys()]) this.lift(id, this.pausedAt);
  }
  resume() {
    if (this.state !== 'paused') return;
    // Run in from a little earlier; tiles that were already judged stay judged.
    const want = this.pausedAt - 1.6; this.play(Math.max(0, want), Math.max(0, -want)); this.resumeAt = this.pausedAt; this.last = performance.now();
  }
  finish() { if (this.state === 'done') return; this.state = 'done'; const failed = this.judge.failed; if (!this.strict) { for (const n of this.judge.notes) if (n.state === 1) this.judge.finishHold(n, n.to); this.judge.advance(Infinity); } this.close(failed); this.onEnd(this.judge.result(), this.judge.errors); }
  close(keepRunning) {
    this.state = this.state === 'done' ? 'done' : 'closed'; this.lastPos = this.player.playing ? this.player.positionAt() : this.player.pos; this.player.dispose(); cancelAnimationFrame(this.raf);
    const el = this.view.cv; el.removeEventListener('touchstart', this.down); el.removeEventListener('touchend', this.up); el.removeEventListener('touchcancel', this.cancel); el.removeEventListener('mousedown', this.down);
    window.removeEventListener('mouseup', this.up); window.removeEventListener('keydown', this.key); window.removeEventListener('keyup', this.key); document.removeEventListener('visibilitychange', this.hide);
    for (const l of this.view.lanes) l.down = 0;
  }
}

// Event stamps share the clock of performance.now(); some browsers have sent epoch or zero values.
export function goodStamp(ts) { const now = performance.now(); return ts > 0 && ts <= now + 5 && now - ts < 250 ? ts : now; }
