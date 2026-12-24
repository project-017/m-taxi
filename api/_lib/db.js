// Supabase ulanishi — FAQAT serverda, service role kaliti bilan.
const { createClient } = require('@supabase/supabase-js');

let client;
function db() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw httpError(500, 'Server sozlanmagan: SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY kerak');
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// Supabase javobini tekshirib, xato bo'lsa tashlaydi
function must({ data, error }) {
  if (error) {
    if (error.code === '23505') throw httpError(400, 'Bunday yozuv allaqachon mavjud');
    throw httpError(500, 'Ma\'lumotlar bazasi xatosi: ' + error.message);
  }
  return data;
}

// Sozlamalar (settings jadvali) — standart qiymatlar bilan
const DEFAULTS = {
  bot: {},
  general: { support_phone: '', support_username: '' },
  waiting: { free_min: 3, per_min: 500 },
  referral: { enabled: true, friend_amount: 5000, inviter_amount: 5000, days: 30 },
  dispatch: { radius_km: 8, nearest_count: 5, open_after_seconds: 60, expire_minutes: 20, location_fresh_minutes: 30 },
  subscription: {
    trial_days: 3,
    plans: [
      { id: 'kunlik', name: '1 kunlik', days: 1, price: 10000 },
      { id: 'haftalik', name: '1 haftalik', days: 7, price: 50000 },
      { id: 'oylik', name: '1 oylik', days: 30, price: 150000 }
    ]
  }
};

// Qisqa muddatli xotira (kesh): bir xil sozlama har so'rovda bazadan qayta o'qilmasin.
// Admin hisobi (parol) keshlanmaydi — o'zgarishi darhol kuchga kirsin.
const TTL = 15000;
const cache = new Map();
async function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const p = load();
  cache.set(key, { at: Date.now(), value: p });
  try { return await p; } catch (e) { cache.delete(key); throw e; }
}
const invalidate = (prefix = '') => { for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k); };

async function getSetting(key) {
  const load = async () => {
    const row = must(await db().from('settings').select('value').eq('key', key).maybeSingle());
    return row ? row.value : {};
  };
  const value = key === 'admin' || key === 'admin_bot' ? await load() : await cached('setting:' + key, TTL, load);
  return { ...(DEFAULTS[key] || {}), ...value };
}

async function setSetting(key, value) {
  must(await db().from('settings').upsert({ key, value, updated_at: new Date().toISOString() }));
  invalidate('setting:' + key);
  return value;
}

module.exports = { db, must, httpError, getSetting, setSetting, cached, invalidate };
