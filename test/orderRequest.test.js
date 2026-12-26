// The order's request on a PoX 2.0 network as the nodenithy securelock reads
// it (securelock.js.tmpl loadOrderMetadata, getDORequestMetadata,
// requestStrings; models.js): the order by _getOrder, then the DO request's
// four strings from the DORequestData log of that request in the block of
// getDORequestStamp's createdBlock (pox-smart-contract-litvm spec
// abi-selectors.json removed _getDORequestMetadata), the request's owner the
// order's. The PoX is a JSON-RPC stand-in on the loopback that answers by
// the release's ABI, abi/EthernityImplementationV2_2_0.json at
// SOURCE_COMMIT, read with `git show` from the checkout
// test/helpers/litvmCheckout.js finds (the file skips without one); that
// ABI holds no _getDORequestMetadata, and a call the stand-in does not know
// reverts. The template is compiled off SGX with the real ethers, its Web3
// provider the stand-in. The strings of suite 2 (reserved-prefixes.json
// suitePrefix) go through models.js's factories.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const Module = require('module');
const { ethers } = require('ethers');
const { litvmCheckout, notHeld, shownAt, specJson } = require('./helpers/litvmCheckout');
const { SRC, FIXED_START_EXEC_PATH, FIXED_START_MODULE, freshModules } = require('./helpers/securelock_app');

const RELEASE_ABI = 'abi/EthernityImplementationV2_2_0.json';
const checkout = litvmCheckout();
const releaseBytes = checkout === null ? null : shownAt(checkout, RELEASE_ABI);
const skip = releaseBytes === null ? notHeld() : false;
const release = releaseBytes === null ? null : JSON.parse(releaseBytes.toString('utf8'));
const models = require(path.join(SRC, 'models.js'));
const poxAbi = require(path.join(SRC, 'pox_abi.js'));

const POX = '0x00000000000000000000000000000000000000a1';
const OWNER = '0x5B38Da6a701c568545dCfcB03FcB875f56beddC4';
const NODE = '0xAb8483F64d9C6d1EcF9b849Ae677dD3315835cb2';
const DO_REQ = 12;
const CREATED_BLOCK = 30001100;
// Checksums of the request strings: 64 hex digits.
const SUM_A = 'aa11'.repeat(16);
const SUM_B = 'bb22'.repeat(16);
const STRINGS = ['v3:QmSecurelock:etny-suite-trustedzone:v3:sha256', `v4:QmPayload:${SUM_A}`, `v4s:QmInput:${SUM_B}`, NODE];
const OTHER = ['v3:QmOther:etny-other-trustedzone:v3:sha256', `v4:QmOtherPayload:${'cc33'.repeat(16)}`, `v4:QmOtherInput:${'dd44'.repeat(16)}`, NODE];
const hexOf = (n) => `0x${n.toString(16)}`;

// The release's PoX at POX over JSON-RPC: eth_blockNumber answers the
// first of `chain.heads` not yet answered, then its last; _getOrder answers
// `chain.order`, but reverts its first `chain.orderReverts` calls (an order
// the answering replica does not know); getDORequestStamp a stamp whose
// createdBlock is `chain.createdBlock`; eth_getLogs the DORequestData logs
// of `chain.logs` ({ doReq, block, strings }), or of `chain.later.logs` from
// the `chain.later.from`-th getLogs on, that the filter's address, topics
// and blocks match; any other call reverts. `calls` records each call's
// function name, arguments and block tag (the selector where the release's
// ABI names none) and each log filter.
async function startPox(chain) {
  const heads = [...(chain.heads || [CREATED_BLOCK + 10])];
  let orderReverts = chain.orderReverts || 0;
  let getLogs = 0;
  const iface = new ethers.utils.Interface(release);
  const event = iface.getEvent('DORequestData');
  const calls = [];
  const logOf = (log, index) => {
    const { data, topics } = iface.encodeEventLog(event, [log.doReq, ...log.strings]);
    return {
      address: POX, topics, data, removed: false,
      blockNumber: hexOf(log.block), blockHash: ethers.utils.hexZeroPad(hexOf(log.block), 32),
      transactionHash: ethers.utils.id(`log ${index}`), transactionIndex: '0x0', logIndex: hexOf(index),
    };
  };
  const matches = (log, filter) => {
    const block = Number(log.blockNumber);
    if (filter.address && filter.address.toLowerCase() !== POX) return false;
    if (filter.fromBlock !== undefined && block < Number(filter.fromBlock)) return false;
    if (filter.toBlock !== undefined && block > Number(filter.toBlock)) return false;
    return (filter.topics || []).every((topic, i) => topic === null || (Array.isArray(topic) ? topic.includes(log.topics[i]) : topic === log.topics[i]));
  };
  const answer = (call) => {
    switch (call.method) {
      case 'eth_chainId': return '0x7a69';
      case 'net_version': return '31337';
      case 'eth_blockNumber': return hexOf(heads.length > 1 ? heads.shift() : heads[0]);
      case 'eth_getLogs': {
        calls.push(['logs', call.params[0]]);
        getLogs += 1;
        const logs = chain.later && getLogs >= chain.later.from ? chain.later.logs : chain.logs;
        return logs.map(logOf).filter((log) => matches(log, call.params[0]));
      }
      case 'eth_call': {
        let tx = null;
        try {
          tx = iface.parseTransaction({ data: call.params[0].data });
        } catch (e) {
          calls.push(['call', call.params[0].data.slice(0, 10)]);
          throw new Error('execution reverted');
        }
        calls.push(['call', tx.name, tx.args.map(String), Number(call.params[1])]);
        if (tx.name === '_getOrder' && orderReverts > 0) {
          orderReverts -= 1;
          throw new Error('execution reverted: The order id does not exist');
        }
        if (tx.name === '_getOrder') return iface.encodeFunctionResult('_getOrder', chain.order);
        if (tx.name === 'getDORequestStamp') {
          return iface.encodeFunctionResult('getDORequestStamp', [2, 4, 10, 100, 3600, 1, 1765843200, chain.createdBlock, `0x${'00'.repeat(22)}`, 1]);
        }
        throw new Error('execution reverted');
      }
      default:
        throw new Error(`no ${call.method}`);
    }
  };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const one = (call) => {
        try {
          return { jsonrpc: '2.0', id: call.id, result: answer(call) };
        } catch (e) {
          return { jsonrpc: '2.0', id: call.id, error: { code: 3, message: e.message, data: '0x' } };
        }
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    names: () => calls.filter((c) => c[0] === 'call').map((c) => c[1]),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// The template's EtnySecureLock compiled off SGX with the real ethers, its
// PoX POX and its Web3 provider `url`, for order 7, its provider and
// contracts made (initWeb3).
function securelockOn(url) {
  freshModules();
  const rendered = {
    __ETNY_NETWORK_TYPE__: 'testnet',
    __ETNY_BUCKET__: 'etny-suite-v3',
    __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
    __ETNY_SMART_CONTRACT_ADDRESS__: POX,
    __ETNY_IMAGE_REGISTRY_ADDRESS__: '0x00000000000000000000000000000000000000b2',
    __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '',
    __ETNY_CHAIN_ID__: '31337',
    __ETNY_WEB3_PROVIDER__: url,
  };
  let source = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8').replace(/\r\n/g, '\n');
  for (const [token, value] of Object.entries(rendered)) source = source.split(token).join(value);
  source = `${source.slice(0, source.lastIndexOf('\n(async () => {\n    let failed = false;'))}\nmodule.exports = { EtnySecureLock };\n`;
  const standIns = {
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: FIXED_START_MODULE,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = { env: {}, execPath: FIXED_START_EXEC_PATH, on() {}, stdout: {}, stderr: {}, exit() {} };
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
    requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  const app = new compiled.exports.EtnySecureLock(null);
  app.order_id = 7n;
  app.initWeb3();
  // The pause between two attempts of a read, a second in the enclave.
  app.wait = async () => {};
  return app;
}

test.describe('the order\'s request on a PoX 2.0 network', { skip }, () => {
  const order = () => [OWNER, NODE, DO_REQ, 34, 1];

  test('pox_abi.js holds the release\'s getDORequestStamp and DORequestData as abi/EthernityImplementationV2_2_0.json gives them, its _getOrder, and no _getDORequestMetadata, which the release does not hold', () => {
    for (const name of ['getDORequestStamp', 'DORequestData']) {
      assert.deepEqual(poxAbi.find((e) => e.name === name), release.find((e) => e.name === name), name);
    }
    assert.equal(poxAbi.some((e) => e.name === '_getDORequestMetadata'), false);
    assert.equal(release.some((e) => e.name === '_getDORequestMetadata'), false);
    const ours = new ethers.utils.Interface(poxAbi);
    const theirs = new ethers.utils.Interface(release);
    assert.equal(ours.getFunction('_getOrder').format('full'), theirs.getFunction('_getOrder').format('full'));
  });

  test('a request of the release\'s form: _getOrder, getDORequestStamp, then the DORequestData log of the request in its stamp\'s block alone; the request\'s owner is the order\'s', async () => {
    const pox = await startPox({
      order: order(),
      createdBlock: CREATED_BLOCK,
      logs: [
        { doReq: DO_REQ - 1, block: CREATED_BLOCK, strings: OTHER },
        { doReq: DO_REQ, block: CREATED_BLOCK, strings: STRINGS },
        { doReq: DO_REQ, block: CREATED_BLOCK - 1, strings: OTHER },
        { doReq: DO_REQ, block: CREATED_BLOCK + 1, strings: OTHER },
      ],
    });
    try {
      const app = securelockOn(pox.url);
      await app.loadOrderMetadata();
      assert.deepEqual(pox.names(), ['_getOrder', 'getDORequestStamp']);
      assert.deepEqual(pox.calls[0][2], ['7']);
      assert.deepEqual(pox.calls[1][2], [String(DO_REQ)]);
      // Each read names the block the RPC numbers.
      assert.deepEqual([pox.calls[0][3], pox.calls[1][3]], [CREATED_BLOCK + 10, CREATED_BLOCK + 10]);
      const filter = pox.calls[2][1];
      assert.equal(filter.address.toLowerCase(), POX);
      assert.equal(Number(filter.fromBlock), CREATED_BLOCK);
      assert.equal(Number(filter.toBlock), CREATED_BLOCK);
      assert.deepEqual(filter.topics, [ethers.utils.id('DORequestData(uint256,string,string,string,string)'), ethers.utils.hexZeroPad(hexOf(DO_REQ), 32)]);
      const m = app._metadata;
      assert.equal(m.do_owner, OWNER);
      assert.equal(String(m.do_req_id), String(DO_REQ));
      assert.deepEqual([m.image_metadata, m.payload_metadata, m.input_metadata, m.node_address], STRINGS);
      assert.equal(app.trustedZoneName(), 'etny-suite-trustedzone');
      assert.deepEqual([m.payload_metadata_obj.ipfs_hash, m.payload_metadata_obj.checksum], ['QmPayload', SUM_A]);
      assert.deepEqual([m.input_metadata_obj.ipfs_hash, m.input_metadata_obj.checksum], ['QmInput', SUM_B]);
      assert.equal(m.session, true, 'a v4s: input string opens a session');
    } finally {
      await pox.close();
    }
  });

  test('a block that holds no DORequestData log of the request, or two, is no answer: the strings are read again until the block holds one, each attempt at a block not below the one the order was read at', async () => {
    const one = [{ doReq: DO_REQ, block: CREATED_BLOCK, strings: STRINGS }];
    for (const [what, logs] of [
      ['no log', [{ doReq: DO_REQ, block: CREATED_BLOCK - 1, strings: STRINGS }]],
      ['two logs', [{ doReq: DO_REQ, block: CREATED_BLOCK, strings: STRINGS }, { doReq: DO_REQ, block: CREATED_BLOCK, strings: OTHER }]],
    ]) {
      // The first answer is read at CREATED_BLOCK + 10; a replica behind
      // numbers CREATED_BLOCK + 4 at the next attempt, then the chain moves on.
      const heads = [CREATED_BLOCK + 10, CREATED_BLOCK + 4, CREATED_BLOCK + 4, CREATED_BLOCK + 12];
      const pox = await startPox({ order: order(), createdBlock: CREATED_BLOCK, logs, later: { from: 3, logs: one }, heads });
      try {
        const app = securelockOn(pox.url);
        await app.loadOrderMetadata();
        assert.deepEqual(pox.names(), ['_getOrder', 'getDORequestStamp', 'getDORequestStamp', 'getDORequestStamp'], what);
        assert.deepEqual(pox.calls.filter((c) => c[0] === 'call').map((c) => c[3]), [CREATED_BLOCK + 10, CREATED_BLOCK + 10, CREATED_BLOCK + 10, CREATED_BLOCK + 12], what);
        assert.deepEqual([app._metadata.image_metadata, app._metadata.payload_metadata, app._metadata.input_metadata, app._metadata.node_address], STRINGS, what);
      } finally {
        await pox.close();
      }
    }
  });

  test('a revert of _getOrder, an order the answering replica does not know, is no answer: the order is read again', async () => {
    const pox = await startPox({ order: order(), createdBlock: CREATED_BLOCK, orderReverts: 2, logs: [{ doReq: DO_REQ, block: CREATED_BLOCK, strings: STRINGS }] });
    try {
      const app = securelockOn(pox.url);
      await app.loadOrderMetadata();
      assert.deepEqual(pox.names(), ['_getOrder', '_getOrder', '_getOrder', 'getDORequestStamp']);
      assert.equal(app._metadata.do_owner, OWNER);
    } finally {
      await pox.close();
    }
  });

  test('strings the request\'s reading refuses are an answer: the read is not made again and the order is refused', async () => {
    const pox = await startPox({ order: order(), createdBlock: CREATED_BLOCK, logs: [{ doReq: DO_REQ, block: CREATED_BLOCK, strings: OTHER.map((s, i) => (i === 1 ? 'v1:QmPayload:cc33' : s)) }] });
    try {
      const app = securelockOn(pox.url);
      await assert.rejects(app.loadOrderMetadata(), /^Error: Invalid payload metadata type$/);
      assert.deepEqual(pox.names(), ['_getOrder', 'getDORequestStamp']);
      assert.equal(app._metadata, undefined);
    } finally {
      await pox.close();
    }
  });
});

test('the strings of suite 2: a payload and an input v4:<hash>:<checksum>, an input v4s: that opens a session; a checksum the whole third field of 64 hex digits, 0x before them or not, held lower-cased; every other text no checksum; every other form refused', () => {
  const take = (payload, input) => new models.DOReqMetadata([OWNER, STRINGS[0], payload, input, NODE], DO_REQ);
  const read = (meta) => [meta.version, meta.ipfs_hash, meta.checksum, meta.has_checksum];
  let m = take(`v4:QmPayload:${SUM_A}`, `v4:QmInput:${SUM_B}`);
  assert.deepEqual(read(m.payload_metadata_obj), ['v4', 'QmPayload', SUM_A, true]);
  assert.deepEqual(read(m.input_metadata_obj), ['v4', 'QmInput', SUM_B, true]);
  assert.equal(m.session, false);
  m = take(`v4:QmPayload:0x${SUM_A.toUpperCase()}`, `v4s:QmInput:${SUM_B.toUpperCase()}`);
  assert.deepEqual(read(m.payload_metadata_obj), ['v4', 'QmPayload', SUM_A, true]);
  assert.deepEqual(read(m.input_metadata_obj), ['v4s', 'QmInput', SUM_B, true]);
  assert.equal(m.session, true);
  for (const field of ['', '0', 'aa11', ` ${SUM_A}`, `${SUM_A} `, `0X${SUM_A}`, SUM_A.slice(1), `${SUM_A}a`, `${SUM_A.slice(1)}g`, `0x0x${SUM_A}`]) {
    const meta = take(`v4:QmPayload:${field}`, 'v4::').payload_metadata_obj;
    assert.deepEqual([meta.checksum, meta.has_checksum], [null, false], JSON.stringify(field));
  }
  assert.deepEqual(read(take('v4:QmPayload', 'v4:').payload_metadata_obj), ['v4', 'QmPayload', null, false]);
  // A payload string the suite prefix names suite 2 with `s:`, as the
  // trustedzone's metadataOf takes it.
  assert.deepEqual(read(take(`v4s:QmPayload:${SUM_A}`, `v4:QmInput:${SUM_B}`).payload_metadata_obj), ['v4s', 'QmPayload', SUM_A, true]);
  for (const other of ['v3:QmPayload:aa11', 'v3s::aa11', 'v2:QmPayload:aa11', 'v1:QmPayload:aa11', 'QmPayload', 'v5:QmPayload:aa11', 'V4:QmPayload:aa11', ' v4:QmPayload:aa11', 'v4', 'v4-:QmPayload:aa11']) {
    assert.throws(() => take(other, `v4:QmInput:${SUM_B}`), /^Error: Invalid payload metadata type$/, other);
    assert.throws(() => take(`v4:QmPayload:${SUM_A}`, other), /^Error: Invalid input metadata type$/, other);
  }
  assert.deepEqual(models.suiteOf('v4s:QmInput:bb22'), { suite: 2, session: true });
  assert.deepEqual(models.suiteOf('v3:QmInput:bb22'), { suite: 1, session: false });
});

const prefixes = specJson('reserved-prefixes.json');
const proofTags = specJson('proof-tags.json');

test('reserved-prefixes.json requestStrings: every vector\'s CID and checksum; the securelock ends each of the fourteen cases as the trustedzone does, the payload\'s tests before the input\'s, over the plaintexts it is handed and under the request digest key of proof-tags.json vectors.requestDigestKey', { skip: prefixes === null || proofTags === null ? notHeld() : false }, () => {
  const strings = prefixes.requestStrings;
  assert.match(strings.checksum, /64 hex digits of either case, 0x before them or not/);
  for (const vector of strings.vectors) {
    const meta = new models.Suite2Metadata(vector.string);
    assert.deepEqual([meta.ipfs_hash, meta.checksum, meta.session], [vector.cid, vector.checksum, vector.string.startsWith('v4s:')], vector.name);
  }
  const plaintext = Object.fromEntries(strings.vectors.filter((v) => v.name === 'payload' || v.name === 'input').map((v) => [v.kind, v.plaintext]));
  // A Buffer of its own of the request digest key the vectors' checksums
  // are made under, given to the app before each call that reaches the check.
  const key = () => Buffer.from(proofTags.vectors.requestDigestKey.key.slice(2), 'hex');
  const cases = strings.cases.cases;
  assert.equal(cases.length, 14);
  const app = securelockOn('http://127.0.0.1:1');
  for (const c of cases) {
    app._metadata = new models.DOReqMetadata([OWNER, STRINGS[0], c.payload, c.input, NODE], DO_REQ);
    // The trustedzone hands over the input's plaintext where the string
    // names a file, and an empty one where it names none.
    const input = app._metadata.input_metadata_obj.ipfs_hash ? Buffer.from(plaintext.input, 'utf8') : Buffer.alloc(0);
    app.request_digest_key = key();
    const end = app.checksumEnd(Buffer.from(plaintext.payload, 'utf8'), input);
    if (Object.values(c.facts).every(Boolean)) {
      assert.deepEqual(end, c.ends === null ? null : [c.ends.code, c.ends.text], c.name);
      const given = key();
      app.request_digest_key = given;
      assert.deepEqual(app.validateClientPayload(Buffer.from(plaintext.payload, 'utf8'), input), end, c.name);
      assert.equal(app.request_digest_key, null, `${c.name}: the check lets the key go`);
      assert.ok(given.every((byte) => byte === 0), `${c.name}: the key's Buffer holds zeros`);
    } else {
      // An end of a fact the trustedzone reads before it hands anything over
      // (the securelock image's key set, the payload's bytes of its CID): the
      // securelock is handed nothing, and its own reading of the same
      // strings runs nothing either.
      assert.ok([32, 45].includes(c.ends.code) && end !== null, c.name);
    }
  }
  // The cases that run, and the two whose checksum is a SHA-256 of the
  // older rule.
  const held = cases.filter((c) => Object.values(c.facts).every(Boolean));
  assert.deepEqual(held.filter((c) => c.ends === null).map((c) => c.name), ['input-v4-colon', 'checksum-0x-upper-case']);
  assert.deepEqual(['payload-sha256-of-its-plaintext', 'input-sha256-of-the-empty-string'].map((name) => {
    const c = held.find((h) => h.name === name);
    return [c.ends.code, c.ends.text];
  }), [[6, 'PAYLOAD CHECKSUM DOESN\'T MATCH'], [7, 'INPUT CHECKSUM DOESN\'T MATCH']]);
});
