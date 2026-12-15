const fs = require('fs');
const { execSync, execFileSync } = require('child_process');
require('dotenv').config();
const readline = require('readline');
const forge = require('node-forge');
const axios = require('axios');
const https = require('https');
const casConfig = require('../cas/config.js');
const casResolver = require('../cas/resolver.js');
const sessionRegistry = require('../cas/session_registry.js');
const { LocalKubo, ownEndpoint, exitOnInterrupt, pinOnPublicApi } = require('../localKubo.js');
const { LocalRegistry, recordedSecurelockBuild, servedDigest, composeAgainst, buildGateRefusal } = require('../localRegistry.js');
const { EPC_SETTING, epcUnitsOfSetting } = require('../registryEpc.js');
const registryKeySet = require('../registryKeySet.js');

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

let templateName = process.env.TRUSTED_ZONE_IMAGE || 'etny-nodenithy-testnet';

const isMainnet = casConfig.isMainnetNetwork(process.env.BLOCKCHAIN_NETWORK);
// Mainnet enclaves are provisioned by the Scontain CAS. A testnet template
// with a SessionRegistry is CAS-attested by the ethernity-cas validator set:
// the session is registered on-chain, the enclave is provisioned from a
// validator, and the certificate comes out of the CAS session. Every other
// testnet's enclaves self-sign from MR_ENCLAVE and register no session.
const cas = casConfig.casProvisioned(templateName, isMainnet);
const casTestnet = !isMainnet && cas;
const casChain = casConfig.CHAIN[templateName] || {};
// An -unsafe network is a self-signing testnet whose compose carries no LAS;
// its securelock is registered as <project>-unsafe.
const unsafe = casConfig.isUnsafeNetwork(process.env.BLOCKCHAIN_NETWORK);
const securelock = casConfig.nameOnNetwork(process.env.PROJECT_NAME, process.env.BLOCKCHAIN_NETWORK);
// The road of the securelock's suite-2 key set (registryKeySet.js): attested
// on a CAS-attested testnet, unsafe on an -unsafe network, none elsewhere.
const keySetRoad = registryKeySet.keySetRoad({ casTestnet, unsafe });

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
// /signed_mrenclave.txt by the securelock Dockerfile on mainnet). Mirrors Python
// extract_signed_mrenclave. Returns '' if the file is absent (testnet builds).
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
    // The securelock ecld-build recorded in .env, which the image the
    // project's tree serves is checked against below (localRegistry.js). A
    // build by an SDK older than these records ends the publish here, before
    // anything is started.
    let recordedBuild;
    try {
        recordedBuild = recordedSecurelockBuild(process.env);
    } catch (e) {
        console.error(`Error: ${e.message}`);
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
    // the local compose names and the measurement and the harvest pull from:
    // the registry every build on this machine pushes to, localhost:5000,
    // serves whatever was built last. Removed when the publish ends, on
    // success and on every failure path alike; registered before the start,
    // so an exit while the registry starts removes it too.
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

    // ----- MRENCLAVE match-gate (mainnet) -----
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
        // The session's attestation rules for this network: a debug-signed
        // enclave and every Intel advisory are tolerated on a testnet only
        // (cas/config.js sessionAttestation).
        const attestation = casConfig.sessionAttestation(process.env.BLOCKCHAIN_NETWORK);
        content = content
            .replace(/__TOLERATE__/g, attestation.tolerate)
            .replace(/__IGNORE_ADVISORIES__/g, attestation.ignoreAdvisories);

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

    // const ENCLAVE_NAME_SECURELOCK = generateEnclaveName(process.env.ENCLAVE_NAME_SECURELOCK);
    const ENCLAVE_NAME_SECURELOCK = process.env.ENCLAVE_NAME_SECURELOCK;
    // const PREDECESSOR_NAME_SECURELOCK = generateEnclaveName(`PREDECESSOR_SECURELOCK_${process.env.VERSION}_${process.env.PROJECT_NAME}`);

    console.log(`\nENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
    // console.log(`PREDECESSOR_NAME_SECURELOCK: ${PREDECESSOR_NAME_SECURELOCK}`);
    // writeEnv('PREDECESSOR_NAME_SECURELOCK', PREDECESSOR_NAME_SECURELOCK);

    process.env.ENCLAVE_NAME_SECURELOCK = ENCLAVE_NAME_SECURELOCK;
    const envPredecessor = process.env.PREDECESSOR_HASH_SECURELOCK || 'EMPTY';
    let PREDECESSOR_HASH_SECURELOCK = 'EMPTY';
    let PREDECESSOR_PROJECT_NAME = 'EMPTY';
    let PREDECESSOR_VERSION = 'EMPTY';
    if (envPredecessor !== 'EMPTY') {
        PREDECESSOR_HASH_SECURELOCK = envPredecessor.split("$$$%$")[0];
        PREDECESSOR_PROJECT_NAME = process.env.PREDECESSOR_HASH_SECURELOCK.split("$$$%$")[1];
        PREDECESSOR_VERSION = process.env.PREDECESSOR_HASH_SECURELOCK.split("$$$%$")[2];
    }

    console.log(`PREDECESSOR_HASH_SECURELOCK: ${PREDECESSOR_HASH_SECURELOCK}`);
    console.log(`PREDECESSOR_PROJECT_NAME: ${PREDECESSOR_PROJECT_NAME}`);
    console.log(`PREDECESSOR_VERSION: ${PREDECESSOR_VERSION}`);
    console.log(`MRENCLAVE_SECURELOCK: ${process.env.MRENCLAVE_SECURELOCK}`);
    console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);

    if (PREDECESSOR_HASH_SECURELOCK !== 'EMPTY' && PREDECESSOR_PROJECT_NAME !== process.env.PROJECT_NAME && PREDECESSOR_VERSION !== process.env.VERSION) {
        PREDECESSOR_HASH_SECURELOCK = 'EMPTY';
    }

    // The node flags the build gave the securelock (.env SECURELOCK_NODE_FLAGS,
    // build.mjs): the session's command runs node with the same flags as the
    // image ENTRYPOINT. A .env without the key is a build without flags.
    const nodeFlags = (process.env.SECURELOCK_NODE_FLAGS || '').trim();
    const replacementsSecurelock = {
        PREDECESSOR: PREDECESSOR_HASH_SECURELOCK === 'EMPTY' ? `# predecessor: ${PREDECESSOR_HASH_SECURELOCK}` : `predecessor: ${PREDECESSOR_HASH_SECURELOCK}`,
        MRENCLAVE: process.env.MRENCLAVE_SECURELOCK,
        ENCLAVE_NAME: ENCLAVE_NAME_SECURELOCK,
        NODE_FLAGS: nodeFlags ? `${nodeFlags} ` : '',
        ESR_ENVIRONMENT: casConfig.esrSessionEnvironment(process.env)
    };
    if (cas) {
        processYamlTemplate('etny-securelock-test.yaml.tpl', 'etny-securelock-test.yaml', replacementsSecurelock);
    }

    // Where the session goes depends on who provisions the securelock. On a
    // CAS-attested testnet it is registered ON-CHAIN in the ethernity-cas
    // SessionRegistry, which the validator set reads and which accepts no
    // POST. That happens once the image is registered, below: the
    // SessionRegistry takes a securelock session only from the wallet that
    // owns the image name. The publish then waits until the validators serve
    // it, because the public-key harvest provisions the enclave from them. On
    // mainnet it is registered with the Scontain CAS. A self-signing testnet
    // has none: a CAS-issued certificate would not match the key the enclave
    // derives.
    const registerSessionOnChain = async () => {
        const registered = await sessionRegistry.register(
            casChain.rpcUrl, casChain.chainId, casConfig.SESSION_REGISTRY[templateName],
            casConfig.SESSION_RULES_FORM[templateName],
            process.env.PRIVATE_KEY, fs.readFileSync('etny-securelock-test.yaml'),
            ipfsApi, '', ipfsToken);
        if (localKubo) await localKubo.provide(registered.cid);
        if (registered.registered) {
            console.log(`\t✔  Session ${registered.name} registered on-chain (body ${registered.cid})`);
            await sessionRegistry.waitVisible(
                casChain.rpcUrl, casConfig.SESSION_REGISTRY[templateName], registered.name, registered.hash);
        } else {
            console.log(`\t✔  Session ${registered.name} already registered on-chain with this body (${registered.hash})`);
        }
    };
    if (!cas) {
        console.log(`\t✔  ${process.env.BLOCKCHAIN_NETWORK}: no CAS session; the securelock self-signs from MR_ENCLAVE`);
    } else if (!casTestnet) {
    // don't generate new keys if PREDECESSOR_HASH_SECURELOCK is not empty and the key.pem and cert.pem files exist
    if (PREDECESSOR_HASH_SECURELOCK !== 'EMPTY' && fs.existsSync('key.pem') && fs.existsSync('cert.pem')) {
        console.log("Skipping keypair generation and certificate creation.");
        console.log("Using existing key.pem and cert.pem files.");
    } else {
        // Generate a keypair and create an X.509v3 certificate
        const pki = forge.pki;
        const keys = pki.rsa.generateKeyPair(4096);
        const cert = pki.createCertificate();

        cert.publicKey = keys.publicKey;
        cert.serialNumber = '01';
        cert.validity.notBefore = new Date();
        cert.validity.notBefore.setFullYear(cert.validity.notBefore.getFullYear() - 1);
        cert.validity.notAfter = new Date();
        cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 2);

        const attrs = [
            {
                name: 'countryName',
                value: 'AU'
            },
            {
                shortName: 'ST',
                value: 'Some-State'
            },
            {
                name: 'organizationName',
                value: process.env.ENCLAVE_NAME_SECURELOCK || 'Internet Widgits Pty Ltd'
            }
        ];
        cert.setSubject(attrs);
        cert.setIssuer(attrs);

        cert.setExtensions([
            {
                name: 'subjectKeyIdentifier'
            },
            {
                name: 'authorityKeyIdentifier',
                keyIdentifier: true
            },
            {
                name: 'basicConstraints',
                cA: true,
                critical: true
            }
        ]);


        // TOdo: use same certificate for future entryes
        // Self-sign certificate
        cert.sign(keys.privateKey, forge.md.sha256.create());

        // PEM-format keys and cert
        const privateKeyPem = pki.privateKeyToPem(keys.privateKey, 72, { type: 'pkcs8' });
        const certPem = pki.certificateToPem(cert);

        // Write to files
        fs.writeFileSync('key.pem', privateKeyPem);
        fs.writeFileSync('cert.pem', certPem);

        console.log("# Generated cert.pem and key.pem files");


    }
    // Read the certificate and key files
    const certFile = fs.readFileSync('cert.pem');
    const keyFile = fs.readFileSync('key.pem');
    const data = fs.readFileSync('etny-securelock-test.yaml');

    // Create an HTTPS agent with the certificate and key
    const agent = new https.Agent({
        cert: certFile,
        key: keyFile,
        rejectUnauthorized: false, // This is equivalent to the `-k` option in curl
        secureProtocol: 'TLSv1_2_method' // Ensure using TLSv1.2
    });
    // Perform the POST request
    await axios.post('https://scone-cas.cf:8081/session', data, {
        httpsAgent: agent,
        headers: {
            'Content-Type': 'application/octet-stream'
        }
    })
        .then(response => {
            fs.writeFileSync('predecessor.json', JSON.stringify(response.data, null, 2));
            console.log("# Updated session file for securelock and saved to predecessor.json");
            // console.log("predecessor.json:"+JSON.stringify(response.data, null, 2));
            const pred = response.data.hash || 'EMPTY';
            if (pred !== 'EMPTY') {
                process.env.PREDECESSOR_HASH_SECURELOCK = `${pred}$$$%$${process.env.PROJECT_NAME}$$$%$${process.env.VERSION}` || 'EMPTY';
                writeEnv('PREDECESSOR_HASH_SECURELOCK', process.env.PREDECESSOR_HASH_SECURELOCK);
            } else {
                process.env.PREDECESSOR_HASH_SECURELOCK = 'EMPTY';
                writeEnv('PREDECESSOR_HASH_SECURELOCK', process.env.PREDECESSOR_HASH_SECURELOCK);
            }

            if (process.env.PREDECESSOR_HASH_SECURELOCK === 'EMPTY') {
                console.log("Error: Could not update session file for securelock");
                console.log("Please change the name/version of your project (using ecld-init or by editing .env file) and run the scripts again. Exiting.");
                process.exit(1);
            }
            console.log()
            console.log("Scone CAS registration successful.");
            console.log()
        })
        .catch(error => {
            console.log("Scone CAS error: ", error);
            console.log("Error: Could not update session file for securelock");
            console.log("Please change the name/version of your project (using ecld-init or by editing .env file) and run the scripts again. Exiting.");
            process.exit(1);
        });
    }


    // const ENCLAVE_NAME_TRUSTEDZONE = generateEnclaveName(process.env.ENCLAVE_NAME_TRUSTEDZONE);
    // const PREDECESSOR_NAME_TRUSTEDZONE = generateEnclaveName(`PREDECESSOR_TRUSTEDZONE_${process.env.VERSION}_${process.env.PROJECT_NAME}`);



    // console.log(`\ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);
    // console.log(`PREDECESSOR_NAME_TRUSTEDZONE: ${PREDECESSOR_NAME_TRUSTEDZONE}`);
    // writeEnv('PREDECESSOR_NAME_TRUSTEDZONE', PREDECESSOR_NAME_TRUSTEDZONE);

    // process.env.ENCLAVE_NAME_TRUSTEDZONE = ENCLAVE_NAME_TRUSTEDZONE;

    // const PREDECESSOR_HASH_TRUSTEDZONE = process.env[PREDECESSOR_NAME_TRUSTEDZONE] || 'EMPTY';

    // console.log(`PREDECESSOR_HASH_TRUSTEDZONE: ${PREDECESSOR_HASH_TRUSTEDZONE}`);
    // console.log(`MRENCLAVE_TRUSTEDZONE: ${process.env.MRENCLAVE_TRUSTEDZONE}`);
    // console.log(`ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);

    // const replacementsTrustedzone = {
    //     PREDECESSOR: PREDECESSOR_HASH_TRUSTEDZONE === 'EMPTY' ? `# predecessor: ${PREDECESSOR_HASH_TRUSTEDZONE}` : `predecessor: ${PREDECESSOR_HASH_TRUSTEDZONE}`,
    //     MRENCLAVE: process.env.MRENCLAVE_TRUSTEDZONE,
    //     ENCLAVE_NAME: ENCLAVE_NAME_TRUSTEDZONE,
    //     MRENCLAVE_VALIDATOR: process.env.MRENCLAVE_VALIDATOR
    // };

    // processYamlTemplate('etny-trustedzone-test.yaml.tpl', 'etny-trustedzone-test.yaml', replacementsTrustedzone);

    // revert 'docker-compose.yml', 'docker-compose-final.yml' to the backed up ones from 'docker-compose.yml.tmpl', 'docker-compose-final.yml.tmpl'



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
        casAddr = await casResolver.casAddressFor(casChain.rpcUrl, casConfig.VALIDATOR_REGISTRY[templateName]);
        publishedCasAddr = await casResolver.publishedCasAddress(casChain.rpcUrl, casConfig.VALIDATOR_REGISTRY[templateName]);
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

    // let PUBLIC_KEY_SECURELOCK_RES = execSync(`docker-compose run etny-securelock 2>/dev/null | grep -v Creating | grep -v Pulling | grep -v latest | grep -v Digest | sed 's/.*PUBLIC_KEY:\\s*//' | tr -d '\\r'`).toString().trim();


    // The image and its compose go out before the certificate is extracted,
    // whichever way it is: the extraction service fetches them by these CIDs.
    // On a two-step registry (ECImageRegistryV2 and later) the wallet records
    // the image first (registerImage, with the publish's node), under the
    // CIDs the upload gives, hashed before anything is stored. On
    // ECImageRegistryV3 that binds the image name to this wallet before the
    // upload, the session registration or anything else discloses it. The
    // bootnode's mirror then pins the image and the extraction service queues
    // it from the chain; the certificate is written below by the same wallet
    // (setImageCert). A V1 registry takes both in one addImage call.
    const registryV2 = execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "isV2"`, { env: { ...process.env, PROJECT_NAME: securelock } }).toString().trim() === 'true';
    let ipfsPeer = '';
    if (registryV2) {
        hashForIpfs();
        if (localKubo) ipfsPeer = await localKubo.peerMultiaddr();
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "registerImage"`, { stdio: "inherit", env: { ...process.env, PROJECT_NAME: securelock, IPFS_PEER: ipfsPeer } });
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
    }
    uploadToIpfs();
    const registryEnv = { ...process.env, PROJECT_NAME: securelock, IPFS_PEER: ipfsPeer };
    if (registryV2 && localKubo) {
        await localKubo.provide(process.env.IPFS_HASH);
        await localKubo.provide(process.env.IPFS_DOCKER_COMPOSE_HASH);
    } else if (!registryV2 && localKubo) {
        // On a V1 registry nothing is recorded before the certificate, so the
        // bootnode's mirror pins nothing from this Kubo, and the certificate
        // extraction service and the nodes, which fetch from the bootnode,
        // would wait on an image it never receives: the compose and the image
        // are pinned on the public API, which fetches them from this Kubo over
        // the connection it holds. The pin takes a token (IPFS_TOKEN); without
        // one the publish stops here, before anything is on chain.
        try {
            pinOnPublicApi([process.env.IPFS_DOCKER_COMPOSE_HASH, process.env.IPFS_HASH], process.env.IPFS_TOKEN);
        } catch (e) {
            console.error(`Error: ${e.message}`);
            process.exit(1);
        }
    }
    if (casTestnet) await registerSessionOnChain();

    if (fs.existsSync('certificate.securelock.crt')) {
        // delete it
        fs.unlinkSync('certificate.securelock.crt');
    }

    let PUBLIC_KEY_SECURELOCK_RES = '';
    // The harvest's output, from which the certificate and the suite-2 key's
    // line SUITE2_KEY:0051: are read.
    let harvestOutput = '';
    try {
        const output = execSync(`docker-compose run --rm etny-securelock`, { cwd: runDir }).toString();
        harvestOutput = output;
        console.log("Output of docker-compose run etny-securelock:");
        // Extract the WHOLE multi-line PEM certificate block from the enclave
        // output. A previous version grabbed only the single line containing
        // "PUBLIC_KEY:" -- but the certificate is multi-line, so that captured just
        // the "-----BEGIN CERTIFICATE-----" line (or a fragment), and any log noise
        // interleaved with it (e.g. an IPFS "Saving file(s) to Qm..." line) could be
        // stored as the key. Match the full BEGIN..END block instead, tolerating a
        // "PUBLIC_KEY:"/"PUBLIC_CERT:" marker prefix on the BEGIN line.
        const certMatch = output.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/);
        PUBLIC_KEY_SECURELOCK_RES = certMatch ? certMatch[0].trim() : '';
    } catch (error) {
        console.log("Error: Could not fetch PUBLIC_KEY_SECURELOCK" + error);
        // console.error("Error: Could not fetch PUBLIC_KEY_SECURELOCK");
        PUBLIC_KEY_SECURELOCK_RES = '';
        console.log("");
    }
    console.log(`PUBLIC_KEY_SECURELOCK_RES: ${PUBLIC_KEY_SECURELOCK_RES}`);

    // v3:QmPwv3JfYdfkBMDJK8mTFMMdQgrbSCgqRbPQi5qfRUqKgy:etny-nodenithy-testnet:QmNk58xU3f74NFcGmEpUz6KM8eMKiySdwyXgb33QwCaxCc:QmPFVaY5M2esayqCkLEFC5ivF2GWxRp8BZXTFjasPP5cVH:bad1ba9aae6bc1ad314435d5a4843abe1449f261feaf32ccaaac7aad68c95702

    if (!PUBLIC_KEY_SECURELOCK_RES) {
        console.log("\n\nIt seems that your machine is not SGX compatible.\n");
        console.log("");

        const opt = ["yes", "no"];
        const choice = process.env.ECLD_ASSUME_YES ? 'yes' : await promptOptions("Do you want to continue by generating the necessary certificates using the Ethernity Cloud public certificate extraction services? (yes/no) (default: no): ", opt, "no");

        if (choice.toLowerCase() !== 'yes') {
            console.log("Exiting.");
            process.exit(0);
        } else {
            console.log("\nGenerating certificates using the Ethernity Cloud signing service...\n");
            console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
            execSync(`node ./public_key_service.js --enclave_name "${securelock}" --protocol_version "v3" --network "${process.env.BLOCKCHAIN_NETWORK}" --template_version "${process.env.VERSION}"${registryV2 ? ' --chain-registered' : ''}`, { stdio: 'inherit' });
            PUBLIC_KEY_SECURELOCK_RES = fs.readFileSync('PUBLIC_KEY.txt', 'utf8').trim();
            harvestOutput = PUBLIC_KEY_SECURELOCK_RES;
            console.log(`PUBLIC_KEY_SECURELOCK_RES: ${PUBLIC_KEY_SECURELOCK_RES}`);
            if (!PUBLIC_KEY_SECURELOCK_RES || PUBLIC_KEY_SECURELOCK_RES === '-1') {
                console.error("Error: Could not fetch PUBLIC_KEY_SECURELOCK");
                process.exit(1);
            }
            // ESR (RFC §5.2): if the extraction relayed the enclave's ESR wallet
            // address (public_key_service writes ESR_WALLET_ADDRESS.txt when the
            // service provides it), persist it to .env so a dApp can read/fund the
            // enclave wallet. Absent file => not an ESR project, or the (mainnet)
            // address must be learned from a local SGX extraction — either way,
            // silently skip. Parity with the Python SDK's esr.wallet_address.
            try {
                if (fs.existsSync('ESR_WALLET_ADDRESS.txt')) {
                    const esrAddr = fs.readFileSync('ESR_WALLET_ADDRESS.txt', 'utf8').trim();
                    if (/^0x[0-9a-fA-F]{40}$/.test(esrAddr)) {
                        writeEnv('ESR_WALLET_ADDRESS', esrAddr);
                        console.log(`ESR_WALLET_ADDRESS: ${esrAddr}`);
                        // Manual funding by the data owner is the default path;
                        // publishing never transfers value on its own. Say so, or
                        // the first task needing gas fails with no clue why.
                        console.log('   This wallet starts EMPTY. Fund it from your own wallet with');
                        console.log('   whatever your payload needs; publishing never transfers value.');
                    }
                }
            } catch (e) {
                console.warn(`Could not persist ESR_WALLET_ADDRESS: ${e && e.message ? e.message : e}`);
            }
        };
    }

    // Validate we actually have a certificate before registering it on-chain.
    // (Guard the match so a missing/garbage value fails loudly instead of throwing
    // "Cannot read properties of null".) On-chain registrations are effectively
    // permanent per version, so refuse to register anything that isn't a PEM cert.
    const certContentMatch = PUBLIC_KEY_SECURELOCK_RES.match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/);
    const CERTIFICATE_CONTENT_SECURELOCK = certContentMatch ? certContentMatch[1].trim() : '';
    if (!CERTIFICATE_CONTENT_SECURELOCK) {
        console.error("ERROR! PUBLIC_KEY_SECURELOCK not a valid certificate; refusing to register.");
        console.error(`  got: ${JSON.stringify((PUBLIC_KEY_SECURELOCK_RES || '').slice(0, 120))}`);
        process.exit(1);
    } else {
        console.log("FOUND PUBLIC_KEY_SECURELOCK");
    }
    // The suite-2 key of the harvest (registryKeySet.harvestedKey): on the
    // attested and the unsafe road an output without its line, a line outside
    // its form, two lines of different keys or a key that fails K3 or K4 ends
    // the publish here, before the key set and the certificate are written;
    // on the none road the line is passed over.
    const suite2Key = registryKeySet.harvestedKey(keySetRoad, harvestOutput);
    if (suite2Key instanceof Error) {
        console.error(`Error: ${suite2Key.message}`);
        process.exit(1);
    }
    fs.writeFileSync('certificate.securelock.crt', PUBLIC_KEY_SECURELOCK_RES);
    console.log("Listing certificate PUBLIC_KEY_SECURELOCK:");
    console.log(fs.readFileSync('certificate.securelock.crt', 'utf8'));

    if (fs.existsSync('certificate.trustedzone.crt')) {
        // delete it
        fs.unlinkSync('certificate.trustedzone.crt');
    }

    // const scriptPath = path.resolve(__dirname, '/image_registry.js');
    const trustedZoneCert = execSync(`node ./image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" ${templateName} "v3" "getTrustedZoneCert"`).toString().trim();

    console.log("trustedZoneCert: ", trustedZoneCert);


    const tzMatch = trustedZoneCert.match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/);
    if (!tzMatch) {
        console.error("ERROR! Could not read a valid trustedzone certificate from the image registry.");
        console.error(`  got: ${JSON.stringify((trustedZoneCert || '').slice(0, 120))}`);
        process.exit(1);
    }
    const CERTIFICATE_CONTENT_TRUSTEDZONE = tzMatch[1].trim();
    const PUBLIC_KEY_TRUSTEDZONE = `-----BEGIN CERTIFICATE-----\n${CERTIFICATE_CONTENT_TRUSTEDZONE}\n-----END CERTIFICATE-----`;
    fs.writeFileSync('certificate.trustedzone.crt', PUBLIC_KEY_TRUSTEDZONE);
    console.log("Listing certificate PUBLIC_KEY_TRUSTEDZONE:");
    console.log(fs.readFileSync('certificate.trustedzone.crt', 'utf8'));

    // image_registry.js reads the securelock certificate from registry/.
    fs.copyFileSync('certificate.securelock.crt', `${registryPath}/certificate.securelock.crt`);
    fs.copyFileSync('certificate.trustedzone.crt', `${registryPath}/certificate.trustedzone.crt`);

    if (registryV2) {
        // The registered hash is the tree uploaded before the extraction.
        process.chdir(currentDir);
        // The key set before the certificate (spec key-set.json registrant
        // order), so the image is reachable by name with its key set there:
        // on the attested and the unsafe road written (image_registry.js
        // writeKeySet); on the none road no key set, and no certificate under
        // a name whose newest certified entry holds one (checkKeySetName).
        try {
            if (keySetRoad === registryKeySet.ROADS.none) {
                execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "checkKeySetName"`, { stdio: "inherit", env: registryEnv });
            } else {
                console.log(`Writing the suite-2 key set of SECURELOCK ${securelock} in the IMAGE REGISTRY smart contract...`);
                execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "writeKeySet"`, {
                    stdio: "inherit",
                    env: {
                        ...registryEnv,
                        SUITE2_KEY_SET_ROAD: keySetRoad,
                        SUITE2_PUBLIC_KEY: suite2Key.toString('hex'),
                        VALIDATOR_REGISTRY_ADDRESS: casConfig.VALIDATOR_REGISTRY[templateName] || '',
                        VALIDATOR_REGISTRY_RPC: casChain.rpcUrl || '',
                    },
                });
            }
        } catch (e) {
            process.exit(1);
        }
        console.log(`Registering the certificate of SECURELOCK ${securelock} in the IMAGE REGISTRY smart contract...`);
        execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "setImageCert"`, { stdio: "inherit", env: registryEnv });
        if (localKubo) localKubo.serving = false;
    } else if (keySetRoad !== registryKeySet.ROADS.none) {
        // A V1 registry records an image only with its certificate and holds
        // no key sets: on the attested and the unsafe road its image would
        // take no order, so nothing is registered.
        console.error(`Error: the image registry of ${process.env.BLOCKCHAIN_NETWORK} records no suite-2 key sets (ECImageRegistry V1): nothing is registered.`);
        process.exit(1);
    } else {
        // A V1 registry gets the tree that carries the certificate files,
        // uploaded again, with the certificate, in one addImage call.
        if (fs.existsSync('IPFS_HASH.ipfs')) {
            fs.unlinkSync('IPFS_HASH.ipfs');
        }
        console.log('Upload docker registry to IPFS');
        ipfsCli(['--action', 'upload', '--folderPath', registryPath], ['ignore', 'inherit', 'inherit']);
        if (!fs.existsSync(`./IPFS_HASH.ipfs`)) {
            console.error("Error: Could not upload registry to IPFS, please try again!");
            process.exit(1);
        }
        process.env.IPFS_HASH = fs.readFileSync(`./IPFS_HASH.ipfs`, 'utf8').trim();
        console.log("IPFS_HASH: ", process.env.IPFS_HASH);
        writeEnv('IPFS_HASH', process.env.IPFS_HASH);
        // Of the tree registered below, the publish's Kubo alone holds the
        // certificate files, and the release at the publish's exit removes
        // it: the public API pins the tree before it is registered, in a call
        // made from the run directory. A pin that fails ends the publish with
        // nothing registered.
        try {
            if (localKubo) pinOnPublicApi([process.env.IPFS_HASH], process.env.IPFS_TOKEN);
        } catch (e) {
            console.error(`Error: ${e.message}`);
            process.exit(1);
        }
        if (localKubo) await localKubo.provide(process.env.IPFS_HASH);
        process.chdir(currentDir);
        console.log(`Adding certificates for SECURELOCK ${securelock} into IMAGE REGISTRY smart contract...`);
        // image_registry.js registers the image under PROJECT_NAME and prints
        // why when it cannot.
        registryEnv.IPFS_HASH = process.env.IPFS_HASH;
        // A V1 registry records no EPC need: recordEpcNeed tells the
        // developer when ECLD_EPC_MIB states one above a unit.
        try {
            execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "v3" "recordEpcNeed"`, { stdio: 'inherit', env: registryEnv });
        } catch (e) {
            process.exit(1);
        }
        try {
            execSync(`node ${runDir}/image_registry.js "${process.env.BLOCKCHAIN_NETWORK}" "${securelock}" "${process.env.VERSION}" "registerSecureLockImage"`, { stdio: "inherit", env: registryEnv });
        } catch (error) {
            console.error("Error: Could not add the certificates of the SECURELOCK to the IMAGE REGISTRY smart contract");
            process.exit(1);
        }
    }
    // The on-chain session points at the image it admits, so a validator can
    // pin the image beside the body it serves.
    if (casTestnet) {
        await sessionRegistry.linkImage(
            casChain.rpcUrl, casChain.chainId, casConfig.SESSION_REGISTRY[templateName],
            process.env.PRIVATE_KEY, ENCLAVE_NAME_SECURELOCK, process.env.IPFS_HASH);
        console.log(`\t✔  Session ${ENCLAVE_NAME_SECURELOCK} linked to image ${process.env.IPFS_HASH}`);
    }
    console.log("Script completed successfully. You can start testing the application now. (eg. npm run start)");
    process.exit(0);
};

main();