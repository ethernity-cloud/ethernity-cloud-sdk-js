// A run of nodenithy/build.mjs as a whole in a scratch project under the
// docker stand-in of build_standins.js: the package copied into the
// project's node_modules (its own node_modules a link to the repository's)
// with an mlkem.node beside sgx_report.node, the project's .env and its
// src/serverless (the template's backend.js) written, and the machine the
// stand-in answers for held in a file of the project's.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const PACKAGE_FILES = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files.filter((f) => !f.startsWith('!'));
// The trustedzone a build for the bloxberg testnet bundles, by its tag.
const TRUSTEDZONE = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/etny-nodenithy-testnet-pox20/trustedzone:bloxberg_testnet_pox20';
const LAS = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/las:scone6.0.7'
  + '@sha256:ef62f107aa9b8c72444b334e5f654b5c6728aa76f5a48bb2da63aa90d99f10c8';
const REGISTRY_IMAGE = 'registry@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373';
const SIGNED = '81a7f8e8' + '0'.repeat(56);
// The securelock image's list of the packages its enclave's root holds.
const PACKAGES = '/etny-securelock/node_modules/acorn 8.19.2\n/etny-securelock/node_modules/ethers 5.8.0\n';
const REGISTRY = 'ecld-build-demo-registry';
const READ = 'ecld-build-demo-read';
const FORMAT = '{{range .RepoDigests}}{{println .}}{{end}}';
// The .env of a project for the bloxberg testnet before its first build.
const ENV_FILE = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\nVERSION=1\n';
// The variables of the test's own environment the build reads, which the
// project's .env gives instead.
const BUILD_VARIABLE = /^(project_name|blockchain_network|service_type|version|trusted_zone_image|memory_to_allocate|esr_.*|ecld_.*|node_options|(http|https|all)_proxy)$/i;

// A scratch project with the package and the template's src/serverless;
// null where this host makes no link.
function project(t) {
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
  fs.writeFileSync(path.join(sdk, 'nodenithy', 'build', 'securelock', 'src', 'mlkem.node'), 'the stand-in of the ML-KEM addon\n');
  fs.cpSync(path.join(ROOT, 'nodenithy', 'src', 'serverless'), path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.env'), ENV_FILE);
  return {
    dir,
    sdk,
    context: path.join(sdk, 'nodenithy', 'build', 'securelock', 'src', 'serverless'),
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
  fails: null,
  interrupt: null,
  signed: SIGNED,
  packages: PACKAGES,
  ...extra,
});

// nodenithy/build.mjs of the project's package run once in `p` on the
// machine `state`, with `env` added to its environment and a PATH that
// holds no program: resolves { status, out, err, log, state, envFile }.
function build(p, state, env = {}) {
  const files = { state: path.join(p.dir, '.standin-state.json'), log: path.join(p.dir, '.standin-log.txt'), path: path.join(p.dir, '.no-programs') };
  fs.writeFileSync(files.state, JSON.stringify(state));
  fs.writeFileSync(files.log, '');
  fs.mkdirSync(files.path, { recursive: true });
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !BUILD_VARIABLE.test(k) && !/^path$/i.test(k)));
  const run = spawnSync(process.execPath, [path.join(p.sdk, 'nodenithy', 'build.mjs')], {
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

// The docker commands of a good build for the bloxberg testnet whose
// registry listened at `host`, its tree copied to `tree`, in their order.
const expected = (host, tree) => [
  ['rm', '-f', '-v', REGISTRY],
  ['run', '-d', '--name', REGISTRY, '-p', `${host}:5000`, REGISTRY_IMAGE],
  ['pull', TRUSTEDZONE],
  ['build', '--build-arg', `SCONE_NODE=${TRUSTEDZONE}`, '--build-arg', 'ENCLAVE_NAME_SECURELOCK=demo_SECURELOCK_V3_testnet_1', '-t', 'etny-securelock:latest', '.'],
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', 'etny-securelock:latest', '/securelock_packages.txt'],
  ['tag', 'etny-securelock:latest', `${host}/etny-securelock:latest`],
  ['push', `${host}/etny-securelock:latest`],
  ['inspect', `${host}/etny-securelock`, '--format', FORMAT],
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', 'etny-securelock:latest', '/signed_mrenclave.txt'],
  ['tag', TRUSTEDZONE, `${host}/etny-trustedzone:latest`],
  ['push', `${host}/etny-trustedzone:latest`],
  ['inspect', `${host}/etny-trustedzone`, '--format', FORMAT],
  ['rm', '-f', READ],
  ['run', '--rm', '--name', READ, '--entrypoint', 'cat', TRUSTEDZONE, '/signed_mrenclave.txt'],
  ['pull', LAS],
  ['tag', LAS, `${host}/etny-las:latest`],
  ['push', `${host}/etny-las:latest`],
  ['inspect', `${host}/etny-las`, '--format', FORMAT],
  ['cp', `${REGISTRY}:/var/lib/registry`, tree],
  ['rm', '-f', '-v', REGISTRY],
  ['rmi', `${host}/etny-las`, `${host}/etny-securelock`, `${host}/etny-trustedzone`],
];

module.exports = { TRUSTEDZONE, LAS, REGISTRY_IMAGE, SIGNED, PACKAGES, REGISTRY, READ, ENV_FILE, project, machine, build, envValue, portOf, expected };
