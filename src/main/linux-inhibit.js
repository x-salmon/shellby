// Holding up a shutdown on Linux while work is at risk, the way Windows' Shutdown
// Block Reason does (away-service.js's guardSessionEnd).
//
// Windows asks each app as the session ends; logind wants to be told before.
// So while Shellby's verdict says hold, he keeps a "block" inhibitor for shutdown
// and sleep, with the reason. GNOME's and KDE's logout and shutdown dialogs list
// it ("Shellby: 2 projects have unpushed work") and offer to go anyway, and a
// root `systemctl poweroff -i` or a critical battery still goes straight through.
//
// The inhibitor is held by `systemd-inhibit ... cat`, reading a pipe Shellby
// holds open: if Shellby exits or crashes, the pipe closes, cat ends and the
// hold goes with it. It can never outlive him.
'use strict';
const { spawn } = require('child_process');

const WHY_MAX = 200;
// A reason that changes (a count going up) re-takes the hold at most this often.
const MIN_RETAKE_MS = 30 * 1000;

/**
 * -> { hold(reason), release(), get held() }. hold(null) releases.
 * @param {{ spawnImpl?: Function, platform?: string, now?: () => number, log?: { info: (...a: any[]) => void } | null }} [opts]
 */
function createInhibitor({ spawnImpl = spawn, platform = process.platform, now = () => Date.now(), log = null } = {}) {
  /** @type {import('child_process').ChildProcess | null} */
  let child = null;
  let why = '';
  let takenAt = 0;
  let broken = false; // no systemd-inhibit here: stop trying

  function release() {
    const c = child;
    child = null;
    why = '';
    if (!c) return;
    try { c.stdin?.end(); } catch { /* gone */ }
    try { c.kill(); } catch { /* gone */ }
  }

  function take(reason) {
    release();
    let c;
    try {
      c = spawnImpl('systemd-inhibit', ['--what=shutdown:sleep', '--mode=block', '--who=Shellby', `--why=${reason}`, 'cat'], { stdio: ['pipe', 'ignore', 'ignore'] });
    } catch (e) {
      broken = true;
      log?.info('shutdown hold unavailable', e.message);
      return;
    }
    c.on('error', e => { broken = true; if (child === c) { child = null; why = ''; } log?.info('shutdown hold unavailable', e.message); });
    // A refusal (polkit gives this to the desktop's own user, not to an ssh
    // session) exits at once with an error: don't ask again every few seconds.
    c.on('exit', code => {
      if (child === c) { child = null; why = ''; }
      if (code) { broken = true; log?.info('shutdown hold refused', `systemd-inhibit exited ${code}`); }
    });
    child = c;
    why = reason;
    takenAt = now();
  }

  return {
    /** Hold with this reason, or release with none. */
    hold(reason) {
      if (platform !== 'linux' || broken) return;
      const text = String(reason || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, WHY_MAX);
      if (!text) { release(); return; }
      if (child && text === why) return;
      if (child && now() - takenAt < MIN_RETAKE_MS) return; // held already; the new words can wait
      take(text);
    },
    release,
    get held() { return !!child; },
  };
}

module.exports = { createInhibitor, MIN_RETAKE_MS };
