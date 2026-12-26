#!/usr/bin/env node
/* ecld-run — submit a payload to the Ethernity Cloud network and print the result.
 *
 * The network-side sibling of `ecld-test`: the same payload flags (a code
 * string, --file, --input/--input-text), but instead of executing locally it
 * drives the runner (@ethernity-cloud/runner's EthernityCloudRunner) end to
 * end: encrypt the payload, add the request on chain, hand its files to the
 * IPFS API --ipfs names, wait for a node to process it, download and decrypt
 * the result. It costs gas and needs a funded key.
 *
 * The network is --network, else BLOCKCHAIN_NETWORK of .env, else
 * Bloxberg_Testnet, and with --unsafe its twin: a row of networks.js, read
 * without regard to its case. The runner is constructed with the row's word,
 * chain id and RPC (network.js networkFor). A name of no row and a row that
 * holds no PoX end ecld-run with status 1 and the sentence the build gives,
 * before a key is asked for and before the runner is constructed.
 *
 * The securelock is --securelock, else PROJECT_NAME; the trustedzone is
 * --trustedzone, else the row's trustedzone of the project's SERVICE_TYPE,
 * else TRUSTED_ZONE_IMAGE. On a twin the names of .env take their -unsafe
 * form.
 *
 * The key that pays for the order (a funded 0x key) is PRIVATE_KEY, else
 * ECLD_PRIVATE_KEY, of the environment or .env; else the ENC_PRIVATE_KEY
 * ecld-publish writes to .env, decrypted with ECLD_KEY_PASSWORD of the
 * environment or a password asked on the terminal (privateKey.js).
 *
 * A request's files go to a Kubo RPC API the caller names: --ipfs <url>, with
 * ECLD_IPFS_TOKEN or IPFS_TOKEN as its Authorization header; the public API
 * takes writes only with a token. Without --ipfs every run but --sessions
 * ends with status 2 before anything is read or sent.
 *
 * The order's execution object (execution.js) is read from the EXEC_* keys
 * of .env, as ecld-init writes them, and each flag overrides its key; it is
 * validated before the network is read and passed nested as
 * resources.execution.
 *
 * A run of mode session sends the request through the runner's
 * runSession() (openSession) and gives the session the inputs --send gives,
 * each after the answer to the one before, printing each output once
 * (SessionRun). Before a key is asked for, nothing read from the chain or
 * sent, it refuses --input and --input-text, inputs the rows the request
 * buys do not take (the close row's place kept among them) or more than a
 * session takes, a payload outside a session's form on a dApp that keeps
 * saved state, and a loaded runner that lacks a call of a session's run.
 * --attach <order id> takes a session order of this wallet up through the
 * runner's attachSession() in the place of opening one (takeUp), approving
 * an order that waits for its approval only where the run was given --send,
 * and prints the order, the session's outputs and its state before its
 * inputs. --sessions lists this wallet's session requests whose order is
 * processing through the runner's listSessions() (listSessionsOf). The
 * runner's lines are printed as a run goes, from its construction on; what
 * an end bills is the runner's to say, in those lines.
 *
 * The end, one rule for every run of a session (SessionRun.endOf): with
 * --terminate a termination, with --close the close row; with neither, none
 * where session.keepOpen is true (--keep-open, EXEC_SESSION_KEEP_OPEN), else
 * the close row where the run opened the session or sent it an input, and
 * the close row after an error that says the session takes no input. A run
 * that makes no end prints the line of a session left as it stands. Two of
 * --close, --terminate and --keep-open are a usage error. From the runner's
 * construction on a road of a session holds a listener of SIGINT, SIGTERM
 * and SIGHUP, which makes no end of the session, names what the run leaves
 * and ends the process with status 130.
 *
 * The resources are cpu, memory, storage and bandwidth and the execution;
 * each setting flag gives the runner's setting of its name in options.v2
 * (SETTING_FLAGS), each switch its option (SWITCH_FLAGS). Without --bid-wei
 * ecld-run asks the runner's quoteTask for the bid (the quote's price and
 * headroomPercent of it), prints the price, the bid and the escrow, and sends
 * that bid as options.v2.maxPricePerCuHourWei; a quote that fails ends the
 * run with status 1 and nothing sent.
 *
 * With --json the standard output holds the report's JSON alone, of a
 * session's run one document of its order_id, do_request_id, inputs,
 * outputs, summary and status, and every other line goes to the error
 * output. --timeout ends ecld-run's own wait for a task by the machine's
 * clock; without it ecld-run waits until the runner's run ends. In a
 * session each answer is waited for to the order's end at the most, counted
 * in the chain's time, and --timeout seconds of it sooner.
 *
 * The runner is ESM; this CJS entry loads it with dynamic import() and ends
 * with status 2 where the runner it loaded holds no call ecld-run makes
 * (RUNNER_CALLS; on the roads of a session RUNNER_SESSION_CALLS,
 * RUNNER_ATTACH_CALLS or RUNNER_SESSIONS_CALLS, SESSION_RUNNER_MARK, and
 * HANDLE_CALLS or ATTACH_HANDLE_CALLS of the session's class).
 *
 * Usage, from the project root:
 *
 *   npx ecld-run --ipfs http://127.0.0.1:5001 'hello("World")'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --file payload.js
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --input data.json 'processData(___etny_data_set___)'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --bid-wei 1200000000000000000 --epc-mib 256 'hello("World")'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --json 'hello("World")'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --mode session --send first --send second 'ecld.onInput = handler'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --attach 1234
 *   npx ecld-run --sessions
 *
 * Exit code 0 on a SUCCESS task result, on a session's run whose inputs
 * were each answered by an output of status ok with no why and, where the
 * run made an end, whose summary was read (success true after a close row,
 * any summary after a termination), and on --sessions that read its list;
 * 1 otherwise; 2 on a usage error, a refusal of a session's inputs or
 * payload, a runner that holds no call ecld-run makes and a stored key it
 * cannot decrypt; 130 at a signal of a road of a session.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const casConfig = require('./cas/config.js');
const networks = require('./networks.js');
const poxCheck = require('./poxCheck.js');
const { networkFor, unsafeVariant } = require('./network.js');
const { PUBLIC_IPFS_HOST } = require('./localKubo.js');
const { reportRun, jsonText } = require('./runReport.js');
const execution = require('./execution.js');
const { resolvePrivateKey, promptHidden, readEnvFile, KeyError } = require('./privateKey.js');
const payloadForm = require('./nodenithy/build/securelock/src/payload_form.js');
const { PYTHON_NOT_READ } = require('./pynithy/pythonBackend.js');

// The refusal of a payload outside the form of a dApp that keeps saved state.
const SAVED_STATE_PAYLOAD = 'this dApp keeps saved state: its payload is one call of a function of src/serverless/backend.js, '
  + 'or of the SDK\'s result and read calls, with literal values, as in hello("World"). Nothing was sent.';

// The lines of a session's run, each written as `ecld-run: <text>` on the
// error output. A session's payload outside the form on a dApp that keeps
// saved state; `k` inputs a request of `r` x `h` rows in each direction does
// not take, the close row's place kept among them; more than `m` inputs.
const SESSION_FORM = 'this dApp keeps saved state: a session\'s payload names its input handler, a function of '
  + 'src/serverless/backend.js: ecld.onInput = handler. Nothing was sent.';
const ROWS_BOUGHT = (k, r, h) => `the inputs given and the place kept for the close row need more input rows than this `
  + `request buys: ${k} + 1 against ${r} x ${h} = ${r * h} in each direction. Raise --relays-per-hour or, where it is `
  + 'not given, --expected-inputs. Nothing was sent.';
const MESSAGES_MOST = (m, k) => `a session takes ${m} inputs at the most, and ${k} were given. Nothing was sent.`;
// A wait for the answer to input `i` of row `p` that ended without one
// after `t` seconds.
const NO_ANSWER = (i, p, t) => `input ${i} (row ${p}) has no answer after ${t} s of chain time: no further input is sent.`;
// What a run of --attach of order `o` does (ATTACH_DOES) and the ways on of
// a session (WAYS_ON): every line that names --attach holds the first, the
// order's note and the line of a session left as it stands hold both.
const ATTACH_DOES = (o) => `ecld-run --attach ${o} reads the session and sends it no input and no close row; without `
  + '--send it approves no order, and of an order that still waits for its approval --close and --terminate send '
  + 'nothing. With --send it approves the order where it still waits for its approval, which then runs and is paid by '
  + 'its hours, or rejects it where its end lies too near to run, and the runner says what became of its request.';
const WAYS_ON = (o) => `While the session takes inputs, --attach ${o} --send <text> gives it inputs and the run then ends `
  + 'it by its close row, unless --keep-open or the execution\'s session.keepOpen has the run leave it open; '
  + `--attach ${o} --close ends it by its close row; --attach ${o} --terminate by a termination. Of a session whose `
  + `inputs are closed, --attach ${o} --close prints the summary and sends no close row.`;
// The note under the order's line once runSession() has answered its
// handle, and the line of a run that leaves session order `o` as it stands.
const ORDER_NOTE = (o) => `session order ${o} is open, and while it runs it is paid by its hours. ${ATTACH_DOES(o)} ${WAYS_ON(o)}`;
const SESSION_LEFT = (o) => `this run leaves order ${o} as it stands, and a session that runs is paid by its hours. `
  + `${ATTACH_DOES(o)} ${WAYS_ON(o)}`;
// What a run whose runSession() threw before it answered a handle names:
// request `id` of the run where the error names it, with order `o` a node
// placed on it where the error names that.
const REQUEST_LEFT = (id) => `where request ${id} of this run still stands on the chain it holds its escrow, which the `
  + `runner's cancelRequest(${id}) returns while the request has no running order; the runner's listRequests() names `
  + `the order a node placed on it. ${ATTACH_DOES('<order id>')}`;
const ORDER_LEFT = (o, id) => `the runner read order ${o} as placed on request ${id} of this run, and no handle of it `
  + `was made; where the request still stands on the chain it holds its escrow, which the runner's cancelRequest(${id}) `
  + `returns while the request has no running order. ${ATTACH_DOES(o)}`;
// The line before attachSession() is called, of a run given no --send and
// of one given --send; the line where the handle it answered is of order
// `h` and the run named order `o`.
const READING = (o) => `reading order ${o}: the runner's attachSession is asked to approve nothing.`;
const TAKING_UP = (o) => `taking up order ${o}: the runner's attachSession approves the order where it still waits for `
  + 'its approval, which then runs and is paid by its hours, or rejects it where its end lies too near to run.';
const OTHER_ORDER = (h, o) => `the runner gave a handle of order ${h} where this run named order ${o}: this run sends `
  + 'that order nothing and makes no end of it.';
// The line of a session's run a signal ends before the runner answered a
// handle, and of a runSession() that threw an error naming no request whose
// message does not end in "Nothing was sent."; the clause before the line of
// a session a signal leaves as it stands; the line of --sessions a signal
// ends.
const INTERRUPTED_SESSION = 'if this run had handed over its request, it may be on the chain with its escrow: the '
  + 'runner\'s listRequests() names this wallet\'s requests, and its cancelRequest(<id>) returns the escrow of one that '
  + `has no running order; ecld-run --sessions lists this wallet's session orders that run. ${ATTACH_DOES('<order id>')}`;
const HANDED_OVER = 'if this run had handed over a transaction, it may still be mined; ';
const SESSIONS_READ = 'nothing was sent: --sessions reads the chain alone.';
// The usage errors of a session's flags.
const DATASET_FLAGS = '--input and --input-text give a task\'s input dataset: a session takes its inputs with --send';
const NO_SEND = 'a run of mode session that ends its session gives one --send at least; with --keep-open and no --send '
  + 'it opens the session and leaves it open';
const SESSION_FLAGS = '--send, --close and --terminate belong to a session: a run of mode session, or --attach';
const SEND_TEXT = '--send takes a text; a text that begins with a dash is given as --send=<text>';
const TWO_ENDS = '--close, --terminate and --keep-open each say how the run leaves the session: give one of them at the '
  + 'most';
const ATTACH_PAYLOAD = '--attach takes up a session order: it takes no payload and no --file';
const ATTACH_IPFS = '--attach sends a session\'s inputs to an IPFS API you name and reads its outputs through it: pass '
  + '--ipfs <Kubo RPC API URL>, e.g. http://127.0.0.1:5001';
const SESSIONS_ALONE = '--sessions lists this wallet\'s session requests: it takes no payload and none of --send, '
  + '--attach, --close and --terminate';

// The reasons of an error after which a session takes no input: a run that
// makes no end makes close(true) after one.
const NO_INPUT_REASONS = ['terminated', 'closed', 'program-ended'];

// The largest order --attach takes: the runner's handle holds an order's id
// as a Number, exact to 2^53 - 1.
const ATTACH_MAX = 2n ** 53n - 1n;

// The end of a message that says nothing was sent.
const NOTHING_SENT = /Nothing was sent\.$/;

// The signals a session's run listens to from the runner's construction on.
const INTERRUPT_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

// The refusal of a run that names no IPFS API.
const NO_IPFS = 'a request\'s files go to an IPFS API you name: pass --ipfs <Kubo RPC API URL>, e.g. '
  + 'http://127.0.0.1:5001 (with ECLD_IPFS_TOKEN or IPFS_TOKEN where it takes writes with a token). Nothing was sent.';

// The network of a run that names none, where .env names none either.
const DEFAULT_NETWORK = 'Bloxberg_Testnet';

// The calls of the runner's class ecld-run makes.
const RUNNER_CALLS = ['setNetwork', 'initializeStorage', 'addEventListener', 'quoteTask', 'run', 'getResult', 'getStructuredResult'];

// The range of the runner this SDK depends on.
const RUNNER_RANGE = require('./package.json').dependencies['@ethernity-cloud/runner'];

// The line of a call, or of the session's class, the loaded runner lacks.
const RUNNER_LACKS = (call) => `the runner this command loaded holds no ${call}(): ecld-run needs a newer `
  + `@ethernity-cloud/runner (${RUNNER_RANGE}).`;

// The class of the runner's session module, and the calls each road of a
// session (a run of mode session, --attach, --sessions) asks of the runner's
// class and of that class before a key is asked for.
const SESSION_CLASS = 'EthernityCloudSession';
const RUNNER_SESSION_CALLS = ['setNetwork', 'initializeStorage', 'addEventListener', 'quoteTask', 'runSession'];
const RUNNER_ATTACH_CALLS = ['setNetwork', 'initializeStorage', 'addEventListener', 'attachSession'];
const RUNNER_SESSIONS_CALLS = ['setNetwork', 'addEventListener', 'listSessions'];
const HANDLE_CALLS = ['sendInput', 'awaitOutput', 'pollOutputs', 'remainingSeconds', 'getStatus', 'close', 'terminate'];
const ATTACH_HANDLE_CALLS = [...HANDLE_CALLS, 'handles'];
// A method of the runner's class that stands in the runner whose
// attachSession(orderId, { approve }) approves no order where approve is
// false and whose terminate() of a session that never started answers its
// summary, and in no runner before it: each road of a session asks for it,
// and ecld-run never calls it.
const SESSION_RUNNER_MARK = 'failedReads';

// A flag value the CLI refuses: the message is printed with HELP and the run
// ends with status 2.
class UsageError extends Error {}

// The PoX's bounds of an add (pox-smart-contract-litvm EthernityState20.sol
// MAX_PRICE, MAX_ESCROW, MAX_GAS_LEVEL, MAX_RESOURCE; runner-terms.json): a
// bid per CU-hour of 1 to 2^88 - 1 wei, an escrow of at most 2^96 - 1 wei, a
// gas level of 1e18 to 2^128 - 1, a required GFLOPS figure of at most 65,535,
// an EPC figure of 1 to 4,194,240 MiB (65,535 units of 64 MiB, which the
// runner rounds the figure up to), relaysPerHour a uint16, and cpu, memory,
// storage and bandwidth 1 to 255.
const MAX_PRICE = (1n << 88n) - 1n;
const MAX_ESCROW = (1n << 96n) - 1n;
const MAX_GAS_LEVEL = (1n << 128n) - 1n;
const GAS_LEVEL_MIN = 10n ** 18n;
const REQUIRED_GFLOPS_MAX = 65535n;
const EPC_MIB_MAX = 65535n * 64n;
const RELAYS_PER_HOUR_MAX = 65535n;
const MAX_RESOURCE = 255n;
// The longest wait --timeout names, in seconds: setTimeout's longest delay,
// 2^31 - 1 ms.
const TIMEOUT_MAX_SECONDS = BigInt(Math.floor((2 ** 31 - 1) / 1000));

// Each flag of a setting names the runner's options.v2 key it sets, its
// bounds, and whether its value is a count (a Number) or a figure in wei (a
// bigint).
const SETTING_FLAGS = {
  '--bid-wei': ['maxPricePerCuHourWei', 1n, MAX_PRICE, false],
  '--escrow-wei': ['escrowWei', 1n, MAX_ESCROW, false],
  '--required-gflops': ['requiredGflops', 0n, REQUIRED_GFLOPS_MAX, true],
  '--gas-level': ['gasLevel', GAS_LEVEL_MIN, MAX_GAS_LEVEL, false],
  '--epc-mib': ['epcMiB', 1n, EPC_MIB_MAX, true],
  '--relays-per-hour': ['relaysPerHour', 0n, RELAYS_PER_HOUR_MAX, true],
};
const BID_SETTING = SETTING_FLAGS['--bid-wei'][0];
// Each switch names the runner's option it sets true.
const SWITCH_FLAGS = {
  '--allow-marked-image': 'allowMarkedImage',
  '--allow-large-files': 'allowLargeFiles',
};
// Each flag of the resources names the runner's resources key it sets and
// its default.
const RESOURCE_FLAGS = {
  '--cpu': ['cpu', 1],
  '--memory': ['memory', 1],
  '--storage': ['storage', 10],
  '--bandwidth': ['bandwidth', 1],
};

// Each integer execution flag names the execution.js key it sets.
const EXECUTION_FLAGS = {
  '--duration-hours': 'durationHours',
  '--duration': 'durationHours',
  '--parallelism': 'parallelism',
  '--max-gflops': 'maxGflops',
  '--headroom': 'headroomPercent',
  '--expected-inputs': 'session.expectedInputs',
  '--max-renewals': 'session.maxRenewals',
  '--expected-commits': 'esr.expectedCommits',
  '--expected-new-keys': 'esr.expectedNewKeys',
};
const EXECUTION_SWITCHES = {
  '--keep-open': ['session.keepOpen', true],
  '--no-keep-open': ['session.keepOpen', false],
  '--renew': ['session.renew', true],
  '--no-renew': ['session.renew', false],
};

// A count flag: a non-negative integer.
function integerFlag(name, raw) {
  const s = String(raw === undefined ? '' : raw).trim();
  if (!/^\d+$/.test(s)) throw new UsageError(`${name} takes a non-negative integer, got ${JSON.stringify(raw)}`);
  return Number(s);
}

// A flag that takes a word: the next argument, which is neither missing,
// blank nor another flag.
function wordFlag(name, raw) {
  const s = String(raw === undefined ? '' : raw).trim();
  if (s === '' || s.startsWith('-')) throw new UsageError(`${name} takes a value, got ${JSON.stringify(raw)}`);
  return s;
}

// A whole-number flag from `min` to `max`, as a bigint.
function wholeFlag(name, raw, min, max) {
  const s = String(raw === undefined ? '' : raw).trim();
  if (!/^\d+$/.test(s)) throw new UsageError(`${name} takes a whole number, got ${JSON.stringify(raw)}`);
  const n = BigInt(s);
  if (n < min || n > max) throw new UsageError(`${name} takes a whole number from ${min} to ${max}, got ${s}`);
  return n;
}

// An argument that starts with '-', holds no whitespace and is not a number
// is an option: parseArgs refuses one it does not know with a usage error.
function isOption(a) {
  return /^-\S*$/.test(a) && !Number.isFinite(Number(a));
}

function setKey(obj, dotted, value) {
  const [head, tail] = dotted.split('.');
  if (tail === undefined) obj[head] = value;
  else (obj[head] = obj[head] || {})[tail] = value;
}

/* The flags of `argv` and its other arguments, the payload's words. Throws
 * UsageError for a flag it does not know, a value outside a flag's form or
 * bounds (--attach: an order of 0 to 2^53 - 1), a --send whose next argument
 * is missing or an option (SEND_TEXT; --send=<text> takes a text of any
 * beginning), and, unless --help is asked, flags that do not go together
 * (flagsRefusal). */
function parseArgs(argv) {
  const opts = { node: '', execution: {}, settings: {}, switches: {}, send: [] };
  for (const [key, value] of Object.values(RESOURCE_FLAGS)) opts[key] = value;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' || a === '-f') opts.file = argv[++i];
    else if (a === '--input' || a === '-i') opts.inputFile = argv[++i];
    else if (a === '--input-text') opts.inputText = argv[++i];
    else if (a === '--network') opts.network = argv[++i];
    else if (a === '--unsafe') opts.unsafe = true;
    else if (a === '--securelock') opts.securelock = argv[++i];
    else if (a === '--trustedzone') opts.trustedzone = argv[++i];
    else if (a === '--node') opts.node = argv[++i];
    else if (a === '--ipfs') opts.ipfs = argv[++i];
    else if (a === '--timeout') opts.timeout = Number(wholeFlag(a, argv[++i], 1n, TIMEOUT_MAX_SECONDS));
    else if (a in RESOURCE_FLAGS) opts[RESOURCE_FLAGS[a][0]] = Number(wholeFlag(a, argv[++i], 1n, MAX_RESOURCE));
    else if (a === '--mode') setKey(opts.execution, 'mode', wordFlag(a, argv[++i]));
    else if (a in EXECUTION_FLAGS) setKey(opts.execution, EXECUTION_FLAGS[a], integerFlag(a, argv[++i]));
    else if (a in EXECUTION_SWITCHES) setKey(opts.execution, ...EXECUTION_SWITCHES[a]);
    else if (a in SETTING_FLAGS) {
      const [key, min, max, count] = SETTING_FLAGS[a];
      const value = wholeFlag(a, argv[++i], min, max);
      opts.settings[key] = count ? Number(value) : value;
    } else if (a in SWITCH_FLAGS) opts.switches[SWITCH_FLAGS[a]] = true;
    else if (a === '--send') {
      const text = argv[++i];
      if (text === undefined || isOption(text)) throw new UsageError(SEND_TEXT);
      opts.send.push(text);
    } else if (a.startsWith('--send=')) opts.send.push(a.slice('--send='.length));
    else if (a === '--close') opts.close = true;
    else if (a === '--terminate') opts.terminate = true;
    else if (a === '--attach') opts.attach = Number(wholeFlag(a, argv[++i], 0n, ATTACH_MAX));
    else if (a === '--sessions') opts.sessions = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (isOption(a)) throw new UsageError(`unknown option ${a}`);
    else positional.push(a);
  }
  if (!opts.help) {
    const refusal = flagsRefusal(opts, positional);
    if (refusal !== null) throw new UsageError(refusal);
  }
  return { opts, positional };
}

/* The usage error of flags `opts` and payload words `positional` that do not
 * go together, made before .env is read; null where none: two of --close,
 * --terminate and --keep-open (TWO_ENDS); --sessions with a payload, --file,
 * --send, --attach, --close or --terminate (SESSIONS_ALONE); --attach with a
 * payload or --file (ATTACH_PAYLOAD), with --input or --input-text
 * (DATASET_FLAGS) or without --ipfs (ATTACH_IPFS); any other run but
 * --sessions without --ipfs (NO_IPFS). */
function flagsRefusal(opts, positional) {
  const keepOpen = Boolean(opts.execution.session && opts.execution.session.keepOpen === true);
  if ([opts.close, opts.terminate, keepOpen].filter(Boolean).length > 1) return TWO_ENDS;
  const ipfs = String(opts.ipfs === undefined ? '' : opts.ipfs).trim() !== '';
  if (opts.sessions) {
    const alone = !positional.length && opts.file === undefined && !opts.send.length && opts.attach === undefined
      && !opts.close && !opts.terminate;
    return alone ? null : SESSIONS_ALONE;
  }
  if (opts.attach !== undefined) {
    if (positional.length || opts.file !== undefined) return ATTACH_PAYLOAD;
    if (opts.inputFile !== undefined || opts.inputText !== undefined) return DATASET_FLAGS;
    return ipfs ? null : ATTACH_IPFS;
  }
  return ipfs ? null : NO_IPFS;
}

/* The resources of runner.run() and quoteTask(): cpu, memory, storage and
 * bandwidth, and the execution object nested. */
function resourcesFor(opts, exec) {
  const resources = {};
  for (const [key] of Object.values(RESOURCE_FLAGS)) resources[key] = opts[key];
  resources.execution = exec;
  return resources;
}

/* The options of quoteTask(): the settings the flags give in options.v2, the
 * switches given, and the run's trustedzone where one is named. */
function quoteOptionsFor(opts, trustedzone) {
  const options = { v2: { ...opts.settings }, ...opts.switches };
  if (trustedzone) options.trustedZoneEnclave = trustedzone;
  return options;
}

/* The options of runner.run(): the input dataset and the options of a
 * session (sessionOptionsFor). */
function runOptionsFor(opts, inputData, bid) {
  return { inputData, ...sessionOptionsFor(opts, bid) };
}

/* The options of runner.runSession(): the settings the flags give in
 * options.v2 with `bid` as its maxPricePerCuHourWei, and the switches
 * given. */
function sessionOptionsFor(opts, bid) {
  return { v2: { ...opts.settings, [BID_SETTING]: bid }, ...opts.switches };
}

/* The order's execution object: the EXEC_* keys of env (the project's .env)
 * under the flags, validated; throws the execution.js message. */
function executionFor(opts, env) {
  const fromEnv = execution.fromEnv(env);
  const flags = opts.execution;
  return execution.validate({
    ...fromEnv, ...flags,
    session: { ...fromEnv.session, ...flags.session },
    esr: { ...fromEnv.esr, ...flags.esr },
  });
}

/* --relays-per-hour, else addDORequestV2's relaysPerHour of the execution
 * (execution.js relaysPerHour). */
function relaysPerHourFor(opts, exec) {
  return opts.settings.relaysPerHour === undefined ? execution.relaysPerHour(exec) : opts.settings.relaysPerHour;
}

/* The trustedzone of a run on `row`: --trustedzone, else the row's of the
 * project's SERVICE_TYPE, else TRUSTED_ZONE_IMAGE in its form on the row;
 * null where none is named. */
function trustedzoneFor(opts, row, env) {
  if (opts.trustedzone) return opts.trustedzone;
  const type = env.SERVICE_TYPE;
  if (type && Object.prototype.hasOwnProperty.call(row.trustedzones, type)) return row.trustedzones[type];
  return casConfig.nameOnNetwork(env.TRUSTED_ZONE_IMAGE, row.name) || null;
}

/* The names src/serverless/backend.js of the project in `cwd` declares
 * callable by a payload (payload_form.declaredFunctions), read from the
 * file's text, no backend loaded; none where the file is not there or the
 * parser refuses it. */
function backendNames(cwd) {
  try {
    return payloadForm.declaredFunctions(fs.readFileSync(path.join(cwd, 'src', 'serverless', 'backend.js'), 'utf8'));
  } catch (e) {
    return [];
  }
}

/* `text` ending in "Nothing was sent.": the sentence after it where `text`
 * does not end in it. */
function nothingSent(text) {
  return NOTHING_SENT.test(text) ? text : `${text.replace(/\.$/, '')}. Nothing was sent.`;
}

/* The line of `count` inputs a session's request of `relaysPerHour` x
 * `hours` rows in each direction does not take, null where it takes them:
 * more inputs than a session takes, the most the schema gives
 * session.expectedInputs (MESSAGES_MOST), else more input rows than the
 * request buys with the close row's place kept among them (ROWS_BOUGHT). */
function rowsRefusal(count, relaysPerHour, hours) {
  const most = execution.SCHEMA.find((row) => row.key === 'session.expectedInputs').max;
  if (count > most) return MESSAGES_MOST(most, count);
  if (count + 1 > relaysPerHour * hours) return ROWS_BOUGHT(count, relaysPerHour, hours);
  return null;
}

// `value` where it is a whole number of 0 to 2^53 - 1, else null.
const wholeNumber = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// The message of the thrown value `e`.
const messageOf = (e) => (e instanceof Error ? e.message : String(e));

/* What a run whose runSession() threw `e` before it answered a handle names
 * of what it left, read of the error's members: the order and the request it
 * names (ORDER_LEFT), else the request it names (REQUEST_LEFT), else, where
 * its message does not end in "Nothing was sent.", how this wallet's
 * requests and session orders are found (INTERRUPTED_SESSION); null for an
 * error that names neither and ends so. */
function leftBeforeTheHandle(e) {
  const order = wholeNumber(e && e.orderId);
  const request = wholeNumber(e && e.doRequestId);
  if (order !== null) return ORDER_LEFT(order, request);
  if (request !== null) return REQUEST_LEFT(request);
  return NOTHING_SENT.test(messageOf(e)) ? null : INTERRUPTED_SESSION;
}

/* The first call the loaded runner `loaded` ({ Runner, Session }) lacks, as
 * a function of its class's prototype: of `runnerCalls` on the runner's
 * class; with `handleCalls`, SESSION_RUNNER_MARK on the runner's class, then
 * the session's class (SESSION_CLASS where it is none) and `handleCalls` on
 * it. Null where it lacks none. */
function lackedCall({ Runner, Session }, runnerCalls, handleCalls = null) {
  const calls = handleCalls === null ? runnerCalls : [...runnerCalls, SESSION_RUNNER_MARK];
  const missing = calls.find((call) => typeof Runner.prototype[call] !== 'function');
  if (missing !== undefined) return missing;
  if (handleCalls === null) return null;
  if (typeof Session !== 'function') return SESSION_CLASS;
  return handleCalls.find((call) => typeof Session.prototype[call] !== 'function') || null;
}

/* The IPFS API --ipfs names and its token, ECLD_IPFS_TOKEN else IPFS_TOKEN
 * of `env`: { ipfs, token }; null, the refusal printed with `err`, for the
 * public API without a token. */
function runStorage(opts, env, err) {
  const ipfs = opts.ipfs.trim();
  const token = (env.ECLD_IPFS_TOKEN || env.IPFS_TOKEN || '').trim();
  let host = '';
  try { host = new URL(ipfs).hostname; } catch (e) { /* not a URL: the runner reports it */ }
  if (host === PUBLIC_IPFS_HOST && !token) {
    err(`ecld-run: the public API ${PUBLIC_IPFS_HOST} takes writes only with a writer token `
      + '(ECLD_IPFS_TOKEN or IPFS_TOKEN); name an IPFS API of your own with --ipfs.');
    return null;
  }
  return { ipfs, token };
}

/* The row of the run's network: --network, else BLOCKCHAIN_NETWORK of
 * `env`, else DEFAULT_NETWORK, with --unsafe its twin; null, its sentence
 * printed with `err`, for a network with no twin, a name of no row and a
 * row that holds no PoX. */
function runNetwork(opts, env, err) {
  let name = opts.network || env.BLOCKCHAIN_NETWORK || DEFAULT_NETWORK;
  if (opts.unsafe) {
    const variant = unsafeVariant(name);
    if (!variant) {
      err(`ecld-run: ${name} has no -unsafe variant. -unsafe networks: ${Object.keys(casConfig.UNSAFE_NETWORKS).join(', ')}`);
      return null;
    }
    name = variant;
  }
  const row = networks.rowOf(name);
  if (row === null) {
    err(`ecld-run: ${networks.unknownNetwork(name)}`);
    return null;
  }
  if (!row.pox) {
    err(`ecld-run: ${poxCheck.noContract(row)}`);
    return null;
  }
  return row;
}

/* The runner `loadRunner` loads, with the session's class where
 * `handleCalls` is given, held to `runnerCalls` and `handleCalls`
 * (lackedCall): { Runner, Session, enums }; where it does not load, or lacks
 * a call, its line printed with `err` and the exit status, 1 or 2. */
async function heldRunner(loadRunner, runnerCalls, handleCalls, err) {
  let loaded;
  try {
    loaded = await loadRunner({ session: handleCalls !== null });
  } catch (e) {
    err(`ecld-run: the runner package is not installed or is too old (need @ethernity-cloud/runner ${RUNNER_RANGE}): ${e.message}`);
    return 1;
  }
  const missing = lackedCall(loaded, runnerCalls, handleCalls);
  if (missing !== null) {
    err(`ecld-run: ${RUNNER_LACKS(missing)}`);
    return 2;
  }
  return loaded;
}

/* The signing key of a run (privateKey.js resolvePrivateKey of the
 * environment `startEnv` ecld-run was started with and of the file
 * `envFile`), 0x before its digits; where none is found, its line printed
 * with `err` and the key's exit status. */
async function signingKey(startEnv, envFile, isTTY, err) {
  let privateKey;
  try {
    privateKey = await resolvePrivateKey('run', {
      env: startEnv, file: readEnvFile(envFile), isTTY, promptHidden, log: err,
    });
  } catch (e) {
    if (!(e instanceof KeyError)) throw e;
    if (e.message) err(`ecld-run: ${e.message}`);
    return e.exitCode;
  }
  return privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`;
}

// The network's line of `row` and the runner's `network`, and the line of
// an unsafe network.
function sayNetwork(say, row, network) {
  say(`network    : ${row.name} (${network.address}, chain ${network.chainId})`);
  if (network.unsafe) {
    say('             UNSAFE: no CAS; the enclaves are debug-signed and sign their own certificates');
  }
}

/* The bid of the runner's quoteTask for `resources` on `securelock` with
 * `options`, after the price, the bid and the escrow are printed with `say`.
 * Throws where the quote fails or its bid is outside the PoX's bounds. */
async function quotedBid(runner, resources, securelock, options, say) {
  let quote;
  try {
    quote = await runner.quoteTask(resources, securelock, options);
  } catch (e) {
    throw new Error(`the quote failed: ${e.message}`);
  }
  const bid = BigInt(quote.bidWei);
  say(`price      : ${quote.pricePerCuHourWei} wei per CU-hour`);
  say(`bid        : ${bid} wei per CU-hour (the price and headroomPercent of it)`);
  say(`escrow     : ${quote.escrowWei} wei`);
  if (bid < 1n || bid > MAX_PRICE) throw new Error(`the quoted bid ${bid} is outside the PoX's bounds, 1 to ${MAX_PRICE}`);
  return bid;
}

/* The runner's class and its enums, loaded from @ethernity-cloud/runner;
 * with `session`, the class EthernityCloudSession of its session module
 * beside them (undefined where the module holds none). */
async function importRunner({ session = false } = {}) {
  const runnerMod = await import('@ethernity-cloud/runner');
  const enums = await import('@ethernity-cloud/runner/enums.js');
  const loaded = { Runner: runnerMod.default || runnerMod.EthernityCloudRunner, enums };
  if (session) loaded.Session = (await import('@ethernity-cloud/runner/session.js'))[SESSION_CLASS];
  return loaded;
}

/* Puts on `runner` the listener of its lines, the events of
 * ECStatus.DEFAULT of `enums`: each event's message as one line on `say`,
 * after its phase in brackets where the phase is another than the line's
 * before. */
function showRunnerLines(runner, enums, say) {
  let lastPhase = null;
  runner.addEventListener(enums.ECStatus.DEFAULT, (e) => {
    const d = (e && e.detail) || {};
    if (d.progress !== lastPhase) { lastPhase = d.progress; say(`[${d.progress}] ${d.message}`); }
    else if (d.message) say(`          ${d.message}`);
  });
}

// What a run a signal stopped throws to the end of its road: nothing more
// of the runner or of the handle is called.
class Interrupted extends Error {}

/* The listener of INTERRUPT_SIGNALS a session's run holds on `signals`
 * until done(): at the first signal it writes `ecld-run: interrupted; ` and
 * the text left() answers on the error output with `err`, takes itself off,
 * makes no end of the session and asks `exit` for status 130. awaited()
 * answers a promise's value, and throws Interrupted once a signal came. */
class Interruptions {
  constructor(signals, exit, err) {
    this.signals = signals;
    this.left = () => INTERRUPTED_SESSION;
    this.signalled = false;
    this.stopped = new Promise((resolve) => { this.stop = resolve; });
    this.listener = () => {
      if (this.signalled) return;
      this.signalled = true;
      err(`ecld-run: interrupted; ${this.left()}`);
      this.done();
      this.stop();
      exit(130);
    };
    for (const signal of INTERRUPT_SIGNALS) signals.on(signal, this.listener);
  }

  async awaited(promise) {
    const value = await Promise.race([promise, this.stopped]);
    if (this.signalled) throw new Interrupted();
    return value;
  }

  done() {
    for (const signal of INTERRUPT_SIGNALS) this.signals.removeListener(signal, this.listener);
  }
}

// Whether `output` answers its input: status ok, and no why or a why of
// null.
const answeredOk = (output) => output.status === 'ok' && (output.why === undefined || output.why === null);

// The reason the thrown value `e` carries as its member `reason`, null where
// it carries no text there.
const reasonOf = (e) => (e && typeof e.reason === 'string' ? e.reason : null);

/* A session's run from the handle `session` the runner answered: the inputs
 * --send gives, each after the answer to the one before, every output
 * printed once, the end, and what the run answers. Each call of the handle
 * is awaited through `stop`, the run's Interruptions. */
class SessionRun {
  constructor({ opts, say, out, err, stop }, session) {
    Object.assign(this, { opts, say, out, err, stop, session });
    this.doRequestId = wholeNumber(session.record && session.record.doRequestId);
    // The handles of the session's inputs, and the outputs printed, in
    // their order, with their rows.
    this.inputs = [];
    this.outputs = [];
    this.printed = new Set();
    // The inputs given an output answered ok, and whether a sendInput of the
    // run answered a handle.
    this.answered = 0;
    this.sent = false;
    // Whether an error line or the no-answer line was printed, and the first
    // reason an error printed carries.
    this.failed = false;
    this.reason = null;
    // The summary the end answered, whether the end answered, and the last
    // answer of getStatus() read.
    this.summary = null;
    this.ended = false;
    this.status = null;
  }

  // The line of the error `e`; an Interrupted is thrown on.
  error(e) {
    if (e instanceof Interrupted) throw e;
    this.err(`ecld-run: ${messageOf(e)}`);
    this.failed = true;
    if (this.reason === null) this.reason = reasonOf(e);
  }

  left() {
    this.err(`ecld-run: ${SESSION_LEFT(this.session.orderId)}`);
  }

  // Prints each output of `fresh` not printed yet, in its row's order.
  show(fresh) {
    for (const output of [...fresh].sort((a, b) => a.position - b.position)) {
      if (this.printed.has(output.position)) continue;
      let line = `output     : row ${output.position}, ${output.ack === -1 ? 'answering no input' : `answering input row ${output.ack}`}, status ${output.status}`;
      if (output.status === 'error') line += `, code ${output.code} (${output.name})`;
      if (output.why !== undefined && output.why !== null) line += `, why ${output.why}`;
      this.say(line);
      if (output.data !== undefined && output.data !== null) this.say(output.data);
      this.printed.add(output.position);
      this.outputs.push(output);
    }
  }

  // Sends each of `texts`, each after the answer to the one before; an
  // input that gets no answer ends the sends.
  async send(texts) {
    const { session, stop } = this;
    for (const [index, text] of texts.entries()) {
      const number = index + 1;
      this.say(`sending    : input ${number} of ${texts.length}; the runner's sendInput sends it once the session has `
        + 'started, waiting for the start to the order\'s start deadline');
      const handle = await stop.awaited(session.sendInput(text));
      this.sent = true;
      this.inputs.push(handle);
      this.say(`input      : ${number} of ${texts.length} is input row ${handle.position}`);
      const left = await stop.awaited(session.remainingSeconds());
      const seconds = this.opts.timeout === undefined ? left : Math.min(left, this.opts.timeout);
      const answer = await stop.awaited(session.awaitOutput(handle, seconds));
      if (answer === null) {
        this.err(`ecld-run: ${NO_ANSWER(number, handle.position, seconds)}`);
        this.failed = true;
        return;
      }
      if (answeredOk(answer)) this.answered += 1;
      this.show(await stop.awaited(session.pollOutputs()));
    }
  }

  // The run's end: terminate(true) with `terminate`, else close(true); then
  // the outputs one poll gives, the count's line and the summary.
  async end(terminate) {
    const { session, stop } = this;
    this.say(terminate
      ? 'ending     : terminate(); once this run\'s sends have ended the runner terminates the order where it runs, then '
        + 'waits for the order\'s end and reads the summary'
      : 'ending     : close(); once this run\'s sends have ended the runner sends the close row to a session that takes '
        + 'inputs, waiting until the order\'s start deadline for a session that has not started yet, then waits for the '
        + 'order\'s end and reads the summary');
    try {
      const summary = await stop.awaited(terminate ? session.terminate(true) : session.close(true));
      this.summary = summary === undefined ? null : summary;
    } catch (e) {
      this.error(e);
      this.left();
      return;
    }
    this.ended = true;
    try {
      this.show(await stop.awaited(session.pollOutputs()));
      this.status = await stop.awaited(session.getStatus());
      this.say(`rows       : ${this.status.outputs} output rows of the session on the chain; this run printed `
        + `${this.outputs.length} outputs`);
    } catch (e) {
      this.error(e);
    }
    try {
      this.showSummary();
    } catch (e) {
      this.error(e);
    }
  }

  // The summary's task code where it is neither null nor 0, its result, and
  // the input rows no output answered.
  showSummary() {
    const { summary } = this;
    if (summary === null) return;
    const code = summary.resultTaskCodeInt;
    if (code !== null && code !== undefined && code !== 0) this.say(`task code  : ${code} (${summary.resultTaskCode})`);
    this.say('result     :');
    this.say(summary.result);
    const rows = (summary.unanswered || []).map((handle) => (handle && typeof handle === 'object' ? handle.position : handle));
    if (rows.length) this.say(`unanswered : input rows ${rows.join(', ')}, which no output answers`);
  }

  /* The end the run makes after its sends, one rule for every run of a
   * session: with --terminate terminate(true), with --close close(true);
   * with neither, none where `keepOpen` (session.keepOpen of the run's
   * execution), else close(true) where the run `opened` the session or a
   * sendInput of it answered a handle; with none of them, close(true) after
   * an error whose reason says the session takes no input
   * (NO_INPUT_REASONS). 'terminate', 'close' or null. */
  endOf(opened, keepOpen) {
    if (this.opts.terminate) return 'terminate';
    if (this.opts.close) return 'close';
    if (!keepOpen && (opened || this.sent)) return 'close';
    return NO_INPUT_REASONS.includes(this.reason) ? 'close' : null;
  }

  // The end `end` makes ('close', 'terminate', or for null the line of a
  // session left as it stands), the JSON document with --json; answers the
  // exit status.
  async finish(texts, end) {
    if (end === null) this.left();
    else await this.end(end === 'terminate');
    if (this.opts.json) {
      this.out(jsonText({
        order_id: this.session.orderId, do_request_id: this.doRequestId, inputs: this.inputs, outputs: this.outputs,
        summary: this.summary, status: this.status,
      }, 2));
    }
    const read = end === null || (this.ended && this.summary !== null && (end === 'terminate' || this.summary.success === true));
    return !this.failed && this.answered === texts.length && read ? 0 : 1;
  }

  // The order's line, of the handle's orderId and its record's doRequestId.
  orderLine() {
    this.say(`order      : ${this.session.orderId}${this.doRequestId === null ? '' : ` (DO request ${this.doRequestId})`}`);
  }

  // The run of a session runSession() opened, from its handle on: the
  // order's line and its note, the inputs, the end; answers the exit status.
  async opened(texts, keepOpen) {
    try {
      this.orderLine();
      this.err(`ecld-run: ${ORDER_NOTE(this.session.orderId)}`);
      await this.send(texts);
    } catch (e) {
      this.error(e);
    }
    return this.finish(texts, this.endOf(true, keepOpen));
  }

  // The run of a session attachSession() took up, from its handle on: the
  // order's line, the handles of the session's inputs so far, its outputs,
  // its state, the inputs, the end; answers the exit status.
  async takenUp(texts, keepOpen) {
    const { session, stop } = this;
    try {
      this.orderLine();
      this.say(`reading    : the session of order ${session.orderId}; the runner's handles() waits for a read that holds `
        + 'every row of it');
      this.inputs = [...await stop.awaited(session.handles())];
      this.show(await stop.awaited(session.pollOutputs()));
      this.status = await stop.awaited(session.getStatus());
      const s = this.status;
      this.say(`state      : running ${s.running}, sessionStatus ${s.sessionStatus}, terminated ${s.terminated}, `
        + `remainingSeconds ${s.remainingSeconds}, input rows ${s.inputs}, output rows ${s.outputs}, unanswered input rows `
        + `[${(s.unanswered || []).join(', ')}]; this run printed ${this.outputs.length} outputs`);
      await this.send(texts);
    } catch (e) {
      this.error(e);
    }
    return this.finish(texts, this.endOf(false, keepOpen));
  }
}

/* The runner of a road of a session `run`: constructed with the network's
 * address, the key and the RPC, its lines shown on `say` from then on,
 * setNetwork on a twin and, with `storage`, initializeStorage with the IPFS
 * API and its token, each awaited through `stop`; null, the line printed,
 * where one of them throws. */
async function startRunner(run, stop, storage) {
  const { Runner, enums, network, privateKey, ipfs, token, say, err } = run;
  try {
    const runner = new Runner(network.address, { privateKey, rpcUrl: network.rpcUrl }, network.chainId);
    showRunnerLines(runner, enums, say);
    if (network.unsafe) await stop.awaited(runner.setNetwork(...network.unsafe));
    if (storage) await stop.awaited(runner.initializeStorage(ipfs, undefined, undefined, token || undefined));
    return runner;
  } catch (e) {
    if (e instanceof Interrupted) throw e;
    err(`ecld-run: could not initialise the runner: ${e.message}`);
    return null;
  }
}

/* A road of a session: `road(stop)` with the listener of the signals
 * (Interruptions of the run's `signals` and `exit`) on from before the
 * runner's construction until its end, taken off on every way out; answers
 * the road's exit status, 130 at a signal. */
async function sessionRoad({ signals, exit, err }, road) {
  const stop = new Interruptions(signals, exit, err);
  try {
    return await road(stop);
  } catch (e) {
    if (e instanceof Interrupted) return 130;
    throw e;
  } finally {
    stop.done();
  }
}

/* A session's run: the runner (startRunner, with its storage), the quote
 * without --bid-wei, the lines of the request, runSession() and the road of
 * its handle (SessionRun.opened). */
function openSession(run) {
  return sessionRoad(run, async (stop) => {
    const { opts, resources, securelock, code, trustedzone, exec, say, err } = run;
    const runner = await startRunner(run, stop, true);
    if (runner === null) return 1;
    let bid = opts.settings[BID_SETTING];
    if (bid === undefined) {
      try {
        bid = await stop.awaited(quotedBid(runner, resources, securelock, quoteOptionsFor(opts, trustedzone), say));
      } catch (e) {
        if (e instanceof Interrupted) throw e;
        err(`ecld-run: ${nothingSent(e.message)}`);
        return 1;
      }
    }
    const options = sessionOptionsFor(opts, bid);
    say(`resources  : ${jsonText(resources)}`);
    say(`relays/hour: ${relaysPerHourFor(opts, exec)}`);
    say(`settings   : ${jsonText(options)}`);
    say('submitting order... (this places an on-chain request and costs gas)');
    let session;
    try {
      session = await stop.awaited(runner.runSession(resources, securelock, code, opts.node, trustedzone || null, options));
    } catch (e) {
      if (e instanceof Interrupted) throw e;
      err(`ecld-run: run failed: ${messageOf(e)}`);
      const left = leftBeforeTheHandle(e);
      if (left !== null) err(`ecld-run: ${left}`);
      return 1;
    }
    stop.left = () => HANDED_OVER + SESSION_LEFT(session.orderId);
    return new SessionRun({ ...run, stop }, session).opened(opts.send, exec.session.keepOpen);
  });
}

/* A run of --attach: the runner (startRunner, with its storage), the
 * attach's line, attachSession() of the order --attach names, approving it
 * where the run was given --send, the handle held to that order, and the
 * road of its handle (SessionRun.takenUp). A signal before the handle names
 * the order the run named. */
function takeUp(run) {
  return sessionRoad(run, async (stop) => {
    const { opts, keepOpen, err } = run;
    const order = opts.attach;
    stop.left = () => HANDED_OVER + SESSION_LEFT(order);
    const runner = await startRunner(run, stop, true);
    if (runner === null) return 1;
    const approve = opts.send.length > 0;
    err(`ecld-run: ${approve ? TAKING_UP(order) : READING(order)}`);
    let session;
    try {
      session = await stop.awaited(runner.attachSession(order, { approve }));
    } catch (e) {
      if (e instanceof Interrupted) throw e;
      err(`ecld-run: ${messageOf(e)}`);
      return 1;
    }
    if (Number(session.orderId) !== order) {
      err(`ecld-run: ${OTHER_ORDER(session.orderId, order)}`);
      return 1;
    }
    return new SessionRun({ ...run, stop }, session).takenUp(opts.send, keepOpen);
  });
}

/* A run of --sessions: the runner (startRunner, no storage) and its
 * listSessions(): a line for each entry, the line of none, or with --json
 * the entries; answers the exit status. */
function listSessionsOf(run) {
  return sessionRoad(run, async (stop) => {
    const { opts, say, out, err } = run;
    stop.left = () => SESSIONS_READ;
    const runner = await startRunner(run, stop, false);
    if (runner === null) return 1;
    let entries;
    try {
      entries = await stop.awaited(runner.listSessions());
    } catch (e) {
      if (e instanceof Interrupted) throw e;
      err(`ecld-run: ${messageOf(e)}`);
      return 1;
    }
    if (opts.json) {
      out(jsonText(entries, 2));
      return 0;
    }
    if (!entries.length) {
      say('sessions   : no session request of this wallet with a running order among the requests the RPC answered for '
        + 'the hours listSessions reads');
    }
    for (const entry of entries) {
      say(`session    : order ${entry.orderId} of DO request ${entry.doRequestId}, escrow ${entry.escrowWei} wei, its keys `
        + `${entry.keysHeld ? 'held' : 'not held'} in the runner's key store`);
    }
    return 0;
  });
}

const HELP =`ecld-run — submit a payload to the Ethernity Cloud network (costs gas; needs a funded key).
Local sibling: ecld-test.

usage: ecld-run --ipfs <url> 'hello("World")' | ecld-run --ipfs <url> --file payload.js
       ecld-run --ipfs <url> --input data.json 'fn(___etny_data_set___)'
       ecld-run --ipfs <url> --mode session --send <text> [--send <text> ...] 'ecld.onInput = handler'
       ecld-run --ipfs <url> --attach <order id> [--send <text> ...] [--close | --terminate | --keep-open]
       ecld-run --sessions

payload:   a code string, or --file <path>; a task's input via --input <file> / --input-text <str>; a dApp that
           keeps saved state takes one call of a function of src/serverless/backend.js (a Pynithy dApp's
           backend.py, which ecld-run does not read), or of the SDK's result and read calls, with literal values,
           and of a session the assignment of its input handler, ecld.onInput = handler; a script on a dApp
           without it
storage:   --ipfs <Kubo RPC API URL> (every run but --sessions needs it): the API a request's files and a session's
           inputs go to and a session's outputs are read through, with ECLD_IPFS_TOKEN or IPFS_TOKEN as its
           Authorization header (the public API takes writes only with a writer token)
network:   --network <a network of this release, any case> (default: BLOCKCHAIN_NETWORK from .env, else
           Bloxberg_Testnet); --unsafe: the network's -unsafe twin, which runs without a CAS
enclaves:  --securelock <name> (default PROJECT_NAME), --trustedzone <name> (default: the network's trustedzone of
           SERVICE_TYPE, else TRUSTED_ZONE_IMAGE); on an -unsafe network the defaults take their -unsafe form
key:       PRIVATE_KEY or ECLD_PRIVATE_KEY (a funded 0x key) from env / .env, else ENC_PRIVATE_KEY of .env
           (ecld-publish writes it) decrypted with ECLD_KEY_PASSWORD or the password asked on the terminal
resources: --cpu 1 --memory 1 --storage 10 --bandwidth 1 (1 to 255 each)
execution: each flag overrides its EXEC_* key in .env (ecld-init writes them; the defaults otherwise)
           --mode task (task: one payload through the runner's run(); session: a session through its
           runSession(), below)  --duration-hours 1 (alias --duration)  --parallelism 1  --max-gflops 0
           --headroom 25  --expected-inputs 1  --keep-open / --no-keep-open  --renew / --no-renew
           --max-renewals 0  --expected-commits 0  --expected-new-keys 0
session:   --send <text>: one input of the session, repeated for each input; they are sent in the order given,
           each after the answer to the one before, and each output is printed once, as its row gives it; a text
           that begins with a dash is given as --send=<text>. Before a key is asked for, nothing sent, a run of
           mode session refuses --input and --input-text, more inputs than the request's rows take with the
           close row's place kept, and a payload outside a session's form.
           The end, one rule for every run of a session: --close ends the session by its close row after the
           inputs --send gives, whatever session.keepOpen says: the session takes no further input, the inputs
           sent before it are served and the summary, which names the input rows no output answered, is
           printed; no close row is sent to a session whose inputs are closed, and where the rows bought leave no
           place for it the runner terminates the order in its place and says so. --terminate ends it by a
           termination: the session stops at once, an input not answered yet gets no answer, and the summary is
           printed. --keep-open, or a session.keepOpen of EXEC_SESSION_KEEP_OPEN, where neither --close nor
           --terminate is given, leaves the session as it stands (--no-keep-open turns that off for the run),
           and a run of mode session with no --send then opens the session and leaves it open. With none of them a run of mode session ends
           the session by its close row, and a run of --attach does so after an input it sent and leaves it
           where it sent none. Two of --close, --terminate and --keep-open are a usage error.
           --attach <order id>: take up a session order of this wallet in the place of opening one, with no
           payload and no securelock; it prints the order, the session's outputs and its state. ecld-run --attach
           <order id> reads the session and sends it no input and no close row; without --send it approves no
           order, and of an order that still waits for its approval --close and --terminate send nothing. With
           --send it approves the order where it still waits for its approval, which then runs and is paid by
           its hours, or rejects it where its end lies too near to run, and the runner says what became of its
           request. The runner terminates an order whose program ended before its session opened, at the read
           that gives its notice.
           --sessions: list the session requests of this wallet whose order is processing, through the runner's
           listSessions(), each with its order, its DO request, its escrow and whether the runner's key store
           holds its keys; it needs no --ipfs, no payload and no securelock, and sends nothing.
           What an end bills is the runner's to say: its lines are printed as the run goes. A signal leaves the
           session as it stands and names its order (status 130)
settings:  each passed to the runner in options.v2 when given
           --bid-wei <wei>: the bid per CU-hour, 1 to 2^88 - 1 (default: the runner's quoteTask, the quote's
           price and the headroom per cent of it, printed with the escrow before the request)
           --escrow-wei <wei> (the most the add takes, 1 to 2^96 - 1)  --required-gflops <0-65535>
           --gas-level <1e18 to 2^128 - 1> (default 1e18)  --epc-mib <1-4194240> (the EPC the task needs)
           --relays-per-hour <0-65535> (default: the execution's, execution-spec.json relays.rule)
           --allow-marked-image  --allow-large-files
other:     --node <addr>
           --timeout <sec>: a task's result is waited for that many seconds of the machine's clock at the most
           (default: until the run ends); in a session each answer is waited for to the order's end at the most,
           counted in the chain's time, and that many seconds of it sooner
           --json: the report's JSON alone on the standard output, of a session's run, one opened or one taken
           up, one document of its order_id, do_request_id, inputs, outputs, summary (null where the run made no
           end) and status, of --sessions the runner's entries; every other line on the error output`;

/* Ends the process with `status` once the standard and the error output
 * hold every line written to them. */
function exitProcess(status) {
  process.stdout.write('', () => process.stderr.write('', () => process.exit(status)));
}

/* ecld-run with the arguments `argv` in the project directory `cwd`: its
 * exit status. `env` is the environment (the project's .env is loaded into
 * it), `out` and `err` write a line to the standard and the error output,
 * `isTTY` whether the standard input is a terminal, `loadRunner` gives the
 * runner's class and its enums (importRunner), `signals` is the emitter of
 * the signals a session's run listens to, and `exit` ends the process with a
 * status. */
async function runCommand(argv, {
  cwd = process.cwd(), env = process.env, out = (line) => console.log(line), err = (line) => console.error(line),
  isTTY = Boolean(process.stdin.isTTY), loadRunner = importRunner, signals = process, exit = exitProcess,
} = {}) {
  const envFile = path.join(cwd, '.env');
  // The environment ecld-run was started with, before .env is loaded.
  const startEnv = { ...env };
  let opts;
  let positional;
  try {
    ({ opts, positional } = parseArgs(argv));
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(`ecld-run: ${e.message}\n\n${HELP}`);
    return 2;
  }
  if (opts.help) {
    out(HELP);
    return 0;
  }
  // With --json the standard output holds the report's JSON alone.
  const say = opts.json ? err : out;
  require('dotenv').config({ path: envFile, processEnv: env });
  const keyOfRun = () => signingKey(startEnv, envFile, isTTY, err);

  // --sessions: the network, the runner held to its calls, the key and the
  // list; no execution, no payload, no securelock, no IPFS API.
  if (opts.sessions) {
    const row = runNetwork(opts, env, err);
    if (row === null) return 1;
    const loaded = await heldRunner(loadRunner, RUNNER_SESSIONS_CALLS, HANDLE_CALLS, err);
    if (typeof loaded === 'number') return loaded;
    const { network } = networkFor(loaded.enums, row.name);
    const privateKey = await keyOfRun();
    if (typeof privateKey === 'number') return privateKey;
    sayNetwork(say, row, network);
    return listSessionsOf({ ...loaded, opts, network, privateKey, say, out, err, signals, exit });
  }

  let exec;
  try {
    exec = executionFor(opts, env);
  } catch (e) {
    err(`ecld-run: ${e.message}\n\n${HELP}`);
    return 2;
  }
  const { keepOpen } = exec.session;

  // --attach: the IPFS API, the network, the runner held to its calls, the
  // key and the session taken up, whatever the execution's mode, of which
  // session.keepOpen alone is read; no payload and no securelock.
  if (opts.attach !== undefined) {
    const storage = runStorage(opts, env, err);
    if (storage === null) return 2;
    const row = runNetwork(opts, env, err);
    if (row === null) return 1;
    const loaded = await heldRunner(loadRunner, RUNNER_ATTACH_CALLS, ATTACH_HANDLE_CALLS, err);
    if (typeof loaded === 'number') return loaded;
    const { network } = networkFor(loaded.enums, row.name);
    const privateKey = await keyOfRun();
    if (typeof privateKey === 'number') return privateKey;
    sayNetwork(say, row, network);
    return takeUp({ ...loaded, ...storage, opts, network, privateKey, keepOpen, say, out, err, signals, exit });
  }

  // A session's run takes its inputs with --send, at least one where it is
  // to end the session, none where it opens the session and leaves it open
  // (session.keepOpen and neither --close nor --terminate); --send, --close
  // and --terminate belong to a session.
  const session = exec.mode === 'session';
  let sessionFlags = null;
  if (session && (opts.inputFile !== undefined || opts.inputText !== undefined)) sessionFlags = DATASET_FLAGS;
  else if (session && opts.send.length === 0 && (opts.close || opts.terminate || !keepOpen)) sessionFlags = NO_SEND;
  else if (!session && (opts.send.length || opts.close || opts.terminate)) sessionFlags = SESSION_FLAGS;
  if (sessionFlags !== null) {
    err(`ecld-run: ${sessionFlags}\n\n${HELP}`);
    return 2;
  }

  // ---- payload ----
  let code;
  if (opts.file) code = fs.readFileSync(path.resolve(cwd, opts.file), 'utf8');
  else if (positional.length) code = positional.join(' ');
  else if ((env.ECLD_TEST_CODE || '').trim()) code = env.ECLD_TEST_CODE.trim();
  else {
    err(`ecld-run: provide a payload string, --file, or ECLD_TEST_CODE\n\n${HELP}`);
    return 2;
  }
  if (opts.inputFile !== undefined && opts.inputText !== undefined) {
    err('ecld-run: --input and --input-text are mutually exclusive');
    return 2;
  }
  // The input is the task's input dataset (runner option inputData): sent
  // sealed for the trustedzone and read in the payload as ___etny_data_set___.
  let input = null;
  if (opts.inputFile !== undefined) input = fs.readFileSync(path.resolve(cwd, opts.inputFile), 'utf8');
  else if (opts.inputText !== undefined) input = opts.inputText;

  // ---- storage ----
  const storage = runStorage(opts, env, err);
  if (storage === null) return 2;
  const { ipfs, token } = storage;

  // ---- network / enclaves ----
  const row = runNetwork(opts, env, err);
  if (row === null) return 1;
  const securelock = opts.securelock || casConfig.nameOnNetwork(env.PROJECT_NAME, row.name);
  if (!securelock) {
    err('ecld-run: no securelock enclave: set PROJECT_NAME in .env (run ecld-init/ecld-publish) or pass --securelock.');
    return 1;
  }
  // A session's inputs are counted against the rows its request buys and
  // the most a session takes, before anything is read or sent.
  if (session) {
    const refused = rowsRefusal(opts.send.length, relaysPerHourFor(opts, exec), exec.durationHours);
    if (refused !== null) {
      err(`ecld-run: ${refused}`);
      return 2;
    }
  }
  // A dApp that keeps saved state takes a payload of one form. Sent to the
  // project's own securelock, a Nodenithy dApp's payload is held to a plain
  // task's form, or a session's (payload_form.js), with the names its
  // backend file's text declares, before the runner is loaded or a key is
  // asked for; on a Pynithy dApp, whose backend is Python, ecld-run says
  // once that it reads no Python (pythonBackend.js PYTHON_NOT_READ), checks
  // nothing and sends the payload as given.
  const ownSecurelock = !opts.securelock || opts.securelock === env.PROJECT_NAME || securelock === casConfig.nameOnNetwork(env.PROJECT_NAME, row.name);
  if (networks.stateOn(env) && ownSecurelock) {
    if (env.SERVICE_TYPE === 'Pynithy') {
      say(PYTHON_NOT_READ);
    } else if (payloadForm.payloadForm(code, backendNames(cwd), { session }) === null) {
      err(`ecld-run: ${session ? SESSION_FORM : SAVED_STATE_PAYLOAD}`);
      return 2;
    }
  }
  const trustedzone = trustedzoneFor(opts, row, env);

  // ---- runner (ESM) ----
  const loaded = session
    ? await heldRunner(loadRunner, RUNNER_SESSION_CALLS, HANDLE_CALLS, err)
    : await heldRunner(loadRunner, RUNNER_CALLS, null, err);
  if (typeof loaded === 'number') return loaded;
  const { Runner, enums } = loaded;
  const { network } = networkFor(enums, row.name);

  // ---- key ----
  const privateKey = await keyOfRun();
  if (typeof privateKey === 'number') return privateKey;

  sayNetwork(say, row, network);
  say(`securelock : ${securelock}`);
  say(`trustedzone: ${trustedzone || '(runner default)'}`);
  say(`ipfs       : ${ipfs}`);
  say(`payload    : ${JSON.stringify(code)}`);
  if (session) {
    say(`inputs     : ${opts.send.length}`);
    return openSession({
      opts, Runner, enums, network, privateKey, ipfs, token, resources: resourcesFor(opts, exec), securelock, code,
      trustedzone, exec, say, out, err, signals, exit,
    });
  }
  say(`input      : ${input === null ? '<empty>' : JSON.stringify(input.slice(0, 80))}`);

  // ---- drive the runner ----
  let runner;
  try {
    runner = new Runner(network.address, { privateKey, rpcUrl: network.rpcUrl }, network.chainId);
    if (network.unsafe) await runner.setNetwork(...network.unsafe);
    await runner.initializeStorage(ipfs, undefined, undefined, token || undefined);
  } catch (e) {
    err(`ecld-run: could not initialise the runner: ${e.message}`);
    return 1;
  }
  showRunnerLines(runner, enums, say);

  const resources = resourcesFor(opts, exec);
  let bid = opts.settings[BID_SETTING];
  if (bid === undefined) {
    try {
      bid = await quotedBid(runner, resources, securelock, quoteOptionsFor(opts, trustedzone), say);
    } catch (e) {
      err(`ecld-run: ${nothingSent(e.message)}`);
      return 1;
    }
  }
  const runOptions = runOptionsFor(opts, input, bid);
  const { inputData, ...settings } = runOptions;
  say(`resources  : ${jsonText(resources)}`);
  say(`relays/hour: ${relaysPerHourFor(opts, exec)}`);
  say(`settings   : ${jsonText(settings)}`);
  say('submitting order... (this places an on-chain request and costs gas)');

  const done = new Promise((resolve) => {
    runner.addEventListener(enums.ECStatus.SUCCESS, () => resolve('SUCCESS'));
    runner.addEventListener(enums.ECStatus.ERROR, (e) => {
      resolve({ error: (e && e.detail && e.detail.message) || 'unknown error' });
    });
  });
  // run() settles when the task ends and the events resolve `done`; with
  // --timeout ecld-run's own wait ends after that many seconds.
  let timer = null;
  const ends = [done];
  if (opts.timeout !== undefined) {
    ends.push(new Promise((resolve) => { timer = setTimeout(() => resolve('TIMEOUT'), opts.timeout * 1000); }));
  }
  try {
    ends.push(runner.run(resources, securelock, code, opts.node, trustedzone || null, runOptions)
      .catch((e) => ({ error: e.message })));
    const outcome = await Promise.race(ends);
    if (timer) clearTimeout(timer);
    if (outcome === 'TIMEOUT') {
      err(`\necld-run: no result after ${opts.timeout}s; the order may still process on-chain.`);
      return 1;
    }
    return await reportRun(runner, outcome, { json: opts.json, out, err });
  } catch (e) {
    if (timer) clearTimeout(timer);
    err(`ecld-run: run failed: ${e && e.stack ? e.stack : e}`);
    return 1;
  }
}

if (require.main === module) {
  runCommand(process.argv.slice(2)).then(exitProcess, (e) => {
    console.error(e && e.stack ? e.stack : String(e));
    exitProcess(1);
  });
}

module.exports = {
  parseArgs, executionFor, relaysPerHourFor, resourcesFor, quoteOptionsFor, runOptionsFor, sessionOptionsFor, runCommand,
  UsageError, HELP, NO_IPFS, RUNNER_CALLS, RUNNER_SESSION_CALLS, RUNNER_ATTACH_CALLS, RUNNER_SESSIONS_CALLS, HANDLE_CALLS,
  ATTACH_HANDLE_CALLS, SESSION_CLASS, SESSION_RUNNER_MARK, INTERRUPT_SIGNALS, NO_INPUT_REASONS, ATTACH_MAX,
  SETTING_FLAGS, SWITCH_FLAGS, RESOURCE_FLAGS,
  MAX_PRICE, MAX_ESCROW, MAX_GAS_LEVEL, GAS_LEVEL_MIN, REQUIRED_GFLOPS_MAX, EPC_MIB_MAX, RELAYS_PER_HOUR_MAX, MAX_RESOURCE,
  SAVED_STATE_PAYLOAD, SESSION_FORM, ROWS_BOUGHT, MESSAGES_MOST, RUNNER_LACKS, NO_ANSWER, ATTACH_DOES, WAYS_ON, ORDER_NOTE,
  SESSION_LEFT, REQUEST_LEFT, ORDER_LEFT, READING, TAKING_UP, OTHER_ORDER, INTERRUPTED_SESSION, HANDED_OVER,
  SESSIONS_READ, DATASET_FLAGS, NO_SEND, SESSION_FLAGS, SEND_TEXT, TWO_ENDS, ATTACH_PAYLOAD, ATTACH_IPFS, SESSIONS_ALONE,
};
