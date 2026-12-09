// ci: sprint: the Sprint screen on the bar runs the built-in page; welcome, example, quick add, editor Save, auto-tracking
// The Sprint screen (src/renderer/panel/sprint.js) against the dev app with the
// fake Claude CLI:
//   - the dock has a Sprint button, and it opens the built-in "sprint" page
//     (src/main/pages/builtin.js), which isn't a tile on the Pages shelf
//   - a fresh profile shows the welcome (Let Claude build my sprint)
//   - Show me an example fills the plan; quick add (Enter) and the editor's Save write work items: forms work in the pages sandbox
//   - Shellby's tracker (wiring/sprint.js) writes autoSeenAt, and the auto bar shows
// Screenshots go in [dir] (default %TEMP%\shellby-e2e-sprint).
//   node scripts/e2e-sprint.js [--shots <dir>]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');
const { savePng } = require('./lib/shot');
const { endApp } = require('./lib/end-app');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9395;
const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(os.tmpdir(), 'shellby-e2e-sprint');
const wait = ms => new Promise(r => setTimeout(r, ms));

/** A CDP connection: -> { send, ev, close } (ev in contextId when given). */
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise(r => { ws.onopen = r; });
  let id = 0;
  const p = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); p.get(m.id)?.(m); p.delete(m.id); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; p.set(i, m => r(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr, contextId) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, ...(contextId ? { contextId } : {}) }))?.result?.value;
  return { send, ev, close: () => ws.close() };
}

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  fs.mkdirSync(SHOTS, { recursive: true });
  const app = spawn(require('electron') /* its binary, on any platform */, [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: {
      ...process.env, SHELLBY_E2E: '1', SHELLBY_USER_DATA: fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-'))),
      SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47995',
    },
  });
  /** @type {any} */
  let panel = null;
  /** @type {any} */
  let page = null;
  try {
    let list = [];
    for (let i = 0; i < 60 && !list.some(t => t.url.endsWith('panel.html')); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    panel = await connect(list.find(t => t.url.endsWith('panel.html')).webSocketDebuggerUrl);
    const ev = panel.ev;
    const until = async (expr, ms = 15_000) => { for (let t = 0; t < ms; t += 150) { if (await ev(expr)) return true; await wait(150); } return false; };
    const data = () => ev("shellby.pages.data('sprint').then(d => d.values)");

    await panelBooted(ev);
    await ev("shellby.setSettings({ onboarded: true, mode: 'smart', rooms: null }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await ev('shellby.fitPanel?.({ width: 1400, height: 900 })');

    check(await until("!!document.querySelector('.dock [data-view-btn=\"sprint\"]')"), 'the bar has a Sprint button');
    await ev("document.querySelector('.dock [data-view-btn=\"sprint\"]').click()");
    check(await until("SB.state.view === 'sprint' && !!document.querySelector('#sprintHost iframe.pg-frame')"), 'it opens the Sprint screen with the page in it');
    check(!(await ev("!!document.querySelector('#sprintHost .pg-card.bad')")), 'the page loads (no broken card)');
    check(!(await ev("!!document.querySelector('#sprintHost .back-btn')")), 'with no way back to Pages: it is its own screen');
    check((await ev("shellby.pages.list().then(r => r.pages.some(p => p.id === 'sprint'))")) === false, "it isn't a tile on the Pages shelf");

    // The page's own frame: a target of its own when out of process, else a world in the panel's frame.
    let ctx = 0;
    for (let i = 0; i < 40 && !page && !ctx; i++) {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json().catch(() => []);
      const t = targets.find(x => /^shellby-page:\/\/sprint/i.test(x.url));
      if (t?.webSocketDebuggerUrl) { page = await connect(t.webSocketDebuggerUrl); break; }
      const tree = await panel.send('Page.getFrameTree');
      const walk = n => (/^shellby-page:\/\/sprint/i.test(n.frame.url) ? n.frame.id : (n.childFrames || []).map(walk).find(Boolean));
      const fid = tree && walk(tree.frameTree);
      if (fid) ctx = (await panel.send('Page.createIsolatedWorld', { frameId: fid, worldName: 'e2e', grantUniveralAccess: true }))?.executionContextId || 0;
      if (!page && !ctx) await wait(250);
    }
    const inPage = expr => (page ? page.ev(expr) : ev(expr, ctx));
    const untilPage = async (expr, ms = 15_000) => { for (let t = 0; t < ms; t += 150) { if (await inPage(expr)) return true; await wait(150); } return false; };
    check(!!(page || ctx), 'reached the page frame');

    check(await untilPage("!!document.querySelector('.welcome .btn.big')"), 'a fresh profile shows the welcome with Let Claude build my sprint');
    await savePng(panel.send, path.join(SHOTS, '1-welcome.png'));
    await inPage("[...document.querySelectorAll('.wl-actions .btn')].find(b => /example/i.test(b.textContent)).click()");
    check(await until("shellby.pages.data('sprint').then(d => (d.values.features || []).length > 3 && d.values.seeded === true)"), 'Show me an example fills the plan');
    check(await untilPage("!document.querySelector('.welcome') && !!document.querySelector('.tl-lab')"), 'and the timeline shows it');

    const before = ((await data()).features || []).length;
    await inPage("document.querySelector('[data-tab=\"features\"]').click()");
    check(await untilPage("!!document.querySelector('.quick input')"), 'the Work tab has quick add');
    check(await inPage("document.querySelectorAll('.subs .sub').length === 3 && !!document.querySelector('.row-card')"), 'three tabs on top, and work shows as one-line rows');
    await inPage("document.querySelector('.views-switch [data-view=\"board\"]').click()");
    check(await untilPage("!!document.querySelector('.board') && document.querySelector('.sub[data-group=\"work\"]').getAttribute('aria-selected') === 'true'"), 'the Board is a view inside Work');
    await inPage("document.querySelector('.views-switch [data-view=\"features\"]').click()");
    await untilPage("!!document.querySelector('.quick input')");
    await inPage("(() => { const i = document.querySelector('.quick input'); i.focus(); i.value = 'Write the e2e runbook #ops !p1 2d'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()");
    check(await until(`shellby.pages.data('sprint').then(d => (d.values.features || []).length === ${before + 1})`), 'Enter in quick add writes one work item to the page data (forms work in the sandbox)');
    const added = ((await data()).features || []).find(f => f.title === 'Write the e2e runbook');
    check(!!added && added.type === 'ops' && added.priority === 'P1' && Number(added.estimate) === 2, 'with the shorthand read: type, priority and estimate');

    // The item editor: N opens it, Save (a submit button in a method="dialog" form) writes and closes it.
    await inPage("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true }))");
    check(await untilPage("document.getElementById('featureDlg').open"), 'N opens the item editor');
    await inPage("(() => { const f = document.getElementById('featureForm'); f.elements.namedItem('title').value = 'Ship the sprint check'; f.querySelector('button[type=\"submit\"]').click(); })()");
    check(await until("shellby.pages.data('sprint').then(d => (d.values.features || []).some(f => f.title === 'Ship the sprint check'))"), 'its Save button writes the item');
    check(await untilPage("!document.getElementById('featureDlg').open"), 'and closes the editor');

    // Shellby's tracker runs about 30 seconds after start; Check now asks for it at once.
    await inPage("[...document.querySelectorAll('.auto-acts .link')].find(b => /Check now/.test(b.textContent))?.click()");
    check(await until("shellby.pages.data('sprint').then(d => !!d.values.autoSeenAt)", 45_000), "Shellby's tracker looks at your branches and says when");
    check(await untilPage("/checked/.test(document.getElementById('autoWhen').textContent)"), 'the auto-tracking dot by the sprint name shows it');
    await savePng(panel.send, path.join(SHOTS, '2-plan.png'));
  } catch (e) {
    console.log(`FAIL  ${e.stack || e.message}`);
    fails++;
  } finally {
    page?.close();
    panel?.close();
    await endApp(app.pid);
  }
  console.log(fails ? `\n${fails} failed. Screenshots: ${SHOTS}` : `\nAll passed. Screenshots: ${SHOTS}`);
  process.exit(fails ? 1 : 0);
})();
