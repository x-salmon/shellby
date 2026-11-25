// Your profile, opened first at boot: the settings (config.js) and the
// conversations' history (history/index.js), each tidied as it opens.
// Kept out of main.js, which only wires it up.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const attach = require('../attachments');
const { createApiKeyStore } = require('../claude/api-key');
const { setApiKeyBilling, setPlanOnly, setUncompressedReplies } = require('../claude/cli');
const { Config } = require('../config');
const { createStillGate, isMoving } = require('../desktop/still');
const { History } = require('../history');
const firstRun = require('../first-run');
const rooms = require('../rooms');

const PURGE_EVERY_MS = 24 * 60 * 60 * 1000;

// Someone who already uses Claude Code: it has kept a conversation on this PC.
function usesClaudeCode(dir) {
  try { return fs.readdirSync(path.join(dir, 'projects')).length > 0; } catch { return false; }
}

/** Anyone who has been here: onboarded, any XP, or rooms already opening. */
function hadProgress(config) {
  const r = rooms.normalizeRooms(config.get('rooms'));
  return !!config.get('onboarded') || Number(config.get('xp')?.total) > 0 || !!r?.all || (r?.tasks || 0) > 0;
}

/** d: what main shares (main.js `shared`). Sets d.config and d.history. */
function wireProfile(d) {
  function openProfile() {
    const { log } = d;
    const userData = app.getPath('userData');
    // Saves wait while he walks (desktop/still.js). The motion is made later, so
    // it's read when asked; until then he isn't moving.
    d.stillGate = createStillGate({
      moving: () => isMoving(d.motion, { climbing: !!d.climbing?.busy(), dragging: !!d.dragging }),
      onError: (key, err) => log.warn(`held ${key} failed`, err instanceof Error ? err.message : String(err)),
    });
    const config = d.config = new Config(userData, { whenStill: d.stillGate.when });
    if (config.restoredFrom) log.warn(`settings.json ${config.recoveredFrom ? 'could not be read' : 'was missing'}; brought back from the backup`, config.recoveredFrom ? `the damaged copy is at ${config.recoveredFrom}` : '');
    else if (config.recoveredFrom) log.error('settings.json could not be read and there was no backup; started from defaults', `the old copy is at ${config.recoveredFrom}`);
    if (config.unreadable) log.error('settings.json is locked; running on defaults and not saving this session', config.unreadable);
    // Settings lost with no backup: still someone who was here, so no first-run
    // welcome, and every screen they had stays open.
    if (config.lost) config.set({ onboarded: true });
    // Rooms are decided once: everything for someone who was already here, the
    // tools for someone who already uses Claude Code, one door at a time for
    // someone new (rooms.js).
    const had = hadProgress(config);
    if (config.get('rooms') == null) config.set({ rooms: rooms.initialRooms(!!config.get('onboarded'), { claudeUser: usesClaudeCode(d.claudeConfigDir()) }) });
    // First steps too (first-run.js): already finished for anyone with any
    // progress, so nothing they had is hidden behind the core loop.
    if (config.get('firstRun') == null) {
      config.set({ firstRun: firstRun.initialFirstRun(had) });
      if (had) config.set({ rooms: rooms.reachCore(config.get('rooms')).state });
    }
    setPlanOnly(config.get('planOnly')); // before anything launches Claude Code
    setUncompressedReplies(config.get('uncompressedReplies'));
    // Your API key, sealed by Windows in its own file (claude/api-key.js).
    d.apiKey = createApiKeyStore(path.join(userData, 'anthropic-key.bin'), safeStorage);
    setApiKeyBilling(!!config.get('apiKeyBilling'), d.apiKey.read);
    // One-key connectors: the gateway's URL and key sealed the same way, the switches in settings (connectors/).
    d.connectors = require('../connectors').createConnectors({ file: path.join(userData, 'connectors.bin'), crypto: safeStorage, switches: () => config.get('connectors') });
    const history = d.history = new History(path.join(userData, 'sessions'), { onError: (what, err) => log.error(`history: ${what}`, err) });
    // Transcripts orphaned by an older build (which trimmed the index without
    // deleting them) or by an interrupted delete. Cheap, and it only ever removes
    // files nothing lists; see History.sweep().
    const swept = history.sweep();
    if (swept) log.info(`cleared ${swept} orphaned transcript${swept > 1 ? 's' : ''}`);
    // Turns the last run started and never finished (the PC died, or he was quit
    // mid-task): marked cut off before any tab opens, and told to the panel once.
    const cut = history.takeCutOff({ crashed: !!d.lastRun?.unclean });
    if (cut.length) {
      log.warn(`${cut.length} conversation${cut.length > 1 ? 's were' : ' was'} cut off mid-turn`, d.lastRun?.unclean ? 'the last run ended without quitting' : 'quit while working');
      d.cutOff = cut.map(e => ({ id: e.id, title: e.title, crashed: !!d.lastRun?.unclean }));
    }
    // Recently deleted empties itself: at boot, and daily for a PC that never restarts.
    const purgeBin = () => {
      const n = history.purgeExpired();
      if (n) log.info(`purged ${n} expired deleted conversation${n > 1 ? 's' : ''}`);
    };
    purgeBin();
    setInterval(purgeBin, PURGE_EVERY_MS).unref?.();
    attach.prune(path.join(userData, 'screenshots'));
  }

  return { openProfile };
}

module.exports = { wireProfile };
