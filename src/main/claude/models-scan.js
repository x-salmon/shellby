// The models the installed Claude Code knows, read straight out of its program
// file. Claude Code updates itself, so a model released after this Shellby was
// built shows up in the picker without a Shellby release. The file is a few
// hundred MB, so it's streamed, and the answer is kept against its size and
// date: it's read again only when Claude Code changes.
const fs = require('fs');
const { BUILT_IN } = require('../models');

// A quoted model id: "claude-opus-5-5", "claude-fable-5", "claude-sonnet-4-5-20250929".
const ID = /"(claude-[a-z]+-\d[a-z0-9-]*)"/g;
// Claude Code 2.1.354 on keeps most ids unquoted and run together
// ("claude-sonnet-4-5claude-opus-5-6claude-opus-4-8"). A bare one counts only
// for a family Shellby already offers, so a stray string can't add a new family.
const FAMILIES = [...new Set(BUILT_IN.map(m => /^claude-([a-z]+)-/.exec(m.id)?.[1]).filter(Boolean))];
const BARE = new RegExp(`claude-(?:${FAMILIES.join('|')})-\\d{1,2}(?:-\\d{1,2})?(?!\\d)`, 'g');
// A whole new family turns up quoted, or in Claude Code's Bedrock ids
// ("us.anthropic.claude-opus-5-6"), which name every model it supports.
const BEDROCK = /anthropic\.(claude-[a-z]+-\d{1,2}(?:-\d{1,2})?)(?!\d)/g;
// Raised whenever readIds finds more than before, so a kept scan of the same
// CLI file is read again (2: bare and Bedrock ids).
const SCAN = 2;
// The longest id worth matching, so one split across two chunks is still seen.
const OVERLAP = 64;

/**
 * Every claude-* id in the file that's quoted, a Bedrock id, or bare of a known family, deduplicated.
 * @param {string} exe
 * @returns {Promise<string[]>}
 */
function readIds(exe) {
  return new Promise((resolve, reject) => {
    const found = new Set();
    let tail = '';
    fs.createReadStream(exe, { encoding: 'latin1', highWaterMark: 4 * 1024 * 1024 })
      .on('data', chunk => {
        const text = tail + chunk;
        for (const m of text.matchAll(ID)) found.add(m[1]);
        for (const m of text.matchAll(BARE)) found.add(m[0]);
        for (const m of text.matchAll(BEDROCK)) found.add(m[1]);
        tail = text.slice(-OVERLAP);
      })
      .on('error', reject)
      .on('end', () => resolve([...found]));
  });
}

/**
 * The ids in `exe`, from `cache` when the file hasn't changed since.
 * @param {string | null} exe
 * @param {{ scan?: number, exe: string, size: number, mtimeMs: number, ids: string[] } | null} cache
 * @returns {Promise<{ scan?: number, exe: string, size: number, mtimeMs: number, ids: string[] } | null>} null: no CLI
 */
async function scanModels(exe, cache = null, { read = readIds, stat = fs.promises.stat } = {}) {
  if (typeof exe !== 'string' || !exe) return null;
  const { size, mtimeMs } = await stat(exe);
  if (cache && cache.scan === SCAN && cache.exe === exe && cache.size === size && cache.mtimeMs === mtimeMs && Array.isArray(cache.ids)) return cache;
  return { scan: SCAN, exe, size, mtimeMs, ids: await read(exe) };
}

module.exports = { scanModels, readIds, SCAN };
