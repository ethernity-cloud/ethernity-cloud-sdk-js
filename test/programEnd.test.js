// A program's end in the nodenithy securelock (etny_exec.js programEnd, the
// one function of a task's run, of a session's first run and of a step;
// pox-smart-contract-litvm spec at SOURCE_COMMIT: session-commits.json
// envelope.rules[0], handover.json objects.plaintexts.result and
// objects.resultVectors, output-seal.json writer.envelope): a result is what
// ecld.result makes alone; every other end is the program's failure under the
// code of its class with its own text, a step's as a task's; a step's answer
// of ecld.result(x) is the answer of `return x`; a text leaves as UTF-8 with a
// lone surrogate as its backslash escape; NaN is null; the binding goes on a
// result of code 0 alone; esrFetch throws what its reads throw. The session's
// objects travel as ECH2 objects over esr_local's MemSwift
// (test/helpers/securelock_app.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { SRC, FIXED_START_EXEC_PATH, FIXED_START_MODULE, emulation, freshModules, p384KeyPair, stateRegistryNamed, StubApp } = require('./helpers/securelock_app');
const { requestDigest } = require('./helpers/request_digest');
const s2 = require(path.join(SRC, 'suite2_handover.js'));
const { resultBytes } = require(path.join(SRC, 'result_format.js'));

const BUCKET = 'ecld-local';
const CALLER = '0x5d4e1b3cf4ad01a7c7a9c1f6a2d4e8b9c0f1a2b3';
const handover = specJson('handover.json');

// The ends of a task's payload: [payload, code, the text's beginning].
const TASK_ENDS = {
  'ecld.result of a text': ['ecld.result("x")', 0, '{"ecld":1,"type":"text","data":"x","esr":'],
  'a value': ['7', 0, '{"ecld":1,"type":"json","data":7,"esr":null}'],
  'an array of 0 and a text, a value as any other': ['[0, "done"]', 0, '{"ecld":1,"type":"json","data":[0,"done"],"esr":null}'],
  'nothing': ['undefined', 0, '{"ecld":1,"type":"json","data":null,"esr":null}'],
  'a thrown ecld.result': ['throw ecld.result("thrown")', 0, '{"ecld":1,"type":"text","data":"thrown","esr":'],
  'an error whose args[0][0] is 0': ['const e = new Error("call revert"); e.args = [[0, 7]]; throw e', 4, 'BASE_EXCEPTION: Error: call revert'],
  'a thrown array of 0 and a text': ['throw [0, "chosen"]', 4, 'BASE_EXCEPTION: 0,chosen'],
  'a thrown null': ['throw null', 4, 'BASE_EXCEPTION: null'],
  'a rejected promise of a text': ['Promise.reject("plain")', 4, 'BASE_EXCEPTION: plain'],
  'a name that is not defined': ['notDefinedAnywhere', 1, 'SYSTEM_ERROR (ReferenceError): ReferenceError: notDefinedAnywhere is not defined'],
  'an EvalError': ['throw new EvalError("e")', 2, 'KEY_ERROR (EvalError): EvalError: e'],
  'a payload that does not parse': ['let x = 1 y', 3, 'SYNTAX_WARNING (SyntaxError): SyntaxError: Unexpected identifier'],
  'an Error': ['throw new Error("refused")', 4, 'BASE_EXCEPTION: Error: refused'],
  'a number refused': ['class StateNonceError extends Error {}; throw new StateNonceError("ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6.")', 36, 'ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6.'],
  'the commits\' limit': ['class StateLimitError extends Error {}; throw new StateLimitError("256")', 38, 'ESR_COMMIT_LIMIT_EXCEEDED: 256'],
  'the declared counts': ['class StateDeclaredError extends Error {}; throw new StateDeclaredError("ESR_GAS_LIMIT_EXCEEDED: n")', 34, 'ESR_GAS_LIMIT_EXCEEDED: n'],
  'the bound': ['class StateBoundError extends Error {}; throw new StateBoundError("CONTENT_TOO_LARGE: t")', 61, 'CONTENT_TOO_LARGE: t'],
  'no payload': ['', 5, 'Could not find the source file to execute'],
};

test('every end of a task but ecld.result\'s is the program\'s failure under the code of its class, with its own text', async () => {
  const { esrLocal, ecldState } = freshModules();
  esrLocal.install(ecldState, { caller: CALLER, filePrefix: null });
  const exec = require(path.join(SRC, 'etny_exec.js'));
  for (const [what, [payload, code, begins]] of Object.entries(TASK_ENDS)) {
    const [got, text] = await exec.executeTask(payload, '');
    assert.equal(got, code, what);
    assert.equal(typeof text, 'string', what);
    assert.ok(text.startsWith(begins), `${what}: ${text.slice(0, 120)}`);
  }
});

test('programEnd is the one function of a task, a first run and a step: ecld.result(x) of a step answers what return x answers', async () => {
  freshModules();
  const exec = require(path.join(SRC, 'etny_exec.js'));
  const ecldResult = exec.sessionBaseScope().ecld.result;
  assert.equal((await exec.programEnd(() => ecldResult('x', { state: false })))[0], 0);
  assert.deepEqual(await exec.programEnd(() => 7, true), [0, '7']);
  assert.deepEqual(await exec.programEnd(() => ecldResult({ a: 1 }, { state: false }), true), [0, '{"a":1}']);
  assert.deepEqual(await exec.programEnd(() => ({ a: 1 }), true), [0, '{"a":1}']);
  assert.deepEqual(await exec.programEnd(() => ecldResult('got q'), true), [0, 'got q']);
  assert.deepEqual(await exec.programEnd(() => undefined, true), [0, '']);
  assert.deepEqual(await exec.programEnd(() => ({ v: NaN, w: Infinity }), true), [0, '{"v":null,"w":null}']);
  assert.deepEqual(await exec.programEnd(() => 10n ** 20n, true), [0, '"100000000000000000000"']);
  assert.equal((await exec.programEnd(() => { throw [0, 'x']; }))[0], 4);
  assert.ok(ecldResult('x') instanceof exec.ProgramResult && !(ecldResult('x') instanceof Error));
  const session = fs.readFileSync(path.join(SRC, 'etny_session_exec.js'), 'utf8');
  assert.ok(session.includes('etny_exec.programEnd(() => handler(data), true)'));
  assert.ok(session.includes('etny_exec.executeTask(payloadData, inputData, this.scope)'));
});

test('a result\'s envelope writes NaN and the infinities as null: its text is one JSON text', async () => {
  freshModules();
  const exec = require(path.join(SRC, 'etny_exec.js'));
  for (const [payload, data] of [['ecld.result({ mean: NaN })', { mean: null }], ['ecld.result([Infinity, -Infinity])', [null, null]], ['({ v: NaN })', { v: null }]]) {
    const [code, text] = await exec.executeTask(payload, '');
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(text).data, data, payload);
    assert.ok(!/NaN|Infinity/.test(text), payload);
  }
});

// A session of `payload` over esr_local's MemSwift, its clock staged, its
// first run made: the session and the app.
async function sessionOf(payload) {
  const mods = freshModules();
  const { swift, land } = mods.esrLocal.install(mods.ecldState, { caller: CALLER, filePrefix: null });
  const app = new StubApp({ swift, bucket: BUCKET, orderId: 4101, challenge: 'ch', caller: CALLER, securelock: p384KeyPair(), land });
  await app.stageClock();
  const session = new mods.sessionExec.SecureLockSession(app, { orderId: 4101, closeAfterSeconds: 3600, maxMessages: 256 });
  assert.equal(await session.initialRun(payload, ''), null);
  return { ...mods, app, session };
}

// The ends of a step: [handler payload, code, the answer's beginning].
const STEP_ENDS = {
  'a return': ['ecld.onInput = (data) => ({ got: data })', 0, '{"got":"q"}'],
  'ecld.result': ['ecld.onInput = (data) => ecld.result({ got: data })', 0, '{"got":"q"}'],
  'a return of a text': ['ecld.onInput = (data) => "got " + data', 0, 'got q'],
  'ecld.result of a text': ['ecld.onInput = (data) => ecld.result("got " + data)', 0, 'got q'],
  'a thrown ecld.result': ['ecld.onInput = (data) => { throw ecld.result("got " + data); }', 0, 'got q'],
  'a return of nothing': ['ecld.onInput = () => undefined', 0, ''],
  'a return of NaN': ['ecld.onInput = () => ({ v: NaN })', 0, '{"v":null}'],
  'a name that is not defined': ['ecld.onInput = () => notDefinedAnywhere', 1, 'SYSTEM_ERROR (ReferenceError): ReferenceError: notDefinedAnywhere is not defined'],
  'an EvalError': ['ecld.onInput = (data) => { throw new EvalError(data); }', 2, 'KEY_ERROR (EvalError): EvalError: q'],
  'a SyntaxError': ['ecld.onInput = () => JSON.parse("{")', 3, 'SYNTAX_WARNING (SyntaxError): SyntaxError'],
  'an Error': ['ecld.onInput = async (data) => { throw new Error(data); }', 4, 'BASE_EXCEPTION: Error: q'],
  'an error whose args[0][0] is 0': ['ecld.onInput = () => { throw { args: [[0, "x"]] }; }', 4, 'BASE_EXCEPTION: [object Object]'],
  'a number refused': ['class StateNonceError extends Error {}; ecld.onInput = () => { throw new StateNonceError("ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6."); }', 36, 'ESR_IDEMPOTENCY: number 8 is not the next one; the next is 6.'],
  'the declared counts': ['class StateDeclaredError extends Error {}; ecld.onInput = () => { throw new StateDeclaredError("ESR_GAS_LIMIT_EXCEEDED: n"); }', 34, 'ESR_GAS_LIMIT_EXCEEDED: n'],
  'the commits\' limit': ['class StateLimitError extends Error {}; ecld.onInput = () => { throw new StateLimitError("256"); }', 38, 'ESR_COMMIT_LIMIT_EXCEEDED: 256'],
};

test('a step ends as a task of the same program would: each class of error under its code; a handler that ends with ecld.result(x) and one that returns x answer alike', async () => {
  for (const [what, [payload, code, begins]] of Object.entries(STEP_ENDS)) {
    const { session } = await sessionOf(`${payload}; "context"`);
    const [got, answer] = await session.handle(0, 'q');
    assert.equal(got, code, what);
    assert.ok(answer.startsWith(begins), `${what}: ${answer.slice(0, 120)}`);
  }
  const outputs = [];
  for (const payload of ['ecld.onInput = (data) => ecld.result({ got: data })', 'ecld.onInput = (data) => ({ got: data })']) {
    const { session, app } = await sessionOf(`${payload}; "context"`);
    const [code, answer] = await session.handle(0, 'q');
    await session.emit(0, code, answer);
    outputs.push(JSON.parse(await app.opened('session.output.0.securelock')).data);
  }
  assert.deepEqual(outputs, ['{"got":"q"}', '{"got":"q"}']);
});

// etny_exec.js compiled with `backend` in the place of ./serverless/backend
// (a function that throws, as a require that fails), and the session
// executor compiled over it.
function sessionOver(backend) {
  const compile = (file, standIns) => {
    const full = path.join(SRC, file);
    const fromSrc = Module.createRequire(full);
    const compiled = { exports: {} };
    new Function('require', 'module', 'exports', '__filename', '__dirname', fs.readFileSync(full, 'utf8'))(
      (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name]() : fromSrc(name)), compiled, compiled.exports, full, SRC);
    return compiled.exports;
  };
  const exec = compile('etny_exec.js', { './serverless/backend': backend });
  return compile('etny_session_exec.js', { './etny_exec': () => exec });
}

test('a session\'s first run goes the task\'s road in the session\'s scope: a backend that did not load ends it under 28, an empty required configuration value under 32', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const config = { orderId: 4101, closeAfterSeconds: 3600, maxMessages: 256 };
  const run = async (sessionExec) => {
    const mods = freshModules();
    const { swift, land } = mods.esrLocal.install(mods.ecldState, { caller: CALLER, filePrefix: null });
    const app = new StubApp({ swift, bucket: BUCKET, orderId: 4101, challenge: 'ch', caller: CALLER, securelock: p384KeyPair(), land });
    await app.stageClock();
    const result = await sessionExec.runSession(app, config, 'ecld.onInput = (d) => d; "context"', '');
    return { result, names: await app.names() };
  };
  const broken = sessionOver(() => { throw new TypeError('backend.js reads a property of undefined'); });
  const loaded = await run(broken);
  assert.equal(loaded.result[0], 28);
  assert.ok(loaded.result[1].startsWith('BACKEND IMPORT ERROR: TypeError: backend.js reads a property of undefined'));
  assert.ok(!loaded.names.includes('session.ready.securelock'));
  const saved = process.env.ESR_CONTRACT_ADDRESS;
  process.env.ESR_CONTRACT_ADDRESS = '';
  try {
    const empty = await run(sessionOver(() => { throw Object.assign(new Error("Cannot find module './serverless/backend'"), { code: 'MODULE_NOT_FOUND' }); }));
    assert.equal(empty.result[0], 32);
    assert.ok(empty.result[1].startsWith('ENCLAVE CONFIG ERROR: required value(s) empty inside the enclave: ESR_CONTRACT_ADDRESS'));
  } finally {
    if (saved === undefined) delete process.env.ESR_CONTRACT_ADDRESS; else process.env.ESR_CONTRACT_ADDRESS = saved;
  }
});

test('a text leaves the securelock as UTF-8 with each lone surrogate as a backslash, u and four lower-case hex digits; a result that is no string as its string form', async () => {
  assert.deepEqual(resultBytes('a\uD800b\uDC00c\uD83D\uDE00'), Buffer.from('a\\ud800b\\udc00c\u{1F600}', 'utf8'));
  assert.deepEqual(resultBytes(5), Buffer.from('5'));
  const { esrLocal } = freshModules();
  const app = new StubApp({ swift: new esrLocal.MemSwift(null), bucket: BUCKET, orderId: 7, challenge: 'ch', caller: CALLER, securelock: p384KeyPair() });
  await app.pushForTrustedzone('bad \uDCFF byte', 'result.txt');
  assert.equal(await app.opened('result.txt.securelock'), 'bad \\udcff byte');
  await app.pushForTrustedzone(5, 'result_code.txt');
  assert.equal(await app.opened('result_code.txt.securelock'), '5');
});

// The template compiled off SGX with `executeTask` in the place of
// etny_exec's, under a process environment `env`, the options it configures
// the state module with passed through `configured`: its EtnySecureLock
// after its hand-over with the clock, a payload and an input staged under Kf.
function templateRun(executeTask, env = {}, { configured = (options) => options } = {}) {
  const mods = freshModules();
  let source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
  source = source.split('__ETNY_CHAIN_ID__').join('31337').replace(/__[A-Z][A-Z0-9_]*__/g, '');
  source = `${source.slice(0, source.lastIndexOf('\n(async () => {\n    let failed = false;'))}\nmodule.exports = { EtnySecureLock };\n`;
  const real = require(path.join(SRC, 'etny_exec.js'));
  const standIns = {
    './ecld_state': { ...mods.ecldState, configure: (options) => mods.ecldState.configure(configured(options)) },
    './etny_exec': { ...real, executeTask },
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: FIXED_START_MODULE,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const proc = { env, execPath: FIXED_START_EXEC_PATH, on() {}, stdout: {}, stderr: {}, exit() {} };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name)), compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  const swift = new mods.esrLocal.MemSwift(null);
  const app = new compiled.exports.EtnySecureLock(swift);
  app.etny_bucket = BUCKET;
  app.order_id = 4101n;
  app.task_binding = { order_id: 4101, challenge: 'cccccccccccccccccccc' };
  app.channel = new s2.HandoverChannel({ kf: Buffer.alloc(32, 1), kb: Buffer.alloc(32, 2) });
  // The request digest key the order's checksums are made under, of which the
  // securelock holds a Buffer of its own.
  const key = Buffer.alloc(32, 3);
  app.request_digest_key = Buffer.from(key);
  app._metadata = { payload_metadata_obj: { has_checksum: true, checksum: requestDigest(key, 'payload', 'p') }, input_metadata_obj: { has_checksum: true, checksum: requestDigest(key, 'input', 'i'), ipfs_hash: 'QmInput' }, session: false };
  let counter = 0;
  for (const [name, text] of [[s2.CLOCK_OBJECT, `{"order_id":4101,"block":5,"hash":"${'ab'.repeat(32)}"}`], ['payload.etny.securelock', 'p'], ['input.txt.securelock', 'i']]) {
    swift._store.set(`${BUCKET}/${name}`, s2.sealObject({ key: app.channel.kf, direction: s2.FORWARD, name, counter, plaintext: Buffer.from(text) }));
    counter += 1;
  }
  return app;
}

test('the binding goes on a result of code 0 alone: a failure\'s text that parses as an envelope stays as it is', async () => {
  const envelope = '{"ecld":1,"type":"text","data":"x","esr":null}';
  const result = templateRun(async () => [0, envelope]);
  await logged(() => result.execute());
  assert.deepEqual(JSON.parse(result.task_result), { ecld: 1, type: 'text', data: 'x', esr: null, order_id: 4101, challenge: 'cccccccccccccccccccc' });
  const failed = templateRun(async () => [4, envelope]);
  await logged(() => failed.execute());
  assert.equal(failed.task_result, envelope);
});

// fn()'s value and the texts console.log wrote while it ran.
async function logged(fn) {
  const lines = [];
  const log = console.log;
  console.log = (...args) => { lines.push(args.join(' ')); };
  try {
    return { value: await fn(), lines };
  } finally {
    console.log = log;
  }
}

// The trustedzone's reading of a result text under code 0 on order 4101 of
// challenge cccccccccccccccccccc (handover.json objects.plaintexts.result):
// an envelope where it is one JSON text, nested at most 512 deep, whose
// outermost value is an object with ecld a number of value 1; an envelope
// whose order_id is no number of the order's value or whose challenge is
// not the run's ends 20; any other text ends 0.
function endUnderCodeZero(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return 0;
  }
  const depth = (v) => (v !== null && typeof v === 'object' ? 1 + Math.max(0, ...Object.values(v).map(depth)) : 0);
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.ecld !== 1 || depth(value) > 512) return 0;
  return value.order_id === 4101 && value.challenge === 'cccccccccccccccccccc' ? 0 : 20;
}

test('handover.json objects.resultVectors as far as a securelock writes them: the reading of each vector\'s text, and every code-0 result of the securelock an envelope bound to its order that ends 0', { skip: handover === null ? notHeld() : false }, async () => {
  for (const c of handover.objects.resultVectors.cases) {
    if (c.text === undefined) continue;
    assert.equal(endUnderCodeZero(c.text), c.ends, c.name);
  }
  for (const payload of ['ecld.result("x")', 'ecld.result({ data: NaN })', '({ ok: true })', '"done"']) {
    const app = templateRun(async (p, i) => require(path.join(SRC, 'etny_exec.js')).executeTask(payload, i));
    await logged(() => app.execute());
    assert.equal(app.task_code, 0, payload);
    assert.equal(endUnderCodeZero(app.task_result), 0, payload);
    assert.equal(JSON.parse(app.task_result).order_id, 4101, payload);
  }
});

test('esrFetch throws what its reads throw: a key the caller may not read and a pointer of no CID kind end the program under 4, a read not answered is made again; ecld.result\'s own attachment stays best effort', async () => {
  const { ecldState, esrLocal } = freshModules();
  const exec = require(path.join(SRC, 'etny_exec.js'));
  const answered = require(path.join(SRC, 'answered.js'));
  const run = { answer: (call, what) => answered.untilAnswered(call, what, { wait: async () => {} }) };
  const { swift, contract } = esrLocal.install(ecldState, { caller: '0x' + '11'.repeat(20), filePrefix: null, run });
  await new ecldState.StateRegistry().commit('profile', () => ({ n: 1 }));
  const configured = (caller) => esrLocal.install(ecldState, { caller, filePrefix: null, swift, contract, run });
  configured('0x' + '22'.repeat(20));
  let [code, text] = await exec.executeTask("esrFetch('profile')", '');
  assert.equal(code, 4);
  assert.match(text, /^BASE_EXCEPTION: Error: caller 0x2{40} has no read permission on state key 'profile'/);
  configured('0x' + '11'.repeat(20));
  const getState = contract.getState.bind(contract);
  contract.getState = async () => {
    const values = [9, `0x${'ab'.repeat(32)}`, require('ethers').ethers.BigNumber.from(1), require('ethers').ethers.BigNumber.from(1)];
    return Object.assign(values, { kind: 9, digest: values[1], version: values[2], committedBlock: values[3] });
  };
  [code, text] = await exec.executeTask("esrFetch('profile')", '');
  assert.equal(code, 4);
  assert.match(text, /^BASE_EXCEPTION: Error: ESR entry 0x[0-9a-f]{64} holds a pointer of no CID kind \(kind 9\)/);
  [code, text] = await exec.executeTask("ecld.result('done', { keys: ['profile'] })", '');
  assert.equal(code, 0);
  assert.equal(JSON.parse(text).data, 'done');
  let unanswered = 2;
  contract.getState = async (...args) => {
    if (unanswered > 0) {
      unanswered -= 1;
      throw new Error('502 Bad Gateway');
    }
    return getState(...args);
  };
  configured('0x' + '11'.repeat(20));
  [code, text] = await exec.executeTask("esrFetch('profile')", '');
  assert.equal(code, 0);
  assert.equal(unanswered, 0);
  assert.deepEqual(JSON.parse(text).esr.entries.map((e) => e.state), [{ n: 1 }]);
});

test('a plain task\'s saves leave in save envelopes, session.output.<n> from 0, before its result; a record whose callerUsed is not the attested caller ends it under 35', async (t) => {
  const REGISTRY = `0x${'00'.repeat(19)}e5`;
  // The start names the state registry in the process the executor's module reads.
  stateRegistryNamed(t, REGISTRY);
  for (const forged of [false, true]) {
    let ecldState = null;
    // Where `forged`, the state module is configured with another caller
    // than the one the template attests, so its records carry it.
    const configured = forged ? (options) => ({ ...options, caller: '0x' + 'ee'.repeat(20) }) : (options) => options;
    const app = templateRun(async () => {
      ecldState = require(path.join(SRC, 'ecld_state.js'));
      const registry = new ecldState.StateRegistry();
      registry.commit('first', () => ({ n: 1 }));
      await registry.commit('second', () => ({ n: 2 }));
      return [0, '{"ecld":1,"type":"text","data":"x","esr":null}'];
    }, {}, { configured });
    // The registry the template configures, read through esr_local's chain.
    app.w3 = new (emulation().MemContract)(null, { chainId: 31337, registry: REGISTRY }).provider;
    app.identity_private_key_pem = 'template test identity';
    app.task_caller = CALLER;
    app.task_declared = { commits: 3, newKeys: 3 };
    await logged(() => app.execute());
    assert.equal(app.outputs, 2);
    const envelopes = [];
    for (let n = 0; n < 2; n += 1) {
      const name = `session.output.${n}.securelock`;
      const read = s2.readObject(app.swiftStreamService._store.get(`${BUCKET}/${name}`), { key: app.channel.kb, direction: s2.BACK, name, last: null });
      envelopes.push(JSON.parse(read.plaintext.toString('utf8')));
    }
    assert.deepEqual(envelopes.map((e) => [e.ack, e.code, e.data, e.esr.commits[0].keyHash, e.esr.commits[0].callerUsed]),
      [[0, 0, '', require('ethers').ethers.utils.id('first'), CALLER], [0, 0, '', require('ethers').ethers.utils.id('second'), CALLER]]);
    // The module is closed once the program ended.
    await assert.rejects(new ecldState.StateRegistry().commit('third', () => ({})), ecldState.StatePermissionError);
    if (forged) {
      assert.equal(app.task_code, 35);
      assert.equal(app.task_result, ecldState.FORGED_RUN_TEXT);
    } else {
      assert.equal(app.task_code, 0);
      assert.deepEqual(JSON.parse(app.task_result), { ecld: 1, type: 'text', data: 'x', esr: null, order_id: 4101, challenge: 'cccccccccccccccccccc' });
    }
  }
});

test('TaskStatus names the codes the securelock ends with: 61 among them, no 40', () => {
  const { TaskStatus } = require(path.join(SRC, 'task_status.js'));
  assert.equal(TaskStatus.CONTENT_TOO_LARGE, 61);
  assert.ok(!Object.values(TaskStatus).includes(40));
});
