/* Ant: front end. Plain JS, no build step. The server returns the whole state after every change. */

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const push = (map, k, v) => { const a = map.get(k); a ? a.push(v) : map.set(k, [v]); };
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);   // the Ant window on the PC, not a phone
const PHONE = matchMedia('(max-width: 760px)');                          // the phone layout: a tab bar, no sidebar
const TABS = ['path', 'journal', 'story', '3d', 'resources'];
// links saved before renames
const OLD_TABS = { steps: 'path', tunnel: 'path', plan: 'path', log: 'journal', history: 'journal' };
// entries Ant writes by itself (start, side project, step done, finish, plan)
const AUTO_KINDS = ['create', 'branch', 'merge', 'milestone', 'finish', 'plan'];

const S = {
  st: null, I: null, route: parseRoute(),
  sel: {},            // goalId -> selected step id
  modal: null,
  skip: new Set(),    // tasks skipped on Today (until the page reloads)
  justDone: null,     // task just finished from Today: offer to document it
  jview: {},          // goalId -> journal view: 'written' or 'all'
};

// ------------------------------------------------------------------ formatting

function fmtMin(m) {
  m = Math.round(m || 0);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}
const fmtH = m => { const h = (m || 0) / 60; return (h >= 10 ? Math.round(h) : Math.round(h * 10) / 10) + 'h'; };
const pct = p => Math.round((p || 0) * 100) + '%';
const dateOf = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return isoOf(d); };
const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 86400000);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function fmtDate(s, withYear) {
  if (!s) return '';
  const d = dateOf(s);
  const y = withYear || d.getFullYear() !== dateOf(S.st.today).getFullYear() ? `, ${d.getFullYear()}` : '';
  return `${MON[d.getMonth()]} ${d.getDate()}${y}`;
}
function fmtDay(s) {
  const n = daysBetween(S.st.today, s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return WD[dateOf(s).getDay()];
  return fmtDate(s);
}
const longDay = s => `${WD[dateOf(s).getDay()]}, ${fmtDate(s)}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// markdown for write-ups and stories: "#" headings, paragraphs, "- " and "1. " lists, "> " quotes, **bold**, *italic*,
// `code`, [links](https://…), and photos on a line of their own as ![caption](photo:ID). Everything is escaped first.
// o.photo(id, caption) draws a photo; o.shift moves headings down (a "#" in a journal card is not a page title).
function md(text, o = {}) {
  const inline = s => esc(s)
    .replace(/!\[[^\]]*\]\(photo:\d+\)/g, '')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*(?![\s*])([^*]+?)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a data-url="$2" role="link" tabindex="0">$1</a>');
  const out = [];
  let para = [], list = null, quote = [];
  const endPara = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
  const endList = () => { if (list) out.push(`<${list.t}>${list.items.map(x => `<li>${inline(x)}</li>`).join('')}</${list.t}>`); list = null; };
  const endQuote = () => { if (quote.length) out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; };
  const endAll = () => { endPara(); endList(); endQuote(); };
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    let m;
    if (!line) { endAll(); continue; }
    if ((m = line.match(/^!\[([^\]]*)\]\(photo:(\d+)\)$/))) { endAll(); if (o.photo) out.push(o.photo(+m[2], m[1])); continue; }
    if ((m = line.match(/^(#{1,4})\s+(.+)$/))) { endAll(); const h = Math.min(5, m[1].length + (o.shift || 0)); out.push(`<h${h}>${inline(m[2])}</h${h}>`); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { endPara(); endList(); quote.push(m[1]); continue; }
    const ul = line.match(/^[-*•]\s+(.*)$/), ol = line.match(/^\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      endPara(); endQuote();
      const t = ul ? 'ul' : 'ol';
      if (list && list.t !== t) endList();
      (list = list || { t, items: [] }).items.push((ul || ol)[1]);
      continue;
    }
    endList(); endQuote();
    para.push(line);
  }
  endAll();
  return out.join('');
}

// ------------------------------------------------------------------ data

async function api(method, path, body, o = {}) {
  // on a phone, a tick or a journal entry the PC can't take yet waits in the outbox
  const keep = !LOCAL && !o.direct && Outbox.fits(method, path, body);
  if (keep && S.offline) return Outbox.keep(method, path, body);
  const json = body ? JSON.stringify(body) : undefined;
  let res;
  try {
    // a PC that is off or asleep may never answer: on a phone, stop waiting after a while
    const ms = LOCAL || method === 'GET' ? 0 : 8000 + (json ? json.length / 50 : 0);
    const stop = ms ? new AbortController() : null;
    const timer = stop && setTimeout(() => stop.abort(), ms);
    try {
      res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Ant': '1' }, body: json, signal: stop && stop.signal });
    } finally { clearTimeout(timer); }
  } catch {
    if (!LOCAL && !S.offline) S.offline = Date.now();     // until Ant answers again, keep changes here at once
    if (keep) return Outbox.keep(method, path, body);
    throw Object.assign(new Error(LOCAL ? "Can't reach Ant's server" : "Can't reach Ant on your PC"), { offline: true });
  }
  // on a phone, the service worker hands back the last state it kept when the PC can't be reached
  if (path === '/api/state') S.offline = res.headers.get('X-Ant-Offline') ? (Date.parse(res.headers.get('X-Ant-Offline')) || Date.now()) : 0;
  let data;
  try { data = await res.json(); } catch { data = { error: `Server error (${res.status})` }; }
  if (res.status === 401 && data.pair) {
    pairScreen();
    throw Object.assign(new Error(data.error), { pair: true });
  }
  if (!res.ok) throw new Error(data.error || res.statusText);
  if (data.state) {
    if (Outbox.count) Outbox.apply(data.state);
    setState(data.state, method !== 'GET');
  }
  if (path === '/api/state' && !S.offline && Outbox.count) setTimeout(() => Outbox.flush(), 0);
  return data;
}

// The phone's outbox. Ticking a task off or adding a journal entry (with its photos) while the PC can't be
// reached is kept on the phone, in IndexedDB, shown as done straight away, and sent in order once Ant answers.
const Outbox = (() => {
  let items = [], sending = false, dbp = null;
  const open = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open('ant-outbox', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; no(r.error); };
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => {
      const t = db.transaction('q', mode), req = fn(t.objectStore('q'));
      t.oncomplete = () => ok(req.result);
      t.onerror = () => no(t.error);
    });
  };
  // a task ticked (or unticked) here shows that way until the PC has it
  function tick(st, id, status) {
    const t = st.tasks.find(x => x.id === id);
    if (!t) return;
    t.status = status;
    const list = st.schedule[st.today] || [];
    if (status === 'done') {
      st.schedule[st.today] = list.filter(e => e.task_id !== id);
      if (!st.done_today.includes(id)) st.done_today.push(id);
    } else st.done_today = st.done_today.filter(x => x !== id);
  }
  const taskId = path => +(path.match(/^\/api\/tasks\/(\d+)$/) || [])[1];
  return {
    get count() { return items.length; },
    get sending() { return sending; },
    fits: (method, path, body) => (method === 'PATCH' && taskId(path) && body && Object.keys(body).join() === 'status')
      || (method === 'POST' && path === '/api/commits'),
    async load() { items = (await run('readonly', s => s.getAll())) || []; },
    async keep(method, path, body) {
      const item = { method, path, body, at: new Date().toISOString() };
      item.id = await run('readwrite', s => s.add(item));
      items.push(item);
      if (taskId(path)) { tick(S.st, taskId(path), body.status); S.I = index(S.st); }
      render();
      return { queued: true };
    },
    apply(st) { items.forEach(it => { if (taskId(it.path)) tick(st, taskId(it.path), it.body.status); }); },
    async flush() {
      if (sending || !items.length) return;
      sending = true;
      render();
      let sent = 0;
      const refused = [];
      try {
        for (const it of [...items]) {
          try { await api(it.method, it.path, it.body, { direct: true }); sent++; }
          catch (ex) {
            if (ex.offline) break;
            refused.push(ex.message);          // Ant turned it down (the task was deleted on the PC, say): let it go
          }
          await run('readwrite', s => s.delete(it.id));
          items = items.filter(x => x.id !== it.id);
        }
      } finally { sending = false; render(); }
      if (refused.length) toast(`${plural(refused.length, 'change')} couldn't be saved: ${refused[0]}`, 'error');
      else if (sent) toast(`Sent ${plural(sent, 'change')} to your PC`);
    },
  };
})();

function index(st) {
  const I = {
    goal: new Map(), ms: new Map(), task: new Map(), res: new Map(), commit: new Map(), taskEntry: new Map(), photo: new Map(),
    kids: new Map(), msBy: new Map(), tasksBy: new Map(), tasksByMs: new Map(), resBy: new Map(),
  };
  st.goals.forEach(g => { I.goal.set(g.id, g); push(I.kids, g.parent_id || 0, g); });
  st.milestones.forEach(m => { I.ms.set(m.id, m); push(I.msBy, m.goal_id, m); });
  st.tasks.forEach(t => {
    I.task.set(t.id, t); push(I.tasksBy, t.goal_id, t);
    if (t.milestone_id) push(I.tasksByMs, t.milestone_id, t);
  });
  st.resources.forEach(r => { I.res.set(r.id, r); push(I.resBy, r.goal_id, r); });
  st.commits.forEach(c => {
    I.commit.set(c.id, c);
    (c.photos || []).forEach((p, i) => I.photo.set(p.id, { p, c: c.id, i }));
    if (c.kind === 'task' && c.task_id && !I.taskEntry.has(c.task_id)) I.taskEntry.set(c.task_id, c);
  });
  return I;
}

function setState(st, changed) {
  const prev = S.st;
  S.st = st;
  S.I = index(st);
  applyLook(st.look);
  render();
  if (changed && prev) celebrate(prev, st);
  if (!prev && st.look.tour !== 'done' && LOCAL) setTimeout(() => Tour.start(), 700);   // first time in: show the guide
  if (!prev) setTimeout(buddyCheck, 900);
  if (!prev && openedFor) setTimeout(() => buddyDo(openedFor), 300);
}

const goalOf = id => S.I.goal.get(+id);
const kidsOf = id => S.I.kids.get(id) || [];
const chambersOf = id => S.I.msBy.get(id) || [];
const tasksOfMs = id => (S.I.tasksByMs.get(id) || []).filter(t => t.status !== 'dropped');
const rootOf = g => (g.parent_id ? rootOf(goalOf(g.parent_id)) : g);
const isOpen = g => g.status === 'active' || g.status === 'paused';
const treeIds = g => [g.id, ...kidsOf(g.id).flatMap(k => treeIds(k))];

function openGoals() {
  const out = [];
  const walk = (g, depth) => { if (isOpen(g)) { out.push([g, depth]); kidsOf(g.id).forEach(k => walk(k, depth + 1)); } };
  kidsOf(0).forEach(g => walk(g, 0));
  return out;
}

// ------------------------------------------------------------------ routing

// on a phone Today comes first, and Goals and Journal are tabs of their own
function parseRoute(h = location.hash) {
  const [a, b, c] = h.replace(/^#\/?/, '').split('/');
  if (a === 'today' || (!a && PHONE.matches)) return { view: 'today' };
  if (a === 'goals' || a === 'journal' || a === 'settings') return { view: PHONE.matches ? a : 'hill' };
  if (a === 'g' && /^\d+$/.test(b || '')) return { view: 'goal', id: +b, tab: TABS.includes(c) ? c : OLD_TABS[c] || 'path' };
  return { view: 'hill' };
}
window.addEventListener('hashchange', () => {
  const prev = S.route;
  S.route = parseRoute();
  S.enter = prev.view !== S.route.view || prev.id !== S.route.id;
  render();
  $('#main').scrollTop = 0;
});
const go = hash => { if (location.hash === hash) render(); else location.hash = hash; };

// ------------------------------------------------------------------ icons

const ICON = {
  ant: '<svg viewBox="0 0 32 32" class="ant-mark" aria-hidden="true"><g fill="currentColor"><ellipse cx="9" cy="17" rx="6" ry="4.3"/><ellipse cx="16.5" cy="17" rx="3" ry="2.4"/><circle cx="23" cy="16" r="3.4"/></g><g stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"><path d="M15 17l-3-6M15 17l-3 7M17 17l0-7M17 17l0 8M18 17l3-5M18 17l3 7M25 13.5l3-5M26 15l4-2"/></g></svg>',
  spark: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 1.5l1.6 4.2 4.4 1.3-4.4 1.4L8 14.5 6.4 8.4 2 7l4.4-1.3z" fill="currentColor"/></svg>',
  edit: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M3 13l1-3.5L11 2.5l2.5 2.5L6.5 12z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  down: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  left: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  plus: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M7 3L2.5 7.5 7 12M3 7.5h7a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><circle cx="8" cy="8" r="2.8" fill="currentColor"/><path d="M8 1.2v1.8M8 13v1.8M1.2 8H3M13 8h1.8M3.2 3.2l1.3 1.3M11.5 11.5l1.3 1.3M3.2 12.8l1.3-1.3M11.5 4.5l1.3-1.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  hill: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M1 13.5h14M2.6 13.5C4 8.5 5.6 4.5 8 4.5s4 4 5.4 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M8 4.5v4.2l-2.3 2.4M8 8.7l2.3 2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  flame: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8.3 1.2c.4 2.6 4.2 4.3 4.2 8a4.5 4.5 0 01-9 0c0-2 1.1-3.4 2.2-4.2-.1 1.4.4 2.5 1.4 2.9C6.8 5.6 7.4 3.2 8.3 1.2z" fill="currentColor"/></svg>',
  clock: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 4.6V8l2.4 1.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  more: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><circle cx="3.3" cy="8" r="1.5" fill="currentColor"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><circle cx="12.7" cy="8" r="1.5" fill="currentColor"/></svg>',
  trash: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M2.8 4.4h10.4M6.2 4.4V2.8h3.6v1.6M4.4 4.4l.7 9.2h5.8l.7-9.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  guide: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 15V2M8 3h4.6l1.6 1.8-1.6 1.8H8M8 8.2H3.4L1.8 10l1.6 1.8H8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  gear: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  next: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cube: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9zM2.6 5L8 8l5.4-3M8 8v6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  list: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M6 3.5h8M6 8h8M6 12.5h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="2.6" cy="3.5" r="1.2" fill="currentColor"/><circle cx="2.6" cy="8" r="1.2" fill="currentColor"/><circle cx="2.6" cy="12.5" r="1.2" fill="currentColor"/></svg>',
  relay: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4.6 12.6h6.9a2.9 2.9 0 00.3-5.8 4 4 0 00-7.6-.9A3.4 3.4 0 004.6 12.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  cloud: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4.6 12.6h6.9a2.9 2.9 0 00.3-5.8 4 4 0 00-7.6-.9A3.4 3.4 0 004.6 12.6zM2.5 2.5l11 11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bell: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4 11.2V7.4a4 4 0 018 0v3.8l1.2 1.4H2.8zM6.6 13.8a1.5 1.5 0 002.8 0" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  phone: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><rect x="4.2" y="1.6" width="7.6" height="12.8" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 12.1h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  camera: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M2 5.2h2.6L5.8 3.4h4.4l1.2 1.8H14v7.6H2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="8" cy="8.8" r="2.3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  pen: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M2.5 13.5h11M4 10.5l7-7 2 2-7 7H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  journal: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M3.5 2h8.2a1 1 0 011 1v10a1 1 0 01-1 1H3.5zM3.5 2v12M6 5.2h4.4M6 7.8h4.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  copy: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 10.6V3.6A1.1 1.1 0 014.1 2.5h7" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  cut: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><circle cx="4.3" cy="11.8" r="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11.7" cy="11.8" r="2.1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.7 10.2L12 2.2M10.3 10.2L4 2.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  paste: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M5.6 2.8H3.6a1 1 0 00-1 1v9.6a1 1 0 001 1h8.8a1 1 0 001-1V3.8a1 1 0 00-1-1h-2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><rect x="5.6" y="1.6" width="4.8" height="2.6" rx=".8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  flag: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M3.5 14.5V2.2M3.5 2.6h8.5l-2 3 2 3H3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bolt: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M9.2 1.2L3 9h4.3l-.6 5.8L13 7H8.6z" fill="currentColor"/></svg>',
  download: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 2v8.2M4.6 7l3.4 3.4L11.4 7M2.5 13.5h11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  book: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M1.8 3.4c2.1-1 4.2-1 6.2.6 2-1.6 4.1-1.6 6.2-.6v9.4c-2.1-1-4.2-1-6.2.6-2-1.6-4.1-1.6-6.2-.6zM8 4v9.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  side: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M5 2v12M5 6.5c0 2.5 6 1.5 6 4.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="11" cy="12" r="1.8" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.6 5.8v4.4L10.4 8z" fill="currentColor"/></svg>',
  doc: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M4 1.8h5.4L12.5 5v9.2H4zM9.2 1.8V5.2h3.3M6 8h4.6M6 10.6h4.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  tool: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M10.2 2.2a3.2 3.2 0 00-3.6 4.3L2.4 10.7a1.4 1.4 0 002 2l4.2-4.2a3.2 3.2 0 004.3-3.6l-1.9 1.9-1.8-.5-.5-1.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  cap: '<svg viewBox="0 0 16 16" class="i" aria-hidden="true"><path d="M8 3L1.2 6.2 8 9.4l6.8-3.2zM4 7.6v3.2c1.2 1.3 2.5 1.9 4 1.9s2.8-.6 4-1.9V7.6M14.8 6.2v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
};

const PACE = {
  on_track: ['good', '✓'], ready: ['good', '✓'], done: ['good', '✓'],
  tight: ['warn', '!'], no_time: ['warn', '!'],
  behind: ['crit', '▼'], overdue: ['crit', '▼'],
  no_target: ['neutral', '◷'], empty: ['neutral', '○'], paused: ['neutral', '‖'],
};

function paceHTML(g) {
  const p = g.stats.pace;
  const [cls, icon] = PACE[p.state] || ['neutral', '·'];
  let tip = `${g.hours_per_week} h/week.`;
  if (p.finish) tip += ` At ${fmtMin(g.stats.daily_min)} a day you finish around ${fmtDate(p.finish, true)}.`;
  if (g.target_date && p.need_hpw != null) tip += ` Your target, ${fmtDate(g.target_date, true)}, needs about ${p.need_hpw} h/week.`;
  if (p.state === 'empty') tip = 'No steps yet';
  if (p.state === 'no_time') tip = 'No hours left: side projects use them all';
  return `<span class="pace ${cls}" data-tip="${esc(tip)}"><i>${icon}</i>${esc(p.label)}</span>`;
}

const bar = (p, color) => `<span class="bar"><span style="width:${Math.max(0, Math.min(100, (p || 0) * 100))}%;background:${color}"></span></span>`;
const fmtNum = n => (Math.round((n || 0) * 100) / 100).toLocaleString();
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const ring = (p, inner = '', cls = '') => `<span class="xring${cls}" style="--p:${Math.max(0, Math.min(1, p || 0))}">${inner}</span>`;

// a goal's own mark: its emoji if it has one, otherwise a dot in its colour
const mark = g => (g.icon ? `<span class="gicon" aria-hidden="true">${esc(g.icon)}</span>` : `<span class="dot" style="background:${g.color}"></span>`);

// what a goal counts besides time, e.g. "120 / 300 pages", "14 problems"
const trackedHTML = g => (g.trackers || []).map(t => `<span class="trk"><b>${fmtNum(t.total)}</b>${t.target ? ` / ${fmtNum(t.target)}` : ''} ${esc(t.name)}${t.target ? bar(t.total / t.target, g.color) : ''}</span>`).join('');

// ------------------------------------------------------------------ appearance

// accent colours: all mid-light, so dark text on them stays readable
const ACCENTS = { amber: '#e8a54b', blue: '#5aa2f0', green: '#35b97f', pink: '#e86fa3', violet: '#a08ff2', coral: '#ef7d5b' };
// goal colours, in the order new goals get them (validated as distinct for colour-blind readers)
const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

function applyLook(look) {
  if (!look) return;
  const root = document.documentElement;
  root.dataset.theme = look.theme === 'dark' ? 'dark' : 'light';
  root.style.setProperty('--amber', ACCENTS[look.accent] || ACCENTS.amber);
  root.style.setProperty('--zoom', ((+look.size || 100) / 100).toString());
  const bar = document.querySelector('meta[name=theme-color]');      // the phone's status bar
  if (bar) bar.content = look.theme === 'dark' ? '#1b1611' : '#f1e8d6';
  try { localStorage.setItem('ant-look', JSON.stringify(look)); } catch {}
}
// apply the last look straight away, so the page doesn't flash the default theme while loading
try { applyLook(JSON.parse(localStorage.getItem('ant-look'))); } catch {}

// ------------------------------------------------------------------ render

let enterT;

function render() {
  if (!S.st || document.body.classList.contains('pairing')) return;
  if (S.route.view === 'goal' && !goalOf(S.route.id)) { if (PHONE.matches) Phone.lost(); else location.hash = '#/hill'; return; }
  if (PHONE.matches) { Phone.render(); return; }      // phone.js: an iPhone app of its own
  const main = $('#main');
  const y = main.scrollTop;
  if (S.enter && !REDUCED) {           // fade the new page in once, on navigation only
    S.enter = false;
    main.classList.remove('enter');
    void main.offsetWidth;
    main.classList.add('enter');
    clearTimeout(enterT);
    enterT = setTimeout(() => main.classList.remove('enter'), 500);
  }
  $('#side').innerHTML = renderSide();
  const view = S.route.view;
  renderOffline();
  parkPage();
  main.innerHTML = view === 'goals' ? '' : `<div class="page${view === 'goal' ? ' wide' : ''}">${view === 'today' ? renderToday() : view === 'goal' ? renderGoal(goalOf(S.route.id)) : renderHill()}</div>`;
  mountHill();
  mount3d();
  mountPage();
  main.scrollTop = y;
  document.title = view === 'goal' ? `${goalOf(S.route.id).title} · Ant` : view === 'today' ? 'Today · Ant' : 'Ant';
}

// on a phone: the PC can't be reached, or changes are waiting to be sent
function renderOffline() {
  const waiting = Outbox.count ? plural(Outbox.count, 'change') + ' waiting' : '';
  $('#offline').innerHTML = S.offline
    ? `${ICON.cloud}<span>Can't reach your PC · ${waiting || `Ant as of ${new Date(S.offline).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`}</span>`
    : waiting ? `${Outbox.sending ? '<span class="spin" aria-hidden="true"></span>' : ICON.cloud}<span>${Outbox.sending ? 'Sending to your PC' : waiting}</span>` : '';
  $('#offline').hidden = !S.offline && !waiting;
}
// the window got wider or narrower than a phone: the Goals and Journal tabs only exist on a phone
PHONE.addEventListener('change', () => {
  Phone.reset();
  closeCtx();
  if (!PHONE.matches && /^#\/(goals|journal|settings)/.test(location.hash)) location.hash = '#/hill';
  else { S.route = parseRoute(); render(); }
});

// ---------------------------------------------------------------- sidebar

function renderSide() {
  const xp = S.st.xp;
  const open = todayItems().filter(x => !x.done).length;
  const roots = kidsOf(0);
  const active = roots.filter(g => g.status === 'active');
  const group = (label, list) => list.length ? `<div class="side-head">${label}</div>${list.map(g => treeItem(g, 0)).join('')}` : '';
  const nav = (hash, icon, label, on, extra = '') => `<a class="nav-item${on ? ' on' : ''}" role="link" tabindex="0" data-href="${hash}">${icon}<span>${label}</span>${extra}</a>`;
  return `
    <a class="brand" role="link" tabindex="0" data-href="#/hill"><img class="brand-logo" src="favicon.svg" alt="" width="28" height="28"><span>ant</span></a>
    <a class="xp-mini" role="link" tabindex="0" data-href="#/today" data-tip="Daily goal">
      ${ring(xp.today / xp.goal, '', ' sm')}<span><b>${xp.today}</b> / ${xp.goal} XP</span>
      <span class="streak${S.st.streak ? '' : ' off'}">${ICON.flame}${S.st.streak}</span></a>
    <nav class="nav">
      ${nav('#/hill', ICON.hill, 'Colony', S.route.view === 'hill')}
      ${nav('#/today', ICON.sun, 'Today', S.route.view === 'today', open ? `<span class="count" data-tip="Tasks left today">${open}</span>` : '')}
    </nav>
    <div class="side-head">Goals<button class="icon-btn" data-act="new-goal" data-tip="New goal (N)" aria-label="New goal">${ICON.plus}</button></div>
    <div class="tree">${active.map(g => treeItem(g, 0)).join('') }
      ${group('Paused', roots.filter(g => g.status === 'paused'))}
      ${group('Finished', roots.filter(g => g.status === 'done' || g.status === 'archived'))}</div>
    <div class="side-foot">
      <button class="btn block" data-act="entry">${ICON.camera} Add to journal <kbd>J</kbd></button>
      <div class="foot-links">
        <button class="link" data-act="settings">${ICON.gear} Settings${S.st.ai.configured ? '' : '<i class="dot-s" data-tip="Add a free Gemini key for AI help"></i>'}</button>
        <button class="link" data-act="tour">${ICON.guide} Guide</button>
        <button class="link" data-act="export" data-tip="Download everything as a file">Export</button>
      </div>
    </div>`;
}

function treeItem(g, depth) {
  const kids = kidsOf(g.id).filter(isOpen);
  const on = S.route.view === 'goal' && S.route.id === g.id;
  return `<a class="tree-item${on ? ' on' : ''}" role="link" tabindex="0" data-href="#/g/${g.id}" style="--d:${depth}">${mark(g)}<span class="t">${esc(g.title)}</span></a>
    ${kids.map(k => treeItem(k, depth + 1)).join('')}`;
}

// ---------------------------------------------------------------- colony (home)

function renderHill() {
  const st = S.st;
  const roots = kidsOf(0).filter(g => g.status !== 'archived');
  if (!roots.length) {
    return `
      <header class="head"><div><h1>Your colony</h1></div></header>
      <section class="hill-wrap" data-hill></section>
      <div class="empty">
        <h2>Start with one goal</h2>
        <div class="row"><button class="btn primary" data-act="new-goal">${ICON.plus} New goal</button><button class="btn" data-act="load-sample">Try a sample</button></div>
      </div>`;
  }
  const open = roots.filter(isOpen), closed = roots.filter(g => !isOpen(g));
  const weekMin = st.goals.reduce((a, g) => a + g.stats.minutes_week, 0);
  const bits = [`Level ${st.xp.level}`, `${plural(open.length, 'goal')} going`, `${fmtH(weekMin)} this week`];
  if (st.streak > 1) bits.push(`${st.streak} days in a row`);
  return `
    <header class="head">
      <div><h1>Your colony</h1><p class="sub">${bits.join(' · ')}</p></div>
      <button class="btn" data-act="new-goal">${ICON.plus} New goal</button>
    </header>
    ${homeNext()}
    <section class="hill-wrap" data-hill></section>
    ${open.length ? `<section class="section"><h2>Goals</h2><div class="gcards">${open.map(goalCard).join('')}</div></section>` : ''}
    ${closed.length ? `<section class="section"><h2>Finished</h2><div class="gcards">${closed.map(goalCard).join('')}</div></section>` : ''}`;
}

function goalCard(g) {
  const st = g.stats;
  const cur = st.current_milestone_id ? S.I.ms.get(st.current_milestone_id) : null;
  const kids = kidsOf(g.id).filter(isOpen);
  const line = !isOpen(g) ? `Finished ${fmtDate(g.finished_at)}` : cur ? `Now: ${esc(cur.title)}` : chambersOf(g.id).length ? 'Every step is done' : 'No steps yet: open it to plan them';
  return `<a class="gcard" role="link" tabindex="0" data-href="#/g/${g.id}" style="--c:${g.color}">
      <span class="gc-top">${mark(g)}<b>${esc(g.title)}</b></span>
      <span class="gc-now">${line}${kids.length ? ` · ${plural(kids.length, 'side project')}` : ''}</span>
      <span class="gc-foot">${bar(st.progress, g.color)}<span class="gc-pct">${pct(st.progress)}</span>${isOpen(g) ? paceHTML(g) : ''}</span>
    </a>`;
}

function colonyData() {
  const line = g => {
    const ms = chambersOf(g.id);
    const cur = g.stats.current_milestone_id;
    return {
      id: g.id, title: g.icon ? `${g.icon} ${g.title}` : g.title, color: g.color, status: g.status, progress: g.stats.progress,
      ants: Math.min(6, g.stats.commits_week),
      chambers: ms.map(m => ({
        id: m.id,
        state: m.status === 'done' ? 'done' : (m.id === cur && g.status === 'active' ? 'current' : 'todo'),
        tip: `${m.title} · ${m.status === 'done' ? 'done ' + fmtDate(m.done_at) : `${m.stats.tasks_done}/${m.stats.tasks_total} tasks`}`,
      })),
    };
  };
  return kidsOf(0).filter(g => g.status !== 'archived').map(g => {
    const ms = chambersOf(g.id);
    const L = line(g);
    L.branches = kidsOf(g.id).filter(b => b.status !== 'archived').map(b => ({
      ...line(b),
      forkIdx: ms.findIndex(m => m.id === b.fork_milestone_id),
      mergeIdx: ms.findIndex(m => m.id === b.merge_milestone_id),
    }));
    return L;
  });
}

function mountHill() {
  const box = $('[data-hill]');
  if (!box) return;
  const st = S.st;
  const todayMin = st.goals.reduce((a, g) => a + g.stats.minutes_today, 0);
  box.innerHTML = Hill.colony(colonyData(), Math.max(320, box.clientWidth), {
    reduced: REDUCED, minHeight: 300, level: st.xp.level,
    surfaceAnts: st.xp.today ? 2 : st.streak ? 1 : 0, shaftAnts: todayMin ? 2 : 0,
  });
  Live.mount(box);
}
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(mountHill, 120); });

// ---------------------------------------------------------------- today

// today's list: tasks carried over from earlier days first, then the ones planned for today, then what you finished
function todayItems() {
  const st = S.st;
  const items = (st.schedule[st.today] || [])
    .map(e => ({ task: S.I.task.get(e.task_id), goal: goalOf(e.goal_id), minutes: e.minutes, of: e.of, carried: !!e.carried, done: false }))
    .filter(x => x.task && x.goal);
  items.sort((a, b) => b.carried - a.carried);
  for (const id of st.done_today) {
    const t = S.I.task.get(id);
    if (t && !items.some(x => x.task.id === id)) items.push({ task: t, goal: goalOf(t.goal_id), minutes: t.est_min, of: t.est_min, done: true });
  }
  return items.filter(x => x.task && x.goal);
}

// the one task to do next: today's list first, otherwise the current step of any active goal
function nextUp() {
  const today = todayItems().filter(x => !x.done && !S.skip.has(x.task.id));
  if (today.length) return today[0].task;
  for (const [g] of openGoals()) {
    if (g.status !== 'active') continue;
    const ms = chambersOf(g.id);
    const ordered = [...ms.filter(m => m.id === g.stats.current_milestone_id), ...ms.filter(m => m.status !== 'done' && m.id !== g.stats.current_milestone_id)];
    for (const m of ordered) {
      const t = tasksOfMs(m.id).find(t => t.status === 'todo' && !S.skip.has(t.id));
      if (t) return t;
    }
  }
  return null;
}

const entriesWord = n => (n === 1 ? '1 entry' : `${n} entries`);
const carryWord = d => { const n = daysBetween(d, S.st.today); return n === 1 ? 'from yesterday' : n < 7 ? `from ${WD[dateOf(d).getDay()]}` : `from ${fmtDate(d)}`; };

// the one place to type a new task: it goes on today's list, into the goal's current step
function quickAdd(compact) {
  const goals = openGoals().filter(([g]) => g.status === 'active');
  if (!goals.length) return '';
  const nxt = nextUp();
  const sel = goals.some(([g]) => g.id === S.qaGoal) ? S.qaGoal : nxt && goals.some(([g]) => g.id === nxt.goal_id) ? nxt.goal_id : goals[0][0].id;
  return `<form class="quick-add${compact ? ' compact' : ''}" data-form="quick-task">
      <span class="qa-plus" aria-hidden="true">${ICON.plus}</span>
      <input name="title" placeholder="Add a task for today…" autocomplete="off" aria-label="New task for today" maxlength="200">
      <select name="goal" aria-label="Goal it belongs to">${goals.map(([g, depth]) => `<option value="${g.id}"${g.id === sel ? ' selected' : ''}>${depth ? '↳ ' : ''}${esc(g.icon ? g.icon + ' ' : '')}${esc(g.title)}</option>`).join('')}</select>
      <label class="qa-min"><input name="est" type="number" min="5" max="600" step="5" value="30" aria-label="Minutes"><span>min</span></label>
      <button class="btn primary">Add</button>
    </form>`;
}

// on the colony page: the one thing to do next, and the box to add a task
function homeNext() {
  const t = nextUp();
  const qa = quickAdd(true);
  if (!t) {
    return qa ? `<section class="home-next quiet"><div class="hn-main"><span class="hn-k">Next up</span><b class="hn-t">Nothing planned right now</b></div></section>${qa}` : '';
  }
  const g = goalOf(t.goal_id);
  const m = t.milestone_id ? S.I.ms.get(t.milestone_id) : null;
  return `<section class="home-next" style="--c:${g.color}">
      <div class="hn-main"><span class="hn-k">Next up</span>
        <b class="hn-t">${esc(t.title)}</b>
        <span class="hn-m"><a role="link" tabindex="0" data-href="#/g/${g.id}">${mark(g)}${esc(g.title)}</a>${m ? `<span>· ${esc(m.title)}</span>` : ''}<span>· ${fmtMin(t.est_min)}</span></span></div>
      <div class="hn-a"><button class="btn primary big" data-act="next-done" data-id="${t.id}">${ICON.check} Done</button>
        <a class="btn big" role="link" tabindex="0" data-href="#/today">Today's list</a></div>
    </section>${qa}`;
}

function xpCard() {
  const xp = S.st.xp, streak = S.st.streak;
  const met = xp.today >= xp.goal;
  const lvlP = (xp.total - xp.floor) / Math.max(1, xp.next - xp.floor);
  const top = Math.max(xp.goal, ...xp.week.map(d => d.xp));
  const week = xp.week.map(d => {
    const h = Math.round((d.xp / top) * 40);         // bar height in px; the tallest day fills the 40 px track
    const lbl = d.day === S.st.today ? 'Today' : WD[dateOf(d.day).getDay()];
    return `<span class="wk${d.xp >= xp.goal ? ' met' : ''}" data-tip="${esc(`${lbl}: ${d.xp} XP${d.xp >= xp.goal ? ', goal met' : ''}`)}"><i style="height:${Math.max(d.xp ? 3 : 0, h)}px"></i><em>${lbl.charAt(0)}</em></span>`;
  }).join('');
  return `<section class="xp-card">
      <div class="xp-goal">${ring(xp.today / xp.goal, `<b>${xp.today}</b><small>of ${xp.goal}</small>`, ' lg')}
        <div><b>Daily goal</b><span>${met ? 'Reached' : `${xp.goal - xp.today} XP to go`}</span></div></div>
      <div class="xp-stat"><span class="xp-flame${streak ? '' : ' off'}">${ICON.flame}</span>
        <div><b>${streak ? `${plural(streak, 'day')} in a row` : 'No streak yet'}</b></div></div>
      <div class="xp-lvl"><b>Level ${xp.level}</b><span>${xp.total} XP · ${xp.next - xp.total} to level ${xp.level + 1}</span>${bar(lvlP, 'var(--amber)')}</div>
      <div class="xp-week" aria-label="Points over the last 7 days">${week}</div>
    </section>`;
}

function nextCard() {
  // just finished something from here: offer to document it before moving on
  if (S.justDone) {
    const t = S.I.task.get(S.justDone);
    const c = t && S.I.taskEntry.get(t.id);
    if (t && t.status === 'done' && c && !c.doc) {
      const g = goalOf(t.goal_id);
      return `<section class="next done" style="--c:${g.color}">
          <div class="next-k">${ICON.check} Done: ${esc(t.title)}</div>
          <h2 class="next-t">How did it go?</h2>
          <div class="next-m"><span>${ICON.bolt}+15 XP</span></div>
          <div class="next-a"><button class="btn primary big" data-act="doc-task" data-id="${t.id}">${ICON.camera} Document it</button>
            <button class="btn ghost big" data-act="next-continue">Next task ${ICON.next}</button></div>
        </section>`;
    }
    S.justDone = null;
  }
  const t = nextUp();
  if (!t) {
    const any = S.st.goals.some(isOpen);
    return `<section class="next quiet">
        <div class="next-k">Next up</div>
        <h2 class="next-t">${any ? 'Nothing left on your list' : 'No goals yet'}</h2>
        <div class="next-a">${any ? `<button class="btn primary" data-act="entry">${ICON.camera} Add to journal</button>` : `<button class="btn primary" data-act="new-goal">${ICON.plus} New goal</button><button class="btn" data-act="load-sample">Try a sample</button>`}</div>
      </section>`;
  }
  const g = goalOf(t.goal_id);
  const m = t.milestone_id ? S.I.ms.get(t.milestone_id) : null;
  const left = m ? tasksOfMs(m.id).filter(x => x.status === 'todo').length : 0;
  const item = todayItems().find(x => x.task.id === t.id);
  return `<section class="next" style="--c:${g.color}">
      <div class="next-k"><span class="next-label">Next up</span><a role="link" tabindex="0" data-href="#/g/${g.id}">${mark(g)}${esc(g.title)}</a>${m ? `<span>· ${esc(m.title)}</span>` : ''}
        ${item && item.carried && t.planned_for ? `<span class="carry">${carryWord(t.planned_for)}</span>` : ''}</div>
      <h2 class="next-t">${esc(t.title)}</h2>
      <div class="next-m"><span>${ICON.clock}${fmtMin(t.est_min)}</span><span>${ICON.bolt}+10 XP</span>${left > 1 ? `<span>${left - 1} more in this step</span>` : left === 1 && m ? '<span>Last task of this step: +25 XP</span>' : ''}</div>
      <div class="next-a">
        <button class="btn primary big" data-act="next-done" data-id="${t.id}">${ICON.check} Done</button>
        <button class="btn ghost big" data-act="next-skip" data-id="${t.id}">Skip for now</button>
        ${item && item.minutes >= item.of ? `<button class="btn ghost big" data-act="task-tomorrow" data-id="${t.id}">Tomorrow</button>` : ''}
      </div>
    </section>`;
}

function renderToday() {
  const st = S.st;
  const nxt = S.justDone ? null : nextUp();
  const all = todayItems();
  const open = all.filter(x => !x.done && (!nxt || x.task.id !== nxt.id));
  const done = all.filter(x => x.done);
  const days = [];
  for (let i = 1; i <= 6; i++) {
    const day = addDays(st.today, i);
    const list = (st.schedule[day] || []).map(e => ({ t: S.I.task.get(e.task_id), g: goalOf(e.goal_id), m: e.minutes })).filter(x => x.t && x.g);
    days.push(`<details class="day"><summary>${ICON.down}<b>${fmtDay(day)}</b><span>${list.length ? `${plural(list.length, 'task')} · ${fmtMin(list.reduce((a, x) => a + x.m, 0))}` : 'free'}</span></summary>
      ${list.map(x => `<div class="day-t">${mark(x.g)}<a class="t" role="link" tabindex="0" data-href="#/g/${x.g.id}">${esc(x.t.title)}</a><span class="dg">${esc(x.g.title)}</span><span class="num">${fmtMin(x.m)}</span>
        <button class="link" data-act="task-today" data-id="${x.t.id}">Do today</button></div>`).join('')}</details>`);
  }
  return `
    <header class="head">
      <div><h1>Today</h1><p class="sub">${longDay(st.today)}</p></div>
      <button class="btn" data-act="entry">${ICON.camera} Add to journal</button>
    </header>
    ${quickAdd()}
    <div class="today-grid">
      <div class="today-main">
        ${nextCard()}
        ${open.length ? `<section class="section"><h2>Also on your list</h2>
          <div class="list">${open.map(x => taskRow(x.task, { chunk: x, goal: true, today: true })).join('')}</div></section>` : ''}
        ${done.length ? `<section class="section"><details class="fold"><summary>${ICON.down}<h2>Done today</h2><span class="count">${done.length}</span></summary>
          <div class="list">${done.map(x => taskRow(x.task, { goal: true })).join('')}</div></details></section>` : ''}
        ${st.goals.some(isOpen) ? `<section class="section"><details class="fold"><summary>${ICON.down}<h2>Coming up</h2></summary><div class="days">${days.join('')}</div></details></section>` : ''}
      </div>
      <aside class="today-side">${xpCard()}</aside>
    </div>`;
}

// ---------------------------------------------------------------- rows

function taskRow(t, o = {}) {
  const done = t.status === 'done';
  const g = o.goal ? goalOf(t.goal_id) : null;
  const entry = done ? S.I.taskEntry.get(t.id) : null;
  let meta = '';
  if (o.chunk) meta = o.chunk.done ? '' : o.chunk.minutes < o.chunk.of ? `${fmtMin(o.chunk.minutes)} of ${fmtMin(o.chunk.of)}` : fmtMin(o.chunk.of);
  else if (!done) meta = fmtMin(t.est_min) + (t.span && t.span.start ? ` · ${fmtDay(t.span.start)}` : '');
  const late = !done && t.due && t.span && t.span.end && t.span.end > t.due;
  const carried = o.chunk && o.chunk.carried && t.planned_for
    ? `<span class="carry" data-tip="${esc(`Planned for ${longDay(t.planned_for)}`)}">${carryWord(t.planned_for)}</span>` : '';
  const doc = entry ? `<button class="icon-btn doc${entry.doc ? ' has' : ''}" data-act="doc-task" data-id="${t.id}" aria-label="${entry.doc ? 'Open journal entry' : 'Document it'}" data-tip="${entry.doc ? 'Open journal entry' : 'Document it'}">${entry.doc ? ICON.journal : ICON.camera}</button>` : '';
  const later = o.today && !done ? `<button class="icon-btn" data-act="task-tomorrow" data-id="${t.id}" aria-label="Move to tomorrow" data-tip="Tomorrow">${ICON.right}</button>` : '';
  return `<div class="task${done ? ' done' : ''}"${g ? ` style="--c:${g.color}"` : ''}>
      <button class="check" data-act="toggle-task" data-id="${t.id}" aria-label="${done ? 'Mark not done' : 'Mark done'}">${ICON.check}</button>
      <span class="tt">${esc(t.title)}</span>
      ${carried}
      ${g ? `<a class="tgoal" role="link" tabindex="0" data-href="#/g/${g.id}">${mark(g)}${esc(g.title)}</a>` : ''}
      ${late ? `<span class="late" data-tip="Due ${fmtDate(t.due)}">late</span>` : ''}
      <span class="tmeta">${meta}</span>
      ${doc}
      ${o.noTools ? '' : `<span class="tools">${later}${o.chunk || done ? '' : `<button class="icon-btn" data-act="task-move" data-id="${t.id}" data-dir="-1" aria-label="Move up">${ICON.up}</button>
        <button class="icon-btn" data-act="task-move" data-id="${t.id}" data-dir="1" aria-label="Move down">${ICON.down}</button>`}
        <button class="icon-btn" data-act="edit-task" data-id="${t.id}" aria-label="Edit task" data-tip="Edit or delete">${ICON.edit}</button></span>`}
    </div>`;
}

// ---------------------------------------------------------------- goal page

function renderGoal(g) {
  const st = g.stats;
  const parent = g.parent_id ? goalOf(g.parent_id) : null;
  const tab = S.route.tab || 'path';
  const open = isOpen(g);
  const item = (act, icon, label, cls = '', extra = '') => `<button class="menu-i${cls}" role="menuitem" data-act="${act}" data-id="${g.id}"${extra}>${icon}${label}</button>`;
  const menu = [];
  if (open) menu.push(item('plan', ICON.spark, chambersOf(g.id).length ? 'Add more steps' : 'Plan steps'));
  if (open && !parent) menu.push(item('branch', ICON.side, 'Start a side project'));
  const has3d = g.kind === 'project' || g.has_scene || g.page || tab === '3d';
  if (!has3d) menu.push(`<a class="menu-i" role="menuitem" tabindex="0" data-href="#/g/${g.id}/3d">${ICON.cube}3D model</a>`);
  menu.push(item('edit-goal', ICON.edit, 'Edit goal'));
  if (open && !parent) menu.push(item('finish-goal', ICON.check, 'Mark goal finished'));
  if (!open && g.status !== 'merged') menu.push(item('reopen-goal', ICON.back, 'Reopen goal'));
  menu.push('<hr>', item('delete-goal', ICON.trash, 'Delete goal', ' danger'));
  const ids = new Set(treeIds(g));
  const nDoc = S.st.commits.filter(c => ids.has(c.goal_id) && c.doc).length;
  const nRes = (S.I.resBy.get(g.id) || []).length;
  const n = k => (k ? ` <span class="tab-n">${k}</span>` : '');
  const tabs = [['path', 'Path'], ['journal', `Journal${n(nDoc)}`], ['story', 'Story'], ...(has3d ? [['3d', '3D']] : []), ['resources', `Resources${n(nRes)}`]];
  const state = { paused: 'Paused', done: 'Finished', merged: 'Finished', archived: 'Archived' }[g.status];
  const body = { journal: renderJournal, story: renderStory, '3d': render3d, resources: renderResources }[tab] || renderPath;
  return `
    ${parent ? `<div class="banner"><span>Side project of <a role="link" tabindex="0" data-href="#/g/${parent.id}">${esc(parent.title)}</a>${g.status === 'merged' ? `, finished ${fmtDate(g.finished_at)}` : ''}</span>
      <span class="banner-act"><a class="btn sm" role="link" tabindex="0" data-href="#/g/${parent.id}">${ICON.back} Back</a>${open ? `<button class="btn sm primary" data-act="merge" data-id="${g.id}">${ICON.check} Finish & go back</button>` : ''}</span></div>` : ''}
    <header class="goal-head">
      <div class="gh-top">
        <h1>${g.icon ? `<span class="gicon">${esc(g.icon)}</span>` : ''}${esc(g.title)}</h1>
        <div class="gh-actions">
          <button class="btn" data-act="entry" data-goal="${g.id}">${ICON.camera} Add to journal</button>
          <div class="menu-wrap"><button class="btn icon" data-act="menu" aria-label="More actions" aria-haspopup="menu" data-tip="More">${ICON.more}</button><div class="menu" role="menu">${menu.join('')}</div></div>
        </div>
      </div>
      ${g.why ? `<p class="sub">${esc(g.why)}</p>` : ''}
      <div class="gh-prog">${bar(st.progress, g.color)}<span class="gh-pct">${pct(st.progress)}</span>${open ? paceHTML(g) : `<span class="state">${state}</span>`}</div>
      ${g.trackers && g.trackers.length ? `<div class="trks">${trackedHTML(g)}</div>` : ''}
    </header>
    <nav class="tabs" aria-label="Goal sections">${tabs.map(([k, l]) => `<a class="tab${tab === k ? ' on' : ''}" role="link" tabindex="0" data-href="#/g/${g.id}${k === 'path' ? '' : '/' + k}"${tab === k ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
    ${body(g)}`;
}

// path tab: the steps as a winding trail of stops; the chosen stop's tasks on the right
const PATH = { row: 92, sideRow: 64, x0: 58, amp: 30, top: 40 };

function renderPath(g, phone) {
  const ms = chambersOf(g.id);
  const sides = kidsOf(g.id).filter(k => k.status !== 'archived');
  const sideAt = new Map();
  sides.forEach(b => push(sideAt, ms.some(m => m.id === b.fork_milestone_id) ? b.fork_milestone_id : 0, b));
  if (!ms.length) return emptyPath(g) + (sides.length ? `<div class="path-sides">${sides.map(b => sideStop(b, 0, 0, true)).join('')}</div>` : '');
  const selId = selectedMs(g);
  const cur = g.stats.current_milestone_id;
  const pts = [];          // centres of the main stops, for the trail
  const stops = [];
  let y = PATH.top, k = 0;
  const xAt = i => PATH.x0 + PATH.amp * Math.sin(i * 1.15);
  (sideAt.get(0) || []).forEach(b => { stops.push(sideStop(b, xAt(0) + 44, y - 4)); y += PATH.sideRow; });
  let curIdx = -1;
  ms.forEach((m, i) => {
    const state = m.status === 'done' ? 'done' : m.id === cur && g.status === 'active' ? 'now' : 'todo';
    if (state === 'now') curIdx = k;
    const x = xAt(k);
    pts.push([x, y]);
    const s = m.stats;
    const meta = state === 'done' ? `done ${fmtDate(m.done_at)}` : s.tasks_total ? `${s.tasks_done} of ${s.tasks_total} tasks` : 'no tasks yet';
    stops.push(`<button class="stop ${state}${m.id === selId && !phone ? ' sel' : ''}" style="left:${x}px;top:${y}px" data-act="select-ms" data-goal="${g.id}" data-id="${m.id}"${m.id === selId ? ' aria-current="step"' : ''}>
        <span class="stop-dot">${state === 'done' ? ICON.check : i + 1}</span>
        <span class="stop-l"><b>${esc(m.title)}</b><small>${state === 'now' ? '<em>You are here</em> · ' : ''}${meta}</small></span></button>`);
    y += PATH.row + (state === 'now' ? 14 : 0);
    k++;
    (sideAt.get(m.id) || []).forEach(b => { stops.push(sideStop(b, x + 46, y - PATH.row / 2 + 8)); y += PATH.sideRow - 24; });
  });
  const allDone = ms.every(m => m.status === 'done');
  const ex = xAt(k);
  pts.push([ex, y]);
  stops.push(`<div class="stop end${allDone ? ' done' : ''}" style="left:${ex}px;top:${y}px"><span class="stop-dot">${ICON.flag}</span>
      <span class="stop-l"><b>${allDone ? 'Every step done' : 'Finish'}</b><small>${allDone && isOpen(g) && !g.parent_id ? '<button class="link" data-act="finish-goal" data-id="' + g.id + '">Mark the goal finished</button>' : plural(ms.length - g.stats.ms_done, 'step') + ' to go'}</small></span></div>`);
  const height = y + 56;
  // trail: smooth curve through the stops; solid up to where you are, dashed after
  const seg = (a, b) => `C${a[0]},${(a[1] + b[1]) / 2} ${b[0]},${(a[1] + b[1]) / 2} ${b[0]},${b[1]}`;
  const split = curIdx >= 0 ? curIdx : allDone ? pts.length - 1 : 0;
  let walked = `M${pts[0][0]},${pts[0][1]}`, ahead = `M${pts[split][0]},${pts[split][1]}`;
  for (let i = 1; i < pts.length; i++) {
    if (i <= split) walked += seg(pts[i - 1], pts[i]);
    else ahead += seg(pts[i - 1], pts[i]);
  }
  const trail = `<div class="path" style="--c:${g.color};height:${height}px">
        <svg class="trail" width="100%" height="${height}" aria-hidden="true">${split > 0 ? `<path d="${walked}" class="walked"/>` : ''}<path d="${ahead}" class="ahead"/></svg>
        ${stops.join('')}
      </div>`;
  if (phone) return trail;      // a phone opens each step as a sheet
  const loose = (S.I.tasksBy.get(g.id) || []).filter(t => !t.milestone_id && t.status !== 'dropped');
  return `<div class="path-layout">
      ${trail}
      <div class="step-col">
        ${stepPanel(g, S.I.ms.get(selId))}
        ${loose.length ? `<section class="panel"><h3>Other tasks</h3>${loose.map(t => taskRow(t)).join('')}</section>` : ''}
        ${isOpen(g) ? `<div class="path-more"><button class="link" data-act="add-ms" data-goal="${g.id}">${ICON.plus} Add a step</button><button class="link" data-act="plan" data-id="${g.id}">${ICON.spark} Plan more steps</button></div>` : ''}
      </div>
    </div>`;
}

function sideStop(b, x, y, flat) {
  return `<a class="stop side${b.status === 'merged' ? ' done' : ''}"${flat ? '' : ` style="left:${x}px;top:${y}px"`} role="link" tabindex="0" data-href="#/g/${b.id}" data-tip="Side project">
      <span class="stop-dot">${b.icon ? esc(b.icon) : ICON.side}</span><span class="stop-l"><b>${esc(b.title)}</b><small>side project · ${b.status === 'merged' ? 'finished' : pct(b.stats.progress)}</small></span></a>`;
}

function selectedMs(g) {
  const ms = chambersOf(g.id);
  const sel = S.sel[g.id];
  if (sel && ms.some(m => m.id === sel)) return sel;
  return g.stats.current_milestone_id || (ms.length ? ms[ms.length - 1].id : null);
}

function emptyPath(g) {
  return `<div class="empty plan-empty">
      <h2>Plan the way</h2>
      <div class="plan-cards">
        <button class="plan-card" data-act="plan" data-id="${g.id}" data-mode="describe">${ICON.spark}<b>Describe it</b></button>
        <button class="plan-card" data-act="plan" data-id="${g.id}" data-mode="paste">${ICON.copy}<b>Paste a plan</b></button>
        <button class="plan-card" data-act="plan" data-id="${g.id}" data-mode="starter">${ICON.flag}<b>Starter plan</b></button>
      </div>
      <button class="link" data-act="add-ms" data-goal="${g.id}">or add a step yourself</button>
    </div>`;
}

function stepPanel(g, m) {
  const ms = chambersOf(g.id);
  const idx = ms.findIndex(x => x.id === m.id);
  const tasks = tasksOfMs(m.id);
  const state = m.status === 'done' ? ['done', 'Done'] : m.id === g.stats.current_milestone_id ? ['now', 'You are here'] : ['later', 'Later'];
  const stepEntry = m.status === 'done' ? S.st.commits.find(c => c.kind === 'milestone' && c.milestone_id === m.id) : null;
  return `<section class="panel chamber" style="--c:${g.color}">
      <div class="ch-kicker"><span>Step ${idx + 1} of ${ms.length} · <span class="st-${state[0]}">${state[1]}</span></span>
        <span class="tools">
          <button class="icon-btn" data-act="ms-move" data-id="${m.id}" data-dir="-1" aria-label="Move step up" data-tip="Move up">${ICON.up}</button>
          <button class="icon-btn" data-act="ms-move" data-id="${m.id}" data-dir="1" aria-label="Move step down" data-tip="Move down">${ICON.down}</button>
          <button class="icon-btn" data-act="edit-ms" data-id="${m.id}" aria-label="Edit step" data-tip="Rename or delete">${ICON.edit}</button>
        </span></div>
      <h2>${esc(m.title)}</h2>
      ${m.detail ? `<p class="ch-detail">${esc(m.detail)}</p>` : ''}
      <div class="tasks">${tasks.map(t => taskRow(t)).join('') }</div>
      <form class="add-task" data-form="add-task" data-goal="${g.id}" data-ms="${m.id}">
        <span class="at-plus">${ICON.plus}</span>
        <input name="title" placeholder="Add a task to this step…" autocomplete="off" required>
        <input name="est" type="number" min="5" step="5" value="30" aria-label="Minutes" data-tip="Minutes">
        <button class="btn sm">Add</button>
      </form>
      <div class="ch-foot">
        ${m.status === 'done'
          ? `<button class="link" data-act="ms-done" data-id="${m.id}" data-v="todo">Reopen step</button>
             ${stepEntry ? `<button class="link" data-act="doc-entry" data-id="${stepEntry.id}">${ICON.camera} ${stepEntry.doc ? 'Step write-up' : 'Show what you made (+15 XP)'}</button>` : ''}`
          : `<button class="link" data-act="ms-done" data-id="${m.id}" data-v="done">${ICON.check} Mark step done</button>`}
        ${isOpen(g) ? `<button class="link" data-act="entry" data-goal="${g.id}" data-ms="${m.id}">${ICON.camera} Add to journal</button>` : ''}
      </div>
    </section>`;
}

// resources tab: each book, course or video as a card with its progress
const RES_LABEL = { book: 'Book', course: 'Course', video: 'Video', article: 'Article', tool: 'Tool', other: 'Other' };
const RES_ICON = { book: 'book', course: 'cap', video: 'play', article: 'doc', tool: 'tool', other: 'spark' };

function resCard(r) {
  const known = r.total > 0;
  const unit = esc(r.unit || 'units');
  const m = r.milestone_id ? S.I.ms.get(r.milestone_id) : null;
  const done = r.status === 'done';
  const link = r.url ? `data-url="${esc(r.url)}" role="link" tabindex="0"` : '';
  return `<article class="res-card k-${r.kind}${done ? ' done' : ''}">
      <div class="res-cover" aria-hidden="true">${ICON[RES_ICON[r.kind]] || ICON.spark}<span>${RES_LABEL[r.kind] || 'Other'}</span></div>
      <div class="res-body">
        <h3>${link ? `<a ${link}>${esc(r.title)}</a>` : esc(r.title)}</h3>
        ${r.author ? `<p class="res-by">${esc(r.author)}</p>` : ''}
        ${known ? `<div class="res-prog">${bar(r.progress / r.total, 'var(--res)')}<span><b>${fmtNum(r.progress)}</b> of ${fmtNum(r.total)} ${unit}</span></div>`
          : r.progress ? `<p class="res-n"><b>${fmtNum(r.progress)}</b> ${unit} so far</p>` : ''}
        ${m ? `<p class="res-step">${ICON.flag}For “${esc(m.title)}”</p>` : ''}
        <div class="res-act">
          ${done ? `<span class="res-fin">${ICON.check}Finished ${fmtDate(r.done_at)}</span>`
            : `${r.status === 'queued' ? `<button class="btn sm" data-act="res-start" data-id="${r.id}">Start it</button>` : `<button class="btn sm" data-act="res-log" data-id="${r.id}">${ICON.plus}Log ${unit}</button>`}
               <button class="btn sm ghost" data-act="res-done" data-id="${r.id}">${ICON.check}Finished</button>`}
          ${link ? `<a class="btn sm ghost" ${link}>Open ${ICON.next}</a>` : ''}
          <button class="icon-btn" data-act="edit-res" data-id="${r.id}" aria-label="Edit resource" data-tip="Edit or delete">${ICON.edit}</button>
        </div>
      </div>
    </article>`;
}

function renderResources(g) {
  const res = S.I.resBy.get(g.id) || [];
  const grp = (label, list) => list.length ? `<section class="section"><h2>${label}<span class="h2-note">${list.length}</span></h2><div class="res-grid">${list.map(resCard).join('')}</div></section>` : '';
  return `<div class="tab-intro"><button class="btn primary" data-act="add-res" data-goal="${g.id}">${ICON.plus} Add a resource</button></div>
    ${grp('Using now', res.filter(r => r.status === 'active'))}
    ${grp('Up next', res.filter(r => r.status === 'queued'))}
    ${grp('Finished', res.filter(r => r.status === 'done'))}`;
}

// ---------------------------------------------------------------- journal

function journalEntries(g) {
  const ids = new Set(treeIds(g));
  // a finished side project writes one entry on each side; on the main goal's page show only the main goal's
  return S.st.commits.filter(c => ids.has(c.goal_id) && c.kind !== 'create' && !(c.kind === 'merge' && c.goal_id !== g.id));
}

const MARK_ICON = { milestone: 'flag', branch: 'side', merge: 'back', finish: 'flag', plan: 'spark' };
const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// a photo in a white frame, like a print stuck in a scrapbook
function polaroid(c, i) {
  const p = c.photos[i];
  return `<button class="ph pola" data-act="photo" data-c="${c.id}" data-i="${i}" aria-label="Open photo ${i + 1}">
      <img src="/photos/${esc(p.file)}" alt="${esc(p.caption || '')}" loading="lazy">${p.caption ? `<span class="pola-cap">${esc(p.caption)}</span>` : ''}</button>`;
}

function photoGrid(c, max = 4) {
  const ps = c.photos || [];
  if (!ps.length) return '';
  const shown = ps.slice(0, max);
  return `<div class="j-photos n${shown.length}">${shown.map((p, i) => `<button class="ph pola" data-act="photo" data-c="${c.id}" data-i="${i}" aria-label="Open photo ${i + 1}">
      <img src="/photos/${esc(p.file)}" alt="${esc(p.caption || '')}" loading="lazy">${i === max - 1 && ps.length > max ? `<span class="ph-more">+${ps.length - max}</span>` : ''}</button>`).join('')}</div>`;
}

function entryMeta(c, g) {
  const bits = [];
  const m = c.milestone_id ? S.I.ms.get(c.milestone_id) : null;
  if (c.goal_id !== g.id) { const o = goalOf(c.goal_id); if (o) bits.push(`<a class="chip" role="link" tabindex="0" data-href="#/g/${o.id}" style="--c:${o.color}">${ICON.side}${esc(o.title)}</a>`); }
  if (m && c.kind !== 'milestone') bits.push(`<span class="chip">${ICON.flag}${esc(m.title)}</span>`);
  if (c.minutes) bits.push(`<span class="meta-i">${ICON.clock}${fmtMin(c.minutes)}</span>`);
  Object.entries(c.amounts || {}).forEach(([k, n]) => bits.push(`<span class="meta-i">${fmtNum(n)} ${esc(k)}</span>`));
  if (c.xp) bits.push(`<span class="xp-chip">+${c.xp} XP</span>`);
  return bits.join('');
}

function entryCard(c, g) {
  const auto = AUTO_KINDS.includes(c.kind);
  const del = auto ? '' : `<button class="icon-btn" data-act="del-log" data-id="${c.id}" aria-label="Delete entry" data-tip="Delete">${ICON.trash}</button>`;
  if (!c.doc && auto) {
    const canDoc = c.kind === 'milestone' || c.kind === 'finish';
    return `<div class="j-mark"><span class="j-stamp">${ICON[MARK_ICON[c.kind]] || ICON.check}${esc(c.message)}</span>${c.xp ? `<span class="xp-chip">+${c.xp} XP</span>` : ''}
        ${canDoc ? `<button class="link" data-act="doc-entry" data-id="${c.id}">${ICON.camera} Add a photo of it</button>` : ''}</div>`;
  }
  if (!c.doc) {
    return `<div class="j-row">
        <span class="j-tick${c.kind === 'task' ? '' : ' log'}">${c.kind === 'task' ? ICON.check : ICON.clock}</span>
        <div class="j-row-main"><span class="j-t">${esc(c.message)}</span><span class="j-meta">${entryMeta(c, g)}</span></div>
        <span class="j-row-act"><button class="btn sm ghost" data-act="doc-entry" data-id="${c.id}">${ICON.pen} Write it up</button>${del}</span>
      </div>`;
  }
  const ps = c.photos || [];
  const text = c.body ? `<div class="md">${md(c.body, { shift: 2 })}</div>` : c.raw ? `<p class="j-raw">${esc(c.raw)}</p>` : '';
  return `<article class="j-card${ps.length === 1 ? ' one' : ''}">
      ${ps.length === 1 ? `<div class="j-side">${polaroid(c, 0)}</div>` : ''}
      <div class="j-main">
        <header><h3>${esc(c.message)}</h3>
          <span class="tools"><button class="icon-btn" data-act="doc-entry" data-id="${c.id}" aria-label="Edit entry" data-tip="Edit">${ICON.edit}</button>${del}</span></header>
        <div class="j-meta">${entryMeta(c, g)}</div>
        ${text}
        ${ps.length > 1 ? photoGrid(c, 6) : ''}
      </div>
    </article>`;
}

// one page of the journal: the day as a heading, then everything from that day
function journalDay(d, cs, g) {
  const n = daysBetween(d, S.st.today);
  const dt = dateOf(d);
  const yr = dt.getFullYear() !== dateOf(S.st.today).getFullYear() ? `, ${dt.getFullYear()}` : '';
  const big = n === 0 ? 'Today' : n === 1 ? 'Yesterday' : WD_LONG[dt.getDay()];
  const small = `${n <= 1 ? WD_LONG[dt.getDay()] + ', ' : ''}${MON_LONG[dt.getMonth()]} ${dt.getDate()}${yr}`;
  return `<section class="j-day"><h3 class="j-date"><b>${big}</b><span>${small}</span></h3>
      <div class="j-list">${cs.map(c => entryCard(c, g)).join('')}</div></section>`;
}

function renderJournal(g) {
  const list = journalEntries(g);
  const written = list.filter(c => c.doc);
  const nPhotos = list.reduce((a, c) => a + (c.photos || []).length, 0);
  const total = list.reduce((a, c) => a + c.minutes, 0);
  const byDay = new Map();
  list.forEach(c => push(byDay, c.created_at.slice(0, 10), c));
  const sum = [entriesWord(written.length) + ' written up', nPhotos ? plural(nPhotos, 'photo') : '', `${fmtH(total)} logged`].filter(Boolean).join(' · ');
  // "Written up" reads like a scrapbook: your write-ups and photos, and the steps you finished. "Everything" adds every log.
  const view = S.jview[g.id] || (written.length ? 'written' : 'all');
  const shown = view === 'written' ? list.filter(c => c.doc || ['milestone', 'finish', 'branch', 'merge'].includes(c.kind)) : list;
  const hidden = list.length - shown.length;
  byDay.clear();
  shown.forEach(c => push(byDay, c.created_at.slice(0, 10), c));
  const seg = list.length ? `<div class="seg j-seg" aria-label="What to show">
      <button class="${view === 'written' ? 'on' : ''}" data-act="j-view" data-id="${g.id}" data-v="written" aria-pressed="${view === 'written'}">Written up <span>${written.length}</span></button>
      <button class="${view === 'all' ? 'on' : ''}" data-act="j-view" data-id="${g.id}" data-v="all" aria-pressed="${view === 'all'}">Everything <span>${list.length}</span></button></div>` : '';
  return `<div class="tab-intro"><p>${sum}</p>${seg}</div>
    ${list.length ? '' : `<div class="empty-card"><h2>Nothing here yet</h2><button class="btn primary" data-act="entry" data-goal="${g.id}">${ICON.camera} Add to journal</button></div>`}
    ${list.length && view === 'written' && !written.length ? `<div class="empty-card"><h2>Nothing written up yet</h2>
      <button class="btn" data-act="j-view" data-id="${g.id}" data-v="all">Show everything</button></div>` : ''}
    <div class="journal${view === 'all' ? ' compact' : ''}">${[...byDay.entries()].map(([d, cs]) => journalDay(d, cs, g)).join('')}
      ${view === 'written' && hidden ? `<p class="j-hidden"><button class="link" data-act="j-view" data-id="${g.id}" data-v="all">${ICON.down} ${hidden} more</button></p>` : ''}</div>`;
}

// ---------------------------------------------------------------- story: the journal compiled into one write-up

function storyData(g) {
  const ids = new Set(treeIds(g));
  const entries = S.st.commits.filter(c => ids.has(c.goal_id) && c.doc).slice().reverse();
  const ms = chambersOf(g.id);
  return {
    entries, ms,
    photos: entries.reduce((a, c) => a + c.photos.length, 0),
    hours: g.stats.tree_minutes_all,
    stepsDone: ms.filter(m => m.status === 'done').length,
  };
}

// the saved story is markdown; its "# " first line is the title
function storyParts(g) {
  const s = (g.story || '').trim();
  const m = s.match(/^#\s+(.+)(\n|$)/);
  return { title: m ? m[1].trim() : g.title, body: m ? s.slice(m[0].length).trim() : s };
}

function photoFig(id, cap) {
  const P = S.I.photo.get(id);
  if (!P) return '';
  const c = cap || P.p.caption || '';
  return `<figure class="doc-fig"><button class="ph" data-act="photo" data-c="${P.c}" data-i="${P.i}" aria-label="Open photo">
      <img src="/photos/${esc(P.p.file)}" alt="${esc(c)}" loading="lazy"></button>${c ? `<figcaption>${esc(c)}</figcaption>` : ''}</figure>`;
}

const compiledWhen = ts => { const d = ts.slice(0, 10), w = fmtDay(d); return w === 'Today' || w === 'Yesterday' ? w.toLowerCase() : `on ${fmtDate(d)}`; };

function renderStory(g) {
  const d = storyData(g);
  const ai = S.st.ai.configured;
  const usable = journalEntries(g).filter(c => c.kind !== 'plan');
  if (!g.story) {
    if (!usable.length) {
      return `<div class="empty-card story-start"><h2>Nothing in the journal yet</h2>
          <button class="btn primary" data-act="entry" data-goal="${g.id}">${ICON.camera} Add to journal</button></div>`;
    }
    const what = [entriesWord(usable.length), d.photos ? plural(d.photos, 'photo') : '', `${d.stepsDone} of ${plural(d.ms.length, 'step')} done`].filter(Boolean).join(' · ');
    return `<section class="story-start">
        <span class="ss-icon">${ICON.journal}</span>
        <h2>Compile your journey</h2>
        <p class="ss-what">${what}</p>
        <div class="row">${ai ? `<button class="btn primary big" data-act="story-compile" data-id="${g.id}">${ICON.spark} Compile with Gemini</button>
            <button class="btn ghost big" data-act="story-claude" data-id="${g.id}">${ICON.copy} Use Claude instead</button>`
          : `<button class="btn primary big" data-act="settings">${ICON.spark} Add your Gemini key</button>
            <button class="btn big" data-act="story-claude" data-id="${g.id}">${ICON.copy} Use Claude instead</button>`}</div>
      </section>`;
  }
  const { title, body } = storyParts(g);
  const since = g.story_at ? usable.filter(c => c.created_at > g.story_at).length : 0;
  const meta = [`Started ${fmtDate(g.created_at, true)}`, `${fmtH(d.hours)} of work`, `${d.stepsDone} of ${plural(d.ms.length, 'step')} done`, entriesWord(d.entries.length)];
  return `<div class="story-bar">
      <span>${g.story_at ? `Compiled ${compiledWhen(g.story_at)}` : ''}${since ? ` · <b>${since === 1 ? '1 new entry' : `${since} new entries`} since</b>` : ''}</span>
      <span class="row">
        ${ai ? `<button class="btn${since ? ' primary' : ''}" data-act="story-compile" data-id="${g.id}">${ICON.spark} ${since ? 'Update with new entries' : 'Compile again'}</button>`
          : `<button class="btn${since ? ' primary' : ''}" data-act="story-claude" data-id="${g.id}">${ICON.copy} ${since ? 'Update with Claude' : 'Compile again with Claude'}</button>`}
        <button class="btn" data-act="story-edit" data-id="${g.id}">${ICON.edit} Edit</button>
        <button class="btn" data-act="story-download" data-id="${g.id}">${ICON.download} Download</button>
      </span></div>
    <article class="story-doc" style="--c:${g.color}">
      <header class="doc-head"><p class="doc-kicker">${g.icon ? esc(g.icon) + ' ' : ''}${esc(g.title)}</p><h1>${esc(title)}</h1>
        <p class="doc-meta">${meta.map(esc).join('<i>·</i>')}</p></header>
      <div class="doc-body">${md(body, { photo: photoFig })}</div>
    </article>`;
}

// ---------------------------------------------------------------- 3D model

// the 3D tab: Claude's page for the project (like an artifact, shown as it is), Ant's own model, or both
const V3SHOW = {};
function render3d(g) {
  const pg = g.page;
  const show = pg && g.has_scene ? V3SHOW[g.id] || 'page' : pg ? 'page' : 'model';
  const seg = pg && g.has_scene ? `<div class="seg v3-seg" role="tablist" aria-label="Show">${[['page', 'Page'], ['model', 'Model']].map(([k, l]) =>
    `<button type="button" role="tab" data-act="v3-show" data-id="${g.id}" data-show="${k}" class="${show === k ? 'on' : ''}" aria-selected="${show === k}">${l}</button>`).join('')}</div>` : '';
  if (show === 'page') {
    const more = `<button type="button" class="link" data-act="page-add" data-id="${g.id}">${ICON.edit} Replace</button>
        <button type="button" class="link" data-act="page-remove" data-id="${g.id}">${ICON.trash} Remove</button>`;
    if (PHONE.matches) {     // the phone opens it full screen: the page is made for a whole screen
      return seg + `<section class="pg-card"><span class="ss-icon">${ICON.cube}</span><h2>${esc(pg.title)}</h2>
          <button type="button" class="btn primary big" data-act="page-full" data-id="${g.id}">Open</button>
          <div class="pg-more">${more}</div></section>`;
    }
    return seg + `<section class="pg"><div class="pg-bar"><b>${esc(pg.title)}</b><span class="spacer"></span>${more}
          <button type="button" class="btn sm" data-act="page-full" data-id="${g.id}">${ICON.up} Full window</button></div>
        <div class="pg-slot" data-pg="${g.id}"></div></section>`;
  }
  if (!g.has_scene) {
    const n = journalEntries(g).filter(c => c.kind !== 'plan' && c.doc).length, ms = chambersOf(g.id).length;
    const what = [ms ? plural(ms, 'step') : '', n ? entriesWord(n) : ''].filter(Boolean).join(' · ');
    return `<section class="story-start v3d-start">
        <span class="ss-icon">${ICON.cube}</span>
        <h2>See it in 3D</h2>
        ${what ? `<p class="ss-what">${what}</p>` : ''}
        <div class="row"><button class="btn primary big" data-act="scene-claude" data-id="${g.id}">${ICON.copy} Make it with Claude</button>
          <button class="btn big" data-act="page-add" data-id="${g.id}">${ICON.plus} Add a page</button></div>
      </section>`;
  }
  return seg + `<div class="v3d-slot" data-v3d="${g.id}"></div>`;
}

// ---------------------------------------------------------------- the project's page
// A page Claude made (like an artifact), shown as it is, sandboxed (see main.py). Its frame lives outside the
// page's HTML: a redraw would reload it and lose your place, so it waits in its own layer while Ant redraws and
// goes back after (moveBefore keeps it running). Full window, it stays in that layer, over everything.
const PAGE_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads allow-pointer-lock';
let PG = null;      // { gid, url, box, full }

function pageLayer() {
  let l = $('#pg-layer');
  if (!l) { l = document.createElement('div'); l.id = 'pg-layer'; document.body.appendChild(l); }
  return l;
}

function moveInto(parent, el) {
  if (el.parentNode === parent) return;
  if (parent.moveBefore && el.isConnected && parent.isConnected) parent.moveBefore(el, null); else parent.appendChild(el);
}

function pageFrame(g) {
  if (PG && PG.url === g.page.url) return PG;
  dropPage();
  const box = document.createElement('div');
  box.className = 'pg-box';
  box.innerHTML = `<div class="pg-top"><button type="button" class="pg-back" data-act="page-close">${ICON.back}<span>${PHONE.matches ? 'Done' : 'Back to Ant'}</span></button><b>${esc(g.page.title)}</b></div>
    <iframe src="${g.page.url}" title="${esc(g.page.title)}" sandbox="${PAGE_SANDBOX}" allow="fullscreen; autoplay; clipboard-write; accelerometer; gyroscope" allowfullscreen referrerpolicy="no-referrer"></iframe>`;
  pageLayer().appendChild(box);
  PG = { gid: g.id, url: g.page.url, box, full: false };
  return PG;
}

function dropPage() {
  if (PG) { PG.box.remove(); PG = null; }
  const l = $('#pg-layer');
  if (l) l.classList.remove('on');
  document.body.classList.remove('pg-full');
}

// before Ant redraws: take the frame out of the page that's about to be replaced
function parkPage() { if (PG && !PG.full && PG.box.parentNode !== pageLayer()) moveInto(pageLayer(), PG.box); }

// after: put it back in its place; once you've left the goal (or its page changed), let it go
function mountPage() {
  const g = PG && goalOf(PG.gid);
  if (PG && (S.route.view !== 'goal' || S.route.id !== PG.gid || !g || !g.page || g.page.url !== PG.url)) dropPage();
  if (PG && PG.full) return;
  const slot = $('[data-pg]');
  if (slot) moveInto(slot, pageFrame(goalOf(+slot.dataset.pg)).box);
}

// the prompt that asks Claude for a page in the form Ant keeps: what the project is, and the rules a page here lives by
function pagePrompt(g) {
  const ms = chambersOf(g.id);
  const steps = ms.map((m, i) => {
    const ts = tasksOfMs(m.id).map(t => t.title).slice(0, 12);
    return `${i + 1}. ${m.title}${m.status === 'done' ? ' (done)' : ''}${ts.length ? `\n   Tasks: ${ts.join('; ')}` : ''}`;
  });
  const entries = journalEntries(g).filter(c => !AUTO_KINDS.includes(c.kind) && (c.body || c.raw || c.message)).slice(0, 40).reverse().map(c =>
    `- ${fmtDate(c.created_at)}: ${[c.message, (c.body || c.raw || '').replace(/\s+/g, ' ').trim().slice(0, 400)].filter(Boolean).join(': ')}`);
  return lines([
    'Make an interactive page about my project, the way you would make an artifact, to keep in Ant, the app I plan and track it in. Ant shows the page as it is, inside the project, on my PC and on my iPhone.',
    '',
    `Project: ${g.title}`,
    g.why ? `Why: ${g.why}` : null,
    g.brief ? `About it: ${g.brief.replace(/\s+/g, ' ').slice(0, 1500)}` : null,
    steps.length ? `\nMy steps:\n${steps.join('\n')}` : null,
    entries.length ? `\nWhat my journal says I actually did (oldest first):\n${entries.join('\n')}` : null,
    '',
    'Show what it is and let me explore it: a 3D model of it if that helps (three.js works well), how it works, and how to build it.',
    '',
    'The page has to fit how Ant keeps pages:',
    '- index.html, plus any files it uses beside it (scripts, styles, pictures, sounds, 3D models), linked by relative paths such as "scene.js". One index.html with everything inline is the easiest to bring over; more files are fine.',
    '- Libraries and fonts from cdn.jsdelivr.net, cdnjs.cloudflare.com, unpkg.com or Google Fonts are fine.',
    '- It runs walled off from Ant: localStorage, sessionStorage, IndexedDB and cookies are not available (using them throws), and neither are sign-ins, a server or Claude\'s own features. Keep what it remembers in memory.',
    '- It fills the window, from a phone 390 px wide to a wide desktop window, and works by touch as well as with a mouse.',
    '- Links to other sites open in a new tab. All the files together stay under 17 MB.',
  ]);
}

const fileB64 = f => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] || '');
  r.onerror = () => no(new Error(`Couldn't read ${f.name}`));
  r.readAsDataURL(f);
});

// what was dropped: files, and folders walked for theirs, each with its path inside what was dropped
async function droppedFiles(dt) {
  const out = [];
  const all = rd => new Promise(ok => { const got = []; const more = () => rd.readEntries(es => (es.length ? (got.push(...es), more()) : ok(got)), () => ok(got)); more(); });
  const walk = async (en, pre) => {
    if (en.isFile) await new Promise(ok => en.file(f => { out.push({ path: pre + f.name, file: f }); ok(); }, ok));
    else if (en.isDirectory) for (const c of await all(en.createReader())) await walk(c, `${pre}${en.name}/`);
  };
  const entries = [...dt.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!entries.length) return [...dt.files].map(f => ({ path: f.name, file: f }));
  for (const en of entries) await walk(en, '');
  return out;
}

function pageModal(g) {
  const P = { files: [] };
  const MAX = 17 * 1024 * 1024;
  const kb = n => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
  openModal(`<form class="mform pg-form" data-form="modal" novalidate>
      <h2>${g.page ? 'Replace the page' : 'Add a page'}</h2>
      <div class="row"><button type="button" class="btn" data-act="page-claude" data-id="${g.id}">${ICON.copy} Copy prompt for Claude</button><span class="paste-hint"></span></div>
      <div class="pg-drop" data-drop>
        ${PHONE.matches ? '' : '<b>Drop the page here</b><span class="muted small">its files, its folder or a .zip</span>'}
        <div class="row"><label class="btn">${ICON.plus} Choose files<input type="file" multiple hidden data-pick></label>${PHONE.matches ? '' : '<label class="btn">Choose a folder<input type="file" webkitdirectory hidden data-pick></label>'}</div>
        <p class="pg-picked" hidden></p>
      </div>
      <label class="field"><span class="lbl">Or paste its HTML</span><textarea name="html" rows="5" class="mono-ish" spellcheck="false" placeholder="&lt;!DOCTYPE html&gt;"></textarea></label>
      <p class="form-err" hidden></p>
      <div class="modal-actions"><span class="spacer"></span><button type="button" class="btn ghost" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn primary">${g.page ? 'Replace' : 'Add page'}</button></div>
    </form>`, {
    onMount: root => {
      const picked = root.querySelector('.pg-picked'), drop = root.querySelector('[data-drop]');
      const take = list => {
        P.files = list.filter(f => !/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(f.path));
        const total = P.files.reduce((a, f) => a + f.file.size, 0);
        const index = P.files.some(f => /(^|\/)index\.html?$/i.test(f.path) || /\.(zip|html?)$/i.test(f.path) && P.files.length === 1);
        picked.hidden = !P.files.length;
        picked.innerHTML = P.files.length === 1 ? `${ICON.check} ${esc(P.files[0].path)} · ${kb(total)}`
          : `${index ? ICON.check : ICON.x} ${plural(P.files.length, 'file')} · ${kb(total)}${index ? '' : ' · no index.html'}`;
        picked.classList.toggle('bad', !index || total > MAX);
      };
      root.querySelectorAll('[data-pick]').forEach(i => i.addEventListener('change', () => take([...i.files].map(f => ({ path: f.webkitRelativePath || f.name, file: f })))));
      drop.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.classList.add('over'); } });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', async e => { e.preventDefault(); drop.classList.remove('over'); take(await droppedFiles(e.dataTransfer)); });
    },
    onSubmit: async v => {
      let body;
      if (P.files.length) {
        if (P.files.reduce((a, f) => a + f.file.size, 0) > MAX) throw new Error('That page is more than 17 MB.');
        body = { files: await Promise.all(P.files.map(async f => ({ path: f.path, b64: await fileB64(f.file) }))) };
      } else if ((v.html || '').trim()) body = { html: v.html };
      else throw new Error("Choose the page's files, or paste its HTML.");
      const r = await api('POST', `/api/goals/${g.id}/page`, body);
      V3SHOW[g.id] = 'page';
      if (!(S.route.view === 'goal' && S.route.id === g.id && S.route.tab === '3d')) { go(`#/g/${g.id}/3d`); toast(`${r.page.title} is on the 3D tab`); }
    },
  });
}

function pageFull(g, on) {
  const p = pageFrame(g);
  p.full = on;
  if (on) moveInto(pageLayer(), p.box);
  pageLayer().classList.toggle('on', on);
  document.body.classList.toggle('pg-full', on);
  if (on) p.box.querySelector('iframe').focus();
  else mountPage();
}

// the viewer lives outside the page's HTML, so a re-render moves it into the new page instead of starting it again
let V3 = null;
const view3d = () => import('./view3d.js');

function v3ctx(g) {
  return {
    ms: id => { const m = S.I.ms.get(id); return m && m.goal_id === g.id ? { title: m.title, done: m.status === 'done' } : null; },
    entries: id => S.st.commits.filter(c => c.milestone_id === id && c.doc).slice(0, 3).map(c => ({
      id: c.id, when: fmtDate(c.created_at), text: (c.message || '').slice(0, 90), photo: c.photos[0] ? `/photos/${c.photos[0].file}` : '',
    })),
  };
}

async function mount3d() {
  const slot = $('[data-v3d]');
  if (!slot) { if (V3) { if (V3.view) V3.view.dispose(); V3 = null; } return; }
  const g = goalOf(+slot.dataset.v3d);
  if (V3 && (V3.gid !== g.id || V3.at !== g.scene_at)) { if (V3.view) V3.view.dispose(); V3 = null; }
  if (V3) { slot.appendChild(V3.host); if (V3.view) V3.view.setContext(v3ctx(g)); return; }
  const host = document.createElement('div');
  host.className = 'v3d-host';
  host.innerHTML = `<div class="v3d-loading">${ICON.cube}</div>`;
  slot.appendChild(host);
  const mine = V3 = { gid: g.id, at: g.scene_at, host, view: null, model: null };
  try {
    const [mod, data] = await Promise.all([view3d(), api('GET', `/api/goals/${g.id}/scene`)]);
    if (V3 !== mine || !data.scene) return;
    mine.model = data.scene;
    host.innerHTML = '';
    const foot = `<button class="link" data-act="scene-claude" data-id="${g.id}">${ICON.copy} Update with Claude</button>
      <button class="link" data-act="scene-edit" data-id="${g.id}">${ICON.edit} Edit</button>
      ${g.page ? '' : `<button class="link" data-act="page-add" data-id="${g.id}">${ICON.plus} Add a page</button>`}`;
    mine.view = mod.create(host, data.scene, { accent: g.color, foot, ctx: v3ctx(goalOf(g.id)), onEntry: () => go(`#/g/${g.id}/journal`) });
  } catch (ex) {
    if (V3 === mine) host.innerHTML = `<p class="form-err">${esc(ex.message)}</p>`;
  }
}

async function sceneOf(g) {
  if (!g.has_scene) return null;
  if (V3 && V3.gid === g.id && V3.at === g.scene_at && V3.model) return V3.model;
  return (await api('GET', `/api/goals/${g.id}/scene`)).scene;
}

// the model as JSON for people and for Claude: Ant's step ids become step numbers, short lists stay on one line
function sceneText(g, m) {
  const ms = chambersOf(g.id).map(x => x.id);
  const out = { title: m.title, summary: m.summary, parts: m.parts,
    steps: m.steps.map(({ ms: id, ...st }) => (ms.includes(id) ? { ...st, ant: ms.indexOf(id) + 1 } : st)), how: m.how };
  return JSON.stringify(out, null, 2)
    .replace(/\[[^\[\]{}]*\]/g, a => a.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']'))
    .replace(/\[(\s*\[[^\[\]{}]*\],?)+\s*\]/g, a => a.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']'))
    .replace(/\{\n\s+("id": [^\n]+)\n((?:\s+"[^"]+": [^\n]+\n)+?)\s+\}/g, (a, first, rest) => (a.length < 240 ? `{ ${first} ${rest.trim().replace(/\n\s+/g, ' ')} }` : a));
}

const SCENE_EXAMPLE = `{
  "title": "Night light",
  "summary": "A light sensor tells an Arduino when the room is dark, and it turns on an LED.",
  "parts": [
    {"id": "base", "name": "Base", "shape": "plate", "size": [120, 4, 80], "at": [0, 2, 0], "color": "#d4b48a", "material": "wood"},
    {"id": "uno", "name": "Arduino Uno", "shape": "board", "size": [69, 1.6, 53], "at": [-20, 0, 0], "on": "base", "color": "#1f5f9e", "about": "Reads the sensor and switches the LED."},
    {"id": "ldr", "name": "Light sensor (LDR)", "shape": "cylinder", "size": [5, 2, 5], "at": [40, 0, -20], "on": "base", "color": "#c0392b", "about": "Its resistance rises in the dark."},
    {"id": "led", "name": "Warm white LED", "shape": "led", "at": [40, 0, 20], "on": "base", "color": "#ffd27a", "glow": true},
    {"id": "w1", "name": "Sensor reading", "shape": "wire", "from": "ldr", "to": "uno:A0", "flow": "data"},
    {"id": "w2", "name": "LED control", "shape": "wire", "from": "uno:D9", "to": "led", "flow": "signal"}
  ],
  "steps": [
    {"title": "Mount the board", "add": ["base", "uno"], "say": "Screw the Uno to the base with two M3 standoffs.", "ant": 1},
    {"title": "Wire the sensor and LED", "add": ["ldr", "led", "w1", "w2"], "say": "The LDR goes to A0 with a 10 kΩ resistor to ground.", "ant": 2}
  ],
  "how": [
    {"title": "Sensing the dark", "focus": ["ldr", "w1", "uno"], "say": "The Uno reads the LDR's voltage on A0 ten times a second."},
    {"title": "Lighting up", "focus": ["uno", "w2", "led"], "say": "Below the dark mark it fades the LED up on pin D9."}
  ]
}`;

// how to write a 3D model, for the 3D tab's prompt and for a plan that comes with one. The planning skills
// say the same (skills/ant-plan/references/model.md, skills/ant-goal-planner/SKILL.md): change them together.
const sceneRules = ant => [
  'How to build the model:',
  '- Model the finished project as it really looks, with real sizes in millimetres and real names (ESP32 DevKit, 220 Ω resistor, 18 mm plywood). Leave out screws and tiny details unless they matter.',
  '- x runs to the right, y up, z toward the viewer; the ground is y = 0.',
  '- "size" is [width (x), height (y), depth (z)]; round shapes take [diameter, height]; a wheel takes [diameter, width] with its axle along x.',
  '- "at" is the centre of the part. "on": "<id>" rests it on top of that part (its y is then worked out for you; x and z still place it).',
  '- "rot" turns a part in degrees around x, y and z: [0, 0, 90] lays a cylinder on its side; [10, 0, 0] tips its front edge down, as on a roof.',
  '- Rest things on each other with "on" wherever you can. A part without "on" needs its real height above the ground, counting everything under it.',
  '- Connect electrical parts with wires: {"shape": "wire", "from": "esp:GPIO4", "to": "relay:IN", "flow": "signal"}. Ant routes them; the text after ":" names the pin. Give "path": [[x, y, z], ...] only when the route matters (and for rods, which always need one).',
  '- "flow" sends pulses along a wire or rod: power, ground, data, signal, fluid, air or heat. "spin" turns motors, wheels and propellers (revolutions per minute).',
  '- "about": one or two plain sentences on what the part does or what to watch out for.',
  `- "steps": the order to build it in, each adding parts by id; every part belongs to one step. "ant" is the number of ${ant} it belongs to.`,
  '- "how": 3 to 6 short stops that explain how it works, each with the parts it is about in "focus". Follow the power and the signals; for a physical build, the loads, joints and moving parts.',
  '',
  'Shapes:',
  '- Any build: box, plate, case (open-top box, "wall" sets its thickness), cylinder, tube (hollow), sphere, cone, wedge (a roof or ramp), ring, rod (straight pieces through "path", "size": [diameter]).',
  '- Electronics: board (any PCB or module), chip, led, resistor, capacitor, button, screen, battery, breadboard, motor, wire ("size": [diameter]).',
  '- Moving parts: wheel, propeller ("blades": 2 to 6).',
  'Each part may also have "color" (#hex or a name), "material" (metal, wood, plastic, glass or rubber), "opacity" (0.1 to 1, for see-through cases), "label" (a short tag), and "glow": true (a lit LED or screen).',
];

function scenePrompt(g, model) {
  const ms = chambersOf(g.id);
  const steps = ms.map((m, i) => {
    const ts = tasksOfMs(m.id).map(t => t.title).slice(0, 12);
    return `${i + 1}. ${m.title}${m.status === 'done' ? ' (done)' : ''}${ts.length ? `\n   Tasks: ${ts.join('; ')}` : ''}`;
  });
  const entries = journalEntries(g).filter(c => !AUTO_KINDS.includes(c.kind) && (c.body || c.raw || c.message)).slice(0, 40).reverse().map(c => {
    const m = c.milestone_id ? S.I.ms.get(c.milestone_id) : null;
    const n = m ? ms.indexOf(m) + 1 : 0;
    const text = [c.message, (c.body || c.raw || '').replace(/\s+/g, ' ').trim().slice(0, 400)].filter(Boolean).join(': ');
    return `- ${fmtDate(c.created_at)}${n ? `, step ${n}` : ''}: ${text}`;
  });
  return lines([
    'Make a 3D model of my project for Ant, the app I plan and track it in. Ant draws the model from JSON you write: every part is clickable, and the model comes with a walk-through of how it works and the steps to build it.',
    '',
    `Project: ${g.title}`,
    g.why ? `Why: ${g.why}` : null,
    g.brief ? `About it: ${g.brief.replace(/\s+/g, ' ').slice(0, 1500)}` : null,
    steps.length ? `\nMy steps in Ant (use these numbers for "ant"):\n${steps.join('\n')}` : null,
    entries.length ? `\nWhat my journal says I actually did (oldest first):\n${entries.join('\n')}` : null,
    model ? `\nThis is the model as it stands. Keep the ids of parts that are still right, change what my journal shows is different, and add what is new:\n\`\`\`json\n${sceneText(g, model)}\n\`\`\`` : null,
    '',
    ...sceneRules('my step'),
    '',
    `Keep it between 10 and 150 parts. Reply with only the JSON, in one \`\`\`json block, shaped like this example (which is a different project):`,
    '```json',
    SCENE_EXAMPLE,
    '```',
  ]);
}

async function sceneModal(g, mode) {
  const claude = mode === 'claude';
  const model = await sceneOf(g).catch(() => null);
  const P = { view: null, seq: 0, t: 0 };
  openModal(`<form class="mform v3d-form" data-form="modal" novalidate>
      <h2>${claude ? (g.has_scene ? 'Update the model with Claude' : 'Make the model with Claude') : 'Edit the model'}</h2>
      <div class="v3d-split">
        <div class="v3d-side">
          ${claude ? `<div class="row"><button type="button" class="btn" data-act="scene-copy" data-id="${g.id}">${ICON.copy} Copy the prompt</button><span class="paste-hint"></span></div>` : ''}
          <label class="field"><span class="lbl">${claude ? "Claude's answer" : 'Model'}</span>
            <textarea name="scene" class="mono-ish" spellcheck="false" placeholder="${claude ? "Paste Claude's answer" : ''}">${claude || !model ? '' : esc(sceneText(g, model))}</textarea></label>
          <p class="v3d-note" hidden></p>
          <p class="form-err" hidden></p>
        </div>
        <div class="v3d-preview"><div class="v3d-empty">${ICON.cube}</div></div>
      </div>
      <div class="modal-actions">${!claude && g.has_scene ? `<button type="button" class="btn danger" data-act="scene-clear" data-id="${g.id}">Remove the model</button>` : ''}
        <span class="spacer"></span><button type="button" class="btn ghost" data-act="modal-close">Cancel</button><button type="submit" class="btn primary">Save</button></div>
    </form>`, {
    wide: true, cls: 'xwide',
    onMount: root => {
      const ta = root.querySelector('textarea'), note = root.querySelector('.v3d-note'), box = root.querySelector('.v3d-preview');
      const show = async () => {
        const text = ta.value.trim(), seq = ++P.seq;
        if (!text) { note.hidden = true; return; }
        try {
          const [mod, r] = await Promise.all([view3d(), api('POST', `/api/goals/${g.id}/scene/parse`, { text })]);
          if (seq !== P.seq || !box.isConnected) return;
          const n = r.scene.parts.length;
          note.className = 'v3d-note';
          note.textContent = [`${plural(n, 'part')} · ${plural(r.scene.steps.length, 'step')}`, ...r.warnings].join(' · ');
          note.hidden = false;
          if (P.view) P.view.update(r.scene);
          else { box.innerHTML = ''; P.view = mod.create(box, r.scene, { compact: true, accent: g.color }); }
        } catch (ex) {
          if (seq !== P.seq || !box.isConnected) return;
          note.className = 'v3d-note err'; note.textContent = ex.message; note.hidden = false;
        }
      };
      ta.addEventListener('input', () => { clearTimeout(P.t); P.t = setTimeout(show, 350); });
      if (claude) root.querySelector('.paste-hint').innerHTML = '<b>Prompt copied</b>';
      if (ta.value) show();
    },
    onClose: () => { clearTimeout(P.t); P.seq++; if (P.view) P.view.dispose(); },
    onSubmit: async v => {
      if (!v.scene.trim()) throw new Error(claude ? "Paste Claude's answer first." : 'The model is empty. Use Remove the model to take it away.');
      const r = await api('POST', `/api/goals/${g.id}/scene`, { text: v.scene });
      if (P.view) { P.view.dispose(); P.view = null; }
      toast(r.warnings && r.warnings.length ? `Model saved: ${r.warnings[0]}` : 'Model saved');
    },
  });
  S.modal.v3p = P;
}

// ---------------------------------------------------------------- settings

function settingsModal() {
  const ai = S.st.ai, look = S.st.look, place = (S.st.weather || {}).place || '';
  const before = { ...look };
  formModal({
    title: 'Settings',
    fields: [
      { type: 'heading', label: 'Look' },
      { name: 'theme', label: 'Theme', type: 'select', value: look.theme, options: [['light', 'Paper (light)'], ['dark', 'Night (dark)']], half: true },
      { name: 'size', label: 'Text size', type: 'select', value: look.size, options: [['90', 'Small'], ['100', 'Normal'], ['110', 'Large'], ['125', 'Larger']], half: true },
      { name: 'accent', label: 'Accent colour', type: 'swatches', value: look.accent, options: Object.entries(ACCENTS) },
      { name: 'town', label: 'Weather over the colony', value: place, placeholder: 'Your town, e.g. Lisbon', maxlength: 80,
        hint: 'Only the town goes out, to open-meteo.com' },
      { type: 'heading', label: 'Progress' },
      { name: 'daily_xp', label: 'Daily goal', type: 'select', value: look.daily_xp,
        options: [['10', 'Light: 10 XP a day'], ['20', 'Easy: 20 XP a day'], ['30', 'Steady: 30 XP a day'], ['50', 'Serious: 50 XP a day'], ['80', 'Intense: 80 XP a day']],
      },
      { type: 'heading', label: 'Reminders' },
      { name: 'buddy', label: 'Ant in the app', type: 'select', value: look.buddy, options: [['on', 'On'], ['off', 'Off']], half: true },
      LOCAL ? { name: 'desk', label: 'Ant on the desktop', type: 'select', value: look.desk, half: true,
        options: [['on', 'On, starts with Windows'], ['off', 'Off']],
        hint: '<button type="button" class="link" data-act="buddy-try">Try it</button>' }
        : { type: 'html', html: '<div class="push-row" data-push><span class="spin" aria-hidden="true"></span></div>' },
      { name: 'r_morning', label: 'Morning plan', type: 'select', value: look.r_morning, options: hours(7, 11), half: true },
      { name: 'r_afternoon', label: 'Afternoon nudge', type: 'select', value: look.r_afternoon, options: hours(13, 17), half: true },
      { name: 'r_evening', label: 'Evening streak', type: 'select', value: look.r_evening, options: hours(18, 22), half: true },
      { name: 'r_journal', label: 'Journal prompt', type: 'select', value: look.r_journal, options: [['on', 'After each task'], ['off', 'Off']], half: true },
      ...(LOCAL ? [{ type: 'heading', label: 'Phone' }, { type: 'html', html: phoneRow() }] : []),
      { type: 'heading', label: 'Gemini' },
      { name: 'key', label: 'API key', type: 'password',
        placeholder: ai.configured ? `Saved key ending in ${ai.key_hint}` : 'Paste your key here',
        hint: '<a data-url="https://aistudio.google.com/apikey" role="link" tabindex="0">Get a free key</a>'
          + (ai.source === 'env' ? ' · using GEMINI_API_KEY' : '') },
      { name: 'model', label: 'Model', type: 'select', value: ai.model, options: ai.models },
      ...(ai.source === 'settings' ? [{ name: 'clear_key', type: 'checkbox', label: 'Remove the saved key', value: false }] : []),
    ],
    submit: 'Save',
    // show theme, size and accent changes as you pick them; Cancel puts the old look back
    onMount: root => {
      root.addEventListener('change', () => {
        const v = formValues(root.querySelector('form'));
        applyLook({ theme: v.theme, accent: v.accent, size: v.size });
      });
      if (!LOCAL) pushDraw();
    },
    onClose: () => applyLook(before),
    onSubmit: async v => {
      await api('POST', '/api/settings/look', {
        theme: v.theme, accent: v.accent, size: v.size, daily_xp: v.daily_xp,
        buddy: v.buddy, ...(LOCAL ? { desk: v.desk } : {}), r_morning: v.r_morning, r_afternoon: v.r_afternoon, r_evening: v.r_evening, r_journal: v.r_journal,
      });
      await api('POST', '/api/settings/ai', { key: v.key || '', model: v.model, clear_key: !!v.clear_key });
      const town = (v.town || '').trim();
      if (town !== place) {
        const r = await api('POST', '/api/settings/weather', { town });
        Live.refresh();
        toast(r.place ? `Saved: weather from ${r.place}` : 'Saved');
      } else toast('Saved');
    },
  });
}

// times for a reminder: Off, or on the hour
const hours = (a, b) => [['off', 'Off'], ...Array.from({ length: b - a + 1 }, (_, i) => {
  const h = a + i;
  return [`${String(h).padStart(2, '0')}:00`, `${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'pm' : 'am'}`];
})];

// ---------------------------------------------------------------- your phone

// On the PC: let the phone reach Ant through Tailscale, show the address as a QR code, pair with a code.
let qrLib = null;
const loadQr = () => qrLib || (qrLib = new Promise((ok, no) => {
  const el = document.createElement('script');
  el.src = 'vendor/qrcode.js';
  el.onload = () => ok(window.qrcode);
  el.onerror = () => { qrLib = null; no(new Error("Couldn't draw the QR code")); };
  document.head.appendChild(el);
}));

// Settings' line about the phone
function phoneRow() {
  const p = S.st.phone || {};
  const now = p.on ? `On · ${p.paired ? plural(p.paired, 'phone') + ' paired' : 'no phone paired yet'}` : '';
  return `<div class="ph-row">${now ? `<span>${ICON.phone}${now}</span>` : ''}
    <button type="button" class="btn${p.on ? '' : ' primary'}" data-act="phone">${p.on ? 'Manage' : `${ICON.phone} Set up your phone`}</button></div>`;
}

function phoneModal() {
  const P = { data: null, link: '', html: '', timer: 0 };
  openModal(`<div class="mform phone-m"><h2>Ant on your phone</h2>
      <div class="ph-body"><p class="ph-wait"><span class="spin" aria-hidden="true"></span>Looking for Tailscale</p></div>
      <p class="form-err" hidden></p>
      <div class="ph-relay" hidden></div>
      <div class="modal-actions"><button type="button" class="btn danger" data-act="phone-off" hidden>Stop sharing</button>
        <span class="spacer"></span><button type="button" class="btn primary" data-act="modal-close">Done</button></div></div>`, {
    onClose: () => clearTimeout(P.timer),
  });
  S.modal.phone = P;
  loadQr().then(() => phoneDraw(P)).catch(() => {});
  phoneCall('GET', '/api/phone');
}

async function phoneCall(method, path, body, btn) {
  const P = S.modal && S.modal.phone;
  if (!P) return;
  const mine = () => S.modal && S.modal.phone === P;
  clearTimeout(P.timer);
  const err = $('#modal-root .form-err');
  try {
    const d = await api(method, path, body);
    if (!mine()) return;
    P.data = d;
    if (d.link) P.link = d.link;
    if (d.tailscale.serving) P.link = '';
    if (err && method !== 'GET') err.hidden = true;
    phoneDraw(P);
  } catch (ex) {
    if (mine() && err) { err.textContent = ex.message; err.hidden = false; }
  } finally {
    unbusy(btn);
    if (mine()) P.timer = setTimeout(() => phoneCall('GET', '/api/phone'), 4000);
  }
}

function phoneDraw(P) {
  const root = $('#modal-root'), box = root.querySelector('.ph-body'), d = P.data;
  if (!box || !d) return;
  const t = d.tailscale, ready = d.on && t.serving;
  root.querySelector('[data-act="phone-off"]').hidden = !ready;
  const rel = root.querySelector('.ph-relay');
  if (rel) {
    rel.hidden = !ready;
    if (ready && !P.relayAsked) { P.relayAsked = true; relayLoad(P); }
  }
  const wait = `<p class="ph-wait"><span class="spin" aria-hidden="true"></span>Waiting for Tailscale</p>`;
  const iphone = '<a data-url="https://apps.apple.com/app/tailscale/id1470499037" role="link" tabindex="0">App Store</a>';
  let html;
  if (!t.installed) {
    html = `<p class="sub">Your phone reaches Ant through Tailscale, a free private network between your own devices. Your goals and journal stay on this PC.</p>
      <ol class="ph-steps">
        <li>Install Tailscale on this PC <a data-url="https://tailscale.com/download/windows" role="link" tabindex="0">tailscale.com</a></li>
        <li>Install Tailscale on your iPhone ${iphone}</li>
        <li>Sign in to both with the same account</li>
      </ol>${wait}`;
  } else if (!t.running || !t.name) {
    html = `<p class="sub">Open Tailscale on this PC (in the tray, by the clock) and sign in. Sign in on your iPhone with the same account (${iphone}).</p>${wait}`;
  } else if (!ready) {
    html = `<p class="sub">This PC is on Tailscale as <b>${esc(t.name.split('.')[0])}</b>. Ant will open to your own devices at <code>https://${esc(t.name)}</code>, never to the internet.</p>
      ${t.other ? `<p class="ph-note">Tailscale already passes that address to <code>${esc(t.other)}</code>. Ant will take it over.</p>` : ''}
      ${P.link ? `<p class="ph-note">Your tailnet needs HTTPS turned on, once: <a data-url="${esc(P.link)}" role="link" tabindex="0">turn it on</a>, then press the button again.</p>` : ''}
      <button type="button" class="btn primary big" data-act="phone-setup">${ICON.phone} Let my phone reach Ant</button>`;
  } else {
    const left = Math.max(1, Math.ceil((d.code_until - Date.now() / 1000) / 60));
    const code = d.code
      ? `<div class="ph-code" aria-label="Pairing code ${d.code.split('').join(' ')}">${d.code.slice(0, 3)}<span></span>${d.code.slice(3)}</div>
         <p class="ph-small">Works for ${plural(left, 'more minute')} · <button type="button" class="link" data-act="phone-code">New code</button></p>`
      : `<button type="button" class="btn" data-act="phone-code">Show a pairing code</button>`;
    let qr = '';
    if (window.qrcode) {
      const q = window.qrcode(0, 'M');
      q.addData(t.url);
      q.make();
      qr = q.createSvgTag({ cellSize: 4, margin: 3, scalable: true, alt: t.url });
    }
    html = `<div class="ph-ready">
        <div class="ph-qr"><div class="ph-qr-img">${qr}</div>
          <button type="button" class="link ph-url" data-act="ctx-copy" data-text="${esc(t.url)}" data-tip="Copy">${esc(t.name)}${ICON.copy}</button></div>
        <ol class="ph-steps">
          <li>Turn on Tailscale on your iPhone</li>
          <li>Scan this with the Camera, open it in Safari</li>
          <li>Tap Share, then <b>Add to Home Screen</b></li>
          <li>Open Ant from your Home Screen and enter${code}</li>
        </ol></div>
      ${d.devices.length ? `<h3 class="f-head">Paired</h3><ul class="ph-devs">${d.devices.map(v => `<li>${ICON.phone}<b>${esc(v.name)}</b>
          <span class="ph-small">since ${fmtDate(v.created.slice(0, 10))}${v.seen ? ` · ${seenAgo(v.seen)}` : ''}${v.push ? ' · reminders on' : ''}</span>
          <button type="button" class="link danger" data-act="phone-forget" data-id="${esc(v.id)}">Remove</button></li>`).join('')}</ul>` : ''}`;
  }
  if (html === P.html) return;
  P.html = html;
  box.innerHTML = html;
}

// When this PC is off: a relay on Cloudflare sends the reminders (relay/worker.js)
async function relayLoad(P) {
  try { P.relay = await api('GET', '/api/phone/relay'); } catch (ex) { P.relay = { on: false, error: ex.message }; }
  if (S.modal && S.modal.phone === P) relayDraw(P);
}

const relayWhen = iso => `${fmtDay(iso.slice(0, 10))} ${iso.slice(11, 16)}`;

function relayDraw(P) {
  const box = $('#modal-root .ph-relay'), r = P.relay;
  if (!box || !r) return;
  const err = `<p class="form-err"${r.error ? '' : ' hidden'}>${esc(cap(r.error || ''))}</p>`;
  box.innerHTML = `<h3 class="f-head">When this PC is off</h3>` + (r.on
    ? `<div class="ph-relay-on">${ICON.relay}<div class="ph-relay-what"><b>${esc(r.host)}</b>
        <span class="ph-small">${r.error ? 'Not reachable' : [r.next ? `Next ${relayWhen(r.next)}` : 'Nothing queued', r.last ? `last sent ${relayWhen(r.last)}` : ''].filter(Boolean).join(' · ')}</span></div>
        <button type="button" class="btn" data-act="relay-test">Send a test</button>
        <button type="button" class="link danger" data-act="relay-off">Disconnect</button></div>${err}`
    : `<p class="ph-small">Reminders keep coming through your own free Cloudflare relay. It only passes them on, encrypted.</p>
       <button type="button" class="ph-cmd" data-act="relay-copy" data-text="node relay/deploy.mjs" data-tip="Copy">node relay/deploy.mjs${ICON.copy}</button>
       <form class="ph-relay-form" data-form="relay" novalidate>
         <input name="url" placeholder="https://ant-relay.you.workers.dev" aria-label="Relay address" autocomplete="off" spellcheck="false">
         <input name="token" type="password" placeholder="Secret" aria-label="Relay secret" autocomplete="off">
         <button type="submit" class="btn">Connect</button></form>${err}`);
}

async function relayCall(path, el, label) {
  const P = S.modal && S.modal.phone;
  if (!P) return;
  busy(el, label);
  try {
    P.relay = await api('POST', path);
    relayDraw(P);
  } catch (ex) {
    const e = $('#modal-root .ph-relay .form-err');
    if (e) { e.textContent = cap(ex.message); e.hidden = false; }
  } finally { unbusy(el); }
}

function seenAgo(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 15) return 'here just now';
  if (min < 90) return `here ${plural(Math.round(min / 15) * 15, 'minute')} ago`;
  if (min < 60 * 36) return `here ${plural(Math.round(min / 60), 'hour')} ago`;
  return `here ${fmtDate(iso.slice(0, 10))}`;
}

// On the phone: the screen it shows until it is paired
function pairScreen() {
  if (document.body.classList.contains('pairing')) return;
  document.body.classList.add('pairing');
  closeModal();
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  // a Home Screen app keeps its own cookies, apart from Safari's: pair inside it
  const inSafari = ios && navigator.standalone === false && !pairScreen.safari;
  $('#side').innerHTML = '';
  $('#main').innerHTML = `<div class="pair-wrap">${inSafari ? `
    <div class="pair-card">${ICON.ant}<h2>Add Ant to your Home Screen</h2>
      <p class="sub">Tap Share, then <b>Add to Home Screen</b>. Open Ant from there to pair it.</p>
      <button type="button" class="link" data-act="pair-here">Pair in Safari instead</button></div>` : `
    <form class="pair-card" data-form="pair" novalidate>${ICON.ant}<h2>Pair with your PC</h2>
      <p class="sub">Enter the code from Ant on your PC: Settings, Phone.</p>
      <input name="code" class="pair-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" aria-label="Pairing code" autofocus>
      <p class="form-err" hidden></p>
      <button type="submit" class="btn primary big block">Pair</button></form>`}</div>`;
  const inp = $('#main .pair-code');
  if (inp) inp.focus();
}

// ---------------------------------------------------------------- reminders on the phone

// Settings on a phone: notifications from Ant on the PC (Web Push; on an iPhone only from the Home Screen app)
const pushBox = () => $('#modal-root [data-push]');
const fromB64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return /iPhone|iPad/.test(navigator.userAgent) && navigator.standalone === false ? 'home' : 'none';
  }
  if (Notification.permission === 'denied') return 'denied';
  const r = await api('GET', '/api/push');
  return r.on && Notification.permission === 'granted' ? 'on' : 'off';
}

async function pushDraw() {
  const box = pushBox();
  if (!box) return;
  let st;
  try { st = await pushState(); } catch (ex) { box.innerHTML = `<span class="muted">${esc(ex.message)}</span>`; return; }
  const b = pushBox();
  if (!b) return;
  b.innerHTML = `<span class="lbl">Reminders on this phone</span>` + ({
    home: `<p class="hint">Add Ant to your Home Screen (Share, then Add to Home Screen) and open it from there to get reminders.</p>`,
    none: `<p class="hint">This browser can't show Ant's reminders.</p>`,
    denied: `<p class="hint">Notifications are off for Ant. Turn them on in the iPhone's Settings, under Notifications, Ant.</p>`,
    off: `<div class="ph-row"><button type="button" class="btn primary" data-act="push-on">${ICON.bell} Turn on reminders</button></div>
      <p class="hint">When nobody is at your PC, the reminders above come here. They go through Apple's push service, encrypted.</p>`,
    on: `<div class="ph-row"><span>${ICON.bell}On</span><button type="button" class="btn" data-act="push-test">Send a test</button>
      <button type="button" class="link" data-act="push-off">Turn off</button></div>`,
  })[st];
}

async function pushOn() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { await pushDraw(); return; }
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('GET', '/api/push');
  const want = fromB64u(key);
  let sub = await reg.pushManager.getSubscription();
  const same = sub && sub.options && sub.options.applicationServerKey
    && new Uint8Array(sub.options.applicationServerKey).every((v, i) => v === want[i]);
  if (sub && !same) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  await api('POST', '/api/push/subscribe', { sub: sub.toJSON() });
  toast('Reminders on');
  await pushDraw();
}

async function pushOff() {
  await api('POST', '/api/push/unsubscribe');
  try { const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch {}
  toast('Reminders off');
  await pushDraw();
}

// a tapped notification: what it asked for (opening Ant, or the journal for a task)
if (!LOCAL && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.do && S.st) buddyDo(e.data.do); });
}
const openedFor = new URLSearchParams(location.search).get('do');
if (openedFor) history.replaceState(null, '', '/' + location.hash);

// ---------------------------------------------------------------- the ant who reminds you

const buddyJournal = () => S.st.look.buddy === 'on' && S.st.look.r_journal === 'on';

// something the ant (or the desktop ant) asks the page to do
async function buddyDo(what) {
  const [k, id] = String(what || '').split(':');
  if (k === 'today') go('#/today');
  else if (k === 'entry') ACT.entry({});
  else if (k === 'doc-task') { const c = S.I.taskEntry.get(+id); if (c) entryModal({ commitId: c.id }); else ACT.entry({}); }
  else if (k === 'goal' || k === 'planned') {
    await api('GET', '/api/state');     // it was made outside this window (by the Claude skill), so fetch it first
    const g = goalOf(parseInt(id, 10));
    if (!g) return;
    go(`#/g/${g.id}${/\/3d$/.test(id) ? '/3d' : ''}`);
    if (k === 'planned') setTimeout(() => welcomeGoal(g.id), REDUCED ? 0 : 600);
  }
}

// a goal just planned for you: the ant says what's in it and what comes first
function welcomeGoal(gid) {
  const g = goalOf(gid);
  if (!g) return;
  const steps = chambersOf(g.id).length;
  const tasks = (S.I.tasksBy.get(g.id) || []).filter(t => t.status === 'todo').length;
  const day = Object.keys(S.st.schedule).sort().find(d => (S.st.schedule[d] || []).some(e => e.goal_id === g.id));
  const e = day && S.st.schedule[day].find(x => x.goal_id === g.id);
  const t = e && S.I.task.get(e.task_id);
  const when = day === S.st.today ? 'today' : day === addDays(S.st.today, 1) ? 'tomorrow' : day ? fmtDay(day) : '';
  const text = `New goal: “${g.title}”. ${plural(steps, 'step')}, ${plural(tasks, 'task')}.`
    + (t ? ` First up ${when}: “${t.title}” (${fmtMin(e.minutes)}).` : '');
  if (S.st.look.buddy !== 'on') { toast(`New goal: ${g.title}`); return; }
  sayIt({ text, cheer: true, actions: day === S.st.today ? [{ label: "Today's list", run: () => go('#/today') }] : [] });
}

// the ant walks in on the PC; on a phone it drops in from the top, like any other notification
const sayIt = m => (PHONE.matches ? Phone.banner(m) : Buddy.say(m));
const buddyOn = () => Buddy.on || Phone.bannerOn;

// a reminder that's due (or an action handed over by the desktop ant), checked on open, on focus and every minute
let buddyBusy = false;
async function buddyCheck() {
  if (!S.st || buddyBusy || Tour.on) return;
  buddyBusy = true;
  try {
    const r = await api('GET', LOCAL ? '/api/buddy' : '/api/buddy/say');
    if (r.do) buddyDo(r.do);
    const m = r.say;
    if (m && S.st.look.buddy === 'on' && document.hasFocus() && !S.modal && !buddyOn()) {
      sayIt({
        text: m.text, later: true,
        actions: [{ label: m.label, run: () => buddyDo(m.do) }],
        // remember it was said (here and for the desktop ant), or bring it back in a while
        onClose: how => { if (how !== 'replaced') api('POST', '/api/buddy/seen', { kind: m.kind, later: how === 'later' }).catch(() => {}); },
      });
    }
  } catch { /* the server may be restarting: next time */ } finally { buddyBusy = false; }
}
window.addEventListener('focus', () => buddyCheck());
setInterval(() => { if (document.hasFocus()) buddyCheck(); }, 60000);

// ------------------------------------------------------------------ modals

function openModal(html, o = {}) {
  const root = $('#modal-root');
  const swap = !!root.firstElementChild;
  root.innerHTML = `<div class="modal-back${o.cls ? ' ' + o.cls : ''}"><div class="modal${o.wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  S.modal = { onSubmit: o.onSubmit, onClose: o.onClose };
  if (PHONE.matches) Phone.sheet(root, o, swap);      // a sheet from the bottom, an alert, or the photo viewer
  // on a phone, focusing a field would pop the keyboard up over the dialog: only where it was asked for
  const first = root.querySelector('[autofocus]') || (PHONE.matches ? null : root.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=color]):not([type=file]), textarea, select'));
  if (first) first.focus();
  if (o.onMount) o.onMount(root);
}
function closeModal() {
  const m = S.modal;
  if (PHONE.matches) Phone.closing($('#modal-root'));
  $('#modal-root').innerHTML = '';
  S.modal = null;
  if (m && m.onClose && !m.saved) m.onClose();
}

const fid = name => 'f_' + String(name).replace(/[^\w-]/g, '_');

function field(f) {
  if (f.type === 'heading') return `<h3 class="f-head">${esc(f.label)}</h3>`;
  if (f.type === 'html') return `<div class="field f-html">${f.html}</div>`;
  if (f.type === 'more') return `<details class="f-more"><summary>${ICON.down}${esc(f.label)}</summary><div class="fields">${f.fields.map(field).join('')}</div></details>`;
  if (f.type === 'slot') return `<div class="f-slot" data-slot="${f.id}">${f.fields.map(field).join('')}</div>`;
  const name = esc(f.name), id = fid(f.name);
  if (f.type === 'hidden') return `<input type="hidden" name="${name}" value="${esc(f.value ?? '')}">`;
  if (f.type === 'checkbox') return `<label class="check-field"><input type="checkbox" name="${name}"${f.value ? ' checked' : ''}> ${esc(f.label)}</label>`;
  if (f.type === 'swatches') {
    const known = f.options.some(([v]) => v === f.value);
    const cur = known ? '#888888' : esc(f.value);
    const custom = f.custom ? `<label class="sw custom" style="--sw:${cur}" data-tip="Any colour">
        <input type="radio" name="${name}" value="${cur}"${known ? '' : ' checked'} aria-label="Custom colour">
        <input type="color" value="${cur}" data-custom aria-label="Pick a colour"><span></span></label>` : '';
    return `<div class="field"><span class="lbl">${esc(f.label)}</span><div class="swatches">${f.options.map(([v, c]) =>
      `<label class="sw" style="--sw:${c}" data-tip="${esc(v.startsWith('#') ? 'Colour' : cap(v))}"><input type="radio" name="${name}" value="${esc(v)}"${v === f.value ? ' checked' : ''} aria-label="${esc(v)}"><span></span></label>`).join('')}${custom}</div></div>`;
  }
  let input;
  if (f.type === 'textarea') input = `<textarea id="${id}" name="${name}" rows="${f.rows || 4}" placeholder="${esc(f.placeholder || '')}">${esc(f.value ?? '')}</textarea>`;
  else if (f.type === 'select') input = `<select id="${id}" name="${name}">${f.options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(f.value ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else input = `<input id="${id}" name="${name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}"${f.min != null ? ` min="${f.min}"` : ''}${f.max != null ? ` max="${f.max}"` : ''}${f.step ? ` step="${f.step}"` : ''}${f.maxlength ? ` maxlength="${f.maxlength}"` : ''}${f.autofocus ? ' autofocus' : ''} autocomplete="off">`;
  return `<label class="field${f.half ? ' half' : ''}" for="${id}"><span class="lbl">${esc(f.label)}</span>${input}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}</label>`;
}

function formModal(o) {
  openModal(`<form class="mform" data-form="modal" novalidate>
      <h2>${esc(o.title)}</h2>${o.intro ? `<p class="sub">${o.intro}</p>` : ''}
      <div class="fields">${o.fields.map(field).join('')}</div>
      <p class="form-err" hidden></p>
      <div class="modal-actions">
        ${o.danger ? `<button type="button" class="btn danger" data-act="${o.danger.act}" data-id="${o.danger.id}">${esc(o.danger.label)}</button>` : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn primary">${esc(o.submit || 'Save')}</button>
      </div></form>`, { wide: o.wide, onSubmit: o.onSubmit, onMount: o.onMount, onClose: o.onClose });
}

function confirmModal(title, text, label, onYes) {
  openModal(`<form class="mform" data-form="modal"><h2>${esc(title)}</h2><p class="sub">${text}</p><p class="form-err" hidden></p>
      <div class="modal-actions"><span class="spacer"></span><button type="button" class="btn ghost" data-act="modal-close">Cancel</button>
      <button type="submit" class="btn primary${/^(delete|remove|clear)/i.test(label) ? ' destructive' : ''}" autofocus>${esc(label)}</button></div></form>`, { onSubmit: onYes, cls: 'confirm' });
}

function showErr(root, msg) {
  const e = root && root.querySelector('.form-err');
  if (e) { e.textContent = msg; e.hidden = false; } else toast(msg, 'error');
}
function busy(el, label) {
  if (!el) return;
  el.dataset.label = el.innerHTML;
  el.disabled = true;
  el.innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(label)}`;
}
function unbusy(el) {
  if (!el || el.dataset.label == null) return;
  el.innerHTML = el.dataset.label;
  el.disabled = false;
  delete el.dataset.label;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}
const lines = arr => arr.filter(l => l !== null).join('\n');

const KIND_OPTS = [['project', 'A project'], ['field', 'Something to learn'], ['course', 'A course'], ['habit', 'A habit or practice']];
const LEVEL_OPTS = [['', '—'], ['new', 'Completely new'], ['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']];
const stepOpts = (gid, blank) => [...(blank ? [['', blank]] : []), ...chambersOf(gid).map((m, i) => [m.id, `${i + 1}. ${m.title}${m.status === 'done' ? ' (done)' : ''}`])];
const DESCRIBE_HINT = {
  project: 'e.g. Build a weather station with an ESP32 that sends readings to my phone. I know some C and have never soldered.',
  field: 'e.g. Learn enough Spanish to hold a 10-minute conversation. I know greetings and numbers.',
  course: 'e.g. EE 302 Signals & Systems: Fourier series, Laplace, z-transform, filters. Exam on May 10.',
  habit: 'e.g. Practise guitar 20 minutes a day and learn three songs by summer.',
};

// tracking fields are edited as one line: "pages 300, problems, songs 20"
const trackersText = g => (g.trackers || []).map(t => t.name + (t.target ? ' ' + t.target : '')).join(', ');
function parseTrackers(s) {
  return String(s || '').split(',').map(x => x.trim()).filter(Boolean).map(x => {
    let m = x.match(/^(.*\S)\s+(\d+(?:\.\d+)?)$/);          // "pages 300"
    if (m) return { name: m[1], target: +m[2] };
    m = x.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);                // "300 pages"
    if (m) return { name: m[2], target: +m[1] };
    return { name: x, target: 0 };
  });
}

function goalFields(g = {}) {
  const isNew = !g.id;
  const nextColor = PALETTE[kidsOf(0).length % PALETTE.length];
  return [
    { name: 'title', label: 'Goal', value: g.title, placeholder: 'Build a weather station · Learn guitar · Calculus II', autofocus: true },
    { name: 'kind', label: 'What is it?', type: 'select', options: KIND_OPTS, value: g.kind || 'project', half: true },
    { name: 'hours_per_week', label: 'Hours per week', type: 'number', min: 0, max: 168, step: 0.5, value: g.hours_per_week ?? 5, half: true },
    { name: 'brief', label: isNew ? 'Describe it (optional)' : 'Description', type: 'textarea', rows: 3, value: g.brief,
    },
    ...(isNew ? [{ name: 'plan_now', type: 'checkbox', label: 'Plan the steps next', value: true }] : []),
    { type: 'more', label: 'More options', fields: [
      { name: 'why', label: 'Why', value: g.why },
      { name: 'target_date', label: 'Finish by', type: 'date', value: g.target_date || '', half: true },
      { name: 'level', label: 'Where you are now', type: 'select', options: LEVEL_OPTS, value: g.level || '', half: true },
      { name: 'icon', label: 'Icon', value: g.icon, placeholder: 'One emoji, e.g. 📐', maxlength: 16, half: true },
      { name: 'trackers', label: 'Also count', value: trackersText(g), placeholder: 'pages 300, problems', half: true },
      { name: 'color', label: 'Colour', type: 'swatches', value: g.color || nextColor, options: PALETTE.map(c => [c, c]), custom: true },
    ] },
  ];
}

function cleanGoal(v) {
  return {
    title: v.title, kind: v.kind, level: v.level || '', why: v.why || '', brief: v.brief || '',
    hours_per_week: v.hours_per_week === '' ? 0 : +v.hours_per_week, target_date: v.target_date || null,
    ...(v.color ? { color: v.color } : {}), ...('icon' in v ? { icon: v.icon } : {}),
    ...('trackers' in v ? { trackers: parseTrackers(v.trackers) } : {}),
  };
}

// ---------------------------------------------------------------- journal entry

// photos are shrunk in the page before upload: 1600 px on the long side is plenty for a journal
async function shrinkImage(file, max = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(bmp.width * k));
  cv.height = Math.max(1, Math.round(bmp.height * k));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
  if (bmp.close) bmp.close();
  return cv.toDataURL('image/jpeg', 0.85);
}

function drawThumbs(root, E) {
  const kept = (E.c ? E.c.photos : []).filter(p => E.keep.has(p.id));
  root.querySelector('.ef-thumbs').innerHTML =
    kept.map(p => `<span class="th"><img src="/photos/${esc(p.file)}" alt=""><button type="button" class="th-x" data-act="rm-photo" data-id="${p.id}" aria-label="Remove photo">${ICON.x}</button></span>`).join('')
    + E.fresh.map((p, i) => `<span class="th"><img src="${p.data}" alt=""><button type="button" class="th-x" data-act="rm-photo" data-new="${i}" aria-label="Remove photo">${ICON.x}</button></span>`).join('');
}

async function addPhotos(root, E, files) {
  for (const f of [...files]) {
    if (!f.type.startsWith('image/')) continue;
    if (E.keep.size + E.fresh.length >= 8) { showErr(root, 'An entry holds at most 8 photos.'); break; }
    try { E.fresh.push({ data: await shrinkImage(f), caption: '' }); }
    catch { showErr(root, `Couldn't read ${f.name || 'that image'}. Try a JPEG or PNG.`); }
  }
  if (S.modal && S.modal.entry === E) drawThumbs(root, E);
}

function showWrite(root) {
  root.querySelector('.ef-write').hidden = false;
  const self = root.querySelector('[data-act=entry-self]');
  if (self) self.hidden = true;
}

// Claude's reply: "# Title" (or "Title: ...") on the first line, the write-up below
function parseAnswer(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```[\w-]*\n([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const ls = t.split('\n');
  const i = ls.findIndex(l => l.trim());
  if (i < 0) return { title: '', body: '' };
  let title = ls[i].trim().replace(/^#+\s*/, '').replace(/^\*\*(.*)\*\*$/, '$1').replace(/^title\s*:\s*/i, '').trim();
  let body = ls.slice(i + 1).join('\n').trim().replace(/^(?:write-?up|body)\s*:\s*/i, '');
  if (!body && title.length > 120) { body = title; title = ''; }   // one paragraph and no title line
  return { title: title.slice(0, 300), body };
}

function entryPrompt(E, v) {
  const g = goalOf(E.gid);
  const m = (v.milestone_id && S.I.ms.get(+v.milestone_id)) || (E.c && E.c.milestone_id && S.I.ms.get(E.c.milestone_id));
  const task = E.c && E.c.kind === 'task' ? E.c.message : '';
  const n = E.keep.size + E.fresh.length;
  return lines([
    'Turn my rough notes into a short entry for my project journal.',
    '',
    `Project: ${g.title}${g.why ? ` (${g.why})` : ''}`,
    m ? `Step I'm on: ${m.title}` : null,
    task ? `Task I just finished: ${task}` : null,
    +v.minutes ? `Time spent: ${fmtMin(+v.minutes)}` : null,
    '',
    'My rough notes:',
    '"""',
    (v.raw || '').trim() || '(no notes: work from the photos)',
    '"""',
    n ? `I've attached ${plural(n, 'photo')} too. Mention what they show only where it adds to the record.` : null,
    '',
    `Write it in the first person, as me. Use only facts from my notes${n ? ' and photos' : ''}: don't invent results, numbers or feelings. Fix spelling and order, keep my voice, no emoji or hype.`,
    'Reply in exactly this format and nothing else:',
    '# A specific title of 3 to 9 words',
    'The write-up: 40 to 180 words, short paragraphs, "- " bullets for a list of steps or findings.',
  ]);
}

function entryValues(v) {
  const amounts = {};
  for (const [k, val] of Object.entries(v)) if (k.startsWith('amt:') && val !== '') amounts[k.slice(4)] = +val;
  return { raw: v.raw || '', body: v.body || '', message: v.message || '', minutes: +v.minutes || 0, amounts, ...(v.date ? { date: v.date } : {}) };
}

function entryModal(o = {}) {
  const c = o.commitId ? S.I.commit.get(+o.commitId) : null;
  const goals = openGoals();
  if (!c && !goals.length) { toast('Create a goal first.'); return; }
  const here = S.route.view === 'goal' && isOpen(goalOf(S.route.id)) ? S.route.id : null;
  const gid = c ? c.goal_id : (o.goalId && goalOf(o.goalId) ? +o.goalId : here || goals[0][0].id);
  const ai = S.st.ai.configured;
  const auto = c && AUTO_KINDS.includes(c.kind);
  const E = { c, gid, fresh: [], keep: new Set((c ? c.photos : []).map(p => p.id)) };
  const counts = (id, vals = {}) => (goalOf(id).trackers || []).map(t => field({ name: 'amt:' + t.name, label: cap(t.name), type: 'number', min: 0, step: 'any', placeholder: '0', half: true, value: vals[t.name] ?? '' })).join('');
  const title = !c ? 'Add to journal' : c.doc ? 'Edit entry' : c.kind === 'task' ? 'Document this task' : c.kind === 'milestone' ? 'Show what you made' : 'Write it up';
  const kicker = c && (c.kind === 'task' || c.kind === 'milestone' || c.kind === 'finish') ? `${c.kind === 'task' ? ICON.check : ICON.flag}<span>${esc(c.message)}</span>` : '';
  const hasWrite = !!(c && c.body);
  const g = goalOf(gid);
  openModal(`<form class="mform entry-form" data-form="modal" novalidate>
      <div class="ef-head"><h2>${title}</h2>
        ${c ? `<span class="ef-goal">${mark(g)}${esc(g.title)}</span>`
          : `<select name="goal_id" class="ef-goal-sel" aria-label="Goal">${goals.map(([x, d]) => `<option value="${x.id}"${x.id === gid ? ' selected' : ''}>${d ? '↳ ' : ''}${x.icon ? esc(x.icon) + ' ' : ''}${esc(x.title)}</option>`).join('')}</select>`}</div>
      ${kicker ? `<p class="ef-kicker">${kicker}</p>` : ''}
      <label class="field"><span class="lbl">What happened?</span>
        <textarea name="raw" rows="4" autofocus>${esc(c ? c.raw : '')}</textarea></label>
      <div class="ef-photos">
        <div class="ef-thumbs"></div>
        <label class="ef-add" tabindex="0" role="button">${ICON.camera}<span>Add photos</span><input type="file" accept="image/*" multiple data-files hidden></label>
      </div>
      <div class="fields">
        <label class="field half"><span class="lbl">Time spent (minutes)</span><input type="number" name="minutes" min="0" step="5" value="${c ? c.minutes : 30}"></label>
        ${auto ? '' : `<label class="field half"><span class="lbl">Day</span><input type="date" name="date" value="${c ? c.created_at.slice(0, 10) : S.st.today}" max="${S.st.today}"></label>`}
        <div class="f-slot" data-slot="counts">${counts(gid, c ? c.amounts : {})}</div>
      </div>
      <input type="hidden" name="milestone_id" value="${esc(o.msId || '')}">
      <div class="ef-ai">
        ${ai ? `<button type="button" class="btn" data-act="entry-ai">${ICON.spark} Write it up with Gemini</button>` : ''}
        <button type="button" class="btn${ai ? ' ghost' : ''}" data-act="entry-claude">${ICON.copy} ${ai ? 'Prompt for Claude' : 'Write it up with Claude'}</button>
        <button type="button" class="btn ghost" data-act="entry-self"${hasWrite ? ' hidden' : ''}>${ICON.pen} Write it myself</button>
      </div>
      <div class="ef-paste" hidden>
        <p class="muted small"><b>Prompt copied</b></p>
        <textarea data-paste rows="3" placeholder="Paste Claude's answer here" aria-label="Claude's answer"></textarea>
      </div>
      <section class="ef-write"${hasWrite ? '' : ' hidden'}>
        <label class="field"><span class="lbl">Title</span><input name="message" value="${esc(c ? c.message : '')}" maxlength="300"></label>
        <label class="field"><span class="lbl">Write-up</span><textarea name="body" rows="7">${esc(c ? c.body : '')}</textarea></label>
      </section>
      <p class="form-err" hidden></p>
      <div class="modal-actions">
        ${c && !auto ? `<button type="button" class="btn danger" data-act="del-log" data-id="${c.id}">Delete</button>` : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn primary">${c && c.doc ? 'Save' : 'Save entry'}</button>
      </div></form>`, {
    wide: true, cls: 'entry-modal',
    onMount: root => {
      drawThumbs(root, E);
      const modal = root.querySelector('.modal');
      const input = root.querySelector('[data-files]');
      input.addEventListener('change', () => { addPhotos(root, E, input.files); input.value = ''; });
      root.querySelector('.ef-add').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
      modal.addEventListener('paste', e => {
        const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter(f => f.type.startsWith('image/'));
        if (files.length) { e.preventDefault(); addPhotos(root, E, files); }
      });
      modal.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); modal.classList.add('dropping'); } });
      modal.addEventListener('dragleave', e => { if (!modal.contains(e.relatedTarget)) modal.classList.remove('dropping'); });
      modal.addEventListener('drop', e => { e.preventDefault(); modal.classList.remove('dropping'); addPhotos(root, E, e.dataTransfer.files); });
      const sel = root.querySelector('[name=goal_id]');
      if (sel) sel.addEventListener('change', () => {
        E.gid = +sel.value;
        root.querySelector('[data-slot=counts]').innerHTML = counts(E.gid);
        root.querySelector('[name=milestone_id]').value = '';
      });
      root.querySelector('[data-paste]').addEventListener('input', e => {
        const a = parseAnswer(e.target.value);
        const form = root.querySelector('form');
        if (a.title) form.elements.message.value = a.title;
        if (a.body) form.elements.body.value = a.body;
        if (a.title || a.body) showWrite(root);
      });
    },
    onSubmit: async v => {
      const b = entryValues(v);
      const photos = E.fresh.map(p => ({ data: p.data, caption: p.caption }));
      if (E.c) {
        const removed = E.c.photos.filter(p => !E.keep.has(p.id)).map(p => p.id);
        await api('PATCH', `/api/commits/${E.c.id}`, { ...b, photos, remove_photo_ids: removed });
        if (S.justDone && E.c.task_id === S.justDone) { S.justDone = null; render(); }
        toast('Saved');
      } else {
        if (!b.raw.trim() && !b.body.trim() && !photos.length && !b.minutes && !Object.keys(b.amounts).length) throw new Error('Write something, add a photo, or log some time.');
        const r = await api('POST', '/api/commits', { ...b, goal_id: E.gid, milestone_id: v.milestone_id || null, photos });
        toast(r.queued ? "Saved on your phone until your PC is back" : 'Added to your journal');
      }
    },
  });
  S.modal.entry = E;
}

// ---------------------------------------------------------------- plan: describe it, paste a plan, or a starter plan

function planPrompt(g, request) {
  const have = chambersOf(g.id);
  const kind = (KIND_OPTS.find(k => k[0] === g.kind) || [0, ''])[1].toLowerCase();
  const level = (LEVEL_OPTS.find(l => l[0] === g.level) || [0, ''])[1];
  // a first plan for something physical comes with a 3D model of it, for the goal's 3D tab
  const model = !have.length && !g.has_scene && g.kind !== 'habit';
  return lines([
    `Help me plan this: ${request || g.title}`,
    '',
    `Goal: ${g.title}${kind ? ` (${kind})` : ''}`,
    g.why ? `Why: ${g.why}` : null,
    g.level ? `Where I am now: ${level.toLowerCase()}` : null,
    `Time: about ${g.hours_per_week} hours a week${g.target_date ? `, finishing by ${fmtDate(g.target_date, true)}` : ''}.`,
    have.length ? `Steps I already have: ${have.map(m => m.title + (m.status === 'done' ? ' (done)' : '')).join('; ')}. Plan what comes after them.` : null,
    '',
    'Break it into a path of 4 to 10 steps, in order. Give each step 3 to 7 small tasks I can finish in one sitting (15 to 90 minutes each, most 20 to 45). Start each task with a verb. Make most steps include something hands-on that I could photograph or screenshot for my journal.',
    '',
    `Reply with only the plan${model ? ' (and the 3D model below, if it applies)' : ''}, in exactly this format:`,
    '## Step title',
    '- Task (30m)',
    '- Task (45m)',
    ...(model ? [
      '',
      'If what I want is to build something physical (electronics, a robot, a vehicle, furniture, a structure, a machine), also make a 3D model of the finished build, so Ant can show it on the 3D tab with every part clickable. Put it after the plan, in one ```json block. If it isn\'t something physical, leave the model out.',
      '',
      ...sceneRules('the step in your plan'),
      '',
      'Keep the model between 10 and 150 parts, shaped like this example (which is a different project):',
      '```json',
      SCENE_EXAMPLE,
      '```',
    ] : []),
  ]);
}

function drawPlan(root, P) {
  const box = root.querySelector('.plan-preview');
  const btn = root.querySelector('[data-plan-add]');
  const s = P.plans[P.mode];
  if (!s) { box.innerHTML = ''; btn.disabled = true; btn.textContent = 'Add steps'; return; }
  const ms = s.milestones || [];
  const nTasks = ms.reduce((a, m) => a + m.tasks.length, 0);
  const total = ms.reduce((a, m) => a + m.tasks.reduce((b, t) => b + t.est_min, 0), 0);
  const has = chambersOf(P.gid).length > 0;
  const src = s.source === 'gemini' ? `${ICON.spark} From Gemini` : s.source === 'pasted' ? 'From your plan' : 'Built-in plan';
  const md = ms.length && s.model;
  const model = !md ? '' : md.error ? `<p class="warnbox">The 3D model couldn't be read: ${esc(md.error)}</p>`
    : `<label class="sugg sugg-3d"><input type="checkbox" name="model" checked>
        <div><div class="sg-t"><b>${ICON.cube} 3D model</b><span class="muted small">${plural(md.parts, 'part')}</span></div>
        <ul><li>${md.title ? `${esc(md.title)}, in ` : 'In '}${plural(md.steps, 'build step')}</li>${goalOf(P.gid).has_scene ? '<li>Replaces the model this goal has</li>' : ''}</ul></div></label>`;
  box.innerHTML = `
      ${ms.length ? `<p class="src">${src} · ${plural(ms.length, 'step')} · ${plural(nTasks, 'task')}${total ? ` · about ${fmtH(total)} of work` : ''}</p>` : ''}
      ${s.warning ? `<p class="warnbox">${esc(s.warning)}</p>` : ''}
      ${s.notes && (s.source !== 'pasted' || !ms.length) ? `<p class="notes">${esc(s.notes)}</p>` : ''}
      <div class="sugg-list">${ms.map((m, i) => `<label class="sugg"><input type="checkbox" name="pick${i}" checked>
          <div><div class="sg-t"><b>${esc(m.title)}</b><span class="muted small">${m.tasks.length ? fmtMin(m.tasks.reduce((a, t) => a + t.est_min, 0)) : 'no tasks yet'}</span></div>
          <ul>${m.tasks.map(t => `<li>${esc(t.title)} <span class="muted">${fmtMin(t.est_min)}</span></li>`).join('')}</ul></div></label>`).join('')}${model}</div>
      ${ms.length && has ? `<div class="radio-row"><label><input type="radio" name="mode" value="append" checked> Add after my current steps</label>
        <label><input type="radio" name="mode" value="replace"> Replace steps I haven't started</label></div>` : ''}`;
  btn.disabled = !ms.length;
  btn.textContent = ms.length ? `Add ${plural(ms.length, 'step')}` : 'Add steps';
}

async function parsePasted(root, P) {
  const text = root.querySelector('[name=text]').value;
  const seq = ++P.seq;
  if (!text.trim()) { P.plans.paste = null; if (P.mode === 'paste') drawPlan(root, P); return; }
  const r = await api('POST', '/api/plan/parse', { text });
  if (seq !== P.seq || !S.modal || S.modal.plan !== P) return;
  P.plans.paste = r.plan;
  if (P.mode === 'paste') drawPlan(root, P);
}

async function loadStarter(root, P) {
  if (P.plans.starter) { drawPlan(root, P); return; }
  const r = await api('POST', `/api/goals/${P.gid}/suggest`, { use_ai: false });
  if (!S.modal || S.modal.plan !== P) return;
  P.plans.starter = r.suggestion;
  root.querySelector('[data-pane=starter]').innerHTML = '';
  if (P.mode === 'starter') drawPlan(root, P);
}

function planShowMode(root, P, mode) {
  P.mode = mode;
  root.querySelectorAll('[data-act=plan-mode]').forEach(b => { const on = b.dataset.mode === mode; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  root.querySelectorAll('.plan-pane').forEach(p => { p.hidden = p.dataset.pane !== mode; });
  root.querySelector('.form-err').hidden = true;
  drawPlan(root, P);
  if (mode === 'describe') root.querySelector('[name=request]').focus();
  if (mode === 'paste') {
    const ta = root.querySelector('[name=text]');
    ta.focus();
    if (ta.value.trim() && !P.plans.paste) parsePasted(root, P).catch(ex => showErr(root, ex.message));
  }
  if (mode === 'starter') loadStarter(root, P).catch(ex => showErr(root, ex.message));
}

function saveBrief(gid, text) {
  const g = goalOf(gid);
  if (g && text && text !== g.brief) api('PATCH', `/api/goals/${gid}`, { brief: text }).catch(() => {});
}

function planModal(gid, mode) {
  const g = goalOf(gid);
  const ai = S.st.ai.configured;
  const has = chambersOf(gid).length > 0;
  const P = { gid, mode: mode || 'describe', plans: {}, seq: 0, timer: 0 };
  openModal(`<form class="mform plan-form" data-form="modal" novalidate>
      <h2>${has ? 'Add steps to' : 'Plan'} ${esc(g.title)}</h2>
      <div class="seg" role="tablist" aria-label="How to plan">
        ${[['describe', 'Describe it'], ['paste', 'Paste a plan'], ['starter', 'Starter plan']].map(([k, l]) => `<button type="button" role="tab" data-act="plan-mode" data-mode="${k}">${l}</button>`).join('')}
      </div>
      <div class="plan-pane" data-pane="describe">
        <label class="field"><span class="lbl">What do you want to do?</span>
          <textarea name="request" rows="5" placeholder="${esc(DESCRIBE_HINT[g.kind] || DESCRIBE_HINT.project)}">${esc(g.brief || '')}</textarea></label>
        <div class="row">${ai ? `<button type="button" class="btn primary" data-act="plan-ai">${ICON.spark} Break it into tasks</button>` : ''}
          <button type="button" class="btn${ai ? '' : ' primary'}" data-act="plan-claude">${ICON.copy} Copy prompt for Claude</button></div>
      </div>
      <div class="plan-pane" data-pane="paste" hidden>
        <label class="field"><span class="lbl">Your plan</span>
          <textarea name="text" rows="8" placeholder="## First step&#10;- A small task (30m)&#10;- Another task (45m)&#10;## Second step&#10;- …"></textarea></label>
        <p class="muted small paste-hint"></p>
      </div>
      <div class="plan-pane" data-pane="starter" hidden><p class="muted">Loading…</p></div>
      <div class="plan-preview" aria-live="polite"></div>
      <p class="form-err" hidden></p>
      <div class="modal-actions"><span class="spacer"></span><button type="button" class="btn ghost" data-act="modal-close">Cancel</button>
        <button type="submit" class="btn primary" data-plan-add disabled>Add steps</button></div>
    </form>`, {
    wide: true,
    onMount: root => {
      root.querySelector('[name=text]').addEventListener('input', () => {
        clearTimeout(P.timer);
        P.timer = setTimeout(() => parsePasted(root, P).catch(ex => showErr(root, ex.message)), 250);
      });
    },
    onSubmit: async v => {
      const s = P.plans[P.mode];
      const picked = ((s && s.milestones) || []).map((_, i) => i).filter(i => v['pick' + i]);
      const ms = picked.map(i => s.milestones[i]);
      if (!ms.length) throw new Error('Pick at least one step.');
      // the 3D model goes in with the steps, so its build steps can point at the ones just made
      const scene = v.model && s.model && s.model.text ? { scene: s.model.text, picked: picked.map(i => i + 1) } : {};
      const r = await api('POST', `/api/goals/${gid}/roadmap`, { milestones: ms, mode: v.mode || 'append', source: s.source, ...scene });
      S.sel[gid] = null;
      if (!(S.route.view === 'goal' && S.route.id === gid && S.route.tab === 'path')) go(`#/g/${gid}`);
      if (r.scene) toast(`Added ${plural(ms.length, 'step')} and a 3D model`, null, { act: 'open-3d', id: gid, label: 'See it' });
      else if (r.scene_error) toast(`Added ${plural(ms.length, 'step')}, but not the 3D model: ${r.scene_error}`, 'error');
      else toast(`Added ${plural(ms.length, 'step')}`);
    },
  });
  S.modal.plan = P;
  planShowMode($('#modal-root'), P, P.mode);
}

// ---------------------------------------------------------------- story: Claude prompt, editing, the page to share

function storyPrompt(g) {
  const ms = chambersOf(g.id);
  const cur = g.stats.current_milestone_id;
  const steps = ms.map((m, i) => `${i + 1}. ${m.title}${m.status === 'done' ? ' (done)' : m.id === cur ? ' (doing now)' : ' (still ahead)'}`);
  const sides = kidsOf(g.id).map(k => `- ${k.title}${k.status === 'merged' || k.status === 'done' ? ' (finished)' : ''}`);
  const entries = journalEntries(g).filter(c => c.kind !== 'plan').slice().reverse().slice(-80).map(c => {
    const m = c.milestone_id ? S.I.ms.get(c.milestone_id) : null;
    const side = c.goal_id !== g.id ? goalOf(c.goal_id) : null;
    const text = (c.body || c.raw || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    const ph = (c.photos || []).map(p => `photo:${p.id}${p.caption ? ` "${p.caption}"` : ''}`);
    return `- ${c.created_at.slice(0, 10)} · ${c.message}${side ? ` [side project: ${side.title}]` : m ? ` [step: ${m.title}]` : ''}${c.minutes ? ` (${fmtMin(c.minutes)})` : ''}`
      + `${text ? `: ${text}` : ''}${ph.length ? ` [photos: ${ph.join(', ')}]` : ''}`;
  });
  return lines([
    `Compile my journal into one well-made document about my ${g.kind === 'project' ? 'project' : g.kind === 'course' ? 'course' : 'learning journey'}: "${g.title}". Write it in the first person, as me.`,
    '',
    'Return only markdown. Start with "# " and a title of 4 to 10 words. Then:',
    '- One short opening paragraph, no heading: what this is, why, and where it stands, in 2 or 3 sentences.',
    '- "## " sections that follow the journey in order, usually one per step or phase. Fold small entries together and skip steps with nothing in the journal.',
    '- In each section: what I did, what went wrong and how I fixed it, and what came out of it. Short paragraphs; "- " bullets only where they help.',
    '- Put each photo where it belongs, on its own line, exactly like ![short caption](photo:ID), using only the photo ids below, each once.',
    '- End with "## What I learned" (3 to 6 bullets) and "## What\'s next" (from the steps still ahead).',
    '- Use only these facts. Don\'t invent results, numbers, names or feelings. No emoji, no hype.',
    '',
    `Started ${g.created_at.slice(0, 10)}. Time logged: ${fmtH(g.stats.tree_minutes_all)}.${g.why ? ` Why: ${g.why}` : ''}`,
    steps.length ? `Steps:\n${steps.join('\n')}` : null,
    sides.length ? `Side projects:\n${sides.join('\n')}` : null,
    '',
    'My journal, oldest first:',
    ...(entries.length ? entries : ['(nothing yet)']),
  ]);
}

const cleanStory = s => String(s || '').trim().replace(/^```[\w-]*\s*\n/, '').replace(/\n?```\s*$/, '').trim();

function storyModal(g, mode) {
  const claude = mode === 'claude';
  openModal(`<form class="mform" data-form="modal" novalidate>
      <h2>${claude ? 'Compile it with Claude' : 'Edit your story'}</h2>
      ${claude ? `<div class="row"><button type="button" class="btn" data-act="story-copy" data-id="${g.id}">${ICON.copy} Copy the prompt</button></div>` : ''}
      <label class="field"><span class="lbl">${claude ? "Claude's answer" : 'Story'}</span>
        <textarea name="story" rows="${claude ? 12 : 18}" class="mono-ish" placeholder="${claude ? "Paste Claude's answer" : ''}">${claude ? '' : esc(g.story || '')}</textarea></label>
      <p class="form-err" hidden></p>
      <div class="modal-actions">${!claude && g.story ? `<button type="button" class="btn danger" data-act="story-clear" data-id="${g.id}">Clear it</button>` : ''}
        <span class="spacer"></span><button type="button" class="btn ghost" data-act="modal-close">Cancel</button><button type="submit" class="btn primary">Save</button></div>
    </form>`, {
    wide: true,
    onSubmit: v => {
      const story = cleanStory(v.story);
      if (!story) throw new Error(claude ? "Paste Claude's answer first." : 'The story is empty. Use Clear it to remove it.');
      return api('PATCH', `/api/goals/${g.id}`, { story }).then(() => toast('Story saved'));
    },
  });
}

const slug = s => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'story').slice(0, 60);
const toDataURL = url => fetch(url).then(r => { if (!r.ok) throw new Error('A photo is missing from the photos folder'); return r.blob(); })
  .then(b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(b); }));

// the shareable page: one HTML file with the photos inside it, readable anywhere without Ant
function storyPage(g, imgs) {
  const { title, body } = storyParts(g);
  const d = storyData(g);
  const meta = [`Started ${fmtDate(g.created_at, true)}`, `${fmtH(d.hours)} of work`, `${d.stepsDone} of ${plural(d.ms.length, 'step')} done`];
  const html = md(body, { photo: (id, cap) => {
    const P = S.I.photo.get(id), src = imgs.get(id);
    if (!P || !src) return '';
    const c = cap || P.p.caption || '';
    return `<figure><img src="${src}" alt="${esc(c)}">${c ? `<figcaption>${esc(c)}</figcaption>` : ''}</figure>`;
  } });
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--c:${g.color};--bg:#f4ecdc;--paper:#fffbf3;--ink:#2a1f14;--soft:#5a4a37;--mute:#7a6650;--line:#e4d6bd;--code:#f1e7d4}
@media (prefers-color-scheme:dark){:root{--bg:#1b1611;--paper:#241e17;--ink:#f3ead9;--soft:#d6c7ae;--mute:#ad9c83;--line:#3b3127;--code:#30281f}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:18px/1.72 "Palatino Linotype",Palatino,"Book Antiqua",Georgia,serif}
main{max-width:780px;margin:40px auto;padding:56px 64px 64px;background:var(--paper);border:1px solid var(--line);border-radius:6px;box-shadow:0 20px 50px -30px rgba(60,40,10,.5)}
@media (max-width:700px){main{margin:0;padding:32px 22px;border:0;border-radius:0}}
.kicker{font:600 13px/1.4 "Segoe UI",system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin:0 0 10px}
h1{font-size:42px;line-height:1.12;margin:0 0 14px;letter-spacing:-.01em}
.meta{font:14px/1.5 "Segoe UI",system-ui,sans-serif;color:var(--soft);margin:0 0 34px;padding-bottom:22px;border-bottom:2px solid var(--c)}
h2{font-size:26px;line-height:1.25;margin:40px 0 10px}
h3{font-size:20px;margin:28px 0 8px}
p{margin:0 0 16px}ul,ol{margin:0 0 16px;padding-left:24px}li{margin:4px 0}
blockquote{margin:0 0 16px;padding:4px 18px;border-left:3px solid var(--c);color:var(--soft);font-style:italic}
code{background:var(--code);padding:1px 6px;border-radius:4px;font:.85em Consolas,monospace}
a{color:inherit}
figure{margin:26px 0;padding:12px 12px 10px;background:#fff;border:1px solid var(--line);box-shadow:0 10px 24px -16px rgba(60,40,10,.6)}
figure img{display:block;width:100%;height:auto}
figcaption{font:italic 15px/1.4 "Palatino Linotype",Georgia,serif;color:#5a4a37;margin-top:8px;text-align:center}
footer{margin-top:48px;color:var(--mute);font:13px "Segoe UI",system-ui,sans-serif}
</style></head><body><main>
<header><p class="kicker">${esc(g.title)}</p><h1>${esc(title)}</h1><p class="meta">${meta.map(esc).join(' · ')}</p></header>
${html}
<footer>Documented with Ant · ${fmtDate(S.st.today, true)}</footer>
</main></body></html>`;
}

async function downloadStory(g, el) {
  busy(el, 'Building the page…');
  try {
    const imgs = new Map();
    for (const m of (g.story || '').matchAll(/\(photo:(\d+)\)/g)) {
      const id = +m[1], P = S.I.photo.get(id);
      if (P && !imgs.has(id)) imgs.set(id, await toDataURL(`/photos/${P.p.file}`));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([storyPage(g, imgs)], { type: 'text/html' }));
    a.download = slug(storyParts(g).title) + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Saved to Downloads');
  } finally { unbusy(el); }
}

// ---------------------------------------------------------------- photo viewer

function lightbox(cid, i) {
  const c = S.I.commit.get(+cid);
  if (!c || !c.photos.length) return;
  const many = c.photos.length > 1;
  openModal(`<div class="lb"><img class="lb-img" alt="">
      <div class="lb-bar"><span class="lb-cap"></span><span class="lb-n"></span></div>
      ${many ? `<button class="lb-nav prev" data-act="lb" data-d="-1" aria-label="Previous photo">${ICON.left}</button><button class="lb-nav next" data-act="lb" data-d="1" aria-label="Next photo">${ICON.right}</button>` : ''}
      <button class="lb-x" data-act="modal-close" aria-label="Close" autofocus>${ICON.x}</button></div>`, { cls: 'lightbox' });
  S.modal.lb = { c, i: +i || 0 };
  lbDraw();
}
function lbDraw() {
  const L = S.modal && S.modal.lb;
  if (!L) return;
  const p = L.c.photos[L.i];
  const root = $('#modal-root');
  const img = root.querySelector('.lb-img');
  img.src = `/photos/${p.file}`;
  img.alt = p.caption || `Photo ${L.i + 1} of ${L.c.message}`;
  root.querySelector('.lb-cap').textContent = p.caption || L.c.message;
  root.querySelector('.lb-n').textContent = L.c.photos.length > 1 ? `${L.i + 1} / ${L.c.photos.length}` : '';
}

// ---------------------------------------------------------------- points and celebrations

function celebrate(prev, st) {
  if (!prev.xp || !st.xp) return;
  const gained = st.xp.total - prev.xp.total;
  if (gained <= 0) return;
  const before = new Set(prev.commits.map(c => c.id));
  const fresh = st.commits.filter(c => !before.has(c.id));
  const fin = fresh.find(c => c.kind === 'finish' || (c.kind === 'merge' && goalOf(c.goal_id) && goalOf(c.goal_id).parent_id));
  const step = fresh.find(c => c.kind === 'milestone');
  const goalHit = prev.xp.today < st.xp.goal && st.xp.today >= st.xp.goal;
  const big = fin || step || goalHit || st.xp.level > prev.xp.level;
  const doneTask = fresh.find(c => c.kind === 'task' && !c.doc && c.task_id);
  // the ant asks about the journal, unless Today's own "How did it go?" card is already asking
  if (doneTask && buddyJournal() && !(S.route.view === 'today' && S.justDone === doneTask.task_id)) {
    setTimeout(() => sayIt({
      text: `Done: “${doneTask.message}”. Add a photo or a note about it?`, stay: 25000,
      actions: [{ label: 'Add to journal', run: () => ACT['doc-task']({ id: doneTask.task_id }) }],
    }), big ? 2900 : 700);
  }
  if (fin) party(ICON.flag, fin.kind === 'finish' ? 'Goal finished!' : 'Side project finished!', (goalOf(fin.goal_id) || {}).title, gained);
  else if (step) party(ICON.flag, 'Step complete!', (S.I.ms.get(step.milestone_id) || {}).title, gained);
  else if (goalHit) party(ICON.flame, 'Daily goal reached!', st.streak > 1 ? `${st.streak} days in a row` : '', gained);
  else if (st.xp.level > prev.xp.level) party(ICON.bolt, `Level ${st.xp.level}!`, `${st.xp.total} XP so far`, gained);
  else xpPop(gained);
}

let popT, partyT;
function xpPop(n) {
  const el = $('#xp-pop');
  el.textContent = `+${n} XP`;
  el.classList.remove('on');
  void el.offsetWidth;
  el.classList.add('on');
  clearTimeout(popT);
  popT = setTimeout(() => el.classList.remove('on'), 1500);
}
function party(icon, title, sub, xp) {
  const el = $('#party');
  const bits = REDUCED ? '' : Array.from({ length: 30 }, (_, i) => `<i style="--x:${(Math.random() * 2 - 1).toFixed(2)};--y:${(-0.4 - Math.random()).toFixed(2)};--r:${Math.round(Math.random() * 720 - 360)}deg;--d:${(Math.random() * 0.2).toFixed(2)}s;background:${PALETTE[i % PALETTE.length]}"></i>`).join('');
  el.innerHTML = `<div class="party-card"><div class="confetti" aria-hidden="true">${bits}</div><span class="party-i">${icon}</span><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}<em>+${xp} XP</em></div>`;
  el.classList.add('on');
  clearTimeout(partyT);
  partyT = setTimeout(() => el.classList.remove('on'), 2600);
}
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#party')) $('#party').classList.remove('on'); });

// ------------------------------------------------------------------ actions

const ACT = {
  'modal-close': () => closeModal(),
  'new-goal': () => formModal({
    title: 'New goal',
    fields: goalFields(),
    submit: 'Create',
    onSubmit: async v => {
      if (!v.title.trim()) throw new Error('Give the goal a name.');
      const r = await api('POST', '/api/goals', cleanGoal(v));
      closeModal();
      go(`#/g/${r.goal_id}`);
      if (v.plan_now) planModal(r.goal_id, 'describe');
    },
  }),
  'load-sample': async () => { await api('POST', '/api/sample'); toast('Sample loaded'); go('#/hill'); },
  entry: d => entryModal({ goalId: d.goal, msId: d.ms }),
  log: d => entryModal({ goalId: d.goal, msId: d.ms }),
  'doc-task': d => { const c = S.I.taskEntry.get(+d.id); if (c) entryModal({ commitId: c.id }); },
  'doc-entry': d => entryModal({ commitId: +d.id }),
  'rm-photo': d => {
    const E = S.modal && S.modal.entry;
    if (!E) return;
    if (d.id) E.keep.delete(+d.id);
    else if (d.new != null) E.fresh.splice(+d.new, 1);
    drawThumbs($('#modal-root'), E);
  },
  'entry-self': () => { const root = $('#modal-root'); showWrite(root); root.querySelector('[name=message]').focus(); },
  'entry-ai': async (d, el) => {
    const E = S.modal && S.modal.entry;
    if (!E) return;
    const root = $('#modal-root');
    const form = root.querySelector('form');
    const v = formValues(form);
    const b = entryValues(v);
    busy(el, 'Writing it up…');
    try {
      const r = await api('POST', '/api/ai/entry', {
        goal_id: E.gid, commit_id: E.c ? E.c.id : null, milestone_id: v.milestone_id || null,
        raw: b.raw, minutes: b.minutes, amounts: b.amounts, photos: E.fresh.map(p => ({ data: p.data })), photo_ids: [...E.keep],
      });
      if (!S.modal || S.modal.entry !== E) return;
      form.elements.message.value = r.entry.title;
      form.elements.body.value = r.entry.body;
      showWrite(root);
      root.querySelector('.form-err').hidden = true;
    } catch (ex) { if (S.modal && S.modal.entry === E) showErr(root, ex.message); } finally { unbusy(el); }
  },
  'entry-claude': async () => {
    const E = S.modal && S.modal.entry;
    if (!E) return;
    const root = $('#modal-root');
    await copyText(entryPrompt(E, formValues(root.querySelector('form'))));
    root.querySelector('.ef-paste').hidden = false;
    root.querySelector('[data-paste]').focus();
  },
  photo: d => lightbox(d.c, d.i),
  lb: d => { const L = S.modal && S.modal.lb; if (!L) return; L.i = (L.i + +d.d + L.c.photos.length) % L.c.photos.length; lbDraw(); },
  plan: d => planModal(+d.id, d.mode),
  suggest: d => planModal(+d.id, 'describe'),
  'plan-mode': d => { if (S.modal && S.modal.plan) planShowMode($('#modal-root'), S.modal.plan, d.mode); },
  'plan-ai': async (d, el) => {
    const P = S.modal && S.modal.plan;
    if (!P) return;
    const root = $('#modal-root');
    const request = root.querySelector('[name=request]').value.trim();
    if (!request) { showErr(root, 'Describe what you want first: a sentence or two is enough.'); return; }
    root.querySelector('.form-err').hidden = true;
    busy(el, 'Breaking it down… (up to a minute)');
    try {
      const r = await api('POST', `/api/goals/${P.gid}/suggest`, { use_ai: true, request });
      if (!S.modal || S.modal.plan !== P) return;
      P.plans.describe = r.suggestion;
      if (P.mode === 'describe') drawPlan(root, P);
      saveBrief(P.gid, request);
    } catch (ex) { showErr(root, ex.message); } finally { unbusy(el); }
  },
  'plan-claude': async () => {
    const P = S.modal && S.modal.plan;
    if (!P) return;
    const root = $('#modal-root');
    const request = root.querySelector('[name=request]').value.trim();
    await copyText(planPrompt(goalOf(P.gid), request));
    saveBrief(P.gid, request);
    planShowMode(root, P, 'paste');
    root.querySelector('.paste-hint').innerHTML = '<b>Prompt copied</b>';
  },
  'story-compile': async (d, el) => {
    busy(el, 'Reading your journal…');
    try {
      await api('POST', `/api/goals/${d.id}/story/ai`, {});
      toast('Your story is compiled');
    } finally { if (el.isConnected) unbusy(el); }
  },
  'story-edit': d => storyModal(goalOf(d.id), 'edit'),
  'story-claude': d => storyModal(goalOf(d.id), 'claude'),
  'scene-claude': async d => {
    const g = goalOf(d.id);
    const model = await sceneOf(g).catch(() => null);
    await copyText(scenePrompt(g, model));
    sceneModal(g, 'claude');
  },
  'scene-copy': async d => {
    const g = goalOf(d.id);
    await copyText(scenePrompt(g, await sceneOf(g).catch(() => null)));
    const h = $('#modal-root .paste-hint');
    if (h) h.innerHTML = '<b>Prompt copied</b>';
  },
  'scene-edit': d => sceneModal(goalOf(d.id), 'edit'),
  'open-3d': d => go(`#/g/${d.id}/3d`),
  'v3-show': d => { V3SHOW[d.id] = d.show; render(); },
  'page-add': d => pageModal(goalOf(d.id)),
  'page-full': d => pageFull(goalOf(d.id), true),
  'page-close': () => { if (PG) pageFull(goalOf(PG.gid), false); },
  'page-claude': async d => {
    await copyText(pagePrompt(goalOf(d.id)));
    const h = $('#modal-root .paste-hint');
    if (h) h.innerHTML = '<b>Prompt copied</b>';
  },
  'page-remove': d => confirmModal('Remove this page?', 'The page is deleted from Ant. Your steps, journal and 3D model stay as they are.',
    'Remove it', () => api('DELETE', `/api/goals/${d.id}/page`).then(() => toast('Page removed'))),
  'scene-clear': d => (S.modal && S.modal.v3p && S.modal.v3p.view && (S.modal.v3p.view.dispose(), S.modal.v3p.view = null), confirmModal('Remove this model?', 'The 3D model is deleted. Your steps and journal stay as they are, and Claude can make a new one any time.',
    'Remove it', () => api('POST', `/api/goals/${d.id}/scene`, { text: '' }).then(() => toast('Model removed')))),
  'story-copy': async d => { await copyText(storyPrompt(goalOf(d.id))); toast('Prompt copied'); },
  'story-clear': d => confirmModal('Clear this story?', 'The compiled write-up is removed. Your journal stays as it is, and you can compile it again any time.',
    'Clear it', () => api('PATCH', `/api/goals/${d.id}`, { story: '' }).then(() => toast('Cleared'))),
  'story-download': (d, el) => downloadStory(goalOf(d.id), el),
  'next-done': async d => {
    const t = S.I.task.get(+d.id);
    S.justDone = +d.id;
    try { await api('PATCH', `/api/tasks/${d.id}`, { status: 'done' }); } catch (ex) { S.justDone = null; render(); throw ex; }
    if (S.route.view !== 'today' && t && !buddyJournal()) toast(`Done: ${t.title}`, null, { label: 'Document it', act: 'doc-task', id: t.id });
  },
  'task-tomorrow': d => api('PATCH', `/api/tasks/${d.id}`, { planned_for: addDays(S.st.today, 1) }).then(() => toast('Moved to tomorrow')),
  'task-today': d => api('PATCH', `/api/tasks/${d.id}`, { planned_for: S.st.today }).then(() => toast('Added to today')),
  'next-skip': d => { S.skip.add(+d.id); render(); },
  'j-view': d => { S.jview[d.id] = d.v; render(); },
  tour: () => Tour.start(),
  'buddy-try': () => {
    sayIt({ text: 'Hi! I’ll walk in here when there’s something to remind you about.', stay: 9000 });
    if (S.st.look.desk === 'on') api('POST', '/api/buddy/poke').catch(() => {});
  },
  'tour-next': () => Tour.next(),
  'tour-back': () => Tour.back(),
  'tour-skip': () => Tour.stop(false),
  'next-continue': () => { S.justDone = null; render(); },
  'edit-goal': d => {
    const g = goalOf(d.id);
    const statusOpts = g.status === 'merged' ? [] : [{ name: 'status', label: 'Status', type: 'select', value: g.status, options: [['active', 'Active'], ['paused', 'Paused'], ['done', 'Finished'], ['archived', 'Archived']] }];
    formModal({
      title: 'Edit goal', fields: [...goalFields(g), ...statusOpts], submit: 'Save',
      danger: { label: 'Delete', act: 'delete-goal', id: g.id },
      onSubmit: v => api('PATCH', `/api/goals/${g.id}`, { ...cleanGoal(v), ...(v.status ? { status: v.status } : {}) }),
    });
  },
  'delete-goal': d => {
    const g = goalOf(d.id);
    const n = treeIds(g).length - 1;
    confirmModal('Delete this goal?', `“${esc(g.title)}”${n ? ` and its ${plural(n, 'side project')}` : ''} will be deleted with all steps, tasks, journal entries and photos. This can't be undone.`,
      'Delete', async () => { await api('DELETE', `/api/goals/${g.id}`); if (!PHONE.matches) go(g.parent_id ? `#/g/${g.parent_id}` : '#/hill'); toast('Deleted'); });
  },
  menu: (d, el) => {
    const wrap = el.closest('.menu-wrap');
    const on = !wrap.classList.contains('open');
    wrap.classList.toggle('open', on);
    el.setAttribute('aria-expanded', on);
    if (on) { const f = wrap.querySelector('.menu-i'); if (f) f.focus(); }
  },
  'reopen-goal': d => api('PATCH', `/api/goals/${d.id}`, { status: 'active' }).then(() => toast('Reopened')),
  'finish-goal': d => {
    const g = goalOf(d.id);
    confirmModal('Finish this goal?', `“${esc(g.title)}” moves to Finished. It stays in your colony, and its story page stays.`, 'Finish',
      () => api('PATCH', `/api/goals/${g.id}`, { status: 'done' }));
  },
  branch: d => {
    const p = goalOf(d.id);
    formModal({
      title: 'Start a side project',
      fields: [
        { name: 'title', label: 'Side project', placeholder: 'Temperature logger · Practice exam', autofocus: true },
        { name: 'hours_per_week', label: 'Hours per week', type: 'number', min: 0, max: p.hours_per_week, step: 0.5, value: Math.max(1, Math.round(p.hours_per_week / 2 * 2) / 2), half: true },
        { name: 'target_date', label: 'Finish by (optional)', type: 'date', half: true },
        { name: 'fork_milestone_id', type: 'hidden', value: p.stats.current_milestone_id || '' },
        { name: 'kind', type: 'hidden', value: 'project' },
      ],
      submit: 'Start',
      onSubmit: async v => {
        if (!v.title.trim()) throw new Error('Name the side project.');
        const r = await api('POST', `/api/goals/${p.id}/branch`, { ...cleanGoal(v), fork_milestone_id: v.fork_milestone_id || null });
        closeModal();
        go(`#/g/${r.goal_id}`);
        toast('Side project started');
      },
    });
  },
  merge: d => {
    const b = goalOf(d.id);
    const p = goalOf(b.parent_id);
    const open = (S.I.tasksBy.get(b.id) || []).filter(t => t.status === 'todo').length;
    formModal({
      title: `Finish ${b.title}`,
      intro: open ? `The ${plural(open, 'open task')} here will be dropped.` : '',
      fields: [
        { name: 'note', label: 'What did you get out of it? (optional)', type: 'textarea', rows: 3 },
        { name: 'merge_milestone_id', type: 'hidden', value: p.stats.current_milestone_id || '' },
      ],
      submit: 'Finish & go back',
      onSubmit: async v => {
        await api('POST', `/api/goals/${b.id}/merge`, { merge_milestone_id: v.merge_milestone_id || null, note: v.note });
        closeModal();
        go(`#/g/${p.id}`);
      },
    });
  },
  'select-ms': d => { S.sel[d.goal] = +d.id; render(); },
  'open-goal': d => go(`#/g/${d.id}`),
  'open-ms': d => { S.sel[d.goal] = +d.id; go(`#/g/${d.goal}`); },
  settings: () => settingsModal(),
  phone: () => { if (S.modal) closeModal(); phoneModal(); },
  'phone-setup': (d, el) => { busy(el, 'Asking Tailscale'); return phoneCall('POST', '/api/phone/setup', null, el); },
  'phone-code': () => phoneCall('POST', '/api/phone/code'),
  'phone-off': (d, el) => { busy(el, 'Stopping'); return phoneCall('POST', '/api/phone/off', null, el); },
  'phone-forget': d => phoneCall('POST', '/api/phone/forget', { id: d.id }),
  'push-on': (d, el) => { busy(el, 'Turning on'); return pushOn().finally(() => unbusy(el)); },
  'push-off': () => pushOff(),
  'relay-copy': async d => { await copyText(d.text); toast('Copied'); },
  'relay-off': (d, el) => relayCall('/api/phone/relay/off', el, 'Disconnecting'),
  'relay-test': async (d, el) => {
    busy(el, 'Sending');
    try {
      await api('POST', '/api/phone/relay/test');
      toast('Sent through the relay: it shows up in a moment');
      const P = S.modal && S.modal.phone;
      if (P) relayLoad(P);
    } catch (ex) {
      const e = $('#modal-root .ph-relay .form-err');
      if (e) { e.textContent = cap(ex.message); e.hidden = false; }
    } finally { unbusy(el); }
  },
  'push-test': async (d, el) => { busy(el, 'Sending'); try { await api('POST', '/api/push/test'); toast('Sent: it shows up in a moment'); } finally { unbusy(el); } },
  'pair-here': () => {
    document.body.classList.remove('pairing');
    pairScreen.safari = true;
    pairScreen();
  },
  'add-ms': d => formModal({
    title: 'Add a step',
    fields: [{ name: 'title', label: 'Step', placeholder: 'Chapter 3 · Wire up the sensor', autofocus: true }, { name: 'detail', label: 'Detail (optional)', type: 'textarea', rows: 2 }],
    submit: 'Add',
    onSubmit: async v => {
      if (!v.title.trim()) throw new Error('Name the step.');
      const r = await api('POST', '/api/milestones', { goal_id: +d.goal, ...v });
      S.sel[d.goal] = r.milestone_id;
      if (!(S.route.view === 'goal' && S.route.id === +d.goal && S.route.tab === 'path')) go(`#/g/${d.goal}`);
      else render();
    },
  }),
  'edit-ms': d => {
    const m = S.I.ms.get(+d.id);
    formModal({
      title: 'Edit step',
      fields: [{ name: 'title', label: 'Step', value: m.title }, { name: 'detail', label: 'Detail', type: 'textarea', rows: 3, value: m.detail }],
      danger: { label: 'Delete', act: 'delete-ms', id: m.id },
      onSubmit: v => api('PATCH', `/api/milestones/${m.id}`, v),
    });
  },
  'delete-ms': d => {
    const m = S.I.ms.get(+d.id);
    const n = tasksOfMs(m.id).length;
    confirmModal('Delete this step?', `“${esc(m.title)}”${n ? ` and its ${plural(n, 'task')}` : ''} will be deleted. Your journal entries stay.`, 'Delete',
      () => api('DELETE', `/api/milestones/${m.id}`));
  },
  'ms-done': d => api('PATCH', `/api/milestones/${d.id}`, { status: d.v }),
  'ms-move': d => api('POST', `/api/milestones/${d.id}/move`, { dir: +d.dir }),
  'toggle-task': async d => {
    const t = S.I.task.get(+d.id);
    const wasDone = t.status === 'done';
    await api('PATCH', `/api/tasks/${t.id}`, { status: wasDone ? 'todo' : 'done' });
    if (wasDone) return;
    if (!REDUCED) document.querySelectorAll(`.task [data-act="toggle-task"][data-id="${t.id}"]`).forEach(b => b.closest('.task').classList.add('pop'));
    if (!buddyJournal()) toast(`Done: ${t.title}`, null, { label: 'Document it', act: 'doc-task', id: t.id });   // else the ant asks
  },
  'task-move': d => api('POST', `/api/tasks/${d.id}/move`, { dir: +d.dir }),
  'edit-task': d => {
    const t = S.I.task.get(+d.id);
    formModal({
      title: 'Edit task',
      fields: [
        { name: 'title', label: 'Task', value: t.title },
        { name: 'est_min', label: 'Minutes', type: 'number', min: 5, step: 5, value: t.est_min, half: true },
        { name: 'due', label: 'Due (optional)', type: 'date', value: t.due || '', half: true },
        { name: 'milestone_id', label: 'Step', type: 'select', value: t.milestone_id || '', options: stepOpts(t.goal_id, '(no step)') },
      ],
      danger: { label: 'Delete', act: 'delete-task', id: t.id },
      onSubmit: v => api('PATCH', `/api/tasks/${t.id}`, { ...v, est_min: +v.est_min, due: v.due || null, milestone_id: v.milestone_id || null }),
    });
  },
  'delete-task': async d => { await api('DELETE', `/api/tasks/${d.id}`); closeModal(); },
  'add-res': d => resModal({ goal_id: +d.goal }),
  'edit-res': d => resModal(S.I.res.get(+d.id)),
  'delete-res': async d => { await api('DELETE', `/api/resources/${d.id}`); closeModal(); },
  'res-start': d => api('PATCH', `/api/resources/${d.id}`, { status: 'active' }).then(() => toast('Moved to Using now')),
  'res-done': d => api('PATCH', `/api/resources/${d.id}`, { status: 'done' }).then(() => toast('Finished')),
  'res-log': d => {
    const r = S.I.res.get(+d.id);
    formModal({
      title: r.title,
      fields: [
        { name: 'amount', label: `How many ${r.unit || 'units'}?`, type: 'number', min: 0, step: 1, value: 1, half: true },
        { name: 'minutes', label: 'Minutes', type: 'number', min: 0, step: 5, value: 45, half: true },
      ],
      submit: 'Log',
      onSubmit: v => api('POST', `/api/resources/${r.id}/log`, { amount: +v.amount, minutes: +v.minutes }).then(() => toast('Logged')),
    });
  },
  'del-log': d => {
    const c = S.I.commit.get(+d.id);
    if (!c) return;
    if (!c.doc) return api('DELETE', `/api/commits/${c.id}`).then(() => { if (S.modal) closeModal(); });
    confirmModal('Delete this entry?', `“${esc(c.message)}”${c.photos.length ? ` and its ${plural(c.photos.length, 'photo')}` : ''} will be removed from your journal. This can't be undone.`,
      'Delete', () => api('DELETE', `/api/commits/${c.id}`).then(() => toast('Deleted')));
  },
};

function resModal(r) {
  const editing = !!r.id;
  formModal({
    title: editing ? 'Edit resource' : 'Add a resource',
    fields: [
      { name: 'title', label: 'Title', value: r.title, placeholder: 'Calculus by Stewart', autofocus: true },
      { name: 'kind', label: 'Kind', type: 'select', value: r.kind || 'book', half: true, options: [['book', 'Book'], ['course', 'Course'], ['video', 'Videos'], ['article', 'Article'], ['tool', 'Tool'], ['other', 'Other']] },
      ...(editing ? [] : [{ name: 'status', label: 'Status', type: 'select', value: 'active', half: true, options: [['active', 'Using now'], ['queued', 'Up next'], ['done', 'Already finished']] }]),
      { name: 'unit', label: 'Counted in', value: r.unit || 'chapters', half: true, placeholder: 'chapters, lessons, pages…' },
      { name: 'total', label: 'How many in total', type: 'number', min: 0, value: r.total || 0, half: true },
      { type: 'more', label: 'More', fields: [
        { name: 'author', label: 'Author or provider', value: r.author },
        { name: 'url', label: 'Link', value: r.url, placeholder: 'https://…' },
        { name: 'milestone_id', label: 'Step', type: 'select', value: r.milestone_id || '', options: stepOpts(r.goal_id, '(whole goal)') },
      ] },
    ],
    danger: editing ? { label: 'Delete', act: 'delete-res', id: r.id } : null,
    submit: editing ? 'Save' : 'Add',
    onSubmit: v => {
      if (!v.title.trim()) throw new Error('Give it a title.');
      const body = { ...v, total: +v.total || 0, milestone_id: v.milestone_id || null };
      return editing ? api('PATCH', `/api/resources/${r.id}`, body) : api('POST', '/api/resources', { ...body, goal_id: r.goal_id });
    },
  });
}

const FORMS = {
  relay: async (v, form) => {
    const P = S.modal && S.modal.phone, err = form.parentElement.querySelector('.form-err');
    const btn = form.querySelector('[type=submit]');
    err.hidden = true;
    if (!v.url.trim()) { form.querySelector('[name=url]').focus(); return; }
    busy(btn, 'Connecting');
    try {
      const r = await api('POST', '/api/phone/relay', { url: v.url.trim(), token: v.token.trim() });
      if (P && S.modal.phone === P) { P.relay = r; relayDraw(P); }
    } catch (ex) { err.textContent = cap(ex.message); err.hidden = false; } finally { unbusy(btn); }
  },
  pair: async (v, form) => {
    const err = form.querySelector('.form-err');
    err.hidden = true;
    try {
      await api('POST', '/api/phone/pair', { code: v.code });
    } catch (ex) { err.textContent = cap(ex.message); err.hidden = false; return; }
    document.body.classList.remove('pairing');
    $('#main').innerHTML = '<div class="boot">Waking the colony…</div>';
    await api('GET', '/api/state');
  },
  'quick-task': async (v, form) => {
    const title = v.title.trim();
    if (!title) { form.querySelector('[name=title]').focus(); return; }
    S.qaGoal = +v.goal;
    await api('POST', '/api/tasks', { goal_id: +v.goal, title, est_min: +v.est || 30, today: true });
    toast(`Added to today: ${title}`);
    const again = document.querySelector('form[data-form="quick-task"] input[name=title]');
    if (again) again.focus();
  },
  'add-task': async (v, form) => {
    if (!v.title.trim()) return;
    await api('POST', '/api/tasks', { goal_id: +form.dataset.goal, milestone_id: +form.dataset.ms, title: v.title, est_min: +v.est || 30 });
    const again = document.querySelector(`form[data-form="add-task"][data-ms="${form.dataset.ms}"] input[name=title]`);
    if (again) again.focus();
  },
};

// a custom colour swatch: the colour picker sets its radio's value and selects it
document.addEventListener('input', e => {
  if (!e.target.matches || !e.target.matches('input[type=color][data-custom]')) return;
  const sw = e.target.closest('.sw');
  const radio = sw.querySelector('input[type=radio]');
  radio.value = e.target.value;
  radio.checked = true;
  sw.style.setProperty('--sw', e.target.value);
});

// ------------------------------------------------------------------ events

function formValues(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.type !== 'file') o[el.name] = el.value;
  }
  return o;
}

document.addEventListener('submit', async e => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const v = formValues(form);
  const btn = form.querySelector('[type=submit], button:not([type])');
  if (form.dataset.form === 'modal') {
    if (!S.modal || !S.modal.onSubmit) return;
    const token = S.modal;
    const err = form.querySelector('.form-err');
    if (btn) btn.disabled = true;
    try {
      await S.modal.onSubmit(v, form);
      token.saved = true;
      if (S.modal === token) closeModal();
    } catch (ex) {
      if (err && S.modal === token) { err.textContent = ex.message; err.hidden = false; } else toast(ex.message, 'error');
    } finally { if (btn && btn.isConnected) btn.disabled = false; }
    return;
  }
  const fn = FORMS[form.dataset.form];
  if (!fn) return;
  if (btn) btn.disabled = true;
  try { await fn(v, form); } catch (ex) { toast(ex.message, 'error'); } finally { if (btn && btn.isConnected) btn.disabled = false; }
});

let downOnBack = false;
document.addEventListener('mousedown', e => { downOnBack = e.target.classList.contains('modal-back'); });
const closeMenus = except => document.querySelectorAll('.menu-wrap.open').forEach(w => {
  if (w === except) return;
  w.classList.remove('open');
  const b = w.querySelector('[data-act="menu"]');
  if (b) b.setAttribute('aria-expanded', 'false');
});
document.addEventListener('click', async e => {
  if (e.target.closest && e.target.closest('#haptic')) return;
  closeCtx();
  if (e.target.classList.contains('modal-back') && downOnBack) { closeModal(); return; }
  // a click anywhere closes open menus, except a click on the button that toggles that menu
  const toggler = e.target.closest('[data-act="menu"]');
  closeMenus(toggler ? toggler.closest('.menu-wrap') : null);
  const el = e.target.closest('[data-act]');
  // links are plain elements, not <a href>: no address at the bottom on hover, and Ctrl+click can't open a browser window
  const link = e.target.closest('[data-href], [data-url]');
  if (link && !(el && link.contains(el))) {
    e.preventDefault();
    if (link.dataset.url) window.open(link.dataset.url, '_blank', 'noopener');
    else go(link.dataset.href);
    return;
  }
  if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  try { await fn(el.dataset, el, e); } catch (ex) { toast(ex.message, 'error'); }
});

document.addEventListener('keydown', e => {
  // the browser's own shortcuts (print, save page, find, view source, caret browsing…) have no place in Ant
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
  if ((mod && /^[dfghjopsu]$/i.test(e.key)) || /^F[1367]$/.test(e.key)) { e.preventDefault(); return; }
  // Ctrl + and Ctrl − change Ant's own text size, not the browser's zoom
  if (mod && /^[=+\-0]$/.test(e.key)) { e.preventDefault(); if (!e.repeat) textSize(e.key === '0' ? 0 : e.key === '-' ? -1 : 1); return; }
  if (Tour.on) { Tour.key(e); return; }
  if (ctx.el && ctxKey(e)) return;
  if (e.key === 'Escape' && PG && PG.full && !S.modal) { pageFull(goalOf(PG.gid), false); return; }
  if (e.key === 'Escape' && S.modal) { closeModal(); return; }
  if (S.modal && S.modal.lb && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { ACT.lb({ d: e.key === 'ArrowLeft' ? -1 : 1 }); return; }
  if (e.key === 'Escape' && $('.menu-wrap.open')) {
    const btn = $('.menu-wrap.open [data-act="menu"]');
    closeMenus(null);
    if (btn) btn.focus();
    return;
  }
  const el = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && el.getAttribute && el.getAttribute('role') === 'button' && el.dataset.act) {
    e.preventDefault(); el.click(); return;
  }
  if (e.key === 'Enter' && el.dataset && (el.dataset.href || el.dataset.url)) { e.preventDefault(); el.click(); return; }
  const typing = /^(input|textarea|select)$/i.test(el.tagName || '') || el.isContentEditable;
  if (S.modal || typing || e.ctrlKey || e.metaKey || e.altKey || !S.st) return;
  if (e.key === 'j' || e.key === 'l' || e.key === 'c') { e.preventDefault(); entryModal(); }
  else if (e.key === 'n') { e.preventDefault(); ACT['new-goal'](); }
  else if (e.key === 't') go('#/today');
  else if (e.key === 'h') go('#/hill');
});

// tooltips
const tip = $('#tip');
document.addEventListener('mouseover', e => {
  const el = e.target.closest && e.target.closest('[data-tip]');
  if (!el) { tip.classList.remove('on'); return; }
  tip.textContent = el.dataset.tip;
  tip.classList.add('on');
});
document.addEventListener('mousemove', e => {
  if (!tip.classList.contains('on')) return;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY + 16;
  if (x + w > innerWidth - 8) x = e.clientX - w - 10;
  if (y + h > innerHeight - 8) y = e.clientY - h - 12;
  tip.style.transform = `translate(${x}px, ${y}px)`;
});
document.addEventListener('mouseleave', () => tip.classList.remove('on'));

// ------------------------------------------------------------------ right-click
// Ant's own menu in place of the browser's: what you can do with the thing under the pointer

const ctx = { el: null, field: null, sel: null, copy: '', back: null };
const it = (label, icon, act, data = {}, o = {}) => ({ label, icon, act, data, ...o });
const idIn = (el, act) => { const b = el.querySelector(`[data-act="${act}"][data-id]`); return b ? +b.dataset.id : null; };
const hashAt = el => { const a = el.closest('[data-href]'); return a ? a.dataset.href : null; };
const TEXT_IN = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=number], input[type=password]';

function fieldMenu(f) {
  let has = false;
  try { has = f.selectionEnd > f.selectionStart; } catch { has = !!getSelection().toString(); }
  const ro = f.readOnly || f.disabled;
  return [
    it('Cut', ICON.cut, 'ctx-edit', { cmd: 'cut' }, { key: 'Ctrl+X', off: !has || ro }),
    it('Copy', ICON.copy, 'ctx-edit', { cmd: 'copy' }, { key: 'Ctrl+C', off: !has }),
    it('Paste', ICON.paste, 'ctx-edit', { cmd: 'paste' }, { key: 'Ctrl+V', off: ro }),
    '-',
    it('Select all', null, 'ctx-edit', { cmd: 'selectAll' }, { key: 'Ctrl+A' }),
  ];
}

function taskMenu(id) {
  const t = S.I.task.get(id);
  if (!t) return null;
  const done = t.status === 'done';
  const entry = done ? S.I.taskEntry.get(t.id) : null;
  const onToday = todayItems().some(x => x.task.id === id && !x.done);
  const items = [it(done ? 'Mark not done' : 'Mark done', done ? ICON.back : ICON.check, 'toggle-task', { id })];
  if (!done) items.push(onToday ? it('Move to tomorrow', ICON.right, 'task-tomorrow', { id }) : it('Do today', ICON.sun, 'task-today', { id }));
  if (entry) items.push(it(entry.doc ? 'Open journal entry' : 'Document it', entry.doc ? ICON.journal : ICON.camera, 'doc-task', { id }));
  items.push(it('Edit task', ICON.edit, 'edit-task', { id }));
  if (!(S.route.view === 'goal' && S.route.id === t.goal_id)) items.push(it('Open goal', ICON.next, 'ctx-go', { href: `#/g/${t.goal_id}` }));
  items.push('-', it('Delete task', ICON.trash, 'ctx-del-task', { id }, { danger: true }));
  return items;
}

function goalMenu(id) {
  const g = goalOf(id);
  if (!g) return null;
  const here = S.route.view === 'goal' && S.route.id === g.id;
  const items = [];
  if (!here || S.route.tab !== 'path') items.push(it('Open', ICON.next, 'ctx-go', { href: `#/g/${g.id}` }));
  if (!here || S.route.tab !== 'journal') items.push(it('Open journal', ICON.journal, 'ctx-go', { href: `#/g/${g.id}/journal` }));
  if (isOpen(g)) items.push(it('Add to journal', ICON.camera, 'entry', { goal: g.id }));
  if (isOpen(g) && !g.parent_id) items.push(it('Start a side project', ICON.side, 'branch', { id: g.id }));
  items.push(it('Edit goal', ICON.edit, 'edit-goal', { id: g.id }), '-', it('Delete goal', ICON.trash, 'delete-goal', { id: g.id }, { danger: true }));
  return items;
}

function stepMenu(gid, id) {
  const m = S.I.ms.get(id), g = goalOf(gid);
  if (!m || !g) return null;
  const items = [];
  if (!(S.route.view === 'goal' && S.route.id === g.id && selectedMs(g) === m.id)) items.push(it('Open step', ICON.next, 'open-ms', { goal: g.id, id }));
  if (isOpen(g)) items.push(it('Add to journal', ICON.camera, 'entry', { goal: g.id, ms: id }));
  items.push(m.status === 'done' ? it('Reopen step', ICON.back, 'ms-done', { id, v: 'todo' }) : it('Mark step done', ICON.check, 'ms-done', { id, v: 'done' }));
  items.push(it('Edit step', ICON.edit, 'edit-ms', { id }), '-', it('Delete step', ICON.trash, 'delete-ms', { id }, { danger: true }));
  return items;
}

function entryMenu(id) {
  const c = S.I.commit.get(id);
  if (!c) return null;
  const items = [it(c.doc ? 'Edit entry' : 'Write it up', c.doc ? ICON.edit : ICON.pen, 'doc-entry', { id })];
  if (c.photos && c.photos.length) items.push(it(c.photos.length > 1 ? 'Open photos' : 'Open photo', ICON.camera, 'photo', { c: id, i: 0 }));
  items.push(it('Copy text', ICON.copy, 'ctx-copy-entry', { id }));
  if (!AUTO_KINDS.includes(c.kind)) items.push('-', it('Delete entry', ICON.trash, 'del-log', { id }, { danger: true }));
  return items;
}

function resMenu(id) {
  const r = S.I.res.get(id);
  if (!r) return null;
  const items = [];
  if (r.status === 'queued') items.push(it('Start it', ICON.play, 'res-start', { id }));
  else if (r.status !== 'done') items.push(it(`Log ${r.unit || 'progress'}`, ICON.plus, 'res-log', { id }));
  if (r.status !== 'done') items.push(it('Mark finished', ICON.check, 'res-done', { id }));
  if (r.url) items.push(it('Open link', ICON.next, 'ctx-open', { url: r.url }), it('Copy link', ICON.copy, 'ctx-copy', { text: r.url }));
  items.push(it('Edit', ICON.edit, 'edit-res', { id }), '-', it('Delete', ICON.trash, 'ctx-del-res', { id }, { danger: true }));
  return items;
}

function backMenu() {
  const g = S.route.view === 'goal' ? goalOf(S.route.id) : null;
  const items = [];
  if (S.st.goals.some(x => x.status === 'active')) items.push(it('Add a task for today', ICON.plus, 'ctx-quick'));
  items.push(it('Add to journal', ICON.camera, 'entry', g && isOpen(g) ? { goal: g.id } : {}, { key: 'J' }), it('New goal', ICON.flag, 'new-goal', {}, { key: 'N' }), '-');
  if (S.route.view !== 'hill') items.push(it('Colony', ICON.hill, 'ctx-go', { href: '#/hill' }, { key: 'H' }));
  if (S.route.view !== 'today') items.push(it('Today', ICON.sun, 'ctx-go', { href: '#/today' }, { key: 'T' }));
  items.push(it('Settings', ICON.gear, 'settings'), it('Guide', ICON.guide, 'tour'));
  return items;
}

// the menu for whatever was clicked; null means no menu at all
function ctxFor(t) {
  const field = t.closest(TEXT_IN);
  if (field) return fieldMenu(field);
  if (t.closest('#tour, #buddy, #toast')) return null;
  const sel = getSelection();
  const picked = sel && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).intersectsNode(t) ? sel.toString().trim() : '';
  ctx.copy = picked;
  const copy = picked ? [it('Copy', ICON.copy, 'ctx-copy', {}, { key: 'Ctrl+C' })] : [];
  const img = t.closest('img[src^="/photos/"]');
  const photo = img ? [it('Copy photo', ICON.copy, 'ctx-copy-img', { src: img.getAttribute('src') })] : [];
  if (t.closest('#modal-root')) return [...copy, ...photo].length ? [...copy, ...photo] : null;
  const pick = () => {
    let el, id;
    if ((el = t.closest('[data-url]'))) return [it('Open link', ICON.next, 'ctx-open', { url: el.dataset.url }), it('Copy link', ICON.copy, 'ctx-copy', { text: el.dataset.url })];
    if ((el = t.closest('.task'))) return taskMenu(idIn(el, 'toggle-task'));
    if ((el = t.closest('.next, .home-next')) && (id = idIn(el, 'next-done')) && !t.closest('a, [data-href]')) return taskMenu(id);
    if ((el = t.closest('.day-t'))) return taskMenu(idIn(el, 'task-today'));
    if ((el = t.closest('.j-card, .j-row, .j-mark')) && (id = idIn(el, 'doc-entry') || idIn(el, 'del-log'))) return entryMenu(id);
    if ((el = t.closest('.res-card'))) return resMenu(idIn(el, 'edit-res'));
    if ((el = t.closest('[data-act="select-ms"], [data-act="open-ms"]'))) return stepMenu(+el.dataset.goal, +el.dataset.id);
    if ((el = t.closest('[data-act="open-goal"]'))) return goalMenu(+el.dataset.id);
    const m = /^#\/g\/(\d+)/.exec(hashAt(t) || '');
    if (m) return goalMenu(+m[1]);
    if (t.closest('.goal-head, .tabs') && S.route.view === 'goal') return goalMenu(S.route.id);
    return null;
  };
  const own = pick();
  if (own) return [...copy, ...(copy.length ? ['-'] : []), ...photo, ...own];
  if (copy.length || photo.length) return [...copy, ...photo];
  return S.modal || PHONE.matches ? null : backMenu();
}

function openCtx(items, x, y, kb) {
  if (PHONE.matches) { Phone.actionSheet(items); return; }
  closeCtx();
  const clean = items.filter((v, i, a) => v !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
  const attrs = d => Object.entries(d).map(([k, v]) => ` data-${k}="${esc(String(v))}"`).join('');
  const m = document.createElement('div');
  m.id = 'ctx';
  m.className = 'menu ctx';
  m.setAttribute('role', 'menu');
  m.innerHTML = clean.map(v => v === '-' ? '<hr>'
    : `<button class="menu-i${v.danger ? ' danger' : ''}" role="menuitem" data-act="${v.act}"${attrs(v.data)}${v.off ? ' disabled' : ''}>${v.icon || '<span class="i"></span>'}<span class="ctx-l">${esc(v.label)}</span>${v.key ? `<kbd>${v.key}</kbd>` : ''}</button>`).join('');
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  if (x + w > innerWidth - 6) x = Math.max(6, x - w);
  if (y + h > innerHeight - 6) y = Math.max(6, innerHeight - h - 6);
  m.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  ctx.el = m;
  if (kb) { const f = m.querySelector('.menu-i:not(:disabled)'); if (f) f.focus(); }
}

function closeCtx(refocus) {
  if (!ctx.el) return;
  const inside = ctx.el.contains(document.activeElement);
  ctx.el.remove();
  ctx.el = null;
  if (refocus && inside && ctx.back && ctx.back.isConnected) ctx.back.focus();
}

document.addEventListener('contextmenu', e => {
  if (PHONE.matches) {        // a phone: an action sheet, and text boxes keep their own menu
    const t = e.target instanceof Element ? e.target : e.target.parentElement;
    if (t && t.closest(TEXT_IN)) return;
    e.preventDefault();
    if (t && S.st && !Tour.on) Phone.contextMenu(t);
    return;
  }
  e.preventDefault();
  tip.classList.remove('on');
  closeMenus(null);
  const t = e.target instanceof Element ? e.target : e.target.parentElement;
  if (!t || Tour.on || !S.st || t.closest('#ctx')) { closeCtx(); return; }
  const items = ctxFor(t);
  if (!items || !items.length) { closeCtx(); return; }
  const field = t.closest(TEXT_IN);
  ctx.field = field;
  ctx.sel = null;
  if (field) { try { ctx.sel = [field.selectionStart, field.selectionEnd]; } catch {} }
  ctx.back = document.activeElement;
  const kb = e.button !== 2;
  let x = e.clientX, y = e.clientY;
  if (kb) { const r = t.getBoundingClientRect(); x = r.left + Math.min(24, r.width / 2); y = r.top + Math.min(r.height, 28); }
  openCtx(items, x, y, kb);
});
// clicks in the menu must not take focus from a text box, so Cut and Copy still see its selection
document.addEventListener('mousedown', e => {
  if (!ctx.el) return;
  if (ctx.el.contains(e.target)) e.preventDefault();
  else closeCtx();
});
addEventListener('blur', () => closeCtx());
addEventListener('resize', () => closeCtx());
addEventListener('hashchange', () => closeCtx());
document.addEventListener('scroll', () => closeCtx(), true);

function ctxKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); closeCtx(true); return true; }
  const items = [...ctx.el.querySelectorAll('.menu-i:not(:disabled)')];
  const i = items.indexOf(document.activeElement);
  let n = -1;
  if (e.key === 'ArrowDown') n = i < 0 ? 0 : (i + 1) % items.length;
  else if (e.key === 'ArrowUp') n = i <= 0 ? items.length - 1 : i - 1;
  else if (e.key === 'Home') n = 0;
  else if (e.key === 'End') n = items.length - 1;
  if (n >= 0 && items.length) { e.preventDefault(); items[n].focus(); return true; }
  if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); items[i].click(); return true; }
  closeCtx(e.key === 'Tab');
  return e.key === 'Tab' ? (e.preventDefault(), true) : false;
}

Object.assign(ACT, {
  'ctx-go': d => go(d.href),
  'ctx-open': d => { window.open(d.url, '_blank', 'noopener'); },
  'ctx-copy': async d => { await copyText(d.text || ctx.copy); toast(d.text ? 'Link copied' : 'Copied'); },
  'ctx-copy-entry': async d => {
    const c = S.I.commit.get(+d.id);
    if (!c) return;
    const body = (c.body || c.raw || '').replace(/!\[[^\]]*\]\(photo:\d+\)\n?/g, '').trim();
    await copyText(body ? `${c.message}\n\n${body}` : c.message);
    toast('Copied');
  },
  'ctx-copy-img': async d => {
    const img = new Image();
    img.src = d.src;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Photo copied');
  },
  'ctx-edit': async d => {
    const f = ctx.field;
    if (!f || !f.isConnected) return;
    f.focus();
    if (ctx.sel) { try { f.setSelectionRange(ctx.sel[0], ctx.sel[1]); } catch {} }
    if (d.cmd !== 'paste') { document.execCommand(d.cmd); return; }
    let text;
    try { text = await navigator.clipboard.readText(); } catch { toast('Press Ctrl+V to paste'); return; }
    document.execCommand('insertText', false, text);
  },
  'ctx-quick': () => {
    const box = () => {
      const i = $('form[data-form="quick-task"] input[name=title]');
      if (i) { i.focus(); i.scrollIntoView({ block: 'center', behavior: REDUCED ? 'auto' : 'smooth' }); }
      return !!i;
    };
    if (!box()) { addEventListener('hashchange', () => setTimeout(box), { once: true }); go('#/today'); }
  },
  'ctx-del-task': d => {
    const t = S.I.task.get(+d.id);
    if (t) confirmModal('Delete this task?', `“${esc(t.title)}” will be deleted.`, 'Delete', () => api('DELETE', `/api/tasks/${t.id}`).then(() => toast('Deleted')));
  },
  'ctx-del-res': d => {
    const r = S.I.res.get(+d.id);
    if (r) confirmModal('Delete this resource?', `“${esc(r.title)}” will be deleted.`, 'Delete', () => api('DELETE', `/api/resources/${r.id}`).then(() => toast('Deleted')));
  },
  export: () => {
    const a = document.createElement('a');
    a.href = '/api/export';
    a.download = 'ant-export.json';
    a.click();
  },
});

// ------------------------------------------------------------------ an app, not a page

// Ctrl + / Ctrl − / Ctrl 0 and Ctrl + wheel (or a pinch) step through Ant's text sizes instead of zooming the page
const SIZES = [['90', 'Small'], ['100', 'Normal'], ['110', 'Large'], ['125', 'Larger']];
function textSize(d) {
  if (!S.st) return;
  const now = SIZES.findIndex(([v]) => v === S.st.look.size);
  const k = d === 0 ? 1 : Math.max(0, Math.min(SIZES.length - 1, (now < 0 ? 1 : now) + d));
  const [v, label] = SIZES[k];
  toast(`Text size: ${label}`);
  if (v === S.st.look.size) return;
  S.st.look.size = v;
  applyLook(S.st.look);
  api('POST', '/api/settings/look', { size: v }).catch(ex => toast(ex.message, 'error'));
}
let wheelSum = 0, wheelAt = 0;
addEventListener('wheel', e => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  wheelSum += e.deltaY;
  if (Math.abs(wheelSum) < 60 || performance.now() - wheelAt < 300) return;
  textSize(wheelSum < 0 ? 1 : -1);
  wheelSum = 0;
  wheelAt = performance.now();
}, { passive: false });

// a file dropped where nothing takes it would make the window open it in place of Ant
const strayDrop = e => !e.defaultPrevented && ([...e.dataTransfer.types].includes('Files') || !(e.target.closest && e.target.closest(TEXT_IN)));
document.addEventListener('dragover', e => { if (strayDrop(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });
document.addEventListener('drop', e => { if (strayDrop(e)) e.preventDefault(); });
// nothing in the interface can be picked up and dragged away
document.addEventListener('dragstart', e => { if (!e.target.closest || !e.target.closest('[draggable="true"]')) e.preventDefault(); });

let toastT;
function toast(msg, kind, action) {
  const t = $('#toast');
  t.innerHTML = `<span class="toast-i">${kind === 'error' ? ICON.x : ICON.check}</span><span>${esc(msg)}</span>`
    + (action ? `<button class="btn sm" data-act="${action.act}" data-id="${action.id}">${esc(action.label)}</button>` : '');
  t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  t.className = 'on' + (kind ? ' ' + kind : '') + (action ? ' has-act' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; }, kind === 'error' ? 5000 : action ? 6000 : 2600);
}

// re-plan when the day rolls over or the tab comes back into view
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.st && !S.modal) api('GET', '/api/state').catch(() => {});
});

setInterval(() => { if ((S.offline || Outbox.count) && document.visibilityState === 'visible') api('GET', '/api/state').catch(() => {}); }, 30000);
addEventListener('online', () => { if (S.offline || Outbox.count) api('GET', '/api/state').catch(() => {}); });

// on a phone, keep Ant's pages and the last state so it opens even when the PC can't be reached
if (!LOCAL && 'serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});

(LOCAL ? Promise.resolve() : Outbox.load().catch(() => {})).then(() => api('GET', '/api/state')).catch(err => {
  if (err.pair) return;
  $('#main').innerHTML = `<div class="empty-card"><h2>Can't reach Ant's server</h2><p>${esc(err.message)}</p><p class="muted">Start it with <code>python main.py</code>.</p></div>`;
});
