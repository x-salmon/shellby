// How he takes a test run finishing (pure): the moment the checks land, not
// just the turn that came before them. Green after red is relief, bigger the
// more tests came back; red is a duck into his shell and a careful peek out,
// never an oof. A run that proves nothing (a timeout, a command that wouldn't
// start) and a result that changed nothing say nothing at all. The moves are
// .flourish-<name> in shared/crab-anim.css (flourish.js lists them).
// See test/check-reaction.test.js.

// Tests fixed at once that earn the big one, with both claws up.
const HOORAY_AT = 3;
// How long his mood is up: long enough for the move to play out.
const MS = { exhale: 3200, hooray: 4200, peek: 3200 };

const count = n => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const tests = n => `${n} test${n === 1 ? '' : 's'}`;

/**
 * reactionOf({ status, failing, before }) -> { state, flourish, line, ms } | null
 *   status: this run's verdict ('pass' | 'fail' | 'error' | 'timeout')
 *   failing: how many tests it failed (0 when it passed)
 *   before: how many the conversation's last run failed (0 when it was green
 *     or there was no run), so green only reacts when something was red
 * line is what he says: real counts, no scolding.
 * @param {{ status?: string, failing?: number, before?: number }} run
 * @returns {{ state: 'success' | 'error', flourish: string, line: string, ms: number } | null}
 */
function reactionOf({ status, failing = 0, before = 0 } = {}) {
  const was = count(before);
  const now = count(failing);
  if (status === 'pass') {
    if (!was) return null; // green all along: the turn's own hop was the cheer
    const flourish = was >= HOORAY_AT ? 'hooray' : 'exhale';
    return { state: 'success', flourish, line: was === 1 ? 'that one passes now' : `${tests(was)} green again`, ms: MS[flourish] };
  }
  if (status !== 'fail' || !now) return null;
  if (was && now === was) return null; // still the same ones: he's already seen
  const line = was && now < was ? `down to ${now} red` : `${tests(now)} red: let's look`;
  return { state: 'error', flourish: 'peek', line, ms: MS.peek };
}

module.exports = { reactionOf, HOORAY_AT };
