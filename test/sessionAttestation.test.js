// A securelock session admits a production enclave alone, on every network:
// both session templates hold the one tolerate list without debug-mode and
// the wildcard of ignored advisories as text, and the SessionRegistry is sent
// debugAllowed false whatever a body tolerates (cas/session_registry.js
// parseNameAndRules). No runner fills a list of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseNameAndRules } = require('../cas/session_registry.js');

const TOLERATE = '    tolerate: [hyperthreading, outdated-tcb, software-hardening-needed]';
const IGNORE = '    ignore_advisories: ["*"]';

for (const runner of ['nodenithy', 'pynithy']) {
  test(`${runner}: the session template holds the tolerate list without debug-mode and every advisory ignored, as text`, () => {
    const tpl = fs.readFileSync(path.join(__dirname, '..', runner, 'run', 'etny-securelock-test.yaml.tpl'), 'utf8');
    const lines = tpl.split('\n');
    assert.ok(lines.includes(TOLERATE), runner);
    assert.ok(lines.includes(IGNORE), runner);
    assert.doesNotMatch(tpl, /__TOLERATE__|__IGNORE_ADVISORIES__|__PREDECESSOR__|debug-mode/, runner);
    const { rules } = parseNameAndRules(tpl);
    assert.deepEqual(rules.tolerate, ['hyperthreading', 'outdated-tcb', 'software-hardening-needed']);
    assert.deepEqual(rules.ignoreAdvisories, ['*']);
    assert.equal(rules.debugAllowed, false);
  });

  test(`${runner}/run.js fills no tolerate list and no advisories of its own`, () => {
    const src = fs.readFileSync(path.join(__dirname, '..', runner, 'run.js'), 'utf8');
    assert.doesNotMatch(src, /sessionAttestation|__TOLERATE__|__IGNORE_ADVISORIES__|__PREDECESSOR__|debug-mode/, runner);
  });
}

test('no session tolerates a debug enclave: a body that tolerates debug-mode is sent debugAllowed false', () => {
  const body = 'name: s\nsecurity:\n  attestation:\n    tolerate: [debug-mode, hyperthreading]\n    ignore_advisories: ["INTEL-SA-00615"]\n';
  const { rules } = parseNameAndRules(body);
  assert.deepEqual(rules.tolerate, ['debug-mode', 'hyperthreading']);
  assert.deepEqual(rules.ignoreAdvisories, ['INTEL-SA-00615']);
  assert.equal(rules.debugAllowed, false);
});
