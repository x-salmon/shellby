// A conversation's copy of the repository (worktrees/index.js): bringing it home or
// throwing it away, pushing the checkout with a secret scan first, and
// branching a conversation from any turn (branching.js).
// Kept out of main.js, which only wires it up.
const { ID, PATH, list, obj, opt, str, text } = require('../ipc-args');
const prReview = require('../github/pr-review');
const conflicts = require('../worktrees/conflicts');
const path = require('path');
const branching = require('../branching');
const changes = require('../changes');
const checks = require('../checks');
const confirm = require('../confirm');
const { createHomeLine } = require('../worktrees/home-line');
const { secretGate: gateSecrets } = require('../secret-gate');
const { MAX_TABS } = require('../sessions');
const ship = require('../ship');
const worktrees = require('../worktrees');

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 */
function registerRepoIpc(ipcMain, d) {
  // ---- a copy of the repo per tab
  // Only a copy in Shellby's own folder: a History entry edited by hand can't
  // point "Throw it away" at some other worktree of yours.
  const worktreeOf = tabId => {
    const w = d.isStr(tabId) ? d.manager.tabs.get(tabId)?.worktree : null;
    const home = path.resolve(d.worktreeHome()).toLowerCase() + path.sep;
    return w && typeof w.path === 'string' && path.resolve(w.path).toLowerCase().startsWith(home) ? w : null;
  };
  const retiring = new Set(); // tabs mid bring-home or throw-away: a double click is one
  // Merges into one checkout take turns, and clashes are sorted out in turn (worktrees/home-line.js).
  const line = createHomeLine({
    isOpen: id => d.manager.tabs.has(id),
    isBusy: id => d.manager.isBusy(id),
    send: (id, prompt) => {
      const turnId = d.manager.send(id, prompt, { kind: 'user', text: prompt });
      d.send(d.tabWindow?.(id) || d.panel, 'tab:sent', { tabId: id, item: { kind: 'user', text: prompt, attachments: [], turnId } });
    },
    bringHome: (id, opts) => bringTabHome(id, opts),
    caughtUp: w => worktrees.caughtUp(w),
    tell: e => d.send(d.panel, 'home:line', e),
    onPlaces: p => d.send(d.panel, 'home:places', p), // each tab's place in line, for its badge
    log: d.log,
  });
  d.homeTurnEnded = tabId => line.turnEnded(tabId); // wiring/timetrack.js onResult
  d.manager.on?.('tabs', summary => line.prune(new Set(summary.map(t => t.id))));
  // Another copy is merging into (or pushing from) this checkout: say why this one waits.
  const waitNote = (tabId, w) => { if (line.busy(w.root) && d.manager.tabs.has(tabId)) d.manager.note(tabId, { kind: 'home-wait', base: w.base }); };
  ipcMain.handle('home:places', () => line.places()); // a panel that reloaded asks
  ipcMain.handle('worktree:status', (_e, tabId) => {
    const w = worktreeOf(tabId);
    return w ? worktrees.status(w) : { ok: false, error: 'That conversation has no copy of its own.' };
  }, [ID]);
  // Bringing it home merges and keeps the conversation going in its copy, so
  // you can carry on and bring it home again. finish: also tidy the copy away
  // (the tab closes; the conversation stays in History).
  ipcMain.handle('worktree:home', (_e, tabId, opts) => bringTabHome(tabId, opts), [opt(ID), opt(obj())]);
  d.bringTabHome = bringTabHome; // the phone's Bring it home goes the same way (wiring/pocket.js)
  // Ship it: the copy's tests, then its branch pushed and a pull request opened (ship.js).
  ipcMain.handle('worktree:ship', async (_e, tabId, opts) => {
    if (retiring.has(tabId)) return { ok: false, error: 'Already on it.' };
    if (!d.isStr(tabId)) return { ok: false, error: 'That conversation has no copy of its own.' };
    retiring.add(tabId);
    try {
      const r = await ship.shipCopy(tabId, { draft: opts?.draft === true, force: opts?.force === true, pastReef: opts?.pastReef === true }, {
        worktreeOf,
        isBusy: id => d.manager.isBusy(id),
        canPr: () => (d.github?.can('claude') ? { ok: true }
          : { ok: false, github: true, error: 'Ship it needs “Let Claude tasks push code and open pull requests” on in Settings → GitHub.' }),
        status: w => worktrees.status(w),
        gate: (id, w, o) => d.gateHome(id, w, o),
        reefWarn: root => (d.reefWarn ? d.reefWarn(root) : Promise.resolve(null)), // the project's reef, when one is watched (wiring/reef.js)
        commit: w => worktrees.commitCopy(w, { trailer: d.crabTrailer() }),
        git: worktrees.git,
        openPr: req => d.openIssuePr(req),
        title: id => d.manager.tabs.get(id)?.title,
        reply: id => d.manager.tabs.get(id)?.lastReply,
        note: (id, item) => { if (d.manager.tabs.has(id)) d.manager.note(id, item); },
      });
      // The pull request it went to: where its line comments can be posted, and its threads read (pr-review.js).
      const tab = r.ok ? d.manager.tabs.get(tabId) : null;
      if (tab && Number.isInteger(r.number) && d.isStr(r.repo)) { tab.pr = { repo: r.repo, number: r.number, url: r.url || null }; d.manager.changed?.(); }
      return r;
    } finally {
      retiring.delete(tabId);
    }
  }, [ID, opt(obj())]);

  // What would clash bringing a copy home (worktrees/conflicts.js): read from git's object store
  // alone, so it never touches your checkout. Its own copy only, as Bring it home.
  ipcMain.handle('worktree:conflicts', async (_e, tabId) => {
    const w = worktreeOf(tabId);
    if (!w) return { ok: false, error: 'That conversation has no copy of its own.' };
    const r = await conflicts.clashOf(worktrees.git, w.root, w.base, w.branch);
    if (!r.ok || r.clean || !r.files) return r.ok ? { ...r, base: w.base, branch: w.branch } : r;
    const found = r.files;
    // The follow-ups for Claude, made here: each clash's own, and one for all of them.
    const files = found.map(f => ({ ...f, hunks: f.hunks.map((h, index) => ({ ...h, prompt: conflicts.resolvePrompt({ base: w.base, files: found, only: { path: f.path, index } }) })) }));
    return { ...r, files, base: w.base, branch: w.branch, prompt: conflicts.resolvePrompt({ base: w.base, files: found }) };
  }, [ID]);

  // ---- line comments and the pull request a copy shipped (github/pr-review.js). Only the one main
  // noted when it shipped: the panel never names a repository or a number.
  const prOf = tabId => {
    const pr = d.isStr(tabId) ? d.manager.tabs.get(tabId)?.pr : null;
    if (!pr) return { error: 'Ship it first: this conversation has no pull request yet.' };
    if (!d.github?.can('claude')) return { error: 'This needs “Let Claude tasks push code and open pull requests” on in Settings → GitHub.', github: true };
    return { pr };
  };
  const COMMENT = obj({ file: PATH, side: str({ max: 3, re: /^(new|old)$/ }), start: Number.isInteger, end: Number.isInteger, body: text(4000) });
  ipcMain.handle('pr:postReview', async (_e, tabId, comments, note) => {
    const { pr, error, github } = prOf(tabId);
    if (error) return { ok: false, error, github };
    // Where the copy stands: its HEAD, or null with uncommitted changes (their line numbers aren't the PR's).
    const w = worktreeOf(tabId);
    const [at, dirty] = w ? await Promise.all([worktrees.git(w.path, ['rev-parse', 'HEAD'], { timeout: 10000 }), worktrees.git(w.path, ['status', '--porcelain', '--untracked-files=no'], { timeout: 15000 })]) : [null, null];
    const head = at?.ok && dirty?.ok && !dirty.out.trim() ? at.out.trim() : null;
    return prReview.postReview(d.github.gh(), { repo: pr.repo, number: pr.number, comments, note: note || '', head });
  }, [ID, list(COMMENT, prReview.MAX_COMMENTS), opt(text(2000))]);
  ipcMain.handle('pr:pullThreads', async (_e, tabId) => {
    const { pr, error, github } = prOf(tabId);
    if (error) return { ok: false, error, github };
    return prReview.pullThreads(d.github.gh(), { repo: pr.repo, number: pr.number });
  }, [ID]);
  // Red checks: nothing merged, and what failed, for the panel to offer "anyway" or "fix them".
  const redResult = (gate, w) => ({
    ok: false, red: true, checks: gate.checks, fix: gate.fix, base: w.base, branch: w.branch,
    error: `${checks.redHeadline(gate.checks)} on this branch, so it stayed in its copy.`,
  });
  async function bringTabHome(tabId, opts) {
    let w = worktreeOf(tabId);
    if (!w) return { ok: false, error: 'That conversation has no copy of its own.' };
    if (d.manager.isBusy(tabId)) return { ok: false, error: 'Let him finish first.' };
    if (retiring.has(tabId)) return { ok: false, error: 'Already on it.' };
    retiring.add(tabId);
    try {
      // onto: your checkout moved to another branch; carry the copy's own commits there first.
      if (d.isStr(opts?.onto) && opts.onto !== w.base) {
        const moved = await line.turn(w.root, () => worktrees.moveBase(w, opts.onto));
        if (!moved.ok) return { ...moved, base: w.base };
        w = moved.worktree;
        const tab = d.manager.tabs.get(tabId);
        if (tab) tab.worktree = w;
        d.history.update(tabId, { worktree: w });
        d.manager.changed();
      }
      // The tests first, when you've asked for that (wiring/checks.js): red stops here, unless forced.
      const gate = await d.gateHome(tabId, w, { check: typeof opts?.check === 'boolean' ? opts.check : undefined, force: opts?.force === true });
      if (!gate.ok) return gate.red ? redResult(gate, w) : gate;
      if (d.manager.isBusy(tabId)) return { ok: false, error: 'He started on something new. Bring it home once he has finished.' };
      const green = gate.verdict?.status === 'pass' ? { green: true } : {};
      // Asked before "Brought home" goes in the conversation, which would count against it.
      const firstTry = !!d.surprises?.firstLanding(tabId, gate.verdict);
      waitNote(tabId, w);
      const landed = await line.turn(w.root, () => mergeTabHome(tabId, w, { green, firstTry, push: !!opts?.push }));
      // A push that fails leaves the merge where it is: the copy stays, so the
      // push can be tried again from the folder menu.
      if (!landed.ok || !opts?.finish || (landed.push && !landed.push.ok)) return landed;
      const removed = await d.retireWorktree(tabId, w, { force: false });
      // Home and the copy tidied away: that conversation's work is finished, so
      // History ticks it off. Throw away doesn't (discarded isn't done), and
      // giving it more work later puts it back (sessions.js).
      d.history.setDone(tabId, true);
      return { ...landed, kept: false, tidied: removed.ok };
    } finally {
      retiring.delete(tabId);
    }
  }
  // The merge and the push, on this checkout's turn (worktrees/home-line.js).
  async function mergeTabHome(tabId, w, { green, firstTry, push }) {
    // It waited its turn: he may have started on something since.
    if (d.manager.isBusy(tabId)) return { ok: false, error: 'He started on something new. Bring it home once he has finished.' };
    // Where the base was: the push sends this copy's work, and asks about anything older.
    const before = push ? await worktrees.tipOf(w.root, w.base) : null;
    const merged = { ...await worktrees.bringHome(w, { trailer: d.crabTrailer() }), ...green };
    d.bugdex?.homeResult(tabId, w, merged); // a clash is a Two-Headed Crab; home at last, it's caught
    if (!merged.ok) {
      // What git said goes in the conversation, where it can be read in full.
      if (merged.detail) d.manager.note(tabId, { kind: 'error', text: `${merged.error}\n\n${merged.detail}` });
      return { ...merged, base: w.base };
    }
    d.recordWork(w.originalCwd, { task: false });
    if (merged.merged) {
      d.manager.note(tabId, { kind: 'home', base: w.base, commits: merged.commits });
      d.noteWeek('home'); // the weekly card's "brought N branches home"
      d.questDone?.('home');
      // Home with its tests passing (not forced past red): Claude's work, landed and proven.
      if (green.green) d.awardXp('home', { project: path.basename(w.originalCwd || w.root || ''), label: `Brought ${w.branch} home green` });
      d.backlogHome?.(tabId); // a Next up task's work came home: offer to tick it off (wiring/backlog.js)
      if (firstTry) d.surprises.landed(tabId, { branch: w.branch, base: w.base });
    }
    d.refreshClashes?.(w.root); // its work is in the base now, so it clashes with nothing
    // And on to GitHub, still on this checkout's turn.
    const pushed = push ? await pushHome(w.root, { base: w.base, tabId, before }) : null;
    return { ...merged, base: w.base, kept: true, push: pushed };
  }

  // A copy that clashed with its base: line it up to sort that out and come
  // home, after the copies ahead of it (worktrees/home-line.js). opts: what Bring it home was asked for.
  ipcMain.handle('worktree:sort-out', (_e, tabId, opts) => {
    const w = worktreeOf(tabId);
    if (!w) return { ok: false, error: 'That conversation has no copy of its own.' };
    return line.sortOut(tabId, w, d.manager.tabs.get(tabId)?.title, { push: opts?.push === true, check: typeof opts?.check === 'boolean' ? opts.check : undefined });
  }, [ID, opt(obj())]);
  // Several at once (Bring all home's clashes), in the order given.
  ipcMain.handle('repo:sort-out', (_e, tabIds, opts) => {
    if (!Array.isArray(tabIds)) return { ok: false, error: 'Nothing to sort out.' };
    const lined = tabIds.slice(0, MAX_TABS).map(id => {
      const w = worktreeOf(id);
      return w ? line.sortOut(id, w, d.manager.tabs.get(id)?.title, { push: opts?.push === true }) : null;
    }).filter(r => r?.ok);
    return { ok: lined.length > 0, lined: lined.length, error: lined.length ? undefined : 'None of them is open.' };
  }, [list(ID), opt(obj())]);

  // ---- the repository as a whole: push it, and bring every copy home
  //
  // Both act on your checkout, so neither runs while a conversation is
  // working in it (a merge from the remote would land under its feet).
  const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const repoOf = async tabId => {
    const tab = d.isStr(tabId) ? d.manager.tabs.get(tabId) : null;
    if (tab?.worktree) return worktreeOf(tabId)?.root || null;
    const cwd = tab?.session?.cwd || d.config.get('cwd');
    // A folder on another computer: its stand-in, when git there says it's in a repository
    // (every git call on it goes over ssh, worktrees/git.js).
    if (worktrees.placeOf(cwd)) return (await worktrees.git(cwd, ['rev-parse', '--is-inside-work-tree'], { timeout: 15000 })).ok ? cwd : null;
    const root = await changes.rootOf(cwd);
    const home = path.resolve(d.worktreeHome()).toLowerCase() + path.sep;
    return root && !(path.resolve(root) + path.sep).toLowerCase().startsWith(home) ? root : null;
  };
  const busyInCheckout = root => [...d.manager.tabs.values()].some(t => !t.worktree && t.session?.busy && t.session.cwd
    && (path.resolve(t.session.cwd) + path.sep).toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep));
  // Every copy of this repository with a record Shellby trusts: open tabs (not
  // mid-turn, not mid bring-home) and conversations in History that still have one.
  const copiesOf = root => {
    const home = path.resolve(d.worktreeHome()).toLowerCase() + path.sep;
    const ours = w => w && typeof w.path === 'string' && typeof w.root === 'string'
      && path.resolve(w.path).toLowerCase().startsWith(home) && sameDir(w.root, root) && !worktrees.checkWorktree(w);
    const open = [...d.manager.tabs.entries()].filter(([, t]) => ours(t.worktree)).map(([id, t]) => ({ id, w: t.worktree, title: t.title, busy: !!t.session?.busy || retiring.has(id) }));
    const shut = d.history.list().filter(e => !d.manager.tabs.has(e.id) && ours(e.worktree)).map(e => ({ id: e.id, w: e.worktree, title: e.title, busy: false }));
    const seen = new Set();
    return [...open, ...shut].filter(c => !seen.has(c.w.branch) && seen.add(c.w.branch));
  };
  let repoBusy = false;
  // Before anything leaves the PC: what looks like a secret in the commits
  // this push would send (secret-gate.js), asked like every push Shellby makes.
  const secretGate = root => gateSecrets(d, root);

  // Bring it home and push is about that copy's work. When the branch already
  // had commits the remote doesn't, they'd go too (a push can't leave older
  // commits behind), so say which and let you choose.
  async function askOthers(r) {
    const { count, subjects } = r.others;
    const more = count - subjects.length;
    const response = await confirm.ask(d.panel, {
      ...d.dialogLook(), icon: '⇡',
      title: `Push ${count} more commit${count === 1 ? '' : 's'} too?`,
      message: `${r.branch} already had ${count === 1 ? 'a commit' : `${count} commits`} that ${count === 1 ? "isn't" : "aren't"} on ${r.remote} yet. Pushing now sends ${count === 1 ? 'it' : 'them'} along with this work.`,
      detail: subjects.join('\n') + (more > 0 ? `\n…and ${more} more` : ''),
      buttons: [{ label: 'Push all of it' }, { label: 'Not now' }], defaultId: 1, cancelId: 1,
    });
    return response === 0;
  }

  /**
   * @param {string} root  the checkout to push
   * @param {{ base?: string, tabId?: string, before?: string | null }} [opts]  the branch to push, the tab to note it in, and where the branch was before a copy came home
   */
  async function pushHome(root, { base, tabId, before = null } = {}) {
    if (busyInCheckout(root)) return { ok: false, error: 'A conversation is working in your checkout. Let it finish first.' };
    const stopped = await secretGate(root);
    if (stopped) return stopped;
    let r = await worktrees.pushBase(root, { base, before });
    if (r.others) {
      if (!(await askOthers(r))) return { ...r, error: `${r.error} It's all still on this PC: push from the folder menu when you're ready.` };
      r = await worktrees.pushBase(root, { base, before, others: true });
    }
    if (r.ok && r.pushed) {
      d.bugdex?.pushedClean(root);
      d.awardXp('ship', { project: path.basename(root) });
      d.shipped(root, 'ship');
      if (tabId) d.manager.note(tabId, { kind: 'pushed', branch: r.branch, remote: r.remote, commits: r.pushed, pulled: r.pulled });
    }
    if (!r.ok) {
      d.log.info(`push: ${r.error}`);
      // What a pre-push hook said goes in the conversation, where it can be read in full.
      if (r.detail && tabId) d.manager.note(tabId, { kind: 'error', text: `${r.error}

${r.detail}` });
    }
    return r;
  }

  ipcMain.handle('repo:status', async (_e, tabId, opts) => {
    const root = await repoOf(tabId);
    if (!root) return { ok: false, error: 'Not a git repository.' };
    const [s, copies] = await Promise.all([
      worktrees.remoteStatus(root, { fetch: !!opts?.fetch }),
      Promise.all(copiesOf(root).map(async c => ({ ...c, s: await worktrees.status(c.w) }))),
    ]);
    const waiting = copies.filter(c => c.s.ok && (c.s.ahead || c.s.uncommitted));
    const place = worktrees.placeOf(root);
    return { ...s, root, name: place ? path.posix.basename(place.dir) : path.basename(root), copies: waiting.length, copiesBusy: waiting.filter(c => c.busy).length };
  }, [opt(ID), opt(obj())]); // no tab: the folder Shellby is working in
  ipcMain.handle('repo:push', async (_e, tabId) => {
    const root = await repoOf(tabId);
    if (!root) return { ok: false, error: 'Not a git repository.' };
    if (repoBusy) return { ok: false, error: 'Already on it.' };
    repoBusy = true;
    try { return await line.turn(root, () => pushHome(root, { tabId })); } finally { repoBusy = false; }
  }, [opt(ID)]); // no tab: the folder Shellby is working in
  // Every copy with something to bring home gets its checks first, one at a
  // time (wiring/checks.js). Any red: nothing is merged, and the panel hears
  // which. -> { green: copies that passed, red: the result to return, or null }
  async function gateAll(list, opts) {
    const check = typeof opts?.check === 'boolean' ? opts.check : undefined;
    if (opts?.force === true || !(check ?? d.checksOn())) return { green: 0, red: null, firstTries: new Set() };
    const reds = [];
    const firstTries = new Set(); // copies green on their first try, asked before any of them is home
    let green = 0;
    for (const c of list) {
      const s = await worktrees.status(c.w);
      if (!s.ok || !(s.ahead || s.uncommitted)) continue;
      const gate = await d.gateHome(c.id, c.w, { check, force: false });
      // Started on something new while its tests ran: what was checked isn't what would merge.
      if (d.manager.isBusy(c.id)) return { green, red: { ok: false, error: `"${c.title || c.w.branch}" started on something new while its tests ran, so nothing was merged. Try again once it's finished.` } };
      if (gate.red) reds.push({ tabId: d.manager.tabs.has(c.id) ? c.id : null, title: c.title, branch: c.w.branch, checks: gate.checks, fix: gate.fix });
      else if (!gate.ok) return { green, red: { ok: false, error: gate.error } };
      else if (gate.verdict?.status === 'pass') {
        green++;
        if (d.surprises?.firstLanding(c.id, gate.verdict)) firstTries.add(c.w.branch);
      }
    }
    if (!reds.length) return { green, red: null, checked: true, firstTries };
    const first = reds[0];
    const error = reds.length === 1
      ? `${checks.redHeadline(first.checks)} on "${first.title || first.branch}", so nothing was merged.`
      : `The checks failed on ${reds.length} copies, so nothing was merged.`;
    return { green, red: { ok: false, red: true, reds, error } };
  }

  ipcMain.handle('repo:home-all', async (_e, tabId, opts) => {
    const root = await repoOf(tabId);
    if (!root) return { ok: false, error: 'Not a git repository.' };
    if (repoBusy) return { ok: false, error: 'Already on it.' };
    if (busyInCheckout(root)) return { ok: false, error: 'A conversation is working in your checkout. Let it finish first.' };
    const list = copiesOf(root).filter(c => !c.busy);
    const busy = copiesOf(root).length - list.length;
    repoBusy = true;
    for (const c of list) retiring.add(c.id);
    try {
      const gated = await gateAll(list, opts);
      if (gated.red) return gated.red;
      // ...or one checked earlier started on something while the others' tests ran.
      const moved = gated.checked && list.find(c => d.manager.isBusy(c.id));
      if (moved) return { ok: false, error: `"${moved.title || moved.w.branch}" started on something new while the tests ran, so nothing was merged. Try again once it's finished.` };
      return await line.turn(root, () => homeAll(root, list, busy, gated, opts, tabId));
    } finally {
      for (const c of list) retiring.delete(c.id);
      repoBusy = false;
    }
  }, [opt(ID), opt(obj())]);
  // The merges and the push, on this checkout's turn (worktrees/home-line.js).
  async function homeAll(root, list, busy, gated, opts, tabId) {
    const before = opts?.push ? await worktrees.tipOf(root, 'HEAD') : null;
    const r = await worktrees.bringAllHome(list.map(c => c.w), { trailer: d.crabTrailer() });
    for (const x of r.results) {
      const c = list.find(l => l.w.branch === x.branch);
      if (x.ok && x.merged && c && d.manager.tabs.has(c.id)) d.manager.note(c.id, { kind: 'home', base: c.w.base, commits: x.commits });
    }
    const merged = r.results.filter(x => x.ok && x.merged);
    if (merged.length) {
      d.recordWork(root, { task: false });
      d.noteWeek('home', null, merged.length);
      d.questDone?.('home');
      d.refreshClashes?.(root);
    }
    // One fanfare for the lot, in the first of them that's open.
    const clean = merged.map(x => list.find(c => c.w.branch === x.branch)).filter(c => c && gated.firstTries?.has(c.w.branch));
    if (clean.length) {
      const where = clean.find(c => d.manager.tabs.has(c.id)) || clean[0];
      d.surprises.landed(where.id, { branch: where.w.branch, base: where.w.base, copies: clean.length });
    }
    const clash = r.stopped ? list.find(c => c.w.branch === r.stopped) : null;
    const last = r.results.at(-1);
    const clashTab = clash && d.manager.tabs.has(clash.id) ? clash.id : null;
    if (clashTab && last.detail) d.manager.note(clashTab, { kind: 'error', text: `${last.error}\n\n${last.detail}` });
    // The ones that clashed were passed over: the panel offers to line them up to sort it out.
    const clashed = (r.clashed || []).map(b => list.find(c => c.w.branch === b)).filter(Boolean)
      .map(c => ({ branch: c.w.branch, title: c.title, base: c.w.base, tabId: d.manager.tabs.has(c.id) ? c.id : null }));
    const out = {
      ok: r.ok, root, busy,
      merged: merged.length, commits: merged.reduce((n, x) => n + x.commits, 0),
      skipped: r.results.filter(x => x.skipped).length,
      clashed,
      stopped: clash ? { branch: clash.w.branch, title: clash.title, tabId: clashTab, base: clash.w.base, error: last.error, conflict: !!last.conflict, fixable: !!last.fixable, root: last.root, detail: last.detail } : null,
      green: gated.green,
    };
    if (r.ok && opts?.push) out.push = await pushHome(root, { tabId, before });
    return out;
  }
  // Copies that changed the same files (wiring/clashes.js): what the panel shows on load.
  ipcMain.handle('clashes:list', () => d.clashesView());
  // Every conversation at once (wiring/lanes.js): the board, lining copies up, one answer for many prompts.
  ipcMain.handle('lanes:view', () => d.lanesView());
  ipcMain.handle('lanes:line-up', (_e, tabIds) => d.lineUpCopies(tabIds), [list(ID, 100)]);
  ipcMain.handle('lanes:answer', (_e, { key, decision } = {}) => d.answerPromptGroup(key, decision), [obj({ key: str({ max: 1000 }), decision: str({ max: 40 }) })]);
  ipcMain.handle('worktree:discard', async (_e, tabId) => {
    const w = worktreeOf(tabId);
    if (!w) return { ok: false, error: 'That conversation has no copy of its own.' };
    if (retiring.has(tabId)) return { ok: false, error: 'Already on it.' };
    retiring.add(tabId);
    try { return await d.retireWorktree(tabId, w, { force: true }); } finally { retiring.delete(tabId); }
  }, [ID]);

  // ---- branching a conversation from any turn (branching.js)
  let branchAsking = false; // one question at a time, so a flood of them can't be clicked through
  d.branchRun = branching.register({
    ipcMain, manager: d.manager, history: d.history, MAX_TABS, log: d.log, stat: d.stat, wake: d.wake, composePrompt: d.composePrompt, openTab: d.openTab, send: d.send,
    panel: () => d.panel, worktreeHome: d.worktreeHome, claudeConfigDir: d.claudeConfigDir,
    turnEnding: tabId => d.turnEnds.get(tabId) || Promise.resolve(),
    turnStart: tabId => d.turnStarts.get(tabId) || null,
    correctionFromTurns: d.correctionFromTurns, noteCorrection: d.noteCorrection, questDone: id => d.questDone?.(id),
    ask: async spec => {
      if (branchAsking) return null;
      branchAsking = true;
      try { return await confirm.ask(d.panel, { ...d.dialogLook(), ...spec }); } finally { branchAsking = false; }
    },
    bringHome: bringTabHome,
    retire: async (id, w, opts) => {
      if (retiring.has(id)) return { ok: false, error: 'Already on it.' };
      retiring.add(id);
      try { return await d.retireWorktree(id, w, opts); } finally { retiring.delete(id); }
    },
  }).run;
}

module.exports = { registerRepoIpc };
