// Every song gets its own night on the Bosphorus: colours, moon, shore and weather.
// The choice follows the mood found in the music; the song id decides the details.
const NIGHTS = [
  // name, sky top / middle / horizon, deep water, moon, tile light / tile edge, mood (valence, energy, brightness), extras
  { id: 'dusk', name: 'Violet dusk', top: '#1b1440', mid: '#56306b', hor: '#e08a6a', deep: '#0f0c26', moon: '#ffe2c4', tile: '#ffd9a0', edge: '#f08a6b', mood: [0.65, 0.5, 0.45], stars: 0.35, fog: 0.25 },
  { id: 'bluehour', name: 'Blue hour', top: '#06183a', mid: '#134674', hor: '#7fb0c9', deep: '#041022', moon: '#f4f1df', tile: '#ffe9b8', edge: '#e3b45c', mood: [0.7, 0.35, 0.3], stars: 0.45, fog: 0.35 },
  { id: 'midnight', name: 'Clear midnight', top: '#02050f', mid: '#0a1a3c', hor: '#25477a', deep: '#02060f', moon: '#fff6dc', tile: '#ffdf94', edge: '#d99a35', mood: [0.3, 0.45, 0.3], stars: 1, fog: 0.1 },
  { id: 'moonrise', name: 'Amber moonrise', top: '#0b0a22', mid: '#2c2050', hor: '#a45a3c', deep: '#08071a', moon: '#ffb765', tile: '#ffc978', edge: '#e2703a', mood: [0.35, 0.65, 0.5], stars: 0.6, fog: 0.2, big: 1 },
  { id: 'mist', name: 'Mist before dawn', top: '#1a2338', mid: '#43506b', hor: '#c7a99c', deep: '#111a2b', moon: '#efe6dc', tile: '#fff0d6', edge: '#d7a184', mood: [0.45, 0.2, 0.2], stars: 0.1, fog: 0.9 },
  { id: 'rain', name: 'Rain on the strait', top: '#050d14', mid: '#12303a', hor: '#3f6d6c', deep: '#030a10', moon: '#cfe3dd', tile: '#ffd2a8', edge: '#ee7f5b', mood: [0.12, 0.35, 0.35], stars: 0, fog: 0.5, rain: 1 },
  { id: 'glow', name: 'Glowing sea', top: '#020814', mid: '#062a42', hor: '#1a6d7c', deep: '#011019', moon: '#e2fff4', tile: '#d8fff0', edge: '#4fd3b8', mood: [0.55, 0.75, 0.7], stars: 0.8, fog: 0.1, sea: 1 },
  { id: 'redmoon', name: 'Red moon', top: '#0c0410', mid: '#38102c', hor: '#8f2f35', deep: '#0a030c', moon: '#ff8d6b', tile: '#ffc9a3', edge: '#e4505a', mood: [0.1, 0.8, 0.5], stars: 0.5, fog: 0.15, big: 1 },
];
export const NIGHT_COUNT = NIGHTS.length;
export const SHORES = ['oldcity', 'galata', 'bridge', 'maiden'];

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
export const css = (c, a = 1) => `rgba(${c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(',')},${a})`;
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function rotateHue(c, deg) {
  const a = (deg * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a), l = [0.213, 0.715, 0.072];
  const m = [
    l[0] + k * (1 - l[0]) - s * l[0], l[1] - k * l[1] - s * l[1], l[2] - k * l[2] + s * (1 - l[2]),
    l[0] - k * l[0] + s * 0.143, l[1] + k * (1 - l[1]) + s * 0.14, l[2] - k * l[2] - s * 0.283,
    l[0] - k * l[0] - s * (1 - l[0]), l[1] - k * l[1] + s * l[1], l[2] + k * (1 - l[2]) + s * l[2],
  ];
  return [0, 3, 6].map(i => Math.min(1, Math.max(0, c[0] * m[i] + c[1] * m[i + 1] + c[2] * m[i + 2])));
}

// Which night suits a new song. Nights that the library already uses a lot step back, so
// that songs of a similar mood still look different. used: how often each night is taken.
export function pickNight(songId, mood, used = []) {
  const h = hash(songId), most = Math.max(1, ...used); let best = Infinity, k = 0;
  NIGHTS.forEach((n, i) => {
    const d = Math.hypot(n.mood[0] - mood.valence, n.mood[1] - mood.energy, (n.mood[2] - mood.brightness) * 0.8) + 0.1 * (((h >>> (i * 3)) & 7) / 7) + 0.75 * ((used[i] || 0) / most);
    if (d < best) { best = d; k = i; }
  });
  return k;
}

// look: the night stored with the song (picked at import, or by "Change the night").
export function themeFor(songId, mood, look = null) {
  const h = hash(songId || 'yakamoz');
  let k = 0;
  if (look !== null && look !== undefined) k = ((look % NIGHTS.length) + NIGHTS.length) % NIGHTS.length;
  else if (mood) k = pickNight(songId, mood);
  else k = h % NIGHTS.length;
  const n = NIGHTS[k], turn = ((h >>> 5) % 17) - 8;
  const c = key => rotateHue(rgb(n[key]), turn);
  return {
    id: n.id, index: k, name: n.name, seed: h % 1000,
    top: c('top'), mid: c('mid'), hor: c('hor'), deep: c('deep'), moon: rgb(n.moon), tile: rgb(n.tile), edge: rgb(n.edge),
    stars: n.stars, fog: n.fog, rain: n.rain || 0, sea: n.sea || 0,
    shore: SHORES[(h >>> 9) % SHORES.length],
    moonX: 0.2 + 0.6 * (((h >>> 12) % 100) / 100),
    moonSize: n.big ? 0.105 : 0.055 + 0.02 * (((h >>> 19) % 10) / 10),
    moonPhase: n.big ? 0 : [0, 0.35, 0.7, 1.05][(h >>> 22) % 4],
  };
}
