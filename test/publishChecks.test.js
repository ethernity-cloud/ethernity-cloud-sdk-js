// What a build records and the publish's tests before its first send
// (publishChecks.js, cas/session_registry.js bodyInUse and
// admittedMeasurements, imageRegistry.js holdsKeySets): a build's target, its
// trustedzone and its LAS, held to the project and to what the tree serves;
// the bundled trustedzone found among the rules of its session, on a twin
// the one its newest certificate records; a session name whose latest
// version holds another body; a registry without key sets; and the session
// body a build renders, read as the members read one. The chain is the
// stand-in (standin_chain.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ethers } = require('ethers');
const checks = require('../publishChecks.js');
const networks = require('../networks.js');
const sessionRegistry = require('../cas/session_registry.js');
const { esrSessionEnvironment } = require('../cas/config.js');
const { ImageRegistry } = require('../imageRegistry.js');
const { cutState, install } = require('./helpers/standin_chain.js');
const { specJson, notHeld } = require('./helpers/litvmCheckout');

const ROOT = path.join(__dirname, '..');
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const TWIN = networks.rowOf('Bloxberg_Testnet_Unsafe');
const DIGEST = `sha256:${'ab'.repeat(32)}`;
const OTHER_DIGEST = `sha256:${'cd'.repeat(32)}`;
const SIGNED = 'e7539b1345b69ea4c11267da2ff9629a6c4546e4adaeba35ac044a09ddccfa46';
const OTHER = '571eb7c6' + '0'.repeat(56);
const REFERENCE = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-nodenithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20';
const RERUN = '       Refusing to publish; run ecld-build again.';
const { certificates } = JSON.parse(fs.readFileSync(path.join(__dirname, 'vectors', 'unsafe-mrenclave-certificates.json'), 'utf8'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-publish-checks-'));
const CHAIN = path.join(dir, 'chain.json');
install(ethers, CHAIN);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const project = (extra = {}) => ({
  BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet', SERVICE_TYPE: 'Nodenithy',
  BUILD_NETWORK: 'Bloxberg_Testnet', BUILD_TEMPLATE: 'Nodenithy', BUILD_STATE_REGISTRY: '', ...extra,
});

test('the build records its network, its template and the state registry it bakes, and the publish takes them', () => {
  assert.deepEqual(checks.BUILD_RECORD, ['BUILD_NETWORK', 'BUILD_TEMPLATE', 'BUILD_STATE_REGISTRY',
    'TRUSTEDZONE_IMAGE_REF', 'TRUSTEDZONE_IMAGE_DIGEST', 'MRENCLAVE_TRUSTEDZONE_SIGNED', 'LAS_IMAGE_DIGEST']);
  assert.deepEqual(checks.targetRecord({ row: BLOXBERG, stateRegistry: BLOXBERG.stateRegistry }, 'Nodenithy'),
    { BUILD_NETWORK: 'Bloxberg_Testnet', BUILD_TEMPLATE: 'Nodenithy', BUILD_STATE_REGISTRY: BLOXBERG.stateRegistry });
  assert.equal(checks.targetRefusal(project(), BLOXBERG), null);
  assert.equal(checks.targetRefusal(project({ BLOCKCHAIN_NETWORK: 'BLOXBERG_TESTNET' }), BLOXBERG), null);
});

test('a build that records no target, or another network or template, ends the publish before anything starts', () => {
  for (const missing of [{ BUILD_NETWORK: '' }, { BUILD_TEMPLATE: '' }, { BUILD_NETWORK: undefined }]) {
    assert.deepEqual(checks.targetRefusal(project(missing), BLOXBERG),
      ['Error: this build records no network and template it was made for.', '       Run ecld-build, then publish again.']);
  }
  assert.deepEqual(checks.targetRefusal(project({ BUILD_NETWORK: 'Bloxberg_Testnet_Unsafe' }), BLOXBERG),
    ['Error: this build was made for Bloxberg_Testnet_Unsafe (Nodenithy), and the project is set to Bloxberg_Testnet (Nodenithy).', RERUN]);
  assert.deepEqual(checks.targetRefusal(project({ BUILD_TEMPLATE: 'Pynithy' }), BLOXBERG),
    ['Error: this build was made for Bloxberg_Testnet (Pynithy), and the project is set to Bloxberg_Testnet (Nodenithy).', RERUN]);
  assert.deepEqual(checks.targetRefusal(project({ BUILD_NETWORK: 'Polygon_Amoy_Testnet', BLOCKCHAIN_NETWORK: 'Bloxberg_Testnet' }), BLOXBERG)[0],
    'Error: this build was made for Polygon_Amoy_Testnet (Nodenithy), and the project is set to Bloxberg_Testnet (Nodenithy).');
});

test('with saved state on a build that bakes another state registry than the row\'s ends the publish', () => {
  assert.deepEqual(checks.targetRefusal(project({ ESR_ENABLED: 'true' }), BLOXBERG),
    [`Error: this build bakes the state registry none, and the state registry of Bloxberg_Testnet is ${BLOXBERG.stateRegistry}.`, RERUN]);
  assert.deepEqual(checks.targetRefusal(project({ ESR_ENABLED: 'true', BUILD_STATE_REGISTRY: `0x${'ab'.repeat(20)}` }), BLOXBERG)[0],
    `Error: this build bakes the state registry 0x${'ab'.repeat(20)}, and the state registry of Bloxberg_Testnet is ${BLOXBERG.stateRegistry}.`);
  assert.equal(checks.targetRefusal(project({ ESR_ENABLED: 'true', BUILD_STATE_REGISTRY: BLOXBERG.stateRegistry.toLowerCase() }), BLOXBERG), null);
  assert.equal(checks.targetRefusal(project({ BUILD_STATE_REGISTRY: `0x${'ab'.repeat(20)}` }), BLOXBERG), null);
});

test('a build without the trustedzone\'s two records ends the publish', () => {
  assert.deepEqual(checks.recordedTrustedzoneBuild({ TRUSTEDZONE_IMAGE_REF: REFERENCE, TRUSTEDZONE_IMAGE_DIGEST: DIGEST, MRENCLAVE_TRUSTEDZONE_SIGNED: SIGNED }),
    { reference: REFERENCE, digest: DIGEST, signed: SIGNED });
  for (const env of [{ TRUSTEDZONE_IMAGE_DIGEST: DIGEST }, { MRENCLAVE_TRUSTEDZONE_SIGNED: SIGNED }, {}]) {
    assert.throws(() => checks.recordedTrustedzoneBuild(env),
      { message: 'this build records no TRUSTEDZONE_IMAGE_DIGEST and MRENCLAVE_TRUSTEDZONE_SIGNED.\n       Run ecld-build, then publish again.' });
  }
});

test('a build for a row that is no twin and records no LAS ends the publish; a twin\'s records none', () => {
  assert.equal(checks.recordedLasBuild({ LAS_IMAGE_DIGEST: ` ${DIGEST} ` }, BLOXBERG), DIGEST);
  for (const env of [{}, { LAS_IMAGE_DIGEST: '' }, { LAS_IMAGE_DIGEST: ' ' }]) {
    assert.throws(() => checks.recordedLasBuild(env, BLOXBERG),
      { message: 'this build records no LAS_IMAGE_DIGEST.\n       Run ecld-build, then publish again.' }, JSON.stringify(env));
    assert.equal(checks.recordedLasBuild(env, TWIN), '');
  }
});

test('the tree\'s LAS is held to the build\'s on a row that is no twin, and nothing of a LAS is read on a twin', () => {
  const reads = [];
  const served = (digest) => () => { reads.push(digest); return digest; };
  assert.deepEqual(checks.lasHold(BLOXBERG, DIGEST, served(DIGEST)), { refused: false, lines: [`\t✔  The LAS is this build's image (${DIGEST})`] });
  assert.deepEqual(checks.lasHold(BLOXBERG, DIGEST, served(OTHER_DIGEST)), {
    refused: true,
    lines: [`Error: the LAS served by this build's image tree has digest ${OTHER_DIGEST}, not the LAS_IMAGE_DIGEST recorded at build (${DIGEST}).`, RERUN],
  });
  assert.equal(checks.lasHold(BLOXBERG, DIGEST, served('')).lines[0],
    `Error: the LAS served by this build's image tree has digest none, not the LAS_IMAGE_DIGEST recorded at build (${DIGEST}).`);
  assert.deepEqual(reads, [DIGEST, OTHER_DIGEST, '']);
  assert.equal(checks.lasHold(TWIN, '', () => { throw new Error('a twin\'s LAS is read'); }), null);
});

test('a tree whose trustedzone is another image, or measures otherwise than it is signed, ends the publish', () => {
  const recorded = { digest: DIGEST, signed: SIGNED };
  assert.deepEqual(checks.trustedzoneBuildRefusal(recorded, OTHER_DIGEST, SIGNED, SIGNED),
    [`Error: the trustedzone served by this build's image tree has digest ${OTHER_DIGEST}, not the TRUSTEDZONE_IMAGE_DIGEST recorded at build (${DIGEST}).`, RERUN]);
  assert.equal(checks.trustedzoneBuildRefusal(recorded, '', SIGNED, SIGNED)[0].includes('has digest none'), true);
  for (const [measured, signed] of [[OTHER, SIGNED], [SIGNED, OTHER], [SIGNED, '']]) {
    assert.deepEqual(checks.trustedzoneBuildRefusal(recorded, DIGEST, measured, signed),
      [`Error: trustedzone runtime MRENCLAVE (${measured}) != the MRENCLAVE it is signed with (${signed || 'none'}; recorded at build ${SIGNED}).`, RERUN]);
  }
  assert.equal(checks.trustedzoneBuildRefusal(recorded, DIGEST, SIGNED.toUpperCase(), ` 0x${SIGNED}`), null);
});

test('on a row that is no twin the trustedzone is found among the rules of its session, compared as the members compare', () => {
  const at = { row: BLOXBERG, name: 'etny-nodenithy-testnet-pox20', measured: SIGNED, session: 'etny-nodenithy-testnet-pox20-trustedzone-v3-0.0.0' };
  assert.equal(checks.admissionRefusal({ ...at, admitted: [OTHER, ` 0x${SIGNED.toUpperCase()}`] }), null);
  assert.equal(checks.admissionRefusal({ ...at, admitted: [OTHER] }),
    `the trustedzone of this build's tree measures ${SIGNED}, which the rules of its session ${at.session} do not list`);
  assert.equal(checks.admissionRefusal({ ...at, admitted: null }), `the SessionRegistry holds no version of the trustedzone's session ${at.session}`);
});

test('on a twin the trustedzone is the one the newest certificate of its name records in 1.3.6.1.4.1.99999.1', () => {
  for (const c of certificates) {
    assert.equal(checks.certificateMeasurement(c.certificate), c.mrenclave);
    const at = { row: TWIN, name: 'etny-nodenithy-testnet-pox20-unsafe', certificate: c.certificate };
    assert.equal(checks.admissionRefusal({ ...at, measured: c.mrenclave.toUpperCase() }), null);
    assert.equal(checks.admissionRefusal({ ...at, measured: OTHER }),
      `the trustedzone of this build's tree measures ${OTHER}, and the newest certificate of ${at.name} records ${c.mrenclave}`);
  }
  assert.equal(checks.certificateMeasurement('no certificate'), null);
  assert.equal(checks.admissionRefusal({ row: TWIN, name: 'x', measured: OTHER, certificate: '' }),
    `the trustedzone of this build's tree measures ${OTHER}, and the newest certificate of x records no measurement`);
});

test('a certificate without the extension records no measurement', () => {
  const forge = require('node-forge');
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(0);
  cert.validity.notAfter = new Date(86400000);
  cert.setSubject([{ name: 'commonName', value: 'x' }]);
  cert.setIssuer([{ name: 'commonName', value: 'x' }]);
  cert.sign(keys.privateKey);
  assert.equal(checks.certificateMeasurement(forge.pki.certificateToPem(cert)), null);
});

// The stand-in chain of the cut with `change` made to it.
function chain(change = () => {}) {
  const state = cutState();
  change(state, state.sessions[BLOXBERG.sessionRegistry.toLowerCase()], state.registries[BLOXBERG.imageRegistry.toLowerCase()]);
  fs.writeFileSync(CHAIN, JSON.stringify(state));
}
const version = (name, body, rules) => ({
  id: ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['string', 'bytes32'], [name, sessionRegistry.sessionHash(body)])),
  sessionHash: sessionRegistry.sessionHash(body), creator: ethers.constants.AddressZero, name, version: 1, bodyCid: 'b', imageCid: '', hashAlgo: 1,
  rules: rules || [[], [], [], 0, false, false],
});

test('a session name whose latest version holds another body is in use; none, and this body, are not', async () => {
  const body = Buffer.from('name: demo\n');
  chain();
  assert.equal(await sessionRegistry.bodyInUse(BLOXBERG, 'demo', body), false);
  chain((s, sessions) => { sessions.names.demo = [version('demo', body)]; });
  assert.equal(await sessionRegistry.bodyInUse(BLOXBERG, 'demo', body), false);
  chain((s, sessions) => { sessions.names.demo = [version('demo', body), version('demo', Buffer.from('name: demo\n# other\n'))]; });
  assert.equal(await sessionRegistry.bodyInUse(BLOXBERG, 'demo', body), true);
  assert.equal(checks.sessionInUse('demo_SECURELOCK_V3_testnet_2'), 'demo_SECURELOCK_V3_testnet_2: this session name is in use, run ecld-build again');
});

test('the measurements the rules of a session\'s latest version list for application, none for a name without a version', async () => {
  const name = 'etny-nodenithy-testnet-pox20-trustedzone-v3-0.0.0';
  chain();
  assert.equal(await sessionRegistry.admittedMeasurements(BLOXBERG, name, 'application'), null);
  chain((s, sessions) => {
    sessions.names[name] = [version(name, Buffer.from('a'), [[], ['*'], [['other', [OTHER]], ['application', [SIGNED, OTHER]]], 0, false, false])];
  });
  assert.deepEqual(await sessionRegistry.admittedMeasurements(BLOXBERG, name, 'application'), [SIGNED, OTHER]);
  assert.deepEqual(JSON.parse(fs.readFileSync(CHAIN, 'utf8')).reads, ['latest', 'record', 'rules']);
});

test('a registry that holds no key sets is told by imageKeySet("", 2): V4 answers empty bytes', async () => {
  chain();
  assert.equal(await new ImageRegistry(BLOXBERG).holdsKeySets(), true);
  const state = cutState();
  state.registries = {};
  fs.writeFileSync(CHAIN, JSON.stringify(state));
  assert.equal(await new ImageRegistry(BLOXBERG).holdsKeySets(), false);
  assert.equal(checks.noKeySets(BLOXBERG.imageRegistry), `The image registry ${BLOXBERG.imageRegistry} holds no suite-2 key sets (imageKeySet reverts): an image with no key set takes no order. Nothing is registered.`);
});

// The member's read of a body's secrets as secret-kinds.json form states
// it: the first refusal's text, or null.
function formRefusal(body, form, kinds, todays) {
  const lines = body.split('\n').map((l) => l.split('#')[0]);
  const secrets = [];
  let services = 0;
  let block = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const column = line.length - line.trimStart().length;
    if (column === 0) { block = line.split(':')[0].trim(); continue; }
    const text = line.trim().replace(/^- /, '');
    if (block === 'services' && line.trim().startsWith('- ')) services += 1;
    if (block !== 'secrets') continue;
    if (line.trim().startsWith('- ')) secrets.push({});
    const at = text.indexOf(':');
    if (at > 0 && secrets.length) secrets[secrets.length - 1][text.slice(0, at).trim()] = text.slice(at + 1).trim();
  }
  const fill = (key, name) => form.texts[key].replace('<name>', name);
  if (secrets.length > form.maxSecrets) return form.texts.tooMany;
  const seen = new Set();
  const seeds = new Set();
  for (const s of secrets) {
    if (seen.has(s.name)) return fill('sameName', s.name);
    seen.add(s.name);
    const row = kinds.find((k) => k.kind === s.kind);
    if (!todays.includes(s.kind) && (!row || (row.keyTypes.length ? !row.keyTypes.includes(s.key_type) : s.key_type !== undefined))) {
      return `session body: secret ${s.name} is of no kind this build mints`;
    }
    if (row) {
      const seed = `${s.kind}/${s.key_type || ''}`;
      if (seeds.has(seed)) return fill('secondSeed', s.name);
      seeds.add(seed);
    }
    if ((s.kind === 'x509-ca' || s.kind === 'x509') && !secrets.some((p) => p.name === s.private_key && p.kind === 'private-key')) return fill('noPrivateKey', s.name);
    if (s.kind === 'x509' && !secrets.some((p) => p.name === s.issuer && p.kind === 'x509-ca')) return fill('noIssuer', s.name);
  }
  const seed = secrets.find((s) => kinds.some((k) => k.kind === s.kind));
  if (seed && services > 1) return fill('seedOfServices', seed.name);
  return null;
}

test('the session body a build renders is one the members install, on both roads, with saved state on and off; its seed is a kind and a key type of secret-kinds.json\'s four kinds; a second seed is refused', { skip: specJson('secret-kinds.json') === null && notHeld() }, () => {
  const sk = specJson('secret-kinds.json');
  const read = (body) => formRefusal(body, sk.form, sk.kinds, sk.todaysKinds.kinds);
  for (const vector of sk.bodies) assert.equal(read(vector.body), vector.refusal, vector.name);
  // The Nodenithy template's tokens and the Pynithy one's, which holds no
  // __NODE_FLAGS__.
  // The four kinds of secret-kinds.json kinds, the seed of each road's
  // session template one of them and its key type one of that kind's.
  assert.equal(sk.kinds.length, 4);
  for (const road of ['nodenithy', 'pynithy']) {
    const template = fs.readFileSync(path.join(ROOT, road, 'run', 'etny-securelock-test.yaml.tpl'), 'utf8').replace(/\r\n/g, '\n');
    const seed = /^ {3}- name: SUITE2_KEY\n {5}kind: (\S+)\n {5}key_type: (\S+)$/m.exec(template);
    assert.ok(seed, `${road}: the session template names SUITE2_KEY's kind and key type`);
    const kind = sk.kinds.find((k) => k.kind === seed[1]);
    assert.deepEqual([seed[1], seed[2], Boolean(kind) && kind.keyTypes.includes(seed[2])], ['hybrid-kem-seed', 'MLKEM1024-P384', true], road);
  }
  for (const road of ['nodenithy', 'pynithy']) {
    const template = fs.readFileSync(path.join(ROOT, road, 'run', 'etny-securelock-test.yaml.tpl'), 'utf8');
    assert.equal(template.includes('__NODE_FLAGS__'), road === 'nodenithy', road);
    for (const env of [{ ESR_ENABLED: 'true' }, {}]) {
      const body = template.replace(/__MRENCLAVE__/g, SIGNED).replace(/__ENCLAVE_NAME__/g, 'demo_SECURELOCK_V3_testnet_2')
        .replace(/__NODE_FLAGS__/g, '--jitless ').replace(/__ESR_ENVIRONMENT__/g, esrSessionEnvironment(env, BLOXBERG));
      assert.doesNotMatch(body, /\r|__[A-Z_]+__/, road);
      assert.equal(read(body), null, road);
      const second = body.replace('secrets:\n', 'secrets:\n   - name: SUITE2_KEY_TWO\n     kind: hybrid-kem-seed\n     key_type: MLKEM1024-P384\n');
      assert.notEqual(second, body, road);
      assert.equal(read(second), sk.form.texts.secondSeed.replace('<name>', 'SUITE2_KEY'), road);
    }
  }
});

test('build.js clears the seven records at its start, after the network check: a build that stops records no target', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-build-records-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const recorded = checks.BUILD_RECORD.map((k) => `${k}=old`).join('\n');
  fs.writeFileSync(path.join(work, '.env'), `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nVERSION=2\n${recorded}\n`);
  fs.writeFileSync(path.join(work, 'chain.json'), JSON.stringify(cutState()));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(service_type|esr_.*|ecld_.*)$/i.test(k)));
  const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'helpers', 'standin_chain_preload.js'), path.join(ROOT, 'build.js')],
    { cwd: work, encoding: 'utf8', env: { ...env, ECLD_STANDIN_CHAIN: path.join(work, 'chain.json') } });
  const after = fs.readFileSync(path.join(work, '.env'), 'utf8');
  for (const key of checks.BUILD_RECORD) assert.match(after, new RegExp(`^${key}=$`, 'm'), `${key}\n${r.stdout}${r.stderr}`);
  assert.match(after, /^VERSION=3$/m);
});

for (const road of ['nodenithy', 'pynithy']) test(`${road}/run.js makes the tests before its first send in their order: the records before anything starts, then the trustedzone, the LAS, the session name and the key sets before the registration`, () => {
  const src = fs.readFileSync(path.join(ROOT, road, 'run.js'), 'utf8');
  const at = (needle, from = 0) => { const i = src.indexOf(needle, from); assert.ok(i >= 0, needle); return i; };
  const main = at('const main = async () => {');
  const records = at('recordedTrustedzone = publishChecks.recordedTrustedzoneBuild(process.env);', main);
  const las = at('recordedLas = publishChecks.recordedLasBuild(process.env, row);', main);
  const target = at('publishChecks.targetRefusal(process.env, row)', main);
  assert.ok(at('recordedBuild = recordedSecurelockBuild(process.env);', main) < records && records < las && las < target);
  assert.ok(target < at('"v3" "checkSeeding"`', main) && target < at('new LocalKubo(', main) && target < at('new LocalRegistry(', main));
  const securelockGate = at('buildGateRefusal(recordedBuild, served, process.env.MRENCLAVE_SECURELOCK)', main);
  const inUse = at('sessionRegistry.bodyInUse(row, ENCLAVE_NAME_SECURELOCK', main);
  const trustedzone = at('publishChecks.trustedzoneBuildRefusal(recordedTrustedzone, servedTrustedzone,', main);
  const admission = at('publishChecks.admissionRefusal({', main);
  const lasHold = at("publishChecks.lasHold(row, recordedLas, () => servedDigest(localRegistry.image('etny-las'), dockerOutput));", main);
  const keySets = at('"v3" "checkKeySets"`', main);
  const hashed = at('hashForIpfs();\n', main);
  const registered = at('"v3" "registerImage"`', main);
  assert.ok(securelockGate < inUse && inUse < trustedzone && trustedzone < admission && admission < lasHold && lasHold < keySets
    && keySets < hashed && hashed < registered);
});
