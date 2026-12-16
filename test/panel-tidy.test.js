const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makePanelTidy, shouldAsk, bytesOf, limitsFor, LIMITS, TEST_LIMITS, HIDDEN_MS, RETRY_MS, CHECK_MS, GROWN_BYTES } = require('../src/main/panel-tidy');
const { whatsKept } = require('../src/renderer/panel/tidy');

const MB = 1024 * 1024;
const grown = GROWN_BYTES + MB;
const base = { visible: false, hiddenAt: 0, askedAt: null, bytes: grown, now: HIDDEN_MS };

test('asks once the panel has been put away long enough and has grown', () => {
  assert.equal(shouldAsk(base), true);
});

test('never asks about a panel on screen, or one never put away', () => {
  assert.equal(shouldAsk({ ...base, visible: true }), false);
  assert.equal(shouldAsk({ ...base, hiddenAt: null }), false);
});

test('waits out a short hide: two quick looks are not a reload', () => {
  assert.equal(shouldAsk({ ...base, now: HIDDEN_MS - 1 }), false);
});

test('leaves a panel that has not grown alone', () => {
  assert.equal(shouldAsk({ ...base, bytes: GROWN_BYTES - 1 }), false);
  assert.equal(shouldAsk({ ...base, bytes: 0 }), false);
});

test('after a no, asks again only once the retry wait is over', () => {
  assert.equal(shouldAsk({ ...base, askedAt: HIDDEN_MS - 1000, now: HIDDEN_MS }), false);
  assert.equal(shouldAsk({ ...base, askedAt: HIDDEN_MS, now: HIDDEN_MS + RETRY_MS }), true);
});

test('the quick test timings only reach a dev run that asks for them', () => {
  assert.equal(limitsFor({ SHELLBY_PANEL_TIDY_TEST: '1' }, false), TEST_LIMITS);
  assert.equal(limitsFor({ SHELLBY_PANEL_TIDY_TEST: '1' }, true), LIMITS, 'never in an installed Shellby');
  assert.equal(limitsFor({}, false), LIMITS);
});

test('bytesOf reads the working set of the panel process and nothing else', () => {
  const metrics = [{ pid: 1, memory: { workingSetSize: 100 } }, { pid: 2, memory: { workingSetSize: 500 * 1024 } }];
  assert.equal(bytesOf(metrics, 2), 500 * MB);
  assert.equal(bytesOf(metrics, 3), 0);
  assert.equal(bytesOf(null, 2), 0);
  assert.equal(bytesOf([{ pid: 2, memory: { workingSetSize: 'lots' } }], 2), 0);
});

function fakePanel() {
  const contents = { reloads: 0, getOSProcessId: () => 42, reload() { this.reloads++; } };
  return { visible: false, destroyed: false, webContents: contents, isVisible() { return this.visible; }, isDestroyed() { return this.destroyed; } };
}

function harness({ bytes = grown, busy = () => false } = {}) {
  let clock = 0;
  let tick = null;
  const sent = [];
  const panel = fakePanel();
  const tidy = makePanelTidy({
    panel: () => panel,
    metrics: () => [{ pid: 42, memory: { workingSetSize: bytes / 1024 } }],
    send: (_w, channel) => sent.push(channel),
    log: { info() {} },
    busy,
    now: () => clock,
    setInterval: fn => { tick = fn; return { unref() {} }; },
    clearInterval: () => { tick = null; },
  });
  return { tidy, panel, sent, advance: ms => { clock += ms; tick?.(); }, ticking: () => !!tick };
}

test('a grown panel put away for ten minutes is asked, once per retry wait', () => {
  const h = harness();
  h.tidy.onHide();
  h.advance(HIDDEN_MS - CHECK_MS);
  assert.deepEqual(h.sent, []);
  h.advance(CHECK_MS);
  assert.deepEqual(h.sent, ['panel:tidy-ask']);
  h.advance(CHECK_MS);
  assert.equal(h.sent.length, 1, 'no second ask inside the retry wait');
});

test('showing the panel stops the watch', () => {
  const h = harness();
  h.tidy.onHide();
  h.tidy.onShow();
  assert.equal(h.ticking(), false);
  h.advance(HIDDEN_MS * 2);
  assert.deepEqual(h.sent, []);
});

test('a small panel is never asked', () => {
  const h = harness({ bytes: 250 * MB });
  h.tidy.onHide();
  h.advance(HIDDEN_MS * 3);
  assert.deepEqual(h.sent, []);
});

test('the yes reloads only the hidden panel, and only from the panel itself', () => {
  const h = harness();
  h.tidy.onHide();
  h.advance(HIDDEN_MS);
  assert.deepEqual(h.sent, ['panel:tidy-ask']);
  assert.equal(h.tidy.agreed({ someone: 'else' }), false, 'another window cannot reload the panel');
  h.panel.visible = true;
  assert.equal(h.tidy.agreed(h.panel.webContents), false, 'opened since: left alone');
  h.panel.visible = false;
  assert.equal(h.tidy.agreed(h.panel.webContents), true);
  assert.equal(h.panel.webContents.reloads, 1);
});

test('a yes nobody asked for reloads nothing', () => {
  const h = harness();
  h.tidy.onHide();
  assert.equal(h.tidy.agreed(h.panel.webContents), false);
  assert.equal(h.panel.webContents.reloads, 0);
});

test('main says no too when a turn started after the page said yes, and asks again later', () => {
  let running = true;
  const h = harness({ busy: () => running });
  h.tidy.onHide();
  h.advance(HIDDEN_MS);
  assert.equal(h.tidy.agreed(h.panel.webContents), false);
  assert.equal(h.panel.webContents.reloads, 0);
  running = false;
  h.advance(CHECK_MS);
  assert.equal(h.sent.length, 1, 'not straight away');
  h.advance(RETRY_MS);
  assert.equal(h.sent.length, 2, 'once the retry wait is over');
  assert.equal(h.tidy.agreed(h.panel.webContents), true);
});

test('a destroyed panel is neither asked nor reloaded', () => {
  const h = harness();
  h.tidy.onHide();
  h.panel.destroyed = true;
  h.advance(HIDDEN_MS);
  assert.deepEqual(h.sent, []);
  assert.equal(h.tidy.agreed(h.panel.webContents), false);
});

const idleTab = () => ({ busy: false, draft: '', attachments: [], queue: [], asks: new Map(), pending: 0, compacting: null, unread: false });
const calm = { view: 'chat', input: '', tabs: [idleTab(), idleTab()] };

test('says yes when nothing would be lost', () => {
  assert.equal(whatsKept(calm), null);
  assert.equal(whatsKept({ ...calm, tabs: [] }), null);
});

test('says no for anything that lives only in the page', () => {
  assert.match(whatsKept({ ...calm, view: 'workflows' }), /screen/);
  assert.match(whatsKept({ ...calm, input: 'half a thought' }), /written/);
  const one = patch => ({ ...calm, tabs: [idleTab(), { ...idleTab(), ...patch }] });
  assert.match(whatsKept(one({ busy: true })), /running/);
  assert.match(whatsKept(one({ compacting: { at: 1 } })), /running/);
  assert.match(whatsKept(one({ pending: 1 })), /running/);
  assert.match(whatsKept(one({ queue: [{ text: 'next' }] })), /queued/);
  assert.match(whatsKept(one({ draft: 'later' })), /draft/);
  assert.match(whatsKept(one({ attachments: ['a.png'] })), /draft/);
  assert.match(whatsKept(one({ asks: new Map([['q', {}]]) })), /question/);
});

test('an unread reply is not kept: main remembers it and the tabs bring it back', () => {
  assert.equal(whatsKept({ ...calm, tabs: [{ ...idleTab(), unread: true }] }), null);
});

test('a text field changed from how it began keeps the page; one as it began does not', () => {
  assert.match(whatsKept({ ...calm, fields: [{ value: 'half a comment', defaultValue: '' }] }), /edited/);
  assert.match(whatsKept({ ...calm, fields: [{ value: 'summary, edited', defaultValue: 'summary' }] }), /edited/);
  assert.equal(whatsKept({ ...calm, fields: [{ value: 'summary', defaultValue: 'summary' }, { value: '', defaultValue: '' }] }), null);
});

test('whitespace alone is not a draft', () => {
  assert.equal(whatsKept({ ...calm, input: '  \n', tabs: [{ ...idleTab(), draft: ' ' }] }), null);
});
