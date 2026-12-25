// What ecld-build, of a Nodenithy and of a Pynithy project, bakes of
// src/serverless into the securelock's image, which is published
// (serverlessFiles.js): a directory whose name the build gives as no entry
// (the Pynithy build's __pycache__) neither listed nor copied, every file and
// link it bakes is printed, a hidden one among them; a .env* or key file
// (*.pem, *.key, *.p12, id_*) and a link that leads out of src/serverless end
// the build unless ECLD_BAKE names them, and a name ECLD_BAKE holds that is
// no such entry ends it too; a .env or .env.<name> file ends it whatever
// ECLD_BAKE names (serverlessEnvFiles.js); an empty directory is said and
// not baked; an entry that is neither a file, a directory nor a link, one
// more than 64 names below the enclave's root, one of a path of 4096 bytes
// or more and one whose path or target holds a newline end the build, each
// in its own words. The copy keeps a link as a link. The entries the
// launcher's bounds and the kinds a host makes no such file of are given by
// the test's own listing; the others are files of a scratch directory, and
// a test of a symbolic link skips where this host makes none. The whole
// build runs under the docker stand-in of helpers/build_standins.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sf = require('../serverlessFiles.js');
const { BuildRefusal } = require('../buildTarget.js');
const h = require('./helpers/build_run.js');

const ROOT = path.join(__dirname, '..');
const BAKED_HEAD = '❯❯ The files of src/serverless the securelock\'s image holds, published and readable by anyone:';
const NAMED_HEAD = 'ERROR: src/serverless holds files the build bakes only where they are named:';
const CANNOT_HEAD = 'ERROR: src/serverless holds what the enclave\'s image cannot hold:';
const NAMED_TAIL = [
  '       Everything in src/serverless is published with the enclave image and readable by anyone.',
  '       Remove each file listed, or name it in ECLD_BAKE (paths under src/serverless, commas between them).',
];

// A scratch src/serverless holding the template's backend.js, and the
// directory of the build's context it is copied to.
function serverless(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-serverless-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'project', 'src', 'serverless');
  fs.cpSync(path.join(ROOT, 'nodenithy', 'src', 'serverless'), src, { recursive: true });
  return { dir, src, dest: path.join(dir, 'context', 'serverless') };
}

function put(root, rel, content = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}

function link(t, target, at, type) {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch (e) {
    t.skip(`this host makes no symbolic link: ${e.code}`);
    return false;
  }
}

// The lines the refusal `run` throws, or null where it throws none.
function refusal(run) {
  try {
    run();
    return null;
  } catch (e) {
    assert.ok(e instanceof BuildRefusal, e.stack);
    return e.lines;
  }
}

// The files and links of `dir`, as paths relative to it, a link with its
// target.
function copied(dir, rel = '') {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) return [`${at} -> ${fs.readlinkSync(path.join(dir, at))}`];
    return e.isDirectory() ? copied(dir, at) : [at];
  }).sort();
}

const bake = (src, exceptions = new Set()) => sf.bakedFiles(sf.entriesOf(src), exceptions);

test('every file baked is printed, a hidden one and the files of a subfolder among them, and the copy holds them', (t) => {
  const s = serverless(t);
  put(s.src, '.settings');
  put(s.src, 'data/table.csv', 'a,b\n');
  put(s.src, 'lib/deep/util.js', 'module.exports = {};\n');
  const found = bake(s.src);
  const names = ['.settings', 'backend.js', 'data/table.csv', 'lib/deep/util.js'];
  assert.deepEqual(found, { baked: names.map((name) => ({ path: name, target: null })), empty: [] });
  assert.deepEqual(sf.bakeNotice(found), [BAKED_HEAD, ...names.map((name) => `\t   src/serverless/${name}`)]);
  sf.copyServerless(s.src, s.dest);
  assert.deepEqual(copied(s.dest), names);
});

test('the copy takes the place of what the build\'s context held', (t) => {
  const s = serverless(t);
  put(s.dest, 'api-token.txt', 'left by a build before\n');
  sf.copyServerless(s.src, s.dest);
  assert.deepEqual(copied(s.dest), ['backend.js']);
});

for (const name of ['.envrc', '.env_local', 'server.pem', 'KEY.PEM', 'tls.key', 'bundle.p12', 'id_rsa', 'keys/id_ed25519']) {
  test(`${name} ends the build unless ECLD_BAKE names it, and is baked once it does`, (t) => {
    const s = serverless(t);
    put(s.src, name, 'a value of the developer\'s\n');
    assert.deepEqual(refusal(() => bake(s.src)), [NAMED_HEAD, `       src/serverless/${name} (a .env* or key file)`, ...NAMED_TAIL]);
    const found = bake(s.src, sf.bakedExceptions(name));
    assert.ok(found.baked.some((entry) => entry.path === name), name);
    assert.ok(sf.bakeNotice(found).includes(`\t   src/serverless/${name}`));
  });
}

test('a file whose name only holds the held words is baked: env.js, a.pem.txt, keys.json, my_id', (t) => {
  const s = serverless(t);
  for (const name of ['env.js', 'a.pem.txt', 'keys.json', 'my_id', 'ident']) put(s.src, name);
  assert.deepEqual(bake(s.src).baked.map((entry) => entry.path), ['a.pem.txt', 'backend.js', 'env.js', 'ident', 'keys.json', 'my_id']);
});

test('ECLD_BAKE is paths under src/serverless with commas between them: each trimmed, a backslash read as /, normalised, a leading ./ dropped', (t) => {
  const s = serverless(t);
  put(s.src, 'a.pem', '1');
  put(s.src, 'certs/b.key', '2');
  put(s.src, 'certs/c.p12', '3');
  const exceptions = sf.bakedExceptions(' a.pem ,./certs/b.key,certs\\x\\..\\c.p12,');
  assert.deepEqual([...exceptions].sort(), ['a.pem', 'certs/b.key', 'certs/c.p12']);
  assert.deepEqual(bake(s.src, exceptions).baked.map((entry) => entry.path), ['a.pem', 'backend.js', 'certs/b.key', 'certs/c.p12']);
  for (const none of [undefined, null, '', ' , ']) assert.deepEqual([...sf.bakedExceptions(none)], [], String(none));
  assert.equal(sf.BAKE_SETTING, 'ECLD_BAKE');
});

test('a name ECLD_BAKE holds that is no such entry ends the build, each in its own line', (t) => {
  const s = serverless(t);
  assert.deepEqual(refusal(() => bake(s.src, sf.bakedExceptions('backend.js,gone.pem'))), [
    NAMED_HEAD,
    '       ECLD_BAKE names backend.js, which src/serverless holds as no such file',
    '       ECLD_BAKE names gone.pem, which src/serverless holds as no such file',
    ...NAMED_TAIL,
  ]);
});

for (const target of ['/etc/passwd', '../../secret.txt', '../serverless/../x']) {
  test(`a link to ${target} ends the build unless ECLD_BAKE names it, and is baked as a link`, () => {
    const listing = [{ path: 'backend.js', kind: 'file', target: null }, { path: 'out', kind: 'link', target }];
    assert.deepEqual(refusal(() => sf.bakedFiles(listing, new Set())),
      [NAMED_HEAD, `       src/serverless/out (a link to ${target}, outside src/serverless)`, ...NAMED_TAIL]);
    const found = sf.bakedFiles(listing, new Set(['out']));
    assert.deepEqual(found.baked, [{ path: 'backend.js', target: null }, { path: 'out', target }]);
    assert.ok(sf.bakeNotice(found).includes(`\t   src/serverless/out -> ${target}`));
  });
}

test('a link is read from its own directory: lib/a -> ../b stays inside, lib/a -> ../../b leads out; an absolute or drive target leads out', () => {
  assert.equal(sf.leadsOut('lib/a', '../b'), false);
  assert.equal(sf.leadsOut('lib/a', 'sub/../b'), false);
  assert.equal(sf.leadsOut('a', 'lib/real.js'), false);
  assert.equal(sf.leadsOut('lib/a', '../../b'), true);
  assert.equal(sf.leadsOut('a', '../serverless/../x'), true);
  assert.equal(sf.leadsOut('a', '..'), true);
  assert.equal(sf.leadsOut('lib/a', '..\\..\\b'), true);
  for (const target of ['/etc/passwd', 'C:\\Windows', 'c:/x', '\\\\host\\share', '\\x']) assert.equal(sf.leadsOut('a', target), true, target);
});

test('a link inside src/serverless is baked with its target without ECLD_BAKE', () => {
  const found = sf.bakedFiles([{ path: 'alias.js', kind: 'link', target: 'lib/real.js' }, { path: 'lib/real.js', kind: 'file', target: null }], new Set());
  assert.deepEqual(found, { baked: [{ path: 'alias.js', target: 'lib/real.js' }, { path: 'lib/real.js', target: null }], empty: [] });
  assert.ok(sf.bakeNotice(found).includes('\t   src/serverless/alias.js -> lib/real.js'));
});

test('a symbolic link to a file outside src/serverless ends the build unless ECLD_BAKE names it, and is copied as a link', (t) => {
  const s = serverless(t);
  put(s.dir, 'secret.txt');
  if (!link(t, '../../secret.txt', path.join(s.src, 'out'), 'file')) return;
  assert.deepEqual(refusal(() => bake(s.src)), [NAMED_HEAD, '       src/serverless/out (a link to ../../secret.txt, outside src/serverless)', ...NAMED_TAIL]);
  const found = bake(s.src, new Set(['out']));
  assert.ok(sf.bakeNotice(found).includes('\t   src/serverless/out -> ../../secret.txt'));
  sf.copyServerless(s.src, s.dest);
  assert.equal(fs.readlinkSync(path.join(s.dest, 'out')), '../../secret.txt');
});

test('a symbolic link inside src/serverless is baked and copied as a link, its target as it reads', (t) => {
  const s = serverless(t);
  put(s.src, 'lib/real.js', 'module.exports = 1;\n');
  if (!link(t, 'lib/real.js', path.join(s.src, 'alias.js'), 'file')) return;
  const found = bake(s.src);
  assert.deepEqual(found.baked, [{ path: 'alias.js', target: 'lib/real.js' }, { path: 'backend.js', target: null }, { path: 'lib/real.js', target: null }]);
  assert.ok(sf.bakeNotice(found).includes('\t   src/serverless/alias.js -> lib/real.js'));
  sf.copyServerless(s.src, s.dest);
  assert.ok(fs.lstatSync(path.join(s.dest, 'alias.js')).isSymbolicLink());
  assert.equal(fs.readlinkSync(path.join(s.dest, 'alias.js')), 'lib/real.js');
});

test('a directory link to a directory outside src/serverless is a link that leads out', (t) => {
  const s = serverless(t);
  put(s.dir, 'outside/config.json', '{}\n');
  if (!link(t, path.join(s.dir, 'outside'), path.join(s.src, 'shared'), 'junction')) return;
  const lines = refusal(() => bake(s.src));
  assert.equal(lines[0], NAMED_HEAD);
  assert.match(lines[1], /^ {7}src\/serverless\/shared \(a link to .*outside.*, outside src\/serverless\)$/);
});

test('an empty directory is said and not baked; a directory that holds empty directories alone is one', (t) => {
  const s = serverless(t);
  fs.mkdirSync(path.join(s.src, 'empty'));
  fs.mkdirSync(path.join(s.src, 'nested', 'inner', 'deeper'), { recursive: true });
  const found = bake(s.src);
  assert.deepEqual(found, { baked: [{ path: 'backend.js', target: null }], empty: ['empty', 'nested'] });
  assert.deepEqual(sf.bakeNotice(found).slice(0, 2), [
    '\t   src/serverless/empty/ holds nothing: the image holds no empty directory, and it is not baked.',
    '\t   src/serverless/nested/ holds nothing: the image holds no empty directory, and it is not baked.',
  ]);
});

test('an entry 64 names below the enclave\'s root is baked, one 65 names below ends the build', () => {
  // /etny-securelock/serverless is 2 names: an entry 62 names below it is
  // the 64th below the root.
  const at64 = [...Array(61).fill('d'), 'f'].join('/');
  assert.deepEqual(sf.bakedFiles([{ path: at64, kind: 'file', target: null }], new Set()).baked, [{ path: at64, target: null }]);
  assert.deepEqual(refusal(() => sf.bakedFiles([{ path: `d/${at64}`, kind: 'file', target: null }], new Set())),
    [CANNOT_HEAD, `       src/serverless/d/${at64} lies more than 64 names below the enclave's root`]);
  assert.equal(sf.DEPTH_MAX, 64);
});

test('an entry whose path in the enclave takes 4095 bytes is baked, one of 4096 bytes ends the build', () => {
  const at4095 = 'a'.repeat(4095 - sf.SERVERLESS_IN_ENCLAVE.length - 1);
  assert.equal(Buffer.byteLength(`${sf.SERVERLESS_IN_ENCLAVE}/${at4095}`), 4095);
  assert.deepEqual(sf.bakedFiles([{ path: at4095, kind: 'file', target: null }], new Set()).baked, [{ path: at4095, target: null }]);
  const at4096 = `${at4095.slice(1)}é`;
  assert.equal(Buffer.byteLength(`${sf.SERVERLESS_IN_ENCLAVE}/${at4096}`), 4096);
  assert.deepEqual(refusal(() => sf.bakedFiles([{ path: at4096, kind: 'file', target: null }], new Set())),
    [CANNOT_HEAD, `       src/serverless/${at4096} takes 4096 bytes or more as the enclave's path ${sf.SERVERLESS_IN_ENCLAVE}/${at4096}`]);
  assert.equal(sf.PATH_MAX, 4096);
});

test('an entry the enclave\'s image cannot hold ends the build in its own words: neither a file, a directory nor a link; a newline in a path or a link\'s target', () => {
  for (const [entry, words] of [
    [{ path: 'fifo', kind: 'other', target: null }, '       src/serverless/fifo is neither a regular file, a directory nor a symbolic link: the image holds no such entry'],
    [{ path: 'a\nb', kind: 'file', target: null }, '       src/serverless/"a\\nb": a path or a link\'s target holds a newline'],
    [{ path: 'l', kind: 'link', target: 'x\ny' }, '       src/serverless/"l": a path or a link\'s target holds a newline'],
  ]) {
    assert.deepEqual(refusal(() => sf.bakedFiles([{ path: 'backend.js', kind: 'file', target: null }, entry], new Set(['l']))), [CANNOT_HEAD, words]);
  }
});

test('the refusals of what the image cannot hold stand before those of the names, and every refusal is listed', () => {
  const lines = refusal(() => sf.bakedFiles([
    { path: 'server.pem', kind: 'file', target: null },
    { path: 'pipe', kind: 'other', target: null },
    { path: 'sock', kind: 'other', target: null },
  ], new Set()));
  assert.deepEqual(lines, [CANNOT_HEAD,
    '       src/serverless/pipe is neither a regular file, a directory nor a symbolic link: the image holds no such entry',
    '       src/serverless/sock is neither a regular file, a directory nor a symbolic link: the image holds no such entry']);
});

test('the entries are read depth first in name order without following a link', (t) => {
  const s = serverless(t);
  put(s.src, 'b/z.js');
  put(s.src, 'b/a.js');
  put(s.src, 'a.js');
  fs.mkdirSync(path.join(s.src, 'c'));
  assert.deepEqual(sf.entriesOf(s.src), [
    { path: 'a.js', kind: 'file', target: null },
    { path: 'b/a.js', kind: 'file', target: null },
    { path: 'b/z.js', kind: 'file', target: null },
    { path: 'backend.js', kind: 'file', target: null },
    { path: 'c', kind: 'empty', target: null },
  ]);
});

// Each road's template's src/serverless, the files of its build's context.
const TEMPLATE_FILES = {
  Nodenithy: ['backend.js'],
  Pynithy: ['Dockerfile.serverless', '__init__.py', 'backend.py', 'requirements.txt'],
};

for (const road of ['Nodenithy', 'Pynithy']) {
  test(`${road}: the build prints the files it bakes, and a refusal ends it with status 1 before it copies anything or runs docker`, (t) => {
    const p = h.project(t, road);
    if (!p) return;
    put(p.serverless, '.settings');
    put(p.serverless, 'server.pem', 'a value of the developer\'s\n');
    const refused = h.build(p, h.machine());
    assert.equal(refused.status, 1, refused.out + refused.err);
    assert.deepEqual(refused.err.split(/\r?\n/).filter(Boolean), [NAMED_HEAD, '       src/serverless/server.pem (a .env* or key file)', ...NAMED_TAIL]);
    assert.deepEqual(refused.log, []);
    assert.ok(!fs.existsSync(p.context));
    const named = h.build(p, h.machine({ packages: road === 'Pynithy' ? h.PIP_PACKAGES : h.PACKAGES }), { ECLD_BAKE: 'server.pem' });
    assert.equal(named.status, 0, named.out + named.err);
    const files = ['.settings', ...TEMPLATE_FILES[road], 'server.pem'];
    const out = named.out.split(/\r?\n/);
    const at = out.indexOf(BAKED_HEAD);
    assert.ok(at >= 0, named.out);
    assert.deepEqual(out.slice(at + 1, at + 1 + files.length), files.map((name) => `\t   src/serverless/${name}`));
    // Every build of the road read src/serverless as it is in its context.
    assert.ok(named.state.contexts.length > 0);
    for (const context of named.state.contexts) assert.deepEqual(context, files);
  });

  test(`${road}: src/serverless/.env ends the build whatever ECLD_BAKE names`, (t) => {
    const p = h.project(t, road);
    if (!p) return;
    put(p.serverless, '.env', 'KEY=1\n');
    const r = h.build(p, h.machine(), { ECLD_BAKE: '.env' });
    assert.equal(r.status, 1);
    assert.equal(r.err.split(/\r?\n/)[0], 'ERROR: src/serverless holds a file named .env or .env.<name>:');
    assert.ok(r.err.includes('       src/serverless/.env\n'));
    assert.deepEqual(r.log, []);
  });
}

test('a directory whose name the build gives as no entry is neither listed nor copied; a file of that name is an entry', (t) => {
  const s = serverless(t);
  put(s.src, '__pycache__/backend.cpython-314.pyc', Buffer.from([0x61, 0x0d, 0x0d, 0x0a]));
  put(s.src, 'lib/__pycache__/util.cpython-314.pyc', Buffer.from([0x61, 0x0d, 0x0d, 0x0a]));
  put(s.src, 'lib/util.py', 'x = 1\n');
  put(s.src, 'cache/__pycache__/a.pyc', Buffer.from([0]));
  put(s.src, 'data/__pycache__', 'a file of that name\n');
  const NOT = ['__pycache__'];
  assert.deepEqual(sf.entriesOf(s.src, NOT), [
    { path: 'backend.js', kind: 'file', target: null },
    { path: 'cache', kind: 'empty', target: null },
    { path: 'data/__pycache__', kind: 'file', target: null },
    { path: 'lib/util.py', kind: 'file', target: null },
  ]);
  sf.copyServerless(s.src, s.dest, NOT);
  assert.deepEqual(copied(s.dest), ['backend.js', 'data/__pycache__', 'lib/util.py']);
  // Without the name, as the Nodenithy build reads and copies, every directory is entered.
  assert.deepEqual(sf.entriesOf(s.src).map((entry) => entry.path), [
    '__pycache__/backend.cpython-314.pyc', 'backend.js', 'cache/__pycache__/a.pyc', 'data/__pycache__', 'lib/__pycache__/util.cpython-314.pyc', 'lib/util.py',
  ]);
  sf.copyServerless(s.src, s.dest);
  assert.deepEqual(copied(s.dest), ['__pycache__/backend.cpython-314.pyc', 'backend.js', 'cache/__pycache__/a.pyc', 'data/__pycache__',
    'lib/__pycache__/util.cpython-314.pyc', 'lib/util.py']);
});

test('the package ships serverlessFiles.js', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('serverlessFiles.js'));
});
