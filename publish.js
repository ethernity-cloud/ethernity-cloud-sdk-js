const fs = require('fs');
const readline = require('readline');
const { execSync, spawn } = require('child_process');
const path = require('path');
// The environment publish.js was started with, before dotenv adds the
// variables of .env to process.env.
const startEnv = { ...process.env };
require('dotenv').config();
const { ethers } = require('ethers');
const casConfig = require('./cas/config.js');
const fees = require('./fees.js');
const { requireNetwork } = require('./poxCheck.js');
const { exitOnHelp } = require('./commandHelp.js');

const NAME_OWNER_ABI = ['function imageNameOwner(string imageName) view returns (address)'];
const MAXIMUM_FEE_ABI = ['function maximumFee() view returns (uint8)'];

// An interrupt, an end or a hang-up signal the publish receives, with a
// terminal or without one, is passed to the run it started, which stops its
// containers and exits through its own listeners (localKubo.js
// exitOnInterrupt); the publish then ends with the run's status.
const forwardSignals = (run) => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => run.kill(signal));
};
const { resolvePrivateKey, promptHidden, readEnvFile, KeyError } = require('./privateKey.js');

// Function to write to .env file
const writeEnv = (key, value) => {
    try {
        const envFile = '.env';
        let envContent = '';

        if (fs.existsSync(envFile)) {
        envContent = fs.readFileSync(envFile, 'utf8');
        const regex = new RegExp(`^${key}=.*`, 'm');
        if (regex.test(envContent)) {
            envContent = envContent.replace(regex, `${key}=${value}`);
        } else {
            envContent += `\n${key}=${value}`;
        }
        } else {
        envContent = `${key}=${value}`;
        }

        fs.writeFileSync(envFile, envContent, 'utf8');
    } catch (error) {
        console.log(error);
    }
  };

// Function to prompt user input
async function prompt(question) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    return new Promise(resolve => rl.question(question, answer => {
        rl.close();
        resolve(answer);
    }));
}

(async () => {
    exitOnHelp('ecld-publish', process.argv.slice(2));
    // The network is checked before anything else (poxCheck.js): a refused
    // network ends the publish before a key is asked for or read.
    const row = await requireNetwork(process.env);
    const { PROJECT_NAME, BLOCKCHAIN_NETWORK, DEVELOPER_FEE, SERVICE_TYPE } = process.env;
    const scriptPath = path.resolve(__dirname, 'nodenithy/run/image_registry.js');
    process.env.NODE_NO_WARNINGS = 1
    // image_registry.js reads the wallet's key from PRIVATE_KEY in its
    // environment, never from its command line.
    const registry = (args, privateKey) => execSync(`node ${scriptPath} ${args}`,
        { env: { ...process.env, PRIVATE_KEY: privateKey } }).toString().trim();
    let result = '';
    const isTTY = Boolean(process.stdin.isTTY);
    // ECLD_PRIVATE_KEY, PRIVATE_KEY, the ENC_PRIVATE_KEY of .env decrypted,
    // or a key entered here and stored encrypted (privateKey.js).
    let privateKey;
    try {
        privateKey = await resolvePrivateKey('publish', {
            env: startEnv, file: readEnvFile('.env'), isTTY,
            prompt, promptHidden, writeEnv, log: (line) => console.log(line),
        });
    } catch (e) {
        if (!(e instanceof KeyError)) throw e;
        if (e.message) console.log(e.message);
        process.exit(e.exitCode);
    }
    // The key when image_registry.js accepts it, else one entered on the
    // terminal until it does.
    const validated = async (key) => {
        result = registry('"" "" "" "validateAddress"', key);
        while (result !== 'OK') {
            console.log(result);
            if (!isTTY) {
                console.log('The private key is not valid and there is no terminal to enter another.');
                process.exit(2);
            }
            key = await prompt('Invalid private key. Please enter a valid private key: ');
            result = registry('"" "" "" "validateAddress"', key);
        }
        return key;
    };
    privateKey = await validated(privateKey);
    const wallet = new ethers.Wallet(privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`);
    const provider = new ethers.providers.JsonRpcProvider({ url: row.rpcUrl, timeout: 30000 });
    // The publisher's fee, in percent of each task's base price: PoX adds it
    // to what the dApp user pays and pays it to the image's reward address.
    // Its bound is the registry's own, maximumFee(), read before anything is
    // started. DEVELOPER_FEE unset or empty is asked on a terminal (an empty
    // answer 0, another that is no whole number from 0 to the bound asked
    // again) and is 0 without one; one that is set and is no such number
    // ends the publish. The fee is written to .env and set in the
    // environment of the run the publish starts.
    let maximumFee;
    try {
        maximumFee = Number(await new ethers.Contract(row.imageRegistry, MAXIMUM_FEE_ABI, provider).maximumFee());
    } catch (e) {
        console.error(`Error: the image registry ${row.imageRegistry} could not be read: ${e.reason || e.message}`);
        process.exit(1);
    }
    const feeOf = (text) => (/^[0-9]{1,3}$/.test(text) && Number(text) <= maximumFee ? String(Number(text)) : null);
    let fee = DEVELOPER_FEE === undefined ? '' : String(DEVELOPER_FEE);
    if (fee === '') {
        if (isTTY) {
            for (;;) {
                const answer = (await prompt(`Your fee as the publisher of this image, in % of each task's base price, 0 to ${maximumFee} (default 0): `)).trim();
                fee = answer === '' ? '0' : feeOf(answer);
                if (fee !== null) break;
                console.log(`${answer} is no whole number from 0 to ${maximumFee}.`);
            }
        } else {
            fee = '0';
            console.log('DEVELOPER_FEE is not set and there is no terminal to ask for it: the fee is 0.');
        }
    } else if (feeOf(fee) === null) {
        console.error(`Error: DEVELOPER_FEE is '${fee}', no whole number from 0 to ${maximumFee}, the most the image registry ${row.imageRegistry} takes (maximumFee()).`);
        process.exit(1);
    } else {
        fee = feeOf(fee);
        console.log('Using PROJECT_NAME, BLOCKCHAIN_NETWORK, DEVELOPER_FEE from .env');
    }
    writeEnv('DEVELOPER_FEE', fee);
    process.env.DEVELOPER_FEE = fee;

    // The balance covers the publish's gas (fees.PUBLISH_GAS) at the fee
    // ceiling, before anything is sent; on an EIP-1559 row the fee per gas
    // of the latest block is held to the ceiling first (fees.js).
    console.log('Checking blockchain for required funds...');
    let balance;
    try {
        if (row.fees.eip1559) await fees.sendFee(provider, row);
        balance = await provider.getBalance(wallet.address);
    } catch (e) {
        console.error(`Error: ${e instanceof fees.FeeCeilingError ? e.message : `the balance of ${wallet.address} could not be read: ${e.reason || e.message}`}`);
        process.exit(1);
    }
    const poor = fees.balanceRefusal(row, wallet.address, balance);
    if (poor !== null) {
        console.error(`Error: ${poor}`);
        process.exit(1);
    }

    // The name's owner, read at every publish: another wallet's name ends
    // the publish, as one whose owner cannot be read does.
    const imageName = casConfig.nameOnNetwork(PROJECT_NAME, BLOCKCHAIN_NETWORK);
    console.log(`Checking if project name ${imageName} is available on ${BLOCKCHAIN_NETWORK} network and ownership...`);
    let nameOwner;
    try {
        nameOwner = await new ethers.Contract(row.imageRegistry, NAME_OWNER_ABI, provider).imageNameOwner(imageName);
    } catch (e) {
        console.error(`Error: the owner of ${imageName} could not be read: ${e.reason || e.message}`);
        process.exit(1);
    }
    if (nameOwner !== ethers.constants.AddressZero && nameOwner.toLowerCase() !== wallet.address.toLowerCase()) {
        console.log(`!!! Image: '${imageName}' is owned by '${nameOwner}'.\nYou are not the account holder of the image.\nPlease change the project name and try again.\n`);
        process.exit(1);
    }
    console.log(nameOwner === ethers.constants.AddressZero
        ? `Image: '${imageName}' is available on the ${BLOCKCHAIN_NETWORK} blockchain.`
        : `Image: '${imageName}' is owned by this wallet.`);
    console.log();

    // run.js, and the image_registry.js it runs, read the key from PRIVATE_KEY
    // in their environment: dotenv sets no variable the environment holds.
    if (SERVICE_TYPE === 'Nodenithy') {
        console.log('Adding prerequisites for Nodenithy...');
        // the current process can be exited 'cross-env node ./node_modules/@ethernity-cloud/sdk-js/nodenithy/run.js'
        const run = spawn('node', ['./node_modules/@ethernity-cloud/sdk-js/nodenithy/run.js'], {
            env: { ...process.env, PRIVATE_KEY: privateKey },
            stdio: 'inherit'
        });

        forwardSignals(run);
        run.on('exit', code => {
            console.log('Exit code:', code);
            process.exit(code);
        });
    } else if (SERVICE_TYPE === 'Pynithy') {
        console.log('Adding prerequisites for Pynithy...');
        const run = spawn('node', ['./node_modules/@ethernity-cloud/sdk-js/pynithy/run.js'], {
            env: { ...process.env, PRIVATE_KEY: privateKey },
            stdio: 'inherit'
        });

        forwardSignals(run);
        run.on('exit', code => {
            console.log('Exit code:', code);
            process.exit(code);
        });
    } else {
        console.log('Something went wrong');
        process.exit(1);
    }
})();