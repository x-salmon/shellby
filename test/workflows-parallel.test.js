// "Do at the same time" (the parallel step): two lanes of steps run at once,
// each in its own Claude conversation, and a lane that fails lets the other finish.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/main/workflows/engine');
const { validateWorkflow } = require('../src/main/workflows/schema');

const wf = steps => {
  const r = validateWorkflow({ name: 'T', steps });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.workflow;
};
const record = () => ({ id: 'run-1', workflowId: 'wf', startedAt: Date.now(), trigger: { type: 'manual', data: {} }, inputs: {} });
const both = (a, b) => ({ id: 'build', type: 'parallel', a, b });
const ask = (id, prompt) => ({ id, type: 'claude', prompt, mode: 'acceptEdits' });

// A Claude effect whose calls can be held open, to see what overlaps.
function fx({ fail = () => false } = {}) {
  const calls = [];
  let open = 0;
  let most = 0;
  const effects = {
    claude: async a => {
      calls.push(a);
      open++; most = Math.max(most, open);
      await new Promise(r => setTimeout(r, 15));
      open--;
      return fail(a) ? { ok: false, error: `${a.prompt} broke` } : { ok: true, reply: `did ${a.prompt}`, tabId: `tab-${a.lane || 'main'}` };
    },
    tell: async a => { calls.push({ tell: a.text }); },
    sleep: async () => {},
  };
  return { effects, calls, most: () => most };
}
const runIt = (workflow, effects, rec = record()) => new Engine({ workflow, record: rec, effects }).run();

test('both lanes run at the same time, each in its own conversation', async () => {
  const f = fx();
  const r = await runIt(wf([both([ask('front', 'front')], [ask('back', 'back')]), { type: 'tell', text: '{{ front.reply }} + {{ back.reply }}' }]), f.effects);
  assert.equal(r.status, 'ok', r.error);
  assert.equal(f.most(), 2);
  const lanes = f.calls.filter(c => c.prompt).map(c => c.lane).sort();
  assert.deepEqual(lanes, ['build.a', 'build.b']);
  // What each lane hands on is there for the steps after.
  assert.equal(f.calls.at(-1).tell, 'did front + did back');
  assert.deepEqual(r.steps.build.output, { lanes: 2 });
});

test('steps in one lane run in order', async () => {
  const f = fx();
  await runIt(wf([both([ask('one', 'one'), ask('two', 'two {{ one.reply }}')], [ask('other', 'other')])]), f.effects);
  const a = f.calls.filter(c => c.lane === 'build.a').map(c => c.prompt);
  assert.equal(a.length, 2);
  assert.match(a[1], /^Text inside «»[\s\S]*two «did one»/);
});

test('a lane that fails lets the other finish, and a retry runs only what failed', async () => {
  const rec = record();
  const w = wf([both([ask('front', 'front')], [ask('slow', 'slow'), ask('back', 'back')])]);
  const first = fx({ fail: a => a.prompt === 'front' });
  const r1 = await runIt(w, first.effects, rec);
  assert.equal(r1.status, 'error');
  assert.match(r1.error, /front broke/);
  assert.equal(rec.steps['build.b.back'].status, 'ok', 'the other lane finished');
  // What resumeRun does: keep what finished, drop the rest.
  for (const [k, s] of Object.entries(rec.steps)) if (s.status !== 'ok') delete rec.steps[k];
  rec.order = rec.order.filter(k => rec.steps[k]);
  const second = fx();
  const r2 = await runIt(w, second.effects, rec);
  assert.equal(r2.status, 'ok', r2.error);
  assert.deepEqual(second.calls.map(c => c.prompt), ['front']);
});

test('a finished run replays without running anything again', async () => {
  const rec = record();
  const w = wf([both([ask('front', 'front')], [ask('back', 'back')])]);
  await runIt(w, fx().effects, rec);
  const again = fx();
  const r = await runIt(w, again.effects, rec);
  assert.equal(r.status, 'ok');
  assert.deepEqual(again.calls, []);
});

test('a loop in one lane keeps its own loop values', async () => {
  const f = fx();
  const each = (id, list) => ({ id, type: 'each', over: `{{ trigger.${list} }}`, steps: [ask(`${id}x`, `${id} {{ loop.number }}/{{ loop.count }}`)] });
  const rec = { ...record(), trigger: { type: 'manual', data: { two: ['a', 'b'], three: ['a', 'b', 'c'] } } };
  const r = await runIt(wf([both([each('left', 'two')], [each('right', 'three')])]), f.effects, rec);
  assert.equal(r.status, 'ok', r.error);
  const said = f.calls.map(c => c.prompt.split('\n').at(-1).replace(/[«»]/g, '')).sort();
  assert.deepEqual(said, ['left 1/2', 'left 2/2', 'right 1/3', 'right 2/3', 'right 3/3']);
});

test('the schema: both lanes need a step, and nothing in a lane can wait for you', () => {
  const v = s => validateWorkflow({ name: 'T', steps: [s] });
  assert.equal(v(both([ask('a1', 'x')], [ask('b1', 'y')])).ok, true);
  assert.match(v(both([ask('a1', 'x')], [])).errors[0].message, /Add a step to each lane/);
  for (const s of [{ type: 'ask', question: 'ok?' }, { type: 'wait', minutes: 5 }, { type: 'stop' }]) {
    const r = v(both([ask('a1', 'x')], [s]));
    assert.equal(r.ok, false, s.type);
  }
  // Not even inside an If in a lane.
  assert.equal(v(both([ask('a1', 'x')], [{ type: 'if', when: 'a1.ok', then: [{ type: 'stop' }] }])).ok, false);
  assert.match(v({ ...both([ask('a1', 'x')], [ask('b1', 'y')]), retry: { times: 1 } }).errors[0].message, /retry/);
});
