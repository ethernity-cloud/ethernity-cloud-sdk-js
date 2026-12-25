// pynithy/run.js run as a whole under the stand-ins of
// helpers/publish_standins.js, as publishRun.test.js runs nodenithy/run.js,
// over the .env of a Pynithy build, the trustedzone
// etny-pynithy-testnet-pox20 with its session and certificate, and a harvest
// whose lines carry the prefix of the Python securelock's log: the order of
// a publish's sends and waits, a publish run again going on as a certified
// image, the tree never written after the build (a certificate an earlier
// publish left in it removed before the CIDs are hashed), a harvest that
// printed the certificate alone, an IPFS API of the developer's own, a
// reward address, a registration and a certificate the chain refuses, saved
// state's notice and wallet, and each test before the first send ending the
// publish with nothing sent. The two run.js files are one text but for the
// road's own lines, each named below.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers/publish_run.js');
const { cidOf } = require('./helpers/tree_cid.js');
const { specJson, notHeld } = require('./helpers/litvmCheckout');

const ROOT = path.join(__dirname, '..');
const ROAD = 'Pynithy';
const keySet = specJson('key-set.json');
const skip = keySet === null && notHeld();
const KEY = keySet && keySet.vectors.images.securelock.publicKey.replace(/^0x/, '');
const WALLET = `0x${'5E'.repeat(20)}`;
const LAST_LINE = 'Script completed successfully. You can start testing the application now (the Hello World template: npm start, with the start script README.md names).';
const methods = (chain) => chain.sent.filter((s) => s.status === 1).map((s) => s.method);
const treeFiles = (dir) => fs.readdirSync(path.join(dir, 'registry'), { recursive: true }).sort();
const envFile = (extra = '') => h.envFile(extra, ROAD);
const chainState = () => h.chainState(KEY, ROAD);
const scenario = (extra = {}) => h.scenario(KEY, extra, ROAD);
const harvest = (fields, status = 0) => ({ output: h.harvestOutput(ROAD, fields), status });

// The lines of `text` with each block of `blocks`, [name, its first line,
// its count of lines], put as the one line `<name>`; a block of no line
// stands as `<name>` before its first line. Each first line stands once.
function marked(text, blocks) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const [name, first, count] of blocks) {
    const at = lines.indexOf(first);
    assert.ok(at >= 0 && lines.indexOf(first, at + 1) === -1, `${name}: ${first}`);
    lines.splice(at, count, `<${name}>`);
  }
  return lines;
}

// The road's own lines of each run.js: [name, the Nodenithy road's first
// line and count, the Pynithy road's first line and count].
const ROAD_LINES = [
  ['the suite-2 reader, the Nodenithy securelock\'s key_set.js',
    "const key_set = require('./build/securelock/src/key_set.js');", 1,
    "const key_set = require('../nodenithy/build/securelock/src/key_set.js');", 1],
  ['the row\'s trustedzone of the road',
    "const templateName = networks.trustedzoneOf(row, 'Nodenithy');", 1,
    "const templateName = networks.trustedzoneOf(row, 'Pynithy');", 1],
  ['the run directory',
    'const runDir = `${currentDir}/node_modules/@ethernity-cloud/sdk-js/nodenithy/run`;', 1,
    'const runDir = `${currentDir}/node_modules/@ethernity-cloud/sdk-js/pynithy/run`;', 1],
  ['the trustedzone\'s heap: read from the bundled image, or TRUSTEDZONE_HEAP',
    '// The heap the trustedzone was signed with: the SCONE_HEAP of the image the', 11,
    '// The heap the network\'s trustedzone image is signed with: SCONE_HEAP of the', 6],
  ['the bundled trustedzone pulled from the tree and its heap read',
    '    // The trustedzone the build bundled, pulled from the tree: the compose', 6,
    '    // docker-compose.yml, which the publish measures and harvests with, names', 0],
  ['the heap the composes\' trustedzone runs with',
    '            .replace(/__TRUSTEDZONE_HEAP__/g, trustedZoneHeap)', 1,
    '            .replace(/__TRUSTEDZONE_HEAP__/g, TRUSTEDZONE_HEAP)', 1],
  ['the node flags the build gave the securelock',
    '    // The node flags the build gave the securelock (.env SECURELOCK_NODE_FLAGS,', 4,
    '    const replacementsSecurelock = {', 0],
  ['the session\'s NODE_FLAGS',
    "        NODE_FLAGS: nodeFlags ? `${nodeFlags} ` : '',", 1,
    '        ESR_ENVIRONMENT: casConfig.esrSessionEnvironment(process.env, row)', 0],
  ['the trustedzone a self-signing compose names',
    "        const ENCLAVE_NAME_TRUSTEDZONE = casTestnet ? trustedZoneSession : 'ecld-nodenithy-trustedzone-v3-3.0.0';", 1,
    "        const ENCLAVE_NAME_TRUSTEDZONE = casTestnet ? trustedZoneSession : 'ecld-pynithy-trustedzone-v3-3.0.0';", 1],
  ['the heap the trustedzone is measured under',
    '    // the image), it is the image ecld-build pushed into the tree, the', 1,
    '    // TRUSTEDZONE_HEAP), it is the image ecld-build pushed into the tree, the', 1],
];

test('pynithy/run.js is nodenithy/run.js line for line but for the road\'s own lines, each named', () => {
  const nodenithy = fs.readFileSync(path.join(ROOT, 'nodenithy', 'run.js'), 'utf8');
  const pynithy = fs.readFileSync(path.join(ROOT, 'pynithy', 'run.js'), 'utf8');
  assert.deepEqual(marked(pynithy, ROAD_LINES.map(([name, , , first, count]) => [name, first, count])),
    marked(nodenithy, ROAD_LINES.map(([name, first, count]) => [name, first, count])));
  assert.doesNotMatch(pynithy, /waitVisible|not SGX compatible|copyFileSync/);
});

test.describe('a publish of a Pynithy build on the cut\'s row', { skip }, () => {
  test('sends in their order: registerImage, the session, the key set, the certificate, the link; waits for the members, the read-back and both pins; a certificate an earlier publish left in the tree is removed before the CIDs are hashed; then goes on as a certified image', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    const before = treeFiles(p.dir);
    const build = cidOf(path.join(p.dir, 'registry'));
    for (const file of ['certificate.securelock.crt', 'certificate.trustedzone.crt']) fs.writeFileSync(path.join(p.dir, 'registry', file), `${h.PEM}\n`);
    const first = await h.publish(p, { env: envFile(), state: chainState(), scene: scenario() });
    assert.equal(first.status, 0, first.out);
    assert.deepEqual(methods(first.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
    assert.match(first.out, /reads back as written\./);
    assert.match(first.out, /passes the readers' checks/);
    assert.ok(first.out.includes(`\t✔  The bundled trustedzone is this build's and is admitted (${h.TRUSTEDZONE})\n`), first.out);
    assert.ok(first.out.includes(`\t✔  The LAS is this build's image (${h.DIGESTS['etny-las']})\n`), first.out);
    assert.doesNotMatch(first.out, /visible on chain|for the CAS validators to generate/);
    assert.ok(first.log.includes(`ipfs hash tree ${build}`), first.log.join('\n'));
    const pinned = first.log.filter((l) => l.startsWith('pinned? '));
    assert.equal(pinned.length, 2);
    assert.ok(pinned.every((l) => l.endsWith(' on https://ipfs.ethernity.cloud')));
    const lastPin = first.out.lastIndexOf('is pinned on https://ipfs.ethernity.cloud');
    assert.ok(lastPin >= 0 && lastPin < first.out.indexOf('Registering the certificate of SECURELOCK demo'), first.out);
    const harvested = first.log.filter((l) => l.startsWith('harvest ') || l.startsWith('docker rm'));
    assert.deepEqual(harvested, ['docker rm -f ecld-harvest-demo', 'harvest run --rm --name ecld-harvest-demo etny-securelock', 'docker rm -f ecld-harvest-demo']);
    // The trustedzone's heap is the composes' constant: no image of the tree
    // is pulled for it alone.
    assert.deepEqual(first.log.filter((l) => /pull/.test(l)), ['docker-compose -f docker-compose.yml pull']);
    for (const file of ['docker-compose.yml', 'docker-compose-final.yml']) {
      assert.match(fs.readFileSync(path.join(p.sdk, 'pynithy', 'run', file), 'utf8'), /^\s+- SCONE_HEAP=512M$/m, file);
    }
    const image = Object.values(first.chain.registries)[0].images;
    assert.deepEqual(Object.keys(image), [build]);
    assert.equal(image[build].cert, h.PEM);
    assert.deepEqual(treeFiles(p.dir), before, 'the tree is the build\'s');
    assert.ok(fs.existsSync(path.join(p.sdk, 'pynithy', 'run', 'certificate.securelock.crt')));
    assert.ok(first.log.includes('release serving false'));
    assert.equal(first.out.trimEnd().split('\n').pop(), LAST_LINE);
    const again = await h.publish(p, { env: envFile(), scene: scenario() });
    assert.equal(again.status, 0, again.out);
    assert.match(again.out, new RegExp(`${build} is certified: the publish goes on to its link`));
    assert.deepEqual(methods(again.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage', 'linkImage']);
    assert.ok(!again.log.some((l) => l.startsWith('harvest') || l.startsWith('pinned?')));
  });

  test('a harvest that printed the certificate alone is taken, and the key set\'s step refuses it; a failed one on a row that attests ends with its output\'s last lines, the service not offered', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    const certOnly = await h.publish(p, { env: envFile(), state: chainState(), scene: scenario({ harvest: harvest({}) }) });
    assert.equal(certOnly.status, 1, certOnly.out);
    assert.match(certOnly.out, /printed no SUITE2_KEY:0051: line at the harvest/);
    assert.deepEqual(methods(certOnly.chain), ['registerImage', 'register']);
    const refused = h.pythonLogLine('CAS ATTESTATION INVALID: the quote is refused', 'ERROR');
    const failed = await h.publish(p, { env: envFile(), state: chainState(), scene: scenario({ harvest: { output: `${h.pythonLogLine('line 1')}\n${refused}\n`, status: 1 } }) });
    assert.equal(failed.status, 1, failed.out);
    assert.ok(failed.out.includes(`\t   | ${refused}\n`), failed.out);
    assert.ok(failed.out.includes(`Error: the harvest gave no certificate: ${refused}\n`), failed.out);
    assert.doesNotMatch(failed.out, /extraction service|not SGX compatible/);
    assert.deepEqual(methods(failed.chain), ['registerImage', 'register']);
  });

  test('with an IPFS API of the developer\'s own the pins are asked of that API', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    const own = await h.publish(p, { env: envFile('IPFS_ENDPOINT=http://127.0.0.1:5999\n'), state: chainState(), scene: scenario() });
    assert.equal(own.status, 0, own.out);
    const pinned = own.log.filter((l) => l.startsWith('pinned? '));
    assert.equal(pinned.length, 2);
    assert.ok(pinned.every((l) => l.endsWith(' on http://127.0.0.1:5999')));
  });

  test('a reward address REWARD_ADDRESS names is set with the registration, before the certificate', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    const reward = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    const r = await h.publish(p, { env: envFile(`REWARD_ADDRESS=${reward}\n`), state: chainState(), scene: scenario() });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(methods(r.chain), ['registerImage', 'changeImageRewardAddress', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
  });

  test('a registration the chain refuses ends the publish with status 1 and nothing after it sent; a certificate it refuses ends it with status 1, and the publish run again goes on', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    for (const stop of ['registerImage', 'setImageCert']) {
      const state = chainState();
      state.revertSends = [stop];
      const stopped = await h.publish(p, { env: envFile(), state, scene: scenario() });
      assert.equal(stopped.status, 1, stopped.out);
      assert.doesNotMatch(stopped.out, /Command failed|at main/, stop);
      assert.deepEqual(methods(stopped.chain), stop === 'registerImage' ? [] : ['registerImage', 'register', 'setImageKeySet']);
      if (stop === 'setImageCert') {
        const chain = stopped.chain;
        chain.revertSends = [];
        fs.writeFileSync(path.join(p.dir, '.standins', 'chain.json'), JSON.stringify(chain));
        const resumed = await h.publish(p, { env: envFile(), scene: scenario() });
        assert.equal(resumed.status, 0, resumed.out);
        assert.deepEqual(methods(resumed.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
      }
    }
  });

  test('with saved state on, a first version is told before its registration that it starts with empty saved state, and records the wallet its harvest\'s log line names', async (t) => {
    const p = h.project(t, ROAD);
    if (!p) return;
    const env = envFile(`ESR_ENABLED=true\nBUILD_STATE_REGISTRY=${h.ROW.stateRegistry}\n`);
    const r = await h.publish(p, { env, state: chainState(), scene: scenario({ harvest: harvest({ key: KEY, wallet: WALLET }) }) });
    assert.equal(r.status, 0, r.out);
    const notice = r.out.indexOf('\t⚠  A new version starts with empty saved state');
    assert.ok(notice >= 0 && notice < r.out.indexOf('Registering demo v3'), r.out);
    assert.match(r.envFile, new RegExp(`^ESR_WALLET_ADDRESS=${WALLET}$`, 'm'));
    assert.ok(r.out.includes(`\t✔  ESR identity address: ${WALLET}`));
  });
});

test('each test before the first send ends a Pynithy build\'s publish with nothing sent', { skip }, async (t) => {
  const p = h.project(t, ROAD);
  if (!p) return;
  const cases = [
    ['no target recorded', { env: envFile().replace('BUILD_NETWORK=Bloxberg_Testnet', 'BUILD_NETWORK=') }, /this build records no network and template it was made for/],
    ['a build of the Nodenithy template', { env: envFile().replace('BUILD_TEMPLATE=Pynithy', 'BUILD_TEMPLATE=Nodenithy') },
      /^Error: this build was made for Bloxberg_Testnet \(Nodenithy\), and the project is set to Bloxberg_Testnet \(Pynithy\)\.$/m],
    ['a build that records no trustedzone', { env: envFile().replace(/^TRUSTEDZONE_IMAGE_DIGEST=.*\n/m, '') }, /this build records no TRUSTEDZONE_IMAGE_DIGEST and MRENCLAVE_TRUSTEDZONE_SIGNED/],
    ['a tree whose trustedzone is another image', { scene: scenario({ digests: { ...h.DIGESTS, 'etny-trustedzone': `sha256:${'44'.repeat(32)}` } }) },
      /the trustedzone served by this build's image tree has digest sha256:4{64}, not the TRUSTEDZONE_IMAGE_DIGEST recorded at build/],
    ['another trustedzone measured', { scene: scenario({ measured: { 'etny-securelock': 'aa'.repeat(32), 'etny-trustedzone': 'bb'.repeat(32) } }) }, /trustedzone runtime MRENCLAVE/],
    ['a build that records no LAS', { env: envFile().replace(/^LAS_IMAGE_DIGEST=.*\n/m, '') },
      /^Error: this build records no LAS_IMAGE_DIGEST\.\n {7}Run ecld-build, then publish again\.$/m],
    ['a tree whose LAS is another image', { scene: scenario({ digests: { ...h.DIGESTS, 'etny-las': `sha256:${'44'.repeat(32)}` } }) },
      /the LAS served by this build's image tree has digest sha256:4{64}, not the LAS_IMAGE_DIGEST recorded at build/],
    ['a session name in use', { state: (() => {
      const s = chainState();
      const { ethers } = require('ethers');
      const hash = `0x${'44'.repeat(32)}`;
      s.sessions[h.ROW.sessionRegistry.toLowerCase()].names[h.SESSION] = [{ id: ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['string', 'bytes32'], [h.SESSION, hash])), sessionHash: hash, creator: h.ADDRESS, name: h.SESSION, version: 1, bodyCid: 'b', imageCid: '', hashAlgo: 1, rules: [[], [], [], 0, false, false] }];
      return s;
    })() }, /this session name is in use, run ecld-build again/],
    ['a registry without key sets', { state: (() => { const s = chainState(); Object.values(s.registries)[0].noKeySets = true; return s; })() }, /holds no suite-2 key sets \(imageKeySet reverts\)/],
    ['a row with no SessionRegistry that is no twin', { env: envFile().replace(/Bloxberg_Testnet\b/g, 'IoTeX_Testnet') }, /IoTeX Testnet has no SessionRegistry and is not an -unsafe network/],
  ];
  for (const [name, change, refusal] of cases) {
    const r = await h.publish(p, { env: change.env || envFile(), state: change.state || chainState(), scene: change.scene || scenario() });
    assert.equal(r.status, 1, `${name}\n${r.out}`);
    assert.match(r.out, refusal, name);
    assert.deepEqual(r.chain.sent, [], name);
  }
});
