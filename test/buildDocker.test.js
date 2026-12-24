// The docker commands of ecld-build (buildDocker.js), each from an argument
// list without a shell: a command that exits other than 0 throws its reason,
// with docker's error output where it was captured; a push tags and pushes
// with the tag latest; the digest of a push is the RepoDigest of the
// registry's own repository; an image's file is read in the build's read
// container, removed before the read; the signed measurement is the first
// 64-hex token of /signed_mrenclave.txt and none is taken out of a failed
// read; the LAS is pulled by its tag and digest and pushed on every row but a
// twin, whose tree carries none. No docker: child_process.spawnSync is
// replaced by a recorder for each test.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const networks = require('../networks.js');
const buildDocker = require('../buildDocker.js');

const DIGEST = `sha256:${'ab'.repeat(32)}`;
const SIGNED = '81a7f8e8' + '0'.repeat(56);
const HOST = '127.0.0.1:49153';
const FORMAT = '{{range .RepoDigests}}{{println .}}{{end}}';
// The LAS, pulled by its tag and digest: the Python SDK's figure.
const LAS = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/las:scone6.0.7'
  + '@sha256:ef62f107aa9b8c72444b334e5f654b5c6728aa76f5a48bb2da63aa90d99f10c8';
const registry = { image: (repository) => `${HOST}/${repository}` };

// Replaces child_process.spawnSync for the test: each docker call is
// recorded with its options and answered by `answer(args)` ({ status,
// stdout, stderr, error }, status 0 and no output by default).
function recorder(t, answer = () => ({})) {
  const calls = [];
  t.mock.method(childProcess, 'spawnSync', (file, args, options) => {
    assert.equal(file, 'docker');
    calls.push({ args, options });
    const a = { status: 0, stdout: '', stderr: '', ...answer(args) };
    return { status: a.status, signal: null, error: a.error, stdout: a.stdout, stderr: a.stderr };
  });
  return calls;
}

test('a docker command runs from its argument list, its output to the terminal or captured', (t) => {
  const calls = recorder(t, () => ({ stdout: 'out\n' }));
  assert.equal(buildDocker.docker(['pull', 'a b']), '');
  assert.equal(buildDocker.docker(['inspect', 'x'], { capture: true }), 'out\n');
  assert.deepEqual(calls.map((c) => c.args), [['pull', 'a b'], ['inspect', 'x']]);
  assert.equal(calls[0].options.stdio, 'inherit');
  assert.deepEqual(calls[1].options.stdio, ['ignore', 'pipe', 'pipe']);
  assert.equal(calls[0].options.shell, undefined);
});

test('a docker command that exits other than 0 throws BuildError naming it, its status and, where captured, docker\'s error output', (t) => {
  recorder(t, (args) => (args[0] === 'push' ? { status: 1, stderr: 'denied' } : { status: 125, stderr: ' no such image \n' }));
  assert.throws(() => buildDocker.docker(['push', 'r/x:latest']), (e) => e instanceof buildDocker.BuildError && e.message === 'docker push r/x:latest exited with 1');
  assert.throws(() => buildDocker.docker(['inspect', 'x'], { capture: true }), { message: 'docker inspect x exited with 125: no such image' });
});

test('a docker that cannot be run throws BuildError naming why', (t) => {
  recorder(t, () => ({ status: null, error: new Error('spawnSync docker ENOENT') }));
  assert.throws(() => buildDocker.docker(['pull', 'x']), { message: 'docker pull x could not be run: spawnSync docker ENOENT' });
});

test('a push tags the image as the repository of the registry with the tag latest and pushes that reference', (t) => {
  const calls = recorder(t);
  assert.equal(buildDocker.push('etny-securelock:latest', registry, 'etny-securelock'), `${HOST}/etny-securelock:latest`);
  assert.deepEqual(calls.map((c) => c.args), [['tag', 'etny-securelock:latest', `${HOST}/etny-securelock:latest`], ['push', `${HOST}/etny-securelock:latest`]]);
});

test('the digest of a push is the RepoDigest of the registry\'s repository among several; none ends the build naming what docker printed', (t) => {
  const image = `${HOST}/etny-securelock`;
  const answers = [`localhost:5000/etny-securelock@sha256:${'ff'.repeat(32)}\n${image}@${DIGEST}\n`, '\n', `alpine@sha256:${'d9'.repeat(32)}\n`];
  const calls = recorder(t, () => ({ stdout: answers.shift() }));
  assert.equal(buildDocker.pushedDigest(image), DIGEST);
  assert.deepEqual(calls[0].args, ['inspect', image, '--format', FORMAT]);
  assert.throws(() => buildDocker.pushedDigest(image), { message: `docker records no digest of ${image} after the push (got '').` });
  assert.throws(() => buildDocker.pushedDigest(image), { message: `docker records no digest of ${image} after the push (got 'alpine@sha256:${'d9'.repeat(32)}').` });
});

test('an image\'s file is read with cat in the build\'s read container, removed before the read; a container left by no read is no failure', (t) => {
  const calls = recorder(t, (args) => (args[0] === 'rm' ? { status: 1, stderr: 'No such container' } : { stdout: `${SIGNED}\n` }));
  assert.equal(buildDocker.readContainer('accept m3'), 'ecld-build-accept-m3-read');
  assert.equal(buildDocker.imageFile('accept m3', 'etny-securelock:latest', '/signed_mrenclave.txt'), `${SIGNED}\n`);
  assert.deepEqual(calls.map((c) => c.args), [
    ['rm', '-f', 'ecld-build-accept-m3-read'],
    ['run', '--rm', '--name', 'ecld-build-accept-m3-read', '--entrypoint', 'cat', 'etny-securelock:latest', '/signed_mrenclave.txt'],
  ]);
});

test('the signed measurement is the first 64-hex token of the image\'s /signed_mrenclave.txt; a file without one and a failed read end the build', (t) => {
  const reads = [`SIGNED_MRENCLAVE=${SIGNED}\n`, "cat: can't open '/signed_mrenclave.txt': No such file or directory"];
  recorder(t, (args) => {
    if (args[0] === 'rm') return {};
    if (args.includes('fails:latest')) return { status: 1, stderr: `pull access denied ${'ee'.repeat(32)}` };
    return { stdout: reads.shift() };
  });
  assert.equal(buildDocker.signedMrenclave('demo', 'etny-securelock:latest', 'securelock'), SIGNED);
  assert.throws(() => buildDocker.signedMrenclave('demo', 'etny-securelock:latest', 'securelock'),
    { message: "the securelock image holds no signed MRENCLAVE in /signed_mrenclave.txt (got 'cat: can't open '/signed_mrenclave.txt': No such file or directory')." });
  assert.throws(() => buildDocker.signedMrenclave('demo', 'fails:latest', 'trustedzone'), {
    message: `the trustedzone image holds no signed MRENCLAVE in /signed_mrenclave.txt (got 'docker run --rm --name ecld-build-demo-read --entrypoint cat fails:latest /signed_mrenclave.txt exited with 1: pull access denied ${'ee'.repeat(32)}').`,
  });
});

test('the image a build pushed is recorded by the digest of its push and the measurement it is signed with', (t) => {
  const calls = recorder(t, (args) => (args[0] === 'inspect' ? { stdout: `${HOST}/etny-trustedzone@${DIGEST}\n` } : { stdout: `${SIGNED}\n` }));
  assert.deepEqual(buildDocker.pushedImage('demo', `${HOST}/etny-trustedzone`, 'tz:tag', 'trustedzone'), { digest: DIGEST, signed: SIGNED });
  assert.deepEqual(calls.map((c) => c.args[0]), ['inspect', 'rm', 'run']);
  assert.equal(calls[2].args[calls[2].args.length - 2], 'tz:tag');
});

test('the LAS is pulled by its tag and digest and pushed into the tree on every row but a twin, whose tree carries none and which pulls none', (t) => {
  assert.equal(buildDocker.LAS_IMAGE, LAS);
  const twins = networks.ROWS.filter((row) => row.twinOf);
  const others = networks.ROWS.filter((row) => !row.twinOf);
  assert.ok(twins.length && others.length);
  for (const row of twins) {
    const calls = recorder(t);
    assert.equal(buildDocker.pushLas(row, registry), '', row.name);
    assert.deepEqual(calls, [], row.name);
    t.mock.restoreAll();
  }
  for (const row of others) {
    const calls = recorder(t, (args) => (args[0] === 'inspect' ? { stdout: `${HOST}/etny-las@${DIGEST}\n` } : {}));
    assert.equal(buildDocker.pushLas(row, registry), DIGEST, row.name);
    assert.deepEqual(calls.map((c) => c.args), [
      ['pull', LAS], ['tag', LAS, `${HOST}/etny-las:latest`], ['push', `${HOST}/etny-las:latest`], ['inspect', `${HOST}/etny-las`, '--format', FORMAT],
    ], row.name);
    t.mock.restoreAll();
  }
});
