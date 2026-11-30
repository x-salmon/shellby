// Shellby's self-update. electron-updater does the fetching; this is the one
// small state machine the panel renders and the tray menu reads, so a new
// version is a button you press rather than something you discover by quitting
// twice. No Electron imports: main.js passes the updater in, which also lets
// test/updates.test.js drive it with a fake.

const { EventEmitter } = require('events');
const { win32 } = require('path');
const { rolloutPercent } = require('./rollout-stages');

const EVERY = 6 * 60 * 60 * 1000;
// After a failed check: try again sooner, then fall back to EVERY. Wi-Fi that
// was down at startup shouldn't mean six hours without updates.
const RETRY_AFTER = [10, 30, 60].map(m => m * 60 * 1000);

const clampPercent = n => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0);
const versionOf = info => (info && typeof info.version === 'string' ? info.version.slice(0, 40) : null);
// electron-updater errors carry a stack and sometimes a whole HTTP response.
const messageOf = e => String((e && e.message) || e || 'Update check failed').split('\n')[0].slice(0, 200);

const OFFLINE = /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_(?:REFUSED|RESET|CLOSED|TIMED_OUT)|ERR_ADDRESS_UNREACHABLE|ERR_PROXY_CONNECTION_FAILED|ERR_TIMED_OUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ETIMEDOUT/;
const RATE_LIMITED = /\b(?:403|429)\b|rate limit/i;
// A 403 on the installer itself is GitHub's storage refusing that one request
// (a signed link it wouldn't honour), not the API asking him to slow down.
const REFUSED_FILE = /Cannot download\b.*\b403\b/i;
const INTERRUPTED = /ERR_CONTENT_LENGTH_MISMATCH|ERR_INCOMPLETE_CHUNKED_ENCODING|sha512 checksum mismatch/i;

/**
 * The raw error in words for Settings (the log keeps the raw one).
 *   downloading: it failed partway through a download, not while asking
 */
function plainError(raw, { downloading = false } = {}) {
  const m = String(raw || '');
  if (/ENOSPC/.test(m)) return 'There was no room on the disk for the update.';
  if (OFFLINE.test(m)) return downloading ? 'The download stopped: this PC went offline.' : "Couldn't reach GitHub. Is this PC online?";
  if (RATE_LIMITED.test(m) && !REFUSED_FILE.test(m)) return 'GitHub asked him to slow down for a bit.';
  if (downloading || INTERRUPTED.test(m)) return "The download didn't finish.";
  return "Couldn't check for updates.";
}

/** Is version a later than b? Numbers part by part, so 0.100.0 beats 0.99.9. */
function isNewer(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const parts = v => v.split(/[.+-]/).slice(0, 3).map(n => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/**
 * A release out in stages (rollout-stages.js) that hasn't reached this PC:
 * electron-updater calls that "not available" and hands over the newer info.
 * -> { version, percent } or null. percent 0 is a halted release.
 */
function stagedOf(info, current, now) {
  const version = versionOf(info);
  if (!isNewer(version, current)) return null;
  // Out to everyone and still not offered: held back for another reason (an
  // OS it doesn't support), not by the rollout.
  const percent = rolloutPercent(info, now);
  return percent === null || percent >= 100 ? null : { version, percent };
}

const SCOOP_APP =/[\\/]scoop[\\/]apps[\\/]shellby[\\/]/i;
// Roots come from env vars, which may use forward slashes or end in one.
const underRoot = (exe, root) => !!root
  && exe.startsWith(`${win32.normalize(root).toLowerCase().replace(/\\+$/, '')}\\apps\\shellby\\`);

/**
 * Who installed this copy, when it isn't our own installer: 'scoop', 'package' or null.
 * Scoop unpacks the app under <root>\apps\shellby\ and updates it with
 * `scoop update`; electron-updater would install a second copy beside it.
 * On Linux electron-updater can only replace an AppImage ($APPIMAGE says this is
 * one): any other copy is a distribution's package's, or one you unpacked.
 */
function installedBy(execPath, env = process.env, platform = process.platform) {
  if (!execPath) return null;
  if (platform === 'linux') return env.APPIMAGE ? null : 'package';
  const exe = win32.normalize(String(execPath)).toLowerCase();
  if (SCOOP_APP.test(exe) || underRoot(exe, env.SCOOP) || underRoot(exe, env.SCOOP_GLOBAL)) return 'scoop';
  return null;
}

/**
 * States: `off` (a dev run, no updater at all) · `scoop` (Scoop updates this
 * copy, so we never ask) · `package` (on Linux, not an AppImage: the same) · `idle` (not asked yet) ·
 * `checking` · `current` (nothing newer) · `downloading` · `ready` (downloaded,
 * waiting for a restart) · `error` (until the next check). `rechecking` rides
 * along with `ready`: a look for anything newer, behind the install button.
 */
class Updates extends EventEmitter {
  constructor({ updater = null, managedBy = null, version = '', every = EVERY, prepare = null, timers = null, log = null, now = Date.now } = {}) {
    super();
    this.now = now;
    this.early = false;      // "Get it now": this PC is in every rollout that isn't halted
    // A package manager owns this install: hold no updater, so check() and
    // install() are no-ops and start() schedules nothing.
    this.updater = managedBy ? null : updater;
    this.version = version;
    this.every = every;
    this.prepare = prepare;
    this.timers = { setInterval, clearInterval, setTimeout, clearTimeout, ...(timers || {}) };
    this.timer = null;
    this.retryTimer = null;
    this.failures = 0;       // failed checks in a row, for RETRY_AFTER
    this.retryAt = null;     // when the next early retry is, if one is due
    this.log = log || (m => console.warn('[shellby] update check failed:', m));
    this.state = managedBy || (updater ? 'idle' : 'off');
    this.offered = null;     // the version on offer, once the check names one
    this.percent = 0;
    this.error = null;
    this.checkedAt = null;
    this.rechecking = false; // a check while `ready`, which never hides the install button
    this.announced = null;   // last version we fired `ready` for
    this.sent = null;        // last view we emitted, so idle progress stays quiet
    this.staged = null;      // { version, percent }: newer, but this PC isn't in its rollout yet
  }

  view() {
    return {
      state: this.state, version: this.offered, percent: this.percent, error: this.error,
      checkedAt: this.checkedAt, current: this.version, retryAt: this.state === 'error' ? this.retryAt : null,
      rechecking: this.rechecking, busy: this.state === 'checking' || this.state === 'downloading',
      staged: this.staged,
    };
  }

  start() {
    const u = this.updater;
    if (!u) return this;
    this.#judgeRollout(u);
    // While an update sits downloaded, later checks run quietly behind the
    // install button: only a release newer than the one on disk moves it.
    u.on('checking-for-update', () => {
      if (this.state !== 'ready') this.#set('checking', { error: null });
    });
    // autoDownload is on, so "available" already means the download has begun.
    u.on('update-available', info => {
      this.#recovered();
      const offered = versionOf(info) || this.offered;
      if (this.state === 'ready' && offered === this.offered) return void this.#set('ready', { error: null, staged: null }); // the cached file, found again
      this.#set('downloading', { offered, percent: 0, staged: null });
    });
    u.on('update-not-available', info => {
      this.#recovered();
      // With one downloaded, a newer release still rolling out is named too,
      // measured against the download, so Check again can offer it early.
      if (this.state === 'ready') return void this.#set('ready', { error: null, staged: stagedOf(info, this.offered || this.version, this.now()) });
      this.#set('current', { offered: null, percent: 0, checkedAt: Date.now(), staged: stagedOf(info, this.version, this.now()) });
    });
    u.on('download-progress', p => {
      if (this.state === 'ready') return; // an already-cached file reports progress after the fact
      this.#set('downloading', { percent: clampPercent(p && p.percent) });
    });
    u.on('update-downloaded', info => {
      this.#set('ready', { offered: versionOf(info) || this.offered, percent: 100, checkedAt: Date.now(), staged: null });
      // A restart-less day means every later check finds the same file again.
      if (this.announced !== this.offered) {
        this.announced = this.offered;
        this.emit('ready', this.view());
      }
    });
    // A failed re-check doesn't un-download what's already on disk.
    u.on('error', e => {
      if (this.state === 'ready') this.#recheckFailed(e);
      else this.#failed(e);
    });
    this.check();
    this.timer = this.timers.setInterval(() => this.check(), this.every);
    return this;
  }

  /**
   * Ask GitHub. Resolves once the check has settled; any download carries on
   * behind it. Still asks once an update is ready, so a release that lands
   * after the download replaces it rather than needing a second restart.
   */
  async check() {
    if (!this.updater || this.view().busy || this.rechecking) return this.view();
    if (this.state === 'ready') this.#set('ready', { rechecking: true, error: null });
    else this.#set('checking', { error: null });
    try {
      const result = await this.updater.checkForUpdates();
      // With autoDownload, a failed download emits `error` (handled in start())
      // and then rejects this promise too. Nothing else awaits it, so left
      // alone it surfaced as an unhandled rejection on top of the error shown.
      const download = /** @type {{ downloadPromise?: Promise<unknown> | null } | null | undefined} */ (result)?.downloadPromise;
      download?.catch(() => {});
    } catch (e) {
      // The `error` event normally beats us here; this covers a bare rejection.
      if (this.state === 'checking') this.#failed(e);
      else if (this.state === 'ready' && !this.error) this.#recheckFailed(e);
    } finally {
      if (this.rechecking) this.#set(this.state, { rechecking: false });
    }
    return this.view();
  }

  /**
   * "Get it now" on a release still rolling out: this PC joins the rollout for
   * the rest of the run, and asks again. A halted one (0%) stays out of reach.
   */
  async getEarly() {
    if (!this.updater || !this.staged || this.staged.percent === 0) return false;
    this.early = true;
    await this.check();
    return true;
  }

  // Whether this PC is in a release's rollout, by the stage its age says it
  // should be at rather than the one the last Rollout run got round to
  // (rollout-stages.js). electron-updater's own check still decides who is in
  // a given share, by this install's id, so the same PCs go first as before.
  #judgeRollout(u) {
    const builtIn = typeof u.isUserWithinRollout === 'function' ? u.isUserWithinRollout : null;
    u.isUserWithinRollout = info => {
      const percent = rolloutPercent(info, this.now());
      if (percent === null || percent >= 100) return true;
      if (percent === 0) return false;
      if (this.early) return true;
      return builtIn ? builtIn({ ...info, stagingPercentage: percent }) : false;
    };
  }

  /** Install now: the installer runs silently and Shellby comes back on the new version. */
  install() {
    if (!this.updater || this.state !== 'ready') return false;
    if (this.prepare) this.prepare(this.offered);
    this.updater.quitAndInstall(true, true);
    return true;
  }

  stop() {
    if (this.timer) this.timers.clearInterval(this.timer);
    this.timer = null;
    this.#cancelRetry();
  }

  // Plain words on screen, the raw error in the log, and an early retry while
  // there are any left (RETRY_AFTER); after that the usual six-hourly check.
  #failed(e) {
    const raw = messageOf(e);
    this.log(raw);
    const error = plainError(raw, { downloading: this.state === 'downloading' });
    this.#cancelRetry();
    const wait = RETRY_AFTER[this.failures];
    this.failures++;
    if (wait && this.updater) {
      this.retryAt = Date.now() + wait;
      this.retryTimer = this.timers.setTimeout(() => { this.retryTimer = null; this.retryAt = null; this.check(); }, wait);
      this.retryTimer?.unref?.(); // never what keeps Shellby (or a test) running
    }
    this.#set('error', { error });
  }

  // The update on disk stays installable; the error is only there so a
  // re-check someone asked for can say it didn't get through.
  #recheckFailed(e) {
    const raw = messageOf(e);
    this.log(raw);
    this.#set('ready', { error: plainError(raw) });
  }

  #recovered() {
    this.failures = 0;
    this.#cancelRetry();
  }

  #cancelRetry() {
    if (this.retryTimer) this.timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryAt = null;
  }

  #set(state, patch = {}) {
    Object.assign(this, patch, { state });
    const view = this.view();
    const json = JSON.stringify(view);
    if (json === this.sent) return; // rounded progress repeats itself; don't wake the panel for it
    this.sent = json;
    this.emit('changed', view);
  }
}

/** One line for the tray menu, which has no room for a status line and a button. */
function trayLabel(view) {
  if (!view || view.state === 'off' || view.state === 'scoop' || view.state === 'package') return null;
  if (view.state === 'ready') return `Update to ${view.version || 'the new version'} and restart`;
  if (view.state === 'downloading') return `Downloading update… ${view.percent}%`;
  if (view.state === 'checking') return 'Checking for updates…';
  return 'Check for updates';
}

// Past this, an "Update and restart" that never arrived is forgotten.
const REOPEN_WAIT_MS = 10 * 60 * 1000;

/**
 * What a boot does with settings' `reopenAfterUpdate`: { version, at } from
 * "Update and restart" (true from versions before it named one). The old
 * version can start once more while the installer is still running, then be
 * killed by it: only the version being installed opens the panel and clears it.
 * -> { open, clear }
 */
function reopenAfterUpdate(flag, version, now = Date.now()) {
  if (!flag) return { open: false, clear: false };
  if (typeof flag !== 'object' || !flag.version || flag.version === version) return { open: true, clear: true };
  const stale = !(now - flag.at < REOPEN_WAIT_MS);
  return { open: false, clear: stale };
}

/**
 * A scripted stand-in for electron-updater, so a dev run can walk the whole
 * sequence (offer → download → ready, or a failure) without cutting a release:
 * `SHELLBY_FAKE_UPDATE=1 npm start`. Set it to `fail` for the offline path,
 * or `staged` for a release whose rollout hasn't reached this PC.
 */
function fakeUpdater({ version = '99.0.0', mode = 'ok', step = 600 } = {}) {
  const u = /** @type {EventEmitter & { quitAndInstall: (...args: unknown[]) => void, checkForUpdates: () => Promise<unknown>, isUserWithinRollout?: (info: object) => boolean | Promise<boolean> }} */ (new EventEmitter());
  u.quitAndInstall =(...args) => console.log('[shellby] fake updater would install now', args);
  u.checkForUpdates = async () => {
    u.emit('checking-for-update');
    await new Promise(r => setTimeout(r, step));
    if (mode === 'fail') return u.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    if (mode === 'current') return u.emit('update-not-available', { version });
    // Out to 10% as of now, and this PC isn't in it until "Get it now" lets it in.
    if (mode === 'staged') {
      const info = { version, stagingPercentage: 10, releaseDate: new Date().toISOString() };
      if (!(await u.isUserWithinRollout?.(info))) return u.emit('update-not-available', info);
    }
    u.emit('update-available', { version });
    for (const percent of [8, 24, 51, 77, 96]) {
      await new Promise(r => setTimeout(r, step));
      u.emit('download-progress', { percent });
    }
    await new Promise(r => setTimeout(r, step));
    u.emit('update-downloaded', { version });
    return { updateInfo: { version } };
  };
  return u;
}

module.exports = { Updates, trayLabel, fakeUpdater, installedBy, plainError, reopenAfterUpdate, isNewer, EVERY, RETRY_AFTER, REOPEN_WAIT_MS };
