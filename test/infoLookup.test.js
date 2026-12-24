// ecld-info's lookups and its network line (info.js): the securelock by
// --ipfs, else --name, else .env IPFS_HASH, else the name the publish
// registers it by; the trustedzone section by --ipfs, else --name, else the
// row's trustedzone of SERVICE_TYPE; the full summary's trustedzone under the
// row's trustedzone name alone, found by the stand-in registry whatever
// --ipfs names; the network line the row's word. Over the stand-in chain in
// this process.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ethers } = require('ethers');
const { cutState, install } = require('./helpers/standin_chain.js');
const networks = require('../networks.js');
const { lookupsOf, resolveNetwork, sectionNetwork, sectionRegistration } = require('../info.js');

const ROW = networks.rowOf('Bloxberg_Testnet');
const OWNER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const { net } = resolveNetwork('Bloxberg_Testnet');

test('the securelock is looked up by --ipfs, else --name before the configured hash, else the hash, else the name the publish registers it by', () => {
  const env = { IPFS_HASH: 'QmConfigured', PROJECT_NAME: 'demo' };
  assert.deepEqual(lookupsOf({}, env, net, 'Bloxberg_Testnet').securelock, ['QmConfigured', 'demo']);
  assert.deepEqual(lookupsOf({ name: 'other' }, env, net, 'Bloxberg_Testnet').securelock, [null, 'other']);
  assert.deepEqual(lookupsOf({ ipfs: 'QmGiven', name: 'other' }, env, net, 'Bloxberg_Testnet').securelock, ['QmGiven', 'other']);
  assert.deepEqual(lookupsOf({}, { PROJECT_NAME: 'demo' }, resolveNetwork('Bloxberg_Testnet_Unsafe').net, 'Bloxberg_Testnet_Unsafe').securelock, [null, 'demo-unsafe']);
});

test('the trustedzone section takes --ipfs, else --name, else the row\'s trustedzone of SERVICE_TYPE; the full summary the row\'s name alone', () => {
  const at = (args, env) => lookupsOf(args, env, net, 'Bloxberg_Testnet');
  assert.deepEqual(at({ ipfs: 'QmSecurelock' }, { SERVICE_TYPE: 'Nodenithy' }).trustedzone, ['QmSecurelock', 'etny-nodenithy-testnet-pox20']);
  assert.deepEqual(at({ ipfs: 'QmSecurelock', name: 'x' }, {}).summaryTrustedzone, [null, 'etny-nodenithy-testnet-pox20']);
  assert.deepEqual(at({}, { SERVICE_TYPE: 'Pynithy' }).summaryTrustedzone, [null, 'etny-pynithy-testnet-pox20']);
  for (const type of ['Custom', 'constructor', undefined]) assert.deepEqual(at({}, { SERVICE_TYPE: type }).summaryTrustedzone, [null, 'etny-nodenithy-testnet-pox20'], String(type));
});

test('the network line names the row\'s word: testnet_cas on a row that attests, testnet on a twin', () => {
  assert.equal(resolveNetwork('Bloxberg_Testnet').net.type, 'testnet_cas');
  for (const row of networks.ROWS) assert.equal(resolveNetwork(row.name).net.type, row.twinOf ? 'testnet' : 'testnet_cas', row.name);
});

test.describe('over the stand-in chain in this process', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-info-lookup-'));
  const file = path.join(dir, 'chain.json');
  install(ethers, file);
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('the full summary with --ipfs of a securelock finds the trustedzone under the row\'s name, and its network section names the row\'s word', async () => {
    const state = cutState();
    const registry = Object.values(state.registries)[0];
    registry.images.QmA = { owner: OWNER, version: 'v3', name: 'demo', compose: 'QmC', session: 'demo_SECURELOCK_V3_testnet_2', fee: 0, rewardAddress: OWNER, cert: 'PEM', peer: '' };
    registry.certified.demo = ['QmA'];
    registry.keySets.QmA = '0x45434b53';
    registry.trustedzones['etny-nodenithy-testnet-pox20'] = { hash: 'QmTz', cert: 'PEM', compose: 'QmTzC', session: 'tz-session', owner: OWNER, keySet: '0x45434b53' };
    fs.writeFileSync(file, JSON.stringify(state));
    const provider = new ethers.providers.JsonRpcProvider(ROW.rpcUrl);
    const lookups = lookupsOf({ ipfs: 'QmA' }, { SERVICE_TYPE: 'Nodenithy' }, net, 'Bloxberg_Testnet');
    const securelock = await sectionRegistration(provider, net, 'securelock', ...lookups.securelock);
    assert.equal(securelock.image_ipfs_hash, 'QmA');
    const trustedzone = await sectionRegistration(provider, net, 'trustedzone', ...lookups.summaryTrustedzone);
    assert.deepEqual([trustedzone.image_ipfs_hash, trustedzone.name, trustedzone.session, trustedzone.certified], ['QmTz', 'etny-nodenithy-testnet-pox20', 'tz-session', true]);
    const byIpfs = await sectionRegistration(provider, net, 'trustedzone', 'QmA', null);
    assert.notEqual(byIpfs.image_ipfs_hash, 'QmTz');
    const section = await sectionNetwork(provider, 'BLOXBERG_TESTNET', net);
    assert.deepEqual([section.type, section.chain_id, section.connected], ['testnet_cas', 8995, true]);
  });
});
