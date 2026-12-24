'use strict';

/* A chain for the suite: the JSON-RPC answers of the contracts a build and a
 * publish read and write (the PoX's three views, ECImageRegistryV4, the
 * SessionRegistry, the ValidatorRegistry and its key store, the state
 * registry's keyCount), kept in a state
 * object, with no EVM. `install(ethers, file)` makes every JsonRpcProvider
 * of `ethers` answer from it, the state read from and written back to `file`
 * at each request, so that the processes of one run share it. A transaction
 * the contracts refuse is mined with status 0; a call or an estimate they
 * refuse answers the revert's data as a node does.
 *
 * `stale` names reads that answer from the state before the last mined
 * transaction, each for the count it gives: an RPC whose replica stands
 * behind the chain. `revertSends` names methods whose transactions are mined
 * with status 0 whatever their simulation answered. */

const fs = require('fs');
const path = require('path');

const ABI_FILE = path.join(__dirname, '..', '..', 'nodenithy', 'run', 'image_registry.abi');
const POX_ABI = [
  'function VERSION() view returns (string)',
  'function imageRegistryAddress() view returns (address)',
  'function stateRegistryAddress() view returns (address)',
];
const RULES = '(string[] tolerate, string[] ignoreAdvisories, (string name, string[] mrenclaves)[] services, uint16 minIsvSvn, bool debugAllowed, bool skipQuoteVerification)';
const SESSION_ABI = [
  `function register(bytes32 sessionHash, string name, string bodyCid, string imageCid, uint8 hashAlgo, ${RULES} rulesIn) returns (uint32)`,
  'function latest(string name) view returns (bytes32)',
  'function record(bytes32 id) view returns (bytes32 sessionHash, address creator, string enclaveName, uint32 version, string bodyCid, string imageCid, uint8 hashAlgo, uint64 registeredAt, bool exists)',
  `function rules(bytes32 id) view returns (${RULES})`,
  'function linkImage(bytes32 id, string imageCid)',
  'function RULES_FORM() view returns (uint8)',
  'error NotCreator(address creator, address caller)',
  'error DuplicateSession(bytes32 recordId)',
  'error NotImageNameOwner(string project, address nameOwner, address caller)',
];
const VALIDATOR_ABI = [
  'function validatorCount() view returns (uint256)',
  'function validatorSet(uint256) view returns (address)',
  'function isValidator(address) view returns (bool)',
  'function keyStore() view returns (address)',
];
const KEY_STORE_ABI = [
  'function multiaddrsOf(address) view returns (string[])',
  'function identityKey(string name) view returns (uint32 version, bytes publicKey, uint64 recordedAt)',
];
const STATE_REGISTRY_ABI = ['function keyCount(address enclave) view returns (uint256)'];
const ZERO = '0x0000000000000000000000000000000000000000';

class Revert extends Error {
  constructor(data, reason) {
    super(reason || 'execution reverted');
    this.data = data;
  }
}

const lower = (a) => String(a).toLowerCase();

// V4's key of a securelock name: every - read as _, a trailing _unsafe left
// out while more than seven bytes remain.
function nameKey(name) {
  let key = String(name).replace(/-/g, '_');
  while (key.endsWith('_unsafe') && key.length - 7 > 7) key = key.slice(0, -7);
  return key;
}

// A state of the chain `chainId` with no contract.
function emptyState(chainId) {
  return {
    chainId, block: 100, gasPrice: '1000000', baseFee: null, balances: {}, nonces: {},
    pox: {}, registries: {}, sessions: {}, validators: {}, keyStores: {}, stateRegistries: {},
    receipts: {}, sent: [], reads: [], stale: {}, before: null,
  };
}

// The bloxberg testnet's row of networks.js on a state of the chain: its
// PoX 2.0 answering its registries, an empty V4 that takes registrations
// (fee at most 15), its SessionRegistry of form 2 bound to it, its
// ValidatorRegistry with no member and its key store, and its state
// registry, whose keyCount answers the count `keyCounts` holds for a wallet
// (lower-cased), 0 for any other, and reverts while `fails` is set.
// `balances` maps an address to its balance in wei.
function cutState(balances = {}) {
  const row = require('../../networks.js').rowOf('Bloxberg_Testnet');
  const state = emptyState(row.chainId);
  state.gasPrice = '1000000';
  const keyStore = '0x000000000000000000000000000000000000005a';
  state.pox[lower(row.pox)] = { version: '2.0', imageRegistry: row.imageRegistry, stateRegistry: row.stateRegistry };
  state.registries[lower(row.imageRegistry)] = {
    seeding: false, maximumFee: 15, images: {}, nameOwners: {}, epc: {}, keySets: {}, certified: {}, trustedzones: {},
  };
  state.sessions[lower(row.sessionRegistry)] = { form: 2, imageRegistry: row.imageRegistry, names: {} };
  state.validators[lower(row.validatorRegistry)] = { validators: [], keyStore };
  state.keyStores[keyStore] = { multiaddrs: {}, identityKeys: {} };
  state.stateRegistries[lower(row.stateRegistry)] = { keyCounts: {}, fails: false };
  for (const [address, wei] of Object.entries(balances)) state.balances[lower(address)] = String(wei);
  return state;
}

class Chain {
  constructor(ethers, state) {
    this.ethers = ethers;
    this.state = state;
    const { Interface } = ethers.utils;
    this.ifaces = {
      pox: new Interface(POX_ABI),
      registries: new Interface(JSON.parse(fs.readFileSync(ABI_FILE, 'utf8'))),
      sessions: new Interface(SESSION_ABI),
      validators: new Interface(VALIDATOR_ABI),
      keyStores: new Interface(KEY_STORE_ABI),
      stateRegistries: new Interface(STATE_REGISTRY_ABI),
    };
  }

  // The kind of contract at `to` and its state, or null.
  contractAt(state, to) {
    for (const kind of Object.keys(this.ifaces)) {
      if (state[kind] && state[kind][lower(to)]) return { kind, contract: state[kind][lower(to)] };
    }
    return null;
  }

  stringRevert(iface, reason) {
    return new Revert(`0x08c379a0${this.ethers.utils.defaultAbiCoder.encode(['string'], [reason]).slice(2)}`, `execution reverted: ${reason}`);
  }

  // The answer of `method(args)` of `kind` from `from` on `state`, which a
  // write changes: { result } or a thrown Revert.
  run(state, kind, contract, method, args, from) {
    const iface = this.ifaces[kind];
    const fail = (reason) => { throw this.stringRevert(iface, reason); };
    const error = (name, values) => { throw new Revert(iface.encodeErrorResult(name, values)); };
    const sender = lower(from || ZERO);
    if (kind === 'pox') {
      return { VERSION: contract.version, imageRegistryAddress: contract.imageRegistry, stateRegistryAddress: contract.stateRegistry }[method];
    }
    if (kind === 'validators') {
      if (method === 'validatorCount') return contract.validators.length;
      if (method === 'validatorSet') return contract.validators[Number(args[0])];
      if (method === 'isValidator') return contract.validators.map(lower).includes(lower(args[0]));
      if (method === 'keyStore') return contract.keyStore;
    }
    if (kind === 'stateRegistries' && method === 'keyCount') {
      if (contract.fails) fail('the state registry does not answer');
      return contract.keyCounts[lower(args[0])] || 0;
    }
    if (kind === 'keyStores') {
      if (method === 'multiaddrsOf') return contract.multiaddrs[lower(args[0])] || [];
      if (method === 'identityKey') {
        const record = contract.identityKeys[args[0]];
        return record ? [record.version, record.key, 1] : [0, '0x', 0];
      }
    }
    if (kind === 'registries') {
      const image = contract.images[args[0]];
      const owner = (name) => contract.nameOwners[nameKey(name)] || ZERO;
      switch (method) {
        case 'seedingOpen': return Boolean(contract.seeding);
        case 'maximumFee': return contract.maximumFee;
        case 'pendingImages': return [];
        case 'imageNameOwner': return owner(args[0]);
        case 'imageDetails': return image
          ? [image.owner, args[0], image.version, image.session, image.fee, image.rewardAddress, false, false, image.cert, image.compose, image.name]
          : [ZERO, '', '', '', 0, ZERO, false, false, '', '', ''];
        case 'getRewardAddress': return image ? image.rewardAddress : fail('Image not found');
        case 'getImageSession': return image ? image.session : '';
        case 'imageEpcUnits': return contract.epc[args[0]] || 0;
        case 'imageKeySet': return contract.noKeySets ? fail('no key sets') : contract.keySets[args[0]] || '0x';
        case 'getLatestImageVersionPublicKey': {
          const hash = (contract.certified[nameKey(args[0])] || []).slice(-1)[0];
          return hash ? [hash, contract.images[hash].cert, contract.images[hash].compose] : fail('Image not found');
        }
        case 'getLatestTrustedZoneImageCertPublicKey': {
          const tz = contract.trustedzones[args[0]];
          return tz ? [tz.hash, tz.cert, tz.compose] : fail('Image not found');
        }
        case 'getTrustedZoneImageSession': {
          const tz = Object.values(contract.trustedzones).find((t) => t.hash === args[0]);
          return tz ? tz.session : '';
        }
        case 'trustedZoneImageDetails': {
          const [name, tz] = Object.entries(contract.trustedzones).find(([, t]) => t.hash === args[0]) || [];
          return tz
            ? [tz.owner || ZERO, args[0], 'v3', tz.session, 0, tz.owner || ZERO, false, false, tz.cert, tz.compose, name]
            : [ZERO, '', '', '', 0, ZERO, false, false, '', '', ''];
        }
        case 'trustedZoneImageKeySet': {
          const tz = Object.values(contract.trustedzones).find((t) => t.hash === args[0]);
          return (tz && tz.keySet) || '0x';
        }
        case 'registerImage': {
          const [hash, version, name, compose, session, fee, peer] = args;
          if (contract.seeding) error('SeedingOpen', []);
          if (Number(fee) > contract.maximumFee) fail('Fee above maximum');
          if (image) fail('Image hash is already in registry');
          if (owner(name) !== ZERO && lower(owner(name)) !== sender) fail('Image name belongs to another wallet');
          contract.images[hash] = { owner: from, version, name, compose, session, fee: Number(fee), rewardAddress: from, cert: '', peer };
          if (owner(name) === ZERO) contract.nameOwners[nameKey(name)] = from;
          return null;
        }
        case 'changeImageRewardAddress': {
          if (!image) fail('Image not found');
          if (lower(owner(image.name)) !== sender) fail('Only owner can change reward address');
          if (lower(args[1]) === ZERO) fail('Invalid reward address');
          image.rewardAddress = args[1];
          return null;
        }
        case 'setImageEpcUnits': {
          if (!image || lower(image.owner) !== sender || lower(owner(image.name)) !== sender) error('ImageEpcRefused', [args[0], 1]);
          if (contract.epc[args[0]]) error('ImageEpcRefused', [args[0], 2]);
          if (Number(args[1]) === 0) error('ImageEpcRefused', [args[0], 3]);
          contract.epc[args[0]] = Number(args[1]);
          return null;
        }
        case 'setImageKeySet': {
          if (!image || lower(image.owner) !== sender || lower(owner(image.name)) !== sender) error('KeySetRefused', [args[0], 1]);
          if (contract.keySets[args[0]]) error('KeySetRefused', [args[0], 2]);
          contract.keySets[args[0]] = this.ethers.utils.hexlify(args[2]);
          return null;
        }
        case 'setImageCert': {
          if (!image) fail('Image not found');
          if (lower(image.owner) !== sender) fail('Only the registering wallet can set the certificate');
          if (image.cert) fail('Certificate already set');
          if (!args[1]) fail('Empty certificate');
          image.cert = args[1];
          (contract.certified[nameKey(image.name)] = contract.certified[nameKey(image.name)] || []).push(args[0]);
          return null;
        }
        default: break;
      }
    }
    if (kind === 'sessions') {
      const { keccak256, defaultAbiCoder } = this.ethers.utils;
      const recordOf = (id) => Object.values(contract.names).flat().find((r) => r.id === id);
      switch (method) {
        case 'RULES_FORM': return contract.form;
        case 'latest': {
          const versions = contract.names[args[0]] || [];
          return versions.length ? versions[versions.length - 1].id : `0x${'0'.repeat(64)}`;
        }
        case 'record': {
          const r = recordOf(args[0]);
          return r ? [r.sessionHash, r.creator, r.name, r.version, r.bodyCid, r.imageCid, r.hashAlgo, 1, true]
            : [`0x${'0'.repeat(64)}`, ZERO, '', 0, '', '', 0, 0, false];
        }
        case 'rules': {
          const r = recordOf(args[0]);
          return r ? r.rules : [[], [], [], 0, false, false];
        }
        case 'register': {
          const [sessionHash, name, bodyCid, imageCid, hashAlgo, rules] = args;
          const id = keccak256(defaultAbiCoder.encode(['string', 'bytes32'], [name, sessionHash]));
          if (recordOf(id)) error('DuplicateSession', [id]);
          const at = name.indexOf('_SECURELOCK_');
          if (at > 0) {
            const project = name.slice(0, at);
            const registry = state.registries[lower(contract.imageRegistry)];
            const nameOwner = (registry && registry.nameOwners[nameKey(project)]) || ZERO;
            if (lower(nameOwner) !== sender) error('NotImageNameOwner', [project, nameOwner, from]);
          }
          const versions = contract.names[name] = contract.names[name] || [];
          if (versions.length && lower(versions[0].creator) !== sender) error('NotCreator', [versions[0].creator, from]);
          versions.push({
            id, sessionHash, creator: from, name, version: versions.length + 1, bodyCid, imageCid, hashAlgo: Number(hashAlgo),
            rules: JSON.parse(JSON.stringify(rules, (k, v) => (typeof v === 'object' && v && v.type === 'BigNumber' ? Number(v.hex) : v))),
          });
          return versions.length;
        }
        case 'linkImage': {
          const r = recordOf(args[0]);
          if (!r) fail('unknown session');
          r.imageCid = args[1];
          return null;
        }
        default: break;
      }
    }
    throw new Revert('0x', `no method ${method} on the ${kind} stand-in`);
  }

  // The state a read of `method` is answered from: the one before the last
  // mined transaction while `stale` holds a count for it.
  readState(method) {
    const count = this.state.stale[method] || 0;
    if (count > 0 && this.state.before) {
      this.state.stale[method] = count - 1;
      return JSON.parse(JSON.stringify(this.state.before));
    }
    return this.state;
  }

  // The answer of a call (`eth_call`, `eth_estimateGas`): the encoded result,
  // with nothing written.
  call(tx) {
    const found = this.contractAt(this.state, tx.to);
    if (!found) return '0x';
    const iface = this.ifaces[found.kind];
    const parsed = iface.parseTransaction({ data: tx.data });
    this.state.reads.push(parsed.name);
    const state = this.readState(parsed.name);
    const copy = JSON.parse(JSON.stringify(state));
    const contract = this.contractAt(copy, tx.to).contract;
    const result = this.run(copy, found.kind, contract, parsed.name, parsed.args, tx.from);
    const fragment = iface.getFunction(parsed.name);
    if (!fragment.outputs.length) return '0x';
    return iface.encodeFunctionResult(fragment, fragment.outputs.length === 1 ? [result] : result);
  }

  // A signed transaction mined: its effect applied where the contract takes
  // it, a receipt of status 1 or 0 recorded; answers its hash.
  send(raw) {
    const tx = this.ethers.utils.parseTransaction(raw);
    const found = this.contractAt(this.state, tx.to);
    const iface = found && this.ifaces[found.kind];
    const parsed = iface.parseTransaction({ data: tx.data });
    const before = JSON.parse(JSON.stringify({ ...this.state, before: null, receipts: {}, sent: [], reads: [] }));
    const copy = JSON.parse(JSON.stringify(this.state));
    let status = (this.state.revertSends || []).includes(parsed.name) ? 0 : 1;
    try {
      if (status === 1) this.run(copy, found.kind, this.contractAt(copy, tx.to).contract, parsed.name, parsed.args, tx.from);
    } catch (e) {
      if (!(e instanceof Revert)) throw e;
      status = 0;
    }
    if (status === 1) {
      for (const kind of Object.keys(this.ifaces)) this.state[kind] = copy[kind];
      this.state.before = before;
    }
    const from = lower(tx.from);
    this.state.nonces[from] = (this.state.nonces[from] || 0) + 1;
    this.state.block += 1;
    this.state.sent.push({
      method: parsed.name, to: tx.to, status, type: tx.type || 0,
      gasPrice: tx.gasPrice ? tx.gasPrice.toString() : null,
      maxFeePerGas: tx.maxFeePerGas ? tx.maxFeePerGas.toString() : null,
      args: parsed.args.map((a) => (this.ethers.BigNumber.isBigNumber(a) ? a.toString() : a)),
    });
    this.state.receipts[tx.hash] = { status, block: this.state.block, from: tx.from, to: tx.to };
    return tx.hash;
  }

  block(number) {
    const n = number === undefined ? this.state.block : number;
    const hash = this.ethers.utils.keccak256(this.ethers.utils.toUtf8Bytes(`block ${n}`));
    const block = {
      number: `0x${n.toString(16)}`, hash, parentHash: hash, timestamp: `0x${(1700000000 + n).toString(16)}`,
      nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1c9c380', gasUsed: '0x0', miner: ZERO,
      extraData: '0x', transactions: [],
    };
    if (this.state.baseFee !== null) block.baseFeePerGas = this.ethers.BigNumber.from(this.state.baseFee).toHexString();
    return block;
  }

  // The answer of JSON-RPC `method` with `params`.
  rpc(method, params) {
    const hex = (n) => this.ethers.BigNumber.from(n).toHexString();
    switch (method) {
      case 'eth_chainId': return hex(this.state.chainId);
      case 'net_version': return String(this.state.chainId);
      case 'eth_blockNumber': return hex(this.state.block);
      case 'eth_gasPrice': return hex(this.state.gasPrice);
      case 'eth_getBalance': return hex(this.state.balances[lower(params[0])] || 0);
      case 'eth_getTransactionCount': return hex(this.state.nonces[lower(params[0])] || 0);
      case 'eth_getBlockByNumber': return this.block();
      case 'eth_call': return this.call(params[0]);
      case 'eth_estimateGas': this.call(params[0]); return hex(200000);
      case 'eth_sendRawTransaction': return this.send(params[0]);
      case 'eth_getTransactionByHash': return null;
      case 'eth_getTransactionReceipt': {
        const r = this.state.receipts[params[0]];
        if (!r) return null;
        const blockHash = this.block(r.block).hash;
        return {
          transactionHash: params[0], transactionIndex: '0x0', blockHash, blockNumber: hex(r.block), from: r.from, to: r.to,
          gasUsed: hex(100000), cumulativeGasUsed: hex(100000), effectiveGasPrice: hex(this.state.gasPrice), logs: [],
          logsBloom: `0x${'0'.repeat(512)}`, status: hex(r.status), contractAddress: null, type: '0x0',
        };
      }
      default: throw Object.assign(new Error(`the stand-in chain answers no ${method}`), { code: -32601 });
    }
  }
}

// Makes every JsonRpcProvider of `ethers` answer from the state of `file`.
function install(ethers, file) {
  ethers.providers.JsonRpcProvider.prototype.send = async function send(method, params) {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const chain = new Chain(ethers, state);
    try {
      return chain.rpc(method, params);
    } catch (e) {
      if (!(e instanceof Revert)) throw e;
      throw Object.assign(new Error(e.message), { code: 3, data: e.data });
    } finally {
      fs.writeFileSync(file, JSON.stringify(chain.state));
    }
  };
}

module.exports = { Chain, Revert, emptyState, cutState, install, nameKey, ZERO };
