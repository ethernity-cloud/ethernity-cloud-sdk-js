// imageRegistry.js, the actions both run/image_registry.js copies run: every
// registry write ecld-publish makes (registerImage, setImageCert,
// changeImageRewardAddress) goes through write(), which simulates the call,
// then sends it with the node's gas estimate plus 30%; a call the registry
// refuses is not sent, and a send that reverts throws. Over the stand-in
// chain (standin_chain.js) on the bloxberg testnet's row.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ethers } = require('ethers');
const { cutState, install } = require('./helpers/standin_chain.js');
const networks = require('../networks.js');
const { ImageRegistry } = require('../imageRegistry.js');

const ROW = networks.rowOf('Bloxberg_Testnet');
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDRESS = new ethers.Wallet(KEY).address;
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HASH = 'QmImage';
const CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-registry-writes-'));
const CHAIN = path.join(dir, 'chain.json');
install(ethers, CHAIN);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// A chain of the cut's row where `change` was made to its state.
function chain(change = () => {}) {
  const state = cutState({ [ADDRESS]: 10n ** 18n });
  change(state, state.registries[ROW.imageRegistry.toLowerCase()]);
  fs.writeFileSync(CHAIN, JSON.stringify(state));
}
const state = () => JSON.parse(fs.readFileSync(CHAIN, 'utf8'));

test('a registration, the certificate and the reward address are simulated, estimated and sent with the estimate plus 30%', async () => {
  chain();
  const registry = new ImageRegistry(ROW, KEY);
  assert.equal(await registry.registerImage(HASH, 'demo', 'QmCompose', 'demo_SECURELOCK_V3_testnet_2', '5', '/p2p/QmPeer'), true);
  assert.equal(await registry.setImageCert(HASH, CERT, 0), true);
  await registry.setRewardAddress(HASH, OTHER);
  const s = state();
  assert.deepEqual(s.sent.map((t) => [t.method, t.status, t.args]), [
    ['registerImage', 1, [HASH, 'v3', 'demo', 'QmCompose', 'demo_SECURELOCK_V3_testnet_2', 5, '/p2p/QmPeer']],
    ['setImageCert', 1, [HASH, CERT]],
    ['changeImageRewardAddress', 1, [HASH, OTHER]],
  ]);
  assert.deepEqual(s.reads.filter((m) => ['registerImage', 'setImageCert', 'changeImageRewardAddress'].includes(m)),
    ['registerImage', 'registerImage', 'setImageCert', 'setImageCert', 'changeImageRewardAddress', 'changeImageRewardAddress']);
  const image = s.registries[ROW.imageRegistry.toLowerCase()].images[HASH];
  assert.deepEqual([image.owner, image.fee, image.cert, image.rewardAddress], [ADDRESS, 5, CERT, OTHER]);
});

test('a hash this wallet registered with the same name, compose and session is left as it is; another is refused', async () => {
  chain();
  const registry = new ImageRegistry(ROW, KEY);
  await registry.registerImage(HASH, 'demo', 'QmCompose', 'session', '0', '');
  assert.equal(await registry.registerImage(HASH, 'demo', 'QmCompose', 'session', '0', ''), false);
  await assert.rejects(registry.registerImage(HASH, 'demo', 'QmOther', 'session', '0', ''),
    { message: `${HASH} is registered with compose QmCompose, and this publish has compose QmOther; run ecld-build to publish a new version` });
  assert.equal(state().sent.length, 1);
});

test('a name another wallet owns is refused before anything is sent', async () => {
  chain((s, registry) => { registry.nameOwners.demo = OTHER; });
  await assert.rejects(new ImageRegistry(ROW, KEY).registerImage(HASH, 'demo', 'QmCompose', 'session', '0', ''),
    { message: `the image name demo belongs to ${OTHER}; publish under another PROJECT_NAME` });
  assert.deepEqual(state().sent, []);
});

test('a send mined with status 0 throws, naming the method and the transaction', async () => {
  chain((s) => { s.revertSends = ['registerImage']; });
  await assert.rejects(new ImageRegistry(ROW, KEY).registerImage(HASH, 'demo', 'QmCompose', 'session', '0', ''),
    /^Error: (registerImage reverted \(0x[0-9a-f]{64}\)|transaction failed)/);
  assert.deepEqual(state().sent.map((t) => [t.method, t.status]), [['registerImage', 0]]);
});

test('a write the registry refuses is not sent, with the registry\'s reason', async () => {
  chain((s, registry) => { registry.maximumFee = 15; });
  await assert.rejects(new ImageRegistry(ROW, KEY).registerImage(HASH, 'demo', 'QmCompose', 'session', '16', ''),
    { message: 'the image registry refuses registerImage: Fee above maximum' });
  assert.deepEqual(state().sent, []);
});
