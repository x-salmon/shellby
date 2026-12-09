// Sprint Plan's model: work types, dates, capacity, health and slip. Pure helpers.
(function () {
  'use strict';
  const ST = (window.ST = {});
  const opt = (id, label) => ({ id, label });
  // Share of Claude's estimated work that is your time reviewing it.
  ST.REVIEW_SHARE = 0.25;

  ST.STATUSES = [opt('doing', 'In progress'), opt('review', 'In review'), opt('blocked', 'Blocked'), opt('planned', 'Planned'), opt('done', 'Done')];
  ST.TYPES = [opt('feature', 'Feature'), opt('bug', 'Bug'), opt('debt', 'Tech debt'), opt('spike', 'Spike'), opt('eval', 'Eval'), opt('experiment', 'Experiment'), opt('infra', 'Infra'), opt('ops', 'On-call / ops'), opt('unplanned', 'Unplanned')];
  ST.DECISIONS = [opt('', 'Not yet'), opt('ship', 'Ship it'), opt('iterate', 'Iterate'), opt('kill', 'Kill it')];
  ST.UNITS = [opt('days', 'days'), opt('hours', 'hours'), opt('points', 'points')];
  ST.HOURS_PER_DAY = 8;
  /** An estimate as stored (days) -> in the unit you plan in, and back. */
  ST.toUnit = (days, s) => { const u = (s || {}).unit; return u === 'hours' ? days * ST.HOURS_PER_DAY : u === 'points' ? days / ((s || {}).pointDays || 1) : days; };
  ST.fromUnit = (n, s) => { const u = (s || {}).unit; return u === 'hours' ? n / ST.HOURS_PER_DAY : u === 'points' ? n * ((s || {}).pointDays || 1) : n; };
  ST.PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
  ST.CONFIDENCE = [opt('high', 'High'), opt('med', 'Medium'), opt('low', 'Low')];
  ST.MILESTONE_KINDS = [opt('release', 'Release'), opt('demo', 'Demo'), opt('freeze', 'Code freeze'), opt('deadline', 'Deadline')];
  ST.EPIC_STATUS = [opt('active', 'Active'), opt('paused', 'Paused'), opt('done', 'Done')];
  ST.EPIC_COLORS = [
    opt('#7fd6c2', 'Sea glass'), opt('#ff7a5c', 'Coral'), opt('#ffc15e', 'Amber'), opt('#c3b6f2', 'Lilac'),
    opt('#7fb8ff', 'Sky'), opt('#f28fb5', 'Pink'), opt('#a8d672', 'Kelp'), opt('#b3a892', 'Sand'),
  ];
  ST.BOARD_ORDER = ['planned', 'doing', 'review', 'blocked', 'done'];
  ST.labelOf = (list, id) => (list.find((x) => x.id === id) || { label: id || '' }).label;
  ST.round1 = (n) => Math.round(n * 10) / 10;
  /** A tiny line chart of numbers (NaN skipped) as an SVG, or null with fewer than two. */
  ST.spark = (nums, w = 120, h = 28) => {
    const v = nums.filter((n) => Number.isFinite(n));
    if (v.length < 2) return null;
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const y = (n) => (hi === lo ? h / 2 : h - 3 - ((n - lo) / (hi - lo)) * (h - 6));
    const pts = v.map((n, i) => ((i / (v.length - 1)) * (w - 6) + 3).toFixed(1) + ',' + y(n).toFixed(1)).join(' ');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('class', 'sparkline');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'From ' + v[0] + ' to ' + v[v.length - 1]);
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('points', pts);
    svg.append(line);
    return svg;
  };

  // ---- dates (YYYY-MM-DD, local)
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  ST.parse = (s) => {
    if (typeof s !== 'string' || !DATE_RE.test(s)) return null;
    const d = new Date(s + 'T00:00:00');
    return isNaN(d.getTime()) ? null : d;
  };
  ST.iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  ST.today = () => ST.iso(new Date());
  ST.addDays = (s, n) => { const d = ST.parse(s); d.setDate(d.getDate() + n); return ST.iso(d); };
  ST.daysBetween = (a, b) => Math.round((ST.parse(b) - ST.parse(a)) / 86400000);
  // Days off: outside your working week (Settings › Time) or a holiday. Set from the settings by app.js.
  ST.workWeek = new Set([1, 2, 3, 4, 5]);
  ST.holidays = new Set();
  ST.isWeekend = (s) => !ST.workWeek.has(ST.parse(s).getDay()) || ST.holidays.has(s);
  ST.setWorkWeek = (days, holidays) => { ST.workWeek = new Set(days && days.length ? days : [1, 2, 3, 4, 5]); ST.holidays = new Set(holidays || []); };
  ST.workdays = (a, b) => {
    if (!ST.parse(a) || !ST.parse(b) || b < a) return 0;
    let n = 0;
    for (let d = a; d <= b; d = ST.addDays(d, 1)) if (!ST.isWeekend(d)) n += 1;
    return n;
  };
  ST.nextWorkday = (s) => { let d = s; while (ST.isWeekend(d)) d = ST.addDays(d, 1); return d; };
  /** The day n working days after s (n = 0 is s itself, moved off a weekend). */
  ST.addWorkdays = (s, n) => { let d = ST.nextWorkday(s); for (let i = 0; i < n; i += 1) d = ST.nextWorkday(ST.addDays(d, 1)); return d; };
  ST.prevWorkday =(s) => { let d = ST.addDays(s, -1); while (ST.isWeekend(d)) d = ST.addDays(d, -1); return d; };
  ST.mondayOf = (s) => { const d = ST.parse(s); return ST.addDays(s, -((d.getDay() + 6) % 7)); };
  ST.fmt = (s) => { const d = ST.parse(s); return d ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : 'no date'; };
  ST.fmtShort = (s) => { const d = ST.parse(s); return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '?'; };

  ST.byId = (list, id) => (id ? list.find((x) => x.id === id) : undefined);
  ST.uid = (p) => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  ST.el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // ---- work items
  ST.endOf = (f) => (ST.parse(f.end) && f.end >= f.start ? f.end : f.start);
  ST.progressOf = (f) => (f.status === 'done' ? 100 : Math.max(0, Math.min(100, Math.round(Number(f.progress) || 0))));
  ST.isOverdue = (f) => f.status !== 'done' && !!ST.parse(ST.endOf(f)) && ST.endOf(f) < ST.today();
  ST.ownerLabel = (o) => (o === 'claude' ? 'Claude' : 'Me');
  /** Who made a change in the activity log: you, Claude, or Shellby tracking your branches. */
  ST.byLabel = (by) => (by === 'claude' ? 'Claude' : by === 'auto' ? 'Auto' : 'Me');
  ST.byClass = (by) => (by === 'claude' ? 'claude' : by === 'auto' ? 'auto' : 'you');
  ST.estimateOf = (f) => (Number(f.estimate) > 0 ? Number(f.estimate) : (f.start ? ST.workdays(f.start, ST.endOf(f)) : 0));
  ST.slipDays = (f) => (ST.parse(f.baseEnd) && ST.parse(f.end) && f.end > f.baseEnd ? ST.workdays(ST.addDays(f.baseEnd, 1), f.end) : 0);
  /** Added to its sprint after the sprint's dates were committed: scope that grew. */
  ST.addedLate = (f) => {
    const sp = f.sprint && ST.state ? (ST.state.sprints || []).find((s) => s.id === f.sprint) : null;
    return !!(sp && sp.committedAt && f.addedAt && f.addedAt > sp.committedAt);
  };
  /** Small flags for a card or row: a failing build, scope added after the commit, tracked from its branch. */
  ST.flags = (f) => {
    const out = [];
    if (f.ci === 'failing' && f.status !== 'done') out.push({ cls: 'flag ci', text: 'CI', title: 'Checks failing on its PR' + (f.ciSince ? ' since ' + ST.fmtShort(f.ciSince) : '') });
    if (ST.addedLate(f)) out.push({ cls: 'flag late-add', text: '+', title: 'Added after the sprint was committed' });
    if (f.type === 'unplanned') out.push({ cls: 'flag unpl', text: '!', title: 'Unplanned: something came up' });
    return out;
  };
  const MIN_SAMPLES = 3;
  /**
   * How long finished work really took against its estimate: { ratio, n, byType: [{ type, ratio, n }] }.
   * Actual = working days from start to done. Only items with an estimate, a start and a done date count.
   */
  ST.estimateAccuracy = (features) => {
    const rows = features.filter((f) => f.status === 'done' && Number(f.estimate) > 0 && ST.parse(f.start) && ST.parse(ST.doneAt(f)) && ST.doneAt(f) >= f.start)
      .map((f) => ({ type: f.type, est: Number(f.estimate), act: Math.max(1, ST.workdays(f.start, ST.doneAt(f))) }));
    const ratioOf = (list) => ST.round1(list.reduce((n, r) => n + r.act, 0) / list.reduce((n, r) => n + r.est, 0));
    const types = [...new Set(rows.map((r) => r.type))].map((type) => { const l = rows.filter((r) => r.type === type); return { type, ratio: ratioOf(l), n: l.length }; })
      .filter((x) => x.n >= 2).sort((a, b) => b.ratio - a.ratio);
    return { ratio: rows.length >= MIN_SAMPLES ? ratioOf(rows) : 0, n: rows.length, byType: types };
  };
  ST.doneAt = (f) => (f.status === 'done' ? (ST.parse(f.done_at) ? f.done_at : ST.endOf(f) || '') : '');
  ST.depsOf = (f, all) => (Array.isArray(f.deps) ? f.deps : []).map((id) => all.find((x) => x.id === id)).filter(Boolean);
  ST.depConflicts = (f, all) => (f.start ? ST.depsOf(f, all).filter((d) => d.status !== 'done' && ST.endOf(d) && ST.endOf(d) >= f.start) : []);
  ST.criteria = (f) => (Array.isArray(f.criteria) ? f.criteria.filter((c) => c && c.text) : []);
  /** A metric's "now" against its target, when both are plain numbers with ≥ ≤ < >. */
  ST.metricMet = (f) => {
    const m = /([<>]=?|≥|≤)\s*(-?[\d.]+)/.exec(String(f.metric || ''));
    const now = parseFloat(String(f.metricNow || '').replace(/[^\d.-]/g, ''));
    if (!m || isNaN(now)) return null;
    const target = parseFloat(m[2]);
    return { '>': now > target, '>=': now >= target, '≥': now >= target, '<': now < target, '<=': now <= target, '≤': now <= target }[m[1]];
  };

  /** Your focus days in a sprint against what's planned for you (and your review of Claude's work). */
  ST.capacity = (sprint, feats) => {
    const work = ST.workdays(sprint.start, sprint.end);
    const off = Math.max(0, Number(sprint.daysOff) || 0);
    const load = Math.min(90, Math.max(0, Number(sprint.meetingLoad) || 0));
    const focus = ST.round1(Math.max(0, work - off) * (1 - load / 100));
    const sum = (list) => list.reduce((n, f) => n + ST.estimateOf(f), 0);
    const open = feats.filter((f) => f.status !== 'done');
    const mine = ST.round1(sum(feats.filter((f) => f.owner !== 'claude')));
    const claude = ST.round1(sum(feats.filter((f) => f.owner === 'claude')));
    const settings = ST.state && ST.state.settings;
    const share = settings && Number.isFinite(settings.reviewShare) ? settings.reviewShare / 100 : ST.REVIEW_SHARE;
    const review = ST.round1(claude * share);
    // Review requests from teammates (wiring/sprint.js): real work this sprint, while it's the current one.
    const t = ST.today();
    const asked = sprint.start <= t && t <= sprint.end && ST.state && ST.state.auto ? (ST.state.auto.reviews || []).length : 0;
    const reviewsLoad = ST.round1(asked * (settings && Number.isFinite(settings.reviewDays) ? settings.reviewDays : 0.25));
    const planned = ST.round1(mine + review + reviewsLoad);
    return { work, off, load, focus, mine, claude, review, reviewsLoad, asked, planned, over: ST.round1(planned - focus), openCount: open.length };
  };

  /** How a sprint is going: progress against time gone, blockers, slips and capacity. */
  ST.health = (sprint, feats) => {
    const t = ST.today();
    const actual = feats.length ? Math.round(feats.reduce((s, f) => s + ST.progressOf(f), 0) / feats.length) : 0;
    const total = ST.daysBetween(sprint.start, sprint.end) + 1;
    const gone = Math.max(0, Math.min(total, ST.daysBetween(sprint.start, t) + 1));
    const expected = Math.round((gone / total) * 100);
    const blocked = feats.filter((f) => f.status === 'blocked').length;
    const overdue = feats.filter(ST.isOverdue).length;
    const slipped = feats.filter((f) => ST.slipDays(f) > 0).length;
    const done = feats.filter((f) => f.status === 'done').length;
    const cap = ST.capacity(sprint, feats);
    const ciRed = feats.filter((f) => f.ci === 'failing' && f.ciSince && f.ciSince < t).length;
    let key = 'ontrack';
    let label = 'On track';
    if (feats.length && done === feats.length) { key = 'done'; label = 'Complete'; }
    else if (blocked || overdue || ciRed || cap.over > 1) { key = 'risk'; label = 'At risk'; }
    else if (t < sprint.start) { key = 'upcoming'; label = 'Not started'; }
    else if (actual < expected - 10 || slipped) { key = 'behind'; label = 'Slipping'; }
    return { key, label, actual, expected, blocked, overdue, slipped, done, total: feats.length, cap, ciRed };
  };

  // Read by agents through read_page: how to write to this page.
  ST.GUIDE = [
    'Sprint Plan: the user\'s engineering plan, shown to their manager. Keep it truthful: real dates, real status.',
    'sprints: { id, name, goal, start, end, daysOff, meetingLoad (percent), committedAt (date the dates were committed, or empty) }.',
    'features (work items): { id, sprint, title, summary (one line a manager understands), type: feature|bug|debt|spike|eval|experiment|infra|ops|unplanned, priority: P0-P3,',
    '  status: planned|doing|review|blocked|done, owner: you|claude, start, end (YYYY-MM-DD, weekdays), estimate (days of work), confidence: high|med|low,',
    '  progress 0-100, deps (ids it starts after), blocker, needsHelp (true = ask the manager), branch, pr, ticket, metric (target, e.g. "p95 < 400ms"), metricNow,',
    '  criteria: [{ text, done }], done_at (date it was done), baseStart/baseEnd (committed dates: never change these), slipReason (why end moved past baseEnd), notes }.',
    '  Also on items: epic (an epic id or empty), carried (times carried over to a later sprint). An item with sprint \'\' is in the backlog.',
    '  AI and experiment work: evals: [{ at, value, note }] (append a result each time you run the eval; metricNow is the newest), hypothesis, result, decision: ""|ship|iterate|kill, model, cost (per 1k requests), latency (p95).',
    '  type unplanned is for things that came up. addedAt is the date it joined the plan. autoOff true means Shellby leaves it alone. ci (failing|pending|passing) is Shellby\'s.',
    'Estimates are always stored in days of work, whatever settings.unit shows. settings.workDays (0 = Sunday) and settings.holidays say which days count.',
    'sprints may also have closedAt (date closed). epics: { id, title, summary, color (hex), due, status: active|paused|done }.',
    'milestones: { id, title, date, kind: release|demo|freeze|deadline }.',
    'retros: { id, sprint, kind: well|improve|action, text, done }.',
    'settings: { team, name, sprintDays, meetingLoad, reviewShare (percent), remind }.',
    'activity: append { id, at (ISO time), by: "claude", text, item (item id, optional) } for each change you make.',
    'Append new items; edit existing ones by id. When you move an end date past baseEnd, set slipReason.',
    'Set "branch" on items being built: Shellby then moves them by itself (commits: doing, a PR: review, merged: done) and records it as by "auto".',
    'Shellby writes repos (the user’s projects: { name, remote, root, branch }), autoSuggest, autoSeenAt and standup ({ at, yesterday: [], today: [], blockers: [] }); read repos to know where the work is.',
  ].join('\n');
})();
