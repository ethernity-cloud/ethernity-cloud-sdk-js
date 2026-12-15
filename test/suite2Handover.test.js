// The hand-over of suite 2 from the nodenithy securelock's side
// (pox-smart-contract-litvm spec at SUITE2_COMMIT: handover.json securelock,
// key-set.json readers.securelock and readers.unsafe):
//   - trustedzone_key_set.js against a JSON-RPC stand-in of the registry,
//     the ValidatorRegistry and its key store: the value of the
//     trustedzone's newest entry taken on the attested road with its session
//     name and record, and on the -unsafe road with neither read; K1, K6,
//     K7a and K7b;
//   - the template's answerHandover, execute and saveResult, compiled off
//     SGX with the securelock seed of key-set.json, order 7, chain 31337 and
//     the PoX of handover.json: task.securelock of handover.json opened, the
//     ready object it writes opening at the trustedzone's seed under the
//     PSK and psk_id of the vectors to the probe's ready plaintext, with the
//     trustedzone's Kf and Kb; a payload and an input staged under Kf run,
//     the result and its code read under Kb; each refusal (no seed,
//     another order's task.securelock, a task.securelock of another
//     securelock's key, a key set that fails its checks) writes nothing; a
//     payload under another key ends in code 20 with nothing run.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { SUITE2_COMMIT, suite2Spec } = require('./helpers/litvmCheckout');
const { cryptoStub, freshModules } = require('./helpers/securelock_app');
const standin = require('./helpers/mlkem_standin');
const { REGISTRY, VALIDATOR_REGISTRY, startKeySetChain } = require('./helpers/keySetChain');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const s2 = require(path.join(SRC, 'suite2_handover.js'));
const key_set = require(path.join(SRC, 'key_set.js'));
const { trustedzoneKeySet } = require(path.join(SRC, 'trustedzone_key_set.js'));

const handover = suite2Spec('handover.json');
const keySet = suite2Spec('key-set.json');
const skip = handover && keySet ? false : `no pox-smart-contract-litvm checkout holding ${SUITE2_COMMIT}`;
const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
const BUCKET = 'etny-suite-v3';
const TZ_NAME = 'etny-suite-trustedzone';
const TZ_HASH = 'QmTrustedzone';

test.describe('trustedzone_key_set.js', { skip }, () => {
  const images = keySet && keySet.vectors.images;
  const value = images && hex(images.trustedzone.value);
  let chain;
  const state = {};
  test.before(async () => { chain = await startKeySetChain(state); });
  test.after(() => chain.close());
  const read = (unsafe) => trustedzoneKeySet({ provider: chain.provider, registryAddress: REGISTRY, validatorRegistryAddress: VALIDATOR_REGISTRY, trustedZoneName: TZ_NAME, unsafe });
  const reset = (over = {}) => {
    Object.assign(state, {
      latest: { [TZ_NAME]: TZ_HASH },
      keySets: { [TZ_HASH]: value },
      sessions: { [TZ_HASH]: images.trustedzone.session },
      records: { [images.trustedzone.recordName]: { version: images.trustedzone.record.version, key: images.trustedzone.record.key } },
    }, over);
    chain.calls.length = 0;
  };

  test('the attested road: the newest entry\'s value, its session name and the key store\'s record; K1 to K7 hold', async () => {
    reset();
    const got = await read(false);
    assert.equal(got.refusal, null);
    assert.equal(got.hash, TZ_HASH);
    assert.ok(got.publicKey.equals(hex(images.trustedzone.publicKey)));
    assert.equal(got.keyVersion, 1);
    assert.deepEqual(chain.calls.map((c) => c[1]), ['getLatestTrustedZoneImageCertPublicKey', 'trustedZoneImageKeySet', 'getTrustedZoneImageSession', 'keyStore', 'identityKey']);
    assert.deepEqual(chain.calls[0][2], [TZ_NAME, 'v3']);
    assert.deepEqual(chain.calls[1][2], [TZ_HASH, '2']);
    assert.equal(chain.calls[3][0], VALIDATOR_REGISTRY);
    assert.deepEqual(chain.calls[4][2], [images.trustedzone.recordName]);
  });

  test('the -unsafe road: K1 to K5, no session name and no key store read', async () => {
    reset({ records: {} });
    const got = await read(true);
    assert.equal(got.refusal, null);
    assert.deepEqual(chain.calls.map((c) => c[1]), ['getLatestTrustedZoneImageCertPublicKey', 'trustedZoneImageKeySet']);
    reset({ keySets: {} });
    assert.equal((await read(true)).refusal, 'K1');
  });

  test('refusals: no value (K1), a session name with a / (K6), no record (K7a), a record of another value (K7b)', async () => {
    reset({ keySets: {} });
    assert.equal((await read(false)).refusal, 'K1');
    reset({ sessions: { [TZ_HASH]: 'spec/suite-2-trustedzone' } });
    assert.equal((await read(false)).refusal, 'K6');
    reset({ records: {} });
    assert.equal((await read(false)).refusal, 'K7a');
    reset({ records: { [images.trustedzone.recordName]: { version: 1, key: images.securelock.valueSha256 } } });
    const other = await read(false);
    assert.equal(other.refusal, 'K7b');
    assert.equal(other.publicKey, null);
  });
});

// The template compiled off SGX for chain 31337 and handover.json's PoX,
// with the stand-ins of ML-KEM and of the trustedzone's key set: its
// EtnySecureLock class and the modules it loaded.
function loadTemplate({ keySetAnswer, validatorRegistry = '', sgxReport = null }) {
  const mods = freshModules();
  const rendered = {
    __ETNY_NETWORK_TYPE__: 'testnet',
    __ETNY_BUCKET__: BUCKET,
    __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
    __ETNY_SMART_CONTRACT_ADDRESS__: handover.vectors.pox,
    __ETNY_IMAGE_REGISTRY_ADDRESS__: REGISTRY,
    __ETNY_VALIDATOR_REGISTRY_ADDRESS__: validatorRegistry,
    __ETNY_CHAIN_ID__: String(handover.vectors.chainId),
    __ETNY_WEB3_PROVIDER__: 'http://rpc.invalid',
  };
  let source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
  for (const [token, v] of Object.entries(rendered)) source = source.split(token).join(v);
  const start = source.lastIndexOf('\n(async () => {\n    let failed = false;');
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock };\n`;
  const keySetCalls = [];
  const standIns = {
    './etny_crypto': cryptoStub,
    './mlkem': standin,
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    './trustedzone_key_set': { trustedzoneKeySet: async (args) => { keySetCalls.push(args); return keySetAnswer; } },
  };
  if (sgxReport) standIns['./sgx_report'] = sgxReport;
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = { env: {}, on() {}, stdout: {}, stderr: {}, exit() {} };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  return { ...compiled.exports, mods, keySetCalls };
}

test.describe('the securelock\'s hand-over', { skip }, () => {
  const v = handover && handover.vectors;
  const images = keySet && keySet.vectors.images;
  const tzAnswer = () => ({ hash: TZ_HASH, value: hex(images.trustedzone.value), keyVersion: 1, publicKey: hex(images.trustedzone.publicKey), refusal: null });

  // A securelock of `seed` for order `orderId`, its store holding `task`
  // (bytes) as task.securelock, the order's metadata naming the trustedzone.
  function securelock({ seed = hex(images.securelock.seed), orderId = v.orderId, task = hex(v.task.envelope), keySetAnswer = tzAnswer(), validatorRegistry = '' } = {}) {
    const L = loadTemplate({ keySetAnswer, validatorRegistry });
    const swift = new L.mods.esrLocal.MemSwift(null);
    const app = new L.EtnySecureLock(swift);
    app.order_id = BigInt(orderId);
    app.w3 = null;
    app.suite2_seed = seed;
    app.loadOrderMetadata = async () => {
      app._metadata = {
        image_metadata: `v3:QmSecurelock:${TZ_NAME}`,
        payload_metadata_obj: { has_checksum: true, checksum: cryptoStub.sha256('ecld.result("ran " + ecld.input)') },
        input_metadata_obj: { has_checksum: true, checksum: cryptoStub.sha256('the input'), ipfs_hash: 'QmInput' },
      };
      return true;
    };
    app.waitForObjectInBucket = async () => {};
    if (task) swift._store.set(`${BUCKET}/${s2.TASK_OBJECT}`, Buffer.from(task));
    return { L, app, swift, get: (name) => swift._store.get(`${BUCKET}/${name}`) };
  }

  // The trustedzone's opening of the ready object the securelock wrote.
  const atTrustedzone = (bytes) => s2.openEnvelope(bytes, {
    kind: s2.KIND_READY, orderId: v.orderId, seed: hex(images.trustedzone.seed), chainId: v.chainId, pox: v.pox,
    psk: hex(v.task.psk), pskId: hex(v.task.pskId), mlkem: standin,
  });

  // Stops a probe's beats without its idle tail.
  const halt = (app) => {
    if (!app.probe) return;
    app.probe._stopped = true;
    clearInterval(app.probe._timer);
    app.probe._timer = null;
  };

  test('task.securelock of handover.json is answered: the ready object opens at the trustedzone to the probe\'s plaintext, both ends hold the same Kf and Kb, and the task binding and caller are task.securelock\'s', async () => {
    const { L, app, get } = securelock();
    assert.equal(await app.answerHandover(), true);
    assert.deepEqual(L.keySetCalls.map((c) => [c.registryAddress, c.trustedZoneName, c.unsafe]), [[REGISTRY, TZ_NAME, true]]);
    const opened = atTrustedzone(get(s2.READY_OBJECT));
    assert.equal(opened.why, null);
    assert.equal(opened.plaintext.toString('utf8'), app.probe.readyPlaintext());
    assert.match(opened.plaintext.toString('utf8'), /^\{"order_id":7,"key":"[0-9a-f]{64}","seq0":1\}$/);
    const { kf, kb } = s2.directionKeysOf(opened.context);
    assert.ok(app.channel.kf.equals(kf) && app.channel.kb.equals(kb));
    assert.deepEqual(app.task_binding, { order_id: v.orderId, challenge: v.enclaveChallenge });
    assert.equal(app.task_caller, v.caller);
    halt(app);
  });

  test('a ready object of a second run holds other keys than the first', async () => {
    const first = securelock();
    const second = securelock();
    assert.equal(await first.app.answerHandover(), true);
    assert.equal(await second.app.answerHandover(), true);
    assert.ok(!first.app.channel.kf.equals(second.app.channel.kf));
    assert.ok(!first.get(s2.READY_OBJECT).equals(second.get(s2.READY_OBJECT)));
    halt(first.app);
    halt(second.app);
  });

  test('the payload and the input staged under Kf run; the result and its code are read under Kb in that order, and no other object is written', async () => {
    const { app, swift, get } = securelock();
    await app.answerHandover();
    const { kf, kb } = app.channel;
    let counter = 0;
    const stage = (name, text) => {
      swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key: kf, direction: s2.FORWARD, name, counter, plaintext: Buffer.from(text, 'utf8') }));
      counter += 1;
    };
    stage('payload.etny.securelock', 'ecld.result("ran " + ecld.input)');
    stage('input.txt.securelock', 'the input');
    assert.equal(await app.execute(), true);
    await app.saveResult();
    const result = s2.readObject(get('result.txt.securelock'), { key: kb, direction: s2.BACK, name: 'result.txt.securelock', last: null });
    const code = s2.readObject(get('result_code.txt.securelock'), { key: kb, direction: s2.BACK, name: 'result_code.txt.securelock', last: null });
    assert.equal(result.why, null);
    assert.equal(JSON.parse(result.plaintext.toString('utf8')).data, 'ran the input');
    assert.equal(code.plaintext.toString('utf8'), '0');
    assert.ok(result.counter < code.counter);
    const names = [...swift._store.keys()].map((k) => k.slice(BUCKET.length + 1)).sort();
    assert.deepEqual(names.filter((n) => !n.startsWith('securelock.heartbeat')), ['input.txt.securelock', 'payload.etny.securelock', 'result.txt.securelock', 'result_code.txt.securelock', 'securelock.ready.securelock', 'task.securelock']);
    halt(app);
  });

  test('a payload or an input under another key ends in code 20 with nothing run', async () => {
    for (const which of ['payload.etny.securelock', 'input.txt.securelock']) {
      const { app, swift } = securelock();
      await app.answerHandover();
      let counter = 0;
      for (const name of ['payload.etny.securelock', 'input.txt.securelock']) {
        const key = name === which ? crypto.randomBytes(32) : app.channel.kf;
        swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key, direction: s2.FORWARD, name, counter, plaintext: Buffer.from('ecld.result("ran")', 'utf8') }));
        counter += 1;
      }
      assert.equal(await app.execute(), false);
      assert.equal(Number(app.task_code), 20);
      assert.equal(app.task_result, which.startsWith('payload') ? 'INVALID PAYLOAD SIGNATURE' : 'INVALID INPUT SIGNATURE');
      halt(app);
    }
  });

  test('refusals write no ready object and run nothing: no seed, another order\'s task.securelock, one sealed to another key, a key set that fails its checks, no task.securelock', async () => {
    const cases = {
      'no seed': securelock({ seed: null }),
      'order 8': securelock({ orderId: v.orderId + 1 }),
      'another securelock': securelock({ seed: hex(images.trustedzone.seed) }),
      'K7b': securelock({ keySetAnswer: { ...tzAnswer(), keyVersion: null, publicKey: null, refusal: 'K7b' } }),
      'no task.securelock': securelock({ task: null }),
    };
    for (const [name, { app, get }] of Object.entries(cases)) {
      assert.equal(await app.answerHandover(), false, name);
      assert.equal(get(s2.READY_OBJECT), undefined, name);
      assert.equal(app.channel, null, name);
      assert.equal(app.probe, null, name);
      await app.saveResult();
      assert.equal(get('result.txt.securelock'), undefined, name);
    }
  });

  test('a build with a ValidatorRegistry baked reads the trustedzone\'s key set on the attested road', async () => {
    const { L, app } = securelock({ validatorRegistry: VALIDATOR_REGISTRY });
    assert.equal(await app.answerHandover(), true);
    assert.deepEqual(L.keySetCalls.map((c) => [c.validatorRegistryAddress, c.unsafe]), [[VALIDATOR_REGISTRY, false]]);
    halt(app);
  });

  test('loadSuite2Seed: the CAS session\'s injected SUITE2_KEY on a build with a ValidatorRegistry, the module\'s seed of role 0 on a self-signing one; a seed not of the form or without a key pair is none', () => {
    const seedHex = images.securelock.seed.slice(2);
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ecld-suite2-seed-'));
    const file = path.join(dir, 'SUITE2_KEY');
    const attested = loadTemplate({ keySetAnswer: null, validatorRegistry: VALIDATOR_REGISTRY });
    const app = new attested.EtnySecureLock(null);
    assert.equal(app.suite2_seed_file, '/private/etny-suite-securelock/SUITE2_KEY');
    app.suite2_seed_file = file;
    fs.writeFileSync(file, seedHex);
    app.loadSuite2Seed();
    assert.ok(app.suite2_seed.equals(hex(seedHex)));
    assert.ok(app.suite2_public_key.equals(hex(images.securelock.publicKey)));
    for (const text of [seedHex.toUpperCase(), `${seedHex}\n`, seedHex.slice(2)]) {
      const other = new attested.EtnySecureLock(null);
      other.suite2_seed_file = file;
      fs.writeFileSync(file, text);
      other.loadSuite2Seed();
      assert.equal(other.suite2_seed, null, JSON.stringify(text));
    }
    fs.rmSync(dir, { recursive: true, force: true });
    const roles = [];
    const selfSigning = loadTemplate({ keySetAnswer: null, sgxReport: { deriveSuite2Seed: (role) => { roles.push(role); return seedHex; } } });
    const own = new selfSigning.EtnySecureLock(null);
    own.loadSuite2Seed();
    assert.deepEqual(roles, [0]);
    assert.ok(own.suite2_seed.equals(hex(seedHex)));
    const none = loadTemplate({ keySetAnswer: null, sgxReport: { deriveSuite2Seed: () => { throw new Error('sgx_report.node exports no deriveSuite2Seed'); } } });
    const without = new none.EtnySecureLock(null);
    without.loadSuite2Seed();
    assert.equal(without.suite2_seed, null);
  });

  test('key_set.js: the value of the securelock image is the vector\'s', () => {
    assert.equal(`0x${key_set.valueOf(1, hex(images.securelock.publicKey)).toString('hex')}`, images.securelock.value);
  });
});
