// The Nodenithy template's src/preStart.mjs run as `npm start` runs it, in a
// scratch project whose node_modules link this package and dotenv and hold
// the runner's enums.js at RUNNER_COMMIT (helpers/runnerCheckout.js): a row
// fills the template's constants with the runner's word, the row's chain id
// and no twin; a name of no row and a row that holds no PoX end the start
// with the sentence ecld-run gives, the template left as it is. Skipped where
// no checkout holds the runner's commit or this host makes no link.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const networks = require('../networks.js');
const poxCheck = require('../poxCheck.js');
const { runnerEnums, runnerFile, runnerNotHeld } = require('./helpers/runnerCheckout.js');

const ROOT = path.join(__dirname, '..');
const enumsBytes = runnerFile('enums.js');
const link = process.platform === 'win32' ? 'junction' : 'dir';

// A scratch project with the template's src/ and `envFile` as its .env; null
// where this host makes no link.
function project(t, envFile) {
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
  for (const file of ['preStart.mjs', 'ec_helloworld_example.js']) fs.copyFileSync(path.join(ROOT, 'nodenithy', 'src', file), path.join(dir, 'src', file));
  fs.writeFileSync(path.join(dir, '.env'), envFile);
  return dir;
}

const start = (dir) => spawnSync(process.execPath, ['src/preStart.mjs'], {
  cwd: dir, encoding: 'utf8', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(exec_.*|esr_.*|ipfs_.*|project_name|blockchain_network|trusted_zone_image)$/i.test(k))),
});

test.describe('the Nodenithy template\'s preStart', { skip: enumsBytes === null ? runnerNotHeld() : false }, () => {
  test('a row fills the constants: the runner\'s word, the row\'s chain id, no twin, the project\'s names and IPFS API', async (t) => {
    const enums = await runnerEnums();
    const dir = project(t, 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=BLOXBERG_TESTNET\nTRUSTED_ZONE_IMAGE=etny-nodenithy-testnet-pox20\nIPFS_ENDPOINT=http://127.0.0.1:5001\n');
    if (!dir) return;
    const r = start(dir);
    assert.equal(r.status, 0, r.stderr);
    const text = fs.readFileSync(path.join(dir, 'src', 'ec_helloworld_example.js'), 'utf8');
    for (const line of [
      'const PROJECT_NAME = "demo";', 'const TRUSTED_ZONE_IMAGE = "etny-nodenithy-testnet-pox20";',
      `const NETWORK_ADDRESS = "${enums.ECAddress.BLOXBERG.TESTNET_ADDRESS}";`, 'const CHAIN_ID = 8995;',
      'const UNSAFE_NETWORK = null;', 'const IPFS_ENDPOINT = "http://127.0.0.1:5001";',
    ]) assert.ok(text.split(/\r?\n/).includes(line), line);
  });

  test('a name of no row and a row that holds no PoX end the start with one sentence, the template left as it is', (t) => {
    for (const [name, said] of [
      ['BLOXBERG_MAINNET', networks.unknownNetwork('BLOXBERG_MAINNET')],
      ['Polygon_Amoy_Testnet', poxCheck.noContract(networks.rowOf('Polygon_Amoy_Testnet'))],
      ['Bloxberg_Testnet_Unsafe', poxCheck.noContract(networks.rowOf('Bloxberg_Testnet_Unsafe'))],
    ]) {
      const dir = project(t, `PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=${name}\n`);
      if (!dir) return;
      const r = start(dir);
      assert.equal(r.status, 1, name);
      assert.equal(r.stderr.trim(), `preStart: ${said}`);
      assert.equal(fs.readFileSync(path.join(dir, 'src', 'ec_helloworld_example.js'), 'utf8'),
        fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'ec_helloworld_example.js'), 'utf8'));
    }
  });
});
