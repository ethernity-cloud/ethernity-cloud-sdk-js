'use strict';
// The digest a state commit's record is signed over, as the
// EnclaveStateRegistry of pox-smart-contract-litvm computes it in
// commitDigest (spec/session-commits.json record.digestRule):
//
//   keccak256(abi.encode("EnclaveStateRegistry.commitFor", block.chainid,
//       address(this), uint256 orderId, address enclave, bytes32 key,
//       uint8 kind, bytes32 digest, uint64 expectedVersion,
//       bytes32 previousDigest))
//
// with block.chainid the network's chain id, address(this) the registry,
// orderId the order the save was made in, kind and digest the pointer of the
// record's CID (esr_pointer.cidPointer) and previousDigest the digest of the
// pointer the save was made on, 32 zero bytes for the empty text. A value the
// encoding refuses, and a CID of no pointer, throw.

const { ethers } = require('ethers');
const { cidPointer } = require('./esr_pointer');

const DOMAIN = 'EnclaveStateRegistry.commitFor';
const ZERO_DIGEST = Buffer.alloc(32);

// The digest of `previous` (record.previousRule): the digest of its pointer,
// 32 zero bytes for the empty text.
function previousDigest(previous) {
    return previous === '' ? ZERO_DIGEST : cidPointer(previous).digest;
}

// The digest over a pointer (kind, digest) and the digest of the pointer the
// save was made on, as the registry's commitDigest takes them; orderId,
// chainId and expectedVersion a BigInt, a number or a decimal string.
function pointerDigest({ chainId, registry, orderId, enclave, keyHash, kind, digest, expectedVersion, previousDigest: previousBytes }) {
    return ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(
        ['string', 'uint256', 'address', 'uint256', 'address', 'bytes32', 'uint8', 'bytes32', 'uint64', 'bytes32'],
        [DOMAIN, BigInt(chainId).toString(), registry, BigInt(orderId).toString(), enclave, keyHash, Number(kind), digest,
            BigInt(expectedVersion).toString(), previousBytes]));
}

// The commit digest of a record of order `orderId` on the network of
// `chainId` with the registry `registry`: its CID's pointer and the digest of
// its previous.
function commitDigest({ chainId, registry, orderId, enclave, keyHash, cid, expectedVersion, previous }) {
    const pointer = cidPointer(cid);
    return pointerDigest({
        chainId, registry, orderId, enclave, keyHash, kind: pointer.kind, digest: pointer.digest,
        expectedVersion, previousDigest: previousDigest(previous),
    });
}

module.exports = { ZERO_DIGEST, previousDigest, pointerDigest, commitDigest };
