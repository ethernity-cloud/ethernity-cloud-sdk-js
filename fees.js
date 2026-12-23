'use strict';

/* The fee a gas of a publish's transaction carries, and the ceiling above
 * which none is built.
 *
 * A row of legacy transactions (networks.js fees.eip1559 false) sends at the
 * row's gas price, and the variable below is not read for it. On an EIP-1559
 * row maxFeePerGas is the latest block's base fee and a tenth of it, plus
 * the row's priority fee; its ceiling is ECLD_MAX_FEE_PER_GAS, a positive
 * whole number of gwei in up to 30 digits, where that is set and not empty,
 * else the row's maxFeePerGasGwei, and no transaction is built above it. The
 * image registry's sends (run/image_registry.js write), the SessionRegistry's
 * (cas/session_registry.js send) and the balance ecld-publish holds before
 * its first send (publish.js) take their fee here. */

const { ethers } = require('ethers');

const MAX_FEE_VARIABLE = 'ECLD_MAX_FEE_PER_GAS';
// The gas of a publish's sends: the image's registration and EPC need, the
// session, the key set, the certificate, the reward address and the link,
// counted for the bloxberg testnet. One figure for every publish: a publish
// that goes on where one stopped sends less.
const PUBLISH_GAS = 4000000;

class FeeCeilingError extends Error {}

const gwei = (text) => ethers.utils.parseUnits(String(text), 'gwei');

// `wei` in gwei as exact decimal text, without trailing zeros.
function gweiText(wei) {
  const text = ethers.utils.formatUnits(ethers.BigNumber.from(wei), 'gwei');
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// { ceiling, fromVariable }: the ceiling of maxFeePerGas on `row` in wei, and
// whether MAX_FEE_VARIABLE of `env` set it. The variable, set and not empty,
// is the ceiling in gwei: ASCII decimal digits, at most 30, naming a number
// above zero; any other value throws FeeCeilingError naming it.
function maxFeeCeiling(row, env = process.env) {
  const value = env[MAX_FEE_VARIABLE] === undefined ? '' : String(env[MAX_FEE_VARIABLE]);
  if (value === '') return { ceiling: gwei(row.fees.maxFeePerGasGwei), fromVariable: false };
  const ceiling = /^[0-9]{1,30}$/.test(value) ? gwei(value) : ethers.constants.Zero;
  if (ceiling.isZero()) {
    throw new FeeCeilingError(`${MAX_FEE_VARIABLE} is '${value}', not a positive whole number of gwei in up to 30 digits alone `
      + '(the ceiling of the fee per gas); unset it for the network\'s default');
  }
  return { ceiling, fromVariable: true };
}

// The fee fields of a send on `row` at the latest block `provider` reads: a
// legacy row's { gasPrice }; on an EIP-1559 row { type: 2, maxFeePerGas,
// maxPriorityFeePerGas }, maxFeePerGas the base fee and a tenth of it plus
// the priority fee. A maxFeePerGas above the ceiling throws FeeCeilingError
// with the base fee, the fee, the ceiling and what set it; the ceiling is
// decided before the block is read.
async function sendFee(provider, row, env = process.env) {
  if (!row.fees.eip1559) return { gasPrice: gwei(row.fees.gasPriceGwei) };
  const { ceiling, fromVariable } = maxFeeCeiling(row, env);
  const block = await provider.getBlock('latest');
  const baseFee = ethers.BigNumber.from(block.baseFeePerGas || 0);
  const priority = gwei(row.fees.maxPriorityFeePerGasGwei);
  const maxFee = baseFee.mul(11).div(10).add(priority);
  if (maxFee.gt(ceiling)) {
    const limit = fromVariable
      ? `the ceiling of ${gweiText(ceiling)} gwei that ${MAX_FEE_VARIABLE} sets`
      : `the network's default ceiling of ${gweiText(ceiling)} gwei (${MAX_FEE_VARIABLE} sets another, in whole gwei)`;
    throw new FeeCeilingError(`${row.displayName}: a base fee of ${gweiText(baseFee)} gwei puts the fee per gas `
      + `at ${gweiText(maxFee)} gwei, above ${limit}`);
  }
  return { type: 2, maxFeePerGas: maxFee, maxPriorityFeePerGas: priority };
}

// The most a gas of a send on `row` costs, in wei: the ceiling of
// maxFeePerGas on an EIP-1559 row, the row's gas price on a legacy one.
function feeCeiling(row, env = process.env) {
  return row.fees.eip1559 ? maxFeeCeiling(row, env).ceiling : gwei(row.fees.gasPriceGwei);
}

// The most the sends of a publish on `row` cost, in wei: PUBLISH_GAS at the
// fee ceiling.
const publishCost = (row, env = process.env) => feeCeiling(row, env).mul(PUBLISH_GAS);

// Why a wallet `address` holding `balance` wei cannot pay a publish on
// `row`, or null where it can.
function balanceRefusal(row, address, balance, env = process.env) {
  const cost = publishCost(row, env);
  if (ethers.BigNumber.from(balance).gte(cost)) return null;
  return `Insufficient gas: the wallet ${address} holds ${ethers.utils.formatEther(balance)} of the network's coin, `
    + `and the publish's ${PUBLISH_GAS.toLocaleString('en-US')} gas at the fee ceiling of ${gweiText(feeCeiling(row, env))} gwei `
    + `costs up to ${ethers.utils.formatEther(cost)}.`;
}

module.exports = {
  MAX_FEE_VARIABLE, PUBLISH_GAS, FeeCeilingError, gweiText, maxFeeCeiling, sendFee, feeCeiling, publishCost, balanceRefusal,
};
