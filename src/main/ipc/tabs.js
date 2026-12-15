// Conversation tabs: opening, ordering, compacting, and what each turn changed
// (changes.js). Kept out of main.js, which only wires it up.
const { app } = require('electron');
const { ID, PATH, bool, either, list, num, obj, oneOf, opt, str, text } = require('../ipc-args');
const fs = require('fs');
const os = require('os');
const changes = require('../changes');
const { effectiveAfter } = require('../step-undo');
const ctx = require('../context');
const freshtab = require('../freshtab');
const { gitState } = require('../wiring/chatlink');
const editor = require('../editor');
const quiz = require('../quiz');
const problems = require('../problems');
const panes = require('../../renderer/shared/panes');
const harnesses = require('../harness/registry');
const { run: runCli, skipSettings } = require('../claude/cli');
const { selectedNote } = require('../viewer');
const { isModel } = require('../models');
const localTab = require('../local/tab');
const { findSession } = require('../worktrees/claude-session');
const { CLASS_WORDS } = require('../model-pick');
const teamUp = require('../taskboard/team-up');

// The most queued messages that go in at once, and files across all of them (as one task:send).
const MAX_STEERS = 20;
const MAX_STEER_FILES = 20;
// What Claude is told when you say no: a reason, or your notes on its plan.
const MAX_DENY_MESSAGE = 4000;
// What the Plan beside the chat tells Claude with a message, at most (your skips, pins, steps and notes).
const MAX_PLAN_NOTE = 12_000;
// Controls, zero-width, bidi and tag characters; a newline stays (viewer-read.js PICK_UNSAFE, less \n).
const PLAN_UNSEEN = /[\0-\x09\x0b-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/gu;
// The most a message from the box may run to before it's cut (d.PANEL_MAX_TEXT is 50,000).
const MAX_SENT_TEXT = 200_000;
// A turn's changes as the feed names them (copy-service.js changeRef checks them against history).
const CHANGE_REF = obj({ tabId: ID, root: opt(PATH), before: opt(str({ max: 200 })), after: opt(str({ max: 200 })), file: opt(PATH) });
const QUEUED = obj({ id: opt(ID), text: opt(text(MAX_SENT_TEXT)), attachments: opt(list(PATH, 100)) });

/**
 * The agent's name as Claude Code takes it (--agent): as listed, or a plugin's
 * one by its own name when only one plugin has it. Before any conversation has
 * said what it has (listed null), the name is taken as given. -> name | null
 * @param {string} name
 * @param {string[] | null | undefined} listed
 */
function agentName(name, listed) {
  if (!/^[\w][\w:.-]{0,119}$/.test(name)) return null;
  if (!Array.isArray(listed)) return name;
  if (listed.includes(name)) return name;
  const plugin = listed.filter(a => a.endsWith(`:${name}`));
  return plugin.length === 1 ? plugin[0] : null;
}

/**
 * Close a conversation and everything that runs with it: the panel's ×, and the
 * phone's Close (wiring/pocket.js).
 */
function closeTab(d, tabId) {
  // Its held messages go with it, the way its queue does.
  const list = d.heldList();
  if (list.some(h => h.kind === 'message' && h.tabId === tabId)) d.saveHeld(list.filter(h => !(h.kind === 'message' && h.tabId === tabId)));
  d.manager.interrupt(tabId);
  d.cancelChecks(tabId); // its tests stop with it
  const tab = d.manager.tabs.get(tabId);
  d.closePopout(tabId); // in a window of its own: that goes too
  d.manager.close(tabId);
  // A Next up draft closed unsent: its empty copy goes with it (wiring/projects.js).
  if (tab?.unsentCopy) d.dropUnsentCopy?.(tab).then(gone => { if (gone) d.backlogTabClosed?.(tabId); }).catch(e => d.log.info(`unsent copy: ${e.message}`));
  d.routineTabs.delete(tabId);
  d.queueTabs.delete(tabId);
  // A queued task you closed mid-run: the queue moves on to the next one.
  d.queueWaits.get(tabId)?.({ ok: false, interrupted: true, closed: true });
  d.queueWaits.delete(tabId);
  d.workflows?.onTabClosed(tabId);
  d.debugMode?.tabClosed(tabId); // its debug receiver stops listening
  d.bugdex?.tabClosed(tabId); // the bugs it spotted got away with it
  d.remote?.settleTab(tabId);
  return true;
}

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 */
function registerTabsIpc(ipcMain, d) {
  // ---- tabs
  ipcMain.handle('tab:new', (_e, opts = {}) => {
    // A folder is only accepted if it's a project Shellby already tracks (e.g. a nudge's "pick up where you left off").
    const known = d.isStr(opts?.cwd) && d.knownFolder(opts.cwd) && fs.existsSync(opts.cwd);
    // One of your agents to run it (Toolbox → Chat as), by the name Claude Code lists
    // it under ("feature-dev:code-reviewer" for a plugin's "code-reviewer").
    const agent = d.isStr(opts?.agent) ? agentName(opts.agent, d.lastInit?.agents) : null;
    if (d.isStr(opts?.agent) && !agent) return { ok: false, error: `Claude Code doesn't list an agent called ${opts.agent.slice(0, 80)}.` };
    if (agent && !d.claudeSupports('--agent')) return { ok: false, error: "This Claude Code can't hand a conversation to an agent. Update it, then try again." };
    // Another agent's CLI to run it on (harness/registry.js): only one Shellby knows, and only once it's installed.
    const harness = d.isStr(opts?.harness) ? harnesses.byId(opts.harness) : null;
    if (d.isStr(opts?.harness) && opts.harness !== harnesses.CLAUDE && !harness) return { ok: false, error: "Shellby doesn't know that agent." };
    if (harness && !d.FAKE_ACP && !harnesses.commandFor(harness.id)) return { ok: false, error: `${harness.name} isn't installed. In a terminal: ${harness.install}`, install: harness.install };
    if (harness && agent) return { ok: false, error: 'An agent of your own runs on Claude Code only.' };
    try { return { ok: true, tabId: d.openTab({ ...(known ? { cwd: opts.cwd } : {}), ...(agent ? { agent } : {}), ...(harness ? { harness: harness.id } : {}) }).id }; } catch (err) { return { ok: false, error: err.message }; }
  }, [opt(obj({ cwd: opt(PATH), agent: opt(str({ max: 200 })), harness: opt(ID) }))]);
  // The agents a conversation can run on besides Claude Code, and whether each is installed (harness/registry.js).
  ipcMain.handle('harness:list', () => harnesses.listHarnesses().map(h => (d.FAKE_ACP ? { ...h, installed: true } : h)));
  // Safe mode for one conversation (sessions.js setSafeMode), from the tab menu.
  ipcMain.handle('tab:safe', (_e, { tabId, on } = {}) => (d.isStr(tabId) ? d.manager.setSafeMode(tabId, on === true) : { ok: false, error: 'Which conversation?' }), [obj({ tabId: ID, on: opt(bool) })]);
  ipcMain.handle('tab:close', (_e, tabId) => d.isStr(tabId) && closeTab(d, tabId), [ID]);
  // Dragging a tab along the strip. The order lives in the manager, and the
  // `tabs` listener in main.js writes it back to `openTabs`, so it survives a restart.
  ipcMain.handle('tab:reorder', (_e, { tabId, beforeId } = {}) =>
    d.isStr(tabId) && d.manager.reorder(tabId, d.isStr(beforeId) ? beforeId : null), [obj({ tabId: ID, beforeId: opt(ID) })]);
  ipcMain.on('tab:seen', (_e, tabId) => { if (d.isStr(tabId)) d.manager.markRead(tabId); }, [ID]);
  // The conversation on screen: the Stream Deck's Stop and Bring it home follow it (deck.js).
  ipcMain.on('tab:shown', (_e, tabId) => { if (d.isStr(tabId) && d.manager.tabs.has(tabId)) d.deckShownTab(tabId); }, [ID]);
  // The split view as it stands (tab-panes.js), for the next start. Cleaned
  // here too, against the conversations open: config only ever holds a grid
  // within the caps, of tabs that exist, and only a split (one pane writes
  // nothing). Main's tab order becomes each pane's tabs in turn, one pane's
  // included, so openTabs comes back in that order. Quitting and updating
  // close every tab with the panel still up (wiring/quit.js, wiring/tray.js),
  // and it sends the grid shrinking as they go: that's not you closing panes,
  // so, as with openTabs (wiring/sessions.js), the split stays as it was.
  ipcMain.on('panes:layout', (e, layout) => {
    if (/** @type {{ isQuitting?: boolean }} */ (app).isQuitting) return;
    // A conversation's own window has its panes too, never saved: only its tabs' order is kept.
    const out = !!d.isPopout?.(e.sender);
    const clean = panes.clean(layout, out ? d.popoutTabs(e.sender) : [...d.manager.tabs.keys()]);
    if (clean) d.manager.setOrder(panes.tabIds(clean.grid));
    if (out) return;
    const keep = clean && panes.count(clean.grid) > 1 ? clean : null;
    if (JSON.stringify(keep) === JSON.stringify(d.config.get('paneLayout') ?? null)) return;
    d.config.set({ paneLayout: keep });
  }, [obj({ grid: list(Array.isArray, 16), sizes: opt(obj()) })]);
  // The layouts you saved by name (shapes only, no conversations): the list
  // as it stands, after saving `list` if one is given. Cleaned on the way in.
  ipcMain.handle('panes:shapes', (_e, list) => {
    if (list !== undefined) {
      const keep = panes.cleanShapes(list);
      if (JSON.stringify(keep) !== JSON.stringify(d.config.get('paneShapes') ?? [])) d.config.set({ paneShapes: keep });
    }
    return panes.cleanShapes(d.config.get('paneShapes'));
  }, [opt(list(obj({ name: text(400), cols: list(obj(), 16) }), 50))]);
  // A conversation in a window of its own (wiring/popouts.js). x, y: where it was
  // dropped, in screen pixels; carry: what was typed in the panel but not sent.
  ipcMain.handle('tab:pop-out', (_e, { tabId, x, y, carry } = {}) => {
    if (!d.isStr(tabId) || !d.manager.tabs.has(tabId)) return { ok: false, error: 'That conversation is closed.' };
    d.setCarry(tabId, carry);
    return { ok: d.popOut(tabId, { x, y }) };
  }, [obj({ tabId: ID, x: opt(num()), y: opt(num()), carry: opt(obj()) })]);
  // One conversation back into the panel, with whatever was typed there.
  ipcMain.on('tab:pop-in', (e, { tabId, carry } = {}) => {
    if (!d.isStr(tabId) || !d.popoutTabs(e.sender).includes(tabId)) return;
    d.setCarry(tabId, carry);
    d.popIn(tabId);
  }, [obj({ tabId: ID, carry: opt(obj()) })]);
  // Its window's own ×: every conversation in it, each with whatever was typed there.
  // front: the one that was up. Any it doesn't name come back too.
  ipcMain.on('popout:home', (e, { front, carries = [] } = {}) => {
    const own = new Set(d.popoutTabs(e.sender));
    for (const c of carries) if (own.has(c.tabId)) d.setCarry(c.tabId, c.carry);
    d.closeHome(e.sender, front);
  }, [obj({ front: opt(ID), carries: opt(list(obj({ tabId: ID, carry: opt(obj()) }), 200)) })]);
  // The review inbox (review-inbox.js): you've looked at its latest changes, or want them back in the list.
  // after: the changes you looked at. Newer ones that landed meanwhile stay unreviewed.
  ipcMain.handle('tab:reviewed', (_e, { tabId, reviewed = true, after = null } = {}) =>
    d.isStr(tabId) && d.manager.setReviewed(tabId, reviewed !== false, d.isStr(after) ? after : null), [obj({ tabId: ID, reviewed: opt(bool), after: opt(ID) })]);

  // The effort chip: this conversation's own effort ('' is Auto).
  ipcMain.handle('tab:effort', (_e, { tabId, effort } = {}) => {
    try { d.isStr(tabId) && d.manager.setTabEffort(tabId, effort); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
  }, [obj({ tabId: ID, effort: opt(text(40)) })]);

  // This conversation's model, from the model chip or /model ('' is Claude Code's default), or outlook.js "Use Sonnet for this one".
  ipcMain.handle('tab:model', async (_e, { tabId, model } = {}) => {
    try { return d.isStr(tabId) && typeof model === 'string' ? await d.manager.setTabModel(tabId, model, { byYou: true }) : { ok: false, error: 'Which conversation?' }; } catch (err) { return { ok: false, error: err.message }; }
  }, [obj({ tabId: ID, model: text(200) })]);

  // The model chip's On this PC section: this conversation on a local model, before its first message (sessions.js setTabLocal).
  ipcMain.handle('tab:local', (_e, { tabId, model }) => {
    try { return d.manager.setTabLocal(tabId, model); } catch (err) { return { ok: false, error: err.message }; }
  }, [obj({ tabId: ID, model: str({ max: 200 }) })]);

  // Continue on Claude: a local conversation's record, for a new Claude one to read (local/tab.js continuePrompt).
  ipcMain.handle('tab:continue-on-claude', (_e, tabId) => {
    const tab = d.manager.tabs.get(tabId);
    if (!tab?.localTarget) return { ok: false, error: 'This conversation is already on Claude.' };
    const sessionId = tab.session.sessionId;
    if (!sessionId) return { ok: false, error: 'Nothing to carry on yet: send it a message first.' };
    const transcript = findSession({ configDir: d.claudeConfigDir(), sessionId, prefer: [tab.session.cwd] });
    if (!transcript) return { ok: false, error: 'Claude Code has no record of this conversation on this PC.' };
    return { ok: true, cwd: tab.session.cwd, prompt: localTab.continuePrompt({ model: tab.localTarget.model, transcript }) };
  }, [ID]);

  // fromQueue: the panel's queue sending what you left behind a turn, by itself.
  // model: this one turn on a cheaper model, as you picked on the card (model-pick.js) or as
  // "always" for its kind of message (modelBy 'always', modelCls); never any other way.
  ipcMain.handle('task:send', async (_e, { tabId, text, attachments, selected, fromQueue, model, modelBy, modelCls, planNote, teamUp: teamAsked } = {}) => {
    text = String(text || '').trim().slice(0, d.PANEL_MAX_TEXT);
    const turnModel = typeof model === 'string' && model && isModel(model) ? model : null;
    const by = modelBy === 'always' ? 'always' : 'you';
    const cls = typeof modelCls === 'string' && modelCls in CLASS_WORDS ? modelCls : null;
    const files = (Array.isArray(attachments) ? attachments : []).filter(d.isStr).slice(0, 20);
    if (!text && !files.length) return { ok: false, error: 'Type a task first.' };
    // You're back: Keep warm's job is done. Not for a message you queued before you left.
    if (fromQueue !== true) d.keepWarm?.userSent();
    try {
      // A folder on another computer runs Claude Code there, so this PC needn't have it.
      const ready = (d.claudeStatus?.installed && d.claudeStatus?.loggedIn) || !!d.remoteService?.placeOf(d.currentCwd());
      if (ready && (!d.isStr(tabId) || !d.manager.tabs.has(tabId))) tabId = d.openTab({ tabId: d.isStr(tabId) ? tabId : undefined }).id;
    } catch (err) {
      return { ok: false, error: err.message };
    }
    // The file picked in All files goes along as one line, once main has found it is a file in
    // the conversation's folder (viewer.js selectedNote). A folder on another computer has none here,
    // and a /command goes as typed.
    const cwd = d.manager.tabs.get(tabId)?.session?.cwd;
    const picked = d.isStr(selected) && d.isStr(cwd) && !text.startsWith('/') && !d.remoteService?.placeOf(cwd) ? await selectedNote(cwd, selected) : null;
    // What you changed in the Plan beside the chat (plan-dock.js) goes after it, the same way.
    // Nothing in it Claude reads that you can't see (the renderer strips these too: shared/plan-dock.js).
    const plan = d.isStr(planNote) ? planNote.replace(PLAN_UNSEEN, '').trim() || null : null;
    // Team up (taskboard/team-up.js): this one message's work goes out to helper
    // conversations, once you agree to the parts. Refused before anything is sent.
    /** @type {string | null} */
    let team = null;
    if (teamAsked === true && !text.startsWith('/')) {
      const tab = d.manager.tabs.get(tabId);
      const refusal = teamUp.teamUpRefusal({
        boardOn: d.config.get('taskBoard') !== false && !d.config.get('crabOnly'),
        selfAware: d.config.get('selfAware') !== false,
        harness: tab?.harness, local: !!tab?.localTarget,
        // Fixed when the tab opened (sessions.js getSelfAware): turning the board on since doesn't add them.
        boardTools: !!tab?.session?.mcp?.tools?.some(/** @param {{ name: string }} t */ t => t.name === 'post_task'),
      });
      if (refusal) return { ok: false, error: refusal };
      team = teamUp.teamUpNote();
    }
    const note = [picked, plan, team].filter(Boolean).join('\n\n') || null;
    const r = d.sendToTab(tabId, text, files, { note, model: turnModel, modelBy: by, modelCls: cls });
    if (r.ok) d.firstRunStep?.('message'); // First steps (first-run.js)
    return r.ok ? { ok: true, tabId: r.tabId, turnId: r.turnId } : r;
  }, [obj({ tabId: opt(ID), text: opt(text(MAX_SENT_TEXT)), attachments: opt(list(PATH, 100)), selected: opt(PATH), fromQueue: opt(bool), model: opt(text(100)), modelBy: opt(text(20)), modelCls: opt(text(40)), planNote: opt(text(MAX_PLAN_NOTE)), teamUp: opt(bool) })]);
  // A cheaper model for a small message, asked before it goes (model-pick.js): whether to ask, what the
  // message usually takes on the tab's model and on Haiku, and the card's words. files: how many are attached.
  ipcMain.handle('tab:model-suggest', (_e, { tabId, text: typed, files, ultracode }) => d.usagePlan.suggestModel(tabId, typed, { files: Number.isInteger(files) ? files : 0, ultracode: ultracode === true }),
    [obj({ tabId: ID, text: text(50000), files: opt(v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20), ultracode: opt(v => typeof v === 'boolean') })]);
  // The nudge under a repeated read (read-nudge.js): "Not this one" (it rests a week either way) or "Never for this file".
  ipcMain.handle('lean:nudge-answer', (_e, { tabId, rel, answer }) => d.readNudge.answer(tabId, rel, answer),
    [obj({ tabId: ID, rel: str({ max: 2000 }), answer: v => v === 'not' || v === 'never' })]);
  // What's queued behind the turn that's running, to go in at Claude's next step
  // (sessions.js steer). A /command can't go in mid-turn: it, and all after it, wait.
  ipcMain.on('task:steer', (_e, { tabId, turnId, items } = {}) => {
    if (!d.isStr(tabId) || !d.isStr(turnId) || !Array.isArray(items)) return;
    const list = [];
    let filesLeft = MAX_STEER_FILES;
    for (const m of items.slice(0, MAX_STEERS)) {
      const text = typeof m?.text === 'string' ? m.text.trim().slice(0, d.PANEL_MAX_TEXT) : '';
      const files = (Array.isArray(m?.attachments) ? m.attachments : []).filter(d.isStr);
      // Past the cap, the rest wait for the turn to end and go the usual way.
      if (!d.isStr(m?.id) || m.id.length > 64 || text.startsWith('/') || (!text && !files.length) || files.length > filesLeft) break;
      filesLeft -= files.length;
      // !! sends a message that starts with !, as task:send does.
      list.push({ id: m.id, text: text.startsWith('!!') ? text.slice(1) : text, attachments: files });
    }
    d.manager.steer(tabId, turnId, list);
  }, [obj({ tabId: ID, turnId: ID, items: list(QUEUED, 500) })]);
  // A queued message taken back: by its id, so one Claude already has can't be. -> { ok } | { ok: false, taken: true }.
  ipcMain.handle('task:unsteer', (_e, { tabId, id } = {}) => {
    if (!d.isStr(tabId) || !d.isStr(id)) return { ok: false };
    return d.manager.unsteer(tabId, id) ? { ok: true } : { ok: false, taken: true };
  }, [obj({ tabId: ID, id: ID })]);
  // Your Stop ends a parked pause too, even with a Keep warm ping running on it (session/pause.js).
  ipcMain.on('task:stop', (_e, tabId) => { if (d.isStr(tabId)) { d.manager.tabs.get(tabId)?.session.clearParked?.(); d.manager.interrupt(tabId); } }, [ID]);
  // Pause at the end of the step he's on, and Continue a held pause (session/pause.js). -> { ok } | { ok: false, error }
  ipcMain.handle('task:pause', (_e, tabId) => d.manager.pause(tabId), [ID]);
  ipcMain.handle('task:resume', (_e, tabId) => d.manager.resume(tabId), [ID]);
  // A crowded conversation: Claude writes a summary, then onResult starts it fresh.
  ipcMain.handle('tab:fresh', (_e, tabId) => {
    const tab = d.isStr(tabId) && d.manager.tabs.get(tabId);
    if (!tab?.saved) return { ok: false, error: 'That conversation has nothing to sum up yet.' };
    if (tab.session.busy) return { ok: false, error: 'Let him finish first.' };
    try {
      d.manager.send(tabId, ctx.HANDOFF_ASK, { kind: 'user', text: 'Start fresh with a summary' });
      tab.freshWanted = true; // after send: its prepareTurn clears the flag
      // XP only past the crowded mark: starting fresh sooner throws away context for nothing.
      tab.freshCrowded = (tab.session.context?.pct ?? 0) >= ctx.CROWDED_PCT;
      d.wake();
      return { ok: true, text: 'Start fresh with a summary' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }, [ID]);
  // What this conversation has cost so far, for the context chip's menu (turncost.js).
  ipcMain.handle('tab:cost', (_e, tabId) => (d.isStr(tabId) ? d.tabCost(tabId) : null), [ID]);

  // A fresh tab with a summary Shellby writes (freshtab.js): offered while you
  // type, when the context is well filled and the message reads as a new topic.
  // force: you asked for it (the context chip's menu), so the summary comes whatever it reads like.
  // -> { offer, pct, summary: { text, tokens, counts }, saved, topic } (summary only with an offer)
  ipcMain.handle('tab:handoff-offer', async (_e, { tabId, text: typed, force = false }) => {
    const tab = d.manager.tabs.get(tabId);
    if (!tab?.saved) return { offer: false, pct: null };
    const pct = tab.session.context?.pct ?? null;
    // Under the mark there's nothing to offer: no need to read the transcript for every pause in typing.
    const base = Number.isFinite(tab.session.contextBase) ? tab.session.contextBase : 0;
    const grown = Math.max(0, (tab.session.context?.tokens || 0) - base);
    if (!force && !freshtab.isHeavy({ pct, grown })) return { offer: false, pct };
    const items = d.history.load(tabId);
    const topic = freshtab.looksNewTopic(typed, freshtab.recentOf(items));
    if (!force && !freshtab.shouldOffer({ pct, grown, topic })) return { offer: false, pct, topic };
    // Where it worked, uncommitted files named: the new tab may get a copy of its own and not see them.
    const git = await gitState(tab.worktree?.path || tab.session.cwd).catch(() => null);
    // Its id only when the new tab has read_chat to look back with (the task board's chat tools).
    const readable = d.config.get('taskBoard') !== false && !d.config.get('crabOnly');
    const summary = freshtab.summarize(items, { title: tab.title, git, from: { id: readable ? tab.id : '' } });
    return { offer: true, pct, topic, summary, saved: freshtab.saved(tab.session.context?.tokens, summary.tokens) };
  }, [obj({ tabId: ID, text: text(50000), force: opt(v => typeof v === 'boolean') })]);
  // The new tab, in the old one's folder, with the summary (as you edited it) and your message as its first turn.
  // -> { ok, tabId, turnId, text } (text: what went, for the feed) | { ok: false, error }
  ipcMain.handle('tab:handoff-start', (_e, { tabId, summary, text: typed, attachments }) => {
    const tab = d.manager.tabs.get(tabId);
    if (!tab) return { ok: false, error: 'That conversation is closed.' };
    const message = freshtab.firstMessage(summary, typed);
    // Named for what you asked, not for the summary's first line; with nothing asked, for where it came from.
    const title = freshtab.titleFor(typed, tab.title);
    try {
      // The project itself, not this tab's copy: the new tab gets a copy of its own when the setting says.
      const fresh = d.openTab({ cwd: tab.worktree?.originalCwd || tab.session.cwd });
      const r = d.sendToTab(fresh.id, message, (attachments || []).filter(d.isStr).slice(0, 20));
      if (!r.ok) { d.manager.close(fresh.id); return { ok: false, error: r.error }; }
      d.manager.rename(fresh.id, title);
      return { ok: true, tabId: fresh.id, turnId: r.turnId, text: message, title: d.manager.tabs.get(fresh.id)?.title || title };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }, [obj({ tabId: ID, summary: text(freshtab.MAX_SUMMARY * 4), text: text(50000), attachments: opt(list(PATH, 20)) })]);
  ipcMain.handle('task:permission', (_e, { tabId, requestId, decision, message, answers } = {}) => {
    if (!d.isStr(tabId) || !d.isStr(requestId) || !['allow', 'always', 'deny'].includes(decision)) return false;
    // AskUserQuestion answers: a small plain object of question -> answer strings.
    const clean = answers && typeof answers === 'object' && !Array.isArray(answers)
      ? Object.fromEntries(Object.entries(answers).slice(0, 10).filter(([q, a]) => d.isStr(q) && typeof a === 'string'))
      : undefined;
    // Up to a page: notes on a plan go back to Claude as the reason it wasn't approved (feed-logic.js planNotesMessage).
    return d.answerPermission(tabId, requestId, decision, { message: typeof message === 'string' ? message.slice(0, MAX_DENY_MESSAGE) : undefined, answers: clean });
  }, [obj({ tabId: ID, requestId: ID, decision: oneOf('allow', 'always', 'deny'), message: opt(text(MAX_SENT_TEXT)), answers: opt(obj()) })]);

  // ---- what a turn changed
  ipcMain.handle('changes:diff', (_e, raw) => diffChanges(raw), [CHANGE_REF]);
  // Also the phone's (wiring/pocket.js): one way to read a turn's diff.
  function diffChanges(raw) {
    const ref = d.changeRef(raw);
    if (!ref) return { error: "That isn't a change from this conversation." };
    // Once part of a file has been taken back, its diff shows what's left.
    const items = ref.file ? d.history.load(ref.tabId) : [];
    const partly = items.some(i => i?.kind === 'undone-hunk' && i.after === ref.after && i.before === ref.before && i.file === ref.file);
    return changes.patchFor(partly ? effectiveAfter(items, ref) : ref);
  }
  d.diffChanges = diffChanges;
  // Take back one hunk of one file: main re-reads the diff and checks the
  // hunk's header still matches what the panel showed (changes.undoHunk).
  ipcMain.handle('changes:undo-hunk', async (_e, raw) => {
    const ref = d.isStr(raw?.file) ? d.changeRef(raw) : null;
    if (!ref) return { ok: false, error: "That isn't a file from this conversation's changes." };
    if (ref.retired) return { ok: false, error: 'That copy has been tidied away, and its work is in your checkout now. Undo it there with git.' };
    if (ref.status && ref.status !== 'M') return { ok: false, error: 'Only a changed file can be taken back a part at a time.' };
    const tab = d.manager.tabs.get(ref.tabId);
    if (d.manager.isBusy(ref.tabId)) return { ok: false, error: 'Let him finish first, then undo.' };
    if (tab?.undoingStep) return { ok: false, error: 'Already undoing.' };
    const items = d.history.load(ref.tabId);
    if (items.some(i => i?.kind === 'undone' && i.after === ref.after)) return { ok: false, error: 'That whole turn has been undone already.' };
    const turnId = items.find(i => i?.kind === 'changes' && i.after === ref.after && i.before === ref.before)?.turnId;
    if (tab) tab.undoingStep = true;
    try {
      const r = await changes.undoHunk(effectiveAfter(items, ref), { hunk: raw.hunk, header: raw.header });
      if (!r.ok) return r;
      d.manager.note(ref.tabId, { kind: 'undone-hunk', ...(turnId ? { turnId } : {}), before: ref.before, after: ref.after, file: ref.file, to: r.to });
      return { ok: true };
    } finally {
      if (tab) tab.undoingStep = false;
    }
  }, [obj({ tabId: ID, file: PATH, hunk: num({ int: true, min: 0 }), header: str({ max: 1000 }) })]);
  // "Quiz me" on a turn's changes (quiz.js): Claude writes the questions from the
  // diff, and the answers stay here until each one is picked.
  ipcMain.handle('quiz:start', async (_e, raw) => {
    const ref = d.changeRef(raw);
    const tab = ref && d.manager.tabs.get(ref.tabId);
    if (!ref || !tab) return { ok: false, error: "That isn't a change from this conversation." };
    const item = d.history.load(ref.tabId).find(i => i.kind === 'changes' && i.after === ref.after && i.before === ref.before);
    if (!quiz.worthIt(item?.added, item?.removed)) return { ok: false, error: 'That change is too small for a quiz.' };
    if (tab.quizAsking) return { ok: false, error: 'One quiz at a time: the last one is still being written.' };
    const p = await changes.patchFor(ref);
    if (p.error) return { ok: false, error: p.error };
    const s = tab.session;
    tab.quizAsking = true;
    let r;
    try {
      r = await quiz.ask({ patch: p.patch, truncated: p.truncated, cwd: s.cwd, lean: skipSettings(os.homedir()) },
        (args, timeout, opts) => {
          const viaClaude = (a, t, o) => runCli(s.exePath(), [...(s.argsPrefix || []), ...a], t, o);
          // The conversation's own CLI answers unless the local model is set to write quizzes (local/model.js).
          return d.localDrafts ? d.localDrafts(args, timeout, { ...opts, local: 'quiz', via: viaClaude }) : viaClaude(args, timeout, opts);
        });
    } finally { tab.quizAsking = false; }
    if (r.detail) d.log.warn(`quiz: ${r.detail}`);
    if (!r.ok) return { ok: false, error: r.error };
    tab.quiz = { after: ref.after, lines: (Number(item.added) || 0) + (Number(item.removed) || 0), ...quiz.start(r.questions) };
    return { ok: true, questions: quiz.view(r.questions) };
  }, [CHANGE_REF]);
  ipcMain.handle('quiz:pick', (_e, { tabId, after, question, choice } = {}) => {
    const tab = d.isStr(tabId) && d.manager.tabs.get(tabId);
    if (!tab?.quiz || tab.quiz.after !== after) return { error: 'That quiz has gone. Ask for a new one.' };
    const r = quiz.pick(tab.quiz, question, choice);
    if (r.error) return { error: r.error };
    tab.quiz = r.state;
    if (r.done) {
      if (quiz.passed(r.state)) d.awardXp('quiz', { label: tab.title });
      d.reviewQuiz?.({ tabId, after, lines: r.state.lines, passed: quiz.passed(r.state) }); // review mastery (wiring/review.js)
      tab.quiz = null;
    }
    return { right: r.right, answer: r.answer, why: r.why, done: r.done, score: r.score };
  }, [obj({ tabId: ID, after: opt(str({ max: 200 })), question: num({ int: true, min: 0 }), choice: num({ int: true, min: 0 }) })]);
  ipcMain.handle('changes:undo', (_e, raw) => undoChanges(raw), [CHANGE_REF]);
  // Also the phone's (wiring/pocket.js): one way to undo a turn.
  async function undoChanges(raw) {
    const ref = d.changeRef(raw);
    if (!ref) return { ok: false, error: "That isn't a change from this conversation." };
    if (ref.retired) return { ok: false, error: 'That copy has been tidied away, and its work is in your checkout now. Undo it there with git.' };
    if (d.manager.isBusy(ref.tabId)) return { ok: false, error: 'Let him finish first, then undo.' };
    if (d.manager.tabs.get(ref.tabId)?.undoingStep) return { ok: false, error: 'Already undoing.' };
    // Read before the undo is noted: what that turn changed and what you'd asked for.
    const lesson = d.correctionFromTurns?.(ref.tabId, 'undo', { afters: [ref.after] });
    // After an Undo to here, the turn's work stands at that step, not at its end (step-undo.js).
    const r = await changes.undo(effectiveAfter(d.history.load(ref.tabId), ref));
    if (r.ok) {
      d.manager.note(ref.tabId, { kind: 'undone', after: ref.after, restored: r.restored });
      d.noteCorrection?.(ref.tabId, lesson); // a correction: twice in one place and he offers a rule (corrections.js)
    }
    return r;
  }
  d.undoChanges = undoChanges;
  // Undo to here: the files back to a checkpoint before one step of a turn (wiring/step-undo.js).
  ipcMain.handle('changes:undo-step', (_e, raw) => d.stepUndo.undoStep(raw), [obj({ tabId: ID, turnId: ID, toolId: ID })]);
  // The project's own tests, on demand, whatever the setting says (wiring/checks.js).
  ipcMain.handle('checks:run', async (_e, raw) => {
    const ref = d.changeRef(raw);
    if (!ref) return { ok: false, error: "That isn't a change from this conversation." };
    return d.runChecksFor(ref);
  }, [CHANGE_REF]);
  // ---- Problems: what this conversation's last checks found, file by file (problems.js)
  const lastChecks = tabId => [...d.history.load(tabId)].reverse().find(i => i?.kind === 'checks') || null;
  ipcMain.handle('problems:get', (_e, tabId) => {
    if (!d.isStr(tabId) || !d.manager.tabs.has(tabId)) return { problems: [] };
    const v = lastChecks(tabId);
    if (!v) return { problems: [], never: true };
    return { at: v.at, status: v.status, problems: problems.ofVerdict(v), commands: (v.commands || []).map(c => ({ cmd: c.cmd, ok: !!c.ok })) };
  }, [ID]);
  ipcMain.handle('problems:run', (_e, tabId) => (d.isStr(tabId) && d.manager.tabs.has(tabId) ? d.findProblems(tabId) : { ok: false, error: 'That conversation has closed.' }), [ID]);
  // The message that asks Claude to fix some of them, written here from what
  // main noted, never from text the panel sends (at: which checks they're from).
  ipcMain.handle('problems:fix', (_e, { tabId, at, picked } = {}) => {
    const v = d.isStr(tabId) && d.manager.tabs.has(tabId) ? lastChecks(tabId) : null;
    if (!v || v.at !== at) return { error: 'Those checks have been run again since. Have another look.' };
    const all = problems.ofVerdict(v);
    const list = Array.isArray(picked) ? [...new Set(picked)].filter(i => Number.isInteger(i) && all[i]).map(i => all[i]) : all;
    return list.length ? { text: problems.fixPrompt(list) } : { error: 'Nothing to fix there.' };
  }, [obj({ tabId: ID, at: opt(either(num(), str())), picked: opt(list(num({ int: true, min: 0 }))) })]);
  // One file of a turn in VS Code's diff (editor.js): both sides come out of git, never a path from here.
  ipcMain.handle('changes:open-editor', async (_e, raw) => {
    const ref = d.isStr(raw?.file) ? d.changeRef(raw) : null;
    if (!ref) return { ok: false, error: "That isn't a file from this conversation's changes." };
    return editor.open(ref);
  }, [obj({ tabId: opt(ID), file: PATH })]);
  // A before/after picture of the dev server, by an id a 'shots' item in that tab names (wiring/shots.js).
  ipcMain.handle('shots:image', (_e, { tabId, id } = {}) => {
    const url = d.isStr(tabId) && d.isStr(id) ? d.shotImage(tabId, id) : null;
    return url ? { ok: true, url } : { ok: false, error: 'That picture has been tidied away.' };
  }, [obj({ tabId: ID, id: ID })]);
  // A picture a tool handed Claude, by the id its tool_result names (tool-pictures.js).
  ipcMain.handle('pictures:tool', (_e, { tabId, id } = {}) => {
    const url = d.isStr(tabId) && d.isStr(id) ? d.toolPicture(tabId, id) : null;
    return url ? { ok: true, url } : { ok: false, error: 'That picture has been tidied away.' };
  }, [obj({ tabId: ID, id: ID })]);
}

module.exports = { closeTab, registerTabsIpc };
