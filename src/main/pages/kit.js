// Pages made from the kit (page-side/kit.js): a checklist, a table, a board, a
// log or a note, with no code of their own beyond an index.html that names the
// view. They work on their first save because the view is Shellby's, written
// and tested once, and they carry a data shape so agents know what to write.
//
// Three places make them: a kit button on the shelf (one click, no Claude),
// "Keep as a page" on a reply in a chat (fromMarkdown picks the view and
// fills it from the reply), and the pages Shellby fills by itself (builtin.js).
// Pure: test/pages-kit.test.js.
const crypto = require('crypto');
const { LIMITS } = require('./limits');
const format = require('./format');
// Shared with the feed, which offers Keep as a page only on a reply that passes it.
const { keepable } = require('../../renderer/shared/keep-reply');

const MAX_COLUMNS = 12;
const MAX_ROWS = 500;
const MAX_NOTE = 200 * 1024;
const BOARD_COLUMNS = Object.freeze(['To do', 'Doing', 'Done']);

const ITEM = Object.freeze({ id: 'string', who: 'string', at: 'number' });

/** What each view is, as the shelf offers it and as page.json describes its data. */
const KINDS = Object.freeze({
  checklist: {
    key: 'items', icon: '☑️', label: 'Checklist', blurb: 'Tick things off; agents can add to it.',
    shape: () => ({ items: { type: 'list', item: { ...ITEM, text: 'string', done: 'boolean', note: 'string' }, about: 'One entry per item; done ticks it off. Append to add.' } }),
  },
  table: {
    key: 'rows', icon: '▦', label: 'Table', blurb: 'Rows you can sort and filter.',
    shape: columns => ({ rows: { type: 'list', item: { id: 'string', ...Object.fromEntries(columns.map(c => [c, 'any'])) }, about: `One object per row${columns.length ? `, with fields ${columns.join(', ')}` : ''}. Append to add.` } }),
  },
  board: {
    key: 'cards', icon: '🗂️', label: 'Board', blurb: 'Cards that move across columns.',
    shape: columns => ({ cards: { type: 'list', item: { ...ITEM, title: 'string', column: 'string', note: 'string' }, about: `Cards; column is one of ${columns.join(', ')}. Append to add, edit column to move.` } }),
  },
  log: {
    key: 'entries', icon: '📜', label: 'Log', blurb: 'Entries, newest first, that agents post to.',
    shape: () => ({ entries: { type: 'list', item: { ...ITEM, title: 'string', body: 'string', tag: 'string', project: 'string', ok: 'boolean' }, about: 'Oldest first (shown newest first). body is Markdown. Append to add.' } }),
  },
  note: {
    key: 'text', icon: '📝', label: 'Notes', blurb: 'A document in Markdown.',
    shape: () => ({ text: { type: 'string', about: 'The whole document, in Markdown.' } }),
  },
});

const ok = extra => ({ ok: true, ...extra });
const no = error => ({ ok: false, error });
const uid = () => crypto.randomBytes(5).toString('hex');

/** Text that's safe inside an HTML attribute or element, and can't look like a handler (no bare =). */
const attr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/=/g, '&#61;');

/** Column names that can be data fields: trimmed, unique, never empty. */
function columnsOf(raw) {
  const out = [];
  for (const [i, c] of (Array.isArray(raw) ? raw : []).entries()) {
    let name = plain(String(c ?? '')).slice(0, 60) || `Column ${i + 1}`;
    if (!format.isDataKey(name) || ['id', '__proto__', 'constructor', 'prototype'].includes(name)) name = `Column ${i + 1}`;
    while (out.includes(name)) name = `${name} 2`;
    out.push(name);
    if (out.length >= MAX_COLUMNS) break;
  }
  return out;
}

/** Markdown's emphasis and code marks off a short piece of text. */
function plain(s) {
  return String(s).replace(/\*\*|__|`/g, '').replace(/^\*(.*)\*$/, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
}

/**
 * A page made from the kit, ready for the store: { manifest, files, data }.
 * o: { name, description?, icon?, project?, columns?, data?, config? (more for the view: empty, add) }
 */
function kitPage(kind, o = {}) {
  const k = KINDS[kind];
  if (!k) return no(`There's no kit view called "${String(kind).slice(0, 30)}". There are: ${Object.keys(KINDS).join(', ')}.`);
  const name = format.line(o.name, LIMITS.NAME) || k.label;
  const columns = kind === 'table' ? columnsOf(o.columns) : kind === 'board' ? (columnsOf(o.columns).length ? columnsOf(o.columns) : [...BOARD_COLUMNS]) : [];
  const config = { key: k.key, ...(columns.length ? { columns } : {}), ...(o.config && typeof o.config === 'object' ? o.config : {}) };
  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${attr(name)}</title><link rel="stylesheet" href="kit.css"></head>`,
    `<body data-kit="${kind}" data-config="${attr(JSON.stringify(config))}">`,
    '<script src="shellby.js"></script><script src="kit.js"></script>',
    '</body></html>',
    '',
  ].join('\n');
  return ok({
    manifest: {
      name,
      description: format.line(o.description, LIMITS.DESCRIPTION) || k.blurb,
      icon: o.icon || k.icon,
      phone: true,
      project: typeof o.project === 'string' && o.project ? o.project : null,
      access: {},
      agents: 'any',
      data: k.shape(columns),
    },
    files: { 'index.html': html },
    data: o.data && typeof o.data === 'object' && !Array.isArray(o.data) ? o.data : null,
  });
}

// ------------------------------------------------------------ from a reply
const cellsOf = row => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
const isRule = row => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);
const TASK_RE = /^\s*[-*+]\s+\[( |x|X)\]\s+(.+)$/;

/** The first Markdown table outside code: { head, rows } or null. */
function firstTable(lines) {
  let inCode = false;
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { inCode = !inCode; continue; }
    if (inCode || !lines[i].includes('|') || !isRule(lines[i + 1])) continue;
    const head = cellsOf(lines[i]);
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].includes('|') && lines[j].trim(); j++) rows.push(cellsOf(lines[j]));
    if (head.length >= 1 && rows.length) return { head, rows };
  }
  return null;
}

/** A reply's title: its first heading, else what the caller suggests, else its first words. */
function titleOf(lines, fallback) {
  const h = lines.find(l => /^#{1,6}\s+\S/.test(l));
  if (h) return plain(h.replace(/^#{1,6}\s+/, '')).slice(0, LIMITS.NAME);
  const f = format.line(fallback, LIMITS.NAME);
  if (f) return f;
  const first = lines.find(l => l.trim() && !/^\s*(```|\|)/.test(l));
  return plain((first || 'Kept from a chat').replace(/^[-*+>#\d.)\s]+/, '')).slice(0, 40) || 'Kept from a chat';
}

/**
 * What a reply in a chat becomes as a page: its first table as a table, a task
 * list as a checklist, anything else as notes. -> { kind, name, columns?, data }
 * @param {string} markdown @param {{ title?: string }} [o]
 */
function fromMarkdown(markdown, { title } = {}) {
  const text = String(markdown || '').replace(/\r\n?/g, '\n').trim();
  const lines = text.split('\n');
  const name = titleOf(lines, title);
  const t = firstTable(lines);
  if (t) {
    const columns = columnsOf(t.head);
    const rows = t.rows.slice(0, MAX_ROWS).map(r => {
      const row = { id: uid() };
      columns.forEach((c, i) => { const v = (r[i] ?? '').trim(); if (v) row[c] = v; });
      return row;
    });
    return { kind: 'table', name, columns, data: { rows } };
  }
  const tasks = /** @type {RegExpExecArray[]} */ (lines.map(l => TASK_RE.exec(l)).filter(Boolean));
  if (tasks.length >= 2) {
    const at = Date.now();
    return { kind: 'checklist', name, data: { items: tasks.slice(0, MAX_ROWS).map(m => ({ id: uid(), text: plain(m[2]).slice(0, 500), done: m[1] !== ' ', at })) } };
  }
  return { kind: 'note', name, data: { text: text.slice(0, MAX_NOTE) } };
}

module.exports = { KINDS, BOARD_COLUMNS, kitPage, fromMarkdown, keepable, columnsOf };
