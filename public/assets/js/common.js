// m-taxi — umumiy yordamchilar (admin va haydovchi saytlari uchun)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const som = (n) => Math.round(n || 0).toLocaleString('ru-RU').replace(/ |,/g, ' ') + ' so\'m';
const num = (n) => Math.round(n || 0).toLocaleString('ru-RU').replace(/ |,/g, ' ');
const fmtPhone = (p) => { const d = String(p || '').replace(/\D/g, '').slice(-9); return d.length === 9 ? `+998 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}` : (p || ''); };
// Sana/vaqt — Toshkent vaqti (UTC+5), o'zbekcha nomlar bilan (brauzer lokaliga bog'liq emas)
const OYLAR = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const HAFTA = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];
const HAFTA_QISQA = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];
const tash = (t) => { const d = new Date(new Date(t).getTime() + 5 * 3600e3); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), w: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
const p2 = (n) => String(n).padStart(2, '0');
const fmtDate = (t) => { if (!t) return '—'; const x = tash(t); return `${p2(x.d)}.${p2(x.m + 1)}.${x.y}`; };
const fmtDT = (t) => { if (!t) return '—'; const x = tash(t); return `${p2(x.d)}.${p2(x.m + 1)} ${p2(x.h)}:${p2(x.mi)}`; };
const fmtTime = (t) => { if (!t) return '—'; const x = tash(t); return `${p2(x.h)}:${p2(x.mi)}`; };
const fmtLong = (t) => { const x = tash(t); return `${x.d}-${OYLAR[x.m]}, ${HAFTA[x.w]}`; };
const weekdayShort = (t) => HAFTA_QISQA[tash(t).w];
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
function ago(t) {
  const s = Math.max(0, (Date.now() - new Date(t)) / 1000);
  if (s < 60) return 'hozirgina';
  if (s < 3600) return Math.floor(s / 60) + ' daqiqa oldin';
  if (s < 86400) return Math.floor(s / 3600) + ' soat oldin';
  return Math.floor(s / 86400) + ' kun oldin';
}
function daysLeft(until) {
  if (!until) return -1;
  return Math.ceil((new Date(until) - Date.now()) / 86400e3);
}

const ORDER_STATUS = {
  scheduled: ['Oldindan', 'violet'], searching: ['Qidirilmoqda', 'yellow'], queued: ['Navbatda', 'yellow'], accepted: ['Haydovchi yo\'lda', 'blue'], arrived: ['Yetib keldi', 'blue'],
  ontrip: ['Safarda', 'violet'], done: ['Yakunlangan', 'green'], cancelled: ['Bekor qilingan', 'red'], expired: ['Topilmadi', 'plain']
};
const DRIVER_STATUS = { online: ['Liniyada', 'green'], busy: ['Buyurtmada', 'blue'], offline: ['Liniyada emas', 'plain'] };
const badge = (map, s) => { const [t, c] = map[s] || [s, 'plain']; return `<span class="badge ${c}">${t}</span>`; };

// Lucide uslubidagi ikonlar
const ICONS = {
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  cog: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  map: '<path d="M14.1 5.55a2 2 0 0 0 1.8 0l3.66-1.83A1 1 0 0 1 21 4.62v12.76a1 1 0 0 1-.55.9l-4.55 2.27a2 2 0 0 1-1.8 0l-4.2-2.1a2 2 0 0 0-1.8 0l-3.66 1.83A1 1 0 0 1 3 19.38V6.62a1 1 0 0 1 .55-.9l4.55-2.27a2 2 0 0 1 1.8 0z"/><path d="M15 5.76v15"/><path d="M9 3.24v15"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  edit: '<path d="M21.17 6.81a1 1 0 0 0-3.98-3.98L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  nav: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  pin: '<path d="M20 10c0 5-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 15 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'
};
const icon = (n, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;
const logoHTML = (sub = '') => `<span class="logo"><span class="logo-mark"><span>m</span></span><span>m<b>·</b>taxi${sub ? `<span class="tiny faint" style="display:block;font-family:var(--font);font-weight:600;letter-spacing:0;margin-top:-2px">${sub}</span>` : ''}</span></span>`;

// Bildirishnoma
function toast(msg, type = 'ok') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? 4500 : 3000);
}

// Modal oyna: {title, body(html), foot(html)} → element; close() bilan yopiladi
function modal({ title, body, foot = '', width }) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" ${width ? `style="max-width:${width}px"` : ''}>
    <div class="modal-head"><h3>${title}</h3><button class="btn ghost icon-only sm" data-close>${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  bg.addEventListener('mousedown', (e) => e.target === bg && close());
  $$('[data-close]', bg).forEach((b) => (b.onclick = close));
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  bg.close = close;
  return bg;
}

function confirmBox(text, { ok = 'Tasdiqlash', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = modal({ title: 'Tasdiqlang', body: `<p style="margin:0">${text}</p>`, foot: `<button class="btn" data-close>Bekor qilish</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ok}</button>`, width: 420 });
    $('[data-ok]', m).onclick = () => { m.close(); resolve(true); };
    $$('[data-close]', m).forEach((b) => b.addEventListener('click', () => resolve(false)));
  });
}

function store(key, val) {
  try {
    if (val === undefined) return JSON.parse(localStorage.getItem(key));
    if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val));
  } catch { return null; }
}

// API so'rovlari
function makeApi(prefix, tokenKey, onUnauthorized) {
  return async function api(path, method = 'GET', body) {
    const token = store(tokenKey);
    const r = await fetch(prefix + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { store(tokenKey, null); onUnauthorized && onUnauthorized(); }
    if (!r.ok) { const e = new Error(data.error || 'Xatolik yuz berdi'); e.status = r.status; throw e; }
    return data;
  };
}

// ---------------- Sozlamalar (Yandex kaliti, hudud) ----------------
let _config;
async function getConfig() {
  if (!_config) _config = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  return _config;
}

// Navigatorda yo'l ochish (telefonda Yandex Navigator / Xaritalar)
function navLink(lat, lng) {
  return `https://yandex.uz/maps/?rtext=~${lat},${lng}&rtt=auto`;
}

// ---------------- Tungi rejim ----------------
// mode: 'auto' (Telegram / telefon mavzusiga qarab) | 'light' | 'dark'. Faqat Mini App'lar chaqiradi.
const THEME_KEY = 'mt_theme';
const themeMode = () => store(THEME_KEY) || 'auto';
function resolveTheme(mode = themeMode()) {
  if (mode === 'light' || mode === 'dark') return mode;
  const tg = window.Telegram?.WebApp;
  if (tg?.initData && tg.colorScheme) return tg.colorScheme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function applyTheme(mode) {
  if (mode !== undefined) store(THEME_KEY, mode === 'auto' ? null : mode);
  const t = resolveTheme();
  const changed = document.documentElement.dataset.theme !== t;
  document.documentElement.dataset.theme = t;
  const c = t === 'dark' ? '#111317' : '#f7f4ec';
  const tg = window.Telegram?.WebApp;
  try { tg?.setHeaderColor?.(c); tg?.setBackgroundColor?.(c); tg?.setBottomBarColor?.(c); } catch {}
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c);
  if (changed) window.dispatchEvent(new CustomEvent('mt-theme', { detail: t }));
  return t;
}
function watchTheme() {
  applyTheme();
  try { window.Telegram?.WebApp?.onEvent?.('themeChanged', () => themeMode() === 'auto' && applyTheme()); } catch {}
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => themeMode() === 'auto' && applyTheme());
}

// Joriy joylashuv: Telegram Mini App ichida — Telegram LocationManager, aks holda brauzer GPS.
// Natija: { lat, lng, acc } (acc — aniqlik, metr)
function geoPosition() {
  return new Promise((resolve, reject) => {
    let done = false, browserTried = false;
    const timers = [];
    const finish = (fn, v) => { if (done) return; done = true; timers.forEach(clearTimeout); fn(v); };
    const fail = (msg) => finish(reject, new Error(msg));
    const viaBrowser = () => {
      if (done || browserTried) return;
      browserTried = true;
      if (!navigator.geolocation) return fail('Bu brauzer joylashuvni aniqlay olmaydi');
      navigator.geolocation.getCurrentPosition(
        (p) => finish(resolve, { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
        (e) => fail(e && e.code === 1 ? 'Joylashuvga ruxsat berilmagan. Brauzer/telefon sozlamalarida ruxsat bering' : 'Joylashuv aniqlanmadi. GPS yoqilganini tekshiring'),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    };
    timers.push(setTimeout(() => fail('Joylashuv aniqlanmadi. GPS yoqilganini tekshiring'), 25000));
    const TGW = window.Telegram && window.Telegram.WebApp;
    const LM = TGW && TGW.initData && TGW.LocationManager;
    if (LM && TGW.isVersionAtLeast && TGW.isVersionAtLeast('8.0')) {
      const get = () => {
        if (done) return;
        if (!LM.isLocationAvailable) return viaBrowser();
        try {
          LM.getLocation((d) => {
            if (d && d.latitude) return finish(resolve, { lat: d.latitude, lng: d.longitude, acc: d.horizontal_accuracy || null });
            if (LM.isAccessRequested && !LM.isAccessGranted) {
              try { LM.openSettings(); } catch {}
              return fail('Telegram\'ga joylashuv ruxsati berilmagan');
            }
            viaBrowser();
          });
        } catch { viaBrowser(); }
      };
      try { LM.isInited ? get() : LM.init(get); } catch { viaBrowser(); }
      timers.push(setTimeout(viaBrowser, 8000));
      return;
    }
    viaBrowser();
  });
}
