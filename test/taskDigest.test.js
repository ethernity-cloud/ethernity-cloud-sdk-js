// The digests of a request's payload and input in the nodenithy securelock
// (task_digest.js) against pox-smart-contract-litvm spec proof-tags.json at
// SOURCE_COMMIT: the two labels of labels.list, the request digest key of
// vectors.proofKey's challenge by requestDigestKey.steps (the suite's own
// maker, test/helpers/request_digest.js), that key in handover.json's
// vectors.task plaintext, and vectors.digests payload, input and
// empty-input made by the module and by the maker; a checksum held to a
// digest in its one form. The tests skip where no checkout holds the commit.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const maker = require('./helpers/request_digest');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const task_digest = require(path.join(SRC, 'task_digest.js'));

const proofTags = specJson('proof-tags.json');
const handover = specJson('handover.json');
const skip = proofTags && handover ? false : notHeld();
const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');

test.describe('proof-tags.json: the request digest key and the digests of a request\'s files', { skip }, () => {
  const v = proofTags && proofTags.vectors;
  const key = () => hex(v.requestDigestKey.key);
  const requestDigests = () => v.digests.filter((d) => d.key === 'requestDigestKey');
  const roleOf = (d) => (d.label === task_digest.REQUEST_LABEL.payload ? 'payload' : 'input');

  test('labels.list 20 and 21 are the module\'s two labels, and the module begins each digest with its label\'s bytes and 0x00', () => {
    const list = proofTags.labels.list;
    assert.deepEqual([list[20].label, list[21].label], [task_digest.REQUEST_LABEL.payload, task_digest.REQUEST_LABEL.input]);
    assert.deepEqual(Object.keys(task_digest.REQUEST_LABEL), ['payload', 'input']);
    for (const [role, entry] of [['payload', list[20]], ['input', list[21]]]) {
      assert.ok(hex(entry.bytesHex).equals(Buffer.concat([Buffer.from(entry.label, 'ascii'), Buffer.from([0])])), `${role}: bytesHex is the label and 0x00`);
      const own = task_digest.requestDigest(key(), role).digest();
      assert.ok(own.equals(crypto.createHmac('sha256', key()).update(hex(entry.bytesHex)).digest()), `${role}: the module's message begins with bytesHex`);
    }
    assert.throws(() => task_digest.requestDigest(key(), 'result'), /the payload or the input, not result/);
  });

  test('the suite\'s maker derives vectors.requestDigestKey from vectors.proofKey\'s challenge by requestDigestKey.steps, and that key is the one handover.json\'s vectors.task carries', () => {
    assert.equal(proofTags.requestDigestKey.steps.length, 2);
    assert.ok(hex(v.requestDigestKey.salt).equals(Buffer.alloc(32)), 'the salt is 32 zero bytes');
    assert.ok(hex(v.requestDigestKey.info).equals(Buffer.from('ecld-s2-request-digest-key\0', 'ascii')), 'the info is the label and 0x00');
    const made = maker.requestDigestKey(hex(v.proofKey.challengeBytesHex));
    assert.ok(made.prk.equals(hex(v.requestDigestKey.prk)), 'the PRK is the vector\'s');
    assert.ok(made.key.equals(key()), 'the key is the vector\'s');
    const carried = JSON.parse(handover.vectors.task.plaintext).request_digest_key;
    assert.ok(/^[0-9a-f]{64}$/.test(carried) && hex(carried).equals(key()), 'task.securelock\'s plaintext carries the key as 64 lower-case hex digits');
  });

  test('vectors.digests payload, input and empty-input: each message is the label, 0x00 and the plaintext, and its digest is the module\'s and the maker\'s under the key, the payload fed in two pieces the same', () => {
    assert.deepEqual(requestDigests().map((d) => d.name), ['payload', 'input', 'empty-input']);
    for (const d of requestDigests()) {
      const role = roleOf(d);
      const plaintext = Buffer.from(d.plaintext, 'utf8');
      assert.ok(hex(d.message).equals(Buffer.concat([Buffer.from(task_digest.REQUEST_LABEL[role], 'ascii'), Buffer.from([0]), plaintext])), `${d.name}: the message`);
      const own = task_digest.requestDigest(key(), role).update(plaintext).digest();
      assert.ok(own.toString('hex') === d.digest, `${d.name}: the module's digest`);
      assert.ok(maker.requestDigest(key(), role, d.plaintext) === d.digest, `${d.name}: the maker's digest`);
      assert.ok(crypto.createHmac('sha256', key()).update(hex(d.message)).digest().toString('hex') === d.digest, `${d.name}: HMAC-SHA-256 of the message`);
    }
    const payload = requestDigests().find((d) => d.name === 'payload');
    const bytes = Buffer.from(payload.plaintext, 'utf8');
    const split = Math.floor(bytes.length / 2);
    const pieces = task_digest.requestDigest(key(), 'payload').update(bytes.subarray(0, split)).update(bytes.subarray(split)).digest();
    assert.ok(pieces.toString('hex') === payload.digest, 'the payload in two pieces');
    assert.equal(requestDigests().find((d) => d.name === 'empty-input').plaintext, '');
  });

  test('checksumHolds: true of each digest\'s 64 lower-case hex digits, false of the same digits with one changed, of 63 digits, of 65 and of upper-case digits', () => {
    for (const d of requestDigests()) {
      const digest = task_digest.requestDigest(key(), roleOf(d)).update(Buffer.from(d.plaintext, 'utf8')).digest();
      assert.equal(task_digest.checksumHolds(d.digest, digest), true, d.name);
      const changed = `${d.digest.slice(0, 10)}${d.digest[10] === '0' ? '1' : '0'}${d.digest.slice(11)}`;
      assert.equal(task_digest.checksumHolds(changed, digest), false, `${d.name}: one digit changed`);
      assert.equal(task_digest.checksumHolds(d.digest.slice(1), digest), false, `${d.name}: 63 digits`);
      assert.equal(task_digest.checksumHolds(`${d.digest}0`, digest), false, `${d.name}: 65 digits`);
      assert.equal(task_digest.checksumHolds(d.digest.toUpperCase(), digest), d.digest.toUpperCase() === d.digest, `${d.name}: upper-case digits`);
      assert.equal(task_digest.checksumHolds(null, digest), false, `${d.name}: no checksum`);
    }
  });
});
