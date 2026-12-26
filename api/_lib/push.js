// Haydovchilarga Web Push bildirishnomalari: sayt yopiq bo'lsa ham telefonga keladi
// (Android Chrome; iPhone — sayt «Asosiy ekranga» qo'shilgan bo'lsa, iOS 16.4+).
// VAPID kalitlari birinchi marta kerak bo'lganda yaratiladi va settings jadvalida saqlanadi.
const webpush = require('web-push');
const { db, must, getSetting, setSetting } = require('./db');

let vapid = null;
async function keys() {
  if (vapid) return vapid;
  let v = await getSetting('vapid');
  if (!v.publicKey || !v.privateKey) {
    const k = webpush.generateVAPIDKeys();
    v = { publicKey: k.publicKey, privateKey: k.privateKey };
    await setSetting('vapid', v);
  }
  vapid = v;
  return v;
}

async function publicKey() { return (await keys()).publicKey; }

async function subscribe(driverId, sub, ua) {
  const endpoint = String(sub?.endpoint || '');
  if (!/^https:\/\//.test(endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw Object.assign(new Error('Noto\'g\'ri obuna'), { status: 400 });
  must(await db().from('push_subs').upsert({
    endpoint, driver_id: driverId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, ua: String(ua || '').slice(0, 200), created_at: new Date().toISOString()
  }, { onConflict: 'endpoint' }));
  return { ok: true };
}

async function unsubscribe(driverId, endpoint) {
  must(await db().from('push_subs').delete().eq('driver_id', driverId).eq('endpoint', String(endpoint || '')));
  return { ok: true };
}

// payload: { title, body, tag, url, kind }
async function sendToDrivers(driverIds, payload) {
  const ids = [...new Set((driverIds || []).filter(Boolean))];
  if (!ids.length) return 0;
  try {
    const k = await keys();
    const subs = must(await db().from('push_subs').select('*').in('driver_id', ids));
    if (!subs.length) return 0;
    const data = JSON.stringify({ url: '/driver/', ...payload });
    const opts = {
      TTL: payload.ttl || 180, urgency: 'high', timeout: 5000,
      vapidDetails: { subject: 'https://m-taxi-gamma.vercel.app', publicKey: k.publicKey, privateKey: k.privateKey }
    };
    const dead = [];
    let sent = 0;
    await Promise.all(subs.map((s) => webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, data, opts)
      .then(() => { sent++; })
      .catch((e) => { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); else console.warn('push', e.statusCode, e.body || e.message); })));
    if (dead.length) await db().from('push_subs').delete().in('endpoint', dead);
    return sent;
  } catch (e) {
    console.warn('push failed', e.message);
    return 0;
  }
}

module.exports = { publicKey, subscribe, unsubscribe, sendToDrivers };
