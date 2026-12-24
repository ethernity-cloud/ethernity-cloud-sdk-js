/**
 * Local ESR emulator for `ecld-test` -- run state-using backends with no chain.
 *
 * In-memory stand-ins for the two external things StateRegistry talks to, so
 * get/commit/esrGrant/... behave as on-chain but in-process, instantly, with
 * zero orders and zero gas:
 *
 *   MemSwift    -- the store (replaces SwiftStream): putFileContent /
 *                  getFileContentBytes over a Map, optionally mirrored to a JSON
 *                  file so state survives across `ecld-test` runs.
 *   MemContract -- the EnclaveStateRegistry of pox-smart-contract-litvm
 *                  (abi/EnclaveStateRegistry.json, esr_abi.json): its views
 *                  (getState / getVersion / exists / commitDigest, the
 *                  enumeration keysOf / keyCount / commitSeq /
 *                  lastCommitBlock, the pointer kinds), the StateCommitted logs
 *                  (filters.StateCommitted + queryFilter, as ethers.Contract
 *                  serves them), the chain head and commitFor, keyed by
 *                  (enclave, keyHash) -> { cid, version }. The registry's
 *                  answers carry a CID as its pointer (kind, digest;
 *                  esr_pointer.js). A commit lands at the emulator's current
 *                  block; landAt(block) moves the landings that follow. Its
 *                  `provider` is the chain the state module reads it through:
 *                  an object ethers takes as a provider, which numbers the
 *                  head and answers an eth_call of one of the registry's views
 *                  in the ABI's bytes.
 *
 * install(ecldState, { caller, filePrefix }) configures ecld_state for one run
 * over these, through what configure takes alone: the registry's address and
 * MemContract's provider, and as the run's put of an output landEnvelope,
 * which lands each record of an envelope as the trustedzone and the PoX do
 * (session-commits.json envelope.rules, refused.rule): its state object put
 * as state.<cid>.enc, then the record sent to commitFor with the run's order
 * id, a refusal of VersionMismatch, UnknownKind or BadSignature passed over.
 *
 * ecld-test stages this file beside the securelock's sources (test.js), whose
 * esr_pointer.js, esr_digest.js and esr_abi.json it requires; the securelock's
 * image does not hold it.
 */

'use strict';

const fs = require('fs');
const { ethers } = require('ethers');
const { POINTER_KIND, cidPointer, cidOfPointer } = require('./esr_pointer');
const { ZERO_DIGEST, pointerDigest } = require('./esr_digest');
const ESR_ABI = require('./esr_abi.json');

function key(enclave, keyHash) {
  return `${String(enclave).toLowerCase()}|${String(keyHash).toLowerCase()}`;
}

// The refusals of commitFor that the PoX passes over (session-commits.json
// refused.rule).
const PASSED_OVER = Object.freeze(['VersionMismatch', 'BadSignature', 'UnknownKind']);

// A refusal of the registry: its error's name, its arguments in the message.
function registryError(name, detail = '') {
  const error = new Error(detail ? `${name}: ${detail}` : name);
  error.errorName = name;
  return error;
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

/**
 * The chain `contract` is read through: an object ethers takes as a provider
 * (ethers.Contract accepts it by its _isProvider), whose getBlockNumber
 * answers the block the next commit lands in and whose call answers an
 * eth_call of one of the registry's views (esr_abi.json) that `contract`
 * serves, in the ABI's bytes; the block a call names is read as the head.
 */
function memProvider(contract) {
  const iface = new ethers.utils.Interface(ESR_ABI);
  return {
    _isProvider: true,
    getBlockNumber: async () => contract.blockNumber,
    async call(transaction) {
      const data = ethers.utils.hexlify(await transaction.data);
      const fragment = iface.getFunction(ethers.utils.hexDataSlice(data, 0, 4));
      if (fragment.stateMutability !== 'view' || typeof contract[fragment.name] !== 'function') {
        throw new Error(`the emulated registry answers no call of ${fragment.name}`);
      }
      const answer = await contract[fragment.name](...iface.decodeFunctionData(fragment, data));
      return iface.encodeFunctionResult(fragment, fragment.outputs.length === 1 ? [answer] : answer);
    },
  };
}

class MemContract {
  /**
   * `file` mirrors the registry's entries and logs; `chainId` and `registry`
   * are the chain id and the address commitDigest puts in the digest, those
   * of local runs by default.
   */
  constructor(file, { chainId = LOCAL_CHAIN_ID, registry = LOCAL_REGISTRY } = {}) {
    this._file = file || null;
    this._chainId = chainId;
    this._registry = registry;
    // key -> { enclave, keyHash, cid, version, committedBlock }, in
    // first-commit order: the contract's append-only entry list.
    this._entries = {};
    this._logs = [];      // every StateCommitted, in landing order
    this._block = 1;      // the chain head: the block the next commit lands in
    this._seq = 0;        // the contract's commitSeq
    if (this._file && fs.existsSync(this._file)) {
      try {
        const d = JSON.parse(fs.readFileSync(this._file, 'utf8'));
        this._entries = d.entries || {};
        this._logs = d.logs || [];
        this._block = Number(d.block || 1);
        this._seq = Number(d.seq || this._logs.length);
      } catch (e) { /* start empty */ }
    }
    this.filters = {
      StateCommitted: (enclave = null, keyHash = null) => ({ event: 'StateCommitted', enclave, keyHash }),
    };
    this.provider = memProvider(this);
  }

  _persist() {
    if (!this._file) return;
    try {
      fs.writeFileSync(this._file + '.tmp', JSON.stringify({
        entries: this._entries, logs: this._logs, block: this._block, seq: this._seq,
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
   * holding enclave, key, kind, digest, version, sequence, previousKeyBlock,
   * previousCommitBlock by name and by position. A null filter argument
   * matches every value, as an unset indexed topic does.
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
      const previousKeyBlock = ethers.BigNumber.from(log.previousKeyBlock || 0);
      const previousCommitBlock = ethers.BigNumber.from(log.previousCommitBlock || 0);
      const args = Object.assign([log.enclave, log.keyHash, kind, digestHex, version, sequence, previousKeyBlock, previousCommitBlock], {
        enclave: log.enclave, key: log.keyHash, kind, digest: digestHex, version, sequence, previousKeyBlock, previousCommitBlock,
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

  async exists(enclave, keyHash) {
    return Boolean(this._entries[key(enclave, keyHash)]);
  }

  /** The digest a record of `orderId` is signed over (esr_digest.pointerDigest). */
  async commitDigest(orderId, enclave, keyHash, kind, digest, expectedVersion, previousDigest) {
    return pointerDigest({
      chainId: this._chainId, registry: this._registry, orderId: String(orderId), enclave, keyHash,
      kind, digest, expectedVersion: String(expectedVersion), previousDigest,
    });
  }

  /**
   * The registry's commitFor, sent by the PoX for `orderId`: refused with
   * VersionMismatch where expectedVersion is not the key's version, with
   * UnknownKind for a kind that is not 1 to 3, and with BadSignature where
   * the signature does not recover the enclave over the digest of the
   * pointer the registry holds for the key (32 zero bytes for none), in that
   * order, nothing changing; else the key's next version lands at the
   * current block with StateCommitted(enclave, key, kind, digest, version,
   * sequence, the key's previous commit block, the registry's previous
   * commit block). Answers the version.
   */
  commitFor(orderId, enclave, keyHash, kind, digest, expectedVersion, signature) {
    const id = key(enclave, keyHash);
    const entry = this._entries[id] || null;
    const actual = entry ? Number(entry.version) : 0;
    if (Number(expectedVersion) !== actual) {
      throw registryError('VersionMismatch', `expected ${expectedVersion}, actual ${actual}`);
    }
    const k = Number(kind);
    if (k !== POINTER_KIND.cidv0 && k !== POINTER_KIND.cidv1Raw && k !== POINTER_KIND.cidv1DagPb) {
      throw registryError('UnknownKind', String(kind));
    }
    const held = entry ? cidPointer(entry.cid).digest : ZERO_DIGEST;
    const signed = pointerDigest({
      chainId: this._chainId, registry: this._registry, orderId: String(orderId), enclave, keyHash,
      kind: k, digest, expectedVersion: String(expectedVersion), previousDigest: held,
    });
    let signer = null;
    try {
      signer = ethers.utils.verifyMessage(ethers.utils.arrayify(signed), signature);
    } catch (e) {
      throw registryError('BadSignature');
    }
    if (signer.toLowerCase() !== String(enclave).toLowerCase()) throw registryError('BadSignature');
    const cid = cidOfPointer(k, digest);
    const version = actual + 1;
    const previousKeyBlock = entry ? Number(entry.committedBlock || 0) : 0;
    const previousCommitBlock = this._logs.length ? this._logs[this._logs.length - 1].blockNumber : 0;
    this._entries[id] = { enclave, keyHash, cid, version, committedBlock: this._block };
    this._seq += 1;
    this._logs.push({
      enclave,
      keyHash,
      cid,
      version,
      seq: this._seq,
      previousKeyBlock,
      previousCommitBlock,
      blockNumber: this._block,
      transactionHash: ethers.utils.id(`esr-local-commit-${this._seq}`),
      logIndex: this._logs.filter((l) => l.blockNumber === this._block).length,
    });
    this._persist();
    return ethers.BigNumber.from(version);
  }

  /**
   * A record of an envelope sent as the PoX sends it for `orderId`: true
   * where it lands, false where the registry refuses it with one of
   * PASSED_OVER; any other refusal throws.
   */
  land(orderId, record) {
    const { kind, digest } = cidPointer(record.cid);
    try {
      this.commitFor(orderId, record.enclave, record.keyHash, kind, digest, record.expectedVersion, record.signature);
      return true;
    } catch (e) {
      if (PASSED_OVER.includes(e.errorName)) return false;
      throw e;
    }
  }
}

/**
 * Lands the records of the envelope `text` a run of order `orderId` put, as
 * the trustedzone and the PoX land them: each record's state object, the
 * envelope's esr.objects member of its CID, put in `bucket` of `swift` as
 * state.<cid>.enc, then the record sent to `contract` (MemContract.land).
 * Answers, record by record, whether it landed.
 */
async function landEnvelope(swift, bucket, contract, orderId, text) {
  const { esr } = JSON.parse(text);
  const landed = [];
  for (const record of esr.commits) {
    // eslint-disable-next-line no-await-in-loop
    await swift.putFileContent(bucket, `state.${record.cid}.enc`, '', Buffer.from(esr.objects[record.cid], 'base64'));
    landed.push(contract.land(orderId, record));
  }
  return landed;
}

// A fixed local test identity so walletAddress is stable across runs.
const LOCAL_IDENTITY = Buffer.from('ecld-local-test-identity-key-0001');
// The chain id, the registry address and the order id of local runs.
const LOCAL_CHAIN_ID = 31337;
const LOCAL_REGISTRY = '0x0000000000000000000000000000000000000000';
const LOCAL_ORDER_ID = 1;
const LOCAL_BUCKET = 'ecld-local';

/**
 * Configures `ecldState` for one local run of order `orderId` over `swift`
 * and `contract` where given, else over a fresh MemSwift and MemContract
 * (mirrored to `filePrefix`.*.json where given): the emulator's identity,
 * chain id, registry and order id, its store, MemContract's provider, and
 * as the run's put of an output the landing of its records (landEnvelope).
 * `run` holds further options of ecldState.configure for the run (session,
 * declared, answer, wait, floor, attested, and putOutput, which takes the
 * landing's place). Answers the two and land(text), the landing of an
 * envelope's records of this run.
 */
function install(ecldState, {
  caller = null, filePrefix = '.ecld-esr-local', orderId = LOCAL_ORDER_ID, run = {}, swift = null, contract = null,
} = {}) {
  const swiftFile = filePrefix ? `${filePrefix}.swift.json` : null;
  const regFile = filePrefix ? `${filePrefix}.registry.json` : null;
  swift = swift || new MemSwift(swiftFile);
  contract = contract || new MemContract(regFile, { chainId: LOCAL_CHAIN_ID, registry: LOCAL_REGISTRY });
  const land = (text) => landEnvelope(swift, LOCAL_BUCKET, contract, orderId, text);

  ecldState.configure({
    putOutput: land,
    ...run,
    identityPriv: LOCAL_IDENTITY,
    swiftStreamService: swift,
    bucket: LOCAL_BUCKET,
    contractAddress: LOCAL_REGISTRY,
    provider: contract.provider,
    caller,
    chainId: LOCAL_CHAIN_ID,
    orderId,
  });

  return { swift, contract, land };
}

module.exports = {
  install, landEnvelope, MemSwift, MemContract, PASSED_OVER, LOCAL_CHAIN_ID, LOCAL_REGISTRY, LOCAL_ORDER_ID, LOCAL_BUCKET,
};
