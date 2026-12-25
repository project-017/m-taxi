// Mijoz Telegram boti — webhook (Telegram → /api/bot)
// Taksi chaqirish Telegram Mini App orqali bo'ladi; bot esa ilovani ochadi,
// telefon raqamni qabul qiladi va buyurtma holati haqida xabar beradi.
const { db, must, getSetting } = require('./_lib/db');
const { safeEqual } = require('./_lib/auth');
const { tg } = require('./_lib/telegram');
const { som, cleanPhone, fmtPhone } = require('./_lib/util');
const { OPEN, esc, refs, cancelOrder, rateOrder } = require('./_lib/orders');
const { parseRef, attachReferrer, referralInfo } = require('./_lib/referral');

const B = { orders: '📋 Buyurtmalarim', contact: '☎️ Aloqa', phone: '📱 Raqamni yuborish', invite: '🎁 Do\'st taklif qilish' };
const STATUS = {
  searching: '🔎 Haydovchi qidirilmoqda', accepted: '🚕 Haydovchi yo\'lda', arrived: '📍 Haydovchi yetib kelgan',
  ontrip: '🛣 Safarda', done: '✅ Yakunlangan', cancelled: '❌ Bekor qilingan', expired: '⌛ Haydovchi topilmagan'
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).json({ ok: true, info: 'm-taxi bot webhook' });
  try {
    const bot = await getSetting('bot');
    const header = req.headers['x-telegram-bot-api-secret-token'] || '';
    if (!bot.token || !bot.secret || !safeEqual(header, bot.secret)) return res.status(401).json({ ok: false });
    const update = typeof req.body === 'object' ? req.body : JSON.parse(req.body || '{}');
    await handleUpdate(bot, update);
  } catch (e) {
    console.error('bot update error', e);
  }
  // Telegram'ga har doim 200 qaytaramiz, aks holda u xabarni qayta-qayta yuboradi
  res.status(200).json({ ok: true });
};

async function handleUpdate(bot, update) {
  const api = (method, params) => tg(bot.token, method, params).catch((e) => console.error(method, e.message));
  const from = update.message?.from || update.callback_query?.from;
  if (!from || from.is_bot) return;
  if (update.message && update.message.chat.type !== 'private') return;

  let client = must(await db().from('clients').select('*').eq('id', from.id).maybeSingle());
  if (!client) {
    client = must(await db().from('clients').insert({ id: from.id, username: from.username || null, state: 'menu' }).select('*').single());
  } else {
    db().from('clients').update({ last_seen: new Date().toISOString(), username: from.username || null }).eq('id', from.id).then(() => {});
  }
  const chat_id = from.id;
  const send = (text, reply_markup, extra = {}) => api('sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup, ...extra });
  if (client.blocked) return send('⛔ Hisobingiz bloklangan. Batafsil ma\'lumot uchun dispetcherga murojaat qiling.');

  const appUrl = bot.app_url;
  const menuKb = {
    keyboard: [
      ...(appUrl ? [[{ text: '🚕 Taksi chaqirish', web_app: { url: appUrl } }]] : []),
      [{ text: B.orders }, { text: B.contact }],
      [{ text: B.invite }],
      ...(client.phone ? [] : [[{ text: B.phone, request_contact: true }]])
    ],
    resize_keyboard: true
  };
  const openKb = appUrl ? { inline_keyboard: [[{ text: '🚕 m-taxi ilovasini ochish', web_app: { url: appUrl } }]] } : undefined;
  const welcome = (name) => send(
    `Assalomu alaykum${name ? ', <b>' + esc(name) + '</b>' : ''}! 👋\n🚕 <b>Mudin M-Taksi</b>ga xush kelibsiz!\n\n` +
    'Taksi chaqirish — atigi 3 qadam:\n' +
    '1️⃣ Xaritada joyingizni belgilang\n' +
    '2️⃣ Qayerga borishingizni tanlang\n' +
    '3️⃣ «Haydovchi qidirish»ni bosing — qolganini biz hal qilamiz 😉\n\n' +
    '🗺 Mashina qayerdaligini va qachon yetib kelishini jonli kuzatasiz.\n' +
    '🕐 Oldindan buyurtma, 📦 pochta va 👤 yaqinlaringizga taksi ham bor.\n\n👇 Boshlash uchun tugmani bosing',
    openKb || menuKb
  ).then(() => send('Pastdagi menyudan ham foydalanishingiz mumkin.', menuKb));

  // ------------- Inline tugmalar -------------
  if (update.callback_query) {
    const cq = update.callback_query;
    const [act, a, b] = String(cq.data || '').split(':');
    const answer = (text) => api('answerCallbackQuery', { callback_query_id: cq.id, text });
    const msg = cq.message;

    if (act === 'cancel') {
      const o = must(await db().from('orders').select('*').eq('id', a).maybeSingle());
      if (!o || String(o.client_id) !== String(client.id)) return answer('Buyurtma topilmadi');
      try {
        await cancelOrder(o.id, 'client');
        await answer('Buyurtma bekor qilindi');
        if (msg) api('editMessageReplyMarkup', { chat_id, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } });
        return send(`❌ Buyurtma #${o.id} bekor qilindi.`);
      } catch (e) {
        return answer(e.message);
      }
    }

    if (act === 'rate') {
      try {
        const ord = await rateOrder(client.id, a, Number(b));
        await answer('Rahmat!');
        if (msg) await api('editMessageText', { chat_id, message_id: msg.message_id, text: `✅ Safar #${ord.id} yakunlandi.\nBahoingiz: ${'⭐'.repeat(Number(b))}\n\nm-taxi'ni tanlaganingiz uchun rahmat!` });
      } catch (e) {
        await answer(e.message);
      }
      return;
    }
    return answer();
  }

  // ------------- Oddiy xabarlar -------------
  const m = update.message;
  const text = (m.text || '').trim();

  // Telefon raqam (ilovadagi «Raqamni ulashish» tugmasi ham shu yerga yuboradi)
  if (m.contact) {
    if (m.contact.user_id && m.contact.user_id !== from.id) return send('⚠️ Iltimos, <b>o\'zingizning</b> raqamingizni yuboring.');
    const phone = cleanPhone(m.contact.phone_number);
    must(await db().from('clients').update({ phone }).eq('id', client.id));
    client.phone = phone;
    return send(`✅ Raqamingiz saqlandi: <b>${fmtPhone(phone)}</b>`, { ...menuKb, keyboard: menuKb.keyboard.filter((r) => r[0].text !== B.phone) });
  }

  if (text === '/start' || text.startsWith('/start ') || text === '/app') {
    const ref = parseRef(text.split(' ')[1]);
    const gift = ref ? await attachReferrer(client, ref).catch((e) => { console.error('ref attach', e.message); return null; }) : null;
    await welcome(client.full_name);
    if (gift && gift.code) {
      return send(`🎁 Sizni do'stingiz taklif qildi — birinchi safaringiz uchun sovg'a!\n\n<b>${som(gift.amount)}</b> chegirma promokodi:\n<code>${gift.code}</code>\n\nBuyurtma berishda «🎁 Promokod» tugmasini bosing — kod o'sha yerda tayyor turadi.`);
    }
    return;
  }

  if (text === B.invite || text === '/invite') {
    const r = await referralInfo(client.id, bot.username);
    if (!r.enabled || !r.link) return send('🎁 Taklif dasturi hozircha faol emas.');
    const share = `https://t.me/share/url?url=${encodeURIComponent(r.link)}&text=${encodeURIComponent(`🚕 Mudin M-Taksi — taksini xaritadan bir tugma bilan chaqiring! Havola orqali kirsangiz, birinchi safarga ${som(r.friend_amount)} chegirma 🎁`)}`;
    return send(
      `🎁 <b>Do'stlaringizni taklif qiling!</b>\n\n` +
      `👥 Do'stingiz havolangiz orqali kirsa — birinchi safariga <b>${som(r.friend_amount)}</b> chegirma oladi.\n` +
      `💰 U birinchi safarini yakunlagach — sizga <b>${som(r.inviter_amount)}</b> bonus promokod beriladi.\n\n` +
      `Sizning havolangiz:\n${r.link}\n\n` +
      `📊 Taklif qilganlaringiz: <b>${r.invited}</b> · bonus olinganlar: <b>${r.rewarded}</b>` +
      (r.promos.length ? `\n\n🎟 Ishlatilmagan promokodlaringiz:\n${r.promos.map((p) => `<code>${p.code}</code> — ${som(p.amount)}`).join('\n')}` : ''),
      { inline_keyboard: [[{ text: '📤 Do\'stlarga yuborish', url: share }]] },
      { link_preview_options: { is_disabled: true } }
    );
  }

  if (text === B.orders || text === '/orders') {
    const { routes } = await refs();
    const list = must(await db().from('orders').select('*, drivers!orders_driver_id_fkey(full_name, car_number, phone)').eq('client_id', client.id).order('created_at', { ascending: false }).limit(5));
    if (!list.length) return send('📋 Sizda hali buyurtmalar yo\'q.', openKb);
    for (const o of list.reverse()) {
      const r = routes.find((x) => x.id === o.route_id);
      const d = o.drivers;
      const t = `<b>#${o.id}</b> · ${esc(r?.name || o.route_id)}\n${STATUS[o.status]}\n💰 ${som(o.price)} · 👥 ${o.passengers} kishi\n🕒 ${new Date(o.created_at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` +
        (d && OPEN.includes(o.status) ? `\n🚗 ${esc(d.full_name)} · ${esc(d.car_number)} · ${fmtPhone(d.phone)}` : '');
      const kb = ['searching', 'queued', 'accepted', 'arrived'].includes(o.status) ? { inline_keyboard: [[{ text: '❌ Bekor qilish', callback_data: `cancel:${o.id}` }]] } : undefined;
      await send(t, kb);
    }
    return;
  }

  if (text === B.contact) {
    const g = await getSetting('general');
    const lines = ['☎️ <b>m-taxi dispetcheri</b>'];
    if (g.support_phone) lines.push('Telefon: ' + fmtPhone(g.support_phone));
    if (g.support_username) lines.push('Telegram: @' + esc(String(g.support_username).replace('@', '')));
    if (lines.length === 1) lines.push('Aloqa ma\'lumotlari tez orada qo\'shiladi.');
    return send(lines.join('\n'));
  }

  return welcome(client.full_name);
}
