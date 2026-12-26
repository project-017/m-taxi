// m-taxi — admin sayti
const TOKEN = 'mtaxi_admin';
const api = makeApi('/api/admin/', TOKEN, () => renderLogin());
const S = { section: 'dashboard', timers: [], routes: [], places: [], map: null };

const SECTIONS = [
  ['Asosiy', [['dashboard', 'Boshqaruv paneli', 'dashboard'], ['map', 'Jonli xarita', 'map'], ['points', 'Bekatlar va manzillar', 'pin']]],
  ['Boshqaruv', [['drivers', 'Taksilar', 'car'], ['orders', 'Buyurtmalar', 'receipt'], ['clients', 'Mijozlar', 'users'], ['promos', 'Promokodlar', 'gift']]],
  ['Sozlamalar', [['bot', 'Mijoz boti', 'bot'], ['adminbot', 'Admin boti', 'key'], ['prices', 'Masofa narxlari', 'route'], ['subscription', 'Abonent taksi', 'wallet'], ['account', 'Admin sozlamalari', 'cog']]]
];
const routeName = (id) => S.routes.find((r) => r.id === id)?.name || id;

// ====================== Kirish ======================
function renderLogin() {
  clearTimers();
  $('#app').innerHTML = `
  <div class="auth"><form class="auth-card" id="loginForm">
    ${logoHTML('Boshqaruv paneli')}
    <h1>Admin sifatida kirish</h1>
    <p class="muted small" style="margin:0">Mudin–Esaboy taksi xizmatini boshqarish</p>
    <div class="stack">
      <div class="field"><label>Login</label><input class="input" name="login" value="admin" autocomplete="username" required></div>
      <div class="field"><label>Parol</label><input class="input" name="password" type="password" autocomplete="current-password" required autofocus></div>
      <button class="btn primary lg block">Kirish</button>
    </div>
  </form></div>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api('login', 'POST', { login: f.get('login'), password: f.get('password') });
      store(TOKEN, r.token);
      boot();
    } catch (err) { toast(err.message, 'err'); }
  };
}

// ====================== Karkas ======================
function renderShell() {
  $('#app').innerHTML = `
  <div class="shell">
    <aside class="side" id="side">
      ${logoHTML('Admin')}
      <div class="side-strip"></div>
      ${SECTIONS.map(([g, items]) => `<div class="side-label">${g}</div>` + items.map(([id, t, ic]) =>
        `<button class="nav-item" data-go="${id}">${icon(ic)}<span>${t}</span>${id === 'orders' ? '<span class="count hidden" id="activeCount"></span>' : ''}</button>`).join('')).join('')}
      <div class="side-foot"><button class="nav-item" id="logout">${icon('logout')}<span>Chiqish</span></button></div>
    </aside>
    <div class="main">
      <div class="topbar">${logoHTML()}<button class="btn icon-only" id="menuBtn">${icon('menu')}</button></div>
      <div class="page" id="page"></div>
    </div>
  </div>`;
  $$('[data-go]').forEach((b) => (b.onclick = () => { location.hash = b.dataset.go; $('#side').classList.remove('open'); }));
  $('#logout').onclick = () => { store(TOKEN, null); location.hash = ''; renderLogin(); };
  $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
}

function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; if (S.map) { S.map.destroy(); S.map = null; } }
function every(ms, fn) { S.timers.push(setInterval(fn, ms)); }
const page = () => $('#page');
const head = (title, sub, actions = '') => `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="row wrap">${actions}</div></div>`;

async function go() {
  const id = location.hash.slice(1) || 'dashboard';
  S.section = SECTIONS.flatMap((g) => g[1]).some((x) => x[0] === id) ? id : 'dashboard';
  clearTimers();
  $$('[data-go]').forEach((b) => b.classList.toggle('on', b.dataset.go === S.section));
  page().innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  try { await VIEWS[S.section](); } catch (e) { page().innerHTML = `<div class="card empty"><div class="big">⚠️</div>${esc(e.message)}</div>`; }
}

async function boot() {
  if (!store(TOKEN)) return renderLogin();
  renderShell();
  try {
    const r = await api('routes');
    S.routes = r.routes; S.places = r.places;
  } catch (e) { if (e.status === 401) return; }
  window.onhashchange = go;
  go();
  refreshCount(); setInterval(refreshCount, 30000);
  checkAlerts(); setInterval(checkAlerts, 10000);
}

// ---------- SOS signallari (har 10 soniyada) ----------
const seenAlerts = new Set();
async function checkAlerts() {
  let list;
  try { list = await api('alerts'); } catch { return; }
  let box = $('#sosBox');
  if (!list.length) { box?.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'sosBox'; box.className = 'sos-box'; document.body.appendChild(box); }
  const fresh = list.some((a) => !seenAlerts.has(a.id));
  list.forEach((a) => seenAlerts.add(a.id));
  box.innerHTML = list.map((a) => `<div class="sos-item">
    <div class="sos-ic">🆘</div>
    <div class="grow"><b>SOS · buyurtma #${a.id}</b> <span class="small">${ago(a.sos_at)}</span>
      <div class="small">Mijoz: <b>${esc(a.clients?.full_name || '—')}</b> ${a.clients?.phone ? `<a href="tel:+998${esc(a.clients.phone)}">${fmtPhone(a.clients.phone)}</a>` : ''}</div>
      ${a.drivers ? `<div class="small">Haydovchi: <b>${esc(a.drivers.full_name)}</b> <span class="plate">${esc(a.drivers.car_number)}</span> <a href="tel:+998${esc(a.drivers.phone)}">${fmtPhone(a.drivers.phone)}</a></div>` : ''}
      <div class="small">${esc(routeName(a.route_id))} · ${badge(ORDER_STATUS, a.status)}
        ${a.drivers?.lat != null ? ` · <a target="_blank" rel="noopener" href="https://yandex.uz/maps/?pt=${a.drivers.lng},${a.drivers.lat}&z=16&l=map">Mashina joylashuvi</a>` : ''}</div></div>
    <button class="btn sm" data-resolve="${a.id}">Hal qilindi</button></div>`).join('');
  $$('[data-resolve]', box).forEach((b) => (b.onclick = async () => {
    try { await api(`orders/${b.dataset.resolve}/sos-resolve`, 'POST'); toast('Belgilandi'); checkAlerts(); } catch (e) { toast(e.message, 'err'); }
  }));
  if (fresh) sosBeep();
}
function sosBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(), t = ctx.currentTime;
    [0, 0.3, 0.6, 0.9].forEach((dt, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = i % 2 ? 1300 : 900; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, t + dt); g.gain.exponentialRampToValueAtTime(0.2, t + dt + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.25);
      o.start(t + dt); o.stop(t + dt + 0.27);
    });
  } catch {}
}

async function refreshCount() {
  try {
    const list = await api('orders?status=active');
    const el = $('#activeCount');
    if (el) { el.textContent = list.length; el.classList.toggle('hidden', !list.length); }
  } catch {}
}

// ====================== Bo'limlar ======================
const VIEWS = {};

// ---------- Boshqaruv paneli ----------
VIEWS.dashboard = async function () {
  const draw = async () => {
    const [s, active] = await Promise.all([api('stats'), api('orders?status=active')]);
    if (S.section !== 'dashboard') return;
    const max = Math.max(1, ...s.days.map((d) => d.trips));
    const rmax = Math.max(1, ...s.byRoute.map((r) => r.trips));
    page().innerHTML = head('Boshqaruv paneli', 'Bugun — ' + fmtLong(Date.now()),
      `<button class="btn" id="refresh">${icon('refresh')} Yangilash</button>`) + `
    <div class="tiles">
      <div class="tile accent"><div class="lbl">${icon('car')} Liniyada</div><div class="val">${s.drivers.online + s.drivers.busy} <span style="font-size:15px;color:#8d919c">/ ${s.drivers.total}</span></div><div class="sub">${s.drivers.busy} tasi buyurtmada</div></div>
      <div class="tile"><div class="lbl">${icon('receipt')} Bugungi buyurtmalar</div><div class="val">${s.today.orders}</div><div class="sub">${s.today.done} yakunlangan · ${s.today.cancelled} bekor</div></div>
      <div class="tile"><div class="lbl">${icon('wallet')} Bugungi aylanma</div><div class="val">${num(s.today.sum)}</div><div class="sub">so'm, yakunlangan safarlar</div></div>
      <div class="tile"><div class="lbl">${icon('users')} Mijozlar</div><div class="val">${s.clients}</div><div class="sub">Telegram botda ro'yxatdan o'tgan</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h3>So'nggi 7 kun safarlari</h3><span class="badge plain">${s.days.reduce((a, d) => a + d.trips, 0)} ta safar</span></div>
        <div class="bars">${s.days.map((d, i) => `<div class="bar ${i === 6 ? 'today' : ''}" title="${num(d.sum)} so'm"><em>${d.trips || ''}</em><i style="height:${(d.trips / max) * 140}px"></i>${weekdayShort(new Date(d.day).getTime() + 12 * 3600e3)}</div>`).join('')}</div>
      </div>
      <div class="card"><div class="card-head"><h3>Yo'nalishlar bo'yicha</h3><span class="tiny faint">7 kun</span></div>
        <div class="route-rows">${s.byRoute.map((r) => `<div class="route-row"><span>${esc(r.name)}</span><span class="track"><i style="width:${(r.trips / rmax) * 100}%"></i></span><b class="mono">${r.trips}</b></div>`).join('')}</div>
        <div class="row between" style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line-2)">
          <span class="small muted">Abonent tushumi (30 kun)</span><b class="display">${som(s.subscriptionMonth)}</b></div>
        ${s.drivers.expired ? `<div class="row between" style="margin-top:8px"><span class="small muted">Abonenti tugagan haydovchilar</span><a href="#subscription" class="badge red">${s.drivers.expired} ta</a></div>` : ''}
      </div>
    </div>
    <div class="card"><div class="card-head"><h3>Faol buyurtmalar</h3><a class="btn sm" href="#orders">Barchasi</a></div>${ordersTable(active, true)}</div>`;
    $('#refresh').onclick = draw;
    bindOrderActions(draw);
  };
  await draw();
  every(20000, draw);
};

// ---------- Jonli xarita ----------
VIEWS.map = async function () {
  const show = store('mtaxi_admin_layers') || { drivers: true, orders: true, homes: true, points: true };
  page().innerHTML = head('Jonli xarita', 'Haydovchilar, kutilayotgan buyurtmalar, mijozlar uylari va bekatlar (har 10 soniyada yangilanadi)',
    `<div class="layer-toggles">${[['drivers', '🚕 Haydovchilar'], ['orders', '🔴 Buyurtmalar'], ['homes', '🏠 Mijozlar uyi'], ['points', '🚏 Bekatlar']].map(([k, t]) =>
      `<button class="chip ${show[k] ? 'on' : ''}" data-layer="${k}">${t} <b data-cnt="${k}"></b></button>`).join('')}</div>`) +
    '<div class="card" style="padding:8px"><div class="map map-page" id="bigMap"></div></div>';
  const m = await YM.create($('#bigMap'), { zoom: 11, center: { lat: 38.95, lng: 65.72 }, controls: ['zoom', '3d'] });
  if (!m) return;
  S.map = m;
  for (const p of S.places) m.marker(p, { html: `<span class="mk-label strong">${esc(p.name)}</span>`, z: 1 });
  const L = { drivers: [], orders: [], homes: [], points: [] };
  let data = null;
  const paint = (k) => {
    L[k].forEach((x) => x.remove());
    L[k] = [];
    if (!data || !show[k]) return;
    if (k === 'drivers') L[k] = data.drivers.map((x) => m.marker(x, { html: YM.MK.car(x.status === 'busy'), z: 9, title: `${x.full_name} · ${x.car_number}`,
      onClick: () => toast(`🚕 ${x.full_name} · ${x.car_number} · ${DRIVER_STATUS[x.status][0]} · ${ago(x.location_at)}`, 'info') }));
    if (k === 'orders') L[k] = data.orders.filter((o) => o.status === 'searching').map((o) => m.marker({ lat: o.pickup_lat, lng: o.pickup_lng }, { html: YM.MK.order('#' + o.id + ' · ' + num(o.price)), z: 8,
      onClick: () => toast(`#${o.id} · ${routeName(o.route_id)} · ${o.pickup_name || ''} → ${o.dest_name || ''} · ${som(o.price)} · ${ago(o.created_at)}`, 'info') }));
    if (k === 'homes') L[k] = data.homes.map((h) => m.marker(h, { html: YM.MK.home(h.name), z: 2, title: h.name,
      onClick: () => toast(`🏠 ${h.name} · ${fmtPhone(h.phone)}${h.note ? ' · ' + h.note : ''}`, 'info') }));
    if (k === 'points') L[k] = data.points.filter((p) => p.active).map((p) => m.marker(p, { html: YM.MK.point(p.kind, p.name), z: 5, title: p.note || p.name }));
    const c = $(`[data-cnt="${k}"]`);
    if (c) c.textContent = k === 'orders' ? data.orders.filter((o) => o.status === 'searching').length : k === 'points' ? data.points.filter((p) => p.active).length : data[k].length;
  };
  $$('[data-layer]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.layer; show[k] = !show[k]; b.classList.toggle('on', show[k]); store('mtaxi_admin_layers', show); paint(k);
  }));
  const draw = async () => { data = await api('map'); Object.keys(L).forEach(paint); };
  await draw();
  every(10000, draw);
};

// ---------- Bekatlar va manzillar ----------
VIEWS.points = async function () {
  let list = await api('points');
  let adding = false;
  const placeName = (id) => S.places.find((p) => p.id === id)?.name || '—';
  page().innerHTML = head('Bekatlar va manzillar', 'Xaritada istalgan joyni belgilang: bekat, bozor, shifoxona va h.k. Ular barcha haydovchilar va mijozlar xaritasida ko\'rinadi, mijozlar ularni manzil sifatida tanlaydi.',
    `<button class="btn" id="hereBtn">📍 Turgan joyimni qo'shish</button><button class="btn primary" id="addBtn">${icon('plus')} Xaritadan qo'shish</button>`) + `
  <div class="points-grid">
    <div class="card" style="padding:8px;position:relative"><div class="map map-page" id="pMap"></div><div class="add-hint hidden" id="addHint">${icon('pin')} Xaritada kerakli joyni bosing <button class="btn sm" id="addCancel">Bekor qilish</button></div></div>
    <div class="card"><div class="card-head"><h3>Ro'yxat</h3><span class="small faint" id="pCount"></span></div><div id="pList"></div></div>
  </div>`;
  let meMk = null;
  const locateMe = async () => {
    toast('Joylashuv aniqlanmoqda…', 'info');
    const p = await geoPosition();
    if (m) { meMk ? meMk.set(p) : (meMk = m.marker(p, { html: YM.MK.me(), z: 20, title: 'Siz shu yerdasiz' })); m.setView(p, 17); }
    if (p.acc > 100) toast(`Aniqlik past: ±${Math.round(p.acc)} m. Belgini surib aniqlashtiring`, 'err');
    return p;
  };
  const m = await YM.create($('#pMap'), { zoom: 11, center: { lat: 38.95, lng: 65.72 }, controls: ['zoom', '3d', 'locate'], onLocate: () => locateMe().catch((e) => toast(e.message, 'err')) });
  if (m) S.map = m;
  let mk = [];
  const draw = () => {
    mk.forEach((x) => x.remove());
    mk = m ? list.map((p) => m.marker(p, {
      html: YM.MK.point(p.kind, p.name), z: 5, draggable: true, title: 'Surib joyini o\'zgartiring, bosib tahrirlang',
      onClick: () => edit(p),
      onDragEnd: async (pt) => {
        try { const r = await api('points/' + p.id, 'PUT', { ...p, ...pt }); Object.assign(p, r); toast(`«${p.name}» joyi yangilandi`); } catch (e) { toast(e.message, 'err'); }
        drawList();
      }
    })) : [];
    drawList();
  };
  const drawList = () => {
    $('#pCount').textContent = list.length + ' ta';
    $('#pList').innerHTML = list.length ? list.map((p) => `<div class="pt-row ${p.active ? '' : 'off'}">
        <div class="pt-ic k-${esc(p.kind)}">${{ bekat: '🚏', manzil: '📍', bozor: '🛒', shifoxona: '🏥', maktab: '🏫', boshqa: '⭐' }[p.kind] || '📍'}</div>
        <div class="grow"><b>${esc(p.name)}</b><div class="small faint">${esc(POINT_KINDS[p.kind] || p.kind)} · ${esc(placeName(p.place_id))}${p.note ? ' · ' + esc(p.note) : ''}${p.active ? '' : ' · <span class="badge plain">yashirin</span>'}</div></div>
        <div class="td-actions"><button class="btn sm icon-only" data-fly="${p.id}" title="Xaritada">${icon('pin')}</button><button class="btn sm icon-only" data-edit="${p.id}" title="Tahrirlash">${icon('edit')}</button><button class="btn sm icon-only danger" data-del="${p.id}" title="O'chirish">${icon('trash')}</button></div>
      </div>`).join('') : `<div class="empty"><div class="big">🚏</div>Hali nuqtalar yo'q.<br>«Xaritadan qo'shish» tugmasini bosing va xaritada joyni belgilang — masalan, Qarshi va Koson bekatlari.</div>`;
    $$('[data-fly]').forEach((b) => (b.onclick = () => { const p = list.find((x) => String(x.id) === b.dataset.fly); m?.setView(p, 17); }));
    $$('[data-edit]').forEach((b) => (b.onclick = () => edit(list.find((x) => String(x.id) === b.dataset.edit))));
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      const p = list.find((x) => String(x.id) === b.dataset.del);
      if (!(await confirmBox(`«${esc(p.name)}» o'chirilsinmi?`, { ok: 'O\'chirish', danger: true }))) return;
      try { await api('points/' + p.id, 'DELETE'); list = list.filter((x) => x !== p); toast('O\'chirildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
  };
  const nearestPlace = (pt) => S.places.reduce((best, p) => (!best || YM.km(p, pt) < YM.km(best, pt) ? p : best), null);
  function edit(p, pt) {
    const isNew = !p;
    const v = p || { name: '', kind: 'bekat', place_id: nearestPlace(pt)?.id || '', note: '', active: true, ...pt };
    const md = modal({
      title: isNew ? 'Yangi nuqta' : 'Nuqtani tahrirlash', width: 480,
      body: `<div class="form-grid">
        <div class="field full"><label>Nomi</label><input class="input" id="fName" value="${esc(v.name)}" placeholder="Masalan: Qarshi avtovokzali" maxlength="60"></div>
        <div class="field"><label>Turi</label><select class="input" id="fKind">${Object.entries(POINT_KINDS).map(([k, t]) => `<option value="${k}" ${k === v.kind ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="field"><label>Aholi punkti</label><select class="input" id="fPlace"><option value="">—</option>${S.places.map((x) => `<option value="${x.id}" ${x.id === v.place_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div class="field full"><label>Izoh (ixtiyoriy)</label><input class="input" id="fNote" value="${esc(v.note)}" placeholder="Masalan: Mudin yo'nalishi mashinalari shu yerda turadi" maxlength="200"></div>
        <div class="field full"><label class="row" style="gap:10px;cursor:pointer"><input type="checkbox" id="fActive" ${v.active ? 'checked' : ''}> Haydovchi va mijozlarga ko'rinsin</label></div>
        <div class="field full small faint">Koordinata: ${Number(v.lat).toFixed(5)}, ${Number(v.lng).toFixed(5)} — joyini o'zgartirish uchun belgini xaritada suring</div>
      </div>`,
      foot: `<button class="btn" data-close>Bekor qilish</button><button class="btn primary" data-ok>${icon('check')} Saqlash</button>`
    });
    $('#fName', md).focus();
    $('[data-ok]', md).onclick = async () => {
      const body = { name: $('#fName', md).value, kind: $('#fKind', md).value, place_id: $('#fPlace', md).value || null, note: $('#fNote', md).value, active: $('#fActive', md).checked, lat: v.lat, lng: v.lng };
      try {
        if (isNew) list.push(await api('points', 'POST', body));
        else Object.assign(p, await api('points/' + p.id, 'PUT', body));
        list.sort((a, b) => a.name.localeCompare(b.name));
        md.close(); toast('Saqlandi'); draw();
      } catch (e) { toast(e.message, 'err'); }
    };
  }
  const setAdding = (on) => { adding = on; $('#addHint').classList.toggle('hidden', !on); $('#pMap').classList.toggle('picking', on); };
  $('#addBtn').onclick = () => { if (!m) return toast('Xarita yuklanmagan', 'err'); setAdding(true); };
  $('#hereBtn').onclick = async () => {
    try { const p = await locateMe(); setAdding(false); edit(null, { lat: p.lat, lng: p.lng }); } catch (e) { toast(e.message, 'err'); }
  };
  $('#addCancel').onclick = () => setAdding(false);
  m?.on('click', (pt) => { if (!adding) return; setAdding(false); edit(null, pt); });
  draw();
};

// ---------- Taksilar ----------
VIEWS.drivers = async function () {
  let list = await api('drivers');
  let q = '';
  const draw = () => {
    const rows = list.filter((d) => !q || [d.full_name, d.phone, d.car_number, d.login, d.car_model].join(' ').toLowerCase().includes(q));
    page().innerHTML = head('Taksilar', `Parkdagi haydovchilar: ${list.length} ta. Har bir haydovchiga login va parol beriladi — u <b>/driver</b> sahifasidan kiradi.`,
      `<button class="btn primary" id="add">${icon('plus')} Haydovchi qo'shish</button>`) + `
    <div class="toolbar"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Ism, telefon yoki davlat raqami…" value="${esc(q)}"></div></div>
    <div class="card"><div class="table-wrap">${rows.length ? `<table>
      <thead><tr><th>Haydovchi</th><th>Mashina</th><th>Yo'nalishlar</th><th>Holat</th><th>Abonent</th><th>Reyting</th><th></th></tr></thead><tbody>
      ${rows.map((d) => {
        const left = daysLeft(d.subscription_until);
        return `<tr>
        <td><div class="person"><div class="avatar">${esc(initials(d.full_name))}</div><div><b>${esc(d.full_name)}</b><span>${fmtPhone(d.phone)} · <span class="mono">@${esc(d.login)}</span></span></div></div></td>
        <td><div>${esc(d.car_model)} <span class="faint small">${esc(d.car_color)}</span></div><span class="plate">${esc(d.car_number)}</span></td>
        <td class="small">${d.route_ids.length ? d.route_ids.map((r) => esc(routeName(r))).join('<br>') : '<span class="faint">tanlanmagan</span>'}</td>
        <td>${d.blocked ? '<span class="badge red">Bloklangan</span>' : badge(DRIVER_STATUS, d.status)}</td>
        <td>${left > 0 ? `<span class="badge ${left <= 2 ? 'yellow' : 'green'}">${left} kun</span>` : '<span class="badge red">Tugagan</span>'}</td>
        <td class="nowrap">⭐ ${Number(d.rating).toFixed(1)} <span class="faint small">· ${d.trips} safar</span></td>
        <td><div class="td-actions">
          <button class="btn sm icon-only" title="Tahrirlash" data-edit="${d.id}">${icon('edit')}</button>
          <button class="btn sm icon-only" title="${d.blocked ? 'Blokdan chiqarish' : 'Bloklash'}" data-block="${d.id}">${icon(d.blocked ? 'check' : 'ban')}</button>
          <button class="btn sm icon-only danger" title="O'chirish" data-del="${d.id}">${icon('trash')}</button>
        </div></td></tr>`;
      }).join('')}</tbody></table>` : `<div class="empty"><div class="big">🚕</div>${list.length ? 'Hech narsa topilmadi' : 'Hali haydovchilar qo\'shilmagan. «Haydovchi qo\'shish» tugmasini bosing.'}</div>`}</div></div>`;
    const qi = $('#q');
    qi.oninput = () => { q = qi.value.toLowerCase().trim(); const pos = qi.selectionStart; draw(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
    $('#add').onclick = () => driverForm();
    $$('[data-edit]').forEach((b) => (b.onclick = () => driverForm(list.find((d) => d.id === b.dataset.edit))));
    $$('[data-block]').forEach((b) => (b.onclick = async () => {
      const d = list.find((x) => x.id === b.dataset.block);
      if (!d.blocked && !(await confirmBox(`<b>${esc(d.full_name)}</b> bloklansinmi? U liniyaga chiqa olmaydi.`, { ok: 'Bloklash', danger: true }))) return;
      try { await api('drivers/' + d.id, 'PATCH', { blocked: !d.blocked }); toast(d.blocked ? 'Blokdan chiqarildi' : 'Bloklandi'); reload(); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      const d = list.find((x) => x.id === b.dataset.del);
      if (!(await confirmBox(`<b>${esc(d.full_name)}</b> butunlay o'chirilsinmi? Bu amalni qaytarib bo'lmaydi.`, { ok: 'O\'chirish', danger: true }))) return;
      try { await api('drivers/' + d.id, 'DELETE'); toast('O\'chirildi'); reload(); } catch (e) { toast(e.message, 'err'); }
    }));
  };
  const reload = async () => { list = await api('drivers'); draw(); };
  draw();

  function driverForm(d) {
    const edit = !!d;
    const v = (k, def = '') => esc(d ? d[k] ?? def : def);
    const genPass = () => String(Math.floor(100000 + Math.random() * 900000));
    const m = modal({
      title: edit ? 'Haydovchini tahrirlash' : 'Yangi haydovchi',
      width: 620,
      body: `<form id="df" class="form-grid">
        <div class="field full"><label>Familiya, ism</label><input class="input" name="full_name" value="${v('full_name')}" placeholder="Karimov Aziz" required></div>
        <div class="field"><label>Telefon</label><input class="input" name="phone" value="${d ? fmtPhone(d.phone) : ''}" placeholder="+998 90 123 45 67" required></div>
        <div class="field"><label>O'rinlar soni</label><input class="input" name="seats" type="number" min="1" max="20" value="${v('seats', 4)}"></div>
        <div class="field"><label>Mashina modeli</label><input class="input" name="car_model" value="${v('car_model')}" placeholder="Chevrolet Cobalt" required></div>
        <div class="field"><label>Rangi</label><input class="input" name="car_color" value="${v('car_color')}" placeholder="Oq"></div>
        <div class="field full"><label>Davlat raqami</label><input class="input" name="car_number" value="${v('car_number')}" placeholder="70 A 123 BC" required style="text-transform:uppercase"></div>
        <div class="field full"><label>Yo'nalishlar</label><div class="chips" id="rchips">${S.routes.map((r) => `<label class="chip ${d?.route_ids.includes(r.id) ? 'on' : ''}"><input type="checkbox" value="${r.id}" ${d?.route_ids.includes(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`).join('')}</div>
          <span class="hint">Haydovchi o'z kabinetida ham o'zgartira oladi</span></div>
        <div class="field"><label>Login</label><input class="input" name="login" value="${v('login')}" placeholder="aziz" required autocomplete="off"></div>
        <div class="field"><label>${edit ? 'Yangi parol (ixtiyoriy)' : 'Parol'}</label><div class="input-group"><input class="input" name="password" value="${edit ? '' : genPass()}" ${edit ? 'placeholder="o\'zgartirmaslik uchun bo\'sh qoldiring"' : 'required'} autocomplete="off"><button type="button" class="btn icon-only" id="gen" title="Parol yaratish">${icon('key')}</button></div></div>
        <div class="field full"><label>Izoh</label><input class="input" name="note" value="${v('note')}" placeholder="Ixtiyoriy"></div>
      </form>`,
      foot: `<button class="btn" data-close>Bekor qilish</button><button class="btn primary" id="save">${edit ? 'Saqlash' : 'Qo\'shish'}</button>`
    });
    $$('#rchips .chip', m).forEach((c) => c.querySelector('input').addEventListener('change', (e) => c.classList.toggle('on', e.target.checked)));
    $('#gen', m).onclick = () => { $('[name=password]', m).value = genPass(); };
    $('#save', m).onclick = async () => {
      const f = new FormData($('#df', m));
      const body = Object.fromEntries(f.entries());
      body.route_ids = $$('#rchips input:checked', m).map((i) => i.value);
      if (edit && !body.password) delete body.password;
      try {
        await (edit ? api('drivers/' + d.id, 'PATCH', body) : api('drivers', 'POST', body));
        m.close();
        if (!edit || body.password) showCredentials(body.login, body.password);
        else toast('Saqlandi');
        reload();
      } catch (e) { toast(e.message, 'err'); }
    };
  }
};

function showCredentials(login, password) {
  const url = location.origin + '/driver';
  const text = `m-taxi haydovchi kabineti\nManzil: ${url}\nLogin: ${login}\nParol: ${password}`;
  const m = modal({
    title: 'Haydovchi kirish ma\'lumotlari', width: 460,
    body: `<div class="login-hint stack" style="gap:8px">
      <div>Ushbu ma'lumotlarni haydovchiga bering:</div>
      <div>Manzil: <b>${esc(url)}</b></div>
      <div>Login: <span class="cred">${esc(login)}</span></div>
      <div>Parol: <span class="cred">${esc(password)}</span></div></div>
      <p class="small muted" style="margin:12px 0 0">Parol saqlangandan keyin qayta ko'rsatilmaydi. Unutilsa — tahrirlash oynasida yangisini o'rnating.</p>`,
    foot: `<button class="btn" id="cp">${icon('copy')} Nusxa olish</button><button class="btn primary" data-close>Tayyor</button>`
  });
  $('#cp', m).onclick = () => navigator.clipboard.writeText(text).then(() => toast('Nusxa olindi'));
}

// ---------- Buyurtmalar ----------
function ordersTable(list, compact) {
  if (!list.length) return `<div class="empty"><div class="big">🧾</div>Buyurtmalar yo'q</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>#</th><th>Vaqt</th><th>Mijoz</th><th>Yo'nalish</th><th>Haydovchi</th><th>Narx</th><th>Holat</th><th></th></tr></thead><tbody>
  ${list.map((o) => `<tr>
    <td class="mono"><b>${o.id}</b></td>
    <td class="nowrap small">${fmtDT(o.created_at)}${compact ? `<div class="faint tiny">${ago(o.created_at)}</div>` : ''}</td>
    <td><b>${esc(o.clients?.full_name || '—')}</b><div class="small faint nowrap">${fmtPhone(o.clients?.phone)}</div></td>
    <td class="nowrap">${esc(routeName(o.route_id))}<div class="small faint">${o.kind === 'parcel' ? '📦 Pochta' : o.passengers + ' kishi'}${Number(o.distance_km) ? ' · ' + o.distance_km + ' km' : ''}</div>${orderExtras(o)}</td>
    <td>${o.drivers ? `${esc(o.drivers.full_name)}<div><span class="plate">${esc(o.drivers.car_number)}</span></div>` : '<span class="faint">—</span>'}</td>
    <td class="nowrap"><b>${som(o.price)}</b>${o.discount ? `<div class="tiny faint">🎁 ${esc(o.promo_code || '')} −${num(o.discount)}</div>` : ''}${o.wait_fee ? `<div class="tiny faint">⏱ kutish +${num(o.wait_fee)}</div>` : ''}</td>
    <td>${badge(ORDER_STATUS, o.status)}${o.status === 'scheduled' && o.scheduled_at ? `<div class="tiny" style="margin-top:3px">🕐 ${fmtDT(o.scheduled_at)}</div>` : ''}${o.sos_at ? `<div class="tiny" style="margin-top:3px;color:var(--red);font-weight:700">🆘 SOS ${o.sos_resolved_at ? '(hal qilingan)' : ''}</div>` : ''}${o.rating ? `<div class="tiny" style="margin-top:3px">${'⭐'.repeat(o.rating)}</div>` : ''}${o.rating_reasons?.length ? `<div class="tiny faint" style="max-width:180px">${o.rating_reasons.map(esc).join(', ')}</div>` : ''}${o.rating_comment ? `<div class="tiny" style="max-width:180px">«${esc(o.rating_comment)}»</div>` : ''}</td>
    <td><div class="td-actions">
      <a class="btn sm icon-only" title="Xaritada ko'rish" target="_blank" rel="noopener" href="https://yandex.uz/maps/?pt=${o.pickup_lng},${o.pickup_lat}&z=16&l=map">${icon('pin')}</a>
      ${['scheduled', 'searching', 'queued', 'accepted', 'arrived', 'ontrip'].includes(o.status) ? `<button class="btn sm danger" data-cancel="${o.id}">Bekor</button>` : ''}
    </div></td></tr>`).join('')}</tbody></table></div>`;
}
function orderExtras(o) {
  const t = [];
  if (o.passenger_name) t.push(`👤 Yo'lovchi: ${esc(o.passenger_name)} ${fmtPhone(o.passenger_phone)}`);
  if (o.kind === 'parcel') t.push(`📦 Qabul qiluvchi: ${esc(o.recipient_name)} ${fmtPhone(o.recipient_phone)}`);
  return t.map((x) => `<div class="tiny" style="white-space:normal;max-width:220px">${x}</div>`).join('');
}
function bindOrderActions(after) {
  $$('[data-cancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox(`Buyurtma #${b.dataset.cancel} bekor qilinsinmi? Mijozga xabar yuboriladi.`, { ok: 'Bekor qilish', danger: true }))) return;
    try { await api(`orders/${b.dataset.cancel}/cancel`, 'POST'); toast('Buyurtma bekor qilindi'); after(); refreshCount(); } catch (e) { toast(e.message, 'err'); }
  }));
}
VIEWS.orders = async function () {
  let filter = 'active';
  const F = { active: 'Faol', scheduled: 'Oldindan', '': 'Barchasi', done: 'Yakunlangan', cancelled: 'Bekor qilingan', expired: 'Topilmagan', low: 'Past baholar', sos: 'SOS' };
  const draw = async () => {
    const list = await api('orders?status=' + filter);
    if (S.section !== 'orders') return;
    page().innerHTML = head('Buyurtmalar', 'Mini App va bot orqali kelgan buyurtmalar (oxirgi 300 ta)') +
      `<div class="toolbar"><div class="seg">${Object.entries(F).map(([k, v]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${v}</button>`).join('')}</div>
       <span class="small faint">${list.length} ta</span></div>
      <div class="card">${ordersTable(list)}</div>`;
    $$('[data-f]').forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
    bindOrderActions(draw);
  };
  await draw();
  every(15000, draw);
};

// ---------- Promokodlar ----------
VIEWS.promos = async function () {
  const [list, ref] = await Promise.all([api('promos'), api('referral')]);
  const rs = ref.settings, rt = ref.totals;
  const st = (p) => (!p.active ? ['O\'chirilgan', 'plain'] : p.expires_at && new Date(p.expires_at) < new Date() ? ['Muddati tugagan', 'red'] : p.max_uses != null && p.uses >= p.max_uses ? ['Limit tugagan', 'red'] : ['Faol', 'green']);
  page().innerHTML = head('Promokodlar', 'Mijoz buyurtma berishda promokod kiritsa, narxdan chegirma qilinadi. Chegirma haydovchi oladigan narxdan ayiriladi.',
    `<button class="btn primary" id="addPromo">${icon('plus')} Yangi promokod</button>`) + `
  <div class="card" style="margin-bottom:16px;padding:18px"><div class="card-head"><h3>🎁 Do'stni taklif qilish</h3><span class="badge ${rs.enabled ? 'green' : 'plain'}">${rs.enabled ? 'Faol' : 'O\'chirilgan'}</span></div>
    <p class="small faint" style="margin:0 0 12px">Har bir mijozning shaxsiy havolasi bor (Mini App → Profil yoki botdagi «🎁 Do'st taklif qilish»). Do'st shu havola orqali kirsa, unga darhol chegirma promokodi beriladi. Do'st birinchi safarini yakunlagach, taklif qilgan mijozga bonus promokod Telegram orqali yuboriladi.</p>
    <div class="form-grid">
      <div class="field"><label>Do'stga chegirma (so'm)</label><input class="input" type="number" min="0" step="500" id="rFriend" value="${rs.friend_amount}"></div>
      <div class="field"><label>Taklif qilganga bonus (so'm)</label><input class="input" type="number" min="0" step="500" id="rInv" value="${rs.inviter_amount}"></div>
      <div class="field"><label>Promokod amal qilish muddati (kun)</label><input class="input" type="number" min="1" id="rDays" value="${rs.days}"></div>
      <div class="field"><label>Holat</label><select class="input" id="rOn"><option value="1" ${rs.enabled ? 'selected' : ''}>Yoqilgan</option><option value="0" ${rs.enabled ? '' : 'selected'}>O'chirilgan</option></select></div>
    </div>
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-top:12px">
      <button class="btn primary" id="rSave">Saqlash</button>
      <span class="small">👥 Taklif bilan kelganlar: <b>${rt.invited}</b> · 🚕 Safar qilganlar: <b>${rt.rewarded}</b> · 🎟 Berilgan kodlar: <b>${rt.codes}</b> · ishlatilgan: <b>${rt.used}</b> (−${som(rt.spent)})</span>
    </div>
    ${ref.top.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Eng faol taklif qiluvchilar</th><th>Telefon</th><th>Taklif qilgan</th><th>Safar qilgan</th></tr></thead><tbody>
      ${ref.top.map((c) => `<tr><td>${esc(c.full_name || '—')}</td><td class="nowrap">${c.phone ? fmtPhone(c.phone) : '—'}</td><td>${c.invited}</td><td><b>${c.rewarded}</b></td></tr>`).join('')}</tbody></table></div>` : ''}
  </div>
  <div class="card"><div class="table-wrap">${list.length ? `<table><thead><tr><th>Kod</th><th>Chegirma</th><th>Foydalanildi</th><th>Bitta mijozga</th><th>Muddat</th><th>Holat</th><th></th></tr></thead><tbody>
  ${list.map((p) => { const [t, c] = st(p); return `<tr>
    <td><b class="mono">${esc(p.code)}</b>${p.note ? `<div class="small faint">${esc(p.note)}</div>` : ''}</td>
    <td class="nowrap"><b>${p.percent ? p.percent + '%' : som(p.amount)}</b></td>
    <td class="nowrap">${p.uses}${p.max_uses != null ? ' / ' + p.max_uses : ''} <div class="small faint">jami −${som(p.total)}</div></td>
    <td>${p.per_client} marta</td>
    <td class="nowrap small">${p.expires_at ? fmtDT(p.expires_at) : 'Cheksiz'}</td>
    <td><span class="badge ${c}">${t}</span></td>
    <td><div class="td-actions"><button class="btn sm" data-toggle="${esc(p.code)}">${p.active ? 'O\'chirish' : 'Yoqish'}</button><button class="btn sm danger icon-only" data-del="${esc(p.code)}" title="O'chirib tashlash">${icon('trash')}</button></div></td>
  </tr>`; }).join('')}</tbody></table>` : `<div class="empty"><div class="big">🎁</div>Hali promokodlar yo'q. Masalan, yangi mijozlar uchun «YANGI» — 5 000 so'm chegirma yarating.</div>`}</div></div>`;
  $('#rSave').onclick = async () => {
    try {
      await api('referral', 'PUT', { enabled: $('#rOn').value === '1', friend_amount: Number($('#rFriend').value), inviter_amount: Number($('#rInv').value), days: Number($('#rDays').value) });
      toast('Saqlandi'); VIEWS.promos();
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#addPromo').onclick = () => {
    const m = modal({
      title: 'Yangi promokod',
      body: `<div class="form-grid">
        <div class="field"><label>Kod</label><input class="input mono" id="pCode" placeholder="YANGI" maxlength="20" style="text-transform:uppercase"></div>
        <div class="field"><label>Turi</label><select class="input" id="pType"><option value="amount">So'mda</option><option value="percent">Foizda</option></select></div>
        <div class="field"><label>Chegirma</label><input class="input" type="number" min="0" id="pVal" value="5000"></div>
        <div class="field"><label>Jami necha marta (bo'sh — cheksiz)</label><input class="input" type="number" min="1" id="pMax"></div>
        <div class="field"><label>Bitta mijoz necha marta</label><input class="input" type="number" min="1" id="pPer" value="1"></div>
        <div class="field"><label>Amal qilish muddati (ixtiyoriy)</label><input class="input" type="datetime-local" id="pExp"></div>
        <div class="field" style="grid-column:1/-1"><label>Izoh</label><input class="input" id="pNote" maxlength="120" placeholder="Masalan: yangi mijozlar uchun"></div>
      </div>`,
      foot: '<button class="btn" data-close>Bekor</button><button class="btn primary" data-ok>Yaratish</button>', width: 560
    });
    $('#pType', m).onchange = () => { $('#pVal', m).value = $('#pType', m).value === 'percent' ? 10 : 5000; };
    $('[data-ok]', m).onclick = async () => {
      const pct = $('#pType', m).value === 'percent', v = Number($('#pVal', m).value);
      try {
        await api('promos', 'POST', {
          code: $('#pCode', m).value, amount: pct ? 0 : v, percent: pct ? v : 0,
          max_uses: $('#pMax', m).value, per_client: Number($('#pPer', m).value) || 1,
          expires_at: $('#pExp', m).value ? new Date($('#pExp', m).value).toISOString() : null, note: $('#pNote', m).value
        });
        m.close(); toast('Promokod yaratildi'); VIEWS.promos();
      } catch (e) { toast(e.message, 'err'); }
    };
  };
  $$('[data-toggle]').forEach((b) => (b.onclick = async () => {
    const p = list.find((x) => x.code === b.dataset.toggle);
    try { await api('promos/' + encodeURIComponent(p.code), 'PATCH', { active: !p.active }); VIEWS.promos(); } catch (e) { toast(e.message, 'err'); }
  }));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox(`«${b.dataset.del}» promokodi o'chirilsinmi? Avvalgi buyurtmalardagi chegirmalar saqlanib qoladi.`, { ok: 'O\'chirish', danger: true }))) return;
    try { await api('promos/' + encodeURIComponent(b.dataset.del), 'DELETE'); toast('O\'chirildi'); VIEWS.promos(); } catch (e) { toast(e.message, 'err'); }
  }));
};

// ---------- Mijozlar ----------
VIEWS.clients = async function () {
  let list = await api('clients');
  let q = '';
  const draw = () => {
    const rows = list.filter((c) => !q || [c.full_name, c.phone, c.username].join(' ').toLowerCase().includes(q));
    page().innerHTML = head('Mijozlar', `Telegram ilova foydalanuvchilari: ${list.length} ta`) + `
    <div class="toolbar"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Ism yoki telefon…" value="${esc(q)}"></div></div>
    <div class="card"><div class="table-wrap">${rows.length ? `<table><thead><tr><th>Mijoz</th><th>Telefon</th><th>Uy</th><th>Safarlar</th><th>Ro'yxatdan o'tgan</th><th>Oxirgi faollik</th><th></th></tr></thead><tbody>
    ${rows.map((c) => `<tr>
      <td><div class="person"><div class="avatar">${esc(initials(c.full_name || c.username))}</div><div><b>${esc(c.full_name || 'Ro\'yxatdan o\'tmagan')}</b><span>${c.username ? '@' + esc(c.username) : 'ID ' + c.id}</span></div></div></td>
      <td class="nowrap">${c.phone ? `<a href="tel:+998${esc(c.phone)}">${fmtPhone(c.phone)}</a>` : '—'}</td>
      <td class="small">${c.home_lat != null ? `<a target="_blank" rel="noopener" href="https://yandex.uz/maps/?pt=${c.home_lng},${c.home_lat}&z=17&l=map">🏠 Xaritada</a>${c.home_note ? `<div class="faint">${esc(c.home_note)}</div>` : ''}` : '<span class="faint">—</span>'}</td>
      <td><b>${c.orders.done}</b> <span class="faint small">/ ${c.orders.total} buyurtma</span></td>
      <td class="small nowrap">${fmtDate(c.created_at)}</td>
      <td class="small nowrap">${ago(c.last_seen)}</td>
      <td><div class="td-actions">${c.blocked ? '<span class="badge red">Bloklangan</span>' : ''}<button class="btn sm ${c.blocked ? '' : 'danger'}" data-block="${c.id}">${c.blocked ? 'Blokdan chiqarish' : 'Bloklash'}</button><button class="btn sm danger icon-only" data-cdel="${c.id}" title="Mijozni o'chirish">${icon('trash')}</button></div></td>
    </tr>`).join('')}</tbody></table>` : `<div class="empty"><div class="big">👥</div>${list.length ? 'Hech narsa topilmadi' : 'Hali mijozlar yo\'q. Botni ulang va havolani qishloq aholisiga tarqating.'}</div>`}</div></div>`;
    const qi = $('#q');
    qi.oninput = () => { q = qi.value.toLowerCase().trim(); const pos = qi.selectionStart; draw(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
    $$('[data-block]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => String(x.id) === b.dataset.block);
      try { await api('clients/' + c.id, 'PATCH', { blocked: !c.blocked }); c.blocked = !c.blocked; toast(c.blocked ? 'Bloklandi' : 'Blokdan chiqarildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-cdel]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => String(x.id) === b.dataset.cdel);
      const name = c.full_name || (c.username ? '@' + c.username : 'ID ' + c.id);
      const ok = await confirmBox(`<b>${esc(name)}</b>${c.phone ? ' (' + fmtPhone(c.phone) + ')' : ''} butunlay o'chirilsinmi?<br><br>Faqat shu mijozning ma'lumotlari o'chadi: ism, telefon, uy manzili, saqlangan joylari, ${c.orders.total} ta buyurtmasi tarixi va shaxsiy promokodlari. Buni qaytarib bo'lmaydi.<br><br>Mijoz botga qayta kirsa, yangidan ro'yxatdan o'tadi.`, { ok: 'O\'chirish', danger: true });
      if (!ok) return;
      try { await api('clients/' + c.id, 'DELETE'); list = list.filter((x) => x.id !== c.id); toast(`${name} o'chirildi`); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
  };
  draw();
};

// ---------- Admin boti (telefondan boshqarish uchun Telegram Mini App) ----------
VIEWS.adminbot = async function () {
  const d = await api('adminbot');
  page().innerHTML = head('Admin boti', 'Boshqaruv panelini telefonda, Telegram ichida ochish: statistika, buyurtmalar, bekat qo\'shish, haydovchi va mijozlar. Yangi buyurtma va SOS haqida xabar ham shu botga keladi.') + `
  <div class="grid-2 even">
    <div class="card"><div class="card-head"><h3>Bot</h3>${d.connected ? `<span class="badge green">Ulangan</span>` : '<span class="badge plain">Ulanmagan</span>'}</div>
      ${d.connected ? `<p>Bot: <a href="https://t.me/${esc(d.username)}" target="_blank" rel="noopener"><b>@${esc(d.username)}</b></a></p>` : '<p class="small faint">@BotFather orqali alohida bot yarating (mijozlar botidan boshqa) va tokenini kiriting.</p>'}
      <div class="field"><label>${d.connected ? 'Tokenni almashtirish' : 'Bot tokeni'}</label><input class="input mono" id="abTok" placeholder="123456789:AA..." autocomplete="off"></div>
      <button class="btn primary" id="abSave">${d.connected ? 'Yangilash' : 'Ulash'}</button>
      <p class="small faint" style="margin-top:10px">Token faqat bazada saqlanadi. Adminlar ro'yxati token almashganda ham saqlanib qoladi.</p>
    </div>
    <div class="card"><div class="card-head"><h3>Administratorlar</h3><span class="small faint">${d.admins.length} ta</span></div>
      ${d.admins.length ? d.admins.map((a) => `<div class="pt-row"><div class="grow"><b>${esc(a.name)}</b><div class="small faint">ID ${esc(a.id)} · ${fmtDate(a.added_at)}</div></div><button class="btn sm danger" data-rm="${esc(a.id)}">Olib tashlash</button></div>`).join('') : '<p class="small faint">Hali hech kim yo\'q.</p>'}
      <button class="btn dark" id="abInv" style="margin-top:12px" ${d.connected ? '' : 'disabled'}>➕ Taklif havolasi yaratish</button>
      <div id="abLink" class="small" style="margin-top:10px;word-break:break-all"></div>
      <p class="small faint">Havola bir martalik va 24 soat amal qiladi. Uni Telegram'da ochgan akkaunt admin bo'ladi — faqat ishonchli odamga yuboring.</p>
    </div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h3>🔔 Xabarnomalar</h3></div>
    ${[['orders', 'Har bir yangi buyurtma'], ['sos', 'SOS signallari'], ['expired', 'Haydovchi topilmagan buyurtmalar']].map(([k, t]) => `<label class="row" style="gap:10px;padding:6px 0;cursor:pointer"><input type="checkbox" data-nt="${k}" ${d.notify[k] ? 'checked' : ''}> ${t}</label>`).join('')}
  </div>`;
  $('#abSave').onclick = async () => {
    const token = $('#abTok').value.trim();
    if (!token) return toast('Tokenni kiriting', 'err');
    try { const r = await api('adminbot', 'PUT', { token }); toast('@' + r.username + ' ulandi'); VIEWS.adminbot(); } catch (e) { toast(e.message, 'err'); }
  };
  $('#abInv').onclick = async () => {
    try {
      const r = await api('adminbot/invite', 'POST');
      $('#abLink').innerHTML = `<b>Havola:</b> <a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.link)}</a> <button class="btn sm" id="abCopy">Nusxa</button>`;
      $('#abCopy').onclick = () => navigator.clipboard.writeText(r.link).then(() => toast('Nusxalandi'));
    } catch (e) { toast(e.message, 'err'); }
  };
  $$('[data-rm]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox('Bu administrator Telegram paneliga kira olmaydi. Davom etilsinmi?', { ok: 'Olib tashlash', danger: true }))) return;
    try { await api('adminbot/admins/' + b.dataset.rm, 'DELETE'); toast('Olib tashlandi'); VIEWS.adminbot(); } catch (e) { toast(e.message, 'err'); }
  }));
  $$('[data-nt]').forEach((c) => (c.onchange = async () => {
    const body = {}; $$('[data-nt]').forEach((x) => (body[x.dataset.nt] = x.checked));
    try { await api('adminbot/notify', 'PUT', body); toast('Saqlandi'); } catch (e) { toast(e.message, 'err'); }
  }));
};

// ---------- Mijoz boti ----------
VIEWS.bot = async function () {
  const b = await api('bot');
  const wh = b.webhook || {};
  page().innerHTML = head('Mijoz boti', 'Qishloq aholisi taksini shu Telegram bot ichidagi ilova (Mini App) orqali chaqiradi') + `
  <div class="grid-2 even">
    <div class="card">
      ${b.connected ? `
        <div class="bot-hero"><div class="bot-ava">${icon('bot')}</div><div class="grow">
          <h3 style="font-size:19px">${esc(b.name || 'Bot')}</h3>
          <a class="muted" href="https://t.me/${esc(b.username)}" target="_blank" rel="noopener">@${esc(b.username)}</a></div>
          <span class="badge green">Ulangan</span></div>
        <dl class="kv" style="margin:20px 0">
          <dt>Token</dt><dd><code>${esc(b.token_hint)}</code></dd>
          <dt>Ulangan vaqt</dt><dd>${fmtDT(b.connected_at)}</dd>
          <dt>Webhook</dt><dd>${wh.url ? esc(wh.url) : '<span class="badge red">o\'rnatilmagan</span>'}</dd>
          <dt>Mini App</dt><dd>${b.app_url ? `<a href="${esc(b.app_url)}" target="_blank" rel="noopener">${esc(b.app_url)}</a>` : '<span class="badge yellow">sozlanmagan — «Qayta sozlash»ni bosing</span>'}</dd>
          <dt>Navbatdagi xabarlar</dt><dd>${wh.pending_update_count ?? '—'}</dd>
          ${wh.last_error_message ? `<dt>Oxirgi xato</dt><dd style="color:var(--red)">${esc(wh.last_error_message)} <span class="faint small">(${fmtDT(wh.last_error_date * 1000)})</span></dd>` : ''}
          ${wh.error ? `<dt>Holat</dt><dd style="color:var(--red)">${esc(wh.error)}</dd>` : ''}
        </dl>
        <div class="row wrap"><a class="btn primary" href="https://t.me/${esc(b.username)}" target="_blank" rel="noopener">${icon('send')} Botni ochish</a>
          <button class="btn" id="resetup">${icon('refresh')} Qayta sozlash</button>
          <button class="btn" id="reconnect">${icon('key')} Tokenni almashtirish</button>
          <button class="btn danger" id="disconnect">Uzish</button></div>`
      : `<div class="bot-hero"><div class="bot-ava">${icon('bot')}</div><div><h3 style="font-size:19px">Bot ulanmagan</h3><span class="muted small">Tokenni kiriting — webhook avtomatik o'rnatiladi</span></div></div>`}
      <div id="tokenBox" class="${b.connected ? 'hidden' : ''}" style="margin-top:20px">
        <ol class="steps">
          <li>Telegram'da <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> ni oching</li>
          <li><code>/newbot</code> buyrug'ini yuboring, nom va username bering (masalan <code>mtaxi_mudin_bot</code>)</li>
          <li>BotFather bergan tokenni quyiga qo'ying</li>
        </ol>
        <div class="field" style="margin-top:14px"><label>Bot tokeni</label>
          <div class="input-group"><input class="input" id="token" placeholder="1234567890:AAH…" autocomplete="off"><button class="btn primary" id="connect">Ulash</button></div></div>
      </div>
    </div>
    <div class="stack" style="gap:14px">
      <div class="card"><div class="card-head"><h3>Aloqa ma'lumotlari</h3></div>
        <p class="small muted" style="margin:-6px 0 14px">Mijoz botda «☎️ Aloqa» tugmasini bosganda va ilova profilida ko'rsatiladi</p>
        <div class="form-grid">
          <div class="field"><label>Dispetcher telefoni</label><input class="input" id="sphone" value="${b.general?.support_phone ? fmtPhone(b.general.support_phone) : ''}" placeholder="+998 90 123 45 67"></div>
          <div class="field"><label>Telegram username</label><input class="input" id="suser" value="${esc(b.general?.support_username || '')}" placeholder="mtaxi_admin"></div>
        </div>
        <button class="btn dark" id="saveGeneral" style="margin-top:14px">Saqlash</button>
      </div>
      <div class="card"><div class="card-head"><h3>Barcha mijozlarga xabar</h3></div>
        <textarea class="input" id="bcast" placeholder="Masalan: Hurmatli mijozlar! Bayram kunlari m-taxi 24 soat ishlaydi."></textarea>
        <button class="btn primary" id="sendB" style="margin-top:12px" ${b.connected ? '' : 'disabled'}>${icon('send')} Yuborish</button>
      </div>
    </div>
  </div>`;
  const connect = async () => {
    const token = $('#token').value.trim();
    if (!token) return toast('Tokenni kiriting', 'err');
    $('#connect').disabled = true;
    try { const r = await api('bot', 'PUT', { token }); toast(`@${r.username} ulandi`); VIEWS.bot(); } catch (e) { toast(e.message, 'err'); $('#connect').disabled = false; }
  };
  $('#connect').onclick = connect;
  $('#token').onkeydown = (e) => e.key === 'Enter' && connect();
  if ($('#reconnect')) $('#reconnect').onclick = () => $('#tokenBox').classList.toggle('hidden');
  if ($('#resetup')) $('#resetup').onclick = async () => {
    try { await api('bot/setup', 'POST'); toast('Webhook va Mini App tugmasi qayta sozlandi'); VIEWS.bot(); } catch (e) { toast(e.message, 'err'); }
  };
  if ($('#disconnect')) $('#disconnect').onclick = async () => {
    if (!(await confirmBox('Bot uzilsinmi? Mijozlar buyurtma bera olmay qoladi.', { ok: 'Uzish', danger: true }))) return;
    await api('bot', 'DELETE'); toast('Bot uzildi'); VIEWS.bot();
  };
  $('#saveGeneral').onclick = async () => {
    try { await api('bot/general', 'PUT', { support_phone: $('#sphone').value, support_username: $('#suser').value }); toast('Saqlandi'); } catch (e) { toast(e.message, 'err'); }
  };
  $('#sendB').onclick = async () => {
    const text = $('#bcast').value.trim();
    if (!text) return toast('Xabar matnini yozing', 'err');
    if (!(await confirmBox('Xabar botdagi barcha mijozlarga yuborilsinmi?', { ok: 'Yuborish' }))) return;
    $('#sendB').disabled = true;
    try { const r = await api('bot/broadcast', 'POST', { text }); toast(`Yuborildi: ${r.sent} ta${r.failed ? `, yetkazilmadi: ${r.failed}` : ''}`); $('#bcast').value = ''; } catch (e) { toast(e.message, 'err'); }
    $('#sendB').disabled = false;
  };
};

// ---------- Masofa narxlari ----------
function roadKm(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.25;
}
const priceFor = (r, km) => Math.max(r.min_price, Math.round((r.base_price + r.per_km * km) / 1000) * 1000);

VIEWS.prices = async function () {
  const [data, allPoints] = await Promise.all([api('routes'), api('points').catch(() => [])]);
  const stops = (Array.isArray(allPoints) ? allPoints : allPoints.points || []).filter((p) => p.kind === 'bekat');
  const routes = data.routes.map((r) => ({ ...r })), places = data.places.map((p) => ({ ...p })), dispatch = { ...data.dispatch }, waiting = { free_min: 3, per_min: 500, ...(data.waiting || {}) };
  const placeName = (id) => places.find((p) => p.id === id)?.name || id;
  const centerKm = (r) => { const a = places.find((p) => p.id === r.from_place), b = places.find((p) => p.id === r.to_place); return a && b ? roadKm(a, b) : 0; };

  page().innerHTML = head('Masofa narxlari', 'Narx = boshlang\'ich narx + (1 km narxi × masofa). Natija eng kam narxdan kam bo\'lmaydi va 1 000 so\'mgacha yaxlitlanadi.',
    `<button class="btn primary" id="save">${icon('check')} Saqlash</button>`) + `
  <div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Yo'nalishlar</h3><span class="small faint">so'mda</span></div>
    <div class="table-wrap"><table class="price-table"><thead><tr><th>Yo'nalish</th><th>Faol</th><th>Boshlang'ich</th><th>1 km uchun</th><th>Eng kam narx</th><th>Markazdan markazgacha</th></tr></thead><tbody>
    ${routes.map((r, i) => `<tr>
      <td><b>${esc(r.name)}</b><div class="small faint">${r.from_place === r.to_place ? 'Qishloq ichida: mijozdan manzilgacha' : 'Mijozdan tanlangan manzilgacha (tanlanmasa — ' + esc(placeName(r.to_place)) + ' markazigacha)'}</div></td>
      <td><button class="switch ${r.active ? 'on' : ''}" data-i="${i}" data-k="active"></button></td>
      ${['base_price', 'per_km', 'min_price'].map((k) => `<td><input class="input sm mono" type="number" min="0" step="500" data-i="${i}" data-k="${k}" value="${r[k]}"></td>`).join('')}
      <td class="nowrap" data-preview="${i}"></td></tr>`).join('')}
    </tbody></table></div>
  </div>
  <div class="card" style="margin-bottom:14px"><div class="card-head"><h3>🚏 Qaytish bekatlari (navbat)</h3><span class="small faint">Mashinalar bekatda navbat bilan yo'lovchi oladi</span></div>
    <p class="small muted" style="margin:0 0 12px">Bekat tanlangan yo'nalishda mijoz joy band qiladi va bekatga kelib navbatdagi birinchi mashinaga o'tiradi. Haydovchi bekat yonida «Navbatga turish»ni bosadi, mashina to'lgach yoki o'zi xohlasa jo'naydi.</p>
    <div class="table-wrap"><table><thead><tr><th>Yo'nalish</th><th>Navbat bekati</th></tr></thead><tbody>
    ${routes.filter((r) => r.from_place !== r.to_place).map((r) => `<tr><td><b>${esc(r.name)}</b></td>
      <td><select class="input sm" data-q="${esc(r.id)}"><option value="">— Navbatsiz (oddiy chaqiruv) —</option>${stops.map((p) => `<option value="${p.id}" ${Number(r.queue_point_id) === Number(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></td></tr>`).join('')}
    </tbody></table></div>
    ${stops.length ? '' : '<div class="small faint" style="margin-top:8px">Avval «Bekatlar» bo\'limida xaritada «Bekat» turidagi joy qo\'shing.</div>'}
  </div>
  <div class="grid-2 even">
    <div class="card"><div class="card-head"><h3>Narx kalkulyatori</h3></div>
      <div class="form-grid">
        <div class="field"><label>Yo'nalish</label><select class="input" id="cr">${routes.map((r, i) => `<option value="${i}">${esc(r.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Masofa: <b id="ckmv"></b> km</label><input type="range" id="ckm" min="0" max="60" step="0.5" value="5" style="margin-top:12px"></div>
      </div>
      <div class="calc" style="margin-top:14px"><div class="small muted">Mijoz to'laydigan narx</div><div class="big" id="cout"></div></div>
    </div>
    <div class="card"><div class="card-head"><h3>Buyurtma tarqatish</h3></div>
      <div class="form-grid">
        <div class="field"><label>Signal radiusi (km)</label><input class="input" type="number" min="0.5" max="100" step="0.5" data-d="radius_km" value="${dispatch.radius_km ?? 8}"><span class="hint">Mijozdan shu radiusdagi barcha bo'sh haydovchilarga signal boradi</span></div>
        <div class="field"><label>Radiusda hech kim bo'lmasa</label><input class="input" type="number" min="1" max="50" data-d="nearest_count" value="${dispatch.nearest_count}"><span class="hint">Shuncha eng yaqin haydovchiga yuboriladi</span></div>
        <div class="field"><label>Hammaga ochilish (soniya)</label><input class="input" type="number" min="0" data-d="open_after_seconds" value="${dispatch.open_after_seconds}"><span class="hint">Yaqinlar qabul qilmasa, buyurtma barcha haydovchilarga ko'rinadi</span></div>
        <div class="field"><label>Buyurtma muddati (daqiqa)</label><input class="input" type="number" min="3" data-d="expire_minutes" value="${dispatch.expire_minutes}"><span class="hint">Shu vaqtda haydovchi topilmasa, mijozga xabar beriladi</span></div>
        <div class="field"><label>Joylashuv yangiligi (daqiqa)</label><input class="input" type="number" min="1" data-d="location_fresh_minutes" value="${dispatch.location_fresh_minutes}"><span class="hint">Joylashuvi eskirgan haydovchiga taklif yuborilmaydi</span></div>
      </div>
    </div>
  </div>
  <div class="card" style="margin-top:14px"><div class="card-head"><h3>⏱ Kutish to'lovi</h3><span class="small faint">Haydovchi yetib kelgandan keyin</span></div>
    <div class="form-grid">
      <div class="field"><label>Bepul kutish (daqiqa)</label><input class="input" type="number" min="0" max="60" data-w="free_min" value="${waiting.free_min}"><span class="hint">Shu vaqt ichida mijoz chiqsa, qo'shimcha to'lov yo'q</span></div>
      <div class="field"><label>Keyingi har daqiqa (so'm)</label><input class="input" type="number" min="0" step="100" data-w="per_min" value="${waiting.per_min}"><span class="hint">0 — kutish to'lovi o'chirilgan. Safar boshlanganda narxga avtomatik qo'shiladi</span></div>
    </div></div>
  <div class="card" style="margin-top:14px"><div class="card-head"><h3>Manzil nuqtalari (markazlar)</h3><span class="small faint">Shaharlararo masofa shu nuqtagacha hisoblanadi</span></div>
    <div class="table-wrap"><table><thead><tr><th>Nuqta</th><th>Kenglik (lat)</th><th>Uzunlik (lng)</th><th></th></tr></thead><tbody>
    ${places.map((p, i) => `<tr><td><b>${esc(p.name)}</b></td>
      <td><input class="input sm mono" type="number" step="0.00001" data-p="${i}" data-k="lat" value="${p.lat}"></td>
      <td><input class="input sm mono" type="number" step="0.00001" data-p="${i}" data-k="lng" value="${p.lng}"></td>
      <td><a class="btn sm" target="_blank" rel="noopener" href="https://yandex.uz/maps/?pt=${p.lng},${p.lat}&z=14&l=map">${icon('pin')} Xaritada</a></td></tr>`).join('')}
    </tbody></table></div></div>`;

  const preview = () => {
    routes.forEach((r, i) => {
      const km = centerKm(r);
      $(`[data-preview="${i}"]`).innerHTML = r.from_place === r.to_place
        ? `<span class="small faint">3 km →</span> <b>${som(priceFor(r, 3))}</b>`
        : `<span class="small faint">${km.toFixed(1)} km →</span> <b>${som(priceFor(r, km))}</b>`;
    });
    const r = routes[$('#cr').value], km = Number($('#ckm').value);
    $('#ckmv').textContent = km;
    $('#cout').textContent = som(priceFor(r, km));
  };
  $$('input[data-i]').forEach((inp) => (inp.oninput = () => { routes[inp.dataset.i][inp.dataset.k] = Number(inp.value) || 0; preview(); }));
  $$('.switch[data-i]').forEach((sw) => (sw.onclick = () => { const r = routes[sw.dataset.i]; r.active = !r.active; sw.classList.toggle('on', r.active); }));
  $$('input[data-p]').forEach((inp) => (inp.oninput = () => { places[inp.dataset.p][inp.dataset.k] = Number(inp.value); preview(); }));
  $$('input[data-d]').forEach((inp) => (inp.oninput = () => { dispatch[inp.dataset.d] = Number(inp.value); }));
  $$('input[data-w]').forEach((inp) => (inp.oninput = () => { waiting[inp.dataset.w] = Number(inp.value); }));
  $$('select[data-q]').forEach((sel) => (sel.onchange = () => { const r = routes.find((x) => x.id === sel.dataset.q); r.queue_point_id = sel.value ? Number(sel.value) : null; }));
  $('#cr').onchange = preview; $('#ckm').oninput = preview;
  $('#cr').value = String(Math.max(0, routes.findIndex((r) => r.from_place !== r.to_place)));
  $('#ckm').value = Math.round(centerKm(routes[$('#cr').value]) * 2) / 2 || 5;
  preview();
  $('#save').onclick = async () => {
    try {
      const r = await api('routes', 'PUT', { routes, places, dispatch, waiting });
      S.routes = r.routes; S.places = r.places;
      toast('Narxlar saqlandi');
    } catch (e) { toast(e.message, 'err'); }
  };
};

// ---------- Abonent taksi ----------
VIEWS.subscription = async function () {
  const d = await api('subscription');
  const plans = d.settings.plans.map((p) => ({ ...p }));
  const monthSum = d.payments.filter((p) => p.created_at >= d.monthStart).reduce((s, p) => s + p.amount, 0);
  const activeN = d.drivers.filter((x) => daysLeft(x.subscription_until) > 0).length;

  page().innerHTML = head('Abonent taksi', 'Haydovchilar liniyaga chiqishi uchun to\'laydigan abonent to\'lovi. Muddati tugagan haydovchi buyurtma ola olmaydi.') + `
  <div class="tiles">
    <div class="tile accent"><div class="lbl">${icon('wallet')} 30 kunlik tushum</div><div class="val">${num(monthSum)}</div><div class="sub">so'm</div></div>
    <div class="tile"><div class="lbl">${icon('check')} Faol abonentlar</div><div class="val">${activeN}</div><div class="sub">jami ${d.drivers.length} haydovchidan</div></div>
    <div class="tile"><div class="lbl">${icon('clock')} Muddati tugagan</div><div class="val" style="color:${d.drivers.length - activeN ? 'var(--red)' : 'inherit'}">${d.drivers.length - activeN}</div><div class="sub">to'lov kutilmoqda</div></div>
    <div class="tile"><div class="lbl">${icon('star')} Sinov muddati</div><div class="val">${d.settings.trial_days}</div><div class="sub">kun — yangi haydovchiga bepul</div></div>
  </div>
  <div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Abonent tariflari</h3><div class="row"><button class="btn sm" id="addPlan">${icon('plus')} Tarif</button><button class="btn sm primary" id="savePlans">Saqlash</button></div></div>
    <div class="plans" id="plans"></div>
    <div class="field" style="margin-top:14px;max-width:260px"><label>Yangi haydovchi uchun sinov (kun)</label><input class="input" type="number" min="0" max="60" id="trial" value="${d.settings.trial_days}"></div>
  </div>
  <div class="grid-2">
    <div class="card"><div class="card-head"><h3>Haydovchilar abonenti</h3></div>
      <div class="table-wrap">${d.drivers.length ? `<table><thead><tr><th>Haydovchi</th><th>Amal qiladi</th><th>Holat</th><th></th></tr></thead><tbody>
      ${d.drivers.map((x) => { const left = daysLeft(x.subscription_until); return `<tr>
        <td><b>${esc(x.full_name)}</b><div><span class="plate">${esc(x.car_number)}</span></div></td>
        <td class="small nowrap">${x.subscription_until ? fmtDate(x.subscription_until) + ' gacha' : '—'}</td>
        <td>${left > 0 ? `<span class="badge ${left <= 2 ? 'yellow' : 'green'}">${left} kun qoldi</span>` : '<span class="badge red">Tugagan</span>'}</td>
        <td><div class="td-actions"><button class="btn sm primary" data-pay="${x.id}">${icon('plus')} To'lov</button></div></td></tr>`; }).join('')}
      </tbody></table>` : '<div class="empty">Haydovchilar yo\'q</div>'}</div></div>
    <div class="card"><div class="card-head"><h3>To'lovlar tarixi</h3></div>
      ${d.payments.length ? `<div class="stack" style="gap:0">${d.payments.slice(0, 30).map((p) => `
        <div class="row between" style="padding:10px 0;border-bottom:1px solid var(--line-2)">
          <div><b>${esc(p.drivers?.full_name || '—')}</b><div class="small faint">${esc(p.plan_name)} · ${fmtDT(p.created_at)}</div></div>
          <b class="nowrap">+${som(p.amount)}</b></div>`).join('')}</div>` : '<div class="empty"><div class="big">💳</div>Hali to\'lovlar yo\'q</div>'}
    </div>
  </div>`;

  const drawPlans = () => {
    $('#plans').innerHTML = plans.map((p, i) => `<div class="plan">
      <div class="row between"><b class="small faint">Tarif ${i + 1}</b><button class="btn ghost sm icon-only" data-rm="${i}" title="O'chirish">${icon('trash')}</button></div>
      <input class="input sm" data-pi="${i}" data-k="name" value="${esc(p.name)}" placeholder="Nomi">
      <div class="row"><input class="input sm mono" type="number" min="1" data-pi="${i}" data-k="days" value="${p.days}"><span class="small faint">kun</span></div>
      <div class="row"><input class="input sm mono" type="number" min="0" step="1000" data-pi="${i}" data-k="price" value="${p.price}"><span class="small faint">so'm</span></div></div>`).join('');
    $$('[data-pi]').forEach((inp) => (inp.oninput = () => { const k = inp.dataset.k; plans[inp.dataset.pi][k] = k === 'name' ? inp.value : Number(inp.value); }));
    $$('[data-rm]').forEach((b) => (b.onclick = () => { plans.splice(b.dataset.rm, 1); drawPlans(); }));
  };
  drawPlans();
  $('#addPlan').onclick = () => { plans.push({ id: 'plan' + Date.now().toString(36), name: 'Yangi tarif', days: 3, price: 25000 }); drawPlans(); };
  $('#savePlans').onclick = async () => {
    try { await api('subscription', 'PUT', { plans, trial_days: Number($('#trial').value) }); toast('Tariflar saqlandi'); VIEWS.subscription(); } catch (e) { toast(e.message, 'err'); }
  };
  $$('[data-pay]').forEach((b) => (b.onclick = () => {
    const drv = d.drivers.find((x) => x.id === b.dataset.pay);
    let pick = d.settings.plans[0]?.id;
    const m = modal({
      title: 'Abonent to\'lovini qabul qilish', width: 600,
      body: `<div class="row" style="margin-bottom:16px"><div class="avatar">${esc(initials(drv.full_name))}</div><div><b>${esc(drv.full_name)}</b><div class="small faint">Hozirgi muddat: ${drv.subscription_until ? fmtDate(drv.subscription_until) : '—'}</div></div></div>
        <div class="plans">${d.settings.plans.map((p) => `<div class="plan plan-pick ${p.id === pick ? 'on' : ''}" data-plan="${esc(p.id)}"><b>${esc(p.name)}</b><span class="price">${som(p.price)}</span><span class="small faint">${p.days} kun</span></div>`).join('')}</div>
        <div class="field" style="margin-top:14px"><label>Olingan summa (ixtiyoriy, boshqacha bo'lsa)</label><input class="input" type="number" id="amt" placeholder="Tarif narxi bo'yicha"></div>
        <p class="small muted" style="margin:10px 0 0">Muddat joriy muddat tugaganidan (yoki bugundan) boshlab uzaytiriladi.</p>`,
      foot: `<button class="btn" data-close>Bekor qilish</button><button class="btn primary" id="ok">To'lovni tasdiqlash</button>`
    });
    $$('[data-plan]', m).forEach((el) => (el.onclick = () => { pick = el.dataset.plan; $$('[data-plan]', m).forEach((x) => x.classList.toggle('on', x === el)); }));
    $('#ok', m).onclick = async () => {
      try {
        const r = await api('subscription/pay', 'POST', { driver_id: drv.id, plan_id: pick, amount: $('#amt', m).value });
        m.close(); toast('To\'lov qabul qilindi — ' + fmtDate(r.subscription_until) + ' gacha'); VIEWS.subscription();
      } catch (e) { toast(e.message, 'err'); }
    };
  }));
};

boot();

// ---------- Admin sozlamalari: login/parol, tarixni tozalash ----------
VIEWS.account = async function () {
  const [acc, drivers] = await Promise.all([api('account'), api('drivers')]);
  page().innerHTML = head('Admin sozlamalari', 'Kirish ma\'lumotlarini o\'zgartirish va tarixni tozalash') + `
  <div class="grid-2 even">
    <div class="card">
      <div class="card-head"><h3>Login va parol</h3></div>
      <p class="small muted" style="margin:-6px 0 14px">${acc.changed_at ? 'Oxirgi o\'zgartirish: ' + fmtDT(acc.changed_at) : 'Hozir Vercel sozlamalaridagi login/parol ishlatilmoqda. Shu yerda o\'zgartirsangiz, yangisi bazada saqlanadi.'}</p>
      <form class="stack" id="accForm" autocomplete="off">
        <div class="field"><label>Login</label><input class="input" name="login" value="${esc(acc.login)}" required autocomplete="username"></div>
        <div class="form-grid">
          <div class="field"><label>Yangi parol</label><input class="input" type="password" name="new_password" autocomplete="new-password" placeholder="o'zgartirmasangiz bo'sh qoldiring"></div>
          <div class="field"><label>Yangi parol (takror)</label><input class="input" type="password" name="new_password2" autocomplete="new-password"></div>
        </div>
        <div class="field"><label>Joriy parol</label><input class="input" type="password" name="current_password" required autocomplete="current-password"><span class="hint">O'zgarishni tasdiqlash uchun</span></div>
        <div><button class="btn primary">${icon('check')} Saqlash</button></div>
      </form>
    </div>
    <div class="stack" style="gap:14px">
      <div class="card danger-zone">
        <div class="card-head"><h3>Admin tarixni tozalash</h3></div>
        <p class="small muted" style="margin:-6px 0 14px">Barcha yakunlangan va bekor qilingan safarlar (haydovchilar va mijozlar tarixi, statistika, demo buyurtmalar) va abonent to'lovlari tarixi o'chiriladi. Haydovchilar reytingi va safarlar soni qaytadan boshlanadi.<br><b>O'chirilmaydi:</b> haydovchi va mijoz hisoblari, abonent muddatlari, bekatlar, narxlar, bot sozlamalari, hozir davom etayotgan buyurtmalar.</p>
        <button class="btn danger" id="clearAll">${icon('trash')} Admin tarixni tozalash</button>
      </div>
      <div class="card danger-zone">
        <div class="card-head"><h3>Haydovchilar tarixini tozalash</h3></div>
        <p class="small muted" style="margin:-6px 0 14px">Tanlangan haydovchining barcha safarlari va abonent to'lovlari tarixi o'chiriladi, reytingi va safarlar soni qaytadan boshlanadi. Haydovchining o'zi va abonent muddati saqlanadi.</p>
        ${drivers.length ? `<div class="field"><label>Haydovchi</label><select class="input" id="drvSel">
          <option value="">— haydovchini tanlang —</option>
          ${drivers.map((d) => `<option value="${esc(d.id)}">${esc(d.full_name)} · ${esc(d.car_number)} · ${d.trips} safar</option>`).join('')}
        </select></div>
        <button class="btn danger" id="clearDrv" style="margin-top:12px">${icon('trash')} Haydovchilar tarixini tozalash</button>`
        : '<div class="empty small">Hali haydovchilar yo\'q</div>'}
      </div>
    </div>
  </div>`;

  $('#accForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api('account', 'PUT', f);
      store(TOKEN, r.token);
      toast('Saqlandi. Keyingi safar yangi login/parol bilan kirasiz');
      VIEWS.account();
    } catch (err) { toast(err.message, 'err'); }
  };

  // Parol bilan tasdiqlash oynasi
  const askPassword = (title, html, okText) => new Promise((resolve) => {
    const m = modal({
      title, width: 460,
      body: `<div class="stack">${html}<div class="field"><label>Admin paroli</label><input class="input" type="password" id="cpw" autocomplete="current-password"><span class="hint">Bu amalni ortga qaytarib bo'lmaydi</span></div></div>`,
      foot: `<button class="btn" data-close>Bekor qilish</button><button class="btn danger" data-ok>${okText}</button>`
    });
    const inp = $('#cpw', m); inp.focus();
    const go = () => { if (!inp.value) return inp.focus(); m.close(); resolve(inp.value); };
    $('[data-ok]', m).onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $$('[data-close]', m).forEach((b) => b.addEventListener('click', () => resolve(null)));
  });

  $('#clearAll').onclick = async () => {
    const pw = await askPassword('Admin tarixni tozalash', '<p style="margin:0">Barcha safarlar, mijozlar va haydovchilarning safar tarixi hamda abonent to\'lovlari <b>butunlay o\'chiriladi</b>.</p>', 'Hammasini tozalash');
    if (!pw) return;
    try {
      const r = await api('history/clear', 'POST', { password: pw });
      toast(`Tarix tozalandi: ${r.orders} ta buyurtma, ${r.payments} ta to'lov o'chirildi`);
      VIEWS.account();
    } catch (err) { toast(err.message, 'err'); }
  };

  const sel = $('#drvSel');
  if (sel) $('#clearDrv').onclick = async () => {
    const d = drivers.find((x) => x.id === sel.value);
    if (!d) { toast('Avval haydovchini tanlang', 'err'); sel.focus(); return; }
    const pw = await askPassword('Haydovchi tarixini tozalash', `<p style="margin:0"><b>${esc(d.full_name)}</b> (${esc(d.car_number)}) ning barcha safarlari va abonent to'lovlari tarixi <b>butunlay o'chiriladi</b>.</p>`, 'Tozalash');
    if (!pw) return;
    try {
      const r = await api(`drivers/${d.id}/clear-history`, 'POST', { password: pw });
      toast(`${r.driver}: ${r.orders} ta safar, ${r.payments} ta to'lov o'chirildi`);
      VIEWS.account();
    } catch (err) { toast(err.message, 'err'); }
  };
};
