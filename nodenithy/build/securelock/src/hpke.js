'use strict';
// HPKE's key schedule of suite 2 (draft-ietf-hpke-hpke-03 sections 5.1,
// 5.1.2, 5.2 and 5.3, with the formula of RFC 9180 section 5.1) for the KDF
// HKDF-SHA384 (0x0002) and the AEAD AES-256-GCM (0x0002): the context of
// mode 0x00 (base) and of mode 0x01 (psk), the nonce of a message, the AEAD's
// seal and open, and Export.
const crypto = require('crypto');

const KDF_HKDF_SHA384 = 0x0002;
const AEAD_AES_256_GCM = 0x0002;
const MODE_BASE = 0x00;
const MODE_PSK = 0x01;
const NH = 48;
const NK = 32;
const NN = 12;
const NT = 16;

function uint(value, length) {
    const out = Buffer.alloc(length);
    let v = BigInt(value);
    for (let i = length - 1; i >= 0; i--) {
        out[i] = Number(v & 0xffn);
        v >>= 8n;
    }
    return out;
}

const suiteId = (kemId) => Buffer.concat([Buffer.from('HPKE', 'ascii'), uint(kemId, 2), uint(KDF_HKDF_SHA384, 2), uint(AEAD_AES_256_GCM, 2)]);

// HKDF-SHA384's Extract and Expand (RFC 5869 sections 2.2 and 2.3).
const extract = (salt, ikm) => crypto.createHmac('sha384', salt).update(ikm).digest();

function expand(prk, info, length) {
    const blocks = [];
    let t = Buffer.alloc(0);
    for (let i = 1; blocks.length * NH < length; i++) {
        t = crypto.createHmac('sha384', prk).update(Buffer.concat([t, info, Buffer.from([i])])).digest();
        blocks.push(t);
    }
    return Buffer.concat(blocks).subarray(0, length);
}

const labeledExtract = (kemId, salt, label, ikm) => extract(salt, Buffer.concat([Buffer.from('HPKE-v1', 'ascii'), suiteId(kemId), Buffer.from(label, 'ascii'), ikm]));

const labeledExpand = (kemId, prk, label, info, length) =>
    expand(prk, Buffer.concat([uint(length, 2), Buffer.from('HPKE-v1', 'ascii'), suiteId(kemId), Buffer.from(label, 'ascii'), info]), length);

// The context of `mode` for `sharedSecret` and `info`: { kemId, key,
// baseNonce, exporterSecret }. Mode 0x00 takes an empty psk and psk_id,
// mode 0x01 a psk and a psk_id that are both not empty. The schedule's
// secret, the extract of `sharedSecret`, is zeroed before it returns.
function keySchedule(kemId, mode, sharedSecret, info, psk = Buffer.alloc(0), pskId = Buffer.alloc(0)) {
    if (mode !== MODE_BASE && mode !== MODE_PSK) throw new Error(`no HPKE mode ${mode}`);
    if ((mode === MODE_PSK) !== (psk.length > 0) || (psk.length > 0) !== (pskId.length > 0)) throw new Error('inconsistent PSK inputs');
    const pskIdHash = labeledExtract(kemId, Buffer.alloc(0), 'psk_id_hash', pskId);
    const infoHash = labeledExtract(kemId, Buffer.alloc(0), 'info_hash', info);
    const context = Buffer.concat([Buffer.from([mode]), pskIdHash, infoHash]);
    const secret = labeledExtract(kemId, sharedSecret, 'secret', psk);
    try {
        return {
            kemId,
            key: labeledExpand(kemId, secret, 'key', context, NK),
            baseNonce: labeledExpand(kemId, secret, 'base_nonce', context, NN),
            exporterSecret: labeledExpand(kemId, secret, 'exp', context, NH),
        };
    } finally {
        secret.fill(0);
    }
}

// The nonce of message `seq` of a context: its base nonce XOR seq, 12 bytes.
function nonceOf(context, seq) {
    const counter = uint(seq, NN);
    return Buffer.from(context.baseNonce.map((b, i) => b ^ counter[i]));
}

// AES-256-GCM: the ciphertext followed by its 16-byte tag.
function seal(key, nonce, aad, plaintext) {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

// The plaintext, or null where the tag does not verify; no byte is answered
// before the tag verified.
function open(key, nonce, aad, ciphertext) {
    if (ciphertext.length < NT) return null;
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
        decipher.setAAD(aad);
        decipher.setAuthTag(ciphertext.subarray(ciphertext.length - NT));
        return Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - NT)), decipher.final()]);
    } catch (e) {
        return null;
    }
}

// Export(exporterContext, length) of a context.
const exportSecret = (context, exporterContext, length) => labeledExpand(context.kemId, context.exporterSecret, 'sec', exporterContext, length);

module.exports = {
    KDF_HKDF_SHA384,
    AEAD_AES_256_GCM,
    MODE_BASE,
    MODE_PSK,
    NH,
    NT,
    uint,
    keySchedule,
    nonceOf,
    seal,
    open,
    exportSecret,
};
