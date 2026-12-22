'use strict';
/* Ant: the ant who reminds you. One drawing, used twice: here in the page, where it walks in from the right
   edge with something to say and walks off again, and on the desktop, where desk.py shows frames rendered from
   this same drawing (tools/buddy_frames.mjs writes them to web/buddy/).
   Buddy.svg(pose) draws one frame. Buddy.say({...}) and Buddy.leave() run the ant in the page. */

const Buddy = (() => {
  const f = n => Math.round(n * 10) / 10;
  const GROUND = 90;

  // the gradients each frame uses (ids are shared: every copy draws the same)
  const DEFS = `<defs>
    <radialGradient id="bdShadow"><stop offset="0" stop-color="#1e0e05" stop-opacity=".34"/><stop offset="1" stop-color="#1e0e05" stop-opacity="0"/></radialGradient>
    <radialGradient id="bdGaster" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#7a361a"/><stop offset=".45" stop-color="#43190b"/><stop offset="1" stop-color="#1f0a04"/></radialGradient>
    <radialGradient id="bdThorax" cx=".4" cy=".3" r=".85"><stop offset="0" stop-color="#d0672f"/><stop offset=".6" stop-color="#a5431a"/><stop offset="1" stop-color="#6e270d"/></radialGradient>
    <radialGradient id="bdHead" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="#de7a42"/><stop offset=".55" stop-color="#b44d1e"/><stop offset="1" stop-color="#7a2c0f"/></radialGradient>
  </defs>`;

  // one leg: hip on the body, a raised knee, the foot on the ground (or a raised "hand")
  function leg(hip, foot, lift, out, cls) {
    const kx = hip[0] + (foot[0] - hip[0]) * 0.5 + out, ky = Math.min(hip[1], foot[1]) - lift;
    const toe = foot[0] + (foot[0] >= hip[0] ? 3.2 : -3.2);
    return `<path class="${cls}" d="M${f(hip[0])} ${f(hip[1])}L${f(kx)} ${f(ky)}L${f(foot[0])} ${f(foot[1])}L${f(toe)} ${f(foot[1] + 0.4)}"/>`;
  }

  // an antenna: a straight scape up from the head, an elbow, and a club at the tip
  function antenna(base, elbow, ang, len, cls) {
    const a = (ang * Math.PI) / 180, tx = elbow[0] + Math.cos(a) * len, ty = elbow[1] + Math.sin(a) * len;
    return `<path class="${cls}" d="M${f(base[0])} ${f(base[1])}L${f(elbow[0])} ${f(elbow[1])}Q${f((elbow[0] + tx) / 2)} ${f((elbow[1] + ty) / 2 - 2)} ${f(tx)} ${f(ty)}"/>`
      + `<ellipse class="${cls}-c" cx="${f(tx)}" cy="${f(ty)}" rx="2.7" ry="2" transform="rotate(${f(ang)} ${f(tx)} ${f(ty)})"/>`;
  }

  /* pose: {phase: walking step in radians (omit to stand), eye: 'open' | 'shut' | 'happy', mouth: 'smile' | 'open',
            hop: lift off the ground (px), tilt: head tilt (degrees), wiggle: antenna swing (degrees), flip: face left} */
  function svg(p = {}) {
    const walking = p.phase != null;
    const ph = p.phase || 0;
    const bob = walking ? f(Math.sin(ph * 2) * 0.7) : -(p.hop || 0);
    const wig = p.wiggle || 0;
    // tripod gait: near front + far middle + near hind step together, then the other three
    const step = (base, off) => {
      if (!walking) return [base + (p.hop ? (base > 60 ? 2 : -2) : 0), GROUND - (p.hop ? 1.5 : 0)];
      const t = ph + off;
      return [base + Math.cos(t) * 5, GROUND - Math.max(0, -Math.sin(t)) * 4.5];
    };
    const far = [
      leg([66, 69], step(86, Math.PI), 9, 3, 'bd-legf'),
      leg([60, 71], step(68, 0), 7, 0, 'bd-legf'),
      leg([54, 70], step(46, Math.PI), 9, -3, 'bd-legf'),
    ].join('');
    const near = [
      leg([66, 71], step(80, 0), 9, 3, 'bd-leg'),
      leg([60, 73], step(62, Math.PI), 7, 0, 'bd-leg'),
      leg([54, 72], step(40, 0), 9, -3, 'bd-leg'),
    ].join('');
    const eye = p.eye === 'shut'
      ? '<path class="bd-lid" d="M83.4 50.2q4.6 3.2 9.2 0"/>'
      : p.eye === 'happy'
        ? '<path class="bd-lid" d="M83.6 51.6q4.4-5.6 8.8 0"/>'
        : '<ellipse class="bd-eye" cx="88" cy="49" rx="4.6" ry="5.6"/><circle class="bd-glint" cx="89.7" cy="46.6" r="1.7"/><circle class="bd-glint s" cx="86.7" cy="51.5" r=".8"/>';
    const mouth = p.mouth === 'open'
      ? '<path class="bd-mouth" d="M91.6 57.6Q95.4 59 99 56.6Q98.2 62.6 94.6 62.4Q92 62.1 91.6 57.6Z"/><path class="bd-tongue" d="M93.4 61.2Q95.6 59.6 97.6 60.6Q96.4 62.3 94.6 62.2Q93.8 62 93.4 61.2Z"/>'
      : '<path class="bd-smile" d="M92 58.4q3.1 2.4 6.2-.5"/>';
    const body = `<g transform="translate(0 ${bob})">`
      + antenna([81, 41], [82.5, 27], -128 + wig * 0.7, 13, 'bd-antf')
      + far
      + `<ellipse class="bd-part" cx="32" cy="66" rx="19.5" ry="14.6" transform="rotate(-20 32 66)" fill="url(#bdGaster)"/>`
      + `<path class="bd-band" d="M22.6 56.4q-4.6 9.4 1.6 19.4M31.4 52.6q-4.8 11 1.4 22.6M40.2 51.6q-3.6 10.6 1.2 19.8"/>`
      + `<ellipse class="bd-shine" cx="26" cy="58" rx="6.4" ry="3" transform="rotate(-22 26 58)"/>`
      + `<ellipse cx="49.6" cy="70" rx="3.8" ry="4.4" fill="#6c2a10"/>`
      + `<ellipse class="bd-part" cx="60" cy="66" rx="11.8" ry="8" transform="rotate(-14 60 66)" fill="url(#bdThorax)"/>`
      + `<ellipse class="bd-shine" cx="57" cy="61.6" rx="5" ry="2" transform="rotate(-14 57 61.6)"/>`
      + `<ellipse cx="71" cy="60.6" rx="4.2" ry="3.6" fill="#8a3414"/>`
      + `<g transform="rotate(${f(p.tilt || 0)} 74 60)">`
      + `<ellipse class="bd-part" cx="84" cy="52" rx="15.6" ry="14" transform="rotate(-6 84 52)" fill="url(#bdHead)"/>`
      + `<ellipse class="bd-shine" cx="79" cy="44.2" rx="6.2" ry="3.2" transform="rotate(-22 79 44.2)"/>`
      + eye + mouth
      + antenna([86, 40], [91.5, 26], -24 + wig, 14, 'bd-ant')
      + `</g>`
      + near
      + `</g>`;
    const inner = `<ellipse class="bd-shadow" cx="60" cy="${GROUND + 1}" rx="40" ry="4.2" fill="url(#bdShadow)"/>${body}`;
    return `<svg class="bd-svg" viewBox="0 0 120 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${DEFS}`
      + `<style>.bd-leg,.bd-legf,.bd-ant,.bd-antf{fill:none;stroke-linecap:round;stroke-linejoin:round}`
      + `.bd-leg{stroke:#4a1b0a;stroke-width:2.5}.bd-legf{stroke:#6e2e14;stroke-width:2.1}`
      + `.bd-ant{stroke:#4a1b0a;stroke-width:2}.bd-antf{stroke:#6e2e14;stroke-width:1.8}.bd-ant-c{fill:#4a1b0a}.bd-antf-c{fill:#6e2e14}`
      + `.bd-band{fill:none;stroke:rgba(255,214,176,.15);stroke-width:1.2;stroke-linecap:round}.bd-shine{fill:rgba(255,240,222,.34)}`
      + `.bd-eye{fill:#1a0904}.bd-glint{fill:#fff}.bd-glint.s{opacity:.65}`
      + `.bd-lid{fill:none;stroke:#1a0904;stroke-width:1.9;stroke-linecap:round}.bd-smile{fill:none;stroke:#3f1405;stroke-width:1.5;stroke-linecap:round}`
      + `.bd-mouth{fill:#3a1004}.bd-tongue{fill:#c45a3c}</style>`
      + (p.flip ? `<g transform="translate(120 0) scale(-1 1)">${inner}</g>` : inner) + `</svg>`;
  }

  // the frames the desktop ant uses, by name (tools/buddy_frames.mjs renders each one)
  const FRAMES = {
    stand: {},
    blink: { eye: 'shut' },
    talk: { mouth: 'open', tilt: -2, wiggle: 4 },
    walk0: { phase: 0 }, walk1: { phase: Math.PI / 2 }, walk2: { phase: Math.PI }, walk3: { phase: Math.PI * 1.5 },
    cheer: { eye: 'happy', mouth: 'open', hop: 4, wiggle: -10 },
  };

  // ---------------------------------------------------------------- the ant in the page

  const REDUCED = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let el, cur = null, anim = 0, blinkT = 0, hideT = 0;

  function mount() {
    if (el) return;
    el = document.createElement('div');
    el.id = 'buddy';
    el.innerHTML = '<div class="bd-bubble" role="status" aria-live="polite"></div><button class="bd-body" type="button" aria-label="Close"></button>';
    document.body.appendChild(el);
    el.querySelector('.bd-body').addEventListener('click', () => leave('close'));
    el.querySelector('.bd-bubble').addEventListener('click', e => {
      const b = e.target.closest('button[data-i]');
      if (!b || !cur) return;
      const i = b.dataset.i;
      if (i === 'x') leave('close');
      else if (i === 'later') leave('later');
      else { const a = cur.actions[+i]; leave('act'); if (a && a.run) a.run(); }
    });
  }
  const draw = pose => { el.querySelector('.bd-body').innerHTML = svg(pose); };
  const stop = () => { clearInterval(anim); clearTimeout(blinkT); anim = 0; };

  // walk frames while the ant slides in or out
  function walk(flip, ms, then) {
    stop();
    if (REDUCED) { draw({ flip }); return setTimeout(then, 0); }
    let ph = 0;
    draw({ phase: ph, flip });
    anim = setInterval(() => { ph += Math.PI / 2; draw({ phase: ph, flip }); }, 115);
    setTimeout(() => { stop(); then(); }, ms);
  }
  function idle() {
    draw({ flip: true });
    if (REDUCED) return;
    const blink = () => { blinkT = setTimeout(() => { draw({ flip: true, eye: 'shut' }); blinkT = setTimeout(() => { draw({ flip: true }); blink(); }, 140); }, 2600 + Math.random() * 3200); };
    blink();
  }
  function talk(then) {
    if (REDUCED) return then();
    let n = 0;
    anim = setInterval(() => {
      draw(n % 2 ? { flip: true } : { flip: true, mouth: 'open', tilt: -2, wiggle: 4 });
      if (++n >= 7) { stop(); then(); }
    }, 150);
  }

  /* say({text, kind, actions: [{label, run}], later: bool, cheer: bool, onClose(how)}): walk in and say it.
     A new message while one is showing replaces it. */
  function say(m) {
    mount();
    const wasOn = !!cur;
    if (cur && cur.onClose) cur.onClose('replaced');
    cur = m;
    clearTimeout(hideT);
    const bubble = el.querySelector('.bd-bubble');
    bubble.innerHTML = `<p>${m.html || esc(m.text)}</p><div class="bd-acts">`
      + (m.actions || []).map((a, i) => `<button type="button" class="btn sm${i ? '' : ' primary'}" data-i="${i}">${esc(a.label)}</button>`).join('')
      + (m.later ? '<button type="button" class="btn sm ghost" data-i="later">Later</button>' : '')
      + '</div><button type="button" class="bd-x" data-i="x" aria-label="Dismiss">×</button>';
    const show = () => {
      el.classList.add('talking');
      if (m.cheer) { draw({ flip: true, ...FRAMES.cheer }); setTimeout(() => { if (cur === m) idle(); }, 1400); }
      else talk(() => { if (cur === m) idle(); });
    };
    if (wasOn) { stop(); show(); }
    else {
      el.className = 'in';
      void el.offsetWidth;
      el.classList.add('on');
      walk(true, 1150, show);
    }
    hideT = setTimeout(() => { if (cur === m) leave('timeout'); }, m.stay || 45000);
  }

  function leave(how = 'close') {
    if (!el || !cur) return;
    const m = cur;
    cur = null;
    clearTimeout(hideT);
    el.classList.remove('talking');
    if (m.onClose) m.onClose(how);
    el.classList.add('out');
    walk(false, 1100, () => { if (!cur) el.className = ''; });
  }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  return { svg, FRAMES, say, leave, get on() { return !!cur; } };
})();
