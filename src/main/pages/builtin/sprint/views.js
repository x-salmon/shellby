// The Work tab (cards by status) and Activity.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;

  ST.empty = function (title, text, onAdd) {
    const e = el('div', 'empty-state');
    e.append(el('b', null, title), el('span', null, text));
    if (onAdd) { const b = el('button', 'btn small', '+ Work item'); b.type = 'button'; b.addEventListener('click', onAdd); e.append(b); }
    return e;
  };

  ST.metricEl = function (f) {
    if (!f.metric) return null;
    const met = ST.metricMet(f);
    return el('span', 'metric' + (met === false ? ' miss' : ''), f.metric + (f.metricNow ? ' · now ' + f.metricNow : ''));
  };



  ST.renderFeatures = function (host, feats, o) {
    if (!feats.length) { host.append(ST.empty('No work here yet', 'Add an item, or ask Claude to plan the sprint from your repos.', o.onAdd)); return; }
    const groups = el('div', 'groups');
    ST.STATUSES.forEach((st) => {
      const list = feats.filter((f) => f.status === st.id)
        .sort((a, b) => a.priority.localeCompare(b.priority) || String(a.start).localeCompare(String(b.start)));
      if (!list.length) return;
      const g = el('section', 'group');
      const h = el('div', 'group-h');
      const est = ST.round1(list.reduce((n, f) => n + ST.estimateOf(f), 0));
      h.append(el('span', 'dot ' + st.id), el('p', 'group-t', st.label), el('span', 'group-n', list.length + (list.length === 1 ? ' item, ' : ' items, ') + est + 'd'));
      const cards = el('div', 'rows');
      list.forEach((f) => cards.append(card(f, o)));
      g.append(h, cards);
      groups.append(g);
    });
    host.append(groups);
  };

  /** When it's due, in the fewest words: "Fri", "Dec 18", "2d late". */
  function dueText(f) {
    if (!ST.parse(f.start)) return { text: 'Unscheduled', cls: 'muted' };
    const end = ST.endOf(f);
    if (ST.isOverdue(f)) {
      const late = Math.max(1, ST.workdays(ST.addDays(end, 1), ST.today()));
      return { text: late + 'd late', cls: 'late' };
    }
    if (f.status === 'done') return { text: f.done_at ? 'Done ' + ST.fmtShort(f.done_at) : 'Done', cls: 'muted' };
    return { text: end === ST.today() ? 'Today' : ST.fmtShort(end), cls: '' };
  }

  // One line each: title on the left; on the right only what differs from the usual
  // (a type that isn't a feature, P0 or P1, Claude's work, carried over) then due and size.
  // Coral and red are kept for trouble: blocked, late, a missed metric.
  function card(f, o) {
    const late = ST.isOverdue(f);
    const trouble = f.status === 'blocked' || late || (f.ci === 'failing' && f.status !== 'done');
    const c = el('button', 'row-card ' + f.status + (trouble ? ' trouble' : '') + (o.fresh.has(f.id) ? ' fresh' : ''));
    c.type = 'button';
    const ep = o.epicById ? o.epicById(f.epic) : null;
    if (ep) c.style.setProperty('--ep', ep.color);
    const main = el('span', 'rc-main');
    const title = el('span', 'rc-t', f.title);
    main.append(title);
    const why = f.status === 'blocked' && f.blocker ? f.blocker + (f.needsHelp ? ' (asking for help)' : '')
      : ST.slipDays(f) && f.slipReason ? 'Moved: ' + f.slipReason : '';
    if (why) main.append(el('span', 'rc-why' + (f.status === 'blocked' ? ' blk' : ''), why));
    const side = el('span', 'rc-side');
    ST.flags(f).forEach((x) => { const fl = el('span', x.cls, x.text); fl.title = x.title; side.append(fl); });
    if (f.carried) { const cb = el('span', 'rc-carried', '↻' + f.carried); cb.title = 'Carried over ' + f.carried + ' time(s)'; side.append(cb); }
    if (f.type !== 'feature') side.append(el('span', 'kind ' + f.type, ST.labelOf(ST.TYPES, f.type)));
    if (f.priority === 'P0' || f.priority === 'P1') side.append(el('span', 'prio ' + f.priority, f.priority));
    if (f.owner === 'claude') side.append(el('span', 'owner claude', 'Claude'));
    if (f.status === 'doing' || f.status === 'review') side.append(el('span', 'rc-pct', ST.progressOf(f) + '%'));
    const due = dueText(f);
    side.append(el('span', 'rc-due ' + due.cls, due.text), el('span', 'rc-est', ST.estimateOf(f) + 'd'));
    c.append(main, side);
    // Everything else is a hover away, and a click opens the item.
    const tip = [f.title];
    if (f.summary) tip.push(f.summary);
    if (ep) tip.push('Epic: ' + ep.title);
    if (o.showSprint && f.sprintName) tip.push('Sprint: ' + f.sprintName);
    const crit = ST.criteria(f);
    if (crit.length) tip.push('Done when: ' + crit.filter((x) => x.done).length + ' of ' + crit.length);
    if (f.confidence !== 'high' && f.status !== 'done') tip.push(ST.labelOf(ST.CONFIDENCE, f.confidence) + ' confidence');
    const refs = [f.ticket, f.pr && (/^\d+$/.test(f.pr) ? '#' + f.pr : f.pr), f.branch].filter(Boolean);
    if (refs.length) tip.push(refs.join('  '));
    if (f.metric) tip.push(f.metric + (f.metricNow ? ', now ' + f.metricNow : ''));
    const conflicts = ST.depConflicts(f, o.all);
    if (conflicts.length) tip.push('Starts before ' + conflicts.map((d) => d.title).join(', ') + ' is done');
    c.title = tip.join('\n');
    c.addEventListener('click', () => o.onOpen(f));
    return c;
  }

  ST.renderActivity = function (host, activity) {
    if (!activity.length) { host.append(ST.empty('No changes yet', 'Edits from you and Claude show up here.')); return; }
    const list = el('div', 'acts');
    let day = '';
    activity.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 150).forEach((a) => {
      const d = new Date(a.at);
      if (isNaN(d.getTime())) return;
      const k = ST.iso(d);
      if (k !== day) { day = k; list.append(el('p', 'label act-day', k === ST.today() ? 'Today' : ST.fmt(k))); }
      const row = el('div', 'act');
      const time = el('time', null, d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
      time.dateTime = a.at;
      row.append(el('span', 'owner ' + ST.byClass(a.by), ST.byLabel(a.by)), el('span', 't', String(a.text || '')));
      // Shellby moved it by itself: one click puts it back, and it won't move again without new evidence.
      if (a.by === 'auto' && a.undo && !a.undone && ST.app.undoAuto) {
        const u = el('button', 'link', 'Undo');
        u.type = 'button';
        u.addEventListener('click', () => ST.app.undoAuto(a));
        row.append(u);
      }
      row.append(time);
      list.append(row);
    });
    host.append(list);
  };
})();
