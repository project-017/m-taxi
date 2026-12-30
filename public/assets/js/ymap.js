// m-taxi — Yandex Maps JS API v3 bilan ishlash (3D ko'rinish, marshrut, belgilar)
// Barcha sahifalar (mijoz ilovasi, haydovchi, admin) shu faylni ishlatadi.
// Koordinatalar ilovada {lat, lng} ko'rinishida; Yandex v3 esa [lng, lat] kutadi.

const YM = (() => {
  const REGION = { south: 37.9, west: 64.8, north: 39.75, east: 67.65 };
  const TILT = (55 * Math.PI) / 180;
  let loading = null;
  const views = new Set();
  const curTheme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  window.addEventListener('mt-theme', (e) => { for (const v of views) { if (!v.host.isConnected) { views.delete(v); continue; } v.setTheme(e.detail); } });

  const toLL = (p) => [Number(p.lng), Number(p.lat)];
  const fromLL = (c) => ({ lat: c[1], lng: c[0] });

  function addScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { s.remove(); reject(new Error('load')); };
      document.head.appendChild(s);
    });
  }

  const errors = [];
  const note = (what, e) => { const m = `${what}: ${(e && (e.message || e)) || 'xato'}`; errors.push(m); console.warn('[xarita]', m); };
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('vaqt tugadi')), ms))]);

  // Yandex JS API v3 (3D). Avval o'zbek, bo'lmasa rus tilida.
  function load(key) {
    if (!key) return Promise.reject(new Error('nokey'));
    if (window.ymaps3) return window.ymaps3.ready.then(() => window.ymaps3);
    return (loading ||= (async () => {
      for (const lang of ['uz_UZ', 'ru_RU']) {
        try {
          await timeout(addScript(`https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=${lang}`), 10000);
          if (!window.ymaps3) throw new Error('skript yuklandi, lekin ymaps3 yo\'q');
          await timeout(window.ymaps3.ready, 8000);
          return window.ymaps3;
        } catch (e) {
          note('v3 ' + lang, e);
          try { delete window.ymaps3; } catch { window.ymaps3 = undefined; }
        }
      }
      throw new Error('v3');
    })());
  }

  // Zaxira: klassik Yandex JS API 2.1 (3D yo'q, qolgani ishlaydi)
  let loading2 = null;
  function load2(key) {
    if (window.ymaps && window.ymaps.Map) return Promise.resolve(window.ymaps);
    return (loading2 ||= (async () => {
      for (const lang of ['uz_UZ', 'ru_RU']) {
        try {
          await timeout(addScript(`https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(key)}&lang=${lang}`), 10000);
          if (!window.ymaps) throw new Error('skript yuklandi, lekin ymaps yo\'q');
          await timeout(new Promise((res, rej) => window.ymaps.ready(res, rej)), 10000);
          return window.ymaps;
        } catch (e) {
          note('v2.1 ' + lang, e);
          try { delete window.ymaps; } catch { window.ymaps = undefined; }
        }
      }
      loading2 = null;
      throw new Error('v2');
    })());
  }

  // Ikki nuqta orasidagi masofa (km, to'g'ri chiziq bo'yicha)
  function km(a, b) {
    const R = 6371, rad = (x) => (x * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const lineKm = (pts) => pts.reduce((s, p, i) => (i ? s + km(pts[i - 1], p) : 0), 0);

  // Ko'chalar bo'ylab marshrut — o'z serverimiz orqali (Yandex Router yoki OpenStreetMap)
  const routeCache = new Map();
  async function serverRoute(a, b) {
    const f = (p) => `${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}`;
    const key = f(a) + '|' + f(b);
    if (routeCache.has(key)) return routeCache.get(key);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(`/api/route?from=${f(a)}&to=${f(b)}`, { signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!j.points || j.points.length < 2) throw new Error('bo\'sh');
      // Yo'lning boshi va oxirini aniq nuqtalarga ulaymiz
      const pts = [a, ...j.points.map(([lat, lng]) => ({ lat, lng })), b];
      const conv = (x) => x.points.map(([lat, lng]) => ({ lat, lng }));
      const out = { points: pts, real: true, km: j.km, min: j.min, steps: j.steps || [], snap: j.snap || [],
        alts: (j.alts || []).map((x) => ({ points: [a, ...conv(x), b], real: true, km: x.km, min: x.min, steps: x.steps || [] })) };
      routeCache.set(key, out);
      return out;
    } finally { clearTimeout(t); }
  }

  // ---------------- Xarita belgilari (HTML) ----------------
  const svg = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const P = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
    bus: '<rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16"/><path d="M7 18v2.5M17 18v2.5"/><circle cx="8" cy="14.5" r=".6" fill="currentColor"/><circle cx="16" cy="14.5" r=".6" fill="currentColor"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    star: '<path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>',
    cross: '<path d="M12 5v14M5 12h14"/>',
    cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2l2.4 11h10.2L20 8H7"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>'
  };
  const KIND_ICON = { bekat: 'bus', manzil: 'flag', bozor: 'cart', shifoxona: 'cross', maktab: 'book', boshqa: 'star' };
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MK = {
    home: (label, mine) => `<div class="mk-home ${mine ? 'mine' : ''}">${svg(P.home, mine ? 18 : 14)}</div>${label ? `<span class="mk-label">${escH(label)}</span>` : ''}`,
    point: (kind, label) => `<div class="mk-point k-${escH(kind)}">${svg(P[KIND_ICON[kind] || 'star'], 14)}</div>${label ? `<span class="mk-label">${escH(label)}</span>` : ''}`,
    car: (busy, rot = 0) => `<div class="mk-car ${busy ? 'busy' : ''}" style="--rot:${Number(rot) || 0}deg"><svg viewBox="0 0 24 40" width="18" height="30"><rect x="2" y="2" width="20" height="36" rx="7" fill="currentColor" stroke="#15171c" stroke-width="2"/><rect x="5" y="9" width="14" height="7" rx="2" fill="#15171c" opacity=".75"/><rect x="5" y="27" width="14" height="5" rx="2" fill="#15171c" opacity=".55"/></svg></div>`,
    pickup: (label) => `<div class="mk-pin a"><i></i></div>${label ? `<span class="mk-label strong">${escH(label)}</span>` : ''}`,
    dest: (label) => `<div class="mk-pin b"><i></i></div>${label ? `<span class="mk-label strong">${escH(label)}</span>` : ''}`,
    me: () => '<div class="mk-me"><i></i></div>',
    order: (label) => `<div class="mk-order">${escH(label || '')}</div>`
  };

  // ---------------- Xarita ----------------
  class MapView {
    setTheme(t) { try { this.scheme?.update({ theme: t }); } catch {} }
    constructor(y, map, host, opts) {
      this.y = y; this.map = map; this.host = host; this.opts = opts;
      this.handlers = { click: [], moveend: [], movestart: [], zoom: [] };
      this.tilted = !!opts.tilt;
      this.listener = new y.YMapListener({
        layer: 'any',
        onClick: (obj, ev) => { if (ev?.coordinates && obj?.type !== 'marker') this._emit('click', fromLL(ev.coordinates)); },
        onActionStart: () => this._emit('movestart'),
        onActionEnd: (e) => { this._emit('moveend', e?.location?.center ? fromLL(e.location.center) : this.center()); this._emit('zoom', this.map.zoom); }
      });
      map.addChild(this.listener);
    }

    on(ev, fn) { this.handlers[ev].push(fn); return this; }
    _emit(ev, ...args) { for (const fn of this.handlers[ev] || []) { try { fn(...args); } catch (e) { console.error(e); } } }

    center() { return fromLL(this.map.center); }
    get zoom() { return this.map.zoom; }

    setView(pt, zoom, duration = 400) {
      this.map.update({ location: { center: toLL(pt), zoom: zoom ?? this.map.zoom, duration } });
      setTimeout(() => this._emit('zoom', this.map.zoom), duration + 20);
    }
    zoomBy(d) {
      this.map.update({ location: { zoom: Math.max(8, Math.min(21, this.map.zoom + d)), duration: 250 } });
      setTimeout(() => this._emit('zoom', this.map.zoom), 280);
    }

    // Bir nechta nuqtani ko'rinadigan qilib joylashtirish
    fit(points, { maxZoom = 16, duration = 450 } = {}) {
      const pts = points.filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
      if (!pts.length) return;
      if (pts.length === 1) return this.setView(pts[0], Math.min(maxZoom, Math.max(this.map.zoom, 15)), duration);
      let s = 90, w = 180, n = -90, e = -180;
      for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
      // Belgilar nuqtadan yuqoriga chiqadi (pin, yorliq) — tepada ko'proq joy qoldiramiz
      const dLat = Math.max(n - s, 0.004), dLng = Math.max(e - w, 0.004);
      this.map.update({ location: { bounds: [[w - dLng * 0.18, n + dLat * 0.35], [e + dLng * 0.18, s - dLat * 0.15]], duration } });
      setTimeout(() => this._emit('zoom', this.map.zoom), duration + 60);
      if (this.map.zoom > maxZoom) setTimeout(() => this.map.zoom > maxZoom && this.map.update({ location: { zoom: maxZoom, duration: 200 } }), duration + 20);
    }

    // 3D ko'rinish: xarita qiyalanadi, yaqinlashtirilganda binolar hajmli ko'rinadi
    set3D(on) {
      this.tilted = on;
      this.map.update({ camera: { tilt: on ? TILT : 0, azimuth: on ? this.map.azimuth : 0, duration: 500 } });
      if (on && this.map.zoom < 16) this.map.update({ location: { zoom: 16.5, duration: 500 } });
      this.host.classList.toggle('is3d', on);
    }

    setMargin(margin) { try { if (this.map.setMargin) this.map.setMargin(margin); else this.map.update({ margin }); } catch {} }

    marker(pt, { html = '', cls = '', z = 0, anchor = 'center', title, onClick, draggable, onDragEnd } = {}) {
      const el = document.createElement('div');
      el.className = `ym-mk anchor-${anchor} ${cls}`;
      el.innerHTML = html;
      if (title) el.title = title;
      if (onClick) { el.classList.add('clickable'); el.addEventListener('click', (e) => { e.stopPropagation(); onClick(e); }); }
      const mk = new this.y.YMapMarker({
        coordinates: toLL(pt), zIndex: z, draggable: !!draggable,
        onDragEnd: draggable && onDragEnd ? (c) => onDragEnd(fromLL(c)) : undefined
      }, el);
      this.map.addChild(mk);
      let cur = pt;
      return {
        el,
        get pt() { return cur; },
        set: (p) => { cur = p; mk.update({ coordinates: toLL(p) }); },
        html: (h) => { el.innerHTML = h; },
        remove: () => { try { this.map.removeChild(mk); } catch {} }
      };
    }

    // Chiziq (marshrut). Ikki qatlam: oq hoshiya + rangli chiziq
    line(points, { color = '#15171c', width = 5, casing = true, dash, opacity = 1 } = {}) {
      const geo = (pts) => ({ type: 'LineString', coordinates: pts.map(toLL) });
      const mk = (style) => { const f = new this.y.YMapFeature({ geometry: geo(points), style: { simplificationRate: 0, ...style } }); this.map.addChild(f); return f; };
      const under = casing ? mk({ zIndex: 1, stroke: [{ color: '#ffffff', width: width + 4, opacity: 0.95 }] }) : null;
      const top = mk({ zIndex: 2, stroke: [{ color, width, opacity, ...(dash ? { dash } : {}) }] });
      return {
        set: (pts) => { under?.update({ geometry: geo(pts) }); top.update({ geometry: geo(pts) }); },
        remove: () => { try { under && this.map.removeChild(under); this.map.removeChild(top); } catch {} }
      };
    }

    // Avtomobil marshruti (Yandex). Bo'lmasa — to'g'ri chiziq.
    async route(a, b) {
      try { return await serverRoute(a, b); } catch (e) { console.warn('server route', e); }
      try {
        const res = await this.y.route({ points: [toLL(a), toLL(b)], type: 'driving' });
        const r = res && res[0] && res[0].toRoute();
        const coords = r?.geometry?.coordinates || [];
        if (coords.length > 1) {
          const pts = coords.map(fromLL);
          const props = r.properties || {};
          return {
            points: pts, real: true,
            km: props.length ? props.length / 1000 : lineKm(pts),
            min: props.duration ? Math.max(1, Math.round(props.duration / 60)) : null
          };
        }
      } catch (e) { console.warn('route', e); }
      return { points: [a, b], real: false, km: km(a, b) * 1.25, min: null };
    }

    destroy() { try { this.map.destroy(); } catch {} this.host.innerHTML = ''; }
  }

  // ---------------- Zaxira xarita (Yandex 2.1) — MapView bilan bir xil interfeys ----------------
  const ll2 = (p) => [Number(p.lat), Number(p.lng)];
  const from2 = (c) => ({ lat: c[0], lng: c[1] });
  class MapView2 {
    setTheme(t) { this.host.classList.toggle('ym-dark', t === 'dark'); }
    constructor(ym, map, host, opts) {
      this.ym = ym; this.map = map; this.host = host; this.opts = opts; this.v2 = true; this.tilted = false;
      // Konteyner o'lchami o'zgarsa (masalan, pastki panel yig'ilsa) xarita moslashadi
      try { this.ro = new ResizeObserver(() => { try { map.container.fitToViewport(); } catch {} }); this.ro.observe(host); } catch {}
      this.handlers = { click: [], moveend: [], movestart: [], zoom: [] };
      map.events.add('click', (e) => this._emit('click', from2(e.get('coords'))));
      map.events.add('actionbegin', () => this._emit('movestart'));
      map.events.add('boundschange', (e) => {
        this._emit('moveend', this.center());
        if (e.get('newZoom') !== e.get('oldZoom')) this._emit('zoom', this.zoom);
      });
    }
    on(ev, fn) { this.handlers[ev].push(fn); return this; }
    _emit(ev, ...args) { for (const fn of this.handlers[ev] || []) { try { fn(...args); } catch (e) { console.error(e); } } }
    center() { return from2(this.map.getCenter()); }
    get zoom() { return this.map.getZoom(); }
    setView(pt, zoom, duration = 400) { this.map.setCenter(ll2(pt), zoom ?? this.zoom, { duration }); }
    zoomBy(d) { this.map.setZoom(Math.max(8, Math.min(19, this.zoom + d)), { duration: 250 }); }
    fit(points, { maxZoom = 16, duration = 450 } = {}) {
      const pts = points.filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
      if (!pts.length) return;
      if (pts.length === 1) return this.setView(pts[0], Math.min(maxZoom, Math.max(this.zoom, 15)), duration);
      let s = 90, w = 180, n = -90, e = -180;
      for (const p of pts) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lng); e = Math.max(e, p.lng); }
      this.map.setBounds([[s, w], [n, e]], { checkZoomRange: true, zoomMargin: [70, 40, 30, 40], duration })
        .then(() => { if (this.zoom > maxZoom) this.map.setZoom(maxZoom); });
    }
    set3D() {}
    setMargin() {}
    marker(pt, { html = '', cls = '', z = 0, anchor = 'center', title, onClick, draggable, onDragEnd } = {}) {
      const el = document.createElement('div');
      el.className = `ym-mk anchor-${anchor} ${cls}`;
      el.innerHTML = html;
      if (title) el.title = title;
      const shape = anchor === 'bottom'
        ? { type: 'Rectangle', coordinates: [[-22, -48], [22, 4]] }
        : { type: 'Circle', coordinates: [0, 0], radius: 20 };
      // Har bir belgi uchun o'z maketi: tayyor DOM elementni joylaydi
      const Layout = this.ym.templateLayoutFactory.createClass('<div class="ym2-mk"></div>', {
        build() { Layout.superclass.build.call(this); this.getParentElement().firstChild?.appendChild(el); },
        clear() { el.remove(); Layout.superclass.clear.call(this); }
      });
      const pm = new this.ym.Placemark(ll2(pt), {}, {
        iconLayout: Layout, iconShape: shape, zIndex: z, zIndexHover: z,
        draggable: !!draggable, hasBalloon: false, hasHint: false, openEmptyBalloon: false
      });
      if (onClick) { el.classList.add('clickable'); pm.events.add('click', (e) => { e.stopPropagation?.(); onClick(e); }); }
      if (draggable && onDragEnd) pm.events.add('dragend', () => onDragEnd(from2(pm.geometry.getCoordinates())));
      this.map.geoObjects.add(pm);
      let cur = pt;
      return {
        el,
        get pt() { return cur; },
        set: (p) => { cur = p; pm.geometry.setCoordinates(ll2(p)); },
        html: (h) => { el.innerHTML = h; },
        remove: () => { try { this.map.geoObjects.remove(pm); } catch {} }
      };
    }
    line(points, { color = '#15171c', width = 5, casing = true, dash, opacity = 1 } = {}) {
      const mk = (o) => { const l = new this.ym.Polyline(points.map(ll2), {}, o); this.map.geoObjects.add(l); return l; };
      const under = casing ? mk({ strokeColor: '#ffffff', strokeWidth: width + 4, strokeOpacity: 0.95, zIndex: 1 }) : null;
      const top = mk({ strokeColor: color, strokeWidth: width, strokeOpacity: opacity, strokeStyle: dash ? 'dash' : 'solid', zIndex: 2 });
      return {
        set: (pts) => { under?.geometry.setCoordinates(pts.map(ll2)); top.geometry.setCoordinates(pts.map(ll2)); },
        remove: () => { try { under && this.map.geoObjects.remove(under); this.map.geoObjects.remove(top); } catch {} }
      };
    }
    async route(a, b) {
      try { return await serverRoute(a, b); } catch (e) { console.warn('server route', e); }
      try {
        const r = await this.ym.route([ll2(a), ll2(b)], { mapStateAutoApply: false });
        const pts = [];
        r.getPaths().each((path) => path.geometry.getCoordinates().forEach((c) => pts.push(from2(c))));
        if (pts.length > 1) {
          const t = r.getJamsTime ? r.getJamsTime() : r.getTime();
          return { points: pts, real: true, km: r.getLength() / 1000, min: t ? Math.max(1, Math.round(t / 60)) : null };
        }
      } catch (e) { console.warn('route2', e); }
      return { points: [a, b], real: false, km: km(a, b) * 1.25, min: null };
    }
    destroy() { try { this.ro?.disconnect(); } catch {} try { this.map.destroy(); } catch {} this.host.innerHTML = ''; }
  }

  function placeholder(host, err) {
    host.innerHTML = `<div class="map-empty"><div><b>Xarita yuklanmadi</b>${err && err.message === 'nokey'
      ? 'Vercel sozlamalarida <code>YANDEX_MAPS_API_KEY</code> o\'rnatilmagan.'
      : 'Internet aloqasini yoki Yandex kalit sozlamalarini tekshiring.'}${errors.length ? `<small class="map-err">${escH(errors.join(' · '))}</small>` : ''}</div></div>`;
  }

  // Xarita yaratish. controls: ['zoom','3d','locate'] — o'ng tomondagi tugmalar
  async function create(host, opts = {}) {
    host.innerHTML = '<div class="map-empty"><div><b>Xarita yuklanmoqda…</b></div></div>';
    const cfg = await getConfig();
    if (!cfg.yandexKey) { placeholder(host, new Error('nokey')); return null; }
    const r = cfg.region || REGION;
    const c = opts.center || { lat: 38.987, lng: 65.692 };
    let y = null;
    try { y = await load(cfg.yandexKey); } catch {}
    if (!y) return create2(host, opts, cfg, r, c);
    host.innerHTML = '<div class="ym-canvas"></div><div class="ym-ctrls"></div>';
    host.classList.add('ym-host');
    const canvas = host.querySelector('.ym-canvas');
    let map;
    try {
      map = new y.YMap(canvas, {
        location: { center: toLL(c), zoom: opts.zoom || 13 },
        camera: { tilt: opts.tilt ? TILT : 0, azimuth: 0 },
        behaviors: ['drag', 'pinchZoom', 'scrollZoom', 'dblClick', 'mouseRotate', 'mouseTilt', 'pinchRotate', 'panTilt'],
        restrictMapArea: [[r.west, r.south], [r.east, r.north]], // v3: [janubi-g'arb, shimoli-sharq]
        zoomRange: { min: 8, max: 21 },
        ...(opts.margin ? { margin: opts.margin } : {})
      });
      var scheme = new y.YMapDefaultSchemeLayer({ theme: curTheme() });
      map.addChild(scheme);
      map.addChild(new y.YMapDefaultFeaturesLayer({}));
    } catch (e) {
      note('v3 xarita', e);
      host.classList.remove('ym-host');
      return create2(host, opts, cfg, r, c);
    }
    const view = new MapView(y, map, host, opts);
    view.scheme = scheme; views.add(view);
    return addControls(view, host, opts);
  }

  async function create2(host, opts, cfg, r, c) {
    let ym;
    try { ym = await load2(cfg.yandexKey); } catch (e) { placeholder(host, e); return null; }
    host.innerHTML = '<div class="ym-canvas"></div><div class="ym-ctrls"></div>';
    host.classList.add('ym-host', 'ym-v2');
    let map;
    try {
      map = new ym.Map(host.querySelector('.ym-canvas'), { center: ll2(c), zoom: Math.round(opts.zoom || 13), controls: [] }, {
        restrictMapArea: [[r.south, r.west], [r.north, r.east]], minZoom: 8, maxZoom: 19,
        suppressMapOpenBlock: true, yandexMapDisablePoiInteractivity: true
      });
    } catch (e) { note('v2.1 xarita', e); placeholder(host, e); return null; }
    const view = new MapView2(ym, map, host, opts);
    view.setTheme(curTheme()); views.add(view);
    return addControls(view, host, { ...opts, controls: (opts.controls || ['zoom', '3d']).filter((x) => x !== '3d'), tilt: false });
  }

  function addControls(view, host, opts) {
    const map = { get zoom() { return view.zoom; } };
    const zcls = () => host.classList.toggle('zfar', map.zoom < 14.5);
    view.on('zoom', zcls); zcls();
    const ctrls = host.querySelector('.ym-ctrls');
    const btn = (cls, title, inner, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ym-btn ' + cls; b.title = title; b.innerHTML = inner;
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
      ctrls.appendChild(b);
      return b;
    };
    const want = opts.controls || ['zoom', '3d'];
    if (want.includes('zoom')) {
      btn('zin', 'Yaqinlashtirish', svg('<path d="M12 5v14M5 12h14"/>'), () => view.zoomBy(1));
      btn('zout', 'Uzoqlashtirish', svg('<path d="M5 12h14"/>'), () => view.zoomBy(-1));
    }
    if (want.includes('3d')) {
      const b3 = btn('b3d' + (opts.tilt ? ' on' : ''), '3D ko\'rinish', '<b>3D</b>', (b) => { view.set3D(!view.tilted); b.classList.toggle('on', view.tilted); });
      if (opts.tilt) host.classList.add('is3d');
      view.btn3d = b3;
    }
    if (want.includes('locate') && opts.onLocate) btn('loc', 'Mening joylashuvim', svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>'), () => opts.onLocate(view));
    return view;
  }

  // Navigatorda yo'l ochish (telefonda Yandex Navigator / Xaritalar)
  const navLink = (lat, lng) => `https://yandex.uz/maps/?rtext=~${lat},${lng}&rtt=auto`;

  return { create, load, km, lineKm, MK, KIND_ICON, navLink, REGION };
})();

const POINT_KINDS = { bekat: 'Bekat', manzil: 'Manzil', bozor: 'Bozor', shifoxona: 'Shifoxona', maktab: 'Maktab', boshqa: 'Boshqa' };
