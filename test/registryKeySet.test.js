// ecld-publish's suite-2 key set (registryKeySet.js; pox-smart-contract-litvm
// spec key-set.json at SOURCE_COMMIT: registrant, members.recordName,
// harvest, readers.checks): the road of a publish; the session names that get
// no record; the harvest's key on each road over the file's harvest cases and
// a key that fails K4; the value of the attested road at the members'
// record's version and its refusal of a key that is not the record's, the
// value of the unsafe road at keyVersion 1; the wait for the record; against
// a JSON-RPC stand-in, the record read through keyStore(), the write of
// setImageKeySet once, a value held kept and another refused, the newest
// entry's key set; the securelock's harvest line; and both runners' order:
// the session name before anything is registered, the harvest's key before
// the certificate, the key set before setImageCert, no V1 registration on
// the attested and the unsafe road.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { REGISTRY, VALIDATOR_REGISTRY, startKeySetChain } = require('./helpers/keySetChain');
const registryKeySet = require('../registryKeySet.js');

const keySet = specJson('key-set.json');
const skip = keySet === null && notHeld();
const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
const ROOT = path.join(__dirname, '..');
const { ROADS } = registryKeySet;

test('the road: unsafe on a twin, attested on a row with a SessionRegistry; a row that is neither is refused before docker', () => {
  const networks = require('../networks.js');
  assert.equal(registryKeySet.keySetRoad(networks.rowOf('Bloxberg_Testnet_Unsafe')), ROADS.unsafe);
  assert.equal(registryKeySet.keySetRoad(networks.rowOf('Bloxberg_Testnet')), ROADS.attested);
  assert.throws(() => registryKeySet.keySetRoad(networks.rowOf('IoTeX_Testnet')), {
    message: 'IoTeX Testnet has no SessionRegistry and is not an -unsafe network: a securelock of it would sign its own certificate, and such an image gets no key set and no certificate',
  });
  assert.deepEqual(Object.keys(ROADS), ['attested', 'unsafe']);
});

test.describe('the key set of a publish', { skip }, () => {
  const images = keySet && keySet.vectors.images;

  test('a session name of 1 to 247 bytes holding no / gets a record on the attested road; another stops it; the other roads take any name', () => {
    assert.equal(registryKeySet.sessionNameRefusal(ROADS.attested, images.securelock.session), null);
    for (const name of ['s'.repeat(247)]) assert.equal(registryKeySet.sessionNameRefusal(ROADS.attested, name), null);
    for (const name of ['s'.repeat(248), '', 'spec/suite-2-app', undefined]) {
      assert.match(registryKeySet.sessionNameRefusal(ROADS.attested, name), /gets no key-set record/, String(name));
    }
    assert.equal(registryKeySet.sessionNameRefusal(ROADS.unsafe, 'a/b'), null);
  });

  test('the harvest\'s key over the file\'s cases; a key that fails K4 stops', () => {
    for (const c of [...keySet.vectors.harvest.cases, ...keySet.vectors.unsafe.harvest.cases]) {
      const key = registryKeySet.harvestedKey(c.output);
      if (c.expected.key === null) {
        assert.ok(key instanceof Error, c.name);
        assert.match(key.message, { none: /no SUITE2_KEY:0051: line/, form: /not 3,330 lower-case hex digits/, twoKeys: /two SUITE2_KEY:0051: lines/ }[c.expected.why], c.name);
      } else {
        assert.equal(key.toString('hex'), c.expected.key, c.name);
      }
    }
    const bad = Buffer.from(hex(images.securelock.publicKey));
    bad[1664] ^= 0x01;
    const refused = registryKeySet.harvestedKey(`SUITE2_KEY:0051:${bad.toString('hex')}`);
    assert.ok(refused instanceof Error);
    assert.match(refused.message, /fails K4/);
  });

  test('the value: the attested road\'s at the record\'s version, its SHA-256 the record\'s key, a key not the members\' refused; the unsafe road\'s at keyVersion 1', () => {
    const record = { version: images.securelock.record.version, key: hex(images.securelock.record.key) };
    assert.equal(`0x${registryKeySet.keySetValue(ROADS.attested, hex(images.securelock.publicKey), record).toString('hex')}`, images.securelock.value);
    const other = registryKeySet.keySetValue(ROADS.attested, hex(images.securelock.publicKey), { version: 1, key: hex(images.trustedzone.record.key) });
    assert.ok(other instanceof Error);
    assert.match(other.message, /not the one the members recorded at version 1/);
    const later = registryKeySet.keySetValue(ROADS.attested, hex(images.securelock.publicKey), { version: 2, key: hex(images.securelock.record.key) });
    assert.ok(later instanceof Error, 'the value built at version 2 does not hash to a record of version 1\'s value');
    assert.equal(`0x${registryKeySet.keySetValue(ROADS.unsafe, hex(images.unsafeSecurelock.publicKey), null).toString('hex')}`, images.unsafeSecurelock.value);
  });

  test('the record is waited for until it holds a version, and the wait ends with an error at its bound', async () => {
    const answers = [{ version: 0, key: Buffer.alloc(0) }, new Error('no answer'), { version: 1, key: hex(images.securelock.record.key) }];
    let clock = 0;
    const sleeps = [];
    const record = await registryKeySet.waitForRecord(async () => {
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    }, { waitMs: 60000, pollMs: 5000, sleep: async (ms) => { sleeps.push(ms); clock += ms; }, now: () => clock });
    assert.equal(record.version, 1);
    assert.deepEqual(sleeps, [5000, 5000]);
    clock = 0;
    await assert.rejects(registryKeySet.waitForRecord(async () => ({ version: 0, key: Buffer.alloc(0) }),
      { waitMs: 15000, pollMs: 5000, sleep: async (ms) => { clock += ms; }, now: () => clock }), /recorded no key set of the session within 15 s/);
  });

  test.describe('against the chain', () => {
    let chain;
    const state = {};
    test.before(async () => { chain = await startKeySetChain(state); });
    test.after(() => chain.close());
    const value = () => hex(images.securelock.value);

    test('the members\' record at <session>/keyset/2 through the ValidatorRegistry\'s keyStore()', async () => {
      Object.assign(state, { records: { [images.securelock.recordName]: { version: 1, key: images.securelock.record.key } } });
      chain.calls.length = 0;
      const record = await registryKeySet.membersRecord(chain.provider, VALIDATOR_REGISTRY, images.securelock.session);
      assert.equal(record.version, 1);
      assert.equal(`0x${record.key.toString('hex')}`, images.securelock.record.key);
      assert.deepEqual(chain.calls.map((c) => [c[0], c[1]]), [[VALIDATOR_REGISTRY, 'keyStore'], [chain.calls[1][0], 'identityKey']]);
      assert.deepEqual(chain.calls[1][2], [images.securelock.recordName]);
    });

    test('setImageKeySet(hash, 2, value) once: written where none is held, kept where the same is held, refused where another is', async () => {
      const writes = [];
      const write = async (...args) => { writes.push(args); };
      Object.assign(state, { keySets: {} });
      assert.equal(await registryKeySet.writeKeySet(chain.provider, REGISTRY, 'QmSecurelock', value(), write), 'written');
      assert.deepEqual(writes, [['setImageKeySet', 'QmSecurelock', 2, value()]]);
      Object.assign(state, { keySets: { QmSecurelock: value() } });
      assert.equal(await registryKeySet.writeKeySet(chain.provider, REGISTRY, 'QmSecurelock', value(), write), 'kept');
      Object.assign(state, { keySets: { QmSecurelock: hex(images.trustedzone.value) } });
      await assert.rejects(registryKeySet.writeKeySet(chain.provider, REGISTRY, 'QmSecurelock', value(), write), /holds another suite-2 key set/);
      assert.equal(writes.length, 1);
    });

    test('the key set held is read back; the readers\' checks pass the members\' value, K7a without a record, K1 to K5 on the unsafe road', async () => {
      Object.assign(state, { keySets: { QmSecurelock: value() } });
      assert.ok((await registryKeySet.heldKeySet(chain.provider, REGISTRY, 'QmSecurelock')).equals(value()));
      assert.equal((await registryKeySet.heldKeySet(chain.provider, REGISTRY, 'QmOther')).length, 0);
      assert.equal(registryKeySet.ROADS.unsafe, 'unsafe');
      const key_set = require('../nodenithy/build/securelock/src/key_set.js');
      assert.equal(key_set.checkValue(value(), { session: images.securelock.session, record: { version: images.securelock.record.version, key: hex(images.securelock.record.key) } }), null);
      assert.equal(key_set.checkValue(value(), { session: images.securelock.session, record: { version: 0, key: Buffer.alloc(0) } }), 'K7a');
      assert.equal(key_set.checkValue(hex(images.unsafeSecurelock.value), { unsafe: true }), null);
    });
  });
});

test('the securelock prints the harvest\'s line after PUBLIC_KEY: and the certificate where it holds a seed', () => {
  const tmpl = fs.readFileSync(path.join(ROOT, 'nodenithy', 'build', 'securelock', 'src', 'securelock.js.tmpl'), 'utf8');
  const print = tmpl.slice(tmpl.indexOf('printPublicCert() {'), tmpl.indexOf('async savePublicCert()'));
  const at = (text) => { const i = print.indexOf(text); assert.ok(i >= 0, text); return i; };
  assert.ok(at('console.log(`PUBLIC_KEY:`);') < at('console.log(this.cert_pem);'));
  assert.ok(at('console.log(this.cert_pem);') < at('if (this.suite2_public_key !== null) console.log(key_set.harvestLine(this.suite2_public_key));'));
});

for (const runner of ['nodenithy/run.js', 'pynithy/run.js']) {
  test(`${runner}: the session name before the image is registered, the harvest's key before the certificate, the key set before setImageCert, no V1 registration`, () => {
    const text = fs.readFileSync(path.join(ROOT, runner), 'utf8');
    const at = (needle, from = 0) => { const i = text.indexOf(needle, from); assert.ok(i >= 0, needle); return i; };
    assert.ok(at('registryKeySet.sessionNameRefusal(keySetRoad, process.env.ENCLAVE_NAME_SECURELOCK)') < at('"registerImage"'));
    assert.ok(at('const suite2Key = registryKeySet.harvestedKey(harvestOutput);') < at("fs.writeFileSync('certificate.securelock.crt'"));
    assert.ok(at('"writeKeySet"') < at('"setImageCert"'));
    assert.ok(at('SECURELOCK_CERTIFICATE: ') > at('"setImageCert"'));
    assert.doesNotMatch(text, /registerSecureLockImage|"isV2"|checkKeySetName|ROADS\.none/);
  });
}

test('imageRegistry.js, which both image_registry.js copies run: writeKeySet writes through write() on the registry\'s ABI copy, reads the key set back and holds it to the readers\' checks; checkKeySetName is gone', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'nodenithy/run/image_registry.js'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'pynithy/run/image_registry.js'), 'utf8'));
  const a = fs.readFileSync(path.join(ROOT, 'imageRegistry.js'), 'utf8');
  assert.match(a, /if \(action === 'writeKeySet'\) \{/);
  assert.doesNotMatch(a, /checkKeySetName|newestEntryHoldsKeySet/);
  assert.match(a, /\(method, \.\.\.args\) => imageRegistry\.write\(method, \.\.\.args\)\);\n\s+console\.log\(`The suite-2 key set/);
  assert.ok(a.indexOf('await waitForKeySet(') < a.indexOf('registryKeySet.readerRefusal('));
  const abi = JSON.parse(fs.readFileSync(path.join(ROOT, 'nodenithy/run/image_registry.abi'), 'utf8'));
  for (const name of ['setImageKeySet', 'imageKeySet', 'getLatestImageVersionPublicKey', 'KeySetRefused']) {
    assert.ok(abi.some((e) => e.name === name), name);
  }
  assert.ok(a.indexOf("action === 'writeKeySet'") < a.indexOf("action === 'setImageCert'"));
});
