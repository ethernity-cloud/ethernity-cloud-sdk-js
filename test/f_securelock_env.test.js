// The reading rule of the bucket .env the nodenithy securelock reads
// (readEnv, readEnvFile, envValueRefusal, processEnvRefusal): files of the
// layouts its writers write, and files that break or keep each clause of the
// rule, each given as the text of the file, through the template's own run
// (main(), the statement that starts it), where a clause ends the start.
//
// The node agent writes the file (mvp-pox-node master node/etny-node.py
// generate_enclave_env_file, node/utils.py env_file_text): one KEY=VALUE
// line per entry of a dict, each ended by LF, in the dict's order. An
// order's dict is utils.order_env, uploaded to the network's bucket, the one
// bucket the securelock reads. The integration test's dict
// (utils.integration_env) and the probe's (probe_run.probe_env of the
// agent's feature/matching) go to etny-bucket-integration, and the
// certificate harvest of etny-nodenithy's .gitlab/run.sh writes its file
// into that trustedzone's bucket in its own pipeline, where no securelock
// runs.
//
// securelock.js.tmpl is read, its tokens rendered (a testnet_cas network
// without a ValidatorRegistry: no self-signed certificate, no CAS check),
// the statement that starts the run exported as main(), and the rest
// compiled with a require that records the modules asked of it and resolves
// them from the securelock's src/, and a process of the test's own (its
// environment, its handlers, its exit code). The store is a class of the
// test that answers the objects it was given and rejects a read of any
// other, as swift_stream_service.js does; ethers is a stand-in whose
// contracts record every call made of them and answer none, so an order
// that starts reads the chain with the order id it holds and ends without
// its metadata. etny_crypto is helpers/securelock_app.js's cryptoStub and
// self_sign a stand-in that answers nothing.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const util = require('util');
const Module = require('module');
const { Readable } = require('stream');
const realEthers = require('ethers');
const { SRC, FIXED_START_EXEC_PATH, FIXED_START_MODULE, cryptoStub, freshModules } = require('./helpers/securelock_app');

const TEMPLATE = path.join(SRC, 'securelock.js.tmpl');
const BUCKET = 'etny-suite-v3';
const INTEGRATION_BUCKET = 'etny-bucket-integration';
const ORDER_ID = 4101;
const NODE = '0x5B38Da6a701c568545dCfcB03FcB875f56beddC4';
const RENDERED = Object.freeze({
  __ETNY_NETWORK_TYPE__: 'testnet_cas',
  __ETNY_BUCKET__: BUCKET,
  __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
  __ETNY_SMART_CONTRACT_ADDRESS__: '0x00000000000000000000000000000000000000A1',
  __ETNY_IMAGE_REGISTRY_ADDRESS__: '0x00000000000000000000000000000000000000B2',
  __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '',
  __ETNY_CHAIN_ID__: '8995',
  __ETNY_WEB3_PROVIDER__: 'http://rpc.invalid',
});
// The statement at the end of the template that starts the run.
const START = '\n(async () => {\n    let failed = false;';
const METHODS = ['log', 'info', 'debug', 'error', 'warn', 'trace', 'dir'];
// The keys the securelock takes, and the keys of the agent's order files
// it does not take.
const TASK_KEYS = ['ETNY_ORDER_ID', 'ETNY_CLIENT_CHALLENGE'];
const CHAIN_KEYS = ['ETNY_CHAIN_ID', 'ETNY_SMART_CONTRACT_ADDRESS', 'ETNY_WEB3_PROVIDER'];
// Runner-shaped challenges, one line of standard base64 of 584 characters
// ending in no '=', in one and in two.
const RUNNER_CHALLENGES = [438, 437, 436].map((n) => Buffer.alloc(n, 0x8f).toString('base64'));
const CHALLENGE = RUNNER_CHALLENGES[1];
const NBSP = String.fromCodePoint(0xa0);
const BOM = String.fromCodePoint(0xfeff);
const NEL = String.fromCodePoint(0x85);
const LINE_SEPARATOR = String.fromCodePoint(0x2028);

const ADJACENCY_REFUSED = ".env refused: the line after ETNY_CLIENT_CHALLENGE's is not ETNY_ORDER_ID's";
const ORDER_ID_REFUSED = '.env refused: ETNY_ORDER_ID is not 1 to 20 decimal digits';
const CHALLENGE_REFUSED = '.env refused: ETNY_CLIENT_CHALLENGE is not at most 65536 bytes of standard base64';
const NOT_UTF8 = '.env refused: the .env is not UTF-8';
const TOO_LONG = '.env refused: the .env is longer than 131072 bytes';

// The three entries every agent release writes first.
const chainLines = () => [
  ['ETNY_CHAIN_ID', 8995],
  ['ETNY_SMART_CONTRACT_ADDRESS', RENDERED.__ETNY_SMART_CONTRACT_ADDRESS__],
  ['ETNY_WEB3_PROVIDER', 'http://rpc.invalid'],
];

// utils.order_env's dict: chain id, PoX, provider, challenge, order id, node
// wallet and, with probeFirst, ETNY_PROBE_FIRST.
function orderEnv({ orderId = ORDER_ID, challenge = CHALLENGE, probeFirst = false } = {}) {
  const env = [...chainLines(), ['ETNY_CLIENT_CHALLENGE', challenge], ['ETNY_ORDER_ID', orderId], ['ETNY_NODE_ADDRESS', NODE]];
  if (probeFirst) env.push(['ETNY_PROBE_FIRST', '1']);
  return env;
}

// An order's dict of an agent before mvp-pox-node 3f7af23 (v3.5.5
// get_enclave_env_dictionary): no node wallet, ETNY_NGROK_AUTHTOKEN after
// the order id.
const oldOrderEnv = (challenge = CHALLENGE) => [
  ...chainLines(), ['ETNY_CLIENT_CHALLENGE', challenge], ['ETNY_ORDER_ID', ORDER_ID], ['ETNY_NGROK_AUTHTOKEN', 'DEFAULT'],
];

// utils.integration_env's dict; without `node`, a release's before 3f7af23,
// which writes no node wallet.
function integrationEnv(node = true) {
  const env = [...chainLines(), ['ETNY_RUN_INTEGRATION_TEST', 1], ['ETNY_ORDER_ID', 0]];
  if (node) env.push(['ETNY_NODE_ADDRESS', NODE]);
  return env;
}

// probe_run.probe_env's dict (mvp-pox-node feature/matching 61b580d).
const probeEnv = () => [['ETNY_NODE_ADDRESS', NODE.toLowerCase()], ['ETNY_STORAGE_FREE_BYTES', 107374182400], ['ETNY_EPC_MIB', 128]];

// The certificate harvest's .env of etny-nodenithy's .gitlab/run.sh with
// `orderId` and `challenge` as the CI variables.
const harvestEnv = (orderId, challenge) => `ETNY_MODE=PUBLIC_KEY\nVERSION=v3\nETNY_ORDER_ID=${orderId}\nETNY_CLIENT_CHALLENGE=${challenge}\n`;

// The file generate_enclave_env_file writes for `entries`, each line ended
// by `end`.
const written = (entries, end = '\n') => entries.map(([key, value]) => `${key}=${value}${end}`).join('');

// The order file of orderEnv() with `lines` between ETNY_CLIENT_CHALLENGE's
// line and ETNY_ORDER_ID's, each ended by LF.
const withLinesBetween = (lines) => written(orderEnv()).replace(
  `ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`, `ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n${lines.map((line) => `${line}\n`).join('')}`);

// The order file of orderEnv() with the challenge's line ETNY_CLIENT_CHALLENGE=
// followed by `line` in place of the challenge.
const withChallengeLine = (line) => written(orderEnv()).replace(`ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`, `ETNY_CLIENT_CHALLENGE=${line}\n`);

// CHALLENGE with the character at `index` replaced by `c`.
const replaced = (index, c) => CHALLENGE.slice(0, index) + c + CHALLENGE.slice(index + 1);

// The object store: `objects` (bucket/name -> a text, stored as its UTF-8
// bytes, or bytes) answered by getFileContentBytes, a read of any other
// object rejected as swift_stream_service.js rejects it, every put recorded.
class Store {
  constructor(objects = {}) {
    this.objects = new Map(Object.entries(objects).map(([key, value]) => [key, Buffer.from(value)]));
    this.puts = [];
  }

  async getFileContentBytes(bucket, name) {
    const key = `${bucket}/${name}`;
    if (!this.objects.has(key)) throw Object.assign(new Error('The specified key does not exist.'), { code: 'NoSuchKey' });
    return this.objects.get(key);
  }

  async getFileContent(bucket, name) {
    return (await this.getFileContentBytes(bucket, name)).toString('utf8');
  }

  async putFileContent(bucket, name) {
    this.puts.push(`${bucket}/${name}`);
  }

  async isObjectInBucket(bucket, name) {
    return [null, this.objects.has(`${bucket}/${name}`)];
  }
}

// The store with `network` as the .env of the network's bucket and
// `integration` as etny-bucket-integration's, each a text, bytes or absent.
function storeWith(network, integration) {
  const objects = {};
  if (network !== undefined) objects[`${BUCKET}/.env`] = network;
  if (integration !== undefined) objects[`${INTEGRATION_BUCKET}/.env`] = integration;
  return new Store(objects);
}

// The order's request the stand-in chain answers: strings of no suite 2,
// which the request's reading refuses.
const REFUSED_STRINGS = Object.freeze({ metadata1: 'v3:QmSecurelock:etny-suite-trustedzone:QmCompose:QmChallenge:', metadata2: 'v1:QmPayload:aa11', metadata3: 'v1:QmInput:bb22', metadata4: NODE });

// ethers as the template uses it: contracts that record each call made of
// them (`chain`: {address, name, args}) and answer the order's facts, its
// request's strings REFUSED_STRINGS, so an order that starts ends before its
// ready object.
function ethersStandIn(chain) {
  const contract = (address) => {
    const call = (name, answer) => async (...args) => {
      chain.push({ address, name, args });
      return answer;
    };
    return {
      functions: { _getOrder: call('_getOrder', [NODE, NODE, 12, 0, 1]) },
      getDORequestStamp: call('getDORequestStamp', { createdBlock: 100 }),
      filters: { DORequestData: (doReq) => ({ doReq }) },
      queryFilter: call('queryFilter', [{ args: REFUSED_STRINGS }]),
    };
  };
  return {
    Contract: function Contract(address) { return contract(address); },
    utils: realEthers.utils,
  };
}

// chain_rpc.js as the template uses it: a provider that numbers block 100.
const chainRpcStandIn = Object.freeze({ provider: (url, chainId) => ({ url, chainId, getBlockNumber: async () => 100 }) });

// The template compiled off SGX over `store`, with `env` as its process
// environment and node's path and global folder as the image's fixed start
// gives them: its EtnySecureLock, main() (the statement that starts the run)
// and app() (the enclave object main() constructed), the process it was
// given, the chain calls its contracts recorded and the modules it asked
// require for.
function loadTemplate({ store = new Store(), env = {} } = {}) {
  freshModules();
  let source = fs.readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n');
  for (const [token, value] of Object.entries(RENDERED)) source = source.split(token).join(value);
  assert.ok(!/__[A-Z][A-Z0-9_]*__/.test(source), 'every token of the template is rendered');
  const start = source.lastIndexOf(START);
  assert.notEqual(start, -1, 'the template ends with the statement that starts the run');
  const tail = source.slice(start + 1);
  const end = tail.lastIndexOf('})();');
  assert.equal(tail.slice(end).trim(), '})();');
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock, main: ${tail.slice(1, end + 1)}, app: () => currentApp };\n`;

  const chain = [];
  const required = [];
  const standIns = {
    ethers: ethersStandIn(chain),
    './chain_rpc': chainRpcStandIn,
    './etny_crypto': cryptoStub,
    './swift_stream_service': class SwiftStreamService {
      constructor() { return store; }
    },
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: FIXED_START_MODULE,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => {
    required.push(name);
    return Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name);
  };
  const proc = {
    env: { ...env },
    execPath: FIXED_START_EXEC_PATH,
    handlers: {},
    exitCode: undefined,
    on(event, fn) { proc.handlers[event] = fn; return proc; },
    exit(code) { proc.exited = code; },
  };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  return { ...compiled.exports, process: proc, chain, required, store, env: { ...env } };
}

// fn()'s value and every text console wrote while it ran, each method's
// arguments formatted as console formats them.
async function logged(fn) {
  const lines = [];
  const saved = Object.fromEntries(METHODS.map((name) => [name, console[name]]));
  for (const name of METHODS) console[name] = (...args) => { lines.push(util.format(...args)); };
  try {
    return { value: await fn(), lines };
  } finally {
    Object.assign(console, saved);
  }
}

// The template's run to its end over `L`'s store: the calls of
// printPublicCert and savePublicCert (recorded, then made), the lines
// logged, the enclave object.
async function runTemplate(L) {
  const proto = L.EtnySecureLock.prototype;
  const calls = [];
  for (const name of ['printPublicCert', 'savePublicCert']) {
    const made = proto[name];
    proto[name] = function (...args) {
      calls.push(name);
      return made.apply(this, args);
    };
  }
  const { lines } = await logged(() => L.main());
  return { calls, lines, app: L.app() };
}

// readEnv of an enclave object over `L`'s store: its answer, the lines
// logged and the object.
async function readEnv(L) {
  const { value: app } = await logged(() => new L.EtnySecureLock(L.store));
  const { value, lines } = await logged(() => app.readEnv());
  return { read: value, lines, app };
}

// The keys of TASK_KEYS the template's process environment holds.
const taken = (L) => Object.fromEntries(TASK_KEYS.filter((key) => key in L.process.env).map((key) => [key, L.process.env[key]]));

// The lines the agent's chain entries are logged with.
const chainIgnored = () => CHAIN_KEYS.map((key) => `Ignoring non-allowlisted .env key from the node bucket: ${key}`);

// A start that ends on the road of a .env that cannot be read: the
// harvest's lines printed before the read, the rule's line, then
// execute()'s 'Failed reading .env file.'; no put of cert.pem, nothing of
// the file set in process.env, nothing read from the chain, nothing stored,
// no key of the file logged and no value of it, the exit status 0.
function assertRefused(L, run, rule, values = []) {
  assert.ok(run.lines.includes(rule), rule);
  assert.ok(run.lines.includes('Failed reading .env file.'));
  assert.deepEqual(run.calls, ['printPublicCert']);
  assert.ok(!run.lines.includes('Creating the application...'));
  assert.deepEqual(run.lines.filter((line) => line.startsWith('Ignoring') || line.startsWith('ETNY Nodenithy')), []);
  assert.deepEqual(L.process.env, L.env);
  assert.deepEqual(L.chain, []);
  assert.deepEqual(L.store.puts, []);
  assert.equal(L.process.exitCode, undefined);
  for (const value of values) {
    for (const line of run.lines) assert.ok(!line.includes(value), `a logged line holds ${value}`);
  }
}

// What a refused order file must not log: its challenge, order id and node
// wallet.
const fileValues = (challenge = CHALLENGE) => [challenge.slice(0, 16), String(ORDER_ID), NODE];

// A start that takes the order: the order's id and challenge in process.env
// and on the enclave object, the chain read with that id, at the block the
// provider numbers, then the request's stamp and its log (the stand-in
// answers strings the reading refuses, so the order ends before its ready
// object), the exit status 0.
function assertOrderStarted(L, run, orderId, challenge) {
  assert.ok(run.lines.includes('Creating the application...'));
  assert.ok(!run.lines.includes('Failed reading .env file.'));
  assert.deepEqual(run.calls, ['printPublicCert', 'savePublicCert']);
  assert.deepEqual(taken(L), { ETNY_CLIENT_CHALLENGE: challenge, ETNY_ORDER_ID: String(orderId) });
  assert.equal(run.app.order_id, BigInt(orderId));
  assert.equal(run.app.client_challenge, challenge);
  assert.deepEqual(L.chain.map((call) => call.name), ['_getOrder', 'getDORequestStamp', 'queryFilter']);
  assert.deepEqual(L.chain[0].args, [BigInt(orderId), { blockTag: 100 }]);
  assert.ok(run.lines.includes('Hand-over: the request\'s strings are refused (Error); no ready object is written'));
  assert.equal(L.process.exitCode, undefined);
}

// ------------------------------------------------------------- the template

test('the template reads the .env of its own bucket alone and loads no file through dotenv', async () => {
  const L = loadTemplate({ store: storeWith(written(orderEnv()), written(integrationEnv())) });
  assert.ok(!L.required.includes('dotenv'));
  const run = await runTemplate(L);
  assertOrderStarted(L, run, ORDER_ID, CHALLENGE);
});

test('without a .env in the bucket the start ends on the road of a .env that cannot be read', async () => {
  const L = loadTemplate({ store: storeWith() });
  const run = await runTemplate(L);
  assert.ok(!run.lines.some((line) => line.startsWith('.env refused')));
  assertRefused(L, run, 'Failed reading .env file.');
});

// ------------------------------------------------------------- the honest files

test('the lines order_env writes, in its order: the order starts on the values they give, its id the one read from the chain', async () => {
  for (const challenge of RUNNER_CHALLENGES) {
    for (const probeFirst of [false, true]) {
      const L = loadTemplate({ store: storeWith(written(orderEnv({ challenge, probeFirst }))) });
      const run = await runTemplate(L);
      assertOrderStarted(L, run, ORDER_ID, challenge);
      const ignored = [...chainIgnored(), 'Ignoring non-allowlisted .env key from the node bucket: ETNY_NODE_ADDRESS'];
      if (probeFirst) ignored.push('Ignoring non-allowlisted .env key from the node bucket: ETNY_PROBE_FIRST');
      assert.deepEqual(run.lines.filter((line) => line.startsWith('Ignoring')), ignored);
      assert.equal(run.app.etny_mode, undefined);
      for (const key of [...CHAIN_KEYS, 'ETNY_NODE_ADDRESS', 'ETNY_PROBE_FIRST']) assert.equal(L.process.env[key], undefined, key);
    }
  }
});

test('an order .env of the agent with the order id 0 or 2^64 - 1 is taken, and loadEnv holds the id exactly up to the contract call', async () => {
  for (const orderId of ['0', '18446744073709551615']) {
    const L = loadTemplate({ store: storeWith(written(orderEnv({ orderId }))) });
    const run = await runTemplate(L);
    assertOrderStarted(L, run, orderId, CHALLENGE);
    assert.equal(String(run.app.order_id), orderId);
    assert.ok(run.lines.includes(`ORDER ID: ${orderId}`));
  }
  const pox = new realEthers.utils.Interface(require(path.join(SRC, 'pox_abi.js')));
  assert.equal(pox.encodeFunctionData('_getOrder', [BigInt('18446744073709551615')]), `0xb3bb3da3${'0'.repeat(48)}${'f'.repeat(16)}`);
});

test('an order .env of an agent before 3f7af23 is taken', async () => {
  const L = loadTemplate({ store: storeWith(written(oldOrderEnv())) });
  const run = await runTemplate(L);
  assertOrderStarted(L, run, ORDER_ID, CHALLENGE);
  assert.deepEqual(run.lines.filter((line) => line.startsWith('Ignoring')),
    [...chainIgnored(), 'Ignoring non-allowlisted .env key from the node bucket: ETNY_NGROK_AUTHTOKEN']);
});

test('the integration test\'s and the probe\'s .env, which go to etny-bucket-integration, are read without a refusal: their keys but the order id are logged by name', async () => {
  for (const node of [true, false]) {
    const { read, lines } = await readEnv(loadTemplate({ store: storeWith(written(integrationEnv(node))) }));
    assert.equal(read, true);
    const ignored = [...chainIgnored(), 'Ignoring non-allowlisted .env key from the node bucket: ETNY_RUN_INTEGRATION_TEST'];
    if (node) ignored.push('Ignoring non-allowlisted .env key from the node bucket: ETNY_NODE_ADDRESS');
    assert.deepEqual(lines.filter((line) => line.startsWith('Ignoring')), ignored);
  }
  const L = loadTemplate({ store: storeWith(written(probeEnv())) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.deepEqual(taken(L), {});
  assert.deepEqual(lines.filter((line) => line.startsWith('Ignoring')), [
    'Ignoring non-allowlisted .env key from the node bucket: ETNY_NODE_ADDRESS',
    'Ignoring non-allowlisted .env key from the node bucket: ETNY_STORAGE_FREE_BYTES',
    'Ignoring non-allowlisted .env key from the node bucket: ETNY_EPC_MIB',
  ]);
});

test('the certificate harvest\'s .env of etny-nodenithy, a file of that trustedzone\'s pipeline, is read by the order rule: its challenge\'s line is its last', async () => {
  const L = loadTemplate({ store: storeWith(harvestEnv(ORDER_ID, CHALLENGE)) });
  assertRefused(L, await runTemplate(L), ADJACENCY_REFUSED, fileValues());
});

// ------------------------------------------------------------- the mode

test('an ETNY_MODE line of the .env is not taken and is logged by name; the mode is the process environment\'s', async () => {
  for (const text of [`ETNY_MODE=PUBLIC_KEY\n${written(orderEnv())}`, `${written(orderEnv())}ETNY_MODE=PRODUCTION\n`]) {
    const L = loadTemplate({ store: storeWith(text) });
    const run = await runTemplate(L);
    assertOrderStarted(L, run, ORDER_ID, CHALLENGE);
    assert.equal(run.app.etny_mode, undefined);
    assert.equal(L.process.env.ETNY_MODE, undefined);
    assert.ok(run.lines.includes('Ignoring non-allowlisted .env key from the node bucket: ETNY_MODE'));
  }
  const production = loadTemplate({ store: storeWith(written(orderEnv())), env: { ETNY_MODE: 'PRODUCTION' } });
  const { read, app } = await readEnv(production);
  assert.equal(read, true);
  assert.equal(app.etny_mode, 'PRODUCTION');
});

// ------------------------------------------------------------- the line after the challenge's is the order id's

for (const [name, text] of [
  ['an empty line between ETNY_CLIENT_CHALLENGE\'s and ETNY_ORDER_ID\'s', withLinesBetween([''])],
  ['two empty lines between them', withLinesBetween(['', ''])],
  ['a line without = between them', withLinesBetween(['words of a line'])],
  ['two lines without = between them', withLinesBetween(['QUJD', 'RUZH'])],
  ['an ETNY_PROBE_FIRST line between them', withLinesBetween(['ETNY_PROBE_FIRST=1'])],
  ['an ETNY_NODE_ADDRESS line between them, in the layout of an agent before 3f7af23',
    written(oldOrderEnv()).replace(`ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`, `ETNY_CLIENT_CHALLENGE=${CHALLENGE}\nETNY_NODE_ADDRESS=0x${'1'.repeat(40)}\n`)],
  ['a line of a key outside the allowlist between them', withLinesBetween(['ETNY_WEB3_PROVIDER2=http://other'])],
  ['an ETNY_MODE line between them', withLinesBetween(['ETNY_MODE=PUBLIC_KEY'])],
  ['the challenge\'s line last', `${written(orderEnv().filter(([key]) => key !== 'ETNY_CLIENT_CHALLENGE'))}ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`],
  ['the challenge\'s line last, without an LF', `ETNY_ORDER_ID=${ORDER_ID}\nETNY_CLIENT_CHALLENGE=${CHALLENGE}`],
]) {
  test(`the line after ETNY_CLIENT_CHALLENGE's is not ETNY_ORDER_ID's: refused: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(text) });
    assertRefused(L, await runTemplate(L), ADJACENCY_REFUSED, fileValues());
  });
}

test('ETNY_ORDER_ID on two lines, one of them right after ETNY_CLIENT_CHALLENGE\'s: refused by the one-line rule', async () => {
  const L = loadTemplate({ store: storeWith(withLinesBetween(['ETNY_ORDER_ID=6'])) });
  assertRefused(L, await runTemplate(L), '.env refused: ETNY_ORDER_ID stands on more than one line', [CHALLENGE.slice(0, 16), NODE]);
});

test('a CR before the LF of the challenge\'s line: refused by the challenge\'s form, in a file of CR LF lines and in a file whose challenge line alone ends in CR LF', async () => {
  for (const text of [
    written(orderEnv(), '\r\n'),
    written(orderEnv()).replace(`ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`, `ETNY_CLIENT_CHALLENGE=${CHALLENGE}\r\n`),
  ]) {
    const L = loadTemplate({ store: storeWith(text) });
    assertRefused(L, await runTemplate(L), CHALLENGE_REFUSED, [String(ORDER_ID), NODE]);
  }
});

// ------------------------------------------------------------- a key as it stands

for (const [name, line, key] of [
  ['a space before', ' ETNY_ORDER_ID=6', 'ETNY_ORDER_ID'],
  ['a space before the =', 'ETNY_ORDER_ID =6', 'ETNY_ORDER_ID'],
  ['a TAB before', '\tETNY_ORDER_ID=6', 'ETNY_ORDER_ID'],
  ['a no-break space before', `${NBSP}ETNY_ORDER_ID=6`, 'ETNY_ORDER_ID'],
  ['a byte order mark before', `${BOM}ETNY_ORDER_ID=6`, 'ETNY_ORDER_ID'],
  ['NEL after', `ETNY_ORDER_ID${NEL}=6`, 'ETNY_ORDER_ID'],
  ['U+2028 after', `ETNY_CLIENT_CHALLENGE${LINE_SEPARATOR}=QQ==`, 'ETNY_CLIENT_CHALLENGE'],
  ['FS before', '\x1cETNY_CLIENT_CHALLENGE=QQ==', 'ETNY_CLIENT_CHALLENGE'],
]) {
  test(`a key that is an admitted key with white space at its ends refuses the file: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(`${written(orderEnv())}${line}\n`) });
    assertRefused(L, await runTemplate(L), `.env refused: a key is ${key} with white space at its ends`, fileValues());
  });
}

test('a key that is a key the securelock does not take, with white space at its ends, is counted and not taken', async () => {
  const L = loadTemplate({ store: storeWith(`${written(orderEnv())} ETNY_MODE=PUBLIC_KEY\n\x1cETNY_PROBE_FIRST=1\n`) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.ok(lines.includes('Ignoring 2 .env lines whose key no writer writes'));
  assert.deepEqual(taken(L), { ETNY_CLIENT_CHALLENGE: CHALLENGE, ETNY_ORDER_ID: String(ORDER_ID) });
});

test('a key is the text before the first =, nothing trimmed: a key that is no admitted key once its white space is removed is not taken and counted; # begins no comment', async () => {
  const L = loadTemplate({ store: storeWith(`#ETNY_ORDER_ID=9\n# a=b\n${written(orderEnv())}export ETNY_ORDER_ID=6\netny_order_id=6\nETNY_ORDER_ID2=6\n ETNY_X=6\n`) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.equal(L.process.env.ETNY_ORDER_ID, String(ORDER_ID));
  assert.deepEqual(lines.filter((line) => line.startsWith('Ignoring')),
    [...chainIgnored(), 'Ignoring non-allowlisted .env key from the node bucket: ETNY_NODE_ADDRESS', 'Ignoring 6 .env lines whose key no writer writes']);
});

test('a value is the rest of the line as it stands: a further = is kept', async () => {
  const L = loadTemplate({ store: storeWith(written(orderEnv({ challenge: 'QQ==' }))) });
  assert.equal((await readEnv(L)).read, true);
  assert.equal(L.process.env.ETNY_CLIENT_CHALLENGE, 'QQ==');
});

test('a line without = and an empty line are passed over outside the challenge\'s and the order id\'s lines; a file without a final LF is read to its last line', async () => {
  for (const text of [`\nno equals sign\n\n${written(orderEnv())}\n`, written(orderEnv()).slice(0, -1)]) {
    const L = loadTemplate({ store: storeWith(text) });
    assert.equal((await readEnv(L)).read, true);
    assert.deepEqual(taken(L), { ETNY_CLIENT_CHALLENGE: CHALLENGE, ETNY_ORDER_ID: String(ORDER_ID) });
  }
});

// ------------------------------------------------------------- one line per key

for (const [name, text] of [
  ['the order id twice', `${written(orderEnv())}ETNY_ORDER_ID=${ORDER_ID + 1}\n`],
  ['the order id twice, equal', `${written(orderEnv())}ETNY_ORDER_ID=${ORDER_ID}\n`],
  ['the challenge twice, equal, the first line', `ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n${written(orderEnv())}`],
  ['the challenge twice, equal, after other lines', `${written(orderEnv())}ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`],
]) {
  test(`an admitted key on two lines refuses the file: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(text) });
    const run = await runTemplate(L);
    const rule = run.lines.find((line) => line.startsWith('.env refused: '));
    assert.match(rule, /^\.env refused: ETNY_(ORDER_ID|CLIENT_CHALLENGE) stands on more than one line$/);
    assertRefused(L, run, rule, fileValues());
  });
}

test('a key the securelock does not take may stand on two lines: the chain id, the node wallet, the probe flag, the mode, the integration switch', async () => {
  const L = loadTemplate({ store: storeWith(`${written(orderEnv({ probeFirst: true }))}ETNY_CHAIN_ID=1\nETNY_NODE_ADDRESS=${NODE}\nETNY_PROBE_FIRST=1\nETNY_MODE=PRODUCTION\nETNY_MODE=PRODUCTION\nETNY_RUN_INTEGRATION_TEST=1\n`) });
  const { read } = await readEnv(L);
  assert.equal(read, true);
  assert.deepEqual(taken(L), { ETNY_CLIENT_CHALLENGE: CHALLENGE, ETNY_ORDER_ID: String(ORDER_ID) });
});

// ------------------------------------------------------------- the forms

for (const [name, orderId] of [
  ['a sign', '+1'], ['a minus', '-1'], ['a space before', ' 1'], ['a space after', '1 '], ['a letter after', '1a'],
  ['a letter', 'a'], ['hex', '0x1'], ['21 digits', '1'.repeat(21)], ['empty', ''], ['an Arabic-Indic digit', String.fromCodePoint(0x0663)],
  ['in quotes', '"7"'], ['a NUL after', '7\0'], ['two CRs before the LF of its line', '7\r\r'],
]) {
  test(`an order id that is not 1 to 20 decimal digits refuses the file: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(written(orderEnv({ orderId }))) });
    assertRefused(L, await runTemplate(L), ORDER_ID_REFUSED, [CHALLENGE.slice(0, 16), NODE]);
  });
}

test('an order id on a last line ended by a CR alone refuses the file', async () => {
  const L = loadTemplate({ store: storeWith(written(orderEnv().filter(([key]) => key !== 'ETNY_NODE_ADDRESS')).replace(/\n$/, '\r')) });
  assertRefused(L, await runTemplate(L), ORDER_ID_REFUSED, [CHALLENGE.slice(0, 16)]);
});

test('an order id of 1 to 20 decimal digits is taken, and loadEnv holds its number', async () => {
  for (const [orderId, value] of [['0', 0n], ['00169', 169n], ['9'.repeat(20), 10n ** 20n - 1n]]) {
    const L = loadTemplate({ store: storeWith(written(orderEnv({ orderId }))) });
    const { read, app } = await readEnv(L);
    assert.equal(read, true);
    assert.equal(L.process.env.ETNY_ORDER_ID, orderId);
    app.loadEnv();
    assert.equal(app.order_id, value);
  }
});

for (const [name, line] of [
  ['a space before', ` ${CHALLENGE}`],
  ['a space after', `${CHALLENGE} `],
  ['a hash', replaced(8, '#')],
  ['a double quote', replaced(8, '"')],
  ['a single quote', replaced(8, "'")],
  ['U+2028 inside the line', replaced(8, LINE_SEPARATOR)],
  ['NEL inside the line', replaced(8, NEL)],
  ['a CR inside the line', replaced(8, '\r')],
  ['a NUL inside the line', replaced(8, '\0')],
  ['= in the middle', replaced(8, '=')],
  ['base64url -', replaced(8, '-')],
  ['base64url _', replaced(8, '_')],
  ['non-canonical padding of two', 'QR=='],
  ['non-canonical padding of one', 'QUJ='],
  ['three padding characters', 'Q==='],
  ['a length that is no multiple of 4', 'QUJDR'],
  ['65537 bytes', 'A'.repeat(65537)],
  ['65540 bytes', 'A'.repeat(65540)],
]) {
  test(`the challenge's line outside the challenge's form refuses the file: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(withChallengeLine(line)) });
    assertRefused(L, await runTemplate(L), CHALLENGE_REFUSED, [String(ORDER_ID), NODE]);
  });
}

test('a client challenge in the form is taken as it stands, and loadEnv holds it as it stands', async () => {
  for (const challenge of ['', 'QQ==', 'QUI=', 'QUJD', 'A'.repeat(65536)]) {
    const L = loadTemplate({ store: storeWith(written(orderEnv({ challenge }))) });
    const { read, app } = await readEnv(L);
    assert.equal(read, true);
    assert.equal(L.process.env.ETNY_CLIENT_CHALLENGE, challenge);
    app.loadEnv();
    assert.equal(app.client_challenge, challenge);
  }
});

// ------------------------------------------------------------- the process environment

test('a key of the process environment keeps its value over the file\'s, and the file is refused all the same when a value of it is outside its form', async () => {
  const L = loadTemplate({ store: storeWith(written(orderEnv())), env: { ETNY_ORDER_ID: '7' } });
  assertOrderStarted(L, await runTemplate(L), 7, CHALLENGE);
  const refused = loadTemplate({ store: storeWith(written(orderEnv({ orderId: '-1' }))), env: { ETNY_ORDER_ID: '7' } });
  assertRefused(refused, await runTemplate(refused), ORDER_ID_REFUSED, [CHALLENGE.slice(0, 16), NODE]);
});

for (const [key, value, rule] of [
  ['ETNY_ORDER_ID', '12abc', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_ORDER_ID', ' 12', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_ORDER_ID', '0x10', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_ORDER_ID', '-5', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_ORDER_ID', '', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_ORDER_ID', '1'.repeat(21), 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
  ['ETNY_CLIENT_CHALLENGE', ' QUJE', 'ETNY_CLIENT_CHALLENGE is not at most 65536 bytes of standard base64'],
  ['ETNY_CLIENT_CHALLENGE', 'QR==', 'ETNY_CLIENT_CHALLENGE is not at most 65536 bytes of standard base64'],
  ['ETNY_CLIENT_CHALLENGE', 'QUJD====', 'ETNY_CLIENT_CHALLENGE is not at most 65536 bytes of standard base64'],
]) {
  test(`a value of the process environment outside its form ends the start on the road of a refused file: ${key}=${JSON.stringify(value)}`, async () => {
    const L = loadTemplate({ store: storeWith(written(orderEnv())), env: { [key]: value } });
    assertRefused(L, await runTemplate(L), `process environment refused: ${rule}`, fileValues());
  });
}

// ------------------------------------------------------------- the file

test('a file of 131072 bytes is read, one of 131073 bytes is refused', async () => {
  const head = written(orderEnv());
  const padded = (extra) => `${head}X=${'a'.repeat(131072 - Buffer.byteLength(head) - 3 + extra)}\n`;
  assert.equal(Buffer.byteLength(padded(0)), 131072);
  const L = loadTemplate({ store: storeWith(padded(0)) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.ok(lines.includes('Ignoring 1 .env lines whose key no writer writes'));
  const refused = loadTemplate({ store: storeWith(padded(1)) });
  assertRefused(refused, await runTemplate(refused), TOO_LONG, fileValues());
});

for (const [name, bytes] of [
  ['0xff in a line outside the allowlist', Buffer.concat([Buffer.from(written(orderEnv())), Buffer.from([0x58, 0x3d, 0xff, 0x0a])])],
  ['0xff in the challenge', Buffer.from(written(orderEnv({ challenge: 'Q\xff==' })), 'latin1')],
  ['an overlong LF', Buffer.concat([Buffer.from(written(orderEnv())), Buffer.from([0x58, 0x3d, 0xc0, 0x8a])])],
  ['a surrogate', Buffer.concat([Buffer.from(written(orderEnv())), Buffer.from([0x58, 0x3d, 0xed, 0xa0, 0x80, 0x0a])])],
  ['a sequence cut off at the end', Buffer.concat([Buffer.from(written(orderEnv())), Buffer.from([0x58, 0x3d, 0xe2, 0x80])])],
  ['UTF-16LE text with its byte order mark', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(written(orderEnv()), 'utf16le')])],
]) {
  test(`a file that is not UTF-8 is refused and no line logged holds a byte of it: ${name}`, async () => {
    const L = loadTemplate({ store: storeWith(bytes) });
    assertRefused(L, await runTemplate(L), NOT_UTF8, [...fileValues(), String.fromCodePoint(0xfffd), '0xff', 'position']);
  });
}

test('a key outside the allowlist is logged by name where a writer writes it and counted otherwise; nothing of a value is logged', async () => {
  const L = loadTemplate({ store: storeWith(`${written(orderEnv())}ETNY_NGROK_AUTHTOKEN=secret\nsecret words=more\nETNY_X=secret\n`) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.deepEqual(lines.filter((line) => line.startsWith('Ignoring')), [
    ...chainIgnored(),
    'Ignoring non-allowlisted .env key from the node bucket: ETNY_NODE_ADDRESS',
    'Ignoring non-allowlisted .env key from the node bucket: ETNY_NGROK_AUTHTOKEN',
    'Ignoring 2 .env lines whose key no writer writes',
  ]);
  assert.ok(!lines.some((line) => line.includes('secret') || line.includes(CHALLENGE.slice(0, 16)) || line.includes(String(ORDER_ID))));
});

test('the mode is logged only once the file is taken', async () => {
  const L = loadTemplate({ store: storeWith(written(orderEnv())) });
  const { lines } = await readEnv(L);
  assert.equal(lines[lines.length - 1], 'ETNY Nodenithy [v3] - running in undefined MODE');
  const refused = loadTemplate({ store: storeWith(`${written(orderEnv())}ETNY_ORDER_ID=1\n`) });
  const answer = await readEnv(refused);
  assert.equal(answer.read, false);
  assert.deepEqual(answer.lines, ['Getting .env if exists...', '.env refused: ETNY_ORDER_ID stands on more than one line']);
});

// swift_stream_service.js compiled with a stand-in for minio, over a MinIO
// client that streams `objects` (bucket -> object name -> the chunks of its
// bytes) and answers NoSuchKey for any other object.
function streamingStore(objects) {
  const file = path.join(SRC, 'swift_stream_service.js');
  const fromSrc = Module.createRequire(file);
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', fs.readFileSync(file, 'utf8'))(
    (name) => (name === 'minio' ? { Client: class Client {} } : fromSrc(name)), compiled, compiled.exports);
  const store = new compiled.exports('localhost', 9000, 'access', 'secret');
  store.client = {
    getObject(bucket, name, callback) {
      const chunks = (objects[bucket] || {})[name];
      if (chunks === undefined) {
        callback(Object.assign(new Error('The specified key does not exist.'), { name: 'S3Error', code: 'NoSuchKey' }));
        return;
      }
      callback(null, Readable.from(chunks));
    },
  };
  return store;
}

test('the reader takes the bytes swift_stream_service.js joins from the object\'s stream: a character split between two chunks is read whole, bytes that are not UTF-8 are refused', async () => {
  const bytes = Buffer.from(`${written(orderEnv())}ETNY_X=caf${String.fromCodePoint(0xe9)}\n`, 'utf8');
  const split = bytes.length - 2;
  const L = loadTemplate({ store: streamingStore({ [BUCKET]: { '.env': [bytes.subarray(0, split), bytes.subarray(split)] } }) });
  const { read, lines } = await readEnv(L);
  assert.equal(read, true);
  assert.equal(L.process.env.ETNY_ORDER_ID, String(ORDER_ID));
  assert.ok(lines.includes('Ignoring 1 .env lines whose key no writer writes'));
  const bad = Buffer.from(written(orderEnv()), 'utf8');
  const refused = loadTemplate({ store: streamingStore({ [BUCKET]: { '.env': [bad, Buffer.from([0x58, 0x3d, 0xff, 0x0a])] } }) });
  const answer = await readEnv(refused);
  assert.equal(answer.read, false);
  assert.ok(answer.lines.includes(NOT_UTF8));
});

// ------------------------------------------------------------- readEnvFile

test('readEnvFile answers the rule that refuses a file and no value of it, or the lines it takes and the keys it does not', () => {
  const { EtnySecureLock } = loadTemplate();
  const file = (text) => Buffer.from(text, 'utf8');
  for (const [text, refused] of [
    [`ETNY_CLIENT_CHALLENGE=${CHALLENGE}\nETNY_CLIENT_CHALLENGE=${CHALLENGE}\n`, 'ETNY_CLIENT_CHALLENGE stands on more than one line'],
    ['ETNY_ORDER_ID=4101x\nETNY_X=secret\n', 'ETNY_ORDER_ID is not 1 to 20 decimal digits'],
    [`ETNY_CLIENT_CHALLENGE=${replaced(8, '#')}\nETNY_ORDER_ID=1\n`, 'ETNY_CLIENT_CHALLENGE is not at most 65536 bytes of standard base64'],
    [`ETNY_CLIENT_CHALLENGE=${CHALLENGE}\n\nETNY_ORDER_ID=1\n`, "the line after ETNY_CLIENT_CHALLENGE's is not ETNY_ORDER_ID's"],
    ['ETNY_ORDER_ID =1\n', 'a key is ETNY_ORDER_ID with white space at its ends'],
  ]) {
    assert.deepEqual(EtnySecureLock.readEnvFile(file(text)), { refused });
  }
  assert.deepEqual(EtnySecureLock.readEnvFile(file('ETNY_ORDER_ID=4101\r\nETNY_X=secret\r\nETNY_MODE=PRODUCTION')), {
    taken: [['ETNY_ORDER_ID', '4101']],
    ignored: ['ETNY_X', 'ETNY_MODE'],
  });
  assert.deepEqual(EtnySecureLock.readEnvFile(file(written(orderEnv()))), {
    taken: [['ETNY_CLIENT_CHALLENGE', CHALLENGE], ['ETNY_ORDER_ID', String(ORDER_ID)]],
    ignored: [...CHAIN_KEYS, 'ETNY_NODE_ADDRESS'],
  });
  assert.deepEqual(EtnySecureLock.readEnvFile(file('')), { taken: [], ignored: [] });
});
