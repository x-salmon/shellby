// Which OS Shellby is running on, asked one way everywhere.
//
// Code that differs by OS says which of the three it means. "Not Windows" is not
// "a Mac" (Linux is neither), so a two-way branch whose else is Windows or macOS
// code is a bug on the third: use IS_WIN / IS_MAC / IS_LINUX, or pick from an
// object keyed by platform with an explicit fallback.
const fs = require('fs');
const os = require('os');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = process.platform === 'linux';

/** PRETTY_NAME (or NAME) from an os-release file's text, or null. Pure. */
function parseOsRelease(text) {
  const fields = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) fields[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return fields.PRETTY_NAME || fields.NAME || null;
}

let distro;
/** This Linux's distribution name ("Ubuntu 26.04 LTS"), or null. Read once. */
function linuxDistro(read = p => fs.readFileSync(p, 'utf8')) {
  if (distro !== undefined) return distro;
  distro = null;
  for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
    try { distro = parseOsRelease(read(file)); } catch { continue; }
    if (distro) break;
  }
  return distro;
}

/**
 * The OS as a person would name it, for reports and logs: "Windows 10.0.26100",
 * "macOS 25.1.0" (the Darwin release), "Ubuntu 26.04 LTS (Linux 7.0.0)".
 */
function osName({ platform = process.platform, release = os.release(), distroName = null } = {}) {
  if (platform === 'win32') return `Windows ${release}`;
  if (platform === 'darwin') return `macOS (Darwin ${release})`;
  if (platform === 'linux') {
    const name = distroName ?? linuxDistro();
    return name ? `${name} (Linux ${release})` : `Linux ${release}`;
  }
  return `${platform} ${release}`;
}

module.exports = { IS_WIN, IS_MAC, IS_LINUX, parseOsRelease, linuxDistro, osName };
