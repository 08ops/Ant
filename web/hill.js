'use strict';
/* Ant: the colony, drawn as a real anthill. Above ground, a mound of soil that grows as you level up. Below, a cut-away
   of the nest: one tunnel per goal and one room per step. Finished steps are dug-out rooms full of stores, the room
   you're on glows, and rooms still to dig are dotted outlines. Ants walk the tunnels you worked in this week.
   Pure string building: colony() returns an SVG string. */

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
  const plen = p => p.reduce((L, q, i) => (i ? L + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

  let ctx2d;
  function textW(s, font) {
    try {
      ctx2d = ctx2d || document.createElement('canvas').getContext('2d');
      ctx2d.font = font;
      return ctx2d.measureText(s).width;
    } catch { return s.length * 7.5; }
  }
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

  // an ant, facing +x: abdomen, thorax, head, six legs, two feelers
  const ANT = '<ellipse class="ant-b" cx="-5.4" rx="4.2" ry="3"/><ellipse class="ant-b" cx="-.6" rx="2.4" ry="1.8"/><ellipse class="ant-b" cx="3.6" rx="2.5" ry="2.2"/>'
    + '<path class="ant-l" d="M-1.4 0l-3-4.8M-1.4 0l-3 4.8M-.4 0l.3-5.2M-.4 0l.3 5.2M.6 0l3.4-4.4M.6 0l3.4 4.4M5.6-1.2l3-3M5.6 1.2l3 3"/>';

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

  // a room: dug out (done, current, dug) or still to dig (todo)
  function room(x, y, rx, ry, state, color, attrs) {
    if (state === 'todo') return `<g class="room todo" ${attrs}><ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(ry)}" class="r-plan"/></g>`;
    let s = `<g class="room ${state}" ${attrs} style="--c:${color}">`
      + `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 3.5)}" ry="${r1(ry + 3.5)}" class="r-wall"/>`
      + `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx)}" ry="${r1(ry)}" class="r-hollow"/>`;
    if (state === 'done') {
      // stores: a heap in the goal's colour with a few eggs on top
      s += `<path class="r-store" d="M${r1(x - rx * 0.8)} ${r1(y + ry * 0.62)} Q${r1(x)} ${r1(y - ry * 0.5)} ${r1(x + rx * 0.8)} ${r1(y + ry * 0.62)} Z"/>`;
      if (rx > 14) s += [-0.32, 0.05, 0.36].map((k, i) => `<ellipse class="r-egg" cx="${r1(x + rx * k)}" cy="${r1(y + ry * (i === 1 ? -0.02 : 0.2))}" rx="${r1(rx * 0.13)}" ry="${r1(rx * 0.09)}"/>`).join('');
    } else if (state === 'current') {
      s += `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="${r1(rx + 8)}" ry="${r1(ry + 8)}" class="r-glow"/>`
        + `<g class="ant digger" transform="translate(${r1(x - rx * 0.15)} ${r1(y + ry * 0.25)}) rotate(-12) scale(${r1(clamp(rx / 22, 0.7, 1.15))})"><g class="dig">${ANT}</g></g>`;
    }
    return s + '</g>';
  }

  /* lines: [{id, title, color, status, progress, ants, chambers: [{id, state, tip}], branches: [line + forkIdx]}]
     opts: {reduced, minHeight, level, sign: {title, sub}, surfaceAnts, shaftAnts, focus (goal id of "next up")} */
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

    const out = [];
    out.push(`<svg class="hill" xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your colony: ${rows.length} tunnel${rows.length === 1 ? '' : 's'}">
      <defs>
        <linearGradient id="soilG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="soil-a"/><stop offset="1" class="soil-b"/></linearGradient>
        <linearGradient id="moundG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="mound-a"/><stop offset="1" class="mound-b"/></linearGradient>
      </defs>`);

    // sky: a paper sun and two cut-out clouds
    const sunX = W - 84, sunY = 48;
    out.push(`<g class="sun"><circle cx="${sunX}" cy="${sunY}" r="21"/>${[...Array(10)].map((_, i) => {
      const a = (i / 10) * Math.PI * 2;
      return `<path d="M${r1(sunX + Math.cos(a) * 28)} ${r1(sunY + Math.sin(a) * 28)}L${r1(sunX + Math.cos(a) * 36)} ${r1(sunY + Math.sin(a) * 36)}"/>`;
    }).join('')}</g>`);
    const cloud = (x, y, s) => `<path class="cloud" d="M${x} ${y}h${r1(66 * s)}a${r1(12 * s)} ${r1(12 * s)} 0 0 0-${r1(10 * s)}-${r1(17 * s)}a${r1(16 * s)} ${r1(16 * s)} 0 0 0-${r1(28 * s)}-${r1(9 * s)}a${r1(13 * s)} ${r1(13 * s)} 0 0 0-${r1(22 * s)} ${r1(6 * s)}a${r1(10 * s)} ${r1(10 * s)} 0 0 0-${r1(6 * s)} ${r1(20 * s)}z"/>`;
    out.push(cloud(Math.round(W * 0.12), 62, 1), cloud(Math.round(W * 0.64), 40, 0.8));

    // underground: soil, layers, pebbles, roots
    out.push(`<rect x="0" y="${G}" width="${W}" height="${H - G}" fill="url(#soilG)"/>`);
    for (let k = 1; k <= 4; k++) {
      const sy = G + ((H - G) * k) / 5;
      const pts = [];
      for (let x = -20; x <= W + 40; x += 60) pts.push([x, sy + Math.sin(x / 90 + k * 2) * 7]);
      out.push(`<path class="strata" d="${smooth(pts)}"/>`);
    }
    let dark = '', light = '';
    const nPeb = Math.round((W * (H - G)) / 2400);
    for (let i = 0; i < nPeb; i++) {
      const px = rand() * W, py = G + 8 + rand() * (H - G - 12), rr = 1 + rand() * 3.2;
      const d = `M${r1(px - rr)} ${r1(py)}a${r1(rr)} ${r1(rr * 0.75)} 0 1 0 ${r1(rr * 2)} 0a${r1(rr)} ${r1(rr * 0.75)} 0 1 0 -${r1(rr * 2)} 0`;
      if (rand() < 0.6) dark += d; else light += d;
    }
    out.push(`<path class="peb" d="${dark}"/><path class="peb-l" d="${light}"/>`);
    for (let i = 0; i < 9; i++) {
      let rx = 30 + rand() * (W - 60);
      if (Math.abs(rx - cx) < bw + 20) rx = rx < cx ? cx - bw - 30 - rand() * 60 : cx + bw + 30 + rand() * 60;
      const pts = [[rx, G]];
      let ry = G;
      for (let k = 0; k < 4; k++) { ry += 10 + rand() * 14; pts.push([rx + (rand() - 0.5) * 16, ry]); }
      out.push(`<path class="root" d="${smooth(pts)}"/>`);
    }

    // the mound: a dome of loose soil with a crater on top
    const mound = `M${cx - bw} ${G} C${r1(cx - bw * 0.58)} ${r1(G - mh * 0.12)} ${r1(cx - bw * 0.36)} ${top} ${cx - 17} ${top + 2}`
      + ` Q${cx} ${top - 5} ${cx + 17} ${top + 2} C${r1(cx + bw * 0.36)} ${top} ${r1(cx + bw * 0.58)} ${r1(G - mh * 0.12)} ${cx + bw} ${G} Z`;
    out.push(`<path class="mound" d="${mound}" fill="url(#moundG)"/>`);
    let g1 = '', g2 = '';
    const nGrain = Math.round((bw * mh) / 34);
    for (let i = 0; i < nGrain; i++) {
      const gx = cx + (rand() * 2 - 1) * bw * 0.95;
      const u = (gx - cx) / bw;
      const h = mh * Math.pow(Math.max(0, 1 - u * u), 0.9) * 0.92;
      const gy = G - 2 - rand() * Math.max(0, h - 5);
      const gr = 0.8 + rand() * 1.7;
      const d = `M${r1(gx - gr)} ${r1(gy)}a${r1(gr)} ${r1(gr)} 0 1 0 ${r1(gr * 2)} 0a${r1(gr)} ${r1(gr)} 0 1 0 -${r1(gr * 2)} 0`;
      if (rand() < 0.55) g1 += d; else g2 += d;
    }
    out.push(`<path class="grain" d="${g1}"/><path class="grain-l" d="${g2}"/>`);
    out.push(`<ellipse class="crater" cx="${cx}" cy="${top + 3}" rx="15" ry="5.5"/>`);

    // ground line and grass, around the mound
    out.push(`<path class="ground" d="M0 ${G}H${W}"/>`);
    let grass = '';
    for (let x = 8; x < W; x += 11 + rand() * 9) {
      if (Math.abs(x - cx) < bw + 4) continue;
      const h = 7 + rand() * 7;
      grass += `M${r1(x)} ${G}q-2 -${r1(h * 0.6)} -${r1(3 + rand() * 2)} -${r1(h)}M${r1(x)} ${G}q1 -${r1(h * 0.7)} ${r1(rand() * 2)} -${r1(h + 3)}M${r1(x)} ${G}q2 -${r1(h * 0.5)} ${r1(4 + rand() * 2)} -${r1(h * 0.8)}`;
    }
    out.push(`<path class="grass" d="${grass}"/>`);

    // a wooden sign: the colony's level
    if (opts.sign && cx - bw - 150 > 20) {
      const sx = cx - bw - 128, sy = G - 58;
      out.push(`<g class="sign" transform="rotate(-3 ${sx + 50} ${sy + 20})"><rect class="sign-post" x="${sx + 46}" y="${sy + 28}" width="7" height="32"/>`
        + `<rect class="sign-board" x="${sx}" y="${sy}" width="100" height="40" rx="4"/>`
        + `<text class="sign-t" x="${sx + 50}" y="${sy + 18}" text-anchor="middle">${e(opts.sign.title)}</text>`
        + `<text class="sign-s" x="${sx + 50}" y="${sy + 32}" text-anchor="middle">${e(opts.sign.sub)}</text></g>`);
    }

    // the main shaft, from the crater down past the deepest tunnel
    const shaft = [[cx, top + 4], [cx + 2, G - 14]];
    for (let sy = G + 30; sy < deepest - 40; sy += 64) shaft.push([cx + Math.sin(sy / 50) * 5, sy]);
    shaft.push([cx, rows.length ? deepest - 18 : G + 64]);
    const shaftD = smooth(shaft);
    out.push(`<path id="shaft" class="t-wall" d="${shaftD}"/><path class="t-hollow" d="${shaftD}"/>`);

    const ants = [];
    const tags = [];
    let focusMark = '';

    rows.forEach((row, i) => {
      const L = row.L;
      const side = i % 2 === 0 ? -1 : 1;
      const faded = L.status === 'paused' || L.status === 'done' || L.status === 'merged' ? ' faded' : '';
      const ms = L.chambers.length ? L.chambers : [{ id: 0, state: 'todo', tip: 'No steps yet: open the goal to plan them' }];
      const n = ms.length;
      const room0 = 118;
      const avail = W / 2 - 54 - room0;
      const sp = clamp(avail / Math.max(1, n - 0.4), 24, 96);
      const rx = clamp(sp * 0.34, 9, 29), ry = rx * 0.66;
      const pos = ms.map((m, j) => [cx + side * (room0 + j * sp), row.y + Math.sin(j * 1.7 + i) * 6]);
      const start = [[cx + side * 3, row.y - 34], [cx + side * 34, row.y - 12], [cx + side * 72, row.y - 2]];
      let dug = -1;
      ms.forEach((m, j) => { if (m.state === 'done' || m.state === 'current') dug = j; });
      const dugPts = [...start, ...pos.slice(0, dug + 1)];
      const restPts = dug >= 0 ? pos.slice(dug) : [start[start.length - 1], ...pos];
      const g = [`<g class="tunnel${faded}" style="--c:${L.color}">`];
      if (restPts.length > 1) g.push(`<path class="t-plan" d="${smooth(restPts)}"/>`);
      g.push(`<path id="tun${L.id}" class="t-wall" d="${smooth(dugPts)}"/><path class="t-hollow" d="${smooth(dugPts)}"/>`);
      ms.forEach((m, j) => {
        const attrs = m.id ? `data-act="open-ms" data-goal="${L.id}" data-id="${m.id}" data-tip="${e(m.tip)}"` : `data-act="open-goal" data-id="${L.id}" data-tip="${e(m.tip)}"`;
        g.push(room(pos[j][0], pos[j][1], rx, ry, m.state, L.color, attrs));
        if (m.state === 'current' && opts.focus === L.id) {
          const fx = pos[j][0], fy = pos[j][1] - ry - 5;
          focusMark = `<g class="focus"><path d="M${r1(fx)} ${r1(fy - 8)}v7M${r1(fx - 4)} ${r1(fy - 4)}l4 4 4 -4"/><text x="${r1(fx)}" y="${r1(fy - 12)}" text-anchor="middle">next up</text></g>`;
        }
      });

      // side projects: small tunnels off the room where they started
      row.br.forEach((b, k) => {
        const f = b.forkIdx >= 0 && pos[b.forkIdx] ? pos[b.forkIdx] : start[start.length - 1];
        const by = row.y + 56 + k * 58;
        const bms = b.chambers.length ? b.chambers : [{ id: 0, state: 'todo', tip: 'no steps yet' }];
        // the label sits past the last room: leave it room so it never runs off the edge
        const fin = b.status === 'merged' || b.status === 'done';
        const LF = '600 13px "Segoe Print", "Bradley Hand", cursive';
        let label = cut(b.title, 28) + (fin ? ' ✓' : '');
        const room1 = 44, free = W / 2 - Math.abs(f[0] - cx) - room1 - 30;
        const sp2 = clamp((free - textW(label, LF)) / Math.max(1, bms.length), 14, 34);
        for (let n = 27; n > 6 && textW(label, LF) > free - sp2 * bms.length; n--) label = cut(b.title, n) + (fin ? ' ✓' : '');
        const bpos = bms.map((m, j) => [f[0] + side * (room1 + j * sp2), by + Math.sin(j * 2.1) * 3]);
        const bstart = [[f[0], f[1] + ry], [f[0] + side * 8, by - 16], [f[0] + side * 26, by - 2]];
        let bd = -1;
        bms.forEach((m, j) => { if (m.state === 'done' || m.state === 'current') bd = j; });
        const bdug = [...bstart, ...bpos.slice(0, bd + 1)];
        const brest = bd >= 0 ? bpos.slice(bd) : [bstart[bstart.length - 1], ...bpos];
        const bfaded = fin || b.status === 'paused' ? ' faded' : '';
        g.push(`<g class="side${bfaded}" style="--c:${b.color}">`);
        if (brest.length > 1) g.push(`<path class="t-plan sm" d="${smooth(brest)}"/>`);
        g.push(`<path id="tun${b.id}" class="t-wall sm" d="${smooth(bdug)}"/><path class="t-hollow sm" d="${smooth(bdug)}"/>`);
        bms.forEach((m, j) => g.push(room(bpos[j][0], bpos[j][1], 10, 7, m.state === 'current' ? 'dug' : m.state, b.color,
          `data-act="open-goal" data-id="${b.id}" data-tip="${e(`${b.title}: ${m.tip}`)}"`)));
        const lx = bpos[bpos.length - 1][0] + side * 20;
        g.push(`<a href="#/g/${b.id}" class="side-l"><text x="${r1(lx)}" y="${r1(by + 5)}" text-anchor="${side > 0 ? 'start' : 'end'}">${e(label)}</text></a></g>`);
        if (b.ants && !bfaded) ants.push(walkers(`tun${b.id}`, bdug, Math.min(2, b.ants), b.id * 7, opts.reduced));
      });
      g.push('</g>');
      out.push(g.join(''));
      if (L.ants && !faded) ants.push(walkers(`tun${L.id}`, dugPts, Math.min(3, L.ants), L.id * 13, opts.reduced));

      // the goal's name tag, pinned in the soil above its tunnel
      const name = cut(L.title, 30);
      const sub = L.status === 'done' || L.status === 'merged' ? 'finished' : L.status === 'paused' ? 'paused' : `${Math.round((L.progress || 0) * 100)}%`;
      const w = Math.round(textW(name, '600 14px "Segoe UI", system-ui, sans-serif') + textW(sub, '600 12.5px "Segoe UI", system-ui, sans-serif') + 36);
      const tx = side > 0 ? cx + 52 : cx - 52 - w, ty = row.y - 85;
      tags.push(`<a href="#/g/${L.id}" class="tag-l${faded}" style="--c:${L.color}" transform="rotate(${side > 0 ? 1.2 : -1.2} ${tx + w / 2} ${ty + 14})">`
        + `<rect class="tag-bg" x="${tx}" y="${ty}" width="${w}" height="28" rx="4"/><rect class="tag-c" x="${tx}" y="${ty}" width="6" height="28" rx="2"/>`
        + `<text x="${tx + 16}" y="${ty + 19}"><tspan class="tag-t">${e(name)}</tspan><tspan class="tag-s" dx="8">${e(sub)}</tspan></text></a>`);
    });

    if (!rows.length) {
      out.push(`<ellipse class="r-plan" cx="${cx}" cy="${G + 104}" rx="34" ry="22"/>`
        + `<text class="hint-t" x="${cx}" y="${G + 150}" text-anchor="middle">your first goal digs the first room</text>`);
    }

    // ants: in the tunnels you worked in this week, down the shaft, and on the mound
    if (opts.shaftAnts) ants.push(walkers('shaft', shaft, opts.shaftAnts, 5, opts.reduced));
    if (opts.surfaceAnts) {
      const walk = `M${cx - bw + 8} ${G - 2} C${r1(cx - bw * 0.58)} ${r1(G - mh * 0.12 - 3)} ${r1(cx - bw * 0.36)} ${top - 3} ${cx - 16} ${top - 1}`;
      out.push(`<path id="walk" d="${walk}" fill="none"/>`);
      ants.push(walkers('walk', [[cx - bw + 8, G - 2], [cx - bw * 0.5, G - mh * 0.6], [cx - 16, top - 1]], opts.surfaceAnts, 3, opts.reduced));
    }
    out.push(ants.join(''), tags.join(''), focusMark, '</svg>');
    return out.join('\n');
  }

  return { colony };
})();
