// The Projects page's inbox: one list, across every repository, of what's
// waiting on you. Pull requests you've been asked to review, your own with
// something new said on them (both from github/ci.js, and the same for merge
// requests on GitLab from gitlab/watcher.js, through ci-hub.js), branches gone stale
// (branches.js) and copies Shellby made that nobody has gone back to.
//
// Only joins and words what's been read elsewhere. Pure.
const { caseKey } = require('./merge');
const { inside } = require('./insights');

const DAY = 24 * 60 * 60 * 1000;
const ABANDON_DAYS = 3;     // a copy whose conversation is closed and quiet this long
const MAX_EACH = 20;

/** The key a dismissal is filed under: it comes back if the thing moves (a new commit, more work). */
const branchId = (root, name, at) => `b:${caseKey(root)}|${name}|${at || 0}`;
const copyId = (path, at) => `c:${caseKey(path)}|${at || 0}`;

// The newest History entry that worked in this copy.
function sessionIn(sessions, path) {
  return sessions
    .filter(e => e && typeof e.id === 'string' && ((e.worktree?.path && caseKey(e.worktree.path) === caseKey(path)) || inside(e.cwd, path)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
}

/**
 * @typedef {{ key: string, repo: string, number: number, title: string, url: string, forge?: string, ref?: string, author?: string | null, updatedAt?: number | null, draft?: boolean,
 *   state?: string, reviewComments?: number, talk?: { unread: number, people?: string[], lastAt: number | null, verdict: string | null } | null }} InboxPr
 * @typedef {{ enabled?: boolean, githubEnabled?: boolean, error?: string | null, lastPollAt?: number | null, reviewsTotal?: number, reviews?: InboxPr[], prs?: InboxPr[],
 *   gitlab?: { enabled?: boolean, error?: string | null, lastPollAt?: number | null } }} CiView
 * @typedef {{ project: string, root: string,
 *   read: { branches?: Array<{ name: string, at: number | null, merged?: boolean, gone?: boolean, only?: number | null }>, copies?: Array<{ path: string, branch: string, at: number | null, merged: boolean, only: number }> } | null,
 *   git: { copyList?: Array<{ path: string, changed?: number }> } | null }} InboxRepo
 * @typedef {{ id?: unknown, title?: string, cwd?: string, updatedAt?: number, worktree?: { path?: string } | null }} InboxSession
 */

/**
 * Shellby's copies no open tab is in, with no commit and no conversation in
 * them for `days`, oldest first: the inbox's list (ABANDON_DAYS) and what
 * tidyCopies (projects/service.js) removes on its own (TIDY_DAYS). Every one,
 * not just the inbox's first MAX_EACH. A copy you kept stays off it until it moves.
 * @param {{ now?: number, repos?: InboxRepo[], sessions?: InboxSession[], open?: string[], dismissed?: Set<string>, days: number }} input
 */
function abandonedCopies({ now = Date.now(), repos = [], sessions = [], open = [], dismissed = new Set(), days }) {
  const copies = [];
  for (const r of repos) {
    const dirty = new Map((r.git?.copyList || []).map(w => [caseKey(w.path), w.changed || 0]));
    for (const c of r.read?.copies || []) {
      if (open.some(p => inside(p, c.path))) continue;
      const s = sessionIn(sessions, c.path);
      const lastAt = Math.max(c.at || 0, s?.updatedAt || 0) || null;
      if (!lastAt || now - lastAt < days * DAY) continue;
      const id = copyId(c.path, lastAt);
      if (dismissed.has(id)) continue;
      const changed = dirty.has(caseKey(c.path)) ? dirty.get(caseKey(c.path)) : null;
      copies.push({
        id, project: r.project, root: r.root, path: c.path, branch: c.branch, lastAt,
        changed, merged: c.merged, only: c.only,
        // Nothing would be lost: no uncommitted files, and every commit is somewhere else too.
        empty: changed === 0 && c.only === 0,
        sessionId: s?.id || null, title: s?.title || null,
      });
    }
  }
  return copies.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
}

/**
 * input: {
 *   now
 *   ci:        ciView(): prs with talk, reviews, reviewsTotal, error, enabled,
 *              githubEnabled, gitlab: { enabled, error, lastPollAt }
 *   repos:     [{ project, root, read: branches.read() | null, git: { copyList } | null }]
 *   sessions:  History's index
 *   open:      [folder] every open tab works in: a copy one of them is in isn't abandoned
 *   dismissed: Set of ids
 * }
 * @param {{ now?: number, ci?: CiView | null, repos?: InboxRepo[], sessions?: InboxSession[], open?: string[], dismissed?: Set<string> }} [input]
 */
function build({ now = Date.now(), ci: ciView = null, repos = [], sessions = [], open = [], dismissed = new Set() } = {}) {
  // Everything below that reads `ci` sits behind `on`, which is false when there is none.
  const ci = /** @type {CiView} */ (ciView || {});
  const on = !!ci?.enabled;
  const githubOn = on && (ci.githubEnabled ?? true);
  const gitlabOn = on && !!ci.gitlab?.enabled;
  // How each is named and which forge it's on: "owner/repo#12" on GitHub, "group/project!12" on GitLab.
  const named = p => ({ forge: p.forge || 'github', ref: p.ref || `${p.repo}#${p.number}` });
  const reviews = on ? (ci.reviews || []).map(r => ({
    key: r.key, repo: r.repo, number: r.number, title: r.title, url: r.url, ...named(r),
    author: r.author || null, updatedAt: r.updatedAt || null, draft: !!r.draft,
  })) : [];
  const talk = on ? (ci.prs || []).filter(/** @param {InboxPr} p @returns {p is InboxPr & { talk: NonNullable<InboxPr['talk']> }} */ p => (p.talk?.unread || 0) > 0).map(p => ({
    key: p.key, repo: p.repo, number: p.number, title: p.title, url: p.url, state: p.state, ...named(p),
    unread: p.talk.unread, people: p.talk.people || [], lastAt: p.talk.lastAt, verdict: p.talk.verdict,
    // GitLab says which threads are still open; GitHub's count includes resolved ones, so it isn't used.
    threads: p.forge === 'gitlab' ? p.reviewComments || 0 : 0,
  })).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)) : [];

  const branches = [];
  for (const r of repos) {
    for (const b of r.read?.branches || []) {
      const id = branchId(r.root, b.name, b.at);
      if (dismissed.has(id)) continue;
      branches.push({ id, project: r.project, root: r.root, name: b.name, at: b.at, merged: !!b.merged, gone: !!b.gone, only: b.only });
    }
  }
  branches.sort((a, b) => Number(b.merged) - Number(a.merged) || (a.at || 0) - (b.at || 0));
  const copies = abandonedCopies({ now, repos, sessions, open, dismissed, days: ABANDON_DAYS });

  const out = {
    github: { enabled: githubOn, error: githubOn ? ci.error || null : null, lastPollAt: on ? ci.lastPollAt || null : null },
    gitlab: { enabled: gitlabOn, error: gitlabOn ? ci.gitlab?.error || null : null, lastPollAt: gitlabOn ? ci.gitlab?.lastPollAt || null : null },
    reviews: reviews.slice(0, MAX_EACH),
    reviewsMore: on ? Math.max(0, (ci.reviewsTotal || 0) - reviews.length) : 0,
    talk: talk.slice(0, MAX_EACH),
    branches: branches.slice(0, MAX_EACH),
    branchesMore: Math.max(0, branches.length - MAX_EACH),
    copies: copies.slice(0, MAX_EACH),
  };
  out.total = out.reviews.length + out.reviewsMore + out.talk.length + branches.length + copies.length;
  return out;
}

module.exports = { build, abandonedCopies, branchId, copyId, ABANDON_DAYS };
