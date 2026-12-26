// pynithy/build.mjs run as a whole under the docker stand-in of
// helpers/build_standins.js, on a machine that holds a container named
// `registry` and an image named `my-etny-tool`, as ethernity-cloud-sdk-py's
// tests of its build run that build (tests/test_build_docker.py,
// tests/test_build_image.py): the build's docker commands in the Python
// SDK's order, its own registry on 127.0.0.1 at a port free there and its
// own read container, named ecld-build-<project>-*, the three images it
// builds over its staged directory, the digests and measurements it records,
// the tree it copies out, and nothing of the machine's own named or removed;
// the staged directory name by name; every step that fails ends the build
// with status 1 and its reason, nothing after it run but the removal of the
// build's registry and of the staged directory, and no target recorded; an
// interrupt, end or hang-up signal ends it with the same removals; the
// package's mirror of the Python SDK's securelock is the same, byte for
// byte, after every build. pynithy/securelockDockerfile.js renders the
// mirror's Dockerfile.tpl on a row that attests and on a twin, with saved
// state on and off. No docker daemon, no chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers/build_run.js');
const { renderSecurelockDockerfile, renderBaseDockerfile } = require('../pynithy/securelockDockerfile.js');
const { PYTHON_NOT_READ } = require('../pynithy/pythonBackend.js');
const { dockerfileValues } = require('../buildTarget.js');
const networks = require('../networks.js');

const ROOT = path.join(__dirname, '..');
const MIRROR = path.join(ROOT, 'pynithy', 'build', 'securelock');
const BLOXBERG = networks.rowOf('Bloxberg_Testnet');
const TWIN = networks.rowOf('Bloxberg_Testnet_Unsafe');
const ENV_FILE = h.envFileOf('Pynithy');
const PACKAGES_HEAD = '\u276f\u276f The packages the securelock\'s enclave holds, as pip resolved them:';
const BAKED_HEAD = '\u276f\u276f The files of src/serverless the securelock\'s image holds, published and readable by anyone:';
const TEMPLATE_FILES = ['Dockerfile.serverless', '__init__.py', 'backend.py', 'requirements.txt'];
const BASE_FROM = 'FROM registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/apps:'
  + 'python-3.14.6-alpine3.24-scone6.0.7@sha256:55b63a0ad36d77b30aec17a96db0a7dc44b0667c6e132f6b2b8e869c2adddf89 AS release';
// The files of /etny-securelock in the enclave's root of a hello-world
// project (the Python SDK's tests/test_build_image.py ENCLAVE_FILES) less
// securelock.py, which the image's build renders, and
// fixed-start/openssl.cnf, which it makes.
const ENCLAVE_FILES = [
  'abi/etnyImplementationV2.abi', 'abi/image_registry.abi', 'answered.py', 'bounded_http.py', 'chain_rpc.py',
  'ecld_state.py', 'esr.abi', 'esr_wallet.py', 'etny_exec.py', 'etny_session_exec.py',
  'get_sgx_report.so', 'log_text.py', 'models.py', 'payload_form.py',
  'securelock_probe.py', 'serverless/Dockerfile.serverless', 'serverless/__init__.py', 'serverless/backend.py',
  'serverless/requirements.txt', 'suite2_handover.py', 'suite2_hpke.py', 'suite2_kem.py', 'suite2_key_set.py',
  'swift_stream_service.py', 'task_digest.py',
];
// The build's context at the securelock's docker build, file by file.
const STAGED = [
  'Dockerfile', 'Dockerfile.base', 'Dockerfile.base.tpl', 'Dockerfile.tpl', 'requirements.txt',
  'fixed-start/elf_needed.sh', 'fixed-start/fixed_start.c', 'fixed-start/securelock.h', 'fixed-start/tree_digest.sh',
  'scripts/binary-fs-build.sh', 'scripts/enclave-root.sh', 'scripts/pyfreeze.sh',
  ...ENCLAVE_FILES.map((file) => `src/${file}`),
  'template/securelock.py.tmpl',
].sort();

const project = (t) => h.project(t, 'Pynithy');
const machine = (extra = {}) => h.machine({ packages: h.PIP_PACKAGES, ...extra });
const files = (listing) => listing.filter((entry) => !entry.endsWith('/')).sort();
const put = (root, rel, content = 'x\n') => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
};
// The record of the build of `tag` the stand-in kept.
const builtWith = (r, tag) => r.state.builds.find((b) => b.tag === tag);

// The SHA-256 of every file below `dir`, by its path.
function digests(dir, rel = '') {
  return Object.fromEntries(fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return Object.entries(digests(dir, at));
    return [[at, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, at))).digest('hex')]];
  }));
}

// Nothing of the machine's own was named or removed.
function untouched(r) {
  assert.ok('registry' in r.state.containers, 'the container registry stands');
  assert.ok('my-etny-tool:latest' in r.state.images && 'registry:2' in r.state.images, 'the images stand');
  const words = r.log.flat();
  assert.ok(!words.includes('registry'), 'no command names the container registry');
  assert.deepEqual(words.filter((word) => word.includes('my-etny-tool')), []);
  assert.deepEqual(r.log.filter((args) => ['ps', 'images', 'stop'].includes(args[0])), []);
  assert.deepEqual(words.filter((word) => word.includes('localhost:5000')), []);
}

// The build's own objects are gone: its registry, the tags of its address,
// the staged directory.
function removed(p, r) {
  assert.ok(!(h.REGISTRY in r.state.containers), 'the build\'s registry is removed');
  if (r.log.some((args) => args[0] === 'run' && args[1] === '-d')) {
    const host = `127.0.0.1:${h.portOf(r.log)}`;
    assert.deepEqual(Object.keys(r.state.images).filter((ref) => ref.startsWith(host)), []);
  }
  assert.ok(!fs.existsSync(p.context), 'the staged directory is removed');
}

test('a build runs its commands in the Python SDK\'s order on its own registry, over its staged directory, records the seven records and the securelock\'s two, and touches nothing of the machine', (t) => {
  const p = project(t);
  if (!p) return;
  const mirror = digests(p.mirror);
  const r = h.build(p, machine());
  assert.equal(r.status, 0, r.out + r.err);
  const host = `127.0.0.1:${h.portOf(r.log)}`;
  assert.deepEqual(r.log, h.expectedPynithy(host, p.tree));
  untouched(r);
  removed(p, r);
  assert.deepEqual(digests(p.mirror), mirror, 'the package\'s mirror is as it was');
  // Every port published is on 127.0.0.1.
  const published = r.log.flatMap((args) => args.flatMap((word, i) => (word === '-p' ? [args[i + 1]] : [])));
  assert.deepEqual(published, [`${host}:5000`]);
  // The images it leaves in the machine's store: the three it builds, beside what it pulled.
  for (const image of ['etny-securelock-base:latest', 'etny-securelock-serverless:latest', 'etny-securelock:latest']) assert.ok(image in r.state.images, image);
  assert.deepEqual(r.state.builds.map((b) => [b.file, b.tag]), [
    ['Dockerfile.base', 'etny-securelock-base:latest'],
    ['src/serverless/Dockerfile.serverless', 'etny-securelock-serverless:latest'],
    ['Dockerfile', 'etny-securelock:latest'],
  ]);
  assert.equal(h.envValue(r.envFile, 'SECURELOCK_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-securelock`]);
  assert.equal(h.envValue(r.envFile, 'TRUSTEDZONE_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-trustedzone`]);
  assert.equal(h.envValue(r.envFile, 'LAS_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-las`]);
  assert.match(h.envValue(r.envFile, 'LAS_IMAGE_DIGEST'), /^sha256:[0-9a-f]{64}$/);
  assert.equal(h.envValue(r.envFile, 'TRUSTEDZONE_IMAGE_REF'), h.PYNITHY_TRUSTEDZONE);
  assert.equal(h.envValue(r.envFile, 'MRENCLAVE_SECURELOCK_SIGNED'), h.SIGNED);
  assert.equal(h.envValue(r.envFile, 'MRENCLAVE_TRUSTEDZONE_SIGNED'), h.SIGNED);
  assert.deepEqual(['BUILD_NETWORK', 'BUILD_TEMPLATE', 'BUILD_STATE_REGISTRY'].map((k) => h.envValue(r.envFile, k)), ['Bloxberg_Testnet', 'Pynithy', '']);
  assert.equal(h.envValue(r.envFile, 'ENCLAVE_NAME_SECURELOCK'), 'demo_SECURELOCK_V3_testnet_1');
  assert.equal(h.envValue(r.envFile, 'ENCLAVE_NAME_TRUSTEDZONE'), 'etny-pynithy-testnet-pox20');
  assert.equal(h.envValue(r.envFile, 'TRUSTED_ZONE_IMAGE'), 'etny-pynithy-testnet-pox20');
  const repositories = path.join(p.tree, 'docker', 'registry', 'v2', 'repositories');
  assert.deepEqual(fs.readdirSync(repositories).sort(), ['etny-las', 'etny-securelock', 'etny-trustedzone']);
  // The files it bakes and the packages the securelock image lists, printed.
  const out = r.out.split('\n');
  const baked = out.indexOf(BAKED_HEAD);
  assert.ok(baked >= 0, r.out);
  assert.deepEqual(out.slice(baked + 1, baked + 1 + TEMPLATE_FILES.length), TEMPLATE_FILES.map((name) => `\t   src/serverless/${name}`));
  const head = out.indexOf(PACKAGES_HEAD);
  assert.ok(head >= 0, r.out);
  assert.deepEqual(out.slice(head + 1, head + 3), h.PIP_PACKAGES.trim().split('\n').map((line) => `\t   ${line}`));
  assert.ok(head < out.findIndex((line) => line.startsWith('\t\u2714  Securelock image ')));
  assert.ok(!r.out.includes(PYTHON_NOT_READ), 'saved state is off');
});

test('the staged directory at the securelock\'s build holds the Python SDK\'s files name by name: the template under template/, requirements.txt, three scripts, fixed-start/ and the enclave\'s files, a project\'s __pycache__ left out', (t) => {
  const p = project(t);
  if (!p) return;
  put(p.serverless, '__pycache__/backend.cpython-314.pyc', Buffer.from([0x61, 0x0d, 0x0d, 0x0a]));
  const r = h.build(p, machine());
  assert.equal(r.status, 0, r.out + r.err);
  const securelock = builtWith(r, 'etny-securelock:latest');
  assert.deepEqual(files(securelock.context), STAGED);
  for (const absent of ['src/securelock.py.tmpl', 'scripts/README-keygen.md', 'scripts/get_keygen_so.sh']) assert.ok(!securelock.context.includes(absent), absent);
  assert.ok(!securelock.context.some((entry) => entry.includes('__pycache__')), securelock.context.join('\n'));
  assert.ok(!r.out.includes('__pycache__'), 'no __pycache__ is printed');
  // The base's build reads the rendered Dockerfile.base: the SCONE Python base by its digest.
  const base = builtWith(r, 'etny-securelock-base:latest');
  assert.deepEqual(base.dockerfile.split('\n').filter((line) => line.startsWith('FROM ')), [BASE_FROM]);
  // The securelock's Dockerfile is the mirror's Dockerfile.tpl rendered for the build's row.
  assert.doesNotMatch(securelock.dockerfile, /__[A-Z][A-Z0-9_]*__/);
  assert.equal(securelock.dockerfile, renderSecurelockDockerfile(fs.readFileSync(path.join(MIRROR, 'Dockerfile.tpl'), 'utf8'),
    dockerfileValues({ row: BLOXBERG, trustedzone: 'etny-pynithy-testnet-pox20', stateRegistry: '' },
      { enclaveName: 'demo_SECURELOCK_V3_testnet_1', memory: '1024M' })));
});

test('a project without Dockerfile.serverless and requirements.txt builds: the base is tagged as the serverless image, and the context holds no requirements.txt of the dApp\'s', (t) => {
  const p = project(t);
  if (!p) return;
  fs.rmSync(path.join(p.serverless, 'Dockerfile.serverless'));
  fs.rmSync(path.join(p.serverless, 'requirements.txt'));
  const r = h.build(p, machine());
  assert.equal(r.status, 0, r.out + r.err);
  assert.deepEqual(r.log, h.expectedPynithy(`127.0.0.1:${h.portOf(r.log)}`, p.tree, { serverless: false }));
  const context = files(builtWith(r, 'etny-securelock:latest').context);
  assert.deepEqual(context.filter((file) => file.startsWith('src/serverless/')), ['src/serverless/__init__.py', 'src/serverless/backend.py']);
  assert.ok(context.includes('requirements.txt'), 'the securelock\'s own list stands');
  // The tag's failure ends the build as any step's does.
  fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE);
  const failed = h.build(p, machine({ fails: '^tag etny-securelock-base:latest ' }));
  assert.equal(failed.status, 1, failed.out + failed.err);
  assert.ok(failed.err.includes('ERROR: docker tag etny-securelock-base:latest etny-securelock-serverless:latest exited with 1'), failed.err);
  removed(p, failed);
});

// (name, the pattern of the command that fails, what the build prints) of
// each step of a build, in order.
const STEPS = [
  ['the registry\'s start', '^run -d ', `ERROR: docker could not start ${h.REGISTRY_IMAGE}: the stand-in fails it`],
  ['the base\'s build', '^build -f Dockerfile\\.base ', 'ERROR: docker build -f Dockerfile.base -t etny-securelock-base:latest . exited with 1'],
  ['the serverless image\'s build', '^build -f src/serverless/Dockerfile\\.serverless ',
    'ERROR: docker build -f src/serverless/Dockerfile.serverless -t etny-securelock-serverless:latest . exited with 1'],
  ['the securelock\'s build', '^build --build-arg ', 'ERROR: docker build --build-arg SECURELOCK_SESSION=demo_SECURELOCK_V3_testnet_1 -t etny-securelock:latest . exited with 1'],
  ['the read of the securelock\'s packages', ' etny-securelock:latest /securelock_packages.txt$',
    'ERROR: docker run --rm --name ecld-build-demo-read --entrypoint cat etny-securelock:latest /securelock_packages.txt exited with 1: the stand-in fails it'],
  ['the securelock\'s tag', '^tag etny-securelock:latest ', 'ERROR: docker tag etny-securelock:latest 127.0.0.1:'],
  ['the securelock\'s push', '^push \\S+/etny-securelock:latest$', '/etny-securelock:latest exited with 1'],
  ['the securelock\'s digest', '^inspect \\S+/etny-securelock ', '/etny-securelock --format {{range .RepoDigests}}{{println .}}{{end}} exited with 1: the stand-in fails it'],
  ['the securelock\'s measurement', ' etny-securelock:latest /signed_mrenclave.txt$', 'ERROR: the securelock image holds no signed MRENCLAVE in /signed_mrenclave.txt (got \'docker run --rm --name ecld-build-demo-read'],
  ['the trustedzone\'s pull', `^pull ${h.PYNITHY_TRUSTEDZONE}$`, `ERROR: docker pull ${h.PYNITHY_TRUSTEDZONE} exited with 1`],
  ['the trustedzone\'s tag', `^tag ${h.PYNITHY_TRUSTEDZONE} `, `ERROR: docker tag ${h.PYNITHY_TRUSTEDZONE} 127.0.0.1:`],
  ['the trustedzone\'s push', '^push \\S+/etny-trustedzone:latest$', '/etny-trustedzone:latest exited with 1'],
  ['the trustedzone\'s digest', '^inspect \\S+/etny-trustedzone ', '/etny-trustedzone --format {{range .RepoDigests}}{{println .}}{{end}} exited with 1: the stand-in fails it'],
  ['the trustedzone\'s measurement', `${h.PYNITHY_TRUSTEDZONE} /signed_mrenclave.txt$`, 'ERROR: the trustedzone image holds no signed MRENCLAVE in /signed_mrenclave.txt (got \'docker run --rm --name ecld-build-demo-read'],
  ['the LAS\'s pull', '^pull \\S+/las:', `ERROR: docker pull ${h.LAS} exited with 1`],
  ['the LAS\'s tag', '^tag \\S+/las:', `ERROR: docker tag ${h.LAS} 127.0.0.1:`],
  ['the LAS\'s push', '^push \\S+/etny-las:latest$', '/etny-las:latest exited with 1'],
  ['the LAS\'s digest', '^inspect \\S+/etny-las ', '/etny-las --format {{range .RepoDigests}}{{println .}}{{end}} exited with 1: the stand-in fails it'],
  ['the tree\'s copy', '^cp ', 'ERROR: docker could not copy the registry\'s storage to'],
];

// Each record of an image and the step of STEPS after which a build writes
// it: the securelock's after its measurement, the trustedzone's after
// theirs, the LAS's after its digest.
const WRITTEN_AFTER = {
  SECURELOCK_IMAGE_DIGEST: 8, MRENCLAVE_SECURELOCK_SIGNED: 8,
  TRUSTEDZONE_IMAGE_REF: 13, TRUSTEDZONE_IMAGE_DIGEST: 13, MRENCLAVE_TRUSTEDZONE_SIGNED: 13,
  LAS_IMAGE_DIGEST: 17,
};

test('a step that fails ends the build with status 1 and its reason, runs nothing after it but the removal of the build\'s objects, records no target and leaves the package\'s mirror as it was', (t) => {
  const p = project(t);
  if (!p) return;
  const mirror = digests(p.mirror);
  for (const [step, [name, fails, reason]] of STEPS.entries()) {
    fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE);
    const r = h.build(p, machine({ fails }));
    assert.equal(r.status, 1, `${name}\n${r.out}${r.err}`);
    assert.ok(r.err.includes(reason), `${name}: ${r.err}`);
    const failed = r.log.findIndex((args) => new RegExp(fails).test(args.join(' ')));
    assert.ok(failed >= 0, name);
    const after = r.log.slice(failed + 1);
    assert.deepEqual(after.filter((args) => !(args.join(' ') === `rm -f -v ${h.REGISTRY}` || args[0] === 'rmi')), [], `${name}: ${JSON.stringify(after)}`);
    assert.ok(after.some((args) => args.join(' ') === `rm -f -v ${h.REGISTRY}`), name);
    untouched(r);
    removed(p, r);
    for (const key of ['BUILD_NETWORK', 'BUILD_TEMPLATE', 'BUILD_STATE_REGISTRY']) assert.equal(h.envValue(r.envFile, key), undefined, `${name}: ${key}`);
    for (const [key, after] of Object.entries(WRITTEN_AFTER)) assert.equal(h.envValue(r.envFile, key) !== undefined, step > after, `${name}: ${key}`);
    assert.ok(!fs.existsSync(path.join(p.tree, 'docker')), name);
    assert.deepEqual(digests(p.mirror), mirror, `${name}: the package's mirror is as it was`);
  }
});

test('a build ended by an interrupt, end or hang-up signal leaves no registry and no staged directory, and records no target', (t) => {
  const p = project(t);
  if (!p) return;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE);
    const r = h.build(p, machine({ interrupt: { at: '^build -f Dockerfile\\.base ', signal } }));
    assert.equal(r.status, 130, `${signal}\n${r.out}${r.err}`);
    const at = r.log.findIndex((args) => args[0] === 'build');
    const host = `127.0.0.1:${h.portOf(r.log)}`;
    assert.deepEqual(r.log.slice(at + 1), [['rm', '-f', '-v', h.REGISTRY], ['rmi', `${host}/etny-las`, `${host}/etny-securelock`, `${host}/etny-trustedzone`]], signal);
    assert.deepEqual(r.state.builds, [], 'the signal came before the context was read');
    untouched(r);
    removed(p, r);
    assert.equal(h.envValue(r.envFile, 'BUILD_NETWORK'), undefined, signal);
  }
});

test('the heap is 1024M without ECLD_MEMORY_TO_ALLOCATE, whatever .env holds of a build before, and the variable\'s value with it', (t) => {
  const p = project(t);
  if (!p) return;
  for (const [env, extra, heap] of [
    [`${ENV_FILE}MEMORY_TO_ALLOCATE=256M\n`, {}, '1024M'],
    [ENV_FILE, {}, '1024M'],
    [`${ENV_FILE}MEMORY_TO_ALLOCATE=256M\n`, { ECLD_MEMORY_TO_ALLOCATE: ' 2G ' }, '2G'],
  ]) {
    fs.writeFileSync(path.join(p.dir, '.env'), env);
    const r = h.build(p, machine(), extra);
    assert.equal(r.status, 0, r.out + r.err);
    assert.equal(h.envValue(r.envFile, 'MEMORY_TO_ALLOCATE'), heap);
    const lines = builtWith(r, 'etny-securelock:latest').dockerfile.split('\n');
    assert.deepEqual(lines.filter((line) => line.startsWith('ENV SCONE_HEAP=')), [`ENV SCONE_HEAP=${heap}`, `ENV SCONE_HEAP=${heap}`]);
    assert.equal(lines.filter((line) => line.startsWith('RUN scone-signer sign ') && line.includes(` --heap=${heap} `)).length, 1);
  }
});

test('with saved state on the build prints PYTHON_NOT_READ once and no table of the backend, and bakes the row\'s state registry alone; with it off neither', (t) => {
  const p = project(t);
  if (!p) return;
  fs.writeFileSync(path.join(p.dir, '.env'), `${ENV_FILE}ESR_ENABLED=true\nESR_WALLET_ADDRESS=0x${'ab'.repeat(20)}\n`);
  const on = h.build(p, machine());
  assert.equal(on.status, 0, on.out + on.err);
  assert.equal(on.out.split('\n').filter((line) => line === PYTHON_NOT_READ).length, 1, on.out);
  assert.ok(!on.out.includes('Saved state is on'), 'no table of the backend');
  assert.equal(h.envValue(on.envFile, 'BUILD_STATE_REGISTRY'), BLOXBERG.stateRegistry);
  const esr = builtWith(on, 'etny-securelock:latest').dockerfile.split('\n').filter((line) => line.startsWith('ENV ESR_'));
  assert.deepEqual(esr, [`ENV ESR_CONTRACT_ADDRESS=${BLOXBERG.stateRegistry}`, `ENV ESR_CONTRACT_ADDRESS=${BLOXBERG.stateRegistry}`]);
  fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE);
  const off = h.build(p, machine());
  assert.equal(off.status, 0, off.out + off.err);
  assert.ok(!off.out.includes(PYTHON_NOT_READ));
  assert.deepEqual(builtWith(off, 'etny-securelock:latest').dockerfile.split('\n').filter((line) => line.startsWith('ENV ESR_')), []);
  assert.equal(PYTHON_NOT_READ, 'This command does not read Python: it lists no function of src/serverless/backend.py and checks no payload. '
    + 'With saved state on, the securelock takes one call of a function of that file, or of the SDK\'s result and read calls, with literal values.');
});

test('a project without src/serverless/backend.py, a package without get_sgx_report.so and a session name of other characters end the build with status 1 and their sentences, no image built', (t) => {
  const p = project(t);
  if (!p) return;
  fs.renameSync(path.join(p.serverless, 'backend.py'), path.join(p.serverless, 'backend.txt'));
  const noBackend = h.build(p, machine());
  assert.equal(noBackend.status, 1, noBackend.out + noBackend.err);
  assert.deepEqual(noBackend.err.split(/\r?\n/).filter(Boolean), [
    `ERROR: ${path.join('./src/serverless', 'backend.py')} not found.`,
    '       The securelock enclave loads your functions from src/serverless/backend.py.',
    '       Run ecld-init to scaffold it, or create the file before building.',
  ]);
  assert.deepEqual(noBackend.log, []);
  fs.renameSync(path.join(p.serverless, 'backend.txt'), path.join(p.serverless, 'backend.py'));
  const so = path.join(p.mirror, 'src', 'get_sgx_report.so');
  const kept = fs.readFileSync(so);
  fs.rmSync(so);
  fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE);
  const noModule = h.build(p, machine());
  assert.equal(noModule.status, 1, noModule.out + noModule.err);
  assert.deepEqual(noModule.err.split(/\r?\n/).filter(Boolean), [
    'ERROR: securelock/src/get_sgx_report.so not found.',
    '       The SDK ships the SGX key-gen module as a prebuilt .so, not source.',
    '       It is a build artifact of the etny-pynithy pipeline; copy it into',
    '       securelock/src/ (see scripts/README-keygen.md) before building.',
  ]);
  assert.deepEqual(noModule.log, []);
  assert.ok(!fs.existsSync(p.context));
  fs.writeFileSync(so, kept);
  fs.writeFileSync(path.join(p.dir, '.env'), ENV_FILE.replace('PROJECT_NAME=demo', 'PROJECT_NAME=my demo'));
  const name = h.build(p, machine());
  assert.equal(name.status, 1, name.out + name.err);
  assert.ok(name.err.includes('ERROR: the securelock\'s session name "my demo_SECURELOCK_V3_testnet_1" is not letters, digits, dots, dashes and underscores alone.'), name.err);
  assert.deepEqual(name.state.builds, []);
  assert.equal(h.envValue(name.envFile, 'ENCLAVE_NAME_SECURELOCK'), undefined);
  removed(p, name);
});

// The stages of a Dockerfile, by name, the last, unnamed, one "final":
// { image: what its FROM names, text }.
function stages(dockerfile) {
  const found = {};
  for (const text of dockerfile.split(/^(?=FROM )/m)) {
    const m = /^FROM (\S+)(?: AS (\S+))?\n/.exec(text);
    if (m) found[m[2] || 'final'] = { image: m[1], text };
  }
  return found;
}

test('the Dockerfile of the mirror\'s Dockerfile.tpl, on a row that attests and on a twin, with saved state on and off: no token, the heap and dlopen in the signing and the final stage, the ESR line in both with saved state on alone, the sign line once and --production off a twin alone, every FROM of an image the build does not make by its digest', () => {
  const template = fs.readFileSync(path.join(MIRROR, 'Dockerfile.tpl'), 'utf8');
  const made = ['etny-securelock-base', 'etny-securelock-serverless'];
  for (const [where, row] of [['a row that attests', BLOXBERG], ['a twin', TWIN]]) {
    for (const stateRegistry of [BLOXBERG.stateRegistry, '']) {
      const trustedzone = networks.trustedzoneOf(row, 'Pynithy');
      const dockerfile = renderSecurelockDockerfile(template, dockerfileValues({ row, trustedzone, stateRegistry },
        { enclaveName: 'demo_SECURELOCK_V3_testnet_1', memory: '1024M' }));
      const name = `${where}, saved state ${stateRegistry ? 'on' : 'off'}`;
      assert.doesNotMatch(dockerfile, /__[A-Z][A-Z0-9_]*__/, name);
      const st = stages(dockerfile);
      assert.deepEqual(Object.keys(st), ['build-sgx-module', 'pyfreeze', 'binfs', 'signing-key', 'signing', 'final'], name);
      for (const stage of ['signing', 'final']) {
        const lines = st[stage].text.split('\n');
        assert.ok(lines.includes('ENV SCONE_ALLOW_DLOPEN=1'), `${name}: ${stage}`);
        assert.ok(lines.includes('ENV SCONE_HEAP=1024M'), `${name}: ${stage}`);
        assert.deepEqual(lines.filter((line) => line.startsWith('ENV ESR_')), stateRegistry ? [`ENV ESR_CONTRACT_ADDRESS=${stateRegistry}`] : [], `${name}: ${stage}`);
      }
      const sign = dockerfile.split('\n').filter((line) => line.startsWith('RUN scone-signer sign '));
      assert.deepEqual(sign, [`RUN scone-signer sign --key=/enclave-key.pem --env --heap=1024M --stack=4M --tcs=64 --dlopen=1 `
        + `--extensions=/lib/libbinary-fs.so${row.twinOf ? '' : ' --production'} /usr/local/bin/python`], name);
      assert.ok(st.signing.text.includes(sign[0]), name);
      for (const [stage, { image }] of Object.entries(st)) {
        if (!made.includes(image)) assert.match(image, /@sha256:[0-9a-f]{64}$/, `${name}: ${stage}`);
      }
      // The signing key is made in a stage of its own, read in the signing stage alone.
      assert.deepEqual(Object.entries(st).filter(([, s]) => s.text.includes('/enclave-key.pem')).map(([stage]) => stage), ['signing-key', 'signing'], name);
      for (const line of [`ENV TRUSTED_ZONE_IMAGE=${trustedzone}`, `ENV BUCKET_NAME=${trustedzone}-v3`, `ENV NETWORK_TYPE=${row.networkType}`,
        'ENV SECURELOCK_SESSION=demo_SECURELOCK_V3_testnet_1', `ENV CHAIN_ID=${row.chainId}`, `ENV RPC_URL=${row.rpcUrl}`,
        `ENV SMART_CONTRACT_ADDRESS=${row.pox}`, `ENV IMAGE_REGISTRY_ADDRESS=${row.imageRegistry}`, `ENV VALIDATOR_REGISTRY_ADDRESS=${row.validatorRegistry}`]) {
        assert.ok(dockerfile.split('\n').includes(line), `${name}: ${line}`);
      }
      assert.ok(dockerfile.includes('-DFIXED_START_SESSION=\'"demo_SECURELOCK_V3_testnet_1"\''), name);
    }
  }
  const base = renderBaseDockerfile(fs.readFileSync(path.join(MIRROR, 'Dockerfile.base.tpl'), 'utf8'));
  assert.doesNotMatch(base, /__[A-Z][A-Z0-9_]*__/);
  assert.deepEqual(base.split('\n').filter((line) => line.startsWith('FROM ')), [BASE_FROM]);
});

test('a session name that is not letters, digits, dots, dashes and underscores is not rendered into the Dockerfile', () => {
  const template = fs.readFileSync(path.join(MIRROR, 'Dockerfile.tpl'), 'utf8');
  const target = { row: BLOXBERG, trustedzone: 'etny-pynithy-testnet-pox20', stateRegistry: '' };
  for (const enclaveName of ['a b', 'a"b', "a'b", 'a\\b', 'a$b', 'a/b', '']) {
    assert.throws(() => renderSecurelockDockerfile(template, dockerfileValues(target, { enclaveName, memory: '1024M' })),
      /the session name/, JSON.stringify(enclaveName));
  }
});
