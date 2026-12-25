// ecld-test (test.js) on a Pynithy project, whose src/serverless holds
// backend.py and no backend.js: ecld-test and ecld-test serve end with
// status 2 over PYTHON_BACKEND on the error output, with nothing staged in
// the system's temporary folder, nothing run and no port listened on; a
// project that holds both files runs as a Nodenithy project does. The use
// ecld-test prints for --help says it in one line.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const local = require('../test.js');
const { USAGE } = require('../commandHelp.js');

const ROOT = path.join(__dirname, '..');
const BACKEND_PY = 'def hello(msg="World"):\n    return "Hello " + msg\n';
const BACKEND_JS = 'function hello(msg = "World") { return "Hello " + msg; }\nmodule.exports = { hello };\n';

// A scratch project whose src/serverless holds `files`, with a temporary
// folder of its own.
function project(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-test-pynithy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'src', 'serverless', name), text);
  fs.writeFileSync(path.join(dir, '.env'), 'PROJECT_NAME=demo\nSERVICE_TYPE=Pynithy\n');
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(tmp);
  return { dir, tmp };
}

// ecld-test with `args` in the project `p`, the system's temporary folder
// p.tmp, the environment of this process less the variables a run reads.
function ecldTest(p, args) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|esr_.*|wallet_address|node_path|tmp|temp|tmpdir)$/i.test(k)));
  return spawnSync(process.execPath, [path.join(ROOT, 'test.js'), ...args],
    { cwd: p.dir, env: { ...base, TMP: p.tmp, TEMP: p.tmp, TMPDIR: p.tmp }, encoding: 'utf8', timeout: 60000 });
}

test('ecld-test and ecld-test serve on a project that holds backend.py and no backend.js end with status 2 over the one sentence on the error output, stage nothing, run nothing and listen on no port', (t) => {
  const p = project(t, { 'backend.py': BACKEND_PY });
  assert.equal(local.pythonBackend(path.join(p.dir, 'src')), true);
  for (const args of [['hello("World")'], ['--file', 'payload.py'], ['serve', '--port', '0']]) {
    const r = ecldTest(p, args);
    assert.equal(r.status, 2, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
    assert.equal(r.stderr, `${local.PYTHON_BACKEND}\n`, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
    assert.deepEqual(fs.readdirSync(p.tmp), [], 'nothing staged');
  }
  assert.ok(local.PYTHON_BACKEND.startsWith('ecld-test: src/serverless holds backend.py and no backend.js: this is a Pynithy project'));
  assert.ok(local.PYTHON_BACKEND.endsWith('run ecld-test of ethernity-cloud-sdk-py in this project. Nothing was run.'));
  assert.deepEqual(USAGE['ecld-test'].filter((line) => /Pynithy/.test(line)),
    ['A Pynithy project (backend.py and no backend.js) ends it with status 2: run ecld-test of ethernity-cloud-sdk-py there.']);
});

test('a project whose src/serverless holds backend.js and backend.py runs as a Nodenithy project does', (t) => {
  const p = project(t, { 'backend.py': BACKEND_PY, 'backend.js': BACKEND_JS });
  assert.equal(local.pythonBackend(path.join(p.dir, 'src')), false);
  const r = ecldTest(p, ['hello("x")']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!r.stderr.includes(local.PYTHON_BACKEND));
  assert.match(r.stdout, /^backend : .*backend\.js$/m);
  assert.equal(JSON.parse(JSON.parse(/^result {3}: (.*)$/m.exec(r.stdout)[1])).data, 'Hello x');
});
