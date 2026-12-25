// The one table of the PoX 2.0 networks (networks.js) and every reader of
// it: cas/config.js, buildTarget.js (both build entries), imageRegistry.js
// (both run/image_registry.js), info.js, network.js's unsafeVariant and both
// run.js. The bloxberg testnet's row holds the contracts of its cut, every
// other row none; a twin is its row's chain with -unsafe trustedzones and no
// CAS. A name of no row, a mainnet's among them, is ended by each reader with
// the list of the rows and the 1.x line, and reaches no registry.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const networks = require('../networks.js');
const casConfig = require('../cas/config.js');
const { buildTarget, dockerfileValues } = require('../buildTarget.js');
const { unsafeVariant } = require('../network.js');
const { resolveNetwork } = require('../info.js');
const { renderSecurelockDockerfile } = require('../nodenithy/securelockDockerfile.js');

const ROOT = path.join(__dirname, '..');
const NAMES = [
  'Bloxberg_Testnet', 'Polygon_Amoy_Testnet', 'IoTeX_Testnet', 'Ethereum_Sepolia', 'LitVM_LiteForge',
  'Bloxberg_Testnet_Unsafe', 'LitVM_LiteForge_Unsafe', 'Ethereum_Sepolia_Unsafe', 'Polygon_Amoy_Testnet_Unsafe',
];
const UNLISTED = ['BLOXBERG_MAINNET', 'Polygon_Mainnet', 'Bloxberg Testnet', ' Bloxberg_Testnet', '', undefined];
const ONE_X = 'npm install "@ethernity-cloud/sdk-js@<2"';
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const ADDRESS_FIELDS = ['pox', 'imageRegistry', 'sessionRegistry', 'validatorRegistry', 'stateRegistry'];

test('the table holds the PoX 2.0 testnets and their twins and no mainnet, in the order ecld-init offers them', () => {
  assert.deepEqual(networks.ROWS.map((r) => r.name), NAMES);
  assert.deepEqual(networks.ROWS.map((r) => r.displayName), NAMES.map((n) => n.replace(/_/g, ' ')));
  assert.ok(!networks.ROWS.some((r) => /mainnet/i.test(r.name)));
});

test('the bloxberg testnet holds the contracts of its PoX 2.0', () => {
  assert.deepEqual({ ...BLOXBERG }, {
    name: 'Bloxberg_Testnet',
    displayName: 'Bloxberg Testnet',
    chainId: 8995,
    rpcUrl: 'https://bloxberg.ethernity.cloud',
    runnerNetwork: 'BLOXBERG',
    pox: '0x692De5b4AB4f782a97CCBf795903824710D4DB71',
    imageRegistry: '0xB7542D799ACcC15b9d30254213C5FCB785402EBD',
    sessionRegistry: '0xD072e75294549d4b0b418B72fFe08Edc659896c4',
    rulesForm: 2,
    validatorRegistry: '0xb45C727484870C93Df477f1C6e93F6449f3ad76A',
    stateRegistry: '0x375C4812Da3E13eE62F09bf3B12AB6067DbD238e',
    twinOf: null,
    trustedzones: { Nodenithy: 'etny-nodenithy-testnet-pox20', Pynithy: 'etny-pynithy-testnet-pox20' },
    tag: 'bloxberg_testnet_pox20',
    networkType: 'testnet_cas',
    fees: { eip1559: false, gasPriceGwei: '0.002', maxFeePerGasGwei: '0.002', maxPriorityFeePerGasGwei: '0.0001' },
  });
});

test('every other network holds no contract and no tag', () => {
  for (const row of networks.ROWS.filter((r) => r !== BLOXBERG)) {
    for (const field of ADDRESS_FIELDS) assert.equal(row[field], '', `${row.name} ${field}`);
    assert.equal(row.rulesForm, null, row.name);
    assert.equal(row.tag, null, row.name);
  }
});

test('every network bundles its trustedzone on both roads; a twin\'s names end in -unsafe and no other row\'s do', () => {
  const expected = {
    Bloxberg_Testnet: ['etny-nodenithy-testnet-pox20', 'etny-pynithy-testnet-pox20'],
    Polygon_Amoy_Testnet: ['ecld-nodenithy-amoy-pox20', 'ecld-pynithy-amoy-pox20'],
    IoTeX_Testnet: ['ecld-nodenithy-iotex-testnet-pox20', 'ecld-pynithy-iotex-testnet-pox20'],
    Ethereum_Sepolia: ['ecld-nodenithy-ethereum-sepolia-pox20', 'ecld-pynithy-ethereum-sepolia-pox20'],
    LitVM_LiteForge: ['ecld-nodenithy-litvm-testnet-pox20', 'ecld-pynithy-litvm-testnet-pox20'],
  };
  for (const row of networks.ROWS) {
    const names = [networks.trustedzoneOf(row, 'Nodenithy'), networks.trustedzoneOf(row, 'Pynithy')];
    const own = expected[row.twinOf || row.name];
    assert.deepEqual(names, row.twinOf ? own.map((n) => `${n}-unsafe`) : own, row.name);
    assert.equal(names.every((n) => n.endsWith('-unsafe')), Boolean(row.twinOf), row.name);
  }
  assert.throws(() => networks.trustedzoneOf(BLOXBERG, 'Custom'), /holds no trustedzone of the template Custom/);
});

test('the chain ids and RPCs are the Python SDK\'s rows\', Ethereum Sepolia\'s RPC the one this SDK serves its log ranges from', () => {
  const chains = Object.fromEntries(networks.ROWS.map((r) => [r.name, [r.chainId, r.rpcUrl]]));
  assert.deepEqual(chains.Bloxberg_Testnet, [8995, 'https://bloxberg.ethernity.cloud']);
  assert.deepEqual(chains.Polygon_Amoy_Testnet, [80002, 'https://polygon-amoy-bor-rpc.publicnode.com']);
  assert.deepEqual(chains.IoTeX_Testnet, [4690, 'https://babel-api.testnet.iotex.io']);
  assert.deepEqual(chains.Ethereum_Sepolia, [11155111, 'https://sepolia.gateway.tenderly.co']);
  assert.deepEqual(chains.LitVM_LiteForge, [4441, 'https://rpc.testnet.liteforge.zeeve.net/']);
});

test('the unsafe testnet shares the chain and the fees of its row and has no CAS; only the twins are unsafe', () => {
  for (const row of networks.ROWS) {
    if (!row.twinOf) {
      assert.equal(casConfig.isUnsafeNetwork(row.name), false, row.name);
      assert.equal(row.networkType, 'testnet_cas', row.name);
      continue;
    }
    const of = networks.rowOf(row.twinOf);
    assert.equal(row.chainId, of.chainId, row.name);
    assert.equal(row.rpcUrl, of.rpcUrl, row.name);
    assert.equal(row.fees, of.fees, row.name);
    assert.equal(row.networkType, 'testnet', row.name);
    assert.equal(casConfig.casProvisioned(row), false, row.name);
    assert.equal(casConfig.isUnsafeNetwork(row.name), true, row.name);
  }
  assert.equal(casConfig.casProvisioned(BLOXBERG), true);
  for (const row of networks.ROWS.filter((r) => !r.twinOf && r !== BLOXBERG)) assert.equal(casConfig.casProvisioned(row), false, row.name);
});

test('an unsafe network names the CAS-attested one beside it', () => {
  assert.deepEqual({ ...casConfig.UNSAFE_NETWORKS }, {
    Bloxberg_Testnet_Unsafe: 'Bloxberg_Testnet',
    LitVM_LiteForge_Unsafe: 'LitVM_LiteForge',
    Ethereum_Sepolia_Unsafe: 'Ethereum_Sepolia',
    Polygon_Amoy_Testnet_Unsafe: 'Polygon_Amoy_Testnet',
  });
  assert.equal(unsafeVariant('BLOXBERG_TESTNET'), 'Bloxberg_Testnet_Unsafe');
  assert.equal(unsafeVariant('litvm liteforge'), 'LitVM_LiteForge_Unsafe');
  assert.equal(unsafeVariant('Ethereum_Sepolia_Unsafe'), 'Ethereum_Sepolia_Unsafe');
  assert.equal(unsafeVariant('IoTeX_Testnet'), null);
  assert.equal(unsafeVariant('Bloxberg_Mainnet'), null);
});

test('the securelock is registered as <project>-unsafe on a twin, and the two variants never share a session name', () => {
  assert.equal(casConfig.nameOnNetwork('demo', 'Bloxberg_Testnet_Unsafe'), 'demo-unsafe');
  assert.equal(casConfig.nameOnNetwork('demo-unsafe', 'BLOXBERG_TESTNET_UNSAFE'), 'demo-unsafe');
  assert.equal(casConfig.nameOnNetwork('demo', 'Bloxberg_Testnet'), 'demo');
  assert.equal(casConfig.sessionTag('Bloxberg_Testnet'), 'testnet');
  assert.equal(casConfig.sessionTag('Bloxberg_Testnet_Unsafe'), 'testnet_unsafe');
});

test('a name is read without regard to its case; a name of no row is refused with the rows and the 1.x line', () => {
  for (const name of NAMES) {
    for (const spelled of [name, name.toUpperCase(), name.toLowerCase()]) assert.equal(networks.rowOf(spelled).name, name, spelled);
  }
  assert.equal(networks.ONE_X_PACKAGE, ONE_X);
  for (const name of UNLISTED) {
    assert.equal(networks.rowOf(name), null, String(name));
    const why = networks.unknownNetwork(name);
    assert.equal(why, `'${name === undefined ? '' : name}' is not a network of this release, which builds for the PoX 2.0 networks ${NAMES.join(', ')} alone. `
      + `A project of another network is built and published with the 1.x package: ${ONE_X}`);
    assert.throws(() => networks.requireRow(name), { message: why });
  }
});

test('info.js resolves every row, in capitals too, and ends a name of no row with one sentence', () => {
  for (const name of NAMES) {
    const { net } = resolveNetwork(name.toUpperCase());
    const row = networks.rowOf(name);
    assert.deepEqual([net.chainId, net.rpc, net.protocol, net.imageRegistry, net.esr],
      [row.chainId, row.rpcUrl, row.pox, row.imageRegistry, row.stateRegistry], name);
  }
  for (const name of ['BLOXBERG_MAINNET', 'Polygon_Mainnet']) {
    assert.throws(() => resolveNetwork(name), { message: networks.unknownNetwork(name.toUpperCase()) });
  }
});

test('a build takes the cut\'s row whole: its trustedzone, tag, chain, contracts, network type and, with saved state on, its state registry', () => {
  const nodenithy = buildTarget({ BLOCKCHAIN_NETWORK: 'BLOXBERG_TESTNET' }, 'Nodenithy');
  assert.equal(nodenithy.trustedzone, 'etny-nodenithy-testnet-pox20');
  assert.equal(nodenithy.reference, 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-nodenithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20');
  assert.equal(nodenithy.stateRegistry, '');
  assert.equal(buildTarget({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet' }, 'Pynithy').reference,
    'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-pynithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20');
  const flags = ['--max-old-space-size=512'];
  const values = (env) => dockerfileValues(buildTarget(env, 'Nodenithy'), { enclaveName: 'demo_SECURELOCK_V3_testnet_2', memory: '1024M', nodeFlags: flags });
  assert.deepEqual(values({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet' }), {
    enclaveName: 'demo_SECURELOCK_V3_testnet_2', networkType: 'testnet_cas', trustedZoneImage: 'etny-nodenithy-testnet-pox20', bucket: 'etny-nodenithy-testnet-pox20-v3',
    smartContractAddress: BLOXBERG.pox, imageRegistryAddress: BLOXBERG.imageRegistry, rpcUrl: BLOXBERG.rpcUrl, chainId: 8995,
    validatorRegistryAddress: BLOXBERG.validatorRegistry, esrEnvBlock: '', memory: '1024M', nodeFlags: flags, production: true,
  });
  for (const env of [{ ESR_ENABLED: 'true' }, { ESR_ENABLED: 'YES', ESR_CONTRACT_ADDRESS: BLOXBERG.stateRegistry.toLowerCase() }]) {
    assert.equal(values({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet', ...env }).esrEnvBlock, `ENV ESR_CONTRACT_ADDRESS=${BLOXBERG.stateRegistry}`);
  }
  const template = fs.readFileSync(path.join(ROOT, 'nodenithy', 'build', 'securelock', 'Dockerfile.tmpl'), 'utf8');
  const dockerfile = renderSecurelockDockerfile(template, values({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet', ESR_ENABLED: '1' }));
  for (const line of ['ENV NETWORK_TYPE=testnet_cas', 'ENV BUCKET_NAME=etny-nodenithy-testnet-pox20-v3',
    `ENV SMART_CONTRACT_ADDRESS=${BLOXBERG.pox}`, `ENV IMAGE_REGISTRY_ADDRESS=${BLOXBERG.imageRegistry}`,
    'ENV RPC_URL=https://bloxberg.ethernity.cloud', 'ENV CHAIN_ID=8995', `ENV VALIDATOR_REGISTRY_ADDRESS=${BLOXBERG.validatorRegistry}`,
    `ENV ESR_CONTRACT_ADDRESS=${BLOXBERG.stateRegistry}`]) {
    assert.ok(dockerfile.split('\n').includes(line), line);
  }
  assert.match(dockerfile, /scone-signer sign [^\n]* --production \/usr\/local\/bin\/node/);
});

test('a configured other state registry, one that is no address, and a row with none end the build in the Python SDK\'s sentences', () => {
  const other = '0x' + 'ab'.repeat(20);
  assert.deepEqual(refusalOf({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet', ESR_ENABLED: 'true', ESR_CONTRACT_ADDRESS: other }), [
    `ERROR: ESR is enabled with the registry ${other}, and the state registry of`,
    `       Bloxberg_Testnet's PoX 2.0 is ${BLOXBERG.stateRegistry}, the one its trustedzone and its members`,
    '       read an order\'s state from. Set ECLD_ESR_CONTRACT to it, or leave',
    '       .env ESR_CONTRACT_ADDRESS empty.',
  ]);
  assert.deepEqual(refusalOf({ BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet', ESR_ENABLED: 'true', ESR_CONTRACT_ADDRESS: '0x1234' }), [
    'ERROR: ESR is enabled but the ESR contract_address is not a valid address (got \'0x1234\').',
    '       Set it with ecld-init (ESR step), ECLD_ESR_CONTRACT, or',
    '       .env ESR_CONTRACT_ADDRESS',
  ]);
  assert.deepEqual(refusalOf({ BLOCKCHAIN_NETWORK: 'IoTeX_Testnet', ESR_ENABLED: 'true' }), [
    'ERROR: ESR is enabled but no ESR registry is deployed on IoTeX_Testnet.',
    '       The enclave is sealed: an empty address bakes in and every task',
    '       fails at runtime after gas is spent. Build for a network',
    '       that has one.',
  ]);
  assert.deepEqual(refusalOf({ BLOCKCHAIN_NETWORK: 'IoTeX_Testnet' }), [
    'ERROR: no trustedzone of IoTeX Testnet is published in the SDK registry;',
    '       a securelock is built for a network once its trustedzone is.',
  ]);
  for (const name of ['BLOXBERG_MAINNET', 'Polygon_Mainnet']) {
    assert.deepEqual(refusalOf({ BLOCKCHAIN_NETWORK: name }), [`ERROR: ${networks.unknownNetwork(name)}`]);
  }
});

// The lines a build of `env` is refused with.
function refusalOf(env) {
  try {
    buildTarget(env, 'Nodenithy');
  } catch (e) {
    return e.lines;
  }
  return null;
}

// A command of the package run in a scratch project whose .env is `envFile`,
// with a PATH that holds no program: its status and its two outputs.
function command(t, file, args, envFile, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-networks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), envFile);
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), 'module.exports = {};\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|blockchain_network|esr_.*|ecld_.*|private_key)$/i.test(k)));
  const run = spawnSync(process.execPath, [path.join(ROOT, file), ...args], { cwd: dir, env: { ...env, PATH: dir, ...extra }, encoding: 'utf8', input: '' });
  return { status: run.status, out: run.stdout, err: run.stderr, dir };
}

for (const entry of ['nodenithy/build.mjs', 'pynithy/build.mjs']) {
  test(`${entry} ends a name of no row and a row whose trustedzone is not published with one sentence, before anything is copied`, (t) => {
    for (const [name, lines] of [
      ['BLOXBERG_MAINNET', [`ERROR: ${networks.unknownNetwork('BLOXBERG_MAINNET')}`]],
      ['IoTeX_Testnet', ['ERROR: no trustedzone of IoTeX Testnet is published in the SDK registry;', '       a securelock is built for a network once its trustedzone is.']],
    ]) {
      const r = command(t, entry, [], `BLOCKCHAIN_NETWORK=${name}\nPROJECT_NAME=demo\nVERSION=2\n`);
      assert.equal(r.status, 1, r.err);
      assert.deepEqual(r.err.split(/\r?\n/).filter(Boolean), lines);
      assert.ok(!fs.existsSync(path.join(r.dir, 'node_modules')), `${entry} copied something`);
      assert.equal(fs.readFileSync(path.join(r.dir, '.env'), 'utf8'), `BLOCKCHAIN_NETWORK=${name}\nPROJECT_NAME=demo\nVERSION=2\n`);
    }
  });
}

for (const runner of ['nodenithy/run.js', 'pynithy/run.js']) {
  test(`${runner} ends a name of no row with one sentence before anything is started`, (t) => {
    const r = command(t, runner, [], 'BLOCKCHAIN_NETWORK=BLOXBERG_MAINNET\nPROJECT_NAME=demo\n');
    assert.equal(r.status, 1, r.err);
    assert.equal(r.err.trim(), `Error: ${networks.unknownNetwork('BLOXBERG_MAINNET')}`);
  });
}

for (const copy of ['nodenithy', 'pynithy']) {
  test(`${copy}/run/image_registry.js: IoTeX_Testnet and BLOXBERG_MAINNET reach no registry`, (t) => {
    const iotex = command(t, `${copy}/run/image_registry.js`, ['IoTeX_Testnet', 'demo', 'v3'], 'PROJECT_NAME=demo\n');
    assert.equal(iotex.status, 1);
    assert.equal(iotex.err.trim(), 'ERROR: This release holds no PoX 2.0 contract of IoTeX Testnet.');
    const mainnet = command(t, `${copy}/run/image_registry.js`, ['BLOXBERG_MAINNET', 'demo', 'v3'], 'PROJECT_NAME=demo\n');
    assert.equal(mainnet.status, 1);
    assert.equal(mainnet.err.trim(), `ERROR: ${networks.unknownNetwork('BLOXBERG_MAINNET')}`);
    assert.doesNotMatch(iotex.err + mainnet.err, /imageRegistryAddress/);
  });
}

test('both run/image_registry.js copies are one file over imageRegistry.js', () => {
  const a = fs.readFileSync(path.join(ROOT, 'nodenithy', 'run', 'image_registry.js'), 'utf8');
  assert.equal(fs.readFileSync(path.join(ROOT, 'pynithy', 'run', 'image_registry.js'), 'utf8'), a);
  assert.match(a, /require\('\.\.\/\.\.\/imageRegistry\.js'\)\.main\(process\.argv\.slice\(2\), process\.env\);/);
});

test('the readers hold no table of their own: no address, no trustedzone name and no mainnet branch outside networks.js', () => {
  const ADDRESS = /0x[0-9a-fA-F]{40}/;
  for (const file of ['nodenithy/build.mjs', 'pynithy/build.mjs', 'cas/config.js', 'init.js', 'imageRegistry.js',
    'nodenithy/run/image_registry.js', 'info.js', 'nodenithy/run.js', 'pynithy/run.js', 'buildTarget.js', 'poxCheck.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.doesNotMatch(text, ADDRESS, file);
    assert.doesNotMatch(text, /'(etny|ecld)-(nodenithy|pynithy)-[a-z-]*'/, file);
    assert.doesNotMatch(text, /isMainnet|Bloxberg_Mainnet|Polygon_Mainnet|includes\("(Bloxberg|Polygon|LitVM|Sepolia)"\)/, file);
  }
});
