// Qaytish bekatlaridagi navbat tizimi (masalan: Qarshi → Mudin, Koson → Mudin).
//
// Qanday ishlaydi:
//  • Mudindan yo'lovchi olib borgan haydovchi qaytish bekatiga keladi va «Navbatga turish»ni bosadi.
//  • Mijoz ilovada joy band qiladi (buyurtma holati 'queued'). Joy navbatdagi birinchi, bo'sh joyi
//    yetadigan mashinaga beriladi. Navbatda mashina bo'lmasa, birinchi kelgan mashinaga biriktiriladi.
//  • Ilovasiz kelgan yo'lovchini haydovchi «+1» bilan qo'shadi (extra_pax).
//  • Mashina to'lgach yoki haydovchi xohlasa «Jo'nash» → barcha yo'lovchilar safarda ('ontrip').
//  • Mudinga yetgach «Yetib keldik» → barcha buyurtmalar yakunlanadi, haydovchi yana liniyada.
const { db, must, httpError } = require('./db');
const { straightKm } = require('./util');

const now = () => new Date().toISOString();
const JOIN_KM = 0.4;          // bekatdan shu masofa ichida navbatga turish mumkin
const AUTO_LEAVE_KM = 1.5;    // navbatdagi mashina bekatdan shunchalik uzoqlashsa — navbatdan chiqadi
const QUEUE_EXPIRE_MIN = 120; // mashina biriktirilmagan joy band qilish shuncha daqiqadan keyin yopiladi
const LIVE = ['waiting', 'departed'];
const DRIVER_CARD = 'id,full_name,phone,car_model,car_color,car_number,seats,rating,lat,lng';

// Navbatli yo'nalishlar va ularning bekatlari
async function queueRoutes() {
  const { refs, activePoints } = require('./orders');
  const [{ routes }, points] = await Promise.all([refs(), activePoints()]);
  return routes
    .filter((r) => r.active && r.queue_point_id)
    .map((r) => ({ ...r, point: points.find((p) => Number(p.id) === Number(r.queue_point_id)) || null }))
    .filter((r) => r.point);
}
async function queueRoute(routeId) {
  return (await queueRoutes()).find((r) => r.id === routeId) || null;
}

// Haydovchining faol navbat yozuvi (navbatda yoki yo'lda)
async function myEntry(driverId) {
  return must(await db().from('queue_entries').select('*').eq('driver_id', driverId).in('status', LIVE).maybeSingle());
}

// Yo'nalish navbati: mashinalar (navbat tartibida), band joylar, kutayotgan (mashinasiz) yo'lovchilar
async function routeQueue(routeId) {
  const [entries, orders] = await Promise.all([
    db().from('queue_entries').select(`*, drivers(${DRIVER_CARD})`).eq('route_id', routeId).eq('status', 'waiting').order('joined_at'),
    db().from('orders').select('id, client_id, passengers, queue_id, created_at').eq('route_id', routeId).eq('status', 'queued').order('created_at')
  ]);
  const ord = must(orders);
  const cars = must(entries).map((e, i) => {
    const booked = ord.filter((o) => Number(o.queue_id) === Number(e.id)).reduce((s, o) => s + o.passengers, 0);
    const seats = e.drivers?.seats || 4;
    return { ...e, driver: e.drivers, drivers: undefined, position: i + 1, seats, booked, free: Math.max(0, seats - booked - e.extra_pax) };
  });
  const waiting = ord.filter((o) => !o.queue_id);
  return { cars, waiting, waitingPax: waiting.reduce((s, o) => s + o.passengers, 0) };
}

// Mashinasiz joy band qilganlarni navbat tartibida mashinalarga biriktirish (FIFO)
async function assign(routeId) {
  const { notifyClient } = require('./orders');
  const q = await routeQueue(routeId);
  if (!q.waiting.length || !q.cars.length) return 0;
  let n = 0;
  for (const o of q.waiting) {
    const car = q.cars.find((c) => c.free >= o.passengers);
    if (!car) continue;
    const [x] = must(await db().from('orders').update({ queue_id: car.id, driver_id: car.driver_id, accepted_at: now() })
      .eq('id', o.id).eq('status', 'queued').is('queue_id', null).select('*'));
    if (!x) continue;
    car.free -= o.passengers; car.booked += o.passengers; n++;
    const r = await queueRoute(routeId);
    await notifyClient({ ...x, _point: r?.point }, 'queue_assigned', car.driver).catch(() => {});
    try { await require('./push').sendToDrivers([car.driver_id], { kind: 'queue', tag: 'queue-' + x.id, title: '🚏 Yangi yo\'lovchi joy band qildi', body: `${x.passengers} kishi · bekatda kutadi` }); } catch (e) { console.warn('push', e.message); }
  }
  return n;
}

// Haydovchi navbatga turadi
async function joinQueue(d, routeId) {
  const r = await queueRoute(routeId);
  if (!r) throw httpError(400, 'Bu yo\'nalishda navbat tizimi yo\'q');
  if (!d.route_ids.includes(routeId)) throw httpError(400, `Avval «${r.name}» yo'nalishini o'zingizga qo'shing`);
  if (d.status === 'busy') throw httpError(400, 'Avval joriy buyurtmani yakunlang');
  if (d.status !== 'online') throw httpError(400, 'Avval liniyaga chiqing');
  if (await myEntry(d.id)) throw httpError(409, 'Siz allaqachon navbatdasiz');
  const fresh = d.location_at && Date.now() - new Date(d.location_at) < 10 * 60000;
  if (!fresh || d.lat == null) throw httpError(400, 'Joylashuvingiz aniqlanmadi. GPS yoqilganini tekshiring');
  const dist = straightKm(d, r.point);
  if (dist > JOIN_KM) throw httpError(400, `Navbatga turish uchun «${r.point.name}» bekatiga keling (hozir ${dist.toFixed(1)} km uzoqda)`);
  const e = must(await db().from('queue_entries').insert({ route_id: routeId, driver_id: d.id }).select('*').single());
  await assign(routeId);
  return e;
}

// Navbatdan chiqish: band qilingan joylar keyingi mashinalarga o'tadi
async function leaveQueue(d, reason = 'driver') {
  const e = await myEntry(d.id);
  if (!e) return null;
  if (e.status !== 'waiting') throw httpError(400, 'Siz yo\'ldasiz. Avval safarni yakunlang');
  must(await db().from('queue_entries').update({ status: 'left', left_at: now() }).eq('id', e.id).eq('status', 'waiting'));
  must(await db().from('orders').update({ queue_id: null, driver_id: null, accepted_at: null }).eq('queue_id', e.id).eq('status', 'queued'));
  await assign(e.route_id);
  return { ...e, reason };
}

// Ilovasiz yo'lovchilar soni (+1 / −1)
async function setExtra(d, delta) {
  const e = await myEntry(d.id);
  if (!e || e.status !== 'waiting') throw httpError(400, 'Siz navbatda emassiz');
  const q = await routeQueue(e.route_id);
  const car = q.cars.find((c) => c.id === e.id);
  const extra = Math.max(0, e.extra_pax + (delta > 0 ? 1 : -1));
  if (delta > 0 && car && car.free <= 0) throw httpError(400, 'Mashinada bo\'sh joy qolmadi');
  must(await db().from('queue_entries').update({ extra_pax: extra }).eq('id', e.id));
  return extra;
}

// Band qilgan, lekin bekatga kelmagan yo'lovchini chiqarish
async function noShow(d, orderId) {
  const { notifyClient } = require('./orders');
  const e = await myEntry(d.id);
  if (!e || e.status !== 'waiting') throw httpError(400, 'Siz navbatda emassiz');
  const [o] = must(await db().from('orders').update({ status: 'cancelled', cancelled_at: now(), cancelled_by: 'driver' })
    .eq('id', orderId).eq('queue_id', e.id).eq('status', 'queued').select('*'));
  if (!o) throw httpError(409, 'Yo\'lovchi topilmadi');
  await notifyClient(o, 'queue_noshow').catch(() => {});
  await assign(e.route_id);
  return o;
}

// Jo'nash: barcha band qilganlar safarda
async function depart(d) {
  const { notifyClient } = require('./orders');
  const e = await myEntry(d.id);
  if (!e || e.status !== 'waiting') throw httpError(400, 'Siz navbatda emassiz');
  const q = await routeQueue(e.route_id);
  const car = q.cars.find((c) => c.id === e.id);
  if (!car || car.booked + e.extra_pax < 1) throw httpError(400, 'Mashinada hali yo\'lovchi yo\'q');
  const [x] = must(await db().from('queue_entries').update({ status: 'departed', departed_at: now() }).eq('id', e.id).eq('status', 'waiting').select('*'));
  if (!x) throw httpError(409, 'Navbat holati o\'zgargan');
  const orders = must(await db().from('orders').update({ status: 'ontrip', started_at: now() }).eq('queue_id', e.id).eq('status', 'queued').select('*'));
  must(await db().from('drivers').update({ status: 'busy' }).eq('id', d.id));
  for (const o of orders) await notifyClient(o, 'ontrip', d).catch(() => {});
  await assign(e.route_id); // navbatdagi keyingi mashinaga
  return { entry: x, passengers: orders.reduce((n, o) => n + o.passengers, 0) + e.extra_pax };
}

// Mudinga yetib keldi: barcha buyurtmalar yakunlanadi
async function finishTrip(d) {
  const { notifyClient } = require('./orders');
  const { rewardInviter } = require('./referral');
  const e = await myEntry(d.id);
  if (!e || e.status !== 'departed') throw httpError(400, 'Faol navbat safari yo\'q');
  must(await db().from('queue_entries').update({ status: 'done', finished_at: now() }).eq('id', e.id));
  const orders = must(await db().from('orders').update({ status: 'done', finished_at: now() }).eq('queue_id', e.id).eq('status', 'ontrip').select('*'));
  must(await db().from('drivers').update({ status: 'online', trips: d.trips + Math.max(1, orders.length) }).eq('id', d.id));
  for (const o of orders) {
    await notifyClient(o, 'done', d).catch(() => {});
    await rewardInviter(o).catch(() => {});
  }
  return { orders: orders.length, earned: orders.reduce((s, o) => s + o.price, 0) };
}

// Haydovchi bekatdan uzoqlashsa — navbatdan avtomatik chiqadi
async function checkDistance(d, pt) {
  const e = await myEntry(d.id);
  if (!e || e.status !== 'waiting') return null;
  const r = await queueRoute(e.route_id);
  if (!r || straightKm(pt, r.point) <= AUTO_LEAVE_KM) return null;
  return leaveQueue(d, 'far');
}

// Haydovchi ilovasi uchun: yaqin bekatlar va o'z navbati
async function driverQueue(d) {
  const routes = (await queueRoutes()).filter((r) => d.route_ids.includes(r.id));
  const e = await myEntry(d.id);
  const list = await Promise.all(routes.map(async (r) => {
    const q = await routeQueue(r.id);
    return {
      route_id: r.id, name: r.name, point: { id: r.point.id, name: r.point.name, lat: r.point.lat, lng: r.point.lng },
      distance_km: d.lat != null ? Math.round(straightKm(d, r.point) * 100) / 100 : null,
      near: d.lat != null && straightKm(d, r.point) <= JOIN_KM,
      cars: q.cars.length, waiting_pax: q.waitingPax, join_km: JOIN_KM
    };
  }));
  let mine = null;
  if (e) {
    const q = e.status === 'waiting' ? await routeQueue(e.route_id) : null;
    const car = q?.cars.find((c) => c.id === e.id);
    const statuses = e.status === 'waiting' ? ['queued'] : ['ontrip'];
    const pax = must(await db().from('orders').select('id, passengers, kind, comment, dest_name, price, passenger_name, passenger_phone, recipient_name, recipient_phone, created_at, clients(full_name, phone)')
      .eq('queue_id', e.id).in('status', statuses).order('created_at'));
    const r = routes.find((x) => x.id === e.route_id) || await queueRoute(e.route_id);
    mine = {
      id: e.id, route_id: e.route_id, status: e.status, joined_at: e.joined_at, departed_at: e.departed_at,
      point: r?.point ? { name: r.point.name, lat: r.point.lat, lng: r.point.lng } : null,
      position: car?.position || null, ahead: car ? car.position - 1 : 0,
      seats: d.seats || 4, extra_pax: e.extra_pax,
      booked: pax.reduce((s, o) => s + o.passengers, 0),
      free: car ? car.free : 0,
      sum: pax.reduce((s, o) => s + o.price, 0),
      passengers: pax.map((o) => ({
        id: o.id, pax: o.passengers, kind: o.kind, comment: o.comment, dest_name: o.dest_name, price: o.price,
        name: o.passenger_name || o.clients?.full_name || 'Mijoz', phone: o.passenger_phone || o.clients?.phone || '',
        recipient: o.kind === 'parcel' ? { name: o.recipient_name, phone: o.recipient_phone } : null
      }))
    };
  }
  return { routes: list, mine };
}

// Mijoz ilovasi uchun: har bir navbatli yo'nalish holati
async function clientQueues() {
  const routes = await queueRoutes();
  const out = {};
  await Promise.all(routes.map(async (r) => {
    const q = await routeQueue(r.id);
    const first = q.cars.find((c) => c.free > 0);
    out[r.id] = {
      point: { id: r.point.id, name: r.point.name, lat: r.point.lat, lng: r.point.lng },
      cars: q.cars.length,
      free: q.cars.reduce((s, c) => s + c.free, 0),
      waiting_pax: q.waitingPax,
      first: first ? { car_model: first.driver?.car_model, car_color: first.driver?.car_color, car_number: first.driver?.car_number, free: first.free } : null
    };
  }));
  return out;
}

// Mijozning navbatdagi buyurtmasi haqida: bekat, mashinaning navbatdagi o'rni
async function orderQueueInfo(order) {
  const r = await queueRoute(order.route_id);
  if (!r) return null;
  const info = { point: { name: r.point.name, lat: r.point.lat, lng: r.point.lng }, position: null, ahead_pax: 0 };
  const q = await routeQueue(order.route_id);
  if (order.queue_id) {
    const car = q.cars.find((c) => Number(c.id) === Number(order.queue_id));
    info.position = car?.position || null;
  } else {
    info.ahead_pax = q.waiting.filter((o) => new Date(o.created_at) < new Date(order.created_at)).reduce((s, o) => s + o.passengers, 0);
    info.cars = q.cars.length;
  }
  return info;
}

// Mashina biriktirilmay uzoq kutgan band qilishlarni yopish
async function expireQueued() {
  const { notifyClient } = require('./orders');
  const before = new Date(Date.now() - QUEUE_EXPIRE_MIN * 60000).toISOString();
  const rows = must(await db().from('orders').update({ status: 'expired', cancelled_at: now(), cancelled_by: 'system' })
    .eq('status', 'queued').is('queue_id', null).lt('created_at', before).select('*'));
  for (const o of rows) await notifyClient(o, 'expired').catch(() => {});
  return rows.length;
}

// Admin: barcha navbatlar
async function adminQueues() {
  const routes = await queueRoutes();
  return Promise.all(routes.map(async (r) => {
    const q = await routeQueue(r.id);
    const onway = must(await db().from('queue_entries').select(`id, departed_at, extra_pax, drivers(${DRIVER_CARD})`).eq('route_id', r.id).eq('status', 'departed').order('departed_at', { ascending: false }));
    return {
      route_id: r.id, name: r.name, point: { name: r.point.name, lat: r.point.lat, lng: r.point.lng },
      cars: q.cars.map((c) => ({ id: c.id, position: c.position, joined_at: c.joined_at, seats: c.seats, booked: c.booked, extra_pax: c.extra_pax, free: c.free, driver: c.driver })),
      waiting_pax: q.waitingPax,
      onway: onway.map((e) => ({ id: e.id, departed_at: e.departed_at, driver: e.drivers }))
    };
  }));
}
// Admin: mashinani navbatdan chiqarish
async function adminRemove(entryId) {
  const e = must(await db().from('queue_entries').select('*').eq('id', entryId).eq('status', 'waiting').maybeSingle());
  if (!e) throw httpError(404, 'Navbatda bunday mashina yo\'q');
  must(await db().from('queue_entries').update({ status: 'left', left_at: now() }).eq('id', e.id));
  must(await db().from('orders').update({ queue_id: null, driver_id: null, accepted_at: null }).eq('queue_id', e.id).eq('status', 'queued'));
  await assign(e.route_id);
  return { ok: true };
}

module.exports = {
  JOIN_KM, queueRoutes, queueRoute, myEntry, routeQueue, assign, joinQueue, leaveQueue, setExtra, noShow, depart, finishTrip,
  checkDistance, driverQueue, clientQueues, orderQueueInfo, expireQueued, adminQueues, adminRemove
};
