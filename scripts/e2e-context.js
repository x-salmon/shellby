// ci: the context meter per tab, what each turn cost, the filling-up and crowded offer, Compact, Start fresh and /clear
// End-to-end check of the context meter against the dev app over CDP, driven by
// the fake Claude CLI (test/fixtures/fake-claude.js): no account, no usage.
//   1. A reply's token counts fill the hairline under its tab and the chip,
//      and the turn ends with what it cost
//   2. Filling fast: a quieter "filling up" offer before it's crowded; and a
//      new topic sent into it draws a dashed line in the feed where the topic
//      turned, offering a fresh tab with a summary Shellby writes himself (the
//      message waits under the line; Stay sends it here and leaves the line;
//      Start takes the summary as edited and the message to a new tab), once
//      per conversation, the chip's menu bringing it back, the old one left as it was
//   3. Past 80% he says it's getting crowded, and the composer offers room
//      even after "filling up" was waved away
//   4. The chip's menu: the running total, and the costliest turns, each a
//      way back to it; "Not now" hides the offer; Compact runs /compact, the
//      busy line says so over its bar, and the meter empties
//   5. "Start fresh with a summary": a summary turn, then a new conversation
//      in the same tab that's handed it
//   6. /clear: the feed and the meter empty, nothing before it to rewind to,
//      and the next message starts a new conversation (no --resume)
//   node scripts/e2e-context.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { panelBooted } = require('./lib/boot');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9390;
const wait = ms => new Promise(r => setTimeout(r, ms));

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const p = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); p.get(m.id)?.(m); };
  const ev = expr => new Promise(r => { const i = ++id; p.set(i, m => r(m.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } })); });
  return new Promise(r => { ws.onopen = () => r({ ev }); });
}

(async () => {
  let fails = 0;
  const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) fails++; };
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-test-'));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ onboarded: true, sounds: false, wander: false }));
  const app = spawn(require('electron') /* its binary, on any platform */, [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: { ...process.env, SHELLBY_USER_DATA: data, SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'), SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47987' },
  });
  try {
    let list = [];
    for (let i = 0; i < 40 && !(list.some(t => t.url.endsWith('panel.html')) && list.some(t => t.url.endsWith('critter.html'))); i++) {
      try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* starting */ }
      await wait(500);
    }
    const { ev } = await connect(list.find(t => t.url.endsWith('panel.html')).webSocketDebuggerUrl);
    const critter = await connect(list.find(t => t.url.endsWith('critter.html')).webSocketDebuggerUrl);
    const poll = async (w, expr, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await w.ev(expr)) return true; await wait(150); } return false; };
    const until = (expr, ms = 10000) => poll({ ev }, expr, ms);
    until.in = (w, expr, ms = 10000) => poll(w, expr, ms);
    const type = async text => ev(`(i => { i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })(SB.$('input'))`);
    // Into the box without sending: what shows while you type.
    const typeOnly = text => ev(`(i => { i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); })(SB.$('input'))`);
    await panelBooted(ev);
    await ev("SB.setView('chat')");
    await critter.ev("window.__said = []; const bt = document.getElementById('bubbleText'); new MutationObserver(() => window.__said.push(bt.textContent)).observe(bt, { childList: true, characterData: true, subtree: true }); true");

    // 1. A modest reading: the bar and the chip, no offer yet.
    check(await ev("SB.$('ctxChip').hidden"), 'no chip before Claude has said anything');
    await type('big 60000');
    check(await until("SB.activeTab().context?.pct === 30 && !SB.activeTab().busy"), 'the tab knows it is 30% full');
    check(await ev("getComputedStyle(document.querySelector('.tab.active .tab-ctx')).getPropertyValue('--fill').trim() === '0.3'"), 'the hairline under the tab is 30% long');
    check(await ev("!SB.$('ctxChip').hidden && SB.$('ctxLabel').textContent === '30%'"), 'the chip reads 30%');
    check(await ev("SB.$('crowded').hidden"), 'no crowded offer at 30%');
    const foot = "[...SB.activeTab().el.querySelectorAll('.turn-foot')].at(-1)";
    check(await ev(`(f => f?.querySelector('.tf-full')?.textContent === '30% full' && f.querySelector('.tf-change.is-plus')?.textContent === '+30' && f.querySelector('.tf-bar')?.getAttribute('aria-valuenow') === '30')(${foot})`), 'the turn ends with a bar: 30% full, all of it this reply');
    check(await ev(`(f => !f.querySelector('.tf-act') && !f.classList.contains('is-filling'))(${foot})`), 'no offer to make room at 30%');
    await ev(`${foot}.querySelector('.tf-open').click()`);
    check(await ev(`(f => f.querySelector('.tf-open').getAttribute('aria-expanded') === 'true' && !f.querySelector('.tf-more').hidden && /new tokens/.test(f.querySelector('.tf-more').textContent) && /(Low|Medium|High|Extra high|Max|Auto) effort/.test(f.querySelector('.tf-more').textContent))(${foot})`), 'opened, it says what the turn cost and the effort it ran at');

    // 2. A big jump: at that pace it'll be crowded in a turn, so a quieter offer first.
    await type('big 140000');
    check(await until("SB.activeTab().context?.pct === 70 && !SB.activeTab().busy"), 'the tab is 70% full');
    check(await until("!SB.$('crowded').hidden && SB.$('crowded').classList.contains('soon') && /Filling up: 70% full, about a turn from crowded/.test(SB.$('crowded').textContent)"), 'the composer says it is filling up, before it is crowded');
    check(await ev("SB.$('crowded').textContent.includes('Compact') && SB.$('crowded').textContent.includes('Start fresh')"), 'and offers the same ways to make room');
    check(await ev(`(f => f.classList.contains('is-filling') && f.querySelector('.tf-change')?.textContent === '+40' && f.querySelector('.tf-act')?.textContent === 'Compact')(${foot})`), "the turn's footer turns amber, +40, and offers to compact");
    await ev("SB.$('crowded').querySelector('[aria-label=\"Not now\"]').click()");
    check(await ev("SB.$('crowded').hidden"), '"Not now" hides "filling up"');

    // 2b. A new topic sent into a well-filled conversation: a dashed line in the feed where the topic
    // turned, with a fresh tab offered on it and the message waiting under it (src/main/freshtab.js, handoff.js).
    const oldTab = await ev('SB.activeTab().id');
    const feed = 'SB.activeTab().el';
    check(await ev(`!${feed}.querySelector('.cut-divider')`), 'no line in the feed before anything new is sent');
    await type('Explain how the weather widget fetches its forecast and caches it');
    check(await until(`${feed}.querySelector('.cut-divider .cut-rule')?.textContent === 'New topic · 70% full'`), 'a new topic at 70% draws the line where the topic turned');
    check(await ev(`!SB.activeTab().busy && ${feed}.querySelector('.msg.user.pending')?.textContent.includes('weather widget') && /Waiting on your pick below/.test(${feed}.querySelector('.cut-pending')?.textContent || '')`), 'the message waits under it, unsent');
    check(await ev(`(m => !!m && !!(m.compareDocumentPosition(${feed}.querySelector('.cut-card')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(${feed}.querySelector('.cut-rule').compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING))(${feed}.querySelector('.msg.user.pending'))`), 'the choice sits under the waiting message, the line over it, so a long message never hides it');
    check(await ev(`(c => /per message, here/.test(c.textContent) && /on every message after this one/.test(c.textContent) && /^Everything above the line is “/.test(c.querySelector('.saver-title').textContent))(${feed}.querySelector('.cut-card'))`), 'the card says what each message carries here, fresh, and the difference');
    check(await ev(`(t => !!t && /^# Handoff: /.test(t.value) && /- big 140000/.test(t.value) && /not by Claude/.test(t.value))(${feed}.querySelector('.cut-box'))`), "the summary is Shellby's own, there to edit");
    await ev(`${feed}.querySelector('.cut-stay').click()`);
    check(await until(`${feed}.querySelector('.cut-rule') && !${feed}.querySelector('.cut-card') && !${feed}.querySelector('.cut-pending') && !${feed}.querySelector('.msg.user.pending') && [...${feed}.querySelectorAll('.msg.user')].some(m => /weather widget/.test(m.textContent))`), '"Stay in this one" sends it here and leaves the line');
    check(await until(`!SB.activeTab().busy && [...${feed}.querySelectorAll('.msg.assistant')].some(m => /echo: Explain how the weather/.test(m.textContent))`, 15000), 'and Claude answers it here');
    // From the context chip's menu: the summary whatever the box says, with the box's text as the ask.
    await typeOnly('Describe the moon phase drawing on the beach scene');
    await ev('SB.offerHandoff(SB.activeTab())');
    check(await until(`${feed}.querySelectorAll('.cut-divider').length === 2 && ${feed}.querySelector('.cut-card') && ${feed}.querySelector('.msg.user.pending')?.textContent.includes('moon phase')`), 'the chip menu brings the line back, with the box as the message under it');
    await ev(`(t => { t.value += '\\n- (edited by hand)'; t.dispatchEvent(new Event('input')); })(${feed}.querySelector('.cut-box'))`);
    await ev(`${feed}.querySelector('.cut-start').click()`);
    check(await until(`SB.activeTab().id !== ${JSON.stringify(oldTab)} && [...SB.activeTab().el.querySelectorAll('.msg.user')].some(m => /started this tab fresh/.test(m.textContent) && /edited by hand/.test(m.textContent) && /moon phase/.test(m.textContent))`, 15000), 'a new tab starts with the summary as edited, then the ask');
    check(await until("!SB.activeTab().busy && [...SB.activeTab().el.querySelectorAll('.msg.assistant')].some(m => /echo:/.test(m.textContent))", 15000), 'and Claude answers it there');
    check(await ev(`SB.$('input').value === '' && SB.state.tabs.has(${JSON.stringify(oldTab)})`), 'the box is clear, and the old conversation is still open');
    await ev(`SB.activate(${JSON.stringify(oldTab)})`);
    check(await ev(`SB.activeTab().id === ${JSON.stringify(oldTab)} && /carried on in a fresh tab/.test([...${feed}.querySelectorAll('.cut-rule')].at(-1).textContent) && !${feed}.querySelector('.cut-card') && !${feed}.querySelector('.msg.user.pending')`), 'back in the old one, the line marks where it carried on, and nothing waits');
    await type('Tell me about the tide chart colours and the moon drawing');
    check(await until(`!SB.activeTab().busy && [...${feed}.querySelectorAll('.msg.assistant')].some(m => /echo: Tell me about the tide/.test(m.textContent))`, 15000), 'another new topic goes straight through');
    check(await ev(`${feed}.querySelectorAll('.cut-divider').length === 2`), 'not offered again so soon after the last one');

    // 3. Past the mark.
    await type('big 170000');
    check(await until("SB.activeTab().context?.pct === 85 && !SB.activeTab().busy"), 'the tab is 85% full');
    check(await ev("document.querySelector('.tab.active .tab-ctx').classList.contains('warn') && SB.$('ctxChip').classList.contains('warn')"), 'bar and chip turn amber');
    check(await until("!SB.$('crowded').hidden && /crowded/i.test(SB.$('crowded').textContent) && !SB.$('crowded').classList.contains('soon')"), 'the composer says it is getting crowded, though "filling up" was waved away');
    check(await ev("SB.$('crowded').querySelectorAll('.crowded-text').length === 1"), 'one offer, never two');
    check(await ev(`(f => f.classList.contains('is-crowded') && f.querySelector('.tf-act')?.textContent === 'Make room')(${foot})`), 'past 80% the footer says "Make room"');
    check(await ev("SB.activeTab().el.querySelectorAll('.turn-foot .tf-act').length === 1"), 'only the newest footer offers it');
    check(await until.in(critter, "window.__said.some(t => /crowded/i.test(t))", 4000), 'he says "Getting crowded in here."');

    // 4. The chip's menu: what the conversation has cost so far, then Not now, then Compact from it.
    await ev("SB.$('ctxChip').click()");
    check(await until("!SB.$('ctxMenu').hidden && /So far: [\\d.]+k? tokens over \\d+ turns/.test(SB.$('ctxMenu').textContent)"), 'the chip menu has the running total');
    check(await ev("SB.$('ctxMenu').textContent.includes('Costliest turns') && SB.$('ctxMenu').querySelectorAll('.cost-turn').length === 3"), 'and the costliest turns');
    await ev("SB.$('ctxMenu').querySelector('.cost-turn').click()");
    check(await until("SB.$('ctxMenu').hidden && SB.activeTab().el.querySelector('.turn-foot.flash .tf-open')?.getAttribute('aria-expanded') === 'true'"), 'a costliest turn scrolls back to it, opened');
    await ev("SB.$('crowded').querySelector('[aria-label=\"Not now\"]').click()");
    check(await ev("SB.$('crowded').hidden"), '"Not now" hides the offer');
    await ev("SB.$('ctxChip').click()");
    check(await until("!SB.$('ctxMenu').hidden && SB.$('ctxMenu').textContent.includes('Compact') && SB.$('ctxMenu').textContent.includes('Start fresh')"), 'the chip opens Compact and Start fresh');
    await ev("[...SB.$('ctxMenu').querySelectorAll('.menu-item')].find(b => b.textContent.includes('Compact')).click()");
    check(await until("SB.$('status').classList.contains('compacting') && SB.$('statusText').textContent === 'Compacting the conversation…'"), 'the busy line says it is compacting, over its bar');
    check(await until("!SB.activeTab().busy && !SB.$('status').classList.contains('compacting')"), 'and the bar goes when it is done');
    check(await until("!SB.activeTab().busy && SB.activeTab().el.textContent.includes('Compacted the conversation (it was 170k tokens)')"), 'Compact runs /compact and the feed marks it');
    check(await until("!SB.activeTab().context && SB.$('ctxChip').hidden && !document.querySelector('.tab.active .tab-ctx')"), 'the meter empties until the next reply');

    // 5. Start fresh with a summary, from the crowded offer.
    await type('big 180000');
    check(await until("!SB.$('crowded').hidden && !SB.activeTab().busy"), 'crowded again after the compacted conversation fills back up');
    const tabId = await ev('SB.activeTab().id');
    await ev("[...SB.$('crowded').querySelectorAll('button')].find(b => b.textContent.includes('Start fresh')).click()");
    check(await until(`SB.activeTab().el.textContent.includes('Started fresh')`, 15000), 'the feed marks the fresh start');
    check(await until("!SB.activeTab().busy && [...SB.activeTab().el.querySelectorAll('.msg')].some(m => m.textContent.includes('started this conversation fresh'))", 15000), 'the new conversation is handed the summary');
    check(await ev(`SB.activeTab().id === ${JSON.stringify(tabId)}`), 'it all happened in the same tab');
    check(await ev("SB.$('crowded').hidden"), 'the offer is gone once it has started fresh');

    // 6. /clear: the screen empties and the next message starts a new conversation.
    await type('/clear');
    check(await until("SB.activeTab().el.textContent.includes('Cleared.') && !SB.activeTab().el.querySelector('.msg')"), '/clear empties the feed down to its mark');
    check(await until("!SB.activeTab().context && SB.$('ctxChip').hidden"), 'and the meter with it');
    check(await ev("SB.api.rewindPoints(SB.activeTab().id).then(r => r.points.length === 0)"), 'nothing before the clear to rewind to');
    await type('args');
    check(await until("!SB.activeTab().busy && [...SB.activeTab().el.querySelectorAll('.msg.assistant')].some(m => m.textContent.includes('--permission-mode'))", 15000), 'the next message gets an answer');
    check(await ev("![...SB.activeTab().el.querySelectorAll('.msg.assistant')].some(m => m.textContent.includes('--resume'))"), 'from a new conversation, not the old one resumed');
    check(await ev(`SB.activeTab().id === ${JSON.stringify(tabId)} && SB.activeTab().el.textContent.includes('Cleared.')`), 'in the same tab, under the mark');
  } catch (e) {
    check(false, e.message);
  } finally {
    app.kill();
  }
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
