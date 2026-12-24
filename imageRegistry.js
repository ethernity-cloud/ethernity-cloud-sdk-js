'use strict';

/* ecld-init's and ecld-publish's calls of a network's image registry
 * (ECImageRegistryV4, the row's imageRegistry in networks.js), and the
 * command line both run/image_registry.js copies run:
 *
 *   node run/image_registry.js <network> <name> <version> <action>
 *
 * with the wallet's key in PRIVATE_KEY of the environment, never on the
 * command line. The network is the first argument where a name is given
 * too, else BLOCKCHAIN_NETWORK; a name of no row ends the command with the
 * list of the rows and the 1.x line, and a row that holds no image registry
 * ends it with no read made. */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const networks = require('./networks.js');
const poxCheck = require('./poxCheck.js');
const fees = require('./fees.js');
const { noKeySets } = require('./publishChecks.js');
const { untilCurrent, waitForKeySet } = require('./registration.js');
const { isRevert, revertReason } = require('./revert.js');
const { seedingOpen, seedingRefusal } = require('./registrySeeding.js');
const { EPC_SETTING, epcUnitsOfSetting, recordEpcNeed } = require('./registryEpc.js');
const registryKeySet = require('./registryKeySet.js');
const { keyRefusal } = require('./privateKey.js');

const REGISTRY_ABI = JSON.parse(fs.readFileSync(path.join(__dirname, 'nodenithy', 'run', 'image_registry.abi'), 'utf8'));
// The state registry's view of the keys an enclave committed
// (pox-smart-contract-litvm abi/EnclaveStateRegistry.json keyCount).
const KEY_COUNT_ABI = ['function keyCount(address enclave) view returns (uint256)'];

// A private key given with or without its 0x prefix, with it.
const keyOf = (privateKey) => (privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`);

// "OK" where `privateKey`, the value of PRIVATE_KEY, is a private key of the
// form privateKey.js holds a key to, else the one sentence that refuses it,
// which holds nothing of the value. No library is handed the value to tell
// it.
function keyCheck(privateKey) {
  return keyRefusal('PRIVATE_KEY', privateKey) || 'OK';
}

// REWARD_ADDRESS of `env`: where the image's developer fee is paid when not
// the publishing wallet, or '' when unset. The registry refuses the zero
// address, so it is refused here before any transaction.
function rewardAddressFromEnv(env) {
  const rewardAddress = String(env.REWARD_ADDRESS || '').trim();
  if (!rewardAddress) return '';
  if (!ethers.utils.isAddress(rewardAddress)) throw new Error(`REWARD_ADDRESS ${rewardAddress} is not an address`);
  if (rewardAddress.toLowerCase() === ethers.constants.AddressZero) {
    throw new Error('REWARD_ADDRESS is the zero address; leave it empty to be paid at the publishing wallet');
  }
  return rewardAddress;
}

class ImageRegistry {
  // The image registry of `row`, signing with `privateKey` (a random wallet
  // where none is given), read and written through the row's RPC. A key
  // that is given and is no private key (keyCheck) throws its sentence
  // before anything is built.
  constructor(row, privateKey) {
    const refused = privateKey ? keyCheck(privateKey) : 'OK';
    if (refused !== 'OK') throw new Error(refused);
    this.row = row;
    this.address = row.imageRegistry;
    this.provider = new ethers.providers.JsonRpcProvider({ url: row.rpcUrl, timeout: 30000 });
    this.acct = privateKey ? new ethers.Wallet(keyOf(privateKey), this.provider) : ethers.Wallet.createRandom().connect(this.provider);
    this.contract = new ethers.Contract(this.address, REGISTRY_ABI, this.acct);
  }

  // Send `method(...args)` from the publishing wallet. It is simulated
  // first, so a call the registry refuses stops here with the registry's
  // reason, then sent with its gas estimate plus 30% (what a registry write
  // costs depends on the pending list, which other publishers change between
  // the estimate and the block) at the row's fee (fees.js sendFee).
  async write(method, ...args) {
    try {
      await this.contract.callStatic[method](...args);
    } catch (e) {
      throw new Error(`the image registry refuses ${method}: ${revertReason(e, this.contract.interface)}`);
    }
    const gas = await this.contract.estimateGas[method](...args);
    const fee = await fees.sendFee(this.provider, this.row);
    const tx = await this.contract[method](...args, { gasLimit: gas.mul(13).div(10), ...fee });
    const receipt = await this.provider.waitForTransaction(tx.hash);
    console.log('transaction receipt: ', tx.hash);
    if (receipt.status !== 1) throw new Error(`${method} reverted (${tx.hash})`);
  }

  // Whether the registry holds suite-2 key sets: imageKeySet("", 2) answers
  // bytes, empty on ECImageRegistryV4; a registry before it reverts or
  // answers no data. A read the node does not answer throws.
  async holdsKeySets() {
    try {
      await this.contract.imageKeySet('', 2);
      return true;
    } catch (e) {
      if (isRevert(e)) return false;
      throw e;
    }
  }

  // The wallet that owns the securelock name `imageName` (the zero address
  // while nobody does). Only the owner publishes under the name, and a name
  // and its -unsafe twin have one owner.
  async imageNameOwner(imageName) {
    return this.contract.imageNameOwner(imageName);
  }

  // Whether the registry holds the image `ipfsHash`.
  async registered(ipfsHash) {
    const details = await this.contract.imageDetails(ipfsHash);
    return details.owner !== ethers.constants.AddressZero;
  }

  // The number of keys the enclave wallet `wallet` committed in the row's
  // state registry (keyCount), a bigint.
  async stateKeyCount(wallet) {
    const registry = new ethers.Contract(this.row.stateRegistry, KEY_COUNT_ABI, this.provider);
    return BigInt((await registry.keyCount(ethers.utils.getAddress(wallet))).toString());
  }

  // Where the image's developer fee is paid. The registry records the
  // publishing wallet at registration; only the image's owner changes it.
  // Read directly after the registration, `Image not found` is an answer
  // from the state before it and is read again (registration.js
  // untilCurrent, `retry` its clock and sleep).
  async setRewardAddress(ipfsHash, rewardAddress, retry = {}) {
    const current = await untilCurrent(() => this.contract.getRewardAddress(ipfsHash),
      (e) => /Image not found/.test(e.reason || e.message || ''), retry);
    if (current.toLowerCase() === rewardAddress.toLowerCase()) {
      console.log(`Reward address is already ${rewardAddress}`);
      return;
    }
    console.log(`Setting the reward address to ${rewardAddress}`);
    await this.write('changeImageRewardAddress', ipfsHash, rewardAddress);
  }

  // Record the securelock before its certificate exists: name, protocol
  // version v3, compose, session, the publisher's fee and the IPFS node that
  // holds the image (a multiaddr, or ""). A hash this wallet already
  // registered with the same name, compose and session is left as it is; a
  // hash another wallet registered is refused, and so is a name another
  // wallet owns. The record cannot be changed, so a hash registered with
  // another compose or session is refused too: the nodes would fetch the
  // compose the record names.
  async registerImage(ipfsHash, imageName, dockerComposeHash, session, fee, ipfsPeer) {
    const details = await this.contract.imageDetails(ipfsHash);
    if (details.owner !== ethers.constants.AddressZero) {
      if (details.owner.toLowerCase() !== this.acct.address.toLowerCase()) {
        throw new Error(`${ipfsHash} is registered by ${details.owner}, not by this wallet`);
      }
      const differing = [
        ['name', details.name, imageName],
        ['compose', details.dockerComposeHash, dockerComposeHash],
        ['session', details.session, session],
      ].filter(([, recorded, wanted]) => recorded !== wanted);
      if (differing.length) {
        const recorded = differing.map(([field, value]) => `${field} ${value}`).join(', ');
        const wanted = differing.map(([field, , value]) => `${field} ${value}`).join(', ');
        throw new Error(`${ipfsHash} is registered with ${recorded}, and this publish has ${wanted}; run ecld-build to publish a new version`);
      }
      console.log(`${ipfsHash} is already registered`);
      return false;
    }
    const nameOwner = await this.imageNameOwner(imageName);
    if (nameOwner !== ethers.constants.AddressZero && nameOwner.toLowerCase() !== this.acct.address.toLowerCase()) {
      throw new Error(`the image name ${imageName} belongs to ${nameOwner}; publish under another PROJECT_NAME`);
    }
    console.log(`Registering ${imageName} v3 as ${ipfsHash} (compose ${dockerComposeHash}, peer ${ipfsPeer || 'none'})`);
    await this.write('registerImage', ipfsHash, 'v3', imageName, dockerComposeHash, session, Number(fee), ipfsPeer || '');
    return true;
  }

  // Write the certificate of a registered image, once, from the wallet that
  // registered it. A certificate already there is left as it is. The RPC
  // endpoint balances requests over nodes that can lag the chain by several
  // blocks, and a read can fail outright, so an image this publish
  // registered minutes earlier can read as missing, or be refused as "Image
  // not found" by the simulation: both are tried again every 15 seconds for
  // `waitMs` before the image is called missing.
  async setImageCert(ipfsHash, cert, waitMs = 600000) {
    const deadline = Date.now() + waitMs;
    for (;;) {
      let details = null;
      try {
        details = await this.contract.imageDetails(ipfsHash);
      } catch (e) {
        if (Date.now() >= deadline) throw e;
      }
      if (details && details.owner !== ethers.constants.AddressZero) {
        if (details.certPublicKey) {
          if (details.certPublicKey.trim() === cert.trim()) {
            console.log(`The certificate of ${ipfsHash} is already registered`);
            return false;
          }
          throw new Error(`${ipfsHash} already has a certificate, and it differs from the extracted one`);
        }
        try {
          console.log(`Registering the certificate of ${ipfsHash}`);
          await this.write('setImageCert', ipfsHash, cert);
          return true;
        } catch (e) {
          if (!(e.message || '').includes('Image not found') || Date.now() >= deadline) throw e;
        }
      } else if (details && Date.now() >= deadline) {
        throw new Error(`${ipfsHash} is not registered`);
      }
      await new Promise((resolve) => setTimeout(resolve, 15000));
    }
  }
}

// The question of a publish whose version before saved keys.
const EMPTY_STATE_QUESTION = '\tPublish this version with empty saved state? [y/N]: ';

// Before the registration of `ipfsHash` with saved state on (`env`
// ESR_ENABLED), says that the version starts with empty saved state: a new
// version is a new enclave identity with a state wallet of its own. The
// state wallet of the version before is `env`.ESR_WALLET_ADDRESS, which its
// publish took from its harvest; the number of keys it committed in the
// row's state registry (keyCount) is said with it. Where it committed any,
// `ask(question)` is asked where `isTTY` holds, and an answer other than y
// or yes ends the publish with nothing registered; without a terminal the
// publish goes on. Nothing is said with saved state off and for an image
// registered already. Answers null where the publish goes on, else its exit
// status (1): a read of the count that fails ends the publish too. A read of
// the image's record that fails throws.
async function savedStateNotice({ registry, env, ipfsHash, isTTY, ask, log = console.log }) {
  if (!networks.stateOn(env)) return null;
  if (await registry.registered(ipfsHash)) return null;
  log('\t⚠  A new version starts with empty saved state: its enclave is a new identity with a state wallet of its own.');
  const wallet = String(env.ESR_WALLET_ADDRESS || '').trim();
  if (!wallet) {
    log('\t   No state wallet of a version before is recorded in .env.');
    return null;
  }
  let keys;
  try {
    keys = await registry.stateKeyCount(wallet);
  } catch (e) {
    log(`\t✖  Could not read the keys the version before saved (keyCount of ${wallet}): ${e.reason || e.message}`);
    return 1;
  }
  log(`\t   The version before saved ${keys} key(s) under its state wallet ${wallet}; they stay readable by that version alone.`);
  if (keys === 0n || !isTTY) return null;
  const answer = String(await ask(EMPTY_STATE_QUESTION)).trim().toLowerCase();
  if (answer === 'y' || answer === 'yes') return null;
  log('\t✖  Nothing was registered.');
  return 1;
}

// The row the command line names: the first argument where a name is given
// too, else BLOCKCHAIN_NETWORK. A name of no row and a row without an image
// registry print why and give null.
function rowOfCommand(networkName, projectName, env) {
  const name = networkName && projectName ? networkName : env.BLOCKCHAIN_NETWORK;
  const row = networks.rowOf(name);
  if (row === null) {
    console.error(`ERROR: ${networks.unknownNetwork(name)}`);
    return null;
  }
  if (!row.imageRegistry) {
    console.error(`ERROR: ${poxCheck.noContract(row)}`);
    return null;
  }
  return row;
}

// The command line of run/image_registry.js: `argv` its arguments, `env`
// its environment. Ends the process with the action's status. A PRIVATE_KEY
// that is set and is no private key ends it with status 1 and the sentence
// keyCheck gives, before any read.
async function main(argv, env) {
  const [networkName, projectName, version, action] = argv;
  const privateKey = env.PRIVATE_KEY || '';
  const row = rowOfCommand(networkName, projectName, env);
  if (row === null) process.exit(1);
  try {
    const imageRegistry = new ImageRegistry(row, privateKey);
    const registryAddress = imageRegistry.address;
    // stderr: callers read an action's result from stdout.
    console.error('imageRegistryAddress: ', registryAddress);
    // The certificate of the newest certified image of the trustedzone name.
    if (action === 'getTrustedZoneCert') {
      try {
        const latest = await imageRegistry.contract.getLatestTrustedZoneImageCertPublicKey(projectName, version);
        console.log(latest[1]);
      } catch (e) {
        console.error(`No trustedzone ${projectName} (${version}) in image registry ${registryAddress}: ${e.reason || e.message}`);
      }
      process.exit(0);
    }
    // The CAS session name recorded for the trustedzone name's newest
    // image: what the compose's SCONE_CONFIG_ID for the trustedzone names.
    if (action === 'getTrustedZoneSession') {
      const latest = await imageRegistry.contract.getLatestTrustedZoneImageCertPublicKey(projectName, version);
      console.log(await imageRegistry.contract.getTrustedZoneImageSession(latest[0]));
      process.exit(0);
    }
    // Exits 1 with the refusal while the registry is seeding its securelock
    // name owners (registrySeeding.js), and when its answer cannot be read;
    // 0 when it takes registrations.
    if (action === 'checkSeeding') {
      let seeding;
      try {
        seeding = await seedingOpen(imageRegistry.provider, registryAddress);
      } catch (e) {
        console.error(`Could not read whether the image registry ${registryAddress} is seeding: ${e.reason || e.message}`);
        process.exit(1);
      }
      if (seeding) {
        console.error(`Error: ${seedingRefusal(registryAddress)}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // Exits 1 with the refusal where the registry holds no suite-2 key sets,
    // and where its answer cannot be read.
    if (action === 'checkKeySets') {
      let holds;
      try {
        holds = await imageRegistry.holdsKeySets();
      } catch (e) {
        console.error(`Could not read the image registry ${registryAddress}: ${e.reason || e.message}`);
        process.exit(1);
      }
      if (!holds) {
        console.error(`Error: ${noKeySets(registryAddress)}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // Record the image before its certificate: IPFS_HASH,
    // IPFS_DOCKER_COMPOSE_HASH, PROJECT_NAME (the name registered),
    // ENCLAVE_NAME_SECURELOCK (the session), DEVELOPER_FEE and IPFS_PEER
    // (the publish's node) come from the environment.
    if (action === 'registerImage') {
      try {
        const rewardAddress = rewardAddressFromEnv(env);
        await imageRegistry.registerImage(env.IPFS_HASH || '', env.PROJECT_NAME || '', env.IPFS_DOCKER_COMPOSE_HASH || '',
          env.ENCLAVE_NAME_SECURELOCK || '', env.DEVELOPER_FEE || '0', env.IPFS_PEER || '');
        if (rewardAddress) await imageRegistry.setRewardAddress(env.IPFS_HASH || '', rewardAddress);
      } catch (e) {
        console.error(`Could not register the image: ${e.reason || e.message}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // Record the EPC need ECLD_EPC_MIB states for the registered image
    // IPFS_HASH (registryEpc.js recordEpcNeed): exits 1 when a need recorded
    // already differs, when the write is refused and when the registry's
    // answer cannot be read.
    if (action === 'recordEpcNeed') {
      try {
        // Simulated directly after the registration, ImageEpcRefused(hash,
        // 1) is an answer from the state before it, and is made again.
        const refusedOne = `ImageEpcRefused(${env.IPFS_HASH || ''}, 1)`;
        const told = await recordEpcNeed(imageRegistry.provider, registryAddress,
          env.IPFS_HASH || '', epcUnitsOfSetting(env[EPC_SETTING]),
          (method, ...args) => untilCurrent(() => imageRegistry.write(method, ...args), (e) => e.message.endsWith(refusedOne)));
        if (told) console.log(told);
      } catch (e) {
        console.error(`Error: ${e.message}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // The suite-2 key set of the registered image IPFS_HASH on the road
    // SUITE2_KEY_SET_ROAD (registryKeySet.js), the key SUITE2_PUBLIC_KEY
    // (hex) the harvest gave: on the attested road the members' record of
    // the session ENCLAVE_NAME_SECURELOCK at the key store of the row's
    // ValidatorRegistry, waited for; the value built and written with
    // setImageKeySet, or left where the registry holds it. Exits 1 with why
    // when a step refuses and when a read is not answered.
    if (action === 'writeKeySet') {
      try {
        const road = env.SUITE2_KEY_SET_ROAD;
        const key = Buffer.from(env.SUITE2_PUBLIC_KEY || '', 'hex');
        let record = null;
        if (road === registryKeySet.ROADS.attested) {
          record = await registryKeySet.waitForRecord(() => registryKeySet.membersRecord(
            imageRegistry.provider, row.validatorRegistry, env.ENCLAVE_NAME_SECURELOCK));
        }
        const value = registryKeySet.keySetValue(road, key, record);
        if (value instanceof Error) throw value;
        const hash = env.IPFS_HASH || '';
        const done = await registryKeySet.writeKeySet(imageRegistry.provider, registryAddress, hash, value,
          (method, ...args) => imageRegistry.write(method, ...args));
        console.log(`The suite-2 key set of ${hash} is ${done} (keyVersion ${value.readUInt32BE(6)}).`);
        // Read back until it is the value written (a replica behind answers
        // the state before the write), then held to the readers' checks.
        console.log(await waitForKeySet(() => registryKeySet.heldKeySet(imageRegistry.provider, registryAddress, hash), hash, value,
          { digest: (bytes) => crypto.createHash('sha256').update(bytes).digest('hex') }));
        const refusal = await registryKeySet.readerRefusal(imageRegistry.provider, registryAddress, row.validatorRegistry, road, hash, value);
        if (refusal !== null) {
          console.error(`Error: The image's suite-2 key set fails ${refusal}: the image takes no order`);
          process.exit(1);
        }
        console.log('The image\'s suite-2 key set passes the readers\' checks.');
      } catch (e) {
        console.error(`Error: the suite-2 key set is not written: ${e.message}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // Prints true where the image IPFS_HASH holds its certificate, else
    // false.
    if (action === 'certified') {
      const details = await imageRegistry.contract.imageDetails(env.IPFS_HASH || '');
      console.log(String(Boolean(details.certPublicKey)));
      process.exit(0);
    }
    // Write the certificate SECURELOCK_CERTIFICATE (its PEM block) of the
    // registered image IPFS_HASH.
    if (action === 'setImageCert') {
      try {
        await imageRegistry.setImageCert(env.IPFS_HASH || '', env.SECURELOCK_CERTIFICATE || '');
      } catch (e) {
        console.error(`Could not register the certificate: ${e.reason || e.message}`);
        process.exit(1);
      }
      process.exit(0);
    }
    // Who owns the name: exits 1 where another wallet than the key's does,
    // and with the error printed where the owner cannot be read.
    console.log(`Checking image: '${projectName}' on the ${row.name} blockchain...`);
    let nameOwner;
    try {
      nameOwner = await imageRegistry.imageNameOwner(projectName);
    } catch (e) {
      console.log(`The owner of '${projectName}' could not be read: ${e.reason || e.message}`);
      process.exit(1);
    }
    if (nameOwner === ethers.constants.AddressZero) {
      console.log(`Image: '${projectName}' is available on the ${row.name} blockchain.`);
      process.exit(0);
    }
    if (privateKey && imageRegistry.acct.address.toLowerCase() !== nameOwner.toLowerCase()) {
      console.log(`!!! Image: '${projectName}' is owned by '${nameOwner}'.\nYou are not the account holder of the image.\nPlease change the project name and try again.\n`);
      process.exit(1);
    }
    console.log(`Image: '${projectName}' is owned by '${nameOwner}'.\nIf you are not the account holder, you will not be able to publish your project with the current name. Please change the project name and try again.\n`);
    process.exit(0);
  } catch (e) {
    console.error(`Error: ${e.reason || e.message}`);
    process.exit(1);
  }
}

module.exports = {
  REGISTRY_ABI, KEY_COUNT_ABI, EMPTY_STATE_QUESTION, ImageRegistry, keyCheck, rewardAddressFromEnv, savedStateNotice, rowOfCommand, main,
};
