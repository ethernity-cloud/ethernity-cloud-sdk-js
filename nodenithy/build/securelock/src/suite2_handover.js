'use strict';
// The securelock's side of the suite-2 hand-over (pox-smart-contract-litvm
// spec handover.json, suite2-envelope.json): the envelope ECE2 of kinds 0x05
// (task.securelock, which the trustedzone seals to this securelock's key,
// mode 0x00) and 0x06 (securelock.ready.securelock, which this securelock
// seals to the trustedzone's key, mode 0x01 under the PSK exported from the
// first), the keys of the two directions exported from the second (Kf, the
// trustedzone to the securelock; Kb, the securelock to the trustedzone), and
// the ECH2 objects that carry every later object under them. No signature is
// carried between the enclaves.
const crypto = require('crypto');
const hpke = require('./hpke');
const hybrid_kem = require('./hybrid_kem');

const ENVELOPE_MAGIC = 'ECE2';
const ENVELOPE_FORMAT = 0x01;
const HEADER_BYTES = 31;
const KIND_TASK = 0x05;
const KIND_READY = 0x06;
// The mode of each kind of the envelope (suite2-envelope.json kinds).
const MODE_OF_KIND = { 0x01: 0x00, 0x02: 0x00, 0x03: 0x00, 0x04: 0x00, 0x05: 0x00, 0x06: 0x01 };

const OBJECT_MAGIC = 'ECH2';
const OBJECT_FORMAT = 0x01;
const FORWARD = 0x01;
const BACK = 0x02;
const CHUNK = 1048576;

const TASK_OBJECT = 'task.securelock';
const READY_OBJECT = 'securelock.ready.securelock';
// The clock, the forward object the trustedzone writes directly before the
// payload's, and the mark, the back object that echoes the clock's bytes at
// the program's start (handover.json clock.names, started.names).
const CLOCK_OBJECT = 'task.clock.securelock';
const STARTED_OBJECT = 'run.started.securelock';
// The clock's plaintext (handover.json clock.plaintext): its three members
// in this order with no white space, order_id and block plain decimals with
// no leading zero, hash 64 lower-case hex digits.
const CLOCK_FORM = /^\{"order_id":(0|[1-9][0-9]*),"block":(0|[1-9][0-9]*),"hash":"([0-9a-f]{64})"\}$/;
// The largest order_id and block of a clock, and the largest number of a
// config: 2^53 - 1.
const CLOCK_NUMBER_MAX = BigInt(Number.MAX_SAFE_INTEGER);
// The plaintext of session.config.securelock (handover.json
// objects.plaintexts.config): its three members in this order with no white
// space, each a plain decimal with no leading zero.
const CONFIG_FORM = /^\{"order_id":(0|[1-9][0-9]*),"close_after_seconds":(0|[1-9][0-9]*),"max_messages":(0|[1-9][0-9]*)\}$/;
// The members of task.securelock's plaintext in their order (handover.json
// task.rule), the request digest key the last, and the most commits and new
// keys a purchase declares.
const TASK_KEYS = Object.freeze(['order_id', 'challenge', 'caller', 'handover', 'commits', 'new_keys', 'request_digest_key']);
const DECLARED_MAX = 256;
// The last member of task.securelock's plaintext with the plaintext's end:
// ,"request_digest_key":" (23 bytes), the key's 32 bytes as 64 lower-case
// hex digits, and "} (2 bytes): 89 bytes.
const KEY_MEMBER_HEAD = Buffer.from(',"request_digest_key":"', 'latin1');
const KEY_MEMBER_TAIL = Buffer.from('"}', 'latin1');
const REQUEST_DIGEST_KEY_BYTES = 32;
const KEY_MEMBER_BYTES = KEY_MEMBER_HEAD.length + 2 * REQUEST_DIGEST_KEY_BYTES + KEY_MEMBER_TAIL.length;

// "<label>" || 0x00, the labels of suite 2 (proof-tags.json labels).
const label = (text) => Buffer.concat([Buffer.from(text, 'ascii'), Buffer.from([0])]);
const SEAL_LABEL = label('ecld-s2-seal');
const PSK_ID_LABEL = label('ecld-s2-handover');
const PSK_EXPORT = label('ecld-s2-handover-psk');
const FORWARD_EXPORT = label('ecld-s2-handover-forward');
const BACK_EXPORT = label('ecld-s2-handover-back');
const PSK_BYTES = 48;
const DIRECTION_KEY_BYTES = 32;

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();

function addressBytes(address) {
    const hex = String(address).replace(/^0x/, '');
    if (!/^[0-9a-fA-F]{40}$/.test(hex)) throw new Error(`${address} is no address`);
    return Buffer.from(hex, 'hex');
}

// The envelope's bytes 0 to 30: "ECE2", 0x01, kem_id, kdf_id, aead_id, the
// mode, the kind, keyVersion (4), orderId (8), encLen (2), ctLen (4).
function envelopeHeader({ kind, keyVersion, orderId, ctLen }) {
    return Buffer.concat([Buffer.from(ENVELOPE_MAGIC, 'ascii'), Buffer.from([ENVELOPE_FORMAT]),
        hpke.uint(hybrid_kem.KEM_MLKEM1024_P384, 2), hpke.uint(hpke.KDF_HKDF_SHA384, 2), hpke.uint(hpke.AEAD_AES_256_GCM, 2),
        Buffer.from([MODE_OF_KIND[kind], kind]), hpke.uint(keyVersion, 4), hpke.uint(orderId, 8),
        hpke.uint(hybrid_kem.ENC_BYTES, 2), hpke.uint(ctLen, 4)]);
}

// The info of an envelope of kind 0x05 or 0x06: "ecld-s2-seal" 0x00, the
// chain id (32 bytes), the PoX (20) and the header's bytes 0 to 24: 90 bytes.
const sealInfo = ({ chainId, pox, header }) => Buffer.concat([SEAL_LABEL, hpke.uint(chainId, 32), addressBytes(pox), header.subarray(0, 25)]);

// The context of `mode` (hpke.keySchedule) for the hybrid shared secret
// `sharedSecret`, which is zeroed once the schedule has read it, whether it
// answers or throws.
function contextOf(mode, sharedSecret, info, psk, pskId) {
    try {
        return hpke.keySchedule(hybrid_kem.KEM_MLKEM1024_P384, mode, sharedSecret, info, psk, pskId);
    } finally {
        sharedSecret.fill(0);
    }
}

// Seals `plaintext` as one message of `kind` (0x05 or 0x06) to the 1,665-byte
// `publicKey` with the 80 bytes of `randomness`, mode 0x01 with psk and
// psk_id for kind 0x06: { envelope, context }.
function sealEnvelope({ kind, publicKey, keyVersion, orderId, chainId, pox, plaintext, psk, pskId, randomness, mlkem }) {
    if (kind !== KIND_TASK && kind !== KIND_READY) throw new Error(`the securelock seals no envelope of kind ${kind}`);
    const header = envelopeHeader({ kind, keyVersion, orderId, ctLen: plaintext.length + hpke.NT });
    const info = sealInfo({ chainId, pox, header });
    const { enc, sharedSecret } = hybrid_kem.encapsulate(publicKey, randomness, mlkem);
    const context = contextOf(MODE_OF_KIND[kind], sharedSecret, info, psk, pskId);
    const envelope = Buffer.concat([header, enc, hpke.seal(context.key, hpke.nonceOf(context, 0), header, plaintext)]);
    return { envelope, context };
}

// Opens the one-message envelope `envelope` expected as `kind` (0x05 or
// 0x06) for `orderId` with the key pair of `seed`, by the opener's tests of
// suite2-envelope.json in their order: { plaintext, context, why: null }, or
// { why } with the first test that fails (form, suite, kind, orderId,
// lengths, point, aead). It keeps nothing of `seed`, and the shared secret it
// decapsulates is zeroed before it returns.
function openEnvelope(envelope, { kind, orderId, seed, chainId, pox, psk, pskId, mlkem }) {
    const fail = (why) => ({ plaintext: null, context: null, why });
    if (envelope.length < HEADER_BYTES || envelope.subarray(0, 4).toString('latin1') !== ENVELOPE_MAGIC || envelope[4] !== ENVELOPE_FORMAT) return fail('form');
    if (envelope.readUInt16BE(5) !== hybrid_kem.KEM_MLKEM1024_P384 || envelope.readUInt16BE(7) !== hpke.KDF_HKDF_SHA384
        || envelope.readUInt16BE(9) !== hpke.AEAD_AES_256_GCM || envelope[11] !== MODE_OF_KIND[envelope[12]]) return fail('suite');
    if (envelope[12] !== kind) return fail('kind');
    if (envelope.readBigUInt64BE(17) !== BigInt(orderId)) return fail('orderId');
    const encLen = envelope.readUInt16BE(25);
    const ctLen = envelope.readUInt32BE(27);
    if (encLen !== hybrid_kem.ENC_BYTES || envelope.length !== HEADER_BYTES + encLen + ctLen) return fail('lengths');
    const enc = envelope.subarray(HEADER_BYTES, HEADER_BYTES + encLen);
    if (!hybrid_kem.p384PointValid(enc.subarray(encLen - 97))) return fail('point');
    const header = envelope.subarray(0, HEADER_BYTES);
    const info = sealInfo({ chainId, pox, header });
    const context = contextOf(envelope[11], hybrid_kem.decapsulate(enc, seed, mlkem), info, psk, pskId);
    const plaintext = hpke.open(context.key, hpke.nonceOf(context, 0), header, envelope.subarray(HEADER_BYTES + encLen));
    if (plaintext === null) return fail('aead');
    return { plaintext, context, why: null };
}

// psk = Export("ecld-s2-handover-psk" || 0x00, 48) of task.securelock's
// context, and psk_id = "ecld-s2-handover" || 0x00 || SHA-256 of the bytes of
// task.securelock as they were read.
const pskOf = (taskContext) => hpke.exportSecret(taskContext, PSK_EXPORT, PSK_BYTES);
const pskIdOf = (taskBytes) => Buffer.concat([PSK_ID_LABEL, sha256(taskBytes)]);

// Kf and Kb, exported from the ready object's context.
const directionKeysOf = (readyContext) => ({
    kf: hpke.exportSecret(readyContext, FORWARD_EXPORT, DIRECTION_KEY_BYTES),
    kb: hpke.exportSecret(readyContext, BACK_EXPORT, DIRECTION_KEY_BYTES),
});

// The 32 bytes of the request digest key the last KEY_MEMBER_BYTES bytes of
// task.securelock's plaintext, `member`, carry: KEY_MEMBER_HEAD, 64
// lower-case hex digits and KEY_MEMBER_TAIL, each byte held as it stands and
// each digit read as a byte, in a Buffer of their own made by Buffer.alloc;
// null where `member` is not that form, the Buffer zeroed. No string of the
// digits and no number of the key is made.
function requestDigestKeyOf(member) {
    if (member.length !== KEY_MEMBER_BYTES) return null;
    for (let i = 0; i < KEY_MEMBER_HEAD.length; i += 1) {
        if (member[i] !== KEY_MEMBER_HEAD[i]) return null;
    }
    const tail = KEY_MEMBER_BYTES - KEY_MEMBER_TAIL.length;
    for (let i = 0; i < KEY_MEMBER_TAIL.length; i += 1) {
        if (member[tail + i] !== KEY_MEMBER_TAIL[i]) return null;
    }
    const key = Buffer.alloc(REQUEST_DIGEST_KEY_BYTES);
    for (let i = 0; i < 2 * REQUEST_DIGEST_KEY_BYTES; i += 1) {
        const c = member[KEY_MEMBER_HEAD.length + i];
        const nibble = c >= 0x30 && c <= 0x39 ? c - 0x30 : (c >= 0x61 && c <= 0x66 ? c - 0x57 : -1);
        if (nibble < 0) {
            key.fill(0);
            return null;
        }
        key[i >> 1] |= i % 2 === 0 ? nibble << 4 : nibble;
    }
    return key;
}

// The plaintext of task.securelock, its seven members in their order with
// no white space (TASK_KEYS): {"order_id":<n>,"challenge":"<the enclave
// challenge>","caller":"0x<40 lower-case hex>","handover":3,"commits":<c>,
// "new_keys":<k>,"request_digest_key":"<64 lower-case hex>"}, c and k the
// commits and new keys the purchase declares, whole numbers of 0 to
// DECLARED_MAX. The bytes before the last KEY_MEMBER_BYTES, closed with },
// are read as the text of the six members before the key; the last
// KEY_MEMBER_BYTES by requestDigestKeyOf, so that no string of the key's
// digits is made. Answers { orderId, challenge, caller, commits, newKeys,
// requestDigestKey }, requestDigestKey a Buffer of its own of the key's 32
// bytes, where the bytes are that form with order_id `orderId`, and null
// otherwise, holding no key.
function readTaskPlaintext(plaintext, orderId) {
    if (plaintext.length <= KEY_MEMBER_BYTES) return null;
    const head = Buffer.concat([plaintext.subarray(0, plaintext.length - KEY_MEMBER_BYTES), Buffer.from('}', 'latin1')]);
    let value;
    const text = head.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(head)) return null;
    try {
        value = JSON.parse(text);
    } catch (e) {
        return null;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== TASK_KEYS.length - 1 || keys.some((key, i) => key !== TASK_KEYS[i])) return null;
    if (!Number.isSafeInteger(value.order_id) || BigInt(value.order_id) !== BigInt(orderId)) return null;
    if (typeof value.challenge !== 'string' || value.challenge === '') return null;
    if (typeof value.caller !== 'string' || !/^0x[0-9a-f]{40}$/.test(value.caller)) return null;
    if (value.handover !== 3) return null;
    for (const count of [value.commits, value.new_keys]) {
        if (!Number.isInteger(count) || count < 0 || count > DECLARED_MAX) return null;
    }
    if (JSON.stringify(value) !== text) return null;
    const requestDigestKey = requestDigestKeyOf(plaintext.subarray(plaintext.length - KEY_MEMBER_BYTES));
    if (requestDigestKey === null) return null;
    return { orderId: value.order_id, challenge: value.challenge, caller: value.caller, commits: value.commits, newKeys: value.new_keys, requestDigestKey };
}

// The plaintext of session.config.securelock (CONFIG_FORM), each number at
// most 2^53 - 1. Answers { orderId, closeAfterSeconds, maxMessages } where
// the bytes are that form with order_id `orderId`, and null otherwise.
function readConfigPlaintext(plaintext, orderId) {
    const match = CONFIG_FORM.exec(plaintext.toString('latin1'));
    if (match === null) return null;
    const [order, closeAfter, maxMessages] = match.slice(1).map((digits) => BigInt(digits));
    if ([order, closeAfter, maxMessages].some((n) => n > CLOCK_NUMBER_MAX) || order !== BigInt(orderId)) return null;
    return { orderId: Number(order), closeAfterSeconds: Number(closeAfter), maxMessages: Number(maxMessages) };
}

// The plaintext of the clock, {"order_id":<n>,"block":<n>,"hash":"<64
// lower-case hex>"} (CLOCK_FORM), order_id and block at most 2^53 - 1.
// Answers { block, hash } where the bytes are that form with order_id
// `orderId`, and null otherwise. Nothing else of it is tested: the
// securelock reads no chain to hold the block to.
function readClockPlaintext(plaintext, orderId) {
    const match = CLOCK_FORM.exec(plaintext.toString('latin1'));
    if (match === null) return null;
    const [, order, block, hash] = match;
    if (BigInt(order) > CLOCK_NUMBER_MAX || BigInt(block) > CLOCK_NUMBER_MAX || BigInt(order) !== BigInt(orderId)) return null;
    return { block: Number(block), hash };
}

// The ECH2 object of `plaintext` under `key`: "ECH2", 0x01, the direction,
// the name's length and its ASCII bytes, the counter (8), ctLen (4) and the
// chunks of 1,048,576 bytes (the last 1 to 1,048,576; an empty plaintext one
// empty chunk), each sealed with AES-256-GCM under nonce = counter (8) ||
// chunk count (4) and the object's bytes 0 to 18 + n with 0x01 on the last
// chunk and 0x00 on every other as associated data.
function sealObject({ key, direction, name, counter, plaintext }) {
    const nameBytes = Buffer.from(name, 'ascii');
    if (nameBytes.length < 1 || nameBytes.length > 255) throw new Error(`an ECH2 name is 1 to 255 bytes: ${name}`);
    const chunks = [];
    if (plaintext.length === 0) chunks.push(Buffer.alloc(0));
    for (let at = 0; at < plaintext.length; at += CHUNK) chunks.push(plaintext.subarray(at, Math.min(at + CHUNK, plaintext.length)));
    const head = Buffer.concat([Buffer.from(OBJECT_MAGIC, 'ascii'), Buffer.from([OBJECT_FORMAT, direction, nameBytes.length]), nameBytes,
        hpke.uint(counter, 8), hpke.uint(plaintext.length + hpke.NT * chunks.length, 4)]);
    const sealed = chunks.map((chunk, i) => hpke.seal(key, Buffer.concat([hpke.uint(counter, 8), hpke.uint(i, 4)]),
        Buffer.concat([head, Buffer.from([i === chunks.length - 1 ? 1 : 0])]), chunk));
    return Buffer.concat([head, ...sealed]);
}

// Reads the ECH2 object `bytes`, read under `name` in `direction`, `last` the
// last counter taken under that name (null for none), by handover.json
// objects.reading in its order: { plaintext, counter, why: null }, or { why }
// with the first test that fails (form, direction, name, counter, lengths,
// aead). No byte of a chunk is answered before its tag verified.
function readObject(bytes, { key, direction, name, last }) {
    const fail = (why) => ({ plaintext: null, counter: null, why });
    if (bytes.length < 7 || bytes.subarray(0, 4).toString('latin1') !== OBJECT_MAGIC || bytes[4] !== OBJECT_FORMAT) return fail('form');
    if (bytes[5] !== direction) return fail('direction');
    const n = bytes[6];
    if (n === 0 || bytes.length < 19 + n || bytes.subarray(7, 7 + n).toString('latin1') !== name) return fail('name');
    const counter = bytes.readBigUInt64BE(7 + n);
    if (last !== null && counter <= BigInt(last)) return fail('counter');
    const ctLen = bytes.readUInt32BE(15 + n);
    if (bytes.length !== 19 + n + ctLen || ctLen === 0) return fail('lengths');
    const head = bytes.subarray(0, 19 + n);
    const body = bytes.subarray(19 + n);
    const out = [];
    for (let at = 0, i = 0; at < body.length; i++) {
        const size = Math.min(CHUNK + hpke.NT, body.length - at);
        const isLast = at + size === body.length;
        const plaintext = hpke.open(key, Buffer.concat([hpke.uint(counter, 8), hpke.uint(i, 4)]), Buffer.concat([head, Buffer.from([isLast ? 1 : 0])]), body.subarray(at, at + size));
        if (plaintext === null || (plaintext.length === 0 && !(isLast && i === 0))) return fail('aead');
        out.push(plaintext);
        at += size;
    }
    return { plaintext: Buffer.concat(out), counter, why: null };
}

// The securelock's end of the channel of one run: the forward objects it
// reads under Kf, each above the last counter it took under the object's
// name, and the back objects it seals under Kb, each once (handover.json
// objects.backSealed): the first write under a name seals its plaintext
// under the next counter, a counter never used twice, and every later write
// under that name answers the bytes of that first sealing. Kf and Kb are
// held in memory alone.
class HandoverChannel {
    constructor({ kf, kb }) {
        this.kf = kf;
        this.kb = kb;
        this.lastForward = new Map();
        this.backCounter = 0n;
        this.sealedBack = new Map();
    }

    // { plaintext } of the forward object `bytes` read under `name`, its
    // counter taken; or { why } and nothing taken.
    readForward(name, bytes) {
        const read = readObject(bytes, { key: this.kf, direction: FORWARD, name, last: this.lastForward.has(name) ? this.lastForward.get(name) : null });
        if (read.why !== null) return { plaintext: null, why: read.why };
        this.lastForward.set(name, read.counter);
        return { plaintext: read.plaintext, why: null };
    }

    // The ECH2 bytes of the back object `name`: `plaintext` sealed under the
    // next counter at the first write under `name`, the bytes of that
    // sealing at every later one.
    back(name, plaintext) {
        if (!this.sealedBack.has(name)) {
            this.sealedBack.set(name, sealObject({ key: this.kb, direction: BACK, name, counter: this.backCounter, plaintext }));
            this.backCounter += 1n;
        }
        return this.sealedBack.get(name);
    }
}

module.exports = {
    KIND_TASK,
    KIND_READY,
    FORWARD,
    BACK,
    TASK_OBJECT,
    READY_OBJECT,
    CLOCK_OBJECT,
    STARTED_OBJECT,
    envelopeHeader,
    sealInfo,
    sealEnvelope,
    openEnvelope,
    pskOf,
    pskIdOf,
    directionKeysOf,
    TASK_KEYS,
    DECLARED_MAX,
    readTaskPlaintext,
    readClockPlaintext,
    readConfigPlaintext,
    sealObject,
    readObject,
    HandoverChannel,
};
