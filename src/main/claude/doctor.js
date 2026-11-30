// "Check the connection": the API connectivity section of `claude doctor`
// (Claude Code 2.1.331 and later), read into lines the panel can show. It
// looks like:
//
//   API connectivity
//   - API (api.anthropic.com): answered HTTP 200 in 94 ms
//   - Sign-in (platform.claude.com): answered HTTP 200 in 124 ms
//   - ANTHROPIC_BASE_URL: not set · NODE_EXTRA_CA_CERTS: not set · …
//
// Pure: text in, answer out (ipc/panel.js runs the command). See
// test/claude-doctor.test.js.

const MAX_LINES = 6;
const MAX_LINE = 200;

// A line that says a host answered, and with what. A 2xx or 4xx is an answer
// (a 401 still means the service was reached); 407 and 5xx come from a proxy
// or an outage, and anything without "answered HTTP" is an error or a skip.
const ANSWERED = /answered HTTP (\d{3})/i;

/**
 * @param {unknown} raw what `claude doctor` printed
 * @returns {{ found: boolean, ok: boolean, lines: string[] }}
 *   found: the section was there (an older Claude Code has none)
 *   ok:    every host it tried answered with something other than 407 or 5xx
 */
function connectivityOf(raw) {
  const lines = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(l => /^\s*API connectivity\s*$/i.test(l));
  if (start < 0) return { found: false, ok: false, lines: [] };
  const items = [];
  for (const l of lines.slice(start + 1)) {
    const m = /^\s*[-•*]\s+(.*\S)\s*$/.exec(l);
    if (!m) break;
    items.push(m[1].length > MAX_LINE ? `${m[1].slice(0, MAX_LINE - 1)}…` : m[1]);
  }
  const hosts = items.filter(i => /^[^:]+\([^)]+\):/.test(i));
  const ok = hosts.length > 0 && hosts.every(i => {
    const code = Number(ANSWERED.exec(i)?.[1]);
    return code > 0 && code !== 407 && code < 500;
  });
  return { found: true, ok, lines: items.slice(0, MAX_LINES) };
}

module.exports = { connectivityOf };
