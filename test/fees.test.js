// The fee a gas of a publish's send carries (fees.js): a row of legacy
// transactions sends at its gas price whatever ECLD_MAX_FEE_PER_GAS says; an
// EIP-1559 row at the latest block's base fee and a tenth of it plus its
// priority fee, never above the ceiling, ECLD_MAX_FEE_PER_GAS in whole gwei
// or the row's default. Both registries' sends take it there, and the
// publish holds the wallet's balance to the publish's 4,000,000 gas at the
// ceiling before its first send. Over the stand-in chain (standin_chain.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ethers } = require('ethers');
const fees = require('../fees.js');
const networks = require('../networks.js');
const { cutState, install } = require('./helpers/standin_chain.js');
const { ImageRegistry } = require('../imageRegistry.js');
const sessionRegistry = require('../cas/session_registry.js');

const ROOT = path.join(__dirname, '..');
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDRESS = new ethers.Wallet(KEY).address;
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const AMOY = networks.rowOf('Polygon_Amoy_Testnet');
const gwei = (n) => ethers.utils.parseUnits(String(n), 'gwei');
// The bloxberg testnet's contracts under Amoy's fees: the EIP-1559 sends of
// a row on the stand-in chain.
const EIP1559_ROW = { ...BLOXBERG, displayName: 'Polygon Amoy Testnet', fees: AMOY.fees };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-fees-'));
const CHAIN = path.join(dir, 'chain.json');
install(ethers, CHAIN);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// The stand-in chain of the cut at a latest block of base fee `baseFee` wei
// (none on a legacy chain); its provider.
function chain(baseFee = null) {
  const state = cutState({ [ADDRESS]: 10n ** 18n });
  state.baseFee = baseFee === null ? null : String(baseFee);
  fs.writeFileSync(CHAIN, JSON.stringify(state));
  return new ethers.providers.JsonRpcProvider(BLOXBERG.rpcUrl);
}
const sent = () => JSON.parse(fs.readFileSync(CHAIN, 'utf8')).sent;

test('the default ceilings and priority fees of the rows, Polygon Amoy\'s 64 gwei among them', () => {
  assert.deepEqual(networks.ROWS.filter((r) => !r.twinOf).map((r) => [r.name, r.fees.eip1559, r.fees.maxFeePerGasGwei, r.fees.maxPriorityFeePerGasGwei]), [
    ['Bloxberg_Testnet', false, '0.002', '0.0001'],
    ['Polygon_Amoy_Testnet', true, '64', '32'],
    ['IoTeX_Testnet', true, '1500', '1'],
    ['Ethereum_Sepolia', true, '15', '1'],
    ['LitVM_LiteForge', true, '2', '0'],
  ]);
  assert.equal(fees.maxFeeCeiling(AMOY, {}).ceiling.toString(), gwei(64).toString());
  assert.equal(fees.feeCeiling(BLOXBERG, {}).toString(), '2000000');
});

test('at the default a base fee of 29 gwei is sent on Polygon Amoy and one of 30 gwei refused', async () => {
  const fee = await fees.sendFee(chain(gwei(29)), AMOY, {});
  assert.deepEqual([fee.type, fee.maxFeePerGas.toString(), fee.maxPriorityFeePerGas.toString()], [2, gwei('63.9').toString(), gwei(32).toString()]);
  await assert.rejects(fees.sendFee(chain(gwei(30)), AMOY, {}), {
    name: 'Error',
    message: 'Polygon Amoy Testnet: a base fee of 30 gwei puts the fee per gas at 65 gwei, above the network\'s default ceiling of 64 gwei (ECLD_MAX_FEE_PER_GAS sets another, in whole gwei)',
  });
});

test('a fee equal to the ceiling is sent and one wei above it is refused', async () => {
  assert.equal((await fees.sendFee(chain(29090909091), AMOY, {})).maxFeePerGas.toString(), gwei(64).toString());
  await assert.rejects(fees.sendFee(chain(29090909092), AMOY, {}), fees.FeeCeilingError);
});

test('the variable is the ceiling in whole gwei, on every EIP-1559 row, and empty leaves the row\'s default', async () => {
  for (const row of networks.ROWS.filter((r) => r.fees.eip1559)) {
    const env = { ECLD_MAX_FEE_PER_GAS: '70' };
    assert.equal(fees.maxFeeCeiling(row, env).ceiling.toString(), gwei(70).toString(), row.name);
    assert.equal(fees.maxFeeCeiling(row, env).fromVariable, true);
    assert.equal(fees.maxFeeCeiling(row, { ECLD_MAX_FEE_PER_GAS: '' }).fromVariable, false);
  }
  assert.equal((await fees.sendFee(chain(gwei(30)), AMOY, { ECLD_MAX_FEE_PER_GAS: '70' })).maxFeePerGas.toString(), gwei(65).toString());
  await assert.rejects(fees.sendFee(chain(gwei(35)), AMOY, { ECLD_MAX_FEE_PER_GAS: '70' }),
    { message: 'Polygon Amoy Testnet: a base fee of 35 gwei puts the fee per gas at 70.5 gwei, above the ceiling of 70 gwei that ECLD_MAX_FEE_PER_GAS sets' });
  assert.equal(fees.maxFeeCeiling(AMOY, { ECLD_MAX_FEE_PER_GAS: '1'.repeat(30) }).ceiling.toString(), gwei('1'.repeat(30)).toString());
});

test('a variable that is not a positive whole number of gwei in up to 30 digits is refused, before the block is read', async () => {
  for (const value of ['0', '00', '-5', '+5', '64.5', '64gwei', ' 64', '64 ', '0x40', '1e3', '٦٤', '1'.repeat(31), '9'.repeat(5000)]) {
    assert.throws(() => fees.maxFeeCeiling(AMOY, { ECLD_MAX_FEE_PER_GAS: value }), {
      message: `ECLD_MAX_FEE_PER_GAS is '${value}', not a positive whole number of gwei in up to 30 digits alone (the ceiling of the fee per gas); unset it for the network's default`,
    });
  }
  const provider = chain(gwei(1));
  const before = JSON.parse(fs.readFileSync(CHAIN, 'utf8')).block;
  await assert.rejects(fees.sendFee(provider, AMOY, { ECLD_MAX_FEE_PER_GAS: 'abc' }), fees.FeeCeilingError);
  assert.equal(JSON.parse(fs.readFileSync(CHAIN, 'utf8')).block, before);
});

test('a row of legacy transactions takes its gas price whatever the variable', async () => {
  for (const env of [{}, { ECLD_MAX_FEE_PER_GAS: '1' }, { ECLD_MAX_FEE_PER_GAS: 'abc' }]) {
    assert.deepEqual(Object.keys(await fees.sendFee(chain(), BLOXBERG, env)), ['gasPrice']);
    assert.equal((await fees.sendFee(chain(), BLOXBERG, env)).gasPrice.toString(), '2000000');
    assert.equal(fees.feeCeiling(BLOXBERG, env).toString(), '2000000');
  }
});

test('an image registry send carries the row\'s fee: a legacy transaction at 2,000,000 wei, an EIP-1559 one at the base fee', async () => {
  chain();
  await new ImageRegistry(BLOXBERG, KEY).registerImage('QmA', 'demo', 'QmC', 's', '0', '');
  assert.deepEqual(sent().map((t) => [t.method, t.type, t.gasPrice]), [['registerImage', 0, '2000000']]);
  chain(gwei(10));
  await new ImageRegistry(EIP1559_ROW, KEY).registerImage('QmA', 'demo', 'QmC', 's', '0', '');
  assert.deepEqual(sent().map((t) => [t.method, t.type, t.maxFeePerGas]), [['registerImage', 2, gwei(43).toString()]]);
});

test('an image registry send above the ceiling is refused before a transaction is built', async () => {
  chain(gwei(40));
  await assert.rejects(new ImageRegistry(EIP1559_ROW, KEY).registerImage('QmA', 'demo', 'QmC', 's', '0', ''), fees.FeeCeilingError);
  assert.deepEqual(sent(), []);
});

test('a SessionRegistry send is built with the row\'s fee and chain', async (t) => {
  const ipfs = require('node:http').createServer((req, res) => {
    req.resume();
    req.on('end', () => res.end(JSON.stringify({ Hash: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' })));
  });
  await new Promise((resolve) => ipfs.listen(0, '127.0.0.1', resolve));
  t.after(() => ipfs.close());
  const api = `http://127.0.0.1:${ipfs.address().port}`;
  const body = Buffer.from('name: demo_SECURELOCK_V3_testnet_2\nservices:\n   - name: application\n     mrenclaves: [ "aa" ]\n');
  for (const [row, baseFee, expected] of [[BLOXBERG, null, [0, '2000000', null]], [EIP1559_ROW, gwei(10), [2, null, gwei(43).toString()]]]) {
    const state = cutState({ [ADDRESS]: 10n ** 18n });
    state.baseFee = baseFee === null ? null : String(baseFee);
    state.registries[BLOXBERG.imageRegistry.toLowerCase()].nameOwners.demo = ADDRESS;
    fs.writeFileSync(CHAIN, JSON.stringify(state));
    await sessionRegistry.register(row, KEY, body, api);
    assert.deepEqual(sent().map((s) => [s.method, s.type, s.gasPrice, s.maxFeePerGas]), [['register', ...expected]]);
  }
});

test('the balance is held to the publish\'s 4,000,000 gas at the fee ceiling: 8,000,000,000,000 wei on the bloxberg testnet', () => {
  const cost = 8000000000000n;
  assert.equal(fees.publishCost(BLOXBERG, {}).toString(), cost.toString());
  assert.equal(fees.balanceRefusal(BLOXBERG, ADDRESS, cost, {}), null);
  assert.equal(fees.balanceRefusal(BLOXBERG, ADDRESS, cost - 1n, {}),
    `Insufficient gas: the wallet ${ADDRESS} holds 0.000007999999999999 of the network's coin, and the publish's 4,000,000 gas `
    + 'at the fee ceiling of 0.002 gwei costs up to 0.000008.');
  const amoy = 4000000n * 64000000000n;
  assert.equal(fees.balanceRefusal(AMOY, ADDRESS, amoy, {}), null);
  assert.match(fees.balanceRefusal(AMOY, ADDRESS, amoy - 1n, {}), /at the fee ceiling of 64 gwei costs up to 0\.256\.$/);
  assert.match(fees.balanceRefusal(AMOY, ADDRESS, amoy, { ECLD_MAX_FEE_PER_GAS: '65' }), /at the fee ceiling of 65 gwei costs up to 0\.26\.$/);
});

// publish.js over the stand-in chain with the wallet holding `balance` wei.
function publish(t, balance, extra = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-fees-publish-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, '.env'), 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nDEVELOPER_FEE=0\nSERVICE_TYPE=Nodenithy\nVERSION=2\n');
  const state = cutState({ [ADDRESS]: balance });
  fs.writeFileSync(path.join(work, 'chain.json'), JSON.stringify(state));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|private_key|esr_.*)$/i.test(k)));
  return spawnSync(process.execPath, ['-r', path.join(__dirname, 'helpers', 'fake_publish_children.js'), path.join(ROOT, 'publish.js')], {
    cwd: work, encoding: 'utf8', input: '', env: { ...env, PRIVATE_KEY: KEY, ECLD_STANDIN_CHAIN: path.join(work, 'chain.json'), ...extra },
  });
}

test('the publish stops one wei under the cost with the Python SDK\'s sentence and goes on at it, a legacy row checking no fee', (t) => {
  const poor = publish(t, 8000000000000n - 1n);
  assert.equal(poor.status, 1, poor.stdout + poor.stderr);
  assert.match(poor.stderr, /^Error: Insufficient gas: the wallet 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 holds 0\.000007999999999999 of the network's coin/m);
  assert.doesNotMatch(poor.stdout, /^spawn/m);
  for (const value of [undefined, '1', 'abc']) {
    const funded = publish(t, 8000000000000n, value === undefined ? {} : { ECLD_MAX_FEE_PER_GAS: value });
    assert.equal(funded.status, 0, funded.stdout + funded.stderr);
    assert.match(funded.stdout, /^spawn node \S+nodenithy\/run\.js/m);
    assert.doesNotMatch(funded.stdout + funded.stderr, /Available funds/);
  }
});

test('the publish reads the name\'s owner at every publish and ends on another wallet\'s name', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-fees-owner-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.writeFileSync(path.join(work, '.env'), 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nDEVELOPER_FEE=0\nSERVICE_TYPE=Nodenithy\nVERSION=2\n');
  const state = cutState({ [ADDRESS]: 10n ** 18n });
  const other = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  state.registries[BLOXBERG.imageRegistry.toLowerCase()].nameOwners.demo = other;
  fs.writeFileSync(path.join(work, 'chain.json'), JSON.stringify(state));
  const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'helpers', 'fake_publish_children.js'), path.join(ROOT, 'publish.js')], {
    cwd: work, encoding: 'utf8', input: '', env: { ...process.env, PRIVATE_KEY: KEY, ECLD_STANDIN_CHAIN: path.join(work, 'chain.json') },
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`!!! Image: 'demo' is owned by '${other}'\\.`));
  assert.doesNotMatch(r.stdout, /^spawn/m);
  assert.ok(JSON.parse(fs.readFileSync(path.join(work, 'chain.json'), 'utf8')).reads.includes('imageNameOwner'));
});
