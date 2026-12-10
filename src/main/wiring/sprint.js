// The Sprint screen running itself (pages/sprint-track.js decides; this gathers
// and writes):
//
//   - Every few minutes, and soon after Claude ticks off a to-do, it looks at the
//     branches in your projects (commits not on the main line yet, merged or
//     not) and, when GitHub is connected, their pull requests. Items linked to a
//     branch move along; branches in no item are offered on the page.
//   - It keeps the page's `repos` key current, so "Let Claude build my sprint"
//     knows where your work is.
//   - The page asks for the morning update by writing `autoRequest`; this
//     proposes the routine (you confirm it in Shellby, as any routine).
//
// Plain git and one GitHub call per repo: no Claude, no usage.
'use strict';
const { BUILTINS } = require('../pages/builtin');
const track = require('../pages/sprint-track');
const branches = require('../projects/branches');
const { git } = require('../leaving');
const { headBranch } = require('../gitinfo');
const worktrees = require('../worktrees');
const crabtools = require('../crabtools');
const { parseSchedule } = require('../selfaware');

const ID = 'sprint';
const POLL_MS = 10 * 60 * 1000;
const FIRST_MS = 30 * 1000;
const SOON_MS = 20 * 1000;      // after a to-do moves: once Claude's burst of ticks settles
const RECENT_DAYS = 30;         // branches touched this recently are looked at
const MAX_REPOS = 15;
const MAX_BRANCHES = 25;        // per repo, newest first
const MAX_TODO_BRANCHES = 50;
const MAX_CI_CALLS = 10;         // check runs looked up per pass
const DAY = 24 * 60 * 60 * 1000;
const WHO = { kind: 'pc', name: 'Shellby' };
const MORNING = 'weekly mon,tue,wed,thu,fri 08:45';

const lines = out => String(out || '').split('\n').map(l => l.replace(/\r$/, '')).filter(Boolean);
const isoDay = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** One repo's recent branches -> [{ branch, repo, root, at, ahead, merged }]. */
async function branchFacts(repo, { run = git, now = Date.now() } = {}) {
  const out = await run(['-C', repo.root, 'for-each-ref', '--sort=-committerdate', '--format=%(refname:short)%00%(committerdate:unix)', 'refs/heads']);
  if (out === null) return [];
  const landing = await branches.landingOf(repo.root, run);
  // No remote: the local main line, so a repo you never pushed still counts its branches.
  let main = landing ? landing.replace(/^[^/]+\//, '') : null;
  if (!landing) {
    for (const b of ['main', 'master']) if (await run(['-C', repo.root, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`]) !== null) { main = b; break; }
  }
  const list = lines(out).map(l => { const [name, unix] = l.split('\0'); return { name, at: Number(unix) * 1000 || 0 }; })
    .filter(b => branches.REF.test(b.name) && b.name !== main && !['main', 'master', 'HEAD'].includes(b.name) && now - b.at < RECENT_DAYS * DAY)
    .slice(0, MAX_BRANCHES);
  const facts = [];
  for (const b of list) {
    const base = landing || main;
    const n = base ? await run(['-C', repo.root, 'rev-list', '--count', `${base}..refs/heads/${b.name}`]) : null;
    const ahead = n === null ? 0 : Number(n.trim()) || 0;
    const w = landing ? await branches.weigh(repo.root, b.name, landing, run) : null;
    facts.push({ branch: b.name, repo: repo.remote || repo.name, root: repo.root, at: b.at, ahead, merged: !!w?.merged });
  }
  return facts;
}

/** A GitHub repo's recent pull requests by branch -> Map(branch -> pr). */
async function pullsOf(gh, remote) {
  if (!gh || !/^[\w.-]+\/[\w.-]+$/.test(remote || '')) return new Map();
  try {
    const list = await gh.get(`/repos/${remote}/pulls?state=all&sort=updated&direction=desc&per_page=50`);
    const map = new Map();
    for (const p of Array.isArray(list) ? list : []) {
      // Only the repo's own branches: anyone can open a PR from a fork's branch
      // named like yours, and it mustn't move your items or mark them merged.
      if (String(p?.head?.repo?.full_name || '').toLowerCase() !== remote.toLowerCase()) continue;
      const pr = track.prOf(p);
      if (pr?.branch && !map.has(pr.branch.toLowerCase())) map.set(pr.branch.toLowerCase(), pr);
    }
    return map;
  } catch { return new Map(); } // offline, rate limited, no access: the next poll tries again
}

/** d: what main shares. */
function wireSprint(d) {
  /** branch (lowercase) -> { done, total, at }: Claude's to-do list in a conversation on that branch */
  const todos = new Map();
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let soon;
  let running = false;
  let again = false;

  const store = () => d.pages?.store?.();
  const on = () => !d.config.get('crabOnly') && d.config.get('pagesOff') !== true && !!store()?.known(ID) && BUILTINS.includes(ID);

  /** settings: the page's. Repos you excluded are left out; CI and releases only for items that need them. */
  async function gather(settings = {}, features = []) {
    const skip = new Set((Array.isArray(settings.excludeRepos) ? settings.excludeRepos : []).map(x => String(x).toLowerCase()));
    const all = (await d.projects?.localRepos?.().catch(() => []) || []).slice(0, MAX_REPOS);
    const repos = all.filter(r => !skip.has(String(r.name).toLowerCase()) && !skip.has(String(r.remote || '').toLowerCase()));
    const gh = d.github?.signedIn ? d.github.gh() : null;
    const facts = {};
    for (const repo of repos) {
      const [list, prs] = await Promise.all([branchFacts(repo), pullsOf(gh, repo.remote)]);
      for (const f of list) facts[f.branch.toLowerCase()] = { ...f, pr: prs.get(f.branch.toLowerCase()) || null, todos: todos.get(f.branch.toLowerCase()) || null };
      // A PR whose branch is gone here (merged and deleted) still finishes its item.
      for (const [b, pr] of prs) if (!facts[b]) facts[b] = { branch: pr.branch, repo: repo.remote || repo.name, root: repo.root, remote: repo.remote, at: 0, ahead: 0, merged: pr.state === 'merged', pr, todos: todos.get(b) || null };
      for (const f of Object.values(facts)) if (f.root === repo.root) f.remote = repo.remote || '';
    }
    const linked = new Set(features.filter(f => f && f.branch && f.status !== 'done' && !f.autoOff).map(f => String(f.branch).toLowerCase()));
    let calls = 0;
    for (const [b, f] of Object.entries(facts)) {
      if (!linked.has(b)) continue;
      // The checks on its open pull request.
      if (gh && f.pr?.state === 'open' && f.pr.sha && f.remote && calls < MAX_CI_CALLS) {
        calls++;
        const res = await gh.get(`/repos/${f.remote}/commits/${f.pr.sha}/check-runs?per_page=50`).catch(() => null);
        if (res) f.ci = { state: track.ciOf(res) };
      }
      // Released: a tag already has the merge.
      if (settings.done === 'released' && f.pr?.state === 'merged' && f.pr.mergeSha) {
        const tags = await git(['-C', f.root, 'tag', '--contains', f.pr.mergeSha]);
        f.released = !!(tags && tags.trim());
      }
    }
    return { repos, facts, gh };
  }

  /** Pull requests waiting for your review, and open issues assigned to you (GitHub only). */
  async function asks(gh) {
    if (!gh) return null;
    const q = s => gh.get(`/search/issues?q=${encodeURIComponent(s)}&sort=created&order=asc&per_page=30`).then(r => track.searchItems(r)).catch(() => null);
    const [reviews, issues] = await Promise.all([q('is:pr is:open archived:false review-requested:@me'), q('is:issue is:open archived:false assignee:@me')]);
    return { reviews, issues };
  }

  async function run() {
    if (!on()) return;
    if (running) { again = true; return; }
    running = true;
    try {
      const s = store();
      const before = s.read(ID).values || {};
      const settings = before.settings && typeof before.settings === 'object' ? before.settings : {};
      const { repos, facts, gh } = await gather(settings, Array.isArray(before.features) ? before.features : []);
      const found = settings.autoTrack === false ? null : await asks(gh);
      // Read again: the page may have written while git and GitHub answered.
      const values = s.read(ID).values || {};
      const features = Array.isArray(values.features) ? values.features : [];
      const now = Date.now();
      const r = track.plan({ features, facts, dismissed: values.autoDismissed, settings, today: isoDay(now), now });
      const set = {};
      if (JSON.stringify(r.features) !== JSON.stringify(features)) set.features = r.features;
      if (JSON.stringify(r.suggestions) !== JSON.stringify(values.autoSuggest || [])) set.autoSuggest = r.suggestions;
      const repoList = repos.map(x => ({ name: x.name, remote: x.remote || '', root: x.root, branch: x.branch || '' }));
      if (JSON.stringify(repoList) !== JSON.stringify(values.repos || [])) set.repos = repoList;
      if (found?.reviews && JSON.stringify(found.reviews) !== JSON.stringify(values.reviews || [])) set.reviews = found.reviews;
      if (found?.issues) {
        // Issues already in the plan (by their link in "ticket") aren't offered again.
        const inPlan = new Set(features.map(f => String(f?.ticket || '')));
        const issues = found.issues.filter(i => !inPlan.has(i.url) && !inPlan.has(`${i.repo}#${i.number}`));
        if (JSON.stringify(issues) !== JSON.stringify(values.autoIssues || [])) set.autoIssues = issues;
      }
      set.autoSeenAt = new Date(now).toISOString();
      const ops = { set };
      if (r.changes.length) ops.append = { activity: r.changes.map((c, i) => ({ id: `auto-${now.toString(36)}-${i}`, at: new Date(now).toISOString(), by: 'auto', text: c.text, item: c.id, undo: c.undo })) };
      const w = d.pages.write(ID, ops, WHO, { quiet: true });
      if (!w.ok) d.log?.warn?.('sprint: the update failed', w.error);
    } catch (e) {
      d.log?.warn?.('sprint: looking at branches failed', e?.message);
    } finally {
      running = false;
      if (again) { again = false; runSoon(); }
    }
  }

  function runSoon(ms = SOON_MS) {
    clearTimeout(soon);
    soon = setTimeout(run, ms);
  }

  // On another computer the branch is asked over ssh: once a minute a folder, not on every to-do.
  const thereBranch = new Map(); // cwd -> { at, branch: Promise<string | null> }
  const THERE_BRANCH_MS = 60 * 1000;
  function branchThere(cwd) {
    const had = thereBranch.get(cwd);
    if (had && Date.now() - had.at < THERE_BRANCH_MS) return had.branch;
    const branch = worktrees.branchOf(cwd).catch(() => null);
    thereBranch.delete(cwd);
    thereBranch.set(cwd, { at: Date.now(), branch });
    if (thereBranch.size > MAX_TODO_BRANCHES) thereBranch.delete(thereBranch.keys().next().value);
    return branch;
  }

  function noteTodos(b, s, at) {
    if (!b || !s || !(s.total > 0)) return;
    // A slower look over ssh never puts back an older count over a newer one.
    if ((todos.get(b.toLowerCase())?.at || 0) > at) return;
    todos.delete(b.toLowerCase());
    todos.set(b.toLowerCase(), { done: Number(s.done) || 0, total: Number(s.total) || 0, at });
    if (todos.size > MAX_TODO_BRANCHES) todos.delete(todos.keys().next().value);
    if (on()) runSoon();
  }

  function onTodos(_tabId, s, tab) {
    const cwd = tab?.session?.cwd;
    if (!cwd) return;
    const at = Date.now();
    if (!worktrees.placeOf(cwd)) { noteTodos(headBranch(cwd), s, at); return; }
    // On another computer, git there says which branch (worktrees/git.js, over ssh).
    if (tab.worktree?.branch) { noteTodos(tab.worktree.branch, s, at); return; }
    branchThere(cwd).then(b => noteTodos(b, s, at), err => d.log?.info?.(`sprint: ${err.message}`));
  }

  /** The page asked for something only Shellby can do: { kind: 'morning' | 'now', at }. */
  async function onRequest(req) {
    d.pages.write(ID, { remove: ['autoRequest'] }, WHO, { quiet: true });
    if (req?.kind === 'now') return run();
    if (req?.kind !== 'morning' || !d.routineService) return;
    const st = store()?.read(ID).values?.settings || {};
    const p = crabtools.parseRequest({ action: 'add_routine', args: { name: 'Sprint morning update', prompt: morningPrompt(st.morningMode), schedule: parseSchedule(morningSchedule(st)) || parseSchedule(MORNING) } });
    if (!p.ok) { d.log?.warn?.('sprint: the morning routine', p.error); return; }
    const r = await d.routineService.proposeRoutine(p.intent.routine, { modelGiven: p.intent.modelGiven, catchUpGiven: p.intent.catchUpGiven });
    if (r?.ok === false) d.log?.warn?.('sprint: the morning routine', r.error);
  }

  function start() {
    d.manager?.on('todos', onTodos);
    d.pages?.onChanged?.(ev => {
      if (ev?.id !== ID || ev.kind !== 'data') return;
      const req = ev.change?.values?.autoRequest;
      if (req && ev.change.who?.kind !== 'pc') onRequest(req);
    });
    setTimeout(run, FIRST_MS);
    timer = setInterval(run, POLL_MS);
  }

  function stop() { clearInterval(timer); clearTimeout(soon); d.manager?.off?.('todos', onTodos); }

  return { sprint: { start, stop, run } };
}

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** The page's working days (0 = Sunday) and morning time -> "weekly mon,tue 08:45". */
function morningSchedule(st) {
  const days = (Array.isArray(st?.workDays) && st.workDays.length ? st.workDays : [1, 2, 3, 4, 5]).filter(n => Number.isInteger(n) && n >= 0 && n <= 6);
  const time = /^\d{2}:\d{2}$/.test(st?.morningTime || '') ? st.morningTime : '08:45';
  return `weekly ${(days.length ? days : [1, 2, 3, 4, 5]).map(n => DAY_NAMES[n]).join(',')} ${time}`;
}

/** What the morning routine asks Claude to do: short, and only to the Sprint page. mode 'read' only drafts the standup. */
function morningPrompt(mode = 'edit') {
  if (mode === 'read') {
    return [
      'Morning standup for my Sprint page in Shellby (page id "sprint"). Don’t change any code, and don’t change any work items.',
      '1. read_page sprint, and for each repo in its "repos" key look at what happened since the last working day (git log --since, open branches, PRs if gh is available).',
      '2. Set only the key "standup" to { at (ISO), yesterday: [..], today: [..], blockers: [..] }: one line each, in plain words for my manager.',
    ].join('\n');
  }
  return [
    'Morning update for my Sprint page in Shellby (page id "sprint"). Keep it short and only change the Sprint page.',
    '1. read_page sprint. Look at the current sprint (the one whose dates include today) and its items.',
    '2. For each repo in the page\'s "repos" key, look at what happened since the last working day: git log --since, open branches, PRs if gh is available. Don\'t change any code.',
    '3. Update items with write_page (edit features by id): progress, status if clearly changed, a blocker if something is stuck, and a slipReason when a due date has to move (move "end" too). Never move an item backwards that I set by hand, and never delete anything.',
    '4. Append one activity entry per change: { id, at (ISO), by: "claude", text, item }.',
    '5. Set the key "standup" to { at (ISO), yesterday: [..], today: [..], blockers: [..] }: one line each, in plain words for my manager.',
    'If nothing changed, just set "standup" and stop.',
  ].join('\n');
}

module.exports = { wireSprint, branchFacts, pullsOf, morningPrompt, morningSchedule, POLL_MS };
