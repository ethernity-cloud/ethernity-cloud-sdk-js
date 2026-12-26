// The Python securelock's suite-2 modules (pynithy/build/securelock/src:
// suite2_kem.py, suite2_hpke.py, suite2_handover.py, suite2_key_set.py,
// task_digest.py) against the vectors of pox-smart-contract-litvm spec at
// MIRROR_SPEC_COMMIT (handover.json, key-set.json, proof-tags.json): the
// mirror is ethernity-cloud-sdk-py's securelock at the commit
// scripts/sync-pynithy.mjs names (PYTHON_SDK_COMMIT), whose own suite reads
// the specification at that commit, and its task.securelock is of the seven
// members of that commit's handover.json, the last the request digest key.
// The three files are read with `git show` from the checkout
// test/helpers/litvmCheckout.js finds, each held to its line of
// spec/MANIFEST.sha256 at that commit read the same way, and no copy of
// them is kept; the test skips where no checkout holds the commit.
// test/helpers/suite2_py_check.py runs the
// modules in the interpreter ETHERNITY_SECURELOCK_PYTHON names, which holds
// pyca/cryptography 47 or later (ML-KEM), and prints what their code
// computes. pyca's ML-KEM encapsulation draws its own randomness, so the
// ready object is sealed over a KEM that answers the vector's encapsulation
// and shared secret (the step after the encapsulation), and the modules' own
// ready object, sealed with fresh randomness, is read with the trustedzone's
// seed. The payload objects, which the file gives by their SHA-256, are the
// JavaScript securelock's seal of the vector's plaintexts, checked against
// that SHA-256 before they are handed over. What task.securelock holds, the
// refusals of its plaintext, the digests of a request's payload and input
// and the checksums that hold are computed by the JavaScript securelock's
// modules too (suite2_handover.js over test/helpers/mlkem_standin.js,
// task_digest.js), and the two are held to each other.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ethers } = require('ethers');
const { LITVM_ENV, MANIFEST, litvmCheckout, shownAt } = require('./helpers/litvmCheckout');
const standin = require('./helpers/mlkem_standin');

// The commit of pox-smart-contract-litvm whose spec/ the mirror's SDK reads
// at PYTHON_SDK_COMMIT (its tests/litvm_checkout.py SOURCE_COMMIT).
const MIRROR_SPEC_COMMIT = '8c985f84';
const SPEC_FILES = ['handover.json', 'key-set.json', 'proof-tags.json'];
const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const s2 = require(path.join(SRC, 'suite2_handover'));
const hpke = require(path.join(SRC, 'hpke'));
const task_digest = require(path.join(SRC, 'task_digest'));
const PYTHON_ENV = 'ETHERNITY_SECURELOCK_PYTHON';
const CHECK = path.join(__dirname, 'helpers', 'suite2_py_check.py');

const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
const zeroX = (bytes) => `0x${Buffer.from(bytes).toString('hex')}`;
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();

function bytesOf(label, count) {
  const out = [];
  let h = ethers.utils.id(`handover ${label}`);
  while (out.length < count) {
    out.push(...ethers.utils.arrayify(h));
    h = ethers.utils.keccak256(h);
  }
  return Buffer.from(out.slice(0, count));
}

// The bytes of spec/<name> at MIRROR_SPEC_COMMIT in the checkout, held to
// its line of spec/MANIFEST.sha256 at that commit (bytes that do not hash to
// it throw); null where no checkout holds the commit.
function mirrorSpecBytes(name) {
  const checkout = litvmCheckout();
  if (checkout === null) return null;
  const manifest = shownAt(checkout, `spec/${MANIFEST}`, MIRROR_SPEC_COMMIT);
  const bytes = shownAt(checkout, `spec/${name}`, MIRROR_SPEC_COMMIT);
  if (manifest === null || bytes === null) return null;
  const line = manifest.toString('latin1').split('\n').find((l) => l.endsWith(`  ${name}`));
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  if (line === undefined || line !== `${digest}  ${name}`) throw new Error(`spec/${name} does not hash to its line of spec/${MANIFEST} at ${MIRROR_SPEC_COMMIT}`);
  return bytes;
}

// Why the module cannot run here, or null.
function unavailable() {
  const python = process.env[PYTHON_ENV];
  if (!python) return `${PYTHON_ENV} names no Python interpreter`;
  const probe = spawnSync(python, ['-c', 'from cryptography.hazmat.primitives.asymmetric import mlkem'], { encoding: 'utf8' });
  if (probe.status !== 0) return `${python} holds no pyca/cryptography with ML-KEM`;
  if (SPEC_FILES.some((name) => mirrorSpecBytes(name) === null)) {
    return `no pox-smart-contract-litvm checkout holding ${MIRROR_SPEC_COMMIT} (set ${LITVM_ENV})`;
  }
  return null;
}

const skip = unavailable();

// The texts the digest `digest` of a request's file (64 lower-case hex
// digits) is held to as a checksum: the digest itself, the one that holds,
// then texts that do not.
function checksumTexts(digest) {
  const changed = `${digest.slice(0, 10)}${digest[10] === '0' ? '1' : '0'}${digest.slice(11)}`;
  return [digest, changed, digest.slice(1), `${digest}0`, digest.toUpperCase(), `0x${digest}`, `${digest}\n`, '', null];
}

test('the Python securelock\'s suite-2 modules reproduce handover.json, key-set.json and the request\'s digests of proof-tags.json of the commit the mirror\'s SDK reads, and the JavaScript securelock\'s modules answer the same', { skip: skip || false }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-suite2-py-'));
  const [handover, keySet, proofTags] = SPEC_FILES.map((name) => {
    const bytes = mirrorSpecBytes(name);
    fs.writeFileSync(path.join(dir, name), bytes);
    return JSON.parse(bytes.toString('utf8'));
  });
  const v = handover.vectors;
  const byName = Object.fromEntries(v.objects.map((o) => [o.name, o]));
  const requestDigests = proofTags.vectors.digests.filter((d) => d.key === 'requestDigestKey');
  assert.deepEqual(requestDigests.map((d) => d.name), ['payload', 'input', 'empty-input']);

  const kf = hex(v.ready.kf);
  // The payload objects at their counter of the run, 1 (the clock is 0).
  const payloadPt = bytesOf('payload', 1048576 + 4096);
  const payload = s2.sealObject({ key: kf, direction: s2.FORWARD, name: 'payload.etny.securelock', counter: 1, plaintext: payloadPt });
  const full = s2.sealObject({ key: kf, direction: s2.FORWARD, name: 'payload.etny.securelock', counter: 1, plaintext: bytesOf('one full chunk', 1048576) });
  const head = payload.subarray(0, 42);
  const flagged = Buffer.concat([head,
    hpke.seal(kf, Buffer.concat([hpke.uint(1, 8), hpke.uint(0, 4)]), Buffer.concat([head, Buffer.from([1])]), payloadPt.subarray(0, 1048576)),
    hpke.seal(kf, Buffer.concat([hpke.uint(1, 8), hpke.uint(1, 4)]), Buffer.concat([head, Buffer.from([1])]), payloadPt.subarray(1048576))]);
  const large = { payload, 'payload-one-full-chunk': full, 'payload-last-flag-first': flagged };
  const paths = {};
  for (const [name, bytes] of Object.entries(large)) {
    assert.equal(zeroX(sha256(bytes)), byName[name].sha256, name);
    paths[name] = path.join(dir, `${name}.bin`);
    fs.writeFileSync(paths[name], bytes);
  }
  fs.writeFileSync(path.join(dir, 'large.json'), JSON.stringify(paths));
  fs.writeFileSync(path.join(dir, 'checksums.json'), JSON.stringify(Object.fromEntries(requestDigests.map((d) => [d.name, checksumTexts(d.digest)]))));

  const run = spawnSync(process.env[PYTHON_ENV], [CHECK, ...[...SPEC_FILES, 'large.json', 'checksums.json'].map((name) => path.join(dir, name))],
    { encoding: 'utf8', maxBuffer: 1 << 26 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  const images = keySet.vectors.images;

  for (const which of Object.keys(out.images)) {
    for (const field of ['publicKey', 'value', 'valueSha256', 'harvestLine']) assert.equal(out.images[which][field], images[which][field], `${which} ${field}`);
  }
  // The JavaScript securelock's opening of a task.securelock for the order.
  const openTask = (envelope) => s2.openEnvelope(envelope, {
    kind: s2.KIND_TASK, orderId: v.orderId, seed: hex(images.securelock.seed), chainId: v.chainId, pox: v.pox, mlkem: standin,
  });
  const taskBytes = hex(v.task.envelope);
  const opened = openTask(taskBytes);
  assert.deepEqual([out.task.why, opened.why], [null, null]);
  assert.ok(out.task.plaintext === v.task.plaintext && opened.plaintext.toString('utf8') === v.task.plaintext, 'each securelock opens task.securelock to the vector\'s plaintext');
  const { requestDigestKey, ...read } = s2.readTaskPlaintext(opened.plaintext, v.orderId);
  const declared = JSON.parse(v.task.plaintext);
  assert.deepEqual(out.task.read, { orderId: v.orderId, challenge: v.enclaveChallenge, caller: v.caller, commits: declared.commits, newKeys: declared.new_keys });
  assert.deepEqual(out.task.read, read);
  assert.ok(out.task.requestDigestKey === proofTags.vectors.requestDigestKey.key, 'the request digest key read is proof-tags.json vectors.requestDigestKey');
  assert.ok(out.task.requestDigestKey === zeroX(requestDigestKey), 'the two securelocks read the same request digest key');
  for (const field of ['info', 'psk', 'pskId', 'sharedSecret']) assert.equal(out.task[field], v.task[field], `task ${field}`);
  assert.deepEqual([out.task.psk, out.task.pskId], [zeroX(s2.pskOf(opened.context)), zeroX(s2.pskIdOf(taskBytes))]);
  assert.deepEqual(Object.keys(out.digests), requestDigests.map((d) => d.name));
  for (const d of requestDigests) {
    const role = Object.keys(task_digest.REQUEST_LABEL).find((r) => task_digest.REQUEST_LABEL[r] === d.label);
    const own = task_digest.requestDigest(requestDigestKey, role).update(Buffer.from(d.plaintext, 'utf8')).digest();
    assert.equal(out.digests[d.name].digest, d.digest, d.name);
    assert.equal(out.digests[d.name].digest, own.toString('hex'), d.name);
    const texts = checksumTexts(d.digest);
    assert.deepEqual(out.digests[d.name].holds, texts.map((text) => text === d.digest), d.name);
    assert.deepEqual(out.digests[d.name].holds, texts.map((text) => task_digest.checksumHolds(text, own)), d.name);
  }
  assert.equal(out.readyOfVectorEncapsulation.envelope, v.ready.envelope);
  for (const field of ['key', 'baseNonce', 'kf', 'kb']) assert.equal(out.readyOfVectorEncapsulation[field], v.ready[field], `ready ${field}`);
  assert.deepEqual(out.ownReady, { why: null, plaintext: v.ready.plaintext, sameKeys: true, differsFromVector: true });
  assert.equal(out.back.started, byName.started.hex);
  assert.equal(out.back.result, byName.result.hex);
  assert.equal(out.back.resultCode, byName['result-code'].hex);
  for (const [name, read] of Object.entries(out.objects)) {
    const expected = byName[name].expected;
    if (expected.opens) {
      assert.deepEqual({ ...read, counter: String(read.counter) }, { why: null, counter: String(expected.counter), plaintextSha256: expected.plaintextSha256 }, name);
    } else {
      assert.equal(read.why, expected.why, name);
    }
  }
  assert.equal(Object.keys(out.objects).length, v.objects.length);
  assert.equal(out.forgery.opens, v.forgery.securelockOpensTask);
  assert.equal(out.forgery.securelockKf, v.forgery.securelockKf);
  assert.equal(out.forgery.partyPayload, v.forgery.expected);
  assert.equal(out.secondStart, v.secondStart.expected);
  assert.deepEqual(Object.keys(out.refusals).sort(), v.refusals.map((refusal) => refusal.name).sort());
  for (const refusal of v.refusals) assert.equal(out.refusals[refusal.name], refusal.expected, refusal.name);
  // The refusals of a plaintext: the envelope opens at each securelock, and
  // each refuses its members.
  const ofPlaintext = v.refusals.filter((refusal) => refusal.expected === 'plaintext');
  assert.deepEqual(ofPlaintext.map((refusal) => refusal.name), ['task-of-six-members', 'task-key-upper-case']);
  for (const refusal of ofPlaintext) {
    const task = openTask(hex(refusal.envelope));
    assert.equal(task.why, null, refusal.name);
    assert.ok(task.plaintext.toString('utf8') === refusal.plaintext, `${refusal.name}: the plaintext is the vector's`);
    assert.equal(s2.readTaskPlaintext(task.plaintext, v.orderId) === null ? 'plaintext' : null, out.refusals[refusal.name], refusal.name);
  }
  for (const c of keySet.vectors.readers.cases) assert.equal(out.readers[c.name], c.expected, c.name);
  for (const c of keySet.vectors.unsafe.readers.cases) assert.equal(out.unsafeReaders[c.name], c.expected, `unsafe ${c.name}`);
  assert.deepEqual(out.recordNames, [images.securelock.recordName, images.trustedzone.recordName]);
});
