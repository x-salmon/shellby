// ci: pages kit: Shellby's filled pages on the shelf, a kit page made with no building, kit UI writes, agent writes show as new, Keep as a page
// The page kit (src/main/pages/kit.js, page-side/kit.js) against the dev app with
// the fake Claude CLI:
//   - the shelf shows Shellby's filled pages (builtin.js FILLED) and, with none of
//     your own, the first card with a button for every kit (KINDS)
//   - the Checklist button makes a page and opens it with no building, and it loads
//   - adding an item through the kit's own UI writes the page data
//   - an agent's write_page shows in the open page, and once you've left it the tile
//     says "1 new", which clears when you open it again
//   - a reply with a table kept as a page becomes a table page
// Screenshots go in [dir] (default %TEMP%\shellby-e2e-pages-kit).
//   node scripts/e2e-pages-kit.js [--shots <dir>]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');
const { savePng } = require('./lib/shot');
const { endApp } = require('./lib/end-app');
const { KINDS } = require('../src/main/pages/kit');
const { FILLED } = require('../src/main/pages/builtin');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9541;
const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(os.tmpdir(), 'shellby-e2e-pages-kit');
const wait = ms => new Promise(r => setTimeout(r, ms));
const TABLE_REPLY = [
  '# Ports in use',
  '',
  'Here is what the e2e checks listen on, so two runs never collide on a port:',
  '',
  '| Check | CDP port | Hook port |',
  '| --- | --- | --- |',
  '| pages | 9389 | 47989 |',
  '| sprint | 9395 | 47995 |',
  '| pages kit | 9541 | 47941 |',
  '',
  'Each run also takes its own user-data folder, so nothing on disk is shared between them.',
].join('\n');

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
      SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47941',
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
    const tool = (name, args) => ev(`shellby.sendTask(SB.state.activeTab, ${JSON.stringify(`mcp ${name} ${JSON.stringify(args)}`)})`);

    await panelBooted(ev);
    await ev("shellby.setSettings({ onboarded: true, mode: 'smart', rooms: null }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await ev('shellby.fitPanel?.({ width: 1400, height: 900 })');
    await ev("SB.setView('pages')");

    // ---- the shelf: Shellby's own pages, and a way to make one now
    const filled = Object.keys(FILLED);
    check(await until(`${JSON.stringify(filled)}.every(id => !!document.querySelector('#pgGrid .pg-tile[data-id="' + id + '"]'))`), `the shelf shows Shellby's ${filled.length} filled pages`);
    check(await ev(`document.querySelectorAll('#pgGrid .pg-tile .chip.quiet').length === ${filled.length}`), "each marked Shellby's");
    check(await until(`!document.getElementById('pgEmpty').hidden && document.querySelectorAll('#pgEmpty .pg-kit').length === ${Object.keys(KINDS).length}`), 'with none of your own, the first card has a button for every kit');
    await savePng(panel.send, path.join(SHOTS, '1-shelf.png'));

    // ---- Checklist: made and opened with no building
    await ev("document.querySelector('#pgEmpty .pg-kit[data-kit=\"checklist\"]').click()");
    check(await until("shellby.pages.list().then(r => r.pages.some(p => !p.builtin && p.name === 'Checklist'))"), 'the Checklist button makes a page');
    const id = await ev("shellby.pages.list().then(r => r.pages.find(p => !p.builtin && p.name === 'Checklist').id)");
    check(await until("!document.getElementById('pgOpen').hidden && !!document.querySelector('#pgOpen iframe.pg-frame')"), 'and opens it');

    let ctx = 0;
    const re = new RegExp(`^shellby-page://${id}/`, 'i');
    for (let i = 0; i < 40 && !page && !ctx; i++) {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json().catch(() => []);
      const t = targets.find(x => re.test(x.url));
      if (t?.webSocketDebuggerUrl) { page = await connect(t.webSocketDebuggerUrl); break; }
      const tree = await panel.send('Page.getFrameTree');
      const walk = n => (re.test(n.frame.url) ? n.frame.id : (n.childFrames || []).map(walk).find(Boolean));
      const fid = tree && walk(tree.frameTree);
      if (fid) ctx = (await panel.send('Page.createIsolatedWorld', { frameId: fid, worldName: 'e2e', grantUniveralAccess: true }))?.executionContextId || 0;
      if (!page && !ctx) await wait(250);
    }
    const inPage = expr => (page ? page.ev(expr) : ev(expr, ctx));
    const untilPage = async (expr, ms = 15_000) => { for (let t = 0; t < ms; t += 150) { if (await inPage(expr)) return true; await wait(150); } return false; };
    check(!!(page || ctx), 'reached the page frame');
    check(await untilPage("!!document.querySelector('.k-root.k-view-checklist .k-adder .k-input')"), 'the kit draws the checklist');
    check(!(await ev("!!document.querySelector('#pgOpen .pg-card.bad')")), 'the page loads (no broken card)');

    // ---- the kit's own UI writes the data
    await inPage("(() => { const i = document.querySelector('.k-adder .k-input'); i.value = 'Water the plants'; document.querySelector('.k-adder .k-btn').click(); })()");
    check(await until(`shellby.pages.data(${JSON.stringify(id)}).then(d => (d.values.items || []).some(x => x.text === 'Water the plants'))`), 'Add writes an item to the page data');
    check(await untilPage("[...document.querySelectorAll('.k-check-text')].some(s => s.textContent === 'Water the plants')"), 'and the list shows it');
    await inPage("[...document.querySelectorAll('.k-check li')].find(li => /Water the plants/.test(li.textContent)).querySelector('input[type=checkbox]').click()");
    check(await until(`shellby.pages.data(${JSON.stringify(id)}).then(d => (d.values.items || []).find(x => x.text === 'Water the plants')?.done === true)`), 'ticking it saves done');

    // ---- an agent's write shows in the open page
    await tool('write_page', { id, append: { items: [{ text: 'Book the dentist' }] } });
    check(await untilPage("[...document.querySelectorAll('.k-check-text')].some(s => s.textContent === 'Book the dentist')"), "an agent's write shows in the open page by itself");
    await savePng(panel.send, path.join(SHOTS, '2-checklist.png'));

    // ---- once you've left it, the next agent write is new on the tile, until you look
    await ev("document.querySelector('#pgOpen .back-btn').click()");
    check(await until('document.getElementById(\'pgOpen\').hidden'), 'back to the shelf');
    page?.close();
    page = null;
    await tool('write_page', { id, append: { items: [{ text: 'Renew the passport' }] } });
    const tile = `#pgGrid .pg-tile[data-id=${JSON.stringify(id)}]`;
    check(await until(`document.querySelector(${JSON.stringify(tile)})?.querySelector('.pg-fresh')?.textContent === '1 new'`), 'the tile says 1 new after an agent writes');
    check(await ev(`document.querySelector('#pgGrid .pg-tile').dataset.id === ${JSON.stringify(id)}`), "and it moves to the front: what's new first");
    await savePng(panel.send, path.join(SHOTS, '3-new.png'));
    await ev(`document.querySelector(${JSON.stringify(tile)}).click()`);
    check(await until("!document.getElementById('pgOpen').hidden"), 'opening it');
    await ev("document.querySelector('#pgOpen .back-btn').click()");
    check(await until(`!!document.querySelector(${JSON.stringify(tile)}) && !document.querySelector(${JSON.stringify(tile)} + ' .pg-fresh')`), 'clears the badge');
    check(await ev(`shellby.pages.list().then(r => r.pages.find(p => p.id === ${JSON.stringify(id)}).unread?.count === 0)`), 'and the count');

    // ---- Keep as a page: a reply with a table becomes a table page
    check(await ev(`window.ShellbyKeepReply.keepable(${JSON.stringify(TABLE_REPLY)})`), 'a reply with a table can be kept');
    const kept = await ev(`shellby.pages.keep(${JSON.stringify(TABLE_REPLY)}, SB.state.activeTab)`);
    check(kept?.ok === true, 'keeping it makes a page');
    check(await until(`shellby.pages.data(${JSON.stringify(kept?.id || '')}).then(d => (d.values.rows || []).length === 3)`), 'with the table as its rows');
    check(await until(`[...document.querySelectorAll('#pgGrid .pg-tile-name b')].some(b => b.textContent === 'Ports in use')`), 'named from the heading, on the shelf');
    check(await until("document.getElementById('pgEmpty').hidden"), 'the first card is gone once you have pages of your own');
    await savePng(panel.send, path.join(SHOTS, '4-kept.png'));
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
