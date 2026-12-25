/* Ant: a project's 3D model, drawn with three.js. Loaded on demand by the 3D tab and the paste preview (app.js).
   The model is the JSON from ant/scene.py: parts with a shape, a size [x, y, z] in mm and a centre `at`,
   optional `on` (rests on top of another part), wires and rods along a path or between two parts,
   build steps (`steps`, each adding parts) and a walk-through (`how`, each focusing on some parts).
   Rendering happens on demand: a frame is drawn only when something moves. */
import * as THREE from './vendor/three.js';

const { OrbitControls, RoomEnvironment } = THREE;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const D2R = Math.PI / 180;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const PATHED = new Set(['wire', 'rod']);
const ROUNDED = new Set(['cylinder', 'tube', 'sphere', 'cone', 'led', 'capacitor', 'motor', 'propeller']);
const SHAPE_NAME = {
  box: 'Block', plate: 'Plate', case: 'Case', cylinder: 'Cylinder', tube: 'Tube', sphere: 'Ball', cone: 'Cone', wedge: 'Wedge',
  ring: 'Ring', rod: 'Rod', wire: 'Wire', board: 'Board', chip: 'Chip', led: 'LED', resistor: 'Resistor', capacitor: 'Capacitor',
  button: 'Button', screen: 'Screen', battery: 'Battery', breadboard: 'Breadboard', motor: 'Motor', wheel: 'Wheel', propeller: 'Propeller',
};
const FLOW_NAME = { power: 'Power', ground: 'Ground', data: 'Data', signal: 'Signal', fluid: 'Fluid', air: 'Air', heat: 'Heat' };
const FLOW_COLOUR = { power: '#e0443a', ground: '#2a2a2a', data: '#f2b632', signal: '#3a8ee6', fluid: '#3fb5e8', air: '#a8c8e8', heat: '#f07b2a' };
const MATS = {
  metal: { r: .32, m: .85 }, wood: { r: .78, m: 0 }, plastic: { r: .42, m: 0 }, glass: { r: .08, m: 0 }, rubber: { r: .92, m: 0 }, base: { r: .55, m: .04 },
};
const SHAPE_MAT = { rod: 'metal', motor: 'metal', wheel: 'rubber', ring: 'rubber', case: 'plastic', button: 'plastic', breadboard: 'plastic' };

const I = (d, extra = '') => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${extra}>${d}</svg>`;
const ICON = {
  play: I('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>'),
  pause: I('<path d="M8 5v14M16 5v14"/>'),
  explode: I('<path d="M12 3v5M12 16v5M3 12h5M16 12h5M5.6 5.6l3 3M15.4 15.4l3 3M18.4 5.6l-3 3M8.6 15.4l-3 3"/>'),
  tag: I('<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.4" fill="currentColor" stroke="none"/>'),
  home: I('<path d="M3 11.5 12 4l9 7.5M6 10v10h12V10"/>'),
  full: I('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  close: I('<path d="M6 6l12 12M18 6 6 18"/>'),
  prev: I('<path d="M15 5l-7 7 7 7"/>'),
  next: I('<path d="M9 5l7 7-7 7"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
};

// ------------------------------------------------------------------ textures (drawn once on a canvas)

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = Math.max(4, Math.round(w)); c.height = Math.max(4, Math.round(h));
  draw(c.getContext('2d'), c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function shade(hex, f) {   // f > 0 lighter, f < 0 darker
  const c = new THREE.Color(hex);
  return f > 0 ? c.lerp(new THREE.Color('#ffffff'), f) : c.multiplyScalar(1 + f);
}

const woodTex = () => canvasTex(256, 256, (g, w, h) => {
  const r = rng(7);
  g.fillStyle = '#f6efe4'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 90; i++) {
    const y0 = r() * h, a = 1 + r() * 3, f = 1 + r() * 3, ph = r() * 6;
    g.strokeStyle = `rgba(${110 + r() * 40},${70 + r() * 30},${30 + r() * 20},${.03 + r() * .07})`;
    g.lineWidth = .5 + r() * 1.6;
    g.beginPath();
    for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x / w * Math.PI * f + ph) * a; x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.stroke();
  }
});

function pcbTex(colour, u, v, seed) {    // u, v: the face's size in mm
  const s = clamp(512 / Math.max(u, v), 2, 14);
  return canvasTex(u * s, v * s, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = colour; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#' + shade(colour, .22).getHexString(); g.globalAlpha = .55; g.lineWidth = Math.max(1, .35 * s); g.lineCap = 'round';
    for (let i = 0; i < Math.round(u * v / 60) + 6; i++) {
      let x = r() * w, y = r() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        const d = (r() * 6 + 2) * s, dir = Math.floor(r() * 8) * Math.PI / 4;
        x += Math.cos(dir) * d; y += Math.sin(dir) * d; g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    const pitch = 2.54 * s, pad = 1.3 * s;
    if (u >= 14 && v >= 8) {                     // gold pads along the long edges
      g.fillStyle = '#d6b35a';
      const long = u >= v, n = Math.floor(((long ? u : v) - 3) / 2.54);
      for (let i = 0; i < n; i++) {
        const t = (1.5 + 1.27) * s + i * pitch;
        if (long) { g.beginPath(); g.arc(t, 1.4 * s, pad / 2, 0, 7); g.arc(t, h - 1.4 * s, pad / 2, 0, 7); g.fill(); }
        else { g.beginPath(); g.arc(1.4 * s, t, pad / 2, 0, 7); g.arc(w - 1.4 * s, t, pad / 2, 0, 7); g.fill(); }
      }
    }
    if (Math.min(u, v) >= 18) {                  // mounting holes
      for (const [x, y] of [[3, 3], [u - 3, 3], [3, v - 3], [u - 3, v - 3]]) {
        g.fillStyle = '#d6b35a'; g.beginPath(); g.arc(x * s, y * s, 1.6 * s, 0, 7); g.fill();
        g.fillStyle = '#141414'; g.beginPath(); g.arc(x * s, y * s, 1 * s, 0, 7); g.fill();
      }
    }
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = Math.max(1, .25 * s);
    for (let i = 0; i < Math.min(6, Math.round(u * v / 300) + 1); i++) {
      const bw = (3 + r() * 8) * s, bh = (2 + r() * 5) * s;
      g.strokeRect(r() * (w - bw), r() * (h - bh), bw, bh);
    }
  });
}

function breadTex(colour, u, v) {
  const s = clamp(900 / u, 3, 8), p = 2.54;
  return canvasTex(u * s, v * s, (g, w, h) => {
    g.fillStyle = colour; g.fillRect(0, 0, w, h);
    const rows = v / p, k = rows / 21.6;          // laid out for a 55 mm board, stretched to fit
    const hole = (x, y) => { g.fillRect(x * s - .55 * s, y * s - .55 * s, 1.1 * s, 1.1 * s); };
    const cols = Math.floor(u / p) - 2;
    const x0 = (u - (cols - 1) * p) / 2;
    g.fillStyle = 'rgba(0,0,0,.09)';
    g.fillRect(0, (10.3 * k * p - .9) * s, w, 1.8 * s);                  // the middle channel
    g.fillStyle = '#3b3b3b';
    for (const r of [4.6, 5.6, 6.6, 7.6, 8.6, 12, 13, 14, 15, 16]) for (let c = 0; c < cols; c++) hole(x0 + c * p, r * k * p);
    for (const r of [1.4, 2.4, 18.8, 19.8]) for (let c = 0; c < cols; c++) if (c % 6 !== 5) hole(x0 + c * p, r * k * p);
    g.lineWidth = .45 * s;
    for (const [r, col] of [[.55, '#d0453b'], [3.2, '#3a63c4'], [18, '#d0453b'], [20.65, '#3a63c4']]) {
      g.strokeStyle = col; g.beginPath(); g.moveTo(x0 * s, r * k * p * s); g.lineTo((u - x0) * s, r * k * p * s); g.stroke();
    }
  });
}

const screenTex = () => canvasTex(256, 160, (g, w, h) => {
  g.fillStyle = '#04070c'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#5fd4ff';
  g.fillRect(14, 14, 70, 8); g.fillRect(w - 44, 14, 30, 8);
  g.font = 'bold 64px Segoe UI, sans-serif'; g.fillText('42', 14, 96);
  g.font = 'bold 26px Segoe UI, sans-serif'; g.fillText('%', 92, 96);
  g.globalAlpha = .7;
  for (let i = 0; i < 9; i++) { const bh = 12 + ((i * 37) % 40); g.fillRect(140 + i * 11, 110 - bh, 7, bh); }
  g.fillRect(14, 120, w - 28, 4); g.globalAlpha = .45; g.fillRect(14, 132, (w - 28) * .6, 4);
});

const haloTex = () => canvasTex(64, 64, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.25, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
});

// ------------------------------------------------------------------ the viewer

export function create(host, model, opts = {}) {
  const compact = !!opts.compact;
  let ctx = opts.ctx || {};
  const accent = new THREE.Color(opts.accent || '#e8a54b');

  host.classList.add('v3d');
  if (compact) host.classList.add('compact');
  host.innerHTML = `
    <div class="v3d-stage" tabindex="0" aria-label="3D model: drag to turn, scroll to zoom, right-drag to move">
      <div class="v3d-tags"></div>
      <div class="v3d-tools"></div>
      <div class="v3d-card" hidden></div>
    </div>
    ${compact ? '' : '<aside class="v3d-panel"></aside>'}`;
  const stage = host.querySelector('.v3d-stage');
  const tagBox = host.querySelector('.v3d-tags');
  const tools = host.querySelector('.v3d-tools');
  const card = host.querySelector('.v3d-card');
  const panel = host.querySelector('.v3d-panel');

  // renderer, camera, light
  const R = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  R.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  R.toneMapping = THREE.NeutralToneMapping;
  R.shadowMap.enabled = true;
  R.shadowMap.type = THREE.PCFShadowMap;
  R.shadowMap.autoUpdate = false;
  stage.prepend(R.domElement);
  R.setSize(stage.clientWidth || 800, stage.clientHeight || 500, false);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(R);
  const room = new RoomEnvironment();
  const envTex = pmrem.fromScene(room, .04).texture;
  room.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  scene.environment = envTex;
  scene.environmentIntensity = .75;
  const cam = new THREE.PerspectiveCamera(34, (stage.clientWidth || 800) / (stage.clientHeight || 500), 1, 10000);
  const sun = new THREE.DirectionalLight('#fff6e8', 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0004;
  scene.add(sun, sun.target, new THREE.HemisphereLight('#ffffff', '#8a7a66', .35));
  const controls = new OrbitControls(cam, R.domElement);
  controls.enableDamping = !REDUCED;
  controls.dampingFactor = .12;
  controls.screenSpacePanning = true;

  const G = {    // shared unit shapes, scaled per mesh
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(.5, .5, 1, 40),
    cyl12: new THREE.CylinderGeometry(.5, .5, 1, 12),
    sphere: new THREE.SphereGeometry(.5, 32, 18),
    hemi: new THREE.SphereGeometry(.5, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    cone: new THREE.ConeGeometry(.5, 1, 40),
    stripe: new THREE.CylinderGeometry(.506, .506, 1, 10, 1, true, -.45, .9),
    plane: new THREE.PlaneGeometry(1, 1),
    wedge: (() => {
      const s = new THREE.Shape([new THREE.Vector2(-.5, -.5), new THREE.Vector2(.5, -.5), new THREE.Vector2(0, .5)]);
      const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -.5);
      return g;
    })(),
  };
  const own = [];          // geometries and textures made for one part; freed with the model
  const T = { wood: woodTex(), screen: screenTex(), halo: haloTex() };
  T.wood.wrapS = T.wood.wrapT = THREE.RepeatWrapping;
  const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

  // ground: a soft shadow and a faint millimetre grid
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShadowMaterial({ opacity: .2 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  let grid = null;

  // state
  let M = null;               // the model being shown
  let recs = [], byId = new Map(), wires = [];
  let box = new THREE.Box3(), size = 1, centre = new THREE.Vector3();
  const S = { mode: 'all', idx: -1, sel: null, hover: null, explode: 0, exTarget: 0, labels: true, run: false, seg: null, hidden: false };
  let anims = [];
  let raf = 0, last = 0, lastRun = 0, interacting = false, settle = 0, visible = true, disposed = false;
  let outline = null, tagsDirty = true, lastView = '';

  // ---------------------------------------------------------------- materials and meshes

  function mat(rec, colour, kind = rec.kind, extra = {}) {
    const k = MATS[kind] || MATS.base;
    const m = new THREE.MeshStandardMaterial({ color: colour, roughness: k.r, metalness: k.m, ...extra });
    if (kind === 'wood') {
      m.map = T.wood.clone();
      const k = Math.max(1, Math.max(...rec.p.size) / 140);
      m.map.repeat.set(k, k);
      own.push(m.map);
    }
    if (kind === 'glass') { m.transparent = true; m.opacity = .35; }
    const op = rec.p.opacity;
    if (op && op < 1) { m.transparent = true; m.opacity *= op; m.depthWrite = false; }
    m.userData.base = { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite, emissive: m.emissive.clone(), ei: m.emissiveIntensity };
    rec.mats.push(m);
    return m;
  }

  function add(rec, geo, m, pos = [0, 0, 0], scl = [1, 1, 1], rot = null, parent = rec.body) {
    const o = new THREE.Mesh(geo, m);
    o.position.set(...pos);
    o.scale.set(...scl.map(v => Math.max(v, 1e-3)));
    if (rot) o.rotation.set(...rot);
    o.castShadow = o.receiveShadow = true;
    o.userData.rec = rec;
    parent.add(o);
    rec.meshes.push(o);
    return o;
  }

  const thinAxis = (w, h, d) => (w <= h && w <= d ? 0 : h <= d ? 1 : 2);

  // a box whose two biggest faces carry a texture
  function facedBox(rec, w, h, d, side, face) {
    const ax = thinAxis(w, h, d);
    const mats = [side, side, side, side, side, side];
    mats[ax * 2] = face; mats[ax * 2 + 1] = face;
    const o = new THREE.Mesh(G.box, mats);
    o.scale.set(w, h, d);
    o.castShadow = o.receiveShadow = true;
    o.userData.rec = rec;
    rec.body.add(o);
    rec.meshes.push(o);
    return o;
  }
  const faceSize = (w, h, d) => { const ax = thinAxis(w, h, d); return ax === 0 ? [d, h] : ax === 1 ? [w, d] : [w, h]; };

  // every builder draws the part centred on (0, 0, 0) inside its size [w, h, d]
  const BUILD = {
    box(r, w, h, d) { add(r, G.box, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    plate(r, w, h, d) { add(r, G.box, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    case(r, w, h, d) {
      const t = Math.min(r.p.wall || Math.max(1.2, Math.min(w, d) * .04), w / 3, d / 3, h);
      const m = mat(r, r.c), wh = h - t, y = t / 2;
      add(r, G.box, m, [0, -h / 2 + t / 2, 0], [w, t, d]);
      add(r, G.box, m, [0, y, -d / 2 + t / 2], [w, wh, t]);
      add(r, G.box, m, [0, y, d / 2 - t / 2], [w, wh, t]);
      add(r, G.box, m, [-w / 2 + t / 2, y, 0], [t, wh, d - 2 * t]);
      add(r, G.box, m, [w / 2 - t / 2, y, 0], [t, wh, d - 2 * t]);
    },
    cylinder(r, w, h, d) { add(r, G.cyl, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    tube(r, w, h, d) {
      const f = clamp((r.p.wall || w * .08) / w, .03, .45);
      const ro = .5, ri = .5 - f;
      const g = new THREE.LatheGeometry([new THREE.Vector2(ri, -.5), new THREE.Vector2(ro, -.5), new THREE.Vector2(ro, .5), new THREE.Vector2(ri, .5), new THREE.Vector2(ri, -.5)], 48);
      own.push(g);
      add(r, g, mat(r, r.c, r.kind, { side: THREE.DoubleSide }), [0, 0, 0], [w, h, d]);
    },
    sphere(r, w, h, d) { add(r, G.sphere, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    cone(r, w, h, d) { add(r, G.cone, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    wedge(r, w, h, d) { add(r, G.wedge, mat(r, r.c), [0, 0, 0], [w, h, d]); },
    ring(r, w, h, d) {
      const t = Math.min(h, w / 2.2);
      const g = new THREE.TorusGeometry((w - t) / 2, t / 2, 16, 64);
      g.rotateX(Math.PI / 2);
      own.push(g);
      add(r, g, mat(r, r.c), [0, 0, 0], [1, h / t, d / w]);
    },
    board(r, w, h, d) {
      const [u, v] = faceSize(w, h, d);
      const tex = pcbTex('#' + new THREE.Color(r.c).getHexString(), u, v, hashStr(r.p.id));
      own.push(tex);
      facedBox(r, w, h, d, mat(r, shade(r.c, -.25), 'base'), mat(r, '#ffffff', 'base', { map: tex, roughness: .5 }));
    },
    breadboard(r, w, h, d) {
      const [u, v] = faceSize(w, h, d);
      const tex = breadTex('#' + new THREE.Color(r.c).getHexString(), u, v);
      own.push(tex);
      facedBox(r, w, h, d, mat(r, shade(r.c, -.06), 'plastic'), mat(r, '#ffffff', 'plastic', { map: tex, roughness: .7 }));
    },
    chip(r, w, h, d) {
      const alongX = w >= d, L = alongX ? w : d, Wd = alongX ? d : w;
      add(r, G.box, mat(r, r.c, 'base', { roughness: .7 }), [0, h * .15, 0], alongX ? [w, h * .7, d * .78] : [w * .78, h * .7, d]);
      const n = Math.max(2, Math.round(L / 2.54)), pitch = L / n;
      const pins = new THREE.InstancedMesh(G.box, mat(r, '#c9ced4', 'metal'), n * 2);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
      for (let i = 0; i < n; i++) for (let s = 0; s < 2; s++) {
        const a = -L / 2 + pitch * (i + .5), b = (s ? 1 : -1) * (Wd / 2 - Wd * .055);
        const p = alongX ? new THREE.Vector3(a, -h * .125, b) : new THREE.Vector3(b, -h * .125, a);
        m4.compose(p, q, new THREE.Vector3(alongX ? Math.min(.6, pitch * .4) : Wd * .11, h * .75, alongX ? Wd * .11 : Math.min(.6, pitch * .4)));
        pins.setMatrixAt(i * 2 + s, m4);
      }
      pins.castShadow = true; pins.userData.rec = r;
      r.body.add(pins); r.meshes.push(pins);
      const dot = Math.min(w, d) * .07;
      add(r, G.cyl12, mat(r, '#4a4a4a', 'base'), [alongX ? -w / 2 + dot * 2.2 : -w * .39 + dot * 2.2, h / 2 + .02, alongX ? -d * .39 + dot * 2.2 : -d / 2 + dot * 2.2], [dot * 2, .06, dot * 2]);
    },
    led(r, w, h, d) {
      const rim = h * .08, rr = w / 2, hb = Math.max(0, h - rim - rr);
      const m = mat(r, r.c, 'glass', { roughness: .15, emissive: new THREE.Color(r.c), emissiveIntensity: r.p.glow ? 1.1 : .2 });
      m.opacity = .92; m.userData.base.opacity = .92;
      add(r, G.cyl, m, [0, -h / 2 + rim * .5, 0], [w * 1.14, rim, d * 1.14]);
      if (hb > 0) add(r, G.cyl, m, [0, -h / 2 + rim + hb / 2, 0], [w, hb, d]);
      add(r, G.hemi, m, [0, h / 2 - rr, 0], [w, rr * 2, d]);
      if (r.p.glow) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.halo, color: r.c, transparent: true, opacity: .5, depthWrite: false }));
        sp.scale.setScalar(w * 4.5);
        sp.position.set(0, h / 2 - rr, 0);
        sp.userData.halo = true;
        r.body.add(sp);
        r.halo = sp;
      }
    },
    resistor(r, w, h, d) {
      const rr = d / 2, bl = w * .6, y = h / 2 - rr, Z = [0, 0, Math.PI / 2];
      add(r, G.cyl, mat(r, r.c), [0, y, 0], [d, bl, d], Z);
      ['#6b3e1a', '#1a1a1a', '#c0392b', '#c9a23a'].forEach((c, i) => add(r, G.cyl, mat(r, c, i === 3 ? 'metal' : 'base'), [bl * [-.3, -.15, 0, .3][i], y, 0], [d * 1.06, bl * .07, d * 1.06], Z));
      const leg = mat(r, '#c9ced4', 'metal'), lw = Math.max(.35, d * .18), side = (w - bl) / 2;
      for (const s of [-1, 1]) {
        add(r, G.cyl12, leg, [s * (bl / 2 + side / 2), y, 0], [lw, side, lw], Z);
        add(r, G.cyl12, leg, [s * (w / 2 - lw / 2), -rr / 2, 0], [lw, h - rr, lw]);
      }
    },
    capacitor(r, w, h, d) {
      add(r, G.cyl, mat(r, r.c, 'plastic'), [0, 0, 0], [w, h, d]);
      add(r, G.stripe, mat(r, '#cfd6de', 'plastic'), [0, 0, 0], [w, h * .98, d]);
      add(r, G.cyl, mat(r, '#c9ced4', 'metal'), [0, h / 2 + .04, 0], [w * .86, .1, d * .86]);
      const k = mat(r, '#6d737a', 'metal');
      add(r, G.box, k, [0, h / 2 + .1, 0], [w * .62, .06, w * .07]);
      add(r, G.box, k, [0, h / 2 + .1, 0], [w * .07, .06, d * .62]);
    },
    button(r, w, h, d) {
      add(r, G.box, mat(r, '#1c1c1e', 'plastic'), [0, -h / 2 + h * .21, 0], [w, h * .42, d]);
      add(r, G.box, mat(r, '#c9ced4', 'metal'), [0, -h / 2 + h * .45, 0], [w * .96, h * .06, d * .96]);
      add(r, G.cyl, mat(r, r.c, 'plastic'), [0, h / 2 - h * .26, 0], [w * .52, h * .52, d * .52]);
    },
    screen(r, w, h, d) {
      add(r, G.box, mat(r, r.c, 'plastic'), [0, 0, 0], [w, h, d]);
      const ax = thinAxis(w, h, d);
      const g = mat(r, '#05080d', 'glass', { roughness: .12, emissive: new THREE.Color('#ffffff'), emissiveMap: T.screen, emissiveIntensity: r.p.glow ? .95 : .2 });
      g.transparent = false; g.opacity = 1; Object.assign(g.userData.base, { opacity: 1, transparent: false });
      if (ax === 1) add(r, G.plane, g, [0, h / 2 + .03, d * -.04], [w * .9, d * .62, 1], [-Math.PI / 2, 0, 0]);
      else if (ax === 2) add(r, G.plane, g, [0, h * .02, d / 2 + .03], [w * .9, h * .8, 1]);
      else add(r, G.plane, g, [w / 2 + .03, h * .02, 0], [d * .9, h * .8, 1], [0, Math.PI / 2, 0]);
    },
    battery(r, w, h, d) {
      const round = Math.abs(w - d) / Math.max(w, d) < .15;
      const metal = mat(r, '#c9ced4', 'metal');
      if (round && h > w * 1.2) {
        add(r, G.cyl, mat(r, r.c, 'plastic'), [0, 0, 0], [w, h * .94, d]);
        add(r, G.cyl, metal, [0, h * .485, 0], [w * .96, h * .03, d * .96]);
        add(r, G.cyl, metal, [0, -h * .485, 0], [w * .96, h * .03, d * .96]);
        add(r, G.cyl, metal, [0, h * .5 - h * .01, 0], [w * .3, h * .02 + .4, d * .3]);
      } else if (round && w <= 30 && h <= w * .4) {
        add(r, G.cyl, metal, [0, 0, 0], [w, h, d]);
      } else {
        add(r, G.box, mat(r, r.c, 'plastic'), [0, 0, 0], [w, h, d]);
        const ax = thinAxis(w, h, d);
        if (ax === 1) add(r, G.box, mat(r, shade(r.c, .55), 'plastic'), [0, h / 2 + .05, 0], [w * .72, .1, d * .5]);
      }
    },
    motor(r, w, h, d) {
      const hb = h * .8, metal = mat(r, r.c, 'metal');
      add(r, G.cyl, metal, [0, -h / 2 + hb / 2, 0], [w, hb, d]);
      add(r, G.cyl, mat(r, '#2b2d30', 'plastic'), [0, -h / 2 + hb * .12, 0], [w * 1.01, hb * .16, d * 1.01]);
      add(r, G.cyl, metal, [0, -h / 2 + hb + h * .03, 0], [w * .34, h * .06, d * .34]);
      const spin = new THREE.Group();
      spin.position.y = h / 2 - h * .07;
      r.body.add(spin);
      add(r, G.cyl12, mat(r, '#dfe3e8', 'metal'), [0, 0, 0], [Math.max(w * .08, 1.2), h * .14, Math.max(w * .08, 1.2)], null, spin);
      add(r, G.box, mat(r, '#dfe3e8', 'metal'), [w * .07, h * .02, 0], [w * .1, h * .1, Math.max(w * .03, .4)], null, spin);
      r.spinner = spin; r.axis = 'y';
    },
    wheel(r, w, h, d) {
      const spin = new THREE.Group();
      r.body.add(spin);
      const Z = [0, 0, Math.PI / 2];
      add(r, G.cyl, mat(r, r.c, 'rubber'), [0, 0, 0], [h, w, d], Z, spin);
      add(r, G.cyl, mat(r, '#c9ced4', 'plastic', { roughness: .45 }), [0, 0, 0], [h * .58, w * 1.04, d * .58], Z, spin);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2;
        add(r, G.box, mat(r, '#9aa1a9', 'plastic'), [w * .53, Math.cos(a) * h * .18, Math.sin(a) * d * .18], [.6, h * .07, d * .07], null, spin);
      }
      r.spinner = spin; r.axis = 'x';
    },
    propeller(r, w, h, d) {
      const spin = new THREE.Group();
      r.body.add(spin);
      const m = mat(r, r.c, 'plastic');
      add(r, G.cyl, mat(r, shade(r.c, -.3), 'plastic'), [0, 0, 0], [w * .08, h, d * .08], null, spin);
      const n = r.p.blades || 2;
      for (let i = 0; i < n; i++) {
        const pivot = new THREE.Group();
        pivot.rotation.y = i / n * Math.PI * 2;
        spin.add(pivot);
        add(r, G.box, m, [w * .26, 0, 0], [w * .46, h * .22, d * .085], [.32, 0, 0], pivot);
      }
      r.spinner = spin; r.axis = 'y';
    },
  };

  // ---------------------------------------------------------------- building the model

  function partSize(p) { return p.size || [10, 10, 10]; }

  function buildSolid(p) {
    const rec = { p, kind: p.material || SHAPE_MAT[p.shape] || 'base', c: new THREE.Color(p.color || '#b8bcc4'), mats: [], meshes: [], look: 'full', alpha: 1 };
    rec.group = new THREE.Group();          // placed in the world; moves when exploded
    rec.body = new THREE.Group();           // turned by rot
    rec.group.add(rec.body);
    const [w, h, d] = partSize(p);
    (BUILD[p.shape] || BUILD.box)(rec, w, h, d);
    if (p.rot) rec.body.rotation.set(p.rot[0] * D2R, p.rot[1] * D2R, p.rot[2] * D2R);
    rec.base = new THREE.Vector3(...p.at);
    rec.group.position.copy(rec.base);
    scene.add(rec.group);
    return rec;
  }

  // where a wire or a rod runs
  const off = new THREE.Vector3();
  function endPoint(rec, toward, k, n) {
    const b = rec.box.clone().translate(rec.offset);
    const c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3());
    const t = toward.clone().sub(c);
    const p = new THREE.Vector3(c.x + clamp(t.x, -sz.x * .3, sz.x * .3), b.max.y, c.z + clamp(t.z, -sz.z * .3, sz.z * .3));
    if (n > 1) {                            // fan several wires out along the part's long side
      const along = sz.x >= sz.z ? 'x' : 'z', span = Math.min(sz[along] * .6, n * 3.2);
      p[along] = clamp(p[along] + (k - (n - 1) / 2) * span / n, b.min[along] + 1, b.max[along] - 1);
    }
    return p;
  }

  function wirePoints(w) {
    const p = w.p;
    if (p.path) {
      const a = p.from && byId.get(p.from), b = p.to && byId.get(p.to);
      const oa = a ? a.offset : w.offset, ob = b ? b.offset : w.offset;
      return p.path.map((q, i, all) => new THREE.Vector3(...q).add(off.copy(oa).lerp(ob, all.length > 1 ? i / (all.length - 1) : 0)));
    }
    const a = byId.get(p.from), b = byId.get(p.to);
    const ca = a.box.getCenter(new THREE.Vector3()).add(a.offset), cb = b.box.getCenter(new THREE.Vector3()).add(b.offset);
    if (p.shape === 'rod') return [ca, cb];
    const A = endPoint(a, cb, w.slotA[0], w.slotA[1]), B = endPoint(b, ca, w.slotB[0], w.slotB[1]);
    const dist = A.distanceTo(B), lift = Math.max(5, Math.min(dist * .12, size * .06)) + w.lane * 2.5;
    const top = Math.max(A.y, B.y) + lift;
    const mid = A.clone().lerp(B, .5);
    const side = new THREE.Vector3(B.z - A.z, 0, A.x - B.x).normalize().multiplyScalar(w.lane * 3);
    return [A, new THREE.Vector3(A.x, A.y + lift * .45, A.z), new THREE.Vector3(mid.x, top, mid.z).add(side), new THREE.Vector3(B.x, B.y + lift * .45, B.z), B];
  }

  function buildPathed(w) {
    const p = w.p, pts = wirePoints(w), dia = partSize(p)[0];
    if (w.mesh) { w.group.remove(...w.group.children); w.geos.forEach(g => g.dispose()); }
    w.geos = []; w.meshes = [];
    if (p.shape === 'wire') {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      const len = curve.getLength();
      const g = new THREE.TubeGeometry(curve, clamp(Math.round(len / 2), 24, 220), dia / 2, 8, false);
      w.geos.push(g);
      w.mesh = add(w, g, w.mats[0] || mat(w, w.c, 'rubber', { roughness: .5 }), [0, 0, 0], [1, 1, 1], null, w.group);
      const tip = w.mats[1] || mat(w, '#2b2d30', 'plastic');
      add(w, G.cyl12, tip, pts[0].toArray(), [dia * 1.7, dia * 3, dia * 1.7], null, w.group);
      add(w, G.cyl12, tip, pts[pts.length - 1].toArray(), [dia * 1.7, dia * 3, dia * 1.7], null, w.group);
      w.curve = curve; w.len = len;
      w.pts = curve.getSpacedPoints(Math.max(32, Math.min(400, Math.round(len / dia))));
    } else {
      const m = w.mats[0] || mat(w, w.c);
      const P = pts.filter((q, i) => !i || q.distanceTo(pts[i - 1]) > 1e-3);
      const curve = new THREE.CurvePath();
      let from = P[0];
      for (let i = 1; i < P.length; i++) {
        const b = P[i];
        if (i === P.length - 1) { curve.add(new THREE.LineCurve3(from, b)); break; }
        const c = P[i + 1];
        const rad = Math.min(dia * 2.5, b.distanceTo(P[i - 1]) / 2, b.distanceTo(c) / 2);
        const p1 = b.clone().add(P[i - 1].clone().sub(b).setLength(rad)), p2 = b.clone().add(c.clone().sub(b).setLength(rad));
        if (from.distanceTo(p1) > 1e-3) curve.add(new THREE.LineCurve3(from, p1));
        curve.add(new THREE.QuadraticBezierCurve3(p1, b, p2));
        from = p2;
      }
      const len = curve.getLength();
      const segs = clamp(Math.round(len / dia * 2), 8, 400);
      const g = new THREE.TubeGeometry(curve, segs, dia / 2, 16, false);
      w.geos.push(g);
      w.mesh = add(w, g, m, [0, 0, 0], [1, 1, 1], null, w.group);
      const cap = new THREE.CircleGeometry(dia / 2, 16);
      w.geos.push(cap);
      for (const [p, q] of [[P[0], P[1]], [P[P.length - 1], P[P.length - 2]]]) {
        const o = add(w, cap, m, p.toArray(), [1, 1, 1], null, w.group);
        o.lookAt(p.clone().add(p.clone().sub(q)));
      }
      w.curve = curve; w.len = len;
      w.pts = curve.getSpacedPoints(Math.max(32, Math.min(400, Math.round(len / dia))));
    }
    w.meshes.forEach(o => { o.castShadow = p.shape === 'rod'; });
    if (w.pulses) { w.group.add(w.pulses); }
  }

  function makePulses(w) {
    const p = w.p;
    if (!p.flow) return;
    const n = clamp(Math.round(w.len / (size / (p.shape === 'wire' ? 16 : 10))), 2, 30);
    const dia = partSize(p)[0];
    const col = p.flow === 'ground' ? new THREE.Color('#aab3bd') : shade(FLOW_COLOUR[p.flow] || p.color, .35);
    const m = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .95, depthWrite: false });
    const geo = new THREE.SphereGeometry(.5, 12, 8);
    own.push(geo);
    const inst = new THREE.InstancedMesh(geo, m, n);
    inst.userData.flow = true;
    inst.frustumCulled = false;
    inst.visible = false;
    // a bead a little fatter than a wire; inside a see-through hose, a drop a little thinner than it
    w.pulseR = dia * (p.shape === 'wire' ? .7 : p.opacity && p.opacity < 1 ? .36 : .74);
    w.pulses = inst; w.pulseN = n;
    w.mats.push(m);
    w.group.add(inst);
  }

  function clear() {
    for (const r of recs) {
      scene.remove(r.group);
      r.mats.forEach(m => m.dispose());
      (r.geos || []).forEach(g => g.dispose());
      if (r.halo) r.halo.material.dispose();
    }
    own.splice(0).forEach(x => x.dispose());
    recs = []; byId = new Map(); wires = [];
    tagBox.innerHTML = '';
    if (outline) { outline.geometry.dispose(); outline.material.dispose(); outline = null; }
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
  }

  function build(m, keepView) {
    clear();
    M = m;
    const solids = [], pathed = [];
    for (const p of m.parts) (PATHED.has(p.shape) ? pathed : solids).push(p);
    for (const p of solids) { const r = buildSolid(p); recs.push(r); byId.set(p.id, r); }
    // rest each part on the one it says it sits on, parents first
    const placed = new Set();
    const place = r => {
      if (placed.has(r.p.id)) return;
      placed.add(r.p.id);
      const under = r.p.on && byId.get(r.p.on);
      if (under) {
        place(under);
        r.group.updateMatrixWorld(true);
        const mine = new THREE.Box3().setFromObject(r.group), below = new THREE.Box3().setFromObject(under.group);
        r.base.y += below.max.y - mine.min.y;
        r.group.position.copy(r.base);
      }
    };
    recs.forEach(place);
    for (const r of recs) {
      r.group.updateMatrixWorld(true);
      r.box = new THREE.Box3().setFromObject(r.group);
      r.offset = new THREE.Vector3();
    }
    // wires: count how many end on each part so they fan out, and how many share a pair so they don't overlap
    const ends = new Map(), pairs = new Map();
    for (const p of pathed) {
      const w = { p, kind: p.material || SHAPE_MAT[p.shape] || 'base', c: new THREE.Color(p.color), mats: [], meshes: [], look: 'full', alpha: 1, wire: true };
      w.group = new THREE.Group();
      scene.add(w.group);
      w.offset = new THREE.Vector3();
      if (!p.path) {
        for (const [k, id] of [['slotA', p.from], ['slotB', p.to]]) { const a = ends.get(id) || []; w[k] = [a.length]; a.push(w); ends.set(id, a); }
        const key = [p.from, p.to].sort().join('|'), list = pairs.get(key) || [];
        w.lane = list.length; list.push(w); pairs.set(key, list);
      }
      wires.push(w); recs.push(w); byId.set(p.id, w);
    }
    for (const w of wires) {
      if (!w.p.path) { w.slotA[1] = ends.get(w.p.from).length; w.slotB[1] = ends.get(w.p.to).length; }
      buildPathed(w);
    }
    // the whole model's box
    box = new THREE.Box3();
    for (const r of recs) {
      r.group.updateMatrixWorld(true);
      if (!r.wire) box.union(r.box); else box.union(new THREE.Box3().setFromObject(r.group));
    }
    size = Math.max(1, box.getSize(new THREE.Vector3()).length());
    box.getCenter(centre);
    for (const w of wires) { makePulses(w); w.box = new THREE.Box3().setFromObject(w.group); }
    // the step that adds each part, and how deep it sits on others (for the exploded view)
    const stepOf = new Map();
    (m.steps || []).forEach((s, i) => s.add.forEach(id => { if (!stepOf.has(id)) stepOf.set(id, i); }));
    for (const r of recs) {
      r.step = stepOf.has(r.p.id) ? stepOf.get(r.p.id) : -1;
      let depth = 0, cur = r.p;
      while (cur.on && byId.get(cur.on) && depth < 20) { depth++; cur = byId.get(cur.on).p; }
      r.depth = depth;
    }
    stage_ground();
    S.mode = 'all'; S.idx = -1; S.sel = null; S.hover = null; S.seg = S.seg || null;
    S.labels = recs.filter(r => !r.wire).length <= 16;
    S.run = !REDUCED && !compact && recs.some(r => r.p.flow || r.p.spin);
    S.explode = S.exTarget = 0;
    applyLooks(true);
    if (!keepView) fit(box, false);
    R.shadowMap.needsUpdate = true;
    drawTools(); drawPanel(); drawCard();
    request();
    touched();
  }

  function stage_ground() {
    const r = size * 1.6;
    ground.scale.setScalar(r);
    ground.position.set(centre.x, box.min.y - size * .0015, centre.z);
    const dark = theme() === 'dark';
    ground.material.opacity = dark ? .45 : .2;
    const step = Math.pow(10, Math.floor(Math.log10(size / 6)));
    const n = Math.max(4, Math.round(size * 1.4 / step / 2) * 2);
    grid = new THREE.GridHelper(n * step, n, dark ? '#ffffff' : '#5a4630', dark ? '#ffffff' : '#5a4630');
    grid.material.transparent = true;
    grid.material.opacity = dark ? .07 : .09;
    grid.material.depthWrite = false;
    grid.position.set(Math.round(centre.x / step) * step, box.min.y, Math.round(centre.z / step) * step);
    scene.add(grid);
    // the sun's shadow covers the model
    const sr = size * .75;
    sun.position.set(centre.x + size * .55, box.max.y + size * 1.1, centre.z + size * .75);
    sun.target.position.copy(centre);
    Object.assign(sun.shadow.camera, { left: -sr, right: sr, top: sr, bottom: -sr, near: size * .1, far: size * 4 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = size * .0006;
    cam.near = size / 200; cam.far = size * 30; cam.updateProjectionMatrix();
    controls.minDistance = size * .08; controls.maxDistance = size * 6;
  }

  // ---------------------------------------------------------------- camera

  // the nearest camera distance, along dir, that keeps every corner of the box in view
  function fit(b, animate = true) {
    const c = b.getCenter(new THREE.Vector3());
    const dir = animate ? cam.position.clone().sub(controls.target).normalize() : new THREE.Vector3(.62, .55, 1).normalize();
    if (dir.y < .25) { dir.y = .25; dir.normalize(); }
    const zAxis = dir.clone(), xAxis = new THREE.Vector3(0, 1, 0).cross(zAxis).normalize(), yAxis = zAxis.clone().cross(xAxis);
    const tanV = Math.tan(cam.fov * D2R / 2) / 1.14, tanH = tanV * Math.max(.5, cam.aspect || 1.5);
    const corners = [];
    for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
    let dist = size * .05;
    for (let pass = 0; pass < 3; pass++) {      // fit, then centre the picture of the box (not the box) and fit again
      dist = size * .05;
      const pr = corners.map(q => { const p = q.clone().sub(c); return [p.dot(xAxis), p.dot(yAxis), p.dot(zAxis)]; });
      for (const [x, y, z] of pr) dist = Math.max(dist, z + Math.abs(x) / tanH, z + Math.abs(y) / tanV);
      const sx = pr.map(([x, , z]) => x / (dist - z)), sy = pr.map(([, y, z]) => y / (dist - z));
      const mx = (Math.max(...sx) + Math.min(...sx)) / 2, my = (Math.max(...sy) + Math.min(...sy)) / 2;
      c.add(xAxis.clone().multiplyScalar(mx * dist)).add(yAxis.clone().multiplyScalar(my * dist));
    }
    const to = c.clone().add(dir.multiplyScalar(dist));
    if (!animate || REDUCED) { cam.position.copy(to); controls.target.copy(c); controls.update(); request(); return; }
    const p0 = cam.position.clone(), t0 = controls.target.clone();
    tween(700, k => { cam.position.lerpVectors(p0, to, k); controls.target.lerpVectors(t0, c, k); controls.update(); });
  }

  function tween(ms, fn, done) {
    if (REDUCED) { fn(1); if (done) done(); request(); return; }
    anims.push({ t0: performance.now(), ms, fn, done });
    request();
  }

  // ---------------------------------------------------------------- looks: full, faded (other parts in a walk-through), ghost (later steps)

  function lookOf(r) {
    if (S.mode === 'build') {
      if (r.step > S.idx) return 'ghost';
      return 'full';
    }
    if (S.mode === 'how') {
      const f = M.how[S.idx].focus;
      return !f.length || f.includes(r.p.id) ? 'full' : 'fade';
    }
    return 'full';
  }

  const ghostCol = () => new THREE.Color(theme() === 'dark' ? '#cdd6e4' : '#7c6a52');
  function setAlpha(r, a) {
    r.alpha = a;
    const ghost = r.look === 'ghost';
    for (const m of r.mats) {
      if (m.isMeshBasicMaterial) continue;
      const b = m.userData.base;
      const full = a >= .999 && !ghost;
      m.transparent = full ? b.transparent : true;
      m.opacity = full ? b.opacity : b.opacity * a;
      m.depthWrite = full ? b.depthWrite : a > .6 && !ghost;
      if (ghost) { m.emissive.copy(ghostCol()); m.emissiveIntensity = .55; }
      else if (r === S.sel || r === S.hover) { m.emissive.copy(accent); m.emissiveIntensity = r === S.sel ? .22 : .12; }
      else { m.emissive.copy(b.emissive); m.emissiveIntensity = b.ei; }
      if (m.transparent !== (m.userData.wasT ?? b.transparent)) { m.needsUpdate = true; m.userData.wasT = m.transparent; }
    }
    if (r.halo) r.halo.visible = a > .5 && !ghost;
    r.group.visible = a > .01;
    r.meshes.forEach(o => { o.castShadow = !ghost && a > .6 && (!r.wire || r.p.shape === 'rod'); });
  }

  function applyLooks(instant, dropNew) {
    const from = recs.map(r => r.alpha);
    for (const r of recs) r.look = lookOf(r);
    const target = r => r.look === 'ghost' ? .09 : r.look === 'fade' ? .13 : 1;
    if (instant || REDUCED) { recs.forEach(r => { setAlpha(r, target(r)); r.drop = 0; }); R.shadowMap.needsUpdate = true; updatePulses(); request(); return; }
    const fresh = dropNew ? recs.filter(r => r.step === S.idx) : [];
    fresh.forEach(r => { r.drop = 1; });
    tween(dropNew ? 650 : 380, k => {
      recs.forEach((r, i) => setAlpha(r, from[i] + (target(r) - from[i]) * k));
      fresh.forEach(r => { r.drop = 1 - k; });
      placeAll();
      updatePulses();
    }, () => { R.shadowMap.needsUpdate = true; updatePulses(); });
  }

  // ---------------------------------------------------------------- exploded view

  function explodeOffset(r, e) {
    if (e <= 0) return off.set(0, 0, 0);
    const c = r.box.getCenter(new THREE.Vector3());
    const v = c.sub(centre);
    v.y *= .5;
    return off.copy(v.multiplyScalar(.55 * e)).add(new THREE.Vector3(0, r.depth * size * .09 * e, 0));
  }

  function placeAll() {
    const e = ease(S.explode);
    for (const r of recs) {
      if (r.wire) continue;
      r.offset.copy(explodeOffset(r, e));
      r.group.position.copy(r.base).add(r.offset);
      if (r.drop) r.group.position.y += r.drop * size * .12;
    }
    for (const w of wires) {
      w.offset.copy(explodeOffset(w, e));
      const linked = !w.p.path || w.p.from || w.p.to;     // follows the parts at its ends: draw it again
      if (!linked) w.group.position.copy(w.offset);
      else if (e > 0 || w.exploded) { buildPathed(w); w.exploded = e > 0; }
    }
  }

  function setExplode(on) {
    S.exTarget = on ? 1 : 0;
    const e0 = S.explode;
    tween(650, k => { S.explode = e0 + (S.exTarget - e0) * k; placeAll(); }, () => { R.shadowMap.needsUpdate = true; request(); });
    drawTools();
  }

  // ---------------------------------------------------------------- running: pulses along wires, spinning parts

  function updatePulses() {
    for (const w of wires) if (w.pulses) w.pulses.visible = S.run && w.look !== 'ghost' && w.alpha > .5;
  }

  const M4 = new THREE.Matrix4(), PQ = new THREE.Quaternion(), PV = new THREE.Vector3(), PS = new THREE.Vector3();
  function animateRun(t) {
    const sec = t / 1000, dt = clamp((t - lastRun) / 1000, 0, .1);
    lastRun = t;
    for (const w of wires) {
      if (!w.pulses || !w.pulses.visible) continue;
      const speed = size / 5 / w.len, n = w.pts.length - 1;
      for (let i = 0; i < w.pulseN; i++) {
        const u = ((sec * speed + i / w.pulseN) % 1 + 1) % 1 * n, k = Math.floor(u);
        PV.lerpVectors(w.pts[k], w.pts[Math.min(n, k + 1)], u - k);
        M4.compose(PV, PQ, PS.setScalar(w.pulseR * 2));
        w.pulses.setMatrixAt(i, M4);
      }
      w.pulses.instanceMatrix.needsUpdate = true;
    }
    for (const r of recs) {
      if (!r.p.spin || r.look === 'ghost') continue;
      const o = r.spinner || r.body, a = (r.p.spin / 60) * Math.PI * 2 * dt;
      if (r.spinner) o.rotation[r.axis || 'y'] += a;
      else o.rotateY(a);
    }
  }

  // ---------------------------------------------------------------- the frame loop

  const running = () => S.run && visible && !S.hidden;
  let quietT = 0, autoPaused = false;
  const touched = () => {
    clearTimeout(quietT);
    if (autoPaused) { autoPaused = false; S.run = true; updatePulses(); drawTools(); request(); }
    if (S.run) quietT = setTimeout(() => { if (S.run && !disposed) { S.run = false; autoPaused = true; updatePulses(); drawTools(); } }, 120000);
  };
  for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown']) host.addEventListener(ev, touched, { passive: true });
  function loop() { if (!raf && !disposed) raf = requestAnimationFrame(frame); }
  function request() { tagsDirty = true; loop(); }    // something changed: draw a frame and place the labels again

  function frame(t) {
    raf = 0;
    if (disposed) return;
    if (anims.length) {
      const now = performance.now();
      anims = anims.filter(a => {
        const k = clamp((now - a.t0) / a.ms, 0, 1);
        a.fn(ease(k));
        if (k >= 1) { if (a.done) a.done(); return false; }
        return true;
      });
    }
    const run = running();
    if (run) {
      if (t - last < 32 && !anims.length && !interacting) { loop(); return; }   // about 30 frames a second while running
      animateRun(t);
    }
    last = t;
    if (controls.enableDamping) controls.update();
    R.render(scene, cam);
    cam.updateMatrixWorld();
    const view = cam.matrixWorld.elements.join() + cam.projectionMatrix.elements[0] + stage.clientWidth;
    if (tagsDirty || view !== lastView) { drawTags(); tagsDirty = false; lastView = view; }
    if (anims.length) tagsDirty = true;
    if (anims.length || run || interacting || performance.now() < settle) loop();
  }

  controls.addEventListener('change', request);
  controls.addEventListener('start', () => { interacting = true; request(); });
  controls.addEventListener('end', () => { interacting = false; settle = performance.now() + 900; request(); });

  const ro = new ResizeObserver(() => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    R.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    request();
  });
  ro.observe(stage);
  const io = new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) request(); });
  io.observe(stage);
  const onVis = () => { S.hidden = document.hidden; if (!S.hidden) request(); };
  document.addEventListener('visibilitychange', onVis);
  const mo = new MutationObserver(() => { if (M) { const keep = { cam: cam.position.clone(), t: controls.target.clone() }; retheme(); cam.position.copy(keep.cam); controls.target.copy(keep.t); } });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function retheme() {
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); grid = null; }
    stage_ground();
    recs.forEach(r => setAlpha(r, r.alpha));
    R.shadowMap.needsUpdate = true;
    request();
  }

  // ---------------------------------------------------------------- labels

  const v3 = new THREE.Vector3();
  function drawTags() {
    const w = stage.clientWidth, h = stage.clientHeight;
    const want = [];
    for (const r of recs) {
      if (r.wire || r.alpha < .5 || !r.group.visible) continue;
      const show = r === S.sel || r === S.hover || (S.labels && (S.mode !== 'how' || r.look === 'full'));
      if (!show) continue;
      want.push(r);
    }
    const placed = [];
    const keep = new Set();
    want.sort((a, b) => (b === S.sel || b === S.hover) - (a === S.sel || a === S.hover) || b.box.getSize(v3).length() - a.box.getSize(v3).length());
    for (const r of want) {
      const b = r.box, c = b.getCenter(new THREE.Vector3()).add(r.offset);
      v3.set(c.x, b.max.y + r.offset.y, c.z).project(cam);
      if (v3.z > 1) continue;
      const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h;
      const text = r.p.label || r.p.name;
      const tw = Math.min(200, text.length * 7 + 18), th = 24;
      const rect = [x - tw / 2, y - th - 14, x + tw / 2, y - 14];
      const must = r === S.sel || r === S.hover;
      if (!must && (rect[0] < 0 || rect[2] > w || rect[1] < 0 || placed.some(q => rect[0] < q[2] && rect[2] > q[0] && rect[1] < q[3] && rect[3] > q[1]))) continue;
      placed.push(rect);
      keep.add(r);
      if (!r.tag) {
        r.tag = document.createElement('button');
        r.tag.className = 'v3d-tag';
        r.tag.type = 'button';
        r.tag.dataset.part = r.p.id;
        r.tag.textContent = text;
        tagBox.appendChild(r.tag);
      }
      r.tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      r.tag.classList.toggle('on', r === S.sel);
      r.tag.hidden = false;
    }
    for (const r of recs) if (r.tag && !keep.has(r)) r.tag.hidden = true;
  }

  // ---------------------------------------------------------------- picking

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(e) {
    const rc = R.domElement.getBoundingClientRect();
    ndc.set((e.clientX - rc.left) / rc.width * 2 - 1, -(e.clientY - rc.top) / rc.height * 2 + 1);
    ray.setFromCamera(ndc, cam);
    const hits = ray.intersectObjects(recs.flatMap(r => r.meshes), false);
    for (const h of hits) {
      const r = h.object.userData.rec;
      if (r && r.group.visible && r.look !== 'ghost' && r.alpha > .1) return r;
    }
    return null;
  }

  let down = null, hoverT = 0;
  R.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  R.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
    down = null;
    const r = pick(e);
    select(r ? r.p.id : null);
  });
  R.domElement.addEventListener('pointermove', e => {
    if (e.buttons || hoverT) return;
    hoverT = requestAnimationFrame(() => {
      hoverT = 0;
      const r = pick(e);
      if (r !== S.hover) {
        const old = S.hover;
        S.hover = r;
        if (old) setAlpha(old, old.alpha);
        if (r) setAlpha(r, r.alpha);
        R.domElement.style.cursor = r ? 'pointer' : '';
        request();
      }
    });
  });
  R.domElement.addEventListener('pointerleave', () => {
    if (S.hover) { const o = S.hover; S.hover = null; setAlpha(o, o.alpha); R.domElement.style.cursor = ''; request(); }
  });
  R.domElement.addEventListener('dblclick', e => { const r = pick(e); if (r) fit(r.wire ? new THREE.Box3().setFromObject(r.group) : r.box.clone().translate(r.offset)); });

  // ---------------------------------------------------------------- selection

  function select(id, fly) {
    const r = id ? byId.get(id) : null;
    const old = S.sel;
    S.sel = r;
    if (old) setAlpha(old, old.alpha);
    if (outline) { outline.parent.remove(outline); outline.geometry.dispose(); outline.material.dispose(); outline = null; }
    if (r) {
      setAlpha(r, r.alpha);
      if (!r.wire) {
        const [w, h, d] = partSize(r.p);
        const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(w * 1.04 + size * .004, h * 1.04 + size * .004, d * 1.04 + size * .004));
        outline = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: .9, depthTest: false }));
        outline.renderOrder = 10;
        r.body.add(outline);
      }
      if (fly) fit(r.wire ? new THREE.Box3().setFromObject(r.group) : r.box.clone().translate(r.offset));
    }
    drawCard();
    if (panel) panel.querySelectorAll('[data-part]').forEach(b => b.classList.toggle('on', b.dataset.part === id));
    request();
    if (opts.onSelect) opts.onSelect(id);
  }

  const mm = v => (Math.round(v * 10) / 10).toString();
  function sizeText(p) {
    const [w, h, d] = partSize(p);
    if (PATHED.has(p.shape)) return `Ø${mm(w)} mm`;
    if (ROUNDED.has(p.shape) && Math.abs(w - d) < .01) return `Ø${mm(w)} × ${mm(h)} mm`;
    return `${mm(w)} × ${mm(d)} × ${mm(h)} mm`;
  }
  const nameOf = id => { const r = byId.get(id); return r ? r.p.name : id; };
  const partBtn = (id, extra = '') => `<button type="button" class="v3d-chip" data-part="${esc(id)}">${esc(nameOf(id))}${extra}</button>`;

  function drawCard() {
    const r = S.sel;
    if (!r) { card.hidden = true; card.innerHTML = ''; return; }
    const p = r.p;
    const kind = PATHED.has(p.shape) ? (p.flow ? `${FLOW_NAME[p.flow]} ${p.shape}` : SHAPE_NAME[p.shape]) : SHAPE_NAME[p.shape];
    const ends = p.from && p.to ? `<p class="v3d-ends">${partBtn(p.from, p.from_pin ? ` <i>${esc(p.from_pin)}</i>` : '')}<span>→</span>${partBtn(p.to, p.to_pin ? ` <i>${esc(p.to_pin)}</i>` : '')}</p>` : '';
    const links = wires.filter(w => w.p.from === p.id || w.p.to === p.id);
    const conn = links.length ? `<div class="v3d-links">${links.map(w => {
      const other = w.p.from === p.id ? w.p.to : w.p.from;
      const pin = w.p.from === p.id ? w.p.from_pin : w.p.to_pin;
      return `<button type="button" class="v3d-chip" data-part="${esc(w.p.id)}"><b style="--f:${esc(w.p.color)}"></b>${esc(pin ? pin + ' → ' : '')}${esc(nameOf(other))}</button>`;
    }).join('')}</div>` : '';
    const st = r.step >= 0 && M.steps[r.step];
    card.innerHTML = `
      <button type="button" class="v3d-x" data-act3="deselect" aria-label="Close">${ICON.close}</button>
      <p class="v3d-k"><b style="--f:#${r.c.getHexString()}"></b>${esc(kind)} · ${esc(sizeText(p))}</p>
      <h3>${esc(p.name)}</h3>
      ${ends}
      ${p.about ? `<p class="v3d-about">${esc(p.about)}</p>` : ''}
      ${conn}
      ${st && !compact ? `<button type="button" class="v3d-steplink" data-act3="go-step" data-i="${r.step}">Step ${r.step + 1}: ${esc(st.title)}</button>` : ''}`;
    card.hidden = false;
  }

  // ---------------------------------------------------------------- build steps and walk-through

  function go(mode, idx) {
    const list = mode === 'build' ? M.steps : mode === 'how' ? M.how : [];
    if (mode !== 'all' && (idx < 0 || idx >= list.length)) { mode = 'all'; idx = -1; }
    const prev = S.mode, prevIdx = S.idx;
    S.mode = mode; S.idx = idx;
    if (S.sel && lookOf(S.sel) === 'ghost') select(null);
    applyLooks(false, mode === 'build' && (prev !== 'build' || idx > prevIdx));
    if (mode === 'how') {
      const f = M.how[idx].focus.map(id => byId.get(id)).filter(Boolean);
      if (f.length) { const b = new THREE.Box3(); f.forEach(r => b.union(r.wire ? new THREE.Box3().setFromObject(r.group) : r.box.clone().translate(r.offset))); fit(b); }
    } else if (prev === 'how') fit(box);
    drawPanel(); drawCard();
  }

  function drawTools() {
    const animated = M && recs.some(r => r.p.flow || r.p.spin);
    const btn = (act, icon, tip, on) => `<button type="button" class="v3d-tool${on ? ' on' : ''}" data-act3="${act}" data-tip="${tip}" aria-label="${tip}"${on !== undefined ? ` aria-pressed="${!!on}"` : ''}>${icon}</button>`;
    tools.innerHTML = [
      animated ? btn('run', S.run ? ICON.pause : ICON.play, S.run ? 'Pause' : 'Run it', S.run) : '',
      btn('explode', ICON.explode, 'Pull apart', S.exTarget > 0),
      btn('labels', ICON.tag, 'Labels', S.labels),
      btn('home', ICON.home, 'Whole model'),
      compact ? '' : btn('full', ICON.full, 'Full screen'),
    ].join('');
  }

  // the side panel: the walk-through, the build steps, the parts
  function drawPanel() {
    if (!panel || !M) return;
    const segs = [];
    if (M.how.length) segs.push(['how', 'How it works']);
    if (M.steps.length) segs.push(['build', 'Build']);
    segs.push(['parts', 'Parts']);
    if (!S.seg || !segs.some(s => s[0] === S.seg)) S.seg = segs[0][0];
    const seg = S.seg;
    const top = panel.scrollTop;
    let body = '';
    if (seg === 'how') {
      body = `${M.summary ? `<p class="v3d-sum">${esc(M.summary)}</p>` : ''}
        <ol class="v3d-list">${M.how.map((h, i) => {
          const on = S.mode === 'how' && S.idx === i;
          return `<li class="${on ? 'on' : ''}"><button type="button" class="v3d-item" data-act3="how" data-i="${i}"><span class="v3d-n">${i + 1}</span><span>${esc(h.title)}</span></button>
            ${on ? `<div class="v3d-say">${h.say ? `<p>${esc(h.say)}</p>` : ''}${h.focus.length ? `<div class="v3d-chips">${h.focus.map(id => partBtn(id)).join('')}</div>` : ''}</div>` : ''}</li>`;
        }).join('')}</ol>`;
    } else if (seg === 'build') {
      body = `<ol class="v3d-list">${M.steps.map((s, i) => {
        const on = S.mode === 'build' && S.idx === i;
        const ms = s.ms && ctx.ms ? ctx.ms(s.ms) : null;
        const done = ms && ms.done;
        const entries = on && s.ms && ctx.entries ? ctx.entries(s.ms) : [];
        return `<li class="${on ? 'on' : ''}${done ? ' done' : ''}"><button type="button" class="v3d-item" data-act3="build" data-i="${i}"><span class="v3d-n">${done ? ICON.check : i + 1}</span><span>${esc(s.title)}</span></button>
          ${on ? `<div class="v3d-say">${s.say ? `<p>${esc(s.say)}</p>` : ''}
            ${s.add.length ? `<div class="v3d-chips">${s.add.map(id => partBtn(id)).join('')}</div>` : ''}
            ${ms ? `<p class="v3d-ms">${done ? ICON.check : ''}<span>${esc(ms.title)}</span></p>` : ''}
            ${entries.length ? `<div class="v3d-entries">${entries.map(en => `<button type="button" class="v3d-entry" data-act3="entry" data-id="${en.id}">${en.photo ? `<img src="${esc(en.photo)}" alt="" loading="lazy">` : ''}<span><b>${esc(en.when)}</b>${esc(en.text)}</span></button>`).join('')}</div>` : ''}
          </div>` : ''}</li>`;
      }).join('')}</ol>`;
    } else {
      const solids = recs.filter(r => !r.wire), links = recs.filter(r => r.wire);
      body = `<ul class="v3d-parts">${solids.map(r => `<li><button type="button" class="v3d-part${S.sel === r ? ' on' : ''}" data-part="${esc(r.p.id)}"><b style="--f:#${r.c.getHexString()}"></b><span>${esc(r.p.name)}</span></button></li>`).join('')}</ul>
        ${links.length ? `<h4>Connections</h4><ul class="v3d-parts">${links.map(r => `<li><button type="button" class="v3d-part${S.sel === r ? ' on' : ''}" data-part="${esc(r.p.id)}"><b class="line" style="--f:${esc(r.p.color)}"></b><span>${esc(r.p.from && r.p.to ? `${nameOf(r.p.from)} → ${nameOf(r.p.to)}` : r.p.name)}</span></button></li>`).join('')}</ul>` : ''}`;
    }
    const list = seg === 'how' ? M.how : seg === 'build' ? M.steps : null;
    const active = list && S.mode === seg;
    panel.innerHTML = `
      <div class="v3d-segs" role="tablist">${segs.map(([k, l]) => `<button type="button" role="tab" class="v3d-seg${seg === k ? ' on' : ''}" aria-selected="${seg === k}" data-act3="seg" data-seg="${k}">${l}</button>`).join('')}</div>
      <div class="v3d-body">${body}</div>
      ${list ? `<div class="v3d-nav"><button type="button" class="btn sm" data-act3="prev"${active && S.idx > 0 ? '' : ' disabled'}>${ICON.prev}Back</button>
        <span>${active ? `${S.idx + 1} of ${list.length}` : ''}</span>
        <button type="button" class="btn sm${active ? '' : ' primary'}" data-act3="next"${active && S.idx >= list.length - 1 ? ' disabled' : ''}>${active ? 'Next' : 'Start'}${ICON.next}</button></div>` : ''}
      ${opts.foot ? `<div class="v3d-foot">${opts.foot}</div>` : ''}`;
    panel.scrollTop = top;
  }

  function step(dir) {
    const seg = S.seg === 'parts' ? (M.how.length ? 'how' : 'build') : S.seg;
    const list = seg === 'how' ? M.how : M.steps;
    if (!list.length) return;
    const i = S.mode === seg ? S.idx + dir : dir > 0 ? 0 : -1;
    if (i >= list.length) return;
    S.seg = seg;
    go(i < 0 ? 'all' : seg, i);
  }

  // ---------------------------------------------------------------- controls

  host.addEventListener('click', e => {
    const el = e.target.closest('[data-act3], [data-part]');
    if (!el || !host.contains(el)) return;
    const a = el.dataset.act3;
    if (!a && el.dataset.part) { select(el.dataset.part); return; }
    if (a === 'run') { S.run = !S.run; autoPaused = false; updatePulses(); drawTools(); request(); touched(); }
    else if (a === 'explode') setExplode(S.exTarget === 0);
    else if (a === 'labels') { S.labels = !S.labels; drawTools(); request(); }
    else if (a === 'home') { if (S.mode !== 'all') go('all', -1); select(null); fit(box); }
    else if (a === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else host.requestFullscreen().catch(() => {}); }
    else if (a === 'deselect') select(null);
    else if (a === 'seg') { S.seg = el.dataset.seg; if (S.seg !== 'parts' && S.mode !== 'all' && S.mode !== S.seg) go('all', -1); drawPanel(); }
    else if (a === 'how' || a === 'build') { const i = +el.dataset.i; S.seg = a; go(S.mode === a && S.idx === i ? 'all' : a, S.mode === a && S.idx === i ? -1 : i); }
    else if (a === 'prev') step(-1);
    else if (a === 'next') step(1);
    else if (a === 'go-step') { S.seg = 'build'; go('build', +el.dataset.i); }
    else if (a === 'entry' && opts.onEntry) opts.onEntry(+el.dataset.id);
  });
  host.addEventListener('dblclick', e => {
    const el = e.target.closest('.v3d-part, .v3d-chip');
    if (el && el.dataset.part) select(el.dataset.part, true);
  });
  stage.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'Escape' && (S.sel || S.mode !== 'all')) { if (S.sel) select(null); else go('all', -1); e.stopPropagation(); }
  });
  const onFull = () => { host.classList.toggle('full', document.fullscreenElement === host); };
  document.addEventListener('fullscreenchange', onFull);

  build(model);

  return {
    update(m) {      // a small edit keeps the camera where it was
      const was = size, view = { p: cam.position.clone(), t: controls.target.clone() };
      build(m, true);
      if (Math.abs(size - was) < was * .3) { cam.position.copy(view.p); controls.target.copy(view.t); controls.update(); }
      else fit(box, false);
      request();
    },
    setContext(c) { ctx = c || {}; drawPanel(); },
    select,
    go,
    get state() { return { mode: S.mode, idx: S.idx, sel: S.sel && S.sel.p.id, explode: S.exTarget, labels: S.labels, run: S.run, seg: S.seg }; },
    debug: { recs: () => recs, cam, controls, renderer: R, box: () => box },
    dispose() {
      disposed = true;
      clearTimeout(quietT);
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect(); mo.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('fullscreenchange', onFull);
      clear();
      Object.values(G).forEach(g => g.dispose());
      Object.values(T).forEach(t => t.dispose());
      ground.geometry.dispose(); ground.material.dispose();
      envTex.dispose(); pmrem.dispose();
      controls.dispose();
      R.dispose();
      R.forceContextLoss();
      host.innerHTML = '';
    },
  };
}
