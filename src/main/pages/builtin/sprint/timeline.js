// The timeline: a row per work item, a bar across its days, the committed dates dashed under it,
// milestones as diamonds. Drag a bar to move it, drag its right edge to change its due date.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const DRAG_SLOP_PX = 4;
  const MS_LABEL_DAYS = 6; // a label needs this many days before the next milestone

  ST.renderTimeline = function (host, o) {
    const days = ST.daysBetween(o.start, o.end) + 1;
    const dates = Array.from({ length: days }, (_, i) => ST.addDays(o.start, i));
    const t = ST.today();
    const ms = o.milestones.filter((m) => m.date >= o.start && m.date <= o.end);
    const epics = o.wide ? (o.epics || []) : [];
    const rows = 1 + (o.wide ? 1 : 0) + epics.length + (ms.length ? 1 : 0) + o.features.length;

    const grid = el('div', 'tl' + (o.wide ? ' wide' : ''));
    grid.style.gridTemplateColumns = 'var(--tl-label) repeat(' + days + ', minmax(var(--tl-col), 1fr))';
    grid.style.minWidth = 'calc(var(--tl-label) + ' + days + ' * var(--tl-col))';
    grid.style.gridTemplateRows = 'var(--tl-head) repeat(' + Math.max(1, rows - 1) + ', var(--tl-row))';

    dates.forEach((d, i) => {
      const col = String(i + 2);
      const bg = el('div', 'tl-day' + (ST.isWeekend(d) ? ' weekend' : '') + (d === t ? ' today' : ''));
      bg.style.gridColumn = col;
      grid.append(bg, headCell(d, col, o.wide, t));
    });
    const corner = el('div', 'tl-lab corner', o.features.length + (o.features.length === 1 ? ' item' : ' items'));
    corner.style.gridRow = '1';
    grid.append(corner);

    let row = 2;
    if (o.wide) { bandRow(grid, o, row, days); row += 1; }
    epics.forEach((e) => { epicRow(grid, o, e, row, days); row += 1; });
    if (ms.length) { milestoneRow(grid, o, ms, row); row += 1; }
    o.features.forEach((f) => { featureRow(grid, o, f, row, days); row += 1; });

    const ti = ST.daysBetween(o.start, t);
    if (ti >= 0 && ti < days) {
      const line = el('div', 'tl-today');
      line.style.gridColumn = String(ti + 2);
      grid.append(line);
    }
    const wrap = el('div', 'tl-wrap');
    wrap.append(grid);
    host.append(wrap);
    const col = Math.max(0, Math.min(days - 1, ti - 2));
    requestAnimationFrame(() => { const day = grid.querySelector('.tl-day'); if (day) wrap.scrollLeft = col * day.getBoundingClientRect().width; });
  };

  function headCell(d, col, wide, t) {
    const h = el('div', 'tl-hd' + (d === t ? ' today' : ''));
    h.style.gridColumn = col;
    const date = ST.parse(d);
    if (!wide) h.append(el('span', null, date.toLocaleDateString(undefined, { weekday: 'narrow' })), el('b', null, String(date.getDate())));
    else if (date.getDay() === 1) h.append(el('span', null, date.toLocaleDateString(undefined, { month: 'short' })), el('b', null, String(date.getDate())));
    h.title = ST.fmt(d);
    return h;
  }

  function label(grid, row, cls, text) {
    const lab = el('div', 'tl-lab ' + cls);
    lab.style.gridRow = String(row);
    if (text) lab.textContent = text;
    grid.append(lab);
    return lab;
  }

  function span(start, end, o, days) {
    if (!ST.parse(start) || end < o.start || start > o.end) return null;
    const a = Math.max(0, ST.daysBetween(o.start, start));
    const b = Math.min(days - 1, Math.max(a, ST.daysBetween(o.start, end)));
    return { a, b };
  }
  const cols = (sp) => (sp.a + 2) + ' / ' + (sp.b + 3);

  function bandRow(grid, o, row, days) {
    label(grid, row, 'band-lab', 'Sprints');
    o.sprints.forEach((s) => {
      const sp = span(s.start, s.end, o, days);
      if (!sp) return;
      const b = el('button', 'tl-band', s.name);
      b.type = 'button';
      b.style.gridRow = String(row);
      b.style.gridColumn = cols(sp);
      b.title = s.name + ': ' + ST.fmt(s.start) + ' to ' + ST.fmt(s.end) + (s.goal ? '\n' + s.goal : '');
      b.addEventListener('click', () => o.onSprint(s));
      grid.append(b);
    });
  }

  function epicRow(grid, o, e, row, days) {
    const lab = label(grid, row, 'epic-lab');
    const sw = el('span', 'dot');
    sw.style.background = e.color;
    lab.append(sw, el('span', 't', e.title), el('span', 'n', e.pct + '%'));
    lab.addEventListener('click', () => o.onEpic(e));
    const sp = span(e.start, e.end, o, days);
    if (sp) {
      const b = el('button', 'tl-epic' + (e.late ? ' late-epic' : ''));
      b.type = 'button';
      b.style.setProperty('--ep', e.color);
      b.style.gridRow = String(row);
      b.style.gridColumn = cols(sp);
      const fill = el('span', 'fill');
      fill.style.width = e.pct + '%';
      b.append(fill);
      b.title = e.title + ': ' + e.pct + '%, ' + ST.fmt(e.start) + ' to ' + ST.fmt(e.end) + (e.due ? ', due ' + ST.fmt(e.due) : '') + (e.late ? ' (planned past the due date)' : '');
      b.addEventListener('click', () => o.onEpic(e));
      grid.append(b);
    }
    if (e.due && e.due >= o.start && e.due <= o.end) {
      const due = el('span', 'tl-due');
      due.style.setProperty('--ep', e.color);
      due.style.gridRow = String(row);
      due.style.gridColumn = String(ST.daysBetween(o.start, e.due) + 2);
      due.title = e.title + ' due ' + ST.fmt(e.due);
      grid.append(due);
    }
  }

  function milestoneRow(grid, o, ms, row) {
    label(grid, row, 'band-lab', 'Milestones');
    const sorted = ms.slice().sort((a, b) => a.date.localeCompare(b.date));
    sorted.forEach((m, i) => {
      const col = String(ST.daysBetween(o.start, m.date) + 2);
      const next = sorted[i + 1];
      const crowded = next && ST.daysBetween(m.date, next.date) < MS_LABEL_DAYS;
      const d = el('button', 'tl-ms ' + (m.kind || 'demo'));
      d.type = 'button';
      d.style.gridRow = String(row);
      d.style.gridColumn = col;
      d.title = m.title + ' (' + ST.labelOf(ST.MILESTONE_KINDS, m.kind) + ', ' + ST.fmt(m.date) + ')';
      d.setAttribute('aria-label', d.title);
      d.addEventListener('click', () => o.onMilestone(m));
      const lab = el('div', 'tl-ms-lab', m.title);
      lab.style.gridRow = String(row);
      const atEnd = ST.daysBetween(m.date, o.end) < MS_LABEL_DAYS;
      const startCol = Math.max(2, Number(col) - MS_LABEL_DAYS + 1);
      lab.style.gridColumn = atEnd ? startCol + ' / ' + col : col + ' / span ' + MS_LABEL_DAYS;
      if (atEnd) lab.classList.add('end');
      grid.append(d);
      if (!crowded) grid.append(lab);
    });
  }

  function featureRow(grid, o, f, row, days) {
    const lab = label(grid, row, '');
    lab.append(el('span', 'dot ' + f.status), el('span', 't', f.title));
    const conflicts = ST.depConflicts(f, o.all);
    if (conflicts.length) {
      const w = el('span', 'warn', '!');
      w.title = 'Starts before ' + conflicts.map((d) => d.title).join(', ') + ' is done';
      lab.append(w);
    }
    ST.flags(f).forEach((x) => { const s = el('span', x.cls, x.text); s.title = x.title; lab.append(s); });
    lab.append(el('span', 'owner ' + f.owner, ST.ownerLabel(f.owner)));
    lab.title = f.title + (f.summary ? '\n' + f.summary : '');
    lab.tabIndex = 0;
    lab.addEventListener('click', () => o.onOpen(f));
    lab.addEventListener('keydown', (e) => { if (e.key === 'Enter') o.onOpen(f); });
    const line = el('div', 'tl-row-line');
    line.style.gridRow = String(row);
    grid.append(line);

    if (f.baseStart && (f.baseStart !== f.start || f.baseEnd !== f.end)) {
      const bs = span(f.baseStart, f.baseEnd || f.baseStart, o, days);
      if (bs) {
        const base = el('div', 'tl-base');
        base.style.gridRow = String(row);
        base.style.gridColumn = cols(bs);
        base.title = 'Committed: ' + ST.fmt(f.baseStart) + ' to ' + ST.fmt(f.baseEnd);
        grid.append(base);
      }
    }
    const sp = span(f.start, ST.endOf(f), o, days);
    if (!sp) return;
    const seg = el('div', 'bar-seg ' + f.status + (ST.isOverdue(f) ? ' overdue' : '') + (o.fresh.has(f.id) ? ' fresh' : ''));
    seg.style.gridRow = String(row);
    seg.style.gridColumn = cols(sp);
    const color = o.colorOf ? o.colorOf(f) : '';
    if (color) seg.style.setProperty('--c', color);
    seg.tabIndex = 0;
    seg.setAttribute('role', 'button');
    const slip = ST.slipDays(f);
    seg.title = f.title + '\n' + ST.labelOf(ST.STATUSES, f.status) + ', ' + ST.progressOf(f) + '%, ' + ST.estimateOf(f) + 'd estimate\n' + ST.fmt(f.start) + ' to ' + ST.fmt(ST.endOf(f))
      + (slip ? '\nMoved ' + slip + ' working days past the committed date' : '') + (ST.isOverdue(f) ? '\nOverdue' : '');
    const fill = el('span', 'fill');
    fill.style.width = ST.progressOf(f) + '%';
    seg.append(fill, el('span', 't', f.title), el('span', 'grip'));
    seg.addEventListener('keydown', (e) => { if (e.key === 'Enter') o.onOpen(f); });
    drag(seg, f, o, sp);
    grid.append(seg);
  }

  function drag(seg, f, o, sp) {
    seg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const resize = e.target.classList.contains('grip');
      const dayEl = seg.parentElement.querySelector('.tl-day');
      const colW = dayEl ? dayEl.getBoundingClientRect().width : 40;
      const x0 = e.clientX;
      let delta = 0;
      let moved = false;
      seg.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const dx = ev.clientX - x0;
        if (!moved && Math.abs(dx) < DRAG_SLOP_PX) return;
        moved = true;
        seg.classList.add('dragging');
        const d = Math.round(dx / colW);
        if (d === delta) return;
        delta = d;
        if (resize) seg.style.gridColumn = (sp.a + 2) + ' / ' + (Math.max(sp.a, sp.b + d) + 3);
        else seg.style.transform = 'translateX(' + (d * colW) + 'px)';
      };
      const up = () => {
        seg.removeEventListener('pointermove', move);
        seg.removeEventListener('pointerup', up);
        seg.removeEventListener('pointercancel', up);
        seg.classList.remove('dragging');
        seg.style.transform = '';
        if (!moved) { o.onOpen(f); return; }
        if (!delta) return;
        const end = ST.endOf(f);
        if (resize) o.onMove(f, f.start, ST.addDays(end, Math.max(-ST.daysBetween(f.start, end), delta)));
        else o.onMove(f, ST.addDays(f.start, delta), ST.addDays(end, delta));
      };
      seg.addEventListener('pointermove', move);
      seg.addEventListener('pointerup', up);
      seg.addEventListener('pointercancel', up);
    });
  }
})();
