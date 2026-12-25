// The executor on a start that keeps saved state (etny_exec.js runInForm):
// a payload inside the form runs, its function called by the executor with
// the literal values and `this` undefined, nothing of the payload evaluated,
// its value awaited, its end the one a script of the same call ends with;
// every payload outside the form ends under 5 over the one text and runs
// nothing; a session names its handler, a function of the backend, which
// answers each input given as a string. The securelock's sources are staged
// with a backend of each test's own (test/helpers/securelock_app.js
// stagedSecurelock), the state registry and the store are the emulation's,
// and the start names the state registry in the process's environment
// before the staged executor is first asked.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { p384KeyPair, settle, stagedSecurelock, stateRegistryNamed, StubApp } = require('./helpers/securelock_app');
const { OUTSIDE_GRAMMAR, OUTSIDE_TABLE, MANAGEMENT } = require('./helpers/payload_lists');
const { RUNNER_COMMIT, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');
const { payloadForm, FETCH_CALLS } = require('../nodenithy/build/securelock/src/payload_form.js');

const ROOT = path.join(__dirname, '..');
const REGISTRY = '0x00000000000000000000000000000000000000e5';
const CALLER = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const REFUSED = 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments';
const TEMPLATE_BACKEND = fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'serverless', 'backend.js'), 'utf8');
const EXAMPLE_BACKEND = fs.readFileSync(path.join(ROOT, 'examples', 'esr-counter', 'src', 'serverless', 'backend.js'), 'utf8');
// runner.js at RUNNER_COMMIT, or null where no checkout holds the commit.
const runnerJs = runnerFile('runner.js');

// A backend in strict mode whose functions record each call, with `this`
// and the arguments they received, in globalThis.ecldTestCalls.
const RECORDING_BACKEND = `'use strict';
const calls = [];
globalThis.ecldTestCalls = calls;
function hello(...args) { calls.push(['hello', this, args]); return 'hello'; }
function handler(data) { calls.push(['handler', this, [data]]); return 'got ' + data; }
function record(...args) { calls.push(['record', this, args]); return 'recorded'; }
async function later(x) { await new Promise((resolve) => setTimeout(resolve, 5)); return x + '!'; }
function fail(message) { throw new Error(message); }
function needsObject(o) { return o.a; }
function nonce() { class StateNonceError extends Error {} throw new StateNonceError('ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6.'); }
function declared() { class StateDeclaredError extends Error {} throw new StateDeclaredError('ESR_GAS_LIMIT_EXCEEDED: n'); }
function limit() { class StateLimitError extends Error {} throw new StateLimitError('256'); }
function bound() { class StateBoundError extends Error {} throw new StateBoundError('CONTENT_TOO_LARGE: t'); }
module.exports = { hello, handler, record, later, fail, needsObject, nonce, declared, limit, bound };
`;

// The staged securelock of `backend` with the emulation installed for a run
// (a fresh store and registry, the test's caller); with saved state where
// `savedState`.
function staged(t, backend, savedState) {
  const s = stagedSecurelock(t, backend, { stateRegistry: savedState ? REGISTRY : undefined });
  if (s === null) return null;
  const installed = s.esrLocal.install(s.ecldState, { caller: CALLER, filePrefix: null });
  return { ...s, ...installed };
}

// A result's text without the CIDs of its state entries, which a save's
// fresh nonce makes differ between two runs.
function withoutCids(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return text;
  }
  if (value && value.esr && Array.isArray(value.esr.entries)) for (const entry of value.esr.entries) delete entry.cid;
  return value;
}

test('a payload inside the form runs and gives its value: each documented payload on its backend ends as the script of the same call ends', async (t) => {
  stateRegistryNamed(t, undefined);
  const savedProfile = async (s) => { await new s.ecldState.StateRegistry().commit('profile', () => ({ name: 'x' })); await s.ecldState.finish(); s.esrLocal.install(s.ecldState, { caller: CALLER, filePrefix: null, swift: s.swift, contract: s.contract }); };
  const savedProfile7 = async (s) => { await new s.ecldState.StateRegistry().commit('profile-7', () => ({ n: 7 })); await s.ecldState.finish(); s.esrLocal.install(s.ecldState, { caller: CALLER, filePrefix: null, swift: s.swift, contract: s.contract }); };
  const cases = [
    [TEMPLATE_BACKEND, 'hello("World")'],
    [TEMPLATE_BACKEND, 'hello("World");'],
    [EXAMPLE_BACKEND, 'esrIncrement()'],
    [EXAMPLE_BACKEND, 'esrSelftest()'],
    [EXAMPLE_BACKEND, 'esrIncrementOnce(1)'],
    [TEMPLATE_BACKEND, "esrFetch('profile')", savedProfile],
    [TEMPLATE_BACKEND, "ecld.result('done', { keys: ['profile'] })", savedProfile],
    [TEMPLATE_BACKEND, "esrFetch('profile-7')", savedProfile7],
    [TEMPLATE_BACKEND, '___etny_result___("Hello, World!")'],
  ];
  for (const [backend, payload, prepare] of cases) {
    const ends = [];
    for (const savedState of [true, false]) {
      const s = staged(t, backend, savedState);
      if (s === null) return;
      if (prepare) await prepare(s);
      ends.push(await s.exec.executeTask(payload, ''));
    }
    const [inForm, script] = ends;
    assert.equal(inForm[0], 0, `${payload}: ${inForm[1]}`);
    assert.deepEqual([inForm[0], withoutCids(inForm[1])], [script[0], withoutCids(script[1])], payload);
  }
  // A call of a function no backend the SDK ships holds.
  const s = staged(t, TEMPLATE_BACKEND, true);
  assert.deepEqual(await s.exec.executeTask('processData(___etny_data_set___)', '{"x":1}'), [5, REFUSED]);
});

test('the function is called with the literal values and this undefined, and nothing of the payload is evaluated: a string that holds code arrives as that string', async (t) => {
  stateRegistryNamed(t, undefined);
  const s = staged(t, RECORDING_BACKEND, true);
  if (s === null) return;
  const code = "require('fs').writeFileSync('ecld-test-written', 'x')";
  const [status, text] = await s.exec.executeTask(`record("x", 1, -2.5, true, null, [1, "a"], {"__proto__": {"b": 1}, "a": [null]}, ${JSON.stringify(code)}, \`t\`)`, '');
  assert.equal(status, 0, text);
  assert.equal(JSON.parse(text).data, 'recorded');
  const [[name, self, args]] = globalThis.ecldTestCalls;
  assert.equal(name, 'record');
  assert.equal(self, undefined);
  assert.deepStrictEqual(args, ['x', 1, -2.5, true, null, [1, 'a'], JSON.parse('{"__proto__": {"b": 1}, "a": [null]}'), code, 't']);
  assert.ok(Object.prototype.hasOwnProperty.call(args[6], '__proto__'));
  assert.equal(Object.getPrototypeOf(args[6]), Object.prototype);
  assert.ok(!fs.existsSync('ecld-test-written'));
  // The input's names: the order's input, or null for none.
  globalThis.ecldTestCalls.length = 0;
  await s.exec.executeTask('record(ecld.input, ___etny_data_set___)', 'the input');
  await s.exec.executeTask('record(ecld.input)', '');
  assert.deepEqual(globalThis.ecldTestCalls.map(([, , a]) => a), [['the input', 'the input'], [null]]);
  delete globalThis.ecldTestCalls;
});

test('each form outside the grammar ends under 5 over the text and runs nothing', async (t) => {
  stateRegistryNamed(t, undefined);
  const s = staged(t, RECORDING_BACKEND, true);
  if (s === null) return;
  const traces = [
    'globalThis.ecldTestTrace = 1', 'record((globalThis.ecldTestTrace = 1))', 'record("x"); globalThis.ecldTestTrace = 1',
    'globalThis.ecldTestTrace = 1, record("x")', 'record(...[globalThis.ecldTestTrace = 1])', 'record(`${globalThis.ecldTestTrace = 1}`)',
    'ecld.result(record(), (globalThis.ecldTestTrace = 1))', 'record({ a: (globalThis.ecldTestTrace = 1) })', 'record([globalThis.ecldTestTrace = 1])',
  ];
  for (const payload of [...traces, ...OUTSIDE_GRAMMAR, ...OUTSIDE_TABLE, ...MANAGEMENT]) {
    assert.deepEqual(await s.exec.executeTask(payload, 'the input'), [5, REFUSED], JSON.stringify(payload));
  }
  assert.deepEqual(globalThis.ecldTestCalls, [], 'no function of the backend was called');
  assert.equal(globalThis.ecldTestTrace, undefined, 'no trace');
  delete globalThis.ecldTestCalls;
});

test('an async function\'s value is awaited, as the payload\'s value and inside a result function', async (t) => {
  stateRegistryNamed(t, undefined);
  const s = staged(t, RECORDING_BACKEND, true);
  if (s === null) return;
  for (const payload of ['later("a")', '___etny_result___(later("a"))', 'ecld.result(later("a"), { state: false })', 'ecldResult(later("a"))']) {
    const [code, text] = await s.exec.executeTask(payload, '');
    assert.equal(code, 0, payload);
    assert.equal(JSON.parse(text).data, 'a!', payload);
  }
  delete globalThis.ecldTestCalls;
});

test('a thrown error ends as the program\'s failure: an Error 4 with its text, each of the state\'s refusals under its code, a call with arguments the function does not take', async (t) => {
  stateRegistryNamed(t, undefined);
  const s = staged(t, RECORDING_BACKEND, true);
  if (s === null) return;
  const [code, text] = await s.exec.executeTask('fail("refused")', '');
  assert.equal(code, 4);
  assert.ok(text.startsWith('BASE_EXCEPTION: Error: refused'), text);
  for (const [payload, want, begins] of [
    ['nonce()', 36, 'ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6.'],
    ['declared()', 34, 'ESR_GAS_LIMIT_EXCEEDED: n'],
    ['limit()', 38, 'ESR_COMMIT_LIMIT_EXCEEDED: 256'],
    ['bound()', 61, 'CONTENT_TOO_LARGE: t'],
    ['needsObject()', 4, 'BASE_EXCEPTION: TypeError'],
  ]) {
    const [got, answer] = await s.exec.executeTask(payload, '');
    assert.equal(got, want, payload);
    assert.ok(answer.startsWith(begins), `${payload}: ${answer}`);
  }
  delete globalThis.ecldTestCalls;
});

test('the runner\'s own payloads pass: its state read of each key is a fetch of that key, written as runner.js at RUNNER_COMMIT writes it, and runs 0 over the saved state; the older text of a key that holds a quote ends 5', { skip: runnerJs === null ? runnerNotHeld() : false }, async (t) => {
  // The state read's payload of runner.js esrRead: its expression's text
  // around the key, which the runner writes as JSON.stringify writes it.
  const m = /readCode \|\| `([^`$]*)\$\{JSON\.stringify\(key\)\}([^`$]*)`/.exec(runnerJs.toString('utf8'));
  assert.ok(m, `runner.js at ${RUNNER_COMMIT} holds the state read's expression`);
  const read = (key) => `${m[1]}${JSON.stringify(key)}${m[2]}`;
  assert.equal(read('profile-7'), 'ecld.fetch("profile-7")');
  for (const key of ['profile-7', "it's", 'say "hi"', 'back\\slash', 'line\nfeed', 'caf\u00e9 \u2014 \u{1F600}']) {
    const form = payloadForm(read(key), []);
    assert.ok(form && FETCH_CALLS.includes(form.call.callee), JSON.stringify(key));
    assert.deepEqual([form.call.kind, form.call.args], ['fetch', [{ value: key }]], JSON.stringify(key));
  }
  stateRegistryNamed(t, undefined);
  const s = staged(t, TEMPLATE_BACKEND, true);
  if (s === null) return;
  await new s.ecldState.StateRegistry().commit('profile-7', () => ({ n: 7 }));
  await s.ecldState.finish();
  s.esrLocal.install(s.ecldState, { caller: CALLER, filePrefix: null, swift: s.swift, contract: s.contract });
  const [code, text] = await s.exec.executeTask(read('profile-7'), '');
  assert.equal(code, 0, text);
  assert.deepEqual(JSON.parse(text).esr.entries.map((e) => [e.key, e.version, e.state]), [['profile-7', 1, { n: 7 }]]);
  assert.equal(JSON.parse((await s.exec.executeTask('___etny_result___("Hello, World!")', ''))[1]).data, 'Hello, World!');
  assert.deepEqual(await s.exec.executeTask("esrFetch('profile'7')", ''), [5, REFUSED]);
});

test('a session with saved state: its first run names the backend\'s handler and ends 0, session.ready says handler true, each input is answered by the function as a string; a payload that writes its handler ends the first run 5 with no session.ready', async (t) => {
  stateRegistryNamed(t, undefined);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const s = staged(t, RECORDING_BACKEND, true);
  if (s === null) return;
  const app = new StubApp({ swift: s.swift, bucket: 'etny-suite-v3', orderId: 4101, challenge: 'ch', caller: CALLER, securelock: p384KeyPair(), land: s.land });
  await app.stageClock();
  const code = "require('fs').writeFileSync('ecld-test-written', 'x')";
  await app.stageFromTrustedzone('a "quoted" input', 'session.input.0');
  await app.stageFromTrustedzone(code, 'session.input.1');
  const config = { orderId: 4101, closeAfterSeconds: 3600, maxMessages: 2 };
  const result = s.sessionExec.runSession(app, config, 'ecld.onInput = handler', '');
  for (let i = 0; i < 6; i += 1) {
    await settle();
    t.mock.timers.tick(2000);
  }
  const [status, summary] = await result;
  assert.equal(status, 0, summary);
  assert.equal(JSON.parse(summary).reason, 'MESSAGE_CAP');
  assert.equal(await app.opened('session.ready.securelock'), '{"ready":true,"handler":true}');
  const answers = [];
  for (const n of [0, 1]) answers.push(JSON.parse(await app.opened(`session.output.${n}.securelock`)).data);
  assert.deepEqual(answers, ['got a "quoted" input', `got ${code}`]);
  assert.deepEqual(globalThis.ecldTestCalls.map(([name, self, args]) => [name, self, args]), [['handler', undefined, ['a "quoted" input']], ['handler', undefined, [code]]]);
  assert.ok(!fs.existsSync('ecld-test-written'));
  // A first run whose payload writes its handler.
  const other = staged(t, RECORDING_BACKEND, true);
  const app2 = new StubApp({ swift: other.swift, bucket: 'etny-suite-v3', orderId: 4101, challenge: 'ch', caller: CALLER, securelock: p384KeyPair(), land: other.land });
  await app2.stageClock();
  const refused = await other.sessionExec.runSession(app2, config, 'ecld.onInput = (data) => data', '');
  assert.deepEqual(refused, [5, REFUSED]);
  assert.equal(await app2.opened('session.ready.securelock'), null);
  delete globalThis.ecldTestCalls;
});
