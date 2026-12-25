// Saved state at a publish: with saved state on, before the registration of
// an image the registry does not hold, the publish says that a new version
// starts with empty saved state, with the number of keys the state wallet of
// the version before committed (keyCount of the row's state registry); it
// asks at a terminal where that wallet committed any and goes on without
// one, and a read that fails ends it. The harvest's state wallet is recorded
// in .env as ESR_WALLET_ADDRESS. Over the stand-in chain in this process
// (imageRegistry.js savedStateNotice) and over the stand-ins of a whole
// publish (helpers/publish_run.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ethers } = require('ethers');
const { cutState, install } = require('./helpers/standin_chain.js');
const { litvmCheckout, notHeld, shownAt, specJson } = require('./helpers/litvmCheckout');
const h = require('./helpers/publish_run.js');
const { ImageRegistry, KEY_COUNT_ABI, EMPTY_STATE_QUESTION, savedStateNotice } = require('../imageRegistry.js');
const { stateWalletOf } = require('../registration.js');

const WALLET = ethers.utils.getAddress(`0x${'5e'.repeat(20)}`);
const NOTICE = '\t⚠  A new version starts with empty saved state: its enclave is a new identity with a state wallet of its own.';
const savedKeys = (n) => `\t   The version before saved ${n} key(s) under its state wallet ${WALLET}; they stay readable by that version alone.`;
const STATE_ON = { ESR_ENABLED: 'true', ESR_WALLET_ADDRESS: WALLET };

test.describe('the notice over the stand-in chain in this process', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-saved-state-'));
  const file = path.join(dir, 'chain.json');
  install(ethers, file);
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // savedStateNotice of the image QmA for `env`, the version before's wallet
  // holding `keys` keys (the read failing with `fails`), QmA registered with
  // `registered`, a terminal answering `terminal` (null: no terminal).
  async function notice({ env = STATE_ON, keys = 0, fails = false, registered = false, terminal = null } = {}) {
    const state = cutState({ [h.ADDRESS]: 10n ** 18n });
    const registry = state.stateRegistries[h.ROW.stateRegistry.toLowerCase()];
    registry.keyCounts[WALLET.toLowerCase()] = keys;
    registry.fails = fails;
    if (registered) {
      Object.values(state.registries)[0].images.QmA = { owner: h.ADDRESS, version: 'v3', name: 'demo', compose: 'QmC', session: h.SESSION, fee: 0, rewardAddress: h.ADDRESS, cert: '', peer: '' };
    }
    fs.writeFileSync(file, JSON.stringify(state));
    const lines = [];
    const asked = [];
    const status = await savedStateNotice({
      registry: new ImageRegistry(h.ROW, h.KEY), env, ipfsHash: 'QmA', isTTY: terminal !== null,
      ask: async (question) => { asked.push(question); return terminal; }, log: (line) => lines.push(line),
    });
    return { status, lines, asked, reads: JSON.parse(fs.readFileSync(file, 'utf8')).reads };
  }

  test('a version before that saved 3 keys is told with its wallet; a terminal is asked, y or yes goes on, and so does a publish without a terminal', async () => {
    for (const terminal of [null, 'y', 'yes', 'YES']) {
      const r = await notice({ keys: 3, terminal });
      assert.equal(r.status, null, String(terminal));
      assert.deepEqual(r.lines, [NOTICE, savedKeys(3)]);
      assert.deepEqual(r.asked, terminal === null ? [] : [EMPTY_STATE_QUESTION]);
      assert.deepEqual(r.reads.filter((m) => m === 'imageDetails' || m === 'keyCount'), ['imageDetails', 'keyCount']);
    }
    assert.equal(EMPTY_STATE_QUESTION, '\tPublish this version with empty saved state? [y/N]: ');
  });

  test('a terminal that answers no, or anything but y or yes, ends the publish with status 1 and nothing registered', async () => {
    for (const terminal of ['n', 'no', '', 'later']) {
      const r = await notice({ keys: 3, terminal });
      assert.equal(r.status, 1, terminal);
      assert.deepEqual(r.lines, [NOTICE, savedKeys(3), '\t✖  Nothing was registered.']);
    }
  });

  test('a version before that saved no key is told and not asked', async () => {
    const r = await notice({ keys: 0, terminal: 'n' });
    assert.equal(r.status, null);
    assert.deepEqual(r.lines, [NOTICE, savedKeys(0)]);
    assert.deepEqual(r.asked, []);
  });

  test('without a state wallet of a version before no count is read', async () => {
    const r = await notice({ env: { ESR_ENABLED: 'true' }, keys: 3, terminal: 'n' });
    assert.equal(r.status, null);
    assert.deepEqual(r.lines, [NOTICE, '\t   No state wallet of a version before is recorded in .env.']);
    assert.ok(!r.reads.includes('keyCount'));
    assert.deepEqual(r.asked, []);
  });

  test('a count that cannot be read ends the publish with status 1 before the registration', async () => {
    const r = await notice({ fails: true });
    assert.equal(r.status, 1);
    assert.equal(r.lines[0], NOTICE);
    assert.match(r.lines[1], new RegExp(`^\\t✖  Could not read the keys the version before saved \\(keyCount of ${WALLET}\\): .*the state registry does not answer`));
  });

  test('nothing is said with saved state off, nor for an image the registry holds already', async () => {
    for (const r of [await notice({ env: { ESR_ENABLED: 'false', ESR_WALLET_ADDRESS: WALLET }, keys: 3, terminal: 'n' }), await notice({ keys: 3, registered: true, terminal: 'n' })]) {
      assert.equal(r.status, null);
      assert.deepEqual(r.lines, []);
      assert.ok(!r.reads.includes('keyCount'));
    }
  });

  test('stateKeyCount reads keyCount of the wallet at the row\'s state registry', async () => {
    const state = cutState();
    state.stateRegistries[h.ROW.stateRegistry.toLowerCase()].keyCounts[WALLET.toLowerCase()] = 7;
    fs.writeFileSync(file, JSON.stringify(state));
    assert.equal(await new ImageRegistry(h.ROW, h.KEY).stateKeyCount(WALLET.toLowerCase()), 7n);
  });
});

const checkout = litvmCheckout();
const stateAbi = checkout === null ? null : shownAt(checkout, 'abi/EnclaveStateRegistry.json');

test('the keyCount fragment is the state registry\'s of abi/EnclaveStateRegistry.json', { skip: stateAbi === null ? notHeld() : false }, () => {
  const parsed = JSON.parse(stateAbi.toString('utf8'));
  const theirs = new ethers.utils.Interface(Array.isArray(parsed) ? parsed : parsed.abi).getFunction('keyCount');
  const ours = new ethers.utils.Interface(KEY_COUNT_ABI).getFunction('keyCount');
  assert.equal(ours.format('full'), theirs.format('full'));
  assert.equal(ours.stateMutability, theirs.stateMutability);
});

test('the state wallet of a harvest is the address of the first line that holds ESR_WALLET_ADDRESS: and 0x and 40 hex digits to its end, at a line\'s start or behind the Python securelock\'s log prefix, a CR at its end dropped', () => {
  assert.match(h.PYTHON_LOG_FORMAT, /^%\(asctime\)s - %\(levelname\)s - %\(message\)s$/);
  const logged = h.pythonLogLine(`ESR_WALLET_ADDRESS: ${WALLET}`);
  assert.ok(logged.endsWith(` - INFO - ESR_WALLET_ADDRESS: ${WALLET}`) && !logged.startsWith('ESR_WALLET_ADDRESS'), logged);
  const other = ethers.utils.getAddress(`0x${'6f'.repeat(20)}`);
  for (const output of [
    `PUBLIC_KEY:\n-----BEGIN CERTIFICATE-----\nx\n-----END CERTIFICATE-----\nESR_WALLET_ADDRESS: ${WALLET}\nSUITE2_KEY:0051:aa\n`,
    `${h.pythonLogLine('PUBLIC_CERT: -----BEGIN CERTIFICATE-----')}\nx\n-----END CERTIFICATE-----\n${logged}\n`,
    `x ESR_WALLET_ADDRESS: ${WALLET}\n`,
    `ESR_WALLET_ADDRESS: ${WALLET}\r\n`, `${logged}\r`, `${logged}`,
    `ESR_WALLET_ADDRESS: ${WALLET} and more\nESR_WALLET_ADDRESS: ${WALLET}\nESR_WALLET_ADDRESS: ${other}\n`,
  ]) {
    assert.equal(stateWalletOf(output), WALLET, JSON.stringify(output));
  }
  for (const output of ['', 'PUBLIC_KEY:\n', null, 'ESR_WALLET_ADDRESS: 0x1234\n', `ESR_WALLET_ADDRESS:${WALLET}\n`,
    `ESR_WALLET_ADDRESS: ${WALLET.slice(0, -1)}\n`, `${h.pythonLogLine(`ESR_WALLET_ADDRESS: ${WALLET.slice(0, -1)}`)}\n`,
    `ESR_WALLET_ADDRESS: ${WALLET}0\n`, `ESR_WALLET_ADDRESS: ${WALLET} \n`, `${logged} (derived)\n`, `ESR_WALLET_ADDRESS: ${WALLET}\r\r\n`]) {
    assert.equal(stateWalletOf(output), null, JSON.stringify(output));
  }
});

const keySet = specJson('key-set.json');
const KEY = keySet && keySet.vectors.images.securelock.publicKey.replace(/^0x/, '');
const methods = (chain) => chain.sent.filter((s) => s.status === 1).map((s) => s.method);
const stateEnv = (extra = '') => h.envFile(`ESR_ENABLED=true\nBUILD_STATE_REGISTRY=${h.ROW.stateRegistry}\n${extra}`);
const harvested = (extra) => ({ ...h.scenario(KEY), ...extra, harvest: { output: `PUBLIC_KEY:\n${h.PEM}\nSUITE2_KEY:0051:${KEY}\nESR_WALLET_ADDRESS: ${WALLET}\n`, status: 0 } });

test.describe('a publish with saved state on', { skip: keySet === null && notHeld() }, () => {
  test('a first version is told before its registration that it starts with empty saved state, and records the wallet its harvest printed; a publish of the same image says nothing', async (t) => {
    const p = h.project(t);
    if (!p) return;
    const first = await h.publish(p, { env: stateEnv(), state: h.chainState(KEY), scene: harvested() });
    assert.equal(first.status, 0, first.out);
    assert.ok(first.out.indexOf(NOTICE) >= 0 && first.out.indexOf(NOTICE) < first.out.indexOf('Registering demo v3'), first.out);
    assert.match(first.out, /\t {3}No state wallet of a version before is recorded in \.env\./);
    assert.match(first.envFile, new RegExp(`^ESR_WALLET_ADDRESS=${WALLET}$`, 'm'));
    assert.ok(first.out.includes(`\t✔  ESR identity address: ${WALLET}`));
    assert.doesNotMatch(first.out, /starts EMPTY|Fund it/);
    const again = await h.publish(p, { env: first.envFile, scene: harvested() });
    assert.equal(again.status, 0, again.out);
    assert.ok(!again.out.includes('empty saved state'), again.out);
  });

  test('a version before with 3 keys and a typed no ends the publish with nothing sent; without a terminal the publish goes on', async (t) => {
    const state = h.chainState(KEY);
    state.stateRegistries[h.ROW.stateRegistry.toLowerCase()].keyCounts[WALLET.toLowerCase()] = 3;
    const p = h.project(t);
    if (!p) return;
    const refused = await h.publish(p, { env: stateEnv(`ESR_WALLET_ADDRESS=${WALLET}\n`), state, scene: harvested(), terminal: { prompt: /\[y\/N\]: $/, reply: 'n' } });
    assert.equal(refused.status, 1, refused.out);
    assert.ok(refused.out.includes(savedKeys(3)), refused.out);
    assert.ok(refused.out.includes('\t✖  Nothing was registered.'));
    assert.deepEqual(methods(refused.chain), []);
    const q = h.project(t);
    const unattended = await h.publish(q, { env: stateEnv(`ESR_WALLET_ADDRESS=${WALLET}\n`), state, scene: harvested() });
    assert.equal(unattended.status, 0, unattended.out);
    assert.ok(unattended.out.includes(savedKeys(3)));
    assert.equal(methods(unattended.chain)[0], 'registerImage');
  });
});
