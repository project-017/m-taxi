// Admin Telegram boti — webhook (Telegram → /api/adminbot)
// Faqat ro'yxatdagi adminlarga javob beradi. Yangi admin bir martalik taklif havolasi orqali qo'shiladi.
const { db, must } = require('./_lib/db');
const { safeEqual } = require('./_lib/auth');
const { tg } = require('./_lib/telegram');
const { som, dayStartTashkent } = require('./_lib/util');
const { OPEN } = require('./_lib/orders');
const { getAdminBot, isAdmin, claimInvite, setAdminMenu } = require('./_lib/adminbot');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(200).json({ ok: true, info: 'm-taxi admin bot webhook' });
  try {
    const cfg = await getAdminBot();
    const header = req.headers['x-telegram-bot-api-secret-token'] || '';
    if (!cfg.token || !cfg.secret || !safeEqual(header, cfg.secret)) return res.status(401).json({ ok: false });
    const update = typeof req.body === 'object' ? req.body : JSON.parse(req.body || '{}');
    await handle(cfg, update);
  } catch (e) {
    console.error('adminbot update error', e);
  }
  res.status(200).json({ ok: true });
};

async function handle(cfg, update) {
  const m = update.message;
  if (!m || !m.from || m.from.is_bot || m.chat.type !== 'private') return;
  const send = (text, reply_markup) => tg(cfg.token, 'sendMessage', { chat_id: m.chat.id, text, parse_mode: 'HTML', reply_markup }).catch(() => {});
  const text = String(m.text || '').trim();
  const openKb = { inline_keyboard: [[{ text: '⚙️ Boshqaruv panelini ochish', web_app: { url: cfg.app_url } }]] };

  if (text.startsWith('/start ')) {
    const code = text.slice(7).trim();
    if (await claimInvite(code, m.from)) {
      return send(`✅ Siz m-taxi administratori sifatida qo'shildingiz, <b>${escape(m.from.first_name)}</b>!\n\nPastdagi «⚙️ Boshqaruv» tugmasi orqali panelni oching. Yangi buyurtma, SOS va boshqa muhim hodisalar haqida shu yerga xabar keladi.`, openKb);
    }
  }

  if (!isAdmin(cfg, m.from.id)) {
    return send('⛔ Bu bot faqat m-taxi administratorlari uchun.\n\nTaksi chaqirish uchun mijozlar botidan foydalaning.');
  }

  if (text === '/stats') return send(await statsText(), openKb);

  await setAdminMenu(cfg, m.from.id);
  return send('⚙️ <b>m-taxi boshqaruv paneli</b>\n\nStatistika, buyurtmalar, bekatlar, haydovchilar va mijozlar — pastdagi tugma orqali.\n\n/stats — bugungi qisqa hisobot', openKb);
}

const escape = (s) => String(s || '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

async function statsText() {
  const today = dayStartTashkent();
  const [orders, drivers, active] = await Promise.all([
    db().from('orders').select('status,price').gte('created_at', today).then(must),
    db().from('drivers').select('status,blocked').eq('blocked', false).then(must),
    db().from('orders').select('id', { count: 'exact', head: true }).in('status', OPEN)
  ]);
  const done = orders.filter((o) => o.status === 'done');
  return `📊 <b>Bugun</b>\n\n` +
    `🧾 Buyurtmalar: <b>${orders.length}</b>\n` +
    `✅ Yakunlangan: <b>${done.length}</b>\n` +
    `❌ Bekor / topilmagan: <b>${orders.filter((o) => ['cancelled', 'expired'].includes(o.status)).length}</b>\n` +
    `💰 Tushum: <b>${som(done.reduce((s, o) => s + (o.price || 0), 0))}</b>\n\n` +
    `🔴 Hozir faol buyurtmalar: <b>${active.count || 0}</b>\n` +
    `🚕 Liniyada: <b>${drivers.filter((d) => d.status !== 'offline').length}</b> / ${drivers.length} haydovchi`;
}
