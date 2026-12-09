// The Board: a column per status. Drag a card to another column, or focus it and press Alt+Left/Right.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;

  ST.renderBoard = function (host, feats, o) {
    const board = el('div', 'board');
    ST.BOARD_ORDER.forEach((status) => {
      const list = feats.filter((f) => f.status === status)
        .sort((a, b) => a.priority.localeCompare(b.priority) || String(a.end).localeCompare(String(b.end)));
      const col = el('section', 'col ' + status);
      col.dataset.status = status;
      const est = ST.round1(list.reduce((n, f) => n + ST.estimateOf(f), 0));
      const h = el('div', 'col-h');
      h.append(el('span', 'dot ' + status), el('span', 'col-t', ST.labelOf(ST.STATUSES, status)), el('span', 'n', list.length + ' · ' + est + 'd'));
      const body = el('div', 'col-b');
      list.forEach((f) => body.append(card(f, o)));
      if (!list.length) body.append(el('p', 'col-empty', status === 'done' ? 'Drop finished work here' : 'Nothing here'));
      col.append(h, body);
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
      col.addEventListener('drop', (e) => {
        e.preventDefault();
        col.classList.remove('over');
        const id = e.dataTransfer.getData('text/plain');
        const f = feats.find((x) => x.id === id);
        if (f && f.status !== status) o.onStatus(f, status);
      });
      board.append(col);
    });
    host.append(board);
    host.append(el('p', 'drag-hint', 'Drag cards between columns, or focus one and press Alt+← / Alt+→.'));
  };

  function card(f, o) {
    const c = el('div', 'bcard' + (o.fresh.has(f.id) ? ' fresh' : '') + (ST.isOverdue(f) ? ' late-card' : ''));
    c.draggable = true;
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    const color = o.epicColor(f);
    if (color) c.style.setProperty('--ep', color);
    const h = el('div', 'h');
    h.append(el('span', 'kind ' + f.type, ST.labelOf(ST.TYPES, f.type)), el('span', 'prio ' + f.priority, f.priority));
    if (f.carried) h.append(el('span', 'carried', '↻' + f.carried));
    ST.flags(f).forEach((x) => { const s = el('span', x.cls, x.text); s.title = x.title; h.append(s); });
    c.append(h, el('span', 't', f.title));
    if (f.status === 'blocked' && f.blocker) c.append(el('span', 'blk', f.blocker));
    const ft = el('div', 'ft');
    if (f.start) ft.append(el('span', ST.isOverdue(f) ? 'late' : null, 'due ' + ST.fmtShort(ST.endOf(f))));
    ft.append(el('span', null, ST.estimateOf(f) + 'd'));
    if (f.status === 'doing' || f.status === 'review') ft.append(el('span', null, ST.progressOf(f) + '%'));
    ft.append(el('span', 'owner ' + f.owner, ST.ownerLabel(f.owner)));
    c.append(ft);
    c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', f.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
    c.addEventListener('dragend', () => c.classList.remove('dragging'));
    c.addEventListener('click', () => o.onOpen(f));
    c.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { o.onOpen(f); return; }
      if (!e.altKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
      e.preventDefault();
      const i = ST.BOARD_ORDER.indexOf(f.status) + (e.key === 'ArrowRight' ? 1 : -1);
      if (i >= 0 && i < ST.BOARD_ORDER.length) o.onStatus(f, ST.BOARD_ORDER[i]);
    });
    return c;
  }
})();
