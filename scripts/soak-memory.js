// Does Shellby's memory come back down? A long day of use, squeezed into
// minutes: turns that stream text and run tools, tabs opened and closed, and
// the panel hidden and shown, against the fake CLI. After each round it forces
// a garbage collection in both windows and reports, per process, what Windows
// sees (working set) next to what the page itself holds (JS heap, DOM nodes,
// listeners). A number that only climbs while the work repeats is a leak.
//
//   node scripts/soak-memory.js [rounds] [--out file.csv]     default 12
//
// A debugger is attached, so don't read CPU from this (idle-cost.js does that).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { endApp } = require('./lib/end-app');
const { sampleTree } = require('./process-tree');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.E2E_CDP_PORT) || 9391;
const ROUNDS = Number(process.argv.find(a => /^\d+$/.test(a))) || 12;
const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
// --idle N: no work and no forced collection for N minutes, a reading a minute,
// then one collection: memory that falls back then was garbage, not a leak.
const IDLE_MIN = process.argv.includes('--idle') ? Number(process.argv[process.argv.indexOf('--idle') + 1]) || 10 : 0;
const TURNS_PER_ROUND = 6;
const TABS_PER_ROUND = 2;
const MB = 1e6;
const CALL_TIMEOUT_MS = 60000; // a full collection on a big heap can take a while
const wait = ms => new Promise(r => setTimeout(r, ms));

/** A CDP session on one page target. */
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); pending.delete(m.id); };
  // A crashed or unpainted page never answers: give up rather than hang with the app left running.
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); reject(new Error(`${method}: no answer in ${CALL_TIMEOUT_MS / 1000} s`)); }, CALL_TIMEOUT_MS);
    pending.set(i, m => { clearTimeout(t); resolve(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async expr => (await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  return { call, ev, close: () => ws.close() };
}

/** JS heap after a full collection, and the DOM's own counts. */
async function pageMemory(s) {
  await s.call('HeapProfiler.collectGarbage');
  const heap = (await s.call('Runtime.getHeapUsage')).result || {};
  const dom = (await s.call('Memory.getDOMCounters')).result || {};
  return { heapMB: (heap.usedSize || 0) / MB, nodes: dom.nodes || 0, listeners: dom.jsEventListeners || 0, docs: dom.documents || 0 };
}

/** Tab objects still alive after a collection: more than the tabs open means closed ones are held. */
async function liveTabs(s) {
  const proto = (await s.call('Runtime.evaluate', { expression: 'SB.Tab.prototype' })).result?.result?.objectId;
  if (!proto) return -1;
  const found = (await s.call('Runtime.queryObjects', { prototypeObjectId: proto })).result?.objects?.objectId;
  if (!found) return -1;
  const n = (await s.call('Runtime.callFunctionOn', { objectId: found, functionDeclaration: 'function () { return this.length; }', returnByValue: true })).result?.result?.value;
  await s.call('Runtime.releaseObjectGroup', { objectGroup: '' });
  return Number(n);
}

/** Working set by process kind (two renderers are told apart by process-tree.js). */
function treeByKind(pid) {
  const t = sampleTree(pid);
  /** @type {Record<string, number>} */
  const out = {};
  for (const p of t.byPid.values()) out[p.kind] = (out[p.kind] || 0) + p.bytes / MB;
  return { total: t.bytes / MB, byKind: out };
}

async function targets() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const panel = list.find(t => t.url.endsWith('panel.html'));
      const critter = list.find(t => /critter/.test(t.url));
      if (panel && critter) return { panel, critter };
    } catch { /* starting */ }
    await wait(500);
  }
  throw new Error(`no panel and crab on CDP port ${PORT} after 30 s`);
}

// --views: every screen in the panel, twice, back to the chat after each pass. A rise
// that holds on the second pass is screens kept built; a second rise is a leak.
const VIEWS = process.argv.includes('--views');
const SCREENS = ['home', 'health', 'projects', 'history', 'notes', 'pages', 'routines', 'workflows', 'toolbox', 'settings',
  'tank', 'bugdex', 'crew', 'finds', 'logbook', 'shop', 'stickers', 'time', 'trophies', 'us', 'wardrobe'];
const SCREEN_MS = 2500;

async function visitViews(pid, panel) {
  const line = async label => {
    const m = await pageMemory(panel);
    await wait(1500);
    const k = treeByKind(pid);
    const r = (k.byKind.renderer || 0) + (k.byKind['renderer(critter)'] || 0);
    console.log(`${label.padEnd(12)} total ${k.total.toFixed(0).padStart(5)} MB  renderers ${r.toFixed(0).padStart(5)}  gpu ${(k.byKind['gpu-process'] || 0).toFixed(0).padStart(4)} | panel heap ${m.heapMB.toFixed(1).padStart(6)} MB  nodes ${String(m.nodes).padStart(6)}  listeners ${m.listeners}`);
  };
  await line('chat, start');
  for (const pass of [1, 2]) {
    for (const v of SCREENS) {
      await panel.ev(`SB.setView(${JSON.stringify(v)})`);
      await wait(SCREEN_MS);
    }
    await panel.ev("SB.setView('chat')");
    await wait(2000);
    await line(`after pass ${pass}`);
  }
}

/** JS heap as it stands, collected or not. */
const heapNow = async s => ((await s.call('Runtime.getHeapUsage')).result?.usedSize || 0) / MB;

async function idleDrift(pid, panel, critter) {
  console.log(`idle for ${IDLE_MIN} min, no forced collection`);
  console.log('  min  total MB  main   gpu  renderers | panel heap  crab heap');
  const line = async label => {
    const k = treeByKind(pid);
    const r = (k.byKind.renderer || 0) + (k.byKind['renderer(critter)'] || 0);
    const f = v => v.toFixed(0).padStart(5);
    console.log(`${label.padStart(5)}  ${f(k.total)}  ${f(k.byKind.main || 0)} ${f(k.byKind['gpu-process'] || 0)}     ${f(r)} | ${(await heapNow(panel)).toFixed(1).padStart(10)} ${(await heapNow(critter)).toFixed(1).padStart(10)}`);
  };
  for (let m = 0; m <= IDLE_MIN; m++) {
    await line(String(m));
    if (m < IDLE_MIN) await wait(60000);
  }
  await pageMemory(panel);
  await pageMemory(critter);
  await wait(3000);
  await line('GC');
}

async function oneRound(panel, round) {
  for (let t = 0; t < TABS_PER_ROUND; t++) {
    await panel.ev('SB.newTab({ reuse: false })');
    for (let k = 0; k < TURNS_PER_ROUND; k++) {
      const prompt = k % 2 ? `steps 4 30` : `stream ${'round ' + round + ' words that stream in one at a time and pile up '.repeat(8)}`;
      await panel.ev(`(i => { i.value = ${JSON.stringify(prompt)}; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); })(SB.$('input'))`);
      const end = Date.now() + 20000;
      await wait(200);
      while (Date.now() < end && await panel.ev('SB.activeTab().busy')) await wait(150);
    }
  }
  // Keep the newest tab; close the rest, as you would at the end of a task.
  await panel.ev('(async () => { const ids = [...SB.state.tabs.keys()]; for (const id of ids.slice(0, -1)) await SB.closeTab(id, { quiet: true }); })()');
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shellby-soak-'));
  const app = spawn(require('electron'), [ROOT, `--remote-debugging-port=${PORT}`], {
    stdio: 'ignore',
    env: {
      ...process.env,
      SHELLBY_USER_DATA: profile,
      SHELLBY_FAKE_CLAUDE: path.join(ROOT, 'test', 'fixtures', 'fake-claude.js'),
      SHELLBY_HOOK_PORT: process.env.E2E_HOOK_PORT || '47991',
      SHELLBY_E2E: '1', // off screen, never takes the focus
    },
  });
  const rows = [];
  let panel = null;
  let critter = null;
  try {
    const t = await targets();
    panel = await connect(t.panel);
    critter = await connect(t.critter);
    const ready = Date.now() + 15000;
    while (Date.now() < ready && !await panel.ev('!!SB.activeTab?.()')) await wait(200);
    await panel.ev("shellby.setSettings({ onboarded: true }).then(r => { SB.state.settings = r.settings; SB.setView('chat'); })");
    await wait(3000);
    if (IDLE_MIN) {
      await idleDrift(app.pid, panel, critter);
      return;
    }
    if (VIEWS) {
      await visitViews(app.pid, panel);
      return;
    }
    console.log('round  total MB  main  gpu  panel  crab | panel heap  nodes  listeners | crab heap  nodes | Tab objects');
    for (let round = 0; round <= ROUNDS; round++) {
      if (round > 0) await oneRound(panel, round);
      const p = await pageMemory(panel);
      const c = await pageMemory(critter);
      await wait(1500); // let the working sets settle after the collection
      const tree = treeByKind(app.pid);
      const k = tree.byKind;
      const row = {
        round, total: tree.total, main: k.main || 0, gpu: k['gpu-process'] || 0,
        panel: k.renderer || 0, crab: k['renderer(critter)'] || 0,
        panelHeap: p.heapMB, panelNodes: p.nodes, panelListeners: p.listeners,
        crabHeap: c.heapMB, crabNodes: c.nodes, tabs: await panel.ev('SB.state.tabs.size'), liveTabs: await liveTabs(panel),
      };
      rows.push(row);
      const f = v => v.toFixed(0).padStart(5);
      console.log(`${String(round).padStart(5)}  ${f(row.total)}  ${f(row.main)} ${f(row.gpu)} ${f(row.panel)} ${f(row.crab)} | ${row.panelHeap.toFixed(1).padStart(9)} ${String(row.panelNodes).padStart(6)} ${String(row.panelListeners).padStart(9)} | ${row.crabHeap.toFixed(1).padStart(8)} ${String(row.crabNodes).padStart(6)} | tabs ${row.tabs} open, ${row.liveTabs} alive`);
    }
    if (OUT) {
      const cols = Object.keys(rows[0]);
      fs.writeFileSync(OUT, [cols.join(','), ...rows.map(r => cols.map(c => typeof r[c] === 'number' ? r[c].toFixed(1) : r[c]).join(','))].join('\n'));
    }
  } finally {
    panel?.close();
    critter?.close();
    endApp(app.pid);
  }
  await wait(800);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
