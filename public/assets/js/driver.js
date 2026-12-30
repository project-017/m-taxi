// m-taxi — haydovchi kabineti
const TOKEN = 'mtaxi_driver';
const api = makeApi('/api/driver/', TOKEN, () => { stopAll(); renderLogin(); });
const S = {
  data: null, tab: 'home', sig: '', seen: new Set(), takenSeen: null, gps: 'wait', me: null, lastSent: null, watchId: null,
  poll: null, trip: null, wake: null, audio: null, busy: false,
  dmap: null, dlayers: { homes: [], points: [], offers: [], me: null, order: [] }, mapData: null, mapDataAt: 0,
  alert: null, ring: null, chat: null, chatSeen: null
};

// ====================== Kirish ======================
function renderLogin() {
  $('#app').innerHTML = `
  <div class="auth"><form class="auth-card" id="lf">
    ${logoHTML('Haydovchi kabineti')}
    <h1>Xush kelibsiz!</h1>
    <p class="muted small" style="margin:0">Dispetcher bergan login va parol bilan kiring</p>
    <div class="stack">
      <div class="field"><label>Login</label><input class="input" name="login" autocomplete="username" autocapitalize="none" required></div>
      <div class="field"><label>Parol</label><input class="input" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn primary lg block">Kirish</button>
    </div>
  </form></div>`;
  $('#lf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api('login', 'POST', { login: f.get('login'), password: f.get('password') });
      store(TOKEN, r.token);
      start();
    } catch (err) { toast(err.message, 'err'); }
  };
}

// ====================== Ishga tushirish ======================
// ====================== Bildirishnomalar (Web Push) ======================
// Sayt yopiq yoki telefon qulflangan bo'lsa ham yangi buyurtma xabari keladi.
// iPhone'da faqat sayt «Asosiy ekranga» qo'shilgan va o'sha belgidan ochilgan bo'lsa ishlaydi (iOS 16.4+).
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function pushStatus() {
  if (!pushSupported()) return IOS && !STANDALONE ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && S.pushOk) return 'on';
  return 'off';
}
const b64u = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
async function swReg() {
  if (!('serviceWorker' in navigator)) return null;
  S.swReg ||= await navigator.serviceWorker.register('/driver/sw.js', { scope: '/driver/' });
  return S.swReg;
}
// ask=true — foydalanuvchi tugmani bosgan (ruxsat oynasi faqat shunda chiqadi)
async function enablePush(ask) {
  if (!pushSupported()) return false;
  if (Notification.permission !== 'granted') {
    if (!ask) return false;
    const r = await Notification.requestPermission();
    if (r !== 'granted') { render(true); return false; }
  }
  const reg = await swReg();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { key } = await api('push/key');
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
  }
  await api('push/subscribe', 'POST', { subscription: sub.toJSON() });
  S.pushOk = true;
  return true;
}
function pushAlert() {
  const st = pushStatus();
  if (st === 'on' || st === 'unsupported' || store('mtaxi_push_hide') === st) return '';
  const hide = `<button class="btn sm ghost" data-pushhide="${st}">Keyinroq</button>`;
  if (st === 'ios-install') return `<div class="alert yellow">🔔<div><b>Buyurtma xabarlari sayt yopiq bo'lganda ham kelishi uchun</b> saytni asosiy ekranga qo'shing: Safari'da pastdagi <b>Ulashish ⬆️</b> → <b>«Asosiy ekranga»</b>. So'ng kabinetni o'sha belgidan oching va bildirishnomalarni yoqing.<div class="row" style="margin-top:8px">${hide}</div></div></div>`;
  if (st === 'denied') return `<div class="alert red">🔕<div><b>Bildirishnomalar taqiqlangan.</b> Sayt yopiq bo'lsa buyurtma xabari kelmaydi. ${IOS ? 'iPhone <b>Sozlamalar</b> → <b>Bildirishnomalar</b> → <b>m-taxi</b> → «Ruxsat berish»' : 'Chrome\'da manzil satri chapidagi <b>🔒</b> → <b>Ruxsatlar</b> → <b>Bildirishnomalar: Ruxsat berish</b>'}, so'ng sahifani yangilang.<div class="row" style="margin-top:8px">${hide}</div></div></div>`;
  return `<div class="alert yellow">🔔<div><b>Bildirishnomalarni yoqing</b> — sayt yopiq yoki telefon qulflangan bo'lsa ham yangi buyurtma kelganda ovozli xabar chiqadi.<div class="row" style="gap:8px;margin-top:8px"><button class="btn sm primary" data-pushon>🔔 Yoqish</button>${hide}</div></div></div>`;
}
function bindPush() {
  $$('[data-pushon]').forEach((b) => (b.onclick = async () => {
    try { if (await enablePush(true)) { toast('🔔 Bildirishnomalar yoqildi'); api('push/test', 'POST').catch(() => {}); } else if (Notification.permission === 'denied') toast('Ruxsat berilmadi', 'err'); }
    catch (e) { toast('Yoqib bo\'lmadi: ' + e.message, 'err'); }
    render(true);
  }));
  $$('[data-pushhide]').forEach((b) => (b.onclick = () => { store('mtaxi_push_hide', b.dataset.pushhide); render(true); }));
  $$('[data-pushtest]').forEach((b) => (b.onclick = async () => {
    try { if (!(await enablePush(true))) return toast('Avval bildirishnomaga ruxsat bering', 'err'); await api('push/test', 'POST'); toast('Sinov xabari yuborildi. Bir necha soniyada chiqadi'); }
    catch (e) { toast(e.message, 'err'); }
    render(true);
  }));
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'push-open' && store(TOKEN)) refresh(); });

function start() {
  S.sig = '';
  swReg().then(() => enablePush(false)).then(() => render(true)).catch(() => {});
  refresh();
  S.poll = setInterval(refresh, 5000);
  S.waitTimer ||= setInterval(tickWait, 1000);
  startGps();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && store(TOKEN)) refresh(); });
}
function stopAll() {
  clearInterval(S.poll); clearInterval(S.gpsBeat); S.gpsBeat = null;
  if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId);
  S.watchId = null; S.data = null;
  closeSignal();
  destroyTripMap(); destroyDriverMap();
  releaseWake();
}

async function refresh() {
  if (S.busy) return;
  try {
    const d = await api('poll');
    const first = !S.data;
    const fresh = d.offers.filter((o) => !S.seen.has(o.id));
    d.offers.forEach((o) => S.seen.add(o.id));
    // Boshqa haydovchi qabul qilgan buyurtmalar haqida xabar
    if (!S.takenSeen) S.takenSeen = new Set(d.taken.map((t) => t.id));
    for (const t of d.taken) {
      if (S.takenSeen.has(t.id)) continue;
      S.takenSeen.add(t.id);
      toast(`🚕 #${t.id} buyurtmani ${t.driver} (${t.car_number}) qabul qildi`, 'info');
    }
    // Mijozdan yangi chat xabarlari
    const msgs = d.current?.messages || [];
    const lastId = msgs.reduce((m, x) => Math.max(m, x.id), 0);
    if (S.chatSeen == null || S.chatOrder !== d.current?.id) { S.chatSeen = lastId; S.chatOrder = d.current?.id; }
    const incoming = msgs.filter((x) => x.sender === 'client' && x.id > S.chatSeen);
    if (incoming.length && !S.chat?.isConnected) { beep(); navigator.vibrate?.([150, 80, 150]); toast('💬 Mijoz: ' + incoming[incoming.length - 1].text, 'info'); }
    const qIds = (d.queue?.mine?.passengers || []).map((p) => p.id);
    if (S.qIds && d.queue?.mine?.status === 'waiting' && qIds.some((id) => !S.qIds.includes(id))) {
      beep(true); navigator.vibrate?.([200, 100, 200]); toast('🚏 Yangi yo\'lovchi joy band qildi!', 'info');
    }
    if (S.qFull === false && d.queue?.mine?.free === 0) { beep(true); toast('✅ Mashina to\'ldi! Jo\'nashingiz mumkin', 'info'); }
    S.qIds = qIds; S.qFull = d.queue?.mine ? d.queue.mine.free === 0 : null;
    S.data = d;
    if (S.chat?.isConnected) refreshChat(); else S.chat = null;
    S.newIds = new Set(fresh.map((o) => o.id));
    if (S.alert && !d.offers.some((o) => o.id === S.alert.id)) closeSignal();
    if (!first && fresh.length && !d.current) openSignal(fresh[0]);
    d.driver.status === 'offline' ? releaseWake() : keepAwake();
    render();
  } catch (e) {
    if (e.status === 403) { store(TOKEN, null); stopAll(); renderLogin(); toast(e.message, 'err'); }
  }
}

// ====================== GPS ======================
// • Vaqtinchalik xato (signal sust, vaqt tugadi) GPS'ni «o'chiq» qilmaydi — faqat ruxsat berilmasa.
// • Aniq (GPS) joylashuv kelmasa, taxminiy (tarmoq) joylashuv ham qabul qilinadi.
// • Mashina joyida tursa ham har daqiqada joylashuv serverga qayta yuboriladi (eskirib qolmasin).
// • Ilova orqa fondan qaytganda kuzatuv qayta ishga tushadi (iPhone uni to'xtatib qo'yadi).
function setGps(state) {
  if (S.gps === state) return;
  S.gps = state;
  if (S.tab === 'map') { const chip = $('.dmap-top .gps'); if (chip) chip.outerHTML = gpsChip(); }
  else render(true);
}
function startGps() {
  if (!navigator.geolocation) { S.gpsErr = 'unsupported'; setGps('bad'); return; }
  if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId);
  S.watchId = navigator.geolocation.watchPosition(onPos, onGpsErr, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  // Birinchi joylashuvni tezroq olish: taxminiy joylashuv ham bo'laveradi
  navigator.geolocation.getCurrentPosition(onPos, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 });
  S.gpsBeat ||= setInterval(gpsHeartbeat, 20000);
}
function onGpsErr(e) {
  if (e && e.code === 1) { S.gpsErr = 'denied'; setGps('bad'); return; }
  // Vaqt tugadi / signal yo'q — oxirgi joylashuv 3 daqiqadan eski bo'lsa ogohlantiramiz, kuzatuv davom etadi
  S.gpsErr = 'weak';
  if (!S.me || Date.now() - (S.meAt || 0) > 180000) {
    navigator.geolocation.getCurrentPosition(onPos, () => setGps('weak'), { enableHighAccuracy: false, maximumAge: 120000, timeout: 15000 });
  }
}
// Foydalanuvchi tugmani bossa — ruxsatni qayta so'rash
function retryGps() {
  if (!navigator.geolocation) return toast('Bu brauzer joylashuvni qo\'llab-quvvatlamaydi', 'err');
  toast('Joylashuv aniqlanmoqda…', 'info');
  navigator.geolocation.getCurrentPosition((p) => { onPos(p); startGps(); toast('📍 Joylashuv aniqlandi'); }, (e) => {
    if (e.code === 1) { S.gpsErr = 'denied'; setGps('bad'); gpsHelp(); }
    else toast('Joylashuv aniqlanmadi. Ochiq joyga chiqib, qayta urinib ko\'ring', 'err');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function gpsHelp() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const tg = /Telegram/i.test(navigator.userAgent) || !!window.TelegramWebviewProxy;
  modal({
    title: '📍 Joylashuvga ruxsat bering',
    body: `<p style="margin-top:0">Buyurtma va navbat ishlashi uchun saytga joylashuv ruxsati kerak.</p>
      ${tg ? '<div class="alert yellow" style="margin-bottom:10px">Sayt Telegram ichida ochilgan. Yuqoridagi «⋯» → «Brauzerda ochish» (Safari / Chrome) ni bosing.</div>' : ''}
      ${ios ? `<ol style="padding-left:18px;margin:0;line-height:1.6">
        <li>iPhone <b>Sozlamalar</b> → <b>Maxfiylik</b> → <b>Joylashuv xizmatlari</b> yoqilgan bo'lsin</li>
        <li>Shu ro'yxatda <b>Safari veb-saytlar</b> → <b>Ilova ishlatilayotganda</b> va <b>Aniq joylashuv</b> yoqilsin</li>
        <li>Safari'da manzil satri yonidagi <b>aA</b> → <b>Veb-sayt sozlamalari</b> → <b>Joylashuv: Ruxsat berish</b></li></ol>`
      : `<ol style="padding-left:18px;margin:0;line-height:1.6">
        <li>Telefonda <b>Joylashuv (GPS)</b> yoqilgan bo'lsin (yuqoridan pastga suring)</li>
        <li>Chrome'da manzil satri chapidagi <b>🔒 qulf</b> → <b>Ruxsatlar</b> → <b>Joylashuv: Ruxsat berish</b></li>
        <li>Sahifani yangilang</li></ol>`}`,
    foot: '<button class="btn primary" data-close>Tushunarli</button>'
  });
}
function sendLocation(pt, force) {
  const busy = S.data?.driver.status === 'busy' || !!S.data?.queue?.mine;
  const L = S.lastSent;
  const moved = L ? YM.km(L, pt) : Infinity;
  if (!force && L && Date.now() - L.t < (busy ? 8000 : 30000) && moved < (busy ? 0.03 : 0.08)) return null;
  S.lastSent = { ...pt, t: Date.now() };
  return api('location', 'POST', pt).then((r) => { if (r?.left_queue) { toast('Bekatdan uzoqlashganingiz uchun navbatdan chiqdingiz', 'err'); refresh(); } return r; }).catch(() => null);
}
// Mashina joyida turganda ham joylashuv eskirmasin: har 60 soniyada qayta yuboriladi
function gpsHeartbeat() {
  if (!S.me || document.hidden || !store(TOKEN)) return;
  if (S.data?.driver.status === 'offline' && !S.data?.queue?.mine) return;
  if (Date.now() - (S.meAt || 0) > 5 * 60000) return; // juda eski joylashuvni yubormaymiz
  if (!S.lastSent || Date.now() - S.lastSent.t > 60000) sendLocation(S.me, true);
}
async function onPos(p) {
  const pt = { lat: p.coords.latitude, lng: p.coords.longitude };
  const acc = p.coords.accuracy || 0;
  // Juda noaniq (3 km dan katta xatolik) joylashuv aniqrog'ini almashtirmaydi
  if (acc > 3000 && S.me && S.meAcc < acc && Date.now() - (S.meAt || 0) < 120000) return;
  const prev = S.me;
  if (Number.isFinite(p.coords.heading) && p.coords.speed > 1) S.heading = p.coords.heading;
  else if (prev && YM.km(prev, pt) > 0.015) S.heading = carBearing(prev, pt);
  S.me = pt; S.meAt = Date.now(); S.meAcc = acc; S.gpsErr = '';
  setGps('ok');
  moveMe(pt);
  sendLocation(pt);
}
const carBearing = (a, b) => {
  const r = Math.PI / 180, dl = (b.lng - a.lng) * r;
  const y = Math.sin(dl) * Math.cos(b.lat * r), x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
};
// Xaritalardagi «men» belgisini yangilash
function moveMe(pt) {
  const rot = (mk) => { const el = mk?.el?.querySelector('.mk-car'); if (el && S.heading != null) el.style.setProperty('--rot', S.heading + 'deg'); };
  // Buyurtma xaritasi
  const t = S.trip;
  if (t?.map) {
    if (t.me) t.me.set(pt); else t.me = t.map.marker(pt, { html: YM.MK.car(), z: 8 });
    rot(t.me);
    if (t.eta?.real && t.eta.cum) {
      const pr = navProgress(t.eta, pt);
      // Yo'ldan 70 m dan ko'p chiqib ketsa — marshrut qayta hisoblanadi (ko'pi bilan 12 soniyada bir)
      if (pr.off > 0.07 && Date.now() - (t.routedAt || 0) > 12000) drawTripRoute(t, pt);
      else {
        t.prog = pr;
        t.line?.set([pt, ...t.eta.points.slice(pr.i + 1)]); // o'tilgan qism o'chadi
        renderNav(t);
      }
      if (t.follow) { t.autoMove = true; t.map.setView(pt, Math.max(t.map.zoom || 16, 16), 300); setTimeout(() => (t.autoMove = false), 700); }
    } else if (!t.routeFrom || YM.km(t.routeFrom, pt) > 0.3) drawTripRoute(t, pt);
  }
  // Xarita bo'limi
  if (S.dmap) {
    if (S.dlayers.me) S.dlayers.me.set(pt); else S.dlayers.me = S.dmap.marker(pt, { html: YM.MK.car(), z: 9 });
    rot(S.dlayers.me);
    const go = (z) => { S.autoMove = true; S.dmap.setView(pt, z); setTimeout(() => (S.autoMove = false), 900); };
    if (S.follow) go(Math.max(S.dmap.zoom || 15, 15));
    else if (!S.dmapCentered) { S.dmapCentered = true; go(15); }
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && store(TOKEN) && S.data) startGps(); });

// Ekran o'chib qolmasligi (liniyada bo'lganda)
async function keepAwake() { try { if (!S.wake && navigator.wakeLock) { S.wake = await navigator.wakeLock.request('screen'); S.wake.onrelease = () => (S.wake = null); } } catch {} }
function releaseWake() { try { S.wake?.release(); } catch {} S.wake = null; }

function beep(loud) {
  try {
    S.audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = S.audio, t = ctx.currentTime;
    (loud ? [0, 0.18, 0.36] : [0, 0.22]).forEach((dt, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = loud ? 'square' : 'sine'; o.frequency.value = loud ? (i % 2 ? 1175 : 880) : 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(loud ? 0.25 : 0.4, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.16);
      o.start(t + dt); o.stop(t + dt + 0.18);
    });
  } catch {}
}

// ====================== Yangi buyurtma signali ======================
function openSignal(o) {
  closeSignal();
  S.alert = o;
  const el = document.createElement('div');
  el.className = 'signal';
  el.innerHTML = `<div class="signal-card">
      <div class="signal-head"><span class="bell">🔔</span><div><div class="tiny">YANGI BUYURTMA · #${o.id}</div><b>${esc(routeName(o.route_id))}</b></div><button class="xb" data-x>${icon('x')}</button></div>
      <div class="signal-map" id="sigMap"></div>
      <div class="signal-price">${num(o.price)} <small>so'm</small></div>
      ${orderTags(o)}
      <div class="offer-meta">
        <span>${icon('pin')}${o.to_client_km != null ? `Sizdan ${o.to_client_km} km` : 'Masofa noma\'lum'}</span>
        <span>${icon('users')}${o.passengers} kishi</span>
        ${Number(o.distance_km) ? `<span>${icon('route')}${o.distance_km} km yo'l</span>` : ''}
      </div>
      <div class="signal-addr">
        <div><i class="a"></i><span><small>Qayerdan</small><b>${esc(o.pickup_name || 'Xaritadagi nuqta')}${o.at_home ? ' <em class="home-tag">🏠 uyidan</em>' : ''}</b>${o.at_home && o.client_home?.note ? `<small>Mo'ljal: ${esc(o.client_home.note)}</small>` : ''}</span></div>
        <div><i class="b"></i><span><small>Qayerga</small><b>${esc(o.dest_name || placeName(o.route_id))}</b></span></div>
      </div>
      ${o.comment ? `<div class="signal-note">💬 ${esc(o.comment)}</div>` : ''}
      <div class="offer-actions"><button class="btn" data-skip>O'tkazish</button><button class="btn primary lg" data-take>${icon('check')} Qabul qilish</button></div>
    </div>`;
  document.body.appendChild(el);
  S.alertEl = el;
  $('[data-x]', el).onclick = () => closeSignal();
  $('[data-skip]', el).onclick = () => { const id = o.id; closeSignal(); act(() => api(`orders/${id}/reject`, 'POST')); };
  $('[data-take]', el).onclick = () => { const id = o.id; closeSignal(); act(async () => { await api(`orders/${id}/accept`, 'POST'); toast('Buyurtma qabul qilindi! Mijozga xabar yuborildi'); S.tab = 'home'; }); };
  navigator.vibrate?.([300, 120, 300, 120, 300]);
  let n = 0;
  beep(true);
  S.ring = setInterval(() => { if (++n > 10) return clearInterval(S.ring); beep(true); navigator.vibrate?.([200]); }, 1500);
  // Kichik xarita: mijoz joyi, uyi va siz
  YM.create($('#sigMap', el), { center: { lat: o.pickup_lat, lng: o.pickup_lng }, zoom: 15, controls: [] }).then((m) => {
    if (!m || S.alertEl !== el) { m?.destroy(); return; }
    S.alertMap = m;
    const pick = { lat: o.pickup_lat, lng: o.pickup_lng };
    m.marker(pick, { html: YM.MK.pickup(o.client_name), anchor: 'bottom', z: 5 });
    if (o.client_home && !o.at_home) m.marker(o.client_home, { html: YM.MK.home(o.client_name), z: 3 });
    if (S.me) m.marker(S.me, { html: YM.MK.car(), z: 4 });
    m.fit([pick, S.me].filter(Boolean), { maxZoom: 16, duration: 0 });
  });
}
function closeSignal() {
  clearInterval(S.ring); S.ring = null;
  S.alertMap?.destroy(); S.alertMap = null;
  S.alertEl?.remove(); S.alertEl = null; S.alert = null;
}

// ====================== Chizish ======================
const routeName = (id) => S.data?.routes.find((r) => r.id === id)?.name || id;
const placeName = (routeId) => {
  const r = S.data?.routes.find((x) => x.id === routeId);
  if (!r) return '—';
  return r.from_place === r.to_place ? 'Qishloq ichida' : (r.name.split('→')[1] || '').trim() || r.to_place;
};
const STAGES = { accepted: 1, arrived: 2, ontrip: 3 };
const NEXT = { accepted: ['arrived', 'Yetib keldim', 'primary'], arrived: ['start', 'Safarni boshlash', 'dark'], ontrip: ['finish', 'Safarni yakunlash', 'green'] };

async function act(fn) {
  if (S.busy) return;
  S.busy = true;
  try { await fn(); } catch (e) { toast(e.message, 'err'); }
  S.busy = false;
  await refresh();
}

function tabbar(d) {
  const t = (id, ic, label, extra = '') => `<button class="tab ${S.tab === id ? 'on' : ''}" data-tab="${id}">${icon(ic)}${label}${extra}</button>`;
  return `<nav class="tabbar"><div class="tabbar-in">
    ${t('home', 'home', 'Asosiy', d.offers.length && !d.current ? `<span class="dot">${d.offers.length}</span>` : '')}
    ${t('map', 'map', 'Xarita')}
    ${t('history', 'history', 'Tarix')}
    ${t('profile', 'user', 'Profil')}
  </div></nav>`;
}
function bindTabs() {
  $$('[data-tab]').forEach((b) => (b.onclick = () => { if (S.tab === b.dataset.tab) return; S.tab = b.dataset.tab; render(true); window.scrollTo(0, 0); }));
}

function render(force) {
  const d = S.data;
  if (!d) return;
  if (S.tab === 'map') {
    destroyTripMap();
    if (!force && S.dmap && $('#dMap')) return updateDriverMap();
    destroyDriverMap();
    $('#app').innerHTML = `<div class="dmap-wrap"><div class="dmap" id="dMap"></div>
      <div class="dmap-top">${gpsChip()}<span class="chip-s">🏠 <b id="cHomes">…</b> uy</span><span class="chip-s">🚏 <b id="cPoints">…</b> bekat</span></div></div>${tabbar(d)}`;
    bindTabs();
    mountDriverMap();
    return;
  }
  destroyDriverMap();
  const sig = JSON.stringify([S.tab, S.gps, d.driver.status, d.driver.route_ids, d.driver.subscription_until, d.driver.rating, d.today, d.current && [d.current.id, d.current.status, (d.current.messages || []).length, d.current.price], d.offers.map((o) => [o.id, o.to_client_km]), d.queue]);
  if (!force && sig === S.sig) return;
  S.sig = sig;
  const drv = d.driver;
  const shell = (content) => `
  <div class="d-wrap">
    <div class="d-top">
      <div class="row between">${logoHTML()}${gpsChip()}</div>
      <div class="d-who"><div class="avatar lg">${esc(initials(drv.full_name))}</div>
        <div class="grow"><h2>${esc(drv.full_name)}</h2><div class="sub">${esc(drv.car_model)} <span class="plate">${esc(drv.car_number)}</span></div></div></div>
    </div>
    <div class="d-body">${content}</div>
  </div>${tabbar(d)}`;

  if (S.tab !== 'home') destroyTripMap();
  if (S.tab === 'home') $('#app').innerHTML = shell(homeView(d));
  else if (S.tab === 'history') { $('#app').innerHTML = shell('<div class="loading"><div class="spinner"></div></div>'); historyView(); }
  else $('#app').innerHTML = shell(profileView(d));
  bindTabs();
  bindHome();
  if (S.tab === 'home' && d.current) mountTripMap(d.current);
}
const gpsChip = () => `<button type="button" class="gps ${S.gps === 'ok' ? 'ok' : S.gps === 'bad' ? 'bad' : S.gps === 'weak' ? 'weak' : ''}" data-gps><i></i>GPS ${S.gps === 'ok' ? 'faol' + (S.meAcc > 150 ? ' ±' + (S.meAcc > 999 ? (S.meAcc / 1000).toFixed(1) + ' km' : Math.round(S.meAcc) + ' m') : '') : S.gps === 'bad' ? 'o\'chiq' : S.gps === 'weak' ? 'signal sust' : 'aniqlanmoqda…'}</button>`;
document.addEventListener('click', (e) => { if (e.target.closest('[data-gps]')) { if (S.gps === 'ok') toast(`📍 Joylashuv aniqlangan${S.meAcc ? ` (aniqlik ±${Math.round(S.meAcc)} m)` : ''}`, 'info'); else retryGps(); } });

function alerts(d) {
  const out = [];
  const pa = pushAlert(); if (pa) out.push(pa);
  const left = daysLeft(d.driver.subscription_until);
  if (left <= 0) out.push(`<div class="alert red">${icon('wallet')}<div>Abonent to'lovi muddati tugagan. Liniyaga chiqish uchun dispetcherga to'lov qiling${d.support?.support_phone ? `: <a href="tel:+998${esc(d.support.support_phone)}">${fmtPhone(d.support.support_phone)}</a>` : ''}.</div></div>`);
  else if (left <= 2) out.push(`<div class="alert yellow">${icon('clock')}<div>Abonent muddati tugashiga <b>${left} kun</b> qoldi (${fmtDate(d.driver.subscription_until)}).</div></div>`);
  if (S.gps === 'bad') out.push(`<div class="alert red">${icon('pin')}<div>${S.gpsErr === 'unsupported' ? 'Bu brauzer joylashuvni aniqlay olmaydi. Chrome yoki Safari\'da oching.' : 'Joylashuvga ruxsat berilmagan. GPS o\'chiq bo\'lsa, buyurtmalar sizga yetib kelmaydi va navbatga turolmaysiz.'}
      <div class="row" style="gap:8px;margin-top:8px"><button class="btn sm primary" data-gpsfix>📍 Joylashuvni yoqish</button><button class="btn sm" data-gpshelp>Qanday yoqiladi?</button></div></div></div>`);
  else if (S.gps === 'weak') out.push(`<div class="alert yellow">${icon('pin')}<div>GPS signali sust. Ochiq joyga chiqing yoki telefonda «Aniq joylashuv»ni yoqing. <button class="btn sm" data-gpsfix style="margin-top:6px">Qayta aniqlash</button></div></div>`);
  if (!d.driver.route_ids.length) out.push(`<div class="alert yellow">${icon('route')}<div>Qaysi yo'nalishlarda ishlashingizni pastda tanlang.</div></div>`);
  return out.join('');
}

// Buyurtma belgilari: pochta, boshqa odam uchun, oldindan buyurtma, promokod
function orderTags(o) {
  const t = [];
  if (o.kind === 'parcel') t.push('<span class="tag parcel">📦 Pochta — yo\'lovchisiz</span>');
  if (o.passenger_name) t.push(`<span class="tag">👤 Boshqa odam uchun: ${esc(o.passenger_name)}</span>`);
  if (o.scheduled_at) t.push(`<span class="tag">🕐 Oldindan: ${fmtTime(o.scheduled_at)}</span>`);
  if (o.discount) t.push(`<span class="tag">🎁 Promokod (narx chegirmadan keyin)</span>`);
  return t.length ? `<div class="tags">${t.join('')}</div>` : '';
}
function waitText(o) {
  const w = S.data?.waiting || {};
  const sec = Math.max(0, Math.floor((Date.now() - new Date(o.arrived_at)) / 1000));
  const t = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const free = (w.free_min || 0) * 60;
  if (!w.per_min) return { t, text: `Kutyapsiz: ${t}` };
  if (sec <= free) return { t, text: `Bepul kutish: ${t} / ${w.free_min}:00` };
  return { t, paid: true, text: `Pullik kutish: +${num(Math.ceil((sec - free) / 60) * w.per_min)} so'm (${t})` };
}
function tickWait() {
  const el = $('#waitT'), o = S.data?.current;
  if (!el || !o || o.status !== 'arrived' || !o.arrived_at) return;
  const w = waitText(o);
  el.textContent = '⏱ ' + w.text; el.classList.toggle('paid', !!w.paid);
}

function offerCard(o) {
  return `<div class="offer ${S.newIds?.has(o.id) ? 'new' : ''}">
    <div class="offer-top"><div><div class="route">${esc(routeName(o.route_id))}</div><div class="small faint">#${o.id} · ${ago(o.created_at)}</div></div><div class="price">${num(o.price)}<span class="small faint" style="font-family:var(--font)"> so'm</span></div></div>
    ${orderTags(o)}
    <div class="offer-meta">
      <span>${icon('pin')}${o.to_client_km != null ? `Sizdan ${o.to_client_km} km` : 'Masofa noma\'lum'}</span>
      <span>${icon('users')}${o.passengers} kishi</span>
      ${Number(o.distance_km) ? `<span>${icon('route')}${o.distance_km} km yo'l</span>` : ''}
      <span>${icon('user')}${esc(o.client_name)}</span>
    </div>
    <div class="offer-addr"><span><i class="a"></i>${esc(o.pickup_name || 'Xaritadagi nuqta')}${o.at_home ? ' · 🏠 uyidan' : ''}</span><span><i class="b"></i>${esc(o.dest_name || placeName(o.route_id))}</span></div>
    ${o.comment ? `<div class="small muted" style="margin:-4px 0 12px">💬 ${esc(o.comment)}</div>` : ''}
    <div class="offer-actions"><button class="btn" data-reject="${o.id}">O'tkazish</button><button class="btn primary" data-accept="${o.id}">${icon('check')} Qabul qilish</button></div>
  </div>`;
}

function homeView(d) {
  const drv = d.driver, cur = d.current;
  const st = drv.status;
  const power = `
    <div class="power">
      <button class="power-btn ${st === 'online' ? 'on' : st === 'busy' ? 'busy' : ''}" id="power" ${st === 'busy' ? 'disabled' : ''} aria-label="Liniya">${icon('power')}</button>
      <div class="grow"><h3>${st === 'online' ? '<span class="pulse-dot"></span>Liniyadasiz' : st === 'busy' ? 'Buyurtmadasiz' : 'Liniyada emassiz'}</h3>
        <div class="muted">${st === 'online' ? 'Buyurtmalar kutilmoqda. To\'xtatish uchun bosing' : st === 'busy' ? 'Buyurtmani yakunlang' : 'Buyurtma olish uchun tugmani bosing'}</div></div>
    </div>`;
  const mini = `<div class="mini">
      <div><b>${d.today.trips}</b><span>Bugungi safar</span></div>
      <div><b>${num(d.today.earned)}</b><span>Bugun, so'm</span></div>
      <div><b>⭐ ${Number(drv.rating).toFixed(1)}</b><span>Reyting</span></div></div>`;
  const routes = st !== 'busy' ? `
    <div class="routes-card"><div class="row between" style="margin-bottom:10px"><b class="display" style="font-size:14px">Yo'nalishlarim</b><span class="tiny faint">bosib tanlang</span></div>
      <div class="chips">${d.routes.map((r) => `<button class="chip ${drv.route_ids.includes(r.id) ? 'on' : ''}" data-route="${r.id}">${esc(r.name)}</button>`).join('')}</div></div>` : '';

  let main;
  const qm = d.queue?.mine;
  if (qm) main = queueView(qm);
  else if (cur) main = tripView(cur);
  else if (st === 'online' && d.offers.length) main = `<div class="sec-title">Yangi buyurtmalar <span class="badge yellow">${d.offers.length}</span></div>` + d.offers.map(offerCard).join('');
  else if (st === 'online') main = `<div class="empty-state"><div class="radar">${icon('search')}</div><h3>Buyurtma qidirilmoqda…</h3><div class="small">Yaqin atrofda mijoz taksi chaqirsa, ovozli signal chalinadi va buyurtma shu yerda paydo bo'ladi.</div></div>`;
  else main = `<div class="empty-state idle"><div class="radar">${icon('car')}</div><h3>Ishni boshlashga tayyormisiz?</h3><div class="small">Yo'nalishlarni tanlang va yuqoridagi yashil tugma bilan liniyaga chiqing.</div></div>`;
  return alerts(d) + power + mini + (qm || cur ? '' : queueJoin(d)) + main + (qm ? '' : routes);
}

function tripView(o) {
  const c = o.client || {};
  const [next, label, cls] = NEXT[o.status];
  const target = tripTarget(o);
  const title = { accepted: 'Mijozga yo\'l oling', arrived: 'Mijozni kuting', ontrip: 'Safar davom etmoqda' }[o.status];
  const homeNote = c.home_note && c.home_lat != null && YM.km({ lat: c.home_lat, lng: c.home_lng }, { lat: o.pickup_lat, lng: o.pickup_lng }) < 0.15 ? c.home_note : '';
  return `<div class="trip">
    <div class="trip-map"><div class="map" id="tripMap"></div><div class="nav-top" id="tripTurn"></div></div>
    <div class="trip-body">
      <div class="stepper">${[1, 2, 3, 4].map((i) => `<div class="${i <= STAGES[o.status] ? 'on' : ''}"></div>`).join('')}</div>
      <div class="stage"><div><div class="tiny faint">#${o.id} · ${esc(routeName(o.route_id))}</div><h3>${title}</h3></div>${badge(ORDER_STATUS, o.status)}</div>
      <div class="trip-eta" id="tripEta"></div>
      <div class="offer-addr big"><span><i class="a"></i><b>${esc(o.pickup_name || 'Xaritadagi nuqta')}</b>${homeNote ? `<small>🏠 Mo'ljal: ${esc(homeNote)}</small>` : ''}</span><span><i class="b"></i><b>${esc(o.dest_name || placeName(o.route_id))}</b></span></div>
      ${orderTags(o)}
      ${o.status === 'arrived' && o.arrived_at ? `<div class="wait-bar ${waitText(o).paid ? 'paid' : ''}" id="waitT">⏱ ${esc(waitText(o).text)}</div>` : ''}
      ${o.kind === 'parcel' ? `<div class="client"><div class="avatar">📦</div><div class="grow"><div class="tiny faint">Qabul qiluvchi</div><b>${esc(o.recipient_name)}</b><div class="small faint">${fmtPhone(o.recipient_phone)}</div></div>
        <a class="call" href="tel:+998${esc(o.recipient_phone)}" aria-label="Qo'ng'iroq">${icon('phone')}</a></div>` : ''}
      ${o.passenger_name ? `<div class="client"><div class="avatar">${esc(initials(o.passenger_name))}</div><div class="grow"><div class="tiny faint">Yo'lovchi</div><b>${esc(o.passenger_name)}</b><div class="small faint">${fmtPhone(o.passenger_phone)}</div></div>
        <a class="call" href="tel:+998${esc(o.passenger_phone)}" aria-label="Qo'ng'iroq">${icon('phone')}</a></div>` : ''}
      <div class="client"><div class="avatar">${esc(initials(c.full_name))}</div><div class="grow">${o.kind === 'parcel' || o.passenger_name ? '<div class="tiny faint">Buyurtmachi</div>' : ''}<b>${esc(c.full_name || 'Mijoz')}</b><div class="small faint">${fmtPhone(c.phone)}${c.username ? ' · @' + esc(c.username) : ''}</div></div>
        <button class="call chat-btn" data-chat aria-label="Chat">💬${unreadCount(o) ? `<i>${unreadCount(o)}</i>` : ''}</button>
        ${c.phone ? `<a class="call" href="tel:+998${esc(c.phone)}" aria-label="Qo'ng'iroq">${icon('phone')}</a>` : ''}</div>
      ${o.comment ? `<div class="alert yellow">💬 <div>${esc(o.comment)}</div></div>` : ''}
      <div class="trip-grid">
        <div><span>Narx (naqd)</span><b>${som(o.price)}</b>${o.wait_fee ? `<small class="faint">kutish +${num(o.wait_fee)}</small>` : ''}</div>
        <div><span>${o.kind === 'parcel' ? 'Turi' : 'Yo\'lovchilar'}</span><b>${o.kind === 'parcel' ? '📦 Pochta' : o.passengers + ' kishi'}</b></div>
        <div><span>Masofa</span><b>${Number(o.distance_km) ? o.distance_km + ' km' : '—'}</b></div>
        <div><span>Qabul qilingan</span><b>${fmtTime(o.accepted_at)}</b></div>
      </div>
      ${o.status === 'ontrip' && (!target || target.approx) ? `<div class="alert yellow" id="destHint">📍<div class="small">Mijoz aniq manzilni belgilamagan${target ? ` — marshrut ${esc(target.label)}gacha chizildi` : ''}. <b>Xaritani bosib</b> mijoz boradigan joyni belgilang — marshrut shu yergacha chiziladi.</div></div>` : ''}
      <a class="btn block ${target ? '' : 'hidden'}" id="navBtn" target="_blank" rel="noopener" href="${target ? navLink(target.lat, target.lng) : '#'}">${icon('nav')} <span>${target ? esc(target.name) : 'Manzilga'}</span> yo'l (Yandex Navigator)</a>
      <button class="btn ${cls} lg block" data-next="${next}" data-id="${o.id}">${label}</button>
      ${o.status !== 'ontrip' ? `<button class="btn ghost sm" data-cancel="${o.id}" style="align-self:center;color:var(--red)">Buyurtmadan voz kechish</button>` : ''}
    </div></div>`;
}

// ====================== Qaytish bekati navbati ======================
// Bekat yonida bo'lsa «Navbatga turish», uzoqda bo'lsa — bekatgacha masofa va navbatdagi mashinalar soni
function queueJoin(d) {
  const list = (d.queue?.routes || []);
  if (!list.length || d.driver.status !== 'online') return '';
  return list.map((r) => `<div class="q-card ${r.near ? 'near' : ''}">
    <div class="q-head"><div class="q-ic">🚏</div><div class="grow"><b>${esc(r.point.name)}</b>
      <div class="small faint">${esc(r.name)} · navbatda ${r.cars} ta mashina${r.waiting_pax ? ` · <b style="color:var(--green)">${r.waiting_pax} yo'lovchi kutmoqda</b>` : ''}</div></div></div>
    ${r.near ? `<button class="btn primary lg block" data-qjoin="${esc(r.route_id)}">Navbatga turish</button>`
      : `<div class="q-far"><span>${r.distance_km != null ? `Bekatgacha ${r.distance_km < 1 ? Math.round(r.distance_km * 1000) + ' m' : r.distance_km.toFixed(1) + ' km'}` : 'Joylashuv aniqlanmagan'}</span>
         <a class="btn sm" target="_blank" rel="noopener" href="${navLink(r.point.lat, r.point.lng)}">${icon('nav')} Bekatga yo'l</a></div>
         <div class="tiny faint" style="margin-top:6px">Navbatga turish uchun bekatdan ${Math.round(r.join_km * 1000)} m ichida bo'ling</div>`}
  </div>`).join('');
}
function queueView(q) {
  const seatsUsed = q.booked + q.extra_pax;
  const seatDots = Array.from({ length: q.seats }, (_, i) => `<i class="${i < q.booked ? 'app' : i < seatsUsed ? 'walk' : ''}"></i>`).join('');
  const pax = q.passengers.map((p) => `<div class="client">
      <div class="avatar">${p.kind === 'parcel' ? '📦' : esc(initials(p.name))}</div>
      <div class="grow"><b>${esc(p.name)}</b>${p.pax > 1 ? ` <span class="badge plain">${p.pax} kishi</span>` : ''}
        <div class="small faint">${fmtPhone(p.phone)}${p.dest_name ? ' · → ' + esc(p.dest_name) : ''} · ${num(p.price)} so'm</div>
        ${p.comment ? `<div class="small muted">💬 ${esc(p.comment)}</div>` : ''}
        ${p.recipient ? `<div class="small muted">📦 Qabul qiluvchi: ${esc(p.recipient.name)} · ${fmtPhone(p.recipient.phone)}</div>` : ''}</div>
      ${p.phone ? `<a class="call" href="tel:+998${esc(p.phone)}" aria-label="Qo'ng'iroq">${icon('phone')}</a>` : ''}
      ${q.status === 'waiting' ? `<button class="call noshow" data-noshow="${p.id}" title="Kelmadi" aria-label="Kelmadi">✖</button>` : ''}
    </div>`).join('');
  if (q.status === 'departed') {
    return `<div class="q-card on">
      <div class="q-head"><div class="q-ic">🛣</div><div class="grow"><b>Mudinga yo'ldasiz</b><div class="small faint">${esc(routeName(q.route_id))} · ${fmtTime(q.departed_at)} da jo'nadingiz</div></div></div>
      <div class="trip-grid"><div><span>Yo'lovchilar</span><b>${seatsUsed} kishi</b></div><div><span>Ilova orqali (naqd)</span><b>${som(q.sum)}</b></div></div>
      ${pax}
      <button class="btn green lg block" data-qfinish>✅ Yetib keldik — safarni yakunlash</button>
    </div>`;
  }
  const first = q.position === 1;
  return `<div class="q-card on">
    <div class="q-head"><div class="q-pos">${q.position || '—'}</div><div class="grow"><b>${first ? 'Siz navbatda birinchisiz' : `Navbatda ${q.position}-o'rindasiz`}</b>
      <div class="small faint">🚏 ${esc(q.point?.name || '')} · ${first ? 'yo\'lovchilar sizga o\'tiradi' : `oldingizda ${q.ahead} ta mashina`}</div></div></div>
    <div class="seats">${seatDots}</div>
    <div class="row between small" style="margin:6px 0 12px"><span>🟢 ilovadan: <b>${q.booked}</b> · 🟡 o'zi kelgan: <b>${q.extra_pax}</b></span><span>Bo'sh: <b>${q.free}</b> / ${q.seats}</span></div>
    ${q.free <= 0 ? '<div class="alert green">✅ <div><b>Mashina to\'ldi!</b> Yo\'lga chiqishingiz mumkin.</div></div>' : ''}
    <div class="row" style="gap:8px;margin-bottom:12px">
      <button class="btn grow" data-qextra="-1" ${q.extra_pax ? '' : 'disabled'}>− Ilovasiz</button>
      <button class="btn grow" data-qextra="1" ${q.free > 0 ? '' : 'disabled'}>+ Ilovasiz yo'lovchi</button>
    </div>
    ${pax || '<div class="small muted" style="margin-bottom:12px">Hozircha ilova orqali joy band qilgan yo\'lovchi yo\'q. Band qilinsa, signal chalinadi.</div>'}
    <button class="btn ${q.free <= 0 ? 'green' : 'dark'} lg block" data-qdepart ${seatsUsed ? '' : 'disabled'}>🚀 Jo'nash (${seatsUsed} yo'lovchi)</button>
    <button class="btn ghost sm" data-qleave style="align-self:center;color:var(--red);margin-top:6px">Navbatdan chiqish</button>
  </div>`;
}

function bindHome() {
  $$('[data-gpsfix]').forEach((b) => (b.onclick = () => retryGps()));
  $$('[data-gpshelp]').forEach((b) => (b.onclick = () => gpsHelp()));
  $$('[data-qjoin]').forEach((b) => (b.onclick = () => act(async () => {
    if (!S.me) { retryGps(); throw new Error('Joylashuv hali aniqlanmadi. GPS yoqilganini tekshiring'); }
    await sendLocation(S.me, true);
    await api('queue/join', 'POST', { route_id: b.dataset.qjoin }); toast('Navbatga turdingiz');
  })));
  $$('[data-qextra]').forEach((b) => (b.onclick = () => act(() => api('queue/extra', 'POST', { delta: Number(b.dataset.qextra) }))));
  $$('[data-qdepart]').forEach((b) => (b.onclick = async () => {
    const q = S.data.queue?.mine;
    if (q && q.free > 0 && !(await confirmBox(`Mashinada ${q.free} ta bo'sh joy bor. Shunday jo'naysizmi?`, { ok: 'Jo\'nash' }))) return;
    act(async () => { await api('queue/depart', 'POST'); toast('Oq yo\'l! Yo\'lovchilarga xabar yuborildi'); });
  }));
  $$('[data-qfinish]').forEach((b) => (b.onclick = () => act(async () => { const r = await api('queue/finish', 'POST'); toast(`Safar yakunlandi! ${r.orders} ta buyurtma`); })));
  $$('[data-qleave]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Navbatdan chiqasizmi? Sizga band qilingan joylar keyingi mashinaga o\'tadi.', { ok: 'Chiqish', danger: true }))) return;
    act(() => api('queue/leave', 'POST'));
  }));
  $$('[data-noshow]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Yo\'lovchi bekatga kelmadimi? Uning joyi bekor qilinadi va mijozga xabar boradi.', { ok: 'Kelmadi', danger: true }))) return;
    act(() => api(`queue/noshow/${b.dataset.noshow}`, 'POST'));
  }));
  const p = $('#power');
  if (p) p.onclick = () => act(async () => {
    try { S.audio ||= new (window.AudioContext || window.webkitAudioContext)(); S.audio.resume(); } catch {}
    const online = S.data.driver.status !== 'online';
    if (!online && S.data.queue?.mine && !(await confirmBox('Liniyadan chiqsangiz, bekat navbatidan ham chiqasiz. Davom etasizmi?', { ok: 'Chiqish', danger: true }))) return;
    await api('status', 'POST', { online });
    toast(online ? 'Liniyaga chiqdingiz. Omad!' : 'Liniyadan chiqdingiz');
  });
  $$('[data-route]').forEach((b) => (b.onclick = () => act(async () => {
    const ids = new Set(S.data.driver.route_ids);
    ids.has(b.dataset.route) ? ids.delete(b.dataset.route) : ids.add(b.dataset.route);
    await api('routes', 'PUT', { route_ids: [...ids] });
  })));
  $$('[data-accept]').forEach((b) => (b.onclick = () => act(async () => { closeSignal(); await api(`orders/${b.dataset.accept}/accept`, 'POST'); toast('Buyurtma qabul qilindi! Mijozga xabar yuborildi'); })));
  $$('[data-reject]').forEach((b) => (b.onclick = () => act(() => api(`orders/${b.dataset.reject}/reject`, 'POST'))));
  $$('[data-next]').forEach((b) => (b.onclick = () => act(async () => {
    await api(`orders/${b.dataset.id}/${b.dataset.next}`, 'POST');
    if (b.dataset.next === 'finish') toast('Safar yakunlandi! Rahmat');
  })));
  $$('[data-chat]').forEach((b) => (b.onclick = () => openChat()));
  $$('[data-cancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Buyurtmadan voz kechasizmi? Mijozga boshqa haydovchi qidiriladi.', { ok: 'Voz kechish', danger: true }))) return;
    act(() => api(`orders/${b.dataset.cancel}/cancel`, 'POST'));
  }));
  bindPush();
  const lo = $('#logout');
  if (lo) lo.onclick = async () => {
    if (S.data.driver.status === 'busy') return toast('Avval buyurtmani yakunlang', 'err');
    if (S.data.driver.status === 'online') await api('status', 'POST', { online: false }).catch(() => {});
    store(TOKEN, null); stopAll(); renderLogin();
  };
}

// ====================== Mijoz bilan chat ======================
const unreadCount = (o) => (o.messages || []).filter((m) => m.sender === 'client' && m.id > (S.chatSeen || 0)).length;
function chatHTML() {
  const list = S.data?.current?.messages || [];
  return list.length ? list.map((m) => `<div class="msg ${m.sender === 'driver' ? 'me' : ''}"><div>${esc(m.text)}</div><small>${fmtTime(m.created_at)}</small></div>`).join('')
    : '<div class="muted small" style="text-align:center;padding:18px">Mijozga xabar yozing — u ilovada va Telegramda oladi.</div>';
}
function openChat() {
  const o = S.data?.current;
  if (!o) return;
  const quick = ['Yetib keldim', '5 daqiqada yetaman', 'Qayerdasiz?', 'Mashina oldida kutyapman'];
  const m = modal({
    title: `💬 ${esc(o.client?.full_name || 'Mijoz')}`,
    body: `<div class="chat" id="chatList"></div>
      <div class="chips" style="margin:10px 0">${quick.map((q) => `<button class="rchip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <form class="chat-in" id="chatForm"><input class="input" id="chatText" maxlength="300" placeholder="Xabar…" autocomplete="off"><button class="btn primary">${icon('send')}</button></form>`,
    width: 460
  });
  S.chat = m;
  const send = async (text) => {
    text = text.trim(); if (!text) return;
    try {
      const msg = await api(`orders/${o.id}/messages`, 'POST', { text });
      const cur = S.data.current; if (cur && cur.id === o.id) cur.messages = [...(cur.messages || []), msg];
      $('#chatText', m).value = ''; refreshChat();
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#chatForm', m).onsubmit = (e) => { e.preventDefault(); send($('#chatText', m).value); };
  $$('[data-q]', m).forEach((b) => (b.onclick = () => send(b.dataset.q)));
  refreshChat();
}
function refreshChat() {
  const box = S.chat && $('#chatList', S.chat);
  if (!box) return;
  box.innerHTML = chatHTML();
  box.scrollTop = box.scrollHeight;
  const before = S.chatSeen;
  S.chatSeen = Math.max(S.chatSeen || 0, ...(S.data?.current?.messages || []).map((x) => x.id));
  if (before !== S.chatSeen) render(true);
}

// ====================== Joriy buyurtma xaritasi (marshrut bilan) ======================
// Marshrut nishoni: mijozga yoki manzilga. Manzil belgilanmagan bo'lsa — haydovchi xaritada belgilagan joy,
// u ham bo'lmasa shaharlararo yo'nalishning borish joyi (masalan, Qarshi markazi)
function tripTarget(o) {
  if (o.status !== 'ontrip') return { lat: o.pickup_lat, lng: o.pickup_lng, name: 'Mijozga', label: o.pickup_name || 'Mijoz' };
  if (o.dest_lat != null) return { lat: o.dest_lat, lng: o.dest_lng, name: 'Manzilga', label: o.dest_name || 'Manzil' };
  const md = S.manualDest?.[o.id];
  if (md) return { ...md, name: 'Manzilga', label: 'Belgilangan manzil', manual: true };
  const r = S.data?.routes.find((x) => x.id === o.route_id);
  const pl = r && r.from_place !== r.to_place && (S.data.places || []).find((x) => x.id === r.to_place);
  if (pl) return { lat: pl.lat, lng: pl.lng, name: pl.name + 'ga', label: pl.name + ' markazi', approx: true };
  return null;
}
async function mountTripMap(o) {
  const el = $('#tripMap');
  if (!el) return;
  if (S.trip && S.trip.id === o.id && S.trip.status === o.status && S.trip.el.isConnected) return;
  // Sahifa qayta chizilganda xaritani saqlab qolamiz (sakramasin)
  if (S.trip && S.trip.id === o.id && S.trip.status === o.status && S.trip.map && !S.trip.el.isConnected) {
    el.replaceWith(S.trip.el);
    renderNav(S.trip);
    return;
  }
  const fresh = S.trip?.id !== o.id || S.trip?.status !== o.status;
  destroyTripMap();
  const trip = { id: o.id, status: o.status, el };
  if (fresh && o.status !== 'arrived') setTimeout(() => el.closest('.trip')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  S.trip = trip;
  const drv = S.data.driver;
  const pickup = { lat: o.pickup_lat, lng: o.pickup_lng };
  const tg = tripTarget(o);
  const dest = o.status === 'ontrip' ? tg : (o.dest_lat != null ? { lat: o.dest_lat, lng: o.dest_lng, label: o.dest_name || 'Manzil' } : null);
  const me = S.me || (drv.lat != null ? { lat: drv.lat, lng: drv.lng } : null);
  const m = await YM.create(el, { center: o.status === 'ontrip' && me ? me : pickup, zoom: 15, controls: ['zoom', '3d', 'locate'], onLocate: (v) => {
    const p = S.me || me; if (!p) return retryGps();
    v.fit([p, trip.target].filter(Boolean), { maxZoom: 17 });
  } });
  if (!m || S.trip !== trip) { m?.destroy(); return; }
  trip.map = m;
  m.on('movestart', () => { if (!trip.autoMove && trip.follow) { trip.follow = false; renderNav(trip); } });
  const c = o.client || {};
  if (c.home_lat != null && YM.km({ lat: c.home_lat, lng: c.home_lng }, pickup) > 0.15) m.marker({ lat: c.home_lat, lng: c.home_lng }, { html: YM.MK.home(c.full_name), z: 3 });
  if (o.status !== 'ontrip') m.marker(pickup, { html: YM.MK.pickup(o.pickup_name || c.full_name || 'Mijoz'), anchor: 'bottom', z: 6 });
  if (dest) trip.destMk = m.marker(dest, { html: YM.MK.dest(dest.label), anchor: 'bottom', z: 5 });
  if (me) trip.me = m.marker(me, { html: YM.MK.car(false, S.heading || 0), z: 8 });
  trip.target = o.status === 'ontrip' ? tg : pickup;
  m.fit([me, o.status === 'ontrip' ? null : pickup, trip.target].filter(Boolean), { maxZoom: 16, duration: 0 });
  if (me) drawTripRoute(trip, me);
  else if (!S.me) toast('GPS hali aniqlanmadi — joylashuvingiz topilgach marshrut chiziladi', 'info');
  // Safar paytida mijoz manzili belgilanmagan bo'lsa — haydovchi xaritani bosib belgilaydi
  if (o.status === 'ontrip' && o.dest_lat == null) {
    m.on('click', (pt) => {
      (S.manualDest ||= {})[o.id] = pt;
      trip.target = pt;
      trip.destMk ? (trip.destMk.set(pt), trip.destMk.html(YM.MK.dest('Belgilangan manzil'))) : (trip.destMk = m.marker(pt, { html: YM.MK.dest('Belgilangan manzil'), anchor: 'bottom', z: 5 }));
      const nb = $('#navBtn'); if (nb) { nb.href = navLink(pt.lat, pt.lng); nb.classList.remove('hidden'); nb.querySelector('span').textContent = 'Manzilga'; }
      $('#destHint')?.remove();
      const from = S.me || me;
      if (from) drawTripRoute(trip, from, true);
      toast('📍 Manzil belgilandi, marshrut chizilmoqda');
    });
  }
}
// Marshrut: haydovchidan mijozga (yoki manzilga)
async function drawTripRoute(trip, from, force) {
  if (!trip.map || !trip.target) return;
  if (trip.routing) { if (force) trip.again = from; return; }
  trip.routing = true; trip.routeFrom = from;
  try {
    const r = await trip.map.route(from, trip.target);
    if (S.trip !== trip) return;
    trip.routedAt = Date.now();
    const first = !trip.eta;
    trip.routes = [r, ...(r.alts || [])];
    trip.pick = 0;
    showTripRoute(trip, from);
    if (first || force) trip.map.fit([from, trip.target, ...r.points.filter((_, i) => i % 10 === 0)], { maxZoom: 16 });
  } catch {} finally {
    trip.routing = false;
    if (trip.again && S.trip === trip) { const f = trip.again; trip.again = null; drawTripRoute(trip, f, true); }
  }
}
// Tanlangan yo'lni (ko'k) va muqobillarini (kulrang) chizish
function showTripRoute(trip, from) {
  const r = trip.routes[trip.pick];
  trip.eta = r;
  if (r.real) navPrep(r);
  trip.altLines?.forEach((l) => l.remove());
  trip.altLines = trip.routes.filter((x) => x !== r).map((x) => trip.map.line(x.points, { color: '#9aa3b2', width: 4, casing: false, opacity: 0.85 }));
  trip.line?.remove();
  trip.line = trip.map.line(r.points, { color: '#2b67e0', width: 6, dash: r.real ? undefined : [8, 8] });
  trip.prog = r.cum && from ? navProgress(r, from) : null;
  renderNav(trip);
}

// ---------------- Navigatsiya: keyingi burilish, qolgan masofa ----------------
const toXY = (p, lat0) => [p.lng * 111.32 * Math.cos(lat0 * Math.PI / 180), p.lat * 110.57];
function navPrep(r) {
  if (r.cum) return;
  const pts = r.points, cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + YM.km(pts[i - 1], pts[i]));
  r.cum = cum;
  const skip = ['depart', 'new name', 'exit roundabout', 'exit rotary', 'notification'];
  let from = 0;
  r.nav = (r.steps || []).filter((x) => !skip.includes(x.type) && !(x.type === 'continue' && (!x.mod || x.mod === 'straight')))
    .map((x) => {
      const p = { lat: x.at[0], lng: x.at[1] };
      let bi = from, bd = Infinity;
      for (let i = from; i < pts.length; i++) { const d = YM.km(pts[i], p); if (d < bd) { bd = d; bi = i; } }
      from = bi;
      return { ...x, along: cum[bi] };
    });
}
// Haydovchi marshrutning qayerida: { i — segment, off — yo'ldan uzoqlik (km), along — bosib o'tilgan (km) }
function navProgress(r, p) {
  const pts = r.points, lat0 = p.lat, P = toXY(p, lat0);
  let best = { off: Infinity, i: 0, t: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const A = toXY(pts[i], lat0), B = toXY(pts[i + 1], lat0);
    const dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L)) : 0;
    const d = Math.hypot(A[0] + t * dx - P[0], A[1] + t * dy - P[1]);
    if (d < best.off) best = { off: d, i, t };
  }
  best.along = r.cum[best.i] + best.t * (r.cum[best.i + 1] - r.cum[best.i]);
  return best;
}
const MOD_UZ = { left: 'chapga', right: 'o\'ngga', 'slight left': 'biroz chapga', 'slight right': 'biroz o\'ngga', 'sharp left': 'keskin chapga', 'sharp right': 'keskin o\'ngga', straight: 'to\'g\'riga', uturn: 'orqaga' };
const MOD_DEG = { straight: 0, 'slight right': 45, right: 90, 'sharp right': 135, uturn: 180, 'sharp left': -135, left: -90, 'slight left': -45 };
function navText(x) {
  const m = MOD_UZ[x.mod] || '';
  if (x.type === 'arrive') return 'Manzilga yetib kelasiz';
  if (x.mod === 'uturn') return 'Orqaga qayriling';
  if (x.type === 'roundabout' || x.type === 'rotary') return `Aylanma yo'ldan ${x.exit ? x.exit + '-chiqishga' : ''} chiqing`;
  if (x.type === 'fork') return `Ayrilishda ${m} yuring`;
  if (x.type === 'merge') return `${m[0]?.toUpperCase() + m.slice(1)} qo'shiling`;
  if (x.type === 'end of road') return `Yo'l oxirida ${m} buriling`;
  if (x.type === 'continue') return `${m[0]?.toUpperCase() + m.slice(1)} davom eting`;
  return m ? `${m[0].toUpperCase() + m.slice(1)} buriling` : 'To\'g\'riga yuring';
}
function navIcon(x) {
  if (x.type === 'arrive') return '🏁';
  if (x.type === 'roundabout' || x.type === 'rotary') return '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="5"/><path d="M12 15v7M17 6l3-3M20 7V3h-4"/></svg>';
  if (x.mod === 'uturn') return '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21V9a5 5 0 0 1 10 0v4"/><path d="m14 10 4 4 4-4"/></svg>';
  return `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" style="transform:rotate(${MOD_DEG[x.mod] || 0}deg)"><path d="M12 21V4M5 11l7-7 7 7"/></svg>`;
}
const fmtDist = (k) => (k < 1 ? `${Math.max(10, Math.round(k * 100) * 10)} m` : `${k.toFixed(k < 10 ? 1 : 0)} km`);
function renderNav(trip) {
  const el = $('#tripEta');
  const r = trip?.eta;
  if (!el || !r) return;
  const along = trip.prog?.along || 0;
  const total = r.cum ? r.cum[r.cum.length - 1] : r.km;
  const left = Math.max(0, total - along);
  const km = r.cum ? r.km * (left / (total || 1)) : r.km;
  const min = r.min ? Math.max(1, Math.round(r.min * (left / (total || 1)))) : null;
  const next = (r.nav || []).find((x) => x.along > along + 0.005);
  const showTurn = next && (trip.status === 'accepted' || trip.status === 'ontrip');
  const alts = trip.routes?.length > 1 ? `<div class="nav-alts">${trip.routes.map((x, i) => `<button class="${i === trip.pick ? 'on' : ''}" data-alt="${i}">${i === 0 ? 'Tavsiya' : `${i + 1}-yo'l`}<b>${x.km.toFixed(1)} km · ${x.min || '—'} daq</b></button>`).join('')}</div>` : '';
  const top = $('#tripTurn');
  if (top) top.innerHTML = showTurn ? `<div class="nav-turn"><div class="nav-ic">${navIcon(next)}</div><div class="grow"><b>${fmtDist(next.along - along)}</b><span>${esc(navText(next))}${next.name ? ` · ${esc(next.name)}` : ''}</span></div>
      <button class="nav-follow ${trip.follow ? 'on' : ''}" data-follow title="Meni kuzatib borish">🧭</button></div>` : '';
  el.innerHTML = `<div class="nav-sum"><span>${icon('route')} ${km.toFixed(1)} km</span>${min ? `<span>${icon('clock')} ~${min} daqiqa</span>` : ''}${r.real ? '' : '<span class="faint">taxminiy</span>'}
      ${showTurn ? '' : `<button class="nav-follow sm ${trip.follow ? 'on' : ''}" data-follow title="Meni kuzatib borish">🧭</button>`}</div>${alts}`;
  const scope = el.closest('.trip') || el;
  $$('[data-alt]', scope).forEach((b) => (b.onclick = () => { trip.pick = +b.dataset.alt; showTripRoute(trip, S.me || trip.routeFrom); toast('Yo\'l tanlandi'); }));
  $$('[data-follow]', scope).forEach((b) => (b.onclick = () => {
    trip.follow = !trip.follow;
    if (trip.follow && S.me) { trip.autoMove = true; trip.map.setView(S.me, 17); setTimeout(() => (trip.autoMove = false), 900); }
    toast(trip.follow ? '🧭 Xarita sizni kuzatib boradi' : 'Kuzatish o\'chirildi', 'info');
    renderNav(trip);
  }));
}
function destroyTripMap() { try { S.trip?.map?.destroy(); } catch {} S.trip = null; }

// ====================== Xarita bo'limi: uylar, bekatlar, buyurtmalar ======================
async function mountDriverMap() {
  const el = $('#dMap');
  const d = S.data;
  const me = S.me || (d.driver.lat != null ? { lat: d.driver.lat, lng: d.driver.lng } : null);
  const m = await YM.create(el, { center: me || { lat: 38.987, lng: 65.692 }, zoom: me ? 15 : 13, controls: ['zoom', '3d', 'locate'], onLocate: (v) => {
    if (S.me) { S.follow = true; S.autoMove = true; v.setView(S.me, 16); setTimeout(() => (S.autoMove = false), 900); toast('📍 Xarita sizni kuzatib boradi', 'info'); }
    else retryGps();
  } });
  if (!m || $('#dMap') !== el) { m?.destroy(); return; }
  S.dmap = m; S.dmapCentered = !!S.me; S.follow = false;
  // Xaritani qo'lda sursa — kuzatish to'xtaydi
  m.on('movestart', () => { if (!S.autoMove) S.follow = false; });
  S.dlayers = { homes: [], points: [], offers: [], me: null, order: [] };
  await loadMapData(true);
  updateDriverMap();
}
async function loadMapData(force) {
  if (!force && Date.now() - S.mapDataAt < 60000) return;
  try { S.mapData = await api('mapdata'); S.mapDataAt = Date.now(); } catch (e) { return toast(e.message, 'err'); }
  const m = S.dmap;
  if (!m) return;
  S.dlayers.homes.forEach((x) => x.remove()); S.dlayers.points.forEach((x) => x.remove());
  S.dlayers.homes = S.mapData.homes.map((h) => m.marker(h, { html: YM.MK.home(h.name), z: 2, title: h.note ? `${h.name} — ${h.note}` : h.name, onClick: () => toast(`🏠 ${h.name}${h.note ? ' — ' + h.note : ''}`, 'info') }));
  S.dlayers.points = S.mapData.points.map((p) => m.marker(p, { html: YM.MK.point(p.kind, p.name), z: 4, title: p.note || p.name }));
  const ch = $('#cHomes'), cp = $('#cPoints');
  if (ch) ch.textContent = S.mapData.homes.length;
  if (cp) cp.textContent = S.mapData.points.length;
}
function updateDriverMap() {
  const m = S.dmap;
  if (!m) return;
  loadMapData(false);
  const d = S.data;
  const me = S.me || (d.driver.lat != null ? { lat: d.driver.lat, lng: d.driver.lng } : null);
  if (me) S.dlayers.me ? S.dlayers.me.set(me) : (S.dlayers.me = m.marker(me, { html: YM.MK.car(false, S.heading || 0), z: 9 }));
  // Navbat bekatlari: nechta mashina turgani bilan
  S.dlayers.queue?.forEach((x) => x.remove());
  S.dlayers.queue = (d.queue?.routes || []).map((r) => m.marker(r.point, { html: `<div class="mk-q">🚏 ${r.cars}</div>`, anchor: 'bottom', z: 6, title: r.point.name, onClick: () => toast(`🚏 ${r.point.name}: navbatda ${r.cars} ta mashina${r.waiting_pax ? `, ${r.waiting_pax} yo'lovchi kutmoqda` : ''}`, 'info') }));
  S.dlayers.offers.forEach((x) => x.remove());
  S.dlayers.offers = d.current ? [] : d.offers.map((o) => m.marker({ lat: o.pickup_lat, lng: o.pickup_lng }, { html: YM.MK.order(num(o.price)), z: 8, onClick: () => openSignal(o) }));
  S.dlayers.order.forEach((x) => x.remove());
  S.dlayers.order = [];
  if (d.current) S.dlayers.order.push(m.marker({ lat: d.current.pickup_lat, lng: d.current.pickup_lng }, { html: YM.MK.pickup(d.current.pickup_name || 'Mijoz'), anchor: 'bottom', z: 7 }));
  const chip = $('.dmap-top .gps');
  if (chip) chip.outerHTML = gpsChip();
}
function destroyDriverMap() {
  try { S.dmap?.destroy(); } catch {}
  S.dmap = null;
}

async function historyView() {
  try {
    const h = await api('history');
    const done = h.orders.filter((o) => o.status === 'done');
    const total = done.reduce((s, o) => s + o.price, 0);
    $('.d-body').innerHTML = `
      <div class="mini"><div><b>${done.length}</b><span>Safarlar</span></div><div><b>${num(total)}</b><span>Jami, so'm</span></div><div><b>${done.length ? num(total / done.length) : 0}</b><span>O'rtacha</span></div></div>
      <div class="sec-title">So'nggi safarlar</div>
      <div class="list-card">${h.orders.length ? h.orders.map((o) => `
        <div class="list-item"><div><b>${esc(routeName(o.route_id))}</b><div class="small faint">#${o.id} · ${fmtDT(o.created_at)} · ${o.passengers} kishi${o.rating ? ' · ' + '⭐'.repeat(o.rating) : ''}</div></div>
          <div style="text-align:right"><b class="nowrap">${som(o.price)}</b><div>${badge(ORDER_STATUS, o.status)}</div></div></div>`).join('') : '<div class="empty">Hali safarlar yo\'q</div>'}</div>
      <div class="sec-title">Abonent to'lovlari</div>
      <div class="list-card">${h.payments.length ? h.payments.map((p) => `
        <div class="list-item"><div><b>${esc(p.plan_name)}</b><div class="small faint">${fmtDate(p.period_from)} — ${fmtDate(p.period_to)}</div></div><b class="nowrap">${som(p.amount)}</b></div>`).join('') : '<div class="empty">To\'lovlar yo\'q</div>'}</div>`;
  } catch (e) { toast(e.message, 'err'); }
}

function profileView(d) {
  const drv = d.driver, left = daysLeft(drv.subscription_until);
  return `
    <div class="list-card">
      <div class="list-item"><span class="muted">Telefon</span><b>${fmtPhone(drv.phone)}</b></div>
      <div class="list-item"><span class="muted">Login</span><b>${esc(drv.login)}</b></div>
      <div class="list-item"><span class="muted">Mashina</span><b>${esc(drv.car_model)}${drv.car_color ? ', ' + esc(drv.car_color) : ''}</b></div>
      <div class="list-item"><span class="muted">Davlat raqami</span><span class="plate">${esc(drv.car_number)}</span></div>
      <div class="list-item"><span class="muted">O'rinlar</span><b>${drv.seats}</b></div>
      <div class="list-item"><span class="muted">Jami safarlar</span><b>${drv.trips}</b></div>
      <div class="list-item"><span class="muted">Abonent</span>${left > 0 ? `<span class="badge ${left <= 2 ? 'yellow' : 'green'}">${fmtDate(drv.subscription_until)} gacha</span>` : '<span class="badge red">Tugagan</span>'}</div>
    </div>
    ${d.support?.support_phone || d.support?.support_username ? `<div class="list-card">
      <div class="list-item"><b>Dispetcher</b><div class="row">
        ${d.support.support_phone ? `<a class="btn sm" href="tel:+998${esc(d.support.support_phone)}">${icon('phone')} Qo'ng'iroq</a>` : ''}
        ${d.support.support_username ? `<a class="btn sm" target="_blank" rel="noopener" href="https://t.me/${esc(d.support.support_username)}">${icon('send')} Telegram</a>` : ''}</div></div></div>` : ''}
    <div class="list-card"><div class="list-item"><div><b>🔔 Bildirishnomalar</b><div class="small faint">${{ on: 'Yoqilgan — sayt yopiq bo\'lsa ham buyurtma xabari keladi', off: 'O\'chiq', denied: 'Telefon sozlamalarida taqiqlangan', 'ios-install': 'Avval saytni asosiy ekranga qo\'shing', unsupported: 'Bu brauzer qo\'llab-quvvatlamaydi' }[pushStatus()]}</div></div>
      ${pushStatus() === 'on' ? '<button class="btn sm" data-pushtest>Sinash</button>' : pushStatus() === 'off' ? '<button class="btn sm primary" data-pushon>Yoqish</button>' : ''}</div></div>
    ${pushStatus() === 'denied' || pushStatus() === 'ios-install' ? pushAlert() : ''}
    <div class="alert yellow">${icon('phone')}<div class="small">Maslahat: brauzer menyusidan <b>«Bosh ekranga qo'shish»</b>ni tanlang — kabinet ilova kabi ochiladi.</div></div>
    <button class="btn danger lg block" id="logout">${icon('logout')} Chiqish</button>`;
}

if (store(TOKEN)) start(); else renderLogin();
