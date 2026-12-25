// m-taxi — mijoz ilovasi (Telegram Mini App), Yandex Go uslubida
const TG = window.Telegram && window.Telegram.WebApp;
const INIT = (TG && TG.initData) || '';
const MUDIN = { lat: 38.9877, lng: 65.69157 };
const S = {
  client: null, routes: [], places: [], points: [], support: {}, bot: null,
  view: 'loading', // register | main | dest | destmap | order | rate | profile | history
  regStep: 1, reg: {},
  pickup: null, pickupName: '', editPickup: true,
  dest: null, destName: '', routeId: null, pax: 1, comment: '',
  order: null, rate: null, cars: [], queues: {}, skipRate: new Set(),
  kind: 'me', other: { name: '', phone: '' }, when: null, promo: null,
  waiting: { free_min: 3, per_min: 0 }, scheduled: [], last: null, reasons: [], chatSeen: 0, chat: null,
  map: null, mk: { points: [], cars: [] }, line: null, routeInfo: null, routeKey: '', tick: 0, moving: false
};

// ====================== Yordamchilar ======================
async function api(path, method = 'GET', body) {
  const r = await fetch('/api/app/' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Tg-Init': INIT },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Xatolik yuz berdi'); e.status = r.status; throw e; }
  return d;
}
const haptic = (t = 'light') => { try { t === 'ok' ? TG.HapticFeedback.notificationOccurred('success') : t === 'err' ? TG.HapticFeedback.notificationOccurred('error') : TG.HapticFeedback.impactOccurred(t); } catch {} };
const km = (a, b) => YM.km(a, b);
const roadKm = (a, b) => km(a, b) * 1.25;
const placeById = (id) => S.places.find((p) => p.id === id);
const routeById = (id) => S.routes.find((r) => r.id === id);
const homePt = () => (S.client && S.client.home_lat != null ? { lat: S.client.home_lat, lng: S.client.home_lng } : null);
const inRegion = (p) => p && p.lat >= 37.9 && p.lat <= 39.75 && p.lng >= 64.8 && p.lng <= 67.65;
const ROUTE_ICON = (r) => (r.from_place === r.to_place ? '🏘' : r.to_place === 'qarshi' || r.from_place === 'qarshi' ? '🏙' : '🛣');
const KIND_EMOJI = { bekat: '🚏', manzil: '📍', bozor: '🛒', shifoxona: '🏥', maktab: '🏫', boshqa: '⭐' };

function placeOf(pt) {
  let best = null, bd = Infinity;
  for (const p of S.places) { const d = km(p, pt); if (d < bd) { bd = d; best = p; } }
  return best;
}
function pointPlace(p) { return p.place_id || placeOf(p)?.id; }
function labelFor(pt) {
  if (!pt) return '';
  const h = homePt();
  if (h && km(h, pt) < 0.08) return 'Uyim';
  let best = null, bd = Infinity;
  for (const p of S.points) { const d = km(p, pt); if (d < bd) { bd = d; best = p; } }
  if (best && bd < 0.15) return best.name;
  const pl = placeOf(pt);
  return pl ? `${pl.name}, xaritadagi nuqta` : 'Xaritadagi nuqta';
}
// Narx (serverdagi formula bilan bir xil): boshlang'ich + km × masofa, eng kam narxdan kam emas
function estimate(r, pickup, dest) {
  const intra = r.from_place === r.to_place;
  const to = placeById(r.to_place);
  let d = 0;
  if (intra) d = dest ? roadKm(pickup, dest) : 0;
  else d = roadKm(pickup, dest || to);
  const price = Math.max(r.min_price, Math.round((r.base_price + r.per_km * d) / 1000) * 1000);
  return { km: Math.round(d * 10) / 10, price, from: intra && !dest };
}
// Promokod chegirmasi (serverdagi formula bilan bir xil)
function discountFor(price) {
  const p = S.promo;
  if (!p) return 0;
  const d = p.percent ? Math.round((price * p.percent) / 100 / 500) * 500 : p.amount;
  return Math.max(0, Math.min(d, price));
}
const savedPlaces = () => (Array.isArray(S.client?.places) ? S.client.places : []);
const pad2 = (n) => String(n).padStart(2, '0');
// Kutish taymeri: haydovchi yetib kelgandan beri o'tgan vaqt va kutish to'lovi
function waitInfo(arrivedAt) {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(arrivedAt)) / 1000));
  const w = S.waiting || {};
  const freeSec = (w.free_min || 0) * 60;
  const paidMin = sec > freeSec && w.per_min ? Math.ceil((sec - freeSec) / 60) : 0;
  const t = `${pad2(Math.floor(sec / 60))}:${pad2(sec % 60)}`;
  if (!w.per_min) return { t, text: `Kutish: ${t}` };
  if (!paidMin) { const left = freeSec - sec; return { t, text: `Bepul kutish: yana ${pad2(Math.floor(left / 60))}:${pad2(left % 60)}` }; }
  return { t, paid: true, text: `Pullik kutish: +${num(paidMin * w.per_min)} so'm (${t})` };
}
function whenLabel(iso) {
  if (!iso) return 'Hozir';
  const d = new Date(iso), today = new Date();
  const tm = new Date(today); tm.setDate(today.getDate() + 1);
  const day = d.toDateString() === today.toDateString() ? 'Bugun' : d.toDateString() === tm.toDateString() ? 'Ertaga' : `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}`;
  return `${day} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function detectRoute(pickup, dest) {
  const f = placeOf(pickup), t = dest ? placeOf(dest) : f;
  return S.routes.find((r) => r.from_place === f?.id && r.to_place === t?.id) || null;
}

// Joylashuvni aniqlash: Telegram LocationManager, bo'lmasa brauzer GPS.
// Muhim: LocationManager.init() ikkinchi marta chaqirilsa callback'ni chaqirmaydi —
// shuning uchun isInited tekshiriladi va har bir so'rovga vaqt chegarasi qo'yiladi.
let lastFix = null; // { lat, lng, at }
const freshFix = (ms) => (lastFix && Date.now() - lastFix.at < ms ? { lat: lastFix.lat, lng: lastFix.lng } : null);
function locate() {
  return new Promise((resolve, reject) => {
    let done = false, browserTried = false;
    const timers = [];
    const finish = (fn, v) => { if (done) return; done = true; timers.forEach(clearTimeout); fn(v); };
    const ok = (lat, lng) => { lastFix = { lat, lng, at: Date.now() }; finish(resolve, { lat, lng }); };
    const fail = (msg, code) => { const old = freshFix(5 * 60e3); if (old) return finish(resolve, old); const e = new Error(msg); e.code = code; finish(reject, e); };
    const viaBrowser = () => {
      if (done || browserTried) return;
      browserTried = true;
      if (!navigator.geolocation) return fail('Joylashuvni aniqlab bo\'lmadi. Xaritani surib belgilang');
      navigator.geolocation.getCurrentPosition(
        (p) => ok(p.coords.latitude, p.coords.longitude),
        (e) => fail(e && e.code === 1 ? 'Joylashuvga ruxsat berilmadi' : 'Joylashuv aniqlanmadi. Qayta urinib ko\'ring', e && e.code === 1 ? 'denied' : ''),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
      );
    };
    timers.push(setTimeout(() => fail('Joylashuv aniqlanmadi. GPS yoqilganini tekshiring'), 20000));
    const LM = TG && TG.LocationManager;
    if (INIT && LM && TG.isVersionAtLeast && TG.isVersionAtLeast('8.0')) {
      const get = () => {
        if (done) return;
        if (!LM.isLocationAvailable) return viaBrowser();
        try {
          LM.getLocation((d) => {
            if (d && d.latitude) return ok(d.latitude, d.longitude);
            if (LM.isAccessRequested && !LM.isAccessGranted) return fail('Telegram\'ga joylashuv ruxsati berilmagan', 'denied');
            viaBrowser();
          });
        } catch { viaBrowser(); }
      };
      try { LM.isInited ? get() : LM.init(get); } catch { viaBrowser(); }
      timers.push(setTimeout(viaBrowser, 8000)); // Telegram javob bermasa — brauzer GPS
      return;
    }
    viaBrowser();
  });
}
// Ilova ochilganda ruxsat allaqachon berilgan bo'lsa — ko'k nuqtani jim ko'rsatish
function silentLocate() {
  const LM = TG && TG.LocationManager;
  if (!(INIT && LM && TG.isVersionAtLeast && TG.isVersionAtLeast('8.0'))) return;
  const go = () => { if (LM.isLocationAvailable && LM.isAccessGranted) locate().then(showMe).catch(() => {}); };
  try { LM.isInited ? go() : LM.init(go); } catch {}
}
function showMe(p) {
  if (!S.map || !p) return;
  S.mk.me ? S.mk.me.set(p) : (S.mk.me = S.map.marker(p, { html: YM.MK.me(), z: 10 }));
}

// ====================== Ishga tushirish ======================
async function init() {
  watchTheme();
  if (!INIT) return outside();
  try {
    TG.ready(); TG.expand();
    TG.disableVerticalSwipes && TG.disableVerticalSwipes();
    TG.BackButton.onClick(() => back());
  } catch {}
  let b;
  try { b = await api('boot'); } catch (e) { return fatal(e.message); }
  Object.assign(S, { client: b.client, routes: b.routes, places: b.places, points: b.points, support: b.support || {}, bot: b.bot, cars: b.cars || [], order: b.order, rate: b.rate,
    waiting: b.waiting || S.waiting, scheduled: b.scheduled || [], last: b.last || null, reasons: b.reasons || [], usage: b.usage || {}, queues: b.queues || {} });
  if (S.order?.messages) S.chatSeen = Math.max(0, ...S.order.messages.map((m) => m.id));
  $('#app').innerHTML = `
    <div id="map"></div>
    <div class="topbar">
      <button class="fab" id="meBtn" aria-label="Profil">${icon('user')}</button>
      <div class="brand-pill"><span class="logo-mark"><span>m</span></span>m<b>·</b>taxi</div>
      <button class="fab" id="histBtn" aria-label="Buyurtmalar">${icon('history')}</button>
    </div>
    <div class="sheet" id="sheet"></div>`;
  new ResizeObserver(setSheetH).observe($('#sheet'));
  initSheetDrag();
  $('#meBtn').onclick = () => S.client.registered && show('profile');
  $('#histBtn').onclick = () => S.client.registered && show('history');

  const start = homePt() || MUDIN;
  S.pickup = start; S.pickupName = labelFor(start);
  const startPlace = placeOf(start)?.id;
  S.routeId = (visibleRoutes(startPlace).find((r) => r.from_place === startPlace) || visibleRoutes(startPlace)[0] || S.routes[0] || {}).id;
  // Xarita kutilmaydi: panel darhol chiqadi, xarita yuklangach belgilar chiziladi
  mountMap(start).then(() => {
    drawStatic(); drawCars?.();
    updatePin();
    silentLocate();
    if (S.view === 'order') renderOrderMap(true);
    else if (S.view === 'main') drawRoutePreview();
  }).catch((e) => console.error('map', e));

  if (!S.client.registered) {
    S.reg = { full_name: S.client.full_name || [b.tg.first_name, b.tg.last_name].filter(Boolean).join(' '), phone: S.client.phone || '', home_note: S.client.home_note || '' };
    show('register');
  } else if (S.order) show('order');
  else if (S.rate) show('rate');
  else show('main');
  setInterval(loop, 4000);
  setInterval(tickWait, 1000);
  document.addEventListener('visibilitychange', () => !document.hidden && loop(true));
}

function outside() {
  $('#app').innerHTML = `<div class="full-msg"><div>${logoHTML('Mijoz ilovasi')}
    <h1>Ilovani Telegram orqali oching</h1>
    <p>m-taxi mijoz ilovasi Telegram botimiz ichida ishlaydi.</p>
    <a class="btn primary lg" id="botLink" href="#">Botni ochish</a></div></div>`;
  getConfig().then((c) => { if (c.bot) $('#botLink').href = 'https://t.me/' + c.bot; else $('#botLink').remove(); });
}
function fatal(msg) {
  $('#app').innerHTML = `<div class="full-msg"><div>${logoHTML()}<h1>Xatolik</h1><p>${esc(msg)}</p>
    <button class="btn primary lg" onclick="location.reload()">Qayta urinish</button></div></div>`;
}

// ====================== Xarita ======================
async function mountMap(center) {
  const host = $('#map');
  S.map = await YM.create(host, {
    center, zoom: 15, controls: ['3d', 'locate'],
    onLocate: () => useMyLocation()
  });
  const pin = document.createElement('div');
  pin.className = 'center-pin';
  pin.id = 'pin';
  pin.innerHTML = '<div class="bubble" id="pinText"></div><div class="head"><i></i></div><div class="stick"></div><div class="shadow"></div>';
  host.appendChild(pin);
  if (!S.map) { pin.style.display = 'none'; return; }
  S.map.on('movestart', () => { if (pinMode()) { S.moving = true; pin.classList.add('lift'); setPinText('…'); } });
  S.map.on('moveend', (c) => {
    S.moving = false; pin.classList.remove('lift');
    const mode = pinMode();
    if (!mode) return;
    onPinMoved(mode, c || S.map.center());
  });
}
function pinMode() {
  if (S.view === 'register' && S.regStep === 2) return 'home';
  if (S.view === 'destmap') return 'dest';
  if (S.view === 'main' && S.editPickup) return 'pickup';
  return null;
}
function setPinText(t, sub) { const el = $('#pinText'); if (el) el.innerHTML = esc(t) + (sub ? `<small>${esc(sub)}</small>` : ''); }
function updatePin() {
  const pin = $('#pin');
  if (!pin) return;
  const mode = S.map ? pinMode() : null;
  pin.style.display = mode ? '' : 'none';
  pin.className = 'center-pin ' + (mode === 'dest' ? 'dest' : mode === 'home' ? 'home' : '');
  if (mode === 'home') { pin.querySelector('.head').innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/></svg>`; setPinText('Uyim shu yerda'); }
  else pin.querySelector('.head').innerHTML = '<i></i>';
  if (mode === 'pickup') { setPinText(S.pickupName || 'Shu yerdan', 'Chiqish joyi'); updateEta(); }
  if (mode === 'dest') setPinText(S.destDraftName || 'Shu yerga', 'Manzil');
}
function onPinMoved(mode, c) {
  if (mode === 'pickup') {
    S.pickup = c; S.pickupName = labelFor(c);
    autoRoute();
    renderSheet(); updatePin(); drawRoutePreview();
  } else if (mode === 'dest') {
    S.destDraft = c; S.destDraftName = labelFor(c);
    updatePin(); renderSheet();
  } else if (mode === 'home') {
    S.reg.home = c; updatePin();
  }
}
// Chiqish joyi qaysi aholi punktida bo'lsa, shu yerdan chiqadigan yo'nalish tanlanadi
function autoRoute() {
  const r = routeById(S.routeId);
  const from = placeOf(S.pickup)?.id;
  if (r && r.from_place === from) return;
  const keepTo = r ? S.routes.find((x) => x.from_place === from && x.to_place === r.to_place) : null;
  const next = keepTo || S.routes.find((x) => x.from_place === from);
  if (next) {
    S.routeId = next.id;
    if (S.dest && placeOf(S.dest)?.id !== next.to_place) { S.dest = null; S.destName = ''; }
  }
}

function drawStatic() {
  if (!S.map) return;
  S.mk.points.forEach((m) => m.remove());
  S.mk.points = S.points.map((p) => S.map.marker(p, {
    html: YM.MK.point(p.kind, p.name), z: 20, title: p.note || p.name,
    onClick: () => { if (S.view === 'main') pointMenu(p); }
  }));
  S.mk.home?.remove();
  const h = homePt();
  S.mk.home = h ? S.map.marker(h, { html: YM.MK.home('Uyim', true), z: 30 }) : null;
}
// Eng yaqin bo'sh mashina necha daqiqada yetib keladi (taxminiy: yo'l ≈ to'g'ri chiziq × 1.3, 30 km/soat)
function nearestEta(pt) {
  if (!pt || !S.cars || !S.cars.length) return null;
  let best = Infinity;
  for (const c of S.cars) { const d = km(c, pt); if (d < best) best = d; }
  return Math.max(1, Math.round((best * 1.3 / 30) * 60));
}
function etaText(n) { return n == null ? '' : n <= 1 ? '1 daqiqada' : `${n} daqiqada`; }
function updateEta() {
  const n = S.view === 'main' ? nearestEta(S.pickup) : null;
  const pin = $('#pin');
  if (pin && pinMode() === 'pickup') {
    const head = pin.querySelector('.head');
    head.classList.toggle('eta', n != null);
    head.innerHTML = n != null ? `<b>${n > 99 ? '99+' : n}</b><small>daq</small>` : '<i></i>';
  }
  const el = $('#etaTxt');
  if (el) { el.textContent = n != null ? '🚕 ' + etaText(n) : ''; el.hidden = n == null; }
}
function drawCars() {
  if (!S.map) return updateEta();
  S.mk.cars.forEach((m) => m.remove());
  S.mk.cars = S.view === 'order' ? [] : S.cars.map((c, i) => S.map.marker(c, { html: YM.MK.car(false, (i * 67) % 360), z: 15 }));
  updateEta();
}
function pointMenu(p) {
  haptic();
  const m = modal({
    title: `${esc(POINT_KINDS[p.kind] || 'Joy')}: ${esc(p.name)}`,
    body: `${p.note ? `<p class="muted" style="margin:0 0 12px">${esc(p.note)}</p>` : ''}
      <button class="cta" data-pm="to" style="margin-top:0;justify-content:center">🏁 Shu yerga borish</button>
      <button class="cta dark" data-pm="from" style="justify-content:center">🚩 Shu yerdan chiqish</button>`
  });
  $('[data-pm="to"]', m).onclick = () => { m.close(); chooseDest(p, p.name); };
  $('[data-pm="from"]', m).onclick = () => {
    m.close();
    const pt = { lat: Number(p.lat), lng: Number(p.lng) };
    S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null;
    S.pickup = pt; S.pickupName = p.name; autoRoute(); renderSheet();
    S.map?.setView(pt, 17); updatePin(); drawRoutePreview();
  };
}
function clearTrip() {
  ['pickup', 'dest', 'driver', 'search'].forEach((k) => { S.mk[k]?.remove(); S.mk[k] = null; });
  S.line?.remove(); S.line = null; S.routeKey = ''; S.routeInfo = null; S.routeFrom = null;
  if (S.mk.home) S.mk.home.el.style.display = '';
}

// ---------- Mashinani silliq harakatlantirish ----------
function bearing(a, b) {
  const r = Math.PI / 180, dl = (b.lng - a.lng) * r;
  const y = Math.sin(dl) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
// Ikki nuqta orasidagi yo'l: chizilgan marshrut bo'ylab (iloji bo'lsa), aks holda to'g'ri chiziq
function pathBetween(a, b) {
  const pts = S.routeInfo && S.routeInfo.real ? S.routeInfo.points : null;
  if (!pts || pts.length < 2) return [a, b];
  const near = (q) => { let bi = -1, bd = Infinity; pts.forEach((p, i) => { const d = km(p, q); if (d < bd) { bd = d; bi = i; } }); return bd < 0.06 ? bi : -1; };
  const i0 = near(a), i1 = near(b);
  if (i0 < 0 || i1 < 0) return [a, b];
  const mid = i0 <= i1 ? pts.slice(i0 + 1, i1 + 1) : pts.slice(i1 + 1, i0 + 1).reverse();
  return mid.length > 150 ? [a, b] : [a, ...mid, b];
}
function rotateCar(mk, deg) {
  const el = mk.el && mk.el.querySelector('.mk-car');
  if (el && Number.isFinite(deg)) el.style.setProperty('--rot', deg + 'deg');
}
function moveCar(mk, to) {
  const from = mk.cur || to;
  mk.cur = to;
  cancelAnimationFrame(mk.raf);
  const dist = km(from, to);
  if (dist < 0.003 || dist > 3) { mk.set(to); return; } // joyida turibdi yoki juda uzoq sakradi
  const path = pathBetween(from, to);
  const seg = []; let total = 0;
  for (let i = 1; i < path.length; i++) { const l = km(path[i - 1], path[i]); seg.push(l); total += l; }
  const dur = Math.min(3800, Math.max(800, total * 1000 * 60)); // so'rovlar orasidagi vaqtga mos
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    let need = total * k, i = 0;
    while (i < seg.length - 1 && need > seg[i]) { need -= seg[i]; i++; }
    const f = seg[i] ? Math.min(1, need / seg[i]) : 1;
    const a = path[i], b = path[i + 1];
    mk.set({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
    if (km(a, b) > 0.002) rotateCar(mk, bearing(a, b));
    if (k < 1) mk.raf = requestAnimationFrame(step);
  };
  mk.raf = requestAnimationFrame(step);
}

// Marshrut chizig'i (Yandex marshruti, topilmasa to'g'ri chiziq)
let routeSeq = 0;
async function drawRoute(a, b, key, color = '#15171c') {
  if (!S.map || !a || !b) return null;
  if (S.routeKey === key && S.line) return S.routeInfo;
  S.routeKey = key;
  const seq = ++routeSeq;
  const r = await S.map.route(a, b);
  if (seq !== routeSeq) return null;
  S.line?.remove();
  S.line = S.map.line(r.points, { color, width: 5, dash: r.real ? undefined : [8, 8] });
  S.routeInfo = r;
  return r;
}
function drawRoutePreview() {
  if (S.view !== 'main') return;
  if (!S.dest) { S.line?.remove(); S.line = null; S.routeKey = ''; S.routeInfo = null; S.mk.dest?.remove(); S.mk.dest = null; return; }
  S.mk.dest ? S.mk.dest.set(S.dest) : (S.mk.dest = S.map?.marker(S.dest, { html: YM.MK.dest(S.destName), anchor: 'bottom', z: 40 }));
  S.mk.dest?.html(YM.MK.dest(S.destName));
  if (!S.editPickup) { S.mk.pickup ? S.mk.pickup.set(S.pickup) : (S.mk.pickup = S.map?.marker(S.pickup, { html: YM.MK.pickup(S.pickupName), anchor: 'bottom', z: 41 })); }
  clearTimeout(drawRoutePreview.t);
  drawRoutePreview.t = setTimeout(async () => {
    const r = await drawRoute(S.pickup, S.dest, `p:${S.pickup.lat.toFixed(5)},${S.pickup.lng.toFixed(5)}>${S.dest.lat},${S.dest.lng}`);
    if (r && S.view === 'main') renderSheet();
  }, 250);
}

let locBusy = false;
async function useMyLocation() {
  if (locBusy) return;
  locBusy = true;
  const btns = $$('[data-a="locate"], .ym-btn.loc');
  btns.forEach((b) => b.classList.add('busy'));
  try {
    const p = await locate();
    if (!inRegion(p)) return toast('Siz Qashqadaryo viloyatidan tashqaridasiz', 'err');
    haptic();
    if (pinMode() === 'home') { S.reg.home = p; }
    else if (S.view === 'main') { S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null; S.pickup = p; S.pickupName = labelFor(p); autoRoute(); renderSheet(); }
    showMe(p);
    S.map?.setView(p, 17);
    updatePin();
  } catch (e) {
    toast(e.message, 'err');
    const LM = TG && TG.LocationManager;
    if (e.code === 'denied' && LM && LM.openSettings && TG.showConfirm) {
      TG.showConfirm('Joylashuvingizni aniqlash uchun Telegram sozlamalarida ruxsat bering. Sozlamalarni ochaymi?', (yes) => { if (yes) try { LM.openSettings(); } catch {} });
    }
  } finally {
    locBusy = false;
    $$('[data-a="locate"], .ym-btn.loc').forEach((b) => b.classList.remove('busy'));
  }
}

// ---------- Pastki panelni pastga surish: xaritani to'liq ko'rish ----------
const PEEK = 96; // yig'ilgan panelning ko'rinib turadigan qismi (px)
function setSheetH() {
  updateEta();
  const el = $('#sheet');
  if (!el) return;
  const h = S.collapsed ? PEEK : el.offsetHeight;
  document.documentElement.style.setProperty('--sheet-h', h + 'px');
  document.body.classList.toggle('map-short', window.innerHeight - h < 430);
}
function collapseSheet(on, quiet) {
  const el = $('#sheet');
  if (!el) return;
  el.style.transform = '';
  if (S.collapsed === on) return;
  S.collapsed = on;
  el.classList.toggle('collapsed', on);
  if (on) el.scrollTop = 0;
  setSheetH();
  if (!quiet) haptic();
}
function initSheetDrag() {
  const el = $('#sheet');
  let y0 = null, x0 = 0, dy = 0, dragging = false, fromHandle = false;
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    fromHandle = t.clientY - el.getBoundingClientRect().top < 40;
    // Panel ichi pastga aylantirilgan bo'lsa — oddiy aylantirish (surish emas)
    if (!fromHandle && !S.collapsed && el.scrollTop > 0) { y0 = null; return; }
    y0 = t.clientY; x0 = t.clientX; dy = 0; dragging = false;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const t = e.touches[0];
    dy = t.clientY - y0;
    if (!dragging) {
      if (Math.abs(dy) < 8) return;
      if (Math.abs(t.clientX - x0) > Math.abs(dy)) { y0 = null; return; } // gorizontal: tariflar, tugmalar qatori
      if (!fromHandle && !S.collapsed && dy < 0) { y0 = null; return; } // yuqoriga: panel ichini aylantirish
      dragging = true;
      el.classList.add('dragging');
    }
    e.preventDefault();
    const max = el.offsetHeight - PEEK;
    const off = Math.max(0, Math.min(max, (S.collapsed ? max : 0) + dy));
    el.style.transform = `translateY(${off}px)`;
  }, { passive: false });
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    if (!dragging) return;
    dragging = false;
    el.classList.remove('dragging');
    S.sheetDragAt = Date.now();
    collapseSheet(S.collapsed ? dy > -40 : dy > 70);
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  // Yig'ilgan panelga bosilsa ochiladi; tutqichga bosilsa (kompyuterda ham) yig'iladi/ochiladi
  el.addEventListener('click', (e) => {
    if (Date.now() - (S.sheetDragAt || 0) < 400) { e.stopPropagation(); e.preventDefault(); return; }
    const onHandle = e.clientY - el.getBoundingClientRect().top < 22;
    if (S.collapsed || onHandle) { e.stopPropagation(); e.preventDefault(); collapseSheet(!S.collapsed); }
  }, true);
}

// ====================== Ko'rinishlar ======================
function show(view) {
  const prev = S.view;
  S.view = view;
  if (S.collapsed && view !== prev) collapseSheet(false, true);
  try { ['main', 'order', 'register', 'rate'].includes(view) ? TG.BackButton.hide() : TG.BackButton.show(); } catch {}
  if (view !== 'order') closeChat();
  if (view === 'order') { clearTrip(); drawCars(); }
  if (prev === 'order' && view !== 'order') { clearTrip(); S.editPickup = true; }
  if (view === 'main') {
    if (prev !== 'main' && S.editPickup && S.map && S.pickup) S.map.setView(S.pickup, Math.max(S.map.zoom, 15));
    drawCars(); drawRoutePreview();
  }
  if (view === 'destmap' && S.map) {
    S.mk.dest?.remove(); S.mk.dest = null;
    const r = routeById(S.routeId);
    const start = S.dest || (r && r.from_place !== r.to_place ? placeById(r.to_place) : S.pickup);
    S.destDraft = start; S.destDraftName = labelFor(start);
    S.map.setView(start, 15);
  }
  if (view === 'register' && S.regStep === 2 && S.map) {
    const h = S.reg.home || homePt() || S.pickup || MUDIN;
    S.reg.home = h;
    S.map.setView(h, 17);
  }
  updatePin();
  renderSheet();
  if (view === 'order') renderOrderMap(true);
}
function back() {
  if (S.view === 'destmap') return show('dest');
  if (S.view === 'register' && S.regStep === 2 && !S.client.registered) { S.regStep = 1; return show('register'); }
  if (S.view === 'register' && S.client.registered) { S.regStep = 1; return show('profile'); }
  show(S.order ? 'order' : 'main');
}

function renderSheet() {
  const el = $('#sheet');
  if (!el) return;
  const v = S.view;
  if (v === 'register') el.innerHTML = S.regStep === 1 ? regNameView() : regHomeView();
  else if (v === 'main') el.innerHTML = mainView();
  else if (v === 'dest') el.innerHTML = destListView();
  else if (v === 'destmap') el.innerHTML = destMapView();
  else if (v === 'order') el.innerHTML = orderView();
  else if (v === 'rate') el.innerHTML = rateView();
  else if (v === 'profile') { el.innerHTML = profileView(); loadReferral(); }
  else if (v === 'scheduled') el.innerHTML = scheduledView();
  else if (v === 'history') { el.innerHTML = '<div class="loading"><div class="spinner"></div></div>'; historyView(); return; }
  bindSheet();
}

// ---------- Ro'yxatdan o'tish ----------
function regNameView() {
  const canShare = TG && TG.requestContact && TG.isVersionAtLeast && TG.isVersionAtLeast('6.9');
  return `<div class="reg-steps"><i class="on"></i><i></i></div>
    <h2>${S.client.registered ? 'Ma\'lumotlarim' : 'Xush kelibsiz! 👋'}</h2>
    <p class="lead">${S.client.registered ? 'Ism va telefon raqamingizni yangilang.' : 'Taksi chaqirish uchun bir marta ro\'yxatdan o\'ting — 30 soniya.'}</p>
    <div class="reg-field"><label>Ism va familiya</label><input class="input" id="rName" placeholder="Masalan: Alisher Karimov" value="${esc(S.reg.full_name || '')}" autocomplete="name"></div>
    <div class="reg-field"><label>Telefon raqam</label>
      <div class="phone-in"><span>+998</span><input class="input" id="rPhone" inputmode="numeric" placeholder="90 123 45 67" value="${esc(fmtLocal(S.reg.phone))}"></div>
      ${canShare ? `<button class="share-btn" id="shareBtn">${icon('phone')} Telegram raqamimni ulashish</button>` : ''}
    </div>
    <button class="cta dark" id="regNext">Davom etish</button>`;
}
function fmtLocal(p) { const d = String(p || '').replace(/\D/g, '').slice(-9); return d.length === 9 ? `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}` : d; }
function regHomeView() {
  return `<div class="reg-steps"><i class="on"></i><i class="on"></i></div>
    <h2>Uyingiz qayerda?</h2>
    <p class="lead">Xaritani suring — pin aynan uyingiz ustida tursin. Haydovchilar sizni uydan olib ketishda shu belgidan foydalanadi.</p>
    <div class="home-pick">${icon('home')}<div>Uyingiz faqat sizga, haydovchilar va dispetcherga ko'rinadi. Boshqa mijozlar ko'rmaydi.</div></div>
    <div class="reg-field"><label>Mo'ljal (ixtiyoriy)</label><input class="input" id="rNote" placeholder="Masalan: yashil darvoza, maktab yonida" value="${esc(S.reg.home_note || '')}" maxlength="120"></div>
    <div class="acts"><button class="cta ghost" id="regLocate">${icon('pin')} Joylashuvim</button><button class="cta dark" id="regSave">${icon('check')} Saqlash</button></div>`;
}

// ---------- Asosiy oyna: qayerdan → qayerga → yo'nalish → qidirish ----------
// «Qo'shimcha» tugmasi: tanlangan qo'shimchalar qisqa ko'rinadi, bosilsa sozlamalar ochiladi
function extrasSummary(parcel, disc) {
  const bits = [];
  if (S.kind === 'other') bits.push('👤 Boshqa odam');
  if (parcel) bits.push('📦 Pochta');
  if (!parcel && S.pax > 1) bits.push(`${S.pax} kishi`);
  if (S.when) bits.push('🕐 ' + whenLabel(S.when));
  if (S.promo) bits.push('🎁 −' + num(disc));
  if (S.comment) bits.push('💬 Izoh');
  return `<button class="extras-btn ${S.showExtras ? 'open' : ''}" data-a="extras">
    <span class="t"><b>${S.showExtras ? 'Qo\'shimchalarni yopish' : 'Qo\'shimcha'}</b><small>${bits.length ? esc(bits.join(' · ')) : 'Boshqa odamga, pochta, kishi soni, vaqt, promokod'}</small></span>
    <span class="chev">${S.showExtras ? '▲' : '▼'}</span></button>`;
}
// Ko'rsatiladigan yo'nalishlar: asosiy qishloqdan (eng ko'p yo'nalish chiqadigan joy — Mudin) chiqadiganlari doim,
// mijoz boshqa joyda bo'lsa — o'sha joydan chiqadiganlari ham. Tartib: shu mijoz eng ko'p yurgani birinchi.
function visibleRoutes(pickPlace) {
  const cnt = {};
  for (const r of S.routes) cnt[r.from_place] = (cnt[r.from_place] || 0) + 1;
  const hub = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  const use = S.usage || {};
  return S.routes.filter((r) => r.from_place === hub || r.from_place === pickPlace)
    .sort((a, b) => (use[b.id] || 0) - (use[a.id] || 0) || (a.sort ?? 0) - (b.sort ?? 0));
}
function mainView() {
  const r = routeById(S.routeId);
  const pickPlace = placeOf(S.pickup)?.id;
  const est = r ? estimate(r, S.pickup, S.dest) : null;
  const toPlace = r ? r.to_place : null;
  const h = homePt();
  const ri = S.routeInfo && S.dest ? S.routeInfo : null;
  const disc = est ? discountFor(est.price) : 0;
  const parcel = S.kind === 'parcel';
  const who = S.kind === 'other' && S.other.name ? S.other.name : parcel && S.other.name ? S.other.name : '';
  return `${S.scheduled.length ? `<button class="sched-bar" data-a="scheduled">🕐 Oldindan buyurtmalar: <b>${S.scheduled.length} ta</b><span>${esc(whenLabel(S.scheduled[0].scheduled_at))} ›</span></button>` : ''}
    <div class="addr">
      <button class="addr-row" data-a="pickup"><span class="dot"></span><span class="t"><small>Qayerdan ${r && S.queues[r.id] ? '· 🚏 bekatdan' : '<em class="eta-txt" id="etaTxt" hidden></em>'}</small><b>${esc(r && S.queues[r.id] ? S.queues[r.id].point.name : S.pickupName || 'Xaritada belgilang')}</b></span>${S.editPickup ? '' : `<span class="go">${icon('edit')}</span>`}</button>
      <button class="addr-row" data-a="dest"><span class="sq"></span><span class="t"><small>Qayerga</small><b class="${S.dest ? '' : 'ph'}">${esc(S.dest ? S.destName : 'Qayerga borasiz?')}</b></span>${S.dest ? `<span class="go" data-a="clearDest">${icon('x')}</span>` : `<span class="go">${icon('search')}</span>`}</button>
    </div>
    <div class="quick">
      ${h ? `<button class="qchip home ${S.editPickup && km(h, S.pickup) < 0.08 ? 'on' : ''}" data-a="home">${icon('home')} Uyim</button>` : ''}
      <button class="qchip" data-a="locate">${icon('nav')} Men turgan joy</button>
      ${S.last && !S.dest ? `<button class="qchip" data-a="repeat">🔁 Oxirgi safar</button>` : ''}
    </div>
    <div class="tariffs">${visibleRoutes(pickPlace).map((x) => {
      const e = estimate(x, x.from_place === pickPlace ? S.pickup : placeById(x.from_place), x.id === S.routeId ? S.dest : null);
      const ok = x.from_place === pickPlace;
      return `<button class="tariff ${x.id === S.routeId ? 'on' : ''} ${ok ? '' : 'off'}" data-route="${x.id}">
        <div class="ico">${ROUTE_ICON(x)}</div><div class="nm">${esc(x.name)}</div>
        <div class="pr">${e.from ? `${num(e.price)} <small>dan</small>` : `${num(e.price)} <small>so'm</small>`}</div></button>`;
    }).join('')}</div>
    ${r && S.queues[r.id] ? queueCard(r, S.queues[r.id]) : ''}
    ${ri ? `<div class="route-info"><span>${icon('route')} ${ri.km.toFixed(1)} km</span>${ri.min ? `<span>${icon('clock')} ~${ri.min} daqiqa yo'l</span>` : ''}</div>` : ''}
    ${extrasSummary(parcel, disc)}
    <div class="extras ${S.showExtras ? '' : 'hidden'}">
    <div class="who">
      <button class="${S.kind === 'me' ? 'on' : ''}" data-kind="me">🙋 O'zim</button>
      <button class="${S.kind === 'other' ? 'on' : ''}" data-kind="other">👤 Boshqa odam</button>
      <button class="${parcel ? 'on' : ''}" data-kind="parcel">📦 Pochta</button>
    </div>
    ${who ? `<button class="who-info" data-a="whoEdit">${parcel ? '📦 Qabul qiluvchi' : '👤 Yo\'lovchi'}: <b>${esc(who)}</b> · ${fmtPhone(S.other.phone)} <span>${icon('edit')}</span></button>` : ''}
    <div class="opts">
      ${parcel ? '' : `<div class="pax"><button data-a="paxm">−</button><span>${S.pax} kishi</span><button data-a="paxp">+</button></div>`}
      <button class="note-btn" data-a="note">${S.comment ? '💬 ' + esc(S.comment) : parcel ? '💬 Pochta haqida izoh' : '💬 Haydovchiga izoh'}</button>
    </div>
    <div class="opts">
      ${r && S.queues[r.id] ? '' : `<button class="opt-btn ${S.when ? 'on' : ''}" data-a="when">🕐 ${esc(whenLabel(S.when))}</button>`}
      <button class="opt-btn ${S.promo ? 'on' : ''}" data-a="promo">🎁 ${S.promo ? esc(S.promo.code) + (disc ? ' · −' + num(disc) : '') : 'Promokod'}</button>
    </div>
    </div>
    <button class="cta" id="goBtn" ${r && r.from_place === pickPlace ? '' : 'disabled'}><span>${r && S.queues[r.id] ? (parcel ? 'Pochta yuborish' : 'Joy band qilish') : S.when ? 'Oldindan buyurtma' : parcel ? 'Pochta yuborish' : 'Haydovchi qidirish'}</span><span class="p">${est ? (disc ? `<s>${num(est.price)}</s> ` : '') + (est.from ? num(est.price - disc) + ' dan' : som(est.price - disc)) : ''}</span></button>`;
}

// Navbatli yo'nalish: mashinalar bekatdan navbat bilan jo'naydi
function queueCard(r, q) {
  const f = q.first;
  const car = f ? `${esc([f.car_color, f.car_model].filter(Boolean).join(' '))} · <b>${esc(f.car_number)}</b>` : '';
  return `<div class="q-info">
    <div class="q-top"><span class="q-ic">🚏</span><div class="grow"><b>Bekatdan navbat bilan</b>
      <small>Joy band qiling va «${esc(q.point.name)}»ga keling. Navbatdagi mashina to'lgach jo'naydi.</small></div></div>
    <div class="q-line">${q.cars
      ? (f ? `🚗 Navbatda <b>${q.cars} ta</b> mashina · birinchisida <b>${f.free} ta</b> bo'sh joy<br><span class="faint">${car}</span>` : `🚗 Navbatda ${q.cars} ta mashina, hammasi to'lgan — keyingi kelgan mashinaga joy band qilinadi`)
      : `⏳ Hozir navbatda mashina yo'q. Band qilsangiz, birinchi kelgan mashinaga biriktirilasiz${q.waiting_pax ? ` (sizdan oldin ${q.waiting_pax} kishi)` : ''}`}</div>
    <button class="q-map" data-a="qstop">📍 Bekatni xaritada ko'rish</button>
  </div>`;
}
const walkLink = (p) => `https://yandex.uz/maps/?rtext=~${p.lat},${p.lng}&rtt=pd`;

function destListView() {
  const r = routeById(S.routeId);
  const toPlace = r ? r.to_place : null;
  const sorted = [...S.points].sort((a, b) => (pointPlace(b) === toPlace) - (pointPlace(a) === toPlace) || a.name.localeCompare(b.name));
  return `<div class="sheet-head"><h2>Qayerga borasiz?</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <div class="plist">
      <button class="pitem" data-a="destmap"><span class="ic">🗺</span><span class="t"><b>Xaritadan tanlash</b><small>Manzilni xaritada belgilang</small></span></button>
      ${savedPlaces().map((p) => `<button class="pitem" data-fav="${esc(p.id)}"><span class="ic">⭐</span><span class="t"><b>${esc(p.name)}</b><small>Saqlangan manzil</small></span></button>`).join('')}
      ${S.places.filter((p) => p.id !== placeOf(S.pickup)?.id).map((p) => `<button class="pitem" data-place="${p.id}"><span class="ic">🏙</span><span class="t"><b>${esc(p.name)}</b><small>Markaz</small></span></button>`).join('')}
      ${sorted.map((p) => `<button class="pitem" data-pt="${p.id}"><span class="ic">${KIND_EMOJI[p.kind] || '📍'}</span><span class="t"><b>${esc(p.name)}</b><small>${esc(POINT_KINDS[p.kind] || '')}${placeById(pointPlace(p)) ? ' · ' + esc(placeById(pointPlace(p)).name) : ''}${p.note ? ' · ' + esc(p.note) : ''}</small></span></button>`).join('')}
    </div>`;
}
function destMapView() {
  return `<div class="sheet-head"><h2>Manzilni belgilang</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <p class="lead">Xaritani suring — qora pin borish joyingiz ustida tursin. Bekat belgisini bossangiz ham bo'ladi.</p>
    <div class="addr"><div class="addr-row"><span class="sq"></span><span class="t"><small>Qayerga</small><b>${esc(S.destDraftName || '')}</b></span></div></div>
    <div class="acts"><button class="cta ghost" data-a="favSave">⭐ Saqlash</button><button class="cta dark" data-a="destOk">${icon('check')} Tayyor</button></div>`;
}

// ---------- Buyurtma holati ----------
function orderView() {
  const o = S.order;
  if (!o) return '';
  const r = routeById(o.route_id);
  const d = o.driver;
  const summary = `<div class="summary">
      <div class="r"><span>Qayerdan</span><b>${esc(o.pickup_name || 'Xaritadagi nuqta')}</b></div>
      <div class="r"><span>Qayerga</span><b>${esc(o.dest_name || (r ? placeById(r.to_place)?.name : '') || '—')}</b></div>
      <div class="r"><span>Yo'nalish</span><b>${esc(r?.name || o.route_id)}</b></div>
      ${o.kind === 'parcel' ? `<div class="r"><span>Turi</span><b>📦 Pochta</b></div><div class="r"><span>Qabul qiluvchi</span><b>${esc(o.recipient_name)} · ${fmtPhone(o.recipient_phone)}</b></div>`
        : `<div class="r"><span>Yo'lovchilar</span><b>${o.passengers} kishi</b></div>${o.passenger_name ? `<div class="r"><span>Yo'lovchi</span><b>${esc(o.passenger_name)} · ${fmtPhone(o.passenger_phone)}</b></div>` : ''}`}
      ${o.discount ? `<div class="r"><span>Promokod ${esc(o.promo_code || '')}</span><b>−${som(o.discount)}</b></div>` : ''}
      ${o.wait_fee ? `<div class="r"><span>Kutish to'lovi</span><b>+${som(o.wait_fee)}</b></div>` : ''}
      <div class="r"><span>Narx (naqd)</span><b>${som(o.price)}</b></div>
    </div>`;
  if (o.status === 'queued') {
    const q = o.queue || {};
    const pt = q.point;
    return `${d ? `<div class="eta"><div><h2>Joyingiz band ✅</h2><div class="muted small">Bekatga kelib, shu mashinaga o'tiring</div></div><span class="big">🚏</span></div>
      <div class="drv"><div class="avatar">${esc(initials(d.full_name))}</div><div class="grow">
        <b>${esc(d.full_name)} <span class="small faint">⭐ ${Number(d.rating).toFixed(1)}</span></b>
        <div class="car">${esc([d.car_color, d.car_model].filter(Boolean).join(' '))}</div>
        <span class="plate-big">${esc(d.car_number)}</span></div></div>
      <div class="q-line">${q.position === 1 ? '🥇 Mashina navbatda <b>birinchi</b> — to\'lgach yo\'lga chiqadi' : q.position ? `Mashina navbatda <b>${q.position}-o'rinda</b>. Oldingi mashinalar jo'nagach, u yo'lga chiqadi` : ''}</div>`
      : `<div class="search-anim"><div class="radar-sm">🚏</div><div><h2>Mashina kutilmoqda…</h2>
        <div class="muted small">Navbatda bo'sh joyli mashina yo'q. Bekatga birinchi kelgan mashinaga biriktirilasiz${q.ahead_pax ? ` (sizdan oldin ${q.ahead_pax} kishi)` : ''}. Mashina biriktirilsa, Telegram'da xabar keladi.</div></div></div>`}
      ${pt ? `<div class="q-stop"><span>📍</span><div class="grow"><small>Bekat</small><b>${esc(pt.name)}</b></div><a class="cta ghost" href="${walkLink(pt)}" target="_blank" rel="noopener">Yo'l</a></div>` : ''}
      <div class="acts">
        ${d?.phone ? `<a class="cta dark" href="tel:+998${esc(d.phone)}">${icon('phone')} Qo'ng'iroq</a>` : '<span></span>'}
        <button class="cta red" data-a="cancel">Bekor qilish</button>
      </div>
      ${summary}`;
  }
  if (o.status === 'searching') {
    return `<div class="search-anim"><div class="radar-sm">${icon('search')}</div><div>
        <h2>Haydovchi qidirilmoqda…</h2>
        <div class="muted small">${o.offered ? `Signal yaqin atrofdagi <b>${o.offered} ta</b> haydovchiga yuborildi` : 'Bo\'sh haydovchi kutilmoqda. Buyurtmangiz barcha haydovchilarga ko\'rinadi'}</div></div></div>
      ${summary}
      <button class="cta red" data-a="cancel">Buyurtmani bekor qilish</button>`;
  }
  const eta = S.routeInfo?.min || o.eta_min;
  const head = {
    accepted: `<div class="eta"><div><h2>Haydovchi yo'lda</h2><div class="muted small">Sizga qarab kelmoqda</div></div>${eta ? `<span class="big">~${eta} daq</span>` : ''}</div>`,
    arrived: `<div class="eta"><div><h2>Haydovchi yetib keldi!</h2><div class="muted small">${o.kind === 'parcel' ? 'Pochtani haydovchiga topshiring' : 'Iltimos, chiqing — sizni kutmoqda'}</div></div><span class="big">📍</span></div>
      <div class="wait-bar ${o.arrived_at && waitInfo(o.arrived_at).paid ? 'paid' : ''}" id="waitT">${o.arrived_at ? esc(waitInfo(o.arrived_at).text) : ''}</div>`,
    ontrip: `<div class="eta"><div><h2>Yo'ldamiz</h2><div class="muted small">Yo'lingiz bexatar bo'lsin!</div></div>${S.routeInfo?.min ? `<span class="big">~${S.routeInfo.min} daq</span>` : ''}</div>`
  }[o.status] || '';
  const stage = { accepted: 1, arrived: 2, ontrip: 3 }[o.status] || 0;
  return `${head}
    <div class="steps">${[1, 2, 3].map((i) => `<i class="${i <= stage ? 'on' : ''}"></i>`).join('')}</div>
    ${d ? `<div class="drv"><div class="avatar">${esc(initials(d.full_name))}</div><div class="grow">
        <b>${esc(d.full_name)} <span class="small faint">⭐ ${Number(d.rating).toFixed(1)}</span></b>
        <div class="car">${esc([d.car_color, d.car_model].filter(Boolean).join(' '))}</div>
        <span class="plate-big">${esc(d.car_number)}</span></div></div>` : ''}
    <div class="acts">
      ${d?.phone ? `<a class="cta dark" href="tel:+998${esc(d.phone)}">${icon('phone')} Qo'ng'iroq</a>` : '<span></span>'}
      <button class="cta ghost" data-a="chat">💬 Yozish${unread() ? `<i class="badge-dot">${unread()}</i>` : ''}</button>
    </div>
    <div class="acts">
      ${o.status !== 'ontrip' ? `<button class="cta red" data-a="cancel">Bekor qilish</button>` : `<button class="cta ghost" data-a="share">${icon('send')} Ulashish</button>`}
      <button class="cta sos ${o.sos_at ? 'sent' : ''}" data-a="sos">🆘 ${o.sos_at ? 'SOS yuborilgan' : 'SOS'}</button>
    </div>
    ${summary}`;
}
function renderOrderMap(fit) {
  const o = S.order;
  if (!o || !S.map) return;
  const pickup = { lat: o.pickup_lat, lng: o.pickup_lng };
  const dest = o.dest_lat != null ? { lat: o.dest_lat, lng: o.dest_lng } : null;
  const d = o.driver && o.driver.lat != null ? { lat: o.driver.lat, lng: o.driver.lng } : null;
  // Chiqish joyi uy bilan bir joyda bo'lsa, uy belgisi takrorlanmasin
  const h = homePt();
  if (S.mk.home) S.mk.home.el.style.display = h && km(h, pickup) < 0.06 ? 'none' : '';
  if (o.status === 'searching') {
    S.mk.search ||= S.map.marker(pickup, { html: '<div class="mk-search"></div>', z: 45 });
  } else { S.mk.search?.remove(); S.mk.search = null; }
  if (o.status !== 'ontrip') S.mk.pickup ||= S.map.marker(pickup, { html: YM.MK.pickup(o.pickup_name || 'Siz'), anchor: 'bottom', z: 41 });
  else { S.mk.pickup?.remove(); S.mk.pickup = null; }
  if (dest) S.mk.dest ||= S.map.marker(dest, { html: YM.MK.dest(o.dest_name || 'Manzil'), anchor: 'bottom', z: 40 });
  if (d) S.mk.driver ? moveCar(S.mk.driver, d) : (S.mk.driver = S.map.marker(d, { html: YM.MK.car(), z: 50 }), S.mk.driver.cur = d);
  else { S.mk.driver?.remove(); S.mk.driver = null; }

  // Marshrut: haydovchi → mijoz (yo'lda), haydovchi → manzil (safarda)
  let a = null, b = null, key = '';
  if (o.status === 'accepted' && d) { a = d; b = pickup; }
  else if (o.status === 'ontrip' && dest) { a = d || pickup; b = dest; }
  else if (o.status === 'searching' && dest) { a = pickup; b = dest; }
  if (a && b) {
    // Haydovchi 150 m dan ko'p siljisa marshrut qayta quriladi
    const last = S.routeFrom;
    if (!last || last.status !== o.status || km(last.pt, a) > 0.15) {
      S.routeFrom = { status: o.status, pt: a };
      key = `${o.status}:${a.lat.toFixed(4)},${a.lng.toFixed(4)}`;
      drawRoute(a, b, key, o.status === 'searching' ? '#8b909c' : '#15171c').then((r) => { if (r && S.view === 'order') renderSheet(); });
    }
  } else { S.line?.remove(); S.line = null; S.routeKey = ''; S.routeFrom = null; }
  if (fit) S.map.fit([pickup, dest, d].filter(Boolean), { maxZoom: 16 });
}

function rateView() {
  const r = S.rate;
  return `<h2>Safar yakunlandi ✅</h2>
    <p class="lead">${r.drivers ? esc(r.drivers.full_name) + ' · ' + esc(r.drivers.car_number) + ' · ' : ''}${som(r.price)}</p>
    <div class="muted small" style="text-align:center">Haydovchini baholang</div>
    <div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-star="${n}">⭐</button>`).join('')}</div>
    <div class="reasons hidden" id="reasons"><div class="muted small">Nima yoqmadi?</div>
      <div class="chips">${S.reasons.map((x) => `<button class="rchip" data-reason="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <textarea class="input" id="rateNote" rows="2" maxlength="300" placeholder="Izoh (ixtiyoriy)"></textarea></div>
    <button class="cta dark" data-a="rateOk" disabled>Baholash</button>
    <button class="cta ghost" data-a="rateSkip" style="margin-top:8px">Keyinroq</button>`;
}

function profileView() {
  const c = S.client;
  return `<div class="sheet-head"><h2>Profil</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <div class="summary">
      <div class="r"><span>Ism</span><b>${esc(c.full_name)}</b></div>
      <div class="r"><span>Telefon</span><b>${fmtPhone(c.phone)}</b></div>
      <div class="r"><span>Uy mo'ljali</span><b>${esc(c.home_note || '—')}</b></div>
    </div>
    <div class="acts">
      <button class="cta ghost" data-a="editInfo">${icon('edit')} Ma'lumotlar</button>
      <button class="cta ghost" data-a="editHome">${icon('home')} Uy joyi</button>
    </div>
    <button class="cta ghost" data-a="history" style="margin-top:10px">${icon('history')} Buyurtmalar tarixi</button>
    <div id="refBox">${refCard()}</div>
    <div class="sec-h">🌙 Ko'rinish</div>
    <div class="theme-seg">${[['light', '☀️ Kunduzgi'], ['dark', '🌙 Tungi'], ['auto', '⚙️ Avto']].map(([k, t]) => `<button data-theme="${k}" class="${themeMode() === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div class="muted small" style="margin-top:6px">«Avto» — Telegram mavzusiga qarab o'zi almashadi.</div>
    <div class="sec-h">⭐ Saqlangan manzillar</div>
    ${savedPlaces().length ? `<div class="plist">${savedPlaces().map((p) => `<div class="pitem"><span class="ic">⭐</span><span class="t"><b>${esc(p.name)}</b><small>${esc(labelFor(p))}</small></span><button class="xbtn" data-favdel="${esc(p.id)}">${icon('trash')}</button></div>`).join('')}</div>`
      : '<div class="muted small">Manzilni xaritadan tanlaganda «⭐ Saqlash» tugmasini bosing (masalan: Ish, Bozor, Onamning uyi).</div>'}
    ${S.support.support_phone || S.support.support_username ? `<div class="summary"><div class="r"><span>Dispetcher</span><b>
      ${S.support.support_phone ? `<a href="tel:+998${esc(S.support.support_phone)}">${fmtPhone(S.support.support_phone)}</a>` : ''}
      ${S.support.support_username ? `<a href="https://t.me/${esc(S.support.support_username)}">@${esc(S.support.support_username)}</a>` : ''}</b></div></div>` : ''}`;
}

async function historyView() {
  const STAT = { scheduled: '🕐 Rejalashtirilgan', searching: '🔎 Qidirilmoqda', accepted: '🚕 Yo\'lda', arrived: '📍 Yetib kelgan', ontrip: '🛣 Safarda', done: '✅ Yakunlangan', cancelled: '❌ Bekor qilingan', expired: '⌛ Topilmagan' };
  try {
    const list = await api('history');
    if (S.view !== 'history') return;
    $('#sheet').innerHTML = `<div class="sheet-head"><h2>Buyurtmalarim</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
      <div class="plist">${list.length ? list.map((o) => `<div class="pitem"><span class="ic">${ROUTE_ICON(routeById(o.route_id) || {})}</span>
        <span class="t"><b>${o.kind === 'parcel' ? '📦 ' : ''}${esc(routeById(o.route_id)?.name || o.route_id)} · ${som(o.price)}</b>
        <small>${fmtDT(o.created_at)} · ${STAT[o.status] || o.status}${o.drivers ? ' · ' + esc(o.drivers.full_name) : ''}${o.rating ? ' · ' + '⭐'.repeat(o.rating) : ''}</small></span></div>`).join('')
        : '<div class="empty muted" style="padding:24px;text-align:center">Hali buyurtmalar yo\'q</div>'}</div>`;
    bindSheet();
  } catch (e) { toast(e.message, 'err'); }
}

function scheduledView() {
  return `<div class="sheet-head"><h2>Oldindan buyurtmalar</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <p class="lead">Belgilangan vaqtdan 10 daqiqa oldin haydovchilarga signal yuboriladi. Haydovchi topilgach xabar olasiz.</p>
    <div class="plist">${S.scheduled.length ? S.scheduled.map((o) => `<div class="pitem"><span class="ic">${o.kind === 'parcel' ? '📦' : '🕐'}</span>
      <span class="t"><b>${esc(whenLabel(o.scheduled_at))} · ${esc(routeById(o.route_id)?.name || o.route_id)}</b>
      <small>${esc(o.pickup_name || '')}${o.dest_name ? ' → ' + esc(o.dest_name) : ''} · ${som(o.price)}</small></span>
      <button class="xbtn" data-schedcancel="${o.id}" aria-label="Bekor qilish">${icon('x')}</button></div>`).join('')
      : '<div class="muted small" style="padding:16px;text-align:center">Oldindan buyurtmalar yo\'q</div>'}</div>`;
}

// Kutish taymeri har soniyada yangilanadi
function tickWait() {
  const el = $('#waitT');
  if (!el || !S.order?.arrived_at || S.order.status !== 'arrived') return;
  const w = waitInfo(S.order.arrived_at);
  el.textContent = w.text; el.classList.toggle('paid', !!w.paid);
}

// ---------- Chat ----------
const unread = () => (S.order?.messages || []).filter((m) => m.sender === 'driver' && m.id > S.chatSeen).length;
function chatHTML() {
  const list = S.order?.messages || [];
  return list.length ? list.map((m) => `<div class="msg ${m.sender === 'client' ? 'me' : ''}"><div>${esc(m.text)}</div><small>${fmtTime(m.created_at)}</small></div>`).join('')
    : '<div class="muted small" style="text-align:center;padding:18px">Haydovchiga xabar yozing. U ilovada va telefonida ko\'radi.</div>';
}
function openChat() {
  const quick = S.order?.kind === 'parcel' ? ['Pochtani olib chiqyapman', 'Qayerdasiz?', 'Rahmat!'] : ['Chiqyapman', '5 daqiqada chiqaman', 'Qayerdasiz?', 'Darvoza oldida kuting'];
  const m = modal({
    title: `💬 ${esc(S.order?.driver?.full_name || 'Haydovchi')}`,
    body: `<div class="chat" id="chatList">${chatHTML()}</div>
      <div class="chips" style="margin:10px 0">${quick.map((q) => `<button class="rchip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <form class="chat-in" id="chatForm"><input class="input" id="chatText" maxlength="300" placeholder="Xabar…" autocomplete="off"><button class="btn primary">${icon('send')}</button></form>`,
    width: 460
  });
  S.chat = m;
  const send = async (text) => {
    text = text.trim(); if (!text) return;
    try {
      const msg = await api(`orders/${S.order.id}/messages`, 'POST', { text });
      S.order.messages = [...(S.order.messages || []), msg];
      $('#chatText', m).value = ''; refreshChat(); haptic();
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#chatForm', m).onsubmit = (e) => { e.preventDefault(); send($('#chatText', m).value); };
  $$('[data-q]', m).forEach((b) => (b.onclick = () => send(b.dataset.q)));
  const close = m.close;
  m.close = () => { S.chat = null; close(); renderSheet(); };
  $$('[data-close]', m).forEach((b) => (b.onclick = () => m.close()));
  refreshChat();
}
function refreshChat() {
  if (!S.chat) return;
  if (!S.chat.isConnected) { S.chat = null; if (S.view === 'order') renderSheet(); return; }
  const box = $('#chatList', S.chat);
  if (!box) return;
  box.innerHTML = chatHTML();
  box.scrollTop = box.scrollHeight;
  S.chatSeen = Math.max(S.chatSeen, ...(S.order?.messages || []).map((x) => x.id), 0);
}
function closeChat() { if (S.chat) { const m = S.chat; S.chat = null; try { m.remove(); } catch {} } }

// ---------- SOS ----------
function openSos() {
  const sp = S.support.support_phone;
  const m = modal({
    title: '🆘 Favqulodda yordam',
    body: `<p class="small muted" style="margin-top:0">Xavf sezsangiz, darhol qo'ng'iroq qiling. «Dispetcherga signal» tugmasi buyurtma va haydovchi ma'lumotlarini dispetcherga yuboradi.</p>
      <div class="stack">
        <a class="cta red" href="tel:102">🚓 Militsiya — 102</a>
        <a class="cta red" href="tel:103">🚑 Tez yordam — 103</a>
        ${sp ? `<a class="cta ghost" href="tel:+998${esc(sp)}">${icon('phone')} Dispetcher — ${fmtPhone(sp)}</a>` : ''}
        <button class="cta dark" data-sos>${S.order?.sos_at ? 'Signal yuborilgan — qayta yuborish' : 'Dispetcherga signal yuborish'}</button>
      </div>`,
    width: 420
  });
  $('[data-sos]', m).onclick = async () => {
    try { await api(`orders/${S.order.id}/sos`, 'POST'); S.order.sos_at = new Date().toISOString(); haptic('ok'); toast('Signal dispetcherga yuborildi'); m.close(); renderSheet(); }
    catch (e) { toast(e.message, 'err'); }
  };
}

// ---------- Kim uchun / vaqt / promokod ----------
function askOther(kind) {
  const parcel = kind === 'parcel';
  const m = modal({
    title: parcel ? '📦 Pochta yuborish' : '👤 Boshqa odamga taksi',
    body: `<p class="small muted" style="margin-top:0">${parcel ? 'Haydovchi pochtani sizdan olib, qabul qiluvchiga topshiradi. Yo\'lovchi olinmaydi.' : 'Haydovchi yo\'lovchiga qo\'ng\'iroq qiladi. Holat haqidagi xabarlar sizga keladi.'}</p>
      <div class="stack">
        <div class="field"><label>${parcel ? 'Qabul qiluvchi ismi' : 'Yo\'lovchi ismi'}</label><input class="input" id="oName" maxlength="60" value="${esc(S.other.name)}"></div>
        <div class="field"><label>Telefon raqami</label><div class="phone-in"><span>+998</span><input class="input" id="oPhone" inputmode="numeric" placeholder="90 123 45 67" value="${esc(fmtLocal(S.other.phone))}"></div></div>
      </div>`,
    foot: '<button class="btn" data-close>Bekor</button><button class="btn primary" data-ok>Tayyor</button>',
    width: 420
  });
  $('[data-ok]', m).onclick = () => {
    const name = $('#oName', m).value.trim(), phone = $('#oPhone', m).value.replace(/\D/g, '').slice(-9);
    if (name.length < 2) return toast('Ismni yozing', 'err');
    if (phone.length !== 9) return toast('Telefon raqamni to\'liq kiriting', 'err');
    S.other = { name, phone }; S.kind = kind; m.close(); haptic(); renderSheet();
  };
}
function askWhen() {
  const minD = new Date(Date.now() + 20 * 60000), maxD = new Date(Date.now() + 7 * 86400e3);
  const loc = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const cur = S.when ? new Date(S.when) : new Date(Math.ceil((Date.now() + 60 * 60000) / 900000) * 900000);
  const m = modal({
    title: '🕐 Qachon kerak?',
    body: `<p class="small muted" style="margin-top:0">Oldindan buyurtma: belgilangan vaqtdan 10 daqiqa oldin haydovchilarga signal boradi.</p>
      <input class="input" type="datetime-local" id="whenIn" min="${loc(minD)}" max="${loc(maxD)}" value="${loc(cur)}" step="300">`,
    foot: '<button class="btn" data-now>Hozir</button><button class="btn primary" data-ok>Tayyor</button>',
    width: 420
  });
  $('[data-now]', m).onclick = () => { S.when = null; m.close(); renderSheet(); };
  $('[data-ok]', m).onclick = () => {
    const d = new Date($('#whenIn', m).value);
    if (isNaN(d)) return toast('Vaqtni tanlang', 'err');
    if (d - Date.now() < 15 * 60000) return toast('Kamida 15 daqiqa keyingi vaqtni tanlang', 'err');
    if (d - Date.now() > 7 * 86400e3) return toast('Ko\'pi bilan 7 kun oldin buyurtma beriladi', 'err');
    S.when = d.toISOString(); m.close(); haptic(); renderSheet();
  };
}
// ---------- Do'stni taklif qilish ----------
async function loadReferral() {
  try {
    S.ref = await api('referral');
    const box = $('#refBox');
    if (box && S.view === 'profile') { box.innerHTML = refCard(); bindRef(box); }
  } catch {}
}
function refCard() {
  const r = S.ref;
  if (!r) return '<div class="ref-card"><div class="muted small">🎁 Yuklanmoqda…</div></div>';
  if (!r.enabled || !r.link) return '';
  return `<div class="ref-card">
    <div class="ref-top"><span class="ref-gift">🎁</span><div><b>Do'stlaringizni taklif qiling</b>
      <small>Do'stingizga <b>${num(r.friend_amount)} so'm</b> chegirma, u birinchi safarini qilgach — sizga <b>${num(r.inviter_amount)} so'm</b> bonus!</small></div></div>
    <div class="ref-stats"><div><b>${r.invited}</b><small>taklif qilgan</small></div><div><b>${r.rewarded}</b><small>safar qilgan</small></div><div><b>${num(r.earned)}</b><small>so'm bonus</small></div></div>
    <div class="ref-link"><span>${esc(r.link.replace('https://', ''))}</span><button class="btn sm" data-ref="copy">Nusxa</button></div>
    <button class="cta" data-ref="share">📤 Do'stlarga yuborish</button>
    ${r.promos.length ? `<div class="sec-h" style="margin-top:14px">🎟 Mening promokodlarim</div>
      <div class="plist">${r.promos.map((p) => `<div class="pitem"><span class="ic">🎟</span><span class="t"><b class="mono">${esc(p.code)}</b><small>−${num(p.amount)} so'm · ${new Date(p.expires_at).toLocaleDateString('ru-RU')} gacha</small></span></div>`).join('')}</div>
      <div class="muted small">Buyurtma berishda «🎁 Promokod» tugmasini bosing — kod o'sha yerda tayyor turadi.</div>` : ''}
  </div>`;
}
function bindRef(box) {
  const r = S.ref;
  $('[data-ref="copy"]', box)?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(r.link); toast('Havola nusxalandi'); haptic('ok'); }
    catch { toast(r.link); }
  });
  $('[data-ref="share"]', box)?.addEventListener('click', () => {
    const text = `🚕 Mudin M-Taksi — taksini xaritadan bir tugma bilan chaqiring! Shu havola orqali kirsangiz, birinchi safarga ${num(r.friend_amount)} so'm chegirma 🎁`;
    const url = 'https://t.me/share/url?url=' + encodeURIComponent(r.link) + '&text=' + encodeURIComponent(text);
    try { TG.openTelegramLink(url); } catch { window.open(url, '_blank'); }
    haptic();
  });
}
function askPromo() {
  const m = modal({
    title: '🎁 Promokod',
    body: `${(S.ref?.promos || []).length ? `<div class="muted small" style="margin-bottom:6px">Sizning promokodlaringiz:</div><div class="chips" style="margin-bottom:10px">${S.ref.promos.map((p) => `<button class="rchip" data-code="${esc(p.code)}">🎟 ${esc(p.code)} · −${num(p.amount)}</button>`).join('')}</div>` : ''}
      <input class="input" id="promoIn" maxlength="20" placeholder="Masalan: YANGI" value="${esc(S.promo?.code || '')}" style="text-transform:uppercase">`,
    foot: `${S.promo ? '<button class="btn" data-del>Olib tashlash</button>' : ''}<button class="btn primary" data-ok>Qo'llash</button>`,
    width: 380
  });
  $('[data-del]', m) && ($('[data-del]', m).onclick = () => { S.promo = null; m.close(); renderSheet(); });
  $$('[data-code]', m).forEach((b) => (b.onclick = () => { $('#promoIn', m).value = b.dataset.code; $('[data-ok]', m).click(); }));
  $('[data-ok]', m).onclick = async () => {
    const code = $('#promoIn', m).value.trim().toUpperCase();
    if (!code) return toast('Promokodni yozing', 'err');
    try {
      const r = await api('quote', 'POST', { route_id: S.routeId, pickup: S.pickup, dest: S.dest, promo: code });
      S.promo = r.promo; haptic('ok'); toast(`Promokod qabul qilindi: −${num(r.discount)} so'm`); m.close(); renderSheet();
    } catch (e) { haptic('err'); toast(e.message, 'err'); }
  };
}
async function saveFav(pt) {
  const m = modal({
    title: '⭐ Manzilni saqlash',
    body: `<div class="chips" style="margin-bottom:10px">${['Ish', 'Bozor', 'Maktab', 'Shifoxona', 'Onamning uyi'].map((x) => `<button class="rchip" data-n="${x}">${x}</button>`).join('')}</div>
      <input class="input" id="favName" maxlength="30" placeholder="Nomi">`,
    foot: '<button class="btn primary" data-ok>Saqlash</button>', width: 400
  });
  $$('[data-n]', m).forEach((b) => (b.onclick = () => { $('#favName', m).value = b.dataset.n; }));
  $('[data-ok]', m).onclick = async () => {
    const name = $('#favName', m).value.trim();
    if (!name) return toast('Nomini yozing', 'err');
    try { S.client.places = await api('places', 'POST', { name, lat: pt.lat, lng: pt.lng }); m.close(); haptic('ok'); toast(`«${name}» saqlandi`); renderSheet(); }
    catch (e) { toast(e.message, 'err'); }
  };
}

// ====================== Harakatlar ======================
function chooseDest(pt, name) {
  const r = detectRoute(S.pickup, pt);
  if (!r) { haptic('err'); return toast('Bu manzilga yo\'nalish yo\'q. Mudin, Koson yoki Qarshi tomon tanlang', 'err'); }
  S.dest = { lat: Number(pt.lat), lng: Number(pt.lng) }; S.destName = name || labelFor(pt); S.routeId = r.id;
  S.editPickup = false;
  haptic();
  show('main');
  S.map?.fit([S.pickup, S.dest], { maxZoom: 16 });
}

function bindSheet() {
  const el = $('#sheet');
  const on = (sel, fn) => $$(sel, el).forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); fn(b, e); }));
  on('[data-a="back"]', () => back());

  // Ro'yxatdan o'tish
  on('#shareBtn', () => {
    TG.requestContact((ok, res) => {
      if (!ok) return;
      const ph = res?.responseUnsafe?.contact?.phone_number;
      if (ph) { S.reg.phone = ph; $('#rPhone').value = fmtLocal(ph); }
      haptic('ok'); toast('Raqam ulashildi');
    });
  });
  on('#regNext', () => {
    const name = $('#rName').value.trim(), phone = $('#rPhone').value.replace(/\D/g, '').slice(-9);
    if (name.length < 3) return toast('Ism va familiyangizni yozing', 'err');
    if (phone.length !== 9) return toast('Telefon raqamni to\'liq kiriting', 'err');
    Object.assign(S.reg, { full_name: name, phone });
    if (S.client.registered && !S.reg.editHome) return saveProfile({ full_name: name, phone });
    S.regStep = 2; show('register');
  });
  on('#regLocate', () => useMyLocation());
  on('#regSave', () => {
    const home = S.map ? S.map.center() : S.reg.home;
    if (!home || !inRegion(home)) return toast('Uyingizni xaritada belgilang', 'err');
    saveProfile({ full_name: S.reg.full_name, phone: S.reg.phone, home, home_note: $('#rNote').value.trim() });
  });

  // Asosiy oyna
  on('[data-a="pickup"]', () => {
    S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null;
    S.map?.setView(S.pickup, Math.max(S.map.zoom, 16));
    updatePin(); renderSheet();
  });
  on('[data-a="dest"]', (b, e) => { if (e.target.closest('[data-a="clearDest"]')) return; show('dest'); });
  on('[data-a="clearDest"]', (b, e) => { e.stopPropagation(); S.dest = null; S.destName = ''; S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null; drawRoutePreview(); S.map?.setView(S.pickup); updatePin(); renderSheet(); });
  on('[data-a="home"]', () => {
    const h = homePt(); if (!h) return;
    S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null;
    S.pickup = h; S.pickupName = 'Uyim'; autoRoute();
    S.map?.setView(h, 17); updatePin(); renderSheet(); drawRoutePreview(); haptic();
  });
  on('[data-a="qstop"]', () => { const q = S.queues[S.routeId]; if (q && S.map) { S.map.setView(q.point, 17); collapseSheet?.(true); } });
  on('[data-a="locate"]', () => useMyLocation());
  on('[data-pt]', (b) => {
    const p = S.points.find((x) => String(x.id) === b.dataset.pt);
    if (p) chooseDest(p, p.name);
  });
  on('[data-fav]', (b) => {
    const p = savedPlaces().find((x) => x.id === b.dataset.fav);
    if (p) chooseDest(p, p.name);
  });
  on('[data-favdel]', async (b) => {
    try { S.client.places = await api('places/' + b.dataset.favdel, 'DELETE'); toast('O\'chirildi'); renderSheet(); } catch (e) { toast(e.message, 'err'); }
  });
  on('[data-a="favSave"]', () => saveFav(S.map ? S.map.center() : S.destDraft));
  on('[data-a="repeat"]', () => {
    const l = S.last; if (!l) return;
    const pk = { lat: l.pickup_lat, lng: l.pickup_lng };
    S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null;
    S.pickup = pk; S.pickupName = l.pickup_name || labelFor(pk); S.routeId = l.route_id; S.pax = l.passengers || 1;
    if (l.dest_lat != null) chooseDest({ lat: l.dest_lat, lng: l.dest_lng }, l.dest_name || null);
    else { S.map?.setView(pk, 16); show('main'); }
  });
  on('[data-kind]', (b) => {
    const k = b.dataset.kind;
    if (k === 'me') { S.kind = 'me'; renderSheet(); return; }
    askOther(k);
  });
  on('[data-a="whoEdit"]', () => askOther(S.kind));
  on('[data-a="when"]', () => askWhen());
  on('[data-a="promo"]', async () => { if (!S.ref) { try { S.ref = await api('referral'); } catch {} } askPromo(); });
  on('[data-a="scheduled"]', () => show('scheduled'));
  on('[data-schedcancel]', async (b) => {
    if (!(await confirmBox('Oldindan buyurtma bekor qilinsinmi?', { ok: 'Bekor qilish', danger: true }))) return;
    try { await api(`orders/${b.dataset.schedcancel}/cancel`, 'POST'); S.scheduled = S.scheduled.filter((x) => String(x.id) !== b.dataset.schedcancel); toast('Bekor qilindi'); renderSheet(); }
    catch (e) { toast(e.message, 'err'); }
  });
  on('[data-a="chat"]', () => openChat());
  on('[data-a="sos"]', () => openSos());
  on('[data-place]', (b) => { const p = placeById(b.dataset.place); if (p) chooseDest(p, p.name + ' markazi'); });
  on('[data-a="destmap"]', () => show('destmap'));
  on('[data-a="destOk"]', () => { const c = S.map ? S.map.center() : S.destDraft; chooseDest(c, labelFor(c)); });
  on('[data-route]', (b) => {
    const r = routeById(b.dataset.route);
    if (!r) return;
    haptic();
    if (r.from_place !== placeOf(S.pickup)?.id) {
      // Boshqa aholi punktidan chiqish: xaritani o'sha joyga olib boramiz
      const from = placeById(r.from_place);
      S.routeId = r.id; S.dest = null; S.destName = ''; S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null;
      S.pickup = from; S.pickupName = labelFor(from);
      S.map?.setView(from, 15);
      toast(`Chiqish joyini ${from.name}da belgilang`);
      drawRoutePreview(); updatePin(); renderSheet();
      return;
    }
    if (S.dest && placeOf(S.dest)?.id !== r.to_place) { S.dest = null; S.destName = ''; S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null; }
    S.routeId = r.id; drawRoutePreview(); updatePin(); renderSheet();
  });
  on('[data-a="paxm"]', () => { S.pax = Math.max(1, S.pax - 1); renderSheet(); });
  on('[data-a="paxp"]', () => { S.pax = Math.min(4, S.pax + 1); renderSheet(); });
  on('[data-a="note"]', () => {
    const m = modal({ title: 'Haydovchiga izoh', body: `<textarea class="input" id="noteIn" rows="3" maxlength="200" placeholder="Masalan: 2 ta katta sumka bor" style="width:100%;padding:12px;height:auto">${esc(S.comment)}</textarea>`, foot: '<button class="btn primary" data-ok>Saqlash</button>', width: 420 });
    $('[data-ok]', m).onclick = () => { S.comment = $('#noteIn', m).value.trim(); m.close(); renderSheet(); };
  });
  on('[data-a="extras"]', () => { S.showExtras = !S.showExtras; haptic(); renderSheet(); });
  on('#goBtn', (b) => order(b));

  // Buyurtma
  on('[data-a="cancel"]', async () => {
    if (!(await confirmBox('Buyurtmani bekor qilasizmi?', { ok: 'Bekor qilish', danger: true }))) return;
    try { await api(`orders/${S.order.id}/cancel`, 'POST'); haptic(); toast('Buyurtma bekor qilindi'); S.order = null; show('main'); } catch (e) { toast(e.message, 'err'); }
  });
  on('[data-a="share"]', () => {
    const o = S.order, d = o.driver || {};
    const text = `Men m-taxi'da yo'ldaman: ${d.car_color || ''} ${d.car_model || ''} ${d.car_number || ''}, haydovchi ${d.full_name || ''}`;
    try { TG.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent('https://t.me/' + (S.bot || '')) + '&text=' + encodeURIComponent(text)); } catch {}
  });

  // Baholash
  let stars = 0;
  const reasons = new Set();
  on('[data-star]', (b) => {
    stars = Number(b.dataset.star); $$('[data-star]', el).forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= stars));
    $('[data-a="rateOk"]', el).disabled = false; $('#reasons', el)?.classList.toggle('hidden', stars >= 5); haptic();
  });
  on('[data-reason]', (b) => { const r = b.dataset.reason; reasons.has(r) ? reasons.delete(r) : reasons.add(r); b.classList.toggle('on', reasons.has(r)); haptic(); });
  on('[data-a="rateOk"]', async () => {
    try {
      await api(`orders/${S.rate.id}/rate`, 'POST', { rating: stars, reasons: stars < 5 ? [...reasons] : [], comment: stars < 5 ? ($('#rateNote', el)?.value || '') : '' });
      haptic('ok'); toast('Rahmat! Bahoingiz qabul qilindi');
    } catch (e) { toast(e.message, 'err'); }
    S.rate = null; show('main');
  });
  on('[data-a="rateSkip"]', () => { S.skipRate.add(S.rate.id); S.rate = null; show('main'); });

  // Profil
  on('[data-a="editInfo"]', () => { S.reg = { full_name: S.client.full_name, phone: S.client.phone, home_note: S.client.home_note }; S.regStep = 1; show('register'); });
  on('[data-a="editHome"]', () => { S.reg = { full_name: S.client.full_name, phone: S.client.phone, home_note: S.client.home_note, home: homePt(), editHome: true }; S.regStep = 2; show('register'); });
  on('[data-a="history"]', () => show('history'));
  on('[data-theme]', (b) => { applyTheme(b.dataset.theme); haptic(); $$('[data-theme]', el).forEach((x) => x.classList.toggle('on', x === b)); });
}

async function saveProfile(data) {
  try {
    const r = await api('profile', 'PUT', data);
    const first = !S.client.registered;
    S.client = r.client;
    haptic('ok');
    toast(first ? 'Ro\'yxatdan o\'tdingiz! Endi taksi chaqirishingiz mumkin' : 'Saqlandi');
    S.regStep = 1; S.reg = {};
    drawStatic();
    if (first || data.home) {
      S.pickup = homePt(); S.pickupName = 'Uyim'; S.editPickup = true; autoRoute();
      S.map?.setView(S.pickup, 16);
    }
    show(first ? 'main' : 'profile');
  } catch (e) { haptic('err'); toast(e.message, 'err'); }
}

async function order(btn) {
  const r = routeById(S.routeId);
  if (!r || !S.pickup) return;
  btn.disabled = true;
  try {
    const res = await api('orders', 'POST', {
      route_id: r.id, pickup: S.pickup, pickup_name: S.pickupName, dest: S.dest, dest_name: S.dest ? S.destName : '',
      pax: S.pax, comment: S.comment,
      kind: S.kind === 'parcel' ? 'parcel' : 'ride', other: S.kind !== 'me' ? S.other : null,
      scheduled_at: S.when, promo: S.promo?.code || ''
    });
    haptic('ok');
    S.comment = ''; S.promo = null; S.kind = 'me'; S.other = { name: '', phone: '' }; S.showExtras = false; S.usage[r.id] = (S.usage[r.id] || 0) + 1;
    if (res.order.status === 'scheduled') {
      S.scheduled = [...S.scheduled, res.order].sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
      toast(`Oldindan buyurtma qabul qilindi: ${whenLabel(S.when)}`);
      S.when = null; btn.disabled = false;
      S.dest = null; S.destName = ''; S.editPickup = true;
      show('scheduled');
      return;
    }
    S.order = { ...res.order, offered: res.sent, driver: null, messages: [] };
    S.chatSeen = 0;
    show('order');
    if (res.order.status === 'queued') loop(true);
  } catch (e) {
    haptic('err'); toast(e.message, 'err'); btn.disabled = false;
    if (e.status === 409) loop(true);
  }
}

// ====================== Yangilanib turish ======================
async function loop(force) {
  if (!S.client || !S.client.registered || document.hidden) return;
  S.tick++;
  const active = !!S.order;
  if (!force && !active && S.tick % 4) return;
  try {
    const q = S.pickup ? `?lat=${S.pickup.lat}&lng=${S.pickup.lng}` : '';
    const st = await api('state' + q);
    const prev = S.order;
    S.order = st.order;
    S.cars = st.cars || [];
    if (st.queues) {
      const sel = S.routeId && S.queues[S.routeId];
      const changedQ = JSON.stringify(sel) !== JSON.stringify(st.queues[S.routeId]);
      S.queues = st.queues;
      if (changedQ && S.view === 'main') renderSheet();
    }
    if (st.scheduled) {
      const before = S.scheduled.length;
      S.scheduled = st.scheduled;
      if (S.view === 'scheduled' || (S.view === 'main' && before !== S.scheduled.length)) renderSheet();
    }
    // Yangi chat xabarlari
    const newMsgs = (st.order?.messages || []).filter((m) => m.sender === 'driver' && m.id > S.chatSeen && !(prev?.messages || []).some((x) => x.id === m.id));
    if (newMsgs.length && !S.chat?.isConnected) { haptic('ok'); toast('💬 Haydovchi: ' + newMsgs[newMsgs.length - 1].text); }
    refreshChat();
    if (st.order) {
      const changed = !prev || prev.id !== st.order.id || prev.status !== st.order.status || prev.driver_id !== st.order.driver_id;
      if (changed && prev && prev.status !== st.order.status) { haptic('ok'); if (st.order.status === 'accepted') toast('Haydovchi topildi! 🚕'); if (st.order.status === 'arrived') toast('Haydovchi yetib keldi!'); if (st.order.status === 'ontrip' && prev.status === 'queued') toast('Mashina yo\'lga chiqdi! 🛣'); }
      if (prev && prev.id === st.order.id && st.order.status === 'queued' && !prev.driver_id && st.order.driver_id) { haptic('ok'); toast('Joyingiz mashinaga biriktirildi! 🚏'); }
      if (S.view !== 'order' && ['main', 'rate', 'dest', 'destmap', 'scheduled'].includes(S.view)) show('order');
      else if (S.view === 'order') {
        if (changed) { clearTrip(); renderOrderMap(true); } else renderOrderMap(false);
        renderSheet();
      }
    } else if (prev) {
      // Buyurtma yakunlandi yoki bekor qilindi
      if (st.rate && !S.skipRate.has(st.rate.id)) { S.rate = st.rate; show('rate'); }
      else { if (S.view === 'order') toast('Buyurtma yopildi'); show('main'); }
    } else {
      if (st.rate && !S.skipRate.has(st.rate.id) && S.view === 'main' && !S.rate) { S.rate = st.rate; show('rate'); }
      if (S.view === 'main') drawCars();
    }
  } catch (e) {
    if (e.status === 401) fatal(e.message);
  }
}

init();
