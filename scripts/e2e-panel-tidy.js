// ci: a put-away panel loaded again to hand back memory, never losing a draft or a running turn
// End-to-end check of panel-tidy.js against the dev app over CDP, with the fake
// CLI and the quick timings (SHELLBY_PANEL_TIDY_TEST=1: asked after 3 s hidden,
// at any size). A mark left on the page's window tells a reload apart: a fresh
// page doesn't have it.
//   node scripts/e2e-panel-tidy.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');
const { endApp } = require('./lib/end-app');
const { TEST_LIMITS } = require('../src/main/panel-tidy');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9394;
// Long enough for main to have asked twice, at the test timings.
const OUTLAST_MS = TEST_LIMITS.hiddenMs + TEST_LIMITS.retryMs + TEST_LIMITS.checkMs * 2;
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  const app = spawn(require('electron'), [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: {
      ...process.env,
      SHELLBY_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-')),
      SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'),
      SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47994',
      SHELLBY_PANEL_TIDY_TEST: '1',
      SHELLBY_E2E: '1', // off screen, never takes the focus
    },
  });
  let ws = null;
  try {
    let list = [];
    for (let i = 0; i < 60 && !list.some(t => t.url.endsWith('panel.html')); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    ws = new WebSocket(list.find(t => t.url.endsWith('panel.html')).webSocketDebuggerUrl);
    await new Promise(r => { ws.onopen = r; });
    let id = 0; const p = new Map();
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); p.get(m.id)?.(m); p.delete(m.id); };
    // Mid-reload an evaluate can go unanswered or throw: that reads as "not yet".
    const ev = expr => new Promise(r => {
      const i = ++id;
      const t = setTimeout(() => { p.delete(i); r(undefined); }, 3000);
      p.set(i, m => { clearTimeout(t); r(m.result?.result?.value); });
      ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
    });
    const until = async (expr, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return true; await wait(150); } return false; };
    const marked = () => ev('window.__tidyMark === 1');
    const send = text => ev(`(i => { i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); })(SB.$('input'))`);

    await panelBooted(ev);
    await ev("shellby.setSettings({ onboarded: true }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await send('stream the reply that should come back after a reload');
    check(await until("!SB.activeTab().busy && /come back after a reload/.test(SB.activeTab().el.textContent)"), 'a conversation with a reply in it');
    const tabId = await ev('SB.activeTab().id');
    // A second conversation finishes while you're in the first: it's unread, in the tab strip.
    await ev('SB.newTab({ reuse: false })');
    const otherId = await ev('SB.activeTab().id');
    await send('wait 1500 finished while you looked away');
    await ev(`SB.activate(${JSON.stringify(tabId)})`);
    check(await until(`SB.state.tabs.get(${JSON.stringify(otherId)}).unread === true`), 'a conversation finished in the background is unread');

    // 1. A draft in the box keeps the page.
    await ev("window.__tidyMark = 1; (i => { i.value = 'half a thought'; i.dispatchEvent(new Event('input')); })(SB.$('input'))");
    await ev('shellby.hide()');
    await wait(OUTLAST_MS);
    check(await marked(), 'a draft in the box keeps the page as it is');

    // 1b. So does a text field in the chat that's been typed in (a line comment, say).
    await ev("(i => { i.value = ''; i.dispatchEvent(new Event('input')); })(SB.$('input')); const ta = document.createElement('textarea'); ta.id = 'tidyProbe'; SB.activeTab().el.append(ta); ta.value = 'half a comment'");
    await wait(OUTLAST_MS);
    check(await marked(), 'a half-written comment in the chat keeps the page as it is');
    await ev("document.getElementById('tidyProbe').remove()");

    // 2. Nothing left to lose: the page is loaded again, and the conversation is back.
    await ev("(i => { i.value = ''; i.dispatchEvent(new Event('input')); })(SB.$('input'))");
    check(await until('window.__tidyMark === undefined && window.SB?.starting === false', OUTLAST_MS + 30000), 'with nothing to lose, the put-away page is loaded again');
    check(await until(`SB.state.tabs.has(${JSON.stringify(tabId)})`), 'the conversation is still there after the reload');
    check(await until(`/come back after a reload/.test(SB.state.tabs.get(${JSON.stringify(tabId)})?.el.textContent || '')`), 'and so is its reply');
    check(await ev(`SB.state.activeTab === ${JSON.stringify(tabId)}`), 'the conversation you were in is the one in front, not the newest');
    check(await until(`SB.state.tabs.get(${JSON.stringify(otherId)})?.unread === true`), 'the other one is still unread');

    // 3. A running turn keeps the page, however long it's been put away.
    await ev("SB.setView('chat')");
    await send('wait 12000 a slow one');
    check(await until('SB.activeTab().busy'), 'a slow turn is running');
    await ev('window.__tidyMark = 1');
    await wait(OUTLAST_MS);
    check(await marked(), 'a running turn keeps the page as it is');
  } catch (e) {
    console.log(`FAIL  ${e.message}`);
    fails++;
  } finally {
    ws?.close();
    endApp(app.pid);
  }
  await wait(800);
  console.log(fails ? `\n${fails} failed` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
