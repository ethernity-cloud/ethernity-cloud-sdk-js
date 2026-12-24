// ecld-init run again keeps what stands: each file of the template (src/,
// public/) is copied only where no file stands, and VERSION is written where
// none stands and kept where one does, each said in the Python SDK's
// sentences. The whole init runs once more in a project begun before: its
// answers given on its standard input, its npm install not run
// (helpers/no_install.js) and the name's owner read from the stand-in chain.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { copyTemplateFiles, keepVersion } = require('../init.js');
const { cutState } = require('./helpers/standin_chain.js');

const ROOT = path.join(__dirname, '..');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-init-keeps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const files = (root) => {
  const walk = (rel) => fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? walk(r) : [r];
  });
  return walk('').sort();
};

test('copyTemplateFiles writes each file where none stands and keeps each that stands', (t) => {
  const dest = path.join(scratch(t), 'src');
  const template = path.join(ROOT, 'nodenithy', 'src');
  const first = copyTemplateFiles(template, dest);
  assert.deepEqual(first.written.sort(), files(template));
  assert.deepEqual(first.kept, []);
  fs.writeFileSync(path.join(dest, 'serverless', 'backend.js'), 'module.exports = { mine: 1 };\n');
  fs.rmSync(path.join(dest, 'index.js'));
  const again = copyTemplateFiles(template, dest);
  assert.deepEqual(again.written, ['index.js']);
  assert.deepEqual(again.kept.sort(), files(template).filter((f) => f !== 'index.js'));
  assert.equal(fs.readFileSync(path.join(dest, 'serverless', 'backend.js'), 'utf8'), 'module.exports = { mine: 1 };\n');
  assert.ok(fs.readFileSync(path.join(dest, 'index.js')).equals(fs.readFileSync(path.join(template, 'index.js'))));
});

test('keepVersion writes VERSION where none stands and keeps one that stands', (t) => {
  const dir = scratch(t);
  const cwd = process.cwd();
  process.chdir(dir);
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(line);
  try {
    fs.writeFileSync('.env', 'PROJECT_NAME=demo\n');
    keepVersion();
    assert.match(fs.readFileSync('.env', 'utf8'), /^VERSION=v1$/m);
    fs.writeFileSync('.env', 'PROJECT_NAME=demo\nVERSION=7\n');
    keepVersion();
    assert.equal(fs.readFileSync('.env', 'utf8'), 'PROJECT_NAME=demo\nVERSION=7\n');
    assert.deepEqual(lines, ['VERSION 7 kept: ecld-build counts on from it']);
  } finally {
    console.log = log;
    process.chdir(cwd);
  }
});

// init.js run in `dir`, each prompt it shows answered by the first of
// `answers` whose pattern it matches (the empty answer otherwise).
function init(dir, answers, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-r', path.join(__dirname, 'helpers', 'no_install.js'), path.join(ROOT, 'init.js')],
      { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let pending = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      pending += chunk;
      if (!/: $/.test(pending)) return;
      const found = answers.find(([pattern]) => pattern.test(pending));
      pending = '';
      child.stdin.write(`${found ? found[1] : ''}\n`);
    });
    let err = '';
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('close', (status) => resolve({ status, out, err }));
  });
}

test('ecld-init run again keeps a changed backend.js, writes a deleted file of the template again and keeps VERSION 7', async (t) => {
  const dir = scratch(t);
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  for (const f of files(path.join(ROOT, 'nodenithy', 'src'))) {
    fs.mkdirSync(path.dirname(path.join(dir, 'src', f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'nodenithy', 'src', f), path.join(dir, 'src', f));
  }
  fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), 'module.exports = { mine: 1 };\n');
  fs.rmSync(path.join(dir, 'src', 'index.js'));
  fs.writeFileSync(path.join(dir, '.env'), 'PROJECT_NAME=demo\nVERSION=7\n');
  const chain = path.join(dir, 'chain.json');
  fs.writeFileSync(chain, JSON.stringify(cutState()));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|private_key|blockchain_network)$/i.test(k)));
  const r = await init(dir, [[/name for your project/, 'demo']], {
    ...env,
    ECLD_ESR_ENABLE: 'false', ECLD_EXEC_MODE: 'task', ECLD_INSTALLS: path.join(dir, 'installs.txt'), ECLD_STANDIN_CHAIN: chain,
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'helpers', 'standin_chain_preload.js'))}`,
  });
  assert.equal(r.status, 0, r.out + r.err);
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), 'utf8'), 'module.exports = { mine: 1 };\n');
  assert.ok(fs.existsSync(path.join(dir, 'src', 'index.js')));
  assert.match(r.out, /^ {2}src\/index\.js written$/m);
  assert.match(r.out, /^ {2}src\/serverless\/backend\.js kept: the file stands, init leaves it as it is$/m);
  assert.match(r.out, /^ {2}public\/index\.html written$/m);
  assert.match(r.out, /^VERSION 7 kept: ecld-build counts on from it$/m);
  const envFile = fs.readFileSync(path.join(dir, '.env'), 'utf8');
  assert.match(envFile, /^VERSION=7$/m);
  assert.match(envFile, /^BLOCKCHAIN_NETWORK=Bloxberg_Testnet$/m);
  assert.match(envFile, /^TRUSTED_ZONE_IMAGE=etny-nodenithy-testnet-pox20$/m);
  assert.match(r.out, /Image: 'demo' is available on the Bloxberg_Testnet blockchain\./);
  assert.equal(fs.readFileSync(path.join(dir, 'installs.txt'), 'utf8').split('\n').filter(Boolean).length, 1);
});

test('an owner of the image name that cannot be read ends ecld-init with status 1 after the sentence that says so, nothing more written', async (t) => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, '.env'), 'PROJECT_NAME=demo\n');
  const state = cutState();
  state.registries = {};
  const chain = path.join(dir, 'chain.json');
  fs.writeFileSync(chain, JSON.stringify(state));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|private_key|blockchain_network)$/i.test(k)));
  const r = await init(dir, [[/name for your project/, 'demo']], {
    ...env,
    ECLD_ESR_ENABLE: 'false', ECLD_EXEC_MODE: 'task', ECLD_INSTALLS: path.join(dir, 'installs.txt'), ECLD_STANDIN_CHAIN: chain,
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'helpers', 'standin_chain_preload.js'))}`,
  });
  assert.equal(r.status, 1, r.out + r.err);
  assert.match(r.out, /The owner of 'demo' could not be read: /);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'PROJECT_NAME=demo\n');
  assert.equal(fs.existsSync(path.join(dir, 'installs.txt')), false);
});
