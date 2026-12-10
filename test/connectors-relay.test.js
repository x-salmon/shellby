// The connectors relay (connectors/relay.js): a conversation on another
// computer reaches the gateway through ssh's forward to this relay, which adds
// the gateway's key here. A local http server stands in for the gateway.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createRelay, FORWARD_PORT } = require('../src/main/connectors/relay');

function gatewayServer() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: one\n\n');
      setTimeout(() => res.end('data: two\n\n'), 20);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}/mcp?k=secret-in-url` })));
}

function post(port, pathname, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('a conversation\'s route reaches the gateway with the key added here, and streams back', async () => {
  const gw = await gatewayServer();
  const relay = createRelay();
  try {
    const port = await relay.start();
    assert.ok(port);
    const route = relay.open({ 'shellby-connectors': { type: 'http', url: gw.url, headers: { 'x-api-key': 'the-key' } } });
    const there = route.servers(45678)['shellby-connectors'];
    // What goes over ssh: no key, no gateway URL.
    assert.equal(there.type, 'http');
    assert.match(there.url, /^http:\/\/127\.0\.0\.1:45678\/[A-Za-z0-9_-]{32,64}$/);
    assert.ok(!JSON.stringify(there).includes('the-key') && !JSON.stringify(there).includes('secret-in-url'));
    const token = there.url.split('/').pop();
    const r = await post(port, `/${token}`, '{"jsonrpc":"2.0"}', { authorization: 'Bearer from-there' });
    assert.equal(r.status, 200);
    assert.equal(r.text, 'data: one\n\ndata: two\n\n');
    assert.equal(gw.seen[0].url, '/mcp?k=secret-in-url');
    assert.equal(gw.seen[0].headers['x-api-key'], 'the-key');
    assert.equal(gw.seen[0].headers.authorization, undefined, 'never whatever the other end sent');
    assert.equal(gw.seen[0].body, '{"jsonrpc":"2.0"}');
    // Once its process has ended, its token is worth nothing.
    route.close();
    assert.equal((await post(port, `/${token}`, '{}')).status, 404);
  } finally { relay.close(); gw.server.close(); }
});

test('no token, a wrong one, or nothing to carry: nothing reaches the gateway', async () => {
  const gw = await gatewayServer();
  const relay = createRelay();
  try {
    const port = await relay.start();
    relay.open({ s: { type: 'http', url: gw.url } });
    assert.equal((await post(port, '/', '{}')).status, 404);
    assert.equal((await post(port, `/${'x'.repeat(40)}`, '{}')).status, 404);
    assert.equal(gw.seen.length, 0);
    assert.equal(relay.open(null), null);
    assert.equal(relay.open({ s: { type: 'stdio', url: 'file:///x' } }), null);
  } finally { relay.close(); gw.server.close(); }
});

test('not listening yet: no route, so the conversation simply starts without its connectors', () => {
  assert.equal(createRelay().open({ s: { type: 'http', url: 'https://example.com/mcp' } }), null);
});

test('the port is the one ssh says it was given over there, and nothing else', () => {
  assert.equal(FORWARD_PORT.exec('Allocated port 41234 for remote forward to 127.0.0.1:5555\r\n')[1], '41234');
  assert.equal(FORWARD_PORT.exec('Warning: remote port forwarding failed for listen port 41234'), null);
});
