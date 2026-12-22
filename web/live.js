'use strict';
/* Ant: life over the colony. The sky follows the clock: night, the blue hour, sunrise, day and sunset, with the sun
   crossing from sunrise to sunset and the moon where it really is, in its real phase. What changes or moves sits in
   a see-through layer over the picture (hill.js), so the textured anthill underneath is never redrawn. */

const Live = (() => {
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgb = c => `rgb(${c.map(v => Math.round(clamp(v, 0, 255))).join(' ')})`;
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const r1 = n => Math.round(n * 10) / 10;

  /* The sky by the sun's height e: -1 at midnight, 0 at sunrise and sunset, 1 at noon. Each row: sky top, middle and
     horizon, far and near hills, clouds, how bright the stars are, and how much the night dims the ground. */
  const ROW = (e, a, m, b, far, near, cloud, stars, dim) => ({ e, a: hex(a), m: hex(m), b: hex(b), far: hex(far), near: hex(near), cloud: hex(cloud), stars, dim });
  const PAPER = [
    ROW(-1, '#0f1830', '#1b2646', '#2e3a60', '#2c3650', '#232b42', '#3a4462', 1, 0.4),
    ROW(-0.22, '#0f1830', '#1b2646', '#2e3a60', '#2c3650', '#232b42', '#3a4462', 1, 0.4),
    ROW(-0.11, '#222d54', '#4e4e7a', '#b27e88', '#5c5a74', '#4a4960', '#7c708c', 0.45, 0.22),
    ROW(0, '#5b6b98', '#c99b94', '#f2b27c', '#a8937f', '#8f8068', '#eab9a2', 0, 0.08),
    ROW(0.12, '#e4dccc', '#f0d3ab', '#f5c489', '#d6bf96', '#bcad7c', '#fbecd8', 0, 0),
    ROW(0.35, '#eee4cf', '#f2dfbd', '#f5d9ab', '#ddcba2', '#c3b787', '#fffaf1', 0, 0),
  ];
  const NIGHT = [
    ROW(-1, '#0d1424', '#18203a', '#27304a', '#222b42', '#1a2131', '#283048', 1, 0.16),
    ROW(-0.22, '#0d1424', '#18203a', '#27304a', '#222b42', '#1a2131', '#283048', 1, 0.16),
    ROW(-0.11, '#161d38', '#2e3052', '#6a4c5e', '#2c2c44', '#222336', '#3e3a52', 0.5, 0.1),
    ROW(0, '#27305a', '#6a4e62', '#b0704f', '#463a44', '#372e38', '#7a5a5a', 0, 0.04),
    ROW(0.12, '#45506e', '#7c6a64', '#b58658', '#55483f', '#443a32', '#8c7c70', 0, 0),
    ROW(0.35, '#4f6580', '#7d8a92', '#a89c82', '#5f6555', '#4b5143', '#a7adb0', 0, 0),
  ];
  function skyAt(rows, e) {
    const i = rows.findIndex(r => r.e >= e);
    if (i < 0) return rows[rows.length - 1];
    if (i === 0) return rows[0];
    const A = rows[i - 1], B = rows[i], t = (e - A.e) / (B.e - A.e), out = {};
    for (const k in A) out[k] = Array.isArray(A[k]) ? mix(A[k], B[k], t) : A[k] + (B[k] - A[k]) * t;
    return out;
  }

  // ---- the clock (tests can stop it at any moment)
  let fakeNow = null;
  const now = () => (fakeNow != null ? new Date(fakeNow) : new Date());
  const minutes = d => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;

  let wx = null;          // the weather where you live (step 2); until then, a clear sky and the default day
  // sunrise and sunset in minutes after midnight on this computer's clock: your town's if Ant knows it, else 6:15 and 18:15
  function sunHours() {
    if (wx && wx.sun) {
      const r = minutes(new Date(wx.sun[0] * 1000)), s = minutes(new Date(wx.sun[1] * 1000));
      if (s - r > 60 && s - r < 1380) return [r, s];
    }
    return [375, 1095];
  }
  // where the sun is: p, how far along its way across (by day) or under (by night); e, its height
  function sun(d) {
    const t = minutes(d), [rise, set] = sunHours(), day = set - rise;
    if (t >= rise && t <= set) { const p = (t - rise) / day; return { day: true, p, e: Math.sin(Math.PI * p), rise, set }; }
    const p = ((t - set + 1440) % 1440) / (1440 - day);
    return { day: false, p, e: -Math.sin(Math.PI * p), rise, set };
  }
  // the moon: its age in the month (0 new, .5 full), and where it is. It's highest about age × 24 hours after the sun
  // is, so a full moon rides high at midnight and a first quarter at sunset; it's up for about 12 hours around that.
  const SYNODIC = 29.530588853, NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
  function moon(d, s) {
    const age = (((d - NEW_MOON) / 864e5 / SYNODIC) % 1 + 1) % 1, lit = (1 - Math.cos(age * Math.PI * 2)) / 2;
    const off = ((minutes(d) - (s.rise + s.set) / 2 - age * 1440) % 1440 + 1440 + 720) % 1440 - 720;
    return { age, lit, p: (off + 360) / 720, up: Math.abs(off) < 360 && lit > 0.03 };
  }

  // ---- the layer over the picture
  let box = null, svg = null, layer = null, geo = null, clock = 0;

  function build(g) {
    const el = document.createElement('div');
    el.className = 'hill-live';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = `width:${g.W}px;height:${g.H}px`;
    // the night's dimming covers the mound and the grass, not the soil below them
    el.innerHTML = `<div class="hl-dim" style="top:${g.top - 14}px;height:${g.G + 3 - g.top + 14}px"></div><div class="hl-wx"></div><div class="hl-life"></div>`;
    return el;
  }

  // the sun and the moon cross the sky on the same low arc, rising and setting behind the far hills
  const arc = (p, g) => {
    const hz = g.G - 24;
    return [r1(46 + p * (g.W - 92)), r1(hz - Math.sin(Math.PI * clamp(p, 0, 1)) * (hz - 40))];
  };

  function paint() {
    if (!svg || !svg.isConnected) return;
    const d = now(), dark = document.documentElement.dataset.theme === 'dark', g = geo;
    const s = sun(d), P = skyAt(dark ? NIGHT : PAPER, s.e);
    const set = (k, v) => box.style.setProperty(k, v);
    ['a', 'm', 'b', 'far', 'near'].forEach(k => set(`--hs-${k}`, rgb(P[k])));
    set('--hs-stars', P.stars.toFixed(2));
    // the sun: orange and big-glowing on the horizon, pale and small-glowing up high (and softer on the night theme)
    const hi = ease(0, 0.25, s.e);
    set('--hs-sun', rgb(mix(hex('#ffcf94'), hex(dark ? '#f6e8c6' : '#fff5dc'), hi)));
    set('--hs-sun-a', rgb(mix(hex('#ffb36e'), hex(dark ? '#f6e2b6' : '#fff3d2'), hi)));
    set('--hs-sun-b', rgb(mix(hex('#ff8f4a'), hex(dark ? '#d8b57a' : '#ffd893'), hi)));
    set('--hs-sun-o', (s.day ? ease(-0.02, 0.04, s.e) * (dark ? 0.85 : 1) : 0).toFixed(2));
    const sg = svg.querySelector('.sun-g'), mg = svg.querySelector('.moon-g');
    if (sg && s.day) { const [x, y] = arc(s.p, g); sg.setAttribute('transform', `translate(${x} ${y})`); }
    // the moon: bright at night, a pale ghost by day; lit on the right while it waxes (the left, south of the equator)
    const m = moon(d, s);
    if (mg && m.up) {
      const [x, y] = arc(m.p, g), south = wx && wx.lat < 0;
      mg.setAttribute('transform', `translate(${x} ${y})`);
      mg.querySelector('.moon').setAttribute('d', Hill.moonPath(11, south ? 1 - m.age : m.age));
    }
    set('--hs-moon-o', (m.up ? 0.3 + 0.7 * ease(0.08, -0.1, s.e) : 0).toFixed(2));
    const dim = layer.querySelector('.hl-dim');
    if (dim) dim.style.opacity = P.dim.toFixed(2);
    layer.dataset.e = s.e.toFixed(3);
  }

  // called each time the colony is drawn: keep the layer from last time if the picture is the same size,
  // so whatever is passing isn't cut short
  function mount(el) {
    box = el;
    svg = el.querySelector('svg.hill');
    if (!svg) return;
    const ds = svg.dataset;
    const g = { W: +svg.getAttribute('width'), H: +svg.getAttribute('height'), G: +ds.g, top: +ds.top, cx: +ds.cx, bw: +ds.bw, mh: +ds.mh };
    const key = [g.W, g.H, g.G, g.bw, g.mh].join();
    if (!layer || layer.dataset.key !== key) { layer = build(g); layer.dataset.key = key; }
    geo = g;
    box.appendChild(layer);
    paint();
    if (!clock) clock = setInterval(paint, 30000);
  }

  // the theme changes the sky's colours: repaint straight away (Settings previews it before saving)
  new MutationObserver(() => paint()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return {
    mount,
    // for tests: stop the clock at a moment (ms since 1970), or null to follow the real one
    setNow(ms) { fakeNow = ms; paint(); },
  };
})();
