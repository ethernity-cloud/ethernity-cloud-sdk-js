/* The runner's view of a project's network.
 *
 * BLOCKCHAIN_NETWORK, as ecld-init writes it (spaces -> underscores), names a
 * network; the runner is constructed with that network's token ADDRESS, the
 * chain id of a testnet whose token address other testnets share, and for an
 * -unsafe network is set to the (network, type) that runs only -unsafe
 * trustedzones. A PoX 1.0 testnet network (cas/config.js POX10_TESTNETS) is
 * the runner's (network, type) of its ECPox10TestnetConfig entry,
 * ('BLOXBERG', 'TESTNET_POX10') and ('POLYGON', 'AMOY_POX10'), set on a
 * runner constructed with the entry's token: Polygon Amoy's is the token of
 * the PoX 2.0 network, so the name is what puts the runner on the PoX 1.0
 * network. The -unsafe network of a PoX 1.0 testnet network is constructed
 * the same way and set to the runner's -unsafe type of the entry,
 * ('BLOXBERG', 'TESTNET_POX10_UNSAFE') and ('POLYGON', 'AMOY_POX10_UNSAFE').
 * The table is built from the runner's own enums so the two cannot
 * drift; the enums are an argument because the runner is ESM and this module
 * is loaded from CJS (ecld-run) and ESM (a dApp's preStart) alike. Shared by
 * ecld-run and the Hello World template's src/preStart.mjs. */

'use strict';

const casConfig = require('./cas/config.js');

/* Accepts a few spellings per network. Returns the normalised key, the
 * network ({ address, chainId?, unsafe?, pox10? }) or null, and the known keys; rpcUrl names
 * the RPC of a network whose token the runner cannot key an RPC by. unsafe
 * and pox10 are the (network, type) the runner is set to. The PoX 1.0 testnet
 * networks are known with a runner that carries their table,
 * ECPox10TestnetConfig (1.9.0 and later), and their -unsafe networks with a
 * runner whose ECNetwork names the -unsafe types (1.10.0 and later). */
function networkFor({ ECAddress, ECNetwork, ECNetworkByChainId, ECPox10TestnetConfig }, raw) {
  const key = String(raw || '').trim().toUpperCase().replace(/\s+/g, '_');
  const bloxbergTestnet = { address: ECAddress.BLOXBERG.TESTNET_ADDRESS };
  const amoy = { address: ECAddress.POLYGON.TESTNET_ADDRESS };
  const sepolia = { address: ECAddress.SEPOLIA.TESTNET_ADDRESS, chainId: ECNetworkByChainId.SEPOLIA.TESTNET, rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com' };
  const litvm = { address: ECAddress.LITVM.TESTNET_ADDRESS, chainId: ECNetworkByChainId.LITVM.TESTNET, rpcUrl: 'https://rpc.testnet.liteforge.zeeve.net/' };
  const table = {
    BLOXBERG_TESTNET: bloxbergTestnet,
    BLOXBERG_TESTNET_UNSAFE: { ...bloxbergTestnet, unsafe: ['BLOXBERG', 'TESTNET_UNSAFE'] },
    BLOXBERG_MAINNET: { address: ECAddress.BLOXBERG.MAINNET_ADDRESS },
    POLYGON_MAINNET: { address: ECAddress.POLYGON.MAINNET_ADDRESS },
    POLYGON_AMOY: amoy,
    POLYGON_AMOY_TESTNET: amoy,
    POLYGON_AMOY_UNSAFE: { ...amoy, unsafe: ['POLYGON', 'TESTNET_UNSAFE'] },
    POLYGON_AMOY_TESTNET_UNSAFE: { ...amoy, unsafe: ['POLYGON', 'TESTNET_UNSAFE'] },
    IOTEX_TESTNET: { address: ECAddress.IOTEX.TESTNET_ADDRESS, chainId: ECNetworkByChainId.IOTEX.TESTNET, rpcUrl: 'https://babel-api.testnet.iotex.io' },
    ETHEREUM_SEPOLIA: sepolia,
    SEPOLIA: sepolia,
    ETHEREUM_SEPOLIA_UNSAFE: { ...sepolia, unsafe: ['SEPOLIA', 'TESTNET_UNSAFE'] },
    LITVM_LITEFORGE: litvm,
    LITVM: litvm,
    LITVM_LITEFORGE_UNSAFE: { ...litvm, unsafe: ['LITVM', 'TESTNET_UNSAFE'] },
  };
  if (ECPox10TestnetConfig) {
    const { BLOXBERG, POLYGON } = ECPox10TestnetConfig;
    table.BLOXBERG_TESTNET_POX10 = { address: BLOXBERG.tokenAddress, pox10: ['BLOXBERG', BLOXBERG.networkType] };
    table.POLYGON_AMOY_POX10 = { address: POLYGON.tokenAddress, pox10: ['POLYGON', POLYGON.networkType] };
    const bloxbergUnsafe = `${BLOXBERG.networkType}_UNSAFE`;
    const polygonUnsafe = `${POLYGON.networkType}_UNSAFE`;
    if (ECNetwork && ECNetwork.BLOXBERG[bloxbergUnsafe] && ECNetwork.POLYGON[polygonUnsafe]) {
      table.BLOXBERG_TESTNET_POX10_UNSAFE = { address: BLOXBERG.tokenAddress, unsafe: ['BLOXBERG', bloxbergUnsafe] };
      table.POLYGON_AMOY_POX10_UNSAFE = { address: POLYGON.tokenAddress, unsafe: ['POLYGON', polygonUnsafe] };
    }
  }
  return { key, network: table[key] || null, known: Object.keys(table) };
}

/* The -unsafe network a network token names, or whose sibling it names; null
 * when the network has no -unsafe variant. */
function unsafeVariant(raw) {
  const key = String(raw || '').trim().replace(/\s+/g, '_');
  if (casConfig.isUnsafeNetwork(key)) return key;
  const variant = Object.keys(casConfig.UNSAFE_NETWORKS)
    .find((name) => casConfig.UNSAFE_NETWORKS[name].toUpperCase() === key.toUpperCase());
  return variant || null;
}

module.exports = { networkFor, unsafeVariant };
