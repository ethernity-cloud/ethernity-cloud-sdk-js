// ecld-info's ESR section and its esr subcommands against a JSON-RPC
// stand-in of pox-smart-contract-litvm's EnclaveStateRegistry at 33153c03
// (the ABI copy nodenithy/build/securelock/src/esr_abi.json): the CID read
// from the registry's pointer (kind, digest) of getState and of
// StateCommitted, the version getState answers as the key's nonce, the
// commit count (commitSeq), an enclave's key count (keyCount) and its keys in
// first-commit order (keysOf).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { ethers } = require('ethers');
const { sectionEsr, esrQuery } = require('../info.js');

const SRC = path.join(__dirname, '..', 'nodenithy', 'build', 'securelock', 'src');
const IFACE = new ethers.utils.Interface(require(path.join(SRC, 'esr_abi.json')));
const { cidPointer } = require(path.join(SRC, 'esr_pointer.js'));
const ESR = '0x00000000000000000000000000000000000000e5';
const ENCLAVE = '0x7b1b9cf0a2b4dbbd395874f0225855a909c96ff9';
const CID = 'bafkreif45d2w2awn7ifohja6vwuolygphwsbusn4hpb2st7qxigesxp4oi';
const KEY = ethers.utils.id('ledger');

let server;
let prov;
test.before(async () => {
  const pointer = cidPointer(CID);
  const answer = (call) => {
    if (call.method === 'eth_chainId') return '0x7a69';
    if (call.method === 'net_version') return '31337';
    if (call.method === 'eth_blockNumber') return '0x64';
    if (call.method === 'eth_getLogs') {
      const event = IFACE.getEvent('StateCommitted');
      const log = IFACE.encodeEventLog(event, [ENCLAVE, KEY, pointer.kind, pointer.digest, 3, 9, 40, 41]);
      return [{ ...log, address: ESR, blockNumber: '0x32', blockHash: ethers.constants.HashZero, transactionHash: ethers.utils.id('tx'), transactionIndex: '0x0', logIndex: '0x0', removed: false }];
    }
    const tx = IFACE.parseTransaction({ data: call.params[0].data });
    const out = (values) => IFACE.encodeFunctionResult(tx.name, values);
    switch (tx.name) {
      case 'getState': return out([pointer.kind, pointer.digest, 3, 50]);
      case 'exists': return out([true]);
      case 'commitSeq': return out([9]);
      case 'keyCount': return out([1]);
      case 'keysOf': return out([[KEY], 1]);
      default: throw new Error(`no ${tx.name}`);
    }
  };
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const one = (call) => {
        try {
          return { jsonrpc: '2.0', id: call.id, result: answer(call) };
        } catch (e) {
          return { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: e.message } };
        }
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  prov = new ethers.providers.StaticJsonRpcProvider(`http://127.0.0.1:${server.address().port}`, { chainId: 31337, name: 'standin' });
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const net = { esr: ESR, rpc: 'http://standin' };

test('esr state: the CID of getState\'s pointer, its kind, the version and the committed block', async () => {
  const out = await esrQuery(prov, 'STANDIN', net, { esrCmd: 'state', enclave: ENCLAVE, key: 'ledger' });
  assert.deepEqual([out.cid, out.pointer_kind, out.cid_valid, out.version, out.committed_block, out.exists], [CID, 2, true, 3, 50, true]);
  assert.equal('nonce' in out, false);
});

test('esr nonce: the version getState answers, the next save\'s number being it and 1', async () => {
  const out = await esrQuery(prov, 'STANDIN', net, { esrCmd: 'nonce', enclave: ENCLAVE, key: 'ledger' });
  assert.equal(out.nonce, 3);
  assert.match(out.note, /nonce \+ 1/);
});

test('esr count: the commits of the registry, and an enclave\'s keys with --enclave', async () => {
  assert.deepEqual(await esrQuery(prov, 'STANDIN', net, { esrCmd: 'count' }), { network: 'STANDIN', commit_count: 9 });
  assert.deepEqual(await esrQuery(prov, 'STANDIN', net, { esrCmd: 'count', enclave: ENCLAVE }), { network: 'STANDIN', commit_count: 9, key_count: 1 });
});

test('esr list: an enclave\'s keys in first-commit order with their CIDs; without --enclave refused', async () => {
  const out = await esrQuery(prov, 'STANDIN', net, { esrCmd: 'list', enclave: ENCLAVE });
  assert.deepEqual(out.entries, [{ enclave: ENCLAVE, key_hash: KEY, cid: CID, version: 3, committed_block: 50 }]);
  assert.equal(out.total, 1);
  await assert.rejects(esrQuery(prov, 'STANDIN', net, { esrCmd: 'list' }), /needs --enclave/);
});

test('the ESR section: the registry\'s commits, the enclave\'s keys and its commits with the CID of each log\'s pointer', async () => {
  const out = await sectionEsr(prov, net, ENCLAVE, 5);
  assert.equal(out.total_registry_commits, 9);
  assert.equal(out.enclave_keys, 1);
  assert.deepEqual(out.recent_commits, [{ key_hash: KEY, version: 3, cid: CID, seq: 9, block: 50 }]);
});
