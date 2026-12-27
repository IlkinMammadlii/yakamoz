// Original silhouettes of the Bosphorus shore. Red channel: solid shape. Green: lit windows.
import { mulberry } from './engine/util.js';
export const SKY_W = 1024, SKY_H = 256;

export function drawSkyline(kind, seed) {
  const cv = document.createElement('canvas'); cv.width = SKY_W; cv.height = SKY_H;
  const g = cv.getContext('2d'), rnd = mulberry(seed + 11), base = SKY_H;
  g.fillStyle = '#000'; g.fillRect(0, 0, SKY_W, SKY_H);
  g.globalCompositeOperation = 'lighter';
  const solid = () => { g.fillStyle = '#f00'; g.strokeStyle = '#f00'; };
  const light = (x, y, w = 2, h = 3, a = 1) => { g.fillStyle = `rgba(0,255,0,${a})`; g.fillRect(x, y, w, h); solid(); };
  solid();

  const hill = (h, amp, f, p) => {
    g.beginPath(); g.moveTo(0, base);
    for (let x = 0; x <= SKY_W; x += 8) g.lineTo(x, base - h - amp * (Math.sin(x * f + p) + 0.5 * Math.sin(x * f * 2.3 + p * 2)));
    g.lineTo(SKY_W, base); g.fill();
    return x => base - h - amp * (Math.sin(x * f + p) + 0.5 * Math.sin(x * f * 2.3 + p * 2));
  };
  const houses = (ground, x0, x1, tall) => {
    for (let x = x0; x < x1;) {
      const w = 10 + rnd() * 20, h = 8 + rnd() * tall, y = ground(x + w / 2) - h;
      g.fillRect(x, y, w, h + 30);
      if (rnd() < 0.55) { g.beginPath(); g.moveTo(x - 1, y); g.lineTo(x + w / 2, y - 6 - rnd() * 4); g.lineTo(x + w + 1, y); g.fill(); }
      for (let i = 3; i < w - 3; i += 5) for (let j = 4; j < h + 12; j += 7) if (rnd() < 0.3) light(x + i, y + j, 2, 3, 0.35 + rnd() * 0.65);
      x += w + (rnd() < 0.2 ? 5 : 0);
    }
  };
  const minaret = (x, y, h, s = 1) => {
    const w = 5 * s;
    g.fillRect(x - w / 2, y - h, w, h);
    for (const k of [0.5, 0.72]) g.fillRect(x - w * 0.95, y - h * k, w * 1.9, 3 * s);
    g.beginPath(); g.moveTo(x - w * 0.62, y - h); g.lineTo(x, y - h - 26 * s); g.lineTo(x + w * 0.62, y - h); g.fill();
    light(x - 2, y - h * 0.5 - 3, 4, 2); light(x - 2, y - h * 0.72 - 3, 4, 2);
  };
  const dome = (x, y, r, flat = 0.82) => { g.beginPath(); g.ellipse(x, y, r, r * flat, 0, Math.PI, 0); g.fill(); g.fillRect(x - 1, y - r * flat - 9, 2, 10); };
  const mosque = (x, y, s) => {
    g.fillRect(x - 58 * s, y - 34 * s, 116 * s, 60 * s);
    dome(x, y - 52 * s, 36 * s); g.fillRect(x - 36 * s, y - 53 * s, 72 * s, 22 * s);
    dome(x - 38 * s, y - 34 * s, 20 * s); dome(x + 38 * s, y - 34 * s, 20 * s);
    dome(x - 60 * s, y - 22 * s, 12 * s); dome(x + 60 * s, y - 22 * s, 12 * s);
    g.fillRect(x - 72 * s, y - 22 * s, 144 * s, 40 * s);
    for (let i = -5; i <= 5; i++) { light(x + i * 6 * s, y - 47 * s, 2, 4, 0.8); light(x + i * 10 * s, y - 14 * s, 3, 6, 0.9); }
    minaret(x - 78 * s, y + 6, 128 * s, s); minaret(x + 78 * s, y + 6, 128 * s, s);
    if (s > 0.8) { minaret(x - 100 * s, y + 6, 104 * s, s * 0.9); minaret(x + 100 * s, y + 6, 104 * s, s * 0.9); }
  };
  const tower = (x, y, s) => { // Galata-like round tower with a cone
    g.fillRect(x - 15 * s, y - 92 * s, 30 * s, 110 * s); g.fillRect(x - 18 * s, y - 80 * s, 36 * s, 5 * s);
    g.fillRect(x - 18 * s, y - 96 * s, 36 * s, 6 * s); g.fillRect(x - 12 * s, y - 108 * s, 24 * s, 14 * s);
    g.beginPath(); g.moveTo(x - 16 * s, y - 107 * s); g.lineTo(x, y - 152 * s); g.lineTo(x + 16 * s, y - 107 * s); g.fill();
    for (let i = -2; i <= 2; i++) { light(x + i * 6 * s - 1, y - 91 * s, 3, 5); light(x + i * 5 * s - 1, y - 104 * s, 2, 5, 0.8); }
    light(x - 2, y - 55 * s, 4, 6, 0.8); light(x - 2, y - 28 * s, 4, 6, 0.6);
  };
  const bridge = () => {
    const y = base - 62, a = 250, b = 790, top = base - 188;
    g.lineWidth = 5; g.beginPath(); g.moveTo(-10, y + 16); g.quadraticCurveTo(SKY_W / 2, y - 22, SKY_W + 10, y + 16); g.stroke();
    for (const x of [a, b]) { g.fillRect(x - 9, top, 5, base - top); g.fillRect(x + 4, top, 5, base - top); for (const k of [0, 0.3, 0.6]) g.fillRect(x - 9, top + (y - top) * k, 18, 4); }
    g.lineWidth = 2.2; g.beginPath(); g.moveTo(a, top); g.quadraticCurveTo((a + b) / 2, y + 38 - 44, b, top); g.stroke();
    g.beginPath(); g.moveTo(a, top); g.lineTo(-10, y + 12); g.moveTo(b, top); g.lineTo(SKY_W + 10, y + 12); g.stroke();
    g.lineWidth = 0.9;
    for (let x = a + 18; x < b; x += 18) { const u = (x - a) / (b - a), c = top * (1 - u) ** 2 + 2 * u * (1 - u) * (y - 6) + top * u * u; g.beginPath(); g.moveTo(x, c); g.lineTo(x, y); g.stroke(); light(x - 1, c - 1, 2.4, 2.4, 0.9); }
    for (let x = 6; x < SKY_W; x += 15) light(x, y - 3 + ((x - 512) / 512) ** 2 * 17, 2.5, 2.5, 0.95);
    light(a - 3, top - 5, 5, 4); light(b - 3, top - 5, 5, 4);
  };

  if (kind === 'oldcity') {
    const h = hill(26, 9, 0.006, seed); houses(h, 0, SKY_W, 20);
    mosque(330, h(330) + 6, 1.05); mosque(760, h(760) + 8, 0.72);
  } else if (kind === 'galata') {
    const h = hill(34, 14, 0.005, seed + 2); houses(h, 0, SKY_W, 34);
    tower(560, h(560) + 6, 1.15); mosque(170, h(170) + 12, 0.55);
  } else if (kind === 'bridge') {
    const h = hill(18, 8, 0.007, seed + 4); houses(h, 0, 230, 22); houses(h, 800, SKY_W, 22); bridge(); mosque(120, h(120) + 10, 0.5);
  } else {
    const h = hill(14, 6, 0.006, seed + 1); houses(h, 0, SKY_W, 15); mosque(850, h(850) + 10, 0.55);
    const x = 420, y = base; // the maiden's tower on its rock
    g.fillRect(x - 62, y - 16, 124, 16); g.fillRect(x - 44, y - 40, 60, 30); g.fillRect(x + 10, y - 98, 30, 90);
    g.fillRect(x + 6, y - 102, 38, 5); g.fillRect(x + 15, y - 118, 20, 18);
    dome(x + 25, y - 118, 13); g.fillRect(x + 24, y - 152, 2, 26);
    for (let i = 0; i < 5; i++) light(x - 38 + i * 11, y - 32, 3, 6); for (let i = 0; i < 3; i++) light(x + 14 + i * 9, y - 90, 3, 7);
    light(x + 23, y - 112, 5, 8);
  }
  return cv;
}
