// Insights: burndown, velocity, a forecast for the backlog, where the time goes and how often dates hold.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const NS = 'http://www.w3.org/2000/svg';
  const VELOCITY_SPRINTS = 3;
  const est = (f) => ST.estimateOf(f) || 1;
  const sum = (list) => ST.round1(list.reduce((n, f) => n + est(f), 0));

  function sv(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, String(v)));
    if (text != null) e.textContent = text;
    return e;
  }

  /** Done days of work per sprint, for sprints that have started. */
  ST.velocity = (state) => state.sprints.filter((s) => s.start <= ST.today()).map((s) => {
    const items = state.features.filter((f) => f.sprint === s.id);
    const committed = s.committedAt ? items.filter((f) => f.baseEnd) : items;
    return { sprint: s, ended: s.end < ST.today() || !!s.closedAt, committed: sum(committed), done: sum(items.filter((f) => f.status === 'done')) };
  });

  ST.avgVelocity = (state) => {
    const ended = ST.velocity(state).filter((v) => v.ended).slice(-VELOCITY_SPRINTS);
    return ended.length ? ST.round1(ended.reduce((n, v) => n + v.done, 0) / ended.length) : 0;
  };

  function section(title, note) {
    const s = el('section', 'insight');
    s.append(el('p', 'label', title));
    if (note) s.append(el('p', 'hint', note));
    return s;
  }

  function burndown(sprint, feats) {
    const W = 640;
    const H = 220;
    const P = { l: 36, r: 12, t: 12, b: 26 };
    const days = ST.daysBetween(sprint.start, sprint.end) + 1;
    const total = sum(feats);
    const work = ST.workdays(sprint.start, sprint.end) || 1;
    const x = (i) => P.l + (i / Math.max(1, days - 1)) * (W - P.l - P.r);
    const y = (v) => P.t + (1 - v / Math.max(1, total)) * (H - P.t - P.b);
    const g = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img' });
    const ideal = [];
    const actual = [];
    const t = ST.today();
    for (let i = 0; i < days; i += 1) {
      const d = ST.addDays(sprint.start, i);
      ideal.push(x(i) + ',' + y(total * (1 - ST.workdays(sprint.start, d) / work)));
      if (d <= t) actual.push(x(i) + ',' + y(total - sum(feats.filter((f) => ST.doneAt(f) && ST.doneAt(f) <= d))));
    }
    [0, 0.5, 1].forEach((k) => {
      g.append(sv('line', { x1: P.l, x2: W - P.r, y1: y(total * k), y2: y(total * k), class: 'grid-l' }));
      g.append(sv('text', { x: P.l - 6, y: y(total * k) + 4, class: 'ax', 'text-anchor': 'end' }, String(ST.round1(total * k))));
    });
    g.append(sv('polyline', { points: ideal.join(' '), class: 'ideal' }));
    if (actual.length) g.append(sv('polyline', { points: actual.join(' '), class: 'actual' }));
    const ti = ST.daysBetween(sprint.start, t);
    if (ti >= 0 && ti < days) g.append(sv('line', { x1: x(ti), x2: x(ti), y1: P.t, y2: H - P.b, class: 'today-l' }));
    g.append(sv('text', { x: P.l, y: H - 6, class: 'ax' }, ST.fmtShort(sprint.start)));
    g.append(sv('text', { x: W - P.r, y: H - 6, class: 'ax', 'text-anchor': 'end' }, ST.fmtShort(sprint.end)));
    const left = actual.length ? total - sum(feats.filter((f) => ST.doneAt(f) && ST.doneAt(f) <= t)) : total;
    g.setAttribute('aria-label', 'Burndown: ' + ST.round1(left) + ' of ' + total + ' days of work left');
    return { svg: g, left: ST.round1(left), total };
  }

  function velocityChart(rows) {
    const W = 640;
    const H = 200;
    const P = { l: 36, r: 12, t: 12, b: 30 };
    const max = Math.max(1, ...rows.map((r) => Math.max(r.committed, r.done)));
    const g = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart', role: 'img', 'aria-label': 'Velocity by sprint' });
    const slot = (W - P.l - P.r) / Math.max(1, rows.length);
    const bw = Math.min(28, slot / 3);
    const y = (v) => P.t + (1 - v / max) * (H - P.t - P.b);
    [0, 0.5, 1].forEach((k) => {
      g.append(sv('line', { x1: P.l, x2: W - P.r, y1: y(max * k), y2: y(max * k), class: 'grid-l' }));
      g.append(sv('text', { x: P.l - 6, y: y(max * k) + 4, class: 'ax', 'text-anchor': 'end' }, String(ST.round1(max * k))));
    });
    rows.forEach((r, i) => {
      const cx = P.l + slot * i + slot / 2;
      g.append(sv('rect', { x: cx - bw - 1, y: y(r.committed), width: bw, height: Math.max(0, H - P.b - y(r.committed)), class: 'bar-c', rx: 2 }));
      g.append(sv('rect', { x: cx + 1, y: y(r.done), width: bw, height: Math.max(0, H - P.b - y(r.done)), class: 'bar-d', rx: 2 }));
      g.append(sv('text', { x: cx + 1 + bw / 2, y: y(r.done) - 4, class: 'ax', 'text-anchor': 'middle' }, String(r.done)));
      g.append(sv('text', { x: cx, y: H - 10, class: 'ax', 'text-anchor': 'middle' }, r.sprint.name));
    });
    return g;
  }

  function mixBar(groups, colorOf, labelOf) {
    const total = groups.reduce((n, g) => n + g.v, 0) || 1;
    const wrap = el('div', 'mix');
    const bar = el('div', 'mix-bar');
    const legend = el('div', 'mix-legend');
    groups.filter((g) => g.v > 0).sort((a, b) => b.v - a.v).forEach((g) => {
      const seg = el('i');
      seg.style.width = (g.v / total) * 100 + '%';
      seg.style.background = colorOf(g.k);
      seg.title = labelOf(g.k) + ': ' + ST.round1(g.v) + 'd';
      bar.append(seg);
      const l = el('span');
      const sw = el('b');
      sw.style.background = colorOf(g.k);
      l.append(sw, document.createTextNode(labelOf(g.k) + ' ' + Math.round((g.v / total) * 100) + '% (' + ST.round1(g.v) + 'd)'));
      legend.append(l);
    });
    wrap.append(bar, legend);
    return wrap;
  }

  function tile(v, s, warn) {
    const d = el('div', 'stat' + (warn ? ' warn-s' : ''));
    d.append(el('span', 'v', v), el('span', 's', s));
    return d;
  }

  const TYPE_COLORS = { feature: '#7fd6c2', bug: '#ff7a5c', debt: '#c3b6f2', spike: '#7fb8ff', eval: '#ffc15e', experiment: '#e0a84a', infra: '#b3a892', ops: '#7d7566', unplanned: '#ff5a4a' };

  ST.renderInsights = function (host, c) {
    const state = c.state;
    const sprint = c.sprint;
    const vel = ST.velocity(state).slice(-6);
    const avg = ST.avgVelocity(state);
    const openLater = state.features.filter((f) => f.status !== 'done' && (!f.sprint || (ST.byId(state.sprints, f.sprint) || {}).end >= ST.today()));
    const acc = ST.estimateAccuracy(state.features);
    // Your estimates, corrected by how long finished work really took.
    const remaining = ST.round1(sum(openLater) * (acc.ratio || 1));
    const sprintsNeeded = avg ? remaining / avg : 0;
    const base = sprint && sprint.end >= ST.today() ? sprint.end : ST.today();
    const finish = avg ? ST.addDays(base, Math.max(0, Math.ceil(sprintsNeeded - 1)) * state.settings.sprintDays) : '';
    const committed = state.features.filter((f) => f.baseEnd && (ST.byId(state.sprints, f.sprint) || { start: '0' }).start <= ST.today());
    const onTime = committed.filter((f) => f.status === 'done' && ST.doneAt(f) <= f.baseEnd).length;
    const slipped = committed.filter((f) => ST.slipDays(f) > 0 || (f.status === 'done' && ST.doneAt(f) > f.baseEnd));
    const avgSlip = slipped.length ? ST.round1(slipped.reduce((n, f) => n + Math.max(ST.slipDays(f), ST.workdays(ST.addDays(f.baseEnd, 1), ST.doneAt(f) || f.baseEnd)), 0) / slipped.length) : 0;
    const carried = state.features.filter((f) => f.carried > 0).length;

    const stats = el('div', 'stats');
    stats.append(
      tile(avg ? avg + 'd' : '–', 'average done per sprint (last ' + VELOCITY_SPRINTS + ')'),
      tile(finish ? ST.fmtShort(finish) : '–', remaining + 'd of open work' + (acc.ratio && acc.ratio !== 1 ? ' (estimates × ' + acc.ratio + ')' : '') + ': about ' + (avg ? ST.round1(sprintsNeeded) + ' sprints' : '? sprints')),
      tile(committed.length ? Math.round((slipped.length / committed.length) * 100) + '%' : '–', 'of committed items moved' + (avgSlip ? ', by ' + avgSlip + ' working days on average' : ''), slipped.length / Math.max(1, committed.length) > 0.3),
      tile(String(carried), 'items carried over to a later sprint', carried > 2),
    );
    host.append(stats);

    if (sprint) {
      const feats = state.features.filter((f) => f.sprint === sprint.id);
      const s = section(sprint.name + ' burndown', 'Days of work left (solid) against an even pace across working days (dashed).');
      if (feats.length) {
        const b = burndown(sprint, feats);
        s.append(b.svg, el('p', 'hint', b.left + ' of ' + b.total + ' days left. ' + onTime + ' committed items have landed on time.'));
      } else s.append(el('p', 'hint', 'No work in this sprint yet.'));
      host.append(s);
    }

    const v = section('Velocity', 'Committed (outline) against done (filled), in days of work. Your forecast uses the average of the last ' + VELOCITY_SPRINTS + ' finished sprints.');
    if (vel.length) v.append(velocityChart(vel)); else v.append(el('p', 'hint', 'Appears once a sprint has started.'));
    host.append(v);

    const a = section('How your estimates hold up', 'Working days from start to done, against the estimate, for finished work. The forecast above is corrected by it.');
    if (acc.ratio) {
      a.append(el('p', 'acc-big', 'Work takes ' + acc.ratio + '× your estimate' + (acc.ratio > 1.2 ? ': pad new estimates, or split items smaller.' : acc.ratio < 0.8 ? ': you can commit to more.' : ', which is about right.')));
      const ul = el('ul', 'acc');
      acc.byType.forEach((r) => {
        const li = el('li', r.ratio > 1.3 ? 'over' : r.ratio < 0.8 ? 'under' : '');
        li.append(el('span', null, ST.labelOf(ST.TYPES, r.type)), el('b', null, r.ratio + '×'), el('span', 'muted', r.n + ' items'));
        ul.append(li);
      });
      if (acc.byType.length) a.append(ul);
    } else a.append(el('p', 'hint', 'Shows once ' + 3 + ' items with an estimate, a start date and a done date are finished (' + acc.n + ' so far).'));
    host.append(a);

    const scope = sprint ? state.features.filter((f) => f.sprint === sprint.id) : state.features;
    const unplanned = scope.filter((f) => f.type === 'unplanned');
    const byType = {};
    scope.forEach((f) => { byType[f.type] = (byType[f.type] || 0) + est(f); });
    const m = section('Where the time goes' + (sprint ? ' in ' + sprint.name : ''), 'By estimate. A sprint that is mostly bugs and ops is worth raising with your manager.');
    m.append(mixBar(Object.entries(byType).map(([k, val]) => ({ k, v: val })), (k) => TYPE_COLORS[k] || '#7d7566', (k) => ST.labelOf(ST.TYPES, k)));
    if (unplanned.length) { const d = ST.round1(unplanned.reduce((n, f) => n + est(f), 0)); m.append(el('p', 'hint warn-t', d + ' days went to ' + unplanned.length + ' unplanned ' + (unplanned.length === 1 ? 'thing' : 'things') + ' that came up. Press U when the next one does.')); }
    const who = { you: 0, claude: 0 };
    scope.forEach((f) => { who[f.owner] += est(f); });
    m.append(el('p', 'label sub-l', 'Who builds it'));
    m.append(mixBar([{ k: 'you', v: who.you }, { k: 'claude', v: who.claude }], (k) => (k === 'claude' ? '#ff7a5c' : '#ffc15e'), ST.ownerLabel));
    host.append(m);

    const epicRows = state.epics.filter((e) => e.status !== 'done').map((e) => ({ e, s: ST.epicStats(e, state.features) })).filter((x) => x.s.items.length);
    if (epicRows.length) {
      const sec = section('Epics', 'Progress by estimate. Red means the planned finish is after the due date.');
      const ul = el('ul', 'ebars');
      epicRows.forEach(({ e, s }) => {
        const li = el('li');
        const bar = el('span', 'ebar');
        bar.style.setProperty('--ep', e.color);
        const fill = el('i');
        fill.style.width = s.pct + '%';
        bar.append(fill);
        li.append(el('span', 't', e.title), bar, el('span', s.late ? 'late' : 'n', s.pct + '%' + (s.projected ? ' · ' + ST.fmtShort(s.projected) : '') + (e.due ? ' / due ' + ST.fmtShort(e.due) : '')));
        ul.append(li);
      });
      sec.append(ul);
      host.append(sec);
    }
  };
})();
