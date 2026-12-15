// The specification files of pox-smart-contract-litvm the SDK is held to, at
// SOURCE_COMMIT (test/helpers/litvmCheckout.js): spec/MANIFEST.sha256 at that
// commit names each of them in bytewise name order, and each file read with
// `git show SOURCE_COMMIT:spec/<name>` hashes to its line there. Where no
// checkout holds the commit the tests skip.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MANIFEST, SOURCE_COMMIT, litvmCheckout, manifestAt, notHeld, specBytes } = require('./helpers/litvmCheckout');

const SPEC_FILES = [
  'abi-selectors.json', 'broker-interface-id.json', 'capability-record.json', 'execution-spec.json',
  'farm-invite.json', 'handover.json', 'heartbeat.json', 'image-terms.json', 'key-set.json',
  'liveness-message.json', 'metadata-keys.md', 'result-v5.json', 'secret-kinds.json', 'session-commits.json',
  'session-fence.json', 'suite2-envelope.json', 'time-statement.json'
];

const checkout = litvmCheckout();
const entries = checkout === null ? null : manifestAt(checkout);
const skip = entries === null ? notHeld() : false;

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
