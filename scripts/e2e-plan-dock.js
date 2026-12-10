// ci: the Plan beside the chat: steps live from the to-do list, skip/add/notes reaching Claude once, questions, the written plan
// The Plan (Ctrl+Shift+L), the drawer's third tab, end to end against the fake CLI:
//   1. Ctrl+Shift+L opens it on its own tab, empty until there's a plan; three tabs on the header line
//   2. "todos": the steps arrive from Claude's to-do list, one done, one running, the bar and the now line
//   3. skip a step, add one of your own, write a note: it says Claude hears it with your next message
//   4. the next message carries it to Claude (the fake CLI echoes what it got), once and only once
//   5. "ask": the question waits on you (the tab's badge, Waiting on you), answered it's kept with the answer
//   6. "plan": the written plan shows under Written plan
//   7. at the drawer's narrowest the three tabs still fit beside the close button
//   8. Ctrl+Shift+L closes it
//   9. the Plan button in the header opens it, follows the tab, and closes it
// No account, no network beyond this PC.
//   node scripts/e2e-plan-dock.js [--shots <dir>]
const { spawn, execFileSync } = require('child_process');
const { endApp } = require('./lib/end-app');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { savePng } = require('./lib/shot');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9452;
const HOOK_PORT = Number(process.env.E2E_HOOK_PORT) || 48052;
const wait = ms => new Promise(r => setTimeout(r, ms));
const SHOTS = (() => { const i = process.argv.indexOf('--shots'); return i > 0 ? process.argv[i + 1] : process.env.E2E_SHOTS || null; })();
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-e2e-plan-')));
const repo = path.join(base, 'proj');
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
fs.writeFileSync(path.join(repo, 'src', 'parser.js'), 'module.exports = s => s;\n');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
git('init', '-q', '-b', 'main');
git('config', 'user.email', 't@example.com');
git('config', 'user.name', 'T');
git('add', '-A');
git('commit', '-qm', 'init');
const claudeConfig = path.join(base, 'claude');
fs.mkdirSync(claudeConfig);

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  const app = spawn(require('electron'), [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: { ...process.env, SHELLBY_E2E: '1', SHELLBY_USER_DATA: path.join(base, 'userdata'), CLAUDE_CONFIG_DIR: claudeConfig, SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: HOOK_PORT },
  });
  try {
    let list = [];
    for (let i = 0; i < 60 && !list.some(t => t.url.endsWith('panel.html')); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    const target = list.find(t => t.url.endsWith('panel.html'));
    if (!target) throw new Error(`the panel never came up on port ${PORT}`);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0; const p = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); p.get(m.id)?.(m); p.delete(m.id); };
    const DEADLINE_MS = 20000;
    const send = (method, params) => new Promise((resolve, reject) => {
      const i = ++id;
      const t = setTimeout(() => { p.delete(i); reject(new Error(`${method} got no answer in ${DEADLINE_MS / 1000}s`)); }, DEADLINE_MS);
      p.set(i, m => { clearTimeout(t); resolve(m); });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
    const ev = expr => send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }).then(m => {
      if (m.result?.exceptionDetails) throw new Error(`${m.result.exceptionDetails.exception?.description || m.result.exceptionDetails.text}\n  in: ${expr.slice(0, 160)}`);
      return m.result?.result?.value;
    });
    const until = async (expr, ms = 10000) => { for (let t = 0; t < ms; t += 150) { if (await ev(expr)) return true; await wait(150); } return false; };
    const key = async (k, mods = {}) => {
      const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
      const code = k.length === 1 ? `Key${k.toUpperCase()}` : k;
      const vk = k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0;
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: mods.shift && k.length === 1 ? k.toUpperCase() : k, code, modifiers, windowsVirtualKeyCode: vk });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers, windowsVirtualKeyCode: vk });
    };
    const shot = async (name) => {
      if (!SHOTS) return;
      await ev("document.querySelectorAll('.celebrate .cel-close').forEach(b => b.click())");
      await wait(400);
      await savePng((m, params) => send(m, params).then(r => r.result), path.join(SHOTS, `plan-${name}.png`));
    };
    const dock = '#planDock';
    const text = sel => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
    const sub = name => ev(`document.querySelector('${dock} .pd-sub[data-sub="${name}"]').click()`);
    const stepRow = title => `[...document.querySelectorAll('${dock} .pd-step')].find(li => li.querySelector('.pd-title')?.textContent.endsWith(${JSON.stringify(title)}))`;
    const clickIn = (rowExpr, label) => ev(`[...${rowExpr}.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)}).click()`);
    const lastReply = () => ev("[...document.querySelectorAll('.feed:not([hidden]) .msg.assistant')].pop()?.innerText ?? ''");
    const turn = async (what, ms = 15000) => {
      await ev(`SB.send(${JSON.stringify(what)})`);
      return until('!SB.activeTab().busy', ms);
    };

    check(await until("performance.getEntriesByName('shellby:panel-ready').length > 0 && typeof SB.planTake === 'function'", 30000), 'the panel booted with the Plan in it');
    await ev("shellby.setSettings({ onboarded: true }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await ev(`shellby.setFolder(${JSON.stringify(repo)}).then(SB.folderChanged)`);
    await ev('SB.newTab()');
    check(await until(`SB.activeTab() && SB.activeTab().cwd && SB.activeTab().cwd.toLowerCase() === ${JSON.stringify(repo.toLowerCase())}`), 'a new conversation in the throwaway repository');

    // ---- 1. it opens, empty
    await ev("document.getElementById('input').focus()");
    await key('l', { ctrl: true, shift: true });
    check(await until(`!document.getElementById('trail').hidden && !document.querySelector('${dock}').hidden`), 'Ctrl+Shift+L opens the Plan in the drawer');
    check(await ev("document.getElementById('drawerTabPlan').getAttribute('aria-selected') === 'true' && document.getElementById('filesDock').hidden && document.getElementById('trailPanel').hidden"), 'on its own tab, the other two hidden');
    check(await ev("[...document.querySelectorAll('.trail-head .drawer-tabs [role=tab]')].map(b => b.id).join() === 'drawerTabFiles,drawerTabTrail,drawerTabPlan'"), 'All files, Trail, Plan on the header line');
    check(await ev(`!document.querySelector('${dock} .pd-empty').hidden && document.querySelector('${dock} .pd-head').hidden`), 'with no plan yet it says so');
    await shot('1-empty');

    // ---- 2. Claude's to-do list
    check(await turn('todos'), 'the to-do turn finishes');
    check(await until(`document.querySelectorAll('${dock} .pd-step').length === 3`), 'its three steps show');
    check(await ev(`${stepRow('Read the config')}.classList.contains('done') && ${stepRow('Fix the parser')}.classList.contains('active') && ${stepRow('Run the tests')}.classList.contains('pending')`), 'one done, one running, one to do');
    check((await text(`${dock} .pd-meta`)).includes('1 of 3 done'), `the head counts them (${await text(`${dock} .pd-meta`)})`);
    check((await text(`${dock} .pd-now`)).includes('Fixing the parser'), 'and says what is running now');
    check(await ev(`document.querySelector('${dock} [role=progressbar]').getAttribute('aria-valuenow') === '1'`), 'the bar is at one');
    check(await ev(`document.querySelector('${dock} .pd-sub[data-sub="steps"] .pd-n').textContent === '3'`), 'the Steps tab counts 3');
    await shot('2-steps');

    // ---- 3. your say: skip one, add one, a note
    await ev(`${stepRow('Run the tests')}.querySelector('.pd-row').click()`);
    check(await until(`${stepRow('Run the tests')}.classList.contains('open')`), 'a step opens to its detail');
    await ev(`[...${stepRow('Run the tests')}.querySelectorAll('button')].find(b => b.textContent === 'Skip').focus()`);
    await clickIn(stepRow('Run the tests'), 'Skip');
    check(await until(`${stepRow('Run the tests')}.classList.contains('skipped')`), 'Skip marks it skipped');
    await wait(500); // past the redraw
    check(await ev("(document.activeElement?.dataset.focus || '').startsWith('skip:') && document.activeElement.textContent === \"Don't skip\""), "the keyboard stays on the button, now Don't skip");
    check(await until(`!!document.querySelector('${dock} .pd-pending')`), 'and the head says Claude hears it with your next message');
    await ev(`document.querySelector('${dock} .pd-pending summary').click()`);
    check(await until(`(document.querySelector('${dock} .pd-said')?.textContent || '').includes('Skip the step titled "Run the tests"')`), 'opened, it shows exactly what Claude will hear');
    await ev(`(() => { const f = document.querySelector('${dock} .pd-add'); const i = f.querySelector('input'); i.value = 'Update the changelog'; f.requestSubmit(); })()`);
    check(await until(`!!${stepRow('Update the changelog')} && !!${stepRow('Update the changelog')}.querySelector('.pd-tag.you')`), 'a step of your own is added, marked yours');
    await sub('notes');
    await ev(`(() => { const t = document.querySelector('${dock} .pd-notes'); t.value = 'Keep the public API the same'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const storeKey = "'shellby.plan.' + SB.activeTab().id";
    check(await until(`(localStorage.getItem(${storeKey}) || '').includes('Keep the public API the same')`, 3000), 'the note is kept');
    await sub('steps');
    await shot('3-steered');

    // ---- 4. the next message carries it, once
    check(await turn('hello'), 'the next message goes');
    const said = await lastReply();
    check(said.includes('[From the Plan panel') && said.includes('Skip the step titled "Run the tests"') && said.includes('Add "Update the changelog"') && said.includes('Keep the public API the same'),
      `Claude got the skip, your step and the note with it (${JSON.stringify(said.slice(0, 120))}…)`);
    check(!(await ev("[...document.querySelectorAll('.feed:not([hidden]) .msg.user')].pop()?.innerText ?? ''")).includes('[From the Plan panel'), 'unseen in your own message');
    check(await until(`!document.querySelector('${dock} .pd-pending')`), 'and the head stops saying it is pending');
    check(await turn('hello again'), 'another message goes');
    check(!(await lastReply()).includes('[From the Plan panel'), 'without saying it again');

    // ---- 5. a question
    await ev("SB.send('ask')");
    check(await until("document.getElementById('drawerTabPlan').dataset.waiting === '1'"), 'a question waiting shows on the Plan tab');
    check(await until(`document.querySelector('${dock} .pd-side')?.innerText.includes('Which color do you like?')`), 'and under Waiting on you');
    await shot('5-waiting');
    await ev("[...document.querySelectorAll('.feed:not([hidden]) .qa-opt')].find(b => b.textContent.includes('Blue')).click()");
    check(await until('!SB.activeTab().busy', 15000), 'answered, the turn finishes');
    check(await until("!document.getElementById('drawerTabPlan').dataset.waiting"), 'the badge goes');
    await sub('asks');
    check(await until(`document.querySelector('${dock} [data-sec="asks"]').innerText.includes('Blue')`), 'Asks keeps the question with your answer');

    // ---- 6. a written plan
    await ev("SB.send('plan')");
    check(await until("!!document.querySelector('.feed:not([hidden]) .btn.allow')", 15000), 'a plan to approve arrives');
    await sub('plan');
    check(await until(`document.querySelector('${dock} [data-sec="plan"]').innerText.includes('Add a cache in front of it')`), 'Written plan shows it');
    check((await text(`${dock} .pd-goal p`)) === 'todos', `a plan headed only "Plan" leaves the goal as it was (${await text(`${dock} .pd-goal p`)})`);
    await shot('6-written');
    await ev("[...document.querySelectorAll('.feed:not([hidden]) .btn.allow')].pop().click()");
    check(await until('!SB.activeTab().busy', 15000), 'approved, the turn finishes');
    await sub('steps');

    // ---- 7. at its narrowest the tabs fit
    await ev("document.getElementById('trailGrip').focus()");
    await key('Home');
    await wait(300);
    const fit = await ev(`(() => {
      const h = document.querySelector('.trail-head'), r = h.getBoundingClientRect();
      const tabs = [...h.querySelectorAll('.drawer-tabs [role=tab]')].map(b => b.getBoundingClientRect());
      const close = document.getElementById('trailClose').getBoundingClientRect();
      return { w: Math.round(r.width), over: h.scrollWidth - h.clientWidth, lastTab: Math.round(tabs[tabs.length - 1].right), close: Math.round(close.left), inside: tabs.every(t => t.left >= r.left - 0.5 && t.right <= r.right + 0.5) };
    })()`);
    check(fit.over <= 0 && fit.inside && fit.lastTab <= fit.close, `at its narrowest the three tabs fit before × (${JSON.stringify(fit)})`);
    await shot('7-narrow');
    await key('End');

    // ---- 8. closes
    await ev("document.getElementById('input').focus()");
    await key('l', { ctrl: true, shift: true });
    check(await until("document.getElementById('trail').hidden"), 'Ctrl+Shift+L closes it');
    check(await ev("document.getElementById('planBtn').getAttribute('aria-pressed') === 'false'"), 'the Plan button in the header shows it closed');

    // ---- 9. the header's Plan button, for anyone who doesn't know the shortcut
    await ev("document.getElementById('planBtn').click()");
    check(await until(`!document.getElementById('trail').hidden && !document.querySelector('${dock}').hidden && document.getElementById('planBtn').getAttribute('aria-pressed') === 'true'`), 'the Plan button opens it on the Plan');
    await ev("document.getElementById('drawerTabFiles').click()");
    check(await until("document.getElementById('planBtn').getAttribute('aria-pressed') === 'false'"), 'on another tab, the Plan button lets go');
    await ev("document.getElementById('planBtn').click()");
    check(await until(`!document.querySelector('${dock}').hidden && document.getElementById('planBtn').getAttribute('aria-pressed') === 'true'`), 'and pressed again, it goes back to the Plan');
    await ev("document.getElementById('planBtn').click()");
    check(await until("document.getElementById('trail').hidden"), 'once more closes the drawer');
  } catch (e) {
    console.log(`FAIL  ${e.message}`);
    fails++;
  } finally {
    try { process.kill(app.pid); } catch { /* gone */ }
    endApp(app.pid);
    await wait(800);
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* the OS still holds a file; temp gets it */ }
    console.log(fails ? `\n${fails} check(s) failed` : '\nall plan checks passed');
    process.exit(fails ? 1 : 0);
  }
})();
