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
// identityKey of ethernity-cas contracts/CasKeyStore.sol (feature/matching
// 8d3185d): the newest recorded version of a name, its key and the time it
// was recorded; version 0 and an empty key for none.
const KEY_STORE_ABI = ['function identityKey(string name) view returns (uint32 version, bytes publicKey, uint64 recordedAt)'];

const bytesOf = (hex) => Buffer.from(ethers.utils.arrayify(hex));

// { hash, value, keyVersion, publicKey, refusal: null } of the trustedzone
// name `trustedZoneName` read through `provider` from the Image Registry at
// `registryAddress` and, unless `unsafe`, the key store of the
// ValidatorRegistry at `validatorRegistryAddress`; refusal the first check
// that fails. A read the chain does not answer throws.
async function trustedzoneKeySet({ provider, registryAddress, validatorRegistryAddress, trustedZoneName, unsafe }) {
    const registry = new ethers.Contract(registryAddress, REGISTRY_ABI, provider);
    const [hash] = await registry.getLatestTrustedZoneImageCertPublicKey(trustedZoneName, 'v3');
    const value = bytesOf(await registry.trustedZoneImageKeySet(hash, key_set.SUITE));
    const answer = (refusal) => ({
        hash,
        value,
        keyVersion: refusal === null ? key_set.keyVersionOf(value) : null,
        publicKey: refusal === null ? Buffer.from(key_set.publicKeyOf(value)) : null,
        refusal,
    });
    const formRefusal = key_set.formRefusal(value);
    if (formRefusal !== null || unsafe) return answer(formRefusal);
    const session = await registry.getTrustedZoneImageSession(hash);
    const name = key_set.recordNameOf(session);
    if (name === null) return answer('K6');
    const validatorRegistry = new ethers.Contract(validatorRegistryAddress, VALIDATOR_REGISTRY_ABI, provider);
    const store = new ethers.Contract(await validatorRegistry.keyStore(), KEY_STORE_ABI, provider);
    const record = await store.identityKey(name);
    return answer(key_set.checkValue(value, { session, record: { version: Number(record.version), key: bytesOf(record.publicKey) } }));
}

module.exports = { REGISTRY_ABI, VALIDATOR_REGISTRY_ABI, KEY_STORE_ABI, trustedzoneKeySet };
