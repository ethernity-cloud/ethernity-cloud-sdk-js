// A run of a road's build entry (nodenithy/build.mjs, pynithy/build.mjs) as
// a whole in a scratch project under the docker stand-in of
// build_standins.js: the package copied into the project's node_modules (its
// own node_modules a link to the repository's) with an mlkem.node beside the
// Nodenithy securelock's sgx_report.node, the project's .env and its
// src/serverless (the road's template) written, and the machine the stand-in
// answers for held in a file of the project's.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PACKAGE_FILES = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files.filter((f) => !f.startsWith('!'));
// The trustedzone a build for the bloxberg testnet bundles on each road, by its tag.
const TRUSTEDZONE = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-nodenithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20';
const PYNITHY_TRUSTEDZONE = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-pynithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20';
const LAS = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/las:scone6.0.7'
  + '@sha256:ef62f107aa9b8c72444b334e5f654b5c6728aa76f5a48bb2da63aa90d99f10c8';
const REGISTRY_IMAGE = 'registry@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373';
const SIGNED = '81a7f8e8' + '0'.repeat(56);
// The securelock image's list of the packages its enclave's root holds: a
// Nodenithy image's paths and versions, a Pynithy image's pip freeze.
const PACKAGES = '/etny-securelock/node_modules/acorn 8.19.2\n/etny-securelock/node_modules/ethers 5.8.0\n';
const PIP_PACKAGES = 'cryptography==50.0.2\nweb3==7.6.0\n';
const REGISTRY = 'ecld-build-demo-registry';
const READ = 'ecld-build-demo-read';
const FORMAT = '{{range .RepoDigests}}{{println .}}{{end}}';
// The .env of a project of the road `road` for the bloxberg testnet before
// its first build.
const envFileOf = (road) => `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=${road}\nVERSION=1\n`;
const ENV_FILE = envFileOf('Nodenithy');
// The variables of the test's own environment the build reads, which the
// project's .env gives instead.
const BUILD_VARIABLE = /^(project_name|blockchain_network|service_type|version|trusted_zone_image|memory_to_allocate|esr_.*|ecld_.*|node_options|(http|https|all)_proxy)$/i;

// A scratch project of the road `road` (Nodenithy or Pynithy) with the
// package and the road's template's src/serverless; null where this host
// makes no link. `context` is what the build's context holds of the
// project: on the Nodenithy road the copy of src/serverless, on the Pynithy
// road the staged directory.
function project(t, road = 'Nodenithy') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-build-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sdk = path.join(dir, 'node_modules', '@ethernity-cloud', 'sdk-js');
  fs.mkdirSync(sdk, { recursive: true });
  for (const entry of [...PACKAGE_FILES.map((f) => f.replace(/\/\*$/, '')), 'package.json']) {
    fs.cpSync(path.join(ROOT, entry), path.join(sdk, entry), { recursive: true });
  }
  try {
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(sdk, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (e) {
    t.skip(`this host makes no link: ${e.code}`);
    return null;
  }
  const roadDir = road.toLowerCase();
  if (road === 'Nodenithy') fs.writeFileSync(path.join(sdk, 'nodenithy', 'build', 'securelock', 'src', 'mlkem.node'), 'the stand-in of the ML-KEM addon\n');
  fs.cpSync(path.join(ROOT, roadDir, 'src', 'serverless'), path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.env'), envFileOf(road));
  return {
    dir,
    sdk,
    road,
    entry: path.join(sdk, roadDir, 'build.mjs'),
    context: road === 'Nodenithy'
      ? path.join(sdk, 'nodenithy', 'build', 'securelock', 'src', 'serverless')
      : path.join(sdk, 'pynithy', 'build', 'staged'),
    mirror: path.join(sdk, 'pynithy', 'build', 'securelock'),
    tree: path.join(dir, 'registry'),
    serverless: path.join(dir, 'src', 'serverless'),
  };
}

// A machine holding the container `registry` and the images `my-etny-tool`
// and registry:2 of the developer's own.
const machine = (extra = {}) => ({
  containers: { registry: { port: 5000, image: 'registry:2' } },
  images: { 'my-etny-tool:latest': 'sha256:mine', 'registry:2': 'sha256:theirs' },
  pushed: {},
  contexts: [],
  builds: [],
  fails: null,
  interrupt: null,
  signed: SIGNED,
  packages: PACKAGES,
  ...extra,
});

// The road's build entry of the project's package run once in `p` on the
// machine `state`, with `env` added to its environment and a PATH that
// holds no program: resolves { status, out, err, log, state, envFile }.
function build(p, state, env = {}) {
  const files = { state: path.join(p.dir, '.standin-state.json'), log: path.join(p.dir, '.standin-log.txt'), path: path.join(p.dir, '.no-programs') };
  fs.writeFileSync(files.state, JSON.stringify(state));
  fs.writeFileSync(files.log, '');
  fs.mkdirSync(files.path, { recursive: true });
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !BUILD_VARIABLE.test(k) && !/^path$/i.test(k)));
  const run = spawnSync(process.execPath, [p.entry], {
    cwd: p.dir,
    encoding: 'utf8',
    timeout: 120000,
    env: {
      ...base, PATH: files.path, ECLD_BUILD_STANDIN_STATE: files.state, ECLD_BUILD_STANDIN_LOG: files.log,
      NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'build_standins.js'))}`, ...env,
    },
  });
  return {
    status: run.status,
    out: run.stdout,
    err: run.stderr,
    log: fs.readFileSync(files.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    state: JSON.parse(fs.readFileSync(files.state, 'utf8')),
    envFile: fs.readFileSync(path.join(p.dir, '.env'), 'utf8'),
  };
}

// The value of `key` in the .env text `envFile`, or undefined.
function envValue(envFile, key) {
  const m = new RegExp(`^${key}=(.*)$`, 'm').exec(envFile);
  return m ? m[1] : undefined;
}

// The port of the build's registry, from its `docker run -d`.
const portOf = (log) => /^127\.0\.0\.1:(\d+):5000$/.exec(log.find((args) => args[0] === 'run' && args[1] === '-d')[5])[1];

// The commands of a good build after the securelock's push and digest: its
// measurement, the trustedzone `trustedzone` pushed and read, the LAS
// pushed, the tree copied to `tree` and the registry at `host` removed.
const fromMeasurement = (host, tree, trustedzone, pull) => [
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', 'etny-securelock:latest', '/signed_mrenclave.txt'],
  ...(pull ? [['pull', trustedzone]] : []),
  ['tag', trustedzone, `${host}/etny-trustedzone:latest`],
  ['push', `${host}/etny-trustedzone:latest`],
  ['inspect', `${host}/etny-trustedzone`, '--format', FORMAT],
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', trustedzone, '/signed_mrenclave.txt'],
  ['pull', LAS],
  ['tag', LAS, `${host}/etny-las:latest`],
  ['push', `${host}/etny-las:latest`],
  ['inspect', `${host}/etny-las`, '--format', FORMAT],
  ['cp', `${REGISTRY}:/var/lib/registry`, tree],
  ['rm', '-f', '-v', REGISTRY],
  ['rmi', `${host}/etny-las`, `${host}/etny-securelock`, `${host}/etny-trustedzone`],
];

// The packages' read and the securelock's push and digest.
const securelockPush = (host) => [
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', 'etny-securelock:latest', '/securelock_packages.txt'],
  ['tag', 'etny-securelock:latest', `${host}/etny-securelock:latest`],
  ['push', `${host}/etny-securelock:latest`],
  ['inspect', `${host}/etny-securelock`, '--format', FORMAT],
];

// The docker commands of a good Nodenithy build for the bloxberg testnet
// whose registry listened at `host`, its tree copied to `tree`, in their
// order: the trustedzone pulled first, the securelock's base.
const expected = (host, tree) => [
  ['rm', '-f', '-v', REGISTRY],
  ['run', '-d', '--name', REGISTRY, '-p', `${host}:5000`, REGISTRY_IMAGE],
  ['pull', TRUSTEDZONE],
  ['build', '--build-arg', `SCONE_NODE=${TRUSTEDZONE}`, '--build-arg', 'ENCLAVE_NAME_SECURELOCK=demo_SECURELOCK_V3_testnet_1', '-t', 'etny-securelock:latest', '.'],
  ...securelockPush(host),
  ...fromMeasurement(host, tree, TRUSTEDZONE, false),
];

// The docker commands of a good Pynithy build for the bloxberg testnet, in
// the Python SDK's order: the base, the serverless image (its build where
// the project holds a Dockerfile.serverless, else a tag of the base), the
// securelock, then the trustedzone's pull.
const expectedPynithy = (host, tree, { serverless = true } = {}) => [
  ['rm', '-f', '-v', REGISTRY],
  ['run', '-d', '--name', REGISTRY, '-p', `${host}:5000`, REGISTRY_IMAGE],
  ['build', '-f', 'Dockerfile.base', '-t', 'etny-securelock-base:latest', '.'],
  serverless
    ? ['build', '-f', 'src/serverless/Dockerfile.serverless', '-t', 'etny-securelock-serverless:latest', '.']
    : ['tag', 'etny-securelock-base:latest', 'etny-securelock-serverless:latest'],
  ['build', '--build-arg', 'SECURELOCK_SESSION=demo_SECURELOCK_V3_testnet_1', '-t', 'etny-securelock:latest', '.'],
  ...securelockPush(host),
  ...fromMeasurement(host, tree, PYNITHY_TRUSTEDZONE, true),
];

module.exports = {
  TRUSTEDZONE, PYNITHY_TRUSTEDZONE, LAS, REGISTRY_IMAGE, SIGNED, PACKAGES, PIP_PACKAGES, REGISTRY, READ, ENV_FILE,
  envFileOf, project, machine, build, envValue, portOf, expected, expectedPynithy,
};
