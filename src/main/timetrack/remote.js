// Time on other computers: a folder added under Settings > Computers has a
// stand-in folder on this PC (remote/ssh.js anchors), and that stand-in is the
// project's key here. Conversations there run in it, so they're timed and
// written up like any other, and its commits are read over ssh.
//
// placeOf(dir) -> { host, dir, anchor, copy? } | null   (remote/service.js)
// git(place, args, { timeout }) -> { ok, out, error? }  (remote/service.js)

const path = require('path');
const gitinfo = require('../gitinfo');

const GIT_TIMEOUT_MS = 15000; // a computer that's off shouldn't hold the Time page up for long

/** The last part of a folder over there, whichever slashes it uses. */
const lastPart = dir => String(dir || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(dir || '');

/**
 * A stand-in folder -> the project it is: { root: the stand-in, name: "app (host)" },
 * or null when `dir` isn't one of your folders on another computer. A copy
 * Shellby made over there (place.copy) is left out: its conversation is kept
 * under the folder it was made from (worktree.originalCwd).
 * @param {(dir: string) => any} placeOf
 * @param {string} dir
 */
function projectFor(placeOf, dir) {
  if (typeof dir !== 'string' || !dir) return null;
  let place;
  try { place = placeOf(dir); } catch { return null; }
  if (!place || place.copy || typeof place.anchor !== 'string' || typeof place.dir !== 'string') return null;
  return { root: path.resolve(place.anchor), name: `${lastPart(place.dir)} (${place.host})` };
}

/**
 * Your commits between two times in a folder on another computer, oldest
 * first, as gitinfo.commitsBetween gives a local one's; null when `key` isn't
 * a folder over there (the caller reads it locally), [] when it can't be read.
 * @param {{ placeOf: (dir: string) => any, git: Function }} remote
 * @param {string} key
 * @param {number} from
 * @param {number} to
 */
function commitsFor(remote, key, from, to) {
  if (!remote?.placeOf || !remote.git) return null;
  let place;
  try { place = remote.placeOf(key); } catch { return null; }
  if (!place || place.copy) return null;
  const read = async () => {
    const opts = { timeout: GIT_TIMEOUT_MS };
    // No email there: every commit counts, as it does here (gitinfo.parseCommits).
    const [email, log] = await Promise.all([
      remote.git(place, ['config', '--get', 'user.email'], opts),
      remote.git(place, gitinfo.commitLogArgs(from, to), opts),
    ]);
    if (!log?.ok) return [];
    return gitinfo.parseCommits(String(log.out || '').slice(0, gitinfo.COMMIT_LOG_MAX), email?.ok ? email.out : '', from, to);
  };
  return read().catch(() => []);
}

module.exports = { projectFor, commitsFor, GIT_TIMEOUT_MS };
