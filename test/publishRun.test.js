// nodenithy/run.js run as a whole under the stand-ins of
// helpers/publish_standins.js (docker, the chain, IPFS, the members' REST and
// the extraction service): the order of a publish's sends and waits, a
// publish stopped after each send and run again, a certified image's road,
// the tree never written after the build, and each test before the first
// send ending the publish with nothing sent.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers/publish_run.js');
const { specJson, notHeld } = require('./helpers/litvmCheckout');

const keySet = specJson('key-set.json');
const skip = keySet === null && notHeld();
const KEY = keySet && keySet.vectors.images.securelock.publicKey.replace(/^0x/, '');
const methods = (chain) => chain.sent.filter((s) => s.status === 1).map((s) => s.method);
const treeFiles = (dir) => fs.readdirSync(path.join(dir, 'registry'), { recursive: true }).sort();

test.describe('a publish of the cut\'s row', { skip }, () => {
  test('sends in their order: registerImage, the session, the key set, the certificate, the link; waits for the members, the read-back and both pins; then goes on as a certified image', async (t) => {
    const p = h.project(t);
    if (!p) return;
    const before = treeFiles(p.dir);
    const first = await h.publish(p, { env: h.envFile(), state: h.chainState(KEY), scene: h.scenario(KEY) });
    assert.equal(first.status, 0, first.out);
    assert.deepEqual(methods(first.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
    assert.match(first.out, /reads back as written\./);
    assert.match(first.out, /passes the readers' checks/);
    assert.ok(first.out.includes(`\t✔  The LAS is this build's image (${h.DIGESTS['etny-las']})\n`), first.out);
    const pinned = first.log.filter((l) => l.startsWith('pinned? '));
    assert.equal(pinned.length, 2);
    assert.ok(pinned.every((l) => l.endsWith(' on https://ipfs.ethernity.cloud')));
    const harvest = first.log.filter((l) => l.startsWith('harvest ') || l.startsWith('docker rm'));
    assert.deepEqual(harvest, ['docker rm -f ecld-harvest-demo', 'harvest run --rm --name ecld-harvest-demo etny-securelock', 'docker rm -f ecld-harvest-demo']);
    const image = Object.values(first.chain.registries)[0].images;
    const [hash] = Object.keys(image);
    assert.equal(image[hash].cert, h.PEM);
    assert.deepEqual(treeFiles(p.dir), before, 'the tree is the build\'s');
    assert.ok(first.log.includes('release serving false'));
    const again = await h.publish(p, { env: h.envFile(), scene: h.scenario(KEY) });
    assert.equal(again.status, 0, again.out);
    assert.match(again.out, new RegExp(`${hash} is certified: the publish goes on to its link`));
    assert.deepEqual(methods(again.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage', 'linkImage']);
    assert.ok(!again.log.some((l) => l.startsWith('harvest') || l.startsWith('pinned?')));
    assert.deepEqual(Object.keys(Object.values(again.chain.registries)[0].images), [hash]);
  });

  for (const stop of ['register', 'setImageKeySet', 'setImageCert', 'linkImage']) {
    test(`a publish stopped at ${stop} and run again goes on: one of each send`, async (t) => {
      const p = h.project(t);
      if (!p) return;
      const state = h.chainState(KEY);
      state.revertSends = [stop];
      const stopped = await h.publish(p, { env: h.envFile(), state, scene: h.scenario(KEY) });
      assert.equal(stopped.status, 1, stopped.out);
      const chain = stopped.chain;
      chain.revertSends = [];
      const dir = path.join(p.dir, '.standins');
      fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify(chain));
      const resumed = await h.publish(p, { env: h.envFile(), scene: h.scenario(KEY) });
      assert.equal(resumed.status, 0, resumed.out);
      assert.deepEqual(methods(resumed.chain), ['registerImage', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
    });
  }

  test('a harvest that ended with status 0 and printed the certificate alone is taken, and the key set\'s step refuses it; a failed one on a row that attests ends with its output, the service not offered', async (t) => {
    const p = h.project(t);
    if (!p) return;
    const certOnly = await h.publish(p, { env: h.envFile(), state: h.chainState(KEY), scene: { ...h.scenario(KEY), harvest: { output: `PUBLIC_KEY:\n${h.PEM}\n`, status: 0 } } });
    assert.equal(certOnly.status, 1, certOnly.out);
    assert.match(certOnly.out, /printed no SUITE2_KEY:0051: line at the harvest/);
    assert.deepEqual(methods(certOnly.chain), ['registerImage', 'register']);
    const failed = await h.publish(p, { env: h.envFile(), state: h.chainState(KEY), scene: { ...h.scenario(KEY), harvest: { output: 'line 1\nCAS ATTESTATION INVALID: the quote is refused\n', status: 1 } } });
    assert.equal(failed.status, 1, failed.out);
    assert.match(failed.out, /\t {3}\| CAS ATTESTATION INVALID: the quote is refused/);
    assert.match(failed.out, /Error: the harvest gave no certificate: CAS ATTESTATION INVALID: the quote is refused/);
    assert.doesNotMatch(failed.out, /extraction service|not SGX compatible/);
    assert.deepEqual(methods(failed.chain), ['registerImage', 'register']);
  });

  test('with an IPFS API of the developer\'s own the pins are asked of that API', async (t) => {
    const p = h.project(t);
    if (!p) return;
    const own = await h.publish(p, { env: h.envFile('IPFS_ENDPOINT=http://127.0.0.1:5999\n'), state: h.chainState(KEY), scene: h.scenario(KEY) });
    assert.equal(own.status, 0, own.out);
    const pinned = own.log.filter((l) => l.startsWith('pinned? '));
    assert.equal(pinned.length, 2);
    assert.ok(pinned.every((l) => l.endsWith(' on http://127.0.0.1:5999')));
  });

  test('a reward address REWARD_ADDRESS names is set with the registration, before the certificate', async (t) => {
    const p = h.project(t);
    if (!p) return;
    const reward = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    const r = await h.publish(p, { env: h.envFile(`REWARD_ADDRESS=${reward}\n`), state: h.chainState(KEY), scene: h.scenario(KEY) });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(methods(r.chain), ['registerImage', 'changeImageRewardAddress', 'register', 'setImageKeySet', 'setImageCert', 'linkImage']);
  });
});

test('each test before the first send ends the publish with nothing sent', { skip }, async (t) => {
  const p = h.project(t);
  if (!p) return;
  const cases = [
    ['no target recorded', { env: h.envFile().replace('BUILD_NETWORK=Bloxberg_Testnet', 'BUILD_NETWORK=') }, /this build records no network and template it was made for/],
    ['another trustedzone measured', { scene: { ...h.scenario(KEY), measured: { 'etny-securelock': 'aa'.repeat(32), 'etny-trustedzone': 'bb'.repeat(32) } } }, /trustedzone runtime MRENCLAVE/],
    ['a build that records no LAS', { env: h.envFile().replace(/^LAS_IMAGE_DIGEST=.*\n/m, '') },
      /^Error: this build records no LAS_IMAGE_DIGEST\.\n {7}Run ecld-build, then publish again\.$/m],
    ['a tree whose LAS is another image', { scene: { ...h.scenario(KEY), digests: { ...h.DIGESTS, 'etny-las': `sha256:${'44'.repeat(32)}` } } },
      new RegExp(`^Error: the LAS served by this build's image tree has digest sha256:${'44'.repeat(32)}, not the LAS_IMAGE_DIGEST recorded at build \\(${h.DIGESTS['etny-las']}\\)\\.\\n {7}Refusing to publish; run ecld-build again\\.$`, 'm')],
    ['a session name in use', { state: (() => {
      const s = h.chainState(KEY);
      const { ethers } = require('ethers');
      const hash = `0x${'44'.repeat(32)}`;
      s.sessions[h.ROW.sessionRegistry.toLowerCase()].names[h.SESSION] = [{ id: ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['string', 'bytes32'], [h.SESSION, hash])), sessionHash: hash, creator: h.ADDRESS, name: h.SESSION, version: 1, bodyCid: 'b', imageCid: '', hashAlgo: 1, rules: [[], [], [], 0, false, false] }];
      return s;
    })() }, /this session name is in use, run ecld-build again/],
    ['a registry without key sets', { state: (() => { const s = h.chainState(KEY); Object.values(s.registries)[0].noKeySets = true; return s; })() }, /holds no suite-2 key sets \(imageKeySet reverts\)/],
    ['a row with no SessionRegistry that is no twin', { env: h.envFile().replace(/Bloxberg_Testnet\b/g, 'IoTeX_Testnet') }, /IoTeX Testnet has no SessionRegistry and is not an -unsafe network/],
  ];
  for (const [name, change, refusal] of cases) {
    const r = await h.publish(p, { env: change.env || h.envFile(), state: change.state || h.chainState(KEY), scene: change.scene || h.scenario(KEY) });
    assert.equal(r.status, 1, `${name}\n${r.out}`);
    assert.match(r.out, refusal, name);
    assert.deepEqual(r.chain.sent, [], name);
  }
});
