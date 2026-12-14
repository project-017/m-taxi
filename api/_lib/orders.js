// Buyurtmalar: dispetcherlik, holat o'zgarishlari va mijozga Telegram xabarlari
const { db, must, httpError, getSetting } = require('./db');
const { roadKm, som, fmtPhone } = require('./util');
const { botSend } = require('./telegram');

const ACTIVE = ['accepted', 'arrived', 'ontrip'];
const OPEN = ['searching', ...ACTIVE];
const now = () => new Date().toISOString();
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function refs() {
  const [routes, places] = await Promise.all([
    db().from('routes').select('*').order('sort'),
    db().from('places').select('*')
  ]);
  return { routes: must(routes), places: must(places) };
}

// Buyurtmani mijozga eng yaqin, liniyadagi, abonenti faol haydovchilarga taklif qilish
async function dispatchOrder(order) {
  const cfg = await getSetting('dispatch');
  const fresh = new Date(Date.now() - cfg.location_fresh_minutes * 60000).toISOString();
  const drivers = must(await db().from('drivers').select('id,lat,lng')
    .eq('status', 'online').eq('blocked', false)
    .gt('subscription_until', now()).gt('location_at', fresh)
    .contains('route_ids', [order.route_id]));
  const pickup = { lat: order.pickup_lat, lng: order.pickup_lng };
  const nearest = drivers
    .map((d) => ({ driver_id: d.id, distance_km: Math.round(roadKm(d, pickup) * 10) / 10 }))
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, Math.max(1, cfg.nearest_count));
  if (nearest.length) {
    must(await db().from('order_offers').upsert(
      nearest.map((n) => ({ order_id: order.id, ...n })),
      { onConflict: 'order_id,driver_id', ignoreDuplicates: true }
    ));
  }
  return nearest.length;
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

// Mijozga holat haqida xabar
async function notifyClient(order, event, driver) {
  const chat_id = order.client_id;
  const num = `#${order.id}`;
  const cancelKb = { inline_keyboard: [[{ text: '❌ Buyurtmani bekor qilish', callback_data: `cancel:${order.id}` }]] };
  switch (event) {
    case 'accepted': {
      const km = driver.lat ? roadKm(driver, { lat: order.pickup_lat, lng: order.pickup_lng }) : null;
      const eta = km != null ? `\n⏱ Taxminan <b>${Math.max(2, Math.round((km / 35) * 60))} daqiqada</b> yetib keladi` : '';
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: cancelKb,
        text: `🚕 <b>Haydovchi topildi!</b> (buyurtma ${num})\n\n${driverCard(driver)}${eta}\n\n💰 Narx: <b>${som(order.price)}</b>`
      });
      if (driver.lat) await botSend('sendLocation', { chat_id, latitude: driver.lat, longitude: driver.lng });
      break;
    }
    case 'arrived':
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML',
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
        chat_id, reply_markup: cancelKb,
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

module.exports = { ACTIVE, OPEN, esc, refs, dispatchOrder, expireStale, notifyClient, cancelOrder, driverCard };
