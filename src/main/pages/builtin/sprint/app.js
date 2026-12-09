// Sprint Plan: state, loading, the header, filters, tabs and keys. Dialogs live in editors.js.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const $ = (id) => document.getElementById(id);
  const ACTIVITY_KEEP = 400;
  const FRESH_MS = 2600;
  const TABS = ['timeline', 'board', 'features', 'backlog', 'epics', 'insights', 'report', 'retro', 'activity'];
  const FILTER_TABS = ['timeline', 'board', 'features', 'backlog'];
  // Three tabs on top; each holds a few views, switched inside it. A tab remembers the view you left it on.
  const GROUPS = {
    plan: [['timeline', 'Timeline'], ['epics', 'Epics']],
    work: [['features', 'List'], ['board', 'Board'], ['backlog', 'Backlog']],
    reports: [['report', 'Status report'], ['insights', 'Insights'], ['retro', 'Retro'], ['activity', 'Activity']],
  };
  const GROUP_KEYS = Object.keys(GROUPS);
  const groupOf = (tab) => GROUP_KEYS.find((g) => GROUPS[g].some(([id]) => id === tab)) || 'plan';
  const lastIn = { plan: 'timeline', work: 'features', reports: 'report' };

  const state = (ST.state = {
    sprints: [], features: [], milestones: [], activity: [], epics: [], retros: [], settings: {},
    welcome: false, auto: { repos: [], suggest: [], dismissed: [], seenAt: '', building: '', standup: null, reviews: [], issues: [] },
    scope: null, tab: 'timeline', owner: 'all', filter: { q: '', type: '', prio: '', epic: '' }, colorBy: 'status',
    reportMode: 'weekly', reportOwners: false, reportRefs: true, fresh: new Set(), filtersOpen: false,
  });
  let ownWrites = 0;

  // ---------------------------------------------------------------- normalising what anyone wrote
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && x.id) : []);
  const oneOf = (v, opts, dflt) => (opts.some((o) => (o.id || o) === v) ? v : dflt);
  const date = (v) => (ST.parse(v) ? v : '');
  const str = (v) => (v == null ? '' : String(v));
  const clamp = (n, lo, hi, dflt) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt);

  function normFeature(f) {
    return {
      ...f,
      title: str(f.title) || 'Untitled', summary: str(f.summary), sprint: str(f.sprint), epic: str(f.epic),
      status: oneOf(f.status, ST.STATUSES, 'planned'), type: oneOf(f.type || f.kind, ST.TYPES, 'feature'),
      owner: f.owner === 'claude' ? 'claude' : 'you', priority: oneOf(f.priority, ST.PRIORITIES, 'P2'),
      confidence: oneOf(f.confidence, ST.CONFIDENCE, 'high'), estimate: Number(f.estimate) > 0 ? Number(f.estimate) : '',
      start: date(f.start), end: date(f.end), baseStart: date(f.baseStart), baseEnd: date(f.baseEnd), done_at: date(f.done_at),
      deps: Array.isArray(f.deps) ? f.deps.map(String) : [], criteria: ST.criteria(f),
      blocker: str(f.blocker), branch: str(f.branch), pr: str(f.pr), ticket: str(f.ticket),
      metric: str(f.metric), metricNow: str(f.metricNow), slipReason: str(f.slipReason), notes: str(f.notes),
      needsHelp: f.needsHelp === true, carried: Math.max(0, Math.round(Number(f.carried) || 0)),
    };
  }
  const normEpic = (e) => ({
    ...e, title: str(e.title) || 'Untitled epic', summary: str(e.summary), due: date(e.due),
    color: ST.EPIC_COLORS.some((c) => c.id === e.color) ? e.color : ST.EPIC_COLORS[0].id, status: oneOf(e.status, ST.EPIC_STATUS, 'active'),
  });
  const normSettings = (s) => {
    const o = s && typeof s === 'object' ? s : {};
    return {
      team: str(o.team), name: str(o.name), sprintDays: clamp(Number(o.sprintDays), 5, 42, 14),
      meetingLoad: clamp(Number(o.meetingLoad), 0, 90, 20), reviewShare: clamp(Number(o.reviewShare), 0, 100, 25),
      remind: o.remind !== false, notifiedOn: date(o.notifiedOn), morningAsked: !!o.morningAsked,
      reviewDays: clamp(Number(o.reviewDays), 0, 2, 0.25),
      // Time: which weekdays you work (0 = Sunday), days nobody works, and what an estimate is counted in.
      workDays: (() => { const w = [...new Set((Array.isArray(o.workDays) ? o.workDays : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))]; return w.length ? w.sort() : [1, 2, 3, 4, 5]; })(),
      holidays: [...new Set((Array.isArray(o.holidays) ? o.holidays : []).map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(-200),
      unit: oneOf(o.unit, ST.UNITS, 'days'), pointDays: clamp(Number(o.pointDays), 0.1, 5, 1),
      // Automation (wiring/sprint.js reads these too).
      autoTrack: o.autoTrack !== false, done: o.done === 'released' ? 'released' : 'merged', ticketPattern: str(o.ticketPattern).slice(0, 60),
      excludeRepos: (Array.isArray(o.excludeRepos) ? o.excludeRepos : []).map(String).slice(0, 100),
      morningTime: /^\d{2}:\d{2}$/.test(o.morningTime || '') ? o.morningTime : '08:45', morningMode: o.morningMode === 'read' ? 'read' : 'edit',
      // What reports you copy for your manager show.
      hideOwner: !!o.hideOwner, hideTech: !!o.hideTech, showExperiments: o.showExperiments !== false, signoff: str(o.signoff).slice(0, 80),
    };
  };
  ST.normSettings = normSettings;

  async function load(first) {
    const d = (await shellby.data.get()) || {};
    // First run: no example plan any more. The welcome offers Claude building it from your repos (auto.js).
    state.welcome = !d.seeded && !list(d.sprints).length && !list(d.features).length;
    if (first && d.guide !== ST.GUIDE) {
      Promise.resolve(shellby.data.set({ guide: ST.GUIDE })).catch(() => {});
    }
    const before = new Map(state.features.map((f) => [f.id, JSON.stringify(f)]));
    state.sprints = list(d.sprints).filter((s) => ST.parse(s.start) && ST.parse(s.end)).sort((a, b) => a.start.localeCompare(b.start));
    state.features = list(d.features).map(normFeature);
    state.milestones = list(d.milestones).filter((m) => ST.parse(m.date));
    state.activity = list(d.activity);
    state.epics = list(d.epics).map(normEpic);
    state.retros = list(d.retros).filter((r) => r.sprint && r.text);
    state.settings = normSettings(d.settings);
    ST.setWorkWeek(state.settings.workDays, state.settings.holidays);
    const arr = (v) => (Array.isArray(v) ? v : []);
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
    state.auto = {
      repos: arr(d.repos).filter((r) => obj(r) && r.name), suggest: arr(d.autoSuggest).filter((s) => obj(s) && s.branch),
      dismissed: arr(d.autoDismissed).filter((b) => typeof b === 'string'),
      reviews: arr(d.reviews).filter((x) => obj(x) && x.number), issues: arr(d.autoIssues).filter((x) => obj(x) && x.number), seenAt: str(d.autoSeenAt), building: str(d.building), standup: obj(d.standup),
    };
    if (!first) state.features.forEach((f) => { if (before.get(f.id) !== JSON.stringify(f)) state.fresh.add(f.id); });
    if (state.scope !== 'all' && !sprintById(state.scope)) state.scope = currentSprintId();
    if (state.filter.epic && state.filter.epic !== '-' && !ST.byId(state.epics, state.filter.epic)) state.filter.epic = '';
    render();
    if (state.fresh.size) setTimeout(() => state.fresh.clear(), FRESH_MS);
    if (first) remind();
  }

  /** Once a day, a notification about my work due today or overdue. */
  function remind() {
    const s = state.settings;
    const t = ST.today();
    if (!s.remind || s.notifiedOn === t || typeof shellby.notify !== 'function') return;
    const mine = state.features.filter((f) => f.owner === 'you' && f.status !== 'done' && f.start);
    const due = mine.filter((f) => ST.endOf(f) === t).length;
    const late = mine.filter(ST.isOverdue).length;
    if (!due && !late) return;
    const parts = [];
    if (due) parts.push(due + ' due today');
    if (late) parts.push(late + ' overdue');
    Promise.resolve(shellby.notify('Sprint plan', 'Your work: ' + parts.join(', ') + '.')).catch(() => {});
    Promise.resolve(shellby.data.set({ settings: { ...s, notifiedOn: t } })).catch(() => {});
  }

  function currentSprintId() {
    const t = ST.today();
    const open = state.sprints.filter((s) => !s.closedAt);
    const cur = open.find((s) => s.start <= t && t <= s.end) || open.find((s) => s.start > t) || state.sprints.find((s) => s.start <= t && t <= s.end) || state.sprints[state.sprints.length - 1];
    return cur ? cur.id : 'all';
  }

  async function write(fn, note, item) {
    ownWrites += 1;
    try {
      await fn();
      if (note) await shellby.data.append('activity', { id: ST.uid('a'), at: new Date().toISOString(), by: 'you', text: note, item: item || '' });
      if (state.activity.length > ACTIVITY_KEEP) {
        const keep = state.activity.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, ACTIVITY_KEEP - 50);
        await shellby.data.set({ activity: keep });
      }
    } catch (e) {
      toast('That didn\'t save: ' + (e && e.message ? e.message : 'try again'));
    } finally {
      ownWrites -= 1;
    }
    await load(false);
  }

  // ---------------------------------------------------------------- what's in view
  const sprintById = (id) => ST.byId(state.sprints, id);
  const epicById = (id) => ST.byId(state.epics, id);
  function matches(f) {
    const q = state.filter.q.trim().toLowerCase();
    if (q && ![f.title, f.summary, f.ticket, f.pr, f.branch, f.notes, (epicById(f.epic) || {}).title].join(' ').toLowerCase().includes(q)) return false;
    if (state.filter.type && f.type !== state.filter.type) return false;
    if (state.filter.prio && f.priority !== state.filter.prio) return false;
    if (state.filter.epic === '-' ? !!f.epic : state.filter.epic && f.epic !== state.filter.epic) return false;
    return state.owner === 'all' || f.owner === state.owner;
  }
  const scoped = () => state.features.filter((f) => (state.scope === 'all' ? !!f.sprint : f.sprint === state.scope));
  const visible = () => scoped().filter(matches);
  const backlog = () => state.features.filter((f) => !f.sprint && f.status !== 'done' && matches(f));
  const withNames = (f) => ({ ...f, sprintName: (sprintById(f.sprint) || {}).name || 'Backlog' });
  const epicColor = (f) => (state.colorBy === 'epic' ? (epicById(f.epic) || {}).color || '' : '');
  const sprintFeats = (s) => state.features.filter((f) => f.sprint === s.id);

  function setTab(tab) {
    if (!TABS.includes(tab)) return;
    state.tab = tab;
    lastIn[groupOf(tab)] = tab;
    render();
  }

  // ---------------------------------------------------------------- render
  function render() {
    const s = state.settings;
    $('pageTitle').textContent = s.team || '';
    renderScope();
    renderHeader();
    ST.app.renderAuto();
    document.body.classList.toggle('first-run', state.welcome);
    const group = groupOf(state.tab);
    document.querySelectorAll('.sub').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.group === group)));
    document.querySelectorAll('#ownerFilter button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.owner === state.owner)));
    $('nFeatures').textContent = String(visible().length || '');
    const filtering = FILTER_TABS.includes(state.tab);
    $('tools').hidden = !filtering;
    $('filters').hidden = !filtering || !(state.filtersOpen || activeFilters());
    $('filterBtn').setAttribute('aria-expanded', String(!$('filters').hidden));
    $('nFilters').textContent = activeFilters() ? String(activeFilters()) : '';
    syncFilters();
    const view = $('view');
    view.replaceChildren();
    if (state.welcome) { ST.app.renderWelcome(view); return; }
    view.append(viewSwitch(group));
    VIEWS[state.tab](view);
  }

  const activeFilters = () => ['type', 'prio', 'epic'].filter((k) => state.filter[k]).length;

  /** The views inside a tab, as a small segmented switch at the top of it. */
  function viewSwitch(group) {
    const counts = {
      backlog: state.features.filter((f) => !f.sprint && f.status !== 'done').length,
      activity: state.activity.filter((a) => ST.iso(new Date(a.at)) === ST.today()).length,
    };
    const nav = el('div', 'views-switch');
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Views');
    GROUPS[group].forEach(([id, label]) => {
      const b = el('button', null, label);
      b.type = 'button';
      b.dataset.view = id;
      b.setAttribute('aria-pressed', String(id === state.tab));
      if (counts[id]) b.append(el('span', 'n', String(counts[id])));
      b.addEventListener('click', () => setTab(id));
      nav.append(b);
    });
    return nav;
  }

  const opts = () => ({ fresh: state.fresh, all: state.features, onOpen: (f) => ST.app.openFeature(f), epicColor, epicById });
  const VIEWS = {
    timeline: renderTimelineTab,
    board: (v) => ST.renderBoard(v, visible(), { ...opts(), onStatus: (f, st) => ST.app.setStatus(f, st) }),
    features: (v) => {
      ST.quickAdd(v, 'Add to ' + ((sprintById(state.scope) || {}).name || 'the backlog') + '…', (t) => ST.app.quickAdd(t, sprintById(state.scope)));
      ST.renderFeatures(v, visible().map(withNames), { ...opts(), onAdd: () => ST.app.openFeature(null), showSprint: state.scope === 'all' });
    },
    backlog: (v) => ST.renderBacklog(v, backlog(), {
      ...opts(), state, sprints: state.sprints, onQuickAdd: (t) => ST.app.quickAdd(t, null),
      onAssign: (f, id) => ST.app.assign(f, sprintById(id)), onImport: () => ST.app.openImport(),
    }),
    epics: (v) => ST.renderEpics(v, state.epics, state.features, {
      onOpen: (e) => ST.app.openEpic(e), onNew: () => ST.app.openEpic(null), onOpenItem: (f) => ST.app.openFeature(f),
      onFilter: (e) => { state.filter = { q: '', type: '', prio: '', epic: e.id }; state.scope = 'all'; setTab('board'); },
    }),
    insights: (v) => ST.renderInsights(v, { state, sprint: sprintById(state.scope) || sprintById(currentSprintId()) }),
    report: renderReportTab,
    retro: (v) => {
      const s = sprintById(state.scope) || sprintById(currentSprintId());
      ST.renderRetro(v, s, state.retros, {
        facts: s ? retroFacts(s) : '',
        onClose: (sp) => ST.app.openClose(sp), onCopy: (t) => copy(t, 'Copy the retro'),
        onAdd: (sp, kind, text) => ST.app.addRetro(sp, kind, text), onToggle: (r) => ST.app.toggleRetro(r),
        onRemove: (r) => ST.app.removeRetro(r), onToBacklog: (r) => ST.app.retroToBacklog(r),
      });
    },
    activity: (v) => ST.renderActivity(v, state.activity),
  };

  function retroFacts(s) {
    const feats = sprintFeats(s);
    const committed = s.committedAt ? feats.filter((f) => f.baseEnd) : feats;
    const moved = feats.filter((f) => ST.slipDays(f) > 0).length;
    const carriedIn = feats.filter((f) => f.carried > 0).length;
    const done = feats.filter((f) => f.status === 'done');
    return s.name + ': ' + committed.filter((f) => f.status === 'done').length + ' of ' + committed.length + ' committed items done, '
      + ST.round1(done.reduce((n, f) => n + (ST.estimateOf(f) || 1), 0)) + ' days of work finished, ' + moved + ' moved'
      + (carriedIn ? ', ' + carriedIn + ' carried in from an earlier sprint' : '') + '.';
  }

  const NEW_SPRINT = '+new';
  function renderScope() {
    const t = ST.today();
    const sel = $('scopeSel');
    const opt = (value, label) => new Option(label, value);
    const items = [opt('all', 'Roadmap')];
    state.sprints.forEach((sp) => {
      const now = sp.start <= t && t <= sp.end && !sp.closedAt;
      items.push(opt(sp.id, sp.name + (now ? '  (now)' : sp.closedAt ? '  (closed)' : '')));
    });
    items.push(opt(NEW_SPRINT, '+ New sprint…'));
    sel.replaceChildren(...items);
    sel.value = state.scope || 'all';
  }
  $('scopeSel').addEventListener('change', () => {
    const v = $('scopeSel').value;
    if (v === NEW_SPRINT) { $('scopeSel').value = state.scope || 'all'; ST.app.openSprint(null); return; }
    state.scope = v;
    render();
  });

  function link(text, onClick, cls) {
    const b = el('button', 'link' + (cls ? ' ' + cls : ''), text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  /** One line under the sprint name: the goal on the left, how it's going on the right. Details sit in tooltips. */
  function renderHeader() {
    const goal = $('goal');
    const meta = $('meta');
    meta.replaceChildren();
    const s = sprintById(state.scope);
    let actual;
    let expected = null;
    if (s) {
      const hl = ST.health(s, sprintFeats(s));
      actual = hl.actual;
      expected = hl.expected;
      goal.textContent = s.goal || 'Add a sprint goal';
      goal.classList.toggle('empty', !s.goal);
      goal.disabled = false;
      const left = ST.workdays(ST.today(), s.end);
      const cap = hl.cap;
      const when = el('span', null, ST.today() > s.end ? 'Ended ' + ST.fmtShort(s.end) : left + (left === 1 ? ' day left' : ' days left'));
      when.title = ST.fmt(s.start) + ' to ' + ST.fmt(s.end) + (s.committedAt ? '. Dates committed ' + ST.fmtShort(s.committedAt) : '') + (s.closedAt ? '. Closed ' + ST.fmtShort(s.closedAt) : '');
      const pill = el('span', 'pill ' + hl.key, hl.label);
      pill.title = 'Capacity ' + cap.planned + ' of ' + cap.focus + ' days' + (cap.over > 0 ? ', over by ' + cap.over : '') + '. Your work ' + cap.mine + 'd, reviewing Claude\'s ' + cap.review + 'd, ' + cap.work + ' working days, ' + cap.load + '% meetings';
      meta.append(pill, el('span', null, hl.done + ' of ' + hl.total + ' done'), when);
      const flags = [];
      if (hl.blocked) flags.push(hl.blocked + ' blocked');
      if (hl.ciRed) flags.push(hl.ciRed + ' failing CI');
      if (cap.over > 0) flags.push('over capacity');
      if (flags.length) meta.append(el('span', 'late', flags.join(', ')));
      if (!s.committedAt && !s.closedAt) {
        const c = link('Commit dates', () => ST.app.commitSprint(s), 'commit-btn');
        c.title = 'Snapshot today\'s dates so later moves show as slips in your reports';
        meta.append(c);
      } else if (!s.closedAt && s.end <= ST.today()) meta.append(link('Close sprint', () => ST.app.openClose(s)));
    } else {
      const feats = state.features.filter((f) => f.sprint);
      actual = feats.length ? Math.round(feats.reduce((n, f) => n + ST.progressOf(f), 0) / feats.length) : 0;
      const last = state.sprints[state.sprints.length - 1];
      goal.textContent = state.sprints.length
        ? state.sprints.length + ' sprints, ' + ST.fmtShort(state.sprints[0].start) + ' to ' + ST.fmtShort(last.end)
        : 'No sprints yet';
      goal.classList.remove('empty');
      goal.disabled = true;
      const nextMs = state.milestones.filter((m) => m.date >= ST.today()).sort((a, b) => a.date.localeCompare(b.date))[0];
      meta.append(el('span', null, feats.filter((f) => f.status === 'done').length + ' of ' + feats.length + ' done'));
      if (nextMs) meta.append(el('span', null, nextMs.title + ' ' + ST.fmtShort(nextMs.date)));
    }
    const bar = $('bar');
    const fill = el('i');
    fill.style.width = actual + '%';
    bar.replaceChildren(fill);
    if (expected != null) { const mark = el('b'); mark.style.left = expected + '%'; mark.title = 'Where you\'d be at an even pace'; bar.append(mark); }
  }
  $('goal').addEventListener('click', () => { const sp = sprintById(state.scope); if (sp) ST.app.openSprint(sp); });

  // ---------------------------------------------------------------- filters
  function fillSelect(sel, items, value) {
    sel.replaceChildren(...items.map((x) => new Option(x.label, x.id)));
    sel.value = value;
  }
  function syncFilters() {
    const f = state.filter;
    if ($('q').value !== f.q && document.activeElement !== $('q')) $('q').value = f.q;
    fillSelect($('fType'), [{ id: '', label: 'Any type' }].concat(ST.TYPES), f.type);
    fillSelect($('fPrio'), [{ id: '', label: 'Any priority' }].concat(ST.PRIORITIES.map((p) => ({ id: p, label: p }))), f.prio);
    fillSelect($('fEpic'), [{ id: '', label: 'Any epic' }, { id: '-', label: 'No epic' }].concat(state.epics.map((e) => ({ id: e.id, label: e.title }))), f.epic);
    $('colorBy').value = state.colorBy;
    $('colorBy').hidden = state.tab !== 'timeline';
    $('clearFilters').hidden = !activeFilters();
  }
  $('q').addEventListener('input', () => { state.filter.q = $('q').value; render(); $('q').focus(); });
  $('fType').addEventListener('change', () => { state.filter.type = $('fType').value; render(); });
  $('fPrio').addEventListener('change', () => { state.filter.prio = $('fPrio').value; render(); });
  $('fEpic').addEventListener('change', () => { state.filter.epic = $('fEpic').value; render(); });
  $('colorBy').addEventListener('change', () => { state.colorBy = $('colorBy').value; render(); });
  $('clearFilters').addEventListener('click', () => { state.filter = { ...state.filter, type: '', prio: '', epic: '' }; state.filtersOpen = false; render(); });
  $('filterBtn').addEventListener('click', () => { state.filtersOpen = !state.filtersOpen; render(); if (state.filtersOpen) $('fType').focus(); });

  // ---------------------------------------------------------------- timeline and reports
  function range() {
    const s = sprintById(state.scope);
    if (s) return { start: s.start, end: s.end };
    const dates = [];
    state.sprints.forEach((x) => dates.push(x.start, x.end));
    state.features.forEach((f) => { if (f.start) dates.push(f.start, ST.endOf(f)); });
    state.milestones.forEach((m) => dates.push(m.date));
    state.epics.forEach((e) => { if (e.due) dates.push(e.due); });
    if (!dates.length) return null;
    dates.sort();
    return { start: ST.mondayOf(dates[0]), end: ST.addDays(dates[dates.length - 1], 2) };
  }

  function renderTimelineTab(view) {
    const bar = el('div', 'toolbar');
    const legend = el('div', 'legend');
    if (state.colorBy === 'epic') {
      state.epics.forEach((e) => { const x = el('span'); const sw = el('span', 'dot'); sw.style.background = e.color; x.append(sw, document.createTextNode(e.title)); legend.append(x); });
    } else {
      ST.STATUSES.forEach((s) => { const x = el('span'); x.append(el('span', 'dot ' + s.id), document.createTextNode(s.label)); legend.append(x); });
    }
    const addMs = el('button', 'btn ghost small', '+ Milestone');
    addMs.type = 'button';
    addMs.addEventListener('click', () => ST.app.openMilestone(null));
    bar.append(legend, addMs);
    view.append(bar);
    const r = range();
    if (!r) { view.append(ST.empty('Nothing planned yet', 'Add a sprint, or ask Claude to plan one from your repos.')); return; }
    const feats = visible();
    const scheduled = feats.filter((f) => f.start).sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
    const wide = state.scope === 'all';
    const epicSpans = wide ? state.epics.map((e) => ({ e, s: ST.epicStats(e, state.features) })).filter((x) => x.s.start).map((x) => ({ ...x.e, start: x.s.start, end: x.s.end || x.s.start, pct: x.s.pct, late: x.s.late })) : [];
    ST.renderTimeline(view, {
      ...r, wide, features: scheduled, all: state.features, milestones: state.milestones, sprints: state.sprints, epics: epicSpans, fresh: state.fresh,
      colorOf: epicColor, onOpen: (f) => ST.app.openFeature(f), onMove: (f, a, b) => ST.app.moveFeature(f, a, b),
      onMilestone: (m) => ST.app.openMilestone(m), onSprint: (s) => { state.scope = s.id; render(); }, onEpic: (e) => ST.app.openEpic(ST.byId(state.epics, e.id)),
    });
    view.append(el('p', 'drag-hint', 'Drag a bar to move it, or its right edge to change the due date. A dashed line is the date you committed to.'));
    const loose = feats.filter((f) => !f.start);
    if (loose.length) {
      const box = el('section', 'loose');
      box.append(el('p', 'label', 'Not scheduled yet  ' + loose.length));
      loose.forEach((f) => {
        const b = el('button', 'loose-item');
        b.type = 'button';
        b.append(el('span', 'dot ' + f.status), el('span', 't', f.title), el('span', 'owner ' + f.owner, ST.ownerLabel(f.owner)));
        b.addEventListener('click', () => ST.app.openFeature(f));
        box.append(b);
      });
      view.append(box);
    }
  }

  function reportDoc() {
    const sprint = sprintById(state.scope) || sprintById(currentSprintId());
    const ctx = { sprint, features: state.features.filter((f) => state.owner === 'all' || f.owner === state.owner), all: state.features, milestones: state.milestones, activity: state.activity, epics: state.epics, settings: state.settings, standup: state.auto.standup };
    const st = state.settings;
    return ST.reportDoc(state.reportMode, ctx, { owners: state.reportOwners && !st.hideOwner, refs: state.reportRefs && !st.hideTech, tech: !st.hideTech, experiments: st.showExperiments });
  }

  function renderReportTab(view) {
    ST.renderReport(view, state.reportMode, reportDoc(), {
      owners: state.reportOwners, refs: state.reportRefs,
      onMode: (m) => { state.reportMode = m; render(); },
      onOwners: (v) => { state.reportOwners = v; render(); },
      onRefs: (v) => { state.reportRefs = v; render(); },
      onCopy: (md) => copy(ST.docText(reportDoc(), md), 'Copy the report'),
    });
  }

  async function copy(text, title) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it into Slack, Teams or an email.');
    } catch (_) {
      // The sandbox may not allow the clipboard: show it selected instead.
      $('copyTitle').textContent = title || 'Copy';
      $('copyText').value = text;
      $('copyDlg').showModal();
      $('copyText').select();
    }
  }

  let toastTimer = 0;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------------------------------------------------------------- wiring
  ST.app = Object.assign(ST.app || {}, { state, write, load, render, toast, copy, sprintById, epicById, currentSprintId, setTab, sprintFeats, fillSelect });

  document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  document.querySelectorAll('.sub').forEach((b) => b.addEventListener('click', () => setTab(lastIn[b.dataset.group])));
  document.querySelectorAll('#ownerFilter button').forEach((b) => b.addEventListener('click', () => { state.owner = b.dataset.owner; render(); }));
  $('addFeature').addEventListener('click', () => ST.app.openFeature(null));
  $('askBtn').addEventListener('click', () => ST.app.openAsk());
  $('settingsBtn').addEventListener('click', () => ST.app.openSettings());
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    if (e.key === 'n') { e.preventDefault(); ST.app.openFeature(null); }
    else if (e.key === 'a') { e.preventDefault(); ST.app.openAsk(); }
    else if (e.key === 'u') { e.preventDefault(); ST.app.somethingCameUp(); }
    else if (e.key === '/') { e.preventDefault(); if (!FILTER_TABS.includes(state.tab)) setTab('features'); $('q').focus(); }
    else if (/^[1-3]$/.test(e.key)) setTab(lastIn[GROUP_KEYS[Number(e.key) - 1]]);
  });
  shellby.data.onChange(() => { if (!ownWrites) load(false); });
  load(true).catch((e) => toast('Couldn\'t load the plan: ' + (e && e.message ? e.message : e)));
})();
