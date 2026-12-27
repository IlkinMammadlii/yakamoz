// Measures the delay between "the phone plays it" and "I tap to it", for one way of listening.
import { SongPlayer } from './clock.js';
import { goodStamp } from './game.js';
import { $, dialog, esc } from './ui.js';
import { GAP, FIRST, BEATS, NEED, SKIP, solve } from './tapmath.js';

export function pulseBuffer(ctx) {
  const sr = ctx.sampleRate, b = ctx.createBuffer(1, Math.ceil((FIRST + BEATS * GAP + 1) * sr), sr), d = b.getChannelData(0);
  for (let k = 0; k < BEATS; k++) { // a soft wooden knock with a very sharp start
    const o = Math.round((FIRST + k * GAP) * sr), f = k % 4 ? 660 : 880;
    for (let i = 0; i < 0.12 * sr; i++) { const t = i / sr; d[o + i] = 0.7 * Math.exp(-t * 42) * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 60)) * Math.min(1, i / 12); }
  }
  return b;
}

// Resolves with the delay in ms, or undefined when cancelled.
export function calibrate(ctx, name) {
  const player = new SongPlayer(ctx), buffer = pulseBuffer(ctx); let raf = 0, taps = [], stage = 'idle', ms = 0;
  const loop = () => { raf = requestAnimationFrame(loop); if (player.playing) { player.tick(); if (stage === 'check') paint(); if (player.positionAt() > FIRST + BEATS * GAP) player.play(buffer, 0, 0, player.latency); } };
  let paint = () => {};
  return dialog(`<div data-one style="display:grid;gap:14px"><h2>Match your ${esc(name)}</h2>
      <p>You will hear a steady knock. Close your eyes and tap the field together with what you <b>hear</b>, ${NEED + SKIP} times.</p>
      <button class="pads" aria-label="Tap here"><span class="display" style="font-size:27px">Tap to start the sound</span><span class="dots">${'<i></i>'.repeat(NEED)}</span></button>
      <button class="btn quiet" data-x>Cancel</button></div>
    <div data-two hidden style="display:grid;gap:14px"><h2>Does it look right?</h2>
      <p>Each light should touch the line exactly when you hear the knock. If not, move the slider.</p>
      <canvas id="check"></canvas>
      <label class="field"><span>Sound delay: <output></output></span><input type="range" min="-60" max="600" step="5"></label>
      <div class="btns"><button class="btn main" data-ok>Save</button><button class="btn quiet" data-again>Tap again</button></div></div>`,
  (el, done) => {
    const pad = $('.pads', el), label = $('.display', pad), dots = [...pad.querySelectorAll('i')], range = $('input', el), out = $('output', el), cv = $('#check', el);
    const begin = () => { taps = []; dots.forEach(d => d.classList.remove('on')); stage = 'listen'; player.play(buffer, 0, 0, 0); label.textContent = 'Listen, then tap along'; };
    const tap = e => {
      e.preventDefault();
      if (stage === 'idle') { ctx.resume(); begin(); return; }
      if (stage !== 'listen') return;
      const t = player.positionAt(goodStamp(e.timeStamp)); if (t < FIRST - 0.2) return;
      taps.push(t); pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 90);
      const n = taps.length - SKIP; if (n > 0) dots[n - 1]?.classList.add('on'); label.textContent = n > 0 ? `${Math.max(0, NEED - n)} more` : 'Good, keep going';
      const r = solve(taps); if (!r) return;
      if (!r.steady) { label.textContent = 'Those taps were uneven. Once more, relaxed.'; taps = []; dots.forEach(d => d.classList.remove('on')); return; }
      stage = 'check'; ms = r.ms; $('[data-one]', el).hidden = true; $('[data-one]', el).style.display = 'none'; const two = $('[data-two]', el); two.hidden = false; two.style.display = 'grid'; set(ms);
    };
    const set = v => { ms = Math.round(v); range.value = ms; out.textContent = `${ms} ms`; player.latency = ms / 1000; };
    pad.addEventListener('touchstart', tap, { passive: false }); pad.addEventListener('mousedown', tap);
    pad.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') tap(e); });
    range.oninput = () => set(+range.value);
    $('[data-again]', el).onclick = () => { const one = $('[data-one]', el), two = $('[data-two]', el); two.hidden = true; two.style.display = 'none'; one.hidden = false; one.style.display = 'grid'; begin(); };
    $('[data-x]', el).onclick = () => done(undefined); $('[data-ok]', el).onclick = () => done(ms);
    paint = () => {
      const d = Math.min(3, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (cv.width !== Math.round(W * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
      const g = cv.getContext('2d'), t = player.positionAt() + 0.012, line = H * 0.8, css = getComputedStyle(document.documentElement); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      const ph = (((t - FIRST) % GAP) + GAP) % GAP, beat = Math.floor((t - FIRST) / GAP), flash = beat < 0 || beat >= BEATS ? 0 : Math.max(0, 1 - ph / 0.16);
      g.strokeStyle = g.fillStyle = css.getPropertyValue('--tile'); g.lineWidth = 2 + 4 * flash; g.beginPath(); g.moveTo(20, line); g.lineTo(W - 20, line); g.stroke();
      for (let k = -1; k < 3; k++) { if (beat + k < 0 || beat + k >= BEATS) continue; const y = line - (k * GAP - ph) * H * 0.62; g.globalAlpha = y > line + 2 ? Math.max(0, 1 - (y - line) / 40) : 1; g.beginPath(); g.arc(W / 2, y, 15, 0, 7); g.fill(); } g.globalAlpha = 1;
    };
    loop();
  }, { full: true, onClose: () => { cancelAnimationFrame(raf); player.dispose(); } });
}
