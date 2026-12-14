// Mijoz Telegram boti — webhook (Telegram → /api/bot)
const { db, must, getSetting } = require('./_lib/db');
const { safeEqual } = require('./_lib/auth');
const { tg } = require('./_lib/telegram');
const { quote, estimateFrom, inRegion, som, cleanPhone, fmtPhone } = require('./_lib/util');
const { OPEN, esc, refs, dispatchOrder, cancelOrder } = require('./_lib/orders');

const B = {
  sendPhone: '📱 Telefon raqamni yuborish',
  sendLoc: '📍 Joylashuvimni yuborish',
  cancel: '❌ Bekor qilish',
  noDest: '➡️ Manzilsiz davom etish',
  orders: '📋 Buyurtmalarim',
  profile: '👤 Profil',
  contact: '☎️ Aloqa'
};
const STATUS = {
  searching: '🔎 Haydovchi qidirilmoqda', accepted: '🚕 Haydovchi yo\'lda', arrived: '📍 Haydovchi yetib kelgan',
  ontrip: '🛣 Safarda', done: '✅ Yakunlangan', cancelled: '❌ Bekor qilingan', expired: '⌛ Haydovchi topilmagan'
};

const routeLabel = (r) => (r.from_place === r.to_place ? '🏘 ' : '🚕 ') + r.name;

function menuKb(routes) {
  const active = routes.filter((r) => r.active);
  const rows = active.filter((r) => r.from_place === r.to_place).map((r) => [{ text: routeLabel(r) }]);
  const inter = active.filter((r) => r.from_place !== r.to_place);
  for (let i = 0; i < inter.length; i += 2) rows.push(inter.slice(i, i + 2).map((r) => ({ text: routeLabel(r) })));
  rows.push([{ text: B.orders }, { text: B.profile }], [{ text: B.contact }]);
  return { keyboard: rows, resize_keyboard: true };
}
const locKb = (extra = []) => ({ keyboard: [[{ text: B.sendLoc, request_location: true }], ...extra.map((t) => [{ text: t }]), [{ text: B.cancel }]], resize_keyboard: true });

function routeCard(route, places, client, pax) {
  const point = client.lat ? { lat: client.lat, lng: client.lng } : null;
  const est = estimateFrom(route, places, point);
  const intra = route.from_place === route.to_place;
  const text = `${intra ? '🏘' : '🚕'} <b>${esc(route.name)}</b>\n\n` +
    `💰 Taxminiy narx: <b>${intra ? som(route.min_price) + ' dan' : '~' + som(est.price)}</b>\n` +
    (intra ? '' : `📏 Masofa: ~${est.km} km\n`) +
    `<i>Aniq narx siz turgan joyga qarab hisoblanadi.</i>\n\n👥 Yo'lovchilar soni: <b>${pax}</b>`;
  const kb = {
    inline_keyboard: [
      [1, 2, 3, 4].map((n) => ({ text: (n === pax ? '✅ ' : '') + n + ' kishi', callback_data: `pax:${route.id}:${n}` })),
      [{ text: '🔍 Haydovchi qidirish', callback_data: `find:${route.id}:${pax}` }]
    ]
  };
  return { text, kb };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).json({ ok: true, info: 'm-taxi bot webhook' });
  try {
    const bot = await getSetting('bot');
    const header = req.headers['x-telegram-bot-api-secret-token'] || '';
    if (!bot.token || !bot.secret || !safeEqual(header, bot.secret)) return res.status(401).json({ ok: false });
    const update = typeof req.body === 'object' ? req.body : JSON.parse(req.body || '{}');
    await handleUpdate(bot.token, update);
  } catch (e) {
    console.error('bot update error', e);
  }
  // Telegram'ga har doim 200 qaytaramiz, aks holda u xabarni qayta-qayta yuboradi
  res.status(200).json({ ok: true });
};

async function handleUpdate(token, update) {
  const api = (method, params) => tg(token, method, params).catch((e) => console.error(method, e.message));
  const from = update.message?.from || update.callback_query?.from;
  if (!from || from.is_bot) return;
  if (update.message && update.message.chat.type !== 'private') return;

  let client = must(await db().from('clients').select('*').eq('id', from.id).maybeSingle());
  if (!client) {
    client = must(await db().from('clients').insert({ id: from.id, username: from.username || null }).select('*').single());
  } else {
    db().from('clients').update({ last_seen: new Date().toISOString(), username: from.username || null }).eq('id', from.id).then(() => {});
  }
  const chat_id = from.id;
  const send = (text, reply_markup, extra = {}) => api('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup, ...extra });
  const setState = async (state, state_data = {}, patch = {}) => {
    Object.assign(client, { state, state_data, ...patch });
    must(await db().from('clients').update({ state, state_data, ...patch }).eq('id', client.id));
  };

  if (client.blocked) return send('⛔ Hisobingiz bloklangan. Batafsil ma\'lumot uchun dispetcherga murojaat qiling.');

  const { routes, places } = await refs();
  const showMenu = (text) => send(text || '🏠 Asosiy menyu. Yo\'nalishni tanlang:', menuKb(routes));

  // ------------- Inline tugmalar -------------
  if (update.callback_query) {
    const cq = update.callback_query;
    const [act, a, b] = String(cq.data || '').split(':');
    const answer = (text) => api('answerCallbackQuery', { callback_query_id: cq.id, text });
    const msg = cq.message;

    if (act === 'pax' || act === 'find') {
      const route = routes.find((r) => r.id === a && r.active);
      const pax = Math.min(4, Math.max(1, Number(b) || 1));
      if (!route) return answer('Bu yo\'nalish hozir faol emas');
      if (act === 'pax') {
        const card = routeCard(route, places, client, pax);
        await api('editMessageText', { chat_id, message_id: msg.message_id, text: card.text, parse_mode: 'HTML', reply_markup: card.kb });
        return answer(`${pax} kishi`);
      }
      const activeOrder = must(await db().from('orders').select('id').eq('client_id', client.id).in('status', OPEN).limit(1));
      if (activeOrder.length) { await answer(); return send('ℹ️ Sizda faol buyurtma bor. Avval uni yakunlang yoki bekor qiling: ' + B.orders); }
      await answer();
      await setState('await_pickup', { route: route.id, pax });
      return send(`📍 <b>${esc(route.name)}</b>\n\nHozir turgan joyingizni yuboring — pastdagi <b>«${B.sendLoc}»</b> tugmasini bosing.\n\n<i>Boshqa joydan chiqmoqchi bo'lsangiz: 📎 → Joylashuv → xaritadan belgilang.</i>`, locKb());
    }

    if (act === 'cancel') {
      const o = must(await db().from('orders').select('*').eq('id', a).maybeSingle());
      if (!o || o.client_id !== client.id) return answer('Buyurtma topilmadi');
      try {
        await cancelOrder(o.id, 'client');
        await answer('Buyurtma bekor qilindi');
        if (msg) api('editMessageReplyMarkup', { chat_id, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } });
        return send(`❌ Buyurtma #${o.id} bekor qilindi.`, menuKb(routes));
      } catch (e) {
        return answer(e.message);
      }
    }

    if (act === 'rate') {
      const n = Number(b);
      if (!(n >= 1 && n <= 5)) return answer();
      // Faqat bir marta baholash mumkin: rating NULL bo'lgandagina yangilanadi
      const [ord] = must(await db().from('orders').update({ rating: n })
        .eq('id', a).eq('client_id', client.id).eq('status', 'done').is('rating', null).select('*'));
      if (!ord) return answer('Bu safar allaqachon baholangan');
      if (ord.driver_id) {
        const rated = must(await db().from('orders').select('rating').eq('driver_id', ord.driver_id).not('rating', 'is', null));
        const avg = rated.reduce((s, x) => s + x.rating, 0) / rated.length;
        must(await db().from('drivers').update({ rating: Math.round(avg * 100) / 100 }).eq('id', ord.driver_id));
      }
      await answer('Rahmat!');
      if (msg) await api('editMessageText', { chat_id, message_id: msg.message_id, text: `✅ Safar #${ord.id} yakunlandi.\nBahoingiz: ${'⭐'.repeat(n)}\n\nm-taxi'ni tanlaganingiz uchun rahmat!` });
      return;
    }

    if (act === 'reg') {
      await answer();
      await setState('reg_phone');
      return send('📱 Telefon raqamingizni yuboring:', { keyboard: [[{ text: B.sendPhone, request_contact: true }]], resize_keyboard: true });
    }
    return answer();
  }

  // ------------- Oddiy xabarlar -------------
  const m = update.message;
  const text = (m.text || '').trim();

  if (text === '/start' || text.startsWith('/start ')) {
    if (client.phone && client.full_name && client.lat) {
      await setState('menu');
      return showMenu(`Assalomu alaykum, <b>${esc(client.full_name)}</b>! 👋\n\n<b>m-taxi</b> — Mudin va atrofidagi qishloqlar uchun taksi xizmati.\nQayerga boramiz?`);
    }
    await setState('reg_phone');
    return send('Assalomu alaykum! 👋\n<b>m-taxi</b> botiga xush kelibsiz.\n\nRo\'yxatdan o\'tish uchun telefon raqamingizni yuboring 👇',
      { keyboard: [[{ text: B.sendPhone, request_contact: true }]], resize_keyboard: true });
  }

  // Ro'yxatdan o'tish bosqichlari
  if (client.state === 'reg_phone') {
    if (!m.contact) return send('Iltimos, pastdagi <b>«' + B.sendPhone + '»</b> tugmasini bosing 👇', { keyboard: [[{ text: B.sendPhone, request_contact: true }]], resize_keyboard: true });
    if (m.contact.user_id && m.contact.user_id !== from.id) return send('⚠️ Iltimos, <b>o\'zingizning</b> raqamingizni tugma orqali yuboring.');
    await setState('reg_name', {}, { phone: cleanPhone(m.contact.phone_number) });
    return send('✍️ Ism va familiyangizni yozing:\n<i>Masalan: Alisher Karimov</i>', { remove_keyboard: true });
  }
  if (client.state === 'reg_name') {
    if (text.length < 3 || text.length > 60 || text.startsWith('/') || !/\p{L}/u.test(text)) return send('Iltimos, ism va familiyangizni to\'g\'ri yozing (3–60 harf).');
    await setState('reg_location', {}, { full_name: text });
    return send(`Rahmat, <b>${esc(text)}</b>!\n\n📍 Endi yashash joyingiz lokatsiyasini yuboring — pastdagi tugmani bosing.`,
      { keyboard: [[{ text: B.sendLoc, request_location: true }]], resize_keyboard: true });
  }
  if (client.state === 'reg_location') {
    if (!m.location) return send('📍 Pastdagi <b>«' + B.sendLoc + '»</b> tugmasini bosing.', { keyboard: [[{ text: B.sendLoc, request_location: true }]], resize_keyboard: true });
    await setState('menu', {}, { lat: m.location.latitude, lng: m.location.longitude });
    return showMenu('🎉 Ro\'yxatdan o\'tdingiz!\n\nEndi yo\'nalishni tanlang va bir tugma bilan taksi chaqiring 👇');
  }

  // Buyurtma: chiqish joyi
  if (client.state === 'await_pickup') {
    if (text === B.cancel) { await setState('menu'); return showMenu('Bekor qilindi.'); }
    if (!m.location) return send('📍 Turgan joyingizni yuboring — <b>«' + B.sendLoc + '»</b> tugmasini bosing.', locKb());
    const pickup = { lat: m.location.latitude, lng: m.location.longitude };
    const route = routes.find((r) => r.id === client.state_data.route);
    if (!route) { await setState('menu'); return showMenu(); }
    if (route.from_place === route.to_place) {
      await setState('await_dest', { ...client.state_data, pickup });
      return send('🏁 Qayerga borasiz?\n\nManzilni yuboring: 📎 → <b>Joylashuv</b> → xaritadan belgilang.\nYoki manzilni haydovchiga og\'zaki aytasiz — pastdagi tugmani bosing.',
        { keyboard: [[{ text: B.noDest }], [{ text: B.cancel }]], resize_keyboard: true });
    }
    return createOrder(route, client.state_data.pax, pickup, null);
  }
  if (client.state === 'await_dest') {
    if (text === B.cancel) { await setState('menu'); return showMenu('Bekor qilindi.'); }
    const route = routes.find((r) => r.id === client.state_data.route);
    if (!route) { await setState('menu'); return showMenu(); }
    if (m.location) return createOrder(route, client.state_data.pax, client.state_data.pickup, { lat: m.location.latitude, lng: m.location.longitude });
    if (text === B.noDest) return createOrder(route, client.state_data.pax, client.state_data.pickup, null);
    return send('🏁 Manzil lokatsiyasini yuboring yoki «' + B.noDest + '» tugmasini bosing.');
  }

  // Asosiy menyu
  const route = routes.find((r) => r.active && (routeLabel(r) === text || r.name === text));
  if (route) {
    const card = routeCard(route, places, client, 1);
    return send(card.text, card.kb);
  }

  if (text === B.orders) {
    const list = must(await db().from('orders').select('*, drivers!orders_driver_id_fkey(full_name, car_number, phone)').eq('client_id', client.id).order('created_at', { ascending: false }).limit(5));
    if (!list.length) return showMenu('📋 Sizda hali buyurtmalar yo\'q.');
    for (const o of list.reverse()) {
      const r = routes.find((x) => x.id === o.route_id);
      const d = o.drivers;
      const t = `<b>#${o.id}</b> · ${esc(r?.name || o.route_id)}\n${STATUS[o.status]}\n💰 ${som(o.price)} · 👥 ${o.passengers} kishi\n🕒 ${new Date(o.created_at).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` +
        (d && OPEN.includes(o.status) ? `\n🚗 ${esc(d.full_name)} · ${esc(d.car_number)} · ${fmtPhone(d.phone)}` : '');
      const kb = ['searching', 'accepted', 'arrived'].includes(o.status) ? { inline_keyboard: [[{ text: '❌ Bekor qilish', callback_data: `cancel:${o.id}` }]] } : undefined;
      await send(t, kb);
    }
    return;
  }

  if (text === B.profile) {
    return send(`👤 <b>Profil</b>\n\nIsm: <b>${esc(client.full_name)}</b>\nTelefon: <b>${fmtPhone(client.phone)}</b>\nRo'yxatdan o'tgan: ${new Date(client.created_at).toLocaleDateString('uz-UZ')}`,
      { inline_keyboard: [[{ text: '✏️ Ma\'lumotlarni yangilash', callback_data: 'reg:restart' }]] });
  }

  if (text === B.contact) {
    const g = await getSetting('general');
    const lines = ['☎️ <b>m-taxi dispetcheri</b>'];
    if (g.support_phone) lines.push('Telefon: ' + fmtPhone(g.support_phone));
    if (g.support_username) lines.push('Telegram: @' + esc(String(g.support_username).replace('@', '')));
    if (lines.length === 1) lines.push('Aloqa ma\'lumotlari tez orada qo\'shiladi.');
    return send(lines.join('\n'));
  }

  return showMenu();

  // ---------- Buyurtma yaratish ----------
  async function createOrder(route, pax, pickup, dest) {
    const busy = must(await db().from('orders').select('id').eq('client_id', client.id).in('status', OPEN).limit(1));
    if (busy.length) { await setState('menu'); return showMenu('ℹ️ Sizda faol buyurtma bor: ' + B.orders); }
    if (!inRegion(pickup.lat, pickup.lng)) {
      await setState('menu');
      return showMenu('⚠️ Yuborilgan joylashuv Qashqadaryo viloyatidan tashqarida. m-taxi faqat Mudin, Koson va Qarshi yo\'nalishlarida ishlaydi.');
    }
    const q = quote(route, places, pickup, dest);
    const order = must(await db().from('orders').insert({
      client_id: client.id, route_id: route.id, passengers: pax || 1,
      pickup_lat: pickup.lat, pickup_lng: pickup.lng,
      dest_lat: dest?.lat ?? null, dest_lng: dest?.lng ?? null,
      distance_km: q.km, price: q.price
    }).select('*').single());
    await setState('menu', {}, { lat: pickup.lat, lng: pickup.lng });
    const sent = await dispatchOrder(order);
    await send(`✅ <b>Buyurtma #${order.id} qabul qilindi</b>`, menuKb(routes));
    return send(
      `🚕 <b>${esc(route.name)}</b>\n👥 ${order.passengers} kishi\n` + (q.km ? `📏 ~${q.km} km\n` : '') +
      `💰 Narx: <b>${som(q.price)}</b> (naqd)\n\n` +
      (sent
        ? `🔎 Buyurtmangiz sizga eng yaqin <b>${sent} ta</b> haydovchiga yuborildi. Haydovchi qabul qilishi bilan xabar beramiz.`
        : '🔎 Hozir yaqin atrofda bo\'sh haydovchi yo\'q. Buyurtmangiz barcha haydovchilarga ko\'rinadi — kim birinchi bo\'shasa, qabul qiladi.'),
      { inline_keyboard: [[{ text: '❌ Buyurtmani bekor qilish', callback_data: `cancel:${order.id}` }]] }
    );
  }
}
