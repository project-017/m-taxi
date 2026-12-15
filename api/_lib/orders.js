// Buyurtmalar: yaratish, dispetcherlik, holat o'zgarishlari va mijozga Telegram xabarlari
const { db, must, httpError, getSetting } = require('./db');
const { roadKm, straightKm, quote, inRegion, som, fmtPhone } = require('./util');
const { botSend } = require('./telegram');

const ACTIVE = ['accepted', 'arrived', 'ontrip'];
const OPEN = ['searching', ...ACTIVE];
const now = () => new Date().toISOString();
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const CITY_SPEED = 30; // km/soat — qishloq va shahar yo'llari uchun o'rtacha tezlik

async function refs() {
  const [routes, places] = await Promise.all([
    db().from('routes').select('*').order('sort'),
    db().from('places').select('*')
  ]);
  return { routes: must(routes), places: must(places) };
}

async function activePoints() {
  return must(await db().from('points').select('id,name,kind,place_id,lat,lng,note').eq('active', true).order('name'));
}

// Nuqtaga eng yaqin aholi punkti (Mudin, Koson, Qarshi)
function nearestPlace(places, pt) {
  let best = null, bestKm = Infinity;
  for (const p of places) {
    const km = straightKm(p, pt);
    if (km < bestKm) { best = p; bestKm = km; }
  }
  return best;
}

// Chiqish va borish joyiga qarab yo'nalishni aniqlash (xaritadan manzil tanlanganda)
function detectRoute(routes, places, pickup, dest) {
  const from = nearestPlace(places, pickup);
  const to = dest ? nearestPlace(places, dest) : from;
  if (!from || !to) return null;
  return routes.find((r) => r.active && r.from_place === from.id && r.to_place === to.id) || null;
}

// Haydovchi mijozgacha taxminan necha daqiqada yetib keladi
function etaMinutes(driver, pt) {
  if (!driver || driver.lat == null) return null;
  return Math.max(1, Math.round((roadKm(driver, pt) / CITY_SPEED) * 60));
}

// Buyurtmani mijoz atrofidagi (radius ichidagi) barcha bo'sh haydovchilarga yuborish.
// Radiusda hech kim bo'lmasa — eng yaqin N ta haydovchiga.
async function dispatchOrder(order) {
  const cfg = await getSetting('dispatch');
  const fresh = new Date(Date.now() - cfg.location_fresh_minutes * 60000).toISOString();
  const drivers = must(await db().from('drivers').select('id,lat,lng')
    .eq('status', 'online').eq('blocked', false)
    .gt('subscription_until', now()).gt('location_at', fresh)
    .contains('route_ids', [order.route_id]));
  const pickup = { lat: order.pickup_lat, lng: order.pickup_lng };
  const all = drivers
    .map((d) => ({ driver_id: d.id, distance_km: Math.round(roadKm(d, pickup) * 10) / 10 }))
    .sort((a, b) => a.distance_km - b.distance_km);
  let chosen = all.filter((d) => d.distance_km <= (cfg.radius_km || 8));
  if (!chosen.length) chosen = all.slice(0, Math.max(1, cfg.nearest_count));
  if (chosen.length) {
    must(await db().from('order_offers').upsert(
      chosen.map((n) => ({ order_id: order.id, ...n })),
      { onConflict: 'order_id,driver_id', ignoreDuplicates: true }
    ));
  }
  return chosen.length;
}

// Yangi buyurtma (Mini App yoki bot orqali)
async function createOrder(client, { route, pax, pickup, dest, pickup_name = '', dest_name = '', comment = '', source = 'app' }) {
  const busy = must(await db().from('orders').select('id').eq('client_id', client.id).in('status', OPEN).limit(1));
  if (busy.length) throw httpError(409, 'Sizda faol buyurtma bor. Avval uni yakunlang yoki bekor qiling');
  if (!inRegion(pickup.lat, pickup.lng)) throw httpError(400, 'Chiqish joyi Qashqadaryo viloyatidan tashqarida');
  if (dest && !inRegion(dest.lat, dest.lng)) throw httpError(400, 'Manzil Qashqadaryo viloyatidan tashqarida');
  const { places } = await refs();
  const q = quote(route, places, pickup, dest);
  const order = must(await db().from('orders').insert({
    client_id: client.id, route_id: route.id, passengers: Math.min(8, Math.max(1, Number(pax) || 1)),
    pickup_lat: pickup.lat, pickup_lng: pickup.lng,
    dest_lat: dest?.lat ?? null, dest_lng: dest?.lng ?? null,
    pickup_name: String(pickup_name || '').slice(0, 80), dest_name: String(dest_name || '').slice(0, 80),
    comment: String(comment || '').slice(0, 200), source,
    distance_km: q.km, price: q.price
  }).select('*').single());
  await db().from('clients').update({ lat: pickup.lat, lng: pickup.lng, last_seen: now() }).eq('id', client.id);
  const sent = await dispatchOrder(order);
  return { order, sent };
}

// Uzoq vaqt haydovchi topilmagan buyurtmalarni yopish
async function expireStale() {
  const cfg = await getSetting('dispatch');
  const before = new Date(Date.now() - cfg.expire_minutes * 60000).toISOString();
  const expired = must(await db().from('orders').update({ status: 'expired', cancelled_at: now(), cancelled_by: 'system' })
    .eq('status', 'searching').lt('created_at', before).select('*'));
  for (const o of expired) await notifyClient(o, 'expired');
}

function driverCard(d) {
  return `👤 <b>${esc(d.full_name)}</b>  ⭐ ${Number(d.rating).toFixed(1)}\n` +
    `🚗 ${esc(d.car_model)}${d.car_color ? ', ' + esc(d.car_color) : ''}\n` +
    `🔢 <b>${esc(d.car_number)}</b>\n📞 ${fmtPhone(d.phone)}`;
}

// Mijozga holat haqida xabar (Mini App ochiq bo'lmasa ham bilib tursin)
async function notifyClient(order, event, driver) {
  const chat_id = order.client_id;
  const num = `#${order.id}`;
  const bot = await getSetting('bot').catch(() => ({}));
  const appRow = bot.app_url ? [{ text: '🗺 Xaritada kuzatish', web_app: { url: bot.app_url } }] : null;
  const kb = (...rows) => ({ inline_keyboard: [...(appRow ? [appRow] : []), ...rows] });
  const cancelRow = [{ text: '❌ Buyurtmani bekor qilish', callback_data: `cancel:${order.id}` }];
  switch (event) {
    case 'accepted': {
      const min = etaMinutes(driver, { lat: order.pickup_lat, lng: order.pickup_lng });
      const eta = min != null ? `\n⏱ Taxminan <b>${min} daqiqada</b> yetib keladi` : '';
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: kb(cancelRow),
        text: `🚕 <b>Haydovchi topildi!</b> (buyurtma ${num})\n\n${driverCard(driver)}${eta}\n\n💰 Narx: <b>${som(order.price)}</b>`
      });
      break;
    }
    case 'arrived':
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: appRow ? kb() : undefined,
        text: `📍 <b>Haydovchi yetib keldi!</b>\n\n🚗 ${esc(driver.car_color)} ${esc(driver.car_model)} — <b>${esc(driver.car_number)}</b>\nIltimos, chiqing. Haydovchi sizni kutmoqda.`
      });
      break;
    case 'ontrip':
      await botSend('sendMessage', { chat_id, text: '🛣 Safar boshlandi. Yo\'lingiz bexatar bo\'lsin!' });
      break;
    case 'done':
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML',
        text: `✅ <b>Safar yakunlandi</b> (buyurtma ${num})\n💰 To'lov: <b>${som(order.price)}</b>\n\nHaydovchini baholang:`,
        reply_markup: { inline_keyboard: [[1, 2, 3, 4, 5].map((n) => ({ text: `${n} ⭐`, callback_data: `rate:${order.id}:${n}` }))] }
      });
      break;
    case 'driver_cancelled':
      await botSend('sendMessage', {
        chat_id, reply_markup: kb(cancelRow),
        text: `⚠️ Haydovchi buyurtma ${num} ni bekor qildi.\n🔎 Siz uchun boshqa haydovchi qidirilmoqda...`
      });
      break;
    case 'admin_cancelled':
      await botSend('sendMessage', { chat_id, text: `❌ Buyurtma ${num} dispetcher tomonidan bekor qilindi.` });
      break;
    case 'expired':
      await botSend('sendMessage', {
        chat_id,
        text: `😔 Afsuski, buyurtma ${num} uchun bo'sh haydovchi topilmadi.\nIltimos, birozdan so'ng qayta urinib ko'ring.`
      });
      break;
  }
}

// Buyurtmani bekor qilish (mijoz yoki admin tomonidan)
async function cancelOrder(orderId, by) {
  const [o] = must(await db().from('orders')
    .update({ status: 'cancelled', cancelled_at: now(), cancelled_by: by })
    .eq('id', orderId).in('status', by === 'admin' ? OPEN : ['searching', 'accepted', 'arrived'])
    .select('*'));
  if (!o) throw httpError(409, 'Bu buyurtmani bekor qilib bo\'lmaydi');
  if (o.driver_id) must(await db().from('drivers').update({ status: 'online' }).eq('id', o.driver_id).eq('status', 'busy'));
  if (by === 'admin') await notifyClient(o, 'admin_cancelled');
  return o;
}

// Mijoz bahosi (faqat bir marta) va haydovchi reytingini qayta hisoblash
async function rateOrder(clientId, orderId, n) {
  if (!(n >= 1 && n <= 5)) throw httpError(400, 'Baho 1 dan 5 gacha bo\'lsin');
  const [ord] = must(await db().from('orders').update({ rating: n })
    .eq('id', orderId).eq('client_id', clientId).eq('status', 'done').is('rating', null).select('*'));
  if (!ord) throw httpError(409, 'Bu safarni baholab bo\'lmaydi yoki u allaqachon baholangan');
  if (ord.driver_id) {
    const rated = must(await db().from('orders').select('rating').eq('driver_id', ord.driver_id).not('rating', 'is', null));
    const avg = rated.reduce((s, x) => s + x.rating, 0) / rated.length;
    must(await db().from('drivers').update({ rating: Math.round(avg * 100) / 100 }).eq('id', ord.driver_id));
  }
  return ord;
}

module.exports = {
  ACTIVE, OPEN, esc, refs, activePoints, nearestPlace, detectRoute, etaMinutes,
  dispatchOrder, createOrder, expireStale, notifyClient, cancelOrder, rateOrder, driverCard
};
