// The panel itself: opening and closing it, Claude Code's sign-in and status,
// pictures and files for the composer (attachments.js), and updates.
// Kept out of main.js, which only wires it up.
const { fromWindow } = require('../asking');
const { ID, obj, opt, PATH, text } = require('../ipc-args');
const { BrowserWindow, app, dialog, nativeImage } = require('electron');
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');
const attach = require('../attachments');
const { checkStatus, signInLapsed, signInStamp, accountOf, accountChanged, run: runCli, verifyClaude } = require('../claude/cli');
const installer = require('../claude/install');
const { connectivityOf } = require('../claude/doctor');

const DOCTOR_TIMEOUT_MS = 45000; // it checks the update channel and two hosts
const practice = require('../practice');
const { models } = require('../models');
const processJob = require('../process-job');
const snippets = require('../snippets');
const { killTree } = require('../proc-tree');
const { putAway } = require('../window-frame');

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 */
function registerPanelIpc(ipcMain, d) {
  // ---- pictures and files for the composer (see attachments.js)
  // A pasted snip, or a picture dropped with no file behind it: saved, then attached by path.
  ipcMain.handle('attach:image', (_e, bytes) => {
    if (!(bytes instanceof Uint8Array)) return { error: 'That clipboard item is empty.' };
    const r = attach.saveImage(bytes, d.shotsDir(), { nativeImage });
    if (r.path) d.stat('files-dropped');
    return r;
  }, [v => v instanceof Uint8Array]);
  ipcMain.handle('attach:thumb', (_e, file) => (d.isStr(file) ? attach.thumbnail(file, { nativeImage }) : null), [PATH]);
  // A picture Claude wrote or edited, big enough to see on its step in the chat.
  ipcMain.handle('pictures:file', (_e, file) => (d.isStr(file) ? attach.thumbnail(file, { nativeImage, edge: attach.PREVIEW_EDGE }) : null), [opt(text(32_767))]);
  ipcMain.handle('attach:pick', async () => {
    const r = await dialog.showOpenDialog(fromWindow(d.panel), {
      title: 'Attach files', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'All files', extensions: ['*'] }, { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    });
    return r.canceled ? [] : r.filePaths.slice(0, 20);
  });

  // ---- panel lifecycle
  // A conversation's own window isn't put away, so it's minimized.
  ipcMain.on('panel:hide', e => { const own = d.popoutWindow?.(e.sender); if (own) putAway(own, () => own.minimize()); else putAway(d.panel); });
  // These two come from the panel or a popped-out conversation (wiring/popouts.js): they act on whichever asked.
  ipcMain.on('panel:minimize', e => { const win = BrowserWindow.fromWebContents(e.sender); if (win) putAway(win, () => win.minimize()); });
  ipcMain.on('window:maximize', e => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win === d.critter) return;
    if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize(); else win.maximize();
  });
  // Put away and grown, the panel said nothing would be lost: it's loaded again (panel-tidy.js).
  ipcMain.on('panel:tidy', e => { d.panelTidy?.agreed(e.sender); });
  ipcMain.handle('panel:roomy', (e, on) => d.setPanelRoomy(on === true, d.popoutWindow?.(e.sender) || d.panel), [opt(v => typeof v === 'boolean')]);
  // Room for more panes: grow the panel to { width, height } DIP (wiring/panel.js fitPanel).
  // The window that asked: the panel, or a conversation's own.
  ipcMain.handle('panel:fit', (e, want) => {
    const win = d.popoutWindow?.(e.sender) || d.panel;
    if (!win || e.sender !== win.webContents) return { ok: false, grew: false };
    const n = x => typeof x === 'number' && Number.isFinite(x) && x > 0 && x < 20000;
    if (!want || !n(want.width) || !n(want.height)) return { ok: false, grew: false };
    return d.fitPanel({ width: want.width, height: want.height }, win);
  }, [opt(obj())]);

  // The status the panel boots with. main.js starts the same check at boot and
  // the panel asks for it a second later, so it waits on that one (often done by
  // then) rather than running the CLI three more times beside it: that duplicate
  // was most of the panel's wait for main on a real start. Taken once: a
  // reloaded panel checks afresh, and so does one whose boot-time check failed.
  function bootStatus() {
    if (d.CAPTURE || d.FAKE_CLI) return require('../capture').FAKE_STATUS;
    const atBoot = d.statusAtBoot;
    d.statusAtBoot = null;
    const fresh = () => checkStatus({ configured: d.claudePath() });
    return atBoot ? atBoot.catch(fresh) : fresh();
  }

  ipcMain.handle('app:bootstrap', async () => {
    d.claudeStatus = await bootStatus();
    // Restore the tabs that were open last time (idle until you send something).
    // The list isn't saved tab by tab meanwhile (wiring/sessions.js): a run
    // killed halfway through (the old version, by an installer) would cut it short.
    if (!d.CAPTURE && !d.manager.tabs.size) {
      d.restoringTabs = true;
      try {
        for (const id of d.config.get('openTabs') || []) {
          const entry = d.history.get(id);
          if (entry) { try { d.openTab({ tabId: id, historyEntry: entry }); } catch { /* limit reached */ } }
        }
      } finally {
        d.restoringTabs = false;
      }
      // A message held for the reset keeps its tab open, so it can still be
      // seen and cancelled (one typed into a tab never sent anything isn't in openTabs).
      for (const h of d.heldList()) {
        if (h.kind === 'message' && !d.manager.tabs.has(h.tabId)) { try { d.reopenForHeld(h); } catch { /* limit reached */ } }
      }
    }
    // A conversation popped out into its own window stays out of the panel's tabs.
    const tabs = d.manager.summary.filter(t => !d.isPoppedOut(t.id));
    d.panelBooted?.();
    return {
      ...panelView(),
      welcomeTrophies: d.welcomeTrophies.splice(0),
      cutOff: (d.cutOff || []).splice(0),
      tabs,
      tabItems: Object.fromEntries(tabs.map(t => [t.id, d.history.load(t.id)])),
      paneLayout: d.CAPTURE ? null : d.config.get('paneLayout') || null,
      startView: (() => { const v = d.startView; d.startView = null; return v; })(),
    };
  });

  // What every window drawing the panel page starts from: the panel itself, or
  // a conversation popped out on its own. Reading it changes nothing.
  function panelView() {
    const demoHome = 'C:\\Users\\you';
    return {
      version: app.getVersion(),
      settings: d.CAPTURE ? { ...d.panelSettings(), onboarded: true, mode: 'ask', recentFolders: [], lastUsage: null } : d.panelSettings(),
      status: d.claudeStatus,
      skin: d.activeSkin(),
      skins: d.allSkins(),
      outfit: d.outfit(),
      xp: d.xpView(),
      homes: d.homesView(),
      stickers: d.stickersView(),
      wardrobe: d.wardrobe.view(),
      sessions: d.CAPTURE ? [] : d.history.list(),
      toolbox: d.CAPTURE ? null : d.toolbox.current,
      pinned: d.pinnedTools(),
      snippets: snippets.view(d.snippetList(), d.config.get('snippetUse')),
      learned: d.CAPTURE ? [] : d.config.get('learnedTricks') || [],
      routines: d.CAPTURE ? [] : d.routinesView(),
      outlook: d.CAPTURE ? null : d.outlookView(),
      cwd: d.CAPTURE ? `${demoHome}\\Downloads` : d.currentCwd(),
      home: d.CAPTURE ? demoHome : os.homedir(),
      packaged: app.isPackaged,
      models: models(),
      updates: d.updateView(),
      claudeUpdate: d.claudeUpdateView(),
      claudeTricks: d.claudeTricksPending(),
      registryUrl: d.registryUrl(),
    };
  }

  // A popped-out window: the panel's view, and its conversations as they stand,
  // with whatever was typed but not sent in the panel (wiring/popouts.js).
  ipcMain.handle('popout:bootstrap', e => {
    const own = new Set(d.popoutTabs(e.sender));
    const tabs = d.manager.summary.filter(t => own.has(t.id));
    if (!tabs.length) return null;
    return {
      ...panelView(), tabs,
      tabItems: Object.fromEntries(tabs.map(t => [t.id, d.history.load(t.id)])),
      carries: Object.fromEntries(tabs.map(t => [t.id, d.takeCarry(t.id)])),
    };
  });
  // FAKE_CLI here too, like the bootstrap and startup paths: without it, a dev or
  // e2e run driving the fake CLI had its faked status replaced by a real check the
  // first time the panel asked, so the same run behaved differently depending on
  // whether the machine happened to have Claude Code installed.
  // Through recheckClaude, like every other check: this one used to set the
  // status on its own, so a new account seen here (Settings, onboarding) left
  // open conversations and the usage meter on the old one.
  ipcMain.handle('claude:status', () => recheckClaude());
  // The account open conversations started on: its email ('' when Claude Code
  // doesn't say), null once signed out, undefined until first seen. Kept apart
  // from d.claudeStatus, which other checks refresh too (a move, an update), so
  // a sign-in one of them sees first still counts as a change here.
  let account;
  // Whose plan this PC's usage readings are (wiring/sessions.js ownEmail): the
  // last account seen, through a check that failed for a moment.
  d.claudeAccount = () => account || null;

  // A sign-in changed outside Shellby: /login or /logout in a terminal, another
  // tool, credentials carried over from another device. Nothing told Shellby, so
  // Settings, the status line and the meter stayed on the old account until a
  // restart. The credentials file is rewritten whenever that happens (and on
  // each token refresh, which costs one more check), so a stat every little
  // while is all it takes to notice. A sign-in with no credentials file (an API
  // key) never moves it, and needs no watching.
  const SIGN_IN_WATCH_MS = 20 * 1000;
  const signInStampNow = () => signInStamp(d.claudeStatus?.configDir || process.env.CLAUDE_CONFIG_DIR || null);
  /** @type {number | undefined} */
  let seenStamp;

  // Checks again and tells the panel, so Settings and onboarding follow a
  // sign-in or sign-out without a "Check again" press. One at a time, each after
  // the last: two at once could both see the switch, or the older one finish
  // last and put the old account back.
  /** @type {Promise<unknown>} */
  let checks = Promise.resolve();
  let pendingChecks = 0;
  function recheckClaude() {
    pendingChecks++;
    const next = checks.then(checkClaudeNow).finally(() => { pendingChecks--; });
    checks = next.catch(() => { /* the caller hears of it */ });
    return next;
  }
  async function checkClaudeNow() {
    const known = account !== undefined ? account : accountOf(d.claudeStatus);
    const stamp = signInStampNow(); // taken first: a sign-in landing mid-check is seen next time
    try {
      d.claudeStatus = d.CAPTURE || d.FAKE_CLI ? require('../capture').FAKE_STATUS : await checkStatus({ configured: d.claudePath() });
    } finally {
      seenStamp = stamp; // a check that throws isn't retried every tick until the file changes again
    }
    // Signed in (the window Sign in opened, /login, a terminal) or as someone else:
    // open conversations still hold what they read when they started.
    if (accountChanged(known, d.claudeStatus)) restartForSignIn('signed in');
    // A check that failed for a moment (signed out, by its reckoning) forgets nothing.
    account = d.claudeStatus?.loggedIn ? accountOf(d.claudeStatus) : known === undefined ? null : known;
    d.syncUsageAccount?.(); // the meter's last reading may be the old account's
    d.refreshStatusLine();
    d.send(d.panel, 'claude:status', d.claudeStatus);
    return d.claudeStatus;
  }
  d.recheckClaude = recheckClaude;

  function watchSignIn() {
    if (pendingChecks || d.CAPTURE || d.FAKE_CLI || !d.claudeStatus?.installed) return;
    const stamp = signInStampNow();
    if (seenStamp === undefined) { seenStamp = stamp; return; }
    if (stamp === seenStamp) return;
    d.log.info('Claude Code sign-in changed', 'checking again');
    recheckClaude().catch(err => d.log.warn('Claude CLI status check failed after a sign-in change', err?.message || String(err)));
  }
  d.watchSignIn = watchSignIn;
  setInterval(watchSignIn, SIGN_IN_WATCH_MS).unref?.();
  // Claude Code reads its sign-in once, as it starts: after a sign-out or a new
  // sign-in, each open conversation gets a new process on its next message
  // (sessions.js stopForSignIn). Without this, they all failed "Not logged in"
  // until Shellby was restarted.
  function restartForSignIn(why) {
    if (d.CAPTURE || d.FAKE_CLI) return; // a faked status never changes account
    const stopped = d.manager?.stopForSignIn?.() || [];
    if (stopped.length) d.log.info('Restarting conversations for the new sign-in', `${stopped.length} (${why})`);
  }
  // A turn here failed as signed out (wiring/sessions.js): the sign-in is dead
  // even though Claude Code still keeps it, so Settings stops saying "Signed in".
  // startedAt: when that turn's process started. One from before the current
  // sign-in proves nothing about it (signInLapsed).
  d.claudeLapsed = (startedAt = 0) => {
    if (d.CAPTURE || d.FAKE_CLI || !d.claudeStatus?.loggedIn) return;
    const next = signInLapsed(d.claudeStatus, startedAt);
    if (next === d.claudeStatus) return;
    d.claudeStatus = next;
    d.refreshStatusLine();
    d.send(d.panel, 'claude:status', d.claudeStatus);
  };
  // The CLI walks the user through the browser sign-in. When it ends (signed in,
  // or given up), check again. One at a time, and never left waiting: each press
  // used to start another, and every sign-in not finished in the browser waited
  // for its callback for good (eight of them, 1.8 GB, after an account switch).
  const LOGIN_GIVE_UP_MS = 10 * 60 * 1000;
  /** @type {{ child: import('child_process').ChildProcess, job: { handle: number } | null, timer: NodeJS.Timeout } | null} */
  let login = null;
  function endClaudeLogin() {
    if (!login) return;
    const { child, job, timer } = login;
    login = null;
    clearTimeout(timer);
    if (processJob.sweep(job)) return;
    if (child.pid && child.exitCode === null) killTree(child.pid);
  }
  app.on('will-quit', endClaudeLogin);
  // The CLI opens the browser with `rundll32 url,OpenURL` and says nothing if
  // that fails (a PC with no default browser set, or a broken association),
  // so the sign-in "window that opened" never did. It also prints the link:
  // read it from stdout and hand it to the panel, which offers to open it.
  const LOGIN_URL_WAIT_MS = 8000;
  const LOGIN_URL_RE = /https:\/\/\S+\/oauth\/authorize\S*/;
  function startClaudeLogin() {
    const exe = d.claudeExe();
    if (!exe) return Promise.resolve(false);
    endClaudeLogin(); // pressed again: this one replaces the last
    let child;
    try {
      child = require('child_process').spawn(exe, ['auth', 'login'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch (err) {
      d.log.warn('claude auth login failed to start', err.message);
      return Promise.resolve(false);
    }
    const mine = { child, job: child.pid ? processJob.adopt(child.pid) : null, timer: setTimeout(() => endClaudeLogin(), LOGIN_GIVE_UP_MS) };
    login = mine;
    child.on('exit', () => {
      if (login === mine) { clearTimeout(mine.timer); processJob.sweep(mine.job); login = null; }
      recheckClaude().catch(() => { /* the next check will tell */ });
    });
    child.unref();
    return new Promise(resolve => {
      let seen = '';
      const finish = url => { clearTimeout(wait); child.stdout?.removeListener('data', onData); resolve({ ok: true, url }); };
      const wait = setTimeout(() => {
        d.log.warn('claude auth login printed no sign-in link', seen.slice(0, 300));
        finish(null);
      }, LOGIN_URL_WAIT_MS);
      const onData = chunk => {
        seen = (seen + chunk).slice(-4000);
        const m = seen.match(LOGIN_URL_RE);
        if (m) finish(m[0]);
      };
      // Keep draining after the link: a full pipe would stall the CLI.
      child.stdout?.on('data', onData).resume();
      child.on('error', err => { d.log.warn('claude auth login failed to start', err.message); clearTimeout(wait); resolve(false); });
      child.on('exit', () => finish(null));
    });
  }
  // "Find it myself…": for installs in places the search can't guess — a
  // portable copy, another drive, a company image. The file is run once to prove
  // it really is Claude Code before the path is kept, so a wrong pick is
  // answered here rather than becoming a task that won't start.
  ipcMain.handle('claude:locate', async () => {
    const r = await dialog.showOpenDialog(fromWindow(d.panel), {
      title: 'Where is Claude Code?',
      defaultPath: d.claudePath() || path.join(os.homedir(), '.local', 'bin'),
      // ~/.local is hidden on a Mac and Linux: without this there's no picking it.
      properties: process.platform === 'win32' ? ['openFile'] : ['openFile', 'showHiddenFiles'],
      // .exe only: a .cmd or .bat can't be started without a shell, which Shellby never uses.
      filters: process.platform === 'win32' ? [{ name: 'Claude Code', extensions: ['exe'] }, { name: 'Any file', extensions: ['*'] }] : [],
      buttonLabel: 'Use this',
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true, status: d.claudeStatus };
    const check = await verifyClaude(r.filePaths[0]);
    if (!check.ok) {
      d.log.warn('rejected a hand-picked Claude Code', `${r.filePaths[0]}: ${check.error}`);
      return { ok: false, error: check.error, status: d.claudeStatus };
    }
    d.config.set({ claudePath: check.exe });
    d.log.info('Claude Code set by hand', `${check.exe} (v${check.version})`);
    d.claudeStatus = await checkStatus({ configured: check.exe });
    d.refreshStatusLine();
    return { ok: true, status: d.claudeStatus };
  });
  ipcMain.handle('claude:login', () => startClaudeLogin());
  // "Check the connection" on a couldn't-reach-Claude card: `claude doctor`'s
  // API connectivity section (claude/doctor.js), plus whether replies are
  // being asked for uncompressed, so the card can offer to turn that back off.
  ipcMain.handle('claude:connectivity', async () => {
    const uncompressed = !!d.config.get('uncompressedReplies');
    const exe = d.claudeExe();
    if (!exe) return { ok: false, error: "Shellby can't find Claude Code on this PC.", uncompressed };
    const out = await runCli(exe, ['doctor'], DOCTOR_TIMEOUT_MS);
    const said = connectivityOf(`${out.stdout}\n${out.stderr}`);
    if (!said.found) {
      d.log.warn('claude doctor had no API connectivity section', out.err?.message || out.stdout.slice(-300));
      return { ok: false, error: out.timedOut ? 'Claude Code took too long to check.' : 'This Claude Code is too old to check the connection. Update it, then try again.', uncompressed };
    }
    return { ok: true, reached: said.ok, lines: said.lines, uncompressed };
  });
  // First steps' practice folder, for someone with no project to hand (practice.js).
  ipcMain.handle('first-run:practice', () => {
    try {
      // Set here, like a folder you picked: the panel's folderChanged takes setFolder's reply ({ cwd, settings }).
      // folder:set only takes recent folders, and this one isn't, yet.
      const dir = practice.ensurePracticeFolder(app.getPath('userData'));
      return { ok: true, folder: d.setFolder(dir), task: practice.FIRST_TASK };
    } catch (e) {
      d.log.warn('practice folder failed', e.message);
      return { ok: false, error: 'Shellby couldn’t make the practice folder.' };
    }
  });
  // "Install it for me" (onboarding): Anthropic's own installer, hidden, then
  // a fresh check. One at a time; a second press waits on the first.
  /** @type {Promise<{ ok: boolean, error?: string, status?: any }> | null} */
  let installing = null;
  ipcMain.handle('claude:install', () => {
    if (d.CAPTURE || d.FAKE_CLI) return { ok: true, status: require('../capture').FAKE_STATUS };
    installing ||= runInstaller().finally(() => { installing = null; });
    return installing;
  });
  function runInstaller() {
    const { exe, args } = installer.installCommand();
    return new Promise(resolve => {
      const child = execFile(exe, args, { windowsHide: true, timeout: installer.INSTALL_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, async (err, _out, stderr) => {
        if (err) {
          const error = installer.installFailure({ code: err.code, timedOut: !!err.killed, stderr });
          d.log.warn('Claude Code install failed', error);
          return resolve({ ok: false, error, status: d.claudeStatus });
        }
        const status = await recheckClaude().catch(() => d.claudeStatus);
        d.log.info('Claude Code installed', `v${status?.version || '?'}`);
        resolve(status?.installed
          ? { ok: true, status }
          : { ok: false, error: 'The installer finished, but Shellby still can’t find Claude Code. Try Check again, or Find it myself…', status });
      });
      child.on('error', e => d.log.warn('Claude Code installer failed to start', e.message));
    });
  }
  // Signing out (and "Switch account", which signs straight back in) runs
  // Claude Code's own `auth logout`: the sign-in is Claude Code's, not ours.
  ipcMain.handle('claude:logout', async (_e, { thenSignIn = false } = {}) => {
    const exe = d.claudeExe();
    if (!exe) return { ok: false, error: 'Claude Code not found.', status: d.claudeStatus };
    const busy = d.manager?.aggregate?.busy || 0;
    if (busy) {
      const r = await dialog.showMessageBox(fromWindow(d.panel), {
        type: 'warning', buttons: [thenSignIn ? 'Switch anyway' : 'Sign out anyway', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
        message: `${busy === 1 ? 'A task is' : `${busy} tasks are`} still running.`,
        detail: 'Signing out of Claude Code can stop it partway. Let it finish first if you can.',
      });
      if (r.response !== 0) return { ok: false, cancelled: true, status: d.claudeStatus };
    }
    const out = await runCli(exe, ['auth', 'logout'], 30000);
    await recheckClaude();
    if (d.claudeStatus?.loggedIn && d.claudeStatus.billingEnv?.length) {
      // An API key in the environment signs Claude Code in by itself; logout can't remove it.
      return { ok: false, error: `Still signed in through ${d.claudeStatus.billingEnv.join(', ')}. Turn on "Always use my Claude plan" to ignore it.`, status: d.claudeStatus };
    }
    if (!out.ok && d.claudeStatus?.loggedIn) {
      d.log.warn('claude auth logout failed', (out.stderr || out.err?.message || '').slice(0, 300));
      return { ok: false, error: "Claude Code didn't sign out. Try `claude auth logout` in a terminal.", status: d.claudeStatus };
    }
    d.log.info('signed out of Claude Code', thenSignIn ? '(switching account)' : '');
    restartForSignIn('signed out');
    account = null; // whoever signs in next, even the same account, is a new sign-in to them
    const signIn = thenSignIn ? await startClaudeLogin() : null;
    return { ok: true, status: d.claudeStatus, loginUrl: signIn?.url || null };
  }, [opt(obj())]);

  // ---- updates
  ipcMain.handle('updates:check', () => (d.updates ? d.updates.check() : d.updateView()));
  ipcMain.handle('updates:install', () => !!d.updates?.install());
  // A release still rolling out, fetched now rather than when this PC's turn comes.
  ipcMain.handle('updates:early', async () => {
    if (d.updates) await d.updates.getEarly();
    return d.updateView();
  });

  // ---- keeping Claude Code itself up to date (claude/update.js)
  ipcMain.handle('claude:tricks-dismiss', () => { d.dismissClaudeTricks(); return true; });
  ipcMain.handle('claude:update-check', async () => (d.claudeUpdates ? d.claudeUpdates.check() : null));
  // Your API key (claude/api-key.js). The panel hands it over once, to be sealed;
  // nothing ever hands it back: only whether one is saved and its last four.
  const keyView = () => d.apiKey?.view() || { saved: false, hint: null, canEncrypt: false };
  ipcMain.handle('claude:api-key', () => keyView());
  ipcMain.handle('claude:api-key-save', async (_e, key) => {
    const r = d.apiKey ? d.apiKey.save(key) : { ok: false, error: 'Not available in this run.' };
    if (r.ok) await recheckClaude().catch(() => { /* the next check will tell */ });
    return { ...r, key: keyView() };
  }, [text(1000)]);
  ipcMain.handle('claude:api-key-clear', async () => {
    d.apiKey?.clear();
    await recheckClaude().catch(() => { /* the next check will tell */ });
    return { ok: true, key: keyView() };
  });
  ipcMain.handle('claude:update-mode', (_e, mode) => (d.claudeUpdates ? d.claudeUpdates.setMode(mode) : null), [ID]);
  // Runs Claude Code's own `claude update`. A conversation mid-turn keeps the
  // copy it started with, so it isn't stopped, but you're told before it's swapped.
  ipcMain.handle('claude:update', async () => {
    if (!d.claudeUpdates) return { ok: false, error: 'Not available in this run.' };
    const busy = d.manager?.aggregate?.busy || 0;
    if (busy) {
      const r = await dialog.showMessageBox(fromWindow(d.panel), {
        type: 'warning', buttons: ['Update anyway', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
        message: `${busy === 1 ? 'A task is' : `${busy} tasks are`} still running.`,
        detail: 'They carry on with the version they started with; new conversations get the update. Let them finish first if you can.',
      });
      if (r.response !== 0) return { ok: false, cancelled: true };
    }
    return d.claudeUpdates.update();
  });
}

module.exports = { registerPanelIpc };
