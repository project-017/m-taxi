// Ko'chalar bo'ylab avtomobil marshruti: /api/route?from=lat,lng&to=lat,lng
// 1) YANDEX_ROUTER_API_KEY bo'lsa — Yandex Router API (pullik mahsulot)
// 2) aks holda — OSRM (OpenStreetMap yo'llari, bepul)
// Javob: { points: [[lat,lng], ...], km, min, source }
const { handler, REGION } = require('./_lib/util');
const { httpError } = require('./_lib/db');

const OSRM_BASE = process.env.OSRM_URL || 'https://router.project-osrm.org';
const cache = new Map(); // bir xil so'rovlar uchun qisqa kesh (funksiya tirik ekan)
const CACHE_MS = 10 * 60 * 1000;

function parsePt(v, name) {
  const [lat, lng] = String(v || '').split(',').map(Number);
  const inside = Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= REGION.south && lat <= REGION.north && lng >= REGION.west && lng <= REGION.east;
  if (!inside) throw httpError(400, `${name} nuqtasi hududdan tashqarida`);
  return { lat, lng };
}

async function getJSON(url, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'm-taxi-router/1.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function viaYandex(a, b, key) {
  const url = `https://api.routing.yandex.net/v2/route?waypoints=${a.lat},${a.lng}|${b.lat},${b.lng}&mode=driving&apikey=${encodeURIComponent(key)}`;
  const j = await getJSON(url);
  const legs = j?.route?.legs || [];
  const points = [];
  let m = 0, s = 0;
  for (const leg of legs) for (const st of leg.steps || []) {
    for (const p of st.polyline?.points || []) points.push([p[0], p[1]]);
    m += st.length || 0; s += st.duration || 0;
  }
  if (points.length < 2) throw new Error('bo\'sh marshrut');
  return { points, km: m / 1000, min: Math.max(1, Math.round(s / 60)), source: 'yandex' };
}

async function viaOsrm(a, b) {
  const url = `${OSRM_BASE}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
  const j = await getJSON(url);
  const r = j?.routes?.[0];
  const coords = r?.geometry?.coordinates || [];
  if (j.code !== 'Ok' || coords.length < 2) throw new Error(j?.code || 'bo\'sh marshrut');
  return {
    points: coords.map(([lng, lat]) => [lat, lng]),
    km: r.distance / 1000,
    min: Math.max(1, Math.round(r.duration / 60)),
    source: 'osm'
  };
}

module.exports = handler(async (req) => {
  const a = parsePt(req.query.from, 'Boshlanish');
  const b = parsePt(req.query.to, 'Manzil');
  const key = `${a.lat.toFixed(4)},${a.lng.toFixed(4)}|${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const errors = [];
  const yKey = process.env.YANDEX_ROUTER_API_KEY;
  let data = null;
  if (yKey) { try { data = await viaYandex(a, b, yKey); } catch (e) { errors.push('yandex: ' + e.message); } }
  if (!data) { try { data = await viaOsrm(a, b); } catch (e) { errors.push('osm: ' + e.message); } }
  if (!data) throw httpError(502, 'Marshrut topilmadi (' + errors.join('; ') + ')');

  if (cache.size > 500) cache.clear();
  cache.set(key, { at: Date.now(), data });
  return data;
});
