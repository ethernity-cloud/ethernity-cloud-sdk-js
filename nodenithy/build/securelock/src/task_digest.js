'use strict';
// The digests of a request's payload and input (pox-smart-contract-litvm
// spec proof-tags.json requestDigestKey, digest; reserved-prefixes.json
// requestStrings) under the request digest key task.securelock carries: a
// digest is HMAC-SHA-256(key, message), all 32 bytes, 64 lower-case hex
// digits in a request's string; its message is the label of the file's
// role, one byte 0x00 and the plaintext's bytes, the label and 0x00 alone
// where the plaintext is empty. The securelock derives no key and makes no
// digest of a result.
const crypto = require('crypto');

// The labels of the digests of a request's files by their role
// (proof-tags.json labels.list).
const REQUEST_LABEL = Object.freeze({
    payload: 'ecld-s2-request-payload-digest',
    input: 'ecld-s2-request-input-digest',
});
const DIGEST_BYTES = 32;
// A request's checksum as models.js holds it: 64 lower-case hex digits.
const CHECKSUM_FORM = /^[0-9a-f]{64}$/;

// The label's ASCII bytes and one byte 0x00.
const labelBytes = (label) => Buffer.concat([Buffer.from(label, 'ascii'), Buffer.from([0])]);

// The digest of a request's file of `role` ('payload' or 'input') under the
// request digest key `key`: an HMAC begun with the role's label and 0x00,
// to be given the plaintext's bytes in order (update) and read once
// (digest, its 32 bytes).
function requestDigest(key, role) {
    if (!Object.prototype.hasOwnProperty.call(REQUEST_LABEL, role)) throw new Error(`a request's file is the payload or the input, not ${role}`);
    return crypto.createHmac('sha256', key).update(labelBytes(REQUEST_LABEL[role]));
}

// True where `checksum`, a request's checksum of 64 lower-case hex digits,
// gives the 32 bytes of `digest`, compared in constant time
// (crypto.timingSafeEqual); false for any other checksum.
function checksumHolds(checksum, digest) {
    if (typeof checksum !== 'string' || !CHECKSUM_FORM.test(checksum) || digest.length !== DIGEST_BYTES) return false;
    return crypto.timingSafeEqual(Buffer.from(checksum, 'hex'), digest);
}

module.exports = { REQUEST_LABEL, requestDigest, checksumHolds };
