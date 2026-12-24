// What a publish asks and how it ends, outside the run it starts: the fee
// held to the registry's maximumFee() (asked on a terminal, 0 without one, a
// set value outside the bound refused), a command asked for its help, an
// interrupt passed to the run, and the reads made again after a mined send;
// and ecld-info's record of an image on V4. Over the stand-in chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { ethers } = require('ethers');
const { cutState, install } = require('./helpers/standin_chain.js');
const networks = require('../networks.js');
const sessionRegistry = require('../cas/session_registry.js');
const { ImageRegistry } = require('../imageRegistry.js');
const { sectionRegistration, resolveNetwork } = require('../info.js');

const ROOT = path.join(__dirname, '..');
const ROW = networks.rowOf('Bloxberg_Testnet');
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDRESS = new ethers.Wallet(KEY).address;
const FAKE_CHILDREN = path.join(__dirname, 'helpers', 'fake_publish_children.js');
const PROJECT = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\nVERSION=2\n';

function scratch(t, envFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-publish-commands-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (envFile !== null) fs.writeFileSync(path.join(dir, '.env'), envFile);
  fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify(cutState({ [ADDRESS]: 10n ** 18n })));
  return dir;
}
const base = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|private_key|developer_fee|esr_.*)$/i.test(k)));

// publish.js in `dir` with the preloads `preloads`, its input `input` given
// on its standard input: resolves { status, out, envFile }.
function publish(dir, { preloads = [FAKE_CHILDREN], input = '', env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...preloads.flatMap((p) => ['-r', p]), path.join(ROOT, 'publish.js')], {
      cwd: dir, env: { ...base(), PRIVATE_KEY: KEY, ECLD_STANDIN_CHAIN: path.join(dir, 'chain.json'), ...env }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
      if (/0 to 15 \(default 0\): $/.test(out) && input.length) {
        const [line, ...rest] = input.split('\n');
        input = rest.join('\n');
        child.stdin.write(`${line}\n`);
      }
    });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({ status, out, envFile: fs.existsSync(path.join(dir, '.env')) ? fs.readFileSync(path.join(dir, '.env'), 'utf8') : null }));
  });
}

test('without a terminal and without DEVELOPER_FEE the fee is 0, written to .env, and the publish says so', async (t) => {
  const r = await publish(scratch(t, PROJECT));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /DEVELOPER_FEE is not set and there is no terminal to ask for it: the fee is 0\./);
  assert.match(r.envFile, /^DEVELOPER_FEE=0$/m);
});

test('DEVELOPER_FEE empty is asked on a terminal: an answer outside 0 to maximumFee() is asked again, and 5 is taken', async (t) => {
  const r = await publish(scratch(t, `${PROJECT}DEVELOPER_FEE=\n`), { preloads: [FAKE_CHILDREN, path.join(__dirname, 'helpers', 'tty_stdin.js')], input: '16\nabc\n5\n' });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /16 is no whole number from 0 to 15\./);
  assert.match(r.out, /abc is no whole number from 0 to 15\./);
  assert.match(r.envFile, /^DEVELOPER_FEE=5$/m);
});

test('a DEVELOPER_FEE that is set and is no whole number from 0 to the bound ends the publish, naming it and the bound', async (t) => {
  for (const fee of ['16', 'abc', '-1', '5.5', '1e1']) {
    const r = await publish(scratch(t, `${PROJECT}DEVELOPER_FEE=${fee}\n`));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, new RegExp(`Error: DEVELOPER_FEE is '${fee.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}', no whole number from 0 to 15, the most the image registry ${ROW.imageRegistry} takes \\(maximumFee\\(\\)\\)\\.`));
    assert.doesNotMatch(r.out, /^spawn/m);
  }
});

test('a registry that does not answer maximumFee() ends the publish before anything is started', async (t) => {
  const dir = scratch(t, `${PROJECT}DEVELOPER_FEE=0\n`);
  const state = cutState({ [ADDRESS]: 10n ** 18n });
  state.registries = {};
  fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify(state));
  const r = await publish(dir);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`Error: the image registry ${ROW.imageRegistry} could not be read`));
  assert.doesNotMatch(r.out, /^spawn/m);
});

test('an interrupt, an end and a hang-up signal the publish receives are passed to its run, and the publish ends with the run\'s status', async (t) => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const r = await publish(scratch(t, `${PROJECT}DEVELOPER_FEE=0\n`), { preloads: [FAKE_CHILDREN, path.join(__dirname, 'helpers', 'fake_run_child.js')], env: { ECLD_SIGNAL: signal } });
    assert.match(r.out, new RegExp(`^run killed ${signal}$`, 'm'));
    assert.equal(r.status, 130, r.out);
  }
});

test('each of the six commands asked for its help prints its use with status 0, and stages, reads from a chain and writes nothing', (t) => {
  for (const [file, command] of [['init.js', 'ecld-init'], ['build.js', 'ecld-build'], ['publish.js', 'ecld-publish'],
    ['test.js', 'ecld-test'], ['info.js', 'ecld-info'], ['run.js', 'ecld-run']]) {
    for (const flag of ['--help', '-h']) {
      const dir = scratch(t, PROJECT);
      const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'helpers', 'standin_chain_preload.js'), path.join(ROOT, file), flag],
        { cwd: dir, encoding: 'utf8', env: { ...base(), ECLD_STANDIN_CHAIN: path.join(dir, 'chain.json') }, input: '' });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, command === 'ecld-run' ? /^ecld-run — submit a payload/ : new RegExp(`^Usage: ${command}`), `${command} ${flag}`);
      assert.equal(r.stderr, '', `${command} ${flag}`);
      assert.doesNotMatch(r.stdout, /^backend :/m);
      assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), PROJECT);
      assert.deepEqual(fs.readdirSync(dir).sort(), ['.env', 'chain.json']);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'chain.json'), 'utf8')).reads, [], `${command} ${flag}`);
    }
  }
});

test.describe('over the stand-in chain in this process', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-stale-'));
  const file = path.join(dir, 'chain.json');
  install(ethers, file);
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = () => { const c = { t: 0, sleeps: [] }; c.now = () => c.t; c.sleep = async (ms) => { c.sleeps.push(ms); c.t += ms; }; return c; };

  test('getRewardAddress answering Image not found twice from the state before the registration is read again, then the address set', async () => {
    fs.writeFileSync(file, JSON.stringify(cutState({ [ADDRESS]: 10n ** 18n })));
    const registry = new ImageRegistry(ROW, KEY);
    await registry.registerImage('QmA', 'demo', 'QmC', 's', '0', '');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.stale = { getRewardAddress: 2 };
    fs.writeFileSync(file, JSON.stringify(state));
    const c = clock();
    await registry.setRewardAddress('QmA', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', c);
    assert.deepEqual(c.sleeps, [15000, 15000]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).sent.map((s) => s.method), ['registerImage', 'changeImageRewardAddress']);
  });

  test('the session\'s registration simulated once from the state before the image\'s (NotImageNameOwner(project, 0x0, caller)) is made again, then taken', async (t) => {
    const ipfs = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(JSON.stringify({ Hash: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' }))); });
    await new Promise((resolve) => ipfs.listen(0, '127.0.0.1', resolve));
    t.after(() => ipfs.close());
    fs.writeFileSync(file, JSON.stringify(cutState({ [ADDRESS]: 10n ** 18n })));
    await new ImageRegistry(ROW, KEY).registerImage('QmA', 'demo', 'QmC', 'demo_SECURELOCK_V3_testnet_2', '0', '');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    state.stale = { register: 1 };
    fs.writeFileSync(file, JSON.stringify(state));
    const c = clock();
    const body = Buffer.from('name: demo_SECURELOCK_V3_testnet_2\nservices:\n   - name: application\n     mrenclaves: [ "aa" ]\n');
    const done = await sessionRegistry.register(ROW, KEY, body, `http://127.0.0.1:${ipfs.address().port}`, '', '', c);
    assert.equal(done.registered, true);
    assert.deepEqual(c.sleeps, [15000]);
    const ownerless = clock();
    const fresh = cutState({ [ADDRESS]: 10n ** 18n });
    fs.writeFileSync(file, JSON.stringify(fresh));
    await assert.rejects(sessionRegistry.register(ROW, KEY, body, `http://127.0.0.1:${ipfs.address().port}`, '', '', ownerless),
      /SessionRegistry refuses demo_SECURELOCK_V3_testnet_2: NotImageNameOwner\(demo, 0x0000000000000000000000000000000000000000, /);
    assert.equal(ownerless.t, 600000);
  });

  test('ecld-info says an image published from what V4 holds of it, and finds the network\'s trustedzone as the publish admits it', async () => {
    const state = cutState({ [ADDRESS]: 10n ** 18n });
    const registry = Object.values(state.registries)[0];
    registry.images.QmA = { owner: ADDRESS, version: 'v3', name: 'demo', compose: 'QmC', session: 'demo_SECURELOCK_V3_testnet_2', fee: 0, rewardAddress: ADDRESS, cert: 'PEM', peer: '' };
    registry.certified.demo = ['QmA'];
    registry.keySets.QmA = '0x45434b53';
    registry.trustedzones['etny-nodenithy-testnet-pox20'] = { hash: 'QmTz', cert: 'PEM', compose: 'QmTzC', session: 'tz-session' };
    fs.writeFileSync(file, JSON.stringify(state));
    const { net } = resolveNetwork('Bloxberg_Testnet');
    const provider = new ethers.providers.JsonRpcProvider(ROW.rpcUrl);
    const securelock = await sectionRegistration(provider, net, 'securelock', null, 'demo');
    assert.deepEqual([securelock.published, securelock.certified, securelock.key_set, securelock.session, securelock.image_ipfs_hash],
      [true, true, true, 'demo_SECURELOCK_V3_testnet_2', 'QmA']);
    registry.keySets = {};
    fs.writeFileSync(file, JSON.stringify(state));
    assert.equal((await sectionRegistration(provider, net, 'securelock', 'QmA', null)).published, false);
    const none = await sectionRegistration(provider, net, 'securelock', null, 'other');
    assert.equal(none.found, false);
  });
});
