/* Ant: the guide. One thing at a time: a spotlight on it, an ant trail pointing at it, and a short note.
   Runs by itself the first time Ant opens; Guide in the sidebar replays it. Uses app.js globals at call time. */
'use strict';

const Tour = (() => {
  let on = false, steps = [], i = 0, dir = 1, raf = 0, key = '', shownAt = 0, scrolled = false, root = null;

  // first visible match from a selector or a list of them (in order of preference)
  const find = sel => {
    for (const s of [].concat(sel || [])) {
      const el = document.querySelector(s);
      if (el && el.getClientRects().length) return el;
    }
    return null;
  };
  const here = h => { const c = location.hash || '#/hill'; return c === h || (h === '#/hill' && (c === '#/' || c === '#')); };

  // the steps, fitted to what is on screen: no goals means no goal pages to show
  function plan() {
    const open = kidsOf(0).filter(isOpen);
    const g = open.find(x => chambersOf(x.id).length) || open[0];
    const ai = S.st.ai.configured;
    const at = g ? `#/g/${g.id}` : '';
    return [
      { center: true, title: 'Welcome to Ant', text: 'A quick look at where everything is. Follow the ant trail: it points at what to click.', next: 'Show me' },
      g && { route: '#/hill', at: '.home-next', title: 'Next up', text: 'The one task to do now. Press <b>Done</b> when you finish it.' },
      g && { route: '#/hill', at: '.quick-add', title: 'Add a task', text: 'Type a task, pick its goal and press <b>Add</b>. It goes on today\'s list.' },
      { route: '#/hill', hole: '.hill-wrap', at: ['.hill-wrap .room.current', '.hill-wrap'], title: 'Your colony',
        text: g ? 'Each goal is a tunnel and each step a room. The glowing room is where you are; click a room to open it.'
          : 'Every goal you start digs a tunnel here, with a room for each step.' },
      { route: '#/hill', at: ['.head [data-act=new-goal]', '.empty [data-act=new-goal]'], title: 'Start a goal',
        text: 'Press <b>New goal</b>, then describe what you want or paste a roadmap from Claude. Ant splits it into steps and small tasks.' },
      !g && { route: '#/hill', at: '.empty [data-act=load-sample]', title: 'Or look around first', text: '<b>Try a sample</b> loads example goals.' },
      { route: '#/hill', at: '.nav [data-href="#/today"]', goes: '#/today', side: 'right', title: 'Today', text: 'Your list for today. Click <b>Today</b>.' },
      { route: '#/today', at: ['.today-main .next', '.today-main'], title: 'One task at a time',
        text: 'Press <b>Done</b> when you finish, or <b>Tomorrow</b> if it can wait. Anything you don\'t finish carries over by itself.' },
      { route: '#/today', at: '.xp-card', title: 'XP and streak', text: 'Tasks earn XP toward your daily goal. Reach it every day to grow your streak.' },
      { at: '.side-foot [data-act=entry]', side: 'right', title: 'Add to journal',
        text: `Any time, or press <b>J</b>: add photos, screenshots and rough notes. ${ai ? 'Gemini' : 'AI'} turns them into a clean entry.` },
      g && { route: '#/today', at: `.tree [data-href="${at}"]`, goes: at, side: 'right', title: 'Open a goal', text: `Click <b>${esc(g.title)}</b>.` },
      g && { route: at, hole: ['.path', '.plan-empty'], at: ['.stop.now', '.path', '.plan-empty'], side: 'right', title: 'The path',
        text: 'Your steps, like levels. Pick a step to see its tasks, tick them off or add more.' },
      g && { route: at, at: `.tabs [data-href="${at}/journal"]`, goes: `${at}/journal`, title: 'Journal', text: 'Everything you documented, day by day. Click <b>Journal</b>.' },
      g && { route: `${at}/journal`, at: `.tabs [data-href="${at}/story"]`, goes: `${at}/story`, title: 'Story',
        text: 'AI reads the whole journal and writes it up as one document you can download and share. Click <b>Story</b>.' },
      g && { route: `${at}/story`, at: `.tabs [data-href="${at}/resources"]`, goes: `${at}/resources`, title: 'Resources',
        text: 'Books, courses and videos for this goal, with how far you are. Click <b>Resources</b>.' },
      { at: '.foot-links [data-act=settings]', side: 'right', title: 'Settings',
        text: ai ? 'Theme, text size, daily goal and your Gemini key.' : 'Theme, text size and daily goal. Add a free Gemini key here and AI works in one click.' },
      { at: '.foot-links [data-act=tour]', side: 'right', title: 'That\'s it', text: 'Open this guide again any time from <b>Guide</b>.', next: 'Let\'s go', end: '#/hill' },
    ].filter(Boolean);
  }

  function start() {
    if (!S.st || on) return;
    if (S.modal) closeModal();
    steps = plan(); i = 0; dir = 1; on = true;
    root = document.createElement('div');
    root.id = 'tour';
    root.innerHTML = `
      <svg class="tour-dim" aria-hidden="true"><defs><mask id="tour-m"><rect width="100%" height="100%" fill="#fff"/>
        <rect class="tour-cut" rx="14" fill="#000"/></mask></defs><rect class="tour-shade" width="100%" height="100%" mask="url(#tour-m)"/></svg>
      ${'<div class="tour-block"></div>'.repeat(5)}
      <div class="tour-ring" aria-hidden="true"></div>
      <svg class="tour-trail" aria-hidden="true"></svg>
      <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-t"></div>`;
    document.body.appendChild(root);
    // a click outside the spotlight does nothing but nudge the note
    root.querySelectorAll('.tour-block').forEach(b => b.addEventListener('click', () => {
      const c = root.querySelector('.tour-card');
      c.classList.remove('nudge'); void c.offsetWidth; c.classList.add('nudge');
    }));
    show();
    raf = requestAnimationFrame(frame);
  }

  function show() {
    const s = steps[i], last = i === steps.length - 1;
    key = ''; shownAt = performance.now(); scrolled = false;
    if (s.route && !here(s.route)) go(s.route);
    root.classList.toggle('center', !!s.center);
    root.classList.toggle('go', !!s.goes);
    const card = root.querySelector('.tour-card');
    card.innerHTML = `<span class="tour-tape"></span>
      <div class="tour-k">${i + 1} of ${steps.length}${s.goes ? '<b>your turn</b>' : ''}</div>
      <h3 id="tour-t">${s.title}</h3><p>${s.text}</p>
      <div class="tour-a">${last ? '' : '<button type="button" class="link" data-act="tour-skip">Skip</button>'}<span class="spacer"></span>
        ${i ? '<button type="button" class="btn ghost" data-act="tour-back">Back</button>' : ''}
        <button type="button" class="btn primary" data-act="tour-next">${s.next || 'Next'}</button></div>`;
    card.classList.remove('in'); void card.offsetWidth; card.classList.add('in');
    card.querySelector('[data-act=tour-next]').focus({ preventScroll: true });
  }

  function move(d) {
    const s = steps[i];
    if (d > 0 && i === steps.length - 1) { stop(true); return; }
    if (d > 0 && s.goes && !here(s.goes)) go(s.goes);    // Next on a "click it" step clicks it for you
    dir = d;
    i = Math.max(0, Math.min(steps.length - 1, i + d));
    show();
  }

  function stop(finished) {
    if (!on) return;
    on = false;
    cancelAnimationFrame(raf);
    const s = steps[i];
    root.remove(); root = null;
    if (finished && s && s.end) go(s.end);
    if (S.st.look.tour !== 'done') {
      S.st.look.tour = 'done';
      api('POST', '/api/settings/look', { tour: 'done' }).catch(() => {});
    }
  }

  // every frame: follow the target as pages render, scroll and resize
  function frame() {
    if (!on) return;
    raf = requestAnimationFrame(frame);
    const s = steps[i];
    if (s.goes && here(s.goes)) { move(1); return; }    // you clicked it
    if (s.center) { layout(null, null); return; }
    const t = find(s.at), h = find(s.hole) || t;
    if (!t) {
      if (performance.now() - shownAt > 2500) move(i === 0 ? 1 : dir);   // not on this screen: skip it
      return;
    }
    if (!scrolled) {
      scrolled = true;
      const r = h.getBoundingClientRect();
      if (r.top < 60 || r.bottom > innerHeight - 30) h.scrollIntoView({ block: r.height > innerHeight * 0.55 ? 'start' : 'center', behavior: REDUCED ? 'auto' : 'smooth' });
    }
    layout(t, h);
  }

  const rect = (el, pad) => { const r = el.getBoundingClientRect(); return { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 }; };
  const px = (el, x, y, w, h) => { el.style.cssText = `left:${x}px;top:${y}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px`; };

  function layout(t, h) {
    const vw = innerWidth, vh = innerHeight;
    const s = steps[i];
    const card = root.querySelector('.tour-card');
    const hr = h ? rect(h, 8) : null, tr = t ? rect(t, 2) : null;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    const k = [hr, tr].map(r => (r ? [r.x, r.y, r.w, r.h].map(Math.round).join(',') : '-')).join('|') + `|${vw}x${vh}|${cw}x${ch}|${i}`;
    if (k === key) return;
    key = k;

    // the shade with its hole, the blockers around it, the ring
    const cut = root.querySelector('.tour-cut');
    const H = hr || { x: vw / 2, y: vh / 2, w: 0, h: 0 };
    cut.setAttribute('x', H.x); cut.setAttribute('y', H.y); cut.setAttribute('width', H.w); cut.setAttribute('height', H.h);
    const [top, bottom, left, right, over] = root.querySelectorAll('.tour-block');
    px(top, 0, 0, vw, H.y);
    px(bottom, 0, H.y + H.h, vw, vh - H.y - H.h);
    px(left, 0, H.y, H.x, H.h);
    px(right, H.x + H.w, H.y, vw - H.x - H.w, H.h);
    px(over, H.x, H.y, s.goes ? 0 : H.w, s.goes ? 0 : H.h);     // look, don't touch, unless it's your turn
    const ring = root.querySelector('.tour-ring');
    ring.hidden = !hr;
    if (hr) px(ring, hr.x, hr.y, hr.w, hr.h);

    // the note: beside the spotlight if it fits, otherwise inside it, in the corner away from the target
    const c = placeCard(hr, tr, cw, ch, vw, vh, s.side);
    card.style.left = Math.round(c.x) + 'px';
    card.style.top = Math.round(c.y) + 'px';
    drawTrail(tr && { x: c.x, y: c.y, w: cw, h: ch }, tr, vw, vh);
  }

  function placeCard(hr, tr, cw, ch, vw, vh, prefer) {
    const M = 16;
    if (!hr) return { x: (vw - cw) / 2, y: (vh - ch) / 2 - 20 };
    const p = tr ? { x: tr.x + tr.w / 2, y: tr.y + tr.h / 2 } : { x: hr.x + hr.w / 2, y: hr.y + hr.h / 2 };
    const cx = x => Math.min(Math.max(x, M), vw - cw - M), cy = y => Math.min(Math.max(y, M), vh - ch - M);
    const sides = {
      below: G => hr.y + hr.h + G + ch <= vh - M && { x: cx(p.x - cw / 2 + 80), y: hr.y + hr.h + G },
      right: G => hr.x + hr.w + G + cw <= vw - M && { x: hr.x + hr.w + G, y: cy(p.y - ch / 2 + 60) },
      above: G => hr.y - G - ch >= M && { x: cx(p.x - cw / 2 + 80), y: hr.y - G - ch },
      left: G => hr.x - G - cw >= M && { x: hr.x - G - cw, y: cy(p.y - ch / 2 + 60) },
    };
    // room for a proper trail first, then a shorter one
    for (const G of [110, 56, 34]) for (const k of [prefer, 'below', 'right', 'above', 'left']) { const r = k && sides[k](G); if (r) return r; }
    const P = 24, corners = [[hr.x + P, hr.y + P], [hr.x + hr.w - cw - P, hr.y + P], [hr.x + P, hr.y + hr.h - ch - P], [hr.x + hr.w - cw - P, hr.y + hr.h - ch - P]]
      .map(([x, y]) => ({ x: cx(x), y: cy(y) }));
    return corners.reduce((a, b) => (Math.hypot(b.x + cw / 2 - p.x, b.y + ch / 2 - p.y) > Math.hypot(a.x + cw / 2 - p.x, a.y + ch / 2 - p.y) ? b : a));
  }

  // where a line from a box's centre toward p leaves the box, plus a gap
  function edge(r, p, gap) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let dx = p.x - cx, dy = p.y - cy;
    if (!dx && !dy) dy = -1;
    const s = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity), len = Math.hypot(dx, dy);
    return { x: cx + dx * s + (dx / len) * gap, y: cy + dy * s + (dy / len) * gap };
  }
  const inside = (r, p) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

  // the ant trail: a dotted, curving path from the note to the target, an arrowhead, and ants walking along it
  function drawTrail(cr, tr, vw, vh) {
    const svg = root.querySelector('.tour-trail');
    svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
    if (!cr || !tr) { svg.innerHTML = ''; return; }
    const tc = { x: tr.x + tr.w / 2, y: tr.y + tr.h / 2 }, cc = { x: cr.x + cr.w / 2, y: cr.y + cr.h / 2 };
    if (inside(cr, tc) || inside(tr, cc)) { svg.innerHTML = ''; return; }
    const a = edge(cr, tc, 6), b = edge(tr, cc, 9);
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d < 26) { svg.innerHTML = ''; return; }
    const nx = -dy / d, ny = dx / d, bend = Math.min(64, d * 0.3);
    const c1 = { x: a.x + dx * 0.3 + nx * bend, y: a.y + dy * 0.3 + ny * bend };
    const c2 = { x: a.x + dx * 0.78 + nx * bend * 0.55, y: a.y + dy * 0.78 + ny * bend * 0.55 };
    const f = n => Math.round(n * 10) / 10;
    const path = `M${f(a.x)} ${f(a.y)} C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(b.x)} ${f(b.y)}`;
    const ang = Math.atan2(b.y - c2.y, b.x - c2.x), L = 15, W = 0.5;
    const head = `M${f(b.x - L * Math.cos(ang - W))} ${f(b.y - L * Math.sin(ang - W))} L${f(b.x)} ${f(b.y)} L${f(b.x - L * Math.cos(ang + W))} ${f(b.y - L * Math.sin(ang + W))}`;
    const n = d > 160 ? 3 : d > 80 ? 2 : 1, dur = Math.max(2.4, d / 55);
    const ants = Array.from({ length: n }, (_, k) => REDUCED
      ? `<g class="ant tr-ant" data-at="${(k + 1) / (n + 1)}">${Hill.ant}</g>`
      : `<g class="ant tr-ant"><animateMotion dur="${f(dur)}s" begin="-${f((dur * k) / n)}s" repeatCount="indefinite" rotate="auto"><mpath href="#tour-p"/></animateMotion><g transform="scale(1.35)">${Hill.ant}</g></g>`).join('');
    svg.innerHTML = `<path class="tr-under" d="${path}"/><path class="tr-under" d="${head}"/>
      <path id="tour-p" class="tr-path" d="${path}"/><path class="tr-head" d="${head}"/>${ants}`;
    if (REDUCED) {
      const p = svg.querySelector('#tour-p'), len = p.getTotalLength();
      svg.querySelectorAll('[data-at]').forEach(g => {
        const t = +g.dataset.at, q = p.getPointAtLength(len * t), r = p.getPointAtLength(Math.min(len, len * t + 1));
        g.setAttribute('transform', `translate(${f(q.x)} ${f(q.y)}) rotate(${f((Math.atan2(r.y - q.y, r.x - q.x) * 180) / Math.PI)}) scale(1.35)`);
      });
    }
  }

  // while the guide is open it owns the keyboard: arrows step, Escape leaves
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); stop(false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowLeft' && i) { e.preventDefault(); move(-1); }
    return true;
  }

  return {
    start, stop,
    next: () => move(1), back: () => move(-1),
    key: onKey,
    get on() { return on; },
  };
})();
