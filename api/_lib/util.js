// Umumiy yordamchilar: HTTP, geografiya, narx hisoblash
const { httpError } = require('./db');

// Qashqadaryo viloyati chegaralari (taxminan)
const REGION = { south: 37.9, west: 64.8, north: 39.75, east: 67.65 };
const inRegion = (lat, lng) => lat >= REGION.south && lat <= REGION.north && lng >= REGION.west && lng <= REGION.east;

// Ikki nuqta orasidagi masofa (km), qishloq yo'llari uchun 1.25 koeffitsient bilan
function roadKm(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * 1.25;
}
const straightKm = (a, b) => roadKm(a, b) / 1.25;

// Narx: boshlang'ich + km × masofa, eng kam narxdan kam emas, 1000 so'mga yaxlitlanadi.
//  • Shaharlararo: masofa = mijoz turgan joydan manzilgacha (manzil tanlanmasa — shahar markazigacha)
//  • Qishloq ichida: masofa = mijozdan ko'rsatilgan manzilgacha (manzil bo'lmasa — eng kam narx)
function quote(route, places, pickup, dest) {
  const to = places.find((p) => p.id === route.to_place);
  let km = 0;
  if (route.from_place === route.to_place) km = dest ? roadKm(pickup, dest) : 0;
  else if (dest) km = roadKm(pickup, dest);
  else if (to) km = roadKm(pickup, to);
  const raw = route.base_price + route.per_km * km;
  const price = Math.max(route.min_price, Math.round(raw / 1000) * 1000);
  return { km: Math.round(km * 10) / 10, price };
}

// Mijoz uchun taxminiy narx (joylashuv noma'lum bo'lsa, qishloq markazidan)
function estimateFrom(route, places, point) {
  const from = places.find((p) => p.id === route.from_place);
  return quote(route, places, point || from, null);
}

const som = (n) => Math.round(n || 0).toLocaleString('ru-RU').replace(/ |,/g, ' ') + ' so\'m';
const cleanPhone = (p) => String(p || '').replace(/\D/g, '').slice(-9);
const fmtPhone = (p) => {
  const d = cleanPhone(p);
  return d.length === 9 ? `+998 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}` : String(p || '');
};

// HTTP: so'rov yo'lini bo'laklarga ajratish (/api/admin/drivers/ID → ['drivers','ID'])
function pathParts(req, prefix) {
  const raw = (req.query && req.query.path) || '';
  if (raw) return String(raw).split('/').filter(Boolean);
  const u = new URL(req.url, 'http://x');
  return u.pathname.replace(prefix, '').split('/').filter(Boolean);
}

function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

function handler(fn) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.status(200).json(out ?? { ok: true });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      if (!res.headersSent) res.status(status).json({ error: e.message || 'Server xatosi' });
    }
  };
}

const num = (v, name, { min = 0, max = 1e9 } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw httpError(400, `${name} noto'g'ri`);
  return n;
};

const str = (v, name, { min = 1, max = 200 } = {}) => {
  const s = String(v ?? '').trim();
  if (s.length < min || s.length > max) throw httpError(400, `${name} kiritilmagan yoki juda uzun`);
  return s;
};

// Toshkent vaqti (UTC+5) bo'yicha kun boshlanishi, ISO formatda
function dayStartTashkent(daysAgo = 0) {
  const t = Date.now() + 5 * 3600e3;
  const day = Math.floor(t / 86400e3) - daysAgo;
  return new Date(day * 86400e3 - 5 * 3600e3).toISOString();
}

module.exports = { dayStartTashkent, REGION, inRegion, roadKm, straightKm, quote, estimateFrom, som, cleanPhone, fmtPhone, pathParts, body, handler, num, str };
