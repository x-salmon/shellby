/* Shellby panel — tools beside the chat: a pane that shows something other
   than a conversation (shared/panes.js says which tab ids are tools). The one
   kind so far is a dev server's log ('server:srv-…'), opened from its card on
   the Project page: the log as it grows, the server's state, Restart, Stop and
   Open, and, once it has crashed, the way to its card, where the approval
   sheet is still the only way its error goes to Claude (projects-servers.js).
   tab-panes.js asks here for a tool's element and title; a tool isn't in
   state.tabs and the box never goes to its pane. */
'use strict';
(function () {
  const { h, api, state } = SB;
  const P = SB.panes;
  const L = window.ShellbyProjectsLogic;
  const LOG_REFRESH_MS = 1500; // a running server's log is read again this often while its pane is open

  const mounted = new Map(); // toolId -> { el, title, draw, destroy }
  /** @type {any[]} */
  let servers = []; // main's dev servers (projects/servers.js)

  const serverOf = toolId => servers.find(s => s.id === P.toolOf(toolId)?.target) || null;
  const nameOf = s => (s.kind === 'install' ? `${s.manager || 'npm'} install` : `${s.manager} run ${s.script}`);

  // ------------------------------------------------------------ a server's log

  function serverTool(toolId) {
    const status = h('span', { class: 'tp-status', role: 'status' });
    const dot = h('span', { class: 'pj-dot', 'aria-hidden': 'true' });
    const name = h('code', { class: 'tp-name' });
    const actions = h('div', { class: 'row wrap tp-actions' });
    const pre = h('pre', { class: 'pj-log tp-log', tabindex: '0' });
    const el = h('div', { class: 'tool-pane', dataset: { tool: toolId } },
      h('div', { class: 'tp-head' }, dot, name, status), actions, pre);
    let lastRead = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {string | null} */
    let readFor = null; // the status of a stopped server whose log has been read: it won't change

    const act = (text, fn, cls = 'btn ghost slim-btn') => h('button', { type: 'button', class: cls, text, onclick: fn });
    const run = async (method, id) => {
      const r = await api[method](id);
      if (r && r.ok === false && r.error) SB.toast(r.error);
    };

    // At the end it stays at the end as lines come in; scrolled up, it stays put.
    async function readLog(id) {
      lastRead = Date.now();
      const l = await api.serverLog(id).catch(() => null);
      if (!l || !el.isConnected) return;
      const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
      const errors = new Set(l.errors);
      pre.replaceChildren(...(l.lines.length ? l.lines.map((line, i) => h('span', { class: errors.has(i) ? 'err' : null, text: `${line}\n` })) : [h('span', { class: 'muted', text: 'Nothing printed yet.' })]));
      if (atEnd) pre.scrollTop = pre.scrollHeight;
      // Main says when a server's state changes, not when it prints: while it runs, look again.
      const s = serverOf(toolId);
      if (s && L.isLive(s) && mounted.has(toolId)) pullLog(s.id);
    }

    // One read at a time, at most every LOG_REFRESH_MS, however often the servers change.
    function pullLog(id) {
      if (timer) return;
      timer = setTimeout(() => { timer = null; readLog(id); }, Math.max(0, lastRead + LOG_REFRESH_MS - Date.now()));
    }

    function draw() {
      const s = serverOf(toolId);
      if (!s) {
        dot.className = 'pj-dot off';
        status.textContent = 'Stopped';
        actions.replaceChildren(act('Close', () => close(toolId)));
        return;
      }
      const live = L.isLive(s);
      const crashed = s.status === 'crashed' || s.status === 'failed';
      dot.className = `pj-dot ${s.status}`;
      name.textContent = nameOf(s);
      status.textContent = L.statusText(s, SB.relTime);
      pre.setAttribute('aria-label', `Output of ${s.script || 'the install'}`);
      actions.replaceChildren(...[
        s.status === 'up' && s.url && act('Open', () => api.openServer(s.id), 'btn slim-btn'),
        s.kind === 'server' && (live || crashed) && act('Restart', () => run('restartServer', s.id), crashed ? 'btn primary slim-btn' : undefined),
        live && act('Stop', () => run('stopServer', s.id)),
        crashed && s.canFix && act('Ask Claude to fix it…', () => { SB.setView('projects'); SB.pj.showServer(s.id); }, 'btn slim-btn'),
        act('Open the log file', () => api.openServerLog(s.id), 'link-btn small'),
      ].filter(Boolean));
      if (!live && readFor === s.status) return;
      readFor = live ? null : s.status;
      pullLog(s.id);
    }

    return {
      el, draw,
      title: () => { const s = serverOf(toolId); return s ? nameOf(s) : 'Server log'; },
      destroy: () => { if (timer) clearTimeout(timer); el.remove(); },
    };
  }

  // ------------------------------------------------------------ a page

  // Page panes open now, each told when its page changes: one listener for all
  // of them, since onChanged can't be taken back.
  /** @type {Set<{ changed: (ev: any) => void }>} */
  const livePages = new Set();
  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    api.pages.onChanged(ev => { for (const t of [...livePages]) t.changed(ev); });
  }

  // The same page host the Pages screen uses (pages-host.js), in a pane.
  function pageTool(toolId) {
    const id = P.toolOf(toolId)?.target;
    let moved = false; // the draft was saved and this pane handed over to the page's
    const moveTo = newId => { if (moved || newId === id) return; moved = true; close(toolId); openPage(newId); };
    const host = SB.pageHost.create({
      pane: true,
      onBack: () => close(toolId),
      onSaved: moveTo,
      onMenu: (anchor, v) => SB.openMenu(SB.$('pagesMenu'), anchor, () => [
        SB.menuItem('Open full size', () => SB.openPage?.(v.id)),
        v.draft ? null : SB.menuItem('Change with Claude', () => api.pages.change(v.id, {})),
        SB.menuItem('Reload it', () => host.reload()),
        SB.menuItem('Close', () => close(toolId)),
      ].filter(Boolean)),
    });
    host.el.classList.add('tool-pane');
    host.show(id);
    let title = 'Page';
    const retitle = () => api.pages.view(id).then(v => { const t = v?.name || 'Page'; if (t !== title) { title = t; SB.renderTabStrip(); } }, () => {});
    retitle();
    const tool = {
      el: host.el, draw: () => {}, title: () => title,
      // Closing the pane: what was written while you watched it isn't new (wiring/pages.js opened).
      destroy: () => { livePages.delete(tool); host.close(); if (id && !moved && !/^draft-/.test(id)) api.pages.opened(id).catch(() => {}); },
      /** Saved from anywhere, renamed, turned off, a new version: the pane follows. Data goes to the frame by itself (pages-bridge.js). */
      changed: ev => {
        if (!ev || ['data', 'refused', 'ask', 'seen', 'notify'].includes(ev.kind)) return;
        if (ev.kind === 'saved' && ev.draft === id) { moveTo(ev.id); return; }
        if (ev.id !== id && ev.id !== null) return;
        if (ev.kind === 'removed') { close(toolId); return; }
        host.refresh();
        retitle();
      },
    };
    livePages.add(tool);
    listen();
    return tool;
  }

  const KINDS = { server: serverTool, page: pageTool };

  // ------------------------------------------------------------ opening and closing

  function elOf(toolId) {
    let t = mounted.get(toolId);
    if (!t) {
      const make = KINDS[P.toolOf(toolId)?.kind];
      if (!make) return null;
      t = make(toolId);
      mounted.set(toolId, t);
      t.draw();
    }
    return t.el;
  }

  // Beside the focused pane, growing the window if it needs to (as Split does).
  async function openServer(serverId) {
    const toolId = `server:${serverId}`;
    if (!P.isTool(toolId)) return false;
    servers = (await api.getServers().catch(() => null))?.servers || servers;
    SB.setView('chat');
    SB.unzoom();
    const next = P.openTool(state.grid, toolId, SB.focusedPane());
    if (next === state.grid && !P.paneWith(state.grid, toolId)) { SB.toast(SB.NO_ROOM); return false; }
    const room = SB.roomFor(next);
    if (!room.ok) { SB.toast(SB.NO_ROOM); return false; }
    if (room.want) await api.fitPanel(room.want);
    const grid = P.openTool(state.grid, toolId, SB.focusedPane());
    state.paneSizes = room.space ? SB.atLeastMin(grid, P.fitSizes(grid, state.paneSizes), room.space) : P.fitSizes(grid, state.paneSizes);
    state.grid = grid;
    SB.renderPanes();
    SB.renderTabStrip();
    return true;
  }

  /** A page beside the focused conversation, as Split does for a server's log. */
  async function openPage(pageId) {
    const toolId = `page:${pageId}`;
    if (!P.isTool(toolId)) return false;
    if (P.paneWith(state.grid, toolId)) { SB.setView('chat'); return true; }
    SB.setView('chat');
    SB.unzoom();
    const next = P.openTool(state.grid, toolId, SB.focusedPane());
    if (next === state.grid && !P.paneWith(state.grid, toolId)) { SB.toast(SB.NO_ROOM); return false; }
    const room = SB.roomFor(next);
    if (!room.ok) { SB.toast(SB.NO_ROOM); return false; }
    if (room.want) await api.fitPanel(room.want);
    const grid = P.openTool(state.grid, toolId, SB.focusedPane());
    state.paneSizes = room.space ? SB.atLeastMin(grid, P.fitSizes(grid, state.paneSizes), room.space) : P.fitSizes(grid, state.paneSizes);
    state.grid = grid;
    SB.renderPanes();
    SB.renderTabStrip();
    return true;
  }

  // A draft Claude just made opens beside the conversation that made it: now
  // if that's on screen, else when you next go to it (shown, below). The
  // Pages screen lists every draft too, should this one be closed or missed.
  const waiting = new Map(); // tabId -> the draft made while it was out of sight
  api.pages.onChanged(ev => {
    if (ev?.kind === 'saved' || ev?.kind === 'removed') {
      for (const [tab, id] of waiting) if (id === ev.id || id === ev.draft) waiting.delete(tab);
    }
    if (ev?.kind !== 'draft' || !ev.tab) return;
    if (state.popped.has(ev.tab)) return; // its own window opens it
    if (state.activeTab === ev.tab || SB.isShown?.(ev.tab)) openPage(ev.id);
    else waiting.set(ev.tab, ev.id);
  });
  /** A conversation came on screen (tabs.js activate): its waiting draft opens beside it. */
  function shown(tabId) {
    const id = waiting.get(tabId);
    if (!id) return;
    waiting.delete(tabId);
    openPage(id);
  }

  function close(toolId) {
    if (!P.paneWith(state.grid, toolId)) return;
    state.grid = P.leave(state.grid, toolId);
    mounted.get(toolId)?.destroy();
    mounted.delete(toolId);
    SB.renderPanes();
    SB.renderTabStrip();
  }

  // Every tool no longer in a pane (`kept`: the ones still there) stops and goes.
  function prune(kept) {
    const keep = new Set(kept);
    for (const [id, t] of mounted) if (!keep.has(id)) { t.destroy(); mounted.delete(id); }
  }

  api.onServersChanged(v => {
    servers = v?.servers || [];
    for (const t of mounted.values()) t.draw();
    if (mounted.size) SB.renderTabStrip(); // the chips' names
  });
  api.getServers().then(v => { servers = v?.servers || []; for (const t of mounted.values()) t.draw(); }, () => {});

  SB.tools = {
    elOf,
    // Its pane's strip (tab-strip.js): its name, alone. The pane's x closes it.
    chip: toolId => h('span', { class: 'tool-chip', role: 'tab', 'aria-selected': 'true', text: mounted.get(toolId)?.title() || 'Tool' }),
    openServer,
    openPage,
    shown,
    close,
    prune,
  };
})();
