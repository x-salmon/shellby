// The backlog (work with no sprint) and the quick-add bar used here and on the Work tab.
(function () {
  'use strict';
  const ST = window.ST;
  const el = ST.el;

  /** One line, shorthand allowed; Enter adds it. */
  ST.quickAdd = function (host, placeholder, onAdd) {
    const form = el('form', 'quick');
    const input = el('input');
    input.type = 'text';
    input.placeholder = placeholder;
    input.maxLength = 200;
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Quick add');
    const hint = el('span', 'quick-hint', ST.SHORTHAND_HINT);
    hint.title = '#type  !priority  2d estimate  @me/@claude  ^epic  >due (fri, tomorrow, +3d, 2026-12-18)';
    const btn = el('button', 'btn small', 'Add');
    btn.type = 'submit';
    form.append(input, hint, btn);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      onAdd(text);
      input.focus();
    });
    host.append(form);
    return input;
  };

  ST.renderBacklog = function (host, items, o) {
    ST.quickAdd(host, 'Add to the backlog…', o.onQuickAdd);
    const total = ST.round1(items.reduce((n, f) => n + ST.estimateOf(f), 0));
    const vel = ST.avgVelocity ? ST.avgVelocity(o.state) : 0;
    const top = el('div', 'toolbar');
    const facts = el('p', 'hint grow', items.length + ' items, ' + total + ' days of work'
      + (vel ? ', about ' + ST.round1(total / vel) + ' sprints at your pace (' + vel + 'd a sprint)' : ''));
    const imp = el('button', 'btn ghost small', 'Paste a list…');
    imp.type = 'button';
    imp.addEventListener('click', o.onImport);
    top.append(facts, imp);
    host.append(top);
    if (!items.length) { host.append(ST.empty('The backlog is empty', 'Ideas and work for later land here. Add one above, paste a list, or ask Claude to fill it from your repos and issues.')); return; }

    const targets = o.sprints.filter((s) => !s.closedAt);
    const table = el('div', 'blist');
    items.slice().sort((a, b) => a.priority.localeCompare(b.priority) || a.title.localeCompare(b.title)).forEach((f) => {
      const row = el('div', 'brow' + (o.fresh.has(f.id) ? ' fresh' : ''));
      const main = el('button', 'brow-main');
      main.type = 'button';
      main.append(el('span', 'prio ' + f.priority, f.priority), el('span', 'kind ' + f.type, ST.labelOf(ST.TYPES, f.type)), el('span', 't', f.title));
      const e = o.epicById(f.epic);
      if (e) { const chip = el('span', 'epic-chip', e.title); chip.style.setProperty('--ep', e.color); main.append(chip); }
      main.append(el('span', 'est', ST.estimateOf(f) ? ST.estimateOf(f) + 'd' : '–'), el('span', 'owner ' + f.owner, ST.ownerLabel(f.owner)));
      main.addEventListener('click', () => o.onOpen(f));
      const sel = el('select', 'move');
      sel.setAttribute('aria-label', 'Move ' + f.title + ' to a sprint');
      sel.append(new Option('Move to…', ''));
      targets.forEach((s) => sel.append(new Option(s.name, s.id)));
      sel.addEventListener('change', () => { if (sel.value) o.onAssign(f, sel.value); });
      row.append(main, sel);
      table.append(row);
    });
    host.append(table);
  };
})();
