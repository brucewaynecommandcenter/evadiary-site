(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ORN = '<svg class="orn" viewBox="0 0 120 12" aria-hidden="true"><path d="M0 6h46M74 6h46" fill="none"/><path d="M60 1l5 5-5 5-5-5z" stroke="none"/><circle cx="50" cy="6" r="1.3" stroke="none"/><circle cx="70" cy="6" r="1.3" stroke="none"/></svg>';
const CORNER = c => `<svg class="corner ${c}" viewBox="0 0 40 40" aria-hidden="true"><path d="M2 38V14C2 7 7 2 14 2h24"/><path d="M8 38V17c0-5 4-9 9-9h21"/><path d="M14 14c5-2 9 2 7 7-4 1-7-2-7-7z"/></svg>`;
const ROMAN = n => { const m = [[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']]; let s = ''; for (const [v, r] of m) while (n >= v) { s += r; n -= v; } return s; };
const fmtDate = iso => { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };
const store = { get(k) { try { return JSON.parse(localStorage.getItem('diary:' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('diary:' + k, JSON.stringify(v)); } catch {} } };

const book = $('#book'), leavesEl = $('#leaves'), measure = $('#measure'), bar = $('#bar'), ribbon = $('#ribbon'), tilt = $('#tilt'), stage = $('#stage');
const S = { meta: null, blob: null, key: null, content: null, mode: null, unit: 16, pages: [], pmeta: [], leaves: [], cur: 0, unlocked: false, busy: false, resume: null, entryStart: [] };

/* ---------------- crypto ---------------- */
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pw) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(S.meta.salt), iterations: S.meta.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
async function open(key, buf) { const u = new Uint8Array(buf); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12)); }
const photoCache = new Map();
function photoURL(id) {
  if (!photoCache.has(id)) photoCache.set(id, fetch(`data/p/${id}.bin`).then(r => { if (!r.ok) throw new Error('photo'); return r.arrayBuffer(); }).then(b => open(S.key, b)).then(b => URL.createObjectURL(new Blob([b], { type: 'image/webp' }))));
  return photoCache.get(id);
}

/* ---------------- cover + lock ---------------- */
const wheels = [];
let typeIdx = 0;
const coverFace = el('div', 'cover-art');
function buildCover() {
  const c = S.meta.cover || {};
  coverFace.innerHTML = `<div class="frame">${['tl','tr','bl','br'].map(CORNER).join('')}</div>`;
  const t = el('h1', 'c-title', c.title || 'Diary'); coverFace.append(t);
  if (c.subtitle) coverFace.append(el('p', 'c-sub', c.subtitle));
  coverFace.insertAdjacentHTML('beforeend', ORN);
  const lock = el('div', 'lock'); lock.id = 'lock';
  const plate = el('div', 'plate');
  const chev = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  for (let i = 0; i < 4; i++) {
    const col = el('div', 'wcol');
    const up = el('button', 'wbtn'); up.type = 'button'; up.innerHTML = chev('M5 15l7-7 7 7'); up.setAttribute('aria-label', `Digit ${i + 1} up`);
    const dn = el('button', 'wbtn'); dn.type = 'button'; dn.innerHTML = chev('M5 9l7 7 7-7'); dn.setAttribute('aria-label', `Digit ${i + 1} down`);
    const win = el('div', 'wwin'); win.tabIndex = 0; win.setAttribute('role', 'spinbutton'); win.setAttribute('aria-label', `Digit ${i + 1}`);
    win.setAttribute('aria-valuemin', 0); win.setAttribute('aria-valuemax', 9);
    const wh = el('div', 'wheel');
    for (let k = 0; k < 10; k++) { const f = el('i', '', String(k)); f.style.transform = `rotateX(${k * 36}deg) translateZ(1.812em)`; wh.append(f); }
    win.append(wh); col.append(up, win, dn); plate.append(col);
    const w = { val: 0, rot: 0, wh, win }; wheels.push(w);
    up.addEventListener('click', () => spin(i, 1)); dn.addEventListener('click', () => spin(i, -1));
    win.addEventListener('keydown', e => { if (e.key === 'ArrowUp') { spin(i, 1); e.preventDefault(); } if (e.key === 'ArrowDown') { spin(i, -1); e.preventDefault(); } });
    win.addEventListener('wheel', e => { e.preventDefault(); spin(i, e.deltaY > 0 ? 1 : -1); }, { passive: false });
    let y0 = null, acc = 0;
    win.addEventListener('pointerdown', e => { y0 = e.clientY; acc = 0; win.setPointerCapture(e.pointerId); });
    win.addEventListener('pointermove', e => { if (y0 == null) return; const step = S.unit * 1.5, d = Math.trunc((y0 - e.clientY) / step) - acc; if (d) { spin(i, d); acc += d; } });
    const endDrag = () => { y0 = null; }; win.addEventListener('pointerup', endDrag); win.addEventListener('pointercancel', endDrag);
    spin(i, 0);
  }
  const latch = el('button', 'latch', 'Open'); latch.type = 'button'; latch.id = 'latch';
  latch.addEventListener('click', attempt);
  const msg = el('p', 'lock-msg'); msg.id = 'lock-msg'; msg.setAttribute('aria-live', 'polite'); msg.textContent = 'Turn the wheels to open';
  lock.append(plate, latch, msg); coverFace.append(lock);
}
function spin(i, d) {
  const w = wheels[i]; w.rot += d; w.val = ((w.rot % 10) + 10) % 10;
  w.wh.style.transform = `translateZ(-3.08em) rotateX(${-w.rot * 36}deg)`;
  w.win.setAttribute('aria-valuenow', w.val);
}
function setDigit(i, v) { const w = wheels[i]; let d = v - w.val; if (d > 5) d -= 10; if (d < -5) d += 10; spin(i, d); }
async function attempt() {
  if (S.busy || S.unlocked) return;
  S.busy = true; const lock = $('#lock'), msg = $('#lock-msg'), latch = $('#latch'); latch.disabled = true;
  const pw = wheels.map(w => w.val).join('');
  try {
    const key = await deriveKey(pw);
    const plain = await open(key, await S.blob);
    S.key = key; S.content = JSON.parse(new TextDecoder().decode(plain));
    try { sessionStorage.setItem('diary:pw', pw); } catch {}
    msg.textContent = ''; lock.classList.add('open');
    await unlock(true);
  } catch (err) {
    if (S.key) { console.error(err); msg.textContent = 'Something went wrong. Please reload.'; }
    else { lock.classList.remove('shake'); void lock.offsetWidth; lock.classList.add('shake'); msg.textContent = 'Not quite. Try again.'; typeIdx = 0; }
  }
  latch.disabled = false; S.busy = false;
}
addEventListener('keydown', e => {
  if (!$('#sheet-wrap').hidden || !$('#lightbox').hidden || !$('#player').hidden) { if (e.key === 'Escape') { closeModal($('#sheet-wrap')); closeModal($('#lightbox')); if (!$('#player').hidden) closeVideo(); } return; }
  if (!S.unlocked) {
    if (/^\d$/.test(e.key)) { setDigit(typeIdx % 4, +e.key); typeIdx++; if (typeIdx % 4 === 0) setTimeout(attempt, 450); }
    else if (e.key === 'Backspace') typeIdx = Math.max(0, typeIdx - 1);
    else if (e.key === 'Enter') attempt();
    return;
  }
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { next(); e.preventDefault(); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { prev(); e.preventDefault(); }
  else if (e.key === 'Home') goTo(1); else if (e.key === 'End') goTo(S.leaves.length - 1);
});

/* ---------------- page building ---------------- */
function mkPage(kind) { const page = el('div', 'page ' + kind), inn = el('div', 'page-in'); page.append(inn); measure.append(page); return { page, inn }; }
const fits = p => p.inn.scrollHeight <= p.inn.clientHeight + 1;
function pushPage(p, entry, off) { p.page.remove(); S.pages.push(p.page); S.pmeta.push({ entry, off }); }
function headBlock(kicker, title, orn = true) {
  const h = el('div', 'head');
  if (kicker) h.append(el('p', 'kicker', kicker));
  if (title) h.append(el('h2', '', title));
  if (orn) h.insertAdjacentHTML('beforeend', ORN);
  return h;
}
function layoutLetter(e, idx) {
  let off = 0, p = mkPage('letter');
  const kick = [fmtDate(e.date), e.place].filter(Boolean).join('  ·  ');
  p.inn.append(headBlock(kick, e.title));
  if (e.greeting) p.inn.append(el('p', 'greet', e.greeting));
  const flush = () => { pushPage(p, idx, off++); p = mkPage('letter'); };
  (e.body || []).forEach((text, pi) => {
    let rest = text, first = pi === 0, guard = 0;
    while (rest && guard++ < 200) {
      const para = el('p', first ? 'first' : '', rest); p.inn.append(para);
      if (fits(p)) break;
      const tok = rest.split(/(\s+)/); let lo = 0, hi = tok.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; para.textContent = tok.slice(0, mid).join(''); if (fits(p)) lo = mid; else hi = mid - 1; }
      const emptyPage = p.inn.children.length === 1;
      if (lo < 6 && !emptyPage) { para.remove(); flush(); continue; }
      if (lo === 0) lo = Math.min(tok.length, 40); // safety: never loop on an unsplittable block
      para.textContent = tok.slice(0, lo).join('').trimEnd(); rest = tok.slice(lo).join('').trimStart(); first = false; flush();
    }
  });
  if (e.sign) { const s = el('p', 'sign', e.sign); p.inn.append(s); if (!fits(p)) { s.remove(); flush(); p.inn.append(s); } }
  pushPage(p, idx, off);
}
function mkPolaroid(ph) {
  const fig = el('figure', 'polaroid'); fig.tabIndex = 0; fig.setAttribute('role', 'button'); fig.setAttribute('aria-label', 'View photo' + (ph.caption ? ': ' + ph.caption : ''));
  const box = el('div', 'ph'), img = el('img'); img.alt = ph.caption || ''; img.dataset.pid = ph.id; img.decoding = 'async'; img.draggable = false;
  box.append(img); fig.append(box, el('figcaption', '', ph.caption || ''));
  const show = () => openPhoto(ph);
  fig.addEventListener('click', show); fig.addEventListener('keydown', ev => { if (ev.key === 'Enter') show(); });
  return fig;
}
function frontPhoto() {
  const ph = S.content.frontispiece; if (!ph) return;
  const p = mkPage('photos front'), grid = el('div', 'pgrid n1'); grid.append(mkPolaroid(ph)); p.inn.append(grid); pushPage(p, -1, 0);
}
function layoutPhotos(e, idx) {
  const per = Math.max(1, Math.min(4, e.perPage || 2)); let off = 0;
  for (let i = 0; i < e.photos.length; i += per) {
    const p = mkPage('photos'); const group = e.photos.slice(i, i + per);
    if (i === 0 && e.title) p.inn.append(headBlock('', e.title));
    const grid = el('div', 'pgrid ' + (per > 2 && group.length > 2 ? 'g4' : 'n' + group.length) + (group.length === 1 && group[0].h > group[0].w ? ' tall' : ''));
    for (const ph of group) {
      const fig = mkPolaroid(ph);
      grid.append(fig);
    }
    p.inn.append(grid); pushPage(p, idx, off++);
  }
}
const videoCache = new Map();
function videoURL(e) {
  if (!videoCache.has(e.vid)) videoCache.set(e.vid, (async () => {
    const bufs = [];
    for (let i = 0; i < e.parts; i++) { const r = await fetch(`data/v/${e.vid}-${i}.bin`); if (!r.ok) throw new Error('video'); bufs.push(await open(S.key, await r.arrayBuffer())); }
    return URL.createObjectURL(new Blob(bufs, { type: e.mime || 'video/mp4' }));
  })().catch(err => { videoCache.delete(e.vid); throw err; }));
  return videoCache.get(e.vid);
}
async function openVideo(e) {
  const m = $('#player'), v = $('video', m), load = $('.pv-load', m);
  v.removeAttribute('src'); v.load(); m.classList.add('loading'); load.textContent = 'Threading the film…'; showModal(m);
  try { const u = await videoURL(e); if (m.hidden) return; v.src = u; m.classList.remove('loading'); v.play().catch(() => {}); }
  catch { load.textContent = 'The film could not be loaded. Please try again.'; }
}
function closeVideo() { const m = $('#player'), v = $('video', m); v.pause(); closeModal(m); }
function layoutVideo(e, idx) {
  const p = mkPage('video');
  p.inn.append(el('p', 'kicker', 'moving pictures'), el('h2', '', e.title || 'A Film'));
  const fig = el('figure', 'polaroid film' + (e.poster && e.poster.w > e.poster.h ? ' wide' : '')); fig.tabIndex = 0; fig.setAttribute('role', 'button'); fig.setAttribute('aria-label', 'Play video' + (e.title ? ': ' + e.title : ''));
  const box = el('div', 'ph');
  if (e.poster) { box.style.aspectRatio = e.poster.w + ' / ' + e.poster.h; const img = el('img'); img.alt = ''; img.dataset.pid = e.poster.id; img.decoding = 'async'; img.draggable = false; box.append(img); }
  const play = el('span', 'play'); play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>'; box.append(play);
  fig.append(box, el('figcaption', '', e.caption || 'tap to play'));
  const go = () => openVideo(e); fig.addEventListener('click', go); fig.addEventListener('keydown', ev => { if (ev.key === 'Enter') go(); });
  p.inn.append(fig); pushPage(p, idx, 0);
}
function layoutSealed(e, idx) {
  const p = mkPage('sealed');
  const opened = (store.get('opened') || []).includes(e.title + '|' + e.opens);
  const canOpen = !e.opens || new Date(e.opens + 'T00:00:00') <= new Date();
  p.inn.append(el('p', 'kicker', 'a letter for later'), el('h2', '', e.title || 'Sealed'));
  const env = el('button', 'env' + (opened ? ' broken' : canOpen ? ' ready' : '')); env.type = 'button';
  const init = ((S.content.titlePage && S.content.titlePage.title) || 'E').trim().charAt(0);
  env.innerHTML = `<span class="env-body"></span><span class="env-letter"></span><span class="env-flap"></span><span class="seal"><span class="half l"></span><span class="half r"></span></span>`;
  env.querySelectorAll('.half').forEach(h => h.textContent = init);
  const note = el('p', 's-note'), sub = el('p', 's-sub');
  const label = () => {
    if (env.classList.contains('broken')) { note.textContent = 'Opened'; sub.textContent = 'Tap the envelope to read it again'; env.setAttribute('aria-label', 'Read the letter again'); }
    else if (canOpen) { note.textContent = e.opens ? 'It is time, ' + fmtDate(e.opens) : 'Ready when you are'; sub.textContent = 'Break the seal'; env.setAttribute('aria-label', 'Break the seal and read the letter'); }
    else { note.textContent = 'Do not open until ' + fmtDate(e.opens); const days = Math.ceil((new Date(e.opens + 'T00:00:00') - new Date()) / 864e5); sub.textContent = days === 1 ? 'One more sleep' : days + ' days to go'; env.setAttribute('aria-label', 'Sealed until ' + fmtDate(e.opens)); }
  };
  label();
  env.addEventListener('click', async () => {
    if (!canOpen) { env.classList.remove('nope'); void env.offsetWidth; env.classList.add('nope'); if (e.lockedMessage) popNote(e.lockedMessage); return; }
    if (!env.classList.contains('broken')) {
      env.classList.remove('ready'); env.classList.add('broken');
      const o = store.get('opened') || []; o.push(e.title + '|' + e.opens); store.set('opened', o); label();
      await wait(reduced ? 0 : 1500);
    }
    openSheet(e);
  });
  const wrap = el('div', 'env-wrap'), slip = el('div', 'env-note'); slip.setAttribute('role', 'status'); slip.hidden = true;
  let slipT; const popNote = msg => { slip.textContent = msg; slip.hidden = false; slip.classList.remove('pop'); void slip.offsetWidth; slip.classList.add('pop'); clearTimeout(slipT); slipT = setTimeout(() => { slip.hidden = true; }, 4600); };
  slip.addEventListener('click', () => { slip.hidden = true; });
  wrap.append(env, slip);
  p.inn.append(wrap, note, sub); pushPage(p, idx, 0);
}
function titlePage() {
  const t = S.content.titlePage || {}, p = mkPage('titlepage');
  p.inn.append(el('h1', '', t.title || ''));
  if (t.subtitle) p.inn.append(el('p', 'sub', t.subtitle));
  p.inn.insertAdjacentHTML('beforeend', ORN);
  (t.dedication || []).forEach(l => p.inn.append(el('p', 'ded', l)));
  if (t.from) p.inn.append(el('p', 'sign', t.from));
  pushPage(p, -1, 0);
}
function buildContents(count) {
  // returns pages; page numbers are filled in afterwards
  const out = []; let p = null;
  const start = () => { p = mkPage('contents'); if (!out.length) { const h = headBlock('', 'Contents', false); h.insertAdjacentHTML('beforeend', ORN); p.inn.append(h); } out.push(p); };
  start();
  S.content.entries.forEach((e, i) => {
    const row = el('button', 'toc'); row.type = 'button'; row.dataset.entry = i;
    const t = el('span', 't', e.title || 'Untitled');
    const subtxt = e.type === 'sealed' ? 'sealed letter' : e.type === 'photos' ? 'photographs' : e.type === 'video' ? 'a film' : fmtDate(e.date);
    if (subtxt) t.append(el('small', '', subtxt));
    row.append(el('span', 'n', ROMAN(i + 1) + '.'), t, el('span', 'd'), el('span', 'p', '0'));
    row.addEventListener('click', () => goTo(pageToCur(S.entryStart[i])));
    p.inn.append(row);
    if (!fits(p) && p.inn.children.length > 2) { row.remove(); start(); p.inn.append(row); }
  });
  if (count != null) while (out.length < count) start();
  return out;
}
function layoutAll() {
  measure.textContent = ''; S.pages = []; S.pmeta = []; S.entryStart = [];
  titlePage(); frontPhoto();
  S.tocPage = S.pages.length;
  const toc = buildContents(); toc.forEach(p => pushPage(p, -2, 0));
  S.content.entries.forEach((e, i) => {
    S.entryStart[i] = S.pages.length;
    if (e.type === 'photos') layoutPhotos(e, i); else if (e.type === 'sealed') layoutSealed(e, i); else if (e.type === 'video') layoutVideo(e, i); else layoutLetter(e, i);
  });
  toc.forEach(p => p.page.querySelectorAll('.toc').forEach(r => { r.querySelector('.p').textContent = S.entryStart[+r.dataset.entry] + 1; }));
  if (S.mode === 'spread' && S.pages.length % 2) { const b = mkPage('blank'); b.inn.remove(); pushPage(b, -3, 0); }
  S.pages.forEach((pg, i) => { if (i > 0 && !pg.classList.contains('blank')) pg.append(el('div', 'folio', String(i + 1))); });
}
const pageToCur = i => S.mode === 'spread' ? Math.floor((i + 1) / 2) + 1 : i + 1;
const curToPage = c => clamp(S.mode === 'spread' ? 2 * (c - 1) : c - 1, 0, S.pages.length - 1);

/* ---------------- leaves + flipping ---------------- */
function addLeaf(front, back, cls) {
  const leaf = el('div', 'leaf' + (cls ? ' ' + cls : ''));
  const f = el('div', 'face front'); f.append(front, el('div', 'shade')); leaf.append(f);
  if (back) { const b = el('div', 'face back'); b.append(back, el('div', 'shade')); leaf.append(b); }
  const L = { el: leaf, a: 0, i: S.leaves.length, raf: 0, flying: false };
  S.leaves.push(L); leavesEl.append(leaf); return L;
}
function boardWith(inner) { const w = el('div'); w.style.cssText = 'position:absolute;inset:0'; w.append(el('div', 'board')); if (inner) w.append(inner); return w; }
function buildLeaves(cur) {
  leavesEl.textContent = ''; S.leaves = [];
  const coverFront = boardWith(coverFace);
  const ep = el('div', 'endpaper'); const coverBack = boardWith(ep); coverBack.append(el('div', 'edges'));
  addLeaf(coverFront, coverBack, 'cover');
  if (S.unlocked) {
    if (S.mode === 'spread') for (let i = 0; i < S.pages.length; i += 2) addLeaf(S.pages[i], S.pages[i + 1]);
    else S.pages.forEach(p => addLeaf(p, el('div', 'page blank')));
  }
  const ep2 = el('div', 'endpaper'); const fin = el('div', 'fin'); fin.innerHTML = ORN + '<span>more pages to come</span>'; ep2.append(fin);
  const endW = boardWith(ep2); endW.append(el('div', 'edges')); addLeaf(endW, null, 'end');
  S.cur = clamp(cur, 0, S.leaves.length - 1);
  S.leaves.forEach(L => setAngle(L, L.i < S.cur ? 180 : 0));
  refresh();
}
function setAngle(L, a) {
  L.a = a; const n = S.leaves.length;
  const lift = Math.sin(a * Math.PI / 180);
  L.el.style.transform = `perspective(${S.mode === 'spread' ? 240 : 190}em) rotateY(${-a}deg) skewY(${(-lift * 1.1).toFixed(3)}deg)`;
  L.el.style.zIndex = a < 90 ? n - L.i : L.i + 1;
  L.el.style.setProperty('--sh', (lift * .9).toFixed(3));
}
const easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeO = t => 1 - Math.pow(1 - t, 3);
function tween(L, to, dur, delay = 0, ease = easeIO) {
  cancelAnimationFrame(L.raf);
  if (reduced) dur = 1;
  return new Promise(res => {
    const from = L.a, t0 = performance.now() + delay; L.flying = true; L.el.style.visibility = '';
    const step = now => {
      const t = clamp((now - t0) / dur, 0, 1); setAngle(L, from + (to - from) * ease(t));
      if (t < 1) L.raf = requestAnimationFrame(step); else { L.flying = false; res(); }
    };
    L.raf = requestAnimationFrame(step);
  });
}
function refresh() {
  const n = S.leaves.length, c = S.cur;
  S.leaves.forEach(L => {
    const near = L.i >= c - 2 && L.i <= c + 1;
    L.el.style.visibility = (near || L.flying) ? '' : 'hidden';
    if (L.i >= c - 2 && L.i <= c + 2) L.el.querySelectorAll('img[data-pid]:not([data-go])').forEach(img => {
      img.dataset.go = 1; photoURL(img.dataset.pid).then(u => { img.onload = () => img.classList.add('on'); img.src = u; }).catch(() => {});
    });
  });
  book.classList.toggle('closed', c === 0);
  book.style.setProperty('--prog', n > 2 ? ((c - 1) / (n - 2)).toFixed(3) : 0);
  if (!S.unlocked) return;
  const total = S.pages.length, lab = $('#b-label');
  if (S.mode === 'spread') { const r = 2 * (c - 1) + 1, l = r - 1; lab.textContent = c === 0 ? 'Closed' : l < 1 ? `1 / ${total}` : r > total ? `${l} / ${total}` : `${l} – ${r} / ${total}`; }
  else lab.textContent = c === 0 ? 'Closed' : c > total ? 'The end' : `${c} / ${total}`;
  $('#b-prev').disabled = c <= 1; $('#b-next').disabled = c >= n - 1;
  if (c >= 1) { const m = S.pmeta[curToPage(c)]; if (m && m.entry >= 0) store.set('place', { e: m.entry, o: m.off, t: Date.now() }); }
}
function goTo(t, dur) {
  t = clamp(t, S.unlocked ? (S.closing ? 0 : 1) : 0, S.leaves.length - 1);
  if (t === S.cur) return Promise.resolve();
  const fwd = t > S.cur, idx = [];
  if (fwd) for (let i = S.cur; i < t; i++) idx.push(i); else for (let i = S.cur - 1; i >= t; i--) idx.push(i);
  const n = idx.length, stag = n > 1 ? Math.min(95, 650 / n) : 0, d = dur || (n > 1 ? 820 : 900);
  S.cur = t; idx.forEach(i => { S.leaves[i].flying = true; }); refresh();
  return Promise.all(idx.map((i, k) => tween(S.leaves[i], fwd ? 180 : 0, d, k * stag))).then(refresh);
}
const next = () => goTo(S.cur + 1), prev = () => goTo(S.cur - 1);

/* drag / swipe / tap */
let drag = null;
stage.addEventListener('pointerdown', e => {
  if (!S.unlocked || e.button > 0 || e.target.closest('button,a,.polaroid,.lock')) return;
  drag = { x: e.clientX, y: e.clientY, t: performance.now(), leaf: null, dir: 0, id: e.pointerId, lastX: e.clientX, lastT: performance.now(), v: 0 };
});
addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, now = performance.now();
  drag.v = (e.clientX - drag.lastX) / Math.max(1, now - drag.lastT); drag.lastX = e.clientX; drag.lastT = now;
  if (!drag.leaf) {
    if (Math.abs(dx) < 10) return;
    drag.dir = dx < 0 ? 1 : -1;
    const L = drag.dir > 0 ? S.leaves[S.cur] : S.leaves[S.cur - 1];
    if (!L || (drag.dir > 0 && S.cur >= S.leaves.length - 1) || (drag.dir < 0 && S.cur <= 1)) { drag = null; return; }
    cancelAnimationFrame(L.raf); L.flying = true; drag.leaf = L; drag.from = drag.dir > 0 ? 0 : 180;
    const nb = S.leaves[S.cur + (drag.dir > 0 ? 1 : -2)]; if (nb) nb.el.style.visibility = '';
    try { stage.setPointerCapture(e.pointerId); } catch {}
  }
  const span = S.unit * (S.mode === 'spread' ? 28 * 1.5 : 22.5 * .95);
  const prog = clamp(Math.abs(dx) / span, 0, 1) * (Math.sign(dx) === -drag.dir ? 1 : 0);
  setAngle(drag.leaf, drag.from + drag.dir * prog * 180);
});
const endDrag = e => {
  if (!drag || e.pointerId !== drag.id) return; const d = drag; drag = null;
  if (d.leaf) {
    const prog = Math.abs(d.leaf.a - d.from) / 180, fast = d.v * -d.dir > .35;
    const done = e.type !== 'pointercancel' && (prog > .32 || fast);
    const to = done ? (d.dir > 0 ? 180 : 0) : d.from;
    if (done) S.cur += d.dir;
    refresh(); d.leaf.flying = true;
    tween(d.leaf, to, 260 + 420 * (done ? 1 - prog : prog), 0, easeO).then(refresh);
    return;
  }
  if (e.type === 'pointercancel' || performance.now() - d.t > 450 || Math.abs(e.clientX - d.x) > 8 || Math.abs(e.clientY - d.y) > 8) return;
  if (getSelection && String(getSelection())) return;
  const r = book.getBoundingClientRect(), x = (e.clientX - r.left) / r.width;
  if (e.clientY < r.top || e.clientY > r.bottom) return;
  const edge = S.mode === 'spread' ? .2 : .3;
  if (x > 1 - edge && x < 1.1) next(); else if (x < edge && x > -.1) prev();
};
addEventListener('pointerup', endDrag); addEventListener('pointercancel', endDrag);
stage.addEventListener('wheel', e => { if (!S.unlocked) return; const now = performance.now(); if (now - (stage._w || 0) < 500 || Math.abs(e.deltaX) < 30) return; stage._w = now; e.deltaX > 0 ? next() : prev(); }, { passive: true });

/* ---------------- sizing ---------------- */
function measureStage() {
  const w = innerWidth, h = Math.min(innerHeight, $('#probe').offsetHeight || innerHeight) - 64;
  const mode = (w < 860 || w < h * 1.12) ? 'single' : 'spread';
  const unit = mode === 'spread' ? Math.min((w - 56) / (56 + 1.6), (h - 96) / (39 + 1.6), 18.5) : Math.min((w - 20) / (22.5 + 1.2), (h - 64) / (35.5 + 1.2), 22);
  return { mode, unit: Math.max(6, Math.round(unit * 20) / 20) };
}
function applySize(force) {
  const m = measureStage();
  if (!force && m.mode === S.mode && Math.abs(m.unit - S.unit) / S.unit < .015) return false;
  let place = null;
  if (S.unlocked && S.cur >= 1) place = S.pmeta[curToPage(S.cur)];
  S.mode = m.mode; S.unit = m.unit;
  book.classList.toggle('spread', m.mode === 'spread'); book.classList.toggle('single', m.mode === 'single');
  book.style.fontSize = m.unit + 'px';
  if (S.unlocked) { layoutAll(); buildLeaves(place ? pageToCur(findPage(place.entry, place.off)) : S.cur); }
  else buildLeaves(0);
  return true;
}
function findPage(entry, off) {
  let best = 0; S.pmeta.forEach((m, i) => { if (m.entry === entry && m.off <= off) best = i; }); return best;
}
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (!drag) applySize(false); }, 180); });

/* ---------------- unlock / lock ---------------- */
async function unlock(animated) {
  await Promise.race([Promise.all(['1em Fell', 'italic 1em Fell', '600 1em Cormorant', '1em Hand', '1em Note'].map(f => document.fonts.load(f))).catch(() => {}), wait(2500)]);
  S.unlocked = true; book.classList.remove('locked');
  layoutAll(); buildLeaves(0);
  const saved = store.get('place');
  S.resume = saved && saved.e >= 0 ? saved : null;
  bar.hidden = false; ribbon.hidden = false;
  if (animated && !reduced) await wait(750);
  await goTo(1, animated ? 1500 : 700);
  if (S.resume) {
    const pg = findPage(S.resume.e, S.resume.o);
    if (pageToCur(pg) > 1) toast(`Your ribbon is at page ${pg + 1}. Tap to continue.`, goRibbon, 7000);
  }
}
async function lockUp() {
  if (S.busy) return; S.busy = true;
  S.closing = true; await goTo(0, 900); S.closing = false;
  S.unlocked = false; S.key = null; S.content = null; S.pages = []; S.pmeta = [];
  photoCache.forEach(p => p.then(u => URL.revokeObjectURL(u)).catch(() => {})); photoCache.clear();
  videoCache.forEach(p => p.then(u => URL.revokeObjectURL(u)).catch(() => {})); videoCache.clear(); $('#player video').removeAttribute('src');
  try { sessionStorage.removeItem('diary:pw'); } catch {}
  bar.hidden = true; ribbon.hidden = true; book.classList.add('locked'); $('#lock').classList.remove('open');
  wheels.forEach((w, i) => setDigit(i, 0)); typeIdx = 0; $('#lock-msg').textContent = 'Turn the wheels to open';
  buildLeaves(0); S.busy = false;
}
function goRibbon() {
  hideToast();
  if (!S.resume) { toast('Your ribbon keeps your place for next time.'); return; }
  goTo(pageToCur(findPage(S.resume.e, S.resume.o)));
}
$('#b-prev').addEventListener('click', prev); $('#b-next').addEventListener('click', next);
$('#b-index').addEventListener('click', () => goTo(pageToCur(S.tocPage || 1)));
$('#b-ribbon').addEventListener('click', goRibbon); ribbon.addEventListener('click', goRibbon);
$('#b-lock').addEventListener('click', lockUp);

/* ---------------- toast + modals ---------------- */
let toastT;
function toast(text, onTap, ms = 3200) { const t = $('#toast'); t.textContent = text; t.hidden = false; t.onclick = onTap || hideToast; clearTimeout(toastT); toastT = setTimeout(hideToast, ms); }
function hideToast() { $('#toast').hidden = true; }
let lastFocus = null;
function showModal(m) { lastFocus = document.activeElement; m.classList.remove('out'); m.hidden = false; const d = m.querySelector('[role=dialog]'); d.scrollTop = 0; d.focus({ preventScroll: true }); }
function closeModal(m) { if (m.hidden || m.classList.contains('out')) return; m.classList.add('out'); setTimeout(() => { m.hidden = true; m.classList.remove('out'); if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); }, reduced ? 0 : 330); }
function openSheet(e) {
  const box = $('#sheet-wrap .sheet-in'); box.textContent = '';
  const kick = e.type === 'sealed' ? (e.opens ? 'sealed until ' + fmtDate(e.opens) : '') : [fmtDate(e.date), e.place].filter(Boolean).join('  ·  ');
  if (kick) box.append(el('p', 'kicker', kick));
  box.append(el('h2', '', e.title || '')); box.insertAdjacentHTML('beforeend', ORN);
  if (e.greeting) box.append(el('p', 'greet', e.greeting));
  (e.body || []).forEach(t => box.append(el('p', '', t)));
  if (e.sign) box.append(el('p', 'sign', e.sign));
  const cb = el('button', 'close-btn', 'Close the letter'); cb.type = 'button'; box.append(cb);
  showModal($('#sheet-wrap'));
}
async function openPhoto(ph) {
  const lb = $('#lightbox'), img = $('img', lb); img.removeAttribute('src'); img.alt = ph.caption || '';
  img.width = ph.w; img.height = ph.h; img.style.height = 'auto'; img.style.width = 'auto';
  $('figcaption', lb).textContent = ph.caption || '';
  try { img.src = await photoURL(ph.id); } catch { return; }
  showModal(lb);
}
$('#sheet-wrap').addEventListener('click', e => { if (e.target === e.currentTarget || e.target.closest('.x, .close-btn')) closeModal(e.currentTarget); });
$('#lightbox').addEventListener('click', e => closeModal(e.currentTarget));
$('#player').addEventListener('click', e => { if (e.target === e.currentTarget || e.target.closest('.x')) closeVideo(); });

/* ---------------- ambience: tilt + dust ---------------- */
if (matchMedia('(hover:hover) and (pointer:fine)').matches && !reduced) {
  let tx = 0, ty = 0, cx = 0, cy = 0, run = false;
  const loop = () => { cx += (tx - cx) * .06; cy += (ty - cy) * .06; tilt.style.setProperty('--ry', cx.toFixed(3) + 'deg'); tilt.style.setProperty('--rx', (4 + cy).toFixed(3) + 'deg');
    if (Math.abs(tx - cx) + Math.abs(ty - cy) > .01) requestAnimationFrame(loop); else run = false; };
  addEventListener('pointermove', e => { tx = (e.clientX / innerWidth - .5) * 5; ty = (.5 - e.clientY / innerHeight) * 4; if (!run) { run = true; requestAnimationFrame(loop); } });
  tilt.style.setProperty('--rx', '4deg');
}
(function dust() {
  if (reduced) return;
  const c = $('#dust'), g = c.getContext('2d'); let W, H, dpr, motes = [];
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = c.width = innerWidth * dpr; H = c.height = innerHeight * dpr; };
  size(); addEventListener('resize', size);
  const N = innerWidth < 700 ? 22 : 40;
  for (let i = 0; i < N; i++) motes.push({ x: Math.random(), y: Math.random(), r: .6 + Math.random() * 1.6, s: .004 + Math.random() * .012, p: Math.random() * 6.28, a: .08 + Math.random() * .22 });
  let last = performance.now();
  const frame = now => {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    if (!document.hidden) {
      g.clearRect(0, 0, W, H);
      for (const m of motes) {
        m.y -= m.s * dt; m.p += dt * .5; m.x += Math.sin(m.p) * .0004; if (m.y < -.02) { m.y = 1.02; m.x = Math.random(); }
        const light = clamp(1.15 - Math.hypot(m.x - .28, m.y - .1) * 1.1, .15, 1);
        g.beginPath(); g.fillStyle = `rgba(255,224,170,${(m.a * light * (.6 + .4 * Math.sin(m.p * 2))).toFixed(3)})`; g.arc(m.x * W, m.y * H, m.r * dpr, 0, 6.283); g.fill();
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();

/* ---------------- boot ---------------- */
(async function boot() {
  try {
    S.meta = await fetch('data/meta.json', { cache: 'no-cache' }).then(r => r.json());
    S.blob = fetch('data/content.bin?v=' + S.meta.v).then(r => r.arrayBuffer());
    const c = S.meta.cover || {}; document.title = c.title ? `${c.title} · ${c.subtitle || 'a diary'}` : 'A Diary';
    buildCover(); applySize(true);
    let pw = null; try { pw = sessionStorage.getItem('diary:pw'); } catch {}
    if (pw && /^\d{4}$/.test(pw)) {
      try { const key = await deriveKey(pw); const plain = await open(key, await S.blob); S.key = key; S.content = JSON.parse(new TextDecoder().decode(plain)); [...pw].forEach((d, i) => setDigit(i, +d)); S.busy = true; await unlock(false); S.busy = false; }
      catch { S.key = null; S.busy = false; try { sessionStorage.removeItem('diary:pw'); } catch {} }
    }
  } catch (err) {
    console.error(err); buildCoverFallback();
  }
})();
function buildCoverFallback() { const p = el('p', '', 'The diary could not be loaded. Please check your connection and reload.'); p.style.cssText = 'position:fixed;inset:auto 0 45%;text-align:center;color:#d6b46a;font:italic 18px Georgia,serif;padding:0 24px'; document.body.append(p); }
})();
