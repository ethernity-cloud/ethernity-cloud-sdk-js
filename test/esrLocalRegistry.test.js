// esr_local's MemContract in the interface of pox-smart-contract-litvm's
// EnclaveStateRegistry at 33153c03: commitFor refusing a version that is not
// the key's (VersionMismatch), a kind that is not a pointer's (UnknownKind)
// and a signature that does not recover the enclave over the digest of the
// pointer it holds for the order it is sent for (BadSignature), in that
// order, each changing nothing; commitDigest as the registry computes it;
// StateCommitted logs carrying the CID as its pointer (kind, digest) with
// block numbers, served through filters.StateCommitted + queryFilter;
// getState's pointer, version and committed block; the key enumeration
// (keysOf / keyCount / commitSeq / lastCommitBlock); landAt(block) moving the
// landings that follow; its provider, through which ethers.Contract reads
// its views; spec/session-commits.json refused.sequence replayed on it; and
// install's runs landing the records of their envelopes as the PoX does.
// The emulation (local/esr_local.js) is loaded as ecld-test stages it, beside
// the securelock's sources.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { emulation } = require('./helpers/securelock_app');

const SRC = path.join(__dirname, '../nodenithy/build/securelock/src');
const { cidOfPointer, cidPointer, POINTER_KIND } = require(path.join(SRC, 'esr_pointer.js'));
const { commitDigest, previousDigest } = require(path.join(SRC, 'esr_digest.js'));
const FIXTURE = specJson('session-commits.json');
const CALLER = '0x' + '11'.repeat(20);
const SIGNER = new ethers.Wallet(ethers.utils.id('esr_local test enclave'));
const OTHER_SIGNER = new ethers.Wallet(ethers.utils.id('esr_local test other enclave'));
const ENCLAVE = SIGNER.address;
const OTHER = OTHER_SIGNER.address;
const K1 = ethers.utils.id('counter');
const K2 = ethers.utils.id('log');

function fresh() {
  delete require.cache[path.join(SRC, 'ecld_state.js')];
  return { ecldState: require(path.join(SRC, 'ecld_state.js')), esrLocal: emulation() };
}

// A CIDv1 raw of the label's bytes.
const cidOf = (label) => fresh().ecldState.cidv1Raw(Buffer.from(label, 'utf8'));
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(cidOf);
// The CID a StateCommitted log names.
const logCid = (e) => cidOfPointer(e.args.kind, ethers.utils.arrayify(e.args.digest));

// The record of `wallet` saving `cid` on `previous` at `expectedVersion` for
// `orderId`, signed over the digest of the chain and the registry `on` names.
async function signed(wallet, keyHash, cid, expectedVersion, previous, { orderId, chainId, registry }) {
  const enclave = wallet.address.toLowerCase();
  const digest = commitDigest({ chainId, registry, orderId, enclave, keyHash, cid, expectedVersion, previous });
  return { enclave, keyHash, cid, expectedVersion, previous, signature: await wallet.signMessage(ethers.utils.arrayify(digest)) };
}

// `contract`'s commitFor of `record` for `orderId`.
function sent(contract, orderId, record) {
  const { kind, digest } = cidPointer(record.cid);
  return contract.commitFor(orderId, record.enclave, record.keyHash, kind, digest, record.expectedVersion, record.signature);
}

// Lands `cids` on `keyHash` of `wallet` one after the other from version 0,
// each save made on the one before it.
async function landed(contract, esrLocal, wallet, keyHash, cids) {
  const on = { orderId: esrLocal.LOCAL_ORDER_ID, chainId: esrLocal.LOCAL_CHAIN_ID, registry: esrLocal.LOCAL_REGISTRY };
  let previous = '';
  for (const [i, cid] of cids.entries()) {
    // eslint-disable-next-line no-await-in-loop
    sent(contract, on.orderId, await signed(wallet, keyHash, cid, i, previous, on));
    previous = cid;
  }
}

test('a landed commit emits StateCommitted with the pointer, the block, the version, the sequence and the previous blocks', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  contract.landAt(10);
  await landed(contract, esrLocal, SIGNER, K1, [A, B]);
  contract.landAt(25);
  await landed(contract, esrLocal, SIGNER, K2, [C]);
  const events = await contract.queryFilter(contract.filters.StateCommitted(ENCLAVE, K1));
  assert.equal(events.length, 2);
  assert.equal(events[0].blockNumber, 10);
  assert.equal(events[0].event, 'StateCommitted');
  assert.equal(events[0].args.enclave.toLowerCase(), ENCLAVE.toLowerCase());
  assert.equal(events[0].args.key, K1);
  assert.equal(events[0].args.kind, POINTER_KIND.cidv1Raw);
  assert.equal(events[0].args.digest, `0x${cidPointer(A).digest.toString('hex')}`);
  assert.equal(logCid(events[0]), A);
  assert.equal(Number(events[0].args.version), 1);
  assert.equal(Number(events[0].args.sequence), 1);
  assert.equal(Number(events[0].args.previousKeyBlock), 0);
  assert.equal(Number(events[0].args.previousCommitBlock), 0);
  assert.equal(events[0].args[2], POINTER_KIND.cidv1Raw);
  assert.equal(events[0].args.length, 8);
  assert.equal(logCid(events[1]), B);
  assert.equal(Number(events[1].args.version), 2);
  assert.equal(Number(events[1].args.sequence), 2);
  assert.equal(Number(events[1].args.previousKeyBlock), 10);
  assert.equal(Number(events[1].args.previousCommitBlock), 10);
  assert.equal(events[0].logIndex, 0);
  assert.equal(events[1].logIndex, 1);
  assert.notEqual(events[0].transactionHash, events[1].transactionHash);
  const all = await contract.queryFilter(contract.filters.StateCommitted());
  assert.deepEqual(all.map((e) => [e.blockNumber, Number(e.args.sequence), Number(e.args.previousKeyBlock), Number(e.args.previousCommitBlock)]),
    [[10, 1, 0, 0], [10, 2, 10, 10], [25, 3, 0, 10]]);
  assert.equal(Number(await contract.commitSeq()), 3);
  assert.equal(Number(await contract.lastCommitBlock()), 25);
});

test('getState answers the pointer, the version and the committed block; zeros for a key never committed', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  const none = await contract.getState(ENCLAVE, K1);
  assert.deepEqual([Number(none.kind), none.digest, Number(none.version), Number(none.committedBlock)], [0, ethers.constants.HashZero, 0, 0]);
  assert.equal(await contract.exists(ENCLAVE, K1), false);
  contract.landAt(4);
  const qm = 'QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn';
  await landed(contract, esrLocal, SIGNER, K1, [qm]);
  const state = await contract.getState(ENCLAVE, K1);
  assert.equal(Number(state.kind), POINTER_KIND.cidv0);
  assert.equal(cidOfPointer(state.kind, ethers.utils.arrayify(state.digest)), qm);
  assert.deepEqual([Number(state.version), Number(state.committedBlock)], [1, 4]);
  assert.deepEqual([Number(state[0]), Number(state[2])], [POINTER_KIND.cidv0, 1]);
  assert.equal(await contract.exists(ENCLAVE, K1), true);
  assert.equal(Number(await contract.getVersion(ENCLAVE, K1)), 1);
  assert.deepEqual(await Promise.all([contract.KIND_CIDV0(), contract.KIND_CIDV1_RAW(), contract.KIND_CIDV1_DAG_PB()]), [1, 2, 3]);
});

test('commitFor refuses an unknown kind, a version that is not the key\'s and a signature that does not recover the enclave over the held pointer for the order, each changing nothing', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  const on = { orderId: esrLocal.LOCAL_ORDER_ID, chainId: esrLocal.LOCAL_CHAIN_ID, registry: esrLocal.LOCAL_REGISTRY };
  const first = await signed(SIGNER, K1, A, 0, '', on);
  const { digest } = cidPointer(A);
  assert.throws(() => contract.commitFor(on.orderId, first.enclave, K1, 4, digest, 0, first.signature), /UnknownKind/);
  assert.throws(() => contract.commitFor(on.orderId, first.enclave, K1, 0, digest, 0, first.signature), /UnknownKind/);
  assert.throws(() => sent(contract, on.orderId, { ...first, expectedVersion: 1 }), /VersionMismatch: expected 1, actual 0/);
  assert.throws(() => sent(contract, on.orderId + 1, first), /BadSignature/, 'signed for another order');
  const madeOnAnother = await signed(SIGNER, K1, A, 0, B, on);
  assert.throws(() => sent(contract, on.orderId, madeOnAnother), /BadSignature/, 'made on a pointer the registry does not hold');
  assert.throws(() => sent(contract, on.orderId, { ...first, enclave: OTHER.toLowerCase() }), /BadSignature/, 'signed by another wallet');
  assert.throws(() => sent(contract, on.orderId, { ...first, signature: '0x1234' }), /BadSignature/);
  assert.equal(Number(await contract.commitSeq()), 0);
  assert.equal(Number(await contract.getVersion(ENCLAVE, K1)), 0);
  assert.equal(Number(sent(contract, on.orderId, first)), 1);
  // The record of version 1 lands made on the pointer the registry holds.
  assert.equal(Number(sent(contract, on.orderId, await signed(SIGNER, K1, B, 1, A, on))), 2);
  // land passes the three refusals over and throws nothing for them.
  assert.equal(contract.land(on.orderId, first), false);
  assert.deepEqual([...esrLocal.PASSED_OVER], ['VersionMismatch', 'BadSignature', 'UnknownKind']);
});

test('commitFor tests the version, then the kind, then the signature, as the registry does: a record of another version and a kind that is not 1 to 3 answers VersionMismatch', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  const on = { orderId: esrLocal.LOCAL_ORDER_ID, chainId: esrLocal.LOCAL_CHAIN_ID, registry: esrLocal.LOCAL_REGISTRY };
  const first = await signed(SIGNER, K1, A, 0, '', on);
  const { digest } = cidPointer(A);
  for (const kind of [0, 4, 255]) {
    assert.throws(() => contract.commitFor(on.orderId, first.enclave, K1, kind, digest, 1, first.signature), /^Error: VersionMismatch: expected 1, actual 0$/, String(kind));
    // A kind that is not 1 to 3 at the key's version, with a signature that recovers no one.
    assert.throws(() => contract.commitFor(on.orderId, first.enclave, K1, kind, digest, 0, '0x1234'), /^Error: UnknownKind: /, String(kind));
  }
  assert.equal(Number(await contract.commitSeq()), 0);
});

test('commitDigest is the registry\'s: the digests of spec/session-commits.json record.digests for its chain, registry and order', { skip: FIXTURE === null ? notHeld() : false }, async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null, { chainId: FIXTURE.chainId, registry: FIXTURE.registry });
  const records = FIXTURE.steps.withCommits.envelope.esr.commits;
  assert.equal(records.length, FIXTURE.record.digests.length);
  for (const [i, record] of records.entries()) {
    const want = FIXTURE.record.digests[i];
    const { kind, digest } = cidPointer(record.cid);
    assert.equal(ethers.utils.hexlify(previousDigest(record.previous)), want.previousDigest);
    assert.equal(await contract.commitDigest(want.orderId, record.enclave, record.keyHash, kind, digest, record.expectedVersion, previousDigest(record.previous)), want.commitDigest);
  }
});

test('spec/session-commits.json refused.sequence on the emulator: each record\'s answer and the key\'s state after it', { skip: FIXTURE === null ? notHeld() : false }, async () => {
  const { esrLocal } = fresh();
  const on = { chainId: FIXTURE.chainId, registry: FIXTURE.registry };
  const contract = new esrLocal.MemContract(null, on);
  const wallet = new ethers.Wallet(FIXTURE.esr.enclaveWalletPrivateKey);
  const steps = FIXTURE.refused.sequence.steps;
  const keyHash = steps[0].record.keyHash;
  // The key at version 4 with pointer before.cid, landed by order 4100.
  const before = steps[0].before;
  let previous = '';
  for (let v = 0; v < before.version; v += 1) {
    const cid = v === before.version - 1 ? before.cid : cidOf(`refused setup ${v}`);
    // eslint-disable-next-line no-await-in-loop
    assert.equal(contract.land(4100, await signed(wallet, keyHash, cid, v, previous, { ...on, orderId: 4100 })), true);
    previous = cid;
  }
  for (const step of steps) {
    const held = await contract.getState(wallet.address, keyHash);
    assert.deepEqual([Number(held.version), cidOfPointer(held.kind, ethers.utils.arrayify(held.digest))], [step.before.version, step.before.cid], step.name);
    if (step.answer === 'lands') {
      assert.equal(contract.land(step.orderId, step.record), true, step.name);
    } else {
      assert.throws(() => sent(contract, step.orderId, step.record), new RegExp(step.answer), step.name);
      assert.equal(contract.land(step.orderId, step.record), false, step.name);
    }
    const after = await contract.getState(wallet.address, keyHash);
    assert.deepEqual([Number(after.version), cidOfPointer(after.kind, ethers.utils.arrayify(after.digest))], [step.after.version, step.after.cid], step.name);
  }
});

test('queryFilter bounds the logs by block range and by the indexed arguments', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  contract.landAt(5);
  await landed(contract, esrLocal, SIGNER, K1, [A]);
  contract.landAt(15);
  const on = { orderId: esrLocal.LOCAL_ORDER_ID, chainId: esrLocal.LOCAL_CHAIN_ID, registry: esrLocal.LOCAL_REGISTRY };
  sent(contract, on.orderId, await signed(SIGNER, K1, B, 1, A, on));
  await landed(contract, esrLocal, OTHER_SIGNER, K1, [C]);
  contract.landAt(30);
  sent(contract, on.orderId, await signed(SIGNER, K1, D, 2, B, on));
  const upTo15 = await contract.queryFilter(contract.filters.StateCommitted(ENCLAVE, K1), 0, 15);
  assert.deepEqual(upTo15.map(logCid), [A, B]);
  const from15 = await contract.queryFilter(contract.filters.StateCommitted(ENCLAVE, K1), 15, 'latest');
  assert.deepEqual(from15.map(logCid), [B, D]);
  const exact = await contract.queryFilter(contract.filters.StateCommitted(ENCLAVE.toLowerCase(), K1), 15, 15);
  assert.deepEqual(exact.map(logCid), [B]);
  const anyEnclave = await contract.queryFilter(contract.filters.StateCommitted(null, K1), 15, 15);
  assert.deepEqual(anyEnclave.map(logCid), [B, C]);
  const other = await contract.queryFilter(contract.filters.StateCommitted(OTHER));
  assert.deepEqual(other.map(logCid), [C]);
});

test('landAt never moves the chain back', () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  assert.equal(contract.blockNumber, 1);
  contract.landAt(7);
  contract.landAt(7);
  assert.equal(contract.blockNumber, 7);
  assert.throws(() => contract.landAt(6), /before the current block 7/);
  assert.throws(() => contract.landAt(1.5), /block 1.5 is not an integer/);
});

test('keysOf pages an enclave\'s keys in first-commit order without duplicates; keyCount counts them', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  await landed(contract, esrLocal, SIGNER, K1, [A, C]);
  await landed(contract, esrLocal, OTHER_SIGNER, K2, [B]);
  await landed(contract, esrLocal, SIGNER, K2, [D]);
  assert.equal(Number(await contract.keyCount(ENCLAVE)), 2);
  assert.equal(Number(await contract.keyCount(OTHER)), 1);
  const page = await contract.keysOf(ENCLAVE, 0, 1);
  assert.deepEqual(page.keys, [K1]);
  assert.equal(Number(page.total), 2);
  assert.deepEqual(page[0], [K1]);
  const rest = await contract.keysOf(ENCLAVE.toLowerCase(), 1, 10);
  assert.deepEqual(rest.keys, [K2]);
  const past = await contract.keysOf(ENCLAVE, 2, 10);
  assert.deepEqual(past.keys, []);
  assert.equal(Number(past.total), 2);
  assert.deepEqual((await contract.keysOf(ENCLAVE, 0, 0)).keys, []);
  assert.deepEqual((await contract.keysOf(OTHER, 0, 10)).keys, [K2]);
});

test('logs, block, sequence and entries survive a reload from the registry file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esr-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'registry.json');
  const { esrLocal } = fresh();
  const first = new esrLocal.MemContract(file);
  first.landAt(3);
  await landed(first, esrLocal, SIGNER, K1, [A, B]);
  const second = new esrLocal.MemContract(file);
  assert.equal(second.blockNumber, 3);
  assert.equal(Number(await second.commitSeq()), 2);
  const events = await second.queryFilter(second.filters.StateCommitted(ENCLAVE, K1));
  assert.deepEqual(events.map((e) => [e.blockNumber, logCid(e), Number(e.args.sequence)]), [[3, A, 1], [3, B, 2]]);
  assert.deepEqual((await second.keysOf(ENCLAVE, 0, 10)).keys, [K1]);
  const state = await second.getState(ENCLAVE, K1);
  assert.equal(cidOfPointer(state.kind, ethers.utils.arrayify(state.digest)), B);
  const on = { orderId: esrLocal.LOCAL_ORDER_ID, chainId: esrLocal.LOCAL_CHAIN_ID, registry: esrLocal.LOCAL_REGISTRY };
  sent(second, on.orderId, await signed(SIGNER, K1, C, 2, B, on));
  assert.equal(Number(await second.commitSeq()), 3);
});

test('install\'s runs land each record of their envelopes, its state object put as state.<cid>.enc, and a later run reads the state by its want', async () => {
  const { ecldState, esrLocal } = fresh();
  const outputs = [];
  // A put of the run's own in the place of the landing, which lands the
  // envelope through the emulation's land before it keeps the text.
  const installed = esrLocal.install(ecldState, {
    caller: CALLER, filePrefix: null, run: { putOutput: async (text) => { assert.deepEqual(await installed.land(text), [true]); outputs.push(text); } },
  });
  const { swift, contract } = installed;
  const registry = new ecldState.StateRegistry();
  await registry.commit('counter', (s) => ({ n: (s.n || 0) + 1 }));
  await registry.commit('counter', (s) => ({ n: (s.n || 0) + 1 }));
  const enclave = registry.walletAddress;
  assert.equal(Number(await contract.getVersion(enclave, K1)), 2);
  const records = outputs.map((text) => JSON.parse(text).esr.commits[0]);
  assert.deepEqual(records.map((r) => [r.expectedVersion, r.previous]), [[0, ''], [1, records[0].cid]]);
  for (const r of records) assert.ok(swift._store.has(`${esrLocal.LOCAL_BUCKET}/state.${r.cid}.enc`), r.cid);
  // A run of its own: its read asks for the object by state.want.<cid>.
  esrLocal.install(ecldState, { caller: CALLER, filePrefix: null, swift, contract });
  assert.deepEqual(await new ecldState.StateRegistry().get('counter'), { n: 2 });
  assert.equal((await swift.getFileContent(esrLocal.LOCAL_BUCKET, `state.want.${records[1].cid}`)), records[1].cid);
  // Without a put of its own, a run's put of an output is the landing.
  const plain = fresh();
  const made = plain.esrLocal.install(plain.ecldState, { caller: CALLER, filePrefix: null });
  await new plain.ecldState.StateRegistry().commit('counter', () => ({ n: 1 }));
  assert.equal(Number(await made.contract.commitSeq()), 1);
});

test('MemContract\'s provider is one ethers.Contract takes: the registry\'s views read through it in the ABI\'s bytes, the head its block', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  contract.landAt(9);
  await landed(contract, esrLocal, SIGNER, K1, [A, B]);
  const viewed = new ethers.Contract(esrLocal.LOCAL_REGISTRY, require(path.join(SRC, 'esr_abi.json')), contract.provider);
  assert.equal(await viewed.provider.getBlockNumber(), 9);
  const state = await viewed.getState(ENCLAVE, K1, { blockTag: 9 });
  assert.equal(cidOfPointer(state.kind, ethers.utils.arrayify(state.digest)), B);
  assert.deepEqual([Number(state.version), Number(state.committedBlock)], [2, 9]);
  assert.equal(Number(await viewed.getVersion(ENCLAVE, K1)), 2);
  assert.equal(await viewed.exists(OTHER, K1), false);
  assert.deepEqual((await viewed.keysOf(ENCLAVE, 0, 10))[0], [K1]);
  assert.equal(Number(await viewed.commitSeq()), 2);
  await assert.rejects(viewed.pox(), /the emulated registry answers no call of pox/);
});

test('esr_pointer: a CID of each kind to its pointer and back; other CIDs refused', () => {
  const v0 = 'QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn';
  const pb = fresh().ecldState.unixfsCid(Buffer.alloc(300000, 7));
  for (const [cid, kind] of [[v0, 1], [A, 2], [pb, 3]]) {
    const pointer = cidPointer(cid);
    assert.equal(pointer.kind, kind, cid);
    assert.equal(pointer.digest.length, 32);
    assert.equal(cidOfPointer(pointer.kind, pointer.digest), cid);
  }
  for (const bad of ['bafy-1', '', `${A}a`, 'b' + 'a'.repeat(58)]) assert.throws(() => cidPointer(bad), /CID/, bad);
  assert.throws(() => cidOfPointer(4, Buffer.alloc(32)), /no CID of pointer kind 4/);
  assert.throws(() => cidOfPointer(2, Buffer.alloc(31)), /32 bytes/);
});
