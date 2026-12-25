// The templates' src/preStart.mjs (Nodenithy's and Pynithy's, one file) run
// as `npm start` runs it, in a scratch project whose node_modules link this
// package and dotenv and hold the runner's enums.js at RUNNER_COMMIT
// (helpers/runnerCheckout.js): a row fills the template's constants with the
// runner's word, the row's chain id and no twin; a name of no row and a row
// that holds no PoX end the start with the sentence ecld-run gives, the
// template left as it is. Skipped where no checkout holds the runner's
// commit or this host makes no link. Each template's execution object is
// execution.js's defaults, its eleven keys, each imports the runner's enums
// by the file's name, and the two templates differ in the backend their
// payload calls alone.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const networks = require('../networks.js');
const poxCheck = require('../poxCheck.js');
const execution = require('../execution.js');
const { runnerEnums, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');

const ROOT = path.join(__dirname, '..');
const enumsBytes = runnerFile('enums.js');
const link = process.platform === 'win32' ? 'junction' : 'dir';
// Each template and the trustedzone its project builds against on the
// bloxberg testnet.
const ROADS = [['Nodenithy', 'nodenithy', 'etny-nodenithy-testnet-pox20'], ['Pynithy', 'pynithy', 'etny-pynithy-testnet-pox20']];

// A scratch project with the template `road`'s src/ and `envFile` as its
// .env; null where this host makes no link.
function project(t, road, envFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-prestart-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const modules = path.join(dir, 'node_modules');
  fs.mkdirSync(path.join(modules, '@ethernity-cloud', 'runner'), { recursive: true });
  try {
    fs.symlinkSync(ROOT, path.join(modules, '@ethernity-cloud', 'sdk-js'), link);
    fs.symlinkSync(path.join(ROOT, 'node_modules', 'dotenv'), path.join(modules, 'dotenv'), link);
  } catch (e) {
    t.skip(`this host makes no link: ${e.code}`);
    return null;
  }
  fs.writeFileSync(path.join(modules, '@ethernity-cloud', 'runner', 'package.json'), '{"name":"@ethernity-cloud/runner","type":"module"}\n');
  fs.writeFileSync(path.join(modules, '@ethernity-cloud', 'runner', 'enums.js'), enumsBytes);
  fs.mkdirSync(path.join(dir, 'src'));
  for (const file of ['preStart.mjs', 'ec_helloworld_example.js']) fs.copyFileSync(path.join(ROOT, road, 'src', file), path.join(dir, 'src', file));
  fs.writeFileSync(path.join(dir, '.env'), envFile);
  return dir;
}

const start = (dir) => spawnSync(process.execPath, ['src/preStart.mjs'], {
  cwd: dir, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(exec_.*|esr_.*|ipfs_.*|project_name|blockchain_network|trusted_zone_image)$/i.test(k))),
});

for (const [name, road, trustedzone] of ROADS) {
  test.describe(`the ${name} template's preStart`, { skip: enumsBytes === null ? runnerNotHeld() : false }, () => {
    test('a row fills the constants: the runner\'s word, the row\'s chain id, no twin, the project\'s names and IPFS API', async (t) => {
      const enums = await runnerEnums();
      const dir = project(t, road, `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=BLOXBERG_TESTNET\nTRUSTED_ZONE_IMAGE=${trustedzone}\nIPFS_ENDPOINT=http://127.0.0.1:5001\n`);
      if (!dir) return;
      const r = start(dir);
      assert.equal(r.status, 0, r.stderr);
      const text = fs.readFileSync(path.join(dir, 'src', 'ec_helloworld_example.js'), 'utf8');
      for (const line of [
        'const PROJECT_NAME = "demo";', `const TRUSTED_ZONE_IMAGE = "${trustedzone}";`,
        `const NETWORK_ADDRESS = "${enums.ECAddress.BLOXBERG.TESTNET_ADDRESS}";`, 'const CHAIN_ID = 8995;',
        'const UNSAFE_NETWORK = null;', 'const IPFS_ENDPOINT = "http://127.0.0.1:5001";',
        `const EXECUTION = ${JSON.stringify(execution.DEFAULTS)};`,
      ]) assert.ok(text.split(/\r?\n/).includes(line), line);
    });

    test('a name of no row and a row that holds no PoX end the start with one sentence, the template left as it is', (t) => {
      for (const [network, said] of [
        ['BLOXBERG_MAINNET', networks.unknownNetwork('BLOXBERG_MAINNET')],
        ['Polygon_Amoy_Testnet', poxCheck.noContract(networks.rowOf('Polygon_Amoy_Testnet'))],
        ['Bloxberg_Testnet_Unsafe', poxCheck.noContract(networks.rowOf('Bloxberg_Testnet_Unsafe'))],
      ]) {
        const dir = project(t, road, `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=${network}\n`);
        if (!dir) return;
        const r = start(dir);
        assert.equal(r.status, 1, network);
        assert.equal(r.stderr.trim(), `preStart: ${said}`);
        assert.equal(fs.readFileSync(path.join(dir, 'src', 'ec_helloworld_example.js'), 'utf8'),
          fs.readFileSync(path.join(ROOT, road, 'src', 'ec_helloworld_example.js'), 'utf8'));
      }
    });

    test('a project without a name or a network is told to run npx ecld-init', (t) => {
      const dir = project(t, road, 'IPFS_ENDPOINT=http://127.0.0.1:5001\n');
      if (!dir) return;
      const r = start(dir);
      assert.equal(r.status, 1);
      assert.equal(r.stderr.trim(), 'preStart: PROJECT_NAME and BLOCKCHAIN_NETWORK are not set in .env; run `npx ecld-init` first.');
    });
  });
}

test('the two templates\' preStart.mjs are one file', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'pynithy', 'src', 'preStart.mjs'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'preStart.mjs'), 'utf8'));
});

test('each template imports the runner\'s enums by the file\'s name, @ethernity-cloud/runner/enums.js, as preStart.mjs does: the runner\'s package holds no exports map', () => {
  for (const [, road] of ROADS) {
    const text = fs.readFileSync(path.join(ROOT, road, 'src', 'ec_helloworld_example.js'), 'utf8');
    const imports = [...text.matchAll(/^import .* from "(@ethernity-cloud\/runner[^"]*)";\r?$/gm)].map((m) => m[1]);
    assert.deepEqual(imports, ['@ethernity-cloud/runner', '@ethernity-cloud/runner/enums.js'], road);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'preStart.mjs'), 'utf8'), /^import \* as enums from '@ethernity-cloud\/runner\/enums\.js';\r?$/m);
  const manifest = runnerFile('package.json');
  if (manifest !== null) assert.equal(JSON.parse(manifest.toString('utf8')).exports, undefined);
});

test('each template\'s execution object is execution.js\'s defaults, its eleven keys', () => {
  const leaves = (object) => Object.entries(object).flatMap(([key, value]) => (value && typeof value === 'object' ? leaves(value).map((k) => `${key}.${k}`) : [key]));
  assert.equal(leaves(execution.DEFAULTS).length, 11);
  for (const [, road] of ROADS) {
    const text = fs.readFileSync(path.join(ROOT, road, 'src', 'ec_helloworld_example.js'), 'utf8');
    const m = /^const EXECUTION = (.*);$/m.exec(text);
    assert.ok(m, road);
    assert.deepEqual(JSON.parse(m[1]), execution.DEFAULTS, road);
    assert.deepEqual(leaves(JSON.parse(m[1])), leaves(execution.DEFAULTS), road);
  }
});

test('the Pynithy template\'s ec_helloworld_example.js is the Nodenithy one\'s but for the backend its payload calls: hello("World") into src/serverless/backend.py', () => {
  const nodenithy = fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'ec_helloworld_example.js'), 'utf8');
  const pynithy = fs.readFileSync(path.join(ROOT, 'pynithy', 'src', 'ec_helloworld_example.js'), 'utf8');
  assert.ok(pynithy.includes('// A call into src/serverless/backend.py; its return value is the task result.\nconst code = `hello("World")`;\n'));
  assert.equal(pynithy
    .replace('// A call into src/serverless/backend.py;', '// A call into src/serverless/backend.js;')
    .replace('const code = `hello("World")`;', 'const code = `hello("World");`;'), nodenithy);
  for (const gone of ['taskPrice', 'validators', 'duration:', 'initializePublicIntake']) assert.ok(!pynithy.includes(gone), gone);
});
