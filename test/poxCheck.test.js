// The network check ecld-build and ecld-publish make before anything else
// (poxCheck.js): a name of no row, a mainnet's among them, is refused with
// the 1.x line; a row without the addresses of its PoX 2.0 contracts is
// refused with no read made; the one read of the PoX refuses a VERSION()
// other than 2.0, an image registry other than the row's and, with saved
// state on, a state registry other than the row's. build.js and publish.js
// end at a refusal, status 1, with nothing else done. No chain: the read is
// given, and the commands run over the stand-in chain (standin_chain.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ethers } = require('ethers');

const poxCheck = require('../poxCheck.js');
const networks = require('../networks.js');
const { cutState } = require('./helpers/standin_chain.js');
const { specJson, notHeld } = require('./helpers/litvmCheckout');

const ROOT = path.join(__dirname, '..');
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const OTHER = '0x' + 'ab'.repeat(20);
const PRELOAD = path.join(__dirname, 'helpers', 'standin_chain_preload.js');
const FAKE_CHILDREN = path.join(__dirname, 'helpers', 'fake_publish_children.js');
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

// A read of the PoX answering `answer` (an array, or an Error thrown), and
// the reads made.
function reads(answer = ['2.0', BLOXBERG.imageRegistry, BLOXBERG.stateRegistry]) {
  const made = [];
  const read = async (rpcUrl, address, state) => {
    made.push([rpcUrl, address, state]);
    if (answer instanceof Error) throw answer;
    return [answer[0], answer[1], state ? answer[2] : null];
  };
  return { made, read };
}

test('the three views are those abi-selectors.json lists for the PoX 2.0', { skip: specJson('abi-selectors.json') === null && notHeld() }, () => {
  const listed = Object.fromEntries(specJson('abi-selectors.json').entries
    .filter((e) => e.abi === 'EthernityImplementationV2_2_0.json' && e.kind === 'function').map((e) => [e.name, e.selector]));
  const iface = new ethers.utils.Interface(poxCheck.POX_ABI);
  assert.deepEqual(Object.values(iface.functions).map((f) => f.name), ['VERSION', 'imageRegistryAddress', 'stateRegistryAddress']);
  for (const f of Object.values(iface.functions)) assert.equal(iface.getSighash(f), listed[f.name], f.name);
});

test('a network this release holds no row of is refused with the 1.x line, with no read', async () => {
  for (const name of ['BLOXBERG_MAINNET', 'POLYGON_MAINNET', 'Bloxberg Testnet', '', undefined]) {
    const r = reads();
    const why = await poxCheck.refusal(name, false, r.read);
    assert.equal(why, networks.unknownNetwork(name));
    assert.ok(why.endsWith('the 1.x package: npm install "@ethernity-cloud/sdk-js@<2"'));
    assert.deepEqual(r.made, []);
  }
});

test('a row without its contracts is refused with no read', async () => {
  for (const row of networks.ROWS.filter((r) => r !== BLOXBERG)) {
    const r = reads();
    assert.equal(await poxCheck.refusal(row.name, false, r.read), `This release holds no PoX 2.0 contract of ${row.displayName}.`);
    assert.deepEqual(r.made, []);
  }
  assert.deepEqual(poxCheck.missingContracts(networks.rowOf('IoTeX_Testnet'), true),
    ['its PoX', 'its image registry', 'its SessionRegistry', 'its ValidatorRegistry', 'its state registry']);
  assert.deepEqual(poxCheck.missingContracts(networks.rowOf('Bloxberg_Testnet_Unsafe'), false), ['its PoX', 'its image registry']);
  assert.deepEqual(poxCheck.missingContracts(BLOXBERG, true), []);
});

test('the bloxberg testnet passes by one read of its PoX, the state registry read with saved state on alone', async () => {
  const r = reads();
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, r.read), null);
  assert.equal(await poxCheck.refusal('BLOXBERG_TESTNET', true, r.read), null);
  assert.deepEqual(r.made, [[BLOXBERG.rpcUrl, BLOXBERG.pox, false], [BLOXBERG.rpcUrl, BLOXBERG.pox, true]]);
});

test('a PoX whose version is not 2.0 is refused', async () => {
  for (const version of ['1.2', '1.0', '', '2.0 ']) {
    assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, reads([version, BLOXBERG.imageRegistry, BLOXBERG.stateRegistry]).read),
      `The PoX ${BLOXBERG.pox} of Bloxberg Testnet answers VERSION() '${version}', not '2.0': this release builds for PoX 2.0 alone; `
      + 'the 1.x package serves the others: npm install "@ethernity-cloud/sdk-js@<2"');
  }
});

test('a PoX that names another image registry is refused; the same address in another case passes', async () => {
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, reads(['2.0', OTHER, BLOXBERG.stateRegistry]).read),
    `The PoX ${BLOXBERG.pox} of Bloxberg Testnet names the image registry ${OTHER}, not this release's ${BLOXBERG.imageRegistry}.`);
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, reads(['2.0', BLOXBERG.imageRegistry.toLowerCase(), '']).read), null);
});

test('with saved state on a PoX that names another state registry is refused', async () => {
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, reads(['2.0', BLOXBERG.imageRegistry, OTHER]).read), null);
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', true, reads(['2.0', BLOXBERG.imageRegistry, OTHER]).read),
    `The PoX ${BLOXBERG.pox} of Bloxberg Testnet names the state registry ${OTHER}, not this release's ${BLOXBERG.stateRegistry}.`);
});

test('a read that fails is a refusal', async () => {
  assert.equal(await poxCheck.refusal('Bloxberg_Testnet', false, reads(new Error('no answer')).read),
    `The PoX ${BLOXBERG.pox} of Bloxberg Testnet could not be read: no answer`);
});

test('readPox reads the three views through the row\'s RPC', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-pox-')), 'chain.json');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  fs.writeFileSync(file, JSON.stringify(cutState()));
  const out = spawnSync(process.execPath, ['-r', PRELOAD, '-e',
    `require(${JSON.stringify(path.join(ROOT, 'poxCheck.js'))}).readPox(${JSON.stringify(BLOXBERG.rpcUrl)}, ${JSON.stringify(BLOXBERG.pox)}, true).then((v) => console.log(JSON.stringify(v)))`],
  { env: { ...process.env, ECLD_STANDIN_CHAIN: file }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out.stdout), ['2.0', BLOXBERG.imageRegistry, BLOXBERG.stateRegistry], out.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).reads, ['VERSION', 'imageRegistryAddress', 'stateRegistryAddress']);
});

// `file` of the package run in a scratch project whose .env is `envFile`
// over the stand-in chain of `state`; its status, outputs, .env and the
// chain's state after it.
function run(t, file, envFile, state, preload = PRELOAD, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-poxcheck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), envFile);
  const chain = path.join(dir, 'chain.json');
  fs.writeFileSync(chain, JSON.stringify(state));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(blockchain_network|esr_.*|ecld_.*|private_key|service_type|version)$/i.test(k)));
  const r = spawnSync(process.execPath, ['-r', preload, path.join(ROOT, file)], {
    cwd: dir, env: { ...env, ECLD_STANDIN_CHAIN: chain, ...extra }, encoding: 'utf8', input: '',
  });
  return { status: r.status, out: r.stdout, err: r.stderr, envFile: fs.readFileSync(path.join(dir, '.env'), 'utf8'), chain: JSON.parse(fs.readFileSync(chain, 'utf8')) };
}

const versionOf = (state, version) => {
  state.pox[BLOXBERG.pox.toLowerCase()].version = version;
  return state;
};

test('ecld-build ends at a refused network with the project as it stands', (t) => {
  for (const [network, why] of [
    ['BLOXBERG_MAINNET', networks.unknownNetwork('BLOXBERG_MAINNET')],
    ['Polygon_Amoy_Testnet', 'This release holds no PoX 2.0 contract of Polygon Amoy Testnet.'],
  ]) {
    const envFile = `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=${network}\nSERVICE_TYPE=Nodenithy\nVERSION=3\n`;
    const r = run(t, 'build.js', envFile, cutState());
    assert.equal(r.status, 1, r.out + r.err);
    assert.equal(r.err.trim(), `ERROR: ${why}`);
    assert.equal(r.envFile, envFile);
    assert.deepEqual(r.chain.reads, []);
    assert.doesNotMatch(r.out, /Version incremented|prerequisites/);
  }
  const envFile = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\nVERSION=3\n';
  const refused = run(t, 'build.js', envFile, versionOf(cutState(), '1.2'));
  assert.equal(refused.status, 1);
  assert.match(refused.err, /answers VERSION\(\) '1\.2', not '2\.0'/);
  assert.equal(refused.envFile, envFile);
  assert.deepEqual(refused.chain.reads, ['VERSION', 'imageRegistryAddress']);
});

test('ecld-build on the cut\'s row counts VERSION on once the PoX answers', (t) => {
  const r = run(t, 'build.js', 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nVERSION=3\nESR_ENABLED=true\n', cutState());
  assert.match(r.out, /Version incremented to 4/);
  assert.match(r.envFile, /^VERSION=4$/m);
  assert.deepEqual(r.chain.reads, ['VERSION', 'imageRegistryAddress', 'stateRegistryAddress']);
});

test('ecld-publish ends at a refused network before a key is read or a registry is asked', (t) => {
  for (const [network, state, why] of [
    ['BLOXBERG_MAINNET', cutState(), new RegExp(`^ERROR: ${networks.unknownNetwork('BLOXBERG_MAINNET').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm')],
    ['Bloxberg_Testnet', versionOf(cutState(), '1.0'), /^ERROR: The PoX 0x692De5b4AB4f782a97CCBf795903824710D4DB71 of Bloxberg Testnet answers VERSION\(\) '1\.0'/m],
  ]) {
    const envFile = `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=${network}\nDEVELOPER_FEE=0\nSERVICE_TYPE=Nodenithy\nVERSION=2\n`;
    const r = run(t, 'publish.js', envFile, state, FAKE_CHILDREN, { PRIVATE_KEY: KEY });
    assert.equal(r.status, 1, r.out + r.err);
    assert.match(r.err, why);
    assert.doesNotMatch(r.err, /^execSync/m);
    assert.doesNotMatch(r.out, /^spawn/m);
    assert.equal(r.envFile, envFile);
  }
});
