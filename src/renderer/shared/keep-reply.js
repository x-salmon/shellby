// Whether a reply in a chat is worth keeping as a page (pages/kit.js
// fromMarkdown turns it into one): it has a table, a task list, or enough
// headings and list items to be a document rather than a chat line. The feed
// asks this before it offers Keep as a page; main asks it again. Pure.
// Works in the browser and in Node (for tests).
(function (root) {
  const MIN_CHARS = 200;
  const MIN_DOC_CHARS = 400;
  const TASK_RE = /^\s*[-*+]\s+\[( |x|X)\]\s+\S/;
  const RULE_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  /** A Markdown table outside code: a line with | over a --- rule. */
  function hasTable(lines) {
    let inCode = false;
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\s*(```|~~~)/.test(lines[i])) { inCode = !inCode; continue; }
      if (!inCode && lines[i].includes('|') && RULE_RE.test(lines[i + 1])) return true;
    }
    return false;
  }

  /** @param {string} markdown */
  function keepable(markdown) {
    const text = String(markdown || '');
    if (text.length < MIN_CHARS) return false;
    const lines = text.split('\n');
    if (hasTable(lines)) return true;
    if (lines.filter(l => TASK_RE.test(l)).length >= 2) return true;
    const structure = lines.filter(l => /^#{1,6}\s/.test(l) || /^\s*([-*+]|\d+[.)])\s/.test(l)).length;
    return structure >= 3 && text.length >= MIN_DOC_CHARS;
  }

  const api = { keepable, hasTable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShellbyKeepReply = api;
})(typeof window !== 'undefined' ? window : globalThis);
