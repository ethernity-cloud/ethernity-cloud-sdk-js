// esr_local's MemContract as the chain the fence reads, in the interface of
// pox-smart-contract-litvm's EnclaveStateRegistry at c7e8f4a9: StateCommitted
// logs carrying the CID as its pointer (kind, digest) with block numbers,
// served through filters.StateCommitted + queryFilter; getState's pointer,
// version and committed block; the key enumeration (keysOf / keyCount /
// commitSeq / lastCommitBlock); a CID of no pointer kind refused; the relay
// nonce advanced by the landing and not by the signing; and landAt(block)
// moving the landings that follow. The state registry drives it through
// esr_local.install with the relay deferred, as ecldStateRelayLag.test.js
// does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');

const SRC = path.join(__dirname, '../nodenithy/build/securelock/src');
const { cidOfPointer, cidPointer, POINTER_KIND } = require(path.join(SRC, 'esr_pointer.js'));
const CALLER = '0x' + '11'.repeat(20);
const ENCLAVE = '0x' + 'Ab'.repeat(20);
const OTHER = '0x' + 'Cd'.repeat(20);
const K1 = ethers.utils.id('counter');
const K2 = ethers.utils.id('log');

function fresh() {
  for (const name of ['ecld_state.js', 'esr_local.js']) delete require.cache[path.join(SRC, name)];
  return { ecldState: require(path.join(SRC, 'ecld_state.js')), esrLocal: require(path.join(SRC, 'esr_local.js')) };
}

// A CIDv1 raw of the label's bytes.
const cidOf = (label) => fresh().ecldState.cidv1Raw(Buffer.from(label, 'utf8'));
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(cidOf);
// The CID a StateCommitted log names.
const logCid = (e) => cidOfPointer(e.args.kind, ethers.utils.arrayify(e.args.digest));

function setup() {
  const { ecldState, esrLocal } = fresh();
  const { swift, contract } = esrLocal.install(ecldState, { caller: CALLER, filePrefix: null });
  const pending = [];
  ecldState.setLocalCommitApply((...commit) => { pending.push(commit); });
  const relay = () => { while (pending.length) contract.applyCommit(...pending.shift()); };
  const newTask = () => {
    ecldState.configure({
      identityPriv: Buffer.from('ecld-local-test-identity-key-0001'), swiftStreamService: swift,
      bucket: 'ecld-local', contractAddress: '0xLOCAL', provider: null, caller: CALLER,
    });
    return new ecldState.StateRegistry();
  };
  return { ecldState, contract, relay, newTask };
}

const increment = (state) => ({ ...(state || {}), n: ((state || {}).n || 0) + 1 });

test('a landed commit emits StateCommitted with the pointer, the block, the version, the sequence, the effective nonce and the previous blocks', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  contract.landAt(10);
  contract.applyCommit(ENCLAVE, K1, A, 0);
  contract.applyCommit(ENCLAVE, K1, B, 1, 2);
  contract.landAt(25);
  contract.applyCommit(ENCLAVE, K2, C, 0);
  const events = await contract.queryFilter(contract.filters.StateCommitted(ENCLAVE, K1));
  assert.equal(events.length, 2);
  assert.equal(events[0].blockNumber, 10);
  assert.equal(events[0].event, 'StateCommitted');
  assert.equal(events[0].args.enclave, ENCLAVE);
  assert.equal(events[0].args.key, K1);
  assert.equal(events[0].args.kind, POINTER_KIND.cidv1Raw);
  assert.equal(events[0].args.digest, `0x${cidPointer(A).digest.toString('hex')}`);
  assert.equal(logCid(events[0]), A);
  assert.equal(Number(events[0].args.version), 1);
  assert.equal(Number(events[0].args.sequence), 1);
  assert.equal(Number(events[0].args.nonce), 1);
  assert.equal(Number(events[0].args.previousKeyBlock), 0);
  assert.equal(Number(events[0].args.previousCommitBlock), 0);
  assert.equal(events[0].args[2], POINTER_KIND.cidv1Raw);
  assert.equal(logCid(events[1]), B);
  assert.equal(Number(events[1].args.version), 2);
  assert.equal(Number(events[1].args.sequence), 2);
  assert.equal(Number(events[1].args.nonce), 2);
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
  contract.landAt(4);
  const qm = 'QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn';
  contract.applyCommit(ENCLAVE, K1, qm, 0);
  const state = await contract.getState(ENCLAVE, K1);
  assert.equal(Number(state.kind), POINTER_KIND.cidv0);
  assert.equal(cidOfPointer(state.kind, ethers.utils.arrayify(state.digest)), qm);
  assert.deepEqual([Number(state.version), Number(state.committedBlock)], [1, 4]);
  assert.deepEqual([Number(state[0]), Number(state[2])], [POINTER_KIND.cidv0, 1]);
  assert.deepEqual(await Promise.all([contract.KIND_CIDV0(), contract.KIND_CIDV1_RAW(), contract.KIND_CIDV1_DAG_PB()]), [1, 2, 3]);
});

test('a CID of no pointer kind is refused and changes nothing', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  assert.throws(() => contract.applyCommit(ENCLAVE, K1, 'bafy-1', 0), /UnknownKind/);
  assert.equal(Number(await contract.commitSeq()), 0);
  assert.equal(Number(await contract.getVersion(ENCLAVE, K1)), 0);
});

test('queryFilter bounds the logs by block range and by the indexed arguments', async () => {
  const { esrLocal } = fresh();
  const contract = new esrLocal.MemContract(null);
  contract.landAt(5);
  contract.applyCommit(ENCLAVE, K1, A, 0);
  contract.landAt(15);
  contract.applyCommit(ENCLAVE, K1, B, 1);
  contract.applyCommit(OTHER, K1, C, 0);
  contract.landAt(30);
  contract.applyCommit(ENCLAVE, K1, D, 2);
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
  contract.applyCommit(ENCLAVE, K1, A, 0);
  contract.applyCommit(OTHER, K2, B, 0);
  contract.applyCommit(ENCLAVE, K1, C, 1);
  contract.applyCommit(ENCLAVE, K2, D, 0);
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

test('relay applies a staged authorization at its relay nonce and refuses another', async () => {
  const { ecldState, contract, newTask } = setup();
  const registry = newTask();
  const enclave = registry.walletAddress;
  await registry.commit('counter', increment);
  await registry.commit('counter', increment);
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 0);
  const ledger = ecldState.ledgerAttestation().commits;
  assert.equal(ledger.length, 2);
  assert.deepEqual(ledger.map((a) => a.relayNonce), [0, 1]);
  assert.throws(() => contract.relay(ledger[1]), /RelayNonceMismatch: expected 0, given 1/);
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 0);
  contract.relay(ledger[0]);
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 1);
  assert.throws(() => contract.relay(ledger[0]), /RelayNonceMismatch: expected 1, given 0/);
  contract.relay(ledger[1]);
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 2);
  const events = await contract.queryFilter(contract.filters.StateCommitted(enclave, K1));
  assert.deepEqual(events.map((e) => Number(e.args.version)), [1, 2]);
  assert.equal(logCid(events[1]), ledger[1].cid);
});

test('the relay nonce advances when the commit lands, not when the securelock signs it', async () => {
  const { contract, relay, newTask } = setup();
  const registry = newTask();
  const enclave = registry.walletAddress;
  await registry.commit('counter', increment);
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 0);
  assert.deepEqual(await contract.queryFilter(contract.filters.StateCommitted(enclave, K1)), []);
  contract.landAt(42);
  relay();
  assert.equal(Number(await contract.relayNonce(enclave, K1)), 1);
  const events = await contract.queryFilter(contract.filters.StateCommitted(enclave, K1));
  assert.equal(events.length, 1);
  assert.equal(events[0].blockNumber, 42);
  assert.equal(Number(events[0].args.version), 1);
  const state = await contract.getState(enclave, K1);
  assert.equal(events[0].args.digest, state.digest);
  assert.equal(events[0].args.kind, state.kind);
  assert.equal(Number(state.committedBlock), 42);
});

test('logs, block and sequence survive a reload from the registry file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'esr-local-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'registry.json');
  const { esrLocal } = fresh();
  const first = new esrLocal.MemContract(file);
  first.landAt(3);
  first.applyCommit(ENCLAVE, K1, A, 0);
  first.applyCommit(ENCLAVE, K1, B, 1);
  const second = new esrLocal.MemContract(file);
  assert.equal(second.blockNumber, 3);
  assert.equal(Number(await second.commitSeq()), 2);
  const events = await second.queryFilter(second.filters.StateCommitted(ENCLAVE, K1));
  assert.deepEqual(events.map((e) => [e.blockNumber, logCid(e), Number(e.args.sequence)]), [[3, A, 1], [3, B, 2]]);
  assert.deepEqual((await second.keysOf(ENCLAVE, 0, 10)).keys, [K1]);
  const state = await second.getState(ENCLAVE, K1);
  assert.equal(cidOfPointer(state.kind, ethers.utils.arrayify(state.digest)), B);
  second.applyCommit(ENCLAVE, K1, C, 2);
  assert.equal(Number(await second.commitSeq()), 3);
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
