// The packed package: every relative import of a JavaScript file that
// `npm pack --dry-run --json` lists names a file the list holds, so the
// installed package resolves it. npm pack --dry-run makes its list from the
// `files` of package.json and writes and sends nothing; --ignore-scripts runs
// no script of the package. Each .js, .mjs and .cjs file listed is parsed
// with acorn, extended with acorn-jsx for the React template, as a module or
// else as a script; the imports read are its static and dynamic imports, its
// exports from another module, and its require() and require.resolve() calls,
// each with a string argument. A relative import resolves as a require() of
// it does: the file named, it with .js, .mjs, .cjs or .json, or its index.js.
// npm is npm's own CLI script, run by the node that runs this test, when
// npm_execpath names it (npm test sets it), else the npm command on PATH.
// Only that one npm is tried: the test is skipped, with the reason, when it
// does not answer `npm --version`.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Parser } = require('acorn');
const jsx = require('acorn-jsx');

const root = path.join(__dirname, '..');
const parser = Parser.extend(jsx());

// A directory of the packed tree that ecld-build fills from the dApp's
// project, and the packed directory the project's copy is made from:
// nodenithy/build.mjs copies the dApp's src/serverless/ into the securelock's
// source, and init.js copies nodenithy/src/ into the dApp's src/.
const FILLED_FROM_PROJECT = {
  'nodenithy/build/securelock/src/serverless/': 'nodenithy/src/serverless/'
};
// A packed file ecld-test stages beside the securelock's sources (test.js),
// and the place it stands at there: its relative imports resolve from it.
const STAGED_BESIDE = {
  'local/esr_local.js': 'nodenithy/build/securelock/src/esr_local.js'
};

// npm run with `args` from the package's root `cwd`: npm's CLI script under
// this node when npm_execpath names it, else the npm command on PATH through
// the shell. The arguments are this file's own literals.
const runNpm = (args, cwd = root) => {
  const cli = process.env.npm_execpath;
  if (cli && /^npm-cli\.[cm]?js$/.test(path.basename(cli))) {
    return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  }
  return spawnSync(['npm', ...args].join(' '), { cwd, encoding: 'utf8', shell: true });
};

// Why npm cannot be run here, on one line, or null when `npm --version`
// answers a version.
const npmUnavailable = () => {
  const probe = runNpm(['--version']);
  if (probe.error) return probe.error.message;
  if (probe.status === 0 && /^\d+\.\d+\.\d+/.test(probe.stdout.trim())) return null;
  return (probe.stderr || probe.stdout || '').replace(/\s+/g, ' ').trim() || `exit status ${probe.status}`;
};

// The paths npm pack lists of the package at `cwd`, from its root with
// forward slashes.
const packedFiles = (cwd = root) => {
  const packed = runNpm(['pack', '--dry-run', '--json', '--ignore-scripts'], cwd);
  assert.equal(packed.status, 0, packed.stderr);
  return JSON.parse(packed.stdout)[0].files.map((file) => file.path);
};

// The string an import names: a string literal, or a template literal
// without substitutions; null for any other argument.
const named = (node) => {
  if (node && node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node && node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
};

const isRequire = (callee) => (callee.type === 'Identifier' && callee.name === 'require') ||
  (callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier' &&
    callee.object.name === 'require' && callee.property.name === 'resolve');

// The specifiers the JavaScript `source` imports; throws when it parses
// neither as a module nor as a script.
const importsOf = (source) => {
  let tree = null;
  let failure = null;
  for (const sourceType of ['module', 'script']) {
    try {
      tree = parser.parse(source, { ecmaVersion: 'latest', sourceType, allowReturnOutsideFunction: sourceType === 'script' });
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (!tree) throw failure;
  const found = [];
  const walk = (node) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node.type !== 'string') return;
    let specifier = null;
    if (['ImportDeclaration', 'ExportAllDeclaration', 'ExportNamedDeclaration', 'ImportExpression'].includes(node.type)) {
      specifier = named(node.source);
    } else if (node.type === 'CallExpression' && isRequire(node.callee)) {
      specifier = named(node.arguments[0]);
    }
    if (specifier !== null) found.push(specifier);
    for (const value of Object.values(node)) walk(value);
  };
  walk(tree);
  return found;
};

// The packed file the relative import `specifier` of the packed file `file`
// names, or null when `files` holds none.
const resolved = (files, file, specifier) => {
  const from = STAGED_BESIDE[file] || file;
  let target = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  for (const [filled, copied] of Object.entries(FILLED_FROM_PROJECT)) {
    if (target.startsWith(filled)) target = copied + target.slice(filled.length);
  }
  const candidates = [target, `${target}.js`, `${target}.mjs`, `${target}.cjs`, `${target}.json`, `${target}/index.js`];
  return candidates.find((candidate) => files.has(candidate)) || null;
};

test('the parsers this file reads the packed files with are dependencies the package declares', () => {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const name of ['acorn', 'acorn-jsx']) assert.ok(name in dependencies || name in devDependencies, name);
});

const unavailable = npmUnavailable();
const skip = unavailable ? `npm cannot be run here, so the list npm pack makes cannot be read: ${unavailable}` : false;

test('every bin of package.json is a command of the package, a packed file that begins with #!/usr/bin/env node; the package runs no script at its install', { skip }, () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const files = new Set(packedFiles());
  assert.deepEqual(Object.keys(manifest.bin).sort(), ['ecld-build', 'ecld-info', 'ecld-init', 'ecld-publish', 'ecld-run', 'ecld-test']);
  for (const [name, file] of Object.entries(manifest.bin)) {
    const packed = path.posix.normalize(file);
    assert.ok(files.has(packed), `${name}: ${packed} is not packed`);
    assert.ok(fs.readFileSync(path.join(root, packed), 'utf8').startsWith('#!/usr/bin/env node\n'), `${name}: ${packed}`);
  }
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(manifest.scripts[script], undefined, script);
  assert.ok(!files.has('postinstall.js'));
});

test('the securelock\'s lock file, its build\'s scripts and the README of its key-gen module are packed files', { skip }, () => {
  const files = new Set(packedFiles());
  for (const file of [
    'nodenithy/build/securelock/src/package-lock.json',
    'nodenithy/build/securelock/src/package.json',
    'nodenithy/build/securelock/scripts/binary-fs-build.sh',
    'nodenithy/build/securelock/scripts/packages.js',
    'nodenithy/build/securelock/scripts/README-keygen.md',
  ]) {
    assert.ok(files.has(file), `${file} is not packed`);
  }
});

test('the Pynithy securelock\'s list of packages and its suite-2, request-digest, bounded-read and payload-form modules are packed files; no file the Python SDK\'s tree does not hold is', { skip }, () => {
  const files = new Set(packedFiles());
  const MIRROR = 'pynithy/build/securelock';
  for (const file of ['requirements.txt', 'src/answered.py', 'src/bounded_http.py', 'src/chain_rpc.py', 'src/payload_form.py',
    'src/suite2_handover.py', 'src/suite2_hpke.py', 'src/suite2_kem.py', 'src/suite2_key_set.py', 'src/task_digest.py']) {
    assert.ok(files.has(`${MIRROR}/${file}`), `${MIRROR}/${file} is not packed`);
  }
  for (const file of ['src/esr_local.py', 'src/etny_crypto.py', 'src/image_registry.abi', 'src/local_api.py', 'src/suite2.py']) {
    assert.ok(!files.has(`${MIRROR}/${file}`), `${MIRROR}/${file} is packed`);
  }
  assert.ok(files.has('pynithy/run/etny-securelock-test.yaml.tpl'));
});

test('a staged directory a Pynithy build left is no packed file: package.json\'s files leave pynithy/build/staged out', { skip }, (t) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(manifest.files.includes('!pynithy/build/staged/**'));
  // The package's files copied into a scratch folder, with the files a build
  // ended by a kill leaves in its staged directory.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-packed-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const entry of [...manifest.files.filter((f) => !f.startsWith('!')).map((f) => f.replace(/\/\*$/, '')), 'package.json']) {
    fs.cpSync(path.join(root, entry), path.join(copy, entry), { recursive: true });
  }
  for (const file of ['Dockerfile', 'requirements.txt', 'template/securelock.py.tmpl', 'src/serverless/backend.py']) {
    fs.mkdirSync(path.dirname(path.join(copy, 'pynithy', 'build', 'staged', file)), { recursive: true });
    fs.writeFileSync(path.join(copy, 'pynithy', 'build', 'staged', file), 'left by a build\n');
  }
  const files = packedFiles(copy);
  assert.ok(files.includes('pynithy/build.mjs') && files.includes('pynithy/build/securelock/requirements.txt'));
  assert.deepEqual(files.filter((file) => file.startsWith('pynithy/build/staged')), []);
});

test('the local emulation of the state registry is a packed file outside the securelock\'s sources, staged beside them', { skip }, () => {
  const files = new Set(packedFiles());
  assert.ok(files.has('local/esr_local.js'));
  assert.ok(!files.has('nodenithy/build/securelock/src/esr_local.js'));
  for (const specifier of ['./esr_pointer', './esr_digest', './esr_abi.json']) {
    assert.ok(resolved(files, 'local/esr_local.js', specifier) !== null, specifier);
  }
  assert.ok(fs.readFileSync(path.join(root, 'test.js'), 'utf8').includes("path.join(__dirname, 'local', 'esr_local.js')"));
});

test('the form\'s module is the one file of the package that the securelock\'s executor, ecld-build and ecld-run load and ecld-test stages; acorn is one exact version in the securelock\'s package.json, its lock file and the SDK\'s package.json', { skip }, () => {
  const files = new Set(packedFiles());
  const FORM = 'nodenithy/build/securelock/src/payload_form.js';
  assert.deepEqual([...files].filter((file) => path.posix.basename(file) === 'payload_form.js'), [FORM]);
  const imports = (file) => importsOf(fs.readFileSync(path.join(root, file), 'utf8'));
  assert.ok(imports('nodenithy/build/securelock/src/etny_exec.js').includes('./payload_form'));
  assert.ok(imports('nodenithy/build.mjs').includes('./build/securelock/src/payload_form.js'));
  assert.ok(imports('run.js').includes('./nodenithy/build/securelock/src/payload_form.js'));
  for (const [file, specifier] of [['nodenithy/build/securelock/src/etny_exec.js', './payload_form'], ['nodenithy/build.mjs', './build/securelock/src/payload_form.js'], ['run.js', './nodenithy/build/securelock/src/payload_form.js']]) {
    assert.equal(resolved(files, file, specifier), FORM, file);
  }
  // ecld-test stages the securelock's sources whole, the form's module among them.
  assert.ok(fs.readFileSync(path.join(root, 'test.js'), 'utf8').includes("const VENDORED_SRC = path.join(__dirname, 'nodenithy', 'build', 'securelock', 'src');"));
  const sdk = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const securelock = JSON.parse(fs.readFileSync(path.join(root, 'nodenithy', 'build', 'securelock', 'src', 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'nodenithy', 'build', 'securelock', 'src', 'package-lock.json'), 'utf8'));
  assert.match(securelock.dependencies.acorn, /^\d+\.\d+\.\d+$/);
  assert.equal(sdk.dependencies.acorn, securelock.dependencies.acorn);
  assert.equal(lock.packages['node_modules/acorn'].version, securelock.dependencies.acorn);
  assert.equal(securelock.dependencies.acorn, '8.19.2');
});

test('every relative import of a packed JavaScript file names a file of the package', { skip }, () => {
  const files = new Set(packedFiles());
  const imports = [];
  for (const file of [...files].filter((name) => /\.(js|mjs|cjs)$/.test(name))) {
    let specifiers;
    try {
      specifiers = importsOf(fs.readFileSync(path.join(root, file), 'utf8'));
    } catch (error) {
      assert.fail(`${file} parses neither as a module nor as a script: ${error.message}`);
    }
    for (const specifier of specifiers) {
      if (specifier.startsWith('./') || specifier.startsWith('../')) imports.push([file, specifier]);
    }
  }
  // Among them: the payload lint ecld-build imports inside a try, the
  // modules of its docker commands, and the dApp's backend the securelock
  // loads.
  const has = (file, specifier) => imports.some(([from, to]) => from === file && to === specifier);
  assert.ok(has('nodenithy/build.mjs', '../payloadLint.mjs'));
  assert.ok(has('nodenithy/build.mjs', '../buildDocker.js'));
  assert.ok(has('nodenithy/build.mjs', '../serverlessFiles.js'));
  for (const specifier of ['../buildDocker.js', '../serverlessFiles.js', '../localRegistry.js', './securelockDockerfile.js', './pythonBackend.js']) {
    assert.ok(has('pynithy/build.mjs', specifier), specifier);
  }
  assert.ok(has('nodenithy/build/securelock/src/etny_exec.js', './serverless/backend'));
  const unresolved = imports
    .filter(([file, specifier]) => resolved(files, file, specifier) === null)
    .map(([file, specifier]) => `${file} -> ${specifier}`);
  assert.deepEqual(unresolved, []);
});
