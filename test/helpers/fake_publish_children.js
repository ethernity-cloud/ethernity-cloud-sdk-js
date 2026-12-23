// Preloaded with `node -r` into publish.js: no child process starts and no
// chain is reached. execSync answers the image_registry.js action publish.js
// runs before its runner as a registry would for a usable key
// (validateAddress "OK") and prints, on stderr, the action and the SHA-256 of
// the PRIVATE_KEY of the environment it was given; spawn prints, on stdout,
// the program it was asked to start and the SHA-256 of the PRIVATE_KEY of its
// environment, and exits 0. The chain publish.js reads itself is
// test/helpers/standin_chain.js on the state of the file ECLD_STANDIN_CHAIN
// names, where it names none the bloxberg testnet's cut (cutState) with the
// wallet of Hardhat's first default key holding one coin.
'use strict';

const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ethers } = require('ethers');
const standinChain = require('./standin_chain.js');

const digest = (value) => (value === undefined ? 'unset' : crypto.createHash('sha256').update(value).digest('hex'));

let chainFile = process.env.ECLD_STANDIN_CHAIN;
if (!chainFile) {
  chainFile = path.join(os.tmpdir(), `ecld-standin-chain-${process.pid}.json`);
  fs.writeFileSync(chainFile, JSON.stringify(standinChain.cutState({ '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266': 10n ** 18n })));
  process.on('exit', () => fs.rmSync(chainFile, { force: true }));
}
standinChain.install(ethers, chainFile);

childProcess.execSync = (command, options = {}) => {
  const action = (/"(\w+)"$/.exec(command) || [])[1] || 'unknown';
  process.stderr.write(`execSync ${action} PRIVATE_KEY ${digest((options.env || process.env).PRIVATE_KEY)}\n`);
  if (action === 'validateAddress') return Buffer.from('OK\n');
  throw new Error(`no answer for the action ${action}`);
};

childProcess.spawn = (command, args, options = {}) => {
  process.stdout.write(`spawn ${command} ${args.join(' ')} PRIVATE_KEY ${digest((options.env || {}).PRIVATE_KEY)}\n`);
  process.exit(0);
};
