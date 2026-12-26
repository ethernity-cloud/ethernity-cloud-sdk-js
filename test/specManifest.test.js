// The specification files of pox-smart-contract-litvm the SDK is held to, at
// SOURCE_COMMIT (test/helpers/litvmCheckout.js): the SDKs' row of the
// specification's spec/README.md "Pinning a copy". spec/MANIFEST.sha256 at
// that commit names each of them in bytewise name order, and each file
// hashes to its line there; where neither a local copy nor a checkout holds
// the commit those tests skip. The local copies are ignored by git and none
// is tracked; the two tests that ask git skip where the repository is no
// git checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { COPY_DIR, MANIFEST, REPOSITORY, SOURCE_COMMIT, copyPath, litvmCheckout, notHeld, shownAt, specBytes, specManifest } = require('./helpers/litvmCheckout');

const SPEC_FILES = [
  'abi-selectors.json', 'agent-objects.json', 'broker-interface-id.json', 'contract-blocks.json',
  'execution-spec.json', 'gas-table.json', 'handover.json', 'heartbeat.json', 'image-terms.json', 'key-set.json',
  'metadata-keys.md', 'output-seal.json', 'proof-tags.json', 'reserved-prefixes.json', 'runner-terms.json',
  'secret-kinds.json', 'session-commits.json', 'session-rows.json', 'suite2-envelope.json'
];

const entries = specManifest();
const skip = entries === null ? notHeld() : false;
const fromRoot = (file) => path.relative(REPOSITORY, file).split(path.sep).join('/');
const git = (...args) => execFileSync('git', ['-C', REPOSITORY, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const noCheckout = fs.existsSync(path.join(REPOSITORY, '.git')) ? false : `${REPOSITORY} is no git checkout`;

test(`spec/${MANIFEST} at ${SOURCE_COMMIT} names every spec file the SDK is held to, in bytewise name order`, { skip }, () => {
  const names = Object.keys(entries);
  assert.deepEqual(names, [...names].sort(), 'manifest names are not in bytewise order');
  for (const name of SPEC_FILES) {
    assert.ok(entries[name], `${name} is not in spec/${MANIFEST} at ${SOURCE_COMMIT}`);
  }
});

test(`every spec file the SDK is held to hashes to its line of spec/${MANIFEST} at ${SOURCE_COMMIT}`, { skip }, () => {
  for (const name of SPEC_FILES) {
    assert.ok(specBytes(name), `spec/${name} is not readable at ${SOURCE_COMMIT}`);
  }
});

// The files the SDKs' row of spec/README.md "Pinning a copy" names, in
// bytewise name order: the names of .json and .md files in backquotes of the
// table's row whose first cell names ethernity-cloud-sdk-js (the row's other
// backquoted names are members of those files).
function sdkRow(readme) {
  const row = readme.split('\n').find((line) => /^\| ethernity-cloud-sdk-js[ ,]/.test(line));
  if (row === undefined) return null;
  const files = row.split('|')[2];
  return [...files.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((name) => /^[a-z0-9-]+\.(?:json|md)$/.test(name)).sort();
}

const checkout = litvmCheckout();
const readme = checkout === null ? null : shownAt(checkout, 'spec/README.md');

test(`the files the SDK is held to are the SDKs' row of spec/README.md "Pinning a copy" at ${SOURCE_COMMIT}`, { skip: readme === null ? notHeld() : false }, () => {
  assert.deepEqual(SPEC_FILES, sdkRow(readme.toString('utf8')));
});

test('git ignores the local copy of every spec file and of the manifest', { skip: noCheckout }, () => {
  for (const name of [MANIFEST, ...SPEC_FILES]) {
    const file = fromRoot(copyPath(name));
    assert.doesNotThrow(() => git('check-ignore', '-q', '--no-index', file), `${file} is not ignored`);
  }
});

test('git tracks no file in the directory of the local copies', { skip: noCheckout }, () => {
  assert.equal(git('ls-files', '--', fromRoot(COPY_DIR)), '');
});
