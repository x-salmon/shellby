// Main asks, once the panel has been put away a while and grown big, whether
// the page may be loaded again (src/main/panel-tidy.js). Conversations live in
// main and come back; what lives only here would not, so the answer is yes only
// when there's none of it: on the chat screen, and in every tab no draft, no
// attachment, nothing queued, running or asking, and no text field on show
// that's been changed (a line comment half written, a summary being edited).
// Unread marks are main's (manager.markRead) and come back with the tabs. What
// does go is cosmetic: each feed's scroll, the suggestion under the box.
// whatsKept() is pure and works in Node too (test/panel-tidy.test.js).
(function (root) {
  /**
   * @typedef {{ busy?: boolean, draft?: string, attachments?: unknown[], queue?: unknown[], asks?: { size: number },
   *   pending?: number, compacting?: unknown }} TabLike
   */

  /**
   * What loading the page again would lose: null when nothing.
   * @param {{ view: string, input: string, tabs: Iterable<TabLike>, fields?: Iterable<{ value: string, defaultValue: string }> }} s
   *   fields: the other text fields on show, as they are and as they began
   * @returns {string | null}
   */
  function whatsKept({ view, input, tabs, fields = [] }) {
    if (view !== 'chat') return 'another screen is open';
    if (String(input || '').trim()) return 'a message is being written';
    for (const f of fields) if (String(f.value ?? '') !== String(f.defaultValue ?? '')) return 'something is being edited';
    for (const t of tabs) {
      if (t.busy || t.compacting || (t.pending || 0) > 0) return 'a conversation is running';
      if ((t.queue || []).length) return 'a message is queued';
      if (String(t.draft || '').trim() || (t.attachments || []).length) return 'a conversation has a draft';
      if ((t.asks?.size || 0) > 0) return 'a question is waiting';
    }
    return null;
  }

  const api = { whatsKept };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.ShellbyTidy = api;

  const SB = /** @type {any} */ (root).SB;
  const storage = () => /** @type {Storage} */ (/** @type {any} */ (root).sessionStorage);
  if (!SB?.api?.onTidyAsk) return;

  // The conversation in front when it said yes, for the fresh page to go back to
  // (boot.js): left to itself it opens the newest. sessionStorage outlives a
  // reload of the same window and nothing else; read once, then gone.
  const FRONT_KEY = 'shellby:tidied-front';
  /** @type {string | null | undefined} */ let front;
  SB.tidiedFront = () => {
    if (front === undefined) {
      try { front = storage().getItem(FRONT_KEY); storage().removeItem(FRONT_KEY); } catch { front = null; }
    }
    return front;
  };
  SB.tidiedFront(); // take it now, so a later reload of another kind never finds it
  // Said yes, then opened before main reloaded: no reload is coming, so nothing to go back to.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    try { storage().removeItem(FRONT_KEY); } catch { /* storage refused: nothing was kept */ }
  });

  /** Text fields other than the box, on show (a hidden screen's are display: none). */
  const shownFields = () => [...document.querySelectorAll('textarea, input:not([type]), input[type="text"], input[type="search"]')]
    .map(el => /** @type {HTMLInputElement} */ (el))
    .filter(el => el.id !== 'input' && el.offsetParent !== null);
  // Opened since it asked? Main checks that again before it reloads (panel-tidy.js agreed).
  SB.api.onTidyAsk(() => {
    const kept = whatsKept({ view: SB.state.view, input: SB.$('input')?.value || '', tabs: SB.state.tabs.values(), fields: shownFields() });
    if (kept) return;
    try {
      if (SB.state.activeTab) storage().setItem(FRONT_KEY, SB.state.activeTab);
    } catch { /* storage refused: the fresh page opens the newest conversation, as after a restart */ }
    SB.api.tidyPanel();
  });
})(typeof window !== 'undefined' ? window : globalThis);
