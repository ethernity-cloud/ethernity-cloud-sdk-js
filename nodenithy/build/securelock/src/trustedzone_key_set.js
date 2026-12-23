'use strict';
// The securelock's reads and checks of the trustedzone's suite-2 key set
// before it answers a hand-over (pox-smart-contract-litvm spec key-set.json
// readers.securelock, readers.unsafe): the newest v3 entry of the
// trustedzone's name, getLatestTrustedZoneImageCertPublicKey(name, "v3"),
// its value trustedZoneImageKeySet(hash, 2), and on the attested road its
// session name getTrustedZoneImageSession(hash), keyStore() of the baked
// ValidatorRegistry and identityKey of the session name followed by
// /keyset/2; K1 to K7 on the attested road, K1 to K5 on the -unsafe road (a
// securelock that bakes no ValidatorRegistry).
const { ethers } = require('ethers');
const key_set = require('./key_set');

const REGISTRY_ABI = [
    'function getLatestTrustedZoneImageCertPublicKey(string imageName, string version) view returns (string, string, string)',
    'function trustedZoneImageKeySet(string ipfsHash, uint8 suite) view returns (bytes)',
    'function getTrustedZoneImageSession(string ipfsHash) view returns (string)',
];
const VALIDATOR_REGISTRY_ABI = ['function keyStore() view returns (address)'];
// identityKey of ethernity-cas contracts/CasKeyStore.sol: the newest
// recorded version of a name, its key and the time it was recorded; version
// 0 and an empty key for none.
const KEY_STORE_ABI = ['function identityKey(string name) view returns (uint32 version, bytes publicKey, uint64 recordedAt)'];

const bytesOf = (hex) => Buffer.from(ethers.utils.arrayify(hex || '0x'));
// The record of no record: version 0 and an empty key.
const NO_RECORD = Object.freeze({ version: 0, key: Buffer.alloc(0) });

// { hash, value, keyVersion, publicKey, refusal: null } of the trustedzone
// name `trustedZoneName` read through `provider` from the Image Registry at
// `registryAddress` and, unless `unsafe`, the key store of the
// ValidatorRegistry at `validatorRegistryAddress`; refusal the first check
// that fails. Each view is read through `view(what, call)`, which makes
// `call()` again until it answers and resolves null where it answers with a
// revert or with no data: no newest entry is an empty key set, no session
// name the empty name, no key store or no record the record of version 0.
async function trustedzoneKeySet({ provider, registryAddress, validatorRegistryAddress, trustedZoneName, unsafe, view }) {
    const registry = new ethers.Contract(registryAddress, REGISTRY_ABI, provider);
    const newest = await view('the newest entry of the trustedzone\'s name', () => registry.getLatestTrustedZoneImageCertPublicKey(trustedZoneName, 'v3'));
    const hash = newest === null ? null : newest[0];
    const value = hash === null ? Buffer.alloc(0)
        : bytesOf(await view('the trustedzone\'s key set', () => registry.trustedZoneImageKeySet(hash, key_set.SUITE)));
    const answer = (refusal) => ({
        hash,
        value,
        keyVersion: refusal === null ? key_set.keyVersionOf(value) : null,
        publicKey: refusal === null ? Buffer.from(key_set.publicKeyOf(value)) : null,
        refusal,
    });
    const formRefusal = key_set.formRefusal(value);
    if (formRefusal !== null || unsafe) return answer(formRefusal);
    const session = (await view('the trustedzone\'s session name', () => registry.getTrustedZoneImageSession(hash))) ?? '';
    const name = key_set.recordNameOf(session);
    if (name === null) return answer('K6');
    const validatorRegistry = new ethers.Contract(validatorRegistryAddress, VALIDATOR_REGISTRY_ABI, provider);
    const storeAddress = await view('the key store', () => validatorRegistry.keyStore());
    let record = NO_RECORD;
    if (storeAddress !== null) {
        const store = new ethers.Contract(storeAddress, KEY_STORE_ABI, provider);
        const read = await view(`the key-set record ${name}`, () => store.identityKey(name));
        if (read !== null) record = { version: Number(read.version), key: bytesOf(read.publicKey) };
    }
    return answer(key_set.checkValue(value, { session, record }));
}

module.exports = { REGISTRY_ABI, VALIDATOR_REGISTRY_ABI, KEY_STORE_ABI, trustedzoneKeySet };
