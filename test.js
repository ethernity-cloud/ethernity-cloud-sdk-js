#!/usr/bin/env node
/* ecld-test — run a Nodenithy payload locally, without SGX, exactly as the
 * enclave would.
 *
 * Stages the project's src/serverless next to the vendored securelock
 * executor (the same layout ecld-build produces inside the enclave image) and
 * executes the payload with that executor, with the same TaskStatus codes: on
 * a project whose saved state is on (ESR_ENABLED of the project's .env,
 * networks.stateOn) the payload is held to the form a securelock with saved
 * state holds it to, one call of a function of the backend or of the SDK's
 * result and read calls with literal values (payload_form.js); on a project
 * whose saved state is off it runs as a script, the backend's functions and
 * ___etny_result___ / ___etny_data_set___ in its scope. ecld-test runs a
 * plain task alone. Validates the CALL — names, arguments, result wiring —
 * before anything is paid for on-chain. It does not validate attestation,
 * checksums or encryption; those need a real (testnet) run.
 *
 * A project whose src/serverless holds backend.py and no backend.js is a
 * Pynithy project, whose backend and payload are Python: ecld-test, and
 * ecld-test serve, end with status 2 over PYTHON_BACKEND on the error
 * output, nothing staged, run or listened on.
 *
 * Where the project's saved state is on and the process's environment holds
 * no ESR_CONTRACT_ADDRESS, the command sets it, before the executor is
 * loaded, to the registry address its local emulation configures the state
 * module with (esr_local.js LOCAL_REGISTRY); it changes nothing else of the
 * process's environment, and a variable of the shell stands (an empty one
 * ends a task under 32, CONFIG_ERROR). The project's .env is read into an
 * object of the command's own.
 *
 * Usage, from the project root:
 *
 *   npx ecld-test 'hello("World")'              one-shot, in-process
 *   npx ecld-test --file payload.js
 *   npx ecld-test --input data.json 'processData(___etny_data_set___)'
 *   npx ecld-test --input-text '{"x":1}' 'processData(___etny_data_set___)'
 *
 *   npx ecld-test serve [--port 8745]           local API for runner LOCAL mode
 *
 * `serve` starts the local test API so a dApp can exercise its real runner
 * integration end to end: new EthernityCloudRunner('LOCAL') of the
 * @ethernity-cloud/runner this package depends on (package.json, the
 * PoX 2.0 release) executes every run() against this API instead of the
 * blockchain.
 *
 * The payload runs on the developer's machine, beside the project's files,
 * so the server answers this machine's loopback alone: a request whose
 * peer's address is not a loopback address (127.0.0.0/8, ::1, an IPv4
 * loopback address mapped into IPv6), one whose Host is not localhost,
 * 127.0.0.1 or [::1] at any port, and one with an Origin that is not http or
 * https on one of those hosts at any port (`null` among them) is answered
 * 403 before its body is read, on every method. A request without an Origin,
 * a program's, passes from a loopback peer with a loopback Host; an Origin
 * that passes is echoed in Access-Control-Allow-Origin with Vary: Origin. A
 * server started with --host on another address answers no other machine.
 *
 * Every task is a run of its own: the state module is configured again for
 * it, over the store and the registry the process holds, and finished after
 * it, as a securelock's plain task finishes it before its result; a task
 * whose save carried another caller than the task's answers
 * SECURITY_VIOLATION. The module's state is the process's, so the tasks run
 * one at a time: a second request waits for the first task's end.
 *
 * ESR (Enclave State Registry) is emulated locally and ON for every project: a
 * state-using backend -- `require('../ecld_state').StateRegistry`, get/commit,
 * the ownership/ACL API -- runs fully in-process against an in-memory registry
 * + store, with no chain, node, or SGX, under the emulation's stand-in
 * identity. State persists between runs in .ecld-esr-local.*.json so a
 * counter advances exactly as it would on-chain. The task caller (the DO
 * owner the trustedzone attests) defaults to your developer address and is
 * set for every task; override with --caller.
 *
 * Exit code 0 on TaskStatus SUCCESS, 1 otherwise; with --help or -h the use
 * is printed and nothing is staged or run.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const dotenv = require('dotenv');
const { ethers } = require('ethers');
const { exitOnHelp } = require('./commandHelp.js');
const networks = require('./networks.js');

// The names of the task codes a securelock's result carries, the sixteen
// the trustedzones adopt of a securelock; ecld-test and the local API name a
// code by this table.
const TASK_STATUS_NAMES = {
  0: 'SUCCESS',
  1: 'SYSTEM_ERROR',
  2: 'KEY_ERROR',
  3: 'SYNTAX_WARNING',
  4: 'BASE_EXCEPTION',
  5: 'PAYLOAD_NOT_DEFINED',
  6: 'PAYLOAD_CHECKSUM_ERROR',
  7: 'INPUT_CHECKSUM_ERROR',
  20: 'SIGNATURE_ERROR',
  28: 'IMPORT_ERROR',
  32: 'CONFIG_ERROR',
  34: 'ESR_GAS_LIMIT_EXCEEDED',
  35: 'SECURITY_VIOLATION',
  36: 'ESR_NONCE_VIOLATION',
  38: 'ESR_COMMIT_LIMIT_EXCEEDED',
  61: 'CONTENT_TOO_LARGE',
};

const VENDORED_SRC = path.join(__dirname, 'nodenithy', 'build', 'securelock', 'src');
// The local emulation of the state registry and the store (no file of the
// securelock's image), staged beside the securelock's sources.
const EMULATION = path.join(__dirname, 'local', 'esr_local.js');
// The files the local registry and store persist in, in the project's root.
const ESR_FILE_PREFIX = '.ecld-esr-local';

// The hosts a request's Host and Origin may name: this machine's loopback.
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const ORIGIN_SCHEMES = ['http:', 'https:'];
// The answer of a request the server does not answer.
const REFUSED = { error: 'this server answers this machine\'s loopback alone' };
// The end of ecld-test, and of ecld-test serve, on a Pynithy project.
const PYTHON_BACKEND = 'ecld-test: src/serverless holds backend.py and no backend.js: this is a Pynithy project, whose backend and payload '
  + 'are Python. This command runs JavaScript alone: run ecld-test of ethernity-cloud-sdk-py in this project. Nothing was run.';
// The loopback addresses: 127.0.0.0/8 and ::1; an IPv4 address mapped into
// IPv6 is checked as its IPv4 address.
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

/* Every node_modules directory from the SDK's own location upwards: the SDK's
 * checkout node_modules when run from a clone, the project's hoisted
 * node_modules when installed as a dependency. */
function nodeModulesPaths() {
  const found = [];
  let dir = __dirname;
  for (;;) {
    const nm = path.join(dir, 'node_modules');
    if (fs.existsSync(nm)) found.push(nm);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

/* Stage the executor + the project's backend the way ecld-build does inside
 * the enclave image, then load the REAL executor from the staged copy. Where
 * `savedState` and the process's environment holds no ESR_CONTRACT_ADDRESS,
 * it is set to the emulation's LOCAL_REGISTRY before the executor is loaded,
 * so that the executor's start names a state registry. */
function loadExecutor(projectSrc, { savedState = false } = {}) {
  // The stage lives under the OS temp dir, never inside the SDK package. The
  // executor's runtime deps (ethers, ...) resolve through the module search
  // folders NODE_PATH gives node's module loader, pointed at the SDK's
  // node_modules while the loader reads it, so the staged copy sees the same
  // modules binary-fs gives the enclave; NODE_PATH is as it was after.
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-test-'));
  const cleanup = () => { try { fs.rmSync(stage, { recursive: true, force: true }); } catch (e) {} };
  process.on('exit', cleanup);
  // `serve` runs until interrupted -- clean the stage on Ctrl-C / kill too.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => { cleanup(); process.exit(130); });
  }
  // Stage the ENTIRE vendored securelock src so `require('./ecld_state')` and
  // its deps resolve, exactly as inside the enclave image, and the
  // emulation beside it, whose own requires of esr_pointer, esr_digest and
  // esr_abi.json resolve there.
  copyDir(VENDORED_SRC, stage);
  fs.copyFileSync(EMULATION, path.join(stage, 'esr_local.js'));
  const backendDir = path.join(projectSrc, 'serverless');
  const backendJs = path.join(backendDir, 'backend.js');
  if (fs.existsSync(backendJs)) {
    copyDir(backendDir, path.join(stage, 'serverless'));
    console.log(`backend : ${backendJs}`);
  } else {
    console.log('backend : none found — running with bare globals, like a stock enclave');
  }
  const nodePath = process.env.NODE_PATH;
  process.env.NODE_PATH = [...nodeModulesPaths(), nodePath].filter(Boolean).join(path.delimiter);
  require('module').Module._initPaths();
  if (nodePath === undefined) delete process.env.NODE_PATH;
  else process.env.NODE_PATH = nodePath;
  if (savedState && !Object.prototype.hasOwnProperty.call(process.env, 'ESR_CONTRACT_ADDRESS')) {
    process.env.ESR_CONTRACT_ADDRESS = require(path.join(stage, 'esr_local.js')).LOCAL_REGISTRY;
  }
  const executor = require(path.join(stage, 'etny_exec.js'));
  executor.__stageDir = stage;
  return executor;
}

/* Whether `projectSrc` (the project's src) is a Pynithy project's: its
 * serverless directory holds backend.py and no backend.js. */
function pythonBackend(projectSrc) {
  const backendDir = path.join(projectSrc, 'serverless');
  return fs.existsSync(path.join(backendDir, 'backend.py')) && !fs.existsSync(path.join(backendDir, 'backend.js'));
}

/* Whether the saved state of the project in `dir` is on: ESR_ENABLED
 * (networks.stateOn) of its .env, read into an object of this command's own,
 * the process's environment standing over it as dotenv's load would let it. */
function projectSavedState(dir) {
  let file = {};
  try {
    file = dotenv.parse(fs.readFileSync(path.join(dir, '.env')));
  } catch (e) {
    file = {};
  }
  return networks.stateOn({ ...file, ...process.env });
}

/* The task caller for local runs -- the DEVELOPER'S address, mirroring the
 * trustedzone-attested DO owner the real securelock receives. Resolution:
 *   1. --caller / ECLD_TEST_CALLER
 *   (a) WALLET_ADDRESS in .env (written at publish time)
 *   (b) derive from ECLD_PRIVATE_KEY
 *   else DEFAULT_TEST_CALLER (a well-known dev address). */
const DEFAULT_TEST_CALLER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

function resolveCaller(explicit) {
  const chosen = explicit || process.env.ECLD_TEST_CALLER;
  if (chosen) return chosen.trim();
  if (process.env.WALLET_ADDRESS) return process.env.WALLET_ADDRESS.trim();     // (a)
  const pk = process.env.ECLD_PRIVATE_KEY;                                       // (b)
  if (pk) {
    try { return new ethers.Wallet(pk.startsWith('0x') ? pk : '0x' + pk).address; }
    catch (e) { /* fall through */ }
  }
  console.log(`[ecld-test] no developer address configured; using default test caller `
    + `${DEFAULT_TEST_CALLER} (set ECLD_TEST_CALLER or WALLET_ADDRESS)`);
  return DEFAULT_TEST_CALLER;
}

/* Install the local ESR emulator (ON by default): the store and the registry
 * the process holds for its tasks, with the staged state module, the
 * emulation and the task codes. */
function installEsr(executor, caller) {
  try {
    const stage = executor.__stageDir;
    const ecldState = require(path.join(stage, 'ecld_state.js'));
    const esrLocal = require(path.join(stage, 'esr_local.js'));
    const { TaskStatus } = require(path.join(stage, 'task_status.js'));
    const handles = esrLocal.install(ecldState, { caller, filePrefix: ESR_FILE_PREFIX });
    return { ecldState, esrLocal, handles, TaskStatus };
  } catch (e) {
    console.log(`esr     : emulation unavailable (${e.message})`);
    return null;
  }
}

// The end of the task that holds the state module, which the next task
// waits for.
let taskTurn = Promise.resolve();

async function runTask(executor, payload, input, esr, caller) {
  const turn = taskTurn.then(() => runAlone(executor, payload, input, esr, caller));
  taskTurn = turn.then(() => {}, () => {});
  return turn;
}

// One task with the state module to itself: the module configured again
// for it with the task caller the trustedzone hands it, the DO owner, over
// the store and the registry the process holds; the run finished before the
// result is answered.
async function runAlone(executor, payload, input, esr, caller) {
  if (esr) {
    try {
      esr.esrLocal.install(esr.ecldState, { caller: caller || null, swift: esr.handles.swift, contract: esr.handles.contract });
    } catch (e) { /* the run goes on without the emulation */ }
  }
  // executeTask is async (ESR reads/commits await); the real securelock awaits
  // it too (securelock.js: `await executeTask(...)`).
  let [code, resultRaw] = await executor.executeTask(payload, input || '');
  if (esr && (await esr.ecldState.finish()).tampered) {
    code = esr.TaskStatus.SECURITY_VIOLATION;
    resultRaw = esr.ecldState.FORGED_RUN_TEXT;
  }
  const result = typeof resultRaw === 'string' ? resultRaw : JSON.stringify(resultRaw);
  const checksum = crypto.createHash('sha256').update(result, 'utf8').digest('hex');
  const challenge = Array.from({ length: 20 }, () =>
    'abcdefghijklmnopqrstuvwxyz0123456789'[crypto.randomInt(36)]
  ).join('');
  return {
    task_code: code,
    task_code_name: TASK_STATUS_NAMES[code] || `UNKNOWN_${code}`,
    result,
    checksum,
    enclave_challenge: challenge,
    result_string: `v3:${code}:${checksum}:${challenge}:`,
  };
}

/* Whether the peer address `address` (a request's socket.remoteAddress) is
 * a loopback address: 127.0.0.0/8, ::1, or an IPv4 loopback address mapped
 * into IPv6; a zone index is dropped. */
function loopbackPeer(address) {
  const text = String(address == null ? '' : address).split('%')[0];
  const family = net.isIPv4(text) ? 'ipv4' : net.isIPv6(text) ? 'ipv6' : null;
  return family !== null && LOOPBACK.check(text, family);
}

/* The host of `authority` (a Host header, host[:port] or [v6][:port]), lower
 * case; null for none, for user information and for a port that is no
 * number. */
function hostOf(authority) {
  const text = String(authority).trim();
  if (text === '' || /[@/\\?#\s]/.test(text)) return null;
  try {
    return new URL(`http://${text}`).hostname.toLowerCase();
  } catch (e) {
    return null;
  }
}

/* Whether the Host header `host` names this machine's loopback. */
function loopbackHost(host) {
  return host !== undefined && LOOPBACK_HOSTS.includes(hostOf(host));
}

/* Whether the Origin header `origin` is http or https on this machine's
 * loopback, at any port, with no path beyond /, no query, fragment or user
 * information; `null` and every other origin are not. */
function loopbackOrigin(origin) {
  const text = String(origin).trim();
  let url;
  try {
    url = new URL(text);
  } catch (e) {
    return false;
  }
  return ORIGIN_SCHEMES.includes(url.protocol) && text.toLowerCase().startsWith(`${url.protocol}//`)
    && (url.pathname === '' || url.pathname === '/') && !url.search && !url.hash && !url.username && !url.password
    && LOOPBACK_HOSTS.includes(url.hostname);
}

/* Whether the request `req` may be answered: its peer a loopback address,
 * its Host loopback and its Origin, where one is sent, loopback. */
function admitted(req) {
  const origin = req.headers.origin;
  return loopbackPeer(req.socket.remoteAddress) && loopbackHost(req.headers.host)
    && (origin === undefined || loopbackOrigin(origin));
}

/* The local API's request listener over `executor`, `esr` and the caller of
 * a task that names none, `defaultCaller`; `backendFunctions` are the names
 * /v1/health answers. A request admitted() refuses is answered 403 with its
 * body unread and its connection closed. */
function requestHandler({ executor, esr, defaultCaller, backendFunctions = [] }) {
  return (req, res) => {
    const origin = req.headers.origin;
    const send = (status, obj, close = false) => {
      const body = JSON.stringify(obj);
      const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
      // A browser dApp on a loopback origin (the runner's LOCAL mode) reads
      // the answer.
      if (origin !== undefined && loopbackOrigin(origin)) {
        Object.assign(headers, { 'Access-Control-Allow-Origin': origin.trim(), 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' });
      }
      if (close) headers.Connection = 'close';
      res.writeHead(status, headers);
      res.end(body);
    };
    if (!admitted(req)) return send(403, REFUSED, true);
    if (req.method === 'OPTIONS') return send(204, {});
    if (req.method === 'GET' && req.url === '/v1/health') {
      return send(200, { status: 'ok', backend: backendFunctions });
    }
    if (req.method === 'POST' && req.url === '/v1/task') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        let body;
        try {
          body = JSON.parse(raw || '{}');
        } catch (e) {
          return send(400, { error: 'invalid JSON body' });
        }
        if (body === null || typeof body.payload !== 'string' || !body.payload.trim()) {
          return send(400, { error: 'payload (string) is required' });
        }
        let input = body.input;
        if (input !== undefined && input !== null && typeof input !== 'string') {
          input = JSON.stringify(input);
        }
        // A request may name the task caller (the DO owner the trustedzone
        // would attest); else the server's default caller is used.
        const caller = body.caller !== undefined ? body.caller : defaultCaller;
        return runTask(executor, body.payload, input, esr, caller)
          .then((out) => {
            console.log(`[local-api] task -> ${out.task_code} (${out.task_code_name})`);
            send(200, out);
          })
          .catch((e) => send(500, { error: e.message }));
      });
      return undefined;
    }
    return send(404, { error: 'not found' });
  };
}

// The local API on `host`:`port`. A request without a Host reaches the
// listener, which refuses it as it refuses any other.
function serve(executor, host, port, esr, defaultCaller, backendFunctions) {
  const server = http.createServer({ requireHostHeader: false }, requestHandler({ executor, esr, defaultCaller, backendFunctions }));
  server.listen(port, host, () => {
    console.log(`[local-api] listening on http://${host}:${port}  (POST /v1/task, GET /v1/health); it answers this machine's loopback alone`);
  });
  return server;
}

async function main() {
  const argv = process.argv.slice(2);
  exitOnHelp('ecld-test', argv);
  const opts = { src: 'src', host: '127.0.0.1', port: 8745 };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' || a === '-f') opts.file = argv[++i];
    else if (a === '--input' || a === '-i') opts.inputFile = argv[++i];
    else if (a === '--input-text') opts.inputText = argv[++i];
    else if (a === '--src') opts.src = argv[++i];
    else if (a === '--host') opts.host = argv[++i];
    else if (a === '--port') opts.port = parseInt(argv[++i], 10);
    else if (a === '--caller') opts.caller = argv[++i];
    else positional.push(a);
  }

  const projectSrc = path.resolve(opts.src);
  if (pythonBackend(projectSrc)) {
    console.error(PYTHON_BACKEND);
    process.exit(2);
  }
  const executor = loadExecutor(projectSrc, { savedState: projectSavedState(process.cwd()) });
  // Record the backend's exported names once for /v1/health.
  let backendFunctions;
  try {
    backendFunctions = Object.keys(require(path.join(projectSrc, 'serverless', 'backend.js')));
  } catch (e) {
    backendFunctions = [];
  }

  // ESR emulation ON by default so a state-using backend runs locally exactly
  // as in an ESR-enabled enclave (no chain/node/SGX). Caller (default: your dev
  // address) is set for every task, so taskCaller() and the ACL behave as
  // on-chain.
  const caller = resolveCaller(opts.caller);
  const esr = installEsr(executor, caller);
  if (esr) console.log(`esr     : local emulation ON   caller ${caller}`);

  if (positional[0] === 'serve') {
    serve(executor, opts.host, opts.port, esr, caller, backendFunctions);
    return;
  }

  let payload;
  if (opts.file) payload = fs.readFileSync(opts.file, 'utf8');
  else if (positional.length) payload = positional.join(' ');
  else {
    console.error("usage: ecld-test 'hello(\"World\")' | ecld-test --file payload.js | ecld-test serve");
    process.exit(2);
  }

  let input = null;
  if (opts.inputFile && opts.inputText !== undefined) {
    console.error('--input and --input-text are mutually exclusive');
    process.exit(2);
  }
  if (opts.inputFile) input = fs.readFileSync(opts.inputFile, 'utf8');
  else if (opts.inputText !== undefined) input = opts.inputText;

  console.log(`payload : ${JSON.stringify(payload)}`);
  console.log(`input   : ${input === null ? '<empty>' : JSON.stringify(input.slice(0, 80))}`);
  const out = await runTask(executor, payload, input, esr, caller);
  console.log(`task code: ${out.task_code} (${out.task_code_name})`);
  console.log(`result   : ${JSON.stringify(out.result)}`);
  if (out.task_code !== 0) {
    console.log('\nThis is the code the network would record for the task: an order whose');
    console.log('program fails is paid as run. Fix locally, then submit.');
  }
  process.exit(out.task_code === 0 ? 0 : 1);
}

if (require.main === module) {
  main().catch((e) => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });
}

module.exports = {
  TASK_STATUS_NAMES, REFUSED, PYTHON_BACKEND, loadExecutor, pythonBackend, projectSavedState, installEsr, runTask, loopbackPeer,
  loopbackHost, loopbackOrigin, admitted, requestHandler, serve,
};
