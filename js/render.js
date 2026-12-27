// Tiles, tap line and score text on a transparent 2D canvas above the scene.
import { css, mix } from './theme.js';
import { LANES } from './engine/chart.js';

const GRADE_TEXT = { perfect: 'Perfect', great: 'Great', good: 'Good', miss: 'Miss' };

// The point of a tile that is on the line at the right moment, close to its lower edge: some
// people tap when the edge touches the line, others when the tile covers it. Both should count.
const MARK = 0.78;

export class TileView {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d', { alpha: true, desynchronized: true });
    this.fx = Array.from({ length: 24 }, () => ({ on: false })); this.k = 0;
    this.lanes = Array.from({ length: LANES }, () => ({ glow: 0, down: 0 }));
    this.word = { text: '', age: 9, err: 0, grade: '' }; this.comboPop = 0;
  }

  resize() {
    const r = this.cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2.5);
    this.W = r.width; this.H = r.height; this.d = d;
    this.cv.width = Math.round(r.width * d); this.cv.height = Math.round(r.height * d);
    this.g.setTransform(d, 0, 0, d, 0, 0);
    const field = Math.min(this.W, 560);
    this.x0 = (this.W - field) / 2; this.lw = field / LANES;
    this.top = this.H * 0.3;                 // the horizon: tiles come from there
    this.line = this.H * (this.easy ? 0.66 : 0.815); // where a tile is on its beat; relaxed: where thumbs like to tap
    this.th = Math.max(56, Math.min(this.lw * 0.8, this.H * 0.088));
    if (this.theme) this.makeSprites();
  }

  setTheme(t) { this.theme = t; if (this.W) this.makeSprites(); }

  makeSprites() {
    const t = this.theme, d = this.d, w = this.lw - 8, h = this.th, pad = 18;
    const make = (paint, W = w + pad * 2, H = h + pad * 2) => { const c = document.createElement('canvas'); c.width = Math.ceil(W * d); c.height = Math.ceil(H * d); const g = c.getContext('2d'); g.scale(d, d); paint(g, W, H); return c; };
    const white = [1, 1, 1];
    const tile = (a, b, rim, glow) => make(g => {
      g.shadowColor = css(glow, 0.75); g.shadowBlur = 14 * d;
      const f = g.createLinearGradient(0, pad, 0, pad + h); f.addColorStop(0, css(a)); f.addColorStop(0.55, css(mix(a, b, 0.45))); f.addColorStop(1, css(b));
      g.fillStyle = f; rr(g, pad, pad, w, h, 13); g.fill(); g.shadowBlur = 0; g.shadowColor = 'transparent';
      const s = g.createRadialGradient(pad + w / 2, pad + h * 0.3, 2, pad + w / 2, pad + h * 0.3, w * 0.75); s.addColorStop(0, 'rgba(255,255,255,.5)'); s.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = s; rr(g, pad, pad, w, h, 13); g.fill();
      g.lineWidth = 1.5; g.strokeStyle = css(rim, 0.9); rr(g, pad + 0.75, pad + 0.75, w - 1.5, h - 1.5, 12.5); g.stroke();
      // the bar marks the exact moment
      if (!this.easy) { g.fillStyle = css(mix(b, [0.1, 0.05, 0.1], 0.35), 0.6); rr(g, pad + w * 0.3, pad + h * MARK - 1.5, w * 0.4, 3, 1.5); g.fill(); }
    });
    this.sp = {
      pad, w, h,
      tile: tile(mix(t.tile, white, 0.25), t.edge, mix(t.tile, white, 0.7), t.edge),
      hold: tile(mix(t.tile, white, 0.45), mix(t.edge, t.moon, 0.35), white, t.tile),
      burst: make((g, W, H) => { const r = g.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2); r.addColorStop(0, css(mix(t.tile, white, 0.5), 0.95)); r.addColorStop(0.35, css(t.tile, 0.5)); r.addColorStop(1, css(t.edge, 0)); g.fillStyle = r; g.fillRect(0, 0, W, H); }, this.lw * 2, this.lw * 2),
    };
    const g = this.g;
    this.bg = g.createLinearGradient(0, this.top - 20, 0, this.H); this.bg.addColorStop(0, css(t.deep, 0)); this.bg.addColorStop(0.25, css(t.deep, 0.42)); this.bg.addColorStop(1, css(t.deep, 0.62));
    this.beam = g.createLinearGradient(0, this.top, 0, this.H); this.beam.addColorStop(0, css(t.tile, 0)); this.beam.addColorStop(0.8, css(t.tile, 0.34)); this.beam.addColorStop(1, css(t.tile, 0.1));
    const z = this.zone = g.createLinearGradient(0, this.line - this.th * 1.6, 0, this.line + this.th * 1.6); z.addColorStop(0, css(t.tile, 0)); z.addColorStop(0.5, css(t.tile, 0.1)); z.addColorStop(1, css(t.tile, 0));
    this.body = [css(mix(t.tile, t.edge, 0.4), 0.42), css(mix(t.tile, white, 0.3), 0.85), css(mix(t.edge, t.deep, 0.5), 0.3)];
    this.cText = css(mix(t.moon, white, 0.4)); this.cLine = css(mix(t.tile, white, 0.35), 0.85); this.cSep = css(t.moon, 0.1);
    this.cGrade = { perfect: css(mix(t.tile, white, 0.45)), great: css(mix(t.moon, white, 0.2)), good: css(mix(t.hor, white, 0.45)), miss: 'rgba(255,255,255,.55)' };
  }

  laneAt(x) { const f = (x - this.x0) / this.lw, l = Math.max(0, Math.min(LANES - 1, Math.floor(f))); return { lane: l, frac: f - l }; }
  laneX(l) { return this.x0 + (l + 0.5) * this.lw; }

  // Seconds from the beat of a tile until it has left the screen
  gone(fall) { return (this.H - this.line + this.th * MARK) * fall / (this.line - this.top); }

  // The tile under a finger, with room around it for a thumb. now: the song time on the screen
  noteAt(x, y, now, judge, fall) {
    const { lane, frac } = this.laneAt(x), side = frac < 0.22 ? lane - 1 : frac > 0.78 ? lane + 1 : lane, speed = (this.line - this.top) / fall, room = this.th * 0.45; let best = null, bd = Infinity;
    for (let i = judge.head; i < judge.notes.length; i++) {
      const n = judge.notes[i], at = this.line - (n.t - now) * speed; if (at < this.top - this.th * 0.2) break; // still in the haze
      if (n.state !== 0 || (n.lane !== lane && n.lane !== side)) continue;
      const low = at + this.th * (1 - MARK), high = Math.min(at - this.th * MARK, n.end ? Math.max(this.top, this.line - (n.end - now) * speed) : Infinity); if (y > low + room || y < high - room) continue;
      const d = Math.max(0, high - y, y - low) + (n.lane === lane ? 0 : this.th); if (d < bd) { best = n; bd = d; }
    }
    return best;
  }

  hit(note, grade, err, y = this.line) {
    const f = this.fx[this.k++ % this.fx.length]; f.on = true; f.lane = note.lane; f.y = y; f.age = 0; f.grade = grade;
    this.say(grade, err); this.comboPop = 1; this.lanes[note.lane].glow = grade === 'good' ? 0.6 : 1;
  }
  say(grade, err = 0) { this.word.text = GRADE_TEXT[grade]; this.word.grade = grade; this.word.age = 0; this.word.err = err; }

  // now: song time; fall: seconds a tile needs from the horizon to the line
  draw(now, dt, judge, fall, ui) {
    const { g, W, H, sp, lw, th, line, top, x0 } = this;
    g.clearRect(0, 0, W, H);
    g.fillStyle = this.bg; g.fillRect(x0, top - 20, lw * LANES, H - top + 20);
    const speed = (line - top) / fall;
    for (let l = 0; l < LANES; l++) {
      const L = this.lanes[l]; L.glow *= Math.exp(-dt * 7);
      const a = Math.max(L.glow * 0.8, L.down ? 0.7 : 0);
      if (a > 0.02) { g.globalAlpha = a; g.fillStyle = this.beam; g.fillRect(x0 + l * lw, top, lw, H - top); g.globalAlpha = 1; }
    }
    g.fillStyle = this.cSep; for (let l = 0; l <= LANES; l++) g.fillRect(x0 + l * lw - 0.5, top + 10, 1, H - top);
    // tap line with a lantern in each lane
    if (this.easy) { g.fillStyle = this.zone; g.fillRect(x0, line - th * 1.6, lw * LANES, th * 3.2); } // only a soft shine: nothing to wait for
    else { g.fillStyle = this.cLine; g.globalAlpha = 0.85; g.fillRect(x0, line - 1, lw * LANES, 2); }
    if (!this.easy) for (let l = 0; l < LANES; l++) { const L = this.lanes[l], r = 5 + 3 * Math.max(L.glow, L.down ? 0.8 : 0); g.beginPath(); g.arc(this.laneX(l), line, r, 0, 7); g.fill(); }
    g.globalAlpha = 1;

    const notes = judge.notes, ahead = now + fall * 1.08;
    // draw far to near, so that the next tile is always on top
    let last = judge.head; while (last < notes.length && notes[last].t < ahead) last++;
    for (let i = last - 1; i >= judge.head; i--) {
      const n = notes[i];
      if (n.state === 2) continue;
      const y = line - (n.t - now) * speed, x = x0 + n.lane * lw;
      const fade = Math.min(1, Math.max(0, (y - top + th * 0.4) / (th * 1.3)));
      if (n.end) {
        const y0 = n.state === 1 ? (this.easy ? Math.max(top + th, line + n.err * speed) : Math.min(y, line)) : y, // held where it was tapped
          y1 = Math.max(top, line - (n.end - now) * speed);
        if (y1 < y0) {
          g.globalAlpha = (n.state === 3 ? 0.25 : 1) * Math.max(0.35, fade);
          g.fillStyle = this.body[n.state === 1 ? 1 : 0]; rr(g, x + 12, y1, lw - 24, y0 - y1, 12); g.fill();
          g.fillStyle = this.body[n.state === 1 ? 2 : 1]; rr(g, x + lw / 2 - 2, y1 + 8, 4, Math.max(0, y0 - y1 - 8), 2); g.fill();
          if (n.state === 1) { g.globalAlpha = 0.5 + 0.2 * Math.sin(now * 14); const s = lw * 1.5; g.drawImage(sp.burst, x + lw / 2 - s / 2, y0 - s / 2, s, s); }
        }
      }
      if (n.state === 1) continue;
      if (y > H + th) continue;
      g.globalAlpha = n.state === 3 ? 0.28 : fade;
      if (g.globalAlpha > 0.01) g.drawImage(n.end ? sp.hold : sp.tile, x + 4 - sp.pad, y - th * MARK - sp.pad, sp.w + sp.pad * 2, sp.h + sp.pad * 2);
    }
    g.globalAlpha = 1;
    for (const f of this.fx) {
      if (!f.on) continue;
      f.age += dt; const u = f.age / 0.38; if (u >= 1) { f.on = false; continue; }
      const s = lw * (1.1 + u * (f.grade === 'perfect' ? 1.3 : 0.8)); g.globalAlpha = (1 - u) ** 1.6; g.drawImage(sp.burst, this.laneX(f.lane) - s / 2, f.y - s / 2, s, s);
    }
    g.globalAlpha = 1;
    this.hud(now, dt, judge, ui);
  }

  hud(now, dt, judge, ui) {
    const { g, W } = this, w = this.word, cx = W / 2, y = this.H * 0.185; // in the sky, clear of the tiles
    g.textAlign = 'center'; g.textBaseline = 'middle';
    this.comboPop *= Math.exp(-dt * 9); w.age += dt;
    // A dark copy underneath instead of a blurred shadow, which is slow on phones.
    const put = (text, x, y, color) => { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillText(text, x, y + 1.5); g.fillStyle = color; g.fillText(text, x, y); };
    if (judge.combo >= 5) {
      const s = 1 + 0.12 * this.comboPop;
      g.save(); g.translate(cx, y); g.scale(s, s); g.globalAlpha = 0.92; g.font = '300 50px Figtree, sans-serif'; put(judge.combo, 0, 0, this.cText); g.restore();
    }
    if (w.age < 0.6) {
      g.globalAlpha = Math.min(1, (0.6 - w.age) * 4); g.font = '600 19px Figtree, sans-serif'; put(w.text, cx, y + 42, this.cGrade[w.grade]);
      if (!this.easy && w.grade !== 'miss' && w.grade !== 'perfect') { // which side, so that the player can correct
        g.font = '500 14px Figtree, sans-serif'; put(w.err < 0 ? 'early' : 'late', cx, y + 62, this.cGrade[w.grade]);
      }
    }
    g.globalAlpha = 1;
    if (ui.hint) { g.font = `500 ${Math.min(17, W / 23)}px Figtree, sans-serif`; put(ui.hint, cx, this.line + (this.H - this.line) * 0.55, this.cText); }
    if (ui.count) { g.fillStyle = this.cText; g.font = '300 96px Figtree, sans-serif'; g.fillText(ui.count, cx, this.H * 0.5); }
  }
}

export function rr(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
