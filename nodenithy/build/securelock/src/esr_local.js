/**
 * Local ESR emulator for `ecld-test` -- run state-using backends with no chain.
 *
 * In-memory stand-ins for the two external things StateRegistry talks to, so
 * get/commit/esrGrant/... behave EXACTLY as on-chain but in-process, instantly,
 * with zero orders and zero gas:
 *
 *   MemSwift    -- state-blob store (replaces SwiftStream): putFileContent /
 *                  getFileContentBytes over a Map, optionally mirrored to a JSON
 *                  file so state survives across `ecld-test` runs.
 *   MemContract -- the methods of pox-smart-contract-litvm's
 *                  EnclaveStateRegistry (abi/EnclaveStateRegistry.json at
 *                  c7e8f4a9) StateRegistry calls (getState / getVersion /
 *                  getNonce / relayNonce / commitDigest), the enumeration
 *                  (keysOf / keyCount / commitSeq / lastCommitBlock), the
 *                  StateCommitted logs (filters.StateCommitted + queryFilter,
 *                  as ethers.Contract serves them), the chain head
 *                  (provider.getBlockNumber) plus the commit APPLY the node
 *                  would do on-chain, keyed by (enclave, keyHash) ->
 *                  { cid, version }. The registry's answers carry a CID as
 *                  its pointer (kind, digest; esr_pointer.js). A commit lands
 *                  at the emulator's current block; landAt(block) moves the
 *                  landings that follow.
 *
 * install(ecldState, { caller, filePrefix }) wires these into ecld_state via its
 * local-testing hooks. Used only by the local test harness; the real enclave
 * never requires this file.
 */

'use strict';

const fs = require('fs');
const { ethers } = require('ethers');
const { POINTER_KIND, cidPointer } = require('./esr_pointer');

function key(enclave, keyHash) {
  return `${String(enclave).toLowerCase()}|${String(keyHash).toLowerCase()}`;
}

class MemSwift {
  constructor(file) {
    this._file = file || null;
    this._store = new Map();
    if (this._file && fs.existsSync(this._file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this._file, 'utf8'));
        for (const [k, v] of Object.entries(raw)) this._store.set(k, Buffer.from(v, 'base64'));
      } catch (e) { /* start empty */ }
    }
  }

  _persist() {
    if (!this._file) return;
    try {
      const obj = {};
      for (const [k, v] of this._store) obj[k] = Buffer.from(v).toString('base64');
      fs.writeFileSync(this._file + '.tmp', JSON.stringify(obj));
      fs.renameSync(this._file + '.tmp', this._file);
    } catch (e) { /* best-effort */ }
  }

  async putFileContent(bucket, name, _prefix, data) {
    const buf = Buffer.isBuffer(data) ? data
      : (typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data));
    this._store.set(`${bucket}/${name}`, buf);
    this._persist();
    return true;
  }

  /** The object's bytes; an absent one rejects with NoSuchKey, as the store answers. */
  async getFileContentBytes(bucket, name) {
    const v = this._store.get(`${bucket}/${name}`);
    if (v === undefined) throw Object.assign(new Error('The specified key does not exist.'), { code: 'NoSuchKey' });
    return v;
  }

  async getFileContent(bucket, name) {
    return (await this.getFileContentBytes(bucket, name)).toString('utf8');
  }

  /** [stat, present], as SwiftStreamService answers it. */
  async isObjectInBucket(bucket, name) {
    return [null, this._store.has(`${bucket}/${name}`)];
  }

  async createBucket() { return true; }
}

class MemContract {
  constructor(file) {
    this._file = file || null;
    // key -> { enclave, keyHash, cid, version, updatedAt, nonce }, in
    // first-commit order: the contract's append-only entry list.
    this._entries = {};
    this._nonce = {};     // key -> relay nonce, advanced on every landing
    this._logs = [];      // every StateCommitted, in landing order
    this._block = 1;      // the chain head: the block the next commit lands in
    this._seq = 0;        // the contract's commitSeq
    if (this._file && fs.existsSync(this._file)) {
      try {
        const d = JSON.parse(fs.readFileSync(this._file, 'utf8'));
        this._entries = d.entries || {};
        this._nonce = d.nonce || {};
        this._logs = d.logs || [];
        this._block = Number(d.block || 1);
        this._seq = Number(d.seq || this._logs.length);
      } catch (e) { /* start empty */ }
    }
    this.filters = {
      StateCommitted: (enclave = null, keyHash = null) => ({ event: 'StateCommitted', enclave, keyHash }),
    };
    // The chain head, as ethers.Contract.provider.getBlockNumber answers it.
    this.provider = { getBlockNumber: async () => this._block };
  }

  _persist() {
    if (!this._file) return;
    try {
      fs.writeFileSync(this._file + '.tmp', JSON.stringify({
        entries: this._entries, nonce: this._nonce, logs: this._logs, block: this._block, seq: this._seq,
      }));
      fs.renameSync(this._file + '.tmp', this._file);
    } catch (e) { /* best-effort */ }
  }

  /** The block the next commit lands in. */
  get blockNumber() {
    return this._block;
  }

  /**
   * Lands every later commit at `block`, at or after the current one: the
   * emulator's chain never goes back.
   */
  landAt(block) {
    const b = Number(block);
    if (!Number.isInteger(b)) {
      throw new Error(`landAt: block ${block} is not an integer`);
    }
    if (b < this._block) {
      throw new Error(`landAt: block ${block} is before the current block ${this._block}`);
    }
    this._block = b;
    this._persist();
  }

  /**
   * The StateCommitted events of [fromBlock, toBlock], as ethers.Contract
   * returns them: { blockNumber, transactionHash, logIndex, event, args }, args
   * holding enclave, key, kind, digest, version, sequence, nonce,
   * previousKeyBlock, previousCommitBlock by name and by position. A null
   * filter argument matches every value, as an unset indexed topic does.
   */
  async queryFilter(filter, fromBlock = 0, toBlock = 'latest') {
    const from = Number(fromBlock || 0);
    const to = (toBlock === 'latest' || toBlock === undefined || toBlock === null) ? this._block : Number(toBlock);
    const wantEnclave = filter && filter.enclave ? String(filter.enclave).toLowerCase() : null;
    const wantKey = filter && filter.keyHash ? String(filter.keyHash).toLowerCase() : null;
    const events = [];
    for (const log of this._logs) {
      if (log.blockNumber < from || log.blockNumber > to) continue;
      if (wantEnclave && log.enclave.toLowerCase() !== wantEnclave) continue;
      if (wantKey && log.keyHash.toLowerCase() !== wantKey) continue;
      const { kind, digest } = cidPointer(log.cid);
      const digestHex = ethers.utils.hexlify(digest);
      const version = ethers.BigNumber.from(log.version);
      const sequence = ethers.BigNumber.from(log.seq);
      const nonce = ethers.BigNumber.from(log.nonce);
      const previousKeyBlock = ethers.BigNumber.from(log.previousKeyBlock || 0);
      const previousCommitBlock = ethers.BigNumber.from(log.previousCommitBlock || 0);
      const args = Object.assign([log.enclave, log.keyHash, kind, digestHex, version, sequence, nonce, previousKeyBlock, previousCommitBlock], {
        enclave: log.enclave, key: log.keyHash, kind, digest: digestHex, version, sequence, nonce, previousKeyBlock, previousCommitBlock,
      });
      events.push({
        blockNumber: log.blockNumber,
        transactionHash: log.transactionHash,
        logIndex: log.logIndex,
        event: 'StateCommitted',
        args,
      });
    }
    return events;
  }

  /** The contract's commitSeq: the number of commits ever landed. */
  async commitSeq() {
    return ethers.BigNumber.from(this._seq);
  }

  /** The block of the last commit landed; 0 for none. */
  async lastCommitBlock() {
    return ethers.BigNumber.from(this._logs.length ? this._logs[this._logs.length - 1].blockNumber : 0);
  }

  /** The number of `enclave`'s keys. */
  async keyCount(enclave) {
    return ethers.BigNumber.from(this._keysOf(enclave).length);
  }

  /**
   * Up to `limit` of `enclave`'s keys from index `start`, in first-commit
   * order, and the number of its keys: keys and total by name and by
   * position, keys empty past the end or for limit 0.
   */
  async keysOf(enclave, start, limit) {
    const all = this._keysOf(enclave);
    const s = Number(start);
    const keys = s >= all.length ? [] : all.slice(s, s + Number(limit));
    const total = ethers.BigNumber.from(all.length);
    return Object.assign([keys, total], { keys, total });
  }

  _keysOf(enclave) {
    const wanted = String(enclave).toLowerCase();
    return Object.values(this._entries).filter((e) => String(e.enclave).toLowerCase() === wanted).map((e) => e.keyHash);
  }

  async KIND_CIDV0() { return POINTER_KIND.cidv0; }

  async KIND_CIDV1_RAW() { return POINTER_KIND.cidv1Raw; }

  async KIND_CIDV1_DAG_PB() { return POINTER_KIND.cidv1DagPb; }

  // ---- the ethers.Contract methods StateRegistry calls ----
  /** kind, digest, version and committedBlock of (enclave, key); zeros for none. */
  async getState(enclave, keyHash) {
    const e = this._entries[key(enclave, keyHash)];
    const answer = (kind, digest, version, committedBlock) => Object.assign([kind, digest, version, committedBlock], {
      kind, digest, version, committedBlock,
    });
    if (!e) return answer(0, ethers.constants.HashZero, ethers.BigNumber.from(0), ethers.BigNumber.from(0));
    const pointer = cidPointer(e.cid);
    return answer(pointer.kind, ethers.utils.hexlify(pointer.digest), ethers.BigNumber.from(e.version),
      ethers.BigNumber.from(e.committedBlock || 0));
  }

  async getVersion(enclave, keyHash) {
    const e = this._entries[key(enclave, keyHash)];
    return ethers.BigNumber.from(e ? e.version : 0);
  }

  async relayNonce(enclave, keyHash) {
    // Per (enclave, key), like the contract: same-key commits serialize,
    // different keys are independent.
    return ethers.BigNumber.from(this._nonce[key(enclave, keyHash)] || 0);
  }

  async commitDigest(enclave, keyHash, kind, digest, expectedVersion, relayNonce, nonce = 0) {
    // Deterministic 32-byte digest (no real signing needed locally; the
    // securelock still signs it with the local test key). The pointer and
    // the idempotency nonce are part of the digest, like on-chain.
    return ethers.utils.id(JSON.stringify([String(enclave).toLowerCase(), keyHash, Number(kind),
      ethers.utils.hexlify(digest), Number(expectedVersion), Number(relayNonce), Number(nonce || 0)]));
  }

  /** Last accepted idempotency nonce for (enclave, key) -- public data,
   * mirroring the on-chain getNonce view. */
  async getNonce(enclave, keyHash) {
    const e = this._entries[key(enclave, keyHash)];
    return ethers.BigNumber.from(e && e.nonce ? e.nonce : 0);
  }

  // ---- the on-chain commitFor, applied locally ----
  // The per-key nonce advances by EXACTLY 1 on every commit, like the
  // contract: nonce == 0 ("omitted") gets the next value assigned by the
  // registry itself; a non-zero nonce is a client-pinned guard and must be
  // EXACTLY the stored value + 1 (no gaps, no reuse) or NonceOutOfOrder.
  // The landing advances the relay nonce, stamps the next commitSeq and emits
  // StateCommitted(enclave, key, kind, digest, version, sequence, effective
  // nonce, the key's previous commit block, the registry's previous commit
  // block) in the current block, as the contract does. A CID of no pointer
  // kind is refused (UnknownKind) and nothing changes.
  applyCommit(enclave, keyHash, cid, expectedVersion, nonce = 0) {
    try {
      cidPointer(cid);
    } catch (e) {
      throw new Error(`UnknownKind: ${e.message}`);
    }
    const k = key(enclave, keyHash);
    const entry = this._entries[k] || {};
    const cur = entry.version ? Number(entry.version) : 0;
    if (Number(expectedVersion) !== cur) {
      throw new Error(`VersionMismatch: expected ${expectedVersion} but current is ${cur}`);
    }
    let storedNonce = Number(entry.nonce || 0);
    const n = Number(nonce || 0);
    if (n === 0) {
      storedNonce += 1;
    } else {
      if (n !== storedNonce + 1) {
        throw new Error(`NonceOutOfOrder: stored ${storedNonce}, given ${n}`);
      }
      storedNonce = n;
    }
    const previousKeyBlock = Number(entry.committedBlock || 0);
    const previousCommitBlock = this._logs.length ? this._logs[this._logs.length - 1].blockNumber : 0;
    this._entries[k] = { enclave, keyHash, cid, version: cur + 1, committedBlock: this._block, nonce: storedNonce };
    this._nonce[k] = (this._nonce[k] || 0) + 1;
    this._seq += 1;
    this._logs.push({
      enclave,
      keyHash,
      cid,
      version: cur + 1,
      seq: this._seq,
      nonce: storedNonce,
      previousKeyBlock,
      previousCommitBlock,
      blockNumber: this._block,
      transactionHash: ethers.utils.id(`esr-local-commit-${this._seq}`),
      logIndex: this._logs.filter((l) => l.blockNumber === this._block).length,
    });
    this._persist();
  }

  // ---- the node's relay of a staged esr.commit.<key16>.<relayNonce>.json ----
  // commitFor: the authorization's relayNonce must equal the registry's relay
  // nonce for (enclave, key) or RelayNonceMismatch is thrown and nothing
  // changes; then the commit applies as applyCommit does.
  relay(auth) {
    const expected = Number(this._nonce[key(auth.enclave, auth.keyHash)] || 0);
    const given = Number(auth.relayNonce);
    if (given !== expected) {
      throw new Error(`RelayNonceMismatch: expected ${expected}, given ${given}`);
    }
    this.applyCommit(auth.enclave, auth.keyHash, auth.cid, Number(auth.expectedVersion), Number(auth.nonce || 0));
  }
}

// A fixed local test identity so walletAddress is stable across runs.
const LOCAL_IDENTITY = Buffer.from('ecld-local-test-identity-key-0001');

function install(ecldState, { caller = null, filePrefix = '.ecld-esr-local' } = {}) {
  const swiftFile = filePrefix ? `${filePrefix}.swift.json` : null;
  const regFile = filePrefix ? `${filePrefix}.registry.json` : null;
  const swift = new MemSwift(swiftFile);
  const contract = new MemContract(regFile);

  ecldState.configure({
    identityPriv: LOCAL_IDENTITY,
    swiftStreamService: swift,
    bucket: 'ecld-local',
    contractAddress: '0xLOCAL',
    provider: null,
    caller,
  });
  ecldState.setContractOverride(contract);
  ecldState.setLocalCommitApply(
    (enclave, keyHash, cid, expectedVersion, nonce = 0) =>
      contract.applyCommit(enclave, keyHash, cid, expectedVersion, nonce));

  return { swift, contract };
}

module.exports = { install, MemSwift, MemContract };
