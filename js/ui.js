// Small helpers for screens: safe HTML, icons, dialogs and the phone's back button.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);

const P = {
  add: '<path d="M12 5v14M5 12h14"/>', gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', more: '<path d="M12 5.5v.01M12 12v.01M12 18.5v.01" stroke-width="3"/>', pause: '<path d="M9 6v12M15 6v12" stroke-width="2.4"/>',
  songs: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>', lists: '<path d="M4 6h16M4 12h16M4 18h9"/>',
  you: '<path d="M17.5 15.5A7.5 7.5 0 0 1 8.4 6.4a7.5 7.5 0 1 0 9.1 9.1z"/>', play: '<path d="M8 5.5v13l10-6.5z" fill="currentColor"/>', eye: '<path d="M2.5 12S6 6 12 6s9.500 6 9.500 6-3.500 6-9.500 6-9.500-6-9.500-6z"/><circle cx="12" cy="12" r="2.500"/>',
  edit: '<path d="M5 19l1-4L16.500 4.500l3 3L9 18z"/>', bin: '<path d="M5 7h14M10 7V4.500h4V7M7 7l1 12.500h8L17 7"/>', night: '<path d="M18.500 14.500A7 7 0 0 1 9.500 5.500a7 7 0 1 0 9 9z"/><path d="M17 4v3M15.500 5.500h3"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
};
export const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
export const lights = (n, big) => `<span class="lights${big ? ' big' : ''}" role="img" aria-label="${n} of 5 lights">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let hide = 0;
export function toast(text, ms = 3200) { const t = $('#toast'); t.textContent = text; t.classList.add('on'); clearTimeout(hide); hide = setTimeout(() => t.classList.remove('on'), ms); }

// ---- back button: everything that opens on top registers how it closes ----
// Each history entry knows its depth, because Chrome may skip entries on the way back.
const stack = []; let waiting = null;
history.replaceState({ n: 0 }, '');
addEventListener('popstate', e => {
  const n = e.state?.n ?? 0;
  if (n > stack.length) return history.go(stack.length - n); // "forward" has no meaning here
  while (stack.length > n) {
    const top = stack.pop();
    if (top.close() === 'stay') { stack.push(top); history.pushState({ n: stack.length }, ''); break; }
  }
  const w = waiting; waiting = null; w?.done();
});
export function pushView(close) { const v = { close }; stack.push(v); history.pushState({ n: stack.length }, ''); return v; }
export function back() {
  if (waiting) return waiting.p; // a second quick tap must not close two things
  if (!stack.length) return Promise.resolve();
  const w = waiting = {}; w.p = new Promise(r => { w.done = r; }); history.back(); return w.p;
}
// A panel over everything. bind(root, done) wires it up; the promise gives what done() got,
// or undefined after the back button or a tap outside.
export function dialog(html, bind = () => {}, { full = false, onClose } = {}) {
  return new Promise(resolve => {
    const layer = $('#layer'), before = [...layer.childNodes], wasFull = layer.className, wasClick = layer.onclick; let value;
    before.forEach(n => n.remove());
    layer.className = full ? 'full' : ''; layer.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`;
    const panel = layer.firstChild;
    layer.onclick = e => { if (e.target === layer && !full) back(); };
    pushView(() => { onClose?.(); layer.innerHTML = ''; layer.className = wasFull; layer.onclick = wasClick; layer.append(...before); resolve(value); });
    let closed = false;
    bind(panel, v => { if (closed) return; closed = true; value = v; back(); });
  });
}

export const menu = (title, items) => dialog(`${title ? `<h2>${esc(title)}</h2>` : ''}<div class="list">${items.map((it, i) => `<button data-i="${i}" class="${it.bad ? 'err' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.text)}</span></button>`).join('')}</div>`,
  (el, done) => { el.onclick = e => { const b = e.target.closest('[data-i]'); if (b) done(items[+b.dataset.i].id); }; });

export const confirmBox = (title, text, yes, bad = true) => dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="btns"><button class="btn ${bad ? 'bad' : 'main'}" data-y>${esc(yes)}</button><button class="btn quiet" data-n>Cancel</button></div>`,
  (el, done) => { $('[data-y]', el).onclick = () => done(true); $('[data-n]', el).onclick = () => done(false); });

export const ask = (title, label, value = '', ok = 'Save') => dialog(`<h2>${esc(title)}</h2><label class="field"><span>${esc(label)}</span><input maxlength="120" value="${esc(value)}"></label><div class="btns"><button class="btn main">${esc(ok)}</button></div>`,
  (el, done) => { const i = $('input', el), go = () => done(i.value.trim()); $('.btn', el).onclick = go; i.onkeydown = e => { if (e.key === 'Enter') go(); }; setTimeout(() => i.focus(), 60); });
