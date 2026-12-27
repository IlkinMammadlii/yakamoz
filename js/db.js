// Everything stays on this phone, in IndexedDB. Nothing here ever talks to a network.
const NAME = 'yakamoz', VERSION = 1;
let opening = null;

function open() {
  opening ??= new Promise((ok, fail) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('songs', { keyPath: 'id' });
      d.createObjectStore('audio', { keyPath: 'id' });
      d.createObjectStore('analysis', { keyPath: 'id' });
      d.createObjectStore('playlists', { keyPath: 'id' });
      d.createObjectStore('scores', { keyPath: 'key' });
      d.createObjectStore('plays', { keyPath: 'n', autoIncrement: true });
      d.createObjectStore('kv');
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; ok(r.result); };
    r.onerror = () => { opening = null; fail(r.error); };
    r.onblocked = () => fail(new Error('Close other open copies of the app and try again.'));
  });
  return opening;
}

// Runs fn(stores) in one transaction and resolves when the data is safely written.
export async function tx(names, mode, fn) {
  const d = await open(), list = [].concat(names);
  return new Promise((ok, fail) => {
    const t = d.transaction(list, mode); let out;
    t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out);
    t.onabort = () => fail(t.error || new Error('Storage error'));
    out = fn(...list.map(n => t.objectStore(n)));
  });
}
export const get = (store, key) => tx(store, 'readonly', s => s.get(key));
export const all = store => tx(store, 'readonly', s => s.getAll());
export const put = (store, value, key) => tx(store, 'readwrite', s => s.put(value, key));
export const del = (store, key) => tx(store, 'readwrite', s => s.delete(key));

// Reads, changes and writes one record in a single step, so parallel changes are never lost
// and a deleted record never comes back.
export const change = (store, key, fn) => tx(store, 'readwrite', s => { s.get(key).onsuccess = e => { if (e.target.result) s.put(fn(e.target.result)); }; });

// Resolves with false if the song is already there (added twice at the same moment).
export async function addSong(song, blob) {
  let isNew = false;
  await tx(['songs', 'audio'], 'readwrite', (s, a) => { s.count(song.id).onsuccess = e => { if (e.target.result) return; isNew = true; s.put(song); a.put({ id: song.id, blob }); }; });
  return isNew;
}

export async function removeSong(id) {
  await tx(['songs', 'audio', 'analysis', 'playlists', 'scores', 'plays'], 'readwrite', (s, a, an, p, sc, pl) => {
    pl.openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (c.value.song === id) c.delete(); c.continue(); } };
    s.delete(id); a.delete(id); an.delete(id);
    p.openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (c.value.songs.includes(id)) c.update({ ...c.value, songs: c.value.songs.filter(x => x !== id) }); c.continue(); } };
    sc.delete(IDBKeyRange.bound(`${id}|`, `${id}|\uffff`));
  });
}

export const scoreKey = (id, level, strict) => `${id}|${level}|${strict ? 'strict' : 'relaxed'}`;

// Stores one finished play; returns { best, previous }.
export async function savePlay(song, level, strict, r, seconds) {
  const key = scoreKey(song.id, level, strict), at = Date.now(); let previous = null, best = false;
  await tx(['songs', 'scores', 'plays'], 'readwrite', (s, sc, p) => {
    s.get(song.id).onsuccess = e => {
      const now = e.target.result; if (!now) return; // removed meanwhile, so nothing of it stays
      s.put({ ...now, plays: (now.plays || 0) + 1, played: (now.played || 0) + seconds, last: at });
      p.add({ song: song.id, title: now.title, level, strict, score: r.score, accuracy: r.accuracy, lights: r.lights, failed: r.failed, at });
      sc.get(key).onsuccess = e => {
        previous = e.target.result || null; best = !r.failed && (!previous || r.score > previous.score);
        if (best) sc.put({ key, song: song.id, level, strict, score: r.score, accuracy: r.accuracy, lights: r.lights, maxCombo: r.maxCombo, at });
      };
    };
  });
  return { best, previous };
}
