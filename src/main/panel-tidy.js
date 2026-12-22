// A hidden panel, loaded again once it has grown. Chromium never hands back the
// memory a page reached at its busiest: every screen you've opened stays built,
// and a long day took the panel's renderer from ~250 MB to ~800 MB (measured
// with scripts/soak-memory.js and on a live install). Conversations live in
// main, so a fresh page comes back with all of them (as window-revive.js relies
// on), at the size it started.
//
// Only while it's put away, so you never see it, and the page is ready before
// you open it again: the open stays as quick as ever. Main only asks; the panel
// says yes only when nothing would be lost (panel/tidy.js: no draft, nothing
// queued, running or asking, on the chat screen).
const MINUTE = 60_000;
const HIDDEN_MS = 10 * MINUTE;   // put away this long first: not between two quick looks
const CHECK_MS = MINUTE;
const RETRY_MS = 5 * MINUTE;     // after a no (a draft, a running turn), ask again later
const GROWN_BYTES = 450 * 1024 * 1024; // a fresh panel is ~250 MB; below this there's little to win
// SHELLBY_PANEL_TIDY_TEST=1 (dev runs only, scripts/e2e-panel-tidy.js): seconds, and any size.
const TEST_LIMITS = Object.freeze({ hiddenMs: 3000, checkMs: 1000, retryMs: 3000, grownBytes: 0 });
const LIMITS = Object.freeze({ hiddenMs: HIDDEN_MS, checkMs: CHECK_MS, retryMs: RETRY_MS, grownBytes: GROWN_BYTES });

/**
 * Should main ask the panel whether it may be loaded again?
 * @param {{ visible: boolean, hiddenAt: number | null, askedAt: number | null, bytes: number, now: number }} s
 * @param {typeof LIMITS} [limits]
 */
function shouldAsk({ visible, hiddenAt, askedAt, bytes, now }, limits = LIMITS) {
  if (visible || hiddenAt == null) return false;
  if (now - hiddenAt < limits.hiddenMs) return false;
  if (askedAt != null && now - askedAt < limits.retryMs) return false;
  return bytes >= limits.grownBytes;
}

/** The test timings for a dev run that asks for them; the real ones otherwise. */
const limitsFor = (env = process.env, isPackaged = false) => (!isPackaged && env.SHELLBY_PANEL_TIDY_TEST === '1' ? TEST_LIMITS : LIMITS);

/**
 * The panel renderer's working set, from app.getAppMetrics().
 * @param {Array<{ pid: number, memory?: { workingSetSize?: number } }>} metrics
 * @param {number} pid
 */
function bytesOf(metrics, pid) {
  const m = (Array.isArray(metrics) ? metrics : []).find(x => x?.pid === pid);
  const kb = Number(m?.memory?.workingSetSize);
  return Number.isFinite(kb) && kb > 0 ? kb * 1024 : 0;
}

/**
 * deps: { panel: () => BrowserWindow | null, metrics: () => app.getAppMetrics(),
 *         send: (win, channel) => void, log: { info }, limits?, now?, setInterval?, clearInterval?,
 *         busy?: () => boolean }   busy: main's own veto, a turn running or a question waiting
 *         in any conversation (one a phone or a routine started after the page said yes)
 */
function makePanelTidy(deps) {
  const now = deps.now || Date.now;
  const limits = deps.limits || LIMITS;
  const every = deps.setInterval || setInterval;
  const stop = deps.clearInterval || clearInterval;
  /** @type {number | null} */ let hiddenAt = null;
  /** @type {number | null} */ let askedAt = null;
  /** @type {any} */ let timer = null;

  const live = () => { const p = deps.panel(); return p && !p.isDestroyed() ? p : null; };

  function tick() {
    const p = live();
    if (!p) { if (timer) { stop(timer); timer = null; } return; }
    const pid = p.webContents.getOSProcessId();
    const bytes = bytesOf(deps.metrics(), pid);
    if (!shouldAsk({ visible: p.isVisible(), hiddenAt, askedAt, bytes, now: now() }, limits)) return;
    askedAt = now();
    deps.send(p, 'panel:tidy-ask');
  }

  return {
    onHide() {
      hiddenAt = now();
      askedAt = null;
      if (!timer) { timer = every(tick, limits.checkMs); timer?.unref?.(); }
    },
    onShow() {
      hiddenAt = null;
      if (timer) { stop(timer); timer = null; }
    },
    /** The panel said yes. -> whether it was loaded again (it may have been opened since). */
    agreed(sender) {
      const p = live();
      if (!p || sender !== p.webContents || p.isVisible()) return false;
      if (askedAt == null) return false; // only ever an answer to main's own ask
      if (deps.busy?.()) { askedAt = now(); return false; } // started since: ask again after the retry wait
      deps.log.info('loading the hidden panel again', `${Math.round(bytesOf(deps.metrics(), p.webContents.getOSProcessId()) / 1e6)} MB`);
      hiddenAt = now(); // still hidden: its fresh page starts the count again
      askedAt = null;
      p.webContents.reload();
      return true;
    },
    tick,
  };
}

module.exports = { makePanelTidy, shouldAsk, bytesOf, limitsFor, LIMITS, TEST_LIMITS, HIDDEN_MS, RETRY_MS, CHECK_MS, GROWN_BYTES };
