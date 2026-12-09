// Reports a manager actually asks for: a weekly status, a sprint review and a standup.
// Each is built once as a doc, then shown here or copied as plain text or Markdown.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const WEEK = 7;

  ST.REPORT_MODES = [
    { id: 'weekly', label: 'Weekly status' },
    { id: 'review', label: 'Sprint review' },
    { id: 'standup', label: 'Standup' },
    { id: 'epics', label: 'Epic update' },
  ];

  function epicsDoc(ctx, o) {
    const rows = (ctx.epics || []).filter((e) => e.status !== 'done' || ST.epicStats(e, ctx.all).open.length);
    const team = ctx.settings && ctx.settings.team ? ctx.settings.team + ': ' : '';
    return {
      title: team + 'Epic update, ' + ST.fmtShort(ST.today()),
      lines: ['Progress is by estimated days of work. "Planned to finish" is the latest due date of the open work.'],
      stats: [],
      sections: rows.map((e) => {
        const s = ST.epicStats(e, ctx.all);
        const head = { title: 'Overall', meta: [s.health.label, s.pct + '% done', (s.items.length - s.open.length) + ' of ' + s.items.length + ' items',
          s.projected ? 'planned to finish ' + ST.fmt(s.projected) : '', e.due ? 'due ' + ST.fmt(e.due) : '', s.unscheduled ? s.unscheduled + ' not scheduled yet' : ''].filter(Boolean).join(', '),
          summary: e.summary, dot: s.health.key === 'risk' ? 'blocked' : s.health.key === 'done' ? 'done' : s.health.key === 'behind' ? 'review' : 'doing' };
        const next = s.open.filter((f) => ctx.features.includes(f)).sort((a, b) => String(a.end || '9').localeCompare(String(b.end || '9'))).slice(0, 4)
          .map((f) => item(f, [ST.labelOf(ST.STATUSES, f.status).toLowerCase(), f.start ? 'due ' + ST.fmt(ST.endOf(f)) : 'backlog', f.status === 'blocked' ? f.blocker : ''], o));
        return { name: e.title, items: [head].concat(next) };
      }),
    };
  }

  function metricText(f) {
    if (!f.metric) return '';
    const met = ST.metricMet(f);
    const ev = Array.isArray(f.evals) ? f.evals.filter((e) => e && e.value) : [];
    const trend = ev.length > 1 ? ' (was ' + ev[0].value + ' on ' + ST.fmtShort(ev[0].at) + ')' : '';
    return f.metric + (f.metricNow ? ', now ' + f.metricNow + (met === true ? ' ✓' : '') + trend : '');
  }
  /** Model, cost and latency for AI work, when there are any. */
  const aiText = (f) => [f.model, f.cost && f.cost + ' per 1k', f.latency && 'p95 ' + f.latency].filter(Boolean).join(' · ');

  function item(f, meta, o) {
    const m = meta.filter(Boolean);
    if (o.owners) m.push(ST.ownerLabel(f.owner));
    const refs = o.refs ? [f.ticket, f.pr].filter(Boolean).join(' ') : '';
    const tech = o.tech !== false;
    const metric = tech ? [metricText(f), aiText(f)].filter(Boolean).join(' · ') : '';
    return { title: f.title + (refs ? ' [' + refs + ']' : ''), meta: m.join(', '), summary: f.summary || '', metric, dot: f.status };
  }

  function flightMeta(f) {
    return [
      f.status === 'review' ? 'in review' : ST.progressOf(f) + '%',
      'due ' + ST.fmt(ST.endOf(f)),
      f.confidence === 'low' ? 'low confidence' : f.confidence === 'med' ? 'medium confidence' : '',
    ];
  }

  function risks(feats, all, sprint) {
    const out = [];
    feats.filter((f) => f.status === 'blocked').forEach((f) => out.push({ title: f.title, meta: 'blocked' + (f.blocker ? ': ' + f.blocker : ''), dot: 'blocked' }));
    feats.filter((f) => ST.isOverdue(f) && f.status !== 'blocked').forEach((f) => out.push({ title: f.title, meta: 'overdue since ' + ST.fmt(ST.endOf(f)), dot: 'blocked' }));
    feats.filter((f) => ST.slipDays(f) && !ST.isOverdue(f) && f.status !== 'blocked' && f.status !== 'done')
      .forEach((f) => out.push({ title: f.title, meta: 'now due ' + ST.fmt(f.end) + ', ' + ST.slipDays(f) + ' working days later than committed' + (f.slipReason ? '. ' + f.slipReason : ''), dot: 'review' }));
    feats.filter((f) => f.confidence === 'low' && f.status !== 'done' && f.status !== 'blocked').forEach((f) => out.push({ title: f.title, meta: 'low confidence in the date', dot: 'review' }));
    feats.forEach((f) => ST.depConflicts(f, all).forEach((d) => out.push({ title: f.title, meta: 'starts before ' + d.title + ' is done', dot: 'review' })));
    if (sprint) {
      const cap = ST.capacity(sprint, all.filter((f) => f.sprint === sprint.id));
      if (cap.over > 0) out.push({ title: 'Over capacity', meta: cap.planned + ' days planned for me against ' + cap.focus + ' focus days (' + cap.off + ' off, ' + cap.load + '% meetings)', dot: 'blocked' });
    }
    return out;
  }

  function asks(feats) {
    return feats.filter((f) => f.needsHelp && f.status !== 'done').map((f) => ({ title: f.blocker || 'Help with ' + f.title, meta: 'for ' + f.title, dot: 'blocked' }));
  }

  function upcoming(milestones, days) {
    const t = ST.today();
    const until = ST.addDays(t, days);
    return milestones.filter((m) => m.date >= t && m.date <= until).sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => ({ title: ST.fmt(m.date) + ': ' + m.title, meta: ST.labelOf(ST.MILESTONE_KINDS, m.kind), dot: m.kind === 'release' ? 'done' : 'review' }));
  }

  function headline(sprint, all) {
    if (!sprint) return { lines: [], stats: [] };
    const feats = all.filter((f) => f.sprint === sprint.id);
    const h = ST.health(sprint, feats);
    return {
      pill: h,
      lines: [
        sprint.name + ' (' + ST.fmt(sprint.start) + ' to ' + ST.fmt(sprint.end) + '): ' + h.label + '. ' + h.done + ' of ' + h.total + ' done, ' + h.actual + '% complete with ' + h.expected + '% of the time gone.',
        sprint.goal ? 'Goal: ' + sprint.goal : '',
      ].filter(Boolean),
      stats: [
        { v: h.done + ' / ' + h.total, s: 'items done' },
        { v: h.actual + '%', s: 'complete, ' + h.expected + '% of time gone' },
        { v: Math.max(0, ST.workdays(ST.today(), sprint.end)) + 'd', s: 'working days left' },
        { v: h.cap.planned + ' / ' + h.cap.focus + 'd', s: 'my planned work / focus days', warn: h.cap.over > 0 },
      ],
    };
  }

  /** Experiments that finished or were decided this week: what we tried, what happened, what we'll do. */
  function experiments(f, since, o) {
    const ex = f.filter((x) => (x.type === 'experiment' || x.type === 'spike') && (x.decision || (ST.doneAt(x) && ST.doneAt(x) > since)));
    if (!ex.length) return [];
    const said = { ship: 'shipping it', iterate: 'iterating', kill: 'stopped' };
    const counts = ['ship', 'iterate', 'kill'].map((k) => ex.filter((x) => x.decision === k).length);
    return [{
      name: 'Experiments (' + ex.length + ': ' + counts[0] + ' shipped, ' + counts[1] + ' iterating, ' + counts[2] + ' stopped)',
      items: ex.map((x) => ({ ...item(x, [said[x.decision] || 'no decision yet'], o), summary: [x.hypothesis && 'Tried: ' + x.hypothesis, x.result && 'Found: ' + x.result].filter(Boolean).join(' ') || x.summary || '' })),
    }];
  }

  function weekly(ctx, o) {
    const t = ST.today();
    const weekAgo = ST.addDays(t, -WEEK);
    const nextWeek = ST.addDays(t, WEEK);
    const f = ctx.features;
    const hd = headline(ctx.sprint, ctx.all);
    return {
      title: (ctx.settings && ctx.settings.team ? ctx.settings.team + ': w' : 'W') + 'eekly status, week of ' + ST.fmtShort(ST.mondayOf(t)),
      ...hd,
      sections: [
        { name: 'Done this week', items: f.filter((x) => ST.doneAt(x) && ST.doneAt(x) > weekAgo).map((x) => item(x, [ST.fmt(ST.doneAt(x))], o)) },
        { name: 'In flight', items: f.filter((x) => x.status === 'doing' || x.status === 'review').map((x) => item(x, flightMeta(x), o)) },
        { name: 'Next week', items: f.filter((x) => x.status === 'planned' && x.start && x.start <= nextWeek).map((x) => item(x, ['starts ' + ST.fmt(x.start), ST.estimateOf(x) + 'd'], o)) },
        { name: 'Risks', items: risks(f, ctx.all, ctx.sprint), none: 'Nothing at risk.' },
        { name: 'Asks', items: asks(f), none: 'Nothing needed.' },
        { name: 'Coming up', items: upcoming(ctx.milestones, 21) },
        ...(o.experiments === false ? [] : experiments(f, weekAgo, o)),
      ],
    };
  }

  function review(ctx, o) {
    const s = ctx.sprint;
    if (!s) return { title: 'Sprint review', lines: ['Pick a sprint first.'], stats: [], sections: [] };
    const f = ctx.features.filter((x) => x.sprint === s.id);
    // The snapshot from when the dates were committed is what was promised (editors.js commitSprint).
    const snap = Array.isArray(s.snapshot) ? new Set(s.snapshot.map((x) => x.id)) : null;
    const committed = snap ? ctx.all.filter((x) => snap.has(x.id)) : s.committedAt ? f.filter((x) => x.baseEnd) : f;
    const added = snap ? f.filter((x) => !snap.has(x.id)) : s.committedAt ? f.filter((x) => !x.baseEnd) : [];
    const ended = ST.today() > s.end;
    const hd = headline(s, ctx.all);
    const delivered = committed.filter((x) => x.status === 'done');
    hd.lines.push('Delivered ' + delivered.length + ' of ' + committed.length + ' committed items' + (added.length ? ', plus ' + added.length + ' added during the sprint' : '') + '.');
    if (snap) {
      const promised = ST.round1(s.snapshot.reduce((n, x) => n + (Number(x.estimate) || 0), 0));
      const got = ST.round1(delivered.reduce((n, x) => n + ST.estimateOf(x), 0));
      const unpl = f.filter((x) => x.type === 'unplanned');
      hd.lines.push('Promised ' + promised + ' days of work, delivered ' + got + (unpl.length ? '; ' + ST.round1(unpl.reduce((n, x) => n + ST.estimateOf(x), 0)) + ' days went to unplanned work' : '') + '.');
    }
    return {
      title: s.name + ' review',
      ...hd,
      sections: [
        { name: 'Delivered', items: f.filter((x) => x.status === 'done').map((x) => item(x, [ST.labelOf(ST.TYPES, x.type)], o)) },
        { name: ended ? 'Carried over' : 'Still open', items: f.filter((x) => x.status !== 'done').map((x) => item(x, [ST.labelOf(ST.STATUSES, x.status).toLowerCase(), ST.progressOf(x) + '%'], o)) },
        { name: 'Added after we committed', items: added.map((x) => item(x, [ST.labelOf(ST.TYPES, x.type)], o)) },
        { name: 'Dates that moved', items: f.filter((x) => ST.slipDays(x)).map((x) => item(x, ['+' + ST.slipDays(x) + ' working days', x.slipReason], o)) },
        { name: 'Metrics', items: f.filter((x) => x.metric).map((x) => ({ title: x.title, meta: metricText(x), dot: ST.metricMet(x) === false ? 'review' : 'done', summary: '' })) },
      ],
    };
  }

  function standup(ctx, o) {
    const t = ST.today();
    const prev = ST.prevWorkday(t);
    const since = prev + 'T00:00:00';
    const f = ctx.features;
    // Claude's draft from the morning update (wiring/sprint.js morningPrompt), when it's today's.
    const su = ctx.standup;
    if (su && String(su.at || '').slice(0, 10) === t) {
      const rows = (v) => (Array.isArray(v) ? v : []).map((x) => ({ title: String(x), meta: '', dot: 'done', summary: '' }));
      return {
        title: 'Standup, ' + ST.fmt(t), lines: ['Drafted by Claude this morning from your repos.'], stats: [],
        sections: [
          { name: 'Since ' + ST.fmt(prev), items: rows(su.yesterday), none: 'Nothing recorded.' },
          { name: 'Today', items: rows(su.today), none: 'Nothing planned.' },
          { name: 'Blockers', items: rows(su.blockers), none: 'None.' },
        ],
      };
    }
    const did = f.filter((x) => ST.doneAt(x) >= prev && ST.doneAt(x) <= t).map((x) => item(x, ['done'], o));
    ctx.activity.filter((a) => String(a.at) >= since && !/^Added|^Removed|^Edited/.test(String(a.text)))
      .slice(-6).forEach((a) => did.push({ title: String(a.text), meta: a.by === 'claude' ? 'Claude' : a.by === 'auto' ? 'Auto' : '', dot: 'done', summary: '' }));
    return {
      title: 'Standup, ' + ST.fmt(t),
      lines: [], stats: [],
      sections: [
        { name: 'Since ' + ST.fmt(prev), items: did, none: 'Nothing recorded.' },
        { name: 'Today', items: f.filter((x) => x.status === 'doing' || x.status === 'review').map((x) => item(x, [x.status === 'review' ? 'in review' : ST.progressOf(x) + '%'], o)) },
        { name: 'Blockers', items: f.filter((x) => x.status === 'blocked').map((x) => item(x, [x.blocker], o)), none: 'None.' },
      ],
    };
  }

  ST.reportDoc = (mode, ctx, o) => {
    const doc = ({ review, standup, epics: epicsDoc }[mode] || weekly)(ctx, o);
    if (ctx.settings && (ctx.settings.signoff || ctx.settings.name)) doc.sign = ctx.settings.signoff || ctx.settings.name;
    return doc;
  };

  ST.docText = function (doc, md) {
    const out = [md ? '## ' + doc.title : doc.title];
    doc.lines.forEach((l) => out.push(l));
    doc.sections.forEach((s) => {
      if (!s.items.length && !s.none) return;
      out.push('', md ? '### ' + s.name : s.name.toUpperCase());
      if (!s.items.length) out.push(s.none);
      s.items.forEach((x) => {
        const t = md ? '**' + x.title + '**' : x.title;
        out.push('- ' + t + (x.meta ? ' (' + x.meta + ')' : '') + (x.summary ? ' — ' + x.summary : '') + (x.metric ? ' [' + x.metric + ']' : ''));
      });
    });
    if (doc.sign) out.push('', '— ' + doc.sign);
    return out.join('\n');
  };

  ST.renderReport = function (host, mode, doc, o) {
    const r = el('div', 'report');
    const modes = el('div', 'modes');
    ST.REPORT_MODES.forEach((m) => {
      const b = el('button', 'chip', m.label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(m.id === mode));
      b.addEventListener('click', () => o.onMode(m.id));
      modes.append(b);
    });
    const acts = el('div', 'report-actions');
    const copyText = el('button', 'btn', 'Copy for Slack or email');
    const copyMd = el('button', 'btn ghost', 'Copy as Markdown');
    copyText.type = copyMd.type = 'button';
    copyText.addEventListener('click', () => o.onCopy(false));
    copyMd.addEventListener('click', () => o.onCopy(true));
    acts.append(copyText, copyMd, check('Say who does each', o.owners, o.onOwners), check('Include tickets and PRs', o.refs, o.onRefs));
    r.append(modes, acts);

    const h = el('div', 'doc-h');
    h.append(el('h2', null, doc.title));
    if (doc.pill) h.append(el('span', 'pill ' + doc.pill.key, doc.pill.label));
    r.append(h);
    if (doc.lines.length) { const p = el('div', 'doc-lines'); doc.lines.forEach((l) => p.append(el('span', null, l))); r.append(p); }
    if (doc.stats.length) {
      const st = el('div', 'stats');
      doc.stats.forEach((x) => { const d = el('div', 'stat' + (x.warn ? ' warn-s' : '')); d.append(el('span', 'v', x.v), el('span', 's', x.s)); st.append(d); });
      r.append(st);
    }
    doc.sections.forEach((s) => {
      if (!s.items.length && !s.none) return;
      const sec = el('section', 'rsec');
      sec.append(el('p', 'label', s.name + (s.items.length ? '  ' + s.items.length : '')));
      if (!s.items.length) sec.append(el('p', 'none', s.none));
      else {
        const ul = el('ul');
        s.items.forEach((x) => {
          const li = el('li');
          const t = el('span', 't', x.title);
          if (x.meta) t.append(el('span', 'm', '  ·  ' + x.meta));
          li.append(el('span', 'dot ' + x.dot), t);
          if (x.summary) li.append(el('span', 'd', x.summary));
          if (x.metric) li.append(el('span', 'd metric', x.metric));
          ul.append(li);
        });
        sec.append(ul);
      }
      r.append(sec);
    });
    host.append(r);
  };

  function check(text, on, onChange) {
    const l = el('label', 'check');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = on;
    box.addEventListener('change', () => onChange(box.checked));
    l.append(box, document.createTextNode(text));
    return l;
  }
})();
