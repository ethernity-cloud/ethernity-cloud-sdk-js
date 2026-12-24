'use strict';

/* The tests ecld-publish makes before its first send, and what a build
 * records for them.
 *
 * A build records in .env the network and the template it was made for and
 * the state registry it bakes (BUILD_NETWORK, BUILD_TEMPLATE,
 * BUILD_STATE_REGISTRY), the trustedzone it bundles: the tag it was pulled
 * by (TRUSTEDZONE_IMAGE_REF), the digest of the manifest it pushed into the
 * tree (TRUSTEDZONE_IMAGE_DIGEST) and the measurement the image is signed
 * with (MRENCLAVE_TRUSTEDZONE_SIGNED), and the digest of the LAS's manifest
 * it pushed into the tree (LAS_IMAGE_DIGEST, empty on a twin, whose tree
 * carries no LAS). ecld-build clears the seven at its start, writes the
 * trustedzone's three after its push, the LAS's after its push and the
 * first three last, so a build that stopped records no target. The publish
 * refuses a build that records none, one made for another network or
 * template than the project is set to, one that bakes another state
 * registry than the row's, a bundled trustedzone other than the one
 * recorded or than its network admits, and a LAS other than the one
 * recorded. */

const crypto = require('crypto');
const networks = require('./networks.js');

const BUILD_RECORD = Object.freeze([
  'BUILD_NETWORK', 'BUILD_TEMPLATE', 'BUILD_STATE_REGISTRY',
  'TRUSTEDZONE_IMAGE_REF', 'TRUSTEDZONE_IMAGE_DIGEST', 'MRENCLAVE_TRUSTEDZONE_SIGNED', 'LAS_IMAGE_DIGEST',
]);
const RERUN = '       Refusing to publish; run ecld-build again.';
// The extension an -unsafe trustedzone's self-signed certificate records its
// MR_ENCLAVE in, as hex text.
const MEASUREMENT_EXTENSION = '1.3.6.1.4.1.99999.1';
const MEASUREMENT_OID_DER = Buffer.from('06092b06010401868d1f01', 'hex');

const value = (env, key) => String(env[key] || '').trim();

// The .env values a build records of its target `target` (buildTarget.js)
// on the road `serviceType`.
const targetRecord = (target, serviceType) => ({
  BUILD_NETWORK: target.row.name,
  BUILD_TEMPLATE: serviceType,
  BUILD_STATE_REGISTRY: target.stateRegistry,
});

// Why a publish of the project `env` on `row` refuses its build's target,
// as the lines it prints, or null: no target recorded, another network or
// template, and with saved state on another state registry than the row's.
function targetRefusal(env, row) {
  const network = value(env, 'BUILD_NETWORK');
  const template = value(env, 'BUILD_TEMPLATE');
  if (!network || !template) {
    return ['Error: this build records no network and template it was made for.', '       Run ecld-build, then publish again.'];
  }
  const builtRow = networks.rowOf(network);
  if (builtRow !== row || template !== value(env, 'SERVICE_TYPE')) {
    return [`Error: this build was made for ${network} (${template}), and the project is set to ${env.BLOCKCHAIN_NETWORK} (${env.SERVICE_TYPE}).`, RERUN];
  }
  const baked = value(env, 'BUILD_STATE_REGISTRY');
  if (networks.stateOn(env) && baked.toLowerCase() !== row.stateRegistry.toLowerCase()) {
    return [`Error: this build bakes the state registry ${baked || 'none'}, and the state registry of ${row.name} is ${row.stateRegistry}.`, RERUN];
  }
  return null;
}

// The trustedzone the build recorded in `env`: { reference, digest, signed }.
// Throws, with the lines the publish prints, where its digest or its
// measurement is missing.
function recordedTrustedzoneBuild(env) {
  const digest = value(env, 'TRUSTEDZONE_IMAGE_DIGEST');
  const signed = value(env, 'MRENCLAVE_TRUSTEDZONE_SIGNED');
  if (!digest || !signed) {
    throw new Error('this build records no TRUSTEDZONE_IMAGE_DIGEST and MRENCLAVE_TRUSTEDZONE_SIGNED.\n'
      + '       Run ecld-build, then publish again.');
  }
  return { reference: value(env, 'TRUSTEDZONE_IMAGE_REF'), digest, signed };
}

// The LAS the build recorded in `env` (LAS_IMAGE_DIGEST), '' on a twin
// `row`, whose tree carries none. Throws, with the lines the publish prints,
// where a build for a row that is no twin records none.
function recordedLasBuild(env, row) {
  const digest = value(env, 'LAS_IMAGE_DIGEST');
  if (!digest && !row.twinOf) {
    throw new Error('this build records no LAS_IMAGE_DIGEST.\n       Run ecld-build, then publish again.');
  }
  return digest;
}

// The hold of the LAS the tree serves to `recorded`, the build's record
// (recordedLasBuild), on `row`: null on a twin, whose tree carries no LAS,
// with nothing read; else the lines the publish prints, refusing where
// `servedOf()`, the digest the tree's LAS was pulled by, is another.
function lasHold(row, recorded, servedOf) {
  if (row.twinOf) return null;
  const served = servedOf();
  if (served !== recorded) {
    return {
      refused: true,
      lines: [`Error: the LAS served by this build's image tree has digest ${served || 'none'}, not the LAS_IMAGE_DIGEST recorded at build (${recorded}).`, RERUN],
    };
  }
  return { refused: false, lines: [`\t✔  The LAS is this build's image (${served})`] };
}

// A measurement as the members compare one: trimmed, without a leading 0x,
// in lower case.
function normalised(measurement) {
  const text = String(measurement).trim().toLowerCase();
  return text.startsWith('0x') ? text.slice(2) : text;
}

// The DER element starting at `at` of `der`: its tag, where its content
// starts and where it ends.
function element(der, at) {
  let length = der[at + 1];
  let start = at + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    length = der.readUIntBE(start, count);
    start += count;
  }
  return { tag: der[at], start, end: start + length };
}

// The elements of the content of the constructed element `outer`.
function children(der, outer) {
  const out = [];
  for (let at = outer.start; at < outer.end; at = out[out.length - 1].end) out.push({ at, ...element(der, at) });
  return out;
}

// The MR_ENCLAVE the certificate `pem` records in MEASUREMENT_EXTENSION, as
// 64 lower-case hex digits; null where it records none of that form or the
// text is no certificate.
function certificateMeasurement(pem) {
  try {
    const der = new crypto.X509Certificate(String(pem)).raw;
    const tbs = children(der, element(der, 0))[0];
    const tagged = children(der, tbs).find((child) => child.tag === 0xa3);
    if (!tagged) return null;
    for (const extension of children(der, children(der, tagged)[0])) {
      const parts = children(der, extension);
      if (!der.subarray(parts[0].at, parts[0].end).equals(MEASUREMENT_OID_DER)) continue;
      const octets = parts[parts.length - 1];
      const recorded = der.subarray(octets.start, octets.end).toString('ascii').trim().toLowerCase();
      return /^[0-9a-f]{64}$/.test(recorded) ? recorded : null;
    }
    return null;
  } catch (e) {
    return null;
  }
}

// Why the trustedzone the tree serves is refused, as the lines the publish
// prints, or null: `served` the digest the tree's image was pulled by,
// `measured` its SCONE_HASH under the local compose, `signed` its
// /signed_mrenclave.txt and `recorded` the build's record
// (recordedTrustedzoneBuild).
function trustedzoneBuildRefusal(recorded, served, measured, signed) {
  if (served !== recorded.digest) {
    return [`Error: the trustedzone served by this build's image tree has digest ${served || 'none'}, not the TRUSTEDZONE_IMAGE_DIGEST recorded at build (${recorded.digest}).`, RERUN];
  }
  if (!(normalised(measured) === normalised(signed) && normalised(signed) === normalised(recorded.signed))) {
    return [`Error: trustedzone runtime MRENCLAVE (${measured}) != the MRENCLAVE it is signed with (${signed || 'none'}; recorded at build ${recorded.signed}).`, RERUN];
  }
  return null;
}

// Why the network of `row` does not admit the bundled trustedzone `name`,
// which measures `measured`, or null: on a row that is no twin `admitted`,
// the measurements the rules of the latest version of its session `session`
// list for the service application (null where the SessionRegistry holds no
// version of it); on a twin `certificate`, the newest certificate of `name`.
function admissionRefusal({ row, name, measured, session, admitted, certificate }) {
  if (!row.twinOf) {
    if (admitted === null) return `the SessionRegistry holds no version of the trustedzone's session ${session}`;
    if (!admitted.map(normalised).includes(normalised(measured))) {
      return `the trustedzone of this build's tree measures ${measured}, which the rules of its session ${session} do not list`;
    }
    return null;
  }
  const recorded = certificateMeasurement(certificate);
  if (recorded !== normalised(measured)) {
    return `the trustedzone of this build's tree measures ${measured}, and the newest certificate of ${name} records ${recorded || 'no measurement'}`;
  }
  return null;
}

// The refusal of a session name whose latest version holds another body.
const sessionInUse = (session) => `${session}: this session name is in use, run ecld-build again`;

// The refusal of an image registry that holds no suite-2 key sets.
const noKeySets = (address) => `The image registry ${address} holds no suite-2 key sets (imageKeySet reverts): `
  + 'an image with no key set takes no order. Nothing is registered.';

module.exports = {
  BUILD_RECORD, MEASUREMENT_EXTENSION, targetRecord, targetRefusal, recordedTrustedzoneBuild, recordedLasBuild, lasHold, normalised,
  certificateMeasurement, trustedzoneBuildRefusal, admissionRefusal, sessionInUse, noKeySets,
};
