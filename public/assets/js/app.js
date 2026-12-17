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
  order: null, rate: null, cars: [], skipRate: new Set(),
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
function detectRoute(pickup, dest) {
  const f = placeOf(pickup), t = dest ? placeOf(dest) : f;
  return S.routes.find((r) => r.from_place === f?.id && r.to_place === t?.id) || null;
}

// Joylashuvni aniqlash: Telegram LocationManager, bo'lmasa brauzer GPS
function locate() {
  return new Promise((resolve, reject) => {
    const viaBrowser = () => {
      if (!navigator.geolocation) return reject(new Error('Joylashuvni aniqlab bo\'lmadi'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => reject(new Error('Joylashuvga ruxsat berilmadi. Xaritani surib belgilang')),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
      );
    };
    const LM = TG && TG.LocationManager;
    if (LM && TG.isVersionAtLeast && TG.isVersionAtLeast('8.0')) {
      try {
        LM.init(() => {
          if (!LM.isLocationAvailable) return viaBrowser();
          LM.getLocation((d) => (d ? resolve({ lat: d.latitude, lng: d.longitude }) : viaBrowser()));
        });
        return;
      } catch { /* brauzer orqali */ }
    }
    viaBrowser();
  });
}

// ====================== Ishga tushirish ======================
async function init() {
  if (!INIT) return outside();
  try {
    TG.ready(); TG.expand();
    TG.disableVerticalSwipes && TG.disableVerticalSwipes();
    TG.setHeaderColor && TG.setHeaderColor('#f7f4ec');
    TG.setBackgroundColor && TG.setBackgroundColor('#f7f4ec');
    TG.BackButton.onClick(() => back());
  } catch {}
  let b;
  try { b = await api('boot'); } catch (e) { return fatal(e.message); }
  Object.assign(S, { client: b.client, routes: b.routes, places: b.places, points: b.points, support: b.support || {}, bot: b.bot, cars: b.cars || [], order: b.order, rate: b.rate });
  $('#app').innerHTML = `
    <div id="map"></div>
    <div class="topbar">
      <button class="fab" id="meBtn" aria-label="Profil">${icon('user')}</button>
      <div class="brand-pill"><span class="logo-mark"><span>m</span></span>m<b>·</b>taxi</div>
      <button class="fab" id="histBtn" aria-label="Buyurtmalar">${icon('history')}</button>
    </div>
    <div class="sheet" id="sheet"></div>`;
  new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-h', $('#sheet').offsetHeight + 'px')).observe($('#sheet'));
  $('#meBtn').onclick = () => S.client.registered && show('profile');
  $('#histBtn').onclick = () => S.client.registered && show('history');

  const start = homePt() || MUDIN;
  S.pickup = start; S.pickupName = labelFor(start);
  S.routeId = (S.routes.find((r) => r.from_place === placeOf(start)?.id) || S.routes[0] || {}).id;
  // Xarita kutilmaydi: panel darhol chiqadi, xarita yuklangach belgilar chiziladi
  mountMap(start).then(() => {
    drawStatic(); drawCars?.();
    updatePin();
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
    center, zoom: 15, controls: ['zoom', '3d', 'locate'],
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
  if (mode === 'pickup') setPinText(S.pickupName || 'Shu yerdan', 'Chiqish joyi');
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
    onClick: () => { if (S.view === 'main') chooseDest(p, p.name); }
  }));
  S.mk.home?.remove();
  const h = homePt();
  S.mk.home = h ? S.map.marker(h, { html: YM.MK.home('Uyim', true), z: 30 }) : null;
}
function drawCars() {
  if (!S.map) return;
  S.mk.cars.forEach((m) => m.remove());
  S.mk.cars = S.view === 'order' ? [] : S.cars.map((c) => S.map.marker(c, { html: YM.MK.car(), z: 15 }));
}
function clearTrip() {
  ['pickup', 'dest', 'driver', 'search'].forEach((k) => { S.mk[k]?.remove(); S.mk[k] = null; });
  S.line?.remove(); S.line = null; S.routeKey = ''; S.routeInfo = null; S.routeFrom = null;
  if (S.mk.home) S.mk.home.el.style.display = '';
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

async function useMyLocation() {
  try {
    const p = await locate();
    if (!inRegion(p)) return toast('Siz Qashqadaryo viloyatidan tashqaridasiz', 'err');
    haptic();
    if (pinMode() === 'home') { S.reg.home = p; }
    else if (S.view === 'main') { S.editPickup = true; S.mk.pickup?.remove(); S.mk.pickup = null; S.pickup = p; S.pickupName = labelFor(p); autoRoute(); renderSheet(); }
    S.map?.setView(p, 17);
    S.mk.me ? S.mk.me.set(p) : (S.mk.me = S.map?.marker(p, { html: YM.MK.me(), z: 10 }));
    updatePin();
  } catch (e) { toast(e.message, 'err'); }
}

// ====================== Ko'rinishlar ======================
function show(view) {
  const prev = S.view;
  S.view = view;
  try { ['main', 'order', 'register', 'rate'].includes(view) ? TG.BackButton.hide() : TG.BackButton.show(); } catch {}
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
  else if (v === 'profile') el.innerHTML = profileView();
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
function mainView() {
  const r = routeById(S.routeId);
  const pickPlace = placeOf(S.pickup)?.id;
  const est = r ? estimate(r, S.pickup, S.dest) : null;
  const toPlace = r ? r.to_place : null;
  const destChips = S.points.filter((p) => pointPlace(p) === toPlace).slice(0, 8);
  const h = homePt();
  const ri = S.routeInfo && S.dest ? S.routeInfo : null;
  return `
    <div class="addr">
      <button class="addr-row" data-a="pickup"><span class="dot"></span><span class="t"><small>Qayerdan</small><b>${esc(S.pickupName || 'Xaritada belgilang')}</b></span>${S.editPickup ? '' : `<span class="go">${icon('edit')}</span>`}</button>
      <button class="addr-row" data-a="dest"><span class="sq"></span><span class="t"><small>Qayerga</small><b class="${S.dest ? '' : 'ph'}">${esc(S.dest ? S.destName : 'Qayerga borasiz?')}</b></span>${S.dest ? `<span class="go" data-a="clearDest">${icon('x')}</span>` : `<span class="go">${icon('search')}</span>`}</button>
    </div>
    <div class="quick">
      ${h ? `<button class="qchip home ${S.editPickup && km(h, S.pickup) < 0.08 ? 'on' : ''}" data-a="home">${icon('home')} Uyim</button>` : ''}
      <button class="qchip" data-a="locate">${icon('nav')} Men turgan joy</button>
      ${destChips.map((p) => `<button class="qchip" data-pt="${p.id}">${KIND_EMOJI[p.kind] || '📍'} ${esc(p.name)}</button>`).join('')}
    </div>
    <div class="tariffs">${S.routes.map((x) => {
      const e = estimate(x, x.from_place === pickPlace ? S.pickup : placeById(x.from_place), x.id === S.routeId ? S.dest : null);
      const ok = x.from_place === pickPlace;
      return `<button class="tariff ${x.id === S.routeId ? 'on' : ''} ${ok ? '' : 'off'}" data-route="${x.id}">
        <div class="ico">${ROUTE_ICON(x)}</div><div class="nm">${esc(x.name)}</div>
        <div class="pr">${e.from ? `${num(e.price)} <small>dan</small>` : `${num(e.price)} <small>so'm</small>`}</div></button>`;
    }).join('')}</div>
    ${ri ? `<div class="route-info"><span>${icon('route')} ${ri.km.toFixed(1)} km</span>${ri.min ? `<span>${icon('clock')} ~${ri.min} daqiqa yo'l</span>` : ''}</div>` : ''}
    <div class="opts">
      <div class="pax"><button data-a="paxm">−</button><span>${S.pax} kishi</span><button data-a="paxp">+</button></div>
      <button class="note-btn" data-a="note">${S.comment ? '💬 ' + esc(S.comment) : '💬 Haydovchiga izoh'}</button>
    </div>
    <button class="cta" id="goBtn" ${r && r.from_place === pickPlace ? '' : 'disabled'}><span>Haydovchi qidirish</span><span class="p">${est ? (est.from ? num(est.price) + ' dan' : som(est.price)) : ''}</span></button>`;
}

function destListView() {
  const r = routeById(S.routeId);
  const toPlace = r ? r.to_place : null;
  const sorted = [...S.points].sort((a, b) => (pointPlace(b) === toPlace) - (pointPlace(a) === toPlace) || a.name.localeCompare(b.name));
  return `<div class="sheet-head"><h2>Qayerga borasiz?</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <div class="plist">
      <button class="pitem" data-a="destmap"><span class="ic">🗺</span><span class="t"><b>Xaritadan tanlash</b><small>Manzilni xaritada belgilang</small></span></button>
      ${S.places.filter((p) => p.id !== placeOf(S.pickup)?.id).map((p) => `<button class="pitem" data-place="${p.id}"><span class="ic">🏙</span><span class="t"><b>${esc(p.name)}</b><small>Markaz</small></span></button>`).join('')}
      ${sorted.map((p) => `<button class="pitem" data-pt="${p.id}"><span class="ic">${KIND_EMOJI[p.kind] || '📍'}</span><span class="t"><b>${esc(p.name)}</b><small>${esc(POINT_KINDS[p.kind] || '')}${placeById(pointPlace(p)) ? ' · ' + esc(placeById(pointPlace(p)).name) : ''}${p.note ? ' · ' + esc(p.note) : ''}</small></span></button>`).join('')}
    </div>`;
}
function destMapView() {
  return `<div class="sheet-head"><h2>Manzilni belgilang</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
    <p class="lead">Xaritani suring — qora pin borish joyingiz ustida tursin. Bekat belgisini bossangiz ham bo'ladi.</p>
    <div class="addr"><div class="addr-row"><span class="sq"></span><span class="t"><small>Qayerga</small><b>${esc(S.destDraftName || '')}</b></span></div></div>
    <button class="cta dark" data-a="destOk">${icon('check')} Tayyor</button>`;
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
      <div class="r"><span>Narx (naqd)</span><b>${som(o.price)}</b></div>
      <div class="r"><span>Yo'lovchilar</span><b>${o.passengers} kishi</b></div>
    </div>`;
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
    arrived: `<div class="eta"><div><h2>Haydovchi yetib keldi!</h2><div class="muted small">Iltimos, chiqing — sizni kutmoqda</div></div><span class="big">📍</span></div>`,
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
      ${o.status !== 'ontrip' ? `<button class="cta red" data-a="cancel">Bekor qilish</button>` : `<button class="cta ghost" data-a="share">${icon('send')} Ulashish</button>`}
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
  if (d) S.mk.driver ? S.mk.driver.set(d) : (S.mk.driver = S.map.marker(d, { html: YM.MK.car(), z: 50 }));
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
    ${S.support.support_phone || S.support.support_username ? `<div class="summary"><div class="r"><span>Dispetcher</span><b>
      ${S.support.support_phone ? `<a href="tel:+998${esc(S.support.support_phone)}">${fmtPhone(S.support.support_phone)}</a>` : ''}
      ${S.support.support_username ? `<a href="https://t.me/${esc(S.support.support_username)}">@${esc(S.support.support_username)}</a>` : ''}</b></div></div>` : ''}`;
}

async function historyView() {
  const STAT = { searching: '🔎 Qidirilmoqda', accepted: '🚕 Yo\'lda', arrived: '📍 Yetib kelgan', ontrip: '🛣 Safarda', done: '✅ Yakunlangan', cancelled: '❌ Bekor qilingan', expired: '⌛ Topilmagan' };
  try {
    const list = await api('history');
    if (S.view !== 'history') return;
    $('#sheet').innerHTML = `<div class="sheet-head"><h2>Buyurtmalarim</h2><button class="xbtn" data-a="back">${icon('x')}</button></div>
      <div class="plist">${list.length ? list.map((o) => `<div class="pitem"><span class="ic">${ROUTE_ICON(routeById(o.route_id) || {})}</span>
        <span class="t"><b>${esc(routeById(o.route_id)?.name || o.route_id)} · ${som(o.price)}</b>
        <small>${fmtDT(o.created_at)} · ${STAT[o.status] || o.status}${o.drivers ? ' · ' + esc(o.drivers.full_name) : ''}${o.rating ? ' · ' + '⭐'.repeat(o.rating) : ''}</small></span></div>`).join('')
        : '<div class="empty muted" style="padding:24px;text-align:center">Hali buyurtmalar yo\'q</div>'}</div>`;
    bindSheet();
  } catch (e) { toast(e.message, 'err'); }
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
  on('[data-a="locate"]', () => useMyLocation());
  on('[data-pt]', (b) => {
    const p = S.points.find((x) => String(x.id) === b.dataset.pt);
    if (p) chooseDest(p, p.name);
  });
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
  on('[data-star]', (b) => { stars = Number(b.dataset.star); $$('[data-star]', el).forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= stars)); $('[data-a="rateOk"]', el).disabled = false; haptic(); });
  on('[data-a="rateOk"]', async () => {
    try { await api(`orders/${S.rate.id}/rate`, 'POST', { rating: stars }); haptic('ok'); toast('Rahmat! Bahoingiz qabul qilindi'); } catch (e) { toast(e.message, 'err'); }
    S.rate = null; show('main');
  });
  on('[data-a="rateSkip"]', () => { S.skipRate.add(S.rate.id); S.rate = null; show('main'); });

  // Profil
  on('[data-a="editInfo"]', () => { S.reg = { full_name: S.client.full_name, phone: S.client.phone, home_note: S.client.home_note }; S.regStep = 1; show('register'); });
  on('[data-a="editHome"]', () => { S.reg = { full_name: S.client.full_name, phone: S.client.phone, home_note: S.client.home_note, home: homePt(), editHome: true }; S.regStep = 2; show('register'); });
  on('[data-a="history"]', () => show('history'));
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
      pax: S.pax, comment: S.comment
    });
    haptic('ok');
    S.order = { ...res.order, offered: res.sent, driver: null };
    S.comment = '';
    show('order');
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
    if (st.order) {
      const changed = !prev || prev.id !== st.order.id || prev.status !== st.order.status;
      if (changed && prev && prev.status !== st.order.status) { haptic('ok'); if (st.order.status === 'accepted') toast('Haydovchi topildi! 🚕'); if (st.order.status === 'arrived') toast('Haydovchi yetib keldi!'); }
      if (S.view !== 'order' && ['main', 'rate', 'dest', 'destmap'].includes(S.view)) show('order');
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
