const { app, ipcMain: electronIpcMain, screen, session: electronSession, powerMonitor } = require('electron');
// Linux: start again with what Chromium must be told up front (X11 under Wayland; no sandbox
// for an AppImage where the kernel blocks it), before anything else, the single-instance lock above all.
require('./linux-display').relaunchForLinux();
// e2e runs only: every window off screen, never focused over your app. First, so every
// module that takes BrowserWindow from require('electron') gets the one that does it.
if (require('./test-desktop').keepsOffScreen(process.env, app.isPackaged)) require('./offscreen-windows').keepOffScreen(require('electron'));
// A Mac app opened from Finder (or a Linux one from the desktop's menu) has a bare PATH: take your shell's, before anything looks for a program.
if (app.isPackaged) require('./shell-env').adoptShellPath();
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');

const { checkStatus, claudeMoved, currentClaude, findClaude } = require('./claude/cli');
const { loadSkins } = require('./skins');
const { clampToDisplays } = require('./desktop/placement');
const { REGISTRY_URL, PROTOCOL, findDeepLink } = require('./registry');
const { withDevice } = require('./progression/xp');
const { sweepTmp } = require('./tmp-sweep');
const toolPictures = require('./tool-pictures');
const TMP_SWEEP_DELAY_MS = 60 * 1000;
const statusLine = require('./statusline');
const { Log } = require('./log');
const crashReport = require('./crash-report');
const { guardAllWebContents } = require('./web-guard');
const { setOpenLog } = require('./safe-open');
const { makeRevive } = require('./window-revive');
const { skipCoreDumps } = require('./core-dumps');
const { registerIpc } = require('./ipc');
const { wireCrash } = require('./wiring/crash');
const { wireProfile } = require('./wiring/profile');
const { wirePanel } = require('./wiring/panel');
const { wirePopouts } = require('./wiring/popouts');
const { wireCrewSlots } = require('./wiring/crew-slots');
const { wireStreaks } = require('./wiring/streaks');
const { wireSettings } = require('./wiring/settings');
const { wireWardrobe } = require('./wiring/wardrobe');
const { wireServices } = require('./wiring/services');
const { wireWindows } = require('./wiring/windows');
const { wireCritter } = require('./wiring/critter');
const { wireSessions } = require('./wiring/sessions');
const { wireFirstRun } = require('./wiring/first-run');
const { wireProgress } = require('./wiring/progress');
const { wireQuestLine } = require('./wiring/quest-line');
const { wireGameHooks } = require('./wiring/game-hooks');
const { wireFeatureActs } = require('./wiring/feature-acts');
const { wireLevels } = require('./wiring/levels');
const { wireMolting } = require('./wiring/molting');
const { wireReef } = require('./wiring/reef');
const { wireReview } = require('./wiring/review');
const { wireNests } = require('./wiring/bugdex-nests');
const { wireLogbook } = require('./wiring/logbook');
const { wireYearbook } = require('./wiring/yearbook');
const { wireBugdex } = require('./wiring/bugdex');
const { wireTimetrack } = require('./wiring/timetrack');
const { wireCrabApi } = require('./wiring/crab-api');
const { wireTaskBoard } = require('./wiring/taskboard');
const { wirePages } = require('./wiring/pages');
const pagesProtocol = require('./pages/protocol');
const { wireChatLink } = require('./wiring/chatlink');
const { wireHub } = require('./wiring/hub');
const { wireChannels } = require('./wiring/channels');
const { wireDeck } = require('./wiring/deck');
const { wirePhoneTasks } = require('./wiring/phone-tasks');
const { wirePocket } = require('./wiring/pocket');
const { wireSurroundings } = require('./wiring/surroundings');
const { wireToolbox } = require('./wiring/toolbox');
const { wireGithub } = require('./wiring/github');
const { wireGitlab } = require('./wiring/gitlab');
const { wireFocus } = require('./wiring/focus');
const { wireSnippets } = require('./wiring/snippets');
const { wireProjects } = require('./wiring/projects');
const { wirePacks } = require('./wiring/packs');
const { wirePainter } = require('./wiring/painter');
const { wireStartFrom } = require('./wiring/startfrom');
const { wireBacklog } = require('./wiring/backlog');
const { wireSentry } = require('./wiring/sentry');
const { wireNotes } = require('./wiring/notes');
const { wireClaudeUpdates } = require('./wiring/claude-updates');
const { wireClaudeTricks } = require('./wiring/claude-tricks');
const { wireModels } = require('./wiring/models');
const { wireTray } = require('./wiring/tray');
const { reopenAfterUpdate } = require('./updates');
const { wireClashes } = require('./wiring/clashes');
const { wireUsagePlan } = require('./wiring/usageplan');
const { wireReadNudge } = require('./wiring/read-nudge');
const { wireChecks } = require('./wiring/checks');
const { wireSprint } = require('./wiring/sprint');
const { wireLanes } = require('./wiring/lanes');
const { wireTries } = require('./wiring/tries');
const { wireMentionContext } = require('./wiring/mention-context');
const { wireDebugMode } = require('./wiring/debug-mode');
const { wireEngineer } = require('./wiring/engineer');
const { wireShots } = require('./wiring/shots');
const { wireCorrections } = require('./wiring/corrections');
const { wireHandoff } = require('./wiring/handoff');
const { wireBgSessions } = require('./wiring/bg-sessions');
const { wireRemote } = require('./wiring/remote');
const { wireJournal } = require('./wiring/journal');
const { wireCrew } = require('./wiring/crew');
const { wireSurprises } = require('./wiring/surprises');
const { wireTurnRewards } = require('./wiring/turn-rewards');
const { wireStuck } = require('./wiring/stuck');
const { wireStepUndo } = require('./wiring/step-undo');
const { wireNative } = require('./wiring/native');
const { wireEvents } = require('./wiring/events');
const { wireNews } = require('./wiring/news');
const { wireCredits } = require('./wiring/credits');
const { wireSocial } = require('./wiring/social');
const { makeToday } = require('./today');
const { wireQuit } = require('./wiring/quit');

const ROOT = path.join(__dirname, '..', '..');
const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
// The crab's window gets a bridge of its own, much smaller (ipc-guard.js).
const CRITTER_PRELOAD = path.join(__dirname, '..', 'preload', 'critter-preload.js');
const TOY_PRELOAD = path.join(__dirname, '..', 'preload', 'toy-preload.js');
const FLOOR_PRELOAD = path.join(__dirname, '..', 'preload', 'floor-preload.js');
const NOTE_PRELOAD = path.join(__dirname, '..', 'preload', 'note-preload.js');
const ICON = path.join(ROOT, 'assets', 'icon.png');
const CAPTURE = process.argv.includes('--capture-screenshots');

const BASE_PX = 4;                 // screen pixels per sprite pixel at scale 1
const MAX_CREW_SHOWN = 5;          // helper crabs drawn on the desktop
const SLEEP_AFTER_MS = 3 * 60 * 1000;
// A task running this long earns a "bear with me" (dev/e2e may shorten it).
const LONG_TASK_MS = Number(!process.env.SHELLBY_LONG_TASK_MS ? 0 : process.env.SHELLBY_LONG_TASK_MS) || 3 * 60 * 1000;
const CREW_WORTH_MENTIONING = 3;         // helpers out before he remarks on the crowd
// A tab left this long gives its claude process (and MCP servers) back; its next message resumes it.
const TAB_IDLE_STOP_MS = 30 * 60 * 1000;
const TAB_IDLE_CHECK_MS = 60 * 1000;
const IDLE_BIT_CHANCE = 0.25;            // ...of each idle tick becoming a little habit
const TRICKS_KIND = new Set(['skill', 'agent', 'command']);
const CARD_MAX_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const HOUR_MS = 60 * 60 * 1000;

// Dev/test isolation: a separate profile (settings, history, single-instance lock)
// so test runs never touch the user's real Shellby or need it closed.
if (!app.isPackaged && process.env.SHELLBY_USER_DATA) app.setPath('userData', process.env.SHELLBY_USER_DATA);
// Screenshot runs always use a throwaway profile.
if (process.argv.includes('--capture-screenshots') && !process.env.SHELLBY_USER_DATA) {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-capture-')));
}
// ...and a stand-in Tailscale, so Settings never shows this PC's real tailnet name.
if (process.argv.includes('--capture-screenshots') && !process.env.SHELLBY_FAKE_TAILSCALE) {
  process.env.SHELLBY_FAKE_TAILSCALE = path.join(__dirname, '..', '..', 'test', 'fixtures', 'fake-tailscale.js');
}

// ---------------------------------------------------------------- the log
// Shellby runs all day with no console attached, so until now a crash left
// nothing behind: he simply vanished off the desktop. The log lives in the
// profile folder (so dev and test runs keep their own) and is scrubbed of the
// home directory and anything token-shaped, because its last lines are what
// "Report a problem" offers to paste into an issue. See log.js.
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const log = new Log(LOG_DIR, { home: os.homedir() });
// An event type a Claude Code update added is noted here, once (session/).
require('./session').setLogger(log);
// ("starting" is written below, once this is known to be the Shellby that stays.)

// Dev/e2e only: drive the app with the fake CLI from test/fixtures (no Claude account, no usage).
const FAKE_CLI = !app.isPackaged && process.env.SHELLBY_FAKE_CLAUDE ? path.resolve(process.env.SHELLBY_FAKE_CLAUDE) : null;
// The same for Gemini CLI, OpenCode and Codex (harness/): one script stands in for every ACP agent.
const FAKE_ACP = !app.isPackaged && process.env.SHELLBY_FAKE_ACP ? path.resolve(process.env.SHELLBY_FAKE_ACP) : null;
// Dev/e2e only: a pause parks this long after it settles, so a check needn't wait 55 minutes (session/pause.js).
if (!app.isPackaged) require('./session/pause').testParkAfter(process.env.SHELLBY_PARK_AFTER_MS);
require('./lighter').lighten(app); // one process fewer: the network service runs inside main
require('./linux-keyring').chooseKeyring(app); // Linux: a keyring for tokens on desktops Chromium doesn't know
require('./test-desktop').keepPainting(app); // test runs only: keep covered windows painting, so screenshots and rendering work on a busy desktop
// Isolated dev/test runs (SHELLBY_USER_DATA) never touch the real status file
// or the real Claude Code settings.
const ISOLATED = !app.isPackaged && !!process.env.SHELLBY_USER_DATA;

// Shellby's own repeating checks, all cleared on quit so none fires into a
// half-torn-down app.
const repeating = [];
const every = (fn, ms) => { const t = setInterval(fn, ms); repeating.push(t); return t; };

/** @type {Promise<unknown> | null} */
let claudeRecheck = null; // a status check after Claude Code moved (shared.claudeExe), one at a time

// ================================================================ shared
// What main shares with the modules in ipc/ and wiring/: the state they all
// read and change, set at boot or as he runs, and each area's exports, which
// share() adds as the area is wired below. wiring/ reaches the services whole
// (d.usageService.limitWait()); the flat names are what ipc/ reads.
const shared = {
  ROOT, RENDERER, PRELOAD, CRITTER_PRELOAD, TOY_PRELOAD, FLOOR_PRELOAD, NOTE_PRELOAD, ICON, CAPTURE,
  BASE_PX, MAX_CREW_SHOWN, SLEEP_AFTER_MS, LONG_TASK_MS, CREW_WORTH_MENTIONING, TAB_IDLE_STOP_MS,
  TAB_IDLE_CHECK_MS, IDLE_BIT_CHANCE, TRICKS_KIND, CARD_MAX_BYTES, PNG_SIGNATURE, FAKE_CLI, FAKE_ACP, ISOLATED,
  LOG_DIR, log, every, repeating, randomUUID,
  PRIMARY: false, lastRun: null, sentry: null, // crash reports, started below
  captureClock: { now: null }, // screenshot runs can pretend it's Halloween
  today: /** @type {(() => Date) | null} */ (null),                  // what day it is for seasons and tide events (today.js), set just below
  deskPreview: null,            // { skin, until }: the Painter's "Try him on the desk" (wiring/painter.js)
  isStr: s => typeof s === 'string' && s.length > 0 && s.length < 10000,
  isFolder: d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }, // missing or unreadable: not a folder
  send(win, channel, payload) {
    shared.tapReward?.(channel, payload); // what a turn earned, for its card in Chat (wiring/turn-rewards.js)
    // The panel's alone, or every window's with conversations out in their own (wiring/popouts.js).
    for (const [to, what] of shared.routes?.(win, channel, payload) || [[win, payload]]) if (to && !to.isDestroyed()) to.webContents.send(channel, what);
  },
  statusFile: () => (ISOLATED ? path.join(app.getPath('userData'), 'shellby-status.txt') : statusLine.STATUS_FILE),
  claudeSettings: () => (ISOLATED ? path.join(app.getPath('userData'), 'claude-settings.json') : statusLine.settingsPath()),
  // The community registry. Only dev builds may point elsewhere (for testing).
  registryUrl: () => (!app.isPackaged && process.env.SHELLBY_REGISTRY_URL) || REGISTRY_URL,
  // The community news feed: beside the registry's index, or a fixture in dev and test runs (e2e-news).
  newsUrl: () => (!app.isPackaged && process.env.SHELLBY_NEWS_URL) || null,
  // Claude Code's changelog, for new tricks: dev builds may serve their own (e2e-claude-tricks).
  changelogUrl: () => (!app.isPackaged && process.env.SHELLBY_CHANGELOG_URL) || null,
  // A CLI the user pointed at by hand, when the usual places didn't have it.
  claudePath: () => shared.config?.get('claudePath') || null,
  // The CLI to start now: what the boot-time check found, while it's still
  // there. Claude Code's installer moves it while Shellby runs (the native
  // updater takes an npm copy away), and until this the old path was started on
  // every turn — "can't find Claude Code" until Shellby itself was restarted.
  // When it has moved, the search runs again (claude/cli.js currentClaude) and
  // the status is checked once more so Settings, the updater and the status
  // line see the copy actually in use. Screenshot and fake-CLI runs keep their
  // faked status (see ipc/panel.js claude:status).
  claudeExe() {
    const status = shared.claudeStatus;
    if (CAPTURE || FAKE_CLI) return status?.exe || findClaude(process.env, shared.claudePath());
    const exe = currentClaude(status?.exe, process.env, shared.claudePath());
    if (claudeMoved(status, exe) && !claudeRecheck) {
      log.info('Claude Code moved', `${status?.exe || 'not found'} → ${exe || 'not found'}`);
      claudeRecheck = checkStatus({ configured: shared.claudePath() })
        .then(s => { shared.claudeStatus = s; shared.refreshStatusLine(); shared.send(shared.panel, 'claude:status', s); })
        .catch(err => log.warn('Claude CLI status check failed after it moved', err?.message || String(err)))
        .finally(() => { claudeRecheck = null; });
    }
    return exe;
  },
  // Where a tab's copy of its repo goes (worktrees/copy-service.js), and Claude Code's own settings.
  worktreeHome: () => path.join(app.getPath('userData'), 'worktrees'),
  claudeConfigDir: () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'),
  // Remembered for Up and Ctrl+R in the box (parity.js).
  rememberPrompt: text => { shared.parityIpc?.rememberPrompt(text); },
  get recapLog() { return shared.awayService.recapLog; }, set recapLog(v) { shared.awayService.recapLog = v; },

  // ---- made at boot
  config: /** @type {InstanceType<typeof import('./config').Config> | null} */ (null), history: null, skins: /** @type {any[] | null} */ (null), wardrobe: /** @type {InstanceType<typeof import('./wardrobe/service').Wardrobe> | null} */ (null), manager: null, toolbox: null, shop: null,
  health: /** @type {InstanceType<typeof import('./health/service').HealthService> | null} */ (null), external: null, github: null, ci: null, ciGithub: null, ciGitlab: null, issues: null, updates: null, friends: null,
  profileCard: null, prBadge: null, critter: /** @type {import('electron').BrowserWindow | null} */ (null), panel: /** @type {import('electron').BrowserWindow | null} */ (null), tray: null, timeTracker: null, timeSync: null,
  workflows: null,                 // the Automate page's engine (workflows/service.js)
  depWatch: null,                  // the weekly look at your projects' packages (depwatch/index.js)
  claudeUpdates: null,             // the daily look at Claude Code's own version (claude/update.js)
  claudeLapsed: null,              // a turn failed as signed out: Settings says so (set by ipc/panel.js)
  projects: null,                  // the Projects page (projects/service.js)
  remoteService: null,             // other computers Claude Code runs on, over ssh (remote/service.js)
  devServers: null,                // the dev servers in them (devservers/service.js)
  parityIpc: /** @type {{ rememberPrompt(text: string): void } | null} */ (null),
  teamIpc: null,                   // Toolbox → Team: the repo's .shellby/team.json (team-ipc.js)
  lean: null,                      // Lean Shell: the prompt cache, setup weight and idle tools (lean.js)
  telemetry: null,                 // Claude Code's own metrics, received on 127.0.0.1 (telemetry-service.js)
  obsServer: null, rgbClient: null, presence: null, media: null, remote: null, channelSecret: null,
  deck: null, deckShown: null,     // the Stream Deck keys, and the conversation they follow (see deck.js)
  pocket: null,                    // Shellby on your phone: its server (pocket/server.js, wiring/pocket.js)
  tailscaleCli: null,              // tests hand in a fake Tailscale CLI (pocket/tailscale.js)
  diffChanges: null, undoChanges: null, // a turn's diff and its undo, set by ipc/tabs.js: the phone uses them too
  bringTabHome: null,              // Bring it home, set by ipc/repo.js
  cancelHeld: null,                // taking one out of the reset queue, set by ipc/routines.js
  dictation: null, ptt: null,      // push-to-talk: hold the hotkey and say the task (see dictation.js)
  motion: null,                    // throws and strolls (see desktop/motion.js)
  stillGate: /** @type {{ flush(): void } | null} */ (null),                 // saves and scans wait while he walks (desktop/still.js, set by wiring/profile.js)
  perching: null,                  // up on your windows (see desktop/perching.js)
  climbing: null,                  // up the edges of the screen and across the top (see desktop/climbing.js)
  pranks: null,                    // mischief, if you asked for it (see pranks.js)
  floor: null,                     // the strip of floor with his pals and footprints (see desktop/floor.js)
  life: /** @type {{ resendLook(): void } | null} */ (null),                      // his life between tasks: scenes, gifts, the bond, your day (see life.js)
  tankRemark: null,                // a word about his tank for the desktop, set by ipc/tank.js (tank/life.js)
  homeTurnEnded: null,             // a tab's turn ended: its place on the home line moves on, set by ipc/repo.js (worktrees/home-line.js)
  settingsSynced: null,            // settings changed on another PC take effect here, set by ipc/settings.js (sync/prefs.js)
  playtime: null,                  // hide and seek, fetch (see playtime.js)
  typing: /** @type {{ resend(): void } | null} */ (null),                    // tapping along while you type (see typing.js)
  weatherSvc: null,                // the weather outside, for what he wears (see weather/service.js)

  // ---- as he runs
  claudeStatus: /** @type {Awaited<ReturnType<typeof checkStatus>> | null} */ (null),
  statusAtBoot: /** @type {Promise<unknown> | null} */ (null), // the boot-time check, until the panel's bootstrap takes it (ipc/panel.js)
  // Does the installed Claude Code take this flag? Its --help says (claude/cli.js helpFlags); the fake CLI takes anything.
  claudeSupports: flag => !!FAKE_CLI || !!shared.claudeStatus?.flags?.includes(flag),
  lastInit: null,                 // the newest init report from a conversation: its MCP list is refreshed from mcp_status
  nowPlaying: null,                // { title, artist, app, playing } from the Windows media session
  crewShown: 0,                    // helper slots currently allotted in the critter window
  guestShown: false,               // room allotted for a friend's visiting crab
  visitor: null,                   // { login, look, until }: a friend's crab dropped by (see friends.js)
  flash: null,                     // { state, until }: brief success/error/learned reaction
  said: null,                      // { text, occasion, until }: the line in his bubble (see voice.js)
  longTaskTimer: null,             // a task still running after LONG_TASK_MS gets a "still going…"
  fileTouches: new Map(),          // file path -> times written this run, for his "this file again?"
  healthMood: null,                // { mood, level, text } from the health monitor, or null
  tankGauges: null,                // the tank's live decor feed (ipc/tank-gauges.js): Health and dev servers push into it
  levelUpAt: null,                 // level shown in the critter's level-up bubble (null: his level now)
  levelUpMarks: null,              // ...or, past level 99, the mark (★) it shows instead
  lastXp: null,                    // { amount, at } for the status line's "+25 XP"
  lastStatus: { state: 'idle', busy: 0, crew: 0, background: 0, work: null },
  lastActivity: Date.now(),
  dragging: false,                 // the user is dragging him around
  sleepTimer: null,
  welcomeTrophies: [],             // achievements credited from history on first run
  cutOff: [],                      // conversations whose turn the last run never finished (history.takeCutOff)
  booted: false,                   // deep links wait for this
  pendingLink: null,               // a shellby:// link that arrived before boot finished
  startView: null,                 // view the panel should open on at boot (e.g. a deep link wants the Wardrobe)
  restoringTabs: false,            // last run's tabs reopening (ipc/panel.js): openTabs isn't saved meanwhile
  linkBusy: false,                 // one registry install at a time
  autonomousOkThisRun: false,      // switching into Autonomous was confirmed since Shellby started (settings:set)
  calmReason: null,                // the panel: 'blur' | 'locked' | null
  heldNotices: [],
  lastRgbColor: '',
  shopAsking: false,
  focusTimer: null,
  focusTick: null,
};

// Dev and test runs can say what day it is (SHELLBY_TODAY); screenshot runs set captureClock.
shared.today = makeToday({ packaged: app.isPackaged, env: process.env, capture: shared.captureClock });

// Adds an area's exports to shared, where the others reach them. Two areas
// giving the same name would quietly replace one another, so that stops boot.
function share(parts) {
  for (const k of Object.keys(parts)) if (Object.hasOwn(shared, k)) throw new Error(`shared.${k} is given twice`);
  return Object.assign(shared, parts);
}

// ---------------------------------------------------------------- snags
// Hung on the process before anything else can throw (wiring/crash.js).
const { snag, startCrashReports } = share(wireCrash(shared));
// The hooks the game packages meet through (onAward, onStat, everLevel, the game-hub), before anyone emits.
share(wireGameHooks(shared));
process.on('uncaughtException', err => snag('uncaught exception', err));
process.on('unhandledRejection', reason => snag('unhandled rejection', reason instanceof Error ? reason : String(reason)));
// Ctrl+C on a dev run, or a polite kill: go through the normal quit so tasks,
// dev servers and helper processes are stopped instead of left running.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.quit());
// Every page, however it was made: no pop-ups, navigation, redirects or webviews (web-guard.js).
guardAllWebContents(app);
skipCoreDumps(app);
// Pages are served from shellby-page://<id>/ (pages/protocol.js); a scheme's privileges are set before ready.
require('electron').protocol?.registerSchemesAsPrivileged([pagesProtocol.PRIVILEGES]);
setOpenLog(log);
// A window or a helper process dying: the panel going blank used to be the only
// sign, and nothing at all when it was the critter.
// So it reports, then loads the page again (window-revive.js).
const revive = makeRevive({ log, onGaveUp: () => snag('a window keeps crashing', 'gave up reloading it') });
app.on('render-process-gone', (_e, wc, details) => {
  snag('a window died', `${details.reason} (exit code ${details.exitCode})`);
  revive(wc, details);
});
app.on('child-process-gone', (_e, details) => log.error('a child process died', `${details.type}: ${details.reason}`));

// Dev/test runs get their own identity so Windows never ties their toasts or
// jump lists to the installed Shellby.
app.setAppUserModelId(app.isPackaged ? 'com.xsalmon.shellby' : 'com.xsalmon.shellby.dev');
const PRIMARY = shared.PRIMARY = CAPTURE || app.requestSingleInstanceLock();
if (!PRIMARY) app.exit(0);
// A second launch bowing out doesn't write it: this line is where the crash
// report's "the run before" begins (crash-report.js previousLogTail).
else log.info(`Shellby ${app.getVersion()} starting`, `${process.platform} ${os.release()}, electron ${process.versions.electron}`);
if (PRIMARY && require('./linux-display').sandboxOff()) log.warn('running without the renderer sandbox', require('./linux-display').sandboxOff());
// Sentry, held back by the user's answer, from the first moment (wiring/crash.js).
// Not share(): lastRun and sentry are already on shared, as null until now.
Object.assign(shared, startCrashReports(PRIMARY));

// shellby:// links ("Add to Shellby" on the community gallery). Dev runs only
// register when asked, so they don't hijack the links from an installed Shellby.
if (!CAPTURE && process.platform === 'linux') {
  // Linux: links go by the desktop entry, which an AppImage writes for itself.
  app.setDesktopName(require('./linux-desktop').FILE);
  if (app.isPackaged) {
    const launcher = require('./linux-desktop').installLauncher({ iconSource: path.join(ROOT, 'assets', 'icon.png') });
    if (launcher === 'written' || launcher === 'failed') log.info('desktop entry', launcher);
  }
} else if (!CAPTURE) {
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);
  else if (process.env.SHELLBY_REGISTER_PROTOCOL === '1') app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(ROOT)]);
}

// ================================================================ wiring
// Each area of the app lives in wiring/ (and its IPC in ipc/). Wiring one only
// defines its functions: nothing runs until boot calls them, so the order here
// matters only where an area reads another's export as it is wired (the
// services take main's own helpers). main keeps just what boot calls.

// What were main's own functions, there from the start.
const { openProfile } = share(wireProfile(shared));
const { createPanel, reachedForShellby, showPanel } = share(wirePanel(shared));
share(wirePopouts(shared)); // a conversation in a window of its own
const { setCrewSlots } = share(wireCrewSlots(shared));
const { checkNudges } = share(wireStreaks(shared));
const { applyHotkey, applyLoginItem, userSkinsDir } = share(wireSettings(shared));
const { createWardrobe } = share(wireWardrobe(shared));
// Before any other area, as they were: the rest reach these from the start.
const { checkLimit, routineService, scheduleHeld, startScheduler, watchAway, watchGuards, watchLeaving, watchOutlook } = share(wireServices(shared));
const { createCritter, createMischief, createMotion, placeCritter, watchIdleCost, workAreas } = share(wireWindows(shared));
const { broadcastSkin, broadcastWardrobe, refreshCritter, wakeVoice } = share(wireCritter(shared));
const { createManager, watchUsage } = share(wireSessions(shared));
const { awardXp, checkWrapUp } = share(wireProgress(shared));
share(wireFirstRun(shared)); // First steps for someone new, and the core loop that opens the game's rooms
share(wireQuestLine(shared)); // quests, one feature at a time (quests/index.js)
share(wireFeatureActs(shared)); // What you use: the things you do with him, counted on this PC (feature-use.js)
share({ bugdex: wireBugdex(shared) }); // the bugs Claude has fixed for you, in jars
const { createExternal, createHealth, createTimeTracker, stat } = share(wireTimetrack(shared));
const { createCrabApi } = share(wireCrabApi(shared));
share(wireTaskBoard(shared)); // the task board: conversations handing each other work (taskboard/)
share(wirePages(shared)); // pages: small apps built with Claude (pages/, wiring/pages.js)
share(wireSprint(shared)); // the Sprint screen keeping itself up to date from your branches (wiring/sprint.js)
share(wireChatLink(shared)); // conversations seeing each other and handing one another work (chatlink.js)
const { channelPlace, channelSettings, confirmChannelPlace, createObs, createRemote, loadChannelSecret } = share(wireChannels(shared));
const { createPhoneTasks } = share(wirePhoneTasks(shared));
const { createDeck } = share(wireDeck(shared));
const { createPocket } = share(wirePocket(shared)); // Shellby on your phone, over your tailnet (pocket/)
share(wireHub(shared)); // Your PCs: this PC as the hub for your other ones, over the same tailnet (hub/)
const {
  createDictation, createLifeAndPlay, createMedia, createPresence, createRgb, createTypingAlong, createWeather, ensureOpenRgb, rgbSettings,
} = share(wireSurroundings(shared));
const { createShop, createToolbox } = share(wireToolbox(shared));
share(wireGitlab(shared)); // merge requests and pipelines through the glab CLI, into the same CI watcher
const { createCi, createFriends, createGitHub, createIssues, sendVisitor } = share(wireGithub(shared));
const { advanceFocus } = share(wireFocus(shared));
share(wireSnippets(shared));
const { createDepWatch, createProjects, createWorkflows } = share(wireProjects(shared));
const { onDeepLink } = share(wirePacks(shared));
share(wirePainter(shared)); // the Painter: saving, trying on, drafts, pack wishes and sharing what you paint
share(wireStartFrom(shared));
share(wireSentry(shared)); // new production errors on Next up, once Sentry is connected
share(wireBacklog(shared)); // Next up on each project's page (docs/plans/next-up.md)
share(wireNotes(shared)); // the Notes page: ideas per project and General, run as Plan, Build or Ask
const { createClaudeUpdates } = share(wireClaudeUpdates(shared));
const { refreshModels } = share(wireModels(shared)); // newer models the installed Claude Code knows (wiring/models.js)
const { noteClaudeVersion } = share(wireClaudeTricks(shared)); // what Claude Code learned since the version he saw last
const { createTray, drainCrashQueue, reportUncleanExit, setupUpdates } = share(wireTray(shared));
// The menu bar, the Dock and shellby:// links on a Mac; nothing elsewhere.
require('./mac-app').wire(shared, { ...require('electron'), onLink: url => { const link = findDeepLink([url]); if (link) onDeepLink(link); } });
const { watchClashes } = share(wireClashes(shared));
share({ usagePlan: wireUsagePlan(shared) });
share({ readNudge: wireReadNudge(shared) }); // a card under a repeated big read, with the Lean tab's one-tap fix
share(wireChecks(shared));
share(wireLanes(shared)); // the board of every conversation, lining copies up, one answer for many prompts
share({ tries: wireTries(shared) }); // Try it N ways: only ever from tries:start, after asking
share({ mentionContext: wireMentionContext(shared) }); // @ a dev server, a red build, a chat or a note
share({ debugMode: wireDebugMode(shared) }); // /debug: hypotheses, logging, you reproduce it, a fix from the evidence
share({ engineer: wireEngineer(shared) }); // Engineer mode: a decision you approve before anything is built
share(wireShots(shared));
const { createCorrections } = share(wireCorrections(shared));
share({ handoff: wireHandoff(shared) });
share(wireBgSessions(shared)); // Claude Code's background sessions (claude --bg)
const { createComputers } = share(wireRemote(shared)); // Claude Code on your other computers, over ssh
const { journal } = share({ journal: wireJournal(shared) }); // handoff notes per project, read from Claude Code's own files
share({ crewRoster: wireCrew(shared) }); // one lasting helper crab per agent type
const { watchStuck } = share(wireStuck(shared)); // "he looks stuck", on your phone (stuck.js)
share(wireTurnRewards(shared)); // what each turn earned, as a card at its end in Chat
share({ surprises: wireSurprises(shared) }); // crit hits and clean landings, now and then
share(wireStepUndo(shared)); // a checkpoint before each step that changes files: Undo to here
share({ native: wireNative(shared) }); // the crab noticing Claude's own to-dos, background commands, memories and skills
const { eventsTick } = share(wireEvents(shared)); // tide events: a week or so with its own bug, finds, goals and medal
const { startNews } = share(wireNews(shared)); // the gallery's news feed: contests, winners, events, once a day
const { startCredits } = share(wireCredits(shared)); // About → Made by, and the trophies for making Shellby
// The gamification overhaul (docs/GAMIFICATION-PLAN.md): levels, molting, the reef, review mastery,
// bug nests, the Logbook and the yearbook, each registering its views with d.gameHub.
for (const wire of [wireLevels, wireMolting, wireReef, wireReview, wireNests, wireLogbook, wireYearbook]) share(wire(shared));
const { startSocial } = share(wireSocial(shared)); // swaps with friends and crab eggs, over calling cards

// ================================================================ boot

app.whenReady().then(() => {
  openProfile(); // settings and history, before anything reads them
  const config = /** @type {InstanceType<typeof import('./config').Config>} */ (shared.config); // made just above
  createWardrobe(); // credits past usage on its first run, so before any stat()
  stat('active');
  // This PC's own XP count, so sync can add PCs together (progression/xp.js).
  if (!CAPTURE && !config.get('xp')?.device) config.set({ xp: withDevice(config.get('xp'), randomUUID()) });
  awardXp('day');
  every(() => { shared.wardrobe?.collectSeasonals(); broadcastWardrobe(); eventsTick(); }, HOUR_MS);
  setTimeout(() => { // old temp leftovers, and every conversation's old tool pictures, once he's up
    sweepTmp();
    toolPictures.pruneAll(path.join(app.getPath('userData'), 'tool-pictures'));
  }, TMP_SWEEP_DELAY_MS).unref();
  shared.skins = loadSkins(userSkinsDir());

  // Renderers never need camera, mic, geolocation etc.
  electronSession.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  // ...nor do they get to find out they might (the check behind permissions.query).
  electronSession.defaultSession.setPermissionCheckHandler(() => false);
  shared.pages.servePages(electronSession.defaultSession); // shellby-page://, before any window could load one

  // The README reel shows Shellby big: he's the star.
  if (CAPTURE && process.argv.includes('--reel')) config.set({ critterScale: 2 });
  createGitHub();
  createComputers(); // before the tabs: a reopened one may be on another computer
  createManager();
  shared.taskBoard.watchTabs(); // a conversation that closes gives back what it claimed
  watchClashes();
  createCorrections();
  createHealth();
  registerIpc(electronIpcMain, shared);
  createCritter();
  createMotion();
  createPanel();
  watchIdleCost();
  watchAway();
  watchLeaving();
  const { critter, panel } = /** @type {{ critter: import('electron').BrowserWindow, panel: import('electron').BrowserWindow }} */ (shared); // both made above
  critter.webContents.on('did-finish-load', () => { broadcastSkin(); refreshCritter(); sendVisitor(); shared.life?.resendLook(); shared.typing?.resend(); });

  if (CAPTURE) {
    return require(process.argv.includes('--reel') ? './reel' : './capture').run({
      app, critter, panel, showPanel, send: shared.send, ROOT, setCrewSlots, wardrobe: shared.wardrobe, captureClock: shared.captureClock,
      broadcastWardrobe, health: shared.health, config, broadcastSkin,
      makeTimeTracker: () => { createTimeTracker({ start: false }); return shared.timeTracker; },
    });
  }

  createToolbox();
  createShop();
  createTray();
  // Windows signing out or shutting down ends him without will-quit: that's no crash.
  // Forced ("Shut down anyway") there's no session-end, only the question before it.
  /** @type {ReturnType<typeof setTimeout> | null} */
  let ending = null;
  for (const w of [critter, panel]) {
    w?.on('session-end', () => { shared.stillGate?.flush(); crashReport.endRun(LOG_DIR); }); // a save held mid-walk lands first
    w?.on('query-session-end', () => {
      if (!ending) crashReport.markEnding(LOG_DIR);
      if (ending) clearTimeout(ending);
      ending = setTimeout(() => { ending = null; crashReport.markEnding(LOG_DIR, false); }, crashReport.ENDING_GRACE_MS);
    });
  }
  // Linux: the screen locking and the session ending come from logind (linux-session.js),
  // said the way Electron says them elsewhere, so the listeners above and in
  // away-service and windows hear them too.
  if (process.platform === 'linux' && !CAPTURE) {
    const stopSession = require('./linux-session').watchSession({
      powerMonitor, log,
      onShutdown: () => { shared.stillGate?.flush(); crashReport.markEnding(LOG_DIR); },
    });
    app.on('will-quit', stopSession);
  }
  reportUncleanExit();
  // Answers given before a restart still apply: walk the queue once so what was
  // turned down leaves the disk, and what was okayed goes.
  setTimeout(drainCrashQueue, 10 * 1000);
  setTimeout(eventsTick, 12 * 1000); // a tide event that started while he was closed: said once he's up
  /** @type {InstanceType<typeof import('./health/service').HealthService>} */ (shared.health).start();
  createExternal();
  shared.bgSessions.start(every);
  createTimeTracker();
  createProjects();
  createCrabApi();
  shared.sprint.start();
  journal.resumePending(); // notes that were still settling when Shellby last quit
  createWorkflows();
  createDepWatch();
  createCi();
  createIssues();
  createFriends();
  startNews();
  startCredits();
  startSocial();
  shared.channelSecret = loadChannelSecret();
  // Set up before destinations needed confirming (0.46.1): what you already
  // had running counts as said yes to, so an update doesn't silence it.
  if (config.get('channelsConfirmed') == null && channelSettings().enabled) config.set({ channelsConfirmed: channelPlace() });
  createRemote();
  createPhoneTasks(); // listening again, if your phone may start tasks
  // On, but not to anywhere you said yes to (a question still open when Shellby
  // quit, or a token Windows can no longer read back): ask now rather than
  // stay silently "on" and send nothing.
  confirmChannelPlace().catch(e => log.warn('channel confirm failed', e.message));
  createObs();
  createDeck(); // the Stream Deck keys, if they're on
  createPocket(); // Shellby on your phone, if it's on
  watchStuck();
  shared.hub.startHub(); // the live lines to your other PCs, if this one is a hub (wiring/hub.js)
  createRgb();
  if (rgbSettings().enabled) ensureOpenRgb().catch(err => log.warn('OpenRGB could not be started', err?.message)); // lighting on: start OpenRGB if it isn't running
  createWeather();
  createPresence(); // his line on your Discord profile, if you asked for it
  createMedia();
  createLifeAndPlay();
  createTypingAlong();
  createMischief();
  createDictation();
  if (config.get('focus')) advanceFocus(); // picks up (or finishes) a session from before a restart
  if (config.get('limitWait')) checkLimit(); // a limit that reset while Shellby was closed
  // Timers don't run while the PC sleeps: catch up on wake.
  powerMonitor.on('resume', () => { if (config.get('limitWait')) checkLimit(); if (config.get('focus')) advanceFocus(); if (routineService.isScheduling()) scheduleHeld(); });
  watchOutlook();
  watchUsage(); // the meter, without waiting for a prompt
  watchGuards();
  setTimeout(checkNudges, 60 * 1000);
  try { if (statusLine.upgradeStatusLine(shared.claudeSettings())) console.log('[shellby] updated the Claude Code status line command'); } catch (err) { log.warn('status line command could not be updated; left as it was', err?.message); }
  every(checkNudges, HOUR_MS);
  setTimeout(checkWrapUp, 2 * 60 * 1000);
  every(checkWrapUp, 30 * 60 * 1000);
  if (!applyHotkey(config.get('hotkey'))) console.warn('[shellby] hotkey unavailable:', config.get('hotkey'));
  applyLoginItem(config.get('openAtLogin'));
  setupUpdates();
  createClaudeUpdates();
  // Routines start either way: a failed CLI check must not silently leave them off.
  // Through recheckClaude (ipc/panel.js), like every later check: it notes the
  // sign-in the watch compares against, and Shellby opening on another account
  // than it closed on drops the meter's reading from the old one. Fake-CLI and
  // screenshot runs get the faked status there. The panel's bootstrap waits on
  // this same check (ipc/panel.js bootStatus) rather than running its own.
  const statusAtBoot = shared.recheckClaude();
  shared.statusAtBoot = statusAtBoot;
  statusAtBoot
    .then(() => { noteClaudeVersion(); refreshModels(); })
    .catch(err => log.warn('Claude CLI status check failed at boot', err?.message || String(err)))
    .finally(startScheduler);

  const reclamp = () => {
    const c = clampToDisplays(/** @type {import('electron').BrowserWindow} */ (shared.critter).getBounds(), workAreas());
    placeCritter(c.x, c.y);
  };
  screen.on('display-removed', reclamp);
  screen.on('display-metrics-changed', reclamp);

  if (!config.get('onboarded')) showPanel({ focusInput: false });
  // Back from "Update and restart": you pressed a button in the panel, so
  // that's where you land. Only the new version: the old one can start once
  // more while the installer runs, and is killed by it (updates.js).
  const afterUpdate = reopenAfterUpdate(config.get('reopenAfterUpdate'), app.getVersion());
  if (afterUpdate.clear) config.set({ reopenAfterUpdate: false });
  if (afterUpdate.open) showPanel();

  // Says good morning, or notices you've been away for a few days.
  wakeVoice();

  // A gallery link that launched us (or arrived while booting) runs now.
  shared.booted = true;
  const link = shared.pendingLink || findDeepLink(process.argv);
  shared.pendingLink = null;
  if (link) onDeepLink(link);
});

app.on('second-instance', (_e, argv) => {
  const link = findDeepLink(argv);
  if (link) return onDeepLink(link);
  // A dev run (`electron .` shares this profile) bumping into us isn't you
  // opening Shellby: it mustn't drag the panel over whatever you're doing.
  if (path.basename(argv[0] || '').toLowerCase() !== path.basename(process.execPath).toLowerCase()) {
    log.info('second-instance: a dev run started and exited; panel left alone');
    return;
  }
  if (shared.booted) { reachedForShellby(); showPanel(); }
});
// Quitting stops everything he started, in order (wiring/quit.js).
wireQuit(shared);
