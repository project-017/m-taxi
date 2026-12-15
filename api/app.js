// Mijoz Telegram Mini App API — /api/app/*
// Har bir so'rov "X-Tg-Init" sarlavhasida Telegram initData bilan keladi va bot tokeni bilan tekshiriladi.
const { db, must, httpError, getSetting } = require('./_lib/db');
const { verifyInitData } = require('./_lib/tgauth');
const { handler, pathParts, body, num, str, quote, inRegion, roadKm, cleanPhone } = require('./_lib/util');
const {
  OPEN, refs, activePoints, detectRoute, etaMinutes, createOrder, cancelOrder, rateOrder, expireStale
} = require('./_lib/orders');

const CLIENT_COLS = 'id,username,full_name,phone,home_lat,home_lng,home_note,blocked,created_at';
const DRIVER_PUBLIC = 'full_name,car_model,car_color,car_number,phone,rating,lat,lng,location_at';
const point = (p, name) => {
  if (!p) return null;
  const lat = num(p.lat, name + ' (kenglik)', { min: -90, max: 90 });
  const lng = num(p.lng, name + ' (uzunlik)', { min: -180, max: 180 });
  if (!inRegion(lat, lng)) throw httpError(400, `${name} Qashqadaryo viloyatidan tashqarida`);
  return { lat, lng };
};
const registered = (c) => !!(c.full_name && c.phone && c.home_lat != null);

async function auth(req) {
  const bot = await getSetting('bot');
  if (!bot.token) throw httpError(503, 'Bot hali ulanmagan. Dispetcher bilan bog\'laning');
  const user = verifyInitData(req.headers['x-tg-init'] || '', bot.token);
  if (!user) throw httpError(401, 'Ilovani Telegram bot orqali qaytadan oching');
  let client = must(await db().from('clients').select(CLIENT_COLS).eq('id', user.id).maybeSingle());
  if (!client) {
    client = must(await db().from('clients').insert({ id: user.id, username: user.username || null, state: 'menu' }).select(CLIENT_COLS).single());
  } else {
    db().from('clients').update({ last_seen: new Date().toISOString(), username: user.username || null }).eq('id', user.id).then(() => {});
  }
  if (client.blocked) throw httpError(403, 'Hisobingiz bloklangan. Dispetcher bilan bog\'laning');
  return { client, user, bot };
}

// Atrofdagi bo'sh mashinalar (Yandex Go'dagidek xaritada ko'rinadi; shaxsiy ma'lumotsiz)
async function nearbyCars(pt) {
  if (!pt) return [];
  const cfg = await getSetting('dispatch');
  const fresh = new Date(Date.now() - cfg.location_fresh_minutes * 60000).toISOString();
  const rows = must(await db().from('drivers').select('lat,lng').eq('status', 'online').eq('blocked', false)
    .gt('location_at', fresh).not('lat', 'is', null).limit(300));
  return rows
    .filter((d) => roadKm(d, pt) < 20)
    .slice(0, 40)
    .map((d) => ({ lat: Math.round(d.lat * 1e4) / 1e4, lng: Math.round(d.lng * 1e4) / 1e4 }));
}

async function activeOrder(clientId) {
  const o = must(await db().from('orders').select(`*, drivers!orders_driver_id_fkey(${DRIVER_PUBLIC})`)
    .eq('client_id', clientId).in('status', OPEN).order('created_at', { ascending: false }).limit(1).maybeSingle());
  if (!o) return null;
  const driver = o.drivers || null;
  delete o.drivers;
  const pickup = { lat: o.pickup_lat, lng: o.pickup_lng };
  const out = { ...o, driver };
  if (driver && o.status === 'accepted') out.eta_min = etaMinutes(driver, pickup);
  if (o.status === 'searching') {
    const { count } = await db().from('order_offers').select('order_id', { count: 'exact', head: true }).eq('order_id', o.id).eq('rejected', false);
    out.offered = count || 0;
  }
  return out;
}

async function unrated(clientId) {
  const since = new Date(Date.now() - 6 * 3600e3).toISOString();
  return must(await db().from('orders').select('id,price,route_id,finished_at, drivers!orders_driver_id_fkey(full_name,car_number)')
    .eq('client_id', clientId).eq('status', 'done').is('rating', null).gt('finished_at', since)
    .order('finished_at', { ascending: false }).limit(1).maybeSingle());
}

module.exports = handler(async (req) => {
  const [a, b, c] = pathParts(req, '/api/app');
  const m = req.method;
  const { client, user, bot } = await auth(req);

  // Ilova ochilganda: profil, yo'nalishlar, bekatlar, faol buyurtma
  if (a === 'boot' && m === 'GET') {
    const [{ routes, places }, points, general, order, rate] = await Promise.all([
      refs(), activePoints(), getSetting('general'), activeOrder(client.id), unrated(client.id)
    ]);
    const home = client.home_lat != null ? { lat: client.home_lat, lng: client.home_lng } : null;
    return {
      client: { ...client, registered: registered(client) },
      tg: { first_name: user.first_name || '', last_name: user.last_name || '' },
      routes: routes.filter((r) => r.active), places, points, support: general,
      order, rate, cars: await nearbyCars(order ? null : home),
      bot: bot.username || null
    };
  }

  // Ro'yxatdan o'tish / profilni yangilash: ism, telefon, uy joylashuvi
  if (a === 'profile' && m === 'PUT') {
    const p = body(req);
    const patch = {};
    if (p.full_name !== undefined) {
      const name = str(p.full_name, 'Ism va familiya', { min: 3, max: 60 });
      if (!/\p{L}/u.test(name)) throw httpError(400, 'Ism va familiyani to\'g\'ri yozing');
      patch.full_name = name;
    }
    if (p.phone !== undefined) {
      const ph = cleanPhone(p.phone);
      if (ph.length !== 9) throw httpError(400, 'Telefon raqam noto\'g\'ri (masalan: 90 123 45 67)');
      patch.phone = ph;
    }
    if (p.home !== undefined) {
      const h = point(p.home, 'Uy joylashuvi');
      Object.assign(patch, { home_lat: h.lat, home_lng: h.lng, home_at: new Date().toISOString() });
    }
    if (p.home_note !== undefined) patch.home_note = String(p.home_note || '').trim().slice(0, 120);
    const merged = { ...client, ...patch };
    if (!merged.full_name || !merged.phone || merged.home_lat == null) throw httpError(400, 'Ism, telefon va uy joylashuvini to\'liq kiriting');
    const c2 = must(await db().from('clients').update({ ...patch, state: 'menu' }).eq('id', client.id).select(CLIENT_COLS).single());
    return { client: { ...c2, registered: registered(c2) } };
  }

  if (!registered(client)) throw httpError(428, 'Avval ro\'yxatdan o\'ting');

  // Narxni hisoblash: yo'nalish tanlangan bo'lsa shu bo'yicha, aks holda manzilga qarab aniqlanadi
  if ((a === 'quote' || (a === 'orders' && !b)) && m === 'POST') {
    const p = body(req);
    const pickup = point(p.pickup, 'Chiqish joyi');
    const dest = point(p.dest, 'Manzil');
    const { routes, places } = await refs();
    const route = p.route_id
      ? routes.find((r) => r.id === p.route_id && r.active)
      : detectRoute(routes, places, pickup, dest);
    if (!route) throw httpError(400, 'Bu yo\'nalishda hozircha xizmat ko\'rsatilmaydi. Pastdagi yo\'nalishlardan birini tanlang');
    if (a === 'quote') return { route_id: route.id, ...quote(route, places, pickup, dest) };
    const { order, sent } = await createOrder(client, {
      route, pax: p.pax, pickup, dest, pickup_name: p.pickup_name, dest_name: p.dest_name, comment: p.comment, source: 'app'
    });
    return { order, sent };
  }

  // Joriy holat (ilova har bir necha soniyada so'raydi)
  if (a === 'state' && m === 'GET') {
    await expireStale();
    const [order, rate] = await Promise.all([activeOrder(client.id), unrated(client.id)]);
    let cars = [];
    if (!order) {
      const lat = Number(req.query.lat), lng = Number(req.query.lng);
      const pt = Number.isFinite(lat) && Number.isFinite(lng) && inRegion(lat, lng) ? { lat, lng }
        : client.home_lat != null ? { lat: client.home_lat, lng: client.home_lng } : null;
      cars = await nearbyCars(pt);
    }
    return { order, rate, cars };
  }

  if (a === 'orders' && b && m === 'POST') {
    const id = Number(b);
    const o = must(await db().from('orders').select('id,client_id').eq('id', id).maybeSingle());
    if (!o || String(o.client_id) !== String(client.id)) throw httpError(404, 'Buyurtma topilmadi');
    if (c === 'cancel') { await cancelOrder(id, 'client'); return { ok: true }; }
    if (c === 'rate') { await rateOrder(client.id, id, Number(body(req).rating)); return { ok: true }; }
  }

  if (a === 'history' && m === 'GET') {
    return must(await db().from('orders')
      .select('id,route_id,status,price,passengers,distance_km,pickup_name,dest_name,created_at,finished_at,rating, drivers!orders_driver_id_fkey(full_name,car_number)')
      .eq('client_id', client.id).order('created_at', { ascending: false }).limit(30));
  }

  throw httpError(404, 'Topilmadi');
});
