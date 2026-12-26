// A run's saves against pox-smart-contract-litvm spec/session-commits.json at
// SOURCE_COMMIT (test/helpers/litvmCheckout.js; the file skips where neither a
// local copy nor a checkout holds the commit): the record (its digests, its
// form, its signature over the digest the enclave computes), both envelopes
// of steps (the layout byte for byte), the state objects' CIDs
// (objects.cid), the reads (reads.cases), the idempotency numbers
// (idempotency.cases), the declared counts (faults.declared and
// faults.declaredCase, the text of gas-table.json declared.text), the text
// of the 257th save (faults.commitLimitText), the bound (faults.bound, both
// cases), and the queue: two saves of one key in flight,
// a save made while a step is in hand leaving in its envelope and one made
// while none is in a save envelope of its own, a step that ends under 61
// counting none of its saves, the module closed before a result, a save asked
// inside the mutate of another refused, a closed module refusing at once a
// save that waits for its turn or its mutate. The records
// are signed with the fixture's ESR wallet for its chain, registry and order;
// the registry is esr_local's MemContract, the store its MemSwift, and the
// outputs the securelock's ECH2 objects under Kb (test/helpers/securelock_app.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const { ethers } = require('ethers');
const { SRC, freshModules, p384KeyPair, StubApp } = require('./helpers/securelock_app');
const { notHeld, specJson } = require('./helpers/litvmCheckout');

const FIXTURE = specJson('session-commits.json');
const GAS = specJson('gas-table.json');
const HANDOVER = specJson('handover.json');
if (FIXTURE === null || GAS === null || HANDOVER === null) {
  test('a run\'s saves against spec/session-commits.json', { skip: notHeld() }, () => {});
  return;
}
const { commitDigest, previousDigest } = require(path.join(SRC, 'esr_digest.js'));
const answered = require(path.join(SRC, 'answered.js'));
const BUCKET = 'ecld-local';
const CALLER = FIXTURE.steps.withCommits.envelope.esr.commits[0].callerUsed;
const WALLET = new ethers.Wallet(FIXTURE.esr.enclaveWalletPrivateKey);
const IDENTITY = Buffer.from('session-commits test identity');
const ON = { chainId: FIXTURE.chainId, registry: FIXTURE.registry, orderId: FIXTURE.orderId };
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const increment = (s) => ({ n: ((s || {}).n || 0) + 1 });

// The modules fresh, the ESR wallet the fixture's, the registry a MemContract
// of the fixture's chain and registry (the module reads it through its
// provider), the store a MemSwift, and run(options) configuring a run of the
// fixture's order over them, its outputs put by the app; where `land` the
// records of each output land at the app's put as the trustedzone and the
// PoX land them.
function setup({ session = true } = {}) {
  const mods = freshModules();
  const { ecldState, esrLocal } = mods;
  const esrWallet = require(path.join(SRC, 'esr_wallet.js'));
  esrWallet._deriveWalletPrivateKey = () => WALLET.privateKey;
  esrWallet.deriveWalletAddress = () => WALLET.address;
  const swift = new esrLocal.MemSwift(null);
  const contract = new esrLocal.MemContract(null, { chainId: ON.chainId, registry: ON.registry });
  let landing = true;
  const land = async (text) => {
    if (!landing) return;
    for (const landed of await esrLocal.landEnvelope(swift, BUCKET, contract, ON.orderId, text)) assert.equal(landed, true);
  };
  const app = new StubApp({ swift, bucket: BUCKET, orderId: ON.orderId, challenge: 'k7p2x9qv4m1zr8t3hw6n', caller: CALLER, securelock: p384KeyPair(), land });
  const run = ({ land: lands = true, ...options } = {}) => {
    landing = lands;
    ecldState.configure({
      identityPriv: IDENTITY, swiftStreamService: swift, bucket: BUCKET, contractAddress: ON.registry, provider: contract.provider,
      caller: CALLER, chainId: ON.chainId, orderId: ON.orderId, session, putOutput: (text) => app.putOutput(text),
      answer: (call, what) => answered.untilAnswered(call, what, { wait: async () => {} }),
      ...options,
    });
    return new ecldState.StateRegistry();
  };
  const session_ = new mods.sessionExec.SecureLockSession(app, { orderId: ON.orderId, closeAfterSeconds: 3600, maxMessages: 256 });
  return { ...mods, swift, contract, app, run, session: session_ };
}

// The opened text of each session.output.<n> the app put, in order.
async function outputs(app) {
  const texts = [];
  for (let n = 0; n < app.outputs; n += 1) texts.push(await app.opened(`session.output.${n}.securelock`));
  return texts;
}

const RECORD_FORM = {
  enclave: /^0x[0-9a-f]{40}$/,
  keyHash: /^0x[0-9a-f]{64}$/,
  signature: /^0x[0-9a-f]{128}(1b|1c)$/,
  callerUsed: /^(|0x[0-9a-f]{40})$/,
};
const HALF_ORDER = BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0');

// `record` of the module holds to record.form and its signature recovers the
// ESR wallet over the digest of the fixture's chain, registry and order.
function assertRecord(record) {
  assert.deepEqual(Object.keys(record), FIXTURE.record.fields);
  for (const [member, form] of Object.entries(RECORD_FORM)) assert.match(record[member], form, member);
  assert.ok(Number.isSafeInteger(record.expectedVersion) && record.expectedVersion >= 0);
  assert.equal(record.previous === '', record.expectedVersion === 0);
  assert.equal(typeof record.owned, 'boolean');
  assert.ok(BigInt(`0x${record.signature.slice(66, 130)}`) <= HALF_ORDER, 'its s in the lower half');
  const digest = commitDigest({ ...ON, ...record });
  assert.equal(ethers.utils.verifyMessage(ethers.utils.arrayify(digest), record.signature), WALLET.address);
}

test('record: the digests of record.digests and the signatures of steps.withCommits, as the enclave computes and signs them', async () => {
  const records = FIXTURE.steps.withCommits.envelope.esr.commits;
  for (const [i, record] of records.entries()) {
    const digest = commitDigest({ ...ON, ...record });
    assert.equal(digest, FIXTURE.record.digests[i].commitDigest);
    assert.equal(ethers.utils.hexlify(previousDigest(record.previous)), FIXTURE.record.digests[i].previousDigest);
    assert.equal(await WALLET.signMessage(ethers.utils.arrayify(digest)), record.signature);
    assert.deepEqual(Object.keys(record), FIXTURE.record.fields);
    assertRecord(record);
  }
});

test('steps: the envelopes of withCommits and withoutCommits byte for byte, and a step\'s envelope through its output', async () => {
  const { ecldState, app, run, session } = setup();
  const withCommits = FIXTURE.steps.withCommits;
  const objects = new Map(Object.entries(withCommits.envelope.esr.objects));
  run();
  assert.equal(ecldState.envelopeText(withCommits.envelope.ack, withCommits.envelope.code, withCommits.envelope.data,
    withCommits.envelope.esr.commits, objects), withCommits.envelopeJson);
  assert.equal(ecldState.envelopeBytes(withCommits.envelope.ack, withCommits.envelope.code, withCommits.envelope.data,
    withCommits.envelope.esr.commits, objects), Buffer.byteLength(withCommits.envelopeJson));
  for (const object of withCommits.stateObjects) {
    const cid = object.name.slice('state.'.length, -'.enc'.length);
    assert.equal(Buffer.from(objects.get(cid), 'base64').toString('utf8'), object.text);
    assert.equal(ecldState.unixfsCid(Buffer.from(object.text, 'utf8')), cid);
  }
  const withoutCommits = FIXTURE.steps.withoutCommits;
  ecldState.beginStep(withoutCommits.envelope.ack);
  await session.emit(withoutCommits.envelope.ack, withoutCommits.envelope.code, withoutCommits.envelope.data);
  assert.deepEqual(await outputs(app), [withoutCommits.envelopeJson]);
});

test('a step\'s saves leave in its envelope alone, in the order made: nothing of them in the store before it, its objects under their CIDs', async () => {
  const { ecldState, app, run, session, contract } = setup();
  const registry = run({ land: false });
  ecldState.beginStep(3);
  await registry.commit('balance', increment);
  await registry.commit('audit', () => ({ entry: 1 }));
  await registry.commit('balance', increment);
  assert.deepEqual(await app.names(), [], 'no object of a save before the step\'s output');
  await session.emit(3, 0, 'balance updated');
  assert.deepEqual(await app.names(), ['session.output.0.securelock'], 'a record and its object leave in the envelope alone');
  const text = (await outputs(app))[0];
  const envelope = JSON.parse(text);
  assert.deepEqual(Object.keys(envelope), ['ack', 'code', 'data', 'esr']);
  assert.deepEqual(Object.keys(envelope.esr), ['wallet', 'commits', 'objects']);
  assert.deepEqual([envelope.ack, envelope.code, envelope.data, envelope.esr.wallet], [3, 0, 'balance updated', FIXTURE.esr.wallet]);
  const records = envelope.esr.commits;
  records.forEach(assertRecord);
  assert.deepEqual(records.map((r) => [r.keyHash, r.expectedVersion]), [[ethers.utils.id('balance'), 0], [ethers.utils.id('audit'), 0], [ethers.utils.id('balance'), 1]]);
  assert.equal(records[2].previous, records[0].cid);
  assert.deepEqual(records.map((r) => [r.callerUsed, r.owned]), Array(3).fill([CALLER, true]));
  assert.deepEqual(Object.keys(envelope.esr.objects), records.map((r) => r.cid));
  for (const r of records) assert.equal(ecldState.unixfsCid(Buffer.from(envelope.esr.objects[r.cid], 'base64')), r.cid);
  assert.equal(ecldState.envelopeBytes(3, 0, 'balance updated', records, new Map(Object.entries(envelope.esr.objects))), Buffer.byteLength(text));
  // The registry takes the records in their order for the order they were signed for.
  for (const r of records) assert.equal(contract.land(ON.orderId, r), true);
});

test('a save made while no step is in hand leaves at once in a save envelope: ack 0 on a plain task, -1 on a session, code 0, data empty', async () => {
  for (const [session, ack] of [[false, 0], [true, -1]]) {
    const { app, run } = setup({ session });
    const registry = run({ land: false });
    await registry.commit('counter', increment);
    assert.equal(app.outputs, 1);
    await registry.commit('counter', increment);
    const envelopes = (await outputs(app)).map((text) => JSON.parse(text));
    assert.deepEqual(envelopes.map((e) => [e.ack, e.code, e.data, e.esr.commits.length]), [[ack, 0, '', 1], [ack, 0, '', 1]]);
    assert.deepEqual(envelopes.map((e) => e.esr.commits[0].expectedVersion), [0, 1]);
    assert.equal(envelopes[1].esr.commits[0].previous, envelopes[0].esr.commits[0].cid);
  }
});

test('two saves of one key in flight: the second is made on the first, its mutate called again on the first\'s state', async () => {
  const { ecldState, app, run, contract } = setup({ session: false });
  const registry = run();
  const calls = [];
  const counted = (s) => { calls.push(s.n || 0); return increment(s); };
  const [a, b] = await Promise.all([registry.commit('lock', counted), registry.commit('lock', counted)]);
  assert.deepEqual([a, b], [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(calls, [0, 0, 1], 'the second save\'s mutate on the state read before its turn, then on the first\'s');
  const records = (await outputs(app)).map((text) => JSON.parse(text).esr.commits[0]);
  assert.deepEqual(records.map((r) => [r.expectedVersion, r.previous]), [[0, ''], [1, records[0].cid]]);
  assert.equal(Number(await contract.getVersion(WALLET.address, ethers.utils.id('lock'))), 2);
  assert.equal(await registry.getNonce('lock'), 2);
  assert.equal(await ecldState.esrNonce('lock'), 2);
});

test('a save asked inside a mutate, of the same key or of another, at the mutate\'s first call and at its second: refused to the program before anything is signed', async () => {
  for (const inner of ['lock', 'other']) {
    const { ecldState, app, run } = setup({ session: false });
    const registry = run({ land: false });
    const nested = (e) => e instanceof ecldState.StateNestedError && e.message === ecldState.NESTED_TEXT;
    // At its first call.
    await assert.rejects(registry.commit('lock', async (s) => { await registry.commit(inner, increment); return increment(s); }), nested, `${inner}: first call`);
    assert.equal(app.outputs, 0, `${inner}: nothing signed`);
    // At its second, in its save's turn after a save of the key in flight.
    let calls = 0;
    const second = async (s) => {
      calls += 1;
      if (calls === 2) await registry.commit(inner, increment);
      return increment(s);
    };
    const [first, refused] = await Promise.allSettled([registry.commit('lock', increment), registry.commit('lock', second)]);
    assert.deepEqual([first.status, first.value], ['fulfilled', { n: 1 }]);
    assert.equal(refused.status, 'rejected');
    assert.ok(nested(refused.reason), `${inner}: second call`);
    assert.equal(calls, 2);
    assert.equal(app.outputs, 1, `${inner}: the save beside it alone signed`);
    assert.equal(await registry.getNonce('lock'), 1);
  }
});

test('a mutate that catches the refusal of a save asked inside it: the save whose mutate asked is made with what that mutate gives', async () => {
  const { ecldState, app, run } = setup({ session: false });
  const registry = run({ land: false });
  let caught = null;
  const made = await registry.commit('lock', async () => {
    try {
      await registry.commit('lock', increment);
    } catch (e) {
      caught = e;
    }
    return { n: 7 };
  });
  assert.deepEqual(made, { n: 7 });
  assert.ok(caught instanceof ecldState.StateNestedError);
  assert.equal(app.outputs, 1);
  const [record] = JSON.parse((await outputs(app))[0]).esr.commits;
  assert.deepEqual([record.keyHash, record.expectedVersion], [ethers.utils.id('lock'), 0]);
  // A save asked after the mutate returned is made.
  assert.deepEqual(await registry.commit('lock', increment), { n: 8 });
});

test('objects.cid: the pointer each case\'s bytes give, the CID a save of them signs', () => {
  const { ecldState } = setup();
  const { cidPointer } = require(path.join(SRC, 'esr_pointer.js'));
  for (const c of FIXTURE.objects.cid.cases) {
    // The bytes the rule names as a text, else c.bytes bytes 0x61.
    const named = /the bytes "([^"]*)"/.exec(c.rule);
    const bytes = named === null ? Buffer.alloc(c.bytes, 0x61) : Buffer.from(named[1], 'utf8');
    assert.equal(bytes.length, c.bytes, c.name);
    assert.equal(ecldState.unixfsCid(bytes), c.pointer, c.name);
    assert.equal(cidPointer(c.pointer).kind, c.pointerKind, c.name);
    assert.equal(c.record.cid === c.pointer, c.taken, c.name);
  }
});

// The pointers of the reads' cases: X the answer the run has seen at version
// 4, B1 and B2 its own saves at 5 and 6, A1 and A3 other orders' saves.
const READ_POINTERS = {
  'the-answer-seen': 'X',
  'its-first-save-landed': 'B1',
  'its-second-save-landed': 'B2',
  'another-order-at-its-version': 'A1',
  'above-its-saves': 'A3',
  'a-replica-behind': 'X',
};

// getState's answer of `version` at the pointer of `cid`.
function stateAnswer(version, cid) {
  const { cidPointer } = require(path.join(SRC, 'esr_pointer.js'));
  const { kind, digest } = cidPointer(cid);
  const values = [kind, ethers.utils.hexlify(digest), ethers.BigNumber.from(version), ethers.BigNumber.from(1)];
  return Object.assign(values, { kind: values[0], digest: values[1], version: values[2], committedBlock: values[3] });
}

test('reads.cases: what the program gets for each answer of getState, and the save made on what it got', async () => {
  assert.deepEqual(FIXTURE.reads.cases.map((c) => c.name).sort(), Object.keys(READ_POINTERS).sort());
  for (const c of FIXTURE.reads.cases) {
    const { app, contract, run } = setup({ session: false });
    // The key saved four times, the fourth X, and two other orders' states
    // A1 and A3, all landed.
    let registry = run();
    for (let i = 0; i < 4; i += 1) await registry.commit('read', increment);
    await registry.commit('other', () => ({ from: 'A1' }));
    await registry.commit('other', () => ({ from: 'A3' }));
    const saved = (await outputs(app)).map((text) => JSON.parse(text).esr.commits[0].cid);
    const cids = { X: saved[3], A1: saved[4], A3: saved[5] };
    // A run of its own reads (4, X) and saves B1 and B2, which do not land.
    registry = run({ land: false });
    assert.deepEqual(await registry.get('read'), { n: 4 });
    await registry.commit('read', increment);
    await registry.commit('read', increment);
    [cids.B1, cids.B2] = (await outputs(app)).slice(6).map((text) => JSON.parse(text).esr.commits[0].cid);
    const answers = c.reading === 'asked again'
      ? [stateAnswer(c.answer.version, cids.X), stateAnswer(4, cids.X)]
      : [stateAnswer(c.answer.version, cids[READ_POINTERS[c.name]])];
    let asked = 0;
    contract.getState = async () => answers[Math.min(asked++, answers.length - 1)];
    const got = await registry.get('read');
    if (c.reading === 'the registry\'s state') {
      assert.deepEqual(got, { from: READ_POINTERS[c.name] }, c.name);
      // A save made on that state is signed over its pointer.
      const before = app.outputs;
      await registry.commit('read', (s) => ({ ...s, again: true }));
      const record = JSON.parse((await outputs(app))[before]).esr.commits[0];
      assert.deepEqual([record.expectedVersion, record.previous], [c.answer.version, cids[READ_POINTERS[c.name]]], c.name);
    } else {
      assert.deepEqual(got, { n: 6 }, c.name);
      assert.equal(asked, c.reading === 'asked again' ? 2 : 1, c.name);
    }
  }
});

test('idempotency.cases: numbers against a key at version 5, the save signed for the next alone, 36 over the text for every other', async () => {
  const exec = require(path.join(SRC, 'etny_exec.js'));
  for (const c of FIXTURE.idempotency.cases) {
    const { ecldState, app, run } = setup({ session: false });
    let registry = run();
    for (let i = 0; i < FIXTURE.idempotency.version; i += 1) await registry.commit('idem', increment);
    registry = run({ land: false });
    assert.equal(await registry.getNonce('idem'), FIXTURE.idempotency.version);
    const before = app.outputs;
    if (c.answer === 'signed') {
      await registry.commit('idem', increment, { nonce: c.number });
      assert.equal(JSON.parse((await outputs(app))[before]).esr.commits[0].expectedVersion, c.expectedVersion);
      continue;
    }
    let refused = null;
    await registry.commit('idem', increment, { nonce: c.number }).catch((e) => { refused = e; });
    assert.ok(refused instanceof ecldState.StateNonceError, String(c.number));
    assert.equal(refused.message, c.text);
    assert.equal(sha256(refused.message), c.textSha256);
    assert.equal(FIXTURE.idempotency.text.replace('<n>', c.number).replace('<next>', FIXTURE.idempotency.version + 1), c.text);
    assert.equal(app.outputs, before, 'nothing signed');
    assert.deepEqual(await exec.programEnd(() => { throw refused; }), [c.answer, c.text]);
  }
});

test('faults.declared through gas-table.json declared.cases: the save past the declared counts refused, 34 over declared.text', async () => {
  const exec = require(path.join(SRC, 'etny_exec.js'));
  assert.equal(FIXTURE.faults.declaredCase.answer, 34);
  for (const c of GAS.declared.cases) {
    const { ecldState, app, run, session } = setup({ session: c.session });
    // Each key of the case's records at the lowest version it is saved on.
    const names = new Map();
    for (const record of c.steps.flat()) {
      if (!names.has(record.keyHash)) names.set(record.keyHash, { name: `gas ${names.size}`, version: record.expectedVersion });
    }
    let registry = run();
    for (const { name, version } of names.values()) for (let i = 0; i < version; i += 1) await registry.commit(name, increment);
    registry = run({ land: false, declared: c.declared });
    const outputsBefore = app.outputs;
    let refused = null;
    for (const [s, step] of c.steps.entries()) {
      if (c.session) ecldState.beginStep(s);
      for (const record of step) {
        if (refused !== null) break;
        await registry.commit(names.get(record.keyHash).name, increment).catch((e) => { refused = e; });
      }
      if (c.session) await session.emit(s, refused === null ? 0 : 34, refused === null ? 'saved' : refused.message);
    }
    if (!c.endsUnder34) {
      assert.equal(refused, null, c.name);
      continue;
    }
    assert.ok(refused instanceof ecldState.StateDeclaredError, c.name);
    assert.equal(refused.message, c.text, c.name);
    assert.equal(`0x${sha256(refused.message)}`, c.textSha256, c.name);
    assert.deepEqual(await exec.programEnd(() => { throw refused; }), [34, c.text]);
    if (c.session) {
      // The steps before carry their records; the refused save is not signed.
      const steps = (await outputs(app)).slice(outputsBefore).map((text) => JSON.parse(text));
      assert.deepEqual(steps.map((e) => [e.code, e.esr.commits.length]), [...Array(c.steps.length - 1).fill([0, 1]), [34, 0]], c.name);
    }
  }
  // The text's numbers: n and m the saves with the refused one and the first
  // saves of a key among them, c and k the declared counts.
  const fill = (n, m, cc, k) => GAS.declared.text.replace('<n>', n).replace('<m>', m).replace('<c>', cc).replace('<k>', k);
  const { ecldState } = setup();
  assert.equal(ecldState.DECLARED_TEXT(4, 1, 3, 1), fill(4, 1, 3, 1));
  const listed = FIXTURE.faults.declaredCase;
  assert.equal(ecldState.DECLARED_TEXT(listed.text.n, listed.text.m, listed.text.c, listed.text.k), fill(listed.text.n, listed.text.m, listed.text.c, listed.text.k));
});

test('faults.bound: a plain task\'s save whose envelope is 8,388,607 bytes signed, one of 8,388,611 refused with 61 over texts.tooLarge', async () => {
  const exec = require(path.join(SRC, 'etny_exec.js'));
  // The bytes of a state object of key "bound" around its data.
  const probe = setup({ session: false });
  await probe.run({ land: false }).commit('bound', () => '');
  const overhead = Buffer.from(Object.values(JSON.parse((await outputs(probe.app))[0]).esr.objects)[0], 'base64').length;
  for (const c of FIXTURE.faults.bound.cases) {
    const { ecldState, app, run } = setup({ session: false });
    const registry = run({ land: false });
    const data = 'a'.repeat(c.stateBytes - overhead);
    if (c.answer === 'signed') {
      await registry.commit('bound', () => data);
      const text = (await outputs(app))[0];
      assert.equal(Buffer.byteLength(text), c.envelopeBytes);
      const envelope = JSON.parse(text);
      assert.deepEqual([envelope.ack, envelope.code, envelope.data], [0, 0, '']);
      assert.equal(Buffer.from(Object.values(envelope.esr.objects)[0], 'base64').length, c.stateBytes);
      assert.match(envelope.esr.commits[0].cid, /^bafybei/);
      continue;
    }
    let refused = null;
    await registry.commit('bound', () => data).catch((e) => { refused = e; });
    assert.ok(refused instanceof ecldState.StateBoundError);
    assert.equal(refused.message, HANDOVER.texts.tooLarge.text);
    assert.equal(app.outputs, 0, 'nothing signed');
    assert.equal(c.answer, 61);
    assert.deepEqual(await exec.programEnd(() => { throw refused; }), [61, HANDOVER.texts.tooLarge.text]);
  }
});

test('a step that ends under 61 hands over its ack, 61 and texts.tooLarge with no record and no object, none of its saves counted', async () => {
  const { ecldState, app, run, session } = setup();
  const registry = run({ land: false, declared: { commits: 1, newKeys: 1 } });
  ecldState.beginStep(0);
  await registry.commit('k', increment);
  await session.emit(0, 61, 'the refusal');
  const tooLarge = HANDOVER.texts.tooLarge.text;
  const empty = `{"ack":0,"code":61,"data":${JSON.stringify(tooLarge)},"esr":{"wallet":"${FIXTURE.esr.wallet}","commits":[],"objects":{}}}`;
  assert.deepEqual(await outputs(app), [empty]);
  // The run's count, the declared counts and the key's version are those before the step.
  assert.equal(await registry.getNonce('k'), 0);
  ecldState.beginStep(1);
  await registry.commit('k', increment);
  // A step whose envelope with its data passes the bound ends the same way.
  await session.emit(1, 0, 'x'.repeat(ecldState.BACK_MAX_BYTES));
  assert.equal((await outputs(app))[1], empty.replace('"ack":0', '"ack":1'));
  ecldState.beginStep(2);
  await registry.commit('k', increment);
  await session.emit(2, 0, 'saved');
  const record = JSON.parse((await outputs(app))[2]).esr.commits[0];
  assert.deepEqual([record.expectedVersion, record.previous], [0, '']);
});

test('a program that handles a refused save goes on: its step\'s earlier saves stand in its envelope', async () => {
  const { ecldState, app, run, session } = setup();
  const registry = run({ land: false });
  ecldState.beginStep(0);
  await registry.commit('small', increment);
  await assert.rejects(registry.commit('huge', () => 'x'.repeat(ecldState.BACK_MAX_BYTES)), ecldState.StateBoundError);
  await session.emit(0, 0, 'handled');
  const envelope = JSON.parse((await outputs(app))[0]);
  assert.deepEqual([envelope.code, envelope.data, envelope.esr.commits.map((r) => r.keyHash)], [0, 'handled', [ethers.utils.id('small')]]);
});

test('a dropped step leaves nothing and counts none of its saves; a closed module signs no save, configure opens the next run', async () => {
  const { ecldState, app, run } = setup();
  const registry = run({ land: false });
  ecldState.beginStep(0);
  await registry.commit('k', increment);
  ecldState.discardStep();
  assert.equal(app.outputs, 0);
  assert.equal(await registry.getNonce('k'), 0);
  ecldState.closeCommits();
  await assert.rejects(registry.commit('k', increment), (e) => e instanceof ecldState.StatePermissionError && /signs no further save/.test(e.message));
  assert.equal(app.outputs, 0);
  await run({ land: false }).commit('k', increment);
  assert.equal(app.outputs, 1);
});

test('a session step that saves and ends under 61, and one the transfer control drops: the next ecld.result names no entry of their saves and names the entry that stood before them', async () => {
  const { ecldState, run, session } = setup();
  const exec = require(path.join(SRC, 'etny_exec.js'));
  const registry = run();
  const entries = () => JSON.parse(exec.sessionBaseScope().ecld.result('next').text).esr.entries.map((e) => [e.key, e.version, e.cid, e.state]);
  ecldState.beginStep(0);
  await registry.commit('k', increment);
  await session.emit(0, 0, 'saved');
  const before = entries();
  assert.deepEqual(before.map(([key, version, , state]) => [key, version, state]), [['k', 1, { n: 1 }]]);
  // A step whose saves end under 61: a save of the key and a key's first.
  ecldState.beginStep(1);
  await registry.commit('k', increment);
  await registry.commit('fresh', increment);
  assert.deepEqual(entries().map(([key, version]) => [key, version]), [['k', 2], ['fresh', 1]]);
  await session.emit(1, 61, 'the refusal');
  assert.deepEqual(entries(), before);
  // A step the transfer control drops.
  ecldState.beginStep(2);
  await registry.commit('k', increment);
  await registry.commit('fresh', increment);
  ecldState.discardStep();
  assert.deepEqual(entries(), before);
});

test('before a result the queue is empty, every save envelope taken, the module closed', async () => {
  const { ecldState, app, run } = setup({ session: false });
  const registry = run({ land: false });
  const pending = registry.commit('k', increment);
  const { tampered } = await ecldState.finish();
  assert.equal(tampered, false);
  assert.equal(app.outputs, 1, 'the save in the queue left before finish answered');
  await pending;
  await assert.rejects(registry.commit('k', increment), ecldState.StatePermissionError);
});

test('a closed module refuses at once a save whose mutate never returns and the save queued behind it; finish then waits for the save envelopes\' puts alone', async () => {
  const { ecldState, app, run } = setup();
  const registry = run({ land: false });
  const closed = (e) => e instanceof ecldState.StatePermissionError && e.message === 'the run ended; the state registry signs no further save';
  await registry.commit('before', increment);
  let release = null;
  const put = app.putOutput.bind(app);
  app.putOutput = (text) => new Promise((resolve) => { release = () => resolve(put(text)); });
  const leaving = registry.commit('leaving', increment);
  await new Promise((r) => setImmediate(r));
  assert.equal(typeof release, 'function', 'a save envelope on its way to the store');
  const stuck = registry.commit('stuck', () => new Promise(() => {}));
  const queued = registry.commit('queued', increment);
  ecldState.closeCommits();
  await assert.rejects(stuck, closed);
  await assert.rejects(queued, closed);
  let finished = false;
  const finishing = ecldState.finish().then((r) => { finished = true; return r; });
  await new Promise((r) => setImmediate(r));
  assert.equal(finished, false, 'finish waits for the put in flight');
  release();
  assert.deepEqual(await finishing, { tampered: false });
  await leaving;
  assert.deepEqual((await outputs(app)).map((text) => JSON.parse(text).esr.commits.map((r) => r.keyHash)), [[ethers.utils.id('before')], [ethers.utils.id('leaving')]]);
});

test('a record whose callerUsed is not the attested caller is restamped with the attested one: its step ends under 35, a save envelope marks the run', async () => {
  const { ecldState, TaskStatus, app, run, session } = setup();
  // The records stamped with a caller that is not the one the run attests.
  const registry = run({ land: false, caller: '0x' + 'ee'.repeat(20), attested: () => CALLER });
  ecldState.beginStep(0);
  await registry.commit('forged', increment);
  await session.emit(0, 0, 'x');
  const envelope = JSON.parse((await outputs(app))[0]);
  assert.equal(envelope.code, TaskStatus.SECURITY_VIOLATION);
  assert.equal(envelope.data, ecldState.FORGED_CALLER_TEXT);
  assert.equal(envelope.esr.commits[0].callerUsed, CALLER);
  await registry.commit('forged', increment);
  assert.equal(JSON.parse((await outputs(app))[1]).esr.commits[0].callerUsed, CALLER);
  assert.equal((await ecldState.finish()).tampered, true);
});

test('the refusals in their order: the closed module, the number, the 257th save (38 over faults.commitLimitText), the declared counts, the bound', async () => {
  const exec = require(path.join(SRC, 'etny_exec.js'));
  const { ecldState, run } = setup({ session: false });
  let registry = run({ land: false });
  for (let i = 0; i < ecldState.MAX_COMMITS_PER_TASK; i += 1) await registry.commit(`many ${i % 2}`, increment);
  // The number before the 257th save.
  await assert.rejects(registry.commit('many 0', increment, { nonce: 1 }), ecldState.StateNonceError);
  // The 257th save before the declared counts.
  let refused = null;
  await registry.commit('many 0', increment).catch((e) => { refused = e; });
  assert.ok(refused instanceof ecldState.StateLimitError);
  const [code, text] = await exec.programEnd(() => { throw refused; });
  assert.deepEqual([code, text], [38, FIXTURE.faults.commitLimitText]);
  // The declared counts before the bound.
  registry = run({ land: false, declared: { commits: 0, newKeys: 0 } });
  await assert.rejects(registry.commit('k', () => 'x'.repeat(ecldState.BACK_MAX_BYTES)), ecldState.StateDeclaredError);
  // The closed module before every other.
  ecldState.closeCommits();
  await assert.rejects(registry.commit('k', increment, { nonce: 9 }), ecldState.StatePermissionError);
});

test('a session step without a state registry carries wallet null and empty lists', async () => {
  const { sessionExec, ecldState, esrLocal } = freshModules();
  const swift = new esrLocal.MemSwift(null);
  const app = new StubApp({ swift, bucket: BUCKET, orderId: 7, challenge: 'c', caller: null, securelock: p384KeyPair() });
  const session = new sessionExec.SecureLockSession(app, { orderId: 7, closeAfterSeconds: 0, maxMessages: 256 });
  ecldState.beginStep(0);
  await session.emit(0, 0, 'plain');
  assert.equal(await app.opened('session.output.0.securelock'), '{"ack":0,"code":0,"data":"plain","esr":{"wallet":null,"commits":[],"objects":{}}}');
  assert.deepEqual(await app.names(), ['session.output.0.securelock']);
});
