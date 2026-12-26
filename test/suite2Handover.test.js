// The hand-over of suite 2 from the nodenithy securelock's side
// (pox-smart-contract-litvm spec at SOURCE_COMMIT: handover.json securelock,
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
//     payload under another key ends in code 20 with nothing run; a payload
//     and an input whose request strings hold their digests under the
//     request digest key task.securelock carries run, any other checksum
//     ends 6 or 7 (the checksums made by test/helpers/request_digest.js);
//   - the seed's one use: zeroed and let go on every way out of the opening
//     of task.securelock, a second hand-over answered with no seed, and at
//     the program's first line no value of the seed held by the securelock
//     or by a module of src/;
//   - the request digest key's one use, the check of the payload and the
//     input: zeroed and let go after the check whatever it answered and on
//     every way out before it; the opened plaintext of task.securelock and
//     the three Buffers of its context zeroed once the hand-over answered.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { FIXED_START_EXEC_PATH, FIXED_START_MODULE, freshModules, settle, seedSecrets, secretsHeld, srcModules, textHeld } = require('./helpers/securelock_app');
const standin = require('./helpers/mlkem_standin');
const { REGISTRY, VALIDATOR_REGISTRY, startKeySetChain } = require('./helpers/keySetChain');
const { requestDigest } = require('./helpers/request_digest');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const s2 = require(path.join(SRC, 'suite2_handover.js'));
const hybrid_kem = require(path.join(SRC, 'hybrid_kem.js'));
const key_set = require(path.join(SRC, 'key_set.js'));
const { trustedzoneKeySet } = require(path.join(SRC, 'trustedzone_key_set.js'));
const answered = require(path.join(SRC, 'answered.js'));

// The SHA-256 of a text, in hex: a checksum of the older rule.
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const call_revert = require(path.join(SRC, 'call_revert.js'));

const handover = specJson('handover.json');
const keySet = specJson('key-set.json');
const proofTags = specJson('proof-tags.json');
const skip = handover && keySet && proofTags ? false : notHeld();
const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
// The request digest key of proof-tags.json vectors.requestDigestKey, which
// handover.json's vectors.task carries: a Buffer of its own at each call.
const vectorKey = () => hex(proofTags.vectors.requestDigestKey.key);
// The checksum of a request's file of `role` under the vectors' key.
const checksumOf = (role, text) => requestDigest(vectorKey(), role, text);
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
  // Each view made again until answered, a revert answering null, as the
  // template's answerHandover reads them.
  const view = (what, call) => answered.untilAnswered(() => call_revert.answered(call, null), what, { wait: () => new Promise((r) => setTimeout(r, 10)) });
  const read = (unsafe) => trustedzoneKeySet({ provider: chain.provider, registryAddress: REGISTRY, validatorRegistryAddress: VALIDATOR_REGISTRY, trustedZoneName: TZ_NAME, unsafe, view });
  const reset = (over = {}) => {
    Object.assign(state, {
      latest: { [TZ_NAME]: TZ_HASH },
      keySets: { [TZ_HASH]: value },
      sessions: { [TZ_HASH]: images.trustedzone.session },
      records: { [images.trustedzone.recordName]: { version: images.trustedzone.record.version, key: images.trustedzone.record.key } },
      reverting: [],
      noData: [],
      unanswered: {},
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

  test('each view is made again until it answers: two calls of each the RPC does not answer, then the value of the attested road', async () => {
    const names = ['getLatestTrustedZoneImageCertPublicKey', 'trustedZoneImageKeySet', 'getTrustedZoneImageSession', 'keyStore', 'identityKey'];
    reset({ unanswered: Object.fromEntries(names.map((name) => [name, 2])) });
    const got = await read(false);
    assert.equal(got.refusal, null);
    assert.ok(got.publicKey.equals(hex(images.trustedzone.publicKey)));
    assert.deepEqual(chain.calls.map((c) => c[1]), names.flatMap((name) => [name, name, name]));
  });

  test('a view that reverts or answers no data is an answer: no newest entry an empty key set (K1), no session name the empty one (K6), no key store or no record the record of version 0 (K7a)', async () => {
    for (const [what, over, refusal] of [
      ['the newest entry reverts', { reverting: ['getLatestTrustedZoneImageCertPublicKey'] }, 'K1'],
      ['the key set reverts', { reverting: ['trustedZoneImageKeySet'] }, 'K1'],
      ['the key set answers no data', { noData: ['trustedZoneImageKeySet'] }, 'K1'],
      ['the session name reverts', { reverting: ['getTrustedZoneImageSession'] }, 'K6'],
      ['the key store reverts', { reverting: ['keyStore'] }, 'K7a'],
      ['the record reverts', { reverting: ['identityKey'] }, 'K7a'],
      ['the record answers no data', { noData: ['identityKey'] }, 'K7a'],
    ]) {
      reset(over);
      const got = await read(false);
      assert.equal(got.refusal, refusal, what);
      const name = (over.reverting || over.noData)[0];
      assert.equal(chain.calls.filter((c) => c[1] === name).length, 1, `${what}: read once`);
    }
  });
});

// The template compiled off SGX for chain 31337 and handover.json's PoX,
// with the stand-ins of ML-KEM (`mlkem`) and of the trustedzone's key set
// (`keySetAnswer`, or an Error the read throws), and suite2_handover.js
// through a stand-in that keeps in `kept` every answer of openEnvelope and
// of readTaskPlaintext: its EtnySecureLock class, its reportFailure, the
// modules it loaded and what was kept.
function loadTemplate({ keySetAnswer, validatorRegistry = '', sgxReport = null, mlkem = standin }) {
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
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock, reportFailure };\n`;
  const keySetCalls = [];
  const kept = { opened: [], read: [] };
  const standIns = {
    './mlkem': mlkem,
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    './trustedzone_key_set': { trustedzoneKeySet: async (args) => {
      keySetCalls.push(args);
      if (keySetAnswer instanceof Error) throw keySetAnswer;
      return keySetAnswer;
    } },
    './suite2_handover': {
      ...s2,
      openEnvelope: (...args) => { const answer = s2.openEnvelope(...args); kept.opened.push(answer); return answer; },
      readTaskPlaintext: (...args) => { const answer = s2.readTaskPlaintext(...args); kept.read.push(answer); return answer; },
    },
    module: FIXED_START_MODULE,
  };
  if (sgxReport) standIns['./sgx_report'] = sgxReport;
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = { env: {}, execPath: FIXED_START_EXEC_PATH, on() {}, stdout: {}, stderr: {}, exit() {} };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  return { ...compiled.exports, mods, keySetCalls, kept };
}

test.describe('the securelock\'s hand-over', { skip }, () => {
  const v = handover && handover.vectors;
  const images = keySet && keySet.vectors.images;
  const tzAnswer = () => ({ hash: TZ_HASH, value: hex(images.trustedzone.value), keyVersion: 1, publicKey: hex(images.trustedzone.publicKey), refusal: null });

  // A securelock of `seed` for order `orderId` over `mlkem`, holding `seed`
  // (the Buffer the test gives) and its encapsulation key as loadSuite2Seed
  // leaves them, its store holding `task` (bytes) as task.securelock, the
  // order's metadata naming the trustedzone and the checksums `checksums`
  // gives, by default the digests of PAYLOAD and INPUT under the vectors'
  // request digest key.
  const PAYLOAD = 'ecld.result("ran " + ecld.input)';
  const INPUT = 'the input';
  const keyedChecksums = () => ({ payload: checksumOf('payload', PAYLOAD), input: checksumOf('input', INPUT) });
  function securelock({ seed = hex(images.securelock.seed), orderId = v.orderId, task = hex(v.task.envelope), keySetAnswer = tzAnswer(), validatorRegistry = '', mlkem = standin, checksums = keyedChecksums() } = {}) {
    const L = loadTemplate({ keySetAnswer, validatorRegistry, mlkem });
    const swift = new L.mods.esrLocal.MemSwift(null);
    const app = new L.EtnySecureLock(swift);
    app.order_id = BigInt(orderId);
    app.w3 = null;
    app.suite2_seed = seed;
    app.suite2_public_key = seed === null ? null : hybrid_kem.publicKeyOf(seed, standin);
    app.loadOrderMetadata = async () => {
      app._metadata = {
        image_metadata: `v3:QmSecurelock:${TZ_NAME}`,
        payload_metadata_obj: { has_checksum: true, checksum: checksums.payload },
        input_metadata_obj: { has_checksum: true, checksum: checksums.input, ipfs_hash: 'QmInput' },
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
    // The declared counts of vectors.task are kept with the binding.
    const declared = JSON.parse(v.task.plaintext);
    assert.deepEqual(app.task_declared, { commits: declared.commits, newKeys: declared.new_keys });
    assert.deepEqual(app.task_declared, { commits: 3, newKeys: 1 });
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

  test('the clock, the payload and the input staged under Kf run; the mark, the result and its code are read under Kb in that order, and no other object is written', async () => {
    const { app, swift, get } = securelock();
    await app.answerHandover();
    const { kf, kb } = app.channel;
    let counter = 0;
    const stage = (name, text) => {
      swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key: kf, direction: s2.FORWARD, name, counter, plaintext: Buffer.from(text, 'utf8') }));
      counter += 1;
    };
    stage(s2.CLOCK_OBJECT, v.clock.plaintext);
    stage('payload.etny.securelock', 'ecld.result("ran " + ecld.input)');
    stage('input.txt.securelock', 'the input');
    assert.equal(await app.execute(), true);
    await app.saveResult();
    const mark = s2.readObject(get(s2.STARTED_OBJECT), { key: kb, direction: s2.BACK, name: s2.STARTED_OBJECT, last: null });
    const result = s2.readObject(get('result.txt.securelock'), { key: kb, direction: s2.BACK, name: 'result.txt.securelock', last: null });
    const code = s2.readObject(get('result_code.txt.securelock'), { key: kb, direction: s2.BACK, name: 'result_code.txt.securelock', last: null });
    assert.equal(mark.plaintext.toString('utf8'), v.clock.plaintext);
    assert.equal(result.why, null);
    assert.equal(JSON.parse(result.plaintext.toString('utf8')).data, 'ran the input');
    assert.equal(code.plaintext.toString('utf8'), '0');
    assert.deepEqual([mark.counter, result.counter, code.counter], [0n, 1n, 2n]);
    const names = [...swift._store.keys()].map((k) => k.slice(BUCKET.length + 1)).sort();
    assert.deepEqual(names.filter((n) => !n.startsWith('securelock.heartbeat')), ['input.txt.securelock', 'payload.etny.securelock', 'result.txt.securelock', 'result_code.txt.securelock', 'run.started.securelock', 'securelock.ready.securelock', 'task.clock.securelock', 'task.securelock']);
    halt(app);
  });

  // The trustedzone's clock, payload and input staged under the securelock's
  // Kf at counters 0, 1 and 2, each as `texts` gives it (bytes or a text),
  // under `other` for the names it lists, and none for the names `absent`
  // lists.
  function stageRun({ app, swift }, { texts = {}, other = [], absent = [] } = {}) {
    const all = { [s2.CLOCK_OBJECT]: v.clock.plaintext, 'payload.etny.securelock': PAYLOAD, 'input.txt.securelock': INPUT, ...texts };
    let counter = 0;
    for (const [name, text] of Object.entries(all)) {
      const key = other.includes(name) ? crypto.randomBytes(32) : app.channel.kf;
      if (!absent.includes(name)) swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key, direction: s2.FORWARD, name, counter, plaintext: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8') }));
      counter += 1;
    }
  }

  test('a payload whose checksum is its plaintext\'s SHA-256 ends 6 and an input whose checksum is its SHA-256 ends 7, a payload and an input whose digests were made under another key end 6: nothing run and no mark written', async () => {
    const otherKey = crypto.randomBytes(32);
    const RUNNING = `globalThis.ecldTestRan = true; ${PAYLOAD}`;
    for (const [what, checksums, end] of [
      ['the payload under its SHA-256', { payload: sha256(RUNNING), input: checksumOf('input', INPUT) }, [6, 'PAYLOAD CHECKSUM DOESN\'T MATCH']],
      ['the input under its SHA-256', { payload: checksumOf('payload', RUNNING), input: sha256(INPUT) }, [7, 'INPUT CHECKSUM DOESN\'T MATCH']],
      ['both under another key', { payload: requestDigest(otherKey, 'payload', RUNNING), input: requestDigest(otherKey, 'input', INPUT) }, [6, 'PAYLOAD CHECKSUM DOESN\'T MATCH']],
      ['the payload\'s digest made under the input\'s label', { payload: checksumOf('input', RUNNING), input: checksumOf('input', INPUT) }, [6, 'PAYLOAD CHECKSUM DOESN\'T MATCH']],
    ]) {
      globalThis.ecldTestRan = false;
      const r = securelock({ checksums });
      try {
        assert.equal(await r.app.answerHandover(), true, what);
        stageRun(r, { texts: { 'payload.etny.securelock': RUNNING } });
        assert.equal(await r.app.execute(), false, what);
        assert.deepEqual([Number(r.app.task_code), r.app.task_result], end, what);
        assert.equal(globalThis.ecldTestRan, false, `${what}: nothing run`);
        assert.equal(r.get(s2.STARTED_OBJECT), undefined, `${what}: no mark`);
        assert.equal(r.app.request_digest_key, null, `${what}: no key held`);
      } finally {
        halt(r.app);
        delete globalThis.ecldTestRan;
      }
    }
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
      assert.equal(swift._store.get(`${BUCKET}/${s2.STARTED_OBJECT}`), undefined);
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

  test('loadSuite2Seed takes the module\'s seed on a self-signing build as it takes the file: the digits held to their form, the seed and the harvest\'s line of key-set.json, printed on both builds', (t) => {
    const seedHex = images.securelock.seed.slice(2);
    const lines = [];
    t.mock.method(console, 'log', (...a) => { lines.push(a.join(' ')); });
    for (const text of [seedHex.toUpperCase(), `${seedHex}\n`, seedHex.slice(2), `${seedHex}00`]) {
      const other = new (loadTemplate({ keySetAnswer: null, sgxReport: { deriveSuite2Seed: () => text } }).EtnySecureLock)(null);
      other.loadSuite2Seed();
      assert.equal(other.suite2_seed, null, JSON.stringify(text));
      assert.equal(other.suite2_public_key, null, JSON.stringify(text));
    }
    const own = new (loadTemplate({ keySetAnswer: null, sgxReport: { deriveSuite2Seed: () => seedHex } }).EtnySecureLock)(null);
    own.loadSuite2Seed();
    assert.ok(own.suite2_seed.equals(hex(seedHex)));
    assert.ok(own.suite2_public_key.equals(hex(images.securelock.publicKey)));
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ecld-suite2-seed-'));
    const attested = new (loadTemplate({ keySetAnswer: null, validatorRegistry: VALIDATOR_REGISTRY }).EtnySecureLock)(null);
    attested.suite2_seed_file = path.join(dir, 'SUITE2_KEY');
    fs.writeFileSync(attested.suite2_seed_file, seedHex);
    attested.loadSuite2Seed();
    fs.rmSync(dir, { recursive: true, force: true });
    lines.length = 0;
    own.printPublicCert();
    attested.printPublicCert();
    assert.deepEqual(lines, [images.securelock.harvestLine, images.securelock.harvestLine]);
  });

  test('the seed is zeroed and let go on every way out of the opening of task.securelock: an envelope that opens, one of another order, one sealed to another key, an opening that throws, and each return before it', async () => {
    const throwing = { ...standin, decapsulate1024() { throw new Error('ML-KEM-1024 decapsulation failed'); } };
    const toTrustedzone = s2.sealEnvelope({
      kind: s2.KIND_TASK, publicKey: hex(images.trustedzone.publicKey), keyVersion: 1, orderId: v.orderId, chainId: v.chainId, pox: v.pox,
      plaintext: Buffer.from(v.task.plaintext, 'utf8'), randomness: hybrid_kem.freshRandomness(), mlkem: standin,
    }).envelope;
    for (const [what, options, answer] of [
      ['an envelope that opens', {}, true],
      ['another order\'s task.securelock', { orderId: v.orderId + 1 }, false],
      ['a task.securelock sealed to another key', { task: toTrustedzone }, false],
      ['an opening that throws', { mlkem: throwing }, 'throws'],
      ['no task.securelock', { task: null }, false],
      ['the request\'s strings refused', { refused: true }, false],
    ]) {
      const seed = hex(images.securelock.seed);
      const { refused, ...rest } = options;
      const { app, get } = securelock({ seed, ...rest });
      if (refused) app.loadOrderMetadata = async () => { throw new Error('Invalid payload metadata type'); };
      let got;
      try {
        got = await app.answerHandover().then((value) => value, (e) => (answer === 'throws' ? 'throws' : e));
      } finally {
        halt(app);
      }
      assert.equal(got, answer, what);
      assert.equal(app.suite2_seed, null, what);
      assert.equal(app.suite2_public_key, null, what);
      assert.equal(seed.length, 32, what);
      assert.ok(seed.every((byte) => byte === 0), `${what}: the seed's Buffer holds zeros`);
      assert.equal(get(s2.READY_OBJECT) !== undefined, answer === true, what);
    }
  });

  test('a second hand-over in one process answers that the securelock holds no seed: no second ready object, the first channel kept', async (t) => {
    const { app, get } = securelock();
    assert.equal(await app.answerHandover(), true);
    const first = { probe: app.probe, channel: app.channel, ready: Buffer.from(get(s2.READY_OBJECT)) };
    const lines = [];
    t.mock.method(console, 'log', (...a) => { lines.push(a.join(' ')); });
    try {
      assert.equal(await app.answerHandover(), false);
    } finally {
      halt(app);
      halt(first);
    }
    assert.ok(lines.includes('Hand-over: this securelock holds no suite-2 seed; it answers no hand-over'), lines.join('\n'));
    assert.ok(get(s2.READY_OBJECT).equals(first.ready));
    assert.equal(app.channel, first.channel);
    assert.equal(app.probe, first.probe);
  });

  test('at the program\'s first line neither the securelock nor a module of src/ holds the seed, its digits, its expansion, its scalar or its decapsulation key: the hand-over of handover.json, then a plain task whose program asks for them', async () => {
    const seed = hex(images.securelock.seed);
    const secrets = seedSecrets(seed, standin);
    const { app, swift } = securelock({ seed });
    assert.equal(await app.answerHandover(), true);
    const payload = 'ecldTestSeek(); ecld.result("ran")';
    app._metadata.payload_metadata_obj = { has_checksum: true, checksum: checksumOf('payload', payload) };
    const found = [];
    globalThis.ecldTestSeek = () => { found.push('asked', ...secretsHeld({ app, modules: srcModules() }, secrets)); };
    try {
      let counter = 0;
      for (const [name, text] of [[s2.CLOCK_OBJECT, v.clock.plaintext], ['payload.etny.securelock', payload], ['input.txt.securelock', 'the input']]) {
        swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key: app.channel.kf, direction: s2.FORWARD, name, counter, plaintext: Buffer.from(text, 'utf8') }));
        counter += 1;
      }
      assert.equal(await app.execute(), true);
    } finally {
      delete globalThis.ecldTestSeek;
      halt(app);
    }
    assert.equal(Number(app.task_code), 0);
    assert.deepEqual(found, ['asked']);
  });

  // The Buffer of the request digest key `app` holds once its hand-over has
  // answered, held to be the vectors' key.
  const heldKey = (app) => {
    const held = app.request_digest_key;
    assert.ok(Buffer.isBuffer(held) && held.equals(vectorKey()), 'the hand-over holds the request digest key of task.securelock');
    return held;
  };
  const zeroed = (bytes) => Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.every((byte) => byte === 0);
  const NOT_UTF8 = Buffer.from([0x63, 0xff, 0x61]);

  test('after the check, whatever it answered, the securelock holds no request digest key: an order that runs, one that ends 6, one that ends 7, one whose bytes are no UTF-8 and a check that throws', async () => {
    const throwing = { get has_checksum() { throw new Error('the payload string cannot be read'); } };
    for (const [what, options, prepare, outcome] of [
      ['an order that runs', {}, (r) => stageRun(r), [true, 0]],
      ['an end of 6', { checksums: { payload: sha256(PAYLOAD), input: checksumOf('input', INPUT) } }, (r) => stageRun(r), [false, 6]],
      ['an end of 7', { checksums: { payload: checksumOf('payload', PAYLOAD), input: sha256(INPUT) } }, (r) => stageRun(r), [false, 7]],
      ['a payload that is no UTF-8', { checksums: { payload: requestDigest(vectorKey(), 'payload', NOT_UTF8), input: checksumOf('input', INPUT) } },
        (r) => stageRun(r, { texts: { 'payload.etny.securelock': NOT_UTF8 } }), [false, 6]],
      ['a check that throws', {}, (r) => { stageRun(r); r.app._metadata.payload_metadata_obj = throwing; }, ['throws', null]],
    ]) {
      const r = securelock(options);
      try {
        assert.equal(await r.app.answerHandover(), true, what);
        const held = heldKey(r.app);
        prepare(r);
        const executed = await r.app.execute().then((value) => value, () => 'throws');
        assert.equal(executed, outcome[0], what);
        if (outcome[1] !== null) assert.equal(Number(r.app.task_code), outcome[1], what);
        assert.equal(r.app.request_digest_key, null, what);
        assert.equal(held.length, 32, what);
        assert.ok(zeroed(held), `${what}: the key's Buffer holds zeros`);
      } finally {
        halt(r.app);
      }
    }
  });

  test('on every way out before the check the securelock holds no request digest key: a key set that fails its checks, a key set\'s read that throws, a ready object the store\'s put rejects, a read of the payload\'s or the input\'s object the store rejects, and each of them absent or not opening', async () => {
    // Ways out of answerHandover, the key the one its reader answered.
    for (const [what, options, prepare] of [
      ['a key set that fails its checks', { keySetAnswer: { ...tzAnswer(), keyVersion: null, publicKey: null, refusal: 'K7b' } }, () => {}],
      ['a key set\'s read that throws', { keySetAnswer: new Error('the registry\'s read failed') }, () => {}],
      ['a ready object the store\'s put rejects', {}, (r) => { r.app.putUntilTaken = async () => { throw new Error('the store refused the put'); }; }],
    ]) {
      const r = securelock(options);
      prepare(r);
      try {
        const got = await r.app.answerHandover().then((value) => value, () => 'throws');
        assert.notEqual(got, true, what);
      } finally {
        halt(r.app);
      }
      assert.equal(r.L.kept.read.length, 1, what);
      const key = r.L.kept.read[0].requestDigestKey;
      assert.equal(key.length, 32, what);
      assert.ok(zeroed(key), `${what}: the key's Buffer holds zeros`);
      assert.equal(r.app.request_digest_key, null, what);
      assert.equal(r.get(s2.READY_OBJECT), undefined, `${what}: no ready object`);
    }
    // Ways out of execute before the check.
    const rejecting = (name) => (r) => {
      stageRun(r);
      const read = r.app.storedBytes.bind(r.app);
      r.app.storedBytes = async (object) => { if (object === name) throw new Error('the store refused the read'); return read(object); };
    };
    for (const [what, prepare, outcome] of [
      ['a read of the payload\'s object the store rejects', rejecting('payload.etny.securelock'), 'throws'],
      ['a payload\'s object that is absent', (r) => stageRun(r, { absent: ['payload.etny.securelock'] }), 'throws'],
      ['a payload\'s object that does not open', (r) => stageRun(r, { other: ['payload.etny.securelock'] }), false],
      ['a read of the input\'s object the store rejects', rejecting('input.txt.securelock'), 'throws'],
      ['an input\'s object that is absent', (r) => stageRun(r, { absent: ['input.txt.securelock'] }), 'throws'],
      ['an input\'s object that does not open', (r) => stageRun(r, { other: ['input.txt.securelock'] }), false],
    ]) {
      const r = securelock();
      try {
        assert.equal(await r.app.answerHandover(), true, what);
        const held = heldKey(r.app);
        prepare(r);
        assert.equal(await r.app.execute().then((value) => value, () => 'throws'), outcome, what);
        assert.equal(r.app.request_digest_key, null, what);
        assert.ok(zeroed(held), `${what}: the key's Buffer holds zeros`);
        assert.equal(r.get(s2.STARTED_OBJECT), undefined, `${what}: no mark`);
      } finally {
        halt(r.app);
      }
    }
  });

  test('at the program\'s first line neither the securelock nor a module of src/ holds the request digest key, its digits or the plaintext of task.securelock: the hand-over of handover.json, then a plain task whose program asks for them', async () => {
    const { app, swift } = securelock();
    const digits = JSON.parse(v.task.plaintext).request_digest_key;
    const secrets = { requestDigestKey: vectorKey(), digits: Buffer.from(digits, 'latin1') };
    assert.equal(await app.answerHandover(), true);
    const payload = 'ecldTestSeek(); ecld.result("ran")';
    app._metadata.payload_metadata_obj = { has_checksum: true, checksum: checksumOf('payload', payload) };
    const found = [];
    globalThis.ecldTestSeek = () => {
      const roots = { app, modules: srcModules() };
      found.push('asked', ...secretsHeld(roots, secrets), ...textHeld(roots, v.task.plaintext).map((at) => `${at}: the plaintext`));
    };
    try {
      stageRun({ app, swift }, { texts: { 'payload.etny.securelock': payload } });
      assert.equal(await app.execute(), true);
    } finally {
      delete globalThis.ecldTestSeek;
      halt(app);
    }
    assert.equal(Number(app.task_code), 0);
    assert.deepEqual(found, ['asked']);
  });

  test('the opened plaintext of task.securelock holds zeros once answerHandover has answered, for a plaintext that is read and for the two refused ones, and so do the key, the base nonce and the exporter secret of its context, for a hand-over that is answered, a key set that fails its checks and a key set\'s read that throws', async () => {
    const refused = (name) => hex(v.refusals.find((r) => r.name === name).envelope);
    for (const [what, options, answer] of [
      ['a hand-over that is answered', {}, true],
      ['a task.securelock of the six members', { task: refused('task-of-six-members') }, false],
      ['a task.securelock whose key is upper-case hex', { task: refused('task-key-upper-case') }, false],
      ['a key set that fails its checks', { keySetAnswer: { ...tzAnswer(), keyVersion: null, publicKey: null, refusal: 'K7b' } }, false],
      ['a key set\'s read that throws', { keySetAnswer: new Error('the registry\'s read failed') }, 'throws'],
    ]) {
      const r = securelock(options);
      let got;
      try {
        got = await r.app.answerHandover().then((value) => value, () => 'throws');
      } finally {
        halt(r.app);
      }
      assert.equal(got, answer, what);
      assert.equal(r.L.kept.opened.length, 1, what);
      const opened = r.L.kept.opened[0];
      assert.equal(opened.why, null, what);
      assert.ok(zeroed(opened.plaintext), `${what}: the plaintext's Buffer holds zeros`);
      for (const part of ['key', 'baseNonce', 'exporterSecret']) assert.ok(zeroed(opened.context[part]), `${what}: the context's ${part} holds zeros`);
      assert.equal(r.app.request_digest_key, answer === true ? r.L.kept.read[0].requestDigestKey : null, what);
    }
  });

  test('the built template holds the request digest key from the read of task.securelock\'s plaintext, uses it in the check alone, and lets it go between the check and the next statement', () => {
    let built = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
    built = built.split('__ETNY_CHAIN_ID__').join('31337').replace(/__[A-Z][A-Z0-9_]*__/g, 'x');
    assert.doesNotThrow(() => new vm.Script(built, { filename: 'securelock.js' }));
    const part = (from, to) => {
      const start = built.indexOf(from);
      assert.ok(start >= 0, from);
      return built.slice(start, built.indexOf(to, start));
    };
    const order = (text, patterns) => {
      const places = patterns.map((re) => { const i = text.search(re); assert.ok(i >= 0, String(re)); return i; });
      assert.deepEqual(places, [...places].sort((a, b) => a - b), patterns.map(String).join(' < '));
    };
    assert.deepEqual(built.split('\n').filter((line) => /this\.request_digest_key\b/.test(line)).map((line) => line.trim()), [
      'this.request_digest_key = null;',
      'const holds = (role, bytes, checksum) => task_digest.checksumHolds(checksum, task_digest.requestDigest(this.request_digest_key, role).update(bytes).digest());',
      'if (this.request_digest_key !== null) this.request_digest_key.fill(0);',
      'this.request_digest_key = null;',
      'this.request_digest_key = binding === null ? null : binding.requestDigestKey;',
    ]);
    const handoverPart = part('    async answerHandover() {', '    async stopProbe() {');
    order(handoverPart, [/s2\.readTaskPlaintext\(task\.plaintext, this\.order_id\)/, /\} finally \{\n\s+if \(task\.plaintext !== null\) task\.plaintext\.fill\(0\);\n\s+\}/,
      /this\.request_digest_key = binding/, /await trustedzoneKeySet\(/, /answeredHandover = true;\n\s+return true;/, /\} finally \{\n\s+if \(!answeredHandover\) this\.dropRequestDigestKey\(\);\n\s+\}/,
      /\} finally \{\n\s+if \(task !== null && task\.context !== null\) \{\n\s+for \(const part of \[task\.context\.key, task\.context\.baseNonce, task\.context\.exporterSecret\]\) part\.fill\(0\);/]);
    const validate = part('    validateClientPayload(payloadBytes, inputBytes) {', '    static PAYLOAD_NOT_TEXT');
    order(validate, [/end = this\.checksumEnd\(payloadBytes, inputBytes\);\n\s+\} finally \{\n\s+this\.dropRequestDigestKey\(\);\n\s+\}/, /isUtf8\(payloadBytes\)/]);
    const execute = part('    async execute() {', 'function attachTaskAttestation(');
    order(execute, [/await this\.forwardBytes\('payload\.etny'\)/, /refused = this\.validateClientPayload\(payloadBytes, inputBytes\);\n\s+\} finally \{\n\s+this\.dropRequestDigestKey\(\);\n\s+\}/,
      /this\.sessionConfig\(\)/, /this\.configureStateRegistry\(\)/, /this\.markStart\(\)/, /await executeTask\(payload_data, input_data\)/]);
    const main = part('async function execute() {', '\n}\n');
    order(main, [/await app\.answerHandover\(\)/, /try \{\n\s+await app\.waitForPayloadAndInput\(\);\n\s+\} catch \(e\) \{\n\s+app\.dropRequestDigestKey\(\);\n\s+throw e;\n\s+\}/, /await app\.execute\(\)/]);
  });

  test('the built template reads the seed\'s file as its bytes, lets the seed go between the opening of task.securelock and the next statement, and reads the order\'s program only after the hand-over', () => {
    let built = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
    for (const [token, value] of Object.entries({ __ETNY_CHAIN_ID__: '31337', __ETNY_NETWORK_TYPE__: 'testnet_cas' })) built = built.split(token).join(value);
    built = built.replace(/__[A-Z][A-Z0-9_]*__/g, 'x');
    assert.doesNotThrow(() => new vm.Script(built, { filename: 'securelock.js' }));
    const part = (from, to) => {
      const start = built.indexOf(from);
      assert.ok(start >= 0, from);
      return built.slice(start, built.indexOf(to, start));
    };
    const order = (text, patterns) => {
      const places = patterns.map((re) => { const i = text.search(re); assert.ok(i >= 0, String(re)); return i; });
      assert.deepEqual(places, [...places].sort((a, b) => a - b), patterns.map(String).join(' < '));
    };
    // The file: one read, its path the one argument, so its bytes.
    const load = part('    loadSuite2Seed() {', '    dropSuite2Seed() {');
    assert.deepEqual([...load.matchAll(/readAndEmpty\(([^)]*)\)/g)].map((m) => m[1]), ['this.suite2_seed_file']);
    assert.doesNotMatch(load, /toString|\.test\(|\.exec\(|\.match\(|BigInt|'hex'/);
    assert.deepEqual([...load.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]), ['errorClass(e)', 'errorClass(e)']);
    order(load, [/const seed = seedOfDigits\(digits\);/, /digits\.fill\(0\);/, /hybrid_kem\.publicKeyOf\(seed, mlkem\)/]);
    const decode = part('function seedOfDigits(digits) {', 'class EtnySecureLock {');
    assert.doesNotMatch(decode, /toString|BigInt|parseInt|Number\(|String\(|\.test\(/);
    // The seed's member: set, used once by the opening, and let go.
    assert.deepEqual(built.split('\n').filter((line) => /this\.suite2_seed\b(?!_file)/.test(line)).map((line) => line.trim()), [
      'this.suite2_seed = null;',
      'this.suite2_seed = seed;',
      'if (this.suite2_seed !== null) this.suite2_seed.fill(0);',
      'this.suite2_seed = null;',
      'kind: s2.KIND_TASK, orderId: this.order_id, seed: this.suite2_seed,',
    ]);
    const handover = part('    async answerHandover() {', '    async stopProbe() {');
    order(handover, [/this\.suite2_public_key === null/, /s2\.openEnvelope\(taskBytes, \{/, /\} finally \{\n\s+this\.dropSuite2Seed\(\);\n\s+\}/, /s2\.readTaskPlaintext\(/, /await trustedzoneKeySet\(/, /s2\.sealEnvelope\(/]);
    // The run: the keys, the harvest, the .env, the CAS check, the hand-over,
    // then the payload's wait; the program read and run in execute().
    const main = part('async function execute() {', '\n}\n');
    order(main, [/app\.holdKeys\(\)/, /app\.printPublicCert\(\)/, /await app\.readEnv\(\)/, /await app\.create\(\)/, /await app\.answerHandover\(\)/, /await app\.waitForPayloadAndInput\(\)/, /await app\.execute\(\)/]);
    const execute = part('    async execute() {', 'function attachTaskAttestation(');
    order(execute, [/await this\.forwardBytes\('payload\.etny'\)/, /await this\.forwardBytes\('input\.txt'\)/, /this\.validateClientPayload\(/, /await executeTask\(payload_data, input_data\)/]);
    assert.doesNotMatch(handover, /executeTask|runSession|payload\.etny|waitForPayloadAndInput/);
  });
});

// The mark of the program's start (handover.json clock, started,
// securelock[0], [3] and [4]; vectors.objects, marks, beforeMark, sequence):
// the template's securelock after its hand-over, with the channel of the
// vectors' Kf and Kb and order 7, over MemSwift. The stand-in trustedzone
// stages its forward objects under Kf at its counters; the securelock's
// wait of a second moves a clock of the test (seconds) and sleeps not; the
// store's puts, the probe's busy flags and the program's own call
// (ecldTestEvents) are recorded in one list in their order.
test.describe('the mark of the program\'s start', { skip }, () => {
  const v = handover && handover.vectors;
  const zeroX = (bytes) => `0x${Buffer.from(bytes).toString('hex')}`;
  const objectOf = (name) => v.objects.find((o) => o.name === name);
  const PAYLOAD = 'ecldTestEvents.push(["program"]); ecld.result("ran " + ecld.input)';
  const SESSION_PAYLOAD = 'ecldTestEvents.push(["program"]); ecld.onInput = async (data) => "reply to " + data; "context"';
  const INPUT = 'the input';
  const REFUSED = [20, 'INVALID CLOCK SIGNATURE'];
  // The config of handover.json objects.plaintexts.config: compact JSON of
  // its three members.
  const sessionConfig = () => `{"order_id":${v.orderId},"close_after_seconds":3600,"max_messages":256}`;
  const storeError = (message, code) => Object.assign(new Error(message), { code });

  test.afterEach(() => { delete globalThis.ecldTestEvents; });

  // A securelock after its hand-over, of a session where `session`, holding
  // a Buffer of its own of the vectors' request digest key, under which the
  // order's checksums of `payload` and `input` are made.
  // `refuseMarkPuts` puts of the mark the store does not take: the first by
  // its answer, the others by an error of the client.
  function run({ payload = PAYLOAD, input = INPUT, refuseMarkPuts = 0, session = false } = {}) {
    const keys = { kf: hex(v.ready.kf), kb: hex(v.ready.kb) };
    const L = loadTemplate({ keySetAnswer: null });
    const swift = new L.mods.esrLocal.MemSwift(null);
    const events = [];
    globalThis.ecldTestEvents = events;
    const put = swift.putFileContent.bind(swift);
    let refused = 0;
    swift.putFileContent = async (bucket, name, prefix, data) => {
      if (name === s2.STARTED_OBJECT && refused < refuseMarkPuts) {
        refused += 1;
        events.push(['refused', name, Buffer.from(data)]);
        throw refused === 1 ? storeError('Access Denied.', 'AccessDenied') : storeError('socket hang up', 'ECONNRESET');
      }
      events.push(['put', name, Buffer.from(data)]);
      return put(bucket, name, prefix, data);
    };
    const app = new L.EtnySecureLock(swift);
    app.order_id = BigInt(v.orderId);
    app.task_binding = { order_id: v.orderId, challenge: v.enclaveChallenge };
    app.task_caller = v.caller;
    app.request_digest_key = vectorKey();
    app.channel = new s2.HandoverChannel(keys);
    app.probe = { busyStart: (phase) => events.push(['busy', phase]), busyEnd: () => events.push(['idle']) };
    const clock = { seconds: 0 };
    app.wait = async (ms) => { clock.seconds += ms / 1000; };
    app._metadata = {
      image_metadata: `v3:QmSecurelock:${TZ_NAME}`,
      payload_metadata_obj: { has_checksum: true, checksum: checksumOf('payload', payload) },
      input_metadata_obj: { has_checksum: true, checksum: checksumOf('input', input), ipfs_hash: 'QmInput' },
      session,
    };
    let next = 0;
    // The trustedzone's forward object `name` of the text or the bytes
    // `text` under Kf (or `key`) at its next counter (or `counter`).
    const stage = (name, text, { key = keys.kf, counter = next } = {}) => {
      swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key, direction: s2.FORWARD, name, counter, plaintext: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8') }));
      next = counter + 1;
    };
    const get = (name) => swift._store.get(`${BUCKET}/${name}`);
    const read = (name) => s2.readObject(get(name), { key: keys.kb, direction: s2.BACK, name, last: null });
    const putNames = () => events.filter((e) => e[0] === 'put').map((e) => e[1]);
    const programRan = () => events.some((e) => e[0] === 'program');
    return { L, app, swift, events, clock, stage, get, read, putNames, programRan, payload, input };
  }

  // A plain task's forward objects in the trustedzone's order: the clock
  // (`clock` in the place of staging it), the payload, the input.
  function stagePlain(r, clock = () => r.stage(s2.CLOCK_OBJECT, v.clock.plaintext)) {
    clock();
    r.stage('payload.etny.securelock', r.payload);
    r.stage('input.txt.securelock', r.input);
  }

  // The run as the template's main makes it after the payload wait:
  // execute(), then the result unless the transfer control stopped it.
  async function finish(r) {
    const executed = await r.app.execute();
    if (!r.app.transferred) await r.app.saveResult();
    return executed;
  }

  // An end before any program: no mark, nothing run, the result at counter
  // 0 and its code, `code`, at 1.
  function assertEndBeforeProgram(r, code, what) {
    assert.equal(r.get(s2.STARTED_OBJECT), undefined, `${what}: no mark`);
    assert.ok(!r.events.some((e) => e[1] === s2.STARTED_OBJECT), `${what}: no put of the mark`);
    assert.equal(r.programRan(), false, `${what}: nothing run`);
    assert.equal(r.read('result.txt.securelock').counter, 0n, what);
    const sealedCode = r.read('result_code.txt.securelock');
    assert.equal(sealedCode.counter, 1n, what);
    assert.equal(sealedCode.plaintext.toString('utf8'), String(code), what);
  }

  async function until(cond, what) {
    for (let i = 0; i < 100000 && !cond(); i += 1) await Promise.resolve();
    assert.ok(cond(), what);
  }

  async function ticks(t, n, ms = 2000) {
    for (let i = 0; i < n; i += 1) {
      t.mock.timers.tick(ms);
      await settle();
    }
  }

  test('handover.json objects clock, started, result and result-code and marks mark: the clock read under Kf at counter 0, the mark markStart seals over its bytes, then the result and its code saveResult seals over the same channel', async () => {
    const r = run();
    r.swift._store.set(`${BUCKET}/${s2.CLOCK_OBJECT}`, hex(objectOf('clock').hex));
    assert.deepEqual(s2.readClockPlaintext(Buffer.from(objectOf('clock').plaintext.text, 'utf8'), v.orderId), { block: v.clock.block, hash: v.clock.hash });
    assert.equal(await r.app.markStart(), null);
    assert.equal(String(r.app.channel.lastForward.get(s2.CLOCK_OBJECT)), objectOf('clock').expected.counter);
    assert.equal(zeroX(r.get(s2.STARTED_OBJECT)), objectOf('started').hex);
    r.app.task_result = 'Hello, World!';
    r.app.task_code = 0;
    await r.app.saveResult();
    assert.equal(zeroX(r.get('result.txt.securelock')), objectOf('result').hex);
    assert.equal(zeroX(r.get('result_code.txt.securelock')), objectOf('result-code').hex);
    assert.deepEqual(r.putNames(), [s2.STARTED_OBJECT, 'result.txt.securelock', 'result_code.txt.securelock']);
    const mark = v.marks.vectors.find((m) => m.name === 'mark');
    assert.equal(zeroX(r.get(s2.STARTED_OBJECT)), mark.hex);
    const taken = s2.readObject(hex(mark.hex), { key: hex(v.ready.kb), direction: s2.BACK, name: mark.readUnder, last: null });
    const clock = s2.readClockPlaintext(taken.plaintext, v.orderId);
    assert.ok(v.marks.anchors.includes(taken.plaintext.toString('utf8')));
    assert.deepEqual({ taken: true, counter: String(taken.counter), block: String(clock.block), hash: clock.hash }, mark.expected);
  });

  test('handover.json beforeMark end-before-program: the securelock\'s end of code 20 seals the result at counter 0 and its code at 1, the vector\'s bytes', async () => {
    const before = v.beforeMark.vectors.find((b) => b.name === 'end-before-program');
    assert.deepEqual(before.expected, { adopted: true, field20: '0' });
    // Its own end: no clock in the store once the payload and the input are.
    const r = run();
    stagePlain(r);
    r.swift._store.delete(`${BUCKET}/${s2.CLOCK_OBJECT}`);
    assert.equal(await finish(r), false);
    assert.deepEqual([Number(r.app.task_code), r.app.task_result], REFUSED);
    assertEndBeforeProgram(r, 20, 'the clock absent');
    assert.equal(zeroX(r.get('result_code.txt.securelock')), before.resultCode.hex);
    // The vector's result text, sealed by saveResult with no mark.
    const own = run();
    own.app.task_code = 20;
    own.app.task_result = 'Hello, World!';
    await own.app.saveResult();
    assert.equal(zeroX(own.get('result.txt.securelock')), before.result.hex);
    assert.equal(zeroX(own.get('result_code.txt.securelock')), before.resultCode.hex);
  });

  test('handover.json beforeMark under the Node stack\'s names: the result after a mark at counter 1 and its code 0 at 2, and the pair of a second start under its Kb, are the bytes the securelock seals', async () => {
    const after = v.beforeMark.vectors.find((b) => b.name === 'result-after-mark');
    const r = run();
    r.stage(s2.CLOCK_OBJECT, v.clock.plaintext);
    assert.equal(await r.app.markStart(), null);
    r.app.task_code = 0;
    r.app.task_result = 'Hello, World!';
    await r.app.saveResult();
    assert.equal(zeroX(r.get('result.txt.securelock')), after.result.hex);
    assert.equal(zeroX(r.get('result_code.txt.securelock')), after.resultCode.hex);
    assert.deepEqual(after.thenMark, { rule: after.thenMark.rule, result: { opens: true, counter: '1' }, resultCode: { opens: true, counter: '2' } });
    const pair = v.beforeMark.vectors.find((b) => b.name === 'second-start-pair');
    const second = run();
    second.app.channel = new s2.HandoverChannel({ kf: hex(v.secondStart.kf), kb: hex(v.secondStart.kb) });
    second.app.task_code = 20;
    second.app.task_result = 'Hello, World!';
    await second.app.saveResult();
    assert.equal(zeroX(second.get('result.txt.securelock')), pair.result.hex);
    assert.equal(zeroX(second.get('result_code.txt.securelock')), pair.resultCode.hex);
    assert.deepEqual(pair.expected, { adopted: false });
  });

  test('handover.json sequence: the names and counters of the objects of a plain task, a session and a reserved successor, as the stand-in trustedzone writes them and the securelock reads and writes them; the mark once, before the program and before session.ready; the clock taken again before each session input', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
    for (const expected of v.sequence.runs) {
      const session = expected.name !== 'plain-task';
      const r = run({ payload: session ? SESSION_PAYLOAD : PAYLOAD, session });
      const texts = {
        'session.config.securelock': sessionConfig(),
        [s2.CLOCK_OBJECT]: v.clock.plaintext,
        'payload.etny.securelock': r.payload,
        'input.txt.securelock': r.input,
        'session.input.0.securelock': 'first',
        'session.input.1.securelock': 'second',
        'session.control.securelock': 'close',
      };
      const forward = expected.objects.filter((o) => o.direction === s2.FORWARD);
      const back = expected.objects.filter((o) => o.direction === s2.BACK);
      // The objects up to the input's are staged before the run; each later
      // one once the securelock answered what came before it, as the
      // trustedzone writes them: a session input with the clock before it
      // after session.ready or the output before it, the control after the
      // last output.
      const head = forward.slice(0, forward.findIndex((o) => o.name === 'input.txt.securelock') + 1);
      for (const o of head) r.stage(o.name, texts[o.name], { counter: o.counter });
      const executing = finish(r);
      const clocksTaken = [];
      let pending = [];
      let lastInput = null;
      for (const o of forward.slice(head.length)) {
        pending.push(o);
        const input = /^session\.input\.(\d+)\.securelock$/.exec(o.name);
        if (input === null && o.name !== 'session.control.securelock') continue;
        const after = input === null ? `session.output.${lastInput}.securelock`
          : Number(input[1]) === 0 ? 'session.ready.securelock' : `session.output.${Number(input[1]) - 1}.securelock`;
        await until(() => r.get(after) !== undefined, `${expected.name}: ${after} staged`);
        for (const p of pending) r.stage(p.name, texts[p.name], { counter: p.counter });
        if (input !== null) lastInput = Number(input[1]);
        pending = [];
        await ticks(t, 1);
        if (input !== null) {
          await until(() => r.get(`session.output.${lastInput}.securelock`) !== undefined, `${expected.name}: output ${lastInput}`);
          clocksTaken.push(r.app.channel.lastForward.get(s2.CLOCK_OBJECT));
        }
      }
      assert.equal(await executing, true, expected.name);
      assert.equal(Number(r.app.task_code), 0, expected.name);
      assert.deepEqual(r.putNames().filter((name) => back.some((o) => o.name === name)), back.map((o) => o.name), expected.name);
      for (const o of back) assert.equal(r.read(o.name).counter, BigInt(o.counter), `${expected.name}: ${o.name}`);
      for (const o of forward) {
        const last = Math.max(...forward.filter((f) => f.name === o.name).map((f) => f.counter));
        assert.equal(r.app.channel.lastForward.get(o.name), BigInt(last), `${expected.name}: ${o.name}`);
      }
      // Before each session input the clock written before it was taken.
      const clocks = forward.filter((o) => o.name === s2.CLOCK_OBJECT).map((o) => BigInt(o.counter));
      assert.deepEqual(clocksTaken, clocks.slice(1), `${expected.name}: the clocks taken`);
      const at = (kind, name) => r.events.findIndex((e) => e[0] === kind && (name === undefined || e[1] === name));
      assert.equal(r.events.filter((e) => e[1] === s2.STARTED_OBJECT).length, 1, `${expected.name}: one put of the mark`);
      assert.ok(at('put', s2.STARTED_OBJECT) < at('busy') && at('busy') < at('program'), `${expected.name}: the mark, then the busy flag, then the program`);
      if (session) assert.ok(at('program') < at('put', 'session.ready.securelock'), `${expected.name}: the program's first run before session.ready`);
    }
  });

  test('no program code runs before the store took the mark: a store that refuses the first two puts gets three puts of the same bytes a second apart, then the program runs; the heartbeat is idle until it does', async () => {
    const r = run({ refuseMarkPuts: 2 });
    stagePlain(r);
    assert.equal(await finish(r), true);
    const marks = r.events.filter((e) => e[1] === s2.STARTED_OBJECT);
    assert.deepEqual(marks.map((e) => e[0]), ['refused', 'refused', 'put']);
    assert.ok(marks.every((e) => e[2].equals(marks[0][2])), 'the same bytes at every put');
    assert.equal(r.clock.seconds, 2);
    const order = r.events.map((e) => (e[0] === 'put' || e[0] === 'refused' ? `${e[0]} ${e[1]}` : e.join(' ')));
    assert.deepEqual(order.slice(0, 6), [`refused ${s2.STARTED_OBJECT}`, `refused ${s2.STARTED_OBJECT}`, `put ${s2.STARTED_OBJECT}`, 'busy T', 'program', 'idle']);
    assert.equal(r.read(s2.STARTED_OBJECT).plaintext.toString('utf8'), v.clock.plaintext);
    assert.deepEqual([r.read('result.txt.securelock').counter, r.read('result_code.txt.securelock').counter], [1n, 2n]);
  });

  test('a clock that is absent, sealed under another key, with one bit changed, of another order, with white space or with an upper-case hash ends the run: code 20 over INVALID CLOCK SIGNATURE, no mark, nothing run', async () => {
    const text = v.clock.plaintext;
    const cases = {
      absent: () => {},
      'sealed under another key': (r) => r.stage(s2.CLOCK_OBJECT, text, { key: crypto.randomBytes(32) }),
      'one bit changed': (r) => { r.stage(s2.CLOCK_OBJECT, text); r.get(s2.CLOCK_OBJECT)[60] ^= 0x01; },
      'another order\'s': (r) => r.stage(s2.CLOCK_OBJECT, text.replace(`"order_id":${v.orderId}`, `"order_id":${v.orderId + 1}`)),
      'with white space': (r) => r.stage(s2.CLOCK_OBJECT, text.replace(',"block":', ', "block":')),
      'with an upper-case hash': (r) => r.stage(s2.CLOCK_OBJECT, text.replace(v.clock.hash, v.clock.hash.toUpperCase())),
    };
    for (const [what, clock] of Object.entries(cases)) {
      const r = run();
      stagePlain(r, () => clock(r));
      assert.equal(await finish(r), false, what);
      assert.deepEqual([Number(r.app.task_code), r.app.task_result], REFUSED, what);
      assertEndBeforeProgram(r, 20, what);
      assert.equal(r.clock.seconds, 0, `${what}: read once`);
    }
  });

  test('readClockPlaintext: the three members in their order with no white space, plain decimals of at most 2^53 - 1, the hash 64 lower-case hex digits, order_id the order', () => {
    const text = v.clock.plaintext;
    const take = (t) => s2.readClockPlaintext(Buffer.from(t, 'utf8'), v.orderId);
    assert.deepEqual(take(text), { block: v.clock.block, hash: v.clock.hash });
    assert.deepEqual(take(text.replace(`"block":${v.clock.block}`, '"block":9007199254740991')), { block: 9007199254740991, hash: v.clock.hash });
    for (const other of [
      text.replace(`"block":${v.clock.block}`, '"block":9007199254740992'),
      text.replace(`"block":${v.clock.block}`, `"block":0${v.clock.block}`),
      text.replace(`"block":${v.clock.block}`, `"block":"${v.clock.block}"`),
      text.replace(`"block":${v.clock.block}`, `"block":${v.clock.block}.0`),
      text.replace('"hash":"', '"hash":"0x'),
      text.replace(v.clock.hash, v.clock.hash.slice(2)),
      `{"block":${v.clock.block},"order_id":${v.orderId},"hash":"${v.clock.hash}"}`,
      text.replace('}', ',"extra":1}'),
      `${text}\n`,
      text.replace(`"order_id":${v.orderId}`, `"order_id":0${v.orderId}`),
    ]) {
      assert.equal(take(other), null, other);
    }
    assert.equal(s2.readClockPlaintext(Buffer.from(text, 'utf8'), v.orderId + 1), null);
    assert.equal(s2.readClockPlaintext(Buffer.from([...Buffer.from(text, 'utf8')].map((b) => (b === 0x37 ? 0xb7 : b))), v.orderId), null);
  });

  test('the waits for task.securelock, the payload and the input have no end of their own: they go on past 3,600 seconds, a presence check the store does not answer made again a second later', async (t) => {
    t.mock.method(console, 'log', () => {});
    const r = run();
    let checks = 0;
    r.swift.isObjectInBucket = async (bucket, name) => {
      checks += 1;
      if (checks % 10 === 3) throw storeError('connect ECONNREFUSED', 'ECONNREFUSED');
      const at = { [s2.TASK_OBJECT]: 3700, 'payload.etny.securelock': 7300, 'input.txt.securelock': 7400 }[name];
      return [null, r.clock.seconds >= at];
    };
    await r.app.waitForObjectInBucket(s2.TASK_OBJECT);
    assert.equal(r.clock.seconds, 3700);
    await r.app.waitForPayloadAndInput();
    assert.equal(r.clock.seconds, 7400);
    assert.equal(checks, 7400);
  });

  test('a read of the clock that the store does not answer is made again every second; the mark and the program follow once it answers', async () => {
    const r = run();
    stagePlain(r);
    let reads = 0;
    const getBytes = r.swift.getFileContentBytes.bind(r.swift);
    r.swift.getFileContentBytes = async (bucket, name) => {
      if (name === s2.CLOCK_OBJECT && ++reads <= 2) throw storeError('socket hang up', reads === 1 ? 'ECONNREFUSED' : 'ECONNRESET');
      return getBytes(bucket, name);
    };
    assert.equal(await finish(r), true);
    assert.deepEqual([reads, r.clock.seconds], [3, 2]);
    assert.equal(Number(r.app.task_code), 0);
    assert.equal(r.read(s2.STARTED_OBJECT).plaintext.toString('utf8'), v.clock.plaintext);
    assert.ok(r.programRan());
  });

  test('every end before the program writes no mark and seals the result at counter 0 and its code at 1: a payload or an input that does not open (20), a checksum (6, 7), a payload or an input that is no UTF-8 under its checksum (6, 7), a session\'s config absent, not opening or outside its form (20), a failure of the securelock\'s own (1)', async () => {
    const other = { key: crypto.randomBytes(32) };
    const clockFirst = (r) => r.stage(s2.CLOCK_OBJECT, v.clock.plaintext);
    const config = (text, options) => (r) => { r.stage('session.config.securelock', text, options); stagePlain(r); };
    const NOT_UTF8 = Buffer.from([0x63, 0xff, 0x61]);
    const CONFIG_END = [20, 'INVALID CONFIG SIGNATURE'];
    const ends = {
      'the payload not opening': [[20, 'INVALID PAYLOAD SIGNATURE'], (r) => { clockFirst(r); r.stage('payload.etny.securelock', r.payload, other); r.stage('input.txt.securelock', r.input); }],
      'the input not opening': [[20, 'INVALID INPUT SIGNATURE'], (r) => { clockFirst(r); r.stage('payload.etny.securelock', r.payload); r.stage('input.txt.securelock', r.input, other); }],
      'the payload\'s checksum': [[6, 'PAYLOAD CHECKSUM DOESN\'T MATCH'], (r) => { clockFirst(r); r.stage('payload.etny.securelock', `${r.payload};`); r.stage('input.txt.securelock', r.input); }],
      'the input\'s checksum': [[7, 'INPUT CHECKSUM DOESN\'T MATCH'], (r) => { clockFirst(r); r.stage('payload.etny.securelock', r.payload); r.stage('input.txt.securelock', `${r.input}.`); }],
      'a payload that is no UTF-8 under its checksum': [[6, 'PAYLOAD DOES NOT DECRYPT TO UTF-8 TEXT'], stagePlain, { payload: NOT_UTF8 }],
      'an input that is no UTF-8 under its checksum': [[7, 'INPUT DOES NOT DECRYPT TO UTF-8 TEXT'], stagePlain, { input: NOT_UTF8 }],
      'session.config absent': [CONFIG_END, (r) => stagePlain(r), { session: true }],
      'session.config not opening': [CONFIG_END, config(sessionConfig(), other), { session: true }],
      'session.config with a fourth member': [CONFIG_END, config(sessionConfig().replace(',"max_messages"', ',"input_cutoff_seconds":3000,"max_messages"')), { session: true }],
      'session.config with white space': [CONFIG_END, config(sessionConfig().replace(',"max_messages"', ', "max_messages"')), { session: true }],
      'session.config with reserved': [CONFIG_END, config(sessionConfig().replace('}', ',"reserved":true}')), { session: true }],
      'session.config of another order': [CONFIG_END, config(sessionConfig().replace(`"order_id":${v.orderId}`, `"order_id":${v.orderId + 1}`)), { session: true }],
    };
    for (const [what, [end, prepare, options = {}]] of Object.entries(ends)) {
      const r = run(options);
      prepare(r);
      assert.equal(await finish(r), false, what);
      assert.deepEqual([Number(r.app.task_code), r.app.task_result], end, what);
      assertEndBeforeProgram(r, end[0], what);
      assert.equal(r.app.channel.lastForward.has(s2.CLOCK_OBJECT), false, `${what}: the clock not read`);
    }
    // A failure of its own: an error out of the run, reported by reportFailure.
    const r = run();
    stagePlain(r);
    r.app.configureStateRegistry = () => { throw new Error('the state registry failed'); };
    const failure = await r.app.execute().then(() => null, (e) => e);
    assert.ok(failure instanceof Error);
    await r.L.reportFailure(r.app, failure);
    assert.equal(Number(r.app.task_code), 1);
    assertEndBeforeProgram(r, 1, 'a failure of its own');
  });

  test('a program that fails to load or throws, a plain task\'s or a session\'s, ends after the mark: the result at counter 1 and its code at 2', async () => {
    for (const [what, payload, config, code] of [
      ['a plain task that does not parse', 'let marker = 1 x', null, 3],
      ['a plain task that throws', 'throw new Error("refused")', null, 4],
      ['a session whose first run throws', 'throw new Error("refused")', sessionConfig(), 4],
    ]) {
      const r = run({ payload, session: config !== null });
      if (config) r.stage('session.config.securelock', config);
      stagePlain(r);
      await finish(r);
      assert.equal(Number(r.app.task_code), code, what);
      assert.equal(r.read(s2.STARTED_OBJECT).counter, 0n, what);
      assert.deepEqual([r.read('result.txt.securelock').counter, r.read('result_code.txt.securelock').counter], [1n, 2n], what);
      assert.equal(r.get('session.ready.securelock'), undefined, what);
    }
  });

  test('a session whose clock is not read ends as a payload that fails to load: code 20 over INVALID CLOCK SIGNATURE, no session.ready, no mark, nothing run', async () => {
    const r = run({ payload: SESSION_PAYLOAD, session: true });
    r.stage('session.config.securelock', sessionConfig());
    stagePlain(r, () => {});
    assert.equal(await finish(r), true);
    assert.deepEqual([Number(r.app.task_code), r.app.task_result], REFUSED);
    assert.equal(r.get('session.ready.securelock'), undefined);
    assertEndBeforeProgram(r, 20, 'a session without a clock');
  });

  test('a session the transfer control stops exits as it does without the mark: the mark and session.ready written, no result', async () => {
    const r = run({ payload: SESSION_PAYLOAD, session: true });
    r.stage('session.config.securelock', sessionConfig());
    stagePlain(r);
    r.stage('session.control.securelock', 'transfer');
    assert.equal(await finish(r), true);
    assert.equal(r.app.transferred, true);
    assert.deepEqual(r.putNames(), [s2.STARTED_OBJECT, 'session.ready.securelock']);
  });

  test('a plain task reads no config, whatever its store holds: a config object, one that does not open, runs the task', async () => {
    for (const key of [hex(v.ready.kf), crypto.randomBytes(32)]) {
      const r = run();
      r.stage('session.config.securelock', sessionConfig(), { key });
      stagePlain(r);
      assert.equal(await finish(r), true);
      assert.equal(Number(r.app.task_code), 0);
      assert.equal(r.app.channel.lastForward.has('session.config.securelock'), false);
      assert.ok(r.programRan());
    }
  });

  test('a read of the payload or of the input the store does not answer twice is made again a second later: no 20, the task runs', async () => {
    for (const name of ['payload.etny.securelock', 'input.txt.securelock']) {
      const r = run();
      stagePlain(r);
      let reads = 0;
      const getBytes = r.swift.getFileContentBytes.bind(r.swift);
      r.swift.getFileContentBytes = async (bucket, object) => {
        if (object === name && ++reads <= 2) throw storeError('socket hang up', reads === 1 ? 'ECONNRESET' : 'SlowDown');
        return getBytes(bucket, object);
      };
      assert.equal(await finish(r), true, name);
      assert.deepEqual([reads, r.clock.seconds, Number(r.app.task_code)], [3, 2, 0], name);
      assert.ok(r.programRan(), name);
    }
  });

  test('readConfigPlaintext: the three members in their order with no white space, plain decimals of at most 2^53 - 1, order_id the order', () => {
    const text = sessionConfig();
    const take = (t) => s2.readConfigPlaintext(Buffer.from(t, 'utf8'), v.orderId);
    assert.deepEqual(take(text), { orderId: v.orderId, closeAfterSeconds: 3600, maxMessages: 256 });
    assert.deepEqual(take(`{"order_id":${v.orderId},"close_after_seconds":0,"max_messages":9007199254740991}`), { orderId: v.orderId, closeAfterSeconds: 0, maxMessages: 9007199254740991 });
    for (const other of [
      text.replace('"max_messages":256', '"max_messages":9007199254740992'),
      text.replace('3600', '03600'),
      text.replace('3600', '"3600"'),
      text.replace('3600', '3600.0'),
      text.replace('3600', '-1'),
      `{"close_after_seconds":3600,"order_id":${v.orderId},"max_messages":256}`,
      text.replace('}', ',"reserved":true}'),
      text.replace(',"max_messages":256', ''),
      `${text}\n`,
      ` ${text}`,
    ]) {
      assert.equal(take(other), null, other);
    }
    assert.equal(s2.readConfigPlaintext(Buffer.from(text, 'utf8'), v.orderId + 1), null);
  });
});
