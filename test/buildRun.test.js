// nodenithy/build.mjs run as a whole under the docker stand-in of
// helpers/build_standins.js, on a machine that holds a container named
// `registry` and an image named `my-etny-tool`: the build's docker commands
// in their order, its own registry on 127.0.0.1 at a port free there and its
// own read container, named ecld-build-<project>-*, the digests and
// measurements it records, the tree it copies out, and nothing of the
// machine's own named or removed; every step that fails ends the build with
// status 1 and its reason, nothing after it run but the removal of the
// build's registry and of the copy of src/serverless, and no target
// recorded; an interrupt, end or hang-up signal ends it with the same
// removals. No docker daemon, no chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers/build_run.js');

// Nothing of the machine's own was named or removed.
function untouched(r) {
  assert.ok('registry' in r.state.containers, 'the container registry stands');
  assert.ok('my-etny-tool:latest' in r.state.images && 'registry:2' in r.state.images, 'the images stand');
  const words = r.log.flat();
  assert.ok(!words.includes('registry'), 'no command names the container registry');
  assert.deepEqual(words.filter((word) => word.includes('my-etny-tool')), []);
  assert.deepEqual(r.log.filter((args) => ['ps', 'images', 'stop'].includes(args[0])), []);
}

// The build's own objects are gone: its registry, the tags of its address,
// the copy of src/serverless in the build's context.
function removed(p, r) {
  assert.ok(!(h.REGISTRY in r.state.containers), 'the build\'s registry is removed');
  const run = r.log.find((args) => args[0] === 'run' && args[1] === '-d');
  if (run) {
    const host = `127.0.0.1:${h.portOf(r.log)}`;
    assert.deepEqual(Object.keys(r.state.images).filter((ref) => ref.startsWith(host)), []);
  }
  assert.ok(!fs.existsSync(p.context), 'the copy of src/serverless is removed');
}

test('a build runs its commands on its own registry, records the seven records and the securelock\'s two, and touches nothing of the machine', (t) => {
  const p = h.project(t);
  if (!p) return;
  const r = h.build(p, h.machine());
  assert.equal(r.status, 0, r.out + r.err);
  const host = `127.0.0.1:${h.portOf(r.log)}`;
  assert.deepEqual(r.log, h.expected(host, p.tree));
  untouched(r);
  removed(p, r);
  assert.equal(h.envValue(r.envFile, 'SECURELOCK_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-securelock`]);
  assert.equal(h.envValue(r.envFile, 'TRUSTEDZONE_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-trustedzone`]);
  assert.equal(h.envValue(r.envFile, 'LAS_IMAGE_DIGEST'), r.state.pushed[`${host}/etny-las`]);
  assert.match(h.envValue(r.envFile, 'LAS_IMAGE_DIGEST'), /^sha256:[0-9a-f]{64}$/);
  assert.equal(h.envValue(r.envFile, 'TRUSTEDZONE_IMAGE_REF'), h.TRUSTEDZONE);
  assert.equal(h.envValue(r.envFile, 'MRENCLAVE_SECURELOCK_SIGNED'), h.SIGNED);
  assert.equal(h.envValue(r.envFile, 'MRENCLAVE_TRUSTEDZONE_SIGNED'), h.SIGNED);
  assert.deepEqual(['BUILD_NETWORK', 'BUILD_TEMPLATE', 'BUILD_STATE_REGISTRY'].map((k) => h.envValue(r.envFile, k)), ['Bloxberg_Testnet', 'Nodenithy', '']);
  const repositories = path.join(p.tree, 'docker', 'registry', 'v2', 'repositories');
  assert.deepEqual(fs.readdirSync(repositories).sort(), ['etny-las', 'etny-securelock', 'etny-trustedzone']);
  assert.equal(fs.readFileSync(path.join(repositories, 'etny-las', '_manifests', 'tags', 'latest', 'current', 'link'), 'utf8'),
    h.envValue(r.envFile, 'LAS_IMAGE_DIGEST'));
  assert.deepEqual(r.state.contexts, [['backend.js']], 'the build\'s context held src/serverless as it is');
  // The packages the securelock image lists, printed after its build.
  const notice = r.out.split('\n');
  const head = notice.indexOf('\u276f\u276f The packages the securelock\'s enclave holds, as npm ci installed them:');
  assert.ok(head >= 0, r.out);
  assert.deepEqual(notice.slice(head + 1, head + 3), h.PACKAGES.trim().split('\n').map((line) => `\t   ${line}`));
  assert.ok(head < notice.findIndex((line) => line.startsWith('\t\u2714  Securelock image ')));
});

test('a src/serverless that holds a package.json and no package-lock.json ends the build before any docker command; with both, the build\'s context holds the two', (t) => {
  const p = h.project(t);
  if (!p) return;
  fs.writeFileSync(path.join(p.serverless, 'package.json'), '{"name":"backend","version":"1.0.0","dependencies":{"left-pad":"1.3.0"}}\n');
  const refused = h.build(p, h.machine());
  assert.equal(refused.status, 1, refused.out + refused.err);
  assert.equal(refused.err.trim(), 'ERROR: src/serverless holds a package.json and no package-lock.json beside it, and the image installs '
    + 'the dApp\'s packages with npm ci from that lock file alone: run npm install in src/serverless, then build again.');
  assert.deepEqual(refused.log, []);
  fs.writeFileSync(path.join(p.serverless, 'package-lock.json'), '{"lockfileVersion":3,"requires":true,"packages":{}}\n');
  fs.writeFileSync(path.join(p.dir, '.env'), h.ENV_FILE);
  const built = h.build(p, h.machine());
  assert.equal(built.status, 0, built.out + built.err);
  assert.deepEqual(built.state.contexts, [['backend.js', 'package-lock.json', 'package.json']]);
});

test('with saved state on the build prints the functions a payload may call and the SDK\'s calls; an entry file the parser refuses ends it before docker runs; an empty table and a sample payload outside the form are warnings and the build goes on', (t) => {
  const p = h.project(t);
  if (!p) return;
  const SAVED = `${h.ENV_FILE}ESR_ENABLED=true\n`;
  const TABLE = [
    'Saved state is on: a payload of this dApp is one call of one of these functions, with literal values.',
    '  of src/serverless/backend.js: hello',
    '  of the SDK: ___etny_result___, ecldResult, ecld.result, esrFetch, ecld.fetch, taskCaller, esrOwner, esrAcl, esrNonce',
    'Any other payload ends with task code 5 (PAYLOAD_NOT_DEFINED).',
    'A name that is bound again when the backend loads is not called.',
  ];
  const tableIn = (out) => {
    const lines = out.split('\n');
    const at = lines.indexOf(TABLE[0]);
    return at === -1 ? [] : lines.slice(at, at + TABLE.length);
  };
  fs.writeFileSync(path.join(p.dir, '.env'), `${SAVED}ECLD_TEST_CODE=hello("World")\n`);
  const good = h.build(p, h.machine());
  assert.equal(good.status, 0, good.out + good.err);
  assert.deepEqual(tableIn(good.out), TABLE);
  assert.doesNotMatch(good.err, /WARNING: ECLD_TEST_CODE/);
  // A sample payload outside the form.
  fs.writeFileSync(path.join(p.dir, '.env'), `${SAVED}ECLD_TEST_CODE=hello(); "a script"\n`);
  const sample = h.build(p, h.machine());
  assert.equal(sample.status, 0, sample.out + sample.err);
  assert.ok(sample.err.includes('WARNING: ECLD_TEST_CODE is not a payload this dApp takes ("PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments"). The build goes on.'), sample.err);
  // An empty table.
  fs.writeFileSync(path.join(p.serverless, 'backend.js'), 'const hello = () => "Hello";\nmodule.exports = { hello };\n');
  fs.writeFileSync(path.join(p.dir, '.env'), SAVED);
  const empty = h.build(p, h.machine());
  assert.equal(empty.status, 0, empty.out + empty.err);
  assert.deepEqual(tableIn(empty.out)[1], '  of src/serverless/backend.js: none');
  assert.ok(empty.err.includes('WARNING: src/serverless/backend.js declares no function a payload can call. A function is called where the file declares it '
    + 'at its top as "function name(...)" or "async function name(...)" and exports it under that name.'), empty.err);
  // An entry file the parser refuses.
  fs.writeFileSync(path.join(p.serverless, 'backend.js'), 'module.exports = {};\nconst = 1;\nfunction hello() {}\n');
  fs.writeFileSync(path.join(p.dir, '.env'), SAVED);
  const refused = h.build(p, h.machine());
  assert.equal(refused.status, 1, refused.out + refused.err);
  assert.ok(refused.err.includes('ERROR: src/serverless/backend.js is not read as a script (line 2). With saved state on, a payload calls the functions '
    + 'this file declares, and none can be listed.'), refused.err);
  assert.deepEqual(refused.log, []);
  // Saved state off: no table.
  fs.writeFileSync(path.join(p.dir, '.env'), h.ENV_FILE);
  const off = h.build(p, h.machine());
  assert.deepEqual(tableIn(off.out), []);
});

test('every port a build publishes is on 127.0.0.1, and none is 5000 of every interface', (t) => {
  const p = h.project(t);
  if (!p) return;
  const r = h.build(p, h.machine());
  assert.equal(r.status, 0, r.out + r.err);
  const published = r.log.flatMap((args) => args.flatMap((word, i) => (word === '-p' ? [args[i + 1]] : [])));
  assert.equal(published.length, 1);
  for (const port of published) assert.match(port, /^127\.0\.0\.1:\d+:5000$/);
  assert.ok(!r.log.some((args) => args.join(' ').includes('-p 5000:5000')));
});

// (name, the pattern of the command that fails, what the build prints) of
// each step of a build, in order.
const STEPS = [
  ['the registry\'s start', '^run -d ', `ERROR: docker could not start ${h.REGISTRY_IMAGE}: the stand-in fails it`],
  ['the trustedzone\'s pull', `^pull ${h.TRUSTEDZONE}$`, `ERROR: docker pull ${h.TRUSTEDZONE} exited with 1`],
  ['the securelock\'s build', '^build ', 'ERROR: docker build --build-arg'],
  ['the read of the securelock\'s packages', ' etny-securelock:latest /securelock_packages.txt$',
    'ERROR: docker run --rm --name ecld-build-demo-read --entrypoint cat etny-securelock:latest /securelock_packages.txt exited with 1: the stand-in fails it'],
  ['the securelock\'s tag', '^tag etny-securelock:latest ', 'ERROR: docker tag etny-securelock:latest 127.0.0.1:'],
  ['the securelock\'s push', '^push \\S+/etny-securelock:latest$', '/etny-securelock:latest exited with 1'],
  ['the securelock\'s digest', '^inspect \\S+/etny-securelock ', '/etny-securelock --format {{range .RepoDigests}}{{println .}}{{end}} exited with 1: the stand-in fails it'],
  ['the securelock\'s measurement', ' etny-securelock:latest /signed_mrenclave.txt$', 'ERROR: the securelock image holds no signed MRENCLAVE in /signed_mrenclave.txt (got \'docker run --rm --name ecld-build-demo-read'],
  ['the trustedzone\'s tag', `^tag ${h.TRUSTEDZONE} `, `ERROR: docker tag ${h.TRUSTEDZONE} 127.0.0.1:`],
  ['the trustedzone\'s push', '^push \\S+/etny-trustedzone:latest$', '/etny-trustedzone:latest exited with 1'],
  ['the trustedzone\'s digest', '^inspect \\S+/etny-trustedzone ', '/etny-trustedzone --format {{range .RepoDigests}}{{println .}}{{end}} exited with 1: the stand-in fails it'],
  ['the trustedzone\'s measurement', `${h.TRUSTEDZONE} /signed_mrenclave.txt$`, 'ERROR: the trustedzone image holds no signed MRENCLAVE in /signed_mrenclave.txt (got \'docker run --rm --name ecld-build-demo-read'],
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
  SECURELOCK_IMAGE_DIGEST: 7, MRENCLAVE_SECURELOCK_SIGNED: 7,
  TRUSTEDZONE_IMAGE_REF: 11, TRUSTEDZONE_IMAGE_DIGEST: 11, MRENCLAVE_TRUSTEDZONE_SIGNED: 11,
  LAS_IMAGE_DIGEST: 15,
};

test('a step that fails ends the build with status 1 and its reason, runs nothing after it but the removal of the build\'s objects, and records no target', (t) => {
  const p = h.project(t);
  if (!p) return;
  for (const [step, [name, fails, reason]] of STEPS.entries()) {
    fs.writeFileSync(path.join(p.dir, '.env'), h.ENV_FILE);
    const r = h.build(p, h.machine({ fails }));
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
  }
});

test('a build ended by an interrupt, end or hang-up signal leaves no registry and no copy of src/serverless, and records no target', (t) => {
  const p = h.project(t);
  if (!p) return;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    fs.writeFileSync(path.join(p.dir, '.env'), h.ENV_FILE);
    const r = h.build(p, h.machine({ interrupt: { at: '^build ', signal } }));
    assert.equal(r.status, 130, `${signal}\n${r.out}${r.err}`);
    const at = r.log.findIndex((args) => args[0] === 'build');
    const host = `127.0.0.1:${h.portOf(r.log)}`;
    assert.deepEqual(r.log.slice(at + 1), [['rm', '-f', '-v', h.REGISTRY], ['rmi', `${host}/etny-las`, `${host}/etny-securelock`, `${host}/etny-trustedzone`]], signal);
    assert.deepEqual(r.state.contexts, [], 'the signal came before the context was read');
    untouched(r);
    removed(p, r);
    assert.equal(h.envValue(r.envFile, 'BUILD_NETWORK'), undefined, signal);
  }
});

test('a build that fails after the copy leaves no file of src/serverless in the build\'s context, and a file deleted from src/serverless is not in the next build\'s context', (t) => {
  const p = h.project(t);
  if (!p) return;
  fs.writeFileSync(path.join(p.serverless, 'api-token.txt'), 'a value of the developer\'s\n');
  const failedBuild = h.build(p, h.machine({ fails: '^tag etny-securelock:latest ' }));
  assert.equal(failedBuild.status, 1, failedBuild.out + failedBuild.err);
  assert.deepEqual(failedBuild.state.contexts, [['api-token.txt', 'backend.js']]);
  assert.ok(!fs.existsSync(p.context));
  fs.rmSync(path.join(p.serverless, 'api-token.txt'));
  fs.mkdirSync(p.context, { recursive: true });
  fs.writeFileSync(path.join(p.context, 'api-token.txt'), 'left in the build\'s context\n');
  fs.writeFileSync(path.join(p.dir, '.env'), h.ENV_FILE);
  const next = h.build(p, h.machine());
  assert.equal(next.status, 0, next.out + next.err);
  assert.deepEqual(next.state.contexts, [['backend.js']]);
  assert.ok(!fs.existsSync(p.context));
});

test('a subfolder of src/serverless is copied into the build\'s context with its files', (t) => {
  const p = h.project(t);
  if (!p) return;
  fs.mkdirSync(path.join(p.serverless, 'lib', 'data'), { recursive: true });
  fs.writeFileSync(path.join(p.serverless, 'lib', 'util.js'), 'module.exports = {};\n');
  fs.writeFileSync(path.join(p.serverless, 'lib', 'data', 'table.csv'), 'a,b\n');
  const r = h.build(p, h.machine());
  assert.equal(r.status, 0, r.out + r.err);
  assert.deepEqual(r.state.contexts, [['backend.js', 'lib/', 'lib/data/', 'lib/data/table.csv', 'lib/util.js']]);
});
