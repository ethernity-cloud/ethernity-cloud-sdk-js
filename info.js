#!/usr/bin/env node
/**
 * ecld-info: everything a developer needs to read or troubleshoot an enclave.
 *
 * Read-only and free (eth_call + event logs -- no task, no gas, no private
 * key). Reads your project's identity from .env (PROJECT_NAME / IPFS_HASH /
 * BLOCKCHAIN_NETWORK), then reports:
 *
 *   NETWORK       name, type, chain id, RPC, contract addresses, live block
 *   TRUSTEDZONE   the gatekeeper enclave's Image Registry record
 *   SECURELOCK    the executor enclave's Image Registry record
 *   ESR           registry address, total commits, and -- with --enclave
 *                 <wallet> -- this enclave's keys and recent StateCommitted
 *                 events
 *   EXECUTION     the order's execution object from the EXEC_* keys of .env
 *                 (execution.js; the defaults where .env has none) and the
 *                 relays per hour its orders need (execution-spec.json
 *                 relays.rule)
 *
 * Subcommands (default: the full summary):
 *   ecld-info                       full summary
 *   ecld-info network               just the network section
 *   ecld-info trustedzone           just the trustedzone registration
 *   ecld-info securelock            just the securelock registration
 *   ecld-info execution             just the execution section
 *   ecld-info esr address|count|state|version|nonce|list   ESR inspection
 *
 * Registration is keyed by the image's IPFS hash (lookupsOf): the
 * securelock is looked up by --ipfs <hash>, else the newest certified image
 * of --name <n>, else .env IPFS_HASH, else the newest certified image of the
 * name the publish registers it by (PROJECT_NAME, <PROJECT_NAME>-unsafe on
 * an -unsafe network). The trustedzone section takes --ipfs, else --name,
 * else the row's trustedzone of SERVICE_TYPE; the full summary looks the
 * trustedzone up under the row's trustedzone name alone, as the publish
 * admits it.
 *
 * Network: --network NAME, else ESR_NETWORK env, else .env BLOCKCHAIN_NETWORK,
 * else BLOXBERG_TESTNET.
 */

'use strict';

const { ethers } = require('ethers');
const casConfig = require('./cas/config.js');
const { exitOnHelp } = require('./commandHelp.js');
const execution = require('./execution.js');
const networks = require('./networks.js');

// The networks' values as this command shows them, from their rows
// (networks.js), keyed by the row's name in capitals: the type is the row's
// word, testnet_cas where its trustedzone attests and testnet on a twin; the
// state registry of a row is its ESR registry.
const NETWORKS = Object.fromEntries(networks.ROWS.map((row) => [row.name.toUpperCase(), {
  type: row.networkType, chainId: row.chainId, rpc: row.rpcUrl,
  protocol: row.pox, imageRegistry: row.imageRegistry, esr: row.stateRegistry,
  trustedzones: row.trustedzones, twin: Boolean(row.twinOf),
}]));

// ECImageRegistryV4's ABI (nodenithy/run/image_registry.abi), which sets
// neither `validated` nor `published`: an image is published where it holds
// its certificate, its suite-2 key set and, on a row that is no twin, its
// session.
const { REGISTRY_ABI: IMAGE_REGISTRY_ABI } = require('./imageRegistry.js');

// The EnclaveStateRegistry's ABI the securelock carries (pox-smart-contract-litvm
// abi/EnclaveStateRegistry.json at 33153c03, byte for byte); the registry
// holds a CID as its pointer (kind, digest), which esr_pointer turns into the
// CID's text. A save under the idempotency number n is made where n - 1 is
// the version getState answers for (enclave, key), PUBLIC on-chain data
// (spec/session-commits.json idempotency).
const ESR_ABI = require('./nodenithy/build/securelock/src/esr_abi.json');
const { cidOfPointer } = require('./nodenithy/build/securelock/src/esr_pointer.js');

// The widest eth_getLogs range LitVM LiteForge's RPC serves: a wider one is
// refused ("eth_getLogs range exceeds 3000 blocks; split the range").
const LOG_CHUNK_BLOCKS = 3000;
// The blocks behind the head the commit listing looks back over.
const COMMIT_LOOKBACK_BLOCKS = 500000;

// The last `want` logs of `filter` in [from, to], oldest first: the range is
// read from `to` backwards in spans of LOG_CHUNK_BLOCKS blocks, and the read
// stops once `want` logs are held.
async function lastLogs(contract, filter, from, to, want) {
  const found = [];
  for (let hi = to; hi >= from && found.length < want; hi -= LOG_CHUNK_BLOCKS) {
    const lo = Math.max(from, hi - LOG_CHUNK_BLOCKS + 1);
    found.unshift(...await contract.queryFilter(filter, lo, hi));
  }
  return found.slice(-want);
}

function resolveNetwork(name) {
  name = (name || process.env.ESR_NETWORK || process.env.BLOCKCHAIN_NETWORK || 'BLOXBERG_TESTNET')
    .toUpperCase();
  const net = NETWORKS[name];
  if (!net) throw new Error(networks.unknownNetwork(name));
  return { name, net };
}

function provider(rpc) {
  return new ethers.providers.JsonRpcProvider(rpc);
}

function keyHash(key) {
  return ethers.utils.id(key); // keccak256(utf8(key))
}

// The CID's text of a registry pointer, or null for kind 0 (none committed)
// and a kind of no CID.
function pointerCid(kind, digest) {
  try {
    return Number(kind) === 0 ? null : cidOfPointer(kind, ethers.utils.arrayify(digest));
  } catch (e) {
    return null;
  }
}

// The record of the image `hash` as V4 holds it: `d` its details, `session`
// the session the registry binds it to, `keySet` whether it holds a suite-2
// key set; published where it is certified with its key set and, on a row
// that is no twin, its session.
function decodeDetails(d, fallbackName, { session, keySet, twin }) {
  const certified = Boolean(d.certPublicKey);
  return {
    name: d.name || fallbackName,
    published: certified && keySet && (twin || Boolean(session)),
    certified,
    key_set: keySet,
    session: session || null,
    image_ipfs_hash: d.ipfsHash || null,
    image_version: d.version || null,
    reward_address: d.rewardAddress,
    owner: d.owner,
    docker_compose_hash: d.dockerComposeHash || null,
  };
}

// The registration of `kind` (securelock or trustedzone): the image `ipfs`,
// else the newest certified image of `name`, the securelock's under its
// project's name, the trustedzone's under the row's trustedzone name as the
// publish admits it.
async function lookupRegistration(reg, net, kind, ipfs, name) {
  const trustedzone = kind === 'trustedzone';
  try {
    let hash = ipfs;
    if (!hash && name) {
      try {
        [hash] = await (trustedzone ? reg.getLatestTrustedZoneImageCertPublicKey(name, 'v3') : reg.getLatestImageVersionPublicKey(name, 'v3'));
      } catch (e) {
        return { found: false, note: `no certified image of '${name}' on this network` };
      }
    }
    if (!hash) return { found: false, note: 'no --ipfs or --name to look up' };
    const d = await (trustedzone ? reg.trustedZoneImageDetails(hash) : reg.imageDetails(hash));
    const session = await (trustedzone ? reg.getTrustedZoneImageSession(hash) : reg.getImageSession(hash));
    const keySet = ethers.utils.arrayify(await (trustedzone ? reg.trustedZoneImageKeySet(hash, 2) : reg.imageKeySet(hash, 2))).length > 0;
    return decodeDetails(d, name || hash, { session, keySet, twin: net.twin });
  } catch (e) {
    return { found: false, error: e.message };
  }
}

async function sectionNetwork(prov, name, net) {
  const out = {
    network: name, type: net.type, chain_id: net.chainId, rpc: net.rpc,
    protocol_contract: net.protocol || '(n/a)',
    image_registry: net.imageRegistry || '(n/a)',
    esr_contract: net.esr || '(not deployed)',
  };
  try {
    out.latest_block = await prov.getBlockNumber();
    out.connected = true;
  } catch (e) {
    out.connected = false; out.error = e.message;
  }
  return out;
}

async function sectionRegistration(prov, net, kind, ipfs, name) {
  if (!net.imageRegistry) return { note: 'no image registry on this network' };
  const reg = new ethers.Contract(net.imageRegistry, IMAGE_REGISTRY_ABI, prov);
  return lookupRegistration(reg, net, kind, ipfs, name);
}

async function sectionEsr(prov, net, enclaveWallet, eventsN) {
  if (!net.esr) return { note: 'ESR is not deployed on this network' };
  const esr = new ethers.Contract(net.esr, ESR_ABI, prov);
  const out = { esr_contract: net.esr };
  try { out.total_registry_commits = (await esr.commitSeq()).toNumber(); } catch (e) { /* ignore */ }
  if (enclaveWallet) {
    try { out.enclave_keys = (await esr.keyCount(ethers.utils.getAddress(enclaveWallet))).toNumber(); } catch (e) { /* ignore */ }
    try {
      const latest = await prov.getBlockNumber();
      const from = Math.max(0, latest - COMMIT_LOOKBACK_BLOCKS);
      const flt = esr.filters.StateCommitted(ethers.utils.getAddress(enclaveWallet));
      const logs = await lastLogs(esr, flt, from, latest, eventsN);
      out.recent_commits = logs.map((l) => ({
        key_hash: l.args.key,
        version: l.args.version.toNumber(),
        cid: pointerCid(l.args.kind, l.args.digest),
        seq: l.args.sequence.toNumber(),
        block: l.blockNumber,
      }));
    } catch (e) {
      out.recent_commits_error = e.message;
    }
  } else {
    out.recent_commits_note = 'pass --enclave <ESR wallet> to list this enclave\'s state commits';
  }
  return out;
}

// The execution object of the EXEC_* keys in env (.env is loaded into
// process.env above), whether saved state is on, and addDORequestV2's
// relaysPerHour of the object (execution.js relaysPerHour); an invalid key,
// or an EXEC_* variable outside the execution keys, is reported with
// execution.js's message.
function sectionExecution(env) {
  let given;
  try {
    given = execution.fromEnv(env);
  } catch (e) {
    return { source: '.env EXEC_*', error: e.message };
  }
  const out = { source: Object.keys(given).length ? '.env EXEC_*' : 'defaults (no EXEC_* in .env)' };
  try {
    out.execution = execution.validate(given);
  } catch (e) {
    out.error = e.message;
    return out;
  }
  out.esr_enabled = networks.stateOn(env);
  out.relays_per_hour = execution.relaysPerHour(out.execution);
  return out;
}

function printExecution(x) {
  console.log('EXECUTION');
  console.log(`  source:       ${x.source}`);
  if (x.error) { console.log(`  invalid:      ${x.error}`); return; }
  const e = x.execution;
  console.log(`  mode:         ${e.mode}`);
  console.log(`  duration:     ${e.durationHours} h`);
  console.log(`  parallelism:  ${e.parallelism}`);
  console.log(`  max gflops:   ${e.maxGflops === 0 ? '0 (any node)' : `${e.maxGflops} GFLOPS`}`);
  console.log(`  headroom:     ${e.headroomPercent} % on top of the quote's price where no bid is given`);
  console.log(`  session:      expected inputs ${e.session.expectedInputs}, keep open ${e.session.keepOpen}, renew ${e.session.renew}, max renewals ${e.session.maxRenewals}${e.mode === 'session' ? '' : ' (applied in mode session)'}`);
  console.log(`  esr:          expected commits ${e.esr.expectedCommits}, expected new keys ${e.esr.expectedNewKeys} (ESR ${x.esr_enabled ? 'enabled' : 'disabled'})`);
  console.log(`  relays/hour:  ${x.relays_per_hour} (${e.mode === 'session'
    ? `ceil((expected inputs + 1 + floor(expected commits / ${execution.RECORDS_PER_ROW})) / hours)`
    : '0 without a commit, else ceil(expected commits / hours), at least 1'})`);
}

async function esrQuery(prov, name, net, args) {
  const esrAddr = args.contract || net.esr;
  const sub = args.esrCmd || 'address';
  if (sub === 'address') return { network: name, esr_contract: esrAddr || '(not deployed)', rpc: net.rpc };
  if (!esrAddr) throw new Error(`ESR is not deployed on ${name}.`);
  const c = new ethers.Contract(esrAddr, ESR_ABI, prov);
  if (sub === 'count') {
    // The registry counts commits overall and keys per enclave.
    const out = { network: name, commit_count: (await c.commitSeq()).toNumber() };
    if (args.enclave) out.key_count = (await c.keyCount(ethers.utils.getAddress(args.enclave))).toNumber();
    return out;
  }
  if (sub === 'version') {
    const v = (await c.getVersion(ethers.utils.getAddress(args.enclave), keyHash(args.key))).toNumber();
    return { enclave: args.enclave, key: args.key, version: v };
  }
  if (sub === 'nonce') {
    const state = await c.getState(ethers.utils.getAddress(args.enclave), keyHash(args.key));
    const n = state.version.toNumber();
    return {
      enclave: args.enclave, key: args.key, nonce: n,
      note: 'the version the registry holds for the key, PUBLIC data (free '
        + 'eth_call of getState); 0 = key never committed. For exactly-once, '
        + 'pass EXACTLY nonce + 1 to commit(): a save under the number n is '
        + 'made where n - 1 is the version, and refused under any other',
    };
  }
  if (sub === 'state') {
    const enclave = ethers.utils.getAddress(args.enclave);
    const kh = keyHash(args.key);
    const state = await c.getState(enclave, kh);
    const exists = await c.exists(enclave, kh);
    const cid = pointerCid(state.kind, state.digest);
    return {
      network: name, enclave: args.enclave, key: args.key, key_hash: kh,
      exists, version: state.version.toNumber(),
      cid, pointer_kind: Number(state.kind), cid_valid: cid !== null,
      committed_block: state.committedBlock.toNumber(),
      note: 'cid points at ENCRYPTED state; only the enclave can decrypt it',
    };
  }
  if (sub === 'list') {
    // An enclave's keys in first-commit order (keysOf), each with its state.
    if (!args.enclave) throw new Error('esr list needs --enclave <ESR wallet>: the registry lists keys per enclave.');
    const enclave = ethers.utils.getAddress(args.enclave);
    const start = parseInt(args.start || 0, 10);
    const limit = parseInt(args.limit || 50, 10);
    // Positional: an ethers Result names no member `keys`, an Array method.
    const [keys, total] = await c.keysOf(enclave, start, limit);
    const entries = [];
    for (const kh of keys) {
      // eslint-disable-next-line no-await-in-loop
      const state = await c.getState(enclave, kh);
      entries.push({
        enclave: args.enclave, key_hash: kh, cid: pointerCid(state.kind, state.digest),
        version: state.version.toNumber(), committed_block: state.committedBlock.toNumber(),
      });
    }
    return { network: name, total: total.toNumber(), start, returned: entries.length, entries };
  }
  throw new Error(`unknown esr subcommand: ${sub}`);
}

// ---- arg parsing (tiny, dependency-free) -----------------------------------

function parseArgs(argv) {
  const a = { _: [], json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (t === '--json') a.json = true;
    else if (t.startsWith('--')) { a[t.slice(2)] = argv[i + 1]; i += 1; }
    else a._.push(t);
  }
  return a;
}

function emit(obj, asJson) {
  if (asJson) { console.log(JSON.stringify(obj, null, 2)); return; }
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) { console.log(`${k}:`); v.forEach((it) => console.log('  ' + JSON.stringify(it))); }
    else console.log(`${k}: ${v}`);
  }
}

function printFull(info) {
  const n = info.network;
  console.log('NETWORK');
  console.log(`  ${n.network} (${n.type}, chain ${n.chain_id})   block ${n.latest_block || '?'}   ${n.connected ? 'connected' : 'NOT CONNECTED'}`);
  console.log(`  rpc:            ${n.rpc}`);
  console.log(`  protocol:       ${n.protocol_contract}`);
  console.log(`  image registry: ${n.image_registry}`);
  console.log(`  esr:            ${n.esr_contract}`);
  for (const [label, key] of [['TRUSTEDZONE', 'trustedzone'], ['SECURELOCK', 'securelock']]) {
    const r = info[key] || {};
    console.log(label);
    if (r.image_ipfs_hash) {
      console.log(`  published:    ${r.published ? 'yes' : 'no'}   certified: ${r.certified ? 'yes' : 'no'}   key set: ${r.key_set ? 'yes' : 'no'}`);
      console.log(`  image hash:   ${r.image_ipfs_hash}`);
      console.log(`  version:      ${r.image_version}`);
      console.log(`  reward addr:  ${r.reward_address}`);
      console.log(`  session:      ${r.session || 'none'}`);
    } else {
      console.log(`  not found     (${r.error || r.note || 'not registered'})`);
    }
  }
  const e = info.esr || {};
  console.log('ESR');
  if (e.note) {
    console.log(`  ${e.note}`);
  } else {
    console.log(`  registry:     ${e.esr_contract}`);
    if ('total_registry_commits' in e) console.log(`  commits:      ${e.total_registry_commits} (all enclaves)`);
    if ('enclave_keys' in e) console.log(`  keys:         ${e.enclave_keys} (this enclave)`);
    if (e.recent_commits) {
      console.log(`  recent state commits for this enclave: ${e.recent_commits.length}`);
      e.recent_commits.forEach((c) => console.log(`    v${c.version}  seq ${c.seq}  ${c.key_hash}  ${c.cid}  (block ${c.block})`));
    } else if (e.recent_commits_note) console.log(`  ${e.recent_commits_note}`);
    else if (e.recent_commits_error) console.log(`  (could not read commits: ${e.recent_commits_error})`);
  }
  printExecution(info.execution);
}

// The [ipfs, name] each registration is looked up by (lookupRegistration)
// for the arguments `args`, the environment `env` (.env loaded into it) and
// the network `net` named `netName`: the securelock's --ipfs, else --name,
// else IPFS_HASH, else the name the publish registers it by; the
// trustedzone section's --ipfs, else --name, else the row's trustedzone of
// SERVICE_TYPE (of the Nodenithy template where SERVICE_TYPE names none);
// the full summary's trustedzone under that row's name alone.
function lookupsOf(args, env, net, netName) {
  const type = Object.prototype.hasOwnProperty.call(net.trustedzones, env.SERVICE_TYPE) ? env.SERVICE_TYPE : 'Nodenithy';
  const rowTrustedzone = net.trustedzones[type];
  return {
    securelock: [args.ipfs || (args.name ? null : env.IPFS_HASH || null), args.name || casConfig.nameOnNetwork(env.PROJECT_NAME, netName) || null],
    trustedzone: [args.ipfs || null, args.name || rowTrustedzone],
    summaryTrustedzone: [null, rowTrustedzone],
  };
}

async function main() {
  // --help or -h prints the use and ends before .env or the chain is read.
  exitOnHelp('ecld-info', process.argv.slice(2));
  require('dotenv').config();
  const args = parseArgs(process.argv.slice(2));
  const section = args._[0];               // network | trustedzone | securelock | esr | execution | undefined
  // The execution section reads .env alone: no network is resolved and no
  // chain is read for it. A section that holds an error ends the process
  // with status 1 once it is printed.
  if (section === 'execution') {
    const x = sectionExecution(process.env);
    if (args.json) console.log(JSON.stringify(x, null, 2)); else printExecution(x);
    if (x.error) process.exitCode = 1;
    return;
  }
  const { name: netName, net } = resolveNetwork(args.network);
  const prov = provider(net.rpc);

  const lookups = lookupsOf(args, process.env, net, netName);

  if (section === 'esr') {
    args.esrCmd = args._[1];
    const obj = await esrQuery(prov, netName, net, args);
    emit(obj, args.json);
    return;
  }
  if (section === 'network') { emit(await sectionNetwork(prov, netName, net), args.json); return; }
  if (section === 'trustedzone') { emit(await sectionRegistration(prov, net, 'trustedzone', ...lookups.trustedzone), args.json); return; }
  if (section === 'securelock') { emit(await sectionRegistration(prov, net, 'securelock', ...lookups.securelock), args.json); return; }

  const info = {
    project: { name: lookups.securelock[1] || '(unknown)', dapp_type: process.env.SERVICE_TYPE || process.env.DAPP_TYPE, version: process.env.VERSION },
    network: await sectionNetwork(prov, netName, net),
    trustedzone: await sectionRegistration(prov, net, 'trustedzone', ...lookups.summaryTrustedzone),
    securelock: await sectionRegistration(prov, net, 'securelock', ...lookups.securelock),
    esr: await sectionEsr(prov, net, args.enclave || null, parseInt(args.events || 10, 10)),
    execution: sectionExecution(process.env),
  };
  if (args.json) { console.log(JSON.stringify(info, null, 2)); return; }
  const pr = info.project;
  console.log(`PROJECT  ${pr.name}${pr.dapp_type ? '   type ' + pr.dapp_type : ''}${pr.version != null ? '   version ' + pr.version : ''}`);
  printFull(info);
}

module.exports = {
  lastLogs, LOG_CHUNK_BLOCKS, sectionEsr, esrQuery, resolveNetwork, sectionNetwork, sectionRegistration, sectionExecution, lookupsOf,
};

if (require.main === module) {
  main().catch((e) => { console.error(`ecld-info: ${e.message}`); process.exit(1); });
}
