// Telegram Bot API bilan ishlash
const { getSetting, httpError } = require('./db');

async function tg(token, method, params = {}) {
  const base = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';
  const r = await fetch(`${base}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) {
    const e = httpError(400, 'Telegram: ' + (data.description || r.status));
    e.tg = data;
    throw e;
  }
  return data.result;
}

// Sozlamalardagi bot orqali yuborish (xato bo'lsa jim o'tadi — asosiy jarayon to'xtamasin)
async function botSend(method, params) {
  try {
    const bot = await getSetting('bot');
    if (!bot.token) return null;
    return await tg(bot.token, method, params);
  } catch (e) {
    console.error('botSend', method, e.message);
    return null;
  }
}

module.exports = { tg, botSend };
