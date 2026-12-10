// What adds up over time: streaks and nudges, focus sessions, shell stickers
// and the beach, dependency checkups and the week in review, the flaky test
// detective and time on each project. Kept out of main.js, which only wires
// it up.
const { dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { fromWindow } = require('../asking');
const confirm = require('../confirm');
const { either, ID, list, obj, opt, PATH, str, text } = require('../ipc-args');
const recap = require('../recap');
const { repoOf } = require('../gitinfo');
const { reviewPrompt, LENSES } = require('../review');
const selfaware = require('../selfaware');
const stickers = require('../stickers');
const streaks = require('../progression/streaks');

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 */
function registerProgressIpc(ipcMain, d) {
  // ---- streaks and nudges
  ipcMain.handle('streaks:get', () => d.streaksView());
  if (d.NUDGE_TEST) ipcMain.handle('dev:check-nudges', () => d.checkNudges());
  if (d.FORECAST_TEST) ipcMain.handle('dev:usage', (_e, r = {}) => {
    const item = { kind: 'usage', status: r.status === 'rejected' ? 'rejected' : 'allowed', fiveHour: { pct: Number(r.pct), resetsAt: Number(r.resetsAt) }, sevenDay: null };
    const event = recap.usageEvent('dev', 'Dev', item);
    if (event) d.recapLog = recap.record(d.recapLog, { ...event, t: Date.now() - (Number(r.minsAgo) || 0) * 60 * 1000 }, Date.now());
    d.config.set({ lastUsage: { ...item, account: d.claudeAccount?.() || d.claudeStatus?.email || null, at: Date.now() } });
    d.send(d.panel, 'usage', item);
    d.onUsage(item);
    d.refreshOutlook();
    return d.outlookView();
  }, [opt(obj())]);
  // A routine comes due now, as the scheduler would have it: run, or held near the limit (routines/pace.js).
  if (d.FORECAST_TEST) ipcMain.handle('dev:routine-due', (_e, id) => {
    const r = d.routines().find(x => x.id === id);
    return r ? d.runOrHoldRoutine(r, 'scheduled') : { ok: false, error: 'Routine not found.' };
  }, [ID]);
  if (d.RECAP_TEST) ipcMain.handle('dev:away', (_e, r = {}) => d.checkAway({ idleMs: Number(r.idleMs) || 0, locked: !!r.locked }), [opt(obj())]);
  ipcMain.handle('streaks:set', (_e, patch = {}) => {
    const s = streaks.normalize(d.config.get('streaks'));
    const next = { ...s };
    if ('nudges' in patch) next.nudges = !!patch.nudges;
    if ('afterDays' in patch) next.afterDays = patch.afterDays;
    // Rest days change from today on; days already past keep theirs (progression/streaks.js setRestDays).
    const rested = Array.isArray(patch.restDays) ? streaks.setRestDays(next, patch.restDays, Date.now()) : next;
    d.saveStreaks(streaks.normalize(rested));
    if ('restDays' in patch) d.send(d.panel, 'xp', d.xpView());
    return d.streaksView();
  }, [opt(obj())]);
  ipcMain.handle('streaks:mute', (_e, { key, muted } = {}) => {
    if (d.isStr(key)) d.saveStreaks(streaks.setMuted(d.config.get('streaks'), key, muted));
    return d.streaksView();
  }, [opt(obj())]);
  ipcMain.on('streaks:open', (_e, key) => {
    const s = streaks.normalize(d.config.get('streaks'));
    const p = d.isStr(key) && s.projects[key];
    // From the project's handoff notes when there are some (wiring/journal.js): Claude starts from them, not from scratch.
    if (p) d.send(d.panel, 'tab:new-in', { cwd: key, draft: d.journal.draftFor(key, p.name) });
  }, [opt(text(32_767))]);
  // "Look over my changes": a read-only security review of what's pending in one
  // project, in that project's own folder. Only a folder Shellby already tracks
  // is accepted, and the task runs in Ask-first mode whatever mode you're in, so
  // a review can't change anything without you.
  // lens: what to look for (review.js LENSES); security when it isn't one of them.
  const lensOf = lens => (d.isStr(lens) && Object.prototype.hasOwnProperty.call(LENSES, lens) ? lens : 'security');
  const titleOf = (lens, name) => (lens === 'security' ? `Look over ${name}` : `Look over ${name}: ${LENSES[lens].label.replace(/\?$/, '')}`);
  ipcMain.handle('review:start', (_e, key, lens) => {
    const s = streaks.normalize(d.config.get('streaks'));
    const p = d.isStr(key) && s.projects[key];
    if (!p || !fs.existsSync(key)) return { ok: false, error: "Shellby can't find that folder any more." };
    const l = lensOf(lens) === 'goal' ? 'correctness' : lensOf(lens); // a project has no one request to compare with
    const r = d.startTask(reviewPrompt(p.name, { lens: l }), titleOf(l, p.name), { mode: 'ask', cwd: key });
    if (r.ok) d.showPanel({ focusInput: false, tabId: r.tabId });
    if (r.ok) d.questDone?.('look-over');
    return r;
  }, [opt(text(32_767)), opt(text(100))]);

  // A conversation's first message of your own since it was last cleared: what it was asked to do.
  function firstAsk(tabId) {
    const items = d.history?.load(tabId) || [];
    const from = items.findLastIndex(i => i?.kind === 'cleared') + 1;
    const first = items.slice(from).find(i => i?.kind === 'user' && typeof i.text === 'string' && i.text.trim() && !i.steerId);
    return first ? first.text.trim() : '';
  }

  // ---- suggestion cards (wiring/crab-api.js suggestCard): the user tapped one
  // A review from a card runs on the conversation's own folder, under the same
  // rules as the shield button: read-only prompt, Ask-first mode.
  // The review inbox and the viewer ask for one too, with a lens; "Does it do what I asked?" compares
  // the changes with the conversation's first message.
  ipcMain.handle('suggest:review', async (_e, tabId, lens) => {
    const tab = d.isStr(tabId) && d.manager.tabs.get(tabId);
    const repo = tab && await repoOf(tab.session.cwd);
    if (!repo) return { ok: false, error: "That folder isn't a git repository any more." };
    const l = lensOf(lens);
    const goal = l === 'goal' ? firstAsk(tabId) : '';
    if (l === 'goal' && !goal) return { ok: false, error: "This conversation has no request to compare with yet." };
    const r = d.startTask(reviewPrompt(repo.name, { lens: l, goal }), titleOf(l, repo.name), { mode: 'ask', cwd: repo.root });
    if (r.ok) d.showPanel({ focusInput: false, tabId: r.tabId });
    return r;
  }, [opt(text(300)), opt(text(100))]);
  // feature null: offer them all again.
  ipcMain.handle('suggest:mute', (_e, feature, muted = true) => {
    if (feature !== null && !selfaware.FEATURES[feature]) return d.config.get('mutedSuggestions');
    const list = (d.config.get('mutedSuggestions') || []).filter(f => selfaware.FEATURES[f] && f !== feature);
    d.config.set({ mutedSuggestions: feature === null ? [] : muted ? [...list, feature] : list });
    return d.config.get('mutedSuggestions');
  }, [opt(text(100)), opt(v => typeof v === 'boolean')]);

  // A hand-off card (wiring/chatlink.js): the user let one conversation's brief through to another, or not.
  ipcMain.handle('chats:decide', (_e, id, yes) => d.chatLink.decide(id, yes === true), [ID]);

  // ---- focus sessions
  ipcMain.handle('focus:get', () => d.focusView());
  ipcMain.handle('focus:start', (_e, minutes) => d.startFocus(minutes), [opt(either(Number.isFinite, text(20)))]);
  ipcMain.handle('focus:stop', () => d.stopFocus());

  // ---- shell stickers (stickers/index.js)
  const stickerId = id => (d.isStr(id) && /^[0-9a-f]{12}$/.test(id) ? id : null);
  const slotOf = n => (Number.isInteger(n) && n >= 0 && n < 64 ? n : null);
  ipcMain.handle('stickers:get', () => d.stickersView());
  // ---- the beach (beach.js): read-only, built from stickers, streaks and finds
  ipcMain.handle('beach:get', () => d.beachView());
  ipcMain.handle('beach:seen', () => d.beachSeen());
  // A sticker put on or arranged by you: What you use counts it (feature-use.js).
  const placed = r => { if (r.ok) d.featureAct?.('sticker-placed'); return r; };
  ipcMain.handle('stickers:place', (_e, { id, slot, shell } = {}) => {
    if (!stickerId(id) || slotOf(slot) === null) return { ok: false, error: 'That sticker or spot is not there.', view: d.stickersView() };
    return placed(d.editStickers(shell, (s, sh, _n, now) => stickers.place(s, sh, id, slot, now)));
  }, [opt(obj())]);
  ipcMain.handle('stickers:remove', (_e, { id, shell } = {}) => (stickerId(id) ? d.editStickers(shell, (s, sh, _n, now) => stickers.remove(s, sh, id, now)) : { ok: false, view: d.stickersView() }), [opt(obj())]);
  ipcMain.handle('stickers:restack', (_e, { id, dir, shell } = {}) => (stickerId(id) && (dir === 'up' || dir === 'down')
    ? d.editStickers(shell, (s, sh, _n, now) => stickers.restack(s, sh, id, dir, now)) : { ok: false, view: d.stickersView() }), [opt(obj())]);
  ipcMain.handle('stickers:flip', (_e, { id, shell } = {}) => (stickerId(id) ? d.editStickers(shell, (s, sh, _n, now) => stickers.flip(s, sh, id, now)) : { ok: false, view: d.stickersView() }), [opt(obj())]);
  ipcMain.handle('stickers:arrange', (_e, { shell } = {}) => placed(d.editStickers(shell, (s, sh, n, now) => stickers.arrange(s, sh, n, now))), [opt(obj())]);
  ipcMain.handle('stickers:hide', (_e, { id, hidden } = {}) => {
    if (stickerId(id)) d.config.set({ stickers: stickers.setHidden(d.config.get('stickers'), id, !!hidden, Date.now()) });
    return d.stickersView();
  }, [opt(obj())]);
  ipcMain.handle('stickers:options', (_e, opts) => {
    if (opts && typeof opts === 'object') d.config.set({ stickers: stickers.setOptions(d.config.get('stickers'), { auto: opts.auto, card: opts.card }) });
    return d.stickersView();
  }, [opt(obj())]);
  ipcMain.on('stickers:seen', (_e, ids) => {
    if (!Array.isArray(ids)) return;
    const s = d.stickerState();
    const next = stickers.markSeen(s, ids.filter(stickerId));
    if (next.unseen.length !== s.unseen.length) d.config.set({ stickers: next });
  }, [opt(list(text(100)))]);
  // "Pick up where we left off" in a project, from its page in the Sticker Book.
  ipcMain.on('stickers:open', (_e, id) => {
    const p = stickerId(id) && d.stickerState().projects[id];
    if (!p?.root || !fs.existsSync(p.root)) return;
    d.send(d.panel, 'tab:new-in', { cwd: p.root, draft: d.journal.draftFor(p.root, p.name, { since: 'since we last shipped it' }) });
  }, [opt(text(300))]);
  // "Check its dependencies", from its page in the Sticker Book.
  ipcMain.handle('stickers:checkup', (_e, id) => {
    const p = stickerId(id) && d.stickerState().projects[id];
    return p?.root ? d.runCheckup(p.root) : { ok: false, error: "Shellby doesn't know where that project lives on this PC." };
  }, [opt(text(300))]);

  // ---- dependency checkups and the week in review
  ipcMain.handle('checkups:get', () => d.checkupsView());
  // Only a folder already in the list: the renderer can't point this anywhere new.
  ipcMain.handle('checkups:run', (_e, key) => (d.isStr(key) && d.checkupsView().some(c => c.key === key) ? d.runCheckup(key) : { ok: false, error: 'Unknown project.' }), [opt(text(32_767))]);
  // ---- the flaky test detective. Only a test already on the list, by its project and name.
  ipcMain.handle('flaky:get', () => ({ on: d.config.get('flakyTests') !== false, list: d.flakyView() }));
  ipcMain.handle('flaky:act', (_e, o) => {
    const src = o && typeof o === 'object' ? o : {};
    if (!d.isStr(src.key) || !d.isStr(src.id) || src.id.length > 200 || !d.isStr(src.action)) return { ok: false, error: 'Unknown test.' };
    if (d.config.get('crabOnly')) return { ok: false, error: 'That needs Claude Code: Shellby is in just-the-crab mode.' };
    return d.flakyAct(src.key, src.id, src.action);
  }, [opt(obj())]);
  ipcMain.handle('flaky:forget', async () => {
    const response = await confirm.ask(d.panel, {
      ...d.dialogLook(), icon: '🎲',
      title: 'Forget flaky tests?',
      message: 'Forget every flaky test Shellby has noted?',
      detail: 'He starts watching from scratch. Tests you quarantined stay skipped in your code.',
      buttons: [{ label: 'Forget them' }, { label: 'Cancel' }], defaultId: 1, cancelId: 1,
    });
    if (response !== 0) return { ok: false };
    d.config.set({ flaky: null });
    d.send(d.panel, 'flaky', d.flakyView());
    return { ok: true };
  });
  // ---- the Bugdex (bugdex/index.js, wiring/bugdex.js). The panel only ever names a species or an open tab.
  const speciesId = id => (id === null || (typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)) ? id : undefined);
  ipcMain.handle('bugdex:get', () => ({ ...d.bugdex.view(), on: d.bugdex.on() }));
  ipcMain.on('bugdex:seen', () => d.bugdex.seen());
  ipcMain.handle('bugdex:favourite', (_e, id) => (speciesId(id) === undefined ? d.bugdex.view() : d.bugdex.setFavourite(id)), [opt(text(40))]);
  ipcMain.on('bugdex:open-tab', (_e, tabId) => { if (typeof tabId === 'string' && tabId.length <= 80) d.bugdex.openTab(tabId); }, [opt(text(80))]);
  ipcMain.handle('bugdex:forget', () => d.bugdex.forget());
  // Bug battles: what's being fought, and the sounds the battle screen asks him to make.
  ipcMain.handle('bugdex:battles', () => (d.bugdex.on() && d.config.get('bugBattles') !== false ? d.bugdex.battles() : []));
  ipcMain.on('bugdex:cue', (_e, name, opts) => {
    if (typeof name !== 'string' || name.length > 20) return;
    // The catch or the escape comes once a battle, when it played out on screen: a battle watched (feature-use.js).
    if (name === 'caught' || name === 'fled') d.featureAct?.('battle');
    d.bugdex.cue(name, { species: typeof opts?.species === 'string' ? opts.species.slice(0, 40) : null });
  }, [text(40), opt(obj())]);
  ipcMain.handle('week:get', () => d.weekView());
  // ---- tide events (events.js, wiring/events.js): the banner and the medals. Read-only from the panel.
  ipcMain.handle('events:get', () => d.eventsView());

  // ---- time on each project (timetrack/service.js). Everything from the panel is checked here.
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const timeOpts = o => {
    const src = o && typeof o === 'object' ? o : {};
    const only = src.only && typeof src.only === 'object'
      ? (d.isStr(src.only.key) && src.only.key.length <= 400 ? { key: src.only.key } : typeof src.only.client === 'string' && src.only.client.length <= 60 ? { client: src.only.client } : null)
      : null;
    return {
      range: typeof src.range === 'string' ? src.range.slice(0, 20) : 'week',
      from: DAY.test(src.from) ? src.from : null, to: DAY.test(src.to) ? src.to : null,
      estimates: !!src.estimates, only,
    };
  };
  const timeKey = k => (d.isStr(k) && k.length <= 400 && path.isAbsolute(k) ? k : null); // a project is a folder
  ipcMain.handle('time:get', async (_e, o) => ({ ...await d.timeTracker.view(timeOpts(o)), sync: d.timeSync.view() }), [opt(obj())]);
  ipcMain.handle('time:settings', (_e, patch) => d.timeTracker.setSettings(patch && typeof patch === 'object' ? patch : {}), [opt(obj())]);
  ipcMain.handle('time:project', (_e, key, patch) => d.timeTracker.setProject(timeKey(key), patch && typeof patch === 'object' ? patch : {}), [opt(text(32_767)), opt(obj())]);
  ipcMain.handle('time:remove', (_e, key) => d.timeTracker.removeProject(timeKey(key)), [opt(text(32_767))]);
  ipcMain.handle('time:add', (_e, entry) => {
    const e = entry && typeof entry === 'object' ? entry : {};
    return d.timeTracker.addTime({ key: timeKey(e.key), day: DAY.test(e.day) ? e.day : null, minutes: Number(e.minutes) || 0, note: typeof e.note === 'string' ? e.note.slice(0, 4000) : undefined });
  }, [opt(obj())]);
  ipcMain.handle('time:add-folder', async () => {
    const r = await dialog.showOpenDialog(fromWindow(d.panel), { title: 'Which project folder should Shellby keep time for?', defaultPath: d.currentCwd(), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0] || !d.isFolder(r.filePaths[0])) return { ok: false, canceled: true };
    return d.timeTracker.addFolder(r.filePaths[0]);
  });
  ipcMain.handle('time:export-csv', (_e, o) => d.timeTracker.exportCsv(timeOpts(o)).catch(e => { d.log.error('time csv', e); return { ok: false, error: "Couldn't save that file." }; }), [opt(obj())]);
  ipcMain.handle('time:export-pdf', (_e, o) => d.timeTracker.exportPdf(timeOpts(o)).catch(e => { d.log.error('time pdf', e); return { ok: false, error: "Couldn't make the timesheet." }; }), [opt(obj())]);
  ipcMain.handle('time:copy', (_e, o) => d.timeTracker.copyText(timeOpts(o)), [opt(obj())]);
  // Writing up a day (timetrack/daywrite.js): the day's view, Shellby's lines, keeping or dropping them.
  const DAY_ARG = str({ max: 10, re: DAY });
  ipcMain.handle('time:day', (_e, day) => d.timeTracker.dayView(day), [DAY_ARG]);
  ipcMain.handle('time:write-day', (_e, day) => d.timeTracker.writeDay(day).catch(e => { d.log.error('time write-up', e); return { ok: false, error: "Couldn't write that day up." }; }), [DAY_ARG]);
  ipcMain.handle('time:keep-draft', (_e, day, key) => {
    // One line, or (no key at all) every draft that day: a key that isn't a project never widens to all of them.
    if (key && !timeKey(key)) return { ok: false, error: 'Which line?' };
    return d.timeTracker.keepDraft(day, key ? timeKey(key) : null);
  }, [DAY_ARG, opt(PATH)]);
  ipcMain.handle('time:drop-draft', (_e, day, key) => d.timeTracker.dropDraft(day, timeKey(key)), [DAY_ARG, PATH]);
  // Sending days to a time tracker (timetrack/timesync.js). The token goes in and never comes back out.
  ipcMain.handle('time:sync-connect', (_e, provider, token) => d.timeSync.connect(typeof provider === 'string' ? provider : '', typeof token === 'string' ? token.slice(0, 400) : ''), [opt(text(100)), opt(text(10_000))]);
  ipcMain.handle('time:sync-disconnect', () => d.timeSync.disconnect());
  ipcMain.handle('time:sync-projects', (_e, o) => d.timeSync.projects({ fresh: !!o?.fresh }), [opt(obj())]);
  ipcMain.handle('time:sync-link', (_e, key, target) => d.timeSync.link(timeKey(key), typeof target === 'string' ? target : null), [opt(text(32_767)), opt(text(1000))]);
  ipcMain.handle('time:sync-send', (_e, day) => d.timeSync.sendDay(DAY.test(day) ? day : null).catch(e => { d.log.error('time sync', e); return { ok: false, error: "Couldn't send that day." }; }), [opt(text(40))]);
  // Only a file this page just saved: it says where, and nothing else gets opened.
  ipcMain.handle('time:show-file', (_e, file) => {
    if (!d.isStr(file) || !d.timeTracker.wasSaved(file) || !fs.existsSync(file)) return false;
    shell.showItemInFolder(file);
    return true;
  }, [opt(text(32_767))]);
}

module.exports = { registerProgressIpc };
