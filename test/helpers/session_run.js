// ecld-run (run.js runCommand) in this process, in a scratch project, over
// the stand-in runner (runner_standin.js), with an emitter of its own for the
// signals a session's run listens to and an exit that records the status it
// is asked for: nothing reaches a chain, a network or the process.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const { runCommand } = require('../../run.js');
const { standIn } = require('./runner_standin.js');

const KEY = `0x${'44'.repeat(32)}`;
const IPFS = 'http://127.0.0.1:5001';
const PROJECT = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\n';
const QUOTE = { pricePerCuHourWei: 4n, bidWei: 5n, lowestBidWei: null, escrowWei: 9n, parts: {}, servingGas: 0n };

/* ecld-run with `args` (and --ipfs `ipfs` where it is not null) in a scratch
 * project whose .env is `envFile` and whose src/serverless/backend.js is
 * `backend` where it is given, its environment `env` alone, over a stand-in
 * runner of the runner's `enums` and of `scene`, `signals` the emitter of its
 * signals: resolves { status, out, err, all (every line, ['out' or 'err',
 * line], in the order written), calls, named, loaded, exits, signals, env
 * (the environment the run was given, .env loaded into it) }. */
async function sessionRun(t, enums, args, {
  envFile = PROJECT, env = { ECLD_PRIVATE_KEY: KEY }, scene = {}, ipfs = IPFS, isTTY = false, backend = null,
  signals = new EventEmitter(),
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-run-session-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (envFile !== null) fs.writeFileSync(path.join(dir, '.env'), envFile);
  if (backend !== null) {
    fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), backend);
  }
  const runner = standIn(enums, { quote: QUOTE, ...scene });
  const lines = { out: [], err: [], all: [] };
  const write = (stream) => (line) => { lines[stream].push(String(line)); lines.all.push([stream, String(line)]); };
  const exits = [];
  const given = { ...env };
  let loaded = 0;
  const status = await runCommand([...(ipfs === null ? [] : ['--ipfs', ipfs]), ...args], {
    cwd: dir, env: given, isTTY, out: write('out'), err: write('err'),
    loadRunner: (options) => { loaded += 1; return runner.load(options); },
    signals, exit: (code) => exits.push(code),
  });
  return { status, ...lines, calls: runner.calls, named: runner.named, loaded, exits, signals, env: given };
}

module.exports = { sessionRun, KEY, IPFS, PROJECT, QUOTE };
