// The file viewer's channels (viewer.js): open a handle on a conversation's
// folder, or on a worktree of a project the Project page showed (or a place picked from its header's menu), then read
// inside it. Read-only. Kept out of main.js, which only wires it up.
const { ID, PATH, obj, opt, str } = require('../ipc-args');

const nat = v => Number.isInteger(v) && v >= 0 && v <= 10_000_000;
const HUNK_HEADER = str({ max: 2000, re: /^@@ / });
const changes = require('../changes');
const fileIndex = require('../fileindex');
const leaving = require('../leaving');
const branchSwitch = require('../branch-switch');
const { createViewer, locate, branchOf, sameDir, writeWatch } = require('../viewer');
const risk = require('../risk');

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps); this sets d.viewerNudge and d.viewerWrites
 */
function registerViewerIpc(ipcMain, d) {
  const viewer = createViewer();
  // A conversation's folder, when it's one on this PC (a remote tab's is only a stand-in).
  const folderOf = tabId => {
    const tab = d.isStr(tabId) ? d.manager.tabs.get(tabId) : null;
    if (!tab) return { error: 'That conversation is closed.' };
    const cwd = tab.session?.cwd;
    if (!leaving.okDir(cwd)) return { error: 'This conversation has no folder yet.' };
    if (d.remoteService?.placeOf(cwd)) return { error: 'That folder is on another computer.' };
    return { tab, cwd };
  };
  // The project's worktrees as git lists them, but only local folders that really are this repo's:
  // a record in .git/worktrees is the repo's own word, so the folder must point back to it.
  const isWorktreeOf = async (root, dir) => {
    if (!leaving.okDir(dir)) return false;
    const listed = leaving.parseWorktrees(await leaving.git(['-C', root, 'worktree', 'list', '--porcelain']));
    return listed.some(w => leaving.okDir(w.path) && sameDir(w.path, dir)) && changes.sameRepo(root, dir);
  };

  ipcMain.handle('viewer:open', async (_e, req) => {
    if (d.isStr(req?.tabId)) {
      const f = folderOf(req.tabId);
      if (f.error) return { ok: false, error: f.error };
      return viewer.open({ dir: f.cwd, base: f.tab.worktree?.base || null, tabId: f.tab.id });
    }
    if (d.isStr(req?.projectRoot)) {
      const root = d.projects?.knowsRoot(req.projectRoot);
      if (!root) return { ok: false, error: "That isn't a project Shellby knows." };
      const dir = d.isStr(req.worktreePath) ? req.worktreePath : root;
      if (!leaving.okDir(dir)) return { ok: false, error: "That isn't one of the project's worktrees." };
      if (!sameDir(dir, root) && !(await isWorktreeOf(root, dir))) return { ok: false, error: "That isn't one of the project's worktrees." };
      return viewer.open({ dir });
    }
    return { ok: false, error: 'Open what?' };
  }, [obj({ tabId: opt(ID), projectRoot: opt(PATH), worktreePath: opt(PATH) })]);
  ipcMain.handle('viewer:tree', (_e, id, opts) => viewer.treeOf(id, { fresh: !!opts?.fresh }), [opt(ID), opt(obj())]); // a folder's index (fresh: read again now), or a branch's own tree
  ipcMain.handle('viewer:status', (_e, id) => viewer.statusOf(id), [opt(ID)]); // the file tree's marks (viewer-status.js); a folder handle only
  ipcMain.handle('viewer:changes', (_e, id, opts) => viewer.changesOf(id, { uncommittedOnly: !!opts?.uncommittedOnly }), [opt(ID), opt(obj())]);
  ipcMain.handle('viewer:read', (_e, id, rel) => viewer.read(id, rel), [opt(ID), opt(PATH)]);
  ipcMain.handle('viewer:diff', (_e, id, rel, opts) => viewer.diffOf(id, rel, { ignoreSpace: !!opts?.ignoreSpace }), [opt(ID), opt(PATH), opt(obj())]);
  ipcMain.handle('viewer:image', (_e, id, rel) => viewer.imageOf(id, rel), [ID, PATH]); // a picture's preview, as a data: URL
  // "Look here first" (risk.js): the files on the handle's list, rated by a small model from the first
  // lines of each one's diff. Asked again for the same list (each file's sig), the last answer stands.
  // A conversation's own folder keeps the rating on its tab too, for the review inbox's rows.
  ipcMain.handle('viewer:risk', async (_e, id) => {
    const h = viewer.get(id);
    if (!h) return { ok: false, expired: true };
    const slot = h.slots[h.shown];
    if (!slot) return { ok: false, error: 'Look at the changes first.' };
    const files = [...slot.files.values()].filter(f => !f.binary).slice(0, risk.MAX_FILES);
    const key = files.map(f => f.sig || `${f.path}:${f.added}/${f.removed}`).join('|');
    if (h.risk?.key === key) return { ok: true, ranks: h.risk.ranks };
    const patches = [];
    for (const f of files) {
      const r = await viewer.diffOf(id, f.path);
      if (r.ok) patches.push({ path: f.path, status: f.status, added: f.added, removed: f.removed, patch: r.patch });
    }
    const r = await risk.ask(patches, d.localDrafts || d.runClaudeOnce);
    if (!r.ok || !r.ranks) return r;
    h.risk = { key, ranks: r.ranks };
    const tab = h.tabId ? d.manager.tabs.get(h.tabId) : null;
    if (tab) { tab.risk = Object.fromEntries(r.ranks.map(x => [x.path, x.risk])); d.manager.changed?.(); }
    return r;
  }, [ID]);
  ipcMain.handle('viewer:blame', (_e, id, rel, line) => viewer.blameOf(id, rel, line), [ID, PATH, nat]); // who last changed one line
  // The one write the viewer makes: a hunk of a changed file in a conversation's own folder put back,
  // never mid-turn (viewer.js undoHunk). A nudge after, so every viewer on the folder looks again.
  // Under the same guard as a turn's Undo this part (ipc/tabs.js): the conversation must still be
  // open, not working, and not already putting something back.
  ipcMain.handle('viewer:undoHunk', async (_e, id, rel, hunk, header) => {
    const tab = d.manager.tabs.get(viewer.get(id)?.tabId);
    if (!tab) return { ok: false, error: 'That conversation is closed.' };
    if (tab.undoingStep) return { ok: false, error: 'Already undoing.' };
    const busy = tabId => d.manager.isBusy?.(tabId) ?? !!d.manager.tabs.get(tabId)?.session?.busy;
    tab.undoingStep = true;
    let r;
    try { r = await viewer.undoHunk(id, rel, { hunk, header }, busy); } finally { tab.undoingStep = false; }
    const h = r.ok ? viewer.get(id) : null;
    if (h) nudge(h.root);
    return r;
  }, [ID, PATH, nat, HUNK_HEADER]);
  ipcMain.handle('viewer:locate', async (_e, tabId, target) => {
    const f = folderOf(tabId);
    return f.error ? { inside: false } : locate(f.cwd, target);
  }, [ID, PATH]);
  ipcMain.handle('viewer:branch', async (_e, tabId) => {
    // A folder on another computer: git there says (worktrees/git.js goes over ssh).
    const cwd = d.isStr(tabId) ? d.manager.tabs.get(tabId)?.session?.cwd : null;
    if (cwd && d.remoteService?.placeOf(cwd)) return { branch: await require('../worktrees').branchOf(cwd) };
    const f = folderOf(tabId);
    return { branch: f.error ? null : await branchOf(f.cwd) };
  }, [ID]);
  // The branch chip's "Switch branch" (branch-switch.js): only your own checkout, never a copy, never mid-turn.
  ipcMain.handle('viewer:branches', async (_e, tabId) => {
    const f = folderOf(tabId);
    if (f.error) return { ok: false, error: f.error };
    if (f.tab.worktree) return { ok: false, error: 'This conversation works in its own copy.' };
    return branchSwitch.listBranches(f.cwd);
  }, [ID]);
  ipcMain.handle('viewer:checkout', async (_e, tabId, branch) => {
    const f = folderOf(tabId);
    if (f.error) return { ok: false, error: f.error };
    if (f.tab.worktree) return { ok: false, error: 'This conversation works in its own copy.' };
    // Any conversation working in this folder would have the files change under it.
    const working = [...d.manager.tabs.values()].some(t => t.session?.busy && t.session.cwd && sameDir(t.session.cwd, f.cwd));
    if (working) return { ok: false, error: 'Let him finish first: a conversation is working in this folder.' };
    const r = await branchSwitch.switchBranch(f.cwd, branch);
    if (r.ok) nudge(f.cwd, { commits: true });
    return r;
  }, [ID, str({ max: 1000 })]); // a branch name from viewer:branches; switchBranch checks it
  ipcMain.handle('viewer:close', (_e, id) => { viewer.close(id); return true; }, [opt(ID)]);
  // The header's menu: the repo's worktrees and unmerged branches, each under a key main issued;
  // a pick names only a key, and main checks it again before it opens (viewer.js switchTo).
  ipcMain.handle('viewer:places', (_e, id) => viewer.placesOf(id), [opt(ID)]);
  ipcMain.handle('viewer:switch', (_e, id, key) => viewer.switchTo(id, key), [ID, ID]);
  // Something in a folder may have changed: a nudge for each viewer open on it. commits: a turn
  // ended, a step was undone or a ! command ran, where a commit may have landed, so viewers on the
  // repo's branches look again too; each tool's result leaves them be.
  const nudge = d.viewerNudge = (dir, opts = {}) => {
    const ids = viewer.staleFor(dir, opts);
    if (ids.length && d.panel && !d.panel.isDestroyed()) d.send(d.panel, 'viewer:stale', { ids });
  };
  fileIndex.onForget(dir => nudge(dir, { commits: true })); // turn ends, ! commands, step undo
  d.viewerWrites = writeWatch(dir => nudge(dir));            // each tool that could have written (wiring/sessions.js)
  d.manager.on?.('tabs', summary => viewer.keepTabs(new Set(summary.map(t => t.id))));
  return viewer;
}

module.exports = { registerViewerIpc };
