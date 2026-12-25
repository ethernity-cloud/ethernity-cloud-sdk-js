// The steps of a publish's registration that wait or read again
// (registration.js), the members' REST ports (cas/resolver.js) and the
// extraction service's answer (run/public_key_service.js), each over the
// clock and the sleep it takes, a child process of the test's own and the
// stand-in chain (standin_chain.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { ethers } = require('ethers');
const r = require('../registration.js');
const resolver = require('../cas/resolver.js');
const { cutState, install } = require('./helpers/standin_chain.js');
const networks = require('../networks.js');

const ROW = networks.rowOf('Bloxberg_Testnet');
const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
const KEY_LINE = `SUITE2_KEY:0051:${'ab'.repeat(1665)}`;
const holdsKeyLine = (o) => o.includes('SUITE2_KEY:0051:');

// A clock moved by the sleeps it is given, and the sleeps.
function clock() {
  const c = { t: 0, sleeps: [] };
  c.now = () => c.t;
  c.sleep = async (ms) => { c.sleeps.push(ms); c.t += ms; };
  return c;
}

test('a read answered from the state before a mined send is made again every 15 s for 600 s; another error is thrown at once', async () => {
  const c = clock();
  const answers = [new Error('Image not found'), new Error('Image not found'), '0xabc'];
  assert.equal(await r.untilCurrent(async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; },
    (e) => /Image not found/.test(e.message), c), '0xabc');
  assert.deepEqual(c.sleeps, [15000, 15000]);
  const late = clock();
  await assert.rejects(r.untilCurrent(async () => { throw new Error('Image not found'); }, () => true, late), /Image not found/);
  assert.equal(late.t, 600000);
  const other = clock();
  await assert.rejects(r.untilCurrent(async () => { throw new Error('Fee above maximum'); }, (e) => /Image not found/.test(e.message), other), /Fee above maximum/);
  assert.deepEqual(other.sleeps, []);
  assert.deepEqual([r.RETRY_POLL_MS, r.RETRY_WAIT_MS], [15000, 600000]);
});

test('the members\' record is awaited up to 1,800 s, a read every 5 s and a line every 60 s; none by then ends with its sentence', async () => {
  const c = clock();
  const lines = [];
  let reads = 0;
  const record = await r.waitForRecordOfSession(async () => { reads += 1; if (reads === 3) throw new Error('no answer'); return reads < 30 ? { version: 0 } : { version: 2 }; },
    'demo_SECURELOCK_V3_testnet_2', { ...c, log: (l) => lines.push(l) });
  assert.equal(record.version, 2);
  assert.equal(reads, 30);
  assert.ok(c.sleeps.every((ms) => ms === 5000));
  assert.deepEqual(lines, [
    '\t   Waiting for the members to hold the session demo_SECURELOCK_V3_testnet_2 (their record of its key set), 60 s of 1800 s',
    '\t   Waiting for the members to hold the session demo_SECURELOCK_V3_testnet_2 (their record of its key set), 120 s of 1800 s',
  ]);
  const none = clock();
  await assert.rejects(r.waitForRecordOfSession(async () => ({ version: 0 }), 's', { ...none, log: () => {} }),
    { message: 'the members recorded no key set of the session s within 1800 s: they do not hold the session yet; publish again later, the publish goes on from there' });
  assert.equal(none.t, 1800000);
});

// A child process of the test's own: `script(child)` writes its output and
// ends it; `kill` records the signal and closes it.
function child(script) {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.killed = [];
  c.kill = () => { c.killed.push('kill'); setImmediate(() => c.emit('close', null)); };
  setImmediate(() => script(c));
  return c;
}

test('the harvest ends once its output holds the certificate and the key\'s line, its container removed before and after', async () => {
  let started;
  const removed = [];
  const run = await r.harvest({
    start: () => (started = child((c) => { c.stderr.emit('data', `log\n${PEM}\n`); c.stdout.emit('data', `${KEY_LINE}\n`); })),
    remove: () => removed.push('rm'), holdsKeyLine,
  });
  assert.equal(run.status, null);
  assert.ok(run.output.includes(PEM) && run.output.includes(KEY_LINE));
  assert.deepEqual(started.killed, ['kill']);
  assert.deepEqual(removed, ['rm', 'rm']);
});

test('the harvest ends after 900 s however it stands, and gives the status of a run that ended by itself', async () => {
  let fire;
  const silent = await new Promise((resolve) => {
    const p = r.harvest({ start: () => child(() => {}), remove: () => {}, holdsKeyLine, setTimer: (fn, ms) => { assert.equal(ms, 900000); fire = fn; return 1; }, clearTimer: () => {} });
    setImmediate(() => fire());
    p.then(resolve);
  });
  assert.deepEqual(silent, { output: '', status: null });
  assert.equal(r.HARVEST_MS, 900000);
  const certOnly = await r.harvest({ start: () => child((c) => { c.stdout.emit('data', PEM); c.emit('close', 0); }), remove: () => {}, holdsKeyLine });
  assert.deepEqual(certOnly, { output: PEM, status: 0 });
  const failed = await r.harvest({ start: () => child((c) => { c.stdout.emit('data', 'boom'); c.emit('close', 3); }), remove: () => {}, holdsKeyLine });
  assert.deepEqual(failed, { output: 'boom', status: 3 });
});

test('a failed harvest is told by its cause: the session or service not held yet, no SGX device, else its output', () => {
  assert.equal(r.harvestFailure('ERROR: the session or service was not found\n', true), 'session');
  assert.equal(r.harvestFailure('ERROR: Session or service not found', false), 'session');
  assert.equal(r.harvestFailure('could not open /dev/sgx_enclave', false), 'sgx');
  assert.equal(r.harvestFailure('CAS ATTESTATION INVALID', true), 'output');
  const output = Array.from({ length: 20 }, (_, i) => `line ${i}`).concat(['', '  ']).join('\n');
  assert.deepEqual(r.tailOf(output), Array.from({ length: 15 }, (_, i) => `line ${i + 5}`));
});

test('a machine without the SGX device is told in the Python SDK\'s sentence; ECLD_REMOTE_CERT_EXTRACTION never takes no service, always takes it without a question, else a terminal is asked and no terminal ends the publish', () => {
  assert.equal(r.SGX_DEVICE, '/dev/sgx_enclave');
  assert.equal(r.NO_SGX_DEVICE, 'This machine has no /dev/sgx_enclave: the securelock\'s certificate cannot be harvested here.');
  for (const isTTY of [true, false]) {
    for (const value of ['never', 'NEVER', ' never ']) assert.equal(r.serviceRoad({ ECLD_REMOTE_CERT_EXTRACTION: value }, isTTY), 'never', value);
    for (const value of ['always', 'Always']) assert.equal(r.serviceRoad({ ECLD_REMOTE_CERT_EXTRACTION: value }, isTTY), 'always', value);
  }
  for (const env of [{}, { ECLD_REMOTE_CERT_EXTRACTION: '' }, { ECLD_REMOTE_CERT_EXTRACTION: 'yes' }]) {
    assert.equal(r.serviceRoad(env, true), 'ask');
    assert.equal(r.serviceRoad(env, false), 'noTerminal');
  }
  for (const road of ['nodenithy', 'pynithy']) {
    const run = fs.readFileSync(path.join(__dirname, '..', road, 'run.js'), 'utf8');
    assert.ok(run.includes('console.log(`\\n\\n${registration.NO_SGX_DEVICE}\\n`);'), road);
    assert.ok(run.includes('const road = registration.serviceRoad(process.env, Boolean(process.stdin.isTTY));'), road);
    assert.ok(!run.includes('not SGX compatible'), road);
  }
});

test('the key set is read back every 15 s for up to 600 s until it is the value written; another value ends at once', async () => {
  const value = Buffer.from('ECKSvalue');
  const digest = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const c = clock();
  const answers = [Buffer.alloc(0), Buffer.alloc(0), value];
  assert.equal(await r.waitForKeySet(async () => answers.shift(), 'QmA', value, { ...c, digest }), 'The suite-2 key set of QmA reads back as written.');
  assert.deepEqual(c.sleeps, [15000, 15000]);
  const other = Buffer.from('ECKSother');
  await assert.rejects(r.waitForKeySet(async () => other, 'QmA', value, { ...clock(), digest }),
    { message: `the image registry holds another suite-2 key set for QmA (SHA-256 ${digest(other)})` });
  const none = clock();
  await assert.rejects(r.waitForKeySet(async () => Buffer.alloc(0), 'QmA', value, { ...none, digest }),
    { message: 'the image registry answers no suite-2 key set for QmA within 600 s: no certificate is written; publish again' });
  assert.equal(none.t, 600000);
});

test('no certificate before the network\'s IPFS node holds the tree and the compose pinned: every 30 s up to 3,600 s, with the Python SDK\'s lines', async () => {
  const c = clock();
  const lines = [];
  const asked = [];
  const answers = { QmTree: [false, false, true], QmCompose: [true] };
  const api = 'https://ipfs.ethernity.cloud';
  assert.equal(await r.waitUntilPinned(async (cid) => { asked.push(cid); return answers[cid].shift(); }, api, ['QmTree', 'QmCompose'], { ...c, log: (l) => lines.push(l) }), null);
  assert.deepEqual(asked, ['QmTree', 'QmTree', 'QmTree', 'QmCompose']);
  assert.deepEqual(c.sleeps, [30000, 30000]);
  assert.deepEqual(lines, [
    `\t   No certificate is written before ${api} holds the image QmTree and its compose QmCompose pinned.`,
    `\t   Waiting for ${api} to pin QmTree (every 30 s, up to 3600 s)`,
    `\t✔  QmTree is pinned on ${api}`,
    `\t✔  QmCompose is pinned on ${api}`,
  ]);
  const late = clock();
  assert.equal(await r.waitUntilPinned(async () => false, api, ['QmTree', 'QmCompose'], { ...late, log: () => {} }),
    `${api} has not pinned QmTree within 3600 s: no certificate is written. Publish again once it is pinned: the publish goes on from there.`);
  assert.equal(late.t, 3600000);
});

test('the certificate on chain is the PEM block alone; the harvest\'s container is named after the project', () => {
  assert.equal(r.pemBlock(`PUBLIC_KEY:\n${PEM}\nSUITE2_KEY:0051:aa\n`), PEM);
  assert.equal(r.pemBlock(`${PEM}\n-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----`), PEM);
  assert.equal(r.pemBlock('no certificate'), '');
  assert.equal(r.harvestContainer('my app/1'), 'ecld-harvest-my-app-1');
});

test('the extraction service\'s answer is read by its two members, neither out of the other', () => {
  for (const copy of ['nodenithy', 'pynithy']) {
    const { answerOf } = require(`../${copy}/run/public_key_service.js`);
    assert.deepEqual(answerOf({ publicKey: PEM, suite2Key: KEY_LINE, esrWalletAddress: '0xabc' }), { certificate: PEM, keyLine: KEY_LINE });
    assert.deepEqual(answerOf({ publicKey: `${PEM}\n${KEY_LINE}` }), { certificate: `${PEM}\n${KEY_LINE}`, keyLine: '' });
  }
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'nodenithy', 'run', 'public_key_service.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'pynithy', 'run', 'public_key_service.js'), 'utf8'));
});

test('the extraction service\'s finished answer is written to its two files alone, PUBLIC_KEY.txt and SUITE2_KEY.txt', (t) => {
  const { spawnSync } = require('node:child_process');
  for (const copy of ['nodenithy', 'pynithy']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-service-answer-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'IPFS_HASH.ipfs'), 'QmTree\n');
    fs.writeFileSync(path.join(dir, 'IPFS_DOCKER_COMPOSE_HASH.ipfs'), 'QmCompose\n');
    const answer = { publicKey: PEM, suite2Key: KEY_LINE, esrWalletAddress: `0x${'ab'.repeat(20)}` };
    const run = spawnSync(process.execPath, ['-r', path.join(__dirname, 'helpers', 'service_standin.js'),
      path.join(__dirname, '..', copy, 'run', 'public_key_service.js'), '--enclave_name', 'demo', '--protocol_version', 'v3',
      '--network', 'Bloxberg_Testnet', '--template_version', '1', '--chain-registered'],
    { cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, ECLD_SERVICE_ANSWER: JSON.stringify(answer) } });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['IPFS_DOCKER_COMPOSE_HASH.ipfs', 'IPFS_HASH.ipfs', 'PUBLIC_KEY.txt', 'SUITE2_KEY.txt'], copy);
    assert.equal(fs.readFileSync(path.join(dir, 'PUBLIC_KEY.txt'), 'utf8'), PEM);
    assert.equal(fs.readFileSync(path.join(dir, 'SUITE2_KEY.txt'), 'utf8'), KEY_LINE);
    assert.ok(!run.stdout.includes(answer.esrWalletAddress), copy);
  }
});

test('a member\'s REST port is 8081 + (the enclave port - 18765), none outside 1 to 65,535: the three members of the cut', () => {
  assert.deepEqual([19787, 19785, 18765].map(resolver.restPortFor), [9103, 9101, 8081]);
  assert.equal(resolver.restPortFor(10685), 1);
  assert.equal(resolver.restPortFor(10684), null);
  assert.equal(resolver.restPortFor(76219), 65535);
  assert.equal(resolver.restPortFor(76220), null);
});

test('resolveCas passes over an endpoint without a REST port and takes the first that answers; the published compose takes the first /dns4 or /ip4 endpoint', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ address: '0x0000000000000000000000000000000000000001' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const enclave = server.address().port - 8081 + 18765;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-resolver-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'chain.json');
  const state = cutState();
  const [a, b] = ['0x00000000000000000000000000000000000000a1', '0x00000000000000000000000000000000000000b2'];
  state.validators[ROW.validatorRegistry.toLowerCase()].validators = [a, b];
  state.keyStores['0x000000000000000000000000000000000000005a'].multiaddrs = {
    [a]: ['/ip6/::1/tcp/19787', '/ip4/127.0.0.1/tcp/80000'],
    [b]: [`/ip4/127.0.0.1/tcp/${enclave}`],
  };
  fs.writeFileSync(file, JSON.stringify(state));
  install(ethers, file);
  assert.equal(await resolver.resolveCas(ROW.rpcUrl, ROW.validatorRegistry, 2000, 0), `127.0.0.1:${enclave}`);
  assert.equal(await resolver.publishedCasAddress(ROW.rpcUrl, ROW.validatorRegistry), '127.0.0.1:80000');
  state.keyStores['0x000000000000000000000000000000000000005a'].multiaddrs = { [a]: ['/ip6/::1/tcp/19787'], [b]: ['/dns6/cas.example/tcp/19785'] };
  fs.writeFileSync(file, JSON.stringify(state));
  await assert.rejects(resolver.publishedCasAddress(ROW.rpcUrl, ROW.validatorRegistry),
    { message: `no active validator in ${ROW.validatorRegistry} publishes a /dns4 or /ip4 endpoint (found /ip6/::1/tcp/19787, /dns6/cas.example/tcp/19785)` });
});
