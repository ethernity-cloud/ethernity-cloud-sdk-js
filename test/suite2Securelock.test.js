// The nodenithy securelock's suite-2 primitives against the vectors of
// pox-smart-contract-litvm spec at SOURCE_COMMIT (handover.json, key-set.json,
// proof-tags.json's request digest key),
// read with `git show` from the checkout test/helpers/litvmCheckout.js finds:
// the key pair of every image seed (hybrid_kem.js over mlkem_standin.js, the
// stand-in of the mlkem.node addon), the opening of task.securelock and its
// PSK, the ready object sealed to the trustedzone's key with the vector's
// randomness and its two directions' keys, every ECH2 object read or sealed
// (suite2_handover.js), the forgery, the second start and the envelopes'
// refusals; the value of every image, the readers' checks K1 to K7 on the
// attested and the -unsafe road and the harvest's reading (key_set.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ethers } = require('ethers');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const standin = require('./helpers/mlkem_standin');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const hybrid_kem = require(path.join(SRC, 'hybrid_kem'));
const hpke = require(path.join(SRC, 'hpke'));
const s2 = require(path.join(SRC, 'suite2_handover'));
const key_set = require(path.join(SRC, 'key_set'));

const handover = specJson('handover.json');
const keySet = specJson('key-set.json');
const proofTags = specJson('proof-tags.json');
const skip = handover && keySet && proofTags ? false : notHeld();

const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
const zeroX = (bytes) => `0x${Buffer.from(bytes).toString('hex')}`;
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();

// `count` bytes of keccak256 of "handover <label>", chained (handover.json
// vectors.labelsRule).
function bytesOf(label, count) {
  const out = [];
  let h = ethers.utils.id(`handover ${label}`);
  while (out.length < count) {
    out.push(...ethers.utils.arrayify(h));
    h = ethers.utils.keccak256(h);
  }
  return Buffer.from(out.slice(0, count));
}

test.describe('suite-2 primitives of the nodenithy securelock', { skip }, () => {
  const v = handover && handover.vectors;
  const images = keySet && keySet.vectors.images;
  const seedOf = (which) => hex(images[which].seed);
  const at = (extra) => ({ chainId: v.chainId, pox: v.pox, mlkem: standin, ...extra });

  test('key-set.json: the key pair of every image seed is its public key, its value and the value\'s SHA-256', () => {
    for (const which of ['securelock', 'trustedzone', 'anotherTrustedzone', 'unsafeTrustedzone', 'unsafeSecurelock']) {
      const { publicKey } = hybrid_kem.keyPair(seedOf(which), standin);
      assert.equal(zeroX(publicKey), images[which].publicKey, which);
      const value = key_set.valueOf(1, publicKey);
      assert.equal(zeroX(value), images[which].value, which);
      assert.equal(zeroX(sha256(value)), images[which].valueSha256, which);
      assert.equal(key_set.harvestLine(publicKey), images[which].harvestLine, which);
    }
  });

  test('handover.json task: the securelock opens task.securelock with its seed, its plaintext the seven members, the request digest key the last, its info, PSK and psk_id the vector\'s', () => {
    const task = hex(v.task.envelope);
    const opened = s2.openEnvelope(task, at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') }));
    assert.equal(opened.why, null);
    assert.ok(opened.plaintext.toString('utf8') === v.task.plaintext, 'the plaintext is the vector\'s');
    const { requestDigestKey, ...read } = s2.readTaskPlaintext(opened.plaintext, v.orderId);
    assert.deepEqual(read, { orderId: v.orderId, challenge: v.enclaveChallenge, caller: v.caller, commits: 3, newKeys: 1 });
    assert.ok(Buffer.isBuffer(requestDigestKey) && requestDigestKey.equals(hex(proofTags.vectors.requestDigestKey.key)), 'the request digest key of proof-tags.json vectors.requestDigestKey');
    assert.notEqual(requestDigestKey.buffer, opened.plaintext.buffer, 'the key is a Buffer of its own');
    assert.deepEqual(Object.keys(JSON.parse(v.task.plaintext)), [...s2.TASK_KEYS]);
    assert.equal(s2.TASK_KEYS.at(-1), 'request_digest_key');
    assert.equal(zeroX(s2.sealInfo({ chainId: v.chainId, pox: v.pox, header: task.subarray(0, 31) })), v.task.info);
    assert.equal(zeroX(s2.pskOf(opened.context)), v.task.psk);
    assert.equal(zeroX(s2.pskIdOf(task)), v.task.pskId);
    assert.equal(zeroX(hybrid_kem.decapsulate(task.subarray(31, 31 + 1665), seedOf('securelock'), standin)), v.task.sharedSecret);
  });

  test('handover.json ready: the securelock\'s ready object with the vector\'s randomness is the vector\'s envelope, and its context gives the key, the base nonce, Kf and Kb', () => {
    const task = hex(v.task.envelope);
    const opened = s2.openEnvelope(task, at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') }));
    const ready = s2.sealEnvelope(at({
      kind: s2.KIND_READY, publicKey: hex(images.trustedzone.publicKey), keyVersion: v.keys.trustedzoneKeyVersion, orderId: v.orderId,
      plaintext: Buffer.from(v.ready.plaintext, 'utf8'), psk: s2.pskOf(opened.context), pskId: s2.pskIdOf(task), randomness: hex(v.ready.randomness),
    }));
    assert.equal(zeroX(ready.envelope), v.ready.envelope);
    assert.equal(zeroX(ready.context.key), v.ready.key);
    assert.equal(zeroX(ready.context.baseNonce), v.ready.baseNonce);
    const { kf, kb } = s2.directionKeysOf(ready.context);
    assert.equal(zeroX(kf), v.ready.kf);
    assert.equal(zeroX(kb), v.ready.kb);
    assert.equal(zeroX(s2.sealInfo({ chainId: v.chainId, pox: v.pox, header: ready.envelope.subarray(0, 31) })), v.ready.info);
    // The trustedzone's reading of it: kind 0x06 under its seed, the PSK and psk_id.
    const atTrustedzone = s2.openEnvelope(ready.envelope, at({ kind: s2.KIND_READY, orderId: v.orderId, seed: seedOf('trustedzone'), psk: s2.pskOf(opened.context), pskId: s2.pskIdOf(task) }));
    assert.equal(atTrustedzone.why, null);
    assert.equal(atTrustedzone.plaintext.toString('utf8'), v.ready.plaintext);
    assert.deepEqual(s2.directionKeysOf(atTrustedzone.context), { kf, kb });
  });

  test('handover.json objects: every ECH2 object reads as the vector states; the securelock\'s back objects are the vector\'s bytes', () => {
    const kf = hex(v.ready.kf);
    const kb = hex(v.ready.kb);
    const forward = (name, last = null, key = kf) => ({ key, direction: s2.FORWARD, name, last });
    const back = (name, last = null) => ({ key: kb, direction: s2.BACK, name, last });
    const byName = Object.fromEntries(v.objects.map((o) => [o.name, o]));
    // The objects of one run: forward the clock at 0, the payload at 1 and
    // the input at 2; back the mark at 0, the result at 1 and its code at 2.
    const payloadPt = bytesOf('payload', 1048576 + 4096);
    const payload = s2.sealObject({ key: kf, direction: s2.FORWARD, name: 'payload.etny.securelock', counter: 1, plaintext: payloadPt });
    const full = s2.sealObject({ key: kf, direction: s2.FORWARD, name: 'payload.etny.securelock', counter: 1, plaintext: bytesOf('one full chunk', 1048576) });
    // The payload with the last flag on its first chunk, sealed here.
    const head = payload.subarray(0, 19 + 23);
    const flagged = Buffer.concat([head,
      hpke.seal(kf, Buffer.concat([hpke.uint(1, 8), hpke.uint(0, 4)]), Buffer.concat([head, Buffer.from([1])]), payloadPt.subarray(0, 1048576)),
      hpke.seal(kf, Buffer.concat([hpke.uint(1, 8), hpke.uint(1, 4)]), Buffer.concat([head, Buffer.from([1])]), payloadPt.subarray(1048576))]);
    assert.equal(zeroX(sha256(payload)), byName.payload.sha256);
    assert.equal(zeroX(sha256(full)), byName['payload-one-full-chunk'].sha256);
    assert.equal(zeroX(sha256(flagged)), byName['payload-last-flag-first'].sha256);
    assert.equal(byName.clock.plaintext.text, v.clock.plaintext);
    assert.equal(byName.started.plaintext.text, v.clock.plaintext);
    const channel = new s2.HandoverChannel({ kf, kb });
    assert.equal(zeroX(channel.back('run.started.securelock', Buffer.from(v.clock.plaintext, 'utf8'))), byName.started.hex);
    assert.equal(zeroX(channel.back('result.txt.securelock', Buffer.from('Hello, World!', 'utf8'))), byName.result.hex);
    assert.equal(zeroX(channel.back('result_code.txt.securelock', Buffer.from('0', 'utf8'))), byName['result-code'].hex);
    // A back object is sealed once: a second write under a name answers the
    // bytes of its first sealing, whatever its plaintext, and takes no counter.
    assert.equal(zeroX(channel.back('result.txt.securelock', Buffer.from('another text', 'utf8'))), byName.result.hex);
    assert.equal(channel.backCounter, 3n);
    const reads = {
      clock: [hex(byName.clock.hex), forward('task.clock.securelock')],
      payload: [payload, forward('payload.etny.securelock')],
      input: [hex(byName.input.hex), forward('input.txt.securelock')],
      'payload-one-full-chunk': [full, forward('payload.etny.securelock')],
      started: [hex(byName.started.hex), back('run.started.securelock')],
      result: [hex(byName.result.hex), back('result.txt.securelock')],
      'result-code': [hex(byName['result-code'].hex), back('result_code.txt.securelock')],
      'input-under-another-name': [hex(byName['input-under-another-name'].hex), forward('payload.etny.securelock')],
      'input-counter-not-above': [hex(byName['input-counter-not-above'].hex), forward('input.txt.securelock', 2)],
      'payload-last-flag-first': [flagged, forward('payload.etny.securelock')],
      'input-chunk-bit': [hex(byName['input-chunk-bit'].hex), forward('input.txt.securelock')],
      'result-as-forward': [hex(byName['result-as-forward'].hex), forward('result.txt.securelock', null, kb)],
      'input-under-kb': [hex(byName['input-under-kb'].hex), forward('input.txt.securelock', null, kb)],
    };
    assert.deepEqual(Object.keys(reads).sort(), Object.keys(byName).sort());
    for (const [name, [bytes, how]] of Object.entries(reads)) {
      const read = s2.readObject(bytes, how);
      const expected = byName[name].expected;
      if (expected.opens) {
        assert.equal(read.why, null, name);
        assert.equal(read.counter.toString(), String(expected.counter), name);
        assert.equal(zeroX(sha256(read.plaintext)), expected.plaintextSha256, name);
      } else {
        assert.equal(read.why, expected.why, name);
      }
    }
  });

  test('handover.json objects: the channel takes a forward object once under its name and refuses a counter not above the last it took', () => {
    const channel = new s2.HandoverChannel({ kf: hex(v.ready.kf), kb: hex(v.ready.kb) });
    const input = hex(v.objects.find((o) => o.name === 'input').hex);
    assert.equal(channel.readForward('input.txt.securelock', input).plaintext.toString('utf8'), '{"input":"session-free task input"}');
    assert.equal(channel.readForward('input.txt.securelock', input).why, 'counter');
    assert.equal(channel.readForward('payload.etny.securelock', input).why, 'name');
  });

  test('handover.json forgery: the securelock opens a task.securelock of a party with no trustedzone key, its ready object to that PSK is the vector\'s, and the party\'s payload does not open under its Kf', () => {
    const forged = hex(v.forgery.forgedTask);
    const opened = s2.openEnvelope(forged, at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') }));
    assert.equal(opened.why === null, v.forgery.securelockOpensTask);
    const ready = s2.sealEnvelope(at({
      kind: s2.KIND_READY, publicKey: hex(images.trustedzone.publicKey), keyVersion: 1, orderId: v.orderId,
      plaintext: Buffer.from(v.ready.plaintext, 'utf8'), psk: s2.pskOf(opened.context), pskId: s2.pskIdOf(forged), randomness: bytesOf('ready to forged randomness', 80),
    }));
    assert.equal(zeroX(ready.envelope), v.forgery.readyToForged);
    const { kf } = s2.directionKeysOf(ready.context);
    assert.equal(zeroX(kf), v.forgery.securelockKf);
    const read = s2.readObject(hex(v.forgery.partyPayload), { key: kf, direction: s2.FORWARD, name: 'payload.etny.securelock', last: null });
    assert.equal(read.why, v.forgery.expected);
  });

  test('handover.json secondStart: a second ready object on the same task.securelock gives other keys, and a back object under the second Kb does not read under the first', () => {
    const task = hex(v.task.envelope);
    const opened = s2.openEnvelope(task, at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') }));
    const second = s2.sealEnvelope(at({
      kind: s2.KIND_READY, publicKey: hex(images.trustedzone.publicKey), keyVersion: 1, orderId: v.orderId,
      plaintext: Buffer.from(v.ready.plaintext, 'utf8'), psk: s2.pskOf(opened.context), pskId: s2.pskIdOf(task), randomness: bytesOf('second ready randomness', 80),
    }));
    assert.equal(zeroX(second.envelope), v.secondStart.ready);
    const keys = s2.directionKeysOf(second.context);
    assert.equal(zeroX(keys.kf), v.secondStart.kf);
    assert.equal(zeroX(keys.kb), v.secondStart.kb);
    assert.equal(v.secondStart.differ, !keys.kf.equals(hex(v.ready.kf)) && !keys.kb.equals(hex(v.ready.kb)));
    assert.equal(s2.readObject(hex(v.secondStart.backObject), { key: hex(v.ready.kb), direction: s2.BACK, name: 'result.txt.securelock', last: null }).why, v.secondStart.expected);
  });

  test('handover.json refusals: task.securelock for order 8, a ready object of another run, task.securelock read as a ready object, and a task.securelock of the six members and one whose key is upper-case hex, each of which opens and whose plaintext is refused', () => {
    const task = hex(v.task.envelope);
    const ready = hex(v.ready.envelope);
    const forged = hex(v.forgery.forgedTask);
    const forgedContext = s2.openEnvelope(forged, at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') })).context;
    const psk = hex(v.task.psk);
    const pskId = hex(v.task.pskId);
    // The outcome of a task.securelock: the opener's test that fails, else
    // 'plaintext' where the plaintext is refused, else null.
    const taskOutcome = (name) => {
      const refusal = v.refusals.find((r) => r.name === name);
      const opened = s2.openEnvelope(hex(refusal.envelope), at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock') }));
      if (opened.why !== null) return opened.why;
      assert.ok(opened.plaintext.toString('utf8') === refusal.plaintext, `${name}: the plaintext is the vector's`);
      return s2.readTaskPlaintext(opened.plaintext, v.orderId) === null ? 'plaintext' : null;
    };
    const outcome = {
      'task-for-order-8': s2.openEnvelope(task, at({ kind: s2.KIND_TASK, orderId: v.orderId + 1, seed: seedOf('securelock') })).why,
      'ready-of-another-run': s2.openEnvelope(ready, at({ kind: s2.KIND_READY, orderId: v.orderId, seed: seedOf('trustedzone'), psk: s2.pskOf(forgedContext), pskId: s2.pskIdOf(forged) })).why,
      'task-as-ready': s2.openEnvelope(task, at({ kind: s2.KIND_READY, orderId: v.orderId, seed: seedOf('trustedzone'), psk, pskId })).why,
      'task-of-six-members': taskOutcome('task-of-six-members'),
      'task-key-upper-case': taskOutcome('task-key-upper-case'),
    };
    for (const refusal of v.refusals) assert.equal(outcome[refusal.name], refusal.expected, refusal.name);
    assert.equal(Object.keys(outcome).length, v.refusals.length);
    assert.equal(v.refusals.length, 5);
  });

  test('task.securelock\'s plaintext: another order, another member order, white space, an upper-case caller, another hand-over version, the four members of before and counts outside 0 to 256 are refused; counts of 0 and 256 are kept', () => {
    const good = Buffer.from(v.task.plaintext, 'utf8');
    assert.notEqual(s2.readTaskPlaintext(good, v.orderId), null);
    assert.equal(s2.readTaskPlaintext(good, v.orderId + 1), null);
    // The vector's own last member, ,"request_digest_key":"<64 digits>".
    const keyMember = v.task.plaintext.slice(v.task.plaintext.indexOf(',"request_digest_key":'), -1);
    const counts = (commits, newKeys) => v.task.plaintext.replace('"commits":3', `"commits":${commits}`).replace('"new_keys":1', `"new_keys":${newKeys}`);
    for (const [name, text] of [
      ['handover 2', v.task.plaintext.replace('"handover":3', '"handover":2')],
      ['an upper-case caller', v.task.plaintext.replace(v.caller, v.caller.toUpperCase().replace('0X', '0x'))],
      ['white space before caller', v.task.plaintext.replace(',"caller"', ', "caller"')],
      ['another member order', `{"challenge":"${v.enclaveChallenge}","order_id":${v.orderId},"caller":"${v.caller}","handover":3,"commits":3,"new_keys":1${keyMember}}`],
      ['an empty challenge', v.task.plaintext.replace(`"challenge":"${v.enclaveChallenge}"`, '"challenge":""')],
      ['the four members of before', `{"order_id":${v.orderId},"challenge":"${v.enclaveChallenge}","caller":"${v.caller}","handover":3${keyMember}}`],
      ['no new_keys', v.task.plaintext.replace(',"new_keys":1', '')],
      ['new_keys before commits', v.task.plaintext.replace('"commits":3,"new_keys":1', '"new_keys":1,"commits":3')],
      ['a member after the key', v.task.plaintext.replace('}', ',"reserved":true}')],
      ['commits 257', counts(257, 1)], ['new_keys 257', counts(3, 257)], ['commits -1', counts(-1, 1)], ['commits 3.5', counts('3.5', 1)],
      ['commits "3"', counts('"3"', 1)], ['commits 3.0', counts('3.0', 1)], ['commits null', counts('null', 1)],
    ]) {
      assert.equal(s2.readTaskPlaintext(Buffer.from(text, 'utf8'), v.orderId), null, name);
    }
    assert.deepEqual([s2.readTaskPlaintext(Buffer.from(counts(0, 0), 'utf8'), v.orderId).commits, s2.readTaskPlaintext(Buffer.from(counts(256, 256), 'utf8'), v.orderId).newKeys], [0, 256]);
    assert.equal(s2.DECLARED_MAX, 256);
  });

  test('task.securelock\'s request_digest_key: 64 lower-case hex digits, the last member; another form is refused, and a plaintext of the 89 bytes of the last member or fewer answers null and throws nothing', () => {
    const text = v.task.plaintext;
    const keyMember = text.slice(text.indexOf(',"request_digest_key":'), -1);
    const digits = JSON.parse(text).request_digest_key;
    const withKey = (key) => text.replace(`"request_digest_key":"${digits}"`, `"request_digest_key":"${key}"`);
    const six = text.replace(keyMember, '');
    const outsideHex = `${digits.slice(0, 20)}g${digits.slice(21)}`;
    assert.equal(Buffer.byteLength(`${keyMember}}`, 'utf8'), 89);
    for (const [name, other] of [
      ['the key in upper case', withKey(digits.toUpperCase())],
      ['63 digits', withKey(digits.slice(1))],
      ['65 digits', withKey(`${digits}0`)],
      ['a digit outside hex', withKey(outsideHex)],
      ['0x before the key', withKey(`0x${digits}`)],
      ['a member after the key', text.replace(/}$/, ',"commits_more":1}')],
      ['the key before new_keys', six.replace(',"new_keys":1}', `${keyMember},"new_keys":1}`)],
      ['white space before the member\'s name', text.replace(',"request_digest_key"', ', "request_digest_key"')],
      ['the six members alone', six],
      ['the key as a number', text.replace(`"request_digest_key":"${digits}"`, '"request_digest_key":1')],
    ]) {
      assert.equal(s2.readTaskPlaintext(Buffer.from(other, 'utf8'), v.orderId), null, name);
    }
    const bytes = Buffer.from(text, 'utf8');
    for (const [name, short] of [['the empty plaintext', Buffer.alloc(0)], ['the last 89 bytes alone', bytes.subarray(bytes.length - 89)], ['the last 88 bytes alone', bytes.subarray(bytes.length - 88)]]) {
      let read;
      assert.doesNotThrow(() => { read = s2.readTaskPlaintext(Buffer.from(short), v.orderId); }, name);
      assert.equal(read, null, name);
    }
    // The 89 bytes are read by suite2_handover.js's requestDigestKeyOf, each
    // digit as a byte: no string of the digits is made.
    const source = fs.readFileSync(path.join(SRC, 'suite2_handover.js'), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf('function requestDigestKeyOf(member) {');
    assert.ok(start >= 0, 'requestDigestKeyOf stands in suite2_handover.js');
    const reader = source.slice(start, source.indexOf('\n}\n', start) + 2);
    assert.doesNotMatch(reader, /toString|JSON\.parse|'hex'|"hex"|RegExp|\.test\(|\.exec\(|\.match\(|\.replace\(|\/[^/\n*]+\/[gimsuy]*[.;,)]|String\(|parseInt|Number\(|BigInt/);
    assert.match(reader, /Buffer\.alloc\(REQUEST_DIGEST_KEY_BYTES\)/);
    assert.match(reader, /key\.fill\(0\);\n\s+return null;/);
    const readTask = source.slice(source.indexOf('function readTaskPlaintext('), source.indexOf('function readConfigPlaintext('));
    assert.match(readTask, /requestDigestKeyOf\(plaintext\.subarray\(plaintext\.length - KEY_MEMBER_BYTES\)\)/);
  });

  test('hybrid_kem.js: an encapsulation to a key with an off-curve point, a coefficient of 3,329 or with randomness whose scalar is 0 throws; fresh randomness gives a scalar', () => {
    const key = hex(images.trustedzone.publicKey);
    const off = Buffer.from(key);
    off[1664] ^= 0x01;
    assert.throws(() => hybrid_kem.encapsulate(off, hex(v.ready.randomness), standin), /not a point of P-384/);
    const coefficient = Buffer.from(key);
    coefficient[0] = 0x01;
    coefficient[1] = (coefficient[1] & 0xf0) | 0x0d;
    assert.throws(() => hybrid_kem.encapsulate(coefficient, hex(v.ready.randomness), standin), /modulus check/);
    assert.throws(() => hybrid_kem.encapsulate(key, Buffer.concat([hex(v.ready.randomness).subarray(0, 32), Buffer.alloc(48)]), standin), /no P-384 scalar/);
    const fresh = hybrid_kem.freshRandomness();
    assert.equal(fresh.length, 80);
    const { enc, sharedSecret } = hybrid_kem.encapsulate(key, fresh, standin);
    assert.ok(hybrid_kem.decapsulate(enc, seedOf('trustedzone'), standin).equals(sharedSecret));
  });

  test('hybrid_kem.js: a scalar is 1 to the group order less 1, compared as its 48 bytes', () => {
    const key = hex(images.trustedzone.publicKey);
    const coins = hex(v.ready.randomness).subarray(0, 32);
    const order = hex('ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973');
    const less = Buffer.from(order);
    less[47] -= 1;
    const one = Buffer.alloc(48);
    one[47] = 1;
    for (const refused of [order, Buffer.alloc(48, 0xff), Buffer.alloc(48)]) {
      assert.throws(() => hybrid_kem.encapsulate(key, Buffer.concat([coins, refused]), standin), /no P-384 scalar/, zeroX(refused));
    }
    for (const taken of [less, one]) assert.equal(hybrid_kem.encapsulate(key, Buffer.concat([coins, taken]), standin).enc.length, 1665, zeroX(taken));
  });

  test('hybrid_kem.js and suite2_handover.js zero what they make of a seed: the expansion of a key pair and of a refused scalar, the decapsulation key of publicKeyOf and of a decapsulation, ss_PQ and ss_T, and the shared secret an envelope is opened and sealed with', (t) => {
    const made = { expansions: [], secretKeys: [], parts: [], scalar: null };
    const recording = {
      keyPair1024: (seed) => { const pair = standin.keyPair1024(seed); made.secretKeys.push(pair.secretKey); return pair; },
      decapsulate1024: (cipherText, secretKey) => { const ss = standin.decapsulate1024(cipherText, secretKey); made.parts.push(ss); return ss; },
      encapsulate1024: (publicKey, coins) => { const out = standin.encapsulate1024(publicKey, coins); made.parts.push(out.sharedSecret); return out; },
    };
    // The seed's expansion, SHAKE256 to 112 bytes (the ML-KEM stand-in's own
    // SHAKE256 calls are of other lengths).
    const createHash = crypto.createHash;
    t.mock.method(crypto, 'createHash', (algorithm, options) => {
      const hash = createHash.call(crypto, algorithm, options);
      if (algorithm !== 'shake256' || !options || options.outputLength !== 112) return hash;
      const digest = hash.digest.bind(hash);
      hash.digest = (...args) => {
        const out = digest(...args);
        if (made.scalar !== null) made.scalar.copy(out, 64);
        made.expansions.push(out);
        return out;
      };
      return hash;
    });
    const createECDH = crypto.createECDH;
    t.mock.method(crypto, 'createECDH', (curve) => {
      const ecdh = createECDH.call(crypto, curve);
      const computeSecret = ecdh.computeSecret.bind(ecdh);
      ecdh.computeSecret = (...args) => { const out = computeSecret(...args); made.parts.push(out); return out; };
      return ecdh;
    });
    const zeroed = (what, buffers, count) => {
      assert.equal(buffers.length, count, what);
      for (const bytes of buffers) assert.ok(bytes.every((byte) => byte === 0), `${what}: zeroed`);
      buffers.length = 0;
    };
    assert.equal(zeroX(hybrid_kem.publicKeyOf(seedOf('securelock'), recording)), images.securelock.publicKey);
    zeroed('publicKeyOf: the expansion', made.expansions, 1);
    zeroed('publicKeyOf: the decapsulation key', made.secretKeys, 1);
    // openEnvelope: the expansion, the decapsulation key, ss_PQ and ss_T, and
    // the shared secret decapsulate answers, which the opening zeroes.
    const decapsulate = hybrid_kem.decapsulate;
    const shared = [];
    t.mock.method(hybrid_kem, 'decapsulate', (...args) => { const out = decapsulate(...args); shared.push(out); return out; });
    const opened = s2.openEnvelope(hex(v.task.envelope), at({ kind: s2.KIND_TASK, orderId: v.orderId, seed: seedOf('securelock'), mlkem: recording }));
    assert.equal(opened.why, null);
    assert.equal(zeroX(s2.pskOf(opened.context)), v.task.psk);
    zeroed('openEnvelope: the expansion', made.expansions, 1);
    zeroed('openEnvelope: the decapsulation key', made.secretKeys, 1);
    zeroed('openEnvelope: ss_PQ and ss_T', made.parts, 2);
    zeroed('openEnvelope: the shared secret', shared, 1);
    // sealEnvelope: ss_PQ and ss_T, and the shared secret encapsulate answers.
    const encapsulate = hybrid_kem.encapsulate;
    t.mock.method(hybrid_kem, 'encapsulate', (...args) => { const out = encapsulate(...args); shared.push(out.sharedSecret); return out; });
    const ready = s2.sealEnvelope(at({
      kind: s2.KIND_READY, publicKey: hex(images.trustedzone.publicKey), keyVersion: v.keys.trustedzoneKeyVersion, orderId: v.orderId, mlkem: recording,
      plaintext: Buffer.from(v.ready.plaintext, 'utf8'), psk: hex(v.task.psk), pskId: hex(v.task.pskId), randomness: hex(v.ready.randomness),
    }));
    assert.equal(zeroX(ready.envelope), v.ready.envelope);
    zeroed('sealEnvelope: ss_PQ and ss_T', made.parts, 2);
    zeroed('sealEnvelope: the shared secret', shared, 1);
    // A seed whose scalar is the group order gives no key pair, its
    // expansion zeroed and no ML-KEM key made.
    made.scalar = hex('ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973');
    assert.throws(() => hybrid_kem.publicKeyOf(seedOf('securelock'), recording), /no P-384 scalar/);
    zeroed('a refused scalar: the expansion', made.expansions, 1);
    zeroed('a refused scalar: the decapsulation key', made.secretKeys, 0);
  });

  test('key-set.json readers: every case\'s first failing check on the attested road and on the -unsafe road', () => {
    const valueOf = (c) => (c.valueIs ? hex(c.valueIs.split('.').reduce((o, k) => o[k], keySet.vectors)) : hex(c.value));
    const recordOf = (c) => ({ version: c.record.version, key: hex(c.record.key) });
    for (const c of keySet.vectors.readers.cases) {
      assert.equal(key_set.checkValue(valueOf(c), { session: c.session, record: recordOf(c) }), c.expected, c.name);
    }
    for (const c of keySet.vectors.unsafe.readers.cases) {
      assert.equal(key_set.checkValue(valueOf(c), { session: c.session, record: recordOf(c), unsafe: true }), c.expected, c.name);
    }
    assert.equal(key_set.recordNameOf(images.securelock.session), images.securelock.recordName);
    assert.equal(key_set.recordNameOf(images.trustedzone.session), images.trustedzone.recordName);
  });

  test('key-set.json harvest: the key, or none and why, of every output, on both roads', () => {
    for (const c of [...keySet.vectors.harvest.cases, ...keySet.vectors.unsafe.harvest.cases]) {
      const read = key_set.readHarvest(c.output);
      if (c.expected.key === null) {
        assert.deepEqual({ key: read.key, why: read.why }, { key: null, why: c.expected.why }, c.name);
      } else {
        assert.equal(read.why, null, c.name);
        assert.equal(read.key.toString('hex'), c.expected.key, c.name);
      }
    }
  });

  test('mlkem.js loads mlkem.node at its first call, not when it is required: where the addon is absent a call throws', () => {
    const call = spawnSync(process.execPath, ['-e', "require('./mlkem').keyPair1024(Buffer.alloc(64));"], { cwd: SRC, encoding: 'utf8' });
    assert.notEqual(call.status, 0);
    assert.match(call.stderr, /Failed to load mlkem\.node addon/);
    assert.equal(spawnSync(process.execPath, ['-e', "require('./mlkem');"], { cwd: SRC, encoding: 'utf8' }).status, 0);
  });
});
