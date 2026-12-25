// ecld-run (run.js) over a stand-in of the runner (helpers/runner_standin.js)
// whose enums are the runner's at RUNNER_COMMIT (helpers/runnerCheckout.js;
// the tests that drive a run skip where no checkout holds the commit): the
// flags and their bounds, the IPFS API the caller names, the network of a
// row, the trustedzone, a run of mode session, the key, the bid of the
// quote, the settings under the runner's names, --json and --timeout, a
// payload of a dApp with saved state on each road. A run
// is runCommand in this process, in a scratch project; nothing reaches a
// chain or a network.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const run = require('../run.js');
const { parseArgs, executionFor, relaysPerHourFor, runCommand, UsageError, SESSION_LATER, NO_IPFS } = run;
const { DEFAULTS } = require('../execution.js');
const networks = require('../networks.js');
const poxCheck = require('../poxCheck.js');
const { PYTHON_NOT_READ } = require('../pynithy/pythonBackend.js');
const { standIn } = require('./helpers/runner_standin.js');
const { runnerEnums, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');

const ROOT = path.join(__dirname, '..');
const KEY = `0x${'44'.repeat(32)}`;
const IPFS = 'http://127.0.0.1:5001';
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const PROJECT = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\n';
const QUOTE = { pricePerCuHourWei: 4000000000000000000n, bidWei: 5000000000000000000n, lowestBidWei: null, escrowWei: 23400000000000000000n, parts: {}, servingGas: 0n };
const RANGE = require('../package.json').dependencies['@ethernity-cloud/runner'];

// The runner's enums at RUNNER_COMMIT, loaded before the runs.
let enums = null;
const driven = runnerFile('enums.js') === null ? runnerNotHeld() : false;

// ecld-run with `args` (and --ipfs `ipfs` where it is not null) in a scratch
// project whose .env is `envFile` and whose src/serverless/backend.js is
// `backend` where it is given, its environment `env` alone, over a stand-in
// runner of `scene`: resolves { status, out, err, calls, named, loaded }.
async function ecldRun(t, args, { envFile = PROJECT, env = { ECLD_PRIVATE_KEY: KEY }, scene = {}, ipfs = IPFS, isTTY = false, backend = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (envFile !== null) fs.writeFileSync(path.join(dir, '.env'), envFile);
  if (backend !== null) {
    fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), backend);
  }
  const runner = standIn(enums, { quote: QUOTE, ...scene });
  const lines = { out: [], err: [] };
  let loaded = 0;
  const status = await runCommand([...(ipfs === null ? [] : ['--ipfs', ipfs]), ...args], {
    cwd: dir, env: { ...env }, isTTY,
    out: (line) => lines.out.push(String(line)), err: (line) => lines.err.push(String(line)),
    loadRunner: () => { loaded += 1; return runner.load(); },
  });
  return { status, ...lines, calls: runner.calls, named: runner.named, loaded };
}

// The resources and the options of the run's one run() call.
const ranWith = (r) => {
  const [call] = r.named('run');
  return { resources: call[1], securelock: call[2], code: call[3], node: call[4], trustedzone: call[5], options: call[6] };
};

test('--mode without a value, or followed by another flag, is a usage error and overrides nothing', () => {
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--mode']), { message: '--mode takes a value, got undefined' });
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--mode', '']), UsageError);
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--mode', '--json', 'x']), { message: '--mode takes a value, got "--json"' });
  assert.equal(parseArgs(['--ipfs', IPFS, '--mode', ' session ']).opts.execution.mode, 'session');
  const env = { EXEC_MODE: 'session', EXEC_SESSION_EXPECTED_INPUTS: '5' };
  assert.equal(executionFor(parseArgs(['--ipfs', IPFS]).opts, env).mode, 'session');
});

test('the execution flags fill the nested execution; --duration maps to durationHours; --expected-new-keys is the eleventh key', () => {
  const { opts } = parseArgs([
    '--ipfs', IPFS, '--mode', 'session', '--duration', '3', '--parallelism', '2', '--max-gflops', '150', '--headroom', '10',
    '--expected-inputs', '5', '--keep-open', '--renew', '--max-renewals', '2', '--expected-commits', '4', '--expected-new-keys', '3',
    '--relays-per-hour', '20', 'hello()',
  ]);
  assert.deepEqual(opts.execution, {
    mode: 'session', durationHours: 3, parallelism: 2, maxGflops: 150, headroomPercent: 10,
    session: { expectedInputs: 5, keepOpen: true, renew: true, maxRenewals: 2 },
    esr: { expectedCommits: 4, expectedNewKeys: 3 },
  });
  assert.deepEqual(opts.settings, { relaysPerHour: 20 });
  assert.equal(parseArgs(['--ipfs', IPFS, '--duration-hours', '4']).opts.execution.durationHours, 4);
  assert.deepEqual(parseArgs(['--ipfs', IPFS, '--no-keep-open', '--no-renew']).opts.execution.session, { keepOpen: false, renew: false });
  assert.equal(parseArgs(['--ipfs', IPFS]).opts.timeout, undefined);
});

test('--max-gflops 150 gives maxGflops 150 through the execution alone', () => {
  const { opts, positional } = parseArgs(['--ipfs', IPFS, '--max-gflops', '150', 'hello()']);
  assert.deepEqual(opts.execution, { maxGflops: 150 });
  assert.deepEqual(opts.settings, {});
  assert.deepEqual(positional, ['hello()']);
  assert.equal(executionFor(opts, {}).maxGflops, 150);
  assert.equal(executionFor(parseArgs(['--ipfs', IPFS]).opts, { EXEC_MAX_GFLOPS: '150' }).maxGflops, 150);
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--max-gflops', '1.5']), { message: '--max-gflops takes a non-negative integer, got "1.5"' });
});

test('an unknown option is a usage error; a code string, a number and a spaced argument are payload', () => {
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--max-cu', '150', 'hello()']), { message: 'unknown option --max-cu' });
  assert.throws(() => parseArgs(['--ipfs', IPFS, 'hello()', '--cu']), { message: 'unknown option --cu' });
  assert.throws(() => parseArgs(['--ipfs', IPFS, '-x']), { message: 'unknown option -x' });
  assert.deepEqual(parseArgs(['--ipfs', IPFS, '-1', '-2.5', '- x', 'hello("--max-cu")']).positional, ['-1', '-2.5', '- x', 'hello("--max-cu")']);
});

test('the flags of the releases before are no flags of ecld-run: --task-price, --validators, --bid-ceiling-wei, --min-node-score', () => {
  for (const flag of ['--task-price', '--validators', '--bid-ceiling-wei', '--min-node-score']) {
    assert.throws(() => parseArgs(['--ipfs', IPFS, flag, '1', 'hello()']), { message: `unknown option ${flag}` }, flag);
  }
});

test('ecld-run --max-cu 150 exits 2 with the usage error and submits nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-run-'));
  try {
    const env = { ...process.env, ECLD_PRIVATE_KEY: '', PRIVATE_KEY: '', ECLD_KEY_PASSWORD: '', ENC_PRIVATE_KEY: '' };
    const r = spawnSync(process.execPath, [path.join(ROOT, 'run.js'), '--ipfs', IPFS, '--max-cu', '150', 'hello()'],
      { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^ecld-run: unknown option --max-cu\n\n/);
    assert.equal(r.stdout, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ecld-run without --ipfs, or with a blank one, exits 2 over NO_IPFS before anything is read or sent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-run-'));
  try {
    for (const ipfs of [[], ['--ipfs', ''], ['--ipfs', '  ']]) {
      const r = spawnSync(process.execPath, [path.join(ROOT, 'run.js'), ...ipfs, 'hello()'], { cwd: dir, env: { ...process.env, ECLD_PRIVATE_KEY: KEY }, encoding: 'utf8' });
      assert.equal(r.status, 2, r.stderr);
      assert.ok(r.stderr.startsWith(`ecld-run: ${NO_IPFS}\n\n`), r.stderr);
      assert.equal(r.stdout, '');
    }
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('executionFor refuses an EXEC_MAX_CU in .env naming the variable', () => {
  assert.throws(() => executionFor(parseArgs(['--ipfs', IPFS, '--max-gflops', '150']).opts, { EXEC_MAX_CU: '1500' }),
    { message: /^execution has an unknown variable "EXEC_MAX_CU" \(the execution variables: EXEC_MODE, / });
});

test('executionFor reads .env and lets a flag override its key', () => {
  const env = { EXEC_MODE: 'session', EXEC_DURATION_HOURS: '2', EXEC_SESSION_EXPECTED_INPUTS: '5', EXEC_SESSION_KEEP_OPEN: 'true' };
  assert.deepEqual(executionFor(parseArgs(['--ipfs', IPFS]).opts, env), {
    ...DEFAULTS, mode: 'session', durationHours: 2,
    session: { ...DEFAULTS.session, expectedInputs: 5, keepOpen: true },
  });
  const over = executionFor(parseArgs(['--ipfs', IPFS, '--duration', '4', '--expected-inputs', '1', '--no-keep-open']).opts, env);
  assert.equal(over.durationHours, 4);
  assert.deepEqual(over.session, { ...DEFAULTS.session, expectedInputs: 1, keepOpen: false });
  assert.equal(over.mode, 'session');
  assert.deepEqual(executionFor(parseArgs(['--ipfs', IPFS]).opts, {}), DEFAULTS);
});

test('executionFor refuses an invalid value with the fixture message, from .env or a flag', () => {
  assert.throws(() => executionFor(parseArgs(['--ipfs', IPFS]).opts, { EXEC_DURATION_HOURS: '0' }),
    { message: 'execution.durationHours must be an integer between 1 and 65535' });
  assert.throws(() => executionFor(parseArgs(['--ipfs', IPFS, '--mode', 'batch']).opts, {}),
    { message: 'execution.mode must be "task" or "session"' });
  assert.throws(() => executionFor(parseArgs(['--ipfs', IPFS, '--renew']).opts, {}),
    { message: 'execution.session.maxRenewals must be >= 1 when execution.session.renew is true' });
  assert.throws(() => executionFor(parseArgs(['--ipfs', IPFS, '--expected-new-keys', '1']).opts, {}),
    { message: 'execution.esr.expectedNewKeys must be an integer between 0 and execution.esr.expectedCommits' });
});

test('relaysPerHourFor is execution.js relaysPerHour of the execution unless --relays-per-hour names it', () => {
  const session = executionFor(parseArgs(['--ipfs', IPFS, '--mode', 'session', '--expected-inputs', '5']).opts, {});
  assert.equal(relaysPerHourFor(parseArgs(['--ipfs', IPFS]).opts, session), 6);
  const task = executionFor(parseArgs(['--ipfs', IPFS, '--expected-commits', '3', '--duration', '2']).opts, {});
  assert.equal(relaysPerHourFor(parseArgs(['--ipfs', IPFS]).opts, task), 2);
  assert.equal(relaysPerHourFor(parseArgs(['--ipfs', IPFS, '--relays-per-hour', '3']).opts, task), 3);
});

test('each setting and each resource takes its two ends, and a value outside them is a usage error', () => {
  const ends = [
    ['--bid-wei', 'maxPricePerCuHourWei', 1n, (1n << 88n) - 1n], ['--escrow-wei', 'escrowWei', 1n, (1n << 96n) - 1n],
    ['--required-gflops', 'requiredGflops', 0, 65535], ['--gas-level', 'gasLevel', 10n ** 18n, (1n << 128n) - 1n],
    ['--epc-mib', 'epcMiB', 1, 4194240], ['--relays-per-hour', 'relaysPerHour', 0, 65535],
  ];
  for (const [flag, key, low, high] of ends) {
    for (const value of [low, high]) assert.equal(parseArgs(['--ipfs', IPFS, flag, String(value)]).opts.settings[key], value, `${flag} ${value}`);
    const below = BigInt(low) - 1n;
    for (const value of [...(below >= 0n ? [String(below)] : ['-1']), String(BigInt(high) + 1n), '1.5', 'x']) {
      assert.throws(() => parseArgs(['--ipfs', IPFS, flag, value]), UsageError, `${flag} ${value}`);
    }
  }
  assert.throws(() => parseArgs(['--ipfs', IPFS, '--bid-wei', '0']), { message: '--bid-wei takes a whole number from 1 to 309485009821345068724781055, got 0' });
  for (const flag of ['--cpu', '--memory', '--storage', '--bandwidth']) {
    for (const value of [1, 255]) assert.equal(parseArgs(['--ipfs', IPFS, flag, String(value)]).opts[flag.slice(2)], value, `${flag} ${value}`);
    for (const value of ['0', '256', '1.5']) assert.throws(() => parseArgs(['--ipfs', IPFS, flag, value]), UsageError, `${flag} ${value}`);
  }
  for (const value of ['0', '1.5', String(2 ** 31)]) assert.throws(() => parseArgs(['--ipfs', IPFS, '--timeout', value]), UsageError, value);
  assert.equal(parseArgs(['--ipfs', IPFS, '--timeout', '2147483']).opts.timeout, 2147483);
});

test.describe('a run over the stand-in runner', { skip: driven }, () => {
  test.before(async () => { enums = await runnerEnums(); });

  test('with --bid-wei no quote is asked: the bid is options.v2.maxPricePerCuHourWei, with the resources, the securelock, the row\'s trustedzone and the input', async (t) => {
    const r = await ecldRun(t, ['--bid-wei', '1200000000000000000', '--input-text', 'a,b', 'hello()']);
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(r.named('quoteTask'), []);
    assert.deepEqual(r.calls.map((c) => c[0]), ['construct', 'initializeStorage', 'run']);
    assert.deepEqual(r.named('construct')[0].slice(1), [enums.ECAddress.BLOXBERG.TESTNET_ADDRESS, { privateKey: KEY, rpcUrl: BLOXBERG.rpcUrl }, 8995]);
    assert.deepEqual(r.named('initializeStorage')[0].slice(1), [IPFS, undefined, undefined, undefined]);
    const ran = ranWith(r);
    assert.deepEqual(ran.resources, { cpu: 1, memory: 1, storage: 10, bandwidth: 1, execution: DEFAULTS });
    assert.deepEqual([ran.securelock, ran.code, ran.node, ran.trustedzone], ['demo', 'hello()', '', 'etny-nodenithy-testnet-pox20']);
    assert.deepEqual(ran.options, { inputData: 'a,b', v2: { maxPricePerCuHourWei: 1200000000000000000n } });
    assert.deepEqual(r.out.slice(-2), ['result     :', 'Hello World']);
  });

  test('without --bid-wei the quote is asked once with the run\'s resources, securelock, settings and trustedzone; its price, bid and escrow are printed before the request and its bid is sent', async (t) => {
    const r = await ecldRun(t, ['--max-gflops', '100', '--relays-per-hour', '3', '--cpu', '2', 'hello()']);
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(r.calls.map((c) => c[0]), ['construct', 'initializeStorage', 'quoteTask', 'run']);
    const [, resources, securelock, options] = r.named('quoteTask')[0];
    assert.deepEqual(resources, { cpu: 2, memory: 1, storage: 10, bandwidth: 1, execution: { ...DEFAULTS, maxGflops: 100 } });
    assert.equal(securelock, 'demo');
    assert.deepEqual(options, { v2: { relaysPerHour: 3 }, trustedZoneEnclave: 'etny-nodenithy-testnet-pox20' });
    assert.deepEqual(ranWith(r).options.v2, { relaysPerHour: 3, maxPricePerCuHourWei: QUOTE.bidWei });
    const at = (prefix) => r.out.findIndex((l) => l.startsWith(prefix));
    assert.equal(r.out[at('price ')], 'price      : 4000000000000000000 wei per CU-hour');
    assert.equal(r.out[at('bid ')], 'bid        : 5000000000000000000 wei per CU-hour (the price and headroomPercent of it)');
    assert.equal(r.out[at('escrow ')], 'escrow     : 23400000000000000000 wei');
    assert.ok(at('escrow ') < at('submitting order'));
    assert.equal(r.out[at('relays/hour')], 'relays/hour: 3');
  });

  test('a quote that fails, or bids outside 1 to 2^88 - 1, ends the run with status 1 and nothing sent', async (t) => {
    const max = (1n << 88n) - 1n;
    for (const [quote, said] of [
      [new Error('the read failed'), 'ecld-run: the quote failed: the read failed. Nothing was sent.'],
      [new Error('price invalid. Nothing was sent.'), 'ecld-run: the quote failed: price invalid. Nothing was sent.'],
      [{ ...QUOTE, bidWei: 0n }, `ecld-run: the quoted bid 0 is outside the PoX's bounds, 1 to ${max}. Nothing was sent.`],
      [{ ...QUOTE, bidWei: max + 1n }, `ecld-run: the quoted bid ${max + 1n} is outside the PoX's bounds, 1 to ${max}. Nothing was sent.`],
    ]) {
      const r = await ecldRun(t, ['hello()'], { scene: { quote } });
      assert.equal(r.status, 1, said);
      assert.deepEqual(r.named('run'), []);
      assert.equal(r.err[r.err.length - 1], said);
    }
  });

  test('each setting flag reaches options.v2 under the runner\'s name and each switch its option, with a bid and without one', async (t) => {
    const max = (n) => ((1n << n) - 1n).toString();
    const all = await ecldRun(t, ['--bid-wei', max(88n), '--escrow-wei', max(96n), '--required-gflops', '250', '--gas-level', '2000000000000000000',
      '--epc-mib', '256', '--relays-per-hour', '0', '--allow-marked-image', '--allow-large-files', 'hello()']);
    assert.equal(all.status, 0, all.err.join('\n'));
    assert.deepEqual(ranWith(all).options, {
      inputData: null,
      v2: { maxPricePerCuHourWei: (1n << 88n) - 1n, escrowWei: (1n << 96n) - 1n, requiredGflops: 250, gasLevel: 2000000000000000000n, epcMiB: 256, relaysPerHour: 0 },
      allowMarkedImage: true,
      allowLargeFiles: true,
    });
    const quoted = await ecldRun(t, ['--escrow-wei', '9', '--allow-large-files', 'hello()']);
    assert.equal(quoted.status, 0, quoted.err.join('\n'));
    assert.deepEqual(quoted.named('quoteTask')[0][3], { v2: { escrowWei: 9n }, allowLargeFiles: true, trustedZoneEnclave: 'etny-nodenithy-testnet-pox20' });
    assert.deepEqual(ranWith(quoted).options, { inputData: null, v2: { escrowWei: 9n, maxPricePerCuHourWei: QUOTE.bidWei }, allowLargeFiles: true });
    assert.equal(quoted.out.find((l) => l.startsWith('settings   :')), 'settings   : {"v2":{"escrowWei":"9","maxPricePerCuHourWei":"5000000000000000000"},"allowLargeFiles":true}');
  });

  test('a value outside a flag\'s bounds ends the run with status 2 before the runner is loaded', async (t) => {
    for (const args of [['--bid-wei', '0'], ['--cpu', '256'], ['--relays-per-hour', '65536']]) {
      const r = await ecldRun(t, [...args, 'hello()']);
      assert.equal(r.status, 2, args.join(' '));
      assert.equal(r.loaded, 0);
    }
  });

  test('without --ipfs, or with a blank one, the run ends with status 2 over NO_IPFS before the runner is loaded', async (t) => {
    for (const ipfs of [null, '', '  ']) {
      const r = await ecldRun(t, ['hello()'], { ipfs });
      assert.equal(r.status, 2);
      assert.ok(r.err[0].startsWith(`ecld-run: ${NO_IPFS}\n\n`));
      assert.equal(r.loaded, 0);
    }
  });

  test('the IPFS API takes ECLD_IPFS_TOKEN, else IPFS_TOKEN, as its Authorization header; the public API without a token ends the run with status 2 before the runner is loaded', async (t) => {
    const own = await ecldRun(t, ['hello()'], { env: { ECLD_PRIVATE_KEY: KEY, ECLD_IPFS_TOKEN: 'Bearer a', IPFS_TOKEN: 'Bearer b' } });
    assert.deepEqual(own.named('initializeStorage')[0].slice(1), [IPFS, undefined, undefined, 'Bearer a']);
    const fromFile = await ecldRun(t, ['hello()'], { envFile: `${PROJECT}IPFS_TOKEN=Bearer b\n` });
    assert.deepEqual(fromFile.named('initializeStorage')[0].slice(1), [IPFS, undefined, undefined, 'Bearer b']);
    const publicApi = await ecldRun(t, ['hello()'], { ipfs: 'https://ipfs.ethernity.cloud' });
    assert.equal(publicApi.status, 2);
    assert.deepEqual(publicApi.err, ['ecld-run: the public API ipfs.ethernity.cloud takes writes only with a writer token (ECLD_IPFS_TOKEN or IPFS_TOKEN); name an IPFS API of your own with --ipfs.']);
    assert.equal(publicApi.loaded, 0);
    const withToken = await ecldRun(t, ['hello()'], { ipfs: 'https://ipfs.ethernity.cloud', env: { ECLD_PRIVATE_KEY: KEY, ECLD_IPFS_TOKEN: 'w' } });
    assert.equal(withToken.status, 0, withToken.err.join('\n'));
  });

  test('--json: the standard output holds the report\'s JSON alone, a bigint of the runner written as its decimal text; every other line goes to the error output', async (t) => {
    const structured = { type: 'json', data: { escrow: 5n, n: 1 }, esr: null, raw: '{}' };
    const r = await ecldRun(t, ['--json', 'hello()'], { scene: { structured } });
    assert.equal(r.status, 0, r.err.join('\n'));
    assert.deepEqual(JSON.parse(r.out.join('\n')), {
      task_code: 0, task_code_name: 'SUCCESS', value: 'Hello World', structured: { type: 'json', data: { escrow: '5', n: 1 }, esr: null, raw: '{}' },
    });
    for (const prefix of ['network    :', 'escrow     :', 'submitting order', '[INIT]']) assert.ok(r.err.some((l) => l.startsWith(prefix)), prefix);
  });

  test('a run whose task the runner ends with ERROR prints the error and exits 1', async (t) => {
    const r = await ecldRun(t, ['--bid-wei', '1', 'hello()'], { scene: { error: 'the request is refused', taskCode: null } });
    assert.equal(r.status, 1);
    assert.deepEqual(r.err.slice(-2), ['\nstatus     : ERROR', 'error      : the request is refused']);
  });

  test('a run the runner ends with ERROR and no task code prints the end\'s message as given: the end\'s sentence and, after a space, MONEY_BACK of runner.js at RUNNER_COMMIT', async (t) => {
    const m = /^export const MONEY_BACK = '([^']*)';$/m.exec(runnerFile('runner.js').toString('utf8'));
    assert.ok(m, 'MONEY_BACK');
    const message = `Order 7 ended without a result: it expired. ${m[1]}`;
    const r = await ecldRun(t, ['--bid-wei', '1', 'hello()'], { scene: { error: message, taskCode: null } });
    assert.equal(r.status, 1);
    assert.deepEqual(r.err.slice(-2), ['\nstatus     : ERROR', `error      : ${message}`]);
  });

  test('without --timeout ecld-run waits until the run ends; with it, its own wait ends after that many seconds with status 1', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const settle = (promise) => { const state = { done: false }; promise.then((v) => { state.done = true; state.value = v; }); return state; };
    const turns = async () => { for (let i = 0; i < 50; i++) await new Promise(setImmediate); };
    const waiting = settle(ecldRun(t, ['--bid-wei', '1', 'hello()'], { scene: { hang: true } }));
    await turns();
    t.mock.timers.tick(30 * 24 * 3600 * 1000);
    await turns();
    assert.equal(waiting.done, false);
    const bounded = settle(ecldRun(t, ['--bid-wei', '1', '--timeout', '5', 'hello()'], { scene: { hang: true } }));
    await turns();
    assert.equal(bounded.done, false);
    t.mock.timers.tick(5000);
    await turns();
    assert.equal(bounded.done, true);
    assert.equal(bounded.value.status, 1);
    assert.equal(bounded.value.err[bounded.value.err.length - 1], '\necld-run: no result after 5s; the order may still process on-chain.');
  });

  test('a run of mode session, by --mode session or EXEC_MODE in .env or in the environment, ends with status 2 and one sentence; no key is read and the runner is not loaded', async (t) => {
    for (const [args, envFile, env] of [
      [['--mode', 'session'], PROJECT, {}],
      [[], `${PROJECT}EXEC_MODE=session\n`, {}],
      [[], PROJECT, { EXEC_MODE: 'session' }],
    ]) {
      const r = await ecldRun(t, [...args, 'hello()'], { envFile, env: { ENC_PRIVATE_KEY: 'x', ...env }, isTTY: true });
      assert.equal(r.status, 2);
      assert.deepEqual(r.err, [`ecld-run: ${SESSION_LATER}`]);
      assert.equal(r.loaded, 0);
      assert.deepEqual(r.calls, []);
    }
  });

  test('a row is named in any case; a row that holds no PoX, its twin and a name of no row end the run with status 1 and their sentences before the runner is loaded', async (t) => {
    const capitals = await ecldRun(t, ['--network', 'BLOXBERG_TESTNET', '--bid-wei', '1', 'hello()'], { envFile: 'PROJECT_NAME=demo\n' });
    assert.equal(capitals.status, 0, capitals.err.join('\n'));
    assert.ok(capitals.out.includes(`network    : Bloxberg_Testnet (${enums.ECAddress.BLOXBERG.TESTNET_ADDRESS}, chain 8995)`));
    for (const [args, said] of [
      [['--network', 'polygon_amoy_testnet'], poxCheck.noContract(networks.rowOf('Polygon_Amoy_Testnet'))],
      [['--unsafe'], poxCheck.noContract(networks.rowOf('Bloxberg_Testnet_Unsafe'))],
      [['--network', 'BLOXBERG_MAINNET'], networks.unknownNetwork('BLOXBERG_MAINNET')],
    ]) {
      const r = await ecldRun(t, [...args, 'hello()']);
      assert.equal(r.status, 1, args.join(' '));
      assert.deepEqual(r.err, [`ecld-run: ${said}`]);
      assert.equal(r.loaded, 0);
    }
  });

  test('--network of another row takes that row\'s trustedzone of SERVICE_TYPE before TRUSTED_ZONE_IMAGE; --trustedzone stands before both', async (t) => {
    const amoy = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Polygon_Amoy_Testnet\nTRUSTED_ZONE_IMAGE=ecld-nodenithy-amoy-pox20\n';
    for (const [type, args, trustedzone] of [
      ['Nodenithy', [], 'etny-nodenithy-testnet-pox20'],
      ['Pynithy', [], 'etny-pynithy-testnet-pox20'],
      ['Custom', [], 'ecld-nodenithy-amoy-pox20'],
      ['constructor', [], 'ecld-nodenithy-amoy-pox20'],
      ['Nodenithy', ['--trustedzone', 'my-trustedzone'], 'my-trustedzone'],
    ]) {
      const r = await ecldRun(t, ['--network', 'Bloxberg_Testnet', '--bid-wei', '1', ...args, 'hello()'], { envFile: `${amoy}SERVICE_TYPE=${type}\n` });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.equal(ranWith(r).trustedzone, trustedzone, type);
    }
  });

  test('on a project with saved state on a payload outside the form ends ecld-run with status 2 before a key is asked for and before the runner is loaded; one inside it is sent; with saved state off a script is sent; with --securelock of another dApp nothing is checked', async (t) => {
    const backend = 'function hello(msg = "World") { return "Hello " + msg; }\nmodule.exports = { hello };\n';
    const saved = `${PROJECT}ESR_ENABLED=true\n`;
    const refusal = 'ecld-run: this dApp keeps saved state: its payload is one call of a function of src/serverless/backend.js, or of the SDK\'s '
      + 'result and read calls, with literal values, as in hello("World"). Nothing was sent.';
    for (const payload of ['hello(); "a script"', 'greet()', 'esrGrant("k", "0x1111111111111111111111111111111111111111")']) {
      const refused = await ecldRun(t, [payload], { envFile: saved, backend, env: {} });
      assert.equal(refused.status, 2, refused.err.join('\n'));
      assert.deepEqual(refused.err, [refusal]);
      assert.equal(refused.loaded, 0, 'the runner is not loaded');
      assert.deepEqual(refused.calls, []);
    }
    for (const payload of ['hello("World")', '___etny_result___(hello())', "esrFetch('profile')"]) {
      const sent = await ecldRun(t, ['--bid-wei', '1', payload], { envFile: saved, backend });
      assert.equal(sent.status, 0, sent.err.join('\n'));
      assert.equal(ranWith(sent).code, payload);
    }
    const script = 'hello(); "a script"';
    const off = await ecldRun(t, ['--bid-wei', '1', script], { backend });
    assert.equal(off.status, 0, off.err.join('\n'));
    assert.equal(ranWith(off).code, script);
    const other = await ecldRun(t, ['--bid-wei', '1', '--securelock', 'another-dapp', script], { envFile: saved, backend });
    assert.equal(other.status, 0, other.err.join('\n'));
    assert.deepEqual([ranWith(other).securelock, ranWith(other).code], ['another-dapp', script]);
    // The project's own securelock by its name; a backend the parser refuses gives no function of its own.
    const own = await ecldRun(t, ['--securelock', 'demo', script], { envFile: saved, backend, env: {} });
    assert.equal(own.status, 2);
    const broken = await ecldRun(t, ['hello("World")'], { envFile: saved, backend: 'function hello( {', env: {} });
    assert.deepEqual([broken.status, broken.err], [2, [refusal]]);
  });

  test('on a Pynithy project with saved state on ecld-run prints PYTHON_NOT_READ once before the runner is loaded, on the error output with --json, and sends a script as given; with saved state off, and with --securelock of another dApp, it prints none', async (t) => {
    const pynithy = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Pynithy\n';
    const saved = `${pynithy}ESR_ENABLED=true\n`;
    const script = 'hello(); "a script"';
    const told = (lines) => lines.filter((line) => line === PYTHON_NOT_READ).length;
    const on = await ecldRun(t, ['--bid-wei', '1', script], { envFile: saved });
    assert.equal(on.status, 0, on.err.join('\n'));
    assert.deepEqual([told(on.out), told(on.err)], [1, 0]);
    assert.ok(on.out.indexOf(PYTHON_NOT_READ) < on.out.findIndex((line) => line.startsWith('network    :')));
    assert.equal(on.loaded, 1);
    assert.deepEqual([ranWith(on).code, ranWith(on).trustedzone], [script, 'etny-pynithy-testnet-pox20']);
    const json = await ecldRun(t, ['--json', '--bid-wei', '1', script], { envFile: saved });
    assert.equal(json.status, 0, json.err.join('\n'));
    assert.deepEqual([told(json.out), told(json.err)], [0, 1]);
    assert.equal(JSON.parse(json.out.join('\n')).value, 'Hello World');
    for (const [args, envFile] of [[[], pynithy], [['--securelock', 'another-dapp'], saved]]) {
      const r = await ecldRun(t, ['--bid-wei', '1', ...args, script], { envFile });
      assert.equal(r.status, 0, r.err.join('\n'));
      assert.deepEqual([told(r.out), told(r.err)], [0, 0], args.join(' '));
      assert.equal(ranWith(r).code, script);
    }
  });

  test('a runner that holds no call ecld-run makes ends the run with status 2, naming the call and a newer runner, before anything is constructed', async (t) => {
    for (const call of ['quoteTask', 'initializeStorage']) {
      const r = await ecldRun(t, ['hello()'], { scene: { without: [call] } });
      assert.equal(r.status, 2);
      assert.deepEqual(r.err, [`ecld-run: the runner this command loaded holds no ${call}(): ecld-run needs a newer @ethernity-cloud/runner (${RANGE}).`]);
      assert.deepEqual(r.calls, []);
    }
  });

  test('without a signing key ecld-run exits 1 naming ECLD_PRIVATE_KEY and ECLD_KEY_PASSWORD, and constructs no runner', async (t) => {
    const r = await ecldRun(t, ['hello()'], { env: {} });
    assert.equal(r.status, 1, r.err.join('\n'));
    assert.match(r.err.join('\n'), /^ecld-run: no signing key\. Set ECLD_PRIVATE_KEY \(a funded 0x key\), or keep the key encrypted in \.env as ENC_PRIVATE_KEY, which ecld-publish writes, and set ECLD_KEY_PASSWORD to its password or enter the password when asked\.$/m);
    assert.deepEqual(r.calls, []);
  });

  test('with ENC_PRIVATE_KEY in .env and no terminal ecld-run exits 2 without ECLD_KEY_PASSWORD or with a wrong one', async (t) => {
    const { encPrivateKey } = JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors', 'sdk-py-enc-private-key.json'), 'utf8')).vectors[0];
    const envFile = `${PROJECT}ENC_PRIVATE_KEY=${encPrivateKey}\n`;
    const unattended = await ecldRun(t, ['hello()'], { envFile, env: {} });
    assert.equal(unattended.status, 2, unattended.err.join('\n'));
    assert.match(unattended.err.join('\n'), /^ecld-run: The stored key \(ENC_PRIVATE_KEY in \.env\) is encrypted and there is no terminal to ask for its password: set ECLD_KEY_PASSWORD, or ECLD_PRIVATE_KEY, for an unattended run\.$/m);
    const wrong = await ecldRun(t, ['hello()'], { envFile, env: { ECLD_KEY_PASSWORD: 'wrong' } });
    assert.equal(wrong.status, 2, wrong.err.join('\n'));
    assert.match(wrong.err.join('\n'), /^ecld-run: ECLD_KEY_PASSWORD does not decrypt the stored key \(ENC_PRIVATE_KEY in \.env\)\.$/m);
    for (const r of [unattended, wrong]) assert.deepEqual(r.calls, []);
  });
});
