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
 * takes writes only with a token. Without --ipfs ecld-run ends with status 2
 * before anything is read or sent.
 *
 * The order's execution object (execution.js) is read from the EXEC_* keys
 * of .env, as ecld-init writes them, and each flag overrides its key; it is
 * validated before the network is read and passed nested as
 * resources.execution. A run of mode session ends ecld-run with status 2
 * before a key is asked for and before anything is read from the chain or
 * sent (SESSION_LATER).
 *
 * The resources are cpu, memory, storage and bandwidth and the execution;
 * each setting flag gives the runner's setting of its name in options.v2
 * (SETTING_FLAGS), each switch its option (SWITCH_FLAGS). Without --bid-wei
 * ecld-run asks the runner's quoteTask for the bid (the quote's price and
 * headroomPercent of it), prints the price, the bid and the escrow, and sends
 * that bid as options.v2.maxPricePerCuHourWei; a quote that fails ends the
 * run with status 1 and nothing sent.
 *
 * With --json the standard output holds the report's JSON alone and every
 * other line goes to the error output. --timeout ends ecld-run's own wait;
 * without it ecld-run waits until the runner's run ends.
 *
 * The runner is ESM; this CJS entry loads it with dynamic import() and ends
 * with status 2 where the runner it loaded holds no call ecld-run makes
 * (RUNNER_CALLS).
 *
 * Usage, from the project root:
 *
 *   npx ecld-run --ipfs http://127.0.0.1:5001 'hello("World")'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --file payload.js
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --input data.json 'processData(___etny_data_set___)'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --bid-wei 1200000000000000000 --epc-mib 256 'hello("World")'
 *   npx ecld-run --ipfs http://127.0.0.1:5001 --json 'hello("World")'
 *
 * Exit code 0 on a SUCCESS task result, 1 otherwise; 2 on a usage error, a
 * run of mode session, a runner that holds no call ecld-run makes and a
 * stored key it cannot decrypt.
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

// The end of a run of mode session.
const SESSION_LATER = 'a session through ecld-run comes with a later version of this SDK.';

// The refusal of a run that names no IPFS API.
const NO_IPFS = 'a request\'s files go to an IPFS API you name: pass --ipfs <Kubo RPC API URL>, e.g. '
  + 'http://127.0.0.1:5001 (with ECLD_IPFS_TOKEN or IPFS_TOKEN where it takes writes with a token). Nothing was sent.';

// The network of a run that names none, where .env names none either.
const DEFAULT_NETWORK = 'Bloxberg_Testnet';

// The calls of the runner's class ecld-run makes.
const RUNNER_CALLS = ['setNetwork', 'initializeStorage', 'addEventListener', 'quoteTask', 'run', 'getResult', 'getStructuredResult'];

// The range of the runner this SDK depends on.
const RUNNER_RANGE = require('./package.json').dependencies['@ethernity-cloud/runner'];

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
 * bounds, and, unless --help is asked, a run without --ipfs (NO_IPFS). */
function parseArgs(argv) {
  const opts = { node: '', execution: {}, settings: {}, switches: {} };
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
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (isOption(a)) throw new UsageError(`unknown option ${a}`);
    else positional.push(a);
  }
  if (!opts.help && String(opts.ipfs === undefined ? '' : opts.ipfs).trim() === '') throw new UsageError(NO_IPFS);
  return { opts, positional };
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

/* The options of runner.run(): the input dataset, the settings the flags give
 * in options.v2 with `bid` as its maxPricePerCuHourWei, and the switches
 * given. */
function runOptionsFor(opts, inputData, bid) {
  return { inputData, v2: { ...opts.settings, [BID_SETTING]: bid }, ...opts.switches };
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
  return /Nothing was sent\.$/.test(text) ? text : `${text.replace(/\.$/, '')}. Nothing was sent.`;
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

/* The runner's class and its enums, loaded from @ethernity-cloud/runner. */
async function importRunner() {
  const runnerMod = await import('@ethernity-cloud/runner');
  const enums = await import('@ethernity-cloud/runner/enums.js');
  return { Runner: runnerMod.default || runnerMod.EthernityCloudRunner, enums };
}

const HELP = `ecld-run — submit a payload to the Ethernity Cloud network (costs gas; needs a funded key).
Local sibling: ecld-test.

usage: ecld-run --ipfs <url> 'hello("World")' | ecld-run --ipfs <url> --file payload.js
       ecld-run --ipfs <url> --input data.json 'fn(___etny_data_set___)'

payload:   a code string, or --file <path>; input via --input <file> / --input-text <str>; a dApp that keeps saved
           state takes one call of a function of src/serverless/backend.js (a Pynithy dApp's backend.py, which
           ecld-run does not read), or of the SDK's result and read calls, with literal values, and a script on a
           dApp without it
storage:   --ipfs <Kubo RPC API URL> (required): the API a request's files go to, with ECLD_IPFS_TOKEN or IPFS_TOKEN
           as its Authorization header (the public API takes writes only with a writer token)
network:   --network <a network of this release, any case> (default: BLOCKCHAIN_NETWORK from .env, else
           Bloxberg_Testnet); --unsafe: the network's -unsafe twin, which runs without a CAS
enclaves:  --securelock <name> (default PROJECT_NAME), --trustedzone <name> (default: the network's trustedzone of
           SERVICE_TYPE, else TRUSTED_ZONE_IMAGE); on an -unsafe network the defaults take their -unsafe form
key:       PRIVATE_KEY or ECLD_PRIVATE_KEY (a funded 0x key) from env / .env, else ENC_PRIVATE_KEY of .env
           (ecld-publish writes it) decrypted with ECLD_KEY_PASSWORD or the password asked on the terminal
resources: --cpu 1 --memory 1 --storage 10 --bandwidth 1 (1 to 255 each)
execution: each flag overrides its EXEC_* key in .env (ecld-init writes them; the defaults otherwise)
           --mode task (a session through ecld-run comes with a later version)  --duration-hours 1 (alias
           --duration)  --parallelism 1  --max-gflops 0  --headroom 25  --expected-inputs 1
           --keep-open / --no-keep-open  --renew / --no-renew  --max-renewals 0  --expected-commits 0
           --expected-new-keys 0
settings:  each passed to the runner in options.v2 when given
           --bid-wei <wei>: the bid per CU-hour, 1 to 2^88 - 1 (default: the runner's quoteTask, the quote's
           price and the headroom per cent of it, printed with the escrow before the request)
           --escrow-wei <wei> (the most the add takes, 1 to 2^96 - 1)  --required-gflops <0-65535>
           --gas-level <1e18 to 2^128 - 1> (default 1e18)  --epc-mib <1-4194240> (the EPC the task needs)
           --relays-per-hour <0-65535> (default: the execution's, execution-spec.json relays.rule)
           --allow-marked-image  --allow-large-files
other:     --node <addr>  --timeout <sec> (default: wait until the run ends)
           --json (the report's JSON alone on the standard output, every other line on the error output)`;

/* ecld-run with the arguments `argv` in the project directory `cwd`: its
 * exit status. `env` is the environment (the project's .env is loaded into
 * it), `out` and `err` write a line to the standard and the error output,
 * `isTTY` whether the standard input is a terminal, and `loadRunner` gives
 * the runner's class and its enums. */
async function runCommand(argv, {
  cwd = process.cwd(), env = process.env, out = (line) => console.log(line), err = (line) => console.error(line),
  isTTY = Boolean(process.stdin.isTTY), loadRunner = importRunner,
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

  let exec;
  try {
    exec = executionFor(opts, env);
  } catch (e) {
    err(`ecld-run: ${e.message}\n\n${HELP}`);
    return 2;
  }
  if (exec.mode === 'session') {
    err(`ecld-run: ${SESSION_LATER}`);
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
  const ipfs = opts.ipfs.trim();
  const token = (env.ECLD_IPFS_TOKEN || env.IPFS_TOKEN || '').trim();
  let host = '';
  try { host = new URL(ipfs).hostname; } catch (e) { /* not a URL: the runner reports it */ }
  if (host === PUBLIC_IPFS_HOST && !token) {
    err(`ecld-run: the public API ${PUBLIC_IPFS_HOST} takes writes only with a writer token `
      + '(ECLD_IPFS_TOKEN or IPFS_TOKEN); name an IPFS API of your own with --ipfs.');
    return 2;
  }

  // ---- network / enclaves ----
  let name = opts.network || env.BLOCKCHAIN_NETWORK || DEFAULT_NETWORK;
  if (opts.unsafe) {
    const variant = unsafeVariant(name);
    if (!variant) {
      err(`ecld-run: ${name} has no -unsafe variant. -unsafe networks: ${Object.keys(casConfig.UNSAFE_NETWORKS).join(', ')}`);
      return 1;
    }
    name = variant;
  }
  const row = networks.rowOf(name);
  if (row === null) {
    err(`ecld-run: ${networks.unknownNetwork(name)}`);
    return 1;
  }
  if (!row.pox) {
    err(`ecld-run: ${poxCheck.noContract(row)}`);
    return 1;
  }
  const securelock = opts.securelock || casConfig.nameOnNetwork(env.PROJECT_NAME, row.name);
  if (!securelock) {
    err('ecld-run: no securelock enclave: set PROJECT_NAME in .env (run ecld-init/ecld-publish) or pass --securelock.');
    return 1;
  }
  // A dApp that keeps saved state takes a payload of one form. Sent to the
  // project's own securelock, a Nodenithy dApp's payload is held to a plain
  // task's form (payload_form.js) with the names its backend file's text
  // declares, before the runner is loaded or a key is asked for; on a
  // Pynithy dApp, whose backend is Python, ecld-run says once that it reads
  // no Python (pythonBackend.js PYTHON_NOT_READ), checks nothing and sends
  // the payload as given.
  const ownSecurelock = !opts.securelock || opts.securelock === env.PROJECT_NAME || securelock === casConfig.nameOnNetwork(env.PROJECT_NAME, row.name);
  if (networks.stateOn(env) && ownSecurelock) {
    if (env.SERVICE_TYPE === 'Pynithy') {
      say(PYTHON_NOT_READ);
    } else if (payloadForm.payloadForm(code, backendNames(cwd)) === null) {
      err(`ecld-run: ${SAVED_STATE_PAYLOAD}`);
      return 2;
    }
  }
  const trustedzone = trustedzoneFor(opts, row, env);

  // ---- runner (ESM) ----
  let Runner;
  let enums;
  try {
    ({ Runner, enums } = await loadRunner());
  } catch (e) {
    err(`ecld-run: the runner package is not installed or is too old (need @ethernity-cloud/runner ${RUNNER_RANGE}): ${e.message}`);
    return 1;
  }
  const missing = RUNNER_CALLS.find((call) => typeof Runner.prototype[call] !== 'function');
  if (missing) {
    err(`ecld-run: the runner this command loaded holds no ${missing}(): ecld-run needs a newer @ethernity-cloud/runner (${RUNNER_RANGE}).`);
    return 2;
  }
  const { network } = networkFor(enums, row.name);

  // ---- key ----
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
  if (!privateKey.startsWith('0x')) privateKey = `0x${privateKey}`;

  say(`network    : ${row.name} (${network.address}, chain ${network.chainId})`);
  if (network.unsafe) {
    say('             UNSAFE: no CAS; the enclaves are debug-signed and sign their own certificates');
  }
  say(`securelock : ${securelock}`);
  say(`trustedzone: ${trustedzone || '(runner default)'}`);
  say(`ipfs       : ${ipfs}`);
  say(`payload    : ${JSON.stringify(code)}`);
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

  let lastPhase = null;
  runner.addEventListener(enums.ECStatus.DEFAULT, (e) => {
    const d = (e && e.detail) || {};
    if (d.progress !== lastPhase) { lastPhase = d.progress; say(`[${d.progress}] ${d.message}`); }
    else if (d.message) say(`          ${d.message}`);
  });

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
  // The process ends once the standard and the error output hold every line
  // written to them.
  const exit = (status) => process.stdout.write('', () => process.stderr.write('', () => process.exit(status)));
  runCommand(process.argv.slice(2)).then(exit, (e) => {
    console.error(e && e.stack ? e.stack : String(e));
    exit(1);
  });
}

module.exports = {
  parseArgs, executionFor, relaysPerHourFor, resourcesFor, quoteOptionsFor, runOptionsFor, runCommand, UsageError, HELP,
  SESSION_LATER, NO_IPFS, RUNNER_CALLS, SETTING_FLAGS, SWITCH_FLAGS, RESOURCE_FLAGS,
  MAX_PRICE, MAX_ESCROW, MAX_GAS_LEVEL, GAS_LEVEL_MIN, REQUIRED_GFLOPS_MAX, EPC_MIB_MAX, RELAYS_PER_HOUR_MAX, MAX_RESOURCE,
};
