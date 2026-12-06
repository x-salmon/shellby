// Shellby on your phone, its notifications (pocket/notices.js): a permission
// prompt the phone could answer with Allow and Deny carries those two buttons
// (Android shows them), and only to a phone with full rights. A question, a
// plan or anything that waits for the desk never does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const push = require('../src/main/pocket/push');
const { answerable, createPocketNotices } = require('../src/main/pocket/notices');

const asking = { kind: 'asking', tabId: 't1', requestId: 'r1', label: 'Run a command', detail: 'npm test' };
const bash = { toolName: 'Bash', input: { command: 'npm test' } };

test('a plain prompt can be answered from its notification, a question or a plan cannot', () => {
  assert.deepEqual(answerable(asking, bash), { tabId: 't1', requestId: 'r1' });
  assert.equal(answerable(asking, { toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which?', options: [] }] } }), null);
  assert.equal(answerable(asking, { toolName: 'ExitPlanMode', input: { plan: 'Do it' } }), null);
  assert.equal(answerable(asking, { ...bash, runsCreated: ['script.ps1'] }), null, 'one for the desk');
  assert.equal(answerable(asking, null), null, 'already answered');
  assert.equal(answerable({ ...asking, kind: 'done' }, bash), null);
  assert.equal(answerable({ ...asking, requestId: '../x' }, bash), null);
  // The app shows a long command whole and may allow it; a notification shows a line, so no buttons.
  assert.equal(answerable(asking, { toolName: 'Bash', input: { command: 'x'.repeat(400) } }), null);
});

function notices(devices, { allow = { notifyAnswers: true }, notifyOff = false, title } = {}) {
  const sent = [];
  const realBuild = push.buildPushRequest;
  const realSend = push.sendPush;
  push.buildPushRequest = (sub, payload) => { sent.push({ to: sub.endpoint, payload }); return { url: sub.endpoint }; };
  push.sendPush = async () => ({ ok: true });
  const tab = { title, session: { pending: new Map([['r1', bash]]) } };
  const d = { config: { get: () => undefined }, manager: { tabs: new Map([['t1', tab]]) }, log: { info() {} } };
  const n = createPocketNotices(d, {
    settings: () => ({ enabled: true, allow, notify: { enabled: !notifyOff, events: { asking: true }, minSeconds: 0, whileFocused: true }, quiet: { on: false } }),
    devices: () => devices,
    saveDevices() {},
    vapidKeys: () => ({ publicKey: 'p', privateKey: 'k' }),
    waitingPrompts: () => [{ ...bash, tabId: 't1' }],
    changed() {},
  });
  const restore = () => { push.buildPushRequest = realBuild; push.sendPush = realSend; };
  return { n, sent, restore };
}

test('no buttons until Settings allows them: they can work from a locked phone', () => {
  const { n, sent, restore } = notices([{ id: 'a', rights: 'full', push: { endpoint: 'https://fcm.googleapis.com/a' } }], { allow: {} });
  try {
    assert.equal(n.notify(asking), true);
    assert.equal(sent[0].payload.answer, undefined);
  } finally { restore(); }
});

test('Allow and Deny ride only to a phone that may answer', () => {
  const { n, sent, restore } = notices([
    { id: 'a', rights: 'full', push: { endpoint: 'https://fcm.googleapis.com/a' } },
    { id: 'b', rights: 'readonly', push: { endpoint: 'https://fcm.googleapis.com/b' } },
  ]);
  try {
    assert.equal(n.notify(asking), true);
    const to = id => sent.find(s => s.to.endsWith(`/${id}`)).payload;
    assert.deepEqual(to('a').answer, { tabId: 't1', requestId: 'r1' });
    assert.equal(to('b').answer, undefined);
    assert.equal(to('a').url, '/#/prompt/t1/r1');
    assert.equal(to('b').url, '/#/prompt/t1/r1', 'a tap still opens the prompt');
  } finally { restore(); }
});

test('a page’s notify is a push named after the page, to every phone, and a tap opens the page', () => {
  const { n, sent, restore } = notices([
    { id: 'a', rights: 'full', push: { endpoint: 'https://fcm.googleapis.com/a' } },
    { id: 'b', rights: 'readonly', push: { endpoint: 'https://fcm.googleapis.com/b' } },
    { id: 'c', rights: 'full', push: null },
  ]);
  try {
    assert.equal(n.notifyPage({ id: 'print-queue', name: 'Print queue', title: 'Print done', body: 'Benchy finished in 42 min' }), true);
    assert.equal(sent.length, 2, 'both phones with notifications on, whatever their rights');
    const p = sent[0].payload;
    assert.equal(p.title, 'Page · Print queue', 'named as a page, so it never passes for Shellby');
    assert.equal(p.body, 'Print done: Benchy finished in 42 min');
    assert.equal(p.tag, 'page-print-queue');
    assert.equal(p.url, '/#/page/print-queue');
    assert.equal(p.answer, undefined, 'nothing to answer on a page');
    assert.equal(n.notifyPage({ id: '../x', name: 'Odd', title: 'x' }), false, 'an id that is not one');
    assert.equal(sent.length, 2);
  } finally { restore(); }
});

test('Continue on phone: a push that opens the conversation, only to phones that may carry it on', () => {
  const { n, sent, restore } = notices([
    { id: 'a', rights: 'full', push: { endpoint: 'https://fcm.googleapis.com/a' } },
    { id: 'b', rights: 'readonly', push: { endpoint: 'https://fcm.googleapis.com/b' } },
    { id: 'c', rights: 'full', push: null },
  ]);
  try {
    const r = n.sendTab('t1');
    assert.deepEqual(r, { ok: true, phones: 1 });
    assert.equal(sent.length, 1);
    assert.ok(sent[0].to.endsWith('/a'));
    assert.equal(sent[0].payload.url, '/#/tab/t1');
    assert.equal(sent[0].payload.tag, 'tab-t1');
    assert.match(n.sendTab('gone').error, /closed/);
    assert.match(n.sendTab('../x').error, /Which conversation/);
  } finally { restore(); }
});

test('Continue on phone says why when there is no phone to send to', () => {
  let x = notices([]);
  try { assert.match(x.n.sendTab('t1').error, /No phone is paired/); } finally { x.restore(); }
  x = notices([{ id: 'b', rights: 'readonly', push: { endpoint: 'https://fcm.googleapis.com/b' } }]);
  try { assert.match(x.n.sendTab('t1').error, /full rights/); } finally { x.restore(); }
});

test('Continue on phone: plain text only in its body, and not while phone notifications are off', () => {
  const phone = [{ id: 'a', rights: 'full', push: { endpoint: 'https://fcm.googleapis.com/a' } }];
  const title = 'Fix ‮evil\u0007 it';
  const off = notices(phone, { notifyOff: true, title });
  try { assert.match(off.n.sendTab('t1').error, /notifications are off/); } finally { off.restore(); }
  const on = notices(phone, { title });
  try {
    assert.equal(on.n.sendTab('t1').ok, true);
    assert.equal(on.sent[0].payload.body, 'Fix  evil  it', 'direction and control marks gone');
  } finally { on.restore(); }
});

