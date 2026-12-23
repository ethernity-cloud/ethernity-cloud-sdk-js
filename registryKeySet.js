'use strict';

/* The securelock image's suite-2 key set, which ecld-publish writes into the
 * Image Registry (pox-smart-contract-litvm spec key-set.json registrant,
 * members.recordName, readers).
 *
 * The publish's road follows its network:
 *   - attested: a row with a SessionRegistry and a ValidatorRegistry, whose
 *     validator set is ethernity-cas. The session name gets a record only
 *     where it is 1 to 247 bytes and holds no /, so a publish of another name
 *     stops before the image is registered. The key is the harvest's; the
 *     members' record of the session's value (identityKey of
 *     <session>/keyset/2 at the key store of the ValidatorRegistry's
 *     keyStore()) is waited for; the value is built with the record's version
 *     and its SHA-256 must be the record's key;
 *   - unsafe: a twin. The key is the harvest's, the value takes keyVersion
 *     1, and no record is read.
 * A row that is neither has no road: its securelock would sign its own
 * certificate, and such an image gets no key set and no certificate
 * (registrant.rule). The harvest without its line, with a line outside its
 * form or with two lines of different keys stops the publish before the
 * certificate, and so does a key that fails K3 or K4. The key set is written
 * with setImageKeySet(hash, 2, value) after the image's registration and
 * before its certificate; a value written already for the hash and suite 2
 * is left where it is the same, and stops the publish where it is another.
 * It is then read back until it is the value written, and held to the
 * readers' checks before the certificate. */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const key_set = require('./nodenithy/build/securelock/src/key_set.js');

// ECImageRegistryV4's ABI as ecld-publish calls it (nodenithy/run/image_registry.abi,
// pox-smart-contract-litvm abi/ECImageRegistryV4.json at 33153c03):
// imageKeySet, setImageKeySet, getLatestImageVersionPublicKey, KeySetRefused.
const REGISTRY_ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'nodenithy', 'run', 'image_registry.abi'), 'utf8'));
const VALIDATOR_REGISTRY_ABI = ['function keyStore() view returns (address)'];
// identityKey of ethernity-cas contracts/CasKeyStore.sol: the newest
// recorded version of a name, its key and the time it was recorded; version
// 0 and an empty key for none.
const KEY_STORE_ABI = ['function identityKey(string name) view returns (uint32 version, bytes publicKey, uint64 recordedAt)'];
const RECORD_WAIT_MS = 180000;
const RECORD_POLL_MS = 5000;

const ROADS = Object.freeze({ attested: 'attested', unsafe: 'unsafe' });
const bytesOf = (hex) => Buffer.from(ethers.utils.arrayify(hex));
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();

// The road of a publish on `row`: unsafe on a twin, attested on a row with a
// SessionRegistry; throws the refusal of any other row.
function keySetRoad(row) {
  if (row.twinOf) return ROADS.unsafe;
  if (row.sessionRegistry) return ROADS.attested;
  throw new Error(`${row.displayName} has no SessionRegistry and is not an -unsafe network: a securelock of it would sign `
    + 'its own certificate, and such an image gets no key set and no certificate');
}

// Why the session name `session` stops a publish on `road`, or null.
function sessionNameRefusal(road, session) {
  if (road !== ROADS.attested || (typeof session === 'string' && key_set.recordNameOf(session) !== null)) return null;
  return `the session name ${JSON.stringify(String(session))} gets no key-set record (the members record a key set `
    + 'under the session name followed by /keyset/2, a name of 1 to 247 bytes that holds no /): its image would take no order';
}

// The 1,665-byte key of the harvest's output, or an Error that names why
// there is none (none, form, twoKeys) or the check K3 or K4 the key fails.
function harvestedKey(output) {
  const read = key_set.readHarvest(output);
  if (read.why === 'none') return new Error('the securelock printed no SUITE2_KEY:0051: line at the harvest: its image would hold no suite-2 key set and take no order');
  if (read.why === 'form') return new Error('the securelock\'s SUITE2_KEY:0051: line is not 3,330 lower-case hex digits');
  if (read.why === 'twoKeys') return new Error('the harvest printed two SUITE2_KEY:0051: lines of different keys');
  const refusal = key_set.formRefusal(key_set.valueOf(1, read.key));
  if (refusal !== null) return new Error(`the securelock's suite-2 key fails ${refusal}`);
  return read.key;
}

// The members' record at the session's key-set name: { version, key }.
async function membersRecord(provider, validatorRegistry, session) {
  const name = key_set.recordNameOf(session);
  const registry = new ethers.Contract(validatorRegistry, VALIDATOR_REGISTRY_ABI, provider);
  const store = new ethers.Contract(await registry.keyStore(), KEY_STORE_ABI, provider);
  const record = await store.identityKey(name);
  return { version: Number(record.version), key: bytesOf(record.publicKey) };
}

// The record of `read()` once it holds a version, read every pollMs up to
// waitMs; throws when none stands by then.
async function waitForRecord(read, { waitMs = RECORD_WAIT_MS, pollMs = RECORD_POLL_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
  const deadline = now() + waitMs;
  for (;;) {
    let record = null;
    try {
      record = await read();
    } catch (e) {
      record = null;
    }
    if (record && record.version > 0) return record;
    if (now() >= deadline) throw new Error(`the members recorded no key set of the session within ${waitMs / 1000} s`);
    await sleep(pollMs);
  }
}

// The value of `key` on `road`: keyVersion 1 on the unsafe road; on the
// attested road the record's version, the value's SHA-256 the record's key,
// else an Error: a key that is not the members' is not written.
function keySetValue(road, key, record) {
  if (road === ROADS.unsafe) return key_set.valueOf(1, key);
  const value = key_set.valueOf(record.version, key);
  if (!sha256(value).equals(Buffer.from(record.key))) {
    return new Error(`the securelock's suite-2 key is not the one the members recorded at version ${record.version} (`
      + `SHA-256 of the value ${sha256(value).toString('hex')}, record ${Buffer.from(record.key).toString('hex')})`);
  }
  return value;
}

// Writes `value` as the suite-2 key set of `ipfsHash` through
// `write(method, ...args)` unless the registry holds it already: answers
// 'written' or 'kept'; throws for another value written already.
async function writeKeySet(provider, registryAddress, ipfsHash, value, write) {
  const registry = new ethers.Contract(registryAddress, REGISTRY_ABI, provider);
  const held = bytesOf(await registry.imageKeySet(ipfsHash, key_set.SUITE));
  if (held.length > 0) {
    if (held.equals(value)) return 'kept';
    throw new Error(`the image registry holds another suite-2 key set for ${ipfsHash}; a key set is written once`);
  }
  await write('setImageKeySet', ipfsHash, key_set.SUITE, value);
  return 'written';
}

// The suite-2 key set of `ipfsHash` as the registry holds it (bytes, empty
// for none).
async function heldKeySet(provider, registryAddress, ipfsHash) {
  return bytesOf(await new ethers.Contract(registryAddress, REGISTRY_ABI, provider).imageKeySet(ipfsHash, key_set.SUITE));
}

// The first of the readers' checks the key set `value` of `ipfsHash` fails
// on `road`, or null (key_set.js checkValue): on the attested road K1 to K7,
// with the session the registry records for the image (getImageSession) and
// the members' record of it at the ValidatorRegistry `validatorRegistry`; on
// the unsafe road K1 to K5.
async function readerRefusal(provider, registryAddress, validatorRegistry, road, ipfsHash, value) {
  if (road === ROADS.unsafe) return key_set.checkValue(value, { unsafe: true });
  const session = await new ethers.Contract(registryAddress, REGISTRY_ABI, provider).getImageSession(ipfsHash);
  const record = key_set.recordNameOf(session) === null ? null : await membersRecord(provider, validatorRegistry, session);
  return key_set.checkValue(value, { session, record });
}

module.exports = {
  ROADS,
  keySetRoad,
  sessionNameRefusal,
  harvestedKey,
  membersRecord,
  waitForRecord,
  keySetValue,
  writeKeySet,
  heldKeySet,
  readerRefusal,
};
