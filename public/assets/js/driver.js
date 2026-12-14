// m-taxi — haydovchi kabineti
const TOKEN = 'mtaxi_driver';
const api = makeApi('/api/driver/', TOKEN, () => { stopAll(); renderLogin(); });
const S = { data: null, tab: 'home', sig: '', seen: new Set(), gps: 'wait', lastSent: null, watchId: null, poll: null, trip: null, wake: null, audio: null, busy: false };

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
function start() {
  S.sig = '';
  refresh();
  S.poll = setInterval(refresh, 5000);
  startGps();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && store(TOKEN)) refresh(); });
}
function stopAll() {
  clearInterval(S.poll);
  if (S.watchId != null) navigator.geolocation.clearWatch(S.watchId);
  S.watchId = null; S.data = null;
  releaseWake();
}

async function refresh() {
  if (S.busy) return;
  try {
    const d = await api('poll');
    const fresh = d.offers.filter((o) => !S.seen.has(o.id));
    if (S.data && fresh.length) { beep(); navigator.vibrate?.([200, 100, 200]); toast(`🔔 Yangi buyurtma: ${som(fresh[0].price)}`); }
    d.offers.forEach((o) => S.seen.add(o.id));
    S.data = d;
    S.newIds = new Set(fresh.map((o) => o.id));
    d.driver.status === 'offline' ? releaseWake() : keepAwake();
    render();
  } catch (e) {
    if (e.status === 403) { store(TOKEN, null); stopAll(); renderLogin(); toast(e.message, 'err'); }
  }
}

// ====================== GPS ======================
function startGps() {
  if (!navigator.geolocation) { S.gps = 'bad'; return; }
  S.watchId = navigator.geolocation.watchPosition(onPos, () => { S.gps = 'bad'; render(true); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}
async function onPos(p) {
  const pt = { lat: p.coords.latitude, lng: p.coords.longitude };
  const wasOk = S.gps === 'ok';
  S.gps = 'ok';
  if (!wasOk) render(true);
  if (S.trip?.me) S.trip.me.geometry.setCoordinates([pt.lat, pt.lng]);
  const L = S.lastSent;
  const moved = L ? straight(L, pt) : Infinity;
  if (!L || Date.now() - L.t > 30000 || moved > 0.08) {
    S.lastSent = { ...pt, t: Date.now() };
    api('location', 'POST', pt).catch(() => {});
  }
}
function straight(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Ekran o'chib qolmasligi (liniyada bo'lganda)
async function keepAwake() { try { if (!S.wake && navigator.wakeLock) { S.wake = await navigator.wakeLock.request('screen'); S.wake.onrelease = () => (S.wake = null); } } catch {} }
function releaseWake() { try { S.wake?.release(); } catch {} S.wake = null; }

function beep() {
  try {
    S.audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const ctx = S.audio, t = ctx.currentTime;
    [0, 0.22].forEach((dt) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.4, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.18);
      o.start(t + dt); o.stop(t + dt + 0.2);
    });
  } catch {}
}

// ====================== Chizish ======================
const routeName = (id) => S.data?.routes.find((r) => r.id === id)?.name || id;
const STAGES = { accepted: 1, arrived: 2, ontrip: 3 };
const NEXT = { accepted: ['arrived', 'Yetib keldim', 'primary'], arrived: ['start', 'Safarni boshlash', 'dark'], ontrip: ['finish', 'Safarni yakunlash', 'green'] };

function render(force) {
  const d = S.data;
  if (!d) return;
  const sig = JSON.stringify([S.tab, S.gps, d.driver.status, d.driver.route_ids, d.driver.subscription_until, d.driver.rating, d.today, d.current && [d.current.id, d.current.status], d.offers.map((o) => [o.id, o.to_client_km])]);
  if (!force && sig === S.sig) return;
  S.sig = sig;
  const drv = d.driver;
  const gpsChip = `<span class="gps ${S.gps === 'ok' ? 'ok' : S.gps === 'bad' ? 'bad' : ''}"><i></i>GPS ${S.gps === 'ok' ? 'faol' : S.gps === 'bad' ? 'o\'chiq' : '…'}</span>`;
  const shell = (content) => `
  <div class="d-wrap">
    <div class="d-top">
      <div class="row between">${logoHTML()}${gpsChip}</div>
      <div class="d-who"><div class="avatar lg">${esc(initials(drv.full_name))}</div>
        <div class="grow"><h2>${esc(drv.full_name)}</h2><div class="sub">${esc(drv.car_model)} <span class="plate">${esc(drv.car_number)}</span></div></div></div>
    </div>
    <div class="d-body">${content}</div>
  </div>
  <nav class="tabbar"><div class="tabbar-in">
    <button class="tab ${S.tab === 'home' ? 'on' : ''}" data-tab="home">${icon('home')}Asosiy${d.offers.length && !d.current ? `<span class="dot">${d.offers.length}</span>` : ''}</button>
    <button class="tab ${S.tab === 'history' ? 'on' : ''}" data-tab="history">${icon('history')}Tarix</button>
    <button class="tab ${S.tab === 'profile' ? 'on' : ''}" data-tab="profile">${icon('user')}Profil</button>
  </div></nav>`;

  if (S.tab !== 'home') destroyTripMap();
  if (S.tab === 'home') $('#app').innerHTML = shell(homeView(d));
  else if (S.tab === 'history') { $('#app').innerHTML = shell('<div class="loading"><div class="spinner"></div></div>'); historyView(); }
  else $('#app').innerHTML = shell(profileView(d));
  $$('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; render(true); window.scrollTo(0, 0); }));
  bindHome();
  if (S.tab === 'home' && d.current) mountTripMap(d.current);
}

function alerts(d) {
  const out = [];
  const left = daysLeft(d.driver.subscription_until);
  if (left <= 0) out.push(`<div class="alert red">${icon('wallet')}<div>Abonent to'lovi muddati tugagan. Liniyaga chiqish uchun dispetcherga to'lov qiling${d.support?.support_phone ? `: <a href="tel:+998${esc(d.support.support_phone)}">${fmtPhone(d.support.support_phone)}</a>` : ''}.</div></div>`);
  else if (left <= 2) out.push(`<div class="alert yellow">${icon('clock')}<div>Abonent muddati tugashiga <b>${left} kun</b> qoldi (${fmtDate(d.driver.subscription_until)}).</div></div>`);
  if (S.gps === 'bad') out.push(`<div class="alert red">${icon('pin')}<div>Joylashuvga ruxsat bering. GPS o'chiq bo'lsa, buyurtmalar sizga yetib kelmaydi.</div></div>`);
  if (!d.driver.route_ids.length) out.push(`<div class="alert yellow">${icon('route')}<div>Qaysi yo'nalishlarda ishlashingizni pastda tanlang.</div></div>`);
  return out.join('');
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
  if (cur) main = tripView(cur);
  else if (st === 'online' && d.offers.length) {
    main = `<div class="sec-title">Yangi buyurtmalar <span class="badge yellow">${d.offers.length}</span></div>` + d.offers.map((o) => `
      <div class="offer ${S.newIds?.has(o.id) ? 'new' : ''}">
        <div class="offer-top"><div><div class="route">${esc(routeName(o.route_id))}</div><div class="small faint">#${o.id} · ${ago(o.created_at)}</div></div><div class="price">${num(o.price)}<span class="small faint" style="font-family:var(--font)"> so'm</span></div></div>
        <div class="offer-meta">
          <span>${icon('pin')}${o.to_client_km != null ? `Sizdan ${o.to_client_km} km` : 'Masofa noma\'lum'}</span>
          <span>${icon('users')}${o.passengers} kishi</span>
          ${Number(o.distance_km) ? `<span>${icon('route')}${o.distance_km} km yo'l</span>` : ''}
          <span>${icon('user')}${esc(o.client_name)}</span>
        </div>
        <div class="offer-actions"><button class="btn" data-reject="${o.id}">O'tkazish</button><button class="btn primary" data-accept="${o.id}">${icon('check')} Qabul qilish</button></div>
      </div>`).join('');
  } else if (st === 'online') {
    main = `<div class="empty-state"><div class="radar">${icon('search')}</div><h3>Buyurtma qidirilmoqda…</h3><div class="small">Mijoz yaqinda buyurtma bersa, shu yerda paydo bo'ladi va ovozli signal eshitiladi.</div></div>`;
  } else {
    main = `<div class="empty-state idle"><div class="radar">${icon('car')}</div><h3>Ishni boshlashga tayyormisiz?</h3><div class="small">Yo'nalishlarni tanlang va yuqoridagi yashil tugma bilan liniyaga chiqing.</div></div>`;
  }
  return alerts(d) + power + mini + main + routes;
}

function tripView(o) {
  const c = o.client || {};
  const [next, label, cls] = NEXT[o.status];
  const target = o.status === 'ontrip' && o.dest_lat ? { lat: o.dest_lat, lng: o.dest_lng, name: 'Manzilga' } : o.status === 'ontrip' ? null : { lat: o.pickup_lat, lng: o.pickup_lng, name: 'Mijozga' };
  const title = { accepted: 'Mijozga yo\'l oling', arrived: 'Mijozni kuting', ontrip: 'Safar davom etmoqda' }[o.status];
  return `<div class="trip">
    <div class="map" id="tripMap"></div>
    <div class="trip-body">
      <div class="stepper">${[1, 2, 3, 4].map((i) => `<div class="${i <= STAGES[o.status] ? 'on' : ''}"></div>`).join('')}</div>
      <div class="stage"><div><div class="tiny faint">#${o.id} · ${esc(routeName(o.route_id))}</div><h3>${title}</h3></div>${badge(ORDER_STATUS, o.status)}</div>
      <div class="client"><div class="avatar">${esc(initials(c.full_name))}</div><div class="grow"><b>${esc(c.full_name || 'Mijoz')}</b><div class="small faint">${fmtPhone(c.phone)}${c.username ? ' · @' + esc(c.username) : ''}</div></div>
        ${c.phone ? `<a class="call" href="tel:+998${esc(c.phone)}" aria-label="Qo'ng'iroq">${icon('phone')}</a>` : ''}</div>
      <div class="trip-grid">
        <div><span>Narx (naqd)</span><b>${som(o.price)}</b></div>
        <div><span>Yo'lovchilar</span><b>${o.passengers} kishi</b></div>
        <div><span>Masofa</span><b>${Number(o.distance_km) ? o.distance_km + ' km' : '—'}</b></div>
        <div><span>Qabul qilingan</span><b>${fmtTime(o.accepted_at)}</b></div>
      </div>
      ${target ? `<a class="btn block" target="_blank" rel="noopener" href="${navLink(target.lat, target.lng)}">${icon('nav')} ${target.name} yo'l (Yandex)</a>` : ''}
      <button class="btn ${cls} lg block" data-next="${next}" data-id="${o.id}">${label}</button>
      ${o.status !== 'ontrip' ? `<button class="btn ghost sm" data-cancel="${o.id}" style="align-self:center;color:var(--red)">Buyurtmadan voz kechish</button>` : ''}
    </div></div>`;
}

function bindHome() {
  const act = async (fn) => { if (S.busy) return; S.busy = true; try { await fn(); } catch (e) { toast(e.message, 'err'); } S.busy = false; await refresh(); };
  const p = $('#power');
  if (p) p.onclick = () => act(async () => {
    try { S.audio ||= new (window.AudioContext || window.webkitAudioContext)(); S.audio.resume(); } catch {}
    const online = S.data.driver.status !== 'online';
    await api('status', 'POST', { online });
    toast(online ? 'Liniyaga chiqdingiz. Omad!' : 'Liniyadan chiqdingiz');
  });
  $$('[data-route]').forEach((b) => (b.onclick = () => act(async () => {
    const ids = new Set(S.data.driver.route_ids);
    ids.has(b.dataset.route) ? ids.delete(b.dataset.route) : ids.add(b.dataset.route);
    await api('routes', 'PUT', { route_ids: [...ids] });
  })));
  $$('[data-accept]').forEach((b) => (b.onclick = () => act(async () => { await api(`orders/${b.dataset.accept}/accept`, 'POST'); toast('Buyurtma qabul qilindi! Mijozga xabar yuborildi'); })));
  $$('[data-reject]').forEach((b) => (b.onclick = () => act(() => api(`orders/${b.dataset.reject}/reject`, 'POST'))));
  $$('[data-next]').forEach((b) => (b.onclick = () => act(async () => {
    await api(`orders/${b.dataset.id}/${b.dataset.next}`, 'POST');
    if (b.dataset.next === 'finish') toast('Safar yakunlandi! Rahmat');
  })));
  $$('[data-cancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Buyurtmadan voz kechasizmi? Mijozga boshqa haydovchi qidiriladi.', { ok: 'Voz kechish', danger: true }))) return;
    act(() => api(`orders/${b.dataset.cancel}/cancel`, 'POST'));
  }));
  const lo = $('#logout');
  if (lo) lo.onclick = async () => {
    if (S.data.driver.status === 'busy') return toast('Avval buyurtmani yakunlang', 'err');
    if (S.data.driver.status === 'online') await api('status', 'POST', { online: false }).catch(() => {});
    store(TOKEN, null); stopAll(); renderLogin();
  };
}

// Joriy buyurtma xaritasi
async function mountTripMap(o) {
  const el = $('#tripMap');
  if (!el) return;
  if (S.trip && S.trip.id === o.id && S.trip.status === o.status && S.trip.el.isConnected) return;
  destroyTripMap();
  S.trip = { id: o.id, status: o.status, el };
  const drv = S.data.driver;
  const m = await createMap(el, { center: [o.pickup_lat, o.pickup_lng], zoom: 14 });
  if (!m || !S.trip || S.trip.el !== el) { m?.map.destroy(); return; }
  S.trip.map = m.map;
  const pts = [[o.pickup_lat, o.pickup_lng]];
  m.map.geoObjects.add(new m.ymaps.Placemark([o.pickup_lat, o.pickup_lng], { iconCaption: 'Mijoz' }, { preset: 'islands#redCircleDotIconWithCaption' }));
  if (o.dest_lat) { pts.push([o.dest_lat, o.dest_lng]); m.map.geoObjects.add(new m.ymaps.Placemark([o.dest_lat, o.dest_lng], { iconCaption: 'Manzil' }, { preset: 'islands#blackCircleDotIconWithCaption' })); }
  if (drv.lat) {
    pts.push([drv.lat, drv.lng]);
    S.trip.me = new m.ymaps.Placemark([drv.lat, drv.lng], { hintContent: 'Siz' }, { preset: 'islands#yellowAutoIcon' });
    m.map.geoObjects.add(S.trip.me);
  }
  if (pts.length > 1) m.map.setBounds(m.ymaps.util.bounds.fromPoints(pts), { checkZoomRange: true, zoomMargin: 40 });
}
function destroyTripMap() { try { S.trip?.map?.destroy(); } catch {} S.trip = null; }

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
    <div class="alert yellow">${icon('phone')}<div class="small">Maslahat: brauzer menyusidan <b>«Bosh ekranga qo'shish»</b>ni tanlang — kabinet ilova kabi ochiladi.</div></div>
    <button class="btn danger lg block" id="logout">${icon('logout')} Chiqish</button>`;
}

if (store(TOKEN)) start(); else renderLogin();
