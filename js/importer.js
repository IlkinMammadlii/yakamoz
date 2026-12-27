// Adds files and prepares them one after another. Files are stored first, so closing the app
// in the middle loses nothing: unfinished songs continue next time.
import * as db from './db.js';
import { readTags, titleFromName } from './tags.js';
import { pickNight } from './theme.js';
import { ENGINE_VERSION } from './engine/analyze.js';

const RATE = 22050;
const queue = [], listeners = new Set();
export const progress = new Map(); // song id -> 0..1
export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const tell = (type, id) => listeners.forEach(f => f(type, id));

async function fingerprint(file) {
  // Size plus the bytes at the start, middle and end are enough to notice the same file.
  const n = file.size, part = (a, b) => file.slice(a, b).arrayBuffer(), mid = Math.floor(n / 2);
  const [a, b, c] = await Promise.all([part(0, 65536), part(mid, mid + 65536), part(Math.max(0, n - 65536), n)]);
  const all = new Uint8Array(8 + a.byteLength + b.byteLength + c.byteLength);
  new DataView(all.buffer).setFloat64(0, n);
  all.set(new Uint8Array(a), 8); all.set(new Uint8Array(b), 8 + a.byteLength); all.set(new Uint8Array(c), 8 + a.byteLength + b.byteLength);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return [...h.subarray(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
}

async function thumbnail(blob) {
  try {
    const img = await createImageBitmap(blob), s = 192, c = document.createElement('canvas'); c.width = c.height = s;
    const k = Math.max(s / img.width, s / img.height); c.getContext('2d').drawImage(img, (s - img.width * k) / 2, (s - img.height * k) / 2, img.width * k, img.height * k); img.close();
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  } catch { return null; }
}

const looksLikeAudio = f => f.type.startsWith('audio/') || /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|mp4|webm|weba)$/i.test(f.name) || f.type === 'video/mp4';

// Returns { added, known, failed: [{name, why}] }
export async function addFiles(files, onStep = () => {}) {
  const out = { added: [], known: [], failed: [] }; let i = 0;
  navigator.storage?.persist?.().catch(() => {});
  for (const f of files) {
    onStep(++i, files.length, f.name);
    if (f.size > 400e6) { out.failed.push({ name: f.name, why: 'the file is too big' }); continue; }
    if (!looksLikeAudio(f)) { out.failed.push({ name: f.name, why: 'not an audio file' }); continue; }
    try {
      const id = await fingerprint(f);
      if (await db.get('songs', id)) { out.known.push(id); continue; }
      const tags = await readTags(f), guess = titleFromName(f.name);
      const song = {
        id, title: tags.title || guess.title || f.name, artist: tags.artist || (tags.title ? '' : guess.artist) || '', album: tags.album || '',
        file: f.name, size: f.size, added: Date.now() + i / 1000, duration: 0, status: 'queued', plays: 0, played: 0, last: 0, look: null, mood: null,
        cover: tags.picture ? await thumbnail(tags.picture) : null,
      };
      // A fresh Blob: a picked File only points at the original, which may be moved or deleted.
      const isNew = await db.addSong(song, new Blob([await f.arrayBuffer()], { type: f.type || 'audio/mpeg' }));
      if (!isNew) { out.known.push(id); continue; }
      out.added.push(id); tell('added', id); enqueue(id);
    } catch (e) {
      const full = e?.name === 'QuotaExceededError' || /quota/i.test(e?.message || '');
      out.failed.push({ name: f.name, why: full ? 'the phone is out of space' : 'the file could not be read' });
      if (full) { for (const rest of [...files].slice(i)) out.failed.push({ name: rest.name, why: 'the phone is out of space' }); break; }
    }
  }
  return out;
}

export async function resumeUnfinished() {
  const songs = await db.all('songs');
  for (const s of songs.sort((a, b) => a.added - b.added)) if (s.status === 'queued' || (s.status === 'ready' && s.engine !== ENGINE_VERSION)) {
    if (s.status === 'ready' && s.upgrade !== ENGINE_VERSION) await db.change('songs', s.id, x => ({ ...x, tries: 0, upgrade: ENGINE_VERSION })).catch(() => {}); // a new engine gets fresh tries; until then the old charts stay playable
    enqueue(s.id);
  }
}
export function enqueue(id, first = false) { if (progress.has(id)) return; progress.set(id, 0); first ? queue.unshift(id) : queue.push(id); pump(); }

export function prefer(id) { const i = queue.indexOf(id); if (i > 0) queue.unshift(...queue.splice(i, 1)); }

// While a song is being played nothing else may use the phone: what is being prepared stops at
// once and starts again afterwards.
let held = false, lines = 0, lock = null;
const AGAIN = Symbol('again'), workers = [], stops = [];
export function hold(on) { held = on; if (on) stops.forEach(f => f?.()); else pump(); }

// Two songs at a time where the phone has the memory and the cores for it.
const LINES = (navigator.deviceMemory ?? 4) >= 6 && navigator.hardwareConcurrency >= 6 ? 2 : 1;
function pump() {
  if (held) return;
  if (!lines && queue.length) navigator.wakeLock?.request('screen').then(l => { if (lines) { lock?.release().catch(() => {}); lock = l; } else l.release(); }).catch(() => {});
  while (lines < Math.min(LINES, lines + queue.length)) { const free = [0, 1].find(k => !busy[k]); busy[free] = true; lines++; line(free); }
}
const busy = [false, false];
async function line(i) {
  while (queue.length && !held) {
    const id = queue.shift(); let again = false;
    try { await prepare(id, i); }
    catch (e) {
      if (e === AGAIN) { again = true; await db.change('songs', id, s => ({ ...s, tries: Math.max(0, (s.tries || 1) - 1) })).catch(() => {}); }
      else {
        console.warn('prepare', e);
        const full = e?.name === 'QuotaExceededError', error = e.friendly || (full ? 'The phone is out of space. Free some space, then try again.' : 'This file cannot be played here. It may be copy-protected or damaged.');
        await db.change('songs', id, s => (s.status === 'ready' ? s : { ...s, status: 'error', error })).catch(() => {}); // storage may be failing too; go on with the next song
      }
    }
    if (again) { progress.set(id, 0); queue.unshift(id); } else { progress.delete(id); tell('done', id); }
  }
  busy[i] = false; workers[i]?.terminate(); workers[i] = null;
  if (!--lines) { lock?.release().catch(() => {}); lock = null; }
  pump();
}

// Length in seconds, read from the file's header, before anything big is unpacked.
function duration(blob) {
  return new Promise(ok => {
    const a = new Audio(), url = URL.createObjectURL(blob), end = v => { clearTimeout(timer); a.removeAttribute('src'); URL.revokeObjectURL(url); ok(v); }, timer = setTimeout(() => end(0), 6000);
    a.preload = 'metadata'; a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? a.duration : 0); a.onerror = () => end(0); a.src = url;
  });
}
const LONGEST = 15 * 60, LONG = 8 * 60;
let big = Promise.resolve(); // very long songs are unpacked one after another

async function prepare(id, i) {
  const rec = await db.get('audio', id); if (!rec) return;
  // If a file is so big that Android closes the app, it must not do that at every start.
  // (A stop because a song is played does not count.)
  let tries = 0; await db.change('songs', id, s => ({ ...s, tries: tries = (s.tries || 0) + 1 }));
  if (tries > 3) throw Object.assign(new Error('tries'), { friendly: 'The app was closed several times while preparing this song. The file may be too big for the phone.' });
  const tooLong = () => Object.assign(new Error('long'), { friendly: 'This file is longer than 15 minutes. Please add single songs.' });
  const secs = await duration(rec.blob); if (secs > LONGEST) throw tooLong();
  if (!secs && rec.blob.size > 15e6) throw Object.assign(new Error('unknown length'), { friendly: 'The length of this file cannot be read. Please convert it to MP3 or M4A.' });
  let leave = () => {};
  if (!secs || secs > LONG || rec.blob.size > 60e6) { const before = big; big = new Promise(r => { leave = r; }); await before; }
  try { await listen(id, i, rec, tooLong); } finally { leave(); }
}

async function listen(id, i, rec, tooLong) {
  if (held) throw AGAIN;
  const bytes = await rec.blob.arrayBuffer();
  if (held) throw AGAIN;
  // decodeAudioData resamples to the rate of its context, so memory stays small.
  const buf = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes);
  if (buf.duration < 8) throw Object.assign(new Error('short'), { friendly: 'This sound is too short to play as a song.' });
  if (buf.duration > LONGEST) throw tooLong();
  if (held) throw AGAIN;
  const L = buf.getChannelData(0).slice(), R = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : null; // copies, because they move to the worker
  const result = await analyse(i, L, R, p => { progress.set(id, p); tell('progress', id); });
  const s = await db.get('songs', id); if (!s) return; // deleted meanwhile
  if (s.look === null) {
    const used = []; for (const o of await db.all('songs')) if (o.look !== null) used[o.look] = (used[o.look] || 0) + 1;
    s.look = pickNight(id, result.mood, Array.from(used, v => v || 0));
  }
  await db.tx(['songs', 'analysis'], 'readwrite', (a, b) => {
    // read again inside the transaction: the song may have been deleted, renamed or played meanwhile
    a.get(id).onsuccess = e => { const now = e.target.result; if (!now) return; b.put({ id, data: result }); a.put({ ...now, look: now.look ?? s.look, status: 'ready', error: null, tries: 0, engine: ENGINE_VERSION, duration: result.duration, mood: result.mood }); };
  });
}

function analyse(i, L, R, onProgress) {
  return new Promise((ok, fail) => {
    const w = workers[i] ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const stop = f => v => { stops[i] = null; f(v); }; ok = stop(ok); fail = stop(fail);
    stops[i] = () => { w.terminate(); workers[i] = null; fail(AGAIN); };
    w.onmessage = e => { if (e.data.progress !== undefined) onProgress(e.data.progress); else if (e.data.error) fail(new Error(e.data.error)); else ok(e.data.result); };
    w.onerror = e => { w.terminate(); workers[i] = null; fail(new Error(e.message || 'worker')); };
    w.postMessage({ L, R }, R ? [L.buffer, R.buffer] : [L.buffer]);
  });
}
