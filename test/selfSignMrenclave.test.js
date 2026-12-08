// The certificate the nodenithy securelock signs for itself on a network
// without a CAS (self_sign.js generateCertFromMrEnclave) records its
// MR_ENCLAVE in the extension 1.3.6.1.4.1.99999.1, encoded byte for byte as
// the -unsafe trustedzone's and the Python securelock's certificates encode
// it. test/vectors/unsafe-mrenclave-certificates.json holds one of each, as
// registered on chain. The SGX report addon is a stand-in that answers a
// fixture's MR_ENCLAVE and a fixed identity scalar; jsrsasign is the
// enclave's dependency, a devDependency of this package.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const REPORT_MODULE = path.join(SRC, 'sgx_report.js');
const SELF_SIGN_MODULE = path.join(SRC, 'self_sign.js');
// DER of OBJECT IDENTIFIER 1.3.6.1.4.1.99999.1.
const OID_DER = Buffer.from('06092b06010401868d1f01', 'hex');
// A secp384r1 private scalar, 96 hex digits.
const SCALAR = '11'.repeat(48);
const { certificates } = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'vectors', 'unsafe-mrenclave-certificates.json'), 'utf8'));

// The DER element starting at `at`: its tag, where its content starts and
// where it ends.
function element(der, at) {
  let length = der[at + 1];
  let start = at + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = der.readUIntBE(start, count);
    start += count;
  }
  return { at, tag: der[at], start, end: start + length };
}

// The elements of the content of the constructed element `outer`.
function children(der, outer) {
  const out = [];
  for (let at = outer.start; at < outer.end; at = out[out.length - 1].end) out.push(element(der, at));
  return out;
}

// The DER of each Extension of the certificate in `pem`, in order: the
// elements of the SEQUENCE in tbsCertificate's [3].
function extensions(pem) {
  const der = Buffer.from(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''), 'base64');
  const tbs = children(der, element(der, 0))[0];
  const tagged = children(der, tbs).find((child) => child.tag === 0xa3);
  assert.ok(tagged, 'the certificate has extensions');
  return children(der, children(der, tagged)[0]).map((ext) => der.subarray(ext.at, ext.end));
}

// The Extension that records `mrenclave`: not critical (no BOOLEAN), its
// OCTET STRING the 64 ASCII hex digits.
function recorded(mrenclave) {
  const value = Buffer.from(mrenclave, 'utf8');
  const octets = Buffer.concat([Buffer.from([0x04, value.length]), value]);
  const content = Buffer.concat([OID_DER, octets]);
  return Buffer.concat([Buffer.from([0x30, content.length]), content]);
}

// self_sign.js loaded with the SGX report addon answering `mrenclave` and
// SCALAR, and the roles deriveIdentityScalar was asked for.
function selfSign(mrenclave) {
  const roles = [];
  const report = new Module(REPORT_MODULE, null);
  report.filename = REPORT_MODULE;
  report.loaded = true;
  report.exports = {
    getMrEnclave: () => mrenclave,
    deriveIdentityScalar: (role) => { roles.push(role); return SCALAR; },
  };
  require.cache[REPORT_MODULE] = report;
  delete require.cache[SELF_SIGN_MODULE];
  try {
    return { ...require(SELF_SIGN_MODULE), roles };
  } finally {
    delete require.cache[REPORT_MODULE];
    delete require.cache[SELF_SIGN_MODULE];
  }
}

test('each registered certificate records its MR_ENCLAVE in one extension, not critical, as 64 ASCII hex digits', () => {
  assert.equal(certificates.length, 2);
  for (const fixture of certificates) {
    assert.match(fixture.mrenclave, /^[0-9a-f]{64}$/, fixture.kind);
    assert.deepEqual(extensions(fixture.certificate), [recorded(fixture.mrenclave)], fixture.kind);
    assert.equal(recorded(fixture.mrenclave).toString('hex'),
      `304d06092b06010401868d1f010440${Buffer.from(fixture.mrenclave, 'utf8').toString('hex')}`, fixture.kind);
  }
});

test('the securelock certificate carries the registered certificates\' extension, byte for byte, for their MR_ENCLAVE', () => {
  for (const fixture of certificates) {
    const { generateCertFromMrEnclave, roles } = selfSign(fixture.mrenclave);
    const { certPem, mrEnclaveHex } = generateCertFromMrEnclave('SecureLock Enclave');
    assert.equal(mrEnclaveHex, fixture.mrenclave, fixture.kind);
    assert.deepEqual(roles, [0], fixture.kind);
    assert.deepEqual(extensions(certPem), extensions(fixture.certificate), fixture.kind);
  }
});

test('the securelock certificate is the identity key\'s, signed by itself', () => {
  const [fixture] = certificates;
  const { privateKeyPem, certPem } = selfSign(fixture.mrenclave).generateCertFromMrEnclave('SecureLock Enclave');
  const certificate = new crypto.X509Certificate(certPem);
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  assert.equal(certificate.subject, 'CN=SecureLock Enclave');
  assert.equal(certificate.issuer, 'CN=SecureLock Enclave');
  assert.equal(privateKey.asymmetricKeyDetails.namedCurve, 'secp384r1');
  assert.equal(privateKey.export({ format: 'jwk' }).d, Buffer.from(SCALAR, 'hex').toString('base64url'));
  assert.ok(certificate.checkPrivateKey(privateKey));
  assert.ok(certificate.verify(certificate.publicKey));
});
