// ci: a blocked step's Try again waits for you to press it, and never sends by itself
// Regression check: Try again used to count down ten seconds and press itself,
// sending "That was blocked: ... Try it again." as if you had typed it.
// No Claude account needed: results are rendered straight into the feed.
//   node scripts/e2e-blocked-retry.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9533;
const POLL_MS = 100;
const wait = ms => new Promise(r => setTimeout(r, ms));

// Longer than the ten seconds the old countdown took.
const IDLE_MS = 12000;
// A tool no deny rule of yours names: the case that used to count down.
const BLOCKED = "{ kind: 'result', ok: true, denials: [{ toolName: 'E2eBlockedTool', toolUseId: 'tu_e2e', summary: 'e2e step' }] }";

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  const app = spawn(require('electron') /* its binary, on any platform */, [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: { ...process.env, SHELLBY_E2E: '1', SHELLBY_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-')), SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47993' },
  });
  try {
    let list = [];
    for (let i = 0; i < 40 && !list.some(t => t.url.endsWith('panel.html')); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    const ws = new WebSocket(list.find(t => t.url.endsWith('panel.html')).webSocketDebuggerUrl);
    await new Promise(r => { ws.onopen = r; });
    let id = 0; const p = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); p.get(m.id)?.(m); };
    const ev = expr => new Promise(r => { const i = ++id; p.set(i, m => r(m.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })); });
    const until = async (expr, ms = 5000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { if (await ev(expr)) return true; await wait(POLL_MS); }
      return false;
    };
    await panelBooted(ev);
    await ev("shellby.setSettings({ onboarded: true }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");

    // What the strip sends is counted here and goes no further.
    await ev('window.__sent = []; SB.send = text => { window.__sent.push(text); }; true');

    // One block in the tab on screen, one in a tab out of sight that you then come to.
    await ev(`(() => { const t = SB.activeTab(); window.__a = t.id; t.render({ kind: 'text', text: 'first' }); t.render(${BLOCKED}); })()`);
    const stripA = "SB.state.tabs.get(window.__a).el.querySelector('.turn-denied')";
    const stripB = "SB.state.tabs.get(window.__b).el.querySelector('.turn-denied')";
    check(await until(`!!${stripA}?.querySelector('.denied-try')`), 'a blocked step offers Try again');
    await wait(IDLE_MS);
    check(await ev('window.__sent.length') === 0, 'left alone, nothing is sent');

    const b = await ev('SB.newTab({ focus: false, reuse: false }).then(t => { window.__b = t.id; return t.id; })');
    check(!!b && b !== await ev('window.__a'), 'a second conversation opened out of sight');
    await ev(`SB.state.tabs.get(window.__b).render(${BLOCKED})`);
    await ev('SB.activate(window.__b)');
    await wait(IDLE_MS);
    check(await ev('window.__sent.length') === 0, 'coming to a block that ended out of sight sends nothing either');

    // Pressing it is what sends, once; Fine only puts back the quiet line.
    await ev(`${stripB}.querySelector('.denied-try').click()`);
    check(await ev("window.__sent.length === 1 && window.__sent[0].includes('E2eBlockedTool')"), 'pressing Try again sends it once');
    check(await until(`!${stripB}`), 'and the strip goes');
    await ev('SB.activate(window.__a)');
    await ev(`${stripA}.querySelector('.denied-acts .ghost').click()`);
    check(await until(`!${stripA} && !!SB.state.tabs.get(window.__a).el.querySelector('.turn-denials')`), 'Fine puts back the quiet line');
    check(await ev('window.__sent.length') === 1, 'without sending anything');
  } catch (e) {
    check(false, e.message);
  } finally {
    app.kill();
  }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
