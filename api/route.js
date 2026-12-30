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

// Burilish ko'rsatmalari (navigatsiya uchun) — ixcham ko'rinishda
function steps(route) {
  const out = [];
  for (const leg of route.legs || []) for (const st of leg.steps || []) {
    const m = st.maneuver || {};
    out.push({ type: m.type, mod: m.modifier || '', exit: m.exit || null, name: st.name || '', km: Math.round(st.distance) / 1000, at: [m.location[1], m.location[0]] });
  }
  return out;
}
// Masofa (km) va yo'nalish burchagi — [lat, lng] nuqtalar uchun
const R = Math.PI / 180;
const dist = (a, b) => {
  const h = Math.sin((b[0] - a[0]) * R / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin((b[1] - a[1]) * R / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const bearing = (a, b) => {
  const y = Math.sin((b[1] - a[1]) * R) * Math.cos(b[0] * R);
  const x = Math.cos(a[0] * R) * Math.sin(b[0] * R) - Math.sin(a[0] * R) * Math.cos(b[0] * R) * Math.cos((b[1] - a[1]) * R);
  return Math.atan2(y, x) / R;
};
function turnMod(inB, outB) {
  const d = ((outB - inB + 540) % 360) - 180; // -180..180, musbat — o'ngga
  const a = Math.abs(d), side = d > 0 ? 'right' : 'left';
  if (a < 20) return 'straight';
  if (a < 55) return 'slight ' + side;
  if (a < 135) return side;
  return a < 170 ? 'sharp ' + side : 'uturn';
}

// «Sirtmoq»larni olib tashlash: OSM ma'lumotida chorrahada burilish yo'q bo'lsa, OSRM yo'lni biroz oldinga
// olib borib, orqaga qayirib keladi (yoki mahalla atrofida aylantiradi). Yo'l 30 m ichida o'sha joyga
// qaytib kelsa (70 m ichida), oradagi qism 2 km dan qisqa va to'g'ri masofadan 4 barobar uzun bo'lsa —
// to'g'ridan-to'g'ri burilish deb hisoblaymiz.
function despike(pts) {
  const cut = [];
  let i = 0;
  const out = [];
  while (i < pts.length) {
    out.push(pts[i]);
    let along = 0, jump = -1;
    for (let j = i + 1; j < pts.length && along < 2; j++) {
      along += dist(pts[j - 1], pts[j]);
      const d = dist(pts[i], pts[j]);
      if (j > i + 1 && d < 0.07 && along > Math.max(0.12, 4 * d)) {
        // Olib tashlangach baribir orqaga qayrilish kerak bo'lsa — bu haqiqiy burilish joyi, tegmaymiz
        const back = i > 0 && j + 1 < pts.length && turnMod(bearing(pts[i - 1], pts[i]), bearing(pts[j], pts[j + 1])) === 'uturn';
        if (!back) jump = j;
      }
    }
    if (jump > 0) { cut.push({ from: i, to: jump, at: pts[i] }); i = jump + 1; out.push(pts[jump]); }
    else i++;
  }
  return { pts: out, cut };
}

function pack(r) {
  const raw = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  let st = steps(r);
  const { pts, cut } = despike(raw);
  if (cut.length) {
    // Har bir ko'rsatmani chiziqdagi eng yaqin nuqta raqamiga bog'laymiz (tartib bo'yicha)
    let from = 0;
    for (const x of st) {
      let bi = from, bd = Infinity;
      for (let k = from; k < raw.length; k++) { const d = dist(raw[k], x.at); if (d < bd) { bd = d; bi = k; } if (d > bd + 0.5) break; }
      x.idx = bi; from = bi;
    }
    for (const c of cut) {
      const inB = c.from > 0 ? bearing(raw[c.from - 1], raw[c.from]) : null;
      // Sirtmoq ichidagi ko'rsatmalar (masalan, «orqaga qayriling») olib tashlanadi
      st = st.filter((x) => x.idx <= c.from || x.idx >= c.to || x.type === 'arrive');
      // Sirtmoqdan keyingi birinchi burilish yo'nalishi qayta hisoblanadi
      const nx = st.find((x) => x.idx >= c.to && x.idx <= c.to + 3 && x.type !== 'arrive');
      const k = nx ? nx.idx : c.to;
      if (inB == null || k + 1 >= raw.length) continue;
      const mod = turnMod(inB, bearing(raw[k], raw[k + 1]));
      if (nx) { nx.mod = mod; if (['continue', 'new name'].includes(nx.type)) nx.type = 'turn'; }
      else if (mod !== 'straight') st.splice(st.findIndex((x) => x.idx >= c.to), 0, { type: 'turn', mod, exit: null, name: '', km: 0, at: raw[c.to], idx: c.to });
    }
    st.forEach((x) => delete x.idx);
  }
  const lenRaw = raw.reduce((s, p, i) => (i ? s + dist(raw[i - 1], p) : 0), 0);
  const len = pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
  const k = lenRaw ? len / lenRaw : 1;
  return {
    points: pts,
    km: Math.round(r.distance * k) / 1000,
    min: Math.max(1, Math.round((r.duration * k) / 60)),
    steps: st,
    loops: cut.length
  };
}

// OSRM: 3 tagacha muqobil yo'l. Eng QISQA yo'l tanlanadi (eng tezidan 25% dan ko'p sekin bo'lmasa) —
// qishloq yo'llarida OSRM ko'pincha katta yo'l orqali aylanib o'tadigan «tez» yo'lni tanlaydi
async function viaOsrm(a, b) {
  const url = `${OSRM_BASE}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson&alternatives=3&steps=true`;
  const j = await getJSON(url);
  const rs = (j?.routes || []).filter((r) => r.geometry?.coordinates?.length > 1);
  if (j.code !== 'Ok' || !rs.length) throw new Error(j?.code || 'bo\'sh marshrut');
  const fastest = Math.min(...rs.map((r) => r.duration));
  const packed = rs.map((r) => ({ r, p: pack(r) }));
  const ok = packed.filter((x) => x.r.duration <= fastest * 1.25 + 60);
  ok.sort((x, y) => x.p.km - y.p.km);
  const best = ok[0];
  const alts = packed.filter((x) => x !== best).map((x) => x.p);
  return {
    ...best.p, alts, source: 'osm',
    // Nuqta yo'ldan qancha uzoqda (m): xaritada piyoda qismini alohida ko'rsatish uchun
    snap: (j.waypoints || []).map((w) => Math.round(w.distance || 0))
  };
}

module.exports = handler(async (req) => {
  const a = parsePt(req.query.from, 'Boshlanish');
  const b = parsePt(req.query.to, 'Manzil');
  const key = `v2:${a.lat.toFixed(4)},${a.lng.toFixed(4)}|${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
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
