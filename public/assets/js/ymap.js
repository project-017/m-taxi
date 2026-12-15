// m-taxi — Yandex Maps JS API v3 bilan ishlash (3D ko'rinish, marshrut, belgilar)
// Barcha sahifalar (mijoz ilovasi, haydovchi, admin) shu faylni ishlatadi.
// Koordinatalar ilovada {lat, lng} ko'rinishida; Yandex v3 esa [lng, lat] kutadi.

const YM = (() => {
  const REGION = { south: 37.9, west: 64.8, north: 39.75, east: 67.65 };
  const TILT = (55 * Math.PI) / 180;
  let loading = null;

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

  // Skriptni yuklash: avval o'zbek tilida, bo'lmasa rus tilida
  function load(key) {
    if (!key) return Promise.reject(new Error('nokey'));
    if (window.ymaps3) return window.ymaps3.ready.then(() => window.ymaps3);
    return (loading ||= (async () => {
      let lastErr;
      for (const lang of ['uz_UZ', 'ru_RU']) {
        try {
          await addScript(`https://api-maps.yandex.ru/v3/?apikey=${encodeURIComponent(key)}&lang=${lang}`);
          if (!window.ymaps3) throw new Error('load');
          await window.ymaps3.ready;
          return window.ymaps3;
        } catch (e) {
          lastErr = e;
          try { delete window.ymaps3; } catch { window.ymaps3 = undefined; }
        }
      }
      loading = null;
      throw lastErr || new Error('load');
    })());
  }

  // Ikki nuqta orasidagi masofa (km, to'g'ri chiziq bo'yicha)
  function km(a, b) {
    const R = 6371, rad = (x) => (x * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const lineKm = (pts) => pts.reduce((s, p, i) => (i ? s + km(pts[i - 1], p) : 0), 0);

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
    car: (busy) => `<div class="mk-car ${busy ? 'busy' : ''}"><svg viewBox="0 0 24 40" width="18" height="30"><rect x="2" y="2" width="20" height="36" rx="7" fill="currentColor" stroke="#15171c" stroke-width="2"/><rect x="5" y="9" width="14" height="7" rx="2" fill="#15171c" opacity=".75"/><rect x="5" y="27" width="14" height="5" rx="2" fill="#15171c" opacity=".55"/></svg></div>`,
    pickup: (label) => `<div class="mk-pin a"><i></i></div>${label ? `<span class="mk-label strong">${escH(label)}</span>` : ''}`,
    dest: (label) => `<div class="mk-pin b"><i></i></div>${label ? `<span class="mk-label strong">${escH(label)}</span>` : ''}`,
    me: () => '<div class="mk-me"><i></i></div>',
    order: (label) => `<div class="mk-order">${escH(label || '')}</div>`
  };

  // ---------------- Xarita ----------------
  class MapView {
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

  function placeholder(host, err) {
    host.innerHTML = `<div class="map-empty"><div><b>Xarita yuklanmadi</b>${err && err.message === 'nokey'
      ? 'Vercel sozlamalarida <code>YANDEX_MAPS_API_KEY</code> o\'rnatilmagan.'
      : 'Internet aloqasini yoki Yandex kalit sozlamalarini tekshiring.'}</div></div>`;
  }

  // Xarita yaratish. controls: ['zoom','3d','locate'] — o'ng tomondagi tugmalar
  async function create(host, opts = {}) {
    const cfg = await getConfig();
    let y;
    try { y = await load(cfg.yandexKey); } catch (e) { placeholder(host, e); return null; }
    const r = cfg.region || REGION;
    const c = opts.center || { lat: 38.987, lng: 65.692 };
    host.innerHTML = '<div class="ym-canvas"></div><div class="ym-ctrls"></div>';
    host.classList.add('ym-host');
    const canvas = host.querySelector('.ym-canvas');
    let map;
    try {
      map = new y.YMap(canvas, {
        location: { center: toLL(c), zoom: opts.zoom || 13 },
        camera: { tilt: opts.tilt ? TILT : 0, azimuth: 0 },
        behaviors: ['drag', 'pinchZoom', 'scrollZoom', 'dblClick', 'mouseRotate', 'mouseTilt', 'pinchRotate', 'panTilt'],
        restrictMapArea: [[r.west, r.north], [r.east, r.south]],
        zoomRange: { min: 8, max: 21 },
        ...(opts.margin ? { margin: opts.margin } : {})
      });
      map.addChild(new y.YMapDefaultSchemeLayer({}));
      map.addChild(new y.YMapDefaultFeaturesLayer({}));
    } catch (e) {
      console.error(e);
      placeholder(host, e);
      return null;
    }
    const view = new MapView(y, map, host, opts);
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
