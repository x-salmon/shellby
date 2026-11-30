// Listening ports and the processes behind them on Linux, from /proc: what
// netstat and PowerShell's Get-NetTCPConnection tell the dev-server doctor and
// discovery on Windows. Nothing to install and nothing to spawn. A socket's
// owner is found by its inode among /proc/<pid>/fd, which only your own
// processes let you read: the ones a dev server of yours runs as.
'use strict';

const fs = require('fs');

const LISTEN = '0A';
const MAX_PIDS = 4000;

/** /proc/net/tcp(6) text -> [{ address, port, inode }] for each listening socket. Pure. */
function parseProcNet(text, v6 = false) {
  const out = [];
  for (const line of String(text || '').split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10 || cols[3] !== LISTEN) continue;
    const [hex, portHex] = cols[1].split(':');
    const port = parseInt(portHex, 16);
    const inode = Number(cols[9]);
    if (!port || !inode) continue;
    out.push({ address: addressOf(hex, v6), port, inode });
  }
  return out;
}

/** /proc's hex address (little-endian words) -> '127.0.0.1', '0.0.0.0', '::'. Pure. */
function addressOf(hex, v6) {
  if (!v6) return Buffer.from(hex, 'hex').reverse().join('.');
  if (/^0+$/.test(hex)) return '::';
  if (hex === '00000000000000000000000001000000') return '::1';
  return hex;
}

const readText = p => fs.readFileSync(p, 'utf8');

/** Every listening TCP socket. -> [{ address, port, inode }] */
function sockets(read = readText) {
  const all = [];
  /** @type {Array<[string, boolean]>} */
  const files = [['/proc/net/tcp', false], ['/proc/net/tcp6', true]];
  for (const [file, v6] of files) {
    try { all.push(...parseProcNet(read(file), v6)); } catch { /* no IPv6 here */ }
  }
  return all;
}

/** Socket inode -> pid, for every process of yours that has one open. */
function inodeOwners({ readdir = p => fs.readdirSync(p), readlink = p => fs.readlinkSync(p) } = {}) {
  const owners = new Map();
  /** @type {string[]} */
  let pids;
  try { pids = readdir('/proc').filter(n => /^\d+$/.test(n)).slice(0, MAX_PIDS); } catch { return owners; }
  for (const pid of pids) {
    let fds;
    try { fds = readdir(`/proc/${pid}/fd`); } catch { continue; } // someone else's
    for (const fd of fds) {
      let target;
      try { target = readlink(`/proc/${pid}/fd/${fd}`); } catch { continue; }
      const m = /^socket:\[(\d+)\]$/.exec(target);
      if (m) owners.set(Number(m[1]), Number(pid));
    }
  }
  return owners;
}

/** [{ address, port, pid }] for each listening socket whose owner can be found. */
function listeners(io = {}) {
  const owners = inodeOwners(io);
  return sockets(io.read).map(s => ({ address: s.address, port: s.port, pid: owners.get(s.inode) || 0 })).filter(l => l.pid);
}

/** The pids listening on `port`. */
const pidsOnPort = (port, io = {}) => [...new Set(listeners(io).filter(l => l.port === port).map(l => l.pid))];

/** A process as PowerShell's Win32_Process names it: { ProcessId, ParentProcessId, Name, CommandLine }, or null. */
function processOf(pid, read = readText) {
  try {
    const stat = read(`/proc/${pid}/stat`);
    const close = stat.lastIndexOf(')');
    const name = stat.slice(stat.indexOf('(') + 1, close);
    const parent = Number(stat.slice(close + 2).split(' ')[1]);
    let cmd = '';
    try { cmd = read(`/proc/${pid}/cmdline`).replace(/\0+$/, '').split('\0').join(' '); } catch { /* gone or not ours */ }
    return { ProcessId: pid, ParentProcessId: parent, Name: name, CommandLine: cmd };
  } catch { return null; }
}

/**
 * The listing discover.js reads, as the Windows reader's JSON: every listening
 * socket of yours, and each of their processes with its parents.
 */
function listing(io = {}) {
  const listen = listeners(io);
  const procs = new Map();
  for (const l of listen) {
    // The process and its parents (npm -> sh -> node): discover follows the chain to the script.
    for (let pid = l.pid, depth = 0; pid > 1 && depth < 8 && !procs.has(pid); depth++) {
      const p = processOf(pid, io.read);
      if (!p) break;
      procs.set(pid, p);
      pid = p.ParentProcessId;
    }
  }
  return JSON.stringify({
    listen: listen.map(l => ({ LocalAddress: l.address, LocalPort: l.port, OwningProcess: l.pid })),
    procs: [...procs.values()],
  });
}

module.exports = { parseProcNet, addressOf, sockets, inodeOwners, listeners, pidsOnPort, processOf, listing };
