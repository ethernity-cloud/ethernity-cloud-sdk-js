// A private key that is no key is refused with one fixed sentence before any
// library is handed it (privateKey.js keyRefusal and resolvePrivateKey;
// imageRegistry.js keyCheck, ImageRegistry and main; cas/session_registry.js):
// a value of 63 hex digits, of 65, with a letter outside hex, with a space
// inside and a mnemonic of twelve words, each made from a label. The
// sentence names the variable and the form; neither it nor the whole output
// of ecld-publish and of run/image_registry.js, standard output and standard
// error, holds a run of eight characters of the value. An empty value is one
// that is not set, as it is at every other place of the key's resolution. A
// key made from a label passes as before. The commands run over the stand-in
// chain (test/helpers/standin_chain.js), with no child process of their own
// and no request to a network.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ethers } = require('ethers');
const { cutState, install } = require('./helpers/standin_chain.js');
const networks = require('../networks.js');
const { KeyError, keyRefusal, resolvePrivateKey, walletAddress } = require('../privateKey.js');
const { ImageRegistry, keyCheck } = require('../imageRegistry.js');
const sessionRegistry = require('../cas/session_registry.js');

const ROOT = path.join(__dirname, '..');
const ROW = networks.rowOf('Bloxberg_Testnet');
const FAKE_CHILDREN = path.join(__dirname, 'helpers', 'fake_publish_children.js');
const CHAIN_PRELOAD = path.join(__dirname, 'helpers', 'standin_chain_preload.js');
const PROJECT = 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nDEVELOPER_FEE=0\nSERVICE_TYPE=Nodenithy\nVERSION=v1\n';

// The sentence that refuses the value of the variable `name`.
const sentence = (name) => `${name} is not a private key: 64 hex digits, with or without 0x before them, of a secp256k1 scalar from 1 to the group order less 1.`;

// 64 hex digits made from `label`: its SHA-256.
const digitsOf = (label) => crypto.createHash('sha256').update(label, 'utf8').digest('hex');

// Twelve words of the BIP-39 English list made from `label`: for each of the
// first twelve 16-bit numbers of its SHA-512, the word of that number mod
// 2048.
function wordsOf(label) {
  const bytes = crypto.createHash('sha512').update(label, 'utf8').digest();
  return Array.from({ length: 12 }, (_, i) => ethers.wordlists.en.getWord(bytes.readUInt16BE(2 * i) % 2048)).join(' ');
}

const DIGITS = digitsOf('keyForm: the digits of the values');
const NOT_KEYS = {
  '63 hex digits': DIGITS.slice(1),
  '65 hex digits': `${DIGITS}a`,
  'a letter outside hex': `${DIGITS.slice(0, 31)}g${DIGITS.slice(32)}`,
  'a space inside': `${DIGITS.slice(0, 32)} ${DIGITS.slice(32)}`,
  'a mnemonic of twelve words': wordsOf('keyForm: a mnemonic'),
};
const GOOD = `0x${digitsOf('keyForm: a key that passes')}`;
const GOOD_ADDRESS = new ethers.Wallet(GOOD).address;
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');

// The runs of eight characters of `value` that `text` holds.
function runsOf(value, text) {
  const runs = [];
  for (let at = 0; at + 8 <= value.length; at += 1) {
    if (text.includes(value.slice(at, at + 8))) runs.push(value.slice(at, at + 8));
  }
  return runs;
}

// The environment of a command: this process's without the variables of a
// key, a fee or the stand-ins, and with `env`.
function environment(env) {
  const base = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(ecld_.*|esr_.*|private_key|enc_private_key|wallet_address|developer_fee|node_options)$/i.test(k)));
  return { ...base, ...env };
}

// A scratch folder holding the project's .env and the stand-in chain's state,
// in which GOOD's wallet holds one coin.
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-key-form-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), PROJECT);
  fs.writeFileSync(path.join(dir, 'chain.json'), JSON.stringify(cutState({ [GOOD_ADDRESS]: 10n ** 18n })));
  return dir;
}

// `args` run by node in `dir` with `env` over the stand-in chain: its status
// and its whole output, standard output then standard error.
function command(dir, args, env) {
  const r = spawnSync(process.execPath, args, {
    cwd: dir, input: '', encoding: 'utf8', env: environment({ ECLD_STANDIN_CHAIN: path.join(dir, 'chain.json'), ...env }),
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, stdout: r.stdout, stderr: r.stderr };
}

test('the values of these tests: none is a private key, and the key made from a label is one', () => {
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    assert.throws(() => new ethers.Wallet(value.startsWith('0x') ? value : `0x${value}`), Error, what);
  }
  assert.equal(NOT_KEYS['a mnemonic of twelve words'].split(' ').length, 12);
  assert.equal(walletAddress(GOOD), GOOD_ADDRESS);
});

test('keyRefusal, keyCheck and ImageRegistry refuse each value that is no private key, an empty one among them, with the one sentence, which holds no run of eight characters of it; a key made from a label passes', () => {
  for (const [what, value] of Object.entries({ ...NOT_KEYS, 'an empty value': '' })) {
    assert.equal(keyRefusal('PRIVATE_KEY', value), sentence('PRIVATE_KEY'), what);
    assert.equal(keyRefusal('ECLD_PRIVATE_KEY', value), sentence('ECLD_PRIVATE_KEY'), what);
    assert.equal(keyCheck(value), sentence('PRIVATE_KEY'), what);
    assert.deepEqual(runsOf(value, keyCheck(value)), [], what);
    assert.throws(() => walletAddress(value), { message: 'not a secp256k1 private key' }, what);
  }
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    assert.throws(() => new ImageRegistry(ROW, value), (e) => e.message === sentence('PRIVATE_KEY') && runsOf(value, String(e.stack)).length === 0, what);
  }
  for (const value of [GOOD, GOOD.slice(2)]) {
    assert.equal(keyRefusal('PRIVATE_KEY', value), null);
    assert.equal(keyCheck(value), 'OK');
    assert.equal(new ImageRegistry(ROW, value).acct.address, GOOD_ADDRESS);
  }
});

test('resolvePrivateKey refuses a PRIVATE_KEY of ecld-publish and of ecld-run, and an ECLD_PRIVATE_KEY of ecld-run, that is set and is no private key: KeyError(2) over the sentence naming the variable, nothing logged or written; an empty one is one not set; a key made from a label is used as before', async () => {
  const lines = [];
  const deps = (env, file) => ({
    env, file, isTTY: false, log: (line) => lines.push(String(line)),
    prompt: async () => assert.fail('nothing is asked'), promptHidden: async () => assert.fail('nothing is asked'),
    writeEnv: () => assert.fail('nothing is written'),
  });
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    for (const [command, env, file, name] of [
      ['publish', { PRIVATE_KEY: value }, {}, 'PRIVATE_KEY'],
      ['publish', {}, { PRIVATE_KEY: value }, 'PRIVATE_KEY'],
      ['run', { PRIVATE_KEY: value }, { ECLD_PRIVATE_KEY: GOOD }, 'PRIVATE_KEY'],
      ['run', {}, { ECLD_PRIVATE_KEY: value }, 'ECLD_PRIVATE_KEY'],
    ]) {
      const where = `${command} ${JSON.stringify(Object.keys(env).length ? 'env' : 'file')} ${name}: ${what}`;
      await assert.rejects(resolvePrivateKey(command, deps(env, file)),
        (e) => e instanceof KeyError && e.exitCode === 2 && e.message === sentence(name), where);
      assert.deepEqual(lines, [], where);
    }
  }
  await assert.rejects(resolvePrivateKey('publish', deps({ PRIVATE_KEY: '' }, {})), (e) => e.exitCode === 2 && /^No wallet is configured/.test(e.message));
  await assert.rejects(resolvePrivateKey('run', deps({ PRIVATE_KEY: '' }, { ECLD_PRIVATE_KEY: '' })), (e) => e.exitCode === 1 && /^no signing key\./.test(e.message));
  assert.equal(await resolvePrivateKey('publish', deps({ PRIVATE_KEY: GOOD }, {})), GOOD);
  assert.equal(await resolvePrivateKey('run', deps({}, { ECLD_PRIVATE_KEY: GOOD.slice(2) })), GOOD.slice(2));
  assert.deepEqual(lines, []);
});

test('ecld-publish ends with status 2 and the sentence on each PRIVATE_KEY that is no private key, starting nothing, its whole output holding no run of eight characters of the value; an empty one is one not set; a key made from a label reaches the runner', (t) => {
  const dir = scratch(t);
  const publish = (env) => command(dir, ['-r', FAKE_CHILDREN, path.join(ROOT, 'publish.js')], env);
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    const r = publish({ PRIVATE_KEY: value });
    assert.equal(r.status, 2, `${what}: ${r.out}`);
    assert.ok(r.stdout.split('\n').includes(sentence('PRIVATE_KEY')), `${what}: ${r.out}`);
    assert.deepEqual(runsOf(value, r.out), [], what);
    assert.doesNotMatch(r.out, /^(spawn|execSync) /m, what);
  }
  const empty = publish({ PRIVATE_KEY: '' });
  assert.equal(empty.status, 2, empty.out);
  assert.match(empty.stdout, /^No wallet is configured and there is no terminal to ask for one/m);
  const good = publish({ PRIVATE_KEY: GOOD });
  assert.equal(good.status, 0, good.out);
  assert.match(good.stdout, new RegExp(`^spawn node \\S+/nodenithy/run\\.js PRIVATE_KEY ${digest(GOOD)}$`, 'm'));
});

test('run/image_registry.js ends with status 1 and the sentence on each PRIVATE_KEY that is no private key, before it builds the registry, its whole output holding no run of eight characters of the value; an empty one reads with no key; a key made from a label is taken as before', (t) => {
  const dir = scratch(t);
  const registry = (env) => command(dir, ['-r', CHAIN_PRELOAD, path.join(ROOT, 'nodenithy', 'run', 'image_registry.js'), 'Bloxberg_Testnet', 'demo', 'v3', 'checkKeySets'], env);
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    const r = registry({ PRIVATE_KEY: value });
    assert.equal(r.status, 1, `${what}: ${r.out}`);
    assert.deepEqual(r.stderr.split('\n').filter(Boolean), [`Error: ${sentence('PRIVATE_KEY')}`], what);
    assert.equal(r.stdout, '', what);
    assert.deepEqual(runsOf(value, r.out), [], what);
  }
  for (const value of ['', GOOD]) {
    const r = registry({ PRIVATE_KEY: value });
    assert.equal(r.status, 0, r.out);
    assert.match(r.stderr, new RegExp(`^imageRegistryAddress:  ${ROW.imageRegistry}$`, 'm'));
  }
});

test('cas/session_registry.js refuses a key that is no private key with the sentence before it builds a wallet or a provider: the registration and the link of a session', async (t) => {
  const dir = scratch(t);
  install(ethers, path.join(dir, 'chain.json'));
  const body = Buffer.from('name: demo_SECURELOCK_V3_testnet_2\nservices:\n   - name: application\n     mrenclaves: [ "aa" ]\n');
  for (const [what, value] of Object.entries(NOT_KEYS)) {
    const refused = (e) => e.message === sentence('PRIVATE_KEY') && runsOf(value, String(e.stack)).length === 0;
    await assert.rejects(sessionRegistry.register(ROW, value, body, 'http://127.0.0.1:9', '', ''), refused, `register: ${what}`);
    await assert.rejects(sessionRegistry.linkImage(ROW, value, 'demo_SECURELOCK_V3_testnet_2', 'QmA', 0), refused, `linkImage: ${what}`);
  }
});
