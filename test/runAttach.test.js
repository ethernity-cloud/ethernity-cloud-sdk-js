// ecld-run's roads of a session beside a session in one run: --attach
// (run.js takeUp, SessionRun.takenUp), --sessions (listSessionsOf), --close,
// and the rule of a run's end (SessionRun.endOf) of every run of a session,
// over the stand-in runner and its handle (helpers/runner_standin.js), whose
// enums are the runner's at RUNNER_COMMIT; the tests skip where no checkout
// holds the commit. Nothing reaches a chain, a network or the process.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

const run = require('../run.js');
const {
  parseArgs, UsageError, HELP, ATTACH_DOES, WAYS_ON, ORDER_NOTE, SESSION_LEFT, REQUEST_LEFT, ORDER_LEFT, READING, TAKING_UP,
  OTHER_ORDER, INTERRUPTED_SESSION, HANDED_OVER, SESSIONS_READ, NO_SEND, SESSION_FLAGS, TWO_ENDS, ATTACH_PAYLOAD,
  ATTACH_IPFS, SESSIONS_ALONE, DATASET_FLAGS, RUNNER_LACKS, INTERRUPT_SIGNALS, SESSION_FORM, ROWS_BOUGHT, MESSAGES_MOST,
  NO_ANSWER, SEND_TEXT, SAVED_STATE_PAYLOAD,
} = run;
const { runnerEnums, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');
const { sessionRun, PROJECT, IPFS } = require('./helpers/session_run.js');

const driven = runnerFile('enums.js') === null ? runnerNotHeld() : false;
const ATTACH = ['--attach', '7'];
const SESSION = ['--mode', 'session'];
const PAYLOAD = 'ecld.onInput = hello';
const KEPT = `${PROJECT}EXEC_SESSION_KEEP_OPEN=true\n`;
const SUMMARY = { success: true, resultTaskCodeInt: 0, resultTaskCode: 'SUCCESS', result: 'session summary', unanswered: [] };
const STATUS = { orderId: 7, running: true, sessionStatus: 1, terminated: false, remainingSeconds: 3000, admitted: 6, inputs: 2, outputs: 1, unanswered: [1], outputsGiven: 1 };
const HELD = { handles: [{ orderId: 7, position: 0 }, { orderId: 7, position: 1 }], polls: [[{ position: 2, ack: 0, status: 'ok', code: 0, name: null, data: 'the answer', why: null }]], status: STATUS };

// An Error of `message` whose reason is `reason`.
const reasoned = (message, reason) => Object.assign(new Error(message), { reason });
// The names of the calls of a run.
const names = (r) => r.calls.map((c) => c[0]);
// Whether `signals` holds no listener of the signals a road of a session hears.
const noListener = (signals) => INTERRUPT_SIGNALS.every((signal) => signals.listenerCount(signal) === 0);
// The lines of a run's error output that begin "ecld-run: ".
const said = (r) => r.err.filter((l) => l.startsWith('ecld-run: '));

let enums = null;

test('the lines of a session\'s ends and of --attach stand letter for letter', () => {
  const A = 'ecld-run --attach 7 reads the session and sends it no input and no close row; without --send it approves no order, and of an order that still waits for its approval --close and --terminate send nothing. With --send it approves the order where it still waits for its approval, which then runs and is paid by its hours, or rejects it where its end lies too near to run, and the runner says what became of its request.';
  const B = 'While the session takes inputs, --attach 7 --send <text> gives it inputs and the run then ends it by its close row, unless --keep-open or the execution\'s session.keepOpen has the run leave it open; --attach 7 --close ends it by its close row; --attach 7 --terminate by a termination. Of a session whose inputs are closed, --attach 7 --close prints the summary and sends no close row.';
  const anyOrder = A.replace('--attach 7 ', '--attach <order id> ');
  assert.equal(ATTACH_DOES(7), A);
  assert.equal(WAYS_ON(7), B);
  assert.equal(ORDER_NOTE(7), `session order 7 is open, and while it runs it is paid by its hours. ${A} ${B}`);
  assert.equal(SESSION_LEFT(7), `this run leaves order 7 as it stands, and a session that runs is paid by its hours. ${A} ${B}`);
  assert.equal(REQUEST_LEFT(12), `where request 12 of this run still stands on the chain it holds its escrow, which the runner's cancelRequest(12) returns while the request has no running order; the runner's listRequests() names the order a node placed on it. ${anyOrder}`);
  assert.equal(ORDER_LEFT(7, 12), `the runner read order 7 as placed on request 12 of this run, and no handle of it was made; where the request still stands on the chain it holds its escrow, which the runner's cancelRequest(12) returns while the request has no running order. ${A}`);
  assert.equal(READING(7), 'reading order 7: the runner\'s attachSession is asked to approve nothing.');
  assert.equal(TAKING_UP(7), 'taking up order 7: the runner\'s attachSession approves the order where it still waits for its approval, which then runs and is paid by its hours, or rejects it where its end lies too near to run.');
  assert.equal(INTERRUPTED_SESSION, `if this run had handed over its request, it may be on the chain with its escrow: the runner's listRequests() names this wallet's requests, and its cancelRequest(<id>) returns the escrow of one that has no running order; ecld-run --sessions lists this wallet's session orders that run. ${anyOrder}`);
  assert.equal(OTHER_ORDER(9, 7), 'the runner gave a handle of order 9 where this run named order 7: this run sends that order nothing and makes no end of it.');
  assert.equal(SESSIONS_READ, 'nothing was sent: --sessions reads the chain alone.');
  assert.equal(NO_SEND, 'a run of mode session that ends its session gives one --send at least; with --keep-open and no --send it opens the session and leaves it open');
  assert.equal(SESSION_FLAGS, '--send, --close and --terminate belong to a session: a run of mode session, or --attach');
  assert.equal(TWO_ENDS, '--close, --terminate and --keep-open each say how the run leaves the session: give one of them at the most');
  assert.equal(ATTACH_PAYLOAD, '--attach takes up a session order: it takes no payload and no --file');
  assert.equal(ATTACH_IPFS, '--attach sends a session\'s inputs to an IPFS API you name and reads its outputs through it: pass --ipfs <Kubo RPC API URL>, e.g. http://127.0.0.1:5001');
  assert.equal(SESSIONS_ALONE, '--sessions lists this wallet\'s session requests: it takes no payload and none of --send, --attach, --close and --terminate');
});

test('every fixed line that names --attach, the usage errors but, holds what a run of --attach does; the order\'s note and the line of a session left as it stands hold the ways on; HELP holds what a run of --attach does', () => {
  const lines = [ORDER_NOTE(7), SESSION_LEFT(7), REQUEST_LEFT(12), ORDER_LEFT(7, 12), INTERRUPTED_SESSION];
  const usage = [SESSION_FLAGS, ATTACH_PAYLOAD, ATTACH_IPFS, SESSIONS_ALONE];
  const fixed = [...lines, ...usage, READING(7), TAKING_UP(7), OTHER_ORDER(9, 7), SESSIONS_READ, NO_SEND, TWO_ENDS, DATASET_FLAGS,
    SESSION_FORM, ROWS_BOUGHT(1, 2, 3), MESSAGES_MOST(1, 2), NO_ANSWER(1, 2, 3), HANDED_OVER, SEND_TEXT];
  for (const text of fixed.filter((t) => t.includes('--attach') && !usage.includes(t))) {
    assert.ok(text.includes(ATTACH_DOES(7)) || text.includes(ATTACH_DOES('<order id>')), text);
  }
  assert.deepEqual(fixed.filter((t) => t.includes('--attach') && !usage.includes(t)), lines);
  for (const text of [ORDER_NOTE(7), SESSION_LEFT(7)]) assert.ok(text.includes(WAYS_ON(7)), text);
  assert.ok(HELP.replace(/\s+/g, ' ').includes(ATTACH_DOES('<order id>')));
  for (const text of [...fixed, HELP]) {
    for (const words of ['hours served', 'billed', 'paid for its', 'paid up to', 'whole hours']) assert.ok(!text.includes(words), `${words}: ${text}`);
  }
  const bills = (text) => (text.match(/paid by its hours/g) || []).length + (text.match(/ bills /g) || []).length;
  assert.equal(bills(HELP.replace(/\s+/g, ' ')), 2);
  assert.ok(HELP.replace(/\s+/g, ' ').includes('What an end bills is the runner\'s to say: its lines are printed as the run goes'));
});

test('--attach takes an order of 0 to 2^53 - 1; --close and --sessions are flags; two of --close, --terminate and --keep-open, and the flags --attach and --sessions do not take, are usage errors', () => {
  assert.equal(parseArgs(['--ipfs', IPFS, '--attach', '0']).opts.attach, 0);
  assert.equal(parseArgs(['--ipfs', IPFS, '--attach', String(2 ** 53 - 1)]).opts.attach, 2 ** 53 - 1);
  for (const value of ['-1', '1.5', 'x', String(2 ** 53), undefined]) {
    assert.throws(() => parseArgs(['--ipfs', IPFS, '--attach', ...(value === undefined ? [] : [value])]), UsageError, String(value));
  }
  assert.equal(parseArgs(['--ipfs', IPFS, '--close']).opts.close, true);
  assert.equal(parseArgs(['--sessions']).opts.sessions, true);
  for (const two of [['--close', '--terminate'], ['--close', '--keep-open'], ['--terminate', '--keep-open']]) {
    assert.throws(() => parseArgs(['--ipfs', IPFS, ...two]), { message: TWO_ENDS }, two.join(' '));
  }
  assert.equal(parseArgs(['--ipfs', IPFS, '--no-keep-open', '--close']).opts.close, true);
  assert.equal(parseArgs(['--ipfs', IPFS, '--keep-open', '--no-keep-open', '--terminate']).opts.terminate, true);
  for (const [argv, message] of [
    [['--ipfs', IPFS, '--attach', '7', 'hello()'], ATTACH_PAYLOAD], [['--ipfs', IPFS, '--attach', '7', '--file', 'p.js'], ATTACH_PAYLOAD],
    [['--ipfs', IPFS, '--attach', '7', '--input', 'd.json'], DATASET_FLAGS], [['--ipfs', IPFS, '--attach', '7', '--input-text', 'a'], DATASET_FLAGS],
    [['--attach', '7'], ATTACH_IPFS], [['--sessions', 'hello()'], SESSIONS_ALONE], [['--sessions', '--send', 'x'], SESSIONS_ALONE],
    [['--sessions', '--attach', '7'], SESSIONS_ALONE], [['--sessions', '--close'], SESSIONS_ALONE], [['--sessions', '--terminate'], SESSIONS_ALONE],
    [['--sessions', '--file', 'p.js'], SESSIONS_ALONE],
  ]) {
    assert.throws(() => parseArgs(argv), { message }, argv.join(' '));
  }
  assert.equal(parseArgs(['--attach', '7', '--help']).opts.help, true);
});

test.describe('the roads of a session beside a session in one run, over the stand-in runner', { skip: driven }, () => {
  test.before(async () => { enums = await runnerEnums(); });

  test('a run of --attach with none of the flags reads the session and sends nothing: attachSession asked to approve nothing, handles, a poll and the status, then the line of a session left as it stands; the same under --keep-open and whatever session.keepOpen says', async (t) => {
    for (const [args, envFile] of [[[], PROJECT], [['--keep-open'], PROJECT], [['--no-keep-open'], KEPT], [[], KEPT]]) {
      const signals = new EventEmitter();
      const r = await sessionRun(t, enums, [...ATTACH, ...args, '--json'], { envFile, scene: { session: HELD }, signals });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.deepEqual(names(r), ['construct', 'initializeStorage', 'attachSession', 'handles', 'pollOutputs', 'getStatus'], args.join(' '));
      assert.deepEqual(r.named('attachSession')[0].slice(1), [7, { approve: false }]);
      assert.deepEqual(said(r), [`ecld-run: ${READING(7)}`, `ecld-run: ${SESSION_LEFT(7)}`]);
      for (const line of ['order      : 7 (DO request 12)',
        'reading    : the session of order 7; the runner\'s handles() waits for a read that holds every row of it',
        'output     : row 2, answering input row 0, status ok', 'the answer',
        'state      : running true, sessionStatus 1, terminated false, remainingSeconds 3000, input rows 2, output rows 1, unanswered input rows [1]; this run printed 1 outputs']) {
        assert.ok(r.err.includes(line), line);
      }
      assert.ok(!r.err.includes('result     :'));
      const document = JSON.parse(r.out.join('\n'));
      assert.equal(document.summary, null);
      assert.deepEqual(document.status, STATUS);
      assert.ok(noListener(signals));
    }
  });

  test('--attach with --send approves the order and ends the session by its close row after the answer; under --keep-open or session.keepOpen it leaves the session as it stands; --no-keep-open over session.keepOpen closes', async (t) => {
    const closed = await sessionRun(t, enums, [...ATTACH, '--send', 'x']);
    assert.equal(closed.status, 0, closed.err.join('\n'));
    assert.deepEqual(closed.named('attachSession')[0].slice(1), [7, { approve: true }]);
    assert.deepEqual(names(closed).slice(-3), ['close', 'pollOutputs', 'getStatus']);
    assert.deepEqual(closed.named('close'), [['close', true]]);
    assert.deepEqual(closed.named('terminate'), []);
    assert.equal(said(closed)[0], `ecld-run: ${TAKING_UP(7)}`);
    assert.ok(closed.out.includes('session summary'));
    for (const [args, envFile] of [[['--keep-open'], PROJECT], [[], KEPT]]) {
      const kept = await sessionRun(t, enums, [...ATTACH, '--send', 'x', ...args, '--json'], { envFile });
      assert.equal(kept.status, 0, kept.err.join('\n'));
      assert.deepEqual([kept.named('close'), kept.named('terminate')], [[], []]);
      assert.ok(kept.err.includes('output     : row 100, answering input row 0, status ok'));
      assert.equal(said(kept)[said(kept).length - 1], `ecld-run: ${SESSION_LEFT(7)}`);
      assert.equal(JSON.parse(kept.out.join('\n')).summary, null);
    }
    const reopened = await sessionRun(t, enums, [...ATTACH, '--send', 'x', '--no-keep-open'], { envFile: KEPT });
    assert.deepEqual(reopened.named('close'), [['close', true]]);
  });

  test('--attach with --close or --terminate and no --send approves nothing and makes that end once after the reads; of an order that still waits for its approval the runner\'s error is printed, nothing sent, the session left as it stands', async (t) => {
    for (const end of ['close', 'terminate']) {
      const r = await sessionRun(t, enums, [...ATTACH, `--${end}`], { scene: { session: HELD } });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.deepEqual(r.named('attachSession')[0].slice(1), [7, { approve: false }]);
      assert.deepEqual(names(r), ['construct', 'initializeStorage', 'attachSession', 'handles', 'pollOutputs', 'getStatus', end, 'pollOutputs', 'getStatus']);
      assert.ok(r.out.some((l) => l.startsWith(`ending     : ${end}(); `)));
      assert.ok(r.out.includes('session summary'));
      const waits = await sessionRun(t, enums, [...ATTACH, `--${end}`], { scene: { session: { throws: { [end]: new Error('Order 7 waits for its approval: nothing was sent.') } } } });
      assert.equal(waits.status, 1);
      assert.deepEqual(waits.named('attachSession')[0].slice(1), [7, { approve: false }]);
      assert.deepEqual(said(waits).slice(-2), ['ecld-run: Order 7 waits for its approval: nothing was sent.', `ecld-run: ${SESSION_LEFT(7)}`]);
      assert.deepEqual(waits.named('sendInput'), []);
      assert.ok(!waits.out.includes('result     :'));
    }
  });

  test('--close and --terminate make their end over a session.keepOpen of true, in a run of mode session and in a run of --attach', async (t) => {
    for (const args of [[...SESSION, '--send', 'x', PAYLOAD], [...ATTACH, '--send', 'x']]) {
      const closed = await sessionRun(t, enums, [...args, '--close'], { envFile: KEPT });
      assert.deepEqual([closed.status, closed.named('close'), closed.named('terminate')], [0, [['close', true]], []], args.join(' '));
      const terminated = await sessionRun(t, enums, [...args, '--terminate'], { envFile: KEPT });
      assert.deepEqual([terminated.status, terminated.named('terminate'), terminated.named('close')], [0, [['terminate', true]], []], args.join(' '));
    }
  });

  test('two of --close, --terminate and --keep-open end every run with status 2 over their line before .env is read, a key asked or the runner loaded; --no-keep-open with --close or --terminate makes that end', async (t) => {
    for (const two of [['--close', '--terminate'], ['--close', '--keep-open'], ['--terminate', '--keep-open']]) {
      for (const args of [[...SESSION, '--send', 'x', PAYLOAD], ATTACH, ['hello()'], ['--file', 'not-there.js']]) {
        const r = await sessionRun(t, enums, [...args, ...two], { envFile: `${PROJECT}MARK=1\n`, env: {} });
        assert.equal(r.status, 2, `${args.join(' ')} ${two.join(' ')}`);
        assert.ok(r.err[0].startsWith(`ecld-run: ${TWO_ENDS}\n\n`));
        assert.deepEqual([r.out, r.loaded, r.env.MARK], [[], 0, undefined]);
      }
    }
    for (const end of ['close', 'terminate']) {
      const r = await sessionRun(t, enums, [...ATTACH, '--no-keep-open', `--${end}`]);
      assert.deepEqual([r.status, r.named(end)], [0, [[end, true]]]);
    }
  });

  test('a run of mode session under session.keepOpen makes no end and leaves the session as it stands; with --keep-open and no --send it opens the session alone; without --send otherwise it is the usage error of a session without an input', async (t) => {
    for (const [args, envFile] of [[['--keep-open'], PROJECT], [[], KEPT]]) {
      const r = await sessionRun(t, enums, [...SESSION, '--expected-inputs', '2', '--send', 'a', '--send', 'b', ...args, '--json', PAYLOAD], { envFile });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.deepEqual([r.named('close'), r.named('terminate')], [[], []]);
      assert.equal(r.named('sendInput').length, 2);
      assert.equal(said(r)[said(r).length - 1], `ecld-run: ${SESSION_LEFT(7)}`);
      assert.equal(JSON.parse(r.out.join('\n')).summary, null);
    }
    const alone = await sessionRun(t, enums, [...SESSION, '--keep-open', PAYLOAD]);
    assert.equal(alone.status, 0, alone.err.join('\n'));
    assert.equal(names(alone)[names(alone).length - 1], 'runSession');
    assert.deepEqual(said(alone), [`ecld-run: ${ORDER_NOTE(7)}`, `ecld-run: ${SESSION_LEFT(7)}`]);
    for (const [args, envFile] of [[[], PROJECT], [['--close'], PROJECT], [['--terminate'], PROJECT], [['--close'], KEPT], [['--terminate'], KEPT]]) {
      const r = await sessionRun(t, enums, [...SESSION, ...args, PAYLOAD], { envFile, env: {} });
      assert.equal(r.status, 2, args.join(' '));
      assert.ok(r.err[0].startsWith(`ecld-run: ${NO_SEND}\n\n`));
      assert.equal(r.loaded, 0);
    }
  });

  test('--send, --close and --terminate in a run of mode task end over their usage error, and --close with --sessions over its own; nothing is read', async (t) => {
    for (const args of [['--send', 'x', 'hello()'], ['--close', 'hello()'], ['--terminate', 'hello()']]) {
      const r = await sessionRun(t, enums, args, { env: {} });
      assert.equal(r.status, 2, args.join(' '));
      assert.ok(r.err[0].startsWith(`ecld-run: ${SESSION_FLAGS}\n\n`));
      assert.equal(r.loaded, 0);
    }
    const sessions = await sessionRun(t, enums, ['--sessions', '--close'], { envFile: `${PROJECT}MARK=1\n`, env: {}, ipfs: null });
    assert.equal(sessions.status, 2);
    assert.ok(sessions.err[0].startsWith(`ecld-run: ${SESSIONS_ALONE}\n\n`));
    assert.deepEqual([sessions.loaded, sessions.env.MARK], [0, undefined]);
  });

  test('--attach reads no payload, no input, no ECLD_TEST_CODE and no securelock, needs --ipfs, attaches on a project of mode task and without PROJECT_NAME, and takes an order of 0 to 2^53 - 1', async (t) => {
    for (const [args, ipfs, line] of [
      [[...ATTACH, 'hello()'], IPFS, ATTACH_PAYLOAD], [[...ATTACH, '--file', 'p.js'], IPFS, ATTACH_PAYLOAD],
      [[...ATTACH, '--input', 'd.json'], IPFS, DATASET_FLAGS], [[...ATTACH, '--input-text', 'a'], IPFS, DATASET_FLAGS],
      [ATTACH, null, ATTACH_IPFS], [['--attach', '-1'], IPFS, '--attach takes a whole number, got "-1"'],
      [['--attach', String(2 ** 53)], IPFS, `--attach takes a whole number from 0 to ${2 ** 53 - 1}, got ${2 ** 53}`],
    ]) {
      const r = await sessionRun(t, enums, args, { ipfs, envFile: `${PROJECT}MARK=1\n`, env: {} });
      assert.equal(r.status, 2, line);
      assert.ok(r.err[0].startsWith(`ecld-run: ${line}\n\n`), r.err[0]);
      assert.deepEqual([r.loaded, r.env.MARK], [0, undefined]);
    }
    for (const [envFile, env] of [[PROJECT, { ECLD_PRIVATE_KEY: `0x${'44'.repeat(32)}`, ECLD_TEST_CODE: 'hello()' }],
      [`${PROJECT}EXEC_MODE=task\n`, undefined], ['BLOCKCHAIN_NETWORK=Bloxberg_Testnet\n', undefined]]) {
      const r = await sessionRun(t, enums, ATTACH, { envFile, ...(env ? { env } : {}) });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.deepEqual([r.named('runSession'), r.named('quoteTask')], [[], []]);
      assert.equal(r.named('attachSession').length, 1);
    }
  });

  test('an attachSession that throws ends with its line alone; a runner without attachSession or its mark and a handle without handles end with status 2 before a key is asked for; a signal inside attachSession names order 7; a handle of another order ends over its line, nothing sent and no end', async (t) => {
    const signals = new EventEmitter();
    const thrown = await sessionRun(t, enums, ATTACH, { scene: { attachError: new Error('Order 7 is not of this wallet.') }, signals });
    assert.equal(thrown.status, 1);
    assert.deepEqual(said(thrown), [`ecld-run: ${READING(7)}`, 'ecld-run: Order 7 is not of this wallet.']);
    assert.equal(names(thrown)[names(thrown).length - 1], 'attachSession');
    assert.ok(noListener(signals));
    for (const [scene, call] of [[{ without: ['attachSession'] }, 'attachSession'], [{ without: [run.SESSION_RUNNER_MARK] }, run.SESSION_RUNNER_MARK],
      [{ sessionWithout: ['handles'] }, 'handles']]) {
      const r = await sessionRun(t, enums, ATTACH, { scene, env: {} });
      assert.deepEqual([r.status, r.err, r.calls], [2, [`ecld-run: ${RUNNER_LACKS(call)}`], []], call);
    }
    const interrupted = new EventEmitter();
    const signalled = await sessionRun(t, enums, ATTACH, { scene: { session: { inside: { attachSession: () => interrupted.emit('SIGINT') } } }, signals: interrupted });
    assert.deepEqual([signalled.status, signalled.exits], [130, [130]]);
    assert.equal(signalled.err[signalled.err.length - 1], `ecld-run: interrupted; ${HANDED_OVER}${SESSION_LEFT(7)}`);
    assert.ok(noListener(interrupted));
    for (const args of [['--send', 'x'], ['--close'], []]) {
      const other = await sessionRun(t, enums, [...ATTACH, ...args], { scene: { session: { orderId: 9 } } });
      assert.equal(other.status, 1, args.join(' '));
      assert.equal(said(other)[said(other).length - 1], `ecld-run: ${OTHER_ORDER(9, 7)}`);
      assert.equal(names(other)[names(other).length - 1], 'attachSession', args.join(' '));
    }
  });

  test('the attach\'s line stands before attachSession is called; the runner\'s line told inside it stands once on the standard output, and on the error output with --json', async (t) => {
    const plain = await sessionRun(t, enums, ATTACH);
    const at = (line) => plain.all.findIndex(([, l]) => l === line);
    assert.ok(at(`ecld-run: ${READING(7)}`) < at('[INIT] Order 7 is read'));
    assert.equal(plain.out.filter((l) => l === '[INIT] Order 7 is read').length, 1);
    const json = await sessionRun(t, enums, [...ATTACH, '--json']);
    assert.deepEqual([json.err.filter((l) => l === '[INIT] Order 7 is read').length, json.out.filter((l) => l === '[INIT] Order 7 is read').length], [1, 0]);
  });

  test('an error of handles, of the poll or of the status on a run that makes no end prints its line and the line of a session left as it stands, status 1, neither end called', async (t) => {
    for (const call of ['handles', 'pollOutputs', 'getStatus']) {
      const r = await sessionRun(t, enums, ATTACH, { scene: { session: { throws: { [call]: new Error(`the ${call} failed`) } } } });
      assert.equal(r.status, 1, call);
      assert.deepEqual(said(r).slice(-2), [`ecld-run: the ${call} failed`, `ecld-run: ${SESSION_LEFT(7)}`]);
      assert.deepEqual([r.named('close'), r.named('terminate')], [[], []]);
    }
  });

  test('a run of --attach whose send answers no handle makes no end, but after an error that says the session takes no input it closes; a send after one that answered closes; --close and --terminate make their end whatever the sends did', async (t) => {
    for (const error of [new Error('the send failed'), reasoned('Session 7: the rows are used', 'rows-used'), reasoned('the send was refused', 'refused')]) {
      const r = await sessionRun(t, enums, [...ATTACH, '--send', 'x'], { scene: { session: { sends: [error] } } });
      assert.equal(r.status, 1, error.message);
      assert.deepEqual([r.named('close'), r.named('terminate')], [[], []], error.message);
      assert.deepEqual(said(r).slice(-2), [`ecld-run: ${error.message}`, `ecld-run: ${SESSION_LEFT(7)}`]);
    }
    for (const reason of run.NO_INPUT_REASONS) {
      const r = await sessionRun(t, enums, [...ATTACH, '--send', 'x'], { scene: { session: { sends: [reasoned(`the session takes no input (${reason})`, reason)] } } });
      assert.equal(r.status, 1, reason);
      assert.deepEqual(r.named('close'), [['close', true]], reason);
      assert.ok(r.out.includes('session summary'), reason);
      assert.ok(!said(r).includes(`ecld-run: ${SESSION_LEFT(7)}`), reason);
    }
    const second = await sessionRun(t, enums, [...ATTACH, '--send', 'x', '--send', 'y'], { scene: { session: { sends: [undefined, new Error('the second send failed')] } } });
    assert.deepEqual([second.status, second.named('close')], [1, [['close', true]]]);
    for (const end of ['close', 'terminate']) {
      const r = await sessionRun(t, enums, [...ATTACH, '--send', 'x', `--${end}`], { scene: { session: { sends: [new Error('the send failed')] } } });
      assert.deepEqual([r.status, r.named(end)], [1, [[end, true]]], end);
    }
  });

  test('a run of mode session under --keep-open whose wait says the session takes no input closes and prints the summary; another error makes no end; a close that throws after it prints its line and the line of a session left as it stands', async (t) => {
    for (const reason of run.NO_INPUT_REASONS) {
      const r = await sessionRun(t, enums, [...SESSION, '--keep-open', '--send', 'x', PAYLOAD], { scene: { session: { answers: [reasoned(`no answer (${reason})`, reason)] } } });
      assert.equal(r.status, 1, reason);
      assert.deepEqual(r.named('close'), [['close', true]], reason);
      assert.ok(r.out.includes('session summary'), reason);
      assert.ok(!said(r).includes(`ecld-run: ${SESSION_LEFT(7)}`), reason);
    }
    for (const error of [reasoned('the rows are used', 'rows-used'), reasoned('the read was refused', 'refused'), new Error('the wait failed')]) {
      const r = await sessionRun(t, enums, [...SESSION, '--keep-open', '--send', 'x', PAYLOAD], { scene: { session: { answers: [error] } } });
      assert.equal(r.status, 1, error.message);
      assert.deepEqual(r.named('close'), [], error.message);
      assert.equal(said(r)[said(r).length - 1], `ecld-run: ${SESSION_LEFT(7)}`);
    }
    const thrown = await sessionRun(t, enums, [...SESSION, '--keep-open', '--send', 'x', PAYLOAD], {
      scene: { session: { answers: [reasoned('Order 7 is terminated: nothing was sent.', 'terminated')], throws: { close: new Error('Order 7 is terminated: nothing was sent.') } } },
    });
    assert.equal(thrown.status, 1);
    assert.deepEqual(said(thrown).slice(-2), ['ecld-run: Order 7 is terminated: nothing was sent.', `ecld-run: ${SESSION_LEFT(7)}`]);
  });

  test('--sessions lists through listSessions once with no storage, no --ipfs, no securelock and no PROJECT_NAME: a line an entry, the line of none, the entries with --json; a runner without its calls ends with status 2; an error with status 1; a signal with 130', async (t) => {
    const entries = [{ doRequestId: 12, status: 1, escrowWei: 23400000000000000000n, orderId: 7, orderStatus: 1, outcome: 0, session: true, keysHeld: true },
      { doRequestId: 13, status: 1, escrowWei: 5n, orderId: 8, orderStatus: 1, outcome: 0, session: true, keysHeld: false }];
    const listed = await sessionRun(t, enums, ['--sessions'], { ipfs: null, envFile: 'BLOCKCHAIN_NETWORK=Bloxberg_Testnet\n', scene: { entries } });
    assert.equal(listed.status, 0, listed.err.join('\n'));
    assert.deepEqual(names(listed), ['construct', 'listSessions']);
    assert.deepEqual(listed.out.filter((l) => l.startsWith('session')), [
      'session    : order 7 of DO request 12, escrow 23400000000000000000 wei, its keys held in the runner\'s key store',
      'session    : order 8 of DO request 13, escrow 5 wei, its keys not held in the runner\'s key store',
    ]);
    const none = await sessionRun(t, enums, ['--sessions'], { ipfs: null });
    assert.ok(none.out.includes('sessions   : no session request of this wallet with a running order among the requests the RPC answered for the hours listSessions reads'));
    const json = await sessionRun(t, enums, ['--sessions', '--json'], { ipfs: null, scene: { entries } });
    assert.deepEqual(JSON.parse(json.out.join('\n')).map((e) => e.escrowWei), ['23400000000000000000', '5']);
    for (const args of [['hello()'], ['--send', 'x'], ['--attach', '7'], ['--terminate']]) {
      const r = await sessionRun(t, enums, ['--sessions', ...args], { ipfs: null, env: {} });
      assert.equal(r.status, 2, args.join(' '));
      assert.ok(r.err[0].startsWith(`ecld-run: ${SESSIONS_ALONE}\n\n`));
    }
    for (const [scene, call] of [[{ sessionWithout: ['terminate'] }, 'terminate'], [{ without: [run.SESSION_RUNNER_MARK] }, run.SESSION_RUNNER_MARK]]) {
      const r = await sessionRun(t, enums, ['--sessions'], { ipfs: null, scene, env: {} });
      assert.deepEqual([r.status, r.err, r.calls], [2, [`ecld-run: ${RUNNER_LACKS(call)}`], []], call);
    }
    const failed = await sessionRun(t, enums, ['--sessions'], { ipfs: null, scene: { listError: new Error('the logs were not read') } });
    assert.deepEqual([failed.status, said(failed)], [1, ['ecld-run: the logs were not read']]);
    const signals = new EventEmitter();
    const signalled = await sessionRun(t, enums, ['--sessions'], { ipfs: null, signals, scene: { session: { inside: { listSessions: () => signals.emit('SIGTERM') } } } });
    assert.deepEqual([signalled.status, signalled.exits, said(signalled)], [130, [130], [`ecld-run: interrupted; ${SESSIONS_READ}`]]);
    assert.ok(noListener(signals));
  });

  test('--json under --attach holds the handles handles() answered, then those sendInput answered', async (t) => {
    const r = await sessionRun(t, enums, [...ATTACH, '--send', 'x', '--json'], { scene: { session: { ...HELD, status: null, firstPosition: 2 } } });
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(JSON.parse(r.out.join('\n')).inputs, [{ orderId: 7, position: 0 }, { orderId: 7, position: 1 }, { orderId: 7, position: 2 }]);
  });
});
