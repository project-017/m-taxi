// m-taxi — admin boshqaruv paneli (Telegram Mini App, @admin bot ichida ochiladi)
// Kirish: Telegram initData → /api/admin/tg-login → admin tokeni. Keyin oddiy admin API ishlatiladi.
const TG = window.Telegram?.WebApp;
const TOKEN_KEY = 'mt_adminapp';
const S = { tab: 'home', places: [], routes: [], timer: null, hl: null, sos: 0 };
const api = makeApi('/api/admin/', TOKEN_KEY, () => login().then(render));
const haptic = (t) => { try { t === 'ok' ? TG.HapticFeedback.notificationOccurred('success') : t === 'err' ? TG.HapticFeedback.notificationOccurred('error') : TG.HapticFeedback.impactOccurred('light'); } catch {} };
const tel = (p) => (p ? `<a href="tel:+998${esc(p)}">${fmtPhone(p)}</a>` : '—');
const KIND_EMOJI = { bekat: '🚏', manzil: '📍', bozor: '🛒', shifoxona: '🏥', maktab: '🏫', boshqa: '⭐' };
const TABS = [['home', '🏠', 'Asosiy'], ['orders', '🧾', 'Buyurtma'], ['points', '🚏', 'Bekatlar'], ['drivers', '🚕', 'Haydovchi'], ['clients', '👥', 'Mijozlar']];

async function login() {
  const r = await fetch('/api/admin/tg-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initData: TG?.initData || '' }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Kirib bo\'lmadi');
  store(TOKEN_KEY, d.token);
}

function fatal(msg) {
  $('#app').innerHTML = `<div class="empty-s" style="padding-top:30vh"><span class="e">⛔</span><b>${esc(msg)}</b><p class="note">Panelni @admin bot ichidagi «⚙️ Boshqaruv» tugmasi orqali oching.</p></div>`;
}

(async function boot() {
  watchTheme();
  try { TG?.ready(); TG?.expand(); TG?.disableVerticalSwipes?.(); } catch {}
  try {
    if (!store(TOKEN_KEY)) await login();
    const cfg = await getConfig();
    S.places = cfg.places || []; S.routes = cfg.routes || [];
    await api('account'); // token hali amal qiladimi
  } catch (e) {
    try { store(TOKEN_KEY, null); await login(); } catch (e2) { return fatal(e2.message); }
  }
  const m = /^#order-(\d+)/.exec(location.hash);
  if (m) { S.tab = 'orders'; S.hl = Number(m[1]); S.ordersFilter = ''; }
  $('#app').innerHTML = `<div class="aa-top"><span class="logo-mark"><span>m</span></span><h1 id="title"></h1><span id="topx"></span><button class="theme-btn" id="themeBtn" aria-label="Tungi rejim"></button></div>
    <main class="aa-main" id="main"></main>
    <nav class="aa-tabs">${TABS.map(([id, e, t]) => `<button data-tab="${id}"><span class="em">${e}</span>${t}${id === 'home' ? '<span class="dot hidden" id="sosDot"></span>' : ''}</button>`).join('')}</nav>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; haptic(); render(); }));
  // Tungi rejim: Avto → Tungi → Kunduzgi
  const themeIcon = () => { const m = themeMode(); $('#themeBtn').textContent = m === 'auto' ? '🌓' : m === 'dark' ? '🌙' : '☀️'; };
  themeIcon();
  $('#themeBtn').onclick = () => {
    const next = { auto: 'dark', dark: 'light', light: 'auto' }[themeMode()];
    applyTheme(next); themeIcon(); haptic();
    toast({ auto: 'Avto: Telegram mavzusiga qarab', dark: '🌙 Tungi rejim', light: '☀️ Kunduzgi rejim' }[next]);
  };
  render();
  setInterval(checkSos, 20000); checkSos();
})();

async function checkSos() {
  try {
    const a = await api('alerts');
    const d = $('#sosDot'); if (!d) return;
    d.textContent = a.length; d.classList.toggle('hidden', !a.length);
    if (a.length > S.sos) haptic('err');
    S.sos = a.length;
  } catch {}
}

function render() {
  clearInterval(S.timer); S.timer = null;
  $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  const t = TABS.find((x) => x[0] === S.tab);
  $('#title').textContent = { home: 'Bugungi holat', orders: 'Buyurtmalar', points: 'Bekatlar', drivers: 'Haydovchilar', clients: 'Mijozlar' }[S.tab] || t[2];
  $('#topx').innerHTML = '';
  $('#main').innerHTML = '<div class="loading" style="height:50vh"><div class="spinner"></div></div>';
  window.scrollTo(0, 0);
  VIEW[S.tab]().catch((e) => { $('#main').innerHTML = `<div class="empty-s"><span class="e">⚠️</span>${esc(e.message)}</div>`; });
}
const VIEW = {};
const live = (fn, ms) => { S.timer = setInterval(() => fn().catch(() => {}), ms); };

// ====================== Asosiy: statistika, SOS ======================
VIEW.home = async function () {
  const draw = async () => {
    const [s, alerts, bot, queues] = await Promise.all([api('stats'), api('alerts'), api('adminbot'), api('queues').catch(() => [])]);
    if (S.tab !== 'home') return;
    const max = Math.max(1, ...s.days.map((d) => d.trips));
    $('#main').innerHTML = `
      ${alerts.map((o) => `<div class="item sos"><div class="hd"><b>🆘 SOS · #${o.id}</b><span class="small">${ago(o.sos_at)}</span></div>
        <div class="ln">👤 ${esc(o.clients?.full_name || '—')} · ${tel(o.clients?.phone)}</div>
        ${o.drivers ? `<div class="ln">🚕 ${esc(o.drivers.full_name)} · ${esc(o.drivers.car_number)} · ${tel(o.drivers.phone)}</div>` : ''}
        <div class="acts"><a class="btn danger" href="tel:+998${esc(o.clients?.phone || '')}">📞 Mijozga</a>${o.drivers ? `<a class="btn" href="tel:+998${esc(o.drivers.phone)}">📞 Haydovchiga</a>` : ''}<button class="btn green" data-resolve="${o.id}">✓ Hal qilindi</button></div></div>`).join('')}
      <div class="tiles">
        <div class="tile sun wide"><small>Bugungi tushum</small><b>${som(s.today.sum)}</b><div class="sub">${s.today.done} ta safar yakunlandi</div></div>
        <div class="tile"><small>Buyurtmalar</small><b>${s.today.orders}</b><div class="sub">❌ ${s.today.cancelled} bekor/topilmagan</div></div>
        <div class="tile" data-go="orders"><small>Hozir faol</small><b>${s.active}</b><div class="sub">bosib ko'ring ›</div></div>
        <div class="tile" data-go="drivers"><small>Liniyada</small><b>${s.drivers.online + s.drivers.busy}<span class="small faint"> / ${s.drivers.total}</span></b><div class="sub">${s.drivers.busy} tasi buyurtmada</div></div>
        <div class="tile" data-go="clients"><small>Mijozlar</small><b>${s.clients}</b><div class="sub">jami</div></div>
        ${s.drivers.expired ? `<div class="tile wide" data-go="drivers"><small>⚠️ Obunasi tugagan haydovchilar</small><b>${s.drivers.expired}</b></div>` : ''}
      </div>
      ${queues.map((q) => `<div class="sec">🚏 ${esc(q.point.name)} <span class="small faint">· ${esc(q.name)}</span></div>
        <div class="tile wide">
          ${q.cars.length ? q.cars.map((c) => `<div class="rrow"><span><b>${c.position}.</b> ${esc(c.driver?.full_name || '—')} · ${esc(c.driver?.car_number || '')}<br><span class="small faint">${c.booked + c.extra_pax}/${c.seats} joy band${c.extra_pax ? ` (${c.extra_pax} ta ilovasiz)` : ''} · ${ago(c.joined_at)} turibdi</span></span>
            <span style="display:flex;gap:6px">${c.driver?.phone ? `<a class="btn sm" href="tel:+998${esc(c.driver.phone)}">📞</a>` : ''}<button class="btn sm danger" data-qrm="${c.id}">✖</button></span></div>`).join('') : '<div class="note">Navbatda mashina yo\'q</div>'}
          ${q.waiting_pax ? `<div class="note" style="color:var(--red)">⏳ ${q.waiting_pax} yo'lovchi mashina kutmoqda</div>` : ''}
          ${q.onway.length ? `<div class="note">🛣 Yo'lda: ${q.onway.map((e) => esc(e.driver?.car_number || '')).join(', ')}</div>` : ''}
        </div>`).join('')}
      <div class="sec">So'nggi 7 kun</div>
      <div class="tile wide"><small>Yakunlangan safarlar</small><div class="bars">${s.days.map((d) => `<div>${d.trips || ''}<i style="height:${Math.round((d.trips / max) * 70)}%"></i>${weekdayShort(d.day)}</div>`).join('')}</div>
        <div class="sub" style="margin-top:8px">Jami: ${s.days.reduce((a, d) => a + d.trips, 0)} ta · ${som(s.days.reduce((a, d) => a + d.sum, 0))} · abonent (30 kun): ${som(s.subscriptionMonth)}</div></div>
      <div class="sec">Yo'nalishlar (7 kun)</div>
      <div class="tile wide">${s.byRoute.map((r) => `<div class="rrow"><span>${esc(r.name)}</span><b>${r.trips}</b></div>`).join('')}</div>
      <div class="sec">🔔 Xabarnomalar</div>
      <div class="tile wide">
        ${[['orders', 'Har bir yangi buyurtma'], ['sos', 'SOS signallari'], ['expired', 'Haydovchi topilmagan buyurtmalar']].map(([k, t]) => `<label class="chk"><input type="checkbox" data-nt="${k}" ${bot.notify[k] ? 'checked' : ''}> ${t}</label>`).join('')}
        <div class="note">Xabarlar shu botga keladi.</div>
      </div>
      <div class="sec">👮 Administratorlar</div>
      <div class="tile wide">${bot.admins.map((a) => `<div class="rrow"><span>${esc(a.name)}${Number(a.id) === Number(bot.me) ? ' <span class="badge green plain">siz</span>' : ''}</span>${Number(a.id) === Number(bot.me) ? '' : `<button class="btn sm danger" data-rmadm="${a.id}">Olib tashlash</button>`}</div>`).join('')}
        <button class="btn big-btn" id="invBtn" style="margin:10px 0 0">➕ Yangi admin qo'shish</button>
        <div class="note">Bir martalik havola yaratiladi (24 soat amal qiladi). Uni faqat ishonchli odamga yuboring.</div>
      </div>
      <p class="note" style="text-align:center;margin-top:18px">To'liq sozlamalar (narxlar, promokodlar, botlar) — kompyuterda admin saytida.</p>`;
    $$('[data-go]').forEach((el) => (el.onclick = () => { S.tab = el.dataset.go; if (S.tab === 'orders') S.ordersFilter = 'active'; render(); }));
    $$('[data-resolve]').forEach((b) => (b.onclick = async () => { try { await api(`orders/${b.dataset.resolve}/sos-resolve`, 'POST'); haptic('ok'); toast('SOS yopildi'); checkSos(); draw(); } catch (e) { toast(e.message, 'err'); } }));
    $$('[data-nt]').forEach((c) => (c.onchange = async () => {
      const body = {}; $$('[data-nt]').forEach((x) => (body[x.dataset.nt] = x.checked));
      try { await api('adminbot/notify', 'PUT', body); haptic('ok'); toast('Saqlandi'); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-qrm]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Mashina navbatdan chiqarilsinmi? Unga band qilingan joylar keyingi mashinaga o\'tadi.', { ok: 'Chiqarish', danger: true }))) return;
      try { await api('queues/' + b.dataset.qrm, 'DELETE'); toast('Navbatdan chiqarildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-rmadm]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Bu administrator panelga kira olmaydi. Davom etilsinmi?', { ok: 'Olib tashlash', danger: true }))) return;
      try { await api('adminbot/admins/' + b.dataset.rmadm, 'DELETE'); toast('Olib tashlandi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    $('#invBtn').onclick = async () => {
      try {
        const r = await api('adminbot/invite', 'POST');
        const url = 'https://t.me/share/url?url=' + encodeURIComponent(r.link) + '&text=' + encodeURIComponent('m-taxi boshqaruv paneliga taklif (24 soat amal qiladi)');
        try { TG.openTelegramLink(url); } catch { prompt('Havola:', r.link); }
      } catch (e) { toast(e.message, 'err'); }
    };
  };
  await draw();
  live(draw, 30000);
};

// ====================== Buyurtmalar ======================
VIEW.orders = async function () {
  if (S.ordersFilter === undefined) S.ordersFilter = 'active';
  const draw = async () => {
    const f = S.ordersFilter;
    const list = await api('orders' + (f ? '?status=' + f : ''));
    if (S.tab !== 'orders') return;
    const route = (id) => S.routes.find((r) => r.id === id)?.name || id;
    $('#main').innerHTML = `<div class="seg">${[['active', 'Faol'], ['scheduled', 'Oldindan'], ['', 'Hammasi'], ['sos', 'SOS']].map(([k, t]) => `<button class="${k === f ? 'on' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
      ${list.length ? list.slice(0, 100).map((o) => `<div class="item ${o.id === S.hl ? 'hl' : ''}" id="o${o.id}">
        <div class="hd"><b>#${o.id} · ${esc(route(o.route_id))}</b>${badge(ORDER_STATUS, o.status)}</div>
        <div class="ln">🕐 ${o.status === 'scheduled' ? fmtDT(o.scheduled_at) : fmtDT(o.created_at)} ${o.kind === 'parcel' ? '· 📦 pochta' : `· ${o.passengers} kishi`}</div>
        <div class="ln">📍 ${esc(o.pickup_name || 'Xaritadagi nuqta')}${o.dest_name ? ' → ' + esc(o.dest_name) : ''}</div>
        <div class="ln">👤 ${esc(o.clients?.full_name || '—')} · ${tel(o.clients?.phone)}</div>
        ${o.drivers ? `<div class="ln">🚕 ${esc(o.drivers.full_name)} · ${esc(o.drivers.car_number)} · ${tel(o.drivers.phone)}</div>` : ''}
        ${o.comment ? `<div class="ln">💬 ${esc(o.comment)}</div>` : ''}
        <div class="hd" style="margin-top:8px"><span class="price">${som(o.price)}</span>${o.rating ? `<span>${'⭐'.repeat(o.rating)}</span>` : ''}</div>
        ${['scheduled', 'searching', 'queued', 'accepted', 'arrived'].includes(o.status) ? `<div class="acts"><a class="btn" href="tel:+998${esc(o.clients?.phone || '')}">📞 Mijoz</a><button class="btn danger" data-cancel="${o.id}">Bekor qilish</button></div>` : ''}
      </div>`).join('') : '<div class="empty-s"><span class="e">🧾</span>Buyurtmalar yo\'q</div>'}`;
    $$('[data-f]').forEach((b) => (b.onclick = () => { S.ordersFilter = b.dataset.f; S.hl = null; haptic(); draw(); }));
    $$('[data-cancel]').forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox(`#${b.dataset.cancel} buyurtma bekor qilinsinmi? Mijoz va haydovchiga xabar boradi.`, { ok: 'Bekor qilish', danger: true }))) return;
      try { await api(`orders/${b.dataset.cancel}/cancel`, 'POST'); haptic('ok'); toast('Bekor qilindi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    if (S.hl) { const el = $('#o' + S.hl); if (el) el.scrollIntoView({ block: 'center' }); }
  };
  await draw();
  live(draw, 15000);
};

// ====================== Bekatlar: xaritani surib nishonni joyga qo'yish ======================
VIEW.points = async function () {
  let list = await api('points');
  $('#main').innerHTML = `<div class="pt-btns" id="addPt"><button class="btn primary big-btn" id="hereAdd">📍 Turgan joyimni qo'shish</button><button class="btn big-btn" id="mapAdd">🗺 Xaritadan tanlash</button></div>
    <div class="map-wrap" id="mw"><div class="map" id="pMap"></div><div class="crosshair">📍</div></div>
    <div class="pick-bar"><button class="btn" id="pkNo">Bekor</button><button class="btn primary" id="pkOk">✓ Shu yerga qo'shish</button></div>
    <div class="sec">Ro'yxat <span class="small faint" id="cnt"></span></div><div id="pList"></div>`;
  let meMk = null;
  const locateMe = async () => {
    toast('Joylashuv aniqlanmoqda…');
    const p = await geoPosition();
    if (m) { meMk ? meMk.set(p) : (meMk = m.marker(p, { html: YM.MK.me(), z: 20 })); m.setView(p, 17); }
    return p;
  };
  const m = await YM.create($('#pMap'), { zoom: 12, center: { lat: 38.95, lng: 65.72 }, controls: ['zoom', 'locate'], onLocate: () => locateMe().catch((e) => { haptic('err'); toast(e.message, 'err'); }) });
  let mk = [];
  const nearest = (pt) => S.places.reduce((best, p) => (!best || YM.km(p, pt) < YM.km(best, pt) ? p : best), null);
  const picking = (on) => { $('#mw').classList.toggle('picking', on); $('#addPt').classList.toggle('hidden', on); };
  const draw = () => {
    mk.forEach((x) => x.remove());
    mk = m ? list.map((p) => m.marker(p, { html: YM.MK.point(p.kind, p.name), z: 5, onClick: () => edit(p) })) : [];
    $('#cnt').textContent = list.length + ' ta';
    $('#pList').innerHTML = list.length ? list.map((p) => `<div class="item ${p.active ? '' : 'off'}" data-pt="${p.id}">
      <div class="hd"><b>${KIND_EMOJI[p.kind] || '📍'} ${esc(p.name)}</b><span class="small faint">${esc(S.places.find((x) => x.id === p.place_id)?.name || '')}</span></div>
      ${p.note ? `<div class="ln">${esc(p.note)}</div>` : ''}${p.active ? '' : '<div class="ln">🙈 yashirin</div>'}</div>`).join('') : '<div class="empty-s"><span class="e">🚏</span>Hali bekatlar yo\'q</div>';
    $$('[data-pt]').forEach((el) => (el.onclick = () => { const p = list.find((x) => String(x.id) === el.dataset.pt); m?.setView(p, 17); window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => edit(p), 350); }));
  };
  function edit(p, pt) {
    const isNew = !p;
    const v = p || { name: '', kind: 'bekat', place_id: nearest(pt)?.id || '', note: '', active: true, ...pt };
    let kind = v.kind;
    const md = modal({
      title: isNew ? 'Yangi nuqta' : esc(v.name),
      body: `<div class="field"><label>Nomi</label><input class="input" id="fName" value="${esc(v.name)}" placeholder="Masalan: Qarshi avtovokzali" maxlength="60"></div>
        <div class="field"><label>Turi</label><div class="kinds">${Object.entries(POINT_KINDS).map(([k, t]) => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${KIND_EMOJI[k]} ${t}</button>`).join('')}</div></div>
        <div class="field"><label>Aholi punkti</label><select class="input" id="fPlace"><option value="">—</option>${S.places.map((x) => `<option value="${x.id}" ${x.id === v.place_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Izoh (ixtiyoriy)</label><input class="input" id="fNote" value="${esc(v.note || '')}" maxlength="200" placeholder="Masalan: Mudin mashinalari shu yerda turadi"></div>
        <label class="chk"><input type="checkbox" id="fActive" ${v.active ? 'checked' : ''}> Haydovchi va mijozlarga ko'rinsin</label>`,
      foot: `${isNew ? '<button class="btn" data-close>Bekor</button>' : '<button class="btn danger" data-del>🗑 O\'chirish</button><button class="btn" data-move>📍 Ko\'chirish</button>'}<button class="btn primary" data-ok>Saqlash</button>`
    });
    $$('[data-k]', md).forEach((b) => (b.onclick = () => { kind = b.dataset.k; $$('[data-k]', md).forEach((x) => x.classList.toggle('on', x === b)); }));
    const save = async (extra = {}) => {
      const body = { name: $('#fName', md).value, kind, place_id: $('#fPlace', md).value || null, note: $('#fNote', md).value, active: $('#fActive', md).checked, lat: v.lat, lng: v.lng, ...extra };
      if (isNew) list.push(await api('points', 'POST', body));
      else Object.assign(p, await api('points/' + p.id, 'PUT', body));
      list.sort((a, b) => a.name.localeCompare(b.name));
    };
    $('[data-ok]', md).onclick = async () => { try { await save(); md.close(); haptic('ok'); toast('Saqlandi'); draw(); } catch (e) { haptic('err'); toast(e.message, 'err'); } };
    $('[data-del]', md) && ($('[data-del]', md).onclick = async () => {
      if (!(await confirmBox(`«${esc(p.name)}» o'chirilsinmi?`, { ok: 'O\'chirish', danger: true }))) return;
      try { await api('points/' + p.id, 'DELETE'); list = list.filter((x) => x !== p); md.close(); toast('O\'chirildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    });
    $('[data-move]', md) && ($('[data-move]', md).onclick = () => {
      md.close(); m?.setView(p, 17); picking(true); toast('Xaritani suring va «Shu yerga» ni bosing');
      S.pickFor = async (c) => { try { Object.assign(p, await api('points/' + p.id, 'PUT', { ...p, ...c })); toast('Joyi yangilandi'); haptic('ok'); draw(); } catch (e) { toast(e.message, 'err'); } };
    });
  }
  $('#hereAdd').onclick = async () => {
    try {
      const p = await locateMe(); haptic('ok');
      // Nishon turgan joyda: kerak bo'lsa xaritani biroz surib aniqlashtirib, «Shu yerga qo'shish»ni bosadi
      picking(true); S.pickFor = null;
      toast(p.acc > 60 ? `Aniqlik ±${Math.round(p.acc)} m — kerak bo'lsa xaritani surib, «Shu yerga qo'shish»ni bosing` : 'Siz turgan joy belgilandi. «Shu yerga qo\'shish»ni bosing');
    } catch (e) { haptic('err'); toast(e.message, 'err'); }
  };
  $('#mapAdd').onclick = () => {
    if (!m) return toast('Xarita yuklanmadi', 'err');
    picking(true); S.pickFor = null; haptic();
    toast('Xaritani suring: 📍 nishon kerakli joyda tursin');
  };
  $('#pkNo').onclick = () => { picking(false); S.pickFor = null; };
  $('#pkOk').onclick = () => {
    const c = m.center(); picking(false);
    if (S.pickFor) { const f = S.pickFor; S.pickFor = null; f(c); } else edit(null, c);
  };
  draw();
};

// ====================== Haydovchilar ======================
VIEW.drivers = async function () {
  let [list, sub] = await Promise.all([api('drivers'), api('subscription')]);
  let q = '';
  const draw = () => {
    const rows = list.filter((d) => !q || [d.full_name, d.phone, d.car_number, d.login].join(' ').toLowerCase().includes(q));
    $('#list').innerHTML = rows.length ? rows.map((d) => {
      const left = daysLeft(d.subscription_until);
      return `<div class="item ${d.blocked ? 'off' : ''}">
        <div class="hd"><b>${esc(d.full_name)}</b>${d.blocked ? '<span class="badge red">Bloklangan</span>' : badge(DRIVER_STATUS, d.status)}</div>
        <div class="ln">🚗 ${esc(d.car_model)}${d.car_color ? ', ' + esc(d.car_color) : ''} · <b>${esc(d.car_number)}</b></div>
        <div class="ln">📞 ${tel(d.phone)} · 🔑 ${esc(d.login)}</div>
        <div class="ln">⭐ ${Number(d.rating).toFixed(1)} · ${d.trips} safar · ${left > 0 ? `💳 obuna: ${left} kun qoldi` : '<b style="color:var(--red)">💳 obuna tugagan</b>'}</div>
        <div class="acts"><button class="btn green" data-pay="${d.id}">💳 Obuna to'lovi</button><button class="btn" data-edit="${d.id}">✏️ Tahrirlash</button><button class="btn ${d.blocked ? '' : 'danger'}" data-block="${d.id}">${d.blocked ? 'Blokdan chiqarish' : 'Bloklash'}</button></div>
      </div>`;
    }).join('') : '<div class="empty-s"><span class="e">🚕</span>Haydovchilar topilmadi</div>';
    $$('[data-edit]').forEach((b) => (b.onclick = () => form(list.find((x) => String(x.id) === b.dataset.edit))));
    $$('[data-block]').forEach((b) => (b.onclick = async () => {
      const d = list.find((x) => String(x.id) === b.dataset.block);
      if (!d.blocked && !(await confirmBox(`${esc(d.full_name)} bloklansinmi? U buyurtma ola olmaydi.`, { ok: 'Bloklash', danger: true }))) return;
      try { Object.assign(d, await api('drivers/' + d.id, 'PATCH', { blocked: !d.blocked })); haptic('ok'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-pay]').forEach((b) => (b.onclick = () => pay(list.find((x) => String(x.id) === b.dataset.pay))));
  };
  function pay(d) {
    const md = modal({
      title: '💳 Obuna — ' + esc(d.full_name),
      body: `<p class="note" style="margin-top:0">Haydovchidan naqd pul olgach, tarifni tanlang — obuna muddati uzayadi.</p>${sub.settings.plans.map((p) => `<button class="btn big-btn" data-plan="${esc(p.id)}">${esc(p.name)} — ${som(p.price)}</button>`).join('')}`
    });
    $$('[data-plan]', md).forEach((b) => (b.onclick = async () => {
      try { await api('subscription/pay', 'POST', { driver_id: d.id, plan_id: b.dataset.plan }); md.close(); haptic('ok'); toast('To\'lov qayd etildi'); list = await api('drivers'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
  }
  function form(d) {
    const isNew = !d;
    const v = d || { full_name: '', phone: '', car_model: '', car_color: '', car_number: '', seats: 4, login: '', route_ids: S.routes.map((r) => r.id) };
    const md = modal({
      title: isNew ? '➕ Yangi haydovchi' : '✏️ ' + esc(v.full_name),
      body: `<div class="field"><label>Ism familiya</label><input class="input" id="dName" value="${esc(v.full_name)}" placeholder="Alisher Karimov"></div>
        <div class="field"><label>Telefon</label><input class="input" id="dPhone" inputmode="numeric" value="${esc(v.phone)}" placeholder="90 123 45 67"></div>
        <div class="field"><label>Mashina</label><input class="input" id="dCar" value="${esc(v.car_model)}" placeholder="Cobalt"></div>
        <div class="field"><label>Rangi</label><input class="input" id="dColor" value="${esc(v.car_color || '')}" placeholder="Oq"></div>
        <div class="field"><label>Davlat raqami</label><input class="input" id="dNum" value="${esc(v.car_number)}" placeholder="70 A 123 BA" style="text-transform:uppercase"></div>
        <div class="field"><label>O'rinlar soni</label><input class="input" id="dSeats" type="number" min="1" max="20" value="${v.seats}"></div>
        <div class="field"><label>Login (haydovchi sayti uchun)</label><input class="input" id="dLogin" value="${esc(v.login)}" autocapitalize="off" placeholder="alisher"></div>
        <div class="field"><label>${isNew ? 'Parol' : 'Yangi parol (o\'zgartirmasangiz bo\'sh qoldiring)'}</label><input class="input" id="dPass" value="${isNew ? String(Math.floor(1000 + Math.random() * 9000)) : ''}" autocapitalize="off"></div>
        <div class="field"><label>Yo'nalishlar</label>${S.routes.map((r) => `<label class="chk"><input type="checkbox" data-r="${r.id}" ${(v.route_ids || []).includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('')}</div>
        ${isNew ? '' : '<button class="btn danger big-btn" data-del>🗑 Haydovchini o\'chirish</button>'}`,
      foot: '<button class="btn" data-close>Bekor</button><button class="btn primary" data-ok>Saqlash</button>'
    });
    $('[data-ok]', md).onclick = async () => {
      const body = {
        full_name: $('#dName', md).value, phone: $('#dPhone', md).value, car_model: $('#dCar', md).value, car_color: $('#dColor', md).value,
        car_number: $('#dNum', md).value, seats: Number($('#dSeats', md).value) || 4, login: $('#dLogin', md).value,
        route_ids: $$('[data-r]', md).filter((x) => x.checked).map((x) => x.dataset.r)
      };
      const pw = $('#dPass', md).value.trim(); if (pw) body.password = pw;
      try {
        const r = await api(isNew ? 'drivers' : 'drivers/' + d.id, isNew ? 'POST' : 'PATCH', body);
        if (isNew) list.unshift(r); else Object.assign(d, r);
        md.close(); haptic('ok'); draw();
        if (isNew || pw) await confirmBox(`Haydovchiga yuboring:<br><br>🌐 <b>${location.origin}/driver</b><br>🔑 Login: <b>${esc(r.login)}</b><br>🔒 Parol: <b>${esc(pw)}</b>`, { ok: 'Tushunarli' });
      } catch (e) { haptic('err'); toast(e.message, 'err'); }
    };
    $('[data-del]', md) && ($('[data-del]', md).onclick = async () => {
      if (!(await confirmBox(`${esc(d.full_name)} o'chirilsinmi?`, { ok: 'O\'chirish', danger: true }))) return;
      try { await api('drivers/' + d.id, 'DELETE'); list = list.filter((x) => x !== d); md.close(); toast('O\'chirildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    });
  }
  $('#main').innerHTML = `<button class="btn primary big-btn" id="addDr">➕ Haydovchi qo'shish</button>
    <div class="search">${icon('search')}<input class="input" id="q" placeholder="Ism, telefon yoki raqam…"></div><div id="list"></div>`;
  $('#addDr').onclick = () => form(null);
  $('#q').oninput = (e) => { q = e.target.value.toLowerCase().trim(); draw(); };
  draw();
};

// ====================== Mijozlar ======================
VIEW.clients = async function () {
  let list = await api('clients');
  let q = '';
  const draw = () => {
    const rows = list.filter((c) => !q || [c.full_name, c.phone, c.username].join(' ').toLowerCase().includes(q));
    $('#list').innerHTML = (rows.length ? rows.slice(0, 150).map((c) => `<div class="item ${c.blocked ? 'off' : ''}">
      <div class="hd"><b>${esc(c.full_name || 'Ro\'yxatdan o\'tmagan')}</b>${c.blocked ? '<span class="badge red">Bloklangan</span>' : `<span class="small faint">${ago(c.last_seen)}</span>`}</div>
      <div class="ln">📞 ${tel(c.phone)}${c.username ? ' · @' + esc(c.username) : ''}</div>
      <div class="ln">🚕 ${c.orders.done} safar / ${c.orders.total} buyurtma${c.home_note ? ' · 🏠 ' + esc(c.home_note) : ''}</div>
      <div class="acts">${c.home_lat != null ? `<a class="btn" target="_blank" href="https://yandex.uz/maps/?pt=${c.home_lng},${c.home_lat}&z=17&l=map">🏠 Uyi</a>` : ''}<button class="btn ${c.blocked ? '' : 'danger'}" data-block="${c.id}">${c.blocked ? 'Blokdan chiqarish' : 'Bloklash'}</button><button class="btn danger" data-cdel="${c.id}">🗑</button></div>
    </div>`).join('') : '<div class="empty-s"><span class="e">👥</span>Mijozlar topilmadi</div>') + (rows.length > 150 ? '<p class="note" style="text-align:center">Faqat birinchi 150 tasi ko\'rsatildi — qidiruvdan foydalaning</p>' : '');
    $$('[data-block]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => String(x.id) === b.dataset.block);
      try { await api('clients/' + c.id, 'PATCH', { blocked: !c.blocked }); c.blocked = !c.blocked; haptic('ok'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
    $$('[data-cdel]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => String(x.id) === b.dataset.cdel);
      const name = c.full_name || (c.username ? '@' + c.username : 'ID ' + c.id);
      if (!(await confirmBox(`<b>${esc(name)}</b> butunlay o'chirilsinmi?<br><br>Faqat shu mijozning ism, telefon, uy manzili, saqlangan joylari va ${c.orders.total} ta buyurtmasi o'chadi. Qaytarib bo'lmaydi.`, { ok: 'O\'chirish', danger: true }))) return;
      try { await api('clients/' + c.id, 'DELETE'); list = list.filter((x) => x !== c); haptic('ok'); toast(name + ' o\'chirildi'); draw(); } catch (e) { toast(e.message, 'err'); }
    }));
  };
  $('#main').innerHTML = `<div class="search">${icon('search')}<input class="input" id="q" placeholder="Ism yoki telefon…"></div><div class="note" style="margin:-4px 2px 10px">Jami: ${list.length} ta mijoz</div><div id="list"></div>`;
  $('#q').oninput = (e) => { q = e.target.value.toLowerCase().trim(); draw(); };
  draw();
};
