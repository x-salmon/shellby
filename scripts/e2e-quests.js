// ci: quests: the card after his first task, a real review finishing one, the line complete, hide and bring back
// End-to-end check of quests (main/quests.js, panel/quests.js) against the dev app
// over CDP, driven by the fake Claude CLI (test/fixtures/fake-claude.js):
//   1. Someone brand new: no quest card until his first task is done
//   2. Then a fresh conversation shows the first quest, and the trail is in Trophies
//   3. A real review with line comments finishes it, with a card for the next
//   4. The rest finish the line, saved, with its own card
//   5. × hides the card from the chat (Undo-able); Trophies can bring it back
//   node scripts/e2e-quests.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9393;
// A day outside every tide event: during one, Tides and Friends opens for
// anyone (quests/chapters.js unlock.event), so finishing Chapter 1 isn't the
// whole line and "all found" never shows.
const DAY = '2026-06-03';
const wait = ms => new Promise(r => setTimeout(r, ms));

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const p = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); p.get(m.id)?.(m); };
  const ev = expr => new Promise(r => { const i = ++id; p.set(i, m => r(m.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })); });
  return new Promise(r => { ws.onopen = () => r({ ev }); });
}

async function run(settings, body) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ sounds: false, wander: false, ...settings }));
  const app = spawn(require('electron') /* its binary, on any platform */, [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: { ...process.env, SHELLBY_USER_DATA: data, SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47998', SHELLBY_MOTION_TEST: '1', SHELLBY_FAKE_HEALTH: 'calm', SHELLBY_TODAY: DAY },
  });
  try {
    let list = [];
    for (let i = 0; i < 40 && !list.some(t => t.url.endsWith('panel.html')); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    const { ev } = await connect(list.find(t => t.url.endsWith('panel.html')).webSocketDebuggerUrl);
    const until = async (expr, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(expr)) return true; await wait(150); } return false; };
    await until("!!window.SB && document.body.classList.contains('rooms-ready') && !!SB.activeTab()"); // rooms come apart from the tabs
    await body({ ev, until, data });
  } finally {
    app.kill();
    await wait(1500);
  }
}

const CARD = "(() => { const c = [...document.querySelectorAll('.empty .quest-card')].find(e => e.offsetParent); return c && !c.hidden ? c.textContent : ''; })()";
const saved = data => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')).quests;

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  try {
    await run({ onboarded: true, rooms: { tasks: 0, open: [], all: false } }, async ({ ev, until, data }) => {
      await ev("SB.setView('chat')");
      // 1. Brand new: the crab and the box first.
      check(await ev(CARD) === '', 'no quest card before his first task');

      // 2. A finished task, then a fresh conversation.
      await ev("(i => { i.value = 'hello'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })(SB.$('input'))");
      await until("!SB.isRoomLocked('history')", 15000);
      const firstTab = await ev('SB.activeTab().id');
      await ev('SB.newTab()');
      check(await until(`/Quest 1 of 4/.test(${CARD}) && /Comment on a diff line/.test(${CARD})`), 'a new conversation shows the first quest');
      await ev("SB.setView('trophies')");
      check(await until("!SB.$('xpQuests').hidden && SB.$('xpQuestList').children.length === 4"), 'Trophies shows the whole trail');
      check(await ev("SB.$('xpQuestList').children[0].getAttribute('aria-current') === 'step'"), 'the first stop is marked as next up');

      // 3. A review with a line comment goes: the quest is done.
      await ev("SB.clearCelebrations?.()");
      await ev(`SB.api.noteReviewComments(${JSON.stringify(firstTab)}, [{ file: 'a.js', body: 'Call this parseRow' }], 'e2e-batch')`);
      check(await until("/Quest complete/.test(document.querySelector('.celebrate')?.textContent || '') && /Try it another way/.test(document.querySelector('.celebrate')?.textContent || '')", 15000), 'a "Quest complete" card points at the next one');
      check(await until("SB.$('xpQuestList').children[0].classList.contains('done')"), 'the trail ticks it off');
      check(!!saved(data)?.done?.comment, 'and it is saved');

      // 4. The rest of the line.
      for (const id of ['branch', 'home']) await ev(`SB.api.dev.quest('${id}')`);
      await ev("SB.setView('trophies')");
      check(await until("[...SB.$('xpQuestList').querySelectorAll('.quest-go')].some(b => b.textContent === 'Open the reset queue')"), 'the reset quest offers to open the queue');
      await ev("[...SB.$('xpQuestList').querySelectorAll('.quest-go')].find(b => b.textContent === 'Open the reset queue').click()");
      check(await until("SB.state.view === 'routines' && document.activeElement?.id === 'resetQueueText'"), 'which lands in the reset queue box');
      await ev("SB.api.dev.quest('reset')");
      check(await until("/Chapter 1 complete/.test(document.querySelector('.celebrate-host')?.textContent || '') || /Chapter 1 complete/.test(document.body.textContent)", 40000), 'finishing all four gets its own card');
      check(Object.keys(saved(data)?.done || {}).length === 4, 'all four are saved');
      check(await ev("/all found/.test(SB.$('xpQuestCount').textContent)"), 'Trophies says they are all found');
      await ev("SB.setView('chat')");
      check(await ev(CARD) === '', 'the chat card goes once the line is done');
    });

    // A task queued from the phone with a picture, reworded at the desk: the picture stays with it.
    const at = Date.now() + 3 * 60 * 60 * 1000;
    const phoneTask = { id: 'held-pic', kind: 'task', prompt: 'match this', name: 'match this', cwd: null, mode: 'ask', fromPhone: true, at, createdAt: Date.now(), attachments: [path.join(os.tmpdir(), 'screenshot-held.png')] };
    await run({ onboarded: true, rooms: { tasks: 0, open: [], all: true }, held: [phoneTask] }, async ({ ev, until }) => {
      await ev("SB.setView('routines')");
      check(await until("/1 picture/.test(document.querySelector('#resetQueueList .rq-meta')?.textContent || '')"), 'a queued task says it has a picture');
      await ev("document.querySelector('#resetQueueList button.rq-title').click()");
      check(await until("SB.$('resetQueueText').value === 'match this' && !document.querySelector('#resetQueueList li')"), 'editing it takes it out of the queue, into the box');
      await ev("SB.$('resetQueueText').value = 'match this, in blue'; SB.$('resetQueueStart').value = 'tonight'; SB.$('resetQueueForm').requestSubmit()");
      check(await until("/match this, in blue/.test(SB.$('resetQueueList').textContent) && /1 picture/.test(SB.$('resetQueueList').textContent)"), 'queued again, it still has its picture');
    });

    // 5. Hiding the card.
    await run({ onboarded: true, rooms: { tasks: 0, open: [], all: true } }, async ({ ev, until, data }) => {
      await ev("SB.setView('chat')");
      check(await until(`/Quest 1 of 4/.test(${CARD})`), 'an existing user sees the first quest straight away');
      await ev("[...document.querySelectorAll('.empty .quest-x')].find(e => e.offsetParent).click()");
      check(await until(`(${CARD}) === ''`), '× hides it from the chat');
      await wait(500);
      check(saved(data)?.hidden === true, 'and that is saved');
      await ev("SB.setView('trophies')");
      check(await until("!SB.$('xpQuestShow').hidden"), 'Trophies offers to show it again');
      await ev("SB.$('xpQuestShow').click()");
      await ev("SB.setView('chat'); SB.newTab()");
      check(await until(`/Quest 1 of 4/.test(${CARD})`), 'and it comes back');
    });
  } catch (e) {
    check(false, e.message);
  }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
