'use strict';
// A CID as the EnclaveStateRegistry holds it, its pointer (kind, digest), and
// back (pox-smart-contract-litvm spec session-rows.json pointerKinds): kind 1
// a CIDv0 (base58btc of 0x12 0x20 || digest), 2 a CIDv1 of codec raw (0x55),
// 3 a CIDv1 of codec dag-pb (0x70), each CIDv1 the b prefix and lower-case
// base32 without padding over 0x01, the codec, 0x12 0x20 and the digest; the
// digest is the sha2-256 multihash's 32 bytes. The registry's KIND_CIDV0,
// KIND_CIDV1_RAW and KIND_CIDV1_DAG_PB are these kinds.

const POINTER_KIND = Object.freeze({ cidv0: 1, cidv1Raw: 2, cidv1DagPb: 3 });
const CODEC_OF_KIND = Object.freeze({ 2: 0x55, 3: 0x70 });

// The text lengths of the two forms: 34 bytes in base58btc, and the b prefix
// and 36 bytes in base32.
const CIDV0_CHARS = 46;
const CIDV1_CHARS = 59;

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base32Encode(bytes) {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of bytes) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += BASE32[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
    return out;
}

// RFC 4648 base32, lower case, no padding; the bits after the last whole
// byte are zero, so the bytes give the text back.
function base32Decode(text) {
    let bits = 0;
    let value = 0;
    const out = [];
    for (const c of text) {
        const v = BASE32.indexOf(c);
        if (v < 0) throw new Error('not base32');
        value = ((value << 5) | v) & 0xfff;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    if ((value & ((1 << bits) - 1)) !== 0) throw new Error('not canonical base32');
    return Buffer.from(out);
}

function base58Encode(bytes) {
    let n = BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
    let out = '';
    while (n > 0n) {
        out = BASE58[Number(n % 58n)] + out;
        n /= 58n;
    }
    for (const byte of bytes) {
        if (byte !== 0) break;
        out = `1${out}`;
    }
    return out;
}

function base58Decode(text) {
    let n = 0n;
    for (const c of text) {
        const v = BASE58.indexOf(c);
        if (v < 0) throw new Error('not base58');
        n = n * 58n + BigInt(v);
    }
    const hex = n === 0n ? '' : n.toString(16);
    const body = Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
    const zeros = text.length - text.replace(/^1+/, '').length;
    return Buffer.concat([Buffer.alloc(zeros), body]);
}

// The pointer { kind, digest } of `cid`; any CID of no pointer kind throws,
// one of another length before it is decoded.
function cidPointer(cid) {
    const text = String(cid);
    if (text.length !== CIDV0_CHARS && text.length !== CIDV1_CHARS) throw new Error(`${text} is not a CID of a pointer kind`);
    if (text.startsWith('Qm')) {
        const bytes = base58Decode(text);
        if (bytes.length !== 34 || bytes[0] !== 0x12 || bytes[1] !== 0x20) throw new Error(`${text} is not a CIDv0 of sha2-256`);
        return { kind: POINTER_KIND.cidv0, digest: bytes.subarray(2) };
    }
    if (text.startsWith('b')) {
        const bytes = base32Decode(text.slice(1));
        if (bytes.length !== 36 || bytes[0] !== 0x01 || bytes[2] !== 0x12 || bytes[3] !== 0x20) throw new Error(`${text} is not a CIDv1 of sha2-256`);
        const kind = bytes[1] === 0x55 ? POINTER_KIND.cidv1Raw : bytes[1] === 0x70 ? POINTER_KIND.cidv1DagPb : null;
        if (kind === null) throw new Error(`${text} is a CIDv1 of neither raw nor dag-pb`);
        return { kind, digest: bytes.subarray(4) };
    }
    throw new Error(`${text} is not a CID of a pointer kind`);
}

// The CID's text of the pointer (`kind`, `digest`, 32 bytes or 0x and 64 hex
// digits); a kind outside the table throws.
function cidOfPointer(kind, digest) {
    const bytes = typeof digest === 'string' ? Buffer.from(digest.replace(/^0x/, ''), 'hex') : Buffer.from(digest);
    if (bytes.length !== 32) throw new Error('a pointer\'s digest is 32 bytes');
    const k = Number(kind);
    if (k === POINTER_KIND.cidv0) return base58Encode(Buffer.concat([Buffer.from([0x12, 0x20]), bytes]));
    if (CODEC_OF_KIND[k] === undefined) throw new Error(`no CID of pointer kind ${kind}`);
    return `b${base32Encode(Buffer.concat([Buffer.from([0x01, CODEC_OF_KIND[k], 0x12, 0x20]), bytes]))}`;
}

module.exports = { POINTER_KIND, cidPointer, cidOfPointer };
