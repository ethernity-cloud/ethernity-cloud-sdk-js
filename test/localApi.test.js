// ecld-test serve's local API (test.js) answers this machine alone, over a
// port the system gives: an Origin whose host is localhost, 127.0.0.1 or
// [::1], at any port, http or https, passes and is echoed with Vary: Origin;
// every other Origin, `null` among them, is answered 403 before the body is
// read, and so is a Host that is not loopback, or none, and a request from a
// peer whose address is not a loopback address (the test's own stand-in of
// the peer: its server sets the socket's remoteAddress before the listener
// sees the request), its Host and its Origin loopback ones; a request without
// an Origin, a program's, passes from a loopback peer with a loopback Host.
// The payload of a refused request writes nothing. The tasks run one at a
// time, each finished before its answer: a save that carried another caller
// answers SECURITY_VIOLATION. The executor is the securelock's own, staged
// with a scratch project's backend; no chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const local = require('../test.js');

const CALLER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const BACKEND = [
  "const ecldState = require('../ecld_state');",
  'const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
  'module.exports = {',
  "  async save(key, ms) { await pause(ms); await new ecldState.StateRegistry().commit(key, (s) => ({ ...s, n: 1 })); return 'saved'; },",
  '  async ownerOf(key) { return ecldState.esrOwner(key); },',
  '};',
  '',
].join('\n');

const home = process.cwd();
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-local-api-'));
fs.mkdirSync(path.join(project, 'src', 'serverless'), { recursive: true });
fs.writeFileSync(path.join(project, 'src', 'serverless', 'backend.js'), BACKEND);
// The emulation's files are written in the working directory.
process.chdir(project);
const executor = local.loadExecutor(path.join(project, 'src'));
const esr = local.installEsr(executor, CALLER);
// The peer the next connection is reported from; null for its own.
let peer = null;
// The requests the server took, in their order.
let arrived = 0;
const handler = local.requestHandler({ executor, esr, defaultCaller: CALLER, backendFunctions: ['save', 'ownerOf'] });
const server = http.createServer({ requireHostHeader: false }, (req, res) => {
  arrived += 1;
  if (peer !== null) Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
  handler(req, res);
});
let port;
test.before(() => new Promise((resolve) => server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(); })));
test.after(() => {
  server.close();
  process.chdir(home);
  fs.rmSync(project, { recursive: true, force: true });
});

const written = path.join(project, 'written.txt');
const writingPayload = () => JSON.stringify({ payload: `require('fs').writeFileSync(${JSON.stringify(written)}, 'x')` });

// One request with exactly the Host and the Origin given (none where
// undefined): resolves { status, headers, text }.
function ask({ method = 'GET', at = '/v1/health', host, origin, body, contentType = 'application/json' }) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (host !== undefined) headers.Host = host;
    if (origin !== undefined) headers.Origin = origin;
    const data = body === undefined ? '' : body;
    if (body !== undefined) headers['Content-Type'] = contentType;
    headers['Content-Length'] = Buffer.byteLength(data);
    const req = http.request({ host: '127.0.0.1', port, method, path: at, headers, setHost: false, agent: false });
    req.on('response', (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

// A request whose headers announce `body` and which sends it only once the
// answer has come: a listener that reads the body before it answers gives
// no answer, and the request fails after 5 s. Resolves { status, headers,
// text }.
function answeredBeforeItsBody({ method = 'POST', at = '/v1/task', host, origin, body, contentType = 'application/json' }) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) };
    if (host !== undefined) headers.Host = host;
    if (origin !== undefined) headers.Origin = origin;
    const req = http.request({ host: '127.0.0.1', port, method, path: at, headers, setHost: false, agent: false });
    req.setTimeout(5000, () => req.destroy(new Error('no answer before the body was sent')));
    req.on('error', (e) => { if (!req.answered) reject(e); });
    req.on('response', (res) => {
      req.answered = true;
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, text });
        req.end(body);
      });
    });
    req.flushHeaders();
  });
}

const forget = () => fs.rmSync(written, { force: true });
const REFUSED = JSON.stringify(local.REFUSED);

for (const origin of ['http://localhost:3000', 'https://localhost', 'http://127.0.0.1:8080', 'https://127.0.0.1:1', 'http://[::1]:5173', 'http://LOCALHOST:3000']) {
  test(`the loopback Origin ${origin} passes and is echoed with Vary: Origin`, async () => {
    forget();
    const r = await ask({ method: 'POST', at: '/v1/task', host: `127.0.0.1:${port}`, origin, body: writingPayload() });
    assert.equal(r.status, 200, r.text);
    assert.equal(fs.readFileSync(written, 'utf8'), 'x');
    assert.equal(r.headers['access-control-allow-origin'], origin);
    assert.equal(r.headers.vary, 'Origin');
    const preflight = await ask({ method: 'OPTIONS', at: '/v1/task', host: `localhost:${port}`, origin });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], origin);
  });
}

for (const origin of ['https://any-page.example', 'null', 'http://localhost.evil.example', 'http://127.0.0.1.nip.io',
  'http://evil.example@127.0.0.1', 'ftp://localhost', 'file://', 'http://localhost:x', 'http://[::2]', '']) {
  test(`the Origin ${JSON.stringify(origin)} is answered 403 before its body is read, and its payload writes nothing`, async () => {
    forget();
    // A form a page posts as text/plain, which a browser sends without a preflight.
    const r = await answeredBeforeItsBody({ host: `127.0.0.1:${port}`, origin, body: writingPayload(), contentType: 'text/plain' });
    assert.equal(r.status, 403);
    assert.equal(r.text, REFUSED);
    assert.equal(r.headers['access-control-allow-origin'], undefined);
    assert.equal(fs.existsSync(written), false);
    for (const method of ['GET', 'OPTIONS']) assert.equal((await ask({ method, host: `127.0.0.1:${port}`, origin })).status, 403, method);
  });
}

test('a POST of text/plain from a foreign Origin and a foreign Host is answered 403 and writes no file', async () => {
  forget();
  const r = await answeredBeforeItsBody({ host: 'any-page.example', origin: 'https://any-page.example', body: writingPayload(), contentType: 'text/plain' });
  assert.equal(r.status, 403);
  assert.equal(fs.existsSync(written), false);
});

for (const host of ['any-page.example', 'any-page.example:8745', '10.0.0.5:8745', 'localhost.example', 'evil.example@127.0.0.1', '127.0.0.1:port', undefined]) {
  test(`the Host ${JSON.stringify(host)} is refused`, async () => {
    forget();
    const r = await answeredBeforeItsBody({ host, body: writingPayload() });
    assert.equal(r.status, 403);
    assert.equal(fs.existsSync(written), false);
    assert.equal((await ask({ host })).status, 403);
  });
}

test('a request without an Origin passes with a loopback Host, and is answered without Access-Control-Allow-Origin', async () => {
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, '127.0.0.1', 'localhost:1']) {
    forget();
    const health = await ask({ host });
    assert.equal(health.status, 200, host);
    assert.deepEqual(JSON.parse(health.text), { status: 'ok', backend: ['save', 'ownerOf'] });
    assert.equal(health.headers['access-control-allow-origin'], undefined);
    const task = await ask({ method: 'POST', at: '/v1/task', host, body: writingPayload() });
    assert.equal(JSON.parse(task.text).task_code, 0, host);
    assert.equal(fs.readFileSync(written, 'utf8'), 'x');
  }
});

test('a request from a peer that is no loopback address is refused, with a loopback Host and with and without a loopback Origin', async (t) => {
  t.after(() => { peer = null; });
  for (const from of ['10.0.0.5', '192.168.1.7', 'fd00::5', '::ffff:10.0.0.5', '0.0.0.0', 'not an address']) {
    for (const origin of [undefined, 'http://localhost:3000']) {
      peer = from;
      forget();
      const r = await answeredBeforeItsBody({ host: `127.0.0.1:${port}`, origin, body: writingPayload() });
      assert.equal(r.status, 403, from);
      assert.equal(fs.existsSync(written), false);
      for (const method of ['GET', 'OPTIONS']) {
        const answer = await ask({ method, host: `localhost:${port}`, origin });
        assert.deepEqual([answer.status, answer.text], [403, REFUSED], `${from} ${method}`);
      }
    }
  }
});

test('the same request from a loopback peer passes', async (t) => {
  t.after(() => { peer = null; });
  for (const from of ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1']) {
    peer = from;
    forget();
    const r = await ask({ method: 'POST', at: '/v1/task', host: `127.0.0.1:${port}`, origin: 'http://localhost:3000', body: writingPayload() });
    assert.equal(r.status, 200, from);
    assert.equal(JSON.parse(r.text).task_code, 0);
    assert.equal(fs.readFileSync(written, 'utf8'), 'x');
  }
});

test('loopbackPeer holds the loopback addresses alone', () => {
  for (const address of ['127.0.0.1', '127.255.255.254', '::1', '::ffff:127.0.0.1', '::1%lo', '0:0:0:0:0:0:0:1']) assert.equal(local.loopbackPeer(address), true, address);
  for (const address of ['10.0.0.5', '::', '0.0.0.0', 'fe80::1%eth0', 'localhost', '', null, undefined]) assert.equal(local.loopbackPeer(address), false, String(address));
});

test('two tasks at once run one after the other, each with its own caller: each task\'s records are its own', async () => {
  const task = (payload, caller) => ask({ method: 'POST', at: '/v1/task', host: `127.0.0.1:${port}`, body: JSON.stringify({ payload, caller }) });
  const ended = [];
  const before = arrived;
  const first = task('save("first", 200)', CALLER).then((r) => { ended.push('first'); return r; });
  // The second is sent once the server took the first.
  while (arrived === before) await new Promise(setImmediate);
  const second = task('save("second", 0)', OTHER).then((r) => { ended.push('second'); return r; });
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual([JSON.parse(a.text).task_code, JSON.parse(b.text).task_code], [0, 0]);
  assert.deepEqual(ended, ['first', 'second']);
  const ownerOf = async (key) => JSON.parse(JSON.parse((await task(`ownerOf("${key}")`, CALLER)).text).result).data;
  assert.equal(await ownerOf('first'), CALLER.toLowerCase());
  assert.equal(await ownerOf('second'), OTHER.toLowerCase());
});

test('ecld-test\'s table of codes is the securelock\'s task codes but 33, a step\'s code alone', () => {
  const { TaskStatus } = require('../nodenithy/build/securelock/src/task_status.js');
  const codes = Object.fromEntries(Object.entries(TaskStatus).filter(([, code]) => code !== TaskStatus.EXECUTION_TIMEOUT).map(([name, code]) => [code, name]));
  assert.equal(Object.keys(local.TASK_STATUS_NAMES).length, 16);
  assert.deepEqual(local.TASK_STATUS_NAMES, codes);
  assert.equal(local.TASK_STATUS_NAMES[20], 'SIGNATURE_ERROR');
  assert.equal(local.TASK_STATUS_NAMES[33], undefined);
});

test('a failed program is told in its last lines as the code the network records, paid as run', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-test-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), 'module.exports = { fail() { throw new Error(\'boom\'); } };\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|wallet_address|node_path)$/i.test(k)));
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'test.js'), 'fail()'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^task code: 4 \(BASE_EXCEPTION\)$/m);
  assert.ok(r.stdout.includes('\nThis is the code the network would record for the task: an order whose\nprogram fails is paid as run. Fix locally, then submit.\n'), r.stdout);
});

test('a task whose save carried another caller than the attested one answers SECURITY_VIOLATION over the state module\'s text; the next task runs', async () => {
  const task = (payload) => ask({ method: 'POST', at: '/v1/task', host: `127.0.0.1:${port}`, body: JSON.stringify({ payload, caller: CALLER }) });
  // The run of one task attests another caller than the one its records carry.
  const configure = esr.ecldState.configure;
  esr.ecldState.configure = (options) => {
    esr.ecldState.configure = configure;
    return configure({ ...options, attested: () => OTHER });
  };
  try {
    const forged = JSON.parse((await task('save("forged", 0)')).text);
    assert.deepEqual([forged.task_code, forged.task_code_name, forged.result], [35, 'SECURITY_VIOLATION', esr.ecldState.FORGED_RUN_TEXT]);
  } finally {
    esr.ecldState.configure = configure;
  }
  const next = JSON.parse((await task('save("after", 0)')).text);
  assert.deepEqual([next.task_code, JSON.parse(next.result).data], [0, 'saved']);
});
