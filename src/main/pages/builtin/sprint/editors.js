// Every change you make: the item, sprint, milestone, epic, settings, import and Ask dialogs, and quick actions.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const $ = (id) => document.getElementById(id);
  const A = (ST.app = ST.app || {});
  const S = () => ST.state;
  const q = (f) => '“' + f.title + '”';

  // ---------------------------------------------------------------- shared
  function fill(sel, items) { sel.replaceChildren(...items.map((x) => new Option(x.label, x.id))); }
  function armedDelete(btn, text, run) {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('arm')) { disarm(btn, text); run(); return; }
      btn.classList.add('arm');
      btn.textContent = 'Sure? Press again';
      btn._t = setTimeout(() => disarm(btn, text), 3000);
    });
  }
  function disarm(btn, text) { clearTimeout(btn._t); btn.classList.remove('arm'); btn.textContent = text; }
  const edit = (key, id, value) => shellby.data.edit(key, { id }, value);

  /** A complete item with the defaults, over what's given. */
  /** Something came up: an unplanned item, in progress now, in the current sprint. */
  A.somethingCameUp = () => A.openFeature(null, { type: 'unplanned', status: 'doing', priority: 'P1', start: ST.today(), end: ST.today(), estimate: 0.5, confidence: 'med' });

  A.blankItem = (over) => Object.assign({
    id: ST.uid('f'), sprint: '', epic: '', title: '', summary: '', type: 'feature', priority: 'P2', status: 'planned', owner: 'you',
    start: '', end: '', estimate: '', confidence: 'high', progress: 0, deps: [], blocker: '', needsHelp: false,
    branch: '', pr: '', ticket: '', metric: '', metricNow: '', criteria: [], done_at: '', baseStart: '', baseEnd: '',
    slipReason: '', notes: '', carried: 0, addedAt: ST.today(),
    hypothesis: '', result: '', decision: '', model: '', cost: '', latency: '', evals: [], autoOff: false,
  }, over);
  const clean = (f) => { const x = { ...f }; delete x.sprintName; return x; };

  /** Dates inside a sprint for an item of this many days: from today (or the sprint's start), weekdays only. */
  function placeIn(sprint, f) {
    const days = Math.max(1, Math.ceil(Number(f.estimate) || (f.start ? ST.workdays(f.start, ST.endOf(f)) : 1)));
    const t = ST.today();
    let start = f.start && f.start >= sprint.start && f.start <= sprint.end ? f.start : (t > sprint.start && t <= sprint.end ? t : sprint.start);
    start = ST.nextWorkday(start);
    let end = ST.addWorkdays(start, days - 1);
    if (end > sprint.end) end = sprint.end;
    return { start, end };
  }

  // ---------------------------------------------------------------- quick actions
  A.quickAdd = (text, sprint) => {
    const p = ST.parseQuick(text, S().epics);
    if (!p.title) { A.toast('Give it a title as well as the shorthand.'); return; }
    let f = A.blankItem({ ...p, sprint: sprint ? sprint.id : '' });
    if (sprint) f = { ...f, ...placeIn(sprint, f) };
    if (p.end) { f.end = p.end; if (!f.start || f.start > p.end) f.start = p.end; }
    A.write(() => shellby.data.append('features', f), 'Added ' + q(f) + ' to ' + (sprint ? sprint.name : 'the backlog'), f.id);
  };

  A.setStatus = (f, status) => {
    const next = clean({ ...f, status, progress: status === 'done' ? 100 : (f.status === 'done' ? 90 : f.progress), done_at: status === 'done' ? (f.done_at || ST.today()) : '' });
    if (status === 'doing' && !next.start && S().sprints.length) {
      const sp = A.sprintById(f.sprint);
      if (sp) Object.assign(next, placeIn(sp, next));
    }
    A.write(() => edit('features', f.id, next), q(f) + ' is now ' + ST.labelOf(ST.STATUSES, status).toLowerCase(), f.id)
      .then(() => { if (status === 'blocked' && !f.blocker) { A.openFeature(S().features.find((x) => x.id === f.id)); $('featureForm').blocker.focus(); } });
  };

  A.assign = (f, sprint) => {
    if (!sprint) return;
    const next = clean({ ...f, sprint: sprint.id, ...placeIn(sprint, f), baseStart: '', baseEnd: '' });
    A.write(() => edit('features', f.id, next), 'Moved ' + q(f) + ' to ' + sprint.name, f.id);
  };

  A.moveFeature = (f, start, end) => {
    const next = clean({ ...f, start, end });
    const into = S().sprints.find((s) => !s.closedAt && start >= s.start && start <= s.end);
    if (into && into.id !== f.sprint) next.sprint = into.id;
    A.write(() => edit('features', f.id, next), describeChange(f, next), f.id).then(() => {
      if (f.baseEnd && end > f.baseEnd && !f.slipReason) {
        const g = S().features.find((x) => x.id === f.id);
        if (g) { A.openFeature(g); $('featureForm').slipReason.focus(); }
      }
    });
  };

  // ---------------------------------------------------------------- the item editor
  let editing = null;
  let crit = [];          // Done when: [{ text, done }]
  let deps = new Set();   // what it starts after
  let evals = [];         // metric history: [{ at, value, note }]
  let progressTouched = false;
  const featureForm = $('featureForm');

  /** One-click choices: radios that look like pills, so form.<name>.value still reads them. */
  function pills(boxId, name, items, cls) {
    $(boxId).replaceChildren(...items.map((x) => {
      const l = el('label', 'seg' + (cls ? ' ' + cls(x) : ''));
      const r = el('input');
      r.type = 'radio';
      r.name = name;
      r.value = x.id;
      l.append(r, el('span', null, x.label));
      return l;
    }));
  }

  function renderDeps() {
    const f = S().features.find((x) => x.id === editing) || null;
    const sprintId = featureForm.sprint.value;
    const byId = new Map(S().features.map((x) => [x.id, x]));
    const box = $('depsBox');
    const chosen = [...deps].map((id) => byId.get(id)).filter(Boolean);
    box.replaceChildren(...chosen.map((x) => {
      const c = el('span', 'chip dep ' + x.status);
      const b = el('button', 'chip-x', '×');
      b.type = 'button';
      b.setAttribute('aria-label', 'Remove ' + x.title);
      b.addEventListener('click', () => { deps.delete(x.id); renderDeps(); });
      c.append(el('i', 'dot'), el('span', null, x.title), b);
      return c;
    }));
    if (!chosen.length) box.append(el('span', 'none', 'Nothing. It can start any time.'));
    const others = S().features.filter((x) => x.id !== (f && f.id) && x.status !== 'done' && !deps.has(x.id))
      .sort((a, b) => Number(b.sprint === sprintId) - Number(a.sprint === sprintId) || a.title.localeCompare(b.title)).slice(0, 60);
    const sel = $('depAdd');
    sel.replaceChildren(new Option(others.length ? '+ Waits on…' : 'Nothing else open', ''), ...others.map((x) => new Option(x.title + (x.sprint === sprintId ? '' : ' · ' + ((A.sprintById(x.sprint) || {}).name || 'Backlog')), x.id)));
    sel.disabled = !others.length;
  }

  function renderCrit() {
    const ul = $('critList');
    ul.replaceChildren(...crit.map((c, i) => {
      const li = el('li', c.done ? 'done' : '');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = c.done;
      box.setAttribute('aria-label', 'Done: ' + c.text);
      box.addEventListener('change', () => { crit[i] = { ...c, done: box.checked }; fromChecks(); renderCrit(); });
      const t = el('input', 'check-t');
      t.value = c.text;
      t.maxLength = 200;
      t.setAttribute('aria-label', 'Check');
      t.addEventListener('change', () => { const v = t.value.trim(); crit = v ? crit.map((x, j) => (j === i ? { ...x, text: v } : x)) : crit.filter((_, j) => j !== i); renderCrit(); });
      const x = el('button', 'chip-x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove ' + c.text);
      x.addEventListener('click', () => { crit = crit.filter((_, j) => j !== i); fromChecks(); renderCrit(); });
      li.append(box, t, x);
      return li;
    }));
    sync();
  }

  /** Checks ticked set the progress, until you move the slider yourself. */
  function fromChecks() {
    if (progressTouched || !crit.length || featureForm.status.value === 'done') return;
    featureForm.progress.value = String(Math.round(crit.filter((c) => c.done).length / crit.length * 20) * 5);
  }

  function dateChips() {
    const t = ST.today();
    const fri = (() => { let d = t; for (let i = 0; i < 7; i++) { if (new Date(d + 'T00:00').getDay() === 5) return d; d = ST.addDays(d, 1); } return t; })();
    const sp = A.sprintById(featureForm.sprint.value);
    const chips = [['Today', t], ['Tomorrow', ST.nextWorkday(ST.addDays(t, 1))], ['Friday', fri], ['+1 week', ST.addDays(t, 7)]];
    if (sp) chips.push(['End of ' + sp.name, sp.end]);
    $('dateChips').replaceChildren(el('span', 'muted', 'Due'), ...chips.map(([label, d]) => {
      const b = el('button', 'chip pick' + (featureForm.end.value === d ? ' on' : ''), label);
      b.type = 'button';
      b.title = ST.fmt(d);
      b.addEventListener('click', () => {
        featureForm.end.value = d;
        if (!featureForm.start.value || featureForm.start.value > d) featureForm.start.value = d < t ? d : t;
        sync();
      });
      return b;
    }));
  }

  /** Metric history: newest last, with a tiny line so the trend reads at a glance. */
  function renderEvals() {
    const ul = $('evalList');
    ul.replaceChildren(...evals.slice(-8).map((e, i, shown) => {
      const li = el('li');
      const x = el('button', 'chip-x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove ' + e.value);
      x.addEventListener('click', () => { const k = evals.length - shown.length + i; evals = evals.filter((_, j) => j !== k); renderEvals(); });
      li.append(el('time', null, ST.fmtShort(e.at)), el('b', null, e.value), el('span', 'muted', e.note || ''), x);
      return li;
    }));
    const spark = ST.spark ? ST.spark(evals.map((e) => parseFloat(e.value))) : null;
    if (spark) ul.prepend(spark);
  }

  function history(f) {
    const box = $('histBox');
    box.replaceChildren();
    if (!f) return;
    const rows = S().activity.filter((a) => a.item === f.id).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 8);
    if (!rows.length) return;
    box.append(el('p', 'label sec', 'History'));
    const ul = el('ul');
    rows.forEach((a) => {
      const li = el('li');
      li.append(el('span', 'owner ' + ST.byClass(a.by), ST.byLabel(a.by)), el('span', 't', String(a.text)), el('time', null, new Date(a.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })));
      ul.append(li);
    });
    box.append(ul);
  }

  const MORE = ['branch', 'pr', 'ticket', 'metric', 'notes', 'model', 'cost', 'latency'];
  function moreNote() {
    const form = featureForm;
    const bits = [form.pr.value.trim() && 'PR ' + form.pr.value.trim(), form.ticket.value.trim(), form.metric.value.trim() && 'metric', form.notes.value.trim() && 'notes'].filter(Boolean);
    $('moreNote').textContent = bits.length ? '· ' + bits.join(' · ') : '· branch, PR, ticket, metric, notes';
  }

  function grow(t) { t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight) + 'px'; }

  A.openFeature = (f, preset) => {
    const form = featureForm;
    editing = f ? f.id : null;
    const st = S();
    $('featureDlgTitle').textContent = f ? 'Edit work item' : 'New work item';
    $('featureDel').hidden = !f;
    $('featureDup').hidden = !f;
    $('carriedNote').textContent = f && f.carried ? 'Carried over ' + f.carried + (f.carried === 1 ? ' time' : ' times') : '';
    disarm($('featureDel'), 'Delete');
    const order = ['planned', 'doing', 'review', 'blocked', 'done'];
    pills('statusPills', 'status', order.map((id) => ST.STATUSES.find((s) => s.id === id)).filter(Boolean), (x) => 'st ' + x.id);
    pills('priorityPills', 'priority', ST.PRIORITIES.map((p) => ({ id: p, label: p })), (x) => 'pr ' + x.id.toLowerCase());
    pills('confPills', 'confidence', ST.CONFIDENCE, (x) => 'cf ' + x.id);
    pills('decisionPills', 'decision', ST.DECISIONS, (x) => 'dc ' + (x.id || 'none'));
    fill(form.type, ST.TYPES);
    fill(form.sprint, [{ id: '', label: 'Backlog (no sprint)' }].concat(st.sprints.filter((s) => !s.closedAt || (f && s.id === f.sprint)).map((s) => ({ id: s.id, label: s.name }))));
    fill(form.epic, [{ id: '', label: 'No epic' }].concat(st.epics.map((e) => ({ id: e.id, label: e.title }))));
    const sp = A.sprintById(st.scope);
    const x = f || A.blankItem(preset || {});
    let start = x.start;
    if (!f && sp && !sp.closedAt && !start) start = placeIn(sp, x).start;
    form.title.value = x.title;
    form.summary.value = x.summary;
    form.type.value = x.type;
    form.priority.value = x.priority;
    form.owner.value = x.owner;
    form.status.value = x.status;
    form.sprint.value = f ? (x.sprint || '') : (sp && !sp.closedAt ? sp.id : '');
    form.epic.value = x.epic || (st.filter.epic && st.filter.epic !== '-' ? st.filter.epic : '');
    form.start.value = start || '';
    form.end.value = x.end || start || '';
    form.estimate.value = Number(x.estimate) > 0 ? String(ST.round1(ST.toUnit(Number(x.estimate), st.settings))) : '';
    $('estUnit').textContent = st.settings.unit === 'days' ? 'days of work' : st.settings.unit;
    form.confidence.value = x.confidence;
    form.progress.value = String(ST.progressOf(x));
    form.blocker.value = x.blocker;
    form.needsHelp.checked = !!x.needsHelp;
    for (const k of ['branch', 'pr', 'ticket', 'metric', 'metricNow', 'slipReason', 'notes', 'hypothesis', 'result', 'model', 'cost', 'latency']) form[k].value = x[k] || '';
    form.decision.value = x.decision || '';
    form.autoOn.checked = !x.autoOff;
    evals = Array.isArray(x.evals) ? x.evals.filter((e) => e && e.value) : [];
    $('evalValue').value = '';
    $('evalNote').value = '';
    crit = ST.criteria(x).map((c) => ({ text: c.text, done: !!c.done }));
    deps = new Set(x.deps || []);
    progressTouched = false;
    $('critAdd').value = '';
    $('moreBox').open = MORE.some((k) => String(x[k] || '').trim()) || evals.length > 0;
    renderEvals();
    history(f);
    renderDeps();
    renderCrit();
    $('featureDlg').showModal();
    $('featureDlg').querySelector('.it-body').scrollTop = 0;
    grow(form.summary);
    // A new item starts at its title; an open one at the top, not on the close button.
    if (f) $('featureDlg').querySelector('.it-body').focus(); else form.title.focus();
  };

  function sync() {
    const form = featureForm;
    const old = S().features.find((x) => x.id === editing);
    const done = form.status.value === 'done';
    if (done) form.progress.value = '100';
    form.progress.disabled = done;
    $('progressOut').textContent = form.progress.value + '%';
    form.progress.style.setProperty('--p', form.progress.value + '%');
    $('blockerRow').hidden = form.status.value !== 'blocked';
    $('expBox').hidden = !['experiment', 'spike'].includes(form.type.value);
    const note = $('baseNote');
    const moved = !!(old && old.baseEnd && form.end.value && form.end.value > old.baseEnd);
    note.className = 'base-note' + (moved ? ' moved' : '');
    note.textContent = old && old.baseEnd ? 'Committed ' + ST.fmt(old.baseStart) + ' to ' + ST.fmt(old.baseEnd) + (moved ? ', now ' + ST.workdays(ST.addDays(old.baseEnd, 1), form.end.value) + ' working days later' : '') : '';
    $('slipRow').hidden = !moved;
    const s = form.start.value;
    const e = form.end.value;
    const n = s && e && e >= s ? ST.workdays(s, e) : 0;
    $('spanNote').textContent = n ? n + (n === 1 ? ' working day' : ' working days') : (s || e ? 'Due before it starts' : 'Not scheduled');
    $('spanNote').classList.toggle('bad', !!(s && e && e < s));
    const k = crit.filter((c) => c.done).length;
    $('critNote').textContent = crit.length ? k + ' of ' + crit.length : 'How you, and your manager, know it shipped';
    dateChips();
    moreNote();
  }

  featureForm.addEventListener('input', (e) => {
    if (e.target === featureForm.progress) progressTouched = true;
    if (e.target === featureForm.summary) grow(featureForm.summary);
    if (e.target === $('critAdd')) return;
    sync();
  });
  featureForm.addEventListener('change', (e) => { if (e.target.type === 'radio') sync(); });
  featureForm.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); featureForm.requestSubmit(); }
  });
  $('critAdd').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v) return;
    crit = crit.concat({ text: v, done: false });
    e.target.value = '';
    fromChecks();
    renderCrit();
  });
  function logEval() {
    const v = $('evalValue').value.trim();
    if (!v) return;
    evals = evals.concat({ at: ST.today(), value: v, note: $('evalNote').value.trim() });
    $('evalValue').value = '';
    $('evalNote').value = '';
    featureForm.metricNow.value = v;
    renderEvals();
  }
  $('evalAdd').addEventListener('click', logEval);
  $('evalValue').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); logEval(); } });
  $('depAdd').addEventListener('change', (e) => { if (e.target.value) { deps.add(e.target.value); renderDeps(); } });
  featureForm.sprint.addEventListener('change', () => {
    const sp = A.sprintById(featureForm.sprint.value);
    renderDeps();
    if (sp && (!featureForm.start.value || featureForm.start.value < sp.start || featureForm.start.value > sp.end)) {
      const p = placeIn(sp, { estimate: featureForm.estimate.value, start: '', end: '' });
      featureForm.start.value = p.start;
      featureForm.end.value = p.end;
    }
    sync();
  });
  featureForm.addEventListener('submit', (e) => {
    const form = featureForm;
    const title = form.title.value.trim();
    if (!title) { e.preventDefault(); form.title.focus(); return; }
    const pending = $('critAdd').value.trim();
    if (pending) crit = crit.concat({ text: pending, done: false });
    let start = form.start.value;
    let end = form.end.value || start;
    if (start && end && end < start) [start, end] = [end, start];
    if (!start) end = '';
    const old = S().features.find((x) => x.id === editing) || null;
    const status = form.status.value;
    const estimate = ST.round1(ST.fromUnit(Number(form.estimate.value), S().settings));
    const pendingEval = $('evalValue').value.trim();
    if (pendingEval) evals = evals.concat({ at: ST.today(), value: pendingEval, note: $('evalNote').value.trim() });
    const f = A.blankItem({
      ...(old || {}),
      sprint: form.sprint.value, epic: form.epic.value, title, summary: form.summary.value.trim(),
      type: form.type.value, priority: form.priority.value || 'P2', status: status || 'planned', owner: form.owner.value || 'you',
      start, end, estimate: estimate > 0 ? estimate : '', confidence: form.confidence.value || 'high',
      progress: status === 'done' ? 100 : Number(form.progress.value) || 0,
      deps: [...deps],
      blocker: status === 'blocked' ? form.blocker.value.trim() : '', needsHelp: status === 'blocked' && form.needsHelp.checked,
      branch: form.branch.value.trim(), pr: form.pr.value.trim(), ticket: form.ticket.value.trim(),
      metric: form.metric.value.trim(), metricNow: form.metricNow.value.trim(), criteria: crit.filter((c) => c.text.trim()),
      done_at: status === 'done' ? (old && old.done_at) || ST.today() : '',
      slipReason: old && old.baseEnd && end > old.baseEnd ? form.slipReason.value.trim() : '',
      notes: form.notes.value.trim(),
      hypothesis: form.hypothesis.value.trim(), result: form.result.value.trim(), decision: form.decision.value || '',
      model: form.model.value.trim(), cost: form.cost.value.trim(), latency: form.latency.value.trim(),
      evals: evals.slice(-50), autoOff: !form.autoOn.checked,
      // When it joined the plan: an item older than this field has none, so it never counts as added after a commit.
      addedAt: old ? (old.addedAt || '') : ST.today(),
    });
    // The newest logged result is where the metric is now.
    if (evals.length && (!old || JSON.stringify(old.evals || []) !== JSON.stringify(f.evals))) f.metricNow = evals[evals.length - 1].value;
    // Committed dates only change when a sprint is committed; moving sprints drops them.
    if (!old || old.sprint !== f.sprint) { f.baseStart = ''; f.baseEnd = ''; }
    A.write(() => (old ? edit('features', f.id, clean(f)) : shellby.data.append('features', f)), describeChange(old, f), f.id);
  });

  function describeChange(old, f) {
    if (!old) return 'Added ' + q(f) + ' to ' + ((A.sprintById(f.sprint) || {}).name || 'the backlog');
    if (old.status !== f.status) return q(f) + ' is now ' + ST.labelOf(ST.STATUSES, f.status).toLowerCase() + (f.status === 'blocked' && f.blocker ? ': ' + f.blocker : '');
    if (old.sprint !== f.sprint) return 'Moved ' + q(f) + ' to ' + ((A.sprintById(f.sprint) || {}).name || 'the backlog');
    if (old.start !== f.start || old.end !== f.end) return 'Moved ' + q(f) + ' to ' + ST.fmtShort(f.start) + ' – ' + ST.fmtShort(ST.endOf(f)) + (f.slipReason && f.slipReason !== old.slipReason ? ': ' + f.slipReason : '');
    if (old.progress !== f.progress) return q(f) + ' is ' + f.progress + '% done';
    if (old.metricNow !== f.metricNow && f.metricNow) return q(f) + ': ' + (f.metric ? f.metric.split(/[<>≤≥=]/)[0].trim() + ' ' : '') + 'now ' + f.metricNow;
    return 'Edited ' + q(f);
  }
  armedDelete($('featureDel'), 'Delete', () => {
    const f = S().features.find((x) => x.id === editing);
    if (!f) return;
    $('featureDlg').close();
    A.write(async () => {
      await edit('features', f.id, null);
      for (const x of S().features.filter((y) => y.deps.includes(f.id))) await edit('features', x.id, clean({ ...x, deps: x.deps.filter((d) => d !== f.id) }));
    }, 'Removed ' + q(f));
  });

  $('featureDup').addEventListener('click', () => {
    const f = S().features.find((x) => x.id === editing);
    if (!f) return;
    $('featureDlg').close();
    const copy = A.blankItem({ ...clean(f), id: ST.uid('f'), title: f.title + ' (copy)', status: 'planned', progress: 0, done_at: '', baseStart: '', baseEnd: '', slipReason: '', carried: 0, pr: '', branch: '' });
    A.write(() => shellby.data.append('features', copy), 'Added ' + q(copy), copy.id).then(() => A.openFeature(S().features.find((x) => x.id === copy.id)));
  });

  // ---------------------------------------------------------------- sprints
  let editingSprint = null;
  A.commitSprint = (s) => {
    const feats = A.sprintFeats(s);
    A.write(async () => {
      for (const f of feats) await edit('features', f.id, clean({ ...f, baseStart: f.start, baseEnd: f.end, slipReason: '' }));
      // What was promised, kept as it was: the review compares against this, whatever changes later.
      const snapshot = feats.map((f) => ({ id: f.id, title: f.title, estimate: ST.estimateOf(f), end: f.end }));
      await edit('sprints', s.id, { ...s, committedAt: ST.today(), snapshot });
    }, 'Committed the dates for ' + s.name + ' (' + feats.length + ' items)');
  };

  function capHint() {
    const form = $('sprintForm');
    if (!form.start.value || !form.end.value) { $('capHint').textContent = ''; return; }
    const s = { start: form.start.value, end: form.end.value, daysOff: form.daysOff.value, meetingLoad: form.meetingLoad.value };
    const c = ST.capacity(s, S().features.filter((f) => f.sprint === editingSprint));
    $('capHint').textContent = c.work + ' working days, ' + c.focus + ' focus days after time off and meetings. Planned for you: ' + c.planned + 'd.';
  }

  function nextSprintDates() {
    const st = S();
    const last = st.sprints[st.sprints.length - 1];
    const start = last ? ST.mondayOf(ST.addDays(last.end, 3)) : ST.mondayOf(ST.today());
    return { start, end: ST.addDays(start, Math.max(4, st.settings.sprintDays - 3)), name: 'Sprint ' + nextNumber() };
  }
  function nextNumber() {
    const nums = S().sprints.map((s) => Number((/(\d+)\s*$/.exec(s.name) || [])[1])).filter(Number.isFinite);
    return nums.length ? Math.max(...nums) + 1 : S().sprints.length + 1;
  }

  A.openSprint = (s) => {
    const form = $('sprintForm');
    editingSprint = s ? s.id : null;
    $('sprintDlgTitle').textContent = s ? 'Edit sprint' : 'New sprint';
    $('sprintDel').hidden = !s;
    $('rebase').hidden = !(s && s.committedAt && !s.closedAt);
    disarm($('sprintDel'), 'Delete sprint');
    const n = nextSprintDates();
    form.name.value = s ? s.name : n.name;
    form.goal.value = s ? (s.goal || '') : '';
    form.start.value = s ? s.start : n.start;
    form.end.value = s ? s.end : n.end;
    form.daysOff.value = String(s ? Number(s.daysOff) || 0 : 0);
    form.meetingLoad.value = String(s ? Number(s.meetingLoad) || 0 : S().settings.meetingLoad);
    capHint();
    $('sprintDlg').showModal();
  };

  $('sprintForm').addEventListener('input', capHint);
  $('sprintForm').addEventListener('submit', (e) => {
    const form = $('sprintForm');
    let start = form.start.value;
    let end = form.end.value;
    if (!start || !end) { e.preventDefault(); return; }
    if (end < start) [start, end] = [end, start];
    const old = A.sprintById(editingSprint);
    const s = {
      ...(old || {}), id: old ? old.id : ST.uid('s'), name: form.name.value.trim() || 'Sprint', goal: form.goal.value.trim(), start, end,
      daysOff: Math.max(0, Number(form.daysOff.value) || 0), meetingLoad: Math.min(90, Math.max(0, Number(form.meetingLoad.value) || 0)),
      committedAt: old ? old.committedAt || '' : '', closedAt: old ? old.closedAt || '' : '',
    };
    if (!old) S().scope = s.id;
    A.write(() => (old ? edit('sprints', s.id, s) : shellby.data.append('sprints', s)), (old ? 'Edited ' : 'Added ') + s.name);
  });
  $('rebase').addEventListener('click', () => {
    const s = A.sprintById(editingSprint);
    if (!s) return;
    $('sprintDlg').close();
    A.commitSprint(s);
  });
  armedDelete($('sprintDel'), 'Delete sprint', () => {
    const s = A.sprintById(editingSprint);
    if (!s) return;
    $('sprintDlg').close();
    S().scope = null;
    const orphans = A.sprintFeats(s);
    A.write(async () => {
      for (const f of orphans) await edit('features', f.id, clean({ ...f, sprint: '', baseStart: '', baseEnd: '' }));
      await edit('sprints', s.id, null);
    }, 'Removed ' + s.name + (orphans.length ? ' (its ' + orphans.length + ' items went to the backlog)' : ''));
  });

  // ---------------------------------------------------------------- closing a sprint
  let closing = null;
  A.openClose = (s) => {
    closing = s.id;
    const open = A.sprintFeats(s).filter((f) => f.status !== 'done');
    const done = A.sprintFeats(s).length - open.length;
    $('closeDlgTitle').textContent = 'Close ' + s.name;
    $('closeSummary').textContent = done + ' done, ' + open.length + ' unfinished.';
    const box = $('closeItems');
    box.replaceChildren(...(open.length ? open.map((f) => {
      const l = el('label', 'inline');
      const c = el('input');
      c.type = 'checkbox';
      c.value = f.id;
      c.checked = true;
      l.append(c, document.createTextNode(f.title + ' (' + ST.labelOf(ST.STATUSES, f.status).toLowerCase() + ', ' + ST.progressOf(f) + '%)'));
      return l;
    }) : [el('span', 'none', 'Everything is done.')]));
    const next = S().sprints.filter((x) => x.id !== s.id && !x.closedAt && x.start > s.start);
    const t = $('closeTarget');
    fill(t, next.map((x) => ({ id: x.id, label: x.name })).concat([{ id: 'new', label: 'A new sprint (' + nextSprintDates().name + ')' }, { id: '', label: 'The backlog' }]));
    t.value = next.length ? next[0].id : 'new';
    $('closeDlg').showModal();
  };

  $('closeForm').addEventListener('submit', () => {
    const s = A.sprintById(closing);
    if (!s) return;
    const ids = [...$('closeItems').querySelectorAll('input:checked')].map((c) => c.value);
    const items = S().features.filter((f) => ids.includes(f.id));
    const choice = $('closeTarget').value;
    let target = A.sprintById(choice);
    const created = choice === 'new' ? { id: ST.uid('s'), goal: '', daysOff: 0, meetingLoad: S().settings.meetingLoad, committedAt: '', closedAt: '', ...nextSprintDates() } : null;
    if (created) target = created;
    A.write(async () => {
      if (created) await shellby.data.append('sprints', created);
      for (const f of items) {
        const moved = { ...f, sprint: target ? target.id : '', carried: f.carried + 1, baseStart: '', baseEnd: '', slipReason: '' };
        if (target) Object.assign(moved, placeIn(target, { ...f, start: '' }));
        else { moved.start = ''; moved.end = ''; }
        await edit('features', f.id, clean(moved));
      }
      await edit('sprints', s.id, { ...s, closedAt: ST.today() });
    }, 'Closed ' + s.name + (items.length ? ': ' + items.length + ' item' + (items.length === 1 ? '' : 's') + ' carried over to ' + (target ? target.name : 'the backlog') : ''))
      .then(() => { S().scope = s.id; A.setTab('retro'); A.toast(s.name + ' closed. Time for the retro.'); });
  });

  // ---------------------------------------------------------------- milestones
  let editingMs = null;
  A.openMilestone = (m) => {
    const form = $('msForm');
    editingMs = m ? m.id : null;
    $('msDlgTitle').textContent = m ? 'Edit milestone' : 'New milestone';
    $('msDel').hidden = !m;
    disarm($('msDel'), 'Delete');
    fill(form.kind, ST.MILESTONE_KINDS);
    const s = A.sprintById(S().scope);
    form.title.value = m ? m.title : '';
    form.date.value = m ? m.date : (s ? s.end : ST.today());
    form.kind.value = m ? m.kind : 'release';
    $('msDlg').showModal();
  };
  $('msForm').addEventListener('submit', (e) => {
    const form = $('msForm');
    const title = form.title.value.trim();
    if (!title || !form.date.value) { e.preventDefault(); return; }
    const old = ST.byId(S().milestones, editingMs);
    const m = { id: old ? old.id : ST.uid('m'), title, date: form.date.value, kind: form.kind.value };
    A.write(() => (old ? edit('milestones', m.id, m) : shellby.data.append('milestones', m)), (old ? 'Edited milestone ' : 'Added milestone ') + '“' + title + '” on ' + ST.fmtShort(m.date));
  });
  armedDelete($('msDel'), 'Delete', () => {
    const m = ST.byId(S().milestones, editingMs);
    if (!m) return;
    $('msDlg').close();
    A.write(() => edit('milestones', m.id, null), 'Removed milestone “' + m.title + '”');
  });

  // ---------------------------------------------------------------- epics
  let editingEpic = null;
  A.openEpic = (e) => {
    const form = $('epicForm');
    editingEpic = e ? e.id : null;
    $('epicDlgTitle').textContent = e ? 'Edit epic' : 'New epic';
    $('epicDel').hidden = !e;
    disarm($('epicDel'), 'Delete');
    fill(form.color, ST.EPIC_COLORS);
    fill(form.status, ST.EPIC_STATUS);
    const used = S().epics.map((x) => x.color);
    form.title.value = e ? e.title : '';
    form.summary.value = e ? e.summary : '';
    form.color.value = e ? e.color : (ST.EPIC_COLORS.find((c) => !used.includes(c.id)) || ST.EPIC_COLORS[0]).id;
    form.due.value = e ? e.due : '';
    form.status.value = e ? e.status : 'active';
    tint();
    $('epicDlg').showModal();
  };
  const tint = () => { $('epicColor').style.borderLeft = '6px solid ' + $('epicColor').value; };
  $('epicColor').addEventListener('change', tint);
  $('epicForm').addEventListener('submit', (ev) => {
    const form = $('epicForm');
    const title = form.title.value.trim();
    if (!title) { ev.preventDefault(); return; }
    const old = ST.byId(S().epics, editingEpic);
    const e = { ...(old || {}), id: old ? old.id : ST.uid('e'), title, summary: form.summary.value.trim(), color: form.color.value, due: form.due.value, status: form.status.value };
    A.write(() => (old ? edit('epics', e.id, e) : shellby.data.append('epics', e)), (old ? 'Edited epic ' : 'Added epic ') + '“' + title + '”');
  });
  armedDelete($('epicDel'), 'Delete', () => {
    const e = ST.byId(S().epics, editingEpic);
    if (!e) return;
    $('epicDlg').close();
    const items = S().features.filter((f) => f.epic === e.id);
    A.write(async () => {
      for (const f of items) await edit('features', f.id, clean({ ...f, epic: '' }));
      await edit('epics', e.id, null);
    }, 'Removed epic “' + e.title + '”' + (items.length ? ' (its ' + items.length + ' items kept)' : ''));
  });

  // ---------------------------------------------------------------- retro
  A.addRetro = (sprint, kind, text) => {
    const r = { id: ST.uid('r'), sprint: sprint.id, kind, text, done: false };
    A.write(() => shellby.data.append('retros', r), null);
  };
  A.toggleRetro = (r) => A.write(() => edit('retros', r.id, { ...r, done: !r.done }), r.done ? null : 'Done: ' + r.text);
  A.removeRetro = (r) => A.write(() => edit('retros', r.id, null), null);
  A.retroToBacklog = (r) => {
    const p = ST.parseQuick(r.text, S().epics);
    const f = A.blankItem({ type: 'debt', ...p, title: p.title || r.text, summary: 'From the ' + ((A.sprintById(r.sprint) || {}).name || '') + ' retro.' });
    A.write(async () => {
      await shellby.data.append('features', f);
      await edit('retros', r.id, { ...r, done: true, item: f.id });
    }, 'Added ' + q(f) + ' to the backlog from the retro', f.id).then(() => A.toast('Added to the backlog.'));
  };

  // ---------------------------------------------------------------- settings, export, import
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function setTab(name) {
    document.querySelectorAll('#settingsDlg [data-set]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.set === name)));
    document.querySelectorAll('#settingsDlg [data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== name; });
  }
  document.querySelectorAll('#settingsDlg [data-set]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.set)));
  const syncUnit = () => { $('pointRow').hidden = $('settingsForm').unit.value !== 'points'; };

  A.openSettings = (tab) => {
    const form = $('settingsForm');
    const s = S().settings;
    for (const k of ['team', 'name', 'ticketPattern', 'signoff', 'morningTime']) form[k].value = s[k] || '';
    for (const k of ['sprintDays', 'meetingLoad', 'reviewShare', 'reviewDays', 'pointDays']) form[k].value = String(s[k]);
    for (const k of ['remind', 'autoTrack', 'hideOwner', 'hideTech', 'showExperiments']) form[k].checked = !!s[k];
    form.unit.value = s.unit;
    form.done.value = s.done;
    form.morningMode.value = s.morningMode;
    form.holidays.value = s.holidays.join('\n');
    $('workDays').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map((n) => {
      const l = el('label', 'seg');
      const c = el('input');
      c.type = 'checkbox';
      c.value = String(n);
      c.checked = s.workDays.includes(n);
      l.append(c, el('span', null, DAYS[n]));
      return l;
    }));
    const repos = S().auto.repos;
    $('repoPicks').replaceChildren(...(repos.length ? repos.map((r) => {
      const l = el('label', 'seg');
      const c = el('input');
      c.type = 'checkbox';
      c.value = r.name;
      c.checked = !s.excludeRepos.includes(r.name);
      l.append(c, el('span', null, r.name));
      return l;
    }) : [el('span', 'hint', 'Shellby lists your projects here once it has looked at them.')]));
    $('morningNote').textContent = s.morningAsked ? 'Asked already: change it in Shellby’s Routines.' : '';
    syncUnit();
    disarm($('clearAll'), 'Start empty');
    setTab(typeof tab === 'string' ? tab : 'you');
    $('settingsDlg').showModal();
  };
  $('settingsForm').unit.addEventListener('change', syncUnit);
  function readSettings() {
    const form = $('settingsForm');
    const num = (k) => Number(form[k].value);
    return ST.normSettings({
      ...S().settings, team: form.team.value.trim(), name: form.name.value.trim(), sprintDays: num('sprintDays'),
      meetingLoad: num('meetingLoad'), reviewShare: num('reviewShare'), reviewDays: num('reviewDays'), remind: form.remind.checked,
      unit: form.unit.value, pointDays: num('pointDays'),
      workDays: [...$('workDays').querySelectorAll('input:checked')].map((c) => Number(c.value)),
      holidays: form.holidays.value.split(/[\s,]+/),
      autoTrack: form.autoTrack.checked, done: form.done.value, ticketPattern: form.ticketPattern.value.trim(),
      excludeRepos: [...$('repoPicks').querySelectorAll('input:not(:checked)')].map((c) => c.value),
      morningTime: form.morningTime.value, morningMode: form.morningMode.value,
      hideOwner: form.hideOwner.checked, hideTech: form.hideTech.checked, showExperiments: form.showExperiments.checked,
      signoff: form.signoff.value.trim(),
    });
  }
  $('settingsForm').addEventListener('submit', () => {
    const s = readSettings();
    A.write(() => shellby.data.set({ settings: s }), null);
  });
  $('morningSet').addEventListener('click', () => {
    const s = { ...readSettings(), morningAsked: true };
    $('settingsDlg').close();
    A.write(() => shellby.data.set({ settings: s, autoRequest: { kind: 'morning', at: new Date().toISOString() } }), null)
      .then(() => A.toast('Shellby will ask you to confirm the routine.'));
  });
  $('exportJson').addEventListener('click', () => { $('settingsDlg').close(); A.copy(ST.toBackup(S()), 'Your backup (keep it somewhere safe)'); });
  $('exportCsv').addEventListener('click', () => { $('settingsDlg').close(); A.copy(ST.toCSV(S().features, S().sprints, S().epics), 'CSV for Excel or Sheets'); });
  $('exportJira').addEventListener('click', () => { $('settingsDlg').close(); A.copy(ST.toJiraCSV(S().features, S().sprints, S().epics), 'CSV for Jira: Settings › System › External system import › CSV'); });
  $('importBtn').addEventListener('click', () => { $('settingsDlg').close(); A.openImport(); });
  armedDelete($('clearAll'), 'Start empty', () => {
    $('settingsDlg').close();
    const s = S().settings;
    S().scope = null;
    A.write(() => shellby.data.set({ sprints: [], features: [], milestones: [], epics: [], retros: [], activity: [], settings: { ...s, team: '' }, seeded: true }), 'Started an empty plan')
      .then(() => A.toast('Empty. Add a sprint, or ask Claude to plan one from your repos.'));
  });

  A.openImport = () => {
    $('importText').value = '';
    $('importPreview').textContent = '';
    $('importDlg').showModal();
    $('importText').focus();
  };
  $('importText').addEventListener('input', () => {
    const text = $('importText').value;
    const b = text.trim().startsWith('{') ? ST.fromBackup(text) : null;
    if (b) { $('importPreview').textContent = b.error || 'A backup with ' + b.data.features.length + ' items and ' + b.data.sprints.length + ' sprints.'; return; }
    const lines = ST.parseLines(text, S().epics);
    $('importPreview').textContent = lines.length ? lines.length + ' items to add, e.g. “' + lines[0].title + '”' : '';
  });
  $('importLines').addEventListener('click', () => {
    const lines = ST.parseLines($('importText').value, S().epics);
    if (!lines.length) { A.toast('Nothing to add: paste one item per line.'); return; }
    $('importDlg').close();
    const items = lines.map((p) => A.blankItem({ ...p, start: p.end || '' }));
    A.write(() => shellby.data.append('features', items), 'Added ' + items.length + ' items to the backlog from a list').then(() => A.setTab('backlog'));
  });
  armedDelete($('importBackup'), 'Replace with backup', () => {
    const b = ST.fromBackup($('importText').value);
    if (b.error) { A.toast(b.error); return; }
    $('importDlg').close();
    S().scope = null;
    A.write(() => shellby.data.set({ ...b.data, seeded: true }), 'Replaced the plan with a backup');
  });

  // ---------------------------------------------------------------- Ask Claude
  const PRESETS = [
    ['Rebuild from my repos', ''],
    ['Sync from my repos', 'Sync the current sprint with what has actually happened: check my branches, open and merged PRs and recent commits in the projects I work on. Set each item\'s status, progress, branch and PR; mark merged work done with done_at; add anything I\'m clearly working on that isn\'t in the plan.'],
    ['Plan the next sprint', 'Plan my next sprint from the backlog, open branches, TODOs and issues, and what\'s left in the current sprint. Move or add items with estimates in days, priorities, epics, dependencies and a one-line summary my manager would understand. Fit it to my capacity (daysOff, meetingLoad, plus settings.reviewShare of Claude\'s estimates for my review) and set the sprint goal.'],
    ['Fill the backlog', 'Look through my repos (TODOs, open issues, failing or flaky tests, outdated dependencies) and add what\'s worth doing to the backlog (sprint \'\') with type, priority, estimate, epic and a one-line summary.'],
    ['Re-plan what slipped', 'Some work in the current sprint is overdue, blocked or over capacity. Re-plan it: move dates realistically with a slipReason for each, push what won\'t fit to the next sprint or the backlog, and keep the goal honest. Don\'t change baseStart or baseEnd.'],
    ['Break down an item', 'Break this work item into smaller items of at most 2 days each, in the same sprint and epic, with dependencies between them: '],
    ['Draft my status update', 'Read the plan and draft this week\'s status update for my manager: lead with the headline, then done, in flight, risks with what I\'m doing about them, and asks. Short and plain. Show it to me; don\'t change the plan.'],
    ['Prep my 1:1', 'Read the plan and give me talking points for my 1:1 with my manager: wins worth mentioning, risks and what I need from them, and one question about priorities. Don\'t change the plan.'],
  ];
  A.openAsk = () => {
    const form = $('askForm');
    $('askPresets').replaceChildren(...PRESETS.map(([name, text]) => {
      const b = el('button', 'chip', name);
      b.type = 'button';
      b.addEventListener('click', () => { form.text.value = text || A.buildPrompt(); form.text.focus(); });
      return b;
    }));
    form.text.value = '';
    $('askDlg').showModal();
  };
  $('askForm').addEventListener('submit', (e) => {
    const text = $('askForm').text.value.trim();
    if (!text) { e.preventDefault(); return; }
    const s = A.sprintById(S().scope) || A.sprintById(A.currentSprintId());
    const prompt = [
      text,
      '',
      'This is for my Shellby page "Sprint" (page id "sprint"). Read it with read_page; its "guide" key says how sprints, work items, epics, milestones, retros and activity are stored.',
      s ? 'The sprint in view is ' + s.name + ' (id ' + s.id + ', ' + s.start + ' to ' + s.end + ').' : 'There is no sprint yet: add one.',
      'Write with write_page: append new items, edit existing ones by id, and append one activity entry per change with by "claude" and the item id. Summaries are read by my manager: plain words, no jargon.',
    ].join('\n');
    Promise.resolve(shellby.ask(prompt)).then(() => A.toast('Sent. Start it from the card.')).catch((err) => A.toast('Couldn\'t ask Claude: ' + (err && err.message ? err.message : 'try again')));
  });
})();
