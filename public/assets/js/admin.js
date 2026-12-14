// m-taxi — admin sayti
const TOKEN = 'mtaxi_admin';
const api = makeApi('/api/admin/', TOKEN, () => renderLogin());
const S = { section: 'dashboard', timers: [], routes: [], places: [], map: null };

const SECTIONS = [
  ['Asosiy', [['dashboard', 'Boshqaruv paneli', 'dashboard'], ['map', 'Jonli xarita', 'map']]],
  ['Boshqaruv', [['drivers', 'Taksilar', 'car'], ['orders', 'Buyurtmalar', 'receipt'], ['clients', 'Mijozlar', 'users']]],
  ['Sozlamalar', [['bot', 'Mijoz boti', 'bot'], ['prices', 'Masofa narxlari', 'route'], ['subscription', 'Abonent taksi', 'wallet']]]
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
  page().innerHTML = head('Jonli xarita', 'Liniyadagi haydovchilar va kutilayotgan buyurtmalar (har 10 soniyada yangilanadi)',
    `<div class="legend"><span><i style="background:var(--green)"></i>Bo'sh haydovchi</span><span><i style="background:var(--blue)"></i>Buyurtmada</span><span><i style="background:var(--red)"></i>Haydovchi kutayotgan mijoz</span></div>`) +
    '<div class="card" style="padding:8px"><div class="map map-page" id="bigMap"></div></div>';
  const m = await createMap($('#bigMap'), { zoom: 10, center: [38.95, 65.7] });
  if (!m) return;
  S.map = m.map;
  const col = new m.ymaps.GeoObjectCollection();
  m.map.geoObjects.add(col);
  for (const p of S.places) {
    m.map.geoObjects.add(new m.ymaps.Placemark([p.lat, p.lng], { iconContent: p.name }, { preset: 'islands#blackStretchyIcon' }));
  }
  const draw = async () => {
    const d = await api('map');
    col.removeAll();
    for (const x of d.drivers) {
      col.add(new m.ymaps.Placemark([x.lat, x.lng], {
        hintContent: `${x.full_name} · ${x.car_number}`,
        balloonContentHeader: esc(x.full_name),
        balloonContentBody: `${esc(x.car_model)} · <b>${esc(x.car_number)}</b><br>${DRIVER_STATUS[x.status][0]}<br><small>Joylashuv: ${ago(x.location_at)}</small>`
      }, { preset: x.status === 'busy' ? 'islands#blueAutoIcon' : 'islands#greenAutoIcon' }));
    }
    for (const o of d.orders.filter((o) => o.status === 'searching')) {
      col.add(new m.ymaps.Placemark([o.pickup_lat, o.pickup_lng], {
        hintContent: `#${o.id} · ${routeName(o.route_id)} · ${som(o.price)}`,
        balloonContentHeader: `Buyurtma #${o.id}`,
        balloonContentBody: `${esc(routeName(o.route_id))}<br>${o.passengers} kishi · <b>${som(o.price)}</b><br><small>${ago(o.created_at)}</small>`
      }, { preset: 'islands#redCircleDotIcon' }));
    }
  };
  await draw();
  every(10000, draw);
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
    <td class="nowrap">${esc(routeName(o.route_id))}<div class="small faint">${o.passengers} kishi${Number(o.distance_km) ? ' · ' + o.distance_km + ' km' : ''}</div></td>
    <td>${o.drivers ? `${esc(o.drivers.full_name)}<div><span class="plate">${esc(o.drivers.car_number)}</span></div>` : '<span class="faint">—</span>'}</td>
    <td class="nowrap"><b>${som(o.price)}</b></td>
    <td>${badge(ORDER_STATUS, o.status)}${o.rating ? `<div class="tiny" style="margin-top:3px">${'⭐'.repeat(o.rating)}</div>` : ''}</td>
    <td><div class="td-actions">
      <a class="btn sm icon-only" title="Xaritada ko'rish" target="_blank" rel="noopener" href="https://yandex.uz/maps/?pt=${o.pickup_lng},${o.pickup_lat}&z=16&l=map">${icon('pin')}</a>
      ${['searching', 'accepted', 'arrived', 'ontrip'].includes(o.status) ? `<button class="btn sm danger" data-cancel="${o.id}">Bekor</button>` : ''}
    </div></td></tr>`).join('')}</tbody></table></div>`;
}
function bindOrderActions(after) {
  $$('[data-cancel]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmBox(`Buyurtma #${b.dataset.cancel} bekor qilinsinmi? Mijozga xabar yuboriladi.`, { ok: 'Bekor qilish', danger: true }))) return;
    try { await api(`orders/${b.dataset.cancel}/cancel`, 'POST'); toast('Buyurtma bekor qilindi'); after(); refreshCount(); } catch (e) { toast(e.message, 'err'); }
  }));
}
VIEWS.orders = async function () {
  let filter = 'active';
  const F = { active: 'Faol', '': 'Barchasi', done: 'Yakunlangan', cancelled: 'Bekor qilingan', expired: 'Topilmagan' };
  const draw = async () => {
    const list = await api('orders?status=' + filter);
    if (S.section !== 'orders') return;
    page().innerHTML = head('Buyurtmalar', 'Telegram bot orqali kelgan buyurtmalar (oxirgi 300 ta)') +
      `<div class="toolbar"><div class="seg">${Object.entries(F).map(([k, v]) => `<button data-f="${k}" class="${filter === k ? 'on' : ''}">${v}</button>`).join('')}</div>
       <span class="small faint">${list.length} ta</span></div>
      <div class="card">${ordersTable(list)}</div>`;
    $$('[data-f]').forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
    bindOrderActions(draw);
  };
  await draw();
  every(15000, draw);
};

// ---------- Mijozlar ----------
VIEWS.clients = async function () {
  let list = await api('clients');
  let q = '';
  const draw = () => {
    const rows = list.filter((c) => !q || [c.full_name, c.phone, c.username].join(' ').toLowerCase().includes(q));
    page().innerHTML = head('Mijozlar', `Telegram bot foydalanuvchilari: ${list.length} ta`) + `
    <div class="toolbar"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Ism yoki telefon…" value="${esc(q)}"></div></div>
    <div class="card"><div class="table-wrap">${rows.length ? `<table><thead><tr><th>Mijoz</th><th>Telefon</th><th>Safarlar</th><th>Ro'yxatdan o'tgan</th><th>Oxirgi faollik</th><th></th></tr></thead><tbody>
    ${rows.map((c) => `<tr>
      <td><div class="person"><div class="avatar">${esc(initials(c.full_name || c.username))}</div><div><b>${esc(c.full_name || 'Ro\'yxatdan o\'tmagan')}</b><span>${c.username ? '@' + esc(c.username) : 'ID ' + c.id}</span></div></div></td>
      <td class="nowrap">${c.phone ? `<a href="tel:+998${esc(c.phone)}">${fmtPhone(c.phone)}</a>` : '—'}</td>
      <td><b>${c.orders.done}</b> <span class="faint small">/ ${c.orders.total} buyurtma</span></td>
      <td class="small nowrap">${fmtDate(c.created_at)}</td>
      <td class="small nowrap">${ago(c.last_seen)}</td>
      <td><div class="td-actions">${c.blocked ? '<span class="badge red">Bloklangan</span>' : ''}<button class="btn sm ${c.blocked ? '' : 'danger'}" data-block="${c.id}">${c.blocked ? 'Blokdan chiqarish' : 'Bloklash'}</button></div></td>
    </tr>`).join('')}</tbody></table>` : `<div class="empty"><div class="big">👥</div>${list.length ? 'Hech narsa topilmadi' : 'Hali mijozlar yo\'q. Botni ulang va havolani qishloq aholisiga tarqating.'}</div>`}</div></div>`;
    const qi = $('#q');
    qi.oninput = () => { q = qi.value.toLowerCase().trim(); const pos = qi.selectionStart; draw(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
    $$('[data-block]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => String(x.id) === b.dataset.block);
      try { await api('clients/' + c.id, 'PATCH', { blocked: !c.blocked }); c.blocked = !c.blocked; toast(c.blocked ? 'Bloklandi' : 'Blokdan chiqarildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
  };
  draw();
};

// ---------- Mijoz boti ----------
VIEWS.bot = async function () {
  const b = await api('bot');
  const wh = b.webhook || {};
  page().innerHTML = head('Mijoz boti', 'Qishloq aholisi taksini shu Telegram bot orqali chaqiradi') + `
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
          <dt>Navbatdagi xabarlar</dt><dd>${wh.pending_update_count ?? '—'}</dd>
          ${wh.last_error_message ? `<dt>Oxirgi xato</dt><dd style="color:var(--red)">${esc(wh.last_error_message)} <span class="faint small">(${fmtDT(wh.last_error_date * 1000)})</span></dd>` : ''}
          ${wh.error ? `<dt>Holat</dt><dd style="color:var(--red)">${esc(wh.error)}</dd>` : ''}
        </dl>
        <div class="row wrap"><a class="btn primary" href="https://t.me/${esc(b.username)}" target="_blank" rel="noopener">${icon('send')} Botni ochish</a>
          <button class="btn" id="reconnect">${icon('refresh')} Tokenni almashtirish</button>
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
        <p class="small muted" style="margin:-6px 0 14px">Mijoz botda «☎️ Aloqa» tugmasini bosganda ko'rsatiladi</p>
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
  const data = await api('routes');
  const routes = data.routes.map((r) => ({ ...r })), places = data.places.map((p) => ({ ...p })), dispatch = { ...data.dispatch };
  const placeName = (id) => places.find((p) => p.id === id)?.name || id;
  const centerKm = (r) => { const a = places.find((p) => p.id === r.from_place), b = places.find((p) => p.id === r.to_place); return a && b ? roadKm(a, b) : 0; };

  page().innerHTML = head('Masofa narxlari', 'Narx = boshlang\'ich narx + (1 km narxi × masofa). Natija eng kam narxdan kam bo\'lmaydi va 1 000 so\'mgacha yaxlitlanadi.',
    `<button class="btn primary" id="save">${icon('check')} Saqlash</button>`) + `
  <div class="card" style="margin-bottom:14px"><div class="card-head"><h3>Yo'nalishlar</h3><span class="small faint">so'mda</span></div>
    <div class="table-wrap"><table class="price-table"><thead><tr><th>Yo'nalish</th><th>Faol</th><th>Boshlang'ich</th><th>1 km uchun</th><th>Eng kam narx</th><th>Markazdan markazgacha</th></tr></thead><tbody>
    ${routes.map((r, i) => `<tr>
      <td><b>${esc(r.name)}</b><div class="small faint">${r.from_place === r.to_place ? 'Qishloq ichida: mijozdan manzilgacha' : 'Mijozdan ' + esc(placeName(r.to_place)) + ' markazigacha'}</div></td>
      <td><button class="switch ${r.active ? 'on' : ''}" data-i="${i}" data-k="active"></button></td>
      ${['base_price', 'per_km', 'min_price'].map((k) => `<td><input class="input sm mono" type="number" min="0" step="500" data-i="${i}" data-k="${k}" value="${r[k]}"></td>`).join('')}
      <td class="nowrap" data-preview="${i}"></td></tr>`).join('')}
    </tbody></table></div>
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
        <div class="field"><label>Nechta eng yaqin haydovchiga</label><input class="input" type="number" min="1" max="50" data-d="nearest_count" value="${dispatch.nearest_count}"></div>
        <div class="field"><label>Hammaga ochilish (soniya)</label><input class="input" type="number" min="0" data-d="open_after_seconds" value="${dispatch.open_after_seconds}"><span class="hint">Yaqinlar qabul qilmasa, buyurtma barcha haydovchilarga ko'rinadi</span></div>
        <div class="field"><label>Buyurtma muddati (daqiqa)</label><input class="input" type="number" min="3" data-d="expire_minutes" value="${dispatch.expire_minutes}"><span class="hint">Shu vaqtda haydovchi topilmasa, mijozga xabar beriladi</span></div>
        <div class="field"><label>Joylashuv yangiligi (daqiqa)</label><input class="input" type="number" min="1" data-d="location_fresh_minutes" value="${dispatch.location_fresh_minutes}"><span class="hint">Joylashuvi eskirgan haydovchiga taklif yuborilmaydi</span></div>
      </div>
    </div>
  </div>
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
  $('#cr').onchange = preview; $('#ckm').oninput = preview;
  $('#cr').value = String(Math.max(0, routes.findIndex((r) => r.from_place !== r.to_place)));
  $('#ckm').value = Math.round(centerKm(routes[$('#cr').value]) * 2) / 2 || 5;
  preview();
  $('#save').onclick = async () => {
    try {
      const r = await api('routes', 'PUT', { routes, places, dispatch });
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
