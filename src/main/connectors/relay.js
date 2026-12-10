// The connectors gateway for a conversation on another computer, with its key
// kept on this PC.
//
// The gateway's key (connectors/gateway.js) never goes over ssh. Instead, a
// conversation there gets an http MCP server at http://127.0.0.1:<port>/<token>
// on *that* computer, which ssh carries back here (-R, session/index.js) to this
// relay, listening on this PC's loopback only. The relay checks the token, adds
// the gateway's own headers and passes the request on to the gateway's URL,
// streaming both ways (MCP over HTTP answers with server-sent events).
//
// One token per conversation's process, forgotten when it ends, so a port left
// open over there, or another account on that computer reaching it, gets nothing.

const http = require('http');
const https = require('https');
const crypto = require('crypto');

const TOKEN_RE = /^\/([A-Za-z0-9_-]{32,64})(?:[/?]|$)/;
// Hop-by-hop headers, and the ones the relay sets itself.
const DROP = new Set(['host', 'connection', 'keep-alive', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'authorization', 'cookie']);

/**
 * @param {{ request?: typeof https.request, httpRequest?: typeof http.request, log?: (m: string) => void }} [deps]
 */
function createRelay({ request = https.request, httpRequest = http.request, log = () => {} } = {}) {
  /** @type {Map<string, { url: string, headers: Record<string, string> }>} */
  const routes = new Map();
  /** @type {http.Server | null} */
  let server = null;
  let port = /** @type {number | null} */ (null);

  function handle(req, res) {
    const m = TOKEN_RE.exec(req.url || '');
    const route = m ? routes.get(m[1]) : null;
    if (!route) { res.writeHead(404).end(); return; }
    const target = new URL(route.url);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !DROP.has(k.toLowerCase())));
    const send = target.protocol === 'https:' ? request : httpRequest;
    const out = send(target, { method: req.method, headers: { ...headers, ...route.headers, host: target.host } }, up => {
      res.writeHead(up.statusCode || 502, Object.fromEntries(Object.entries(up.headers).filter(([k]) => !DROP.has(k.toLowerCase()))));
      up.pipe(res);
    });
    out.on('error', err => {
      log(`connectors relay: ${err.message}`);
      if (!res.headersSent) res.writeHead(502).end(); else res.destroy();
    });
    req.pipe(out);
    res.on('close', () => out.destroy());
  }

  /** Starts listening on this PC's loopback, once. -> Promise<port | null> */
  function start() {
    if (server) return Promise.resolve(port);
    const s = http.createServer(handle);
    server = s;
    return new Promise(resolve => {
      s.once('error', err => { log(`connectors relay: ${err.message}`); if (server === s) server = null; resolve(null); });
      // Never what keeps Shellby (or a test) running.
      s.unref();
      s.listen(0, '127.0.0.1', () => { const a = s.address(); port = a && typeof a === 'object' ? a.port : null; resolve(port); });
    });
  }

  /**
   * A route for one conversation's process to the gateway in `servers`
   * (gateway.claudeServers' shape). -> { token, servers(remotePort), close } | null
   * while the relay isn't listening yet, or there's nothing to carry.
   * @param {Record<string, { type?: string, url?: string, headers?: Record<string, string> }> | null} servers
   */
  function open(servers) {
    if (!port || !servers) return null;
    const entries = Object.entries(servers).filter(([, s]) => s?.type === 'http' && typeof s.url === 'string' && /^https?:/.test(s.url));
    if (!entries.length) return null;
    const tokens = entries.map(([name, s]) => {
      const token = crypto.randomBytes(24).toString('base64url');
      routes.set(token, { url: String(s.url), headers: { ...(s.headers || {}) } });
      return [name, token];
    });
    return {
      /** The same servers as seen from over there, through ssh's forward to this relay. */
      servers: remotePort => Object.fromEntries(tokens.map(([name, token]) => [name, { type: 'http', url: `http://127.0.0.1:${remotePort}/${token}` }])),
      close: () => { for (const [, token] of tokens) routes.delete(token); },
    };
  }

  function close() { server?.close(); server = null; port = null; routes.clear(); }

  return { start, open, close, port: () => port, size: () => routes.size };
}

// What ssh says once the other computer has given it a port for -R 0:...
// ("Allocated port 41234 for remote forward to 127.0.0.1:5555"): the only port
// the config ever names, so it's one nobody else there was listening on.
// A line of its own, and the first one wins: ssh asks for its forwards before the
// conversation's command starts there, so its answer comes before anything the
// other computer itself could print.
const FORWARD_PORT = /(?:^|\n)Allocated port (\d{1,5}) for remote forward/;
// ssh's word that the other computer said no (AllowTcpForwarding no, say).
const FORWARD_REFUSED = /(?:^|\n)(?:Warning: )?remote port forwarding failed/i;
// Both, as whole lines, to keep out of what an error message shows.
const FORWARD_LINES = /^(?:Allocated port \d+ for remote forward|(?:Warning: )?remote port forwarding failed)[^\n]*\n?/gim;
// How long a chat waits for that before it starts without its connectors (a
// passphrase asked for in the panel comes first).
const FORWARD_WAIT_MS = 5 * 60 * 1000;

// Shellby's one relay.
const relay = createRelay();

module.exports = { createRelay, relay, FORWARD_PORT, FORWARD_REFUSED, FORWARD_LINES, FORWARD_WAIT_MS };
