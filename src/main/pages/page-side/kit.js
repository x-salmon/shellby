// kit.js: the views Shellby ships for pages, served to every page like
// shellby.js (pages/protocol.js). A page made from the kit (pages/kit.js) is an
// index.html that loads shellby.js, kit.css and this, and names its view on
// <body data-kit="checklist" data-config='{"key":"items"}'>. A page Claude
// writes by hand can use the same parts: kit.mount(el, 'table', { key: 'rows' }),
// kit.md(text) for Markdown as safe DOM.
//
// The views are written once and tested here, so a page built from them works
// on its first save: no page has to get list editing, agents' writes arriving
// or Markdown right on its own. Everything is built with textContent and
// createElement; nothing a page's data holds is ever parsed as HTML.
//
//   checklist  key (default "items"): [{ id, text, done, who, at, note }]
//   table      key ("rows"): [{ ...columns }], config.columns: ["Name", ...]
//   board      key ("cards"): [{ id, title, column, note, who, at }], config.columns
//   log        key ("entries"): [{ id, title, body, tag, project, who, at }], newest first
//   note       key ("text"): a Markdown string
'use strict';
/* global window, document, setTimeout, clearTimeout, Date, Math, JSON, Promise, Set, Array, Object, String, Number */
(function () {
  if (/** @type {any} */ (window).kit) return;
  const S = () => /** @type {any} */ (window).shellby;
  const LONG_BODY = 600;      // a log entry's body past this folds, with Show all
  const NEW_MS = 4000;         // how long something that just arrived stays marked
  const BOARD_COLUMNS = ['To do', 'Doing', 'Done'];

  // ------------------------------------------------------------ DOM helpers
  /** el('div', { class, text, on: { click } }, ...children): text only, never HTML. */
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') n.textContent = String(v);
      else if (k === 'class') n.className = String(v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else if (k === 'value') /** @type {any} */ (n).value = v;
      else if (k === 'checked') /** @type {any} */ (n).checked = !!v;
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c instanceof window.Node ? c : String(c));
    return n;
  }
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const str = v => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

  /** "4 min ago", "yesterday", "12 Mar". */
  function ago(at) {
    const t = Number(at);
    if (!Number.isFinite(t) || t <= 0) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const hr = Math.round(m / 60);
    if (hr < 24) return `${hr} h ago`;
    if (hr < 48) return 'yesterday';
    return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  // --------------------------------------------------------------- Markdown
  // Enough of it for what Claude writes: headings, lists (and task lists),
  // code blocks, quotes, tables, rules, **bold**, *italic*, `code`, links (shown
  // as text with their address, since a page can't open them).
  function inline(text) {
    const frag = document.createDocumentFragment();
    // A run this long is someone's data dump, not prose: shown as it is, so an unclosed [ or * can't stall the page.
    if (String(text).length > INLINE_MAX) { frag.append(String(text)); return frag; }
    const re = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\([^)\s]+\))/g;
    let at = 0;
    for (const m of String(text).matchAll(re)) {
      const i = /** @type {number} */ (m.index);
      if (i > at) frag.append(text.slice(at, i));
      const s = m[0];
      if (m[1]) frag.append(el('code', { text: s.slice(1, -1) }));
      else if (m[2]) frag.append(el('strong', {}, inline(s.slice(2, -2))));
      else if (m[3]) frag.append(el('em', {}, inline(s.slice(1, -1))));
      else {
        const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(s);
        frag.append(el('span', { class: 'k-link', title: lm ? lm[2] : '' , text: lm ? lm[1] : s }));
      }
      at = i + s.length;
    }
    if (at < text.length) frag.append(text.slice(at));
    return frag;
  }

  const cells = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  const isRule = row => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);

  const INLINE_MAX = 5000;
  const QUOTE_DEPTH = 5;

  /** Markdown as DOM, in a fragment. */
  function md(source, depth = 0) {
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    const out = document.createDocumentFragment();
    let i = 0;
    let para = [];
    const flush = () => { if (para.length) { out.append(el('p', {}, inline(para.join(' ')))); para = []; } };
    while (i < lines.length) {
      const line = lines[i];
      const fence = /^\s*(```|~~~)/.exec(line);
      if (fence) {
        flush();
        const body = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
        i++;
        out.append(el('pre', {}, el('code', { text: body.join('\n') })));
        continue;
      }
      if (!line.trim()) { flush(); i++; continue; }
      const head = /^(#{1,6})\s+(.*)$/.exec(line);
      if (head) { flush(); out.append(el(`h${Math.min(6, head[1].length + 1)}`, {}, inline(head[2]))); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.append(el('hr')); i++; continue; }
      if (line.includes('|') && i + 1 < lines.length && isRule(lines[i + 1])) {
        flush();
        const head2 = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
        out.append(el('div', { class: 'k-scroll' }, el('table', { class: 'k-table' },
          el('thead', {}, el('tr', {}, head2.map(c => el('th', {}, inline(c))))),
          el('tbody', {}, rows.map(r => el('tr', {}, head2.map((_, j) => el('td', {}, inline(r[j] || '')))))))));
        continue;
      }
      if (/^\s*>/.test(line)) {
        flush();
        const body = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.append(el('blockquote', {}, depth < QUOTE_DEPTH ? md(body.join('\n'), depth + 1) : el('p', { text: body.join('\n') })));
        continue;
      }
      const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (item) {
        flush();
        const ordered = /\d/.test(item[2]);
        const list = el(ordered ? 'ol' : 'ul');
        while (i < lines.length) {
          const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
          if (!m) {
            // A wrapped line carries on the last item; anything else ends the list.
            if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && list.lastChild) { list.lastChild.append(' ', inline(lines[i].trim())); i++; continue; }
            break;
          }
          const task = /^\[( |x|X)\]\s+(.*)$/.exec(m[3]);
          list.append(task
            ? el('li', { class: `k-task${task[1] === ' ' ? '' : ' done'}` }, el('span', { class: 'k-box', 'aria-hidden': 'true', text: task[1] === ' ' ? '' : '✓' }), inline(task[2]))
            : el('li', {}, inline(m[3])));
          i++;
        }
        out.append(list);
        continue;
      }
      para.push(line.trim());
      i++;
    }
    flush();
    return out;
  }

  // ------------------------------------------------------------------ theme
  const THEME = { bg: '--k-bg', panel: '--k-panel', text: '--k-text', muted: '--k-muted', accent: '--k-accent', good: '--k-good', warn: '--k-warn', line: '--k-line', font: '--k-font', mono: '--k-mono' };
  function applyTheme() {
    const t = S()?.theme || {};
    const root = document.documentElement;
    for (const [k, v] of Object.entries(THEME)) if (typeof t[k] === 'string' && t[k]) root.style.setProperty(v, t[k]);
  }
  window.addEventListener('shellby-theme', applyTheme);

  // ------------------------------------------------------------- data glue
  /**
   * Keep a view drawn from one key: draw(value) now, and again after any write
   * to it (yours, an agent's, another PC's). -> { value(), write(ops) }
   */
  function watch(key, draw, fallback) {
    let value = fallback;
    let seq = 0;
    const load = () => {
      const mine = ++seq;
      return S().data.get(key).then(v => { if (mine !== seq) return; value = v === null || v === undefined ? fallback : v; draw(value); })
        .catch(err => problem(err));
    };
    S().data.onChange(change => { if (!change || !Array.isArray(change.keys) || change.keys.includes(key)) load(); });
    load();
    return { value: () => value };
  }

  /** A write that failed says so on the page, instead of disappearing. */
  /** @type {HTMLElement | null} */
  let problemBox = null;
  /** @type {any} */
  let problemTimer = 0;
  function problem(err) {
    const text = String(err && err.message || err || 'That didn\'t save.');
    const box = problemBox || (problemBox = el('div', { class: 'k-problem', role: 'alert' }));
    if (!box.isConnected) document.body.append(box);
    box.textContent = text;
    box.hidden = false;
    clearTimeout(problemTimer);
    problemTimer = setTimeout(() => { box.hidden = true; }, 6000);
  }
  /** Run a data call; a refusal shows, never an unhandled rejection. */
  const save = p => Promise.resolve(p).catch(problem);

  /** Which field finds an item again for an edit: its id, else the field it's named by. */
  function whereOf(it, names) {
    if (it && it.id !== undefined && it.id !== null && it.id !== '') return { id: it.id };
    for (const n of names) if (it && typeof it[n] === 'string' && it[n]) return { [n]: it[n] };
    return null;
  }

  /** Items that weren't there last time, marked for a moment. */
  function freshness() {
    /** @type {Set<string> | null} */
    let seen = null;
    return list => {
      const keyOf = it => str(it && (it.id ?? JSON.stringify(it)));
      const now = new Set(list.map(keyOf));
      const before = seen;
      const fresh = before ? new Set([...now].filter(k => !before.has(k))) : new Set();
      seen = now;
      return it => fresh.has(keyOf(it));
    };
  }
  function markNew(node) {
    node.classList.add('k-new');
    setTimeout(() => node.classList.remove('k-new'), NEW_MS);
  }

  /** "who · 3 min ago" for an item, or nothing. */
  function meta(it) {
    const bits = [it && it.who ? str(it.who) : '', it && it.at ? ago(it.at) : ''].filter(Boolean);
    return bits.length ? el('span', { class: 'k-meta', text: bits.join(' · ') }) : null;
  }

  function header(title, ...extra) {
    return el('header', { class: 'k-head' }, el('h1', { text: title || document.title || 'Page' }), el('span', { class: 'k-grow' }), ...extra);
  }

  /** A text box with a button, for adding one thing. */
  function adder(placeholder, onAdd, label = 'Add') {
    const input = el('input', { class: 'k-input', type: 'text', placeholder, 'aria-label': placeholder, maxlength: '500' });
    const go = () => { const v = input.value.trim(); if (!v) return; input.value = ''; onAdd(v); input.focus(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    return el('div', { class: 'k-adder' }, input, el('button', { type: 'button', class: 'k-btn primary', text: label, on: { click: go } }));
  }

  /** A button that asks once more before it acts ("Clear 3 done" -> "Sure?"). */
  function twoStep(text, sure, act) {
    const b = el('button', { type: 'button', class: 'k-btn ghost', text });
    /** @type {any} */
    let armed = 0;
    b.addEventListener('click', () => {
      if (armed) { clearTimeout(armed); armed = 0; b.textContent = text; act(); return; }
      b.textContent = sure;
      armed = setTimeout(() => { armed = 0; b.textContent = text; }, 3000);
    });
    return b;
  }

  const empty = text => el('p', { class: 'k-empty', text });

  // -------------------------------------------------------------- the views
  function checklist(root, c) {
    const key = c.key || 'items';
    const count = el('span', { class: 'k-count' });
    const list = el('ul', { class: 'k-check', role: 'list' });
    const clear = el('span');
    const isNew = freshness();
    watch(key, draw, []);
    root.append(header(c.title, count, clear), adder('Add an item…', text => save(S().data.append(key, { id: uid(), text, done: false, who: 'You', at: Date.now() }))), list);
    function draw(items) {
      const all = Array.isArray(items) ? items.filter(it => it && typeof it === 'object') : [];
      const fresh = isNew(all);
      const done = all.filter(it => it.done === true).length;
      count.textContent = all.length ? `${done} of ${all.length} done` : '';
      clear.replaceChildren(done ? twoStep(`Clear ${done} done`, 'Clear them?', () => save(S().data.get(key).then(cur => S().data.set({ [key]: (Array.isArray(cur) ? cur : []).filter(it => !(it && it.done === true)) })))) : '');
      const order = [...all.filter(it => it.done !== true), ...all.filter(it => it.done === true)];
      list.replaceChildren(...order.map(it => {
        const where = whereOf(it, ['text', 'title']);
        const box = el('input', { type: 'checkbox', checked: it.done === true, 'aria-label': str(it.text || it.title) });
        box.addEventListener('change', () => { if (where) save(S().data.edit(key, where, { done: /** @type {any} */ (box).checked })); });
        const row = el('li', { class: `k-row${it.done === true ? ' done' : ''}` },
          el('label', { class: 'k-check-label' }, box, el('span', { class: 'k-check-text' }, inline(str(it.text || it.title)))),
          it.note ? el('div', { class: 'k-note' }, inline(str(it.note))) : null,
          meta(it),
          where ? el('button', { type: 'button', class: 'k-x', 'aria-label': `Remove ${str(it.text || it.title)}`, text: '×', on: { click: () => save(S().data.edit(key, where, null)) } }) : null);
        if (fresh(it)) markNew(row);
        return row;
      }));
      if (!all.length) list.append(empty('Nothing on the list yet. Add one above, or ask Claude to fill it.'));
    }
  }

  function table(root, c) {
    const key = c.key || 'rows';
    const fixed = Array.isArray(c.columns) ? c.columns.map(String).filter(Boolean) : null;
    let sortBy = null;
    let desc = false;
    let filter = '';
    let rows = [];
    const count = el('span', { class: 'k-count' });
    const search = el('input', { class: 'k-input k-search', type: 'search', placeholder: 'Filter…', 'aria-label': 'Filter the rows' });
    search.addEventListener('input', () => { filter = /** @type {any} */ (search).value.trim().toLowerCase(); draw(rows); });
    const box = el('div', { class: 'k-scroll' });
    const form = el('div', { class: 'k-form' });
    const isNew = freshness();
    watch(key, v => { rows = Array.isArray(v) ? v.filter(r => r && typeof r === 'object' && !Array.isArray(r)) : []; draw(rows); }, []);
    root.append(header(c.title, count, search), box, form);
    const columnsOf = list => fixed && fixed.length ? fixed : [...new Set(list.flatMap(r => Object.keys(r)).filter(k => k !== 'id'))].slice(0, 12);
    const num = v => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
    function draw(all) {
      const cols = columnsOf(all);
      const fresh = isNew(all);
      let shown = filter ? all.filter(r => cols.some(k => str(r[k]).toLowerCase().includes(filter))) : all.slice();
      const by = sortBy;
      if (by) {
        shown = shown.slice().sort((a, b) => {
          const x = num(a[by]); const y = num(b[by]);
          const d = x !== null && y !== null ? x - y : str(a[by]).localeCompare(str(b[by]), undefined, { numeric: true });
          return desc ? -d : d;
        });
      }
      count.textContent = all.length ? (filter ? `${shown.length} of ${all.length}` : `${all.length} ${all.length === 1 ? 'row' : 'rows'}`) : '';
      if (!all.length) { box.replaceChildren(empty('No rows yet. Add one below, or ask Claude to fill it.')); drawForm(cols); return; }
      const th = k => el('th', { scope: 'col', 'aria-sort': sortBy === k ? (desc ? 'descending' : 'ascending') : 'none' },
        el('button', { type: 'button', class: 'k-sort', text: `${k}${sortBy === k ? (desc ? ' ↓' : ' ↑') : ''}`, on: { click: () => { if (sortBy === k) desc = !desc; else { sortBy = k; desc = false; } draw(rows); } } }));
      box.replaceChildren(el('table', { class: 'k-table' },
        el('thead', {}, el('tr', {}, cols.map(th), el('th', { class: 'k-act' }))),
        el('tbody', {}, shown.map(r => {
          const where = whereOf(r, cols);
          const tr = el('tr', {}, cols.map(k => el('td', {}, inline(str(r[k])))),
            el('td', { class: 'k-act' }, where ? el('button', { type: 'button', class: 'k-x', 'aria-label': 'Remove this row', text: '×', on: { click: () => save(S().data.edit(key, where, null)) } }) : null));
          if (fresh(r)) markNew(tr);
          return tr;
        }))));
      drawForm(cols);
    }
    let formCols = '';
    function drawForm(cols) {
      if (!cols.length || cols.join('\u0001') === formCols) return;
      formCols = cols.join('\u0001');
      const inputs = cols.map(k => el('input', { class: 'k-input', type: 'text', placeholder: k, 'aria-label': k, maxlength: '500' }));
      const add = () => {
        const row = { id: uid() };
        cols.forEach((k, i) => { const v = /** @type {any} */ (inputs[i]).value.trim(); if (v) row[k] = num(v) !== null && /^-?\d/.test(v) ? num(v) : v; });
        if (Object.keys(row).length < 2) return;
        inputs.forEach(x => { /** @type {any} */ (x).value = ''; });
        save(S().data.append(key, row));
        /** @type {any} */ (inputs[0]).focus();
      };
      inputs.forEach(x => x.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }));
      form.replaceChildren(...inputs, el('button', { type: 'button', class: 'k-btn primary', text: 'Add row', on: { click: add } }));
    }
  }

  function board(root, c) {
    const key = c.key || 'cards';
    const columns = Array.isArray(c.columns) && c.columns.length ? c.columns.map(String).slice(0, 8) : BOARD_COLUMNS;
    const grid = el('div', { class: 'k-board' });
    const count = el('span', { class: 'k-count' });
    const isNew = freshness();
    watch(key, draw, []);
    root.append(header(c.title, count), adder(`Add a card to ${columns[0]}…`, title => save(S().data.append(key, { id: uid(), title, column: columns[0], who: 'You', at: Date.now() }))), grid);
    function draw(v) {
      const all = Array.isArray(v) ? v.filter(it => it && typeof it === 'object') : [];
      const fresh = isNew(all);
      count.textContent = all.length ? `${all.length} ${all.length === 1 ? 'card' : 'cards'}` : '';
      const colOf = it => (columns.includes(str(it.column)) ? str(it.column) : columns[0]);
      grid.replaceChildren(...columns.map((col, ci) => {
        const mine = all.filter(it => colOf(it) === col);
        return el('section', { class: 'k-col', 'aria-label': col },
          el('h2', {}, col, el('span', { class: 'k-count', text: mine.length ? String(mine.length) : '' })),
          ...mine.map(it => {
            const where = whereOf(it, ['title', 'text']);
            const move = to => () => { if (where) save(S().data.edit(key, where, { column: columns[to] })); };
            const card = el('article', { class: 'k-card' },
              el('div', { class: 'k-card-title' }, inline(str(it.title || it.text))),
              it.note ? el('div', { class: 'k-note' }, inline(str(it.note))) : null,
              el('div', { class: 'k-card-foot' }, meta(it), el('span', { class: 'k-grow' }),
                ci > 0 ? el('button', { type: 'button', class: 'k-mv', 'aria-label': `Move to ${columns[ci - 1]}`, title: `Move to ${columns[ci - 1]}`, text: '←', on: { click: move(ci - 1) } }) : null,
                ci < columns.length - 1 ? el('button', { type: 'button', class: 'k-mv', 'aria-label': `Move to ${columns[ci + 1]}`, title: `Move to ${columns[ci + 1]}`, text: '→', on: { click: move(ci + 1) } }) : null,
                where ? el('button', { type: 'button', class: 'k-x', 'aria-label': 'Remove this card', text: '×', on: { click: () => save(S().data.edit(key, where, null)) } }) : null));
            if (fresh(it)) markNew(card);
            return card;
          }),
          mine.length ? null : el('p', { class: 'k-empty small', text: 'Nothing here.' }));
      }));
    }
  }

  function log(root, c) {
    const key = c.key || 'entries';
    let entries = [];
    let filter = '';
    let tag = '';
    const open = new Set();
    const count = el('span', { class: 'k-count' });
    const search = el('input', { class: 'k-input k-search', type: 'search', placeholder: 'Find…', 'aria-label': 'Find an entry' });
    search.addEventListener('input', () => { filter = /** @type {any} */ (search).value.trim().toLowerCase(); draw(); });
    const chips = el('div', { class: 'k-chips', role: 'group', 'aria-label': 'Show only' });
    const list = el('div', { class: 'k-log' });
    const clear = el('span');
    const isNew = freshness();
    watch(key, v => { entries = Array.isArray(v) ? v.filter(e => e && typeof e === 'object') : []; draw(); }, []);
    root.append(header(c.title, count, search, clear), chips,
      c.add === false ? null : adder('Add a note…', title => save(S().data.append(key, { id: uid(), title, who: 'You', at: Date.now() }))), list);
    const labelOf = e => str(e.tag || e.project);
    function draw() {
      const fresh = isNew(entries);
      const labels = [...new Set(entries.flatMap(e => [str(e.tag), str(e.project)]).filter(Boolean))].slice(0, 12);
      if (tag && !labels.includes(tag)) tag = '';
      chips.replaceChildren(...(labels.length > 1 ? [['', 'All'], ...labels.map(l => [l, l])].map(([value, text]) =>
        el('button', { type: 'button', class: `k-chip${tag === value ? ' on' : ''}`, 'aria-pressed': String(tag === value), text, on: { click: () => { tag = value; draw(); } } })) : []));
      const shown = entries.slice().reverse().filter(e => (!tag || str(e.tag) === tag || str(e.project) === tag)
        && (!filter || `${str(e.title)} ${str(e.body)} ${labelOf(e)} ${str(e.who)}`.toLowerCase().includes(filter)));
      count.textContent = entries.length ? (shown.length === entries.length ? `${entries.length}` : `${shown.length} of ${entries.length}`) : '';
      clear.replaceChildren(entries.length ? twoStep('Clear all', 'Clear every entry?', () => { const was = new Set(entries.map(e => JSON.stringify(e))); save(S().data.get(key).then(cur => S().data.set({ [key]: (Array.isArray(cur) ? cur : []).filter(e => !was.has(JSON.stringify(e))) }))); }) : '');
      list.replaceChildren(...shown.map(e => {
        const body = str(e.body);
        const id = str(e.id ?? `${e.at}${e.title}`);
        const long = body.length > LONG_BODY && !open.has(id);
        const where = whereOf(e, ['title']);
        const item = el('article', { class: `k-entry${e.ok === false ? ' bad' : ''}` },
          el('div', { class: 'k-entry-head' },
            el('b', { class: 'k-entry-title' }, inline(str(e.title) || 'Untitled')),
            e.tag ? el('span', { class: 'k-tag', text: str(e.tag) }) : null,
            e.project ? el('span', { class: 'k-tag quiet', text: str(e.project) }) : null,
            el('span', { class: 'k-grow' }), meta(e),
            where ? el('button', { type: 'button', class: 'k-x', 'aria-label': 'Remove this entry', text: '×', on: { click: () => save(S().data.edit(key, where, null)) } }) : null),
          body ? el('div', { class: `k-md${long ? ' folded' : ''}` }, md(long ? `${body.slice(0, LONG_BODY)}…` : body)) : null,
          long ? el('button', { type: 'button', class: 'k-btn ghost small', text: 'Show all', on: { click: () => { open.add(id); draw(); } } }) : null);
        if (fresh(e)) markNew(item);
        return item;
      }));
      if (!shown.length) list.append(empty(entries.length ? 'Nothing matches.' : (c.empty || 'Nothing here yet.')));
    }
  }

  function note(root, c) {
    const key = c.key || 'text';
    let text = '';
    let editing = false;
    const body = el('div', { class: 'k-md k-doc' });
    const edit = el('button', { type: 'button', class: 'k-btn', text: 'Edit' });
    root.append(header(c.title, edit), body);
    watch(key, v => { text = typeof v === 'string' ? v : str(v); if (!editing) draw(); }, '');
    edit.addEventListener('click', () => { editing = !editing; draw(); });
    function draw() {
      edit.textContent = editing ? 'Cancel' : 'Edit';
      if (!editing) {
        body.replaceChildren(text.trim() ? md(text) : empty('Nothing written yet. Press Edit, or ask Claude to write it.'));
        return;
      }
      const area = el('textarea', { class: 'k-input k-area', 'aria-label': 'The text, in Markdown', spellcheck: 'true' });
      /** @type {any} */ (area).value = text;
      // Saved: back to reading it. Refused (too big, say): the editor and what you typed stay.
      const done = () => {
        const value = /** @type {any} */ (area).value;
        S().data.set({ [key]: value }).then(() => { editing = false; text = value; draw(); }, problem);
      };
      area.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); done(); } });
      body.replaceChildren(area, el('div', { class: 'k-row-end' }, el('span', { class: 'k-meta', text: 'Markdown. Ctrl+Enter saves.' }), el('span', { class: 'k-grow' }), el('button', { type: 'button', class: 'k-btn primary', text: 'Save', on: { click: done } })));
      /** @type {any} */ (area).focus();
    }
  }

  const VIEWS = { checklist, table, board, log, note };

  /** Put one view in el. -> el */
  function mount(root, kind, config) {
    const view = VIEWS[kind];
    if (!view) throw new Error(`kit: no view called "${kind}". There are: ${Object.keys(VIEWS).join(', ')}.`);
    if (!S()) throw new Error('kit: load shellby.js before kit.js.');
    root.classList.add('k-root', `k-view-${kind}`);
    view(root, config && typeof config === 'object' ? config : {});
    return root;
  }

  const kit = Object.freeze({ mount, md, el, ago, views: Object.freeze(Object.keys(VIEWS)) });
  Object.defineProperty(window, 'kit', { value: kit, writable: false, configurable: false });

  // A page made from the kit names its view on <body>.
  function auto() {
    applyTheme();
    const b = document.body;
    const kind = b && b.dataset.kit;
    if (!kind) return;
    let config;
    try { config = JSON.parse(b.dataset.config || '{}'); } catch { config = {}; }
    const main = el('main');
    b.append(main);
    mount(main, kind, config);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto, { once: true }); else auto();
})();
