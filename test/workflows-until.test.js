// "Keep going until it passes" (the until step): its steps run, then a check,
// and while the check fails Claude hears what it said and tries again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/main/workflows/engine');
const { validateWorkflow, capabilities, riskSignature } = require('../src/main/workflows/schema');

const wf = (steps, extra = {}) => {
  const r = validateWorkflow({ name: 'T', steps, ...extra });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.workflow;
};
const record = (over = {}) => ({ id: 'run-1', workflowId: 'wf', startedAt: Date.now(), trigger: { type: 'manual', data: {} }, inputs: {}, ...over });

function fx({ codes = [], claude, lesson } = {}) {
  const calls = [];
  let check = 0;
  const effects = {
    claude: async a => { calls.push(['claude', a]); return claude ? claude(a) : { ok: true, reply: 'done', tabId: 'tab-1' }; },
    run: async a => { calls.push(['run', a]); const code = codes[check++] ?? 0; return { output: code ? `FAIL test ${check}\n  expected 2, got 3` : 'all green', code }; },
    tell: async a => { calls.push(['tell', a]); },
    sleep: async () => {},
    lesson: async a => { calls.push(['lesson', a]); if (lesson) lesson(a); },
  };
  return { effects, calls };
}
const runIt = (workflow, effects, rec = record()) => new Engine({ workflow, record: rec, effects }).run();
const fix = (over = {}) => ({ id: 'fixing', type: 'until', command: 'npm test', tries: 3, steps: [{ id: 'fix', type: 'claude', prompt: 'Make the tests pass.', mode: 'acceptEdits' }], ...over });

test('a check that passes first time runs the steps once', async () => {
  const { effects, calls } = fx({ codes: [0] });
  const r = await runIt(wf([fix(), { type: 'tell', text: 'took {{ fixing.tries }}' }]), effects);
  assert.equal(r.status, 'ok');
  assert.deepEqual(calls.map(c => c[0]), ['claude', 'run', 'tell']);
  assert.equal(calls[2][1].text, 'took 1');
  assert.equal(r.steps.fixing.output.passed, true);
  assert.ok(r.steps['fixing.try0.fix']);
});

test('a failing check goes back to Claude, marked as data, until it passes', async () => {
  const { effects, calls } = fx({ codes: [1, 1, 0] });
  const r = await runIt(wf([fix()]), effects);
  assert.equal(r.status, 'ok');
  const prompts = calls.filter(c => c[0] === 'claude').map(c => c[1].prompt);
  assert.equal(prompts.length, 3);
  assert.equal(prompts[0], 'Make the tests pass.');
  assert.match(prompts[1], /^Text inside «» below comes from earlier steps/);
  assert.match(prompts[1], /This is try 2 of 3\. Last time, the check `npm test` didn't pass/);
  assert.match(prompts[1], /«The check failed \(exit code 1\)\.\nFAIL test 1\n {2}expected 2, got 3»/);
  assert.match(prompts[1], /Don't weaken, skip or delete the check/);
  assert.match(prompts[2], /try 3 of 3[\s\S]*FAIL test 2/);
  assert.deepEqual(r.steps.fixing.output.history.map(h => h.passed), [false, false, true]);
  assert.deepEqual(Object.keys(r.steps).filter(k => k.startsWith('fixing.')), ['fixing.try0.fix', 'fixing.try1.fix', 'fixing.try2.fix']);
});

test('out of tries fails the run with the last thing the check said', async () => {
  const { effects, calls } = fx({ codes: [1, 1] });
  const r = await runIt(wf([fix({ tries: 2 }), { type: 'tell', text: 'never' }]), effects);
  assert.equal(r.status, 'error');
  assert.match(r.error, /Still not passing after 2 tries:[\s\S]*FAIL test 2/);
  assert.equal(r.steps.fixing.output.exhausted, true);
  assert.ok(!calls.some(c => c[0] === 'tell'));
});

test('carry on after an error lets later steps see it ran out', async () => {
  const { effects, calls } = fx({ codes: [1] });
  const r = await runIt(wf([fix({ tries: 1, continueOnError: true }), { type: 'tell', text: 'ok={{ fixing.ok }}' }]), effects);
  assert.equal(r.status, 'ok');
  assert.equal(calls.at(-1)[1].text, 'ok=false');
});

test('a prompt that places {{ loop.feedback }} itself gets no second copy', async () => {
  const { effects, calls } = fx({ codes: [1, 0] });
  await runIt(wf([fix({ steps: [{ id: 'fix', type: 'claude', prompt: 'Go. {{ loop.feedback }}' }] })]), effects);
  const second = calls.filter(c => c[0] === 'claude')[1][1].prompt;
  assert.match(second, /Go\. «The check failed/);
  assert.doesNotMatch(second, /This is try/);
});

test('a test check reads the steps inside, and its feedback says what to fix', async () => {
  let n = 0;
  const steps = [
    { id: 'build', type: 'claude', prompt: 'Build it.' },
    { id: 'review', type: 'claude', prompt: 'Review it.', mode: 'plan', output: { approved: 'boolean', problems: 'string' } },
  ];
  const claude = a => {
    if (!a.prompt.startsWith('Review') && !a.prompt.includes('Review it.')) return { ok: true, reply: 'built', tabId: 't' };
    n++;
    const body = n < 2 ? '{"approved": false, "problems": "no tests"}' : '{"approved": true, "problems": ""}';
    return { ok: true, reply: `\`\`\`json\n${body}\n\`\`\``, text: `\`\`\`json\n${body}\n\`\`\``, tabId: 't' };
  };
  const { effects, calls } = fx({ claude });
  const r = await runIt(wf([{ id: 'fixing', type: 'until', test: 'review.approved', feedback: 'The reviewer said: {{ review.problems }}', steps }]), effects);
  assert.equal(r.status, 'ok', r.error);
  assert.equal(r.steps.fixing.output.tries, 2);
  const prompts = calls.filter(c => c[0] === 'claude').map(c => c[1].prompt);
  assert.match(prompts[2], /Build it\.[\s\S]*the test `review\.approved` didn't pass[\s\S]*«The reviewer said: no tests»/);
  // The reviewer only looks (Plan): it isn't told to fix anything.
  assert.doesNotMatch(prompts[3], /This is try|no tests/);
  assert.ok(!calls.some(c => c[0] === 'run'));
});

test('a replay runs no finished try or check again', async () => {
  const rec = record();
  const first = fx({ codes: [1, 0] });
  await runIt(wf([fix()]), first.effects, rec);
  const again = fx({ codes: [] });
  const r = await runIt(wf([fix()]), again.effects, rec);
  assert.equal(r.status, 'ok');
  assert.deepEqual(again.calls, []);
});

test('a run cut off mid-loop carries on from the try it was on', async () => {
  const rec = record();
  const w = wf([fix()]);
  // Try 1 failed its check; try 2's Claude step was cut off.
  const first = fx({ codes: [1], claude: a => (a.prompt.includes('try 2') ? { ok: false, error: 'crashed' } : { ok: true, reply: 'x', tabId: 't' }) });
  const r1 = await runIt(w, first.effects, rec);
  assert.equal(r1.status, 'error');
  for (const [k, s] of Object.entries(rec.steps)) {
    if (s.type === 'until' && Array.isArray(s.output?.history) && !s.output.exhausted) { s.status = 'pending'; continue; }
    if (s.status !== 'ok') delete rec.steps[k];
  }
  const second = fx({ codes: [0] });
  const r2 = await runIt(w, second.effects, rec);
  assert.equal(r2.status, 'ok', r2.error);
  const prompts = second.calls.filter(c => c[0] === 'claude').map(c => c[1].prompt);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /try 2 of 3/);
  assert.equal(r2.steps.fixing.output.tries, 2);
});

test('a retry after running out of tries starts over with fresh ones', async () => {
  const rec = record();
  const w = wf([fix({ tries: 2 })]);
  await runIt(w, fx({ codes: [1, 1] }).effects, rec);
  delete rec.steps.fixing; // what resumeRun does to an exhausted loop
  const again = fx({ codes: [0] });
  const r = await runIt(w, again.effects, rec);
  assert.equal(r.status, 'ok');
  assert.equal(again.calls.filter(c => c[0] === 'claude').length, 1);
  assert.equal(again.calls[0][1].prompt, 'Make the tests pass.');
  assert.ok(!rec.steps['fixing.try1.fix']);
});

test('lessons are offered once, only when it took more than one try', async () => {
  const one = fx({ codes: [0] });
  await runIt(wf([fix()]), one.effects);
  assert.ok(!one.calls.some(c => c[0] === 'lesson'));

  const rec = record();
  const two = fx({ codes: [1, 0] });
  await runIt(wf([fix()], { cwd: process.cwd() }), two.effects, rec);
  const lessons = two.calls.filter(c => c[0] === 'lesson');
  assert.equal(lessons.length, 1);
  assert.equal(lessons[0][1].check, 'npm test');
  assert.equal(lessons[0][1].history.length, 2);
  assert.equal(lessons[0][1].cwd, process.cwd());

  const replay = fx({ codes: [] });
  await runIt(wf([fix()], { cwd: process.cwd() }), replay.effects, rec);
  assert.ok(!replay.calls.some(c => c[0] === 'lesson'));

  const off = fx({ codes: [1, 0] });
  await runIt(wf([fix({ lessons: false })]), off.effects);
  assert.ok(!off.calls.some(c => c[0] === 'lesson'));
});

test('a lesson that throws never fails the run', async () => {
  const { effects } = fx({ codes: [1, 0], lesson: () => { throw new Error('nope'); } });
  const r = await runIt(wf([fix()]), effects);
  assert.equal(r.status, 'ok');
});

test('secrets in a check never reach Claude', async () => {
  const w = wf([fix({ command: 'test {{ secrets.TOKEN }}' })]);
  const calls = [];
  const effects = {
    claude: async a => { calls.push(a.prompt); return { ok: true, reply: 'x', tabId: 't' }; },
    run: async () => ({ output: `bad token hunter22`, code: calls.length > 1 ? 0 : 1 }),
    sleep: async () => {},
  };
  await new Engine({ workflow: w, record: record(), effects, secrets: { TOKEN: 'hunter22' } }).run();
  assert.doesNotMatch(calls[1], /hunter22/);
  assert.match(calls[1], /bad token ••••/);
});

test('the schema: a check is a command or a test, tries are 1-10, and it needs steps', () => {
  const v = s => validateWorkflow({ name: 'T', steps: [s] });
  assert.equal(v(fix()).ok, true);
  assert.match(v(fix({ command: '' })).errors[0].message, /Give it a check/);
  assert.match(v(fix({ test: 'fix.reply' })).errors[0].message, /not both/);
  assert.match(v(fix({ tries: 11 })).errors[0].message, /Try 1-10 times/);
  assert.match(v(fix({ steps: [] })).errors[0].message, /Add a step to repeat/);
  assert.match(v(fix({ retry: { times: 1 } })).errors[0].message, /Give the steps inside a retry/);
  assert.match(v(fix({ timeoutMin: 5 })).errors[0].message, /time limit/);
  assert.equal(v(fix()).workflow.steps[0].tries, 3);
  assert.equal(v(fix({ tries: undefined })).workflow.steps[0].tries, 3);
  assert.equal(v({ type: 'until', test: 'nope.ok', steps: [{ type: 'tell', text: 'x' }] }).ok, false);
});

test('the schema: a check command is something the confirm window shows and asks about again', () => {
  const w = wf([fix()]);
  assert.ok(capabilities(w).some(c => c === 'Run a command: npm test'));
  const changed = wf([fix({ command: 'npm test; rm -r x' })]);
  assert.notEqual(riskSignature(w), riskSignature(changed));
  assert.equal(riskSignature(wf([fix({ tries: 5 })])), riskSignature(w));
});

test("a check that couldn't start fails the step instead of spending a try", async () => {
  const calls = [];
  const effects = {
    claude: async a => { calls.push(a); return { ok: true, reply: 'x', tabId: 't' }; },
    run: async () => ({ output: 'spawn powershell.exe ENOENT', code: -1, timedOut: false }),
    sleep: async () => {},
  };
  const r = await runIt(wf([fix()]), effects);
  assert.equal(r.status, 'error');
  assert.match(r.error, /The check couldn't run: spawn powershell\.exe ENOENT/);
  assert.equal(calls.length, 1);
});

test('a check that ran out of time is a failed try, not a broken check', async () => {
  let n = 0;
  const effects = {
    claude: async () => ({ ok: true, reply: 'x', tabId: 't' }),
    run: async () => (n++ ? { output: 'ok', code: 0 } : { output: 'hung', code: -1, timedOut: true }),
    sleep: async () => {},
  };
  const r = await runIt(wf([fix()]), effects);
  assert.equal(r.status, 'ok', r.error);
  assert.match(r.steps.fixing.output.history[0].feedback, /ran out of time/);
});

test("the record keeps a shorter report than the one Claude hears next try", async () => {
  const long = Array.from({ length: 400 }, (_, i) => `line ${i} of a very long failing test report`).join('\n');
  const prompts = [];
  let n = 0;
  const effects = {
    claude: async a => { prompts.push(a.prompt); return { ok: true, reply: 'x', tabId: 't' }; },
    run: async () => (n++ ? { output: 'ok', code: 0 } : { output: long, code: 1 }),
    sleep: async () => {},
  };
  const r = await runIt(wf([fix()]), effects);
  const kept = r.steps.fixing.output.history[0].feedback;
  assert.ok(kept.length <= 2000, `kept ${kept.length}`);
  assert.match(kept, /line 399/);
  assert.ok(prompts[1].length > 5000, 'the next try hears the long version');
});

test('a replay still reaches the passing try after the cap in Settings came down', async () => {
  const rec = record();
  const w = wf([fix()]);
  await new Engine({ workflow: w, record: rec, effects: fx({ codes: [1, 1, 0] }).effects }).run();
  const again = fx({ codes: [] });
  const r = await new Engine({ workflow: w, record: rec, effects: again.effects, maxTries: 1 }).run();
  assert.equal(r.status, 'ok', r.error);
  assert.deepEqual(again.calls, []);
});

test('the cap in Settings lowers the tries of a fresh loop', async () => {
  const { effects, calls } = fx({ codes: [1, 1, 1] });
  const r = await new Engine({ workflow: wf([fix()]), record: record(), effects, maxTries: 2 }).run();
  assert.equal(r.status, 'error');
  assert.match(r.error, /after 2 tries/);
  assert.equal(calls.filter(c => c[0] === 'run').length, 2);
});

test('a Repeat for each inside a try still hears the failed check', async () => {
  const { effects, calls } = fx({ codes: [1, 0] });
  const inner = { id: 'files', type: 'each', over: '{{ trigger.files }}', steps: [{ id: 'one', type: 'claude', prompt: 'Fix {{ item }}. {{ loop.feedback }}', mode: 'acceptEdits' }] };
  const r = await runIt(wf([fix({ steps: [inner] })]), effects, record({ trigger: { type: 'manual', data: { files: ['a'] } } }));
  assert.equal(r.status, 'ok', r.error);
  const second = calls.filter(c => c[0] === 'claude')[1][1].prompt;
  assert.match(second, /This is try 2 of 3[\s\S]*FAIL test 1/);
});

test("keys a check prints are masked before Claude or the run's record sees them", async () => {
  const prompts = [];
  let n = 0;
  const effects = {
    claude: async a => { prompts.push(a.prompt); return { ok: true, reply: 'x', tabId: 't' }; },
    run: async () => (n++ ? { output: 'ok', code: 0 } : { output: 'FAIL pay.test.js\nusing sk_live_abcdefghij1234567890 at postgres://app:hunter2pass@db/x', code: 1 }),
    sleep: async () => {},
  };
  const r = await runIt(wf([fix()]), effects);
  const kept = r.steps.fixing.output.history[0].feedback;
  for (const text of [kept, prompts[1]]) {
    assert.doesNotMatch(text, /sk_live_abcdefghij|hunter2pass/);
    assert.match(text, /FAIL pay\.test\.js/);
  }
});
