// The Sprint screen keeping itself up to date: what Shellby already sees about
// your branches (commits, a pull request, Claude's to-do list on that branch)
// moves the sprint item linked to the branch along: In progress, In review,
// Done. Forward only, and only on new evidence: a status you set by hand stays
// until something new happens on the branch. Blocked and Done are never touched.
//
// Pure: no I/O, no clock (callers pass `today`). See test/sprint-track.test.js.
'use strict';

const LEVELS = Object.freeze(['planned', 'doing', 'review', 'done']);
const LEVEL = Object.freeze(Object.fromEntries(LEVELS.map((s, i) => [s, i])));
const SUGGEST_DAYS = 14;  // a branch worked on this recently, and in no item, is offered as one
const MAX_SUGGEST = 8;
const DAY = 24 * 60 * 60 * 1000;

const key = b => String(b || '').trim().toLowerCase();
const prNum = v => { const m = /(?:^#|\/pull\/)(\d{1,7})\b/.exec(String(v || '').trim()) || /^(\d{1,7})$/.exec(String(v || '').trim()); return m ? Number(m[1]) : null; };
const step5 = n => Math.max(0, Math.min(100, Math.round(n / 5) * 5));

/**
 * What a branch's facts prove about the work on it, 0-3 (planned..done), and why.
 * fact: { ahead, merged, pr: { number, state: 'open'|'merged'|'closed' } | null, todos: { done, total } | null }
 * worked: whether the item already had evidence of work (a branch merged before
 * anything was seen on it is just a fresh branch, not finished work).
 */
function evidence(fact, worked) {
  if (!fact) return { level: 0, why: '' };
  const pr = fact.pr;
  if (pr?.state === 'merged') return { level: 3, why: `PR #${pr.number} merged` };
  if (fact.merged && (worked || pr) && !(fact.ahead > 0)) return { level: 3, why: 'its branch was merged' };
  if (pr?.state === 'open') return { level: 2, why: `PR #${pr.number} opened` };
  if (fact.ahead > 0) return { level: 1, why: `${fact.ahead} ${fact.ahead === 1 ? 'commit' : 'commits'} on ${fact.branch || 'its branch'}` };
  if (fact.todos?.done > 0) return { level: 1, why: 'Claude started on it' };
  return { level: 0, why: '' };
}

/**
 * The changes facts make to the items.
 * features: the page's items; facts: { [lowercase branch]: fact } where fact also has
 * { branch, repo, at, ci: { state, since } | null, released }; dismissed: branches you said no to;
 * settings: the page's (autoTrack, done: 'merged' | 'released', ticketPattern);
 * today: 'YYYY-MM-DD'; now: ms (for "recent").
 * -> { features (the whole list, changed ones replaced), changes: [{ id, text, undo }], suggestions: [...] }
 * @param {{ features?: any[], facts?: Record<string, any>, dismissed?: string[], settings?: { autoTrack?: boolean, done?: string, ticketPattern?: string }, today: string, now: number }} o
 */
function plan({ features = [], facts = {}, dismissed = [], settings = {}, today, now }) {
  if (settings.autoTrack === false) return { features, changes: [], suggestions: [] };
  const byPr = new Map();
  for (const f of Object.values(facts)) if (f?.pr?.number) byPr.set(f.pr.number, f);
  const ticketRe = ticketPattern(settings.ticketPattern);
  const linked = new Set();
  const changes = [];
  const next = features.map(item => {
    if (!item || typeof item !== 'object') return item;
    let fact = facts[key(item.branch)] || null;
    const patch = {};
    // An item with only a PR number: link its branch from the PR.
    if (!fact && !item.branch && prNum(item.pr) && byPr.has(prNum(item.pr))) {
      fact = byPr.get(prNum(item.pr));
      patch.branch = fact.branch;
    }
    if (!fact) return item;
    linked.add(key(fact.branch));
    if (item.autoOff) return item; // you switched tracking off for this one
    const seen = Number(item.auto?.level) || 0;
    let ev = evidence(fact, seen >= 1 || LEVEL[item.status] >= 1);
    // "Done" means released here: merged work waits in review until a tag has it.
    if (ev.level === 3 && settings.done === 'released' && !fact.released) ev = { level: 2, why: `${ev.why}, waiting for a release` };
    const whys = [];
    if (fact.pr?.number && !prNum(item.pr)) patch.pr = `#${fact.pr.number}`;
    if (ticketRe && !item.ticket) { const m = ticketRe.exec(fact.branch); if (m) patch.ticket = m[0].toUpperCase(); }
    const frozen = item.status === 'blocked' || item.status === 'done';
    if (!frozen && ev.level > seen && ev.level > (LEVEL[item.status] ?? 0)) {
      patch.status = LEVELS[ev.level];
      whys.push(ev.why);
      if (ev.level === 3) { patch.progress = 100; patch.done_at = item.done_at || today; }
    }
    if (ev.level > seen) patch.auto = { level: ev.level, at: today };
    const t = fact.todos;
    const status = patch.status || item.status;
    if (t?.total > 0 && status !== 'done' && !frozen) {
      const p = Math.min(95, step5(t.done / t.total * 100));
      if (p > (Number(item.progress) || 0)) { patch.progress = p; if (!patch.status) whys.push(`Claude's to-do list is ${t.done} of ${t.total}`); }
    }
    // The checks on its pull request: shown on the item, and a failing build for a day puts it at risk.
    const ci = status === 'done' ? '' : (fact.ci?.state || '');
    if (ci !== (item.ci || '')) { patch.ci = ci; patch.ciSince = ci ? (item.ci === ci ? item.ciSince : today) : ''; }
    if (!Object.keys(patch).length) return item;
    const changed = { ...item, ...patch };
    if (whys.length) {
      changes.push({
        id: item.id,
        text: `“${item.title}” ${patch.status ? `is now ${label(patch.status)}` : `is ${changed.progress}% done`}: ${whys.join(', ')}`,
        // What Undo in the page puts back (auto.js).
        undo: { status: item.status, progress: Number(item.progress) || 0, done_at: item.done_at || '' },
      });
    }
    return changed;
  });
  const no = new Set((dismissed || []).map(key));
  const suggestions = Object.values(facts)
    .filter(f => f && f.ahead > 0 && !f.merged && f.pr?.state !== 'merged' && f.pr?.state !== 'closed'
      && !linked.has(key(f.branch)) && !no.has(key(f.branch)) && (!f.at || now - f.at < SUGGEST_DAYS * DAY))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, MAX_SUGGEST)
    .map(f => ({ branch: f.branch, repo: f.repo || '', at: f.at || 0, ahead: f.ahead, pr: f.pr?.number ? `#${f.pr.number}` : '', title: titleOf(f.branch) }));
  return { features: next, changes, suggestions };
}

// One alternative of the ticket setting: a prefix ("ENG", or [A-Z]+ for any
// letters), an optional - or _, then digits ("\d+", "[0-9]+", "\d{1,6}" or
// nothing). Never compiled as written: the setting is synced data, and a
// regex of its own choosing could stall the main process.
const TICKET_PART = /^(\[A-Z\]\+|\[A-Za-z\]\+|[A-Za-z][A-Za-z0-9]{0,15})(\\?[-_])?(\\d\+|\[0-9\]\+|\\d\{\d,?\d?\}|)$/;
const MAX_TICKET_PARTS = 5;

/**
 * The setting "ENG-\d+", "[A-Z]+-\d+" or "ENG-\d+|OPS-\d+" -> a RegExp Shellby
 * builds itself (no nested repetition), or null when empty or not that shape.
 */
function ticketPattern(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 60) return null;
  const parts = s.split('|');
  if (parts.length > MAX_TICKET_PARTS) return null;
  const built = [];
  for (const part of parts) {
    const m = TICKET_PART.exec(part.trim());
    if (!m) return null;
    const prefix = m[1].startsWith('[') ? '[A-Z]+' : m[1];
    const sep = m[2] ? `\\${m[2].slice(-1)}` : '';
    built.push(`${prefix}${sep}\\d+`);
  }
  return new RegExp(`(?<![A-Za-z0-9])(?:${built.join('|')})`, 'i');
}

/** GitHub's search results (issues or PRs) -> [{ repo, number, title, url, at }]. */
function searchItems(res, max = 30) {
  return (Array.isArray(res?.items) ? res.items : []).slice(0, max).map(i => ({
    repo: String(i.repository_url || '').split('/repos/')[1] || '',
    number: Number(i.number) || 0,
    title: String(i.title || '').slice(0, 200),
    url: String(i.html_url || ''),
    at: Date.parse(i.created_at) || 0,
  })).filter(i => i.number && i.repo);
}

/** A head commit's check runs -> 'failing' | 'pending' | 'passing' | ''. */
function ciOf(res) {
  const runs = Array.isArray(res?.check_runs) ? res.check_runs : [];
  if (!runs.length) return '';
  if (runs.some(r => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(r.conclusion))) return 'failing';
  if (runs.some(r => r.status !== 'completed')) return 'pending';
  return 'passing';
}

const LABELS = { planned: 'planned', doing: 'in progress', review: 'in review', done: 'done' };
const label = s => LABELS[s] || s;

/** "feat/retrieval-evals" -> "Retrieval evals": a starting title for an item made from a branch. */
function titleOf(branch) {
  const tail = (String(branch || '').split('/').pop() || '').replace(/^(feat|fix|chore|spike|bug|exp|eval|infra)[-_]/i, '').replace(/-[0-9a-f]{6}$/i, '');
  const words = tail.replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : String(branch || '');
}

/** A pull request from the GitHub API -> { number, state, url, branch }. */
function prOf(p) {
  if (!p || !Number.isInteger(p.number)) return null;
  const sha = v => (/^[0-9a-f]{40}$/.test(String(v || '')) ? String(v) : '');
  return { number: p.number, state: p.merged_at ? 'merged' : p.state === 'open' ? 'open' : 'closed', url: String(p.html_url || ''), branch: String(p.head?.ref || ''), sha: sha(p.head?.sha), mergeSha: sha(p.merge_commit_sha) };
}

module.exports = { plan, evidence, titleOf, prOf, prNum, ticketPattern, searchItems, ciOf, LEVELS, SUGGEST_DAYS };
