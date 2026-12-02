// A copy of the repo per tab (worktrees/index.js). A conversation in a git project
// starts in your checkout, and moves into a copy of its own the first time it
// goes to change something: a question makes no branch, and by then Claude
// knows enough to name one.
// Moved out of main.js.
const fs = require('fs');
const path = require('path');
const branch = require('../branch');
const changes = require('../changes');
const { installCopyDeps, depsSentence } = require('./copy-deps');
const worktrees = require('./index');

const NAME_THE_BRANCH = 'Not yet: before anything changes, Shellby moves this conversation into its own copy of the repository, on a new branch. '
  + 'Run no more tools this turn. Reply with one line, "Branch: <name>", where <name> is 2 to 5 lowercase words joined by hyphens that say what this work is, '
  + 'the first word its kind: feat, fix, perf, refactor, docs, test or chore '
  + '(for example "Branch: fix-login-redirect" or "Branch: feat-gitlab-merge-requests"). You will carry on from where you were, in the copy.';

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/**
 * d: what this needs from main, read when it's used.
 *   config, manager, history, remote: getters
 *   CAPTURE, log, isStr, worktreeHome, claudeConfigDir,
 *   routineTabs, queueTabs, queueWaits, turnStarts (the tab maps a closed copy leaves)
 */
function createCopies(d) {
  // The repository a tab's folder is in, or null when it shouldn't get a copy:
  // not a repo, or already one of our copies. A folder on another computer is
  // asked over ssh (its stand-in here has no files).
  async function repoOf(cwd) {
    const place = worktrees.placeOf(cwd);
    if (place) {
      if (place.copy) return null;
      const r = await worktrees.git(cwd, ['rev-parse', '--show-toplevel'], { timeout: 15000 });
      return r.ok && r.out.trim() ? cwd : null;
    }
    const root = await changes.rootOf(cwd);
    const home = path.resolve(d.worktreeHome()).toLowerCase() + path.sep;
    return root && !(path.resolve(root) + path.sep).toLowerCase().startsWith(home) ? root : null;
  }

  // Claude Code's record of the conversation, carried to where it resumes in the
  // copy: on this PC, or on the other computer the conversation runs on.
  function carry(sessionId, from, to) {
    const [a, b] = [worktrees.placeOf(from), worktrees.placeOf(to)];
    // The same remote service placeOf answered from (worktrees.setRemote): d has none.
    const there = worktrees.remote();
    if (a || b) return a && b && there ? there.carryTranscript(a.host, { sessionId, from: a.dir, to: b.dir }) : Promise.resolve(false);
    return worktrees.carryTranscript({ configDir: d.claudeConfigDir(), sessionId, from, to });
  }

  // Before each turn: while the tab has no copy, a hook on the tools that
  // change files sees each call first. The first real change is held back,
  // Claude is asked for a branch name, and when that turn ends moveIntoCopy
  // makes the copy, carries the conversation across and lets Claude carry on there.
  async function armCopy(tab) {
    // A branch (branch.js) already has its copy, but Claude remembers the
    // original's paths: the same hook keeps its changes out of them. Only while
    // that copy is the one it works in: once it's gone, so is the fence.
    if (tab.fence && tab.worktree && !d.CAPTURE && samePath(tab.fence.home || '', tab.worktree.path)) {
      tab.session.beforeWork = input => {
        const why = branch.fenceDenies(tab.fence, input.tool_name, input.tool_input);
        return why ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } } : {};
      };
      return;
    }
    if (!d.config.get('worktrees') || d.CAPTURE || tab.noCopy || tab.routineId || tab.workflowRunId || tab.worktree) {
      tab.session.beforeWork = null;
      return;
    }
    if (tab.session.beforeWork || tab.staysPut) return;
    // Not a repo, already one of our copies, or a conversation that has already
    // changed files here: it stays where it is. For good (staysPut): the tab's
    // folder doesn't change, so git and its History aren't asked again every turn.
    if (!await repoOf(tab.session.cwd)) { tab.staysPut = true; return; }
    if (tab.saved && d.history.load(tab.id).some(i => i.kind === 'changes')) { tab.staysPut = true; return; }
    tab.session.beforeWork = input => {
      if (tab.worktree || tab.noCopy || !d.config.get('worktrees')) return {};
      if (!worktrees.startsWork(input.tool_name, input.tool_input)) return {};
      tab.copyWanted = true;
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: NAME_THE_BRANCH } };
    };
  }

  /**
   * Another agent's conversation (Gemini CLI, OpenCode, Codex: harness/) can't
   * be stopped before its first edit the way Claude Code's is (no PreToolUse
   * hook), and its folder is fixed once its session starts. So with copies on,
   * it gets its copy before its first message instead: the same rules as
   * armCopy for which tabs get one, made up front.
   */
  async function copyFirst(tab) {
    if (tab.worktree || tab.staysPut || tab.noCopy || tab.routineId || tab.workflowRunId || d.CAPTURE || !d.config.get('worktrees')) return;
    // Its session began here: moving it would split it from what the agent remembers.
    if (tab.session.sessionId) { tab.staysPut = true; return; }
    const from = tab.session.cwd;
    if (!await repoOf(from)) { tab.staysPut = true; return; }
    const made = await worktrees.create(from, { home: d.worktreeHome(), title: tab.title });
    if (!d.manager.tabs.has(tab.id)) { if (made?.ok) worktrees.remove(made.worktree, { force: true }); return; }
    if (!made?.ok) {
      tab.noCopy = true;
      if (made?.detail) d.log.warn('worktree', made.detail);
      d.manager.note(tab.id, { kind: 'error', text: made?.detail || made?.error || '', trouble: { kind: 'no-copy', message: `${String(made?.error || "Couldn't make a copy").replace(/\.$/, '')}, so this conversation works in your checkout instead.`, action: null } });
      return;
    }
    const w = made.worktree;
    tab.worktree = w;
    tab.session.cwd = w.cwd;
    if (tab.saved) d.history.update(tab.id, { cwd: w.cwd, worktree: w });
    d.log.info(`worktree: ${w.branch} for ${path.basename(w.root)} (another agent, before its first message)`);
    d.manager.note(tab.id, { kind: 'moved', branch: w.branch, base: w.base, from, cwd: w.cwd, left: made.left?.from || null, stuck: made.stuck });
    d.manager.changed();
    const deps = worktrees.placeOf(w.path) ? { skipped: true } : await installCopyDeps(w);
    if (deps.error) d.log.info(`worktree: npm ci in the copy failed: ${deps.error}`);
  }

  async function moveIntoCopy(tab) {
    const { manager, history } = d;
    tab.copyWanted = false;
    const session = tab.session;
    const from = session.cwd;
    // Busy throughout, so a message typed meanwhile waits for the move.
    session.setBusy(true);
    const carryOn = text => {
      session.setBusy(false);
      if (!manager.tabs.has(tab.id)) return;
      try { session.send(text, manager.prepareTurn(tab)); } catch (err) { d.log.info(`worktree: ${err.message}`); }
    };
    // why: a sentence; detail: what git said, for Copy details and the log.
    const stayHere = (why, detail = '') => {
      tab.noCopy = true;
      if (detail) d.log.warn('worktree', detail);
      const message = `${why.replace(/\.$/, '')}, so this conversation works in your checkout instead.`;
      manager.note(tab.id, { kind: 'error', text: detail || why, trouble: { kind: 'no-copy', message, action: detail ? { id: 'copy', label: 'Copy details' } : null } });
      carryOn('Shellby could not make a copy, so this conversation stays in this folder. Carry on with what you were about to do, here.');
    };

    const named = worktrees.suggestedName(tab.lastReply);
    const made = await worktrees.create(from, { home: d.worktreeHome(), title: named || tab.title, named: !!named });
    if (!manager.tabs.has(tab.id)) { // closed while the copy was being made
      if (made?.ok) worktrees.remove(made.worktree, { force: true });
      return;
    }
    if (!made?.ok) return stayHere(made?.error || "Couldn't make a copy: this folder isn't in a git repository.", made?.detail);
    const w = made.worktree;
    await session.stop();
    if (!await carry(session.sessionId, from, w.cwd)) {
      await worktrees.remove(w, { force: true });
      return stayHere("Claude Code's record of this conversation couldn't be carried into the copy",
        `transcript ${session.sessionId || '(no session id)'}.jsonl not carried from ${from} to ${w.cwd}`);
    }
    tab.worktree = w;
    session.cwd = w.cwd;
    session.beforeWork = null;
    history.update(tab.id, { cwd: w.cwd, worktree: w });
    d.log.info(`worktree: ${w.branch} for ${path.basename(w.root)}`);
    // from / cwd: the trail (shared/trail.js) finds what was done before the move in the copy.
    // left / stuck: your checkout was on a finished branch (worktrees.create switched it to main, or couldn't).
    manager.note(tab.id, { kind: 'moved', branch: w.branch, base: w.base, from, cwd: w.cwd, left: made.left?.from || null, stuck: made.stuck });
    manager.changed();
    // Its packages, if your checkout has them (worktrees/copy-deps.js), so its tests run straight away.
    // On another computer the copy's packages are left for Claude to install there.
    const there = worktrees.placeOf(w.path);
    const deps = there ? { skipped: true } : await installCopyDeps(w);
    if (deps.error) d.log.info(`worktree: npm ci in the copy failed: ${deps.error}`);
    if (!manager.tabs.has(tab.id)) return; // closed while it installed
    const at = there ? `${there.dir} on ${there.host}` : w.path;
    const was = there ? worktrees.placeOf(w.root)?.dir || w.root : w.root;
    carryOn(`Shellby has moved this conversation into its own copy of the repository, at ${at}, on branch ${w.branch}, started from ${w.base} at its last commit. `
      + (made.left ? `(Your checkout was on ${made.left.from}, which is already all in ${made.left.to}, so Shellby switched it to ${made.left.to} first.) ` : '')
      + `Work there from now on: the project that was at ${was} is at ${there ? there.dir : w.path} in this copy, so use paths under it. `
      + depsSentence(deps, w)
      + 'Carry on with what you were about to do.');
  }

  // Done with the copy: the tab closes (its process has to be gone before
  // Windows lets the folder go), and its History entry points home again.
  async function retireWorktree(tabId, w, { force }) {
    d.remote?.settleTab(tabId);
    await d.manager.closeAndWait(tabId);
    d.routineTabs.delete(tabId);
    d.queueTabs.delete(tabId);
    d.queueWaits.get(tabId)?.({ ok: false, interrupted: true, closed: true });
    d.queueWaits.delete(tabId);
    d.turnStarts.delete(tabId);
    const removed = await worktrees.remove(w, { force });
    // Still there (Windows holding the folder, say): History keeps pointing at it, so it can be found again.
    if (!removed.ok) return removed;
    // The conversation was Claude's in the copy's folder, and can't be resumed
    // from another one: History keeps the transcript and starts afresh there.
    // The copy's diffs were snapshots in the repository's shared object store,
    // so they still read from your checkout once the folder is gone.
    const copies = (d.history.get(tabId)?.copies || []).filter(c => c.path !== w.path);
    // A branch's fence and note were about its copy (branch.js): with the copy
    // gone it works in your checkout like any conversation, so they go too.
    d.history.update(tabId, { cwd: w.originalCwd, worktree: null, claudeSessionId: null, fence: null, preamble: null, copies: [...copies, { path: w.path, root: w.root }] });
    return removed;
  }

  // What the renderer hands back about a diff block, and nothing else. It has to
  // be a change main reported in that tab's transcript (and, for one file's diff,
  // one of its files): the renderer can't point git at any repo or tree it likes.
  // A change made in a copy that has since been tidied away reads from the repo
  // the copy came from (retired: there's no copy left to undo it in).
  function changeRef(r) {
    const { history, isStr } = d;
    const tabId = isStr(r?.tabId) ? r.tabId : null;
    if (!tabId) return null;
    const reported = history.load(tabId).find(i => i.kind === 'changes' && i.root === r.root && i.before === r.before && i.after === r.after);
    if (!reported) return null;
    if (r.file != null && !reported.files?.some(f => f.path === r.file)) return null;
    const copy = !fs.existsSync(reported.root) && (history.get(tabId)?.copies || []).find(c => isStr(c?.path) && isStr(c?.root) && samePath(c.path, reported.root));
    return {
      tabId, root: copy ? copy.root : reported.root, before: reported.before, after: reported.after,
      // Cut down to this conversation's own files (changes.scope): its diff and Undo stay inside them.
      ...(reported.scoped && Array.isArray(reported.files) ? { paths: reported.files.map(f => f.path) } : {}),
      ...(copy ? { retired: true } : {}), ...(r.file != null ? { file: r.file, status: reported.files.find(f => f.path === r.file).status } : {}),
    };
  }

  return { armCopy, copyFirst, changeRef, moveIntoCopy, retireWorktree, carry };
}

module.exports = { createCopies, NAME_THE_BRANCH };
