// Listening ports and their processes on Linux, from /proc (src/main/devservers/proc-ports.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const P = require('../src/main/devservers/proc-ports');
const discover = require('../src/main/devservers/discover');

const TCP = `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1 0000000000000000 100 0 0 10 0
   1: 0100007F:1F90 0100007F:D431 01 00000000:00000000 00:00000000 00000000  1000        0 4343 1 0000000000000000 20 4 30 10 -1
   2: 00000000:1538 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 5151 1 0000000000000000 100 0 0 10 0`;

test('parseProcNet keeps listening sockets only, with their port and address', () => {
  assert.deepEqual(P.parseProcNet(TCP), [
    { address: '127.0.0.1', port: 3000, inode: 4242 },
    { address: '0.0.0.0', port: 5432, inode: 5151 },
  ]);
  assert.equal(P.addressOf('00000000000000000000000000000000', true), '::');
  assert.equal(P.addressOf('00000000000000000000000001000000', true), '::1');
  assert.deepEqual(P.parseProcNet(''), []);
});

test('listeners pairs each socket with the process holding it, skipping ones it can\'t read', () => {
  const io = {
    read: p => (p === '/proc/net/tcp' ? TCP : ''),
    readdir: p => ({ '/proc': ['self', '77', '88'], '/proc/77/fd': ['0', '5'] })[p] || (() => { throw new Error('EACCES'); })(),
    readlink: p => ({ '/proc/77/fd/5': 'socket:[4242]', '/proc/77/fd/0': '/dev/null' })[p],
  };
  assert.deepEqual(P.listeners(io), [{ address: '127.0.0.1', port: 3000, pid: 77 }], 'the root-owned 5432 has no owner we can see');
  assert.deepEqual(P.pidsOnPort(3000, io), [77]);
  assert.deepEqual(P.pidsOnPort(5432, io), []);
});

test('a real listening socket of this process is found, with its command line', { skip: process.platform !== 'linux' && 'reads /proc' }, async () => {
  const srv = http.createServer();
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    assert.deepEqual(P.pidsOnPort(port), [process.pid]);
    const listing = JSON.parse(P.listing());
    assert.ok(listing.listen.some(l => l.LocalPort === port && l.OwningProcess === process.pid));
    assert.match(listing.procs.find(p => p.ProcessId === process.pid).Name, /node/);
  } finally { srv.close(); }
});

test('discovery takes a Linux "node" as the dev program Windows calls node.exe', () => {
  assert.ok(discover.DEV_PROGRAMS.has('node.exe'));
  const listing = JSON.stringify({
    listen: [{ LocalAddress: '127.0.0.1', LocalPort: 5173, OwningProcess: 200 }],
    procs: [{ ProcessId: 200, ParentProcessId: 1, Name: 'node', CommandLine: 'node /home/me/app/node_modules/.bin/vite' }],
  });
  const parsed = discover.parseListing(listing);
  assert.equal(parsed.procs.get(200).name, 'node');
});
