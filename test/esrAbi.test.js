// nodenithy/build/securelock/src/esr_abi.json, the EnclaveStateRegistry ABI
// the securelock's state module and ecld-info call the registry with, is the
// byte copy of pox-smart-contract-litvm abi/EnclaveStateRegistry.json at
// SOURCE_COMMIT: every entry's selector or topic0 is the one
// spec/abi-selectors.json at SOURCE_COMMIT lists for
// EnclaveStateRegistry.json, that file lists none the copy lacks, and, where a
// checkout is found, the copy equals `git show
// SOURCE_COMMIT:abi/EnclaveStateRegistry.json`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const { LITVM_ENV, SOURCE_COMMIT, litvmCheckout, notHeld, shownAt, specJson } = require('./helpers/litvmCheckout');

const COPY = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src', 'esr_abi.json');
const SELECTORS = specJson('abi-selectors.json');

test('every entry of esr_abi.json has the selector abi-selectors.json lists for EnclaveStateRegistry.json, and it lists none the copy lacks', { skip: SELECTORS === null && notHeld() }, () => {
  const iface = new ethers.utils.Interface(JSON.parse(fs.readFileSync(COPY, 'utf8')));
  const ours = [];
  for (const f of Object.values(iface.functions)) ours.push(`function ${f.format()} ${iface.getSighash(f)}`);
  for (const e of Object.values(iface.events)) ours.push(`event ${e.format()} ${iface.getEventTopic(e)}`);
  for (const e of Object.values(iface.errors)) ours.push(`error ${e.format()} ${iface.getSighash(e)}`);
  const rows = SELECTORS.entries.filter((e) => e.abi === 'EnclaveStateRegistry.json')
    .map((e) => `${e.kind} ${e.signature} ${e.value || e.selector || e.topic0}`);
  assert.equal(ours.length, 25);
  assert.deepEqual(ours.sort(), rows.sort());
});

test('esr_abi.json is the source commit\'s abi/EnclaveStateRegistry.json byte for byte', (t) => {
  const checkout = litvmCheckout();
  if (checkout === null) {
    t.skip(`no pox-smart-contract-litvm checkout found (set ${LITVM_ENV})`);
    return;
  }
  const source = shownAt(checkout, 'abi/EnclaveStateRegistry.json');
  assert.ok(source !== null, `${checkout} holds no ${SOURCE_COMMIT}:abi/EnclaveStateRegistry.json`);
  assert.ok(fs.readFileSync(COPY).equals(source));
});
