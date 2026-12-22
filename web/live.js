'use strict';
/* Ant: life over the colony. The sky follows the clock: night, the blue hour, sunrise, day and sunset, with the sun
   crossing from sunrise to sunset and the moon where it really is, in its real phase. If you gave Ant your town
   (Settings), the real weather there drifts across it: clouds, rain, snow, fog, storms, wind.
   What changes or moves sits in a see-through layer over the picture (hill.js), so the textured anthill underneath
   is never redrawn; clouds, rain and snow move by transforms alone, which the graphics card does by itself. */

const Live = (() => {
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgb = (c, a) => `rgb(${c.map(v => Math.round(clamp(v, 0, 255))).join(' ')}${a != null ? ` / ${a}` : ''})`;
  const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const r1 = n => Math.round(n * 10) / 10;
  const lum = c => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
  // towards grey by t (clouds over the sun), then darker by k (rain, storms)
  const grey = (c, t, k) => { const L = lum(c); return mix(c, [L * 0.97, L * 0.99, L * 1.04], t).map(v => v * (1 - k)); };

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

  // ---- the weather where you live, from /api/weather; null when Ant doesn't know your town, or is offline
  let wx = null, wxAt = 0, wxBusy = false;
  const FRESH = 30 * 60e3;
  async function fetchWeather(force) {
    if (wxBusy || (!force && Date.now() - wxAt < FRESH)) return;
    wxBusy = true;
    wxAt = Date.now();
    try {
      const r = await fetch('/api/weather', { headers: { 'X-Ant': '1' } });
      if (r.ok) setWeather((await r.json()).weather || null);
    } catch { /* offline: keep the sky as it is */ } finally { wxBusy = false; }
  }

  /* What the sky is doing, from the weather code (WMO 4677, as Open-Meteo sends it): its kind and how hard (1-3),
     how much of it is cloud, how gloomy, the wind (km/h), the temperature, and whether it's wet. No weather: a fair
     day with a cloud or two. */
  function conditions() {
    const w = wx;
    if (!w) return { kind: 'fair', amt: 0, cloud: 0.15, gloom: 0, haze: 0, wind: 9, temp: null, wet: false };
    const c = w.code;
    let kind = 'fair', amt = 0;
    if (c === 2) kind = 'partly';
    else if (c === 3) kind = 'overcast';
    else if (c === 45 || c === 48) kind = 'fog';
    else if (c >= 51 && c <= 57) { kind = 'drizzle'; amt = c === 55 || c === 57 ? 2 : 1; }
    else if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) { kind = 'rain'; amt = { 61: 1, 63: 2, 65: 3, 66: 1, 67: 2, 80: 1, 81: 2, 82: 3 }[c]; }
    else if ((c >= 71 && c <= 77) || c === 85 || c === 86) { kind = 'snow'; amt = { 71: 1, 73: 2, 75: 3, 77: 1, 85: 1, 86: 2 }[c]; }
    else if (c >= 95) { kind = 'storm'; amt = c === 95 ? 2 : 3; }
    const least = { partly: 0.3, overcast: 0.9, fog: 0.6, drizzle: 0.75, rain: 0.85, snow: 0.85, storm: 0.95 }[kind] || 0;
    const gloom = { overcast: 0.25, fog: 0.15, drizzle: 0.3, rain: 0.3 + amt * 0.15, snow: 0.4, storm: 0.9 }[kind] || 0;
    const haze = { fog: 0.7, drizzle: 0.15, rain: 0.2 + amt * 0.08, snow: 0.3, storm: 0.35 }[kind] || 0;
    return { kind, amt, cloud: Math.max(clamp((w.cloud || 0) / 100, 0, 1), least), gloom, haze, wind: w.wind || 0, temp: w.temp,
      wet: kind === 'drizzle' || kind === 'rain' || kind === 'storm' || w.precip > 0 };
  }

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
  let box = null, svg = null, layer = null, geo = null, clock = 0, drawn = '';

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
    const d = now(), dark = document.documentElement.dataset.theme === 'dark', g = geo, w = conditions();
    const s = sun(d), P = skyAt(dark ? NIGHT : PAPER, s.e);
    const set = (k, v) => box.style.setProperty(k, v);
    // clouds turn the sky grey (a few scattered ones don't), rain and storms darken it
    const over = 0.8 * ease(0.35, 1, w.cloud), k = 0.22 * w.gloom;
    ['a', 'm', 'b'].forEach(c => set(`--hs-${c}`, rgb(grey(P[c], over, k))));
    // and fog, rain and snow wash the hills out into it, the far ones most
    const horizon = grey(P.b, over, k);
    set('--hs-far', rgb(mix(grey(P.far, over * 0.5, k * 0.6), horizon, Math.min(0.85, w.haze * 1.2))));
    set('--hs-near', rgb(mix(grey(P.near, over * 0.5, k * 0.6), horizon, w.haze * 0.75)));
    const clear = 1 - ease(0.6, 0.97, w.cloud);
    set('--hs-stars', (P.stars * (1 - ease(0.3, 0.9, w.cloud))).toFixed(2));
    // the sun: orange and big-glowing on the horizon, pale and small-glowing up high (and softer on the night theme)
    const hi = ease(0, 0.25, s.e);
    set('--hs-sun', rgb(mix(hex('#ffcf94'), hex(dark ? '#f6e8c6' : '#fff5dc'), hi)));
    set('--hs-sun-a', rgb(mix(hex('#ffb36e'), hex(dark ? '#f6e2b6' : '#fff3d2'), hi)));
    set('--hs-sun-b', rgb(mix(hex('#ff8f4a'), hex(dark ? '#d8b57a' : '#ffd893'), hi)));
    set('--hs-sun-o', (s.day ? ease(-0.02, 0.04, s.e) * (dark ? 0.85 : 1) * clear : 0).toFixed(2));
    const sg = svg.querySelector('.sun-g'), mg = svg.querySelector('.moon-g');
    if (sg && s.day) { const [x, y] = arc(s.p, g); sg.setAttribute('transform', `translate(${x} ${y})`); }
    // the moon: bright at night, a pale ghost by day; lit on the right while it waxes (the left, south of the equator)
    const m = moon(d, s);
    if (mg && m.up) {
      const [x, y] = arc(m.p, g), south = wx && wx.lat < 0;
      mg.setAttribute('transform', `translate(${x} ${y})`);
      mg.querySelector('.moon').setAttribute('d', Hill.moonPath(11, south ? 1 - m.age : m.age));
    }
    set('--hs-moon-o', (m.up ? (0.3 + 0.7 * ease(0.08, -0.1, s.e)) * clear : 0).toFixed(2));
    // what the weather layer is drawn in: clouds lit by the hour and darkened by rain, rain and fog that show
    // against the sky behind them
    const skyL = lum(grey(P.m, over, k));
    set('--hl-cloud', rgb(grey(P.cloud, 0.6 * w.gloom, 0.45 * w.gloom)));
    set('--hl-rain', skyL > 150 ? 'rgb(58 74 104 / .55)' : 'rgb(208 222 246 / .45)');
    set('--hl-snow', skyL > 150 ? 'rgb(255 255 255 / .95)' : 'rgb(236 242 255 / .85)');
    set('--hl-fog', rgb(mix(grey(P.m, 0.6, 0), [255, 255, 255], skyL > 150 ? 0.5 : 0.3), skyL > 150 ? 0.85 : 0.55));
    const dim = layer.querySelector('.hl-dim');
    if (dim) dim.style.opacity = Math.min(0.5, P.dim + 0.12 * w.gloom).toFixed(2);
    layer.dataset.e = s.e.toFixed(3);
    layer.dataset.wx = w.kind;
    const key = `${w.kind}${w.amt}|${Math.round(w.cloud * 10)}|${Math.round(w.wind / 8)}`;
    if (key !== drawn) drawWeather(w, key);
  }

  // ---- the weather layer
  let wxTimers = [];
  const rng = seed => { let s = seed >>> 0 || 1; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };
  const loopAnim = (el, frames, ms, start = Math.random()) => {
    if (REDUCED) return null;
    const a = el.animate(frames, { duration: ms, iterations: Infinity, easing: 'linear' });
    a.currentTime = start * ms;
    return a;
  };

  // a puffy cloud in one colour: round tops on a flat, rounded base
  function cloudSvg(w, h, rand) {
    const n = 3 + Math.floor(rand() * 3);
    let c = '';
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), r = h * (0.3 + rand() * 0.16) * (1.25 - Math.abs(u - 0.45) * 0.9);
      c += `<circle cx="${r1(w * (0.2 + 0.6 * u) + (rand() - 0.5) * w * 0.06)}" cy="${r1(h * 0.78 - r * 0.75)}" r="${r1(r)}"/>`;
    }
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${c}<rect x="${r1(w * 0.07)}" y="${r1(h * 0.5)}" width="${r1(w * 0.86)}" height="${r1(h * 0.36)}" rx="${r1(h * 0.18)}"/></svg>`;
  }

  // a tile of falling streaks or flakes, as a mask, so the colour can follow the hour (seamless when moved by (dx, h))
  function tile(w, h, n, draw, rand) {
    let s = '';
    for (let i = 0; i < n; i++) {
      const x = rand() * w, y = rand() * h, one = draw(rand);
      for (const [ox, oy] of [[0, 0], [-w, 0], [0, -h], [-w, -h], [w, 0], [0, h]]) s += one(x + ox, y + oy);
    }
    return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${s}</svg>`)}")`;
  }
  const streak = (len, slant, width) => rand => { const l = len * (0.75 + rand() * 0.5); return (x, y) => `<path d='M${r1(x)} ${r1(y)}l${r1(slant * l)} ${r1(l)}' stroke='#000' stroke-width='${width}' stroke-linecap='round'/>`; };
  const flake = (r0, r) => rand => { const rr = r1(r0 + rand() * r); return (x, y) => `<circle cx='${r1(x)}' cy='${r1(y)}' r='${rr}'/>`; };

  // one falling layer: a mask tile over the sky (and the mound and grass), moving down and along its own slant
  function fall(host, g, o, rand) {
    const el = document.createElement('div');
    el.className = `hl-fall ${o.cls}`;
    el.style.cssText = `height:${g.G + 2}px;opacity:${o.opacity}`;
    const i = document.createElement('i');
    i.style.cssText = `left:${-o.w}px;top:${-o.h}px;width:${g.W + 2 * o.w}px;height:${g.G + 2 + 2 * o.h}px;`
      + `-webkit-mask-image:${o.mask};mask-image:${o.mask};-webkit-mask-size:${o.w}px ${o.h}px;mask-size:${o.w}px ${o.h}px`;
    el.appendChild(i);
    host.appendChild(el);
    loopAnim(i, [{ transform: 'translate(0,0)' }, { transform: `translate(${o.dx}px,${o.h}px)` }], o.ms);
    if (o.sway) loopAnim(el, [{ transform: 'translateX(0)' }, { transform: `translateX(${o.sway}px)` }, { transform: 'translateX(0)' }], 4200 + rand() * 1800);
  }

  function drawWeather(w, key) {
    const host = layer && layer.querySelector('.hl-wx');
    if (!host) return;
    drawn = key;
    wxTimers.forEach(clearTimeout);
    wxTimers = [];
    host.textContent = '';
    const g = geo, rand = rng(g.W * 7 + w.amt * 131 + Math.round(w.cloud * 97));
    const skyH = g.top - 6;                  // clouds float above the mound's top

    // a grey deck across the top when it's overcast
    if (w.cloud > 0.8) {
      const deck = document.createElement('div');
      deck.className = 'hl-deck';
      deck.style.height = `${r1(skyH * (0.8 + w.gloom * 0.6))}px`;
      deck.style.opacity = (ease(0.8, 1, w.cloud) * (0.55 + w.gloom * 0.4)).toFixed(2);
      host.appendChild(deck);
    }
    // clouds, drifting with the wind: more and bigger the cloudier it is, faster the windier
    const n = w.cloud < 0.05 ? 0 : Math.max(1, Math.round(w.cloud * 6.5));
    for (let i = 0; i < n; i++) {
      const cw = Math.round((80 + rand() * 120) * (0.85 + w.cloud * 0.4)), ch = Math.round(cw * (0.3 + rand() * 0.08));
      const lane = document.createElement('div');
      lane.className = 'hl-lane';
      lane.style.cssText = `top:${Math.round(-ch * 0.25 + rand() * (skyH - ch * 0.5))}px;height:${ch}px`;
      lane.innerHTML = `<div class="hl-cloud" style="left:${-cw}px;opacity:${(0.72 + rand() * 0.25).toFixed(2)}">${cloudSvg(cw, ch, rand)}</div>`;
      host.appendChild(lane);
      const speed = (3 + w.wind * 0.45) * (cw / 150);           // px a second
      const a = loopAnim(lane, [{ transform: 'translateX(0)' }, { transform: `translateX(${g.W + cw}px)` }], ((g.W + cw) / speed) * 1000, (i + rand() * 0.8) / n);
      if (!a) lane.style.transform = `translateX(${Math.round(((i + 0.5) / n) * (g.W + cw))}px)`;
    }
    // rain and drizzle: two layers of streaks, slanted by the wind, the far one finer and slower
    if (w.kind === 'rain' || w.kind === 'drizzle' || w.kind === 'storm') {
      const dense = w.kind === 'drizzle' ? 0.8 + w.amt * 0.4 : 1.4 + w.amt * 0.9;
      // wide tiles, so the streaks don't line up in rows
      [[240, 1.3, 21, 600, 1, 'near'], [200, 0.85, 12, 400, 0.75, 'far']].forEach(([tw, sw, len, v, op, cls]) => {
        const th = Math.round(clamp(tw / clamp(0.06 + w.wind / 110, 0.1, 0.5), 400, 2400));
        const slant = tw / th, ln = w.kind === 'drizzle' ? len * 0.55 : len;
        fall(host, g, { cls: `hl-rain ${cls}`, w: tw, h: th, dx: tw, ms: (th / v) * 1000 * (w.kind === 'drizzle' ? 1.5 : 1),
          opacity: (op * (REDUCED ? 0.6 : 1)).toFixed(2), mask: tile(tw, th, Math.round((dense * tw * th) / 10000), streak(ln, slant, sw), rand) }, rand);
      });
    }
    // snow: two layers of flakes, drifting down and swaying
    if (w.kind === 'snow') {
      [[130, 1.3, 1.2, 46, 1, 'near', 14], [100, 0.7, 0.8, 26, 0.8, 'far', -9]].forEach(([tw, r0, r, v, op, cls, sway]) => {
        fall(host, g, { cls: `hl-snow ${cls}`, w: tw, h: tw, dx: 0, ms: (tw / v) * 1000, sway, opacity: op,
          mask: tile(tw, tw, Math.round(((0.5 + w.amt * 0.4) * tw * tw) / 1000), flake(r0, r), rand) }, rand);
      });
    }
    // fog: soft banks over the ground, drifting slowly to and fro
    if (w.kind === 'fog') {
      const low = document.createElement('div');
      low.className = 'hl-haze';
      low.style.cssText = `top:${g.top - 20}px;height:${g.G + 8 - g.top + 20}px`;
      host.appendChild(low);
      for (let k = 0; k < 4; k++) {
        const bank = document.createElement('div');
        bank.className = 'hl-fog';
        bank.style.cssText = `top:${g.G - 84 + k * 18}px;height:${70 + k * 10}px;left:${-g.W * 0.25}px;width:${g.W * 1.5}px;opacity:${(1 - k * 0.15).toFixed(2)};background-position:${k * 97}px 0`;
        host.appendChild(bank);
        const far = (k % 2 ? -1 : 1) * g.W * 0.12;
        if (!REDUCED) bank.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${far}px)` }], { duration: 50000 + k * 13000, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' });
      }
    }
    // storms: now and then the sky flashes, sometimes with a bolt
    if (w.kind === 'storm' && !REDUCED) {
      const flash = document.createElement('div');
      flash.className = 'hl-flash';
      flash.style.height = `${g.G + 2}px`;
      host.appendChild(flash);
      const strike = () => {
        if (!layer.isConnected || document.hidden) { wxTimers.push(setTimeout(strike, 5000)); return; }
        flash.animate([{ opacity: 0 }, { opacity: 0.75, offset: 0.06 }, { opacity: 0.05, offset: 0.2 }, { opacity: 0.5, offset: 0.3 }, { opacity: 0 }], { duration: 900, easing: 'ease-out' });
        if (Math.random() < 0.6) {
          let x = g.W * (0.1 + Math.random() * 0.8), y = 0, d = `M${r1(x)} 0`;
          while (y < g.G - 40) { y += 10 + Math.random() * 16; x += (Math.random() - 0.5) * 26; d += `L${r1(x)} ${r1(y)}`; }
          const bolt = document.createElement('div');
          bolt.className = 'hl-bolt';
          bolt.innerHTML = `<svg width="${g.W}" height="${g.G}"><path d="${d}"/></svg>`;
          host.appendChild(bolt);
          bolt.animate([{ opacity: 1 }, { opacity: 0.2, offset: 0.25 }, { opacity: 0.9, offset: 0.35 }, { opacity: 0 }], { duration: 700 }).finished.then(() => bolt.remove(), () => bolt.remove());
        }
        wxTimers.push(setTimeout(strike, 6000 + Math.random() * 16000));
      };
      wxTimers.push(setTimeout(strike, 1500 + Math.random() * 4000));
    }
  }

  function setWeather(w) {
    wx = w && typeof w.code === 'number' ? w : null;
    paint();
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
    if (!layer || layer.dataset.key !== key) { layer = build(g); layer.dataset.key = key; drawn = ''; }
    geo = g;
    box.appendChild(layer);
    paint();
    fetchWeather();
    if (!clock) {
      clock = setInterval(() => { paint(); if (svg && svg.isConnected && !document.hidden) fetchWeather(); }, 30000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && svg && svg.isConnected) fetchWeather(); });
    }
  }

  // the theme changes the sky's colours: repaint straight away (Settings previews it before saving)
  new MutationObserver(() => paint()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return {
    mount,
    refresh: () => fetchWeather(true),      // after the town changes in Settings
    // for tests: stop the clock at a moment (ms since 1970), or null to follow the real one; set the weather by hand
    setNow(ms) { fakeNow = ms; paint(); },
    setWeather,
  };
})();
