'use strict';

/* The network a project is built and published for, checked before anything
 * else by ecld-build and ecld-publish.
 *
 * This release builds for the PoX 2.0 networks of networks.js alone. A name
 * of no row, a mainnet's among them, is refused with the 1.x package; so is
 * a row that holds no address of the network's PoX 2.0 contracts: its PoX
 * and its image registry, on a network that is no twin its SessionRegistry
 * and its ValidatorRegistry, and with saved state on its state registry.
 * Then one read of the PoX: VERSION() has to answer POX_VERSION,
 * imageRegistryAddress() the row's image registry and, with saved state on,
 * stateRegistryAddress() the row's state registry. The three views are those
 * of pox-smart-contract-litvm abi/EthernityImplementationV2_2_0.json
 * (test/poxCheck.test.js holds their selectors to spec/abi-selectors.json). */

const { ethers } = require('ethers');
const networks = require('./networks.js');

// What VERSION() of a PoX 2.0 answers.
const POX_VERSION = '2.0';
// How long one request of the read may take.
const READ_MS = 30000;

const POX_ABI = [
  'function VERSION() view returns (string)',
  'function imageRegistryAddress() view returns (address)',
  'function stateRegistryAddress() view returns (address)',
];

// The refusal of a row that holds no address of its PoX 2.0.
const noContract = (row) => `This release holds no PoX 2.0 contract of ${row.displayName}.`;

// The contracts `row` holds no address of, among those a build and a
// publish of it need.
function missingContracts(row, stateOn) {
  const needed = [['its PoX', row.pox], ['its image registry', row.imageRegistry]];
  if (!row.twinOf) {
    needed.push(['its SessionRegistry', row.sessionRegistry], ['its ValidatorRegistry', row.validatorRegistry]);
  }
  if (stateOn) needed.push(['its state registry', row.stateRegistry]);
  return needed.filter(([, address]) => !address).map(([label]) => label);
}

// [VERSION(), imageRegistryAddress(), stateRegistryAddress() or null] of the
// PoX at `address`, the last read only with `state`.
async function readPox(rpcUrl, address, state) {
  const provider = new ethers.providers.JsonRpcProvider({ url: rpcUrl, timeout: READ_MS });
  const pox = new ethers.Contract(address, POX_ABI, provider);
  return [await pox.VERSION(), await pox.imageRegistryAddress(), state ? await pox.stateRegistryAddress() : null];
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// Why the network named `name` (BLOCKCHAIN_NETWORK) is refused, or null
// where its PoX is the row's PoX 2.0; `read` reads the PoX (readPox).
async function refusal(name, stateOn, read = readPox) {
  const row = networks.rowOf(name);
  if (row === null) return networks.unknownNetwork(name);
  if (missingContracts(row, stateOn).length) return noContract(row);
  let version;
  let imageRegistry;
  let stateRegistry;
  try {
    [version, imageRegistry, stateRegistry] = await read(row.rpcUrl, row.pox, Boolean(stateOn));
  } catch (e) {
    return `The PoX ${row.pox} of ${row.displayName} could not be read: ${e.reason || e.message}`;
  }
  if (version !== POX_VERSION) {
    return `The PoX ${row.pox} of ${row.displayName} answers VERSION() '${version}', not '${POX_VERSION}': `
      + `this release builds for PoX ${POX_VERSION} alone; the 1.x package serves the others: ${networks.ONE_X_PACKAGE}`;
  }
  if (!same(imageRegistry, row.imageRegistry)) {
    return `The PoX ${row.pox} of ${row.displayName} names the image registry ${imageRegistry}, not this release's ${row.imageRegistry}.`;
  }
  if (stateOn && !same(stateRegistry, row.stateRegistry)) {
    return `The PoX ${row.pox} of ${row.displayName} names the state registry ${stateRegistry}, not this release's ${row.stateRegistry}.`;
  }
  return null;
}

// The row of the project's network (`env`: BLOCKCHAIN_NETWORK, ESR_ENABLED),
// or the end of the command with its refusal (status 1) before anything else
// is done.
async function requireNetwork(env, read = readPox) {
  const why = await refusal(env.BLOCKCHAIN_NETWORK, networks.stateOn(env), read);
  if (why !== null) {
    console.error(`ERROR: ${why}`);
    process.exit(1);
  }
  return networks.rowOf(env.BLOCKCHAIN_NETWORK);
}

module.exports = { POX_VERSION, POX_ABI, noContract, missingContracts, readPox, refusal, requireNetwork };
