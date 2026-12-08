/* Shellby panel — the Plan, the drawer's third tab (Ctrl+Shift+L; trail.js keeps the drawer, its
   tabs, width and grip): what Claude is doing in the conversation you're in, kept beside the chat
   so you never scroll up to find it. The goal, how far along it is and what's running now; the
   steps, each with the files it changed; Claude's questions and your answers; its written plan;
   how the steps changed; and your notes. You steer from here: pin a step, skip one, add your own,
   share your notes. Claude hears what you changed once, with your next message (tab-send.js asks
   planSteer). The plan is rebuilt from the conversation's items as they come and as they replay
   (feed.js planTake); what you said is saved per conversation here. What it all means is
   shared/plan-dock.js's (pure); this file draws it. */
'use strict';
(function () {
  const { h, state, $ } = SB;
  const P = window.ShellbyPlanDock;
  const T = window.ShellbyTodos;
  const D = window.ShellbyDiff;

  const PAINT_MS = 200;        // drawn this often at most while items pour in
  const TICK_MS = 30000;       // the running step's clock, while it shows
  const SAVE_MS = 400;         // notes are saved this long after you stop typing
  const FILTER_FROM = 7;       // the filter shows from this many steps
  const MINE_KEY = 'shellby.plan.';  // + the conversation's id: what you said about its plan
  const MAX_KEPT = 60;         // saved plans kept for conversations no longer open; the oldest go first

  const dock = $('planDock');
  const tabBtn = $('drawerTabPlan');
  const SUBS = [
    { id: 'steps', label: 'Steps' }, { id: 'asks', label: 'Asks' }, { id: 'files', label: 'Files' },
    { id: 'plan', label: 'Written plan' }, { id: 'history', label: 'History' }, { id: 'notes', label: 'Notes' },
  ];

  let shown = false;
  let sub = 'steps';
  /** @type {string | null} */
  let openKey = null;
  let filter = '';
  let only = 'all';
  /** @type {ReturnType<typeof setTimeout> | null} */
  let frame = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let ticker = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let saving = null;
  /** @type {(() => void) | null} the notes save waiting on the timer, to run at once when you leave */
  let saveNow = null;
  /** @type {string | null} the conversation whose notes are in the box */
  let notesFor = null;
  /** @type {Map<string, any>} conversation id -> what you said (P.readMine) */
  const mines = new Map();
  let swept = false;

  // ------------------------------------------------------------ yours, saved per conversation

  /** @param {string} id */
  function mineOf(id) {
    if (!mines.has(id)) {
      let raw = null;
      try { raw = JSON.parse(window.localStorage.getItem(MINE_KEY + id) || 'null'); } catch { /* starts empty */ }
      mines.set(id, P.readMine(raw));
    }
    return mines.get(id);
  }
  /** @param {string} id @param {any} mine */
  function keep(id, mine) {
    mines.set(id, mine);
    try { window.localStorage.setItem(MINE_KEY + id, JSON.stringify({ ...mine, savedAt: Date.now() })); } catch { /* lasts this session */ }
    schedule();
  }

  // Once a session: saved plans of conversations no longer open, past MAX_KEPT, oldest first.
  // Kept up to then, so one reopened from History still has your notes.
  function sweep() {
    if (swept || !state.tabs.size) return;
    swept = true;
    try {
      const store = window.localStorage;
      const old = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (!k?.startsWith(MINE_KEY) || state.tabs.has(k.slice(MINE_KEY.length))) continue;
        let at = 0;
        try { at = Number(JSON.parse(store.getItem(k) || '{}')?.savedAt) || 0; } catch { /* oldest */ }
        old.push({ k, at });
      }
      old.sort((a, b) => a.at - b.at).slice(0, Math.max(0, old.length - MAX_KEPT)).forEach(o => store.removeItem(o.k));
    } catch { /* storage unavailable: nothing to sweep */ }
  }
  /** @param {(mine: any) => any} fn */
  function change(fn) {
    const tab = SB.activeTab();
    if (tab) keep(tab.id, fn(mineOf(tab.id)));
  }

  const planOf = (/** @type {any} */ tab) => tab.planDock || (tab.planDock = P.create());
  const viewOf = (/** @type {any} */ tab) => P.view(planOf(tab), mineOf(tab.id));

  // ------------------------------------------------------------ fed by the conversation

  // Every feed item, live or replayed (feed.js render). todosChanged: todos.js just changed the list.
  SB.planTake = (tab, item, replay, todosChanged) => {
    const before = planOf(tab);
    const after = P.take(before, item, { todos: todosChanged ? T.summary(tab.todos).items : null, diffStats: D.stats });
    if (after === before) return;
    tab.planDock = after;
    if (tab === SB.activeTab()) { badge(); if (!replay || shown) schedule(); }
  };
  // The conversation starts over (/clear, a rewind): rebuilt from what's replayed next.
  SB.planReset = tab => { tab.planDock = P.create(); if (tab === SB.activeTab()) schedule(); };
  // Claude's context started over (a live /clear, a rewind: feed.js): it hears your say again.
  SB.planForget = tab => { const m = mineOf(tab.id); if (m.told) keep(tab.id, { ...m, told: '' }); };
  // The focused pane's conversation changed (tabs.js activate).
  SB.planFollow = () => {
    saveNow?.(); // notes typed a moment ago go to the conversation they were typed in
    openKey = null;
    for (const id of mines.keys()) if (!state.tabs.has(id)) mines.delete(id); // closed since
    sweep();
    badge();
    if (shown) schedule();
  };

  // What goes to Claude with a message of yours, or null (tab-send.js sendNow); told once it went.
  SB.planSteer = tab => (tab ? P.steer(viewOf(tab), mineOf(tab.id)) : null);
  SB.planTold = (tab, told) => keep(tab.id, { ...mineOf(tab.id), told });
  // Your answers to Claude's questions, as the question card sent them (feed-asks.js); null: skipped.
  SB.planAnswered = (tab, requestId, answers) => keep(tab.id, P.noteAnswers(mineOf(tab.id), requestId, answers));

  // ------------------------------------------------------------ the frame (built once)

  const headEl = h('div', { class: 'pd-head' });
  const subBtns = SUBS.map(s => h('button', {
    type: 'button', role: 'tab', class: 'pd-sub', id: `pdSub-${s.id}`, 'aria-controls': `pdSec-${s.id}`, 'data-sub': s.id,
    'aria-selected': String(s.id === sub), tabindex: s.id === sub ? '0' : '-1',
    onclick: () => pick(s.id),
  }, s.label, h('span', { class: 'pd-n' })));
  const subRow = h('div', { class: 'pd-subs', role: 'tablist', 'aria-label': 'Plan' }, subBtns);
  subRow.addEventListener('keydown', e => {
    const i = SUBS.findIndex(s => s.id === sub);
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? SUBS.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    pick(SUBS[(to + SUBS.length) % SUBS.length].id, { focus: true });
  });

  const filterEl = /** @type {HTMLInputElement} */ (h('input', { class: 'field pd-filter', type: 'search', placeholder: 'Filter steps', 'aria-label': 'Filter steps' }));
  filterEl.addEventListener('input', () => { filter = filterEl.value; paint(); });
  const onlyEl = /** @type {HTMLSelectElement} */ (h('select', { class: 'field pd-only', 'aria-label': 'Show' },
    h('option', { value: 'all', text: 'All' }), h('option', { value: 'open', text: 'Still to do' }),
    h('option', { value: 'done', text: 'Done' }), h('option', { value: 'pinned', text: 'Pinned' })));
  onlyEl.addEventListener('change', () => { only = onlyEl.value; paint(); });
  const toolsEl = h('div', { class: 'pd-tools' }, filterEl, onlyEl);
  const listEl = h('ol', { class: 'pd-steps', 'aria-label': 'Steps' });
  const sideEl = h('div', { class: 'pd-side' });
  const addEl = /** @type {HTMLInputElement} */ (h('input', { class: 'field', type: 'text', placeholder: 'Add a step of your own…', 'aria-label': 'Add a step', maxlength: '200' }));
  const addForm = h('form', { class: 'pd-add', onsubmit: (/** @type {Event} */ e) => {
    e.preventDefault();
    const text = addEl.value.trim();
    if (!text) return;
    change(m => P.addStep(m, text, Date.now()));
    addEl.value = '';
    SB.toast('Added. Claude hears about it with your next message.');
  } }, addEl, h('button', { type: 'submit', class: 'btn small', text: 'Add' }));
  /** Each section is the panel of its tab above. @param {string} id */
  const sec = (id, ...kids) => h('section', { class: 'pd-sec', 'data-sec': id, id: `pdSec-${id}`, role: 'tabpanel', 'aria-labelledby': `pdSub-${id}` }, ...kids);
  const stepsSec = sec('steps', h('div', { class: 'pd-cols' }, h('div', { class: 'pd-main' }, toolsEl, listEl, addForm), sideEl));

  const asksSec = sec('asks');
  const filesSec = sec('files');
  const planSec = sec('plan');
  const historySec = sec('history');

  const notesEl = /** @type {HTMLTextAreaElement} */ (h('textarea', { class: 'field pd-notes', rows: '8', maxlength: String(P.NOTES_MAX), placeholder: 'Anything worth remembering for this task…', 'aria-label': 'Your notes on this plan' }));
  notesEl.addEventListener('input', () => {
    // The box's own conversation, not whichever is active by now.
    const id = notesFor;
    if (!id) return;
    const text = notesEl.value;
    if (saving) clearTimeout(saving);
    saveNow = () => { if (saving) clearTimeout(saving); saving = null; saveNow = null; keep(id, P.setNotes(mineOf(id), text)); };
    saving = setTimeout(saveNow, SAVE_MS);
  });
  const shareEl = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
  shareEl.addEventListener('change', () => change(m => P.setShare(m, shareEl.checked)));
  const shareHint = h('p', { class: 'muted small' });
  const notesSec = sec('notes', notesEl, h('label', { class: 'pd-share' }, shareEl, ' Claude reads these notes'), shareHint);

  const bodyEl = h('div', { class: 'pd-body' }, stepsSec, asksSec, filesSec, planSec, historySec, notesSec);
  const emptyEl = h('div', { class: 'pd-empty' },
    h('p', { class: 'pd-empty-title', text: 'No plan in this conversation yet' }),
    h('p', { class: 'muted', text: "When Claude breaks the work into steps, they show here as it goes: what it's on, what it asked you, which files each step changed. You can add a step of your own to start one." }));
  const copyBtn = h('button', { type: 'button', class: 'btn small ghost', text: 'Copy as Markdown', onclick: copy });
  const footEl = h('footer', { class: 'pd-foot' }, copyBtn, h('span', { class: 'muted small', text: 'Ctrl+Shift+L shows or hides it' }));
  // Said aloud only when it matters (a question waiting, the step changing, all done), not on every redraw.
  const liveEl = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  let lastSaid = '';
  let previewOpen = false; // "what Claude will hear", kept open across redraws
  dock.append(headEl, subRow, emptyEl, bodyEl, footEl, liveEl);

  // ------------------------------------------------------------ drawing

  function schedule() {
    if (!shown || frame) return;
    frame = setTimeout(() => requestAnimationFrame(() => { frame = null; paint(); }), PAINT_MS);
  }

  /** @param {string} id @param {{ focus?: boolean }} [opts] */
  function pick(id, { focus = false } = {}) {
    sub = id;
    for (const b of subBtns) {
      const on = b.dataset.sub === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    paint();
  }

  // The drawer's tab names how many questions wait on you, from any tab of the drawer.
  function badge() {
    const tab = SB.activeTab();
    const n = tab ? P.progress(viewOf(tab)).waiting : 0;
    tabBtn.dataset.waiting = n ? String(n) : '';
    tabBtn.title = n ? `The plan: ${n} question${n > 1 ? 's' : ''} waiting on you (Ctrl+Shift+L)` : 'What Claude is doing, step by step, and your say in it (Ctrl+Shift+L)';
  }

  function paint() {
    if (!shown) return;
    // Redrawn rows are new elements: the one you were on gets the keyboard back after.
    const focused = /** @type {HTMLElement | null} */ (document.activeElement);
    const focusId = focused && dock.contains(focused) ? focused.dataset.focus : undefined;
    draw();
    if (focusId && document.activeElement !== focused) /** @type {HTMLElement | null} */ (dock.querySelector(`[data-focus="${CSS.escape(focusId)}"]`))?.focus();
  }

  function draw() {
    const tab = SB.activeTab();
    const v = tab ? viewOf(tab) : P.view(P.create(), P.createMine());
    const mine = tab ? mineOf(tab.id) : P.createMine();
    const now = Date.now();
    const has = v.steps.length > 0 || !!v.planText || v.asks.length > 0;
    emptyEl.hidden = has;
    headEl.hidden = !has;
    copyBtn.hidden = !has;
    drawHead(v, mine, now);
    const p = P.progress(v);
    const counts = { steps: v.steps.length, asks: p.waiting, files: v.files.length };
    for (const b of subBtns) {
      const n = /** @type {Record<string, number>} */ (counts)[/** @type {string} */ (b.dataset.sub)];
      /** @type {HTMLElement} */ (b.querySelector('.pd-n')).textContent = n ? String(n) : '';
      b.classList.toggle('waiting', b.dataset.sub === 'asks' && p.waiting > 0);
    }
    for (const sec of bodyEl.children) /** @type {HTMLElement} */ (sec).hidden = /** @type {HTMLElement} */ (sec).dataset.sec !== sub;
    if (sub === 'steps') drawSteps(v, now);
    else if (sub === 'asks') drawAsks(asksSec, v, now, true);
    else if (sub === 'files') drawFiles(v, now);
    else if (sub === 'plan') drawPlan(v);
    else if (sub === 'history') drawHistory(v, now);
    else if (sub === 'notes') drawNotes(mine);
    badge();
  }

  /** @param {any} v @param {any} mine @param {number} now */
  function drawHead(v, mine, now) {
    const p = P.progress(v);
    const on = v.steps.find((/** @type {any} */ s) => s.status === 'active' && !s.skipped);
    const eta = p.complete ? null : P.eta(v, now);
    const bar = h('div', { class: 'pd-bar', role: 'progressbar', 'aria-label': 'Plan progress', 'aria-valuemin': '0', 'aria-valuemax': String(p.total), 'aria-valuenow': String(p.done) },
      h('i', { class: 'done', style: `width:${p.total ? (100 * p.done) / p.total : 0}%` }),
      h('i', { class: 'on', style: `width:${p.total ? (100 * p.active) / p.total : 0}%` }));
    const said = [`${p.done} of ${p.total} done`, p.skipped ? `${p.skipped} skipped` : '', p.waiting ? `${p.waiting} waiting on you` : ''].filter(Boolean).join(' · ');
    const tab = SB.activeTab();
    const pending = tab && P.steer(v, mine);
    headEl.replaceChildren(...[
      v.goal ? h('div', { class: 'pd-goal' }, h('span', { class: 'pd-label', text: p.complete ? 'Done ✓' : 'Goal' }), h('p', { text: v.goal })) : null,
      bar,
      h('div', { class: 'pd-meta' }, h('span', { class: p.waiting ? 'pd-waits' : '', text: said }), eta ? h('span', { text: `about ${eta} min left` }) : null),
      on && !p.complete ? h('p', { class: 'pd-now' }, h('span', { class: 'pd-dot', 'aria-hidden': 'true' }), on.activeForm || on.title,
        on.startedAt ? h('span', { class: 'muted', text: ` · ${P.span(now - on.startedAt)}` }) : null) : null,
      v.offPlan ? h('p', { class: 'pd-warn small', text: `${v.offPlan} change${v.offPlan > 1 ? 's' : ''} made while no step was running` }) : null,
      pending ? preview(pending.text) : null,
    ].filter(Boolean));
    const say = p.waiting ? `${p.waiting} question${p.waiting > 1 ? 's' : ''} from Claude waiting on you`
      : p.complete ? 'Every step of the plan is done' : on ? `Claude is on: ${on.title}` : '';
    if (say !== lastSaid) { lastSaid = say; liveEl.textContent = say; }
  }

  // Unseen in the chat, so you can read exactly what goes with your next message.
  /** @param {string} text */
  function preview(text) {
    const el = /** @type {HTMLDetailsElement} */ (h('details', { class: 'pd-pending small' },
      h('summary', { 'data-focus': 'preview', text: 'Claude hears your changes to the plan with your next message.' }),
      h('pre', { class: 'pd-said', text })));
    el.open = previewOpen;
    el.addEventListener('toggle', () => { previewOpen = el.open; });
    return el;
  }

  /** @param {any} s @param {string} f @param {string} o */
  const matches = (s, f, o) => (!f || s.title.toLowerCase().includes(f.toLowerCase()))
    && (o === 'all' || (o === 'open' && s.status !== 'done' && !s.skipped) || (o === 'done' && s.status === 'done') || (o === 'pinned' && s.pinned));

  /** @param {any} v @param {number} now */
  function drawSteps(v, now) {
    const hasTools = v.steps.length >= FILTER_FROM;
    toolsEl.hidden = !hasTools;
    // Filtered only while the filter is on screen, so a hidden one never hides steps.
    const steps = hasTools ? v.steps.filter((/** @type {any} */ s) => matches(s, filter, only)) : v.steps;
    listEl.replaceChildren(...(steps.length ? steps.map((/** @type {any} */ s) => stepRow(s, v.steps.indexOf(s) + 1, now))
      : v.steps.length ? [h('li', { class: 'muted pd-none', text: 'No steps match.' })] : []));
    const waits = v.asks.filter((/** @type {any} */ a) => !a.answer);
    sideEl.hidden = !v.steps.length && !waits.length;
    // Narrow, the column folds away, but a question holding Claude up still shows, above the steps.
    sideEl.classList.toggle('has-waits', waits.length > 0);
    sideEl.replaceChildren(h('h3', { class: 'pd-label', text: 'Waiting on you' }),
      ...(waits.length ? waits.map((/** @type {any} */ a) => askCard(a, now)) : [h('p', { class: 'muted small', text: 'Nothing. Claude has what it needs.' })]));
  }

  const MARK = { done: '✓', active: '●', pending: '○' };

  /** @param {any} s @param {number} n @param {number} now */
  function stepRow(s, n, now) {
    const open = openKey === s.key;
    const time = s.doneAt && s.startedAt ? P.span(s.doneAt - s.startedAt) : s.status === 'active' && s.startedAt ? P.span(now - s.startedAt) : '';
    const row = h('button', { type: 'button', class: 'pd-row', 'data-focus': `row:${s.key}`, 'aria-expanded': String(open), onclick: () => { openKey = open ? null : s.key; paint(); } },
      h('span', { class: 'pd-mark', 'aria-hidden': 'true', text: s.skipped ? '⊘' : /** @type {Record<string, string>} */ (MARK)[s.status] }),
      h('span', { class: 'pd-title' }, h('span', { class: 'sr-only', text: `Step ${n}, ${s.skipped ? 'skipped' : s.status === 'done' ? 'done' : s.status === 'active' ? 'doing now' : 'to do'}: ` }), s.title),
      s.pinned ? h('span', { class: 'pd-tag pin', text: '★', title: 'Pinned' }) : null,
      s.source === 'you' ? h('span', { class: 'pd-tag you', text: 'yours' }) : null,
      time ? h('span', { class: 'pd-time', text: time }) : null);
    return h('li', { class: `pd-step ${s.status}${s.skipped ? ' skipped' : ''}${open ? ' open' : ''}` }, row, open ? detail(s) : null);
  }

  /** @param {any} s */
  function detail(s) {
    const key = s.mineKey || s.key;
    // Named by what it does, not its words, so the keyboard stays on Pin when it turns into Unpin.
    const btn = (/** @type {string} */ act, /** @type {string} */ text, /** @type {() => void} */ fn, cls = '') =>
      h('button', { type: 'button', class: `btn small ghost ${cls}`, 'data-focus': `${act}:${s.key}`, text, onclick: fn });
    return h('div', { class: 'pd-detail' },
      s.activeForm && s.activeForm !== s.title ? h('p', { class: 'muted small', text: s.activeForm }) : null,
      s.files.length
        ? h('ul', { class: 'pd-files' }, s.files.map((/** @type {string} */ f) => h('li', null, fileLink(f))))
        : h('p', { class: 'muted small', text: 'No files changed in this step yet.' }),
      s.skipped ? h('p', { class: 'pd-warn small', text: 'Skipped: Claude is told not to do it.' }) : null,
      h('div', { class: 'pd-acts' },
        btn('ask', 'Ask about this', () => SB.prefill(`About the step "${s.title}": `)),
        s.source === 'you' ? btn('done', s.status === 'done' ? 'Not done' : 'Mark done', () => change(m => P.setStepDone(m, key, s.status !== 'done', Date.now()))) : null,
        btn('pin', s.pinned ? 'Unpin' : 'Pin', () => change(m => P.setPin(m, key, !s.pinned))),
        s.status !== 'done' ? btn('skip', s.skipped ? 'Don\'t skip' : 'Skip', () => change(m => P.setSkip(m, key, !s.skipped))) : null,
        s.source === 'you' ? btn('remove', 'Remove', () => { openKey = null; change(m => P.removeStep(m, key)); addEl.focus(); }, 'danger') : null));
  }

  /** @param {string} path */
  function fileLink(path) {
    const name = path.split(/[\\/]/).pop() || path;
    return h('a', { href: '#', class: 'pd-file', title: `${SB.tildify(path)} (Ctrl opens your editor)`, onclick: (/** @type {MouseEvent} */ e) => {
      e.preventDefault();
      const tabId = state.activeTab;
      if (e.ctrlKey || e.shiftKey || !SB.viewer) SB.openFile(path, { tabId, reveal: e.shiftKey });
      else SB.viewer.openLink(tabId, path);
    } }, name);
  }

  /** @param {any} a @param {number} now */
  function askCard(a, now) {
    const waits = !a.answer;
    return h('div', { class: `pd-ask${waits ? ' waits' : ''}` },
      h('p', { class: 'pd-q', text: a.question || a.header }),
      a.options.length ? h('p', { class: 'muted small', text: a.options.join(' · ') }) : null,
      waits ? h('p', { class: 'pd-waits small', text: `Waiting for your answer in the chat · ${P.span(now - a.askedAt)}` })
        : h('p', { class: 'pd-a' }, h('span', { 'aria-hidden': 'true', text: '→ ' }), a.answer));
  }

  /** @param {HTMLElement} el @param {any} v @param {number} now @param {boolean} all */
  function drawAsks(el, v, now, all) {
    const waits = v.asks.filter((/** @type {any} */ a) => !a.answer);
    const done = all ? v.asks.filter((/** @type {any} */ a) => a.answer) : [];
    el.replaceChildren(...(v.asks.length ? [
      ...waits.map((/** @type {any} */ a) => askCard(a, now)),
      done.length ? h('h3', { class: 'pd-label', text: 'Decided' }) : null,
      ...done.map((/** @type {any} */ a) => askCard(a, now)),
    ].filter(Boolean) : [h('p', { class: 'muted', text: "Claude hasn't asked anything yet. Its questions and your answers gather here, so decisions are easy to find later." })]));
  }

  /** @param {any} v @param {number} now */
  function drawFiles(v, now) {
    if (!v.files.length) { filesSec.replaceChildren(h('p', { class: 'muted', text: 'No files changed yet. The files Claude changes show here, under the step they were for.' })); return; }
    /** @type {Map<string, any[]>} */
    const groups = new Map();
    for (const f of v.files) {
      const title = v.steps.find((/** @type {any} */ s) => s.key === f.stepKey)?.title || 'Not tied to a step';
      groups.set(title, [...(groups.get(title) || []), f]);
    }
    const sum = v.files.reduce((/** @type {any} */ t, /** @type {any} */ f) => ({ a: t.a + f.added, r: t.r + f.removed }), { a: 0, r: 0 });
    filesSec.replaceChildren(
      h('p', { class: 'muted small' }, `${v.files.length} file${v.files.length > 1 ? 's' : ''} · `, h('span', { class: 'add', text: `+${sum.a}` }), ' ', h('span', { class: 'del', text: `−${sum.r}` })),
      ...[...groups].map(([title, files]) => h('div', { class: 'pd-group' }, h('h3', { class: 'pd-label', text: title }),
        h('ul', { class: 'pd-files' }, files.map(f => h('li', null, fileLink(f.path),
          h('span', { class: 'pd-fstat' }, h('span', { class: 'add', text: `+${f.added}` }), ' ', h('span', { class: 'del', text: `−${f.removed}` }), h('span', { class: 'muted', text: ` · ${ago(now - f.at)}` }))))))));
  }

  const ago = (/** @type {number} */ ms) => (ms < 45000 ? 'just now' : `${P.span(ms)} ago`);

  /** @param {any} v */
  function drawPlan(v) {
    planSec.replaceChildren(v.planText
      ? SB.renderMarkdownInto(h('div', { class: 'msg assistant pd-written' }), v.planText)
      : h('p', { class: 'muted', text: "Claude hasn't written a plan in this conversation. When it plans first (plan mode), its whole plan shows here." }));
  }

  /** @param {any} v @param {number} now */
  function drawHistory(v, now) {
    historySec.replaceChildren(...(v.versions.length ? [...v.versions].reverse().map((/** @type {any} */ x, /** @type {number} */ i) => h('div', { class: `pd-ver${i === 0 ? ' now' : ''}` },
      h('p', null, h('b', { text: `v${x.n}` }), h('span', { class: 'muted', text: ` · ${x.reason} · ${ago(now - x.at)} · ${x.titles.length} step${x.titles.length === 1 ? '' : 's'}` })),
      x.added.map((/** @type {string} */ t) => h('p', { class: 'add small', text: `+ ${t}` })),
      x.removed.map((/** @type {string} */ t) => h('p', { class: 'del small', text: `− ${t}` }))))
      : [h('p', { class: 'muted', text: 'No versions yet.' })]));
  }

  /** @param {any} mine */
  function drawNotes(mine) {
    const id = SB.activeTab()?.id || null;
    // Another conversation's notes are put in at once; this one's only while you're not typing.
    if (id !== notesFor || (document.activeElement !== notesEl && !saving)) notesEl.value = mine.notes;
    notesFor = id;
    shareEl.checked = mine.share;
    shareHint.textContent = mine.share ? 'Claude reads them with your next message after each change.' : 'Only you see them.';
  }

  async function copy() {
    const tab = SB.activeTab();
    if (!tab) return;
    try {
      await navigator.clipboard.writeText(P.markdown(viewOf(tab)));
      SB.toast('The plan is on the clipboard, as Markdown.');
    } catch {
      SB.toast("Couldn't copy the plan.");
    }
  }

  // ------------------------------------------------------------ the drawer

  // The running step's clock and a question's wait, kept current; nothing else changes on its own.
  function tick() {
    if (document.hidden || (sub !== 'steps' && sub !== 'asks')) return;
    const tab = SB.activeTab();
    const v = tab && viewOf(tab);
    if (v && (v.steps.some((/** @type {any} */ s) => s.status === 'active') || P.progress(v).waiting)) paint();
  }

  SB.drawerTab('plan', {
    show({ focus = false } = {}) {
      shown = true;
      dock.hidden = false;
      paint();
      ticker ??= setInterval(tick, TICK_MS);
      if (focus) /** @type {HTMLElement | undefined} */ (subBtns.find(b => b.dataset.sub === sub))?.focus();
    },
    hide() {
      shown = false;
      dock.hidden = true;
      if (ticker) { clearInterval(ticker); ticker = null; }
    },
  });
  badge();
})();
