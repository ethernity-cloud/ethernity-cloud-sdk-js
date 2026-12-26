// The request digest key and the digests of a request's payload and input,
// made from the letters of pox-smart-contract-litvm spec proof-tags.json
// (requestDigestKey.steps, digest.rule) over node:crypto alone, as a runner
// writes a request's checksums: the suite's orders take their checksums
// from here, and test/taskDigest.test.js holds both to the file's vectors.
'use strict';

const crypto = require('crypto');

const LABELS = Object.freeze({ payload: 'ecld-s2-request-payload-digest', input: 'ecld-s2-request-input-digest' });

// The request digest key of the client challenge's bytes: PRK =
// HMAC-SHA-256(32 zero bytes, the challenge's bytes), then
// HMAC-SHA-256(PRK, "ecld-s2-request-digest-key" || 0x00 || 0x01).
function requestDigestKey(challengeBytes) {
  const prk = crypto.createHmac('sha256', Buffer.alloc(32)).update(challengeBytes).digest();
  const key = crypto.createHmac('sha256', prk).update(Buffer.concat([Buffer.from('ecld-s2-request-digest-key', 'ascii'), Buffer.from([0x00, 0x01])])).digest();
  return { prk, key };
}

// The digest of `plaintext` (a text or its bytes) of `role` ('payload' or
// 'input') under `key`: HMAC-SHA-256(key, label || 0x00 || plaintext), 64
// lower-case hex digits.
function requestDigest(key, role, plaintext) {
  return crypto.createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(LABELS[role], 'ascii'), Buffer.from([0x00]), Buffer.from(plaintext)]))
    .digest('hex');
}

module.exports = { LABELS, requestDigestKey, requestDigest };
