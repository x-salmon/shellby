// Whether the disk under a folder ignores case: Windows' and a Mac's do by default,
// Linux's don't. Tests that name a folder in another case ask the disk, not the OS,
// so they hold on a case-sensitive Mac volume or a case-folding Linux one too.
const fs = require('fs');
const path = require('path');

/** True when `dir` (an existing folder) finds a file by its name in another case. */
function caseBlind(dir) {
  const probe = path.join(dir, `.shellby-case-${process.pid}-aB`);
  fs.writeFileSync(probe, '');
  try {
    return fs.existsSync(path.join(dir, path.basename(probe).toUpperCase()));
  } finally {
    fs.rmSync(probe, { force: true });
  }
}

module.exports = { caseBlind };
