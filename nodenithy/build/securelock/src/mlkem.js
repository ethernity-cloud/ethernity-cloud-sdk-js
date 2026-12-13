'use strict';
// ML-KEM-1024, the interface the securelock's suite-2 code is built against
// (hybrid_kem.js takes it as `mlkem`): keyPair1024(seed), FIPS 203's
// ML-KEM.KeyGen_internal over a 64-byte seed (d then z), answering
// { publicKey (1,568 bytes), secretKey (3,168 bytes) };
// decapsulate1024(cipherText, secretKey), ML-KEM.Decaps_internal, answering
// the 32-byte shared secret; encapsulate1024(publicKey, coins),
// ML-KEM.Encaps_internal with 32 bytes of coins, answering
// { cipherText (1,568 bytes), sharedSecret (32 bytes) }; every value a
// Buffer.
//
// They are the N-API addon mlkem.node, which the etny-nodenithy
// trustedzone's build compiles from its mlkem_napi.c over its vendored
// mlkem-native (release v2.1.0) and which this securelock ships prebuilt
// beside this module, as it ships sgx_report.node. It is loaded at the first
// call; a call throws where it cannot be loaded.
const path = require('path');

let addon = null;
function load() {
    if (addon) return addon;
    const candidates = [
        path.join(__dirname, 'mlkem.node'),
        '/etny-securelock/mlkem.node',
    ];
    let lastErr;
    for (const candidate of candidates) {
        try {
            addon = require(candidate);
            return addon;
        } catch (e) {
            lastErr = e;
        }
    }
    throw new Error('Failed to load mlkem.node addon: ' + (lastErr && lastErr.message));
}

module.exports = {
    keyPair1024: (seed) => load().keyPair1024(seed),
    decapsulate1024: (cipherText, secretKey) => load().decapsulate1024(cipherText, secretKey),
    encapsulate1024: (publicKey, coins) => load().encapsulate1024(publicKey, coins),
};
