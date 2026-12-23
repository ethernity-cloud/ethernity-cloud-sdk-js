// Enclave State Registry (ESR) — in-enclave state API (Nodenithy).
//
// Gives payload code durable, encrypted state across tasks:
//
//     const { StateRegistry } = require('./ecld_state');
//     const state = new StateRegistry();
//     await state.commit('my-key', (s) => ({ ...s, n: (s.n || 0) + 1 }));
//
// State is encrypted inside the enclave and stored as an IPFS object; only a
// POINTER (the CID) and a version go on-chain, through the
// EnclaveStateRegistry of pox-smart-contract-litvm (abi/EnclaveStateRegistry.json,
// esr_abi.json; spec/session-commits.json). The registry keeps one entry per
// (enclave, key) with monotonic versions.
//
// ## A save
//
// A save is a record the enclave signs: the eight members of
// session-commits.json record.fields, its digest computed in the enclave
// (esr_digest.js, record.digestRule) over the baked chain id, the registry,
// the order, the key, the pointer of the state object's CID, the version the
// save is made on and the pointer it is made on (record.previousRule), signed
// as a personal message by the ESR wallet. The CID is the pointer the
// enclave computes from the bytes it encrypted (unixfsCid), so the node pins
// and verifies but never chooses. A record and its state object leave the
// securelock in the sealed envelope of an output alone, `{ack, code, data,
// esr: {wallet, commits, objects}}` (envelope.layout): a save made while a
// session step is in hand is that step's and leaves in its envelope; a save
// made while no step is in hand leaves at once in a save envelope of its own
// (ack 0 on a plain task, -1 on a session, code 0, data empty). The
// trustedzone puts each state object as state.<cid>.enc and the PoX lands
// each record with the row that carries it. The saves of a run are made one
// after the other, in a queue: each is signed over the version and the
// pointer the one before it gave the key. A save asked inside the mutate of
// another is refused (StateNestedError); once the registry is closed
// (closeCommits, finish) a save not signed yet is refused.
//
// ## A read
//
// getState(enclave, key) is the one read of a state, made at a block not
// below the newest clock's and not below the newest block this run has read;
// an answer of a key below the newest answer of the registry this run has
// seen is a replica behind and is asked again (session-commits.json reads).
// The pointer tells another order's save: where the registry answers a
// version at which this run holds the answered pointer, the program gets the
// run's own newest state of the key; else the registry's. The object of a
// state is asked for by state.want.<cid> and taken from state.<cid>.enc,
// whose bytes have to give the CID (agent-objects.json states).
//
// ## Encryption
//
// State is encrypted with a key derived from the enclave identity under a
// SECOND domain separator (distinct from the ESR wallet's), so the state key
// cannot collide with the wallet key. State therefore inherits exactly the
// identity's security: enclave-only on mainnet, reproducible on testnet.
//
// SECURITY: the state key and the wallet key never leave this module. Only the
// address and the CID are ever emitted.
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { ethers } = require('ethers');
const esr_wallet = require('./esr_wallet');
const answered = require('./answered');
// EnclaveStateRegistry's ABI: pox-smart-contract-litvm abi/EnclaveStateRegistry.json,
// byte for byte. The registry holds a CID as its pointer (kind, digest),
// which esr_pointer turns into the CID's text and back.
const ESR_ABI = require('./esr_abi.json');
const { cidOfPointer } = require('./esr_pointer');
const { commitDigest } = require('./esr_digest');

const DOMAIN_SEP_STATE = 'ethernity-cloud/esr-encryption/v1';

// AES-GCM parameters, pinned explicitly so the blob layout never depends on a
// library default: nonce(12) || tag(16) || ciphertext.
const NONCE_LEN = 12;
const TAG_LEN = 16;

// Per-run cap on saves (session-commits.json faults.declared: the 257th save
// of a run is the securelock's 38). The over-limit save is NOT signed;
// earlier saves stand.
const MAX_COMMITS_PER_TASK = 256;
// The most bytes of an envelope's plaintext the trustedzone takes in
// (handover.json objects.backMaxBytes).
const BACK_MAX_BYTES = 8388608;
// A read of a state's object looks for state.<cid>.enc once a second and
// throws at the first look answered absent this long after its want was
// taken.
const STATE_WANT_SECONDS = 120;
const LOOK_SECONDS = 1;
// The texts of the refusals of a save (session-commits.json idempotency.text,
// gas-table.json declared.text, handover.json texts.tooLarge).
const IDEMPOTENCY_TEXT = (n, next) => `ESR_IDEMPOTENCY: number ${n} is not the next one; the next is ${next}.`;
const DECLARED_TEXT = (n, m, c, k) => `ESR_GAS_LIMIT_EXCEEDED: the task authorized ${n} state commits, ${m} of them a state key's first; its request declared ${c} commits and ${k} new state keys.`;
const TOO_LARGE_TEXT = 'CONTENT_TOO_LARGE: the program handed back more than the enclave takes in.';
// The answers of a save envelope (session-commits.json envelope.rules[0]):
// a plain task has no input object, a session's -1 names none.
const PLAIN_SAVE_ACK = 0;
const SESSION_SAVE_ACK = -1;
// The length of a record's signature: 0x and 130 hex digits.
const SIGNATURE_CHARS = 132;

let _identityPriv = null;
let _swift = null;
let _bucket = null;
let _contractAddress = null;
let _provider = null;
let _chainId = null;
let _orderId = null;
let _declared = null;
let _session = false;
// The securelock's own calls: `answer(call, what)` makes a call of the store
// or of the chain again until it answers (answered.js), `wait(ms)` is its
// pause, `floor()` the block of the newest clock the run took, `putOutput`
// seals and puts an envelope as the run's next session.output.<n>, and
// `attested()` the task caller the securelock attested, the caller
// configure was given where none is given.
const ANSWER = (call, what) => answered.untilAnswered(call, what);
const WAIT = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const NO_FLOOR = () => 0;
let _answer = ANSWER;
let _wait = WAIT;
let _floor = NO_FLOOR;
let _putOutput = null;
let _attested = () => null;

// LOCAL RUNS ONLY (esr_local). In the real enclave these stay null: the
// trustedzone hands each record to the PoX and _contract() builds a real
// ethers.Contract. The local ESR emulator overrides the "contract" with an
// in-memory object and applies the records of each envelope itself, so
// ecld-test runs state-using backends with no chain.
let _contractOverride = null;
let _localCommitApply = null;

function setContractOverride(obj) { _contractOverride = obj; }
function setLocalCommitApply(fn) { _localCommitApply = fn; }

/**
 * Wire the registry to the enclave's identity, storage and chain access.
 * Called by securelock at task start; payload code never calls this.
 * `contractAddress` is the registry's address, 0x and 40 hex digits, held
 * lower-cased; `chainId`, `orderId` and `declared` ({ commits, newKeys })
 * are those of the order's task.securelock; `session` whether the order is a
 * session.
 */
function configure({
  identityPriv, swiftStreamService, bucket, contractAddress, provider, caller = null,
  chainId = null, orderId = null, declared = { commits: MAX_COMMITS_PER_TASK, newKeys: MAX_COMMITS_PER_TASK },
  session = false, answer = null, wait = null, floor = null, putOutput = null, attested = null,
}) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(contractAddress))) {
    throw new Error('the state registry\'s address is not 0x and 40 hex digits');
  }
  _identityPriv = identityPriv;
  _swift = swiftStreamService;
  _bucket = bucket;
  _contractAddress = String(contractAddress).toLowerCase();
  _provider = provider;
  _chainId = chainId;
  _orderId = orderId;
  _declared = declared;
  _session = Boolean(session);
  _answer = answer || ANSWER;
  _wait = wait || WAIT;
  _floor = floor || NO_FLOOR;
  _putOutput = putOutput;
  _taskCaller = normAddr(caller);
  const configured = _taskCaller;
  _attested = attested || (() => configured);
  _keys = new Map();
  _objects = new Map();
  _readFloor = 0;
  _made = 0;
  _newKeys = 0;
  _queue = Promise.resolve();
  _step = null;
  _closed = false;
  _closing = closingSignal();
  _leaving = new Set();
  _tampered = false;
  _blobs = new Map();
  _taskLedger = {};
}

// The authenticated task caller: the wallet that placed the DO request, read
// from task.securelock by the securelock before configure. null when none
// was supplied -- anonymity is never a privilege: null cannot claim
// ownership or touch owned state.
let _taskCaller = null;

function taskCaller() {
  return _taskCaller;
}

function normAddr(addr) {
  return typeof addr === 'string' && addr ? addr.toLowerCase() : null;
}

/**
 * State container + ACL. Stored blobs are either raw state ("unowned") or an
 * owned container:
 *   { _ecld_state: 1, acl: {...}, data: <state>, committedBy }
 * acl = { owner, read: [], write: [], public_read: false }. Enforcement
 * happens HERE, inside the enclave, against the trustedzone-attested caller.
 * A state object holds no copy of a number.
 */
const CONTAINER_MARK = '_ecld_state';

class StatePermissionError extends Error {}

// A save under an idempotency number that is not the next one
// (session-commits.json idempotency): its message is IDEMPOTENCY_TEXT.
class StateNonceError extends Error {}

// The 257th save of a run (MAX_COMMITS_PER_TASK).
class StateLimitError extends Error {}

// A save past the commits or the new keys task.securelock declares: its
// message is DECLARED_TEXT.
class StateDeclaredError extends Error {}

// A save that would bring its envelope past BACK_MAX_BYTES: its message is
// TOO_LARGE_TEXT.
class StateBoundError extends Error {}

// A save asked from inside the mutate of another save, which would wait for
// itself in the run's queue: its message is NESTED_TEXT. It is thrown before
// anything is signed; the save whose mutate asked goes on with what that
// mutate gives.
class StateNestedError extends Error {}
const NESTED_TEXT = 'a save asked inside the mutate of another save is refused: '
  + 'the mutate returns the state to save, and another save is asked once that commit has answered';
// The context of a mutate the module runs: a save asked inside it is refused.
const _mutating = new AsyncLocalStorage();

// A copy of a state's data, as its object stores it: what the program reads
// or changes is never the run's own copy.
function copied(data) {
  return data === undefined ? undefined : JSON.parse(JSON.stringify(data));
}

function unwrapStored(stored) {
  if (stored && typeof stored === 'object' && stored[CONTAINER_MARK] === 1) {
    return [stored.acl || null, stored.data];
  }
  return [null, stored];
}

function wrapStored(acl, data, committedBy = null) {
  // For owned state, bind the authoring caller (committedBy) INTO the blob, so
  // it lands in the CID -- the field the securelock signs. Unowned state keeps
  // the bare shape (no ACL, no binding).
  if (!acl) return data;
  const container = { [CONTAINER_MARK]: 1, acl, data };
  if (committedBy) container.committedBy = committedBy;
  return container;
}

function aclMembers(acl, field) {
  return new Set((acl[field] || []).map(normAddr).filter(Boolean));
}

function canRead(acl) {
  if (!acl || acl.public_read) return true;
  const c = _taskCaller;
  if (!c) return false;
  return c === normAddr(acl.owner) || aclMembers(acl, 'read').has(c) || aclMembers(acl, 'write').has(c);
}

function canWrite(acl) {
  if (!acl) return true;                 // unowned: writable; claimed when a caller exists
  const c = _taskCaller;
  if (!c) return false;
  return c === normAddr(acl.owner) || aclMembers(acl, 'write').has(c);
}

function newAcl(owner) {
  return { owner, read: [], write: [], public_read: false };
}

// Task-scoped ledger of every state key this execution touched, recorded by
// get()/commit(). ecldResult() snapshots it to attach fresh state to the task
// result, so callers (and the runner's state cache) get current state in the
// same result -- no separate read task needed. Reset per task in configure().
let _taskLedger = {};

function ledgerRecord(key, version, cid, state) {
  _taskLedger[key] = { key, version: Number(version), cid, state };
}

/**
 * The `esr` attachment for ecldResult: wallet + entries. Synchronous by
 * design (the securelock consumes results synchronously): entries come from
 * the in-memory ledger of keys this task already touched. To attach a key the
 * task did not touch, use the async esrFetch() helper, which awaits the reads
 * (populating the ledger) before building the result.
 */
function ledgerSnapshot(includeState = true, keys = null) {
  const reg = new StateRegistry();
  const wanted = keys ? keys : Object.keys(_taskLedger);
  const entries = [];
  for (const k of wanted) {
    const e = _taskLedger[k];
    if (!e) continue;
    const entry = { ...e };
    if (!includeState) delete entry.state;
    entries.push(entry);
  }
  return { wallet: reg.walletAddress, entries };
}

function keccak256(buf) {
  return Buffer.from(ethers.utils.keccak256(buf).slice(2), 'hex');
}

/**
 * AES key for state, derived under its own domain separator. A separate
 * separator from the wallet's means the two keys are provably unrelated:
 * compromising one does not yield the other.
 */
function stateKey() {
  if (!_identityPriv) {
    throw new Error('StateRegistry is not configured (no enclave identity)');
  }
  const material = Buffer.isBuffer(_identityPriv)
    ? _identityPriv
    : Buffer.from(String(_identityPriv), 'utf8');
  return keccak256(Buffer.concat([Buffer.from(DOMAIN_SEP_STATE, 'utf8'), material]));
}

// A state object is stored as the node's Kubo stores it with `add
// --cid-version=1 --raw-leaves` and its default chunker: in raw sha256 blocks
// of BLOCK_SIZE bytes (the last one shorter), a single block as it is, several
// under a balanced UnixFS tree of at most LINKS_PER_NODE blocks per node
// (session-commits.json objects.cid, output-seal.json pointer). unixfsCid()
// computes the resulting CID from the bytes, so the enclave signs a CID it
// derived itself rather than one a node handed it.
const BLOCK_SIZE = 262144;
const LINKS_PER_NODE = 174;

function cidB32(cid) {
  return 'b' + base32Encode(cid).toLowerCase().replace(/=+$/, '');
}

function pbVarint(n) {
  const out = [];
  for (;;) {
    const byte = n % 128;
    n = Math.floor(n / 128);
    if (n === 0) {
      out.push(byte);
      return Buffer.from(out);
    }
    out.push(byte | 0x80);
  }
}

// A protobuf field: varint (wire 0) or length-delimited (wire 2).
function pbField(number, wire, payload) {
  const tag = pbVarint(number * 8 + wire);
  return wire === 2 ? Buffer.concat([tag, pbVarint(payload.length), payload]) : Buffer.concat([tag, payload]);
}

// CIDv1, codec raw (0x55), sha2-256 (0x12, 32 bytes).
function pbRawCid(content) {
  return Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), crypto.createHash('sha256').update(content).digest()]);
}

// A dag-pb UnixFS File node over `children`, each [cid, tsize, filesize];
// returns [cid, tsize, filesize]. Links come before Data in dag-pb; a link
// carries the child's CID, an empty Name and its Tsize, the size of the
// child's subtree; Data is UnixFS Type=File(2), filesize, blocksizes.
function pbFileNode(children) {
  const links = Buffer.concat(children.map(([cid, tsize]) =>
    pbField(2, 2, Buffer.concat([pbField(1, 2, cid), pbField(2, 2, Buffer.alloc(0)), pbField(3, 0, pbVarint(tsize))]))));
  const filesize = children.reduce((n, [, , size]) => n + size, 0);
  const data = Buffer.concat([pbField(1, 0, pbVarint(2)), pbField(3, 0, pbVarint(filesize)),
    ...children.map(([, , size]) => pbField(4, 0, pbVarint(size)))]);
  const block = Buffer.concat([links, pbField(1, 2, data)]);
  const cid = Buffer.concat([Buffer.from([0x01, 0x70, 0x12, 0x20]), crypto.createHash('sha256').update(block).digest()]);
  return [cid, block.length + children.reduce((n, [, tsize]) => n + tsize, 0), filesize];
}

/**
 * The CID the node's Kubo gives `content`: the raw block's CID up to one
 * block, else the root of the balanced UnixFS tree over the blocks,
 * LINKS_PER_NODE to a node, every node full but the last.
 */
function unixfsCid(content, blockSize = BLOCK_SIZE) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (buf.length <= blockSize) return cidB32(pbRawCid(buf));
  let nodes = [];
  for (let i = 0; i < buf.length; i += blockSize) {
    const chunk = buf.subarray(i, i + blockSize);
    nodes.push([pbRawCid(chunk), chunk.length, chunk.length]);
  }
  while (nodes.length > 1) {
    const next = [];
    for (let i = 0; i < nodes.length; i += LINKS_PER_NODE) next.push(pbFileNode(nodes.slice(i, i + LINKS_PER_NODE)));
    nodes = next;
  }
  return cidB32(nodes[0][0]);
}

/**
 * CIDv1/raw/sha2-256 for `content`: its CID as one raw block, which is its CID
 * through the node's Kubo up to BLOCK_SIZE bytes.
 */
function cidv1Raw(content) {
  return cidB32(pbRawCid(content));
}

// RFC4648 base32, no padding stripped here (the caller strips it).
function base32Encode(buf) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += A[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
}

function encrypt(plaintext) {
  const nonce = crypto.randomBytes(NONCE_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', stateKey(), nonce, {
    authTagLength: TAG_LEN
  });
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ct]);
}

function decrypt(blob) {
  if (blob.length < NONCE_LEN + TAG_LEN) {
    throw new Error('state blob is too short to be valid');
  }
  const nonce = blob.subarray(0, NONCE_LEN);
  const tag = blob.subarray(NONCE_LEN, NONCE_LEN + TAG_LEN);
  const ct = blob.subarray(NONCE_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', stateKey(), nonce, {
    authTagLength: TAG_LEN
  });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

/** The bytes32 the contract is keyed by: keccak256(key). */
function keyHash(key) {
  return ethers.utils.id(key);
}

// ---- the run's view of its keys ----

// By key hash: seen, the newest answer of the registry ({ version, cid }); the
// pointers the run holds by version, the registry's answers and the run's own
// saves; own, the run's own newest state of the key { version, cid, acl,
// data } while the registry has shown no other order's save of it.
let _keys = new Map();
// The [acl, data] of each state object the run read or wrote, by CID.
let _objects = new Map();
// The newest block this run read the registry at.
let _readFloor = 0;
// The saves the run made, and the first saves of a key among them.
let _made = 0;
let _newKeys = 0;
// The queue of saves: each runs once the one before it ended.
let _queue = Promise.resolve();
// The step in hand: its records and its objects (CID -> base64) in the
// order made, and the run's counts and keys as they stood when it began.
let _step = null;
// Set by closeCommits: no save is signed after it.
let _closed = false;
// Resolved by closeCommits: a save waiting for its turn, its read or its
// mutate is then refused at once.
let _closing = closingSignal();
// The puts of the save envelopes on their way to the store.
let _leaving = new Set();
// Set where a record's callerUsed was not the attested caller as its
// envelope was made.
let _tampered = false;
// The blobs of the run's saves by CID, until their envelope leaves.
let _blobs = new Map();

// The refusal of a save once the registry is closed.
const CLOSED_TEXT = 'the run ended; the state registry signs no further save';

// { closed, close }: a promise and the call that resolves it.
function closingSignal() {
  let close = null;
  const closed = new Promise((resolve) => { close = resolve; });
  return { closed, close };
}

// `promise`'s value, or undefined once the registry closes before it ends;
// a save refuses after it where the registry is closed (refuseClosed).
function untilClosed(promise) {
  return Promise.race([promise, _closing.closed]);
}

function refuseClosed() {
  if (_closed) throw new StatePermissionError(CLOSED_TEXT);
}

function keyOf(kh) {
  if (!_keys.has(kh)) _keys.set(kh, { seen: null, pointers: new Map(), own: null });
  return _keys.get(kh);
}

// A copy of the run's keys and counts, which a step that ends under 61 or is
// dropped restores.
function snapshot() {
  const keys = new Map();
  for (const [kh, k] of _keys) keys.set(kh, { seen: k.seen, pointers: new Map(k.pointers), own: k.own });
  return { keys, made: _made, newKeys: _newKeys };
}

function restore(s) {
  _keys = s.keys;
  _made = s.made;
  _newKeys = s.newKeys;
}

// An answer of the registry below the newest answer of the key the run has
// seen: a replica behind, asked again.
class ReplicaBehind extends Error {}

/**
 * The registry's answer for the key hash `kh`, { version, cid }: getState
 * read at a block not below the newest clock's (floor()) and not below the
 * newest block this run has read, the newest block the RPC numbers where that
 * is higher; made again until answered, an answer below the key's newest
 * answer seen made again as no answer. The run's own saves set no floor. A
 * pointer of no CID kind throws.
 */
async function registryAnswer(kh) {
  const contract = new StateRegistry()._contract();
  const enclave = new StateRegistry().walletAddress;
  const k = keyOf(kh);
  const raw = await _answer(async () => {
    const newest = Number(await contract.provider.getBlockNumber());
    const blockTag = Math.max(newest, _floor(), _readFloor);
    const state = await contract.getState(enclave, kh, { blockTag });
    const version = Number(state.version);
    if (k.seen !== null && version < k.seen.version) throw new ReplicaBehind(`the registry answered version ${version} of ${kh} below ${k.seen.version}`);
    _readFloor = Math.max(_readFloor, blockTag);
    return { version, kind: state.kind, digest: state.digest };
  }, `the state of ${kh}`);
  let cid = '';
  if (raw.version > 0) {
    try {
      cid = cidOfPointer(raw.kind, ethers.utils.arrayify(raw.digest));
    } catch (e) {
      throw new Error(`ESR entry ${kh} holds a pointer of no CID kind (kind ${raw.kind}): ${e.message}`);
    }
  }
  return { version: raw.version, cid };
}

/**
 * The state of the key hash `kh` a read and a save of this run take, {
 * version, cid, acl, data } (session-commits.json reads): the registry's
 * answer; where the run holds the answered pointer at the answered version,
 * the run's own newest state of the key, its saves on their way or landed;
 * else the registry's state, another order having saved it, the run's own
 * state of the key given up. The object is read where `object` (objectOf);
 * `fallback` is the data of a key at version 0.
 */
async function stateOf(kh, { fallback = {}, object = true } = {}) {
  const answer = await registryAnswer(kh);
  const k = keyOf(kh);
  const held = k.pointers.get(answer.version);
  k.seen = answer;
  if (held !== undefined && held === answer.cid) {
    if (k.own !== null) return k.own;
  } else {
    k.own = null;
    k.pointers = new Map([[answer.version, answer.cid]]);
  }
  if (answer.version === 0) return { version: 0, cid: '', acl: null, data: fallback };
  if (!object) return { version: answer.version, cid: answer.cid, acl: null, data: undefined };
  const [acl, data] = await objectOf(answer.cid);
  return { version: answer.version, cid: answer.cid, acl, data };
}

/**
 * [acl, data] of the state object `cid`: the run's own where it wrote or read
 * it; else asked for by state.want.<cid> (its body the CID) and taken from
 * state.<cid>.enc, looked for once a second, whose bytes have to give the CID
 * by the pointer rule (unixfsCid). Each put and each look is made again until
 * the store answers. A look answered absent STATE_WANT_SECONDS or more after
 * the want was taken throws; bytes that do not give the CID are not taken
 * and the look goes on.
 */
async function objectOf(cid) {
  if (_objects.has(cid)) return _objects.get(cid);
  const want = `state.want.${cid}`;
  await _answer(() => answered.taken(_swift, _bucket, want, Buffer.from(cid, 'utf8')), `the put of ${want}`);
  const since = Date.now();
  const name = `state.${cid}.enc`;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const bytes = await _answer(() => answered.stored(_swift, _bucket, name), `the read of ${name}`);
    if (bytes !== null && unixfsCid(bytes) === cid) {
      const value = unwrapStored(JSON.parse(decrypt(bytes).toString('utf8')));
      _objects.set(cid, value);
      return value;
    }
    if (bytes === null && Date.now() - since >= STATE_WANT_SECONDS * 1000) {
      throw new Error(`the state object ${cid} did not come within ${STATE_WANT_SECONDS} s of its want`);
    }
    // eslint-disable-next-line no-await-in-loop
    await _wait(LOOK_SECONDS * 1000);
  }
}

/**
 * The bytes of the envelope `{ack, code, data, esr: {wallet, commits,
 * objects}}` of `records` and `objects` (CID -> base64), as envelopeText
 * writes it, counted without writing the objects' text: each member of
 * esr.objects is its CID and its base64 quoted, a colon between them, a
 * comma between two members.
 */
function envelopeBytes(ack, code, data, records, objects) {
  let bytes = Buffer.byteLength(envelopeText(ack, code, data, records, new Map()));
  let members = 0;
  for (const [cid, b64] of objects) {
    bytes += cid.length + b64.length + 5;
    members += 1;
  }
  return bytes + Math.max(0, members - 1);
}

/**
 * The text of the envelope of an output (session-commits.json
 * envelope.layout): its members ack, code, data and esr in this order with no
 * white space, esr.wallet the ESR wallet's address lower-cased (null where no
 * registry is configured), esr.commits the records, esr.objects each state
 * object's base64 under its CID.
 */
function envelopeText(ack, code, data, records, objects) {
  const wallet = _identityPriv ? esr_wallet.deriveWalletAddress(_identityPriv).toLowerCase() : null;
  return JSON.stringify({ ack, code, data, esr: { wallet, commits: records, objects: Object.fromEntries(objects) } });
}

// The owned records of `records` restamped with the attested caller: the
// callerUsed the trustedzone requires; whether one carried another.
function restamped(records) {
  const attested = normAddr(_attested());
  let tampered = false;
  for (const record of records) {
    if (!record.owned) continue;
    if (normAddr(record.callerUsed) !== attested) tampered = true;
    record.callerUsed = attested || '';
  }
  return tampered;
}

// Hands each record and its object to the local emulator, where one is
// installed (esr_local), as the PoX would land them.
async function applyLocally(records, blobs) {
  if (!_localCommitApply) return;
  for (const record of records) {
    // eslint-disable-next-line no-await-in-loop
    await _localCommitApply(record, blobs.get(record.cid));
  }
}

class StateRegistry {
  constructor() {
    if (!_contractAddress) {
      throw new Error(
        'ESR is not enabled for this enclave. Enable it (ECLD_ESR_ENABLE) and ' +
          'rebuild, so the registry address is baked into the image.'
      );
    }
    this._priv = null;
  }

  /** The enclave's on-chain address — safe to publish and to fund. */
  get walletAddress() {
    return esr_wallet.deriveWalletAddress(_identityPriv);
  }

  /**
   * Alias of walletAddress — the ENCLAVE's own on-chain address (its identity,
   * and the namespace all its state keys live under).
   */
  get enclaveAddress() {
    return this.walletAddress;
  }

  _signer() {
    // Reuse esr_wallet's derivation rather than repeating it here: two copies
    // would eventually disagree, and the address a client funds would stop
    // matching the key that signs. The key stays inside this method; the
    // wallet signs and sends nothing.
    if (this._priv === null) {
      this._priv = esr_wallet._deriveWalletPrivateKey(_identityPriv);
    }
    return new ethers.Wallet(this._priv);
  }

  // The registry the reads are made of: the local emulator's in-memory
  // contract where one is installed, else the registry on the provider.
  _contract() {
    if (_contractOverride) return _contractOverride;
    return new ethers.Contract(_contractAddress, ESR_ABI, _provider);
  }

  /** The version the registry answers for `key`; 0 when never committed. */
  async getVersion(key) {
    return (await registryAnswer(keyHash(key))).version;
  }

  /**
   * Decrypted state for `key`, or `fallback` ({} by default) when absent.
   *
   * Throws on a pointer that is not a CID: treating a broken pointer as "no
   * state" would let the next commit overwrite data that is still recoverable.
   */
  async get(key, fallback = {}) {
    const state = await stateOf(keyHash(key), { fallback });
    if (!canRead(state.acl)) {
      throw new StatePermissionError(
        `caller ${_taskCaller || '<anonymous>'} has no read permission on ` +
          `state key '${key}' (owner: ${state.acl.owner})`
      );
    }
    ledgerRecord(key, state.version, state.version > 0 ? state.cid : null, state.data);
    return copied(state.data);
  }

  /**
   * The version the run's next save of `key` is made on: the version its own
   * last save gave the key, where the registry has shown no other order's
   * save of it since, else the version the registry answers. A save under
   * the idempotency number n is made where n - 1 is that version
   * (session-commits.json idempotency). The version is PUBLIC data: the
   * runners' esrNonce reads the same from getState.
   */
  async getNonce(key) {
    return (await stateOf(keyHash(key), { object: false })).version;
  }

  /**
   * Read-modify-write `key`: `mutate` receives a copy of the current state
   * and returns the new state, which is saved. The current state is the one
   * a read gives (stateOf): mutate is called on it, and where the save's turn
   * in the queue finds another state of the key (a save of this run in
   * flight before it, or another order's save), it is read again and mutate
   * is called again on that state, nothing thrown for it. With { nonce: n },
   * the save is made where n is the next number (StateNonceError otherwise).
   * The saves of a run are made one after the other.
   */
  async commit(key, mutate, opts = {}) {
    const { nonce = null } = typeof opts === 'number' ? {} : (opts || {});
    const transform = async (acl, data) => {
      if (!canWrite(acl)) {
        throw new StatePermissionError(
          `caller ${_taskCaller || '<anonymous>'} has no write permission on ` +
            `state key '${key}' (owner: ${acl.owner})`
        );
      }
      let nextAcl = acl;
      if (!nextAcl && _taskCaller) nextAcl = newAcl(_taskCaller); // first-writer-owns
      return [nextAcl, await _mutating.run(true, () => mutate(data))];
    };
    const [, newData] = await this._commitTransform(key, transform, nonce);
    return newData;
  }

  /**
   * One save of transform(acl, data) -> [newAcl, newData]: the state read
   * (stateOf) and transform called on it at once; then, in the queue of the
   * run's saves, the state read again, transform called again where it is
   * another (its version or its pointer), and the securelock's own refusals,
   * each before the save is signed, in this order: the permission
   * (transform), the number (StateNonceError), the 257th save of the run
   * (StateLimitError), the declared counts (StateDeclaredError), the
   * envelope's bound (StateBoundError). The record is signed over the
   * version and the pointer the save was made on and leaves with the step in
   * hand, or at once in a save envelope of its own. A save asked inside a
   * mutate the module runs is refused at once (StateNestedError), nothing
   * read or queued for it. Once the registry is closed (closeCommits) a save
   * not signed yet is refused (StatePermissionError over CLOSED_TEXT) at
   * once, whether it waits for its turn, its read or its mutate.
   */
  _commitTransform(key, transform, nonce = null) {
    if (_mutating.getStore()) return Promise.reject(new StateNestedError(NESTED_TEXT));
    if (_closed) return Promise.reject(new StatePermissionError(CLOSED_TEXT));
    const before = _queue;
    const early = (async () => {
      if (_closed) return null;
      const read = await stateOf(keyHash(key));
      return { read, made: await transform(read.acl, copied(read.data)) };
    })();
    // Its refusal is taken in the save's turn.
    early.catch(() => {});
    const run = this._save(key, transform, nonce, before, early);
    _queue = run.then(() => null, () => null);
    return run;
  }

  async _save(key, transform, nonce, before, early) {
    await untilClosed(before);
    refuseClosed();
    const kh = keyHash(key);
    const made = await untilClosed(early);
    refuseClosed();
    const state = await untilClosed(stateOf(kh));
    refuseClosed();
    const transformed = made !== null && made.read.version === state.version && made.read.cid === state.cid
      ? made.made
      : await untilClosed(transform(state.acl, copied(state.data)));
    // From here to the save's envelope nothing waits: the step it is made in,
    // the run's counts and its keys are those of the moment it is signed.
    refuseClosed();
    const [nextAcl, newData] = transformed;
    if (nonce !== null && nonce !== undefined) {
      const n = Number(nonce);
      if (!Number.isSafeInteger(n) || n - 1 !== state.version) {
        throw new StateNonceError(IDEMPOTENCY_TEXT(String(nonce), state.version + 1));
      }
    }
    if (_made >= MAX_COMMITS_PER_TASK) {
      throw new StateLimitError(
        `this task already made ${_made} state commits -- the ` +
          `per-run limit is ${MAX_COMMITS_PER_TASK}. Batch your writes (one ` +
          'commit can update a whole object) or split the work across tasks.'
      );
    }
    const isFirst = state.version === 0;
    if (_made + 1 > _declared.commits || (isFirst && _newKeys + 1 > _declared.newKeys)) {
      throw new StateDeclaredError(DECLARED_TEXT(_made + 1, _newKeys + (isFirst ? 1 : 0), _declared.commits, _declared.newKeys));
    }
    const stored = wrapStored(nextAcl, newData, nextAcl ? _taskCaller : null);
    const blob = encrypt(Buffer.from(JSON.stringify(stored), 'utf8'));
    const cid = unixfsCid(blob);
    const signer = this._signer();
    const enclave = signer.address.toLowerCase();
    const record = {
      enclave,
      keyHash: kh,
      cid,
      expectedVersion: state.version,
      previous: isFirst ? '' : state.cid,
      signature: '0x'.padEnd(SIGNATURE_CHARS, '0'),
      callerUsed: _taskCaller || '',
      owned: Boolean(nextAcl),
    };
    const b64 = blob.toString('base64');
    const records = _step ? [..._step.records, record] : [record];
    const objects = new Map(_step ? _step.objects : []);
    objects.set(cid, b64);
    const ack = _step ? _step.ack : (_session ? SESSION_SAVE_ACK : PLAIN_SAVE_ACK);
    if (envelopeBytes(ack, 0, '', records, objects) > BACK_MAX_BYTES) throw new StateBoundError(TOO_LARGE_TEXT);
    const digest = commitDigest({
      chainId: _chainId, registry: _contractAddress, orderId: _orderId, enclave, keyHash: kh, cid,
      expectedVersion: state.version, previous: record.previous,
    });
    // EIP-191 personal_sign of the digest's 32 bytes, as Wallet.signMessage
    // makes it.
    record.signature = ethers.utils.joinSignature(signer._signingKey().signDigest(ethers.utils.hashMessage(ethers.utils.arrayify(digest))));
    const k = keyOf(kh);
    const version = state.version + 1;
    k.own = { version, cid, acl: nextAcl, data: newData };
    k.pointers.set(version, cid);
    _objects.set(cid, [nextAcl, newData]);
    _blobs.set(cid, blob);
    _made += 1;
    if (isFirst) _newKeys += 1;
    ledgerRecord(key, version, cid, newData);
    if (_step) {
      _step.records.push(record);
      _step.objects.set(cid, b64);
    } else {
      await this._leave(ack, [record], objects);
    }
    return [nextAcl, newData];
  }

  // A save envelope of `records` and `objects`, put as the run's next
  // output, its records restamped with the attested caller; held among the
  // puts finish waits for from the call on.
  _leave(ack, records, objects) {
    const leaving = (async () => {
      if (restamped(records)) _tampered = true;
      await applyLocally(records, _blobs);
      for (const record of records) _blobs.delete(record.cid);
      if (_putOutput) await _putOutput(envelopeText(ack, 0, '', records, objects));
    })();
    _leaving.add(leaving);
    const left = () => { _leaving.delete(leaving); };
    leaving.then(left, left);
    return leaving;
  }
}

/**
 * The step in hand begins: its saves are the step's and leave in its
 * envelope (stepEnvelope). `ack` is the input object's number.
 */
function beginStep(ack) {
  _step = { ack, records: [], objects: new Map(), before: snapshot() };
}

/**
 * The text of the envelope of the step in hand's output, the step ended
 * with `code` and `data`, its records restamped with the attested caller; the
 * step is no longer in hand. A record whose callerUsed was another gives the
 * step code 35 over the SECURITY_VIOLATION text. A step that ends under 61,
 * or whose envelope with its data would pass BACK_MAX_BYTES, hands over the
 * envelope of its ack, code 61 and TOO_LARGE_TEXT with no record and no
 * object, and none of its saves counts as made: the run's counts and its
 * keys are those before the step. Without a step in hand, the envelope of
 * the answer with no record. While the registry is open the saves the step
 * began end first; once it is closed the step's records are those signed
 * before it closed.
 */
async function stepEnvelope(ack, code, data) {
  if (!_closed) await _queue;
  const step = _step || { ack, records: [], objects: new Map(), before: snapshot() };
  _step = null;
  let records = step.records;
  let objects = step.objects;
  if (restamped(records)) {
    code = 35;
    data = 'SECURITY_VIOLATION: the task attempted to forge the state commit caller. The attested submitter was re-asserted.';
  }
  if (Number(code) === 61 || envelopeBytes(ack, Number(code), data, records, objects) > BACK_MAX_BYTES) {
    restore(step.before);
    for (const record of records) _blobs.delete(record.cid);
    code = 61;
    data = TOO_LARGE_TEXT;
    records = [];
    objects = new Map();
  }
  await applyLocally(records, _blobs);
  for (const record of records) _blobs.delete(record.cid);
  return envelopeText(ack, Number(code), data, records, objects);
}

/**
 * Drops the step in hand: its records leave with nothing, and the run's
 * counts and keys are those before it (a step the transfer control cut).
 */
function discardStep() {
  if (_step === null) return;
  for (const record of _step.records) _blobs.delete(record.cid);
  restore(_step.before);
  _step = null;
}

/**
 * Closes the registry for the rest of the process: no save is signed after
 * it, and every save not signed yet is refused.
 */
function closeCommits() {
  _closed = true;
  _closing.close();
}

/**
 * The end of a run's saves, before its result is sealed: on an open registry
 * the queue empty, then the registry closed; then every save envelope taken
 * by the store. On a registry already closed it waits for those puts alone.
 * Answers whether a record carried another caller than the attested one.
 */
async function finish() {
  if (!_closed) await _queue;
  closeCommits();
  await Promise.allSettled([..._leaving]);
  return { tampered: _tampered };
}

/** Owner-only ACL mutation; an unowned key is claimed first (owner = caller). */
async function ownerOp(key, mutator) {
  if (!_taskCaller) {
    throw new StatePermissionError(
      'state management requires an authenticated caller (the trustedzone supplied none)'
    );
  }
  const reg = new StateRegistry();
  const transform = async (acl, data) => {
    let nextAcl = acl || newAcl(_taskCaller);
    if (normAddr(nextAcl.owner) !== _taskCaller) {
      throw new StatePermissionError(
        `caller ${_taskCaller} is not the owner of state key '${key}' (owner: ${nextAcl.owner})`
      );
    }
    nextAcl = mutator({ ...nextAcl });
    return [nextAcl, data];
  };
  const [acl] = await reg._commitTransform(key, transform);
  return { ...acl };
}

function assertLevel(level) {
  if (level !== 'read' && level !== 'write') throw new Error("level must be 'read' or 'write'");
}

async function esrGrant(key, address, level = 'read') {
  assertLevel(level);
  const addr = normAddr(address);
  if (!addr) throw new Error('a grantee address is required');
  return ownerOp(key, (acl) => {
    const members = new Set((acl[level] || []).map(normAddr).filter(Boolean));
    members.add(addr);
    acl[level] = [...members].sort();
    return acl;
  });
}

async function esrRevoke(key, address, level = 'read') {
  assertLevel(level);
  const addr = normAddr(address);
  return ownerOp(key, (acl) => {
    acl[level] = (acl[level] || []).map(normAddr).filter((a) => a && a !== addr).sort();
    return acl;
  });
}

async function esrSetPublicRead(key, enabled = true) {
  return ownerOp(key, (acl) => {
    acl.public_read = Boolean(enabled);
    return acl;
  });
}

async function esrTransfer(key, newOwner) {
  const addr = normAddr(newOwner);
  if (!addr) throw new Error('a new owner address is required');
  return ownerOp(key, (acl) => {
    acl.owner = addr;
    return acl;
  });
}

/** Owner address of `key`, or null while unowned. Exposes nothing else. */
async function esrOwner(key) {
  const { acl } = await stateOf(keyHash(key));
  return acl ? acl.owner : null;
}

/** Owner-only: the full ACL of `key`. */
async function esrAcl(key) {
  const { acl } = await stateOf(keyHash(key));
  if (!acl) return null;
  if (!_taskCaller || normAddr(acl.owner) !== _taskCaller) {
    throw new StatePermissionError(
      `caller ${_taskCaller || '<anonymous>'} is not the owner of state key '${key}'`
    );
  }
  return { ...acl };
}

function setTaskCaller(caller) { _taskCaller = normAddr(caller); }

/**
 * The version the run's next save of `key` is made on (StateRegistry.getNonce):
 * the idempotency number of that save is this and 1.
 */
async function esrNonce(key) {
  return new StateRegistry().getNonce(key);
}

module.exports = {
  StateRegistry,
  configure,
  cidv1Raw,
  unixfsCid,
  ledgerSnapshot,
  taskCaller,
  setTaskCaller,
  beginStep,
  stepEnvelope,
  discardStep,
  closeCommits,
  finish,
  envelopeBytes,
  envelopeText,
  StatePermissionError,
  StateNonceError,
  StateLimitError,
  StateDeclaredError,
  StateBoundError,
  StateNestedError,
  NESTED_TEXT,
  MAX_COMMITS_PER_TASK,
  BACK_MAX_BYTES,
  STATE_WANT_SECONDS,
  IDEMPOTENCY_TEXT,
  DECLARED_TEXT,
  TOO_LARGE_TEXT,
  esrGrant,
  esrRevoke,
  esrSetPublicRead,
  esrTransfer,
  esrOwner,
  esrAcl,
  esrNonce,
  // local-testing hooks (esr_local only)
  setContractOverride,
  setLocalCommitApply,
  normAddr
};
