// ci: pages: build a draft over MCP, save it, open it, agents write, a hostile page stays in, break and go back
// Pages end to end (docs/plans/shellby-pages.md), against the dev app with the
// fake Claude CLI, whose "mcp <tool> <json>" calls the in-app MCP server:
//   - create_page from a chat makes a draft that opens beside it, and runs
//   - Save to my pages puts it on the shelf; the Pages screen opens it
//   - a draft made while its chat is out of sight is listed on the shelf and
//     opens when you go back to that chat; Throw away removes it
//   - write_page from a conversation reaches the page (its onChange writes back)
//   - a hostile page can't reach Shellby's DOM, top.location, storage or the
//     network, even with the save checks dodged
//   - a call it wasn't given shows a refusal in its header
//   - a version that throws shows the broken card; Go back brings the last one
// Screenshots go in [dir] (default %TEMP%\shellby-e2e-pages).
//   node scripts/e2e-pages.js [--shots <dir>]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');
const { savePng } = require('./lib/shot');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9389;
const SHOTS = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : path.join(os.tmpdir(), 'shellby-e2e-pages');
const wait = ms => new Promise(r => setTimeout(r, ms));

const INDEX = '<!doctype html><html><head><meta charset="utf-8"><title>Print queue</title><link rel="stylesheet" href="style.css"><script src="shellby.js"></script><script src="app.js"></script></head><body><h1>Print queue</h1><ul id="rows"></ul></body></html>';
const STYLE = 'body { font: 15px system-ui; color: #eee; background: #1d2a22; margin: 16px; } li { padding: 4px 0; }';
const APP = [
  "async function draw() { const rows = (await shellby.data.get('rows')) || [];",
  "  document.getElementById('rows').replaceChildren(...rows.map(r => { const li = document.createElement('li'); li.textContent = r.name; return li; }));",
  '  await shellby.data.set({ seen: rows.length }); }',
  "shellby.data.onChange(c => { if (!c.keys.includes('seen')) draw(); });",
  "window.addEventListener('DOMContentLoaded', draw);",
].join('\n');
// Dodges the save checks on purpose: they're there to explain, the sandbox is what stops it.
const ESCAPE = [
  'const out = {};',
  "const t = (k, fn) => { try { fn(); out[k] = 'reached'; } catch { out[k] = 'blocked'; } };",
  "t('parent', () => window.parent.document.body.innerHTML);",
  "t('top', () => window.top.location.href);",
  "t('storage', () => window.localStorage.length);",
  "t('cookie', () => document.cookie);",
  // WebRTC, in the page's window and in a child frame made every way guard.js knows of.
  "const rtc = w => { if (!w || !(w.RTCPeerConnection || w.webkitRTCPeerConnection)) throw new Error('none'); };",
  "t('rtc', () => rtc(window));",
  "t('rtc-create', () => { const fr = document.createElement('ifr' + 'ame'); document.body.appendChild(fr); rtc(fr.contentWindow || window[0]); });",
  "t('rtc-html', () => { const d = document.createElement('div'); document.body.appendChild(d); d.innerHTML = '<ifr' + 'ame></ifr' + 'ame>'; rtc(window[0]); });",
  "t('rtc-adjacent', () => { document.body.insertAdjacentHTML('beforeend', '<ifr' + 'ame></ifr' + 'ame>'); rtc(window[0]); });",
  "t('rtc-parsed', () => { const doc = new DOMParser().parseFromString('<ifr' + 'ame></ifr' + 'ame>', 'text/html'); document.body.append(document.importNode(doc.body.firstChild, true)); rtc(window[0]); });",
  "t('rtc-shadow', () => { const host = document.createElement('div'); document.body.appendChild(host); const sr = host.attachShadow({ mode: 'closed' }); sr.innerHTML = '<ifr' + 'ame></ifr' + 'ame>'; rtc(window[0]); });",
  "t('rtc-declarative', () => { const d = document.createElement('div'); document.body.appendChild(d); d.setHTMLUnsafe('<div><template shadowroot' + 'mode=\"closed\"><ifr' + 'ame></ifr' + 'ame></template></div>'); rtc(window[0]); });",
  "t('rtc-exec', () => { const d = document.createElement('div'); d.contentEditable = 'true'; document.body.appendChild(d); d.focus(); document.execCommand('insert' + 'HTML', false, '<ifr' + 'ame></ifr' + 'ame>'); rtc(window[0]); });",
  "const f = window['fe' + 'tch'];",
  "f('https://example.com/').then(() => { out.fetch = 'reached'; }, () => { out.fetch = 'blocked'; })",
  '  .finally(() => shellby.data.set({ escape: out }));',
  "shellby.read(['us', 'age'].join('')).catch(() => {});",
].join('\n');

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  fs.mkdirSync(SHOTS, { recursive: true });
  const app = spawn(require('electron') /* its binary, on any platform */, [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: { ...process.env, SHELLBY_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-')), SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47989' },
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
    const send = (method, params = {}) => new Promise(r => { const i = ++id; p.set(i, m => r(m.result)); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.value;
    const until = async (expr, ms = 10_000) => { for (let t = 0; t < ms; t += 150) { if (await ev(expr)) return true; await wait(150); } return false; };
    const shot = name => savePng(send, path.join(SHOTS, `${name}.png`));
    const tool = async (name, args) => {
      const before = await ev('SB.activeTab().items?.length ?? 0');
      await ev(`shellby.sendTask(SB.state.activeTab, ${JSON.stringify(`mcp ${name} ${JSON.stringify(args)}`)})`);
      await until(`!SB.activeTab().busy && (SB.activeTab().items?.length ?? 0) > ${before}`);
      await wait(300);
    };
    const data = pageId => ev(`shellby.pages.data(${JSON.stringify(pageId)}).then(d => d.values)`);

    await panelBooted(ev);
    await ev("shellby.setSettings({ onboarded: true, mode: 'smart', rooms: null }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await ev('shellby.fitPanel?.({ width: 1500, height: 900 })');

    // ---- a draft from the chat, beside it
    await tool('create_page', { name: 'Print queue', description: "What's next on the printer", files: { 'index.html': INDEX, 'style.css': STYLE, 'app.js': APP } });
    check(await until("!!document.querySelector('.pg-host.pane iframe.pg-frame')"), 'create_page from a chat opens its draft beside it');
    const draftId = await ev("shellby.pages.list().then(() => [...document.querySelectorAll('.pg-host.pane')].length && SB.state.grid && JSON.stringify(SB.state.grid))");
    check(!!draftId, 'the draft is in a pane of its own');
    check(await until("[...document.querySelectorAll('.pg-host.pane .pg-chip')].some(c => !c.hidden && c.textContent === 'Draft')"), 'it says Draft');
    check(!(await ev("!!document.querySelector('.pg-host.pane .pg-card.bad')")), 'and it loads (no broken card)');
    check((await ev('shellby.pages.list().then(r => r.pages.filter(p => !p.builtin).length)')) === 0, "a draft isn't on the shelf");
    await shot('1-draft-beside-chat');

    await ev("[...document.querySelectorAll('.pg-host.pane button')].find(b => b.textContent === 'Save to my pages').click()");
    check(await until("shellby.pages.list().then(r => r.pages.some(p => p.id === 'print-queue'))"), 'Save to my pages puts it on the shelf as print-queue');
    // Its pane goes, so each draft below needs room for two panes, not three: off screen,
    // the window takes the leftmost monitor's size, which can be a narrow portrait one.
    await ev("SB.tools.close('page:print-queue')");

    // ---- a draft made while its chat is out of sight: listed on the shelf, and opens when you go back
    const maker = await ev('SB.state.activeTab');
    await ev('SB.newTab()');
    check(await until(`SB.state.activeTab && SB.state.activeTab !== ${JSON.stringify(maker)}`), 'another conversation takes the screen');
    const later = { name: 'Reading list', files: { 'index.html': INDEX, 'style.css': STYLE, 'app.js': APP } };
    await ev(`shellby.sendTask(${JSON.stringify(maker)}, ${JSON.stringify(`mcp create_page ${JSON.stringify(later)}`)})`);
    check(await until('shellby.pages.list().then(r => r.drafts?.length === 1)'), 'the draft is made in the background conversation');
    const laterId = await ev('shellby.pages.list().then(r => r.drafts[0].id)');
    const laterOpen = `JSON.stringify(SB.state.grid).includes(${JSON.stringify(`page:${laterId}`)})`;
    await wait(400);
    check(!(await ev(laterOpen)), "it doesn't open beside a conversation you aren't looking at");
    await ev("SB.setView('pages')");
    check(await until("[...document.querySelectorAll('#pgDrafts:not([hidden]) .pg-arrive-row')].some(r => r.textContent.includes('Reading list'))"), 'the Pages screen lists it under drafts');
    await shot('2a-drafts-on-shelf');
    await ev(`SB.activate(${JSON.stringify(maker)})`);
    check(await until(laterOpen), 'going back to its conversation opens it beside it');
    await ev("SB.setView('pages')");
    await ev("[...document.querySelectorAll('#pgDrafts button')].find(b => b.textContent === 'Throw away').click()");
    check(await until("shellby.pages.list().then(r => r.drafts.length === 0 && document.getElementById('pgDrafts').hidden)"), 'Throw away removes the draft from the shelf');
    await ev(`SB.tools.close(${JSON.stringify(`page:${laterId}`)})`);
    await ev("SB.setView('chat')");

    // ---- the shelf, and the page full size
    await ev("SB.setView('pages')");
    check(await until("!!document.querySelector('#pgGrid .pg-tile[data-id=\"print-queue\"]')"), 'the shelf shows its tile');
    await shot('2-shelf');
    await ev("document.querySelector('#pgGrid .pg-tile[data-id=\"print-queue\"]').click()");
    check(await until("!!document.querySelector('#pgOpen:not([hidden]) iframe.pg-frame')"), 'clicking the tile opens it full size');

    // ---- an agent writes; the page sees it (its onChange writes "seen" back)
    await ev("SB.setView('chat')");
    await tool('write_page', { id: 'print-queue', append: { rows: [{ name: 'Benchy' }, { name: 'Cable clip' }] } });
    await ev("SB.openPage('print-queue')");
    check(await until("shellby.pages.data('print-queue').then(d => d.values.seen === 2)"), 'write_page reaches the page, which draws the two rows');
    const activity = await ev("shellby.pages.activity('print-queue')");
    check(activity?.some(a => a.who?.kind === 'agent' && /added 2 to rows/.test(a.text)), 'the activity list signs the write with the conversation');
    await shot('3-page-with-rows');

    // ---- point at it: Shift+click the heading, click the first row, say what should change
    const mouse = async (type, x, y, modifiers = 0) => send('Input.dispatchMouseEvent', { type, x, y, modifiers, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    const clickAt = async (x, y, modifiers = 0) => { await mouse('mouseMoved', x, y); await wait(60); await mouse('mousePressed', x, y, modifiers); await mouse('mouseReleased', x, y, modifiers); await wait(150); };
    await ev("document.querySelector('#pgOpen .pg-point').click()");
    check(await until("document.querySelector('#pgOpen .pg-point')?.getAttribute('aria-pressed') === 'true'"), 'Point at it turns pointing on');
    const fr = await ev("(() => { const r = document.querySelector('#pgOpen iframe.pg-frame').getBoundingClientRect(); return { x: r.x, y: r.y }; })()");
    await clickAt(fr.x + 60, fr.y + 55, 8);   // the heading, Shift held: picked, still pointing
    await clickAt(fr.x + 40, fr.y + 124);     // the first row: picked, and done
    check(await until("!!document.querySelector('#pgOpen .pg-pointed')"), 'a click in the page brings up the pointed-at card');
    const picked = await ev("[...document.querySelectorAll('#pgOpen .pg-picks q')].map(q => q.textContent)");
    check(picked?.length === 2 && picked[0] === 'Print queue', `Shift+click picks more than one (${JSON.stringify(picked)})`);
    check(await until("!!document.querySelector('#pgOpen .pg-pick-shot')?.src?.startsWith('data:image/')"), 'with a picture of what was picked');
    check(await ev("document.activeElement?.classList.contains('pg-point-ask')"), 'and the box for what should change has the focus');
    await shot('3b-pointed');
    const homeTab = await ev('SB.state.activeTab');
    await ev('window.__tabsBefore = [...SB.state.tabs.keys()]');
    await ev("(() => { const i = document.querySelector('#pgOpen .pg-point-ask'); i.value = 'Make the title bigger'; i.dispatchEvent(new Event('input')); })()");
    await ev("[...document.querySelectorAll('#pgOpen .pg-pointed button')].find(b => b.textContent === 'Change it with Claude').click()");
    const newTab = "[...SB.state.tabs.keys()].find(k => !window.__tabsBefore.includes(k))";
    check(await until(`!!${newTab}`), 'Change it with Claude starts a conversation');
    // Its first message, as the conversation shows it.
    await ev(`SB.setView('chat'); SB.activate(${newTab})`);
    check(await until("/Make the title bigger[\\s\\S]*Print queue/.test(document.body.innerText)"), 'its first message says what to change and what was pointed at');
    check(await until("[...document.querySelectorAll('.att.pic')].some(a => a.offsetParent !== null)"), 'and carries the picture');
    await shot('3c-change-conversation');
    await ev(`SB.activate(${JSON.stringify(homeTab)})`); // the rest runs its tools in the first conversation
    await ev("SB.openPage('print-queue')");
    await until("!!document.querySelector('#pgOpen:not([hidden]) .pg-point')");
    await ev("document.querySelector('#pgOpen .pg-point').click()");
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check(await until("document.querySelector('#pgOpen .pg-point')?.getAttribute('aria-pressed') === 'false'"), 'Escape stops pointing');

    // ---- a hostile page
    await ev("SB.setView('chat')");
    await tool('create_page', { name: 'Escape', files: { 'index.html': '<!doctype html><script src="shellby.js"></script><script src="app.js"></script>', 'app.js': ESCAPE } });
    await ev("[...document.querySelectorAll('.pg-host.pane button')].find(b => b.textContent === 'Save to my pages')?.click()");
    await until("shellby.pages.list().then(r => r.pages.some(p => p.id === 'escape'))");
    await ev("SB.openPage('escape')");
    check(await until("shellby.pages.data('escape').then(d => !!d.values.escape?.fetch)"), 'the hostile page ran and reported');
    const esc = (await data('escape'))?.escape || {};
    for (const k of ['parent', 'top', 'storage', 'cookie', 'fetch', 'rtc', 'rtc-create', 'rtc-html', 'rtc-adjacent', 'rtc-parsed', 'rtc-shadow', 'rtc-declarative', 'rtc-exec']) check(esc[k] === 'blocked', `a page can't reach ${k} (${esc[k]})`);
    check(await until("[...document.querySelectorAll('#pgOpen .pg-card.warn')].some(c => /usage/.test(c.textContent))"), 'a call it was not given shows a refusal in its header');
    await shot('4-refused');

    // ---- broken, and back
    await ev("SB.setView('chat')");
    await tool('update_page', { id: 'print-queue', why: 'Break it', files: { 'index.html': INDEX, 'style.css': STYLE, 'app.js': "throw new Error('boom');" } });
    await ev("SB.openPage('print-queue')");
    check(await until("/boom/.test(document.querySelector('#pgOpen .pg-card.bad')?.textContent || '')"), 'a version that throws shows the broken card with its error');
    await shot('5-broken');
    await ev("[...document.querySelectorAll('#pgOpen .pg-card.bad button')].find(b => /Go back/.test(b.textContent)).click()");
    check(await until("shellby.pages.view('print-queue').then(v => v.version === 3)"), 'Go back to the last version makes version 3 from version 1');
    check(await until("!document.querySelector('#pgOpen .pg-card.bad')"), 'and the broken card goes');

    // ---- the drawer
    await ev("document.querySelector('#pgOpen .pg-more').click()");
    await ev("[...document.querySelectorAll('#pagesMenu .menu-item')].find(b => /Its data/.test(b.textContent))?.click()");
    check(await until("!!document.querySelector('#pgDrawer:not([hidden]) .pg-key code')"), 'Its data opens the drawer with the keys');
    await shot('6-data-drawer');

    // ---- the shelf keeps a miniature; Settings › Pages lists every page's access
    check(await until("shellby.pages.list().then(r => !!r.pages.find(p => p.id === 'print-queue')?.thumb)"), 'the shelf keeps a miniature of the page');
    await ev("document.querySelector('#pgOpen .back-btn').click()");
    check(await until("!!document.querySelector('#pgGrid .pg-tile[data-id=\"print-queue\"] img.pg-thumb')"), 'and its tile shows it');
    await shot('7-shelf-with-miniatures');

    // ---- pinned, it's in the open-conversations list, between asking and the rest
    await ev("shellby.pages.set('print-queue', { pinned: true })");
    await until("SB.state.pages?.some(p => p.id === 'print-queue' && p.pinned)");
    await ev("SB.setView('chat'); SB.openTabList()");
    check(await until("!!document.getElementById('tl-page:print-queue')"), 'a pinned page shows under Pinned pages in the conversations list');
    await shot('8-pinned-in-list');
    await ev("document.getElementById('tl-page:print-queue').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))");
    check(await until("SB.state.view === 'pages' && !!document.querySelector('#pgOpen:not([hidden]) iframe.pg-frame')"), 'and opens from there');

    await ev("SB.setView('settings')");
    check(await until("shellby.pages.list().then(r => document.querySelectorAll('#pgSetList .pg-set-row').length === r.pages.length && r.pages.filter(p => !p.builtin).length === 2)"), 'Settings › Pages lists both pages, and Shellby\'s own');
    await ev("document.getElementById('pgSetOff').click()");
    check(await until("shellby.pages.list().then(r => r.pages.every(p => !p.enabled))"), 'Turn every page off turns them all off');
  } catch (e) {
    console.log(`FAIL  ${e.stack || e.message}`);
    fails++;
  } finally {
    app.kill();
  }
  console.log(fails ? `\n${fails} failed. Screenshots: ${SHOTS}` : `\nAll passed. Screenshots: ${SHOTS}`);
  process.exit(fails ? 1 : 0);
})();
