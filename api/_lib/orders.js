// Buyurtmalar: yaratish, dispetcherlik, holat o'zgarishlari va mijozga Telegram xabarlari
const { db, must, httpError, getSetting, cached } = require('./db');
const { roadKm, straightKm, quote, inRegion, som, fmtPhone } = require('./util');
const { botSend } = require('./telegram');
const { notifyAdmins } = require('./adminbot');

const ACTIVE = ['accepted', 'arrived', 'ontrip'];
const OPEN = ['searching', 'queued', ...ACTIVE];
const now = () => new Date().toISOString();
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const CITY_SPEED = 30; // km/soat — qishloq va shahar yo'llari uchun o'rtacha tezlik

// Yo'nalishlar, aholi punktlari va bekatlar kam o'zgaradi — 15 soniya keshlanadi
async function refs() {
  return cached('refs', 15000, async () => {
    const [routes, places] = await Promise.all([
      db().from('routes').select('*').order('sort'),
      db().from('places').select('*')
    ]);
    return { routes: must(routes), places: must(places) };
  });
}

async function activePoints() {
  return cached('points', 15000, async () =>
    must(await db().from('points').select('id,name,kind,place_id,lat,lng,note').eq('active', true).order('name')));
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
  // Liniyada, lekin sayti yopiq (joylashuvi eskirgan, 12 soatdan yangi) haydovchilar ham taklif va bildirishnoma oladi
  const stale = must(await db().from('drivers').select('id')
    .eq('status', 'online').eq('blocked', false)
    .gt('subscription_until', now()).lte('location_at', fresh).gt('location_at', new Date(Date.now() - 12 * 3600e3).toISOString())
    .contains('route_ids', [order.route_id]));
  chosen = chosen.concat(stale.map((d) => ({ driver_id: d.id, distance_km: null })));
  if (chosen.length) {
    must(await db().from('order_offers').upsert(
      chosen.map((n) => ({ order_id: order.id, ...n })),
      { onConflict: 'order_id,driver_id', ignoreDuplicates: true }
    ));
    const { routes } = await refs();
    const rn = routes.find((r) => r.id === order.route_id)?.name || '';
    await pushDrivers(chosen.map((c) => c.driver_id), {
      kind: 'order', tag: 'order-' + order.id, title: '🚕 Yangi buyurtma!',
      body: `${rn} · ${Number(order.price).toLocaleString('ru-RU').replace(/,/g, ' ')} so'm\n📍 ${order.pickup_name || 'Xaritadagi nuqta'}${order.passengers > 1 ? ` · ${order.passengers} kishi` : ''}`
    });
  }
  return chosen.length;
}

// Promokodni tekshirish: { code, discount } yoki xato
async function checkPromo(rawCode, clientId, price) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { code: null, discount: 0 };
  const p = must(await db().from('promos').select('*').eq('code', code).maybeSingle());
  if (!p || !p.active) throw httpError(400, 'Bunday promokod topilmadi');
  if (p.expires_at && new Date(p.expires_at) < new Date()) throw httpError(400, 'Promokod muddati tugagan');
  if (p.client_id && Number(p.client_id) !== Number(clientId)) throw httpError(400, 'Bu shaxsiy promokod boshqa mijozga tegishli');
  const used = (q) => q.eq('promo_code', code).not('status', 'in', '(cancelled,expired)');
  const [{ count: total }, { count: mine }] = await Promise.all([
    used(db().from('orders').select('id', { count: 'exact', head: true })),
    used(db().from('orders').select('id', { count: 'exact', head: true }).eq('client_id', clientId))
  ]);
  if (p.max_uses != null && (total || 0) >= p.max_uses) throw httpError(400, 'Promokod limiti tugagan');
  if ((mine || 0) >= (p.per_client || 1)) throw httpError(400, 'Siz bu promokoddan allaqachon foydalangansiz');
  let discount = p.percent ? Math.round((price * p.percent) / 100 / 500) * 500 : p.amount;
  discount = Math.max(0, Math.min(discount, price));
  return { code, discount, amount: p.amount, percent: p.percent };
}

const cleanName = (v) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 60);
const phone9 = (v) => String(v || '').replace(/\D/g, '').slice(-9);

// Yangi buyurtma (Mini App yoki bot orqali).
// opts.kind: 'ride' | 'parcel'; opts.other: { name, phone } — boshqa odam yoki pochta qabul qiluvchisi;
// opts.scheduled_at: oldindan buyurtma vaqti; opts.promo: promokod
async function createOrder(client, { route, pax, pickup, dest, pickup_name = '', dest_name = '', comment = '', source = 'app', kind = 'ride', other = null, scheduled_at = null, promo = '' }) {
  kind = kind === 'parcel' ? 'parcel' : 'ride';
  let when = null;
  if (scheduled_at) {
    when = new Date(scheduled_at);
    if (isNaN(when)) throw httpError(400, 'Buyurtma vaqti noto\'g\'ri');
    const ahead = (when - Date.now()) / 60000;
    if (ahead < 15) throw httpError(400, 'Oldindan buyurtma kamida 15 daqiqa keyinga beriladi');
    if (ahead > 7 * 24 * 60) throw httpError(400, 'Oldindan buyurtma ko\'pi bilan 7 kun oldin beriladi');
    const { count } = await db().from('orders').select('id', { count: 'exact', head: true }).eq('client_id', client.id).eq('status', 'scheduled');
    if ((count || 0) >= 3) throw httpError(400, 'Bir vaqtda ko\'pi bilan 3 ta oldindan buyurtma berish mumkin');
  } else {
    const busy = must(await db().from('orders').select('id').eq('client_id', client.id).in('status', OPEN).limit(1));
    if (busy.length) throw httpError(409, 'Sizda faol buyurtma bor. Avval uni yakunlang yoki bekor qiling');
  }
  let person = { name: '', phone: '' };
  if (kind === 'parcel' || other) {
    person = { name: cleanName(other?.name), phone: phone9(other?.phone) };
    const who = kind === 'parcel' ? 'Qabul qiluvchining' : 'Yo\'lovchining';
    if (person.name.length < 2) throw httpError(400, `${who} ismini yozing`);
    if (person.phone.length !== 9) throw httpError(400, `${who} telefon raqamini to'liq kiriting`);
  }
  // Navbatli yo'nalish (qaytish bekati): yo'lovchi bekatga keladi, joy navbatdagi mashinadan band qilinadi
  const qr = route.queue_point_id ? await require('./queue').queueRoute(route.id) : null;
  if (qr) {
    if (when) throw httpError(400, `«${route.name}» yo'nalishida mashinalar bekatdan navbat bilan jo'naydi — oldindan buyurtma berilmaydi`);
    pickup = { lat: qr.point.lat, lng: qr.point.lng };
    pickup_name = qr.point.name;
  }
  if (!inRegion(pickup.lat, pickup.lng)) throw httpError(400, 'Chiqish joyi Qashqadaryo viloyatidan tashqarida');
  if (dest && !inRegion(dest.lat, dest.lng)) throw httpError(400, 'Manzil Qashqadaryo viloyatidan tashqarida');
  const { places } = await refs();
  const q = quote(route, places, pickup, dest);
  const pr = await checkPromo(promo, client.id, q.price);
  const order = must(await db().from('orders').insert({
    client_id: client.id, route_id: route.id,
    status: qr ? 'queued' : when ? 'scheduled' : 'searching', scheduled_at: when ? when.toISOString() : null,
    passengers: kind === 'parcel' ? 1 : Math.min(8, Math.max(1, Number(pax) || 1)),
    pickup_lat: pickup.lat, pickup_lng: pickup.lng,
    dest_lat: dest?.lat ?? null, dest_lng: dest?.lng ?? null,
    pickup_name: String(pickup_name || '').slice(0, 80), dest_name: String(dest_name || '').slice(0, 80),
    comment: String(comment || '').slice(0, 200), source, kind,
    passenger_name: kind === 'ride' ? person.name : '', passenger_phone: kind === 'ride' ? person.phone : '',
    recipient_name: kind === 'parcel' ? person.name : '', recipient_phone: kind === 'parcel' ? person.phone : '',
    promo_code: pr.code, discount: pr.discount,
    distance_km: q.km, price: q.price - pr.discount
  }).select('*').single());
  await db().from('clients').update({ lat: pickup.lat, lng: pickup.lng, last_seen: now() }).eq('id', client.id);
  let sent = 0, assigned = null;
  if (qr) {
    const Q = require('./queue');
    await Q.assign(route.id);
    assigned = must(await db().from('orders').select('*').eq('id', order.id).single());
    Object.assign(order, assigned);
    sent = (await Q.routeQueue(route.id)).cars.length;
  } else if (!when) sent = await dispatchOrder(order);
  const icon = kind === 'parcel' ? '📦' : when ? '🕐' : '🆕';
  await notifyAdmins('orders',
    `${icon} <b>${kind === 'parcel' ? 'Pochta' : when ? 'Oldindan buyurtma' : 'Yangi buyurtma'} #${order.id}</b> · ${esc(route.name)}\n` +
    `👤 ${esc(client.full_name || 'Mijoz')}${client.phone ? ' · ' + fmtPhone(client.phone) : ''}\n` +
    `📍 ${esc(order.pickup_name || 'Xaritadagi nuqta')}${order.dest_name ? ' → ' + esc(order.dest_name) : ''}\n` +
    `💰 ${som(order.price)}${when ? '\n🕐 ' + when.toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}` +
    (qr ? `\n🚏 Navbat: ${esc(qr.point.name)} · ${order.queue_id ? 'mashinaga biriktirildi' : 'mashina kutilmoqda'}` : when ? '' : `\n📡 ${sent} ta haydovchiga yuborildi`), order.id);
  return { order, sent };
}

// Vaqti yaqinlashgan oldindan buyurtmalarni qidiruvga chiqarish (vaqtidan 10 daqiqa oldin)
const SCHEDULE_LEAD_MIN = 10;
async function activateScheduled() {
  const soon = new Date(Date.now() + SCHEDULE_LEAD_MIN * 60000).toISOString();
  const due = must(await db().from('orders').select('*').eq('status', 'scheduled').lte('scheduled_at', soon).order('scheduled_at').limit(20));
  for (const o of due) {
    // Mijozning boshqa faol buyurtmasi bo'lsa, u tugaguncha kutadi (30 daqiqadan oshsa — bekor)
    const busy = must(await db().from('orders').select('id').eq('client_id', o.client_id).in('status', OPEN).limit(1));
    if (busy.length) {
      if (Date.now() - new Date(o.scheduled_at) > 30 * 60000) {
        const [x] = must(await db().from('orders').update({ status: 'expired', cancelled_at: now(), cancelled_by: 'system' }).eq('id', o.id).eq('status', 'scheduled').select('*'));
        if (x) await notifyClient(x, 'expired');
      }
      continue;
    }
    const [x] = must(await db().from('orders').update({ status: 'searching', created_at: now() })
      .eq('id', o.id).eq('status', 'scheduled').select('*'));
    if (!x) continue;
    await dispatchOrder(x);
    await notifyClient(x, 'scheduled_started');
  }
}

// Uzoq vaqt haydovchi topilmagan buyurtmalarni yopish
// Har so'rovda emas, har bir server nusxasida ko'pi bilan 10 soniyada bir marta tekshiriladi
let staleAt = 0;
async function expireStale(force) {
  if (!force && Date.now() - staleAt < 10000) return;
  staleAt = Date.now();
  await activateScheduled();
  await require('./queue').expireQueued().catch((e) => console.error('queue expire', e));
  const cfg = await getSetting('dispatch');
  const before = new Date(Date.now() - cfg.expire_minutes * 60000).toISOString();
  const expired = must(await db().from('orders').update({ status: 'expired', cancelled_at: now(), cancelled_by: 'system' })
    .eq('status', 'searching').lt('created_at', before).select('*'));
  for (const o of expired) await notifyClient(o, 'expired');
  if (expired.length) {
    await notifyAdmins('expired', `⌛ <b>Haydovchi topilmadi</b>: ${expired.map((o) => '#' + o.id).join(', ')}\n${cfg.expire_minutes} daqiqa ichida hech kim qabul qilmadi. Mijozga qo'ng'iroq qilib ko'ring.`, expired[0].id);
  }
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
    case 'arrived': {
      const w = await getSetting('waiting').catch(() => ({}));
      const wait = w.per_min ? `\n⏱ ${w.free_min} daqiqa bepul kutadi, keyin har daqiqasi ${som(w.per_min)}.` : '';
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: appRow ? kb() : undefined,
        text: `📍 <b>Haydovchi yetib keldi!</b>\n\n🚗 ${esc(driver.car_color)} ${esc(driver.car_model)} — <b>${esc(driver.car_number)}</b>\n${order.kind === 'parcel' ? 'Iltimos, pochtani haydovchiga topshiring.' : 'Iltimos, chiqing. Haydovchi sizni kutmoqda.'}${wait}`
      });
      break;
    }
    case 'queue_assigned': {
      const p = order._point;
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: kb(cancelRow),
        text: `🚏 <b>Joyingiz band qilindi!</b> (buyurtma ${num})\n\n` +
          `Navbatdagi mashina:\n🚗 ${esc(driver.car_color)} ${esc(driver.car_model)} — <b>${esc(driver.car_number)}</b>\n👤 ${esc(driver.full_name)} · 📞 ${fmtPhone(driver.phone)}\n\n` +
          `📍 <b>${esc(p?.name || 'Bekat')}</b>ga kelib, shu mashinaga o'tiring. Mashina to'lgach yo'lga chiqadi.\n💰 Narx: <b>${som(order.price)}</b>`
      });
      if (p) await botSend('sendLocation', { chat_id, latitude: p.lat, longitude: p.lng }).catch(() => {});
      break;
    }
    case 'queue_noshow':
      await botSend('sendMessage', {
        chat_id,
        text: `⚠️ Haydovchi sizni bekatda topa olmadi, shuning uchun joyingiz (buyurtma ${num}) bekor qilindi.\nKerak bo'lsa, qaytadan joy band qiling.`
      });
      break;
    case 'ontrip':
      await botSend('sendMessage', {
        chat_id,
        text: (order.kind === 'parcel' ? '📦 Pochta yo\'lga chiqdi.' : '🛣 Safar boshlandi. Yo\'lingiz bexatar bo\'lsin!') +
          (order.wait_fee ? `\n⏱ Kutish uchun ${som(order.wait_fee)} qo'shildi. Jami: ${som(order.price)}` : '')
      });
      break;
    case 'done': {
      const extra = (order.wait_fee ? `\n⏱ Kutish uchun: +${som(order.wait_fee)}` : '') + (order.discount ? `\n🎁 Promokod chegirmasi: −${som(order.discount)}` : '');
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML',
        text: `✅ <b>${order.kind === 'parcel' ? 'Pochta yetkazildi' : 'Safar yakunlandi'}</b> (buyurtma ${num})${extra}\n💰 To'lov: <b>${som(order.price)}</b>\n\nHaydovchini baholang:`,
        reply_markup: { inline_keyboard: [[1, 2, 3, 4, 5].map((n) => ({ text: `${n} ⭐`, callback_data: `rate:${order.id}:${n}` }))] }
      });
      break;
    }
    case 'scheduled_started':
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: kb(cancelRow),
        text: `🕐 Oldindan bergan buyurtmangiz ${num} vaqti keldi.\n🔎 Siz uchun haydovchi qidirilmoqda...`
      });
      break;
    case 'message':
      await botSend('sendMessage', {
        chat_id, parse_mode: 'HTML', reply_markup: appRow ? kb() : undefined,
        text: `💬 <b>Haydovchi${driver ? ' ' + esc(driver.full_name) : ''}:</b>\n${esc(order._text)}`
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

// Haydovchilarga Web Push (xato bo'lsa ham asosiy jarayon to'xtamaydi)
async function pushDrivers(ids, payload) {
  try { return await require('./push').sendToDrivers(ids, payload); } catch (e) { console.warn('push', e.message); return 0; }
}

// Buyurtmani bekor qilish (mijoz yoki admin tomonidan)
async function cancelOrder(orderId, by) {
  const [o] = must(await db().from('orders')
    .update({ status: 'cancelled', cancelled_at: now(), cancelled_by: by })
    .eq('id', orderId).in('status', by === 'admin' ? ['scheduled', ...OPEN] : ['scheduled', 'searching', 'queued', 'accepted', 'arrived'])
    .select('*'));
  if (!o) throw httpError(409, 'Bu buyurtmani bekor qilib bo\'lmaydi');
  if (o.driver_id && !o.queue_id) must(await db().from('drivers').update({ status: 'online' }).eq('id', o.driver_id).eq('status', 'busy'));
  if (o.driver_id) await pushDrivers([o.driver_id], { kind: 'cancel', tag: 'order-' + o.id, title: '❌ Buyurtma bekor qilindi', body: `#${o.id} · ${o.pickup_name || ''}`.trim() });
  if (o.queue_id || o.status === 'queued') await require('./queue').assign(o.route_id).catch(() => {});
  if (by === 'admin') await notifyClient(o, 'admin_cancelled');
  return o;
}

// Baho sabablari (past bahoda so'raladi, admin ko'radi)
const RATE_REASONS = ['Kech keldi', 'Qo\'pol muomala', 'Xavfli haydadi', 'Mashina iflos', 'Narx bo\'yicha kelishmovchilik', 'Yo\'lni bilmadi', 'Telefon bilan band edi', 'Boshqa'];

// Mijoz bahosi (faqat bir marta) va haydovchi reytingini qayta hisoblash
async function rateOrder(clientId, orderId, n, { reasons = [], comment = '' } = {}) {
  if (!(n >= 1 && n <= 5)) throw httpError(400, 'Baho 1 dan 5 gacha bo\'lsin');
  const why = n < 5 ? [...new Set((Array.isArray(reasons) ? reasons : []).filter((r) => RATE_REASONS.includes(r)))] : [];
  const [ord] = must(await db().from('orders').update({ rating: n, rating_reasons: why, rating_comment: String(comment || '').trim().slice(0, 300) })
    .eq('id', orderId).eq('client_id', clientId).eq('status', 'done').is('rating', null).select('*'));
  if (!ord) throw httpError(409, 'Bu safarni baholab bo\'lmaydi yoki u allaqachon baholangan');
  if (ord.driver_id) {
    const rated = must(await db().from('orders').select('rating').eq('driver_id', ord.driver_id).not('rating', 'is', null));
    const avg = rated.reduce((s, x) => s + x.rating, 0) / rated.length;
    must(await db().from('drivers').update({ rating: Math.round(avg * 100) / 100 }).eq('id', ord.driver_id));
  }
  return ord;
}

// Kutish to'lovi: haydovchi yetib kelgandan keyin bepul daqiqalardan oshgan har bir daqiqa uchun
function waitFee(cfg, arrivedAt, startedAt) {
  if (!arrivedAt || !startedAt || !cfg.per_min) return 0;
  const min = (new Date(startedAt) - new Date(arrivedAt)) / 60000 - (cfg.free_min || 0);
  return min > 0 ? Math.ceil(min) * cfg.per_min : 0;
}

// Chat xabarlari
async function orderMessages(orderId) {
  return must(await db().from('order_messages').select('id,sender,text,created_at').eq('order_id', orderId).order('id').limit(200));
}
async function postMessage(order, sender, text) {
  text = String(text || '').trim().slice(0, 300);
  if (!text) throw httpError(400, 'Xabar bo\'sh');
  if (!ACTIVE.includes(order.status)) throw httpError(409, 'Chat faqat faol buyurtmada ishlaydi');
  const { count } = await db().from('order_messages').select('id', { count: 'exact', head: true }).eq('order_id', order.id);
  if ((count || 0) >= 200) throw httpError(429, 'Xabarlar soni chegarasiga yetildi');
  const msg = must(await db().from('order_messages').insert({ order_id: order.id, sender, text }).select('id,sender,text,created_at').single());
  if (sender === 'client' && order.driver_id) await pushDrivers([order.driver_id], { kind: 'chat', tag: 'chat-' + order.id, title: '💬 Mijozdan xabar', body: text, ttl: 600 });
  return msg;
}

module.exports = {
  ACTIVE, OPEN, esc, refs, activePoints, nearestPlace, detectRoute, etaMinutes,
  dispatchOrder, createOrder, expireStale, activateScheduled, notifyClient, cancelOrder, rateOrder, driverCard,
  checkPromo, waitFee, orderMessages, postMessage, RATE_REASONS
};
