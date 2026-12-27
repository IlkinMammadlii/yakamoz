// The app around the game: library, playlists, song page, results, settings.
import * as db from './db.js';
import * as imp from './importer.js';
import { $, $$, esc, icon, lights, clock, toast, pushView, back, dialog, menu, confirmBox, ask } from './ui.js';
import { Scene } from './scene.js';
import { TileView } from './render.js';
import { Game } from './game.js';
import { themeFor, css, mix, NIGHT_COUNT } from './theme.js';
import { LEVELS, makeChart } from './engine/chart.js';
import { calibrate } from './calibrate.js';

const BUILD = '6fcc0f27ef'; // tools/build.mjs writes the version here
const LEVEL_NAMES = { calm: 'Calm', flow: 'Flow', wave: 'Wave', storm: 'Storm' };
const DEVICES = { bluetooth: { name: 'Bluetooth headphones', guess: 220, most: 0.6 }, speaker: { name: 'phone speaker', guess: 60, most: 0.35 }, wired: { name: 'wired headphones', guess: 45, most: 0.35 } };
const DEFAULTS = { device: 'bluetooth', delays: {}, visual: 0, speed: 1, haptics: true, tick: false, strict: false, level: 'flow', sort: 'new', light: false, lastSong: null };

const S = { songs: [], lists: [], scores: new Map(), set: { ...DEFAULTS }, tab: 'songs', query: '', list: null, ctx: null, game: null, adding: 0 };
const app = $('#app'), hud = $('#hud'), scene = new Scene($('#scene')), view = new TileView($('#tiles'));
const song = id => S.songs.find(s => s.id === id);
const saveSet = () => db.put('kv', S.set, 'settings').catch(() => {}); // a full phone must not stop the game
const saveList = l => db.put('playlists', l).then(() => true).catch(async () => { toast('Not saved: the phone is out of space'); await reload(); return false; });
const listNow = () => S.lists.find(x => x.id === S.list); // always the current copy: reload() replaces the objects
const best = (id, level, strict) => S.scores.get(db.scoreKey(id, level, strict));
const bestLights = id => Math.max(0, ...Object.keys(LEVELS).flatMap(l => [best(id, l, false)?.lights || 0, best(id, l, true)?.lights || 0]));

async function reload() {
  const [songs, lists, scores] = await Promise.all([db.all('songs'), db.all('playlists'), db.all('scores')]);
  S.songs = songs; S.lists = lists.sort((a, b) => a.created - b.created); S.scores = new Map(scores.map(x => [x.key, x]));
}

// ---- look ----
let theme = null;
function setTheme(t) {
  theme = t; scene.setTheme(t); view.setTheme(t);
  const r = document.documentElement.style;
  for (const k of ['tile', 'edge', 'deep', 'moon', 'hor', 'mid']) r.setProperty(`--${k}`, css(t[k]));
  $('meta[name=theme-color]').content = css(t.top);
}
const themeOf = s => themeFor(s.id, s.mood, s.look);
const thumbs = new Map();
function art(s) {
  const key = s.cover ? s.id : `${s.id}|${s.look}`; if (thumbs.has(key)) return thumbs.get(key);
  let url;
  if (s.cover) url = URL.createObjectURL(s.cover);
  else { // the song's own night, seen through a porthole
    const t = themeOf(s), c = document.createElement('canvas'), n = c.width = c.height = 120, g = c.getContext('2d');
    const k = g.createLinearGradient(0, 0, 0, n); k.addColorStop(0, css(t.top)); k.addColorStop(0.38, css(t.mid)); k.addColorStop(0.62, css(t.hor)); k.addColorStop(0.63, css(mix(t.deep, t.mid, 0.4))); k.addColorStop(1, css(t.deep)); g.fillStyle = k; g.fillRect(0, 0, n, n);
    const x = n * (0.25 + t.moonX * 0.5), r = 90 * (0.09 + t.moonSize); g.fillStyle = css(t.moon); g.beginPath(); g.arc(x, 42, r, 0, 7); g.fill();
    for (let i = 0; i < 7; i++) { const w = (6 + i * 4) * (0.7 + ((t.seed >> i) & 3) * 0.2); g.globalAlpha = 0.85 - i * 0.1; g.fillRect(x - w / 2, 79 + i * 6, w, 2.4); }
    url = c.toDataURL('image/png');
  }
  thumbs.set(key, url); return url;
}

let last = 0, menuOn = true, frameSkip = 0;
function menuLoop(at) { requestAnimationFrame(menuLoop); if (!menuOn || document.hidden) return; if (++frameSkip % (S.set.light ? 6 : 3)) return; const dt = Math.min(0.1, (at - last) / 1000); last = at; scene.draw(dt); }
function layout() { scene.scale = S.set.light ? 0.3 : 0.5; scene.resize(); if (!$('#tiles').hidden) view.resize(); }
addEventListener('resize', layout);

// ---- library ----
const SORTS = { new: ['Newest first', (a, b) => b.added - a.added], title: ['By title', (a, b) => a.title.localeCompare(b.title, 'tr')], artist: ['By artist', (a, b) => (a.artist || '\uffff').localeCompare(b.artist || '\uffff', 'tr') || a.title.localeCompare(b.title, 'tr')], most: ['Most played', (a, b) => b.plays - a.plays || b.last - a.last], recent: ['Last played', (a, b) => b.last - a.last] };
const fold = s => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function subtitle(s) {
  if (s.status === 'queued') { const p = imp.progress.get(s.id); return p > 0 ? `Listening to it… ${Math.round(p * 100)}%` : 'Waiting to be heard'; }
  if (s.status === 'error') return `<span class="err">${esc(s.error)}</span>`;
  return `${s.artist ? esc(s.artist) + ', ' : ''}${clock(s.duration)}`;
}
const row = (s, right = '') => `<button class="row" data-song="${s.id}"><img class="art" src="${art(s)}" alt="" loading="lazy"><span><div class="t">${esc(s.title)}</div><div class="s">${subtitle(s)}</div>${s.status === 'queued' ? `<div class="meter"><b style="width:${(imp.progress.get(s.id) || 0) * 100}%"></b></div>` : ''}</span>${right || (s.status === 'ready' && bestLights(s.id) ? lights(bestLights(s.id)) : '')}</button>`;

function shell(title, bar, content) {
  const keep = $('.scroll', app)?.scrollTop || 0, same = app.dataset.view === S.tab + (S.list || '');
  app.innerHTML = `<header class="head"><h1>${esc(title)}</h1><button class="icon" data-act="settings" aria-label="Settings">${icon('gear')}</button></header>
    <section class="sheet">${bar}<div class="scroll">${content}</div></section>
    <nav class="tabs">${[['songs', 'Songs'], ['lists', 'Playlists'], ['you', 'Yours']].map(([k, n]) => `<button data-tab="${k}" aria-current="${S.tab === k}">${icon(k)}${n}</button>`).join('')}</nav>`;
  if (same) $('.scroll', app).scrollTop = keep;
  app.dataset.view = S.tab + (S.list || '');
}

function render() {
  if (S.view) return S.view();
  if (S.tab === 'songs') return renderSongs();
  if (S.tab === 'lists') return S.list ? renderList() : renderLists();
  return renderYou();
}

function visibleSongs() { const q = fold(S.query); return S.songs.filter(s => !q || fold(`${s.title} ${s.artist} ${s.album}`).includes(q)).sort(SORTS[S.set.sort][1]); }
function renderSongs() {
  if (!S.songs.length) return shell('Yakamoz', '', `<div class="empty"><div class="display">Bring your songs</div>Pick music files from your phone, as many as you like. They stay on this phone.<br><button class="btn main" data-act="add">${icon('add')}Add songs</button></div>`);
  const busy = document.activeElement?.classList.contains('search'), list = visibleSongs();
  shell('Yakamoz', `<div class="bar"><input class="search" type="search" placeholder="Search ${S.songs.length} song${S.songs.length === 1 ? '' : 's'}" value="${esc(S.query)}" aria-label="Search songs"><button class="icon" data-act="sort" aria-label="Sort songs">${icon('lists')}</button><button class="btn main" data-act="add">${icon('add')}Add</button></div>`,
    list.map(s => row(s)).join('') || '<div class="empty">No song matches that.</div>');
  const i = $('.search', app); i.oninput = () => { S.query = i.value; $('.scroll', app).innerHTML = visibleSongs().map(s => row(s)).join('') || '<div class="empty">No song matches that.</div>'; };
  if (busy) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
function renderLists() {
  shell('Playlists', `<div class="bar"><span style="flex:1"></span><button class="btn main" data-act="newlist">${icon('add')}New playlist</button></div>`,
    S.lists.map(l => { const f = l.songs.map(song).filter(Boolean); return `<button class="row" data-list="${l.id}">${f[0] ? `<img class="art" src="${art(f[0])}" alt="">` : '<span class="art" style="background:var(--faint)"></span>'}<span><div class="t">${esc(l.name)}</div><div class="s">${f.length} song${f.length === 1 ? '' : 's'}${f.length ? `, ${Math.round(f.reduce((a, s) => a + s.duration, 0) / 60)} min` : ''}</div></span></button>`; }).join('')
    || '<div class="empty"><div class="display">Evenings of your own</div>Group songs into playlists and play them one after another.</div>');
}
function renderList() {
  const l = S.lists.find(x => x.id === S.list); if (!l) { S.list = null; return renderLists(); }
  const f = l.songs.map(song).filter(Boolean);
  shell(l.name, `<div class="bar"><button class="btn main" data-act="playlist" ${f.some(s => s.status === 'ready') ? '' : 'disabled style="opacity:.4"'}>${icon('play')}Play all</button><button class="btn" data-act="fill">${icon('add')}Songs</button><span style="flex:1"></span><button class="icon" data-act="listmenu" aria-label="Playlist options">${icon('more')}</button></div>`,
    f.map(s => row(s)).join('') || '<div class="empty">This playlist is empty.</div>');
}
function renderYou() {
  const played = S.songs.filter(s => s.plays).sort((a, b) => b.plays - a.plays || b.last - a.last), sum = S.songs.reduce((a, s) => a + (s.played || 0), 0), n = S.songs.reduce((a, s) => a + s.plays, 0);
  if (!played.length) return shell('Yours', '', '<div class="empty"><div class="display">Nothing played yet</div>Your most played songs and best scores gather here.</div>');
  const top = [...S.scores.values()].filter(x => song(x.song)).sort((a, b) => b.score - a.score).slice(0, 10);
  shell('Yours', '', `<p class="note" style="padding:14px 8px 0;margin:0">${n} play${n === 1 ? '' : 's'}, ${sum < 3600 ? `${(m => `${m} minute${m === 1 ? '' : 's'}`)(Math.max(1, Math.round(sum / 60)))}` : `${(sum / 3600).toFixed(1)} hours`} of music</p>
    <div class="section">Most played</div>${played.slice(0, 15).map(s => row(s, `<b>${s.plays}×</b>`)).join('')}
    <div class="section">Best scores</div>${top.map(x => { const s = song(x.song); return `<button class="row" data-song="${s.id}"><img class="art" src="${art(s)}" alt=""><span><div class="t">${esc(s.title)}</div><div class="s">${LEVEL_NAMES[x.level]}${x.strict ? ', strict' : ''}, ${x.score.toLocaleString('en')}</div></span>${lights(x.lights)}</button>`; }).join('') || '<p class="note" style="padding:0 8px">Finish a song to set your first score.</p>'}`);
}

app.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const { tab, song: id, list, act } = b.dataset;
  if (tab) { S.tab = tab; if (S.list) await back(); render(); }
  else if (id) openSong(id);
  else if (list) { S.list = list; pushView(() => { S.list = null; render(); }); render(); }
  else if (act) actions[act]?.();
});

const actions = {
  add: () => { S.picking = true; $('#picker').click(); }, settings: () => settings(),
  async sort() { const k = await menu('Sort songs', Object.entries(SORTS).map(([id, v]) => ({ id, text: v[0] + (S.set.sort === id ? '  ✓' : '') }))); if (k) { S.set.sort = k; saveSet(); render(); } },
  async newlist() { const name = await ask('New playlist', 'Name', '', 'Create'); if (!name) return; const l = { id: `l${Date.now()}`, name, created: Date.now(), songs: [] }; if (!await saveList(l)) return; S.lists.push(l); S.list = l.id; pushView(() => { S.list = null; render(); }); render(); if (S.songs.length) actions.fill(); },
  async fill() {
    let l = listNow(); const all = [...S.songs].sort(SORTS.title[1]);
    const chosen = await dialog(`<h2>Songs in ${esc(l.name)}</h2><div class="list" style="max-height:62vh;overflow-y:auto">${all.map(s => `<label><input type="checkbox" value="${s.id}" ${l.songs.includes(s.id) ? 'checked' : ''}><span>${esc(s.title)}${s.artist ? ` <small class="note">${esc(s.artist)}</small>` : ''}</span></label>`).join('')}</div><div class="btns"><button class="btn main">Save</button></div>`,
      (el, done) => { $('.btn', el).onclick = () => done($$('input:checked', el).map(i => i.value)); });
    if (!chosen) return; l = listNow(); if (!l) return; l.songs = [...l.songs.filter(x => chosen.includes(x)), ...chosen.filter(x => !l.songs.includes(x))]; await saveList(l); render();
  },
  async listmenu() {
    let l = listNow(); const k = await menu(l.name, [{ id: 'name', text: 'Rename', icon: 'edit' }, { id: 'order', text: 'Change the order', icon: 'up' }, { id: 'del', text: 'Delete playlist', icon: 'bin', bad: true }]);
    if (k === 'name') { const n = await ask('Rename playlist', 'Name', l.name); l = listNow(); if (n && l) { l.name = n; await saveList(l); render(); } }
    if (k === 'order') {
      const o = l.songs.filter(song); const draw = el => { $('.list', el).innerHTML = o.map((id, i) => `<button data-i="${i}">${icon('up')}<span>${esc(song(id).title)}</span></button>`).join(''); };
      const kept = await dialog('<h2>Order</h2><p>Tap a song to move it up.</p><div class="list" style="max-height:60vh;overflow-y:auto"></div><div class="btns"><button class="btn main" data-ok>Done</button></div>', (el, done) => { draw(el); $('.list', el).onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const i = +b.dataset.i; if (i) { [o[i - 1], o[i]] = [o[i], o[i - 1]]; draw(el); } }; $('[data-ok]', el).onclick = () => done(true); });
      l = listNow(); if (!l || !kept) return; l.songs = [...o, ...l.songs.filter(x => !o.includes(x) && song(x))]; await saveList(l); render();
    }
    if (k === 'del' && await confirmBox('Delete this playlist?', 'The songs themselves stay in your library.', 'Delete playlist')) { await db.del('playlists', l.id); S.lists = S.lists.filter(x => x.id !== l.id); await back(); render(); }
  },
  playlist() { const l = S.lists.find(x => x.id === S.list), ids = l.songs.filter(id => song(id)?.status === 'ready'); if (ids.length) openSong(ids[0], { ids, i: 0 }); },
};

$('#picker').oncancel = () => { S.picking = false; };
$('#picker').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; S.picking = false; if (!files.length) return;
  S.adding++; try { await addPicked(files); } finally { S.adding--; }
};
async function addPicked(files) {
  const r = await imp.addFiles(files, (i, n) => { if (n > 1) !S.game && toast(`Copying ${i} of ${n}`); });
  await reload(); if (!S.game) render();
  const parts = []; if (r.added.length) parts.push(`${r.added.length} song${r.added.length === 1 ? '' : 's'} added`); if (r.known.length) parts.push(`${r.known.length} already here`);
  if (r.failed.length) { toast(parts.join(', ') || 'Nothing added'); while (S.game || S.starting || $('#layer').firstChild) await new Promise(r => setTimeout(r, 500)); // never on top of a game
    await dialog(`<h2>${r.failed.length} file${r.failed.length === 1 ? '' : 's'} not added</h2><div class="note">${r.failed.slice(0, 30).map(f => `${esc(f.name)}: ${esc(f.why)}`).join('<br>')}</div><div class="btns"><button class="btn main">OK</button></div>`, (el, done) => { $('.btn', el).onclick = () => done(); }); }
  else toast(parts.join(', '));
}
const stale = new Set();
imp.onChange((type, id) => {
  if (S.game) return; // leaving the game reloads everything
  if (type === 'progress') { const b = $(`[data-song="${id}"] .meter b`, app); if (b) { const p = imp.progress.get(id); b.style.width = `${p * 100}%`; $(`[data-song="${id}"] .s`, app).textContent = `Listening to it… ${Math.round(p * 100)}%`; } return; }
  stale.add(id); if (stale.size === 1) setTimeout(async () => { const ids = new Set(stale); stale.clear(); await reload(); if (!S.game && (!S.view || ids.has(S.viewSong))) render(); }, 250); // many at once become one
});

// ---- song page ----
async function getAnalysis(id) { return (await db.get('analysis', id))?.data; }

async function openSong(id, run = null) {
  const s = song(id); if (!s) return;
  if (s.status !== 'ready') {
    const k = await menu(s.title, [...(s.status === 'error' ? [{ id: 'retry', text: 'Try again', icon: 'play' }] : [{ id: 'first', text: 'Prepare this song next', icon: 'up' }]), { id: 'del', text: 'Remove song', icon: 'bin', bad: true }]);
    if (k === 'retry') { await db.change('songs', id, x => ({ ...x, status: 'queued', error: null, tries: 0 })); await reload(); imp.enqueue(id, true); render(); }
    if (k === 'first') { imp.prefer(id); toast('It is next in line'); }
    if (k === 'del') remove(s); return;
  }
  if (S.opening) return; S.opening = true; // a double tap opens it once
  const from = S.viewSong, place = () => [S.viewSong, S.tab, S.list].join(), here = place(); let a; try { a = await getAnalysis(id); } finally { S.opening = false; }
  if (place() !== here || S.game || S.starting || $('#layer').firstChild) return; // the player went elsewhere meanwhile
  if (!a) { imp.enqueue(id, true); toast('This song is being prepared again'); return; }
  const charts = Object.fromEntries(Object.keys(LEVELS).map(l => [l, makeChart(a, l, parseInt(id.slice(0, 7), 16))]));
  const cur = { s, a, charts, run }; let buffer = null;
  cur.load = () => buffer ??= db.get('audio', id).then(r => r.blob.arrayBuffer()).then(b => audio().decodeAudioData(b)).catch(e => { buffer = null; throw e; });
  setTheme(themeOf(s)); scene.horizon = 0.42; scene.targetEnergy = 0.3 + 0.5 * s.mood.energy; S.set.lastSong = id; saveSet();
  S.viewSong = id; S.view = () => songPage(cur);
  if (run?.open && from) { run.open = false; } else pushView(() => { S.view = null; S.viewSong = null; S.starting = null; scene.horizon = 0.3; scene.targetEnergy = 0.35; render(); });
  render(); cur.load().catch(() => toast('The sound of this song could not be loaded'));
}

function songPage(cur) {
  const s = cur.s = song(cur.s.id) || cur.s, { set } = S, d = set.delays[set.device];
  app.innerHTML = `<div class="song"><div class="top"><button class="icon" data-k="back" aria-label="Back">${icon('back')}</button><button class="icon" data-k="more" aria-label="Song options">${icon('more')}</button></div>
    <div class="body"><h2>${esc(s.title)}</h2><p class="by">${s.artist ? esc(s.artist) : clock(s.duration)}${cur.run ? `, song ${cur.run.i + 1} of ${cur.run.ids.length}` : ''}</p>
    <canvas class="wave" aria-hidden="true"></canvas>
    <div class="levels" role="radiogroup" aria-label="Level">${Object.keys(LEVELS).map(l => `<button role="radio" aria-checked="${set.level === l}" data-level="${l}">${LEVEL_NAMES[l]}<small>${cur.charts[l].notes.length} tiles</small>${lights(best(s.id, l, set.strict)?.lights || 0)}</button>`).join('')}</div>
    <div class="opts"><button class="opt" data-k="mode"><small>Mode</small><b>${set.strict ? 'Strict' : 'Relaxed'}</b></button><button class="opt" data-k="device"><small>Listening on</small><b>${{ bluetooth: 'Bluetooth', speaker: 'Speaker', wired: 'Wired' }[set.device]}</b>${d === undefined ? '' : ` <small style="display:inline">${d} ms</small>`}</button></div>
    <div class="go"><button class="btn main" data-k="play">${icon('play')}Play</button><button class="btn" data-k="watch" aria-label="Watch it play itself">${icon('eye')}</button></div>
    <p class="note" style="text-align:center;margin:10px 0 0">${(b => b ? `Best ${b.score.toLocaleString('en')}` : 'Not finished on this level yet')(best(s.id, set.level, set.strict))}</p></div></div>`;
  drawWave($('.wave', app), cur.a, cur.charts[set.level]);
  $('.song', app).onclick = async e => {
    const b = e.target.closest('button'); if (!b) return; e.stopPropagation();
    if (b.dataset.level) { set.level = b.dataset.level; saveSet(); return songPage(cur); }
    const k = b.dataset.k;
    if (k === 'back') back();
    if (k === 'mode') { set.strict = !set.strict; saveSet(); songPage(cur); toast(set.strict ? 'Strict: tap at the line, too many misses end the song' : 'Relaxed: tap the tiles anywhere on their way'); }
    if (k === 'device') { await chooseDevice(); songPage(cur); }
    if (k === 'more') songMenu(cur);
    if (k === 'play') { if (S.set.delays[S.set.device] === undefined) { audio().resume(); await tune(); if (S.set.delays[S.set.device] === undefined) return; } play(cur); }
    if (k === 'watch') play(cur, { watch: true });
  };
}

// The song as a sea: height is intensity, bright marks are the big moments.
function drawWave(cv, a, chart) {
  const d = Math.min(3, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (!W) return; cv.width = W * d; cv.height = H * d;
  const g = cv.getContext('2d'); g.scale(d, d); const n = a.curve.length, y = i => H - 5 - a.curve[Math.min(n - 1, Math.floor(i))] * (H - 14);
  g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 2) g.lineTo(x, y((x / W) * n)); g.lineTo(W, H); const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, css(theme.tile, 0.55)); f.addColorStop(1, css(theme.tile, 0.04)); g.fillStyle = f; g.fill();
  g.beginPath(); for (let x = 0; x <= W; x += 2) g.lineTo(x, y((x / W) * n)); g.strokeStyle = css(theme.tile, 0.9); g.lineWidth = 1.6; g.stroke();
  g.fillStyle = css(theme.moon); for (const m of a.moments) { const x = (m.t / a.duration) * W; g.beginPath(); g.arc(x, y((x / W) * n) - 5, 2.6, 0, 7); g.fill(); }
}

async function songMenu(cur) {
  const s = cur.s, k = await menu(s.title, [{ id: 'look', text: 'Change the night', icon: 'night' }, { id: 'lists', text: 'Add to playlists', icon: 'lists' }, { id: 'name', text: 'Edit title and artist', icon: 'edit' }, { id: 'del', text: 'Remove song', icon: 'bin', bad: true }]);
  if (k === 'look') { const next = { ...s, look: ((s.look ?? themeOf(s).index) + 1) % NIGHT_COUNT }; await db.change('songs', s.id, x => ({ ...x, look: next.look })); await reload(); setTheme(themeOf(next)); render(); toast(theme.name); }
  if (k === 'name') {
    const v = await dialog(`<h2>Edit song</h2><label class="field"><span>Title</span><input data-a maxlength="160" value="${esc(s.title)}"></label><label class="field"><span>Artist</span><input data-b maxlength="160" value="${esc(s.artist)}"></label><div class="btns"><button class="btn main">Save</button></div>`, (el, done) => { $('.btn', el).onclick = () => done([$('[data-a]', el).value.trim(), $('[data-b]', el).value.trim()]); });
    if (v && v[0]) { await db.change('songs', s.id, x => ({ ...x, title: v[0], artist: v[1] })); await reload(); render(); }
  }
  if (k === 'lists') {
    if (!S.lists.length) { const name = await ask('New playlist', 'Name', '', 'Create'); if (!name) return; const l = { id: `l${Date.now()}`, name, created: Date.now(), songs: [s.id] }; if (!await saveList(l)) return; await reload(); return toast(`Added to ${name}`); }
    const v = await dialog(`<h2>Playlists</h2><div class="list">${S.lists.map(l => `<label><input type="checkbox" value="${l.id}" ${l.songs.includes(s.id) ? 'checked' : ''}><span>${esc(l.name)}</span></label>`).join('')}</div><div class="btns"><button class="btn main">Save</button></div>`, (el, done) => { $('.btn', el).onclick = () => done($$('input:checked', el).map(i => i.value)); });
    if (v) { // all of them or none
      const changed = S.lists.filter(l => l.songs.includes(s.id) !== v.includes(l.id)).map(l => ({ ...l, songs: v.includes(l.id) ? [...l.songs, s.id] : l.songs.filter(x => x !== s.id) }));
      try { await db.tx(['playlists'], 'readwrite', p => { for (const l of changed) p.put(l); }); toast('Saved'); } catch { toast('Not saved: the phone is out of space'); }
      await reload();
    }
  }
  if (k === 'del') remove(s, true);
}
async function remove(s, onPage) {
  if (!await confirmBox('Remove this song?', `"${s.title}", its scores and its place in playlists will be deleted from the app. The original file on your phone is not touched.`, 'Remove song')) return;
  await db.removeSong(s.id); S.songs = S.songs.filter(x => x.id !== s.id); for (const [k, url] of thumbs) if (k.startsWith(s.id)) { if (s.cover) URL.revokeObjectURL(url); thumbs.delete(k); } if (S.set.lastSong === s.id) S.set.lastSong = null; if (onPage) await back(); await reload(); render(); toast('Removed');
}

// ---- sound ----
function audio() {
  if (!S.ctx) S.ctx = new AudioContext({ latencyHint: 'interactive' });
  if (S.ctx.state !== 'running') S.ctx.resume().catch(() => {});
  return S.ctx;
}
async function chooseDevice() {
  const k = await menu('Listening on', [...Object.entries(DEVICES).map(([id, d]) => ({ id, text: `${d.name[0].toUpperCase()}${d.name.slice(1)}${S.set.delays[id] !== undefined ? ` (${S.set.delays[id]} ms)` : ''}${S.set.device === id ? '  ✓' : ''}` })), { id: 'tune', text: 'Match the timing again', icon: 'edit' }]);
  if (k === 'tune') return tune(); if (k) { S.set.device = k; saveSet(); }
}
async function tune() { audio(); const ms = await calibrate(S.ctx, DEVICES[S.set.device], S.set.delays[S.set.device] === undefined); if (ms !== undefined) { S.set.delays[S.set.device] = ms; await saveSet(); toast(`Saved: ${ms} ms`); } return ms; }
let tickBuf = null;
function tickSound() { const c = S.ctx; if (!tickBuf) { tickBuf = c.createBuffer(1, c.sampleRate * 0.03, c.sampleRate); const d = tickBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = 0.16 * Math.sin(i * 0.19) * Math.exp(-i / 180); } const s = c.createBufferSource(); s.buffer = tickBuf; s.connect(c.destination); s.start(); }

// ---- playing ----
async function play(cur, { watch = false } = {}) {
  const { s, a } = cur, set = S.set, level = set.level, strict = set.strict && !watch, ctx = audio(); if (S.game || S.starting || S.finishing) return;
  const ticket = S.starting = {}; // leaving the page while the sound loads cancels the start
  const b = $('[data-k=play]', app); if (b) b.lastChild.textContent = 'Loading…';
  let buffer; try {
    buffer = await cur.load(); await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 2500))]);
    if (S.starting !== ticket) return;
    if (ctx.state !== 'running') { S.starting = null; if (b) b.lastChild.textContent = 'Play'; return toast('The phone is still using the sound. Try again in a moment.'); }
  } catch { if (S.starting !== ticket) return; S.starting = null; if (b) b.lastChild.textContent = 'Play'; return toast('The sound of this song could not be loaded'); }
  S.starting = null; if (S.viewSong !== s.id || $('#layer').firstChild) { if (b) b.lastChild.textContent = 'Play'; return; } // the player went elsewhere meanwhile
  imp.hold(true);
  menuOn = false; app.hidden = true; $('#tiles').hidden = false; hud.hidden = false; scene.horizon = 0.3; layout(); view.resize(); view.word.age = 9;
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  let wake = null, asked = false; // one lock at most, however often the song is paused
  const awake = async () => {
    if (asked || (wake && !wake.released)) return; asked = true;
    try { const w = await navigator.wakeLock?.request('screen'); if (S.game === g) wake = w; else w?.release(); } catch { /* not allowed, fine */ } finally { asked = false; }
  };
  hud.innerHTML = `<div class="score">${watch ? 'Watching' : 0}</div><button class="icon" aria-label="Pause">${icon('pause')}</button>${strict ? '<div class="energy"><b></b></div>' : ''}<div class="line"><b></b></div>`;
  const elScore = $('.score', hud), elLine = $('.line b', hud), elEnergy = $('.energy b', hud); let shown = -1, bar = -1, glow = -1;
  const delayNow = () => (set.delays[set.device] ?? DEVICES[set.device].guess) / 1000;
  const g = S.game = new Game({
    ctx, scene, view, buffer, chart: cur.charts[level], analysis: a, latency: delayNow(), visual: set.visual / 1000, speed: set.speed, strict, haptics: set.haptics && !watch, tick: set.tick ? tickSound : null, hint: watch || set[strict ? 'knowsStrict' : 'knowsRelaxed'] ? '' : strict ? 'Tap each tile when it reaches the line' : 'Tap the tiles, no need to wait',
    onHud: (j, p) => { const v = j.score; if (!watch && v !== shown) { shown = v; elScore.textContent = v.toLocaleString('en'); } const q = Math.round(p * 400); if (q !== bar) { bar = q; elLine.style.transform = `scaleX(${p})`; } if (elEnergy && glow !== j.energy) { glow = j.energy; elEnergy.style.transform = `scaleX(${j.energy})`; } },
    onEnd: async (r, errors) => { if (!watch && !r.failed && r.counts.miss <= r.total / 2) { set[strict ? 'knowsStrict' : 'knowsRelaxed'] = true; saveSet(); } const end = watch ? null : {}; if (end) { S.finishing = end; app.inert = true; setTimeout(() => finished(end), 5000); } leave(); await done(); if (watch) { showPage(cur); return; } results(cur, r, errors, level, strict, Math.min(buffer.duration, Math.max(0, g.lastPos)), end);  },
  });
  g.autoplay = watch; window.__game = g; awake(); // __game: for the tests in tools/
  let ended = false, done; const closed = () => { if (ended) return; pausePanel(); return 'stay'; };
  pushView(closed); done = () => { ended = true; return back(); };
  const leave = () => { S.game = null; window.__game = null; imp.hold(false); navigator.mediaDevices?.removeEventListener?.('devicechange', g.onHidden); reload().then(() => { if (!S.game && !S.view) render(); }); wake?.release?.().catch(() => {}); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); $('#tiles').hidden = true; hud.hidden = true; hud.replaceChildren(); app.hidden = false; menuOn = true; scene.horizon = 0.42; };
  let asking = false;
  const pausePanel = async () => {
    if (!['playing', 'paused'].includes(g.state) || asking) return; asking = true; g.pause(); await new Promise(r => setTimeout(r, 0));
    let k;
    for (;;) { // stays open until the sound is really back
      k = await dialog(`<h2>Paused</h2><p>${esc(s.title)}</p><div class="btns"><button class="btn main" data-k="go">${icon('play')}Continue</button><button class="btn" data-k="again">Start over</button><button class="btn" data-k="device">On ${esc(DEVICES[set.device].name)}</button><button class="btn quiet" data-k="quit">Leave song</button></div>`, (el, ok) => { el.onclick = e => { const b = e.target.closest('[data-k]'); if (b) ok(b.dataset.k); }; });
      // taps made on the old device say nothing about the new one
      if (k === 'device') { const d = await menu('Listening on', Object.entries(DEVICES).map(([id, d]) => ({ id, text: d.name[0].toUpperCase() + d.name.slice(1) + (set.device === id ? '  ✓' : '') }))); if (d && d !== set.device) { set.device = d; saveSet(); g.latency = delayNow(); g.judge.errors.length = 0; } continue; }
      if (k === 'again' || k === 'quit') break;
      await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
      if (ctx.state === 'running' && !document.hidden) break;
      toast('The phone is still using the sound. Try again in a moment.');
    }
    asking = false; if (k === 'again' || k === 'quit') { g.close(); leave(); await done(); showPage(cur); if (k === 'again') play(cur, { watch }); } else { awake(); g.resume(); }
  };
  g.onHidden = pausePanel; g.onPauseKey = pausePanel; $('button', hud).onclick = pausePanel;
  navigator.mediaDevices?.addEventListener?.('devicechange', pausePanel); // headphones came or went: the delay is different now
  g.start();
}
function showPage(cur) { S.view = () => songPage(cur); scene.targetEnergy = 0.3 + 0.5 * cur.s.mood.energy; layout(); render(); }

// Until a result is saved the page cannot be tapped, but never for longer than 5 seconds.
function finished(end) { if (S.finishing === end) { S.finishing = null; app.inert = false; } }

async function results(cur, r, errors, level, strict, seconds, end) {
  const { s, run } = cur; let isBest = false, previous = null, unsaved = false;
  try { ({ best: isBest, previous } = await db.savePlay(s, level, strict, r, seconds)); await reload(); } catch (e) { console.warn('save', e); unsaved = true; }
  finished(end); if (S.viewSong !== s.id || S.game || S.starting || S.finishing || $('#layer').firstChild) { if (!S.game && !S.view) render(); return; } // the player went on meanwhile; the score is saved
  showPage(cur);
  const next = run && run.i + 1 < run.ids.length ? song(run.ids[run.i + 1]) : null, med = Math.round(r.medianError * 1000), spread = r.spread * 1000;
  // Steady but shifted taps mean that the calibration is slightly off, not the player.
  const shift = strict && errors.length >= 30 && Math.abs(med) >= 12 && spread < 45 ? med : 0;
  const k = await dialog(`<div class="result" style="display:grid;gap:14px"><h2>${r.failed ? 'The lantern went out' : ['Keep listening', 'A quiet start', 'Good', 'Lovely', 'Beautiful', 'Yakamoz!'][r.lights]}</h2><p>${esc(s.title)}, ${LEVEL_NAMES[level]}</p>${lights(r.lights, true)}
    <div class="num">${r.score.toLocaleString('en')}</div><p>${unsaved ? '<span class="err">Not saved: the phone is out of space.</span>' : isBest ? (previous ? `New best, before ${previous.score.toLocaleString('en')}` : 'Your first score here') : previous ? `Best ${previous.score.toLocaleString('en')}` : ''}</p>
    <div class="counts">${(strict ? ['perfect', 'great', 'good', 'miss'] : ['perfect', 'great', 'miss']).map(g => `<div><b>${r.counts[g]}</b><small>${g[0].toUpperCase()}${g.slice(1)}</small></div>`).join('')}</div>
    <p>Longest run ${r.maxCombo} of ${r.total}</p>${!strict ? '' : '<canvas class="timing" aria-hidden="true"></canvas>'}
    <p class="note">${strict && errors.length ? (Math.abs(med) < 12 ? 'Your timing is centred.' : `You tapped ${Math.abs(med)} ms ${med > 0 ? 'late' : 'early'} on average.`) : ''}</p>
    <div class="btns" style="display:grid;gap:8px">${shift ? `<button class="btn" data-k="fix">Shift the timing by ${Math.abs(shift)} ms</button>` : ''}${next ? `<button class="btn main" data-k="next">${icon('play')}Next: ${esc(next.title.length > 24 ? next.title.slice(0, 23) + '…' : next.title)}</button>` : ''}<button class="btn ${next ? '' : 'main'}" data-k="again">Play again</button><button class="btn quiet" data-k="ok">Done</button></div></div>`,
  (el, done) => { if (strict) drawTiming($('.timing', el), errors); el.onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; if (b.dataset.k === 'fix') { const d = S.set.device; S.set.delays[d] = Math.max(-60, Math.min(DEVICES[d].most * 1000, (S.set.delays[d] ?? DEVICES[d].guess) + shift)); saveSet(); b.remove(); toast(`Timing is now ${S.set.delays[d]} ms`); return; } done(b.dataset.k); }; }, { full: true });
  if (k === 'again') play(cur);
  else if (k === 'next') await openSong(next.id, { ...run, i: run.i + 1, open: true });
  else render();
}
function drawTiming(cv, errors) {
  const d = Math.min(3, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; cv.width = W * d; cv.height = H * d; const g = cv.getContext('2d'); g.scale(d, d);
  const N = 31, bins = Array(N).fill(0); for (const e of errors) { const i = Math.floor(((e + 0.155) / 0.31) * N); if (i >= 0 && i < N) bins[i]++; }
  const top = Math.max(3, ...bins), w = W / N; bins.forEach((v, i) => { const h = (v / top) * (H - 22); g.fillStyle = css(theme.tile, 0.35 + 0.6 * (1 - Math.abs(i - 15) / 15)); g.fillRect(i * w + 1, H - 18 - h, w - 2, Math.max(1, h)); });
  g.fillStyle = css(theme.moon); g.fillRect(W / 2 - 0.75, 0, 1.5, H - 16); g.font = '13px Figtree, sans-serif'; g.fillStyle = 'rgba(244,239,228,.74)'; g.textBaseline = 'bottom'; g.textAlign = 'left'; g.fillText('early', 0, H); g.textAlign = 'right'; g.fillText('late', W, H);
}

// ---- settings ----
async function credits() {
  const read = f => fetch(f).then(r => r.text()).catch(() => ''), texts = Promise.all([read('credits.txt'), read('fonts/OFL.txt')]);
  await dialog(`<h2>Credits</h2><div class="note" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:62vh;overflow-y:auto"></div><div class="btns"><button class="btn main">Close</button></div>`, (el, done) => { texts.then(t => { $('.note', el).textContent = t.join('\n\n'); }); $('.btn', el).onclick = () => done(); });
}
async function settings() {
  if (S.opening) return; S.opening = true;
  let est, kept, offline; const s = S.set;
  try {
    est = await navigator.storage?.estimate?.().catch(() => null); kept = await navigator.storage?.persisted?.().catch(() => false); offline = !!(await navigator.serviceWorker?.getRegistration().catch(() => null))?.active && !!(await globalThis.caches?.match('./').catch(() => null));
  } catch { /* only for information */ } finally { S.opening = false; }
  if (S.game || S.starting || $('#layer').firstChild) return;
  const k = await dialog(`<h2>Settings</h2>
    <button class="opt" data-k="device"><small>Listening on</small><b>${esc(DEVICES[s.device].name)}</b> <small style="display:inline">${s.delays[s.device] === undefined ? 'not matched yet' : `${s.delays[s.device]} ms`}</small></button>
    <button class="btn" data-k="tune">Match the timing</button>
    <div class="set"><span>Tile speed</span><output data-o="speed">${s.speed.toFixed(1)}×</output><input type="range" data-r="speed" min="0.6" max="1.8" step="0.1" value="${s.speed}" aria-label="Tile speed"></div>
    <div class="set"><span>Picture shift<small>Only if tiles look early or late although taps feel right</small></span><output data-o="visual">${s.visual} ms</output><input type="range" data-r="visual" min="-80" max="80" step="5" value="${s.visual}" aria-label="Picture shift"></div>
    <label class="set"><span>Vibrate on each hit</span><input type="checkbox" data-c="haptics" ${s.haptics ? 'checked' : ''}></label>
    <label class="set"><span>Tap sound<small>Comes late on Bluetooth, best with a cable or the speaker</small></span><input type="checkbox" data-c="tick" ${s.tick ? 'checked' : ''}></label>
    <label class="set"><span>Lighter graphics<small>Less battery, for warm evenings</small></span><input type="checkbox" data-c="light" ${s.light ? 'checked' : ''}></label>
    <p class="note">${S.songs.length} songs${est ? `, ${Math.round((est.usage || 0) / 1e6)} MB used of ${Math.round((est.quota || 0) / 1e9)} GB available` : ''}. ${kept ? 'The phone will keep them until you delete them.' : 'Install the app to the home screen so that the phone keeps them safely.'} ${offline ? 'The app works without internet.' : 'The app is not stored for use without internet yet; open it once more while online.'}</p>
    <div class="btns"><button class="btn main" data-k="ok">Done</button><button class="btn quiet" data-k="credits">Credits and licences</button></div>
    <p class="note" style="text-align:center">Version ${BUILD.slice(0, 4)}</p>`, (el, done) => {
    el.onclick = e => { const b = e.target.closest('[data-k]'); if (b) done(b.dataset.k); };
    el.oninput = e => { const { r, c } = e.target.dataset; if (r) { s[r] = +e.target.value; $(`[data-o=${r}]`, el).textContent = r === 'speed' ? `${s.speed.toFixed(1)}×` : `${s.visual} ms`; } if (c) { s[c] = e.target.checked; if (c === 'light') layout(); } saveSet(); };
  });
  if (k === 'device') { await chooseDevice(); settings(); } if (k === 'tune') { await tune(); settings(); } if (k === 'credits') { await credits(); settings(); }
  if (S.view) render();
}

// ---- updates ----
// A new version is fetched while the app is open and shown as soon as nothing would be interrupted:
// on the plain library page, untouched for a moment, with no song being added or prepared.
// Otherwise it is there at the next start.
function updates() {
  const sw = navigator.serviceWorker; if (!sw || location.protocol === 'file:') return;
  let mine = !!sw.controller, timer = 0, touched = 0, just = false;
  try { just = !!sessionStorage.getItem('updated'); sessionStorage.removeItem('updated'); } catch { /* only for the message */ }
  if (just) toast('Yakamoz has been updated');
  for (const e of ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'keydown', 'input', 'visibilitychange']) addEventListener(e, () => { touched = performance.now(); }, { capture: true, passive: true });
  const free = () => !document.hidden && performance.now() - touched > 3000 && !S.game && !S.starting && !S.finishing && !S.opening && !S.picking && !S.adding && !S.view && !S.list && !S.query && !$('#layer').firstChild && !imp.progress.size;
  const renew = () => { if (!free()) return; clearInterval(timer); try { sessionStorage.setItem('updated', '1'); } catch { /* only for the message */ } location.reload(); };
  const outdated = () => { if (!timer) timer = setInterval(renew, 1000); };
  sw.addEventListener('controllerchange', () => { if (mine) outdated(); mine = true; }); // the first one is the app being stored, not an update
  // Another open copy may have brought the new version while this page was starting.
  const check = async () => { const k = (await caches.keys()).filter(x => x.startsWith('yakamoz-')); if (k.length && !k.includes(`yakamoz-${BUILD}`) && !just && BUILD !== 'dev') outdated(); };
  sw.register('sw.js').then(check).catch(e => console.warn('sw', e));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sw.getRegistration().then(r => r?.update()).catch(() => {}); }); // phones bring the app back without starting it
}

// ---- start ----
async function start() {
  try { await reload(); S.set = { ...DEFAULTS, ...(await db.get('kv', 'settings') || {}) };
    // a delay that this way of listening cannot have is measured again
    for (const [d, ms] of Object.entries(S.set.delays)) if (!(ms <= DEVICES[d]?.most * 1000)) delete S.set.delays[d];
  }
  catch (e) { console.error(e); app.innerHTML = '<div class="empty" style="margin:auto"><div class="display">The storage is closed</div>This browser window does not allow saving. Open the app in a normal window, not a private one.</div>'; return; }
  const l = song(S.set.lastSong); setTheme(l ? themeOf(l) : themeFor('yakamoz', null, 2)); layout(); render(); requestAnimationFrame(menuLoop);
  document.fonts?.ready.then(() => { if (!S.game) render(); });
  updates();
  imp.resumeUnfinished();
}
start();
