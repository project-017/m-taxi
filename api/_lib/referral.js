// Do'stni taklif qilish: har bir mijozning shaxsiy havolasi bor (t.me/<bot>?start=ref_<id>).
// Do'st havola orqali kelsa — unga darhol shaxsiy chegirma promokodi beriladi;
// do'st birinchi safarini yakunlaganda — taklif qilgan mijozga bonus promokod beriladi.
const crypto = require('crypto');
const { db, must, getSetting } = require('./db');
const { tg } = require('./telegram');
const { som } = require('./util');

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // chalkash harflarsiz (O/0, I/1)
const randCode = (prefix) => prefix + Array.from(crypto.randomBytes(5), (b) => ALPHA[b % ALPHA.length]).join('');

async function personalPromo(clientId, amount, days, prefix, note) {
  const expires_at = new Date(Date.now() + days * 86400000).toISOString();
  for (let i = 0; i < 5; i++) {
    const code = randCode(prefix);
    const { error } = await db().from('promos').insert({ code, amount, percent: 0, max_uses: 1, per_client: 1, expires_at, client_id: clientId, note });
    if (!error) return { code, amount, expires_at };
    if (error.code !== '23505') throw new Error(error.message); // takrorlangan kod bo'lsa — yana urinamiz
  }
  throw new Error('Promokod yaratib bo\'lmadi');
}

const refLink = (botUsername, clientId) => (botUsername ? `https://t.me/${botUsername}?start=ref_${clientId}` : null);
const parseRef = (payload) => { const m = /^ref_(\d{3,15})$/.exec(String(payload || '').trim()); return m ? Number(m[1]) : null; };

// Yangi mijozni taklif qilgan odamga bog'lash. Faqat hali birorta buyurtma bermagan mijoz uchun.
async function attachReferrer(client, inviterId) {
  const cfg = await getSetting('referral');
  if (!cfg.enabled || !inviterId || Number(inviterId) === Number(client.id) || client.referred_by) return null;
  const [inviter, { count }] = await Promise.all([
    db().from('clients').select('id,blocked').eq('id', inviterId).maybeSingle().then(must),
    db().from('orders').select('id', { count: 'exact', head: true }).eq('client_id', client.id)
  ]);
  if (!inviter || inviter.blocked || count) return null;
  // Faqat bir marta: referred_by bo'sh bo'lsa yoziladi
  const rows = must(await db().from('clients').update({ referred_by: inviterId }).eq('id', client.id).is('referred_by', null).select('id'));
  if (!rows.length) return null;
  client.referred_by = inviterId;
  if (!cfg.friend_amount) return { code: null };
  return personalPromo(client.id, cfg.friend_amount, cfg.days, 'DOST', 'Taklif orqali kelgan do\'st uchun');
}

// Do'st birinchi safarini yakunlaganda taklif qilgan mijozga bonus
async function rewardInviter(order) {
  try {
    const cfg = await getSetting('referral');
    if (!cfg.enabled || !cfg.inviter_amount) return;
    const rows = must(await db().from('clients').update({ ref_rewarded: true })
      .eq('id', order.client_id).not('referred_by', 'is', null).eq('ref_rewarded', false).select('referred_by,full_name'));
    if (!rows.length) return;
    const { referred_by: inviterId, full_name } = rows[0];
    const p = await personalPromo(inviterId, cfg.inviter_amount, cfg.days, 'BONUS', `Do'st taklifi uchun bonus (mijoz ${order.client_id})`);
    const bot = await getSetting('bot');
    if (!bot.token) return;
    const name = String(full_name || 'Do\'stingiz').split(' ')[0].replace(/[<>&]/g, '');
    await tg(bot.token, 'sendMessage', {
      chat_id: inviterId, parse_mode: 'HTML',
      text: `🎉 <b>${name}</b> sizning taklifingiz bilan birinchi safarini yakunladi!\n\n🎁 Sizga sovg'a — <b>${som(p.amount)}</b> chegirma:\n<code>${p.code}</code>\n\nKeyingi buyurtmada «🎁 Promokod» tugmasini bosib qo'llang. ${cfg.days} kun amal qiladi.\n\nYana do'stlaringizni taklif qiling — har biri uchun yangi bonus! 🚕`,
      ...(bot.app_url ? { reply_markup: { inline_keyboard: [[{ text: '🚕 Taksi chaqirish', web_app: { url: bot.app_url } }]] } } : {})
    }).catch(() => {});
  } catch (e) {
    console.error('referral reward', e.message);
  }
}

// Mijozning taklif ma'lumotlari: havola, statistika, ishlatilmagan shaxsiy promokodlar
async function referralInfo(clientId, botUsername) {
  const cfg = await getSetting('referral');
  const now = new Date().toISOString();
  const [invited, promos] = await Promise.all([
    db().from('clients').select('ref_rewarded').eq('referred_by', clientId).limit(1000).then(must),
    db().from('promos').select('code,amount,percent,expires_at').eq('client_id', clientId).eq('active', true).gt('expires_at', now).order('expires_at').then(must)
  ]);
  let mine = promos;
  if (promos.length) {
    const used = must(await db().from('orders').select('promo_code').eq('client_id', clientId)
      .in('promo_code', promos.map((p) => p.code)).not('status', 'in', '(cancelled,expired)'));
    const u = new Set(used.map((o) => o.promo_code));
    mine = promos.filter((p) => !u.has(p.code));
  }
  return {
    enabled: !!cfg.enabled, friend_amount: cfg.friend_amount, inviter_amount: cfg.inviter_amount, days: cfg.days,
    link: refLink(botUsername, clientId),
    invited: invited.length, rewarded: invited.filter((c) => c.ref_rewarded).length,
    earned: invited.filter((c) => c.ref_rewarded).length * (cfg.inviter_amount || 0),
    promos: mine
  };
}

module.exports = { parseRef, refLink, attachReferrer, rewardInviter, referralInfo };
