/* The runner's view of a project's network.
 *
 * BLOCKCHAIN_NETWORK names a row of networks.js, read without regard to its
 * case. The runner is constructed with the word of the row's runner network
 * (the runner's ECAddress.<runnerNetwork>.TESTNET_ADDRESS), the row's chain
 * id and its RPC; a twin is then set to (<runnerNetwork>, 'TESTNET_UNSAFE'),
 * the network that runs only -unsafe trustedzones. The table is networks.js
 * alone and the words are the runner's own enums; the enums are an argument
 * because the runner is ESM and this module is loaded from CJS (ecld-run)
 * and ESM (a dApp's preStart) alike. */

'use strict';

const networks = require('./networks.js');

/* The network `name` names: { key, row, network, known }. `key` is the
 * row's name, `network` { address, chainId, rpcUrl, unsafe } (`unsafe` the
 * (network, type) of setNetwork on a twin, null on any other row); `row` and
 * `network` are null for a name of no row. `known` lists the rows' names. */
function networkFor({ ECAddress }, name) {
  const known = networks.ROWS.map((r) => r.name);
  const row = networks.rowOf(name);
  if (row === null) return { key: String(name == null ? '' : name), row: null, network: null, known };
  return {
    key: row.name,
    row,
    network: {
      address: ECAddress[row.runnerNetwork].TESTNET_ADDRESS,
      chainId: row.chainId,
      rpcUrl: row.rpcUrl,
      unsafe: row.twinOf ? [row.runnerNetwork, 'TESTNET_UNSAFE'] : null,
    },
    known,
  };
}

/* The -unsafe network (a twin of networks.js) a network token names, or
 * whose row it is the twin of; null when the network has no -unsafe
 * variant. */
function unsafeVariant(raw) {
  const row = networks.rowOf(String(raw || '').trim().replace(/\s+/g, '_'));
  if (row === null) return null;
  if (row.twinOf) return row.name;
  const twin = networks.ROWS.find((r) => r.twinOf === row.name);
  return twin ? twin.name : null;
}

module.exports = { networkFor, unsafeVariant };
