/* Shellby panel — New conversation with… (main's harness/).
 *
 * The ▾ beside + in the tab strip (and a right-click on +): a fresh
 * conversation on Claude Code or on another agent's CLI, Codex, Gemini CLI
 * or OpenCode. One that isn't installed says so, and pressing it copies its
 * install command, with how to sign in after. What's installed is read again
 * each time the menu opens, so one you've just installed shows up. */
'use strict';
(function () {
  const { h, api, $ } = SB;
  const menu = $('agentMenu');
  const btn = $('newAgentBtn');

  const item = (icon, title, sub, run, extra = {}) => h('button', {
    type: 'button', role: 'menuitem', class: 'menu-item', ...extra,
    onclick: () => { SB.closeMenus(); run(); },
  },
  h('span', { class: 'mi-check', 'aria-hidden': 'true', text: icon }),
  h('span', {}, h('div', { class: 'mi-title', text: title }), h('div', { class: 'mi-sub', text: sub })));

  /** @param {{ id: string, name: string, install: string, signIn: string, installed: boolean }} hn */
  function harnessItem(hn) {
    if (hn.installed) return item('🔌', hn.name, 'Runs on its own CLI, signed in as you are there', () => SB.newTabOn(hn));
    return item('⬇', `${hn.name} (not installed)`, hn.install, async () => {
      await api.copyText(hn.install);
      SB.toast(`Install command copied. Run it in a terminal, then: ${hn.signIn}`, { ms: 9000 });
    }, { class: 'menu-item agent-missing', title: `Copy: ${hn.install}` });
  }

  function build() {
    const list = Array.isArray(SB.harnesses) ? SB.harnesses : [];
    return [
      item('🦀', 'Claude Code', 'Shellby\'s own (Ctrl+T)', () => SB.newTab()),
      ...list.map(harnessItem),
    ];
  }

  let opening = false;
  SB.openAgentMenu = async (anchor = btn) => {
    if (!menu.hidden) { SB.closeMenus(); return; }
    if (opening) return; // a second click while the list is read
    opening = true;
    try { await SB.refreshHarnesses?.(); } finally { opening = false; }
    SB.openMenu(menu, anchor, build);
  };

  btn.addEventListener('click', () => SB.openAgentMenu(btn));
  $('newTabBtn').addEventListener('contextmenu', e => {
    e.preventDefault();
    SB.openAgentMenu(btn);
  });
})();
