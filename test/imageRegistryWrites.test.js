// image_registry.js, both copies: every registry write ecld-publish makes
// (registerImage, setImageCert, addImage of registerSecureLockImage,
// changeImageRewardAddress) goes through write(), which simulates the call,
// then sends it with the node's gas estimate plus 30%, on Polygon also with
// the pending nonce and the node's gas price plus 10%; no write carries a
// gas limit or gas price of its own. The script's declarations and its
// ImageRegistry class are evaluated from its text, without its command-line
// entry, with ethers' Contract, JsonRpcProvider and Wallet replaced by fakes
// that record each call.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const SCRIPTS = ['nodenithy/run/image_registry.js', 'pynithy/run/image_registry.js'];
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDRESS = new ethers.Wallet(KEY).address;
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const HASH = 'QmImage';
const ESTIMATE = 100000;
const GAS_PRICE = 30000000000;
const REMOVED = ['addTrustedZoneCert', 'validateSecureLockImageCert', 'addSecureLockAndValidateImageCert'];

// The ImageRegistry of `script` for BLOCKCHAIN_NETWORK `network` on a fake
// chain: `chain` answers the registry's reads by method name, may name a
// method whose simulation the registry refuses (refuse) and gives the status
// of every mined transaction (status, 1 when unset). `calls` records the
// simulations, the estimates, the sends and the nonce reads in order.
function load(script, network, chain = {}) {
  const calls = [];
  const provider = {
    getTransactionCount: async (address, tag) => {
      calls.push(['getTransactionCount', address, tag]);
      return 7;
    },
    getGasPrice: async () => ethers.BigNumber.from(GAS_PRICE),
    waitForTransaction: async () => ({ status: chain.status === undefined ? 1 : chain.status }),
  };
  const recorder = (kind, result) => new Proxy({}, {
    get: (target, method) => async (...args) => {
      calls.push([kind, method, args]);
      return result(method);
    },
  });
  class Contract {
    constructor(address, abi) {
      this.address = address;
      this.provider = provider;
      this.interface = new ethers.utils.Interface(abi);
      this.callStatic = recorder('callStatic', (method) => {
        if (chain.refuse === method) throw new Error('call revert exception');
      });
      this.estimateGas = recorder('estimateGas', () => ethers.BigNumber.from(ESTIMATE));
      return new Proxy(this, {
        get: (target, method) => {
          if (typeof method !== 'string' || method in target) return target[method];
          if (chain[method]) return async (...args) => chain[method](...args);
          return async (...args) => {
            calls.push(['send', method, args]);
            return { hash: `0x${calls.length}` };
          };
        },
      });
    }
  }
  class Wallet {
    constructor(key) {
      this.address = new ethers.Wallet(key).address;
    }
  }
  const fakeEthers = {
    BigNumber: ethers.BigNumber,
    constants: ethers.constants,
    utils: ethers.utils,
    Contract,
    Wallet,
    providers: { JsonRpcProvider: function JsonRpcProvider() { return provider; } },
  };
  const modules = {
    ethers: { ethers: fakeEthers },
    web3: {},
    dotenv: { config() {} },
    '../../revert.js': require('../revert.js'),
    '../../registrySeeding.js': require('../registrySeeding.js'),
    '../../registryEpc.js': require('../registryEpc.js'),
    fs,
    path,
  };
  const text = fs.readFileSync(path.join(ROOT, script), 'utf8');
  const entry = text.lastIndexOf('(async () => {');
  assert.ok(entry > 0, `${script} has no command-line entry`);
  const ImageRegistry = new Function('require', 'process', '__dirname', `${text.slice(0, entry)}\nreturn ImageRegistry;`)(
    (name) => modules[name],
    { env: { PRIVATE_KEY: KEY, BLOCKCHAIN_NETWORK: network } },
    path.join(ROOT, path.dirname(script)),
  );
  const registry = new ImageRegistry();
  assert.ok(registry.imageRegistryContract, `${script}: the registry contract was not made`);
  return { registry, calls };
}

// The calls of `calls` that reach the chain for a write: its simulation, its
// estimate and its send, with the send's overrides as plain numbers.
function writes(calls) {
  return calls.filter(([kind]) => kind !== 'getTransactionCount').map(([kind, method, args]) => {
    if (kind !== 'send') return [kind, method, args];
    const overrides = args[args.length - 1];
    const plain = Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, ethers.BigNumber.isBigNumber(v) ? v.toNumber() : v]));
    return [kind, method, [...args.slice(0, -1), plain]];
  });
}

// The estimate plus 30%.
const WITH_ESTIMATE = { gasLimit: 130000 };

test('image_registry.js has no write of a fixed gas limit or gas price', () => {
  for (const script of SCRIPTS) {
    const text = fs.readFileSync(path.join(ROOT, script), 'utf8');
    assert.doesNotMatch(text, /\bGAS\b|\bGAS_PRICE\b|\bgas\s*:|\bgasPrice\s*:/, script);
    const { registry } = load(script, 'Bloxberg_Testnet');
    for (const method of REMOVED) assert.equal(registry[method], undefined, `${script} ${method}`);
  }
});

test('the securelock with its certificate (addImage, V1 registry) is simulated, then sent with the estimate plus 30%', async () => {
  for (const script of SCRIPTS) {
    const { registry, calls } = load(script, 'Bloxberg_Mainnet');
    await registry.addSecureLockImageCert('CERT', HASH, 'demo', 'v3', 'QmCompose', 'session', '0');
    const args = [HASH, 'CERT', 'v3', 'demo', 'QmCompose', 'session', '0'];
    assert.deepEqual(writes(calls), [
      ['callStatic', 'addImage', args],
      ['estimateGas', 'addImage', args],
      ['send', 'addImage', [...args, WITH_ESTIMATE]],
    ], script);
  }
});

test('on Polygon a write also carries the pending nonce and the node gas price plus 10%', async () => {
  for (const script of SCRIPTS) {
    const { registry, calls } = load(script, 'Polygon_Amoy_Testnet', {
      imageDetails: async () => ({ owner: ethers.constants.AddressZero }),
      imageNameOwner: async () => ethers.constants.AddressZero,
    });
    assert.equal(await registry.registerImage(HASH, 'demo', 'QmCompose', 'session', '5', '/ip4/127.0.0.1/tcp/4001'), true);
    const args = [HASH, 'v3', 'demo', 'QmCompose', 'session', 5, '/ip4/127.0.0.1/tcp/4001'];
    assert.deepEqual(writes(calls), [
      ['callStatic', 'registerImage', args],
      ['estimateGas', 'registerImage', args],
      ['send', 'registerImage', [...args, { ...WITH_ESTIMATE, nonce: 7, gasPrice: 33000000000 }]],
    ], script);
    assert.deepEqual(calls.filter(([kind]) => kind === 'getTransactionCount'), [['getTransactionCount', ADDRESS, 'pending']], script);
  }
});

test('the certificate of a registered image and the reward address are written the same way', async () => {
  for (const script of SCRIPTS) {
    const { registry, calls } = load(script, 'Bloxberg_Testnet', {
      imageDetails: async () => ({ owner: ADDRESS, certPublicKey: '' }),
      getRewardAddress: async () => ADDRESS,
    });
    assert.equal(await registry.setImageCert(HASH, 'CERT', 0), true);
    await registry.setRewardAddress(HASH, OTHER);
    assert.deepEqual(writes(calls), [
      ['callStatic', 'setImageCert', [HASH, 'CERT']],
      ['estimateGas', 'setImageCert', [HASH, 'CERT']],
      ['send', 'setImageCert', [HASH, 'CERT', WITH_ESTIMATE]],
      ['callStatic', 'changeImageRewardAddress', [HASH, OTHER]],
      ['estimateGas', 'changeImageRewardAddress', [HASH, OTHER]],
      ['send', 'changeImageRewardAddress', [HASH, OTHER, WITH_ESTIMATE]],
    ], script);
  }
});

test('a write the registry refuses is not sent, and one that reverts throws', async () => {
  for (const script of SCRIPTS) {
    const refused = load(script, 'Bloxberg_Mainnet', { refuse: 'addImage' });
    await assert.rejects(refused.registry.addSecureLockImageCert('CERT', HASH, 'demo', 'v3', 'QmCompose', 'session', '0'),
      /^Error: the image registry refuses addImage: call revert exception$/);
    assert.deepEqual(refused.calls.map(([kind, method]) => [kind, method]), [['callStatic', 'addImage']], script);
    const reverted = load(script, 'Bloxberg_Mainnet', { status: 0 });
    await assert.rejects(reverted.registry.addSecureLockImageCert('CERT', HASH, 'demo', 'v3', 'QmCompose', 'session', '0'),
      /^Error: addImage reverted \(0x3\)$/);
  }
});
