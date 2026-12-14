// Claude Code conversations: the session manager behind the tabs, and the
// snapshot either side of each turn that says what it changed (changes.js).
// Kept out of main.js, which only wires it up.
const { app, powerMonitor } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const changes = require('../changes');
const changeStory = require('../change-story');
const checkup = require('../checkup');
const ctx = require('../context');
const fileIndex = require('../fileindex');
const { compactIdleTabs } = require('./idle-compact');
const { helperEnv } = require('../models');
const localAgent = require('../local/agent');
const prBadges = require('../github/pr-badge');
const outputStyles = require('../outputstyles');
const recap = require('../recap');
const selfaware = require('../selfaware');
const { SessionManager } = require('../sessions');
const stickers = require('../stickers');
const toolPictures = require('../tool-pictures');
const { detailOf } = require('../trouble');
const usage = require('../usage');
const accounts = require('../usage/accounts');
const voice = require('../voice');
const { classifyCommand, markRed } = require('../progression/xp');
const { harnessFactory } = require('../harness');

/** d: what main shares (main.js `shared`). */
function wireSessions(d) {
  // ---- sessions

  // Pictures a tool handed Claude (a screenshot it read), shown under that step (tool-pictures.js).
  const picturesDir = () => path.join(app.getPath('userData'), 'tool-pictures');
  function savePictures(tabId, toolId, images) {
    const ids = toolPictures.save(picturesDir(), tabId, toolId, images);
    if (ids.length) toolPictures.prune(picturesDir(), tabId);
    return ids;
  }
  const toolPicture = (tabId, id) => toolPictures.read(picturesDir(), tabId, id);

  // A project's code when its tests last failed (by project, as progression/xp.js marks red).
  const redTrees = new Map();

  // A command that went well pays its XP, and he says so. A test pass on code
  // that changed since the failure is a fix ('fixed', with its own line); on
  // the very same code it was a flake, and stays an ordinary pass.
  async function awardCommand(kind, c) {
    let sameCode = false;
    if (kind === 'tests' && c.project && redTrees.has(c.project)) {
      const snap = await c.tree?.catch(() => null);
      sameCode = !!snap?.tree && snap.tree === redTrees.get(c.project);
    }
    const r = d.awardXp(kind, { project: c.project, sameCode });
    if (r?.kind === 'fixed') redTrees.delete(c.project);
    d.speak(r?.kind === 'fixed' ? 'fixed' : voice.occasionForCommand(kind));
  }

  // Claude's PushNotification tool. Claude Code itself declines to send one
  // here ("this terminal is active"), so Shellby delivers it: he says it, a
  // toast when the panel isn't in front, and your phone if you ticked it.
  function claudeNotified(tabId, tab, message) {
    const text = String(message || '').trim();
    if (!text || d.CAPTURE) return;
    d.sayText?.(text, 'claude-notify');
    const title = tab?.title || 'a conversation';
    if (!(d.panel?.isVisible() && d.panel?.isFocused())) d.notify?.(`Claude, in ${title}`, text.slice(0, 200), () => d.showPanel({ tabId }));
    d.tellChannel?.({ kind: 'claude', project: tab?.title, body: text, tabId });
  }

  // Claude Code moving the conversation into a worktree of its own
  // (EnterWorktree) and back (ExitWorktree). Claude Code keeps launching from
  // the folder it started in, and finds the conversation's record there, so
  // session.cwd stays; the changes view and the panel follow the worktree.
  // A restarted conversation (its init) is back where it started.
  function claudeWorktree(tabId, tab, item) {
    const m = d.manager;
    if (item.kind === 'init') {
      if (item.cwd && path.resolve(item.cwd) === path.resolve(tab.claudeWorktree.path)) return;
      tab.claudeWorktree = null;
      return m.changed();
    }
    const w = item.worktree;
    if (w.entered) {
      tab.claudeWorktree = { path: w.entered, branch: w.branch };
      m.note(tabId, { kind: 'wt-in', branch: w.branch, path: w.entered });
    } else {
      tab.claudeWorktree = null;
      m.note(tabId, { kind: 'wt-out', removed: !!w.removed });
    }
    m.changed();
  }

  function currentCwd() {
    const cwd = d.config.get('cwd');
    return cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  }

  function createManager() {
    d.manager = new SessionManager({
      argsPrefix: d.FAKE_CLI ? [d.FAKE_CLI] : [],
      // Another agent's CLI (Gemini CLI, OpenCode, Codex): harness/.
      // They get this PC's own environment (and SHELLBY_OWNED), not Shellby's GitHub access, which stays Claude Code's.
      makeHarness: harnessFactory({ fake: d.FAKE_ACP, node: process.env.SHELLBY_NODE || 'node', mcpServers: caps => d.connectors?.acpServers(caps) || [] }),
      history: d.history,
      getExe: () => (d.FAKE_CLI ? process.env.SHELLBY_NODE || 'node' : d.claudeExe()),
      getMode: () => d.config.get('mode'),
      getModel: () => d.config.get('model'),
      getEffort: () => d.config.get('effort'),
      getEffortPick: () => d.config.get('effortPick') !== false,
      getOutputStyle: () => outputStyles.clean(d.config.get('outputStyle')),
      // A new conversation's local model (local/agent.js), never for a folder on another computer: it keeps it for good (sessions.js).
      getLocalTarget: cwd => (d.remoteService?.placeOf(cwd) ? null : localAgent.agentTarget(d.config.get('localModel'))),
      // The local server a conversation can be put on from the model chip (sessions.js setTabLocal), the same rule.
      // (its typedef in sessions.js gives getLocalServer no parameter, though it is called with the folder)
      getLocalServer: /** @type {() => any} */ (/** @type {unknown} */ ((/** @type {string} */ cwd) => (d.remoteService?.placeOf(cwd) ? null : d.config.get('localModel')?.url || null))),
      // A local conversation's quick model, loaded as it starts so its titles and checks don't push the main one out.
      warmLocal: target => { require('../local/ollama').keepLoaded(target).catch(() => {}); },
      getFallbackModel: () => d.config.get('fallbackModel') || '',
      // The connectors gateway's --mcp-config entry, read at each start (connectors/).
      getConnectorServers: () => d.connectors?.claudeServers() || null,
      getChrome: () => d.config.get('claudeInChrome') === true,
      // The newer flags go only to a Claude Code whose --help lists them (main.js claudeSupports).
      supports: flag => d.claudeSupports(flag),
      // GitHub access, where Claude Code sends its metrics (telemetry-service.js), and the helpers' model.
      getEnv: () => ({ ...(d.github?.claudeEnv() || {}), ...(d.telemetry?.env() || {}), ...helperEnv(d.config.get('helperModel')) }),
      // A folder on another computer: Claude Code runs there, over ssh (remote/service.js).
      getRemote: cwd => {
        const place = d.remoteService?.placeOf(cwd);
        if (!place) return null;
        // Another account's meter fills in before its first turn reports anything.
        const other = accountOfCwd(cwd);
        if (other) setImmediate(() => probeOther(other));
        return d.remoteService.launch(place);
      },
      compose: (text, files) => d.composePrompt(text, files),
      prepareTurn: async tab => {
        d.usageService.armGuard(tab);
        try { d.usagePlan?.beginTurn(tab); } catch (err) { d.log.info(`usage plan: ${err.message}`); }
        // Checks never run while Claude works in that folder: a new turn stops them (wiring/checks.js).
        d.cancelChecks?.(tab.id);
        tab.lastReply = null;
        // Only the summary turn itself may start a conversation fresh (tab:fresh
        // sets it after this runs): a summary turn that died without a result
        // must not take the next ordinary turn with it.
        tab.freshWanted = false;
        // On another computer, ssh may need to ask for a password: the box it
        // asks through has to be up before Claude Code starts (remote/service.js launch).
        if (d.remoteService?.placeOf(tab.session?.cwd)) await d.remoteService.warm();
        // Another agent's CLI (harness/) gets its copy before its first message: it can't be stopped mid-edit to move.
        if (tab.harness && tab.harness !== 'claude') await d.copyService.copyFirst(tab);
        else await d.copyService.armCopy(tab);
        await beginTurn(tab);
      },
      windowShare: weight => d.windowShare({ weight }),
      shareWindow: () => d.shareWindow(),
      // Claude knowing it's in Shellby: the note and the crab's tools (wiring/crab-api.js),
      // and a line about the plan's usage once it runs high. A /command goes as typed.
      getSelfAware: cwd => d.getSelfAware(cwd),
      onTool: (tab, name, args) => d.crabTool(tab, name, args),
      // A new conversation in a project with Engineer mode on for every one (wiring/engineer.js).
      engineerDefault: tab => d.engineer?.engineerDefault(tab) || false,
      decorate: (tab, prompt) => {
        d.engineer?.arm(tab); // Engineer mode's gate, in step with its chip and Settings
        if (!d.config.get('selfAware') || selfaware.isSlashCommand(prompt)) return prompt;
        const other = accountOfCwd(tab.session?.cwd);
        const reading = other ? accounts.readingFor(d.config.get('usageByHost'), other) : d.config.get('lastUsage');
        const u = selfaware.usageNote(reading, tab.usageTold, Date.now());
        tab.usageTold = u.told;
        const noted = selfaware.withUsageNote(prompt, u.text);
        return d.engineer ? d.engineer.decorate(tab, noted) : noted;
      },
      savePictures,
    });

    // Local models make room for a game (local/game-room.js); wiring/windows.js giveWayToGame tells it on every poll.
    const localTabs = () => [...d.manager.tabs.values()].filter(t => t.localTarget);
    d.gameRoom = require('../local/game-room').createGameRoom({
      settings: () => d.config.get('localModel'),
      targets: () => localTabs().map(t => t.localTarget),
      busy: () => localTabs().some(t => t.session.busy),
      log: d.log,
      onRoom: room => {
        const gb = room.bytes / 1e9;
        d.speak?.('milestone', { text: gb >= 1 ? `Moved my local model out of the way: ${gb.toFixed(1)} GB of graphics memory is yours.` : 'Moved my local model out of the way for your game.' });
      },
    });

    d.manager.on('spend',(_tabId, s, tab) => d.usageService.onSpend(s, tab));
    // An Ultracode run ended: its cost goes in the per-turn ledger as a run, for the estimate before the next (usage/runcost.js).
    d.manager.on('run', (_tabId, r, tab) => { try { d.usagePlan?.endRun(tab, r); } catch (err) { d.log.info(`usage plan: ${err.message}`); } });
    d.manager.on('call', (_tabId, c, tab) => { if (!d.CAPTURE) d.lean?.onCall(c, tab); });
    // A conversation past the crowded mark: he says so, and the panel offers to make room.
    d.manager.on('context', (_tabId, now, before, tab) => {
      if (ctx.crossed(before, now) && !tab.routineId && !tab.workflowRunId) d.sayText('Getting crowded in here.', 'crowded');
    });

    // Queued messages just handed to Claude mid-turn: their chips can't be edited now.
    d.manager.on('steering', (tabId, ids) => { const win = d.tabWindow(tabId); d.send(win, 'tab:steering', { tabId, ids }); });

    const nudgedSignIn = new Set(); // MCP servers already offered a sign-in this run
    d.manager.on('item', (tabId, item, tab, tail) => {
      if (item.kind === 'usage') {
        // Another Claude account's plan, over ssh: its own meter, never this PC's.
        // Until this PC's own sign-in is known, a reading from over there can't be placed.
        if (!d.claudeStatus && d.remoteService?.placeOf(tab.session?.cwd)) return;
        const other = accountOfCwd(tab.session?.cwd);
        if (other) return applyOtherUsage(other, item);
        d.usagePlan?.onUsage(tabId, item); // before lastUsage moves on: the rise is measured from it
        applyUsage(item);
        d.noteRecap(recap.usageEvent(tabId, tab.title, item));
        return;
      }
      if (item.kind === 'init') {
        // Another agent's start (harness/) says nothing of Claude Code's skills, agents or MCP servers:
        // the Toolbox keeps Claude's. sessions.js has already kept its session id.
        if (!item.toolbox) return;
        d.lastInit = item.toolbox;
        d.toolbox?.setInit(item.toolbox);
        // A server waiting for sign-in: offer it once per server per run, so
        // nobody has to find /mcp in a terminal (parity.js mcp:signin).
        const waiting = item.toolbox.mcp_servers.filter(s => s.status === 'needs-auth' && !nudgedSignIn.has(s.name)).map(s => s.name);
        for (const n of waiting) nudgedSignIn.add(n);
        if (waiting.length) d.send(d.panel, 'mcp:needs-auth', { tabId, names: waiting });
        if (tab.claudeWorktree) claudeWorktree(tabId, tab, item);
        return; // toolbox lists are large; the panel doesn't need them per tab
      }
      if (item.kind === 'commands') {
        d.toolbox?.setCommands(item.commands); // a mod's slash commands, for the / menu
        return;
      }
      const win = d.tabWindow(tabId); // the panel, or the conversation's own window (wiring/popouts.js)
      // A turn that ends into a move to its own copy carries on in a turn of Shellby's own: the panel
      // keeps the tab busy across the gap, so a message typed meanwhile queues instead of being refused.
      const continues = item.kind === 'result' && !item.interrupted && !!tab.copyWanted;
      d.send(win, 'tab:item', { tabId, item, continues });
      // The reply as it's written and what you might ask next: only the panel shows them.
      if (item.kind === 'partial' || item.kind === 'next') return;
      d.readNudge?.onItem(tabId, item, tab); // a whole read, and its result: worth a card under the step? (wiring/read-nudge.js)
      d.workflows?.onTabItem(tabId, item);
      if (item.kind === 'text' && !item.sub) tab.lastReply = item.text;
      if (item.kind === 'decision') d.remote?.settle(item.requestId, item.decision);
      // A test run's "waiting for you" ends once you've answered.
      if (item.kind === 'decision' && d.routineTests.has(tabId)) d.send(d.panel, 'routines:test-run', d.routineTestView(tabId));
      if (item.kind === 'permission') d.onPermission(tabId, item, tab);
      if (item.kind === 'result') {
        d.onResult(tabId, item, tab);
        // Its project's handoff note, once its turns settle (wiring/journal.js).
        d.journal?.touched({ sessionId: tab.session?.sessionId, cwd: tab.session?.cwd, root: tab.worktree?.root || null });
      }
      // The panel shows a sentence (trouble.js); what the program really said goes in the log too.
      // (Not having a copy of the repo isn't a failed turn: main logs that itself.)
      const failed = item.trouble && item.trouble.kind !== 'no-copy';
      if (failed) d.log.warn(`turn failed (${item.trouble.kind})`, detailOf(item.kind === 'error' ? item.text : item.error));
      // Signed out on this PC (not on another computer, over ssh): Settings says so too.
      // Its next message gets a fresh process too: Claude Code reads its sign-in once,
      // as it starts, so after signing in again it kept failing until Shellby restarted.
      if (failed && item.trouble.kind === 'signed-out' && !d.remoteService?.placeOf(tab.session?.cwd || '')) {
        d.claudeLapsed?.(tab.session?.procStartedAt || 0);
        d.manager.signedOut(tabId);
      }
      // Claude Code stopping mid-turn sends no result: a routine's row still has to say it failed
      // (and offer Fix with Claude), not "started 2h ago" for ever.
      if (failed && item.kind === 'error' && d.routineTabs.has(tabId)) d.routineService.updateRoutine(d.routineTabs.get(tabId), { lastStatus: 'error' });
      if (item.kind === 'task' && item.phase === 'started' && !tab.session?.jobs?.byId.has(item.taskId)) d.stat('helper-spawned'); // a command left running isn't a helper (jobs.js)
      d.crewRoster?.onItem(tabId, item, tab); // each helper's run goes on its crew member's record (wiring/crew.js)
      try { d.pages?.onItem?.(tabId, item, tab); } catch (e) { d.log?.info?.('pages: findings', e?.message); } // ...and what it reported, on the Findings page (wiring/pages-kit.js)
      d.native?.onItem(tabId, item, tab); // a skill's first use, a memory written down (wiring/native.js)
      d.stepUndo?.onItem(tabId, item, tab); // a checkpoint before each step that changes files (wiring/step-undo.js)
      if (item.kind === 'tool' && (item.name === 'Bash' || item.name === 'PowerShell') && item.id) {
        const dir = tab.session?.cwd || '';
        // On another computer the folder here is only a stand-in: nothing to compare runs in.
        const inProject = dir && path.resolve(dir) !== path.resolve(os.homedir()) && !d.remoteService?.placeOf(dir);
        // A test run: the code as it was when it started, so a later run can be compared (flaky/index.js).
        const tree = inProject && !item.background ? d.flakyTree(item.detail, dir) : null;
        // ...and for a command that could catch a bug still on the loose (wiring/bugdex.js).
        const bugTree = inProject && !item.background ? d.bugdex?.commandStart({ command: item.detail, dir }) : null;
        d.pendingCommands.set(item.id, { command: item.detail, project: inProject ? path.basename(dir) : null, dir: inProject ? dir : null, cwd: dir || null, tree, bugTree, tabId, background: !!item.background });
        if (d.pendingCommands.size > 200) d.pendingCommands.delete(d.pendingCommands.keys().next().value);
      }
      if (item.kind === 'tool') changes.noteTool(touchOf(tabId)?.touch, item); // what this turn could have written
      d.viewerWrites?.(item, tab.session?.cwd); // the file viewer looks again once a writing tool is done (ipc/viewer.js)
      if (item.kind === 'tool') d.onToolSpoken(item);
      if (item.kind === 'tool' && item.name === 'PushNotification') claudeNotified(tabId, tab, item.detail);
      if (item.kind === 'tool_result' && item.worktree && !item.parent) claudeWorktree(tabId, tab, item);
      // Claude writing code (or reading round): whatever bug is on the loose in that project is being worked on, and fought.
      if (item.kind === 'tool') d.bugdex?.tool(tabId, item);
      if (item.kind === 'tool_result' && d.pendingCommands.has(item.id)) {
        const c = d.pendingCommands.get(item.id);
        d.pendingCommands.delete(item.id);
        const meant = classifyCommand(c.command);
        if (meant === 'tests') tab.redTests = !!item.isError; // the crab's red-tests sign (work-signs.js)
        if (item.isError && meant === 'tests' && c.project && d.config && !d.CAPTURE) {
          d.config.set({ xp: markRed(d.config.get('xp'), c.project, Date.now()) });
          d.noteRed(`t:${c.project}`);
          // The code as it failed: a pass on the very same tree is a flake, not a fix.
          c.tree?.then(s => { if (s?.tree) redTrees.set(c.project, s.tree); }).catch(() => {});
        }
        if (c.tree) d.noteTestRun(c, item, tail);
        d.bugdex?.commandResult(c, item, tail); // a bug seen, or one caught (wiring/bugdex.js)
        d.noteCommand?.(c, item, tail); // the game packages' onCommandResult (wiring/progress.js)
        const kind = !item.isError && meant;
        if (kind) awardCommand(kind, c);
        // A push, deploy or release ships the project: its sticker (stickers/index.js).
        const ship = c.dir && stickers.shipOf(kind, c.command);
        if (ship) d.shipped(c.dir, ship.kind, ship.meta);
        // gh pr create: the tab's work is a pull request now, so it gets the badge (github/pr-badge.js).
        // And the week's card counts it, once gh has printed the new pull request's address.
        if (!item.isError && prBadges.isPrCreate(c.command)) {
          const out = `${item.text || ''}\n${tail || ''}`;
          if (/\/pull\/\d+\s*$/m.test(out)) d.noteWeek('pr');
          d.badgePr(out);
        }
        // npm audit, pip-audit, cargo outdated...: read what it found (checkup.js).
        const check = checkup.checkupOf(c.command);
        if (check && c.cwd) {
          const result = checkup.readCheckup(check, { text: item.text, isError: item.isError, command: c.command });
          d.checkedUp(checkup.commandDir(c.command, c.cwd), check, result);
        }
      }
    });
    // A summary comes with every token count, context, cache and busy change, and
    // config.set rewrites settings.json in full: the list goes there only when it's different.
    // Quitting closes every tab on the way out (wiring/quit.js): that's not you
    // closing them, so the list stays as it was and they come back next start.
    /** @type {string | null} */
    let openTabsSaved = null;
    let openIds = new Set();
    d.manager.on('tabs', summary => {
      d.sendTabs(summary); // the panel and any popped-out windows (wiring/popouts.js)
      d.clashTabsChanged?.(); // a copy opened or closed: look for clashes again (wiring/clashes.js)
      const saved = summary.filter(t => t.saved && !t.routineId && !t.workflowRunId).map(t => t.id);
      if (!d.CAPTURE && !(/** @type {{ isQuitting?: boolean }} */ (app)).isQuitting && !d.restoringTabs) {
        openTabsSaved ??= JSON.stringify(d.config.get('openTabs') || []);
        const json = JSON.stringify(saved);
        if (json !== openTabsSaved) { openTabsSaved = json; d.config.set({ openTabs: saved }); }
      }
      // A conversation closed: its transcript lines still on their way go down now (history/index.js).
      const open = new Set(summary.map(t => t.id));
      for (const id of openIds) if (!open.has(id)) { d.history?.flush?.(id); forgetTurn(id); }
      openIds = open;
    });
    d.manager.on('aggregate', agg => {
      d.refreshCritter();
      const s = d.wardrobe?.stats;
      if (s && agg.crew.length > s.maxCrew) d.stat('crew-size', { n: agg.crew.length });
      if (s && agg.busy > s.maxParallel) d.stat('parallel', { n: agg.busy });
    });
    d.native?.attach(d.manager); // to-dos ticked off, background commands finishing (wiring/native.js)
    setInterval(() => {
      const stopped = d.manager.stopIdle(d.TAB_IDLE_STOP_MS, Date.now(), id => !!d.keepWarm?.isKept(id));
      if (stopped.length) d.log.info('Stopped idle tabs', `${stopped.length} quiet for ${d.TAB_IDLE_STOP_MS / 60000} min`);
      const compacted = compactIdleTabs(d);
      if (compacted.length) d.log.info('Compacted idle tabs', `${compacted.length} before their cache ran out`);
    }, d.TAB_IDLE_CHECK_MS).unref?.();
  }

  // ---- what each turn changed (changes.js)

  // tabId -> the folder as it was when the turn began
  const turnStarts = new Map();
  // A big repo's first snapshot can take a while. Past this the turn goes ahead
  // without one rather than keep you waiting, and simply has no diff.
  const SNAPSHOT_WAIT_MS = 10000;

  // Every turn's own tool calls, while it runs and a while after: the folder's
  // diff is cut down to them, so a conversation never claims (or undoes) what
  // another one in the same folder wrote meanwhile (changes.scope).
  // [{ tabId, touch, start, end }]
  let touches = [];
  const TOUCH_KEEP_MS = 60 * 60 * 1000;
  const touchOf = tabId => touches.findLast(t => t.tabId === tabId && t.end == null);

  function beginTurn(tab) {
    turnStarts.delete(tab.id);
    d.rewardsBegin?.(tab.id); // what it earns goes on a card at its end (wiring/turn-rewards.js)
    tab.redTests = false; // the crab's red-tests sign waits for this turn's own test run (work-signs.js)
    const now = Date.now();
    touches = touches.filter(t => t.tabId !== tab.id && (t.end == null || now - t.end < TOUCH_KEEP_MS));
    touches.push({ tabId: tab.id, touch: changes.newTouch(), start: now, end: null });
    const cwd = tab.claudeWorktree?.path || tab.session?.cwd;
    if (!cwd || d.CAPTURE) return null;
    // A picture of the dev server as it is, alongside and never in the way (wiring/shots.js).
    // Not for a folder on another computer: its dev server is over there. Its snapshot is
    // taken there, over ssh (changes.js).
    if (!d.remoteService?.placeOf(cwd)) {
      try { d.shotsBeforeTurn?.(tab); } catch (err) { d.log.info(`shots: ${err.message}`); }
    }
    let late = false;
    const turnId = tab.turnId;
    const info = {};
    const taken = changes.snapshot(cwd, info).then(snap => {
      if (info.skipped) d.log.info(`changes: ${info.skipped}`, cwd); // the turn has no diff or Undo, and this is why
      if (snap) d.bugdex?.treeSeen(snap.root, snap.tree); // the code before: a later "fix" back to it is an undo
      if (snap && !late) turnStarts.set(tab.id, { ...snap, turnId });
    });
    return Promise.race([taken, new Promise(r => setTimeout(() => { late = true; r(undefined); }, SNAPSHOT_WAIT_MS))]);
  }

  // A tab closed mid-turn never reaches endTurn: its snapshot of the folder went
  // unread, and its open touch overlapped every later turn in every tab for good,
  // cutting what it had touched out of their diffs. It ends where the tab did.
  function forgetTurn(tabId) {
    turnStarts.delete(tabId);
    d.rewardsForget?.(tabId);
    const mine = touchOf(tabId);
    if (mine) mine.end = Date.now();
  }

  // tabId -> the promise of its last turn's diff being noted, for rewind to wait on.
  const turnEnds = new Map();

  function endTurn(tabId) {
    const p = noteTurnChanges(tabId).finally(() => { if (turnEnds.get(tabId) === p) turnEnds.delete(tabId); });
    turnEnds.set(tabId, p);
    return p;
  }

  async function noteTurnChanges(tabId) {
    const start = turnStarts.get(tabId);
    turnStarts.delete(tabId);
    const mine = touchOf(tabId);
    if (mine) mine.end = Date.now();
    const t = d.manager.tabs.get(tabId);
    const cwd = t?.claudeWorktree?.path || t?.session.cwd;
    if (cwd) fileIndex.forget(cwd); // what it created can be @-mentioned straight away
    if (!start) { d.shotsAfterTurn?.(tabId, null); engineerAfter(tabId, null, { unseen: true }); return; }
    try {
      const end = await changes.snapshot(start.root);
      // Other conversations' turns that overlapped this one (a later edit of theirs, still running, counts too).
      const others = mine ? touches.filter(t => t !== mine && t.start <= mine.end && (t.end == null || t.end >= mine.start)).map(t => t.touch) : [];
      const summary = changes.scope(await changes.summarize(start, end), mine?.touch, others);
      // Tagged with its turn: the diff is worked out after the turn ends, by which
      // time the next message may already be in the transcript (rewind.js).
      const turn = start.turnId ? { turnId: start.turnId } : {};
      // Its files in the steps they were written in (change-story.js), when there's more than one.
      const told = summary && start.turnId ? storyOf(tabId, start.turnId, summary) : null;
      if (summary) d.manager.note(tabId, { kind: 'changes', ...summary, ...turn, ...(told ? { story: told } : {}) });
      // Both ends kept from git gc, so rewinding to before this turn still works weeks on.
      if (end && end.root === start.root && start.turnId) changes.pin(start.root, start.tree, end.tree, start.turnId).catch(() => null);
      if (summary) d.bugdex?.changed(start.root);
      if (end) d.bugdex?.treeSeen(end.root, end.tree);
      // Where the files stood at both ends of the turn, changed or not: a branch
      // from any turn starts its copy from exactly there (branch.js). Not shown.
      if (end && end.root === start.root) d.manager.note(tabId, { kind: 'checkpoint', root: start.root, head: start.head, start: start.tree, endHead: end.head, end: end.tree, ...turn });
      afterChanges(tabId, summary);
    } catch (err) {
      d.log.info(`changes: ${err.message}`);
      afterChanges(tabId, null, { unseen: true });
    }
  }

  function storyOf(tabId, turnId, summary) {
    if (!d.manager.tabs.get(tabId)?.saved) return null; // only a kept conversation has a transcript to read
    try {
      return changeStory.story(changeStory.turnItems(d.history?.load?.(tabId), turnId), summary.root, summary.files);
    } catch (err) {
      d.log.info(`changes: story: ${err.message}`);
      return null;
    }
  }

  // Then what Shellby checks about a turn: the after picture and the tests
  // (wiring/shots.js, checks.js). Neither may get in the way of the rest.
  // seen.unseen: the turn's snapshots couldn't be taken, so a null summary doesn't mean nothing changed.
  function afterChanges(tabId, summary, seen = {}) {
    try {
      d.shotsAfterTurn?.(tabId, summary)?.catch?.(err => d.log.info(`shots: ${err.message}`));
      if (summary) d.surprises?.noteTurn(tabId, summary); // before its checks, which may be the green that proves it
      if (summary) d.afterTurnChecks?.(tabId, summary);
    } catch (err) {
      d.log.info(`checks: ${err.message}`);
    }
    engineerAfter(tabId, summary, seen);
  }

  // Engineer mode keeps each turn's files: a spike's to put back, a decision's to check (wiring/engineer.js).
  function engineerAfter(tabId, summary, seen = {}) {
    d.engineer?.turnChanged(tabId, summary, seen)?.catch?.(err => d.log.info(`engineer: ${err.message}`));
  }

  // ---- the usage meter

  // Whose plan this PC's readings are: the account Claude Code is signed in with
  // here, kept through a check that failed for a moment (ipc/panel.js
  // claudeAccount), null until known. Kept with each reading, so another
  // sign-in's never stands in for yours (syncUsageAccount).
  const ownEmail = () => d.claudeAccount?.() || d.claudeStatus?.email || null;

  function applyUsage(item) {
    d.config.set({ lastUsage: { ...item, account: ownEmail(), at: Date.now() } });
    d.sendEveryWindow('usage', item); // a popped-out conversation's meter too (wiring/popouts.js)
    d.onUsage(item);
    d.refreshOutlook();
    d.tankGauges?.usage(); // the tank's tide gauge
    d.usageService.checkGuards();
  }

  // At most this often a reading is asked for, here or on another computer.
  const USAGE_REFRESH_MS = 2 * 60 * 1000;

  // ---- other computers on another Claude account (usage/accounts.js)

  function accountOfCwd(cwd) {
    const place = d.remoteService?.placeOf(cwd);
    if (!place) return null;
    const list = d.config.get('remoteComputers');
    const computer = (Array.isArray(list) ? list : []).find(c => accounts.hostKey(c?.alias) === accounts.hostKey(place.host)) || null;
    return accounts.accountFor({ place, computer, local: d.claudeStatus });
  }

  const otherUsage = () => accounts.othersView(d.config.get('remoteComputers'), d.config.get('usageByHost'), d.claudeStatus);

  function applyOtherUsage(account, item) {
    if (!item.fiveHour && !item.sevenDay) return; // nothing a meter could show
    d.config.set({ usageByHost: accounts.withReading(d.config.get('usageByHost'), account, item, Date.now()) });
    d.sendEveryWindow('usage:other', otherUsage());
  }

  // get_usage over ssh, as refreshUsage does here: at most every couple of minutes a computer.
  const otherProbes = new Map(); // host key -> its probe while one runs
  const otherProbedAt = new Map(); // host key -> when it was last asked, answered or not
  function probeOther(account) {
    const key = accounts.hostKey(account.host);
    const last = Math.max(accounts.readingFor(d.config.get('usageByHost'), account)?.at || 0, otherProbedAt.get(key) || 0);
    if (otherProbes.has(key) || d.config.get('crabOnly') || Date.now() - last < USAGE_REFRESH_MS) return;
    const cmd = d.remoteService?.probeCommand(account.host, usage.PROBE_ARGS);
    if (!cmd) return;
    const started = Date.now();
    otherProbedAt.set(key, started);
    otherProbes.set(key, usage.probe({ exe: cmd.exe, args: cmd.args, env: cmd.env, cwd: os.homedir(), timeout: 45_000 }).then(u => {
      // A turn there may have reported fresher numbers while we waited.
      const now = accounts.readingFor(d.config.get('usageByHost'), account)?.at || 0;
      if (u && now < started) applyOtherUsage(account, u);
    }).catch(err => d.log.info(`usage on ${account.host}: ${err.message}`)).finally(() => otherProbes.delete(key)));
  }

  // The computers you have a conversation open on.
  function refreshOtherUsage() {
    const seen = new Set();
    for (const tab of d.manager?.tabs?.values() || []) {
      const other = accountOfCwd(tab.session?.cwd);
      if (!other || seen.has(accounts.hostKey(other.host))) continue;
      seen.add(accounts.hostKey(other.host));
      probeOther(other);
    }
  }

  // The meter only moves when a turn reports usage, so usage spent elsewhere
  // (another device, the terminal) would wait for your next prompt. Ask Claude
  // Code directly (usage/index.js: no message is sent, so it costs nothing) when the
  // panel comes up, after the PC wakes and at startup, at most every couple of
  // minutes. Not counted against a tab: no turn of Shellby's spent it.
  /** @type {Promise<void> | null} */
  let usageProbe = null;
  function refreshUsage() {
    refreshOtherUsage();
    const last = d.config.get('lastUsage')?.at || 0;
    if (usageProbe || d.config.get('crabOnly') || Date.now() - last < USAGE_REFRESH_MS) return;
    const exe = d.FAKE_CLI ? process.env.SHELLBY_NODE || 'node' : d.claudeExe();
    if (!exe) return;
    const started = Date.now();
    const owner = ownEmail();
    usageProbe = usage.probe({ exe, argsPrefix: d.FAKE_CLI ? [d.FAKE_CLI] : [], cwd: os.homedir() }).then(u => {
      usageProbe = null;
      // Signed in as someone else meanwhile: that reading was the last account's.
      // syncUsageAccount found this probe still running, so ask again for the new one.
      // A probe started before the account was known (at boot) read whoever is signed in now.
      if (owner && !accounts.sameEmail(owner, ownEmail())) { refreshUsage(); return; }
      // A turn may have reported fresher numbers while we waited.
      if (u && (d.config.get('lastUsage')?.at || 0) < started) applyUsage(u);
    });
  }

  // The sign-in changed (ipc/panel.js recheckClaude, and at boot): a reading
  // taken under another account goes, meters and all, and this one's is asked
  // for now instead of after the usual couple of minutes. Shellby closed on one
  // account and opened on another (a switch on another device, a /login in a
  // terminal) is caught the same way, since the reading says whose it was.
  function syncUsageAccount() {
    if (d.CAPTURE || d.FAKE_CLI) return; // a faked status never changes account
    if (!accounts.usageStale(d.config.get('lastUsage'), d.claudeStatus)) return;
    d.log.info('Usage reading was another account\'s', 'reading again');
    d.config.set({ lastUsage: null });
    d.usagePlan?.forgetReading();
    for (const tab of d.manager?.tabs?.values() || []) tab.usageTold = undefined; // the "plan running high" note is per account
    d.sendEveryWindow('usage', { kind: 'usage', cleared: true });
    d.refreshOutlook();
    d.tankGauges?.usage();
    refreshUsage();
  }

  function watchUsage() {
    // A sign-in changed elsewhere is looked for first (ipc/panel.js watchSignIn),
    // so opening the panel shows the right account without waiting for its timer.
    const look = () => { d.watchSignIn?.(); refreshUsage(); };
    d.panel.on('show', look);
    d.panel.on('focus', look);
    powerMonitor.on('resume', look);
    refreshUsage();
  }

  return { SNAPSHOT_WAIT_MS, accountOfCwd, beginTurn, openTouch: touchOf, createManager, currentCwd, endTurn, otherUsage, refreshUsage, syncUsageAccount, toolPicture, turnEnds, turnStarts, watchUsage };
}

module.exports = { wireSessions };
