// Plans the checks a branch needs, from what it changed against a base.
//   node .claude/skills/shellby-check/affected.js [base]   (default: merge-base with main, plus uncommitted)
// Prints JSON: { files, panelHtml, plugin, e2e: [names], fullE2e, reasons }.
// The e2e picks are a heuristic: a check is picked when its name or its source
// mentions a changed file's stem. When too much changed to guess, fullE2e is true.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const SCRIPTS = path.join(ROOT, 'scripts');
const CI_MARK = /^\/\/ ci: \S/;
const FULL_E2E_STEMS = 12; // past this many changed source stems, run everything
const SHARED = /^(src\/main\/(main|ipc-args|ipc-guard|window|preload)|src\/preload\/|scripts\/lib\/|src\/renderer\/panel\/(panel|core))/;
const GENERIC = new Set(['index', 'util', 'utils', 'helpers', 'main', 'panel', 'style', 'styles', 'readme',
  'update', 'server', 'client', 'launch', 'extras', 'state', 'store', 'config', 'api', 'types', 'events']);

const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const base = process.argv[2] || git(['merge-base', 'HEAD', 'main']);
const files = [...new Set([
  ...git(['diff', '--name-only', base]).split('\n'),
  ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
].filter(Boolean))];

const suites = fs.readdirSync(SCRIPTS)
  .filter(f => f.endsWith('.js') && f !== 'e2e-ci.js')
  .filter(f => CI_MARK.test(fs.readFileSync(path.join(SCRIPTS, f), 'utf8').split('\n', 1)[0]))
  // Lines that require scripts/lib helpers are dropped: every check requires
  // ./lib/boot, which would match a changed src/renderer/panel/boot.js.
  .map(f => ({
    name: f.slice(0, -3),
    src: fs.readFileSync(path.join(SCRIPTS, f), 'utf8').split('\n').filter(l => !/require\('\.\/lib\//.test(l)).join('\n'),
  }));

const code = files.filter(f => /^(src|scripts|claude-plugin)\//.test(f) && !/\.md$/.test(f));
// scripts/lib is shared by every check: its stems say nothing, and SHARED forces fullE2e.
const stemSource = code.filter(f => !f.startsWith('scripts/lib/'));
const stems = [...new Set(stemSource.map(f => path.basename(f).replace(/\.[^.]+$/, '').toLowerCase()))]
  .filter(s => s.length > 2 && !GENERIC.has(s));
const reasons = {};
const picked = new Set();
for (const f of files) {
  if (/^scripts\/e2e-.*\.js$/.test(f) && suites.some(s => `scripts/${s.name}.js` === f)) {
    picked.add(path.basename(f, '.js')); reasons[path.basename(f, '.js')] = 'the check itself changed';
  }
}
for (const stem of stems) {
  const word = new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  for (const s of suites) {
    if (picked.has(s.name)) continue;
    if (s.name.includes(stem) || word.test(s.src)) { picked.add(s.name); reasons[s.name] = `mentions ${stem}`; }
  }
}
const sharedHit = code.some(f => SHARED.test(f));
const fullE2e = sharedHit || stems.length > FULL_E2E_STEMS || picked.size > suites.length / 2;

console.log(JSON.stringify({
  base,
  files,
  panelHtml: files.some(f => f.startsWith('src/renderer/panel/html/')),
  plugin: files.some(f => f.startsWith('claude-plugin/')),
  changeNote: files.some(f => /^changes\/(?!README)/.test(f)),
  e2e: [...picked].sort(),
  fullE2e,
  reasons: sharedHit ? { ...reasons, _full: 'shared wiring changed (main, preload, ipc, scripts/lib)' } : reasons,
}, null, 2));
