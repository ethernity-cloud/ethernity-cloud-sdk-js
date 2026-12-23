// The transfer control in the nodenithy securelock's session executor: a
// transfer on session.control mid-step stops the step, stages no output, no
// commit file and no result, discards the held records and closes the
// registry, so a commit the cut handler issues afterwards is refused; a
// transfer between inputs does the same; a close after a finished step keeps
// the summary result and closes the registry, so a handler hung past the
// close writes nothing more; a control that does not open under Kf is
// ignored; the held commits of a session that fails before any output are
// staged as a plain task's. The session marks the program's start once,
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
  const { swift, contract } = esrLocal.install(ecldState, { caller: CALLER, filePrefix: null });
  const pending = [];
  ecldState.setLocalCommitApply((...commit) => { pending.push(commit); });
  const app = new StubApp({
    swift, bucket: BUCKET, orderId: ORDER_ID, challenge: CHALLENGE, caller: CALLER,
    trustedzone: p384KeyPair(), securelock: p384KeyPair(),
  });
  const config = { orderId: ORDER_ID, closeAfterSeconds, maxMessages };
  if (clock) await app.stageClock();
  const run = (payload) => mods.sessionExec.runSession(app, config, payload, '');
  return { ...mods, swift, contract, pending, app, run };
}

const outputs = (names) => names.filter((n) => /^session\.output\.\d+\.securelock$/.test(n));
const commitFiles = (names) => names.filter((n) => n.startsWith('session.commit.') || n.startsWith('esr.'));
const stateBlobs = (names) => names.filter((n) => n.startsWith('state.'));

async function ticks(t, n, ms = 2000) {
  for (let i = 0; i < n; i += 1) {
    t.mock.timers.tick(ms);
    await settle();
  }
}

async function assertClosed(ecldState) {
  await assert.rejects(new ecldState.StateRegistry().commit('counter', () => ({ n: 0 })), ecldState.StatePermissionError);
}

test('a transfer staged mid-step stops the step: no output, no commit file, no result, the held records discarded, the registry closed', async (t) => {
  const { ecldState, sessionExec, app, run } = await setup(t);
  await app.stageFromTrustedzone('slow', 'session.input.0');
  const result = run(PAYLOAD);
  await settle();
  let names = await app.names();
  assert.ok(names.includes('session.ready.securelock'));
  assert.deepEqual(commitFiles(names), [], 'the step\'s commit is held');
  await app.stageFromTrustedzone('transfer', 'session.control');
  await ticks(t, 1);
  assert.equal(await result, sessionExec.TRANSFERRED);
  names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(commitFiles(names), []);
  assert.deepEqual(ecldState.ledgerAttestation().commits, []);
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

test('a commit the cut handler issues after the transfer is refused and nothing more is staged', async (t) => {
  const { ecldState, sessionExec, app, run } = await setup(t);
  await app.stageFromTrustedzone('x', 'session.input.0');
  const result = run(lateCommitPayload(5000));
  await settle();
  const before = await app.names();
  await app.stageFromTrustedzone('transfer', 'session.control');
  await ticks(t, 1);
  assert.equal(await result, sessionExec.TRANSFERRED);
  // The handler's wait ends during the idle tail; its commit is refused.
  await ticks(t, 4);
  const after = await app.names();
  assert.deepEqual(after.filter((n) => !before.includes(n)), ['session.control.securelock']);
  assert.deepEqual(commitFiles(after), []);
  assert.deepEqual(stateBlobs(after), []);
  assert.deepEqual(ecldState.ledgerAttestation().commits, []);
});

test('a transfer between inputs ends the session the same way', async (t) => {
  const { ecldState, sessionExec, app, run } = await setup(t);
  await app.stageFromTrustedzone('transfer', 'session.control');
  const result = run(PAYLOAD);
  await settle();
  assert.equal(await result, sessionExec.TRANSFERRED);
  const names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(commitFiles(names), []);
  await assertClosed(ecldState);
});

test('a close after a finished step keeps the summary result, the step\'s commit staged with its output, the registry closed', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t);
  await app.stageFromTrustedzone('fast', 'session.input.0');
  const result = run(PAYLOAD);
  await settle();
  let names = await app.names();
  assert.deepEqual(outputs(names), ['session.output.0.securelock']);
  const envelope = JSON.parse(await app.opened('session.output.0.securelock'));
  assert.equal(envelope.ack, 0);
  assert.equal(envelope.code, 0);
  assert.equal(envelope.data, 'done fast');
  assert.equal(envelope.commits.length, 1);
  assert.match(envelope.commits[0], /^session\.commit\.0\.[0-9a-f]{16}\.0\.json$/);
  assert.ok(names.includes(envelope.commits[0]));
  assert.equal(await app.object(envelope.commits[0]), JSON.stringify(envelope.esr.commits[0]));
  assert.equal(await app.object('esr.authorizations.json'), JSON.stringify(envelope.esr.commits));
  assert.equal(envelope.esr.wallet, new ecldState.StateRegistry().walletAddress.toLowerCase());
  await app.stageFromTrustedzone('close', 'session.control');
  await ticks(t, 1);
  const [code, summary] = await result;
  assert.equal(code, TaskStatus.SUCCESS);
  assert.deepEqual(JSON.parse(summary), { session: 'v1', reason: 'CLOSED', seen: 1, processed: 1, emitted: 1, unprocessed: [] });
  names = await app.names();
  assert.equal(commitFiles(names).length, 2, 'the commit file and esr.authorizations.json, nothing more');
  await assertClosed(ecldState);
});

test('a handler hung past the close leaves its input unprocessed; its commit after the session ended is refused', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t, { closeAfterSeconds: 40 });
  await app.stageFromTrustedzone('x', 'session.input.0');
  const result = run(lateCommitPayload(60000));
  await settle();
  await ticks(t, 21);
  const [code, summary] = await result;
  assert.equal(code, TaskStatus.SUCCESS);
  assert.deepEqual(JSON.parse(summary), { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 1, processed: 0, emitted: 0, unprocessed: [0] });
  await ticks(t, 12);
  const names = await app.names();
  assert.deepEqual(outputs(names), []);
  assert.deepEqual(commitFiles(names), []);
  assert.deepEqual(stateBlobs(names), []);
  assert.deepEqual(ecldState.ledgerAttestation().commits, []);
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

test('a failing initial run that committed stages its commits as a plain task does', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t);
  const [code, message] = await run(FAILING_BOOT_PAYLOAD);
  assert.equal(code, TaskStatus.BASE_EXCEPTION);
  assert.match(message, /boot failed/);
  const names = await app.names();
  assert.deepEqual(commitFiles(names).sort(), ['esr.authorizations.json', `esr.commit.${require('ethers').ethers.utils.id('boot').slice(2, 18)}.0.json`]);
  assert.deepEqual(outputs(names), []);
  const records = ecldState.ledgerAttestation().commits;
  assert.equal(records.length, 1);
  assert.equal(await app.object('esr.authorizations.json'), JSON.stringify(records));
  await assertClosed(ecldState);
});

test('a session the executor fails before any output stages the held commits', async (t) => {
  const { ecldState, TaskStatus, app, run } = await setup(t);
  await app.stageFromTrustedzone('fast', 'session.input.0');
  app.takeClock = async () => { throw new Error('the clock is not read'); };
  const [code, message] = await run(COMMITTING_BOOT_PAYLOAD);
  assert.equal(code, TaskStatus.SYSTEM_ERROR);
  assert.equal(message, 'SESSION EXECUTOR ERROR: the clock is not read');
  assert.equal(commitFiles(await app.names()).length, 2);
  assert.equal(ecldState.ledgerAttestation().commits.length, 1);
  await assertClosed(ecldState);
});
