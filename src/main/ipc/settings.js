// Settings: reading and changing them, the folder Claude works in, and what a
// change has to confirm first. Kept out of main.js, which only wires it up.
const { dialog } = require('electron');
const fs = require('fs');
const { fromWindow } = require('../asking');
const attach = require('../attachments');
const { TIMEOUTS_MIN } = require('../checks');
const { setApiKeyBilling, setPlanOnly, setUncompressedReplies } = require('../claude/cli');
const { SETTINGS: CLIMB_SETTINGS } = require('../desktop/climb');
const { CREW_SIDES, MODES } = require('../config');
const confirm = require('../confirm');
const crashReport = require('../crash-report');
const { COLONY_MAX } = require('../desktop/floor');
const filelinks = require('../filelinks');
const guard = require('../guard');
const localModel = require('../local/model');
const { createOllama } = require('../local/ollama');
const mischief = require('../mischief');
const { obj, opt, str, text } = require('../ipc-args');
const localTally = require('../local/tally');
const localPresets = require('../local/presets');
const localPull = require('../local/pull');
const localSetup = require('../local/setup');
const localFit = require('../local/fit');
const { isModel } = require('../models');
const modelPick = require('../model-pick');
const outputStyles = require('../outputstyles');
const { SETTINGS: PERCH_SETTINGS } = require('../desktop/perch');
const { EFFORTS } = require('../session');
const sounds = require('../sounds');
const shortcuts = require('../../renderer/panel/shortcuts'); // the panel's table: what your own keys are checked against
const syncPrefs = require('../sync/prefs');
const voice = require('../voice');
const workmode = require('../workmode');

/**
 * @param {import('../ipc-guard').GuardedIpc} ipcMain  main's, behind ipc-guard.js
 * @param d  what main shares with its IPC (main.js ipcDeps)
 */
function registerSettingsIpc(ipcMain, d) {
  // ---- settings
  /**
   * What a saved change sets going: the hotkey's already in place, the rest
   * (sounds, his layer, Work mode, the session's mode...) follows here.
   * allowed: what was saved. asked: what changed as you see it (before Work
   * mode moved it to workOverrides). before: config.data before the save.
   */
  function applied(allowed, asked, before, { taste = false } = {}) {
    const workSwitched = workmode.isOn(before) !== workmode.isOn({ ...before, ...allowed });
    const eff = workmode.effective({ ...before, ...allowed });
    const changed = k => k in asked || (workSwitched && workmode.KEYS.includes(k));
    // Told to stay down, he hops down off any window rather than freezing up there.
    if (allowed.wander === false || (changed('perch') && eff.perch === 'off')) d.perching?.leave('off');
    if (allowed.wander === false || (changed('climb') && eff.climb === 'off')) d.climbing?.leave();
    if (allowed.wander === false && !d.perching?.isAway() && !d.climbing?.isAway()) d.motion?.stop(); // off a wall he lets go instead (above)
    if ('bugFollower' in allowed || 'catchBugs' in allowed || 'crabOnly' in allowed) d.bugdex?.sendBuddy(); // his favourite catch, following him
    if (allowed.pushToTalk === false) { d.ptt?.reset(); d.showListening(false); d.dictation?.stop(); }
    // Asked to hush, he stops mid-line rather than finishing it.
    if (changed('chatter') && !voice.hasHabits(eff.chatter)) { d.said = null; d.refreshCritter(); }
    // In or out of Work mode: his look and the bars follow, and he leaves the desktop or comes back.
    if (workSwitched) { d.refreshCritter(); d.recalm?.(); }
    if (['sounds', 'soundFx', 'ambient', 'soundVolume'].some(k => k in allowed)) {
      d.refreshCritter(); // the new mix goes with his state
      // Switching a sound on, or changing the volume, plays a taste of it
      // (unless he's on guard or you're on a call: the mix says so).
      const m = d.soundMix();
      const tasted = allowed.soundFx === true || allowed.sounds === true || 'soundVolume' in allowed;
      if (taste && tasted && m.fx) d.send(d.critter, 'critter:sound', { cue: 'tada' });
      else if (taste && tasted && m.voice) d.send(d.critter, 'critter:chirp', { occasion: 'success' });
    }
    if ('mode' in allowed) d.manager.setMode(allowed.mode);
    // Always: what's waiting on an answer goes now. Never: it's dropped from the disk now.
    if (allowed.crashReports === 'always' || allowed.crashReports === 'never') d.drainCrashQueue();
    if ('forecast' in allowed) d.sendOutlook();
    if ('communityNews' in allowed) d.newsSettingChanged?.(); // on fetches if there's nothing yet; off takes the cards down
    if ('shareWrapped' in allowed) d.friends?.republish?.().catch(() => {}); // your year on your calling card, or off it
    if ('clashWarnings' in allowed) d.refreshClashes?.(); // off clears the markers; on looks straight away
    if ('effort' in allowed) d.manager.setEffort(allowed.effort);
    // Plan or API key: the two are one choice, and main keeps them apart (below).
    if ('planOnly' in allowed || 'apiKeyBilling' in allowed) {
      setPlanOnly(!!d.config.get('planOnly'));
      setApiKeyBilling(!!d.config.get('apiKeyBilling'));
      d.recheckClaude?.().catch(() => { /* the next check will tell */ }); // Settings shows what Claude Code bills now
    }
    // Read as Claude Code starts: open conversations get a fresh process, now
    // if idle, else before their next message (tab-stops.js, as for a new sign-in).
    if ('uncompressedReplies' in allowed && !!before.uncompressedReplies !== allowed.uncompressedReplies) {
      setUncompressedReplies(allowed.uncompressedReplies);
      if (!d.FAKE_CLI) d.manager?.stopForSignIn?.();
    }
    if ('openAtLogin' in allowed) d.applyLoginItem(allowed.openAtLogin);
    if ('skin' in allowed) d.broadcastSkin();
    if ('onTop' in allowed) d.applyLayer();
    // Mischief on or off starts or stops its loop; pals and footprints open or close the floor strip.
    if (changed('mischief') || 'mischiefPranks' in allowed) d.pranks?.sync();
    if (changed('mischief') || 'mischiefPranks' in allowed || changed('colony')) d.floor?.sync();
    if ('critterScale' in allowed) {
      const size = d.critterBaseSize();
      const b = d.critter.getBounds();
      const width = size.width + d.crewExtra();
      // Grow/shrink around the critter's feet so it doesn't jump.
      d.critter.setBounds({ x: d.crewRight() ? b.x : b.x + b.width - width, y: b.y + b.height - size.height, width, height: size.height });
      d.broadcastSkin();
    }
    // Helpers out already cross over to his other side; he stays where he is.
    if ('crewSide' in allowed && allowed.crewSide !== (before.crewSide || 'left')) {
      const b = d.critter.getBounds();
      d.critter.setBounds({ ...b, x: allowed.crewSide === 'right' ? b.x + d.crewExtra() : b.x - d.crewExtra() });
      d.broadcastSkin();
    }
  }

  // A sync brought settings you changed on another PC (sync/prefs.js). They're
  // saved already; here they take effect, and the panel hears about them.
  d.settingsSynced = before => {
    const now = d.config.data;
    const allowed = Object.fromEntries(syncPrefs.changedKeys(now, before).map(k => [k, now[k]]));
    if (!Object.keys(allowed).length) return;
    if ('hotkey' in allowed && !d.applyHotkey(allowed.hotkey, before.hotkey)) {
      // Taken on this PC: keep the old one, with its old stamp so the next sync tries again.
      d.applyHotkey(before.hotkey);
      const stamps = now.syncStamps || {};
      d.config.set({ hotkey: before.hotkey, syncStamps: { ...stamps, prefs: { ...stamps.prefs, hotkey: before.syncStamps?.prefs?.hotkey || 0 } } });
      delete allowed.hotkey;
    }
    // Work mode's own settings count as changed when its overrides did.
    applied(allowed, { ...allowed, ...(allowed.workOverrides || {}) }, before);
    d.send(d.panel, 'settings', d.panelSettings());
    if ('snippets' in allowed || 'pinnedTools' in allowed) d.send(d.panel, 'snippets', d.snippetsView());
    // One quiet word per sync, so a setting doesn't change under you unexplained.
    if (Object.keys(allowed).length) d.send(d.panel, 'github:error', `Synced from your other PC: ${syncPrefs.describe(Object.keys(allowed))}.`);
  };

  ipcMain.handle('settings:set', async (e, patch = {}) => {
    /** @type {{ [key: string]: unknown, localModel?: unknown, pushToTalk?: unknown, apiKeyBilling?: unknown }} */
    const allowed = {};
    for (const k of ['mode', 'hotkey', 'skin', 'critterScale', 'crewSide', 'openAtLogin', 'notifications', 'model', 'onboarded', 'firstTour', 'autonomousAcknowledged', 'showCrew', 'crabOnly', 'claudeElsewhere', 'workMode', 'wander', 'onTop', 'perch', 'perchIgnore', 'climb', 'mischief', 'mischiefPranks', 'colony', 'chatter', 'sounds', 'soundFx', 'ambient', 'soundVolume', 'worktrees', 'clashWarnings', 'recap', 'forecast', 'leaveGuard', 'effort', 'effortPick', 'outputStyle', 'fallbackModel', 'helperModel', 'claudeInChrome', 'claudeTelemetry', 'uncompressedReplies', 'planOnly', 'apiKeyBilling', 'localModel', 'idleCompact', 'pushToTalk', 'flakyTests', 'surprises', 'rewardCards', 'tideEvents', 'signCommits', 'catchBugs', 'bugBattles', 'bugFollower', 'shareBugdex', 'checkEachTurn', 'checkTimeoutMin', 'turnShots', 'spendGuard', 'spendReserve', 'spendMaxMinutes', 'holdBigTasks', 'crashReports', 'selfAware', 'suggestions', 'engineerRecords', 'engineerChecksFirst', 'taskBoard', 'handoffAsk', 'editor', 'claudeTricks', 'askedBefore', 'attachWhatISaw', 'plainCards', 'sshAgent', 'keybindings', 'communityNews', 'shareWrapped', 'mergeSends', 'modelSuggest', 'modelAlways', 'pagesSync', 'loopLessons', 'loopMaxTries']) {
      if (k in patch) allowed[k] = patch[k];
    }
    // Turning on Autonomous for the first time needs a confirmation that renderer
    // code can't click through (isolated confirm window; see confirm.js).
    if (allowed.autonomousAcknowledged === true && !d.config.get('autonomousAcknowledged')) {
      const response = await confirm.ask(d.panel, {
        ...d.dialogLook(), icon: '⚠️', danger: true,
        title: 'Enable Autonomous mode?',
        message: 'Let Shellby act without asking?',
        detail: 'Shellby and his helper agents will be able to edit, run or delete anything your Windows account can, including scripts they write for themselves, with no permission prompts.',
        note: 'You can switch back to Ask first any time from the mode menu.',
        buttons: [{ label: 'Enable Autonomous', style: 'danger' }, { label: 'Cancel' }], defaultId: 1, cancelId: 1,
      });
      if (response !== 0) { delete allowed.autonomousAcknowledged; if (allowed.mode === 'autonomous') delete allowed.mode; }
      else d.autonomousOkThisRun = true;
    }
    // After that, switching into it still asks once each time Shellby runs: the
    // panel alone can't flip a later session to no-prompts.
    if (allowed.mode === 'autonomous' && d.config.get('mode') !== 'autonomous' && d.config.get('autonomousAcknowledged') && !d.autonomousOkThisRun) {
      const response = await confirm.ask(d.panel, {
        ...d.dialogLook(), icon: '⚠️', danger: true,
        title: 'Switch to Autonomous?',
        message: 'Shellby and his helpers will act without asking until you switch back.',
        note: 'Shellby asks this once each time he starts.',
        buttons: [{ label: 'Switch to Autonomous', style: 'danger' }, { label: 'Cancel' }], defaultId: 1, cancelId: 1,
      });
      if (response === 0) d.autonomousOkThisRun = true; else delete allowed.mode;
    }
    if ('mode' in allowed && !MODES.includes(/** @type {string} */ (allowed.mode))) delete allowed.mode;
    if ('skin' in allowed) {
      const sk = d.allSkins().find(x => x.id === allowed.skin);
      if (!sk || sk.locked) delete allowed.skin;
    }
    if (allowed.mode === 'autonomous' && !d.config.get('autonomousAcknowledged') && allowed.autonomousAcknowledged !== true) delete allowed.mode;
    if (allowed.autonomousAcknowledged === false) delete allowed.autonomousAcknowledged; // can't be un-acknowledged silently either
    if ('critterScale' in allowed) allowed.critterScale = [0.75, 1, 1.5, 2].includes(/** @type {number} */ (allowed.critterScale)) ? allowed.critterScale : 1;
    if ('crewSide' in allowed && !CREW_SIDES.includes(/** @type {string} */ (allowed.crewSide))) delete allowed.crewSide;
    if ('model' in allowed && !isModel(allowed.model)) delete allowed.model;
    if ('shareButtons' in patch) allowed.shareButtons = !!patch.shareButtons; // 📸 on celebrations (share-moments.md)
    if ('fallbackModel' in allowed && !isModel(allowed.fallbackModel)) delete allowed.fallbackModel;
    if ('helperModel' in allowed && !isModel(allowed.helperModel)) delete allowed.helperModel;
    if ('effort' in allowed && allowed.effort !== '' && !EFFORTS.includes(/** @type {string} */ (allowed.effort))) delete allowed.effort;
    if ('outputStyle' in allowed) allowed.outputStyle = outputStyles.clean(allowed.outputStyle);
    for (const k of ['openAtLogin', 'notifications', 'onboarded', 'firstTour', 'autonomousAcknowledged', 'crabOnly', 'claudeElsewhere', 'workMode', 'wander', 'onTop', 'sounds', 'soundFx', 'worktrees', 'clashWarnings', 'recap', 'forecast', 'leaveGuard', 'effortPick', 'claudeInChrome', 'claudeTelemetry', 'uncompressedReplies', 'planOnly', 'apiKeyBilling', 'idleCompact', 'pushToTalk', 'flakyTests', 'surprises', 'rewardCards', 'tideEvents', 'signCommits', 'catchBugs', 'bugBattles', 'bugFollower', 'shareBugdex', 'checkEachTurn', 'turnShots', 'spendGuard', 'holdBigTasks', 'selfAware', 'suggestions', 'engineerRecords', 'engineerChecksFirst', 'taskBoard', 'handoffAsk', 'claudeTricks', 'askedBefore', 'attachWhatISaw', 'plainCards', 'sshAgent', 'communityNews', 'shareWrapped', 'mergeSends', 'modelSuggest', 'pagesSync', 'loopLessons']) if (k in allowed) allowed[k] = !!allowed[k];
    if ('loopMaxTries' in allowed && !(Number.isInteger(allowed.loopMaxTries) && /** @type {number} */ (allowed.loopMaxTries) >= 1 && /** @type {number} */ (allowed.loopMaxTries) <= 10)) delete allowed.loopMaxTries;
    if ('localModel' in allowed) { const local = localModel.cleanSettings(allowed.localModel); if (local) allowed.localModel = local; else delete allowed.localModel; }
    if ('modelAlways' in allowed) allowed.modelAlways = modelPick.cleanAlways(allowed.modelAlways, isModel); // the kinds of small message that go to a model by themselves
    if ('checkTimeoutMin' in allowed && !TIMEOUTS_MIN.includes(/** @type {number} */ (allowed.checkTimeoutMin))) delete allowed.checkTimeoutMin;
    if ('keybindings' in allowed) allowed.keybindings = shortcuts.sanitizeOverrides(allowed.keybindings);
    if ('spendReserve' in allowed && !guard.RESERVES.includes(/** @type {number} */ (allowed.spendReserve))) delete allowed.spendReserve;
    if ('spendMaxMinutes' in allowed && !guard.MAX_MINUTES.includes(/** @type {number} */ (allowed.spendMaxMinutes))) delete allowed.spendMaxMinutes;
    if ('chatter' in allowed && !voice.CHATTER.includes(/** @type {string} */ (allowed.chatter))) delete allowed.chatter;
    if ('editor' in allowed && !filelinks.CHOICES.includes(/** @type {string} */ (allowed.editor))) delete allowed.editor;
    if ('ambient' in allowed && !sounds.AMBIENTS.includes(/** @type {string} */ (allowed.ambient))) delete allowed.ambient;
    if ('soundVolume' in allowed && !sounds.VOLUMES.includes(/** @type {number} */ (allowed.soundVolume))) delete allowed.soundVolume;
    if ('crashReports' in allowed && !crashReport.CONSENTS.includes(/** @type {string} */ (allowed.crashReports))) delete allowed.crashReports;
    if ('perch' in allowed && !PERCH_SETTINGS.includes(/** @type {string} */ (allowed.perch))) delete allowed.perch;
    if ('climb' in allowed && !CLIMB_SETTINGS.includes(/** @type {string} */ (allowed.climb))) delete allowed.climb;
    if ('mischief' in allowed && !mischief.LEVELS.includes(/** @type {string} */ (allowed.mischief))) delete allowed.mischief;
    if ('mischiefPranks' in allowed) allowed.mischiefPranks = mischief.prankSet(allowed.mischiefPranks);
    if ('colony' in allowed) allowed.colony = Number.isInteger(allowed.colony) ? Math.max(0, Math.min(COLONY_MAX, /** @type {number} */ (allowed.colony))) : d.config.get('colony');
    // The only edit the panel makes to this list is taking an app back off it.
    if ('perchIgnore' in allowed) {
      const was = new Set(d.config.get('perchIgnore') || []);
      allowed.perchIgnore = Array.isArray(allowed.perchIgnore) ? allowed.perchIgnore.filter(x => d.isStr(x) && was.has(x)) : [...was];
    }
    // Work mode lays its settings over yours rather than writing them (workmode.js):
    // while it's on, a change to one of them is kept as Work mode's, not yours.
    const asked = { ...allowed }; // what changes, as you see it (perch, pals…), wherever it's kept
    const saving = workmode.write(d.config.data, allowed);
    for (const k of Object.keys(allowed)) if (!(k in saving)) delete allowed[k];
    Object.assign(allowed, saving);
    const prevHotkey = d.config.get('hotkey');
    /** @type {string | null} */
    let hotkeyError = null;
    if ('hotkey' in allowed && allowed.hotkey !== prevHotkey) {
      if (typeof allowed.hotkey !== 'string' || !d.applyHotkey(allowed.hotkey, prevHotkey)) {
        hotkeyError = `Couldn't register ${allowed.hotkey}; another app may be using it.`;
        d.applyHotkey(prevHotkey);
        delete allowed.hotkey;
      }
    }
    // Push-to-talk only goes on once Windows has shown it can listen.
    /** @type {string | null} */
    let pushToTalkError = null;
    if (allowed.pushToTalk && !d.config.get('pushToTalk')) {
      const r = await d.dictation.warm();
      if (!r.ok) { pushToTalkError = r.error; delete allowed.pushToTalk; }
    }
    // Bill to your API key or to your plan: one or the other, never both. Moving
    // to per-token billing asks first in a window the panel can't click through.
    if (allowed.apiKeyBilling && allowed.planOnly) delete allowed.planOnly;
    if (allowed.apiKeyBilling === true && !d.config.get('apiKeyBilling')) {
      const response = await confirm.ask(d.panel, {
        ...d.dialogLook(), icon: '🔑', danger: true,
        title: 'Bill your API key?',
        message: 'New conversations will use your Anthropic API key and be billed per token, not your Claude plan.',
        detail: d.apiKey?.view().saved ? 'Usage goes to the Anthropic Console account the key belongs to.' : 'No key is saved yet: until you add one, conversations stay on your plan.',
        note: 'Switch back any time in Settings. Conversations already open keep how they started.',
        buttons: [{ label: 'Use my API key', style: 'danger' }, { label: 'Cancel' }], defaultId: 1, cancelId: 1,
      });
      if (response !== 0) delete allowed.apiKeyBilling;
    }
    if (allowed.apiKeyBilling === true) allowed.planOnly = false;
    if (allowed.planOnly === true) allowed.apiKeyBilling = false;
    const before = d.config.data;
    d.config.set(allowed);
    // modeTab: the conversation you picked the mode in, which takes it even if it was keeping its own.
    if ('mode' in allowed && d.isStr(patch.modeTab)) d.manager.liftMode(patch.modeTab);
    applied(allowed, asked, before, { taste: true });
    if (allowed.onboarded && !before.onboarded) d.firstRunStep?.('welcome'); // through the welcome screen: First steps' hello (first-run.js)
    d.sendOtherWindows?.(e.sender, 'settings', d.panelSettings()); // a conversation's own window, or the panel behind it
    return { settings: d.panelSettings(), hotkeyError, pushToTalkError };
  }, [opt(obj())]);
  // Settings' Find models: what the local server (Ollama, LM Studio) has. Only addresses on this PC are asked.
  ipcMain.handle('local:models', (_e, url) => localModel.listModels(url), [str({ max: 500 })]);
  // Detect: which of Ollama and LM Studio answer on their usual ports, with their models.
  ipcMain.handle('local:detect', () => localModel.detect());
  // Local mode's presets (local/presets.js): fill every picker from what the server has, and say what's missing.
  // Shared with the crab's menu (wiring/tray.js localModeMenu), which then tells the panel.
  // Only the newest apply writes: two at once (a finished download re-applying
  // while you pick another) each wait on the server's list, and the older one
  // landing last would undo the newer.
  let presetSeq = 0;
  d.applyLocalPreset = async name => {
    const mine = ++presetSeq;
    /** @type {any[]} */
    let installed = [];
    if (name !== 'off' && name !== 'custom') {
      const url = localModel.cleanSettings(d.config.get('localModel'))?.url;
      if (!url) return { ok: false, error: 'Set a server address first.' };
      const r = await localModel.listModels(url);
      if (mine !== presetSeq) return { ok: false, stale: true, error: 'Another pick came after this one.' };
      if (!r.ok && !/no models/.test(r.error || '')) return { ok: false, error: r.error };
      installed = (r.ok && r.models) || [];
    }
    // Read after the wait, so what changed meanwhile isn't written over.
    const lm = localModel.cleanSettings(d.config.get('localModel'));
    if (!lm) return { ok: false, error: 'Set a server address first.' };
    const { settings, missing } = localPresets.applyPreset(lm, name, installed);
    d.config.set({ localModel: localModel.cleanSettings(settings) });
    return { ok: true, settings: d.panelSettings(), missing };
  };
  ipcMain.handle('local:preset', (_e, name) => d.applyLocalPreset(name), [str({ re: /^(off|coding|chat|custom)$/ })]);
  // Local mode's Get button (local/pull.js): one preset model at a time, progress on 'local:pull'.
  ipcMain.handle('local:pull', async (_e, model) => {
    const lm = localModel.cleanSettings(d.config.get('localModel'));
    if (!lm) return { ok: false, error: 'Set a server address first.' };
    let told = false; // he says so once it's really under way, not for a refusal
    const r = await localPull.pull({ url: lm.url, model, onProgress: p => {
      if (!told && p.total) { told = true; d.speak?.('milestone', { text: `Fetching ${model}. It's a big one, so I'll say when it's in.` }); }
      d.send(d.panel, 'local:pull', p);
    } });
    d.send(d.panel, 'local:pull', { model, done: true, ok: r.ok });
    if (told && r.ok) d.speak?.('milestone', { text: `${model} is in. It runs on this PC now.` });
    return r;
  }, [str({ max: 200 })]);
  ipcMain.handle('local:pull-cancel', () => localPull.cancel());
  // Local mode's setup card (local/setup.js): where things stand, then install or start Ollama when asked.
  ipcMain.handle('local:setup', () => localSetup.status({ url: d.config.get('localModel')?.url }));
  ipcMain.handle('local:install', async (_e, upgrade) => {
    if (!localSetup.findWinget()) { require('electron').shell.openExternal(localSetup.DOWNLOAD_PAGE); return { ok: false, opened: true }; }
    const verb = upgrade ? 'Update' : 'Install';
    const response = await confirm.ask(d.panel, {
      ...d.dialogLook(), icon: '🦙',
      title: `${verb} Ollama?`,
      message: `${verb} Ollama with winget?`,
      detail: 'Ollama, by Ollama Inc., runs models on this PC. winget downloads it from Ollama (about 1 GB) and checks its signature before installing. It is free and runs in your tray.',
      note: 'Models are a separate download, after this.',
      buttons: [{ label: verb, style: 'primary' }, { label: 'Cancel' }], defaultId: 0, cancelId: 1,
    });
    if (response !== 0) return { ok: false, cancelled: true };
    const r = await localSetup.install({ upgrade: upgrade === true });
    if (r.ok && !upgrade) await ollama.start();
    return r;
  }, [opt(v => typeof v === 'boolean')]);
  // Local mode's fit check (local/fit.js): a chip for each model in use, and the 32K copy that fixes a short context.
  /** @type {Awaited<ReturnType<typeof localSetup.hardware>> | null} */
  let fitHw = null;
  const inUse = lm => [lm.model, lm.models?.quiz, lm.agent.model, lm.agent.helpers, lm.agent.quick].filter(Boolean);
  ipcMain.handle('local:fit', async () => {
    const lm = localModel.cleanSettings(d.config.get('localModel'));
    if (!lm) return {};
    fitHw ||= await localSetup.hardware();
    return localFit.read({ url: lm.url, models: inUse(lm), hw: fitHw });
  });
  ipcMain.handle('local:ctx-copy', async (_e, model) => {
    const lm = localModel.cleanSettings(d.config.get('localModel'));
    if (!lm || !inUse(lm).includes(model)) return { ok: false, error: 'Pick that model first.' };
    const r = await localFit.makeCopy({ url: lm.url, model });
    if (!r.ok) return r;
    const swap = v => (v === model ? r.model : v);
    const models = Object.fromEntries(Object.entries(lm.models).map(([k, v]) => [k, swap(v)]));
    const agent = { ...lm.agent, model: swap(lm.agent.model), helpers: swap(lm.agent.helpers), quick: swap(lm.agent.quick) };
    d.config.set({ localModel: localModel.cleanSettings({ ...lm, model: swap(lm.model), models, agent, preset: 'custom' }) });
    return { ok: true, model: r.model, settings: d.panelSettings() };
  }, [str({ max: 200 })]);
  // Start and stop Ollama, for when it was quit from its tray icon. Nothing to pass: main finds the install.
  const ollama = createOllama({ log: d.log });
  ipcMain.handle('local:ollama', () => ollama.status());
  ipcMain.handle('local:ollama-start', () => ollama.start());
  ipcMain.handle('local:ollama-stop', () => ollama.stop());
  // Try it: one question to a model, shown in Settings with how long it took.
  ipcMain.handle('local:try', (_e, req) => localModel.tryModel(req), [obj({ url: str({ max: 500 }), model: str({ max: 200 }), question: opt(text(2000)) })]);
  // What it's saved so far, and whether a model is resting after failing.
  ipcMain.handle('local:state', () => ({ ...localTally.totals(d.config.get('localModelTally')), jobs: localTally.clean(d.config.get('localModelTally')).jobs, ...(d.localDrafts?.state?.() || { resting: [], lastFail: null }), room: d.gameRoom?.view() || null }));
  // Try again now: the resting models are asked again from the next draft.
  ipcMain.handle('local:wake', () => { d.localDrafts?.wake?.(); return true; });
  ipcMain.handle('local:reset-tally', () => { d.config.set({ localModelTally: null }); return true; });
  // A question Claude didn't answer, to the local model you set up for it. Main
  // reads the server and model from your settings: the panel only sends the question.
  ipcMain.handle('local:answer-instead', (_e, question) => localModel.answerInstead(question, { settings: () => d.config.get('localModel') }), [text(20000)]);

  ipcMain.handle('folder:pick', async () => {
    const r = await dialog.showOpenDialog(fromWindow(d.panel), { title: 'Where should Shellby work?', defaultPath: d.currentCwd(), properties: ['openDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : d.setFolder(r.filePaths[0]);
  });
  // Only one of your recent folders (the menu's list): a new one comes through
  // the folder picker. The panel can't point Claude at any folder it names.
  // (A development run with its own profile takes any folder: the e2e scripts
  // set up throwaway repositories that way.)
  ipcMain.handle('folder:set', (_e, dir) => {
    const recent = d.isStr(dir) && (d.ISOLATED ? (attach.isLocalPath(dir) && dir)
      : (d.config.get('recentFolders') || []).find(d => d.toLowerCase() === dir.toLowerCase()));
    return recent && fs.existsSync(recent) ? d.setFolder(recent) : null;
  }, [opt(text(32_767))]);
  ipcMain.handle('folder:pick-any', async () => {
    const r = await dialog.showOpenDialog(fromWindow(d.panel), { title: 'Choose a folder', defaultPath: d.currentCwd(), properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0] || null;
  });
}

module.exports = { registerSettingsIpc };
