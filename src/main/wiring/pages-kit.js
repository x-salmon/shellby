// Pages from the kit, and the pages Shellby fills by itself (docs/PAGES.md):
//
//   - makeKit: a checklist, table, board, log or notes page in one click (pages/kit.js)
//   - keep: Keep as a page, a reply in a chat as one of those
//   - record, onItem, routineRan, planApproved: what lands on Findings,
//     Routine runs and Decisions (pages/builtin.js FILLED) as it happens
//
// Split from wiring/pages.js, which hands over the store and its change events.
const crypto = require('crypto');
const path = require('path');
const format = require('../pages/format');
const checks = require('../pages/checks');
const kit = require('../pages/kit');
const { FILLED } = require('../pages/builtin');
const { LIMITS } = require('../pages/limits');

/**
 * d: what main shares. o: wiring/pages.js's own pieces: pages() (the store),
 * enabled(), changed(id, kind), writeData(id, ops, who, opts), allow(key, perMinute, now).
 */
function wirePagesKit(d, { pages, enabled, changed, writeData, allow }) {
  const YOU = { kind: 'you', name: '' };
  /**
   * A page from the kit (pages/kit.js), saved and running straight away: it
   * asks for nothing beyond its own data, so there's nothing to agree to.
   * o: { name?, columns?, data?, project?, description?, why? } -> { ok, id }
   */
  function makeKit(kind, o = {}) {
    if (!enabled()) return { ok: false, error: 'Pages are off.' };
    const p = kit.kitPage(kind, o);
    if (!p.ok) return p;
    const m = format.manifestOf(p.manifest, { strictData: true });
    if (!m.ok) return m;
    const c = checks.check(p.files, m.manifest.access);
    if (!c.ok) return { ok: false, error: c.errors[0] };
    const s = pages();
    const r = s.create(m.manifest, p.files, { who: YOU, why: format.line(o.why, LIMITS.WHY) || `A ${kit.KINDS[kind].label.toLowerCase()} from the kit`, data: p.data });
    if (!r.ok) return r;
    s.agree(r.id, s.state(r.id).version);
    s.seen(r.id);
    changed(r.id, 'list');
    return { ok: true, id: r.id };
  }

  /**
   * Keep as a page: a reply in a chat, as a table, a checklist or notes
   * (kit.fromMarkdown), tagged with its conversation's project. -> { ok, id, kind }
   */
  /** @param {string} markdown @param {{ tabId?: string | null }} [o] */
  function keep(markdown, { tabId } = {}) {
    if (!allow('keep', 10, Date.now())) return { ok: false, error: 'That kept a lot of pages just now. Give it a moment.' };
    const text = String(markdown || '');
    if (!kit.keepable(text)) return { ok: false, error: 'There\'s nothing in that reply to keep: it needs a table, a checklist or a write-up.' };
    const tab = tabId ? d.manager?.tabs?.get(tabId) : null;
    const from = kit.fromMarkdown(text, { title: tab?.title });
    const project = tab?.worktree?.originalCwd || tab?.session?.cwd || null;
    const r = makeKit(from.kind, {
      name: from.name, columns: from.columns, data: from.data, project,
      description: tab?.title ? `Kept from “${String(tab.title).slice(0, 80)}”.` : 'Kept from a chat.',
      why: 'Kept from a chat',
    });
    return r.ok ? { ...r, kind: from.kind } : r;
  }

  // ------------------------------------------------- pages Shellby fills
  // The Findings, Routine runs and Decisions pages (builtin.js FILLED): kit logs
  // that things land on as they happen. Quiet (no toast), and only while the page is on.
  const SHELLBY = { kind: 'pc', name: 'Shellby' };
  // A filled page keeps its newest entries: at most this many, in at most this much of its one key.
  const KEEP_ENTRIES = 300;
  const KEEP_BYTES = Math.floor(LIMITS.VALUE_BYTES * 0.9);
  const BODY_CHARS = 4000;
  const bytes = v => Buffer.byteLength(JSON.stringify(v));
  const projectOf = tab => path.basename(tab?.worktree?.originalCwd || tab?.session?.cwd || '') || '';
  /** entry: { title, body?, tag?, project?, who?, ok? } */
  function record(id, entry) {
    if (!enabled() || !Object.hasOwn(FILLED, id)) return;
    const s = pages();
    // Only Shellby's own page of that id: never a page of yours, or one from another PC, that took it.
    if (!s.known(id) || !s.state(id).builtin || !s.state(id).enabled) return;
    const e = {
      id: crypto.randomBytes(5).toString('hex'), at: Date.now(),
      title: format.line(entry.title, 200) || 'Untitled',
      ...(entry.body ? { body: String(entry.body).slice(0, BODY_CHARS) } : {}),
      ...(entry.tag ? { tag: format.line(entry.tag, 40) } : {}),
      ...(entry.project ? { project: format.line(entry.project, 80) } : {}),
      ...(entry.who ? { who: format.line(entry.who, 80) } : {}),
      ...(typeof entry.ok === 'boolean' ? { ok: entry.ok } : {}),
    };
    try {
      const cur = s.read(id, ['entries']).values?.entries;
      const list = Array.isArray(cur) ? cur : [];
      // Room for it: append, as anyone would. Full: the oldest make way, so new ones keep landing.
      /** @type {Record<string, any>} */
      let ops = { append: { entries: [e] } };
      if (list.length >= KEEP_ENTRIES || bytes(list) + bytes(e) > KEEP_BYTES) {
        const next = [...list.slice(-(KEEP_ENTRIES - 1)), e];
        while (next.length > 1 && bytes(next) > KEEP_BYTES) next.shift();
        ops = { set: { entries: next } };
      }
      const r = writeData(id, ops, SHELLBY, { quiet: true });
      if (!r.ok) d.log?.info?.(`pages: ${id}: ${r.error}`);
    } catch (err) { d.log?.info?.(`pages: ${id}: ${err.message}`); } // never in the way of the turn that set it off
  }

  // Helpers counted already: a run ends with more than one event.
  const recorded = new Set();
  /** wiring/sessions.js: every item of every tab. A helper that came back with a report goes on Findings. */
  function onItem(tabId, item, tab) {
    if (item?.kind !== 'task' || item.phase !== 'done' || !item.summary || !item.taskId) return;
    if (item.taskType && item.taskType !== 'local_agent') return; // a background command or a workflow isn't a helper's find
    if (item.status && item.status !== 'completed') return;
    if (recorded.has(item.taskId)) return;
    recorded.add(item.taskId);
    if (recorded.size > 500) recorded.delete(recorded.values().next().value);
    const t = tab?.session?.tasks?.get(item.taskId) || {};
    record('shellby-findings', {
      title: t.description || item.description || 'A helper reported back',
      body: item.summary,
      tag: t.subagentType || item.subagentType || '',
      project: projectOf(tab),
      who: String(tab?.title || '').slice(0, 80),
    });
  }

  /** wiring/timetrack.js: a routine's run ended. What it said last goes on Routine runs. */
  function routineRan(tab, item) {
    if (!tab || item?.interrupted) return;
    record('shellby-routines', {
      title: `${tab.title || 'A routine'}${item.ok ? '' : ': it hit a problem'}`,
      body: item.ok ? tab.lastReply || '' : item.trouble?.message || item.error || '',
      project: projectOf(tab),
      ok: !!item.ok,
    });
  }

  /** wiring/channels.js: you approved a plan. It goes on Decisions. */
  function planApproved(tabId, pending) {
    const tab = d.manager?.tabs?.get(tabId);
    const plan = String(pending?.plan ?? pending?.input?.plan ?? '');
    if (!plan.trim()) return;
    const heading = /^#{1,6}\s+(.+)$/m.exec(plan)?.[1];
    record('shellby-decisions', {
      title: pending?.planSummary || heading || tab?.title || 'A plan',
      body: plan,
      project: projectOf(tab),
      who: String(tab?.title || '').slice(0, 80),
    });
  }
  return { makeKit, keep, record, onItem, routineRan, planApproved };
}

module.exports = { wirePagesKit };
