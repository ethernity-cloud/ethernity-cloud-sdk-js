// The transfer control in the nodenithy securelock's session executor: a
// transfer on session.control mid-step stops the step, puts no output and no
// result, drops the step's records and closes the registry, so a save the cut
// handler asks for afterwards is refused; a transfer between inputs, and one
// while a save envelope is being put, does the same; a close after a finished
// step serves the input behind it and keeps the summary result, each step's
// record in its output's envelope, and closes the registry; a handler hung
// past the close point gets its 33 with its step's record and signs nothing
// more; a control that does not open under Kf is ignored; a save of the first
// run, no step in hand, leaves at once in a save envelope of ack -1, also
// where the session then fails. The session marks the program's start once,
// before the payload's first run and before session.ready, with the
// securelock's own markStart; a clock that is not in the store ends it as a
// payload that fails to load. Every object between the enclaves is an ECH2
// object of the hand-over (test/helpers/securelock_app.js). The chain and the
// bucket are esr_local's stand-ins, the clock node:test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const { SRC, clockText, freshModules, p384KeyPair, StubApp, settle } = require('./helpers/securelock_app');
const SUITE2 = require(path.join(SRC, 'suite2_handover.js'));

const BUCKET = 'ecld-local';
const CALLER = '0x5d4e1b3cf4ad01a7c7a9c1f6a2d4e8b9c0f1a2b3';
const ORDER_ID = 4101;
const CHALLENGE = 'k7p2x9qv4m1zr8t3hw6n';

// A session payload: the handler commits once per input and, on 'slow',
// holds the step for five seconds.
const PAYLOAD = `
ecld.onInput = async (data) => {
  await ecld.state.commit('counter', (s) => ({ n: ((s || {}).n || 0) + 1 }));
  if (data === 'slow') await new Promise((r) => setTimeout(r, 5000));
  return 'done ' + data;
};
'context'`;

// A handler that commits only after the given wait.
const lateCommitPayload = (waitMs) => `
ecld.onInput = async (data) => {
  await new Promise((r) => setTimeout(r, ${waitMs}));
  await ecld.state.commit('counter', (s) => ({ n: ((s || {}).n || 0) + 1 }));
  return 'late ' + data;
};
'context'`;

// A payload that commits while its context is created, then fails.
const FAILING_BOOT_PAYLOAD = `
(async () => {
  await ecld.state.commit('boot', () => ({ ready: true }));
  throw new Error('boot failed');
})()`;

// A payload that commits while its context is created and defines a handler.
const COMMITTING_BOOT_PAYLOAD = `
ecld.onInput = async (data) => 'done ' + data;
(async () => { await ecld.state.commit('boot', () => ({ ready: true })); })()`;

// The session's config as the securelock read it (s2.readConfigPlaintext)
// and, unless `clock` is false, the trustedzone's clock staged under Kf,
// which the securelock's mark echoes before the payload's first run.
// run(payload) is the session's run of `payload` with an empty input.
async function setup(t, { maxMessages = 256, closeAfterSeconds = 3600, clock = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const mods = freshModules();
  const { ecldState, esrLocal } = mods;
  let app = null;
  const { swift, contract, land } = esrLocal.install(ecldState, {
    caller: CALLER, filePrefix: null, orderId: ORDER_ID, run: { session: true, putOutput: (text) => app.putOutput(text) },
  });
  app = new StubApp({
    swift, bucket: BUCKET, orderId: ORDER_ID, challenge: CHALLENGE, caller: CALLER,
    trustedzone: p384KeyPair(), securelock: p384KeyPair(), land,
  });
  const config = { orderId: ORDER_ID, closeAfterSeconds, maxMessages };
  if (clock) await app.stageClock();
  const run = (payload) => mods.sessionExec.runSession(app, config, payload, '');
  return { ...mods, swift, contract, app, run };
}

const outputs = (names) => names.filter((n) => /^session\.output\.\d+\.securelock$/.test(n));
const stateObjects = (names) => names.filter((n) => n.startsWith('state.'));
const landedSaves = async (contract) => Number(await contract.commitSeq());

async function ticks(t, n, ms = 2000) {
  for (let i = 0; i < n; i += 1) {
    t.mock.timers.tick(ms);
    await settle();
  }
}

async function assertClosed(ecldState) {
  await assert.rejects(new ecldState.StateRegistry().commit('counter', () => ({ n: 0 })), ecldState.StatePermissionError);
}

test('a transfer staged mid-step stops the step: no output, no result, the step\'s records dropped, the registry closed', async (t) => {
  const { ecldState, sessionExec, app, contract, run } = await setup(t);
  await app.stageFromTrustedzone('slow', 'session.input.0');
  const result = run(PAYLOAD);
  await settle();
  let names = await app.names();
  assert.ok(names.includes('session.ready.securelock'));
  assert.deepEqual(outputs(names), [], 'the step\'s record waits for its envelope');
  await app.stageFromTrustedzone('transfer', 'session.control');
  await ticks(t, 1);
  assert.equal(await result, sessionExec.TRANSFERRED);
  names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(stateObjects(names), []);
  assert.equal(await landedSaves(contract), 0);
  await assertClosed(ecldState);
  // The securelock's back objects are its mark and session.ready alone.
  assert.deepEqual(names.filter((n) => n.startsWith('run.') || n.startsWith('session.ready') || n.startsWith('result')), ['run.started.securelock', 'session.ready.securelock']);
});

test('the session marks its start once, before the payload\'s first run and before session.ready: the clock\'s bytes under Kb at counter 0', async (t) => {
  const { app, run } = await setup(t, { maxMessages: 1 });
  await app.stageFromTrustedzone('fast', 'session.input.0');
  const puts = [];
  const put = app.swiftStreamService.putFileContent.bind(app.swiftStreamService);
  app.swiftStreamService.putFileContent = async (bucket, name, prefix, data) => {
    puts.push(name);
    return put(bucket, name, prefix, data);
  };
  globalThis.ecldTestEvents = puts;
  try {
    const [code] = await run(`ecldTestEvents.push('program'); ${PAYLOAD}`);
    assert.equal(code, 0);
  } finally {
    delete globalThis.ecldTestEvents;
  }
  assert.deepEqual(puts.slice(0, 3), ['run.started.securelock', 'program', 'session.ready.securelock']);
  assert.equal(puts.filter((n) => n === 'run.started.securelock').length, 1);
  const bytes = await app.swiftStreamService.getFileContentBytes(BUCKET, 'run.started.securelock');
  const mark = SUITE2.readObject(bytes, { key: app.kb, direction: SUITE2.BACK, name: 'run.started.securelock', last: null });
  assert.deepEqual([mark.counter, mark.plaintext.toString('utf8')], [0n, clockText(ORDER_ID)]);
  // session.ready is the compact {"ready":true,"handler":true}.
  assert.equal(await app.opened('session.ready.securelock'), '{"ready":true,"handler":true}');
});

test('a session whose clock is not in the store ends as a payload that fails to load: code 20 over INVALID CLOCK SIGNATURE, nothing run, no mark and no session.ready', async (t) => {
  const { app, run } = await setup(t, { clock: false });
  await app.stageFromTrustedzone('fast', 'session.input.0');
  const [code, message] = await run(`throw new Error('the program ran')`);
  assert.deepEqual([code, message], [20, 'INVALID CLOCK SIGNATURE']);
  const names = await app.names();
  assert.ok(!names.includes('run.started.securelock'));
  assert.ok(!names.includes('session.ready.securelock'));
  assert.deepEqual(outputs(names), []);
});

test('a save the cut handler asks for after the transfer is refused and nothing more is put', async (t) => {
  const { sessionExec, app, contract, run } = await setup(t);
  await app.stageFromTrustedzone('x', 'session.input.0');
  const result = run(lateCommitPayload(5000));
  await settle();
  const before = await app.names();
  await app.stageFromTrustedzone('transfer', 'session.control');
  await ticks(t, 1);
  assert.equal(await result, sessionExec.TRANSFERRED);
  // The handler's wait ends during the idle tail; its save is refused.
  await ticks(t, 4);
  const after = await app.names();
  assert.deepEqual(after.filter((n) => !before.includes(n)), ['session.control.securelock']);
  assert.deepEqual(outputs(after), []);
  assert.deepEqual(stateObjects(after), []);
  assert.equal(await landedSaves(contract), 0);
});

test('a transfer between inputs ends the session the same way', async (t) => {
  const { ecldState, sessionExec, app, run } = await setup(t);
  await app.stageFromTrustedzone('transfer', 'session.control');
  const result = run(PAYLOAD);
  await settle();
  assert.equal(await result, sessionExec.TRANSFERRED);
  const names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(stateObjects(names), []);
  await assertClosed(ecldState);
});

test('a transfer while a save envelope is being put ends the session at once, the put not waited for: no output of the session, no result', async (t) => {
  const { ecldState, sessionExec, app, run } = await setup(t);
  const put = app.putOutput.bind(app);
  const held = [];
  app.putOutput = (text) => new Promise((resolve) => { held.push(() => resolve(put(text))); });
  const result = run(`
ecld.onInput = async (data) => 'done ' + data;
setTimeout(() => { ecld.state.commit('between', () => ({ n: 1 })); }, 1000);
'context'`);
  await settle();
  await ticks(t, 1, 1000);
  assert.equal(held.length, 1, 'the save envelope is on its way');
  await app.stageFromTrustedzone('transfer', 'session.control');
  await ticks(t, 1);
  assert.equal(await result, sessionExec.TRANSFERRED);
  assert.equal(held.length, 1);
  const names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(names.filter((n) => n.startsWith('result')), []);
  await assertClosed(ecldState);
});

test('a close after a finished step serves the input the store holds behind it, then ends at the first absence: the summary result, each step\'s record in its output\'s envelope, the registry closed', async (t) => {
  const { ecldState, TaskStatus, app, contract, run } = await setup(t);
  await app.stageFromTrustedzone('fast', 'session.input.0');
  const result = run(PAYLOAD);
  await settle();
  let names = await app.names();
  assert.deepEqual(outputs(names), ['session.output.0.securelock']);
  const envelope = JSON.parse(await app.opened('session.output.0.securelock'));
  assert.deepEqual(Object.keys(envelope), ['ack', 'code', 'data', 'esr']);
  assert.deepEqual([envelope.ack, envelope.code, envelope.data], [0, 0, 'done fast']);
  assert.equal(envelope.esr.wallet, new ecldState.StateRegistry().walletAddress.toLowerCase());
  assert.equal(envelope.esr.commits.length, 1);
  const [record] = envelope.esr.commits;
  assert.deepEqual([record.keyHash, record.expectedVersion, record.previous, record.callerUsed], [require('ethers').ethers.utils.id('counter'), 0, '', CALLER]);
  assert.deepEqual(Object.keys(envelope.esr.objects), [record.cid]);
  assert.equal(ecldState.unixfsCid(Buffer.from(envelope.esr.objects[record.cid], 'base64')), record.cid);
  assert.equal(await landedSaves(contract), 1);
  await app.stageFromTrustedzone('next', 'session.input.1');
  await app.stageFromTrustedzone('close', 'session.control');
  await ticks(t, 1);
  const [code, summary] = await result;
  assert.equal(code, TaskStatus.SUCCESS);
  assert.deepEqual(JSON.parse(summary), { session: 'v1', reason: 'CLOSED', seen: 2, processed: 2, emitted: 2, unprocessed: [] });
  names = await app.names();
  assert.deepEqual(outputs(names), ['session.output.0.securelock', 'session.output.1.securelock'], 'nothing more is put');
  const second = JSON.parse(await app.opened('session.output.1.securelock'));
  assert.deepEqual([second.ack, second.code, second.data, second.esr.commits.length], [1, 0, 'done next', 1]);
  assert.equal(await landedSaves(contract), 2);
  await assertClosed(ecldState);
});

test('a handler hung past the close point: its input answered under 33 with the record its step signed; a save it asks after the close point is refused, and none is signed', async (t) => {
  const { TaskStatus, sessionExec, app, contract, run } = await setup(t, { closeAfterSeconds: 40 });
  await app.stageFromTrustedzone('x', 'session.input.0');
  const refusals = [];
  globalThis.ecldTestRefusals = refusals;
  try {
    const result = run(`
ecld.onInput = async (data) => {
  await ecld.state.commit('counter', (s) => ({ n: ((s || {}).n || 0) + 1 }));
  await new Promise((r) => setTimeout(r, 60000));
  await ecld.state.commit('counter', (s) => ({ n: ((s || {}).n || 0) + 1 })).catch((e) => { ecldTestRefusals.push([e.constructor.name, e.message]); });
  return 'late ' + data;
};
'context'`);
    await settle();
    await ticks(t, 21);
    const [code, summary] = await result;
    assert.equal(code, TaskStatus.SUCCESS);
    assert.deepEqual(JSON.parse(summary), { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 1, processed: 0, emitted: 1, unprocessed: [0] });
    let names = await app.names();
    assert.deepEqual(outputs(names), ['session.output.0.securelock']);
    const envelope = JSON.parse(await app.opened('session.output.0.securelock'));
    assert.deepEqual([envelope.ack, envelope.code, envelope.data, envelope.esr.commits.length], [0, TaskStatus.EXECUTION_TIMEOUT, sessionExec.NOT_ANSWERED_TEXT, 1]);
    assert.equal(await landedSaves(contract), 1);
    await ticks(t, 12);
    assert.deepEqual(refusals, [['StatePermissionError', 'the run ended; the state registry signs no further save']]);
    names = await app.names();
    assert.deepEqual(outputs(names), ['session.output.0.securelock'], 'nothing more is put');
    assert.equal(await landedSaves(contract), 1);
  } finally {
    delete globalThis.ecldTestRefusals;
  }
});

test('a control that does not open under Kf is ignored', async (t) => {
  const { TaskStatus, app, run } = await setup(t, { maxMessages: 1 });
  await app.stageFromTrustedzone('transfer', 'session.control', { key: crypto.randomBytes(32) });
  await app.stageFromTrustedzone('fast', 'session.input.0');
  const result = run(PAYLOAD);
  await settle();
  const [code, summary] = await result;
  assert.equal(code, TaskStatus.SUCCESS);
  assert.equal(JSON.parse(summary).reason, 'MESSAGE_CAP');
  assert.deepEqual(outputs(await app.names()), ['session.output.0.securelock']);
});

// The envelopes of the session's outputs, opened, in order.
async function envelopes(app) {
  const all = [];
  for (const name of outputs(await app.names())) all.push(JSON.parse(await app.opened(name)));
  return all;
}

test('a failing first run that saved: its save left at once in a save envelope of ack -1, code 0, data empty', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t);
  const [code, message] = await run(FAILING_BOOT_PAYLOAD);
  assert.equal(code, TaskStatus.BASE_EXCEPTION);
  assert.match(message, /boot failed/);
  const [save, ...more] = await envelopes(app);
  assert.deepEqual(more, []);
  assert.deepEqual([save.ack, save.code, save.data], [-1, 0, '']);
  assert.deepEqual(save.esr.commits.map((r) => [r.keyHash, r.expectedVersion]), [[require('ethers').ethers.utils.id('boot'), 0]]);
  await assertClosed(ecldState);
});

test('a session the executor fails after the first run: the first run\'s save left in its save envelope before the end', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t);
  await app.stageFromTrustedzone('fast', 'session.input.0');
  app.takeClock = async () => { throw new Error('the clock is not read'); };
  const [code, message] = await run(COMMITTING_BOOT_PAYLOAD);
  assert.equal(code, TaskStatus.SYSTEM_ERROR);
  assert.equal(message, 'SESSION EXECUTOR ERROR: the clock is not read');
  const all = await envelopes(app);
  assert.deepEqual(all.map((e) => [e.ack, e.esr.commits.length]), [[-1, 1]]);
  await assertClosed(ecldState);
});
