const fs = require('fs');
const { execSync, execFileSync, spawn } = require('child_process');
require('dotenv').config();
const readline = require('readline');
const casConfig = require('../cas/config.js');
const casResolver = require('../cas/resolver.js');
const sessionRegistry = require('../cas/session_registry.js');
const { ethers } = require('ethers');
const networks = require('../networks.js');
const publishChecks = require('../publishChecks.js');
const registration = require('../registration.js');
const { LocalKubo, ownEndpoint, exitOnInterrupt, PUBLIC_IPFS_HOST } = require('../localKubo.js');
const { LocalRegistry, recordedSecurelockBuild, servedDigest, composeAgainst, buildGateRefusal } = require('../localRegistry.js');
const { EPC_SETTING, epcUnitsOfSetting } = require('../registryEpc.js');
const registryKeySet = require('../registryKeySet.js');
const { ImageRegistry, savedStateNotice } = require('../imageRegistry.js');
const key_set = require('./build/securelock/src/key_set.js');

if (!fs.existsSync('.env')) {
    console.error("Error: .env file not found");
    process.exit(1);
}

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});
// A signal, and the Ctrl+C the readline receives in place of one, end the
// publish through process.exit, so that the 'exit' listeners registered
// below remove its registry and release its Kubo.
exitOnInterrupt(rl);

const promptOptions = (message, options, defaultOption) => {
    return new Promise((resolve) => {
        const askOption = () => {
            rl.question(message, (answer) => {
                const reply = answer.trim().toLowerCase();
                if (reply === '') {
                    console.log(`No option selected. Defaulting to ${defaultOption}.`);
                    resolve(defaultOption);
                } else if (options.includes(reply)) {
                    resolve(reply);
                } else {
                    console.log(`Invalid option "${reply}". Please enter "yes" or "no".`);
                    askOption();
                }
            });
        };
        askOption();
    });
};

const writeEnv = (key, value) => {
    const envFile = `${currentDir}/.env`;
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

    fs.writeFileSync(envFile, envContent);
};

// The project's network (networks.js): a name of no row ends the publish
// with the list of the rows and the 1.x line.
const row = networks.rowOf(process.env.BLOCKCHAIN_NETWORK);
if (row === null) {
    console.error(`Error: ${networks.unknownNetwork(process.env.BLOCKCHAIN_NETWORK)}`);
    process.exit(1);
}
const templateName = networks.trustedzoneOf(row, 'Nodenithy');

// A row with a SessionRegistry is CAS-attested by the ethernity-cas
// validator set: the session is registered on-chain, the enclave is
// provisioned from a validator, and the certificate comes out of the CAS
// session. A twin's enclaves self-sign from MR_ENCLAVE and register no
// session.
const cas = casConfig.casProvisioned(row);
const casTestnet = cas;
// An -unsafe network is a self-signing testnet whose compose carries no LAS;
// its securelock is registered as <project>-unsafe.
const unsafe = casConfig.isUnsafeNetwork(process.env.BLOCKCHAIN_NETWORK);
const securelock = casConfig.nameOnNetwork(process.env.PROJECT_NAME, process.env.BLOCKCHAIN_NETWORK);
// The road of the securelock's suite-2 key set (registryKeySet.js): attested
// on a row with a SessionRegistry, unsafe on a twin; any other row ends the
// publish here, before docker.
let keySetRoad;
try {
    keySetRoad = registryKeySet.keySetRoad(row);
} catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
}

const currentDir = process.cwd();
console.log(`currentDir: ${currentDir}`);
const runDir = `${currentDir}/node_modules/@ethernity-cloud/sdk-js/nodenithy/run`;
process.chdir(runDir);
process.env.REGISTRY_PATH = `${currentDir}/registry`;
const registryPath = process.env.REGISTRY_PATH;

const runDockerCommand = (service) => {
    const command = `docker-compose run --rm -e SCONE_LOG=INFO -e SCONE_HASH=1 ${service}`;
    const output = execSync(command).toString().trim();
    console.log(`Output of ${command}: ${output}`);
    return output.split('\n').filter(line => !/Creating|Pulling|latest|Digest/.test(line)).join('');
};

// Extract the runtime enclave measurement (SCONE_HASH) as a bare 64-hex string.
// Mirrors Python extract_scone_hash: the enclave prints its MRENCLAVE somewhere
// in the SCONE_HASH=1 output; pick the first 64-hex token.
const extractSconeHash = (service) => {
    const output = runDockerCommand(service);
    const m = output.match(/\b[a-fA-F0-9]{64}\b/);
    if (!m) throw new Error(`No SHA256 MRENCLAVE found in ${service} SCONE_HASH output.`);
    return m[0];
};

// Read the MRENCLAVE that was signed at build time (baked into the image as
// /signed_mrenclave.txt by the securelock Dockerfile). Mirrors Python
// extract_signed_mrenclave. Returns '' if the file is absent.
const extractSignedMrenclave = (service) => {
    try {
        const command = `docker-compose -f docker-compose.yml run --rm --no-deps --entrypoint cat ${service} /signed_mrenclave.txt`;
        const output = execSync(command, { stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
        const m = output.match(/\b[a-fA-F0-9]{64}\b/);
        return m ? m[0] : '';
    } catch (e) {
        return '';
    }
};

// The heap the trustedzone was signed with: the SCONE_HEAP of the image the
// build bundled (etny-nodenithy's Dockerfile sets it to the --heap it signs
// with). The compose must name the same value, or SCONE recomputes the
// measurement at load and the CAS refuses the enclave.
const trustedZoneHeapOfImage = (image) => {
    const env = execSync(`docker image inspect ${image} --format "{{range .Config.Env}}{{println .}}{{end}}"`,
        { stdio: ['pipe', 'pipe', 'pipe'] }).toString();
    const m = env.match(/^SCONE_HEAP=(\S+)$/m);
    if (!m) throw new Error(`${image} carries no SCONE_HEAP in its environment`);
    return m[1];
};

const main = async () => {
    process.env.NODE_NO_WARNINGS = 1
    // The securelock heap ecld-build signed it with (part of MRENCLAVE).
    const memory = (process.env.MEMORY_TO_ALLOCATE || '').trim();
    if (!memory) {
        console.error("Error: MEMORY_TO_ALLOCATE is not set in .env; run ecld-build first.");
        process.exit(1);
    }
    // The securelock, the trustedzone and the LAS ecld-build recorded in
    // .env, which the images the project's tree serves are checked against
    // below (localRegistry.js, publishChecks.js). A build that records none
    // of one ends the publish here, before anything is started.
    let recordedBuild;
    let recordedTrustedzone;
    let recordedLas;
    try {
        recordedBuild = recordedSecurelockBuild(process.env);
        recordedTrustedzone = publishChecks.recordedTrustedzoneBuild(process.env);
        recordedLas = publishChecks.recordedLasBuild(process.env, row);
    } catch (e) {
        console.error(`Error: ${e.message}`);
        process.exit(1);
    }
    // The build's target (publishChecks.js): a build that records none, one
    // made for another network or template than the project is set to, and
    // with saved state on one that bakes another state registry than the
    // row's end the publish here, before anything is started.
    const targetRefusal = publishChecks.targetRefusal(process.env, row);
    if (targetRefusal) {
        targetRefusal.forEach((line) => console.error(line));
        process.exit(1);
    }
    // A registry seeding its securelock name owners (ECImageRegistryV4 while
    // seedingOpen() answers true) refuses the securelock's registration with
    // SeedingOpen(): the publish stops here, before anything is started, as
    // it does when the registry's answer cannot be read (image_registry.js
    // checkSeeding prints why).
    try {
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "checkSeeding"`, { stdio: 'inherit', env: { ...process.env, PROJECT_NAME: securelock } });
    } catch (e) {
        process.exit(1);
    }
    // ECLD_EPC_MIB, the EPC the securelock needs in MiB (registryEpc.js): a
    // setting that is not a whole number of 1 to 4,194,240 ends the publish
    // here, before anything is started.
    try {
        epcUnitsOfSetting(process.env[EPC_SETTING]);
    } catch (e) {
        console.error(`Error: ${e.message}`);
        process.exit(1);
    }
    // On the attested road the members record the securelock's key set under
    // its session name followed by /keyset/2: a session name that gets no
    // such record ends the publish here, before the image is registered.
    const sessionRefusal = registryKeySet.sessionNameRefusal(keySetRoad, process.env.ENCLAVE_NAME_SECURELOCK);
    if (sessionRefusal !== null) {
        console.error(`Error: ${sessionRefusal}`);
        process.exit(1);
    }

    // Where the image goes. An IPFS API of the application's own
    // (IPFS_ENDPOINT, with IPFS_TOKEN as its Authorization header when set)
    // takes precedence. Otherwise the publish runs its own Kubo: the public
    // API of ipfs.ethernity.cloud takes no adds or pins without a writer
    // token, and the image is held by this Kubo, peered with the bootnode,
    // until its certificate is on chain.
    let localKubo = null;
    let ipfsApi = process.env.IPFS_ENDPOINT || '';
    let ipfsToken = '';
    if (ownEndpoint(ipfsApi)) {
        ipfsToken = process.env.IPFS_TOKEN || '';
    } else {
        localKubo = new LocalKubo(process.env.PROJECT_NAME);
        // The Kubo is released when the publish ends, on success and on every
        // failure path alike: removed, unless it serves a registered image
        // whose certificate is not on chain (localKubo.serving: set by the
        // takeover of a kept Kubo in start and after the registration below,
        // cleared once the certificate is on chain). Registered before the
        // start, so an exit while the Kubo starts releases it too.
        process.on('exit', () => localKubo.release());
        try {
            await localKubo.start();
        } catch (e) {
            console.error(`Error: ${e.message}`);
            process.exit(1);
        }
        ipfsApi = localKubo.apiUrl;
        console.log(`\t✔  IPFS node for this publish: ${ipfsApi}`);
    }
    // node ../ipfs.mjs against ipfsApi, with the token as IPFS_TOKEN in its
    // environment: the command line is in a failure's message and in the
    // process list. A non-zero exit ends the publish.
    const ipfsEnv = { ...process.env, IPFS_TOKEN: ipfsToken };
    const ipfsCli = (args, stdio) => {
        try {
            return execFileSync(process.execPath, ['../ipfs.mjs', '--host', ipfsApi, ...args], { stdio, env: ipfsEnv });
        } catch (e) {
            console.error(`Error: node ../ipfs.mjs ${args.join(' ')} failed (${e.status != null ? `exit ${e.status}` : (e.signal || e.code)}).`);
            process.exit(1);
        }
    };

    // The CIDs uploadToIpfs gives, from the same add calls with only-hash: the
    // IPFS node stores and announces nothing. Set by hashForIpfs, after which
    // uploadToIpfs refuses an upload that gives other CIDs.
    let expectedCids = null;
    const hashForIpfs = () => {
        const hashOf = (target) => ipfsCli(['--action', 'hash', ...target], ['ignore', 'pipe', 'inherit'])
            .toString().trim().split('\n').pop().trim();
        process.env.IPFS_DOCKER_COMPOSE_HASH = hashOf(['--filePath', 'docker-compose-final.yml']);
        process.env.IPFS_HASH = hashOf(['--folderPath', registryPath]);
        console.log("IPFS_DOCKER_COMPOSE_HASH (before upload): ", process.env.IPFS_DOCKER_COMPOSE_HASH);
        console.log("IPFS_HASH (before upload): ", process.env.IPFS_HASH);
        expectedCids = { image: process.env.IPFS_HASH, compose: process.env.IPFS_DOCKER_COMPOSE_HASH };
    };

    // The compose and the image tree, added through ipfsApi; their CIDs land
    // in IPFS_DOCKER_COMPOSE_HASH / IPFS_HASH (files and environment).
    const uploadToIpfs = () => {
        for (const file of ['IPFS_HASH.ipfs', 'IPFS_DOCKER_COMPOSE_HASH.ipfs']) {
            if (fs.existsSync(file)) fs.unlinkSync(file);
        }
        console.log('Upload docker-compose-final.yml to IPFS');
        ipfsCli(['--action', 'upload', '--filePath', 'docker-compose-final.yml'], ['ignore', 'inherit', 'inherit']);
        if (!fs.existsSync('IPFS_DOCKER_COMPOSE_HASH.ipfs')) {
            console.error("Error: Could not upload docker-compose-final.yml to IPFS, please try again!");
            process.exit(1);
        }
        process.env.IPFS_DOCKER_COMPOSE_HASH = fs.readFileSync('IPFS_DOCKER_COMPOSE_HASH.ipfs', 'utf8').trim();
        console.log("IPFS_DOCKER_COMPOSE_HASH: ", process.env.IPFS_DOCKER_COMPOSE_HASH);
        writeEnv('IPFS_DOCKER_COMPOSE_HASH', process.env.IPFS_DOCKER_COMPOSE_HASH);
        console.log('Upload docker registry to IPFS');
        ipfsCli(['--action', 'upload', '--folderPath', registryPath], ['ignore', 'inherit', 'inherit']);
        if (!fs.existsSync('IPFS_HASH.ipfs')) {
            console.error("Error: Could not upload registry to IPFS, please try again!");
            process.exit(1);
        }
        process.env.IPFS_HASH = fs.readFileSync('IPFS_HASH.ipfs', 'utf8').trim();
        console.log("IPFS_HASH: ", process.env.IPFS_HASH);
        writeEnv('IPFS_HASH', process.env.IPFS_HASH);
        if (expectedCids && (process.env.IPFS_HASH !== expectedCids.image
            || process.env.IPFS_DOCKER_COMPOSE_HASH !== expectedCids.compose)) {
            console.error(`Error: the upload gave ${process.env.IPFS_HASH} (compose ${process.env.IPFS_DOCKER_COMPOSE_HASH}), not the registered ${expectedCids.image} (compose ${expectedCids.compose}).`);
            process.exit(1);
        }
    };

    // The registry serving this build's image tree (<project>/registry), which
    // the local compose names and the measurement and the harvest pull from.
    // Removed when the publish ends, on success and on every failure path
    // alike; registered before the start, so an exit while the registry
    // starts removes it too.
    const localRegistry = new LocalRegistry(process.env.PROJECT_NAME, registryPath);
    process.on('exit', () => localRegistry.stop());
    try {
        await localRegistry.start();
    } catch (e) {
        console.error(`Error: ${e.message}`);
        process.exit(1);
    }
    console.log(`\t✔  This build's image tree is served at ${localRegistry.host}`);
    const dockerOutput = (command) => execSync(command, { stdio: ['pipe', 'pipe', 'pipe'] }).toString();

    // The trustedzone the build bundled, pulled from the tree: the compose
    // names the heap it was signed with.
    execSync(`docker pull ${localRegistry.image('etny-trustedzone')}`, { stdio: 'inherit' });
    const trustedZoneHeap = trustedZoneHeapOfImage(localRegistry.image('etny-trustedzone'));
    console.log(`Trustedzone heap: ${trustedZoneHeap}`);

    // docker-compose.yml, which the publish measures and harvests with, names
    // its images at the registry serving the tree; docker-compose-final.yml,
    // the shipped one, names them at localhost:5000, where a node's registry
    // answers.
    for (const file of ['docker-compose.yml', 'docker-compose-final.yml']) {
        const template = `${file}.tmpl`;
        if (!fs.existsSync(template)) {
            console.error(`Error: ${template} not found!`);
            process.exit(1);
        }
        let content = casConfig.renderCompose(fs.readFileSync(template, 'utf8'), cas, unsafe)
            .replace(/__TRUSTEDZONE_HEAP__/g, trustedZoneHeap)
            .replace(/__MEMORY_TO_ALLOCATE__/g, memory);
        if (file === 'docker-compose.yml') content = composeAgainst(content, localRegistry.host);
        fs.writeFileSync(file, content, 'utf8');
    }

    // The local compose's images, pulled from the registry serving this
    // build's tree, so that the measurement and the harvest run the tree's
    // images and not a tag of the same name left in the docker image store.
    execSync('docker-compose -f docker-compose.yml pull', { stdio: 'inherit' });

    process.env.MRENCLAVE_SECURELOCK = extractSconeHash('etny-securelock');
    console.log(`MRENCLAVE_SECURELOCK: ${process.env.MRENCLAVE_SECURELOCK}`);
    // process.env.MRENCLAVE_TRUSTEDZONE = runDockerCommand('etny-trustedzone');
    // console.log(`MRENCLAVE_TRUSTEDZONE: ${process.env.MRENCLAVE_TRUSTEDZONE}`);
    // process.env.MRENCLAVE_VALIDATOR = runDockerCommand('etny-validator');
    // console.log(`MRENCLAVE_VALIDATOR: ${process.env.MRENCLAVE_VALIDATOR}`);

    // ----- The measured image is this build's -----
    // The local compose names the registry serving this project's own tree,
    // so the measurement is of the image the publish uploads and registers,
    // whatever the machine's localhost:5000 registry holds; the digest and
    // the signed MRENCLAVE ecld-build recorded are checked against the tree's
    // on every network.
    const served = servedDigest(localRegistry.image('etny-securelock'), dockerOutput);
    const refusal = buildGateRefusal(recordedBuild, served, process.env.MRENCLAVE_SECURELOCK);
    if (refusal) {
        refusal.forEach((line) => console.error(line));
        process.exit(1);
    }
    console.log(`\t✔  The measured securelock is this build's image (${served})`);

    // ----- MRENCLAVE match-gate -----
    // The runtime enclave measured just above (SCONE_HASH, with the same env the
    // harvest uses) MUST match the MRENCLAVE that was signed --production at build
    // time (baked into /signed_mrenclave.txt). A mismatch means SCONE recomputed
    // the measurement at load because the runtime enclave-creation params drifted
    // from the signed binary -- and a runtime recompute yields a DEBUG enclave
    // that CAS rejects ("Debug mode is enabled"). Refuse to publish rather than
    // register an untrusted identity on-chain or fail opaquely later.
    if (cas) {
        const signedMrenclave = extractSignedMrenclave('etny-securelock');
        if (!signedMrenclave || signedMrenclave !== process.env.MRENCLAVE_SECURELOCK) {
            console.error(`Error: securelock runtime MRENCLAVE (${process.env.MRENCLAVE_SECURELOCK}) != signed MRENCLAVE (${signedMrenclave}).`);
            console.error('       The runtime enclave differs from the --production-signed binary (SCONE recomputed -> debug).');
            console.error('       Refusing to publish. Rebuild with the current SDK (ecld-build) and retry.');
            process.exit(1);
        }
        console.log('\t✔  MRENCLAVE match-gate passed: runtime enclave matches the --production-signed MRENCLAVE');
    }

    writeEnv('MRENCLAVE_SECURELOCK', process.env.MRENCLAVE_SECURELOCK);
    // writeEnv('MRENCLAVE_TRUSTEDZONE', process.env.MRENCLAVE_TRUSTEDZONE);
    // writeEnv('MRENCLAVE_VALIDATOR', process.env.MRENCLAVE_VALIDATOR);

    const generateEnclaveName = (name) => {
        return name.toUpperCase().replace(/\//g, '_').replace(/-/g, '_');
    };

    const processYamlTemplate = (templateFile, outputFile, replacements) => {
        if (!fs.existsSync(templateFile)) {
            console.error(`Error: Template file ${templateFile} not found!`);
            process.exit(1);
        }

        let content = fs.readFileSync(templateFile, 'utf8');
        for (const [key, value] of Object.entries(replacements)) {
            const regex = new RegExp(`__${key}__`, 'g');
            content = content.replace(regex, value);
        }

        fs.writeFileSync(outputFile, content);
        // console.log(`Contents of ${outputFile}:`);
        // console.log(content);

        console.log("Checking for remaining placeholders:");
        const remainingPlaceholders = content.match(/__.*__/g);
        if (remainingPlaceholders) {
            console.log(remainingPlaceholders.join('\n'));
        } else {
            console.log("No placeholders found.");
        }
    };

    const ENCLAVE_NAME_SECURELOCK = process.env.ENCLAVE_NAME_SECURELOCK;
    console.log(`\nENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
    console.log(`MRENCLAVE_SECURELOCK: ${process.env.MRENCLAVE_SECURELOCK}`);

    // The node flags the build gave the securelock (.env SECURELOCK_NODE_FLAGS,
    // build.mjs): the session's command runs node with the same flags as the
    // image ENTRYPOINT. A .env without the key is a build without flags.
    const nodeFlags = (process.env.SECURELOCK_NODE_FLAGS || '').trim();
    const replacementsSecurelock = {
        MRENCLAVE: process.env.MRENCLAVE_SECURELOCK,
        ENCLAVE_NAME: ENCLAVE_NAME_SECURELOCK,
        NODE_FLAGS: nodeFlags ? `${nodeFlags} ` : '',
        ESR_ENVIRONMENT: casConfig.esrSessionEnvironment(process.env, row)
    };
    if (cas) {
        processYamlTemplate('etny-securelock-test.yaml.tpl', 'etny-securelock-test.yaml', replacementsSecurelock);
        // A session name whose latest version holds another body than this
        // publish's is another build's: registered again, this body would
        // become the name's next version, which the members install in the
        // place of the running image's.
        let inUse;
        try {
            inUse = await sessionRegistry.bodyInUse(row, ENCLAVE_NAME_SECURELOCK, fs.readFileSync('etny-securelock-test.yaml'));
        } catch (e) {
            console.error(`Error: could not read the session's latest version: ${e.reason || e.message}`);
            process.exit(1);
        }
        if (inUse) {
            console.error(`Error: ${publishChecks.sessionInUse(ENCLAVE_NAME_SECURELOCK)}`);
            process.exit(1);
        }
    }

    // On a CAS-attested row the session is registered ON-CHAIN in the
    // ethernity-cas SessionRegistry, which the validator set reads and which
    // accepts no POST. That happens once the image is registered, below: the
    // SessionRegistry takes a securelock session only from the wallet that
    // owns the image name. The members hold the session once they record its
    // key set: the publish waits for that record (up to 1,800 s, a line a
    // minute) before the harvest provisions the enclave from them. A twin
    // has none: a CAS-issued certificate would not match the key the enclave
    // derives.
    const registerSessionOnChain = async () => {
        const registered = await sessionRegistry.register(
            row, process.env.PRIVATE_KEY, fs.readFileSync('etny-securelock-test.yaml'),
            ipfsApi, '', ipfsToken);
        if (localKubo) await localKubo.provide(registered.cid);
        console.log(registered.registered
            ? `\t✔  Session ${registered.name} registered on-chain (body ${registered.cid})`
            : `\t✔  Session ${registered.name} already registered on-chain with this body (${registered.hash})`);
    };
    const recordsProvider = new ethers.providers.JsonRpcProvider({ url: row.rpcUrl, timeout: 30000 });
    const membersHoldSession = (wait) => registration.waitForRecordOfSession(
        () => registryKeySet.membersRecord(recordsProvider, row.validatorRegistry, ENCLAVE_NAME_SECURELOCK),
        ENCLAVE_NAME_SECURELOCK, wait);
    if (!cas) {
        console.log(`\t✔  ${process.env.BLOCKCHAIN_NETWORK}: no CAS session; the securelock self-signs from MR_ENCLAVE`);
    }

    console.log("# Update docker-compose files");

    // On a CAS-attested testnet the compose names the CAS both enclaves are
    // provisioned from and the trustedzone session the ImageRegistry records
    // for this template. docker-compose.yml, which harvests the certificate
    // here, names a validator that answered (or ECLD_CAS_ADDR); the published
    // docker-compose-final.yml names the first validator in registry order,
    // so that a rerun of this publish renders the same compose. The node and
    // the extraction service resolve a CAS again before they run it.
    let casAddr = null;
    let publishedCasAddr = null;
    let trustedZoneSession = null;
    if (casTestnet) {
        casAddr = await casResolver.casAddressFor(row.rpcUrl, row.validatorRegistry);
        publishedCasAddr = await casResolver.publishedCasAddress(row.rpcUrl, row.validatorRegistry);
        console.log(`\t✔  CAS for this network: ${casAddr} (the published compose names ${publishedCasAddr})`);
        trustedZoneSession = execSync(`node ./image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" ${templateName} "v3" "getTrustedZoneSession"`).toString().trim();
        if (!trustedZoneSession) {
            console.error(`ERROR! The ImageRegistry records no trustedzone session for ${templateName}.`);
            process.exit(1);
        }
        console.log(`\t✔  Trustedzone session: ${trustedZoneSession}`);
    }

    const files = ['docker-compose.yml', 'docker-compose-final.yml'];

    files.forEach(file => {
        if (!fs.existsSync(file)) {
            console.error(`Error: ${file} not found!`);
            return;
        }

        console.log(`Processing ${file}`);
        console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
        // console.log(`ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);

        console.log("Checking for placeholders before replacement:");
        const fileContentBefore = fs.readFileSync(file, 'utf8');
        if (fileContentBefore.includes('__ENCLAVE_NAME_SECURELOCK__')) {
            console.log(`__ENCLAVE_NAME_SECURELOCK__ found in ${file}`);
        } else {
            console.log(`Ok, No __ENCLAVE_NAME_SECURELOCK__ found in ${file}`);
        }
        if (fileContentBefore.includes('__ENCLAVE_NAME_TRUSTEDZONE__')) {
            console.log(`__ENCLAVE_NAME_TRUSTEDZONE__ found in ${file}`);
        } else {
            console.log(`No __ENCLAVE_NAME_TRUSTEDZONE__ found in ${file}`);
        }

        // Named only in a CAS-provisioned compose; a self-signing one has no
        // __CAS_ONLY__ lines left.
        const ENCLAVE_NAME_TRUSTEDZONE = casTestnet ? trustedZoneSession : 'ecld-nodenithy-trustedzone-v3-3.0.0';
        let updatedContent = fileContentBefore
            .replace(/__ENCLAVE_NAME_SECURELOCK__/g, ENCLAVE_NAME_SECURELOCK)
            .replace(/__ENCLAVE_NAME_TRUSTEDZONE__/g, ENCLAVE_NAME_TRUSTEDZONE);
        if (casTestnet) {
            const fileCasAddr = file === 'docker-compose-final.yml' ? publishedCasAddr : casAddr;
            updatedContent = updatedContent.replace(/SCONE_CAS_ADDR=scone-cas\.cf/g, `SCONE_CAS_ADDR=${fileCasAddr}`);
        }

        fs.writeFileSync(file, updatedContent, 'utf8');

        console.log("Checking for placeholders after replacement:");
        const fileContentAfter = fs.readFileSync(file, 'utf8');
        if (fileContentAfter.includes('__ENCLAVE_NAME_SECURELOCK__')) {
            console.log(`__ENCLAVE_NAME_SECURELOCK__ still found in ${file}`);
        } else {
            console.log(`Ok, No __ENCLAVE_NAME_SECURELOCK__ found in ${file}`);
        }
        if (fileContentAfter.includes('__ENCLAVE_NAME_TRUSTEDZONE__')) {
            console.log(`__ENCLAVE_NAME_TRUSTEDZONE__ still found in ${file}`);
        } else {
            console.log(`No __ENCLAVE_NAME_TRUSTEDZONE__ found in ${file}`);
        }

        console.log();
    });

    // ----- The bundled trustedzone is this build's and is admitted -----
    // Measured as the securelock is, under the local compose (the heap of
    // the image), it is the image ecld-build pushed into the tree, the
    // measurement it is signed with, and one its network admits: listed by
    // the rules of its session for the service application, on a twin
    // recorded by the newest certificate of its name (publishChecks.js).
    const servedTrustedzone = servedDigest(localRegistry.image('etny-trustedzone'), dockerOutput);
    const measuredTrustedzone = extractSconeHash('etny-trustedzone');
    const tzRefusal = publishChecks.trustedzoneBuildRefusal(recordedTrustedzone, servedTrustedzone,
        measuredTrustedzone, extractSignedMrenclave('etny-trustedzone'));
    if (tzRefusal) {
        tzRefusal.forEach((line) => console.error(line));
        process.exit(1);
    }
    let admission;
    try {
        admission = publishChecks.admissionRefusal({
            row,
            name: templateName,
            measured: measuredTrustedzone,
            session: trustedZoneSession,
            admitted: unsafe ? null : await sessionRegistry.admittedMeasurements(row, trustedZoneSession, 'application'),
            certificate: unsafe ? execSync(`node ./image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" ${templateName} "v3" "getTrustedZoneCert"`).toString().trim() : '',
        });
    } catch (e) {
        console.error(`Error: could not read what the network admits of the trustedzone: ${e.reason || e.message}`);
        process.exit(1);
    }
    if (admission) {
        console.error(`Error: ${admission}.`);
        console.error('       Refusing to publish; run ecld-build again.');
        process.exit(1);
    }
    console.log(`\t✔  The bundled trustedzone is this build's and is admitted (${measuredTrustedzone})`);

    // ----- The LAS is this build's -----
    // On a row that is no twin the tree's LAS is the one ecld-build pushed;
    // a twin's compose runs no LAS, and nothing of one is read.
    const las = publishChecks.lasHold(row, recordedLas, () => servedDigest(localRegistry.image('etny-las'), dockerOutput));
    if (las && las.refused) {
        las.lines.forEach((line) => console.error(line));
        process.exit(1);
    }
    if (las) las.lines.forEach((line) => console.log(line));

    // A registry that holds no suite-2 key sets (imageKeySet("", 2) reverts
    // or answers no data) ends the publish before the CIDs are hashed:
    // image_registry.js checkKeySets prints why.
    try {
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "checkKeySets"`, { stdio: 'inherit', env: { ...process.env, PROJECT_NAME: securelock } });
    } catch (e) {
        process.exit(1);
    }

    // The image and its compose go out before the certificate is extracted,
    // whichever way it is: the extraction service fetches them by these CIDs.
    // The wallet records the image first (registerImage, with the publish's
    // node), under the CIDs the upload gives, hashed before anything is
    // stored: that binds the image name to this wallet before the upload, the
    // session registration or anything else discloses it. The bootnode's
    // mirror then pins the image and the extraction service queues it from
    // the chain; the certificate is written below by the same wallet
    // (setImageCert). The tree is the build's: a certificate an earlier
    // publish left in it is removed before the CIDs are hashed, and nothing
    // is written into it after.
    for (const file of ['certificate.securelock.crt', 'certificate.trustedzone.crt']) {
        fs.rmSync(`${registryPath}/${file}`, { force: true });
    }
    let ipfsPeer = '';
    hashForIpfs();
    // With saved state on, a version the registry does not hold yet is told
    // that it starts with empty saved state, with the keys the state wallet
    // of the version before committed, and asked at a terminal where it
    // committed any (imageRegistry.js savedStateNotice).
    let stateStatus;
    try {
        stateStatus = await savedStateNotice({
            registry: new ImageRegistry(row, process.env.PRIVATE_KEY), env: process.env, ipfsHash: process.env.IPFS_HASH,
            isTTY: Boolean(process.stdin.isTTY), ask: (question) => promptOptions(question, ['y', 'n', 'yes', 'no'], 'n'),
        });
    } catch (e) {
        console.error(`Error: could not read whether ${process.env.IPFS_HASH} is registered: ${e.reason || e.message}`);
        process.exit(1);
    }
    if (stateStatus !== null) process.exit(stateStatus);
    if (localKubo) ipfsPeer = await localKubo.peerMultiaddr();
    // The registration, then the reward address REWARD_ADDRESS names, set
    // where it differs (image_registry.js registerImage).
    try {
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "registerImage"`, { stdio: "inherit", env: { ...process.env, PROJECT_NAME: securelock, IPFS_PEER: ipfsPeer } });
    } catch (e) {
        process.exit(1);
    }
    // From here the registered image's source is this Kubo, until its
    // certificate is on chain.
    if (localKubo) localKubo.serving = true;
    // The image's EPC need (ECLD_EPC_MIB), written once, after the
    // registration and before the certificate; image_registry.js
    // recordEpcNeed prints why it ends the publish.
    try {
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "recordEpcNeed"`, { stdio: 'inherit', env: { ...process.env, PROJECT_NAME: securelock } });
    } catch (e) {
        process.exit(1);
    }
    uploadToIpfs();
    if (localKubo) {
        await localKubo.provide(process.env.IPFS_HASH);
        await localKubo.provide(process.env.IPFS_DOCKER_COMPOSE_HASH);
    }
    if (casTestnet) await registerSessionOnChain();

    // The certificate and the text the suite-2 key's line is read from:
    // the local harvest's output, bounded (registration.js harvest), and,
    // where the machine has no SGX device and the network is a twin, the
    // extraction service's answer by its two members. On a row that is no
    // twin the members first hold the session, and a harvest refused for a
    // session or service they do not hold yet is tried again inside the same
    // bound; every other failure ends the publish with the output's lines.
    const extractCertificate = async () => {
        const deadline = Date.now() + registration.RECORD_WAIT_MS;
        if (casTestnet) {
            try {
                await membersHoldSession();
            } catch (e) {
                console.error(`Error: ${e.message}`);
                process.exit(1);
            }
        }
        const container = registration.harvestContainer(process.env.PROJECT_NAME);
        const removeHarvest = () => {
            try { execFileSync('docker', ['rm', '-f', container], { stdio: 'ignore' }); } catch (e) { /* none ran */ }
        };
        for (;;) {
            const run = await registration.harvest({
                start: () => spawn('docker-compose', ['run', '--rm', '--name', container, 'etny-securelock'], { cwd: runDir }),
                remove: removeHarvest,
                holdsKeyLine: (output) => key_set.readHarvest(output).why === null,
            });
            const harvestOutput = run.output;
            const pem = registration.pemBlock(harvestOutput);
            if (pem && (registration.harvested(harvestOutput, (o) => key_set.readHarvest(o).why === null) || run.status === 0)) {
                return { certificate: pem, keyText: harvestOutput };
            }
            const cause = registration.harvestFailure(harvestOutput, fs.existsSync(registration.SGX_DEVICE));
            if (cause === 'session' && casTestnet && Date.now() + registration.RECORD_LINE_MS < deadline) {
                console.log(`\t   The members do not hold the session ${ENCLAVE_NAME_SECURELOCK} yet; the harvest is tried again in ${registration.RECORD_LINE_MS / 1000} s`);
                await new Promise((resolve) => setTimeout(resolve, registration.RECORD_LINE_MS));
                continue;
            }
            const tail = registration.tailOf(harvestOutput);
            console.error(`\t   last ${tail.length} line(s) from the enclave:`);
            tail.forEach((line) => console.error(`\t   | ${line}`));
            if (cause !== 'sgx' || casTestnet) {
                console.error(`Error: the harvest gave no certificate: ${tail.length ? tail[tail.length - 1] : 'the enclave produced no output'}`);
                process.exit(1);
            }
            return serviceCertificate();
        }
    };

    // The extraction service, on a twin whose machine has no SGX device
    // (registration.js serviceRoad): not used where
    // ECLD_REMOTE_CERT_EXTRACTION is never, the publish ending with status
    // 1; used without a question where it is always; asked on a terminal
    // (ECLD_ASSUME_YES of 1, true or yes answering yes), a no ending the
    // publish with status 1; without a terminal the question cannot be asked
    // and the publish ends with status 2.
    const serviceCertificate = async () => {
        console.log(`\n\n${registration.NO_SGX_DEVICE}\n`);
        const road = registration.serviceRoad(process.env, Boolean(process.stdin.isTTY));
        if (road === 'never') {
            console.log('\t✘  Remote extraction disabled by ECLD_REMOTE_CERT_EXTRACTION=never');
            console.log('\n\tPlease configure local SGX support and run the setup again');
            process.exit(1);
        }
        if (road !== 'always') {
            if (road === 'noTerminal') {
                console.error('Error: the harvest gave no certificate and there is no terminal to ask whether to use the Ethernity Cloud public certificate extraction service: set ECLD_REMOTE_CERT_EXTRACTION=always to use it.');
                process.exit(2);
            }
            const choice = /^(1|true|yes)$/i.test(String(process.env.ECLD_ASSUME_YES || '').trim()) ? 'yes'
                : await promptOptions("Do you want to continue by generating the necessary certificates using the Ethernity Cloud public certificate extraction services? (yes/no) (default: no): ", ["yes", "no"], "no");
            if (choice !== 'yes') {
                console.log('Exiting: the image is registered without its certificate and takes no order until a publish writes it.');
                process.exit(1);
            }
        }
        console.log("\nGenerating certificates using the Ethernity Cloud signing service...\n");
        for (const file of ['PUBLIC_KEY.txt', 'SUITE2_KEY.txt', 'ESR_WALLET_ADDRESS.txt']) fs.rmSync(file, { force: true });
        try {
            execSync(`node ./public_key_service.js --enclave_name "${securelock}" --protocol_version "v3" --network "${process.env.BLOCKCHAIN_NETWORK}" --template_version "${process.env.VERSION}" --chain-registered`, { stdio: 'inherit' });
        } catch (e) {
            process.exit(1);
        }
        const certificate = registration.pemBlock(fs.existsSync('PUBLIC_KEY.txt') ? fs.readFileSync('PUBLIC_KEY.txt', 'utf8') : '');
        const keyText = fs.existsSync('SUITE2_KEY.txt') ? fs.readFileSync('SUITE2_KEY.txt', 'utf8') : '';
        return { certificate, keyText };
    };

    // An image certified by a publish before is not harvested again: no key
    // set is written or checked and no pin awaited; the publish goes on to
    // its link (its reward address is set at the registration's step).
    const registryEnv = { ...process.env, PROJECT_NAME: securelock, IPFS_PEER: ipfsPeer };
    const certified = execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "certified"`, { env: registryEnv }).toString().trim().split('\n').pop() === 'true';
    if (certified) {
        console.log(`\t✔  ${process.env.IPFS_HASH} is certified: the publish goes on to its link`);
    } else {
        // The certificate on chain is the PEM block alone, from its BEGIN
        // line to its END line; a text that holds none is not registered.
        const { certificate: PUBLIC_KEY_SECURELOCK_RES, keyText: harvestOutput } = await extractCertificate();
        if (!PUBLIC_KEY_SECURELOCK_RES) {
            console.error("ERROR! PUBLIC_KEY_SECURELOCK not a valid certificate; refusing to register.");
            process.exit(1);
        }
        console.log("FOUND PUBLIC_KEY_SECURELOCK");
        // With saved state on, the state wallet the harvest printed is this
        // version's: recorded in .env as ESR_WALLET_ADDRESS, the wallet whose
        // keys the next version's publish reads (savedStateNotice).
        if (networks.stateOn(process.env)) {
            const stateWallet = registration.stateWalletOf(harvestOutput);
            if (stateWallet) {
                writeEnv('ESR_WALLET_ADDRESS', stateWallet);
                console.log(`\t✔  ESR identity address: ${stateWallet}`);
            }
        }
        // The suite-2 key of the harvest (registryKeySet.harvestedKey): an
        // output without its line, a line outside its form, two lines of
        // different keys or a key that fails K3 or K4 ends the publish here,
        // before the key set and the certificate are written. The
        // certificate stays in the run directory; nothing is written into
        // the tree.
        const suite2Key = registryKeySet.harvestedKey(harvestOutput);
        if (suite2Key instanceof Error) {
            console.error(`Error: ${suite2Key.message}`);
            process.exit(1);
        }
        fs.writeFileSync('certificate.securelock.crt', PUBLIC_KEY_SECURELOCK_RES);
        console.log("Listing certificate PUBLIC_KEY_SECURELOCK:");
        console.log(PUBLIC_KEY_SECURELOCK_RES);

        process.chdir(currentDir);
        // The key set before the certificate (spec key-set.json registrant
        // order), so the image is reachable by name with its key set there:
        // written, read back until it is the value written and held to the
        // readers' checks (image_registry.js writeKeySet).
        try {
            console.log(`Writing the suite-2 key set of SECURELOCK ${securelock} in the IMAGE REGISTRY smart contract...`);
            execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "writeKeySet"`, {
                stdio: "inherit",
                env: { ...registryEnv, SUITE2_KEY_SET_ROAD: keySetRoad, SUITE2_PUBLIC_KEY: suite2Key.toString('hex') },
            });
        } catch (e) {
            process.exit(1);
        }
        // No certificate before the network's IPFS node holds the tree and
        // the compose pinned: the members' nodes and the agents fetch from
        // it. The node is ipfs.ethernity.cloud where the publish runs its own
        // Kubo, with IPFS_TOKEN where set, and the API of the developer's own
        // otherwise.
        const pinApi = localKubo ? `https://${PUBLIC_IPFS_HOST}` : ipfsApi;
        const pinEnv = { ...process.env, IPFS_TOKEN: localKubo ? (process.env.IPFS_TOKEN || '') : ipfsToken };
        const pinned = (cid) => {
            try {
                return execFileSync(process.execPath, [`${runDir}/../ipfs.mjs`, '--host', pinApi, '--action', 'pinned', '--hhash', cid],
                    { env: pinEnv, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim().split('\n').pop() === 'true';
            } catch (e) {
                return false;
            }
        };
        const unpinned = await registration.waitUntilPinned(pinned, pinApi, [process.env.IPFS_HASH, process.env.IPFS_DOCKER_COMPOSE_HASH]);
        if (unpinned) {
            console.error(`Error: ${unpinned}`);
            process.exit(1);
        }
        console.log(`Registering the certificate of SECURELOCK ${securelock} in the IMAGE REGISTRY smart contract...`);
        try {
            execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "setImageCert"`, { stdio: "inherit", env: { ...registryEnv, SECURELOCK_CERTIFICATE: PUBLIC_KEY_SECURELOCK_RES } });
        } catch (e) {
            process.exit(1);
        }
    }
    if (localKubo) localKubo.serving = false;
    // The on-chain session points at the image it admits, so a validator can
    // pin the image beside the body it serves.
    if (casTestnet) {
        await sessionRegistry.linkImage(row, process.env.PRIVATE_KEY, ENCLAVE_NAME_SECURELOCK, process.env.IPFS_HASH);
        console.log(`\t✔  Session ${ENCLAVE_NAME_SECURELOCK} linked to image ${process.env.IPFS_HASH}`);
    }
    console.log("Script completed successfully. You can start testing the application now (the Hello World template: npm start, with the start script README.md names).");
    process.exit(0);
};

main();