/* Ant on a phone, built like an iPhone app rather than the desktop squeezed narrow.
   Four tabs, each with its own stack of pages. Large titles shrink into the bar as you scroll. Pages slide in
   and swipe back from the left edge. Sheets pull down to close. Rows swipe for Done, Tomorrow and Edit.
   Pull down to refresh, press and hold for actions, and reminders drop in from the top as banners.
   app.js keeps the data, the actions and the forms; when the screen is phone-sized its render() hands over here. */
const Phone = (() => {
  const ROOT = { today: '#/today', hill: '#/hill', goals: '#/goals', journal: '#/journal' };
  const NAME = { today: 'Today', hill: 'Colony', goals: 'Goals', journal: 'Journal' };
  const MARKS = ['milestone', 'finish', 'branch', 'merge'];
  const EASE = 'cubic-bezier(.32, .72, 0, 1)';
  const SLIDE = REDUCED ? 0 : 420;
  const P = {
    tab: null,           // the tab on screen; null until the first phone render
    stacks: {},          // tab -> the hashes of its pages, root first
    scroll: {},          // hash -> where its page was scrolled to, while it is off screen
    trail: [location.hash],   // hashes in history order, to tell a step back from a new page
    nextTab: null, replacing: false, popDone: false,
    busy: null,          // a slide between pages that is still running
    openRow: null,       // a row swiped open to show its buttons
    noClick: 0, sheetAt: 0, touchAt: 0,
  };

  const last = a => a[a.length - 1];
  const hashOf = r => (r.view === 'goal' ? `#/g/${r.id}${r.tab && r.tab !== 'path' ? '/' + r.tab : ''}` : r.view === 'settings' ? '#/settings' : ROOT[r.view] || ROOT.today);
  const canon = h => hashOf(parseRoute(h));
  const keyOf = h => { const r = parseRoute(h); return r.view === 'goal' ? 'g' + r.id : r.view; };
  const tabOf = view => (ROOT[view] ? view : view === 'settings' ? 'today' : 'goals');
  const titleOf = h => { const r = parseRoute(h); if (r.view === 'settings') return 'Settings'; if (r.view !== 'goal') return NAME[r.view]; const g = goalOf(r.id); return g ? g.title : ''; };
  const attrs = d => Object.entries(d || {}).map(([k, v]) => ` data-${k}="${esc(String(v))}"`).join('');
  const valid = h => { const r = parseRoute(h); return r.view !== 'goal' || !!goalOf(r.id); };

  const PI = {
    back: '<svg viewBox="0 0 24 24" class="pi" aria-hidden="true"><path d="M14.5 4.5L7 12l7.5 7.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" class="pi" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/></svg>',
    more: '<svg viewBox="0 0 24 24" class="pi" aria-hidden="true"><circle cx="5.5" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="18.5" cy="12" r="1.9" fill="currentColor"/></svg>',
    gear: '<svg viewBox="0 0 24 24" class="pi" aria-hidden="true"><path d="M10.3 3h3.4l.5 2.4 1.6.9 2.3-.8 1.7 2.9-1.8 1.6v1.9l1.8 1.6-1.7 2.9-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-2.9L6 13V11L4.2 9.4l1.7-2.9 2.3.8 1.6-.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
    camera: '<svg viewBox="0 0 24 24" class="pi" aria-hidden="true"><path d="M3 8h3.6l1.7-2.6h7.4L17.4 8H21v11H3z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="13.2" r="3.3" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    chev: '<svg viewBox="0 0 24 24" class="pi chev" aria-hidden="true"><path d="M9.5 5.5L16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  // tab icons: an outline, and a filled one for the tab you are on
  const TI = {
    today: on => {
      const d = S.st ? +S.st.today.slice(8, 10) : new Date().getDate();
      return `<svg viewBox="0 0 28 28" class="ti" aria-hidden="true">${on
        ? '<rect x="3.5" y="5" width="21" height="19.5" rx="5" fill="currentColor"/><path d="M9 3v4.5M19 3v4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M3.5 10.5h21" stroke="var(--tb-cut)" stroke-width="1.6"/>'
        : '<rect x="4.5" y="6" width="19" height="17.5" rx="4.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9 3.5v4.5M19 3.5v4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4.5 10.5h19" stroke="currentColor" stroke-width="1.6"/>'}
        <text x="14" y="20.6" text-anchor="middle" font-size="9.5" font-weight="700" font-family="-apple-system, system-ui, sans-serif" style="fill:${on ? 'var(--tb-cut)' : 'currentColor'}">${d}</text></svg>`;
    },
    hill: on => `<svg viewBox="0 0 28 28" class="ti" aria-hidden="true">${on
      ? '<path d="M2.5 23.5C5 14 8.8 7 14 7s9 7 11.5 16.5z" fill="currentColor"/><path d="M11.6 23.5a2.4 2.8 0 014.8 0z" style="fill:var(--tb-cut)"/>'
      : '<path d="M2.5 23.5h23M4 23.5C6.3 14.5 9.6 8 14 8s7.7 6.5 10 15.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M11.6 23.5a2.4 2.8 0 014.8 0" fill="none" stroke="currentColor" stroke-width="2"/>'}
      <path d="M14 7.5V3.2l4 1.5-4 1.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
    goals: on => `<svg viewBox="0 0 28 28" class="ti" aria-hidden="true">${on
      ? '<path d="M7 4.5h14.5l-3.4 5 3.4 5H7z" fill="currentColor"/><path d="M7 25V4" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>'
      : '<path d="M7 25V4.2M7 5h14l-3.2 4.8L21 14.6H7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'}</svg>`,
    journal: on => `<svg viewBox="0 0 28 28" class="ti" aria-hidden="true">${on
      ? '<rect x="5" y="3.5" width="18.5" height="21" rx="3.5" fill="currentColor"/><path d="M9.5 4v20M13 9.5h6.5M13 13.5h6.5" stroke="var(--tb-cut)" stroke-width="1.8" stroke-linecap="round"/>'
      : '<rect x="5.5" y="4" width="17.5" height="20" rx="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.8 4.5v19M13.4 9.5h6M13.4 13.5h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'}</svg>`,
  };

  // ---------------------------------------------------------------- small parts

  const gbtn = (act, icon, label, data) => `<button type="button" class="gb" data-act="${act}"${attrs(data)} aria-label="${esc(label)}">${icon}</button>`;
  const row = (act, icon, label, data, o = {}) => `<button type="button" class="row${o.danger ? ' danger' : ''}" data-act="${act}"${attrs(data)}>${icon ? `<span class="row-ic">${icon}</span>` : ''}<span class="row-l">${esc(label)}</span>${o.value ? `<span class="row-v">${o.value}</span>` : ''}</button>`;
  const group = (title, inner, o = {}) => (inner ? `<section class="sec">${title ? `<h2 class="sec-h">${title}${o.n ? `<span class="sec-n">${o.n}</span>` : ''}</h2>` : ''}<div class="grp${o.cls ? ' ' + o.cls : ''}">${inner}</div>${o.foot ? `<p class="sec-f">${o.foot}</p>` : ''}</section>` : '');
  const gicon = g => `<span class="gi${g.icon ? ' emo' : ''}" style="--c:${g.color}">${g.icon ? esc(g.icon) : esc((g.title.trim()[0] || '?').toUpperCase())}</span>`;
  const empty = (icon, title, buttons) => `<div class="ip-empty">${icon}<h2>${esc(title)}</h2>${buttons ? `<div class="ip-empty-a">${buttons}</div>` : ''}</div>`;

  // a task as a row: tick it, tap it for its actions, swipe right for Done, left for Tomorrow and Edit
  function cell(t, o = {}) {
    const done = t.status === 'done';
    const g = goalOf(t.goal_id);
    const entry = done ? S.I.taskEntry.get(t.id) : null;
    const meta = [];
    if (o.goal && g) meta.push(`<span class="ic-g">${mark(g)}${esc(g.title)}</span>`);
    if (o.chunk) { if (!o.chunk.done) meta.push(o.chunk.minutes < o.chunk.of ? `${fmtMin(o.chunk.minutes)} of ${fmtMin(o.chunk.of)}` : fmtMin(o.chunk.of)); }
    else if (!done) meta.push(fmtMin(t.est_min));
    if (o.chunk && o.chunk.carried && t.planned_for) meta.push(`<span class="ic-carry">${carryWord(t.planned_for)}</span>`);
    if (!done && t.due && t.span && t.span.end && t.span.end > t.due) meta.push('<span class="ic-late">late</span>');
    const onToday = !done && (o.today || todayItems().some(x => x.task.id === t.id && !x.done));
    const lead = `<div class="swl swl-lead"><button type="button" class="swl-b swl-done" data-act="toggle-task" data-id="${t.id}">${done ? ICON.back : ICON.check}<span>${done ? 'Undo' : 'Done'}</span></button></div>`;
    const trail = done ? '' : `<div class="swl swl-trail">${onToday
      ? `<button type="button" class="swl-b swl-later" data-act="task-tomorrow" data-id="${t.id}">${ICON.right}<span>Tomorrow</span></button>`
      : `<button type="button" class="swl-b swl-later" data-act="task-today" data-id="${t.id}">${ICON.sun}<span>Today</span></button>`}
      <button type="button" class="swl-b swl-edit" data-act="edit-task" data-id="${t.id}">${ICON.edit}<span>Edit</span></button></div>`;
    return `<div class="ic${done ? ' done' : ''}" data-swipe data-menu="task:${t.id}"${g ? ` style="--c:${g.color}"` : ''}>${lead}${trail}
        <div class="ic-in">
          <button type="button" class="ic-check" data-act="toggle-task" data-id="${t.id}" aria-label="${done ? 'Mark not done' : 'Mark done'}">${ICON.check}</button>
          <div class="ic-main" role="button" tabindex="0" data-act="p-task" data-id="${t.id}"><span class="ic-t">${esc(t.title)}</span>${meta.length ? `<span class="ic-s">${meta.join('<i class="ic-dot">·</i>')}</span>` : ''}</div>
          ${entry ? `<button type="button" class="ic-doc${entry.doc ? ' has' : ''}" data-act="doc-task" data-id="${t.id}" aria-label="${entry.doc ? 'Open journal entry' : 'Document it'}">${entry.doc ? ICON.journal : ICON.camera}</button>` : ''}
        </div></div>`;
  }

  // ---------------------------------------------------------------- Today

  function upNext() {
    if (S.justDone) {
      const t = S.I.task.get(S.justDone);
      const c = t && S.I.taskEntry.get(t.id);
      if (t && t.status === 'done' && c && !c.doc) {
        const g = goalOf(t.goal_id);
        return `<section class="un done" style="--c:${g.color}">
            <div class="un-k">${ICON.check}<span>${esc(t.title)}</span></div>
            <h2 class="un-t">How did it go?</h2>
            <div class="un-a"><button type="button" class="pb fill" data-act="doc-task" data-id="${t.id}">${ICON.camera}Document it</button>
              <button type="button" class="pb" data-act="next-continue">Next task</button></div></section>`;
      }
      S.justDone = null;
    }
    const t = nextUp();
    if (!t) {
      const any = S.st.goals.some(isOpen);
      return `<section class="un quiet"><h2 class="un-t">${any ? 'All clear for today' : 'No goals yet'}</h2>
          <div class="un-a">${any ? `<button type="button" class="pb" data-act="entry">${ICON.camera}Add to journal</button>`
            : `<button type="button" class="pb fill" data-act="new-goal">${ICON.plus}New goal</button><button type="button" class="pb" data-act="load-sample">Try a sample</button>`}</div></section>`;
    }
    const g = goalOf(t.goal_id);
    const m = t.milestone_id ? S.I.ms.get(t.milestone_id) : null;
    const item = todayItems().find(x => x.task.id === t.id);
    return `<section class="un" style="--c:${g.color}" data-menu="task:${t.id}">
        <div class="un-k"><span class="un-l">Up next</span><a class="un-g" role="link" tabindex="0" data-href="#/g/${g.id}">${mark(g)}<span>${esc(g.title)}</span></a></div>
        <h2 class="un-t">${esc(t.title)}</h2>
        <div class="un-m"><span>${ICON.clock}${fmtMin(item ? item.minutes : t.est_min)}</span>${m ? `<span>${esc(m.title)}</span>` : ''}${item && item.carried && t.planned_for ? `<span class="ic-carry">${carryWord(t.planned_for)}</span>` : ''}</div>
        <div class="un-a"><button type="button" class="pb fill" data-act="next-done" data-id="${t.id}">${ICON.check}Done</button>
          <button type="button" class="pb" data-act="next-skip" data-id="${t.id}">Skip</button>
          ${item && item.minutes >= item.of ? `<button type="button" class="pb" data-act="task-tomorrow" data-id="${t.id}">Tomorrow</button>` : ''}</div>
      </section>`;
  }

  function today() {
    const st = S.st, xp = st.xp;
    const nxt = S.justDone ? null : nextUp();
    const all = todayItems();
    const open = all.filter(x => !x.done && (!nxt || x.task.id !== nxt.id));
    const done = all.filter(x => x.done);
    const days = [];
    for (let i = 1; i <= 6; i++) {
      const day = addDays(st.today, i);
      const list = (st.schedule[day] || []).map(e => ({ t: S.I.task.get(e.task_id), g: goalOf(e.goal_id), m: e.minutes })).filter(x => x.t && x.g);
      const sum = list.length ? `${plural(list.length, 'task')} · ${fmtMin(list.reduce((a, x) => a + x.m, 0))}` : 'Free';
      days.push(list.length
        ? `<details class="day" data-k="d${day}"><summary class="row"><span class="row-l">${fmtDay(day)}</span><span class="row-v">${sum}</span>${PI.chev}</summary>
            ${list.map(x => `<div class="dt" data-menu="task:${x.t.id}">${mark(x.g)}<span class="dt-t">${esc(x.t.title)}</span><span class="dt-m">${fmtMin(x.m)}</span>
              <button type="button" class="pill" data-act="task-today" data-id="${x.t.id}">Today</button></div>`).join('')}</details>`
        : `<div class="row day free"><span class="row-l">${fmtDay(day)}</span><span class="row-v">${sum}</span></div>`);
    }
    const ringBox = `<div class="tg">${ring(xp.today / xp.goal, `<b>${xp.today}</b>`, ' tg-ring')}
        <span class="tg-s${st.streak ? '' : ' off'}">${ICON.flame}<b>${st.streak}</b></span></div>`;
    return {
      title: 'Today', sub: `${longDay(st.today)} · ${xp.today >= xp.goal ? 'daily goal reached' : `${xp.goal - xp.today} XP to go`}`, aside: ringBox,
      left: gbtn('settings', PI.gear, 'Settings'),
      right: [gbtn('p-new-task', PI.plus, 'New task')],
      body: upNext()
        + group('Also today', open.map(x => cell(x.task, { chunk: x, goal: true, today: true })).join(''))
        + (done.length ? `<details class="sec fold" data-k="done"><summary class="sec-h">Done<span class="sec-n">${done.length}</span>${PI.chev}</summary>
            <div class="grp">${done.map(x => cell(x.task, { goal: true })).join('')}</div></details>` : '')
        + (st.goals.some(isOpen) ? group('Coming up', days.join(''), { cls: 'days' }) : ''),
    };
  }

  // ---------------------------------------------------------------- Colony

  function colony() {
    const st = S.st, xp = st.xp;
    const roots = kidsOf(0).filter(g => g.status !== 'archived');
    const hill = '<section class="ip-hill hill-wrap" data-hill></section>';
    if (!roots.length) {
      return { title: 'Colony', right: [gbtn('new-goal', PI.plus, 'New goal')],
        body: hill + empty(ICON.flag, 'Start with one goal', `<button type="button" class="pb fill" data-act="new-goal">${ICON.plus}New goal</button><button type="button" class="pb" data-act="load-sample">Try a sample</button>`) };
    }
    const open = roots.filter(isOpen);
    const weekMin = st.goals.reduce((a, g) => a + g.stats.minutes_week, 0);
    const top = Math.max(xp.goal, ...xp.week.map(d => d.xp));
    const week = xp.week.map(d => {
      const lbl = d.day === st.today ? 'Today' : WD[dateOf(d.day).getDay()];
      return `<span class="wk${d.xp >= xp.goal ? ' met' : ''}${d.day === st.today ? ' now' : ''}" aria-label="${esc(`${lbl}: ${d.xp} XP`)}"><i style="height:${Math.max(d.xp ? 4 : 0, Math.round((d.xp / top) * 56))}px"></i><em>${lbl.charAt(0)}</em></span>`;
    }).join('');
    const lvlP = (xp.total - xp.floor) / Math.max(1, xp.next - xp.floor);
    return {
      title: 'Colony', sub: [`${plural(open.length, 'goal')} going`, `${fmtH(weekMin)} this week`].join(' · '),
      right: [gbtn('new-goal', PI.plus, 'New goal')],
      body: hill + `<section class="sec"><div class="grp stats">
          <div class="st-lvl"><div class="st-top"><b>Level ${xp.level}</b><span>${xp.next - xp.total} XP to level ${xp.level + 1}</span></div>${bar(lvlP, 'var(--amber)')}</div>
          <div class="st-row"><div class="st-week">${week}</div>
            <div class="st-streak${st.streak ? '' : ' off'}">${ICON.flame}<b>${st.streak}</b><span>${st.streak === 1 ? 'day' : 'days'}</span></div></div>
        </div></section>`,
    };
  }

  // ---------------------------------------------------------------- Goals

  function goalRow(g, sub) {
    const cur = g.stats.current_milestone_id ? S.I.ms.get(g.stats.current_milestone_id) : null;
    const line = !isOpen(g) ? (g.finished_at ? `Finished ${fmtDate(g.finished_at)}` : cap(g.status))
      : g.status === 'paused' ? 'Paused' : cur ? esc(cur.title) : chambersOf(g.id).length ? 'Every step done' : 'No steps yet';
    return `<a class="gr${sub ? ' sub' : ''}" role="link" tabindex="0" data-href="#/g/${g.id}" data-menu="goal:${g.id}" style="--c:${g.color}">
        ${gicon(g)}<span class="gr-m"><b>${esc(g.title)}</b><small>${line}</small></span>
        ${isOpen(g) ? ring(g.stats.progress, '', ' gr-ring') : `<span class="gr-done">${ICON.check}</span>`}${PI.chev}</a>`;
  }

  function goals() {
    const roots = kidsOf(0);
    const rows = list => list.map(g => goalRow(g, false) + kidsOf(g.id).filter(k => k.status !== 'archived').map(k => goalRow(k, true)).join('')).join('');
    const body = roots.length
      ? group('', rows(roots.filter(g => g.status === 'active'))) + group('Paused', rows(roots.filter(g => g.status === 'paused')))
        + group('Finished', rows(roots.filter(g => !isOpen(g))))
      : empty(ICON.flag, 'No goals yet', `<button type="button" class="pb fill" data-act="new-goal">${ICON.plus}New goal</button><button type="button" class="pb" data-act="load-sample">Try a sample</button>`);
    return { title: 'Goals', right: [gbtn('new-goal', PI.plus, 'New goal')], body };
  }

  // ---------------------------------------------------------------- journal: entries as cards, by day

  function card(c, g) {
    const og = goalOf(c.goal_id);
    const chip = og && (!g || og.id !== g.id) ? `<span class="pj-g" style="--c:${og.color}">${mark(og)}${esc(og.title)}</span>` : '';
    if (!c.doc && AUTO_KINDS.includes(c.kind)) {
      const canDoc = c.kind === 'milestone' || c.kind === 'finish';
      return `<div class="pj-mark" data-menu="entry:${c.id}"${canDoc ? ` data-act="doc-entry" data-id="${c.id}" role="button" tabindex="0"` : ''}>
          <span class="pj-st">${ICON[MARK_ICON[c.kind]] || ICON.check}</span><span class="pj-mt"><b>${esc(c.message)}</b>${chip}</span>
          ${c.xp ? `<em class="xp">+${c.xp} XP</em>` : ''}${canDoc ? `<span class="pj-add">${ICON.camera}</span>` : ''}</div>`;
    }
    if (!c.doc) {
      const sub = [chip ? esc(og.title) : '', c.minutes ? fmtMin(c.minutes) : '', c.xp ? `+${c.xp} XP` : ''].filter(Boolean).join(' · ');
      return `<div class="pl" role="button" tabindex="0" data-act="doc-entry" data-id="${c.id}" data-menu="entry:${c.id}">
          <span class="pl-i${c.kind === 'task' ? '' : ' log'}">${c.kind === 'task' ? ICON.check : ICON.clock}</span>
          <span class="pl-m"><b>${esc(c.message)}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="pl-w">${ICON.pen}</span></div>`;
    }
    const ps = c.photos || [];
    const m = c.milestone_id && c.kind !== 'milestone' ? S.I.ms.get(c.milestone_id) : null;
    const meta = [m ? `${ICON.flag}${esc(m.title)}` : '', c.minutes ? `${ICON.clock}${fmtMin(c.minutes)}` : '',
      ...Object.entries(c.amounts || {}).map(([k, n]) => `${fmtNum(n)} ${esc(k)}`), c.xp ? `<em class="xp">+${c.xp} XP</em>` : ''].filter(Boolean);
    const text = c.body ? md(c.body, { shift: 2 }) : c.raw ? `<p>${esc(c.raw)}</p>` : '';
    return `<article class="pj" data-act="doc-entry" data-id="${c.id}" data-menu="entry:${c.id}">
        ${ps.length ? `<div class="pj-ph n${Math.min(ps.length, 3)}">${ps.map((p, i) => `<button type="button" class="pj-img" data-act="photo" data-c="${c.id}" data-i="${i}" aria-label="Open photo ${i + 1}"><img src="/photos/${esc(p.file)}" alt="${esc(p.caption || '')}" loading="lazy"></button>`).join('')}</div>` : ''}
        <div class="pj-in">${chip}<h3>${esc(c.message)}</h3>${text ? `<div class="pj-text">${text}</div>` : ''}
          ${meta.length ? `<div class="pj-meta">${meta.map(x => `<span>${x}</span>`).join('')}</div>` : ''}</div></article>`;
  }

  function feed(list, g) {
    const byDay = new Map();
    list.forEach(c => push(byDay, c.created_at.slice(0, 10), c));
    const yr = dateOf(S.st.today).getFullYear();
    return [...byDay.entries()].map(([d, cs]) => {
      const n = daysBetween(d, S.st.today), dt = dateOf(d);
      const big = n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 7 ? WD_LONG[dt.getDay()] : `${MON_LONG[dt.getMonth()]} ${dt.getDate()}${dt.getFullYear() !== yr ? ', ' + dt.getFullYear() : ''}`;
      const out = [];
      let logs = [];
      const flush = () => { if (logs.length) out.push(`<div class="grp">${logs.join('')}</div>`); logs = []; };
      cs.forEach(c => { if (!c.doc && !AUTO_KINDS.includes(c.kind)) logs.push(card(c, g)); else { flush(); out.push(card(c, g)); } });
      flush();
      return `<section class="jd"><h2 class="sec-h">${big}${n < 7 && n > 1 ? `<span class="sec-n">${MON[dt.getMonth()]} ${dt.getDate()}</span>` : ''}</h2>${out.join('')}</section>`;
    }).join('');
  }

  const jseg = (id, view, nDoc, nAll) => `<div class="seg-i two" role="tablist">
      <button type="button" role="tab" class="${view === 'written' ? 'on' : ''}" aria-selected="${view === 'written'}" data-act="j-view" data-id="${id}" data-v="written">Written up <span>${nDoc}</span></button>
      <button type="button" role="tab" class="${view === 'all' ? 'on' : ''}" aria-selected="${view === 'all'}" data-act="j-view" data-id="${id}" data-v="all">Everything <span>${nAll}</span></button></div>`;

  function journal() {
    // a finished side project writes an entry on each side: keep the main goal's
    const list = S.st.commits.filter(c => c.kind !== 'create' && !(c.kind === 'merge' && (goalOf(c.goal_id) || {}).parent_id));
    const written = list.filter(c => c.doc);
    const view = S.jview[0] || (written.length ? 'written' : 'all');
    const shown = view === 'written' ? list.filter(c => c.doc || MARKS.includes(c.kind)) : list;
    const nPhotos = list.reduce((a, c) => a + (c.photos || []).length, 0);
    const canAdd = S.st.goals.some(isOpen);
    return {
      title: 'Journal', sub: list.length ? [entriesWord(written.length), nPhotos ? plural(nPhotos, 'photo') : ''].filter(Boolean).join(' · ') : '',
      right: canAdd ? [gbtn('entry', PI.plus, 'Add to journal')] : [],
      body: (list.length ? jseg(0, view, written.length, list.length) : '')
        + (shown.length ? feed(shown, null) : empty(ICON.journal, list.length ? 'Nothing written up yet' : 'Nothing here yet',
          canAdd ? `<button type="button" class="pb fill" data-act="entry">${ICON.camera}Add to journal</button>` : '')),
    };
  }

  // ---------------------------------------------------------------- a goal

  function pathTab(g) {
    const loose = (S.I.tasksBy.get(g.id) || []).filter(t => !t.milestone_id && t.status !== 'dropped');
    return `<div class="ptrail">${renderPath(g, true)}</div>`
      + group('Other tasks', loose.map(t => cell(t)).join(''))
      + (isOpen(g) && chambersOf(g.id).length ? `<section class="sec"><div class="grp">${row('add-ms', ICON.plus, 'Add a step', { goal: g.id })}${row('plan', ICON.spark, 'Plan more steps', { id: g.id })}</div></section>` : '');
  }

  function goalJournal(g) {
    const list = journalEntries(g);
    const written = list.filter(c => c.doc);
    const view = S.jview[g.id] || (written.length ? 'written' : 'all');
    const shown = view === 'written' ? list.filter(c => c.doc || MARKS.includes(c.kind)) : list;
    return (list.length ? jseg(g.id, view, written.length, list.length) : '')
      + (shown.length ? feed(shown, g) : empty(ICON.journal, list.length ? 'Nothing written up yet' : 'Nothing here yet',
        isOpen(g) ? `<button type="button" class="pb fill" data-act="entry" data-goal="${g.id}">${ICON.camera}Add to journal</button>` : ''));
  }

  function goalPage(r) {
    const g = goalOf(r.id);
    if (!g) return { title: '', body: '' };
    const tab = r.tab || 'path';
    const open = isOpen(g);
    const parent = g.parent_id ? goalOf(g.parent_id) : null;
    const has3d = g.kind === 'project' || g.has_scene || g.page || tab === '3d';
    const nRes = (S.I.resBy.get(g.id) || []).length;
    const tabs = [['path', 'Path'], ['journal', 'Journal'], ['story', 'Story'], ...(has3d ? [['3d', '3D']] : []), ...(nRes || tab === 'resources' ? [['resources', 'Resources']] : [])];
    const state = { paused: 'Paused', done: 'Finished', merged: 'Finished', archived: 'Archived' }[g.status];
    const head = `${g.why ? `<p class="ip-sub">${esc(g.why)}</p>` : ''}
        <div class="gh-row">${bar(g.stats.progress, g.color)}<b>${pct(g.stats.progress)}</b>${open ? paceHTML(g) : `<span class="state">${state}</span>`}</div>
        ${g.trackers && g.trackers.length ? `<div class="trks">${trackedHTML(g)}</div>` : ''}`;
    const side = parent ? `<section class="sec"><div class="grp"><a class="row" role="link" tabindex="0" data-href="#/g/${parent.id}"><span class="row-ic">${ICON.side}</span>
        <span class="row-l">Side project of <b>${esc(parent.title)}</b></span>${open ? `<button type="button" class="pill fill" data-act="merge" data-id="${g.id}">Finish</button>` : ''}${PI.chev}</a></div></section>` : '';
    const seg = `<div class="seg-i" role="tablist" style="--n:${tabs.length}">${tabs.map(([k, l]) => `<button type="button" role="tab" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-act="p-seg" data-h="#/g/${g.id}${k === 'path' ? '' : '/' + k}">${l}</button>`).join('')}</div>`;
    const body = { journal: goalJournal, story: renderStory, '3d': render3d, resources: renderResources }[tab] || pathTab;
    return {
      title: g.title, icon: g.icon, head,
      right: [open ? gbtn('entry', PI.camera, 'Add to journal', { goal: g.id }) : '', gbtn('p-goal', PI.more, 'More', { id: g.id })],
      body: side + seg + `<div class="gtab gtab-${tab}" style="--c:${g.color}">${body(g)}</div>`,
    };
  }

  // ---------------------------------------------------------------- Settings

  // like the iPhone's own Settings: a choice opens the iPhone's picker, on and off is a switch, and every change
  // applies at once. What only the PC uses (the desktop ant, the Gemini key, phone setup) stays on the PC.
  const CHOICES = {
    theme: [['light', 'Paper'], ['dark', 'Night']],
    size: [['90', 'Small'], ['100', 'Normal'], ['110', 'Large'], ['125', 'Larger']],
    daily_xp: [['10', 'Light · 10 XP'], ['20', 'Easy · 20 XP'], ['30', 'Steady · 30 XP'], ['50', 'Serious · 50 XP'], ['80', 'Intense · 80 XP']],
  };
  const SWITCH = { buddy: ['on', 'off'], r_journal: ['on', 'off'] };
  const UPDOWN = '<svg viewBox="0 0 24 24" class="pi updown" aria-hidden="true"><path d="M8 9.5l4-4 4 4M8 14.5l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function pick(label, key, value, options) {
    const cur = options.find(([v]) => v === value) || options[0];
    return `<label class="row pick"><span class="row-l">${esc(label)}</span><span class="row-v">${esc(cur[1])}</span>${UPDOWN}
      <select data-set="${key}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}"${v === cur[0] ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  }
  const toggle = (label, key, on, off) => `<label class="row tgl-row${off ? ' off' : ''}"><span class="row-l">${esc(label)}</span>
      <input type="checkbox" class="tgl" role="switch" data-set="${key}"${on ? ' checked' : ''}${off ? ' disabled' : ''}></label>`;

  function settings() {
    const look = S.st.look, place = (S.st.weather || {}).place || '';
    if (P.push === undefined && !LOCAL) {           // whether this phone gets notifications: the browser knows
      P.push = null;
      pushState().then(s => { P.push = s; }, () => { P.push = 'none'; }).then(() => { if (S.route.view === 'settings') window.render(); });
    }
    const ps = P.push;
    const accent = `<div class="row acc-row"><span class="row-l">Accent</span><span class="acc">${Object.entries(ACCENTS).map(([k, c]) =>
      `<button type="button" class="acc-b${look.accent === k ? ' on' : ''}" data-act="p-accent" data-v="${k}" style="--c:${c}" aria-label="${k}" aria-pressed="${look.accent === k}"></button>`).join('')}</span></div>`;
    const notes = LOCAL ? '' : toggle('Notifications', 'push', ps === 'on', ps !== 'on' && ps !== 'off') + (ps === 'on' ? row('push-test', '', 'Send a test') : '');
    const blocked = { home: 'Open Ant from your Home Screen to get notifications.', denied: 'Notifications are off for Ant in the iPhone’s Settings, under Notifications.' }[ps];
    const times = [['r_morning', 'Morning plan', 7, 11], ['r_afternoon', 'Afternoon nudge', 13, 17], ['r_evening', 'Evening streak', 18, 22]];
    const body = group('Appearance', pick('Theme', 'theme', look.theme, CHOICES.theme) + pick('Text size', 'size', look.size, CHOICES.size) + accent)
      + group('Progress', pick('Daily goal', 'daily_xp', look.daily_xp, CHOICES.daily_xp))
      + group('Reminders', toggle('Ant in the app', 'buddy', look.buddy === 'on') + notes
        + times.map(([k, l, a, b]) => pick(l, k, look[k], hours(a, b))).join('')
        + toggle('Journal prompt', 'r_journal', look.r_journal === 'on'), { foot: blocked })
      + group('Weather', `<label class="row field-row"><span class="row-l">Town</span><input data-set="town" value="${esc(place)}" placeholder="Lisbon"
          maxlength="80" autocomplete="off" enterkeyhint="done" spellcheck="false"></label>`, { foot: 'Only the town goes out, to open-meteo.com' })
      + (LOCAL ? group('', row('p-settings-pc', ICON.gear, 'More on this PC')) : '');
    return { title: 'Settings', body: `<div class="set">${body}</div>` };
  }
  // a setting changed: show it now, then tell Ant
  async function setLook(ch) {
    if ('theme' in ch || 'accent' in ch || 'size' in ch) applyLook({ ...S.st.look, ...ch });
    try { await api('POST', '/api/settings/look', ch); } catch (ex) { toast(ex.message, 'error'); applyLook(S.st.look); window.render(); }
  }
  document.addEventListener('change', async e => {
    const el = e.target, k = el.dataset && el.dataset.set;
    if (!k || !PHONE.matches || !el.closest('#main')) return;
    if (el.type === 'checkbox') haptic();
    if (k === 'push') {
      try { await (el.checked ? pushOn() : pushOff()); } catch (ex) { toast(ex.message, 'error'); }
      P.push = await pushState().catch(() => P.push);
      window.render();
      return;
    }
    if (k === 'town') {
      const town = el.value.trim();
      if (town === ((S.st.weather || {}).place || '')) return;
      try { const r = await api('POST', '/api/settings/weather', { town }); Live.refresh(); toast(r.place ? `Weather from ${r.place}` : 'Saved'); } catch (ex) { toast(ex.message, 'error'); }
      return;
    }
    if (el.tagName === 'SELECT') { const v = el.closest('.pick').querySelector('.row-v'); if (v) v.textContent = el.selectedOptions[0].textContent; }
    setLook({ [k]: el.type === 'checkbox' ? SWITCH[k][el.checked ? 0 : 1] : el.value });
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.set === 'town') e.target.blur(); });

  const VIEW = { today, hill: colony, goals, journal, goal: goalPage, settings };

  // ---------------------------------------------------------------- pages

  function paint(sec, hash) {
    const r = parseRoute(hash);
    const saved = S.route;
    S.route = r;             // the helpers read the route: draw this page's own
    let v;
    try { v = (VIEW[r.view] || today)(r); } finally { S.route = saved; }
    const st = P.stacks[P.tab] || [];
    const i = st.findIndex(h => keyOf(h) === keyOf(hash));
    const prev = i > 0 ? st[i - 1] : null;
    const left = prev ? `<button type="button" class="gb back" data-act="p-back" aria-label="${esc('Back to ' + titleOf(prev))}">${PI.back}</button>` : v.left || '';
    const right = (v.right || []).filter(Boolean);
    sec.querySelector('.ip-bar').innerHTML = `<div class="ip-l">${left}</div><div class="ip-t">${esc(v.title)}</div>
      <div class="ip-r">${right.length > 1 ? `<div class="gb-grp">${right.join('')}</div>` : right.join('')}</div>`;
    const body = sec.querySelector('.ip-body');
    const open = [...body.querySelectorAll('details[data-k][open]')].map(d => d.dataset.k);
    body.innerHTML = `<header class="ip-head"><div class="ip-hrow"><h1 class="ip-large">${v.icon ? `<span class="gicon">${esc(v.icon)}</span>` : ''}${esc(v.title)}</h1>${v.aside || ''}</div>
        ${v.sub ? `<p class="ip-sub">${v.sub}</p>` : ''}${v.head || ''}</header>${v.body}`;
    open.forEach(k => { const d = body.querySelector(`details[data-k="${k}"]`); if (d) d.open = true; });
    sec.dataset.hash = hash;
    sec.dataset.key = keyOf(hash);
    barState(sec);
  }

  function build(hash, cls) {
    const sec = document.createElement('section');
    sec.className = 'ip' + (cls ? ' ' + cls : '');
    sec.innerHTML = '<header class="ip-bar"></header><div class="ip-scroll"><div class="ip-ptr" aria-hidden="true"><span class="spin"></span></div><div class="ip-body"></div></div>';
    sec.querySelector('.ip-scroll').addEventListener('scroll', () => barState(sec), { passive: true });
    paint(sec, hash);
    return sec;
  }
  const scrollerOf = sec => sec.querySelector('.ip-scroll');
  function place(sec, hash) {      // after it is on screen: back to where it was scrolled
    const sc = scrollerOf(sec);
    sc.scrollTop = P.scroll[hash] || 0;
    barState(sec);
  }
  // the bar turns to glass once the page scrolls, and takes the small title once the large one has gone under it
  function barState(sec) {
    const sc = scrollerOf(sec), y = sc.scrollTop;
    const h = sec.querySelector('.ip-large'), b = sec.querySelector('.ip-bar');
    sc.classList.toggle('top', y <= 0);
    sec.classList.toggle('scrolled', y > 2);
    sec.classList.toggle('titled', !h || y > h.offsetTop + h.offsetHeight - b.offsetHeight);
  }

  // pages that slide: push brings the new one in from the right; pop slides the top one away to the right
  function slide(newEl, oldEl, isPush) {
    oldEl.classList.remove('cur');
    oldEl.inert = true;
    newEl.classList.add('cur');
    let ended = false;
    const anims = [];
    const end = () => {
      if (ended) return;
      ended = true;
      anims.forEach(a => a.cancel());
      oldEl.remove();
      newEl.style.transform = '';
      if (P.busy && P.busy.end === end) P.busy = null;
    };
    if (!SLIDE) { end(); return; }
    const w = innerWidth, off = `translateX(${-w * 0.3}px)`, out = `translateX(${w}px)`;
    const o = { duration: SLIDE, easing: EASE };
    if (isPush) anims.push(newEl.animate([{ transform: out }, { transform: 'none' }], o), oldEl.animate([{ transform: 'none' }, { transform: off }], o));
    else anims.push(oldEl.animate([{ transform: oldEl.style.transform || 'none' }, { transform: out }], o), newEl.animate([{ transform: off }, { transform: 'none' }], o));
    anims[0].onfinish = end;
    setTimeout(end, SLIDE + 120);      // in case the animation never gets its frames (the app went to the background)
    P.busy = { end };
  }

  function prune() {
    for (const t in ROOT) {
      const st = (P.stacks[t] || []).filter((h, i, a) => valid(h) || (t === P.tab && i === a.length - 1));
      P.stacks[t] = st.length ? st : [ROOT[t]];
    }
  }

  // where this hash sits: the same page, a page further back in this tab, another tab, or a new page on top
  function classify(hash) {
    const was = P.tab;
    if (P.nextTab) { P.tab = P.nextTab; P.nextTab = null; }
    const key = keyOf(hash);
    const r = parseRoute(hash);
    let mode;
    if (ROOT[r.view] && P.tab !== r.view) {      // a tab's own page: that tab, back to its start
      P.tab = r.view;
      P.stacks[r.view] = [hash];
      mode = 'switch';
    } else {
      const st = P.stacks[P.tab];
      const i = st.findIndex(h => keyOf(h) === key);
      if (i === st.length - 1) { st[i] = hash; mode = 'same'; }
      else if (i >= 0) { st.length = i + 1; st[i] = hash; mode = 'pop'; }
      else { st.push(hash); mode = 'push'; }
    }
    return P.tab !== was ? 'switch' : mode;
  }

  function init(hash) {
    const r = parseRoute(hash);
    P.tab = tabOf(r.view);
    for (const t in ROOT) P.stacks[t] = [ROOT[t]];
    if (r.view === 'goal') P.stacks.goals.push(hash);
    if (r.view === 'settings') P.stacks.today.push(hash);
  }

  function render() {
    const main = $('#main');
    const hash = hashOf(S.route);
    S.enter = false;
    let cur = main.querySelector(':scope > .ip.cur');
    let mode;
    if (!cur || !P.tab) { init(hash); mode = 'fresh'; } else { prune(); mode = classify(hash); }
    if (mode !== 'same' && P.busy) { P.busy.end(); cur = main.querySelector(':scope > .ip.cur'); }
    const under = main.querySelector(':scope > .ip.under');
    if (under && !(mode === 'pop' && P.popDone) && !(mode === 'same' && P.edging)) { under.remove(); if (cur) cur.style.transform = ''; P.popDone = false; P.edging = false; }
    if (mode === 'fresh' || mode === 'switch' || !cur) {
      if (cur) P.scroll[cur.dataset.hash] = scrollerOf(cur).scrollTop;
      main.innerHTML = '';
      const sec = build(hash, 'cur');
      main.appendChild(sec);
      place(sec, hash);
    } else if (mode === 'same') {
      paint(cur, hash);
    } else if (mode === 'push') {
      P.scroll[cur.dataset.hash] = scrollerOf(cur).scrollTop;
      const sec = build(hash);
      main.appendChild(sec);
      delete P.scroll[hash];
      place(sec, hash);
      slide(sec, cur, true);
    } else {    // pop
      delete P.scroll[cur.dataset.hash];
      if (P.popDone && under) {          // swiped back: the page underneath is already in place
        P.popDone = false;
        P.edging = false;
        cur.remove();
        under.classList.replace('under', 'cur');
        under.inert = false;
        under.style.transform = '';
        paint(under, hash);
      } else {
        const sec = build(hash);
        main.insertBefore(sec, cur);
        place(sec, hash);
        slide(sec, cur, false);
      }
    }
    $('#tabbar').innerHTML = tabbar();
    renderOffline();
    mountHill();
    mount3d();
    mountPage();
    document.title = `${titleOf(hash) || 'Ant'} · Ant`;
    if (S.modal && S.modal.refresh) S.modal.refresh();
  }

  function tabbar() {
    const n = todayItems().filter(x => !x.done).length;
    const t = k => `<button type="button" class="tb${P.tab === k ? ' on' : ''}" data-act="p-tab" data-tab="${k}"${P.tab === k ? ' aria-current="page"' : ''}>
        ${TI[k](P.tab === k)}<span>${NAME[k]}</span>${k === 'today' && n ? `<i class="tb-n">${n}</i>` : ''}</button>`;
    return `<div class="tb-glass">${t('today')}${t('hill')}${t('goals')}${t('journal')}</div>`;
  }

  // move to a page. back: one step back in history when that is where it leads; replace: no new history entry
  function nav(hash, how) {
    hash = canon(hash);
    if (canon(location.hash) === hash) { window.render(); return; }
    const tr = P.trail;
    if (how === 'back' && tr.length > 1 && canon(tr[tr.length - 2]) === hash) { history.back(); return; }
    if (how) { P.replacing = true; location.replace(hash); return; }
    location.hash = hash;
  }
  addEventListener('hashchange', () => {
    const h = location.hash;
    if (P.replacing) { P.replacing = false; P.trail[P.trail.length - 1] = h; return; }
    if (P.trail.length > 1 && P.trail[P.trail.length - 2] === h) P.trail.pop(); else P.trail.push(h);
  });

  function back() {
    const st = P.stacks[P.tab] || [];
    if (st.length > 1) nav(st[st.length - 2], 'back');
  }
  // the goal on screen is gone (deleted here or on the PC): back to the page before it
  function lost() {
    const st = (P.stacks[P.tab] || []).filter(valid);
    nav(last(st) || ROOT.today, 'back');
  }

  // ---------------------------------------------------------------- sheets, alerts and action sheets

  // a form from app.js as an iPhone sheet: Cancel, the title and Save along the top; the fields as grouped rows
  function sheet(root, o, swap) {
    const back = root.firstElementChild;
    if (!back) return;
    const modal = back.querySelector('.modal');
    if (back.classList.contains('confirm')) { back.classList.add('alert'); return; }
    if (back.classList.contains('lightbox')) return;
    back.classList.add('sheet');
    if (swap) back.classList.add('swap');
    modal.insertAdjacentHTML('afterbegin', '<div class="sh-grab" aria-hidden="true"></div>');
    const form = modal.querySelector('.mform');
    if (form && !form.querySelector('.sh-bar')) {
      const h = form.querySelector(':scope > h2, :scope > .ef-head > h2');
      const acts = form.querySelector(':scope > .modal-actions');
      const cancel = acts && acts.querySelector('[data-act="modal-close"]');
      const save = acts && acts.querySelector('[type=submit]');
      const bar = document.createElement('div');
      bar.className = 'sh-bar';
      bar.innerHTML = '<span class="sh-l"></span><b class="sh-title"></b><span class="sh-r"></span>';
      if (cancel) { cancel.className = 'sh-btn'; bar.firstChild.appendChild(cancel); }
      if (h) { bar.querySelector('.sh-title').textContent = h.textContent; h.classList.add('sh-h'); }
      if (save) {
        save.className = 'sh-btn sh-save';
        if (/^Save\b/.test(save.textContent.trim())) save.textContent = 'Save';
        bar.lastChild.appendChild(save);
      }
      form.prepend(bar);
      if (acts) {
        acts.querySelectorAll('.spacer').forEach(s => s.remove());
        acts.classList.add('sh-foot');
        if (!acts.querySelector('button')) acts.remove();
      }
      form.querySelectorAll('.fields').forEach(groupFields);
    }
    document.body.classList.add('sheet-open');
  }
  // fields between headings become one rounded group each, like Settings on an iPhone
  function groupFields(box) {
    if (box.dataset.grouped) return;
    box.dataset.grouped = '1';
    const kids = [...box.children];
    let grp = null;
    kids.forEach(k => {
      if (k.matches('input[type=hidden]')) return;
      if (k.matches('h3.f-head, .f-more')) { grp = null; if (k.matches('.f-more')) k.querySelectorAll('.fields').forEach(groupFields); return; }
      if (!grp) { grp = document.createElement('div'); grp.className = 'fgrp'; box.insertBefore(grp, k); }
      grp.appendChild(k);
    });
  }

  // the sheet going away: it slides down from wherever the finger left it
  function closing(root) {
    document.body.classList.remove('sheet-open');
    const back = root.firstElementChild;
    if (!back || REDUCED) return;
    const modal = back.querySelector('.modal');
    back.remove();
    back.inert = true;
    back.classList.add('closing');
    document.body.appendChild(back);
    const o = { duration: 300, easing: EASE, fill: 'forwards' };
    const a = back.classList.contains('sheet')
      ? modal.animate([{ transform: modal.style.transform || 'none' }, { transform: 'translateY(104%)' }], o)
      : modal.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.94)' }], { ...o, duration: 200 });
    back.animate([{ opacity: 1 }, { opacity: 0 }], o);
    a.onfinish = () => back.remove();
    setTimeout(() => back.remove(), 600);
  }

  function actionSheet(items, title, cancel = 'Cancel') {
    if (ctx.el && Date.now() - P.sheetAt < 700) return;      // the same press, seen twice
    closeCtx();
    const list = items.filter(v => v && v !== '-' && !v.off);
    if (!list.length) return;
    const el = document.createElement('div');
    el.id = 'ctx';
    el.className = 'as-back';
    el.innerHTML = `<div class="as" role="menu"><div class="as-grp">${title ? `<p class="as-title">${esc(title)}</p>` : ''}
        ${list.map(v => `<button type="button" class="as-i${v.danger ? ' danger' : ''}" role="menuitem" data-act="${v.act}"${attrs(v.data)}>${esc(v.label)}</button>`).join('')}</div>
      <div class="as-grp"><button type="button" class="as-i as-x">${esc(cancel)}</button></div></div>`;
    document.body.appendChild(el);
    el.remove = () => {          // closeCtx() calls this: let it slide away first
      if (el.classList.contains('out')) return;
      el.classList.add('out');
      setTimeout(() => Element.prototype.remove.call(el), REDUCED ? 0 : 240);
    };
    ctx.el = el;
    P.sheetAt = Date.now();
  }

  // ---------------------------------------------------------------- a step, as a sheet over the path

  function stepSheet(gid, id) {
    const parts = () => {
      const g = goalOf(gid), m = S.I.ms.get(id);
      if (!g || !m) return null;
      const ms = chambersOf(g.id), idx = ms.findIndex(x => x.id === m.id);
      const state = m.status === 'done' ? ['done', 'Done'] : m.id === g.stats.current_milestone_id ? ['now', 'You are here'] : ['later', 'Later'];
      const stepEntry = m.status === 'done' ? S.st.commits.find(c => c.kind === 'milestone' && c.milestone_id === m.id) : null;
      return {
        title: `Step ${idx + 1} of ${ms.length}`,
        top: `<h2 class="ss-h">${esc(m.title)}</h2><span class="ss-st st-${state[0]}">${state[1]}</span>${m.detail ? `<p class="ss-d">${esc(m.detail)}</p>` : ''}`,
        tasks: tasksOfMs(m.id).map(t => cell(t)).join(''),
        acts: `<div class="grp">${m.status === 'done'
          ? row('ms-done', ICON.back, 'Reopen step', { id: m.id, v: 'todo' }) + (stepEntry ? row('doc-entry', ICON.camera, stepEntry.doc ? 'Step write-up' : 'Show what you made', { id: stepEntry.id }) : '')
          : row('ms-done', ICON.check, 'Mark step done', { id: m.id, v: 'done' })}
          ${isOpen(g) ? row('entry', ICON.camera, 'Add to journal', { goal: g.id, ms: m.id }) : ''}</div>
          <div class="grp">${idx > 0 ? row('ms-move', ICON.up, 'Move up', { id: m.id, dir: -1 }) : ''}${idx < ms.length - 1 ? row('ms-move', ICON.down, 'Move down', { id: m.id, dir: 1 }) : ''}</div>`,
        color: g.color,
      };
    };
    const p = parts();
    if (!p) return;
    openModal(`<div class="step-sheet" style="--c:${p.color}">
        <div class="sh-bar"><span class="sh-l"><button type="button" class="sh-btn" data-act="modal-close">Close</button></span><b class="sh-title">${esc(p.title)}</b>
          <span class="sh-r"><button type="button" class="sh-btn" data-act="edit-ms" data-id="${id}">Edit</button></span></div>
        <div class="ss-top">${p.top}</div>
        <div class="grp ss-tasks"><div class="ss-cells">${p.tasks}</div>
          <form class="ic-add" data-form="add-task" data-goal="${gid}" data-ms="${id}">${ICON.plus}<input name="title" placeholder="Add a task" autocomplete="off" enterkeyhint="done" maxlength="200" aria-label="New task"><input type="hidden" name="est" value="30"></form></div>
        <div class="ss-acts">${p.acts}</div></div>`, { cls: 'step' });
    // the step changes while the sheet is open: redraw it, but keep the box you are typing in
    S.modal.refresh = () => {
      const box = $('#modal-root .step-sheet');
      if (!box) return;
      const q = parts();
      if (!q) { closeModal(); return; }
      box.querySelector('.sh-title').textContent = q.title;
      box.querySelector('.ss-top').innerHTML = q.top;
      box.querySelector('.ss-cells').innerHTML = q.tasks;
      box.querySelector('.ss-acts').innerHTML = q.acts;
    };
  }

  // ---------------------------------------------------------------- banners: the reminder ant, the iPhone way

  let ban = null, banT = 0;
  function banner(m) {
    if (ban && ban.onClose) ban.onClose('replaced');
    ban = m;
    clearTimeout(banT);
    let el = $('#pbanner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pbanner';
      document.body.appendChild(el);
      el.addEventListener('click', e => {
        if (!ban || e.target.closest('[data-url]')) return;
        const b = e.target.closest('[data-pb]');
        const k = b ? b.dataset.pb : ban.actions && ban.actions.length ? '0' : 'x';
        const a = /^\d+$/.test(k) ? ban.actions[+k] : null;
        hideBanner(k === 'later' ? 'later' : a ? 'act' : 'close');
        if (a && a.run) a.run();
      });
    }
    const acts = (m.actions || []).map((a, i) => `<button type="button" class="pb-b${i ? '' : ' fill'}" data-pb="${i}">${esc(a.label)}</button>`).join('')
      + (m.later ? '<button type="button" class="pb-b" data-pb="later">Later</button>' : '');
    el.innerHTML = `<div class="pb-card" role="status" aria-live="polite"><span class="pb-ic">${ICON.ant}</span>
        <div class="pb-main"><div class="pb-top"><b>Ant</b><span>now</span></div><p>${m.html || esc(m.text)}</p>${acts ? `<div class="pb-acts">${acts}</div>` : ''}</div></div>`;
    el.classList.remove('out');
    el.classList.add('on');
    banTime(m);
  }
  // like iOS, a banner leaves after a few seconds; it waits while a finger is on it
  function banTime(m) {
    clearTimeout(banT);
    banT = setTimeout(() => { if (ban === m) hideBanner('timeout'); }, Math.min(m.stay || 8000, 8000));
  }
  function hideBanner(how) {
    const el = $('#pbanner');
    const m = ban;
    ban = null;
    clearTimeout(banT);
    if (m && m.onClose) m.onClose(how);
    if (!el) return;
    el.classList.add('out');
    el.classList.remove('on');
    const card = el.querySelector('.pb-card');
    if (card) card.style.transform = '';
  }

  // a light tap of the Taptic Engine: Safari ticks when a switch is flipped, so flip a hidden one
  const hap = document.createElement('label');
  hap.id = 'haptic';
  hap.setAttribute('aria-hidden', 'true');
  hap.innerHTML = '<input type="checkbox" switch tabindex="-1">';
  document.body.appendChild(hap);
  function haptic() {
    try { hap.click(); } catch {}
    if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
  }

  // ---------------------------------------------------------------- gestures

  let G = null;
  const W = () => innerWidth;
  const anim = (el, from, to, ms, then) => {
    if (REDUCED || !el.animate) { el.style.transform = to === 'none' ? '' : to; if (then) then(); return; }
    const a = el.animate([{ transform: from || 'none' }, { transform: to }], { duration: ms, easing: EASE });
    el.style.transform = to === 'none' ? '' : to;
    let done = false;
    const fin = () => { if (done) return; done = true; if (then) then(); };
    a.onfinish = fin;
    setTimeout(fin, ms + 120);
  };

  function setOff(el, off, snap) {
    el._off = off;
    el.style.setProperty('--off', off + 'px');
    const inner = el.querySelector('.ic-in');
    el.classList.toggle('snap', !!snap);
    inner.style.transform = off ? `translateX(${off}px)` : '';
    el.classList.toggle('open-l', off > 0);
    el.classList.toggle('open-t', off < 0);
    if (snap) setTimeout(() => el.classList.remove('snap'), 320);
  }
  function closeRow(el) { if (el && el.isConnected) setOff(el, 0, true); if (P.openRow === el) P.openRow = null; }

  function menuAt(t) {
    if (t.closest('input, textarea, select, .sh-bar, #tabbar, .ip-bar')) return null;
    const el = t.closest('[data-menu]');
    if (el) {
      const [k, a, b] = el.dataset.menu.split(':');
      const items = k === 'task' ? taskMenu(+a) : k === 'goal' ? goalMenu(+a) : k === 'entry' ? entryMenu(+a) : k === 'step' ? stepMenu(+a, +b) : null;
      const title = k === 'task' ? (S.I.task.get(+a) || {}).title : k === 'goal' ? (goalOf(+a) || {}).title : k === 'entry' ? (S.I.commit.get(+a) || {}).message : '';
      return items ? { items, title } : null;
    }
    if (t.closest('#modal-root')) return null;
    const items = ctxFor(t);
    if (!items) return null;
    const stop = t.closest('.stop[data-act="select-ms"]');
    return { items, title: stop ? (S.I.ms.get(+stop.dataset.id) || {}).title : '' };
  }
  // a right-click, or the browser's own long-press: the same menu, unless a touch already opened it
  function contextMenu(t) {
    if (Date.now() - P.touchAt < 1200 || ctx.el) return;
    const m = menuAt(t);
    if (m) actionSheet(m.items, m.title);
  }
  function longPress() {
    if (!G || G.kind) return;
    const m = menuAt(G.tg);
    if (!m) return;
    G.kind = 'press';
    haptic();
    actionSheet(m.items, m.title);
  }

  const SETUP = {
    edge: g => {
      const st = P.stacks[P.tab];
      const cur = g.can.sec;
      const under = build(st[st.length - 2], 'under');
      under.inert = true;
      $('#main').insertBefore(under, cur);
      place(under, under.dataset.hash);
      if (under.querySelector('[data-hill]')) mountHill();
      under.style.transform = `translateX(${-W() * 0.3}px)`;
      g.cur = cur;
      g.under = under;
      P.edging = true;
    },
    row: g => {
      const el = g.can.row;
      if (P.openRow && P.openRow !== el) closeRow(P.openRow);
      g.row = el;
      g.base = el._off || 0;
      g.lead = el.querySelector('.swl-lead');
      g.trail = el.querySelector('.swl-trail');
      el.classList.add('swiping');
    },
    sheet: g => { g.modal = g.can.sheet; g.back = g.modal.parentElement; g.dirty = !!(S.modal && S.modal.dirty); },
    ptr: g => { g.sec = g.can.sec; g.body = g.sec.querySelector('.ip-body'); g.spin = g.sec.querySelector('.ip-ptr'); g.sec.classList.add('pulling'); },
    lby: g => { g.img = $('#modal-root .lb-img'); g.back = $('#modal-root .modal-back'); },
    lbx: g => { g.img = $('#modal-root .lb-img'); },
    banner: g => { g.card = $('#pbanner .pb-card'); if (g.card) g.card.style.transition = 'none'; clearTimeout(banT); },
  };
  const MOVE = {
    edge: (g, dx) => {
      const x = Math.max(0, dx);
      g.cur.style.transform = `translateX(${x}px)`;
      g.under.style.transform = `translateX(${(x - W()) * 0.3}px)`;
    },
    row: (g, dx) => {
      let off = g.base + dx;
      if ((off > 0 && !g.lead) || (off < 0 && !g.trail)) off *= 0.2;
      const w = g.row.offsetWidth;
      const full = off > w * 0.55 && g.lead ? 'l' : off < -w * 0.55 && g.trail ? 't' : '';
      if (full !== g.full) {
        g.full = full;
        g.row.classList.toggle('full-l', full === 'l');
        g.row.classList.toggle('full-t', full === 't');
      }
      setOff(g.row, off);
    },
    sheet: (g, dx, dy) => {
      let y = Math.max(0, dy);
      if (g.dirty) y = 60 * Math.log1p(y / 60);
      g.sy = y;
      g.modal.style.transform = `translateY(${y}px)`;
      g.back.style.setProperty('--shade', String(Math.max(0, 1 - y / Math.max(1, g.modal.offsetHeight))));
    },
    ptr: (g, dx, dy) => {
      const pull = Math.min(150, Math.max(0, dy) * 0.5);
      g.pull = pull;
      g.body.style.transform = pull ? `translateY(${pull}px)` : '';
      g.spin.style.opacity = String(Math.min(1, pull / 64));
      g.spin.style.transform = `rotate(${pull * 4}deg)`;
      const armed = pull >= 64;
      if (armed !== !!g.armed) { g.armed = armed; g.sec.classList.toggle('armed', armed); }
    },
    lby: (g, dx, dy) => {
      const y = Math.max(0, dy);
      if (g.img) g.img.style.transform = `translateY(${y}px) scale(${1 - Math.min(0.25, y / 1600)})`;
      if (g.back) g.back.style.setProperty('--shade', String(Math.max(0.2, 1 - y / 400)));
    },
    lbx: (g, dx) => { if (g.img) g.img.style.transform = `translateX(${dx}px)`; },
    banner: (g, dx, dy) => { if (g.card) g.card.style.transform = `translateY(${Math.min(0, dy)}px)`; },
  };
  const END = {
    edge: g => {
      const x = Math.max(0, g.x - g.x0);
      const done = x > W() * 0.4 || (g.vx > 0.35 && x > 24);
      const ms = 280;
      const fromC = g.cur.style.transform, fromU = g.under.style.transform;
      if (done) {
        anim(g.under, fromU, 'none', ms);
        anim(g.cur, fromC, `translateX(${W()}px)`, ms, () => {
          P.popDone = true;
          const st = P.stacks[P.tab];
          nav(st[st.length - 2], 'back');
        });
      } else {
        anim(g.under, fromU, `translateX(${-W() * 0.3}px)`, ms, () => { g.under.remove(); P.edging = false; });
        anim(g.cur, fromC, 'none', ms);
      }
    },
    row: g => {
      const el = g.row;
      el.classList.remove('swiping', 'full-l', 'full-t');
      if (g.full) {
        const btn = (g.full === 'l' ? g.lead : g.trail).querySelector('button');
        haptic();
        setOff(el, 0, true);
        P.openRow = null;
        if (btn) btn.click();
        return;
      }
      const off = el._off || 0;
      const lw = g.lead ? 84 : 0, tw = g.trail ? g.trail.querySelectorAll('button').length * 84 : 0;
      const to = (off > 52 || (g.vx > 0.4 && off > 10)) && lw ? lw : (off < -52 || (g.vx < -0.4 && off < -10)) && tw ? -tw : 0;
      setOff(el, to, true);
      P.openRow = to ? el : null;
    },
    sheet: g => {
      const y = g.sy || 0;
      const away = y > 130 || (g.vy > 0.6 && y > 30);
      if (away && !g.dirty) { closeModal(); return; }
      g.back.style.removeProperty('--shade');
      anim(g.modal, g.modal.style.transform, 'none', 300);
      if (away || (g.dirty && y > 40)) actionSheet([it('Discard changes', null, 'modal-close', {}, { danger: true })], '', 'Keep editing');
    },
    ptr: g => {
      g.sec.classList.remove('pulling', 'armed');
      if (g.pull >= 64) refresh(g.sec);
      else { anim(g.body, g.body.style.transform, 'none', 280); g.spin.style.opacity = '0'; }
    },
    lby: g => {
      const y = g.y - g.y0;
      if (y > 110 || (g.vy > 0.6 && y > 30)) { closeModal(); return; }
      if (g.back) g.back.style.removeProperty('--shade');
      if (g.img) anim(g.img, g.img.style.transform, 'none', 260);
    },
    lbx: g => {
      const dx = g.x - g.x0;
      if (g.img) g.img.style.transform = '';
      if (Math.abs(dx) > 60 && S.modal && S.modal.lb && S.modal.lb.c.photos.length > 1) ACT.lb({ d: dx < 0 ? 1 : -1 });
    },
    banner: g => {
      const dy = g.y - g.y0;
      if (g.card) g.card.style.transition = '';
      if (dy < -28 || g.vy < -0.4) hideBanner('close');
      else { if (g.card) anim(g.card, g.card.style.transform, 'none', 260); if (ban) banTime(ban); }
    },
  };

  async function refresh(sec) {
    const body = sec.querySelector('.ip-body'), spin = sec.querySelector('.ip-ptr');
    sec.classList.add('refreshing');
    haptic();
    anim(body, body.style.transform, 'translateY(60px)', 220);
    const t0 = Date.now();
    try { await api('GET', '/api/state'); } catch { /* offline: the state the phone kept stays */ }
    await new Promise(ok => setTimeout(ok, Math.max(0, 600 - (Date.now() - t0))));
    sec.classList.remove('refreshing');
    anim(body, body.style.transform, 'none', 320);
    spin.style.opacity = '0';
  }

  document.addEventListener('touchstart', e => {
    P.touchAt = Date.now();
    if (!PHONE.matches || !S.st || e.touches.length > 1) { G = null; return; }
    const t = e.touches[0];
    const tg = e.target instanceof Element ? e.target : e.target.parentElement;
    if (!tg) { G = null; return; }
    G = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, lx: t.clientX, ly: t.clientY, lt: e.timeStamp, vx: 0, vy: 0, tg, kind: null, can: {} };
    // a row left open closes at the next touch anywhere else, and that touch does nothing more
    if (P.openRow && !P.openRow.contains(tg)) { closeRow(P.openRow); G.eat = true; return; }
    if (ctx.el) { G = null; return; }
    const c = G.can;
    const back = tg.closest('#modal-root .modal-back');
    if (tg.closest('#pbanner')) c.banner = true;
    else if (back) {
      if (back.classList.contains('lightbox')) c.lb = true;
      else if (back.classList.contains('sheet')) {
        const modal = back.querySelector('.modal');
        if (modal.contains(tg)) { c.sheet = modal; c.bar = !!tg.closest('.sh-grab, .sh-bar'); c.row = tg.closest('[data-swipe]'); }
      }
    } else if (!S.modal) {
      const sec = tg.closest('#main > .ip.cur');
      if (sec) {
        const sc = scrollerOf(sec);
        c.sec = sec;
        c.sc = sc;
        c.edge = t.clientX < 28 && (P.stacks[P.tab] || []).length > 1 && !P.busy;
        c.row = tg.closest('[data-swipe]');
        c.ptr = sc.scrollTop <= 0 && sc.contains(tg);
        c.hscroll = !!tg.closest('.pj-ph, .trks, .v3d, .seg-i');
      }
    }
    if ((c.sec || c.sheet) && !tg.closest('input, textarea, select')) G.press = setTimeout(longPress, 460);
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!G) return;
    const t = e.touches[0];
    const dt = Math.max(1, e.timeStamp - G.lt);
    G.vx = 0.6 * G.vx + 0.4 * ((t.clientX - G.lx) / dt);
    G.vy = 0.6 * G.vy + 0.4 * ((t.clientY - G.ly) / dt);
    G.lx = G.x = t.clientX;
    G.ly = G.y = t.clientY;
    G.lt = e.timeStamp;
    let dx = G.x - G.x0, dy = G.y - G.y0;
    if (!G.kind) {
      if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
      clearTimeout(G.press);
      const c = G.can;
      const across = Math.abs(dx) > Math.abs(dy) * 1.15;
      const ta = G.tg.closest('textarea');
      const top = c.sheet && c.sheet.scrollTop <= 0 && (!ta || ta.scrollTop <= 0);
      G.kind = across
        ? (c.edge && dx > 0 ? 'edge' : c.row && !c.hscroll ? 'row' : c.lb ? 'lbx' : 'none')
        : (c.banner && dy < 0 ? 'banner' : c.sheet && dy > 0 && (c.bar || top) ? 'sheet' : c.lb && dy > 0 ? 'lby' : c.ptr && dy > 0 && c.sc.scrollTop <= 0 ? 'ptr' : 'none');
      if (G.kind !== 'none') {
        if (G.eat) G.eat = false;
        SETUP[G.kind](G);
        G.x0 += Math.sign(dx) * 7 * (across ? 1 : 0);     // take over from here, without a jump
        G.y0 += Math.sign(dy) * 7 * (across ? 0 : 1);
        dx = G.x - G.x0;
        dy = G.y - G.y0;
      }
    }
    if (G.kind === 'none' || G.kind === 'press') return;
    if (e.cancelable) e.preventDefault();
    MOVE[G.kind](G, dx, dy);
  }, { passive: false });

  const finish = (e, cancelled) => {
    P.touchAt = Date.now();
    if (!G) return;
    clearTimeout(G.press);
    const g = G;
    G = null;
    const mine = g.kind && g.kind !== 'none';
    if (mine || g.eat) {
      if (e.cancelable) e.preventDefault();
      P.noClick = Date.now() + 450;
    }
    if (!mine || g.kind === 'press') return;
    if (cancelled && g.kind === 'row') { g.full = ''; }
    END[g.kind](g);
  };
  document.addEventListener('touchend', e => finish(e, false), { passive: false });
  document.addEventListener('touchcancel', e => finish(e, true), { passive: false });
  // the click a browser sends after a swipe or a press: not a tap
  document.addEventListener('click', e => {
    if (e.isTrusted && Date.now() < P.noClick && PHONE.matches) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // a form changed in a sheet: pulling it down asks before throwing that away
  $('#modal-root').addEventListener('input', () => { if (S.modal) S.modal.dirty = true; });
  // like a code field on iOS: the sixth digit sends it (the number pad has no Return key)
  document.addEventListener('input', e => {
    const i = e.target;
    if (i.classList && i.classList.contains('pair-code') && i.value.replace(/\D/g, '').length === 6 && i.form) i.form.requestSubmit();
  });

  // ---------------------------------------------------------------- actions only the phone has

  Object.assign(ACT, {
    'p-tab': d => {
      const t = d.tab;
      if (t === P.tab) {
        const st = P.stacks[t];
        if (st.length > 1) nav(st[0], 'replace');
        else { const sc = $('#main > .ip.cur .ip-scroll'); if (sc) sc.scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' }); }
        return;
      }
      if (P.openRow) closeRow(P.openRow);
      P.nextTab = t;
      nav(last(P.stacks[t]), 'replace');
    },
    'p-back': () => back(),
    'p-accent': d => {
      haptic();
      document.querySelectorAll('#main .acc-b').forEach(b => { b.classList.toggle('on', b.dataset.v === d.v); b.setAttribute('aria-pressed', b.dataset.v === d.v); });
      setLook({ accent: d.v });
    },
    'p-settings-pc': () => settingsModal(),
    'p-seg': d => nav(d.h, 'replace'),
    'p-task': d => { const t = S.I.task.get(+d.id); const items = t && taskMenu(t.id); if (items) actionSheet(items, t.title); },
    'p-goal': d => {
      const g = goalOf(d.id);
      if (!g) return;
      const open = isOpen(g), side = !!g.parent_id;
      const items = [];
      if (open) items.push(it(chambersOf(g.id).length ? 'Plan more steps' : 'Plan steps', null, 'plan', { id: g.id }), it('Add a step', null, 'add-ms', { goal: g.id }));
      if (open && !side) items.push(it('Start a side project', null, 'branch', { id: g.id }));
      items.push(it('Add a resource', null, 'add-res', { goal: g.id }));
      if (!(g.kind === 'project' || g.has_scene || g.page)) items.push(it('3D model', null, 'p-seg', { h: `#/g/${g.id}/3d` }));
      items.push(it('Edit goal', null, 'edit-goal', { id: g.id }));
      if (open && !side) items.push(it('Mark goal finished', null, 'finish-goal', { id: g.id }));
      if (!open && g.status !== 'merged') items.push(it('Reopen goal', null, 'reopen-goal', { id: g.id }));
      items.push(it('Delete goal', null, 'delete-goal', { id: g.id }, { danger: true }));
      actionSheet(items, g.title);
    },
    'p-new-task': () => {
      const goals = openGoals().filter(([g]) => g.status === 'active');
      if (!goals.length) { ACT['new-goal'](); return; }
      const nxt = nextUp();
      const sel = goals.some(([g]) => g.id === S.qaGoal) ? S.qaGoal : nxt && goals.some(([g]) => g.id === nxt.goal_id) ? nxt.goal_id : goals[0][0].id;
      formModal({
        title: 'New task', submit: 'Add',
        fields: [
          { name: 'title', label: 'Task', placeholder: 'What to do', autofocus: true, maxlength: 200 },
          { name: 'goal', label: 'Goal', type: 'select', value: sel, options: goals.map(([g, depth]) => [g.id, `${depth ? '↳ ' : ''}${g.icon ? g.icon + ' ' : ''}${g.title}`]) },
          { name: 'est', label: 'Time', type: 'select', value: '30', options: [['10', '10 minutes'], ['15', '15 minutes'], ['20', '20 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour'], ['90', '1½ hours'], ['120', '2 hours']] },
        ],
        onSubmit: async v => {
          const title = v.title.trim();
          if (!title) throw new Error('Name the task.');
          S.qaGoal = +v.goal;
          await api('POST', '/api/tasks', { goal_id: +v.goal, title, est_min: +v.est || 30, today: true });
          toast('Added to today');
        },
      });
    },
  });
  // Settings on a phone: a page of its own, not the desktop form
  const deskSettings = ACT.settings;
  ACT.settings = d => { if (!PHONE.matches) return deskSettings(d); P.push = undefined; nav('#/settings'); };

  // a prompt copied for Claude: on a phone the next step is the Claude app, so it is one tap away
  const openClaude = () => {
    for (const h of document.querySelectorAll('#modal-root .paste-hint, #modal-root .ef-paste > p')) {
      if (h.textContent.trim() && !h.querySelector('.open-claude')) h.insertAdjacentHTML('beforeend', '<a class="open-claude" data-url="https://claude.ai/new" role="link" tabindex="0">Open Claude</a>');
    }
  };
  for (const k of ['plan-claude', 'entry-claude', 'scene-claude', 'scene-copy', 'page-claude']) {
    const desk = ACT[k];
    ACT[k] = async (d, el, e) => {
      await desk(d, el, e);
      if (!PHONE.matches) return;
      openClaude();
      setTimeout(openClaude, 600);        // the 3D sheet opens a moment after the copy
    };
  }

  // on a phone a step opens as a sheet over the path, instead of a panel beside it
  for (const k of ['select-ms', 'open-ms']) {
    const desk = ACT[k];
    ACT[k] = (d, el, e) => {
      if (!PHONE.matches) return desk(d, el, e);
      const here = S.route.view === 'goal' && S.route.id === +d.goal;
      if (here) { stepSheet(+d.goal, +d.id); return; }
      go(`#/g/${d.goal}`);
      setTimeout(() => stepSheet(+d.goal, +d.id), SLIDE + 60);
    };
  }

  // the window changed between phone and desktop sizes: start over next time
  function reset() {
    P.tab = null;
    P.busy = null;
    P.openRow = null;
    P.edging = false;
    P.popDone = false;
    document.body.classList.remove('sheet-open');
    if (ban) hideBanner('replaced');
  }

  return { render, sheet, closing, actionSheet, contextMenu, banner, hideBanner, lost, reset, haptic, get bannerOn() { return !!ban; }, _P: P };
})();
