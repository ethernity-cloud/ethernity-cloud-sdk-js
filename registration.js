'use strict';

/* The steps of a publish's registration that wait or read again, each taking
 * what it calls, its clock and its sleep as arguments (both roads' run.js,
 * nodenithy/run.js and pynithy/run.js, and imageRegistry.js run them):
 *
 *   - untilCurrent: a read or a simulation made directly after a mined send,
 *     which the RPC can answer from the state before it, made again;
 *   - waitForRecordOfSession: the members' record of the session's key set,
 *     awaited instead of a fixed hold, with a line every minute;
 *   - harvest: the local harvest, bounded, its output read as it comes;
 *   - harvestFailure: what a failed harvest's output says of its cause;
 *   - waitForKeySet: the key set read back until it is the value written;
 *   - waitUntilPinned: the network's IPFS node holding a CID pinned. */

const RETRY_POLL_MS = 15000;
const RETRY_WAIT_MS = 600000;
const RECORD_POLL_MS = 5000;
const RECORD_WAIT_MS = 1800000;
const RECORD_LINE_MS = 60000;
const HARVEST_MS = 900000;
const KEY_SET_POLL_MS = 15000;
const KEY_SET_WAIT_MS = 600000;
const PIN_POLL_MS = 30000;
const PIN_WAIT_MS = 3600000;
const TAIL_LINES = 15;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// `call()` made again every pollMs while `stale(error)` says its error is an
// answer from the state before a mined send, up to waitMs; any other error,
// and a stale one past the bound, is thrown.
async function untilCurrent(call, stale, { pollMs = RETRY_POLL_MS, waitMs = RETRY_WAIT_MS, sleep = realSleep, now = Date.now } = {}) {
  const deadline = now() + waitMs;
  for (;;) {
    try {
      return await call();
    } catch (e) {
      if (!stale(e) || now() >= deadline) throw e;
    }
    await sleep(pollMs);
  }
}

// The members' record of `session`'s key set, read by `read()` every pollMs
// until it holds a version, `log` told every lineMs what is waited for; throws
// once waitMs passed with none. A read that throws is no record yet.
async function waitForRecordOfSession(read, session, {
  pollMs = RECORD_POLL_MS, waitMs = RECORD_WAIT_MS, lineMs = RECORD_LINE_MS, sleep = realSleep, now = Date.now, log = console.log,
} = {}) {
  const start = now();
  let told = start;
  for (;;) {
    let record = null;
    try {
      record = await read();
    } catch (e) {
      record = null;
    }
    if (record && record.version > 0) return record;
    if (now() - start >= waitMs) {
      throw new Error(`the members recorded no key set of the session ${session} within ${waitMs / 1000} s: they do not hold the session yet; publish again later, the publish goes on from there`);
    }
    if (now() - told >= lineMs) {
      told = now();
      log(`\t   Waiting for the members to hold the session ${session} (their record of its key set), ${Math.round((told - start) / 1000)} s of ${waitMs / 1000} s`);
    }
    await sleep(pollMs);
  }
}

// Whether `output` holds the certificate's block and the suite-2 key's line.
const harvested = (output, holdsKeyLine) => /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/.test(output) && holdsKeyLine(output);

// The local harvest: `start()` starts the run (a child process with stdout,
// stderr, kill and an 'exit' event) whose output is read as it comes, both
// streams, until it holds the certificate's block and the key's line
// (`holdsKeyLine`), the run ends, or `ms` pass since it began (`setTimer`,
// `clearTimer`). A run still going then is ended. `remove()` removes its
// container before the run and after it. Resolves { output, status }: the
// exit status where the run ended by itself, else null.
function harvest({ start, remove, holdsKeyLine, ms = HARVEST_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  remove();
  return new Promise((resolve) => {
    const child = start();
    let output = '';
    let done = false;
    let timer = null;
    const finish = (status) => {
      if (done) return;
      done = true;
      clearTimer(timer);
      if (status === undefined) child.kill();
      remove();
      resolve({ output, status: status === undefined ? null : status });
    };
    timer = setTimer(() => finish(undefined), ms);
    const take = (chunk) => {
      output += chunk.toString();
      if (harvested(output, holdsKeyLine)) finish(undefined);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => finish(code === null ? 1 : code));
    child.on('error', () => finish(1));
  });
}

// The cause of a failed harvest of `output`: 'session' where the members do
// not hold its session or service yet (the harvest is tried again), 'sgx'
// where the machine has no SGX device (`sgxDevice` false), else 'output'.
function harvestFailure(output, sgxDevice) {
  if (/session or service (was )?not found/i.test(output)) return 'session';
  if (!sgxDevice) return 'sgx';
  return 'output';
}

// The SGX device a local harvest needs, and the sentence of a machine that
// has none.
const SGX_DEVICE = '/dev/sgx_enclave';
const NO_SGX_DEVICE = `This machine has no ${SGX_DEVICE}: the securelock's certificate cannot be harvested here.`;

// The road of a certificate the extraction service gives, by
// ECLD_REMOTE_CERT_EXTRACTION of `env` (in any case): 'never' (the service
// is not used and the publish ends with status 1), 'always' (used without a
// question); else 'ask' where `isTTY` holds and 'noTerminal' (the publish
// ends with status 2) where it does not.
function serviceRoad(env, isTTY) {
  const choice = String(env.ECLD_REMOTE_CERT_EXTRACTION || '').trim().toLowerCase();
  if (choice === 'never' || choice === 'always') return choice;
  return isTTY ? 'ask' : 'noTerminal';
}

// The last TAIL_LINES lines of `output` that hold anything.
const tailOf = (output) => String(output || '').split(/\r?\n/).filter((l) => l.trim()).slice(-TAIL_LINES);

// The key set of `hash` read back by `read()` (bytes) every pollMs until it
// is `value`: resolves the line that says so; throws at once for another
// value held, and once waitMs passed with none.
async function waitForKeySet(read, hash, value, { pollMs = KEY_SET_POLL_MS, waitMs = KEY_SET_WAIT_MS, sleep = realSleep, now = Date.now, digest } = {}) {
  const deadline = now() + waitMs;
  for (;;) {
    const held = Buffer.from(await read());
    if (held.length > 0) {
      if (held.equals(value)) return `The suite-2 key set of ${hash} reads back as written.`;
      throw new Error(`the image registry holds another suite-2 key set for ${hash} (SHA-256 ${digest(held)})`);
    }
    if (now() >= deadline) {
      throw new Error(`the image registry answers no suite-2 key set for ${hash} within ${waitMs / 1000} s: no certificate is written; publish again`);
    }
    await sleep(pollMs);
  }
}

// Whether the node `api` holds each of `cids` pinned, asked by `ask(cid)`
// every pollMs up to waitMs a CID, with the publish's lines; resolves null,
// or the line that ends the publish at the bound.
async function waitUntilPinned(ask, api, cids, { pollMs = PIN_POLL_MS, waitMs = PIN_WAIT_MS, sleep = realSleep, now = Date.now, log = console.log } = {}) {
  log(`\t   No certificate is written before ${api} holds the image ${cids[0]} and its compose ${cids[1]} pinned.`);
  for (const cid of cids) {
    const deadline = now() + waitMs;
    let pinned = await ask(cid);
    if (!pinned) log(`\t   Waiting for ${api} to pin ${cid} (every ${pollMs / 1000} s, up to ${waitMs / 1000} s)`);
    while (!pinned) {
      if (now() >= deadline) {
        return `${api} has not pinned ${cid} within ${waitMs / 1000} s: no certificate is written. Publish again once it is pinned: the publish goes on from there.`;
      }
      await sleep(pollMs);
      pinned = await ask(cid);
    }
    log(`\t✔  ${cid} is pinned on ${api}`);
  }
  return null;
}

// The certificate's PEM block alone, from its BEGIN line to its END line, of
// `text`; '' where it holds none.
function pemBlock(text) {
  const match = String(text || '').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/);
  return match ? match[0] : '';
}

// The container name of a project's harvest: every character of `project`
// outside [A-Za-z0-9_.-] written -.
const harvestContainer = (project) => `ecld-harvest-${String(project || 'publish').replace(/[^A-Za-z0-9_.-]/g, '-')}`;

// The state wallet a harvest's `output` prints: the address of the first
// line that holds `ESR_WALLET_ADDRESS: ` followed by 0x and exactly 40 hex
// digits to its end, whatever stands before the name (a Python securelock's
// log writes its time and level there), a CR at its end dropped, as
// key_set.readHarvest reads the key's line; null where no line does.
function stateWalletOf(output) {
  for (const raw of String(output || '').split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const match = /ESR_WALLET_ADDRESS: (0x[0-9a-fA-F]{40})$/.exec(line);
    if (match) return match[1];
  }
  return null;
}

module.exports = {
  RETRY_POLL_MS, RETRY_WAIT_MS, RECORD_POLL_MS, RECORD_WAIT_MS, RECORD_LINE_MS, HARVEST_MS, KEY_SET_POLL_MS, KEY_SET_WAIT_MS,
  PIN_POLL_MS, PIN_WAIT_MS, TAIL_LINES,
  untilCurrent, waitForRecordOfSession, harvested, harvest, harvestFailure, tailOf, waitForKeySet, waitUntilPinned, pemBlock, harvestContainer,
  stateWalletOf, SGX_DEVICE, NO_SGX_DEVICE, serviceRoad,
};
