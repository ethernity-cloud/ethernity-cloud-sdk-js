// The specification files of pox-smart-contract-litvm the SDK is held to, at
// SOURCE_COMMIT (test/helpers/litvmCheckout.js): spec/MANIFEST.sha256 at that
// commit names each of them in bytewise name order, and each file hashes to
// its line there; where neither a local copy nor a checkout holds the commit
// those tests skip. The local copies are ignored by git and none is tracked.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { COPY_DIR, MANIFEST, REPOSITORY, SOURCE_COMMIT, copyPath, notHeld, specBytes, specManifest } = require('./helpers/litvmCheckout');

const SPEC_FILES = [
  'abi-selectors.json', 'broker-interface-id.json', 'capability-record.json', 'execution-spec.json',
  'farm-invite.json', 'handover.json', 'heartbeat.json', 'image-terms.json', 'key-set.json',
  'liveness-message.json', 'metadata-keys.md', 'result-v5.json', 'secret-kinds.json', 'session-commits.json',
  'session-fence.json', 'suite2-envelope.json', 'time-statement.json'
];

const entries = specManifest();
const skip = entries === null ? notHeld() : false;
const fromRoot = (file) => path.relative(REPOSITORY, file).split(path.sep).join('/');
const git = (...args) => execFileSync('git', ['-C', REPOSITORY, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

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

test('git ignores the local copy of every spec file and of the manifest', () => {
  for (const name of [MANIFEST, ...SPEC_FILES]) {
    const file = fromRoot(copyPath(name));
    assert.doesNotThrow(() => git('check-ignore', '-q', '--no-index', file), `${file} is not ignored`);
  }
});

test('git tracks no file in the directory of the local copies', () => {
  assert.equal(git('ls-files', '--', fromRoot(COPY_DIR)), '');
});
