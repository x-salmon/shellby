// Persistent settings in %APPDATA%/Shellby/settings.json.
const fs = require('fs');
const path = require('path');
const workmode = require('./workmode');
const { writeFileDurable } = require('./durable');

const MODES = ['ask', 'smart', 'acceptEdits', 'plan', 'autonomous'];
const CREW_SIDES = ['left', 'right'];

// UI mode -> Claude Code --permission-mode value
const CLI_MODE = {
  ask: 'default',
  smart: 'auto',
  acceptEdits: 'acceptEdits',
  plan: 'plan',
  autonomous: 'bypassPermissions',
};

const DEFAULTS = {
  mode: 'ask',
  cwd: null, // null -> home dir
  recentFolders: [],
  hotkey: 'Control+Alt+Space',
  pushToTalk: false, // hold the hotkey to dictate a task with Windows speech recognition (see dictation.js)
  skin: 'classic',
  critterPos: null,
  critterScale: 1,
  crewSide: 'left',  // which side of him his helpers line up on: left | right (wiring/windows.js selfLeft)
  openAtLogin: false,
  notifications: true,
  recap: true,        // a digest of what happened when you come back after an hour away (see recap.js)
  leaveGuard: true,   // hold up a shutdown or sign-out while work is unpushed, uncommitted or mid-turn (see leaving.js)
  model: '', // '' -> Claude Code's default
  effort: '', // new conversations' effort: '' -> Claude Code's default; low | medium | high | xhigh | max (session/)
  effortPick: true, // with effort on Auto, size each new conversation from its first message instead (effort-pick.js)
  outputStyle: '', // '' -> the user's own; a style name otherwise (outputstyles.js)
  fallbackModel: '', // '' -> none; a model (models.js) Claude Code switches to when the chosen one is busy (session/)
  helperModel: '', // '' -> helpers run on the conversation's model; a model (models.js) for those that don't name their own (models.js helperEnv)
  claudeInChrome: false, // conversations can use Claude in Chrome, when its extension is installed (session/)
  shellAcknowledged: false, // ! in the box runs PowerShell commands; asked once in the confirm window (parity.js)
  claudePath: null, // set only when the user points at the CLI by hand (see claude/cli.js)
  idleCompact: false, // compact a long conversation shortly before its hour-long cache runs out (wiring/idle-compact.js)
  planOnly: false,  // leave API keys and other providers out of Claude Code's environment (see claude/cli.js)
  connectors: { on: false, claude: true, agents: true }, // one-key connectors' switches (connectors/; the gateway itself is sealed in connectors.bin). This PC only: never synced
  apiKeyBilling: false, // bill the API key saved in Settings instead (claude/api-key.js; the key is NOT here). This PC only: never synced
  localModel: { on: false, url: 'http://127.0.0.1:11434', model: '', jobs: {}, models: {}, answers: { on: false, model: '' }, agent: { on: false, model: '', helpers: '', quick: '' }, preset: 'off', makeRoom: true }, // small drafts on a local model first, Claude if it fails (local/model.js)
  localModelTally: null, // what the local model wrote and saved, for Settings (local/tally.js)
  onboarded: false,
  firstTour: false,  // a new install's first New task offers Show me around until it's opened once (onboarding.js, feed.js)
  rooms: null,       // which screens a new user has opened so far; null until first boot decides (see rooms.js)
  firstRun: null,    // First steps for someone new: which are done or skipped; null until first boot decides (see first-run.js)
  featureUse: null,  // how often each screen is opened, on this PC only, never synced (feature-use.js)
  quests: null,      // which quests are done, and whether the chat's quest card is hidden (see quests/index.js)
  // The gamification overhaul (docs/GAMIFICATION-PLAN.md), each on this PC only; molting lives in `xp`.
  reef: null,          // each project's reef health and coral (reef/index.js)
  reviewMastery: null, // review mastery: catches, quiz streak, tier (review-mastery.js)
  bugNests: null,      // bug history and nests (bugdex/nests.js)
  yearbook: null,      // the year so far, for Wrapped (yearbook.js)
  logbook: null,       // what the Logbook has shown (logbook.js)
  unlockSeen: null,    // the last level unlock the panel showed (progression/levels.js)
  reopenAfterUpdate: false, // "Update and restart" was pressed: { version, at }; that version opens the panel when it boots (updates.js)
  crabOnly: false,
  claudeElsewhere: false, // Claude Code only on another computer, over ssh: first run asks for one there, not here (onboarding.js)
  workMode: false,   // the tools up front and no crab on the desktop, laid over your own settings (see workmode.js)
  workOverrides: {}, // what you changed while in Work mode; it wins over Work mode's own (workmode.js write)
  wander: true,      // idle strolls near his spot (see desktop/motion.js)
  wanderChosen: false, // you set wander yourself: with Windows' animation effects off, only that strolls (desktop/motion.js wanders)
  onTop: false,      // drawn over your apps instead of on the desktop under them (see desktop/desktop-layer.js)
  perch: 'sometimes', // how often he climbs onto your windows: off | sometimes | often (see desktop/perch.js)
  perchIgnore: [],   // apps he stays off, by exe name ("Not on Spotify" in his menu)
  perchStats: null,  // { byExe }: where he's perched, for his favourite (kept on this PC only)
  climb: 'sometimes', // how often he climbs the edges of the screen: off | sometimes | often (see desktop/climb.js)
  mischief: 'off',   // the cheeky crab, strictly opt-in: off | cheeky | gremlin (see mischief.js)
  mischiefPranks: null, // { pinch, nudge, tracks, notes }: which pranks; anything unset is on
  mischiefLog: null, // { day, count, next }: today's pranks and when the next may be
  mischiefPause: 0,  // "Behave for an hour" from his menu: no mischief until then
  colony: 0,         // pals who hang out with him on the floor, 0 to 5 (see desktop/floor.js)
  chatter: 'normal', // how much he says and gets up to: quiet | work | normal | chatty (see voice.js)
  sounds: false,     // a little chirp when he speaks; off until you ask for it
  editor: 'auto',    // where file links open: auto | vscode | cursor | windsurf | insiders | system (see filelinks.js)
  panelZoom: 1,      // Ctrl+= / Ctrl+- in the panel
  soundFx: false,    // his feet, bumps, landings and a ta-da for big moments (see sounds.js)
  ambient: 'off',    // the background: off | surf | tidepool (src/renderer/critter/ambient.js)
  soundVolume: 60,   // 25 | 60 | 100: soft, normal, loud
  selfAware: true,   // Claude is told it's in Shellby and gets the crab's tools (see selfaware.js)
  suggestions: true, // ...and may offer Shellby features as one-tap cards
  taskBoard: true,   // ...and share a task board per project, to hand each other work (wiring/taskboard.js)
  engineerRecords: true, // Engineer mode: an approved decision is written down in the repo (docs/decisions)
  engineerChecksFirst: true, // Engineer mode: Claude may run the project's own checks before a decision
  engineerProjects: {}, // Engineer mode per project (by checks.projectKey): { on: every new conversation, allow: commands before a decision }
  handoffAsk: true,  // ...and a hand_off from one conversation to another waits on a card for your yes (wiring/chatlink.js)
  mutedSuggestions: [], // features the user said not to offer again
  voice: null,       // his seed, temperament and what he's said lately (see voice.js)
  finds: null,       // the shelf: everything he's dug up for you (see gifts/index.js)
  bugdex: null,      // the bugs Claude has fixed for you, in jars (see bugdex/index.js)
  events: null,      // tide events: each run's goals, and the medals won (see events.js)
  boardLast: null,   // where you stood on the friends' board last time it was drawn (see board.js)
  swaps: null,       // swaps with friends: offers out and in, and the last few done (see swaps.js)
  eggs: null,        // crab eggs: the ones he laid, the one you hatched, your clutch (see eggs.js)
  tideEvents: true,  // tide events on: their banner, goals, bugs and finds (see events.js)
  communityNews: true, // fetch the gallery's news feed once a day: contests, winners, events (see news.js); off fetches nothing
  news: null,        // { feed, fetchedAt, triedAt, seen }: the last good feed and the items you closed (see news.js); seen is synced
  shareWrapped: false, // during Wrapped week, put last year's numbers on your calling card for friends (see yearbook.js wrappedForCard)
  credits: null,     // { login, checkedAt, index }: what the signed-in GitHub login was credited for (see credits.js)
  sponsor: null,     // { login, checkedAt, sponsoring }: whether that login sponsors Shellby, as GitHub last said (see github/sponsor.js)
  signCommits: false, // a "Shipped-with: Shellby" trailer on Shellby's own bring-home commits (see crab-line.js)
  bond: null,        // how close you are, the days together, the moments he remembers (see bond.js)
  play: null,        // hide and seek and fetch scores (see play.js)
  scenesSeen: null,  // which of his little scenes he's done (see scenes.js)
  xp: null,          // XP and levels (see progression/xp.js); null -> level 1
  crew: null,        // { members }: one lasting helper crab per agent type, with its record (see crew-roster.js)
  home: null,        // { worn, seen }: the shell he lives in (see progression/shells.js); null -> his own
  focus: null,       // the focus session in progress (see focus.js)
  limitWait: null,   // { window, resetsAt }: napping until the usage limit resets (see limits.js)
  forecast: true,    // warn when you're on pace to fill the 5-hour window before it resets (see forecast.js)
  forecastWarned: null, // the reset time of the window last warned about, so each window warns once
  held: [],          // messages, routines and queued tasks waiting for the usage window to reset (see held.js)
  queueKeepAwake: true, // keep the PC from sleeping while a task waits for the reset or runs (main.js syncKeepAwake)
  spendGuard: true,  // stop unattended runs before they eat the share of the 5-hour window you keep (see guard.js)
  spendReserve: 25,  // % of the 5-hour window routines, workflows and away-from-the-PC Autonomous tabs leave you
  spendMaxMinutes: 60, // the longest one routine run may take
  holdBigTasks: false, // hold a message for the reset when it usually takes more than the window has left (usage/ledger.js)
  mergeSends: true,   // messages typed close together go to Claude as one turn (renderer/panel/queue-turns.js)
  modelSuggest: true, // a small message on a top model gets a card offering Haiku first, never switched without you (model-pick.js)
  modelAlways: {},    // { question | lookup | tweak: model }: kinds of small message that go to that model by themselves, with a note on the turn (model-pick.js)
  streaks: null,      // work days, projects and nudge settings (see progression/streaks.js)
  stickers: null,     // a sticker per project shipped, and where they sit on each shell (see stickers/index.js)
  beach: null,        // the beach: what you've seen on it and the high-water mark (see beach.js); this PC only
  tankLayouts: null,  // his tank's saved layouts (tank/layouts.js): synced, never on a card
  tankLive: null,
  tankTidy: null,     // whether he tidies his finds, and what he moved last (tank/tidy.js): per PC, never synced     // which of his tank's live decor is on (tank/gauges.js): per PC, never synced
  tank: null,         // his tank: its size, floor and back glass, and where each piece stands (see tank/index.js)
  painterShares: null, // { packId: { kind, id, version, url, at, listed, contest? } }: what you shared from the Painter, and whether the gallery has it yet (wiring/painter.js); this PC only
  painterPacks: null,  // { packId: true }: the packs the Painter wrote on this PC, the only ones it writes over (wiring/painter.js)
  tankLife: null,     // his life in it: what he uses most, sets shown, the biggest tank (see tank/life.js); this PC only
  checkups: null,     // each project's last dependency audit and outdated check (see checkup.js); this PC only
  weekly: null,       // what happened each day, for the week-in-review card (see weekly.js); this PC only
  loopLessons: true,  // a workflow loop that passed only after failing offers a CLAUDE.md rule (wiring/corrections.js offerLoop)
  loopMaxTries: 5,    // the most tries any workflow loop may take, whatever its step says (workflows/run-queue.js loopCap)
  flakyTests: true,   // spot tests that fail and then pass on the same code (see flaky/index.js)
  rewardCards: true,  // what a turn earned (a find, a catch, a trophy...) as a card at its end in Chat (see turn-rewards.js)
  surprises: true,    // now and then a fanfare for a real outcome: a critical hit, a clean landing (see surprises.js)
  shareButtons: true, // a 📸 on celebrations, for the moment's own card (moment-card.js); off, cards stay on Trophies
  crits: null,        // the surprises' luck: when the last one was, misses since, how many (see surprises.js); this PC only
  catchBugs: true,    // the Bugdex: catch each kind of bug Claude fixes (see bugdex/index.js)
  bugBattles: true,   // ...and show Claude's work on each one as a battle (see bugdex/battle.js)
  bugFollower: true,  // ...and his favourite catch follows him round the desk
  shareBugdex: false, // ...and put which kinds you've caught (and your badges) on your calling card, for friends
  checkEachTurn: false, // run the project's tests after a turn that changed files, and before bringing a copy home (see checks.js)
  checkTimeoutMin: 5, // the longest one check may run, in minutes (checks.TIMEOUTS_MIN)
  checksTrusted: {},  // { project root (lower-case): true | false }: asked once before running a project's own tests (checks.js)
  turnShots: true,   // before/after pictures of a Shellby dev server either side of a turn (see shots.js)
  flaky: null,        // which tests flaked, by project: names and hashes, never output (see flaky/index.js); this PC only
  timeTracking: null, // seconds on each project per day, clients and rates (see timetrack/index.js); this PC's own, synced only if you switch on "Sync my hours"
  timeElsewhere: null, // { shares, projects }: the hours your other PCs sync, and each project's details (see sync/hours.js); only sync writes it
  timeSync: null,     // { provider, account, links, sent }: sending days to Toggl, Clockify or Harvest (see timetrack/timesync.js); off until you connect one
  timeSyncToken: null, // ...and its token, encrypted by Windows (never in the clear)
  statusLinePrevious: null, // the Claude Code statusLine Shellby replaced (restored on remove)
  pausedHooks: [],    // hooks taken out of a Claude Code settings file by Pause, kept to put back (main.js pauseHook)
  externalSessions: true, // react to Claude Code sessions outside Shellby (via the plugin's hooks)
  github: null,       // GitHub features, name and avatar (see github/service.js); the token is NOT here
  issueWatch: null,   // which GitHub issues he has already offered to take on (see github/issues.js)
  backlogDoing: {},   // Next up items with a conversation on them, by project (see wiring/backlog.js); this PC only
  backlogHidden: {},  // Next up items you hid, by project; this PC only
  backlogTrackers: {}, // { project key: { server, kind: 'linear' | 'jira', scope } }: Linear or Jira issues on Next up, read through that MCP server (see backlog/trackers.js)
  sentry: null,       // { url, token (encrypted by Windows), links, snoozed }: errors from Sentry on Next up (wiring/sentry.js); this PC only, never synced
  ciSeen: null,       // { 'owner/repo#12': ms }: when you last opened each of your PRs, for "new comments" (see github/ci.js); this PC only
  gitlab: null,       // { ci, hosts }: watch GitLab merge requests through glab, and self-managed hosts to ask (see wiring/gitlab.js); glab keeps the sign-in
  gitlabSeen: null,   // { 'group/project!12': ms }: ciSeen for merge requests (see gitlab/watcher.js); this PC only
  syncGistId: null,   // the private gist progress syncs through
  syncStamps: null,   // { outfitAt, skinAt }: when they last changed, so sync keeps the newest
  autonomousAcknowledged: false,
  lastUsage: null,
  usageByHost: {},    // { host: reading }: plan usage of other computers signed in to another Claude account (usage/accounts.js)
  journalPending: [], // conversations whose handoff note was still settling at quit (see wiring/journal.js)
  spendLedger: [],    // who used the 5-hour and weekly limits (see spend.js)
  turnCosts: [],      // what each turn cost, by project and kind of ask, never the prompt (see usage/ledger.js); this PC only
  readNudges: { seen: {}, never: [] }, // files nudged about under a repeated read this week, and the ones never to again (read-nudge.js); this PC only
  // Lean Shell (efficiency.js, lean.js): cache reads per day, each project's
  // setup weight, what Claude Code used lately, plugins' always-on estimates,
  // what was tidied away (XP once each), and when things were first seen.
  cacheDays: {},
  cacheBreaks: {},      // warm caches that missed, per day and by what came before (cachebreak.js)
  setupWeights: {},
  leanUsed: null,
  pluginCosts: {},
  leanTidied: [],
  mcpSeen: {},          // when Shellby first saw each MCP server (one that's new isn't idle)
  pluginEnabledAt: {},  // when a plugin was turned back on from the Lean tab
  telemetryDays: {},    // Claude Code's own metrics per day: lines, edits accepted, commits (telemetry.js)
  claudeTelemetry: true, // conversations Shellby starts send Claude Code's metrics to Shellby, on this PC only
  uncompressedReplies: false, // ask Claude Code for uncompressed replies, past a proxy that cuts compressed ones off (claude/cli.js)
  openTabs: [],       // history ids of conversations open as tabs
  paneLayout: null,   // { grid, sizes }: the split view as you left it (shared/panes.js); null -> one pane
  paneShapes: [],     // [{ name, cols: [{ w, rows }] }]: layouts you saved by name, shapes only (shared/panes.js)
  pinnedTools: [],    // [{ kind, name }] shown as quick chips
  snippets: null,     // [{ name, text, hint?, newTab? }]: saved prompts, /name in the panel and @name in a terminal (see snippets.js); null -> the starters
  snippetUse: {},     // { name: { n, at } }: how often each snippet has run, and when last
  snippetFormat: 0,   // snippets.FORMAT once the saved list has been migrated to it
  learnedTricks: [],  // recently discovered skills/agents/commands
  skillsSeen: null,   // skills Claude has used in Shellby, so the first use of each is noticed (wiring/native.js)
  corrections: null,  // { events, offers }: corrections noted and rules offered from them (see corrections.js); this PC only
  routines: [],       // see routines/index.js
  depWatch: null,     // { enabled, lastScanAt, results }: the weekly package check (see depwatch/index.js); off until you turn it on
  plainCards: true, // permission cards and the Working bar say what a step does, in plain words (plain-words.js)
  keybindings: {},  // { shortcut id: [keys] }: the panel's shortcuts you changed (renderer/panel/shortcuts.js)
  askedBefore: true, // while you type a new task, a past conversation in the project that asked much the same (history/similar.js)
  attachWhatISaw: false, // the composer's "Attach what I just saw": reads the clipboard and failed commands only when pressed (just-saw.js)
  claudeTricks: true, // say what a new Claude Code can do, from its changelog (see claude/tricks.js)
  claudeTricksState: null, // { lastSeen, pending }: the version he last saw, and a card not yet dismissed
  cliModels: null, // { exe, size, mtimeMs, ids }: the model ids last read from the Claude Code CLI (claude/models-scan.js)
  claudeUpdates: null, // { mode, latest, lastCheckAt, … }: keeping Claude Code itself current (see claude/update.js); null -> tell me
  notes: null,        // { general, projects }: ideas to plan, build or ask about (see notes.js)
  health: null,       // health monitor settings (see health/service.js); null -> defaults
  lhmUpdate: null,    // { latest, lastCheckAt, lastAttemptAt }: LibreHardwareMonitor's latest release (see health/lhm-update.js)
  healthLog: [],      // recent health alerts, newest first
  channels: null,     // where to send "he needs you" when you're away (see channels/index.js)
  obs: null,          // { enabled, port }: the browser source for a stream (see obs.js)
  streamDeck: null,   // { enabled }: Allow, Deny, Stop, Bring it home and Ready to review on a Stream Deck (see deck.js)
  streamDeckToken: null, // the Stream Deck plugin's way in, encrypted by Windows (wiring/deck.js)
  streamDeckAdded: false, // the plugin has been handed to Stream Deck's installer at least once
  pocket: null,        // { enabled, login, dnsName, servedPort, notify }: Shellby on your phone, over your tailnet (wiring/pocket.js)
  pocketDevices: [],   // the paired phones: names, hashes of their tokens, push subscriptions (pocket/pairing.js)
  pocketSent: [],      // [{ key, answer }]: the last messages a phone sent, so one sent again after a restart isn't done twice (pocket/actions.js)
  hubPeers: [],        // your other PCs, for the hub: address, name, token sealed by Windows (hub/peers.js)
  hubSeen: {},         // what each of them last said about itself, shown while it's asleep (wiring/hub.js)
  hubName: '',         // what the hub calls this PC; empty: its computer name
  pagesSync: true,     // your pages go to your other PCs through Sync between PCs (sync/pages.js); each PC's own switch
  pocketVapid: null,   // the key push notifications to them are signed with, encrypted by Windows (pocket/push.js)
  rgb: null,          // { enabled, port }: his mood on the desk lighting (see rgb.js)
  rgbSaved: null,     // [{ id, name, saved }]: each device's own mode before Shellby painted it, put back on switching off
  discord: null,      // { enabled, task }: his level and what he's up to on your Discord profile (see discord.js); off until you turn it on
  nowPlaying: null,   // { enabled, headphones, remarks }: listening along (see media.js)
  typing: null,       // { enabled, remarks }: tapping along while you type (see typing.js); off until you turn it on
  typingBest: 0,      // your fastest burst, in words a minute (typing.js)
  weather: null,      // { enabled, place, remarks }: dressing for the weather outside (see weather/service.js); off until you pick a town
  weatherNow: null,   // the last reading from Open-Meteo (weather/index.js parseForecast)
  cli: null,          // { installed }: the `shellby` command (see clipath.js)
  remoteComputers: [], // [{ alias, added, check }]: other computers Claude Code runs on, over ssh (see remote/service.js)
  sshAgent: true,      // off: this PC can't run Windows' ssh agent, so Shellby never suggests it and asks for passphrases instead
  remoteFolders: [],   // [{ host, dir, anchor }]: folders on them, each with a stand-in folder on this PC
  remoteCopies: [],    // [{ host, dir, anchor }]: copies of a repository there (worktrees), and the repository behind each
  worktrees: false,   // each new tab in a git repo works in its own copy (see worktrees/index.js)
  clashWarnings: true, // say when two copies (or a copy and your checkout) change the same file (wiring/clashes.js)
  channelSecret: null, // the channel's token, encrypted by Windows (never in the clear)
  channelsConfirmed: null, // the destination you said yes to in the confirm window; nothing goes anywhere else (main.js channelPlace)
  cardDiscordOk: null, // the Discord webhook you said cards may go to (a hash of it): asked once each (ipc/surroundings.js)
  crashReports: 'ask',        // ask | always | never: whether crash reports go to Sentry (crash-report.js)
  crashReportDecisions: [],   // [{ until, send }]: each Send / Don't send answer and what it covered
  ideaAsked: false,           // he's asked for an idea once, at Buddies (feedback.js); never again
};

// A second copy of the settings, from the last boot that read them fine (and
// refreshed now and then while he runs), for when settings.json itself is lost.
const BACKUP_EVERY_MS = 60 * 60 * 1000;

class Config {
  /**
   * whenStill(key, fn): runs fn now, or once the crab stops walking
   * (desktop/still.js). Each save is a synchronous write of the whole file, and
   * mid-stride that is a visible stop. Left out (tests), every set() saves at once.
   * @param {string} dir
   * @param {{ now?: () => number, whenStill?: ((key: string, fn: () => void) => unknown) | null }} [opts]
   */
  constructor(dir, { now = Date.now, whenStill = null } = {}) {
    this.file = path.join(dir, 'settings.json');
    this.backup = path.join(dir, 'settings.backup.json');
    this.now = now;
    this.whenStill = whenStill;
    fs.mkdirSync(dir, { recursive: true });
    const { data, recoveredFrom, restoredFrom, unreadable } = loadSettings(this.file, this.backup);
    // Where a damaged settings.json was moved to (main.js logs it), or null.
    this.recoveredFrom = recoveredFrom;
    // The backup the settings came back from when settings.json was damaged or
    // missing, or null.
    this.restoredFrom = restoredFrom;
    // settings.json was damaged and there was no backup to bring back: this is
    // someone who was already here, starting over from the defaults.
    this.lost = !!recoveredFrom && !restoredFrom;
    // Why settings.json couldn't be read at all (still locked after retries), or
    // null. Then this session runs on defaults and never saves: writing would
    // replace the real settings, which are fine, just out of reach.
    this.unreadable = unreadable;
    this.data = { ...DEFAULTS, ...data };
    if (!MODES.includes(this.data.mode)) this.data.mode = DEFAULTS.mode;
    this.backedUpAt = 0;
    /** Called after each set(patch) with the data as it was (wiring/github.js). @type {((patch: object, prev: object) => void) | undefined} */
    this.onSet = undefined;
    if (restoredFrom) writeSettings(this.file, JSON.stringify(this.data, null, 2));
    if (!unreadable && !this.lost && Object.keys(data).length) this.backUp();
  }

  // Never throws: the backup is a spare, and a save must not fail over it.
  backUp() {
    this.backedUpAt = this.now();
    try { writeFileDurable(this.backup, JSON.stringify(this.data, null, 2)); } catch { /* the next one may land */ }
  }

  // What applies right now: Work mode's settings lay over your own (workmode.js).
  // `data` keeps your own, untouched.
  get(key) { return workmode.valueOf(this.data, key); }

  set(patch) {
    // Every save writes the defaults too, so a saved wander: true can't say
    // whether you chose it; this does (set from Settings, or another PC's sync).
    if (patch && 'wander' in patch && !('wanderChosen' in patch)) patch = { ...patch, wanderChosen: true };
    const prev = this.data;
    this.data = { ...this.data, ...patch };
    if (!this.unreadable) {
      if (this.whenStill) this.whenStill('settings', () => this.save());
      else this.save();
    }
    this.onSet?.(patch, prev);
    return this.data;
  }

  // The settings as they are when it runs: a save held while he walked writes
  // every change made meanwhile.
  save() {
    writeSettings(this.file, JSON.stringify(this.data, null, 2));
    if (this.now() - this.backedUpAt >= BACKUP_EVERY_MS) this.backUp();
  }

  addRecentFolder(dir) {
    const list = [dir, ...this.data.recentFolders.filter(d => d.toLowerCase() !== dir.toLowerCase())];
    this.set({ recentFolders: list.slice(0, 6) });
  }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

// Antivirus and search indexers briefly hold files open on Windows, which makes
// a read or rename fail with EPERM/EBUSY/EACCES. A few short waits (100 ms in
// all: this blocks the main process) usually see it through.
const BUSY_WAITS_MS = [10, 20, 30, 40];
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function retryBusy(fn) {
  for (const wait of BUSY_WAITS_MS) {
    try { return fn(); } catch (err) {
      if (!BUSY.has(err.code)) throw err;
      pause(wait);
    }
  }
  return fn();
}

/** The settings object in `text`, or null when it isn't one. */
function parseSettings(text) {
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch { return null; }
}

/** The backup's settings, or null when there's none or it's damaged too. */
function readBackup(backup) {
  try { return parseSettings(retryBusy(() => fs.readFileSync(backup, 'utf8'))); } catch { return null; }
}

// settings.json -> { data, recoveredFrom, restoredFrom, unreadable }. A missing
// file is a fresh profile, unless a backup says otherwise. One that can't be
// read as an object (half a write, or all zero bytes after a power cut) is moved
// aside rather than treated as empty: the next save would otherwise replace
// routines, snippets and XP with the defaults, with nothing left to rescue. Then
// the backup, when there is one, is what he starts from. One that can't be read
// or moved at all is left exactly where it is (unreadable: why).
function loadSettings(file, backup) {
  const none = { data: {}, recoveredFrom: null, restoredFrom: null, unreadable: null };
  let text;
  try { text = retryBusy(() => fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') return { ...none, unreadable: err.message };
    const saved = readBackup(backup);
    return saved ? { ...none, data: saved, restoredFrom: backup } : none;
  }
  const data = parseSettings(text);
  if (data) return { ...none, data };
  const aside = file.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
  try { retryBusy(() => fs.renameSync(file, aside)); } catch (err) {
    return { ...none, unreadable: `damaged, and couldn't be set aside: ${err.message}` };
  }
  const saved = readBackup(backup);
  return { ...none, data: saved || {}, recoveredFrom: aside, restoredFrom: saved ? backup : null };
}

// Via a temp file flushed to disk (durable.js), so neither a crash mid-write nor
// a power cut can leave half a settings.json, or one of zeros. A rename that
// stays blocked falls back to writing in place: better than losing the change.
function writeSettings(file, text) {
  try { writeFileDurable(file, text, { rename: (from, to) => retryBusy(() => fs.renameSync(from, to)) }); return; } catch (err) {
    if (!BUSY.has(err.code)) throw err;
  }
  fs.writeFileSync(file, text);
  fs.rmSync(file + '.tmp', { force: true });
}

module.exports = { Config, CREW_SIDES, MODES, CLI_MODE, DEFAULTS, readJson };
