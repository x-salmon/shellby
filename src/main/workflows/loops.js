// Workflow steps that repeat or run side by side: Keep going until it passes
// (until) and Do at the same time (parallel). Mixed into the Engine
// (engine.js); `this` is the engine, and the replay rules are the same.
const expr = require('./expr');
const { StopRun, StepFailed, isAbort, abortError } = require('./run-errors');
const { redactLines } = require('../devservers/output');

const FEEDBACK_MAX = 6000;      // characters of a failed check handed back to Claude
const HISTORY_FEEDBACK_MAX = 2000; // what the run's record keeps of each try's report
const CHECK_TIMEOUT_MIN = 10;    // a check command's own time limit
const LOOKS_ONLY = ['plan', 'ask']; // Claude modes that can't change anything, so aren't told to fix
// Where an until loop tells the Claude steps inside it how the last try went.
// A symbol, so no {{ value }} can reach it.
const UNTIL = Symbol('until');
// Which lane of a parallel step a step runs in: its Claude steps get a conversation of their own.
const LANE = Symbol('lane');
const PARALLEL_LANES = ['a', 'b'];

// Object at run time: only the methods are copied (util.js mixin). The cast lets
// tsc see what the engine gives them.
const Base = /** @type {new () => {
  record: any,
  workflow: any,
  effects: any,
  maxTries: number,
  signal: AbortSignal,
  redact: (text: string) => string,
  now: () => number,
  set(entry: any, patch: any): void,
  list(steps: any[], prefix: string, ctx: any): Promise<any>,
  folder(step: any, ctx: any): string,
  condition(test: string, ctx: any, key: string): boolean,
}} */ (/** @type {unknown} */ (Object));

class Loops extends Base {
  // Do at the same time: both lanes run at once, each with its own copy of the
  // run's context (a loop in one can't change the other's loop.*), sharing what
  // steps hand on, and each with its own Claude conversation (LANE, read in
  // claude()). A lane that fails lets the other finish, so a retry only has
  // the failed lane's steps left to run.
  async parallel(step, key, ctx, entry) {
    this.set(entry, { status: 'running', output: { lanes: PARALLEL_LANES.length } });
    const settled = await Promise.allSettled(PARALLEL_LANES.map(lane => {
      const own = { ...ctx, [LANE]: `${key}.${lane}` };
      return this.list(step[lane] || [], `${key}.${lane}.`, own);
    }));
    const reasons = settled.flatMap(r => (r.status === 'rejected' ? [r.reason] : []));
    if (reasons.length) {
      // A stop beats a failure: the run was stopped, whichever lane noticed first.
      throw reasons.find(e => isAbort(e) || this.signal.aborted) || reasons[0];
    }
    const output = { lanes: PARALLEL_LANES.length };
    this.set(entry, { status: 'ok', endedAt: this.now(), output });
    ctx.steps[step.id] = output;
    return output;
  }

  // Keep going until it passes: run the steps, then the check. While it fails
  // and tries are left, run them again, and every Claude step inside hears what
  // the check said (claude() below). A try's steps are keyed `${key}.try${i}.`
  // and each check's result goes in the entry's history, so a replay walks the
  // same tries and runs no check twice.
  async until(step, key, ctx, entry) {
    const rec = this.record;
    let history = Array.isArray(entry.output?.history) ? entry.output.history : null;
    if (!history) {
      // A fresh start (a new run, or a retry after it ran out of tries): what
      // earlier tries' steps did says nothing about this one.
      const prefix = `${key}.try`;
      const mine = k => k.startsWith(prefix) && /^\d+\./.test(k.slice(prefix.length));
      for (const k of Object.keys(rec.steps)) if (mine(k)) delete rec.steps[k];
      rec.order = rec.order.filter(k => !mine(k));
      history = [];
    }
    const progress = () => this.set(entry, { status: 'running', output: { tries: history.length, passed: false, history } });
    progress();
    const before = { loop: ctx.loop, until: ctx[UNTIL] };
    const what = step.command ? `the check \`${step.command.split('\n')[0].slice(0, 200)}\`` : `the test \`${step.test}\``;
    let checked = false;
    // A replay walks at least as far as the try that passed, even if the cap in
    // Settings came down since: otherwise a finished loop would read as failed.
    const passedAt = history.findIndex(h => h.passed);
    const tries = Math.max(1, Math.min(step.tries, this.maxTries), passedAt + 1);
    // The full report of the try just checked; history keeps a shorter one.
    let fresh = '';
    try {
      for (let i = 0; i < tries; i++) {
        if (this.signal.aborted) throw abortError();
        const last = history[i - 1];
        const feedback = last && !last.passed ? (i === history.length && fresh) || last.feedback || '' : '';
        ctx.loop = { index: i, number: i + 1, count: tries, feedback };
        ctx[UNTIL] = { number: i + 1, count: tries, feedback, what };
        await this.list(step.steps, `${key}.try${i}.`, ctx);
        let result = history[i];
        if (!result) {
          const said = await this.check(step, key, ctx);
          if (this.signal.aborted) throw abortError();
          fresh = said.feedback;
          result = { number: i + 1, ...said, feedback: lastChars(said.feedback, HISTORY_FEEDBACK_MAX) };
          history = [...history, result];
          checked = true;
          progress();
        }
        if (result.passed) {
          const output = { passed: true, tries: i + 1 };
          this.set(entry, { status: 'ok', endedAt: this.now(), output: { ...output, history } });
          ctx.steps[step.id] = output;
          // Only when it took more than one try, and only the first time it
          // passes: a replay has nothing new to learn.
          if (checked && i > 0 && step.lessons !== false) this.lesson(step, `${key}.try${i}.`, ctx, history);
          return output;
        }
      }
    } catch (err) {
      if (err instanceof StopRun) this.set(entry, { status: 'ok', endedAt: this.now() });
      throw err;
    } finally {
      ctx.loop = before.loop;
      if (before.until) ctx[UNTIL] = before.until; else delete ctx[UNTIL];
    }
    // Out of tries. `exhausted` tells a retry of the run to start over with fresh tries.
    this.set(entry, { output: { tries: history.length, passed: false, history, exhausted: true } });
    const said = history.at(-1)?.feedback || '';
    const tail = said.trim().split('\n').slice(-8).join('\n');
    throw new StepFailed(`Still not passing after ${history.length} ${history.length === 1 ? 'try' : 'tries'}${tail ? `:\n${tail}` : '.'}`);
  }

  // What a check printed, safe to keep and to hand on: the run's own secrets,
  // then anything that looks like a key or a password in a URL (a test that
  // prints its config, an env dump), masked.
  said(text) {
    return redactLines(this.redact(String(text ?? '')).split('\n')).join('\n').trim();
  }

  // One check: { passed, code?, feedback }. The feedback is what Claude hears next try.
  async check(step, key, ctx) {
    if (step.command) {
      const { command, env } = expr.renderPowerShell(step.command, ctx);
      const r = await this.effects.run({ command, env, cwd: this.folder(step, ctx), timeoutMs: CHECK_TIMEOUT_MIN * 60000, signal: this.signal });
      // A check that never started isn't a failed try: Claude can't fix PowerShell
      // not launching, and spending tries on it only hides the real problem.
      if (!r.timedOut && (r.code == null || r.code === -1) && !this.signal.aborted) {
        throw new StepFailed(`The check couldn't run: ${this.said(r.output).slice(0, 500) || 'it never started.'}`);
      }
      const passed = r.code === 0 && !r.timedOut;
      if (passed) return { passed, code: r.code, feedback: '' };
      const said = this.said(r.output);
      const head = r.timedOut ? `The check ran out of time after ${CHECK_TIMEOUT_MIN} minutes.` : `The check failed (exit code ${r.code}).`;
      return { passed, code: r.code ?? null, feedback: `${head}${said ? `\n${lastChars(said, FEEDBACK_MAX)}` : ''}` };
    }
    const passed = this.condition(step.test, ctx, key);
    if (passed) return { passed, feedback: '' };
    let said = `The test “${step.test}” is still false.`;
    if (step.feedback) {
      try { said = expr.render(step.feedback, ctx); } catch { /* keep the plain one */ }
    }
    return { passed, feedback: lastChars(this.said(said), FEEDBACK_MAX) };
  }

  // A loop that passed after failing: what would have saved the first try is
  // worth keeping. The effect proposes it to the person; nothing waits for it.
  lesson(step, base, ctx, history) {
    // The conversation the passing try worked in gets the card, and its folder
    // says which project's CLAUDE.md the rule is for.
    const worked = this.record.order.filter(k => k.startsWith(base)).map(k => this.record.steps[k]).filter(e => e?.tabId);
    const claudeStep = worked.length ? findStep(step.steps, worked.at(-1).id) : null;
    let cwd = '';
    try { cwd = this.folder(claudeStep || step, ctx); } catch { /* the service falls back to the current folder */ }
    try {
      const p = this.effects.lesson?.({
        runId: this.record.id, workflowId: this.workflow.id, workflow: this.workflow.name, tabId: worked.at(-1)?.tabId || null,
        step: step.label || step.id, check: step.command || step.test, cwd, history,
      });
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* a lesson is extra: never the run's problem */ }
  }
}

/**
 * Inside an until loop after a failed check, what a Claude step is told on top
 * of its prompt: which try it is and what the check reported. A step that only
 * looks (a reviewer in Plan) isn't told to fix anything, and one whose prompt
 * already puts {{ loop.feedback }} where it wants it gets no second copy. An
 * `each` inside the try takes `loop` over, so its loop.feedback is empty and
 * the note still goes in. -> '' when there's nothing to say.
 */
function retryNote(step, ctx) {
  const until = ctx[UNTIL];
  if (!until?.feedback || LOOKS_ONLY.includes(step.mode)) return '';
  const placed = ctx.loop?.feedback === until.feedback && /\bloop\.feedback\b/.test(step.prompt);
  if (placed) return '';
  return `This is try ${until.number} of ${until.count}. Last time, ${until.what} didn't pass. What it reported:\n${expr.quoteForClaude(until.feedback)}\nFix what it reports, then stop. Don't weaken, skip or delete the check to make it pass.`;
}

// A step by id, anywhere under these steps.
function findStep(steps, id) {
  for (const s of steps || []) {
    if (s.id === id) return s;
    for (const k of ['then', 'else', 'steps', ...PARALLEL_LANES]) {
      const hit = Array.isArray(s[k]) ? findStep(s[k], id) : null;
      if (hit) return hit;
    }
  }
  return null;
}

// The end of a long text, starting on a whole line: test runners put the
// failures last.
function lastChars(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const nl = cut.indexOf('\n');
  return `…\n${nl >= 0 && nl < 200 ? cut.slice(nl + 1) : cut}`;
}

module.exports = { Loops, UNTIL, LANE, retryNote };
