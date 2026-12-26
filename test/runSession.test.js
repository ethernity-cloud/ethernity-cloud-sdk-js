// ecld-run's run of mode session (run.js openSession, SessionRun) over the
// stand-in runner and its handle (helpers/runner_standin.js), whose enums
// are the runner's at RUNNER_COMMIT; the tests skip where no checkout holds
// the commit. The flags of a session and the refusals made before a key is
// asked for, the calls of a session's run in their order, the inputs and
// their answers, the end, the signals, --json, the runner's lines and the
// exit status. Nothing reaches a chain, a network or the process.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

const run = require('../run.js');
const {
  parseArgs, UsageError, HELP, SESSION_FORM, ROWS_BOUGHT, MESSAGES_MOST, RUNNER_LACKS, NO_ANSWER, ORDER_NOTE, SESSION_LEFT,
  REQUEST_LEFT, ORDER_LEFT, INTERRUPTED_SESSION, HANDED_OVER, DATASET_FLAGS, NO_SEND, SESSION_FLAGS, SEND_TEXT,
  SAVED_STATE_PAYLOAD, HANDLE_CALLS, INTERRUPT_SIGNALS,
} = run;
const { PYTHON_NOT_READ } = require('../pynithy/pythonBackend.js');
const { specJson, notHeld } = require('./helpers/litvmCheckout.js');
const { runnerEnums, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');
const { sessionRun, PROJECT, IPFS } = require('./helpers/session_run.js');

const driven = runnerFile('enums.js') === null ? runnerNotHeld() : false;
const SESSION = ['--mode', 'session'];
const PAYLOAD = 'ecld.onInput = hello';
const TWO = [...SESSION, '--expected-inputs', '2', '--send', 'first', '--send', 'second', PAYLOAD];
const SAVED = `${PROJECT}ESR_ENABLED=true\n`;
const BACKEND = 'function hello(msg = "World") { return "Hello " + msg; }\nmodule.exports = { hello };\n';
const SUMMARY = { success: true, resultTaskCodeInt: 0, resultTaskCode: 'SUCCESS', result: 'session summary', unanswered: [] };

// An Error of `message` whose reason is `reason`.
const reasoned = (message, reason) => Object.assign(new Error(message), { reason });
// The names of the calls of a run.
const names = (r) => r.calls.map((c) => c[0]);
// Whether `signals` holds no listener of the signals a session's run hears.
const noListener = (signals) => INTERRUPT_SIGNALS.every((signal) => signals.listenerCount(signal) === 0);

let enums = null;

test('--send takes the next argument as its text unless it is an option; --send=<text> takes a text of any beginning', () => {
  assert.deepEqual(parseArgs(['--ipfs', IPFS, '--send', 'x', '--send', '-1', '--send', '- x']).opts.send, ['x', '-1', '- x']);
  assert.deepEqual(parseArgs(['--ipfs', IPFS, '--send=--x', '--send=', '--send=a=b']).opts.send, ['--x', '', 'a=b']);
  for (const argv of [['--send'], ['--send', '--terminate'], ['--send', '--close'], ['--send', '-x']]) {
    assert.throws(() => parseArgs(['--ipfs', IPFS, ...argv]), { constructor: UsageError, message: SEND_TEXT }, argv.join(' '));
  }
  assert.equal(parseArgs(['--ipfs', IPFS, '--terminate']).opts.terminate, true);
  assert.deepEqual(parseArgs(['--ipfs', IPFS]).opts.send, []);
});

test('the lines of a session\'s run stand letter for letter', () => {
  assert.equal(SESSION_FORM, 'this dApp keeps saved state: a session\'s payload names its input handler, a function of src/serverless/backend.js: ecld.onInput = handler. Nothing was sent.');
  assert.equal(ROWS_BOUGHT(2, 2, 1), 'the inputs given and the place kept for the close row need more input rows than this request buys: 2 + 1 against 2 x 1 = 2 in each direction. Raise --relays-per-hour or, where it is not given, --expected-inputs. Nothing was sent.');
  assert.equal(MESSAGES_MOST(256, 257), 'a session takes 256 inputs at the most, and 257 were given. Nothing was sent.');
  assert.equal(RUNNER_LACKS('runSession'), `the runner this command loaded holds no runSession(): ecld-run needs a newer @ethernity-cloud/runner (${require('../package.json').dependencies['@ethernity-cloud/runner']}).`);
  assert.equal(NO_ANSWER(1, 4, 60), 'input 1 (row 4) has no answer after 60 s of chain time: no further input is sent.');
  assert.equal(ORDER_NOTE(7), 'session order 7 is open, and while it runs it is paid by its hours: the runner\'s attachSession(7) takes it up from another run.');
  assert.equal(SESSION_LEFT(7), 'this run leaves session order 7 as it stands, and a session that runs is paid by its hours: the runner\'s attachSession(7) gives its handle, whose close() and terminate() end it.');
  assert.equal(REQUEST_LEFT(12), 'where request 12 of this run still stands on the chain it holds its escrow, which the runner\'s cancelRequest(12) returns while the request has no running order; its listRequests() names the order a node placed on it, and its attachSession(<order id>) takes that order up: one that waits for its approval it approves, which then runs and is paid by its hours, or, where its end lies too near to run, rejects.');
  assert.equal(ORDER_LEFT(7, 12), 'the runner read order 7 as placed on request 12 of this run, and no handle of it was made; where the request still stands on the chain it holds its escrow, which the runner\'s cancelRequest(12) returns while the request has no running order; its attachSession(7) takes the order up: one that waits for its approval it approves, which then runs and is paid by its hours, or, where its end lies too near to run, rejects.');
  assert.equal(INTERRUPTED_SESSION, 'if this run had handed over its request, it may be on the chain with its escrow: the runner\'s listRequests() names this wallet\'s requests, and its cancelRequest(<id>) returns the escrow of one that has no running order; its listSessions() names this wallet\'s session orders that run, and its attachSession(<order id>) takes one up.');
  assert.equal(HANDED_OVER, 'if this run had handed over a transaction, it may still be mined; ');
  assert.equal(DATASET_FLAGS, '--input and --input-text give a task\'s input dataset: a session takes its inputs with --send');
  assert.equal(NO_SEND, 'a session through ecld-run sends the inputs --send gives: give one at least');
  assert.equal(SESSION_FLAGS, '--send and --terminate belong to a run of mode session');
  assert.equal(SEND_TEXT, '--send takes a text; a text that begins with a dash is given as --send=<text>');
});

test('no fixed text of a session\'s run and no line of HELP states what an end bills', () => {
  const texts = [SESSION_FORM, ROWS_BOUGHT(1, 2, 3), MESSAGES_MOST(1, 2), NO_ANSWER(1, 2, 3), ORDER_NOTE(7), SESSION_LEFT(7), REQUEST_LEFT(12),
    ORDER_LEFT(7, 12), INTERRUPTED_SESSION, HANDED_OVER, DATASET_FLAGS, NO_SEND, SESSION_FLAGS, SEND_TEXT, HELP];
  for (const text of texts) {
    for (const words of ['hours served', 'billed', 'paid for its', 'paid up to', 'whole hours']) assert.ok(!text.includes(words), `${words}: ${text}`);
  }
});

test.describe('a session\'s run over the stand-in runner', { skip: driven }, () => {
  test.before(async () => { enums = await runnerEnums(); });

  test('a session of two inputs: the quote, runSession, each input sent, its seconds read, its answer waited for and the outputs polled, then close(true), a poll and the status; no run()', async (t) => {
    const r = await sessionRun(t, enums, TWO);
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(names(r), ['construct', 'initializeStorage', 'quoteTask', 'runSession',
      'sendInput', 'remainingSeconds', 'awaitOutput', 'pollOutputs', 'sendInput', 'remainingSeconds', 'awaitOutput', 'pollOutputs',
      'close', 'pollOutputs', 'getStatus']);
    const [, quoted] = r.named('quoteTask')[0];
    assert.equal(quoted.execution.mode, 'session');
    const [, resources, securelock, code, node, trustedzone, options] = r.named('runSession')[0];
    assert.deepEqual(resources, quoted);
    assert.deepEqual([securelock, code, node, trustedzone], ['demo', PAYLOAD, '', 'etny-nodenithy-testnet-pox20']);
    assert.deepEqual(options, { v2: { maxPricePerCuHourWei: 5n } });
    assert.deepEqual(r.named('sendInput').map((c) => c[1]), ['first', 'second']);
    assert.deepEqual(r.named('awaitOutput').map((c) => c.slice(1)), [[{ orderId: 7, position: 0 }, 4000], [{ orderId: 7, position: 1 }, 4000]]);
    assert.deepEqual(r.named('close'), [['close', true]]);
    assert.deepEqual(r.named('run'), []);
    for (const line of ['inputs     : 2', 'order      : 7 (DO request 12)', 'input      : 1 of 2 is input row 0', 'input      : 2 of 2 is input row 1',
      'output     : row 100, answering input row 0, status ok', 'answer 0', 'output     : row 101, answering input row 1, status ok', 'answer 1',
      'rows       : 2 output rows of the session on the chain; this run printed 2 outputs', 'result     :', 'session summary']) {
      assert.ok(r.out.includes(line), line);
    }
    assert.ok(r.out.indexOf('sending    : input 2 of 2; the runner\'s sendInput sends it once the session has started, waiting for the start to the order\'s start deadline') > r.out.indexOf('answer 0'));
    assert.ok(r.out.some((l) => l.startsWith('ending     : close(); ')));
    assert.deepEqual(r.err, [`ecld-run: ${ORDER_NOTE(7)}`]);
    assert.ok(!r.out.some((l) => l.startsWith('input      : <empty>')));
  });

  test('nothing is read or sent before the flags and the inputs a session takes are held: each refusal ends with status 2 over its line before the runner is loaded', async (t) => {
    for (const [args, line, usage] of [
      [[...SESSION, '--send', 'x', '--input', 'data.json', PAYLOAD], DATASET_FLAGS, true],
      [[...SESSION, '--send', 'x', '--input-text', 'a', PAYLOAD], DATASET_FLAGS, true],
      [[...SESSION, PAYLOAD], NO_SEND, true],
      [['--send', 'x', 'hello()'], SESSION_FLAGS, true],
      [['--terminate', 'hello()'], SESSION_FLAGS, true],
      [[...SESSION, '--send', 'a', '--send', 'b', PAYLOAD], ROWS_BOUGHT(2, 2, 1), false],
      [[...SESSION, '--relays-per-hour', '1000', ...Array(257).fill(['--send', 'x']).flat(), PAYLOAD], MESSAGES_MOST(256, 257), false],
      [[...SESSION, ...Array(257).fill(['--send', 'x']).flat(), PAYLOAD], MESSAGES_MOST(256, 257), false],
    ]) {
      const r = await sessionRun(t, enums, args, { env: {} });
      assert.equal(r.status, 2, line);
      assert.equal(r.err.length, 1, line);
      assert.ok(usage ? r.err[0].startsWith(`ecld-run: ${line}\n\n`) : r.err[0] === `ecld-run: ${line}`, r.err[0]);
      assert.equal(r.loaded, 0, line);
      assert.deepEqual(r.calls, [], line);
      assert.deepEqual(r.out, [], line);
    }
  });

  test('the rows of session-rows.json\'s close vector: of a request that admits 2 rows one input passes and two are refused', async (t) => {
    const vector = specJson('session-rows.json');
    if (vector === null) { t.skip(notHeld()); return; }
    const { admitted } = vector.bounds.closeVector;
    const passes = await sessionRun(t, enums, [...SESSION, '--relays-per-hour', String(admitted), '--send', 'a', PAYLOAD]);
    assert.equal(passes.status, 0, passes.err.join('\n'));
    const refused = await sessionRun(t, enums, [...SESSION, '--relays-per-hour', String(admitted), '--send', 'a', '--send', 'b', PAYLOAD]);
    assert.deepEqual([refused.status, refused.err], [2, [`ecld-run: ${ROWS_BOUGHT(2, admitted, 1)}`]]);
  });

  test('the session cases of execution-spec.json\'s relays: their rows less one inputs pass and one more is refused, of 256 inputs or more the most a session takes', async (t) => {
    const spec = specJson('execution-spec.json');
    if (spec === null) { t.skip(notHeld()); return; }
    const cases = spec.relays.cases.filter((c) => c.mode === 'session');
    assert.equal(cases.length, 3);
    for (const c of cases) {
      const flags = [...SESSION, '--duration-hours', String(c.durationHours), '--expected-inputs', String(c.expectedInputs), '--expected-commits', String(c.expectedCommits)];
      const rows = c.relaysPerHour * c.durationHours;
      const most = Math.min(rows - 1, 256);
      const sends = (n) => Array(n).fill(['--send', 'x']).flat();
      const passes = await sessionRun(t, enums, [...flags, ...sends(most), PAYLOAD]);
      assert.equal(passes.status, 0, `${c.name}: ${passes.err.join('\n')}`);
      assert.equal(passes.named('sendInput').length, most, c.name);
      const refused = await sessionRun(t, enums, [...flags, ...sends(most + 1), PAYLOAD]);
      const line = most + 1 > 256 ? MESSAGES_MOST(256, most + 1) : ROWS_BOUGHT(most + 1, c.relaysPerHour, c.durationHours);
      assert.deepEqual([refused.status, refused.err], [2, [`ecld-run: ${line}`]], c.name);
    }
  });

  test('a --relays-per-hour given is the figure the inputs are counted against', async (t) => {
    const passes = await sessionRun(t, enums, [...SESSION, '--relays-per-hour', '4', '--send', 'a', '--send', 'b', '--send', 'c', PAYLOAD]);
    assert.equal(passes.status, 0, passes.err.join('\n'));
    const refused = await sessionRun(t, enums, [...SESSION, '--relays-per-hour', '3', '--send', 'a', '--send', 'b', '--send', 'c', PAYLOAD]);
    assert.deepEqual(refused.err, [`ecld-run: ${ROWS_BOUGHT(3, 3, 1)}`]);
  });

  test('on a project that keeps saved state a session\'s assignment of a backend function is sent, and every other payload ends with status 2 over the session\'s line before the runner is loaded', async (t) => {
    for (const payload of ['ecld.onInput = hello', '___etny_on_input___ = hello']) {
      const sent = await sessionRun(t, enums, [...SESSION, '--send', 'x', payload], { envFile: SAVED, backend: BACKEND });
      assert.equal(sent.status, 0, sent.err.join('\n'));
      assert.equal(sent.named('runSession')[0][3], payload);
    }
    for (const payload of ['hello("x")', 'ecld.onInput = (m) => hello(m)', 'ecld.onInput = esrFetch', 'function f(m) { return m; } ecld.onInput = f', 'ecld.onInput = missing']) {
      const refused = await sessionRun(t, enums, [...SESSION, '--send', 'x', payload], { envFile: SAVED, backend: BACKEND, env: {} });
      assert.deepEqual([refused.status, refused.err, refused.loaded], [2, [`ecld-run: ${SESSION_FORM}`], 0], payload);
    }
    const task = await sessionRun(t, enums, ['ecld.onInput = hello'], { envFile: SAVED, backend: BACKEND, env: {} });
    assert.deepEqual([task.status, task.err], [2, [`ecld-run: ${SAVED_STATE_PAYLOAD}`]]);
  });

  test('a session on a Pynithy project with saved state prints PYTHON_NOT_READ once and sends the payload; with saved state off, and to another dApp\'s securelock, a script is sent', async (t) => {
    const pynithy = `${PROJECT.replace('Nodenithy', 'Pynithy')}ESR_ENABLED=true\n`;
    const script = 'hello(); "a script"';
    const on = await sessionRun(t, enums, [...SESSION, '--send', 'x', script], { envFile: pynithy });
    assert.equal(on.status, 0, on.err.join('\n'));
    assert.equal(on.out.filter((l) => l === PYTHON_NOT_READ).length, 1);
    assert.equal(on.named('runSession')[0][3], script);
    for (const [args, envFile] of [[[], PROJECT], [['--securelock', 'another-dapp'], SAVED]]) {
      const r = await sessionRun(t, enums, [...SESSION, '--send', 'x', ...args, script], { envFile, backend: BACKEND });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.equal(r.named('runSession')[0][3], script);
    }
  });

  test('a loaded runner that lacks a call of a session\'s run, its mark or the handle\'s class ends the session with status 2 over the runner\'s line before a key is asked for; a load that throws ends it with status 1', async (t) => {
    for (const [scene, call] of [
      ...HANDLE_CALLS.map((c) => [{ sessionWithout: [c] }, c]),
      [{ without: ['runSession'] }, 'runSession'],
      [{ without: [run.SESSION_RUNNER_MARK] }, run.SESSION_RUNNER_MARK],
      [{ noSessionClass: true }, 'EthernityCloudSession'],
    ]) {
      const r = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene, env: {} });
      assert.deepEqual([r.status, r.err, r.calls], [2, [`ecld-run: ${RUNNER_LACKS(call)}`], []], call);
    }
    const thrown = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { loadError: new Error('no such module') } });
    assert.equal(thrown.status, 1);
    assert.match(thrown.err[0], /^ecld-run: the runner package is not installed or is too old .*: no such module$/);
    const task = await sessionRun(t, enums, ['--bid-wei', '1', 'hello()'], { scene: { sessionWithout: ['terminate'], noSessionClass: true, without: ['runSession'] } });
    assert.equal(task.status, 0, task.err.join('\n'));
    assert.deepEqual(names(task), ['construct', 'initializeStorage', 'run']);
  });

  test('the quote is asked once before runSession; one that fails ends with status 1, says once that nothing was sent and sends no request; with --bid-wei none is asked', async (t) => {
    const failed = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { quote: new Error('a session takes 2 at least') } });
    assert.equal(failed.status, 1);
    assert.deepEqual(failed.err, ['ecld-run: the quote failed: a session takes 2 at least. Nothing was sent.']);
    assert.deepEqual(failed.named('runSession'), []);
    const bid = await sessionRun(t, enums, [...SESSION, '--bid-wei', '3', '--send', 'x', PAYLOAD]);
    assert.equal(bid.status, 0, bid.err.join('\n'));
    assert.deepEqual(bid.named('quoteTask'), []);
    assert.deepEqual(bid.named('runSession')[0][6], { v2: { maxPricePerCuHourWei: 3n } });
  });

  test('a runSession that throws prints its error, then what the run left by the ids the error names, or how the wallet\'s requests are found where it names none and does not end in "Nothing was sent."', async (t) => {
    for (const [error, lines] of [
      [new Error('the terms are refused. Nothing was sent.'), []],
      [new Error('the add was not found'), [INTERRUPTED_SESSION]],
      [Object.assign(new Error('no node took request 12'), { doRequestId: 12, orderId: null }), [REQUEST_LEFT(12)]],
      [Object.assign(new Error('order 7 ended'), { doRequestId: 12, orderId: 7 }), [ORDER_LEFT(7, 12)]],
    ]) {
      const signals = new EventEmitter();
      const r = await sessionRun(t, enums, [...SESSION, '--send', 'x', '--json', PAYLOAD], { scene: { sessionError: error }, signals });
      assert.equal(r.status, 1);
      assert.deepEqual(r.err.filter((l) => l.startsWith('ecld-run: ')), [`ecld-run: run failed: ${error.message}`, ...lines.map((l) => `ecld-run: ${l}`)]);
      assert.deepEqual(r.out, []);
      assert.ok(noListener(signals));
    }
  });

  test('every way out after the handle goes through the end: an error of a send, of the wait, of the seconds or of the poll, and a wait that answers null, each printed, no further input, the end once and the summary', async (t) => {
    const ways = [
      [{ sends: [reasoned('Session 7: the rows of this purchase are used; nothing was sent.', 'rows-used')] }, 'ecld-run: Session 7: the rows of this purchase are used; nothing was sent.'],
      [{ sends: [new Error('the send failed')] }, 'ecld-run: the send failed'],
      [{ answers: [reasoned('The program of order 7 ended before its session opened', 'program-ended')] }, 'ecld-run: The program of order 7 ended before its session opened'],
      [{ answers: [null] }, `ecld-run: ${NO_ANSWER(1, 0, 4000)}`],
      [{ throws: { remainingSeconds: new Error('the read failed') } }, 'ecld-run: the read failed'],
      [{ throws: { pollOutputs: new Error('the poll failed') } }, 'ecld-run: the poll failed'],
    ];
    for (const end of ['close', 'terminate']) {
      for (const [session, line] of ways) {
        const signals = new EventEmitter();
        const r = await sessionRun(t, enums, [...TWO.slice(0, -1), ...(end === 'terminate' ? ['--terminate'] : []), PAYLOAD], { scene: { session }, signals });
        assert.equal(r.status, 1, line);
        assert.ok(r.err.includes(line), `${end}: ${line}: ${r.err.join('\n')}`);
        assert.equal(r.named('sendInput').length, 1, line);
        assert.deepEqual(r.named(end), [[end, true]], line);
        assert.deepEqual(r.named(end === 'close' ? 'terminate' : 'close'), [], line);
        assert.ok(r.out.includes('result     :'), line);
        assert.ok(noListener(signals));
      }
    }
  });

  test('an end that throws prints its error and the line of a session left as it stands; an error after the end answered prints its line and the summary, the end called once', async (t) => {
    const signals = new EventEmitter();
    const thrown = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { session: { throws: { close: new Error('the close failed') } } }, signals });
    assert.equal(thrown.status, 1);
    assert.deepEqual(thrown.err.slice(-2), ['ecld-run: the close failed', `ecld-run: ${SESSION_LEFT(7)}`]);
    assert.ok(!thrown.out.includes('result     :'));
    assert.ok(noListener(signals));
    const after = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { session: { throws: { getStatus: new Error('the status failed') } } }, signals });
    assert.equal(after.status, 1);
    assert.ok(after.err.includes('ecld-run: the status failed'));
    assert.ok(after.out.includes('result     :') && after.out.includes('session summary'));
    assert.equal(after.named('close').length, 1);
    assert.ok(!after.err.includes(`ecld-run: ${SESSION_LEFT(7)}`));
    assert.ok(noListener(signals));
  });

  test('a signal while the answer is waited for, while the close is in flight or while runSession is in flight makes no end, names what the run leaves and asks the exit for 130; the listener is taken off', async (t) => {
    for (const [during, signal, line] of [
      ['awaitOutput', 'SIGINT', HANDED_OVER + SESSION_LEFT(7)],
      ['close', 'SIGTERM', HANDED_OVER + SESSION_LEFT(7)],
      ['runSession', 'SIGHUP', INTERRUPTED_SESSION],
    ]) {
      const signals = new EventEmitter();
      const added = [];
      signals.on('newListener', (name) => added.push(name));
      const r = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { session: { inside: { [during]: () => signals.emit(signal) } } }, signals });
      assert.equal(r.status, 130, during);
      assert.deepEqual(r.exits, [130], during);
      assert.equal(r.err[r.err.length - 1], `ecld-run: interrupted; ${line}`, during);
      const callNames = names(r);
      assert.equal(callNames[callNames.length - 1], during, during);
      assert.deepEqual(r.named('terminate'), [], during);
      assert.ok(during === 'close' || r.named('close').length === 0, during);
      assert.deepEqual(added.filter((name) => INTERRUPT_SIGNALS.includes(name)).sort(), [...INTERRUPT_SIGNALS].sort(), during);
      assert.ok(noListener(signals), during);
      assert.ok(!r.out.includes('result     :'), during);
    }
  });

  test('a task\'s run puts no listener on the signals', async (t) => {
    const signals = new EventEmitter();
    const added = [];
    signals.on('newListener', (name) => added.push(name));
    const r = await sessionRun(t, enums, ['--bid-wei', '1', 'hello()'], { signals });
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(added, []);
  });

  test('each answer is waited for the seconds left of the order, or --timeout\'s where they are fewer', async (t) => {
    for (const [args, seconds] of [[[], 4000], [['--timeout', '60'], 60], [['--timeout', '9000'], 4000]]) {
      const r = await sessionRun(t, enums, [...SESSION, ...args, '--send', 'x', PAYLOAD]);
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.equal(r.named('awaitOutput')[0][2], seconds, args.join(' '));
    }
  });

  test('each output is printed once, in its row\'s order: its row, the input row it answers, its status, an error row\'s code and name, its why where it is not null, its data', async (t) => {
    const answer = { position: 5, ack: 0, status: 'ok', code: 0, name: null, data: 'the answer' };
    const polled = [
      { position: 6, ack: 2, status: 'ok', code: 0, name: null, data: null, why: 'pointer' },
      { position: 4, ack: -1, status: 'ok', code: 0, name: null, data: 'unprompted', why: null },
      { position: 3, ack: 9, status: 'error', code: 50, name: 'input-malformed', data: null, why: null },
    ];
    const r = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD], { scene: { session: { answers: [answer], polls: [polled, [answer]] } } });
    assert.equal(r.status, 0, r.err.join('\n'));
    const printed = r.out.filter((l) => l.startsWith('output     :') || ['the answer', 'unprompted'].includes(l));
    assert.deepEqual(printed, [
      'output     : row 3, answering input row 9, status error, code 50 (input-malformed)',
      'output     : row 4, answering no input, status ok', 'unprompted',
      'output     : row 5, answering input row 0, status ok', 'the answer',
      'output     : row 6, answering input row 2, status ok, why pointer',
    ]);
  });

  test('--json: the standard output holds one document of the order, its request, the inputs, the outputs, the summary and the status; every other line, the runner\'s among them, is on the error output', async (t) => {
    const r = await sessionRun(t, enums, ['--json', ...TWO]);
    assert.equal(r.status, 0, r.err.join('\n'));
    const document = JSON.parse(r.out.join('\n'));
    assert.deepEqual(Object.keys(document), ['order_id', 'do_request_id', 'inputs', 'outputs', 'summary', 'status']);
    assert.equal(document.order_id, 7);
    assert.equal(document.do_request_id, 12);
    assert.deepEqual(document.inputs, [{ orderId: 7, position: 0 }, { orderId: 7, position: 1 }]);
    assert.deepEqual(document.outputs.map((o) => o.position), [100, 101]);
    assert.deepEqual(document.summary, SUMMARY);
    assert.equal(document.status.outputs, 2);
    for (const prefix of ['network    :', 'order      :', 'output     :', '[INIT] Session order 7 is processing', 'result     :']) {
      assert.ok(r.err.some((l) => l.startsWith(prefix)), prefix);
    }
  });

  test('the runner\'s lines told inside runSession, sendInput and close stand once each on the standard output, and on the error output with --json', async (t) => {
    const told = ['[INIT] Session order 7 is processing', '          Session input 0 is its input row 0', '          The close row of session 7 is on the chain.'];
    const plain = await sessionRun(t, enums, [...SESSION, '--send', 'x', PAYLOAD]);
    for (const line of told) assert.equal(plain.out.filter((l) => l === line).length, 1, line);
    const json = await sessionRun(t, enums, ['--json', ...SESSION, '--send', 'x', PAYLOAD]);
    for (const line of told) assert.deepEqual([json.err.filter((l) => l === line).length, json.out.filter((l) => l === line).length], [1, 0], line);
  });

  test('the exit status: 0 where each input was answered ok and the summary succeeded; 1 for an error row, a why, no answer, a summary that failed and none; with --terminate 0 for any summary', async (t) => {
    const error = { position: 100, ack: 0, status: 'error', code: 50, name: 'input-malformed', data: null, why: null };
    const pointer = { position: 100, ack: 0, status: 'ok', code: 0, name: null, data: null, why: 'pointer' };
    for (const [args, session, status] of [
      [TWO, {}, 0],
      [TWO, { answers: [error] }, 1],
      [TWO, { answers: [pointer] }, 1],
      [TWO, { answers: [null] }, 1],
      [TWO, { summary: { ...SUMMARY, success: false } }, 1],
      [TWO, { summary: null }, 1],
      [[...TWO.slice(0, -1), '--terminate', PAYLOAD], { summary: { ...SUMMARY, success: false } }, 0],
      [[...TWO.slice(0, -1), '--terminate', PAYLOAD], { summary: null }, 1],
    ]) {
      const r = await sessionRun(t, enums, args, { scene: { session } });
      assert.equal(r.status, status, `${JSON.stringify(session)}: ${r.err.join('\n')}`);
    }
  });

  test('the count\'s line names the output rows getStatus() answers and the outputs the run printed; a summary\'s task code and its unanswered rows are printed', async (t) => {
    const status = { orderId: 7, running: false, sessionStatus: 3, terminated: false, remainingSeconds: 0, admitted: 6, inputs: 3, outputs: 3, unanswered: [], outputsGiven: 2 };
    const summary = { ...SUMMARY, success: false, resultTaskCodeInt: 33, resultTaskCode: 'NOT_ANSWERED', unanswered: [{ orderId: 7, position: 1 }] };
    const r = await sessionRun(t, enums, TWO, { scene: { session: { status, summary } } });
    assert.ok(r.out.includes('rows       : 3 output rows of the session on the chain; this run printed 2 outputs'));
    assert.ok(r.out.includes('task code  : 33 (NOT_ANSWERED)'));
    assert.ok(r.out.includes('unanswered : input rows 1, which no output answers'));
  });
});
