// Haydovchi sayti API — /api/driver/*
const { rewardInviter } = require('./_lib/referral');
const { db, must, httpError, getSetting } = require('./_lib/db');
const { sign, requireRole, checkPassword } = require('./_lib/auth');
const { dayStartTashkent, handler, pathParts, body, roadKm, num, inRegion } = require('./_lib/util');
const Q = require('./_lib/queue');
const { ACTIVE, refs, activePoints, expireStale, notifyClient, dispatchOrder, waitFee, orderMessages, postMessage } = require('./_lib/orders');

const now = () => new Date().toISOString();
const PUBLIC = 'id,full_name,phone,login,car_model,car_color,car_number,seats,status,route_ids,lat,lng,location_at,subscription_until,blocked,rating,trips';
const subActive = (d) => d.subscription_until && new Date(d.subscription_until) > new Date();

async function me(id) {
  const d = must(await db().from('drivers').select(PUBLIC).eq('id', id).maybeSingle());
  if (!d) throw httpError(401, 'Hisob topilmadi. Qaytadan kiring');
  if (d.blocked) throw httpError(403, 'Hisobingiz bloklangan. Dispetcher bilan bog\'laning');
  return d;
}

async function currentOrder(driverId) {
  return must(await db().from('orders').select('*, clients(full_name, phone, username, home_lat, home_lng, home_note)')
    .eq('driver_id', driverId).in('status', ACTIVE).is('queue_id', null).order('accepted_at', { ascending: false }).limit(1).maybeSingle());
}

async function offersFor(d, inQueue) {
  if (inQueue || d.status !== 'online' || !subActive(d) || !d.route_ids.length) return [];
  const cfg = await getSetting('dispatch');
  const since = new Date(Date.now() - cfg.expire_minutes * 60000).toISOString();
  const [orders, mine] = await Promise.all([
    db().from('orders').select('*, clients(full_name, home_lat, home_lng, home_note)').eq('status', 'searching').in('route_id', d.route_ids).gt('created_at', since).order('created_at'),
    db().from('order_offers').select('order_id, rejected').eq('driver_id', d.id).gt('created_at', since)
  ]);
  const offers = new Map(must(mine).map((o) => [String(o.order_id), o]));
  const openAfter = cfg.open_after_seconds * 1000;
  const list = must(orders).filter((o) => {
    const off = offers.get(String(o.id));
    if (off?.rejected) return false;
    // Avval faqat radiusdagi haydovchilarga, belgilangan vaqtdan so'ng hammaga ko'rinadi
    return off || Date.now() - new Date(o.created_at).getTime() > openAfter;
  });
  // Keyinroq hammaga ochilgan buyurtmalarni ham "taklif" sifatida yozib qo'yamiz —
  // boshqa haydovchi qabul qilsa, bu haydovchi ham xabar oladi
  const missing = list.filter((o) => !offers.has(String(o.id)));
  if (missing.length) {
    await db().from('order_offers').upsert(
      missing.map((o) => ({ order_id: o.id, driver_id: d.id, distance_km: d.lat ? Math.round(roadKm(d, { lat: o.pickup_lat, lng: o.pickup_lng }) * 10) / 10 : null })),
      { onConflict: 'order_id,driver_id', ignoreDuplicates: true }
    );
  }
  return list.map((o) => {
    const c = o.clients || {};
    const atHome = c.home_lat != null && roadKm({ lat: c.home_lat, lng: c.home_lng }, { lat: o.pickup_lat, lng: o.pickup_lng }) < 0.15;
    return {
      ...o,
      clients: undefined,
      client_name: c.full_name || 'Mijoz',
      client_home: c.home_lat != null ? { lat: c.home_lat, lng: c.home_lng, note: c.home_note } : null,
      at_home: atHome,
      to_client_km: d.lat ? Math.round(roadKm(d, { lat: o.pickup_lat, lng: o.pickup_lng }) * 10) / 10 : null
    };
  }).sort((a, b) => (a.to_client_km ?? 999) - (b.to_client_km ?? 999));
}

// Shu haydovchiga taklif qilingan, lekin boshqa haydovchi qabul qilgan buyurtmalar (so'nggi 3 daqiqa)
async function takenByOthers(d) {
  const since = new Date(Date.now() - 3 * 60000).toISOString();
  const rows = must(await db().from('order_offers')
    .select('order_id, orders!inner(id, status, route_id, driver_id, accepted_at, drivers!orders_driver_id_fkey(full_name, car_number))')
    .eq('driver_id', d.id).gt('orders.accepted_at', since));
  return rows
    .map((r) => r.orders)
    .filter((o) => o && o.driver_id && o.driver_id !== d.id)
    .map((o) => ({ id: o.id, route_id: o.route_id, at: o.accepted_at, driver: o.drivers?.full_name || '', car_number: o.drivers?.car_number || '' }));
}

async function todayStats(driverId) {
  const rows = must(await db().from('orders').select('price').eq('driver_id', driverId).eq('status', 'done').gte('finished_at', dayStartTashkent()));
  return { trips: rows.length, earned: rows.reduce((s, r) => s + r.price, 0) };
}

// Holatni o'zgartirish: faqat shu haydovchining buyurtmasi va kutilgan holatda bo'lsa
async function transition(d, orderId, from, to, stamp) {
  const [o] = must(await db().from('orders').update({ status: to, [stamp]: now() })
    .eq('id', orderId).eq('driver_id', d.id).eq('status', from).select('*'));
  if (!o) throw httpError(409, 'Buyurtma holati o\'zgargan. Sahifani yangilang');
  return o;
}

module.exports = handler(async (req) => {
  const [a, b, c] = pathParts(req, '/api/driver');
  const m = req.method;

  if (a === 'login' && m === 'POST') {
    const { login, password } = body(req);
    const d = must(await db().from('drivers').select('id, password_hash, blocked, full_name').eq('login', String(login || '').trim().toLowerCase()).maybeSingle());
    if (!d || !checkPassword(password, d.password_hash)) throw httpError(401, 'Login yoki parol noto\'g\'ri');
    if (d.blocked) throw httpError(403, 'Hisobingiz bloklangan. Dispetcher bilan bog\'laning');
    return { token: sign({ role: 'driver', id: d.id }), name: d.full_name };
  }

  const auth = requireRole(req, 'driver');
  const d = await me(auth.id);

  // Asosiy holat: profil, joriy buyurtma, takliflar (har 5 soniyada so'raladi)
  if (a === 'poll' && m === 'GET') {
    await expireStale();
    const queue = await Q.driverQueue(d);
    const [current, offers, today, { routes, places }, general, taken, waiting] = await Promise.all([
      currentOrder(d.id), offersFor(d, !!queue.mine), todayStats(d.id), refs(), getSetting('general'), takenByOthers(d), getSetting('waiting')
    ]);
    if (current) {
      current.client = current.clients; delete current.clients;
      current.messages = await orderMessages(current.id);
    }
    return { driver: d, current, offers, taken, today, queue, routes: routes.filter((r) => r.active), places, support: general, waiting, serverTime: now() };
  }

  // Web Push bildirishnomalari
  if (a === 'push') {
    const P = require('./_lib/push');
    const sub = b;
    if (sub === 'key' && m === 'GET') return { key: await P.publicKey() };
    if (sub === 'subscribe' && m === 'POST') return P.subscribe(d.id, body(req).subscription, req.headers['user-agent']);
    if (sub === 'unsubscribe' && m === 'POST') return P.unsubscribe(d.id, body(req).endpoint);
    if (sub === 'test' && m === 'POST') {
      const n = await P.sendToDrivers([d.id], { kind: 'test', tag: 'test', title: '🔔 Bildirishnoma ishlayapti', body: 'Yangi buyurtma kelganda shunday xabar chiqadi' });
      if (!n) throw httpError(400, 'Bildirishnoma yuborilmadi. Ruxsatni qayta yoqib ko\'ring');
      return { sent: n };
    }
  }

  if (a === 'status' && m === 'POST') {
    const online = !!body(req).online;
    if (d.status === 'busy') throw httpError(400, 'Faol buyurtmani yakunlamaguningizcha holatni o\'zgartirib bo\'lmaydi');
    if (online && !subActive(d)) throw httpError(402, 'Abonent to\'lovi muddati tugagan. Liniyaga chiqish uchun dispetcherga to\'lov qiling');
    if (online && !d.route_ids.length) throw httpError(400, 'Avval qaysi yo\'nalishlarda ishlashingizni tanlang');
    if (!online) await Q.leaveQueue(d, 'offline');
    must(await db().from('drivers').update({ status: online ? 'online' : 'offline' }).eq('id', d.id));
    return { status: online ? 'online' : 'offline' };
  }

  if (a === 'location' && m === 'POST') {
    const p = body(req);
    const lat = num(p.lat, 'Kenglik', { min: -90, max: 90 }), lng = num(p.lng, 'Uzunlik', { min: -180, max: 180 });
    if (!inRegion(lat, lng)) return { ok: true, outside: true };
    must(await db().from('drivers').update({ lat, lng, location_at: now() }).eq('id', d.id));
    const left = await Q.checkDistance(d, { lat, lng }).catch(() => null);
    return { ok: true, left_queue: !!left };
  }

  // Xarita: mijozlarning uylari, bekatlar va manzillar
  if (a === 'mapdata' && m === 'GET') {
    const [homes, points, { places }] = await Promise.all([
      db().from('clients').select('id, full_name, home_lat, home_lng, home_note').not('home_lat', 'is', null).eq('blocked', false).limit(10000),
      activePoints(), refs()
    ]);
    return {
      homes: must(homes).map((h) => ({ id: h.id, name: h.full_name || 'Mijoz', lat: h.home_lat, lng: h.home_lng, note: h.home_note })),
      points, places
    };
  }

  // Qaytish bekati navbati
  if (a === 'queue' && m === 'POST') {
    if (b === 'join') {
      if (!subActive(d)) throw httpError(402, 'Abonent to\'lovi muddati tugagan');
      return Q.joinQueue(d, String(body(req).route_id || ''));
    }
    if (b === 'leave') return (await Q.leaveQueue(d)) || { ok: true };
    if (b === 'extra') return { extra_pax: await Q.setExtra(d, Number(body(req).delta) || 0) };
    if (b === 'depart') return Q.depart(d);
    if (b === 'finish') return Q.finishTrip(d);
    if (b === 'noshow' && c) return Q.noShow(d, Number(c));
  }

  if (a === 'routes' && m === 'PUT') {
    const { routes } = await refs();
    const ids = (body(req).route_ids || []).filter((id) => routes.some((r) => r.id === id && r.active));
    must(await db().from('drivers').update({ route_ids: ids }).eq('id', d.id));
    return { route_ids: ids };
  }

  if (a === 'history' && m === 'GET') {
    const rows = must(await db().from('orders').select('id, route_id, price, passengers, distance_km, status, created_at, finished_at, rating, kind, wait_fee, discount')
      .eq('driver_id', d.id).in('status', ['done', 'cancelled']).order('created_at', { ascending: false }).limit(50));
    const pays = must(await db().from('subscription_payments').select('*').eq('driver_id', d.id).order('created_at', { ascending: false }).limit(10));
    return { orders: rows, payments: pays };
  }

  if (a === 'orders' && b && m === 'POST') {
    const id = Number(b);
    if (c === 'accept') {
      if (d.status !== 'online') throw httpError(400, d.status === 'busy' ? 'Sizda faol buyurtma bor' : 'Avval liniyaga chiqing');
      if (!subActive(d)) throw httpError(402, 'Abonent to\'lovi muddati tugagan');
      if (await Q.myEntry(d.id)) throw httpError(400, 'Siz bekat navbatidasiz. Buyurtma olish uchun avval navbatdan chiqing');
      const [o] = must(await db().from('orders').update({ status: 'accepted', driver_id: d.id, accepted_at: now() })
        .eq('id', id).eq('status', 'searching').in('route_id', d.route_ids).select('*'));
      if (!o) throw httpError(409, 'Kechikdingiz — buyurtmani boshqa haydovchi oldi yoki bekor qilindi');
      must(await db().from('drivers').update({ status: 'busy' }).eq('id', d.id));
      await notifyClient(o, 'accepted', d);
      return o;
    }
    if (c === 'reject') {
      must(await db().from('order_offers').upsert({ order_id: id, driver_id: d.id, rejected: true }, { onConflict: 'order_id,driver_id' }));
      return { ok: true };
    }
    if (c === 'arrived') {
      const o = await transition(d, id, 'accepted', 'arrived', 'arrived_at');
      await notifyClient(o, 'arrived', d);
      return o;
    }
    if (c === 'start') {
      let o = await transition(d, id, 'arrived', 'ontrip', 'started_at');
      // Kutish to'lovi: bepul daqiqalardan keyingi har daqiqa narxga qo'shiladi
      const fee = waitFee(await getSetting('waiting'), o.arrived_at, o.started_at);
      if (fee) o = must(await db().from('orders').update({ wait_fee: fee, price: o.price + fee }).eq('id', o.id).select('*').single());
      await notifyClient(o, 'ontrip', d);
      return o;
    }
    // Chat: mijozga yozish (mijozga Telegram orqali ham boradi)
    if (c === 'messages') {
      const o = must(await db().from('orders').select('*').eq('id', id).eq('driver_id', d.id).maybeSingle());
      if (!o) throw httpError(404, 'Buyurtma topilmadi');
      const text = body(req).text;
      const msg = await postMessage(o, 'driver', text);
      await notifyClient({ ...o, _text: msg.text }, 'message', d);
      return msg;
    }
    if (c === 'finish') {
      const o = await transition(d, id, 'ontrip', 'done', 'finished_at');
      must(await db().from('drivers').update({ status: 'online', trips: d.trips + 1 }).eq('id', d.id));
      await notifyClient(o, 'done', d);
      await rewardInviter(o);
      return o;
    }
    if (c === 'cancel') {
      // Haydovchi voz kechsa — buyurtma qayta qidiruvga qaytadi
      const [o] = must(await db().from('orders').update({ status: 'searching', driver_id: null, accepted_at: null, arrived_at: null, created_at: now() })
        .eq('id', id).eq('driver_id', d.id).in('status', ['accepted', 'arrived']).select('*'));
      if (!o) throw httpError(409, 'Bu buyurtmani bekor qilib bo\'lmaydi');
      must(await db().from('order_offers').upsert({ order_id: id, driver_id: d.id, rejected: true }, { onConflict: 'order_id,driver_id' }));
      must(await db().from('drivers').update({ status: 'online' }).eq('id', d.id));
      await notifyClient(o, 'driver_cancelled');
      await dispatchOrder(o);
      return { ok: true };
    }
  }

  throw httpError(404, 'Topilmadi');
});
