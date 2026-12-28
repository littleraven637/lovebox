/* Lovebox – App für Tablets und iPhones
   Nachrichten laufen Ende-zu-Ende-verschlüsselt (AES-GCM 256) über Firebase Firestore.
   Die Zeichnungen liegen ebenfalls verschlüsselt auf dem Server (assets/*.bin). */

const FB = './vendor/';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const COLORS = ['#3d63c7', '#ec6a45', '#ee7fa6', '#5fbf8f', '#f3b83a', '#2f3a63'];
const SIZES = [4, 9, 18];
const DOTS = [1.2, 2, 3.2];
const IDLE_MS = 30000;
const ASSETS = ['heart', 'rays', 'h0', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'bunnies', 'catkiss', 'catface', 'envelope', 'brush', 'camera', 'redheart', 'hearts_bg', 'c_purple', 'c_yel', 'c_yelbig', 'c_lblue', 'c_rblue', 'c_white', 'c_green', 'catsleep'];
const MAX_DOC = 900000;
const STICKERS = ['h0', 'c_purple', 'h1', 'c_yel', 'h2', 'c_lblue', 'h3', 'c_yelbig', 'h4', 'c_rblue', 'h5', 'c_white', 'h6', 'c_green', 'heart', 'redheart', 'bunnies', 'catkiss', 'catface'];
const STICKER_W = [0.08, 0.14, 0.24];
const DEMO_K = 'q3lOa1rVQ9x0n8b2V4mC6kT7yZ1pW5sE9hJ3uL0dR8g';   // nur für die Vorschau (#demo)

const hashParams = new URLSearchParams(location.hash.slice(1));
const DEMO = hashParams.get('demo');            // nur zum Testen: zwei Browser-Tabs ohne Firebase
const NS = DEMO ? 'lb-demo-' + DEMO : 'lb';
const REST_MS = hashParams.get('restms') ? +hashParams.get('restms') : 10 * 60e3;        // tagsüber: nach 10 Min. ohne Berührung nur noch das letzte Bild
const NIGHT_WAKE_MS = hashParams.get('nightms') ? +hashParams.get('nightms') : 2 * 60e3;   // nachts: nach einem Tipp 2 Min. wach, dann wieder dunkel

/* ---------- kleine Helfer ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
function toB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
const toB64u = u8 => toB64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64u(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return fromB64(s); }
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const fmt = d => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(NS + '-' + k) || 'null'); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(NS + '-' + k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { localStorage.removeItem(NS + '-' + k); } catch (_) {} }
};
const importKey = b64 => crypto.subtle.importKey('raw', fromB64u(b64), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function encrypt(key, bytes) { const iv = rnd(12); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)); return { iv: toB64(iv), c: toB64(ct) }; }
async function decrypt(key, iv, c) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(c))); }

/* ---------- Gerätespeicher für den Verlauf (IndexedDB) ---------- */
const store = {
  db: null,
  open() {
    return new Promise(res => {
      try {
        const r = indexedDB.open(NS, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('m', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => res();
      } catch (_) { res(); }
    });
  },
  tx(mode, fn) {
    return new Promise(res => {
      if (!this.db) return res(null);
      try { const t = this.db.transaction('m', mode); const r = fn(t.objectStore('m')); t.oncomplete = () => res(r && r.result); t.onerror = () => res(null); } catch (_) { res(null); }
    });
  },
  put(v) { return this.tx('readwrite', s => s.put(v)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
  async all() { return (await this.tx('readonly', s => s.getAll())) || []; },
  wipe() { return new Promise(res => { try { if (this.db) this.db.close(); const r = indexedDB.deleteDatabase(NS); r.onsuccess = r.onerror = r.onblocked = () => res(); } catch (_) { res(); } }); }
};

/* ---------- Einrichtung ---------- */
function encodeSetup(cfg, m) {
  const o = { v: 1, f: cfg.f, b: cfg.b, k: cfg.k, ak: cfg.ak, n: cfg.n, m };
  return toB64u(enc.encode(JSON.stringify(o)));
}
function setupLink(cfg, m) { return location.origin + location.pathname + '#lb=' + encodeSetup(cfg, m); }
async function applySetup(str) {
  const o = JSON.parse(dec.decode(fromB64u(str)));
  if (!o || !o.f || !o.b || !o.k || !o.ak || !o.n || !/^[ab]$/.test(o.m)) throw new Error('bad code');
  const old = ls.get('cfg');
  if (old && old.b === o.b && old.m === o.m) return old;
  if (old && old.b !== o.b) { await store.wipe(); ls.del('seen'); }
  const cfg = { f: o.f, b: o.b, k: o.k, ak: o.ak, n: o.n, m: o.m, at: Date.now() };
  ls.set('cfg', cfg);
  return cfg;
}
function parseFirebaseConfig(txt) {
  const get = k => { const m = txt.match(new RegExp(k + '["\']?\\s*:\\s*["\']([^"\']+)["\']')); return m ? m[1] : ''; };
  return { a: get('apiKey'), p: get('projectId'), i: get('appId') };
}

/* ---------- Bildschirme der Einrichtung ---------- */
function sheet(id) { $$('.sheet').forEach(s => s.classList.toggle('on', s.id === id)); }
let camStream = null, camLoop = 0;
async function startScan() {
  sheet('scan');
  $('#serr').textContent = '';
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const v = $('#cam'); v.srcObject = camStream; await v.play();
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (!camStream) return;
      if (v.videoWidth) {
        const k = Math.min(1, 720 / v.videoWidth);
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        x.drawImage(v, 0, 0, c.width, c.height);
        const code = window.jsQR && jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
        const m = code && code.data.match(/[#&]lb=([A-Za-z0-9_-]+)/);
        if (m) {
          stopScan();
          try { const cfg = await applySetup(m[1]); sheet(''); await start(cfg); } catch (e) { sheet('scan'); $('#serr').textContent = "That code didn't work. Please try again."; }
          return;
        }
      }
      camLoop = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {
    $('#serr').textContent = 'The camera could not be opened. Please allow camera access for this page and try again.';
  }
}
function stopScan() { cancelAnimationFrame(camLoop); if (camStream) camStream.getTracks().forEach(t => t.stop()); camStream = null; }

/* ---------- Zustand der App ---------- */
const d = { view: '', pending: [], hist: [], si: 0, strokes: [], cur: null, color: COLORS[0], size: SIZES[1], photo: null, hsv: { h: 330, s: 0.75, v: 1 }, tool: 'pen', sticker: 'h0', bg: null, viewing: null, manualUntil: 0 };
let cfg = null, mk = null, me = 'a', other = 'b', names = { a: '', b: '' }, A = {}, STK = {}, transport = null, seen = new Set(), cids = new Set(), started = false;
const earlyAcks = new Map(), sending = new Set();

/* ---------- Bilder entschlüsseln ---------- */
async function loadAssets(ak) {
  const key = await importKey(ak);
  const out = {};
  const pack = DEMO && hashParams.get('pack') ? await (await fetch(hashParams.get('pack'))).json() : null;   // Vorschau: alle Bilder in einer Datei
  await Promise.all(ASSETS.map(async n => {
    let b;
    if (pack) b = fromB64(pack[n]);
    else {
      const r = await fetch('assets/' + n + '.bin', { cache: 'no-cache' });
      if (!r.ok) throw new Error('asset ' + n);
      b = new Uint8Array(await r.arrayBuffer());
    }
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12));
    out[n] = URL.createObjectURL(new Blob([plain], { type: n === 'hearts_bg' ? 'image/jpeg' : 'image/png' }));
  }));
  return out;
}

/* Start-Album: verschlüsselte Fotos, die von Anfang an in der Slideshow laufen */
let ALBUM = [];
async function loadAlbum(ak) {
  try {
    const key = await importKey(ak);
    const pack = DEMO && hashParams.get('pack') ? await (await fetch(hashParams.get('pack'))).json() : null;
    const get = async n => {
      let b;
      if (pack) { if (!pack[n]) return null; b = fromB64(pack[n]); }
      else { const res = await fetch('assets/' + n + '.bin', { cache: 'no-cache' }); if (!res.ok) return null; b = new Uint8Array(await res.arrayBuffer()); }
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12));
    };
    const man = await get('album');
    if (!man) return;
    const list = JSON.parse(new TextDecoder().decode(man));
    ALBUM = (await Promise.all(list.map(async (it, i) => {
      const buf = await get(it.n);
      return buf && { id: 'alb-' + i, t: 'photo', img: URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })), txt: it.c || '', alb: true, at: 0 };
    }))).filter(Boolean);
    if (d.host) $('[data-act=slides]', d.host).hidden = !slideList().length;
  } catch (e) { ALBUM = []; }
}
function slideList() {   // Nachrichten und Album im Wechsel
  const h = d.hist, out = [];
  if (!ALBUM.length) return h;
  const n = Math.max(h.length, ALBUM.length);
  for (let i = 0; i < n; i++) { if (i < h.length) out.push(h[i]); if (i < ALBUM.length) out.push(ALBUM[i]); }
  return out;
}

/* ---------- Verbindung ---------- */
async function connectFirestore(onDoc) {
  const [{ initializeApp }, fs] = await Promise.all([import(FB + 'firebase-app.js'), import(FB + 'firebase-firestore.js')]);
  const app = initializeApp({ apiKey: cfg.f.a, projectId: cfg.f.p, appId: cfg.f.i, authDomain: cfg.f.p + '.firebaseapp.com' });
  const db = fs.initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  const col = fs.collection(db, 'boxes', cfg.b, 'msgs');
  fs.onSnapshot(fs.query(col, fs.orderBy('ts', 'desc'), fs.limit(40)), snap => {
    connInfo = snap.metadata.fromCache ? 'Waiting for the server …' : `Connected (${snap.size} messages in the box)`;
    const adds = snap.docChanges().filter(ch => ch.type === 'added').reverse();
    adds.forEach(ch => onDoc(ch.doc.id, ch.doc.data(), ch.doc.metadata.hasPendingWrites));
  }, err => { lastErr = 'Receiving: ' + (err.code || '') + ' ' + (err.message || err); connInfo = 'Not connected'; toast('Connection problem – ' + (err.code || 'retrying')); });
  return { send: async data => (await fs.addDoc(col, data)).id };
}
let connInfo = 'Connecting …', lastErr = '', trail = [];
const APP_V = '28.12-4';
function tr(s) { trail.push(new Date().toTimeString().slice(0, 8) + ' ' + s); trail = trail.slice(-6); }   // für die Fehlersuche in den Einstellungen
let demoOffline = false, demoQueue = [];
function connectDemo(onDoc) {
  const ch = new BroadcastChannel('lb-demo-' + cfg.b);
  ch.onmessage = e => onDoc(e.data.id, e.data.data, false);
  const real = data => { const id = toB64u(rnd(10)); onDoc(id, data, true); ch.postMessage({ id, data }); return id; };
  return { send: async data => demoOffline ? new Promise(res => demoQueue.push(() => res(real(data)))) : real(data) };
}

async function onDoc(id, data, pending) {
  if (seen.has(id)) return;
  seen.add(id);
  ls.set('seen', [...seen].slice(-800));
  if (pending) return;
  let m;
  try { m = JSON.parse(dec.decode(await decrypt(mk, data.iv, data.c))); } catch (_) { return; }
  m.id = id; m.fi = data.from; m.at = m.at || data.ts;
  const fresh = data.ts > cfg.at, live = fresh && Date.now() - data.ts < 10 * 60e3;
  if (m.t === 'ack') { if (data.from !== me) onAck(m, live); return; }
  if (m.t === 'react') { if (data.from !== me) onReact(m, live); return; }
  if (m.t === 'think') {
    if (data.from !== me && live && mode !== 'night') {
      if (mode === 'rest') { lastTouch = Date.now(); setMode('awake'); }
      burst(`${names[data.from]} is thinking of you`);
    }
    return;
  }
  if (m.cid) { if (cids.has(m.cid)) return; cids.add(m.cid); saveCids(); }
  if (data.from === me) { m.doc = id; m.st = 'sent'; m.unread = false; addHist(m); return; }
  if (!fresh) { m.unread = false; addHist(m); return; }
  m.unread = true;
  store.put(m);
  d.pending.push(m);
  sendAck(m, 'got');
  updCount();
  if (mode === 'night') { updNight(); showCat(); return; }
  if (mode === 'rest') { lastTouch = Date.now(); setMode('awake'); }
  if (['draw', 'photo', 'text'].includes(d.view)) toast(`New message from ${names[m.fi]}`);
  else show('heart');
}
const saveCids = () => ls.set('cids', [...cids].slice(-800));
const RANK = { sending: 0, queued: 0, sent: 1, got: 2, seen: 3 };
const ownByDoc = ref => d.hist.find(x => x.fi === me && x.doc === ref);
function onAck(a, live) {
  const m = ownByDoc(a.ref);
  if (!m) { earlyAcks.set(a.ref, Math.max(earlyAcks.get(a.ref) || 0, RANK[a.s] || 0)); return; }
  if ((RANK[a.s] || 0) <= (RANK[m.st] || 0)) return;
  m.st = a.s; store.put(m); refreshCap(m);
  if (a.s === 'seen' && live) toast(`${names[other]} opened your ${kindName(m)}`);
}
function onReact(r, live) {
  const m = ownByDoc(r.ref);
  if (m) { m.loved = true; store.put(m); refreshCap(m); }
  if (live && mode !== 'night') {
    if (mode === 'rest') { lastTouch = Date.now(); setMode('awake'); }
    burst(`${names[other]} loves your ${m ? kindName(m) : (r.k || 'message')}`);
  }
}
function kindName(m) { return m.t === 'photo' ? 'photo' : m.t === 'draw' ? 'drawing' : 'note'; }
function sendAck(m, s) { if (transport && m && m.id && !String(m.id).startsWith('seed')) send({ t: 'ack', ref: m.id, s }).catch(() => {}); }

async function send(m) {
  const p = { t: m.t, at: m.at || Date.now() };
  for (const k of ['txt', 'img', 'cid', 'ref', 's', 'k']) if (m[k]) p[k] = m[k];
  const { iv, c } = await encrypt(mk, enc.encode(JSON.stringify(p)));
  if (c.length > MAX_DOC) throw new Error('too big');
  if (!transport) throw new Error('offline');
  tr('write ' + c.length + 'B');
  const id = await transport.send({ from: me, ts: p.at, iv, c });
  tr('ok ' + String(id).slice(0, 5));
  return id;
}

/* Postausgang: jede Nachricht bleibt gespeichert, bis sie sicher angekommen ist */
async function deliver(m) {
  if (sending.has(m.cid)) { tr('already sending'); return; }
  sending.add(m.cid); tr('deliver');
  const slow = setTimeout(() => { if (m.st === 'sending') { m.st = 'queued'; refreshCap(m); toast("Waiting for Wi-Fi – it'll be sent automatically"); } }, 8000);
  try {
    const doc = await send(m);
    m.doc = doc; m.out = false;
    const early = earlyAcks.get(doc) || 0;
    m.st = early >= 3 ? 'seen' : early >= 2 ? 'got' : 'sent';
  } catch (e) {
    if (e.message === 'too big') { m.out = false; m.st = 'failed'; toast('That picture is too big – try another one'); }
    else { m.st = 'queued'; lastErr = 'Sending: ' + (e.code || '') + ' ' + (e.message || e); if (e.code) toast('Not sent – ' + e.code); }
  } finally {
    clearTimeout(slow); sending.delete(m.cid);
    store.put(m); refreshCap(m);
  }
}
function retryOut() { d.hist.filter(m => m.out && m.st !== 'failed').forEach(deliver); }

/* ---------- Oberfläche ---------- */
function build() {
  const app = $('#app');
  app.innerHTML = $('#tpl').innerHTML;
  $$('[data-a]', app).forEach(img => { img.src = A[img.dataset.a]; });
  $('.scr', app).style.setProperty('--bgimg', `url("${A.hearts_bg}")`);
  $('.cols', app).innerHTML = COLORS.map((c, k) => `<button class="dot${k ? '' : ' sel'}" data-act="color" data-k="${k}" style="background:${c}" aria-label="Colour ${k + 1}"></button>`).join('') + '<button class="dot wheel" data-act="wheel" aria-label="Pick your own colour"><i></i></button>';
  $('.szs', app).innerHTML = DOTS.map((w, k) => `<button class="szb${k === 1 ? ' sel' : ''}" data-act="size" data-k="${k}" aria-label="Brush ${['small', 'medium', 'large'][k]}"><i style="width:${w}cqw;height:${w}cqw"></i></button>`).join('');
  $$('.to', app).forEach(e => { e.textContent = names[other]; });
  $('.stp', app).innerHTML = STICKERS.map(n => `<button class="stb" data-act="stk" data-n="${n}" aria-label="Sticker"><img src="${A[n]}" alt=""></button>`).join('');
  for (const n of STICKERS) { const im = new Image(); im.src = A[n]; STK[n] = im; }
  d.host = app;
  d.cv = $('.pad', app);
  d.ctx = d.cv.getContext('2d');
  wire();
}

function show(v) {
  if (v === 'home' && d.pending.length) v = 'heart';
  d.view = v;
  $$('.v', d.host).forEach(e => e.classList.toggle('on', e.dataset.v === v));
  if (v === 'draw') fit(); else { const p = $('.pop', d.host); if (p) p.hidden = true; }
  if (v === 'home') {
    $('.mid', d.host).classList.toggle('has', d.hist.length > 0);
    $('[data-act=slides]', d.host).hidden = !slideList().length;
    paintSlide();
    poke();
  }
  if (v === 'show') paintSlide();
  if (v === 'heart') updCount();
  if (v === 'text') setTimeout(() => $('textarea', d.host).focus(), 50);
  if (v !== 'draw' && v !== 'view') { d.bg = null; }
}
const UH = ['h0', 'c_purple', 'h1', 'c_yel', 'h2', 'c_lblue', 'h3', 'c_rblue', 'h4', 'c_white', 'h5', 'c_green', 'h6', 'c_yelbig'];   // rote und bunte Herzen im Wechsel
function updCount() {
  const n = d.pending.length;
  const h = n > 1 ? Array.from({ length: Math.min(n, 9) }, (_, k) => `<img src="${A[UH[k % UH.length]]}" alt="" style="animation-delay:${(-k * 0.35).toFixed(2)}s">`).join('') : '';
  $$('.uh', d.host).forEach(e => { e.innerHTML = h; e.setAttribute('aria-label', n > 1 ? `${n} new messages` : ''); });
}

function toast(t) {
  const e = d.host && $('.toast', d.host);
  if (!e) return;
  e.textContent = t;
  e.classList.add('on');
  clearTimeout(d.tt);
  d.tt = setTimeout(() => e.classList.remove('on'), 2600);
}

/* Zeichnen */
function fit() {
  const r = d.cv.getBoundingClientRect();
  if (!r.width) return;
  const dpr = window.devicePixelRatio || 1;
  d.cv.width = Math.round(r.width * dpr);
  d.cv.height = Math.round(r.height * dpr);
  redraw();
}
function drawContain(ctx, im, W, H) {
  if (!im || !im.naturalWidth) return;
  const s = Math.min(W / im.naturalWidth, H / im.naturalHeight) * 0.96, w = im.naturalWidth * s, h = im.naturalHeight * s;
  ctx.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
}
let layer = null;
function paint(ctx, items, W, H, bg) {
  if (bg) drawContain(ctx, bg, W, H);
  if (!layer || layer.width !== W || layer.height !== H) { layer = document.createElement('canvas'); layer.width = W; layer.height = H; }
  const x = layer.getContext('2d');
  x.clearRect(0, 0, W, H);
  x.lineCap = 'round'; x.lineJoin = 'round';
  for (const s of items) {
    if (s.k === 'st') {
      const im = STK[s.a];
      if (!im || !im.naturalWidth) continue;
      x.globalCompositeOperation = 'source-over';
      const w = s.w * W, h = w * im.naturalHeight / im.naturalWidth;
      x.drawImage(im, s.x * W - w / 2, s.y * H - h / 2, w, h);
      continue;
    }
    x.globalCompositeOperation = s.er ? 'destination-out' : 'source-over';
    x.strokeStyle = s.er ? '#000' : s.c; x.lineWidth = s.s * W / 600 * (s.er ? 2.4 : 1);
    x.beginPath();
    s.p.forEach(([px, py], k) => k ? x.lineTo(px * W, py * H) : x.moveTo(px * W, py * H));
    if (s.p.length === 1) x.lineTo(s.p[0][0] * W + 0.5, s.p[0][1] * H);
    x.stroke();
  }
  x.globalCompositeOperation = 'source-over';
  ctx.drawImage(layer, 0, 0);
}
function redraw() { d.ctx.clearRect(0, 0, d.cv.width, d.cv.height); paint(d.ctx, d.strokes, d.cv.width, d.cv.height, d.bg); }
function pt(e) { const r = d.cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; }
function exportDrawing() {
  const W = 1200, H = Math.round(1200 * (d.cv.height / d.cv.width || 0.6));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fffcf7'; x.fillRect(0, 0, W, H);
  paint(x, d.strokes, W, H, d.bg);
  layer = null;
  const png = c.toDataURL('image/png');
  if (png.length < 600000) return png;
  for (const q of [0.9, 0.82, 0.72]) { const j = c.toDataURL('image/jpeg', q); if (j.length < 600000) return j; }
  return c.toDataURL('image/jpeg', 0.6);
}
function setTool(t) {
  d.tool = t;
  $('[data-act=eraser]', d.host).classList.toggle('sel', t === 'eraser');
  $('[data-act=stickers]', d.host).classList.toggle('sel', t === 'sticker');
}

/* Farbrad */
function hsv2hex(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}
function drawWheel() {
  const c = $('.wh', d.host), x = c.getContext('2d'), N = c.width, R = N / 2, v = d.hsv.v;
  const img = x.createImageData(N, N), px = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = i - R + 0.5, dy = j - R + 0.5, r = Math.hypot(dx, dy), o = (j * N + i) * 4;
    if (r > R) { px[o + 3] = 0; continue; }
    const h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, s = r / R;
    const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    px[o] = f(5) * 255; px[o + 1] = f(3) * 255; px[o + 2] = f(1) * 255; px[o + 3] = Math.min(255, (R - r) * 255);
  }
  x.putImageData(img, 0, 0);
}
function applyHsv() {
  const { h, s, v } = d.hsv;
  d.color = hsv2hex(h, s, v);
  $('.sw', d.host).style.background = d.color;
  $('.wheel i', d.host).style.background = d.color;
  $$('.dot', d.host).forEach(x => x.classList.toggle('sel', x.classList.contains('wheel')));
  const a = h * Math.PI / 180, mkr = $('.mk', d.host);
  mkr.style.left = (50 + Math.cos(a) * s * 50) + '%';
  mkr.style.top = (50 + Math.sin(a) * s * 50) + '%';
  mkr.style.background = d.color;
}
function pickHsv(e) {
  const r = $('.wh', d.host).getBoundingClientRect();
  const dx = (e.clientX - r.left) / r.width - 0.5, dy = (e.clientY - r.top) / r.height - 0.5;
  d.hsv.h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
  d.hsv.s = Math.min(0.5, Math.hypot(dx, dy)) / 0.5;
  applyHsv();
}

/* Foto */
function shrink(im, max, q) {
  const k = Math.min(1, max / Math.max(im.width, im.height));
  const c = document.createElement('canvas');
  c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
function loadPhoto(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const im = new Image();
  im.onload = () => {
    let max = 1400, q = 0.85, out = shrink(im, max, q);
    while (out.length > 520000 && max > 500) { max = Math.round(max * 0.8); q = Math.max(0.7, q - 0.05); out = shrink(im, max, q); }
    d.photo = out;
    URL.revokeObjectURL(url);
    const pv = $('.pv', d.host); pv.src = d.photo; pv.hidden = false;
    $('.pk', d.host).hidden = true;
  };
  im.onerror = () => { URL.revokeObjectURL(url); toast("Couldn't open that picture"); };
  im.src = url;
}
function resetPhoto() {
  d.photo = null;
  const pv = $('.pv', d.host); pv.hidden = true; pv.removeAttribute('src');
  $('.pk', d.host).hidden = false;
  $('.cap', d.host).value = '';
  $('input[type=file]', d.host).value = '';
}

/* ---------- E-Ink-Darstellung (Diashow & Ruhebild) ---------- */
const INK_PAL = [[38, 36, 40], [233, 229, 218], [168, 52, 44], [222, 186, 46], [46, 72, 140], [60, 104, 72]];
const inkCache = new WeakMap();
const inkCalm = matchMedia('(prefers-reduced-motion: reduce)');
function inkLoad(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
async function einkify(m, W, H) {
  const k = W + 'x' + H, c0 = inkCache.get(m);
  if (c0 && c0.k === k) return c0.url;
  const im = await inkLoad(m.img);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const pad = Math.round(Math.min(W, H) * 0.04);
  const s = Math.min((W - 2 * pad) / im.width, (H - 2 * pad) / im.height);
  const w = im.width * s, h = im.height * s;
  x.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
  const img = x.getImageData(0, 0, W, H), p = img.data, N = W * H, f = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    let r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * 1.35; g = l + (g - l) * 1.35; b = l + (b - l) * 1.35;
    const t = (v, k) => INK_PAL[0][k] + Math.min(255, Math.max(0, (v - 128) * 1.08 + 132)) * (INK_PAL[1][k] - INK_PAL[0][k]) / 255;   // Weiß = Papier
    f[i * 3] = t(r, 0); f[i * 3 + 1] = t(g, 1); f[i * 3 + 2] = t(b, 2);
  }
  for (let y = 0; y < H; y++) {
    const ltr = !(y & 1), dx = ltr ? 1 : -1;
    for (let xx = ltr ? 0 : W - 1; ltr ? xx < W : xx >= 0; xx += dx) {
      const i = y * W + xx, o = i * 3;
      const r = Math.min(255, Math.max(0, f[o])), g = Math.min(255, Math.max(0, f[o + 1])), b = Math.min(255, Math.max(0, f[o + 2]));
      let best = 0, bd = 1e12;
      for (let q = 0; q < 6; q++) {
        const P = INK_PAL[q], dr = r - P[0], dg = g - P[1], db = b - P[2];
        const dd = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
        if (dd < bd) { bd = dd; best = q; }
      }
      const P = INK_PAL[best];
      p[i * 4] = P[0]; p[i * 4 + 1] = P[1]; p[i * 4 + 2] = P[2]; p[i * 4 + 3] = 255;
      const er = r - P[0], eg = g - P[1], eb = b - P[2];
      let j;
      if (xx + dx >= 0 && xx + dx < W) { j = o + dx * 3; f[j] += er * 0.4375; f[j + 1] += eg * 0.4375; f[j + 2] += eb * 0.4375; }
      if (y + 1 < H) {
        const n = o + W * 3;
        f[n] += er * 0.3125; f[n + 1] += eg * 0.3125; f[n + 2] += eb * 0.3125;
        if (xx - dx >= 0 && xx - dx < W) { j = n - dx * 3; f[j] += er * 0.1875; f[j + 1] += eg * 0.1875; f[j + 2] += eb * 0.1875; }
        if (xx + dx >= 0 && xx + dx < W) { j = n + dx * 3; f[j] += er * 0.0625; f[j + 1] += eg * 0.0625; f[j + 2] += eb * 0.0625; }
      }
    }
  }
  x.putImageData(img, 0, 0);
  const url = c.toDataURL('image/png');
  inkCache.set(m, { k, url });
  return url;
}
async function inkSlide(m, stage) {
  const el = document.createElement('div');
  el.className = 'sl ink';
  if (m.img) {
    const im = new Image(); im.alt = ''; im.className = 'inkplain'; im.src = m.img;
    try { await im.decode(); } catch (_) {}
    el.append(im);
  } else {
    const n = document.createElement('div'); n.className = 'inknote'; n.textContent = m.txt; el.append(n);
  }
  return el;
}
/* Schwarz-Weiß-E-Ink fürs Ruhebild: 16 Graustufen wie ein Kindle, feines Raster in voller Auflösung */
const inkGrayCache = new WeakMap();
async function einkGray(m, W, H) {
  const k = W + 'x' + H, c0 = inkGrayCache.get(m);
  if (c0 && c0.k === k) return c0.url;
  const im = await inkLoad(m.img);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const pad = Math.round(Math.min(W, H) * 0.04);
  const s = Math.min((W - 2 * pad) / im.width, (H - 2 * pad) / im.height);
  const w = im.width * s, h = im.height * s;
  x.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
  const img = x.getImageData(0, 0, W, H), p = img.data, N = W * H, f = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const l = (0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]) / 255;
    f[i] = Math.min(1, Math.max(0, (l - 0.5) * 1.12 + 0.52)) * 15;   // etwas mehr Kontrast, 16 Stufen
  }
  const INK = [34, 33, 36], PAPER = [232, 228, 218];
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
    const i = y * W + xx, v = Math.min(15, Math.max(0, f[i])), q = Math.round(v), e = v - q;
    if (xx + 1 < W) f[i + 1] += e * 0.4375;
    if (y + 1 < H) { f[i + W] += e * 0.3125; if (xx > 0) f[i + W - 1] += e * 0.1875; if (xx + 1 < W) f[i + W + 1] += e * 0.0625; }
    const t = q / 15;
    p[i * 4] = INK[0] + (PAPER[0] - INK[0]) * t; p[i * 4 + 1] = INK[1] + (PAPER[1] - INK[1]) * t; p[i * 4 + 2] = INK[2] + (PAPER[2] - INK[2]) * t; p[i * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const url = c.toDataURL('image/png');
  inkGrayCache.set(m, { k, url });
  return url;
}
async function inkSlideGray(m, stage) {
  const el = document.createElement('div');
  el.className = 'sl ink';
  if (m.img) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.min(1800, Math.max(200, Math.round(stage.clientWidth * dpr))), H = Math.min(1200, Math.max(120, Math.round(stage.clientHeight * dpr)));
    const im = new Image(); im.alt = ''; im.className = 'inkgray'; im.src = await einkGray(m, W, H); el.append(im);
  } else {
    const n = document.createElement('div'); n.className = 'inknote'; n.textContent = m.txt; el.append(n);
  }
  return el;
}
function inkPut(stage, el, flash) {   // sanfte Überblendung statt E-Ink-Blitz
  const old = [...stage.querySelectorAll('.sl')];
  if (!flash || inkCalm.matches || !old.length) { old.forEach(o => o.remove()); stage.append(el); el.classList.add('in'); return; }
  el.classList.add('in', 'xf'); stage.append(el);
  void el.offsetWidth;
  el.classList.add('on');
  setTimeout(() => { old.forEach(o => o.remove()); el.classList.remove('xf', 'on'); }, 1500);
}

/* Verlauf & Diashow */
function when(at) {
  const t = fmt(at), dt = new Date(at);
  return dt.toDateString() === new Date().toDateString() ? 'today, ' + t : dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + t;
}
const STATUS = { sending: 'Sending …', queued: 'Waiting for Wi-Fi', sent: 'Sent', got: 'Delivered', seen: 'Seen', failed: 'Not sent' };
function cap(m) {
  const who = m.fi === me ? 'From you' : 'From ' + (names[m.fi] || '');
  let s = (m.id === ls.get('pin') ? 'Pinned · ' : '') + (m.img && m.txt ? m.txt + ' · ' : '') + who + ' · ' + when(m.at);
  if (m.fi === me && m.st) s += ' · ' + STATUS[m.st];
  if (m.fi === me && m.loved) s += ' · ♥ ' + names[other];
  return s;
}
function cardMsg() {
  if (!d.hist.length) return null;
  const pin = ls.get('pin'), pm = pin && Date.now() > d.manualUntil && d.hist.find(x => x.id === pin);
  return pm || d.hist[d.si % d.hist.length];
}
function refreshCap(m) { if (d.view === 'home' && cardMsg() === m) $('.ccap', d.host).textContent = cap(m); }
function addHist(m) {
  if (!m || m.t === 'think') return;
  d.hist = [m, ...d.hist.filter(x => x.id !== m.id)].sort((a, b) => b.at - a.at).slice(0, 80);
  d.si = 0;
  store.put(m);
}
function slide(m, full) {
  const el = document.createElement('div');
  el.className = 'sl';
  if (m.img) {
    const im = new Image(); im.alt = ''; im.className = m.t === 'photo' ? 'ph' : 'dr'; im.src = m.img; el.append(im);
  } else {
    const n = document.createElement('div'); n.className = 'nt lined'; n.textContent = m.txt; el.append(n);
  }
  return el;
}
function put(stage, el) {
  stage.append(el);
  void el.offsetWidth;
  el.classList.add('in');
  const old = [...stage.children].filter(x => x !== el);
  setTimeout(() => old.forEach(o => o.remove()), 950);
}
function paintSlide() {
  const sl = slideList();
  if (!sl.length) return;
  const m = sl[(d.ssi || 0) % sl.length];
  if (d.view === 'home' && cardMsg()) { const cm = cardMsg(); put($('.gal .stage', d.host), slide(cm, false)); $('.ccap', d.host).textContent = cap(cm); }
  if (d.view === 'show') {
    const st = $('.showv .stage', d.host), tok = d.inkTok = (d.inkTok || 0) + 1;
    inkSlide(m, st).then(el => {
      if (tok !== d.inkTok || d.view !== 'show') return;
      inkPut(st, el, !!st.querySelector('.sl'));
      $('.scap', d.host).textContent = cap(m);
    }).catch(() => {});
  }
}
function poke() {
  clearTimeout(d.it);
  if (document.documentElement.classList.contains('phone')) return;
  d.it = setTimeout(() => { if (d.view === 'home' && slideList().length) show('show'); }, IDLE_MS);
}
function render(m) {
  const box = $('.vbox', d.host);
  box.className = 'paper vbox' + (m.img ? '' : ' lined');
  box.textContent = '';
  if (m.img) { const im = new Image(); im.className = 'vimg'; im.alt = m.t === 'draw' ? 'Drawing' : 'Photo'; im.src = m.img; box.append(im); }
  if (m.txt) { const p = document.createElement('p'); p.className = m.img ? 'vcap' : 'vtxt'; p.textContent = m.txt; box.append(p); }
  $('.vfrom', d.host).textContent = (m.fi === me ? 'From you' : 'From ' + names[m.fi]) + ' · ' + fmt(m.at);
  d.viewing = m;
  const mine = m.fi === me;
  $('[data-act=love]', d.host).hidden = mine;
  $('[data-act=love]', d.host).classList.toggle('done', !!m.iloved);
  $('[data-act=love]', d.host).classList.toggle('loved', !!m.iloved);
  $('[data-act=drawon]', d.host).hidden = !m.img;
  const pinned = ls.get('pin') === m.id;
  $('[data-act=pin]', d.host).classList.toggle('done', pinned);
  $('[data-act=pin] .lbl', d.host).textContent = pinned ? 'Pinned' : 'Pin';
  box.style.animation = 'none'; void box.offsetWidth; box.style.animation = '';
}
function burst(text) {
  const b = $('.burst', d.host);
  let h = '';
  for (let k = 0; k < 26; k++) {
    const w = (4.5 + Math.random() * 4.5).toFixed(1);
    h += `<img class="fh" src="${A[UH[k % UH.length]]}" alt="" style="left:${(Math.random() * 92).toFixed(1)}%;width:${w}cqw;height:${w}cqw;animation-delay:${(Math.random() * 1.4).toFixed(2)}s;--r:${Math.round(Math.random() * 60 - 30)}deg">`;
  }
  $('.fl', b).innerHTML = h;
  $('.bt', b).textContent = text;
  b.classList.remove('on'); void b.offsetWidth; b.classList.add('on');
  clearTimeout(d.bt);
  d.bt = setTimeout(() => b.classList.remove('on'), 5200);
}

async function doSend(m, after) {
  tr('tap ' + m.t);
  try { show('home'); } catch (e) { tr('ui ' + e.message); }
  if (m.t === 'think') {
    toast(`Heart on its way to ${names[other]}`);
    try { await send(m); } catch (_) { toast("Couldn't send – check the Wi-Fi"); }
    return;
  }
  m.at = Date.now(); m.cid = toB64u(rnd(9)); m.id = 'own-' + m.cid; m.fi = me; m.unread = false; m.st = 'sending'; m.out = true;
  cids.add(m.cid); saveCids();
  try {   // die Anzeige darf das Senden nie aufhalten
    addHist(m); d.manualUntil = 0; show('home');
    if (after) after();
    toast(`On its way to ${names[other]}`);
  } catch (e) { tr('ui ' + e.message); }
  deliver(m);
}

/* Eingaben */
let catTaps = [], swiped = false;
function wire() {
  const host = d.host;
  host.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'draw' || a === 'photo' || a === 'text') show(a);
    else if (a === 'cancel' || a === 'reply') show('home');
    else if (a === 'love') {
      const m = d.viewing;
      if (!m || m.fi === me) return;
      if (!m.iloved) { m.iloved = true; store.put(m); render(m); }
      send({ t: 'react', ref: String(m.id).startsWith('seed') ? '' : m.id, k: kindName(m) }).then(() => toast(`Heart on its way to ${names[other]}`)).catch(() => toast("Couldn't send – check the Wi-Fi"));
    }
    else if (a === 'drawon') {
      const m = d.viewing;
      if (!m || !m.img) return;
      const im = new Image(); im.onload = () => { d.bg = im; d.strokes = []; show('draw'); d.bg = im; fit(); }; im.src = m.img;
    }
    else if (a === 'pin') {
      const m = d.viewing; if (!m) return;
      if (ls.get('pin') === m.id) ls.del('pin'); else ls.set('pin', m.id);
      render(m);
    }
    else if (a === 'eraser') { setTool(d.tool === 'eraser' ? 'pen' : 'eraser'); $('.stp', host).hidden = true; }
    else if (a === 'stickers') { const p = $('.stp', host); p.hidden = !p.hidden; $('.pop', host).hidden = true; }
    else if (a === 'stk') { d.sticker = b.dataset.n; setTool('sticker'); $('.stp', host).hidden = true; $$('.stb', host).forEach(x => x.classList.toggle('sel', x === b)); }
    else if (a === 'hint-ok') { $('.hint', host).hidden = true; ls.set('hint', 1); }
    else if (a === 'close') show('home');
    else if (a === 'think') doSend({ t: 'think' });
    else if (a === 'open') {
      const m = d.pending.shift();
      if (!m) return show('home');
      m.unread = false; addHist(m); render(m); show('view');
      sendAck(m, 'seen'); updCount();
    }
    else if (a === 'slides') show('show');
    else if (a === 'exitshow') show('home');
    else if (a === 'gal' && d.hist.length) { if (swiped) { swiped = false; return; } render(cardMsg()); show('view'); }
    else if (a === 'color') { d.color = COLORS[+b.dataset.k]; $$('.dot', host).forEach(x => x.classList.toggle('sel', x === b)); $('.pop', host).hidden = true; setTool('pen'); }
    else if (a === 'wheel') { const p = $('.pop', host); p.hidden = !p.hidden; $('.stp', host).hidden = true; setTool('pen'); if (!p.hidden) { drawWheel(); applyHsv(); } }
    else if (a === 'wheel-done') $('.pop', host).hidden = true;
    else if (a === 'size') { d.size = SIZES[+b.dataset.k]; $$('.szb', host).forEach(x => x.classList.toggle('sel', x === b)); }
    else if (a === 'undo') { d.strokes.pop(); redraw(); }
    else if (a === 'clear') { d.strokes = []; redraw(); }
    else if (a === 'send-draw') {
      if (!d.strokes.length) { toast('Draw something lovely first'); return; }
      const img = exportDrawing();
      doSend({ t: 'draw', img }, () => { d.strokes = []; redraw(); });
    }
    else if (a === 'send-photo') {
      if (!d.photo) { toast('Pick a photo first'); return; }
      doSend({ t: 'photo', img: d.photo, txt: $('.cap', host).value.trim() }, resetPhoto);
    }
    else if (a === 'send-text') {
      const ta = $('textarea', host), txt = ta.value.trim();
      if (!txt) { toast('Write a few words first'); return; }
      doSend({ t: 'text', txt }, () => { ta.value = ''; $('.cnt', host).textContent = '0/160'; });
    }
    else if (a === 'cat') {
      const now = Date.now();
      catTaps = catTaps.filter(t => now - t < 1200).concat(now);
      if (catTaps.length >= 3) { catTaps = []; openSettings(); }
    }
  });
  d.cv.addEventListener('pointerdown', e => {
    e.preventDefault();
    $('.stp', host).hidden = true;
    if (d.tool === 'sticker') {
      const [x, y] = pt(e);
      d.strokes.push({ k: 'st', a: d.sticker, x, y, w: STICKER_W[SIZES.indexOf(d.size)] || 0.14 });
      redraw(); return;
    }
    try { d.cv.setPointerCapture(e.pointerId); } catch (_) {}
    d.cur = { c: d.color, s: d.size, p: [pt(e)], er: d.tool === 'eraser' };
    d.strokes.push(d.cur); redraw();
  });
  d.cv.addEventListener('pointermove', e => { if (!d.cur) return; d.cur.p.push(pt(e)); redraw(); });
  const end = () => { d.cur = null; };
  d.cv.addEventListener('pointerup', end);
  d.cv.addEventListener('pointercancel', end);
  $('input[type=file]', host).addEventListener('change', e => loadPhoto(e.target.files[0]));
  const ta = $('textarea', host);
  ta.addEventListener('input', () => { $('.cnt', host).textContent = `${ta.value.length}/160`; });
  const wh = $('.wh', host);
  let picking = false;
  wh.addEventListener('pointerdown', e => { picking = true; try { wh.setPointerCapture(e.pointerId); } catch (_) {} pickHsv(e); });
  wh.addEventListener('pointermove', e => { if (picking) pickHsv(e); });
  wh.addEventListener('pointerup', () => { picking = false; });
  wh.addEventListener('pointercancel', () => { picking = false; });
  $('.br', host).addEventListener('input', e => { d.hsv.v = e.target.value / 100; drawWheel(); applyHsv(); });
  const ro = new ResizeObserver(() => { if (d.view === 'draw') fit(); });
  ro.observe(d.cv.parentElement);
  host.addEventListener('pointerdown', () => { if (d.view === 'home') poke(); });
  // Polaroid: wischen blättert durchs Album
  const card = $('.card', host);
  let sx = null;
  card.addEventListener('pointerdown', e => { sx = e.clientX; });
  addEventListener('pointercancel', () => { sx = null; });
  addEventListener('pointerup', e => {
    if (sx === null || d.hist.length < 2) { sx = null; return; }
    const dx = e.clientX - sx; sx = null;
    if (Math.abs(dx) < 40) return;
    swiped = true; setTimeout(() => { swiped = false; }, 400);
    const cur = d.hist.indexOf(cardMsg());
    d.si = (Math.max(0, cur) + (dx < 0 ? 1 : -1) + d.hist.length) % d.hist.length;
    d.manualUntil = Date.now() + 30000;
    paintSlide();
  });
  setInterval(() => {
    if (mode !== 'awake' || (d.view !== 'home' && d.view !== 'show')) return;
    d.tick = (d.tick || 0) + 1;
    if (d.view === 'show') { if (d.tick % 2 || slideList().length < 2) return; d.ssi = ((d.ssi || 0) + 1) % slideList().length; paintSlide(); return; }   // Slideshow: alle 12 s ein neues Bild
    if (d.hist.length < 2) return;
    if (d.view === 'home' && (Date.now() < d.manualUntil || ls.get('pin'))) return;
    d.si = (d.si + 1) % d.hist.length; paintSlide();
  }, 6000);
}

/* ---------- Ruhe & Nacht ---------- */
let mode = 'awake', lastTouch = Date.now(), swallow = false;
const nightCfg = () => ls.get('night') || { from: '22:00', to: '07:00' };
function isNight() {
  const { from, to } = nightCfg();
  const mins = x => { const [h, mi] = String(x).split(':').map(Number); return (h || 0) * 60 + (mi || 0); };
  const n = new Date(), t = n.getHours() * 60 + n.getMinutes(), a = mins(from), b = mins(to);
  if (a === b) return false;
  return a < b ? (t >= a && t < b) : (t >= a || t < b);
}
let forced = null;
function evalMode() {
  if (forced) return;
  if (!d.host || document.documentElement.classList.contains('phone')) return setMode('awake');
  const idle = Date.now() - lastTouch;
  let m = 'awake';
  if (isNight() && idle > NIGHT_WAKE_MS) m = 'night';
  else if (!d.pending.length && idle > REST_MS && !['draw', 'photo', 'text'].includes(d.view)) m = 'rest';
  setMode(m);
  // Updates: einmal pro Nacht zwischen 4 und 5 Uhr neu laden, wenn niemand hinschaut (holt neue Versionen von GitHub)
  const hr = new Date().getHours(), booted = window.__boot || (window.__boot = Date.now());
  if (!DEMO && m === 'night' && hr === 4 && !document.documentElement.classList.contains('catshow') && Date.now() - booted > 3 * 3600e3) location.reload();
}
function setMode(m) {
  if (m === mode) { if (m === 'night') updNight(); return; }
  mode = m;
  const h = document.documentElement;
  h.classList.toggle('rest', m === 'rest');
  h.classList.toggle('night', m === 'night');
  if (m === 'rest') paintRest();
  if (m === 'night') updNight(); else hideCat();
  if (m === 'awake' && d.host) show(['draw', 'photo', 'text', 'view'].includes(d.view) ? d.view : 'home');
}
function paintRest() {
  const box = $('.restv', d.host);
  box.textContent = '';
  const pin = ls.get('pin'), m = (pin && d.hist.find(x => x.id === pin)) || d.hist[0];
  if (m) { box.innerHTML = '<div class="inkst"></div>'; const st = box.firstChild; inkSlideGray(m, st).then(el => inkPut(st, el, false)).catch(() => {}); }
  else box.innerHTML = `<span class="kh hc"><img src="${A.rays}" alt=""><img src="${A.heart}" alt=""></span>`;
}
/* Nachts: Bildschirm schwarz; die Katze leuchtet 10 Minuten, wenn eine Nachricht kommt oder man den Bildschirm berührt */
const CAT_MS = (DEMO && +hashParams.get('catms')) || 10 * 60e3;
let catT = 0;
function showCat() { document.documentElement.classList.add('catshow'); clearTimeout(catT); catT = setTimeout(hideCat, CAT_MS); }
function hideCat() { clearTimeout(catT); document.documentElement.classList.remove('catshow'); }
function updNight() { document.documentElement.classList.toggle('unread', d.pending.length > 0); updCount(); }
function initRest() {
  document.addEventListener('pointerdown', e => {
    lastTouch = Date.now();
    if (mode !== 'awake') {
      e.preventDefault(); e.stopPropagation(); swallow = true;
      if (mode === 'night' && !document.documentElement.classList.contains('catshow')) { showCat(); return; }   // erste Berührung: Katze
      forced = null; setMode('awake');
    }
  }, true);
  document.addEventListener('click', e => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true);
  setInterval(evalMode, 15000);
}

/* ---------- Einstellungen ---------- */
let qrLink = '';
function openSettings() {
  sheet('settings');
  $('#who').textContent = `This device belongs to ${names[me]}. Lovebox of ${names.a} & ${names.b}.`;
  let dg = $('#diag'); if (!dg) { dg = document.createElement('p'); dg.id = 'diag'; dg.style.cssText = 'font-size:.8em;opacity:.75;word-break:break-word;margin:.4em 0'; $('#who').after(dg); }
  dg.textContent = `v${APP_V} · Status: ${connInfo}${lastErr ? ' · Last error: ' + lastErr.slice(0, 160) : ''} · Project: ${cfg.f.p} · Box: ${cfg.b.slice(0, 4)}… · Steps: ${trail.join(' / ') || 'none'}`;
  $('#qrA').textContent = `Set up a device for ${names.a}`;
  $('#qrB').textContent = `Set up a device for ${names.b}`;
  $('#qrBox').classList.add('hidden');
  const nc = nightCfg(); $('#nf').value = nc.from; $('#nu').value = nc.to;
  $('#forget').textContent = 'Remove Lovebox from this device';
  $('#forget').dataset.armed = '';
  const cbx = $('#clearh'); if (cbx) { cbx.dataset.armed = ''; cbx.textContent = 'Clear history on this device'; }
  $('#ferr').textContent = '';
}
function showQr(m) {
  qrLink = setupLink(cfg, m) + (DEMO ? '&demo=' + (m === 'a' ? 'a2' : 'b') : '');
  if (DEMO) window.__qr = qrLink;
  const q = qrcode(0, 'L'); q.addData(qrLink); q.make();
  $('#qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $('#qrNote').textContent = `For ${names[m]}'s tablet or iPhone. On the tablet: open the Lovebox page and tap "Scan setup code". On the iPhone: point the Camera app at this code.`;
  $('#qrBox').classList.remove('hidden');
}

/* ---------- Start ---------- */
function setPhone() { const f = DEMO && hashParams.get('dev'); document.documentElement.classList.toggle('phone', f ? f === 'phone' : Math.min(innerWidth, innerHeight) < 560); }
let wake = null;
async function keepAwake() {
  if (document.documentElement.classList.contains('phone')) return;
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); } } catch (_) {}
}

async function start(c) {
  if (started) return location.reload();
  started = true;
  cfg = c;
  me = cfg.m; other = me === 'a' ? 'b' : 'a';
  names = { a: cfg.n[0], b: cfg.n[1] };
  $('#boot').textContent = 'Lovebox …';
  $('#boot').classList.remove('hidden');
  try {
    mk = await importKey(cfg.k);
    A = await loadAssets(cfg.ak);
    loadAlbum(cfg.ak);
  } catch (e) {
    $('#boot').textContent = "Lovebox couldn't load – check the Wi-Fi. Retrying …";
    setTimeout(() => location.reload(), 8000);
    return;
  }
  build();
  seen = new Set(ls.get('seen') || []);
  cids = new Set(ls.get('cids') || []);
  if (DEMO) for (const k of [1, 2, 4, 5, 7]) await store.del('seed-' + k);   // alte Platzhalter-Fotos entfernen
  if (DEMO && hashParams.get('seed') && ls.get('seeded') !== 2) { await seedDemo(); ls.set('seeded', 2); }
  const all = await store.all();
  all.sort((a, b) => b.at - a.at);
  const pinId = ls.get('pin');
  for (const old of all.slice(250)) if (old.id !== pinId && !old.out) store.del(old.id);
  d.hist = all.filter(m => !m.unread).slice(0, 80);
  for (const m of d.hist) if (m.out && m.st === 'sending') m.st = 'queued';
  d.pending = all.filter(m => m.unread).sort((a, b) => a.at - b.at);
  sheet('');
  $('#boot').classList.add('hidden');
  show('home');
  initRest();
  try { transport = DEMO ? connectDemo(onDoc) : await connectFirestore(onDoc); }
  catch (e) { lastErr = 'Start: ' + (e.message || e); connInfo = 'Not connected'; toast("Couldn't connect – check the Wi-Fi"); }
  retryOut();
  setInterval(retryOut, 20000);
  addEventListener('online', retryOut);
  keepAwake();
  if (DEMO) addEventListener('keydown', e => { if (e.key === 'Escape' && parent !== window) parent.postMessage({ lb: 'esc' }, '*'); });
  if (DEMO) addEventListener('message', async e => {
    const c = e.data || {};
    if (c.lb === 'mode') { forced = c.m === 'awake' ? null : c.m; lastTouch = Date.now(); if (forced) { mode = ''; setMode(forced); if (forced === 'night') showCat(); } else setMode('awake'); }
    if (c.lb === 'offline') { demoOffline = !!c.v; if (!demoOffline) { const q = demoQueue; demoQueue = []; q.forEach(f => f()); } }
    if (c.lb === 'reset') { ls.del('cfg'); ls.del('seen'); ls.del('cids'); ls.del('seeded'); ls.del('pin'); ls.del('hint'); await store.wipe(); location.reload(); }
  });
}

async function boot() {
  setPhone();
  addEventListener('resize', setPhone);
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('click', () => {
    if (DEMO || document.documentElement.classList.contains('phone') || document.fullscreenElement || !cfg) return;
    const el = document.documentElement;
    try { const p = el.requestFullscreen && el.requestFullscreen(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
  });
  await store.open();

  $$('[data-go]').forEach(b => b.addEventListener('click', () => {
    const g = b.dataset.go;
    if (g === 'scan') startScan();
    else if (g === 'back') { stopScan(); sheet('welcome'); }
    else if (g === 'close') sheet('');
  }));
  $('#qrA').addEventListener('click', () => showQr('a'));
  $('#qrB').addEventListener('click', () => showQr('b'));
  $('#qrCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(qrLink); $('#qrCopy').textContent = 'Copied – keep it private'; } catch (_) { $('#qrCopy').textContent = 'Copying not possible here'; }
  });
  $('#reload').addEventListener('click', () => location.reload());
  {   // Verlauf auf diesem Gerät leeren; schon gesehene Nachrichten kommen nicht zurück
    const cb = document.createElement('button'); cb.className = 'btn alt'; cb.id = 'clearh'; cb.textContent = 'Clear history on this device';
    $('#reload').after(cb);
    cb.addEventListener('click', async () => {
      if (!cb.dataset.armed) { cb.dataset.armed = '1'; cb.textContent = 'Tap again to delete all messages here'; return; }
      ls.del('pin'); await store.wipe(); location.reload();
    });
  }
  const saveNight = () => { if ($('#nf').value && $('#nu').value) { ls.set('night', { from: $('#nf').value, to: $('#nu').value }); evalMode(); } };
  $('#nf').addEventListener('change', saveNight);
  $('#nu').addEventListener('change', saveNight);
  $('#forget').addEventListener('click', async () => {
    const b = $('#forget');
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Tap again to remove – this deletes the history on this device'; return; }
    ls.del('cfg'); ls.del('seen'); await store.wipe();
    location.replace(location.pathname + (DEMO ? '#demo=' + DEMO : ''));
    location.reload();
  });

  // 1. Einrichtungslink (#lb=…) – z. B. vom iPhone-Kamera-Scan
  const setup = hashParams.get('lb');
  if (setup) {
    try { await applySetup(setup); } catch (_) { $('#boot').classList.add('hidden'); sheet('welcome'); $('#welcome p').textContent = "This setup link didn't work. Please scan the code again."; return; }
  }
  if (DEMO && hashParams.get('auto') && !ls.get('cfg') && hashParams.get('ak')) {
    ls.set('cfg', { f: { a: 'demo', p: 'demo', i: 'demo' }, b: 'demo-preview-box-0001', k: DEMO_K, ak: hashParams.get('ak'),
      n: [hashParams.get('na') || 'Max', hashParams.get('nb') || 'Lena'], m: DEMO[0] === 'b' ? 'b' : 'a', at: Date.now() - 1 });
  }
  const saved = ls.get('cfg');
  if (saved) return start(saved);

  $('#boot').classList.add('hidden');
  // 2. Startlink zum Anlegen (#ak=…)
  const ak = hashParams.get('ak');
  if (ak) {
    sheet('create');
    $('#doCreate').addEventListener('click', async () => {
      const err = $('#cerr'); err.textContent = '';
      const f = DEMO ? { a: 'demo', p: 'demo', i: 'demo' } : parseFirebaseConfig($('#cfg').value);
      const na = $('#na').value.trim(), nb = $('#nb').value.trim();
      if (!f.a || !f.p) { err.textContent = 'Please paste the complete firebaseConfig (it needs apiKey and projectId).'; return; }
      if (!na || !nb) { err.textContent = 'Please enter both names.'; return; }
      try { await loadAssetsCheck(ak); } catch (_) { err.textContent = "The start link's design key doesn't fit. Please use the exact link you got."; return; }
      const c = { f, b: toB64u(rnd(16)), k: toB64u(rnd(32)), ak, n: [na, nb], m: 'a', at: Date.now() };
      ls.set('cfg', c);
      history.replaceState(null, '', location.pathname + (DEMO ? '#demo=' + DEMO : ''));
      await start(c);
      openSettings();
    });
    return;
  }
  sheet('welcome');
}
async function seedDemo() {
  const h = n => Date.now() - n * 3600e3;
  const S = [
    { id: 'seed-3', t: 'text', txt: 'Thank you for the lovely evening yesterday!', fi: 'b', at: h(20) },
  ];
  for (const m of S) { m.unread = false; if (m.fi === me) { m.st = 'seen'; m.doc = m.id; } await store.put(m); }
  if (me === 'b') {
    await store.put({ id: 'seed-6', t: 'text', txt: "Good morning, beautiful!\nCan't wait for tonight.", fi: 'a', at: Date.now() - 600e3, unread: true });
    await store.put({ id: 'seed-8', t: 'text', txt: 'Sleep well, my love ♥', fi: 'a', at: Date.now() - 300e3, unread: true });
  }
}
async function loadAssetsCheck(ak) {
  const key = await importKey(ak);
  const b = new Uint8Array(await (await fetch('assets/catface.bin')).arrayBuffer());
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12));
}

boot();
