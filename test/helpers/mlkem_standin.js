'use strict';
// ML-KEM (FIPS 203) in JavaScript over node:crypto's SHA-3 and SHAKE, the
// text of etny-nodenithy main 07f81e6 v3/build/trustedzone/test/mlkem_standin.js:
// the stand-in of the securelock's mlkem.js interface (mlkem.node, the
// trustedzone build's addon over mlkem-native) on the test side.
// keyPair1024(seed64), decapsulate1024(cipherText, secretKey) and
// encapsulate1024(publicKey, coins32) answer what ML-KEM.KeyGen_internal,
// ML-KEM.Decaps_internal and ML-KEM.Encaps_internal answer for ML-KEM-1024.
// Not constant-time. Nothing of this file is in the securelock's sources.
const crypto = require('node:crypto');

const Q = 3329;
const N = 256;
const P = { k: 4, eta1: 2, eta2: 2, du: 11, dv: 5 };

function bitRev7(i) {
    let r = 0;
    for (let b = 0; b < 7; b++) r |= ((i >> b) & 1) << (6 - b);
    return r;
}

function powMod(base, exp) {
    let r = 1;
    let b = base % Q;
    let e = exp;
    while (e > 0) {
        if (e & 1) r = (r * b) % Q;
        b = (b * b) % Q;
        e >>= 1;
    }
    return r;
}

const ZETAS = Array.from({ length: 128 }, (_, i) => powMod(17, bitRev7(i)));
const GAMMAS = Array.from({ length: 128 }, (_, i) => powMod(17, 2 * bitRev7(i) + 1));

const mod = (x) => ((x % Q) + Q) % Q;

function ntt(f) {
    const a = f.slice();
    let k = 1;
    for (let len = 128; len >= 2; len >>= 1) {
        for (let start = 0; start < N; start += 2 * len) {
            const zeta = ZETAS[k++];
            for (let j = start; j < start + len; j++) {
                const t = (zeta * a[j + len]) % Q;
                a[j + len] = mod(a[j] - t);
                a[j] = (a[j] + t) % Q;
            }
        }
    }
    return a;
}

function invNtt(f) {
    const a = f.slice();
    let k = 127;
    for (let len = 2; len <= 128; len <<= 1) {
        for (let start = 0; start < N; start += 2 * len) {
            const zeta = ZETAS[k--];
            for (let j = start; j < start + len; j++) {
                const t = a[j];
                a[j] = (t + a[j + len]) % Q;
                a[j + len] = (zeta * mod(a[j + len] - t)) % Q;
            }
        }
    }
    return a.map((x) => (x * 3303) % Q);
}

function multiplyNtts(f, g) {
    const h = new Array(N);
    for (let i = 0; i < 128; i++) {
        const [a0, a1, b0, b1] = [f[2 * i], f[2 * i + 1], g[2 * i], g[2 * i + 1]];
        h[2 * i] = (a0 * b0 + ((a1 * b1) % Q) * GAMMAS[i]) % Q;
        h[2 * i + 1] = (a0 * b1 + a1 * b0) % Q;
    }
    return h;
}

const addPoly = (f, g) => f.map((x, i) => (x + g[i]) % Q);
const subPoly = (f, g) => f.map((x, i) => mod(x - g[i]));

function byteEncode(f, d) {
    const out = Buffer.alloc(32 * d);
    let bit = 0;
    for (const x of f) {
        for (let b = 0; b < d; b++, bit++) {
            if ((x >> b) & 1) out[bit >> 3] |= 1 << (bit & 7);
        }
    }
    return out;
}

function byteDecode(bytes, d) {
    const f = new Array(N).fill(0);
    let bit = 0;
    for (let i = 0; i < N; i++) {
        let x = 0;
        for (let b = 0; b < d; b++, bit++) x |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << b;
        f[i] = d === 12 ? x % Q : x;
    }
    return f;
}

const compress = (x, d) => Math.floor((x * (1 << d) * 2 + Q) / (2 * Q)) % (1 << d);
const decompress = (y, d) => Math.floor((y * Q * 2 + (1 << d)) / (2 * (1 << d)));

const shake = (alg, data, length) => crypto.createHash(alg, { outputLength: length }).update(data).digest();
const hashG = (data) => {
    const g = crypto.createHash('sha3-512').update(data).digest();
    return [g.subarray(0, 32), g.subarray(32)];
};
const hashH = (data) => crypto.createHash('sha3-256').update(data).digest();
const hashJ = (data) => shake('shake256', data, 32);
const prf = (eta, s, b) => shake('shake256', Buffer.concat([s, Buffer.from([b])]), 64 * eta);

function sampleNtt(seed34) {
    for (let length = 840; ; length *= 2) {
        const stream = shake('shake128', seed34, length);
        const a = [];
        for (let at = 0; at + 3 <= length && a.length < N; at += 3) {
            const d1 = stream[at] + 256 * (stream[at + 1] & 0x0f);
            const d2 = (stream[at + 1] >> 4) + 16 * stream[at + 2];
            if (d1 < Q) a.push(d1);
            if (d2 < Q && a.length < N) a.push(d2);
        }
        if (a.length === N) return a;
    }
}

function samplePolyCbd(bytes, eta) {
    const f = new Array(N);
    for (let i = 0; i < N; i++) {
        let x = 0;
        let y = 0;
        for (let j = 0; j < eta; j++) {
            const bx = 2 * i * eta + j;
            const by = 2 * i * eta + eta + j;
            x += (bytes[bx >> 3] >> (bx & 7)) & 1;
            y += (bytes[by >> 3] >> (by & 7)) & 1;
        }
        f[i] = mod(x - y);
    }
    return f;
}

function matrix(rho, k) {
    const a = [];
    for (let i = 0; i < k; i++) {
        a.push([]);
        for (let j = 0; j < k; j++) a[i].push(sampleNtt(Buffer.concat([rho, Buffer.from([j, i])])));
    }
    return a;
}

function pkeKeyGen(d) {
    const [rho, sigma] = hashG(Buffer.concat([d, Buffer.from([P.k])]));
    const a = matrix(rho, P.k);
    let n = 0;
    const s = [];
    const e = [];
    for (let i = 0; i < P.k; i++) s.push(ntt(samplePolyCbd(prf(P.eta1, sigma, n++), P.eta1)));
    for (let i = 0; i < P.k; i++) e.push(ntt(samplePolyCbd(prf(P.eta1, sigma, n++), P.eta1)));
    const t = [];
    for (let i = 0; i < P.k; i++) {
        let acc = e[i];
        for (let j = 0; j < P.k; j++) acc = addPoly(acc, multiplyNtts(a[i][j], s[j]));
        t.push(acc);
    }
    return { ek: Buffer.concat([...t.map((f) => byteEncode(f, 12)), rho]), dk: Buffer.concat(s.map((f) => byteEncode(f, 12))) };
}

function pkeEncrypt(ek, m, r) {
    const t = [];
    for (let i = 0; i < P.k; i++) t.push(byteDecode(ek.subarray(384 * i, 384 * (i + 1)), 12));
    const a = matrix(ek.subarray(384 * P.k), P.k);
    let n = 0;
    const y = [];
    const e1 = [];
    for (let i = 0; i < P.k; i++) y.push(ntt(samplePolyCbd(prf(P.eta1, r, n++), P.eta1)));
    for (let i = 0; i < P.k; i++) e1.push(samplePolyCbd(prf(P.eta2, r, n++), P.eta2));
    const e2 = samplePolyCbd(prf(P.eta2, r, n), P.eta2);
    const u = [];
    for (let i = 0; i < P.k; i++) {
        let acc = new Array(N).fill(0);
        for (let j = 0; j < P.k; j++) acc = addPoly(acc, multiplyNtts(a[j][i], y[j]));
        u.push(addPoly(invNtt(acc), e1[i]));
    }
    let tv = new Array(N).fill(0);
    for (let j = 0; j < P.k; j++) tv = addPoly(tv, multiplyNtts(t[j], y[j]));
    const mu = byteDecode(m, 1).map((bit) => decompress(bit, 1));
    const v = addPoly(addPoly(invNtt(tv), e2), mu);
    return Buffer.concat([...u.map((f) => byteEncode(f.map((x) => compress(x, P.du)), P.du)), byteEncode(v.map((x) => compress(x, P.dv)), P.dv)]);
}

function pkeDecrypt(dk, c) {
    const c1 = c.subarray(0, 32 * P.du * P.k);
    const c2 = c.subarray(32 * P.du * P.k);
    const u = [];
    for (let i = 0; i < P.k; i++) u.push(byteDecode(c1.subarray(32 * P.du * i, 32 * P.du * (i + 1)), P.du).map((y) => decompress(y, P.du)));
    const v = byteDecode(c2, P.dv).map((y) => decompress(y, P.dv));
    let acc = new Array(N).fill(0);
    for (let i = 0; i < P.k; i++) acc = addPoly(acc, multiplyNtts(byteDecode(dk.subarray(384 * i, 384 * (i + 1)), 12), ntt(u[i])));
    return byteEncode(subPoly(v, invNtt(acc)).map((x) => compress(x, 1)), 1);
}

function keyPair1024(seed) {
    const s = Buffer.from(seed);
    if (s.length !== 64) throw new Error('an ML-KEM seed is 64 bytes, d then z');
    const { ek, dk } = pkeKeyGen(s.subarray(0, 32));
    return { publicKey: ek, secretKey: Buffer.concat([dk, ek, hashH(ek), s.subarray(32)]) };
}

function encapsulate1024(publicKey, coins) {
    const ek = Buffer.from(publicKey);
    const m = Buffer.from(coins);
    if (ek.length !== 384 * P.k + 32 || m.length !== 32) throw new Error('an encapsulation takes the key and 32 bytes');
    const [key, r] = hashG(Buffer.concat([m, hashH(ek)]));
    return { cipherText: pkeEncrypt(ek, m, r), sharedSecret: Buffer.from(key) };
}

function decapsulate1024(cipherText, secretKey) {
    const c = Buffer.from(cipherText);
    const dk = Buffer.from(secretKey);
    const ek = dk.subarray(384 * P.k, 768 * P.k + 32);
    const h = dk.subarray(768 * P.k + 32, 768 * P.k + 64);
    const z = dk.subarray(768 * P.k + 64);
    const m = pkeDecrypt(dk.subarray(0, 384 * P.k), c);
    const [key, r] = hashG(Buffer.concat([m, h]));
    return pkeEncrypt(ek, m, r).equals(c) ? Buffer.from(key) : hashJ(Buffer.concat([z, c]));
}

module.exports = { keyPair1024, decapsulate1024, encapsulate1024 };
