// ecld-test (test.js) and its local API on a project whose saved state is on
// (ESR_ENABLED of the project's .env): a payload is held to the form a
// securelock with saved state holds it to (payload_form.js), 5 over its text
// and exit status 1 for one outside it; on a project whose saved state is
// off a script runs. With saved state on the command names the emulation's
// registry to the executor where the environment names none, before the
// executor is loaded, and changes nothing else of the process's environment;
// an empty ESR_CONTRACT_ADDRESS of the environment still ends a task under
// 32. No chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const local = require('../test.js');
const { stateRegistryNamed } = require('./helpers/securelock_app');

const ROOT = path.join(__dirname, '..');
const REFUSED = 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments';
const LOCAL_REGISTRY = '0x0000000000000000000000000000000000000000';
const BACKEND = 'function hello(msg = "World") { return "Hello " + msg; }\nmodule.exports = { hello };\n';

// A scratch project with BACKEND and the .env `envFile`.
function project(t, envFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-local-form-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), BACKEND);
  if (envFile !== null) fs.writeFileSync(path.join(dir, '.env'), envFile);
  return dir;
}

// One run of ecld-test with `payload` in `dir`, the environment of this
// process less the variables a run reads, with `env` added.
function ecldTest(dir, payload, env = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|esr_.*|wallet_address|node_path)$/i.test(k)));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'test.js'), payload], { cwd: dir, env: { ...base, ...env }, encoding: 'utf8' });
  const result = /^result {3}: (.*)$/m.exec(r.stdout);
  const code = /^task code: (\d+) /m.exec(r.stdout);
  return { status: r.status, code: code ? Number(code[1]) : null, result: result ? JSON.parse(result[1]) : null, out: r.stdout + r.stderr };
}

test('ecld-test holds a payload to the form where the project\'s saved state is on (5, the text, exit 1) and runs a script where it is off; an empty ESR_CONTRACT_ADDRESS still ends 32', (t) => {
  const on = project(t, 'PROJECT_NAME=demo\nESR_ENABLED=true\n');
  const refused = ecldTest(on, 'hello("x"); "a script"');
  assert.deepEqual([refused.status, refused.code, refused.result], [1, 5, REFUSED], refused.out);
  const inside = ecldTest(on, 'hello("x")');
  assert.equal(inside.status, 0, inside.out);
  assert.equal(JSON.parse(inside.result).data, 'Hello x');
  const off = project(t, 'PROJECT_NAME=demo\n');
  const script = ecldTest(off, 'hello("x") + " and a script"');
  assert.equal(script.status, 0, script.out);
  assert.equal(JSON.parse(script.result).data, 'Hello x and a script');
  const empty = ecldTest(on, 'hello("x")', { ESR_CONTRACT_ADDRESS: '' });
  assert.deepEqual([empty.status, empty.code], [1, 32], empty.out);
  // The switch is the project's .env: a project without one runs a script.
  const none = project(t, null);
  assert.equal(ecldTest(none, 'hello("x") + "!"').status, 0);
});

test('with saved state on, ecld-test names the emulation\'s registry before the executor is loaded and leaves the rest of the process\'s environment as it found it; a variable of the shell stands', (t) => {
  stateRegistryNamed(t, undefined);
  const dir = project(t, 'ESR_ENABLED=yes\n');
  assert.equal(local.projectSavedState(dir), true);
  assert.equal(local.projectSavedState(project(t, 'ESR_ENABLED=0\n')), false);
  const before = { ...process.env };
  const executor = local.loadExecutor(path.join(dir, 'src'), { savedState: true });
  assert.equal(process.env.ESR_CONTRACT_ADDRESS, LOCAL_REGISTRY);
  assert.equal(executor.startStateRegistry(), LOCAL_REGISTRY);
  const after = { ...process.env };
  delete after.ESR_CONTRACT_ADDRESS;
  assert.deepEqual(after, before);
  // A variable the shell set stands.
  process.env.ESR_CONTRACT_ADDRESS = '0x00000000000000000000000000000000000000e5';
  const shell = local.loadExecutor(path.join(dir, 'src'), { savedState: true });
  assert.equal(shell.startStateRegistry(), '0x00000000000000000000000000000000000000e5');
  // Saved state off: nothing of the environment changes.
  delete process.env.ESR_CONTRACT_ADDRESS;
  local.loadExecutor(path.join(dir, 'src'), { savedState: false });
  assert.equal(process.env.ESR_CONTRACT_ADDRESS, undefined);
});

test('the local API holds a payload to the form on a project with saved state on', async (t) => {
  stateRegistryNamed(t, undefined);
  const dir = project(t, 'ESR_ENABLED=true\n');
  // The emulation's files are written in the working directory.
  const home = process.cwd();
  process.chdir(dir);
  let server = null;
  try {
    const executor = local.loadExecutor(path.join(dir, 'src'), { savedState: true });
    const esr = local.installEsr(executor, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    server = http.createServer(local.requestHandler({ executor, esr, defaultCaller: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', backendFunctions: ['hello'] }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    await askedOf(server);
  } finally {
    if (server) server.close();
    process.chdir(home);
  }
});

// The local API's answers to a payload outside the form and one inside it.
async function askedOf(server) {
  const ask = (payload) => new Promise((resolve, reject) => {
    const body = JSON.stringify({ payload });
    const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'POST', path: '/v1/task',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, agent: false });
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve(JSON.parse(text)));
    });
    req.on('error', reject);
    req.end(body);
  });
  const refused = await ask('hello("x"); 1');
  assert.deepEqual([refused.task_code, refused.task_code_name, refused.result], [5, 'PAYLOAD_NOT_DEFINED', REFUSED]);
  const ran = await ask('hello("x")');
  assert.deepEqual([ran.task_code, JSON.parse(ran.result).data], [0, 'Hello x']);
}
