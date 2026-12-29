// On Linux a page that crashes is copied to disk by the system's own crash
// handler (systemd-coredump, apport) before it's gone, and only then does
// Electron hear that it died. A Chromium page reserves so much address space
// that the copy took 3 min 40 s on an Ubuntu 24.04 machine, with the panel
// frozen all that time. So Shellby's own pages ask for theirs to be left out,
// and window-revive.js has the panel back in a second. Only his pages: what
// Claude and your dev servers do when they crash is theirs to say.
'use strict';
const fs = require('fs');

// Which kinds of memory the kernel puts in a process's core dump (core(5)): none.
const NOTHING = '0x0';

/**
 * Leaves the process's memory out of its core dump. Linux only.
 * @returns {boolean} whether it was set. Not being let to is fine: it crashes as slowly as before.
 */
function skipCoreDump(pid, { platform = process.platform, write = fs.writeFileSync } = {}) {
  if (platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) return false;
  try { write(`/proc/${pid}/coredump_filter`, NOTHING); return true; } catch { return false; }
}

/** Every page Shellby opens, each time it loads: one loaded again after a crash is a new process. */
function skipCoreDumps(app, set = skipCoreDump) {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('dom-ready', () => { if (!wc.isDestroyed()) set(wc.getOSProcessId()); });
  });
}

module.exports = { skipCoreDump, skipCoreDumps };
