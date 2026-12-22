'use strict';
/* Ant: the colony, drawn as an anthill in cross-section. Above ground, a mound of soil and pine needles that grows as
   you level up. Below, the nest: one tunnel per goal and one room per step. Finished steps are rooms full of stores,
   the room you're on glows, and rooms still to dig are faint outlines. Ants walk the tunnels you worked in this week.
   Pure string building: colony() returns an SVG string. Colours live in style.css (light and dark). */

const Hill = (() => {
  const r1 = n => Math.round(n * 10) / 10;
  const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  }

  // Catmull-Rom through points, as cubic Bézier segments
  function smooth(p) {
    if (p.length < 2) return '';
    let d = `M${r1(p[0][0])} ${r1(p[0][1])}`;
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], n = p[i + 2] || c;
      d += ` C${r1(b[0] + (c[0] - a[0]) / 6)} ${r1(b[1] + (c[1] - a[1]) / 6)} ${r1(c[0] - (n[0] - b[0]) / 6)} ${r1(c[1] - (n[1] - b[1]) / 6)} ${r1(c[0])} ${r1(c[1])}`;
    }
    return d;
  }
  // the same, closed into a loop
  function loop(p) {
    const n = p.length;
    let d = `M${r1(p[0][0])} ${r1(p[0][1])}`;
    for (let i = 0; i < n; i++) {
      const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n], q = p[(i + 2) % n];
      d += ` C${r1(b[0] + (c[0] - a[0]) / 6)} ${r1(b[1] + (c[1] - a[1]) / 6)} ${r1(c[0] - (q[0] - b[0]) / 6)} ${r1(c[1] - (q[1] - b[1]) / 6)} ${r1(c[0])} ${r1(c[1])}`;
    }
    return d + 'Z';
  }
  const plen = p => p.reduce((L, q, i) => (i ? L + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
  const dot = (x, y, r) => `M${r1(x - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(r * 2)} 0a${r1(r)} ${r1(r)} 0 1 0 -${r1(r * 2)} 0`;
  // a wavy line across the picture
  const wave = (y, W, amp, len, ph, step = 40) => {
    const p = [];
    for (let x = -40; x <= W + 40; x += step) p.push([x, y + Math.sin(x / len + ph) * amp + Math.sin(x / (len * 0.37) + ph * 2) * amp * 0.35]);
    return p;
  };
  // a lumpy stone, turned at random
  function stone(x, y, rx, ry, rand) {
    const rot = rand() * Math.PI, pts = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2, k = 0.8 + rand() * 0.32, px = Math.cos(a) * rx * k, py = Math.sin(a) * ry * k;
      pts.push([x + px * Math.cos(rot) - py * Math.sin(rot), y + px * Math.sin(rot) + py * Math.cos(rot)]);
    }
    return loop(pts);
  }

  /* the lit part of the moon, radius r, at phase 0 (new) … .5 (full) … 1 (new again), lit on the right while it waxes
     (as seen from the north; flip it for the south). The outer edge is a half circle, the shadow's edge half an ellipse. */
  function moonPath(r, phase) {
    const c = Math.cos(phase * Math.PI * 2), rx = r1(Math.abs(c) * r), wax = phase < 0.5;
    const d = `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${c > 0 ? 0 : 1} 0 ${-r}Z`;
    return wax ? d : `M0 ${-r}A${r} ${r} 0 0 0 0 ${r}A${rx} ${r} 0 0 ${c > 0 ? 1 : 0} 0 ${-r}Z`;
  }

  let ctx2d;
  function textW(s, font) {
    try {
      ctx2d = ctx2d || document.createElement('canvas').getContext('2d');
      ctx2d.font = font;
      return ctx2d.measureText(s).width;
    } catch { return s.length * 7.5; }
  }
  // the app's own font (style.css --font), for the names in the soil; measured here so labels fit
  const SANS = '"Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

  // a wood ant seen from above, facing +x: bent legs and feelers, dark gaster, red waist and head
  const ANT = '<path class="ant-l" d="M-1.2-.7l-2.3-2.4-2.4-1.1M-1.2.7l-2.3 2.4-2.4 1.1M-.2-.9l.5-2.8 1.5-2M-.2.9l.5 2.8 1.5 2M.8-.7l2.4-1.8 1.4-2.4M.8.7l2.4 1.8 1.4 2.4M5.3-1.1q1.6-2.4 4-2.9M5.3 1.1q1.6 2.4 4 2.9"/>'
    + '<ellipse class="ant-g" cx="-5.6" rx="4" ry="2.9"/><ellipse class="ant-b" cx="-.4" rx="2.4" ry="1.5"/><ellipse class="ant-b" cx="3.7" rx="2.3" ry="2"/>'
    + '<ellipse class="ant-h" cx="-6.4" cy="-1.1" rx="1.7" ry=".8"/>';

  function walkers(id, pts, n, seed, reduced) {
    const len = plen(pts);
    if (!n || len < 30) return '';
    const rand = rng(seed);
    let out = '';
    if (reduced) {          // no motion: a few ants resting along the tunnel
      for (let i = 0; i < n; i++) {
        const p = pts[Math.min(pts.length - 1, Math.floor(((i + 1) * pts.length) / (n + 1)))];
        out += `<g class="ant" transform="translate(${r1(p[0])} ${r1(p[1])}) rotate(${Math.round(rand() * 360)})">${ANT}</g>`;
      }
      return out;
    }
    const dur = clamp(len / 18, 5, 36);
    for (let i = 0; i < n; i++) {
      const off = (dur * 2 * i) / n + rand() * 2;
      out += `<g class="ant"><animateMotion dur="${r1(dur * 2)}s" repeatCount="indefinite" begin="-${r1(off)}s"`
        + ` keyPoints="0;1;0" keyTimes="0;0.5;1" calcMode="linear" rotate="auto"><mpath href="#${id}"/></animateMotion>${ANT}</g>`;
    }
    return out;
  }

  // a tunnel dug through the soil: packed walls, the dark hollow, a shadowed ceiling and a lit floor
  const walls = (d, sm, id) => `<path${id ? ` id="${id}"` : ''} class="t-wall${sm ? ' sm' : ''}" d="${d}"/>`;
  const inside = (d, sm, upright) => `<path class="t-hollow${sm ? ' sm' : ''}" d="${d}"/>`
    + `<path class="t-ceil${sm ? ' sm' : ''}" d="${d}" transform="translate(${upright ? '-2.6 0' : `0 ${sm ? -1.6 : -2.8}`})"/>`
    + `<path class="t-floor${sm ? ' sm' : ''}" d="${d}" transform="translate(${upright ? '4 0' : `0 ${sm ? 2.2 : 4.2}`})"/>`;

  // a dug room's hollow, for the hand-dug layer
  const roomWall = (x, y, rx, ry) => `<ellipse class="r-wall" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 4)}" ry="${r1(ry + 3.5)}"/>`;
  const roomHollow = (x, y, rx, ry) => `<ellipse class="r-hollow" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(ry)}" fill="url(#hRoom)"/>`
    + `<path class="r-floor" d="M${r1(x - rx * 0.8)} ${r1(y + ry * 0.5)}Q${r1(x)} ${r1(y + ry * 1.08)} ${r1(x + rx * 0.8)} ${r1(y + ry * 0.5)}"/>`;

  // what's in a room, and the part you click: stores when done, a glow and a digging ant where you are
  // moving parts (the glow and the digging ant) go to fx when given, to be drawn on their own layer
  function room(x, y, rx, ry, state, color, attrs, rand, fx, faded = '') {
    let s = `<g class="room ${state}" ${attrs} style="--c:${color}">`;
    if (state === 'todo') s += `<ellipse class="r-plan" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(ry)}"/>`;
    if (state === 'done') {
      s += `<path class="r-store" d="M${r1(x - rx * 0.8)} ${r1(y + ry * 0.7)}C${r1(x - rx * 0.5)} ${r1(y - ry * 0.05)} ${r1(x + rx * 0.3)} ${r1(y - ry * 0.12)} ${r1(x + rx * 0.8)} ${r1(y + ry * 0.7)}Z"/>`;
      if (rx > 12) {
        let seeds = '';
        for (let i = 0; i < 4; i++) seeds += dot(x + (rand() - 0.55) * rx * 0.9, y + ry * (0.18 + rand() * 0.32), 0.9 + rand() * 0.7);
        s += `<path class="r-seed" d="${seeds}"/>`;
      }
      if (rx > 15) {
        s += [[-0.52, 0.36, -20], [0.5, 0.42, 25], [0.32, 0.5, -8]].map(([kx, ky, a]) => {
          const ex = x + rx * kx, ey = y + ry * ky;
          return `<ellipse class="r-egg" cx="${r1(ex)}" cy="${r1(ey)}" rx="${r1(rx * 0.12)}" ry="${r1(rx * 0.085)}" transform="rotate(${a} ${r1(ex)} ${r1(ey)})"/>`;
        }).join('');
      }
    } else if (state === 'current') {
      let crumbs = '';
      for (let i = 0; i < 5; i++) crumbs += dot(x + rx * (0.25 + rand() * 0.5), y + ry * (0.45 + rand() * 0.3), 0.8 + rand() * 0.8);
      const moving = `<g class="${faded.trim()}" style="--c:${color}"><ellipse class="r-glow" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 6)}" ry="${r1(ry + 5)}" filter="url(#hBlur)"/>`
        + `<g class="ant digger" transform="translate(${r1(x - rx * 0.15)} ${r1(y + ry * 0.2)}) rotate(-12) scale(${r1(clamp(rx / 22, 0.7, 1.15))})"><g class="dig">${ANT}</g></g></g>`;
      s += `<ellipse class="r-ring" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 5)}" ry="${r1(ry + 4.5)}"/><path class="r-crumb" d="${crumbs}"/>`;
      if (fx) fx.push(moving); else s += moving;
    }
    return s + `<ellipse class="r-hit" cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 4)}" ry="${r1(ry + 4)}"/></g>`;
  }

  const DEFS = `<defs>
    <linearGradient id="hSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky-a"/><stop offset=".55" class="sky-m"/><stop offset="1" class="sky-b"/></linearGradient>
    <radialGradient id="hSun"><stop offset="0" class="sun-a"/><stop offset=".4" class="sun-b"/><stop offset="1" class="sun-c"/></radialGradient>
    <radialGradient id="hMoon"><stop offset=".2" class="moon-a"/><stop offset="1" class="moon-b"/></radialGradient>
    <linearGradient id="hSoil" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="soil-1"/><stop offset=".45" class="soil-2"/><stop offset="1" class="soil-3"/></linearGradient>
    <linearGradient id="hHumus" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="hum-a"/><stop offset="1" class="hum-b"/></linearGradient>
    <linearGradient id="hMound" x1="0" y1="0" x2=".8" y2="1"><stop offset="0" class="mound-a"/><stop offset=".55" class="mound-b"/><stop offset="1" class="mound-c"/></linearGradient>
    <linearGradient id="hShade" x1="0" y1="0" x2="1" y2="0"><stop offset=".45" class="shade-a"/><stop offset="1" class="shade-b"/></linearGradient>
    <radialGradient id="hRock" cx=".36" cy=".3" r=".8"><stop offset="0" class="rock-a"/><stop offset=".55" class="rock-b"/><stop offset="1" class="rock-c"/></radialGradient>
    <radialGradient id="hRoom" cx=".5" cy=".2" r=".9"><stop offset="0" class="room-a"/><stop offset="1" class="room-b"/></radialGradient>
    <radialGradient id="hVig" cx=".5" cy=".25" r=".85"><stop offset=".55" class="vig-a"/><stop offset="1" class="vig-b"/></radialGradient>
    <filter id="hBlur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="hRough" x="-3%" y="-3%" width="106%" height="106%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="1" seed="11"/>
      <feDisplacementMap in="SourceGraphic" scale="5" xChannelSelector="R" yChannelSelector="G"/></filter>
    <filter id="hGritD" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" stitchTiles="stitch"/>
      <feColorMatrix values="0 0 0 0 .16  0 0 0 0 .1  0 0 0 0 .04  2.4 0 0 0 -1.35"/></filter>
    <filter id="hGritL" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="2" seed="9" stitchTiles="stitch"/>
      <feColorMatrix values="0 0 0 0 1  0 0 0 0 .95  0 0 0 0 .85  0 2 0 0 -1.4"/></filter>
    <pattern id="hGrit" width="240" height="240" patternUnits="userSpaceOnUse"><rect width="240" height="240" filter="url(#hGritD)"/><rect width="240" height="240" filter="url(#hGritL)"/></pattern>
  </defs>`;

  /* lines: [{id, title, color, status, progress, ants, chambers: [{id, state, tip}], branches: [line + forkIdx]}]
     opts: {reduced, minHeight, level, surfaceAnts, shaftAnts} */
  function colony(lines, width, opts = {}) {
    const W = Math.max(640, Math.round(width));
    const cx = Math.round(W / 2);
    const level = opts.level || 1;
    const bw = Math.round(clamp(104 + level * 14, 116, Math.min(300, W * 0.27)));     // mound half-width
    const mh = Math.round(clamp(56 + level * 7, 62, 140));                             // mound height
    const G = mh + 74;                                                                  // ground line
    const top = G - mh;
    const rand = rng(97);

    const rows = lines.map(L => ({ L, br: (L.branches || []).slice(0, 3) }));
    let y = G + 96;
    rows.forEach(r => { r.y = y; y += 112 + r.br.length * 58; });
    const deepest = rows.length ? rows[rows.length - 1].y : G + 96;
    const H = Math.round(Math.max(opts.minHeight || 0, rows.length ? y - 14 : G + 170));

    const out = [`<svg class="hill" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-g="${G}" data-top="${top}" data-cx="${cx}" data-bw="${bw}" data-mh="${mh}" role="img" aria-label="Your colony: ${rows.length} tunnel${rows.length === 1 ? '' : 's'}">`, DEFS];

    // ---- sky: soft light, the sun (or the moon and stars), hills far off. They start where they'd be on a clear
    // afternoon; live.js then moves the sun and the moon with the clock and colours the sky for the hour and the weather
    out.push(`<rect width="${W}" height="${G + 2}" fill="url(#hSky)"/>`);
    const sunX = W - 96, sunY = 54;
    let stars = '';
    for (let i = 0; i < 46; i++) stars += dot(rand() * W, 6 + rand() * (G - 60), 0.4 + rand() * 0.8);
    out.push(`<path class="stars" d="${stars}"/>`,
      `<g class="moon-g" transform="translate(${sunX} ${sunY})"><circle r="46" fill="url(#hMoon)"/><circle class="moon-d" r="11"/><path class="moon" d="${moonPath(11, 0.42)}"/></g>`,
      `<g class="sun-g" transform="translate(${sunX} ${sunY})"><circle r="80" fill="url(#hSun)"/><circle class="sun" r="16"/></g>`);
    const far = wave(G - 36, W, 10, 150, 1.3, 30), near = wave(G - 17, W, 6, 95, 4.1, 30);
    out.push(`<path class="hills-far" d="${smooth(far)} L${W + 40} ${G + 2} L-40 ${G + 2}Z"/>`,
      `<path class="hills-near" d="${smooth(near)} L${W + 40} ${G + 2} L-40 ${G + 2}Z"/>`);

    // ---- underground: soil darkening with depth, bands, grit, dark topsoil under the grass
    out.push(`<rect y="${G}" width="${W}" height="${H - G}" fill="url(#hSoil)"/>`);
    for (let k = 0; k < 5; k++) {
      const y0 = G + 30 + ((H - G - 30) * k) / 5, h = 18 + rand() * 28;
      const a = wave(y0, W, 5 + rand() * 4, 110 + rand() * 60, rand() * 6, 48);
      const b = wave(y0 + h, W, 4 + rand() * 4, 90 + rand() * 60, rand() * 6, 48).reverse();
      out.push(`<path class="${k % 2 ? 'band-d' : 'band-l'}" d="${smooth(a)} L${r1(b[0][0])} ${r1(b[0][1])}${smooth(b).replace(/^M[^C]*/, ' ')}Z"/>`);
    }
    out.push(`<rect class="grit" y="${G}" width="${W}" height="${H - G}" fill="url(#hGrit)"/>`,
      `<rect y="${G - 1}" width="${W}" height="34" fill="url(#hHumus)"/>`);

    // stones: small ones anywhere, big ones clear of the shaft, tunnels and names
    const bands = [];
    rows.forEach(r => { bands.push(r.y); r.br.forEach((b, k) => bands.push(r.y + 56 + k * 58)); });
    const clearAt = (x, y0, pad) => Math.abs(x - cx) > 30 + pad && bands.every(b => Math.abs(y0 - b) > 24 + pad)
      && rows.every(r => Math.abs(y0 - (r.y - 72)) > 16 + pad || Math.abs(x - cx) > 360);
    let peb = '', pebL = '';
    const area = W * (H - G);
    for (let i = 0, n = Math.round(area / 2600); i < n; i++) {
      const px = rand() * W, py = G + 10 + rand() * (H - G - 14), pr = 0.8 + rand() * 2;
      if (rand() < 0.6) peb += dot(px, py, pr); else pebL += dot(px, py, pr);
    }
    out.push(`<path class="peb" d="${peb}"/><path class="peb-l" d="${pebL}"/>`);
    let stones = '';
    for (let i = 0, n = Math.round(area / 7000), tries = 0; i < n && tries < n * 5; tries++) {
      const big = rand() < 0.14, rx = big ? 9 + rand() * 13 : 2.5 + rand() * 4.5, ry = rx * (0.55 + rand() * 0.25);
      const sx = rand() * W, sy = G + 14 + rx + rand() * (H - G - 24 - rx * 2);
      if (big && !clearAt(sx, sy, rx)) continue;
      stones += `<path class="stone" d="${stone(sx, sy, rx, ry, rand)}" fill="url(#hRock)"/>`;
      i++;
    }
    out.push(stones);

    // roots, tapering and branching, from the grass down
    const roots = [];
    function root(x0, y0, ang, len, w, depth) {
      const pts = [[x0, y0]];
      let px = x0, py = y0, a = ang;
      for (let i = 0; i < 4; i++) { a += (rand() - 0.5) * 0.55; px += (Math.cos(a) * len) / 4; py += (Math.sin(a) * len) / 4; pts.push([px, py]); }
      roots.push(`<path class="root" style="stroke-width:${r1(w)}" d="${smooth(pts)}"/>`);
      if (depth > 0) {
        const j = 1 + Math.floor(rand() * 2);
        root(pts[j][0], pts[j][1], a + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.6), len * 0.55, w * 0.6, depth - 1);
        if (rand() < 0.6) root(pts[j + 1][0], pts[j + 1][1], a + (rand() < 0.5 ? -1 : 1) * (0.4 + rand() * 0.5), len * 0.45, w * 0.5, depth - 1);
      }
    }
    for (let i = 0; i < 8; i++) {
      let rx = 24 + rand() * (W - 48);
      if (Math.abs(rx - cx) < bw + 18) rx = rx < cx ? cx - bw - 30 - rand() * 80 : cx + bw + 30 + rand() * 80;
      root(rx, G + 1, Math.PI / 2 + (rand() - 0.5) * 0.7, 46 + rand() * 50, 2 + rand() * 1.2, 2);
    }
    out.push(roots.join(''));

    // ---- grass, a few small flowers
    const blades = ['', '', ''];
    const tuft = (x0, n, tallChance) => {
      for (let k = 0; k < n; k++) {
        const tall = rand() < tallChance, bx = x0 + (rand() - 0.5) * 4, h = (tall ? 13 : 5) + rand() * (tall ? 10 : 9), lean = (rand() - 0.5) * 10;
        blades[Math.floor(rand() * 3)] += `M${r1(bx)} ${G + 1}Q${r1(bx + lean * 0.2)} ${r1(G - h * 0.55)} ${r1(bx + lean)} ${r1(G - h)}`;
      }
    };
    for (let x = 2; x < W; x += 4 + rand() * 6) if (Math.abs(x - cx) > bw * 0.9) tuft(x, 2 + Math.floor(rand() * 4), 0.08);
    out.push(`<path class="ground" d="${smooth(wave(G, W, 1.1, 60, 0.4, 30))}"/>`);
    out.push(blades.map((d, k) => `<path class="grass g${k}" d="${d}"/>`).join(''));
    blades.fill('');
    let petals = '', hearts = '';
    for (let i = 0; i < 4; i++) {
      const fx = 30 + rand() * (W - 60);
      if (Math.abs(fx - cx) < bw + 40) continue;
      const fy = G - 12 - rand() * 6;
      out.push(`<path class="grass g1" d="M${r1(fx)} ${G + 1}Q${r1(fx - 2)} ${r1((G + fy) / 2)} ${r1(fx)} ${r1(fy)}"/>`);
      for (let p = 0; p < 5; p++) { const a = (p / 5) * Math.PI * 2 + rand(); petals += dot(fx + Math.cos(a) * 2.6, fy + Math.sin(a) * 2.6, 1.7); }
      hearts += dot(fx, fy, 1.3);
    }
    out.push(`<path class="petal" d="${petals}"/><path class="heart" d="${hearts}"/>`);

    // ---- the mound: lumpy loose soil lit from the left, pine needles, crumbs, entrances
    const prof = u => Math.pow(Math.max(0, 1 - u * u), 0.85);
    const sil = [];
    for (let k = 0; k <= 40; k++) {
      const u = -1 + (2 * k) / 40;
      const dip = 5 * Math.exp(-Math.pow((u * bw) / 13, 2));
      sil.push([cx + u * bw + (rand() - 0.5) * 2, G - mh * prof(u) + dip + (rand() - 0.5) * 2.4 + (k === 0 || k === 40 ? 2 : 0)]);
    }
    const md = `${smooth(sil)} L${cx + bw} ${G + 3} L${cx - bw} ${G + 3}Z`;
    out.push(`<path class="mound" d="${md}" fill="url(#hMound)"/><path d="${md}" fill="url(#hShade)"/>`);
    const needles = ['', '', ''], crumbs = ['', '', ''];
    for (let i = 0, n = Math.round((bw * mh) / 15); i < n; i++) {
      const u = (rand() * 2 - 1) * 0.97, hmax = mh * prof(u) - 4;
      if (hmax < 2) continue;
      const px = cx + u * bw, py = G - 1 - rand() * hmax, a = rand() * Math.PI, l = 3 + rand() * 6;
      needles[Math.floor(rand() * 3)] += `M${r1(px - (Math.cos(a) * l) / 2)} ${r1(py - (Math.sin(a) * l) / 2)}l${r1(Math.cos(a) * l)} ${r1(Math.sin(a) * l)}`;
    }
    for (let i = 0, n = Math.round((bw * mh) / 22); i < n; i++) {
      const u = (rand() * 2 - 1) * 0.98, hmax = mh * prof(u) - 2;
      if (hmax < 1) continue;
      crumbs[Math.floor(rand() * 3)] += dot(cx + u * bw, G - 1 - rand() * hmax, 0.7 + rand() * 1.5);
    }
    // crumbs along the edge break the outline, and spill onto the grass
    sil.forEach(([sx, sy], k) => { if (k % 2 === 0) crumbs[1] += dot(sx + (rand() - 0.5) * 3, sy + 1 + rand() * 2, 1 + rand() * 1.4); });
    for (let i = 0; i < 34; i++) {
      const s = rand() < 0.5 ? -1 : 1;
      crumbs[Math.floor(rand() * 3)] += dot(cx + s * (bw * 0.9 + rand() * 34), G - rand() * 2.5, 0.8 + rand() * 1.4);
    }
    out.push(needles.map((d, k) => `<path class="needle n${k}" d="${d}"/>`).join(''), crumbs.map((d, k) => `<path class="crumb c${k}" d="${d}"/>`).join(''));
    const hole = (hx, hy, rx, ry) => `<ellipse class="hole" cx="${r1(hx)}" cy="${r1(hy)}" rx="${r1(rx)}" ry="${r1(ry)}"/>`
      + `<path class="rim" d="M${r1(hx - rx - 2)} ${r1(hy + 0.5)}Q${r1(hx)} ${r1(hy - ry * 2.2)} ${r1(hx + rx + 2)} ${r1(hy + 0.5)}"/>`;
    out.push(hole(cx, top + 4, 12, 4.6));
    [[-0.46, 0.42], [0.4, 0.3]].forEach(([u, k]) => { if (mh > 70) out.push(hole(cx + u * bw, G - mh * prof(u) * k, 5, 2.8)); });
    // grass in front of the mound's foot
    for (let x = cx - bw * 1.05; x < cx + bw * 1.05; x += 6 + rand() * 7) if (Math.abs(x - cx) > bw * 0.74) tuft(x, 1 + Math.floor(rand() * 3), 0);
    out.push(blades.map((d, k) => `<path class="grass g${k}" d="${d}"/>`).join(''));

    // ---- the nest. Dug shapes go in one layer with rough, hand-dug edges; what moves or is clicked stays crisp on top.
    const shaft = [[cx, top + 4], [cx - 5, top + 4 + mh * 0.4], [cx + 3, G - 8]];
    for (let sy = G + 30; sy < deepest - 40; sy += 64) shaft.push([cx + Math.sin(sy / 50) * 5, sy]);
    shaft.push([cx, rows.length ? deepest - 18 : G + 64]);
    const shaftD = smooth(shaft);
    const wallL = [walls(shaftD, false, 'shaft')], hollowL = [], roomL = [], crisp = [];
    const ants = [], tags = [], fx = [];

    rows.forEach((row, i) => {
      const L = row.L;
      const side = i % 2 === 0 ? -1 : 1;
      const faded = L.status === 'paused' || L.status === 'done' || L.status === 'merged' ? ' faded' : '';
      const ms = L.chambers.length ? L.chambers : [{ id: 0, state: 'todo', tip: 'No steps yet: open the goal to plan them' }];
      const n = ms.length;
      const room0 = 118;
      const avail = W / 2 - 54 - room0;
      const sp = clamp(avail / Math.max(1, n - 0.4), 24, 96);
      const rx = clamp(sp * 0.4, 9, 30), ry = clamp(rx * 0.75, 8, 22);
      const pos = ms.map((m, j) => [cx + side * (room0 + j * sp), row.y + Math.sin(j * 1.7 + i) * 6]);
      const start = [[cx + side * 3, row.y - 34], [cx + side * 34, row.y - 12], [cx + side * 72, row.y - 2]];
      let dug = -1;
      ms.forEach((m, j) => { if (m.state === 'done' || m.state === 'current') dug = j; });
      const dugPts = [...start, ...pos.slice(0, dug + 1)];
      const restPts = dug >= 0 ? pos.slice(dug) : [start[start.length - 1], ...pos];
      const dugD = smooth(dugPts);
      const fade = d => (faded ? `<g class="faded">${d}</g>` : d);
      wallL.push(fade(walls(dugD, false, `tun${L.id}`)));
      hollowL.push(fade(inside(dugD, false, false)));
      const parts = [`<g class="tunnel${faded}" style="--c:${L.color}">`];
      if (restPts.length > 1) parts.push(`<path class="t-plan" d="${smooth(restPts)}"/>`);
      ms.forEach((m, j) => {
        const [x, y0] = pos[j];
        if (m.state !== 'todo') { wallL.push(fade(roomWall(x, y0, rx, ry))); roomL.push(fade(roomHollow(x, y0, rx, ry))); }
        const attrs = m.id ? `data-act="open-ms" data-goal="${L.id}" data-id="${m.id}" data-tip="${e(m.tip)}"` : `data-act="open-goal" data-id="${L.id}" data-tip="${e(m.tip)}"`;
        parts.push(room(x, y0, rx, ry, m.state, L.color, attrs, rand, fx, faded));
      });

      // side projects: small tunnels off the room where they started
      row.br.forEach((b, k) => {
        const f = b.forkIdx >= 0 && pos[b.forkIdx] ? pos[b.forkIdx] : start[start.length - 1];
        const by = row.y + 56 + k * 58;
        const bms = b.chambers.length ? b.chambers : [{ id: 0, state: 'todo', tip: 'no steps yet' }];
        // the label sits past the last room: leave it room so it never runs off the edge
        const fin = b.status === 'merged' || b.status === 'done';
        const LF = `600 13px ${SANS}`;
        let label = cut(b.title, 28) + (fin ? ' ✓' : '');
        const room1 = 44, free = W / 2 - Math.abs(f[0] - cx) - room1 - 30;
        const sp2 = clamp((free - textW(label, LF)) / Math.max(1, bms.length), 14, 34);
        for (let n2 = 27; n2 > 6 && textW(label, LF) > free - sp2 * bms.length; n2--) label = cut(b.title, n2) + (fin ? ' ✓' : '');
        const bpos = bms.map((m, j) => [f[0] + side * (room1 + j * sp2), by + Math.sin(j * 2.1) * 3]);
        const bstart = [[f[0], f[1] + ry], [f[0] + side * 8, by - 16], [f[0] + side * 26, by - 2]];
        let bd = -1;
        bms.forEach((m, j) => { if (m.state === 'done' || m.state === 'current') bd = j; });
        const bdug = [...bstart, ...bpos.slice(0, bd + 1)];
        const brest = bd >= 0 ? bpos.slice(bd) : [bstart[bstart.length - 1], ...bpos];
        const bfaded = fin || b.status === 'paused' || faded ? ' faded' : '';
        const bf = d => (bfaded ? `<g class="faded">${d}</g>` : d);
        const bD = smooth(bdug);
        wallL.push(bf(walls(bD, true, `tun${b.id}`)));
        hollowL.push(bf(inside(bD, true, false)));
        parts.push(`<g class="side${bfaded}" style="--c:${b.color}">`);
        if (brest.length > 1) parts.push(`<path class="t-plan sm" d="${smooth(brest)}"/>`);
        bms.forEach((m, j) => {
          const st = m.state === 'current' ? 'dug' : m.state;
          if (st !== 'todo') { wallL.push(bf(roomWall(bpos[j][0], bpos[j][1], 10, 7.5))); roomL.push(bf(roomHollow(bpos[j][0], bpos[j][1], 10, 7.5))); }
          parts.push(room(bpos[j][0], bpos[j][1], 10, 7.5, st, b.color, `data-act="open-goal" data-id="${b.id}" data-tip="${e(`${b.title}: ${m.tip}`)}"`, rand));
        });
        const lx = bpos[bpos.length - 1][0] + side * 20;
        parts.push(`<a role="link" tabindex="0" data-href="#/g/${b.id}" class="side-l"><text x="${r1(lx)}" y="${r1(by + 5)}" text-anchor="${side > 0 ? 'start' : 'end'}">${e(label)}</text></a></g>`);
        if (b.ants && !bfaded) ants.push(walkers(`tun${b.id}`, bdug, Math.min(2, b.ants), b.id * 7, opts.reduced));
      });
      parts.push('</g>');
      crisp.push(parts.join(''));
      if (L.ants && !faded) ants.push(walkers(`tun${L.id}`, dugPts, Math.min(3, L.ants), L.id * 13, opts.reduced));

      // the goal's name, written in the soil above its tunnel, with its colour
      const name = cut(L.title, 30);
      const sub = L.status === 'done' || L.status === 'merged' ? 'finished' : L.status === 'paused' ? 'paused' : `${Math.round((L.progress || 0) * 100)}%`;
      const ty = row.y - 64;
      // the colour dot leads the name on both sides: on the left, measure the words to find where they start
      const words = textW(name, `600 15px ${SANS}`) + 8 + textW(sub, `500 13px ${SANS}`);
      const tx = side > 0 ? cx + 58 : cx - 46 - words;
      tags.push(`<a role="link" tabindex="0" data-href="#/g/${L.id}" class="tag-l${faded}" style="--c:${L.color}">`
        + `<circle class="tag-c" cx="${r1(tx - 12)}" cy="${ty - 5}" r="5"/>`
        + `<text class="tag-t" x="${r1(tx)}" y="${ty}">${e(name)}<tspan class="tag-s" dx="8">${e(sub)}</tspan></text></a>`);
    });

    if (!rows.length) crisp.push(`<ellipse class="r-plan" cx="${cx}" cy="${G + 104}" rx="34" ry="22"/>`);

    out.push(`<g class="nest" filter="url(#hRough)">${wallL.join('')}${hollowL.join('')}${roomL.join('')}${inside(shaftD, false, true)}</g>`);
    out.push(`<rect y="${G}" width="${W}" height="${H - G}" fill="url(#hVig)" pointer-events="none"/>`);
    out.push(crisp.join(''));

    // ants: in the tunnels you worked in this week, down the shaft, and on the mound
    if (opts.shaftAnts) ants.push(walkers('shaft', shaft, opts.shaftAnts, 5, opts.reduced));
    if (opts.surfaceAnts) {
      const walk = sil.slice(2, 19).map(([sx, sy]) => [sx, sy - 2]);
      out.push(`<path id="walk" d="${smooth(walk)}" fill="none"/>`);
      ants.push(walkers('walk', walk, opts.surfaceAnts, 3, opts.reduced));
    }
    out.push(tags.join(''), '</svg>');
    // what moves sits in a second, see-through layer on top, so the textured picture under it isn't redrawn every frame
    out.push(`<svg class="hill-fx" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${fx.join('')}${ants.join('')}</svg>`);
    return out.join('\n');
  }

  return { colony, ant: ANT, moonPath };
})();
