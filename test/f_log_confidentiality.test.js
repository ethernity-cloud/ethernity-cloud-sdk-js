// What the nodenithy securelock writes to its stdout and stderr, which the
// node's container log keeps and the operator reads. The data owner's
// payload, input and result reach this enclave sealed and leave it sealed
// for the trustedzone; none of them, nothing of
// a session's inputs, outputs and summary, and no key is written there, and
// of the mark of the program's start only the clock's block number. The
// template and its modules write only through console (asserted below), so
// every console method is captured as console formats it (util.format)
// while the template's securelock runs:
//
//   - a plain task that succeeds, and one whose result is not text;
//   - a payload that throws an error quoting its input, and one that does
//     not parse;
//   - an uncaught exception and an unhandled rejection carrying data, a run
//     that fails, and a failure report that fails;
//   - a session's input, output and summary, and a session input the store
//     puts in the place of session.control and of session.config.
//
// securelock.js.tmpl starts its run at load and carries the build's tokens:
// its text is read, the tokens are rendered (a testnet_cas network without a
// ValidatorRegistry), the statement that starts the run is exported as
// main(), and the rest is compiled with a require that resolves from the
// securelock's src/ and a process of the test's own (its environment, the
// handlers the template registers, its exit code). The hand-over's objects
// are the securelock's ECH2 objects under keys of the test's own, the object
// store is esr_local's MemSwift, SwiftStreamService a class that answers the
// test's store, and dotenv by an object without a function (the template
// calls none of it), so a template that calls dotenv.config or dotenv.parse
// does not load.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const util = require('util');
const crypto = require('crypto');
const Module = require('module');
const { SRC, CLOCK_BLOCK, CLOCK_HASH, clockText, freshModules, p384KeyPair, settle, stateRegistryNamed } = require('./helpers/securelock_app');
const { requestDigest } = require('./helpers/request_digest');

const TEMPLATE = path.join(SRC, 'securelock.js.tmpl');
const BUCKET = 'etny-suite-v3';
const ORDER_ID = 4101;
const CHALLENGE = 'k7p2x9qv4m1zr8t3hw6n';
const RENDERED = Object.freeze({
  __ETNY_NETWORK_TYPE__: 'testnet_cas',
  __ETNY_BUCKET__: BUCKET,
  __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
  __ETNY_SMART_CONTRACT_ADDRESS__: '0x00000000000000000000000000000000000000A1',
  __ETNY_IMAGE_REGISTRY_ADDRESS__: '0x00000000000000000000000000000000000000B2',
  __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '',
  __ETNY_CHAIN_ID__: '8995',
  __ETNY_WEB3_PROVIDER__: 'http://rpc.invalid',
});
// The statement at the end of the template that starts the run.
const START = '\n(async () => {\n    let failed = false;';

const PAYLOAD = 'zq9PAYLOADsecret';
const INPUT = 'zq9INPUTsecret';
const RESULT = 'zq9RESULTsecret';
const SESSION_INPUT = 'zq9SESSIONinput';
const SESSION_OUTPUT = 'zq9OUTPUTsecret';
const SECRETS = [PAYLOAD, INPUT, RESULT];
const METHODS = ['log', 'info', 'debug', 'error', 'warn', 'trace', 'dir'];

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
// The request digest key of the test's orders, under which their checksums
// are made (test/helpers/request_digest.js).
const REQUEST_DIGEST_KEY = crypto.createHash('sha256').update('the orders\' request digest key').digest();

const SUITE2 = require(path.join(SRC, 'suite2_handover.js'));

// The template compiled off SGX: its EtnySecureLock, reportFailure and
// main() (the statement that starts the run), the process it was given, and
// the securelock modules it loaded. `store()` answers each construction of
// SwiftStreamService; `more` holds further stand-ins of its modules.
function loadTemplate({ store = null, more = {} } = {}) {
  const mods = freshModules();
  let source = fs.readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n');
  for (const [token, value] of Object.entries(RENDERED)) source = source.split(token).join(value);
  assert.ok(!/__[A-Z][A-Z0-9_]*__/.test(source), 'every token of the template is rendered');
  const start = source.lastIndexOf(START);
  assert.notEqual(start, -1, 'the template ends with the statement that starts the run');
  const tail = source.slice(start + 1);
  const end = tail.lastIndexOf('})();');
  assert.equal(tail.slice(end).trim(), '})();');
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock, reportFailure, main: ${tail.slice(1, end + 1)} };\n`;

  const storeOf = store || (() => new mods.esrLocal.MemSwift());
  const standIns = {
    dotenv: Object.freeze({}),
    './swift_stream_service': class SwiftStreamService {
      constructor() { return storeOf(); }
    },
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    // The global folders and, below, node's path as the image's fixed start
    // gives them: the template's first statements check both.
    module: Object.freeze({ globalPaths: Object.freeze(['/usr/local/lib/node']) }),
    ...more,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const handlers = {};
  const proc = {
    env: {},
    execPath: '/usr/local/bin/node',
    handlers,
    exitCode: undefined,
    on(event, fn) { handlers[event] = fn; return proc; },
    exit(code) { proc.exited = code; },
  };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  return { ...compiled.exports, process: proc, mods };
}

// fn()'s value and every text console wrote while it ran, each method's
// arguments formatted as console formats them.
async function written(fn) {
  const lines = [];
  const saved = Object.fromEntries(METHODS.map((name) => [name, console[name]]));
  for (const name of METHODS) console[name] = (...args) => { lines.push(util.format(...args)); };
  try {
    return { value: await fn(), lines };
  } finally {
    Object.assign(console, saved);
  }
}

// Neither a secret nor its first ten characters (the part of a text a JSON
// parse error quotes) is in any line.
function assertNothingOf(lines, secrets, what) {
  const text = lines.join('\n');
  for (const secret of secrets) {
    assert.ok(!text.includes(secret.slice(0, 10)), `${what}: ${secret} is not written`);
  }
}

// An order handed to the template's securelock after its hand-over: the
// channel of the two directions' keys, the clock, the payload and the input
// staged as the trustedzone's ECH2 forward objects under Kf, the order
// metadata their checksums under REQUEST_DIGEST_KEY, of which the securelock
// holds a Buffer of its own, the task binding task.securelock's. stage()
// puts a session object as the trustedzone stages it; back() opens the
// securelock's back object under Kb as the trustedzone does; `more` as
// loadTemplate takes it.
function order({ payload, input = INPUT, store = null, session = false, more = {} } = {}) {
  const L = loadTemplate({ store, more });
  const swift = new L.mods.esrLocal.MemSwift();
  const sl = p384KeyPair();
  const app = new L.EtnySecureLock(swift);
  app.identity_private_key_pem = sl.privateKeyPem;
  app.order_id = BigInt(ORDER_ID);
  app.task_binding = { order_id: ORDER_ID, challenge: CHALLENGE };
  app.request_digest_key = Buffer.from(REQUEST_DIGEST_KEY);
  const kf = crypto.randomBytes(32);
  const kb = crypto.randomBytes(32);
  app.channel = new SUITE2.HandoverChannel({ kf, kb });
  app._metadata = {
    image_metadata: 'v3:QmSecurelock:etny-suite-trustedzone',
    payload_metadata_obj: { has_checksum: true, checksum: requestDigest(REQUEST_DIGEST_KEY, 'payload', payload) },
    input_metadata_obj: { has_checksum: true, checksum: requestDigest(REQUEST_DIGEST_KEY, 'input', input), ipfs_hash: 'QmInput' },
    session,
  };
  const put = (name, bytes) => { swift._store.set(`${BUCKET}/${name}`, Buffer.from(bytes)); };
  const get = (name) => swift._store.get(`${BUCKET}/${name}`);
  let counter = 0;
  const stage = (base, text) => {
    const name = `${base}.securelock`;
    put(name, SUITE2.sealObject({ key: kf, direction: SUITE2.FORWARD, name, counter, plaintext: Buffer.from(text, 'utf8') }));
    counter += 1;
  };
  stage('task.clock', clockText(ORDER_ID));
  stage('payload.etny', payload);
  stage('input.txt', input);
  // The store puts the object of session object `from` in the place of `to`.
  const copy = (from, to) => put(`${to}.securelock`, get(`${from}.securelock`));
  const back = (name) => {
    const read = SUITE2.readObject(get(name), { key: kb, direction: SUITE2.BACK, name, last: null });
    return read.why === null ? read.plaintext.toString('utf8') : null;
  };
  return { ...L, app, swift, sl, get, stage, copy, back };
}

// The line of a result: its code and the length in UTF-8 bytes of the text
// String() gives it, or 'not text' where String() throws.
const resultLine = (code, result) => {
  let text;
  try {
    text = String(result);
  } catch (e) {
    return `TASK RESULT: code ${code}, not text`;
  }
  return `TASK RESULT: code ${code}, ${Buffer.byteLength(text, 'utf8')} bytes`;
};

// No line holds the SHA-256 of any of `texts` in hex, of either case.
function assertNoDigestOf(lines, texts, what) {
  const text = lines.join('\n').toLowerCase();
  for (const t of texts) assert.ok(!text.includes(sha256(String(t))), `${what}: no line holds the SHA-256 of ${JSON.stringify(String(t).slice(0, 16))}`);
}

async function until(cond, what) {
  for (let i = 0; i < 100000 && !cond(); i += 1) await Promise.resolve();
  assert.ok(cond(), what);
}

async function ticks(t, n, ms = 2000) {
  for (let i = 0; i < n; i += 1) {
    t.mock.timers.tick(ms);
    await settle();
  }
}

const sourceNames = () => fs.readdirSync(SRC).filter((n) => n.endsWith('.js') || n.endsWith('.tmpl')).sort();
const sourceLines = (name) => fs.readFileSync(path.join(SRC, name), 'utf8').replace(/\r\n/g, '\n').split('\n');

test('the template and its modules write to stdout and stderr only through console', () => {
  for (const name of sourceNames()) {
    const writes = sourceLines(name).filter((line) => /process\.std(out|err)|process\._rawDebug|fs\.writeSync\(\s*[12]\b|util\.(debuglog|inspect)|\/dev\/std(out|err)/.test(line));
    if (name === 'securelock.js.tmpl') {
      // The two lines that make stdout and stderr blocking.
      assert.equal(writes.length, 2);
      for (const line of writes) {
        assert.match(line.trim(), /^try \{ if \(process\.(stdout|stderr)\._handle && process\.\1\._handle\.setBlocking\) process\.\1\._handle\.setBlocking\(true\); \} catch \(e\) \{\}$/);
      }
    } else {
      assert.deepEqual(writes, [], name);
    }
  }
});

test('the template and its modules hold no commented-out console call', () => {
  for (const name of sourceNames()) {
    const commented = sourceLines(name).map((line) => line.trim())
      .filter((line) => /^(\/\/|\*|\/\*).*\bconsole\.(log|info|debug|error|warn|trace|dir)\s*\(/.test(line));
    assert.deepEqual(commented, [], name);
  }
});

test('a plain task that succeeds: its payload, input and result are not written; the result is logged as its code and its length', async () => {
  const o = order({ payload: `'${PAYLOAD}'; ecld.result('${RESULT}:' + ecld.input)` });
  const { value, lines } = await written(async () => {
    const executed = await o.app.execute();
    await o.app.saveResult();
    return executed;
  });
  assertNothingOf(lines, SECRETS, 'a SUCCESS');
  assert.equal(value, true);
  assert.equal(o.app.task_code, 0);
  const envelope = JSON.parse(o.app.task_result);
  assert.equal(envelope.data, `${RESULT}:${INPUT}`);
  assert.equal(envelope.order_id, ORDER_ID);
  assert.equal(o.back('result.txt.securelock'), o.app.task_result);
  assert.ok(lines.includes(resultLine(0, o.app.task_result)), 'the TASK RESULT line');
  // Of the mark only the block's number is written.
  assert.equal(o.back('run.started.securelock'), clockText(ORDER_ID));
  assert.ok(lines.includes(`Program start marked at block ${CLOCK_BLOCK}`));
  assertNothingOf(lines, [CLOCK_HASH], 'the mark');
});

test('a result that is not text is logged as its code and "not text"', async () => {
  const etnyExec = require(path.join(SRC, 'etny_exec.js'));
  const o = order({ payload: `'${PAYLOAD}'`, more: { './etny_exec': { ...etnyExec, executeTask: async () => [4, Object.create(null)] } } });
  const { value, lines } = await written(() => o.app.execute());
  assert.equal(value, true);
  assert.equal(o.app.task_code, 4);
  assert.ok(lines.includes('TASK RESULT: code 4, not text'), 'the TASK RESULT line');
  assert.equal(resultLine(4, o.app.task_result), 'TASK RESULT: code 4, not text');
});

test('a thrown value that is no result, one of a code 0 and a number among them, is the program\'s failure: logged by class, its text the result, sealed', async () => {
  const NUMBER = '7310925418063';
  const o = order({ payload: `'${PAYLOAD}'; throw { args: [[0, ${NUMBER}]] }` });
  const { value, lines } = await written(async () => {
    const executed = await o.app.execute();
    await o.app.saveResult();
    return executed;
  });
  assertNothingOf(lines, [...SECRETS, NUMBER], 'a thrown object');
  assert.equal(value, true);
  assert.equal(o.app.task_code, 4);
  assert.equal(o.app.task_result, 'BASE_EXCEPTION: [object Object]');
  assert.equal(o.back('result.txt.securelock'), o.app.task_result);
  assert.ok(lines.includes('Error in payload execution: Object'));

  const bare = order({ payload: `'${PAYLOAD}'; throw Object.create(null)` });
  const second = await written(async () => {
    const executed = await bare.app.execute();
    await bare.app.saveResult();
    return executed;
  });
  assertNothingOf(second.lines, SECRETS, 'a thrown value String() does not convert');
  assert.equal(second.value, true);
  assert.deepEqual([bare.app.task_code, bare.app.task_result], [4, 'BASE_EXCEPTION: object']);
  assert.equal(bare.back('result.txt.securelock'), 'BASE_EXCEPTION: object');
});

test('a payload that throws an error quoting its input, and one that does not parse: the error is logged by class, its message and stack are the result', async () => {
  const { TaskStatus } = require(path.join(SRC, 'task_status.js'));
  const throwing = order({ payload: `'${PAYLOAD}'; throw new Error('the input ' + ecld.input + ' is refused')` });
  const first = await written(() => throwing.app.execute());
  assertNothingOf(first.lines, SECRETS, 'an error quoting the input');
  assert.equal(first.value, true);
  assert.equal(throwing.app.task_code, TaskStatus.BASE_EXCEPTION);
  assert.match(throwing.app.task_result, new RegExp(`^BASE_EXCEPTION: Error: the input ${INPUT} is refused\\n`));
  assert.ok(first.lines.includes('Error in payload execution: Error'));

  const unparsed = order({ payload: `let marker = 1 ${PAYLOAD}` });
  const second = await written(() => unparsed.app.execute());
  assertNothingOf(second.lines, SECRETS, 'a payload that does not parse');
  assert.equal(second.value, true);
  assert.equal(unparsed.app.task_code, TaskStatus.SYNTAX_WARNING);
  assert.match(unparsed.app.task_result, new RegExp(`Unexpected identifier '${PAYLOAD}'`));
  assert.ok(second.lines.includes('Error in payload execution: SyntaxError'));
});

test('an uncaught exception and an unhandled rejection carrying data are logged by class', async () => {
  const L = loadTemplate();
  const { lines } = await written(() => {
    L.process.handlers.uncaughtException(new Error(`the input ${INPUT} is refused`));
    L.process.handlers.uncaughtException(INPUT);
    L.process.handlers.unhandledRejection(new TypeError(`${RESULT} is not a function`));
    L.process.handlers.unhandledRejection(RESULT);
  });
  assertNothingOf(lines, SECRETS, 'the process handlers');
  assert.deepEqual(lines, [
    'uncaught exception: Error',
    'uncaught exception: string',
    'unhandled rejection: TypeError',
    'unhandled rejection: string',
  ]);
});

test('a run that fails and a failure report that fails are logged by class', async () => {
  const failing = loadTemplate({ store: () => { throw new Error(`the store refused ${RESULT}`); } });
  const run = await written(() => failing.main());
  assertNothingOf(run.lines, SECRETS, 'a run that fails');
  // Before the ready object nothing is written, and the exit status is 0.
  assert.equal(failing.process.exitCode, undefined);
  assert.ok(run.lines.includes('securelock failed: Error'));
  assert.ok(run.lines.includes('cannot report failure: enclave died before initialization'));

  const L = loadTemplate();
  const app = new L.EtnySecureLock(new L.mods.esrLocal.MemSwift());
  app.task_code = 4;
  app.task_result = `BASE_EXCEPTION: ${INPUT}`;
  app.saveResult = async () => { throw new Error(`the store refused ${RESULT}`); };
  const report = await written(() => L.reportFailure(app, new Error(INPUT)));
  assertNothingOf(report.lines, SECRETS, 'a failure report that fails');
  assert.deepEqual(report.lines, ['could not report the failure result: Error']);
});

test('an error of the ESR wallet\'s address and of the state registry\'s configuration is logged by its class, none of its text', async (t) => {
  stateRegistryNamed(t, `0x${'00'.repeat(19)}e5`);
  const L = loadTemplate();
  const app = new L.EtnySecureLock(new L.mods.esrLocal.MemSwift());
  // An identity key whose text cannot be read: the derivation throws an error that carries data.
  app.identity_private_key_pem = { toString() { throw new Error(`the key ${INPUT} cannot be read`); } };
  const wallet = await written(() => app.emitEsrWalletAddress());
  assertNothingOf(wallet.lines, [INPUT], 'the ESR wallet\'s error');
  assert.deepEqual(wallet.lines, ['ESR_WALLET_ERROR: Error']);
  // A start whose state registry is no address: the state module refuses it.
  process.env.ESR_CONTRACT_ADDRESS = `not an address ${INPUT}`;
  const other = loadTemplate();
  const refused = new other.EtnySecureLock(new other.mods.esrLocal.MemSwift());
  const state = await written(() => refused.configureStateRegistry());
  assertNothingOf(state.lines, [INPUT], 'the state registry\'s error');
  assert.deepEqual(state.lines, ['ESR_STATE_ERROR: could not configure StateRegistry: Error']);
});

test('a payload refused on a start that keeps saved state is logged without its text and without the parser\'s message', async (t) => {
  stateRegistryNamed(t, `0x${'00'.repeat(19)}e5`);
  for (const payload of [`let marker = 1 ${PAYLOAD}`, `hello("${PAYLOAD}"); '${INPUT}'`, `'${PAYLOAD}'; ecld.result('${RESULT}')`]) {
    const o = order({ payload });
    o.app.task_caller = null;
    o.app.task_declared = { commits: 1, newKeys: 1 };
    const { value, lines } = await written(async () => {
      const executed = await o.app.execute();
      await o.app.saveResult();
      return executed;
    });
    assertNothingOf(lines, SECRETS, `a refused payload: ${payload}`);
    assert.ok(!lines.some((l) => /Unexpected|SyntaxError|\(1:\d+\)/.test(l)), payload);
    assert.ok(lines.includes('payload refused: it is not one call of a backend function with literal arguments'), payload);
    assert.equal(value, true);
    assert.deepEqual([o.app.task_code, o.app.task_result], [5, 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments']);
    assert.equal(o.back('run.started.securelock'), clockText(ORDER_ID), 'the mark before the end');
  }
});

test('a session whose run fails and whose saves cannot be closed logs the second error by its class', async () => {
  const L = loadTemplate();
  const { StubApp, p384KeyPair: keyPair } = require('./helpers/securelock_app');
  const swift = new L.mods.esrLocal.MemSwift();
  const app = new StubApp({ swift, bucket: BUCKET, orderId: ORDER_ID, challenge: CHALLENGE, caller: null, securelock: keyPair() });
  app.markStart = async () => { throw new Error(`the clock ${INPUT} is refused`); };
  L.mods.ecldState.finish = async () => { throw new Error(`the saves of ${RESULT} are not closed`); };
  const { value, lines } = await written(() => L.mods.sessionExec.runSession(app, { orderId: ORDER_ID, closeAfterSeconds: 3600, maxMessages: 1 }, PAYLOAD, INPUT));
  assertNothingOf(lines, SECRETS, 'a session whose saves are not closed');
  assert.ok(lines.includes('session executor failed: Error'));
  assert.ok(lines.includes('session: saves not closed: Error'));
  assert.equal(value[0], 1);
});

const SESSION_PAYLOAD = `'${PAYLOAD}';
ecld.onInput = async (data) => 'reply to ' + data + ': ${SESSION_OUTPUT}';
'context'`;
const SESSION_CONFIG = JSON.stringify({ order_id: ORDER_ID, close_after_seconds: 3600, max_messages: 256 });

test('a session: its input, its output and its summary are not written; the summary is logged as the result\'s code and length', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const o = order({ payload: SESSION_PAYLOAD, session: true });
  o.stage('session.config', SESSION_CONFIG);
  o.stage('session.input.0', SESSION_INPUT);
  const { value, lines } = await written(async () => {
    const executing = o.app.execute();
    await until(() => o.get('session.output.0.securelock') !== undefined, 'output 0 staged');
    o.stage('session.control', 'close');
    await ticks(t, 1);
    return executing;
  });
  assertNothingOf(lines, [...SECRETS, SESSION_INPUT, SESSION_OUTPUT, CLOCK_HASH], 'a session');
  assert.ok(!lines.join('\n').includes(o.app.task_result), 'the summary is not written');
  assert.equal(value, true);
  const output = JSON.parse(o.back('session.output.0.securelock'));
  assert.equal(output.data, `reply to ${SESSION_INPUT}: ${SESSION_OUTPUT}`);
  assert.equal(o.app.task_code, 0);
  assert.deepEqual(JSON.parse(o.app.task_result), { session: 'v1', reason: 'CLOSED', seen: 1, processed: 1, emitted: 1, unprocessed: [] });
  assert.ok(lines.includes('session: finalizing'));
  assert.ok(lines.includes(resultLine(0, o.app.task_result)));
});

test('no line of a run holds the SHA-256 of its result\'s text, of its payload or of its input, as hex: a plain task that succeeds, one whose program fails and a session\'s summary', async (t) => {
  const successPayload = `'${PAYLOAD}'; ecld.result('${RESULT}:' + ecld.input)`;
  const success = order({ payload: successPayload });
  const ran = await written(async () => { await success.app.execute(); await success.app.saveResult(); });
  assert.equal(success.app.task_code, 0);
  assert.ok(ran.lines.includes(resultLine(0, success.app.task_result)));
  assertNoDigestOf(ran.lines, [success.app.task_result, successPayload, INPUT], 'a task that succeeds');

  const failingPayload = `'${PAYLOAD}'; throw new Error('the input ' + ecld.input + ' is refused')`;
  const failing = order({ payload: failingPayload });
  const failed = await written(async () => { await failing.app.execute(); await failing.app.saveResult(); });
  assert.equal(failing.app.task_code, 4);
  assert.ok(failed.lines.includes(resultLine(4, failing.app.task_result)));
  assertNoDigestOf(failed.lines, [failing.app.task_result, failingPayload, INPUT], 'a task whose program fails');

  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const session = order({ payload: SESSION_PAYLOAD, session: true });
  session.stage('session.config', SESSION_CONFIG);
  session.stage('session.input.0', SESSION_INPUT);
  const closed = await written(async () => {
    const executing = session.app.execute();
    await until(() => session.get('session.output.0.securelock') !== undefined, 'output 0 staged');
    session.stage('session.control', 'close');
    await ticks(t, 1);
    return executing;
  });
  assert.equal(closed.value, true);
  assert.ok(closed.lines.includes(resultLine(0, session.app.task_result)));
  assertNoDigestOf(closed.lines, [session.app.task_result, SESSION_PAYLOAD, INPUT, SESSION_INPUT, JSON.parse(session.back('session.output.0.securelock')).data], 'a session\'s summary');
});

test('a session input the store puts in the place of session.control is not written', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const o = order({ payload: SESSION_PAYLOAD, session: true });
  o.stage('session.config', SESSION_CONFIG);
  o.stage('session.input.0', SESSION_INPUT);
  o.copy('session.input.0', 'session.control');
  const { value, lines } = await written(async () => {
    const executing = o.app.execute();
    await until(() => o.get('session.output.0.securelock') !== undefined, 'output 0 staged');
    o.stage('session.control', 'close');
    await ticks(t, 1);
    return executing;
  });
  assertNothingOf(lines, [...SECRETS, SESSION_INPUT, SESSION_OUTPUT], 'a session input as the control');
  assert.equal(value, true);
  assert.equal(JSON.parse(o.app.task_result).reason, 'CLOSED');
  assert.ok(lines.includes('session.control.securelock does not open under the hand-over\'s key (name)'));
});

test('a session input the store puts in the place of session.config is not written', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { TaskStatus } = require(path.join(SRC, 'task_status.js'));
  const o = order({ payload: SESSION_PAYLOAD, session: true });
  o.stage('session.input.0', SESSION_INPUT);
  o.copy('session.input.0', 'session.config');
  const { value, lines } = await written(() => o.app.execute());
  assertNothingOf(lines, [...SECRETS, SESSION_INPUT, SESSION_OUTPUT], 'a session input as the config');
  assert.equal(value, false);
  assert.equal(o.app.task_code, TaskStatus.SIGNATURE_ERROR);
  assert.equal(o.app.task_result, 'INVALID CONFIG SIGNATURE');
  assert.ok(lines.includes('session.config.securelock does not open under the hand-over\'s key (name)'));
  assert.equal(o.get('run.started.securelock'), undefined, 'no mark');
});

test('errorClass and resultLength', () => {
  const { errorClass, resultLength } = require(path.join(SRC, 'log_text.js'));
  class StateFault extends Error {}
  assert.equal(errorClass(new StateFault(INPUT)), 'StateFault');
  assert.equal(errorClass({ constructor: { name: INPUT } }), 'Object');
  assert.equal(errorClass(Object.create(null)), 'object');
  assert.equal(errorClass(new Proxy({}, { getPrototypeOf() { throw new Error(INPUT); } })), 'object');
  assert.equal(errorClass(INPUT), 'string');
  assert.equal(errorClass(null), 'null');
  assert.equal(errorClass(undefined), 'undefined');
  assert.equal(resultLength(RESULT), `${RESULT.length} bytes`);
  assert.equal(resultLength('é'), '2 bytes');
  assert.equal(resultLength(''), '0 bytes');
  assert.equal(resultLength(Object.create(null)), 'not text');
  assert.equal(Object.keys(require(path.join(SRC, 'log_text.js'))).join(), 'errorClass,resultLength');
});
