// The unsafe networks of the PoX 1.0 testnet networks,
// Bloxberg_Testnet_Pox10_Unsafe and Polygon_Amoy_Pox10_Unsafe: the chain, PoX,
// token and V1 image registry of Bloxberg_Testnet_Pox10 and
// Polygon_Amoy_Pox10, for hardware SGX platforms the CAS cannot attest. A
// dApp is built for one as for any unsafe network (debug-signed, the enclave
// network type "testnet", its certificate signed by itself from its
// measurement, no LAS), published as <project>-unsafe on the PoX 1.0
// network's V1 registry with no session anywhere, and run by the runner's
// -unsafe type of the PoX 1.0 network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import EthernityCloudRunner from '@ethernity-cloud/runner';
import * as runnerEnums from '@ethernity-cloud/runner/enums.js';
import casConfig from '../cas/config.js';
import network from '../network.js';
import init from '../init.js';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

// The rows of a build script's ECRunner table, by trustedzone image.
const ROW = /^\s*'([a-z0-9-]+)':\s*\['(0x[0-9a-fA-F]{40})',\s*'(0x[0-9a-fA-F]{40})',\s*'([^']+)',\s*(\d+)\]/;
const buildRows = (file) => Object.fromEntries(read(file).split(/\r?\n/).map((line) => line.match(ROW)).filter(Boolean)
  .map(([, name, pox, registry, rpc, chainId]) => [name, { pox, registry, rpc, chainId: Number(chainId) }]));

// The entries of a build script's trustedZoneNetByBlockchain map.
const buildTags = (file) => {
  const text = read(file);
  const from = text.indexOf('const trustedZoneNetByBlockchain = {');
  const body = text.slice(from, text.indexOf('};', from));
  return Object.fromEntries([...body.matchAll(/^\s*([A-Za-z0-9_]+): '([a-z0-9_]+)',$/gm)].map(([, name, tag]) => [name, tag]));
};

// Each unsafe network with its PoX 1.0 network, ecld-init's option, the
// runner's key and the PoX 1.0 network's contracts.
const NETWORKS = [
  {
    name: 'Bloxberg_Testnet_Pox10_Unsafe', sibling: 'Bloxberg_Testnet_Pox10', option: 'Bloxberg Testnet Pox10 Unsafe',
    key: 'BLOXBERG', type: 'TESTNET_POX10_UNSAFE', word: 'bloxberg_testnet_pox10', chainId: 8995, rpc: 'https://bloxberg.ethernity.cloud',
    images: { Nodenithy: 'etny-nodenithy-testnet-pox10-unsafe', Pynithy: 'etny-pynithy-testnet-pox10-unsafe' },
    pox: '0x69A7bEB5Da2d3dA711d52E491D71e51296b08745', token: '0x69A7bEB5Da2d3dA711d52E491D71e51296b08745',
    registry: '0x7dBC1b591cc3b7136D863bc7430C6Db50E929665'
  },
  {
    name: 'Polygon_Amoy_Pox10_Unsafe', sibling: 'Polygon_Amoy_Pox10', option: 'Polygon Amoy Pox10 Unsafe',
    key: 'POLYGON', type: 'AMOY_POX10_UNSAFE', word: 'polygon_amoy_pox10', chainId: 80002, rpc: 'https://polygon-amoy-bor-rpc.publicnode.com',
    images: { Nodenithy: 'ecld-nodenithy-amoy-pox10-unsafe', Pynithy: 'ecld-pynithy-amoy-pox10-unsafe' },
    pox: '0x9Aad82557c84c11C4031382d8Bf2cacF8f256a02', token: '0x9927809B61122B2af3f3b3A3303875e0687b8eE3',
    registry: '0xa2EE2a9118d0011AF05a6196c862D37d8c29F8eC'
  }
];

// The runner of `blockchainNetwork` as ecld-run and the Hello World template
// build it, on a wallet of `chainId`, its events discarded.
const runnerFor = async (blockchainNetwork, chainId) => {
  const { network: found } = network.networkFor(runnerEnums, blockchainNetwork);
  const provider = { getNetwork: async () => ({ chainId: BigInt(chainId) }) };
  const runner = new EthernityCloudRunner(found.address, { provider }, found.chainId);
  runner.dispatchECEvent = () => {};
  if (found.unsafe) await runner.setNetwork(...found.unsafe);
  if (found.pox10) await runner.setNetwork(...found.pox10);
  await runner.resolveNetworkContext();
  return runner;
};

test('ecld-init offers both and writes each one\'s -unsafe trustedzone; the name is the PoX 1.0 network\'s unsafe variant', () => {
  for (const { name, sibling, option, images } of NETWORKS) {
    assert.ok(init.NETWORK_OPTIONS.includes(option), option);
    assert.equal(option.replace(/ /g, '_'), name);
    for (const [serviceType, image] of Object.entries(images)) {
      assert.equal(init.trustedZoneImageFor(option, serviceType), image, `${option} ${serviceType}`);
    }
    for (const spelled of [name, name.toUpperCase(), name.toLowerCase()]) {
      assert.equal(casConfig.isUnsafeNetwork(spelled), true, spelled);
      assert.equal(casConfig.unsafeSibling(spelled), sibling, spelled);
      assert.equal(casConfig.isPox10TestnetNetwork(spelled), false, spelled);
      assert.equal(casConfig.isScontainCasNetwork(spelled), false, spelled);
      assert.equal(casConfig.isMainnetNetwork(spelled), false, spelled);
    }
    assert.equal(network.unsafeVariant(sibling), name);
    assert.equal(network.unsafeVariant(sibling.toUpperCase()), name);
    assert.equal(casConfig.isPox10TestnetNetwork(sibling), true);
  }
});

test('the build bakes the PoX 1.0 network\'s contracts, signs debug with the enclave network type "testnet", bundles the -unsafe trustedzone and no LAS', () => {
  for (const file of ['../nodenithy/build.mjs', '../pynithy/build.mjs']) {
    const rows = buildRows(file);
    const tags = buildTags(file);
    for (const { name, sibling, images, pox, registry, rpc, chainId, key } of NETWORKS) {
      // The SDK registry tag of the trustedzone the etny-{nodenithy,pynithy}
      // CI pushes: the network's key in v3/networks.yaml (branch pox-1.0).
      assert.equal(tags[name], name.toLowerCase(), `${file} ${name}`);
      for (const [serviceType, image] of Object.entries(images)) {
        const siblingImage = init.trustedZoneImageFor(sibling.replace(/_/g, ' '), serviceType);
        assert.equal(image, `${siblingImage}-unsafe`);
        assert.deepEqual(rows[image], rows[siblingImage], `${file} ${image}`);
        assert.deepEqual(rows[image], { pox, registry, rpc, chainId }, `${file} ${image}`);
        assert.equal(pox, runnerEnums.ECPox10TestnetConfig[key].protocolAddress);
        assert.equal(registry, runnerEnums.ECPox10TestnetConfig[key].imageRegistry[serviceType.toUpperCase()]);
        // No CAS provisions the securelock: signed without --production and
        // baked with no ValidatorRegistry, so it signs its own certificate.
        assert.equal(casConfig.casProvisioned(image, casConfig.isScontainCasNetwork(name)), false, image);
        assert.equal(casConfig.VALIDATOR_REGISTRY[image], undefined, image);
        assert.equal(casConfig.SESSION_REGISTRY[image], undefined, image);
        // The build's gate: an -unsafe network runs an -unsafe trustedzone.
        assert.equal(casConfig.isUnsafeNetwork(name), image.endsWith('-unsafe'));
      }
    }
    const build = read(file);
    assert.match(build, /scontainCas \? 'mainnet' : 'testnet'/, file);
    assert.match(build, /if \(!unsafe\) \{[^}]*etny-las/, file);
  }
  // The securelock self-signs on a build of type "testnet" without a registry.
  const securelock = read('../nodenithy/build/securelock/src/securelock.js.tmpl');
  assert.match(securelock, /return NETWORK_TYPE === "mainnet" \|\| \(registry !== '' && !registry\.startsWith\('__'\)\);/);
});

test('the publish registers <project>-unsafe with no session, and its composes name no CAS and no LAS', () => {
  for (const { name, word, images } of NETWORKS) {
    assert.equal(casConfig.nameOnNetwork('demo', name), 'demo-unsafe');
    assert.equal(casConfig.nameOnNetwork('demo-unsafe', name), 'demo-unsafe');
    // The session tag differs from the PoX 1.0 network's and from every other
    // network's, so the variants never share ENCLAVE_NAME_SECURELOCK.
    assert.equal(casConfig.sessionTag(name), `${word}_unsafe`);
    assert.equal(casConfig.sessionTag(name.toUpperCase()), `${word}_unsafe`);
    const others = init.NETWORK_OPTIONS.map((option) => option.replace(/ /g, '_')).filter((other) => other !== name);
    assert.ok(!others.map((other) => casConfig.sessionTag(other)).includes(`${word}_unsafe`), name);
    assert.equal(`demo-SECURELOCK-V3-${casConfig.sessionTag(name)}-v3`.replace(/\//g, '_').replace(/-/g, '_'),
      `demo_SECURELOCK_V3_${word}_unsafe_v3`);
    // The decisions nodenithy/run.js and pynithy/run.js make from cas/config.js.
    const scontainCas = casConfig.isScontainCasNetwork(name);
    for (const image of Object.values(images)) {
      const cas = casConfig.casProvisioned(image, scontainCas);
      assert.equal(cas, false, image);
      assert.equal(!scontainCas && cas, false, image);
    }
    assert.equal(casConfig.isPox10TestnetNetwork(name), false);
    for (const kind of ['nodenithy', 'pynithy']) {
      for (const file of ['docker-compose.yml.tmpl', 'docker-compose-final.yml.tmpl']) {
        // The rendered compose without its comment lines.
        const rendered = casConfig.renderCompose(read(`../${kind}/run/${file}`), false, true)
          .split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
        assert.doesNotMatch(rendered, /SCONE_CAS_ADDR|SCONE_LAS_ADDR|SCONE_CONFIG_ID|__ENCLAVE_NAME_/, `${kind} ${file}`);
        assert.doesNotMatch(rendered, /^\s+las:/m, `${kind} ${file}`);
        assert.doesNotMatch(rendered, /__(CAS|NO_CAS|SAFE)_ONLY__/, `${kind} ${file}`);
        assert.match(rendered, /etny-securelock/, `${kind} ${file}`);
        // The PoX 1.0 network's compose keeps the CAS and the LAS.
        const pox10 = casConfig.renderCompose(read(`../${kind}/run/${file}`), true, false);
        assert.match(pox10, /SCONE_CAS_ADDR=scone-cas\.cf/, `${kind} ${file}`);
        assert.match(pox10, /^\s+las:/m, `${kind} ${file}`);
      }
    }
  }
  // Both publish scripts take the session, the CAS and the trustedzone
  // session only where a CAS provisions the securelock or the network is a
  // PoX 1.0 one, and register a V1 registry's image with addImage.
  for (const kind of ['nodenithy', 'pynithy']) {
    const run = read(`../${kind}/run.js`);
    assert.match(run, /const unsafe = casConfig\.isUnsafeNetwork\(process\.env\.BLOCKCHAIN_NETWORK\);/, kind);
    assert.match(run, /const securelock = casConfig\.nameOnNetwork\(process\.env\.PROJECT_NAME, process\.env\.BLOCKCHAIN_NETWORK\);/, kind);
    assert.match(run, /casConfig\.renderCompose\(fs\.readFileSync\(template, 'utf8'\), cas, unsafe\)/, kind);
    assert.match(run, /if \(!cas\) \{\s+console\.log\(`\\t✔ {2}\$\{process\.env\.BLOCKCHAIN_NETWORK\}: no CAS session; the securelock self-signs from MR_ENCLAVE`\);/, kind);
    assert.match(run, /"\$\{securelock\}" "\$\{process\.env\.VERSION\}" "registerSecureLockImage"/, kind);
  }
});

test('image_registry.js binds the V1 image registry of the PoX 1.0 network, whose addImage takes the securelock with its certificate', () => {
  const text = read('../nodenithy/run/image_registry.js');
  assert.equal(text, read('../pynithy/run/image_registry.js'));
  const from = text.indexOf('let BLOCKCHAIN_NETWORK');
  const to = text.indexOf('setVars();') + 'setVars();'.length;
  const bind = (name) => new Function('process', 'networkName',
    `${text.slice(from, to)}\nBLOCKCHAIN_NETWORK = networkName; setVars(networkName);\nreturn { NETWORK_RPC, IMAGE_REGISTRY_ADDRESS, CHAIN_ID };`)(
    { env: { BLOCKCHAIN_NETWORK: name } }, name);
  for (const { name, sibling, registry, chainId } of NETWORKS) {
    assert.deepEqual(bind(name), bind(sibling), name);
    assert.equal(bind(name).IMAGE_REGISTRY_ADDRESS, registry, name);
    assert.equal(bind(name).CHAIN_ID, chainId, name);
  }
  // registerSecureLockImage: addImage under "v3" and under VERSION.
  assert.match(text, /await this\.write\('addImage', ipfsHash, certContent, version, imageName, dockerComposeHash, enclaveNameSecureLock, fee\);/);
  assert.match(text, /const versionKeys = \["v3"\];/);
});

test('the publish names each to the certificate extraction service as its PoX 1.0 network, which the service knows', () => {
  for (const { name, sibling, word } of NETWORKS) {
    assert.equal(casConfig.extractionNetwork(name), word);
    assert.equal(casConfig.extractionNetwork(name.toUpperCase()), word);
    assert.equal(casConfig.extractionNetwork(name), casConfig.extractionNetwork(sibling));
  }
  // The other unsafe networks keep the names they had.
  assert.equal(casConfig.extractionNetwork('Bloxberg_Testnet_Unsafe'), 'testnet');
  assert.equal(casConfig.extractionNetwork('LitVM_LiteForge_Unsafe'), 'liteforge');
  assert.equal(casConfig.extractionNetwork('Ethereum_Sepolia_Unsafe'), 'sepolia');
  assert.equal(casConfig.extractionNetwork('Polygon_Amoy_Testnet_Unsafe'), 'amoy');
});

test('ecld-run and the Hello World template put the runner on the PoX 1.0 contracts with the -unsafe type, which runs the -unsafe trustedzones alone', async () => {
  for (const { name, key, type, chainId, pox, token, registry, images } of NETWORKS) {
    const { network: found } = network.networkFor(runnerEnums, name);
    assert.deepEqual(found, { address: token, unsafe: [key, type] });
    const runner = await runnerFor(name, chainId);
    assert.equal(runner.networkConfig, runnerEnums.ECPox10TestnetConfig[key]);
    assert.equal(runner.protocolContract.getContract().target, pox);
    assert.equal(runner.isUnsafe(), true);
    runner.getEnclaveDetails = async () => true;
    await runner.initializeImageRegistry('demo-unsafe');
    assert.equal(runner.imageRegistryContract.getContract().target, registry);
    for (const image of Object.values(images)) {
      assert.doesNotThrow(() => runner.selectTrustedZone(image), image);
      // The PoX 1.0 network's trustedzone, which ecld-run --unsafe names in its -unsafe form.
      const safe = image.slice(0, -'-unsafe'.length);
      assert.equal(casConfig.nameOnNetwork(safe, name), image);
      assert.throws(() => runner.selectTrustedZone(safe), new RegExp(`^Error: ${key} ${type} runs only its PoX 1\\.0 trustedzones`));
    }
  }
});

test('the SDK depends on a runner that names the unsafe PoX 1.0 networks: a caret range on major 1 from 1.10.0 on', () => {
  const range = JSON.parse(read('../package.json')).dependencies['@ethernity-cloud/runner'];
  const lowest = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);
  assert.ok(lowest, range);
  const [major, minor] = lowest.slice(1).map(Number);
  assert.ok(major === 1 && minor >= 10, range);
  for (const { key, type, images } of NETWORKS) {
    assert.equal(typeof runnerEnums.ECNetwork[key][type], 'string');
    assert.equal(runnerEnums.ECRunner[key][`PYNITHY_RUNNER_${type}`], images.Pynithy);
    assert.equal(runnerEnums.ECRunner[key][`NODENITHY_RUNNER_${type}`], images.Nodenithy);
  }
});
