// One command from a fresh clone to a running dev crab:
//
//   npm install
//   npm run setup        checks Node, fetches Electron if npm skipped it, builds panel.html
//   npm run dev:crab     a dev Shellby beside any installed one, on the fake Claude CLI
//
// Safe to run again: each step skips itself when there's nothing to do.
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const MIN_NODE = 22;
const electron = require('electron') /* its binary, on any platform */;

function step(name, fn) {
  process.stdout.write(`- ${name}... `);
  console.log(fn());
}

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

const major = Number(process.versions.node.split('.')[0]);
if (major < MIN_NODE) fail(`Shellby needs Node ${MIN_NODE} or newer (this is ${process.versions.node}).`);
if (!['win32', 'darwin', 'linux'].includes(process.platform)) fail('Shellby runs on Windows, macOS and Linux. npm test works elsewhere, but the app does not.');
if (!fs.existsSync(path.join(ROOT, 'node_modules', 'electron'))) fail('Run npm install first.');

step('Electron binary', () => {
  if (fs.existsSync(electron)) return 'already there';
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'electron', 'install.js')], { cwd: ROOT, stdio: 'inherit' });
  if (!fs.existsSync(electron)) fail('Electron still missing. Try: node node_modules/electron/install.js');
  return 'downloaded';
});

step('panel.html', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'panel-html.js')], { cwd: ROOT, stdio: 'pipe' });
  return 'built';
});

// Linux: what stops a dev run before it draws anything. Warnings only: CI and
// headless boxes (npm test) need none of it.
function linuxHints() {
  const hints = [];
  if (!process.env.DISPLAY) {
    hints.push('No X display (DISPLAY is unset). Shellby is an X11 app on Linux: run it from a desktop session (XWayland counts), or under xvfb-run for e2e.');
  }
  // Ubuntu 24.04+ stops unprivileged user namespaces, which Electron's sandbox needs unless
  // its chrome-sandbox helper is setuid root. Without either, Electron exits at once.
  let restricted = false;
  try { restricted = fs.readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'; } catch { /* not AppArmor */ }
  const helper = path.join(path.dirname(electron), 'chrome-sandbox');
  let suid = false;
  try { const st = fs.statSync(helper); suid = st.uid === 0 && (st.mode & 0o4000) !== 0; } catch { /* no binary yet */ }
  if (restricted && !suid) {
    hints.push(`This system blocks the user namespaces Electron's sandbox uses. Give the dev copy's helper what it needs:\n    sudo chown root:root ${helper} && sudo chmod 4755 ${helper}`);
  }
  return hints;
}

if (process.platform === 'linux') {
  for (const h of linuxHints()) console.log(`\nNote: ${h}`);
}

console.log(`
Ready. Next:
  npm run dev:crab     run a dev crab (fake Claude CLI, own profile, own hook port)
  npm test             the unit tests (no Electron needed)
  npm run lint && npm run typecheck
More in docs/DEVELOPMENT.md.`);
