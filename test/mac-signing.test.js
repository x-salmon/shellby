// How the Mac app is packaged without an Apple certificate. With identity=null
// electron-builder leaves Electron's own signature on a bundle it has changed,
// and macOS calls a download like that "damaged", with no Open Anyway. Ad-hoc
// ("-") seals the bundle; the hardened runtime then has to be off, because its
// library validation won't load an ad-hoc framework.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

for (const name of ['ci.yml', 'release.yml']) {
  test(`${name} ad-hoc signs a Mac build that has no certificate, and checks the signature`, () => {
    const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', name), 'utf8');
    assert.doesNotMatch(yml, /mac\.identity=null/, 'a skipped signature reads as a damaged app');
    assert.match(yml, /-c\.mac\.identity=- -c\.mac\.hardenedRuntime=false/);
    assert.match(yml, /codesign --verify --deep --strict/);
  });
}

test('the release checks the Mac signatures before any Mac file is on the draft', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(yml, /electron-builder --mac --publish never/, 'the build itself uploads nothing');
  const check = yml.indexOf('codesign --verify');
  const upload = yml.indexOf('dist/latest-mac.yml');
  assert.ok(check > 0 && upload > check, 'Windows is published even when the Mac job fails, with what is on the draft');
});

test('without a certificate, the release drops the empty secrets: electron-builder reads them as a file', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');
  const unset = yml.indexOf('unset CSC_LINK CSC_KEY_PASSWORD');
  assert.ok(unset > 0 && unset < yml.indexOf('electron-builder --mac --publish never'));
});
