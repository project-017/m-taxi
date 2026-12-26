// Admin sayti API — /api/admin/*
const crypto = require('crypto');
const { db, must, httpError, getSetting, setSetting, invalidate } = require('./_lib/db');
const { sign, requireRole, hashPassword, checkPassword, safeEqual } = require('./_lib/auth');
const { tg } = require('./_lib/telegram');
const { dayStartTashkent, handler, pathParts, body, num, str, cleanPhone, inRegion } = require('./_lib/util');
const { OPEN, refs, cancelOrder, expireStale } = require('./_lib/orders');
const { verifyInitData } = require('./_lib/tgauth');
const { getAdminBot, isAdmin, setupAdminBot, createInvite, removeAdmin } = require('./_lib/adminbot');

const DRIVER_COLS = 'id,full_name,phone,login,car_model,car_color,car_number,seats,status,route_ids,lat,lng,location_at,subscription_until,blocked,rating,trips,note,created_at';
const now = () => new Date().toISOString();

function driverFields(p, { partial }) {
  const out = {};
  const set = (k, fn) => { if (!partial || p[k] !== undefined) out[k] = fn(p[k]); };
  set('full_name', (v) => str(v, 'F.I.Sh.', { min: 3, max: 80 }));
  set('phone', (v) => { const ph = cleanPhone(v); if (ph.length !== 9) throw httpError(400, 'Telefon raqam noto\'g\'ri (9 raqam)'); return ph; });
  set('login', (v) => { const l = str(v, 'Login', { min: 3, max: 32 }).toLowerCase(); if (!/^[a-z0-9_.]+$/.test(l)) throw httpError(400, 'Login faqat lotin harflari, raqam, _ va . dan iborat bo\'lsin'); return l; });
  set('car_model', (v) => str(v, 'Mashina modeli', { max: 60 }));
  set('car_color', (v) => String(v || '').trim().slice(0, 30));
  set('car_number', (v) => str(v, 'Davlat raqami', { max: 20 }).toUpperCase());
  set('seats', (v) => num(v ?? 4, 'O\'rinlar soni', { min: 1, max: 20 }));
  set('note', (v) => String(v || '').slice(0, 300));
  if (p.route_ids !== undefined) out.route_ids = Array.isArray(p.route_ids) ? p.route_ids.map(String) : [];
  if (p.blocked !== undefined) out.blocked = !!p.blocked;
  if (p.password) {
    if (String(p.password).length < 4) throw httpError(400, 'Parol kamida 4 belgidan iborat bo\'lsin');
    out.password_hash = hashPassword(p.password);
  }
  return out;
}

const POINT_KINDS = ['bekat', 'manzil', 'bozor', 'shifoxona', 'maktab', 'boshqa'];
function pointFields(p, places) {
  const lat = num(p.lat, 'Kenglik', { min: -90, max: 90 }), lng = num(p.lng, 'Uzunlik', { min: -180, max: 180 });
  if (!inRegion(lat, lng)) throw httpError(400, 'Nuqta Qashqadaryo viloyatidan tashqarida');
  const kind = POINT_KINDS.includes(p.kind) ? p.kind : 'bekat';
  const place_id = places.some((x) => x.id === p.place_id) ? p.place_id : null;
  return { name: str(p.name, 'Nomi', { min: 2, max: 60 }), kind, place_id, lat, lng, note: String(p.note || '').trim().slice(0, 200), active: p.active !== false };
}

// Botni sozlash: webhook, buyruqlar, tavsif va Mini App menyu tugmasi
// Bot profilidagi matnlar: «Bu bot nima qila oladi?» (start bosishdan oldin) va qisqa tavsif
const BOT_DESCRIPTION = [
  '🚕 Mudin M-Taksi — qishlog\'imizning o\'z taksisi!',
  '',
  '📍 Xaritada joyingizni belgilang — eng yaqin haydovchi bir necha daqiqada eshigingiz oldida.',
  '🗺 Mashina qayerdaligini jonli kuzating, narxni oldindan biling.',
  '🕐 Oldindan buyurtma · 📦 Pochta yuborish · 👤 Yaqinlaringizga taksi',
  '🛣 Mudin ichida · Qarshi · Koson',
  '',
  '👇 «Boshlash»ni bosing — 30 soniyada birinchi safarga tayyor!'
].join('\n');
const BOT_SHORT = '🚕 Mudin · Qarshi · Koson taksisi. Xaritada chaqiring, mashinani jonli kuzating!';

async function setupBot(token, req, keep = {}) {
  const info = await tg(token, 'getMe');
  const base = (process.env.PUBLIC_URL || `https://${req.headers['x-forwarded-host'] || req.headers.host}`).replace(/\/$/, '');
  const secret = keep.secret || crypto.randomBytes(24).toString('hex');
  const app_url = base + '/app/';
  await tg(token, 'setWebhook', { url: base + '/api/bot', secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: !keep.secret });
  await tg(token, 'setChatMenuButton', { menu_button: { type: 'web_app', text: '🚕 Taksi', web_app: { url: app_url } } }).catch(() => {});
  await tg(token, 'setMyCommands', { commands: [{ command: 'start', description: 'Taksi chaqirish' }, { command: 'orders', description: 'Buyurtmalarim' }, { command: 'invite', description: 'Do\'st taklif qilish — bonus oling' }] }).catch(() => {});
  await tg(token, 'setMyDescription', { description: BOT_DESCRIPTION }).catch(() => {});
  await tg(token, 'setMyShortDescription', { short_description: BOT_SHORT }).catch(() => {});
  return setSetting('bot', { token, secret, app_url, username: info.username, name: info.first_name, connected_at: keep.connected_at || now() });
}

// ---------------- Admin hisobi ----------------
// Admin login/paroli bazada (settings.admin) saqlanadi; u yo'q bo'lsa — Vercel'dagi ADMIN_LOGIN / ADMIN_PASSWORD.
// "v" — hisob versiyasi: parol o'zgarsa eski kirish tokenlari bekor bo'ladi.
async function adminAccount() {
  const s = await getSetting('admin');
  if (s && s.login && s.password_hash) return { source: 'db', login: s.login, hash: s.password_hash, v: s.v || 1, changed_at: s.changed_at };
  const P = process.env.ADMIN_PASSWORD;
  if (!P) throw httpError(500, 'Vercel sozlamalarida ADMIN_PASSWORD o\'rnatilmagan');
  return { source: 'env', login: process.env.ADMIN_LOGIN || 'admin', password: P, v: 0 };
}
function adminPasswordOk(acc, password) {
  return acc.source === 'db' ? checkPassword(String(password || ''), acc.hash) : safeEqual(String(password || ''), acc.password);
}
async function requirePassword(acc, password) {
  if (!password) throw httpError(400, 'Tasdiqlash uchun joriy parolni kiriting');
  if (!adminPasswordOk(acc, password)) throw httpError(403, 'Joriy parol noto\'g\'ri');
}
const DONE_STATUSES = ['done', 'cancelled', 'expired'];
async function counted(q) { const r = await q; must(r); return r.count ?? 0; }

module.exports = handler(async (req) => {
  const [a, b, c] = pathParts(req, '/api/admin');
  const m = req.method;

  if (a === 'login' && m === 'POST') {
    const { login, password } = body(req);
    const acc = await adminAccount();
    const loginOk = safeEqual(String(login || '').trim().toLowerCase(), acc.login.toLowerCase());
    const passOk = adminPasswordOk(acc, password);
    if (!loginOk || !passOk) throw httpError(401, 'Login yoki parol noto\'g\'ri');
    return { token: sign({ role: 'admin', v: acc.v }, 60 * 60 * 24 * 7) };
  }

  // Admin Mini App: Telegram initData admin bot tokeni bilan tekshiriladi, foydalanuvchi adminlar ro'yxatida bo'lsa kiradi
  if (a === 'tg-login' && m === 'POST') {
    const cfg = await getAdminBot();
    if (!cfg.token) throw httpError(503, 'Admin bot ulanmagan');
    const user = verifyInitData(String(body(req).initData || ''), cfg.token, 86400);
    if (!user) throw httpError(401, 'Panelni admin bot orqali qayta oching');
    if (!isAdmin(cfg, user.id)) throw httpError(403, 'Sizda administrator huquqi yo\'q');
    const acc = await adminAccount();
    return { token: sign({ role: 'admin', v: acc.v, tg: user.id }, 60 * 60 * 24), name: user.first_name || '' };
  }

  const me = requireRole(req, 'admin');
  // Admin biror narsani o'zgartirsa, shu nusxadagi kesh tozalanadi
  if (m !== 'GET') invalidate();
  const acc = await adminAccount();
  if ((me.v || 0) !== acc.v) throw httpError(401, 'Admin paroli o\'zgargan — qaytadan kiring');

  // ---------------- Admin sozlamalari: login/parol ----------------
  if (a === 'account' && !b) {
    if (m === 'GET') return { login: acc.login, source: acc.source, changed_at: acc.changed_at || null };
    if (m === 'PUT') {
      const p = body(req);
      await requirePassword(acc, p.current_password);
      const login = str(p.login, 'Login', { min: 3, max: 32 }).toLowerCase();
      if (!/^[a-z0-9_.]+$/.test(login)) throw httpError(400, 'Login faqat lotin harflari, raqam, _ va . dan iborat bo\'lsin');
      const np = String(p.new_password || '');
      if (np && np.length < 6) throw httpError(400, 'Yangi parol kamida 6 belgidan iborat bo\'lsin');
      if (np && np !== String(p.new_password2 || '')) throw httpError(400, 'Yangi parollar bir xil emas');
      const hash = np ? hashPassword(np) : (acc.source === 'db' ? acc.hash : hashPassword(acc.password));
      const v = acc.v + 1;
      await setSetting('admin', { login, password_hash: hash, v, changed_at: new Date().toISOString() });
      return { ok: true, login, token: sign({ role: 'admin', v }, 60 * 60 * 24 * 7) };
    }
  }

  // ---------------- Tarixni tozalash ----------------
  // Barcha tarix: yakunlangan/bekor qilingan buyurtmalar (haydovchi va mijozlar safarlari), takliflar,
  // abonent to'lovlari. Haydovchilar, mijozlar, bekatlar va sozlamalar o'chirilmaydi.
  // Hozir davom etayotgan buyurtmalarga tegilmaydi.
  if (a === 'history' && b === 'clear' && m === 'POST') {
    await requirePassword(acc, body(req).password);
    const orders = await counted(db().from('orders').delete({ count: 'exact' }).in('status', DONE_STATUSES));
    const payments = await counted(db().from('subscription_payments').delete({ count: 'exact' }).gt('id', 0));
    must(await db().from('drivers').update({ trips: 0, rating: 5 }).not('id', 'is', null));
    return { ok: true, orders, payments };
  }

  // Bitta haydovchining tarixi: uning yakunlangan/bekor qilingan safarlari va abonent to'lovlari
  if (a === 'drivers' && b && c === 'clear-history' && m === 'POST') {
    await requirePassword(acc, body(req).password);
    const d = must(await db().from('drivers').select('id,full_name').eq('id', b).maybeSingle());
    if (!d) throw httpError(404, 'Haydovchi topilmadi');
    const orders = await counted(db().from('orders').delete({ count: 'exact' }).eq('driver_id', b).in('status', DONE_STATUSES));
    const payments = await counted(db().from('subscription_payments').delete({ count: 'exact' }).eq('driver_id', b));
    must(await db().from('drivers').update({ trips: 0, rating: 5 }).eq('id', b));
    return { ok: true, driver: d.full_name, orders, payments };
  }

  // ---------------- Bosh sahifa statistikasi ----------------
  if (a === 'stats' && m === 'GET') {
    const today = dayStartTashkent(), week = dayStartTashkent(6), month = dayStartTashkent(29);
    const [drivers, clientsCount, orders, pays, { routes }] = await Promise.all([
      db().from('drivers').select('id,status,subscription_until,blocked'),
      db().from('clients').select('id', { count: 'exact', head: true }),
      db().from('orders').select('id,status,price,route_id,created_at,finished_at').gte('created_at', week),
      db().from('subscription_payments').select('amount,created_at').gte('created_at', month),
      refs()
    ]);
    const ds = must(drivers), os = must(orders), ps = must(pays);
    const t = Date.now();
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const from = dayStartTashkent(i), to = i ? dayStartTashkent(i - 1) : '9999';
      const done = os.filter((o) => o.status === 'done' && o.finished_at >= from && o.finished_at < to);
      days.push({ day: from, trips: done.length, sum: done.reduce((s, o) => s + o.price, 0) });
    }
    const todayOrders = os.filter((o) => o.created_at >= today);
    return {
      drivers: {
        total: ds.length,
        online: ds.filter((d) => d.status === 'online').length,
        busy: ds.filter((d) => d.status === 'busy').length,
        expired: ds.filter((d) => !d.blocked && (!d.subscription_until || new Date(d.subscription_until) < t)).length
      },
      clients: clientsCount.count || 0,
      today: {
        orders: todayOrders.length,
        done: todayOrders.filter((o) => o.status === 'done').length,
        cancelled: todayOrders.filter((o) => ['cancelled', 'expired'].includes(o.status)).length,
        sum: todayOrders.filter((o) => o.status === 'done').reduce((s, o) => s + o.price, 0)
      },
      active: os.filter((o) => OPEN.includes(o.status)).length,
      subscriptionMonth: ps.reduce((s, p) => s + p.amount, 0),
      byRoute: routes.map((r) => ({ id: r.id, name: r.name, trips: os.filter((o) => o.route_id === r.id && o.status === 'done').length })),
      days
    };
  }

  // ---------------- Taksilar (haydovchilar) ----------------
  if (a === 'drivers') {
    if (!b && m === 'GET') return must(await db().from('drivers').select(DRIVER_COLS).order('created_at', { ascending: false }));
    if (!b && m === 'POST') {
      const p = body(req);
      if (!p.password) throw httpError(400, 'Parol kiriting');
      const f = driverFields(p, { partial: false });
      const sub = await getSetting('subscription');
      f.subscription_until = new Date(Date.now() + (sub.trial_days || 0) * 86400e3).toISOString();
      const exists = must(await db().from('drivers').select('id').eq('login', f.login).maybeSingle());
      if (exists) throw httpError(400, 'Bu login band. Boshqa login tanlang');
      return must(await db().from('drivers').insert(f).select(DRIVER_COLS).single());
    }
    if (b && m === 'PATCH') {
      const f = driverFields(body(req), { partial: true });
      if (f.login) {
        const exists = must(await db().from('drivers').select('id').eq('login', f.login).neq('id', b).maybeSingle());
        if (exists) throw httpError(400, 'Bu login band');
      }
      if (f.blocked) {
        const cur = must(await db().from('drivers').select('status').eq('id', b).single());
        if (cur.status === 'busy') throw httpError(400, 'Haydovchi hozir buyurtmada. Buyurtma tugagach bloklang');
        f.status = 'offline';
      }
      return must(await db().from('drivers').update(f).eq('id', b).select(DRIVER_COLS).single());
    }
    if (b && m === 'DELETE') {
      const cur = must(await db().from('drivers').select('status').eq('id', b).maybeSingle());
      if (!cur) throw httpError(404, 'Haydovchi topilmadi');
      if (cur.status === 'busy') throw httpError(400, 'Haydovchi hozir buyurtmada');
      must(await db().from('drivers').delete().eq('id', b));
      return { ok: true };
    }
  }

  // ---------------- Buyurtmalar ----------------
  if (a === 'orders') {
    if (!b && m === 'GET') {
      const st = req.query.status;
      if (st === 'active' || st === 'scheduled') await expireStale();
      let q = db().from('orders').select('*, clients(full_name, phone, username), drivers!orders_driver_id_fkey(full_name, car_number, phone)').order('created_at', { ascending: false }).limit(300);
      if (st === 'active') q = q.in('status', OPEN);
      else if (st === 'scheduled') q = db().from('orders').select('*, clients(full_name, phone, username)').eq('status', 'scheduled').order('scheduled_at').limit(300);
      else if (st === 'low') q = q.not('rating', 'is', null).lte('rating', 3);
      else if (st === 'sos') q = q.not('sos_at', 'is', null);
      else if (st) q = q.eq('status', st);
      return must(await q);
    }
    if (b && c === 'cancel' && m === 'POST') return cancelOrder(Number(b), 'admin');
    if (b && c === 'sos-resolve' && m === 'POST') {
      return must(await db().from('orders').update({ sos_resolved_at: now() }).eq('id', Number(b)).select('id').single());
    }
  }

  // Favqulodda signallar (SOS) — admin sayti har necha soniyada so'raydi
  if (a === 'alerts' && m === 'GET') {
    return must(await db().from('orders')
      .select('id, status, route_id, sos_at, pickup_lat, pickup_lng, clients(full_name, phone), drivers!orders_driver_id_fkey(full_name, car_number, phone, lat, lng)')
      .not('sos_at', 'is', null).is('sos_resolved_at', null).order('sos_at', { ascending: false }).limit(20));
  }

  // ---------------- Admin Telegram boti ----------------
  if (a === 'adminbot') {
    if (!b && m === 'GET') {
      const cfg = await getAdminBot();
      return { connected: !!cfg.token, username: cfg.username || null, admins: cfg.admins, notify: cfg.notify, me: me.tg || null };
    }
    if (!b && m === 'PUT') { const r = await setupAdminBot(body(req).token, req); return { connected: true, username: r.username }; }
    if (b === 'invite' && m === 'POST') return createInvite();
    if (b === 'notify' && m === 'PUT') {
      const p = body(req), cfg = await getAdminBot();
      const notify = { orders: p.orders !== false, sos: p.sos !== false, expired: p.expired !== false };
      await setSetting('admin_bot', { ...cfg, notify });
      return notify;
    }
    if (b === 'admins' && c && m === 'DELETE') { await removeAdmin(c); return { ok: true }; }
  }

  // ---------------- Promokodlar ----------------
  // ---------------- Do'stni taklif qilish ----------------
  if (a === 'referral') {
    if (m === 'PUT') {
      const p = body(req);
      return setSetting('referral', {
        enabled: !!p.enabled,
        friend_amount: num(p.friend_amount || 0, 'Do\'st uchun chegirma', { max: 1e6 }),
        inviter_amount: num(p.inviter_amount || 0, 'Taklif qilgan uchun bonus', { max: 1e6 }),
        days: num(p.days || 30, 'Amal qilish muddati', { min: 1, max: 365 })
      });
    }
    if (m === 'GET') {
      const [cfg, refs, bonus] = await Promise.all([
        getSetting('referral'),
        db().from('clients').select('id,full_name,phone,referred_by,ref_rewarded,created_at').not('referred_by', 'is', null).order('created_at', { ascending: false }).limit(5000).then(must),
        db().from('promos').select('code,client_id,amount').not('client_id', 'is', null).then(must)
      ]);
      const codes = bonus.map((x) => x.code);
      const used = codes.length ? must(await db().from('orders').select('promo_code,discount').in('promo_code', codes).not('status', 'in', '(cancelled,expired)')) : [];
      const by = {};
      for (const c of refs) { by[c.referred_by] ||= { invited: 0, rewarded: 0 }; by[c.referred_by].invited++; if (c.ref_rewarded) by[c.referred_by].rewarded++; }
      const topIds = Object.entries(by).sort((x, y) => y[1].rewarded - x[1].rewarded || y[1].invited - x[1].invited).slice(0, 20).map(([id]) => Number(id));
      const names = topIds.length ? must(await db().from('clients').select('id,full_name,phone').in('id', topIds)) : [];
      return {
        settings: cfg,
        totals: { invited: refs.length, rewarded: refs.filter((c) => c.ref_rewarded).length, codes: bonus.length, used: used.length, spent: used.reduce((t, o) => t + (o.discount || 0), 0) },
        top: topIds.map((id) => ({ ...(names.find((n) => Number(n.id) === id) || { id }), ...by[id] }))
      };
    }
  }

  if (a === 'promos') {
    const fields = (p, partial) => {
      const out = {};
      if (!partial || p.amount !== undefined) out.amount = num(p.amount || 0, 'Chegirma summasi', { max: 1e6 });
      if (!partial || p.percent !== undefined) out.percent = num(p.percent || 0, 'Chegirma foizi', { max: 100 });
      if (!partial || p.max_uses !== undefined) out.max_uses = p.max_uses === '' || p.max_uses == null ? null : num(p.max_uses, 'Jami foydalanish', { min: 1, max: 1e6 });
      if (!partial || p.per_client !== undefined) out.per_client = num(p.per_client || 1, 'Bitta mijoz uchun', { min: 1, max: 100 });
      if (!partial || p.expires_at !== undefined) {
        const d = p.expires_at ? new Date(p.expires_at) : null;
        if (d && isNaN(d)) throw httpError(400, 'Muddat noto\'g\'ri');
        out.expires_at = d ? d.toISOString() : null;
      }
      if (p.active !== undefined) out.active = !!p.active;
      if (p.note !== undefined) out.note = String(p.note || '').trim().slice(0, 120);
      if (!partial && !out.amount && !out.percent) throw httpError(400, 'Chegirma summasi yoki foizini kiriting');
      return out;
    };
    if (!b && m === 'GET') {
      const [list, used] = await Promise.all([
        db().from('promos').select('*').is('client_id', null).order('created_at', { ascending: false }),
        db().from('orders').select('promo_code, discount, status').not('promo_code', 'is', null).limit(20000)
      ]);
      const cnt = {};
      for (const o of must(used)) {
        if (['cancelled', 'expired'].includes(o.status)) continue;
        cnt[o.promo_code] ||= { uses: 0, total: 0 };
        cnt[o.promo_code].uses++; cnt[o.promo_code].total += o.discount;
      }
      return must(list).map((p) => ({ ...p, ...(cnt[p.code] || { uses: 0, total: 0 }) }));
    }
    if (!b && m === 'POST') {
      const p = body(req);
      const code = String(p.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw httpError(400, 'Promokod 3–20 ta lotin harfi yoki raqamdan iborat bo\'lsin');
      return must(await db().from('promos').insert({ code, ...fields(p, false) }).select('*').single());
    }
    if (b && m === 'PATCH') return must(await db().from('promos').update(fields(body(req), true)).eq('code', b).select('*').single());
    if (b && m === 'DELETE') { must(await db().from('promos').delete().eq('code', b)); return { ok: true }; }
  }

  // ---------------- Mijozlar ----------------
  if (a === 'clients') {
    if (!b && m === 'GET') {
      const [cl, os] = await Promise.all([
        db().from('clients').select('id,username,full_name,phone,home_lat,home_lng,home_note,blocked,created_at,last_seen').order('created_at', { ascending: false }).limit(1000),
        db().from('orders').select('client_id,status').limit(10000)
      ]);
      const cnt = {};
      for (const o of must(os)) {
        cnt[o.client_id] ||= { total: 0, done: 0 };
        cnt[o.client_id].total++;
        if (o.status === 'done') cnt[o.client_id].done++;
      }
      return must(cl).map((x) => ({ ...x, orders: cnt[x.id] || { total: 0, done: 0 } }));
    }
    if (b && m === 'PATCH') return must(await db().from('clients').update({ blocked: !!body(req).blocked }).eq('id', b).select('id,blocked').single());
    // Mijozni butunlay o'chirish: profil, uy manzili, saqlangan joylar, buyurtmalar tarixi
    // (buyurtmalar, xabarlar va takliflar bazada "on delete cascade" bilan birga o'chadi) va shaxsiy promokodlar.
    // Faqat shu bitta mijozning (id bo'yicha) ma'lumotlari o'chadi.
    if (b && m === 'DELETE') {
      const id = Number(b);
      if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Mijoz ID noto\'g\'ri');
      const c = must(await db().from('clients').select('id,full_name').eq('id', id).maybeSingle());
      if (!c) throw httpError(404, 'Mijoz topilmadi');
      const active = must(await db().from('orders').select('id').eq('client_id', id).in('status', OPEN).limit(1));
      if (active.length) throw httpError(409, `Mijozning faol buyurtmasi bor (#${active[0].id}). Avval uni bekor qiling`);
      const { count: orders } = await db().from('orders').select('id', { count: 'exact', head: true }).eq('client_id', id);
      must(await db().from('promos').delete().eq('client_id', id));
      // Bu mijoz taklif qilgan, lekin hali bonus berilmagan do'stlar — bonus o'chirilgan hisobga yuborilmasin
      must(await db().from('clients').update({ referred_by: null }).eq('referred_by', id).eq('ref_rewarded', false));
      must(await db().from('clients').delete().eq('id', id));
      return { ok: true, name: c.full_name, orders: orders || 0 };
    }
  }

  // ---------------- Masofa narxlari (yo'nalishlar va nuqtalar) ----------------
  // Qaytish bekatlari navbati
  // Bildirishnomalar holati: nechta haydovchi yoqqan
  if (a === 'push' && m === 'GET') {
    await require('./_lib/push').publicKey();
    const subs = must(await db().from('push_subs').select('driver_id'));
    return { ready: true, drivers: new Set(subs.map((x) => x.driver_id)).size, devices: subs.length };
  }

  if (a === 'queues') {
    const Q = require('./_lib/queue');
    if (m === 'GET') return Q.adminQueues();
    if (m === 'DELETE' && b) return Q.adminRemove(Number(b));
  }

  if (a === 'routes') {
    if (m === 'GET') return { ...(await refs()), dispatch: await getSetting('dispatch'), waiting: await getSetting('waiting') };
    if (m === 'PUT') {
      const p = body(req);
      for (const r of p.routes || []) {
        must(await db().from('routes').update({
          base_price: num(r.base_price, 'Boshlang\'ich narx', { max: 10e6 }),
          per_km: num(r.per_km, 'Km narxi', { max: 1e6 }),
          min_price: num(r.min_price, 'Eng kam narx', { max: 10e6 }),
          active: !!r.active,
          ...('queue_point_id' in r ? { queue_point_id: r.queue_point_id ? Number(r.queue_point_id) : null } : {})
        }).eq('id', r.id));
      }
      for (const pl of p.places || []) {
        must(await db().from('places').update({
          lat: num(pl.lat, 'Kenglik', { min: 37, max: 40 }), lng: num(pl.lng, 'Uzunlik', { min: 64, max: 68 })
        }).eq('id', pl.id));
      }
      if (p.dispatch) {
        const d = p.dispatch;
        await setSetting('dispatch', {
          radius_km: num(d.radius_km ?? 8, 'Qidiruv radiusi', { min: 0.5, max: 100 }),
          nearest_count: num(d.nearest_count, 'Haydovchilar soni', { min: 1, max: 50 }),
          open_after_seconds: num(d.open_after_seconds, 'Kutish vaqti', { min: 0, max: 3600 }),
          expire_minutes: num(d.expire_minutes, 'Buyurtma muddati', { min: 3, max: 240 }),
          location_fresh_minutes: num(d.location_fresh_minutes, 'Joylashuv yangiligi', { min: 1, max: 1440 })
        });
      }
      if (p.waiting) {
        await setSetting('waiting', {
          free_min: num(p.waiting.free_min ?? 3, 'Bepul kutish', { max: 60 }),
          per_min: num(p.waiting.per_min ?? 0, 'Kutish narxi', { max: 100000 })
        });
      }
      return { ...(await refs()), dispatch: await getSetting('dispatch'), waiting: await getSetting('waiting') };
    }
  }

  // ---------------- Abonent taksi ----------------
  if (a === 'subscription') {
    if (!b && m === 'GET') {
      const [settings, payments, drivers] = await Promise.all([
        getSetting('subscription'),
        db().from('subscription_payments').select('*, drivers(full_name, car_number)').order('created_at', { ascending: false }).limit(200),
        db().from('drivers').select('id,full_name,car_number,phone,subscription_until,blocked,status').order('subscription_until', { ascending: true, nullsFirst: true })
      ]);
      return { settings, payments: must(payments), drivers: must(drivers), monthStart: dayStartTashkent(29) };
    }
    if (!b && m === 'PUT') {
      const p = body(req);
      const plans = (p.plans || []).map((x, i) => ({
        id: String(x.id || 'plan' + i).replace(/[^a-z0-9_]/gi, '').slice(0, 20) || 'plan' + i,
        name: str(x.name, 'Tarif nomi', { max: 40 }),
        days: num(x.days, 'Kunlar soni', { min: 1, max: 366 }),
        price: num(x.price, 'Narx', { max: 10e6 })
      }));
      if (!plans.length) throw httpError(400, 'Kamida bitta abonent tarifi bo\'lishi kerak');
      return setSetting('subscription', { trial_days: num(p.trial_days, 'Sinov kunlari', { max: 60 }), plans });
    }
    if (b === 'pay' && m === 'POST') {
      const p = body(req);
      const settings = await getSetting('subscription');
      const plan = settings.plans.find((x) => x.id === p.plan_id);
      if (!plan) throw httpError(400, 'Tarif topilmadi');
      const d = must(await db().from('drivers').select('id,subscription_until').eq('id', p.driver_id).maybeSingle());
      if (!d) throw httpError(404, 'Haydovchi topilmadi');
      const start = d.subscription_until && new Date(d.subscription_until) > new Date() ? new Date(d.subscription_until) : new Date();
      const end = new Date(start.getTime() + plan.days * 86400e3);
      const amount = p.amount !== undefined && p.amount !== '' ? num(p.amount, 'Summa', { max: 10e6 }) : plan.price;
      must(await db().from('subscription_payments').insert({
        driver_id: d.id, plan_name: plan.name, amount, days: plan.days, period_from: start.toISOString(), period_to: end.toISOString()
      }));
      must(await db().from('drivers').update({ subscription_until: end.toISOString() }).eq('id', d.id));
      return { subscription_until: end.toISOString() };
    }
  }

  // ---------------- Mijoz boti ----------------
  if (a === 'bot') {
    const bot = await getSetting('bot');
    if (!b && m === 'GET') {
      const general = await getSetting('general');
      let webhook = null;
      if (bot.token) webhook = await tg(bot.token, 'getWebhookInfo').catch((e) => ({ error: e.message }));
      return {
        connected: !!bot.token, username: bot.username, name: bot.name, connected_at: bot.connected_at, app_url: bot.app_url || null,
        token_hint: bot.token ? bot.token.slice(0, 6) + '…' + bot.token.slice(-4) : null,
        webhook, general
      };
    }
    if (!b && m === 'PUT') {
      const token = str(body(req).token, 'Bot tokeni', { min: 20, max: 100 });
      if (!/^\d+:[\w-]+$/.test(token)) throw httpError(400, 'Token formati noto\'g\'ri. BotFather bergan tokenni to\'liq nusxalang');
      const saved = await setupBot(token, req);
      return { ok: true, username: saved.username };
    }
    // Webhook va Mini App tugmasini qayta sozlash (sayt manzili o'zgarganda)
    if (b === 'setup' && m === 'POST') {
      if (!bot.token) throw httpError(400, 'Avval bot tokenini ulang');
      const saved = await setupBot(bot.token, req, bot);
      return { ok: true, username: saved.username, app_url: saved.app_url };
    }
    if (!b && m === 'DELETE') {
      if (bot.token) await tg(bot.token, 'deleteWebhook').catch(() => {});
      await setSetting('bot', {});
      return { ok: true };
    }
    if (b === 'general' && m === 'PUT') {
      const p = body(req);
      return setSetting('general', { support_phone: cleanPhone(p.support_phone), support_username: String(p.support_username || '').replace('@', '').trim().slice(0, 40) });
    }
    if (b === 'broadcast' && m === 'POST') {
      if (!bot.token) throw httpError(400, 'Avval bot tokenini ulang');
      const text = str(body(req).text, 'Xabar matni', { max: 3500 });
      const clients = must(await db().from('clients').select('id').eq('blocked', false).limit(5000));
      let sent = 0, failed = 0;
      for (let i = 0; i < clients.length; i += 25) {
        const batch = clients.slice(i, i + 25);
        const res = await Promise.allSettled(batch.map((x) => tg(bot.token, 'sendMessage', { chat_id: x.id, text: '📢 ' + text })));
        res.forEach((r) => (r.status === 'fulfilled' ? sent++ : failed++));
        if (i + 25 < clients.length) await new Promise((r) => setTimeout(r, 1100)); // Telegram cheklovi ~30 xabar/soniya
      }
      return { sent, failed };
    }
  }

  // ---------------- Jonli xarita ----------------
  if (a === 'map' && m === 'GET') {
    const [drivers, orders, homes, points] = await Promise.all([
      db().from('drivers').select('id,full_name,car_number,car_model,status,lat,lng,location_at').neq('status', 'offline').not('lat', 'is', null),
      db().from('orders').select('id,status,route_id,pickup_lat,pickup_lng,dest_lat,dest_lng,pickup_name,dest_name,price,passengers,created_at,driver_id').in('status', OPEN),
      db().from('clients').select('id,full_name,phone,home_lat,home_lng,home_note').not('home_lat', 'is', null).limit(10000),
      db().from('points').select('*').order('name')
    ]);
    return {
      drivers: must(drivers), orders: must(orders), points: must(points),
      homes: must(homes).map((h) => ({ id: h.id, name: h.full_name || 'Mijoz', phone: h.phone, lat: h.home_lat, lng: h.home_lng, note: h.home_note }))
    };
  }

  // ---------------- Bekatlar va manzillar (xaritadan belgilanadi) ----------------
  if (a === 'points') {
    const { places } = await refs();
    if (!b && m === 'GET') return must(await db().from('points').select('*').order('name'));
    if (!b && m === 'POST') return must(await db().from('points').insert(pointFields(body(req), places)).select('*').single());
    if (b && m === 'PUT') {
      const row = must(await db().from('points').update(pointFields(body(req), places)).eq('id', b).select('*').maybeSingle());
      if (!row) throw httpError(404, 'Nuqta topilmadi');
      return row;
    }
    if (b && m === 'DELETE') { must(await db().from('points').delete().eq('id', b)); return { ok: true }; }
  }

  throw httpError(404, 'Topilmadi');
});
