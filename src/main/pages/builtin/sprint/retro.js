// Retro: what went well, what to improve and the actions, per sprint. Actions can become backlog items.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;
  const COLS = [
    { kind: 'well', label: 'Went well', ph: 'Something that worked…' },
    { kind: 'improve', label: 'To improve', ph: 'Something that got in the way…' },
    { kind: 'action', label: 'Actions', ph: 'What we\'ll do differently…' },
  ];

  ST.retroText = (sprint, retros) => {
    const out = ['## ' + sprint.name + ' retro'];
    COLS.forEach((c) => {
      const list = retros.filter((r) => r.kind === c.kind);
      if (!list.length) return;
      out.push('', '### ' + c.label);
      list.forEach((r) => out.push(c.kind === 'action' ? '- [' + (r.done ? 'x' : ' ') + '] ' + r.text : '- ' + r.text));
    });
    return out.join('\n');
  };

  ST.renderRetro = function (host, sprint, all, o) {
    if (!sprint) { host.append(ST.empty('No sprint picked', 'Pick a sprint above to hold its retro.')); return; }
    const retros = all.filter((r) => r.sprint === sprint.id);
    const top = el('div', 'toolbar');
    top.append(el('p', 'hint grow', o.facts));
    if (!sprint.closedAt) {
      const close = el('button', 'btn ghost small', 'Close ' + sprint.name + '…');
      close.type = 'button';
      close.addEventListener('click', () => o.onClose(sprint));
      top.append(close);
    }
    const copy = el('button', 'btn ghost small', 'Copy as Markdown');
    copy.type = 'button';
    copy.addEventListener('click', () => o.onCopy(ST.retroText(sprint, retros)));
    top.append(copy);
    host.append(top);

    const open = all.filter((r) => r.kind === 'action' && !r.done && r.sprint !== sprint.id);
    if (open.length) host.append(el('p', 'note-line', open.length + ' action' + (open.length === 1 ? '' : 's') + ' still open from earlier retros: ' + open.map((r) => r.text).join('; ')));

    const cols = el('div', 'retro');
    COLS.forEach((c) => {
      const col = el('section', 'rcol ' + c.kind);
      col.append(el('p', 'label', c.label));
      const ul = el('ul');
      retros.filter((r) => r.kind === c.kind).forEach((r) => ul.append(row(r, c.kind, o)));
      col.append(ul);
      const form = el('form', 'radd');
      const input = el('input');
      input.placeholder = c.ph;
      input.maxLength = 200;
      input.setAttribute('aria-label', 'Add to ' + c.label);
      form.append(input);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        o.onAdd(sprint, c.kind, text);
      });
      col.append(form);
      cols.append(col);
    });
    host.append(cols);
  };

  function row(r, kind, o) {
    const li = el('li', r.done ? 'done' : '');
    if (kind === 'action') {
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !!r.done;
      box.setAttribute('aria-label', 'Done: ' + r.text);
      box.addEventListener('change', () => o.onToggle(r));
      li.append(box);
    }
    li.append(el('span', 't', r.text));
    if (kind === 'action' && !r.done) {
      const b = el('button', 'link', '→ backlog');
      b.type = 'button';
      b.title = 'Make this a backlog item';
      b.addEventListener('click', () => o.onToBacklog(r));
      li.append(b);
    }
    const x = el('button', 'x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove');
    x.addEventListener('click', () => o.onRemove(r));
    li.append(x);
    return li;
  }
})();
