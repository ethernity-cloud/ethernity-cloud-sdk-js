'use strict';
// An image's suite-2 key set in the Image Registry (pox-smart-contract-litvm
// spec key-set.json): the value of suite 2, the readers' checks K1 to K7 in
// their order, the name of the members' record of a session's value, and the
// harvest's line. The same file is ecld-publish's and the securelock's.
const crypto = require('crypto');

const SUITE = 2;
const VALUE_BYTES = 1677;
const PUBLIC_KEY_BYTES = 1665;
const KEM_MLKEM1024_P384 = 0x0051;
const MAGIC = Buffer.from('ECKS', 'ascii');
const FORM = 0x01;
const RECORD_SUFFIX = '/keyset/2';
const SESSION_MAX_BYTES = 247;
const HARVEST_MARKER = 'SUITE2_KEY:0051:';

// P-384 (SEC 2): the field prime and the curve's b.
const P384_P = (1n << 384n) - (1n << 128n) - (1n << 96n) + (1n << 32n) - 1n;
const P384_B = BigInt('0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef');

const bigOf = (bytes) => BigInt('0x' + Buffer.from(bytes).toString('hex'));
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();

function modPow(base, exponent, modulus) {
    let result = 1n;
    let b = base % modulus;
    let e = exponent;
    while (e > 0n) {
        if (e & 1n) result = (result * b) % modulus;
        b = (b * b) % modulus;
        e >>= 1n;
    }
    return result;
}

function p384PointValid(point) {
    if (point.length !== 97 || point[0] !== 0x04) return false;
    const x = bigOf(point.subarray(1, 49));
    const y = bigOf(point.subarray(49));
    if (x >= P384_P || y >= P384_P) return false;
    const right = (((modPow(x, 3n, P384_P) - 3n * x + P384_B) % P384_P) + P384_P) % P384_P;
    return (y * y) % P384_P === right;
}

// FIPS 203 section 7.2 over the 1,536 coefficient bytes of an ML-KEM-1024
// encapsulation key.
function modulusValid(key) {
    for (let i = 0; i < 1536; i += 3) {
        const a = key[i] | ((key[i + 1] & 0x0f) << 8);
        const b = (key[i + 1] >> 4) | (key[i + 2] << 4);
        if (a >= 3329 || b >= 3329) return false;
    }
    return true;
}

// The value of suite 2: "ECKS", 0x01, 0x02, keyVersion (4, big-endian),
// kem_id 0x0051 and the 1,665-byte public key: 1,677 bytes.
function valueOf(keyVersion, publicKey) {
    if (publicKey.length !== PUBLIC_KEY_BYTES) throw new Error('a suite-2 public key is 1665 bytes');
    const version = Buffer.alloc(4);
    version.writeUInt32BE(keyVersion);
    const kem = Buffer.alloc(2);
    kem.writeUInt16BE(KEM_MLKEM1024_P384);
    return Buffer.concat([MAGIC, Buffer.from([FORM, SUITE]), version, kem, publicKey]);
}

// The value's keyVersion and public key.
const keyVersionOf = (value) => value.readUInt32BE(6);
const publicKeyOf = (value) => value.subarray(12);

// The first of K1 to K5 that `value` fails, or null (readers.checks).
function formRefusal(value) {
    if (value.length === 0) return 'K1';
    if (value.length !== VALUE_BYTES || !value.subarray(0, 4).equals(MAGIC) || value[4] !== FORM || value[5] !== SUITE) return 'K2';
    if (value.readUInt16BE(10) !== KEM_MLKEM1024_P384) return 'K3';
    const key = publicKeyOf(value);
    if (!p384PointValid(key.subarray(1568)) || !modulusValid(key)) return 'K4';
    if (keyVersionOf(value) < 1) return 'K5';
    return null;
}

// The name of the members' record of session `session`'s value, the session
// name followed by /keyset/2; null where the session name is not 1 to 247
// bytes or holds a / (members.recordName, K6).
function recordNameOf(session) {
    const bytes = Buffer.byteLength(String(session), 'utf8');
    if (bytes < 1 || bytes > SESSION_MAX_BYTES || String(session).includes('/')) return null;
    return `${session}${RECORD_SUFFIX}`;
}

// The first of K1 to K7 that `value` fails, or null: on the attested road
// with `session`, the session name of the value's entry, and `record`, the
// key store's identityKey at its record's name ({ version, key }); on the
// -unsafe road (`unsafe`) K1 to K5 alone (readers.unsafe). K7 fails as K7a
// for no record (version 0) and as K7b for a record of another version or
// another key.
function checkValue(value, { session = null, record = null, unsafe = false } = {}) {
    const refused = formRefusal(value);
    if (refused !== null || unsafe) return refused;
    if (recordNameOf(session) === null) return 'K6';
    if (!record || Number(record.version) === 0) return 'K7a';
    const key = Buffer.from(record.key);
    if (Number(record.version) !== keyVersionOf(value) || !key.equals(sha256(value))) return 'K7b';
    return null;
}

// The harvest's line of a 1,665-byte public key.
const harvestLine = (publicKey) => `${HARVEST_MARKER}${Buffer.from(publicKey).toString('hex')}`;

// The key the output of a harvest gives (harvest.readerRule): the line that
// holds SUITE2_KEY:0051: followed by exactly 3,330 lower-case hex digits to
// its end, whatever stands before the marker, a CR at its end dropped.
// { key, why: null }, or { key: null, why } with why none (no marker), form
// (the marker followed by anything else) or twoKeys (two such lines of
// different digits).
function readHarvest(output) {
    let key = null;
    let marked = false;
    for (const raw of String(output).split('\n')) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        const at = line.indexOf(HARVEST_MARKER);
        if (at === -1) continue;
        marked = true;
        const digits = line.slice(at + HARVEST_MARKER.length);
        if (!/^[0-9a-f]{3330}$/.test(digits)) return { key: null, why: 'form' };
        if (key !== null && key !== digits) return { key: null, why: 'twoKeys' };
        key = digits;
    }
    if (!marked) return { key: null, why: 'none' };
    return { key: Buffer.from(key, 'hex'), why: null };
}

module.exports = {
    SUITE,
    VALUE_BYTES,
    PUBLIC_KEY_BYTES,
    HARVEST_MARKER,
    valueOf,
    keyVersionOf,
    publicKeyOf,
    formRefusal,
    recordNameOf,
    checkValue,
    harvestLine,
    readHarvest,
};
