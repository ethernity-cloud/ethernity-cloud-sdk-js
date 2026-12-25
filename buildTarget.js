'use strict';

/* What a build of a project takes from its network's row (networks.js): the
 * trustedzone it bundles, named by the row on the build's road and pulled by
 * the tag the trustedzones' pipelines push it under, and the state registry
 * an enclave with saved state on bakes. Both build entries (nodenithy/build.mjs,
 * pynithy/build.mjs) read it before anything is removed, copied or built. */

const networks = require('./networks.js');

// The SDK registry the trustedzones and the base images are pulled from.
const SDK_REGISTRY = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

class BuildRefusal extends Error {
  constructor(lines) {
    super(lines.join('\n'));
    this.lines = lines;
  }
}

// The state registry a build of `env` on `row` bakes: '' with saved state
// off; with it on the row's, where ESR_CONTRACT_ADDRESS of `env` is empty or
// that address. Throws BuildRefusal for a configured address that is no
// address or another one, and for a row that holds none.
function stateRegistryOf(env, row) {
  if (!networks.stateOn(env)) return '';
  const configured = String(env.ESR_CONTRACT_ADDRESS || '').trim();
  const address = row.stateRegistry;
  if (configured && !ADDRESS.test(configured)) {
    throw new BuildRefusal([
      `ERROR: ESR is enabled but the ESR contract_address is not a valid address (got '${configured}').`,
      '       Set it with ecld-init (ESR step), ECLD_ESR_CONTRACT, or',
      '       .env ESR_CONTRACT_ADDRESS',
    ]);
  }
  if (!address) {
    throw new BuildRefusal([
      `ERROR: ESR is enabled but no ESR registry is deployed on ${row.name}.`,
      '       The enclave is sealed: an empty address bakes in and every task',
      '       fails at runtime after gas is spent. Build for a network',
      '       that has one.',
    ]);
  }
  if (configured && configured.toLowerCase() !== address.toLowerCase()) {
    throw new BuildRefusal([
      `ERROR: ESR is enabled with the registry ${configured}, and the state registry of`,
      `       ${row.name}'s PoX 2.0 is ${address}, the one its trustedzone and its members`,
      '       read an order\'s state from. Set ECLD_ESR_CONTRACT to it, or leave',
      '       .env ESR_CONTRACT_ADDRESS empty.',
    ]);
  }
  return address;
}

// The target of a build of `env` (BLOCKCHAIN_NETWORK, ESR_ENABLED,
// ESR_CONTRACT_ADDRESS) on the road `serviceType` (Nodenithy or Pynithy):
// { row, trustedzone, reference, stateRegistry }. Throws BuildRefusal, with
// the lines the build prints, for a name of no row, a configured state
// registry the row does not hold, and a row whose trustedzone no pipeline
// pushes.
function buildTarget(env, serviceType) {
  const row = networks.rowOf(env.BLOCKCHAIN_NETWORK);
  if (row === null) throw new BuildRefusal([`ERROR: ${networks.unknownNetwork(env.BLOCKCHAIN_NETWORK)}`]);
  const stateRegistry = stateRegistryOf(env, row);
  if (!row.tag) {
    throw new BuildRefusal([
      `ERROR: no trustedzone of ${row.displayName} is published in the SDK registry;`,
      '       a securelock is built for a network once its trustedzone is.',
    ]);
  }
  const trustedzone = networks.trustedzoneOf(row, serviceType);
  return { row, trustedzone, reference: `${SDK_REGISTRY}/${trustedzone}/trustedzone:${row.tag}`, stateRegistry };
}

// The values renderSecurelockDockerfile of nodenithy/securelockDockerfile.js
// and of pynithy/securelockDockerfile.js render the securelock's Dockerfile
// of `target` with: the session name `enclaveName`, the heap `memory` and,
// on the Nodenithy road, the node flags `nodeFlags`. A row that is no twin
// is signed --production.
function dockerfileValues(target, { enclaveName, memory, nodeFlags }) {
  const { row, trustedzone, stateRegistry } = target;
  return {
    enclaveName,
    networkType: row.networkType,
    trustedZoneImage: trustedzone,
    bucket: `${trustedzone}-v3`,
    smartContractAddress: row.pox,
    imageRegistryAddress: row.imageRegistry,
    rpcUrl: row.rpcUrl,
    chainId: row.chainId,
    validatorRegistryAddress: row.validatorRegistry,
    esrEnvBlock: stateRegistry ? `ENV ESR_CONTRACT_ADDRESS=${stateRegistry}` : '',
    memory,
    nodeFlags,
    production: !row.twinOf,
  };
}

module.exports = { SDK_REGISTRY, BuildRefusal, stateRegistryOf, buildTarget, dockerfileValues };
