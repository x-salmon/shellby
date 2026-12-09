// Epics: the bigger outcomes work rolls up to, with progress and a projected finish against the due date.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;

  /** Progress by estimate, and when its open work is planned to finish. */
  ST.epicStats = (e, feats) => {
    const items = feats.filter((f) => f.epic === e.id);
    const open = items.filter((f) => f.status !== 'done');
    const totalEst = ST.round1(items.reduce((n, f) => n + (ST.estimateOf(f) || 1), 0));
    const doneEst = ST.round1(items.filter((f) => f.status === 'done').reduce((n, f) => n + (ST.estimateOf(f) || 1), 0));
    const inFlight = open.reduce((n, f) => n + (ST.estimateOf(f) || 1) * ST.progressOf(f) / 100, 0);
    const pct = totalEst ? Math.round(((doneEst + inFlight) / totalEst) * 100) : 0;
    const dated = open.filter((f) => f.start).map((f) => ST.endOf(f)).sort();
    const unscheduled = open.filter((f) => !f.start).length;
    const projected = dated.length ? dated[dated.length - 1] : '';
    const starts = items.filter((f) => f.start).map((f) => f.start).sort();
    const late = !!(e.due && projected && projected > e.due);
    const blocked = open.filter((f) => f.status === 'blocked').length;
    let health = { key: 'ontrack', label: 'On track' };
    if (e.status === 'done' || (items.length && !open.length)) health = { key: 'done', label: 'Done' };
    else if (e.status === 'paused') health = { key: 'upcoming', label: 'Paused' };
    else if (late || (e.due && e.due < ST.today())) health = { key: 'risk', label: 'At risk' };
    else if (blocked || (e.due && unscheduled)) health = { key: 'behind', label: unscheduled ? 'Not all planned' : 'Blocked work' };
    return { items, open, totalEst, doneEst, pct, projected, unscheduled, late, blocked, health, start: starts[0] || '', end: projected || (dated.length ? dated[0] : '') };
  };

  ST.renderEpics = function (host, epics, feats, o) {
    const top = el('div', 'toolbar');
    top.append(el('p', 'hint grow', 'Epics group work into the outcomes your manager tracks. Give items an epic in their editor, or with ^name when you add them.'));
    const add = el('button', 'btn small', '+ Epic');
    add.type = 'button';
    add.addEventListener('click', () => o.onNew());
    top.append(add);
    host.append(top);
    if (!epics.length) { host.append(ST.empty('No epics yet', 'Add one for each big outcome: a launch, a migration, an eval platform.')); return; }
    const grid = el('div', 'epics');
    const order = { active: 0, paused: 1, done: 2 };
    epics.slice().sort((a, b) => order[a.status] - order[b.status] || String(a.due || '9').localeCompare(String(b.due || '9'))).forEach((e) => grid.append(card(e, ST.epicStats(e, feats), o)));
    host.append(grid);
    const loose = feats.filter((f) => !f.epic && f.status !== 'done');
    if (loose.length) host.append(el('p', 'hint', loose.length + (loose.length === 1 ? ' open item has' : ' open items have') + ' no epic.'));
  };

  function card(e, s, o) {
    const c = el('section', 'ecard');
    c.style.setProperty('--ep', e.color);
    const h = el('div', 'h');
    const title = el('button', 'et', e.title);
    title.type = 'button';
    title.addEventListener('click', () => o.onOpen(e));
    h.append(title, el('span', 'pill ' + s.health.key, s.health.label));
    c.append(h);
    if (e.summary) c.append(el('p', 'sum', e.summary));
    const bar = el('div', 'ebar');
    const fill = el('i');
    fill.style.width = s.pct + '%';
    bar.append(fill);
    c.append(bar);
    const facts = el('div', 'ft');
    facts.append(el('span', null, s.pct + '% · ' + (s.items.length - s.open.length) + ' of ' + s.items.length + ' items · ' + s.doneEst + ' / ' + s.totalEst + 'd'));
    if (e.due) facts.append(el('span', s.late ? 'late' : null, 'due ' + ST.fmtShort(e.due)));
    if (s.projected) facts.append(el('span', s.late ? 'late' : null, 'planned to finish ' + ST.fmtShort(s.projected)));
    if (s.unscheduled) facts.append(el('span', null, s.unscheduled + ' not scheduled'));
    c.append(facts);
    const list = el('ul', 'eitems');
    s.open.slice().sort((a, b) => String(a.start || '9').localeCompare(String(b.start || '9'))).slice(0, 6).forEach((f) => {
      const li = el('li');
      const b = el('button', null);
      b.type = 'button';
      b.append(el('span', 'dot ' + f.status), el('span', 't', f.title), el('span', 'n', f.start ? ST.fmtShort(ST.endOf(f)) : 'backlog'));
      b.addEventListener('click', () => o.onOpenItem(f));
      li.append(b);
      list.append(li);
    });
    if (s.open.length > 6) list.append(el('li', 'more', '+ ' + (s.open.length - 6) + ' more'));
    if (s.open.length) c.append(list);
    const act = el('div', 'eacts');
    const board = el('button', 'link', 'Show on the board');
    board.type = 'button';
    board.addEventListener('click', () => o.onFilter(e));
    const edit = el('button', 'link', 'Edit');
    edit.type = 'button';
    edit.addEventListener('click', () => o.onOpen(e));
    act.append(board, edit);
    c.append(act);
    return c;
  }
})();
