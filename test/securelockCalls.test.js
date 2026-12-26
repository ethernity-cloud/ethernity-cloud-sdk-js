// The nodenithy securelock's calls of the store and of the chain, its start
// and its exit statuses (pox-smart-contract-litvm spec at SOURCE_COMMIT:
// handover.json securelock[0] and securelock[5], start.reads,
// objects.backSealed; key-set.json readers.securelock):
//   - answered.js: a call made again a second after each attempt not
//     answered, with no end or a bounded number of attempts; NoSuchKey the
//     one absence; the resolver's ENOTFOUND told in an error's causes;
//   - swift_stream_service.js's transport against servers of this file on
//     127.0.0.1: a request ended once STORE_IDLE_SECONDS pass without a byte
//     (the constant compiled small), a connection of its own for each
//     request, a body cut short no answer; minio is a stand-in that makes
//     its requests through the transport it is given;
//   - chain_rpc.js's provider against such servers: one exchange a request,
//     ended CHAIN_CALL_SECONDS after it was made (compiled small), a status
//     that is no 2xx, a body that is no JSON-RPC answer, a revert, an answer
//     that holds an error;
//   - the template compiled off SGX (its CAS constants compiled small where a
//     test bounds its time): the CAS check's answers and origins, the key
//     files read once and emptied, the order of the start and of the
//     harvest, every call of the run made again until answered with a back
//     object's bytes the same at each put, a plain task's program started
//     once the bound of its beat passed (compiled small), a session's
//     outputs taken before its result, and the exit status of each end.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const util = require('util');
const Module = require('module');
const realEthers = require('ethers');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { SRC, FIXED_START_EXEC_PATH, FIXED_START_MODULE, clockText, freshModules, p384KeyPair, seedSecrets, secretsHeld, srcModules, stateRegistryNamed, textHeld } = require('./helpers/securelock_app');
const standin = require('./helpers/mlkem_standin');
const { requestDigest } = require('./helpers/request_digest');
const { timesFigure } = require('./helpers/sessionTimes');

const answered = require(path.join(SRC, 'answered.js'));
const call_revert = require(path.join(SRC, 'call_revert.js'));
const s2 = require(path.join(SRC, 'suite2_handover.js'));
const hybrid_kem = require(path.join(SRC, 'hybrid_kem.js'));

const handover = specJson('handover.json');
const keySet = specJson('key-set.json');
const proofTags = specJson('proof-tags.json');
const sessionRows = specJson('session-rows.json');
const skip = handover && keySet && proofTags && sessionRows ? false : notHeld();
const rowsSkip = sessionRows === null ? notHeld() : false;
const hex = (value) => Buffer.from(String(value).replace(/^0x/, ''), 'hex');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest();
const METHODS = ['log', 'info', 'debug', 'error', 'warn', 'trace', 'dir'];
const BUCKET = 'etny-suite-v3';
const TZ_NAME = 'etny-suite-trustedzone';
const storeError = (message, code, name = 'Error') => Object.assign(new Error(message), { code, name });

// `file` of src/ compiled with each [from, to] of `replace` made in its text
// (each `from` held to be there) and `standIns` among the modules its
// require answers.
function compiledModule(file, { replace = [], standIns = {} } = {}) {
  const full = path.join(SRC, file);
  let source = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of replace) {
    assert.ok(source.includes(from), `${file} holds ${from}`);
    source = source.split(from).join(to);
  }
  const fromSrc = Module.createRequire(full);
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', source)(
    (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name)), compiled, compiled.exports, full, SRC);
  return compiled.exports;
}

// fn()'s value and every text console wrote while it ran.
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

// A server on 127.0.0.1 that runs `behave(socket, head, body)` once it holds
// a request's head and body; the sockets it was given are counted. Resolves
// { port, close, sockets }.
function server(behave) {
  const sockets = new Set();
  let seen = 0;
  const s = net.createServer((socket) => {
    sockets.add(socket);
    seen += 1;
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let data = '';
    let done = false;
    socket.on('data', (chunk) => {
      if (done) return;
      data += chunk.toString('latin1');
      const end = data.indexOf('\r\n\r\n');
      if (end === -1) return;
      const length = Number((/content-length: *(\d+)/i.exec(data) || [0, 0])[1]);
      if (data.length < end + 4 + length) return;
      done = true;
      behave(socket, data.slice(0, end), data.slice(end + 4, end + 4 + length));
    });
  });
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve({
    port: s.address().port,
    sockets: () => seen,
    close: () => { for (const socket of sockets) socket.destroy(); s.close(); },
  })));
}

const timed = async (fn) => {
  const started = Date.now();
  try {
    return { value: await fn(), ms: Date.now() - started };
  } catch (error) {
    return { error, ms: Date.now() - started };
  }
};

// ------------------------------------------------------------- answered.js

test('untilAnswered: two attempts not answered, then an answer, a second apart; with a count of attempts Unanswered once they all failed', async () => {
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  let calls = 0;
  const { value, lines } = await logged(() => answered.untilAnswered(async () => {
    calls += 1;
    if (calls <= 2) throw storeError('socket hang up', 'ECONNRESET');
    return 'answer';
  }, 'the read of x', { wait }));
  assert.deepEqual([value, calls, waits], ['answer', 3, [1000, 1000]]);
  // An attempt is logged by the class of its error alone.
  assert.deepEqual(lines, ['the read of x not answered (attempt 1): Error']);
  calls = 0;
  waits.length = 0;
  await assert.rejects(answered.untilAnswered(async () => { calls += 1; throw new Error('no'); }, 'the read of y', { attempts: 3, pauseSeconds: 5, wait }),
    (e) => e instanceof answered.Unanswered && e.what === 'the read of y');
  assert.deepEqual([calls, waits], [3, [5000, 5000]]);
  assert.equal(answered.INTERVAL_SECONDS, 1);
});

test('the store\'s answers: NoSuchKey of a read and NotFound of a presence check are an absence; another code, an error of the client and bytes are no absence', async () => {
  const store = (outcome) => ({
    async getFileContentBytes() { if (outcome instanceof Error) throw outcome; return outcome; },
    async isObjectInBucket() { if (outcome instanceof Error) throw outcome; return [null, outcome !== null]; },
    async putFileContent() { if (outcome instanceof Error) throw outcome; },
  });
  assert.equal(await answered.stored(store(storeError('The specified key does not exist.', 'NoSuchKey', 'StoreError')), 'b', 'n'), null);
  assert.deepEqual(await answered.stored(store(Buffer.from('bytes')), 'b', 'n'), Buffer.from('bytes'));
  for (const refused of [storeError('Access Denied.', 'AccessDenied', 'S3Error'), storeError('Slow Down', 'SlowDown', 'S3Error'), storeError('socket hang up', 'ECONNRESET')]) {
    await assert.rejects(answered.stored(store(refused), 'b', 'n'), refused);
    await assert.rejects(answered.present(store(refused), 'b', 'n'), refused);
    await assert.rejects(answered.taken(store(refused), 'b', 'n', Buffer.from('x')), refused);
  }
  assert.equal(await answered.present(store(null), 'b', 'n'), false);
  assert.equal(await answered.present(store(Buffer.alloc(0)), 'b', 'n'), true);
  assert.equal(await answered.present(store(storeError('Not Found', 'NoSuchKey', 'StoreError')), 'b', 'n'), false);
});

test('unresolvedHost: ENOTFOUND itself, as a cause and among an AggregateError\'s errors; no other code', () => {
  const lookup = storeError('getaddrinfo ENOTFOUND etny-swift-stream', 'ENOTFOUND');
  assert.equal(answered.unresolvedHost(lookup), true);
  assert.equal(answered.unresolvedHost(new Error('store getFileContentBytes: no-answer (ENOTFOUND)', { cause: lookup })), true);
  assert.equal(answered.unresolvedHost(new Error('outer', { cause: new Error('inner', { cause: lookup }) })), true);
  assert.equal(answered.unresolvedHost(new AggregateError([storeError('refused', 'ECONNREFUSED'), lookup])), true);
  for (const other of [storeError('refused', 'ECONNREFUSED'), storeError('EAI_AGAIN', 'EAI_AGAIN'), new Error('x', { cause: storeError('r', 'ECONNRESET') }), null, 'ENOTFOUND']) {
    assert.equal(answered.unresolvedHost(other), false);
  }
});

// ------------------------------------------------------------- the store's client

// minio as the store's client uses it, its requests made through the
// transport its options give: a get's answer is the response stream (404 an
// S3Error NoSuchKey), a stat's 404 an S3Error NotFound.
class MinioStandIn {
  constructor(options) { this.options = options; }

  request(method, bucket, name, onAnswer, callback) {
    const req = this.options.transport.request({
      hostname: this.options.endPoint, port: this.options.port, path: `/${bucket}/${name}`, method, headers: {},
    }, onAnswer);
    req.on('error', (e) => callback(e));
    req.end();
  }

  getObject(bucket, name, callback) {
    this.request('GET', bucket, name, (res) => {
      if (res.statusCode === 404) {
        res.resume();
        callback(Object.assign(new Error('The specified key does not exist.'), { name: 'S3Error', code: 'NoSuchKey' }));
        return;
      }
      callback(null, res);
    }, callback);
  }

  statObject(bucket, name, callback) {
    this.request('HEAD', bucket, name, (res) => {
      res.resume();
      callback(res.statusCode === 404 ? Object.assign(new Error('Not Found'), { name: 'S3Error', code: 'NotFound' }) : null, { size: 0 });
    }, callback);
  }
}

// swift_stream_service.js with STORE_IDLE_SECONDS made `seconds`, over a
// store at 127.0.0.1:`port`.
function storeClient(port, seconds) {
  const SwiftStreamService = compiledModule('swift_stream_service.js', {
    replace: [['const STORE_IDLE_SECONDS = 30;', `const STORE_IDLE_SECONDS = ${seconds};`]],
    standIns: { minio: { Client: MinioStandIn } },
  });
  return { client: new SwiftStreamService('127.0.0.1', port, 'access', 'secret'), SwiftStreamService };
}

test('the store\'s client: one request ends as no answer once STORE_IDLE_SECONDS, session-rows.json\'s storeIdleSeconds, pass without a byte; a body that goes on byte by byte is read to its end', { skip: rowsSkip }, async () => {
  assert.equal(compiledModule('swift_stream_service.js', { standIns: { minio: { Client: MinioStandIn } } }).STORE_IDLE_SECONDS, timesFigure('storeIdleSeconds'));
  const silent = await server(() => {});
  try {
    const { client } = storeClient(silent.port, 0.4);
    const r = await timed(() => client.getFileContentBytes('b', 'n'));
    assert.equal(r.error.name, 'StoreError');
    assert.equal(r.error.type, 'no-answer');
    assert.ok(r.ms >= 350 && r.ms < 2000, `ended after ${r.ms} ms`);
    assert.equal(answered.absent(r.error), false);
  } finally {
    silent.close();
  }
  // A byte every 0.1 s, 1.2 s in all: never 0.4 s without a byte.
  const trickle = await server((socket) => {
    socket.write('HTTP/1.1 200 OK\r\nContent-Length: 12\r\n\r\n');
    let n = 0;
    const timer = setInterval(() => {
      if (socket.destroyed) { clearInterval(timer); return; }
      socket.write('a');
      n += 1;
      if (n === 12) { clearInterval(timer); socket.end(); }
    }, 100);
  });
  try {
    const { client } = storeClient(trickle.port, 0.4);
    const r = await timed(() => client.getFileContentBytes('b', 'n'));
    assert.equal(r.error, undefined);
    assert.equal(r.value.toString(), 'a'.repeat(12));
    assert.ok(r.ms >= 1100, `read whole after ${r.ms} ms`);
  } finally {
    trickle.close();
  }
});

test('the store\'s client: each request on a connection of its own; a body the connection ended before it was whole is no answer; a 404 of a get is NoSuchKey and of a stat NotFound', async () => {
  const s = await server((socket, head) => {
    const name = head.split(' ')[1];
    if (name === '/b/absent') socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
    else if (name === '/b/cut') { socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n0123456789'); setTimeout(() => socket.destroy(), 50); }
    else socket.end('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nwhole');
  });
  try {
    const { client } = storeClient(s.port, 5);
    assert.equal((await client.getFileContentBytes('b', 'one')).toString(), 'whole');
    assert.equal((await client.getFileContentBytes('b', 'two')).toString(), 'whole');
    assert.equal(s.sockets(), 2, 'a connection a request');
    const cut = await timed(() => client.getFileContentBytes('b', 'cut'));
    assert.equal(cut.error.name, 'StoreError');
    assert.equal(cut.error.type, 'no-answer');
    const absent = await timed(() => client.getFileContentBytes('b', 'absent'));
    assert.equal(absent.error.type, 'absent');
    assert.equal(await answered.stored(client, 'b', 'absent'), null);
    assert.equal(await answered.present(client, 'b', 'absent'), false);
    assert.equal(await answered.present(client, 'b', 'one'), true);
  } finally {
    s.close();
  }
  // A host the resolver does not know: no answer, the resolver's error its
  // cause (ENOTFOUND where the resolver answers that the name is unknown).
  const { client } = storeClient(9000, 5);
  client.client.options.endPoint = `${'a'.repeat(40)}.invalid`;
  const unknown = await timed(() => client.getFileContentBytes('b', 'n'));
  assert.equal(unknown.error.type, 'no-answer');
  assert.equal(answered.unresolvedHost(unknown.error), unknown.error.cause.code === 'ENOTFOUND');
});

// ------------------------------------------------------------- the chain's provider

// chain_rpc.js with CHAIN_CALL_SECONDS made `seconds`.
const chainRpc = (seconds) => compiledModule('chain_rpc.js', { replace: [['const CHAIN_CALL_SECONDS = 10;', `const CHAIN_CALL_SECONDS = ${seconds};`]] });

// A JSON-RPC server that answers each request with `answer(call, socket)`'s
// text, or writes on the socket itself where it answers null.
const rpcServer = (answer, calls = []) => server((socket, head, body) => {
  const call = JSON.parse(body);
  calls.push(call);
  const text = answer(call, socket);
  if (text !== null) socket.end(`HTTP/1.1 ${text.status || 200} X\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text.body)}\r\n\r\n${text.body}`);
});

test('the chain\'s provider: one exchange a request on the baked chain, ended CHAIN_CALL_SECONDS, session-rows.json\'s chainCallSeconds, after it was made even while bytes drip', { skip: rowsSkip }, async () => {
  assert.equal(require(path.join(SRC, 'chain_rpc.js')).CHAIN_CALL_SECONDS, timesFigure('chainCallSeconds'));
  const calls = [];
  const s = await rpcServer((call) => ({ body: JSON.stringify({ jsonrpc: '2.0', id: call.id, result: '0x2a' }) }), calls);
  try {
    const provider = chainRpc(5).provider(`http://127.0.0.1:${s.port}`, 8995);
    assert.equal(await provider.getBlockNumber(), 42);
    assert.equal((await provider.getNetwork()).chainId, 8995);
    assert.equal(await provider.getBlockNumber(), 42);
    assert.deepEqual(calls.map((c) => c.method), ['eth_blockNumber', 'eth_blockNumber'], 'no eth_chainId, no net_version');
    assert.equal(s.sockets(), 2, 'a connection a request');
  } finally {
    s.close();
  }
  const drip = await rpcServer((call, socket) => {
    socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n');
    const timer = setInterval(() => { if (socket.destroyed) clearInterval(timer); else socket.write(' '); }, 50);
    return null;
  });
  try {
    const rpc = chainRpc(0.5);
    const r = await timed(() => rpc.call(`http://127.0.0.1:${drip.port}`, 1, 'eth_blockNumber', []));
    assert.equal(r.error.name, 'ChainCallError');
    assert.equal(r.error.type, 'no-answer');
    assert.ok(r.ms >= 450 && r.ms < 2000, `ended after ${r.ms} ms`);
  } finally {
    drip.close();
  }
});

test('the chain\'s provider: a status that is no 2xx is refused, a body that is no JSON-RPC answer out of form; a revert reads as a revert, an answer that holds another error does not', async () => {
  const answers = {
    status: () => ({ status: 503, body: 'busy' }),
    'no JSON': () => ({ body: 'not json' }),
    'another id': (call) => ({ body: JSON.stringify({ jsonrpc: '2.0', id: call.id + 1, result: '0x1' }) }),
    'result and error': (call) => ({ body: JSON.stringify({ jsonrpc: '2.0', id: call.id, result: '0x1', error: { code: 1, message: 'x' } }) }),
    'a batch': (call) => ({ body: JSON.stringify([{ jsonrpc: '2.0', id: call.id, result: '0x1' }]) }),
  };
  const expected = { status: 'refused', 'no JSON': 'out-of-form', 'another id': 'out-of-form', 'result and error': 'out-of-form', 'a batch': 'out-of-form' };
  for (const [what, answer] of Object.entries(answers)) {
    const s = await rpcServer(answer);
    try {
      const r = await timed(() => chainRpc(5).call(`http://127.0.0.1:${s.port}`, 1, 'eth_blockNumber', []));
      assert.equal(r.error.type, expected[what], what);
      assert.ok(!/busy|not json/.test(r.error.message), `${what}: the message holds no byte of the answer`);
    } finally {
      s.close();
    }
  }
  const abi = ['function keyStore() view returns (address)'];
  const revert = await rpcServer((call) => ({ body: JSON.stringify({ jsonrpc: '2.0', id: call.id, error: { code: 3, message: 'execution reverted', data: '0x' } }) }));
  const other = await rpcServer((call) => ({ body: JSON.stringify({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'header not found' } }) }));
  try {
    const rpc = chainRpc(5);
    const contract = (port) => new realEthers.Contract('0x00000000000000000000000000000000000000c3', abi, rpc.provider(`http://127.0.0.1:${port}`, 8995));
    const reverted = await timed(() => contract(revert.port).keyStore());
    assert.equal(call_revert.reverted(reverted.error), true);
    assert.equal(await call_revert.answered(() => contract(revert.port).keyStore(), null), null);
    const refused = await timed(() => contract(other.port).keyStore());
    assert.equal(call_revert.reverted(refused.error), false);
    await assert.rejects(call_revert.answered(() => contract(other.port).keyStore(), null));
  } finally {
    revert.close();
    other.close();
  }
});

// ------------------------------------------------------------- the template

// The CAS of the tests: its address, its registered measurement and
// certificate hash, the attestation session and the enclave's nonce the CAS
// injected.
const CAS = '0x5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a';
const MR = 'e1'.repeat(32);
const CERT = '11'.repeat(32);
const SESSION = 'ab'.repeat(64);
const ENV_NONCE = 'cd'.repeat(16);
const VALIDATOR_REGISTRY = '0x00000000000000000000000000000000000000c3';
const KEY_STORE = '0x00000000000000000000000000000000000000d4';

// sha256(session || nonce || the CAS's address || its certificate hash).
const commitment = (nonce) => sha256(Buffer.concat([Buffer.from(SESSION, 'utf8'), nonce, hex(CAS), hex(CERT)]));

// A DCAP quote of 432 bytes in the fresh layout: ATTRIBUTES at 96 (the debug
// bit where `debug`), MRENCLAVE at 112, report_data at 368: the commitment
// of `nonce`, the CAS's address, the head of the injected commitment.
function quoteOf(nonce, { debug = false, mr = MR, envTail = commitment(hex(ENV_NONCE)).subarray(0, 12) } = {}) {
  const quote = Buffer.alloc(432);
  if (debug) quote[96] = 0x02;
  hex(mr).copy(quote, 112);
  commitment(nonce).copy(quote, 368);
  hex(CAS).copy(quote, 400);
  envTail.copy(quote, 420);
  return quote;
}

// The injected environment of a CAS of the fresh layout.
const casEnv = (options = {}) => ({ ECAS_CAS_QUOTE: quoteOf(hex(ENV_NONCE), options).toString('base64'), ECAS_ATTEST_SESSION: SESSION, ECAS_ENCLAVE_NONCE: ENV_NONCE });

// A member's REST port at `behave`: 'good' answers the challenge with the
// fresh quote of its nonce, the others as they are named; each request is
// counted in `asked`.
function casServer(behave, asked) {
  return server((socket, head, body) => {
    asked.push(behave);
    const reply = (status, text) => socket.end(`HTTP/1.1 ${status} X\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
    if (behave === 'silent') return;
    if (behave === '403') reply(403, '"no such open attestation session"');
    else if (behave === '503') reply(503, '"busy"');
    else if (behave === 'out of form') reply(200, JSON.stringify({ quote: 'xyz' }));
    else if (behave === '201') reply(201, JSON.stringify({ quote: quoteOf(hex(JSON.parse(body).nonce)).toString('hex') }));
    else if (behave === 'good') reply(200, JSON.stringify({ quote: quoteOf(hex(JSON.parse(body).nonce)).toString('hex') }));
  });
}

// The multiaddr of a REST port: its enclave port's offset from 18765 is the
// REST port's from 8081.
const multiaddrOf = (port) => `/ip4/127.0.0.1/tcp/${port - 8081 + 18765}`;

// ethers as the template uses it, over `chain`: the ValidatorRegistry's
// isValidator, validators and keyStore, the key store's multiaddrsOf, the
// PoX's _getOrder, getDORequestStamp and DORequestData logs; `failing`
// names the reads that throw at every call. Every call is recorded in
// `chain.calls`.
function ethersStandIn(chain) {
  const call = (name, answer) => async (...args) => {
    chain.calls.push(name);
    if ((chain.failing || []).includes(name)) throw storeError('connect ECONNREFUSED', 'ECONNREFUSED');
    return typeof answer === 'function' ? answer(...args) : answer;
  };
  const contract = () => ({
    isValidator: call('isValidator', (address) => address.toLowerCase() === CAS && chain.active !== false),
    validators: call('validators', { measurement: `0x${chain.mr || MR}`, certHash: `0x${CERT}` }),
    keyStore: call('keyStore', KEY_STORE),
    multiaddrsOf: call('multiaddrsOf', () => chain.multiaddrs),
    functions: { _getOrder: call('_getOrder', () => chain.order) },
    getDORequestStamp: call('getDORequestStamp', { createdBlock: 100 }),
    filters: { DORequestData: (doReq) => ({ doReq }) },
    queryFilter: call('queryFilter', () => [{ args: chain.strings }]),
  });
  return { Contract: function Contract() { return contract(); }, utils: realEthers.utils };
}

const RENDERED = Object.freeze({
  __ETNY_NETWORK_TYPE__: 'testnet_cas',
  __ETNY_BUCKET__: BUCKET,
  __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
  __ETNY_SMART_CONTRACT_ADDRESS__: '0x5fc8d32690cc91d4c39d9d3abcbd16989f875707',
  __ETNY_IMAGE_REGISTRY_ADDRESS__: '0x00000000000000000000000000000000000000b2',
  __ETNY_VALIDATOR_REGISTRY_ADDRESS__: VALIDATOR_REGISTRY,
  __ETNY_CHAIN_ID__: '31337',
  __ETNY_WEB3_PROVIDER__: 'http://rpc.invalid',
});

// The lines of the CAS read pause and of the challenge time as the
// template's source holds them, made from session-rows.json's
// casReadPauseSeconds and casChallengeSeconds.
const casPauseLines = () => [
  `const CAS_READ_PAUSE_SECONDS = ${timesFigure('casReadPauseSeconds')};`,
  `const CAS_CHALLENGE_SECONDS = ${timesFigure('casChallengeSeconds')};`,
];

// The template compiled off SGX: its tokens `rendered`, its CAS read pause
// and challenge time 0.05 s and 1 s in the place of the two lines
// casPauseLines makes, each held to stand in its source, its run's
// statement exported as main(); `store` the store its SwiftStreamService
// gives, `chain` its ethers' answers, `env` its process environment,
// `fsStandIn` its fs where given, `more` further stand-ins; `processEnv`,
// where given, the object that is its process environment in the place of a
// copy of `env`. Its EtnySecureLock, main(), app() (the object main() made),
// reportFailure, CAS_READ_ATTEMPTS, CAS_ANSWER_MAX_BYTES, its process and the
// stand-ins.
function template({ store, chain = { calls: [] }, env = {}, rendered = RENDERED, fsStandIn = null, more = {}, processEnv = null } = {}) {
  const mods = freshModules();
  let source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
  for (const [token, value] of Object.entries(rendered)) source = source.split(token).join(value);
  const [pauseLine, challengeLine] = casPauseLines();
  for (const [from, to] of [[pauseLine, 'const CAS_READ_PAUSE_SECONDS = 0.05;'], [challengeLine, 'const CAS_CHALLENGE_SECONDS = 1;']]) {
    assert.ok(source.includes(from), from);
    source = source.split(from).join(to);
  }
  const start = source.lastIndexOf('\n(async () => {\n    let failed = false;');
  const tail = source.slice(start + 1);
  const end = tail.lastIndexOf('})();');
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock, reportFailure, CasRefused, CasUnanswered, CAS_READ_ATTEMPTS, CAS_ANSWER_MAX_BYTES, main: ${tail.slice(1, end + 1)}, app: () => currentApp };\n`;
  chain.calls = chain.calls || [];
  const standIns = {
    ethers: ethersStandIn(chain),
    './chain_rpc': { provider: () => ({ getBlockNumber: async () => 100 }) },
    './mlkem': standin,
    './swift_stream_service': class SwiftStreamService { constructor() { return store; } },
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: FIXED_START_MODULE,
    ...(fsStandIn ? { fs: fsStandIn } : {}),
    ...more,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = {
    env: processEnv || { ...env },
    execPath: FIXED_START_EXEC_PATH,
    exitCode: undefined,
    on() { return proc; },
    exit(code) { proc.exited = code; },
  };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  return { ...compiled.exports, process: proc, mods, chain };
}

// The order's .env the node agent writes.
const ORDER_ENV = 'ETNY_CLIENT_CHALLENGE=QUJD\nETNY_ORDER_ID=7\n';

// A MemSwift holding `objects` (name -> bytes or text) in the bucket.
function memStore(mods, objects = {}) {
  const swift = new mods.esrLocal.MemSwift(null);
  for (const [name, value] of Object.entries(objects)) swift._store.set(`${BUCKET}/${name}`, Buffer.from(value));
  return swift;
}

const objectNames = (swift) => [...swift._store.keys()].map((k) => k.slice(BUCKET.length + 1)).filter((n) => !n.startsWith('securelock.heartbeat'));

test.describe('the CAS check', { skip }, () => {
  // The template's securelock with the CAS of the tests in its environment,
  // after the .env, its chain `chain`.
  async function checked(chain, env = casEnv()) {
    const T = template({ store: memStore(freshModules()), chain, env });
    const app = new T.EtnySecureLock(null);
    app.wait = async () => {};
    app.initWeb3();
    return { T, app };
  }

  test('a 200 whose body holds the quote as hex passes; a 200 out of form, a 201, a 403, a 503 and no answer are each asked once and passed over', async () => {
    const asked = [];
    const servers = [];
    for (const behave of ['out of form', '201', '403', '503', 'silent', 'good']) servers.push(await casServer(behave, asked));
    try {
      const chain = { multiaddrs: servers.map((s) => multiaddrOf(s.port)) };
      const { app } = await checked(chain);
      const { lines } = await logged(() => app.verifyCasAttestation());
      assert.deepEqual(asked, ['out of form', '201', '403', '503', 'silent', 'good']);
      assert.ok(lines.some((l) => /^CAS CHALLENGE PASSED: http:\/\/127\.0\.0\.1:\d+ signed our session\+nonce/.test(l)));
      assert.deepEqual(chain.calls, ['isValidator', 'validators', 'keyStore', 'multiaddrsOf']);
    } finally {
      for (const s of servers) s.close();
    }
  });

  test('the origins: dns4, dns6, dns and ip4 by the port rule in their order, none for ip6, onion3 after the others; a member that publishes no origin is a refusing answer', async () => {
    const chain = { multiaddrs: ['/onion3/abcdef/tcp/18766', '/ip6/::1/tcp/18766', '/dns4/a.example/tcp/18766', '/ip4/192.0.2.1/tcp/18767', '/dns/b.example/tcp/1', '/dns6/c.example/tcp/19787', '/ip4/192.0.2.1/udp/18766', '/dns/d.example/tcp/18765', '/ip4/192.0.2.2/tcp/x'] };
    const { app } = await checked(chain);
    assert.deepEqual(await app.casEndpointsFromChain(CAS), ['http://a.example:8082', 'http://192.0.2.1:8083', 'http://c.example:9103', 'http://d.example:8081', 'http://abcdef.onion:8082']);
    const only6 = { multiaddrs: ['/ip6/::1/tcp/18766'] };
    const { T, app: other } = await checked(only6);
    await assert.rejects(logged(() => other.verifyCasAttestation()), (e) => e instanceof T.CasRefused && e.message === 'the CAS publishes no dialable endpoint on chain');
  });

  // main() over a store holding the order's .env, with the CAS of the tests.
  async function started(chain, env) {
    const mods = freshModules();
    const store = memStore(mods, { '.env': ORDER_ENV });
    const T = template({ store, chain, env });
    const proto = T.EtnySecureLock.prototype;
    const wait = proto.wait;
    proto.wait = async () => {};
    const { lines } = await logged(() => T.main());
    proto.wait = wait;
    return { T, store, lines };
  }

  test('the template\'s figures of the CAS check are session-rows.json\'s: CAS_READ_ATTEMPTS casReadAttempts and CAS_ANSWER_MAX_BYTES memberAnswerMaxBytes as compiled, and the lines of CAS_READ_PAUSE_SECONDS and CAS_CHALLENGE_SECONDS those of casReadPauseSeconds and casChallengeSeconds', () => {
    const T = template({ store: memStore(freshModules()) });
    assert.equal(T.CAS_READ_ATTEMPTS, timesFigure('casReadAttempts'));
    assert.equal(T.CAS_ANSWER_MAX_BYTES, timesFigure('memberAnswerMaxBytes'));
    const source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
    for (const line of casPauseLines()) assert.ok(source.split('\n').includes(line), line);
  });

  test('a read of the registry no attempt answers: casReadAttempts attempts, the process ends with status 1, nothing written', async () => {
    const chain = { failing: ['isValidator'], multiaddrs: [] };
    const { T, store, lines } = await started(chain, casEnv());
    assert.equal(T.process.exitCode, 1);
    assert.deepEqual(chain.calls, Array(timesFigure('casReadAttempts')).fill('isValidator'));
    assert.deepEqual(objectNames(store), ['.env']);
    assert.ok(lines.includes('securelock failed: CasUnanswered'));
    assert.ok(!lines.some((l) => l.startsWith('Hand-over')));
  });

  test('the endpoints no attempt answers, and a challenge no endpoint answers: status 1, nothing written', async () => {
    const endpoints = await started({ failing: ['multiaddrsOf'], multiaddrs: [] }, casEnv());
    assert.equal(endpoints.T.process.exitCode, 1);
    assert.deepEqual(endpoints.T.chain.calls, ['isValidator', 'validators', 'keyStore', 'multiaddrsOf', 'keyStore', 'multiaddrsOf', 'keyStore', 'multiaddrsOf']);
    assert.deepEqual(objectNames(endpoints.store), ['.env']);
    const asked = [];
    const busy = await casServer('503', asked);
    try {
      const challenge = await started({ multiaddrs: [multiaddrOf(busy.port)] }, casEnv());
      assert.equal(challenge.T.process.exitCode, 1);
      assert.deepEqual(asked, ['503']);
      assert.deepEqual(objectNames(challenge.store), ['.env']);
    } finally {
      busy.close();
    }
  });

  test('a debug-signed CAS is refused whatever the network type: status 0, nothing written, no endpoint asked', async () => {
    for (const networkType of ['testnet_cas', 'testnet']) {
      const chain = { multiaddrs: [] };
      const mods = freshModules();
      const store = memStore(mods, { '.env': ORDER_ENV });
      const T = template({ store, chain, env: casEnv({ debug: true }), rendered: { ...RENDERED, __ETNY_NETWORK_TYPE__: networkType } });
      const { lines } = await logged(() => T.main());
      assert.equal(T.process.exitCode, undefined, networkType);
      assert.ok(lines.includes('CAS ATTESTATION INVALID: CAS enclave runs in SGX DEBUG mode'), networkType);
      assert.deepEqual(chain.calls, ['isValidator', 'validators'], networkType);
      assert.deepEqual(objectNames(store), ['.env'], networkType);
    }
  });

  test('once the CAS check has ended, process.env holds none of ECAS_CAS_QUOTE, ECAS_ATTEST_SESSION and ECAS_ENCLAVE_NONCE: after an answer, a refusing answer, no answer and a build that bakes no ValidatorRegistry', async () => {
    const NAMES = ['ECAS_CAS_QUOTE', 'ECAS_ATTEST_SESSION', 'ECAS_ENCLAVE_NONCE'];
    const asked = [];
    const good = await casServer('good', asked);
    try {
      const ends = [
        ['an answer', { multiaddrs: [multiaddrOf(good.port)] }, RENDERED, null],
        ['a refusing answer', { multiaddrs: [], active: false }, RENDERED, 'CasRefused'],
        ['no answer', { failing: ['isValidator'], multiaddrs: [] }, RENDERED, 'CasUnanswered'],
        ['no ValidatorRegistry', { multiaddrs: [] }, { ...RENDERED, __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '' }, null],
      ];
      for (const [what, chain, rendered, refusal] of ends) {
        const T = template({ store: memStore(freshModules()), chain, env: casEnv(), rendered });
        const app = new T.EtnySecureLock(null);
        app.wait = async () => {};
        for (const name of NAMES) assert.ok(name in T.process.env, `${what}: ${name} injected`);
        const { value } = await logged(() => app.create().then(() => null, (e) => e));
        assert.equal(value === null ? null : value.name, refusal, what);
        assert.deepEqual(NAMES.filter((name) => name in T.process.env), [], what);
      }
      assert.deepEqual(asked, ['good']);
    } finally {
      good.close();
    }
  });

  test('a program run after the CAS check finds none of its three variables in process.env', async () => {
    const NAMES = ['ECAS_CAS_QUOTE', 'ECAS_ATTEST_SESSION', 'ECAS_ENCLAVE_NONCE'];
    const asked = [];
    const good = await casServer('good', asked);
    const kept = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
    Object.assign(process.env, casEnv());
    try {
      // The template's process is this one: its program shares the environment.
      const T = template({ store: memStore(freshModules()), chain: { multiaddrs: [multiaddrOf(good.port)] }, processEnv: process.env });
      const app = new T.EtnySecureLock(null);
      app.wait = async () => {};
      await logged(() => app.create());
      const exec = require(path.join(SRC, 'etny_exec.js'));
      const [code, text] = await exec.executeTask(`JSON.stringify(${JSON.stringify(NAMES)}.filter((name) => name in process.env))`, '');
      assert.equal(code, 0, text);
      assert.equal(JSON.parse(text).data, '[]');
    } finally {
      good.close();
      for (const [name, value] of Object.entries(kept)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test('every refusing answer ends with status 0 before the order is read, nothing written: no quote, no active validator, another measurement, another environment', async () => {
    for (const [what, env, chain] of [
      ['no quote', {}, {}],
      ['no active validator', casEnv(), { active: false }],
      ['another measurement', casEnv(), { mr: 'e2'.repeat(32) }],
      ['another environment', { ...casEnv(), ECAS_ENCLAVE_NONCE: 'ce'.repeat(16) }, {}],
    ]) {
      const { T, store, lines } = await started({ multiaddrs: [], ...chain }, env);
      assert.equal(T.process.exitCode, undefined, what);
      assert.ok(lines.some((l) => l.startsWith('CAS ATTESTATION INVALID: ')), what);
      assert.ok(!T.chain.calls.includes('_getOrder'), what);
      assert.deepEqual(objectNames(store), ['.env'], what);
    }
  });
});

// ------------------------------------------------------------- the key files and the harvest

// fs recording each call of its methods by name and path, the real fs's
// otherwise.
function recordingFs(calls) {
  return new Proxy(fs, {
    get(target, name) {
      const value = target[name];
      if (typeof value !== 'function') return value;
      return (...args) => {
        calls.push([name, typeof args[0] === 'string' ? args[0] : null]);
        return value.apply(target, args);
      };
    },
  });
}

test.describe('the key files and the harvest', { skip }, () => {
  const images = keySet && keySet.vectors.images;

  test('on a CAS-provisioned build key.pem and SUITE2_KEY are read once, first, and emptied at once in every mode; neither is read after, the key and the seed held in memory', async (t) => {
    // A start that keeps saved state: the identity key is read.
    stateRegistryNamed(t, '0x00000000000000000000000000000000000000e5');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-key-files-'));
    const files = { key: path.join(dir, 'key.pem'), seed: path.join(dir, 'SUITE2_KEY'), cert: path.join(dir, 'cert.pem') };
    const { privateKeyPem } = p384KeyPair();
    const CERT_PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
    try {
      for (const mode of [undefined, 'PUBLIC_KEY', 'PRODUCTION', 'TEST', 'LOCAL_TEST']) {
        fs.writeFileSync(files.key, privateKeyPem);
        fs.writeFileSync(files.seed, images.securelock.seed.slice(2));
        fs.writeFileSync(files.cert, CERT_PEM);
        const calls = [];
        const mods = freshModules();
        const store = memStore(mods, { '.env': ORDER_ENV });
        const env = mode ? { ETNY_MODE: mode } : {};
        const T = template({ store, env, fsStandIn: recordingFs(calls) });
        const proto = T.EtnySecureLock.prototype;
        const set = proto.setInitializers;
        proto.setInitializers = function () {
          set.call(this);
          this.key_file = files.key;
          this.suite2_seed_file = files.seed;
          this.cert_file = files.cert;
        };
        const { lines } = await logged(() => T.main());
        const app = T.app();
        const what = String(mode);
        assert.equal(fs.readFileSync(files.key, 'utf8'), '', `${what}: key.pem emptied`);
        assert.equal(fs.readFileSync(files.seed, 'utf8'), '', `${what}: SUITE2_KEY emptied`);
        assert.equal(fs.readFileSync(files.cert, 'utf8'), CERT_PEM, `${what}: cert.pem as it was`);
        assert.equal(app.identity_private_key_pem, privateKeyPem, what);
        assert.ok(app.suite2_seed.equals(hex(images.securelock.seed)), what);
        // Before anything else the main block reads them, each once.
        assert.deepEqual(calls.slice(0, 4), [['readFileSync', files.key], ['truncateSync', files.key], ['readFileSync', files.cert], ['readFileSync', files.seed]], what);
        assert.equal(calls[4][0], 'truncateSync', what);
        assert.ok(lines.indexOf('PUBLIC_KEY:') < lines.indexOf('Getting .env if exists...'), what);
        assert.ok(lines.some((l) => /^ESR_WALLET_ADDRESS: 0x[0-9a-fA-F]{40}$/.test(l)), what);
        assert.equal(store._store.get(`${BUCKET}/cert.pem`).toString(), CERT_PEM, `${what}: cert.pem put from memory`);
        // The run ends at the CAS check (no quote) or after the harvest's put.
        app.configureStateRegistry();
        app.emitEsrWalletAddress();
        const reads = (file) => calls.filter(([name, at]) => at === file && name !== 'truncateSync').length;
        assert.deepEqual([reads(files.key), reads(files.seed)], [1, 1], `${what}: read once`);
        assert.equal(T.process.exitCode, undefined, what);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // main() of the template on a CAS-provisioned build whose key files are
  // `files`, over a store holding the order's .env whose every call is
  // recorded, with the fs `fsStandIn`: its lines, its app, its process and
  // the store's calls.
  async function withKeyFiles(files, fsStandIn) {
    const mods = freshModules();
    const store = memStore(mods, { '.env': ORDER_ENV });
    const storeCalls = [];
    for (const method of ['getFileContentBytes', 'putFileContent', 'isObjectInBucket']) {
      const real = store[method].bind(store);
      store[method] = async (...args) => { storeCalls.push([method, args[1]]); return real(...args); };
    }
    const T = template({ store, fsStandIn });
    const proto = T.EtnySecureLock.prototype;
    const set = proto.setInitializers;
    proto.setInitializers = function () {
      set.call(this);
      this.key_file = files.key;
      this.suite2_seed_file = files.seed;
      this.cert_file = files.cert;
    };
    const { lines } = await logged(() => T.main());
    return { T, lines, app: T.app(), storeCalls };
  }

  // Key files in a directory of the test's own, written unless `absent`
  // names them.
  function keyFiles(t, privateKeyPem, absent = []) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-key-files-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const files = { key: path.join(dir, 'key.pem'), seed: path.join(dir, 'SUITE2_KEY'), cert: path.join(dir, 'cert.pem') };
    if (!absent.includes('key')) fs.writeFileSync(files.key, privateKeyPem);
    if (!absent.includes('seed')) fs.writeFileSync(files.seed, images.securelock.seed.slice(2));
    fs.writeFileSync(files.cert, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
    return files;
  }

  test('on a start that names no state registry a build its CAS provisions empties the identity key\'s file unread: neither the securelock, nor a module of src/, nor the state module holds the key, and no ESR wallet is printed', async (t) => {
    stateRegistryNamed(t, undefined);
    const { privateKeyPem } = p384KeyPair();
    const files = keyFiles(t, privateKeyPem);
    const calls = [];
    const { T, lines, app } = await withKeyFiles(files, recordingFs(calls));
    assert.equal(fs.readFileSync(files.key, 'utf8'), '');
    assert.deepEqual(calls.filter(([, at]) => at === files.key), [['truncateSync', files.key]]);
    assert.equal(fs.readFileSync(files.seed, 'utf8'), '', 'SUITE2_KEY read and emptied');
    assert.ok(app.suite2_seed !== null && app.cert_pem !== null);
    assert.equal(app.identity_private_key_pem, null);
    assert.deepEqual(textHeld({ app, modules: srcModules() }, privateKeyPem), []);
    assert.equal(JSON.parse(T.mods.ecldState.envelopeText(0, 0, '', [], new Map())).esr.wallet, null);
    assert.ok(!lines.some((l) => l.startsWith('ESR_WALLET_ADDRESS:') || l.startsWith('ESR_WALLET_ERROR:')));
    assert.ok(lines.includes('PUBLIC_KEY:'));
  });

  test('a present and empty ESR_CONTRACT_ADDRESS is a start without saved state whose key file is emptied unread, and its program still ends under 32', async (t) => {
    stateRegistryNamed(t, '');
    const { privateKeyPem } = p384KeyPair();
    const files = keyFiles(t, privateKeyPem);
    const calls = [];
    const { app } = await withKeyFiles(files, recordingFs(calls));
    assert.equal(fs.readFileSync(files.key, 'utf8'), '');
    assert.deepEqual(calls.filter(([, at]) => at === files.key), [['truncateSync', files.key]]);
    assert.equal(app.identity_private_key_pem, null);
    const [code, text] = await require(path.join(SRC, 'etny_exec.js')).executeTask('"a script"', '');
    assert.equal(code, 32);
    assert.match(text, /^ENCLAVE CONFIG ERROR: required value\(s\) empty inside the enclave: ESR_CONTRACT_ADDRESS/);
  });

  test('a key file whose emptying fails ends the start, the identity key\'s and the seed\'s, with saved state and without: nothing read from the store and nothing put; a key file that is not there ends nothing', async (t) => {
    stateRegistryNamed(t, undefined);
    const { privateKeyPem } = p384KeyPair();
    for (const savedState of [true, false]) {
      for (const failing of ['key', 'seed']) {
        const what = `${failing}, saved state ${savedState}`;
        if (savedState) process.env.ESR_CONTRACT_ADDRESS = '0x00000000000000000000000000000000000000e5';
        else delete process.env.ESR_CONTRACT_ADDRESS;
        const files = keyFiles(t, privateKeyPem);
        const refusing = new Proxy(fs, {
          get(target, name) {
            if (name !== 'truncateSync') return target[name];
            return (file, ...rest) => {
              if (file === files[failing]) throw Object.assign(new Error(`EPERM: operation not permitted, open '${file}'`), { code: 'EPERM' });
              return target.truncateSync(file, ...rest);
            };
          },
        });
        const { T, lines, app, storeCalls } = await withKeyFiles(files, refusing);
        assert.deepEqual(storeCalls, [], what);
        assert.ok(lines.includes('securelock failed: Error'), what);
        assert.ok(!lines.includes('PUBLIC_KEY:'), what);
        assert.equal(T.process.exitCode, undefined, what);
        assert.equal(app.suite2_seed, null, what);
        if (failing === 'key') assert.equal(app.identity_private_key_pem, null, what);
      }
      // Key files that are not there.
      const files = keyFiles(t, privateKeyPem, ['key', 'seed']);
      const { lines, storeCalls } = await withKeyFiles(files, fs);
      assert.ok(!lines.includes('securelock failed: Error'), `absent, saved state ${savedState}`);
      assert.ok(storeCalls.some(([method, name]) => method === 'getFileContentBytes' && name === '.env'), `absent, saved state ${savedState}`);
    }
  });

  test('on a CAS-provisioned build SUITE2_KEY is read as its bytes, with no encoding: the Buffer the read answered holds zeros once the seed is decoded, and the seed, its key and the harvest\'s line are key-set.json\'s', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-seed-bytes-'));
    const files = { key: path.join(dir, 'key.pem'), seed: path.join(dir, 'SUITE2_KEY'), cert: path.join(dir, 'cert.pem') };
    try {
      fs.writeFileSync(files.key, p384KeyPair().privateKeyPem);
      fs.writeFileSync(files.seed, images.securelock.seed.slice(2));
      fs.writeFileSync(files.cert, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n');
      const reads = [];
      const fsStandIn = new Proxy(fs, {
        get(target, name) {
          if (name !== 'readFileSync') return target[name];
          return (...args) => {
            const content = target.readFileSync(...args);
            reads.push({ file: args[0], options: args[1], content });
            return content;
          };
        },
      });
      const T = template({ store: memStore(freshModules(), { '.env': ORDER_ENV }), fsStandIn });
      const proto = T.EtnySecureLock.prototype;
      const set = proto.setInitializers;
      proto.setInitializers = function () {
        set.call(this);
        this.key_file = files.key;
        this.suite2_seed_file = files.seed;
        this.cert_file = files.cert;
      };
      const { lines } = await logged(() => T.main());
      const app = T.app();
      const seedReads = reads.filter((r) => r.file === files.seed);
      assert.equal(seedReads.length, 1);
      assert.equal(seedReads[0].options, undefined, 'the read names no encoding');
      assert.ok(Buffer.isBuffer(seedReads[0].content), 'the read answers bytes');
      assert.equal(seedReads[0].content.length, 64);
      assert.ok(seedReads[0].content.every((byte) => byte === 0), 'the bytes read hold zeros');
      assert.equal(fs.readFileSync(files.seed).length, 0, 'SUITE2_KEY emptied');
      // The run ends at the CAS check (no quote), before the hand-over: the
      // seed is held.
      assert.ok(app.suite2_seed.equals(hex(images.securelock.seed)));
      assert.ok(app.suite2_public_key.equals(hex(images.securelock.publicKey)));
      assert.equal(lines.filter((l) => l.startsWith('SUITE2_KEY:')).join('\n'), images.securelock.harvestLine);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // The template on a self-signing testnet build (no ValidatorRegistry): the
  // certificate and key of self_sign's stand-in, the seed of the module's
  // stand-in.
  function selfSigning(store, calls) {
    const { privateKeyPem } = p384KeyPair();
    const certPem = '-----BEGIN CERTIFICATE-----\nMIIBself\n-----END CERTIFICATE-----\n';
    return template({
      store,
      rendered: { ...RENDERED, __ETNY_NETWORK_TYPE__: 'testnet', __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '' },
      fsStandIn: recordingFs(calls),
      more: {
        './self_sign': { generateCertFromMrEnclave: () => ({ privateKeyPem, certPem, mrEnclaveHex: 'aa'.repeat(32) }) },
        './sgx_report': { deriveSuite2Seed: () => images.securelock.seed.slice(2) },
      },
    });
  }

  test('the harvest with no store: the certificate, the suite-2 line and the ESR wallet\'s address printed before the .env is read; a store whose host the resolver does not know ends the start with status 0, nothing written', async (t) => {
    stateRegistryNamed(t, '0x00000000000000000000000000000000000000e5');
    const lookup = storeError('getaddrinfo ENOTFOUND etny-swift-stream', 'ENOTFOUND');
    let reads = 0;
    const store = {
      async getFileContentBytes() { reads += 1; throw Object.assign(new Error('store getFileContentBytes: no-answer (ENOTFOUND)', { cause: lookup }), { name: 'StoreError' }); },
      async putFileContent() { throw new Error('nothing is put'); },
      async isObjectInBucket() { throw new Error('nothing is checked'); },
    };
    const T = selfSigning(store, []);
    const { lines } = await logged(() => T.main());
    assert.equal(T.process.exitCode, undefined);
    assert.equal(reads, 1);
    const at = (pred) => { const i = lines.findIndex(pred); assert.ok(i >= 0); return i; };
    const harvest = [at((l) => l === 'PUBLIC_KEY:'), at((l) => l.startsWith('-----BEGIN CERTIFICATE-----')), at((l) => /^SUITE2_KEY:0051:[0-9a-f]{3330}$/.test(l)), at((l) => /^ESR_WALLET_ADDRESS: 0x/.test(l))];
    assert.deepEqual(harvest, [...harvest].sort((a, b) => a - b));
    assert.equal(lines[at((l) => /^SUITE2_KEY:/.test(l))], images.securelock.harvestLine);
    assert.ok(harvest[3] < at((l) => l === 'Getting .env if exists...'));
    assert.ok(lines.includes('No store on this network: the start ends with the certificate printed'));
    assert.ok(lines.includes('Failed reading .env file.'));
  });

  test('every other failure of the .env\'s read is made again a second later; a store that answers no .env ends the start with status 0', async () => {
    let reads = 0;
    const waits = [];
    const store = {
      async getFileContentBytes() {
        reads += 1;
        if (reads <= 2) throw storeError('socket hang up', reads === 1 ? 'ECONNRESET' : 'AccessDenied', reads === 1 ? 'StoreError' : 'S3Error');
        throw storeError('The specified key does not exist.', 'NoSuchKey', 'StoreError');
      },
    };
    const T = selfSigning(store, []);
    T.EtnySecureLock.prototype.wait = async (ms) => { waits.push(ms); };
    const { lines } = await logged(() => T.main());
    assert.deepEqual([reads, waits], [3, [1000, 1000]]);
    assert.equal(T.process.exitCode, undefined);
    assert.ok(lines.includes('Failed reading .env file.'));
  });

  test('a build its CAS provisions is one that bakes a ValidatorRegistry, whatever its network type; no line of the securelock\'s sources names a mainnet', () => {
    for (const [networkType, registry, provisioned] of [
      ['testnet_cas', VALIDATOR_REGISTRY, true], ['testnet', VALIDATOR_REGISTRY, true],
      ['testnet_cas', '', false], ['testnet', '', false], ['mainnet', '', false],
    ]) {
      const T = template({ store: memStore(freshModules()), rendered: { ...RENDERED, __ETNY_NETWORK_TYPE__: networkType, __ETNY_VALIDATOR_REGISTRY_ADDRESS__: registry } });
      assert.equal(new T.EtnySecureLock(null).casProvisioned(), provisioned, `${networkType} ${registry}`);
    }
    for (const name of fs.readdirSync(SRC).filter((n) => /\.(js|tmpl)$/.test(n))) {
      assert.doesNotMatch(fs.readFileSync(path.join(SRC, name), 'utf8'), /mainnet/i, name);
    }
  });

  test('the ESR wallet\'s address is followed by the warning that the wallet is reproducible on a self-signing build alone, in the Python SDK\'s sentence', async (t) => {
    stateRegistryNamed(t, '0x00000000000000000000000000000000000000e5');
    const esrWallet = require(path.join(SRC, 'esr_wallet.js'));
    assert.equal(esrWallet.INSECURE_IDENTITY_WARNING, '[TESTNET-INSECURE] This network runs the enclave on SGX but WITHOUT attestation, so the '
      + 'ESR wallet\'s keypair — though generated inside the enclave — is reproducible by anyone who rebuilds the image (its derivation '
      + 'input, MR_ENCLAVE, is public and nothing verifies the enclave). Treat the wallet as disposable and do not fund it with real value.');
    assert.ok(!('isSecretIdentity' in esrWallet));
    for (const [registry, warned] of [[VALIDATOR_REGISTRY, false], ['', true]]) {
      const T = template({ store: memStore(freshModules()), rendered: { ...RENDERED, __ETNY_VALIDATOR_REGISTRY_ADDRESS__: registry } });
      const app = new T.EtnySecureLock(null);
      app.identity_private_key_pem = p384KeyPair().privateKeyPem;
      const { lines } = await logged(() => app.emitEsrWalletAddress());
      assert.match(lines[0], /^ESR_WALLET_ADDRESS: 0x[0-9a-fA-F]{40}$/);
      assert.deepEqual(lines.slice(1), warned ? [esrWallet.INSECURE_IDENTITY_WARNING] : [], registry);
    }
  });

  test('the entry writes no file: two starts of a self-signing build, the second meets no file the first wrote; the certificate is put from memory', async () => {
    for (let start = 1; start <= 2; start += 1) {
      const calls = [];
      const mods = freshModules();
      const store = memStore(mods, { '.env': `ETNY_MODE_LINE=x\n${ORDER_ENV}` });
      const T = selfSigning(store, calls);
      T.process.env.ETNY_MODE = 'PUBLIC_KEY';
      await logged(() => T.main());
      assert.deepEqual(calls, [], `start ${start}: no call of fs`);
      assert.match(store._store.get(`${BUCKET}/cert.pem`).toString(), /^-----BEGIN CERTIFICATE-----\nMIIBself/);
      assert.equal(T.process.exitCode, undefined);
    }
  });
});

// ------------------------------------------------------------- every call made again, and the exit statuses

test.describe('the run\'s calls and its exit statuses', { skip }, () => {
  const v = handover && handover.vectors;
  const images = keySet && keySet.vectors.images;
  const PAYLOAD = 'ecld.result("ran " + ecld.input)';
  const INPUT = 'the input';
  // task.securelock's plaintext of handover.json's vectors.task: the order,
  // the challenge, the caller, the declared counts and the request digest
  // key of proof-tags.json vectors.requestDigestKey, under which the order's
  // checksums are made.
  const TASK_TEXT = () => v.task.plaintext;
  const vectorKey = () => hex(proofTags.vectors.requestDigestKey.key);

  // task.securelock sealed to the securelock's key of key-set.json.
  const taskEnvelope = (text = TASK_TEXT()) => s2.sealEnvelope({
    kind: s2.KIND_TASK, publicKey: hex(images.securelock.publicKey), keyVersion: 1, orderId: v.orderId, chainId: v.chainId, pox: v.pox,
    plaintext: Buffer.from(text, 'utf8'), randomness: hybrid_kem.freshRandomness(), mlkem: standin,
  }).envelope;

  // main() on a self-signing build over `store` (a MemSwift of the order's
  // .env and task.securelock), the order's facts `metadata` and the
  // trustedzone's key set `keySetAnswer`; the trustedzone's side stages the
  // clock, the payload and the input under the Kf of the ready object once
  // it is there, then each [object, text] of `forward`; `stageTrustedzone`
  // false stages nothing; `probeReplace` the further [from, to] of the
  // heartbeat's compiled source; `identity` the key pair the self-signing
  // derivation gives. The run's statuses, its lines, its app and its store.
  async function runOrder({ store, metadata = 'suite 2', keySetAnswer = 'pass', stageTrustedzone = true, task = taskEnvelope(), payload = PAYLOAD, input = INPUT, hooks = {}, probeReplace = [], forward = [], identity = p384KeyPair() } = {}) {
    const mods = freshModules();
    const swift = store || memStore(mods, { '.env': ORDER_ENV.replace('ETNY_ORDER_ID=7', `ETNY_ORDER_ID=${v.orderId}`) });
    if (task) swift._store.set(`${BUCKET}/${s2.TASK_OBJECT}`, Buffer.from(task));
    const tzPublic = hex(images.trustedzone.publicKey);
    const T = template({
      store: swift,
      rendered: { ...RENDERED, __ETNY_NETWORK_TYPE__: 'testnet', __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '', __ETNY_SMART_CONTRACT_ADDRESS__: v.pox, __ETNY_CHAIN_ID__: String(v.chainId) },
      more: {
        './self_sign': { generateCertFromMrEnclave: () => ({ privateKeyPem: identity.privateKeyPem, certPem: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n', mrEnclaveHex: 'aa'.repeat(32) }) },
        './sgx_report': { deriveSuite2Seed: () => images.securelock.seed.slice(2) },
        // The heartbeat with no idle tail: the tests end at once.
        './securelock_probe': compiledModule('securelock_probe.js', { replace: [[`const IDLE_TAIL_SECONDS = ${timesFigure('idleTailSeconds')};`, 'const IDLE_TAIL_SECONDS = 0;'], ...probeReplace] }),
        './trustedzone_key_set': { trustedzoneKeySet: async (args) => {
          // The views are read through the template's own answer.
          assert.equal(typeof args.view, 'function');
          return keySetAnswer === 'pass' ? { hash: 'QmTz', value: hex(images.trustedzone.value), keyVersion: 1, publicKey: tzPublic, refusal: null }
            : { hash: 'QmTz', value: Buffer.alloc(0), keyVersion: null, publicKey: null, refusal: keySetAnswer };
        } },
      },
    });
    const proto = T.EtnySecureLock.prototype;
    proto.wait = async () => { await new Promise((r) => setImmediate(r)); };
    proto.loadOrderMetadata = async function () {
      if (metadata !== 'suite 2') throw new Error('Invalid payload metadata type');
      this._metadata = {
        image_metadata: `v3:QmSecurelock:${TZ_NAME}`,
        payload_metadata_obj: { has_checksum: true, checksum: requestDigest(vectorKey(), 'payload', payload) },
        input_metadata_obj: { has_checksum: true, checksum: requestDigest(vectorKey(), 'input', input), ipfs_hash: 'QmInput' },
      };
    };
    for (const [name, fn] of Object.entries(hooks)) proto[name] = fn(proto[name]);
    // The trustedzone's side: once the ready object is there, its Kf and Kb.
    const keys = {};
    const putReady = swift.putFileContent.bind(swift);
    swift.putFileContent = async (bucket, name, prefix, data) => {
      await putReady(bucket, name, prefix, data);
      if (name === s2.READY_OBJECT && stageTrustedzone) {
        const opened = s2.openEnvelope(Buffer.from(data), {
          kind: s2.KIND_READY, orderId: v.orderId, seed: hex(images.trustedzone.seed), chainId: v.chainId, pox: v.pox,
          psk: s2.pskOf(s2.openEnvelope(Buffer.from(task), { kind: s2.KIND_TASK, orderId: v.orderId, seed: hex(images.securelock.seed), chainId: v.chainId, pox: v.pox, mlkem: standin }).context),
          pskId: s2.pskIdOf(Buffer.from(task)), mlkem: standin,
        });
        Object.assign(keys, s2.directionKeysOf(opened.context));
        let counter = 0;
        for (const [object, text] of [[s2.CLOCK_OBJECT, clockText(v.orderId)], ['payload.etny.securelock', payload], ['input.txt.securelock', input], ...forward]) {
          swift._store.set(`${BUCKET}/${object}`, s2.sealObject({ key: keys.kf, direction: s2.FORWARD, name: object, counter, plaintext: Buffer.from(text, 'utf8') }));
          counter += 1;
        }
      }
    };
    const { lines } = await logged(() => T.main());
    const app = T.app();
    const back = (name) => {
      const bytes = swift._store.get(`${BUCKET}/${name}`);
      return bytes === undefined ? null : s2.readObject(bytes, { key: keys.kb, direction: s2.BACK, name, last: null });
    };
    return { T, lines, app, swift, back, identity, names: () => objectNames(swift) };
  }

  // The wallet the state module of the template's last run signs with; null
  // where it holds no identity key.
  const stateWallet = () => JSON.parse(require(path.join(SRC, 'ecld_state.js')).envelopeText(0, 0, '', [], new Map())).esr.wallet;

  test('on a start that names a state registry a script ends 5 after the mark: run.started is the first back object, the result\'s code 5 over the text, the state module configured, nothing of the script run', async (t) => {
    stateRegistryNamed(t, '0x00000000000000000000000000000000000000e5');
    const identity = p384KeyPair();
    const r = await runOrder({ identity, payload: 'globalThis.ecldTestTrace = 1; ecld.result("ran " + ecld.input)' });
    assert.equal(globalThis.ecldTestTrace, undefined);
    const backObjects = r.names().filter((n) => ['run.started.securelock', 'result.txt.securelock', 'result_code.txt.securelock'].includes(n));
    assert.deepEqual(backObjects, ['run.started.securelock', 'result.txt.securelock', 'result_code.txt.securelock']);
    assert.equal(r.back('run.started.securelock').plaintext.toString(), clockText(v.orderId));
    assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '5');
    assert.equal(r.back('result.txt.securelock').plaintext.toString(), 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments');
    assert.equal(stateWallet(), require(path.join(SRC, 'esr_wallet.js')).deriveWalletAddress(identity.privateKeyPem).toLowerCase());
  });

  test('the key\'s holding, the state module\'s configuration and the form follow the start\'s first answer: a variable set after it and one taken away after it change none of the three; a value that is no address enforces the form, no state module configured and no key in the securelock; no file of src/ but etny_exec.js names the variable', async (t) => {
    const REGISTRY = '0x00000000000000000000000000000000000000e5';
    stateRegistryNamed(t, undefined);
    const after = (value) => ({
      holdKeys: (run) => function () {
        run.call(this);
        if (value === undefined) delete process.env.ESR_CONTRACT_ADDRESS;
        else process.env.ESR_CONTRACT_ADDRESS = value;
      },
    });
    let held = null;
    const watched = (hooks) => ({
      ...hooks,
      execute: (run) => async function () { held = this.identity_private_key_pem; return run.call(this); },
    });
    // Set after the first ask: no saved state.
    const identity = p384KeyPair();
    const set = await runOrder({ identity, payload: PAYLOAD, hooks: watched(after(REGISTRY)) });
    assert.equal(set.back('result_code.txt.securelock').plaintext.toString(), '0', 'the script runs');
    assert.equal(held, null, 'no key held');
    assert.equal(stateWallet(), null, 'no state module configured');
    // Taken away after the first ask: saved state.
    process.env.ESR_CONTRACT_ADDRESS = REGISTRY;
    const taken = await runOrder({ identity, payload: PAYLOAD, hooks: watched(after(undefined)) });
    assert.equal(taken.back('result_code.txt.securelock').plaintext.toString(), '5', 'the form enforced');
    assert.equal(held, identity.privateKeyPem, 'the key held to the state module');
    assert.equal(stateWallet(), require(path.join(SRC, 'esr_wallet.js')).deriveWalletAddress(identity.privateKeyPem).toLowerCase());
    // A value that is no address.
    process.env.ESR_CONTRACT_ADDRESS = 'no address';
    let afterConfigure = 'unread';
    const noAddress = await runOrder({
      identity,
      payload: PAYLOAD,
      hooks: { configureStateRegistry: (run) => function () { run.call(this); afterConfigure = this.identity_private_key_pem; } },
    });
    assert.equal(noAddress.back('result_code.txt.securelock').plaintext.toString(), '5', 'the form enforced');
    assert.equal(afterConfigure, null, 'no key in the securelock');
    assert.equal(stateWallet(), null, 'no state module configured');
    assert.ok(noAddress.lines.includes('ESR_STATE_ERROR: could not configure StateRegistry: Error'));
    // The one reader of the variable.
    const readers = fs.readdirSync(SRC).filter((name) => /\.(js|tmpl)$/.test(name) && fs.readFileSync(path.join(SRC, name), 'utf8').includes('ESR_CONTRACT_ADDRESS'));
    assert.deepEqual(readers, ['etny_exec.js']);
  });

  test('on a self-signing start that names no state registry the derivation\'s key is held by nothing: at the program\'s first line neither the securelock, nor a module of src/, nor the state module holds it, and no ESR wallet is printed', async (t) => {
    stateRegistryNamed(t, undefined);
    let running = null;
    const found = [];
    const identity = p384KeyPair();
    globalThis.ecldTestSeek = () => {
      const ecldState = require(path.join(SRC, 'ecld_state.js'));
      found.push('asked', ...textHeld({ app: running, modules: srcModules() }, identity.privateKeyPem));
      found.push(JSON.parse(ecldState.envelopeText(0, 0, '', [], new Map())).esr.wallet);
    };
    try {
      const r = await runOrder({
        identity,
        payload: 'ecldTestSeek(); ecld.result("ran " + ecld.input)',
        hooks: { execute: (run) => async function () { running = this; return run.call(this); } },
      });
      assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '0');
      assert.ok(r.lines.includes('PUBLIC_KEY:'));
      assert.ok(!r.lines.some((l) => l.startsWith('ESR_WALLET_ADDRESS:')));
    } finally {
      delete globalThis.ecldTestSeek;
    }
    assert.deepEqual(found, ['asked', null]);
  });

  test('on a start that names a state registry the securelock holds no identity key once configureStateRegistry has answered, whatever configure answers, and the state module holds it; the harvest prints the ESR wallet\'s address', async (t) => {
    const REGISTRY = '0x00000000000000000000000000000000000000e5';
    stateRegistryNamed(t, REGISTRY);
    const identity = p384KeyPair();
    const address = require(path.join(SRC, 'esr_wallet.js')).deriveWalletAddress(identity.privateKeyPem);
    let seen = null;
    const r = await runOrder({
      identity,
      payload: 'taskCaller()',
      hooks: {
        configureStateRegistry: (run) => function () {
          const before = textHeld({ app: this }, identity.privateKeyPem);
          run.call(this);
          const ecldState = require(path.join(SRC, 'ecld_state.js'));
          seen = { before, after: textHeld({ app: this }, identity.privateKeyPem), wallet: JSON.parse(ecldState.envelopeText(0, 0, '', [], new Map())).esr.wallet };
        },
      },
    });
    assert.ok(r.lines.includes(`ESR_WALLET_ADDRESS: ${address}`));
    assert.deepEqual(seen.before, ['app.identity_private_key_pem']);
    assert.deepEqual(seen.after, []);
    assert.equal(seen.wallet, address.toLowerCase());
    // A state registry the state module refuses: the securelock has let go of the key all the same.
    process.env.ESR_CONTRACT_ADDRESS = 'no address';
    const T = template({ store: memStore(freshModules()) });
    const app = new T.EtnySecureLock(null);
    app.identity_private_key_pem = identity.privateKeyPem;
    const { lines } = await logged(() => app.configureStateRegistry());
    assert.deepEqual(lines, ['ESR_STATE_ERROR: could not configure StateRegistry: Error']);
    assert.equal(app.identity_private_key_pem, null);
  });

  test('a plain task over a store that answers no call of the run before its third attempt: every read, presence check and put made again, each back object\'s bytes the same at every put', async () => {
    const mods = freshModules();
    const swift = memStore(mods, { '.env': ORDER_ENV.replace('ETNY_ORDER_ID=7', `ETNY_ORDER_ID=${v.orderId}`) });
    const attempts = new Map();
    const puts = new Map();
    const flaky = (method, fn) => async (bucket, name, ...rest) => {
      const key = `${method} ${name}`;
      const n = (attempts.get(key) || 0) + 1;
      attempts.set(key, n);
      if (method === 'put') puts.set(name, [...(puts.get(name) || []), Buffer.from(rest[1])]);
      if (n <= 2) throw n === 1 ? storeError('socket hang up', 'ECONNRESET', 'StoreError') : storeError('Access Denied.', 'AccessDenied', 'S3Error');
      return fn(bucket, name, ...rest);
    };
    swift.getFileContentBytes = flaky('read', swift.getFileContentBytes.bind(swift));
    swift.isObjectInBucket = flaky('present', swift.isObjectInBucket.bind(swift));
    swift.putFileContent = flaky('put', swift.putFileContent.bind(swift));
    const r = await runOrder({ store: swift });
    assert.equal(r.T.process.exitCode, undefined);
    for (const call of ['read .env', 'put cert.pem', `present ${s2.TASK_OBJECT}`, `read ${s2.TASK_OBJECT}`, `put ${s2.READY_OBJECT}`,
      'present payload.etny.securelock', 'present input.txt.securelock', 'read payload.etny.securelock', 'read input.txt.securelock',
      `read ${s2.CLOCK_OBJECT}`, `put ${s2.STARTED_OBJECT}`, 'put result.txt.securelock', 'put result_code.txt.securelock']) {
      assert.equal(attempts.get(call), 3, call);
    }
    for (const name of [s2.READY_OBJECT, s2.STARTED_OBJECT, 'result.txt.securelock', 'result_code.txt.securelock', 'cert.pem']) {
      const sent = puts.get(name);
      assert.equal(sent.length, 3, name);
      assert.ok(sent.every((bytes) => bytes.equals(sent[0])), `${name}: the same bytes at each put`);
    }
    assert.deepEqual([r.back(s2.STARTED_OBJECT).counter, r.back('result.txt.securelock').counter, r.back('result_code.txt.securelock').counter], [0n, 1n, 2n]);
    assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '0');
  });

  test('a plain task over a store that takes no beat: its program runs once the bound of its start\'s beat passed (compiled small), the failure logged, and the result follows', async () => {
    const mods = freshModules();
    const swift = memStore(mods, { '.env': ORDER_ENV.replace('ETNY_ORDER_ID=7', `ETNY_ORDER_ID=${v.orderId}`) });
    const put = swift.putFileContent.bind(swift);
    const held = [];
    let taken = false;
    const events = [];
    swift.putFileContent = async (bucket, name, prefix, data) => {
      if (name === 'securelock.heartbeat.securelock' && !taken) {
        return new Promise((resolve) => { held.push(() => resolve(put(bucket, name, prefix, data))); });
      }
      await put(bucket, name, prefix, data);
      if (name === 'result_code.txt.securelock') {
        // The beats are taken once the result is: the tail can end.
        events.push(`result, ${held.length} beat(s) unanswered`);
        taken = true;
        for (const release of held.splice(0)) release();
      }
      return undefined;
    };
    globalThis.ecldTestEvents = events;
    try {
      const payload = 'ecldTestEvents.push("program"); ecld.result("ran " + ecld.input)';
      const r = await runOrder({ store: swift, payload, probeReplace: [['const BUSY_BEAT_WAIT_MS = 5000;', 'const BUSY_BEAT_WAIT_MS = 50;']] });
      assert.equal(r.T.process.exitCode, undefined);
      assert.ok(r.lines.includes('heartbeat: the beat of the run\'s start was not answered within 0.05 s; the program starts'));
      assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '0');
      assert.equal(events[0], 'program');
      assert.match(events[1], /^result, [1-9]\d* beat\(s\) unanswered$/);
    } finally {
      delete globalThis.ecldTestEvents;
    }
  });

  test('a session through the template: every session.output.<n> taken before result.txt.securelock is put, result_code.txt.securelock the last back object', async () => {
    const mods = freshModules();
    const swift = memStore(mods, { '.env': ORDER_ENV.replace('ETNY_ORDER_ID=7', `ETNY_ORDER_ID=${v.orderId}`) });
    const put = swift.putFileContent.bind(swift);
    const order = [];
    swift.putFileContent = async (bucket, name, prefix, data) => {
      if (name === 'securelock.heartbeat.securelock') return put(bucket, name, prefix, data);
      order.push(`put ${name}`);
      // Each output is taken a while after its put began.
      if (/^session\.output\.\d+\.securelock$/.test(name)) await new Promise((r) => setTimeout(r, 20));
      await put(bucket, name, prefix, data);
      order.push(`taken ${name}`);
      return undefined;
    };
    const config = JSON.stringify({ order_id: v.orderId, close_after_seconds: 3600, max_messages: 256 });
    const r = await runOrder({
      store: swift,
      payload: 'ecld.onInput = (data) => "got " + data; "context"',
      forward: [['session.config.securelock', config], ['session.control.securelock', 'close'], ['session.input.0.securelock', 'a'], ['session.input.1.securelock', 'b']],
      hooks: { loadOrderMetadata: (load) => async function () { await load.call(this); this._metadata.session = true; } },
    });
    assert.equal(r.T.process.exitCode, undefined);
    const code = r.back('result_code.txt.securelock');
    assert.equal(code.plaintext.toString(), '0');
    assert.equal(JSON.parse(r.back('result.txt.securelock').plaintext.toString()).reason, 'CLOSED');
    const outputsTaken = order.filter((e) => /^taken session\.output\./.test(e));
    assert.deepEqual(outputsTaken, ['taken session.output.0.securelock', 'taken session.output.1.securelock']);
    const resultPut = order.indexOf('put result.txt.securelock');
    for (const taken of outputsTaken) assert.ok(order.indexOf(taken) < resultPut, `${taken} before the result's put`);
    assert.equal(order.at(-1), 'taken result_code.txt.securelock');
    assert.ok(order.indexOf('taken result.txt.securelock') < order.indexOf('put result_code.txt.securelock'));
  });

  test('a self-signing build takes the module\'s seed by the same road: the harvest\'s line printed, the seed let go once the hand-over opened task.securelock, and at the program\'s first line no value of the seed held by the securelock or by a module of src/', async () => {
    const secrets = seedSecrets(hex(images.securelock.seed), standin);
    let running = null;
    const found = [];
    globalThis.ecldTestSeek = () => { found.push('asked', ...secretsHeld({ app: running, modules: srcModules() }, secrets)); };
    try {
      const r = await runOrder({
        payload: 'ecldTestSeek(); ecld.result("ran " + ecld.input)',
        hooks: { execute: (run) => async function () { running = this; return run.call(this); } },
      });
      assert.equal(r.T.process.exitCode, undefined);
      assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '0');
      assert.equal(r.lines.filter((l) => l.startsWith('SUITE2_KEY:')).join('\n'), images.securelock.harvestLine);
      assert.equal(running, r.app);
      assert.equal(r.app.suite2_seed, null);
      assert.equal(r.app.suite2_public_key, null);
    } finally {
      delete globalThis.ecldTestSeek;
    }
    assert.deepEqual(found, ['asked']);
  });

  test('a wait for the payload and the input that rejects lets the request digest key go before its error leaves the run: the key\'s Buffer zeroed, the member null, the failure reported', async () => {
    let held = null;
    let leftWith = 'unread';
    const r = await runOrder({
      hooks: {
        answerHandover: (run) => async function () { const answer = await run.call(this); held = this.request_digest_key; return answer; },
        waitForPayloadAndInput: () => async function () { throw new Error('the store\'s presence check failed'); },
        execute: (run) => async function () { leftWith = 'executed'; return run.call(this); },
      },
    });
    assert.ok(Buffer.isBuffer(held) && held.length === 32, 'the hand-over held the key');
    assert.ok(held.every((byte) => byte === 0), 'the key\'s Buffer holds zeros');
    assert.equal(r.app.request_digest_key, null);
    assert.equal(leftWith, 'unread', 'the app\'s execute is not called');
    assert.ok(r.lines.includes('securelock failed: Error'));
    assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '1');
  });

  test('at a session\'s first run neither the securelock nor a module of src/ holds the request digest key, its digits or the plaintext of task.securelock', async () => {
    const digits = JSON.parse(v.task.plaintext).request_digest_key;
    const secrets = { requestDigestKey: vectorKey(), digits: Buffer.from(digits, 'latin1') };
    let running = null;
    const found = [];
    globalThis.ecldTestSeek = () => {
      const roots = { app: running, modules: srcModules() };
      found.push('asked', ...secretsHeld(roots, secrets), ...textHeld(roots, v.task.plaintext).map((at) => `${at}: the plaintext`));
    };
    const config = JSON.stringify({ order_id: v.orderId, close_after_seconds: 3600, max_messages: 256 });
    try {
      const r = await runOrder({
        payload: 'ecldTestSeek(); ecld.onInput = (data) => "got " + data; "context"',
        forward: [['session.config.securelock', config], ['session.control.securelock', 'close']],
        hooks: {
          loadOrderMetadata: (load) => async function () { await load.call(this); this._metadata.session = true; },
          execute: (run) => async function () { running = this; return run.call(this); },
        },
      });
      assert.equal(r.T.process.exitCode, undefined);
      assert.equal(r.back('result_code.txt.securelock').plaintext.toString(), '0');
      assert.equal(JSON.parse(r.back('result.txt.securelock').plaintext.toString()).reason, 'CLOSED');
    } finally {
      delete globalThis.ecldTestSeek;
    }
    assert.deepEqual(found, ['asked']);
  });

  test('each exit status with its end: 0 before the ready object with nothing written, 0 from it on after the result, the failure report and a transfer', async () => {
    const before = (r, what) => {
      assert.equal(r.T.process.exitCode, undefined, what);
      assert.deepEqual(r.names().filter((n) => n !== '.env' && n !== s2.TASK_OBJECT && n !== 'cert.pem'), [], `${what}: nothing written`);
    };
    // No .env, a refused one.
    const noEnv = await runOrder({ store: memStore(freshModules()) });
    before(noEnv, 'no .env');
    assert.ok(noEnv.lines.includes('Failed reading .env file.'));
    const refusedEnv = await runOrder({ store: memStore(freshModules(), { '.env': 'ETNY_ORDER_ID=x\n' }) });
    before(refusedEnv, 'a refused .env');
    // The request's strings refused, a key set that fails, task.securelock of
    // another order or that does not open, no task.securelock.
    before(await runOrder({ metadata: 'suite 1' }), 'strings refused');
    before(await runOrder({ keySetAnswer: 'K1' }), 'a key set that fails');
    before(await runOrder({ task: taskEnvelope(TASK_TEXT().replace(`"order_id":${v.orderId}`, `"order_id":${v.orderId + 1}`)) }), 'another order\'s task.securelock');
    const sealedElsewhere = Buffer.from(taskEnvelope());
    sealedElsewhere[sealedElsewhere.length - 1] ^= 1;
    before(await runOrder({ task: sealedElsewhere }), 'a task.securelock that does not open');
    // A result: status 0.
    const result = await runOrder();
    assert.equal(result.T.process.exitCode, undefined);
    assert.equal(result.back('result_code.txt.securelock').plaintext.toString(), '0');
    // A failure of its own after the ready object: the failure report, 0.
    const failing = await runOrder({ hooks: { execute: () => async function () { throw new Error('the store holds no payload.etny.securelock'); } } });
    assert.equal(failing.T.process.exitCode, undefined);
    assert.equal(failing.back('result_code.txt.securelock').plaintext.toString(), '1');
    assert.equal(failing.back('result.txt.securelock').plaintext.toString(), 'ENCLAVE ERROR: the store holds no payload.etny.securelock');
    // A transfer: no result, process.exit(0).
    const transferred = await runOrder({ hooks: { execute: () => async function () { this.transferred = true; return true; } } });
    assert.equal(transferred.T.process.exited, 0);
    assert.equal(transferred.back('result.txt.securelock'), null);
  });
});
