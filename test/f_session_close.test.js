// A session's end and the outputs the nodenithy securelock writes on its own,
// against pox-smart-contract-litvm spec at SOURCE_COMMIT (handover.json
// objects.plaintexts.control and texts.notAnswered, suite2-envelope.json
// binding.ends.texts; test/helpers/litvmCheckout.js, the file skips where no
// checkout holds the commit): after `close` every input the store holds is
// served and the session ends at the first one it answers absent; at the
// close point the step in hand and each input object left get an output of
// code 33 over texts.notAnswered, the step's with the records it signed, the
// registry closed to every save not signed yet; an input of bytes that are
// no UTF-8 gets code 7 with no call of the handler; an input object that
// does not open is read again before `close` and ends the walk after it; a
// control is the plaintext `close` or `transfer` alone; every output is
// taken before the session's result; the summary's six keys. Every object
// between the enclaves is an ECH2 object of the hand-over
// (test/helpers/securelock_app.js); the chain and the bucket are esr_local's
// stand-ins, the clock node:test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { ethers } = require('ethers');
const { freshModules, p384KeyPair, StubApp, settle } = require('./helpers/securelock_app');
const { notHeld, specJson } = require('./helpers/litvmCheckout');

const HANDOVER = specJson('handover.json');
const SUITE2 = specJson('suite2-envelope.json');
if (HANDOVER === null || SUITE2 === null) {
  test('a session\'s end against spec/handover.json', { skip: notHeld() }, () => {});
  return;
}
const NOT_ANSWERED = HANDOVER.texts.notAnswered;
const INPUT_NOT_TEXT = SUITE2.binding.ends.texts.inputNotText;

const BUCKET = 'ecld-local';
const CALLER = '0x5d4e1b3cf4ad01a7c7a9c1f6a2d4e8b9c0f1a2b3';
const ORDER_ID = 4101;
const CHALLENGE = 'k7p2x9qv4m1zr8t3hw6n';
const SUMMARY_KEYS = ['session', 'reason', 'seen', 'processed', 'emitted', 'unprocessed'];

// A handler that saves once per input and holds its step for five seconds on
// 'slow' and for ever on 'hang'; each call of the handler is listed in
// ecldTestCalls.
const PAYLOAD = `
ecld.onInput = async (data) => {
  ecldTestCalls.push(data);
  await ecld.state.commit('counter', (s) => ({ n: ((s || {}).n || 0) + 1 }));
  if (data === 'slow') await new Promise((r) => setTimeout(r, 5000));
  if (data === 'hang') await new Promise(() => {});
  return 'done ' + data;
};
'context'`;

// The session of `payload` over esr_local's stand-ins under mock timers, its
// clock staged; `inputs` staged as session.input.0 and on before it starts.
async function setup(t, { maxMessages = 256, closeAfterSeconds = 3600, inputs = [] } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const mods = freshModules();
  let app = null;
  const { swift, contract, land } = mods.esrLocal.install(mods.ecldState, {
    caller: CALLER, filePrefix: null, orderId: ORDER_ID, run: { session: true, putOutput: (text) => app.putOutput(text) },
  });
  app = new StubApp({ swift, bucket: BUCKET, orderId: ORDER_ID, challenge: CHALLENGE, caller: CALLER, securelock: p384KeyPair(), land });
  await app.stageClock();
  for (const [n, data] of inputs.entries()) await app.stageFromTrustedzone(data, `session.input.${n}`);
  const calls = [];
  globalThis.ecldTestCalls = calls;
  t.after(() => { delete globalThis.ecldTestCalls; });
  const config = { orderId: ORDER_ID, closeAfterSeconds, maxMessages };
  const run = (payload = PAYLOAD) => mods.sessionExec.runSession(app, config, payload, '');
  return { ...mods, swift, contract, app, calls, run };
}

async function ticks(t, n, ms = 2000) {
  for (let i = 0; i < n; i += 1) {
    t.mock.timers.tick(ms);
    await settle();
  }
}

// The session's outputs in the store, each as its opened text and its
// envelope.
async function outputs(app) {
  const all = [];
  for (const name of (await app.names()).filter((n) => /^session\.output\.\d+\.securelock$/.test(n))) {
    const text = await app.opened(name);
    all.push({ name, text, envelope: JSON.parse(text) });
  }
  return all;
}

// The summary of a session's end, held to its six keys and `session` v1.
function summaryOf(TaskStatus, [code, text]) {
  assert.equal(code, TaskStatus.SUCCESS);
  const summary = JSON.parse(text);
  assert.deepEqual(Object.keys(summary), SUMMARY_KEYS);
  assert.equal(summary.session, 'v1');
  return summary;
}

// An output the securelock wrote on its own: its envelope's form with ack
// first, the four members the trustedzone reads, no record.
function assertOwn(output, ack, code, data) {
  assert.ok(output.text.startsWith(`{"ack":${ack},`), output.text.slice(0, 40));
  assert.deepEqual(Object.keys(output.envelope), ['ack', 'code', 'data', 'esr']);
  assert.deepEqual([output.envelope.ack, output.envelope.code, output.envelope.data], [ack, code, data]);
  assert.deepEqual(Object.keys(output.envelope.esr), ['wallet', 'commits', 'objects']);
}

test('33 is the code of texts.notAnswered and the executor\'s text is its text, of its SHA-256', () => {
  const { TaskStatus, sessionExec } = freshModules();
  assert.equal(TaskStatus.EXECUTION_TIMEOUT, NOT_ANSWERED.code);
  assert.equal(sessionExec.NOT_ANSWERED_TEXT, NOT_ANSWERED.text);
  assert.equal(crypto.createHash('sha256').update(sessionExec.NOT_ANSWERED_TEXT, 'utf8').digest('hex'), NOT_ANSWERED.sha256);
});

test('three inputs in the store and close read during the first: three outputs of the program, then the summary CLOSED', async (t) => {
  const { TaskStatus, app, calls, run } = await setup(t, { inputs: ['slow', 'b', 'c'] });
  const result = run();
  await settle();
  await app.stageFromTrustedzone('close', 'session.control');
  await ticks(t, 3);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'CLOSED', seen: 3, processed: 3, emitted: 3, unprocessed: [] });
  assert.deepEqual(calls, ['slow', 'b', 'c']);
  const all = await outputs(app);
  assert.deepEqual(all.map((o) => [o.envelope.ack, o.envelope.code, o.envelope.data, o.envelope.esr.commits.length]),
    [[0, 0, 'done slow', 1], [1, 0, 'done b', 1], [2, 0, 'done c', 1]]);
});

test('a step that never ends with two inputs behind it: at the close point three outputs of code 33 acking 0, 1 and 2, the first with the record its step made and its object; then RUNNING_PERIOD_COMPLETE', async (t) => {
  const { TaskStatus, ecldState, app, calls, contract, run } = await setup(t, { closeAfterSeconds: 10, inputs: ['hang', 'b', 'c'] });
  const result = run();
  await settle();
  await ticks(t, 5);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 3, processed: 0, emitted: 3, unprocessed: [0, 1, 2] });
  assert.deepEqual(calls, ['hang'], 'the inputs left are answered with no call of the handler');
  const all = await outputs(app);
  assert.equal(all.length, 3);
  all.forEach((o, n) => {
    assertOwn(o, n, NOT_ANSWERED.code, NOT_ANSWERED.text);
    assert.equal(crypto.createHash('sha256').update(o.envelope.data, 'utf8').digest('hex'), NOT_ANSWERED.sha256);
  });
  const [record] = all[0].envelope.esr.commits;
  assert.deepEqual([record.keyHash, record.expectedVersion], [ethers.utils.id('counter'), 0]);
  assert.deepEqual(Object.keys(all[0].envelope.esr.objects), [record.cid]);
  assert.equal(ecldState.unixfsCid(Buffer.from(all[0].envelope.esr.objects[record.cid], 'base64')), record.cid);
  assert.deepEqual(all.slice(1).map((o) => [o.envelope.esr.commits, o.envelope.esr.objects]), [[[], {}], [[], {}]]);
  assert.equal(Number(await contract.commitSeq()), 1);
});

test('the close point while the serving after close runs: the step in hand and the input left answered under 33, the summary RUNNING_PERIOD_COMPLETE', async (t) => {
  const { TaskStatus, app, calls, run } = await setup(t, { closeAfterSeconds: 8, inputs: ['slow', 'slow', 'c'] });
  await app.stageFromTrustedzone('close', 'session.control');
  const result = run();
  await settle();
  await ticks(t, 5);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 3, processed: 1, emitted: 3, unprocessed: [1, 2] });
  assert.deepEqual(calls, ['slow', 'slow']);
  const all = await outputs(app);
  assert.deepEqual(all.map((o) => [o.envelope.ack, o.envelope.code, o.envelope.esr.commits.length]), [[0, 0, 1], [1, 33, 1], [2, 33, 0]]);
});

test('a config whose close_after_seconds is 0: the first run and session.ready, then each input the store holds answered under 33 with no call of the handler', async (t) => {
  const { TaskStatus, app, calls, run } = await setup(t, { closeAfterSeconds: 0, inputs: ['a', 'b'] });
  const summary = summaryOf(TaskStatus, await run());
  assert.deepEqual(summary, { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 2, processed: 0, emitted: 2, unprocessed: [0, 1] });
  assert.deepEqual(calls, []);
  assert.ok((await app.names()).includes('session.ready.securelock'));
  const all = await outputs(app);
  all.forEach((o, n) => assertOwn(o, n, 33, NOT_ANSWERED.text));
});

test('a control whose plaintext is close and a line end is no control', async (t) => {
  const { TaskStatus, app, run } = await setup(t, { maxMessages: 1, inputs: ['a'] });
  await app.stageFromTrustedzone('close\n', 'session.control');
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  const summary = summaryOf(TaskStatus, await run());
  assert.equal(summary.reason, 'MESSAGE_CAP');
  assert.ok(logs.includes('session: unknown control -- ignoring'));
});

test('after close a presence check the store does not answer, twice, is no end: the input is served once the store answers', async (t) => {
  const { TaskStatus, app, swift, calls, run } = await setup(t, { inputs: ['a', 'b'] });
  await app.stageFromTrustedzone('close', 'session.control');
  const present = swift.isObjectInBucket.bind(swift);
  let failures = 2;
  swift.isObjectInBucket = async (bucket, name) => {
    if (name === 'session.input.1.securelock' && failures > 0) {
      failures -= 1;
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET', name: 'StoreError' });
    }
    return present(bucket, name);
  };
  const result = run();
  await settle();
  await ticks(t, 3, 1000);
  const summary = summaryOf(TaskStatus, await result);
  assert.equal(failures, 0);
  assert.deepEqual(summary, { session: 'v1', reason: 'CLOSED', seen: 2, processed: 2, emitted: 2, unprocessed: [] });
  assert.deepEqual(calls, ['a', 'b']);
});

test('an input object that does not open under Kf: read again before close until it opens; after close it ends the walk, with no output for it or the objects behind it', async (t) => {
  const { TaskStatus, app, calls, run } = await setup(t);
  await app.stageFromTrustedzone('a', 'session.input.0', { key: crypto.randomBytes(32) });
  const result = run();
  await settle();
  await ticks(t, 2);
  assert.deepEqual(calls, [], 'an object that does not open is not served');
  await app.stageFromTrustedzone('a', 'session.input.0');
  await ticks(t, 1);
  assert.deepEqual(calls, ['a'], 'read again, it is served once it opens');
  await app.stageFromTrustedzone('b', 'session.input.1', { key: crypto.randomBytes(32) });
  await app.stageFromTrustedzone('c', 'session.input.2');
  await app.stageFromTrustedzone('close', 'session.control');
  await ticks(t, 1);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'CLOSED', seen: 1, processed: 1, emitted: 1, unprocessed: [] });
  assert.deepEqual((await outputs(app)).map((o) => o.envelope.ack), [0]);
});

test('an input object that does not open at the close point ends the walk: the step in hand answered under 33, nothing for that object or those behind it', async (t) => {
  const { TaskStatus, app, run } = await setup(t, { closeAfterSeconds: 6, inputs: ['hang'] });
  await app.stageFromTrustedzone('b', 'session.input.1', { key: crypto.randomBytes(32) });
  await app.stageFromTrustedzone('c', 'session.input.2');
  const result = run();
  await settle();
  await ticks(t, 4);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 1, processed: 0, emitted: 1, unprocessed: [0] });
  assert.deepEqual((await outputs(app)).map((o) => [o.envelope.ack, o.envelope.code]), [[0, 33]]);
});

test('a handler that never returns from inside a mutate at the close point: its input gets its 33, the inputs behind it theirs, a save queued behind it refused, and the result is written', async (t) => {
  const { TaskStatus, ecldState, app, run } = await setup(t, { closeAfterSeconds: 10, inputs: ['x', 'y'] });
  const refusals = [];
  globalThis.ecldTestRefusals = refusals;
  t.after(() => { delete globalThis.ecldTestRefusals; });
  const result = run(`
ecld.onInput = async (data) => {
  await ecld.state.commit('signed', () => ({ n: 1 }));
  const stuck = ecld.state.commit('stuck', () => new Promise(() => {}));
  const queued = ecld.state.commit('queued', () => ({ n: 2 })).catch((e) => { ecldTestRefusals.push([e.constructor.name, e.message]); });
  await stuck;
  await queued;
  return 'never';
};
'context'`);
  await settle();
  await ticks(t, 5);
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'RUNNING_PERIOD_COMPLETE', seen: 2, processed: 0, emitted: 2, unprocessed: [0, 1] });
  const all = await outputs(app);
  assert.deepEqual(all.map((o) => [o.envelope.ack, o.envelope.code, o.envelope.esr.commits.map((r) => r.keyHash)]),
    [[0, 33, [ethers.utils.id('signed')]], [1, 33, []]]);
  assert.deepEqual(refusals, [['StatePermissionError', 'the run ended; the state registry signs no further save']]);
  await assert.rejects(new ecldState.StateRegistry().commit('after', () => ({})), ecldState.StatePermissionError);
});

test('an input of bytes that are no UTF-8: one output of code 7 over binding.ends.texts.inputNotText acking its object with no record, the handler not called, the next input served', async (t) => {
  const { TaskStatus, app, calls, run } = await setup(t, { maxMessages: 2 });
  await app.stageFromTrustedzone(Buffer.from([0x61, 0xff, 0xfe]), 'session.input.0');
  await app.stageFromTrustedzone('b', 'session.input.1');
  const summary = summaryOf(TaskStatus, await run());
  assert.deepEqual(summary, { session: 'v1', reason: 'MESSAGE_CAP', seen: 2, processed: 1, emitted: 2, unprocessed: [] });
  assert.deepEqual(calls, ['b']);
  const [own, served] = await outputs(app);
  assertOwn(own, 0, TaskStatus.INPUT_CHECKSUM_ERROR, INPUT_NOT_TEXT);
  assert.equal(own.envelope.code, 7);
  assert.deepEqual([own.envelope.esr.commits, own.envelope.esr.objects], [[], {}]);
  assert.deepEqual([served.envelope.ack, served.envelope.code, served.envelope.data], [1, 0, 'done b']);
});

test('every output is taken before the session\'s result: a save envelope on its way at the end is waited for, then the summary', async (t) => {
  const { TaskStatus, app, run } = await setup(t);
  const put = app.putOutput.bind(app);
  const held = [];
  app.putOutput = (text) => new Promise((resolve) => { held.push(() => resolve(put(text))); });
  let ended = false;
  const result = run(`
ecld.onInput = async (data) => 'done ' + data;
setTimeout(() => { ecld.state.commit('between', () => ({ n: 1 })); }, 1000);
'context'`).then((r) => { ended = true; return r; });
  await settle();
  await ticks(t, 1, 1000);
  assert.equal(held.length, 1, 'a save envelope on its way');
  await app.stageFromTrustedzone('close', 'session.control');
  await ticks(t, 2);
  assert.equal(ended, false, 'the session waits for its put');
  held[0]();
  const summary = summaryOf(TaskStatus, await result);
  assert.deepEqual(summary, { session: 'v1', reason: 'CLOSED', seen: 0, processed: 0, emitted: 0, unprocessed: [] });
  const all = await outputs(app);
  assert.deepEqual(all.map((o) => [o.envelope.ack, o.envelope.esr.commits.length]), [[-1, 1]]);
});
