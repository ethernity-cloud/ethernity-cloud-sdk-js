'use strict';

/* The PoX 2.0 networks of this release, one row each: every value of a
 * network the build, the publish, ecld-init and ecld-info read. A row holds
 * the addresses of its PoX 2.0 contracts once they are deployed, and none
 * before; ecld-build and ecld-publish refuse a row without them
 * (poxCheck.js). A name of no row, a mainnet's among them, is a project of
 * the 1.x package.
 *
 * A row:
 *   name               BLOCKCHAIN_NETWORK as ecld-init writes it
 *   displayName        what ecld-init offers
 *   chainId, rpcUrl    the chain and the one RPC every reader uses
 *   runnerNetwork      the runner's key of the chain's network (its enums
 *                      ECAddress and ECNetworkTable, network.js networkFor);
 *                      a twin's is its row's
 *   pox                the PoX (EthernityImplementationV2_2_0)
 *   imageRegistry      the image registry (ECImageRegistryV4)
 *   sessionRegistry    the ethernity-cas SessionRegistry, with rulesForm the
 *                      form of its rules (RULES_FORM())
 *   validatorRegistry  the ethernity-cas ValidatorRegistry
 *   stateRegistry      the state registry (EnclaveStateRegistry) the PoX
 *                      answers as stateRegistryAddress()
 *   twinOf             for an -unsafe network, the row whose chain it is on:
 *                      no CAS, its enclaves debug-signed and self-signing
 *                      from MR_ENCLAVE, its securelock <project>-unsafe
 *   trustedzones       the trustedzone image name of each road; a twin's is
 *                      its row's with -unsafe after it
 *   tag                the tag the trustedzones' pipelines push the image
 *                      under in the SDK registry, or null where none is
 *   networkType        the word the securelock bakes: testnet_cas where its
 *                      trustedzone attests, testnet on a twin
 *   fees               eip1559, and in gwei the gas price of a legacy send,
 *                      the ceiling of the fee per gas and the priority fee
 *                      of an EIP-1559 send (fees.js)
 */

const ONE_X_PACKAGE = 'npm install "@ethernity-cloud/sdk-js@<2"';
const NO_ADDRESS = Object.freeze({
  pox: '', imageRegistry: '', sessionRegistry: '', rulesForm: null, validatorRegistry: '', stateRegistry: '',
});

const row = (fields) => Object.freeze({ ...NO_ADDRESS, twinOf: null, tag: null, networkType: 'testnet_cas', ...fields });

const BLOXBERG_FEES = Object.freeze({ eip1559: false, gasPriceGwei: '0.002', maxFeePerGasGwei: '0.002', maxPriorityFeePerGasGwei: '0.0001' });
const AMOY_FEES = Object.freeze({ eip1559: true, gasPriceGwei: '100', maxFeePerGasGwei: '64', maxPriorityFeePerGasGwei: '32' });
const IOTEX_FEES = Object.freeze({ eip1559: true, gasPriceGwei: '5', maxFeePerGasGwei: '1500', maxPriorityFeePerGasGwei: '1' });
const SEPOLIA_FEES = Object.freeze({ eip1559: true, gasPriceGwei: '5', maxFeePerGasGwei: '15', maxPriorityFeePerGasGwei: '1' });
const LITVM_FEES = Object.freeze({ eip1559: true, gasPriceGwei: '2', maxFeePerGasGwei: '2', maxPriorityFeePerGasGwei: '0' });

const BLOXBERG_RPC = 'https://bloxberg.ethernity.cloud';
const AMOY_RPC = 'https://polygon-amoy-bor-rpc.publicnode.com';
const IOTEX_RPC = 'https://babel-api.testnet.iotex.io';
// Tenderly's gateway serves the eth_getLogs ranges publicnode prunes.
const SEPOLIA_RPC = 'https://sepolia.gateway.tenderly.co';
// Zeeve's LiteForge RPC (docs.litvm.com), which serves eth_getLogs over 3,000 blocks at most.
const LITVM_RPC = 'https://rpc.testnet.liteforge.zeeve.net/';

const trustedzones = (nodenithy, pynithy) => Object.freeze({ Nodenithy: nodenithy, Pynithy: pynithy });

// The twin of `of`: its chain, its fees and its trustedzones with -unsafe
// after them, and no address.
const twin = (of, displayName) => row({
  name: displayName.replace(/ /g, '_'),
  displayName,
  chainId: of.chainId,
  rpcUrl: of.rpcUrl,
  runnerNetwork: of.runnerNetwork,
  twinOf: of.name,
  trustedzones: trustedzones(`${of.trustedzones.Nodenithy}-unsafe`, `${of.trustedzones.Pynithy}-unsafe`),
  networkType: 'testnet',
  fees: of.fees,
});

const BLOXBERG_TESTNET = row({
  name: 'Bloxberg_Testnet',
  displayName: 'Bloxberg Testnet',
  chainId: 8995,
  rpcUrl: BLOXBERG_RPC,
  runnerNetwork: 'BLOXBERG',
  // PoX 2.0 (VERSION() answers "2.0") of 2026-12-22 with its ECImageRegistryV4,
  // its SessionRegistry, ValidatorRegistry and EnclaveStateRegistry.
  pox: '0x692De5b4AB4f782a97CCBf795903824710D4DB71',
  imageRegistry: '0xB7542D799ACcC15b9d30254213C5FCB785402EBD',
  sessionRegistry: '0xD072e75294549d4b0b418B72fFe08Edc659896c4',
  rulesForm: 2,
  validatorRegistry: '0xb45C727484870C93Df477f1C6e93F6449f3ad76A',
  stateRegistry: '0x375C4812Da3E13eE62F09bf3B12AB6067DbD238e',
  trustedzones: trustedzones('etny-nodenithy-testnet-pox20', 'etny-pynithy-testnet-pox20'),
  tag: 'bloxberg_testnet_pox20',
  fees: BLOXBERG_FEES,
});

const POLYGON_AMOY_TESTNET = row({
  name: 'Polygon_Amoy_Testnet',
  displayName: 'Polygon Amoy Testnet',
  chainId: 80002,
  rpcUrl: AMOY_RPC,
  runnerNetwork: 'POLYGON',
  trustedzones: trustedzones('ecld-nodenithy-amoy-pox20', 'ecld-pynithy-amoy-pox20'),
  fees: AMOY_FEES,
});

const IOTEX_TESTNET = row({
  name: 'IoTeX_Testnet',
  displayName: 'IoTeX Testnet',
  chainId: 4690,
  rpcUrl: IOTEX_RPC,
  runnerNetwork: 'IOTEX',
  trustedzones: trustedzones('ecld-nodenithy-iotex-testnet-pox20', 'ecld-pynithy-iotex-testnet-pox20'),
  fees: IOTEX_FEES,
});

const ETHEREUM_SEPOLIA = row({
  name: 'Ethereum_Sepolia',
  displayName: 'Ethereum Sepolia',
  chainId: 11155111,
  rpcUrl: SEPOLIA_RPC,
  runnerNetwork: 'SEPOLIA',
  trustedzones: trustedzones('ecld-nodenithy-ethereum-sepolia-pox20', 'ecld-pynithy-ethereum-sepolia-pox20'),
  fees: SEPOLIA_FEES,
});

const LITVM_LITEFORGE = row({
  name: 'LitVM_LiteForge',
  displayName: 'LitVM LiteForge',
  chainId: 4441,
  rpcUrl: LITVM_RPC,
  runnerNetwork: 'LITVM',
  trustedzones: trustedzones('ecld-nodenithy-litvm-testnet-pox20', 'ecld-pynithy-litvm-testnet-pox20'),
  fees: LITVM_FEES,
});

// In the order ecld-init offers them.
const ROWS = Object.freeze([
  BLOXBERG_TESTNET,
  POLYGON_AMOY_TESTNET,
  IOTEX_TESTNET,
  ETHEREUM_SEPOLIA,
  LITVM_LITEFORGE,
  twin(BLOXBERG_TESTNET, 'Bloxberg Testnet Unsafe'),
  twin(LITVM_LITEFORGE, 'LitVM LiteForge Unsafe'),
  twin(ETHEREUM_SEPOLIA, 'Ethereum Sepolia Unsafe'),
  twin(POLYGON_AMOY_TESTNET, 'Polygon Amoy Testnet Unsafe'),
]);

// The row of `name`, read without regard to its case; null for a name of no row.
function rowOf(name) {
  const wanted = String(name == null ? '' : name).toUpperCase();
  return ROWS.find((r) => r.name.toUpperCase() === wanted) || null;
}

// The refusal of a name of no row.
function unknownNetwork(name) {
  const known = ROWS.map((r) => r.name).join(', ');
  return `'${name == null ? '' : name}' is not a network of this release, which builds for the PoX 2.0 networks ${known} alone. `
    + `A project of another network is built and published with the 1.x package: ${ONE_X_PACKAGE}`;
}

// The row of `name`; throws the refusal of a name of no row.
function requireRow(name) {
  const found = rowOf(name);
  if (found === null) throw new Error(unknownNetwork(name));
  return found;
}

// The trustedzone image name of `found` on the road `serviceType`
// (SERVICE_TYPE: Nodenithy or Pynithy).
function trustedzoneOf(found, serviceType) {
  const name = found.trustedzones[serviceType];
  if (!name) throw new Error(`${found.displayName} holds no trustedzone of the template ${serviceType}`);
  return name;
}

// Whether saved state is on: ESR_ENABLED of 1, true or yes, in any case.
const stateOn = (env) => /^(1|true|yes)$/i.test(String((env || {}).ESR_ENABLED || '').trim());

module.exports = { ONE_X_PACKAGE, ROWS, rowOf, unknownNetwork, requireRow, trustedzoneOf, stateOn };
