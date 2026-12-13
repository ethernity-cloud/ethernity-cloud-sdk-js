'use strict';
// MLKEM1024-P384, HPKE kem_id 0x0051 (draft-ietf-hpke-pq-05;
// draft-irtf-cfrg-hybrid-kems-12, its CG framework, with
// draft-irtf-cfrg-concrete-hybrid-kems), the KEM of an enclave's suite-2
// key, over an ML-KEM of mlkem.js's interface (`mlkem`: keyPair1024,
// decapsulate1024, encapsulate1024) and node:crypto's SHAKE256, SHA3-256 and
// P-384.
//
// The 32-byte seed is the decapsulation key (secret-kinds.json
// hybrid-kem-seed): SHAKE256 expands it to 112 bytes, the first 64 the
// ML-KEM-1024 seed (d then z) and the last 48 the P-384 scalar, big-endian,
// taken where it is at least 1 and below the group order. The encapsulation
// key is ek_PQ (the 1,568-byte ML-KEM-1024 key) then ek_T (the scalar's
// point, 97 bytes uncompressed): 1,665 bytes. An encapsulation with 80 bytes
// of randomness takes the first 32 as ML-KEM-1024's coins and the last 48 as
// the sender's P-384 scalar: ct_PQ (1,568 bytes) then ct_T (the sender's
// point, 97 bytes); its shared secret is
// SHA3-256(ss_PQ || ss_T || ct_T || ek_T || "MLKEM1024-P384"), ss_T the
// 48-byte x-coordinate of the ECDH point.
const crypto = require('crypto');

const KEM_MLKEM1024_P384 = 0x0051;
const SEED_BYTES = 32;
const MLKEM1024_EK_BYTES = 1568;
const P384_POINT_BYTES = 97;
const PUBLIC_KEY_BYTES = MLKEM1024_EK_BYTES + P384_POINT_BYTES;
const ENC_BYTES = MLKEM1024_EK_BYTES + P384_POINT_BYTES;
const RANDOMNESS_BYTES = 80;
const LABEL = Buffer.from('MLKEM1024-P384', 'ascii');

// P-384 (SEC 2): the field prime, the curve's b and the group order.
const P384_P = (1n << 384n) - (1n << 128n) - (1n << 96n) + (1n << 32n) - 1n;
const P384_B = BigInt('0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef');
const P384_N = BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973');

const bigOf = (bytes) => BigInt('0x' + Buffer.from(bytes).toString('hex'));
const sha3 = (parts) => crypto.createHash('sha3-256').update(Buffer.concat(parts)).digest();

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

// True where `point` is 97 bytes, 0x04 and two coordinates below the field
// prime of a point on P-384 (suite2-envelope.json opener.tests, point;
// key-set.json readers.checks K4).
function p384PointValid(point) {
    if (point.length !== P384_POINT_BYTES || point[0] !== 0x04) return false;
    const x = bigOf(point.subarray(1, 49));
    const y = bigOf(point.subarray(49));
    if (x >= P384_P || y >= P384_P) return false;
    const right = (((modPow(x, 3n, P384_P) - 3n * x + P384_B) % P384_P) + P384_P) % P384_P;
    return (y * y) % P384_P === right;
}

// FIPS 203 section 7.2's modulus check of an ML-KEM encapsulation key of
// `k` polynomials: each of its 256 * k 12-bit coefficients, in its first
// 384 * k bytes, is below q = 3,329.
function mlkemModulusCheck(ek, k) {
    if (ek.length < 384 * k) return false;
    for (let i = 0; i < 384 * k; i += 3) {
        const a = ek[i] | ((ek[i + 1] & 0x0f) << 8);
        const b = (ek[i + 1] >> 4) | (ek[i + 2] << 4);
        if (a >= 3329 || b >= 3329) return false;
    }
    return true;
}

// The key pair whose decapsulation key is the 32-byte `seed`:
// { publicKey (1,665 bytes), pqSecretKey (the ML-KEM-1024 decapsulation
// key), ecdh (node:crypto's P-384 ECDH holding the scalar) }. Throws where
// the scalar is 0 or at least the group order.
function keyPair(seed, mlkem) {
    if (seed.length !== SEED_BYTES) throw new Error('an MLKEM1024-P384 seed is 32 bytes');
    const expanded = crypto.createHash('shake256', { outputLength: 112 }).update(seed).digest();
    const pq = mlkem.keyPair1024(expanded.subarray(0, 64));
    const scalar = expanded.subarray(64, 112);
    const value = bigOf(scalar);
    if (value === 0n || value >= P384_N) throw new Error('the seed gives no P-384 scalar');
    const ecdh = crypto.createECDH('secp384r1');
    ecdh.setPrivateKey(scalar);
    expanded.fill(0);
    return { publicKey: Buffer.concat([pq.publicKey, ecdh.getPublicKey()]), pqSecretKey: pq.secretKey, ecdh };
}

// The shared secret of the 1,665-byte encapsulation `enc` for the key pair
// of `seed`. Its ct_T is a point of P-384, which the envelope's opener tests
// before.
function decapsulate(enc, seed, mlkem) {
    if (enc.length !== ENC_BYTES) throw new Error('an MLKEM1024-P384 encapsulation is 1665 bytes');
    const pair = keyPair(seed, mlkem);
    const ctT = enc.subarray(MLKEM1024_EK_BYTES);
    const ssPq = mlkem.decapsulate1024(enc.subarray(0, MLKEM1024_EK_BYTES), pair.pqSecretKey);
    const ssT = pair.ecdh.computeSecret(ctT);
    const shared = sha3([ssPq, ssT, ctT, pair.publicKey.subarray(MLKEM1024_EK_BYTES), LABEL]);
    pair.pqSecretKey.fill(0);
    ssPq.fill(0);
    ssT.fill(0);
    return shared;
}

// True where the 48 bytes `scalar` are a P-384 scalar: at least 1 and below
// the group order.
function scalarValid(scalar) {
    const value = bigOf(scalar);
    return value !== 0n && value < P384_N;
}

// 80 bytes of encapsulation randomness from the system's source, drawn again
// while the last 48 are no P-384 scalar.
function freshRandomness() {
    for (;;) {
        const randomness = crypto.randomBytes(RANDOMNESS_BYTES);
        if (scalarValid(randomness.subarray(32))) return randomness;
    }
}

// An encapsulation to the 1,665-byte key `publicKey` with the 80 bytes of
// `randomness`: { enc (1,665 bytes), sharedSecret }. Throws for a key whose
// P-384 point is not P-384's, whose ML-KEM part fails the modulus check, and
// for a scalar that is not one.
function encapsulate(publicKey, randomness, mlkem) {
    if (publicKey.length !== PUBLIC_KEY_BYTES) throw new Error('an MLKEM1024-P384 key is 1665 bytes');
    if (randomness.length !== RANDOMNESS_BYTES) throw new Error('an MLKEM1024-P384 encapsulation takes 80 bytes');
    const ekPq = publicKey.subarray(0, MLKEM1024_EK_BYTES);
    const ekT = publicKey.subarray(MLKEM1024_EK_BYTES);
    if (!p384PointValid(ekT)) throw new Error('the key\'s P-384 point is not a point of P-384');
    if (!mlkemModulusCheck(ekPq, 4)) throw new Error('the key\'s ML-KEM-1024 part fails the modulus check');
    if (!scalarValid(randomness.subarray(32))) throw new Error('the randomness gives no P-384 scalar');
    const { cipherText, sharedSecret: ssPq } = mlkem.encapsulate1024(ekPq, randomness.subarray(0, 32));
    const ecdh = crypto.createECDH('secp384r1');
    ecdh.setPrivateKey(randomness.subarray(32));
    const ctT = ecdh.getPublicKey();
    const ssT = ecdh.computeSecret(ekT);
    const sharedSecret = sha3([ssPq, ssT, ctT, ekT, LABEL]);
    ssPq.fill(0);
    ssT.fill(0);
    return { enc: Buffer.concat([cipherText, ctT]), sharedSecret };
}

module.exports = {
    KEM_MLKEM1024_P384,
    SEED_BYTES,
    PUBLIC_KEY_BYTES,
    ENC_BYTES,
    RANDOMNESS_BYTES,
    p384PointValid,
    mlkemModulusCheck,
    keyPair,
    decapsulate,
    freshRandomness,
    encapsulate,
};
