// The Nodenithy securelock's image (nodenithy/build/securelock): the stages
// of Dockerfile.tmpl by their names, each fixed base named by its digest; the
// securelock's packages installed with npm ci from src/package-lock.json and
// the dApp's from its own lock file, and no npm install; the dApp's backend
// loaded in a stage of the image's own build, whose one file the image takes
// is the list of the packages the enclave's root holds (scripts/packages.js);
// the signing key made in a stage of its own and held by no layer of the
// image, which takes out of the signing stage the extension and the signed
// node alone; the runtime's five SCONE variables, one value each, the same in
// the signing stage and in the image. scripts/binary-fs-build.sh lists the
// root's ELF files with the stage's libraries after the root is assembled and
// before it makes the binary-fs, and a MISSING line ends it. The lock file:
// lockfileVersion 3, every package resolved and with its integrity, the
// versions src/package.json names, every package reached from the root. And
// the root of a hello-world project, name by name, as the Dockerfile and its
// script copy it.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { renderSecurelockDockerfile } = require('../nodenithy/securelockDockerfile.js');
const { securelockNodeFlags } = require('../nodenithy/nodeFlags.js');

const ROOT = path.join(__dirname, '..');
const SECURELOCK = path.join(ROOT, 'nodenithy', 'build', 'securelock');
const SRC = path.join(SECURELOCK, 'src');
const DOCKERFILE = path.join(SECURELOCK, 'Dockerfile.tmpl');
const BINARY_FS_BUILD = path.join(SECURELOCK, 'scripts', 'binary-fs-build.sh');
const PACKAGES_SCRIPT = path.join(SECURELOCK, 'scripts', 'packages.js');

// The stock node the packages are installed with and the SCONE cross
// compiler, by their digests: the values the Python SDK's securelock names
// its stock image and its cross compiler with.
const STOCK_NODE = 'node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400';
const CROSS_COMPILER = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/crosscompilers:alpine-scone6.0.7'
  + '@sha256:49e8663ce951fe76e4b3d5e1264fd15a85bc80c23e3a9624b03a1525c0ac06b0';
// The runtime's SCONE variables the signer runs with (--env).
const RUNTIME_ENV = ['SCONE_HEAP', 'SCONE_STACK', 'SCONE_ALLOW_DLOPEN', 'SCONE_EXTENSIONS_PATH', 'SCONE_LOG'];
// The packages src/package.json names no more.
const LEFT = ['@metamask/eth-sig-util', 'ascii85', 'ec-key'];

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// The stages of a Dockerfile in order: { base, name, lines }, its lines its
// instructions with their continuation lines joined, no comment and no empty
// line.
function stagesOf(text) {
  const lines = text.replace(/\\\n/g, ' ').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  const stages = [];
  for (const line of lines) {
    const from = /^FROM (\S+)(?: (?:AS|as) (\S+))?$/.exec(line);
    if (from) stages.push({ base: from[1], name: from[2] || null, lines: [] });
    else if (stages.length) stages[stages.length - 1].lines.push(line);
  }
  return stages;
}

const stageNamed = (stages, name) => stages.find((s) => s.name === name);
// The [stage, source, destination] of each COPY --from of a stage.
const copiesFrom = (stage) => stage.lines.map((l) => /^COPY --from=(\S+) (\S+) (\S+)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2], m[3]]);
// The stages a stage is built on, by its FROM, its own first.
function lineage(stages, stage) {
  const chain = [];
  for (let at = stage; at; at = stageNamed(stages, at.base)) chain.push(at);
  return chain;
}

// The lines of a shell script that are not comments, trimmed.
const commands = (script) => script.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));

test('the Dockerfile\'s stages are deps, backend, release, build, signing-key, signing and the image, and each base that is no stage nor the bundled trustedzone is named by its digest', () => {
  const stages = stagesOf(read(DOCKERFILE));
  assert.deepEqual(stages.map((s) => s.name), ['deps', 'backend', 'release', 'build', 'signing-key', 'signing', null]);
  for (const { base, name } of stages) {
    if (base === '${SCONE_NODE}' || stageNamed(stages, base)) continue;
    assert.match(base, /@sha256:[0-9a-f]{64}$/, `${name}: ${base}`);
  }
  assert.equal(stageNamed(stages, 'deps').base, STOCK_NODE);
  assert.equal(stageNamed(stages, 'build').base, CROSS_COMPILER);
  assert.deepEqual(stages.filter((s) => s.base === '${SCONE_NODE}').map((s) => s.name), ['release', 'signing-key', 'signing', null]);
});

test('the stage deps installs the securelock\'s packages with npm ci and then, where src/serverless holds a package.json, the dApp\'s; no line runs npm install', () => {
  const text = read(DOCKERFILE);
  assert.deepEqual(stageNamed(stagesOf(text), 'deps').lines, [
    'COPY ./src /etny-securelock/',
    'WORKDIR /etny-securelock',
    'RUN npm ci',
    'RUN if [ -f serverless/package.json ]; then cd serverless && npm ci --omit=dev; fi',
  ]);
  assert.deepEqual(stagesOf(text).flatMap((s) => s.lines).filter((l) => /\bnpm (install|i)\b/.test(l)), []);
});

test('the stage backend loads the dApp\'s backend after the packages and lists the packages; the root takes nothing of it, the image its list alone', () => {
  const stages = stagesOf(read(DOCKERFILE));
  const backend = stageNamed(stages, 'backend');
  assert.equal(backend.base, 'deps');
  assert.deepEqual(backend.lines, [
    'COPY scripts/packages.js /etny-securelock-build/packages.js',
    'RUN node -e "require(\'/etny-securelock/serverless/backend\'); process.exit(0)"',
    'RUN node /etny-securelock-build/packages.js /etny-securelock /etny-securelock/serverless > /securelock_packages.txt',
  ]);
  // The release stage, whose /etny-securelock is the enclave's root, takes deps' alone.
  assert.deepEqual(copiesFrom(stageNamed(stages, 'release')), [['deps', '/etny-securelock', '/etny-securelock/']]);
  const takers = stages.filter((s) => copiesFrom(s).some(([from]) => from === 'backend'));
  assert.deepEqual(takers.map((s) => s.name), [null]);
  assert.deepEqual(copiesFrom(stages.at(-1)).filter(([from]) => from === 'backend'), [['backend', '/securelock_packages.txt', '/securelock_packages.txt']]);
});

test('the signing key is made in a stage of its own, no stage the image is built on; the image copies out of signing the extension and the signed node alone and no line of it names the key', () => {
  const stages = stagesOf(read(DOCKERFILE));
  const key = stageNamed(stages, 'signing-key');
  assert.deepEqual(key.lines, ['RUN openssl genrsa -3 -out /enclave-key.pem 3072']);
  const signing = stageNamed(stages, 'signing');
  assert.deepEqual(copiesFrom(signing), [['build', '/libbinary-fs.so', '/lib/libbinary-fs.so'], ['signing-key', '/enclave-key.pem', '/enclave-key.pem']]);
  assert.ok(signing.lines.includes('__SCONE_SIGN__'));
  const image = stages.at(-1);
  assert.deepEqual(lineage(stages, image).map((s) => s.base), ['${SCONE_NODE}']);
  assert.deepEqual(copiesFrom(image).filter(([from]) => from === 'signing'),
    [['signing', '/lib/libbinary-fs.so', '/lib/libbinary-fs.so'], ['signing', '/usr/local/bin/node', '/usr/local/bin/node']]);
  assert.deepEqual(copiesFrom(image).map(([from]) => from).filter((from) => from !== 'signing' && from !== 'backend'), []);
  assert.deepEqual(image.lines.filter((l) => l.includes('enclave-key')), []);
  // Only the key's stage and the signing stage name the key, and no line removes it.
  assert.deepEqual(stages.filter((s) => s.lines.some((l) => l.includes('enclave-key'))).map((s) => s.name), ['signing-key', 'signing']);
  assert.deepEqual(stages.flatMap((s) => s.lines).filter((l) => /^RUN rm\b/.test(l)), []);
  // Rendered, the signer runs in the signing stage alone, the measurement is read in the image.
  const rendered = stagesOf(renderSecurelockDockerfile(read(DOCKERFILE), {
    enclaveName: 'demo_SECURELOCK_V3_testnet_1', networkType: 'testnet_cas', bucket: 'b', smartContractAddress: '', imageRegistryAddress: '',
    rpcUrl: '', chainId: 1, validatorRegistryAddress: '', esrEnvBlock: '', memory: '1024M', nodeFlags: securelockNodeFlags('1024M', ''), production: true,
  }));
  assert.deepEqual(rendered.filter((s) => s.lines.some((l) => l.startsWith('RUN scone-signer sign '))).map((s) => s.name), ['signing']);
  assert.deepEqual(rendered.filter((s) => s.lines.some((l) => l.startsWith('RUN scone-signer info '))).map((s) => s.name), [null]);
});

test('the runtime\'s five SCONE variables stand in the signing stage and in the image, one value each, the same in both', () => {
  const stages = stagesOf(read(DOCKERFILE));
  const values = (stage) => Object.fromEntries(RUNTIME_ENV.map((name) => {
    const set = stage.lines.filter((l) => l.startsWith(`ENV ${name}=`));
    assert.equal(set.length, 1, `${stage.name}: ${name}`);
    return [name, set[0]];
  }));
  assert.deepEqual(values(stageNamed(stages, 'signing')), values(stages.at(-1)));
});

test('binary-fs-build.sh lists the root\'s ELF files with this stage\'s libraries once the root is assembled and before it makes the binary-fs, and a MISSING line ends it', (t) => {
  const script = read(BINARY_FS_BUILD);
  const lines = commands(script);
  const assembled = lines.indexOf('find "${ROOT}" -depth -type d -empty -exec rmdir {} \\;');
  const listed = lines.indexOf('bash /fixed-start/elf_needed.sh "${ROOT}" /binary-fs-dir/fixed_start_elf.txt /');
  const made = lines.indexOf('EXEC=(scone binaryfs "${ROOT}" /binary-fs-dir -v \\');
  assert.ok(assembled >= 0 && listed > assembled && made > listed, `${assembled} ${listed} ${made}`);
  const check = lines.slice(listed + 1, lines.indexOf('fi', listed) + 1);
  assert.equal(check[0], 'if grep \'^MISSING\' /binary-fs-dir/fixed_start_elf.txt; then');
  assert.equal(check.at(-2), 'exit 1');
  // The check run under bash over a listing with a MISSING line and one without.
  const bash = spawnSync('bash', ['--version'], { encoding: 'utf8' });
  if (bash.status !== 0 || !/GNU bash/.test(bash.stdout)) {
    t.skip('no GNU bash on PATH');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elf-listing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const listing = path.join(dir, 'fixed_start_elf.txt').replace(/\\/g, '/');
  const run = (text) => {
    fs.writeFileSync(listing, text);
    return spawnSync('bash', ['-c', `set -e\n${check.join('\n').split('/binary-fs-dir/fixed_start_elf.txt').join(listing)}\necho made`], { encoding: 'utf8' });
  };
  const missing = run('ELF\t/usr/local/bin/node\tDYN\nNEEDED\t/usr/local/bin/node\tlibstdc++.so.6\nMISSING\t/usr/local/bin/node\tlibstdc++.so.6\n');
  assert.equal(missing.status, 1, missing.stderr);
  assert.ok(missing.stdout.includes('ERROR: the libraries above are needed by ELF files of the enclave\'s root'), missing.stdout);
  assert.ok(!missing.stdout.includes('made'));
  const held = run('ELF\t/usr/local/bin/node\tDYN\nNEEDED\t/usr/local/bin/node\tlibstdc++.so.6\n');
  assert.equal(held.status, 0, held.stderr);
  assert.equal(held.stdout, 'made\n');
});

// Whether `version` (x.y.z) satisfies `range`: the same version, or one of
// the same major version at or above a caret's.
function satisfies(version, range) {
  const parts = (v) => v.split('.').map(Number);
  if (!range.startsWith('^')) return version === range;
  const [want, got] = [parts(range.slice(1)), parts(version)];
  if (got[0] !== want[0]) return false;
  for (let i = 1; i < 3; i += 1) if (got[i] !== want[i]) return got[i] > want[i];
  return true;
}

// The entry of the lock's packages `name` resolves to from the entry at
// `from`, as node finds a module: from's own node_modules, then each one
// above it; null where none holds it.
function resolveIn(packages, from, name) {
  for (let base = from; ;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (Object.hasOwn(packages, candidate)) return candidate;
    if (!base) return null;
    const at = base.lastIndexOf('/node_modules/');
    base = at === -1 ? '' : base.slice(0, at);
  }
}

test('src/package-lock.json: lockfileVersion 3, every package resolved and with its integrity, src/package.json\'s dependencies at the versions they name, every package reached from the root, none of those that left', () => {
  const manifest = JSON.parse(read(path.join(SRC, 'package.json')));
  const lock = JSON.parse(read(path.join(SRC, 'package-lock.json')));
  assert.equal(lock.lockfileVersion, 3);
  const { packages } = lock;
  assert.deepEqual(packages[''].dependencies, manifest.dependencies);
  for (const [at, entry] of Object.entries(packages)) {
    if (at === '') continue;
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, at);
    assert.match(entry.integrity, /^sha512-/, at);
  }
  for (const [name, range] of Object.entries(manifest.dependencies)) {
    const entry = packages[`node_modules/${name}`];
    assert.ok(entry && satisfies(entry.version, range), `${name} ${range}: ${entry && entry.version}`);
  }
  // Every package is reached from the root by its dependencies, optional
  // ones and peers among them.
  const reached = new Set(['']);
  const queue = [''];
  while (queue.length) {
    const at = queue.shift();
    const entry = packages[at];
    const optional = { ...entry.optionalDependencies, ...entry.peerDependenciesMeta };
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
      const found = resolveIn(packages, at, name);
      if (found === null) {
        assert.ok(Object.hasOwn(optional, name), `${at || '(root)'} needs ${name}, which the lock holds nowhere`);
        continue;
      }
      if (!reached.has(found)) {
        reached.add(found);
        queue.push(found);
      }
    }
  }
  assert.deepEqual(Object.keys(packages).filter((at) => !reached.has(at)), []);
  const names = Object.keys(packages).map((at) => at.slice(at.lastIndexOf('node_modules/') + 'node_modules/'.length));
  for (const name of LEFT) assert.ok(!names.includes(name), name);
  for (const name of LEFT) assert.ok(!Object.hasOwn(manifest.dependencies, name), name);
  assert.ok(names.includes('elliptic'), 'elliptic, a dependency of ethers');
  assert.equal(manifest.repository, undefined);
  assert.equal(manifest.author, undefined);
  assert.equal(manifest.overrides, undefined);
  assert.equal(manifest.resolutions, undefined);
});

test('scripts/packages.js lists, for each directory named, the packages npm ci recorded in its node_modules: path and version, a directory without a record giving none', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'packages-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const record = (at, packages) => {
    fs.mkdirSync(path.join(dir, at, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(dir, at, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  };
  record('root', { 'node_modules/ethers': { version: '5.8.0' }, 'node_modules/minio/node_modules/xml2js': { version: '0.5.0' } });
  fs.mkdirSync(path.join(dir, 'root', 'serverless'));
  const posix = (p) => p.replace(/\\/g, '/');
  const run = spawnSync(process.execPath, [PACKAGES_SCRIPT, posix(path.join(dir, 'root')), posix(path.join(dir, 'root', 'serverless'))], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, `${posix(path.join(dir, 'root'))}/node_modules/ethers 5.8.0\n${posix(path.join(dir, 'root'))}/node_modules/minio/node_modules/xml2js 0.5.0\n`);
  record('root/serverless', { 'node_modules/left-pad': { version: '1.3.0' } });
  const both = spawnSync(process.execPath, [PACKAGES_SCRIPT, posix(path.join(dir, 'root')), posix(path.join(dir, 'root', 'serverless'))], { encoding: 'utf8' });
  assert.equal(both.stdout.split('\n').at(-2), `${posix(path.join(dir, 'root', 'serverless'))}/node_modules/left-pad 1.3.0`);
});

// The files of the securelock's root under /etny-securelock for a project
// whose src/serverless holds `serverless`, as the Dockerfile and
// binary-fs-build.sh copy them: what the stage deps copies of ./src (the
// files of src/ and src/serverless) and the node_modules npm ci makes there,
// securelock.js rendered beside its template, less what the script removes
// from the root's copy, and the OpenSSL configuration it writes.
function rootOf(serverless) {
  const deps = stagesOf(read(DOCKERFILE)).find((s) => s.name === 'deps');
  assert.ok(deps.lines.includes('COPY ./src /etny-securelock/'));
  const lines = commands(read(BINARY_FS_BUILD));
  assert.ok(lines.includes('mv securelock.js.tmp securelock.js') && lines.includes('cp -a /etny-securelock "${ROOT}/etny-securelock"'));
  const files = new Set([...fs.readdirSync(SRC), ...serverless.map((name) => `serverless/${name}`), 'node_modules/', 'securelock.js']);
  for (const line of lines) {
    const removed = /^rm "\$\{ROOT\}\/etny-securelock\/([^"]+)"$/.exec(line);
    if (removed) {
      assert.ok(files.delete(removed[1]), `${line} removes a file the root holds`);
    }
  }
  assert.ok(lines.includes(': > "${ROOT}/etny-securelock/fixed-start/openssl.cnf"'));
  files.add('fixed-start/openssl.cnf');
  return [...files].sort();
}

// The root of a hello-world project under /etny-securelock, name by name.
const HELLO_WORLD_ROOT = [
  'answered.js', 'bounded_http.js', 'call_revert.js', 'chain_rpc.js', 'ecld_state.js', 'esr_abi.json', 'esr_digest.js',
  'esr_pointer.js', 'esr_wallet.js', 'etny_exec.js', 'etny_session_exec.js', 'fixed-start/openssl.cnf', 'hpke.js', 'hybrid_kem.js',
  'image_registry_abi.js', 'key_set.js', 'log_text.js', 'mlkem.js', 'models.js', 'node_modules/', 'package.json', 'payload_form.js', 'pox_abi.js',
  'result_format.js', 'securelock.js', 'securelock_probe.js', 'self_sign.js', 'serverless/backend.js', 'sgx_report.js', 'sgx_report.node',
  'suite2_handover.js', 'swift_stream_service.js', 'task_digest.js', 'task_status.js', 'trustedzone_key_set.js',
];

test('the root of a hello-world project holds the securelock\'s modules, its package list, node_modules, the backend and the OpenSSL configuration, and no template, script, lock file, README or emulation', () => {
  const placed = fs.existsSync(path.join(SRC, 'mlkem.node')) ? ['mlkem.node'] : [];
  assert.deepEqual(rootOf(fs.readdirSync(path.join(ROOT, 'nodenithy', 'src', 'serverless'))), [...HELLO_WORLD_ROOT, ...placed].sort());
  for (const name of ['securelock.js.tmpl', 'package-lock.json', 'binary-fs-build.sh', 'packages.js', 'README-keygen.md', 'wallet.js', 'etny_crypto.js', 'esr_local.js']) {
    assert.ok(!HELLO_WORLD_ROOT.includes(name), name);
  }
  // Beside /etny-securelock the root holds node and the libraries its ELF files need, from the stage.
  const lines = commands(read(BINARY_FS_BUILD));
  assert.ok(lines.includes('cp /usr/local/bin/node "${ROOT}/usr/local/bin/node"'));
  assert.ok(lines.includes('bash /fixed-start/elf_needed.sh "${ROOT}" /binary-fs-dir/fixed_start_elf.txt /'));
  // The scripts stand outside the directory the root takes whole.
  assert.ok(stagesOf(read(DOCKERFILE)).find((s) => s.name === 'release').lines.includes('COPY scripts/ /etny-securelock-build/'));
  assert.deepEqual(fs.readdirSync(path.join(SECURELOCK, 'scripts')).sort(), ['README-keygen.md', 'binary-fs-build.sh', 'packages.js']);
});
