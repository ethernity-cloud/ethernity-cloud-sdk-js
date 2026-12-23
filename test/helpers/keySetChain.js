// A JSON-RPC stand-in on the loopback of the chain reads of an image's
// suite-2 key set (pox-smart-contract-litvm spec key-set.json readers): an
// Image Registry (ECImageRegistryV4's getLatestTrustedZoneImageCertPublicKey,
// getLatestImageVersionPublicKey, imageKeySet, trustedZoneImageKeySet,
// getImageSession, getTrustedZoneImageSession), a ValidatorRegistry
// (keyStore) and its key store (ethernity-cas CasKeyStore identityKey). The
// answers come from `chain`, which a test changes between its reads; every
// call is recorded in `calls` as [address, function name, arguments].
'use strict';

const http = require('http');
const { ethers } = require('ethers');

const REGISTRY = '0x00000000000000000000000000000000000000b2';
const VALIDATOR_REGISTRY = '0x00000000000000000000000000000000000000c3';
const KEY_STORE = '0x00000000000000000000000000000000000000d4';

const IFACE = new ethers.utils.Interface([
  'function getLatestTrustedZoneImageCertPublicKey(string imageName, string version) view returns (string, string, string)',
  'function getLatestImageVersionPublicKey(string imageName, string version) view returns (string, string, string)',
  'function imageKeySet(string ipfsHash, uint8 suite) view returns (bytes)',
  'function trustedZoneImageKeySet(string ipfsHash, uint8 suite) view returns (bytes)',
  'function getImageSession(string ipfsHash) view returns (string)',
  'function getTrustedZoneImageSession(string ipfsHash) view returns (string)',
  'function keyStore() view returns (address)',
  'function identityKey(string name) view returns (uint32 version, bytes publicKey, uint64 recordedAt)',
]);

// `chain`: { latest: { [name]: hash }, keySets: { [hash]: Buffer },
// sessions: { [hash]: string }, records: { [recordName]: { version, key } },
// and, where given, reverting: [function names] whose calls revert,
// noData: [function names] whose calls answer no data (0x), unanswered:
// { [function name]: n } whose first n calls answer a JSON-RPC error that
// names no revert, the count going down at each }.
async function startKeySetChain(chain) {
  const calls = [];
  const answer = (call) => {
    if (call.method === 'eth_chainId') return '0x7a69';
    if (call.method === 'net_version') return '31337';
    if (call.method !== 'eth_call') throw new Error(`no ${call.method}`);
    const to = call.params[0].to.toLowerCase();
    const tx = IFACE.parseTransaction({ data: call.params[0].data });
    calls.push([to, tx.name, tx.args.map(String)]);
    if (chain.unanswered && chain.unanswered[tx.name] > 0) {
      chain.unanswered[tx.name] -= 1;
      throw new Error('header not found');
    }
    if ((chain.reverting || []).includes(tx.name)) throw new Error('execution reverted');
    if ((chain.noData || []).includes(tx.name)) return '0x';
    const out = (values) => IFACE.encodeFunctionResult(tx.name, values);
    switch (tx.name) {
      case 'getLatestTrustedZoneImageCertPublicKey':
      case 'getLatestImageVersionPublicKey':
        return out([chain.latest[tx.args[0]], '-----BEGIN CERTIFICATE-----', 'QmCompose']);
      case 'imageKeySet':
      case 'trustedZoneImageKeySet':
        return out([chain.keySets[tx.args[0]] || '0x']);
      case 'getImageSession':
      case 'getTrustedZoneImageSession':
        return out([chain.sessions[tx.args[0]]]);
      case 'keyStore':
        return out([KEY_STORE]);
      case 'identityKey': {
        const record = chain.records[tx.args[0]] || { version: 0, key: '0x' };
        return out([record.version, record.key, 1]);
      }
      default:
        throw new Error(`no ${tx.name}`);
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
          return { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: e.message } };
        }
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    calls,
    provider: new ethers.providers.StaticJsonRpcProvider(url, { chainId: 31337, name: 'standin' }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

module.exports = { REGISTRY, VALIDATOR_REGISTRY, KEY_STORE, startKeySetChain };
