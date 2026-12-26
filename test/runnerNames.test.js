// The names this SDK hands the runner, held to the runner at RUNNER_COMMIT
// (ethernity-cloud-runner-js, read with `git show` from the checkout beside
// this repository; helpers/runnerCheckout.js): every key ecld-run and the
// Hello World template put into resources, options and options.v2 is one
// the runner reads (requestTerms.js RESOURCES, OPTIONS, SETTINGS); every
// call ecld-run makes of the runner's class is one runner.js defines; every
// word network.js reads is one enums.js holds; the calls, members and keys
// of a session's road (runner.js and session.js read as syntax trees,
// nothing imported) stand. ecld-run's bounds are the PoX's
// (EthernityState20.sol and spec/runner-terms.json at SOURCE_COMMIT) and the
// runner's. Each test skips where no checkout holds its commit.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { Parser } = require('acorn');
const jsx = require('acorn-jsx');

const run = require('../run.js');
const networks = require('../networks.js');
const { networkFor } = require('../network.js');
const { standIn } = require('./helpers/runner_standin.js');
const { runnerCheckout, runnerEnums, runnerFile, runnerNotHeld, exportedList, RUNNER_COMMIT } = require('./helpers/runnerCheckout.js');
const { litvmCheckout, notHeld, shownAt, specJson } = require('./helpers/litvmCheckout.js');

const ROOT = path.join(__dirname, '..');
const requestTerms = runnerFile('requestTerms.js');
const runnerJs = runnerFile('runner.js');
const skip = requestTerms === null || runnerJs === null || runnerFile('enums.js') === null ? runnerNotHeld() : false;
const KEY = `0x${'44'.repeat(32)}`;
const QUOTE = { pricePerCuHourWei: 4n, bidWei: 5n, lowestBidWei: null, escrowWei: 9n, parts: {}, servingGas: 0n };

// The keys of the resources, the options and options.v2 of every call of the
// stand-in runner a run of `args` makes (run, runSession and quoteTask).
async function keysOfRun(t, enums, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-run-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), 'PROJECT_NAME=demo\nBLOCKCHAIN_NETWORK=Bloxberg_Testnet\nSERVICE_TYPE=Nodenithy\n');
  const runner = standIn(enums, { quote: QUOTE });
  const status = await run.runCommand(['--ipfs', 'http://127.0.0.1:5001', ...args, 'hello()'], {
    cwd: dir, env: { ECLD_PRIVATE_KEY: KEY }, out: () => {}, err: () => {}, loadRunner: runner.load, signals: new EventEmitter(),
  });
  assert.equal(status, 0);
  const keys = { resources: new Set(), options: new Set(), v2: new Set() };
  const sent = [...runner.named('run'), ...runner.named('runSession')].map((c) => [c[1], c[6]]);
  for (const [resources, options] of [...runner.named('quoteTask').map((c) => [c[1], c[3]]), ...sent]) {
    for (const key of Object.keys(resources)) keys.resources.add(key);
    for (const key of Object.keys(options)) keys.options.add(key);
    for (const key of Object.keys(options.v2 || {})) keys.v2.add(key);
  }
  return keys;
}

test.describe(`the runner at ${RUNNER_COMMIT}`, { skip }, () => {
  let enums;
  let lists;
  test.before(async () => {
    enums = await runnerEnums();
    const source = requestTerms.toString('utf8');
    lists = { RESOURCES: exportedList(source, 'RESOURCES'), OPTIONS: exportedList(source, 'OPTIONS'), SETTINGS: exportedList(source, 'SETTINGS') };
  });

  test('every key ecld-run puts into resources, options and options.v2, of a task and of a session, with a bid and with the quote\'s, is one the runner reads', async (t) => {
    const every = ['--bid-wei', '1', '--escrow-wei', '9', '--required-gflops', '1', '--gas-level', '1000000000000000000', '--epc-mib', '64',
      '--relays-per-hour', '2', '--allow-marked-image', '--allow-large-files', '--cpu', '2', '--expected-commits', '2', '--expected-new-keys', '1'];
    const session = [...every, '--mode', 'session', '--send', 'x'];
    for (const args of [every, every.slice(2), session, session.slice(2)]) {
      const keys = await keysOfRun(t, enums, args);
      for (const key of keys.resources) assert.ok(lists.RESOURCES.includes(key), `resources.${key}`);
      for (const key of keys.options) assert.ok(lists.OPTIONS.includes(key), `options.${key}`);
      for (const key of keys.v2) assert.ok(lists.SETTINGS.includes(key), `options.v2.${key}`);
      assert.deepEqual([...keys.resources].sort(), ['bandwidth', 'cpu', 'execution', 'memory', 'storage']);
    }
    assert.deepEqual(Object.values(run.SETTING_FLAGS).map(([key]) => key).filter((key) => !lists.SETTINGS.includes(key)), []);
    assert.deepEqual(Object.values(run.SWITCH_FLAGS).filter((key) => !lists.OPTIONS.includes(key)), []);
  });

  for (const road of ['nodenithy', 'pynithy']) test(`the ${road} template's resources are the runner's, its run() takes no options, and it calls no payload intake`, () => {
    const source = fs.readFileSync(path.join(ROOT, road, 'src', 'ec_helloworld_example.js'), 'utf8');
    const tree = Parser.extend(jsx()).parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const found = { resources: null, run: null, calls: [] };
    const walk = (node) => {
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (!node || typeof node.type !== 'string') return;
      if (node.type === 'VariableDeclarator' && node.id.name === 'resources') found.resources = node.init.properties.map((p) => p.key.name);
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === 'runner') {
        found.calls.push(node.callee.property.name);
        if (node.callee.property.name === 'run') found.run = node.arguments.length;
      }
      for (const value of Object.values(node)) walk(value);
    };
    walk(tree);
    assert.deepEqual(found.resources, ['cpu', 'memory', 'storage', 'bandwidth', 'execution']);
    for (const key of found.resources) assert.ok(lists.RESOURCES.includes(key), key);
    assert.equal(found.run, 5);
    assert.ok(found.calls.includes('initializeStorage'));
    assert.ok(!found.calls.includes('initializePublicIntake'));
  });

  test('each call ecld-run makes of the runner\'s class is one runner.js defines on it', () => {
    const source = runnerJs.toString('utf8');
    assert.match(source, /^class EthernityCloudRunner extends EventTarget \{$/m);
    for (const call of run.RUNNER_CALLS.filter((c) => c !== 'addEventListener')) {
      assert.match(source, new RegExp(`^  (async )?${call}\\(`, 'm'), call);
    }
  });

  test('each row names the runner\'s network: a TESTNET_ADDRESS of ECAddress and a TESTNET entry of its chain, a twin a TESTNET_UNSAFE entry; networkFor answers the word, the chain, the RPC and the twin\'s type', () => {
    for (const row of networks.ROWS) {
      const entry = enums.ECNetworkTable[row.runnerNetwork];
      assert.ok(entry && entry.TESTNET, row.name);
      assert.equal(entry.TESTNET.chainId, row.chainId, row.name);
      assert.match(enums.ECAddress[row.runnerNetwork].TESTNET_ADDRESS, /^0x[0-9a-fA-F]{40}$/, row.name);
      if (row.twinOf) assert.ok(entry.TESTNET_UNSAFE, row.name);
      assert.deepEqual(enums.networkEntry(row.runnerNetwork, row.twinOf ? 'TESTNET_UNSAFE' : 'TESTNET').chainId, row.chainId, row.name);
      const { key, network } = networkFor(enums, row.name.toUpperCase());
      assert.equal(key, row.name);
      assert.deepEqual(network, {
        address: enums.ECAddress[row.runnerNetwork].TESTNET_ADDRESS, chainId: row.chainId, rpcUrl: row.rpcUrl,
        unsafe: row.twinOf ? [row.runnerNetwork, 'TESTNET_UNSAFE'] : null,
      }, row.name);
    }
    const none = networkFor(enums, 'BLOXBERG_MAINNET');
    assert.deepEqual([none.row, none.network, none.known], [null, null, networks.ROWS.map((r) => r.name)]);
    for (const status of ['DEFAULT', 'SUCCESS', 'ERROR']) assert.equal(typeof enums.ECStatus[status], 'string', status);
  });

  test('ecld-run\'s bounds are the runner\'s requestTerms.js figures', () => {
    const source = requestTerms.toString('utf8');
    const figure = (name) => {
      const m = new RegExp(`^export const ${name} = (.+);$`, 'm').exec(source);
      assert.ok(m, name);
      let f = /^(\d+)n \*\* (\d+)n - 1n$/.exec(m[1]);
      if (f) return BigInt(f[1]) ** BigInt(f[2]) - 1n;
      f = /^(\d+)n \*\* (\d+)n$/.exec(m[1]);
      if (f) return BigInt(f[1]) ** BigInt(f[2]);
      assert.match(m[1], /^\d+$/, name);
      return BigInt(m[1]);
    };
    assert.equal(run.MAX_PRICE, figure('MAX_PRICE'));
    assert.equal(run.MAX_ESCROW, figure('MAX_ESCROW'));
    assert.equal(run.MAX_GAS_LEVEL, figure('MAX_GAS_LEVEL'));
    assert.equal(run.GAS_LEVEL_MIN, figure('MIN_GAS_LEVEL'));
    assert.equal(run.MAX_RESOURCE, figure('MAX_RESOURCE'));
    assert.equal(run.EPC_MIB_MAX, figure('MAX_EPC_UNITS') * figure('EPC_UNIT_MIB'));
  });
});

// The runner's commit before the one whose attachSession takes { approve }.
const BEFORE_APPROVE = 'ec06478';
const sessionJs = runnerFile('session.js');
const runnerBefore = runnerCheckout() === null ? null : shownAt(runnerCheckout(), 'runner.js', BEFORE_APPROVE);
const sessionSkip = runnerJs === null || sessionJs === null || runnerBefore === null ? runnerNotHeld() : false;

// The syntax tree of the module text `bytes`.
const moduleTree = (bytes) => Parser.parse(bytes.toString('utf8'), { ecmaVersion: 'latest', sourceType: 'module' });

// The declaration of the class `name` among the statements of `tree`, and
// whether it is exported; null where none.
function classOf(tree, name) {
  for (const node of tree.body) {
    const exported = node.type === 'ExportNamedDeclaration';
    const declaration = exported ? node.declaration : node;
    if (declaration && declaration.type === 'ClassDeclaration' && declaration.id.name === name) return { node: declaration, exported };
  }
  return null;
}

// The method `name` of the class declaration `cls`, null where none.
const methodOf = (cls, name) => cls.body.body.find((m) => m.type === 'MethodDefinition' && !m.static && m.key.name === name) || null;

// The parameters of `method`: a name, the name before a default, or the
// names of an object pattern's members as { members }.
const paramsOf = (method) => method.value.params.map((p) => {
  const node = p.type === 'AssignmentPattern' ? p.left : p;
  return node.type === 'ObjectPattern' ? { members: node.properties.map((q) => q.key.name) } : node.name;
});

// Every node under `node`, itself among them.
function* nodesUnder(node) {
  if (Array.isArray(node)) {
    for (const item of node) yield* nodesUnder(item);
    return;
  }
  if (!node || typeof node.type !== 'string') return;
  yield node;
  for (const [key, value] of Object.entries(node)) if (key !== 'type') yield* nodesUnder(value);
}

// The keys of an object literal, its spreads left out.
const keysOf = (object) => object.properties.filter((p) => p.type === 'Property').map((p) => p.key.name);

// The keys of the object literal `const <name> = { ... }` inside `node`.
function literalKeys(node, name) {
  const found = [...nodesUnder(node)].find((n) => n.type === 'VariableDeclarator' && n.id.name === name && n.init && n.init.type === 'ObjectExpression');
  assert.ok(found, `const ${name} = { ... }`);
  return keysOf(found.init);
}

// The keys of the object literals the return statements inside `node` answer.
const returnedKeys = (node) => [...nodesUnder(node)]
  .filter((n) => n.type === 'ReturnStatement' && n.argument && n.argument.type === 'ObjectExpression')
  .flatMap((n) => keysOf(n.argument));

// The members `<object>.<member> = ...` the assignments inside `node` set,
// `object` 'this' or a name.
const assigned = (node, object) => [...nodesUnder(node)]
  .filter((n) => n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed
    && (object === 'this' ? n.left.object.type === 'ThisExpression' : n.left.object.name === object))
  .map((n) => n.left.property.name);

const includesAll = (held, names, what) => {
  for (const name of names) assert.ok(held.includes(name), `${what}: ${name}`);
};

test.describe(`the runner's sessions at ${RUNNER_COMMIT}`, { skip: sessionSkip }, () => {
  let runnerClass;
  let handleClass;
  let runnerTree;
  test.before(() => {
    runnerTree = moduleTree(runnerJs);
    runnerClass = classOf(runnerTree, 'EthernityCloudRunner').node;
    const handle = classOf(moduleTree(sessionJs), 'EthernityCloudSession');
    assert.ok(handle && handle.exported, 'session.js exports the class EthernityCloudSession');
    handleClass = handle.node;
  });

  test('the runner\'s class defines runSession of the resources, the securelock, the payload, the node, the trustedzone and the options, attachSession of an order\'s id and an object of approve, and listSessions', () => {
    for (const call of ['runSession', 'attachSession', 'listSessions']) assert.ok(methodOf(runnerClass, call), call);
    assert.deepEqual(paramsOf(methodOf(runnerClass, 'runSession')), ['resources', 'secureLockEnclave', 'code', 'nodeAddress', 'trustedZoneEnclave', 'options']);
    assert.deepEqual(paramsOf(methodOf(runnerClass, 'attachSession')), ['orderId', { members: ['approve'] }]);
  });

  test('session.js exports EthernityCloudSession, which defines sendInput, awaitOutput of a handle and seconds, pollOutputs, remainingSeconds, getStatus, handles, and close and terminate of wait', () => {
    for (const call of ['sendInput', 'awaitOutput', 'pollOutputs', 'remainingSeconds', 'getStatus', 'handles', 'close', 'terminate']) {
      assert.ok(methodOf(handleClass, call), call);
    }
    assert.deepEqual(paramsOf(methodOf(handleClass, 'awaitOutput')), ['handle', 'timeoutSeconds']);
    assert.deepEqual(paramsOf(methodOf(handleClass, 'close')), ['wait']);
    assert.deepEqual(paramsOf(methodOf(handleClass, 'terminate')), ['wait']);
  });

  test('the handle holds orderId and the record it was made of, a record\'s doRequestId being its request\'s id, set by the add and by attachSession', () => {
    includesAll(assigned(methodOf(handleClass, 'constructor'), 'this'), ['orderId', 'record'], 'the handle');
    includesAll(returnedKeys(methodOf(runnerClass, 'newRecord')), ['doRequestId', 'orderId'], 'a record');
    for (const call of ['addRequest', 'attachSession']) includesAll(assigned(methodOf(runnerClass, call), 'record'), ['doRequestId'], call);
  });

  test(`the method a session's road asks of the runner's class for its presence, ${run.SESSION_RUNNER_MARK}, stands at ${RUNNER_COMMIT} and not at ${BEFORE_APPROVE}`, () => {
    assert.ok(methodOf(runnerClass, run.SESSION_RUNNER_MARK));
    assert.equal(methodOf(classOf(moduleTree(runnerBefore), 'EthernityCloudRunner').node, run.SESSION_RUNNER_MARK), null);
  });

  test('each call a road of a session asks of the runner\'s class and of the handle\'s class is one runner.js and session.js define, and so is each call the stand-in runner and its handle define', async () => {
    const runnerCalls = [...run.RUNNER_SESSION_CALLS, ...run.RUNNER_ATTACH_CALLS, ...run.RUNNER_SESSIONS_CALLS];
    for (const call of runnerCalls.filter((c) => c !== 'addEventListener')) assert.ok(methodOf(runnerClass, call), call);
    for (const call of run.ATTACH_HANDLE_CALLS) assert.ok(methodOf(handleClass, call), call);
    const { Runner, Session } = standIn(await runnerEnums());
    const own = (cls) => Object.getOwnPropertyNames(cls.prototype).filter((name) => name !== 'constructor');
    for (const call of own(Runner)) assert.ok(methodOf(runnerClass, call), `the stand-in runner's ${call}`);
    for (const call of own(Session)) assert.ok(methodOf(handleClass, call), `the stand-in handle's ${call}`);
  });

  test('getStatus() answers running, sessionStatus, terminated, remainingSeconds, inputs, outputs and unanswered; an output holds position, ack, status, code, name, why and data', () => {
    includesAll(returnedKeys(methodOf(handleClass, 'getStatus')), ['running', 'sessionStatus', 'terminated', 'remainingSeconds', 'inputs', 'outputs', 'unanswered'], 'getStatus()');
    includesAll(literalKeys(methodOf(handleClass, '_give'), 'output'), ['position', 'ack', 'status', 'code', 'name', 'why', 'data'], 'an output');
  });

  test('a summary holds success, resultTaskCodeInt, resultTaskCode, result and unanswered', () => {
    includesAll(literalKeys(methodOf(runnerClass, 'orderResult'), 'answer'), ['success', 'resultTaskCodeInt', 'resultTaskCode', 'result'], 'the result\'s answer');
    includesAll(literalKeys(methodOf(handleClass, '_summary'), 'summary'), ['unanswered'], 'a summary');
  });

  test('an entry of listRequests holds orderId, doRequestId, escrowWei and keysHeld; a RequestError doRequestId and orderId', () => {
    includesAll(returnedKeys(methodOf(runnerClass, 'requestEntry')), ['orderId', 'doRequestId', 'escrowWei', 'keysHeld'], 'an entry');
    const error = classOf(runnerTree, 'RequestError');
    assert.ok(error && error.exported, 'runner.js exports RequestError');
    includesAll(assigned(methodOf(error.node, 'constructor'), 'this'), ['doRequestId', 'orderId'], 'a RequestError');
  });
});

const checkout = litvmCheckout();
const state20 = checkout === null ? null : shownAt(checkout, 'EthernityState20.sol');
const terms = specJson('runner-terms.json');

test('ecld-run\'s bounds are the PoX\'s: EthernityState20.sol\'s constants and the ends runner-terms.json\'s cases name', { skip: state20 === null || terms === null ? notHeld() : false }, () => {
  const text = state20.toString('utf8');
  assert.ok(text.includes('MAX_PRICE = type(uint88).max;') && run.MAX_PRICE === (1n << 88n) - 1n);
  assert.ok(text.includes('MAX_ESCROW = type(uint96).max;') && run.MAX_ESCROW === (1n << 96n) - 1n);
  assert.ok(text.includes('MAX_GAS_LEVEL = type(uint128).max;') && run.MAX_GAS_LEVEL === (1n << 128n) - 1n);
  assert.ok(text.includes('MAX_RESOURCE = type(uint8).max;') && run.MAX_RESOURCE === 255n);
  const cases = Object.fromEntries(terms.cases.map((c) => [c.name, c]));
  assert.equal(BigInt(cases['price-at-u88'].settings.bid), run.MAX_PRICE);
  assert.equal(BigInt(cases['price-above-u88'].settings.bid), run.MAX_PRICE + 1n);
  assert.equal(BigInt(cases['gas-level-below-average'].settings.gasLevel), run.GAS_LEVEL_MIN - 1n);
  assert.equal(BigInt(cases['gas-level-above-u128'].settings.gasLevel), run.MAX_GAS_LEVEL + 1n);
  assert.equal(BigInt(cases['epc-above-max'].settings.clientEpcMiB), run.EPC_MIB_MAX + 64n);
});
