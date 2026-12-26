// Test doubles for the nodenithy securelock's session executor: P-384 key
// pairs, and a StubApp that holds the
// securelock's state the executor reads (bucket, order, binding, caller,
// probe) and the hand-over's two directions' keys: the executor's objects
// travel as the securelock's ECH2 objects (suite2_handover.js
// HandoverChannel, the same push and pull securelock.js uses), its outputs
// are securelock.js's own putOutput, its mark of the program's start is
// securelock.js's own markStart, and the
// trustedzone's side stages its forward objects under Kf (the clock first)
// and opens the back objects under Kb, in esr_local's MemSwift.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const SRC = path.join(__dirname, '..', '..', 'nodenithy', 'build', 'securelock', 'src');
const EMULATION = path.join(__dirname, '..', '..', 'local', 'esr_local.js');
const s2 = require(path.join(SRC, 'suite2_handover.js'));

// The clock's block of the stand-in trustedzone, and its hash: keccak256 of
// "handover clock", as pox-smart-contract-litvm spec handover.json
// vectors.labelsRule makes the vectors' clock.
const CLOCK_BLOCK = 30001185;
const CLOCK_HASH = require('ethers').ethers.utils.id('handover clock').slice(2);

// The clock's plaintext of order `orderId` (handover.json clock.plaintext).
const clockText = (orderId, { block = CLOCK_BLOCK, hash = CLOCK_HASH } = {}) => `{"order_id":${orderId},"block":${block},"hash":"${hash}"}`;

// Node's path and require('module') with its one global folder, as the
// image's fixed start gives them (fixed-start/securelock.h): the template's
// first statements end the process with status 78 on any other values.
const FIXED_START_EXEC_PATH = '/usr/local/bin/node';
const FIXED_START_MODULE = Object.freeze({ globalPaths: Object.freeze(['/usr/local/lib/node']) });

let templateClass = null;

// The EtnySecureLock class of securelock.js.tmpl compiled off SGX: its
// tokens rendered (chain 31337, the others empty), the statement that starts
// its run left out, its modules required from src/ with stand-ins of the
// store client, the self-signing and require('module'), under a process
// object of its own whose node is the fixed start's. StubApp takes its
// markStart.
function securelockTemplate() {
  if (templateClass !== null) return templateClass;
  let source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
  source = source.split('__ETNY_CHAIN_ID__').join('31337').replace(/__[A-Z][A-Z0-9_]*__/g, '');
  source = `${source.slice(0, source.lastIndexOf('\n(async () => {\n    let failed = false;'))}\nmodule.exports = { EtnySecureLock };\n`;
  const standIns = {
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: FIXED_START_MODULE,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = { env: {}, execPath: FIXED_START_EXEC_PATH, on() {}, stdout: {}, stderr: {}, exit() {} };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  templateClass = compiled.exports.EtnySecureLock;
  return templateClass;
}

// The local emulation of the state registry and the store
// (local/esr_local.js), loaded anew as ecld-test stages it, beside the
// securelock's sources: its requires resolve from src/, its esr_pointer and
// esr_digest the modules of src/ in require's cache.
function emulation() {
  const at = path.join(SRC, 'esr_local.js');
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', fs.readFileSync(EMULATION, 'utf8'))(
    Module.createRequire(at), compiled, compiled.exports, at, SRC);
  return compiled.exports;
}

// ESR_CONTRACT_ADDRESS of this process's environment, the state registry a
// start of the securelock names (etny_exec.js startStateRegistry, read from
// the process's environment at its first ask), set to `value`, or taken away
// where it is undefined, for the rest of the test `t`, and as it stood after
// it.
function stateRegistryNamed(t, value) {
  const kept = process.env.ESR_CONTRACT_ADDRESS;
  const set = (v) => {
    if (v === undefined) delete process.env.ESR_CONTRACT_ADDRESS;
    else process.env.ESR_CONTRACT_ADDRESS = v;
  };
  set(value);
  t.after(() => set(kept));
}

// The securelock's sources staged as ecld-build bakes them, in a directory of
// their own: the files of src/, `backend` as serverless/backend.js, the
// emulation beside them, and the package's node_modules linked into it.
// ESR_CONTRACT_ADDRESS of this process's environment is set to
// `stateRegistry`, or taken away where it is undefined, and the staged
// executor asked the start's state registry once: a test that stages names
// the variable's value to restore with stateRegistryNamed first. The staged
// modules, loaded anew: { exec, sessionExec, ecldState, esrLocal, TaskStatus,
// dir }; null where this host makes no link, the test skipped. The directory
// is removed after the test `t`.
function stagedSecurelock(t, backend, { stateRegistry } = {}) {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ecld-stage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const entry of fs.readdirSync(SRC, { withFileTypes: true })) {
    if (entry.isFile()) fs.copyFileSync(path.join(SRC, entry.name), path.join(dir, entry.name));
  }
  fs.copyFileSync(EMULATION, path.join(dir, 'esr_local.js'));
  fs.mkdirSync(path.join(dir, 'serverless'));
  fs.writeFileSync(path.join(dir, 'serverless', 'backend.js'), backend);
  try {
    fs.symlinkSync(path.join(__dirname, '..', '..', 'node_modules'), path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (e) {
    t.skip(`this host makes no link: ${e.code}`);
    return null;
  }
  if (stateRegistry === undefined) delete process.env.ESR_CONTRACT_ADDRESS;
  else process.env.ESR_CONTRACT_ADDRESS = stateRegistry;
  const exec = require(path.join(dir, 'etny_exec.js'));
  exec.startStateRegistry();
  return {
    dir,
    exec,
    sessionExec: require(path.join(dir, 'etny_session_exec.js')),
    ecldState: require(path.join(dir, 'ecld_state.js')),
    esrLocal: require(path.join(dir, 'esr_local.js')),
    TaskStatus: require(path.join(dir, 'task_status.js')).TaskStatus,
  };
}

// Drops the cached securelock modules, so the next require of any of them
// loads fresh, and loads the emulation anew.
function freshModules() {
  for (const name of ['ecld_state.js', 'etny_exec.js', 'etny_session_exec.js', 'securelock_probe.js', 'task_status.js']) {
    delete require.cache[path.join(SRC, name)];
  }
  return {
    ecldState: require(path.join(SRC, 'ecld_state.js')),
    esrLocal: emulation(),
    sessionExec: require(path.join(SRC, 'etny_session_exec.js')),
    probe: require(path.join(SRC, 'securelock_probe.js')),
    TaskStatus: require(path.join(SRC, 'task_status.js')).TaskStatus,
  };
}

function p384KeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
  return {
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
  };
}

class StubApp {
  // `land`, where given, lands the records of each output before it is put,
  // as the trustedzone and the PoX land them (the emulation's land).
  constructor({ swift, bucket, orderId, challenge, caller, securelock, land = null }) {
    this.land = land;
    this.swiftStreamService = swift;
    this.etny_bucket = bucket;
    this.order_id = BigInt(orderId);
    this.task_binding = { order_id: Number(orderId), challenge };
    this.task_caller = caller;
    this.securelock = securelock;
    this.kf = crypto.randomBytes(32);
    this.kb = crypto.randomBytes(32);
    this.channel = new s2.HandoverChannel({ kf: this.kf, kb: this.kb });
    this.forwardCounter = 0;
    this.probe = null;
    this.outputs = 0;
  }

  // The securelock's text of an input whose bytes are not UTF-8.
  static get INPUT_NOT_TEXT() {
    return securelockTemplate().INPUT_NOT_TEXT;
  }

  // The securelock's calls of the store, its put for the trustedzone, its
  // read of the trustedzone's objects and its mark of the program's start:
  // securelock.js's own methods.
  answer(...args) {
    return securelockTemplate().prototype.answer.apply(this, args);
  }

  storedBytes(name) {
    return securelockTemplate().prototype.storedBytes.call(this, name);
  }

  present(name) {
    return securelockTemplate().prototype.present.call(this, name);
  }

  putUntilTaken(name, bytes) {
    return securelockTemplate().prototype.putUntilTaken.call(this, name, bytes);
  }

  async pushForTrustedzone(data, baseName) {
    return securelockTemplate().prototype.pushForTrustedzone.call(this, data, baseName);
  }

  async putOutput(text) {
    if (this.land) await this.land(text);
    return securelockTemplate().prototype.putOutput.call(this, text);
  }

  async forwardBytes(baseName) {
    return securelockTemplate().prototype.forwardBytes.call(this, baseName);
  }

  async readFromTrustedzone(baseName) {
    return securelockTemplate().prototype.readFromTrustedzone.call(this, baseName);
  }

  async markStart() {
    return securelockTemplate().prototype.markStart.call(this);
  }

  async takeClock() {
    return securelockTemplate().prototype.takeClock.call(this);
  }

  // The securelock's pause between two tries, as securelock.js waits.
  wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // The trustedzone's staging of a forward object <baseName>.securelock
  // under Kf, or under `key` where a test stages it under another; `data` a
  // text or the plaintext's bytes.
  async stageFromTrustedzone(data, baseName, { key = this.kf } = {}) {
    const name = `${baseName}.securelock`;
    const plaintext = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const bytes = s2.sealObject({ key, direction: s2.FORWARD, name, counter: this.forwardCounter, plaintext });
    this.forwardCounter += 1;
    await this.swiftStreamService.putFileContent(this.etny_bucket, name, '', bytes);
  }

  // The trustedzone's clock of this order, staged as task.clock.securelock
  // under Kf; `text` in the place of its plaintext where a test gives one.
  async stageClock(text = clockText(this.task_binding.order_id)) {
    await this.stageFromTrustedzone(text, 'task.clock');
  }

  // The text of an object the store holds as it stands; null where it holds
  // none.
  async object(name) {
    const bytes = this.swiftStreamService._store.get(`${this.etny_bucket}/${name}`);
    return bytes === undefined ? null : bytes.toString('utf8');
  }

  // The text of the securelock's back object `name`, opened under Kb as the
  // trustedzone opens it; null where the store holds none or it does not
  // open.
  async opened(name) {
    const bytes = this.swiftStreamService._store.get(`${this.etny_bucket}/${name}`);
    if (bytes === undefined) return null;
    const read = s2.readObject(Buffer.from(bytes), { key: this.kb, direction: s2.BACK, name, last: null });
    return read.why === null ? read.plaintext.toString('utf8') : null;
  }

  async names() {
    return objectNames(this.swiftStreamService, this.etny_bucket);
  }
}

// The object names a MemSwift holds in `bucket`, in insertion order.
function objectNames(swift, bucket) {
  const prefix = `${bucket}/`;
  return [...swift._store.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

// Lets started work run up to its next timer.
async function settle(turns = 512) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

// The private values of the suite-2 seed `seed` (32 bytes) by name: the seed,
// the bytes of its 64 lower-case hex digits, its SHAKE256 expansion of 112
// bytes, the ML-KEM-1024 seed and the P-384 scalar in it, and the first 64
// bytes of the ML-KEM-1024 decapsulation key `mlkem` gives (hybrid_kem.js).
function seedSecrets(seed, mlkem) {
  const expansion = crypto.createHash('shake256', { outputLength: 112 }).update(seed).digest();
  return {
    seed: Buffer.from(seed),
    digits: Buffer.from(Buffer.from(seed).toString('hex'), 'latin1'),
    expansion,
    mlkemSeed: expansion.subarray(0, 64),
    scalar: expansion.subarray(64),
    decapsulationKey: mlkem.keyPair1024(expansion.subarray(0, 64)).secretKey.subarray(0, 64),
  };
}

// The places under `roots` (name -> value) that hold one of `secrets` (name
// -> bytes): a Buffer, a typed array or an ArrayBuffer whose bytes hold it as
// a run, and a string that holds its lower-case hex digits. Own properties,
// Map and Set entries and array items are followed, each object once, to
// `depth`; functions are not entered.
function secretsHeld(roots, secrets, depth = 12) {
  const found = [];
  const seen = new Set();
  const wanted = Object.entries(secrets).map(([name, bytes]) => [name, Buffer.from(bytes), Buffer.from(bytes).toString('hex')]);
  const visit = (value, at, left) => {
    if (typeof value === 'string') {
      const lower = value.toLowerCase();
      for (const [name, , hex] of wanted) if (lower.includes(hex)) found.push(`${at}: ${name} as hex`);
      return;
    }
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      const bytes = value instanceof ArrayBuffer ? Buffer.from(value) : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      for (const [name, secret] of wanted) if (bytes.indexOf(secret) !== -1) found.push(`${at}: ${name}`);
      return;
    }
    if (left === 0) return;
    if (value instanceof Map) {
      for (const [key, item] of value) {
        visit(key, `${at}<key>`, left - 1);
        visit(item, `${at}.get(${String(key)})`, left - 1);
      }
      return;
    }
    if (value instanceof Set) {
      for (const item of value) visit(item, `${at}<item>`, left - 1);
      return;
    }
    for (const key of Reflect.ownKeys(value)) {
      let item;
      try {
        item = value[key];
      } catch (e) {
        continue;
      }
      visit(item, `${at}.${String(key)}`, left - 1);
    }
  };
  for (const [name, root] of Object.entries(roots)) visit(root, name, depth);
  return found;
}

// The places under `roots` (name -> value) that hold the text `text`: a
// string that holds it, a Buffer, a typed array or an ArrayBuffer whose bytes
// hold its UTF-8 bytes as a run. Followed as secretsHeld follows them.
function textHeld(roots, text, depth = 12) {
  const found = [];
  const seen = new Set();
  const bytes = Buffer.from(text, 'utf8');
  const visit = (value, at, left) => {
    if (typeof value === 'string') {
      if (value.includes(text)) found.push(at);
      return;
    }
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      const held = value instanceof ArrayBuffer ? Buffer.from(value) : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      if (held.indexOf(bytes) !== -1) found.push(at);
      return;
    }
    if (left === 0) return;
    if (value instanceof Map) {
      for (const [key, item] of value) {
        visit(key, `${at}<key>`, left - 1);
        visit(item, `${at}.get(${String(key)})`, left - 1);
      }
      return;
    }
    if (value instanceof Set) {
      for (const item of value) visit(item, `${at}<item>`, left - 1);
      return;
    }
    for (const key of Reflect.ownKeys(value)) {
      let item;
      try {
        item = value[key];
      } catch (e) {
        continue;
      }
      visit(item, `${at}.${String(key)}`, left - 1);
    }
  };
  for (const [name, root] of Object.entries(roots)) visit(root, name, depth);
  return found;
}

// The exports of every module of src/ in require's cache, by file name.
function srcModules() {
  return Object.fromEntries(Object.values(require.cache)
    .filter((m) => m.filename && m.filename.startsWith(SRC + path.sep))
    .map((m) => [path.relative(SRC, m.filename), m.exports]));
}

module.exports = {
  SRC, CLOCK_BLOCK, CLOCK_HASH, FIXED_START_EXEC_PATH, FIXED_START_MODULE, clockText, emulation, freshModules, p384KeyPair, securelockTemplate, stagedSecurelock,
  stateRegistryNamed, StubApp,
  objectNames, settle, seedSecrets, secretsHeld, textHeld, srcModules,
};
