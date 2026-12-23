// Preloaded with `node -r` (or NODE_OPTIONS --require) into a command of the
// package: every JsonRpcProvider of the package's ethers answers from the
// stand-in chain (standin_chain.js) on the state of the file
// ECLD_STANDIN_CHAIN names, and no request reaches a network.
'use strict';

const { ethers } = require('ethers');
const { install } = require('./standin_chain.js');

if (!process.env.ECLD_STANDIN_CHAIN) throw new Error('ECLD_STANDIN_CHAIN names no state of the stand-in chain');
install(ethers, process.env.ECLD_STANDIN_CHAIN);
