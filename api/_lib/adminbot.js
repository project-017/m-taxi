// Admin Telegram boti: boshqaruv Mini App'ini ochadi va adminlarga muhim hodisalar haqida xabar yuboradi.
// Sozlamalar bazada (settings.admin_bot): token, secret, username, admins [{id, name}], invites [{code, exp}], notify {...}
// Bot tokeni hech qachon kodga yozilmaydi.
const crypto = require('crypto');
const { getSetting, setSetting, httpError } = require('./db');
const { tg } = require('./telegram');

const KEY = 'admin_bot';
const NOTIFY_DEFAULT = { orders: true, sos: true, expired: true };
const BOT_DESCRIPTION = '⚙️ m-taxi boshqaruv paneli.\n\nBu bot faqat administratorlar uchun: statistika, buyurtmalar, bekatlar, haydovchilar va mijozlar — hammasi telefoningizda. Yangi buyurtma va SOS haqida darhol xabar beradi.';

async function getAdminBot() {
  const s = await getSetting(KEY);
  return { admins: [], invites: [], ...s, notify: { ...NOTIFY_DEFAULT, ...(s.notify || {}) } };
}
const isAdmin = (cfg, id) => cfg.admins.some((a) => Number(a.id) === Number(id));
const baseUrl = (req) => `https://${req.headers['x-forwarded-host'] || req.headers.host}`;

// Botni ulash yoki tokenni almashtirish
async function setupAdminBot(token, req) {
  token = String(token || '').trim();
  if (!/^\d{5,15}:[\w-]{30,}$/.test(token)) throw httpError(400, 'Bot tokeni noto\'g\'ri ko\'rinishda');
  const info = await tg(token, 'getMe');
  const cur = await getAdminBot();
  const client = await getSetting('bot');
  if (client.token && client.token === token) throw httpError(400, 'Bu mijozlar botining tokeni. Admin uchun alohida bot kerak');
  const secret = cur.token === token && cur.secret ? cur.secret : crypto.randomBytes(24).toString('hex');
  const base = baseUrl(req);
  await tg(token, 'setWebhook', { url: base + '/api/adminbot', secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  await tg(token, 'setMyCommands', { commands: [{ command: 'start', description: 'Boshqaruv paneli' }, { command: 'stats', description: 'Bugungi qisqa hisobot' }] }).catch(() => {});
  await tg(token, 'setMyDescription', { description: BOT_DESCRIPTION }).catch(() => {});
  await tg(token, 'setMyShortDescription', { short_description: 'm-taxi administratorlari uchun boshqaruv paneli' }).catch(() => {});
  const next = { ...cur, token, secret, username: info.username, name: info.first_name, app_url: base + '/adminapp/', connected_at: new Date().toISOString() };
  // Bot almashsa — eski adminlar yangi botda ham admin bo'lib qoladi; ularga menyu tugmasini qayta o'rnatamiz
  for (const a of next.admins) await setAdminMenu(next, a.id);
  return setSetting(KEY, next);
}

async function setAdminMenu(cfg, chatId) {
  await tg(cfg.token, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: '⚙️ Boshqaruv', web_app: { url: cfg.app_url } } }).catch(() => {});
}

// Bir martalik taklif havolasi (24 soat amal qiladi): shu havolani ochgan Telegram akkaunt admin bo'ladi
async function createInvite() {
  const cfg = await getAdminBot();
  if (!cfg.token) throw httpError(400, 'Avval admin botni ulang');
  const code = crypto.randomBytes(12).toString('base64url');
  const invites = cfg.invites.filter((i) => i.exp > Date.now()).concat({ code, exp: Date.now() + 86400e3 });
  await setSetting(KEY, { ...cfg, invites });
  return { link: `https://t.me/${cfg.username}?start=${code}`, expires_at: new Date(Date.now() + 86400e3).toISOString() };
}

// Taklif kodini ishlatish. Muvaffaqiyatli bo'lsa — admin qo'shiladi va kod o'chadi
async function claimInvite(code, user) {
  const cfg = await getAdminBot();
  const inv = cfg.invites.find((i) => i.code === code && i.exp > Date.now());
  if (!inv) return false;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') + (user.username ? ` (@${user.username})` : '');
  const admins = cfg.admins.filter((a) => Number(a.id) !== Number(user.id)).concat({ id: user.id, name, added_at: new Date().toISOString() });
  const next = { ...cfg, admins, invites: cfg.invites.filter((i) => i.code !== code && i.exp > Date.now()) };
  await setSetting(KEY, next);
  await setAdminMenu(next, user.id);
  return true;
}

async function removeAdmin(id) {
  const cfg = await getAdminBot();
  await setSetting(KEY, { ...cfg, admins: cfg.admins.filter((a) => Number(a.id) !== Number(id)) });
  if (cfg.token) await tg(cfg.token, 'setChatMenuButton', { chat_id: Number(id), menu_button: { type: 'commands' } }).catch(() => {});
}

// Barcha adminlarga xabar. type: 'orders' | 'sos' | 'expired' (sozlamada o'chirilgan bo'lsa yuborilmaydi)
async function notifyAdmins(type, text, orderId) {
  try {
    const cfg = await getAdminBot();
    if (!cfg.token || !cfg.admins.length || (type && cfg.notify[type] === false)) return;
    const reply_markup = cfg.app_url ? { inline_keyboard: [[{ text: '⚙️ Boshqaruvda ochish', web_app: { url: cfg.app_url + (orderId ? '#order-' + orderId : '') } }]] } : undefined;
    await Promise.all(cfg.admins.map((a) => tg(cfg.token, 'sendMessage', { chat_id: a.id, text, parse_mode: 'HTML', reply_markup, link_preview_options: { is_disabled: true } }).catch(() => {})));
  } catch (e) {
    console.error('notifyAdmins', e.message);
  }
}

module.exports = { getAdminBot, isAdmin, setupAdminBot, setAdminMenu, createInvite, claimInvite, removeAdmin, notifyAdmins };
